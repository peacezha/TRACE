// Persistent MCP Server Registry & Tool Discovery Cache.
// Pre-integrates askWheat (https://askwheat.plantdatabases.org/mcp) and allows
// users to add, configure, test, and invoke any HTTP-based MCP server.

import fs from 'node:fs';
import path from 'node:path';
import { dataPath, ensureDir } from '../paths';
import {
  callMcpTool,
  initializeMcpServer,
  listMcpTools,
  validateMcpUrl,
  type McpServerConfig,
  type McpToolCallResult,
  type McpToolDefinition,
} from './mcpClient';

export interface McpQuickPreset {
  id: string;
  label: string;
  description: string;
  tool: string;
  category: 'gene' | 'pangenome' | 'variant' | 'trait' | 'sequence' | 'literature' | 'overview';
  defaultArgs: Record<string, unknown>;
}

export interface McpServerRecord extends McpServerConfig {
  presets?: McpQuickPreset[];
}

export interface McpServerRuntimeState {
  status: 'idle' | 'connected' | 'error';
  lastConnectedAt?: number;
  latencyMs?: number;
  error?: string;
  instructions?: string;
  sessionId?: string;
  tools: McpToolDefinition[];
}

export interface McpServerSummary extends McpServerRecord {
  status: McpServerRuntimeState['status'];
  toolCount: number;
  lastConnectedAt?: number;
  latencyMs?: number;
  error?: string;
  instructions?: string;
}

export interface SearchedMcpTool {
  serverId: string;
  serverName: string;
  tool: McpToolDefinition;
  score: number;
}

const TOOL_CACHE_TTL_MS = 15 * 60_000;

export const ASKWHEAT_PRESETS: McpQuickPreset[] = [
  {
    id: 'gene-view',
    label: '基因全景视图',
    description: '查询小麦基因 A/B/D 同源基因、跨物种直系同源、EMS 突变体与 Watkins 单倍型',
    tool: 'wheat_gene_view',
    category: 'gene',
    defaultArgs: { gene: 'Lr34' },
  },
  {
    id: 'resolve-gene',
    label: '基因 ID 转换',
    description: '基因符号（如 Rht-B1 / Lr34）与 IWGSC RefSeq v1.0/v1.1/v2.1 互相解析',
    tool: 'resolve_gene',
    category: 'gene',
    defaultArgs: { identifier: 'Rht-B1' },
  },
  {
    id: 'gene-function',
    label: '基因功能注释',
    description: '获取 IWGSC RefSeq v2.1 的 GO、InterPro、Pfam 功能注释',
    tool: 'gene_function',
    category: 'gene',
    defaultArgs: { identifier: 'TraesCS7D02G080300' },
  },
  {
    id: 'watkins-pav',
    label: 'Watkins 泛基因组 PAV',
    description: '查看基因在 1,038 份 Watkins 地方品种中的存在/缺失频率分布',
    tool: 'watkins_gene_presence',
    category: 'pangenome',
    defaultArgs: { gene: 'TraesCS7D02G080300' },
  },
  {
    id: 'wheat-mutants',
    label: 'EMS 突变体筛选',
    description: '检索 Cadenza / Kronos TILLING 突变体库中的功能丧失/错义突变',
    tool: 'wheat_mutants',
    category: 'variant',
    defaultArgs: { gene: 'TraesCS4B02G043100', limit: 20 },
  },
  {
    id: 'wheat-qtl',
    label: '小麦 QTL 图谱',
    description: '在 WheatQTLdb（27,021 条 QTL / Meta-QTL）中按性状或区段检索',
    tool: 'wheat_qtl',
    category: 'trait',
    defaultArgs: { trait: 'grain weight', limit: 20 },
  },
  {
    id: 'gwas-hits',
    label: 'GWAS 关联位点',
    description: '检索 GWAS Atlas 中已发表的小麦性状显著关联 SNP 位点',
    tool: 'gwas_associations',
    category: 'trait',
    defaultArgs: { trait: 'plant height', limit: 20 },
  },
  {
    id: 'editing-candidates',
    label: '基因编辑候选靶点',
    description: '基于水稻克隆基因与小麦表达图谱为目标性状推荐基因编辑靶点',
    tool: 'editing_candidates',
    category: 'trait',
    defaultArgs: { trait: 'grain weight', limit: 15 },
  },
  {
    id: 'gene-sequence',
    label: 'FASTA 序列获取',
    description: '获取基因的蛋白、CDS 或 cDNA FASTA 序列',
    tool: 'gene_sequence',
    category: 'sequence',
    defaultArgs: { gene: 'TraesCS7D02G080300', kind: 'protein' },
  },
  {
    id: 'search-data',
    label: '全库联邦检索',
    description: '跨 Ensembl Plants、Watkins、CropSNPdb、GBIF 等全部资源联合搜索',
    tool: 'search_data',
    category: 'overview',
    defaultArgs: { query: 'stripe rust resistance', limit: 20 },
  },
  {
    id: 'search-lit',
    label: '文献深度检索',
    description: '在 Europe PMC 检索小麦相关期刊论文与预印本',
    tool: 'search_literature',
    category: 'literature',
    defaultArgs: { query: 'Lr34 wheat rust', limit: 15 },
  },
  {
    id: 'data-sources',
    label: '数据源统计总览',
    description: '查看 askWheat 当前索引的全部数据库规模、记录数与版本',
    tool: 'data_sources',
    category: 'overview',
    defaultArgs: {},
  },
];

