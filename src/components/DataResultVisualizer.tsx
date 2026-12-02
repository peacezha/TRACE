import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Dna,
  Download,
  ExternalLink,
  FlaskConical,
  Globe,
  Layers,
  MessageSquare,
  Microscope,
  Search,
  Sparkles,
  Table2,
} from 'lucide-react';
import { highlightCode } from './codeHighlight';
import BioVisualGallery, {
  proxyBioImageUrl,
  type FederatedVisualAsset,
} from './BioVisualGallery';

export interface DataResultVisualizerProps {
  title?: string;
  subtitle?: string;
  data?: unknown;
  text?: string;
  durationMs?: number;
  statusCode?: number;
  sourceUrl?: string;
  onAskAi?: (prompt: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
  compact?: boolean;
}

type ViewTab = 'visual' | 'table' | 'raw';

interface ChartBar {
  label: string;
  value: number;
  max: number;
  detail?: string;
  color: string;
}

interface ChartSpec {
  title: string;
  kind: 'bar' | 'donut' | 'heatmap';
  bars: ChartBar[];
}

interface ExtractedTable {
  sourceKey: string;
  rows: Array<Record<string, unknown>>;
  columns: string[];
}

interface GenomicLocusInfo {
  chromosome: string;
  start: number;
  end: number;
  strand?: string;
  assembly?: string;
  geneName?: string;
  biotype?: string;
  exons?: Array<{ start: number; end: number; label?: string }>;
}

interface ProteinStructureInfo {
  accession?: string;
  name?: string;
  organism?: string;
  length?: number;
  molWeight?: number;
  reviewed?: boolean;
  pdbId?: string;
  resolution?: number;
  method?: string;
  plddt?: number;
  previewImageUrl?: string;
  features?: Array<{ start: number; end: number; label: string; type: string }>;
}

interface CompoundInfo {
  name?: string;
  cid?: string;
  chemblId?: string;
  formula?: string;
  molWeight?: number;
  logP?: number;
  hbd?: number;
  hba?: number;
  tpsa?: number;
  smiles?: string;
  inchiKey?: string;
  maxPhase?: number;
  previewImageUrl?: string;
}

interface LiteratureInfo {
  title: string;
  journal?: string;
  year?: string;
  citedBy?: number;
  doi?: string;
  pmid?: string;
  authors?: string[];
  abstract?: string;
  isOpenAccess?: boolean;
}

const CHART_COLORS = [
  '#7c3aed',
  '#059669',
  '#0284c7',
  '#d97706',
  '#db2777',
  '#4f46e5',
  '#0d9488',
  '#ea580c',
];

const FIELD_LABELS: Record<string, string> = {
  id: 'ID',
  _id: '记录 ID',
  gene_id: '基因 ID',
  gene: '基因',
  symbol: '基因符号',
  display_name: '显示名称',
  name: '名称',
  pref_name: '首选名称',
  title: '标题',
  full_name: '全称',
  description: '功能描述',
  summary: '摘要说明',
  abstract: '摘要',
  biotype: '生物类型',
  type_of_gene: '基因类型',
  type: '类型',
  category: '类别',
  source: '数据来源',
  database: '数据库',
  databaseName: '数据库',
  species: '物种',
  organism: '物种',
  taxid: '分类号 (TaxID)',
  chromosome: '染色体',
  chr: '染色体',
  seq_region_name: '染色体/区段',
  start: '起始位点',
  end: '终止位点',
  strand: '链方向',
  assembly_name: '参考基因组',
  iwgsc_v2: 'RefSeq v2.1',
  iwgsc_v1: 'RefSeq v1.1',
  subgenome: '亚基因组',
  primaryAccession: 'UniProt 登录号',
  uniProtkbId: 'UniProt 条目名',
  rcsb_id: 'PDB 编号',
  uniprotAccession: 'UniProt 登录号',
  globalMetricValue: '平均 pLDDT',
  entrezgene: 'NCBI Gene ID',
  hgnc_id: 'HGNC ID',
  stId: 'Reactome ID',
  CID: 'PubChem CID',
  molecule_chembl_id: 'ChEMBL ID',
  MolecularFormula: '分子式',
  full_molformula: '分子式',
  MolecularWeight: '分子量',
  full_mwt: '分子量',
  CanonicalSMILES: 'Canonical SMILES',
  canonical_smiles: 'Canonical SMILES',
  alogp: 'LogP',
  XLogP: 'XLogP',
  pmid: 'PubMed ID',
  pmcid: 'PMC ID',
  doi: 'DOI',
  pubYear: '发表年份',
  citedByCount: '被引次数',
  journalTitle: '期刊',
  total: '总记录数',
  count: '命中数量',
  total_hits: '总命中数',
  present: '存在样本数',
  absent: '缺失样本数',
  frequency: '频率',
  score: '匹配分',
  _score: '相关度分',
  status: '状态',
  url: '链接',
  homepage: '主页',
  ENTRY: 'KEGG 编号',
  NAME: '名称',
  DEFINITION: '定义',
  ORTHOLOGY: '直系同源 (KO)',
  ORGANISM: '物种',
  PATHWAY: '关联通路',
  MODULE: '功能模块',
  DISEASE: '相关疾病',
  CLASS: '分类层级',
  DBLINKS: '外部库映射',
};

function prettifyFieldLabel(key: string): string {
  if (FIELD_LABELS[key]) return FIELD_LABELS[key];
  const last = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key;
  if (FIELD_LABELS[last]) return FIELD_LABELS[last];
  return last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Parse KEGG flatfile text (ENTRY / NAME / DEFINITION / PATHWAY ...) into structured object */
function tryParseKeggFlatfile(raw: string): Record<string, unknown> | null {
  if (!/^ENTRY\s+\S+/m.test(raw)) return null;
  const lines = raw.split(/\r?\n/);
  const result: Record<string, unknown> = {};
  let currentKey = '';
  let buffer: string[] = [];

  const flush = () => {
    if (!currentKey) return;
    const cleaned = buffer.map(l => l.trim()).filter(Boolean);
    if (cleaned.length === 0) return;
    if (['PATHWAY', 'MODULE', 'DISEASE', 'DBLINKS', 'ORTHOLOGY', 'GENE', 'COMPOUND', 'DRUG'].includes(currentKey)) {
      result[currentKey] = cleaned.map(line => {
        const m = line.match(/^(\S+)\s+(.+)$/);
        return m ? { id: m[1], name: m[2] } : { id: '', name: line };
      });
    } else if (cleaned.length === 1) {
      result[currentKey] = cleaned[0];
    } else {
      result[currentKey] = cleaned.join('\n');
    }
  };

  for (const line of lines) {
    if (line.trim() === '///') break;
    const head = line.match(/^([A-Z_]{2,14})\s+(.*)$/);
    if (head) {
      flush();
      currentKey = head[1];
      buffer = [head[2]];
    } else if (currentKey && /^\s+/.test(line)) {
      buffer.push(line);
    }
  }
  flush();
  return Object.keys(result).length >= 2 ? result : null;
}

/** Parse tab-separated text (e.g. KEGG list/find, STRING TSV) into structured records */
function tryParseTsvText(raw: string): { rows: Array<Record<string, unknown>>; format: 'tsv' } | null {
  const lines = raw.split(/\r?\n/).map(l => l.trimEnd()).filter(l => l.trim().length > 0);
  if (lines.length < 2) return null;
  const firstCols = lines[0].split('\t');
  if (firstCols.length < 2 || firstCols.length > 20) return null;

  const sampleLines = lines.slice(0, Math.min(lines.length, 30));
  const consistent = sampleLines.filter(l => l.split('\t').length === firstCols.length).length;
  if (consistent < sampleLines.length * 0.8) return null;

  // Detect whether line 0 is a header or data (KEGG list/find has IDs like "path:hsa04210" on row 0)
  const looksLikeDataRow =
    firstCols.length === 2 &&
    (/^[a-z]{2,8}:[A-Za-z0-9_.-]+$/i.test(firstCols[0].trim()) || /^map\d+/i.test(firstCols[0].trim()));

  const headers = looksLikeDataRow
    ? ['id', 'description']
    : firstCols.map((h, i) => h.trim() || `col_${i + 1}`);
  const startIdx = looksLikeDataRow ? 0 : 1;

  const rows: Array<Record<string, unknown>> = [];
  for (let i = startIdx; i < Math.min(lines.length, 300); i++) {
    const parts = lines[i].split('\t');
    const row: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      row[h] = (parts[idx] ?? '').trim();
    });
    rows.push(row);
  }
  return rows.length >= 1 ? { rows, format: 'tsv' } : null;
}

function tryParseStructured(data: unknown, text?: string): unknown {
  if (data !== undefined && data !== null) {
    if (typeof data === 'string') {
      const t = data.trim();
      if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
        try { return JSON.parse(t); } catch { /* fall through */ }
      }
      const kegg = tryParseKeggFlatfile(t);
      if (kegg) return kegg;
      const tsv = tryParseTsvText(t);
      if (tsv) return { records: tsv.rows, total: tsv.rows.length };
      return data;
    }
    return data;
  }
  if (typeof text === 'string') {
    const t = text.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try { return JSON.parse(t); } catch { /* fall through */ }
    }
    const kegg = tryParseKeggFlatfile(t);
    if (kegg) return kegg;
    const tsv = tryParseTsvText(t);
    if (tsv) return { records: tsv.rows, total: tsv.rows.length };
    return text;
  }
  return null;
}

/** Human-readable single-line representation for any nested bio object (NEVER dumps raw JSON!) */
export function humanizeValue(value: unknown, depth = 0): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value.trim() || '—';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    if (Math.abs(value) >= 1000 && Number.isInteger(value)) return value.toLocaleString();
    return Number.isInteger(value) ? String(value) : String(Math.round(value * 1000) / 1000);
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    const items = value
      .slice(0, 4)
      .map(item => humanizeValue(item, depth + 1))
      .filter(s => s && s !== '—');
    if (items.length === 0) return `${value.length} 项`;
    return items.join(' · ') + (value.length > 4 ? ` (+${value.length - 4})` : '');
  }
  if (isPlainObject(value)) {
    if (depth > 3) return `${Object.keys(value).length} 个字段`;
    // Genomic coordinate object
    if ((value.chr || value.chromosome || value.seq_region_name) && value.start !== undefined && value.end !== undefined) {
      const chr = String(value.chr || value.chromosome || value.seq_region_name);
      return `${chr.startsWith('chr') ? chr : `chr${chr}`}:${Number(value.start).toLocaleString()}-${Number(value.end).toLocaleString()}`;
    }
    // UniProt-style nested wrappers
    if (typeof value.value === 'string' || typeof value.value === 'number') return humanizeValue(value.value, depth + 1);
    if (isPlainObject(value.recommendedName)) return humanizeValue(value.recommendedName, depth + 1);
    if (isPlainObject(value.fullName)) return humanizeValue(value.fullName, depth + 1);
    // Common named fields
    for (const k of ['scientificName', 'displayName', 'display_name', 'pref_name', 'fullName', 'name', 'title', 'label', 'symbol', 'geneName', 'text', 'description', 'id', 'accession', 'term']) {
      if (value[k] !== undefined && value[k] !== null && value[k] !== '') {
        const rendered = humanizeValue(value[k], depth + 1);
        if (rendered && rendered !== '—') return rendered;
      }
    }
    // Compact key: val summary (no curly braces!)
    const pairs = Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object')
      .slice(0, 3)
      .map(([k, v]) => `${prettifyFieldLabel(k)}: ${humanizeValue(v, depth + 1)}`);
    if (pairs.length > 0) return pairs.join(' · ');
    return `${Object.keys(value).length} 个属性`;
  }
  return String(value);
}

