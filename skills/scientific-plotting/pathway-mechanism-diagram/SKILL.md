---
name: scientific-plotting-pathway-mechanism-diagram
title: 分子信号通路与细胞机制图
titleEn: Signaling Pathway & Cellular Mechanism
category: graphical-abstract
mode: schematic
tags: [信号通路, 作用机制, 细胞膜, 转录调控, 激活抑制箭头, Cell Press]
tools: [emit_canvas_components, svg]
examplePrompt: 绘制一张细胞信号通路机制图：上方为胞外配体结合跨膜受体，经细胞质内激酶磷酸化级联传导，进入细胞核激活下游靶基因转录；同时展示抑制剂对激酶的阻断（T型抑制箭头），所有元件独立可拖动。
accentColor: "#7C3AED"
description: Build modular cell signaling pathway and molecular mechanism diagrams with extracellular space, lipid bilayer membrane, receptors, phosphorylation cascades, nucleus, transcription factors, and activation/inhibition arrows as movable canvas elements.
---

# 分子信号通路与细胞作用机制图规范

## 适用场景
- 细胞信号转导通路（MAPK、PI3K-AKT、JAK-STAT、Wnt、植物激素 ABA/生长素/水杨酸通路等）
- 药物靶点作用机制、CRISPR 基因编辑原理、免疫微环境细胞互作示意图

## 空间分区标准（自上而下经典细胞解剖布局）
1. **胞外区（Extracellular Space，顶部 0%–20%）**：浅蓝/浅灰透明区，放置配体、激素、细胞因子、药物分子或病原效应蛋白。
2. **细胞膜（Plasma Membrane，20%–28%）**：使用 `shape: membrane` 或自定义矢量磷脂双分子层 `svg` 组件横贯画布，在膜上嵌入跨膜受体（RTK、GPCR、离子通道）独立组件。
3. **细胞质（Cytoplasm，28%–68%）**：放置信号转导激酶、泛素化复合体、线粒体/内质网（`icon` 或 `svg`），用带 `P`（磷酸化）或 `Ub`（泛素化）修饰徽章的独立组件标注。
4. **细胞核（Nucleus，68%–95%）**：底部大圆角虚线框或半椭圆细胞核容器，内部放置入核转录因子、DNA 双螺旋与启动子箭头（激活靶基因表达）。

## 生物学箭头语义约定（必须严格遵守）
- **激活 / 促进 / 磷酸化**：实线正箭头 `headStyle: "arrow"`，主色调（如 `#2563EB` 或 `#00A087`）
- **抑制 / 阻断 / 降解**：实线 T 型平头阻断线 `headStyle: "tbar"`，警示红（如 `#E64B35` 或 `#DC2626`）
- **间接调控 / 核转位**：虚线正箭头 `dashed: true, headStyle: "arrow"`
- **蛋白互作 / 复合物结合**：双向箭头 `headStyle: "double"` 或端点圆点 `headStyle: "dot"`

## 模块化输出要求（Nature / Cell / BioRender 级精绘）
- 严禁画成统一矩形方框连线的“PPT 流程图”；请使用柔和线性渐变立体感的自定义矢量 `svg` 绘制受体、蛋白激酶、复合物、磷酸化徽章 `P`、DNA 启动子等真实生物形态，并使用语义化 `<g id="...">` 分组。
- 所有蛋白名、区室名、修饰标签与结论文字必须作为独立的 `text` 图层输出（基因名斜体、蛋白名正体），配合独立可拖动的细胞区室背景、磷脂双分子层与 `arrow`/`tbar` 调控箭头，确保每个分子小块、箭头与文字都能自由拖动、改色与双击修改。
