import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Circle,
  Clock3,
  CopyPlus,
  Cpu,
  Database,
  Download,
  Files,
  FlaskConical,
  Folder,
  FolderKanban,
  GitBranch,
  LayoutPanelLeft,
  List,
  LoaderCircle,
  LogOut,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import WorkbenchSidebar from '../components/WorkbenchSidebar';
import type { AllClusterJobsEntry } from '../hooks/useAllClusterJobs';
import { LanguageToggle, useWorkflowLocale } from '../i18n';
import { projectDisplayName, taskDisplayName } from './displayNames';
import { createTask, exportTask, openTask, useLab, type LabLayoutMode } from './store';
import { resolveTaskClusterBinding } from './taskClusterSync';
import { LAB_VERSION } from './version';

type Props = React.ComponentProps<typeof WorkbenchSidebar> & {
  onOpenAiSettings: () => void;
  onSaveTask: () => Promise<void>;
  onSyncClusterConversations?: () => Promise<void>;
  fileTransferOpen?: boolean;
  clusterJobsBySession?: Record<string, AllClusterJobsEntry>;
  onOpenClusterJobs?: (sessionId: string) => void;
  onReconnectCluster?: (sessionId: string) => void;
  onDisconnectCluster?: (sessionId: string) => void;
};

const statusLabels = { ready: '待开始', running: '进行中', waiting: '等待输入', done: '已完成' };

const navigation = [
  { id: 'conversations', icon: FolderKanban, label: '项目任务', short: '项目' },
  { id: 'skills', icon: BookOpen, label: '技能库', short: '技能' },
  { id: 'workflows', icon: GitBranch, label: '流程库', short: '流程' },
  { id: 'figures', icon: Palette, label: '科研绘图', short: '绘图' },
  { id: 'compute', icon: Cpu, label: '计算资源', short: '计算' },
  { id: 'files', icon: Files, label: '文件存储', short: '存储' },
  { id: 'webapis', icon: Database, label: '公共数据库', short: '数据库' },
] as const;