function detectFasta(parsed: unknown, rawText?: string): { header: string; seq: string } | null {
  const candidates: string[] = [];
  if (typeof rawText === 'string' && rawText.trim().startsWith('>')) candidates.push(rawText.trim());
  if (typeof parsed === 'string' && parsed.trim().startsWith('>')) candidates.push(parsed.trim());
  if (isPlainObject(parsed)) {
    for (const key of ['fasta', 'sequence', 'cds', 'protein', 'dna', 'seq']) {
      const val = parsed[key];
      const seqStr = typeof val === 'string' ? val : isPlainObject(val) && typeof val.value === 'string' ? val.value : null;
      if (seqStr && seqStr.trim().length >= 30) {
        if (seqStr.trim().startsWith('>')) candidates.push(seqStr.trim());
        else if (/^[ACGTUNRYSWKMBDHV\s*]+$/i.test(seqStr) || /^[ACDEFGHIKLMNPQRSTVWY*\s]+$/i.test(seqStr)) {
          const hdr = String(parsed.primaryAccession || parsed.gene || parsed.gene_id || parsed.id || parsed.identifier || key);
          candidates.push(`>${hdr}\n${seqStr.trim()}`);
        }
      }
    }
  }
  if (candidates.length === 0) return null;
  const first = candidates[0];
  const lines = first.split(/\r?\n/);
  const header = lines[0].startsWith('>') ? lines[0].slice(1).trim() : 'sequence';
  const seq = lines.slice(lines[0].startsWith('>') ? 1 : 0).join('').replace(/\s+/g, '');
  if (seq.length < 20) return null;
  return { header, seq };
}

