---
name: scientific-plotting-survival-kaplan-meier
title: Kaplan-Meier 生存曲线与风险表
titleEn: Kaplan-Meier Survival Curve & Risk Table
category: differential-stats
mode: data-plot
tags: [生存分析, Kaplan-Meier, 风险表, Log-rank, Cox森林图, Lancet, NEJM]
tools: [run_local_plot_script, run_cluster_plot_script, inspect_dataset]
examplePrompt: 根据我的临床随访数据（包含 time、event、group 列）绘制 Lancet 风格的 Kaplan-Meier 生存曲线，包含 95% 置信区间阴影、删失竖线标记、Log-rank P 值标注以及底部 Number at Risk 风险表。
accentColor: "#DC2626"
description: Plot publication-ready Kaplan-Meier survival curves with 95% confidence intervals, censor tick marks, log-rank p-value, hazard ratio annotation, and aligned Number-at-Risk table following Lancet/NEJM/JCO conventions.
---

# Kaplan-Meier 生存曲线与风险表绘制规范

## 适用场景
- 肿瘤预后分析、生物标志物高低表达分组生存对比（OS / PFS / DFS / RFS）
- 临床随机对照试验（RCT）随访结局与多因素 Cox 回归森林图

## 医学顶刊（Lancet / NEJM / JCO）核心要求
1. **双联图对齐布局（GridSpec）**：
   - 主图（占高度 75%）：阶梯状生存曲线（`where='post'`），展示 95% 置信区间半透明带、删失点小竖线（`+` 或 `|` 标记）、中位生存期参考虚线。
   - 风险表（占高度 25%）：与主图严格共享 `xlim` 和时间刻度，按分组逐行列出每个时间点的 `Number at risk`（在险人数），无边框简洁排版。
2. **统计量完备性**：
   - 在主图左下角或右上角空白处清晰标注 `Log-rank P = ...`（极小值用 `P < 0.0001`）、`HR = x.xx (95% CI: x.xx–x.xx)` 以及各组样本量 `n`。
   - 若本机未安装 `lifelines`，可用纯 `numpy`/`scipy` 精确实现 Greenwood 公式计算 Kaplan-Meier 生存率、95% CI 与 Mantel-Haenszel Log-rank 检验，绝不因缺包报错中断绘图！
3. **配色与导出**：优先采用 Lancet / NPG 蓝红对比色（`#00468B` vs `#ED0000`），输出矢量 `.svg`（`svg.fonttype = 'none'`）与 300 DPI `.png`。
