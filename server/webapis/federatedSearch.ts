// Federated multi-database search & normalization layer across TRACE Lab's 55+ public
// bioinformatics WebAPIs (and askWheat MCP for wheat/crop queries), modeled after
// askWheat's unified search + faceted filtering + structured visualization workflow.

import { invokeWebApi, type WebApiInvokeSuccess } from './invoke';
import { invokeMcpTool } from '../mcp/mcpRegistry';
import { buildBioImageProxyUrl } from './imageProxy';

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
    subtitle: '同时检索基因、蛋白、通路、化合物、文献与植物库',
    placeholder: '输入基因、蛋白、化合物、通路或关键词（如 TP53、P69905、Lr34、aspirin）',
    examples: ['TP53', 'Lr34', 'insulin', 'aspirin', 'CRISPR'],
    sources: ['MyGene', 'UniProt', 'KEGG', 'Reactome', 'ChEMBL', 'Europe PMC', 'askWheat'],
  },
  {
    id: 'gene',
    label: '基因全景与注释',
    subtitle: '跨 MyGene、HGNC、Ensembl、GO 与小麦库聚合基因信息',
    placeholder: '输入基因符号或 ID（如 BRCA1、TP53、ENSG00000157764、TraesCS7D02G080300）',
    examples: ['BRCA1', 'TP53', 'ENSG00000157764', 'Lr34'],
    sources: ['MyGene', 'HGNC', 'Ensembl', 'Gene Ontology', 'askWheat'],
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
    subtitle: '检索 MyVariant 变异注释与 ClinicalTables 疾病/表型词表',
    placeholder: '输入 rsID、基因变异或疾病名（如 BRAF、rs121913529、breast cancer）',
    examples: ['BRAF', 'rs121913529', 'BRCA1', 'diabetes'],
    sources: ['MyVariant', 'ClinicalTables', 'Europe PMC'],
  },
  {
    id: 'literature',
    label: '跨库文献检索',
    subtitle: '同步检索 Europe PMC、OpenAlex、Crossref 与 DOAJ（含引用统计）',
    placeholder: '输入研究主题、基因+性状或 DOI（如 wheat rust resistance、AlphaFold 3）',
    examples: ['wheat rust resistance', 'single cell RNA-seq', 'CRISPR plant breeding'],
    sources: ['Europe PMC', 'OpenAlex', 'Crossref', 'DOAJ'],
  },
  {
    id: 'plant_microbe',
    label: '植物与微生物专题',
    subtitle: '融合 askWheat、Gramene、Plant Reactome、TAIR、GTDB 与 BV-BRC',
    placeholder: '输入作物基因/性状或微生物分类名（如 Lr34、phytochrome、AT1G01010、Escherichia）',
    examples: ['Lr34', 'phytochrome', 'Rht-B1', 'Escherichia'],
    sources: ['askWheat MCP', 'Gramene', 'Plant Reactome', 'TAIR', 'GTDB', 'BV-BRC'],
  },
];

export type FederatedDataType =
  | '基因'
  | '蛋白'
  | '通路'
  | '化合物'
  | '变异'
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
  query: string;
  tool: FederatedBioToolId;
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
}

export interface FederatedSearchDeps {
  invokeApi?: typeof invokeWebApi;
  invokeMcp?: typeof invokeMcpTool;
}

const WHEAT_QUERY_RE = /wheat|小麦|traes[a-z0-9_]*|iwgsc|watkins|\b(?:lr|yr|sr|pm|rht|vrn|ppd|fhb)\d*[a-z0-9-]*\b/i;
const UNIPROT_ACC_RE = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;
const PDB_ID_RE = /^[0-9][A-Za-z0-9]{3}$/;
const ENSEMBL_ID_RE = /^ENS[A-Z]*[GTPE]\d{6,}$/i;

function stripHtml(text: unknown): string {
  return String(text ?? '')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function normalizeMyGene(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const hits = Array.isArray(obj?.hits) ? obj.hits : [];
  return hits.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const symbol = String(r.symbol || r.name || r._id || `Gene-${idx + 1}`);
    const entrez = r.entrezgene ? String(r.entrezgene) : String(r._id || '');
    const taxid = r.taxid ? `taxid:${r.taxid}` : undefined;
    const species = taxid === 'taxid:9606' ? 'Homo sapiens' : taxid === 'taxid:10090' ? 'Mus musculus' : taxid === 'taxid:3702' ? 'Arabidopsis thaliana' : taxid;
    return {
      id: `mygene:${entrez || idx}`,
      title: symbol,
      subtitle: entrez ? `NCBI Gene ${entrez}` : undefined,
      description: stripHtml(r.name || r.summary || 'MyGene 基因注释条目'),
      url: /^\d+$/.test(entrez) ? `https://www.ncbi.nlm.nih.gov/gene/${entrez}` : undefined,
      sourceId: 'mygene',
      sourceName: 'MyGene.info',
      dataType: '基因',
      species,
      tags: ['Gene', ...(r.type_of_gene ? [String(r.type_of_gene)] : [])],
      score: typeof r._score === 'number' ? Math.round(r._score * 10) / 10 : undefined,
      scoreLabel: typeof r._score === 'number' ? '相关度' : undefined,
      raw: r,
    };
  });
}

function normalizeEnsemblLookup(data: unknown): FederatedHit[] {
  const r = asObj(data);
  if (!r || !r.id) return [];
  const id = String(r.id);
  const species = r.species ? String(r.species).replace(/_/g, ' ') : undefined;
  return [{
    id: `ensembl:${id}`,
    title: String(r.display_name || id),
    subtitle: `${id} · chr${r.seq_region_name || '?'}:${r.start || '?'}-${r.end || '?'}`,
    description: stripHtml(r.description || `${r.biotype || 'gene'} (${r.assembly_name || 'Ensembl'})`),
    url: `https://www.ensembl.org/id/${encodeURIComponent(id)}`,
    sourceId: 'ensembl',
    sourceName: 'Ensembl REST',
    dataType: '基因',
    species,
    tags: [String(r.biotype || 'Ensembl'), String(r.assembly_name || '')].filter(Boolean),
    raw: r,
  }];
}

function normalizeHgnc(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const resp = asObj(obj?.response);
  const docs = Array.isArray(resp?.docs) ? resp.docs : [];
  return docs.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const symbol = String(r.symbol || `HGNC-${idx + 1}`);
    const hgncId = String(r.hgnc_id || '');
    return {
      id: `hgnc:${hgncId || idx}`,
      title: symbol,
      subtitle: hgncId,
      description: stripHtml(r.name || 'HGNC 人类官方基因命名'),
      url: hgncId ? `https://www.genenames.org/data/gene-symbol-report/#!/hgnc_id/${encodeURIComponent(hgncId)}` : undefined,
      sourceId: 'hgnc',
      sourceName: 'HGNC',
      dataType: '基因',
      species: 'Homo sapiens',
      tags: ['Official Symbol'],
      score: typeof r.score === 'number' ? Math.round(r.score * 10) / 10 : undefined,
      scoreLabel: typeof r.score === 'number' ? '匹配分' : undefined,
      raw: r,
    };
  });
}

