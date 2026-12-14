// TRACE Lab 组合图工坊核心数据模型、18 套顶刊生命科学/多组学组合构图蓝图、
// 轻量离线混合检索引擎（中英语义 + 拓扑找相似 + 本地参考图视觉签名匹配）与微型矢量线框渲染器。

import type { ArtboardConfig, JournalStyleId } from './figureStudio';

export type CompositeDiscipline =
  | 'multi-omics'
  | 'single-cell'
  | 'mechanism'
  | 'clinical'
  | 'crop-genomics'
  | 'method-benchmark';

export type CompositeVisualRole =
  | 'volcano'
  | 'heatmap'
  | 'umap'
  | 'dotplot'
  | 'violin'
  | 'bar'
  | 'survival'
  | 'forest'
  | 'manhattan'
  | 'pathway'
  | 'pipeline'
  | 'genome-track'
  | 'scatter'
  | 'roc'
  | 'tree'
  | 'spatial';

export type PanelBadgeStyle = 'upper' | 'lower' | 'paren' | 'numeric' | 'none';

export interface CompositeSlotSpec {
  id: string;
  label: string; // 'A', 'B', 'C'...
  title: string;
  role: CompositeVisualRole;
  /** 归一化布局矩形（0..1，相对内容安全区） */
  x: number;
  y: number;
  w: number;
  h: number;
  hint: string;
}

export interface CompositeBlueprint {
  id: string;
  title: string;
  titleEn: string;
  journal: string;
  journalStyle: JournalStyleId;
  discipline: CompositeDiscipline;
  narrativePattern: string;
  summary: string;
  widthMm: number;
  heightMm: number;
  artboard: ArtboardConfig;
  palette: string[];
  tags: string[];
  slots: CompositeSlotSpec[];
  /** 4x4 空间视觉密度指纹（用于与本地上传参考图的布局结构快速比对） */
  densityGrid?: number[];
}

export interface ImageVisualSignature {
  aspectRatio: number;
  /** 4x4 归一化墨水/前景密度网格（0..1） */
  densityGrid: number[];
  /** 提取的 5 个主导代表色（HEX） */
  palette: string[];
  /** 估计横向/纵向留白分割线数量，辅助判断子图布局 */
  estimatedCols: number;
  estimatedRows: number;
}

export interface CustomReferenceFigure {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  signature: ImageVisualSignature;
  createdAt: string;
}

export interface BlueprintMatchResult {
  blueprint: CompositeBlueprint;
  score: number;
  reasons: string[];
}

export const COMPOSITE_DISCIPLINE_LABELS: Record<CompositeDiscipline, { zh: string; en: string }> = {
  'multi-omics': { zh: '转录组与多组学', en: 'Transcriptomics & Multi-omics' },
  'single-cell': { zh: '单细胞与空间组学', en: 'Single-Cell & Spatial' },
  mechanism: { zh: '机制通路与图形摘要', en: 'Mechanism & Graphical Abstract' },
  clinical: { zh: '临床队列与生存分析', en: 'Clinical & Survival' },
  'crop-genomics': { zh: '作物遗传与 GWAS', en: 'Crop Genomics & GWAS' },
  'method-benchmark': { zh: '算法框架与消融对比', en: 'Method & Benchmark' },
};

export const COMPOSITE_ROLE_LABELS: Record<CompositeVisualRole, string> = {
  volcano: '火山图',
  heatmap: '聚类热图',
  umap: 'UMAP / t-SNE 降维',
  dotplot: '富集 / Marker 气泡图',
  violin: '小提琴 / 箱线图',
  bar: '分组柱状图',
  survival: 'KM 生存曲线',
  forest: '多因素森林图',
  manhattan: 'GWAS 曼哈顿图',
  pathway: '调控机制示意图',
  pipeline: '实验/算法流程图',
  'genome-track': '基因组轨道 / 精细定位',
  scatter: '相关性散点回归',
  roc: 'ROC / PR 评估曲线',
  tree: '系统发育 / 进化树',
  spatial: '空间表达 / 表型图谱',
};

export const COMPOSITE_JOURNAL_PRESETS: Array<{
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  artboard: ArtboardConfig;
}> = [
  {
    id: 'nature-double',
    label: 'Nature 双栏 (183×128 mm)',
    widthMm: 183,
    heightMm: 128,
    artboard: { presetId: 'nature-double', label: 'Nature 双栏组合图', width: 1200, height: 840, background: '#FFFFFF', dpi: 300 },
  },
  {
    id: 'cell-full',
    label: 'Cell 整页 (178×196 mm)',
    widthMm: 178,
    heightMm: 196,
    artboard: { presetId: 'cell-full', label: 'Cell 整页多面板图', width: 1160, height: 1280, background: '#FFFFFF', dpi: 300 },
  },
  {
    id: 'nature-single',
    label: 'Nature 单栏 (89×118 mm)',
    widthMm: 89,
    heightMm: 118,
    artboard: { presetId: 'nature-single', label: 'Nature 单栏纵向组合图', width: 720, height: 950, background: '#FFFFFF', dpi: 300 },
  },
  {
    id: 'ga-wide',
    label: '16:9 图形摘要 / 汇报',
    widthMm: 190,
    heightMm: 107,
    artboard: { presetId: 'ga-wide', label: '16:9 宽幅组合图', width: 1280, height: 720, background: '#FFFFFF', dpi: 300 },
  },
];

