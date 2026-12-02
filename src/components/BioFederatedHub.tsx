// Federated Bioinformatics Search & Functional Workbench Hub.
// Brings all 55+ public bio WebAPIs + integrated MCP tools together into one visual
// search bar, 8 curated functional tool tiles, faceted sidebar filters, live
// cross-database SVG distribution charts, and expandable DataResultVisualizer cards.

import { useCallback, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Dna,
  ExternalLink,
  Filter,
  FlaskConical,
  GitBranch,
  Globe,
  Image as ImageIcon,
  LayoutGrid,
  Leaf,
  Loader2,
  MessageSquare,
  Microscope,
  Plug,
  Search,
  Sparkles,
  Table2,
  X,
  XCircle,
} from 'lucide-react';
import DataResultVisualizer from './DataResultVisualizer';
import BioVisualGallery, {
  type FederatedAnalytics,
  type FederatedPortalWindow,
  type FederatedVisualAsset,
} from './BioVisualGallery';

export type FederatedToolId =
  | 'all'
  | 'gene'
  | 'protein'
  | 'pathway'
  | 'compound'
  | 'variant'
  | 'literature'
  | 'plant_microbe';

interface ToolCardDef {
  id: FederatedToolId;
  label: string;
  subtitle: string;
  placeholder: string;
  examples: string[];
  icon: typeof Search;
  accentClass: string;
}

const BIO_FUNCTION_TOOLS: ToolCardDef[] = [
  {
    id: 'all',
    label: '全库联邦检索',
    subtitle: '基因 · 蛋白 · 通路 · 药物 · 文献一站聚合',
    placeholder: '输入基因、蛋白、化合物、通路或关键词（如 TP53、Lr34、insulin、aspirin）',
    examples: ['TP53', 'Lr34', 'insulin', 'aspirin', 'CRISPR'],
    icon: Globe,
    accentClass: 'border-accent/45 bg-accent/10 text-accent',
  },
  {
    id: 'gene',
    label: '基因全景与注释',
    subtitle: 'MyGene · HGNC · Ensembl · GO · askWheat',
    placeholder: '输入基因符号或 ID（如 BRCA1、TP53、ENSG00000157764、TraesCS7D02G080300）',
    examples: ['BRCA1', 'TP53', 'ENSG00000157764', 'Lr34'],
    icon: Dna,
    accentClass: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400',
  },
  {
    id: 'protein',
    label: '蛋白与 3D 结构',
    subtitle: 'UniProt · InterPro · AlphaFold · RCSB PDB',
    placeholder: '输入蛋白名、UniProt 登录号或 PDB ID（如 P69905、insulin、4HHB）',
    examples: ['P69905', 'insulin', '4HHB', 'hemoglobin'],
    icon: Microscope,
    accentClass: 'border-sky-500/40 bg-sky-500/10 text-sky-400',
  },
  {
    id: 'pathway',
    label: '通路与蛋白互作',
    subtitle: 'KEGG · Reactome · Plant Reactome',
    placeholder: '输入通路或代谢过程（如 apoptosis、photosynthesis、MAPK、glycolysis）',
    examples: ['apoptosis', 'photosynthesis', 'MAPK', 'glycolysis'],
    icon: GitBranch,
    accentClass: 'border-violet-500/40 bg-violet-500/10 text-violet-400',
  },
  {
    id: 'compound',
    label: '化合物与药物靶点',
    subtitle: 'PubChem · ChEMBL 分子式 / 分子量 / SMILES',
    placeholder: '输入药物或化合物名称（如 aspirin、imatinib、caffeine、glucose）',
    examples: ['aspirin', 'imatinib', 'caffeine', 'glucose'],
    icon: FlaskConical,
    accentClass: 'border-amber-500/40 bg-amber-500/10 text-amber-400',
  },
  {
    id: 'variant',
    label: '变异与临床表型',
    subtitle: 'MyVariant 基因组变异注释与相关文献',
    placeholder: '输入基因或 rsID（如 BRAF、rs121913529、BRCA1）',
    examples: ['BRAF', 'rs121913529', 'BRCA1'],
    icon: Activity,
    accentClass: 'border-rose-500/40 bg-rose-500/10 text-rose-400',
  },
  {
    id: 'literature',
    label: '跨库文献检索',
    subtitle: 'Europe PMC · OpenAlex · Crossref 引文统计',
    placeholder: '输入研究课题或关键词（如 wheat rust resistance、single cell RNA-seq）',
    examples: ['wheat rust resistance', 'single cell RNA-seq', 'CRISPR plant breeding'],
    icon: BookOpen,
    accentClass: 'border-indigo-500/40 bg-indigo-500/10 text-indigo-400',
  },
  {
    id: 'plant_microbe',
    label: '植物与微生物专题',
    subtitle: 'askWheat · Gramene · TAIR · GTDB · BV-BRC',
    placeholder: '输入作物基因/性状或微生物名（如 Lr34、phytochrome、Escherichia）',
    examples: ['Lr34', 'phytochrome', 'Rht-B1', 'Escherichia'],
    icon: Leaf,
    accentClass: 'border-teal-500/40 bg-teal-500/10 text-teal-400',
  },
];

