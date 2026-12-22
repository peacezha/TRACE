import { desktopModelFetch } from './desktopModelFetch';
// LangGraph.js 引擎：第三套 Agent 引擎（普通对话的规划执行）。
// 与原生引擎共用同一批集群工具与纪律（run_command 守卫、计划状态机、技能检索、
// 回答打磨层），但由 LangGraph 的 ReAct 状态图驱动"思考→工具→观察→再思考"循环，
// 目标是把任务分解与自检交给成熟框架，减少自研循环里的规划漂移与无用功。
// 正式流程（ctx.workflowRun）不经过这里——仍由原生引擎保证断点与作业监控。
import { ChatOpenAI } from '@langchain/openai';
import { createReactAgent } from '@langchain/langgraph/prebuilt';
import { tool as lcTool } from '@langchain/core/tools';
import { HumanMessage, AIMessage as LcAiMessage } from '@langchain/core/messages';
import { z } from 'zod';
import path from 'node:path';
import { appPath, dataPath } from '../paths';
import type { AgentCB, AgentCtx } from './agentRunner';
import type { AIMessage } from './types';
import { SCIENTIFIC_PLOTTING_GUIDANCE, buildModel, normalizeAgentRuntimeConfig, planNeedsReview, polishFinalAnswer, requiresConfirmation } from './agentRunner';
import { AgentPlanState } from './agentPlanState';
import { classifyCommandRisk, isCatastrophicCommand, isJobTerminationCommand } from './commandSafety';
import { findSchedulerSubmissions } from './submissionCommand';
import {
  isDefiniteSubmissionRejection,
  preflightJobSubmission,
  SUBMISSION_UNKNOWN_GUIDANCE,
  type JobSubmissionClaim,
} from './jobSubmissionGuard';
import { buildSchedulerPromptSection } from '../cluster/schedulerProfile';
import { loadOrRefreshSkillIndex, readSkillPage, searchSkillIndex } from './skillIndex';
import { createWebReader, searchWeb } from './webAccess';
import { searchPublicResource } from './publicResourceSearch';
import { invokeWebApi, searchWebApis } from '../webapis/invoke';
import { invokeMcpTool, searchEnabledMcpTools } from '../mcp/mcpRegistry';
import { loadWorkflows } from '../workflows/workflowStore';
import { matchWorkflows } from '../workflows/workflowMatch';
import { getCachedClusterSkills } from './clusterSkills';
import { extractSubmittedJobIds, isSubmissionCommand } from '../dsh/jobAgentBindings';
import { PROVIDER_BASE_URLS } from '../../shared/aiProviderConfig';
import { createReasoningAwareFetch, needsReasoningContentPassback } from './thinkingCompat';

const MAX_SAME_COMMAND_REPEATS = 4;
const MAX_CONSECUTIVE_FAILURES = 5;

function modelFor(profile: AgentCtx['profile']): ChatOpenAI {
  const baseURL = profile.baseUrl || PROVIDER_BASE_URLS[profile.provider];
  if (!baseURL) throw new Error('请在 AI 设置中填写兼容接口的 API 地址');
  const omitTemp = /reasoner|v4-pro|r1|qwq|qwen3|^o[134](?:-|$)|^gpt-5|kimi-k[23]/i.test(profile.model || '');
  // @langchain/openai 的 completions 转换器不会将 additional_kwargs.reasoning_content 写回出站请求，
  // 通过 reasoning-aware fetch 旁路捕获并原样回填真实 reasoning_content（以及缺失项兜底 ""）。
  const reasoningFetch = createReasoningAwareFetch(desktopModelFetch(profile), {
    alwaysEnsureAssistants: needsReasoningContentPassback(profile),
    trackStreamReasoning: true,
  });
  return new ChatOpenAI({
    model: profile.model,
    apiKey: profile.apiKey,
    configuration: { baseURL, fetch: reasoningFetch },
    ...(omitTemp ? {} : { temperature: profile.temperature ?? 0.1 }),
  });
}