export default function LabSidebar(props: Props) {
  const { state, setState, error, layout, setLayout, panelsOpen, togglePanels } = useLab();
  const task = state.tasks.find(t => t.id === state.taskId) ?? state.tasks[0];
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState(() => window.matchMedia?.('(max-width: 760px)').matches ?? false);
  const [filesExpanded, setFilesExpanded] = useState(true);
  const [projectDialog, setProjectDialog] = useState<false | 'new' | 'rename' | 'delete'>(false);
  const [confirmDeleteTaskId, setConfirmDeleteTaskId] = useState<string | null>(null);
  const [confirmDisconnectClusterId, setConfirmDisconnectClusterId] = useState<string | null>(null);
  const [overview, setOverview] = useState(false);
  const [overviewQuery, setOverviewQuery] = useState('');
  const [overviewStatus, setOverviewStatus] = useState<keyof typeof statusLabels | 'all'>('all');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [name, setName] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [syncingCluster, setSyncingCluster] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const saving = useRef(false);

  const activeResource = props.computeTargets.find(t => t.id === props.activeComputeTargetId);
  const locale = useWorkflowLocale();
  const english = locale === 'en-US';
  const taskName = (title: string) => taskDisplayName(title || '未命名任务', english);
  const projectTasks = state.tasks.filter(item => item.projectId === state.projectId);
  const project = state.projects.find(item => item.id === state.projectId);
  const overviewTasks = projectTasks
    .filter(item => (overviewStatus === 'all' || item.status === overviewStatus)
      && taskName(item.title).toLowerCase().includes(overviewQuery.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const visibleTasks = projectTasks
    .filter(item => taskName(item.title).toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const storageCount = props.computeTargets.filter(target => target.kind === 'cluster').length;

  // Hide the left sub-pane on full-width views (Public Databases & Scientific Figure Studio).
  const autoHidePane = props.activeTab === 'webapis' || props.activeTab === 'figures';
  const paneHidden = collapsed || autoHidePane;

  const revealResults = () => {
    if (layout === 'focus') setLayout('all');
    window.dispatchEvent(new Event('lab-results-open'));
  };

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCollapsed(false);
        props.onActiveTabChange('conversations');
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault();
        setCollapsed(value => !value);
      } else if (event.key === 'Escape') {
        setProjectDialog(false);
        setSettingsOpen(false);
        setOverview(false);
        setConfirmDeleteTaskId(null);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [props.onActiveTabChange]);

  useEffect(() => {
    setSaveState('idle');
    setSaveError('');
    setConfirmDeleteTaskId(null);
  }, [state.taskId, props.activeComputeTargetId, activeResource?.connectionState]);

  const addTask = () => {
    const next = createTask(state.projectId);
    setState(s => ({ ...s, tasks: [...s.tasks, next] }));
    props.onActiveTabChange('conversations');
    openTask(next.id);
    if (window.matchMedia?.('(max-width: 760px)').matches) setCollapsed(true);
  };

  const removeTask = (id: string) => {
    setConfirmDeleteTaskId(null);
    const remaining = state.tasks.filter(item => item.id !== id);
    const sameProject = remaining.filter(item => item.projectId === state.projectId);
    let nextTask = sameProject[0] ?? remaining[0];
    const nextTasks = [...remaining];
    if (!nextTask) {
      nextTask = createTask(state.projectId);
      nextTasks.push(nextTask);
    }
    const deletingCurrent = id === state.taskId;
    setState(s => ({
      ...s,
      tasks: nextTasks,
      ...(deletingCurrent ? {} : {}),
    }));
    if (deletingCurrent) {
      openTask(nextTask.id);
    }
  };

  const saveTask = async () => {
    if (saving.current) return;
    saving.current = true;
    setSaveState('saving');
    setSaveError('');
    try {
      await props.onSaveTask();
      setSaveState('saved');
    } catch (failure) {
      setSaveState('error');
      setSaveError(failure instanceof Error ? failure.message : '保存失败，请重试');
    } finally {
      saving.current = false;
    }
  };

  const saveProject = (event: React.FormEvent) => {
    event.preventDefault();
    if (projectDialog === 'delete') {
      if (state.projects.length <= 1 || !project) {
        setProjectDialog(false);
        return;
      }
      const remainingProjects = state.projects.filter(item => item.id !== project.id);
      const fallbackProject = remainingProjects[0];
      let remainingTasks = state.tasks.filter(item => item.projectId !== project.id);
      let nextTask = remainingTasks.find(item => item.projectId === fallbackProject.id);
      if (!nextTask) {
        nextTask = createTask(fallbackProject.id);
        remainingTasks = [...remainingTasks, nextTask];
      }
      setState(s => ({
        ...s,
        projects: remainingProjects,
        tasks: remainingTasks,
      }));
      setProjectDialog(false);
      props.onActiveTabChange('conversations');
      openTask(nextTask.id);
      return;
    }
    if (!name.trim()) return;
    if (projectDialog === 'rename') {
      setState(s => ({
        ...s,
        projects: s.projects.map(item => item.id === project?.id && name.trim() !== projectDisplayName(item, english)
          ? { ...item, name: name.trim() } : item),
      }));
      setProjectDialog(false);
      setName('');
      return;
    }
    const created = { id: crypto.randomUUID(), name: name.trim() };
    const next = createTask(created.id);
    setState(s => ({ ...s, projects: [...s.projects, created], tasks: [...s.tasks, next] }));
    setProjectDialog(false);
    setName('');
    props.onActiveTabChange('conversations');
    openTask(next.id);
  };

  const switchProject = (projectId: string) => {
    const existing = state.tasks.find(item => item.projectId === projectId);
    if (existing) {
      props.onActiveTabChange('conversations');
      openTask(existing.id);
      return;
    }
    const fresh = createTask(projectId);
    setState(s => ({ ...s, tasks: [...s.tasks, fresh] }));
    props.onActiveTabChange('conversations');
    openTask(fresh.id);
  };

  const selectTask = (id: string) => {
    setOverview(false);
    props.onActiveTabChange('conversations');
    openTask(id);
    if (window.matchMedia?.('(max-width: 760px)').matches) setCollapsed(true);
  };

  const branchTask = () => {
    if (!task) return;
    const copy = createTask(task.projectId, `${task.title} · 分支`);
    copy.notes = task.notes;
    copy.todos = task.todos.map(t => ({ ...t, id: crypto.randomUUID() }));
    if (task.snapshot) {
      copy.snapshot = {
        ...structuredClone(task.snapshot),
        activeConversationId: null,
        conversationContextId: crypto.randomUUID(),
      };
    }
    setState(s => ({ ...s, tasks: [...s.tasks, copy] }));
    props.onActiveTabChange('conversations');
    openTask(copy.id);
  };

  const badgeCount = (id: (typeof navigation)[number]['id']): number => {
    if (id === 'files') return props.unreadCounts?.files ?? 0;
    if (id === 'compute') return props.unreadCounts?.compute ?? 0;
    if (id === 'conversations') return props.unreadCounts?.conversations ?? 0;
    return 0;
  };

  return (
    <>
      <aside className="lab-sidebar" aria-label="工作台侧边栏">
        <div className="lab-rail">
          <button
            className="lab-brand"
            title="TRACE Lab · 项目任务"
            aria-label="打开项目工作台"
            onClick={() => {
              setCollapsed(false);
              props.onActiveTabChange('conversations');
            }}
          >
            <FlaskConical size={20} strokeWidth={1.85} />
          </button>

          <nav className="lab-rail-nav" aria-label="主导航">
            {navigation.map(item => {
              const count = badgeCount(item.id);
              const isPressed = item.id === 'files'
                ? Boolean(props.fileTransferOpen)
                : item.id !== 'skills' && !props.fileTransferOpen && props.activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.label}
                  title={item.label}
                  aria-pressed={isPressed}
                  onClick={() => {
                    if (item.id === 'skills') {
                      window.dispatchEvent(new Event('lab-skills-open'));
                      return;
                    }
                    if (item.id !== 'webapis' && item.id !== 'files' && item.id !== 'figures') setCollapsed(false);
                    props.onActiveTabChange(item.id);
                  }}
                >
                  <item.icon size={19} strokeWidth={1.65} />
                  <span>{item.short}</span>
                  {count > 0 && (
                    <small className="lab-nav-count" title="有新的状态提醒">
                      {count > 99 ? '99+' : count}
                    </small>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="lab-rail-foot">
            <button
              type="button"
              onClick={togglePanels}
              aria-pressed={panelsOpen && layout !== 'focus'}
              title={panelsOpen && layout !== 'focus' ? '收起任务面板' : '显示任务面板'}
              aria-label="显示任务面板"
            >
              <PanelRight size={18} strokeWidth={1.65} />
              <span>面板</span>
            </button>
            <button
              type="button"
              title={collapsed ? '展开侧栏 (Ctrl+\\)' : '折叠侧栏 (Ctrl+\\)'}
              aria-label={collapsed ? '展开侧栏' : '折叠侧栏'}
              aria-expanded={!paneHidden}
              onClick={() => setCollapsed(value => !value)}
            >
              {paneHidden ? <PanelLeftOpen size={17} /> : <PanelLeftClose size={17} />}
            </button>
          </div>
        </div>

        <div className={`lab-project-pane${paneHidden ? ' is-collapsed' : ''}`}>
          {props.activeTab === 'conversations' && (
            <div className="lab-project-head">
              <div className="lab-project-label">
                <label htmlFor="lab-project">项目</label>
                <span>TRACE Lab</span>
              </div>
              <div className="lab-project-row">
                <div className="lab-project-picker">
                  <select
                    id="lab-project"
                    value={state.projectId}
                    onChange={event => switchProject(event.target.value)}
                  >
                    {state.projects.map(proj => (
                      <option key={proj.id} value={proj.id} data-user-content="true">{projectDisplayName(proj, english)}</option>
                    ))}
                  </select>
                </div>
                <button
                  className="lab-icon-button"
                  type="button"
                  title="重命名项目"
                  aria-label="重命名项目"
                  onClick={() => {
                    setName(projectDisplayName(project, english));
                    setProjectDialog('rename');
                  }}
                >
                  <Pencil size={14} />
                </button>
                {state.projects.length > 1 && (
                  <button
                    className="lab-icon-button lab-icon-danger"
                    type="button"
                    title="删除项目"
                    aria-label="删除项目"
                    onClick={() => setProjectDialog('delete')}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
                <button
                  className="lab-icon-button"
                  type="button"
                  title="新建项目"
                  aria-label="新建项目"
                  onClick={() => {
                    setName('');
                    setProjectDialog('new');
                  }}
                >
                  <Plus size={16} />
                </button>
              </div>
            </div>
          )}

          {props.activeTab === 'conversations' ? (
            <>
              <div className="lab-project-search">
                <label className="lab-search">
                  <Search size={14} />
                  <input
                    ref={searchRef}
                    aria-label="搜索任务"
                    placeholder="搜索项目任务"
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                  />
                  <kbd>Ctrl K</kbd>
                </label>
              </div>

              <div className="lab-task-section">
                <div className="lab-section-title">
                  <h2>任务 <small>{projectTasks.length}</small></h2>
                  <div className="lab-section-actions">
                    {props.onSyncClusterConversations && (props.connectedComputeCount ?? 0) > 0 && (
                      <button
                        type="button"
                        className="lab-icon-button"
                        disabled={syncingCluster}
                        title="与已连接集群双向同步对话"
                        aria-label="与已连接集群双向同步对话"
                        onClick={() => {
                          if (syncingCluster) return;
                          setSyncingCluster(true);
                          void props.onSyncClusterConversations?.().finally(() => setSyncingCluster(false));
                        }}
                      >
                        <RefreshCw size={14} className={syncingCluster ? 'animate-spin' : undefined} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="lab-icon-button"
                      title="查看全部任务"
                      aria-label="查看全部任务"
                      onClick={() => {
                        setOverview(true);
                        setOverviewStatus('all');
                        setOverviewQuery('');
                      }}
                    >
                      <List size={15} />
                    </button>
                    <button type="button" className="lab-small-action" onClick={addTask}>
                      <Plus size={14} />
                      <span>新建任务</span>
                    </button>
                  </div>
                </div>

                <div className="lab-task-list">
                  {(['running', 'waiting', 'ready', 'done'] as const).map(status => {
                    const tasks = visibleTasks.filter(item => item.status === status);
                    if (!tasks.length) return null;
                    return (
                      <section key={status}>
                        <h3>
                          {statusLabels[status]}
                          <small>{tasks.length}</small>
                        </h3>
                        {tasks.map(item => {
                          const isDeleting = confirmDeleteTaskId === item.id;
                          const boundCluster = resolveTaskClusterBinding(item, state.storageIdentities);
                          const clusterHint = boundCluster
                            ? `${boundCluster.label || `${boundCluster.username}@${boundCluster.host}`}${item.clusterSyncedAt ? (english ? ' · Synced to cluster' : ' · 已同步集群') : ''}`
                            : '';
                          return (
                            <div key={item.id} className="lab-task-row" data-current={item.id === state.taskId ? 'true' : undefined}>
                              <button
                                type="button"
                                className="lab-task"
                                aria-current={item.id === state.taskId ? 'true' : undefined}
                                data-user-content="true"
                                title={taskName(item.title) + (clusterHint ? (english ? ` (${clusterHint})` : `（${clusterHint}）`) : '')}
                                onClick={() => selectTask(item.id)}
                              >
                                {status === 'done'
                                  ? <Check size={14} />
                                  : status === 'running'
                                    ? <LoaderCircle size={14} className="animate-spin" />
                                    : status === 'waiting'
                                      ? <Clock3 size={14} />
                                      : <Circle size={11} />}
                                <span className="lab-task-name min-w-0 flex flex-col items-start">
                                  <span className="truncate w-full text-left">{taskName(item.title)}</span>
                                  {boundCluster && (
                                    <span className="truncate w-full text-left text-[10px] opacity-65">
                                      {boundCluster.label || `${boundCluster.username}@${boundCluster.host}`}
                                    </span>
                                  )}
                                </span>
                                <time dateTime={item.updatedAt}>
                                  {new Date(item.updatedAt).toLocaleDateString(locale, { month: 'numeric', day: 'numeric' })}
                                </time>
                              </button>
                              {isDeleting ? (
                                <div className="lab-task-confirm">
                                  <button
                                    type="button"
                                    className="lab-task-confirm-yes"
                                    aria-label={`确认删除 ${taskName(item.title)}`}
                                    onClick={() => removeTask(item.id)}
                                  >
                                    删
                                  </button>
                                  <button
                                    type="button"
                                    className="lab-task-confirm-no"
                                    aria-label="取消删除"
                                    onClick={() => setConfirmDeleteTaskId(null)}
                                  >
                                    <X size={12} />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  className="lab-task-delete"
                                  title="删除任务"
                                  aria-label={`删除任务 ${taskName(item.title)}`}
                                  onClick={event => {
                                    event.stopPropagation();
                                    setConfirmDeleteTaskId(item.id);
                                  }}
                                >
                                  <Trash2 size={13} />
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </section>
                    );
                  })}
                  {!visibleTasks.length && <p className="lab-empty">没有找到任务</p>}
                </div>
              </div>

              <section className="lab-storage-section">
                <div className="lab-section-title">
                  <button
                    type="button"
                    className="lab-storage-heading"
                    onClick={() => setFilesExpanded(value => !value)}
                    aria-expanded={filesExpanded}
                  >
                    <ChevronDown size={14} className={filesExpanded ? '' : 'lab-rotated'} />
                    项目文件
                  </button>
                  <button
                    type="button"
                    className="lab-icon-button"
                    onClick={() => props.onActiveTabChange('files')}
                    title="打开文件传输"
                    aria-label="打开文件传输"
                  >
                    <ArrowUpRight size={15} />
                  </button>
                </div>
                {filesExpanded && (
                  <div className="lab-storage-links">
                    <button type="button" onClick={() => props.onActiveTabChange('files')}>
                      <Folder size={15} />
                      <span>本地与集群文件</span>
                      {storageCount > 0 && <small>{storageCount} 台集群</small>}
                      <ArrowUpRight size={13} />
                    </button>
                    <button type="button" onClick={revealResults}>
                      <Files size={15} />
                      <span>当前任务结果</span>
                      <ArrowDownRight size={13} />
                    </button>
                  </div>
                )}
              </section>
            </>
          ) : props.activeTab === 'compute' ? (
            <div className="lab-resource-list">
              <div className="lab-section-title">
                <h2>计算资源</h2>
              </div>
              <p>为当前任务切换计算位置；对话记录会自动保留。</p>
              <div className="lab-targets">
                {props.computeTargets.map(target => {
                  const jobEntry = target.kind === 'cluster' ? props.clusterJobsBySession?.[target.id] : undefined;
                  const connState = target.kind === 'cluster' ? (target.connectionState ?? 'connected') : 'connected';
                  const isDisconnected = target.kind === 'cluster' && connState !== 'connected';
                  const confirmingExit = confirmDisconnectClusterId === target.id;
                  return (
                    <div key={target.id} className="lab-target-item">
                      <div className="lab-target-row">
                        <button
                          type="button"
                          className="lab-target-main"
                          aria-pressed={target.id === props.activeComputeTargetId}
                          onClick={() => props.onSelectComputeTarget(target.id)}
                        >
                          <Cpu size={16} />
                          <span>
                            <b className="flex items-center gap-1.5">
                              {target.kind === 'cluster' && (
                                <span
                                  className={`lab-status-dot${
                                    connState === 'connected'
                                      ? ' is-online'
                                      : connState === 'reconnecting'
                                        ? ' is-reconnecting'
                                        : ' is-offline'
                                  }`}
                                />
                              )}
                              <span className="truncate">{target.kind === 'local' ? '本地计算' : target.label}</span>
                            </b>
                            <small>{target.kind === 'local' ? '在本机工作区运行任务' : target.detail}</small>
                            {isDisconnected && target.disconnectError && (
                              <small className="lab-target-error" title={target.disconnectError}>
                                {target.disconnectError}
                              </small>
                            )}
                            {jobEntry && !jobEntry.error && connState === 'connected' && (
                              <span className="lab-target-jobs-row">
                                <em className="is-run">运行 {jobEntry.running}</em>
                                <em className="is-pend">排队 {jobEntry.pending}</em>
                              </span>
                            )}
                          </span>
                          {target.id === props.activeComputeTargetId && <Check size={15} />}
                        </button>
                        {target.kind === 'cluster' && props.onDisconnectCluster && (
                          confirmingExit ? (
                            <div className="lab-target-exit-confirm">
                              <button
                                type="button"
                                className="lab-task-confirm-yes"
                                aria-label={`确认退出集群 ${target.label}`}
                                onClick={() => {
                                  setConfirmDisconnectClusterId(null);
                                  props.onDisconnectCluster?.(target.id);
                                }}
                              >
                                退出
                              </button>
                              <button
                                type="button"
                                className="lab-task-confirm-no"
                                aria-label="取消退出集群"
                                onClick={() => setConfirmDisconnectClusterId(null)}
                              >
                                <X size={12} />
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className="lab-target-exit-btn"
                              title={`退出并移除集群 ${target.label}`}
                              aria-label={`退出集群 ${target.label}`}
                              data-testid={`sidebar-disconnect-cluster-${target.id}`}
                              onClick={event => {
                                event.stopPropagation();
                                setConfirmDisconnectClusterId(target.id);
                              }}
                            >
                              <LogOut size={13} />
                            </button>
                          )
                        )}
                      </div>
                      {isDisconnected && props.onReconnectCluster && (
                        <button
                          type="button"
                          className="lab-target-reconnect"
                          disabled={connState === 'reconnecting'}
                          onClick={() => props.onReconnectCluster?.(target.id)}
                          title={target.otpRequired ? '输入动态验证码重连' : '立即手动重连该集群'}
                        >
                          <RefreshCw size={12} className={connState === 'reconnecting' ? 'animate-spin' : ''} />
                          <span>{connState === 'reconnecting' ? '自动重连中…' : target.otpRequired ? '输入验证码恢复连接' : '手动恢复连接'}</span>
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 正在运行的任务与队列速览 */}
              {(() => {
                const runningTasks = state.tasks.filter(t => t.status === 'running' || t.status === 'waiting')
                  .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
                const clusterEntries = Object.values(props.clusterJobsBySession || {});
                const totalRun = clusterEntries.reduce((s, c) => s + c.running, 0);
                const totalPend = clusterEntries.reduce((s, c) => s + c.pending, 0);
                return (
                  <div className="lab-sidebar-running">
                    <div className="lab-sidebar-running-head">
                      <span>当前运行中的任务</span>
                      <small>{english
                        ? `${runningTasks.length} task${runningTasks.length === 1 ? '' : 's'}` + (clusterEntries.length ? ` · ${totalRun} job${totalRun === 1 ? '' : 's'}` : '')
                        : <>{runningTasks.length} 任务{clusterEntries.length > 0 ? ` · ${totalRun} 作业` : ''}</>}</small>
                    </div>
                    {runningTasks.length > 0 ? (
                      <ul className="lab-sidebar-running-list">
                        {runningTasks.slice(0, 5).map(item => (
                          <li key={item.id}>
                            <button type="button" onClick={() => selectTask(item.id)}>
                              <span className={`lab-running-item-dot is-${item.status}`} />
                              <span className="truncate" data-user-content="true">{taskName(item.title)}</span>
                              <small>{item.status === 'running' ? '运行' : '等待'}</small>
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="lab-sidebar-running-empty">暂无进行中的分析任务</p>
                    )}
                    {clusterEntries.length > 0 && props.onOpenClusterJobs && (
                      <button
                        type="button"
                        className="lab-sidebar-running-jobs-btn"
                        onClick={() => props.onOpenClusterJobs?.(clusterEntries[0].sessionId)}
                      >
                        <span>{english ? `Cluster queue: ${totalRun} running / ${totalPend} pending` : `集群队列：${totalRun} 运行 / ${totalPend} 排队`}</span>
                        <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                );
              })()}

              <button type="button" className="lab-resource-add" onClick={props.onAddCluster}>
                <Plus size={15} />
                连接新的集群
              </button>
              <button type="button" className="lab-panel-link" onClick={props.onOpenComputeBackend}>
                连接管理与执行权限
                <ArrowUpRight size={13} />
              </button>
            </div>
          ) : (
            <div className="lab-legacy-navigation">
              <WorkbenchSidebar {...props} />
            </div>
          )}

          <footer className="lab-sidebar-footer">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="lab-current-compute flex-1 min-w-0"
                onClick={() => props.onActiveTabChange('compute')}
                title="选择任务使用的计算资源"
              >
                <span
                  className={`lab-status-dot${
                    activeResource?.kind !== 'cluster'
                      ? ''
                      : activeResource.connectionState === 'reconnecting'
                        ? ' is-reconnecting'
                        : activeResource.connectionState === 'disconnected'
                          ? ' is-offline'
                          : ' is-online'
                  }`}
                />
                <span>算力</span>
                <b>{activeResource?.kind === 'cluster' ? activeResource.label : '本地计算'}</b>
                <ChevronDown size={13} />
              </button>
              {activeResource?.kind === 'cluster'
                && activeResource.connectionState
                && activeResource.connectionState !== 'connected'
                && props.onReconnectCluster && (
                <button
                  type="button"
                  className="lab-icon-button lab-footer-reconnect"
                  disabled={activeResource.connectionState === 'reconnecting'}
                  onClick={() => props.onReconnectCluster?.(activeResource.id)}
                  title={activeResource.connectionState === 'reconnecting' ? '正在重连…' : '立即手动恢复集群连接'}
                  aria-label="恢复集群连接"
                >
                  <RefreshCw size={14} className={activeResource.connectionState === 'reconnecting' ? 'animate-spin' : ''} />
                </button>
              )}
            </div>
            <div className="lab-sidebar-tools">
              <button
                type="button"
                onClick={() => void saveTask()}
                disabled={saveState === 'saving'}
                aria-label="保存任务"
                title="立即同步保存当前任务与对话"
              >
                {saveState === 'saving'
                  ? <LoaderCircle size={15} className="animate-spin" />
                  : saveState === 'saved'
                    ? <Check size={15} />
                    : <Save size={15} />}
                <span>
                  {saveState === 'saving'
                    ? '保存中…'
                    : saveState === 'saved'
                      ? '已保存'
                      : saveState === 'error'
                        ? '重试保存'
                        : '保存任务'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                title="设置与工具"
                aria-label="设置与工具"
              >
                <Settings2 size={15} />
                <span>设置</span>
              </button>
            </div>
            <div className="lab-save-hint" role="status">
              {saveError || error || (saveState === 'saved' ? '任务与对话已保存' : '自动保存已开启')}
            </div>
          </footer>
        </div>
      </aside>

      {overview && (
        <div className="lab-modal-backdrop" onClick={() => setOverview(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="项目任务总览"
            className="lab-modal lab-task-overview"
            onClick={event => event.stopPropagation()}
          >
            <header>
              <h2><List size={18} /><span data-user-content="true">{projectDisplayName(project, english)}</span> · 任务总览</h2>
              <button type="button" className="lab-icon-button" onClick={() => setOverview(false)} aria-label="关闭任务总览">
                <X size={18} />
              </button>
            </header>
            <div className="lab-overview-filters">
              <label className="lab-search">
                <Search size={14} />
                <input
                  autoFocus
                  aria-label="搜索任务总览"
                  placeholder="筛选任务名称"
                  value={overviewQuery}
                  onChange={event => setOverviewQuery(event.target.value)}
                />
              </label>
              <select
                aria-label="筛选任务状态"
                value={overviewStatus}
                onChange={event => setOverviewStatus(event.target.value as typeof overviewStatus)}
              >
                <option value="all">全部状态</option>
                {Object.entries(statusLabels).map(([id, label]) => (
                  <option value={id} key={id}>{label}</option>
                ))}
              </select>
            </div>
            <div className="lab-overview-list">
              {overviewTasks.map(item => (
                <button type="button" key={item.id} className="lab-overview-task" onClick={() => selectTask(item.id)}>
                  <b data-user-content="true" title={taskName(item.title)}>{taskName(item.title)}</b>
                  <span>{statusLabels[item.status]}</span>
                  <time dateTime={item.updatedAt}>{new Date(item.updatedAt).toLocaleDateString(locale)}</time>
                </button>
              ))}
              {overviewTasks.length === 0 && <p>没有符合条件的任务。</p>}
            </div>
            <footer>
              <button
                type="button"
                className="lab-primary"
                onClick={() => {
                  setOverview(false);
                  addTask();
                }}
              >
                新建任务
              </button>
            </footer>
          </div>
        </div>
      )}

      {projectDialog && (
        <div className="lab-modal-backdrop" onClick={() => setProjectDialog(false)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label={projectDialog === 'new' ? '新建研究项目' : projectDialog === 'rename' ? '重命名项目' : '删除项目'}
            className="lab-modal"
            onClick={event => event.stopPropagation()}
            onSubmit={saveProject}
          >
            <h2>
              {projectDialog === 'new'
                ? '新建研究项目'
                : projectDialog === 'rename'
                  ? '重命名项目'
                  : '删除项目'}
            </h2>
            {projectDialog === 'delete' ? (
              <p data-user-content="true">{english
                ? `Delete “${projectDisplayName(project, english)}” and ${projectTasks.length} local task record${projectTasks.length === 1 ? '' : 's'}? This cannot be undone.`
                : `确定删除项目「${project?.name}」及其下的 ${projectTasks.length} 个本地任务记录吗？此操作无法撤销。`}</p>
            ) : (
              <input
                autoFocus
                aria-label="项目名称"
                placeholder="项目名称"
                value={name}
                onChange={event => setName(event.target.value)}
              />
            )}
            <footer>
              <button type="button" onClick={() => setProjectDialog(false)}>取消</button>
              <button
                className={projectDialog === 'delete' ? 'lab-danger-btn' : 'lab-primary'}
                disabled={projectDialog !== 'delete' && !name.trim()}
              >
                {projectDialog === 'new' ? '创建项目' : projectDialog === 'rename' ? '保存名称' : '确认删除'}
              </button>
            </footer>
          </form>
        </div>
      )}

      {settingsOpen && (
        <div className="lab-modal-backdrop" onClick={() => setSettingsOpen(false)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="设置与工具"
            className="lab-modal lab-settings"
            onClick={event => event.stopPropagation()}
          >
            <header>
              <h2>设置与工具</h2>
              <button autoFocus className="lab-icon-button" onClick={() => setSettingsOpen(false)} aria-label="关闭设置与工具">
                <X size={18} />
              </button>
            </header>
            <button
              type="button"
              className="lab-setting-row"
              onClick={() => {
                setSettingsOpen(false);
                props.onOpenAiSettings();
              }}
            >
              <Settings2 size={17} />
              <span>
                <b>AI 服务设置</b>
                <small>选择模型、填写 API Key、调整执行与审批策略</small>
              </span>
              <ArrowUpRight size={15} />
            </button>
            <button
              type="button"
              className="lab-setting-row"
              onClick={() => {
                setSettingsOpen(false);
                props.onOpenQQBotSettings();
              }}
            >
              <Clock3 size={17} />
              <span>
                <b>通知与机器人</b>
                <small>配置任务提醒和 QQ 机器人</small>
              </span>
              <ArrowUpRight size={15} />
            </button>
            <button
              type="button"
              className="lab-setting-row"
              data-testid="lab-settings-update-btn"
              onClick={() => {
                setSettingsOpen(false);
                props.onOpenUpdateCenter();
              }}
            >
              <RefreshCw size={17} />
              <span>
                <b>检查在线更新</b>
                <small>自动检测新版本、差量增量下载并一键重启升级</small>
              </span>
              <span className="rounded-md bg-accent/15 px-2 py-0.5 text-[11px] font-medium text-accent">
                在线更新
              </span>
            </button>
            <div className="lab-setting-row">
              <Sun size={17} />
              <span><b>外观与语言</b></span>
              <button type="button" onClick={props.onToggleTheme} aria-label="切换主题">
                {props.theme === 'light' ? <Moon size={15} /> : <Sun size={15} />}
                {props.theme === 'light' ? '深色' : '浅色'}
              </button>
              <LanguageToggle />
            </div>
            <div className="lab-layout-options" role="group" aria-label="工作台布局">
              <p><LayoutPanelLeft size={15} />工作台布局</p>
              <div className="lab-layout-pills">
                {([['all', '全部面板'], ['focus', '专注对话'], ['results', '对话与结果']] as Array<[LabLayoutMode, string]>).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={layout === value}
                    onClick={() => {
                      setLayout(value);
                      setSettingsOpen(false);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {task && (
              <div className="lab-task-tools">
                <button
                  type="button"
                  onClick={() => {
                    setSettingsOpen(false);
                    branchTask();
                  }}
                >
                  <CopyPlus size={15} />
                  派生新任务
                </button>
                <button type="button" onClick={() => exportTask(task)}>
                  <Download size={15} />
                  导出当前任务
                </button>
              </div>
            )}
            <p className="lab-settings-version">TRACE Lab · v{LAB_VERSION}</p>
          </div>
        </div>
      )}
    </>
  );
}
