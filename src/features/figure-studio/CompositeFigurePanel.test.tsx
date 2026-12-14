// @vitest-environment jsdom
import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import {
  COMPOSITE_BLUEPRINTS,
  findSimilarBlueprints,
  matchBlueprintsByImageSignature,
  renderBlueprintWireframeSvg,
  searchCompositeBlueprints,
} from '@/shared/compositeFigure';
import type { ArtboardConfig, CanvasItem } from '@/shared/figureStudio';
import CompositeFigurePanel, {
  buildCompositeCanvasItems,
  extractCanvasPanelUnits,
  renderCanvasUnitCompositeSvg,
} from './CompositeFigurePanel';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TEST_ARTBOARD: ArtboardConfig = {
  presetId: 'nature-double',
  label: 'Nature 双栏组合图',
  width: 1200,
  height: 840,
  background: '#FFFFFF',
  dpi: 300,
};

describe('CompositeFigure 离线蓝图检索引擎与线框渲染', () => {
  it('supports bilingual hybrid concept search across life-science composite archetypes', () => {
    expect(COMPOSITE_BLUEPRINTS.length).toBeGreaterThanOrEqual(16);

    const scHits = searchCompositeBlueprints('单细胞 UMAP');
    expect(scHits.length).toBeGreaterThan(0);
    expect(scHits[0].blueprint.discipline).toBe('single-cell');

    const gwasHits = searchCompositeBlueprints('小麦 GWAS 曼哈顿');
    expect(gwasHits.length).toBeGreaterThan(0);
    expect(gwasHits[0].blueprint.id).toBe('ng-gwas-finemap-4panel');

    const clinHits = searchCompositeBlueprints('临床生存森林图');
    expect(clinHits.length).toBeGreaterThan(0);
    expect(clinHits[0].blueprint.discipline).toBe('clinical');
  });

  it('finds structurally similar blueprints and matches uploaded image visual signatures', () => {
    const similar = findSimilarBlueprints('nature-deg-2x2', 5);
    expect(similar).toHaveLength(5);
    expect(similar.every(r => r.blueprint.id !== 'nature-deg-2x2')).toBe(true);
    expect(similar[0].score).toBeGreaterThan(0.5);

    const imgMatched = matchBlueprintsByImageSignature({
      aspectRatio: 1280 / 720,
      densityGrid: new Array<number>(16).fill(0.6),
      palette: ['#0072B2', '#009E73', '#D55E00', '#CC79A7', '#E69F00'],
      estimatedCols: 3,
      estimatedRows: 1,
    });
    expect(imgMatched.length).toBeGreaterThan(0);
    // Wide 3-column horizontal archetypes should rank near the top
    const topIds = imgMatched.slice(0, 4).map(r => r.blueprint.id);
    expect(topIds.some(id => id === 'graphical-abstract-3stage' || id === 'triple-horizontal-abc')).toBe(true);
  });

  it('renders valid SVG miniature wireframes for every blueprint', () => {
    for (const bp of COMPOSITE_BLUEPRINTS) {
      const svg = renderBlueprintWireframeSvg(bp);
      expect(svg).toContain('<svg');
      expect(svg).toContain('</svg>');
    }
  });
});

