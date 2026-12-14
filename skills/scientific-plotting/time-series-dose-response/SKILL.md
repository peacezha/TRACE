---
name: scientific-plotting-time-series-dose-response
title: 时间序列误差带与剂量效应曲线
titleEn: Time-Series Ribbon & Dose-Response Curve
category: differential-stats
mode: data-plot
tags: [时间序列, 生长曲线, 误差带, IC50, 剂量效应, Mean±SD, matplotlib]
tools: [run_local_plot_script, run_cluster_plot_script, inspect_dataset]
examplePrompt: 使用我的实验测量表绘制 Nature 风格的多组时间序列折线图，展示各组 Mean ± SEM 阴影误差带与数据点标记，并标注组间显著性差异，导出高清矢量 SVG 到画板。
accentColor: "#E64B35"
description: Generate publication-quality longitudinal time-series curves with Mean ± SD/SEM shaded ribbons, individual replicate overlays, and 4-parameter logistic (4PL) dose-response IC50/EC50 curves.
---

# 时间序列误差带与剂量效应曲线绘制规范

## 适用场景
- 细胞增殖 / 肿瘤体积生长曲线 / 植物胁迫响应时间进程（0h, 6h, 12h, 24h, 48h）
- 药物梯度浓度抑制率与四参数逻辑回归（4PL）IC50 / EC50 拟合曲线

## 绘图核心规范
1. **明确误差定义**：必须在图注或副标题中标明误差条/阴影带含义（`Mean ± SD` 或 `Mean ± SEM`，以及每组生物学重复数 `n`）。
2. **视觉区分双通道**：同时使用不同颜色 + 不同点形（`o`, `s`, `^`, `D`），确保黑白打印或色盲读者也能无障碍分辨各实验组。
3. **剂量效应对数轴**：横轴浓度使用对数刻度（`xscale('log')`），使用 `scipy.optimize.curve_fit` 拟合四参数曲线，并在半数效应线（50%）处绘制虚线辅助线与 `IC50` 精确数值标注。
4. **出版级输出**：关闭上方与右侧坐标轴线，字体统一 sans-serif，同时导出 `.svg`（`svg.fonttype='none'`）和 `300 DPI` `.png`。
