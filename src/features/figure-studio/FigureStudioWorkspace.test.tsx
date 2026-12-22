// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ARTBOARD_PRESETS, type FigureProject, type FigureSkillMeta } from '@/shared/figureStudio';
import { LanguageToggle, LocaleProvider } from '../../i18n';
import FigureStudioWorkspace from './FigureStudioWorkspace';

vi.mock('../../hooks/useAiProfile', () => ({
  useAiProfile: () => ({ profile: { provider: 'openai', model: 'test' }, isConfigured: true }),
}));

const skill: FigureSkillMeta = {
  id: 'layout', title: '排版', titleEn: 'Layout', category: 'layout-styling', mode: 'layout',
  summary: 'A test skill', tags: [], tools: [], sourcePath: '', examplePrompt: '调整排版', accentColor: '#000',
};
const board: FigureProject = {
  id: 'a', name: 'A', createdAt: 'v0', updatedAt: 'v0', artboard: ARTBOARD_PRESETS[0],
  journalStyle: 'nature', selectedSkillIds: [], dataSources: [], messages: [],
  items: [{
    id: 'box', kind: 'shape', name: 'Test box', x: 30, y: 70, width: 80, height: 32, rotation: 0,
    opacity: 1, zIndex: 1, variant: 'rounded', fill: '#000', stroke: '#000', strokeWidth: 1,
  }],
};

async function setup(localized = false) {
  const chats: Array<{ signal: AbortSignal; body: any; finish: (body: string) => void }> = [];
  vi.stubGlobal('PointerEvent', MouseEvent);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/skills')) return Response.json({ skills: [skill] });
    if (url.endsWith('/projects')) return Response.json({ projects: [board, { ...board, id: 'b', name: 'B', items: [] }] });
    if (init?.method === 'PUT') return Response.json(JSON.parse(String(init.body)));
    if (url.endsWith('/chat/stream')) {
      return new Promise<Response>(resolve => {
        chats.push({
          signal: init!.signal!,
          body: JSON.parse(String(init!.body)),
          finish: body => resolve(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })),
        });
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  }));
  const workspace = <FigureStudioWorkspace clusters={[]} onOpenAiSettings={vi.fn()} />;
  render(localized ? <LocaleProvider><LanguageToggle />{workspace}</LocaleProvider> : workspace);
  await screen.findByLabelText('切换科研画板项目');
  return chats;
}

const input = () => screen.getByPlaceholderText(/^描述你要绘制/);
const submit = (text: string) => {
  fireEvent.change(input(), { target: { value: text } });
  fireEvent.click(screen.getByText('绘制'));
};
const switchTo = (id: string) => fireEvent.change(screen.getByLabelText('切换科研画板项目'), { target: { value: id } });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('FigureStudioWorkspace', () => {
  it('changes the generated copy suffix when switching languages with a layer selected', async () => {
    await setup(true);
    const item = screen.getByTitle('Test box');
    fireEvent.pointerDown(item, { clientX: 32, clientY: 75 });
    fireEvent.pointerUp(window, { clientX: 32, clientY: 75 });
    fireEvent.keyDown(window, { key: 'd', ctrlKey: true });
    expect(screen.getAllByTitle('Test box 副本').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(screen.getAllByTitle('Test box (copy)').length).toBeGreaterThan(0);
    expect(screen.queryByTitle('Test box 副本')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
    expect(screen.getAllByTitle('Test box 副本').length).toBeGreaterThan(0);
  });

  it('localizes both canvases without changing a draft or the selected skill', async () => {
    await setup(true);
    fireEvent.change(input(), { target: { value: '火山图' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    await screen.findByLabelText('Switch canvas project');
    const residual = () => [...document.querySelectorAll('body *:not(script,style,textarea)')].flatMap(el =>
      [...[...el.childNodes].filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent),
        ...['aria-label','title','placeholder'].map(key => el.getAttribute(key))]
        .filter(s => s && /[\u3400-\u9fff]/.test(s) && !s.includes('切换到中文') && s !== '中文'));
    expect([...new Set(residual())]).toEqual([]);
    fireEvent.click(screen.getByText(/Skills \(1\)/i));
    expect(screen.getByLabelText('Prefer Layout')).toBeTruthy();
    fireEvent.click(screen.getByText('Multi-panel figures'));
    expect(screen.getByDisplayValue('Differential expression volcano plot')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
    expect(screen.getByDisplayValue('差异表达火山图')).toBeTruthy();
    expect(input()).toHaveValue('火山图');
  });

  it('undoes a full gesture and keeps the final location available for redo', async () => {
    await setup();
    const item = screen.getByTitle('Test box');
    fireEvent.pointerDown(item, { clientX: 32, clientY: 75 });
    fireEvent.pointerMove(window, { clientX: 132, clientY: 115 });
    fireEvent.pointerMove(window, { clientX: 152, clientY: 125 });
    fireEvent.pointerUp(window);
    const finalPosition = item.style.left;
    expect(finalPosition).not.toBe('30px');
    fireEvent.click(screen.getByTitle('撤销 (Ctrl+Z)'));
    expect(item.style.left).toBe('30px');
    fireEvent.click(screen.getByTitle('重做 (Ctrl+Y)'));
    expect(item.style.left).toBe(finalPosition);
  });

  it('sends the preferred skill and keeps a collapsed chat alive, then isolates late replies and drafts on switch', async () => {
    const chats = await setup();
    fireEvent.click(screen.getByText('技能库 (1)'));
    fireEvent.click(screen.getByLabelText('优先使用 排版'));
    submit('draw');
    expect(chats[0].body.selectedSkillIds).toEqual(['layout']);
    fireEvent.click(screen.getByTitle('收起 AI 对话绘图面板'));
    fireEvent.click(screen.getByTitle('展开 AI 对话绘图面板'));
    expect(chats).toHaveLength(1);
    expect(chats[0].signal.aborted).toBe(false);
    fireEvent.change(input(), { target: { value: 'pending A' } });
    switchTo('b');
    expect(chats[0].signal.aborted).toBe(true);
    expect(input()).toHaveValue('');
    await act(async () => chats[0].finish('data: {"type":"done","content":"stale answer"}\n\n'));
    expect(screen.queryByText('stale answer')).not.toBeInTheDocument();
    switchTo('a');
    expect(input()).toHaveValue('pending A');
    expect(screen.queryByText('stale answer')).not.toBeInTheDocument();
  });

  it('does not turn a stopped, failed or truncated stream into a success message', async () => {
    const chats = await setup();
    submit('first');
    fireEvent.click(screen.getByText('停止'));
    submit('second');
    await act(async () => chats[0].finish('data: {"type":"done","content":"stale answer"}\n\n'));
    expect(screen.getByText('停止')).toBeInTheDocument();
    await act(async () => chats[1].finish('data: {"type":"error","error":"test failure"}\n\n'));
    expect(screen.getByText('test failure')).toBeInTheDocument();
    fireEvent.click(screen.getByText('恢复提问'));
    expect(input()).toHaveValue('second');
    submit('third');
    await act(async () => chats[2].finish('data: {"type":"status","message":"running"}\n\n'));
    expect(screen.getByText(/绘图连接中断/)).toBeInTheDocument();
    expect(screen.queryByText('stale answer')).not.toBeInTheDocument();
    expect(screen.queryByText('已完成处理。')).not.toBeInTheDocument();
  });
});
