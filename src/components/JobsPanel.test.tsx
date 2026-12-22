// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, waitFor, act } from '@testing-library/react';
import JobsPanel from './JobsPanel';
import { LanguageToggle, LocaleProvider } from '../i18n';

interface MockData {
  jobs?: unknown[];
  processes?: unknown[];
  events?: unknown[];
  config?: unknown;
  scheduler?: string;
}

function mockFetch(data: MockData) {
  const impl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
    if (url.includes('/api/jobs/events')) return respond({ events: data.events ?? [] });
    if (url.includes('/api/notify/config')) return respond({ config: data.config ?? null });
    if (url.includes('/api/jobs/scheduler')) return respond({ scheduler: data.scheduler ?? 'lsf' });
    if (url.includes('/api/jobs')) return respond({ jobs: data.jobs ?? [], processes: data.processes ?? [] });
    return respond({});
  });
  vi.stubGlobal('fetch', impl);
  return impl;
}

afterEach(() => {
  cleanup();
  localStorage.removeItem('trace_lab_language');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeEvent(overrides: Record<string, unknown> = {}) {
  return {
    jobId: '101',
    name: 'blastx',
    status: 'DONE',
    queue: 'normal',
    time: 1_700_000_000_000,
    notified: true,
    ...overrides,
  };
}

describe('JobsPanel 完成事件输出摘要', () => {
  it('keeps job names, queues and commands intact when switching to English', async () => {
    mockFetch({
      jobs: [{ jobId: '123', name: '保存', queue: '上传', status: 'RUN' }],
      processes: [{ pid: '42', command: '下载', stat: 'R', etime: '12s', cpu: '1', mem: '2' }],
    });
    render(<LocaleProvider><LanguageToggle /><JobsPanel isOpen onClose={vi.fn()} sessionId={null} /></LocaleProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(await screen.findByText('保存')).toBeInTheDocument();
    expect(screen.getByText('上传')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Search by job name, ID or queue')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /my processes/i }));
    expect(screen.getByText('下载')).toBeInTheDocument();
    expect(await screen.findByPlaceholderText('Search by command or PID')).toBeInTheDocument();
    expect(screen.getByText('Process / PID')).toBeInTheDocument();
  });

  it('点击事件展开 excerpt（等宽 pre），再次点击收起', async () => {
    mockFetch({ events: [makeEvent({ excerpt: 'line1\nline2' })] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));

    const row = await screen.findByRole('button', { name: /blastx/ });
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/line1/)).not.toBeInTheDocument();

    fireEvent.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const excerpt = screen.getByText(/line1/);
    expect(excerpt.tagName).toBe('PRE');
    expect(excerpt.textContent).toBe('line1\nline2');

    fireEvent.click(row);
    expect(screen.queryByText(/line1/)).not.toBeInTheDocument();
  });

  it('无 excerpt 的事件展开后显示“无输出摘要”', async () => {
    mockFetch({ events: [makeEvent()] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));

    fireEvent.click(await screen.findByRole('button', { name: /blastx/ }));
    expect(await screen.findByText('无输出摘要')).toBeInTheDocument();
  });

  it('多条事件各自独立展开', async () => {
    mockFetch({
      events: [
        makeEvent({ jobId: '101', name: 'job-a', time: 1_700_000_000_000, excerpt: 'out-a' }),
        makeEvent({ jobId: '102', name: 'job-b', time: 1_700_000_100_000, excerpt: 'out-b' }),
      ],
    });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));

    fireEvent.click(await screen.findByRole('button', { name: /job-a/ }));
    expect(screen.getByText('out-a')).toBeInTheDocument();
    expect(screen.queryByText('out-b')).not.toBeInTheDocument();
  });
});