function splitLcMessages(messages: AIMessage[]): {
  extraSystem: string;
  chatMessages: Array<HumanMessage | LcAiMessage>;
} {
  const systemParts: string[] = [];
  const chatMessages: Array<HumanMessage | LcAiMessage> = [];
  for (const m of messages) {
    const content = typeof m.content === 'string' ? m.content : String(m.content ?? '');
    if (!content.trim()) continue;
    if (m.role === 'system') systemParts.push(content);
    else if (m.role === 'assistant') chatMessages.push(new LcAiMessage(content));
    else chatMessages.push(new HumanMessage(content));
  }
  return { extraSystem: systemParts.join('\n\n'), chatMessages };
}

function clipHeadTail(text: string, maxChars = 12_000): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.45);
  const tail = maxChars - head - 48;
  return `${text.slice(0, head)}\n...[truncated ${text.length - head - tail} chars]...\n${text.slice(-tail)}`;
}

function buildSystemPrompt(locale: 'zh-CN' | 'en-US'): string {
  if (locale === 'en-US') {
    return `You are an HPC cluster AGENT driven by a LangGraph state graph. Plan before acting, verify with real command output, and never fabricate results.
- Simple lookups (sequence/annotation/record/file peek): answer directly, no plan.
- Multi-step work (workflows, environment setup, file writes, job submissions): call set_plan first with concrete verification per step; mark steps running/done with real evidence as you go.
- run_command: one command per call. No rm (use mv to /tmp). Jobs over 2 minutes go through bsub/sbatch. After bsub returns a Job ID, STOP this turn; background monitoring resumes you on job completion.
- If a command fails, diagnose the actual error first; never retry the identical command verbatim more than twice.
- Scratch scripts go to .agent-tmp/ with fixed filenames (overwrite allowed). Final deliverables go to the user-specified location only.
- Final answer: conclusion first, concise, with real paths/numbers. No self-talk or process narration.`;
  }
  return `你是由 LangGraph 状态图驱动的集群 AGENT。先规划再动手，用真实命令输出验证，绝不编造结果。
- 简单查询（查序列/注释/记录/看一眼文件）：直接回答，不开计划、不做多余验证。
- 多步骤任务（跑流程、装环境、写文件、提交作业）：先 set_plan，每步写清验证方法；执行时逐标 running/done 并附真实证据。
- run_command 一次一条命令。禁止 rm（用 mv 到 /tmp）。超过 2 分钟的操作走 bsub/sbatch；拿到作业号后立刻结束本轮，后台监控会在终态唤醒你。
- 命令失败先读真实报错再换方法，同一条命令不得原样重试超过两次。
- 临时脚本写到 .agent-tmp/ 下的固定文件名（允许覆盖）；最终产物只写用户指定位置。
- 最终回答：结论先行、简洁、带真实路径与数字；不要自言自语和过程性叙述。`;
}

