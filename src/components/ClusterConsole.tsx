import type { ReactNode } from 'react';
import { useWorkflowLocale } from '../i18n';
import { Activity, ArrowUpRight, Cpu, HardDrive, Loader2, LogOut, Plus, RefreshCw, Server, TerminalSquare, WifiOff } from 'lucide-react';
import ClusterTabStrip, { type ClusterTabItem } from './ClusterTabStrip';
import type { AllClusterJobsEntry } from '../hooks/useAllClusterJobs';
import type { ComputeConnectionState } from './ComputeBackendDrawer';
import { safeConfirm } from '../services/safeConfirm';

export interface RunningTaskBrief {
  id: string;
  title: string;
  status: 'running' | 'waiting' | string;
  projectName?: string;
}

interface ClusterConsoleProps {
  /** 集群标签（仅集群，不含本地工作台） */
  tabs: ClusterTabItem[];
  sidebarManaged?: boolean;
  activeId: string | null;
  onSelectTab: (id: string) => void;
  onReorderTabs: (fromIndex: number, toIndex: number) => void;
  onCloseTab: (id: string) => void;
  onAddCluster: () => void;
  /** App 传入的保活终端集合（每集群一个，非活动 hidden） */
  terminalContent: ReactNode;
  /** App 传入的 JobsPanel */
  jobsContent: ReactNode;
  jobsOpen: boolean;
  onToggleJobs: () => void;
  onOpenFileTransfer: () => void;
  /** 打开算力后台抽屉（资源管理） */
  onOpenBackend: () => void;
  hasCluster: boolean;
  connectionState?: ComputeConnectionState;
  disconnectError?: string;
  otpRequired?: boolean;
  onReconnect?: () => void;
  runningTasks?: RunningTaskBrief[];
  clusterJobsBySession?: Record<string, AllClusterJobsEntry>;
  onSelectTask?: (taskId: string) => void;
  onOpenClusterJobs?: (sessionId: string) => void;
}