export const BUILTIN_MCP_SERVERS: McpServerRecord[] = [
  {
    id: 'askwheat',
    name: 'askWheat (WheatIS MCP)',
    url: 'https://askwheat.plantdatabases.org/mcp',
    homepage: 'https://askwheat.plantdatabases.org/',
    docsUrl: 'https://askwheat.plantdatabases.org/ai.html',
    category: 'plants',
    description:
      '国际小麦信息系统（WheatIS）联邦基因组与育种 MCP 服务：聚合 IWGSC RefSeq v1.0/v1.1/v2.1 基因注释、Watkins 泛基因组 PAV 与表型、EMS TILLING 突变体、表达图谱、WheatQTLdb、GWAS Atlas、Plant Reactome、BLAST 与文献检索（81 个实时工具，免鉴权）。',
    enabled: true,
    builtin: true,
    tags: [
      'wheat', '小麦', 'triticum', 'iwgsc', 'watkins', 'pangenome', '泛基因组',
      'qtl', 'gwas', 'ems', 'tilling', 'blast', 'homoeologue', '同源基因',
      'germplasm', '种质', 'marker', 'kasp', 'plant', '植物', '作物', 'wheatis', 'askwheat',
    ],
    presets: ASKWHEAT_PRESETS,
  },
];

const runtimeStates = new Map<string, McpServerRuntimeState>();
const inFlightConnects = new Map<string, Promise<McpServerRuntimeState>>();

function storeFilePath(): string {
  return dataPath('mcp-servers.json');
}

interface PersistedMcpStore {
  customServers: McpServerConfig[];
  builtinOverrides: Record<string, { enabled?: boolean; url?: string; headers?: Record<string, string> }>;
}

