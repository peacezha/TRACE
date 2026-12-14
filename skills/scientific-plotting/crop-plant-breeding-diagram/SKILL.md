---
name: scientific-plotting-crop-plant-breeding-diagram
title: 作物基因组与分子育种模式图
titleEn: Crop Genomics & Molecular Breeding Schematic
category: graphical-abstract
mode: schematic
tags: [作物育种, 小麦基因组, 抗病抗逆, 表型筛选, 分子设计育种, Molecular Plant]
tools: [emit_canvas_components, svg]
examplePrompt: 绘制一张小麦抗病分子设计育种模式图：从种质资源库与泛基因组 GWAS 挖掘关键抗病基因，经 CRISPR 精准编辑与回交转育，最终在田间获得抗条锈病高产新品系，各阶段元素作为独立可移动组件。
accentColor: "#16A34A"
description: Create agricultural science and plant biology figures (Molecular Plant, Plant Cell, Nature Plants style) covering crop phenotyping, pan-genome mining, GWAS/QTL cloning, gene editing, and molecular breeding workflows.
---

# 作物基因组与分子设计育种模式图规范

## 适用场景
- *Nature Plants*、*Molecular Plant*、*Plant Cell*、*Plant Biotechnology Journal* 等植物学与农学期刊模式图
- 小麦/水稻/玉米等作物种质资源、泛基因组挖掘、抗逆/抗病机制、产量性状解析与分子育种路线图

## 视觉规范
1. **农学自然学术配色**：以植物生态绿（`#16A34A` / `#52B788`）、麦穗金（`#D97706` / `#E9C46A`）、土壤褐（`#92400E`）与学术深蓝（`#1E3A8A`）为主，清新通透、避免荧光刺眼色。
2. **典型模块拆解**：
   - 种质/田间模块（麦穗/植株图标 + 群体规模标注）
   - 基因组与定位模块（染色体/QTL 峰/单倍型差异对比组件）
   - 分子机制或基因编辑模块（CRISPR / 蛋白互作 / 抗病反应）
   - 田间表型对比模块（WT 感病 vs 编辑株系抗病高产对比卡片）
3. 所有模块通过 `emit_canvas_components` 独立输出，方便科研人员自由拖放并结合真实 GWAS 曼哈顿图、表型箱线图组成完整 Figure。
