// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { LocaleProvider } from '../i18n';
import AIChat, { buildConversationTimeline, extractOutputFiles } from './AIChat';
import { formatQuestionFields } from '../../shared/userQuestionMessage';
import { saveAIProfile } from '../services/aiProfile';
import { saveAgentWorkspace, clearAgentWorkspace } from '../services/agentWorkspace';
import { useState } from 'react';
import { formatWorkflowExecutionContext } from '../../shared/workflowExecution';

vi.mock('./WorkflowRunCard', () => ({
  default: ({ context }: any) => <div data-testid="workflow-run-card">{context.runId}</div>,
}));

vi.mock('../features/file-transfer/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../features/file-transfer/api')>();
  return {
    ...actual,
    enqueueTransfer: vi.fn(async () => ({ id: 'task-1' })),
    mkdirRemote: vi.fn(async () => ({ ok: true })),
  };
});

import { enqueueTransfer, mkdirRemote } from '../features/file-transfer/api';

function makeFile(name: string, absolutePath: string): File {
  const file = new File(['content'], name);
  Object.defineProperty(file, 'testPath', { value: absolutePath });
  return file;
}

it('does not turn a relative report or HTTP URL into a false absolute download path', () => {
  expect(extractOutputFiles('07_report/report.html https://host/report.html ./results/r.tsv ~/run/a.pdf /project/07_report/report.html')).toEqual(['/project/07_report/report.html', '~/run/a.pdf']);
});

function installDesktop() {
  (window as any).traceDesktop = {
    getPathForFile: (file: File) => (file as any).testPath || '',
    localFiles: {
      stat: vi.fn(async () => ({ kind: 'directory' })),
      mkdir: vi.fn(async () => {}),
      copy: vi.fn(async (_paths: string[], targetDir: string) => ({
        paths: [`${targetDir}\\data.csv`],
      })),
    },
    dialog: { pickDirectory: vi.fn(async () => null) },
  };
}

function renderChat(sessionId: string | null, onMessagesChange = vi.fn()) {
  return render(
    <LocaleProvider>
      <AIChat
        isOpen
        executeCommand={vi.fn(async () => '')}
        socket={null}
        sessionId={sessionId}
        onSkillsChange={() => {}}
        messages={[]}
        onMessagesChange={onMessagesChange}
      />
    </LocaleProvider>,
  );
}

function attachFiles(files: File[]) {
  const input = screen.getByTestId('chat-attachment-input') as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
}

beforeEach(() => {
  localStorage.clear();
  saveAIProfile({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-test' });
  installDesktop();
  (window as any).HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/api/ai/stream')) {
      return { ok: false, status: 500, json: async () => ({ error: 'test-stop' }) } as Response;
    }
    return { ok: true, json: async () => ({ success: true, skills: [] }) } as Response;
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete (window as any).traceDesktop;
});

it('isolates provider drafts and sends chat with the saved Kimi Code profile', async () => {
  saveAIProfile({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'deepseek-test', baseUrl: 'https://proxy.example.com/v1' });
  renderChat(null);
  fireEvent.click(screen.getByRole('button', { name: 'AI 设置' }));
  const provider = screen.getByLabelText('AI 服务商') as HTMLSelectElement;
  fireEvent.change(provider, { target: { value: 'moonshot' } });
  expect(screen.getByLabelText('API Key')).toHaveValue('');
  expect(screen.getByLabelText(/API 地址/)).toHaveValue('');
  fireEvent.change(provider, { target: { value: 'deepseek' } });
  expect(screen.getByLabelText('API Key')).toHaveValue('deepseek-test');
  fireEvent.change(provider, { target: { value: 'kimi-oauth' } });
  fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '关闭 AI 设置' })).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: 'AI 设置' }));
  expect(screen.getByLabelText('AI 服务商')).toHaveValue('kimi-oauth');
  fireEvent.click(screen.getByRole('button', { name: '关闭 AI 设置' }));
  fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '你好' } });
  fireEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => {
    const request = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === '/api/ai/stream');
    expect(request).toBeDefined();
    const body = new TextDecoder().decode(request?.[1]?.body as Uint8Array);
    expect(JSON.parse(body).profile).toMatchObject({
      provider: 'kimi-oauth', model: 'kimi-for-coding', apiKey: 'oauth-managed',
    });
    expect(body).not.toContain('proxy.example.com');
  });
});

