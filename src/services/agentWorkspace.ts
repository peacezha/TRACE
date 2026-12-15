const STORAGE_KEY = 'trace_lab_agent_workspace';

export function normalizeAgentWorkspace(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function normalizeAgentWorkspaces(value: unknown): string[] {
  const source = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
  return [...new Set(source.map(item => normalizeAgentWorkspace(item).trim()).filter(Boolean))].slice(0, 20);
}

let cachedRawWorkspace: string | null | undefined;
let cachedParsedWorkspaces: string[] = [];

export function loadAgentWorkspaces(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === cachedRawWorkspace) return cachedParsedWorkspaces;
    cachedRawWorkspace = raw;
    cachedParsedWorkspaces = normalizeAgentWorkspaces(JSON.parse(raw || '[]'));
    return cachedParsedWorkspaces;
  } catch {
    return [];
  }
}

export function saveAgentWorkspaces(paths: string[]): string[] {
  const normalized = normalizeAgentWorkspaces(paths);
  const raw = JSON.stringify(normalized);
  localStorage.setItem(STORAGE_KEY, raw);
  cachedRawWorkspace = raw;
  cachedParsedWorkspaces = normalized;
  return normalized;
}

export function loadAgentWorkspace(): string {
  return loadAgentWorkspaces()[0] || '';
}

export function saveAgentWorkspace(path: string): string {
  const normalized = normalizeAgentWorkspace(path);
  saveAgentWorkspaces(normalized ? [normalized] : []);
  return normalized;
}

export function clearAgentWorkspace(): void {
  localStorage.removeItem(STORAGE_KEY);
  cachedRawWorkspace = null;
  cachedParsedWorkspaces = [];
}

/**
 * 本地文件分析的工作区提示条件：无集群会话（sessionId 为空或本地工作台）
 * 且未设置工作区。工作区是本地模式的必填项（AI 只能在工作区内读/新建），
 * 缺失时界面给出琥珀色提示。
 */
export function needsAgentWorkspaceHint(sessionId: string | null | undefined, workspace: string): boolean {
  const hasCluster = !!sessionId && sessionId !== 'local-workbench';
  return !hasCluster && !workspace.trim();
}
