---
name: scientific-plotting-experimental-workflow-flowchart
title: 实验设计与生信技术路线图
titleEn: Experimental Design & Bioinformatics Pipeline Flowchart
category: graphical-abstract
mode: schematic
tags: [技术路线图, 实验流程, Protocol, 流程图, 基金标书]
tools: [emit_canvas_components, svg]
examplePrompt: 绘制一张横向四阶段多组学实验与生信分析技术路线图：阶段1样本采集与建库测序，阶段2质控比对与定量，阶段3差异分析与富集筛选，阶段4分子实验验证，各步骤卡片与流程箭头均可自由移动。
accentColor: "#0891B2"
description: Create crisp, publication-ready experimental protocols, study designs, and bioinformatics analysis workflow flowcharts composed of movable modular step cards, phase swimlanes, icons, and directional arrows.
---

# 实验设计与生信技术路线图规范

## 适用场景
- 论文 Figure 1A 总体实验设计示意图
- 国家自然科学基金（NSFC）申请书技术路线图
- 生信分析流水线（RNA-seq / scRNA-seq / WGS / ChIP-seq / 宏基因组）方法流程图

## 布局与视觉规范
1. **泳道 / 分阶段结构**：
   - 将流程清晰拆分为 3–5 个大阶段（如 `Step 1 样本构建` → `Step 2 组学测序` → `Step 3 生信挖掘` → `Step 4 功能验证`）。
   - 每个阶段用浅色圆角泳道容器（`shape: rounded`）包裹，顶部配编号徽章（`isPanelBadge: true`）与阶段标题。
2. **节点卡片简洁清晰**：
   - 每个操作子步骤使用独立白底圆角卡片或精细 `svg` 卡片（含 1 个标题行 + 1–2 个关键参数/工具名，如 `fastp QC`、`STAR Align`、`DESeq2 |log2FC|>1`）。
   - 关键质量控制节点（QC Gate）使用醒目的琥珀色/绿色徽章或菱形决策框标出。
3. **动线与对齐**：
   - 同一阶段内采用严格左对齐或居中对齐，阶段间使用等长水平箭头（`arrow`）串联；分支与汇合路径使用清晰的折线或柔和曲线箭头（`curved: true`），避免交叉穿线。
4. **独立可编辑**：
   - 通过 `emit_canvas_components` 输出所有泳道、步骤卡片、图标、箭头与注释，让用户在画板上随时增删步骤、调整间距或修改工具名称。
