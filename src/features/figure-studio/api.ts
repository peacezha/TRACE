import type {
  ArtboardConfig,
  CanvasItem,
  FigureDataSource,
  FigureProject,
  FigureSkillMeta,
  FigureStudioChatEvent,
  JournalStyleId,
} from '@/shared/figureStudio';
import type { AIProfile } from '../../services/aiProfile';

import { closeSseReader, InterruptedAgentStream, readAgentEvents } from '../../services/sseReaderLifecycle';

export class FigureProjectConflict extends Error {
  constructor(message: string, readonly project: FigureProject | null) {
    super(message);
  }
}

export type FigureChatStreamEvent = FigureStudioChatEvent;

async function parseJsonOrThrow(res: Response): Promise<any> {
  const data = await res.json().catch(() => null);
  if (res.status === 409 && data?.code === 'figure_project_conflict') {
    throw new FigureProjectConflict(data.error || '画板已在其他窗口修改', data.project ?? null);
  }
  if (!data && res.ok) throw new Error('绘图服务返回了无效数据');
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (HTTP ${res.status})`);
  }
  return data;
}

export async function fetchPlottingSkills(params?: { q?: string; category?: string }): Promise<FigureSkillMeta[]> {
  const qs = new URLSearchParams();
  if (params?.q) qs.set('q', params.q);
  if (params?.category && params.category !== 'all') qs.set('category', params.category);
  const res = await fetch(`/api/figure-studio/skills${qs.toString() ? `?${qs}` : ''}`);
  const data = await parseJsonOrThrow(res);
  return Array.isArray(data.skills) ? data.skills : [];
}

export async function fetchPlottingSkillDetail(id: string): Promise<{ meta: FigureSkillMeta; content: string }> {
  const res = await fetch(`/api/figure-studio/skills/${encodeURIComponent(id)}`);
  return parseJsonOrThrow(res);
}

export async function listFigureProjects(): Promise<FigureProject[]> {
  const res = await fetch('/api/figure-studio/projects');
  const data = await parseJsonOrThrow(res);
  if (!Array.isArray(data.projects)) throw new Error('读取画板列表失败');
  return data.projects;
}

export async function createFigureProject(name?: string): Promise<FigureProject> {
  const res = await fetch('/api/figure-studio/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  });
  const data = await parseJsonOrThrow(res);
  return data.project;
}

export async function saveFigureProject(project: FigureProject, expectedUpdatedAt?: string | null): Promise<FigureProject> {
  const res = await fetch(`/api/figure-studio/projects/${encodeURIComponent(project.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project, expectedUpdatedAt }),
  });
  const data = await parseJsonOrThrow(res);
  if (data.project?.id !== project.id || !data.project.updatedAt) throw new Error('未收到画板保存确认');
  return data.project;
}

export async function removeFigureProject(id: string, expectedUpdatedAt?: string): Promise<FigureProject[]> {
  const query = expectedUpdatedAt ? `?${new URLSearchParams({ expectedUpdatedAt })}` : '';
  const res = await fetch(`/api/figure-studio/projects/${encodeURIComponent(id)}${query}`, {
    method: 'DELETE',
  });
  const data = await parseJsonOrThrow(res);
  if (!Array.isArray(data.projects)) throw new Error('读取画板列表失败');
  return data.projects;
}

export async function uploadLocalFigureFile(file: File): Promise<
  | { kind: 'dataset'; dataset: FigureDataSource }
  | { kind: 'image'; name: string; url: string; svgMarkup?: string }
> {
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/figure-studio/upload-local', {
    method: 'POST',
    body: form,
  });
  return parseJsonOrThrow(res);
}

export async function attachClusterDataFile(sessionId: string, remotePath: string): Promise<FigureDataSource> {
  const res = await fetch('/api/figure-studio/attach-cluster-file', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-SSH-Session-Id': sessionId,
    },
    body: JSON.stringify({ path: remotePath, sessionId }),
  });
  const data = await parseJsonOrThrow(res);
  return data.dataset;
}

export async function attachDemoDataset(demoId: 'volcano-deg' | 'expression-heatmap' | 'kegg-enrichment'): Promise<FigureDataSource> {
  const res = await fetch('/api/figure-studio/attach-demo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ demoId }),
  });
  const data = await parseJsonOrThrow(res);
  return data.dataset;
}

export async function rerunFigureScript(params: {
  language: 'python' | 'r' | 'javascript';
  code: string;
  executedOn: 'local' | 'cluster';
  journalStyle?: JournalStyleId;
  dataSources?: FigureDataSource[];
  sessionId?: string | null;
}): Promise<{
  ok: boolean;
  exitCode?: number | null;
  generatedFiles: Array<{ name: string; url: string; ext: 'svg' | 'png'; svgMarkup?: string; width: number; height: number }>;
  stdout: string;
  stderr: string;
  error?: string;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.sessionId) headers['X-SSH-Session-Id'] = params.sessionId;
  const res = await fetch('/api/figure-studio/run-script', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function decomposeSvgComponent(params: {
  svgMarkup: string;
  title?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  groupId?: string;
  fontFamily?: string;
  script?: unknown;
  granularity?: 'fine' | 'atomic';
}): Promise<{ decomposed: boolean; items: CanvasItem[]; message?: string }> {
  const res = await fetch('/api/figure-studio/decompose-svg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return parseJsonOrThrow(res);
}

export async function streamFigureStudioChat(params: {
  profile: AIProfile;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  selectedSkillIds: string[];
  dataSources: FigureDataSource[];
  currentItems: CanvasItem[];
  sessionId?: string | null;
  signal?: AbortSignal;
  onEvent: (event: FigureChatStreamEvent) => void;
}): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (params.sessionId) headers['X-SSH-Session-Id'] = params.sessionId;

  const res = await fetch('/api/figure-studio/chat/stream', {
    method: 'POST',
    headers,
    signal: params.signal,
    body: JSON.stringify({
      profile: params.profile,
      messages: params.messages,
      artboard: params.artboard,
      journalStyle: params.journalStyle,
      selectedSkillIds: params.selectedSkillIds,
      dataSources: params.dataSources,
      currentItems: params.currentItems,
      sessionId: params.sessionId || undefined,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    throw new Error(err?.error || `对话请求失败 (HTTP ${res.status})`);
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error('无法建立流式响应通道');
  let completed = false;
  try {
    for await (const ev of readAgentEvents(reader, () => !params.signal?.aborted)) {
      if (ev.type === 'error') throw new Error(ev.error || ev.message || '绘图请求失败');
      params.onEvent(ev);
      if (ev.type === 'done') completed = true;
    }
    if (!completed && !params.signal?.aborted) throw new InterruptedAgentStream();
  } catch (err) {
    if (err instanceof InterruptedAgentStream) throw new Error('绘图连接中断，请检查画板中已生成的组件后重试。');
    throw err;
  } finally {
    await closeSseReader(reader, completed ? 'completed' : 'error');
  }
}
