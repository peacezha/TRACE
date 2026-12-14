export type JournalStyleId =
  | 'sf-estuary'
  | 'sf-bathymetry'
  | 'sf-canopy'
  | 'sf-porcelain'
  | 'sf-garnet'
  | 'sf-lilac'
  | 'sf-fluorite'
  | 'sf-pollen'
  | 'nature'
  | 'science'
  | 'cell'
  | 'pnas'
  | 'lancet'
  | 'okabe-ito'
  | 'minimal-mono';

/** 八组来自 firefly-hefeng/scientific-figures (scripts/palettes.py) 的顶刊精选学术色卡。 */
export const SCIENTIFIC_FIGURES_PALETTES = {
  Estuary: ['#BFDFD2', '#257D8B', '#68BED9', '#EFCE87', '#EAA558', '#ED8D5A'],
  Bathymetry: ['#3E4F94', '#3E90BF', '#58B6E9', '#A6C0E3', '#D8D3E7', '#FAF9CB'],
  Fluorite: ['#DCA7EB', '#A0D0D0', '#EAE936', '#B7F5DE', '#D5AABE', '#A7C0DF'],
  Porcelain: ['#EEA599', '#FAC795', '#FFE9BE', '#E3EDE0', '#ABD3E1', '#92B4C8'],
  Pollen: ['#DDDDDD', '#E6B745', '#D0DD97'],
  Canopy: ['#B8DBB3', '#72B063', '#719AAC', '#E29135', '#94C6CD', '#4A5F7E'],
  Lilac: ['#B7B7EB', '#9D9EA3', '#EAB883', '#9BBBE1', '#F09BA0'],
  Garnet: ['#8D2F25', '#4E1945', '#CB9475', '#8CBF87', '#3E608D', '#909291'],
} as const;

export type FigureSkillCategory =
  | 'differential-stats'
  | 'single-cell-dimred'
  | 'genomics-network'
  | 'graphical-abstract'
  | 'layout-styling';

export type FigureSkillMode = 'data-plot' | 'schematic' | 'layout';

export interface FigureSkillMeta {
  id: string;
  title: string;
  titleEn: string;
  category: FigureSkillCategory;
  mode: FigureSkillMode;
  summary: string;
  tags: string[];
  tools: string[];
  sourcePath: string;
  examplePrompt: string;
  accentColor: string;
}

export interface FigureDataSource {
  id: string;
  name: string;
  source: 'local' | 'cluster' | 'demo';
  /** Local absolute path (in figure-studio uploads) or remote POSIX cluster path */
  path: string;
  sessionId?: string;
  clusterLabel?: string;
  size?: number;
  format: string;
  columns?: string[];
  previewRows?: string[][];
  rowCountHint?: number;
  uploadedAt: string;
}

export interface FigureScriptMeta {
  language: 'python' | 'r' | 'javascript' | 'svg';
  code: string;
  executedOn: 'local' | 'cluster' | 'vector';
  skillIds?: string[];
  dataSources?: string[];
  stdout?: string;
  stderr?: string;
}

export type CanvasItemKind = 'image' | 'svg' | 'text' | 'shape' | 'arrow' | 'icon';

export interface CanvasItemBase {
  id: string;
  kind: CanvasItemKind;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  locked?: boolean;
  hidden?: boolean;
  groupId?: string;
}

export interface CanvasImageItem extends CanvasItemBase {
  kind: 'image';
  /** Relative server asset URL (/api/figure-studio/assets/...) or data URL */
  src: string;
  /** Optional raw SVG markup when the generated plot is an SVG */
  svgMarkup?: string;
  caption?: string;
  preserveAspectRatio?: boolean;
  script?: FigureScriptMeta;
}

export interface CanvasSvgItem extends CanvasItemBase {
  kind: 'svg';
  svgMarkup: string;
  caption?: string;
  script?: FigureScriptMeta;
}

export interface CanvasTextItem extends CanvasItemBase {
  kind: 'text';
  text: string;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontStyle?: 'normal' | 'italic';
  fontFamily: string;
  color: string;
  align: 'left' | 'center' | 'right';
  backgroundColor?: string;
  borderColor?: string;
  borderRadius?: number;
  padding?: number;
  isPanelBadge?: boolean;
}

