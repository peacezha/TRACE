import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DATA_ROOT } from '../paths';
import { registerFigureStudioRoutes } from './registerFigureStudioRoutes';
import * as generator from './figureGenerator';
import { autoSelectPlottingSkills, clearPlottingSkillsCache, listPlottingSkills, readPlottingSkillContent } from './plottingSkills';
import {
  createDefaultFigureProject,
  deleteFigureProject,
  figureAssetsDir,
  figureStudioRoot,
  figureUploadsDir,
  inspectLocalDataFile,
  saveFigureProjects,
  loadFigureProjects,
  materializeDemoDataset,
  upsertFigureProject,
} from './figureStore';
import { detectLocalPlotRuntimes, executeLocalPlotScript, sanitizeSvgMarkup } from './figureGenerator';
import { decomposeSvgToCanvasLayers } from './svgDecomposer';

// Exercise the bundled runtimes and real filesystem without touching any desktop user projects.
vi.mock('../paths', async importOriginal => {
  const original = await importOriginal<typeof import('../paths')>();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-figure-test-'));
  return { ...original, DATA_ROOT: root, dataPath: (...parts: string[]) => path.join(root, ...parts) };
});

afterAll(() => {
  if (path.dirname(DATA_ROOT) === os.tmpdir() && /^trace-figure-test-/.test(path.basename(DATA_ROOT))) {
    fs.rmSync(DATA_ROOT, { recursive: true, force: true });
  }
});