interface FederatedHit {
  id: string;
  title: string;
  subtitle?: string;
  description: string;
  url?: string;
  sourceId: string;
  sourceName: string;
  dataType: string;
  species?: string;
  tags: string[];
  score?: number;
  scoreLabel?: string;
  thumbnailUrl?: string;
  interactiveUrl?: string;
  interactiveLabel?: string;
  raw?: unknown;
}

interface FederatedSourceStatus {
  sourceId: string;
  sourceName: string;
  ok: boolean;
  hitCount: number;
  durationMs: number;
  error?: string;
  url?: string;
}

interface FederatedSearchResult {
  query: string;
  tool: FederatedToolId;
  durationMs: number;
  totalHits: number;
  sources: FederatedSourceStatus[];
  facets: {
    databases: Array<{ key: string; count: number }>;
    dataTypes: Array<{ key: string; count: number }>;
    species: Array<{ key: string; count: number }>;
  };
  hits: FederatedHit[];
  visualGallery?: FederatedVisualAsset[];
  portalLinks?: FederatedPortalWindow[];
  analytics?: FederatedAnalytics;
}

interface VisualShowcasePreset {
  query: string;
  tool: FederatedToolId;
  badge: string;
  title: string;
  desc: string;
}

const VISUAL_SHOWCASE_PRESETS: VisualShowcasePreset[] = [
  {
    query: 'TP53',
    tool: 'all',
    badge: '3D + PPI + 文献',
    title: 'TP53 抑癌基因全景',
    desc: 'PDB 3D 结构、STRING 互作网络、AlphaFold PAE 与高引文献时间轴',
  },
  {
    query: '4HHB',
    tool: 'protein',
    badge: 'RCSB 3D',
    title: '4HHB 血红蛋白晶体',
    desc: '生物组装体渲染图 + 一键侧边打开 Mol* 交互 3D 视窗',
  },
  {
    query: 'apoptosis',
    tool: 'pathway',
    badge: 'KEGG + Reactome',
    title: '细胞凋亡信号通路',
    desc: '自动抓取 KEGG 通路图谱与 Reactome 级联流程图',
  },
  {
    query: 'aspirin',
    tool: 'compound',
    badge: '2D 结构 + 化学空间',
    title: '阿司匹林分子图谱',
    desc: 'PubChem / ChEMBL 2D 结构 + Lipinski MW-LogP 成药性散点图',
  },
  {
    query: 'Lr34',
    tool: 'plant_microbe',
    badge: '植物与作物',
    title: '小麦抗锈基因 Lr34',
    desc: '聚合 askWheat、Gramene 与 Plant Reactome 跨库记录',
  },
];

const DATA_TYPE_COLORS: Record<string, string> = {
  '基因': 'bio-pill-emerald',
  '蛋白': 'bio-pill-sky',
  '通路': 'bio-pill-violet',
  '化合物': 'bio-pill-amber',
  '变异': 'bio-pill-rose',
  '文献': 'bio-pill-indigo',
  '结构域': 'bio-pill-cyan',
  '结构模型': 'bio-pill-fuchsia',
  '植物/作物': 'bio-pill-teal',
  '微生物': 'bio-pill-lime',
};

const SOURCE_BAR_COLORS = ['#059669', '#7c3aed', '#0284c7', '#d97706', '#db2777', '#4f46e5', '#0d9488'];

