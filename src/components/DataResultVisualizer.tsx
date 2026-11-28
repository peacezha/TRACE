import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  Check,
  Code2,
  Copy,
  Dna,
  ExternalLink,
  Globe,
  MessageSquare,
  Search,
  Sparkles,
  Table2,
} from 'lucide-react';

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

interface ExtractedTable {
  sourceKey: string;
  rows: Array<Record<string, unknown>>;
  columns: string[];
}

const CHART_COLORS = [
  '#8b5cf6',
  '#10b981',
  '#38bdf8',
  '#f59e0b',
  '#ec4899',
  '#6366f1',
  '#14b8a6',
  '#f97316',
];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function tryParseJson(data: unknown, text?: string): unknown {
  if (data !== undefined && data !== null) {
    if (typeof data === 'string') {
      const t = data.trim();
      if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
        try { return JSON.parse(t); } catch { return data; }
      }
    }
    return data;
  }
  if (typeof text === 'string') {
    const t = text.trim();
    if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']'))) {
      try { return JSON.parse(t); } catch { return text; }
    }
    return text;
  }
  return null;
}

function detectFasta(parsed: unknown, rawText?: string): { header: string; seq: string } | null {
  const candidates: string[] = [];
  if (typeof rawText === 'string' && rawText.trim().startsWith('>')) candidates.push(rawText.trim());
  if (typeof parsed === 'string' && parsed.trim().startsWith('>')) candidates.push(parsed.trim());
  if (isPlainObject(parsed)) {
    for (const key of ['fasta', 'sequence', 'cds', 'protein', 'dna', 'seq']) {
      const val = parsed[key];
      if (typeof val === 'string' && val.trim().length >= 30) {
        if (val.trim().startsWith('>')) candidates.push(val.trim());
        else if (/^[ACGTUNRYSWKMBDHV\s*]+$/i.test(val) || /^[ACDEFGHIKLMNPQRSTVWY*\s]+$/i.test(val)) {
          const hdr = String(parsed.gene || parsed.gene_id || parsed.id || parsed.identifier || key);
          candidates.push(`>${hdr}\n${val.trim()}`);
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

  // Prefer named domain result arrays or largest non-empty array
  const preferredKeys = /(?:results|hits|genes|mutants|qtls|qtl|associations|homoeologues|homologs|orthologues|cultivars|haplotypes|papers|articles|sources|candidates|records|data|items)$/i;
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
      if (v !== null && v !== undefined) {
        colCounts.set(k, (colCounts.get(k) || 0) + 1);
      }
    }
  }
  const columns = [...colCounts.keys()].slice(0, 10);
  if (columns.length === 0) return null;
  return { sourceKey: best.key, rows: best.rows, columns };
}

function extractCharts(parsed: unknown, table: ExtractedTable | null): Array<{ title: string; bars: ChartBar[] }> {
  const charts: Array<{ title: string; bars: ChartBar[] }> = [];

  // 1. Watkins PAV / Presence-Absence / Count breakdowns inside top-level or nested object
  const scanPav = (obj: Record<string, unknown>, prefix = '') => {
    const present = Number(obj.present ?? obj.present_count ?? obj.n_present);
    const absent = Number(obj.absent ?? obj.absent_count ?? obj.n_absent);
    if (Number.isFinite(present) && Number.isFinite(absent) && present + absent > 0) {
      const total = present + absent;
      charts.push({
        title: prefix ? `${prefix} 存在/缺失分布 (PAV)` : '泛基因组存在/缺失分布 (PAV)',
        bars: [
          { label: '存在 (Present)', value: present, max: total, detail: `${((present / total) * 100).toFixed(1)}%`, color: '#10b981' },
          { label: '缺失 (Absent)', value: absent, max: total, detail: `${((absent / total) * 100).toFixed(1)}%`, color: '#f59e0b' },
        ],
      });
    }
    // Check numeric map fields like { counts_by_..., tissue_expression, subgenome_counts, sources }
    for (const [k, v] of Object.entries(obj)) {
      if (isPlainObject(v)) {
        const entries = Object.entries(v).filter(([, val]) => typeof val === 'number' && Number.isFinite(val) && val >= 0);
        if (entries.length >= 2 && entries.length <= 24 && entries.length === Object.keys(v).length) {
          const sorted = entries.sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 12);
          const max = Math.max(...sorted.map(([, val]) => Number(val)), 1);
          charts.push({
            title: k.replace(/_/g, ' '),
            bars: sorted.map(([label, val], idx) => ({
              label,
              value: Number(val),
              max,
              color: CHART_COLORS[idx % CHART_COLORS.length],
            })),
          });
        }
      }
    }
  };

  if (isPlainObject(parsed)) {
    scanPav(parsed);
    for (const key of ['summary', 'watkins', 'pav', 'stats', 'distribution', 'expression']) {
      if (isPlainObject(parsed[key])) scanPav(parsed[key] as Record<string, unknown>, key);
    }
  }

  // 2. Auto-aggregate table rows by chromosome / subgenome / category / source / effect
  if (table && table.rows.length >= 2) {
    const groupKey = table.columns.find(c =>
      /^(?:chr|chromosome|subgenome|genome|effect|consequence|category|source|database|type|trait|species)$/i.test(c),
    );
    if (groupKey) {
      const counts = new Map<string, number>();
      for (const row of table.rows) {
        const val = row[groupKey];
        const label = val === undefined || val === null || val === '' ? '未知' : String(val);
        counts.set(label, (counts.get(label) || 0) + 1);
      }
      if (counts.size >= 2 && counts.size <= 30) {
        const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14);
        const max = Math.max(...sorted.map(x => x[1]), 1);
        charts.push({
          title: `按 ${groupKey} 分布（共 ${table.rows.length} 条）`,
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

    // Numeric score chart (e.g. count / records / tpm / score / lod / neg_log10_p)
    const labelKey = table.columns.find(c => /^(?:name|gene|gene_id|symbol|source|database|tissue|trait|cultivar|id|marker|snp)$/i.test(c));
    const numKey = table.columns.find(c =>
      /^(?:count|records|total|tpm|fpkm|expression|score|lod|r2|pve|neg_log10_p|log10p|identity|bitscore|hits|n_genes|n_records)$/i.test(c),
    );
    if (labelKey && numKey) {
      const pairs = table.rows
        .map(r => ({ label: String(r[labelKey] ?? ''), value: Number(r[numKey]) }))
        .filter(p => p.label && Number.isFinite(p.value) && p.value > 0)
        .sort((a, b) => b.value - a.value)
        .slice(0, 12);
      if (pairs.length >= 2) {
        const max = Math.max(...pairs.map(p => p.value), 1);
        charts.push({
          title: `${numKey} Top ${pairs.length}`,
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

function subgenomeColor(label: string, idx: number): string {
  if (/^\d?A$/i.test(label) || /chr\dA/i.test(label)) return '#f59e0b';
  if (/^\d?B$/i.test(label) || /chr\dB/i.test(label)) return '#38bdf8';
  if (/^\d?D$/i.test(label) || /chr\dD/i.test(label)) return '#10b981';
  return CHART_COLORS[idx % CHART_COLORS.length];
}

function subgenomeBadgeClass(text: string): string {
  if (/(?:^|\b|\d)A(?:$|\b)/i.test(text) || /TraesCS\dA/i.test(text)) {
    return 'border-amber-500/40 bg-amber-500/15 text-amber-300';
  }
  if (/(?:^|\b|\d)B(?:$|\b)/i.test(text) || /TraesCS\dB/i.test(text)) {
    return 'border-sky-500/40 bg-sky-500/15 text-sky-300';
  }
  if (/(?:^|\b|\d)D(?:$|\b)/i.test(text) || /TraesCS\dD/i.test(text)) {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300';
  }
  return 'border-accent/35 bg-accent/15 text-scholar-100';
}

function extractKpis(parsed: unknown, table: ExtractedTable | null): Array<{ label: string; value: string }> {
  const kpis: Array<{ label: string; value: string }> = [];
  if (isPlainObject(parsed)) {
    const keyMap: Array<[string, string]> = [
      ['gene_id', '基因 ID'],
      ['iwgsc_v2', 'RefSeq v2.1'],
      ['iwgsc_v1', 'RefSeq v1.1'],
      ['symbol', '基因符号'],
      ['name', '名称'],
      ['chromosome', '染色体'],
      ['chr', '染色体'],
      ['total', '总记录数'],
      ['count', '命中数'],
      ['total_hits', '总命中'],
      ['frequency', '频率'],
      ['present', '存在数'],
      ['absent', '缺失数'],
    ];
    for (const [k, label] of keyMap) {
      const val = parsed[k];
      if (val !== undefined && val !== null && (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')) {
        const s = String(val).trim();
        if (s && s.length <= 42) kpis.push({ label, value: s });
      }
      if (kpis.length >= 6) break;
    }
  }
  if (table && !kpis.some(k => k.label === '总记录数' || k.label === '命中数')) {
    kpis.push({ label: '记录条数', value: String(table.rows.length) });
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
      if (!description && typeof node.description === 'string' && node.description.length > 6 && node.description.length < 360) {
        description = node.description;
      }
      if (!description && typeof node.function === 'string' && node.function.length > 6 && node.function.length < 360) {
        description = node.function;
      }
      for (const [k, v] of Object.entries(node)) {
        if (/^(?:go|go_terms|interpro|pfam|domains|keywords|traits|categories)$/i.test(k) && Array.isArray(v)) {
          for (const item of v.slice(0, 12)) {
            if (typeof item === 'string' && item.trim()) annotations.add(item.trim());
            else if (isPlainObject(item)) {
              const label = item.name || item.term || item.description || item.id;
              if (typeof label === 'string' && label.trim()) annotations.add(label.trim());
            }
          }
        } else if (/^(?:url|link|doi_url|homepage|source_url)$/i.test(k) && typeof v === 'string' && /^https?:\/\//.test(v)) {
          if (!seenUrls.has(v) && links.length < 8) {
            seenUrls.add(v);
            links.push({ label: String(node.source || node.title || node.name || k).slice(0, 28), url: v });
          }
        } else if (k === 'doi' && typeof v === 'string' && v.trim()) {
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
    annotations: [...annotations].slice(0, 14),
    description,
    links,
  };
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '—';
    if (value.every(x => typeof x === 'string' || typeof x === 'number')) {
      return value.slice(0, 4).join(', ') + (value.length > 4 ? ` (+${value.length - 4})` : '');
    }
    return `[${value.length} 项]`;
  }
  const str = JSON.stringify(value);
  return str.length > 80 ? `${str.slice(0, 80)}…` : str;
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
  const parsed = useMemo(() => tryParseJson(data, text), [data, text]);
  const table = useMemo(() => extractPrimaryTable(parsed), [parsed]);
  const charts = useMemo(() => extractCharts(parsed, table), [parsed, table]);
  const kpis = useMemo(() => extractKpis(parsed, table), [parsed, table]);
  const geneHighlights = useMemo(() => extractGeneHighlights(parsed), [parsed]);
  const fasta = useMemo(() => detectFasta(parsed, text), [parsed, text]);

  const hasVisual = kpis.length > 0 || charts.length > 0 || geneHighlights.ids.length > 0 || geneHighlights.annotations.length > 0 || !!fasta || !!table;

  const [view, setView] = useState<ViewTab>(hasVisual ? 'visual' : 'raw');
  const [tableFilter, setTableFilter] = useState('');
  const [sortCol, setSortCol] = useState<string>('');
  const [sortAsc, setSortAsc] = useState(true);
  const [copied, setCopied] = useState(false);

  const rawString = useMemo(() => {
    if (parsed !== null && typeof parsed === 'object') {
      return JSON.stringify(parsed, null, 2);
    }
    return text || (parsed !== null ? String(parsed) : '');
  }, [parsed, text]);

  const filteredSortedRows = useMemo(() => {
    if (!table) return [];
    const q = tableFilter.trim().toLowerCase();
    let rows = q
      ? table.rows.filter(r => table.columns.some(col => formatCell(r[col]).toLowerCase().includes(q)))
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
          ? formatCell(av).localeCompare(formatCell(bv))
          : formatCell(bv).localeCompare(formatCell(av));
      });
    }
    return rows.slice(0, 100);
  }, [table, tableFilter, sortCol, sortAsc]);

  const handleCopy = () => {
    navigator.clipboard?.writeText(fasta ? `>${fasta.header}\n${fasta.seq}` : rawString).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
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
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-400">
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
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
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
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {kpis.map((kpi, idx) => (
                <div
                  key={`${kpi.label}-${idx}`}
                  className="rounded-lg border border-scholar-700/70 bg-scholar-900/70 px-2.5 py-2"
                >
                  <div className="text-[10px] text-scholar-400">{kpi.label}</div>
                  <div className="mt-0.5 truncate font-mono text-xs font-semibold text-scholar-50" title={kpi.value}>
                    {kpi.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Gene & Subgenome summary card */}
          {(geneHighlights.ids.length > 0 || geneHighlights.description || geneHighlights.annotations.length > 0) && (
            <div className="rounded-lg border border-scholar-700/70 bg-scholar-900/50 p-3">
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-scholar-100">
                <Dna className="h-3.5 w-3.5 text-accent" />
                基因 / 亚基因组与功能标签
              </div>
              {geneHighlights.description && (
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

          {/* Interactive SVG horizontal bar charts */}
          {charts.length > 0 && (
            <div className={`grid gap-3 ${charts.length > 1 ? 'md:grid-cols-2' : 'grid-cols-1'}`}>
              {charts.map((chart, cIdx) => (
                <div key={cIdx} className="rounded-lg border border-scholar-700/70 bg-scholar-900/60 p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-scholar-100">
                    <Sparkles className="h-3.5 w-3.5 text-accent" />
                    {chart.title}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    {chart.bars.map((bar, bIdx) => {
                      const pct = Math.max(3, Math.min(100, (bar.value / Math.max(bar.max, 1e-9)) * 100));
                      return (
                        <div key={`${bar.label}-${bIdx}`} className="flex items-center gap-2 text-[11px]">
                          <span className="w-28 shrink-0 truncate text-right font-mono text-scholar-300" title={bar.label}>
                            {bar.label}
                          </span>
                          <div className="relative h-4 flex-1 overflow-hidden rounded bg-scholar-800/80">
                            <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 16" aria-hidden="true">
                              <rect x="0" y="0" width={pct} height="16" rx="3" fill={bar.color} fillOpacity="0.85" />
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
                </div>
              ))}
            </div>
          )}

          {/* FASTA Sequence Viewer */}
          {fasta && (
            <div className="rounded-lg border border-scholar-700/70 bg-scholar-900/70 p-3">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono font-medium text-scholar-100">&gt;{fasta.header}</span>
                <span className="font-mono text-[11px] text-scholar-400">
                  长度: {fasta.seq.length.toLocaleString()} bp/aa
                  {/^[ACGTUN]+$/i.test(fasta.seq)
                    ? ` · GC: ${(((fasta.seq.match(/[GC]/gi)?.length || 0) / fasta.seq.length) * 100).toFixed(1)}%`
                    : ''}
                </span>
              </div>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-md bg-scholar-950 p-2.5 font-mono text-[11px] leading-5 text-emerald-300">
                {fasta.seq.slice(0, 6000)}
                {fasta.seq.length > 6000 ? `\n...（序列总长 ${fasta.seq.length}，点击复制获取完整 FASTA）` : ''}
              </pre>
            </div>
          )}

          {/* Quick embedded table preview when visual view is active */}
          {table && (
            <div className="rounded-lg border border-scholar-700/70 bg-scholar-900/40 p-2.5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-scholar-200">
                  结构化记录预览（{table.sourceKey} · 共 {table.rows.length} 条）
                </span>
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
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-scholar-700/70 text-scholar-400">
                      {table.columns.slice(0, 6).map(col => (
                        <th key={col} className="whitespace-nowrap px-2 py-1.5 font-medium">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.slice(0, 8).map((row, rIdx) => (
                      <tr key={rIdx} className="border-b border-scholar-800/70 hover:bg-scholar-800/40">
                        {table.columns.slice(0, 6).map(col => {
                          const cell = formatCell(row[col]);
                          const isUrl = /^https?:\/\//.test(cell);
                          return (
                            <td key={col} className="max-w-[220px] truncate px-2 py-1.5 font-mono text-scholar-200" title={cell}>
                              {isUrl ? (
                                <button
                                  type="button"
                                  onClick={() => openLink(cell, col)}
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

          {/* Fallback plain-text / key-value rendering when no specialized structure matched */}
          {!hasVisual && (
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-scholar-900 p-3 font-mono text-[11px] leading-5 text-scholar-200">
              {rawString || '（空返回）'}
            </pre>
          )}
        </div>
      )}

      {/* FULL TABLE VIEW */}
      {effectiveView === 'table' && table && (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <label className="relative flex-1 max-w-xs">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-scholar-400" />
              <input
                value={tableFilter}
                onChange={e => setTableFilter(e.target.value)}
                placeholder="筛选表格行..."
                className="w-full rounded-lg border border-scholar-700 bg-scholar-900 py-1 pl-8 pr-2.5 text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
              />
            </label>
            <span className="text-[11px] text-scholar-400">
              显示 {filteredSortedRows.length} / {table.rows.length} 条
            </span>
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
                        {col}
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
                      const cell = formatCell(row[col]);
                      const isUrl = /^https?:\/\//.test(cell);
                      return (
                        <td key={col} className="max-w-[260px] truncate px-2.5 py-1.5 font-mono text-scholar-200" title={cell}>
                          {isUrl ? (
                            <button
                              type="button"
                              onClick={() => openLink(cell, col)}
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

      {/* RAW JSON VIEW */}
      {effectiveView === 'raw' && (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-scholar-900 p-3 font-mono text-[11px] leading-5 text-scholar-200">
          {rawString || '（空返回）'}
        </pre>
      )}
    </div>
  );
}
