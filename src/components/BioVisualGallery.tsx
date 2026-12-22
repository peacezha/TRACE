// Scientific Visual Gallery, Zoomable Lightbox, Interactive Portal Launchers &
// Multi-Dimensional Bioinformatics Analytics Dashboard for TRACE Lab BioHub.

import { useWorkflowLocale, useWorkflowText } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FlaskConical,
  Globe,
  Image as ImageIcon,
  Maximize2,
  MessageSquare,
  Microscope,
  RotateCcw,
  Sparkles,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import type { FederatedVisualKind, FederatedVisualAsset, FederatedPortalWindow, FederatedAnalytics } from '../../shared/federatedSearch';
export type { FederatedVisualKind, FederatedVisualAsset, FederatedPortalWindow, FederatedAnalytics } from '../../shared/federatedSearch';

export function proxyBioImageUrl(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.startsWith('/api/webapis/image-proxy')) return rawUrl;
  return `/api/webapis/image-proxy?url=${encodeURIComponent(rawUrl)}`;
}

const VISUAL_KIND_META: Record<FederatedVisualKind, { label: string; pillClass: string }> = {
  structure_3d: { label: '3D 结构', pillClass: 'bio-pill-violet' },
  ppi_network: { label: '蛋白互作', pillClass: 'bio-pill-emerald' },
  pathway_map: { label: '通路图谱', pillClass: 'bio-pill-sky' },
  compound_2d: { label: '分子结构', pillClass: 'bio-pill-amber' },
  go_dag: { label: 'GO 本体', pillClass: 'bio-pill-teal' },
  alphafold_pae: { label: 'PAE 矩阵', pillClass: 'bio-pill-fuchsia' },
};

const ALL_KINDS: FederatedVisualKind[] = [
  'structure_3d',
  'ppi_network',
  'pathway_map',
  'compound_2d',
  'go_dag',
  'alphafold_pae',
];

export interface BioVisualGalleryProps {
  query: string;
  visualGallery?: FederatedVisualAsset[];
  portalLinks?: FederatedPortalWindow[];
  analytics?: FederatedAnalytics;
  onOpenWebPanel?: (url: string, title?: string) => void;
  onAskAi?: (prompt: string) => void;
  /** When true, emphasizes larger gallery cards (used in "图像画廊" mode). */
  expanded?: boolean;
}

const EMPTY_VISUAL_GALLERY: FederatedVisualAsset[] = [];
const EMPTY_PORTAL_LINKS: FederatedPortalWindow[] = [];