function readPersistedStore(): PersistedMcpStore {
  try {
    const raw = fs.readFileSync(storeFilePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return {
      customServers: Array.isArray(parsed?.customServers) ? parsed.customServers : [],
      builtinOverrides: parsed?.builtinOverrides && typeof parsed.builtinOverrides === 'object' ? parsed.builtinOverrides : {},
    };
  } catch {
    return { customServers: [], builtinOverrides: {} };
  }
}

function writePersistedStore(store: PersistedMcpStore): void {
  const file = storeFilePath();
  ensureDir(path.dirname(file));
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

function getOrCreateRuntime(id: string): McpServerRuntimeState {
  let state = runtimeStates.get(id);
  if (!state) {
    state = { status: 'idle', tools: [] };
    runtimeStates.set(id, state);
  }
  return state;
}

export function listMcpServerRecords(): McpServerRecord[] {
  const persisted = readPersistedStore();
  const builtins = BUILTIN_MCP_SERVERS.map(item => {
    const ov = persisted.builtinOverrides[item.id];
    return {
      ...item,
      ...(ov?.enabled !== undefined ? { enabled: ov.enabled } : {}),
      ...(ov?.url ? { url: ov.url } : {}),
      ...(ov?.headers ? { headers: ov.headers } : {}),
    };
  });
  const customs: McpServerRecord[] = persisted.customServers.map(item => ({
    ...item,
    builtin: false,
  }));
  return [...builtins, ...customs];
}

export function getMcpServerRecord(id: string): McpServerRecord | undefined {
  return listMcpServerRecords().find(s => s.id === id);
}

export function listMcpServerSummaries(): McpServerSummary[] {
  return listMcpServerRecords().map(server => {
    const rt = getOrCreateRuntime(server.id);
    return {
      ...server,
      status: rt.status,
      toolCount: rt.tools.length,
      lastConnectedAt: rt.lastConnectedAt,
      latencyMs: rt.latencyMs,
      error: rt.error,
      instructions: rt.instructions,
    };
  });
}

function slugifyId(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug || `mcp-${Date.now().toString(36)}`;
}

export function upsertMcpServer(input: {
  id?: string;
  name?: string;
  url?: string;
  description?: string;
  homepage?: string;
  docsUrl?: string;
  category?: string;
  enabled?: boolean;
  headers?: Record<string, string>;
  tags?: string[];
}): McpServerRecord {
  const persisted = readPersistedStore();
  const targetId = input.id?.trim();

  // Updating a built-in server (e.g. toggling enabled / headers / custom mirror URL)
  const builtin = targetId ? BUILTIN_MCP_SERVERS.find(b => b.id === targetId) : undefined;
  if (builtin) {
    if (input.url !== undefined && input.url.trim()) {
      validateMcpUrl(input.url);
    }
    const prev = persisted.builtinOverrides[builtin.id] || {};
    persisted.builtinOverrides[builtin.id] = {
      ...prev,
      ...(input.enabled !== undefined ? { enabled: Boolean(input.enabled) } : {}),
      ...(input.url !== undefined && input.url.trim() ? { url: input.url.trim() } : {}),
      ...(input.headers !== undefined ? { headers: input.headers } : {}),
    };
    writePersistedStore(persisted);
    if (input.url !== undefined) {
      runtimeStates.delete(builtin.id);
    }
    return getMcpServerRecord(builtin.id)!;
  }

  // Custom server create or update
  const existingIdx = targetId ? persisted.customServers.findIndex(s => s.id === targetId) : -1;
  if (existingIdx >= 0) {
    const existing = persisted.customServers[existingIdx];
    const nextUrl = input.url !== undefined ? input.url.trim() : existing.url;
    validateMcpUrl(nextUrl);
    const updated: McpServerConfig = {
      ...existing,
      ...(input.name !== undefined && input.name.trim() ? { name: input.name.trim() } : {}),
      url: nextUrl,
      ...(input.description !== undefined ? { description: input.description.trim() } : {}),
      ...(input.homepage !== undefined ? { homepage: input.homepage.trim() } : {}),
      ...(input.docsUrl !== undefined ? { docsUrl: input.docsUrl.trim() } : {}),
      ...(input.category !== undefined ? { category: input.category.trim() } : {}),
      ...(input.enabled !== undefined ? { enabled: Boolean(input.enabled) } : {}),
      ...(input.headers !== undefined ? { headers: input.headers } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      builtin: false,
    };
    persisted.customServers[existingIdx] = updated;
    writePersistedStore(persisted);
    if (nextUrl !== existing.url) runtimeStates.delete(updated.id);
    return updated;
  }

  const name = String(input.name || '').trim();
  const url = String(input.url || '').trim();
  if (!name) throw new Error('请填写 MCP 服务名称');
  validateMcpUrl(url);

  let id = targetId || slugifyId(name);
  const existingIds = new Set(listMcpServerRecords().map(s => s.id));
  while (existingIds.has(id)) {
    id = `${slugifyId(name)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  const created: McpServerConfig = {
    id,
    name,
    url,
    description: input.description?.trim() || '自定义 HTTP MCP 工具服务',
    homepage: input.homepage?.trim() || undefined,
    docsUrl: input.docsUrl?.trim() || undefined,
    category: input.category?.trim() || 'custom',
    enabled: input.enabled ?? true,
    builtin: false,
    ...(input.headers && Object.keys(input.headers).length > 0 ? { headers: input.headers } : {}),
    ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
  };
  persisted.customServers.push(created);
  writePersistedStore(persisted);
  return created;
}

export function deleteMcpServer(id: string): boolean {
  if (BUILTIN_MCP_SERVERS.some(b => b.id === id)) {
    throw new Error('内置 MCP 服务不可删除，可在开关中停用');
  }
  const persisted = readPersistedStore();
  const next = persisted.customServers.filter(s => s.id !== id);
  if (next.length === persisted.customServers.length) return false;
  persisted.customServers = next;
  writePersistedStore(persisted);
  runtimeStates.delete(id);
  return true;
}

export async function connectMcpServer(
  id: string,
  options: { force?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<McpServerRuntimeState> {
  const server = getMcpServerRecord(id);
  if (!server) throw new Error(`未找到 MCP 服务: ${id}`);

  const current = getOrCreateRuntime(id);
  if (
    !options.force
    && current.status === 'connected'
    && current.tools.length > 0
    && current.lastConnectedAt
    && Date.now() - current.lastConnectedAt < TOOL_CACHE_TTL_MS
  ) {
    return current;
  }

  const pending = inFlightConnects.get(id);
  if (pending && !options.force) return pending;

  const task = (async (): Promise<McpServerRuntimeState> => {
    try {
      const init = await initializeMcpServer(server, options.fetchImpl);
      const listed = await listMcpTools(server, { sessionId: init.sessionId, fetchImpl: options.fetchImpl });
      const next: McpServerRuntimeState = {
        status: 'connected',
        lastConnectedAt: Date.now(),
        latencyMs: init.latencyMs,
        instructions: init.instructions,
        sessionId: listed.sessionId ?? init.sessionId,
        tools: listed.tools,
      };
      runtimeStates.set(id, next);
      return next;
    } catch (err: any) {
      const next: McpServerRuntimeState = {
        status: 'error',
        lastConnectedAt: Date.now(),
        error: err instanceof Error ? err.message : String(err),
        tools: current.tools,
        instructions: current.instructions,
      };
      runtimeStates.set(id, next);
      return next;
    } finally {
      inFlightConnects.delete(id);
    }
  })();

  inFlightConnects.set(id, task);
  return task;
}

export async function invokeMcpTool(
  serverId: string,
  toolName: string,
  args: Record<string, unknown>,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<McpToolCallResult> {
  const server = getMcpServerRecord(serverId);
  if (!server) {
    return {
      ok: false,
      serverId,
      tool: toolName,
      durationMs: 0,
      text: '',
      isError: true,
      error: `未找到 MCP 服务: ${serverId}`,
    };
  }
  const rt = getOrCreateRuntime(serverId);
  const result = await callMcpTool(server, toolName, args, {
    sessionId: rt.sessionId,
    timeoutMs: options.timeoutMs,
    fetchImpl: options.fetchImpl,
  });
  if (result.sessionId) {
    rt.sessionId = result.sessionId;
  }
  if (result.ok) {
    rt.status = 'connected';
    rt.lastConnectedAt = Date.now();
    rt.error = undefined;
  }
  return result;
}

/** Score a tool against a multi-word or Chinese/English query. */
function scoreToolMatch(server: McpServerRecord, tool: McpToolDefinition, tokens: string[], rawLower: string): number {
  const nameLower = tool.name.toLowerCase();
  const descLower = (tool.description || '').toLowerCase();
  const serverHay = `${server.id} ${server.name} ${(server.tags || []).join(' ')}`.toLowerCase();

  let score = 0;
  if (rawLower && nameLower === rawLower) score += 30;
  if (rawLower && nameLower.includes(rawLower)) score += 16;

  // Map common Chinese bioinformatics terms to English MCP tool names/descriptions
  const cnAliases: Array<[RegExp, string[]]> = [
    [/小麦|wheat/, ['wheat', 'watkins', 'iwgsc', 'gene', 'qtl', 'gwas']],
    [/基因|gene/, ['gene', 'resolve_gene', 'wheat_gene_view', 'function', 'annotate']],
    [/同源|homolog|ortholog/, ['homologues', 'rice_function', 'cultivars', 'neighbourhood']],
    [/突变|敲除|mutant|ems|tilling/, ['mutant', 'knockout', 'variant']],
    [/泛基因组|存在缺失|pav|watkins/, ['watkins', 'pangenome', 'pav', 'presence', 'haplotype']],
    [/单倍型|haplotype/, ['haplotype', 'panel_haplotypes', 'watkins_gene_haplotypes']],
    [/性状|表型|trait|yield|height|weight|抗病|锈病|rust/, ['trait', 'qtl', 'gwas', 'phenotype', 'editing_candidates']],
    [/序列|fasta|蛋白|cds|blast/, ['sequence', 'blast', 'protein_structure']],
    [/表达|expression|tpm/, ['expression', 'editing_candidates']],
    [/通路|pathway|代谢/, ['pathway', 'gene_pathways']],
    [/注释|功能|go|pfam|interpro/, ['function', 'annotation', 'annotate_genes']],
    [/文献|论文|paper|pubmed/, ['literature', 'paper']],
    [/种质|材料|品种|germplasm|accession/, ['germplasm', 'accession', 'watkins_accession']],
    [/标记|marker|kasp|ssr/, ['marker', 'find_marker']],
  ];

  const expanded = new Set(tokens);
  for (const [re, words] of cnAliases) {
    if (re.test(rawLower)) {
      for (const w of words) expanded.add(w);
    }
  }

  for (const tok of expanded) {
    if (tok.length < 2) continue;
    if (nameLower.includes(tok)) score += 8;
    else if (descLower.includes(tok)) score += 3;
    else if (serverHay.includes(tok)) score += 1;
  }
  return score;
}

/**
 * Search tools across all enabled MCP servers. Auto-connects cold enabled servers
 * concurrently with a tight grace timeout so AI turns stay fast and resilient.
 */
export async function searchEnabledMcpTools(
  query: string,
  options: { serverId?: string; limit?: number; fetchImpl?: typeof fetch } = {},
): Promise<SearchedMcpTool[]> {
  const limit = Math.max(1, Math.min(options.limit ?? 12, 30));
  const enabledServers = listMcpServerRecords().filter(s => s.enabled && (!options.serverId || s.id === options.serverId));
  if (enabledServers.length === 0) return [];

  await Promise.allSettled(
    enabledServers.map(s => connectMcpServer(s.id, { fetchImpl: options.fetchImpl })),
  );

  const rawLower = query.trim().toLowerCase();
  const tokens = rawLower.split(/[\s,，、;；:/()（）]+/).filter(Boolean);

  const matches: SearchedMcpTool[] = [];
  for (const server of enabledServers) {
    const rt = getOrCreateRuntime(server.id);
    for (const tool of rt.tools) {
      const score = rawLower ? scoreToolMatch(server, tool, tokens, rawLower) : 1;
      if (score > 0) {
        matches.push({ serverId: server.id, serverName: server.name, tool, score });
      }
    }
  }

  matches.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name));
  return matches.slice(0, limit);
}

/** Format a compact MCP routing block for the AI Agent system prompt. */
export function buildMcpPromptSummary(): string {
  const enabled = listMcpServerRecords().filter(s => s.enabled);
  if (enabled.length === 0) return '';

  const lines: string[] = [
    '## 已启用的 MCP 数据服务（支持直接调用 search_mcp_tools / call_mcp_tool）',
  ];
  for (const s of enabled) {
    const rt = runtimeStates.get(s.id);
    const countNote = rt?.tools?.length ? `（已发现 ${rt.tools.length} 个工具）` : '';
    lines.push(`- **${s.id}** (${s.name})${countNote}: ${s.description || s.url}`);
    if (s.id === 'askwheat') {
      lines.push(
        '  常用工具速查：resolve_gene(基因ID/符号互转), wheat_gene_view(同源/突变/单倍型全景), gene_function(GO/InterPro/Pfam), wheat_homologues(A/B/D与水稻大麦直系同源), wheat_mutants(EMS突变体), watkins_gene_presence / watkins_gene_haplotypes(Watkins泛基因组), wheat_qtl / gwas_associations(QTL与GWAS), gene_sequence(蛋白/CDS FASTA), blast_sequence(在线BLAST), gene_pathways(Plant Reactome), editing_candidates(基因编辑靶点), search_literature(小麦文献)。',
      );
    }
  }
  return lines.join('\n');
}

export function resetMcpRuntimeCacheForTest(): void {
  runtimeStates.clear();
  inFlightConnects.clear();
}
