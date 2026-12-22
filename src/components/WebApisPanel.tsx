// 网络数据资源面板：浏览后端注册的公共生信数据库/网站 API。
// 目录挂载时一次性加载（GET /api/webapis，探针为后端 10 分钟缓存，不触发真实探测）；
// 卡片展开端点列表时按需取单服务详情（参数说明只在详情接口里，避免 55 个服务一次性拉全量）；
// 「全部测试」走 POST /api/webapis/probe 全量探针（并发 6，约 20–60s），结果合并进状态灯。
// 探针结果不做自动轮询，只随手动测试更新。

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  Layers,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Play,
  Plug,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  WEB_API_SPECIES_META,
  WEB_API_SPECIES_ORDER,
  type WebApiSpeciesId,
} from '../../shared/webApiSpecies';
import { useWorkflowLocale, useWorkflowText } from '../i18n';
import McpExplorer from './McpExplorer';
import DataResultVisualizer from './DataResultVisualizer';
import BioFederatedHub from './BioFederatedHub';

/** 与后端 server/webapis/health.ts 的缓存周期一致：超过视为过期，状态灯回退为“未测试” */
const PROBE_TTL_MS = 10 * 60_000;

type WebApiCategory =
  | 'genes-genomes'
  | 'proteins'
  | 'pathways'
  | 'compounds'
  | 'variants'
  | 'expression'
  | 'literature'
  | 'taxonomy'
  | 'plants'
  | 'microbes';

interface CatalogEndpoint {
  id: string;
  name: string;
  method: 'GET' | 'POST';
  path: string;
}

interface ProbeState {
  ok: boolean;
  status?: number;
  durationMs?: number;
  error?: string;
}

interface CatalogService {
  id: string;
  name: string;
  category: WebApiCategory;
  categoryLabel: { zh: string; en: string };
  species?: WebApiSpeciesId[];
  description: string;
  homepage: string;
  docsUrl: string;
  authNote?: string;
  endpointCount: number;
  endpoints: CatalogEndpoint[];
  probe: ProbeState | null;
}

interface CatalogResponse {
  total: number;
  categories: Record<string, { count: number; label: { zh: string; en: string } }>;
  speciesGroups?: Record<string, { count: number; meta: (typeof WEB_API_SPECIES_META)[WebApiSpeciesId] }>;
  speciesOrder?: WebApiSpeciesId[];
  probeCache: { at: number; ttlMs: number } | null;
  services: CatalogService[];
}

const SPECIES_ACCENT_STYLES: Record<string, string> = {
  amber: 'border-amber-500/40 bg-amber-500/12 text-amber-300',
  emerald: 'border-emerald-500/40 bg-emerald-500/12 text-emerald-300',
  lime: 'border-lime-500/40 bg-lime-500/12 text-lime-300',
  teal: 'border-teal-500/40 bg-teal-500/12 text-teal-300',
  sky: 'border-sky-500/40 bg-sky-500/12 text-sky-300',
  indigo: 'border-indigo-500/40 bg-indigo-500/12 text-indigo-300',
  orange: 'border-orange-500/40 bg-orange-500/12 text-orange-300',
  purple: 'border-purple-500/40 bg-purple-500/12 text-purple-300',
  slate: 'border-scholar-600 bg-scholar-800/80 text-scholar-200',
};

interface DetailParam {
  name: string;
  required?: boolean;
  description: string;
  in?: 'path' | 'query' | 'body';
}

interface DetailEndpoint extends CatalogEndpoint {
  description: string;
  params?: DetailParam[];
}

/** GET /api/webapis/:id 的响应：详情端点含参数说明；probe 为探针定义（含默认参数） */
interface ServiceDetail {
  id: string;
  baseUrl: string;
  endpoints: DetailEndpoint[];
  probe?: { endpoint: string; params?: Record<string, string> };
}

interface InvokeSuccess {
  ok: true;
  url: string;
  status: number;
  durationMs: number;
  contentType: string;
  data?: unknown;
  text?: string;
  truncated: boolean;
}

interface InvokeFailure {
  ok: false;
  status?: number;
  durationMs?: number;
  error: { code: string; message: string };
}

