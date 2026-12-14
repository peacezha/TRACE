---
name: scientific-plotting-enrichment-bubble-dotplot
title: GO / KEGG 富集气泡图与棒棒糖图
titleEn: GO & KEGG Pathway Enrichment Bubble / Lollipop Plot
category: differential-stats
mode: data-plot
tags: [GO富集, KEGG通路, 气泡图, 棒棒糖图, DotPlot, matplotlib, ggplot2]
tools: [run_local_plot_script, run_cluster_plot_script, inspect_dataset]
examplePrompt: 使用我上传的富集分析结果表绘制 Nature 风格的 KEGG/GO 通路富集气泡图：横轴为 GeneRatio 或 RichFactor，纵轴按显著性排序展示 Top 15 通路，气泡大小映射基因数 Count，颜色映射 -log10(padj)，导出高清 SVG 到画板。
accentColor: "#00A087"
description: Generate publication-grade GO/KEGG/GSEA pathway enrichment bubble dotplots, lollipop charts, and bidirectional up/down enrichment barplots using Python matplotlib/seaborn or R ggplot2.
---

# GO / KEGG 通路富集气泡图与棒棒糖图绘制规范

## 适用场景
- GO（BP / CC / MF 分面）、KEGG、Reactome、GSEA 富集结果可视化
- 上调/下调通路双向对比柱状图（Diverging Barplot）与棒棒糖图（Lollipop Chart）

## 数据列自动识别约定
- 通路名称：`Description` / `Term` / `Pathway` / `pathway_name`
- 富集比例：`GeneRatio`（支持 `12/240` 分数字符串自动转为浮点数）、`RichFactor`、`FoldEnrichment`、`NES`
- 显著性：`p.adjust` / `padj` / `FDR` / `qvalue` / `pvalue`
- 基因数：`Count` / `gene_count` / `size`
- 分类/方向（可选）：`ONTOLOGY`（BP/CC/MF）、`Direction`（Up/Down）

## 出版级 Python 绘图要点（matplotlib）
1. **无头渲染与中英文兼容字体**：
   ```python
   import matplotlib
   matplotlib.use('Agg')
   import matplotlib.pyplot as plt
   plt.rcParams['font.sans-serif'] = ['Arial', 'Microsoft YaHei', 'SimHei', 'DejaVu Sans']
   plt.rcParams['axes.unicode_minus'] = False
   plt.rcParams['svg.fonttype'] = 'none'  # 导出可编辑矢量文字
   ```
2. **排序与文字换行**：按 `RichFactor` 或 `-log10(padj)` 升序排列（最显著条目位于顶部），长通路名在 38–45 字符处自动换行，避免 y 轴被挤压。
3. **视觉编码规范**：
   - 点大小（`s`）线性/平方根映射到 `Count`，并绘制清晰的大小图例（3 个代表值：min / mid / max）。
   - 点颜色使用感知均匀色带（`viridis_r` / `RdYlBu_r` / 期刊红蓝渐变）映射 `-log10(padj)`，附带独立 `colorbar`。
   - 去掉顶部和右侧边框（`spines['top'].set_visible(False)`），仅保留极浅水平虚线网格辅助对齐通路名。
4. **导出要求**：同时输出 `.svg`（优先挂载画板保持矢量清晰）与 `300 DPI` `.png`（`bbox_inches='tight', facecolor='white'`）。
