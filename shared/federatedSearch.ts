// Shared wire contract for the search API, explorer, AI handoff and Figure Studio.
import type { FederatedBioDossier } from './bioDossier';
import type { WebApiSpeciesId } from './webApiSpecies';

export type FederatedBioToolId =
  | 'all'
  | 'gene'
  | 'protein'
  | 'pathway'
  | 'compound'
  | 'variant'
  | 'literature'
  | 'plant_microbe';

export interface FederatedBioToolMeta {
  id: FederatedBioToolId;
  label: string;
  subtitle: string;
  placeholder: string;
  examples: string[];
  sources: string[];
}

export const FEDERATED_BIO_TOOLS: FederatedBioToolMeta[] = [
  {
    id: 'all',
    label: '全库联邦检索',
    subtitle: '同时检索多物种基因、蛋白、通路、化合物、文献与专库',
    placeholder: '输入基因、蛋白、化合物、通路或关键词（如 TP53、P69905、TraesCS7D02G080300、Os03g0407400、aspirin）',
    examples: ['TP53', 'Os03g0407400', 'TraesCS7D02G080300', 'aspirin', 'CRISPR'],
    sources: ['MyGene', 'UniProt', 'Ensembl Plants', 'KEGG', 'Reactome', 'ChEMBL', 'Europe PMC'],
  },
  {
    id: 'gene',
    label: '基因全景与注释',
    subtitle: '跨 MyGene、HGNC、Ensembl / Ensembl Plants、GO 与物种整合库聚合基因信息',
    placeholder: '输入基因符号或 ID（如 BRCA1、TP53、TraesCS7D02G080300、Os03g0407400、AT1G01010）',
    examples: ['BRCA1', 'TP53', 'TraesCS7D02G080300', 'Os03g0407400'],
    sources: ['MyGene', 'HGNC', 'Ensembl', 'Ensembl Plants', 'Gene Ontology'],
  },
  {
    id: 'protein',
    label: '蛋白与 3D 结构',
    subtitle: '聚合 UniProt 注释、InterPro 结构域、AlphaFold 与 RCSB PDB',
    placeholder: '输入蛋白名、UniProt 登录号或 PDB ID（如 P69905、insulin、4HHB、kinase）',
    examples: ['P69905', 'insulin', '4HHB', 'hemoglobin'],
    sources: ['UniProtKB', 'InterPro', 'AlphaFold DB', 'RCSB PDB', 'PRIDE'],
  },
  {
    id: 'pathway',
    label: '通路与蛋白互作',
    subtitle: '检索 KEGG 代谢/信号通路、Reactome、Plant Reactome 与复合物',
    placeholder: '输入通路或生物学过程（如 apoptosis、photosynthesis、MAPK、glycolysis）',
    examples: ['apoptosis', 'photosynthesis', 'MAPK', 'glycolysis'],
    sources: ['KEGG', 'Reactome', 'Plant Reactome', 'Complex Portal', 'Rhea'],
  },
  {
    id: 'compound',
    label: '化合物与药物靶点',
    subtitle: '联动 PubChem、ChEMBL、MyChem 与 ChEBI 查询分子与活性',
    placeholder: '输入化合物/药物名或化学式（如 aspirin、imatinib、caffeine、paclitaxel）',
    examples: ['aspirin', 'imatinib', 'caffeine', 'glucose'],
    sources: ['PubChem', 'ChEMBL', 'MyChem', 'ChEBI'],
  },
  {
    id: 'variant',
    label: '变异与临床表型',
    subtitle: '检索 MyVariant 变异注释、GTEx 组织表达与文献证据',
    placeholder: '输入 rsID、基因变异或疾病名（如 BRAF、rs121913529、breast cancer）',
    examples: ['BRAF', 'rs121913529', 'BRCA1', 'diabetes'],
    sources: ['MyVariant', 'GTEx v2', 'HumanMine', 'Europe PMC'],
  },
  {
    id: 'literature',
    label: '跨库文献检索',
    subtitle: '同步检索 Europe PMC、OpenAlex、Crossref 与 DOAJ（含引用统计）',
    placeholder: '输入研究主题、基因+性状或 DOI（如 rice grain size、AlphaFold 3、wheat rust）',
    examples: ['rice grain size', 'wheat rust resistance', 'single cell RNA-seq', 'CRISPR breeding'],
    sources: ['Europe PMC', 'OpenAlex', 'Crossref', 'DOAJ'],
  },
  {
    id: 'plant_microbe',
    label: '作物、植物与微生物专题',
    subtitle: '融合 Ensembl Plants、FAIDARE BrAPI、MaizeMine、ThaleMine、Gramene、Plant Reactome、GTDB 与 BV-BRC',
    placeholder: '输入作物基因/性状或微生物分类名（如 TraesCS7D02G080300、Os03g0407400、tb1、AT1G01010、Escherichia）',
    examples: ['TraesCS7D02G080300', 'Os03g0407400', 'tb1', 'AT1G01010', 'Escherichia'],
    sources: ['Ensembl Plants', 'FAIDARE BrAPI', 'MaizeMine', 'BAR ThaleMine', 'Gramene', 'Plant Reactome', 'GTDB', 'BV-BRC'],
  },
];

