const FIELD_LABELS: Record<string, string> = {
  records: '记录',
  values: '列表',
  result: '结果',
  results: '检索结果',
  entries: '条目',
  hits: '命中记录',
  papers: '文献',
  genes: '基因',
  articles: '文献',
  pathways: '通路',
  idlist: '标识符列表',
  items: '条目',
  data: '数据',
  scientificName: '学名',
  publication_year: '发表年份',
  year: '年份',
  tissue: '组织',
  parent: '所属记录',
  value: '值',
  field: '字段',
  valueType: '值类型',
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

export function prettifyFieldLabel(key: string): string {
  if (Object.hasOwn(FIELD_LABELS, key)) return FIELD_LABELS[key];
  const last = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key;
  if (Object.hasOwn(FIELD_LABELS, last)) return FIELD_LABELS[last];
  return last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/** Human-readable single-line representation for any nested bio object (NEVER dumps raw JSON!) */
type Translate = (text: string) => string;
const originalText: Translate = text => text;

export function humanizeValue(value: unknown, depth = 0, t: Translate = originalText): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value.trim() || '—';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return String(value);
    if (Math.abs(value) >= 1000 && Number.isInteger(value)) return value.toLocaleString();
    return String(value);
  }
  if (typeof value === 'boolean') return t(value ? '是' : '否');
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    const items = value
      .slice(0, 4)
      .map(item => humanizeValue(item, depth + 1, t))
      .filter(s => s && s !== '—');
    if (items.length === 0) return t(`${value.length} 项`);
    return items.join(' · ') + (value.length > 4 ? ` (+${value.length - 4})` : '');
  }
  if (isPlainObject(value)) {
    if (depth > 3) return t(`${Object.keys(value).length} 个字段`);
    // Genomic coordinate object
    if ((value.chr || value.chromosome || value.seq_region_name) && value.start !== undefined && value.end !== undefined) {
      const chr = String(value.chr || value.chromosome || value.seq_region_name);
      return `${chr.startsWith('chr') ? chr : `chr${chr}`}:${Number(value.start).toLocaleString()}-${Number(value.end).toLocaleString()}`;
    }
    // UniProt-style nested wrappers
    if (typeof value.value === 'string' || typeof value.value === 'number') return humanizeValue(value.value, depth + 1, t);
    if (isPlainObject(value.recommendedName)) return humanizeValue(value.recommendedName, depth + 1, t);
    if (isPlainObject(value.fullName)) return humanizeValue(value.fullName, depth + 1, t);
    // Common named fields
    for (const k of ['scientificName', 'displayName', 'display_name', 'pref_name', 'fullName', 'name', 'title', 'label', 'symbol', 'geneName', 'text', 'description', 'id', 'accession', 'term']) {
      if (value[k] !== undefined && value[k] !== null && value[k] !== '') {
        const rendered = humanizeValue(value[k], depth + 1, t);
        if (rendered && rendered !== '—') return rendered;
      }
    }
    // Compact key: val summary (no curly braces!)
    const pairs = Object.entries(value)
      .filter(([, v]) => v !== null && v !== undefined && v !== '' && typeof v !== 'object')
      .slice(0, 3)
      .map(([k, v]) => `${t(prettifyFieldLabel(k))}: ${humanizeValue(v, depth + 1, t)}`);
    if (pairs.length > 0) return pairs.join(' · ');
    return t(`${Object.keys(value).length} 个属性`);
  }
  return String(value);
}

type Row = Record<string, unknown>;

export interface ResultTable {
  sourceKey: string;
  kind: 'records' | 'values' | 'fields';
  rows: Row[];
  columns: string[];
}

// Preserve nested paths to distinguish e.g. source.name from organism.name.
export function fieldPath(path: string): string {
  return path.split('.').map(prettifyFieldLabel).join(' / ');
}