function normalizeGeneOntology(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const docs = Array.isArray(obj?.docs) ? obj.docs : [];
  return docs.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const goId = String(r.id || `GO-${idx + 1}`);
    const isGo = /^GO:\d+$/.test(goId);
    const chartDirect = isGo ? `https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/${encodeURIComponent(goId)}/chart` : undefined;
    return {
      id: `go:${goId}`,
      title: `${goId} · ${String(r.label || '')}`.trim(),
      subtitle: String(r.category || 'Gene Ontology'),
      description: stripHtml(r.label || goId),
      url: isGo ? `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}` : undefined,
      sourceId: 'geneontology',
      sourceName: 'Gene Ontology',
      dataType: '基因',
      tags: ['GO Term', String(r.category || '')].filter(Boolean),
      thumbnailUrl: chartDirect ? buildBioImageProxyUrl(chartDirect) : undefined,
      interactiveUrl: isGo ? `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}` : undefined,
      interactiveLabel: isGo ? 'QuickGO 交互图谱' : undefined,
      raw: r,
    };
  });
}

function normalizeUniProt(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const acc = String(r.primaryAccession || `UP-${idx + 1}`);
    const proteinDesc = asObj(r.proteinDescription);
    const recName = asObj(proteinDesc?.recommendedName);
    const fullName = asObj(recName?.fullName);
    const titleName = String(fullName?.value || r.uniProtkbId || acc);
    const genes = Array.isArray(r.genes) ? r.genes : [];
    const geneSym = asObj(asObj(genes[0])?.geneName)?.value;
    const org = asObj(r.organism);
    const species = org?.scientificName ? String(org.scientificName) : undefined;
    const taxonId = typeof org?.taxonId === 'number' ? org.taxonId : undefined;
    const seq = asObj(r.sequence);
    const length = typeof seq?.length === 'number' ? seq.length : undefined;
    const reviewed = String(r.entryType || '').toLowerCase().includes('swiss-prot');
    const xrefs = Array.isArray(r.uniProtKBCrossReferences) ? r.uniProtKBCrossReferences : [];
    const pdbIds = xrefs
      .map(x => asObj(x))
      .filter(x => x && String(x.database || '').toUpperCase() === 'PDB' && typeof x.id === 'string')
      .map(x => String(x!.id).toUpperCase())
      .slice(0, 6);
    const features = Array.isArray(r.features) ? r.features : [];
    const firstPdb = pdbIds[0];
    const thumbDirect = firstPdb
      ? `https://cdn.rcsb.org/images/structures/${firstPdb.toLowerCase()}_assembly-1.jpeg`
      : undefined;
    return {
      id: `uniprot:${acc}`,
      title: geneSym ? `${String(geneSym)} — ${titleName}` : titleName,
      subtitle: `UniProt ${acc}${r.uniProtkbId ? ` (${r.uniProtkbId})` : ''}${pdbIds.length > 0 ? ` · ${pdbIds.length} PDB` : ''}`,
      description: `${species || 'Unknown organism'}${length ? ` · 长度 ${length} aa` : ''}${reviewed ? ' · Swiss-Prot 已审编' : ''}`,
      url: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(acc)}`,
      sourceId: 'uniprot',
      sourceName: 'UniProtKB',
      dataType: '蛋白',
      species,
      tags: [reviewed ? 'Swiss-Prot' : 'TrEMBL', acc, ...(firstPdb ? [`PDB:${firstPdb}`] : [])],
      score: length,
      scoreLabel: length ? '长度(aa)' : undefined,
      thumbnailUrl: thumbDirect ? buildBioImageProxyUrl(thumbDirect) : undefined,
      interactiveUrl: firstPdb
        ? `https://www.rcsb.org/3d-view/${encodeURIComponent(firstPdb)}`
        : `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
      interactiveLabel: firstPdb ? `3D 结构 (${firstPdb})` : 'AlphaFold 3D',
      raw: {
        primaryAccession: acc,
        accession: acc,
        entryType: r.entryType,
        gene: geneSym,
        proteinName: titleName,
        organism: species,
        taxonId,
        length,
        pdbIds,
        features,
        sequence: seq?.value,
        url: `https://www.uniprot.org/uniprotkb/${acc}`,
      },
    };
  });
}

function normalizeInterPro(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const meta = asObj(r.metadata) || r;
    const acc = String(meta.accession || `IPR-${idx + 1}`);
    const name = String(meta.name || acc);
    const type = String(meta.type || 'domain');
    return {
      id: `interpro:${acc}`,
      title: `${acc} · ${name}`,
      subtitle: `InterPro ${type}`,
      description: `${String(meta.source_database || 'interpro').toUpperCase()} 蛋白家族/结构域条目`,
      url: `https://www.ebi.ac.uk/interpro/entry/InterPro/${encodeURIComponent(acc)}/`,
      sourceId: 'interpro',
      sourceName: 'InterPro',
      dataType: '结构域',
      tags: [type, acc],
      raw: meta,
    };
  });
}

function normalizeAlphaFold(data: unknown): FederatedHit[] {
  const list = Array.isArray(data) ? data : [data];
  return list.slice(0, 4).flatMap((item, idx) => {
    const r = asObj(item);
    if (!r || !r.entryId) return [];
    const entryId = String(r.entryId);
    const acc = String(r.uniprotAccession || '');
    const paeDirect = typeof r.paeImageUrl === 'string' && r.paeImageUrl.startsWith('https://')
      ? r.paeImageUrl
      : acc
        ? `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(acc)}-F1-predicted_aligned_error_v4.png`
        : undefined;
    return [{
      id: `alphafold:${entryId || idx}`,
      title: `${String(r.gene || acc || entryId)} · AlphaFold 3D 预测模型`,
      subtitle: `${entryId} · ${String(r.uniprotDescription || '')}`,
      description: `物种：${String(r.organismScientificName || '未知')} · 版本 v${String(r.latestVersion || '?')} · 支持 PDB/CIF 下载`,
      url: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc || entryId)}`,
      sourceId: 'alphafold',
      sourceName: 'AlphaFold DB',
      dataType: '结构模型',
      species: r.organismScientificName ? String(r.organismScientificName) : undefined,
      tags: ['3D Structure', acc].filter(Boolean),
      thumbnailUrl: paeDirect ? buildBioImageProxyUrl(paeDirect) : undefined,
      interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc || entryId)}`,
      interactiveLabel: 'AlphaFold 3D 交互模型',
      raw: r,
    }];
  });
}