describe('Figure Studio backend', () => {
  const createdProjectIds: string[] = [];
  const tempFiles: string[] = [];

  afterAll(() => {
    for (const id of createdProjectIds) {
      deleteFigureProject(id);
    }
    for (const f of tempFiles) {
      try { fs.unlinkSync(f); } catch { /* ignore */ }
    }
  });

  it('indexes at least 30 curated scientific plotting skills across categories', () => {
    clearPlottingSkillsCache();
    const all = listPlottingSkills();
    expect(all.length).toBeGreaterThanOrEqual(30);

    const ga = listPlottingSkills({ category: 'graphical-abstract' });
    expect(ga.length).toBeGreaterThanOrEqual(5);
    expect(ga.some(s => s.id === 'sp:graphical-abstract-toc')).toBe(true);

    // firefly-hefeng/scientific-figures 应作为首选主绘图方案位于目录首位，且附带 V4 参考文档
    expect(all[0]?.id).toBe('sf:scientific-figures');
    const sfDetail = readPlottingSkillContent('sf:scientific-figures');
    expect(sfDetail).not.toBeNull();
    expect(sfDetail!.content).toContain('Estuary');
    expect(sfDetail!.content).toContain('studio.py');

    const searchRes = listPlottingSkills({ query: '火山图' });
    expect(searchRes.length).toBeGreaterThanOrEqual(1);

    const detail = readPlottingSkillContent('sp:graphical-abstract-toc');
    expect(detail).not.toBeNull();
    expect(detail!.content).toContain('Graphical Abstract');
  });

  it('sanitizes dangerous tags and attributes from SVG markup while preserving vectors', () => {
    const dirty = `Here is svg: <svg viewBox="0 0 100 100" onclick="alert(1)"><script>evil()</script><rect x="10" y="10" width="80" height="80" fill="#4DBBD5"/><a href="javascript:evil()">x</a></svg> trailing`;
    const clean = sanitizeSvgMarkup(dirty);
    expect(clean.startsWith('<svg')).toBe(true);
    expect(clean.endsWith('</svg>')).toBe(true);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('onclick');
    expect(clean).not.toContain('javascript:');
    expect(clean).toContain('<rect');
  });

  it('inspects local CSV and TSV files with column names and row counts', () => {
    const tmpCsv = path.join(os.tmpdir(), `trace-fig-test-${Date.now()}.csv`);
    tempFiles.push(tmpCsv);
    fs.writeFileSync(tmpCsv, 'gene,log2FoldChange,padj\nTP53,3.2,1e-12\nPTEN,-2.8,5e-10\nMYC,2.1,0.001\n', 'utf8');

    const ds = inspectLocalDataFile(tmpCsv, 'deg_results.csv');
    expect(ds.source).toBe('local');
    expect(ds.format).toBe('csv');
    expect(ds.columns).toEqual(['gene', 'log2FoldChange', 'padj']);
    expect(ds.rowCountHint).toBe(3);
    expect(ds.previewRows?.length).toBe(3);
  });

  it('does not report a bounded table preview as the complete dataset', () => {
    const csv = path.join(figureUploadsDir(), 'large-table.csv');
    fs.writeFileSync(csv, 'a,b\n' + '1,2\n'.repeat(30_000));
    const ds = inspectLocalDataFile(csv, 'large-table.csv');
    expect(ds.previewRows).toHaveLength(5);
    expect(ds.rowCountHint).toBeUndefined();
  });

  it('materializes built-in demo scientific datasets', () => {
    const deg = materializeDemoDataset('volcano-deg');
    expect(deg.source).toBe('demo');
    expect(deg.columns).toContain('log2FoldChange');
    expect(deg.columns).toContain('padj');
    expect(fs.existsSync(deg.path)).toBe(true);

    const kegg = materializeDemoDataset('kegg-enrichment');
    expect(kegg.columns).toContain('Pathway');
    expect(kegg.columns).toContain('RichFactor');
  });

  it('persists figure projects via upsert/load/delete', () => {
    const proj = createDefaultFigureProject('测试画板-单元测试');
    createdProjectIds.push(proj.id);

    const saved = upsertFigureProject(proj);
    expect(saved.id).toBe(proj.id);

    const loaded = loadFigureProjects();
    expect(loaded.some(p => p.id === proj.id)).toBe(true);

    const afterDelete = deleteFigureProject(proj.id);
    expect(afterDelete.some(p => p.id === proj.id)).toBe(false);
  });

  it('executes a local Python plotting script and captures generated SVG asset', async () => {
    const code = `
with open('figure_demo.svg', 'w', encoding='utf-8') as f:
    f.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200" width="320" height="200"><rect x="10" y="10" width="300" height="180" fill="#ffffff" stroke="#3C5488"/><circle cx="160" cy="100" r="40" fill="#E64B35"/></svg>')
print('SVG_READY')
`;
    const res = await executeLocalPlotScript({ language: 'python', code });
    // If Python is available on test host, verify full asset capture
    if (res.ok) {
      expect(res.stdout).toContain('SVG_READY');
      expect(res.generatedFiles.length).toBeGreaterThanOrEqual(1);
      expect(res.generatedFiles[0].url).toMatch(/^\/api\/figure-studio\/assets\//);
      expect(res.generatedFiles[0].svgMarkup).toContain('<circle');
    } else {
      expect(res.stderr || res.stdout).toBeTruthy();
    }
  });

  it('auto-selects optimal plotting skills from prompt and dataset columns without user picking', () => {
    const volcano = autoSelectPlottingSkills('帮我根据这份差异基因结果画一张 Nature 风格图', [
      { name: 'deg.csv', columns: ['gene', 'log2FoldChange', 'padj'] },
    ]);
    expect(volcano.some(s => s.id === 'bioviz:volcano-and-ma-plots')).toBe(true);

    const toc = autoSelectPlottingSkills('绘制一张三阶段图形摘要（Graphical Abstract）展示多组学到临床表型');
    expect(toc[0]?.id).toBe('sp:graphical-abstract-toc');

    const pathway = autoSelectPlottingSkills('帮我画一个 PI3K/AKT 磷酸化信号通路激活与抑制机制图');
    expect(pathway.some(s => s.id === 'sp:pathway-mechanism-diagram')).toBe(true);

    const kegg = autoSelectPlottingSkills('展示 KEGG 通路富集气泡图', [
      { name: 'kegg.csv', columns: ['Pathway', 'RichFactor', 'Count', 'padj'] },
    ]);
    expect(kegg.some(s => s.id === 'sp:enrichment-bubble-dotplot')).toBe(true);

    // 验证修复后的 bioSkills 精准路由与长文档不截断
    const manhattan = autoSelectPlottingSkills('根据 GWAS 结果绘制曼哈顿图和 QQ 图');
    expect(manhattan.some(s => s.id === 'bioviz:manhattan-qq-locuszoom')).toBe(true);

    const onco = autoSelectPlottingSkills('画一张肿瘤突变瀑布图 OncoPrint');
    expect(onco.some(s => s.id === 'bioviz:oncoprint-mutation-matrices')).toBe(true);

    const volcanoDoc = readPlottingSkillContent('bioviz:volcano-and-ma-plots');
    expect(volcanoDoc).not.toBeNull();
    expect(volcanoDoc!.content.length).toBeGreaterThan(5000);

    // 验证 scientific-figures 主方案自动路由（显微/拼版/通用作图）与协同注入
    const micro = autoSelectPlottingSkills('按毫米拼版绘制免疫组化显微影像与直方图，使用 Estuary 色卡');
    expect(micro[0]?.id).toBe('sf:scientific-figures');
    const generic = autoSelectPlottingSkills('帮我美化一下这张图');
    expect(generic[0]?.id).toBe('sf:scientific-figures');
  });

  it('executes a scientific-figures studio.assemble Python script using bundled palettes/studio and captures figures/*.svg', async () => {
    const code = `
from palettes import palettes
import studio

def panel_a(p):
    ax = p.ax(12, 8, 65, 42, 'Trend')
    ax.plot([1, 2, 3, 4], [1.2, 2.8, 2.4, 3.9], color=palettes['Estuary'][1], marker='o', markersize=4, markeredgecolor='black', markeredgewidth=0.4)

studio.assemble('SFTest', 89, 60, [('a', 0, 0, 89, 60, panel_a, None)])
print('STUDIO_ASSEMBLE_OK')
`;
    const res = await executeLocalPlotScript({ language: 'python', code, journalStyle: 'sf-estuary' });
    expect(res.ok, res.stderr || res.stdout).toBe(true);
    expect(res.stdout).toContain('STUDIO_ASSEMBLE_OK');
    expect(res.generatedFiles.length).toBe(1);
    expect(res.generatedFiles[0].name).toBe('SFTest.svg');
    expect(res.generatedFiles[0].svgMarkup).toContain('inkscape:groupmode="layer"');
  });

  it('decomposes multi-panel studio.assemble SVGs without panel overlap and deduplicates sub-panels and preview PNGs', async () => {
    const code = `
import palettes, studio
from pathlib import Path

p = palettes.palettes['Estuary']

def plot_a(panel):
    ax = panel.ax(9, 7, 30, 32, 'Bar')
    ax.bar([0, 1], [3.2, 5.1], color=[p[0], p[1]])
    ax.set_xticks([0, 1])
    ax.set_xticklabels(['Ctrl', 'Treat'])

def plot_b(panel):
    ax = panel.ax(9, 7, 30, 32, 'Line')
    ax.plot([0, 1, 2], [1.0, 2.5, 4.1], color=p[2])

studio.assemble('MultiPanel', 89, 52, [
    ('A1', 0, 2, 43, 48, plot_a, None),
    ('B1', 45, 2, 43, 48, plot_b, None),
])
# 模拟脚本额外导出预览 PNG：应被自动去重，不重复挂载
Path('MultiPanel_preview.png').write_bytes(Path('figures/MultiPanel.png').read_bytes())
`;
    const res = await executeLocalPlotScript({ language: 'python', code, journalStyle: 'sf-estuary' });
    expect(res.ok, res.stderr || res.stdout).toBe(true);
    // 严格只挂载合成主图 MultiPanel.svg，不重复挂载 A1/B1 分面图或 preview PNG
    expect(res.generatedFiles).toHaveLength(1);
    expect(res.generatedFiles[0].name).toBe('MultiPanel.svg');

    const layers = decomposeSvgToCanvasLayers(res.generatedFiles[0].svgMarkup!, {
      title: 'MultiPanel',
      originX: 100,
      originY: 50,
      targetWidth: 890,
      targetHeight: 520,
      startZIndex: 1,
    });
    expect(layers).not.toBeNull();
    const panelASvgs = layers!.filter(l => l.kind === 'svg' && l.name.startsWith('面板A1·'));
    const panelBSvgs = layers!.filter(l => l.kind === 'svg' && l.name.startsWith('面板B1·'));
    expect(panelASvgs.length).toBeGreaterThanOrEqual(2);
    expect(panelBSvgs.length).toBeGreaterThanOrEqual(2);
    // 面板 B1 的所有矢量图层必须严格位于面板 A1 右侧，绝不重叠
    const maxXA = Math.max(...panelASvgs.map(l => l.x + l.width));
    const minXB = Math.min(...panelBSvgs.map(l => l.x));
    expect(minXB).toBeGreaterThan(maxXA);
    // 不应产生透明底框残余小块（面板A1只有2根柱子，不含透明背景块）
    expect(panelASvgs.filter(l => l.name.includes('小块'))).toHaveLength(2);
    // 每个拆分 SVG 内不应重复包含 <defs>
    for (const l of [...panelASvgs, ...panelBSvgs]) {
      const defsCount = ((l as any).svgMarkup.match(/<defs\b/gi) || []).length;
      expect(defsCount).toBeLessThanOrEqual(1);
    }
  });

  it('deduplicates derivative PNG files and scales vectorart.Art SVG transforms accurately', async () => {
    const code = `
import palettes, vectorart
from pathlib import Path
from PIL import Image

p = palettes.palettes['Canopy']
art = vectorart.Art(Path('diagram'), 60, 30)
art.group('LeftCell')
art.draw(vectorart.oval(15, 15, 16, 10), fill=p[0], edge='#000000')
art.group('RightCell')
art.draw(vectorart.oval(45, 15, 16, 10), fill=p[1], edge='#000000')
art.save()
Image.new('RGB', (120, 60), 'white').save('diagram_300dpi.png')
`;
    const res = await executeLocalPlotScript({ language: 'python', code, journalStyle: 'sf-canopy' });
    expect(res.ok, res.stderr || res.stdout).toBe(true);
    expect(res.generatedFiles).toHaveLength(1);
    expect(res.generatedFiles[0].name).toBe('diagram.svg');

    const layers = decomposeSvgToCanvasLayers(res.generatedFiles[0].svgMarkup!, {
      title: 'Diagram',
      originX: 100,
      originY: 100,
      targetWidth: 600,
      targetHeight: 300,
      startZIndex: 1,
    });
    expect(layers).not.toBeNull();
    const left = layers!.find(l => l.name === 'LeftCell');
    const right = layers!.find(l => l.name === 'RightCell');
    expect(left).toBeDefined();
    expect(right).toBeDefined();
    // 60mm 宽映射到 600px（originX=100），LeftCell 中心在 15mm -> ~250px，RightCell 中心在 45mm -> ~550px
    expect(left!.x + left!.width / 2).toBeGreaterThan(200);
    expect(left!.x + left!.width / 2).toBeLessThan(300);
    expect(right!.x + right!.width / 2).toBeGreaterThan(500);
    expect(right!.x + right!.width / 2).toBeLessThan(600);
    expect(right!.x).toBeGreaterThan(left!.x + left!.width);
  });

  it('does not prematurely abort Express POST SSE responses after express.json() consumes req body', async () => {
    const app = express();
    app.use(express.json());
    let sawAborted = false;

    app.post('/test-sse', async (_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.flushHeaders?.();

      const ac = new AbortController();
      res.on('close', () => {
        if (!res.writableEnded) ac.abort();
      });

      await new Promise(r => setTimeout(r, 60));
      sawAborted = ac.signal.aborted;
      res.write(`data: ${JSON.stringify({ type: 'content', content: 'STREAM_ALIVE' })}\n\n`);
      res.write(`data: ${JSON.stringify({ type: 'done', content: 'STREAM_ALIVE' })}\n\n`);
      res.end();
    });

    const server = http.createServer(app);
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };

    try {
      const resp = await fetch(`http://127.0.0.1:${addr.port}/test-sse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '绘制火山图' }),
      });
      const body = await resp.text();
      expect(sawAborted).toBe(false);
      expect(body).toContain('STREAM_ALIVE');
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('detects bundled scientific Python (skipping WindowsApps stub) and executes both matplotlib and built-in JS engines', async () => {
    const rt = await detectLocalPlotRuntimes(true);
    expect(rt.python).not.toBeNull();
    expect(rt.python!.cmd.toLowerCase()).not.toContain('windowsapps');
    expect(rt.python!.packages).toContain('matplotlib');
    expect(rt.python!.packages).toContain('pandas');

    const deg = materializeDemoDataset('volcano-deg');
    const pyVolcanoCode = `
import pandas as pd
import numpy as np
import matplotlib.pyplot as plt
df = pd.read_csv(${JSON.stringify(deg.path)})
df['neglog10'] = -np.log10(df['padj'].clip(lower=1e-300))
fig, ax = plt.subplots(figsize=(5, 4))
ax.scatter(df['log2FoldChange'], df['neglog10'], s=14, alpha=0.8, color='#3C5488')
ax.set_xlabel('log2FoldChange')
ax.set_ylabel('-log10(padj)')
ax.set_title('Volcano Smoke Test')
fig.savefig('volcano_py.svg', bbox_inches='tight', facecolor='white')
print('PY_VOLCANO_ROWS=' + str(len(df)))
`;
    const pyRes = await executeLocalPlotScript({ language: 'python', code: pyVolcanoCode });
    expect(pyRes.ok).toBe(true);
    expect(pyRes.stdout).toContain('PY_VOLCANO_ROWS=180');
    expect(pyRes.generatedFiles).toHaveLength(1);
    expect(pyRes.generatedFiles[0].svgMarkup).toContain('<svg');

    // Verify bundled R runtime with ggplot2 + ggrepel + ggsci + svglite
    expect(rt.rscript).not.toBeNull();
    expect(rt.rscript!.packages).toContain('ggplot2');
    expect(rt.rscript!.packages).toContain('svglite');
    const degPosix = deg.path.replaceAll('\\', '/');
    const rVolcanoCode = `
suppressPackageStartupMessages({
  library(ggplot2)
  library(ggrepel)
  library(ggsci)
  library(svglite)
})
df <- read.csv(${JSON.stringify(degPosix)})
df$negLogP <- -log10(pmax(df$padj, 1e-300))
df$group <- ifelse(df$padj < 0.05 & df$log2FoldChange >= 1, 'Up', ifelse(df$padj < 0.05 & df$log2FoldChange <= -1, 'Down', 'NS'))
p <- ggplot(df, aes(log2FoldChange, negLogP, color = group)) +
  geom_point(size = 1.6, alpha = 0.85) +
  scale_color_npg() +
  theme_classic(base_size = 10) +
  labs(title = 'R Volcano Smoke Test')
svglite::svglite('volcano_r.svg', width = 5, height = 4)
print(p)
dev.off()
cat('R_VOLCANO_ROWS=', nrow(df), '\\n', sep = '')
`;
    const rRes = await executeLocalPlotScript({ language: 'r', code: rVolcanoCode });
    expect(rRes.ok).toBe(true);
    expect(rRes.stdout).toContain('R_VOLCANO_ROWS=180');
    expect(rRes.generatedFiles).toHaveLength(1);
    expect(rRes.generatedFiles[0].svgMarkup).toContain('<svg');

    // Verify automatic fine-grained multi-layer decomposition on R svglite SVG
    const rLayers = decomposeSvgToCanvasLayers(rRes.generatedFiles[0].svgMarkup!, {
      title: 'R 火山图',
      originX: 40,
      originY: 40,
      targetWidth: 600,
      targetHeight: 460,
      startZIndex: 1,
    });
    expect(rLayers).not.toBeNull();
    expect(rLayers!.length).toBeGreaterThanOrEqual(10);
    // 独立横纵坐标轴线、按颜色分组的点组、以及全部可编辑刻度/标题文本
    expect(rLayers!.some(l => l.kind === 'svg' && l.name.includes('X轴'))).toBe(true);
    expect(rLayers!.some(l => l.kind === 'svg' && l.name.includes('Y轴'))).toBe(true);
    const rPointGroup = rLayers!.find(l => l.kind === 'svg' && l.name.includes('点组'));
    expect(rPointGroup).toBeDefined();
    expect(rLayers!.some(l => l.kind === 'text' && l.text.includes('R Volcano Smoke Test'))).toBe(true);
    expect(rLayers!.some(l => l.kind === 'text' && l.text === 'log2FoldChange')).toBe(true);
    expect(rLayers!.some(l => l.kind === 'text' && l.name.startsWith('X刻度：'))).toBe(true);
    expect(rLayers!.some(l => l.kind === 'text' && l.name.startsWith('Y刻度：'))).toBe(true);

    // 验证原子级二次拆散：可将 180 点点组进一步拆散为每个独立可移动单点
    const atomicPoints = decomposeSvgToCanvasLayers(
      (rPointGroup as { svgMarkup: string }).svgMarkup,
      {
        title: rPointGroup!.name,
        originX: rPointGroup!.x,
        originY: rPointGroup!.y,
        targetWidth: rPointGroup!.width,
        targetHeight: rPointGroup!.height,
        startZIndex: 10,
        groupId: rPointGroup!.groupId,
        granularity: 'atomic',
      },
    );
    expect(atomicPoints).not.toBeNull();
    expect(atomicPoints!.length).toBeGreaterThanOrEqual(10);
    expect(atomicPoints!.every(p => p.kind === 'svg' && p.name.startsWith('数据点'))).toBe(true);

    // Verify automatic fine-grained decomposition on 2-panel matplotlib SVG
    // (X/Y axes, every single scatter dot, every single bar block, legend, all ticks & labels!)
    const mplMultiCode = `
import matplotlib.pyplot as plt
fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(8, 3.6))
ax1.scatter([1, 2, 3], [2, 4, 1], color='#E64B35', label='Up')
ax1.axhline(2.5, ls='--', color='#64748B')
ax1.set_title('Volcano Panel')
ax1.set_xlabel('log2FC')
ax1.set_ylabel('-log10P')
ax1.annotate('TP53', (2, 4), xytext=(2.2, 3.7))
ax1.legend()
ax2.bar(['Ctrl', 'Treat'], [3, 6], color=['#3C5488', '#00A087'])
ax2.set_title('MA Panel')
fig.suptitle('Composite DEG Figure')
fig.savefig('multi_panel.svg', bbox_inches='tight', facecolor='white')
`;
    const mplMultiRes = await executeLocalPlotScript({ language: 'python', code: mplMultiCode, journalStyle: 'nature' });
    expect(mplMultiRes.ok).toBe(true);
    const mplLayers = decomposeSvgToCanvasLayers(mplMultiRes.generatedFiles[0].svgMarkup!, {
      title: '双子图',
      originX: 40,
      originY: 40,
      targetWidth: 1000,
      targetHeight: 500,
      startZIndex: 1,
    });
    expect(mplLayers).not.toBeNull();
    const svgParts = mplLayers!.filter(l => l.kind === 'svg');
    const textLayers = mplLayers!.filter(l => l.kind === 'text');
    // 独立横纵坐标轴线、3 个逐点散点、2 个逐块柱子、参考线与图例
    expect(svgParts.some(s => s.name.includes('X轴'))).toBe(true);
    expect(svgParts.some(s => s.name.includes('Y轴'))).toBe(true);
    expect(svgParts.filter(s => s.name.includes('数据点')).length).toBeGreaterThanOrEqual(3);
    expect(svgParts.filter(s => s.name.includes('小块')).length).toBeGreaterThanOrEqual(2);
    expect(svgParts.some(s => s.name.includes('线条'))).toBe(true);
    expect(svgParts.some(s => s.name.includes('图例'))).toBe(true);
    // Editable texts include main title, panel titles, gene label TP53, axis labels, legend text & X/Y tick labels!
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'Composite DEG Figure')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'TP53')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'Volcano Panel')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'MA Panel')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'Ctrl')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'Treat')).toBe(true);
    expect(textLayers.some(t => t.kind === 'text' && t.text === 'Up')).toBe(true);
    // All layers share the same groupId for optional whole-group selection
    const groupIds = new Set(mplLayers!.map(l => l.groupId));
    expect(groupIds.size).toBe(1);

    const jsCode = `
const rows = _tracePlot.readTable(${JSON.stringify(deg.path)});
const pts = rows.slice(0, 40).map((r, i) => \`<circle cx="\${40 + (i % 10) * 28}" cy="\${40 + Math.floor(i / 10) * 30}" r="4" fill="#E64B35"/>\`).join('');
_tracePlot.saveSvg('volcano_js.svg', \`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 200" width="360" height="200"><rect width="360" height="200" fill="#fff"/>\${pts}</svg>\`);
console.log('ROWS=' + rows.length);
`;
    const jsRes = await executeLocalPlotScript({ language: 'javascript', code: jsCode });
    expect(jsRes.ok).toBe(true);
    expect(jsRes.stdout).toContain('ROWS=180');
    expect(jsRes.generatedFiles).toHaveLength(1);
    expect(jsRes.generatedFiles[0].svgMarkup).toContain('<circle');
  });
});

describe('Figure Studio project and execution routes', () => {
  const app = express();
  const server = http.createServer(app);
  const projectFile = path.join(figureStudioRoot(), 'projects.json');
  const exec = vi.fn<generator.ClusterExecContext['execDetailed']>();
  const cluster: generator.ClusterExecContext = {
    sessionId: 'current', label: 'test', execDetailed: exec,
    getSftp: async () => { throw new Error('unexpected SFTP request'); },
  };
  let base: string;

  beforeAll(async () => {
    app.use(express.json());
    registerFigureStudioRoutes(app, {
      getFallbackAiProfile: () => null,
      resolveCluster: req => req.body?.sessionId === 'current' ? cluster : null,
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/api/figure-studio`;
  });

  beforeEach(() => {
    expect(path.dirname(DATA_ROOT)).toBe(os.tmpdir());
    expect(path.basename(DATA_ROOT)).toMatch(/^trace-figure-test-/);
    fs.rmSync(projectFile, { force: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    exec.mockReset();
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function request(method: string, route: string, body?: unknown) {
    const response = await fetch(base + route, {
      method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  it('rejects a stale simultaneous edit, stale deletion and late save after deletion', async () => {
    const { body: { project } } = await request('POST', '/projects', {});
    expect(loadFigureProjects()).toEqual([project]);
    const url = '/projects/' + project.id;
    const version = project.updatedAt;
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(version));
    const saves = await Promise.all(['A', 'B'].map(name =>
      request('PUT', url, { project: { ...project, name }, expectedUpdatedAt: version })));
    const winner = saves.find(s => s.status === 200)!.body.project;
    expect(Date.parse(winner.updatedAt)).toBeGreaterThan(Date.parse(version));
    const conflict = { status: 409, body: { code: 'figure_project_conflict', project: winner } };
    expect(saves.find(s => s.status === 409)).toMatchObject(conflict);
    expect(await request('DELETE', url + '?expectedUpdatedAt=' + version)).toMatchObject(conflict);
    expect(loadFigureProjects()).toEqual([winner]);
    expect((await request('DELETE', url + '?expectedUpdatedAt=' + winner.updatedAt)).status).toBe(200);
    expect(await request('PUT', url, { project, expectedUpdatedAt: winner.updatedAt }))
      .toMatchObject({ status: 409, body: { code: 'figure_project_conflict', project: null } });
    expect(loadFigureProjects().some(p => p.id === project.id)).toBe(false);
  });

  it('keeps 2.0.1 writes compatible, protects create-only writes and rejects incomplete drafts', async () => {
    const project = createDefaultFigureProject();
    const url = '/projects/' + project.id;
    const create = () => request('PUT', url, { project, expectedUpdatedAt: null });
    expect((await create()).status).toBe(200);
    expect((await create()).status).toBe(409);
    expect((await request('PUT', url, { project: { ...project, name: 'legacy' } })).status).toBe(200);
    expect((await request('PUT', url, { project: { id: project.id } })).status).toBe(400);
    expect((await request('PUT', url, { project, expectedUpdatedAt: 0 })).status).toBe(400);
    expect((await request('DELETE', url + '?expectedUpdatedAt=')).status).toBe(400);
    expect(loadFigureProjects()[0].name).toBe('legacy');
    expect((await request('DELETE', url)).status).toBe(200);
  });

  it('retains all old projects beyond the previous 40-project truncation limit', () => {
    const previous = Array.from({ length: 40 }, (_, i) => createDefaultFigureProject('project-' + i));
    saveFigureProjects(previous);
    const created = upsertFigureProject(createDefaultFigureProject('new'), null);
    expect(loadFigureProjects()).toEqual([created, ...previous]);
  });

  it.each(['{"broken":', '{}', '[null]'])('does not overwrite corrupt projects.json (%s)', async raw => {
    fs.writeFileSync(projectFile, raw);
    for (const method of ['GET', 'POST']) {
      expect(await request(method, '/projects')).toMatchObject({
        status: 500, body: { code: 'figure_project_storage' },
      });
    }
    expect(fs.readFileSync(projectFile, 'utf8')).toBe(raw);
  });

  it('keeps the previous project and cleans temporary files after a failed atomic replacement', () => {
    const [original] = loadFigureProjects();
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => { throw new Error('disk busy'); });
    expect(() => upsertFigureProject({ ...original, name: 'new' })).toThrow('disk busy');
    expect(loadFigureProjects()).toEqual([original]);
    expect(fs.readdirSync(figureStudioRoot()).filter(name => name.endsWith('.tmp'))).toEqual([]);
  });

  it('cleans image upload staging files and refuses invalid SVG rather than publishing it', async () => {
    const before = fs.readdirSync(figureUploadsDir());
    const count = fs.readdirSync(figureAssetsDir()).length;
    for (const [text, status] of [['bad file', 400], ['<svg><path/></svg>', 200]] as const) {
      const body = new FormData();
      body.set('file', new Blob([text], { type: 'image/svg+xml' }), 'chart.svg');
      const response = await fetch(base + '/upload-local', { method: 'POST', body });
      expect(response.status).toBe(status);
      await response.json();
      expect(fs.readdirSync(figureUploadsDir())).toEqual(before);
    }
    expect(fs.readdirSync(figureAssetsDir())).toHaveLength(count + 1);
  });

  const chat = {
    profile: { provider: 'openai', model: 'mock', apiKey: 'test' },
    messages: [{ role: 'user', content: 'plot' }],
  };

  it('rejects expired sessions and mismatched datasets before invoking AI or cluster tools', async () => {
    const run = vi.spyOn(generator, 'runFigureStudioChat').mockResolvedValue();
    const dataSources = [{ source: 'cluster', sessionId: 'other', path: '/matrix.csv', name: 'matrix' }];
    expect(await request('POST', '/chat/stream', { ...chat, sessionId: 'expired' }))
      .toMatchObject({ status: 400, body: { error: expect.stringContaining('集群') } });
    for (const route of ['/chat/stream', '/run-script']) {
      const result = await request('POST', route, {
        ...chat, sessionId: 'current', executedOn: 'cluster', code: 'print(1)', dataSources,
      });
      expect(result).toMatchObject({ status: 400, body: { error: expect.stringContaining('matrix') } });
    }
    expect(run).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  it('streams local manual skills with an SSE heartbeat and clears the timer at completion', async () => {
    const timer = vi.spyOn(globalThis, 'setInterval');
    const clear = vi.spyOn(globalThis, 'clearInterval');
    const run = vi.spyOn(generator, 'runFigureStudioChat').mockImplementation(async opts => {
      const heartbeat = timer.mock.calls.find(([, delay]) => delay === 15_000);
      (heartbeat![0] as () => void)();
      opts.onEvent({ type: 'done', content: 'ok' });
    });
    const selectedSkillIds = ['bioviz:volcano-and-ma-plots'];
    const res = await fetch(base + '/chat/stream', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...chat, sessionId: 'local-workbench', selectedSkillIds }),
    });
    const text = await res.text();
    expect(text).toContain(': keep-alive\n\n');
    expect(text).toContain('"type":"done"');
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ selectedSkillIds, cluster: null }));
    const index = timer.mock.calls.findIndex(([, delay]) => delay === 15_000);
    expect(clear).toHaveBeenCalledWith(timer.mock.results[index].value);
  });

  it('rejects missing remote files and reads a bounded preview for a valid cluster file', async () => {
    const attach = () => request('POST', '/attach-cluster-file', { sessionId: 'current', path: '/matrix.csv' });
    exec.mockResolvedValueOnce({ stdout: '---HEAD---\n', exitCode: 1, stderr: 'missing' });
    expect((await attach()).status).toBe(404);
    exec.mockResolvedValueOnce({ stdout: '32\na,b\n1,2\n', exitCode: 0, stderr: '' });
    const result = await attach();
    expect(result).toMatchObject({
      status: 200, body: { dataset: { size: 32, sessionId: 'current', columns: ['a', 'b'] } },
    });
    expect(result.body.dataset.rowCountHint).toBeUndefined();
    expect(exec.mock.calls[1][0]).toContain('head -c 16384 --');
  });

  it('signals a running script on HTTP disconnect without waiting for it to finish', async () => {
    const controller = new AbortController();
    let notifyAbort: () => void;
    const aborted = new Promise<void>(resolve => { notifyAbort = resolve; });
    vi.spyOn(generator, 'executeLocalPlotScript').mockImplementation(async ({ signal }) => {
      signal!.addEventListener('abort', notifyAbort, { once: true });
      controller.abort();
      await aborted;
      throw new Error('cancelled');
    });
    await expect(fetch(base + '/run-script', {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
      body: JSON.stringify({ executedOn: 'local', code: 'print(1)' }),
    })).rejects.toThrow();
    await aborted;
  });

  it('does not run cancelled jobs or collect partial results when SSH execution fails', async () => {
    const params = { cluster, language: 'python' as const, code: 'print(1)' };
    const controller = new AbortController();
    controller.abort();
    await expect(generator.executeClusterPlotScript({ ...params, signal: controller.signal })).rejects.toThrow();
    expect(exec).not.toHaveBeenCalled();
    exec.mockRejectedValueOnce(new Error('disconnected')).mockResolvedValue({ stdout: '', stderr: '', exitCode: 0 });
    await expect(generator.executeClusterPlotScript(params)).rejects.toThrow('disconnected');
    expect(exec).toHaveBeenCalledTimes(2);
    expect(exec.mock.calls[0][0]).toContain('if command -v python3');
    expect(exec.mock.calls[1][0]).toMatch(/^rm -rf \/tmp\/trace_fig_/);
  });
});
