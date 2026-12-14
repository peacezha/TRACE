import fs from 'node:fs';
import path from 'node:path';
import matter from 'gray-matter';
import { appPath } from '../paths';
import type { FigureSkillCategory, FigureSkillMeta, FigureSkillMode } from '../../shared/figureStudio';

interface BioVizPreset {
  title: string;
  titleEn: string;
  category: FigureSkillCategory;
  mode: FigureSkillMode;
  tags: string[];
  tools: string[];
  examplePrompt: string;
  accentColor: string;
}

const BIO_VIZ_PRESETS: Record<string, BioVizPreset> = {
  'volcano-and-ma-plots': {
    title: '火山图与 MA 差异表达图',
    titleEn: 'Volcano & MA Plots',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['火山图', 'MA图', '差异表达', 'DESeq2', 'Top基因标注'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '基于我的差异表达表绘制 Nature 风格火山图，以 |log2FC|>1 且 padj<0.05 划分上下调基因，自动防重叠标注 Top 10 显著基因并输出矢量 SVG。',
    accentColor: '#E64B35',
  },
  'heatmaps-clustering': {
    title: '聚类热图与分组注释条',
    titleEn: 'Clustered Heatmaps',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['聚类热图', 'Z-score', '分组注释', 'ComplexHeatmap', 'seaborn'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '使用我的表达矩阵绘制带行 Z-score 归一化、层次聚类树和样本分组注释条的出版级热图，输出矢量 SVG 到画板。',
    accentColor: '#3C5488',
  },
  'distribution-plots': {
    title: '小提琴图 / 箱线图 / 雨云图',
    titleEn: 'Violin, Box & Raincloud Plots',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['小提琴图', '箱线图', '雨云图', '散点叠加', '分布对比'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '根据我的分组测量数据绘制 Nature 风格分组小提琴图叠加原始散点与均值误差棒，并进行组间显著性检验标注。',
    accentColor: '#00A087',
  },
  'statistical-annotation': {
    title: '统计学显著性标注（星号/P值括号）',
    titleEn: 'Statistical Significance Annotation',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['显著性检验', 'Wilcoxon', 't-test', 'ANOVA', 'P值括号'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制多组对比柱状/箱线图并自动执行非参数 Wilcoxon 检验，用规范的显著性括号和星号（*, **, ***）标注 P 值。',
    accentColor: '#0EA5E9',
  },
  'forest-funnel-plots': {
    title: '森林图与漏斗图（Meta/Cox）',
    titleEn: 'Forest & Funnel Plots',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['森林图', 'OR/HR置信区间', 'Meta分析', 'Cox回归'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制 Lancet 风格多因素回归森林图，左侧对齐变量名与样本量，中间绘制 HR 与 95% CI 误差线，右侧对齐精确数值与 P 值。',
    accentColor: '#DC2626',
  },
  'upset-plots': {
    title: '多集合交集 UpSet 图与韦恩图',
    titleEn: 'UpSet & Multi-Set Overlap Plots',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['UpSet图', '韦恩图', '差异基因交集', '多组比较'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制 4 组差异基因集合的 UpSet 交集图，清晰展示各交集基因数量与共表达组合矩阵。',
    accentColor: '#8B5CF6',
  },
  'dimensionality-reduction-plots': {
    title: 'PCA / t-SNE / UMAP 降维聚类图',
    titleEn: 'PCA, t-SNE & UMAP Embeddings',
    category: 'single-cell-dimred',
    mode: 'data-plot',
    tags: ['UMAP', 'PCA', 't-SNE', '单细胞聚类', '置信椭圆'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制带 95% 置信椭圆与主成分方差解释率的 PCA 散点图（或单细胞 UMAP 聚类图），并清晰标注各细胞亚群名称。',
    accentColor: '#6366F1',
  },
  'flow-and-transition-plots': {
    title: '桑基图与冲积流向图',
    titleEn: 'Sankey & Alluvial Flow Diagrams',
    category: 'single-cell-dimred',
    mode: 'data-plot',
    tags: ['桑基图', '冲积图', '细胞注释映射', '群落演变'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制样本来源→细胞亚群→功能状态的冲积/桑基流向图，配色柔和清晰并标注各节点占比。',
    accentColor: '#14B8A6',
  },
  'circos-plots': {
    title: '基因组圈图（Circos）',
    titleEn: 'Genomic Circos Plots',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['Circos', '基因组圈图', '共线性', 'GC含量', '基因密度'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '基于染色体坐标与轨道数据绘制多环 Circos 基因组圈图，展示染色体核型、基因密度热图与内部共线性连线。',
    accentColor: '#F59E0B',
  },
  'manhattan-qq-locuszoom': {
    title: 'GWAS 曼哈顿图、QQ 图与 LocusZoom',
    titleEn: 'Manhattan, QQ & LocusZoom Plots',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['GWAS', '曼哈顿图', 'QQ图', '显著性SNP', '精细定位'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制双色交替染色体的 GWAS 曼哈顿图与配套 QQ 图，标注全基因组显著性阈值线与 Lead SNP 基因名。',
    accentColor: '#2563EB',
  },
  'genome-tracks': {
    title: '基因组多轨道信号图（IGV/pyGenomeTracks）',
    titleEn: 'Multi-Track Genome Browser Figures',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['基因组轨道', 'ChIP-seq', 'ATAC-seq', 'RNA-seq覆盖度', '外显子'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制目标基因区间内的多轨道信号图，展示对照与处理组的覆盖度峰图以及下方基因外显子注释轨道。',
    accentColor: '#0284C7',
  },
  'network-visualization': {
    title: 'PPI / 共表达互作网络图',
    titleEn: 'PPI & Co-Expression Network Graphs',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['PPI网络', '共表达网络', 'Hub基因', 'NetworkX', '模块着色'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '基于互作边表绘制出版级蛋白互作网络图，节点大小映射连接度（Degree），颜色映射功能模块，高亮核心 Hub 基因。',
    accentColor: '#9333EA',
  },
  'oncoprint-mutation-matrices': {
    title: '肿瘤突变瀑布图（OncoPrint）',
    titleEn: 'OncoPrint Mutation Matrices',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['OncoPrint', '体细胞突变', '瀑布图', '临床注释'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制肿瘤队列 Top 20 高频突变基因的 OncoPrint 瀑布图，顶部附带样本突变负荷柱状图与右侧突变频率条形图。',
    accentColor: '#BE123C',
  },
  'lollipop-protein-maps': {
    title: '蛋白突变棒棒糖图（Lollipop）',
    titleEn: 'Protein Mutation Lollipop Maps',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['Lollipop图', '蛋白结构域', '热点突变', '氨基酸位点'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '绘制目标蛋白的结构域与体细胞突变棒棒糖图，按突变类型着色并高亮最高频热点位点。',
    accentColor: '#EA580C',
  },
  'sequence-logos': {
    title: '序列保守性 Motif Logo 图',
    titleEn: 'Sequence Motif Logo Plots',
    category: 'genomics-network',
    mode: 'data-plot',
    tags: ['Motif', 'Sequence Logo', '转录因子结合位点', '信息熵'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '根据位置频率矩阵（PFM/PWM）或比对序列绘制高清晰度 DNA/蛋白 Motif Sequence Logo 图。',
    accentColor: '#16A34A',
  },
  'multipanel-figures': {
    title: '多子图网格组合（Python/R 代码排版）',
    titleEn: 'Multi-Panel Code Composition',
    category: 'layout-styling',
    mode: 'layout',
    tags: ['多子图', 'GridSpec', 'patchwork', '栏宽规范'],
    tools: ['run_local_plot_script', 'update_canvas_layout'],
    examplePrompt: '将多个分析图表按 Nature 双栏版式组合输出并统一字号、线宽与图例对齐规范。',
    accentColor: '#334155',
  },
  'color-palettes': {
    title: '顶刊配色方案与色盲友好规范',
    titleEn: 'Publication & CVD-Safe Palettes',
    category: 'layout-styling',
    mode: 'layout',
    tags: ['Nature配色', 'Cell配色', 'Okabe-Ito', '色盲安全', '渐变色带'],
    tools: ['run_local_plot_script', 'emit_canvas_components'],
    examplePrompt: '为当前图表切换为色盲友好的 Okabe-Ito 或 Nature NPG 配色，并保证黑白打印下仍清晰可辨。',
    accentColor: '#D97706',
  },
  'ggplot2-fundamentals': {
    title: 'R ggplot2 出版级主题规范',
    titleEn: 'ggplot2 Publication Standards',
    category: 'layout-styling',
    mode: 'data-plot',
    tags: ['R语言', 'ggplot2', 'theme_classic', '矢量PDF/SVG'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '使用 R ggplot2 编写可复现脚本，应用出版级主题与矢量字体规范绘制高质量统计图表。',
    accentColor: '#2563EB',
  },
  'matplotlib-fundamentals': {
    title: 'Python Matplotlib 顶刊绘图规范',
    titleEn: 'Matplotlib Publication Standards',
    category: 'layout-styling',
    mode: 'data-plot',
    tags: ['Python', 'Matplotlib', '矢量SVG', '300DPI', '中文字体'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '使用 Python matplotlib 按顶刊线宽、字号与矢量文字规范绘制数据图表并导出 SVG。',
    accentColor: '#0284C7',
  },
  'interactive-visualization': {
    title: '高维数据多视角可视化规范',
    titleEn: 'Multi-View High-Dimensional Charts',
    category: 'single-cell-dimred',
    mode: 'data-plot',
    tags: ['多视角图表', '相关性矩阵', '分面散点', '数据探索'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '根据我的高维数据表自动生成多视角分面散点图与相关性概览图并挂载到画板。',
    accentColor: '#0D9488',
  },
  'scientific-visualization': {
    title: '通用顶刊科研可视化综合规范',
    titleEn: 'General Scientific Visualization Guide',
    category: 'layout-styling',
    mode: 'data-plot',
    tags: ['科研可视化', 'Nature/Science/Cell', '图注规范', '综合图表'],
    tools: ['run_local_plot_script', 'emit_canvas_components'],
    examplePrompt: '按照 Nature/Science/Cell 出版级科研图表通用标准，帮我从上传数据中自动选择最合适的图表类型并绘制。',
    accentColor: '#1E3A8A',
  },
  seaborn: {
    title: 'Seaborn 统计分布与相关性图库',
    titleEn: 'Seaborn Statistical Graphics',
    category: 'differential-stats',
    mode: 'data-plot',
    tags: ['Seaborn', '联合分布图', '相关性热图', '回归散点', 'Python'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '使用 Python seaborn 绘制带边际分布直方图与线性回归拟合置信区间的联合散点图（JointPlot）。',
    accentColor: '#0891B2',
  },
  matplotlib: {
    title: 'Matplotlib 高级自定义科研子图',
    titleEn: 'Matplotlib Advanced Custom Figures',
    category: 'layout-styling',
    mode: 'data-plot',
    tags: ['Matplotlib', '自定义坐标系', '双Y轴', '局部放大插图'],
    tools: ['run_local_plot_script', 'run_cluster_plot_script'],
    examplePrompt: '使用 Matplotlib 绘制带局部放大插图（Inset Axes）与自定义误差棒的高精度折线/柱状图。',
    accentColor: '#4F46E5',
  },
};

let cachedCatalog: { skills: FigureSkillMeta[]; byId: Map<string, FigureSkillMeta> } | null = null;

function safeReadSkillFile(filePath: string): { data: Record<string, any>; content: string } | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = matter(raw);
    return { data: (parsed.data || {}) as Record<string, any>, content: parsed.content || '' };
  } catch {
    return null;
  }
}

function preferUnpackedDir(p: string): string {
  const unpacked = p
    .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`)
    .replace(/([/\\])app\.asar$/, '$1app.asar.unpacked');
  if (unpacked !== p) {
    try {
      if (fs.existsSync(unpacked) && fs.statSync(unpacked).isDirectory()) return unpacked;
    } catch { /* ignore */ }
  }
  return p;
}

function loadCatalog(): { skills: FigureSkillMeta[]; byId: Map<string, FigureSkillMeta> } {
  if (cachedCatalog) return cachedCatalog;
  const skills: FigureSkillMeta[] = [];
  const byId = new Map<string, FigureSkillMeta>();
  const skillsRoot = preferUnpackedDir(appPath('skills'));

  const register = (meta: FigureSkillMeta) => {
    if (byId.has(meta.id)) return;
    skills.push(meta);
    byId.set(meta.id, meta);
  };

  // 0. Primary scientific-figures skill (firefly-hefeng/scientific-figures — V4 palettes, studio.py mm-layout, vectorart.py)
  const sfSkillFile = path.join(skillsRoot, 'scientific-figures', 'SKILL.md');
  if (fs.existsSync(sfSkillFile)) {
    const parsed = safeReadSkillFile(sfSkillFile);
    if (parsed) {
      register({
        id: 'sf:scientific-figures',
        title: 'Scientific Figures 科研绘图与主图拼版（主方案）',
        titleEn: 'Scientific Figures V4 (Primary)',
        category: 'layout-styling',
        mode: 'data-plot',
        summary: String(parsed.data.description || '基于 firefly-hefeng/scientific-figures 的出版级科研绘图主方案：8 组顶刊色卡（palettes.py）、数据驱动定量图、显微病理影像、矢量组织插画（vectorart.py）与毫米级精准多子图拼版（studio.py），输出可编辑 SVG/PDF。').trim(),
        tags: [
          'scientific-figures', '主绘图方案', '毫米精准拼版', '可编辑SVG/PDF',
          'Estuary/Bathymetry/Canopy色卡', 'studio.py', 'vectorart.py',
          '定量图', '显微影像', '组织插画', '多子图拼版',
        ],
        tools: ['run_local_plot_script', 'run_cluster_plot_script', 'emit_canvas_components', 'update_canvas_layout'],
        sourcePath: sfSkillFile,
        examplePrompt: '按照 scientific-figures V4 出版规范（白底细黑轴、palettes.py 学术色卡、可编辑矢量 SVG/PDF 与毫米精准排布），基于我的数据绘制高质量科研主图。',
        accentColor: '#257D8B',
      });
    }
  }

  // 1. Curated plotting & graphical-abstract skills (skills/scientific-plotting/*)
  const customRoot = path.join(skillsRoot, 'scientific-plotting');
  if (fs.existsSync(customRoot)) {
    for (const ent of fs.readdirSync(customRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory()) continue;
      const skillFile = path.join(customRoot, ent.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const parsed = safeReadSkillFile(skillFile);
      if (!parsed) continue;
      const d = parsed.data;
      register({
        id: `sp:${ent.name}`,
        title: String(d.title || ent.name),
        titleEn: String(d.titleEn || ent.name),
        category: (d.category as FigureSkillCategory) || 'graphical-abstract',
        mode: (d.mode as FigureSkillMode) || 'schematic',
        summary: String(d.description || parsed.content.slice(0, 220)).trim(),
        tags: Array.isArray(d.tags) ? d.tags.map(String) : [],
        tools: Array.isArray(d.tools) ? d.tools.map(String) : ['emit_canvas_components'],
        sourcePath: skillFile,
        examplePrompt: String(d.examplePrompt || `使用「${d.title || ent.name}」技能绘制高质量科研图。`),
        accentColor: String(d.accentColor || '#2563EB'),
      });
    }
  }

  // 2. BioSkills data-visualization collection (20 curated skills)
  const bioVizRoot = path.join(skillsRoot, 'bioSkills', 'data-visualization');
  if (fs.existsSync(bioVizRoot)) {
    for (const ent of fs.readdirSync(bioVizRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!ent.isDirectory()) continue;
      const skillFile = path.join(bioVizRoot, ent.name, 'SKILL.md');
      if (!fs.existsSync(skillFile)) continue;
      const parsed = safeReadSkillFile(skillFile);
      if (!parsed) continue;
      const preset = BIO_VIZ_PRESETS[ent.name];
      register({
        id: `bioviz:${ent.name}`,
        title: preset?.title || String(parsed.data.name || ent.name),
        titleEn: preset?.titleEn || ent.name,
        category: preset?.category || 'differential-stats',
        mode: preset?.mode || 'data-plot',
        summary: String(parsed.data.description || parsed.content.slice(0, 240)).trim(),
        tags: preset?.tags || [ent.name],
        tools: preset?.tools || ['run_local_plot_script', 'run_cluster_plot_script'],
        sourcePath: skillFile,
        examplePrompt: preset?.examplePrompt || `使用「${preset?.title || ent.name}」技能为我的数据绘制出版级科研图表。`,
        accentColor: preset?.accentColor || '#3C5488',
      });
    }
  }

  // 3. Scientific-agent-skills visualization skills
  const sciRoot = path.join(skillsRoot, 'scientific-agent-skills');
  for (const name of ['scientific-visualization', 'seaborn', 'matplotlib']) {
    const skillFile = path.join(sciRoot, name, 'SKILL.md');
    if (!fs.existsSync(skillFile)) continue;
    const parsed = safeReadSkillFile(skillFile);
    if (!parsed) continue;
    const preset = BIO_VIZ_PRESETS[name];
    register({
      id: `sci:${name}`,
      title: preset?.title || name,
      titleEn: preset?.titleEn || name,
      category: preset?.category || 'layout-styling',
      mode: preset?.mode || 'data-plot',
      summary: String(parsed.data.description || parsed.content.slice(0, 240)).trim(),
      tags: preset?.tags || [name],
      tools: preset?.tools || ['run_local_plot_script'],
      sourcePath: skillFile,
      examplePrompt: preset?.examplePrompt || `使用 ${name} 绘图规范生成出版级科研图表。`,
      accentColor: preset?.accentColor || '#1E3A8A',
    });
  }

  cachedCatalog = { skills, byId };
  return cachedCatalog;
}

export function clearPlottingSkillsCache(): void {
  cachedCatalog = null;
}

export function listPlottingSkills(options?: { query?: string; category?: string }): FigureSkillMeta[] {
  const { skills } = loadCatalog();
  const cat = options?.category?.trim();
  const q = options?.query?.trim().toLowerCase() || '';
  return skills.filter(s => {
    if (cat && cat !== 'all' && s.category !== cat) return false;
    if (!q) return true;
    const hay = `${s.title} ${s.titleEn} ${s.summary} ${s.tags.join(' ')} ${s.id}`.toLowerCase();
    return hay.includes(q);
  });
}

export function getPlottingSkillMeta(id: string): FigureSkillMeta | undefined {
  return loadCatalog().byId.get(id);
}

export function readPlottingSkillContent(id: string, maxChars = 11500): { meta: FigureSkillMeta; content: string } | null {
  const meta = loadCatalog().byId.get(id);
  if (!meta) return null;
  try {
    let raw = fs.readFileSync(meta.sourcePath, 'utf8');
    // 若技能目录下存在 references/（如顶刊配色规范、出版准则、常见坑），自动附加关键参考摘要避免遗漏核心规范
    const refsDir = path.join(path.dirname(meta.sourcePath), 'references');
    if (raw.length < maxChars - 800 && fs.existsSync(refsDir)) {
      try {
        const refFiles = fs.readdirSync(refsDir)
          .filter(f => /\.md$/i.test(f))
          .sort()
          .slice(0, 2);
        for (const rf of refFiles) {
          const budget = maxChars - raw.length - 120;
          if (budget < 400) break;
          const refText = fs.readFileSync(path.join(refsDir, rf), 'utf8').trim();
          if (refText) {
            raw += `\n\n### Reference: ${rf}\n${refText.slice(0, budget)}`;
          }
        }
      } catch { /* ignore ref read errors */ }
    }
    const content = raw.length > maxChars ? `${raw.slice(0, maxChars)}\n...[truncated]` : raw;
    return { meta, content };
  } catch {
    return null;
  }
}

const AUTO_SKILL_RULES: Array<{ id: string; re: RegExp; weight: number }> = [
  { id: 'sf:scientific-figures', re: /scientific-?figures|studio\.py|vectorart|palettes\.py|毫米|mm拼版|可编辑\s*svg|显微|病理|免疫组化|\bihc\b|切片|组织插画|estuary|bathymetry|canopy|porcelain|garnet|fluorite|pollen|lilac|主图拼版|组图拼版|审校/i, weight: 12 },
  { id: 'sp:graphical-abstract-toc', re: /图形摘要|graphical\s*abstract|\btoc\b|封面图|摘要图|综述图|总览图|概念图/i, weight: 10 },
  { id: 'sp:pathway-mechanism-diagram', re: /信号通路|分子机制|机制图|调控通路|通路图|pathway|mechanism|signaling|磷酸化|转录调控|互作机制/i, weight: 10 },
  { id: 'sp:experimental-workflow-flowchart', re: /流程图|技术路线|实验设计|工作流|实验步骤|研究方案|workflow|flowchart|pipeline|cohort/i, weight: 10 },
  { id: 'sp:enrichment-bubble-dotplot', re: /富集|气泡图|点图|\bkegg\b|\bgo\b|enrichment|dotplot|bubble|richfactor|generatio|pathway.*padj/i, weight: 10 },
  { id: 'sp:survival-kaplan-meier', re: /生存曲线|生存分析|kaplan|meier|km曲线|风险表|log-rank|survival|\bos\b|\bpfs\b/i, weight: 10 },
  { id: 'sp:gene-protein-domain-schematic', re: /基因结构|外显子|内含子|蛋白结构域|结构域|启动子|domain|exon|intron|crispr|sgRNA/i, weight: 10 },
  { id: 'sp:multi-omics-integration-diagram', re: /多组学|联合分析|转录组.*代谢|蛋白组.*转录|multi-?omics|整合图/i, weight: 9 },
  { id: 'sp:crop-plant-breeding-diagram', re: /小麦|水稻|玉米|作物|育种|株系|农艺性状|qtl|gwas.*作物|田间|植物|表型|wheat|rice|crop|breeding/i, weight: 9 },
  { id: 'sp:time-series-dose-response', re: /时间序列|时序|动态变化|量效|剂量|ic50|ec50|生长曲线|折线图|time.?series|dose.?response/i, weight: 9 },
  { id: 'sp:journal-composite-layout', re: /拼图|多子图|排版|面板|角标|双栏|单栏|整页|重新排布|对齐|composite|layout|panel/i, weight: 9 },
  { id: 'bioviz:volcano-and-ma-plots', re: /火山图|volcano|ma图|差异表达|差异基因|\bdeg\b|deseq2|edger|log2foldchange|log2fc/i, weight: 10 },
  { id: 'bioviz:heatmaps-clustering', re: /热图|heatmap|聚类热图|表达矩阵|z-?score|complexheatmap|clustermap/i, weight: 10 },
  { id: 'bioviz:distribution-plots', re: /小提琴|箱线图|雨云图|盒须图|分布图|violin|boxplot|raincloud|beeswarm/i, weight: 9 },
  { id: 'bioviz:statistical-annotation', re: /显著性|星号|p值|检验|wilcoxon|t-?test|anova|柱状图|误差棒|bar\s*plot/i, weight: 8 },
  { id: 'bioviz:forest-funnel-plots', re: /森林图|漏斗图|forest|funnel|meta分析|cox|风险比|\bhr\b|\bor\b/i, weight: 10 },
  { id: 'bioviz:upset-plots', re: /upset|韦恩图|venn|交集|共有基因|多集合/i, weight: 10 },
  { id: 'bioviz:dimensionality-reduction-plots', re: /umap|t-?sne|\bpca\b|降维|主成分|单细胞聚类|scRNA|scanpy|seurat/i, weight: 10 },
  { id: 'bioviz:flow-and-transition-plots', re: /桑基图|冲积图|sankey|alluvial|流向图/i, weight: 10 },
  { id: 'bioviz:circos-plots', re: /circos|弦图|圈图|共线性|chord/i, weight: 10 },
  { id: 'bioviz:genome-tracks', re: /基因组轨道|track|chip-?seq|atac-?seq|bigwig|peak|igv/i, weight: 10 },
  { id: 'bioviz:manhattan-qq-locuszoom', re: /曼哈顿|manhattan|qq图|gwas|snp位点|locuszoom/i, weight: 10 },
  { id: 'bioviz:network-visualization', re: /互作网络|共表达网络|ppi|wgcna|network|cytoscape|调控网络/i, weight: 9 },
  { id: 'bioviz:oncoprint-mutation-matrices', re: /瀑布图|oncoprint|突变谱|maf|体细胞突变/i, weight: 10 },
  { id: 'bioviz:lollipop-protein-maps', re: /棒棒糖图|lollipop|热点突变|氨基酸位点|蛋白突变/i, weight: 10 },
  { id: 'bioviz:sequence-logos', re: /motif|sequence\s*logo|序列保守|pfm|pwm|转录因子结合/i, weight: 10 },
  { id: 'bioviz:multipanel-figures', re: /多面板|双图|并排|gridspec|patchwork|cowplot|subfigure/i, weight: 6 },
  { id: 'bioviz:color-palettes', re: /配色|色盲|okabe|viridis|npg|调色板|palette/i, weight: 6 },
  { id: 'bioviz:ggplot2-fundamentals', re: /ggplot2|\br\s*语言|r脚本|r绘图/i, weight: 5 },
  { id: 'bioviz:matplotlib-fundamentals', re: /matplotlib|python绘图/i, weight: 5 },
  { id: 'sci:seaborn', re: /seaborn|jointplot|pairplot|回归散点|联合分布/i, weight: 7 },
  { id: 'sci:scientific-visualization', re: /出版级|顶刊|nature|science|cell|lancet|pnas/i, weight: 3 },
];

/**
 * 根据用户自然语言描述和已挂载的数据文件表头，自动推断最匹配的科研绘图技能。
 * 用户无需手动挑选 Skill，由系统预判 + AI 在工具调用中自主按需读取完整规范。
 */
export function autoSelectPlottingSkills(
  prompt: string,
  dataSources: Array<{ name?: string; columns?: string[]; format?: string }> = [],
  limit = 2,
): FigureSkillMeta[] {
  const { skills, byId } = loadCatalog();
  const promptText = String(prompt || '');
  const dataText = dataSources
    .map(ds => `${ds.name || ''} ${(ds.columns || []).join(' ')}`)
    .join(' ');
  const combined = `${promptText} ${dataText}`;
  const scores = new Map<string, number>();

  for (const rule of AUTO_SKILL_RULES) {
    if (!byId.has(rule.id)) continue;
    let score = 0;
    if (rule.re.test(promptText)) score += rule.weight;
    if (dataText && rule.re.test(dataText)) score += Math.round(rule.weight * 0.65);
    if (score > 0) {
      scores.set(rule.id, (scores.get(rule.id) || 0) + score);
    }
  }

  // Fallback keyword overlap against skill title & tags
  const lower = combined.toLowerCase();
  for (const skill of skills) {
    let hit = 0;
    for (const tag of skill.tags) {
      if (tag.length >= 2 && lower.includes(tag.toLowerCase())) hit += 3;
    }
    if (hit > 0) {
      scores.set(skill.id, (scores.get(skill.id) || 0) + hit);
    }
  }

  const ranked = [...scores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => byId.get(id)!)
    .filter(Boolean);

  const primarySf = byId.get('sf:scientific-figures');
  if (ranked.length > 0) {
    // 将 firefly-hefeng/scientific-figures 作为基础画图主方案协同注入（不挤掉第一位专项技能）
    if (primarySf && limit >= 2 && !ranked.some(s => s.id === primarySf.id)) {
      if (ranked.length < limit) ranked.push(primarySf);
      else ranked[ranked.length - 1] = primarySf;
    }
    return ranked;
  }

  // 默认主方案优先使用 scientific-figures，确保未命中细分关键词时仍严格遵循其出版级规范
  const fallbackId = primarySf ? 'sf:scientific-figures' : (dataSources.length > 0 ? 'sci:scientific-visualization' : 'sp:graphical-abstract-toc');
  const fallback = byId.get(fallbackId) || skills[0];
  return fallback ? [fallback] : [];
}

/** 生成提供给 AI 的全量科研绘图技能目录索引，便于 AI 自主判断并按需调用 select_plotting_skills。 */
export function buildPlottingSkillsCatalogSummary(): string {
  const { skills } = loadCatalog();
  return skills
    .map(s => `- ${s.id} | ${s.title} | mode=${s.mode} | 关键词: ${s.tags.slice(0, 5).join(', ')}`)
    .join('\n');
}