function highlightMatch(text: string, query: string) {
  const q = query.trim();
  if (!q || q.length < 2) return text;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === q.toLowerCase()
      ? <mark key={idx} className="rounded bg-amber-500/25 px-0.5 text-scholar-50">{part}</mark>
      : <span key={idx}>{part}</span>,
  );
}

export interface BioFederatedHubProps {
  onAskAi?: (prompt: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
  onOpenMcpWorkbench?: (presetId?: string) => void;
  onResultStateChange?: (hasResult: boolean) => void;
}

export default function BioFederatedHub({
  onAskAi,
  onOpenWebPanel,
  onOpenMcpWorkbench,
  onResultStateChange,
}: BioFederatedHubProps) {
  const [activeTool, setActiveTool] = useState<FederatedToolId>('all');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<FederatedSearchResult | null>(null);
  const [selectedDbs, setSelectedDbs] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedSpecies, setSelectedSpecies] = useState<string[]>([]);
  const [expandedHitIds, setExpandedHitIds] = useState<Record<string, boolean>>({});
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, boolean>>({});
  const [showBatchVisualizer, setShowBatchVisualizer] = useState(false);
  const [hitViewMode, setHitViewMode] = useState<'cards' | 'gallery' | 'table'>('cards');

  const currentToolMeta = useMemo(
    () => BIO_FUNCTION_TOOLS.find(t => t.id === activeTool) ?? BIO_FUNCTION_TOOLS[0],
    [activeTool],
  );

