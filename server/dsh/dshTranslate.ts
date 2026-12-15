// dsh sdk 通道 SessionEvent → TRACE SSE 事件的纯翻译层（无 IO，单测友好）。
// 输入是 session.event 通知里的完整事件信封 {type, seq, time, data}（dsh-session 的
// SessionEvent）；与 0.1.0 的 events.mux 帧不同，assistant/message 是整步快照而非
// delta——这里把每条 assistant 消息的文本块整体作为一段 content 发出，流式刷新由
// 前端按消息边界渲染。
// 产出形状与前端既有契约一致：content/reasoning/tool_call/tool_result/step/done/error。
// 审批与反问不再经过翻译层：sdk 协议不回传 approval/request 与 user-questions/request
// 瀑布（它们是会话内审计事件 approval/asked|decided + ask_user_question 工具调用），
// 交互由插件内 HTTP 应答器 → /api/bridge/interaction/* → 各 runner 注册的
// interaction handler 完成（见 bridgeState.registerDshInteractionHandler）。

import { redactDshSensitiveText } from './dshConfigSafety';

export interface TranslateState {
  sessionId: string;
  /** 已流出的正文累计（每条 assistant/message 的文本依次拼接），turn/end 时回填 done.content */
  accumulatedText: string;
  /** 最近一条 assistant/message 的快照正文（给 done.content 兜底） */
  lastAssistantText: string;
  /** 最近一次 compaction/summary 产出的摘要正文（供 /compact 原生指令结束时展示） */
  lastCompactionSummary?: string;
  /** tool/call 的 callId → name，供 tool/result 找回工具名 */
  toolNames: Map<string, string>;
  toolArguments: Map<string, unknown>;
}

export function createTranslateState(sessionId: string): TranslateState {
  return {
    sessionId,
    accumulatedText: '',
    lastAssistantText: '',
    toolNames: new Map(),
    toolArguments: new Map(),
  };
}

export interface TranslatorHooks {
  send: (event: any) => void;
  locale?: 'zh-CN' | 'en-US';
  onToolOutcome?: (meta: { name: string; args: unknown; result: string; failed: boolean }) => void;
}

export interface DshTranslator {
  translateEvent: (event: any, state: TranslateState) => void;
}

function tryParseJson(text: unknown): unknown {
  if (typeof text !== 'string') return text ?? {};
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** 提取消息 content 里的纯文本块（忽略 reasoning/image/file 等非文本块）。 */
function textOf(content: unknown, joiner = ''): string {
  if (!Array.isArray(content)) return '';
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text as string)
    .join(joiner);
}