export function hasValue(value: unknown) {
  if (value == null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return !isPlainObject(value) || Object.keys(value).length > 0;
}

function valueType(value: unknown) {
  if (!hasValue(value)) return '空值';
  if (typeof value === 'number') return '数值';
  if (typeof value === 'boolean') return '布尔值';
  if (Array.isArray(value)) return '列表';
  if (isPlainObject(value)) return '对象';
  return '文本';
}

function flatten(obj: Row, prefix = '', out: Row = Object.create(null), depth = 0): Row {
  for (const [key, value] of Object.entries(obj)) {
    let path = prefix ? `${prefix}.${key}` : key;
    if (depth < 5 && isPlainObject(value) && Object.keys(value).length) {
      flatten(value, path, out, depth + 1);
    } else {
      while (Object.hasOwn(out, path)) path += ' (2)';
      out[path] = value;
    }
  }
  return out;
}

export function fieldTable(object: Row): ResultTable | null {
  const rows = Object.entries(flatten(object)).map(([field, value]) => ({ field, value, valueType: valueType(value) }));
  return rows.length ? { sourceKey: '字段', kind: 'fields', rows, columns: ['field', 'value', 'valueType'] } : null;
}

const recordKeys = /^(?:result[s]?|hits|docs|genes|mutants|qtls?|associations|homoeologues|homologs|orthologues|cultivars|haplotypes|papers|articles|candidates|records|molecules|entries|pathways?|module|data|items|properties|rows|bindings)$/i;

// Keep the source object untouched for the raw view, and remove each extracted
// collection from the metadata preview so the same rows are never listed twice.
export function collectResultTables(parsed: unknown) {
  const tables: ResultTable[] = [];
  const visit = (node: unknown, path: string, depth: number, headers?: string[]): unknown => {
    if (depth > 9) return node;
    if (isPlainObject(node)) {
      const remaining: Row = Object.create(null);
      // NCBI ESummary uses an ordered list of keys plus an object for each UID.
      if (Array.isArray(node.uids) && node.uids.length && node.uids.every(id =>
        (typeof id === 'string' || typeof id === 'number') && isPlainObject(node[id]))) {
        visit(node.uids.map(id => ({ uid: id, ...(node[id] as Row) })), path || 'records', depth + 1);
        const used = new Set(['uids', ...node.uids.map(String)]);
        return Object.fromEntries(Object.entries(node).filter(([key]) => !used.has(key)));
      }
      const columns = Array.isArray(node.columns) && node.columns.every(c => typeof c === 'string')
        && Array.isArray(node.rows) && node.rows.every(Array.isArray) ? node.columns : undefined;
      for (const [key, value] of Object.entries(node)) {
        if (key === 'columns' && columns) continue;
        const rest = visit(value, path ? `${path}.${key}` : key, depth + 1, key === 'rows' ? columns : undefined);
        if (rest !== undefined && (!isPlainObject(rest) || Object.keys(rest).length > 0)) remaining[key] = rest;
      }
      return remaining;
    }
    if (!Array.isArray(node)) return node;
    const leaf = path.split('.').at(-1)!;
    if (!node.length && path && !recordKeys.test(leaf) && leaf !== 'idlist') return undefined;
    const primitive = node.length > 0 && node.every(v => !isPlainObject(v) && !Array.isArray(v));
    const columns = new Set<string>();
    const children = new Map<string, Row[]>();
    const rows = node.map(value => {
      const row: Row = Array.isArray(value)
        ? Object.fromEntries(value.map((v, i) => [headers?.[i] || `列 ${i + 1}`, v]))
        : isPlainObject(value) ? flatten(value) : { value };
      for (const [key, cell] of Object.entries(row)) {
        columns.add(key);
        if (!Array.isArray(cell) || !cell.length || !cell.every(isPlainObject)) continue;
        // Join repeated child collections across parent records, retaining their origins.
        const owner = Object.fromEntries(Object.entries(row)
          .filter(([k, v]) => /^(source|database|key|group|name|title|id|uid|accession|symbol|gene_id)$/i.test(k) && typeof v !== 'object')
          .map(([k, v]) => [`parent.${k}`, v]));
        if (!Object.keys(owner).length) continue;
        if (!children.has(key)) children.set(key, []);
        for (const item of cell) children.get(key)!.push({ ...owner, ...item });
      }
      return row;
    });
    const sourceKey = path || (primitive ? 'values' : 'records');
    tables.push({ sourceKey, rows, columns: [...columns], kind: primitive ? 'values' : 'records' });
    for (const [key, child] of children) visit(child, `${sourceKey}.${key}`, depth + 1);
    return undefined;
  };

  const metadata = visit(parsed, '', 0);
  if (!tables.length && isPlainObject(parsed) && !Object.keys(parsed).length) {
    tables.push({ sourceKey: 'records', rows: [], columns: [], kind: 'records' });
  }
  const priority = (table: ResultTable) => !table.rows.length ? 0
    : table.kind === 'values' ? 1
    : recordKeys.test(table.sourceKey.split('.').at(-1)!) ? 3 : 2;
  tables.sort((a, b) => priority(b) - priority(a) || b.rows.length - a.rows.length);
  return { tables, metadata: isPlainObject(metadata) && Object.keys(metadata).length ? metadata : null };
}

export function cellText(value: unknown, t: Translate = originalText) {
  return typeof value === 'number' ? String(value) : humanizeValue(value, 0, t);
}

type SummaryMode = 'groups' | 'rank' | 'coverage' | 'index';
export interface SummaryOption {
  title: string;
  mode: SummaryMode;
  column: string;
}

const categories = /^(?:source|database(?:name)?|scientificname|species|organism|type|category|group|biotype|type_of_gene|trait|chr|chromosome|subgenome|genome|effect|consequence|status|tissue|journalTitle|year|pubYear|publication_year|valueType)$/i;
const measures = /^(?:count|records|total|tpm|fpkm|expression|score|_score|lod|r2|pve|neg_log10_p|log10p|identity|bitscore|hits|citedByCount|cited_by_count|n_genes|n_records)$/i;
const labels = /^(?:name|title|gene|gene_id|symbol|tissue|trait|cultivar|id|uid|marker|snp|primaryAccession|molecule_chembl_id|accession|value|field|label)$/i;
const lastKey = (path: string) => path.split('.').at(-1)!;

function numeric(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  if (typeof value === 'string' && !value.trim()) return null;
  return Number.isFinite(Number(value)) ? Number(value) : null;
}

export function summaryOptions({ rows, columns, kind }: ResultTable): SummaryOption[] {
  if (!rows.length) return [];
  const preferred: SummaryOption[] = [];
  const other: SummaryOption[] = [];
  const ranks: SummaryOption[] = [];
  let sparse = false;
  for (const column of columns) {
    const key = lastKey(column);
    if (kind === 'fields' && column !== 'valueType') continue;
    const named = categories.test(key) ||
      /(?:^|\.)(?:source|database|organism|species|category)\.(?:name|display_name|label|value)$/i.test(column);
    const measure = measures.test(key);
    const values = new Set<string>();
    let seen = 0;
    let numbers = 0;
    let categorical = !measure && (named || kind === 'values' || !labels.test(key));
    for (const row of rows) {
      const value = row[column];
      if (!hasValue(value)) continue;
      seen++;
      if (measure && numeric(value) != null) numbers++;
      if (!categorical) continue;
      if (typeof value === 'object' || (!named && typeof value === 'number' && kind !== 'values')
          || String(value).length > 96 || (!named && values.size > 32)) {
        categorical = false;
      } else values.add(String(value));
    }
    if (seen < rows.length && seen > 0) sparse = true;
    if (numbers >= 2) ranks.push({ mode: 'rank', column, title: `按${fieldPath(column)}排名` });
    if (categorical && values.size > 0 && (values.size > 1 || seen < rows.length)
        && (named || values.size < seen)) {
      const title = kind === 'values' ? '值的出现次数' : `按${fieldPath(column)}分布`;
      (named ? preferred : other).push({ mode: 'groups', column, title });
    }
  }
  if (kind === 'values') return other.length ? other : [{ mode: 'index', column: 'value', title: '列表索引' }];
  if (kind === 'fields') return preferred.length ? preferred : [{ mode: 'index', column: 'field', title: '字段概览' }];
  const options = [...preferred, ...ranks, ...other];
  if (sparse) options.push({ mode: 'coverage', column: '', title: '各字段有值的记录数' });
  options.push({ mode: 'index', column: columns.find(c => labels.test(lastKey(c))) || columns[0], title: '记录索引' });
  return options;
}

export interface Bucket {
  label: string;
  amount: number;
  rows: Row[];
}

export function summarize(table: ResultTable, option: SummaryOption, limit = 8): Bucket[] {
  const { rows, columns } = table;
  const { mode, column } = option;
  if (mode === 'groups') {
    const grouped = new Map<unknown, Bucket>();
    for (const row of rows) {
      const key = hasValue(row[column]) ? row[column] : null;
      if (!grouped.has(key)) grouped.set(key, { label: key == null ? '未提供' : cellText(key), amount: 0, rows: [] });
      const group = grouped.get(key)!;
      group.rows.push(row);
      group.amount++;
    }
    const groups = [...grouped.values()].sort((a, b) => b.amount - a.amount);
    if (groups.length <= limit) return groups;
    const rest = groups.slice(limit - 1);
    const tail = rest.flatMap(group => group.rows);
    return [...groups.slice(0, limit - 1), { label: `其余 ${rest.length} 类`, amount: tail.length, rows: tail }];
  }
  if (mode === 'coverage') {
    return columns.map(col => {
      const filled = rows.filter(row => hasValue(row[col]));
      return { label: fieldPath(col), amount: filled.length, rows: filled };
    }).filter(group => group.amount > 0).sort((a, b) => a.amount - b.amount).slice(0, limit);
  }
  const name = mode === 'index' ? column : columns.find(c => /^(?:name|title|label|symbol)$/i.test(lastKey(c)))
    || columns.find(c => labels.test(lastKey(c)) && c !== column);
  const entries = (mode === 'index' ? rows.slice(0, limit) : rows).map((row, index) => {
    const value = name && row[name];
    const label = hasValue(value) ? cellText(value) : `第 ${index + 1} 条`;
    const amount = mode === 'index' ? index + 1 : numeric(row[column]);
    return { label, amount, rows: [row] };
  });
  if (mode === 'index') return entries;
  return entries.filter(entry => entry.amount != null).sort((a, b) => b.amount - a.amount).slice(0, limit);
}
