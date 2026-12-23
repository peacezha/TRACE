import type { Workflow } from '@/shared/workflow';
import type { PreflightResult } from '@/shared/flowManifest';
import { formatWorkflowExecutionContext } from '@/shared/workflowExecution';

function preflightLines(preflight: PreflightResult | null | undefined): string[] {
  if (!preflight) {
    return ['环境尚未检查；当前步骤遇到明确缺项时再暂停询问，不扫描其他目录。'];
  }
  if (preflight.ready) {
    return ['环境检查已通过，直接执行，不重复预检。'];
  }
  const missing = [...preflight.software, ...preflight.references]
    .filter(item => item.required && !item.ok)
    .map(item => `${item.name}${item.detail ? `（${item.detail}）` : ''}`);
  return [
    `环境阻断：${missing.join('、') || '必需环境未就绪'}。只询问“补齐 / 改路径 / 停止”，不要搜索替代目录。`,
  ];
}

/** 启动前整体检查（preflight-run）结果摘要：passed=全部就绪；否则列出用户强制运行时接受的警告或交由对话推断确认的缺项 */
export interface PreRunCheckSummary {
  passed: boolean;
  acceptedWarnings?: string[];
  deferredToChat?: string[];
}

function preRunCheckLines(info: PreRunCheckSummary): string[] {
  if (info.passed) {
    return ['已完成启动前整体检查（软件/参考数据/输入数据/参数/步骤脚本），本次配置全部就绪；执行中遇到本次扫描未覆盖的新问题时再暂停询问用户。'];
  }
  const accepted = info.acceptedWarnings ?? [];
  if (accepted.length === 0 && (info.deferredToChat?.length ?? 0) > 0) {
    return ['已完成启动前整体检查，软件与固定环境未发现硬阻断；以下留空路径/参数交由你在对话中结合上下文与历史记录推断并向用户确认。'];
  }
  return [
    '启动前整体检查未全部通过，用户已明确接受以下问题并选择仍然开始运行：',
    ...accepted.map(item => `- ${item}`),
    '已接受的问题不要重复询问；执行中遇到以上列表之外的新问题时再暂停询问用户。',
  ];
}

const PLACEHOLDER_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** 汇总本次启动仍留空、需要 AI 结合对话上下文与历史记录推断并在对话中确认的输入/参数/参考路径。 */
export function collectUnresolvedWorkflowItems(
  workflow: Workflow,
  opts: {
    inputs?: string[];
    paramValues?: Record<string, string>;
    stepValues?: Record<number, Record<string, string>>;
    referenceOverrides?: Record<string, string>;
    skippedSteps?: number[];
  },
): string[] {
  const inputs = opts.inputs ?? [];
  const paramValues = opts.paramValues ?? {};
  const stepValues = opts.stepValues ?? {};
  const referenceOverrides = opts.referenceOverrides ?? {};
  const skippedSteps = opts.skippedSteps ?? [];
  const items: string[] = [];
  const seen = new Set<string>();
  const add = (text: string) => {
    const clean = text.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    items.push(clean);
  };

  const needInputs = !!workflow.manifest?.inputHint || workflow.params.some(p => /INPUT|DATA|FASTQ| SAMPLE/i.test(p.name));
  if (needInputs && inputs.length === 0) {
    add(workflow.manifest?.inputHint ? `输入数据目录（${workflow.manifest.inputHint}）` : '输入数据目录');
  }

  for (const p of workflow.params) {
    const required = p.required ?? !p.defaultValue;
    if (required && !(paramValues[p.name] ?? '').trim()) {
      add(`参数 ${p.label || p.name} (${p.name})`);
    }
  }

  workflow.steps.forEach((step, index) => {
    const n = index + 1;
    if (skippedSteps.includes(n)) return;
    for (const p of step.params || []) {
      const required = p.required ?? !p.defaultValue;
      if (required && !(stepValues[n]?.[p.name] ?? '').trim()) {
        add(`步骤 ${n} 参数 ${p.label || p.name} (${p.name})`);
      }
    }
  });

  const resolvedValues: Record<string, string> = { ...paramValues, ...referenceOverrides };
  if (!(resolvedValues.INPUT_DIR ?? '').trim() && inputs[0]) resolvedValues.INPUT_DIR = inputs[0];
  for (const ref of workflow.manifest?.references || []) {
    const override = (referenceOverrides[ref.name] ?? '').trim();
    if (override) continue;
    const leftover = [...new Set([...ref.path.matchAll(PLACEHOLDER_RE)].map(m => m[1]))]
      .filter(name => !(resolvedValues[name] ?? '').trim());
    if (leftover.length > 0 && ref.required) {
      add(`参考数据 ${ref.name}（占位符 ${leftover.join('、')}）`);
    }
  }

  return items;
}

