import { type FormEvent, memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  Download,
  Eye,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  Loader2,
  NotebookPen,
  Palette,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  WifiOff,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { FileEntry } from '../../shared/fileTransfer';
import { findLatestAgentPlanCheckpoint } from '../../shared/chatPlan';
import AgentPlanPanel, { type AgentPlanPanelPlan } from '../components/AgentPlanPanel';
import { extractFilePaths } from '../components/rich-content';
import { isWindowsAbsolutePath } from '../components/rich-content/ContentFetcher';
import { loadAgentWorkspaces } from '../services/agentWorkspace';
import { listRemoteFiles, searchRemote, statRemote } from '../features/file-transfer/api';
import FilePreview from '../features/file-transfer/FilePreview';
import type { EndpointOption } from '../features/file-transfer/FileTransferWorkspace';
import { useI18n, useWorkflowLocale } from '../i18n';
import { projectDisplayName, taskDisplayName } from './displayNames';
import { toDisplayError } from '../utils/displayError';
import type { AllClusterJobsEntry } from '../hooks/useAllClusterJobs';
import { openTask, type LabTask, useLab } from './store';
import {
  cleanExtractedPath,
  extractWorkingDirectoryInfo,
  normalizePosixPath,
  parentDirOf,
  resolveLocalPathCandidates,
  resolveRemotePathCandidates,
} from './workingDirectory';

export type LabWorkspaceView = 'chat' | 'workflow' | 'workflowManage' | 'cluster' | 'webapis' | 'figures';

function RunningOverviewPill({
  tasks,
  projects,
  clusterJobsBySession,
  onSelectTask,
  onOpenClusterJobs,
  onOpenCompute,
}: {
  tasks: LabTask[];
  projects: Array<{ id: string; name: string }>;
  clusterJobsBySession?: Record<string, AllClusterJobsEntry>;
  onSelectTask?: (taskId: string) => void;
  onOpenClusterJobs?: (sessionId: string) => void;
  onOpenCompute?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const activeTasks = useMemo(
    () => tasks.filter(t => t.status === 'running' || t.status === 'waiting')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [tasks],
  );
  const clusters = useMemo(
    () => Object.values(clusterJobsBySession || {}),
    [clusterJobsBySession],
  );
  const runningJobs = clusters.reduce((sum, c) => sum + c.running, 0);
  const pendingJobs = clusters.reduce((sum, c) => sum + c.pending, 0);
  const hasActivity = activeTasks.length > 0 || runningJobs > 0 || pendingJobs > 0;

  const isEnglish = useWorkflowLocale() === 'en-US';
  const projectNameOf = (id: string) => projectDisplayName(projects.find(p => p.id === id), isEnglish);

  const label = hasActivity
    ? [
        activeTasks.length > 0 ? (isEnglish ? `${activeTasks.length} task${activeTasks.length === 1 ? '' : 's'}` : `${activeTasks.length} 任务`) : '',
        runningJobs > 0 ? `${runningJobs} ${isEnglish ? 'running' : '运行'}` : '',
        pendingJobs > 0 ? `${pendingJobs} ${isEnglish ? 'pending' : '排队'}` : '',
      ].filter(Boolean).join(' · ')
    : '运行概览';

  return (
    <div className="lab-running-wrap" ref={rootRef}>
      <button
        type="button"
        className={`lab-header-chip lab-running-pill${hasActivity ? ' is-active' : ''}`}
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        title="查看正在运行的任务与集群作业"
        data-testid="running-tasks-pill"
      >
        <span className={`lab-running-dot${hasActivity ? ' is-live' : ''}`} />
        <Activity size={13} />
        <span>{label}</span>
      </button>
      {open && (
        <div className="lab-running-popover" role="region" aria-label="运行中的任务与集群作业">
          <div className="lab-running-popover-head">
            <span>正在运行的任务与作业</span>
            {onOpenCompute && (
              <button
                type="button"
                className="lab-text-button"
                onClick={() => { setOpen(false); onOpenCompute(); }}
              >
                打开计算面板
              </button>
            )}
          </div>
          <div className="lab-running-section">
            <div className="lab-running-section-title">进行中的分析任务 ({activeTasks.length})</div>
            {activeTasks.length > 0 ? (
              <ul className="lab-running-list">
                {activeTasks.slice(0, 6).map(item => (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        if (onSelectTask) onSelectTask(item.id);
                        else openTask(item.id);
                      }}
                    >
                      <span className={`lab-running-item-dot is-${item.status}`} />
                      <span className="lab-running-item-main">
                        <b data-user-content="true">{taskDisplayName(item.title || '未命名任务', isEnglish)}</b>
                        <small>
                          {item.status === 'running' ? '进行中' : '等待输入'}
                          {projectNameOf(item.projectId) ? ` · ${projectNameOf(item.projectId)}` : ''}
                        </small>
                      </span>
                      <ArrowUpRight size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="lab-running-empty">当前没有进行中的 AI/分析任务</p>
            )}
          </div>
          <div className="lab-running-section">
            <div className="lab-running-section-title">
              集群队列作业 ({runningJobs} 运行 · {pendingJobs} 排队)
            </div>
            {clusters.length > 0 ? (
              <ul className="lab-running-list">
                {clusters.map(cluster => (
                  <li key={cluster.sessionId}>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenClusterJobs?.(cluster.sessionId);
                      }}
                    >
                      <Cpu size={13} />
                      <span className="lab-running-item-main">
                        <b>{cluster.username}@{cluster.host}</b>
                        <small>
                          {cluster.error
                            ? `状态获取失败`
                            : (isEnglish ? `Running: ${cluster.running} · Pending: ${cluster.pending}` : `运行 ${cluster.running} · 排队 ${cluster.pending}`)
                              + (cluster.scheduler ? ` · ${cluster.scheduler}` : '')}
                        </small>
                      </span>
                      <ArrowUpRight size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="lab-running-empty">尚未连接集群，本地任务在上方展示</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function LabHeader({
  workspaceView = 'chat',
  aiModelLabel,
  aiConfigured = true,
  computeLabel,
  hasCluster = false,
  clusterConnectionState = 'connected',
  clusterDisconnectError,
  clusterOtpRequired = false,
  onReconnectCluster,
  clusterJobsBySession,
  onOpenAiSettings,
  onOpenCompute,
  onOpenClusterJobs,
  onSelectRunningTask,
  onBackToChat,
}: {
  workspaceView?: LabWorkspaceView;
  aiModelLabel?: string;
  aiConfigured?: boolean;
  computeLabel?: string;
  hasCluster?: boolean;
  clusterConnectionState?: 'connected' | 'reconnecting' | 'disconnected';
  clusterDisconnectError?: string;
  clusterOtpRequired?: boolean;
  onReconnectCluster?: () => void;
  clusterJobsBySession?: Record<string, AllClusterJobsEntry>;
  onOpenAiSettings?: () => void;
  onOpenCompute?: () => void;
  onOpenClusterJobs?: (sessionId: string) => void;
  onSelectRunningTask?: (taskId: string) => void;
  onBackToChat?: () => void;
} = {}) {
  const { state, setState, layout, panelsOpen, togglePanels } = useLab();
  const task = state.tasks.find(item => item.id === state.taskId) ?? state.tasks[0];
  const project = state.projects.find(item => item.id === task?.projectId);
  const isEnglish = useWorkflowLocale() === 'en-US';
  const projectName = projectDisplayName(project, isEnglish);
  const update = (patch: Partial<LabTask>) => setState(current => ({
    ...current,
    tasks: current.tasks.map(item => item.id === task.id
      ? { ...item, ...patch, updatedAt: new Date().toISOString() }
      : item),
  }));

  const viewMeta: Record<Exclude<LabWorkspaceView, 'chat'>, { icon: typeof Cpu; title: string }> = {
    cluster: { icon: Cpu, title: '计算资源控制台' },
    workflow: { icon: GitBranch, title: '流程配置与运行' },
    workflowManage: { icon: GitBranch, title: '流程库管理' },
    webapis: { icon: Database, title: '公共生信数据库' },
    figures: { icon: Palette, title: '科研绘图工坊' },
  };

  if (workspaceView !== 'chat') {
    const meta = viewMeta[workspaceView];
    const ViewIcon = meta.icon;
    return (
      <header className="lab-header">
        <div className="lab-breadcrumb">
          <ViewIcon size={16} />
          <span className="lab-header-view-title">{meta.title}</span>
          {onBackToChat && (
            <button type="button" className="lab-header-back" onClick={onBackToChat}>
              <ArrowLeft size={13} />
              <span data-user-content="true">{isEnglish ? 'Back to task: ' : '返回任务：'}{taskDisplayName(task?.title || '未命名任务', isEnglish)}</span>
            </button>
          )}
        </div>
        <div className="lab-header-actions">
          {(onSelectRunningTask || onOpenClusterJobs) && (
            <RunningOverviewPill
              tasks={state.tasks}
              projects={state.projects}
              clusterJobsBySession={clusterJobsBySession}
              onSelectTask={onSelectRunningTask}
              onOpenClusterJobs={onOpenClusterJobs}
              onOpenCompute={onOpenCompute}
            />
          )}
          {onOpenAiSettings && (
            <button
              type="button"
              className={`lab-header-chip${aiConfigured ? '' : ' is-warn'}`}
              onClick={onOpenAiSettings}
              title="打开 AI 模型与执行设置"
            >
              <Sparkles size={13} />
              <span>{aiConfigured && aiModelLabel ? aiModelLabel : '配置 AI'}</span>
            </button>
          )}
          {hasCluster && clusterConnectionState !== 'connected' && onReconnectCluster && (
            <button
              type="button"
              className="lab-header-chip is-warn"
              disabled={clusterConnectionState === 'reconnecting'}
              onClick={onReconnectCluster}
              title={clusterDisconnectError || '集群连接已断开，点击恢复连接'}
              data-testid="header-reconnect-btn"
            >
              {clusterConnectionState === 'reconnecting'
                ? <Loader2 size={13} className="animate-spin" />
                : <RefreshCw size={13} />}
              <span>
                {clusterConnectionState === 'reconnecting'
                  ? '正在重连…'
                  : clusterOtpRequired
                    ? '验证码重连'
                    : '恢复连接'}
              </span>
            </button>
          )}
          {onOpenCompute && (
            <button
              type="button"
              className={`lab-header-chip${hasCluster && clusterConnectionState !== 'connected' ? ' is-warn' : ''}`}
              onClick={onOpenCompute}
              title={hasCluster && clusterConnectionState !== 'connected'
                ? (clusterDisconnectError || '集群已断开，点击查看计算资源')
                : '切换计算资源'}
            >
              <span
                className={`lab-status-dot${
                  !hasCluster
                    ? ''
                    : clusterConnectionState === 'reconnecting'
                      ? ' is-reconnecting'
                      : clusterConnectionState === 'disconnected'
                        ? ' is-offline'
                        : ' is-online'
                }`}
              />
              <span>{computeLabel || '本地计算'}</span>
            </button>
          )}
        </div>
      </header>
    );
  }

  const dockVisible = panelsOpen && layout !== 'focus';

  return (
    <header className="lab-header">
      <div className="lab-breadcrumb">
        <Folder size={15} />
        <span className="lab-breadcrumb-project" data-user-content="true" title={projectName}>{projectName}</span>
        <ChevronRight size={13} />
        <input
          aria-label="任务名称"
          placeholder="未命名任务"
          value={taskDisplayName(task?.title, isEnglish)}
          onChange={event => update({ title: event.target.value })}
        />
      </div>
      <div className="lab-header-actions">
        {hasCluster && clusterConnectionState !== 'connected' && onReconnectCluster && (
          <button
            type="button"
            className="lab-header-chip is-warn"
            disabled={clusterConnectionState === 'reconnecting'}
            onClick={onReconnectCluster}
            title={clusterDisconnectError || '集群连接已断开，点击立即恢复连接'}
            data-testid="header-reconnect-btn"
          >
            {clusterConnectionState === 'reconnecting'
              ? <Loader2 size={13} className="animate-spin" />
              : <WifiOff size={13} />}
            <span>
              {clusterConnectionState === 'reconnecting'
                ? '集群重连中…'
                : clusterOtpRequired
                  ? '验证码重连'
                  : '恢复集群连接'}
            </span>
          </button>
        )}
        {(onSelectRunningTask || onOpenClusterJobs) && (
          <RunningOverviewPill
            tasks={state.tasks}
            projects={state.projects}
            clusterJobsBySession={clusterJobsBySession}
            onSelectTask={onSelectRunningTask}
            onOpenClusterJobs={onOpenClusterJobs}
            onOpenCompute={onOpenCompute}
          />
        )}
        {onOpenAiSettings && (
          <button
            type="button"
            className={`lab-header-chip${aiConfigured ? '' : ' is-warn'}`}
            onClick={onOpenAiSettings}
            title="打开 AI 模型与执行设置"
          >
            <Sparkles size={13} />
            <span>{aiConfigured && aiModelLabel ? aiModelLabel : '配置 AI'}</span>
          </button>
        )}
        <div className="lab-header-status" data-status={task?.status ?? 'ready'}>
          <span aria-hidden="true" />
          <select
            aria-label="任务状态"
            value={task?.status ?? 'ready'}
            onChange={event => update({ status: event.target.value as LabTask['status'] })}
          >
            <option value="ready">待开始</option>
            <option value="running">进行中</option>
            <option value="waiting">等待输入</option>
            <option value="done">已完成</option>
          </select>
        </div>
        {onOpenAiSettings && (
          <button
            type="button"
            className="lab-icon-button lab-dock-toggle"
            aria-label={dockVisible ? '收起右侧任务面板' : '展开右侧任务面板'}
            aria-pressed={dockVisible}
            title={dockVisible ? '收起右侧任务面板' : '展开右侧任务面板'}
            onClick={togglePanels}
          >
            {dockVisible ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
          </button>
        )}
      </div>
    </header>
  );
}

type PanelId = 'todos' | 'results' | 'compute' | 'notes';
const panels = {
  todos: { label: '待办', icon: CheckSquare },
  results: { label: '结果', icon: FileText },
  compute: { label: '计算', icon: Cpu },
  notes: { label: '笔记', icon: NotebookPen },
};

type Skill = { name: string; description: string; filename: string; source: string; category?: string };
type SkillCategory = 'all' | 'plotting' | 'bio' | 'hpc' | 'custom';
const skillId = (skill: Skill) => `${skill.source}:${skill.filename}`;

function classifySkill(skill: Skill): SkillCategory {
  const hay = `${skill.source} ${skill.category || ''} ${skill.filename} ${skill.name} ${skill.description}`.toLowerCase();
  if (/scientific-agent-skills|scientific-visualization|matplotlib|seaborn|绘图|可视化|plotting/.test(hay)) return 'plotting';
  if (skill.source === 'lsf' || skill.source === 'donau' || /\bhpc\b|slurm|bsub|sbatch|调度/.test(hay)) return 'hpc';
  if (skill.source === 'user' || skill.source === 'cluster' || skill.source === 'imported') return 'custom';
  return 'bio';
}

function formatSkillGroup(skill: Skill): string {
  const parts = skill.filename.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length > 1) return parts.slice(0, -1).join(' / ');
  const labels: Record<string, string> = {
    system: '内置技能',
    lsf: 'LSF 调度',
    donau: 'Donau 调度',
    cluster: '集群技能',
    user: '我的技能',
    imported: '已导入',
  };
  return labels[skill.source] || skill.source;
}

function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="lab-markdown">
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        components={{
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer">{children}</a>,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}

function SkillContent({ filename, source, sessionId }: { filename: string; source: string; sessionId?: string }) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    setError(false);
    setContent(null);
    fetch(`/api/skills/content?filename=${encodeURIComponent(filename)}&source=${encodeURIComponent(source)}`, {
      signal: request.signal,
      headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {},
    }).then(async response => {
      if (!response.ok) throw new Error('技能内容加载失败');
      const data = await response.json();
      if (!request.signal.aborted) {
        const body = typeof data.content === 'string'
          ? data.content.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '').trim()
          : '';
        setContent(body);
      }
    }).catch(() => {
      if (!request.signal.aborted) setError(true);
    });
    return () => request.abort();
  }, [filename, source, sessionId, retry]);
  if (error) {
    return (
      <p role="alert">
        技能内容加载失败。
        <button type="button" className="lab-text-button" onClick={() => setRetry(count => count + 1)}>重试</button>
      </p>
    );
  }
  if (content === null) return <p role="status">正在加载技能内容…</p>;
  return content ? <MarkdownPreview text={content} /> : <p>此技能暂无正文。</p>;
}

function formatCompactSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function buildLocalWorkspaceQuery(extraDir?: string): string {
  const workspaces = [...loadAgentWorkspaces()];
  if (extraDir && !workspaces.some(w => w.toLowerCase() === extraDir.toLowerCase())) {
    workspaces.unshift(extraDir);
  }
  if (workspaces.length === 0) return '';
  const params = new URLSearchParams();
  params.set('workspace', workspaces[0]);
  if (workspaces.length > 1) params.set('workspaces', JSON.stringify(workspaces));
  return `&${params.toString()}`;
}

const extractedFilePathsCache = new WeakMap<object, string[]>();

function getCachedExtractedFilePaths(message: { content: string }): string[] {
  const cached = extractedFilePathsCache.get(message);
  if (cached) return cached;
  const extracted = extractFilePaths(message.content);
  extractedFilePathsCache.set(message, extracted);
  return extracted;
}

const LabPanels = memo(function LabPanels({
  visible = true,
  sessionId,
  computeLabel,
  storageEndpoints = [],
  clusterJobsBySession,
  onFiles,
  onCompute,
  onOpenClusterJobs,
  onSelectRunningTask,
  onOpenRemoteFolder,
  onUseSkill,
}: {
  visible?: boolean;
  sessionId?: string;
  computeLabel?: string;
  storageEndpoints?: EndpointOption[];
  clusterJobsBySession?: Record<string, AllClusterJobsEntry>;
  onFiles: () => void;
  onCompute: () => void;
  onOpenClusterJobs?: (sessionId: string) => void;
  onSelectRunningTask?: (taskId: string) => void;
  onUseSkill?: (reference: string) => void;
  onOpenRemoteFolder?: (path: string, sessionId: string) => void;
}) {
  const { isEnglish } = useI18n();
  const { state, setState, layout, panelsOpen, setPanelsOpen } = useLab();
  const dockActive = visible && panelsOpen && layout !== 'focus';
  const task = state.tasks.find(item => item.id === state.taskId) ?? state.tasks[0];
  const [todo, setTodo] = useState('');
  const [filter, setFilter] = useState('');
  const [scope, setScope] = useState<'task' | 'project'>('task');
  const [sort, setSort] = useState<'latest' | 'name'>('latest');
  const [resultLimit, setResultLimit] = useState(40);
  const [preview, setPreview] = useState<{ file: FileEntry; sessionId?: string } | null>(null);
  const [previewFeedback, setPreviewFeedback] = useState('');
  const [previewBusy, setPreviewBusy] = useState(false);
  const previewRequest = useRef(0);
  const [resultTab, setResultTab] = useState<'workdir' | 'cited'>('workdir');
  const [manualWorkDir, setManualWorkDir] = useState<string | null>(null);
  const [editingWorkDir, setEditingWorkDir] = useState(false);
  const [workDirDraft, setWorkDirDraft] = useState('');
  const [workDirEntries, setWorkDirEntries] = useState<FileEntry[]>([]);
  const [workDirLoading, setWorkDirLoading] = useState(false);
  const [workDirError, setWorkDirError] = useState('');
  const [workDirRefresh, setWorkDirRefresh] = useState(0);
  const [notesPreview, setNotesPreview] = useState(false);
  const [closed, setClosed] = useState<PanelId[]>([]);
  const [skillsOpen, setSkillsOpen] = useState(false);
  const [skills, setSkills] = useState<Skill[] | null>(null);
  const [skillError, setSkillError] = useState('');
  const [skillQuery, setSkillQuery] = useState('');
  const [skillCategory, setSkillCategory] = useState<SkillCategory>('all');
  const [skillLimit, setSkillLimit] = useState(60);
  const [openSkill, setOpenSkill] = useState<string | null>(null);
  const resultSection = useRef<HTMLElement>(null);
  const resultFilter = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTodo('');
    setFilter('');
    setScope('task');
    setResultLimit(40);
    setManualWorkDir(null);
    setEditingWorkDir(false);
    setNotesPreview(false);
    setPreview(null);
    setPreviewFeedback('');
    setPreviewBusy(false);
    previewRequest.current++;
  }, [task.id]);

  useEffect(() => {
    const show = () => {
      setSkillsOpen(true);
      setSkillQuery('');
      setSkillCategory('all');
      setSkillLimit(60);
      setOpenSkill(null);
    };
    const revealResults = () => {
      setClosed(previous => previous.filter(id => id !== 'results'));
      setScope('task');
      requestAnimationFrame(() => {
        resultSection.current?.scrollIntoView({ block: 'nearest' });
        resultFilter.current?.focus({ preventScroll: true });
      });
    };
    window.addEventListener('lab-skills-open', show);
    window.addEventListener('lab-results-open', revealResults);
    return () => {
      window.removeEventListener('lab-skills-open', show);
      window.removeEventListener('lab-results-open', revealResults);
    };
  }, []);

  useEffect(() => {
    if (!skillsOpen) return;
    const controller = new AbortController();
    setSkills(null);
    setSkillError('');
    fetch('/api/skills', { signal: controller.signal, headers: sessionId ? { 'X-SSH-Session-Id': sessionId } : {} })
      .then(async response => {
        if (!response.ok) throw new Error('技能加载失败');
        return response.json();
      })
      .then(data => setSkills(data.skills ?? []))
      .catch(() => {
        if (!controller.signal.aborted) setSkillError('技能加载失败，请关闭后重试。');
      });
    return () => controller.abort();
  }, [skillsOpen, sessionId]);

  const activeTaskSessionId = useMemo(() => {
    const snapSession = task.snapshot?.sessionId;
    if (snapSession && snapSession !== 'local-workbench' && storageEndpoints.some(e => e.id === snapSession)) {
      return snapSession;
    }
    if (sessionId && storageEndpoints.some(e => e.id === sessionId)) {
      return sessionId;
    }
    return undefined;
  }, [task.snapshot?.sessionId, sessionId, storageEndpoints]);

  const activeEndpoint = useMemo(
    () => (activeTaskSessionId ? storageEndpoints.find(e => e.id === activeTaskSessionId) : undefined),
    [activeTaskSessionId, storageEndpoints],
  );

  const workingDirInfo = useMemo(
    () => extractWorkingDirectoryInfo(task.snapshot?.messages ?? [], {
      isRemote: Boolean(activeTaskSessionId),
      endpointHome: activeEndpoint?.home,
      localWorkspaces: loadAgentWorkspaces(),
    }),
    [task.snapshot?.messages, activeTaskSessionId, activeEndpoint?.home],
  );

  const currentWorkDir = manualWorkDir ?? workingDirInfo.primaryDir;

  // 实时读取当前对话工作目录下的真实文件列表，确保可直接预览、打开与跳转
  useEffect(() => {
    if (!visible || closed.includes('results') || !currentWorkDir) {
      if (!currentWorkDir) {
        setWorkDirEntries([]);
        setWorkDirError('');
      }
      return;
    }
    const controller = new AbortController();
    let cancelled = false;
    setWorkDirLoading(true);
    setWorkDirError('');

    const loadEntries = async () => {
      try {
        let fetched: FileEntry[] = [];
        if (activeTaskSessionId) {
          const res = await listRemoteFiles(activeTaskSessionId, currentWorkDir, controller.signal);
          fetched = Array.isArray(res.entries) ? res.entries : [];
        } else if (window.traceDesktop?.localFiles?.list) {
          fetched = await window.traceDesktop.localFiles.list(currentWorkDir);
        } else {
          const wsQuery = buildLocalWorkspaceQuery(currentWorkDir);
          const res = await fetch(`/api/local/files/list?path=${encodeURIComponent(currentWorkDir)}${wsQuery}`, {
            signal: controller.signal,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error?.message || `HTTP ${res.status}`);
          fetched = Array.isArray(data.entries) ? data.entries : [];
        }
        if (cancelled || controller.signal.aborted) return;
        const sorted = [...fetched].sort((a, b) => {
          if (a.kind === 'directory' && b.kind !== 'directory') return -1;
          if (a.kind !== 'directory' && b.kind === 'directory') return 1;
          if (sort === 'name') return a.name.localeCompare(b.name, undefined, { numeric: true });
          return (b.modifiedAt || 0) - (a.modifiedAt || 0);
        });
        setWorkDirEntries(sorted);
      } catch (err) {
        if (cancelled || controller.signal.aborted) return;
        setWorkDirEntries([]);
        setWorkDirError(toDisplayError(err, '无法读取工作目录内容'));
      } finally {
        if (!cancelled && !controller.signal.aborted) setWorkDirLoading(false);
      }
    };

    void loadEntries();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [visible, closed, currentWorkDir, activeTaskSessionId, sort, workDirRefresh]);

  const projectTasks = useMemo(
    () => (scope === 'project'
      ? state.tasks.filter(item => item.projectId === task.projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      : null),
    [scope, state.tasks, task.projectId],
  );

  const files = useMemo(() => {
    // 面板未展开或处于专注模式时不跑全量正则提取，避免每次流式输出都做无用计算。
    if (!dockActive || closed.includes('results')) return [];
    const matches = new Map<string, {
      key: string;
      path: string;
      resolvedPath: string;
      name: string;
      local: boolean;
      endpoint?: EndpointOption;
      taskTitle: string;
      candidateBases: string[];
    }>();
    const tasks = scope === 'task' ? [task] : (projectTasks ?? [task]);
    const localWorkspaces = loadAgentWorkspaces();
    const endpointById = new Map(storageEndpoints.map(option => [option.id, option]));
    const endpointByIdentity = new Map(
      storageEndpoints.filter(option => option.identity).map(option => [option.identity!, option]),
    );
    for (const item of tasks) {
      const messages = item.snapshot?.messages ?? [];
      if (messages.length === 0) continue;
      // 同一任务的同一计算源只解析一次工作目录（原实现放在每条消息循环内导致 O(M²) 正则扫描）。
      const dirInfoBySource = new Map<string, ReturnType<typeof extractWorkingDirectoryInfo>>();
      for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message.role !== 'assistant') continue;
        const source = message.resourceSessionId || item.snapshot?.sessionId || 'local-workbench';
        const identity = state.storageIdentities?.[source];
        const endpoint = endpointById.get(source) ?? (identity ? endpointByIdentity.get(identity) : undefined);
        const dirKey = `${source}\u0000${endpoint?.home ?? ''}`;
        let dirInfo = dirInfoBySource.get(dirKey);
        if (!dirInfo) {
          dirInfo = extractWorkingDirectoryInfo(messages, {
            isRemote: source !== 'local-workbench' && Boolean(endpoint),
            endpointHome: endpoint?.home,
            localWorkspaces,
          });
          dirInfoBySource.set(dirKey, dirInfo);
        }
        const candidateBases = [
          ...(item.id === task.id && currentWorkDir ? [currentWorkDir] : []),
          ...dirInfo.candidateDirs,
        ];
        for (const rawExtracted of getCachedExtractedFilePaths(message)) {
          const cleaned = cleanExtractedPath(rawExtracted);
          if (!cleaned) continue;
          const local = source === 'local-workbench' || isWindowsAbsolutePath(cleaned);
          const resolvedCandidates = local
            ? resolveLocalPathCandidates(cleaned, candidateBases)
            : resolveRemotePathCandidates(cleaned, candidateBases, endpoint?.home);
          const resolvedPath = resolvedCandidates[0] || cleaned;
          const key = JSON.stringify([local ? 'local' : identity ?? source, resolvedPath]);
          if (!matches.has(key)) {
            matches.set(key, {
              key,
              path: cleaned,
              resolvedPath,
              local,
              endpoint,
              name: cleaned.split(/[\\/]/).pop() || cleaned,
              taskTitle: item.title,
              candidateBases,
            });
          }
        }
      }
    }
    return [...matches.values()];
  }, [dockActive, closed, scope, task, projectTasks, state.storageIdentities, storageEndpoints, currentWorkDir]);

  const workDirLocalQuery = useMemo(
    () => (!activeTaskSessionId ? buildLocalWorkspaceQuery(currentWorkDir) : ''),
    [activeTaskSessionId, currentWorkDir],
  );

  const query = filter.trim().toLowerCase();
  const results = files.filter(file => `${file.path} ${file.resolvedPath} ${file.taskTitle}`.toLowerCase().includes(query));
  if (sort === 'name') results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  const filteredWorkDirEntries = useMemo(() => {
    if (!query) return workDirEntries;
    return workDirEntries.filter(entry => `${entry.name} ${entry.path}`.toLowerCase().includes(query));
  }, [workDirEntries, query]);

  const plan = useMemo(() => {
    const saved = findLatestAgentPlanCheckpoint((task.snapshot?.messages ?? []).filter(message => message.role === 'system'));
    const candidate = saved as AgentPlanPanelPlan | null;
    return candidate && typeof candidate.goal === 'string' && candidate.steps.every(step => step
      && typeof step.id === 'string' && typeof step.title === 'string'
      && (step.summary === undefined || typeof step.summary === 'string')
      && ['pending', 'running', 'waiting', 'done', 'failed', 'skipped'].includes(step.status))
      ? candidate
      : null;
  }, [task.snapshot?.messages]);

  const done = task.todos.filter(item => item.done).length;
  const planDone = plan?.steps.filter(step => step.status === 'done' || step.status === 'skipped').length ?? 0;

  const openPreview = async (
    rawPath: string,
    targetSessionId?: string,
    candidateBases: string[] = [],
    endpointHome?: string,
  ) => {
    const request = ++previewRequest.current;
    setPreviewFeedback('');
    setPreviewBusy(true);
    try {
      let file: FileEntry | null = null;
      const mergedBases = [
        ...(currentWorkDir ? [currentWorkDir] : []),
        ...candidateBases,
      ];
      if (targetSessionId) {
        const uniqueCandidates = resolveRemotePathCandidates(rawPath, mergedBases, endpointHome);
        let lastErr: unknown = null;
        for (const candidate of uniqueCandidates) {
          try {
            file = (await statRemote(targetSessionId, candidate)).entry;
            break;
          } catch (err) {
            lastErr = err;
          }
        }
        // 兜底 1：匹配已加载的当前工作目录实时文件列表（解决相对路径或省略子目录的文件名）
        if (!file) {
          const baseName = cleanExtractedPath(rawPath).split(/[\\/]/).pop() || '';
          const matchedEntry = workDirEntries.find(e => e.kind === 'file' && (e.name === baseName || e.path.endsWith(`/${rawPath.replace(/^\.\//, '')}`)));
          if (matchedEntry) {
            file = matchedEntry;
          }
        }
        // 兜底 2：在当前工作目录内按文件名快速检索一次（解决位于 results/ 等子目录里的相对路径）
        if (!file && currentWorkDir && currentWorkDir.startsWith('/')) {
          const baseName = cleanExtractedPath(rawPath).split(/[\\/]/).pop() || '';
          if (baseName && /^[A-Za-z0-9._ -]{1,128}$/.test(baseName)) {
            try {
              const found = await searchRemote(targetSessionId, currentWorkDir, baseName);
              const exact = found.entries.find(e => e.kind === 'file' && e.name === baseName) ?? found.entries[0];
              if (exact) file = exact;
            } catch { /* ignore fallback search errors */ }
          }
        }
        if (!file) throw lastErr || new Error(`未找到远程文件：${rawPath}（建议切换到“工作目录”直接浏览打开）`);
      } else {
        const localCandidates = resolveLocalPathCandidates(rawPath, mergedBases);
        let lastErr: unknown = null;
        for (const candidate of localCandidates) {
          // 桌面端优先通过 Electron localFiles.stat 读取，不受 DATA_ROOT 路径白名单限制
          if (window.traceDesktop?.localFiles?.stat) {
            try {
              const statEntry = await window.traceDesktop.localFiles.stat(candidate);
              if (statEntry) {
                file = statEntry;
                break;
              }
            } catch (err) {
              lastErr = err;
            }
          }
          try {
            const wsQuery = buildLocalWorkspaceQuery(parentDirOf(candidate) || currentWorkDir);
            const response = await fetch(`/api/local/files/info?path=${encodeURIComponent(candidate)}${wsQuery}`);
            const data = await response.json().catch(() => ({}));
            if (response.ok && data.entry) {
              file = data.entry;
              break;
            }
            lastErr = new Error(data.error?.message || `无法读取文件信息 (${response.status})`);
          } catch (err) {
            lastErr = err;
          }
        }
        if (!file) throw lastErr || new Error(`未找到本地文件：${rawPath}`);
      }
      if (file.kind === 'directory') {
        // 如果点击的是目录，直接进入该工作目录浏览，而不是报错
        setManualWorkDir(file.path);
        setResultTab('workdir');
        return;
      }
      if (request === previewRequest.current) setPreview({ file, sessionId: targetSessionId });
    } catch (failure) {
      if (request === previewRequest.current) setPreviewFeedback(toDisplayError(failure, '无法预览文件'));
    } finally {
      if (request === previewRequest.current) setPreviewBusy(false);
    }
  };

  const update = (change: (current: LabTask) => Partial<LabTask>) => setState(current => ({
    ...current,
    tasks: current.tasks.map(item => item.id === task.id
      ? { ...item, ...change(item), updatedAt: new Date().toISOString() }
      : item),
  }));

  const addTodo = (event: FormEvent) => {
    event.preventDefault();
    if (!todo.trim()) return;
    const item = { id: crypto.randomUUID(), text: todo.trim(), done: false };
    update(current => ({ todos: [...current.todos, item] }));
    setTodo('');
  };

  const renderPanel = (id: PanelId, count: string | number | null, content: ReactNode) => {
    const { label, icon: Icon } = panels[id];
    const expanded = !closed.includes(id);
    return (
      <section className={`lab-panel lab-panel-${id}${expanded ? '' : ' is-collapsed'}`} ref={id === 'results' ? resultSection : undefined}>
        <h2 className="lab-panel-title">
          <button
            type="button"
            onClick={() => setClosed(previous => expanded ? [...previous, id] : previous.filter(item => item !== id))}
            aria-expanded={expanded}
            aria-controls={`lab-content-${id}`}
          >
            <Icon size={15} strokeWidth={1.7} />
            <span>{label}</span>
            {count !== null && <small>{count}</small>}
            <ChevronDown size={14} className={expanded ? '' : 'lab-rotated'} />
          </button>
        </h2>
        <div className="lab-panel-body" id={`lab-content-${id}`} hidden={!expanded}>
          {expanded && content}
        </div>
      </section>
    );
  };

  const filteredSkills = useMemo(() => {
    if (!skills) return null;
    const q = skillQuery.trim().toLowerCase();
    return skills.filter(skill => {
      if (skillCategory !== 'all' && classifySkill(skill) !== skillCategory) return false;
      if (!q) return true;
      return `${skill.name} ${skill.description} ${skill.filename} ${skill.source}`.toLowerCase().includes(q);
    });
  }, [skills, skillQuery, skillCategory]);

  const skillCounts = useMemo(() => {
    const counts: Record<SkillCategory, number> = { all: 0, plotting: 0, bio: 0, hpc: 0, custom: 0 };
    if (!skills) return counts;
    counts.all = skills.length;
    for (const s of skills) counts[classifySkill(s)] += 1;
    return counts;
  }, [skills]);

  return (
    <>
      {visible && (
        <aside className="lab-dock" aria-label="任务工作台面板">
          <button
            type="button"
            className="lab-mobile-panel-close"
            aria-label="收起任务面板"
            onClick={() => {
              setPanelsOpen(false);
              document.documentElement.dataset.labPanelsOpen = 'false';
            }}
          >
            任务面板
            <X size={16} />
          </button>

          {renderPanel(
            'todos',
            task.todos.length || plan?.steps.length
              ? `${done + planDone}/${task.todos.length + (plan?.steps.length ?? 0)}`
              : null,
            <>
              {plan && (
                <div className="lab-agent-plan">
                  <AgentPlanPanel key={task.id} plan={plan} english={isEnglish} initiallyOpen />
                </div>
              )}
              {plan && <p className="lab-subsection-title">手动待办</p>}
              {task.todos.length > 0 && (
                <div className="lab-progress" aria-hidden="true">
                  <div style={{ width: `${(done / task.todos.length) * 100}%` }} />
                </div>
              )}
              <div className="lab-todo-list">
                {task.todos.map(item => (
                  <div className="lab-todo" key={item.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={item.done}
                        onChange={event => {
                          const checked = event.target.checked;
                          update(current => ({
                            todos: current.todos.map(entry => entry.id === item.id ? { ...entry, done: checked } : entry),
                          }));
                        }}
                      />
                      <span data-user-content="true">{item.text}</span>
                    </label>
                    <button
                      type="button"
                      className="lab-icon-button"
                      aria-label={`移除待办 ${item.text}`}
                      onClick={() => update(current => ({ todos: current.todos.filter(entry => entry.id !== item.id) }))}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
              <form className="lab-todo-add" onSubmit={addTodo}>
                <input
                  aria-label="新待办"
                  placeholder="添加待办…"
                  value={todo}
                  onChange={event => setTodo(event.target.value)}
                />
                <button type="submit" title="添加待办" aria-label="添加待办" disabled={!todo.trim()}>
                  <Plus size={15} />
                </button>
              </form>
            </>,
          )}

          {renderPanel(
            'results',
            resultTab === 'workdir' ? workDirEntries.length : files.length,
            <>
              {/* 当前对话主要工作目录卡片：显示实时路径、切目录与精准跳转文件存储 */}
              <div className="lab-workdir-box" data-testid="results-workdir-box">
                <div className="lab-workdir-head">
                  <span className="lab-workdir-label">
                    <FolderOpen size={13} />
                    <span>当前工作目录</span>
                    <em className="lab-workdir-scope-tag">
                      {activeTaskSessionId ? (activeEndpoint?.label || '集群') : '本地'}
                    </em>
                  </span>
                  <div className="lab-workdir-tools">
                    {currentWorkDir && parentDirOf(currentWorkDir) && parentDirOf(currentWorkDir) !== currentWorkDir && (
                      <button
                        type="button"
                        className="lab-icon-button"
                        title="返回上一级目录"
                        aria-label="返回上一级目录"
                        onClick={() => {
                          const parent = parentDirOf(currentWorkDir);
                          if (parent) setManualWorkDir(parent);
                        }}
                      >
                        <ArrowUp size={13} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="lab-icon-button"
                      title="刷新目录"
                      aria-label="刷新工作目录"
                      onClick={() => setWorkDirRefresh(c => c + 1)}
                    >
                      <RefreshCw size={12} className={workDirLoading ? 'animate-spin' : ''} />
                    </button>
                    <button
                      type="button"
                      className="lab-icon-button"
                      title="手动指定工作目录"
                      aria-label="编辑工作目录"
                      onClick={() => {
                        setWorkDirDraft(currentWorkDir);
                        setEditingWorkDir(v => !v);
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    {currentWorkDir && onOpenRemoteFolder && (
                      <button
                        type="button"
                        className="lab-icon-button"
                        title="在文件存储中打开此目录"
                        aria-label="在文件存储中打开当前工作目录"
                        onClick={() => onOpenRemoteFolder(currentWorkDir, activeTaskSessionId || 'local')}
                      >
                        <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                </div>
                {editingWorkDir ? (
                  <form
                    className="lab-workdir-edit"
                    onSubmit={event => {
                      event.preventDefault();
                      const next = cleanExtractedPath(workDirDraft);
                      if (next) {
                        const normalized = activeTaskSessionId
                          ? normalizePosixPath(next, activeEndpoint?.home)
                          : next;
                        setManualWorkDir(normalized);
                        setResultTab('workdir');
                      }
                      setEditingWorkDir(false);
                    }}
                  >
                    <input
                      autoFocus
                      value={workDirDraft}
                      onChange={e => setWorkDirDraft(e.target.value)}
                      placeholder={activeTaskSessionId ? '/home/user/project' : 'E:\\workspace'}
                      aria-label="输入工作目录路径"
                    />
                    <button type="submit" className="lab-icon-button" title="确认">
                      <Check size={13} />
                    </button>
                    <button type="button" className="lab-icon-button" title="取消" onClick={() => setEditingWorkDir(false)}>
                      <X size={13} />
                    </button>
                  </form>
                ) : (
                  <div className="lab-workdir-path" title={currentWorkDir || '尚未检测到工作目录'}>
                    {currentWorkDir || '尚未检测到工作目录（可点右上角编辑指定）'}
                  </div>
                )}
              </div>

              {/* 视图切换：工作目录真实文件 vs 对话中引用的路径 */}
              <div className="lab-result-tabs" role="tablist" aria-label="结果视图切换">
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === 'workdir'}
                  onClick={() => setResultTab('workdir')}
                >
                  工作目录 <small>{workDirEntries.length}</small>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={resultTab === 'cited'}
                  onClick={() => setResultTab('cited')}
                >
                  对话引用 <small>{files.length}</small>
                </button>
              </div>

              <div className="lab-result-options">
                {resultTab === 'cited' && (
                  <div className="lab-select-wrap">
                    <select
                      aria-label="结果范围"
                      value={scope}
                      onChange={event => {
                        setScope(event.target.value as typeof scope);
                        setResultLimit(40);
                      }}
                    >
                      <option value="task">当前任务</option>
                      <option value="project">整个项目</option>
                    </select>
                  </div>
                )}
                <div className="lab-select-wrap">
                  <select
                    aria-label="结果排序"
                    value={sort}
                    onChange={event => setSort(event.target.value as typeof sort)}
                  >
                    <option value="latest">{resultTab === 'workdir' ? '按修改时间' : '最近发现'}</option>
                    <option value="name">按文件名</option>
                  </select>
                </div>
              </div>
              <label className="lab-search lab-file-filter">
                <Search size={14} />
                <input
                  ref={resultFilter}
                  aria-label="筛选结果文件"
                  placeholder="筛选文件"
                  value={filter}
                  onChange={event => setFilter(event.target.value)}
                />
              </label>

              {resultTab === 'workdir' ? (
                workDirLoading && workDirEntries.length === 0 ? (
                  <p className="lab-empty" role="status">正在读取工作目录文件…</p>
                ) : workDirError ? (
                  <div className="lab-panel-empty">
                    <Folder size={17} strokeWidth={1.6} />
                    <span>{workDirError}</span>
                  </div>
                ) : filteredWorkDirEntries.length > 0 ? (
                  <ul className="lab-result-list" data-testid="results-workdir-list">
                    {filteredWorkDirEntries.slice(0, resultLimit).map(entry => {
                      const isDir = entry.kind === 'directory';
                      const href = !activeTaskSessionId
                        ? `/api/local/files/download?path=${encodeURIComponent(entry.path)}${workDirLocalQuery}`
                        : `/api/files/download?path=${encodeURIComponent(entry.path)}&sessionId=${encodeURIComponent(activeTaskSessionId)}`;
                      return (
                        <li key={entry.path} className="lab-result-row">
                          {isDir
                            ? <Folder size={14} className="lab-result-icon text-amber-400" />
                            : <FileText size={14} className="lab-result-icon" />}
                          <button
                            type="button"
                            className="lab-result-meta lab-result-clickable"
                            title={entry.path}
                            onClick={() => {
                              if (isDir) {
                                setManualWorkDir(entry.path);
                              } else {
                                setPreviewFeedback('');
                                setPreview({ file: entry, sessionId: activeTaskSessionId });
                              }
                            }}
                          >
                            <b data-user-content="true">{entry.name}</b>
                            <small>
                              {isDir ? '文件夹 · 点击进入' : (formatCompactSize(entry.size) || '文件')}
                            </small>
                          </button>
                          <div className="lab-result-actions">
                            {isDir ? (
                              onOpenRemoteFolder && (
                                <button
                                  type="button"
                                  className="lab-icon-button"
                                  title="在文件存储中打开此文件夹"
                                  aria-label={`在文件存储中打开 ${entry.name}`}
                                  onClick={() => onOpenRemoteFolder(entry.path, activeTaskSessionId || 'local')}
                                >
                                  <ArrowUpRight size={14} />
                                </button>
                              )
                            ) : (
                              <>
                                <button
                                  type="button"
                                  className="lab-icon-button"
                                  title="预览文件"
                                  aria-label={`预览 ${entry.name}`}
                                  onClick={() => {
                                    setPreviewFeedback('');
                                    setPreview({ file: entry, sessionId: activeTaskSessionId });
                                  }}
                                >
                                  <Eye size={14} />
                                </button>
                                <a
                                  className="lab-icon-button"
                                  href={href}
                                  download={entry.name}
                                  title="下载文件"
                                  aria-label={`下载 ${entry.name}`}
                                >
                                  <Download size={14} />
                                </a>
                              </>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <div className="lab-panel-empty">
                    <FolderOpen size={17} strokeWidth={1.6} />
                    <span>{filter ? '工作目录中没有匹配的文件' : currentWorkDir ? '该目录当前为空' : '开始对话或指定工作目录后，目录文件会显示在这里'}</span>
                  </div>
                )
              ) : results.length > 0 ? (
                <ul className="lab-result-list">
                  {results.slice(0, resultLimit).map(file => {
                    const available = file.local || Boolean(file.endpoint);
                    const targetSessionId = file.local ? undefined : file.endpoint?.id;
                    const resolvedPath = file.resolvedPath;
                    const folder = parentDirOf(resolvedPath) || currentWorkDir || undefined;
                    const wsQuery = file.local ? buildLocalWorkspaceQuery(folder) : '';
                    const href = file.local
                      ? `/api/local/files/download?path=${encodeURIComponent(resolvedPath)}${wsQuery}`
                      : `/api/files/download?path=${encodeURIComponent(resolvedPath)}&sessionId=${encodeURIComponent(targetSessionId ?? '')}`;
                    return (
                      <li key={file.key} className="lab-result-row">
                        <FileText size={14} className="lab-result-icon" />
                        <button
                          type="button"
                          className="lab-result-meta lab-result-clickable"
                          title={resolvedPath}
                          disabled={!available || previewBusy}
                          onClick={() => {
                            if (available) {
                              void openPreview(file.path, targetSessionId, file.candidateBases, file.endpoint?.home);
                            }
                          }}
                        >
                          <b data-user-content="true">{file.name}</b>
                          <small>
                            {file.local ? '本地' : file.endpoint?.label || '来源集群未连接'}
                            {scope === 'project' && ` · ${taskDisplayName(file.taskTitle, isEnglish)}`}
                          </small>
                        </button>
                        {available && (
                          <div className="lab-result-actions">
                            <button
                              type="button"
                              className="lab-icon-button"
                              disabled={previewBusy}
                              title="预览文件"
                              aria-label={`预览 ${file.name}`}
                              onClick={() => void openPreview(file.path, targetSessionId, file.candidateBases, file.endpoint?.home)}
                            >
                              <Eye size={14} />
                            </button>
                            {folder && onOpenRemoteFolder && (
                              <button
                                type="button"
                                className="lab-icon-button"
                                title={`在文件存储中打开目录：${folder}`}
                                aria-label={`打开 ${file.name} 所在目录`}
                                onClick={() => onOpenRemoteFolder(folder, targetSessionId || 'local')}
                              >
                                <Folder size={14} />
                              </button>
                            )}
                            <a
                              className="lab-icon-button"
                              href={href}
                              download={file.name}
                              title="下载文件"
                              aria-label={`下载 ${file.name}`}
                            >
                              <Download size={14} />
                            </a>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <div className="lab-panel-empty">
                  <FileText size={17} strokeWidth={1.6} />
                  <span>{filter ? '没有匹配的文件' : '对话中引用的结果文件会显示在这里'}</span>
                </div>
              )}
              {(resultTab === 'workdir' ? filteredWorkDirEntries.length : results.length) > resultLimit && (
                <button type="button" className="lab-text-button" onClick={() => setResultLimit(limit => limit + 40)}>
                  {isEnglish ? 'Show more (' : '显示更多（剩余 '}{(resultTab === 'workdir' ? filteredWorkDirEntries.length : results.length) - resultLimit}{isEnglish ? ' remaining)' : '）'}
                </button>
              )}
              {previewBusy && <p className="lab-empty" role="status">正在读取文件信息…</p>}
              {previewFeedback && <p className="lab-empty" role="alert">{previewFeedback}</p>}
              <button
                type="button"
                className="lab-panel-link"
                onClick={() => {
                  if (currentWorkDir && onOpenRemoteFolder) {
                    onOpenRemoteFolder(currentWorkDir, activeTaskSessionId || 'local');
                  } else {
                    onFiles();
                  }
                }}
              >
                {currentWorkDir ? '在文件存储中打开当前目录' : '浏览文件存储'}
                <ArrowUpRight size={14} />
              </button>
            </>,
          )}

          {(() => {
            const activeTasks = state.tasks.filter(t => t.status === 'running' || t.status === 'waiting');
            const clusterEntries = Object.values(clusterJobsBySession || {});
            const activeClusterJobs = sessionId ? clusterJobsBySession?.[sessionId] : undefined;
            const totalRunningJobs = clusterEntries.reduce((s, c) => s + c.running, 0);
            const totalPendingJobs = clusterEntries.reduce((s, c) => s + c.pending, 0);
            const computeCount = activeTasks.length + totalRunningJobs > 0
              ? `${activeTasks.length + totalRunningJobs} 运行`
              : null;
            return renderPanel(
              'compute',
              computeCount,
              <>
                <div className="lab-compute-status">
                  <span className={sessionId ? 'online' : ''} />
                  <b title={computeLabel}>{sessionId ? computeLabel || '集群已连接' : '本地计算'}</b>
                </div>
                {(activeClusterJobs || totalRunningJobs > 0 || totalPendingJobs > 0) && (
                  <div className="lab-compute-jobs-summary">
                    <span className="lab-compute-jobs-badge is-run">
                      运行 {activeClusterJobs ? activeClusterJobs.running : totalRunningJobs}
                    </span>
                    <span className="lab-compute-jobs-badge is-pend">
                      排队 {activeClusterJobs ? activeClusterJobs.pending : totalPendingJobs}
                    </span>
                    {sessionId && onOpenClusterJobs && (
                      <button
                        type="button"
                        className="lab-text-button ml-auto"
                        onClick={() => onOpenClusterJobs(sessionId)}
                      >
                        队列详情
                      </button>
                    )}
                  </div>
                )}
                {activeTasks.length > 0 && (
                  <div className="lab-dock-running-tasks">
                    <div className="lab-subsection-title">正在进行的任务 ({activeTasks.length})</div>
                    <ul>
                      {activeTasks.slice(0, 4).map(item => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => (onSelectRunningTask ? onSelectRunningTask(item.id) : openTask(item.id))}
                          >
                            <span className={`lab-running-item-dot is-${item.status}`} />
                            <span data-user-content="true" className="truncate">{taskDisplayName(item.title || '未命名任务', isEnglish)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <button type="button" className="lab-panel-link" onClick={onCompute}>
                  {sessionId ? '查看作业监控' : '选择计算资源'}
                  <ArrowUpRight size={14} />
                </button>
              </>,
            );
          })()}

          {renderPanel(
            'notes',
            null,
            <div className="lab-notes-editor">
              <div className="lab-notes-tools" role="group" aria-label="笔记视图">
                <button type="button" aria-pressed={!notesPreview} onClick={() => setNotesPreview(false)}>编辑</button>
                <button type="button" aria-pressed={notesPreview} onClick={() => setNotesPreview(true)}>预览</button>
              </div>
              {notesPreview ? (
                task.notes.trim() ? <div data-user-content="true"><MarkdownPreview text={task.notes} /></div> : <p className="lab-panel-empty">还没有笔记。</p>
              ) : (
                <textarea
                  aria-label="任务笔记"
                  placeholder="写下观察、分析参数或结论，支持 Markdown…"
                  value={task.notes}
                  onChange={event => {
                    const notes = event.target.value;
                    update(() => ({ notes }));
                  }}
                />
              )}
            </div>,
          )}
        </aside>
      )}

      {preview && <FilePreview file={preview.file} sessionId={preview.sessionId} onClose={() => setPreview(null)} />}

      {skillsOpen && (
        <div className="lab-modal-backdrop" onClick={() => setSkillsOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="技能库"
            className="lab-modal lab-skills"
            onClick={event => event.stopPropagation()}
            onKeyDown={event => {
              if (event.key === 'Escape') setSkillsOpen(false);
            }}
          >
            <header>
              <h2>
                <BookOpen size={18} />
                技能库
                {skills && <small className="lab-modal-count">{filteredSkills?.length ?? 0} / {skills.length}</small>}
              </h2>
              <button type="button" className="lab-icon-button" aria-label="关闭技能库" onClick={() => setSkillsOpen(false)}>
                <X size={18} />
              </button>
            </header>
            <label className="lab-search">
              <Search size={14} />
              <input
                autoFocus
                aria-label="搜索技能"
                placeholder="按技能名称、路径或用途搜索"
                value={skillQuery}
                onChange={event => {
                  setSkillQuery(event.target.value);
                  setSkillLimit(60);
                }}
              />
            </label>
            <div className="lab-skill-filters" role="group" aria-label="按类别筛选技能">
              {([
                ['all', '全部'],
                ['plotting', '科研绘图'],
                ['bio', '生信分析'],
                ['hpc', 'HPC 调度'],
                ['custom', '自定义/集群'],
              ] as Array<[SkillCategory, string]>).map(([cat, label]) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={skillCategory === cat}
                  onClick={() => {
                    setSkillCategory(cat);
                    setSkillLimit(60);
                  }}
                >
                  {label}
                  {skills && <small>{skillCounts[cat]}</small>}
                </button>
              ))}
            </div>
            {skillError && <p role="alert">{skillError}</p>}
            {!skills && !skillError && <p role="status">正在加载技能…</p>}
            {filteredSkills?.length === 0 && <p>没有匹配的技能</p>}
            <div className="lab-skill-list">
              {filteredSkills?.slice(0, skillLimit).map(skill => {
                const id = skillId(skill);
                const isOpen = openSkill === id;
                const group = formatSkillGroup(skill);
                return (
                  <article key={id}>
                    <h3>
                      <button
                        type="button"
                        aria-label={skill.name}
                        aria-expanded={isOpen}
                        onClick={() => setOpenSkill(previous => previous === id ? null : id)}
                      >
                        <span className="lab-skill-heading">
                          <span className="lab-skill-name">{skill.name}</span>
                          <span className="lab-skill-badge">{group}</span>
                        </span>
                        <ChevronDown size={15} className={isOpen ? '' : 'lab-rotated'} />
                      </button>
                    </h3>
                    {!isOpen && skill.description && <p className="lab-skill-snippet">{skill.description}</p>}
                    {isOpen && (
                      <>
                        {skill.description && <p>{skill.description}</p>}
                        {onUseSkill && (
                          <button
                            type="button"
                            className="lab-panel-link"
                            onClick={() => {
                              onUseSkill(id);
                              setSkillsOpen(false);
                            }}
                          >
                            用于当前对话
                            <ArrowUpRight size={14} />
                          </button>
                        )}
                        <SkillContent key={id} source={skill.source} filename={skill.filename} sessionId={sessionId} />
                      </>
                    )}
                  </article>
                );
              })}
              {filteredSkills && filteredSkills.length > skillLimit && (
                <button
                  type="button"
                  className="lab-text-button"
                  onClick={() => setSkillLimit(limit => limit + 80)}
                >
                  {isEnglish ? `Show more skills (${filteredSkills.length - skillLimit} remaining)` : `显示更多技能（剩余 ${filteredSkills.length - skillLimit}）`}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
});

export default LabPanels;
