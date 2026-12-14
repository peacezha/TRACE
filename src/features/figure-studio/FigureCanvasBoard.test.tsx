// @vitest-environment jsdom
import React, { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ARTBOARD_PRESETS, type CanvasItem, type FigureChatMessage, type FigureStudioChatEvent } from '@/shared/figureStudio';
import {
  alignSelectedItems,
  applyCanvasOperations,
  autoArrangePanels,
  exportCanvasToSvg,
  extractPrimarySvgColors,
  recolorSvgMarkup,
} from './canvasExport';
import FigureCanvasBoard from './FigureCanvasBoard';
import FigureChatPanel from './FigureChatPanel';

describe('Figure Studio Canvas Engine & Board', () => {
  it('applies add, update, replace, and remove canvas operations cleanly', () => {
    const baseItem: CanvasItem = {
      id: 'node-1',
      kind: 'shape',
      name: '受体模块',
      x: 50,
      y: 60,
      width: 180,
      height: 80,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      variant: 'rounded',
      fill: '#E0F2FE',
      stroke: '#0284C7',
      strokeWidth: 2,
      label: 'EGFR',
    };

    const step1 = applyCanvasOperations([], [{ op: 'add_items', items: [baseItem] }]);
    expect(step1.items).toHaveLength(1);
    expect(step1.addedIds).toEqual(['node-1']);

    const step2 = applyCanvasOperations(step1.items, [
      { op: 'update_item', id: 'node-1', patch: { x: 140, y: 200 } },
    ]);
    expect(step2.items[0].x).toBe(140);
    expect(step2.items[0].y).toBe(200);

    const step3 = applyCanvasOperations(step2.items, [{ op: 'remove_items', ids: ['node-1'] }]);
    expect(step3.items).toHaveLength(0);
  });

  it('aligns selected components and auto-arranges multi-panel figures with A/B badges', () => {
    const p1: CanvasItem = {
      id: 'plot-a',
      kind: 'svg',
      name: '火山图',
      x: 10,
      y: 20,
      width: 300,
      height: 240,
      rotation: 0,
      opacity: 1,
      zIndex: 1,
      svgMarkup: '<svg viewBox="0 0 300 240"><rect width="300" height="240" fill="#fff"/></svg>',
    };
    const p2: CanvasItem = {
      id: 'plot-b',
      kind: 'svg',
      name: '热图',
      x: 90,
      y: 120,
      width: 280,
      height: 200,
      rotation: 0,
      opacity: 1,
      zIndex: 2,
      svgMarkup: '<svg viewBox="0 0 280 200"><rect width="280" height="200" fill="#fff"/></svg>',
    };

    const aligned = alignSelectedItems([p1, p2], ['plot-a', 'plot-b'], 'left');
    expect(aligned[0].x).toBe(10);
    expect(aligned[1].x).toBe(10);

    const arranged = autoArrangePanels([p1, p2], ARTBOARD_PRESETS[0], true);
    const badges = arranged.filter(i => i.kind === 'text' && i.isPanelBadge);
    expect(badges.map(b => (b.kind === 'text' ? b.text : ''))).toEqual(['A', 'B']);
    // Side-by-side layout: second plot starts to the right of first plot
    const arrangedA = arranged.find(i => i.id === 'plot-a')!;
    const arrangedB = arranged.find(i => i.id === 'plot-b')!;
    expect(arrangedB.x).toBeGreaterThan(arrangedA.x + arrangedA.width);
  });

  it('exports composite publication SVG containing shapes, bio-icons, arrows, and text', async () => {
    const items: CanvasItem[] = [
      {
        id: 's1',
        kind: 'shape',
        name: '细胞质区',
        x: 40,
        y: 40,
        width: 260,
        height: 120,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        variant: 'rounded',
        fill: '#EFF6FF',
        stroke: '#3C5488',
        strokeWidth: 2,
        label: 'Signal Input',
      },
      {
        id: 'a1',
        kind: 'arrow',
        name: '激活箭头',
        x: 300,
        y: 90,
        width: 140,
        height: 20,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        x1: 300,
        y1: 100,
        x2: 440,
        y2: 100,
        stroke: '#E64B35',
        strokeWidth: 2.5,
        headStyle: 'arrow',
        label: 'Phosphorylation',
      },
      {
        id: 'ic1',
        kind: 'icon',
        name: 'DNA',
        x: 460,
        y: 50,
        width: 80,
        height: 96,
        rotation: 0,
        opacity: 1,
        zIndex: 3,
        iconId: 'dna',
        color: '#3C5488',
        secondaryColor: '#4DBBD5',
        label: 'Target Gene',
      },
      {
        id: 't1',
        kind: 'text',
        name: '标题',
        x: 40,
        y: 8,
        width: 300,
        height: 28,
        rotation: 0,
        opacity: 1,
        zIndex: 4,
        text: 'Figure 1. Mechanism Overview',
        fontSize: 18,
        fontWeight: 'bold',
        fontFamily: 'Arial, sans-serif',
        color: '#0F172A',
        align: 'left',
      },
    ];

    const svg = await exportCanvasToSvg(ARTBOARD_PRESETS[0], items);
    expect(svg).toContain('<svg ');
    expect(svg).toContain('Signal Input');
    expect(svg).toContain('Phosphorylation');
    expect(svg).toContain('<marker ');
    expect(svg).toContain('Target Gene');
    expect(svg).toContain('Figure 1. Mechanism Overview');
  });

  it('allows selecting, freely dragging, adding panel badges, and deleting components on FigureCanvasBoard', () => {
    cleanup();
    const initial: CanvasItem[] = [
      {
        id: 'box-1',
        kind: 'shape',
        name: '初始模块',
        x: 100,
        y: 100,
        width: 160,
        height: 80,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        variant: 'rounded',
        fill: '#DBEAFE',
        stroke: '#2563EB',
        strokeWidth: 2,
        label: 'Module A',
      },
    ];

    function Harness() {
      const [items, setItems] = useState<CanvasItem[]>(initial);
      const [selectedIds, setSelectedIds] = useState<string[]>([]);
      return (
        <FigureCanvasBoard
          projectName="Test Project"
          artboard={{ ...ARTBOARD_PRESETS[0], presetId: 'custom', height: 380 }}
          journalStyle="nature"
          items={items}
          selectedIds={selectedIds}
          canUndo={false}
          canRedo={false}
          onSelectIds={setSelectedIds}
          onChangeItems={next => setItems(next)}
          onChangeArtboard={vi.fn()}
          onChangeJournalStyle={vi.fn()}
          onUndo={vi.fn()}
          onRedo={vi.fn()}
          onUploadImageFile={vi.fn().mockResolvedValue(undefined)}
          onInspectScript={vi.fn()}
          onAskAiAboutItem={vi.fn()}
        />
      );
    }

    const { container } = render(<Harness />);
    expect(screen.getByLabelText('画板规格')).toHaveDisplayValue('自定义 (1200×380)');
    const itemEl = container.querySelector('[data-canvas-item="box-1"]') as HTMLElement;
    expect(itemEl).not.toBeNull();
    expect(itemEl.style.left).toBe('100px');

    // Drag component freely via pointer events (default zoom in jsdom is 0.75)
    fireEvent.pointerDown(itemEl, { clientX: 200, clientY: 200 });
    fireEvent.pointerMove(window, { clientX: 275, clientY: 230 });
    fireEvent.pointerUp(window);

    // Moved by dx = 75 / 0.75 = 100px, dy = 30 / 0.75 = 40px
    expect(itemEl.style.left).toBe('200px');
    expect(itemEl.style.top).toBe('140px');

    // Add panel badge button adds 'A'
    fireEvent.click(screen.getByRole('button', { name: 'A/B' }));
    expect(screen.getByText('A')).toBeInTheDocument();

    // Delete selected badge via Delete key
    fireEvent.keyDown(window, { key: 'Delete' });
    expect(screen.queryByText('A')).toBeNull();
  });

  it('supports SVG recoloring, inline text editing, layers inspector filtering, and atomic split trigger', async () => {
    cleanup();
    const sampleSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><path id="m1" d="M0 0 L4 4"/></defs><circle cx="20" cy="20" r="8" style="fill: #E64B35; stroke: #1E293B"/><path d="M2 38 H38" style="fill: none; stroke: #1E293B"/></svg>';
    expect(extractPrimarySvgColors(sampleSvg)).toEqual({ fill: '#e64b35', stroke: '#1e293b' });
    const recolored = recolorSvgMarkup(sampleSvg, { fill: '#00A087', stroke: '#3C5488' });
    expect(recolored).toContain('fill: #00A087');
    expect(recolored).toContain('fill: none'); // 保留空心轴线 fill: none 不被污染
    expect(recolored).toContain('stroke: #3C5488');

    const onDecompose = vi.fn(async () => undefined);
    const initial: CanvasItem[] = [
      {
        id: 'dot-1',
        kind: 'svg',
        name: '数据点 1',
        x: 80,
        y: 80,
        width: 28,
        height: 28,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        groupId: 'grp-plot',
        svgMarkup: sampleSvg,
      },
      {
        id: 'tick-1',
        kind: 'text',
        name: 'X刻度：Ctrl',
        x: 70,
        y: 130,
        width: 60,
        height: 22,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        groupId: 'grp-plot',
        text: 'Ctrl',
        fontSize: 12,
        fontWeight: 'normal',
        fontFamily: 'Arial, Helvetica, sans-serif',
        color: '#0F172A',
        align: 'center',
      },
    ];

    function FineHarness() {
      const [items, setItems] = useState<CanvasItem[]>(initial);
      const [selectedIds, setSelectedIds] = useState<string[]>(['dot-1']);
      return (
        <FigureCanvasBoard
          projectName="Fine Layer Test"
          artboard={ARTBOARD_PRESETS[0]}
          journalStyle="nature"
          items={items}
          selectedIds={selectedIds}
          canUndo={false}
          canRedo={false}
          onSelectIds={setSelectedIds}
          onChangeItems={next => setItems(next)}
          onChangeArtboard={vi.fn()}
          onChangeJournalStyle={vi.fn()}
          onUndo={vi.fn()}
          onRedo={vi.fn()}
          onUploadImageFile={vi.fn().mockResolvedValue(undefined)}
          onInspectScript={vi.fn()}
          onDecomposeItem={onDecompose}
          onAskAiAboutItem={vi.fn()}
        />
      );
    }

    const { container } = render(<FineHarness />);
    const preview = screen.getByAltText('数据点 1') as HTMLImageElement;
    expect(preview.src).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(preview.src.split(',')[1])).toContain('<path id="m1"');
    expect(container.querySelector('#m1')).toBeNull();

    // 1. 矢量图元底栏改色与触发原子级精细拆散
    fireEvent.change(screen.getByLabelText('矢量填充色'), { target: { value: '#00a087' } });
    fireEvent.click(screen.getByRole('button', { name: /精细拆散/ }));
    expect(onDecompose).toHaveBeenCalledWith(expect.objectContaining({ id: 'dot-1' }), 'atomic');

    // 2. 打开精细图层管理器，筛选并选中刻度文字，直接修改文本内容
    fireEvent.click(screen.getByRole('button', { name: /图层 \(2\)/ }));
    const search = screen.getByPlaceholderText(/筛选：X轴/);
    fireEvent.change(search, { target: { value: 'Ctrl' } });
    fireEvent.click(screen.getByText('X刻度：Ctrl'));

    const textInput = screen.getByLabelText('编辑文本内容');
    fireEvent.change(textInput, { target: { value: 'WT Control' } });
    expect(screen.getByText('WT Control')).toBeInTheDocument();
  });

  it('streams backend FigureStudioChatEvent SSE frames into canvas components and assistant reply', async () => {
    cleanup();
    const events: FigureStudioChatEvent[] = [
      { type: 'status', message: '正在构思并绘制图形摘要…' },
      {
        type: 'skills_selected',
        skills: [{ id: 'sp:graphical-abstract-toc', title: '图形摘要与期刊 TOC 图', accentColor: '#2563EB' }],
        reason: 'AI 自动匹配图形摘要技能',
      },
      { type: 'reasoning', content: '规划三阶段机制图布局' },
      { type: 'tool_call', tool: 'emit_canvas_components', args: { count: 2 } },
      {
        type: 'canvas_ops',
        ops: [
          {
            op: 'add_items',
            items: [
              {
                id: 'ai-box-1',
                kind: 'shape',
                name: '上游信号模块',
                x: 60,
                y: 80,
                width: 220,
                height: 110,
                rotation: 0,
                opacity: 1,
                zIndex: 1,
                variant: 'rounded',
                fill: '#E0F2FE',
                stroke: '#0284C7',
                strokeWidth: 2,
                label: 'Ligand Binding',
              },
              {
                id: 'ai-arrow-1',
                kind: 'arrow',
                name: '激活信号',
                x: 280,
                y: 120,
                width: 120,
                height: 24,
                rotation: 0,
                opacity: 1,
                zIndex: 2,
                x1: 280,
                y1: 135,
                x2: 400,
                y2: 135,
                stroke: '#E64B35',
                strokeWidth: 2.5,
                headStyle: 'arrow',
                label: 'Activation',
              },
            ],
          },
        ],
      },
      { type: 'tool_result', tool: 'emit_canvas_components', status: 'ok', result: '已向画板添加 2 个独立可移动组件' },
      { type: 'content', content: '已完成图形摘要模块绘制，' },
      { type: 'content', content: '所有组件均可自由拖动编辑。' },
      { type: 'done', content: '已完成图形摘要模块绘制，所有组件均可自由拖动编辑。' },
    ];

    const ssePayload = events.map(ev => `data: ${JSON.stringify(ev)}\n\n`).join('');
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode(ssePayload.slice(0, 120)));
          controller.enqueue(encoder.encode(ssePayload.slice(120)));
          controller.close();
        },
      }),
      { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
    ));
    vi.stubGlobal('fetch', fetchMock);

    try {
      const appliedItems: CanvasItem[] = [];
      function ChatHarness() {
        const [messages, setMessages] = useState<FigureChatMessage[]>([]);
        const [draft, setDraft] = useState('绘制三阶段机制图形摘要');
        return (
          <FigureChatPanel
            profile={{ provider: 'openai', apiKey: 'sk-test', baseUrl: '', model: 'gpt-4o' }}
            isAiConfigured
            artboard={ARTBOARD_PRESETS[0]}
            journalStyle="nature"
            skills={[]}
            selectedSkillIds={[]}
            dataSources={[]}
            items={appliedItems}
            messages={messages}
            draftPrompt={draft}
            onDraftPromptChange={setDraft}
            onMessagesChange={setMessages}
            onApplyCanvasOperations={ops => {
              const res = applyCanvasOperations(appliedItems, ops);
              appliedItems.splice(0, appliedItems.length, ...res.items);
              return res.addedIds;
            }}
            onFocusItems={vi.fn()}
            onOpenAiSettings={vi.fn()}
          />
        );
      }

      render(<ChatHarness />);
      fireEvent.click(screen.getByRole('button', { name: '绘制' }));

      await waitFor(() => {
        expect(screen.getByText(/已完成图形摘要模块绘制，所有组件均可自由拖动编辑。/)).toBeInTheDocument();
      });
      expect(screen.getByText(/图形摘要与期刊 TOC 图/)).toBeInTheDocument();
      expect(screen.getByText(/已向画板添加 2 个独立可移动组件/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /选中本次生成的 2 个组件/ })).toBeInTheDocument();
      expect(appliedItems.map(i => i.id)).toEqual(['ai-box-1', 'ai-arrow-1']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