function unresolvedChatLines(items: string[]): string[] {
  if (items.length === 0) return [];
  return [
    '',
    '以下输入或参数尚未在表单中填写，请先在对话中结合上文上下文、历史运行记录及必要的轻量只读核查推断最可能的候选路径/参数，再用 ask_user 给出具体选项让用户判断确认：',
    ...items.map(item => `- ${item}`),
    '用户确认后请先调用 update_workflow_run 写入确认后的 config（自动更新 run.json 与待执行步骤脚本 code/step-NN.sh），再继续执行流程。',
  ];
}

function executionProtocol(workflow: Workflow, run: { runId: string; runDir: string } | undefined): string[] {
  if (!run) {
    return [
      `使用已保存流程「${workflow.name}」（${workflow.id}）。`,
      '先读取流程的结构化步骤；需要正式执行时使用流程面板创建运行记录，不要把流程重新改写成长计划。',
    ];
  }
  return [
    formatWorkflowExecutionContext({ workflowId: workflow.id, runId: run.runId, runDir: run.runDir }),
    `开始或继续成品流程「${workflow.name}」。`,
    '参数、步骤脚本和进度已经写入 RUN/run.json；按当前未完成步骤执行，不重新规划、不重复已完成步骤。',
  ];
}

export function composeUseMessage(
  workflow: Workflow,
  preflight?: PreflightResult | null,
  run?: { runId: string; runDir: string },
): string {
  return [...executionProtocol(workflow, run), '', ...preflightLines(preflight)].join('\n');
}

export function composeRunMessage(
  workflow: Workflow,
  opts: {
    preflight?: PreflightResult | null;
    /** 启动前整体检查结论；提供时取代 preflight 摘要行（整体检查已覆盖环境核查） */
    preRunCheck?: PreRunCheckSummary;
    /** 留空待在对话中结合上下文/历史记录由 AI 推断并向用户确认的输入/参数/参考路径 */
    unresolvedForChat?: string[];
    inputs: string[];
    paramValues: Record<string, string>;
    stepValues?: Record<number, Record<string, string>>;
    referenceOverrides?: Record<string, string>;
    skippedSteps?: number[];
    stepCommandOverrides?: Record<number, string>;
    run?: { runId: string; runDir: string };
  },
): string {
  const lines = executionProtocol(workflow, opts.run);
  lines.push('');
  lines.push(...(opts.preRunCheck ? preRunCheckLines(opts.preRunCheck) : preflightLines(opts.preflight)));
  const deferred = [...new Set([...(opts.unresolvedForChat ?? []), ...(opts.preRunCheck?.deferredToChat ?? [])])];
  lines.push(...unresolvedChatLines(deferred));
  return lines.join('\n');
}

export function composeResumeRunMessage(
  workflow: Workflow,
  run: { runId?: string; runDir: string; status: string; currentStep?: number; totalSteps?: number },
): string {
  return [
    formatWorkflowExecutionContext({
      workflowId: workflow.id,
      runId: run.runId || run.runDir.split('/').pop() || 'run',
      runDir: run.runDir,
    }),
    `继续成品流程「${workflow.name}」，当前状态 ${run.status}，进度 ${run.currentStep ?? 0}/${run.totalSteps ?? workflow.steps.length}。`,
    '先读取服务端运行记录和当前步骤证据；跳过已完成步骤，从第一个未完成或失败步骤继续。',
    '如果正在等待用户决策，只展示必要信息和 2–4 个明确选项；如果有后台作业，交给监控器，不重复提交。',
  ].join('\n');
}