describe('AIChat 对话附件', () => {
  it.each(['composer', 'explain-button'])('treats %s clarification as an explanation on the original stream, never a selected repair', async (mode) => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({type:'content',content:'已核实：BAM 已生成，索引格式不支持当前坐标。推荐保留 BAM 并创建 CSI。'});
        send({ type: 'ask', id: 'q-repair', question: 'Choose a repair method', options: ['CSI', 'Realign'],optionDetails:[{label:'CSI',description:'保留已有 BAM，只重建索引。'}] });
      } }));
      if (url === '/api/ai/question') {
        const payload = JSON.parse(String(init?.body));
        expect(payload.id).toBe('q-repair');
        expect(payload.answer).toMatchObject({ selected: [], intent: 'clarification' });
        expect(payload.answer.custom).toMatch(/方案/);
        send({ type: 'ask_resolved', id: 'q-repair', reason: 'answered', answered: true, answer: payload.answer });
        return Response.json({ success: true, reason: 'answered' });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    function Controlled() {
      const [messages, setMessages] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
        messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Controlled />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '修复并继续原任务' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByTestId('ai-question-dialog');
    expect(screen.getAllByText(/已核实：BAM 已生成/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/保留已有 BAM，只重建索引/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'CSI' }));
    if (mode === 'composer') {
      fireEvent.click(screen.getByRole('button', { name: '稍后回答' }));
      fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '有哪些修复方案？' } });
      fireEvent.click(screen.getByRole('button', { name: '发送' }));
    } else fireEvent.click(screen.getByRole('button', { name: '先解释方案' }));
    await waitFor(() => expect(screen.queryByTestId('ai-question-dialog')).toBeNull());
    expect(screen.getAllByText(/保留已有 BAM，只重建索引/).length).toBeGreaterThan(0);
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/question')).toHaveLength(1);
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    expect(fetch.mock.calls.some(call => String(call[0]) === '/api/ai/abort')).toBe(false);
    await act(async () => { send({ type: 'done', content: '方案解释完成；尚未选择或执行修复。' }); stream.close(); });
    expect(await screen.findByText('方案解释完成；尚未选择或执行修复。')).toBeVisible();
  });

  it('renders the full conversation beyond 500 records and expands long details in the chat pane', async () => {
    const messages = Array.from({ length: 602 }, (_, index) => ({
      role: 'user' as const, content: 'history-row-' + index,
    }));
    const all: any[] = [...messages,
      { role: 'system', content: '[命令输出]\n' + 'x'.repeat(1000) + 'OUTPUT_END' },
      { role: 'assistant', content: '结果尚未核验。', thoughtSteps: [{ step: 1, content: 'x'.repeat(1000) + 'DETAIL_END' }] },
    ];
    render(<LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only"
      messages={all} onMessagesChange={vi.fn()} onSkillsChange={() => {}} /></LocaleProvider>);
    expect(screen.getByText('history-row-0')).toBeVisible();
    expect(screen.getByText('history-row-300')).toBeVisible();
    expect(screen.getByText('history-row-601')).toBeVisible();
    expect(screen.queryByText(/可在对话存档中完整查看/)).toBeNull();
    expect(screen.queryByText(/OUTPUT_END/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '展开执行记录' }));
    expect(screen.getByText(/OUTPUT_END/)).toBeVisible();
    await waitFor(() => expect(screen.getByText(/DETAIL_END/)).toBeVisible());
  });

  it('keeps the reading position through a background job refresh and follows only after returning to the bottom', async () => {
    const initial: Array<{ role: 'user' | 'assistant'; content: string }> = Array.from({ length: 8 }, (_, index) => ({ role: 'user' as const, content: 'old message ' + index }));
    let refreshed = [...initial, { role: 'assistant' as const, content: '后台作业结果' }];
    let resumed: (payload: { conversationId: string; jobId: string }) => Promise<void>;
    const socket = {
      on: vi.fn((event, callback) => { if (event === 'ai:resumed') resumed = callback; }),
      off: vi.fn(),
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => Response.json(
      String(input) === '/api/conversations/scroll-test'
        ? { success: true, conversation: { messages: refreshed } }
        : { success: true, running: false, skills: [] },
    )));
    function Controlled() {
      const [history, setHistory] = useState<Array<{ role: 'user' | 'assistant'; content: string }>>(initial);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={socket as any} sessionId="qa-only"
        activeConversationId="scroll-test" conversationContextId="scroll-context"
        messages={history} onMessagesChange={setHistory} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    const { container } = render(<Controlled />);
    const pane = container.querySelector<HTMLElement>('[data-chat-messages]')!;
    let height = 1000;
    Object.defineProperties(pane, { clientHeight: { value: 200 }, scrollHeight: { get: () => height } });
    pane.scrollTop = 770;
    fireEvent.scroll(pane);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeVisible();

    height = 1250;
    await act(async () => { await resumed({ conversationId: 'scroll-test', jobId: 'test-job' }); });
    expect(screen.getByText('后台作业结果')).toBeInTheDocument();
    expect(pane.scrollTop).toBe(770);

    fireEvent.click(screen.getByRole('button', { name: '回到底部' }));
    expect(pane.scrollTop).toBe(1250);
    expect(screen.queryByRole('button', { name: '回到底部' })).toBeNull();
    refreshed = [...refreshed, { role: 'assistant', content: '第二条作业结果' }];
    height = 1500;
    await act(async () => { await resumed({ conversationId: 'scroll-test', jobId: 'test-job-2' }); });
    expect(pane.scrollTop).toBe(1500);
  });

  it('keeps one card per RUN on repeated breakpoint resumes without hiding the user instructions', () => {
    const marker = (runId: string, slash = '') => formatWorkflowExecutionContext({
      workflowId: 'wf', runId, runDir: '/home/qa/trace_lab_flows/wf/03_workspace/runs/' + runId + slash,
    });
    const messages = [
      { role: 'user' as const, content: marker('r1') + '\n开始流程。' },
      { role: 'assistant' as const, content: '作业已提交，等待输出验收。' },
      { role: 'user' as const, content: marker('r1', '/') + '\n从步骤 2 继续。' },
      { role: 'user' as const, content: marker('r2') + '\n单独启动另一个 RUN。' },
    ];
    render(<LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only"
      messages={messages} onMessagesChange={vi.fn()} onSkillsChange={() => {}} /></LocaleProvider>);
    expect(screen.getAllByTestId('workflow-run-card').map(card => card.textContent)).toEqual(['r1', 'r2']);
    expect(screen.getByText('开始流程。')).toBeVisible();
    expect(screen.getByText('从步骤 2 继续。')).toBeVisible();
    expect(screen.queryByText(/TRACE_WORKFLOW_RUN/)).toBeNull();
  });

  it('collects decisions in chat, retains them after deferral and a failed delivery, and resumes the original stream', async () => {
    const questions = [
      { id: 'layout', header: '展示方式', question: '如何展示结果？', options: [
        { label: '汇总表', description: '便于比较各组', recommended: true }, { label: '逐项展示' },
      ] },
      { id: 'files', header: '导出格式', question: '需要哪些格式？', multiSelect: true, options: [{ label: 'PDF' }, { label: 'CSV' }] },
      { id: 'title', header: '标题', question: '报告叫什么？', options: [{ label: '分析报告' }] },
    ];
    const prompt = formatQuestionFields(questions);
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const emit = (event: object) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const replies: any[] = [];
    const request = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url) === '/api/ai/stream') return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        emit({ type: 'ask', id: 'report', question: prompt, questions, options: [] });
      } }));
      if (String(url) === '/api/ai/question') {
        const payload = JSON.parse(String(init?.body));
        replies.push(payload);
        if (replies.length === 1) return Response.json({ success: false }, { status: 503 });
        emit({ type: 'ask_resolved', id: 'report', reason: 'answered', answer: payload.answer });
        return Response.json({ success: true, reason: 'answered' });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', request);
    function Chat() {
      const [history, setHistory] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="report-test" activeConversationId="report-test"
        messages={history} onMessagesChange={setHistory} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Chat />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '生成报告' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    const panel = await screen.findByRole('form', { name: '当前任务待确认的问题' });
    const choose = within(panel);
    const submit = choose.getByRole('button', { name: '提交回答' });
    expect(submit).toBeDisabled();
    const recommended = choose.getByRole('radio', { name: /汇总表.*推荐.*便于比较各组/ });
    expect(recommended).not.toBeChecked();
    fireEvent.click(recommended);
    fireEvent.click(choose.getByRole('checkbox', { name: 'PDF' }));
    fireEvent.click(choose.getByRole('checkbox', { name: 'CSV' }));
    fireEvent.click(within(choose.getByRole('group', { name: /标题/ })).getByRole('radio', { name: '其他答案' }));
    expect(submit).toBeDisabled();
    fireEvent.change(choose.getByRole('textbox', { name: '报告叫什么？' }), { target: { value: '周报' } });
    fireEvent.click(choose.getByRole('button', { name: '稍后回答' }));
    expect(screen.queryByRole('form', { name: '当前任务待确认的问题' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '回答问题' }));
    expect(screen.getByRole('textbox', { name: '报告叫什么？' })).toHaveValue('周报');
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('checkbox', { name: 'PDF' })).toBeChecked();
    expect(screen.getByRole('textbox', { name: '报告叫什么？' })).toHaveValue('周报');
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(screen.queryByRole('form', { name: '当前任务待确认的问题' })).toBeNull());
    expect(replies).toEqual(Array(2).fill({ id: 'report', answer: { selected: [], answers: [
      { id: 'layout', selected: ['汇总表'] }, { id: 'files', selected: ['PDF', 'CSV'] }, { id: 'title', selected: [], custom: '周报' },
    ] } }));
    await act(async () => { emit({ type: 'done', content: '已按所选方式整理周报。' }); stream.close(); });
    expect(await screen.findByText('已按所选方式整理周报。')).toBeVisible();
    expect(request.mock.calls.filter(([url]) => String(url) === '/api/ai/stream')).toHaveLength(1);
  });

  it('keeps a live ask dialog visible through message updates, preserves drafts after deferral, and answers the original stream', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'tool_call', name: 'ask_user_question' });
        send({ type: 'ask', id: 'q-live', question: '确认要处理哪些样本？', options: ['样本 A', '样本 B'], multiSelect: true });
      } }));
      if (url === '/api/ai/question') {
        expect(JSON.parse(String(init?.body))).toEqual({ id: 'q-live', answer: { selected: ['样本 A', '样本 B'], custom: '保留对照' } });
        send({ type: 'ask_resolved', id: 'q-live', reason: 'answered', answered: true });
        return Response.json({ success: true, reason: 'answered' });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    function Controlled() {
      const [messages, setMessages] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
        messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Controlled />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '继续处理样本' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    const dialog = await screen.findByRole('dialog', { name: 'Agent 需要你回答' });
    expect(dialog).toBeVisible();
    await act(async () => send({ type: 'tool_result', name: 'run_command', result: 'QA ONLY' }));
    expect(dialog).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '样本 A' })); fireEvent.click(screen.getByRole('button', { name: '样本 B' }));
    fireEvent.change(screen.getByLabelText('你的回答 / 补充说明'), { target: { value: '保留对照' } });
    fireEvent.click(screen.getByRole('button', { name: '稍后回答' }));
    expect(screen.queryByTestId('ai-question-dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '回答问题' }));
    expect(screen.getByLabelText('你的回答 / 补充说明')).toHaveValue('保留对照');
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(screen.queryByTestId('ai-question-dialog')).toBeNull());
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    expect(fetch.mock.calls.some(call => String(call[0]) === '/api/ai/abort')).toBe(false);
    await act(async () => { send({ type: 'done', content: '仅模拟问答完成，未操作集群。' }); stream.close(); });
    expect(await screen.findByText('仅模拟问答完成，未操作集群。')).toBeVisible();
  });

  it('keeps a failed composer answer in the deferred dialog without starting another task', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({
          type: 'ask', id: 'q-composer', question: '请填写 FASTQ 文件路径。', options: [],
        }) + '\n\n'));
      } }));
      if (url === '/api/ai/question') throw new Error('Simulated offline delivery');
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    function Controlled() {
      const [messages, setMessages] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
        messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Controlled />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '分析数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByTestId('ai-question-dialog');
    fireEvent.click(screen.getByRole('button', { name: '稍后回答' }));
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '/data/retained_R1.fastq.gz' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/question')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: '回答问题' }));
    expect(screen.getByLabelText('你的回答 / 补充说明')).toHaveValue('/data/retained_R1.fastq.gz');
    expect(await screen.findByRole('alert')).toHaveTextContent('尚未核验');
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    await act(async () => stream.close());
  });

  it('keeps the deferred composer enabled while delivering an answer and shows its failure without reopening', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>, reject!: (error: Error) => void;
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({
          type: 'ask', id: 'q-busy-composer', question: '请填写 FASTQ 文件路径。', options: [],
        }) + '\n\n'));
      } }));
      if (url === '/api/ai/question') return new Promise<Response>((_resolve, fail) => { reject = fail; });
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    function Controlled() {
      const [messages, setMessages] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
        messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Controlled />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '分析数据' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByTestId('ai-question-dialog');
    fireEvent.click(screen.getByRole('button', { name: '稍后回答' }));
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '/data/retained_R1.fastq.gz' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    // 答案送达期间输入框保持可用（送达有 10s 超时兜底），仅问答卡/对话框显示 loading
    await waitFor(() => expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/question')).toHaveLength(1));
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '补充说明' } });
    expect(screen.getByPlaceholderText('输入任务描述...')).toBeEnabled();
    expect(screen.getByRole('button', { name: '发送' })).toBeEnabled();
    await act(async () => reject(new Error('Simulated offline delivery')));
    expect(screen.queryByTestId('ai-question-dialog')).toBeNull();
    expect(await screen.findByRole('alert')).toHaveTextContent('尚未核验');
    expect(screen.getByPlaceholderText('输入任务描述...')).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '回答问题' }));
    expect(screen.getByLabelText('你的回答 / 补充说明')).toHaveValue('/data/retained_R1.fastq.gz');
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    await act(async () => stream.close());
  });

  it('restores an unanswered question on reattach and only clears it on a real conversation switch', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/active')) return Response.json({ success: true, running: url.includes('conversationId=old'), requestId: 'q-old' });
      if (url.includes('/api/ai/stream/attach')) return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ type: 'ask', id: 'q-old', question: '旧任务缺少哪个参数？', options: [] }) + '\n\n'));
      } }));
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));
    const chat = (id: string, messages: any[]) => <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only"
      activeConversationId={id} messages={messages} onMessagesChange={vi.fn()} onSkillsChange={() => {}} /></LocaleProvider>;
    const view = render(chat('old', []));
    await screen.findByTestId('ai-question-dialog');
    view.rerender(chat('old', [{ role: 'assistant', content: '后台新增记录' }]));
    expect(screen.getByTestId('ai-question-dialog')).toHaveTextContent('旧任务缺少哪个参数？');
    view.rerender(chat('new', []));
    await waitFor(() => expect(screen.queryByTestId('ai-question-dialog')).toBeNull());
  });

  it('discards a delayed completion reload after switching conversations', async () => {
    let resolve!: (value: Response) => void;
    let requested = false;
    const onMessagesChange = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/active')) return Response.json({ success: true, running: url.includes('conversationId=old'), requestId: 'old-request' });
      if (url.includes('/api/ai/stream/attach')) return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({ type: 'done', content: 'old result' }) + '\n\n'));
        controller.close();
      } }));
      if (url.includes('/api/conversations/old')) { requested = true; return new Promise<Response>(r => { resolve = r; }); }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));
    const chat = (id: string) => <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only"
      activeConversationId={id} messages={[]} onMessagesChange={onMessagesChange} onSkillsChange={() => {}} /></LocaleProvider>;
    const view = render(chat('old'));
    await waitFor(() => expect(requested).toBe(true));
    view.rerender(chat('new'));
    await act(async () => resolve(Response.json({ success: true, conversation: { messages: [{ role: 'assistant', content: 'late-old' }] } })));
    expect(onMessagesChange).not.toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ content: 'late-old' })]));
  });
  it('restores command approval after attaching to a running conversation and renders without crashing', async () => {
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/active')) return Response.json({ success: true, running: true, requestId: 'qa-only' });
      if (url.includes('/api/ai/stream/attach')) return new Response(new ReadableStream({
        start(controller) { controller.enqueue(new TextEncoder().encode('data: ' + JSON.stringify({
          type: 'confirm', id: 'qa-only', command: 'bkill 123456', risk: 'destructive', expiresAt: Date.now() + 60000,
        }) + '\n\n')); },
      }));
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));
    render(<LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only"
      activeConversationId="qa-only" messages={[]} onMessagesChange={vi.fn()} onSkillsChange={() => {}} /></LocaleProvider>);
    const dialog = await screen.findByTestId('command-approval');
    expect(dialog.textContent).toContain('bkill 123456');
    expect(screen.getByRole('button', { name: '允许本次' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '信任常规命令' })).toBeNull();
  });
  it('collapses existing DSH technical logs but keeps the answer and error visible', () => {
    const messages = [
      { role: 'user' as const, content: '继续' },
      { role: 'system' as const, content: '[🔧 cluster_fs] {"action":"push","path":"/data/step-03.sh"}' },
      { role: 'system' as const, content: '[📋 cluster_fs] copied' },
      { role: 'assistant' as const, content: '作业已提交，产物尚未核验。' },
      { role: 'system' as const, content: '[❌ Error] 通信中断；请核对现有作业。' },
    ];
    const result = buildConversationTimeline(messages, 0);
    expect(result.map(item => item.type)).toEqual(['message', 'execution', 'message', 'message']);
    expect(result[1]).toMatchObject({ items: [{ absoluteIndex: 1 }, { absoluteIndex: 2 }] });
    expect(messages[1].content).toContain('cluster_fs');
  });
  it('本地模式：选中的文件复制进工作区 attachments/，出现可移除的 chip', async () => {
    saveAgentWorkspace('E:\\work');
    renderChat('local-workbench');

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    attachFiles([makeFile('data.csv', 'E:\\downloads\\data.csv')]);

    const desktop = (window as any).traceDesktop;
    await waitFor(() => expect(desktop.localFiles.copy).toHaveBeenCalled());
    expect(desktop.localFiles.mkdir).toHaveBeenCalledWith('E:\\work\\attachments');
    expect(desktop.localFiles.copy.mock.calls[0][1]).toBe('E:\\work\\attachments');

    const chips = await screen.findByTestId('chat-attachments');
    expect(chips.textContent).toContain('data.csv');

    // 移除 chip
    fireEvent.click(screen.getByRole('button', { name: '移除附件: data.csv' }));
    expect(screen.queryByTestId('chat-attachments')).toBeNull();
  });

  it('本地模式：发送时把附件工作区相对路径追加进消息并清空 chips', async () => {
    saveAgentWorkspace('E:\\work');
    const onMessagesChange = vi.fn();
    renderChat('local-workbench', onMessagesChange);

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    attachFiles([makeFile('data.csv', 'E:\\downloads\\data.csv')]);
    await screen.findByTestId('chat-attachments');

    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '分析这个文件' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      const sent = onMessagesChange.mock.calls
        .map(call => call[0])
        .flat()
        .filter((m: any) => m?.role === 'user');
      expect(sent.some((m: any) => m.content.includes('分析这个文件') && m.content.includes('附件:\n- attachments/data.csv'))).toBe(true);
    });
    expect(screen.queryByTestId('chat-attachments')).toBeNull();
  });

  it('本地模式：未设置工作区时给出引导提示，不添加附件', async () => {
    clearAgentWorkspace();
    renderChat('local-workbench');

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));

    expect(await screen.findByTestId('chat-attachment-error')).toHaveTextContent('请先选择工作文件夹，再添加附件');
    expect(screen.queryByTestId('chat-attachments')).toBeNull();
  });

  it('浏览器模式（无桌面桥接）提示不可用', async () => {
    delete (window as any).traceDesktop;
    saveAgentWorkspace('E:\\work');
    renderChat('local-workbench');

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));

    expect(await screen.findByTestId('chat-attachment-error')).toHaveTextContent('附件功能需要桌面端支持');
  });

  it('集群模式：经传输队列上传到 ~/trace_lab_uploads/ 并随消息发出远程路径', async () => {
    const onMessagesChange = vi.fn();
    renderChat('sess-1', onMessagesChange);

    fireEvent.click(screen.getByRole('button', { name: '添加附件' }));
    attachFiles([makeFile('reads.fastq', 'E:\\data\\reads.fastq')]);

    await waitFor(() => expect(enqueueTransfer).toHaveBeenCalled());
    expect(mkdirRemote).toHaveBeenCalledWith('sess-1', 'trace_lab_uploads');
    expect(enqueueTransfer).toHaveBeenCalledWith('sess-1', expect.objectContaining({
      direction: 'upload',
      localPath: 'E:\\data\\reads.fastq',
      remotePath: 'trace_lab_uploads/reads.fastq',
    }));

    const chips = await screen.findByTestId('chat-attachments');
    expect(chips.textContent).toContain('reads.fastq');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      const sent = onMessagesChange.mock.calls.map(call => call[0]).flat().filter((m: any) => m?.role === 'user');
      expect(sent.some((m: any) => m.content.includes('附件:\n- ~/trace_lab_uploads/reads.fastq'))).toBe(true);
    });
  });
});

