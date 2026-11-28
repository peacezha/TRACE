export const WORKFLOW_RUN_MARKER = '[TRACE_WORKFLOW_RUN]';

export interface WorkflowExecutionContext {
  workflowId: string;
  runId: string;
  runDir: string;
  policy: 'isolated-run-v1';
}

export function normalizeWorkflowExecutionContext(value: unknown): WorkflowExecutionContext | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const parsed = value as Partial<WorkflowExecutionContext>;
  if (!parsed.workflowId || !parsed.runId || !parsed.runDir || parsed.policy !== 'isolated-run-v1') return null;
  const runDir = String(parsed.runDir).trim().replace(/\/+$/, '');
  if (!runDir || runDir.includes('..') || /[\r\n\0]/.test(runDir)) return null;
  return {
    workflowId: String(parsed.workflowId).slice(0, 200),
    runId: String(parsed.runId).slice(0, 300),
    runDir,
    policy: 'isolated-run-v1',
  };
}

/**
 * 从用户消息里提取 RUN 目录路径（用户直接贴路径询问「这个任务什么情况」的场景）。
 * 只匹配 trace_lab_flows/<flow>/03_workspace/runs/<runId> 形态的绝对路径，避免误绑普通目录。
 */
export function extractRunDirFromText(text: string): string | null {
  // runId 段只允许 ASCII slug 字符（<slug>-<时间戳>-<哈希>），避免把紧随路径的
  // 中文问句（如「…4fe4任务情况」）吞进路径。
  const match = String(text || '')
    .match(/(\/[^\s"'()]*\/(?:trace_lab|trace|hpclaw)_flows\/[^\s/"']+\/03_workspace\/runs\/[A-Za-z0-9._-]+)/);
  const runDir = match?.[1]?.replace(/\/+$/, '') || '';
  if (!runDir || runDir.includes('..')) return null;
  return runDir;
}

export function formatWorkflowExecutionContext(context: Omit<WorkflowExecutionContext, 'policy'>): string {
  return `${WORKFLOW_RUN_MARKER} ${JSON.stringify({ ...context, policy: 'isolated-run-v1' })}`;
}

export function parseWorkflowExecutionContext(text: string): WorkflowExecutionContext | null {
  const line = String(text || '').split(/\r?\n/).find(item => /^\[(?:TRACE|HPCLAW)_WORKFLOW_RUN\] /.test(item));
  if (!line) return null;
  try {
    return normalizeWorkflowExecutionContext(JSON.parse(line.slice(line.indexOf(']') + 1).trim()));
  } catch {
    return null;
  }
}

/** Remove protocol metadata only; keep the user's start/resume instruction readable. */
export function stripWorkflowExecutionMarkers(text: string): string {
  return text.split(/\r?\n/).filter(line => !parseWorkflowExecutionContext(line)).join('\n').trim();
}

export function workflowRunIdentity(context: WorkflowExecutionContext): string {
  return JSON.stringify([context.workflowId, context.runId, context.runDir.replace(/\/+$/, '')]);
}

/**
 * 从完整对话中恢复最近一次正式流程。调用方应在裁剪聊天窗口之前使用，
 * 避免长流程跑过多轮后最初的运行标记被传输预算丢弃。
 * 已解绑（detached）的运行目录会被跳过：集群上 RUN/run.json 被清理后，
 * 对话不再反复尝试恢复一个不存在的运行状态。
 */
export function findLatestWorkflowExecutionContext(
  messages: Array<{ content?: unknown }> = [],
): WorkflowExecutionContext | null {
  const detachedRunDirs = new Set<string>();
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const content = String(messages[index]?.content || '');
    const detached = parseWorkflowRunDetached(content);
    if (detached) detachedRunDirs.add(detached);
    const parsed = parseWorkflowExecutionContext(content);
    if (parsed && !detachedRunDirs.has(parsed.runDir)) return parsed;
  }
  return null;
}

// ─── 流程运行解绑标记 ─────────────────────────────────────────────────
// 集群上的 RUN 目录被删除/移动后，服务端回发 workflow_run_missing，前端把该标记
// 随系统消息写入对话存档：从后往前扫描时先遇到解绑标记即跳过对应运行上下文。
export const WORKFLOW_RUN_DETACHED_MARKER = '[TRACE_WORKFLOW_RUN_DETACHED]';

export function formatWorkflowRunDetached(runDir: string): string {
  return `${WORKFLOW_RUN_DETACHED_MARKER} ${JSON.stringify({ runDir: String(runDir || '') })}`;
}

/** 解析消息里的运行解绑标记，返回 runDir；没有则返回 null。 */
export function parseWorkflowRunDetached(text: string): string | null {
  const line = String(text || '').split(/\r?\n/).find(item => /^\[(?:TRACE|HPCLAW)_WORKFLOW_RUN_DETACHED\] /.test(item));
  if (!line) return null;
  try {
    const parsed = JSON.parse(line.slice(line.indexOf(']') + 1).trim());
    const runDir = typeof parsed?.runDir === 'string' ? parsed.runDir.trim() : '';
    return runDir || null;
  } catch {
    return null;
  }
}

/** 去掉消息中的所有解绑标记行，返回剩余可读文本（渲染时用）。 */
export function stripWorkflowRunDetachedMarkers(text: string): string {
  return String(text || '')
    .split(/\r?\n/)
    .filter(line => !/^\[(?:TRACE|HPCLAW)_WORKFLOW_RUN_DETACHED\]/.test(line.trim()))
    .join('\n')
    .trim();
}

// ─── 对话内流程配置卡标记 ─────────────────────────────────────────────
// AI（或前端流程匹配 chips）在消息中输出该标记时，前端不显示原始标记文本，
// 改渲染 WorkflowConfigCard 表单卡片，让用户点点点配置参数/输入后直接运行。
export const WORKFLOW_CONFIGURE_MARKER = '[TRACE_WORKFLOW_CONFIGURE]';

export interface WorkflowConfigureDirective {
  workflowId: string;
}

export function normalizeWorkflowConfigureDirective(value: unknown): WorkflowConfigureDirective | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const workflowId = String((value as Partial<WorkflowConfigureDirective>).workflowId || '').trim();
  if (!workflowId || workflowId.length > 200 || /[\r\n\0]/.test(workflowId)) return null;
  return { workflowId };
}

export function formatWorkflowConfigureDirective(directive: WorkflowConfigureDirective): string {
  return `${WORKFLOW_CONFIGURE_MARKER} ${JSON.stringify({ workflowId: directive.workflowId })}`;
}

/** 解析消息里的流程配置标记（单行独立标记；只取第一条）。 */
export function parseWorkflowConfigureDirective(text: string): WorkflowConfigureDirective | null {
  const line = String(text || '').split(/\r?\n/).find(item => /^\[(?:TRACE|HPCLAW)_WORKFLOW_CONFIGURE\]/.test(item.trim()));
  if (!line) return null;
  try {
    return normalizeWorkflowConfigureDirective(JSON.parse(line.trim().slice(line.trim().indexOf(']') + 1).trim()));
  } catch {
    return null;
  }
}

/** 去掉消息中的所有配置标记行，返回剩余可读文本（渲染卡片时用）。 */
export function stripWorkflowConfigureDirectives(text: string): string {
  return String(text || '')
    .split(/\r?\n/)
    .filter(line => !/^\[(?:TRACE|HPCLAW)_WORKFLOW_CONFIGURE\]/.test(line.trim()))
    .join('\n')
    .trim();
}
