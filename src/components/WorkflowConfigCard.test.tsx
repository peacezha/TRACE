// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import WorkflowConfigCard from './WorkflowConfigCard';
import type { Workflow } from '@/shared/workflow';
import { createWorkflowRun, listWorkflows, runPreflightForConfig } from '../features/workflows/api';

vi.mock('../features/workflows/api', async () => {
  const actual = await vi.importActual<typeof import('../features/workflows/api')>('../features/workflows/api');
  return {
    ...actual,
    listWorkflows: vi.fn(async () => []),
    createWorkflowRun: vi.fn(async (_id: string, _config: unknown) => ({
      runId: 'run-card-001',
      workflowId: 'wf-test',
      workflowName: '测试流程',
      runDir: '/home/u/trace_lab_flows/test/03_workspace/runs/run-card-001',
      status: 'running',
      currentStep: 0,
      totalSteps: 1,
      steps: [{ n: 1, title: 's1', status: 'pending' }],
    })),
    // 启动前整体检查：默认全部就绪（无问题项），直接进入建运行
    runPreflightForConfig: vi.fn(async () => ({ ok: true, issues: [], preflight: null })),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function makeWorkflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: 'wf-test',
    name: '测试流程',
    description: '用于测试的流程',
    keywords: [],
    params: [
      { name: 'INPUT_DIR', label: '输入目录', type: 'path' },
      { name: 'QUEUE', label: '队列', type: 'select', options: ['normal', 'smp'], defaultValue: 'normal' },
      { name: 'THREADS', label: '线程数', type: 'number', defaultValue: '8' },
    ],
    steps: [{ title: 's1', command: 'echo hi' }],
    manifest: {
      software: [{ name: 'FastQC', module: 'FastQC/0.11.9', required: true }],
      references: [],
      inputHint: 'FASTQ 目录',
      qcGates: [],
    },
    source: 'user',
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  };
}

describe('WorkflowConfigCard', () => {
  it('按 workflowId 拉取定义并渲染参数表单', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={() => {}} />);
    expect(await screen.findByText(/测试流程/)).toBeInTheDocument();
    expect(screen.getByText(/流程配置/)).toBeInTheDocument();
    expect(screen.getByText('数据选择')).toBeInTheDocument();
    expect(screen.getByDisplayValue('normal')).toBeInTheDocument();
    expect(screen.getByDisplayValue('8')).toBeInTheDocument();
    expect(screen.getByText('确认运行')).toBeInTheDocument();
  });

  it('流程不存在时给出提示而不是空白', async () => {
    render(<WorkflowConfigCard workflowId="wf-gone" sessionId="s1" onSendMessage={() => {}} />);
    expect(await screen.findByText(/可能已被删除/)).toBeInTheDocument();
    expect(screen.queryByText('确认运行')).not.toBeInTheDocument();
  });

  it('确认运行：留空参数可直接启动并留在当前对话保留上下文；填齐参数则开专属对话', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    const onSendMessage = vi.fn();
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={onSendMessage} />);
    const confirm = await screen.findByText('确认运行');
    expect(screen.getByText(/项路径\/参数未填，可直接确认运行/)).toBeInTheDocument();

    // 数据目录与必填参数留空 → 直接创建运行并留在当前对话，由 AI 结合上下文与历史记录推断确认
    fireEvent.click(confirm);
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
    const deferredMessage = onSendMessage.mock.calls[0][0] as string;
    expect(deferredMessage).toContain('[TRACE_WORKFLOW_RUN]');
    expect(deferredMessage).toContain('尚未在表单中填写');
    expect(deferredMessage).toContain('INPUT_DIR');
    expect(onSendMessage.mock.calls[0][1]).toEqual({ dedicatedConversation: false, preserveContext: true });
    expect(await screen.findByText('已发起运行')).toBeInTheDocument();

    // 填齐数据与全部必填参数 → 开专属对话；填写非法数值时仍做格式校验阻断
    cleanup();
    vi.clearAllMocks();
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow({
      params: [
        { name: 'INPUT_DIR', label: '输入目录', type: 'path' },
        { name: 'QUEUE', label: '队列', type: 'select', options: ['normal', 'smp'], defaultValue: 'normal' },
        { name: 'THREADS', label: '线程数', type: 'number', min: 1, max: 32, defaultValue: '8' },
      ],
    })]);
    const onSendFull = vi.fn();
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={onSendFull} />);
    await screen.findByText('确认运行');

    // 填非法范围 → 阻断
    fireEvent.change(screen.getByDisplayValue('8'), { target: { value: '999' } });
    fireEvent.click(screen.getByText('确认运行'));
    expect(onSendFull).not.toHaveBeenCalled();
    expect(screen.getByText(/线程数不能大于 32/)).toBeInTheDocument();

    // 改回合法值并填齐输入目录与参数 → 创建运行并开专属对话
    fireEvent.change(screen.getByDisplayValue('999'), { target: { value: '8' } });
    const pathInput = screen.getByPlaceholderText('或手动输入计算资源路径后回车');
    fireEvent.change(pathInput, { target: { value: '/data/fastq' } });
    fireEvent.keyDown(pathInput, { key: 'Enter' });
    fireEvent.change(screen.getByPlaceholderText('INPUT_DIR'), { target: { value: '/data/fastq' } });
    fireEvent.click(screen.getByText('确认运行'));
    await waitFor(() => expect(onSendFull).toHaveBeenCalledTimes(1));
    expect(createWorkflowRun).toHaveBeenCalledWith('wf-test', expect.objectContaining({
      inputs: ['/data/fastq'],
      params: expect.objectContaining({ INPUT_DIR: '/data/fastq', QUEUE: 'normal', THREADS: '8' }),
    }), 's1');
    const message = onSendFull.mock.calls[0][0] as string;
    expect(message).toContain('[TRACE_WORKFLOW_RUN]');
    expect(message).toContain('run-card-001');
    expect(onSendFull.mock.calls[0][1]).toEqual({ dedicatedConversation: true });
    expect(await screen.findByText('已发起运行')).toBeInTheDocument();
  });

  it('启动前整体检查发现 blocker 时在卡片内展示集中问题清单，取消可返回表单', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    vi.mocked(runPreflightForConfig).mockResolvedValueOnce({
      ok: false,
      preflight: null,
      issues: [{ kind: 'software', name: 'FastQC', label: 'FastQC', message: 'module 不可用', severity: 'blocker' }],
    });
    const onSendMessage = vi.fn();
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={onSendMessage} />);
    await screen.findByText('确认运行');

    const pathInput = screen.getByPlaceholderText('或手动输入计算资源路径后回车');
    fireEvent.change(pathInput, { target: { value: '/data/fastq' } });
    fireEvent.keyDown(pathInput, { key: 'Enter' });
    fireEvent.change(screen.getByPlaceholderText('INPUT_DIR'), { target: { value: '/data/fastq' } });
    fireEvent.click(screen.getByText('确认运行'));

    // 有 blocker → 卡片内展示问题清单，不建运行，"仍然开始运行"禁用
    expect(await screen.findByText('启动前整体检查')).toBeInTheDocument();
    expect(createWorkflowRun).not.toHaveBeenCalled();
    expect(screen.getByText('仍然开始运行').closest('button')).toBeDisabled();

    // 软件问题可交给 AI 补齐（留在当前对话）
    fireEvent.click(screen.getByText('让 AI 补齐'));
    expect(onSendMessage).toHaveBeenCalledTimes(1);
    expect(onSendMessage.mock.calls[0][0]).toContain('FastQC');

    // 取消返回配置表单
    fireEvent.click(screen.getByText('取消'));
    expect(await screen.findByText('确认运行')).toBeInTheDocument();
  });

  it('整体检查通过时直接建运行，消息携带整体检查结论与真实 preflight', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    const preflight = {
      workflowId: 'wf-test', checkedAt: 1, scheduler: 'lsf' as const, ready: true,
      software: [{ name: 'FastQC', ok: true, required: true }], references: [],
    };
    vi.mocked(runPreflightForConfig).mockResolvedValueOnce({ ok: true, issues: [], preflight });
    const onSendMessage = vi.fn();
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={onSendMessage} />);
    await screen.findByText('确认运行');
    const pathInput = screen.getByPlaceholderText('或手动输入计算资源路径后回车');
    fireEvent.change(pathInput, { target: { value: '/data/fastq' } });
    fireEvent.keyDown(pathInput, { key: 'Enter' });
    fireEvent.change(screen.getByPlaceholderText('INPUT_DIR'), { target: { value: '/data/fastq' } });
    fireEvent.click(screen.getByText('确认运行'));
    await waitFor(() => expect(onSendMessage).toHaveBeenCalledTimes(1));
    expect(runPreflightForConfig).toHaveBeenCalledWith('wf-test', expect.objectContaining({
      inputs: ['/data/fastq'],
      params: expect.objectContaining({ INPUT_DIR: '/data/fastq' }),
    }), 's1');
    const message = onSendMessage.mock.calls[0][0] as string;
    expect(message).toContain('已完成启动前整体检查');
    expect(message).not.toContain('环境尚未检查');
  });

  it('无集群会话时禁用运行并提示', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    render(<WorkflowConfigCard workflowId="wf-test" sessionId={null} onSendMessage={() => {}} />);
    expect(await screen.findByText(/当前未连接计算资源/)).toBeInTheDocument();
    expect(screen.getByText('确认运行').closest('button')).toBeDisabled();
  });

  it('数据选择为"选择文件或目录"，path 参数提供选文件/选目录两个入口并按 kind 回调', async () => {
    vi.mocked(listWorkflows).mockResolvedValueOnce([makeWorkflow()]);
    const onPickRemoteFolder = vi.fn(async (_kind?: string) => '/data/picked.gtf');
    render(<WorkflowConfigCard workflowId="wf-test" sessionId="s1" onSendMessage={() => {}} onPickRemoteFolder={onPickRemoteFolder} />);

    // 数据选择按钮（any 模式）
    const dataButton = await screen.findByText('选择文件或目录');
    fireEvent.click(dataButton);
    await waitFor(() => expect(onPickRemoteFolder).toHaveBeenCalledWith('any'));
    expect(await screen.findByTitle('/data/picked.gtf')).toBeInTheDocument();

    // path 参数（INPUT_DIR）：选文件 / 选目录分别回调 file / folder
    fireEvent.click(screen.getByTitle('选择文件'));
    await waitFor(() => expect(onPickRemoteFolder).toHaveBeenCalledWith('file'));
    await waitFor(() => expect(screen.getByDisplayValue('/data/picked.gtf')).toBeInTheDocument());
    fireEvent.click(screen.getByTitle('选择目录'));
    await waitFor(() => expect(onPickRemoteFolder).toHaveBeenCalledWith('folder'));
  });
});