describe('AIChat 上下文压缩提示', () => {
  function renderControlledChat() {
    function Controlled() {
      const [messages, setMessages] = useState<any[]>([]);
      return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
        messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
    }
    render(<Controlled />);
  }

  it('收到 compacted 事件时插入一条轻量系统提示', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'compacted', count: 7, summaryChars: 860, requestId: 'req-compact' });
        send({ type: 'done', content: '好的，继续。', requestId: 'req-compact' });
        stream.close();
      } }));
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));
    renderControlledChat();

    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '继续分析' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    const notice = await screen.findByText(/早期 7 条消息已压缩为摘要/);
    expect(notice).toBeVisible();
    expect(await screen.findByText('好的，继续。')).toBeVisible();
  });

  it('compacted 事件按英文界面渲染英文提示，count 非法时不插入', async () => {
    localStorage.setItem('trace_lab_language', 'en-US');
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'compacted', count: 'not-a-number', summaryChars: 0, requestId: 'req-noop' });
        send({ type: 'compacted', count: 12, summaryChars: 1500, requestId: 'req-compact-en' });
        send({ type: 'done', content: 'Done.', requestId: 'req-compact-en' });
        stream.close();
      } }));
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));
    renderControlledChat();

    fireEvent.change(await screen.findByPlaceholderText('Describe a task…'), { target: { value: 'continue' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Send' }));

    expect(await screen.findByText(/12 earlier messages were compressed into a summary/)).toBeVisible();
    expect(screen.queryByText(/not-a-number/)).toBeNull();
  });
});