  const runSearch = useCallback(async (qText: string, toolId: FederatedToolId) => {
    const trimmed = qText.trim();
    if (!trimmed) return;
    setSearching(true);
    setError('');
    setSelectedDbs([]);
    setSelectedTypes([]);
    setSelectedSpecies([]);
    setExpandedHitIds({});
    setFailedThumbIds({});
    setShowBatchVisualizer(false);
    try {
      const res = await fetch('/api/webapis/federated', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: trimmed, tool: toolId }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data?.error?.message || `HTTP ${res.status}`);
      }
      setResult(data as FederatedSearchResult);
      onResultStateChange?.(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : '跨库检索失败');
    } finally {
      setSearching(false);
    }
  }, [onResultStateChange]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query, activeTool);
  };

  const clearResults = () => {
    setResult(null);
    setError('');
    setSelectedDbs([]);
    setSelectedTypes([]);
    setSelectedSpecies([]);
    onResultStateChange?.(false);
  };

  const toggleFilter = (list: string[], value: string, setter: (v: string[]) => void) => {
    setter(list.includes(value) ? list.filter(x => x !== value) : [...list, value]);
  };

  const filteredHits = useMemo(() => {
    if (!result) return [];
    return result.hits.filter(hit => {
      if (selectedDbs.length > 0 && !selectedDbs.includes(hit.sourceName)) return false;
      if (selectedTypes.length > 0 && !selectedTypes.includes(hit.dataType)) return false;
      if (selectedSpecies.length > 0 && (!hit.species || !selectedSpecies.includes(hit.species))) return false;
      return true;
    });
  }, [result, selectedDbs, selectedTypes, selectedSpecies]);

  const openUrl = (url: string, title?: string) => {
    if (onOpenWebPanel) onOpenWebPanel(url, title);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  const maxSourceHits = useMemo(() => {
    if (!result) return 1;
    return Math.max(...result.sources.map(s => s.hitCount), 1);
  }, [result]);

  return (
    <section
      className="flex flex-col gap-3.5 rounded-2xl border border-scholar-700/80 bg-gradient-to-b from-scholar-950/95 via-scholar-950/80 to-scholar-900/70 p-4"
      data-testid="bio-federated-hub"
    >
      {/* Hero Federated Search Bar */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-scholar-50">
              生信数据检索中心 <span className="text-accent">· BioHub</span>
            </h2>
          </div>
          <p className="mt-0.5 text-[11px] text-scholar-400">
            一次输入，并发检索基因、蛋白、3D 结构、代谢通路、化合物、变异、文献及植物基因组数据库，自动生成分面筛选与可视化视图
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {onOpenMcpWorkbench && (
            <button
              type="button"
              onClick={() => onOpenMcpWorkbench('gene-view')}
              className="btn-ghost !px-2.5 !py-1 text-xs border border-emerald-500/30 text-[var(--color-ok)] hover:bg-emerald-500/12"
            >
              <Plug className="h-3.5 w-3.5" /> askWheat MCP（81 工具）
            </button>
          )}
          <button
            type="button"
            onClick={() => openUrl('https://askwheat.plantdatabases.org/', 'askWheat')}
            className="btn-ghost !px-2.5 !py-1 text-xs"
          >
            <Globe className="h-3.5 w-3.5 text-accent" /> 打开 askWheat 官网
          </button>
        </div>
      </div>

      {/* Unified Search Form */}
      <form onSubmit={handleSubmit} className="flex flex-wrap items-center gap-2">
        <label className="relative flex-1 min-w-[260px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-scholar-400" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={currentToolMeta.placeholder}
            aria-label="生信全库联邦检索"
            className="w-full rounded-xl border border-scholar-700 bg-scholar-900 py-2.5 pl-9 pr-3 text-xs text-scholar-50 shadow-inner focus:border-accent focus:outline-none focus:ring-1 focus:ring-accent/50"
          />
        </label>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="btn-primary !px-4 !py-2.5 text-xs whitespace-nowrap"
          data-testid="federated-search-submit"
        >
          {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
          {searching ? '跨库检索中…' : `检索 · ${currentToolMeta.label}`}
        </button>
        {result && (
          <button
            type="button"
            onClick={clearResults}
            className="btn-ghost !px-2.5 !py-2 text-xs"
            title="清空检索结果并返回浏览全部 55+ 资源目录"
          >
            <X className="h-3.5 w-3.5" /> 清空结果
          </button>
        )}
      </form>

      {/* Quick example chips */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-scholar-400">快速示例：</span>
        {currentToolMeta.examples.map(ex => (
          <button
            key={ex}
            type="button"
            onClick={() => {
              setQuery(ex);
              void runSearch(ex, activeTool);
            }}
            className="rounded-full border border-scholar-700 bg-scholar-900/80 px-2.5 py-0.5 font-mono text-[11px] text-scholar-200 transition-colors hover:border-accent/50 hover:bg-accent/15 hover:text-scholar-50"
          >
            {ex}
          </button>
        ))}
      </div>

      {/* Functional Workbench Collection Tiles */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="生信数据检索模块">
        {BIO_FUNCTION_TOOLS.map(tool => {
          const Icon = tool.icon;
          const active = activeTool === tool.id;
          return (
            <button
              key={tool.id}
              type="button"
              aria-pressed={active}
              onClick={() => {
                setActiveTool(tool.id);
                if (query.trim()) void runSearch(query, tool.id);
              }}
              className={`flex items-start gap-2 rounded-xl border p-2.5 text-left transition-all ${
                active
                  ? `${tool.accentClass} shadow-sm`
                  : 'border-scholar-700/70 bg-scholar-900/55 text-scholar-300 hover:border-scholar-600 hover:bg-scholar-800/60'
              }`}
            >
              <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${active ? 'bg-black/15' : 'bg-scholar-800 text-scholar-300'}`}>
                <Icon className="h-3.5 w-3.5" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold text-scholar-50">{tool.label}</div>
                <div className="mt-0.5 line-clamp-1 text-[10px] text-scholar-400">{tool.subtitle}</div>
              </div>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-2 text-xs text-[var(--color-danger)]" role="alert">
          跨库检索失败：{error}
        </div>
      )}

      {/* Curated Visual Workbench Showcase Strip (shown before search) */}
      {!result && !searching && (
        <div className="rounded-xl border border-scholar-700/65 bg-scholar-900/45 p-3" data-testid="bio-visual-showcase">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-scholar-100">
              <ImageIcon className="h-3.5 w-3.5 text-accent" /> 科学图谱与多库可视化速览
            </span>
            <span className="text-[10px] text-scholar-400">
              实时拉取 RCSB 3D、STRING 互作网、KEGG / Reactome 通路图、PubChem / ChEMBL 分子结构与 AlphaFold PAE
            </span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {VISUAL_SHOWCASE_PRESETS.map(preset => (
              <button
                key={preset.query}
                type="button"
                onClick={() => {
                  setActiveTool(preset.tool);
                  setQuery(preset.query);
                  void runSearch(preset.query, preset.tool);
                }}
                className="group flex flex-col items-start gap-1 rounded-lg border border-scholar-700/75 bg-scholar-950/60 p-2.5 text-left transition-all hover:border-accent/55 hover:bg-accent/10"
              >
                <span className="rounded-full border bio-pill-sky px-2 py-0.5 text-[9px] font-medium">
                  {preset.badge}
                </span>
                <div className="text-xs font-semibold text-scholar-50 group-hover:text-accent">
                  {preset.title}
                </div>
                <p className="line-clamp-2 text-[10px] leading-4 text-scholar-400">{preset.desc}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Live Federated Visual Results */}
      {result && (
        <div className="flex flex-col gap-3 border-t border-scholar-700/70 pt-3.5" data-testid="federated-results">
          {/* Top Visual Summary & Cross-DB Hit Distribution Chart */}
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div className="flex flex-col justify-between gap-2.5 rounded-xl border border-scholar-700/70 bg-scholar-900/65 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-scholar-200">
                  关键词 <strong className="font-mono text-scholar-50">“{result.query}”</strong> 共命中{' '}
                  <strong className="text-accent">{result.totalHits}</strong> 条结构化记录
                  <span className="ml-2 text-[11px] text-scholar-400">
                    （显示 {filteredHits.length} 条 · {result.sources.filter(s => s.ok).length}/{result.sources.length} 库成功 · {result.durationMs}ms）
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex rounded-lg border border-scholar-700 bg-scholar-950 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setHitViewMode('cards')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                        hitViewMode === 'cards' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                      }`}
                    >
                      <LayoutGrid className="h-3 w-3" /> 卡片
                    </button>
                    <button
                      type="button"
                      onClick={() => setHitViewMode('gallery')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                        hitViewMode === 'gallery' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                      }`}
                    >
                      <ImageIcon className="h-3 w-3" /> 图谱视窗
                      {(result.visualGallery?.length || 0) > 0 && (
                        <span className="font-mono text-[10px] opacity-80">({result.visualGallery!.length})</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setHitViewMode('table')}
                      className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                        hitViewMode === 'table' ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                      }`}
                    >
                      <Table2 className="h-3 w-3" /> 对比表
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowBatchVisualizer(v => !v)}
                    className="btn-ghost !px-2.5 !py-1 text-[11px]"
                  >
                    <BarChart3 className="h-3.5 w-3.5 text-accent" />
                    {showBatchVisualizer ? '收起统计总览' : '统计总览'}
                  </button>
                  {onAskAi && (
                    <button
                      type="button"
                      onClick={() => {
                        const summaryRows = filteredHits.slice(0, 12).map(h =>
                          `- [${h.sourceName}/${h.dataType}] ${h.title}${h.subtitle ? ` (${h.subtitle})` : ''}: ${h.description.slice(0, 140)}${h.url ? ` (${h.url})` : ''}`,
                        ).join('\n');
                        onAskAi(
                          `我在生信数据检索中心查询了“${result.query}”（模式：${currentToolMeta.label}），共获得 ${result.totalHits} 条跨库结果。请结合以下主要条目做综合生物学解读、关联分析并给出后续研究建议：\n\n${summaryRows}`,
                        );
                      }}
                      className="btn-primary !px-2.5 !py-1 text-[11px]"
                    >
                      <MessageSquare className="h-3.5 w-3.5" /> AI 综合研判
                    </button>
                  )}
                </div>
              </div>

              {/* Per-source live health/latency chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {result.sources.map(src => (
                  <span
                    key={src.sourceId}
                    title={src.ok ? `${src.sourceName}: 命中 ${src.hitCount} 条 · ${src.durationMs}ms` : `${src.sourceName}: ${src.error || '不可达'}`}
                    className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-mono ${
                      src.ok
                        ? src.hitCount > 0
                          ? 'bio-pill-emerald'
                          : 'border-scholar-700 bg-scholar-800/70 text-scholar-400'
                        : 'border-red-500/30 bg-red-500/10 text-[var(--color-danger)]'
                    }`}
                  >
                    {src.ok ? <CheckCircle2 className="h-3 w-3 shrink-0" /> : <XCircle className="h-3 w-3 shrink-0" />}
                    <span>{src.sourceName}</span>
                    <span>({src.hitCount})</span>
                    <span className="opacity-70">{src.durationMs}ms</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Interactive SVG Hit Distribution Bar Chart */}
            <div className="rounded-xl border border-scholar-700/70 bg-scholar-900/65 p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] font-semibold text-scholar-200">
                <span className="flex items-center gap-1.5">
                  <BarChart3 className="h-3.5 w-3.5 text-accent" /> 各数据库命中分布
                </span>
                {result.facets.dataTypes.length > 0 && (
                  <span className="font-normal text-[10px] text-scholar-400">
                    {result.facets.dataTypes.length} 类实体
                  </span>
                )}
              </div>
              <div className="flex flex-col gap-1">
                {result.sources.map((src, idx) => {
                  const pct = src.hitCount > 0 ? Math.max(6, (src.hitCount / maxSourceHits) * 100) : 0;
                  return (
                    <div key={src.sourceId} className="flex items-center gap-2 text-[10px]">
                      <span className="w-24 shrink-0 truncate text-right text-scholar-300">{src.sourceName}</span>
                      <div className="h-3 flex-1 overflow-hidden rounded bg-scholar-800/80">
                        <svg className="h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 12" aria-hidden="true">
                          <rect
                            x="0"
                            y="0"
                            width={pct}
                            height="12"
                            rx="3"
                            fill={SOURCE_BAR_COLORS[idx % SOURCE_BAR_COLORS.length]}
                            fillOpacity="0.88"
                          />
                        </svg>
                      </div>
                      <span className="w-6 shrink-0 text-right font-mono tabular-nums text-scholar-200">
                        {src.hitCount}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Scientific Image Gallery, Interactive Portal Windows & Multi-Chart Analytics */}
          <BioVisualGallery
            query={result.query}
            visualGallery={result.visualGallery}
            portalLinks={result.portalLinks}
            analytics={result.analytics}
            onOpenWebPanel={onOpenWebPanel}
            onAskAi={onAskAi}
            expanded={hitViewMode === 'gallery'}
          />

          {/* Optional Batch DataResultVisualizer */}
          {showBatchVisualizer && (
            <DataResultVisualizer
              title={`跨库数据聚合视图 · ${result.query}`}
              subtitle={`${filteredHits.length} 条记录 · ${currentToolMeta.label}`}
              data={{
                query: result.query,
                total_hits: filteredHits.length,
                results: filteredHits.map(h => ({
                  title: h.title,
                  database: h.sourceName,
                  type: h.dataType,
                  species: h.species || '',
                  score: h.score,
                  subtitle: h.subtitle || '',
                  url: h.url || '',
                })),
              }}
              durationMs={result.durationMs}
              onAskAi={onAskAi}
              onOpenWebPanel={onOpenWebPanel}
            />
          )}

          {/* 2-Column Facets + Hit Stream (hidden in pure gallery-focus mode when visual assets exist) */}
          {(hitViewMode !== 'gallery' || !(result.visualGallery?.length || result.portalLinks?.length)) && (
          <div className="grid gap-4 md:grid-cols-[210px_minmax(0,1fr)]">
            {/* Left Facets Sidebar */}
            <aside className="flex flex-col gap-3 rounded-xl border border-scholar-700/70 bg-scholar-900/50 p-3 text-xs">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-scholar-100">
                  <Filter className="h-3.5 w-3.5 text-accent" /> 分面筛选
                </span>
                {(selectedDbs.length > 0 || selectedTypes.length > 0 || selectedSpecies.length > 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDbs([]);
                      setSelectedTypes([]);
                      setSelectedSpecies([]);
                    }}
                    className="text-[10px] text-accent hover:underline"
                  >
                    重置
                  </button>
                )}
              </div>

              {result.facets.databases.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-scholar-400">数据库</h3>
                  <div className="space-y-1">
                    {result.facets.databases.map(b => (
                      <label key={b.key} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-scholar-200 hover:text-scholar-50">
                        <input
                          type="checkbox"
                          checked={selectedDbs.includes(b.key)}
                          onChange={() => toggleFilter(selectedDbs, b.key, setSelectedDbs)}
                          className="accent-[var(--color-accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate">{b.key}</span>
                        <span className="font-mono text-[10px] text-scholar-400">{b.count}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {result.facets.dataTypes.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-scholar-400">数据类型</h3>
                  <div className="space-y-1">
                    {result.facets.dataTypes.map(b => (
                      <label key={b.key} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-scholar-200 hover:text-scholar-50">
                        <input
                          type="checkbox"
                          checked={selectedTypes.includes(b.key)}
                          onChange={() => toggleFilter(selectedTypes, b.key, setSelectedTypes)}
                          className="accent-[var(--color-accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate">{b.key}</span>
                        <span className="font-mono text-[10px] text-scholar-400">{b.count}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {result.facets.species.length > 0 && (
                <div>
                  <h3 className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-scholar-400">物种 / 分类</h3>
                  <div className="space-y-1">
                    {result.facets.species.map(b => (
                      <label key={b.key} className="flex cursor-pointer items-center gap-1.5 text-[11px] text-scholar-200 hover:text-scholar-50">
                        <input
                          type="checkbox"
                          checked={selectedSpecies.includes(b.key)}
                          onChange={() => toggleFilter(selectedSpecies, b.key, setSelectedSpecies)}
                          className="accent-[var(--color-accent)]"
                        />
                        <span className="min-w-0 flex-1 truncate italic">{b.key}</span>
                        <span className="font-mono text-[10px] text-scholar-400">{b.count}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </aside>

            {/* Right Hit Stream (Card View or Comparison Table View) */}
            <div className="flex flex-col gap-2">
              {filteredHits.length === 0 ? (
                <div className="rounded-xl border border-scholar-700/60 bg-scholar-900/40 py-10 text-center text-xs text-scholar-400">
                  没有符合当前筛选条件的记录；可尝试更换关键词或清除左侧分面筛选。
                </div>
              ) : hitViewMode === 'table' ? (
                <div className="overflow-x-auto rounded-xl border border-scholar-700/75 bg-scholar-900/65">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-scholar-700/70 bg-scholar-950/60 text-[11px] text-scholar-400">
                        <th className="px-3 py-2 font-medium">条目</th>
                        <th className="px-3 py-2 font-medium">类型</th>
                        <th className="px-3 py-2 font-medium">数据库</th>
                        <th className="px-3 py-2 font-medium">物种</th>
                        <th className="px-3 py-2 font-medium">摘要说明</th>
                        <th className="px-3 py-2 font-medium">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredHits.map(hit => {
                        const typeStyle = DATA_TYPE_COLORS[hit.dataType] || 'border-scholar-600 bg-scholar-800 text-scholar-200';
                        return (
                          <tr key={hit.id} className="border-b border-scholar-800/60 hover:bg-scholar-800/40">
                            <td className="max-w-[180px] px-3 py-2">
                              <div className="truncate font-semibold text-scholar-50" title={hit.title}>{hit.title}</div>
                              {hit.subtitle && <div className="truncate font-mono text-[10px] text-scholar-400">{hit.subtitle}</div>}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${typeStyle}`}>{hit.dataType}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-[11px] text-scholar-200">{hit.sourceName}</td>
                            <td className="max-w-[130px] truncate px-3 py-2 text-[11px] italic text-scholar-300">{hit.species || '—'}</td>
                            <td className="max-w-[260px] truncate px-3 py-2 text-[11px] text-scholar-300" title={hit.description}>{hit.description}</td>
                            <td className="whitespace-nowrap px-3 py-2">
                              <div className="flex items-center gap-2">
                                {hit.url && (
                                  <button type="button" onClick={() => openUrl(hit.url!, hit.title)} className="text-[11px] text-accent hover:underline">
                                    源页
                                  </button>
                                )}
                                {hit.raw !== undefined && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setHitViewMode('cards');
                                      setExpandedHitIds(prev => ({ ...prev, [hit.id]: true }));
                                    }}
                                    className="text-[11px] text-scholar-300 hover:text-scholar-50"
                                  >
                                    详情
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                filteredHits.map(hit => {
                  const isExpanded = !!expandedHitIds[hit.id];
                  const typeStyle = DATA_TYPE_COLORS[hit.dataType] || 'border-scholar-600 bg-scholar-800 text-scholar-200';
                  return (
                    <article
                      key={hit.id}
                      className="rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3 transition-colors hover:border-accent/40"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              {hit.url ? (
                                <button
                                  type="button"
                                  onClick={() => openUrl(hit.url!, hit.title)}
                                  className="inline-flex items-center gap-1 text-left text-xs font-semibold text-accent hover:underline"
                                >
                                  <span className="break-words">{highlightMatch(hit.title, result.query)}</span>
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                </button>
                              ) : (
                                <div className="text-xs font-semibold text-scholar-50">
                                  {highlightMatch(hit.title, result.query)}
                                </div>
                              )}
                              {hit.subtitle && (
                                <div className="mt-0.5 font-mono text-[10px] text-scholar-400">{hit.subtitle}</div>
                              )}
                            </div>

                            {hit.score !== undefined && (
                              <span className="shrink-0 rounded-md border border-accent/35 bg-accent/10 px-2 py-0.5 font-mono text-[10px] text-accent">
                                {hit.scoreLabel ? `${hit.scoreLabel}: ` : ''}{hit.score}
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${typeStyle}`}>
                              {hit.dataType}
                            </span>
                            <span className="rounded-full border border-scholar-700 bg-scholar-800/80 px-2 py-0.5 text-[10px] text-scholar-200">
                              {hit.sourceName}
                            </span>
                            {hit.species && (
                              <span className="rounded-full border border-scholar-700/70 bg-scholar-950/60 px-2 py-0.5 text-[10px] italic text-scholar-300">
                                {hit.species}
                              </span>
                            )}
                            {hit.tags.slice(0, 3).map(tag => (
                              <span key={tag} className="rounded bg-scholar-800/60 px-1.5 py-0.5 font-mono text-[10px] text-scholar-400">
                                {tag}
                              </span>
                            ))}
                          </div>

                          <p className="mt-1.5 text-xs leading-5 text-scholar-300">
                            {highlightMatch(hit.description, result.query)}
                          </p>
                        </div>

                        {hit.thumbnailUrl && !failedThumbIds[hit.id] && (
                          <button
                            type="button"
                            onClick={() => openUrl(hit.interactiveUrl || hit.url || hit.thumbnailUrl!, hit.title)}
                            title={hit.interactiveLabel || '查看科学图像与交互视窗'}
                            className="shrink-0 overflow-hidden rounded-lg border border-scholar-700/75 bg-white p-1 transition-transform hover:scale-[1.03]"
                          >
                            <img
                              src={hit.thumbnailUrl}
                              alt={hit.title}
                              loading="lazy"
                              onError={() => setFailedThumbIds(prev => ({ ...prev, [hit.id]: true }))}
                              className="h-20 w-24 object-contain"
                            />
                          </button>
                        )}
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-3 border-t border-scholar-800/70 pt-1.5 text-[11px]">
                        {hit.raw !== undefined && (
                          <button
                            type="button"
                            onClick={() => setExpandedHitIds(prev => ({ ...prev, [hit.id]: !prev[hit.id] }))}
                            className="inline-flex items-center gap-1 text-scholar-300 hover:text-scholar-50"
                          >
                            {isExpanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                            {isExpanded ? '收起可视化详情' : '可视化详情'}
                          </button>
                        )}
                        {hit.interactiveUrl && (
                          <button
                            type="button"
                            onClick={() => openUrl(hit.interactiveUrl!, hit.title)}
                            className="inline-flex items-center gap-1 font-medium text-emerald-400 hover:underline"
                          >
                            <Sparkles className="h-3 w-3" /> {hit.interactiveLabel || '交互视窗'}
                          </button>
                        )}
                        {hit.url && (
                          <button
                            type="button"
                            onClick={() => openUrl(hit.url!, hit.title)}
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            <Globe className="h-3 w-3" /> 侧边打开源记录
                          </button>
                        )}
                        {onAskAi && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskAi(
                                `请帮我深度解读以下来自 ${hit.sourceName} 的记录「${hit.title}」(${hit.subtitle || ''})，并说明其生物学功能、相关通路与研究价值：\n\n\`\`\`json\n${JSON.stringify(hit.raw ?? hit, null, 2).slice(0, 3200)}\n\`\`\``,
                              )
                            }
                            className="inline-flex items-center gap-1 text-accent hover:underline"
                          >
                            <MessageSquare className="h-3 w-3" /> 问 AI
                          </button>
                        )}
                      </div>

                      {isExpanded && hit.raw !== undefined && (
                        <div className="mt-2">
                          <DataResultVisualizer
                            compact
                            title={`${hit.sourceName} · ${hit.title}`}
                            data={hit.raw}
                            sourceUrl={hit.url}
                            onAskAi={onAskAi}
                            onOpenWebPanel={onOpenWebPanel}
                          />
                        </div>
                      )}
                    </article>
                  );
                })
              )}
            </div>
          </div>
          )}
        </div>
      )}
    </section>
  );
}