export default function BioVisualGallery({
  query,
  visualGallery = EMPTY_VISUAL_GALLERY,
  portalLinks = EMPTY_PORTAL_LINKS,
  analytics,
  onOpenWebPanel,
  onAskAi,
  expanded = false,
}: BioVisualGalleryProps) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [selectedKind, setSelectedKind] = useState<'all' | FederatedVisualKind>('all');
  // Track images that fell back from proxy -> direct URL, and images that completely failed
  const [fallbackIds, setFallbackIds] = useState<Record<string, boolean>>({});
  const [failedIds, setFailedIds] = useState<Record<string, boolean>>({});
  const [loadedIds, setLoadedIds] = useState<Record<string, boolean>>({});
  const [lightboxAsset, setLightboxAsset] = useState<FederatedVisualAsset | null>(null);
  const [zoom, setZoom] = useState(1);
  const [hoveredCompoundId, setHoveredCompoundId] = useState<string | null>(null);

  const galleryKey = `${query}|${visualGallery.map(a => a.id).join(',')}`;

  // Reset image status only when query or gallery asset IDs actually change
  useEffect(() => {
    setSelectedKind('all');
    setFallbackIds({});
    setFailedIds({});
    setLoadedIds({});
    setLightboxAsset(null);
    setZoom(1);
    setHoveredCompoundId(null);
  }, [galleryKey]);

  // Escape key closes lightbox
  useEffect(() => {
    if (!lightboxAsset) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxAsset(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxAsset]);

  const openUrl = (url: string, title?: string) => {
    if (onOpenWebPanel) onOpenWebPanel(url, title);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  const resolveImgSrc = (asset: FederatedVisualAsset) =>
    fallbackIds[asset.id] ? asset.directImageUrl : asset.imageUrl || proxyBioImageUrl(asset.directImageUrl);

  const handleImgError = (asset: FederatedVisualAsset) => {
    if (!fallbackIds[asset.id] && asset.directImageUrl && asset.directImageUrl !== asset.imageUrl) {
      setFallbackIds(prev => ({ ...prev, [asset.id]: true }));
    } else {
      setFailedIds(prev => ({ ...prev, [asset.id]: true }));
    }
  };

  const visibleAssets = useMemo(
    () => visualGallery.filter(a => !failedIds[a.id]),
    [visualGallery, failedIds],
  );

  const kindCounts = useMemo(() => {
    const counts: Partial<Record<FederatedVisualKind, number>> = {};
    for (const a of visibleAssets) {
      counts[a.kind] = (counts[a.kind] || 0) + 1;
    }
    return counts;
  }, [visibleAssets]);

  const filteredAssets = useMemo(() => {
    if (selectedKind === 'all') return visibleAssets;
    return visibleAssets.filter(a => a.kind === selectedKind);
  }, [visibleAssets, selectedKind]);

  const hasTimeline = Boolean(analytics && analytics.publicationTimeline.length > 0);
  const rankedPapers = analytics?.topCitedPapers.filter(p => p.citations > 0).slice(0, 4) ?? [];
  const hasTopCited = rankedPapers.length > 0;
  const scatterCompounds = useMemo(
    () => (analytics?.compoundProperties || []).filter(c => typeof c.mw === 'number' && typeof c.logP === 'number'),
    [analytics],
  );
  const hasProteinChart = Boolean(analytics && analytics.proteinLengths.length > 0);
  const hasAnyAnalytics = hasTimeline || hasTopCited || scatterCompounds.length > 0 || hasProteinChart;

  if (visibleAssets.length === 0 && portalLinks.length === 0 && !hasAnyAnalytics) {
    return null;
  }

  const activeCompound = hoveredCompoundId
    ? scatterCompounds.find(c => c.id === hoveredCompoundId) ?? scatterCompounds[0]
    : scatterCompounds[0];

  return (
    <div className="flex flex-col gap-3" data-testid="bio-visual-gallery">
      {/* 1. Interactive Visual Portal Window Launchers */}
      {portalLinks.length > 0 && (
        <div
          className="rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3"
          data-testid="bio-portal-launchers"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
              <Globe className="h-3.5 w-3.5 text-accent" />
              <span>权威交互式可视化视窗</span>
              <span className="rounded-full border border-scholar-700 bg-scholar-800/80 px-1.5 py-0.5 font-mono text-[10px] font-normal text-scholar-300">
                {portalLinks.length} 个交互入口
              </span>
            </div>
            <span className="text-[10px] text-scholar-400">
              点击在工作台侧边视窗中直接加载 3D 分子 / 互作网 / 通路图 / 基因组轨道
            </span>
          </div>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
            {portalLinks.map(portal => (
              <button
                key={portal.id}
                type="button"
                onClick={() => openUrl(portal.url, portal.label)}
                className="group flex flex-col items-start gap-1 rounded-lg border border-scholar-700/75 bg-scholar-950/60 px-2.5 py-2 text-left transition-all hover:border-accent/55 hover:bg-accent/10"
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span className="rounded border bio-pill-sky px-1.5 py-0.5 text-[9px] font-medium">
                    {portal.category}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0 text-scholar-400 transition-colors group-hover:text-accent" />
                </div>
                <div className="w-full truncate text-[11px] font-semibold text-scholar-50 group-hover:text-accent">
                  {portal.label}
                </div>
                <p className="line-clamp-1 text-[10px] text-scholar-400">{portal.description}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2. External Scientific Image Gallery (RCSB / STRING / KEGG / Reactome / PubChem / ChEMBL / QuickGO / AlphaFold PAE) */}
      {visibleAssets.length > 0 && (
        <div
          className="rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3"
          data-testid="bio-image-gallery-section"
        >
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
              <ImageIcon className="h-3.5 w-3.5 text-accent" />
              <span>跨库科学图谱与结构画廊</span>
              <span className="rounded-full border bio-pill-emerald px-1.5 py-0.5 font-mono text-[10px] font-normal">
                {visibleAssets.length} 幅实时图源
              </span>
            </div>

            {/* Kind Filter Chips */}
            <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="图谱分类筛选">
              <button
                type="button"
                role="tab"
                aria-selected={selectedKind === 'all'}
                onClick={() => setSelectedKind('all')}
                className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                  selectedKind === 'all'
                    ? 'border-accent/50 bg-accent/18 font-medium text-scholar-50'
                    : 'border-scholar-700 bg-scholar-950/60 text-scholar-400 hover:text-scholar-200'
                }`}
              >
                全部 ({visibleAssets.length})
              </button>
              {ALL_KINDS.filter(k => (kindCounts[k] || 0) > 0).map(kind => (
                <button
                  key={kind}
                  type="button"
                  role="tab"
                  aria-selected={selectedKind === kind}
                  onClick={() => setSelectedKind(kind)}
                  className={`rounded-full border px-2 py-0.5 text-[10px] transition-colors ${
                    selectedKind === kind
                      ? 'border-accent/50 bg-accent/18 font-medium text-scholar-50'
                      : 'border-scholar-700 bg-scholar-950/60 text-scholar-400 hover:text-scholar-200'
                  }`}
                >
                  {VISUAL_KIND_META[kind].label} ({kindCounts[kind]})
                </button>
              ))}
            </div>
          </div>

          <div
            className={`grid gap-2.5 ${
              expanded
                ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-4'
            }`}
          >
            {filteredAssets.map(asset => {
              const kindMeta = VISUAL_KIND_META[asset.kind];
              const isLoaded = Boolean(loadedIds[asset.id]);
              const imgSrc = resolveImgSrc(asset);
              return (
                <figure
                  key={asset.id}
                  data-testid={`bio-visual-card-${asset.kind}`}
                  className="group flex flex-col overflow-hidden rounded-xl border border-scholar-700/75 bg-scholar-950/75 transition-all hover:border-accent/50"
                >
                  {/* Crisp White Scientific Plate for Dark & Light Mode Legibility */}
                  <div
                    className={`relative flex items-center justify-center overflow-hidden bg-white p-2 cursor-zoom-in ${
                      expanded ? 'h-56' : 'h-40'
                    }`}
                    onClick={() => {
                      setZoom(1);
                      setLightboxAsset(asset);
                    }}
                  >
                    {!isLoaded && (
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-100/90 text-[10px] text-slate-500 animate-pulse">
                        加载 {asset.sourceName} 图谱…
                      </div>
                    )}
                    <img
                      src={imgSrc}
                      alt={asset.title}
                      loading="lazy"
                      onLoad={() => setLoadedIds(prev => ({ ...prev, [asset.id]: true }))}
                      onError={() => handleImgError(asset)}
                      className="max-h-full max-w-full object-contain transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                    <span
                      className={`absolute left-2 top-2 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold shadow-sm backdrop-blur-sm ${kindMeta.pillClass}`}
                    >
                      {kindMeta.label}
                    </span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        setZoom(1);
                        setLightboxAsset(asset);
                      }}
                      title="高清放大查看"
                      className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-md bg-slate-900/75 text-white opacity-80 transition-opacity hover:bg-slate-900 hover:opacity-100"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>

                  {/* Card Caption & Actions */}
                  <figcaption className="flex flex-1 flex-col justify-between gap-2 p-2.5">
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-semibold text-scholar-50" title={asset.title}>
                        {asset.title}
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-scholar-400" title={asset.subtitle}>
                        {asset.subtitle}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-scholar-800/70 pt-1.5 text-[10px]">
                      <span className="font-mono text-scholar-400">{asset.sourceName}</span>
                      <div className="flex items-center gap-2">
                        {asset.interactiveUrl && (
                          <button
                            type="button"
                            onClick={() => openUrl(asset.interactiveUrl!, asset.title)}
                            className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                          >
                            <Globe className="h-3 w-3" /> 交互视窗
                          </button>
                        )}
                        <a
                          href={imgSrc}
                          download={`${asset.id.replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-0.5 text-scholar-300 hover:text-scholar-50"
                          title="下载科学图片"
                        >
                          <Download className="h-3 w-3" />
                        </a>
                        {onAskAi && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskAi(
                                `请帮我深度解读这张来自 ${asset.sourceName} 的「${asset.title}」(${asset.subtitle}) 科学图谱（来源链接：${asset.interactiveUrl || asset.directImageUrl}），说明关键生物学结构/通路节点及其实验意义。`,
                              )
                            }
                            className="inline-flex items-center gap-0.5 text-scholar-300 hover:text-accent"
                            title="发送给 AI 解读"
                          >
                            <MessageSquare className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. Multi-Dimensional Scientific Analytics Dashboard */}
      {hasAnyAnalytics && (
        <div
          className="grid gap-3 lg:grid-cols-2"
          data-testid="bio-analytics-dashboard"
        >
          {/* 3A. Publication Timeline + Top Cited Papers */}
          {(hasTimeline || hasTopCited) && analytics && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
                  <BookOpen className="h-3.5 w-3.5 text-accent" />
                  <span>检索样本 · 文献产出趋势与高被引排行</span>
                </div>
                {hasTimeline && (
                  <span className="shrink-0 text-[11px] text-scholar-200">
                    图中 {analytics.publicationTimeline.reduce((sum, row) => sum + row.count, 0)} 篇 · {analytics.publicationTimeline.length} 个年份
                  </span>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-scholar-200">
                {hasTimeline && '蓝柱为各发表年份的去重篇数，橙点为这些文献的累计被引数。缺少年份的文献不入图。'}
                {analytics.publicationTimeline.length === 12 && '图中最多展示最近 12 个有记录的年份。'}
                每篇取各库报告的最高被引数，缺失值不计。
              </p>

              {hasTimeline && (() => {
                const rows = analytics.publicationTimeline;
                const maxCount = Math.max(...rows.map(r => r.count), 1);
                const maxCites = Math.max(...rows.map(r => r.citations), 1);
                const chartW = 420;
                const chartH = 128;
                const padL = 28;
                const padR = 14;
                const padT = 14;
                const padB = 24;
                const plotW = chartW - padL - padR;
                const plotH = chartH - padT - padB;
                const step = plotW / Math.max(rows.length, 1);
                const barW = Math.min(28, Math.max(10, step * 0.56));
                const citePath = rows
                  .map((r, i) => {
                    const cx = padL + i * step + step / 2;
                    const cy = padT + plotH - (r.citations / maxCites) * plotH;
                    return `${i === 0 ? 'M' : 'L'} ${cx.toFixed(1)} ${cy.toFixed(1)}`;
                  })
                  .join(' ');
                return (
                  <svg
                    viewBox={`0 0 ${chartW} ${chartH}`}
                    className="h-32 w-full"
                    role="img"
                    aria-label={t('文献发表年份与被引趋势图')}
                  >
                    {/* Gridlines */}
                    {[0, 0.5, 1].map(t => {
                      const y = padT + plotH * (1 - t);
                      return (
                        <line
                          key={t}
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="rgb(var(--line-rgb) / 0.25)"
                          strokeDasharray="3 3"
                        />
                      );
                    })}
                    {/* Count Bars */}
                    {rows.map((r, i) => {
                      const bh = Math.max(4, (r.count / maxCount) * plotH);
                      const bx = padL + i * step + (step - barW) / 2;
                      const by = padT + plotH - bh;
                      return (
                        <g key={r.year}>
                          <rect
                            x={bx}
                            y={by}
                            width={barW}
                            height={bh}
                            rx={3}
                            fill="#0284c7"
                            fillOpacity={0.78}
                          >
                            <title>{english ? `${r.year} · ${r.count} papers · ${r.citations.toLocaleString()} known citations` : `${r.year} 年发表 ${r.count} 篇 · 已知被引合计 ${r.citations.toLocaleString()} 次`}</title>
                          </rect>
                          <text
                            x={bx + barW / 2}
                            y={chartH - 7}
                            textAnchor="middle"
                            className="fill-[var(--color-scholar-400)] font-mono text-[9px]"
                          >
                            {r.year}
                          </text>
                        </g>
                      );
                    })}
                    {/* Citation Trend Polyline */}
                    {rows.length > 1 && maxCites > 0 && (
                      <path
                        d={citePath}
                        fill="none"
                        stroke="#d97706"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    )}
                    {rows.map((r, i) => {
                      const cx = padL + i * step + step / 2;
                      const cy = padT + plotH - (r.citations / maxCites) * plotH;
                      return (
                        <circle key={`dot-${r.year}`} cx={cx} cy={cy} r={3.2} fill="#f59e0b" stroke="#fff" strokeWidth={1}>
                          <title>{english ? `${r.citations.toLocaleString()} citations of papers published in ${r.year}` : `${r.year} 年发表的文献累计被引 ${r.citations.toLocaleString()} 次`}</title>
                        </circle>
                      );
                    })}
                  </svg>
                );
              })()}

              {hasTopCited && (
                <div className="space-y-1.5 border-t border-scholar-800/70 pt-2">
                  <p className="text-[11px] font-medium text-scholar-100">被引排行 · 前 {rankedPapers.length} 篇</p>
                  {rankedPapers.map((paper, idx) => {
                    const maxCite = Math.max(rankedPapers[0].citations, 1);
                    const pct = Math.max(6, (paper.citations / maxCite) * 100);
                    return (
                      <div key={`${paper.title}-${idx}`} className="flex flex-col gap-0.5 text-[10px]">
                        <div className="flex items-center justify-between gap-2">
                          {paper.url ? (
                            <button
                              type="button"
                              onClick={() => openUrl(paper.url!, paper.title)}
                              className="min-w-0 flex-1 truncate text-left text-scholar-200 hover:text-accent hover:underline"
                              data-user-content="true" title={paper.title}
                            >
                              {paper.title}
                            </button>
                          ) : (
                            <span data-user-content="true" className="min-w-0 flex-1 truncate text-scholar-200">{paper.title}</span>
                          )}
                          <span className="shrink-0 font-mono text-scholar-100">
                            {paper.citations.toLocaleString()} 次
                          </span>
                        </div>
                        <span className="text-scholar-200">{paper.source} · {paper.year === '—' ? '发表年份未知' : english ? paper.year : `${paper.year} 年`}</span>
                        <div className="h-1.5 w-full overflow-hidden rounded bg-scholar-800/80">
                          <div className="h-full rounded bg-amber-500/80" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 3B. Compound Chemical Space Scatter Plot (MW vs LogP with Lipinski Ro5 Box) */}
          {scatterCompounds.length > 0 && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
                  <FlaskConical className="h-3.5 w-3.5 text-accent" />
                  <span>化合物化学空间分布 (MW vs LogP)</span>
                </div>
                <span className="rounded-full border bio-pill-emerald px-2 py-0.5 text-[10px]">
                  绿区：Lipinski 成药空间
                </span>
              </div>

              {(() => {
                const maxMw = Math.max(620, ...scatterCompounds.map(c => (c.mw || 0) * 1.15));
                const minLogP = Math.min(-2, ...scatterCompounds.map(c => (c.logP ?? 0) - 1));
                const maxLogP = Math.max(6.5, ...scatterCompounds.map(c => (c.logP ?? 0) + 1));
                const w = 420;
                const h = 156;
                const padL = 36;
                const padR = 16;
                const padT = 14;
                const padB = 26;
                const pw = w - padL - padR;
                const ph = h - padT - padB;
                const sx = (mw: number) => padL + Math.min(1, Math.max(0, mw / maxMw)) * pw;
                const sy = (lp: number) => padT + (1 - (lp - minLogP) / Math.max(maxLogP - minLogP, 1)) * ph;

                const ro5X2 = sx(500);
                const ro5Y1 = sy(5);
                const ro5Y2 = padT + ph;

                return (
                  <svg
                    viewBox={`0 0 ${w} ${h}`}
                    className="h-40 w-full"
                    role="img"
                    aria-label={t('化合物分子量与脂水分配系数散点图')}
                  >
                    {/* Lipinski Rule-of-5 Drug-like quadrant */}
                    <rect
                      x={padL}
                      y={ro5Y1}
                      width={Math.max(0, ro5X2 - padL)}
                      height={Math.max(0, ro5Y2 - ro5Y1)}
                      fill="#10b981"
                      fillOpacity={0.12}
                      stroke="#10b981"
                      strokeOpacity={0.45}
                      strokeDasharray="4 3"
                    />
                    <text x={padL + 6} y={ro5Y1 + 12} className="fill-emerald-400 font-mono text-[8.5px]">
                      Ro5 (MW≤500, LogP≤5)
                    </text>

                    {/* Axes */}
                    <line x1={padL} y1={padT + ph} x2={w - padR} y2={padT + ph} stroke="rgb(var(--line-rgb) / 0.5)" />
                    <line x1={padL} y1={padT} x2={padL} y2={padT + ph} stroke="rgb(var(--line-rgb) / 0.5)" />

                    {/* Axis Labels */}
                    <text x={w / 2} y={h - 6} textAnchor="middle" className="fill-[var(--color-scholar-400)] font-mono text-[9px]">
                      {t('分子量 MW (Da)')}
                    </text>
                    <text
                      x={12}
                      y={h / 2}
                      textAnchor="middle"
                      transform={`rotate(-90 12 ${h / 2})`}
                      className="fill-[var(--color-scholar-400)] font-mono text-[9px]"
                    >
                      LogP
                    </text>

                    {/* Points */}
                    {scatterCompounds.map(c => {
                      const cx = sx(c.mw!);
                      const cy = sy(c.logP!);
                      const ro5Ok = c.mw! <= 500 && c.logP! <= 5;
                      const isSel = activeCompound?.id === c.id;
                      return (
                        <g
                          key={c.id}
                          className="cursor-pointer"
                          onMouseEnter={() => setHoveredCompoundId(c.id)}
                          onClick={() => {
                            setHoveredCompoundId(c.id);
                            if (c.url) openUrl(c.url, c.name);
                          }}
                        >
                          <circle
                            cx={cx}
                            cy={cy}
                            r={isSel ? 6.5 : 4.8}
                            fill={ro5Ok ? '#10b981' : '#f59e0b'}
                            fillOpacity={isSel ? 1 : 0.85}
                            stroke={isSel ? '#fff' : 'rgba(15,23,42,0.5)'}
                            strokeWidth={isSel ? 2 : 1}
                          >
                            <title>{`${c.name} (${c.id}): MW=${c.mw}, LogP=${c.logP}`}</title>
                          </circle>
                        </g>
                      );
                    })}
                  </svg>
                );
              })()}

              {activeCompound && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-scholar-700/70 bg-scholar-950/65 px-2.5 py-1.5 text-[11px]">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold text-scholar-100">{activeCompound.name}</div>
                    <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-scholar-400">
                      <span>{activeCompound.id}</span>
                      {activeCompound.formula && <span>{activeCompound.formula}</span>}
                      <span>MW {activeCompound.mw}</span>
                      <span>LogP {activeCompound.logP}</span>
                      {activeCompound.maxPhase !== undefined && activeCompound.maxPhase > 0 && (
                        <span className="text-emerald-400">Phase {activeCompound.maxPhase}</span>
                      )}
                    </div>
                  </div>
                  {activeCompound.url && (
                    <button
                      type="button"
                      onClick={() => openUrl(activeCompound.url!, activeCompound.name)}
                      className="shrink-0 text-[10px] text-accent hover:underline"
                    >
                      详情
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3C. Protein Sequence Length & PDB Structure Coverage */}
          {hasProteinChart && analytics && (
            <div className="flex flex-col gap-2 rounded-xl border border-scholar-700/75 bg-scholar-900/65 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
                  <Microscope className="h-3.5 w-3.5 text-accent" />
                  <span>蛋白序列长度与 PDB 晶体结构覆盖</span>
                </div>
                <span className="text-[10px] text-scholar-400">
                  {analytics.proteinLengths.length} 条 UniProt 记录
                </span>
              </div>
              <div className="space-y-1.5">
                {(() => {
                  const maxLen = Math.max(...analytics.proteinLengths.map(p => p.length), 1);
                  return analytics.proteinLengths.slice(0, 6).map(p => {
                    const pct = Math.max(8, (p.length / maxLen) * 100);
                    return (
                      <div key={p.accession} className="flex items-center gap-2 text-[10px]">
                        <button
                          type="button"
                          onClick={() => p.url && openUrl(p.url, `${p.accession} · ${p.name}`)}
                          className="w-20 shrink-0 truncate text-right font-mono text-accent hover:underline"
                          title={p.name}
                        >
                          {p.accession}
                        </button>
                        <div className="relative h-4 flex-1 overflow-hidden rounded bg-scholar-800/80">
                          <div
                            className="h-full rounded transition-all"
                            style={{
                              width: `${pct}%`,
                              background: p.reviewed ? 'linear-gradient(90deg, #059669, #0284c7)' : '#64748b',
                            }}
                          />
                        </div>
                        <span className="w-16 shrink-0 text-right font-mono text-scholar-200">
                          {p.length.toLocaleString()} aa
                        </span>
                        <span
                          className={`w-14 shrink-0 rounded px-1 py-0.5 text-center font-mono text-[9px] ${
                            p.pdbCount > 0 ? 'bio-pill-violet border' : 'bg-scholar-800/70 text-scholar-500'
                          }`}
                        >
                          {p.pdbCount > 0 ? `${p.pdbCount} PDB` : '无 PDB'}
                        </span>
                      </div>
                    );
                  });
                })()}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. Zoomable Scientific Lightbox Modal */}
      {lightboxAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label={lightboxAsset.title}
          data-testid="bio-visual-lightbox"
          onClick={() => setLightboxAsset(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-scholar-700 bg-scholar-950 shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            {/* Lightbox Header */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-scholar-800 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${VISUAL_KIND_META[lightboxAsset.kind].pillClass}`}>
                    {VISUAL_KIND_META[lightboxAsset.kind].label}
                  </span>
                  <h3 className="truncate text-sm font-semibold text-scholar-50">{lightboxAsset.title}</h3>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-scholar-400">
                  {lightboxAsset.sourceName} · {lightboxAsset.subtitle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.max(0.5, Math.round((z - 0.25) * 100) / 100))}
                  className="btn-ghost !px-2 !py-1 text-xs"
                  title="缩小"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <span className="min-w-[44px] text-center font-mono text-[11px] text-scholar-200">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom(z => Math.min(3, Math.round((z + 0.25) * 100) / 100))}
                  className="btn-ghost !px-2 !py-1 text-xs"
                  title="放大"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="btn-ghost !px-2 !py-1 text-xs"
                  title="重置缩放"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
                {lightboxAsset.interactiveUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      openUrl(lightboxAsset.interactiveUrl!, lightboxAsset.title);
                      setLightboxAsset(null);
                    }}
                    className="btn-primary !px-2.5 !py-1 text-xs"
                  >
                    <Globe className="h-3.5 w-3.5" /> {lightboxAsset.interactiveLabel || '打开交互视窗'}
                  </button>
                )}
                <a
                  href={resolveImgSrc(lightboxAsset)}
                  download={`${lightboxAsset.id.replace(/[^a-zA-Z0-9_-]+/g, '_')}.png`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-ghost !px-2.5 !py-1 text-xs"
                >
                  <Download className="h-3.5 w-3.5" /> 下载
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxAsset(null)}
                  className="btn-ghost !px-2 !py-1 text-xs"
                  aria-label="关闭大图预览"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Lightbox Canvas */}
            <div className="flex-1 overflow-auto bg-white p-6">
              <div className="flex min-h-[340px] items-center justify-center">
                <img
                  src={resolveImgSrc(lightboxAsset)}
                  alt={lightboxAsset.title}
                  style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                  className="max-h-[68vh] max-w-full object-contain transition-transform duration-150"
                />
              </div>
            </div>

            {/* Lightbox Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-scholar-800 bg-scholar-900/70 px-4 py-2 text-[11px] text-scholar-400">
              <div className="flex flex-wrap items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                <span>数据来源：{lightboxAsset.sourceName}</span>
                {lightboxAsset.tags?.map(t => (
                  <span key={t} className="rounded bg-scholar-800 px-1.5 py-0.5 font-mono text-[10px] text-scholar-300">
                    {t}
                  </span>
                ))}
              </div>
              {onAskAi && (
                <button
                  type="button"
                  onClick={() => {
                    onAskAi(
                      `请结合图谱「${lightboxAsset.title}」（${lightboxAsset.sourceName} · ${lightboxAsset.subtitle}，链接：${lightboxAsset.interactiveUrl || lightboxAsset.directImageUrl}）分析其中关键结构、互作关系或通路机制。`,
                    );
                    setLightboxAsset(null);
                  }}
                  className="inline-flex items-center gap-1 text-accent hover:underline"
                >
                  <MessageSquare className="h-3.5 w-3.5" /> 让 AI 解读此图谱
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