describe('JobsPanel 通知渠道提示', () => {
  it('未启用通知时提示可配置飞书/邮件，点击展开通知设置', async () => {
    mockFetch({ config: { enabled: false, channel: 'feishu' }, events: [makeEvent()] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));

    const hint = await screen.findByText('可在通知设置里配置飞书/邮件推送作业完成消息');
    expect(screen.queryByText('通知渠道')).not.toBeInTheDocument();
    fireEvent.click(within(hint.parentElement as HTMLElement).getByRole('button', { name: '通知设置' }));
    expect(await screen.findByText('通知渠道')).toBeInTheDocument();
  });

  it('开关打开但渠道必填项缺失时同样提示', async () => {
    mockFetch({ config: { enabled: true, channel: 'feishu' }, events: [] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));
    expect(await screen.findByText('可在通知设置里配置飞书/邮件推送作业完成消息')).toBeInTheDocument();
  });

  it('渠道已配置时不显示提示', async () => {
    mockFetch({
      config: { enabled: true, channel: 'feishu', webhook: 'https://open.feishu.cn/open-apis/bot/v2/hook/x' },
      events: [],
    });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));
    await screen.findByText('暂无完成的作业');
    expect(screen.queryByText('可在通知设置里配置飞书/邮件推送作业完成消息')).not.toBeInTheDocument();
  });

  it('opens directly on live jobs and keeps each list independently reachable', async () => {
    mockFetch({ jobs: [{ jobId: '101', name: 'run-analysis', status: 'RUN', queue: 'normal' }],
      processes: [{ pid: '42', stat: 'S', command: 'report-helper', etime: '0:10', cpu: '2', mem: '1' }],
      events: [makeEvent()] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId="ssh-1" />);
    await screen.findByText('run-analysis');
    expect(screen.queryByText('report-helper')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'missing' } });
    expect(screen.getByText('没有匹配的作业')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /我的进程/ }));
    expect(screen.getByText('report-helper')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /完成记录/ }));
    expect(screen.getByRole('button', { name: /blastx/ })).toBeInTheDocument();
  });

  it('调度器未知时明确展示，不回退为 LSF', async () => {
    mockFetch({ scheduler: 'unknown', events: [] });
    render(<JobsPanel isOpen onClose={() => undefined} sessionId="ssh-1" />);
    expect(await screen.findByDisplayValue('调度器未知')).toBeInTheDocument();
  });

  it('切换期间到达的旧刷新响应不会把正确选择覆盖回旧值', async () => {
    let current = 'lsf';
    let schedulerReads = 0;
    let releaseInitial!: () => void;
    const initialGate = new Promise<void>(resolve => { releaseInitial = resolve; });
    const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/jobs/scheduler')) {
        if (options?.method === 'PUT') {
          current = 'slurm';
          return respond({ success: true, scheduler: current });
        }
        schedulerReads += 1;
        if (schedulerReads === 1) {
          const stale = current;
          await initialGate;
          return respond({ scheduler: stale });
        }
        return respond({ scheduler: current });
      }
      if (url.includes('/api/jobs/events')) return respond({ events: [] });
      if (url.includes('/api/notify/config')) return respond({ config: null });
      return respond({ jobs: [], processes: [] });
    }));
    render(<JobsPanel isOpen onClose={() => undefined} sessionId="ssh-1" />);
    await waitFor(() => expect(schedulerReads).toBe(1));

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'slurm' } });
    await waitFor(() => expect(schedulerReads).toBe(2));
    expect(screen.getByDisplayValue('Slurm')).toBeInTheDocument();
    await act(async () => { releaseInitial(); });
    expect(screen.getByDisplayValue('Slurm')).toBeInTheDocument();
  });
});

describe('JobsPanel 任务配置页（按集群探测队列与保存配置）', () => {
  it('支持切换任务配置页、一键探测队列、点击队列快捷填入并保存', async () => {
    const savedBodies: any[] = [];
    const respond = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/cluster/job-config/probe')) {
        return respond({
          success: true,
          scheduler: 'slurm',
          schedulerLabel: 'Slurm',
          config: {
            scheduler: 'auto',
            probed: {
              scheduler: 'slurm',
              queues: ['bio_cpu', 'a100_gpu'],
              accounts: ['lab_wheat'],
              cpuCount: 64,
              hasGpu: true,
            },
          },
        });
      }
      if (url.includes('/api/cluster/job-config')) {
        if (options?.method === 'PUT') {
          const parsed = JSON.parse(String(options.body || '{}'));
          savedBodies.push(parsed);
          return respond({ success: true, scheduler: 'slurm', config: parsed.config });
        }
        return respond({
          success: true,
          exists: true,
          host: 'hpc.edu',
          port: 22,
          username: 'alice',
          scheduler: 'slurm',
          config: { scheduler: 'slurm', cores: 8 },
        });
      }
      if (url.includes('/api/jobs/events')) return respond({ events: [] });
      if (url.includes('/api/notify/config')) return respond({ config: null });
      if (url.includes('/api/jobs/scheduler')) return respond({ scheduler: 'slurm' });
      return respond({ jobs: [], processes: [] });
    }));

    render(<JobsPanel isOpen onClose={() => undefined} sessionId="ssh-1" />);
    fireEvent.click(screen.getByRole('button', { name: /任务配置/ }));
    expect(await screen.findByText('当前集群任务优化配置')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /一键探测队列与环境/ }));
    const gpuChip = await screen.findByRole('button', { name: 'a100_gpu' });
    fireEvent.click(gpuChip);

    const acctChip = screen.getByRole('button', { name: 'lab_wheat' });
    fireEvent.click(acctChip);

    fireEvent.click(screen.getByRole('button', { name: /保存配置/ }));
    await screen.findByText(/已保存并同步到 AI 引擎与正式流程/);
    expect(savedBodies).toHaveLength(1);
    expect(savedBodies[0].config).toMatchObject({
      scheduler: 'slurm',
      queue: 'a100_gpu',
      account: 'lab_wheat',
      cores: 8,
    });
  });
});