describe('AIChat 计划审批 / 插话 / 任务清单', () => {
  const planEvent = {
    goal: '质控并比对',
    steps: [
      { id: '1', title: '运行 FastQC', verification: '生成 fastqc.html', status: 'pending' },
      { id: '2', title: '提交 bwa 作业', verification: '返回 Job ID', status: 'pending' },
    ],
    createdAt: 1, updatedAt: 1, status: 'active',
  };

  function Controlled() {
    const [messages, setMessages] = useState<any[]>([]);
    return <LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={null} sessionId="qa-only" activeConversationId="qa-only"
      messages={messages} onMessagesChange={setMessages} onSkillsChange={() => {}} /></LocaleProvider>;
  }

  it('renders the plan review card on plan_review and approves it; task list panel follows the plan', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'status', phase: 'preparing', message: '准备中', requestId: 'req-plan' });
        send({ type: 'plan', plan: planEvent });
        send({ type: 'plan_review', id: 'pr-1', goal: planEvent.goal, steps: planEvent.steps, expiresAt: Date.now() + 600_000, requestId: 'req-plan' });
      } }));
      if (url === '/api/ai/plan-review') {
        const payload = JSON.parse(String(init?.body));
        expect(payload).toEqual({ id: 'pr-1', action: 'approve' });
        send({ type: 'plan_review_resolved', id: 'pr-1', reason: 'approved', action: 'approve', requestId: 'req-plan' });
        return Response.json({ success: true, reason: 'approved' });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    render(<Controlled />);

    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '跑质控和比对' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    // 审批卡出现，步骤逐条可见；任务清单条同步出现
    const card = await screen.findByTestId('plan-review-card');
    expect(card).toHaveTextContent('目标：质控并比对');
    expect(screen.getByLabelText('步骤 2 标题')).toHaveProperty('value', '提交 bwa 作业');
    const panel = screen.getByTestId('agent-plan-panel');
    expect(panel.textContent).toContain('步骤 0/2');

    fireEvent.click(screen.getByRole('button', { name: '批准计划' }));
    await waitFor(() => expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/plan-review')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByTestId('plan-review-card')).toBeNull());
    // 没有新开任务，也没有中止原任务
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    expect(fetch.mock.calls.some(call => String(call[0]) === '/api/ai/abort')).toBe(false);
    // 批准后续跑：计划推进后任务清单更新，done 收尾后面板随完成计划隐藏
    await act(async () => {
      send({ type: 'plan_update', plan: { ...planEvent, steps: [{ ...planEvent.steps[0], status: 'done', summary: 'ok' }, planEvent.steps[1]] }, stepId: '1' });
    });
    expect(screen.getByTestId('agent-plan-panel').textContent).toContain('步骤 1/2');
    await act(async () => {
      send({ type: 'plan_update', plan: { ...planEvent, steps: [{ ...planEvent.steps[0], status: 'done', summary: 'ok' }, { ...planEvent.steps[1], status: 'done', summary: 'ok' }] }, stepId: '2' });
      send({ type: 'done', content: '全部完成。', requestId: 'req-plan' });
      stream.close();
    });
    expect(await screen.findByText('全部完成。')).toBeVisible();
    await waitFor(() => expect(screen.queryByTestId('agent-plan-panel')).toBeNull());
  });

  it('cancels a reviewed plan and shows the cancelled marker before the turn ends', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'status', phase: 'preparing', message: '准备中', requestId: 'req-cancel' });
        send({ type: 'plan', plan: planEvent });
        send({ type: 'plan_review', id: 'pr-2', goal: planEvent.goal, steps: planEvent.steps, expiresAt: Date.now() + 600_000, requestId: 'req-cancel' });
      } }));
      if (url === '/api/ai/plan-review') {
        const payload = JSON.parse(String(init?.body));
        expect(payload).toEqual({ id: 'pr-2', action: 'cancel' });
        send({ type: 'plan', plan: { ...planEvent, status: 'cancelled' } });
        send({ type: 'plan_review_resolved', id: 'pr-2', reason: 'cancelled', action: 'cancel', requestId: 'req-cancel' });
        send({ type: 'done', content: '计划已被用户取消，本轮已结束，未执行计划中的任何操作。', requestId: 'req-cancel' });
        stream.close();
        return Response.json({ success: true, reason: 'cancelled' });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    render(<Controlled />);

    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '跑质控和比对' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByTestId('plan-review-card');
    fireEvent.click(screen.getByRole('button', { name: '取消计划' }));
    await waitFor(() => expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/plan-review')).toHaveLength(1));
    expect(await screen.findByText(/计划已被用户取消/)).toBeVisible();
    // 取消的计划随 done 清理，任务清单不再悬挂
    await waitFor(() => expect(screen.queryByTestId('agent-plan-panel')).toBeNull());
  });

  const sendText = (value: string) => {
    fireEvent.change(screen.getByLabelText('任务消息'), { target: { value } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
  };
  const streamLine = (event: object) => 'data: ' + JSON.stringify(event) + '\n\n';

  it('uses one turn ID for retry and early Stop and never sends Ctrl+C to the terminal', async () => {
    const turnIds: string[] = [];
    let stopBody;
    const socket = { on: vi.fn(), off: vi.fn(), emit: vi.fn() };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/ai/stream') {
        turnIds.push(new Headers(init?.headers).get('X-TRACE-Turn-Id') || '');
        if (turnIds.length === 1) throw new TypeError('connection reset');
        return new Response(new ReadableStream());
      }
      if (String(input) === '/api/ai/abort') stopBody = JSON.parse(String(init?.body));
      return Response.json({ success: true, skills: [], workflows: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<LocaleProvider><AIChat isOpen executeCommand={vi.fn()} socket={socket as any} sessionId="qa-only"
      activeConversationId="qa-only" messages={[]} onMessagesChange={vi.fn()} onSkillsChange={() => {}} /></LocaleProvider>);
    sendText('生成图表');
    await waitFor(() => expect(turnIds).toHaveLength(2), { timeout: 2000 });
    expect(turnIds[0]).toMatch(/^[a-f0-9-]{36}$/);
    expect(turnIds[1]).toBe(turnIds[0]);
    sendText('保留此草稿');
    expect(await screen.findByText(/正在连接任务/)).toBeVisible();
    expect(screen.getByLabelText('任务消息')).toHaveValue('保留此草稿');
    expect(stopBody).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(stopBody).toEqual({ turnId: turnIds[0] }));
    expect(socket.emit).not.toHaveBeenCalledWith('data', '\x03');
    expect(turnIds).toHaveLength(2);
  });

  it.each([409, 429, 503, 'offline'])('retains the draft and stream if steering fails (%s)', async status => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input) === '/api/ai/stream') return new Response(new ReadableStream({ start(stream) {
        controller = stream;
        stream.enqueue(new TextEncoder().encode(streamLine({ type: 'status', message: '正在处理数据', requestId: 'run-1' })));
      } }));
      if (String(input) === '/api/ai/steer') {
        if (status === 'offline') throw new TypeError('offline');
        return Response.json({ error: '插话暂时无法处理' }, { status });
      }
      return Response.json({ success: true, skills: [], workflows: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<Controlled />);
    sendText('开始处理');
    await screen.findAllByText(/正在处理数据/);
    sendText('补充工作目录');
    expect(await screen.findByText(status === 'offline' ? /暂时无法确认插话/ : /插话暂时无法处理/)).toBeVisible();
    expect(screen.getByLabelText('任务消息')).toHaveValue('补充工作目录');
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/ai/stream')).toHaveLength(1);
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/ai/abort')).toBe(false);
    await act(async () => {
      controller.enqueue(new TextEncoder().encode(streamLine({ type: 'done', content: '原任务已完成' })));
      controller.close();
    });
    expect(await screen.findByText('原任务已完成')).toBeVisible();
  });

  it('recovers only the interrupted run and ignores a late initial activity probe', async () => {
    let resolveProbe!: (response: Response) => void;
    let connections = 0;
    const initial = streamLine({ type: 'status', requestId: 'current-run' })
      + streamLine({ type: 'content', content: '未完成的回复' });
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/ai/active?')) return new Promise<Response>(resolve => { resolveProbe = resolve; });
      if (url === '/api/ai/stream') return new Response(initial);
      if (url.startsWith('/api/ai/stream/attach?')) {
        if (++connections === 1) return new Response(null, { status: 503 });
        return new Response(initial + streamLine({ type: 'done', content: '已恢复完整回复', authoritative: true }));
      }
      return Response.json({ success: true, skills: [], workflows: [] });
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<Controlled />);
    sendText('查询进度');
    const button = await screen.findByRole('button', { name: '重新连接' });
    await act(async () => resolveProbe(Response.json({ success: true, running: true, requestId: 'earlier-run' })));
    fireEvent.click(button);
    expect(await screen.findByText('已恢复完整回复')).toBeVisible();
    expect(screen.queryByText('未完成的回复')).toBeNull();
    const requests = fetchMock.mock.calls.map(([url]) => String(url));
    expect(requests.filter(url => url === '/api/ai/stream')).toHaveLength(1);
    expect(requests.filter(url => url.startsWith('/api/ai/stream/attach?')))
      .toEqual(Array(2).fill('/api/ai/stream/attach?requestId=current-run'));
    expect(requests).not.toContain('/api/ai/abort');
  });

  it('shows the cluster reconnection error and ends the loading state for a rejected turn', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => String(input) === '/api/ai/stream'
      ? Response.json({ code: 'cluster_session_expired', error: '计算资源已断开，请重新连接集群。' }, { status: 409 })
      : Response.json({ success: true, skills: [], workflows: [] }));
    vi.stubGlobal('fetch', fetchMock);
    render(<Controlled />);
    sendText('使用集群查询进度');
    expect(await screen.findByText('计算资源已断开，请重新连接集群。')).toBeVisible();
    expect(screen.queryByRole('button', { name: '停止' })).toBeNull();
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/ai/stream')).toHaveLength(1);
  });

  it('steers the running agent instead of tearing down the stream, and clears the hint on steer_applied', async () => {
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const send = (event: any) => stream.enqueue(new TextEncoder().encode('data: ' + JSON.stringify(event) + '\n\n'));
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/ai/stream')) return new Response(new ReadableStream({ start(controller) {
        stream = controller;
        send({ type: 'status', phase: 'preparing', message: '准备中', requestId: 'req-steer' });
        send({ type: 'tool_call', name: 'run_command', args: { command: 'fastqc a.fq' } });
      } }));
      if (url === '/api/ai/steer') {
        const payload = JSON.parse(String(init?.body));
        expect(payload).toEqual({ requestId: 'req-steer', text: '先别提交，改成只看日志' });
        return Response.json({ success: true, delivered: 'queued', position: 1 });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetch);
    render(<Controlled />);

    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '分析 a.fq' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    // 等首个工具事件处理完（requestId 已就位、运行进行中）；命令明细在折叠的执行记录里，不断言它
    await waitFor(() => expect(screen.getAllByText(/AI 正在执行计算资源命令/).length).toBeGreaterThan(0));

    // 运行中直接再发一条 → 走 steer，不中止、不新开流
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '先别提交，改成只看日志' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/steer')).toHaveLength(1));
    expect(await screen.findByText('已插话，AI 将在当前步骤后响应。')).toBeVisible();
    expect(fetch.mock.calls.filter(call => String(call[0]) === '/api/ai/stream')).toHaveLength(1);
    expect(fetch.mock.calls.some(call => String(call[0]) === '/api/ai/abort')).toBe(false);
    // 插话作为用户消息留在对话里
    expect(screen.getByText('先别提交，改成只看日志')).toBeVisible();

    await act(async () => send({ type: 'steer_applied', texts: ['先别提交，改成只看日志'], requestId: 'req-steer' }));
    expect(await screen.findByText(/插话已注入/)).toBeVisible();
    await act(async () => { send({ type: 'done', content: '已改为只读检查。', requestId: 'req-steer' }); stream.close(); });
    expect(await screen.findByText('已改为只读检查。')).toBeVisible();
    await waitFor(() => expect(screen.queryByText(/插话已注入/)).toBeNull());
  });
});

