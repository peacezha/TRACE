// Federated multi-database search & normalization layer across TRACE Lab's 55+ public
// bioinformatics WebAPIs (and askWheat MCP for wheat/crop queries), modeled after
// askWheat's unified search + faceted filtering + structured visualization workflow.

import { invokeWebApi, type WebApiInvokeSuccess } from './invoke';
import { invokeMcpTool } from '../mcp/mcpRegistry';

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
    return {
      id: `go:${goId}`,
      title: `${goId} · ${String(r.label || '')}`.trim(),
      subtitle: String(r.category || 'Gene Ontology'),
      description: stripHtml(r.label || goId),
      url: /^GO:\d+/.test(goId) ? `https://amigo.geneontology.org/amigo/term/${encodeURIComponent(goId)}` : undefined,
      sourceId: 'geneontology',
      sourceName: 'Gene Ontology',
      dataType: '基因',
      tags: ['GO Term', String(r.category || '')].filter(Boolean),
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
    const seq = asObj(r.sequence);
    const length = typeof seq?.length === 'number' ? seq.length : undefined;
    const reviewed = String(r.entryType || '').toLowerCase().includes('swiss-prot');
    return {
      id: `uniprot:${acc}`,
      title: geneSym ? `${String(geneSym)} — ${titleName}` : titleName,
      subtitle: `UniProt ${acc}${r.uniProtkbId ? ` (${r.uniProtkbId})` : ''}`,
      description: `${species || 'Unknown organism'}${length ? ` · 长度 ${length} aa` : ''}${reviewed ? ' · Swiss-Prot 已审编' : ''}`,
      url: `https://www.uniprot.org/uniprotkb/${encodeURIComponent(acc)}`,
      sourceId: 'uniprot',
      sourceName: 'UniProtKB',
      dataType: '蛋白',
      species,
      tags: [reviewed ? 'Swiss-Prot' : 'TrEMBL', acc],
      score: length,
      scoreLabel: length ? '长度(aa)' : undefined,
      raw: {
        accession: acc,
        entryType: r.entryType,
        gene: geneSym,
        proteinName: titleName,
        organism: species,
        length,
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
    return {
      id: `kegg:${id}`,
      title: `${cleanId} — ${desc}`,
      subtitle: dbLabel,
      description: desc,
      url: `https://www.kegg.jp/entry/${encodeURIComponent(cleanId)}`,
      sourceId: 'kegg',
      sourceName: 'KEGG',
      dataType,
      tags: ['KEGG', cleanId],
      raw: { id, entry: cleanId, description: desc, url: `https://www.kegg.jp/entry/${cleanId}` },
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
      raw: {
        chembl_id: id,
        name,
        formula,
        molecular_weight: Number.isFinite(mw) ? mw : undefined,
        alogp: props?.alogp,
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

  const UNIPROT_COMPACT_FIELDS = 'accession,id,protein_name,gene_names,organism_name,length,reviewed';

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

  return {
    query,
    tool,
    durationMs: Date.now() - startedAt,
    totalHits: allHits.length,
    sources,
    facets: buildFacets(allHits),
    hits: allHits,
  };
}