function normalizeRcsb(data: unknown): FederatedHit[] {
  const r = asObj(data);
  if (!r || !r.rcsb_id) return [];
  const id = String(r.rcsb_id);
  const struct = asObj(r.struct);
  const info = asObj(r.rcsb_entry_info);
  const res = Array.isArray(info?.resolution_combined) ? Number(info.resolution_combined[0]) : undefined;
  const imgDirect = `https://cdn.rcsb.org/images/structures/${id.toLowerCase()}_assembly-1.jpeg`;
  return [{
    id: `rcsb:${id}`,
    title: `PDB ${id} — ${String(struct?.title || id)}`,
    subtitle: `${String(info?.experimental_method || 'Structure')}${Number.isFinite(res) ? ` · ${res?.toFixed(2)} Å` : ''}`,
    description: stripHtml(struct?.pdbx_descriptor || struct?.title || ''),
    url: `https://www.rcsb.org/structure/${encodeURIComponent(id)}`,
    sourceId: 'rcsb',
    sourceName: 'RCSB PDB',
    dataType: '结构模型',
    tags: ['PDB', id],
    score: Number.isFinite(res) ? Number(res!.toFixed(2)) : undefined,
    scoreLabel: Number.isFinite(res) ? '分辨率(Å)' : undefined,
    thumbnailUrl: buildBioImageProxyUrl(imgDirect),
    interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(id)}`,
    interactiveLabel: 'RCSB Mol* 3D 视窗',
    raw: r,
  }];
}

function normalizeKeggFind(text?: string, dbLabel = 'KEGG Pathway', dataType: FederatedHit['dataType'] = '通路'): FederatedHit[] {
  if (!text) return [];
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  return lines.slice(0, 10).map((line, idx) => {
    const [rawId, ...rest] = line.split('\t');
    const id = (rawId || `kegg-${idx}`).trim();
    const desc = rest.join(' · ').trim() || id;
    const cleanId = id.replace(/^path:/, '');
    const isPathway = dataType === '通路' || /^(?:map|ko|hsa|mmu|ath|osa|taes)\d{4,5}$/i.test(cleanId);
    const pathwayImgDirect = isPathway ? `https://rest.kegg.jp/get/${encodeURIComponent(cleanId)}/image` : undefined;
    return {
      id: `kegg:${id}`,
      title: `${cleanId} — ${desc}`,
      subtitle: dbLabel,
      description: desc,
      url: isPathway
        ? `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}`
        : `https://www.kegg.jp/entry/${encodeURIComponent(cleanId)}`,
      sourceId: 'kegg',
      sourceName: 'KEGG',
      dataType,
      tags: ['KEGG', cleanId],
      thumbnailUrl: pathwayImgDirect ? buildBioImageProxyUrl(pathwayImgDirect) : undefined,
      interactiveUrl: isPathway ? `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}` : undefined,
      interactiveLabel: isPathway ? 'KEGG 交互通路图' : undefined,
      raw: { id, entry: cleanId, description: desc, pathwayImageUrl: pathwayImgDirect, url: `https://www.kegg.jp/entry/${cleanId}` },
    };
  });
}

function normalizeReactome(data: unknown, sourceId: 'reactome' | 'plantreactome', sourceName: string): FederatedHit[] {
  const obj = asObj(data);
  const groups = Array.isArray(obj?.results) ? obj.results : [];
  const out: FederatedHit[] = [];
  for (const g of groups) {
    const gObj = asObj(g);
    const entries = Array.isArray(gObj?.entries) ? gObj.entries : [];
    for (const item of entries) {
      if (out.length >= 8) break;
      const r = asObj(item) || {};
      const stId = String(r.stId || r.dbId || out.length);
      const name = stripHtml(r.name || stId);
      const species = Array.isArray(r.species) ? String(r.species[0] || '') : (r.species ? String(r.species) : undefined);
      const baseHost = sourceId === 'plantreactome' ? 'https://plantreactome.gramene.org' : 'https://reactome.org';
      const hasDiagram = /^R-[A-Z]{3}-\d+$/i.test(stId);
      const diagramDirect = hasDiagram
        ? `${baseHost}/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=6`
        : undefined;
      out.push({
        id: `${sourceId}:${stId}`,
        title: name,
        subtitle: `${stId}${r.exactType ? ` · ${r.exactType}` : ''}`,
        description: stripHtml(r.summation || `${sourceName} ${r.exactType || 'Pathway'}`),
        url: `${baseHost}/content/detail/${encodeURIComponent(stId)}`,
        sourceId,
        sourceName,
        dataType: sourceId === 'plantreactome' ? '植物/作物' : '通路',
        species: species || undefined,
        tags: [String(r.exactType || 'Pathway'), stId],
        thumbnailUrl: diagramDirect ? buildBioImageProxyUrl(diagramDirect) : undefined,
        interactiveUrl: hasDiagram ? `${baseHost}/PathwayBrowser/#/${encodeURIComponent(stId)}` : undefined,
        interactiveLabel: hasDiagram ? 'Reactome 通路浏览器' : undefined,
        raw: r,
      });
    }
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeChembl(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const molecules = Array.isArray(obj?.molecules) ? obj.molecules : [];
  return molecules.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r.molecule_chembl_id || `CHEMBL-${idx + 1}`);
    const props = asObj(r.molecule_properties);
    const structs = asObj(r.molecule_structures);
    const mw = Number(props?.full_mwt);
    const formula = props?.full_molformula ? String(props.full_molformula) : '';
    const name = String(r.pref_name || id);
    const svgDirect = /^CHEMBL\d+$/i.test(id)
      ? `https://www.ebi.ac.uk/chembl/api/data/image/${encodeURIComponent(id)}.svg`
      : undefined;
    return {
      id: `chembl:${id}`,
      title: name,
      subtitle: `${id}${formula ? ` · ${formula}` : ''}`,
      description: `${String(r.molecule_type || 'Small molecule')}${Number.isFinite(mw) ? ` · 分子量 ${mw.toFixed(1)} Da` : ''}${r.max_phase ? ` · 临床最高阶段 Phase ${r.max_phase}` : ''}`,
      url: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
      sourceId: 'chembl',
      sourceName: 'ChEMBL',
      dataType: '化合物',
      tags: [id, ...(formula ? [formula] : [])],
      score: Number.isFinite(mw) ? Math.round(mw * 10) / 10 : undefined,
      scoreLabel: Number.isFinite(mw) ? '分子量(Da)' : undefined,
      thumbnailUrl: svgDirect ? buildBioImageProxyUrl(svgDirect) : undefined,
      interactiveUrl: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
      interactiveLabel: 'ChEMBL 药物报告',
      raw: {
        molecule_chembl_id: id,
        chembl_id: id,
        name,
        formula,
        molecular_weight: Number.isFinite(mw) ? mw : undefined,
        alogp: props?.alogp,
        hbd: props?.hbd,
        hba: props?.hba,
        psa: props?.psa,
        max_phase: r.max_phase,
        smiles: structs?.canonical_smiles,
        url: `https://www.ebi.ac.uk/chembl/compound_report_card/${id}/`,
      },
    };
  });
}

function normalizePubChem(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const table = asObj(obj?.PropertyTable);
  const props = Array.isArray(table?.Properties) ? table.Properties : [];
  return props.slice(0, 5).map((item, idx) => {
    const r = asObj(item) || {};
    const cid = String(r.CID || idx);
    const mw = Number(r.MolecularWeight);
    const pngDirect = /^\d+$/.test(cid)
      ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${encodeURIComponent(cid)}/PNG?image_size=large`
      : undefined;
    return {
      id: `pubchem:${cid}`,
      title: String(r.IUPACName || `PubChem CID ${cid}`),
      subtitle: `CID ${cid} · ${String(r.MolecularFormula || '')}`,
      description: `分子式 ${String(r.MolecularFormula || '-')} · 分子量 ${Number.isFinite(mw) ? `${mw} Da` : '-'} · SMILES: ${String(r.CanonicalSMILES || r.ConnectivitySMILES || '-').slice(0, 60)}`,
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}`,
      sourceId: 'pubchem',
      sourceName: 'PubChem',
      dataType: '化合物',
      tags: [`CID:${cid}`, String(r.MolecularFormula || '')].filter(Boolean),
      score: Number.isFinite(mw) ? Math.round(mw * 10) / 10 : undefined,
      scoreLabel: Number.isFinite(mw) ? '分子量(Da)' : undefined,
      thumbnailUrl: pngDirect ? buildBioImageProxyUrl(pngDirect) : undefined,
      interactiveUrl: /^\d+$/.test(cid) ? `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}#section=3D-Conformer` : undefined,
      interactiveLabel: 'PubChem 3D 构象',
      raw: r,
    };
  });
}

