---
name: scientific-plotting-journal-composite-layout
title: 顶刊多子图组合与 A/B/C 自动排版
titleEn: Multi-Panel Journal Composite & Auto-Layout
category: layout-styling
mode: layout
tags: [多子图排版, Panel A/B/C, Nature双栏, 300DPI, 对齐排版, 期刊规范]
tools: [update_canvas_layout, emit_canvas_components]
examplePrompt: 请帮我把当前画板上的所有子图按照 Nature 双栏（183mm）投稿规范重新整齐排版，统一对齐边缘与间距，并在每个子图左上角自动添加粗体 A、B、C、D 面板标签。
accentColor: "#3C5488"
description: Arrange, align, resize, and annotate multi-panel scientific figures on the canvas according to Nature, Science, and Cell print-column width, whitespace, typography, and bold panel badge (a/b/c or A/B/C) standards.
---

# 顶刊多子图组合排版规范（Nature / Science / Cell）

## 适用场景
- 将画板上已生成或上传的多张独立数据图（火山图、热图、富集图、机制图）组合为一幅完整的多子图论文主图（Main Figure）
- 自动统一对齐、等比缩放、规范间距并批量添加 `A / B / C / D`（Cell/Science 规范）或小写粗体 `a / b / c / d`（Nature 规范）面板标签

## 顶刊版式标准
1. **标准栏宽与画幅**：
   - Nature 单栏 `89 mm`（`760×680`）；双栏 `183 mm`（`1280×820`）
   - Cell / Science 整页多子图（`1120×1360`）
2. **面板标签规范**：
   - Nature：小写加粗无衬线字母 `a`, `b`, `c`, `d`（`18–20px Bold`，位于各子图左上角外沿或对齐基线）
   - Science / Cell / PNAS：大写加粗无衬线字母 `A`, `B`, `C`, `D`
3. **网格对齐原则**：
   - 保持画布四周统一边距（`32–40px`），子图之间统一槽宽（`24–28px`）。
   - 同行子图顶部基线严格对齐、高度一致；同列子图左边缘严格对齐。
   - 调用 `update_canvas_layout` 调整现有组件坐标与宽高，并用 `emit_canvas_components` 补充面板标签 `isPanelBadge: true` 与统一图题。
