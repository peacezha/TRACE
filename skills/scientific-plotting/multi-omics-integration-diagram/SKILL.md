---
name: scientific-plotting-multi-omics-integration-diagram
title: 多组学整合与空间组学概念图
titleEn: Multi-Omics Integration & Spatial Omics Diagram
category: graphical-abstract
mode: schematic
tags: [多组学, 基因组, 转录组, 蛋白组, 代谢组, 空间转录组, 概念图]
tools: [emit_canvas_components, svg]
examplePrompt: 绘制一张多组学整合分析概念示意图：左侧垂直叠层展示基因组(WGS)、转录组(RNA-seq)、蛋白组与代谢组四层数据，中间汇聚至多模态整合模型，右侧输出关键生物标志物与调控网络，各层级组件独立可拖动。
accentColor: "#0EA5E9"
description: Design layered multi-omics (genomics, epigenomics, transcriptomics, proteomics, metabolomics, spatial omics) integration concept figures with modular movable layers, icons, and convergence arrows.
---

# 多组学整合与空间组学概念图规范

## 适用场景
- 多组学联合研究（Multi-Omics）论文总览图、Nature Genetics / Nature Communications Figure 1 概览
- 空间转录组 / 单细胞多组学（scRNA + scATAC + 空间切片）联合分析框架图

## 视觉分层设计
1. **等距/平行数据叠层（Omics Layers）**：
   - 每个组学层作为独立的 `svg` 或圆角卡片组件垂直/斜向排列，配以鲜明识别色与微缩视觉符号（DNA 双螺旋、表达热图缩略块、蛋白结构域、代谢小分子网络）。
   - 建议每层注明样本量与检测指标数（如 `n = 120 · 28,450 genes`）。
2. **汇聚整合核心（Integration Engine）**：
   - 中央模块清晰展示整合算法/策略（如 WGCNA / MOFA+ / 多模态图神经网络 / eQTL-pQTL 共定位），使用多条汇聚箭头连接左侧各组学层。
3. **生物学产出（Downstream Discovery）**：
   - 右侧独立展示 2–3 项核心产出卡片（如分子分型亚群、核心驱动靶点、预后预测模型），每项均为独立可拖拽组件。