export async function runLangGraphAgent(
  ctx: AgentCtx,
  cb: AgentCB,
  messages: AIMessage[],
): Promise<void> {
  const config = normalizeAgentRuntimeConfig(ctx.runtimeConfig);
  const locale = ctx.locale === 'en-US' ? 'en-US' : 'zh-CN';
  const planState = new AgentPlanState();
  if (ctx.resumePlan && planState.restore(ctx.resumePlan) && planState.isComplete()) {
    planState.reset();
  }
  const skillsDir = ctx.skillsDir || appPath('skills');
  const lsfSkillDir = ctx.lsfSkillDir || appPath('lsf_skills');
  const donauSkillDir = ctx.donauSkillDir || appPath('donau_skills');
  const userSkillsDir = ctx.userSkillsDir || dataPath('skills');
  let fullText = '';
  let lastCommand = '';
  let sameCommandCount = 0;
  let commandCount = 0;
  let consecutiveFailures = 0;
  const externalSignal = cb.sig();
  const submittedJobIds: string[] = [];
  let planCancelled = false;
  const executionPaused = () => externalSignal?.aborted || planCancelled || planState.cancelled
    || planState.reviewStatus === 'pending' || planState.reviewStatus === 'expired';

  const runCommand = lcTool(async ({ command }: { command: string }): Promise<string> => {
    if (executionPaused()) return '任务已停止或仍在等待计划审批，未执行命令。';
    const risk = classifyCommandRisk(command);
    cb.onToolCall('run_command', { command, risk });
    // 机器级灾难命令（关机/写盘/批量杀进程等）在任何确认之前硬拒绝，与原生引擎一致。
    if (isCatastrophicCommand(command)) {
      const msg = `Command blocked: machine-level destructive operation is never delegated to AI: ${command}`;
      cb.onToolResult('run_command', msg);
      return msg;
    }
    const normalized = command.trim().replace(/\s+/g, ' ');
    if (normalized === lastCommand) sameCommandCount += 1;
    else { lastCommand = normalized; sameCommandCount = 1; }
    if (sameCommandCount > MAX_SAME_COMMAND_REPEATS) {
      const msg = `Stopped: the same command repeated ${MAX_SAME_COMMAND_REPEATS + 1} times. Diagnose from the previous output instead of repeating.`;
      cb.onToolResult('run_command', msg);
      return msg;
    }
    if (commandCount >= config.maxCommands) {
      const msg = `Stopped: reached the ${config.maxCommands}-command budget for this turn. Summarize what you have so far.`;
      cb.onToolResult('run_command', msg);
      return msg;
    }
    const mustPlan = config.planningPolicy === 'always' || isSubmissionCommand(command);
    if (mustPlan && !planState.hasPlan()) {
      const msg = 'Command blocked: call set_plan first with verification for each step.';
      cb.onToolResult('run_command', msg);
      return msg;
    }
    // 确认策略与原生引擎一致：终止作业始终确认，其余按策略控制。
    if (isJobTerminationCommand(command) || requiresConfirmation(risk, config.confirmationPolicy)) {
      const decision = ctx.confirmCommand
        ? await ctx.confirmCommand(command, { risk, title: 'Agent 请求执行命令' })
        : false;
      if (!decision) {
        const msg = 'Command not authorized or confirmation expired: ' + command;
        cb.onToolResult('run_command', msg);
        return msg;
      }
    }
    if (executionPaused()) return '任务已暂停，未执行命令。';
    // 作业提交前检与去重守卫（与原生引擎对齐）
    let submissionClaim: JobSubmissionClaim | undefined;
    const isSubmit = isSubmissionCommand(command);
    if (isSubmit && ctx.jobSubmissionGuard) {
      const preflight = await preflightJobSubmission(
        command,
        { conversationKey: ctx.conversationKey, workflowRunDir: ctx.workflowRun?.runDir },
        (probe, timeout) => ctx.run(ctx.sid, probe, timeout),
      );
      if (!preflight.ok) {
        const msg = `[提交前检查未通过，尚未提交作业]\n${preflight.output}`;
        cb.onToolResult('run_command', msg);
        return msg;
      }
      const decision = await ctx.jobSubmissionGuard.prepare({
        sessionId: ctx.sid,
        conversationKey: ctx.conversationKey,
        workflowRunDir: ctx.workflowRun?.runDir,
        command,
        scheduler: ctx.scheduler,
        exec: (probe, timeout) => ctx.run(ctx.sid, probe, timeout),
      });
      if (decision.kind === 'reuse') {
        const existingIds = decision.record.jobIds;
        if (existingIds.length > 0) {
          submittedJobIds.push(...existingIds);
          ctx.onJobsSubmitted?.(existingIds);
        }
        const msg = `[IDEMPOTENT_REUSE] 相同提交已存在：${existingIds.join(', ')}。`;
        cb.onToolResult('run_command', msg);
        return msg;
      }
      if (decision.kind === 'busy') {
        const msg = '相同作业提交正在执行中，已跳过重复提交。';
        cb.onToolResult('run_command', msg);
        return msg;
      }
      if (decision.kind === 'unknown') {
        const msg = `[SUBMISSION_UNKNOWN] ${SUBMISSION_UNKNOWN_GUIDANCE}`;
        cb.onToolResult('run_command', msg);
        return msg;
      }
      submissionClaim = decision.claim;
    }
    if (executionPaused() || commandCount >= config.maxCommands) {
      if (submissionClaim) ctx.jobSubmissionGuard?.fail(submissionClaim);
      return '任务已暂停或预算已用完，未执行命令。';
    }
    // 预算在执行前预留：失败同样消耗额度，避免"换着失败命令"绕过上限。
    commandCount += 1;
    try {
      const timeout = /\b(?:bsub|sbatch|qsub|dsub)\b/.test(command) ? 60_000 : 30_000;
      const output = await ctx.run(ctx.sid, command, timeout);
      consecutiveFailures = 0;
      const text = clipHeadTail(String(output ?? ''), 12_000);
      cb.onToolResult('run_command', text || '(no output)');
      // 作业提交交接（与原生引擎一致）：仅真正提交命令才登记后台监控、计划置 waiting、停止本轮图。
      const ids = findSchedulerSubmissions(command).length > 0 ? extractSubmittedJobIds(String(output ?? '')) : [];
      if (ids.length > 0) {
        if (submissionClaim) {
          try { ctx.jobSubmissionGuard?.complete(submissionClaim, ids); } catch { /* ignore */ }
        }
        submittedJobIds.push(...ids);
        ctx.onJobsSubmitted?.(ids);
        const active = planState.activeStep();
        if (active) {
          try { cb.onPlanUpdate?.(planState.update(active.id, 'waiting', { summary: `作业 ${ids.join(', ')} 已提交，等待终态` }), active.id); } catch { /* 保留原状态 */ }
        }
      } else if (submissionClaim) {
        try { ctx.jobSubmissionGuard?.markUnknown(submissionClaim); } catch { /* ignore */ }
      }
      return text || '(no output)';
    } catch (err: any) {
      if (submissionClaim) {
        const rejected = isDefiniteSubmissionRejection(err);
        try {
          if (rejected) ctx.jobSubmissionGuard?.fail(submissionClaim);
          else ctx.jobSubmissionGuard?.markUnknown(submissionClaim);
        } catch { /* ignore */ }
      }
      consecutiveFailures += 1;
      const msg = `Command failed: ${err?.message || String(err)}`;
      cb.onToolResult('run_command', msg);
      // 连续失败达到阈值：中止图，而不是把提示丢给模型继续空转。
      if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
        throw new Error(`连续 ${MAX_CONSECUTIVE_FAILURES} 条命令失败，已停止本轮：${err?.message || String(err)}`);
      }
      return msg;
    }
  }, {
    name: 'run_command',
    description: 'Execute one shell command on the HPC cluster and return real output. One command per call.',
    schema: z.object({ command: z.string().describe('The shell command to execute') }),
  });

  const setPlan = lcTool(async ({ goal, steps }: { goal: string; steps: Array<{ title: string; verification: string }> }) => {
    cb.onToolCall('set_plan', { goal, steps });
    try {
      let plan = planState.set(goal, steps);
      const needsReview = !!ctx.reviewPlan && planNeedsReview(plan, config.planReview);
      if (needsReview) {
        plan = planState.markReview('pending');
        cb.onPlan?.(plan);
        const decision = await ctx.reviewPlan!(plan).catch(() => null);
        if (decision?.action === 'edit' && decision.steps) {
          planState.replaceSteps(decision.steps, Date.now(), decision.brief);
          plan = planState.markReview('edited');
          cb.onPlan?.(plan);
          const msg = `计划已创建并经用户修改后批准：${plan.goal}（${plan.steps.length} 步）。请按修改后的步骤执行：${JSON.stringify(plan.steps)}`;
          cb.onToolResult('set_plan', msg);
          return msg;
        }
        if (decision?.action === 'cancel') {
          const cancelled = planState.cancel();
          if (cancelled) cb.onPlan?.(cancelled);
          planCancelled = true;
          const msg = '用户已取消该计划，请立即停止本轮，不要执行任何操作。';
          cb.onToolResult('set_plan', msg);
          return msg;
        }
        if (decision?.action !== 'approve') {
          cb.onPlan?.(planState.markReview('expired'));
          planCancelled = true;
          const msg = '计划审批未确认（超时或连接断开），已暂停本轮，不得执行计划中的操作。';
          cb.onToolResult('set_plan', msg);
          return msg;
        }
        plan = planState.markReview('approved');
      }
      cb.onPlan?.(plan);
      const msg = `计划已创建并批准：${goal}（${plan.steps.length} 步）。先把第一步 update_plan_step 为 running。`;
      cb.onToolResult('set_plan', msg);
      return msg;
    } catch (err: any) {
      const msg = `创建计划失败: ${err?.message || String(err)}`;
      cb.onToolResult('set_plan', msg);
      return msg;
    }
  }, {
    name: 'set_plan',
    description: 'Create an execution plan with verification for every step (required before multi-step work).',
    schema: z.object({
      goal: z.string(),
      steps: z.array(z.object({ title: z.string(), verification: z.string() })).min(1).max(12),
    }),
  });

  const updatePlanStep = lcTool(async ({ id, status, summary, evidence }: { id: string; status: 'running' | 'waiting' | 'done' | 'failed' | 'skipped'; summary?: string; evidence?: string[] }) => {
    cb.onToolCall('update_plan_step', { id, status });
    try {
      const plan = planState.update(id, status, { summary, evidence });
      cb.onPlanUpdate?.(plan, id);
      const msg = `步骤 ${id} 已更新为 ${status}。`;
      cb.onToolResult('update_plan_step', msg);
      return msg;
    } catch (err: any) {
      const msg = `更新步骤失败: ${err?.message || String(err)}`;
      cb.onToolResult('update_plan_step', msg);
      return msg;
    }
  }, {
    name: 'update_plan_step',
    description: 'Mark a plan step running/waiting/done/failed/skipped with real evidence.',
    schema: z.object({
      id: z.string(),
      status: z.enum(['running', 'waiting', 'done', 'failed', 'skipped']),
      summary: z.string().optional(),
      evidence: z.array(z.string()).optional(),
    }),
  });

  const skillIndex = () => loadOrRefreshSkillIndex({ skillsDir, lsfSkillDir, donauSkillDir, userSkillsDir,
    indexPath: path.join(userSkillsDir, '.skill-index.json'), clusterSkills: getCachedClusterSkills(ctx.sid) });
  const readPage = createWebReader(ctx.profile);
  const reportRead = async (name: string, args: Record<string, unknown>, read: () => Promise<string> | string) => {
    cb.onToolCall(name, args);
    try {
      const result = await read();
      cb.onToolResult(name, result.slice(0, 600));
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      cb.onToolResult(name, message);
      return message;
    }
  };
  const readSkill = lcTool(input => reportRead('read_skill', input, () => {
    const page = readSkillPage(skillIndex(), input.source, input.filename, input.offset);
    return `[REFERENCE ONLY] ${page.source}:${page.filename}\n${page.footer}\n\n${page.content}`;
  }), {
    name: 'read_skill', description: 'Read the exact installed skill by source and filename. Continue long instructions by offset.',
    schema: z.object({ source: z.string(), filename: z.string().min(1).max(1000), offset: z.number().int().nonnegative().optional() }),
  });
  const webSearch = lcTool(input => reportRead('search_web', input, () => searchWeb(input, ctx.profile)), {
    name: 'search_web', description: 'Find public resources by keyword.',
    schema: z.object({ query: z.string().min(1).max(500) }),
  });
  const webRead = lcTool(input => reportRead('read_web_page', input, () => readPage(input)), {
    name: 'read_web_page', description: 'Read public page text, its source and the next offset.',
    schema: z.object({ url: z.string().url().max(2000), offset: z.number().int().nonnegative().optional() }),
  });
  const literatureSearch = lcTool(input => reportRead('search_public_resources', input, () => searchPublicResource(input)), {
    name: 'search_public_resources', description: 'Look up publication records and abstracts by title, keyword or DOI.',
    schema: z.object({ source: z.enum(['crossref', 'europepmc', 'ncbi', 'github', 'wikipedia']), query: z.string().min(1).max(500) }),
  });
  const searchSkills = lcTool(async ({ query }: { query: string }) => {
    cb.onToolCall('search_skills', { query });
    try {
      const matches = searchSkillIndex(skillIndex(), query, 8);
      const text = matches.length === 0
        ? `No skills found for "${query}".`
        : matches.map(m => `- ${m.name} | source=${m.source} | filename=${m.filename}\n  ${m.description}`).join('\n\n');
      cb.onToolResult('search_skills', `Found ${matches.length} skills`);
      return text;
    } catch (err: any) {
      const msg = `Skill search failed: ${err?.message || String(err)}`;
      cb.onToolResult('search_skills', msg);
      return msg;
    }
  }, {
    name: 'search_skills',
    description: 'Search the installed bioinformatics skill library for exact commands and templates.',
    schema: z.object({ query: z.string() }),
  });

  const searchWebApiTool = lcTool(async ({ query, maxResults }: { query: string; maxResults?: number }) =>
    reportRead('search_web_apis', { query, maxResults }, () => {
      const res = searchWebApis(query, maxResults);
      if (res.services.length === 0) return `No matching web APIs for "${query}".`;
      return res.services.map(s => `- ${s.id} (${s.name}): ${s.endpoints.map(e => `${e.id}[${e.method} ${e.path}]`).join(', ')}`).join('\n');
    }), {
    name: 'search_web_apis',
    description: 'Search 55+ curated bioinformatics data APIs (UniProt, Ensembl, NCBI, KEGG, AlphaFold, PDB, etc.).',
    schema: z.object({ query: z.string().min(1).max(200), maxResults: z.number().int().min(1).max(20).optional() }),
  });
  const callWebApiTool = lcTool(async ({ service, endpoint, params }: { service: string; endpoint: string; params?: Record<string, unknown> }) =>
    reportRead('call_web_api', { service, endpoint, params }, async () => {
      const res = await invokeWebApi(service, endpoint, params || {});
      if (res.ok === false) return `Web API error (${res.error.code}): ${res.error.message}`;
      return JSON.stringify({ service: res.service, endpoint: res.endpoint, url: res.url, data: res.data, text: res.text }).slice(0, 4000);
    }), {
    name: 'call_web_api',
    description: 'Invoke a registered public bioinformatics web API endpoint.',
    schema: z.object({ service: z.string().min(1), endpoint: z.string().min(1), params: z.record(z.string(), z.any()).optional() }),
  });
  const searchMcpTool = lcTool(async ({ query, serverId, maxResults }: { query?: string; serverId?: string; maxResults?: number }) =>
    reportRead('search_mcp_tools', { query, serverId, maxResults }, async () => {
      const hits = await searchEnabledMcpTools(query || '', { serverId, limit: maxResults ?? 15 });
      if (hits.length === 0) return `No MCP tools found for "${query || ''}".`;
      return hits.map(h => `- ${h.serverId}/${h.tool.name}: ${(h.tool.description || '').slice(0, 180)}`).join('\n');
    }), {
    name: 'search_mcp_tools',
    description: 'Search tools across user-configured enabled MCP servers.',
    schema: z.object({ query: z.string().max(200).optional(), serverId: z.string().max(80).optional(), maxResults: z.number().int().min(1).max(30).optional() }),
  });
  const callMcpTool = lcTool(async ({ serverId, tool, arguments: args }: { serverId: string; tool: string; arguments?: Record<string, unknown> }) =>
    reportRead('call_mcp_tool', { serverId, tool, arguments: args }, async () => {
      if (executionPaused()) return '任务已暂停，未调用外部工具。';
      const res = await invokeMcpTool(serverId, tool, args || {});
      if (!res.ok) return `MCP error (${res.serverId}/${res.tool}): ${res.error}`;
      return JSON.stringify({ serverId: res.serverId, tool: res.tool, data: res.parsed, text: res.parsed === undefined ? res.text : undefined }).slice(0, 4500);
    }), {
    name: 'call_mcp_tool',
    description: 'Invoke a tool on an enabled user-configured MCP server.',
    schema: z.object({ serverId: z.string().min(1), tool: z.string().min(1), arguments: z.record(z.string(), z.any()).optional() }),
  });

  const getWorkflowTool = lcTool(async ({ name }: { name?: string }) =>
    reportRead('get_workflow', { name }, async () => {
      const workflows = await loadWorkflows();
      const matched = name?.trim()
        ? matchWorkflows(workflows, name.trim(), 5)
        : workflows.filter(w => w.lifecycle?.state !== 'pending_disposal').slice(0, 12);
      if (matched.length === 0) return `No saved workflows matched "${name || ''}".`;
      return matched.map(wf => {
        const steps = (wf.steps || []).map((s, idx) => `  ${idx + 1}. ${s.title}`).join('\n');
        return `- ${wf.name} (id=${wf.id}): ${wf.description || ''}\n${steps}`;
      }).join('\n\n');
    }), {
    name: 'get_workflow',
    description: 'Search and inspect saved TRACE Lab bioinformatics workflows (ENCODE, HiDOG, BioSkills, user workflows) by keyword or name.',
    schema: z.object({ name: z.string().max(200).optional() }),
  });

  const llm = modelFor(ctx.profile);
  const { extraSystem, chatMessages } = splitLcMessages(messages);
  const schedulerSection = buildSchedulerPromptSection(ctx.scheduler, locale, {
    hasModule: ctx.moduleAvailable,
    installers: ctx.installers,
    jobConfig: ctx.clusterJobConfig,
  });
  const combinedSystemPrompt = [
    buildSystemPrompt(locale),
    schedulerSection,
    'Route first (TRACE Master Router): check matched saved workflows (get_workflow) FIRST before inventing pipeline steps, then call read_skill for matching installed skills, use search_web_apis/call_web_api across TRACE Lab\'s 70+ species-organized bio databases (wheat/rice/maize/Arabidopsis/human/model animals/livestock/microbes), and use search_mcp_tools/call_mcp_tool only for user-configured custom MCP servers. Cite returned URLs, open analysis/workflow/DB answers with a 1-line `> [!NOTE]` listing only the workflows/skills/databases truly consulted, and format answers cleanly with headings, bold metrics, tables, and callouts.',
    SCIENTIFIC_PLOTTING_GUIDANCE,
    extraSystem,
  ].filter(Boolean).join('\n\n');

  const agent = createReactAgent({
    llm,
    tools: [
      runCommand, setPlan, updatePlanStep, getWorkflowTool, searchSkills, readSkill,
      webSearch, webRead, literatureSearch,
      searchWebApiTool, callWebApiTool, searchMcpTool, callMcpTool,
    ],
    messageModifier: combinedSystemPrompt,
  });

  cb.onStep(1);
  try {
    const stream = await agent.stream(
      { messages: chatMessages },
      {
        streamMode: 'updates',
        // 用户的 maxSteps 映射为图的递归上限（LangGraph 硬限制，不依赖模型自觉）。
        recursionLimit: Math.max(6, config.maxSteps),
        // 用户点停止/看门狗超时：取消图执行，不再启动后续步骤。
        ...(externalSignal ? { signal: externalSignal } : {}),
      },
    );
    let stepIndex = 1;
    for await (const update of stream) {
      // 作业已提交或计划已取消：立刻结束本轮图（不轮询、不空转）。
      if (submittedJobIds.length > 0 || planCancelled) break;
      if (externalSignal?.aborted) break;
      for (const [node, state] of Object.entries(update as unknown as Record<string, { messages?: Array<{ content?: unknown; additional_kwargs?: Record<string, unknown> }> }>)) {
        if (node !== 'agent') continue;
        stepIndex += 1;
        cb.onStep(stepIndex);
        const msgs = state?.messages ?? [];
        for (const msg of msgs) {
          const reasoning = typeof msg.additional_kwargs?.reasoning_content === 'string'
            ? msg.additional_kwargs.reasoning_content
            : '';
          if (reasoning.trim()) {
            cb.onReason(reasoning);
          }
          const text = typeof msg.content === 'string' ? msg.content : '';
          if (text.trim()) {
            fullText = text;
            cb.onText(text);
          }
        }
      }
    }
    if (externalSignal?.aborted) {
      cb.onDone('__CANCELLED__');
      return;
    }
    if (planCancelled) {
      cb.onDone(locale === 'en-US'
        ? 'The plan was cancelled or unapproved; nothing was executed.'
        : '计划未获批准或已取消，本轮已停止，未执行任何操作。');
      return;
    }
    if (submittedJobIds.length > 0) {
      const uniqueIds = [...new Set(submittedJobIds)];
      const handoff = locale === 'en-US'
        ? `Submitted cluster job(s) **${uniqueIds.join(', ')}** and handed them off to background monitoring. Once finished, TRACE Lab will automatically verify the outputs and continue the next steps.`
        : `已提交集群作业 **${uniqueIds.join(', ')}** 并交由后台监控系统跟踪。作业结束后将自动验收日志与产物并继续后续步骤。`;
      const combined = fullText.trim() ? `${fullText.trim()}\n\n${handoff}` : handoff;
      cb.onDone(combined);
      return;
    }
    const finalText = fullText;
    const polished = config.answerPolish === 'off'
      ? finalText
      : await polishFinalAnswer(buildModel(ctx.profile), finalText, locale);
    cb.onDone(polished);
  } catch (err: any) {
    if (externalSignal?.aborted || err?.name === 'AbortError' || /aborted/i.test(String(err?.message || ''))) {
      cb.onDone('__CANCELLED__');
      return;
    }
    cb.onErr(err?.message || String(err));
  }
}
