---
name: scientific-plotting-graphical-abstract-toc
title: 论文图形摘要与 TOC 图
titleEn: Graphical Abstract & TOC Figure
category: graphical-abstract
mode: schematic
tags: [Graphical Abstract, TOC, 图形摘要, 矢量插图, Cell, ACS, Nature]
tools: [emit_canvas_components, svg]
examplePrompt: 为我的论文绘制一张 16:9 的图形摘要（Graphical Abstract）：左侧是样本处理与单细胞测序，中间是核心调控通路激活，右侧是表型改善与关键结论，每个模块作为独立可移动组件排布在画板上。
accentColor: "#2563EB"
description: Design publication-grade Graphical Abstracts and Table-of-Contents (TOC) figures for Nature, Cell, ACS, RSC, and Wiley journals using modular, individually movable vector canvas components.
---

# 论文图形摘要与期刊 TOC 图设计规范（Graphical Abstract / TOC）

## 适用场景
- 论文投稿所需的 **Graphical Abstract（图形摘要）** 与 **TOC（Table of Contents）** 目录图
- 基金申请书核心科学假设总览图、学术海报主视觉图、组会汇报封面图

## 核心设计原则（顶刊视觉规范）
1. **阅读动线明确**：严格遵循 **从左到右（Left-to-Right）** 或 **从上到下（Top-to-Bottom）** 的 3 阶段叙事结构：`[输入/处理/科学问题] → [核心分子机制/技术方法] → [关键表型/定量发现/应用价值]`。
2. **组件化拆分（可自由拖动编辑）**：
   - **严禁把整张图硬编码成一张无法拆分的单体大图**！
   - 必须通过 `emit_canvas_components` 将每个功能区、每个生物图标、每条连接箭头、每个标题和结论标注拆分为 **6–16 个独立的可移动画板组件**（`shape` 分区底框 + `svg` 精细科研矢量图块 + `icon` 生物组件 + `arrow` 连接箭头 + `text` 标题/标注），让用户生成后可直接在画板上自由拖拽位置、缩放尺寸、双击改字、调整配色！
3. **色彩克制与层级清晰**：
   - 遵循当前选定的期刊配色主题（如 Nature NPG / Cell Press / Okabe-Ito），背景保持纯净白色 `#FFFFFF`，分区容器使用 8%–12% 低饱和度浅底色 + 1.5px 清晰描边。
   - 文字层级：主标题 `20–24px Bold`，分栏小标题 `14–16px Bold`，节点标注 `11–13px Regular`，避免长段落文字（每个标签控制在 2–6 个词以内）。
4. **标准画幅比例**：
   - Graphical Abstract 推荐 `1200×675`（16:9）；ACS/RSC TOC 推荐 `1080×600`。
   - 四周留白 ≥ `36px`，模块间距 `24–36px`，箭头端点与模块边缘保留 `6–10px` 呼吸间距，绝不遮挡文字。

## 推荐组件组合清单（杜绝廉价 AI 流程图感）
- **低饱和区室底框**（3 个 `shape: rounded` 或 `dashed-box`，极淡底色 `#F8FAFC`/`#F0F7FF`/`#FEF8F5` + `1px` 柔灰描边 `#CBD5E1`，容器本身不填冗长正文）
- **精致生物矢量插图模块**（3–6 个自定义 `svg`，带柔和 `<linearGradient>` 立体高光与 `#1E293B` `1.3px` 清晰轮廓线，内部按 `<g id="...">` 拆分每个分子亚基/小块）
- **克制的科研图标**（2–4 个 `icon` 作为辅助语境，不重复堆砌）
- **语义化箭头**（3–6 条 `arrow` 连接线：`arrow` 激活、`tbar` 红色抑制、`double` 双向互作，端点与图形保留 8px 呼吸间距）
- **完全独立的文字图层**（`text` 总标题、各阶段小标题、角标 `A/B/C` 与每个结构的简短 2–6 词标注，确保每处文字均可双击修改）