export type FederatedDataType =
  | '基因'
  | '蛋白'
  | '通路'
  | '化合物'
  | '变异'
  | '表型/组学'
  | '文献'
  | '结构域'
  | '结构模型'
  | '植物/作物'
  | '微生物';

export type FederatedVisualKind =
  | 'structure_3d'
  | 'ppi_network'
  | 'pathway_map'
  | 'compound_2d'
  | 'go_dag'
  | 'alphafold_pae';

export interface FederatedVisualAsset {
  id: string;
  kind: FederatedVisualKind;
  title: string;
  subtitle: string;
  sourceName: string;
  /** 经本地白名单代理后的安全图像地址（规避 CORS/Referer 拦截） */
  imageUrl: string;
  /** 上游权威站点原始图像地址 */
  directImageUrl: string;
  /** 交互式可视化门户窗口链接（如 RCSB 3D Mol*、AlphaFold 3D、STRING 互作网、Reactome 通路浏览器） */
  interactiveUrl?: string;
  interactiveLabel?: string;
  tags?: string[];
}

export interface FederatedPortalWindow {
  id: string;
  label: string;
  category: string;
  description: string;
  url: string;
}

export interface FederatedAnalytics {
  publicationTimeline: Array<{ year: string; count: number; citations: number }>;
  topCitedPapers: Array<{ title: string; year: string; citations: number; source: string; url?: string }>;
  compoundProperties: Array<{
    id: string;
    name: string;
    mw?: number;
    logP?: number;
    maxPhase?: number;
    formula?: string;
    imageUrl?: string;
    url?: string;
  }>;
  proteinLengths: Array<{
    accession: string;
    name: string;
    length: number;
    reviewed: boolean;
    pdbCount: number;
    url?: string;
  }>;
}

export interface FederatedHit {
  id: string;
  title: string;
  subtitle?: string;
  description: string;
  url?: string;
  sourceId: string;
  sourceName: string;
  dataType: FederatedDataType;
  species?: string;
  tags: string[];
  score?: number;
  scoreLabel?: string;
  /** 条目关联的科学缩略图（如 3D 结构渲染图、分子式 2D 图、KEGG/Reactome 通路图、GO 本体 DAG 图） */
  thumbnailUrl?: string;
  /** 交互式可视化窗口直链（用于卡片一键在侧边栏打开 3D/通路浏览器） */
  interactiveUrl?: string;
  interactiveLabel?: string;
  raw?: unknown;
}

export interface FederatedSourceStatus {
  sourceId: string;
  sourceName: string;
  ok: boolean;
  hitCount: number;
  durationMs: number;
  error?: string;
  url?: string;
}

export interface FederatedFacetBucket {
  key: string;
  count: number;
}

export interface FederatedSearchResponse {
  /** Explanation when no registered source supports the requested filter combination. */
  notice?: string;
  query: string;
  tool: FederatedBioToolId;
  species: WebApiSpeciesId | 'all';
  durationMs: number;
  totalHits: number;
  sources: FederatedSourceStatus[];
  facets: {
    databases: FederatedFacetBucket[];
    dataTypes: FederatedFacetBucket[];
    species: FederatedFacetBucket[];
  };
  hits: FederatedHit[];
  /** 聚合来自外部权威数据库生成的科学图像（3D 结构、互作网络、通路图、分子图、GO 图等） */
  visualGallery: FederatedVisualAsset[];
  /** 基于本次命中实体的交互式可视化门户快捷窗口 */
  portalLinks: FederatedPortalWindow[];
  /** 面向多维科学图表（文献趋势、高引排行、化学空间散点、蛋白长度）的聚合指标 */
  analytics: FederatedAnalytics;
  /** 跨库有机融合的统一生物知识档案（跨库 ID 映射、分维度汇总、知识图谱与跨物种对照） */
  dossier: FederatedBioDossier<FederatedHit>;
}