function normalizeMyVariant(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const hits = Array.isArray(obj?.hits) ? obj.hits : [];
  return hits.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r._id || `var-${idx + 1}`);
    const dbsnp = asObj(r.dbsnp);
    const rsid = dbsnp?.rsid ? String(dbsnp.rsid) : undefined;
    const clinvar = asObj(r.clinvar);
    const gene = asObj(clinvar?.gene)?.symbol || asObj(dbsnp?.gene)?.symbol;
    return {
      id: `myvariant:${id}`,
      title: rsid ? `${rsid} (${id})` : id,
      subtitle: gene ? `基因 ${String(gene)}` : 'MyVariant 基因组变异',
      description: stripHtml(clinvar?.rcv ? JSON.stringify(clinvar.rcv).slice(0, 160) : `HGVS 变异位点 ${id}`),
      url: rsid ? `https://www.ncbi.nlm.nih.gov/snp/${encodeURIComponent(rsid)}` : undefined,
      sourceId: 'myvariant',
      sourceName: 'MyVariant.info',
      dataType: '变异',
      species: 'Homo sapiens',
      tags: ['Variant', ...(gene ? [String(gene)] : []), ...(rsid ? [rsid] : [])],
      raw: r,
    };
  });
}

function normalizeEuropePmc(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const listObj = asObj(obj?.resultList);
  const list = Array.isArray(listObj?.result) ? listObj.result : [];
  return list.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const pmid = r.pmid ? String(r.pmid) : '';
    const doi = r.doi ? String(r.doi) : '';
    const cites = typeof r.citedByCount === 'number' ? r.citedByCount : undefined;
    const year = r.pubYear ? String(r.pubYear) : '';
    const journal = r.journalTitle ? String(r.journalTitle) : '';
    return {
      id: `epmc:${r.id || pmid || idx}`,
      title: stripHtml(r.title || 'Untitled article'),
      subtitle: [journal, year, pmid ? `PMID:${pmid}` : '', doi ? `DOI:${doi}` : ''].filter(Boolean).join(' · '),
      description: stripHtml(r.authorString || 'Europe PMC 生物医学文献'),
      url: doi ? `https://doi.org/${doi}` : pmid ? `https://europepmc.org/article/MED/${pmid}` : undefined,
      sourceId: 'europepmc',
      sourceName: 'Europe PMC',
      dataType: '文献',
      tags: ['Paper', ...(year ? [year] : []), ...(r.isOpenAccess === 'Y' ? ['Open Access'] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeOpenAlex(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const results = Array.isArray(obj?.results) ? obj.results : [];
  return results.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const doi = r.doi ? String(r.doi) : undefined;
    const cites = typeof r.cited_by_count === 'number' ? r.cited_by_count : undefined;
    const year = r.publication_year ? String(r.publication_year) : '';
    return {
      id: `openalex:${r.id || idx}`,
      title: stripHtml(r.display_name || r.title || 'Untitled work'),
      subtitle: [year, doi ? doi.replace(/^https?:\/\/doi\.org\//i, 'DOI:') : ''].filter(Boolean).join(' · '),
      description: `OpenAlex 开放学术图谱 · 引用 ${cites ?? 0} 次`,
      url: doi || (typeof r.id === 'string' ? r.id : undefined),
      sourceId: 'openalex',
      sourceName: 'OpenAlex',
      dataType: '文献',
      tags: ['OpenAlex', ...(year ? [year] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeCrossref(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const msg = asObj(obj?.message);
  const items = Array.isArray(msg?.items) ? msg.items : [];
  return items.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const title = Array.isArray(r.title) ? String(r.title[0] || '') : String(r.title || '');
    const doi = r.DOI ? String(r.DOI) : '';
    const cites = typeof r['is-referenced-by-count'] === 'number' ? r['is-referenced-by-count'] : undefined;
    const journal = Array.isArray(r['container-title']) ? String(r['container-title'][0] || '') : '';
    return {
      id: `crossref:${doi || idx}`,
      title: stripHtml(title || doi || 'Crossref Record'),
      subtitle: [journal, doi ? `DOI:${doi}` : ''].filter(Boolean).join(' · '),
      description: `Crossref DOI 元数据${cites !== undefined ? ` · 被引 ${cites} 次` : ''}`,
      url: doi ? `https://doi.org/${doi}` : undefined,
      sourceId: 'crossref',
      sourceName: 'Crossref',
      dataType: '文献',
      tags: ['DOI', ...(r.type ? [String(r.type)] : [])],
      score: cites,
      scoreLabel: cites !== undefined ? '引用数' : undefined,
      raw: r,
    };
  });
}

function normalizeGrameneOrTair(data: unknown, sourceId: 'gramene' | 'tair', sourceName: string): FederatedHit[] {
  const obj = asObj(data);
  const docs = Array.isArray(data)
    ? data
    : Array.isArray(asObj(obj?.response)?.docs)
      ? (asObj(obj?.response)!.docs as unknown[])
      : Array.isArray(obj?.docs)
        ? obj.docs
        : [];
  return docs.slice(0, 8).map((item, idx) => {
    const r = asObj(item) || {};
    const id = String(r._id || r.id || r.gene_id || `${sourceId}-${idx + 1}`);
    const name = String(r.name || r.symbol || id);
    const sp = r.system_name || r.taxon_id || (sourceId === 'tair' ? 'Arabidopsis thaliana' : undefined);
    return {
      id: `${sourceId}:${id}`,
      title: name !== id ? `${name} (${id})` : id,
      subtitle: sourceName,
      description: stripHtml(r.description || r.biotype || `${sourceName} 植物基因注释`),
      url: sourceId === 'tair'
        ? `https://www.arabidopsis.org/servlets/TairObject?type=locus&name=${encodeURIComponent(id)}`
        : `https://ensembl.gramene.org/id/${encodeURIComponent(id)}`,
      sourceId,
      sourceName,
      dataType: '植物/作物',
      species: sp ? String(sp).replace(/_/g, ' ') : undefined,
      tags: ['Plant Gene', String(r.biotype || '')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeGtdb(data: unknown): FederatedHit[] {
  const obj = asObj(data);
  const rows = Array.isArray(obj?.rows) ? obj.rows : Array.isArray(data) ? data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const name = String(r.name || r.taxon || `GTDB-${idx + 1}`);
    return {
      id: `gtdb:${name}:${idx}`,
      title: name,
      subtitle: String(r.rank || 'GTDB Taxonomy'),
      description: `GTDB 原核生物基因组分类单元${r.nGenomes ? ` · 含 ${r.nGenomes} 个基因组` : ''}`,
      url: `https://gtdb.ecogenomic.org/tree?r=${encodeURIComponent(name)}`,
      sourceId: 'gtdb',
      sourceName: 'GTDB',
      dataType: '微生物',
      species: name,
      tags: ['Microbe', String(r.rank || 'Taxon')],
      score: typeof r.nGenomes === 'number' ? r.nGenomes : undefined,
      scoreLabel: typeof r.nGenomes === 'number' ? '基因组数' : undefined,
      raw: r,
    };
  });
}

function normalizeBvbrc(data: unknown): FederatedHit[] {
  const rows = Array.isArray(data) ? data : [];
  return rows.slice(0, 6).map((item, idx) => {
    const r = asObj(item) || {};
    const gid = String(r.genome_id || `bvbrc-${idx + 1}`);
    const name = String(r.genome_name || gid);
    return {
      id: `bvbrc:${gid}`,
      title: name,
      subtitle: `BV-BRC Genome ${gid}`,
      description: `${String(r.organism_name || name)}${r.genome_length ? ` · ${(Number(r.genome_length) / 1e6).toFixed(2)} Mb` : ''}${r.isolation_country ? ` · ${r.isolation_country}` : ''}`,
      url: `https://www.bv-brc.org/view/Genome/${encodeURIComponent(gid)}`,
      sourceId: 'bvbrc',
      sourceName: 'BV-BRC',
      dataType: '微生物',
      species: r.species ? String(r.species) : undefined,
      tags: ['Bacterial/Viral Genome', String(r.genome_status || '')].filter(Boolean),
      raw: r,
    };
  });
}

function normalizeAskWheat(parsed: unknown): FederatedHit[] {
  const obj = asObj(parsed);
  const rows = Array.isArray(obj?.results)
    ? obj.results
    : Array.isArray(obj?.hits)
      ? obj.hits
      : Array.isArray(parsed)
        ? parsed
        : [];
  return rows.slice(0, 10).map((item, idx) => {
    const r = asObj(item) || {};
    const name = String(r.name || r.gene || r.gene_id || r.title || `askWheat-${idx + 1}`);
    const db = String(r.databaseName || r.database || 'askWheat');
    const entryType = String(r.entryType || r.type || 'Wheat Data');
    return {
      id: `askwheat:${name}:${idx}`,
      title: name,
      subtitle: `${db} · ${entryType}`,
      description: stripHtml(r.description || r.summary || `${db} 小麦基因组与育种数据记录`),
      url: typeof r.url === 'string' && /^https?:\/\//.test(r.url) ? r.url : 'https://askwheat.plantdatabases.org/',
      sourceId: 'askwheat',
      sourceName: 'askWheat MCP',
      dataType: '植物/作物',
      species: Array.isArray(r.species) ? String(r.species[0] || 'Triticum aestivum') : String(r.species || 'Triticum aestivum'),
      tags: [db, entryType].filter(Boolean),
      raw: r,
    };
  });
}

function buildVisualGalleryAndPortals(
  query: string,
  tool: FederatedBioToolId,
  hits: FederatedHit[],
): { visualGallery: FederatedVisualAsset[]; portalLinks: FederatedPortalWindow[] } {
  const gallery: FederatedVisualAsset[] = [];
  const seenImg = new Set<string>();
  const pushVisual = (item: FederatedVisualAsset) => {
    if (seenImg.has(item.directImageUrl) || gallery.length >= 16) return;
    seenImg.add(item.directImageUrl);
    gallery.push(item);
  };

  const portals: FederatedPortalWindow[] = [];
  const seenPortal = new Set<string>();
  const pushPortal = (item: FederatedPortalWindow) => {
    if (seenPortal.has(item.url) || portals.length >= 10) return;
    seenPortal.add(item.url);
    portals.push(item);
  };

  let primaryGeneSymbol = '';
  let primaryTaxonId = 9606;
  let primaryEntrez = '';
  let primaryUniprot = '';
  let primaryPdb = '';
  let primaryCid = '';
  let primaryPathwayId = '';
  let primaryReactomeId = '';

  // 1. 提取实体标识符并直接收集命中条目的官方科学图像
  for (const hit of hits) {
    const raw = asObj(hit.raw);

    if (hit.sourceId === 'mygene' && raw) {
      if (!primaryGeneSymbol && typeof raw.symbol === 'string') primaryGeneSymbol = raw.symbol;
      if (typeof raw.taxid === 'number' && primaryTaxonId === 9606) primaryTaxonId = raw.taxid;
      if (!primaryEntrez && (typeof raw.entrezgene === 'number' || typeof raw.entrezgene === 'string')) {
        primaryEntrez = String(raw.entrezgene);
      }
    }

    if (hit.sourceId === 'uniprot' && raw) {
      const acc = String(raw.primaryAccession || raw.accession || '');
      const geneSym = typeof raw.gene === 'string' ? raw.gene : '';
      if (!primaryUniprot && acc) primaryUniprot = acc;
      if (!primaryGeneSymbol && geneSym) primaryGeneSymbol = geneSym;
      if (typeof raw.taxonId === 'number' && primaryTaxonId === 9606) primaryTaxonId = raw.taxonId;
      const pdbIds = Array.isArray(raw.pdbIds) ? raw.pdbIds.map(String) : [];
      for (const pdbId of pdbIds.slice(0, 2)) {
        if (!primaryPdb) primaryPdb = pdbId;
        const direct = `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`;
        pushVisual({
          id: `pdb-3d:${pdbId}`,
          kind: 'structure_3d',
          title: `PDB ${pdbId} · 3D 晶体结构`,
          subtitle: `${geneSym || acc} (${String(raw.organism || 'UniProt')})`,
          sourceName: 'RCSB PDB',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(pdbId)}`,
          interactiveLabel: '打开 Mol* 3D 视窗',
          tags: ['PDB', pdbId, acc].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'rcsb' && raw && typeof raw.rcsb_id === 'string') {
      const pdbId = raw.rcsb_id.toUpperCase();
      if (!primaryPdb) primaryPdb = pdbId;
      const direct = `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`;
      pushVisual({
        id: `pdb-3d:${pdbId}`,
        kind: 'structure_3d',
        title: `PDB ${pdbId} · 生物组装体 3D 渲染`,
        subtitle: hit.subtitle || hit.title,
        sourceName: 'RCSB PDB',
        imageUrl: buildBioImageProxyUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(pdbId)}`,
        interactiveLabel: '打开 Mol* 3D 视窗',
        tags: ['PDB', pdbId],
      });
    }

    if (hit.sourceId === 'alphafold' && raw) {
      const acc = String(raw.uniprotAccession || '');
      if (!primaryUniprot && acc) primaryUniprot = acc;
      const paeDirect = typeof raw.paeImageUrl === 'string' && raw.paeImageUrl.startsWith('https://')
        ? raw.paeImageUrl
        : acc
          ? `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(acc)}-F1-predicted_aligned_error_v4.png`
          : '';
      if (paeDirect) {
        pushVisual({
          id: `af-pae:${acc || hit.id}`,
          kind: 'alphafold_pae',
          title: `${String(raw.gene || acc)} · AlphaFold PAE 置信矩阵`,
          subtitle: `${String(raw.entryId || acc)} · 预测比对误差热图`,
          sourceName: 'AlphaFold DB',
          imageUrl: buildBioImageProxyUrl(paeDirect),
          directImageUrl: paeDirect,
          interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
          interactiveLabel: '打开 AlphaFold 3D 视窗',
          tags: ['AlphaFold', 'PAE', acc].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'kegg' && raw && typeof raw.pathwayImageUrl === 'string') {
      const cleanId = String(raw.entry || '');
      if (!primaryPathwayId && cleanId) primaryPathwayId = cleanId;
      pushVisual({
        id: `kegg-map:${cleanId}`,
        kind: 'pathway_map',
        title: `${cleanId} · KEGG 通路图谱`,
        subtitle: String(raw.description || hit.description),
        sourceName: 'KEGG',
        imageUrl: buildBioImageProxyUrl(raw.pathwayImageUrl),
        directImageUrl: raw.pathwayImageUrl,
        interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(cleanId)}`,
        interactiveLabel: '打开 KEGG 交互通路图',
        tags: ['KEGG', cleanId],
      });
    }

    if ((hit.sourceId === 'reactome' || hit.sourceId === 'plantreactome') && raw && typeof raw.stId === 'string') {
      const stId = raw.stId;
      if (/^R-[A-Z]{3}-\d+$/i.test(stId)) {
        if (!primaryReactomeId) primaryReactomeId = stId;
        const baseHost = hit.sourceId === 'plantreactome' ? 'https://plantreactome.gramene.org' : 'https://reactome.org';
        const direct = `${baseHost}/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=6`;
        pushVisual({
          id: `reactome-diag:${stId}`,
          kind: 'pathway_map',
          title: `${hit.title} · 通路流程图`,
          subtitle: `${stId}${hit.species ? ` · ${hit.species}` : ''}`,
          sourceName: hit.sourceName,
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `${baseHost}/PathwayBrowser/#/${encodeURIComponent(stId)}`,
          interactiveLabel: '打开 Reactome 通路浏览器',
          tags: [hit.sourceName, stId],
        });
      }
    }

    if (hit.sourceId === 'pubchem' && raw && raw.CID) {
      const cid = String(raw.CID);
      if (!primaryCid && /^\d+$/.test(cid)) primaryCid = cid;
      if (/^\d+$/.test(cid)) {
        const direct = `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${encodeURIComponent(cid)}/PNG?image_size=large`;
        pushVisual({
          id: `pubchem-2d:${cid}`,
          kind: 'compound_2d',
          title: `${hit.title} · 2D 化学结构`,
          subtitle: `PubChem CID ${cid}${raw.MolecularFormula ? ` · ${String(raw.MolecularFormula)}` : ''}`,
          sourceName: 'PubChem',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(cid)}#section=3D-Conformer`,
          interactiveLabel: '打开 PubChem 3D 构象',
          tags: [`CID:${cid}`, String(raw.MolecularFormula || '')].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'chembl' && raw && typeof raw.molecule_chembl_id === 'string') {
      const id = raw.molecule_chembl_id;
      if (/^CHEMBL\d+$/i.test(id)) {
        const direct = `https://www.ebi.ac.uk/chembl/api/data/image/${encodeURIComponent(id)}.svg`;
        pushVisual({
          id: `chembl-2d:${id}`,
          kind: 'compound_2d',
          title: `${hit.title} · 分子结构 (SVG)`,
          subtitle: `${id}${raw.formula ? ` · ${String(raw.formula)}` : ''}`,
          sourceName: 'ChEMBL',
          imageUrl: buildBioImageProxyUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(id)}/`,
          interactiveLabel: '打开 ChEMBL 药化卡片',
          tags: [id, String(raw.formula || '')].filter(Boolean),
        });
      }
    }

    if (hit.sourceId === 'geneontology' && raw && typeof raw.id === 'string' && /^GO:\d+$/.test(raw.id)) {
      const goId = raw.id;
      const direct = `https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/${encodeURIComponent(goId)}/chart`;
      pushVisual({
        id: `quickgo:${goId}`,
        kind: 'go_dag',
        title: `${goId} · GO 本体层级 DAG 图`,
        subtitle: String(raw.label || goId),
        sourceName: 'EBI QuickGO',
        imageUrl: buildBioImageProxyUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}`,
        interactiveLabel: '打开 QuickGO 交互图谱',
        tags: ['GO DAG', goId],
      });
    }
  }

  // 2. 自动为基因/蛋白检索合成 STRING-db 高清蛋白互作网络图（真实外部 API 实时生成 PNG）
  const ppiCandidate = primaryGeneSymbol
    || ((tool === 'all' || tool === 'gene' || tool === 'protein' || tool === 'pathway') && /^[A-Za-z][A-Za-z0-9_-]{1,18}$/.test(query) && !PDB_ID_RE.test(query) ? query : '');
  if (ppiCandidate && (tool === 'all' || tool === 'gene' || tool === 'protein' || tool === 'pathway')) {
    const stringDirect = `https://string-db.org/api/highres_image/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}&network_flavor=confidence&add_white_nodes=8`;
    pushVisual({
      id: `string-ppi:${ppiCandidate}:${primaryTaxonId}`,
      kind: 'ppi_network',
      title: `${ppiCandidate} · STRING 蛋白互作网络 (PPI)`,
      subtitle: `NCBI TaxID ${primaryTaxonId} · 置信度互作边（前 8 个高置信互作伙伴）`,
      sourceName: 'STRING-db',
      imageUrl: buildBioImageProxyUrl(stringDirect),
      directImageUrl: stringDirect,
      interactiveUrl: `https://string-db.org/cgi/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}`,
      interactiveLabel: '打开 STRING 交互网络',
      tags: ['PPI Network', ppiCandidate],
    });
  }

  // 3. 若命中 UniProt 但尚未生成 AlphaFold PAE，补充 AlphaFold PAE 误差矩阵图
  if (primaryUniprot && !gallery.some(v => v.kind === 'alphafold_pae')) {
    const paeDirect = `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(primaryUniprot)}-F1-predicted_aligned_error_v4.png`;
    pushVisual({
      id: `af-pae-auto:${primaryUniprot}`,
      kind: 'alphafold_pae',
      title: `${primaryGeneSymbol || primaryUniprot} · AlphaFold PAE 置信矩阵`,
      subtitle: `AF-${primaryUniprot}-F1 · 结构域相对位置置信度热图`,
      sourceName: 'AlphaFold DB',
      imageUrl: buildBioImageProxyUrl(paeDirect),
      directImageUrl: paeDirect,
      interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(primaryUniprot)}`,
      interactiveLabel: '打开 AlphaFold 3D 视窗',
      tags: ['AlphaFold', primaryUniprot],
    });
  }

  // 4. 构建上下文交互式门户视窗列表（一键在侧边栏 WebPanel 打开权威交互界面）
  if (primaryPdb) {
    pushPortal({
      id: `portal-rcsb-${primaryPdb}`,
      label: `RCSB Mol* 3D (${primaryPdb})`,
      category: '3D 结构',
      description: '交互式旋转/测量蛋白三维晶体结构与配体口袋',
      url: `https://www.rcsb.org/3d-view/${encodeURIComponent(primaryPdb)}`,
    });
  }
  if (primaryUniprot) {
    pushPortal({
      id: `portal-af-${primaryUniprot}`,
      label: `AlphaFold 3D (${primaryUniprot})`,
      category: '3D 预测',
      description: '交互式 pLDDT 置信度着色 3D 模型与 PAE 矩阵',
      url: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(primaryUniprot)}`,
    });
  }
  if (ppiCandidate) {
    pushPortal({
      id: `portal-string-${ppiCandidate}`,
      label: `STRING 互作网 (${ppiCandidate})`,
      category: '蛋白互作',
      description: '交互式蛋白互作网络、功能富集与共表达视图',
      url: `https://string-db.org/cgi/network?identifiers=${encodeURIComponent(ppiCandidate)}&species=${primaryTaxonId}`,
    });
  }
  if (primaryEntrez) {
    pushPortal({
      id: `portal-gdv-${primaryEntrez}`,
      label: `NCBI 基因组浏览器`,
      category: '基因组',
      description: '查看外显子/内含子轨道、变异与转录本剪接结构',
      url: `https://www.ncbi.nlm.nih.gov/gdv/browser/gene/?id=${encodeURIComponent(primaryEntrez)}`,
    });
  }
  if (primaryGeneSymbol && primaryTaxonId === 9606) {
    pushPortal({
      id: `portal-hpa-${primaryGeneSymbol}`,
      label: `Human Protein Atlas (${primaryGeneSymbol})`,
      category: '组织表达',
      description: '查看人体各组织 RNA/蛋白表达图谱与免疫组化显微图像',
      url: `https://www.proteinatlas.org/search/${encodeURIComponent(primaryGeneSymbol)}`,
    });
  }
  if (primaryPathwayId) {
    pushPortal({
      id: `portal-kegg-${primaryPathwayId}`,
      label: `KEGG 交互通路 (${primaryPathwayId})`,
      category: '代谢/信号通路',
      description: '交互式点击通路节点查看基因、酶和化合物注释',
      url: `https://www.kegg.jp/pathway/${encodeURIComponent(primaryPathwayId)}`,
    });
  }
  if (primaryReactomeId) {
    pushPortal({
      id: `portal-reactome-${primaryReactomeId}`,
      label: `Reactome 通路浏览器`,
      category: '信号通路',
      description: '缩放浏览细胞亚区室反应级联与分子复合物',
      url: `https://reactome.org/PathwayBrowser/#/${encodeURIComponent(primaryReactomeId)}`,
    });
  }
  if (primaryCid) {
    pushPortal({
      id: `portal-pubchem-${primaryCid}`,
      label: `PubChem 3D 构象 (CID ${primaryCid})`,
      category: '化合物 3D',
      description: '查看 3D 分子构象、GHS 安全性与生物活性测定数据',
      url: `https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(primaryCid)}#section=3D-Conformer`,
    });
  }

  return { visualGallery: gallery, portalLinks: portals };
}

function buildAnalytics(hits: FederatedHit[]): FederatedAnalytics {
  const yearMap = new Map<string, { count: number; citations: number }>();
  const papers: FederatedAnalytics['topCitedPapers'] = [];
  const compounds: FederatedAnalytics['compoundProperties'] = [];
  const proteins: FederatedAnalytics['proteinLengths'] = [];
  const seenCompounds = new Set<string>();
  const seenProteins = new Set<string>();

  for (const hit of hits) {
    const raw = asObj(hit.raw);
    if (hit.dataType === '文献') {
      const yearMatch = String(raw?.pubYear || raw?.publication_year || hit.tags.find(t => /^(?:19|20)\d{2}$/.test(t)) || '').match(/(?:19|20)\d{2}/);
      const year = yearMatch ? yearMatch[0] : '';
      const cites = typeof hit.score === 'number' && Number.isFinite(hit.score) ? hit.score : 0;
      if (year) {
        const cur = yearMap.get(year) || { count: 0, citations: 0 };
        cur.count += 1;
        cur.citations += cites;
        yearMap.set(year, cur);
      }
      papers.push({
        title: hit.title,
        year: year || '—',
        citations: cites,
        source: hit.sourceName,
        url: hit.url,
      });
    } else if (hit.dataType === '化合物' && raw) {
      const id = String(raw.molecule_chembl_id || raw.chembl_id || (raw.CID ? `CID:${raw.CID}` : hit.id));
      if (!seenCompounds.has(id)) {
        seenCompounds.add(id);
        const mwNum = Number(raw.molecular_weight ?? raw.MolecularWeight);
        const logPNum = Number(raw.alogp ?? raw.XLogP);
        const phaseNum = Number(raw.max_phase);
        compounds.push({
          id,
          name: hit.title,
          mw: Number.isFinite(mwNum) && mwNum > 0 ? Math.round(mwNum * 10) / 10 : undefined,
          logP: Number.isFinite(logPNum) ? Math.round(logPNum * 100) / 100 : undefined,
          maxPhase: Number.isFinite(phaseNum) ? phaseNum : undefined,
          formula: String(raw.formula || raw.MolecularFormula || '') || undefined,
          imageUrl: hit.thumbnailUrl,
          url: hit.url,
        });
      }
    } else if (hit.sourceId === 'uniprot' && raw) {
      const acc = String(raw.primaryAccession || raw.accession || hit.id);
      const length = Number(raw.length);
      if (!seenProteins.has(acc) && Number.isFinite(length) && length > 0) {
        seenProteins.add(acc);
        const pdbCount = Array.isArray(raw.pdbIds) ? raw.pdbIds.length : 0;
        proteins.push({
          accession: acc,
          name: hit.title,
          length,
          reviewed: String(raw.entryType || '').toLowerCase().includes('swiss-prot'),
          pdbCount,
          url: hit.url,
        });
      }
    }
  }

  const publicationTimeline = [...yearMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-12)
    .map(([year, stats]) => ({ year, count: stats.count, citations: stats.citations }));

  const topCitedPapers = papers
    .sort((a, b) => b.citations - a.citations)
    .slice(0, 8);

  return {
    publicationTimeline,
    topCitedPapers,
    compoundProperties: compounds.slice(0, 10),
    proteinLengths: proteins.sort((a, b) => b.length - a.length).slice(0, 8),
  };
}

function buildFacets(hits: FederatedHit[]): FederatedSearchResponse['facets'] {
  const tally = (extractor: (h: FederatedHit) => string | undefined): FederatedFacetBucket[] => {
    const map = new Map<string, number>();
    for (const h of hits) {
      const k = extractor(h)?.trim();
      if (!k) continue;
      map.set(k, (map.get(k) || 0) + 1);
    }
    return [...map.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([key, count]) => ({ key, count }));
  };
  return {
    databases: tally(h => h.sourceName),
    dataTypes: tally(h => h.dataType),
    species: tally(h => h.species),
  };
}

interface SourceTask {
  sourceId: string;
  sourceName: string;
  run: () => Promise<{ hits: FederatedHit[]; durationMs: number; ok: boolean; error?: string; url?: string }>;
}

export async function runFederatedBioSearch(
  rawQuery: string,
  tool: FederatedBioToolId = 'all',
  deps: FederatedSearchDeps = {},
): Promise<FederatedSearchResponse> {
  const query = rawQuery.trim();
  const startedAt = Date.now();
  const callApi = deps.invokeApi ?? invokeWebApi;
  const callMcp = deps.invokeMcp ?? invokeMcpTool;

  const wrapApi = (
    sourceId: string,
    sourceName: string,
    service: string,
    endpoint: string,
    params: Record<string, unknown>,
    normalize: (res: WebApiInvokeSuccess) => FederatedHit[],
  ): SourceTask => ({
    sourceId,
    sourceName,
    run: async () => {
      const t0 = Date.now();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('联邦查询子源超时（12s）')), 12_000);
        });
        const res = await Promise.race([callApi(service, endpoint, params), timeoutPromise]);
        if (res.ok === false) {
          return {
            hits: [],
            durationMs: res.durationMs ?? (Date.now() - t0),
            ok: false,
            error: res.error.message,
          };
        }
        return {
          hits: normalize(res),
          durationMs: res.durationMs,
          ok: true,
          url: res.url,
        };
      } catch (err) {
        return {
          hits: [],
          durationMs: Date.now() - t0,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    },
  });

  const askWheatTask: SourceTask = {
    sourceId: 'askwheat',
    sourceName: 'askWheat MCP',
    run: async () => {
      const t0 = Date.now();
      try {
        const res = await callMcp('askwheat', 'search_data', { query, limit: 10 }, { timeoutMs: 14_000 });
        if (!res.ok) {
          return { hits: [], durationMs: res.durationMs || (Date.now() - t0), ok: false, error: res.error };
        }
        return {
          hits: normalizeAskWheat(res.parsed),
          durationMs: res.durationMs,
          ok: true,
          url: 'https://askwheat.plantdatabases.org/',
        };
      } catch (err) {
        return { hits: [], durationMs: Date.now() - t0, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };

  const UNIPROT_COMPACT_FIELDS = 'accession,id,protein_name,gene_names,organism_name,length,reviewed,xref_pdb,ft_domain';

  const keggSmartTask: SourceTask = {
    sourceId: 'kegg',
    sourceName: 'KEGG',
    run: async () => {
      const t0 = Date.now();
      const first = await wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: 'pathway', query }, r => normalizeKeggFind(r.text, 'KEGG Pathway', '通路')).run();
      if (first.ok && first.hits.length > 0) return first;
      const fallback = await wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: 'hsa', query }, r => normalizeKeggFind(r.text, 'KEGG Gene (hsa)', '基因')).run();
      if (fallback.ok && fallback.hits.length > 0) {
        return { ...fallback, durationMs: Date.now() - t0 };
      }
      return first.ok ? first : fallback;
    },
  };

  const tasks: SourceTask[] = [];
  const isWheat = WHEAT_QUERY_RE.test(query);

  if (tool === 'all') {
    tasks.push(
      wrapApi('mygene', 'MyGene.info', 'mygene', 'query', { q: query, size: '6' }, r => normalizeMyGene(r.data)),
      wrapApi('uniprot', 'UniProtKB', 'uniprot', 'search', { query, size: '6', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      keggSmartTask,
      wrapApi('reactome', 'Reactome', 'reactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'reactome', 'Reactome')),
      wrapApi('chembl', 'ChEMBL', 'chembl', 'molecule-search', { q: query, format: 'json' }, r => normalizeChembl(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
    if (isWheat) tasks.unshift(askWheatTask);
  } else if (tool === 'gene') {
    if (ENSEMBL_ID_RE.test(query)) {
      tasks.push(
        wrapApi('ensembl', 'Ensembl REST', 'ensembl', 'lookup-id', { id: query, 'content-type': 'application/json' }, r => normalizeEnsemblLookup(r.data)),
      );
    }
    tasks.push(
      wrapApi('mygene', 'MyGene.info', 'mygene', 'query', { q: query, size: '8' }, r => normalizeMyGene(r.data)),
      wrapApi('hgnc', 'HGNC', 'hgnc', 'search', { query }, r => normalizeHgnc(r.data)),
      wrapApi('geneontology', 'Gene Ontology', 'geneontology', 'autocomplete', { term: query }, r => normalizeGeneOntology(r.data)),
    );
    if (isWheat) tasks.unshift(askWheatTask);
  } else if (tool === 'protein') {
    if (UNIPROT_ACC_RE.test(query)) {
      tasks.push(
        wrapApi('alphafold', 'AlphaFold DB', 'alphafold', 'prediction', { accession: query }, r => normalizeAlphaFold(r.data)),
      );
    }
    if (PDB_ID_RE.test(query)) {
      tasks.push(
        wrapApi('rcsb', 'RCSB PDB', 'rcsb', 'entry', { pdbId: query.toUpperCase() }, r => normalizeRcsb(r.data)),
      );
    }
    tasks.push(
      wrapApi('uniprot', 'UniProtKB', 'uniprot', 'search', { query, size: '8', format: 'json', fields: UNIPROT_COMPACT_FIELDS }, r => normalizeUniProt(r.data)),
      wrapApi('interpro', 'InterPro', 'interpro', 'entries', { search: query, page_size: '6' }, r => normalizeInterPro(r.data)),
    );
  } else if (tool === 'pathway') {
    tasks.push(
      wrapApi('kegg', 'KEGG', 'kegg', 'find', { database: 'pathway', query }, r => normalizeKeggFind(r.text, 'KEGG Pathway', '通路')),
      wrapApi('reactome', 'Reactome', 'reactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'reactome', 'Reactome')),
      wrapApi('plantreactome', 'Plant Reactome', 'plantreactome', 'search', { query, types: 'Pathway' }, r => normalizeReactome(r.data, 'plantreactome', 'Plant Reactome')),
    );
  } else if (tool === 'compound') {
    tasks.push(
      wrapApi('pubchem', 'PubChem', 'pubchem', 'compound-by-name', { name: query, properties: 'MolecularFormula,MolecularWeight,IUPACName,CanonicalSMILES' }, r => normalizePubChem(r.data)),
      wrapApi('chembl', 'ChEMBL', 'chembl', 'molecule-search', { q: query, format: 'json' }, r => normalizeChembl(r.data)),
    );
  } else if (tool === 'variant') {
    tasks.push(
      wrapApi('myvariant', 'MyVariant.info', 'myvariant', 'query', { q: query, size: '8' }, r => normalizeMyVariant(r.data)),
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query: `${query} variant OR mutation`, format: 'json', pageSize: '6' }, r => normalizeEuropePmc(r.data)),
    );
  } else if (tool === 'literature') {
    tasks.push(
      wrapApi('europepmc', 'Europe PMC', 'europepmc', 'search', { query, format: 'json', pageSize: '8' }, r => normalizeEuropePmc(r.data)),
      wrapApi('openalex', 'OpenAlex', 'openalex', 'works', { search: query, 'per-page': '8' }, r => normalizeOpenAlex(r.data)),
      wrapApi('crossref', 'Crossref', 'crossref', 'works', { query, rows: '6' }, r => normalizeCrossref(r.data)),
    );
  } else if (tool === 'plant_microbe') {
    tasks.push(
      askWheatTask,
      wrapApi('plantreactome', 'Plant Reactome', 'plantreactome', 'search', { query }, r => normalizeReactome(r.data, 'plantreactome', 'Plant Reactome')),
      wrapApi('gramene', 'Gramene', 'gramene', 'search', { q: query }, r => normalizeGrameneOrTair(r.data, 'gramene', 'Gramene')),
      wrapApi('tair', 'TAIR (拟南芥)', 'tair', 'search-arabidopsis', { q: query, rows: '6' }, r => normalizeGrameneOrTair(r.data, 'tair', 'TAIR')),
      wrapApi('gtdb', 'GTDB', 'gtdb', 'taxon-search', { query, limit: '6' }, r => normalizeGtdb(r.data)),
      wrapApi('bvbrc', 'BV-BRC', 'bvbrc', 'genome-search', { keyword: query, limit: '6' }, r => normalizeBvbrc(r.data)),
    );
  }

  const settled = await Promise.all(tasks.map(async task => {
    const res = await task.run();
    return { task, res };
  }));

  const sources: FederatedSourceStatus[] = [];
  const allHits: FederatedHit[] = [];

  for (const { task, res } of settled) {
    sources.push({
      sourceId: task.sourceId,
      sourceName: task.sourceName,
      ok: res.ok,
      hitCount: res.hits.length,
      durationMs: res.durationMs,
      error: res.error,
      url: res.url,
    });
    allHits.push(...res.hits);
  }

  const { visualGallery, portalLinks } = buildVisualGalleryAndPortals(query, tool, allHits);
  const analytics = buildAnalytics(allHits);

  return {
    query,
    tool,
    durationMs: Date.now() - startedAt,
    totalHits: allHits.length,
    sources,
    facets: buildFacets(allHits),
    hits: allHits,
    visualGallery,
    portalLinks,
    analytics,
  };
}