export type CanvasShapeVariant = 'rect' | 'rounded' | 'ellipse' | 'dashed-box' | 'pill' | 'membrane';

export interface CanvasShapeItem extends CanvasItemBase {
  kind: 'shape';
  variant: CanvasShapeVariant;
  fill: string;
  stroke: string;
  strokeWidth: number;
  strokeDasharray?: string;
  label?: string;
  labelColor?: string;
  fontSize?: number;
}

export type CanvasArrowHead = 'arrow' | 'tbar' | 'double' | 'dot' | 'none';

export interface CanvasArrowItem extends CanvasItemBase {
  kind: 'arrow';
  /** Start and end coordinates in artboard pixel space */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  stroke: string;
  strokeWidth: number;
  dashed?: boolean;
  curved?: boolean;
  headStyle: CanvasArrowHead;
  label?: string;
}

export interface CanvasIconItem extends CanvasItemBase {
  kind: 'icon';
  iconId: string;
  color: string;
  secondaryColor?: string;
  label?: string;
}

export type CanvasItem =
  | CanvasImageItem
  | CanvasSvgItem
  | CanvasTextItem
  | CanvasShapeItem
  | CanvasArrowItem
  | CanvasIconItem;

export interface ArtboardConfig {
  presetId: string;
  label: string;
  width: number;
  height: number;
  background: string;
  dpi: number;
}

export interface FigureChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  reasoning?: string;
  skillIds?: string[];
  matchedSkills?: Array<{ id: string; title: string; accentColor: string }>;
  createdItemIds?: string[];
  toolLogs?: Array<{ name: string; status: 'ok' | 'error'; summary: string }>;
  createdAt: string;
}

export interface FigureProject {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  selectedSkillIds: string[];
  dataSources: FigureDataSource[];
  items: CanvasItem[];
  messages: FigureChatMessage[];
}

export type CanvasOperation =
  | { op: 'add_items'; items: CanvasItem[]; replaceBoard?: boolean }
  | { op: 'update_item'; id: string; patch: Partial<CanvasItem> }
  | { op: 'remove_items'; ids: string[] }
  | { op: 'set_artboard'; artboard: Partial<ArtboardConfig> };

export interface FigureStudioChatEvent {
  type: 'status' | 'reasoning' | 'content' | 'tool_call' | 'tool_result' | 'skills_selected' | 'canvas_ops' | 'done' | 'error';
  message?: string;
  content?: string;
  tool?: string;
  args?: unknown;
  result?: string;
  status?: 'ok' | 'error';
  skills?: Array<{ id: string; title: string; accentColor: string }>;
  reason?: string;
  ops?: CanvasOperation[];
  error?: string;
}

export const ARTBOARD_PRESETS: ArtboardConfig[] = [
  { presetId: 'graphical-abstract', label: '图形摘要 / TOC (16:9)', width: 1200, height: 675, background: '#FFFFFF', dpi: 300 },
  { presetId: 'nature-double', label: 'Nature 双栏 (183mm)', width: 1280, height: 820, background: '#FFFFFF', dpi: 300 },
  { presetId: 'nature-single', label: 'Nature 单栏 (89mm)', width: 760, height: 680, background: '#FFFFFF', dpi: 300 },
  { presetId: 'cell-full', label: 'Cell / Science 整页多子图', width: 1120, height: 1360, background: '#FFFFFF', dpi: 300 },
  { presetId: 'acs-toc', label: 'ACS / RSC 期刊 TOC', width: 1080, height: 600, background: '#FFFFFF', dpi: 300 },
  { presetId: 'square-poster', label: '正方形单图 / 汇报插图', width: 960, height: 960, background: '#FFFFFF', dpi: 300 },
];