function extractGenomicLocus(parsed: unknown): GenomicLocusInfo | null {
  const obj = isPlainObject(parsed) ? parsed : null;
  if (!obj) return null;

  const tryFrom = (node: Record<string, unknown>, parent?: Record<string, unknown>): GenomicLocusInfo | null => {
    const chrRaw = node.chromosome ?? node.chr ?? node.seq_region_name;
    const start = Number(node.start ?? node.start_pos ?? node.pos_start);
    const end = Number(node.end ?? node.end_pos ?? node.pos_end);
    if (!chrRaw || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;

    const exons: Array<{ start: number; end: number; label?: string }> = [];
    const exonArr = Array.isArray(node.Exon)
      ? node.Exon
      : Array.isArray(node.exons)
        ? node.exons
        : Array.isArray(node.Transcript) && isPlainObject(node.Transcript[0]) && Array.isArray(node.Transcript[0].Exon)
          ? node.Transcript[0].Exon
          : [];
    for (const ex of exonArr.slice(0, 60)) {
      if (isPlainObject(ex) && Number.isFinite(Number(ex.start)) && Number.isFinite(Number(ex.end))) {
        exons.push({ start: Number(ex.start), end: Number(ex.end), label: ex.id ? String(ex.id) : undefined });
      }
    }

    const strandVal = node.strand ?? parent?.strand;
    const strand = strandVal === 1 || strandVal === '+' || strandVal === '1'
      ? '+'
      : strandVal === -1 || strandVal === '-' || strandVal === '-1'
        ? '-'
        : undefined;

    return {
      chromosome: String(chrRaw),
      start,
      end,
      strand,
      assembly: String(node.assembly_name || parent?.assembly_name || node.genome || parent?.genome || '') || undefined,
      geneName: String(parent?.symbol || parent?.display_name || node.symbol || node.display_name || parent?.gene_id || node.id || '') || undefined,
      biotype: String(parent?.biotype || node.biotype || parent?.type_of_gene || '') || undefined,
      exons: exons.length > 0 ? exons : undefined,
    };
  };

  const direct = tryFrom(obj);
  if (direct) return direct;
  if (isPlainObject(obj.genomic_pos)) {
    const g = tryFrom(obj.genomic_pos, obj);
    if (g) return g;
  }
  if (Array.isArray(obj.genomic_pos) && isPlainObject(obj.genomic_pos[0])) {
    const g = tryFrom(obj.genomic_pos[0], obj);
    if (g) return g;
  }
  if (isPlainObject(obj.location)) {
    const g = tryFrom(obj.location, obj);
    if (g) return g;
  }
  return null;
}

function extractProteinStructure(parsed: unknown): ProteinStructureInfo | null {
  const obj = isPlainObject(parsed)
    ? parsed
    : Array.isArray(parsed) && parsed.length === 1 && isPlainObject(parsed[0])
      ? parsed[0]
      : null;
  if (!obj) return null;

  const accession = typeof obj.primaryAccession === 'string'
    ? obj.primaryAccession
    : typeof obj.uniprotAccession === 'string'
      ? obj.uniprotAccession
      : undefined;
  const pdbId = typeof obj.rcsb_id === 'string' && /^[0-9][A-Za-z0-9]{3}$/.test(obj.rcsb_id)
    ? obj.rcsb_id.toUpperCase()
    : undefined;
  const plddtNum = Number(obj.globalMetricValue ?? obj.plddt ?? obj.pLDDT);
  const plddt = Number.isFinite(plddtNum) && plddtNum > 0 && plddtNum <= 100 ? plddtNum : undefined;

  if (!accession && !pdbId && plddt === undefined) return null;

  const seqObj = isPlainObject(obj.sequence) ? obj.sequence : null;
  const length = Number(seqObj?.length ?? obj.uniprotEnd ?? obj.length);
  const molWeight = Number(seqObj?.molWeight ?? obj.molWeight);

  const name = isPlainObject(obj.proteinDescription)
    ? humanizeValue(obj.proteinDescription)
    : isPlainObject(obj.struct) && typeof obj.struct.title === 'string'
      ? obj.struct.title
      : typeof obj.uniprotDescription === 'string'
        ? obj.uniprotDescription
        : typeof obj.gene === 'string'
          ? obj.gene
          : undefined;

  const organism = isPlainObject(obj.organism)
    ? humanizeValue(obj.organism)
    : typeof obj.organismScientificName === 'string'
      ? obj.organismScientificName
      : undefined;

  const entryInfo = isPlainObject(obj.rcsb_entry_info) ? obj.rcsb_entry_info : null;
  const resCombined = Array.isArray(entryInfo?.resolution_combined) ? Number(entryInfo.resolution_combined[0]) : Number(obj.resolution);
  const resolution = Number.isFinite(resCombined) && resCombined > 0 ? resCombined : undefined;
  const method = Array.isArray(obj.exptl) && isPlainObject(obj.exptl[0]) && typeof obj.exptl[0].method === 'string'
    ? obj.exptl[0].method
    : undefined;

  const features: Array<{ start: number; end: number; label: string; type: string }> = [];
  if (Array.isArray(obj.features)) {
    for (const f of obj.features.slice(0, 40)) {
      if (!isPlainObject(f)) continue;
      const loc = isPlainObject(f.location) ? f.location : null;
      const start = Number(isPlainObject(loc?.start) ? loc.start.value : f.start);
      const end = Number(isPlainObject(loc?.end) ? loc.end.value : f.end);
      const type = String(f.type || 'Feature');
      if (Number.isFinite(start) && Number.isFinite(end) && end > start && /Domain|Region|Repeat|Binding|Active|Motif|Zinc|Transmembrane|Signal/i.test(type)) {
        features.push({ start, end, type, label: String(f.description || type) });
      }
    }
  }

  const previewImageUrl = pdbId
    ? `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`
    : undefined;

  return {
    accession,
    name,
    organism,
    length: Number.isFinite(length) && length > 0 ? length : undefined,
    molWeight: Number.isFinite(molWeight) && molWeight > 0 ? molWeight : undefined,
    reviewed: typeof obj.entryType === 'string' ? /reviewed/i.test(obj.entryType) && !/unreviewed/i.test(obj.entryType) : undefined,
    pdbId,
    resolution,
    method,
    plddt,
    previewImageUrl,
    features: features.length > 0 ? features.slice(0, 12) : undefined,
  };
}

/** Auto-detect authoritative external scientific images (KEGG, Reactome, QuickGO, PDB, AlphaFold PAE, STRING PPI) from any API response */
function extractExternalVisualAssets(parsed: unknown, sourceUrl?: string): FederatedVisualAsset[] {
  const assets: FederatedVisualAsset[] = [];
  const seen = new Set<string>();
  const push = (asset: FederatedVisualAsset) => {
    if (seen.has(asset.directImageUrl) || assets.length >= 6) return;
    seen.add(asset.directImageUrl);
    assets.push(asset);
  };

  const inspectObject = (obj: Record<string, unknown>) => {
    // 1. Explicit pathwayImageUrl / paeImageUrl
    if (typeof obj.pathwayImageUrl === 'string' && obj.pathwayImageUrl.startsWith('https://')) {
      const entry = String(obj.entry || obj.ENTRY || 'KEGG Pathway').split(/\s+/)[0];
      push({
        id: `viz-kegg-url:${entry}`,
        kind: 'pathway_map',
        title: `${entry} · KEGG 通路图谱`,
        subtitle: String(obj.description || obj.NAME || 'KEGG Pathway Map'),
        sourceName: 'KEGG',
        imageUrl: proxyBioImageUrl(obj.pathwayImageUrl),
        directImageUrl: obj.pathwayImageUrl,
        interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(entry)}`,
        interactiveLabel: '打开 KEGG 交互通路',
      });
    }

    // 2. KEGG flatfile ENTRY / PATHWAY list
    if (typeof obj.ENTRY === 'string') {
      const m = obj.ENTRY.match(/\b((?:map|ko|ec|rn|[a-z]{3,4})\d{5})\b/i);
      if (m) {
        const pid = m[1];
        const direct = `https://rest.kegg.jp/get/${encodeURIComponent(pid)}/image`;
        push({
          id: `viz-kegg:${pid}`,
          kind: 'pathway_map',
          title: `${pid} · KEGG 通路图谱`,
          subtitle: String(obj.NAME || obj.DEFINITION || pid),
          sourceName: 'KEGG',
          imageUrl: proxyBioImageUrl(direct),
          directImageUrl: direct,
          interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(pid)}`,
          interactiveLabel: '打开 KEGG 交互通路',
        });
      }
    }
    if (Array.isArray(obj.PATHWAY)) {
      for (const row of obj.PATHWAY.slice(0, 2)) {
        if (!isPlainObject(row) || typeof row.id !== 'string') continue;
        const pid = row.id.trim();
        if (/^(?:map|ko|[a-z]{3,4})\d{5}$/i.test(pid)) {
          const direct = `https://rest.kegg.jp/get/${encodeURIComponent(pid)}/image`;
          push({
            id: `viz-kegg-sub:${pid}`,
            kind: 'pathway_map',
            title: `${pid} · ${String(row.name || 'KEGG 通路')}`,
            subtitle: 'KEGG 关联代谢/信号通路图',
            sourceName: 'KEGG',
            imageUrl: proxyBioImageUrl(direct),
            directImageUrl: direct,
            interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(pid)}`,
            interactiveLabel: '打开 KEGG 交互通路',
          });
        }
      }
    }

    // 3. Reactome / Plant Reactome stId
    const stId = typeof obj.stId === 'string' ? obj.stId : typeof obj.dbId === 'string' && /^R-[A-Z]{3}-\d+$/i.test(obj.dbId) ? obj.dbId : '';
    if (/^R-[A-Z]{3}-\d+$/i.test(stId)) {
      const isPlant = Boolean(sourceUrl?.includes('plantreactome') || String(obj.species || '').match(/Oryza|Triticum|Arabidopsis|Zea/i));
      const host = isPlant ? 'https://plantreactome.gramene.org' : 'https://reactome.org';
      const direct = `${host}/ContentService/exporter/diagram/${encodeURIComponent(stId)}.png?quality=6`;
      push({
        id: `viz-reactome:${stId}`,
        kind: 'pathway_map',
        title: `${String(obj.name || obj.displayName || stId)} · 通路流程图`,
        subtitle: `${stId} · ${isPlant ? 'Plant Reactome' : 'Reactome'}`,
        sourceName: isPlant ? 'Plant Reactome' : 'Reactome',
        imageUrl: proxyBioImageUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `${host}/PathwayBrowser/#/${encodeURIComponent(stId)}`,
        interactiveLabel: '打开 Reactome 通路浏览器',
      });
    }

    // 4. QuickGO / Gene Ontology ID -> GO DAG hierarchy image
    const goId = typeof obj.id === 'string' && /^GO:\d{7}$/.test(obj.id)
      ? obj.id
      : typeof obj.goId === 'string' && /^GO:\d{7}$/.test(obj.goId)
        ? obj.goId
        : '';
    if (goId) {
      const direct = `https://www.ebi.ac.uk/QuickGO/services/ontology/go/terms/${encodeURIComponent(goId)}/chart`;
      push({
        id: `viz-go:${goId}`,
        kind: 'go_dag',
        title: `${goId} · GO 本体层级 DAG 图`,
        subtitle: String(obj.label || obj.name || 'Gene Ontology Term Chart'),
        sourceName: 'EBI QuickGO',
        imageUrl: proxyBioImageUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.ebi.ac.uk/QuickGO/term/${encodeURIComponent(goId)}`,
        interactiveLabel: '打开 QuickGO 交互图谱',
      });
    }

    // 5. AlphaFold PAE matrix
    const paeUrl = typeof obj.paeImageUrl === 'string' && obj.paeImageUrl.startsWith('https://')
      ? obj.paeImageUrl
      : typeof obj.uniprotAccession === 'string' && obj.uniprotAccession
        ? `https://alphafold.ebi.ac.uk/files/AF-${encodeURIComponent(obj.uniprotAccession)}-F1-predicted_aligned_error_v4.png`
        : '';
    if (paeUrl) {
      const acc = String(obj.uniprotAccession || obj.entryId || 'AlphaFold');
      push({
        id: `viz-af-pae:${acc}`,
        kind: 'alphafold_pae',
        title: `${String(obj.gene || acc)} · AlphaFold PAE 置信矩阵`,
        subtitle: 'Predicted Aligned Error 结构域置信热图',
        sourceName: 'AlphaFold DB',
        imageUrl: proxyBioImageUrl(paeUrl),
        directImageUrl: paeUrl,
        interactiveUrl: `https://alphafold.ebi.ac.uk/entry/${encodeURIComponent(acc)}`,
        interactiveLabel: '打开 AlphaFold 3D 视窗',
      });
    }

    // 6. UniProt cross-referenced PDB structures
    const pdbIds: string[] = [];
    if (Array.isArray(obj.pdbIds)) {
      for (const p of obj.pdbIds.slice(0, 2)) {
        if (typeof p === 'string' && /^[0-9][A-Za-z0-9]{3}$/.test(p)) pdbIds.push(p.toUpperCase());
      }
    } else if (Array.isArray(obj.uniProtKBCrossReferences)) {
      for (const x of obj.uniProtKBCrossReferences) {
        if (isPlainObject(x) && x.database === 'PDB' && typeof x.id === 'string' && /^[0-9][A-Za-z0-9]{3}$/.test(x.id)) {
          pdbIds.push(x.id.toUpperCase());
          if (pdbIds.length >= 2) break;
        }
      }
    }
    for (const pdbId of pdbIds) {
      const direct = `https://cdn.rcsb.org/images/structures/${pdbId.toLowerCase()}_assembly-1.jpeg`;
      push({
        id: `viz-pdb:${pdbId}`,
        kind: 'structure_3d',
        title: `PDB ${pdbId} · 3D 晶体结构`,
        subtitle: `${String(obj.primaryAccession || obj.gene || pdbId)} · RCSB PDB`,
        sourceName: 'RCSB PDB',
        imageUrl: proxyBioImageUrl(direct),
        directImageUrl: direct,
        interactiveUrl: `https://www.rcsb.org/3d-view/${encodeURIComponent(pdbId)}`,
        interactiveLabel: '打开 Mol* 3D 视窗',
      });
    }
  };

  if (isPlainObject(parsed)) {
    inspectObject(parsed);
    // Also inspect top 2 rows of common result arrays (e.g. KEGG TSV find, Reactome entries, QuickGO results)
    for (const key of ['records', 'results', 'hits', 'entries', 'docs']) {
      const arr = parsed[key];
      if (Array.isArray(arr)) {
        for (const item of arr.slice(0, 3)) {
          if (!isPlainObject(item)) continue;
          inspectObject(item);
          // Handle KEGG TSV rows like { id: 'path:map04210', description: 'Apoptosis' }
          if (typeof item.id === 'string') {
            const km = item.id.match(/^(?:path:)?((?:map|ko|[a-z]{3,4})\d{5})$/i);
            if (km) {
              const pid = km[1];
              const direct = `https://rest.kegg.jp/get/${encodeURIComponent(pid)}/image`;
              push({
                id: `viz-kegg-row:${pid}`,
                kind: 'pathway_map',
                title: `${pid} · KEGG 通路图谱`,
                subtitle: String(item.description || item.name || pid),
                sourceName: 'KEGG',
                imageUrl: proxyBioImageUrl(direct),
                directImageUrl: direct,
                interactiveUrl: `https://www.kegg.jp/pathway/${encodeURIComponent(pid)}`,
                interactiveLabel: '打开 KEGG 交互通路',
              });
            }
          }
        }
      }
    }
  } else if (Array.isArray(parsed)) {
    for (const item of parsed.slice(0, 3)) {
      if (isPlainObject(item)) inspectObject(item);
    }
  }

  return assets;
}

function extractCompound(parsed: unknown): CompoundInfo | null {
  let obj: Record<string, unknown> | null = isPlainObject(parsed) ? parsed : null;
  if (!obj) return null;
  // PubChem PropertyTable wrapper
  if (isPlainObject(obj.PropertyTable) && Array.isArray(obj.PropertyTable.Properties) && isPlainObject(obj.PropertyTable.Properties[0])) {
    obj = obj.PropertyTable.Properties[0];
  }
  const props = isPlainObject(obj.molecule_properties) ? obj.molecule_properties : {};
  const structs = isPlainObject(obj.molecule_structures) ? obj.molecule_structures : {};

  const cid = obj.CID !== undefined ? String(obj.CID) : undefined;
  const chemblId = typeof obj.molecule_chembl_id === 'string' ? obj.molecule_chembl_id : undefined;
  const formula = String(obj.MolecularFormula || props.full_molformula || obj.formula || '') || undefined;
  const smiles = String(obj.CanonicalSMILES || obj.ConnectivitySMILES || structs.canonical_smiles || obj.smiles || '') || undefined;

  if (!cid && !chemblId && !formula && !smiles) return null;

  const mwNum = Number(obj.MolecularWeight ?? props.full_mwt ?? props.mw_freebase ?? obj.mw);
  const logPNum = Number(obj.XLogP ?? props.alogp ?? obj.logp);
  const hbdNum = Number(obj.HBondDonorCount ?? props.hbd);
  const hbaNum = Number(obj.HBondAcceptorCount ?? props.hba);
  const tpsaNum = Number(obj.TPSA ?? props.psa);
  const maxPhaseNum = Number(obj.max_phase);

  return {
    name: String(obj.pref_name || obj.IUPACName || obj.Title || obj.name || chemblId || (cid ? `CID ${cid}` : '')) || undefined,
    cid,
    chemblId,
    formula,
    molWeight: Number.isFinite(mwNum) && mwNum > 0 ? mwNum : undefined,
    logP: Number.isFinite(logPNum) ? logPNum : undefined,
    hbd: Number.isFinite(hbdNum) ? hbdNum : undefined,
    hba: Number.isFinite(hbaNum) ? hbaNum : undefined,
    tpsa: Number.isFinite(tpsaNum) ? tpsaNum : undefined,
    smiles,
    inchiKey: String(obj.InChIKey || structs.standard_inchi_key || '') || undefined,
    maxPhase: Number.isFinite(maxPhaseNum) && maxPhaseNum > 0 ? maxPhaseNum : undefined,
    previewImageUrl: cid
      ? `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${encodeURIComponent(cid)}/PNG?image_size=220x220`
      : chemblId
        ? `https://www.ebi.ac.uk/chembl/api/data/image/${encodeURIComponent(chemblId)}.svg`
        : undefined,
  };
}

function extractLiterature(parsed: unknown): LiteratureInfo | null {
  const obj = isPlainObject(parsed) ? parsed : null;
  if (!obj) return null;
  const title = typeof obj.title === 'string' && obj.title.length > 8
    ? obj.title
    : Array.isArray(obj.title) && typeof obj.title[0] === 'string'
      ? obj.title[0]
      : undefined;
  const hasLitKeys = Boolean(obj.pmid || obj.pmcid || obj.doi || obj.DOI || obj.journalTitle || obj.citedByCount !== undefined || obj.cited_by_count !== undefined);
  if (!title || !hasLitKeys) return null;

  const year = String(obj.pubYear || obj.publication_year || obj.year || '') || undefined;
  const citedRaw = Number(obj.citedByCount ?? obj.cited_by_count ?? obj['is-referenced-by-count']);
  const authors: string[] = [];
  if (typeof obj.authorString === 'string') {
    authors.push(...obj.authorString.split(/,\s*/).filter(Boolean).slice(0, 8));
  } else if (Array.isArray(obj.authorships)) {
    for (const a of obj.authorships.slice(0, 8)) {
      if (isPlainObject(a) && isPlainObject(a.author) && typeof a.author.display_name === 'string') {
        authors.push(a.author.display_name);
      }
    }
  } else if (Array.isArray(obj.author)) {
    for (const a of obj.author.slice(0, 8)) {
      if (isPlainObject(a)) {
        const nm = [a.given, a.family].filter(Boolean).join(' ') || String(a.name || '');
        if (nm) authors.push(nm);
      }
    }
  }

  return {
    title: title.replace(/<[^>]+>/g, ''),
    journal: String(obj.journalTitle || (isPlainObject(obj.primary_location) && isPlainObject(obj.primary_location.source) ? obj.primary_location.source.display_name : '') || (Array.isArray(obj['container-title']) ? obj['container-title'][0] : '') || '') || undefined,
    year,
    citedBy: Number.isFinite(citedRaw) ? citedRaw : undefined,
    doi: String(obj.doi || obj.DOI || '') || undefined,
    pmid: obj.pmid ? String(obj.pmid) : undefined,
    authors: authors.length > 0 ? authors : undefined,
    abstract: typeof obj.abstractText === 'string' ? obj.abstractText.replace(/<[^>]+>/g, '') : typeof obj.abstract === 'string' ? obj.abstract.replace(/<[^>]+>/g, '') : undefined,
    isOpenAccess: obj.isOpenAccess === 'Y' || obj.isOpenAccess === true || (isPlainObject(obj.open_access) && obj.open_access.is_oa === true),
  };
}

function formatChemicalFormula(formula: string): React.ReactNode {
  const parts = formula.split(/(\d+)/);
  return parts.map((part, idx) =>
    /^\d+$/.test(part) ? <sub key={idx} className="text-[0.72em]">{part}</sub> : <span key={idx}>{part}</span>,
  );
}

function extractPrimaryTable(parsed: unknown): ExtractedTable | null {
  const candidateArrays: Array<{ key: string; rows: Array<Record<string, unknown>> }> = [];

  const collect = (node: unknown, pathKey: string, depth: number) => {
    if (depth > 3 || !node) return;
    if (Array.isArray(node)) {
      const objRows = node.filter(isPlainObject);
      if (objRows.length > 0 && objRows.length >= node.length * 0.5) {
        candidateArrays.push({ key: pathKey || 'records', rows: objRows });
      }
      return;
    }
    if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        collect(v, pathKey ? `${pathKey}.${k}` : k, depth + 1);
      }
    }
  };

  collect(parsed, '', 0);
  if (candidateArrays.length === 0) return null;

  const preferredKeys = /(?:results|result|hits|docs|genes|mutants|qtls|qtl|associations|homoeologues|homologs|orthologues|cultivars|haplotypes|papers|articles|sources|candidates|records|molecules|entries|pathways|PATHWAY|MODULE|data|items|Properties)$/i;
  candidateArrays.sort((a, b) => {
    const ap = preferredKeys.test(a.key) ? 1 : 0;
    const bp = preferredKeys.test(b.key) ? 1 : 0;
    if (ap !== bp) return bp - ap;
    return b.rows.length - a.rows.length;
  });

  const best = candidateArrays[0];
  const colCounts = new Map<string, number>();
  for (const row of best.rows.slice(0, 40)) {
    for (const [k, v] of Object.entries(row)) {
      if (v !== null && v !== undefined && v !== '') {
        colCounts.set(k, (colCounts.get(k) || 0) + 1);
      }
    }
  }
  const columns = [...colCounts.keys()].slice(0, 10);
  if (columns.length === 0) return null;
  return { sourceKey: best.key, rows: best.rows, columns };
}

function subgenomeColor(label: string, idx: number): string {
  if (/^\d?A$/i.test(label) || /chr\dA/i.test(label)) return '#d97706';
  if (/^\d?B$/i.test(label) || /chr\dB/i.test(label)) return '#0284c7';
  if (/^\d?D$/i.test(label) || /chr\dD/i.test(label)) return '#059669';
  return CHART_COLORS[idx % CHART_COLORS.length];
}

function subgenomeBadgeClass(text: string): string {
  if (/(?:^|\b|\d)A(?:$|\b)/i.test(text) || /TraesCS\dA/i.test(text)) return 'bio-pill-amber';
  if (/(?:^|\b|\d)B(?:$|\b)/i.test(text) || /TraesCS\dB/i.test(text)) return 'bio-pill-sky';
  if (/(?:^|\b|\d)D(?:$|\b)/i.test(text) || /TraesCS\dD/i.test(text)) return 'bio-pill-emerald';
  return 'border-accent/35 bg-accent/12 text-accent';
}

function extractCharts(parsed: unknown, table: ExtractedTable | null): ChartSpec[] {
  const charts: ChartSpec[] = [];

  const scanObj = (obj: Record<string, unknown>, prefix = '') => {
    const present = Number(obj.present ?? obj.present_count ?? obj.n_present);
    const absent = Number(obj.absent ?? obj.absent_count ?? obj.n_absent);
    if (Number.isFinite(present) && Number.isFinite(absent) && present + absent > 0) {
      const total = present + absent;
      charts.push({
        title: prefix ? `${prettifyFieldLabel(prefix)} 存在/缺失占比 (PAV)` : '泛基因组存在/缺失占比 (PAV)',
        kind: 'donut',
        bars: [
          { label: '存在 (Present)', value: present, max: total, detail: `${((present / total) * 100).toFixed(1)}%`, color: '#059669' },
          { label: '缺失 (Absent)', value: absent, max: total, detail: `${((absent / total) * 100).toFixed(1)}%`, color: '#d97706' },
        ],
      });
    }
    for (const [k, v] of Object.entries(obj)) {
      if (isPlainObject(v)) {
        const entries = Object.entries(v).filter(([, val]) => typeof val === 'number' && Number.isFinite(val) && val >= 0);
        if (entries.length >= 2 && entries.length <= 24 && entries.length === Object.keys(v).length) {
          const sorted = entries.sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 14);
          const max = Math.max(...sorted.map(([, val]) => Number(val)), 1);
          const isExpressionLike = /expr|tpm|fpkm|tissue|stage|condition|heat/i.test(k);
          charts.push({
            title: prettifyFieldLabel(k),
            kind: isExpressionLike ? 'heatmap' : sorted.length <= 5 ? 'donut' : 'bar',
            bars: sorted.map(([label, val], idx) => ({
              label,
              value: Number(val),
              max,
              color: subgenomeColor(label, idx),
            })),
          });
        }
      }
    }
  };

  if (isPlainObject(parsed)) {
    scanObj(parsed);
    for (const key of ['summary', 'watkins', 'pav', 'stats', 'distribution', 'expression']) {
      if (isPlainObject(parsed[key])) scanObj(parsed[key] as Record<string, unknown>, key);
    }
  }

  if (table && table.rows.length >= 2) {
    const groupKey = table.columns.find(c =>
      /^(?:chr|chromosome|subgenome|genome|effect|consequence|category|source|database|type|biotype|type_of_gene|trait|species|pubYear|status)$/i.test(c),
    );
    if (groupKey) {
      const counts = new Map<string, number>();
      for (const row of table.rows) {
        const label = humanizeValue(row[groupKey]);
        const key = label === '—' ? '未知' : label;
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      if (counts.size >= 2 && counts.size <= 30) {
        const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
        const max = Math.max(...sorted.map(x => x[1]), 1);
        charts.push({
          title: `按${prettifyFieldLabel(groupKey)}分布（共 ${table.rows.length} 条）`,
          kind: sorted.length <= 6 ? 'donut' : 'bar',
          bars: sorted.map(([label, val], idx) => ({
            label,
            value: val,
            max,
            detail: `${((val / table.rows.length) * 100).toFixed(0)}%`,
            color: subgenomeColor(label, idx),
          })),
        });
      }
    }

    const labelKey = table.columns.find(c => /^(?:name|title|gene|gene_id|symbol|source|database|tissue|trait|cultivar|id|marker|snp|primaryAccession|molecule_chembl_id)$/i.test(c));
    const numKey = table.columns.find(c =>
      /^(?:count|records|total|tpm|fpkm|expression|score|_score|lod|r2|pve|neg_log10_p|log10p|identity|bitscore|hits|citedByCount|cited_by_count|n_genes|n_records)$/i.test(c),
    );
    if (labelKey && numKey) {
      const pairs = table.rows
        .map(r => ({ label: humanizeValue(r[labelKey]), value: Number(r[numKey]) }))
        .filter(p => p.label && p.label !== '—' && Number.isFinite(p.value) && p.value > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, 10);
      if (pairs.length >= 2) {
        const max = Math.max(...pairs.map(p => p.value), 1);
        charts.push({
          title: `${prettifyFieldLabel(numKey)} 排行 Top ${pairs.length}`,
          kind: 'bar',
          bars: pairs.map((p, idx) => ({
            label: p.label,
            value: p.value,
            max,
            color: CHART_COLORS[idx % CHART_COLORS.length],
          })),
        });
      }
    }
  }

  return charts.slice(0, 3);
}

function extractKpis(parsed: unknown, table: ExtractedTable | null): Array<{ label: string; value: string }> {
  const kpis: Array<{ label: string; value: string }> = [];
  const seen = new Set<string>();
  const pushKpi = (label: string, value: unknown) => {
    if (kpis.length >= 6 || seen.has(label) || value === undefined || value === null || value === '') return;
    const s = humanizeValue(value);
    if (s && s !== '—' && s.length <= 48) {
      seen.add(label);
      kpis.push({ label, value: s });
    }
  };

  if (isPlainObject(parsed)) {
    const keyMap: Array<[string, string]> = [
      ['gene_id', '基因 ID'],
      ['iwgsc_v2', 'RefSeq v2.1'],
      ['iwgsc_v1', 'RefSeq v1.1'],
      ['primaryAccession', 'UniProt 登录号'],
      ['rcsb_id', 'PDB 编号'],
      ['molecule_chembl_id', 'ChEMBL ID'],
      ['CID', 'PubChem CID'],
      ['ENTRY', 'KEGG 编号'],
      ['stId', 'Reactome ID'],
      ['symbol', '基因符号'],
      ['display_name', '名称'],
      ['pref_name', '名称'],
      ['name', '名称'],
      ['entrezgene', 'NCBI Gene'],
      ['chromosome', '染色体'],
      ['chr', '染色体'],
      ['seq_region_name', '染色体'],
      ['biotype', '类型'],
      ['type_of_gene', '基因类型'],
      ['organism', '物种'],
      ['species', '物种'],
      ['pubYear', '发表年份'],
      ['citedByCount', '被引次数'],
      ['total', '总记录数'],
      ['count', '命中数'],
      ['total_hits', '总命中'],
      ['frequency', '频率'],
      ['present', '存在数'],
      ['absent', '缺失数'],
    ];
    for (const [k, label] of keyMap) {
      if (parsed[k] !== undefined) pushKpi(label, parsed[k]);
    }
    // Unwrap single wrapper objects like { esearchresult: { count: '1', ... } }
    if (kpis.length === 0) {
      const keys = Object.keys(parsed);
      if (keys.length === 1 && isPlainObject(parsed[keys[0]])) {
        const inner = parsed[keys[0]] as Record<string, unknown>;
        for (const [k, label] of keyMap) {
          if (inner[k] !== undefined) pushKpi(label, inner[k]);
        }
      }
    }
  }
  if (table && !seen.has('总记录数') && !seen.has('命中数') && !seen.has('总命中')) {
    pushKpi('记录条数', table.rows.length);
  }
  return kpis.slice(0, 6);
}

function extractGeneHighlights(parsed: unknown): {
  ids: string[];
  annotations: string[];
  description?: string;
  links: Array<{ label: string; url: string }>;
} {
  const ids = new Set<string>();
  const annotations = new Set<string>();
  const links: Array<{ label: string; url: string }> = [];
  const seenUrls = new Set<string>();
  let description: string | undefined;

  const walk = (node: unknown, depth: number) => {
    if (depth > 4 || node === null || node === undefined) return;
    if (typeof node === 'string') {
      const traesMatches = node.match(/TraesCS[1-7][ABD]\d{2}G\d{6}(?:\.\d+)?/g);
      if (traesMatches) traesMatches.forEach(m => ids.add(m));
      const ensMatches = node.match(/\bENS[A-Z]*[GTPE]\d{6,}\b/g);
      if (ensMatches) ensMatches.forEach(m => ids.add(m));
      const urlMatches = node.match(/https?:\/\/[^\s"'<>)]+/g);
      if (urlMatches) {
        for (const u of urlMatches) {
          if (!seenUrls.has(u) && links.length < 8) {
            seenUrls.add(u);
            try {
              const host = new URL(u).hostname.replace(/^www\./, '');
              links.push({ label: host, url: u });
            } catch { /* ignore */ }
          }
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      node.slice(0, 30).forEach(item => walk(item, depth + 1));
      return;
    }
    if (isPlainObject(node)) {
      for (const dk of ['description', 'summary', 'DEFINITION', 'function']) {
        const dv = node[dk];
        if (!description && typeof dv === 'string' && dv.length > 6 && dv.length < 480) {
          description = dv.replace(/<[^>]+>/g, '');
        }
      }
      for (const [k, v] of Object.entries(node)) {
        if (/^(?:go|go_terms|interpro|pfam|domains|keywords|traits|categories|alias|aliases|synonyms)$/i.test(k) && Array.isArray(v)) {
          for (const item of v.slice(0, 14)) {
            const label = humanizeValue(item);
            if (label && label !== '—' && label.length <= 48) annotations.add(label);
          }
        } else if (/^(?:url|link|doi_url|homepage|source_url)$/i.test(k) && typeof v === 'string' && /^https?:\/\//.test(v)) {
          if (!seenUrls.has(v) && links.length < 8) {
            seenUrls.add(v);
            links.push({ label: String(node.source || node.title || node.name || k).slice(0, 28), url: v });
          }
        } else if ((k === 'doi' || k === 'DOI') && typeof v === 'string' && v.trim()) {
          const doiUrl = v.startsWith('http') ? v : `https://doi.org/${v.replace(/^doi:\s*/i, '')}`;
          if (!seenUrls.has(doiUrl) && links.length < 8) {
            seenUrls.add(doiUrl);
            links.push({ label: `DOI: ${v.slice(0, 24)}`, url: doiUrl });
          }
        } else {
          walk(v, depth + 1);
        }
      }
    }
  };

  walk(parsed, 0);
  return {
    ids: [...ids].slice(0, 12),
    annotations: [...annotations].slice(0, 16),
    description,
    links,
  };
}

/** SVG Donut Ring Chart */
function DonutChart({ chart }: { chart: ChartSpec }) {
  const total = chart.bars.reduce((acc, b) => acc + Math.max(0, b.value), 0) || 1;
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div className="flex flex-wrap items-center gap-4">
      <svg viewBox="0 0 92 92" className="h-24 w-24 shrink-0" role="img" aria-label={chart.title}>
        <circle cx="46" cy="46" r={radius} fill="none" stroke="rgb(var(--line-rgb) / 0.22)" strokeWidth="11" />
        {chart.bars.map((bar, idx) => {
          const fraction = Math.max(0, bar.value) / total;
          const dash = Math.max(fraction * circumference - 1.2, 0.5);
          const segOffset = offset;
          offset += fraction * circumference;
          return (
            <circle
              key={`${bar.label}-${idx}`}
              cx="46"
              cy="46"
              r={radius}
              fill="none"
              stroke={bar.color}
              strokeWidth="11"
              strokeDasharray={`${dash} ${circumference}`}
              strokeDashoffset={-segOffset}
              transform="rotate(-90 46 46)"
            />
          );
        })}
        <text x="46" y="44" textAnchor="middle" className="fill-[var(--color-scholar-50)] text-[13px] font-bold font-mono">
          {Number.isInteger(total) ? total : total.toFixed(1)}
        </text>
        <text x="46" y="56" textAnchor="middle" className="fill-[var(--color-scholar-400)] text-[8px]">
          总计
        </text>
      </svg>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {chart.bars.map((bar, idx) => {
          const pct = ((bar.value / total) * 100).toFixed(1);
          return (
            <div key={`${bar.label}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 text-scholar-200">
                <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: bar.color }} />
                <span className="truncate" title={bar.label}>{bar.label}</span>
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-scholar-100">
                {Number.isInteger(bar.value) ? bar.value : bar.value.toFixed(2)}
                <span className="ml-1 text-scholar-400">({bar.detail || `${pct}%`})</span>
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Quantitative Heatmap Strip for tissue/condition numeric maps */
function HeatmapChart({ chart }: { chart: ChartSpec }) {
  const maxVal = Math.max(...chart.bars.map(b => b.value), 1e-9);
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-4">
      {chart.bars.map((bar, idx) => {
        const intensity = Math.max(0.12, Math.min(1, bar.value / maxVal));
        return (
          <div
            key={`${bar.label}-${idx}`}
            className="flex flex-col justify-between rounded-lg border border-scholar-700/60 px-2.5 py-2"
            style={{ background: `rgb(var(--accent-rgb) / ${(intensity * 0.28).toFixed(2)})` }}
          >
            <span className="truncate text-[11px] text-scholar-200" title={bar.label}>{bar.label}</span>
            <div className="mt-1 flex items-baseline justify-between gap-1">
              <span className="font-mono text-xs font-semibold tabular-nums text-scholar-50">
                {Number.isInteger(bar.value) ? bar.value : bar.value.toFixed(2)}
              </span>
              <span className="font-mono text-[10px] text-scholar-400">{Math.round(intensity * 100)}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** SVG Genomic Locus & Exon Coordinate Track */
function GenomicTrackCard({ locus }: { locus: GenomicLocusInfo }) {
  const span = Math.max(1, locus.end - locus.start);
  const spanLabel = span >= 1_000_000
    ? `${(span / 1_000_000).toFixed(2)} Mb`
    : span >= 1000
      ? `${(span / 1000).toFixed(2)} kb`
      : `${span} bp`;
  const chrLabel = locus.chromosome.startsWith('chr') ? locus.chromosome : `chr${locus.chromosome}`;

  return (
    <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/75 p-3" data-testid="viz-genomic-track">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-scholar-50">
          <Dna className="h-3.5 w-3.5 text-accent" />
          <span>基因组定位图谱</span>
          <span className={`rounded-full border px-2 py-0.5 font-mono text-[11px] ${subgenomeBadgeClass(chrLabel)}`}>
            {chrLabel}
          </span>
          {locus.strand && (
            <span className="rounded border border-scholar-700 bg-scholar-800/80 px-1.5 py-0.5 font-mono text-[10px] text-scholar-200">
              {locus.strand === '+' ? "正链 (+ / 5'→3')" : "负链 (- / 3'←5')"}
            </span>
          )}
          {locus.biotype && (
            <span className="rounded-full border bio-pill-violet px-2 py-0.5 text-[10px]">{locus.biotype}</span>
          )}
        </div>
        <span className="font-mono text-[11px] text-scholar-300">
          {locus.start.toLocaleString()} – {locus.end.toLocaleString()} ({spanLabel})
          {locus.assembly ? ` · ${locus.assembly}` : ''}
        </span>
      </div>

      <svg viewBox="0 0 600 44" className="h-11 w-full" role="img" aria-label="基因组定位轨迹">
        {/* Backbone chromosome rail */}
        <line x1="16" y1="22" x2="584" y2="22" stroke="rgb(var(--line-rgb) / 0.45)" strokeWidth="2.5" strokeLinecap="round" />
        {/* End ticks */}
        <line x1="16" y1="15" x2="16" y2="29" stroke="var(--color-accent)" strokeWidth="2" />
        <line x1="584" y1="15" x2="584" y2="29" stroke="var(--color-accent)" strokeWidth="2" />
        {/* Gene body or Exon blocks */}
        {locus.exons && locus.exons.length > 0 ? (
          locus.exons.map((ex, idx) => {
            const x1 = 16 + ((Math.max(locus.start, ex.start) - locus.start) / span) * 568;
            const x2 = 16 + ((Math.min(locus.end, ex.end) - locus.start) / span) * 568;
            const width = Math.max(4, x2 - x1);
            return (
              <rect
                key={idx}
                x={x1}
                y={13}
                width={width}
                height={18}
                rx={3}
                fill="var(--color-accent)"
                fillOpacity="0.88"
              >
                <title>{`${ex.label || `Exon ${idx + 1}`}: ${ex.start.toLocaleString()}-${ex.end.toLocaleString()}`}</title>
              </rect>
            );
          })
        ) : (
          <rect x="64" y="14" width="472" height="16" rx="4" fill="var(--color-accent)" fillOpacity="0.22" stroke="var(--color-accent)" strokeWidth="1.5" />
        )}
        <text x="16" y="41" className="fill-[var(--color-scholar-400)] font-mono text-[9px]">{locus.start.toLocaleString()}</text>
        <text x="300" y="41" textAnchor="middle" className="fill-[var(--color-scholar-300)] font-mono text-[9px]">
          {locus.geneName ? `${locus.geneName} · ` : ''}{spanLabel}{locus.exons ? ` · ${locus.exons.length} 外显子` : ''}
        </text>
        <text x="584" y="41" textAnchor="end" className="fill-[var(--color-scholar-400)] font-mono text-[9px]">{locus.end.toLocaleString()}</text>
      </svg>
    </div>
  );
}

/** Protein & 3D Structure Card (UniProt / AlphaFold pLDDT / RCSB PDB) */
function ProteinStructureCard({
  protein,
  onOpenLink,
}: {
  protein: ProteinStructureInfo;
  onOpenLink: (url: string, title?: string) => void;
}) {
  const [useDirectImg, setUseDirectImg] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const plddtColor = protein.plddt !== undefined
    ? protein.plddt >= 90 ? '#0053d6' : protein.plddt >= 70 ? '#0284c7' : protein.plddt >= 50 ? '#d97706' : '#ea580c'
    : '#7c3aed';
  const plddtLabel = protein.plddt !== undefined
    ? protein.plddt >= 90 ? '极高置信度' : protein.plddt >= 70 ? '高置信度' : protein.plddt >= 50 ? '低置信度' : '极低/无序区'
    : '';
  const imgSrc = protein.previewImageUrl
    ? (useDirectImg ? protein.previewImageUrl : proxyBioImageUrl(protein.previewImageUrl))
    : '';

  return (
    <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/75 p-3" data-testid="viz-protein-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Microscope className="h-3.5 w-3.5 text-accent" />
            <span className="text-xs font-semibold text-scholar-50">蛋白与结构视图</span>
            {protein.accession && (
              <span className="rounded-full border bio-pill-sky px-2 py-0.5 font-mono text-[11px]">{protein.accession}</span>
            )}
            {protein.pdbId && (
              <span className="rounded-full border bio-pill-violet px-2 py-0.5 font-mono text-[11px]">PDB: {protein.pdbId}</span>
            )}
            {protein.reviewed && (
              <span className="rounded-full border bio-pill-emerald px-2 py-0.5 text-[10px]">Swiss-Prot 已审校</span>
            )}
          </div>
          {protein.name && <p className="text-xs font-medium text-scholar-100">{protein.name}</p>}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-scholar-300">
            {protein.organism && <span className="italic">{protein.organism}</span>}
            {protein.length && <span className="font-mono">长度 {protein.length.toLocaleString()} aa</span>}
            {protein.molWeight && <span className="font-mono">{(protein.molWeight / 1000).toFixed(1)} kDa</span>}
            {protein.resolution && <span className="font-mono">分辨率 {protein.resolution.toFixed(2)} Å</span>}
            {protein.method && <span>{protein.method}</span>}
          </div>

          {/* Interactive 3D viewer links */}
          <div className="flex flex-wrap gap-1.5 pt-1">
            {protein.pdbId && (
              <button
                type="button"
                onClick={() => onOpenLink(`https://www.rcsb.org/3d-view/${protein.pdbId}`, `RCSB 3D · ${protein.pdbId}`)}
                className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20"
              >
                <Globe className="h-3 w-3" /> 打开 3D 交互结构 (Mol*)
              </button>
            )}
            {protein.accession && (
              <button
                type="button"
                onClick={() => onOpenLink(`https://alphafold.ebi.ac.uk/entry/${protein.accession}`, `AlphaFold · ${protein.accession}`)}
                className="inline-flex items-center gap-1 rounded-md border border-scholar-700 bg-scholar-800/70 px-2 py-0.5 text-[11px] text-scholar-200 hover:border-accent/40 hover:text-accent"
              >
                <ExternalLink className="h-3 w-3" /> AlphaFold 3D 预测
              </button>
            )}
          </div>
        </div>

        {/* pLDDT Gauge */}
        {protein.plddt !== undefined && (
          <div className="flex flex-col items-center rounded-lg border border-scholar-700/60 bg-scholar-950/60 px-3 py-2">
            <svg viewBox="0 0 80 48" className="h-12 w-20" aria-label={`pLDDT ${protein.plddt}`}>
              <path d="M 10 42 A 30 30 0 0 1 70 42" fill="none" stroke="rgb(var(--line-rgb) / 0.25)" strokeWidth="7" strokeLinecap="round" />
              <path
                d="M 10 42 A 30 30 0 0 1 70 42"
                fill="none"
                stroke={plddtColor}
                strokeWidth="7"
                strokeLinecap="round"
                strokeDasharray={`${(protein.plddt / 100) * 94.2} 94.2`}
              />
              <text x="40" y="38" textAnchor="middle" className="fill-[var(--color-scholar-50)] font-mono text-[13px] font-bold">
                {protein.plddt.toFixed(1)}
              </text>
            </svg>
            <span className="text-[10px] text-scholar-400">pLDDT · {plddtLabel}</span>
          </div>
        )}

        {/* RCSB Structure Thumbnail */}
        {imgSrc && !imgFailed && (
          <img
            src={imgSrc}
            alt={protein.pdbId || '3D structure'}
            loading="lazy"
            onError={() => {
              if (!useDirectImg) setUseDirectImg(true);
              else setImgFailed(true);
            }}
            className="h-24 w-24 shrink-0 rounded-lg border border-scholar-700/70 bg-white object-contain p-1"
          />
        )}
      </div>

      {/* Protein Domain Architecture SVG Track */}
      {protein.length && protein.features && protein.features.length > 0 && (
        <div className="mt-2.5 border-t border-scholar-700/50 pt-2">
          <div className="mb-1 text-[11px] font-medium text-scholar-300">蛋白结构域与功能位点分布 (1 – {protein.length} aa)</div>
          <svg viewBox="0 0 600 36" className="h-9 w-full">
            <rect x="10" y="15" width="580" height="6" rx="3" fill="rgb(var(--line-rgb) / 0.3)" />
            {protein.features.map((f, idx) => {
              const x = 10 + (f.start / protein.length!) * 580;
              const w = Math.max(6, ((f.end - f.start) / protein.length!) * 580);
              return (
                <rect
                  key={idx}
                  x={x}
                  y={9}
                  width={w}
                  height={18}
                  rx={4}
                  fill={CHART_COLORS[idx % CHART_COLORS.length]}
                  fillOpacity="0.86"
                >
                  <title>{`${f.type}: ${f.label} (${f.start}–${f.end} aa)`}</title>
                </rect>
              );
            })}
          </svg>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {protein.features.slice(0, 6).map((f, idx) => (
              <span key={idx} className="inline-flex items-center gap-1 rounded bg-scholar-800/75 px-1.5 py-0.5 text-[10px] text-scholar-200">
                <span className="h-2 w-2 rounded-full" style={{ background: CHART_COLORS[idx % CHART_COLORS.length] }} />
                {f.label} ({f.start}–{f.end})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Compound / Drug Visual Card with Formula, 2D Image & Lipinski Rule-of-5 */
function CompoundCard({
  compound,
  onOpenLink,
}: {
  compound: CompoundInfo;
  onOpenLink: (url: string, title?: string) => void;
}) {
  const [useDirectImg, setUseDirectImg] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [copiedSmiles, setCopiedSmiles] = useState(false);
  const imgSrc = compound.previewImageUrl
    ? (useDirectImg ? compound.previewImageUrl : proxyBioImageUrl(compound.previewImageUrl))
    : '';

  const lipinskiChecks = [
    compound.molWeight !== undefined ? { label: `MW ${compound.molWeight.toFixed(1)}`, ok: compound.molWeight <= 500, rule: '≤500' } : null,
    compound.logP !== undefined ? { label: `LogP ${compound.logP.toFixed(2)}`, ok: compound.logP <= 5, rule: '≤5' } : null,
    compound.hbd !== undefined ? { label: `HBD ${compound.hbd}`, ok: compound.hbd <= 5, rule: '≤5' } : null,
    compound.hba !== undefined ? { label: `HBA ${compound.hba}`, ok: compound.hba <= 10, rule: '≤10' } : null,
  ].filter(Boolean) as Array<{ label: string; ok: boolean; rule: string }>;

  return (
    <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/75 p-3" data-testid="viz-compound-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <FlaskConical className="h-3.5 w-3.5 text-accent" />
            <span className="text-xs font-semibold text-scholar-50">{compound.name || '化合物分子卡片'}</span>
            {compound.formula && (
              <span className="rounded-full border bio-pill-amber px-2 py-0.5 font-mono text-[11px] font-semibold">
                {formatChemicalFormula(compound.formula)}
              </span>
            )}
            {compound.cid && <span className="rounded border bio-pill-sky px-1.5 py-0.5 font-mono text-[10px]">CID {compound.cid}</span>}
            {compound.chemblId && <span className="rounded border bio-pill-violet px-1.5 py-0.5 font-mono text-[10px]">{compound.chemblId}</span>}
            {compound.maxPhase !== undefined && (
              <span className="rounded-full border bio-pill-emerald px-2 py-0.5 text-[10px]">临床阶段 Phase {compound.maxPhase}</span>
            )}
          </div>

          {lipinskiChecks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-scholar-400">成药性 (Lipinski):</span>
              {lipinskiChecks.map(c => (
                <span
                  key={c.label}
                  title={`Lipinski 规则要求 ${c.rule}`}
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] ${c.ok ? 'bio-pill-emerald' : 'bio-pill-rose'}`}
                >
                  <CheckCircle2 className="h-2.5 w-2.5" /> {c.label}
                </span>
              ))}
              {compound.tpsa !== undefined && (
                <span className="rounded-full border border-scholar-700 bg-scholar-800/80 px-2 py-0.5 font-mono text-[10px] text-scholar-200">
                  TPSA {compound.tpsa.toFixed(1)} Å²
                </span>
              )}
            </div>
          )}

          {compound.smiles && (
            <div className="flex items-center gap-2 rounded-lg trace-code-surface px-2.5 py-1.5 text-[11px]">
              <span className="shrink-0 text-[10px] text-scholar-400">SMILES</span>
              <code className="min-w-0 flex-1 truncate">{compound.smiles}</code>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(compound.smiles!).catch(() => {});
                  setCopiedSmiles(true);
                  setTimeout(() => setCopiedSmiles(false), 1400);
                }}
                className="trace-code-copy shrink-0"
              >
                {copiedSmiles ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              </button>
            </div>
          )}
          {(compound.cid || compound.chemblId) && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {compound.cid && (
                <button
                  type="button"
                  onClick={() => onOpenLink(`https://pubchem.ncbi.nlm.nih.gov/compound/${encodeURIComponent(compound.cid!)}#section=3D-Conformer`, `PubChem 3D · CID ${compound.cid}`)}
                  className="inline-flex items-center gap-1 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent hover:bg-accent/20"
                >
                  <Globe className="h-3 w-3" /> 打开 PubChem 3D 构象
                </button>
              )}
              {compound.chemblId && (
                <button
                  type="button"
                  onClick={() => onOpenLink(`https://www.ebi.ac.uk/chembl/compound_report_card/${encodeURIComponent(compound.chemblId!)}/`, `ChEMBL · ${compound.chemblId}`)}
                  className="inline-flex items-center gap-1 rounded-md border border-scholar-700 bg-scholar-800/70 px-2 py-0.5 text-[11px] text-scholar-200 hover:border-accent/40 hover:text-accent"
                >
                  <ExternalLink className="h-3 w-3" /> ChEMBL 活性与靶点卡片
                </button>
              )}
            </div>
          )}
        </div>

        {imgSrc && !imgFailed && (
          <img
            src={imgSrc}
            alt={compound.name || '2D molecule'}
            loading="lazy"
            onError={() => {
              if (!useDirectImg) setUseDirectImg(true);
              else setImgFailed(true);
            }}
            className="h-24 w-24 shrink-0 rounded-lg border border-scholar-700/70 bg-white object-contain p-1.5"
          />
        )}
      </div>
    </div>
  );
}

/** Literature / Citation Visual Card */
function LiteratureCard({
  lit,
  onOpenLink,
}: {
  lit: LiteratureInfo;
  onOpenLink: (url: string, title?: string) => void;
}) {
  return (
    <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/75 p-3 space-y-2" data-testid="viz-literature-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <BookOpen className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <h4 className="text-xs font-semibold leading-5 text-scholar-50">{lit.title}</h4>
        </div>
        {lit.citedBy !== undefined && (
          <span className="shrink-0 rounded-full border bio-pill-amber px-2.5 py-0.5 font-mono text-[11px] font-semibold">
            被引 {lit.citedBy.toLocaleString()}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        {lit.journal && <span className="rounded-full border bio-pill-indigo px-2 py-0.5">{lit.journal}</span>}
        {lit.year && <span className="rounded-full border border-scholar-700 bg-scholar-800/80 px-2 py-0.5 font-mono text-scholar-200">{lit.year}</span>}
        {lit.isOpenAccess && <span className="rounded-full border bio-pill-emerald px-2 py-0.5">Open Access</span>}
        {lit.pmid && (
          <button
            type="button"
            onClick={() => onOpenLink(`https://europepmc.org/article/MED/${lit.pmid}`, `PMID ${lit.pmid}`)}
            className="rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-accent hover:bg-accent/20"
          >
            PMID: {lit.pmid}
          </button>
        )}
        {lit.doi && (
          <button
            type="button"
            onClick={() => onOpenLink(lit.doi!.startsWith('http') ? lit.doi! : `https://doi.org/${lit.doi}`, lit.title)}
            className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 font-mono text-accent hover:bg-accent/20"
          >
            <ExternalLink className="h-3 w-3" /> DOI
          </button>
        )}
      </div>
      {lit.authors && lit.authors.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {lit.authors.map(a => (
            <span key={a} className="rounded bg-scholar-800/75 px-1.5 py-0.5 text-[10px] text-scholar-300">{a}</span>
          ))}
        </div>
      )}
      {lit.abstract && (
        <p className="line-clamp-4 text-xs leading-5 text-scholar-300">{lit.abstract}</p>
      )}
    </div>
  );
}

/** Universal Structured Property & Nested Section Explorer (Replaces ugly raw JSON dumps!) */
function StructuredObjectViewer({
  obj,
  onOpenLink,
  depth = 0,
}: {
  obj: Record<string, unknown>;
  onOpenLink: (url: string, title?: string) => void;
  depth?: number;
}) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({});
  const entries = Object.entries(obj).filter(([, v]) => v !== null && v !== undefined && v !== '');
  if (entries.length === 0) return null;

  const scalars: Array<[string, string | number | boolean]> = [];
  const primitiveArrays: Array<[string, Array<string | number | boolean>]> = [];
  const complexEntries: Array<[string, unknown]> = [];

  for (const [k, v] of entries) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      scalars.push([k, v]);
    } else if (Array.isArray(v)) {
      if (v.length === 0) continue;
      if (v.every(x => typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean')) {
        primitiveArrays.push([k, v as Array<string | number | boolean>]);
      } else {
        complexEntries.push([k, v]);
      }
    } else if (isPlainObject(v)) {
      if (Object.keys(v).length > 0) complexEntries.push([k, v]);
    }
  }

  return (
    <div className="flex flex-col gap-2.5" data-testid={depth === 0 ? 'viz-structured-properties' : undefined}>
      {/* Clean 2-column Key-Value Fact Grid */}
      {scalars.length > 0 && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {scalars.slice(0, 24).map(([k, v]) => {
            const strVal = String(v);
            const isUrl = /^https?:\/\//.test(strVal);
            const isBool = typeof v === 'boolean';
            const isLong = strVal.length > 72;
            return (
              <div
                key={k}
                className={`flex flex-col gap-0.5 rounded-lg border border-scholar-700/55 bg-scholar-900/65 px-2.5 py-1.5 ${isLong ? 'sm:col-span-2' : ''}`}
              >
                <span className="text-[10px] font-medium text-scholar-400" title={k}>
                  {prettifyFieldLabel(k)}
                </span>
                {isUrl ? (
                  <button
                    type="button"
                    onClick={() => onOpenLink(strVal, prettifyFieldLabel(k))}
                    className="inline-flex items-center gap-1 text-left font-mono text-xs text-accent hover:underline break-all"
                  >
                    <ExternalLink className="h-3 w-3 shrink-0" />
                    <span className="truncate">{strVal}</span>
                  </button>
                ) : isBool ? (
                  <span className={`w-fit rounded-full border px-2 py-0.5 text-[11px] font-medium ${v ? 'bio-pill-emerald' : 'bio-pill-amber'}`}>
                    {v ? '是 (true)' : '否 (false)'}
                  </span>
                ) : (
                  <span className="break-words text-xs text-scholar-100 leading-5">
                    {typeof v === 'number' ? <span className="font-mono font-medium">{humanizeValue(v)}</span> : strVal}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tag chips for primitive arrays */}
      {primitiveArrays.length > 0 && (
        <div className="flex flex-col gap-2">
          {primitiveArrays.slice(0, 8).map(([k, arr]) => (
            <div key={k} className="rounded-lg border border-scholar-700/55 bg-scholar-900/55 px-2.5 py-2">
              <div className="mb-1 text-[10px] font-medium text-scholar-400">
                {prettifyFieldLabel(k)} <span className="font-mono">({arr.length})</span>
              </div>
              <div className="flex flex-wrap gap-1">
                {arr.slice(0, 24).map((item, i) => (
                  <span key={i} className="rounded-full border border-scholar-700/80 bg-scholar-800/80 px-2 py-0.5 font-mono text-[11px] text-scholar-100">
                    {String(item)}
                  </span>
                ))}
                {arr.length > 24 && (
                  <span className="px-1.5 py-0.5 text-[10px] text-scholar-400">+{arr.length - 24} 项</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Nested objects & arrays rendered as clean collapsible sections */}
      {complexEntries.length > 0 && depth < 2 && (
        <div className="flex flex-col gap-1.5">
          {complexEntries.slice(0, 10).map(([k, v]) => {
            const isArr = Array.isArray(v);
            const countLabel = isArr ? `${v.length} 条` : `${Object.keys(v as Record<string, unknown>).length} 项`;
            const autoOpen = depth === 0 && complexEntries.length <= 2 && (!isArr || v.length <= 6);
            const isOpen = openSections[k] ?? autoOpen;
            const summaryPreview = isArr
              ? (v as unknown[]).slice(0, 2).map(x => humanizeValue(x)).join(' · ')
              : humanizeValue(v);

            return (
              <div key={k} className="rounded-lg border border-scholar-700/60 bg-scholar-900/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenSections(prev => ({ ...prev, [k]: !isOpen }))}
                  className="flex w-full items-center gap-2 px-2.5 py-2 text-left text-xs hover:bg-scholar-800/50"
                >
                  {isOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-accent" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-scholar-400" />}
                  <Layers className="h-3.5 w-3.5 shrink-0 text-accent/80" />
                  <span className="font-medium text-scholar-100">{prettifyFieldLabel(k)}</span>
                  <span className="font-mono text-[10px] text-scholar-400">{k}</span>
                  <span className="rounded-full bg-scholar-800 px-1.5 py-0.5 font-mono text-[10px] text-scholar-300">{countLabel}</span>
                  {!isOpen && summaryPreview && (
                    <span className="ml-auto truncate max-w-[42%] text-[11px] text-scholar-400">{summaryPreview}</span>
                  )}
                </button>
                {isOpen && (
                  <div className="border-t border-scholar-700/50 p-2.5">
                    {isArr ? (
                      <div className="flex flex-col gap-1.5">
                        {(v as unknown[]).slice(0, 12).map((item, idx) =>
                          isPlainObject(item) ? (
                            <div key={idx} className="rounded-md border border-scholar-700/45 bg-scholar-950/50 p-2">
                              <StructuredObjectViewer obj={item} onOpenLink={onOpenLink} depth={depth + 1} />
                            </div>
                          ) : (
                            <div key={idx} className="text-xs text-scholar-200">{humanizeValue(item)}</div>
                          ),
                        )}
                        {(v as unknown[]).length > 12 && (
                          <p className="text-[11px] text-scholar-400">… 其余 {(v as unknown[]).length - 12} 条可在“表格”或“JSON”页查看</p>
                        )}
                      </div>
                    ) : (
                      <StructuredObjectViewer obj={v as Record<string, unknown>} onOpenLink={onOpenLink} depth={depth + 1} />
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function DataResultVisualizer({
  title,
  subtitle,
  data,
  text,
  durationMs,
  statusCode,
  sourceUrl,
  onAskAi,
  onOpenWebPanel,
  compact = false,
}: DataResultVisualizerProps) {
  const parsed = useMemo(() => tryParseStructured(data, text), [data, text]);
  const table = useMemo(() => extractPrimaryTable(parsed), [parsed]);
  const charts = useMemo(() => extractCharts(parsed, table), [parsed, table]);
  const kpis = useMemo(() => extractKpis(parsed, table), [parsed, table]);
  const geneHighlights = useMemo(() => extractGeneHighlights(parsed), [parsed]);
  const fasta = useMemo(() => detectFasta(parsed, text), [parsed, text]);
  const genomicLocus = useMemo(() => extractGenomicLocus(parsed), [parsed]);
  const proteinStructure = useMemo(() => extractProteinStructure(parsed), [parsed]);
  const compound = useMemo(() => extractCompound(parsed), [parsed]);
  const literature = useMemo(() => extractLiterature(parsed), [parsed]);
  const externalVisuals = useMemo(() => extractExternalVisualAssets(parsed, sourceUrl), [parsed, sourceUrl]);

  const structuredRoot = useMemo(() => (isPlainObject(parsed) ? parsed : null), [parsed]);
  const hasVisual = Boolean(
    kpis.length > 0 ||
    charts.length > 0 ||
    geneHighlights.ids.length > 0 ||
    geneHighlights.annotations.length > 0 ||
    fasta ||
    table ||
    genomicLocus ||
    proteinStructure ||
    compound ||
    literature ||
    externalVisuals.length > 0 ||
    structuredRoot,
  );

  const [view, setView] = useState<ViewTab>(hasVisual ? 'visual' : 'raw');
  const [tableFilter, setTableFilter] = useState('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortAsc, setSortAsc] = useState(true);
  const [copied, setCopied] = useState(false);

  // Reset to visual mode automatically whenever a new query result arrives
  useEffect(() => {
    setView(hasVisual ? 'visual' : 'raw');
    setTableFilter('');
    setSortCol('');
  }, [data, text, hasVisual]);

  const rawString = useMemo(() => {
    if (data !== undefined && data !== null && typeof data === 'object') {
      return JSON.stringify(data, null, 2);
    }
    if (parsed !== null && typeof parsed === 'object') {
      return JSON.stringify(parsed, null, 2);
    }
    return text || (parsed !== null ? String(parsed) : '');
  }, [data, parsed, text]);

  const filteredSortedRows = useMemo(() => {
    if (!table) return [];
    const q = tableFilter.trim().toLowerCase();
    const rows = q
      ? table.rows.filter(r => table.columns.some(col => humanizeValue(r[col]).toLowerCase().includes(q)))
      : [...table.rows];
    if (sortCol) {
      rows.sort((a, b) => {
        const av = a[sortCol];
        const bv = b[sortCol];
        const an = Number(av);
        const bn = Number(bv);
        if (Number.isFinite(an) && Number.isFinite(bn)) {
          return sortAsc ? an - bn : bn - an;
        }
        return sortAsc
          ? humanizeValue(av).localeCompare(humanizeValue(bv))
          : humanizeValue(bv).localeCompare(humanizeValue(av));
      });
    }
    return rows.slice(0, 120);
  }, [table, tableFilter, sortCol, sortAsc]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(fasta ? `>${fasta.header}\n${fasta.seq}` : rawString).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const handleExportCsv = () => {
    if (!table) return;
    const esc = (v: unknown) => {
      const s = humanizeValue(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headerLine = table.columns.map(esc).join(',');
    const bodyLines = table.rows.map(r => table.columns.map(c => esc(r[c])).join(','));
    const csv = `\uFEFF${[headerLine, ...bodyLines].join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(title || 'bio-result').replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const openLink = (url: string, linkTitle?: string) => {
    if (onOpenWebPanel) onOpenWebPanel(url, linkTitle);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  const toggleSort = (col: string) => {
    if (sortCol === col) setSortAsc(prev => !prev);
    else {
      setSortCol(col);
      setSortAsc(true);
    }
  };

  const effectiveView: ViewTab = view === 'table' && !table ? 'visual' : view;
  const hasDomainCard = Boolean(genomicLocus || proteinStructure || compound || literature);

  return (
    <div
      className={`flex flex-col gap-3 rounded-xl border border-scholar-700/80 bg-scholar-950/90 ${compact ? 'p-2.5' : 'p-3.5'}`}
      data-testid="data-result-visualizer"
    >
      {/* Header bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-scholar-700/60 pb-2">
        <div className="min-w-0">
          {title && <div className="truncate text-xs font-semibold text-scholar-50">{title}</div>}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-scholar-400">
            {subtitle && <span className="truncate">{subtitle}</span>}
            {statusCode !== undefined && (
              <span className="rounded border bio-pill-emerald px-1.5 py-0.5 font-mono text-[10px] font-medium">
                HTTP {statusCode}
              </span>
            )}
            {durationMs !== undefined && <span className="font-mono text-[10px]">{durationMs}ms</span>}
            {sourceUrl && (
              <button
                type="button"
                onClick={() => openLink(sourceUrl, title)}
                className="inline-flex items-center gap-1 text-[10px] text-accent hover:underline"
              >
                <Globe className="h-3 w-3" /> 打开源页
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex rounded-lg border border-scholar-700 bg-scholar-900 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setView('visual')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                effectiveView === 'visual' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
              }`}
            >
              <BarChart3 className="h-3 w-3" /> 可视化
            </button>
            {table && (
              <button
                type="button"
                onClick={() => setView('table')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                  effectiveView === 'table' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                }`}
              >
                <Table2 className="h-3 w-3" /> 表格 ({table.rows.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => setView('raw')}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                effectiveView === 'raw' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
              }`}
            >
              <Code2 className="h-3 w-3" /> JSON
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="btn-ghost !px-2 !py-1 text-[11px]"
            title="复制结果"
          >
            {copied ? <Check className="h-3 w-3 text-[var(--color-ok)]" /> : <Copy className="h-3 w-3" />}
            {copied ? '已复制' : '复制'}
          </button>

          {onAskAi && (
            <button
              type="button"
              onClick={() =>
                onAskAi(
                  `请结合以下数据库/MCP 返回结果（${title || '查询结果'}），为我做结构化生物学解读、提取核心结论并给出后续实验或分析建议：\n\n\`\`\`json\n${rawString.slice(0, 4200)}\n\`\`\``,
                )
              }
              className="btn-primary !px-2.5 !py-1 text-[11px]"
            >
              <MessageSquare className="h-3 w-3" /> AI 深度解读
            </button>
          )}
        </div>
      </div>

      {/* VISUAL VIEW */}
      {effectiveView === 'visual' && (
        <div className="flex flex-col gap-3">
          {/* KPI summary strip */}
          {kpis.length > 0 && (
            <div className={`grid grid-cols-2 gap-2 ${compact ? 'sm:grid-cols-3' : 'sm:grid-cols-3 lg:grid-cols-6'}`}>
              {kpis.map((kpi, idx) => (
                <div
                  key={`${kpi.label}-${idx}`}
                  className="rounded-lg border border-scholar-700/70 bg-scholar-900/75 px-2.5 py-2"
                >
                  <div className="text-[10px] text-scholar-400">{kpi.label}</div>
                  <div className="mt-0.5 truncate font-mono text-xs font-semibold text-scholar-50" title={kpi.value}>
                    {kpi.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Domain-specific visual cards */}
          {genomicLocus && <GenomicTrackCard locus={genomicLocus} />}
          {proteinStructure && <ProteinStructureCard protein={proteinStructure} onOpenLink={openLink} />}
          {compound && <CompoundCard compound={compound} onOpenLink={openLink} />}
          {literature && <LiteratureCard lit={literature} onOpenLink={openLink} />}
          {externalVisuals.length > 0 && (
            <BioVisualGallery
              query={title || 'bio-result'}
              visualGallery={externalVisuals}
              onOpenWebPanel={onOpenWebPanel}
              onAskAi={onAskAi}
            />
          )}

          {/* Gene & Subgenome summary card */}
          {(geneHighlights.ids.length > 0 || (geneHighlights.description && !literature) || geneHighlights.annotations.length > 0) && (
            <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/60 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-scholar-100">
                <Dna className="h-3.5 w-3.5 text-accent" />
                生物实体与功能注释
              </div>
              {geneHighlights.description && !literature && (
                <p className="mb-2 text-xs leading-5 text-scholar-200">{geneHighlights.description}</p>
              )}
              {geneHighlights.ids.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {geneHighlights.ids.map(id => (
                    <span
                      key={id}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono text-[11px] font-medium ${subgenomeBadgeClass(id)}`}
                    >
                      {id}
                    </span>
                  ))}
                </div>
              )}
              {geneHighlights.annotations.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {geneHighlights.annotations.map(tag => (
                    <span
                      key={tag}
                      className="rounded-full border border-scholar-700 bg-scholar-800/80 px-2 py-0.5 text-[10px] text-scholar-200"
                    >
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Interactive SVG Charts (Donut / Heatmap / Gradient Horizontal Bar) */}
          {charts.length > 0 && (
            <div className={`grid gap-3 ${charts.length > 1 && !compact ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
              {charts.map((chart, cIdx) => (
                <div key={cIdx} className="rounded-xl border border-scholar-700/70 bg-scholar-900/65 p-3">
                  <div className="mb-2.5 flex items-center gap-1.5 text-xs font-medium text-scholar-100">
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    {chart.title}
                  </div>
                  {chart.kind === 'donut' ? (
                    <DonutChart chart={chart} />
                  ) : chart.kind === 'heatmap' ? (
                    <HeatmapChart chart={chart} />
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {chart.bars.map((bar, bIdx) => {
                        const pct = Math.max(4, Math.min(100, (bar.value / Math.max(bar.max, 1e-9)) * 100));
                        return (
                          <div key={`${bar.label}-${bIdx}`} className="flex items-center gap-2 text-[11px]">
                            <span className="w-28 shrink-0 truncate text-right font-mono text-scholar-300" title={bar.label}>
                              {bar.label}
                            </span>
                            <div className="relative h-4 flex-1 overflow-hidden rounded bg-scholar-800/80">
                              <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 16" aria-hidden="true">
                                <rect x="0" y="0" width={pct} height="16" rx="3" fill={bar.color} fillOpacity="0.86" />
                              </svg>
                            </div>
                            <span className="w-20 shrink-0 text-right font-mono text-[10px] tabular-nums text-scholar-200">
                              {Number.isInteger(bar.value) ? bar.value : bar.value.toFixed(2)}
                              {bar.detail ? ` (${bar.detail})` : ''}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* FASTA Sequence Viewer */}
          {fasta && (
            <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/70 p-3">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono font-medium text-scholar-100">&gt;{fasta.header}</span>
                <span className="font-mono text-[11px] text-scholar-400">
                  长度: {fasta.seq.length.toLocaleString()} bp/aa
                  {/^[ACGTUN]+$/i.test(fasta.seq)
                    ? ` · GC: ${(((fasta.seq.match(/[GC]/gi)?.length || 0) / fasta.seq.length) * 100).toFixed(1)}%`
                    : ''}
                </span>
              </div>
              <pre className="trace-code-surface max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md p-2.5 text-[11px] leading-5 text-[var(--syn-string)]">
                {fasta.seq.slice(0, 6000)}
                {fasta.seq.length > 6000 ? `\n...（序列总长 ${fasta.seq.length}，点击复制获取完整 FASTA）` : ''}
              </pre>
            </div>
          )}

          {/* Quick embedded table preview */}
          {table && (
            <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/50 p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-scholar-200">
                  结构化记录预览（{prettifyFieldLabel(table.sourceKey)} · 共 {table.rows.length} 条）
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1 text-[11px] text-scholar-300 hover:text-accent"
                  >
                    <Download className="h-3 w-3" /> 导出 CSV
                  </button>
                  {table.rows.length > 8 && (
                    <button
                      type="button"
                      onClick={() => setView('table')}
                      className="text-[11px] text-accent hover:underline"
                    >
                      展开全部 {table.rows.length} 条 →
                    </button>
                  )}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-scholar-700/70 text-scholar-400">
                      {table.columns.slice(0, 6).map(col => (
                        <th key={col} className="whitespace-nowrap px-2 py-1.5 font-medium">
                          {prettifyFieldLabel(col)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.slice(0, 8).map((row, rIdx) => (
                      <tr key={rIdx} className="border-b border-scholar-800/70 hover:bg-scholar-800/40">
                        {table.columns.slice(0, 6).map(col => {
                          const cell = humanizeValue(row[col]);
                          const isUrl = /^https?:\/\//.test(cell);
                          return (
                            <td key={col} className="max-w-[220px] truncate px-2 py-1.5 font-mono text-scholar-200" title={cell}>
                              {isUrl ? (
                                <button
                                  type="button"
                                  onClick={() => openLink(cell, prettifyFieldLabel(col))}
                                  className="inline-flex items-center gap-1 text-accent hover:underline"
                                >
                                  <ExternalLink className="h-3 w-3 shrink-0" /> 打开
                                </button>
                              ) : (
                                cell
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Universal Structured Object Property Explorer (guarantees zero raw JSON walls!) */}
          {structuredRoot && (!table || Object.keys(structuredRoot).length > 1 || !hasDomainCard) && (
            <StructuredObjectViewer obj={structuredRoot} onOpenLink={openLink} />
          )}

          {/* Source links */}
          {geneHighlights.links.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-scholar-400">关联链接：</span>
              {geneHighlights.links.map(link => (
                <button
                  key={link.url}
                  type="button"
                  onClick={() => openLink(link.url, link.label)}
                  className="inline-flex items-center gap-1 rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[11px] text-accent hover:bg-accent/20"
                >
                  <ExternalLink className="h-3 w-3" /> {link.label}
                </button>
              ))}
            </div>
          )}

          {/* Plain text fallback only when payload is truly unstructured non-JSON prose */}
          {!hasVisual && (
            <pre className="trace-code-surface max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg p-3 text-[11px] leading-5">
              {rawString || '（空返回）'}
            </pre>
          )}
        </div>
      )}

      {/* FULL TABLE VIEW */}
      {effectiveView === 'table' && table && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="relative flex-1 max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-scholar-400" />
              <input
                value={tableFilter}
                onChange={e => setTableFilter(e.target.value)}
                placeholder="筛选表格行..."
                className="w-full rounded-lg border border-scholar-700 bg-scholar-900 py-1 pl-8 pr-2.5 text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
              />
            </label>
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] text-scholar-400">
                显示 {filteredSortedRows.length} / {table.rows.length} 条
              </span>
              <button
                type="button"
                onClick={handleExportCsv}
                className="btn-ghost !px-2 !py-1 text-[11px]"
              >
                <Download className="h-3 w-3 text-accent" /> 导出 CSV
              </button>
            </div>
          </div>
          <div className="max-h-96 overflow-auto rounded-lg border border-scholar-700/70">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="sticky top-0 bg-scholar-900 text-scholar-300">
                <tr className="border-b border-scholar-700">
                  {table.columns.map(col => (
                    <th key={col} className="whitespace-nowrap px-2.5 py-2 font-medium">
                      <button
                        type="button"
                        onClick={() => toggleSort(col)}
                        className="inline-flex items-center gap-1 hover:text-scholar-50"
                      >
                        {prettifyFieldLabel(col)}
                        {sortCol === col && (sortAsc ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredSortedRows.map((row, idx) => (
                  <tr key={idx} className="border-b border-scholar-800/70 hover:bg-scholar-800/40">
                    {table.columns.map(col => {
                      const cell = humanizeValue(row[col]);
                      const isUrl = /^https?:\/\//.test(cell);
                      return (
                        <td key={col} className="max-w-[260px] truncate px-2.5 py-1.5 font-mono text-scholar-200" title={cell}>
                          {isUrl ? (
                            <button
                              type="button"
                              onClick={() => openLink(cell, prettifyFieldLabel(col))}
                              className="inline-flex items-center gap-1 text-accent hover:underline"
                            >
                              <ExternalLink className="h-3 w-3 shrink-0" /> 链接
                            </button>
                          ) : (
                            cell
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SYNTAX-HIGHLIGHTED RAW JSON VIEW (only when explicitly selected) */}
      {effectiveView === 'raw' && (
        <div className="trace-code-block !my-0">
          <div className="trace-code-header">
            <span className="trace-code-lang">json</span>
            <span className="font-mono text-[10px]">{rawString.length.toLocaleString()} chars</span>
          </div>
          <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all leading-relaxed">
            <code>{rawString ? highlightCode(rawString, 'json') : '（空返回）'}</code>
          </pre>
        </div>
      )}
    </div>
  );
}
