import { useWorkflowLocale } from '../i18n';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Dna,
  Globe,
  Loader2,
  MessageSquare,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import DataResultVisualizer from './DataResultVisualizer';

interface McpQuickPreset {
  id: string;
  label: string;
  description: string;
  tool: string;
  category: string;
  defaultArgs: Record<string, unknown>;
}

interface McpServerSummary {
  id: string;
  name: string;
  url: string;
  description?: string;
  homepage?: string;
  enabled: boolean;
  builtin?: boolean;
  status: 'idle' | 'connected' | 'error';
  toolCount: number;
  latencyMs?: number;
  error?: string;
  instructions?: string;
  presets?: McpQuickPreset[];
}

interface McpToolDef {
  name: string;
  description?: string;
  inputSchema?: {
    type?: string;
    properties?: Record<string, {
      type?: string;
      description?: string;
      enum?: string[];
      default?: unknown;
    }>;
    required?: string[];
  };
}

interface McpCallResponse {
  ok: boolean;
  serverId: string;
  serverName: string;
  tool: string;
  durationMs: number;
  text: string;
  parsed?: unknown;
  error?: string;
}

export interface McpExplorerProps {
  onAskAi?: (prompt: string) => void;
  onOpenWebPanel?: (url: string, title?: string) => void;
  initialPresetId?: string;
}

const PRESET_BADGE_STYLE: Record<string, string> = {
  gene: 'bio-pill-emerald',
  pangenome: 'bio-pill-violet',
  variant: 'bio-pill-amber',
  trait: 'bio-pill-sky',
  sequence: 'bio-pill-rose',
  literature: 'bio-pill-indigo',
  overview: 'bio-pill-teal',
};

