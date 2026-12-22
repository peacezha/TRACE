// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Socket } from 'socket.io-client';
import type { FileEntry } from '@/shared/fileTransfer';
import FileTransferWorkspace from './FileTransferWorkspace';
import { enqueueTransfersBatch, listTransfers, pauseTransfer, statRemoteBatch } from './api';
import { createFileEntry, createTransferTask } from './testFixtures';

vi.mock('./api', () => ({
  enqueueTransfer: vi.fn(), enqueueTransfersBatch: vi.fn(), pauseTransfer: vi.fn(),
  resumeTransfer: vi.fn(), cancelTransfer: vi.fn(), retryTransfer: vi.fn(),
  removeTransfer: vi.fn(), listTransfers: vi.fn().mockResolvedValue([]),
  clearCompletedTransfers: vi.fn(), copyRemote: vi.fn(), renameRemote: vi.fn(),
  mkdirRemote: vi.fn(), statRemote: vi.fn(), statRemoteBatch: vi.fn().mockResolvedValue({ existing: [] }),
  walkRemote: vi.fn(), preflightRemoteCopy: vi.fn(),
}));
vi.mock('./FileTransferDrawer', () => ({ default: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
type PaneProps = {
  paneState?: { path: string };
  refreshToken?: number;
  sessionId?: string;
  onNavigate: (path: string, entries: FileEntry[]) => void;
};
vi.mock('./LocalFilePane', () => ({ default: ({ paneState, refreshToken, onNavigate }: PaneProps) => <div data-testid="local-file-pane" data-pane-path={paneState?.path ?? ''} data-refresh-token={String(refreshToken ?? 0)}>
  <button onClick={() => onNavigate('C:\\lab', [
    createFileEntry({ name: 'report.tsv', path: 'C:\\lab\\report.tsv' }),
    createFileEntry({ name: 'existing.tsv', path: 'C:\\lab\\existing.tsv' }),
    createFileEntry({ name: 'draft.tsv', path: 'C:\\lab\\draft.tsv' }),
  ])}>打开本地测试目录</button>
</div> }));
vi.mock('./RemoteFilePane', () => ({ default: ({ sessionId, paneState, refreshToken, onNavigate }: PaneProps) => <div data-testid="remote-file-pane" data-session-id={sessionId ?? ''} data-pane-path={paneState?.path ?? ''} data-refresh-token={String(refreshToken ?? 0)}>
  <button onClick={() => onNavigate('/home/u/results', [
    createFileEntry({ name: 'existing.tsv', path: '/home/u/results/existing.tsv' }),
  ])}>打开集群测试目录</button>
</div> }));
vi.mock('./HostManager', () => ({ default: () => <div data-testid="host-manager" /> }));
vi.mock('./TransferQueue', () => ({
  default: ({ tasks, onPause }: { tasks: Array<{ id: string; state: string }>; onPause: (id: string) => void }) => (
    <div>
      {tasks.map(task => <span key={task.id} data-testid="workspace-task-state">{task.state}</span>)}
      <button type="button" onClick={() => onPause('task-1')}>暂停测试任务</button>
    </div>
  ),
}));
vi.mock('./ConflictDialog', () => ({ default: () => null }));
vi.mock('./SearchPanel', () => ({ default: () => null }));
vi.mock('./FilePreview', () => ({ default: () => null }));
vi.mock('./PickConfirmBar', () => ({ default: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function workspaceProps(socket?: Socket) {
  return {
    sessionId: 's1', connectionState: 'connected' as const, socket,
    onClose: vi.fn(), onToggleMaximize: vi.fn(),
    endpoints: [{ id: 'local', label: '本地' }, { id: 's1', label: '集群', home: '/home/u' }],
  };
}

describe('FileTransferWorkspace UX', () => {
  it('enqueues only the selected missing files and protects the final name', async () => {
    vi.stubGlobal('traceDesktop', { localFiles: {
      stat: vi.fn(async () => createFileEntry({ name: 'report.tsv', path: 'C:\\lab\\report.tsv' })),
    } });
    vi.mocked(enqueueTransfersBatch).mockResolvedValueOnce([createTransferTask({ sessionId: 's1', state: 'running' })]);
    render(<FileTransferWorkspace {...workspaceProps()} />);
    fireEvent.click(screen.getByRole('button', { name: '打开本地测试目录' }));
    fireEvent.click(screen.getByRole('button', { name: '打开集群测试目录' }));
    fireEvent.click(screen.getByRole('button', { name: '比较目录' }));
    const dialog = within(screen.getByRole('dialog', { name: '比较目录' }));
    expect(dialog.getByTestId('sync-summary')).toHaveTextContent('目标已有 1');
    fireEvent.click(dialog.getByRole('checkbox', { name: 'draft.tsv' }));
    fireEvent.click(dialog.getByRole('button', { name: '加入队列（1）' }));

    expect(await screen.findByRole('status')).toHaveTextContent('已加入队列 1 项');
    expect(enqueueTransfersBatch).toHaveBeenCalledWith('s1', [expect.objectContaining({
      direction: 'upload', localPath: 'C:\\lab\\report.tsv', remotePath: '/home/u/results/report.tsv', protectExisting: true,
    })], expect.any(Function));
  });

  it('shows running storage transfers while task compute is local', async () => {
    vi.mocked(listTransfers).mockResolvedValueOnce([createTransferTask({ sessionId: 's1', state: 'running' })]);
    render(<FileTransferWorkspace {...workspaceProps()} sessionId={null} connectionState="disconnected" />);
    expect(await screen.findByTestId('workspace-task-state')).toHaveTextContent('running');
    expect(listTransfers).toHaveBeenCalledWith('s1');
  });

  it('无 SSH 的本地工作台直接显示本地文件窗格', () => {
    render(<FileTransferWorkspace {...workspaceProps()} sessionId={null} connectionState="disconnected" />);
    expect(screen.getAllByTestId('local-file-pane').length).toBeGreaterThan(0);
    expect(screen.queryByTestId('host-manager')).not.toBeInTheDocument();
  });

  it('队列操作 HTTP 失败时回滚状态并显示错误', async () => {
    vi.mocked(pauseTransfer).mockRejectedValue(new Error('HTTP 500'));
    let update: ((task: ReturnType<typeof createTransferTask>) => void) | undefined;
    const socket = {
      on: vi.fn((event: string, handler: (task: ReturnType<typeof createTransferTask>) => void) => {
        if (event === 'transfer:updated') update = handler;
      }),
      off: vi.fn(),
    } as unknown as Socket;
    render(<FileTransferWorkspace {...workspaceProps(socket)} />);
    act(() => update?.(createTransferTask({ state: 'running' })));
    expect(screen.getByTestId('workspace-task-state')).toHaveTextContent('running');

    fireEvent.click(screen.getByRole('button', { name: '暂停测试任务' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('暂停失败：HTTP 500');
    expect(screen.getByTestId('workspace-task-state')).toHaveTextContent('running');
  });

  it('向主导航报告传输活动与失败角标数量', () => {
    const onTransferIndicatorsChange = vi.fn();
    let update: ((task: ReturnType<typeof createTransferTask>) => void) | undefined;
    const socket = {
      on: vi.fn((event: string, handler: (task: ReturnType<typeof createTransferTask>) => void) => {
        if (event === 'transfer:updated') update = handler;
      }),
      off: vi.fn(),
    } as unknown as Socket;
    render(<FileTransferWorkspace {...workspaceProps(socket)} onTransferIndicatorsChange={onTransferIndicatorsChange} />);
    act(() => update?.(createTransferTask({ state: 'failed' })));
    expect(onTransferIndicatorsChange).toHaveBeenLastCalledWith({ active: 0, failed: 1 });
  });

  it('Xftp 风格分离标签栏：默认左本地、右集群绝不重复，支持跨侧拖放与一键互换', () => {
    render(
      <FileTransferWorkspace
        {...workspaceProps()}
        endpoints={[
          { id: 'local', label: '本地' },
          { id: 's1', label: '集群A', home: '/home/a' },
          { id: 's2', label: '集群B', home: '/home/b' },
        ]}
      />,
    );
    const leftBar = screen.getByTestId('xftp-tab-bar-left');
    const rightBar = screen.getByTestId('xftp-tab-bar-right');

    // 默认左侧只有「本地」，右侧只有「集群A / 集群B」，绝无重复且无禁用灰态
    expect(within(leftBar).getAllByRole('button').map(b => b.textContent)).toEqual(['本地']);
    expect(within(rightBar).getAllByRole('button').map(b => b.textContent)).toEqual(['集群A', '集群B']);
    expect(within(leftBar).getByRole('button', { name: '本地' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rightBar).getByRole('button', { name: '集群A' })).toHaveAttribute('aria-pressed', 'true');

    // 跨侧拖动：将右侧「集群A」拖到左侧标签栏 -> 左侧变为 [本地, 集群A]（激活集群A），右侧仅剩 [集群B]
    const clusterATab = within(rightBar).getByRole('button', { name: '集群A' });
    const dt = {
      effectAllowed: 'move',
      dropEffect: 'move',
      data: {} as Record<string, string>,
      setData(k: string, v: string) { this.data[k] = v; },
      getData(k: string) { return this.data[k] || ''; },
    };
    fireEvent.dragStart(clusterATab, { dataTransfer: dt });
    fireEvent.dragOver(leftBar, { dataTransfer: dt });
    fireEvent.drop(leftBar, { dataTransfer: dt });

    expect(within(leftBar).getAllByRole('button').map(b => b.textContent)).toEqual(['本地', '集群A']);
    expect(within(leftBar).getByRole('button', { name: '集群A' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(rightBar).getAllByRole('button').map(b => b.textContent)).toEqual(['集群B']);
    expect(within(rightBar).getByRole('button', { name: '集群B' })).toHaveAttribute('aria-pressed', 'true');

    // 点击互换左右按钮，整组标签即时左右对调
    fireEvent.click(screen.getByTestId('toolbar-swap-btn'));
    expect(within(leftBar).getAllByRole('button').map(b => b.textContent)).toEqual(['集群B']);
    expect(within(rightBar).getAllByRole('button').map(b => b.textContent)).toEqual(['本地', '集群A']);
  });

  it('断线端点在状态栏显示手动恢复连接按钮并触发回调', () => {
    const onReconnectEndpoint = vi.fn();
    render(
      <FileTransferWorkspace
        {...workspaceProps()}
        connectionState="disconnected"
        endpoints={[
          { id: 'local', label: '本地' },
          { id: 's1', label: '集群A', home: '/home/a', connectionState: 'disconnected' },
        ]}
        onReconnectEndpoint={onReconnectEndpoint}
      />,
    );
    const btn = screen.getByTestId('ft-reconnect-s1');
    expect(btn).toHaveTextContent('恢复连接 集群A');
    fireEvent.click(btn);
    expect(onReconnectEndpoint).toHaveBeenCalledWith('s1');
  });

  it('无 Socket 时通过活跃传输保底轮询同步实时进度和完成状态', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(listTransfers)
        .mockResolvedValueOnce([createTransferTask({ id: 'poll-1', sessionId: 's1', state: 'running', transferredBytes: 20, totalBytes: 100, updatedAt: 10 })])
        .mockResolvedValueOnce([createTransferTask({ id: 'poll-1', sessionId: 's1', state: 'completed', transferredBytes: 100, totalBytes: 100, updatedAt: 20 })]);

      render(<FileTransferWorkspace {...workspaceProps(undefined)} />);
      await act(async () => { await Promise.resolve(); });
      expect(screen.getByTestId('workspace-task-state')).toHaveTextContent('running');

      await act(async () => { await vi.advanceTimersByTimeAsync(1499); });
      expect(screen.getByTestId('workspace-task-state')).toHaveTextContent('running');
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(screen.getByTestId('workspace-task-state')).toHaveTextContent('completed');
    } finally {
      vi.useRealTimers();
    }
  });

  it('openLocation 精准跳转远端目录（含 ~/ 展开与切集群）和本地目录，不被端切换竞态覆盖', () => {
    const endpoints = [
      { id: 'local', label: '本地' },
      { id: 's1', label: '集群A', home: '/home/alice' },
      { id: 's2', label: '集群B', home: '/public1/home/bob' },
    ];
    const { rerender } = render(
      <FileTransferWorkspace
        {...workspaceProps()}
        endpoints={endpoints}
        openLocation={{ sessionId: 's2', path: '~/projects/wheat/run09', requestId: 1 }}
      />,
    );

    const remotePane = screen.getByTestId('remote-file-pane');
    expect(remotePane).toHaveAttribute('data-session-id', 's2');
    expect(remotePane).toHaveAttribute('data-pane-path', '/public1/home/bob/projects/wheat/run09');

    // 再发一次跳转到本地目录
    rerender(
      <FileTransferWorkspace
        {...workspaceProps()}
        endpoints={endpoints}
        openLocation={{ sessionId: 'local', path: 'E:\\bio\\outputs', requestId: 2 }}
      />,
    );
    const localPane = screen.getByTestId('local-file-pane');
    expect(localPane).toHaveAttribute('data-pane-path', 'E:\\bio\\outputs');
  });
});