export const CURATED_COMPOSITE_PALETTES: Array<{ id: string; name: string; colors: string[] }> = [
  { id: 'npg', name: 'Nature (NPG)', colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'] },
  { id: 'cell', name: 'Cell Press', colors: ['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD'] },
  { id: 'science', name: 'Science (AAAS)', colors: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280'] },
  { id: 'lancet', name: 'Lancet 临床', colors: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F'] },
  { id: 'okabe', name: 'Okabe-Ito 色盲友好', colors: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00'] },
  { id: 'plant', name: 'Plant Cell 作物清雅', colors: ['#2E7D32', '#D97706', '#0284C7', '#9333EA', '#DC2626'] },
];

export const COMPOSITE_BLUEPRINTS: CompositeBlueprint[] = [
  {
    id: 'nature-deg-2x2',
    title: '转录组差异表达与功能验证四联图',
    titleEn: 'Bulk RNA-seq DEG + Enrichment + Heatmap + Validation (2×2)',
    journal: 'Nature',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '均衡 2×2 四面板',
    summary: '经典 RNA-seq 主图架构：左上火山图展示显著差异基因，右上聚类热图呈现样本分层，左下 GO/KEGG 富集气泡图，右下 RT-qPCR/表型箱线图验证。',
    widthMm: 183,
    heightMm: 132,
    artboard: { presetId: 'nature-double', label: 'Nature 双栏 2×2', width: 1200, height: 860, background: '#FFFFFF', dpi: 300 },
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
    tags: ['RNA-seq', '差异表达', '火山图', '热图', 'GO富集', 'KEGG', '四联图', '2x2', 'Nature', 'DEG', 'volcano', 'heatmap'],
    slots: [
      { id: 's-a', label: 'A', title: '差异表达火山图', role: 'volcano', x: 0, y: 0, w: 0.49, h: 0.48, hint: '突出 Top 差异基因标注与 |log2FC|/FDR 阈值虚线' },
      { id: 's-b', label: 'B', title: '核心基因分层聚类热图', role: 'heatmap', x: 0.51, y: 0, w: 0.49, h: 0.48, hint: '顶部样本分组注释条 + Z-score 连续双色标尺' },
      { id: 's-c', label: 'C', title: 'GO / KEGG 通路富集气泡图', role: 'dotplot', x: 0, y: 0.52, w: 0.49, h: 0.48, hint: '气泡大小映射 GeneCount，颜色映射 -log10(padj)' },
      { id: 's-d', label: 'D', title: '关键靶基因验证箱线图', role: 'violin', x: 0.51, y: 0.52, w: 0.49, h: 0.48, hint: '叠合原始散点与显著性星号括号' },
    ],
  },
  {
    id: 'cell-hero-mechanism-bottom-3',
    title: '顶栏机制模型 + 下方三联定量验证',
    titleEn: 'Top Full-Width Mechanism Hero + Bottom 3-Column Validation',
    journal: 'Cell',
    journalStyle: 'cell',
    discipline: 'mechanism',
    narrativePattern: '上宽下三（T 型叙事）',
    summary: 'Cell / Molecular Cell 高频压轴主图：顶部整行展示分子调控机制或信号级联模型，底部三列紧跟关键定量实验证据（表型、互作、统计验证）。',
    widthMm: 178,
    heightMm: 138,
    artboard: { presetId: 'cell-hero', label: 'Cell 机制+验证主图', width: 1200, height: 920, background: '#FFFFFF', dpi: 300 },
    palette: ['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD'],
    tags: ['机制图', '信号通路', 'Cell', '模型图', '定量验证', 'T型布局', 'pathway', 'mechanism', 'validation'],
    slots: [
      { id: 's-a', label: 'A', title: '核心调控机制与信号转导模型', role: 'pathway', x: 0, y: 0, w: 1, h: 0.46, hint: '从上游刺激、细胞膜受体到核内转录激活的横向因果流' },
      { id: 's-b', label: 'B', title: '关键靶标表达谱对比', role: 'bar', x: 0, y: 0.50, w: 0.32, h: 0.50, hint: '均值±SD 柱状图叠加单个生物学重复散点' },
      { id: 's-c', label: 'C', title: '表型定量分布验证', role: 'violin', x: 0.34, y: 0.50, w: 0.32, h: 0.50, hint: '野生型 vs 敲除/过表达组分布对比' },
      { id: 's-d', label: 'D', title: '上游-下游相关性回归', role: 'scatter', x: 0.68, y: 0.50, w: 0.32, h: 0.50, hint: '附带回归拟合线、95% 置信带与 Pearson R / P 值' },
    ],
  },
  {
    id: 'scrna-atlas-6panel',
    title: '单细胞图谱六面板整页全景（A–F）',
    titleEn: 'Single-Cell RNA-seq Atlas Full-Page 6-Panel Layout (A–F)',
    journal: 'Nature Biotechnology',
    journalStyle: 'nature',
    discipline: 'single-cell',
    narrativePattern: '非对称左主图 + 右侧多维拆解',
    summary: '单细胞测序论文核心 Figure 1/2 构图：左上大视野 UMAP 细胞分群图，右上样本来源比例与 QC，中排 Marker 气泡矩阵与拟时序轨迹，底排细胞通讯与通路热图。',
    widthMm: 183,
    heightMm: 205,
    artboard: { presetId: 'scrna-full', label: 'Nature Biotech 单细胞整页图', width: 1200, height: 1320, background: '#FFFFFF', dpi: 300 },
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#8491B4'],
    tags: ['单细胞', 'scRNA-seq', 'UMAP', 'Marker', '点图', '拟时序', '细胞通讯', '图谱', '6面板', 'single-cell', 'atlas'],
    slots: [
      { id: 's-a', label: 'A', title: '单细胞实验设计与采样流程', role: 'pipeline', x: 0, y: 0, w: 1, h: 0.17, hint: '横向样本采集 → 10x 建库 → 降维注释流程图' },
      { id: 's-b', label: 'B', title: '全细胞亚群 UMAP 聚类图谱', role: 'umap', x: 0, y: 0.20, w: 0.56, h: 0.38, hint: '主视觉焦点，直接亚群内标注，免除右侧冗长图例' },
      { id: 's-c', label: 'C', title: '各组细胞亚群比例堆叠图', role: 'bar', x: 0.58, y: 0.20, w: 0.42, h: 0.38, hint: '百分比堆叠柱状图对比对照组与处理组组成变化' },
      { id: 's-d', label: 'D', title: '亚群经典 Marker 气泡点图', role: 'dotplot', x: 0, y: 0.61, w: 0.60, h: 0.39, hint: '点大小=表达比例 Pct.Exp，颜色=平均表达 Avg.Exp' },
      { id: 's-e', label: 'E', title: '关键亚群特征基因小提琴图', role: 'violin', x: 0.62, y: 0.61, w: 0.38, h: 0.19, hint: '横向堆叠小提琴展示核心 marker 表达差异' },
      { id: 's-f', label: 'F', title: '细胞间配受体通讯热图', role: 'heatmap', x: 0.62, y: 0.82, w: 0.38, h: 0.18, hint: 'CellChat / CellPhoneDB 互作强度矩阵' },
    ],
  },
  {
    id: 'ng-gwas-finemap-4panel',
    title: '作物 GWAS 定位 + 精细定位 + 单倍型表型四联图',
    titleEn: 'Crop GWAS Manhattan + Regional Fine-Mapping + Haplotype Phenotype',
    journal: 'Nature Genetics',
    journalStyle: 'nature',
    discipline: 'crop-genomics',
    narrativePattern: '上长条全基因组扫描 + 下三联遗传解析',
    summary: '小麦、水稻、玉米、大豆遗传定位论文黄金构图：顶部宽幅 GWAS 曼哈顿图扫出显著位点，下方串联局部 LD 精细定位/基因结构轨道、优异单倍型表型分布与育种频率演化。',
    widthMm: 183,
    heightMm: 140,
    artboard: { presetId: 'ng-gwas', label: 'Nature Genetics GWAS 组合图', width: 1200, height: 920, background: '#FFFFFF', dpi: 300 },
    palette: ['#2E7D32', '#D97706', '#0284C7', '#9333EA', '#DC2626'],
    tags: ['GWAS', '曼哈顿图', '精细定位', '单倍型', 'QTL', '小麦', '水稻', '玉米', '作物遗传', 'manhattan', 'haplotype'],
    slots: [
      { id: 's-a', label: 'A', title: '全基因组 GWAS 曼哈顿图', role: 'manhattan', x: 0, y: 0, w: 0.72, h: 0.44, hint: '奇偶染色体交替深浅色，红虚线标 Bonferroni 阈值并点名主效峰' },
      { id: 's-b', label: 'B', title: 'GWAS Q-Q 统计校准图', role: 'scatter', x: 0.74, y: 0, w: 0.26, h: 0.44, hint: 'Expected vs Observed -log10(P) 验证群体结构校正' },
      { id: 's-c', label: 'C', title: '主效 QTL 区段 LD 块与候选基因结构', role: 'genome-track', x: 0, y: 0.48, w: 0.56, h: 0.52, hint: '上层局部关联峰 + 中层基因外显子结构 + 下层 LD 三角热图' },
      { id: 's-d', label: 'D', title: '候选基因单倍型表型比较', role: 'violin', x: 0.58, y: 0.48, w: 0.42, h: 0.52, hint: 'Hap1 vs Hap2 vs Hap3 粒重/株高/抗病表型箱线+散点' },
    ],
  },
  {
    id: 'lancet-clinical-cohort-4panel',
    title: '临床队列生存分析与多因素预后四联图',
    titleEn: 'Clinical Cohort Flow + KM Survival + Cox Forest + ROC Validation',
    journal: 'The Lancet',
    journalStyle: 'lancet',
    discipline: 'clinical',
    narrativePattern: '上流程 + 中双栏生存/森林 + 下评估',
    summary: '临床医学与转化肿瘤研究标准主图：上方患者入组与队列分层流程，左中 Kaplan-Meier 生存曲线（含风险人数表），右中多因素 Cox 森林图，底部时间依赖 ROC 验证。',
    widthMm: 178,
    heightMm: 148,
    artboard: { presetId: 'lancet-clinical', label: 'Lancet 临床队列组合图', width: 1200, height: 980, background: '#FFFFFF', dpi: 300 },
    palette: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F'],
    tags: ['临床', '生存曲线', 'KM', '森林图', 'Cox', 'ROC', '队列', 'Lancet', 'NEJM', 'survival', 'forest'],
    slots: [
      { id: 's-a', label: 'A', title: '多中心临床队列入组与分组流程图', role: 'pipeline', x: 0, y: 0, w: 1, h: 0.20, hint: '筛选、排除标准、训练队列与外部验证队列人数标注' },
      { id: 's-b', label: 'B', title: '高低风险组 Kaplan-Meier 总生存曲线', role: 'survival', x: 0, y: 0.23, w: 0.49, h: 0.43, hint: '附 Log-rank P 值、HR (95% CI) 与 Number at risk 表' },
      { id: 's-c', label: 'C', title: '多因素 Cox 比例风险回归森林图', role: 'forest', x: 0.51, y: 0.23, w: 0.49, h: 0.43, hint: 'HR=1 参考虚线 + 各临床变量 95% CI 横线与 P 值列' },
      { id: 's-d', label: 'D', title: '1/3/5 年时间依赖 ROC 预测性能', role: 'roc', x: 0, y: 0.69, w: 0.49, h: 0.31, hint: '标注各时间点 AUC 与 95% 置信区间' },
      { id: 's-e', label: 'E', title: '亚组获益与标志物分布比较', role: 'violin', x: 0.51, y: 0.69, w: 0.49, h: 0.31, hint: '临床分期或响应组间评分差异' },
    ],
  },
  {
    id: 'graphical-abstract-3stage',
    title: '三阶段横向叙事图形摘要（Graphical Abstract）',
    titleEn: '3-Stage Left-to-Right Graphical Abstract / TOC Figure',
    journal: 'Cell / Nature Reviews',
    journalStyle: 'cell',
    discipline: 'mechanism',
    narrativePattern: '三段式因果横流（左→中→右）',
    summary: '顶刊投稿必备 Graphical Abstract 构图：左侧采样与多组学发现，中间核心分子机制解析，右侧体内表型与转化应用，层次分明且视觉引导极强。',
    widthMm: 190,
    heightMm: 107,
    artboard: { presetId: 'ga-3stage', label: '16:9 三阶段图形摘要', width: 1280, height: 720, background: '#FFFFFF', dpi: 300 },
    palette: ['#0072B2', '#009E73', '#D55E00', '#CC79A7', '#E69F00'],
    tags: ['图形摘要', 'Graphical Abstract', 'TOC', '三栏', '综述', '流程', '机制', '16:9'],
    slots: [
      { id: 's-a', label: 'A', title: '阶段一：研究对象与多组学筛选', role: 'pipeline', x: 0, y: 0, w: 0.30, h: 1, hint: '队列/材料、测序平台与候选靶标筛选漏斗' },
      { id: 's-b', label: 'B', title: '阶段二：核心调控通路与分子机制', role: 'pathway', x: 0.33, y: 0, w: 0.35, h: 1, hint: '视觉重心区域：蛋白互作、磷酸化/转录调控闭环' },
      { id: 's-c', label: 'C', title: '阶段三：表型验证与临床/育种价值', role: 'bar', x: 0.71, y: 0, w: 0.29, h: 1, hint: '简洁定量指标对比 + 最终转化意义图标' },
    ],
  },
  {
    id: 'multiomics-left-hero-right-stack',
    title: '左侧核心大热图 + 右侧三层统计拆解',
    titleEn: 'Left Large Multi-Omics Heatmap + Right 3-Tier Summary Stack',
    journal: 'Science',
    journalStyle: 'science',
    discipline: 'multi-omics',
    narrativePattern: '左大右叠（60% / 40% 非对称）',
    summary: '蛋白质组/代谢组/多组学联合分型常用版式：左侧大面积展示样本×特征多轨注释聚类热图，右侧纵向叠放三组精炼定量指标与通路富集。',
    widthMm: 183,
    heightMm: 145,
    artboard: { presetId: 'science-left-hero', label: 'Science 左大右叠组合图', width: 1200, height: 940, background: '#FFFFFF', dpi: 300 },
    palette: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280'],
    tags: ['多组学', '热图', '蛋白组', '代谢组', '非对称', '左大右小', 'Science', 'heatmap', 'multi-omics'],
    slots: [
      { id: 's-a', label: 'A', title: '多组学整合分型聚类热图', role: 'heatmap', x: 0, y: 0, w: 0.58, h: 1, hint: '多轨临床/表型注释条 + 转录/蛋白/代谢三层热图块' },
      { id: 's-b', label: 'B', title: '亚型特异性通路富集', role: 'dotplot', x: 0.61, y: 0, w: 0.39, h: 0.32, hint: '各分子亚型 Top 富集通路' },
      { id: 's-c', label: 'C', title: '跨组学丰度相关性', role: 'scatter', x: 0.61, y: 0.34, w: 0.39, h: 0.32, hint: 'mRNA vs 蛋白表达相关性散点' },
      { id: 's-d', label: 'D', title: '代表性生物标志物分布', role: 'violin', x: 0.61, y: 0.68, w: 0.39, h: 0.32, hint: '亚型间关键标志物丰度箱线图' },
    ],
  },
  {
    id: 'method-architecture-benchmark',
    title: '生信算法架构总览 + 基准评测与消融对比',
    titleEn: 'Computational Method Architecture + Multi-Dataset Benchmark + Ablation',
    journal: 'Nature Methods',
    journalStyle: 'nature',
    discipline: 'method-benchmark',
    narrativePattern: '上架构 + 下双指标基准对比',
    summary: '类似顶会/Nature Methods 算法工具论文构图：上半幅清晰呈现模型/流水线输入输出架构，下半幅并列展示跨数据集精度基准（ROC/柱状）与模块消融实验。',
    widthMm: 183,
    heightMm: 130,
    artboard: { presetId: 'nmethods-arch', label: 'Nature Methods 算法对比图', width: 1200, height: 850, background: '#FFFFFF', dpi: 300 },
    palette: ['#3C5488', '#E64B35', '#00A087', '#4DBBD5', '#F39B7F'],
    tags: ['算法', '框架图', '架构图', '消融实验', '基准测试', 'ROC', 'Nature Methods', 'benchmark', 'pipeline', 'ablation'],
    slots: [
      { id: 's-a', label: 'A', title: '算法整体架构与特征融合流程', role: 'pipeline', x: 0, y: 0, w: 1, h: 0.44, hint: '输入编码、核心网络/算法模块与输出预测三段框图' },
      { id: 's-b', label: 'B', title: '多基准数据集综合性能对比', role: 'bar', x: 0, y: 0.48, w: 0.38, h: 0.52, hint: '本方法与 SOTA 基线方法 AUROC / F1 / 耗时对比' },
      { id: 's-c', label: 'C', title: 'ROC / Precision-Recall 曲线', role: 'roc', x: 0.40, y: 0.48, w: 0.30, h: 0.52, hint: '高对比度突出本方法曲线，灰色弱化次要基线' },
      { id: 's-d', label: 'D', title: '关键模块消融实验（Ablation）', role: 'dotplot', x: 0.72, y: 0.48, w: 0.28, h: 0.52, hint: '逐一移除模块后的性能衰减雷达/气泡对比' },
    ],
  },
  {
    id: 'spatial-transcriptomics-5panel',
    title: '空间转录组组织切片 + 生态位解码五联图',
    titleEn: 'Spatial Transcriptomics Tissue Map + Niche Deconvolution (5-Panel)',
    journal: 'Nature Genetics / Cell',
    journalStyle: 'cell',
    discipline: 'single-cell',
    narrativePattern: '上双空间组织视图 + 下三联定量解码',
    summary: '空间转录组（Visium / Stereo-seq / MERFISH）高频构图：上方左右对照展示 H&E/空间域分区与关键基因空间表达分布，下方跟进生态位细胞比例、空间梯度与邻域共定位热图。',
    widthMm: 183,
    heightMm: 138,
    artboard: { presetId: 'spatial-5', label: '空间转录组五联图', width: 1200, height: 900, background: '#FFFFFF', dpi: 300 },
    palette: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00'],
    tags: ['空间转录组', 'Visium', 'Stereo-seq', '空间域', '生态位', '切片', 'spatial', 'niche'],
    slots: [
      { id: 's-a', label: 'A', title: '组织切片空间结构域分区图', role: 'spatial', x: 0, y: 0, w: 0.49, h: 0.52, hint: '附比例尺（Scale bar）与清晰结构域图例' },
      { id: 's-b', label: 'B', title: '核心标志基因空间表达强度图', role: 'spatial', x: 0.51, y: 0, w: 0.49, h: 0.52, hint: '采用 Viridis / Magma 感知均匀色带' },
      { id: 's-c', label: 'C', title: '各空间域细胞类型去卷积比例', role: 'bar', x: 0, y: 0.56, w: 0.34, h: 0.44, hint: '空间生态位中各类免疫/基质细胞占比' },
      { id: 's-d', label: 'D', title: '空间邻域细胞共定位矩阵', role: 'heatmap', x: 0.36, y: 0.56, w: 0.32, h: 0.44, hint: '正负空间邻近富集系数 Z-score' },
      { id: 's-e', label: 'E', title: '边界到核心区域表达梯度', role: 'scatter', x: 0.70, y: 0.56, w: 0.30, h: 0.44, hint: '空间距离 vs 基因表达平滑拟合曲线' },
    ],
  },
  {
    id: 'phylogeny-pangenome-4panel',
    title: '进化树 + 群体结构 + 泛基因组 PAV 四联图',
    titleEn: 'Phylogenetic Tree + Population Structure + Pan-genome PAV (4-Panel)',
    journal: 'Nature Plants / Molecular Plant',
    journalStyle: 'nature',
    discipline: 'crop-genomics',
    narrativePattern: '左大进化树 + 右上主成分/结构 + 右下泛基因组',
    summary: '群体遗传学与泛基因组（小麦/水稻/玉米/畜禽品种演化）经典版式：左侧大比例展示系统发育进化树及分支着重，右侧分层展示 PCA 群体聚类、核心/非必需基因饱和曲线与 PAV 频率。',
    widthMm: 183,
    heightMm: 140,
    artboard: { presetId: 'pangenome-4', label: '泛基因组与群体进化四联图', width: 1200, height: 920, background: '#FFFFFF', dpi: 300 },
    palette: ['#2E7D32', '#0284C7', '#D97706', '#DC2626', '#7C3AED'],
    tags: ['进化树', '系统发育', '泛基因组', 'PAV', '群体遗传', 'PCA', 'phylogeny', 'pangenome', 'crop'],
    slots: [
      { id: 's-a', label: 'A', title: '全基因组 SNP 系统发育进化树', role: 'tree', x: 0, y: 0, w: 0.46, h: 1, hint: '外环标注地理来源/生态型分类色带' },
      { id: 's-b', label: 'B', title: '种质群体主成分分析（PCA）', role: 'umap', x: 0.49, y: 0, w: 0.51, h: 0.48, hint: 'PC1 vs PC2 坐标轴标注方差解释率 %' },
      { id: 's-c', label: 'C', title: '泛基因组核心与可变基因增长曲线', role: 'scatter', x: 0.49, y: 0.52, w: 0.25, h: 0.48, hint: 'Pan-genome 与 Core-genome 随样本数变化趋势' },
      { id: 's-d', label: 'D', title: '结构变异 / PAV 存在缺失热图', role: 'heatmap', x: 0.76, y: 0.52, w: 0.24, h: 0.48, hint: '各亚群关键农艺基因 PAV 频率分布' },
    ],
  },
  {
    id: 'epigenomics-tracks-3tier',
    title: '表观组学多轨信号（ChIP/ATAC/RNA）+ 峰富集',
    titleEn: 'Multi-Track Epigenomic Signal (IGV) + Peak Profile + Motif',
    journal: 'Nature Structural & Molecular Biology',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '上宽表观轨道 + 下左右定量汇总',
    summary: 'ChIP-seq / ATAC-seq / CUT&Tag / Hi-C 论文标配构图：上半幅对齐展示多个样本与组蛋白修饰/染色质开放信号轨道及基因模型，下半幅呈现 TSS 富集热图与靶基因表达变化。',
    widthMm: 183,
    heightMm: 132,
    artboard: { presetId: 'epigen-3', label: '表观多轨组合图', width: 1200, height: 860, background: '#FFFFFF', dpi: 300 },
    palette: ['#3C5488', '#E64B35', '#00A087', '#F39B7F', '#8491B4'],
    tags: ['ChIP-seq', 'ATAC-seq', 'CUT&Tag', '表观遗传', '轨道图', 'IGV', 'TSS', 'epigenomics', 'genome-track'],
    slots: [
      { id: 's-a', label: 'A', title: '代表性基因座多轨测序信号（ATAC / H3K27ac / RNA）', role: 'genome-track', x: 0, y: 0, w: 1, h: 0.48, hint: '统一 Y 轴标尺、高亮差异增强子/启动子灰底阴影区' },
      { id: 's-b', label: 'B', title: '全基因组 TSS 周边信号聚类热图', role: 'heatmap', x: 0, y: 0.52, w: 0.48, h: 0.48, hint: '上方平均信号曲线 + 下方深度热图' },
      { id: 's-c', label: 'C', title: '差异开放区关联靶基因表达变化', role: 'volcano', x: 0.52, y: 0.52, w: 0.48, h: 0.48, hint: '染色质开放度变化 vs 转录水平象限/火山图' },
    ],
  },
  {
    id: 'single-column-vertical-3',
    title: '顶刊单栏纵向三联紧凑图（A/B/C）',
    titleEn: 'Single-Column Vertical Compact 3-Panel Figure (89 mm)',
    journal: 'Nature / Science Single-Column',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '单栏纵向三联（A↓B↓C）',
    summary: '专为 Nature 89mm / Science 85mm 单栏版面设计的紧凑竖向三联图，适合正文补充定量实验、独立验证模块或 Brief Communication 短文主图。',
    widthMm: 89,
    heightMm: 138,
    artboard: { presetId: 'single-col-3', label: 'Nature 单栏纵向三联图', width: 720, height: 1100, background: '#FFFFFF', dpi: 300 },
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
    tags: ['单栏', '竖版', '三联图', '89mm', '紧凑', 'single-column', 'vertical'],
    slots: [
      { id: 's-a', label: 'A', title: '实验分组与处理设计', role: 'pipeline', x: 0, y: 0, w: 1, h: 0.24, hint: '精炼单行时间轴或处理条件图示' },
      { id: 's-b', label: 'B', title: '核心表型指标定量比较', role: 'bar', x: 0, y: 0.27, w: 1, h: 0.35, hint: '单栏字号清晰，避免过密 x 轴标签' },
      { id: 's-c', label: 'C', title: '剂量/时间梯度响应曲线', role: 'scatter', x: 0, y: 0.65, w: 1, h: 0.35, hint: '多组折线/回归曲线带误差阴影' },
    ],
  },
  {
    id: 'pair-side-by-side-ab',
    title: '经典双栏左右对称双联图（A / B）',
    titleEn: 'Classic Side-by-Side 2-Panel Comparison (A / B)',
    journal: 'Nature / PNAS',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '经典左右双联（50% / 50%）',
    summary: '最耐看高效的双栏双联版式（如火山图 + MA 图、训练集 + 验证集、野生型 + 突变体对照），留白舒展，文字与数据点阅读零压力。',
    widthMm: 183,
    heightMm: 86,
    artboard: { presetId: 'pair-ab', label: 'Nature 双栏左右双联图', width: 1200, height: 580, background: '#FFFFFF', dpi: 300 },
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
    tags: ['双联图', 'A/B', '火山图', 'MA图', '左右对比', '双面板', '2-panel', 'side-by-side'],
    slots: [
      { id: 's-a', label: 'A', title: '面板 A：全局差异分布（火山图）', role: 'volcano', x: 0, y: 0, w: 0.485, h: 1, hint: '与右侧面板共享统一配色与图例口径' },
      { id: 's-b', label: 'B', title: '面板 B：表达量-倍数变化对照（MA / 散点）', role: 'scatter', x: 0.515, y: 0, w: 0.485, h: 1, hint: '对齐 X/Y 轴标题字号与基线位置' },
    ],
  },
  {
    id: 'triple-horizontal-abc',
    title: '三栏横向并列比较图（A / B / C）',
    titleEn: 'Horizontal 3-Column Comparative Strip (A / B / C)',
    journal: 'Science / Plant Cell',
    journalStyle: 'science',
    discipline: 'crop-genomics',
    narrativePattern: '横向三等分（A | B | C）',
    summary: '适合三个独立实验、三个生长时期、三个物种或三个药物浓度梯度的平行定量对比，一眼看穿跨条件一致规律。',
    widthMm: 183,
    heightMm: 78,
    artboard: { presetId: 'triple-abc', label: '三栏并列组合图', width: 1240, height: 540, background: '#FFFFFF', dpi: 300 },
    palette: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280'],
    tags: ['三联图', '横向', '平行对比', 'A/B/C', '三栏', '3-column', 'bar', 'violin'],
    slots: [
      { id: 's-a', label: 'A', title: '条件 / 物种一指标分布', role: 'violin', x: 0, y: 0, w: 0.315, h: 1, hint: '统一 Y 轴量纲便于跨面板直觉比较' },
      { id: 's-b', label: 'B', title: '条件 / 物种二指标分布', role: 'bar', x: 0.342, y: 0, w: 0.315, h: 1, hint: '显著性标注风格与 A/C 保持一致' },
      { id: 's-c', label: 'C', title: '条件 / 物种三指标分布', role: 'dotplot', x: 0.685, y: 0, w: 0.315, h: 1, hint: '共享右下或顶部统一图例' },
    ],
  },
  {
    id: 'grid-2x3-six-panel',
    title: '规整 2×3 六联矩阵多维验证图',
    titleEn: 'Balanced 2×3 Six-Panel Quantitative Matrix (A–F)',
    journal: 'Nature Communications',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '规整 2×3 六宫格矩阵',
    summary: '多基因、多表型或多组学平行证据展示的极简秩序版式，六枚等宽子图严格对齐基线，常用于表型组与大样本验证章节。',
    widthMm: 183,
    heightMm: 126,
    artboard: { presetId: 'grid-2x3', label: '2×3 六面板矩阵图', width: 1260, height: 860, background: '#FFFFFF', dpi: 300 },
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
    tags: ['六联图', '2x3', '六宫格', '矩阵', '多表型', 'Nature Communications', '6-panel'],
    slots: [
      { id: 's-a', label: 'A', title: '维度一：主成分聚类', role: 'umap', x: 0, y: 0, w: 0.315, h: 0.47, hint: '样本分组全局分离度' },
      { id: 's-b', label: 'B', title: '维度二：差异筛选火山图', role: 'volcano', x: 0.342, y: 0, w: 0.315, h: 0.47, hint: '阈值与上下调统计' },
      { id: 's-c', label: 'C', title: '维度三：通路富集点图', role: 'dotplot', x: 0.685, y: 0, w: 0.315, h: 0.47, hint: 'Top 8 显著生物学过程' },
      { id: 's-d', label: 'D', title: '维度四：定量柱状对比', role: 'bar', x: 0, y: 0.53, w: 0.315, h: 0.47, hint: '各组均值与误差棒' },
      { id: 's-e', label: 'E', title: '维度五：表型分布小提琴', role: 'violin', x: 0.342, y: 0.53, w: 0.315, h: 0.47, hint: '组间非参数检验 P 值' },
      { id: 's-f', label: 'F', title: '维度六：相关性回归验证', role: 'scatter', x: 0.685, y: 0.53, w: 0.315, h: 0.47, hint: '关键指标线性关联' },
    ],
  },
  {
    id: 'microbiome-metagenomics-5panel',
    title: '微生物组 α/β 多样性 + 物种组成 + 功能五联图',
    titleEn: 'Microbiome Alpha/Beta Diversity + Composition + Functional Shift',
    journal: 'Nature Microbiology',
    journalStyle: 'nature',
    discipline: 'multi-omics',
    narrativePattern: '上三联多样性 + 下两联组成与功能',
    summary: '16S / 宏基因组论文核心主图：上排依次展示 α 多样性箱线图、PCoA β 多样性椭圆图与物种门/属堆叠柱状图，下排展示 LEfSe/差异菌群气泡图与代谢功能热图。',
    widthMm: 183,
    heightMm: 132,
    artboard: { presetId: 'microbiome-5', label: '微生物组五联图', width: 1200, height: 860, background: '#FFFFFF', dpi: 300 },
    palette: ['#00A087', '#3C5488', '#E64B35', '#4DBBD5', '#F39B7F'],
    tags: ['微生物组', '宏基因组', '16S', 'PCoA', '多样性', '菌群', 'LEfSe', 'microbiome', 'metagenomics'],
    slots: [
      { id: 's-a', label: 'A', title: 'α 多样性指数（Shannon / Chao1）', role: 'violin', x: 0, y: 0, w: 0.30, h: 0.46, hint: 'Wilcoxon 检验标注显著差异' },
      { id: 's-b', label: 'B', title: 'β 多样性 PCoA 排序图', role: 'umap', x: 0.33, y: 0, w: 0.33, h: 0.46, hint: '95% 置信椭圆 + PERMANOVA R² / P 值' },
      { id: 's-c', label: 'C', title: '优势菌属相对丰度堆叠图', role: 'bar', x: 0.69, y: 0, w: 0.31, h: 0.46, hint: 'Top 10 菌属 + Others 清晰配色' },
      { id: 's-d', label: 'D', title: '标志菌群差异效应量（LEfSe/MaAsLin2）', role: 'forest', x: 0, y: 0.50, w: 0.49, h: 0.50, hint: '双向效应棒或森林图区分富集方向' },
      { id: 's-e', label: 'E', title: '菌群-宿主代谢通路关联热图', role: 'heatmap', x: 0.51, y: 0.50, w: 0.49, h: 0.50, hint: 'Spearman 相关系数网格叠加显著性星号' },
    ],
  },
  {
    id: 'drug-discovery-screening-4panel',
    title: '药物筛选 + 靶点结合 + 剂量效应四联图',
    titleEn: 'High-Throughput Screening + Target Mechanism + Dose-Response IC50',
    journal: 'Nature Chemical Biology',
    journalStyle: 'nature',
    discipline: 'clinical',
    narrativePattern: '左筛选右机制 + 下剂量与体内药效',
    summary: '小分子药物筛选与化学生物学研究主图：左上高通量筛选散点命中先导化合物，右上靶点结合模式示意图，左下 IC50 剂量效应曲线，右下体内抑瘤/药效对比。',
    widthMm: 183,
    heightMm: 132,
    artboard: { presetId: 'drug-4', label: '药物筛选四联图', width: 1200, height: 860, background: '#FFFFFF', dpi: 300 },
    palette: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00'],
    tags: ['药物筛选', 'IC50', '剂量效应', '先导化合物', '靶点', '化学生物学', 'drug', 'screening', 'dose-response'],
    slots: [
      { id: 's-a', label: 'A', title: '化合物库高通量筛选命中分布', role: 'volcano', x: 0, y: 0, w: 0.49, h: 0.48, hint: '高亮先导化合物命中位点与 Z-score 阈值' },
      { id: 's-b', label: 'B', title: '先导分子-靶蛋白结合作用机制', role: 'pathway', x: 0.51, y: 0, w: 0.49, h: 0.48, hint: '结合口袋关键残基或信号抑制路径示意图' },
      { id: 's-c', label: 'C', title: '梯度浓度 IC50 剂量-效应曲线', role: 'scatter', x: 0, y: 0.52, w: 0.49, h: 0.48, hint: '对数浓度 X 轴 + 四参数 S 型拟合曲线与 IC50 值' },
      { id: 's-d', label: 'D', title: '体内给药组 vs 对照组药效曲线', role: 'survival', x: 0.51, y: 0.52, w: 0.49, h: 0.48, hint: '时间序列肿瘤体积/生存获益对照' },
    ],
  },
  {
    id: 'breeding-crispr-validation-5panel',
    title: '作物 CRISPR 基因编辑 + 农艺性状田间验证五联图',
    titleEn: 'CRISPR Gene Editing Design + Knockout Lines + Agronomic Field Phenotypes',
    journal: 'The Plant Cell / Molecular Plant',
    journalStyle: 'cell',
    discipline: 'crop-genomics',
    narrativePattern: '上靶点编辑图谱 + 下四联农艺表型验证',
    summary: '作物功能基因组与精准育种论文经典终章图：顶部展示基因外显子与 CRISPR/Cas9 靶点突变序列，下方并列展示株型/穗型表型图及千粒重、株高、产量等田间统计。',
    widthMm: 183,
    heightMm: 136,
    artboard: { presetId: 'crispr-plant-5', label: 'Plant Cell 基因编辑五联图', width: 1200, height: 890, background: '#FFFFFF', dpi: 300 },
    palette: ['#2E7D32', '#D97706', '#0284C7', '#9333EA', '#DC2626'],
    tags: ['CRISPR', '基因编辑', '突变体', '千粒重', '产量', '农艺性状', 'Plant Cell', '小麦', '水稻', '玉米'],
    slots: [
      { id: 's-a', label: 'A', title: '靶基因外显子结构与 CRISPR 编辑突变位点', role: 'genome-track', x: 0, y: 0, w: 1, h: 0.34, hint: '标明 sgRNA 靶序列、PAM 位点及独立株系 KO#1 / KO#2 缺失碱基' },
      { id: 's-b', label: 'B', title: '野生型与编辑株系植株/穗部表型图', role: 'spatial', x: 0, y: 0.38, w: 0.34, h: 0.62, hint: '统一纯白/纯黑背景并附标准厘米比例尺' },
      { id: 's-c', label: 'C', title: '千粒重 / 粒长宽表型定量', role: 'violin', x: 0.36, y: 0.38, w: 0.31, h: 0.62, hint: 'WT vs KO#1 vs KO#2 散点箱线图' },
      { id: 's-d', label: 'D', title: '小区产量与综合农艺性状对比', role: 'bar', x: 0.69, y: 0.38, w: 0.31, h: 0.62, hint: '多地点/多季田间重复统计与差异字母标注' },
    ],
  },
];

// ── 离线检索与相似度计算引擎 ──────────────────────────────────────────────────

const BILINGUAL_CONCEPT_MAP: Array<[RegExp, string[]]> = [
  [/单细胞|scrna|single[- ]?cell/i, ['single-cell', 'umap', 'dotplot', 'atlas', '单细胞', '亚群']],
  [/空间|visium|stereo|spatial/i, ['spatial', '空间转录组', 'niche', '切片']],
  [/差异|火山|deg|volcano|rna-?seq/i, ['volcano', 'heatmap', 'dotplot', 'multi-omics', 'RNA-seq', '差异表达']],
  [/机制|通路|图形摘要|abstract|toc|pathway/i, ['mechanism', 'pathway', 'graphical', 'abstract', '机制图', '信号通路']],
  [/临床|生存|森林|预后|cox|km|lancet/i, ['clinical', 'survival', 'forest', 'roc', '临床', '生存曲线']],
  [/gwas|曼哈顿|qtl|精细定位|单倍型|小麦|水稻|玉米|作物|育种/i, ['crop-genomics', 'manhattan', 'genome-track', 'GWAS', '小麦', '水稻', '玉米']],
  [/crispr|编辑|突变体|敲除/i, ['CRISPR', 'genome-track', 'crop-genomics', '基因编辑']],
  [/进化|泛基因组|pav|群体|phylogen/i, ['tree', 'pangenome', '进化树', '泛基因组']],
  [/表观|chip|atac|cut&tag|轨道|igv/i, ['genome-track', 'epigenomics', 'ChIP-seq', 'ATAC-seq']],
  [/微生物|宏基因|16s|菌群|pcoa/i, ['microbiome', 'metagenomics', '微生物组', '菌群']],
  [/算法|架构|框架|消融|benchmark|模型/i, ['method-benchmark', 'pipeline', 'roc', 'ablation', '算法', '架构图']],
  [/药|ic50|筛选|化合物|靶点/i, ['drug', 'screening', 'IC50', '药物筛选']],
  [/双栏|双联|两面板|2[- ]?panel/i, ['双联图', 'A/B', 'side-by-side']],
  [/三联|三栏|3[- ]?panel/i, ['三联图', '三栏', 'A/B/C']],
  [/四联|2x2|2×2|4[- ]?panel/i, ['四联图', '2x2']],
  [/六联|六面板|2x3|2×3|6[- ]?panel/i, ['六联图', '6面板', '2x3']],
  [/单栏|竖版|89mm/i, ['单栏', '竖版', 'single-column']],
];

/** 从蓝图的槽位几何结构推算 4×4 空间视觉密度网格（用于“以图找构图”匹配） */
export function computeBlueprintDensityGrid(bp: CompositeBlueprint): number[] {
  if (bp.densityGrid && bp.densityGrid.length === 16) return bp.densityGrid;
  const grid = new Array<number>(16).fill(0.08);
  const roleWeight: Record<CompositeVisualRole, number> = {
    heatmap: 0.92,
    spatial: 0.88,
    umap: 0.72,
    pathway: 0.65,
    pipeline: 0.62,
    manhattan: 0.78,
    'genome-track': 0.76,
    tree: 0.7,
    volcano: 0.68,
    dotplot: 0.64,
    bar: 0.66,
    violin: 0.6,
    survival: 0.56,
    forest: 0.58,
    scatter: 0.55,
    roc: 0.52,
  };
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const cx0 = col * 0.25;
      const cy0 = row * 0.25;
      const cx1 = cx0 + 0.25;
      const cy1 = cy0 + 0.25;
      let acc = 0.06;
      for (const s of bp.slots) {
        const ix = Math.max(0, Math.min(cx1, s.x + s.w) - Math.max(cx0, s.x));
        const iy = Math.max(0, Math.min(cy1, s.y + s.h) - Math.max(cy0, s.y));
        const overlap = (ix * iy) / 0.0625;
        if (overlap > 0) {
          acc += overlap * (roleWeight[s.role] ?? 0.62);
        }
      }
      grid[row * 4 + col] = Math.min(1, Number(acc.toFixed(3)));
    }
  }
  return grid;
}

/** 混合离线语义检索（支持中英关键词、学科筛选、面板数量筛选与概念扩展） */
export function searchCompositeBlueprints(
  query: string,
  opts?: { discipline?: CompositeDiscipline | 'all'; panelFilter?: 'all' | '2-3' | '4' | '5+' },
): BlueprintMatchResult[] {
  const discipline = opts?.discipline || 'all';
  const panelFilter = opts?.panelFilter || 'all';
  const raw = query.trim();

  const pool = COMPOSITE_BLUEPRINTS.filter(bp => {
    if (discipline !== 'all' && bp.discipline !== discipline) return false;
    if (panelFilter === '2-3' && bp.slots.length > 3) return false;
    if (panelFilter === '4' && bp.slots.length !== 4) return false;
    if (panelFilter === '5+' && bp.slots.length < 5) return false;
    return true;
  });

  if (!raw) {
    return pool.map(blueprint => ({ blueprint, score: 1, reasons: [blueprint.narrativePattern] }));
  }

  const baseTokens = raw
    .toLowerCase()
    .split(/[\s,，、/+]+/)
    .map(t => t.trim())
    .filter(Boolean);

  const expanded = new Set<string>(baseTokens);
  for (const [re, syns] of BILINGUAL_CONCEPT_MAP) {
    if (re.test(raw)) {
      for (const s of syns) expanded.add(s.toLowerCase());
    }
  }

  const results: BlueprintMatchResult[] = [];
  for (const bp of pool) {
    const titleHay = `${bp.title} ${bp.titleEn} ${bp.journal} ${bp.narrativePattern}`.toLowerCase();
    const tagHay = bp.tags.join(' ').toLowerCase();
    const slotHay = bp.slots.map(s => `${s.title} ${s.role} ${COMPOSITE_ROLE_LABELS[s.role]} ${s.hint}`).join(' ').toLowerCase();
    const summaryHay = bp.summary.toLowerCase();

    let score = 0;
    const matchedTerms = new Set<string>();
    for (const tok of expanded) {
      const isDirect = baseTokens.includes(tok);
      const boost = isDirect ? 1.5 : 0.75;
      if (titleHay.includes(tok)) {
        score += 4 * boost;
        matchedTerms.add(tok);
      }
      if (tagHay.includes(tok)) {
        score += 3 * boost;
        matchedTerms.add(tok);
      }
      if (slotHay.includes(tok)) {
        score += 2.2 * boost;
        matchedTerms.add(tok);
      }
      if (summaryHay.includes(tok)) {
        score += 1.2 * boost;
      }
    }
    if (score > 0) {
      results.push({
        blueprint: bp,
        score: Number(score.toFixed(2)),
        reasons: matchedTerms.size > 0
          ? [`匹配特征：${[...matchedTerms].slice(0, 3).join(' · ')}`]
          : [bp.narrativePattern],
      });
    }
  }

  results.sort((a, b) => b.score - a.score);
  return results;
}

/** 拓扑结构特征向量，用于“找相似构图”余弦相似度排序 */
function blueprintTopologyVector(bp: CompositeBlueprint): number[] {
  const aspect = bp.artboard.width / Math.max(1, bp.artboard.height);
  const hasTopHero = bp.slots.some(s => s.y < 0.08 && s.w >= 0.85) ? 1 : 0;
  const hasLeftHero = bp.slots.some(s => s.x < 0.08 && s.h >= 0.85) ? 1 : 0;
  const maxSlotArea = Math.max(...bp.slots.map(s => s.w * s.h));
  const minSlotArea = Math.min(...bp.slots.map(s => s.w * s.h));
  const asymmetry = Math.min(1, maxSlotArea / Math.max(0.05, minSlotArea) - 1);
  const density = computeBlueprintDensityGrid(bp);
  return [
    bp.slots.length / 6,
    Math.min(2, aspect) / 2,
    hasTopHero,
    hasLeftHero,
    asymmetry,
    ...density,
  ];
}

function cosineSim(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** 找相似构图：按面板拓扑、画幅纵横比、视觉重心与角色重叠度排序 */
export function findSimilarBlueprints(targetId: string, topK = 6): BlueprintMatchResult[] {
  const target = COMPOSITE_BLUEPRINTS.find(b => b.id === targetId);
  if (!target) return [];
  const tVec = blueprintTopologyVector(target);
  const tRoles = new Set(target.slots.map(s => s.role));

  return COMPOSITE_BLUEPRINTS
    .filter(bp => bp.id !== targetId)
    .map(bp => {
      const topoSim = cosineSim(tVec, blueprintTopologyVector(bp));
      const bRoles = new Set(bp.slots.map(s => s.role));
      let overlap = 0;
      for (const r of bRoles) if (tRoles.has(r)) overlap += 1;
      const roleSim = overlap / Math.max(1, new Set([...tRoles, ...bRoles]).size);
      const discBonus = bp.discipline === target.discipline ? 0.12 : 0;
      const score = Number((topoSim * 0.65 + roleSim * 0.23 + discBonus).toFixed(3));
      const reasons: string[] = [];
      if (Math.abs(bp.slots.length - target.slots.length) <= 1) reasons.push(`${bp.slots.length} 面板相近拓扑`);
      if (bp.discipline === target.discipline) reasons.push(`同学科（${COMPOSITE_DISCIPLINE_LABELS[bp.discipline].zh}）`);
      if (overlap > 0) reasons.push(`共享 ${overlap} 类统计子图`);
      if (reasons.length === 0) reasons.push(bp.narrativePattern);
      return { blueprint: bp, score, reasons };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

/** 以图找构图：将本地上传的参考论文图片视觉签名与蓝图库做构图相似度匹配 */
export function matchBlueprintsByImageSignature(
  sig: ImageVisualSignature,
  topK = 8,
): BlueprintMatchResult[] {
  const imgAspect = Math.max(0.4, Math.min(2.6, sig.aspectRatio || 1.4));
  const estPanels = Math.max(2, sig.estimatedCols * sig.estimatedRows);

  return COMPOSITE_BLUEPRINTS
    .map(bp => {
      const bpAspect = bp.artboard.width / Math.max(1, bp.artboard.height);
      const aspectDiff = Math.abs(Math.log(imgAspect / bpAspect));
      const aspectScore = Math.exp(-aspectDiff * 2.2);
      const gridSim = cosineSim(sig.densityGrid, computeBlueprintDensityGrid(bp));
      const panelDiff = Math.abs(bp.slots.length - estPanels);
      const panelScore = Math.exp(-panelDiff * 0.35);
      const score = Number((aspectScore * 0.42 + gridSim * 0.38 + panelScore * 0.20).toFixed(3));

      const reasons: string[] = [];
      if (aspectScore > 0.78) reasons.push(`画幅纵横比高度吻合 (${bpAspect.toFixed(2)})`);
      if (gridSim > 0.85) reasons.push('空间重心分布相似');
      if (panelDiff <= 1) reasons.push(`面板密度匹配 (${bp.slots.length} 槽位)`);
      if (reasons.length === 0) reasons.push(bp.narrativePattern);
      return { blueprint: bp, score, reasons };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
}

// ── 面板角标格式化 ────────────────────────────────────────────────────────────

export function formatPanelBadge(index: number, style: PanelBadgeStyle): string {
  if (style === 'none') return '';
  const upper = String.fromCharCode(65 + (index % 26));
  if (style === 'upper') return upper;
  if (style === 'lower') return upper.toLowerCase();
  if (style === 'paren') return `(${upper})`;
  return String(index + 1);
}

// ── 微型科研线框预览 SVG 生成器（让每张构图卡片都像真实发表级蓝图而非灰方块） ──

function renderMiniPlotGlyph(
  role: CompositeVisualRole,
  x: number,
  y: number,
  w: number,
  h: number,
  palette: string[],
): string {
  const c0 = palette[0] || '#E64B35';
  const c1 = palette[1] || '#4DBBD5';
  const c2 = palette[2] || '#00A087';
  const c3 = palette[3] || '#3C5488';
  const px = x + 6;
  const py = y + 14;
  const pw = Math.max(18, w - 12);
  const ph = Math.max(16, h - 20);
  const ax = `<line x1="${px}" y1="${py + ph}" x2="${px + pw}" y2="${py + ph}" stroke="#94A3B8" stroke-width="0.9"/><line x1="${px}" y1="${py}" x2="${px}" y2="${py + ph}" stroke="#94A3B8" stroke-width="0.9"/>`;

  switch (role) {
    case 'volcano': {
      const mid = px + pw * 0.5;
      const pts = [
        [0.14, 0.22, c1], [0.20, 0.34, c1], [0.26, 0.45, c1], [0.82, 0.18, c0], [0.76, 0.28, c0], [0.88, 0.35, c0],
        [0.44, 0.74, '#94A3B8'], [0.50, 0.80, '#94A3B8'], [0.56, 0.72, '#94A3B8'], [0.38, 0.68, '#94A3B8'], [0.62, 0.65, '#94A3B8'],
      ] as Array<[number, number, string]>;
      return `${ax}<line x1="${px}" y1="${py + ph * 0.55}" x2="${px + pw}" y2="${py + ph * 0.55}" stroke="#CBD5E1" stroke-dasharray="2 2" stroke-width="0.7"/><line x1="${mid - pw * 0.16}" y1="${py}" x2="${mid - pw * 0.16}" y2="${py + ph}" stroke="#CBD5E1" stroke-dasharray="2 2" stroke-width="0.7"/><line x1="${mid + pw * 0.16}" y1="${py}" x2="${mid + pw * 0.16}" y2="${py + ph}" stroke="#CBD5E1" stroke-dasharray="2 2" stroke-width="0.7"/>${pts.map(([rx, ry, col]) => `<circle cx="${(px + pw * rx).toFixed(1)}" cy="${(py + ph * ry).toFixed(1)}" r="2.2" fill="${col}" opacity="0.88"/>`).join('')}`;
    }
    case 'heatmap': {
      const cols = 6;
      const rows = 5;
      const cw = pw / cols;
      const rh = ph / rows;
      const shades = [c3, '#64748B', '#CBD5E1', '#FCA5A5', c0, c1];
      let cells = '';
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const fill = shades[(r * 2 + c + (c < 3 ? 0 : 3)) % shades.length];
          cells += `<rect x="${(px + c * cw).toFixed(1)}" y="${(py + r * rh).toFixed(1)}" width="${Math.max(2, cw - 1).toFixed(1)}" height="${Math.max(2, rh - 1).toFixed(1)}" rx="0.6" fill="${fill}" opacity="0.82"/>`;
        }
      }
      return cells;
    }
    case 'umap': {
      const clusters: Array<[number, number, string]> = [
        [0.24, 0.30, c0], [0.28, 0.38, c0], [0.20, 0.42, c0],
        [0.62, 0.28, c1], [0.68, 0.36, c1], [0.58, 0.40, c1],
        [0.44, 0.72, c2], [0.50, 0.78, c2], [0.38, 0.76, c2],
        [0.78, 0.68, c3], [0.83, 0.74, c3], [0.74, 0.78, c3],
      ];
      return `${ax}${clusters.map(([rx, ry, col]) => `<circle cx="${(px + pw * rx).toFixed(1)}" cy="${(py + ph * ry).toFixed(1)}" r="2.4" fill="${col}" opacity="0.85"/>`).join('')}`;
    }
    case 'dotplot': {
      let dots = ax;
      const cols = 4;
      const rows = 4;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const rad = 1.6 + ((r + c) % 3) * 1.1;
          const fill = (r + c) % 2 === 0 ? c0 : c3;
          dots += `<circle cx="${(px + (c + 0.6) * (pw / cols)).toFixed(1)}" cy="${(py + (r + 0.5) * (ph / rows)).toFixed(1)}" r="${rad.toFixed(1)}" fill="${fill}" opacity="0.82"/>`;
        }
      }
      return dots;
    }
    case 'bar': {
      const vals = [0.42, 0.76, 0.58, 0.88];
      const cols = [c3, c0, c1, c2];
      const bw = (pw - 10) / vals.length;
      return `${ax}${vals.map((v, i) => {
        const bh = ph * v;
        const bx = px + 4 + i * bw;
        return `<rect x="${bx.toFixed(1)}" y="${(py + ph - bh).toFixed(1)}" width="${Math.max(4, bw - 4).toFixed(1)}" height="${bh.toFixed(1)}" rx="1" fill="${cols[i]}" opacity="0.85"/>`;
      }).join('')}`;
    }
    case 'violin': {
      const xs = [0.22, 0.50, 0.78];
      const cols = [c1, c0, c2];
      return `${ax}${xs.map((rx, i) => {
        const cx = px + pw * rx;
        const cy = py + ph * (0.56 - i * 0.08);
        const rxW = Math.min(7, pw * 0.1);
        const ryH = ph * (0.24 + (i % 2) * 0.08);
        return `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${rxW.toFixed(1)}" ry="${ryH.toFixed(1)}" fill="${cols[i]}" opacity="0.65"/><line x1="${cx.toFixed(1)}" y1="${(cy - ryH * 0.7).toFixed(1)}" x2="${cx.toFixed(1)}" y2="${(cy + ryH * 0.7).toFixed(1)}" stroke="#334155" stroke-width="1"/>`;
      }).join('')}`;
    }
    case 'manhattan': {
      let out = `${ax}<line x1="${px}" y1="${py + ph * 0.30}" x2="${px + pw}" y2="${py + ph * 0.30}" stroke="${c0}" stroke-dasharray="2.5 2" stroke-width="0.8"/>`;
      for (let i = 0; i < 24; i++) {
        const rx = (i + 0.5) / 24;
        const peak = (i === 7 || i === 16) ? 0.14 : (i === 6 || i === 8 || i === 15) ? 0.38 : 0.62 + ((i * 7) % 5) * 0.07;
        const col = Math.floor(i / 4) % 2 === 0 ? c3 : c1;
        out += `<circle cx="${(px + pw * rx).toFixed(1)}" cy="${(py + ph * peak).toFixed(1)}" r="${peak < 0.2 ? 2.4 : 1.5}" fill="${peak < 0.3 ? c0 : col}" opacity="0.88"/>`;
      }
      return out;
    }
    case 'survival': {
      return `${ax}<polyline points="${px},${py + 3} ${px + pw * 0.28},${py + 3} ${px + pw * 0.28},${py + ph * 0.22} ${px + pw * 0.62},${py + ph * 0.22} ${px + pw * 0.62},${py + ph * 0.35} ${px + pw},${py + ph * 0.35}" fill="none" stroke="${c3}" stroke-width="1.6"/><polyline points="${px},${py + 3} ${px + pw * 0.18},${py + 3} ${px + pw * 0.18},${py + ph * 0.38} ${px + pw * 0.48},${py + ph * 0.38} ${px + pw * 0.48},${py + ph * 0.72} ${px + pw * 0.88},${py + ph * 0.72} ${px + pw * 0.88},${py + ph * 0.85}" fill="none" stroke="${c0}" stroke-width="1.6"/>`;
    }
    case 'forest': {
      const mid = px + pw * 0.48;
      const rows = [0.2, 0.4, 0.6, 0.8];
      return `<line x1="${mid.toFixed(1)}" y1="${py}" x2="${mid.toFixed(1)}" y2="${py + ph}" stroke="#94A3B8" stroke-dasharray="2 2" stroke-width="0.9"/>${rows.map((ry, i) => {
        const yPos = py + ph * ry;
        const offset = (i % 2 === 0 ? 0.18 : -0.14) * pw;
        const cx = mid + offset;
        return `<line x1="${(cx - pw * 0.12).toFixed(1)}" y1="${yPos.toFixed(1)}" x2="${(cx + pw * 0.12).toFixed(1)}" y2="${yPos.toFixed(1)}" stroke="${i % 2 === 0 ? c0 : c3}" stroke-width="1.2"/><rect x="${(cx - 2.2).toFixed(1)}" y="${(yPos - 2.2).toFixed(1)}" width="4.4" height="4.4" fill="${i % 2 === 0 ? c0 : c3}"/>`;
      }).join('')}`;
    }
    case 'pathway':
    case 'pipeline': {
      const bw = pw * 0.24;
      const bh = Math.min(20, ph * 0.42);
      const cy = py + ph * 0.5 - bh / 2;
      const x1 = px + pw * 0.04;
      const x2 = px + pw * 0.38;
      const x3 = px + pw * 0.72;
      return `<rect x="${x1.toFixed(1)}" y="${cy.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${c1}" opacity="0.28" stroke="${c1}" stroke-width="1"/><rect x="${x2.toFixed(1)}" y="${cy.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${c2}" opacity="0.28" stroke="${c2}" stroke-width="1"/><rect x="${x3.toFixed(1)}" y="${cy.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="3" fill="${c0}" opacity="0.28" stroke="${c0}" stroke-width="1"/><line x1="${(x1 + bw + 1).toFixed(1)}" y1="${(cy + bh / 2).toFixed(1)}" x2="${(x2 - 2).toFixed(1)}" y2="${(cy + bh / 2).toFixed(1)}" stroke="#475569" stroke-width="1.2"/><line x1="${(x2 + bw + 1).toFixed(1)}" y1="${(cy + bh / 2).toFixed(1)}" x2="${(x3 - 2).toFixed(1)}" y2="${(cy + bh / 2).toFixed(1)}" stroke="#475569" stroke-width="1.2"/>`;
    }
    case 'genome-track': {
      const y1 = py + ph * 0.28;
      const y2 = py + ph * 0.58;
      const y3 = py + ph * 0.84;
      return `<path d="M ${px} ${y1} L ${px + pw * 0.22} ${y1} L ${px + pw * 0.30} ${py + 2} L ${px + pw * 0.38} ${y1} L ${px + pw * 0.68} ${y1} L ${px + pw * 0.75} ${py + 5} L ${px + pw * 0.82} ${y1} L ${px + pw} ${y1}" fill="${c1}" fill-opacity="0.35" stroke="${c1}" stroke-width="1"/><path d="M ${px} ${y2} L ${px + pw * 0.45} ${y2} L ${px + pw * 0.55} ${y1 + 4} L ${px + pw * 0.64} ${y2} L ${px + pw} ${y2}" fill="${c0}" fill-opacity="0.35" stroke="${c0}" stroke-width="1"/><line x1="${px}" y1="${y3}" x2="${px + pw}" y2="${y3}" stroke="#475569" stroke-width="1"/><rect x="${(px + pw * 0.14).toFixed(1)}" y="${(y3 - 3).toFixed(1)}" width="${(pw * 0.14).toFixed(1)}" height="6" fill="${c3}"/><rect x="${(px + pw * 0.46).toFixed(1)}" y="${(y3 - 3).toFixed(1)}" width="${(pw * 0.20).toFixed(1)}" height="6" fill="${c3}"/>`;
    }
    case 'roc': {
      return `${ax}<line x1="${px}" y1="${py + ph}" x2="${px + pw}" y2="${py}" stroke="#CBD5E1" stroke-dasharray="2 2" stroke-width="0.9"/><path d="M ${px} ${py + ph} Q ${px + pw * 0.12} ${py + ph * 0.08} ${px + pw} ${py}" fill="none" stroke="${c0}" stroke-width="1.8"/><path d="M ${px} ${py + ph} Q ${px + pw * 0.28} ${py + ph * 0.28} ${px + pw} ${py}" fill="none" stroke="${c1}" stroke-width="1.2"/>`;
    }
    case 'tree': {
      return `<path d="M ${px + 3} ${py + ph * 0.5} H ${px + pw * 0.28} M ${px + pw * 0.28} ${py + ph * 0.22} V ${py + ph * 0.78} M ${px + pw * 0.28} ${py + ph * 0.22} H ${px + pw * 0.62} M ${px + pw * 0.28} ${py + ph * 0.78} H ${px + pw * 0.54} M ${px + pw * 0.62} ${py + ph * 0.10} V ${py + ph * 0.34} M ${px + pw * 0.54} ${py + ph * 0.64} V ${py + ph * 0.90} M ${px + pw * 0.62} ${py + ph * 0.10} H ${px + pw * 0.86} M ${px + pw * 0.62} ${py + ph * 0.34} H ${px + pw * 0.86} M ${px + pw * 0.54} ${py + ph * 0.64} H ${px + pw * 0.86} M ${px + pw * 0.54} ${py + ph * 0.90} H ${px + pw * 0.86}" fill="none" stroke="#475569" stroke-width="1.1"/><rect x="${(px + pw * 0.90).toFixed(1)}" y="${(py + ph * 0.06).toFixed(1)}" width="4" height="${(ph * 0.32).toFixed(1)}" fill="${c2}"/><rect x="${(px + pw * 0.90).toFixed(1)}" y="${(py + ph * 0.60).toFixed(1)}" width="4" height="${(ph * 0.34).toFixed(1)}" fill="${c0}"/>`;
    }
    case 'spatial': {
      const cx = px + pw * 0.5;
      const cy = py + ph * 0.5;
      const r = Math.min(pw, ph) * 0.42;
      return `<ellipse cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" rx="${(r * 1.15).toFixed(1)}" ry="${(r * 0.86).toFixed(1)}" fill="${c1}" fill-opacity="0.22" stroke="${c3}" stroke-width="1"/><circle cx="${(cx - r * 0.3).toFixed(1)}" cy="${(cy - r * 0.15).toFixed(1)}" r="${(r * 0.36).toFixed(1)}" fill="${c0}" opacity="0.52"/><circle cx="${(cx + r * 0.35).toFixed(1)}" cy="${(cy + r * 0.12).toFixed(1)}" r="${(r * 0.32).toFixed(1)}" fill="${c2}" opacity="0.58"/>`;
    }
    case 'scatter':
    default: {
      const pts: Array<[number, number]> = [[0.14, 0.82], [0.26, 0.68], [0.36, 0.58], [0.50, 0.46], [0.64, 0.36], [0.76, 0.24], [0.88, 0.18]];
      return `${ax}<line x1="${(px + pw * 0.1).toFixed(1)}" y1="${(py + ph * 0.86).toFixed(1)}" x2="${(px + pw * 0.92).toFixed(1)}" y2="${(py + ph * 0.14).toFixed(1)}" stroke="${c0}" stroke-width="1.2"/>${pts.map(([rx, ry]) => `<circle cx="${(px + pw * rx).toFixed(1)}" cy="${(py + ph * ry).toFixed(1)}" r="2" fill="${c3}" opacity="0.82"/>`).join('')}`;
    }
  }
}

/** 生成任意蓝图的轻量矢量预览 SVG，用于左侧检索卡片与参考托盘展示 */
export function renderBlueprintWireframeSvg(
  bp: CompositeBlueprint,
  opts?: { width?: number; height?: number; palette?: string[]; badgeStyle?: PanelBadgeStyle },
): string {
  const aspect = bp.artboard.width / Math.max(1, bp.artboard.height);
  const w = opts?.width ?? 240;
  const h = opts?.height ?? Math.max(115, Math.min(220, Math.round(w / aspect)));
  const pad = 8;
  const innerW = w - pad * 2;
  const innerH = h - pad * 2;
  const pal = opts?.palette && opts.palette.length >= 3 ? opts.palette : bp.palette;
  const badgeStyle = opts?.badgeStyle ?? 'upper';

  const panels = bp.slots.map((slot, idx) => {
    const sx = pad + slot.x * innerW;
    const sy = pad + slot.y * innerH;
    const sw = Math.max(24, slot.w * innerW - 3);
    const sh = Math.max(24, slot.h * innerH - 3);
    const badge = formatPanelBadge(idx, badgeStyle);
    const glyph = renderMiniPlotGlyph(slot.role, sx, sy, sw, sh, pal);
    return `<g>
      <rect x="${sx.toFixed(1)}" y="${sy.toFixed(1)}" width="${sw.toFixed(1)}" height="${sh.toFixed(1)}" rx="3" fill="#F8FAFC" stroke="#CBD5E1" stroke-width="0.9"/>
      ${badge ? `<text x="${(sx + 4).toFixed(1)}" y="${(sy + 10.5).toFixed(1)}" font-family="Arial,sans-serif" font-size="9" font-weight="700" fill="#0F172A">${badge}</text>` : ''}
      ${glyph}
    </g>`;
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <rect width="${w}" height="${h}" rx="4" fill="#FFFFFF"/>
    ${panels}
  </svg>`;
}