export default function McpExplorer({
  onAskAi,
  onOpenWebPanel,
  initialPresetId,
}: McpExplorerProps) {
  const english = useWorkflowLocale() === 'en-US';
  const [servers, setServers] = useState<McpServerSummary[]>([]);
  const [loadingServers, setLoadingServers] = useState(true);
  const [selectedServerId, setSelectedServerId] = useState<string>('');
  const [toolsByServer, setToolsByServer] = useState<Record<string, McpToolDef[]>>({});
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');

  const [toolSearch, setToolSearch] = useState('');
  const [quickQuery, setQuickQuery] = useState('');
  const [selectedToolName, setSelectedToolName] = useState<string>('');
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [executing, setExecuting] = useState(false);
  const [callResult, setCallResult] = useState<McpCallResponse | null>(null);

  // Add custom MCP server modal/drawer
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newAuthHeader, setNewAuthHeader] = useState('');
  const [savingServer, setSavingServer] = useState(false);
  const [addError, setAddError] = useState('');

  const loadServers = useCallback(async () => {
    setLoadingServers(true);
    try {
      const res = await fetch('/api/mcp/servers');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list: McpServerSummary[] = Array.isArray(data.servers) ? data.servers : [];
      setServers(list);
      setSelectedServerId(prev => (list.some(s => s.id === prev) ? prev : list[0]?.id || ''));
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : '加载 MCP 服务列表失败');
    } finally {
      setLoadingServers(false);
    }
  }, []);

  const connectAndFetchTools = useCallback(async (serverId: string, force = false) => {
    setConnecting(true);
    setConnectError('');
    try {
      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}/connect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ force }),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const discovered: McpToolDef[] = Array.isArray(data.tools) ? data.tools : [];
      setToolsByServer(prev => ({ ...prev, [serverId]: discovered }));
      if (data.server) {
        setServers(prev => prev.map(s => (s.id === serverId ? data.server : s)));
      }
      setSelectedToolName(prev =>
        discovered.some(t => t.name === prev) ? prev : discovered[0]?.name || '',
      );
    } catch (err) {
      setConnectError(err instanceof Error ? err.message : '连接 MCP 服务失败');
    } finally {
      setConnecting(false);
    }
  }, []);

  useEffect(() => {
    void loadServers();
  }, [loadServers]);

  const activeServer = useMemo(
    () => servers.find(s => s.id === selectedServerId) || servers[0] || null,
    [servers, selectedServerId],
  );

  // Automatically discover tools once when selecting a server that hasn't loaded tools yet
  useEffect(() => {
    if (!activeServer) return;
    if (toolsByServer[activeServer.id]) return;
    void connectAndFetchTools(activeServer.id, false);
  }, [activeServer?.id, toolsByServer, connectAndFetchTools]);

  const activeTools = toolsByServer[activeServer?.id || ''] || [];

  const filteredTools = useMemo(() => {
    const q = toolSearch.trim().toLowerCase();
    if (!q) return activeTools;
    return activeTools.filter(
      t =>
        t.name.toLowerCase().includes(q) ||
        (t.description || '').toLowerCase().includes(q),
    );
  }, [activeTools, toolSearch]);

  const selectedTool = useMemo(
    () => activeTools.find(t => t.name === selectedToolName) || filteredTools[0] || null,
    [activeTools, filteredTools, selectedToolName],
  );

  const selectTool = useCallback((tool: McpToolDef, presetArgs?: Record<string, unknown>) => {
    setSelectedToolName(tool.name);
    const props = tool.inputSchema?.properties || {};
    const next: Record<string, string> = {};
    for (const [key, schema] of Object.entries(props)) {
      if (presetArgs && presetArgs[key] !== undefined) {
        next[key] = typeof presetArgs[key] === 'string' ? String(presetArgs[key]) : JSON.stringify(presetArgs[key]);
      } else if (schema?.default !== undefined) {
        next[key] = String(schema.default);
      } else {
        next[key] = '';
      }
    }
    if (presetArgs) {
      for (const [k, v] of Object.entries(presetArgs)) {
        if (next[k] === undefined) {
          next[k] = typeof v === 'string' ? v : JSON.stringify(v);
        }
      }
    }
    setFormValues(next);
  }, []);

  const executeTool = useCallback(async (serverId: string, toolName: string, rawValues: Record<string, unknown>) => {
    setExecuting(true);
    setCallResult(null);
    try {
      const toolDef = (toolsByServer[serverId] || []).find(t => t.name === toolName);
      const props = toolDef?.inputSchema?.properties || {};
      const parsedArgs: Record<string, unknown> = {};
      for (const [key, val] of Object.entries(rawValues)) {
        if (val === '' || val === undefined || val === null) continue;
        const propType = props[key]?.type;
        if (typeof val === 'string') {
          const trimmed = val.trim();
          if (!trimmed) continue;
          if (propType === 'number' || propType === 'integer') {
            const num = Number(trimmed);
            parsedArgs[key] = Number.isFinite(num) ? num : trimmed;
          } else if (propType === 'boolean') {
            parsedArgs[key] = trimmed === 'true' || trimmed === '1';
          } else if (propType === 'array' || propType === 'object') {
            try { parsedArgs[key] = JSON.parse(trimmed); } catch { parsedArgs[key] = trimmed; }
          } else {
            parsedArgs[key] = trimmed;
          }
        } else {
          parsedArgs[key] = val;
        }
      }

      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}/call`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: toolName, arguments: parsedArgs }),
      });
      const data = (await res.json()) as McpCallResponse;
      setCallResult(data);
    } catch (err) {
      setCallResult({
        ok: false,
        serverId,
        serverName: activeServer?.name || serverId,
        tool: toolName,
        durationMs: 0,
        text: '',
        error: err instanceof Error ? err.message : '执行失败',
      });
    } finally {
      setExecuting(false);
    }
  }, [activeServer?.name, toolsByServer]);

  const runPreset = useCallback((preset: McpQuickPreset) => {
    if (!activeServer) return;
    const mergedArgs: Record<string, unknown> = { ...preset.defaultArgs };
    const typed = quickQuery.trim();
    if (typed) {
      // Substitute user's quick query into the primary string parameter of the preset
      const primaryKey = Object.keys(mergedArgs).find(k => typeof mergedArgs[k] === 'string');
      if (primaryKey) mergedArgs[primaryKey] = typed;
    }
    const found = activeTools.find(t => t.name === preset.tool);
    if (found) {
      selectTool(found, mergedArgs);
    } else {
      setSelectedToolName(preset.tool);
      setFormValues(
        Object.fromEntries(Object.entries(mergedArgs).map(([k, v]) => [k, String(v)])),
      );
    }
    void executeTool(activeServer.id, preset.tool, mergedArgs);
  }, [activeServer, activeTools, executeTool, quickQuery, selectTool]);

  // Run initial preset once tools arrive if requested by parent
  const [consumedInitialPreset, setConsumedInitialPreset] = useState(false);
  useEffect(() => {
    if (!initialPresetId || consumedInitialPreset || !activeServer?.presets?.length || activeTools.length === 0) return;
    const preset = activeServer.presets.find(p => p.id === initialPresetId);
    if (preset) {
      setConsumedInitialPreset(true);
      runPreset(preset);
    }
  }, [initialPresetId, consumedInitialPreset, activeServer, activeTools.length, runPreset]);

  const toggleServerEnabled = async (server: McpServerSummary) => {
    try {
      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(server.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !server.enabled }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.server) {
          setServers(prev => prev.map(s => (s.id === server.id ? data.server : s)));
        }
      }
    } catch { /* ignore */ }
  };

  const handleAddServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    if (!newName.trim() || !newUrl.trim()) {
      setAddError('请填写名称和 MCP HTTP URL');
      return;
    }
    setSavingServer(true);
    try {
      const headers = newAuthHeader.trim() ? { Authorization: newAuthHeader.trim() } : undefined;
      const res = await fetch('/api/mcp/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newName.trim(),
          url: newUrl.trim(),
          description: newDesc.trim() || undefined,
          headers,
          enabled: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setShowAddForm(false);
      setNewName('');
      setNewUrl('');
      setNewDesc('');
      setNewAuthHeader('');
      await loadServers();
      if (data.server?.id) {
        setSelectedServerId(data.server.id);
        void connectAndFetchTools(data.server.id, true);
      }
    } catch (err) {
      setAddError(err instanceof Error ? err.message : '添加失败');
    } finally {
      setSavingServer(false);
    }
  };

  const handleDeleteServer = async (serverId: string) => {
    try {
      const res = await fetch(`/api/mcp/servers/${encodeURIComponent(serverId)}`, { method: 'DELETE' });
      if (res.ok) {
        await loadServers();
      }
    } catch { /* ignore */ }
  };

  const selectedProps = selectedTool?.inputSchema?.properties || {};
  const requiredSet = new Set(selectedTool?.inputSchema?.required || []);

  return (
    <div className="flex flex-col gap-4" data-testid="mcp-explorer">
      {/* Server selector strip */}
      <div className="rounded-xl border border-scholar-700/80 bg-scholar-950/75 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Plug className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-scholar-50">自定义 MCP 扩展工作台</h2>
              <p className="text-[11px] text-scholar-400">
                TRACE Lab 已内置 70+ 独立分物种生信数据库；此处可按需接入你的实验室私有或任意外部 HTTP MCP 服务，并在 AI 问答中自动调用
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {activeServer?.homepage && (
              <button
                type="button"
                onClick={() => {
                  if (onOpenWebPanel) onOpenWebPanel(activeServer.homepage!, activeServer.name);
                  else window.open(activeServer.homepage!, '_blank', 'noopener,noreferrer');
                }}
                className="btn-ghost !px-2.5 !py-1 text-xs"
              >
                <Globe className="h-3.5 w-3.5 text-accent" /> 打开主页
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowAddForm(v => !v)}
              className="btn-primary !px-2.5 !py-1 text-xs"
            >
              {showAddForm ? <X className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
              {showAddForm ? '收起' : '添加 MCP 服务'}
            </button>
          </div>
        </div>

        {/* Add custom MCP server inline form */}
        {showAddForm && (
          <form
            onSubmit={handleAddServer}
            className="mt-3 grid gap-2.5 rounded-lg border border-accent/30 bg-scholar-900/80 p-3 sm:grid-cols-2"
          >
            <div>
              <label className="mb-1 block text-[11px] text-scholar-300">服务名称 *</label>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="例如：BioMCP / RiceDB MCP"
                className="w-full rounded-md border border-scholar-700 bg-scholar-950 px-2.5 py-1.5 text-xs text-scholar-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-scholar-300">Streamable HTTP MCP URL *</label>
              <input
                value={newUrl}
                onChange={e => setNewUrl(e.target.value)}
                placeholder="https://example.org/mcp"
                className="w-full rounded-md border border-scholar-700 bg-scholar-950 px-2.5 py-1.5 font-mono text-xs text-scholar-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-scholar-300">说明（可选）</label>
              <input
                value={newDesc}
                onChange={e => setNewDesc(e.target.value)}
                placeholder="该 MCP 提供的数据库或分析能力..."
                className="w-full rounded-md border border-scholar-700 bg-scholar-950 px-2.5 py-1.5 text-xs text-scholar-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-scholar-300">Authorization Header（可选）</label>
              <input
                value={newAuthHeader}
                onChange={e => setNewAuthHeader(e.target.value)}
                placeholder="Bearer sk-...（公开 MCP 留空）"
                className="w-full rounded-md border border-scholar-700 bg-scholar-950 px-2.5 py-1.5 font-mono text-xs text-scholar-100"
              />
            </div>
            <div className="flex items-center justify-between sm:col-span-2">
              {addError ? <span className="text-xs text-red-400">{addError}</span> : <span className="text-[11px] text-scholar-400">添加后将自动建立 MCP 会话并发现全部工具</span>}
              <button type="submit" disabled={savingServer} className="btn-primary !px-3 !py-1 text-xs">
                {savingServer && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                保存并连接
              </button>
            </div>
          </form>
        )}

        {/* Registered servers pills */}
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {loadingServers ? (
            <span className="flex items-center gap-1.5 text-xs text-scholar-400">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" /> 加载 MCP 服务…
            </span>
          ) : servers.length === 0 ? (
            <div className="w-full rounded-lg border border-dashed border-scholar-700 bg-scholar-900/40 px-3.5 py-4 text-xs text-scholar-400">
              {english ? <>
                No custom MCP services yet. Select <strong>Add MCP service</strong> in the top right to connect lab tools or third-party services that support Streamable HTTP. For routine searches, use the <strong>Multi-species databases</strong> tab above.
              </> : <>
                当前尚未添加自定义 MCP 服务。点击右上角 <span className="font-medium text-scholar-200">「添加 MCP 服务」</span> 可接入任意兼容 Streamable HTTP 协议的实验室工具或第三方生信 MCP 服务；日常多物种检索请直接使用上方 <span className="font-medium text-scholar-200">「多物种数据库」</span> 页签。
              </>}
            </div>
          ) : (
            servers.map(srv => {
              const selected = activeServer?.id === srv.id;
              return (
                <div
                  key={srv.id}
                  onClick={() => setSelectedServerId(srv.id)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition-colors ${
                    selected
                      ? 'border-accent/55 bg-accent/15 text-scholar-50'
                      : 'border-scholar-700/80 bg-scholar-900/60 text-scholar-300 hover:border-scholar-600'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      srv.status === 'connected' ? 'bg-emerald-400' : srv.status === 'error' ? 'bg-red-400' : 'bg-amber-400'
                    }`}
                  />
                  <span className="font-medium">{srv.name}</span>
                  {srv.toolCount > 0 && (
                    <span className="rounded bg-scholar-800 px-1.5 py-0.5 font-mono text-[10px] text-scholar-300">
                      {srv.toolCount} 工具
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={e => {
                      e.stopPropagation();
                      void toggleServerEnabled(srv);
                    }}
                    title={srv.enabled ? 'AI 可自动调用（点击停用）' : '已停用 AI 调用（点击启用）'}
                    className={`rounded px-1.5 py-0.5 text-[10px] ${
                      srv.enabled ? 'bg-emerald-500/15 text-emerald-400' : 'bg-scholar-800 text-scholar-500'
                    }`}
                  >
                    {srv.enabled ? 'AI 已启用' : '已停用'}
                  </button>
                  {!srv.builtin && (
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        void handleDeleteServer(srv.id);
                      }}
                      className="text-scholar-500 hover:text-red-400"
                      title="删除此自定义 MCP"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })
          )}

          {activeServer && (
            <button
              type="button"
              onClick={() => void connectAndFetchTools(activeServer.id, true)}
              disabled={connecting}
              className="btn-ghost ml-auto !px-2.5 !py-1 text-xs"
            >
              {connecting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              {connecting ? '同步工具中...' : '重新连接 / 刷新工具'}
            </button>
          )}
        </div>

        {connectError && (
          <p className="mt-2 rounded-md border border-red-500/30 bg-red-500/10 px-2.5 py-1.5 text-xs text-red-400">
            连接失败：{connectError}
          </p>
        )}
      </div>

      {/* Federated Quick Query & Visual Presets */}
      {activeServer?.presets && activeServer.presets.length > 0 && (
        <div className="rounded-xl border border-scholar-700/80 bg-scholar-950/75 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Dna className="h-4 w-4 text-[var(--color-ok)]" />
              <span className="text-xs font-semibold text-scholar-50">{activeServer.name} 快捷查询与可视化场景</span>
              <span className="text-[11px] text-scholar-400">输入基因名 / Traes ID / 性状，再点击任意场景卡片立即出图</span>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <label className="relative flex-1 min-w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-scholar-400" />
              <input
                value={quickQuery}
                onChange={e => setQuickQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && activeServer.presets?.[0]) {
                    runPreset(activeServer.presets[0]);
                  }
                }}
                placeholder="输入基因或性状，例如 Lr34、Rht-B1、TraesCS7D02G080300、grain weight、stripe rust..."
                className="w-full rounded-lg border border-scholar-700 bg-scholar-900 py-2 pl-9 pr-3 text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
              />
            </label>
            <button
              type="button"
              onClick={() => activeServer.presets?.[0] && runPreset(activeServer.presets[0])}
              disabled={executing}
              className="btn-primary !px-3.5 !py-2 text-xs"
            >
              <Sparkles className="h-3.5 w-3.5" /> 一键基因全景
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {activeServer.presets.map(preset => (
              <button
                key={preset.id}
                type="button"
                onClick={() => runPreset(preset)}
                className="flex flex-col items-start gap-1 rounded-lg border border-scholar-700/70 bg-scholar-900/60 p-2.5 text-left transition-all hover:border-accent/50 hover:bg-scholar-800/70"
              >
                <div className="flex w-full items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-medium text-scholar-50">{preset.label}</span>
                  <span
                    className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] ${
                      PRESET_BADGE_STYLE[preset.category] || 'border-scholar-600 text-scholar-300'
                    }`}
                  >
                    {preset.tool}
                  </span>
                </div>
                <span className="line-clamp-2 text-[10px] leading-4 text-scholar-400">
                  {preset.description}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Main Split Workbench: Left Tool Directory + Right Interactive Runner & Visualizer */}
      <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
        {/* Left: Searchable Tool List */}
        <div className="flex max-h-[680px] flex-col rounded-xl border border-scholar-700/80 bg-scholar-950/75 p-3">
          <div className="mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-scholar-100">
              <Wrench className="h-3.5 w-3.5 text-accent" />
              MCP 工具目录 ({filteredTools.length}/{activeTools.length})
            </span>
            {activeServer?.status === 'connected' && (
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400">
                <CheckCircle2 className="h-3 w-3" /> 在线
              </span>
            )}
          </div>
          <label className="relative mb-2">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-scholar-400" />
            <input
              value={toolSearch}
              onChange={e => setToolSearch(e.target.value)}
              placeholder="筛选工具名或功能..."
              className="w-full rounded-lg border border-scholar-700 bg-scholar-900 py-1.5 pl-8 pr-2.5 text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
            />
          </label>
          <div className="flex-1 space-y-1 overflow-y-auto pr-1">
            {connecting && activeTools.length === 0 && (
              <div className="flex items-center justify-center gap-1.5 py-10 text-xs text-scholar-400">
                <Loader2 className="h-4 w-4 animate-spin text-accent" /> 正在发现工具…
              </div>
            )}
            {!connecting && filteredTools.length === 0 && (
              <p className="py-8 text-center text-xs text-scholar-500">
                {activeTools.length === 0 ? '点击“重新连接 / 刷新工具”获取工具列表' : '无匹配工具'}
              </p>
            )}
            {filteredTools.map(t => {
              const active = selectedTool?.name === t.name;
              return (
                <button
                  key={t.name}
                  type="button"
                  onClick={() => selectTool(t)}
                  className={`w-full rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-accent/50 bg-accent/15 text-scholar-50'
                      : 'border-transparent bg-scholar-900/40 text-scholar-300 hover:border-scholar-700 hover:bg-scholar-800/50'
                  }`}
                >
                  <div className="truncate font-mono text-xs font-medium">{t.name}</div>
                  {t.description && (
                    <div className="mt-0.5 line-clamp-2 text-[10px] leading-4 text-scholar-400">
                      {t.description}
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Tool Schema Runner + Live Visualizer */}
        <div className="flex min-w-0 flex-col gap-3">
          {selectedTool && activeServer ? (
            <div className="rounded-xl border border-scholar-700/80 bg-scholar-950/75 p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-accent/15 px-1.5 py-0.5 font-mono text-[10px] text-accent">
                      {activeServer.id}
                    </span>
                    <h3 className="truncate font-mono text-sm font-semibold text-scholar-50">
                      {selectedTool.name}
                    </h3>
                  </div>
                  {selectedTool.description && (
                    <p className="mt-1 text-xs leading-5 text-scholar-300">{selectedTool.description}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {onAskAi && (
                    <button
                      type="button"
                      onClick={() =>
                        onAskAi(
                          english
                            ? `Call the MCP tool ${activeServer.id}/${selectedTool.name} with these parameters: ${JSON.stringify(formValues)}. Explain the results in detail.`
                            : `请调用 MCP 工具 ${activeServer.id}/${selectedTool.name}（参数参考：${JSON.stringify(formValues)}）并帮我详细解读结果。`,
                        )
                      }
                      className="btn-ghost !px-2.5 !py-1.5 text-xs"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-accent" /> 交给 AI 调用
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={executing}
                    onClick={() => void executeTool(activeServer.id, selectedTool.name, formValues)}
                    className="btn-primary !px-3.5 !py-1.5 text-xs"
                  >
                    {executing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    {executing ? '调用中...' : '执行工具'}
                  </button>
                </div>
              </div>

              {/* Dynamic schema inputs */}
              {Object.keys(selectedProps).length > 0 ? (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                  {Object.entries(selectedProps).map(([paramName, schema]) => {
                    const isReq = requiredSet.has(paramName);
                    const value = formValues[paramName] ?? '';
                    return (
                      <div key={paramName} className="flex flex-col gap-1">
                        <label className="flex items-center gap-1 text-[11px] font-medium text-scholar-200">
                          <span className="font-mono">{paramName}</span>
                          {isReq && <span className="text-red-400">*</span>}
                          {schema?.type && (
                            <span className="rounded bg-scholar-800 px-1 py-0.2 font-mono text-[9px] text-scholar-400">
                              {schema.type}
                            </span>
                          )}
                        </label>
                        {schema?.enum ? (
                          <select
                            value={value}
                            onChange={e => setFormValues(prev => ({ ...prev, [paramName]: e.target.value }))}
                            className="rounded-md border border-scholar-700 bg-scholar-900 px-2.5 py-1.5 text-xs text-scholar-100"
                          >
                            <option value="">（默认 / 不限）</option>
                            {schema.enum.map(opt => (
                              <option key={opt} value={opt}>{opt}</option>
                            ))}
                          </select>
                        ) : schema?.type === 'boolean' ? (
                          <select
                            value={value}
                            onChange={e => setFormValues(prev => ({ ...prev, [paramName]: e.target.value }))}
                            className="rounded-md border border-scholar-700 bg-scholar-900 px-2.5 py-1.5 text-xs text-scholar-100"
                          >
                            <option value="">（默认）</option>
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        ) : (
                          <input
                            value={value}
                            onChange={e => setFormValues(prev => ({ ...prev, [paramName]: e.target.value }))}
                            onKeyDown={e => {
                              if (e.key === 'Enter') void executeTool(activeServer.id, selectedTool.name, formValues);
                            }}
                            placeholder={schema?.description?.slice(0, 68) || `输入 ${paramName}...`}
                            className="rounded-md border border-scholar-700 bg-scholar-900 px-2.5 py-1.5 font-mono text-xs text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
                          />
                        )}
                        {schema?.description && (
                          <span className="line-clamp-2 text-[10px] leading-3.5 text-scholar-400">
                            {schema.description}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-2.5 text-[11px] text-scholar-400">该工具无需必填参数，直接点击“执行工具”即可获取数据。</p>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-scholar-700/70 bg-scholar-950/60 p-6 text-center text-xs text-scholar-400">
              从左侧选择一个 MCP 工具，或点击上方快捷场景卡片开始查询与可视化。
            </div>
          )}

          {/* Execution Result Visualizer */}
          {executing && (
            <div className="flex items-center justify-center gap-2 rounded-xl border border-scholar-700/80 bg-scholar-950/75 py-10 text-xs text-scholar-300">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              正在向 {activeServer?.name} 请求实时数据并生成可视化视图…
            </div>
          )}

          {!executing && callResult && (
            callResult.ok ? (
              <DataResultVisualizer
                title={`${callResult.serverName} · ${callResult.tool}`}
                subtitle={`MCP 工具返回 · ${callResult.serverId}/${callResult.tool}`}
                data={callResult.parsed}
                text={callResult.text}
                durationMs={callResult.durationMs}
                sourceUrl={activeServer?.homepage}
                onAskAi={onAskAi}
                onOpenWebPanel={onOpenWebPanel}
              />
            ) : (
              <div className="rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-xs text-red-300">
                <div className="font-semibold">工具执行失败：{callResult.tool}</div>
                <p className="mt-1 font-mono text-[11px]">{callResult.error || '未知错误'}</p>
              </div>
            )
          )}
        </div>
      </div>
    </div>
  );
}