type InvokeResult = InvokeSuccess | InvokeFailure;

type StatusLevel = 'ok' | 'fail' | 'unknown';

/** 状态灯语义：绿=最近探测可用；红=探测失败；黄=未测试或缓存已过期（超过 10 分钟） */
function statusOf(probe: ProbeState | undefined, stale: boolean): StatusLevel {
  if (!probe || stale) return 'unknown';
  return probe.ok ? 'ok' : 'fail';
}

export default function WebApisPanel({
  onAskAi,
  onOpenFigure,
  onOpenWebPanel,
}: {
  onAskAi?: (text: string) => void;
  onOpenFigure?: (id: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
}) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [activeTab, setActiveTab] = useState<'apis' | 'mcp'>('apis');
  const [mcpPresetId, setMcpPresetId] = useState<string | undefined>(undefined);
  const [catalog, setCatalog] = useState<CatalogResponse | null>(null);
  const [catalogError, setCatalogError] = useState('');
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [search, setSearch] = useState('');
  const [activeSpecies, setActiveSpecies] = useState<WebApiSpeciesId | 'all'>('all');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [groupBySpecies, setGroupBySpecies] = useState(false);
  const [probes, setProbes] = useState<Record<string, ProbeState>>({});
  const [probedAt, setProbedAt] = useState<number | null>(null);
  const probeRequest = useRef<AbortController | null>(null);
  useEffect(() => () => probeRequest.current?.abort(), []);
  const [probeAllRunning, setProbeAllRunning] = useState(false);
  const [probeAllSummary, setProbeAllSummary] = useState<{ okCount: number; total: number } | null>(null);
  const [probeAllError, setProbeAllError] = useState('');

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError('');
    try {
      const res = await fetch('/api/webapis');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as CatalogResponse;
      setCatalog(data);
      // 目录里的探针是后端 10 分钟缓存结果（可能为空），只作为状态灯初始值
      const initial: Record<string, ProbeState> = {};
      for (const service of data.services) {
        if (service.probe) initial[service.id] = service.probe;
      }
      setProbes(initial);
      setProbedAt(data.probeCache?.at ?? null);
    } catch (cause) {
      setCatalogError(cause instanceof Error ? cause.message : '目录加载失败');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const runProbeAll = useCallback(async () => {
    if (probeRequest.current) {
      probeRequest.current.abort();
      probeRequest.current = null;
      setProbeAllRunning(false);
      return;
    }
    const controller = new AbortController();
    probeRequest.current = controller;
    setProbeAllRunning(true);
    setProbeAllError('');
    setProbeAllSummary(null);
    try {
      const res = await fetch('/api/webapis/probe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({ force: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || `HTTP ${res.status}`);
      if (controller.signal.aborted) return;
      const results = Array.isArray(data.results) ? (data.results as Array<ProbeState & { serviceId: string }>) : [];
      setProbes(prev => {
        const next = { ...prev };
        for (const result of results) next[result.serviceId] = result;
        return next;
      });
      setProbedAt(Date.now());
      setProbeAllSummary({ okCount: data.okCount ?? results.filter(r => r.ok).length, total: data.total ?? results.length });
    } catch (cause) {
      if (!controller.signal.aborted) setProbeAllError(cause instanceof Error ? cause.message : '全量测试失败');
    } finally {
      if (probeRequest.current === controller) {
        probeRequest.current = null;
        setProbeAllRunning(false);
      }
    }
  }, []);

  const probesStale = probedAt !== null && Date.now() - probedAt > PROBE_TTL_MS;

  const categoryChips = useMemo(() => {
    if (!catalog) return [];
    return Object.entries(catalog.categories).map(([id, info]) => ({ id, count: info.count, label: english ? info.label.en : info.label.zh }));
  }, [catalog, english]);

  const speciesChips = useMemo(() => {
    if (!catalog) return [];
    const order = catalog.speciesOrder && catalog.speciesOrder.length > 0 ? catalog.speciesOrder : WEB_API_SPECIES_ORDER;
    return order.map(spId => {
      const serverEntry = catalog.speciesGroups?.[spId];
      const meta = serverEntry?.meta || WEB_API_SPECIES_META[spId];
      const count =
        typeof serverEntry?.count === 'number'
          ? serverEntry.count
          : catalog.services.filter(s => (s.species || ['universal']).includes(spId)).length;
      return { id: spId, count, meta };
    });
  }, [catalog]);

  const visibleServices = useMemo(() => {
    if (!catalog) return [];
    const query = search.trim().toLowerCase();
    return catalog.services.filter(service => {
      const svcSpecies: WebApiSpeciesId[] = service.species && service.species.length > 0 ? service.species : ['universal'];
      if (activeSpecies !== 'all' && !svcSpecies.includes(activeSpecies)) return false;
      if (activeCategory !== 'all' && service.category !== activeCategory) return false;
      if (!query) return true;
      const spText = svcSpecies.map(sp => {
        const m = WEB_API_SPECIES_META[sp];
        return m ? `${m.zh} ${m.shortZh} ${m.en} ${m.latinHint}` : sp;
      }).join(' ');
      return `${service.id} ${service.name} ${service.description} ${t(service.name)} ${t(service.description)} ${service.authNote || ''} ${spText}`
        .toLowerCase()
        .includes(query);
    });
  }, [catalog, search, activeSpecies, activeCategory, t]);

  const groupedBySpeciesSections = useMemo(() => {
    if (!groupBySpecies || activeSpecies !== 'all') return null;
    const order = catalog?.speciesOrder && catalog.speciesOrder.length > 0 ? catalog.speciesOrder : WEB_API_SPECIES_ORDER;
    return order
      .map(spId => ({
        id: spId,
        meta: WEB_API_SPECIES_META[spId],
        services: visibleServices.filter(s => (s.species && s.species.length > 0 ? s.species : ['universal']).includes(spId)),
      }))
      .filter(section => section.services.length > 0);
  }, [groupBySpecies, activeSpecies, catalog, visibleServices]);

  return (
    <div className="h-full overflow-y-auto bg-scholar-900 p-5" data-testid="webapis-panel">
      <div className="mx-auto flex max-w-6xl flex-col gap-4">
        {/* 页头：标题 + 说明 + 搜索 + 全部测试 */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent/15 text-accent">
              <Database className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-scholar-50">多物种生信数据库中心 &amp; MCP 扩展</h1>
              <p className="mt-0.5 text-xs text-scholar-400">
                {catalog?.total ?? 95} 个公共数据服务。跨库检索后，按主题查看图表，点击图中任一项核对来源记录。
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex rounded-lg border border-scholar-700 bg-scholar-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setActiveTab('apis')}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                  activeTab === 'apis'
                    ? 'bg-accent/20 text-scholar-50 font-medium'
                    : 'text-scholar-400 hover:text-scholar-200'
                }`}
              >
                <Database className="h-3.5 w-3.5" /> 多物种数据库
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('mcp')}
                data-testid="webapis-tab-mcp"
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                  activeTab === 'mcp'
                    ? 'bg-emerald-500/15 text-[var(--color-ok)] font-medium'
                    : 'text-scholar-400 hover:text-scholar-200'
                }`}
              >
                <Plug className="h-3.5 w-3.5" /> 自定义 MCP
              </button>
            </div>
            {activeTab === 'apis' && (
              <>
                <label className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-scholar-400" />
                  <input
                    value={search}
                    onChange={event => setSearch(event.target.value)}
                    className="w-52 rounded-lg border border-scholar-700 bg-scholar-950 py-1.5 pl-8 pr-2.5 text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
                    placeholder="搜索物种、数据库或接口..."
                  />
                </label>
                <button
                  type="button"
                  onClick={() => void runProbeAll()}
                  disabled={!probeAllRunning && (loadingCatalog || !!catalogError)}
                  className="btn-primary !px-3 !py-1.5 text-xs whitespace-nowrap"
                >
                  {probeAllRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                  {probeAllRunning ? '取消测试' : '全部测试'}
                </button>
              </>
            )}
          </div>
        </div>

        {/* 自定义 MCP 扩展模式 */}
        {activeTab === 'mcp' && (
          <McpExplorer
            onAskAi={onAskAi}
            onOpenWebPanel={onOpenWebPanel}
            initialPresetId={mcpPresetId}
          />
        )}

        {/* Keep the current search and endpoint drafts when visiting MCP. */}
        <div className={activeTab === 'apis' ? 'contents' : 'hidden'}>
            <BioFederatedHub
              onOpenFigure={onOpenFigure}
              selectedSpecies={activeSpecies}
              onSpeciesChange={setActiveSpecies}
              onAskAi={onAskAi}
              onOpenWebPanel={onOpenWebPanel}
              onOpenMcpWorkbench={presetId => {
                setMcpPresetId(presetId);
                setActiveTab('mcp');
              }}
            />

        {/* 全量测试进度/结果：后端一次性返回（并发 6，约 20–60s），进行中只显示 spinner */}
        {(probeAllRunning || probeAllSummary || probeAllError) && (
          <div className="flex items-center gap-2 text-[11px]" data-testid="webapis-probe-all-status">
            {probeAllRunning && (
              <span className="flex items-center gap-1.5 text-scholar-400">
                <Loader2 className="h-3 w-3 animate-spin text-accent" />
                正在测试全部服务连通性（约 20–60 秒）…
              </span>
            )}
            {!probeAllRunning && probeAllSummary && (
              <span className="text-scholar-300">
                测试完成：<span className="text-emerald-500">{probeAllSummary.okCount}</span>/{probeAllSummary.total} 个可用
              </span>
            )}
            {!probeAllRunning && probeAllError && <span className="text-red-500">全量测试失败：{probeAllError}</span>}
          </div>
        )}

        {/* 分物种专题导航栏：小麦/水稻/玉米大豆/拟南芥/人类/模式动物/畜禽水产/微生物/跨物种通用 */}
        {catalog && (
          <div className="rounded-xl border border-scholar-700/80 bg-scholar-950/65 p-3" data-testid="webapis-species-bar">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-scholar-100">分物种数据库导航</span>
                {activeSpecies !== 'all' && (
                  <span className="text-[11px] text-scholar-400">
                    {WEB_API_SPECIES_META[activeSpecies].description}
                  </span>
                )}
              </div>
              {activeSpecies === 'all' && (
                <div className="inline-flex rounded-lg border border-scholar-700 bg-scholar-900 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setGroupBySpecies(false)}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                      !groupBySpecies ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                    }`}
                  >
                    <LayoutGrid className="h-3 w-3" /> 平铺视图
                  </button>
                  <button
                    type="button"
                    onClick={() => setGroupBySpecies(true)}
                    data-testid="webapis-group-by-species"
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors ${
                      groupBySpecies ? 'bg-accent/20 text-scholar-50 font-medium' : 'text-scholar-400 hover:text-scholar-200'
                    }`}
                  >
                    <Layers className="h-3 w-3" /> 按物种分组
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按物种筛选">
              <button
                type="button"
                aria-pressed={activeSpecies === 'all'}
                onClick={() => setActiveSpecies('all')}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
                  activeSpecies === 'all'
                    ? 'border-accent/55 bg-accent/15 font-medium text-scholar-50'
                    : 'border-scholar-700 bg-scholar-900/60 text-scholar-300 hover:border-scholar-600 hover:text-scholar-100'
                }`}
              >
                全部物种（{catalog.total}）
              </button>
              {speciesChips.map(sp => {
                const active = activeSpecies === sp.id;
                const accent = SPECIES_ACCENT_STYLES[sp.meta.accent] || SPECIES_ACCENT_STYLES.slate;
                return (
                  <button
                    key={sp.id}
                    type="button"
                    data-testid={`species-chip-${sp.id}`}
                    aria-pressed={active}
                    onClick={() => setActiveSpecies(sp.id)}
                    title={`${english ? sp.meta.en : sp.meta.zh} (${sp.meta.latinHint}) — ${t(sp.meta.description)}`}
                    className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
                      active
                        ? `${accent} font-medium shadow-xs`
                        : 'border-scholar-700/80 bg-scholar-900/60 text-scholar-300 hover:border-scholar-600 hover:text-scholar-100'
                    }`}
                  >
                    {sp.meta.shortZh}（{sp.count}）
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 类别筛选 chips：全部 + 10 类（带计数） */}
        {catalog && (
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按类别筛选">
            <button
              type="button"
              aria-pressed={activeCategory === 'all'}
              onClick={() => setActiveCategory('all')}
              className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                activeCategory === 'all'
                  ? 'border-accent/40 bg-accent/15 text-scholar-50'
                  : 'border-scholar-700 text-scholar-400 hover:border-scholar-600 hover:text-scholar-200'
              }`}
            >
              全部类别（{catalog.total}）
            </button>
            {categoryChips.map(chip => (
              <button
                key={chip.id}
                type="button"
                aria-pressed={activeCategory === chip.id}
                onClick={() => setActiveCategory(chip.id)}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                  activeCategory === chip.id
                    ? 'border-accent/40 bg-accent/15 text-scholar-50'
                    : 'border-scholar-700 text-scholar-400 hover:border-scholar-600 hover:text-scholar-200'
                }`}
              >
                {chip.label}（{chip.count}）
              </button>
            ))}
          </div>
        )}

        {/* 目录主体：加载 / 失败 / 按物种分组或平铺卡片网格 */}
        {loadingCatalog && (
          <div className="flex items-center justify-center gap-2 py-16 text-xs text-scholar-400">
            <Loader2 className="h-4 w-4 animate-spin text-accent" /> 加载中…
          </div>
        )}
        {!loadingCatalog && catalogError && (
          <div className="flex flex-col items-center gap-2 py-16">
            <p className="text-xs text-red-500">目录加载失败：{catalogError}</p>
            <button type="button" onClick={() => void loadCatalog()} className="btn-ghost !px-2.5 !py-1.5 text-xs">
              <RefreshCw className="h-3.5 w-3.5" /> 重试
            </button>
          </div>
        )}
        {!loadingCatalog && !catalogError && catalog && visibleServices.length === 0 && (
          <p className="py-16 text-center text-xs text-scholar-500">没有匹配的数据资源</p>
        )}
        {!loadingCatalog && !catalogError && groupedBySpeciesSections && (
          <div className="flex flex-col gap-5" data-testid="webapis-grouped-sections">
            {groupedBySpeciesSections.map(section => (
              <div key={section.id} className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-scholar-700/70 pb-1.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-semibold text-scholar-50">{english ? section.meta.en : section.meta.zh}</h2>
                    <span className="font-mono text-[11px] text-scholar-400">{section.meta.latinHint}</span>
                  </div>
                  <span className="text-[11px] text-scholar-400">{section.services.length} 个数据库</span>
                </div>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] items-stretch gap-3.5">
                  {section.services.map(service => (
                    <WebApiServiceCard
                      key={`${section.id}:${service.id}`}
                      service={service}
                      status={statusOf(probes[service.id], probesStale)}
                      probe={probes[service.id]}
                      onSelectSpecies={setActiveSpecies}
                      onAskAi={onAskAi}
                      onOpenWebPanel={onOpenWebPanel}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {!loadingCatalog && !catalogError && !groupedBySpeciesSections && visibleServices.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] items-stretch gap-3.5">
            {visibleServices.map(service => (
              <WebApiServiceCard
                key={service.id}
                service={service}
                status={statusOf(probes[service.id], probesStale)}
                probe={probes[service.id]}
                onSelectSpecies={setActiveSpecies}
                onAskAi={onAskAi}
                onOpenWebPanel={onOpenWebPanel}
              />
            ))}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}

/** 「试一下」结果视图：默认直接呈现结构化可视化/图表/表格（需要原始 JSON 时可在视图内切换 JSON 页签） */
function TryResultView({
  result,
  serviceName,
  endpointName,
  onAskAi,
  onOpenWebPanel,
}: {
  result: InvokeResult;
  serviceName?: string;
  endpointName?: string;
  onAskAi?: (text: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
}) {
  if ('error' in result) {
    return (
      <p className="text-[11px] leading-4 text-[var(--color-danger)]">
        {result.error.code}: {result.error.message}
        {result.durationMs !== undefined ? ` · ${result.durationMs}ms` : ''}
      </p>
    );
  }
  return (
    <DataResultVisualizer
      compact
      title={`${serviceName || ''} · ${endpointName || ''}`}
      subtitle={result.truncated ? '结果较大，后端已截断展示' : undefined}
      data={result.data}
      text={result.text}
      statusCode={result.status}
      durationMs={result.durationMs}
      sourceUrl={result.url}
      onAskAi={onAskAi}
      onOpenWebPanel={onOpenWebPanel}
    />
  );
}

function WebApiServiceCard({
  service,
  status,
  probe,
  onSelectSpecies,
  onAskAi,
  onOpenWebPanel,
}: {
  service: CatalogService;
  status: StatusLevel;
  probe?: ProbeState;
  onSelectSpecies?: (sp: WebApiSpeciesId) => void;
  onAskAi?: (text: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
}) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [expanded, setExpanded] = useState(false);
  const [detail, setDetail] = useState<ServiceDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const requests = useRef(new Map<string, AbortController>()).current;
  useEffect(() => () => {
    requests.forEach(request => request.abort());
    requests.clear();
  }, [requests]);
  const [trying, setTrying] = useState<Record<string, boolean>>({});
  const [tryResults, setTryResults] = useState<Record<string, InvokeResult>>({});
  const [paramDrafts, setParamDrafts] = useState<Record<string, Record<string, string>>>({});

  // 展开时才拉详情（端点参数说明与探针默认参数只在详情接口里）；失败可再次展开重试
  const toggleExpanded = useCallback(async () => {
    const next = !expanded;
    setExpanded(next);
    if (!next || detail || detailLoading) return;
    setDetailLoading(true);
    setDetailError('');
    try {
      const res = await fetch(`/api/webapis/${encodeURIComponent(service.id)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const loaded = (await res.json()) as ServiceDetail;
      setDetail(loaded);
      if (loaded.probe?.endpoint && loaded.probe.params) {
        setParamDrafts(prev => ({
          ...prev,
          [loaded.probe!.endpoint]: { ...(loaded.probe!.params || {}), ...(prev[loaded.probe!.endpoint] || {}) },
        }));
      }
    } catch (cause) {
      setDetailError(cause instanceof Error ? cause.message : '详情加载失败');
    } finally {
      setDetailLoading(false);
    }
  }, [expanded, detail, detailLoading, service.id]);

  const resetEndpoint = useCallback((id: string) => {
    requests.get(id)?.abort();
    requests.delete(id);
    setTrying(prev => ({ ...prev, [id]: false }));
    setTryResults(prev => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, [requests]);

  const tryEndpoint = useCallback(async (endpointId: string) => {
    if (requests.has(endpointId)) return;
    const request = new AbortController();
    requests.set(endpointId, request);
    setTrying(prev => ({ ...prev, [endpointId]: true }));
    try {
      // 优先使用用户填写的参数；未修改时探针端点默认带探针参数（保证一键跑通）
      const defaultProbeParams = detail?.probe?.endpoint === endpointId ? (detail.probe.params || {}) : {};
      const customDraft = paramDrafts[endpointId] || {};
      const merged: Record<string, string> = { ...defaultProbeParams };
      for (const [k, v] of Object.entries(customDraft)) {
        if (v.trim() !== '') merged[k] = v.trim();
        else delete merged[k];
      }
      const res = await fetch('/api/webapis/invoke', {
        signal: request.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ service: service.id, endpoint: endpointId, params: merged }),
      });
      const data = (await res.json()) as InvokeResult;
      if (request.signal.aborted) return;
      if (!data || typeof data.ok !== 'boolean') throw new Error('数据服务响应异常，HTTP ' + res.status);
      setTryResults(prev => ({ ...prev, [endpointId]: data }));
    } catch (cause) {
      if (request.signal.aborted) return;
      setTryResults(prev => ({
        ...prev,
        [endpointId]: {
          ok: false,
          error: { code: 'network_error', message: cause instanceof Error ? cause.message : '请求失败' },
        },
      }));
    } finally {
      if (requests.get(endpointId) === request) {
        requests.delete(endpointId);
        setTrying(prev => ({ ...prev, [endpointId]: false }));
      }
    }
  }, [detail, paramDrafts, service.id, requests]);

  // 详情就绪前先用目录里的摘要端点（无参数说明），保证展开即有内容
  const endpoints: Array<CatalogEndpoint & { description?: string; params?: DetailParam[] }> =
    detail?.endpoints ?? service.endpoints;

  const statusLabel = status === 'ok' ? '可用' : status === 'fail' ? '不可用' : '未测试';
  const statusTitle =
    status === 'ok'
      ? `${t('可用')}${probe?.durationMs !== undefined ? ` · ${probe.durationMs}ms` : ''}`
      : status === 'fail'
        ? `${t('不可用')}${probe?.error ? ` · ${t(probe.error)}` : ''}`
        : '未测试或结果已过期';

  return (
    <section
      className="flex flex-col gap-2.5 rounded-xl border border-scholar-700/80 bg-scholar-950/65 p-3.5 transition-colors hover:border-accent/40"
      data-testid={`webapi-card-${service.id}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            data-testid={`webapi-status-${service.id}`}
            data-state={status}
            title={statusTitle}
            aria-label={statusTitle}
            className={`h-2 w-2 shrink-0 rounded-full ${
              status === 'ok' ? 'bg-emerald-500' : status === 'fail' ? 'bg-red-500' : 'bg-amber-500'
            }`}
          />
          <h2 className="min-w-0 truncate text-sm font-semibold text-scholar-50" title={service.name}>
            {service.name}
          </h2>
        </div>
        <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <span className="rounded-md bg-scholar-800 px-1.5 py-0.5 text-[11px] leading-tight text-scholar-300">
            {english ? service.categoryLabel.en : service.categoryLabel.zh}
          </span>
          <span className="text-[11px] text-scholar-400">{statusLabel}</span>
          {status === 'ok' && probe?.durationMs !== undefined && (
            <span className="text-[11px] text-scholar-400">{probe.durationMs}ms</span>
          )}
        </span>
      </div>

      <p className="flex-1 text-xs leading-5 text-scholar-300">{service.description}</p>
      {service.species && service.species.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          {service.species.slice(0, 4).map(sp => {
            const meta = WEB_API_SPECIES_META[sp];
            if (!meta) return null;
            const accent = SPECIES_ACCENT_STYLES[meta.accent] || SPECIES_ACCENT_STYLES.slate;
            return (
              <button
                key={sp}
                type="button"
                onClick={() => onSelectSpecies?.(sp)}
                className={`rounded border px-1.5 py-0.5 text-[10px] leading-none transition-opacity hover:opacity-85 ${accent}`}
              >
                {meta.shortZh}
              </button>
            );
          })}
          {service.species.length > 4 && (
            <span className="text-[10px] text-scholar-400">+{service.species.length - 4}</span>
          )}
        </div>
      )}
      {service.authNote && <p className="text-[11px] leading-4 text-[var(--color-warn)]">{service.authNote}</p>}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-scholar-700/50 pt-2 text-xs">
        <a
          href={service.homepage}
          target="_blank"
          rel="noreferrer"
          onClick={e => {
            if (onOpenWebPanel) {
              e.preventDefault();
              onOpenWebPanel(service.homepage, service.name);
            }
          }}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-accent hover:underline"
        >
          <ExternalLink className="h-3 w-3 shrink-0" /> 主页
        </a>
        <a
          href={service.docsUrl}
          target="_blank"
          rel="noreferrer"
          onClick={e => {
            if (onOpenWebPanel) {
              e.preventDefault();
              onOpenWebPanel(service.docsUrl, english ? `${t(service.name)} documentation` : `${service.name} 文档`);
            }
          }}
          className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-accent hover:underline"
        >
          <ExternalLink className="h-3 w-3 shrink-0" /> 文档
        </a>
        {onAskAi && (
          <button
            type="button"
            title="把该服务交给 AI,让 AI 告诉你它能查什么、怎么查"
            onClick={() => onAskAi(`请使用数据资源板块已集成的 ${service.name} 服务(服务 id:${service.id})。先用 search_web_apis 找到它的端点,告诉我它能查什么、需要哪些参数;我随后补充要查的具体内容。`)}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-accent hover:underline"
          >
            <MessageSquare className="h-3 w-3 shrink-0" /> 问 AI
          </button>
        )}
        <button
          type="button"
          onClick={() => void toggleExpanded()}
          aria-expanded={expanded}
          className="ml-auto inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-scholar-300 transition-colors hover:bg-scholar-800 hover:text-scholar-100"
        >
          {expanded ? <ChevronDown className="h-3 w-3 shrink-0" /> : <ChevronRight className="h-3 w-3 shrink-0" />}
          端点（{service.endpointCount}）
        </button>
      </div>

      {expanded && (
        <div className="flex flex-col gap-1.5 border-t border-scholar-700/60 pt-2">
          {detailLoading && (
            <p className="flex items-center gap-1.5 py-1 text-[10px] text-scholar-500">
              <Loader2 className="h-3 w-3 animate-spin text-accent" /> 正在加载端点参数…
            </p>
          )}
          {detailError && <p className="py-1 text-[10px] text-red-500">端点详情加载失败：{detailError}</p>}
          <ul className="flex flex-col gap-1.5">
            {endpoints.map(endpoint => {
              const result = tryResults[endpoint.id];
              const running = !!trying[endpoint.id];
              return (
                <li key={endpoint.id} className="rounded-md border border-scholar-700/50 bg-scholar-900/60 p-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`shrink-0 font-mono text-[10px] font-semibold ${
                        endpoint.method === 'GET' ? 'text-emerald-500' : 'text-sky-500'
                      }`}
                    >
                      {endpoint.method}
                    </span>
                    <code className="min-w-0 flex-1 truncate font-mono text-[10px] text-scholar-300" title={endpoint.path}>
                      {endpoint.path}
                    </code>
                    <button
                      type="button"
                      onClick={() => running ? resetEndpoint(endpoint.id) : void tryEndpoint(endpoint.id)}
                      disabled={!detail}
                      className="btn-ghost shrink-0 !px-1.5 !py-0.5 text-[10px]"
                    >
                      {running && <Loader2 className="h-3 w-3 animate-spin" />}
                      {running ? '取消调用' : '试一下'}
                    </button>
                  </div>
                  <p className="mt-1 text-[10px] leading-4 text-scholar-500">
                    {endpoint.name}
                    {endpoint.description ? ` · ${t(endpoint.description)}` : ''}
                  </p>
                  {endpoint.params && endpoint.params.length > 0 && (
                    <>
                      <p className="mt-0.5 text-[10px] leading-4 text-scholar-500">
                        参数：
                        {endpoint.params
                          .map(param => `${param.name}${param.required ? (english ? ' (required)' : '（必填）') : ''}`)
                          .join(english ? ', ' : '、')}
                      </p>
                      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                        {endpoint.params.map(param => (
                          <input
                            key={param.name}
                            value={paramDrafts[endpoint.id]?.[param.name] ?? ''}
                            onChange={e => {
                              const value = e.currentTarget.value;
                              resetEndpoint(endpoint.id);
                              setParamDrafts(prev => ({
                                ...prev,
                                [endpoint.id]: {
                                  ...(prev[endpoint.id] || {}),
                                  [param.name]: value,
                                },
                              }));
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter') void tryEndpoint(endpoint.id);
                            }}
                            placeholder={`${param.name}${param.required ? '*' : ''}: ${t(param.description).slice(0, 26)}`}
                            title={param.description}
                            className="rounded border border-scholar-700/80 bg-scholar-950 px-1.5 py-0.5 font-mono text-[10px] text-scholar-100 focus:border-accent focus:outline-none"
                          />
                        ))}
                      </div>
                    </>
                  )}
                  {result && (
                    <div
                      className="mt-2"
                      data-testid={`webapi-try-result-${service.id}-${endpoint.id}`}
                    >
                      <TryResultView
                        result={result}
                        serviceName={t(service.name)}
                        endpointName={t(endpoint.name)}
                        onAskAi={onAskAi}
                        onOpenWebPanel={onOpenWebPanel}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