describe('AIChat 切换对话后台保活与切回自动续流/同步', () => {
  it('切走（卸载）时不调用 /api/ai/abort，切回仍在运行的对话时自动 attach 续流并展示结果', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/ai/stream') {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: 'status', phase: 'working', message: '后台执行中…', requestId: 'req-bg-1' })}\n\n`));
          },
        }));
      }
      if (url.startsWith('/api/ai/active?')) {
        return Response.json({ success: true, running: true, requestId: 'req-bg-1' });
      }
      if (url.startsWith('/api/ai/stream/attach?')) {
        return new Response(new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: 'content', content: '切回后接续输出的完整答复' })}\n\n`));
            controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ type: 'done', content: '切回后接续输出的完整答复', authoritative: true, requestId: 'req-bg-1' })}\n\n`));
            controller.close();
          },
        }));
      }
      if (url === '/api/conversations/conv-bg-1') {
        return Response.json({
          success: true,
          conversation: {
            id: 'conv-bg-1',
            messages: [
              { role: 'user', content: '后台跑 RNA-seq 分析' },
              { role: 'assistant', content: '切回后接续输出的完整答复' },
            ],
          },
        });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    function Wrapper({ initial }: { initial: any[] }) {
      const [msgs, setMsgs] = useState<any[]>(initial);
      return (
        <LocaleProvider>
          <AIChat
            isOpen
            executeCommand={vi.fn()}
            socket={null}
            sessionId="local-workbench"
            activeConversationId="conv-bg-1"
            conversationContextId="ctx-bg-1"
            messages={msgs}
            onMessagesChange={setMsgs}
            onSkillsChange={() => {}}
          />
        </LocaleProvider>
      );
    }

    // 1. 发送消息后立刻卸载（模拟切换到其他对话）
    const first = render(<Wrapper initial={[]} />);
    fireEvent.change(screen.getByPlaceholderText('输入任务描述...'), { target: { value: '后台跑 RNA-seq 分析' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]) === '/api/ai/stream')).toBe(true));
    first.unmount();

    // 切换离开不得中止服务端运行
    expect(fetchMock.mock.calls.some(call => String(call[0]) === '/api/ai/abort')).toBe(false);

    // 2. 切回该对话：自动探测 /api/ai/active 并 attach 续流
    render(<Wrapper initial={[{ role: 'user', content: '后台跑 RNA-seq 分析' }]} />);
    await waitFor(() => expect(fetchMock.mock.calls.some(call => String(call[0]).startsWith('/api/ai/stream/attach?'))).toBe(true));
    expect(await screen.findByText('切回后接续输出的完整答复')).toBeVisible();
  });

  it('切回在后台已经完成的对话时，自动从服务端补拉已完成答复而不停留在旧消息', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/ai/active?')) {
        return Response.json({
          success: true,
          running: false,
          completedRecently: true,
          terminal: 'done',
          terminalContent: '后台已完成的最终结论',
        });
      }
      if (url === '/api/conversations/conv-done-1') {
        return Response.json({
          success: true,
          conversation: {
            id: 'conv-done-1',
            messages: [
              { role: 'user', content: '查 TP53 基因注释' },
              { role: 'assistant', content: '后台已完成的最终结论' },
            ],
          },
        });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    function ReturnedChat() {
      const [msgs, setMsgs] = useState<any[]>([{ role: 'user', content: '查 TP53 基因注释' }]);
      return (
        <LocaleProvider>
          <AIChat
            isOpen
            executeCommand={vi.fn()}
            socket={null}
            sessionId="local-workbench"
            activeConversationId="conv-done-1"
            conversationContextId="ctx-done-1"
            messages={msgs}
            onMessagesChange={setMsgs}
            onSkillsChange={() => {}}
          />
        </LocaleProvider>
      );
    }

    render(<ReturnedChat />);
    expect(await screen.findByText('后台已完成的最终结论')).toBeVisible();
  });

  it('streams multi-step reasoning visibly during thinking and preserves distinct thoughtSteps on completion', async () => {
    localStorage.setItem('trace_lab_ai_profile', JSON.stringify({
      provider: 'deepseek',
      model: 'deepseek-flash',
      apiKey: 'sk-test-native',
    }));

    const encoder = new TextEncoder();
    let emitChunk!: (evt: unknown) => void;
    let closeStream!: () => void;
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        emitChunk = (evt: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
        };
        closeStream = () => controller.close();
      },
    });

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/ai/stream') {
        return new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    }));

    let latestMessages: any[] = [];
    function StreamingHarness() {
      const [msgs, setMsgs] = useState<any[]>([]);
      latestMessages = msgs;
      return (
        <LocaleProvider>
          <AIChat
            isOpen
            executeCommand={vi.fn()}
            socket={null}
            sessionId="local-workbench"
            messages={msgs}
            onMessagesChange={setMsgs}
            onSkillsChange={() => {}}
          />
        </LocaleProvider>
      );
    }

    render(<StreamingHarness />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '核对作业状态' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => expect(emitChunk).toBeDefined());
    emitChunk({ type: 'reasoning', step: 1, content: '第一步：检查 bjobs 输出' });
    // Live thinking auto-expands before content arrives
    expect(await screen.findByText('第一步：检查 bjobs 输出')).toBeVisible();

    emitChunk({ type: 'tool_call', name: 'run_command', args: { command: 'bjobs -w' } });
    emitChunk({ type: 'reasoning', step: 2, content: '第二步：确认队列已切换' });
    expect(await screen.findByText('第二步：确认队列已切换')).toBeVisible();

    emitChunk({ type: 'content', content: '## 核查结果\n\n已确认完成。' });
    emitChunk({ type: 'done', content: '## 核查结果\n\n已确认完成。', authoritative: true });
    closeStream();

    await waitFor(() => {
      const assistant = latestMessages.find(m => m.role === 'assistant');
      expect(assistant?.content).toBe('## 核查结果\n\n已确认完成。');
      expect(assistant?.thoughtSteps).toEqual([
        { step: 1, content: '第一步：检查 bjobs 输出' },
        { step: 2, content: '第二步：确认队列已切换' },
      ]);
    });
  });

  it('keeps streaming uninterrupted while hidden (isOpen=false) across task switches and reports onRunningChange', async () => {
    localStorage.setItem('trace_lab_ai_profile', JSON.stringify({
      provider: 'deepseek',
      model: 'deepseek-flash',
      apiKey: 'sk-test-keepalive',
    }));

    const encoder = new TextEncoder();
    let emitChunk!: (evt: unknown) => void;
    let closeStream!: () => void;
    let aborted = false;
    const sseBody = new ReadableStream<Uint8Array>({
      start(controller) {
        emitChunk = (evt: unknown) => {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
        };
        closeStream = () => controller.close();
      },
    });

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === '/api/ai/stream') {
        init?.signal?.addEventListener('abort', () => { aborted = true; });
        return new Response(sseBody, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    const runningTransitions: boolean[] = [];
    let latestMessages: any[] = [];
    let setVisible!: (visible: boolean) => void;
    function KeepAliveHarness() {
      const [msgs, setMsgs] = useState<any[]>([]);
      const [open, setOpen] = useState(true);
      latestMessages = msgs;
      setVisible = setOpen;
      return (
        <LocaleProvider>
          <AIChat
            isOpen={open}
            executeCommand={vi.fn()}
            socket={null}
            sessionId="cluster-keepalive"
            activeConversationId="conv-keepalive"
            conversationContextId="ctx-keepalive"
            messages={msgs}
            onMessagesChange={setMsgs}
            onSkillsChange={() => {}}
            onRunningChange={running => runningTransitions.push(running)}
          />
        </LocaleProvider>
      );
    }

    render(<KeepAliveHarness />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '后台跑完质控分析' } });
    fireEvent.submit(input.closest('form')!);

    await waitFor(() => expect(runningTransitions).toContain(true));
    await waitFor(() => expect(emitChunk).toBeDefined());

    // 模拟切换到其他任务：原任务保活但隐藏（isOpen=false），绝不中止流
    setVisible(false);
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
    expect(aborted).toBe(false);

    // 在隐藏期间继续收到工具调用和最终答复
    emitChunk({ type: 'tool_call', name: 'run_command', args: { command: 'fastqc reads.fq.gz' } });
    emitChunk({ type: 'content', content: '后台保活期间已跑完全部质控。' });
    emitChunk({ type: 'done', content: '后台保活期间已跑完全部质控。', authoritative: true });
    closeStream();

    await waitFor(() => {
      expect(latestMessages.some(m => m.role === 'assistant' && m.content === '后台保活期间已跑完全部质控。')).toBe(true);
      expect(runningTransitions.at(-1)).toBe(false);
    });
    expect(aborted).toBe(false);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/ai/abort'))).toBe(false);

    // 切回任务后完整消息立即呈现
    setVisible(true);
    expect(await screen.findByText('后台保活期间已跑完全部质控。')).toBeVisible();
  });

  it('opens cluster file links directly inside the in-app FilePreview modal instead of external 127.0.0.1 browser tabs', async () => {
    const reportPath = '/public/home/tmhan26/trace/rnaseq_261214/results/ANALYSIS_REPORT.md';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/remote/stat')) {
        return Response.json({
          entry: {
            name: 'ANALYSIS_REPORT.md',
            path: reportPath,
            kind: 'file',
            size: 128,
            modifiedAt: Date.now(),
          },
        });
      }
      if (url.includes('/api/remote/preview')) {
        return Response.json({
          path: reportPath,
          content: '# RNA-seq 集群分析报告\n\n差异表达基因共 1,248 个。',
          encoding: 'utf8',
          bytesRead: 64,
          totalSize: 128,
          truncated: false,
        });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <LocaleProvider>
        <AIChat
          isOpen={true}
          executeCommand={vi.fn()}
          socket={null}
          sessionId="ssh-cluster-preview"
          activeConversationId="conv-file-link"
          conversationContextId="ctx-file-link"
          messages={[
            {
              role: 'assistant',
              content: `完整结果请查看 [ANALYSIS_REPORT.md](${reportPath})。`,
            },
          ]}
          onMessagesChange={() => {}}
          onSkillsChange={() => {}}
        />
      </LocaleProvider>,
    );

    const link = screen.getByRole('link', { name: 'ANALYSIS_REPORT.md' });
    expect(link).toHaveAttribute('data-link-kind', 'cluster-file');
    fireEvent.click(link);

    expect(await screen.findByText('RNA-seq 集群分析报告')).toBeInTheDocument();
    expect(screen.getByText('差异表达基因共 1,248 个。')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/remote/stat'))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/remote/preview'))).toBe(true);
  });

  it('offers a one-click "停止旧任务" button when DSH reports a busy session and cancels it via /api/ai/dsh/cancel', async () => {
    const cancelCalls: any[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/ai/stream') {
        const payload = 'data: ' + JSON.stringify({
          type: 'error',
          code: 'dsh_session_busy',
          dshSessionId: 'trace_lab-busy-99',
          error: '本对话的 DSH 任务仍在执行，本次指令未重复提交。请先查看现有任务状态，或点击「停止旧任务」后再发新指令。',
        }) + '\n\n';
        return new Response(payload, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
      }
      if (url === '/api/ai/dsh/cancel') {
        cancelCalls.push(JSON.parse(String(init?.body || '{}')));
        return Response.json({ success: true, cancelled: true, dshSessionId: 'trace_lab-busy-99', status: 'idle', otherTurnsActive: false });
      }
      return Response.json({ success: true, skills: [], workflows: [], runs: [] });
    });
    vi.stubGlobal('fetch', fetchMock);

    let latestMessages: any[] = [];
    function BusyHarness() {
      const [msgs, setMsgs] = useState<any[]>([]);
      latestMessages = msgs;
      return (
        <LocaleProvider>
          <AIChat
            isOpen={true}
            executeCommand={vi.fn()}
            socket={null}
            sessionId="ssh-busy-test"
            activeConversationId="conv-busy-test"
            conversationContextId="ctx-busy-test"
            messages={msgs}
            onMessagesChange={setMsgs}
            onSkillsChange={() => {}}
          />
        </LocaleProvider>
      );
    }

    render(<BusyHarness />);
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: '继续分析' } });
    fireEvent.submit(input.closest('form')!);

    const stopOldBtn = await screen.findByRole('button', { name: '停止旧任务' });
    fireEvent.click(stopOldBtn);

    await waitFor(() => {
      expect(cancelCalls).toHaveLength(1);
      expect(cancelCalls[0]).toMatchObject({
        dshSessionId: 'trace_lab-busy-99',
        conversationId: 'conv-busy-test',
        conversationContextId: 'ctx-busy-test',
        sessionId: 'ssh-busy-test',
        forceRestart: false,
      });
    });

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '停止旧任务' })).toBeNull();
      expect(latestMessages.some(m => String(m.content || '').includes('已停止旧的 DSH 后台任务'))).toBe(true);
    });
  });
});
