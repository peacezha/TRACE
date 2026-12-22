// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageToggle, LocaleProvider, translateUiText } from '../i18n';
import { saveAIProfile } from '../services/aiProfile';
import AIChat from './AIChat';
import ConversationList from './ConversationList';
import ExecutionTrace from './ExecutionTrace';
import MarkdownMessage from './MarkdownMessage';
import TableCard from './rich-content/TableCard';

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('trace_lab_language', 'en-US');
  saveAIProfile({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'test-only' });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    success: true, skills: [], conversations: [{ id: 'test', title: '保存', messageCount: 1, updatedAt: 1700000000000 }],
  }))));
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('translates settings, engine options and provider changes, including attributes and numeric limits', async () => {
  const { container } = render(<LocaleProvider>
    <AIChat isOpen sessionId={null} executeCommand={vi.fn()} socket={null}
      onSkillsChange={vi.fn()} messages={[]} onMessagesChange={vi.fn()} />
  </LocaleProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'AI Settings' }));
  const provider = await screen.findByLabelText('AI provider');
  expect(screen.getByText(/Maximum agent steps per run/)).toBeTruthy();
  expect(screen.getByText(/Maximum commands per run/)).toBeTruthy();
  expect(screen.getByLabelText('Close AI settings')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Switch agent engine'), { target: { value: 'dsh' } });
  fireEvent.change(provider, { target: { value: 'kimi-oauth' } });
  await screen.findByText('DSH engine options');
  await screen.findByText('Sign in to Kimi in your browser');
  await waitFor(() => {
    const ui = container.cloneNode(true) as HTMLElement;
    ui.querySelectorAll('[data-i18n-skip="true"], [data-user-content="true"]').forEach(node => node.remove());
    const labels = Array.from(ui.querySelectorAll('[title],[aria-label],[placeholder]')).flatMap(node =>
      ['title', 'aria-label', 'placeholder'].map(name => node.getAttribute(name) || ''));
    expect([ui.textContent, ...labels].join(' ').match(/[^\n]{0,18}\p{Script=Han}[^\n]{0,18}/gu)).toBeNull();
  });
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
  expect(screen.getByLabelText('关闭 AI 设置')).toBeTruthy();
  expect(screen.getByText('DSH 引擎专属选项')).toBeTruthy();
  expect(screen.getByText(/单次最多 Agent 步骤/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByLabelText('Close AI settings')).toBeTruthy();
  expect(screen.getByText(/Maximum agent steps per run/)).toBeTruthy();
});

it('changes history counts and native dialog copy while keeping the original conversation title', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  render(<LocaleProvider><LanguageToggle /><ConversationList isOpen onClose={vi.fn()} onLoad={vi.fn()}
    activeConversationId={null} onNewConversation={vi.fn()} /></LocaleProvider>);
  await screen.findByText(/1 message ·/);
  expect(screen.getByText('保存')).toBeTruthy();
  fireEvent.click(await screen.findByTitle('Delete'));
  expect(confirm).toHaveBeenCalledWith('Delete the conversation “保存”? This cannot be undone.');
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
  expect(screen.getByText(/1 条消息 ·/)).toBeTruthy();
  expect(screen.getByText('保存')).toBeTruthy();
});

it('translates protected controls without touching message text, source code, table cells or commands', async () => {
  render(<LocaleProvider>
    <LanguageToggle />
    <div data-user-content="true">
      <MarkdownMessage content={'保存\n\n```text\n删除\n```'} />
      <TableCard content={{ type: 'table', fileName: '原始.csv', filePath: '/原始.csv',
        content: '状态,名称\n完成,复制', metadata: { size: 1 } }} />
    </div>
    <ExecutionTrace expandDetails items={[
      { absoluteIndex: 1, message: { content: '[AI 执行命令] echo 保存' } },
      { absoluteIndex: 2, message: { content: '[命令输出]' } },
      { absoluteIndex: 3, message: { content: '[Agent 计划]\n目标：我的任务\n1. 我的步骤（验证：原始内容）' } },
    ]} />
  </LocaleProvider>);
  expect(screen.getByLabelText('Copy code')).toBeTruthy();
  expect(screen.getByLabelText('Download table')).toBeTruthy();
  expect(screen.getByText('1 row × 2 columns')).toBeTruthy();
  expect(document.querySelector('.trace-markdown p')?.textContent).toBe('保存');
  expect(document.querySelector('code')?.textContent).toBe('删除');
  expect(screen.getByText('完成')).toBeTruthy();
  expect(screen.getByText('AI command')).toBeTruthy();
  expect(screen.getByText('(No output)')).toBeTruthy();
  expect(screen.getByText(/Goal: 我的任务.*Verification: 原始内容/)).toBeTruthy();
  expect(document.querySelector('details pre')?.textContent).toBe('echo 保存');
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
  expect(screen.getByLabelText('复制代码')).toBeTruthy();
  expect(screen.getByLabelText('下载表格')).toBeTruthy();
  expect(screen.getByText('（无输出）')).toBeTruthy();
});

it('keeps file and model names intact when translating status messages', () => {
  expect(translateUiText('正在从集群打开 目录 1.txt…', 'en-US')).toBe('Opening 目录 1.txt from the cluster…');
  expect(translateUiText('正在请求 模型-1…', 'en-US')).toBe('Requesting 模型-1…');
  expect(translateUiText('DSH 智能体 (v0.3.0)', 'en-US')).toBe('DSH agent (v0.3.0)');
});
