---
name: scientific-plotting-gene-protein-domain-schematic
title: 基因结构与蛋白结构域示意图
titleEn: Gene Exon-Intron & Protein Domain Schematic
category: genomics-network
mode: schematic
tags: [基因结构, 外显子, 内含子, 蛋白结构域, SNP突变位点, CRISPR靶点]
tools: [emit_canvas_components, run_local_plot_script, svg]
examplePrompt: 绘制目标基因的外显子-内含子结构图及下方对应的蛋白功能结构域示意图，标出启动子区、5'/3' UTR、关键 SNP 错义突变位点与 CRISPR 编辑靶点，每个结构模块和标注作为独立可移动组件。
accentColor: "#D97706"
description: Draw publication-grade gene exon-intron structures (UTR, CDS, introns, promoters, SNP/InDel/CRISPR markers) paired with protein functional domain maps using modular SVG components or Python matplotlib patches.
---

# 基因结构与蛋白结构域示意图规范

## 适用场景
- 候选基因定位（QTL/GWAS 精细定位）中的基因结构、单倍型变异位点与编码区突变展示
- 蛋白激酶/转录因子/抗病蛋白（NLR: CC-NB-ARC-LRR）功能结构域与保守基序展示
- CRISPR/Cas9 敲除或碱基编辑靶点位置示意图

## 视觉规范
1. **基因结构轨道（Gene Track）**：
   - `5' UTR / 3' UTR`：浅灰/浅蓝较窄矩形；`CDS / Exon`：深色主色圆角矩形；`Intron`：细实线或折线连接；转录方向在 5' 端用弯曲启动子箭头清晰标出。
   - 变异位点（SNP / InDel / CRISPR sgRNA）：在轨道上方用棒棒糖标记（细竖线 + 彩色圆点 + 碱基变化如 `C→T, p.R245H`），自动错开高度防重叠。
2. **蛋白结构域轨道（Protein Domain Track）**：
   - 灰色细长骨架代表完整氨基酸长度（标注 `1 aa` 至 `N aa` 比例尺）；各功能结构域（如 `Kinase`、`LRR`、`DBD`、`TM`）用高区分度圆角彩块绘制并在内部或下方标注起止位点。
3. **双模式支持**：
   - 有真实 GFF3/BED/CSV 坐标表时：调用 Python 脚本按精确碱基/氨基酸比例尺生成矢量 SVG。
   - 概念性或论文展示模式图：调用 `emit_canvas_components` 拆分为基因轨道、突变棒棒糖标注、蛋白结构域与图例，方便在画板上自由微调位置与标签文字。