export function createTranslator(hooks: TranslatorHooks): DshTranslator {
  const send = hooks.send;
  const zh = hooks.locale !== 'en-US';

  const translateAssistantMessage = (data: any, state: TranslateState): void => {
    const content = data?.message?.content;
    if (!Array.isArray(content)) return;
    // 先发出 reasoning 再发出 content：前端流式思考面板依赖 !streamingContent 判断是否自动展开。
    const reasoning = content
      .filter(block => block?.type === 'reasoning' && typeof block.text === 'string')
      .map(block => block.text as string)
      .join('');
    if (reasoning) send({ type: 'reasoning', content: reasoning });
    const text = textOf(content);
    if (text) {
      state.lastAssistantText = text;
      state.accumulatedText += text;
      send({ type: 'content', content: text });
    }
  };

  const translateToolCall = (data: any, state: TranslateState): void => {
    const name = typeof data?.name === 'string' && data.name ? data.name : 'tool';
    const args = tryParseJson(data?.arguments);
    if (data?.callId !== undefined && data?.callId !== null) {
      state.toolNames.set(String(data.callId), name);
      state.toolArguments.set(String(data.callId), args);
    }
    send({ type: 'tool_call', name, args });
  };

  const translateToolResult = (data: any, state: TranslateState): void => {
    // dsh-session 的 tool/result：data.message = ToolResultMessage
    // { role:'tool', toolCallId, isError?, content: ContentBlock[]（文本块直接内联） }。
    const message = data?.message;
    if (!message || !Array.isArray(message.content)) return;
    const callId = String(message.toolCallId ?? '');
    const name = state.toolNames.get(callId) || 'tool';
    const args = state.toolArguments.get(callId) as { command?: unknown } | undefined;
    state.toolArguments.delete(callId);
    let result = textOf(message.content, '\n');
    if (message.isError || data?.isError) result = `[error] ${result}`;
    hooks.onToolOutcome?.({ name, args, result, failed: Boolean(message.isError || data?.isError) });
    send({ type: 'tool_result', name, result, ...(name === 'run_command' && typeof args?.command === 'string' ? { command: args.command } : {}) });
  };

  const translateEvent = (event: any, state: TranslateState): void => {
    try {
      if (!event || typeof event !== 'object') return;
      const data = event.data;
      switch (event.type) {
        case 'assistant/message':
          translateAssistantMessage(data, state);
          return;
        case 'tool/call':
          translateToolCall(data, state);
          return;
        case 'tool/result':
          translateToolResult(data, state);
          return;
        case 'step/start': {
          if (typeof data?.step === 'number') send({ type: 'step', step: data.step });
          return;
        }
        case 'compaction/start': {
          send({
            type: 'status',
            phase: 'working',
            message: zh ? 'DSH 正在压缩早期上下文并生成摘要…' : 'DSH is compacting earlier context into a summary…',
          });
          return;
        }
        case 'compaction/summary': {
          const summary = textOf(data?.summary, '\n').trim();
          if (summary) state.lastCompactionSummary = summary;
          const count = Array.isArray(data?.shadowedSeqs) ? data.shadowedSeqs.length : 0;
          const tokens = typeof data?.shadowedTokenCount === 'number' ? data.shadowedTokenCount : undefined;
          const model = typeof data?.model === 'string' ? data.model : undefined;
          send({
            type: 'compacted',
            count,
            ...(tokens !== undefined ? { tokens } : {}),
            ...(model ? { model } : {}),
            ...(summary ? { summary } : {}),
          });
          return;
        }
        case 'compaction/end': {
          if (typeof data?.error === 'string' && data.error) {
            send({
              type: 'status',
              phase: 'working',
              message: zh
                ? `上下文压缩未完成：${redactDshSensitiveText(data.error)}`
                : `Context compaction failed: ${redactDshSensitiveText(data.error)}`,
            });
          } else {
            send({
              type: 'status',
              phase: 'working',
              message: zh ? '上下文压缩已完成，正在继续…' : 'Context compaction completed; continuing…',
            });
          }
          return;
        }
        case 'llm/retry': {
          const retry = typeof data?.retry === 'number' ? data.retry : 1;
          const maxRetries = typeof data?.maxRetries === 'number' ? data.maxRetries : undefined;
          const delaySec = typeof data?.delayMs === 'number' ? Math.max(1, Math.round(data.delayMs / 1000)) : 2;
          const code = typeof data?.failure?.code === 'string' ? redactDshSensitiveText(data.failure.code) : '';
          send({
            type: 'status',
            phase: 'working',
            message: zh
              ? `模型请求临时波动${code ? `（${code}）` : ''}，${delaySec}s 后进行第 ${retry}${maxRetries ? `/${maxRetries}` : ''} 次自动重试…`
              : `Transient model error${code ? ` (${code})` : ''}; retrying (${retry}${maxRetries ? `/${maxRetries}` : ''}) in ${delaySec}s…`,
          });
          return;
        }
        case 'llm/retry-started': {
          const retry = typeof data?.retry === 'number' ? data.retry : 1;
          send({
            type: 'status',
            phase: 'working',
            message: zh ? `正在执行第 ${retry} 次模型重试…` : `Running retry attempt #${retry}…`,
          });
          return;
        }
        case 'todo/write': {
          const todos = Array.isArray(data?.todos)
            ? data.todos
                .filter((item: any) => item && typeof item.content === 'string')
                .map((item: any) => ({
                  content: String(item.content),
                  status: item.status === 'completed' || item.status === 'in_progress' ? item.status : 'pending',
                }))
            : [];
          send({ type: 'dsh_todo', todos });
          const done = todos.filter((item: any) => item.status === 'completed').length;
          if (todos.length > 0) {
            send({
              type: 'status',
              phase: 'working',
              message: zh
                ? `DSH 任务清单已更新（${done}/${todos.length} 已完成）`
                : `DSH todo list updated (${done}/${todos.length} completed)`,
            });
          }
          return;
        }
        case 'goal/change': {
          const op = typeof data?.operation === 'string' ? data.operation : 'update';
          const goal = data?.goal || data?.cleared;
          if (goal && typeof goal === 'object') {
            send({
              type: 'dsh_goal',
              operation: op,
              goal: {
                objective: typeof goal.objective === 'string' ? goal.objective : '',
                phase: typeof goal.phase === 'string' ? goal.phase : op,
                roundsStarted: typeof goal.roundsStarted === 'number' ? goal.roundsStarted : undefined,
                maxGoalRounds: typeof goal.maxGoalRounds === 'number' ? goal.maxGoalRounds : undefined,
              },
            });
            const phase = typeof goal.phase === 'string' ? goal.phase : op;
            const roundLabel = typeof goal.roundsStarted === 'number' && typeof goal.maxGoalRounds === 'number'
              ? ` (${goal.roundsStarted}/${goal.maxGoalRounds})`
              : '';
            send({
              type: 'status',
              phase: 'working',
              message: zh
                ? `DSH 目标模式 [${phase}]${roundLabel}：${String(goal.objective || '').slice(0, 60)}`
                : `DSH Goal [${phase}]${roundLabel}: ${String(goal.objective || '').slice(0, 60)}`,
            });
          }
          return;
        }
        case 'tool/ptc-dispatch-start': {
          const name = typeof data?.name === 'string' && data.name ? data.name : 'tool';
          send({
            type: 'ptc_subcall',
            phase: 'start',
            name,
            args: data?.arguments,
          });
          return;
        }
        case 'tool/ptc-dispatch': {
          const name = typeof data?.name === 'string' && data.name ? data.name : 'tool';
          const failed = Boolean(data?.isError);
          const resultText = textOf(data?.content, '\n');
          send({
            type: 'ptc_subcall',
            phase: 'end',
            name,
            args: data?.arguments,
            result: failed ? `[error] ${resultText}` : resultText,
            failed,
          });
          return;
        }
        case 'plan/mode': {
          const active = data?.active === true || data?.mode === 'plan' || data?.enabled === true;
          send({ type: 'dsh_plan_mode', active });
          send({
            type: 'status',
            phase: 'working',
            message: active
              ? (zh ? 'DSH 已进入任务规划模式（只读勘察并制定方案）…' : 'DSH entered Plan Mode (read-only exploration and planning)…')
              : (zh ? 'DSH 已退出任务规划模式，继续执行…' : 'DSH exited Plan Mode; continuing…'),
          });
          return;
        }
        case 'command/run': {
          const cmdName = typeof data?.name === 'string' ? data.name : '';
          if (cmdName) {
            send({
              type: 'status',
              phase: 'working',
              message: zh ? `正在执行 DSH 原生指令 /${cmdName}…` : `Running DSH native command /${cmdName}…`,
            });
          }
          return;
        }
        case 'turn/end': {
          const kind = data?.reason?.kind;
          if (kind === 'error') {
            const failure = data.reason.error || {};
            const code = typeof failure.code === 'string' && failure.code ? redactDshSensitiveText(failure.code) : 'UNKNOWN';
            const detail = redactDshSensitiveText(failure.message || 'dsh 未提供详细错误信息');
            // 同步写服务端日志：此类错误只发前端的话，排查（如 QUOTA 余额不足）时无迹可查
            console.error('[dsh] 引擎执行失败（%s）: %s', code, detail);
            const error = zh ? `dsh 引擎执行失败（${code}）：${detail}` : `DSH execution failed (${code}): ${detail}`;
            const hint = code !== 'HTTP_404' ? '' : zh
              ? '\n请检查模型名称和 AI 接口地址。DSH 需要 Anthropic Messages 接口。若自定义网关只支持 Chat Completions，可在“配置 AI”中切换到“TRACE 原生智能体”。'
              : '\nCheck the model name and API address. DSH requires the Anthropic Messages API. For a Chat Completions-only gateway, select the native TRACE agent in AI settings.';
            send({ type: 'error', error: error + hint });
            return;
          }
          if (kind === 'aborted') {
            send({ type: 'done', content: '__CANCELLED__' });
            return;
          }
          if (kind && kind !== 'completed') {
            // blocked / max-tokens / interrupted / forked 等：不是正常完成。
            console.error('[dsh] 引擎异常结束（%s）', kind);
            send({ type: 'error', error: zh ? `dsh 引擎异常结束（${redactDshSensitiveText(kind)}）` : `DSH ended unexpectedly (${redactDshSensitiveText(kind)})` });
            return;
          }
          // 最后一条 assistant/message 才是面向用户的结论；各步中间分析只用于执行记录。
          const content = state.lastAssistantText || state.accumulatedText;
          if (content.trim()) send({ type: 'done', content, authoritative: true });
          else {
            console.error('[dsh] 引擎已结束，但没有返回可显示的回答');
            send({ type: 'error', error: zh ? 'dsh 引擎已结束，但没有返回可显示的回答' : 'DSH ended without a displayable answer; results have not been verified.' });
          }
          return;
        }
        default:
          // turn/start、step/end、system/message、user/message、request/header、
          // request/context、session/title、permission/preset、sandbox/mode、
          // approval/policy、approval/asked|decided（审计对）、agent/inbox/spliced、
          // session-log-deepseek/delivery-accepted 等一律忽略。
          return;
      }
    } catch (err) {
      console.warn('[dsh] 事件翻译异常（已忽略）: %s', err instanceof Error ? err.message : String(err));
    }
  };

  return { translateEvent };
}