/** 作业监控与终端共用主区，切换视图保留各集群终端会话。 */
export default function ClusterConsole({
  tabs,
  sidebarManaged = false,
  activeId,
  onSelectTab,
  onReorderTabs,
  onCloseTab,
  onAddCluster,
  terminalContent,
  jobsContent,
  jobsOpen,
  onToggleJobs,
  onOpenFileTransfer,
  onOpenBackend,
  hasCluster,
  connectionState = 'connected',
  disconnectError,
  otpRequired,
  onReconnect,
  runningTasks = [],
  clusterJobsBySession,
  onSelectTask,
  onOpenClusterJobs,
}: ClusterConsoleProps) {
  const english = useWorkflowLocale() === 'en-US';
  const clusterSummaries = Object.values(clusterJobsBySession || {});
  const totalRunningJobs = clusterSummaries.reduce((sum, item) => sum + item.running, 0);
  const totalPendingJobs = clusterSummaries.reduce((sum, item) => sum + item.pending, 0);
  const showActiveBanner = runningTasks.length > 0 || clusterSummaries.length > 0;

  return (
    <div className="flex h-full flex-col">
      {/* 顶部工具条：集群标签 + 作业/文件传输/资源管理 */}
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-scholar-700 bg-scholar-950/60 px-3">
        {hasCluster && !sidebarManaged && (
          <ClusterTabStrip
            tabs={tabs}
            activeId={activeId}
            onSelect={onSelectTab}
            onReorder={onReorderTabs}
            onClose={onCloseTab}
            onAdd={onAddCluster}
            size="md"
          />
        )}
        {sidebarManaged && <span className="truncate text-xs text-scholar-300">{hasCluster ? tabs.find(t => t.id === activeId)?.label : '计算资源'}</span>}
        {hasCluster && connectionState !== 'connected' && (
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
              connectionState === 'reconnecting'
                ? 'border border-amber-500/40 bg-amber-500/12 text-[var(--color-warn)]'
                : 'border border-[rgb(var(--danger-rgb)/0.4)] bg-[rgb(var(--danger-rgb)/0.12)] text-[var(--color-danger)]'
            }`}
            title={disconnectError || '集群连接已断开'}
          >
            {connectionState === 'reconnecting'
              ? <Loader2 className="h-3 w-3 animate-spin" />
              : <WifiOff className="h-3 w-3" />}
            <span>{connectionState === 'reconnecting' ? '正在自动重连…' : '连接已断开'}</span>
          </span>
        )}
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {hasCluster && connectionState !== 'connected' && onReconnect && (
            <button
              type="button"
              onClick={onReconnect}
              disabled={connectionState === 'reconnecting'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-[var(--color-warn)] transition-colors hover:bg-amber-500/25 disabled:opacity-60"
              data-testid="cluster-console-reconnect-btn"
            >
              {connectionState === 'reconnecting'
                ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                : <RefreshCw className="h-3.5 w-3.5" />}
              <span>{connectionState === 'reconnecting' ? '正在重连…' : otpRequired ? '输入验证码重连' : '立即重连'}</span>
            </button>
          )}
          {hasCluster && <div className="monitor-switch" role="group" aria-label="计算视图">
            <button type="button" aria-pressed={jobsOpen} onClick={() => { if (!jobsOpen) onToggleJobs(); }}>
              <Activity size={15} />作业监控
            </button>
            <button type="button" aria-pressed={!jobsOpen} onClick={() => { if (jobsOpen) onToggleJobs(); }}>
              <TerminalSquare size={15} />终端
            </button>
          </div>}
          <button
            type="button"
            onClick={onOpenFileTransfer}
            disabled={!hasCluster}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-scholar-400 transition-colors hover:bg-scholar-800/60 hover:text-scholar-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <HardDrive className="h-3.5 w-3.5" /> 文件传输
          </button>
          <button
            type="button"
            onClick={onOpenBackend}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs text-scholar-400 transition-colors hover:bg-scholar-800/60 hover:text-scholar-200"
          >
            <Cpu className="h-3.5 w-3.5" /> 资源管理
          </button>
          {hasCluster && activeId && (
            <button
              type="button"
              onClick={() => {
                const label = tabs.find(t => t.id === activeId)?.label || activeId;
                if (safeConfirm(english ? `Disconnect and remove “${label}”? Submitted scheduler jobs will keep running.` : `确定退出并移除集群「${label}」连接吗？已提交的调度器作业不受影响。`)) {
                  onCloseTab(activeId);
                }
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[rgb(var(--danger-rgb)/0.35)] bg-[rgb(var(--danger-rgb)/0.08)] px-2.5 py-1.5 text-xs text-[var(--color-danger)] transition-colors hover:bg-[rgb(var(--danger-rgb)/0.16)]"
              title="退出并断开当前集群连接"
              data-testid="cluster-console-disconnect-btn"
            >
              <LogOut className="h-3.5 w-3.5" /> 退出集群
            </button>
          )}
        </div>
      </div>

      {/* 正在运行的任务与集群作业速览条 */}
      {showActiveBanner && (
        <div className="flex flex-wrap items-center gap-2 border-b border-scholar-700/70 bg-scholar-950/40 px-3 py-1.5 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-medium text-scholar-200">
            <Activity className="h-3.5 w-3.5 text-accent" />
            实时运行概览：
          </span>
          {runningTasks.length > 0 ? (
            runningTasks.slice(0, 4).map(task => (
              <button
                key={task.id}
                type="button"
                onClick={() => onSelectTask?.(task.id)}
                className="inline-flex max-w-[200px] items-center gap-1.5 rounded-full border border-accent/35 bg-accent/10 px-2.5 py-0.5 text-[11px] text-scholar-100 hover:bg-accent/20"
                title={english ? `Go to task: ${task.title}` : `跳转到任务：${task.title}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${task.status === 'running' ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'}`} />
                <span data-user-content={task.title ? "true" : undefined} className="truncate">{task.title || '未命名任务'}</span>
                <ArrowUpRight className="h-3 w-3 shrink-0 opacity-75" />
              </button>
            ))
          ) : (
            <span className="text-scholar-400">暂无进行中的分析任务</span>
          )}
          {clusterSummaries.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              {clusterSummaries.map(cluster => (
                <button
                  key={cluster.sessionId}
                  type="button"
                  onClick={() => onOpenClusterJobs?.(cluster.sessionId)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-scholar-700 bg-scholar-900 px-2 py-0.5 text-[10px] text-scholar-200 hover:border-accent/50"
                >
                  <span data-user-content="true" className="font-mono">{cluster.username}@{cluster.host}</span>
                  <span className="text-emerald-400">运行 {cluster.running}</span>
                  <span className="text-amber-400">排队 {cluster.pending}</span>
                </button>
              ))}
              {clusterSummaries.length > 1 && (
                <span className="text-[10px] text-scholar-400">
                  合计 {totalRunningJobs} 运行 / {totalPendingJobs} 排队
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <div className={hasCluster && jobsOpen ? 'hidden' : 'min-w-0 flex-1'}>
          {hasCluster ? terminalContent : (
            <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-scholar-800 text-scholar-400">
                <Server className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-medium text-scholar-200">尚未连接计算资源</p>
                <p className="mt-1 text-xs text-scholar-400">连接计算资源后即可使用终端与作业监控，没有计算资源也能用：本地 AI 可完成分析与对话</p>
              </div>
              <button type="button" onClick={onAddCluster} className="btn-primary">
                <Plus className="h-3.5 w-3.5" /> 添加计算资源
              </button>
              {runningTasks.length > 0 && (
                <div className="mt-2 w-full max-w-md rounded-xl border border-scholar-700/80 bg-scholar-950/70 p-3 text-left">
                  <div className="mb-2 text-xs font-medium text-scholar-200">当前本地运行中的任务 ({runningTasks.length})</div>
                  <div className="space-y-1.5">
                    {runningTasks.map(task => (
                      <button
                        key={task.id}
                        type="button"
                        onClick={() => onSelectTask?.(task.id)}
                        className="flex w-full items-center justify-between rounded-lg border border-scholar-700/60 bg-scholar-900/70 px-2.5 py-1.5 text-xs text-scholar-100 hover:border-accent/50"
                      >
                        <span data-user-content={task.title ? "true" : undefined} className="truncate">{task.title || '未命名任务'}</span>
                        <span className="ml-2 shrink-0 text-[10px] text-accent">
                          {task.status === 'running' ? '进行中' : '等待输入'} →
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        {jobsOpen && hasCluster && (
          <section className="min-h-0 min-w-0 flex-1" aria-label="作业监控">
            {jobsContent}
          </section>
        )}
      </div>
    </div>
  );
}