export const JOURNAL_STYLES: Record<JournalStyleId, {
  id: JournalStyleId;
  name: string;
  subtitle: string;
  font: string;
  palette: string[];
  promptGuidance: string;
}> = {
  'sf-estuary': {
    id: 'sf-estuary',
    name: 'SF · Estuary（配对/主推）',
    subtitle: 'scientific-figures 精选色卡 · 配对比较/前后对照 · 白底黑细轴',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Estuary],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 publication standards with the Estuary palette (#257D8B, #ED8D5A, #68BED9, #EAA558, #BFDFD2, #EFCE87): pure white canvas, crisp black text & thin 0.55–0.65pt axes/ticks/point outlines, bold lowercase panel letters, editable SVG/PDF vectors.',
  },
  'sf-bathymetry': {
    id: 'sf-bathymetry',
    name: 'SF · Bathymetry（分层/连续）',
    subtitle: 'scientific-figures 精选色卡 · 分层梯度/热图与密度分布',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Bathymetry],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the Bathymetry palette (#3E4F94, #3E90BF, #58B6E9, #A6C0E3, #D8D3E7, #FAF9CB) for stratified levels, gradients, and multi-track distributions; thin black axes and zero heavy grids.',
  },
  'sf-canopy': {
    id: 'sf-canopy',
    name: 'SF · Canopy（多队列/生信）',
    subtitle: 'scientific-figures 精选色卡 · 多队列分组/植物与组学对比',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Canopy],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the Canopy palette (#72B063, #719AAC, #E29135, #4A5F7E, #B8DBB3, #94C6CD) for multi-cohort comparisons, plant/crop genomics, and grouped statistical figures.',
  },
  'sf-porcelain': {
    id: 'sf-porcelain',
    name: 'SF · Porcelain（低饱和填充）',
    subtitle: 'scientific-figures 精选色卡 · 低饱和温润填充/组织插画与箱线图',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Porcelain],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the low-saturation Porcelain palette (#EEA599, #FAC795, #FFE9BE, #E3EDE0, #ABD3E1, #92B4C8), paired with crisp thin black borders (0.35–0.55pt) for violins, boxes, and tissue diagrams.',
  },
  'sf-garnet': {
    id: 'sf-garnet',
    name: 'SF · Garnet（深色高对比）',
    subtitle: 'scientific-figures 精选色卡 · 深色标记/散点线图与森林图',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Garnet],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the deep high-contrast Garnet palette (#8D2F25, #3E608D, #8CBF87, #4E1945, #CB9475, #909291) for crisp dark markers, survival/effect-size curves, and regression lines.',
  },
  'sf-lilac': {
    id: 'sf-lilac',
    name: 'SF · Lilac（柔和分布）',
    subtitle: 'scientific-figures 精选色卡 · 柔和低饱和分组与配对分布',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Lilac],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the Lilac palette (#B7B7EB, #9BBBE1, #F09BA0, #EAB883, #9D9EA3), keeping black point outlines and clean typographic hierarchy.',
  },
  'sf-fluorite': {
    id: 'sf-fluorite',
    name: 'SF · Fluorite（荧光/多通道）',
    subtitle: 'scientific-figures 精选色卡 · 免疫荧光/病理多通道类别',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Fluorite],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the Fluorite palette (#DCA7EB, #A0D0D0, #EAE936, #B7F5DE, #D5AABE, #A7C0DF) for fluorescence channels, spatial/pathology categories, and ROI highlights.',
  },
  'sf-pollen': {
    id: 'sf-pollen',
    name: 'SF · Pollen（灰对照突出）',
    subtitle: 'scientific-figures 精选色卡 · 中性灰对照 + 暖金/淡绿焦点突出',
    font: 'Arial, Helvetica, sans-serif',
    palette: [...SCIENTIFIC_FIGURES_PALETTES.Pollen],
    promptGuidance: 'Follow firefly-hefeng/scientific-figures V4 standards with the Pollen palette (#DDDDDD control, #E6B745 primary focus, #D0DD97 secondary condition) to visually emphasize treatment vs grey control.',
  },
  nature: {
    id: 'nature',
    name: 'Nature (NPG)',
    subtitle: '高对比学术蓝红青配色 · Arial/Helvetica',
    font: 'Arial, Helvetica, sans-serif',
    palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000'],
    promptGuidance: 'Use Nature Publishing Group (NPG) aesthetic: crisp white background, clean sans-serif Arial/Helvetica typography, thin black axes (0.8pt), no top/right spines, NPG palette (#E64B35, #4DBBD5, #00A087, #3C5488, #F39B7F, #8491B4), generous whitespace.',
  },
  science: {
    id: 'science',
    name: 'Science (AAAS)',
    subtitle: '经典深蓝朱红明快配色 · Helvetica',
    font: 'Helvetica, Arial, sans-serif',
    palette: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056'],
    promptGuidance: 'Use Science/AAAS publication style: bold saturated contrast (#3B4992, #EE0000, #008B45, #631879, #008280), clean Helvetica labels, high legibility at single-column print scale.',
  },
  cell: {
    id: 'cell',
    name: 'Cell Press',
    subtitle: '柔和生物医学插画与信号通路配色',
    font: 'Arial, Helvetica, sans-serif',
    palette: ['#2E86AB', '#E85D75', '#52B788', '#F4A261', '#7B6D8D', '#E9C46A', '#264653', '#A8DADC'],
    promptGuidance: 'Use Cell Press visual language: clean biological schematic styling, soft pastel fills with crisp dark borders, clear molecular callouts, palette (#2E86AB, #E85D75, #52B788, #F4A261, #7B6D8D).',
  },
  pnas: {
    id: 'pnas',
    name: 'PNAS / 综合顶刊',
    subtitle: '沉稳经典统计蓝橘绿配色',
    font: 'Arial, Helvetica, sans-serif',
    palette: ['#1F77B4', '#FF7F0E', '#2CA02C', '#D62728', '#9467BD', '#8C564B', '#17BECF', '#7F7F7F'],
    promptGuidance: 'Use PNAS classic academic style: clear statistical axes, restrained palette (#1F77B4, #FF7F0E, #2CA02C, #D62728, #9467BD), explicit n-values and error bar definitions.',
  },
  lancet: {
    id: 'lancet',
    name: 'Lancet / NEJM 临床',
    subtitle: '医学临床队列与生存曲线规范配色',
    font: 'Arial, Helvetica, sans-serif',
    palette: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6'],
    promptGuidance: 'Use Lancet/NEJM clinical journal aesthetic: authoritative navy and crimson (#00468B, #ED0000, #42B540, #0099B4), crisp risk tables, exact confidence intervals and p-values.',
  },
  'okabe-ito': {
    id: 'okabe-ito',
    name: 'Okabe-Ito 色盲友好',
    subtitle: 'Nature Methods 推荐无障碍安全调色板',
    font: 'Arial, Helvetica, sans-serif',
    palette: ['#0072B2', '#D55E00', '#009E73', '#CC79A7', '#E69F00', '#56B4E9', '#F0E442', '#333333'],
    promptGuidance: 'Use Okabe-Ito colorblind-safe palette (#0072B2, #D55E00, #009E73, #CC79A7, #E69F00, #56B4E9) with distinct point shapes/line styles for maximum accessibility.',
  },
  'minimal-mono': {
    id: 'minimal-mono',
    name: '极简学术灰度',
    subtitle: '黑白印刷与学位论文规范风格',
    font: 'Times New Roman, Arial, serif',
    palette: ['#111827', '#4B5563', '#9CA3AF', '#D1D5DB', '#1F2937', '#6B7280'],
    promptGuidance: 'Use monochrome academic print style: crisp grayscale tones, distinct hatch patterns and dash styles so figures print cleanly in black-and-white.',
  },
};

export const FIGURE_SKILL_CATEGORIES: Array<{ id: FigureSkillCategory | 'all'; label: string }> = [
  { id: 'all', label: '全部技能' },
  { id: 'graphical-abstract', label: '图形摘要与机制图' },
  { id: 'differential-stats', label: '差异与统计图表' },
  { id: 'single-cell-dimred', label: '单细胞与降维' },
  { id: 'genomics-network', label: '基因组与互作网络' },
  { id: 'layout-styling', label: '顶刊排版与配色' },
];