describe('CompositeFigurePanel 交互式多面板组合工作台', () => {
  it('extracts grouped canvas units, binds/syncs multi-panel layout to Free Canvas, and triggers AI synthesis', () => {
    const existingItems: CanvasItem[] = [
      {
        id: 'svg-panel-1',
        kind: 'svg',
        name: '火山图图层',
        groupId: 'grp-volcano',
        x: 40,
        y: 40,
        width: 400,
        height: 300,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="20" fill="#E64B35"/></svg>',
      },
      {
        id: 'txt-panel-1',
        kind: 'text',
        name: '火山图标题',
        groupId: 'grp-volcano',
        x: 60,
        y: 20,
        width: 200,
        height: 24,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        text: 'DEG Volcano',
        fontSize: 14,
        fontWeight: 'bold',
        fontFamily: 'Arial',
        color: '#0F172A',
        align: 'left',
      },
    ];

    const units = extractCanvasPanelUnits(existingItems);
    expect(units).toHaveLength(1);
    expect(units[0].label).toBe('DEG Volcano');
    expect(units[0].items).toHaveLength(2);

    const onSyncToCanvas = vi.fn();
    const onPromptAiComposite = vi.fn();

    render(
      <CompositeFigurePanel
        projectName="RNA-seq 主图"
        artboard={TEST_ARTBOARD}
        journalStyle="nature"
        items={existingItems}
        dataSources={[]}
        onSyncToCanvas={onSyncToCanvas}
        onPromptAiComposite={onPromptAiComposite}
      />,
    );

    // Default blueprint slots are visible
    expect(screen.getByTestId('composite-slot-s-a')).toBeInTheDocument();
    expect(screen.getByTestId('composite-slot-s-d')).toBeInTheDocument();

    // Filter blueprints via search & switch to GWAS 4-panel blueprint
    const searchInput = screen.getByLabelText('检索学术组合图蓝图');
    fireEvent.change(searchInput, { target: { value: 'GWAS' } });
    const gwasCard = screen.getByTestId('blueprint-card-ng-gwas-finemap-4panel');
    fireEvent.click(within(gwasCard).getByRole('button', { name: '应用构图' }));

    // Trigger AI composite synthesis
    fireEvent.click(screen.getByTestId('composite-ai-generate'));
    expect(onPromptAiComposite).toHaveBeenCalledTimes(1);
    expect(onPromptAiComposite.mock.calls[0][0]).toContain('GWAS');
    expect(onPromptAiComposite.mock.calls[0][0]).toContain('参考托盘构图契约');

    // Sync materialized multi-panel layout to Free Canvas
    fireEvent.click(screen.getByTestId('composite-sync-to-canvas'));
    expect(onSyncToCanvas).toHaveBeenCalledTimes(1);
    const [, syncedItems] = onSyncToCanvas.mock.calls[0];
    // 4 slots => 4 frames + 4 badges + 4 titles = 12 items
    expect(syncedItems.length).toBeGreaterThanOrEqual(8);
    expect(syncedItems.some((i: CanvasItem) => i.kind === 'text' && i.isPanelBadge && i.text === 'A')).toBe(true);

    // Direct buildCompositeCanvasItems with canvas-unit binding preserves all fine-grained child layers
    const composedWithUnit = buildCompositeCanvasItems({
      blueprint: COMPOSITE_BLUEPRINTS[0],
      slots: COMPOSITE_BLUEPRINTS[0].slots,
      artboard: TEST_ARTBOARD,
      badgeStyle: 'upper',
      gutter: 20,
      palette: COMPOSITE_BLUEPRINTS[0].palette,
      figureTitle: 'Figure 1. Multi-omics overview',
      bindings: {
        's-a': { kind: 'canvas-unit', label: 'DEG Volcano', unitId: units[0].unitId },
      },
      canvasUnits: units,
    });
    expect(composedWithUnit.some(i => i.kind === 'svg' && i.groupId?.startsWith('comp-slot-A-'))).toBe(true);
    expect(composedWithUnit.some(i => i.kind === 'text' && i.text === 'Figure 1. Multi-omics overview')).toBe(true);
  });

  it('auto-binds AI-generated multi-layer SVG plots and ungrouped schematics onto composite slots and renders composite SVG preview', () => {
    const aiMultiLayerItems: CanvasItem[] = [
      {
        id: 'ai-svg-axis',
        kind: 'svg',
        name: '坐标轴与刻度',
        groupId: 'grp-ai-plot-1',
        x: 60,
        y: 60,
        width: 420,
        height: 300,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 300"><line x1="40" y1="260" x2="400" y2="260" stroke="#0F172A"/></svg>',
      },
      {
        id: 'ai-svg-points',
        kind: 'svg',
        name: '散点数据层',
        groupId: 'grp-ai-plot-1',
        x: 60,
        y: 60,
        width: 420,
        height: 300,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 300"><circle cx="180" cy="140" r="6" fill="#E64B35"/></svg>',
      },
      {
        id: 'ai-title-txt',
        kind: 'text',
        name: 'AI 子图标题',
        groupId: 'grp-ai-plot-1',
        x: 120,
        y: 34,
        width: 240,
        height: 24,
        rotation: 0,
        opacity: 1,
        zIndex: 3,
        text: 'AI Volcano Plot',
        fontSize: 14,
        fontWeight: 'bold',
        fontFamily: 'Arial',
        color: '#0F172A',
        align: 'left',
      },
    ];

    // Multi-layer composite preview SVG must contain BOTH axis line AND scatter circle AND text layer
    const units = extractCanvasPanelUnits(aiMultiLayerItems);
    expect(units).toHaveLength(1);
    const mergedSvg = renderCanvasUnitCompositeSvg(units[0]);
    expect(mergedSvg).toContain('<line');
    expect(mergedSvg).toContain('<circle');
    expect(mergedSvg).toContain('AI Volcano Plot');

    // Ungrouped vector schematic shapes/arrows must also be captured as a bindable panel unit
    const schematicItems: CanvasItem[] = [
      {
        id: 'sch-box-1',
        kind: 'shape',
        name: 'Receptor',
        variant: 'rounded',
        x: 80,
        y: 80,
        width: 140,
        height: 50,
        rotation: 0,
        opacity: 1,
        zIndex: 1,
        fill: '#DBEAFE',
        stroke: '#1D4ED8',
        strokeWidth: 2,
        label: 'TLR4',
        labelColor: '#0F172A',
        fontSize: 13,
      },
      {
        id: 'sch-arr-1',
        kind: 'arrow',
        name: 'Activate',
        x: 220,
        y: 105,
        width: 80,
        height: 2,
        rotation: 0,
        opacity: 1,
        zIndex: 2,
        x1: 220,
        y1: 105,
        x2: 300,
        y2: 105,
        stroke: '#1D4ED8',
        strokeWidth: 2,
        headStyle: 'arrow',
      },
    ];
    const schUnits = extractCanvasPanelUnits(schematicItems);
    expect(schUnits).toHaveLength(1);
    const schSvg = renderCanvasUnitCompositeSvg(schUnits[0]);
    expect(schSvg).toContain('TLR4');
    expect(schSvg).not.toContain('NaN');

    const { rerender } = render(
      <CompositeFigurePanel
        projectName="AI 组合图自动上屏测试"
        artboard={TEST_ARTBOARD}
        journalStyle="nature"
        items={[]}
        dataSources={[]}
        latestAiBatch={null}
        onSyncToCanvas={vi.fn()}
        onPromptAiComposite={vi.fn()}
      />,
    );

    // Simulate AI generating a multi-layer plot targeted at Panel B ('s-b')
    rerender(
      <CompositeFigurePanel
        projectName="AI 组合图自动上屏测试"
        artboard={TEST_ARTBOARD}
        journalStyle="nature"
        items={aiMultiLayerItems}
        dataSources={[]}
        latestAiBatch={{
          seq: 1,
          addedIds: ['ai-svg-axis', 'ai-svg-points', 'ai-title-txt'],
          targetSlotId: 's-b',
        }}
        onSyncToCanvas={vi.fn()}
        onPromptAiComposite={vi.fn()}
      />,
    );

    // Panel B must automatically display the bound multi-layer AI figure and confirmation notice
    expect(screen.getByTestId('composite-autobind-notice').textContent).toContain('槽位 B');
    const boundPreview = screen.getByTestId('composite-slot-bound-s-b');
    expect(boundPreview).toBeInTheDocument();
    const image = boundPreview.querySelector('img')!;
    expect(image.src).toMatch(/^data:image\/svg\+xml;base64,/);
    const svg = new DOMParser().parseFromString(atob(image.src.split(',')[1]), 'image/svg+xml');
    expect(svg.querySelector('circle')).not.toBeNull();
    expect(svg.querySelector('line')).not.toBeNull();
    expect(boundPreview.querySelector('svg')).toBeNull();
  });
});
