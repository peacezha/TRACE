// Generic Streamable HTTP Model Context Protocol (MCP) JSON-RPC 2.0 client.
// Supports both application/json and text/event-stream (SSE) responses,
// Mcp-Session-Id propagation, tool schema discovery, and structured tool calls.

export interface McpToolInputSchema {
  type?: string;
  properties?: Record<string, {
    type?: string | string[];
    description?: string;
    enum?: unknown[];
    default?: unknown;
    items?: unknown;
  }>;
  required?: string[];
  [key: string]: unknown;
}

export interface McpToolDefinition {
  name: string;
  description?: string;
  inputSchema?: McpToolInputSchema;
}

export interface McpServerConfig {
  id: string;
  name: string;
  url: string;
  description?: string;
  homepage?: string;
  docsUrl?: string;
  category?: string;
  enabled: boolean;
  builtin?: boolean;
  headers?: Record<string, string>;
  tags?: string[];
}

export interface McpInitializeResult {
  serverInfo?: { name?: string; version?: string };
  protocolVersion?: string;
  instructions?: string;
  capabilities?: Record<string, unknown>;
  sessionId?: string;
  latencyMs: number;
}

export interface McpContentItem {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
  resource?: { uri?: string; text?: string; mimeType?: string };
  [key: string]: unknown;
}

export interface McpToolCallResult {
  ok: boolean;
  serverId: string;
  tool: string;
  durationMs: number;
  text: string;
  parsed?: unknown;
  content?: McpContentItem[];
  isError?: boolean;
  error?: string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const INIT_TIMEOUT_MS = 18_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const PROTOCOL_VERSION = '2025-03-26';
const CLIENT_INFO = { name: 'trace-lab', version: '1.9.0' };

/** Validate MCP HTTP endpoint URL; block non-HTTP(S) schemes and cloud metadata endpoints. */
export function validateMcpUrl(raw: string): URL {
  const trimmed = String(raw || '').trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无效的 MCP 服务地址: ${trimmed}`);
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`MCP 地址仅支持 http/https 协议: ${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  // Block cloud metadata link-local hosts (SSRF guard)
  if (host === '169.254.169.254' || host === 'metadata.google.internal' || host.startsWith('169.254.')) {
    throw new Error(`禁止访问受限元数据地址: ${host}`);
  }
  return parsed;
}

/**
 * Parse JSON-RPC 2.0 response payload from either application/json or text/event-stream (SSE).
 * When an SSE stream carries multiple JSON-RPC frames (e.g. notifications + final result),
 * returns the frame matching `expectedId` or the last frame containing `result` / `error`.
 */
export function parseMcpResponseText(raw: string, contentType = '', expectedId?: number): any {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const looksLikeSse = /text\/event-stream/i.test(contentType)
    || /(?:^|\n)(?:event:|data:)/m.test(trimmed);

  if (!looksLikeSse) {
    return JSON.parse(trimmed);
  }

  const messages: any[] = [];
  const blocks = trimmed.split(/\r?\n\r?\n+/);
  for (const block of blocks) {
    const dataLines: string[] = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) continue;
    const payload = dataLines.join('\n').trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      messages.push(JSON.parse(payload));
    } catch {
      // Ignore non-JSON SSE keepalive/comment frames
    }
  }

  if (messages.length === 0) {
    throw new Error('MCP SSE 响应中未解析到有效的 JSON-RPC 消息');
  }
  if (expectedId !== undefined) {
    const exact = messages.find(m => m && m.id === expectedId);
    if (exact) return exact;
  }
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] && ('result' in messages[i] || 'error' in messages[i])) {
      return messages[i];
    }
  }
  return messages[messages.length - 1];
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        const keep = value.byteLength - (total - maxBytes);
        if (keep > 0) chunks.push(value.subarray(0, keep));
        break;
      }
      chunks.push(value);
    }
  } finally {
    try { await reader.cancel(); } catch { /* ignore */ }
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf8');
}

let rpcSeq = 1;

async function sendRpc(
  server: Pick<McpServerConfig, 'url' | 'headers'>,
  method: string,
  params: Record<string, unknown>,
  options: { sessionId?: string; timeoutMs?: number; notification?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<{ data: any; sessionId?: string; latencyMs: number }> {
  const url = validateMcpUrl(server.url);
  const id = options.notification ? undefined : rpcSeq++;
  const body = JSON.stringify(
    options.notification
      ? { jsonrpc: '2.0', method, params }
      : { jsonrpc: '2.0', id, method, params },
  );

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
    'User-Agent': 'TRACE-Lab/1.9 (MCP Client)',
    ...(server.headers || {}),
  };
  if (options.sessionId) {
    headers['Mcp-Session-Id'] = options.sessionId;
  }

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  const fetchFn = options.fetchImpl ?? fetch;

  try {
    const response = await fetchFn(url.toString(), {
      method: 'POST',
      headers,
      body,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - startedAt;
    const nextSessionId = response.headers.get('mcp-session-id') || response.headers.get('Mcp-Session-Id') || options.sessionId;

    if (options.notification && (response.status === 202 || response.status === 204 || response.ok)) {
      return { data: null, sessionId: nextSessionId, latencyMs };
    }

    const contentType = response.headers.get('content-type') || '';
    const text = await readBoundedText(response, MAX_RESPONSE_BYTES);

    if (!response.ok) {
      let detail = text.slice(0, 300);
      try {
        const errObj = parseMcpResponseText(text, contentType, id);
        if (errObj?.error?.message) detail = String(errObj.error.message);
      } catch { /* keep raw slice */ }
      throw new Error(`HTTP ${response.status}: ${detail || response.statusText}`);
    }

    if (!text.trim()) {
      return { data: null, sessionId: nextSessionId, latencyMs };
    }

    const payload = parseMcpResponseText(text, contentType, id);
    if (payload?.error) {
      const code = payload.error.code !== undefined ? `[${payload.error.code}] ` : '';
      throw new Error(`${code}${payload.error.message || 'MCP JSON-RPC error'}`);
    }
    return { data: payload?.result ?? payload, sessionId: nextSessionId, latencyMs };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw new Error(`MCP 请求超时（>${Math.round(timeoutMs / 1000)}s）`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function initializeMcpServer(
  server: Pick<McpServerConfig, 'url' | 'headers'>,
  fetchImpl?: typeof fetch,
): Promise<McpInitializeResult> {
  const { data, sessionId, latencyMs } = await sendRpc(
    server,
    'initialize',
    {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: CLIENT_INFO,
    },
    { timeoutMs: INIT_TIMEOUT_MS, fetchImpl },
  );

  // Best-effort initialized notification (some stateless MCP servers return 200/202/400 — ignore errors)
  await sendRpc(server, 'notifications/initialized', {}, {
    sessionId,
    timeoutMs: 5_000,
    notification: true,
    fetchImpl,
  }).catch(() => {});

  return {
    serverInfo: data?.serverInfo,
    protocolVersion: data?.protocolVersion,
    instructions: typeof data?.instructions === 'string' ? data.instructions : undefined,
    capabilities: data?.capabilities,
    sessionId,
    latencyMs,
  };
}

export async function listMcpTools(
  server: Pick<McpServerConfig, 'url' | 'headers'>,
  options: { sessionId?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ tools: McpToolDefinition[]; sessionId?: string }> {
  const tools: McpToolDefinition[] = [];
  let cursor: string | undefined;
  let sessionId = options.sessionId;
  const maxPages = 10;

  for (let page = 0; page < maxPages; page++) {
    const params: Record<string, unknown> = cursor ? { cursor } : {};
    const { data, sessionId: nextSid } = await sendRpc(server, 'tools/list', params, {
      sessionId,
      timeoutMs: INIT_TIMEOUT_MS,
      fetchImpl: options.fetchImpl,
    });
    sessionId = nextSid ?? sessionId;
    const pageTools = Array.isArray(data?.tools) ? data.tools : [];
    for (const item of pageTools) {
      if (item && typeof item.name === 'string') {
        tools.push({
          name: item.name,
          description: typeof item.description === 'string' ? item.description : undefined,
          inputSchema: item.inputSchema && typeof item.inputSchema === 'object' ? item.inputSchema : undefined,
        });
      }
    }
    if (typeof data?.nextCursor === 'string' && data.nextCursor) {
      cursor = data.nextCursor;
    } else {
      break;
    }
  }

  return { tools, sessionId };
}

function tryParseStructuredJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export async function callMcpTool(
  server: Pick<McpServerConfig, 'id' | 'url' | 'headers'>,
  toolName: string,
  args: Record<string, unknown>,
  options: { sessionId?: string; timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<McpToolCallResult & { sessionId?: string }> {
  const startedAt = Date.now();
  try {
    let sessionId = options.sessionId;
    const execute = (sid?: string) => sendRpc(
      server,
      'tools/call',
      { name: toolName, arguments: args || {} },
      { sessionId: sid, timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, fetchImpl: options.fetchImpl },
    );

    let res: { data: any; sessionId?: string; latencyMs: number };
    try {
      res = await execute(sessionId);
    } catch (firstErr: any) {
      // If session expired or server requires fresh initialize first, initialize once and retry.
      const msg = String(firstErr?.message || '');
      if (/session|400|404|init/i.test(msg)) {
        const init = await initializeMcpServer(server, options.fetchImpl);
        sessionId = init.sessionId;
        res = await execute(sessionId);
      } else {
        throw firstErr;
      }
    }

    const durationMs = Date.now() - startedAt;
    const raw = res.data;
    const content: McpContentItem[] = Array.isArray(raw?.content) ? raw.content : [];
    const textParts: string[] = [];
    for (const item of content) {
      if (item?.type === 'text' && typeof item.text === 'string') {
        textParts.push(item.text);
      } else if (item?.resource?.text) {
        textParts.push(item.resource.text);
      }
    }
    const text = textParts.length > 0
      ? textParts.join('\n\n')
      : (raw?.structuredContent !== undefined
        ? JSON.stringify(raw.structuredContent, null, 2)
        : (typeof raw === 'string' ? raw : JSON.stringify(raw, null, 2)));

    const parsed = raw?.structuredContent !== undefined
      ? raw.structuredContent
      : tryParseStructuredJson(text);

    const isError = Boolean(raw?.isError);
    return {
      ok: !isError,
      serverId: server.id,
      tool: toolName,
      durationMs,
      text,
      ...(parsed !== undefined ? { parsed } : {}),
      content,
      isError,
      ...(isError ? { error: text.slice(0, 400) || 'MCP tool returned an error' } : {}),
      sessionId: res.sessionId ?? sessionId,
    };
  } catch (err: any) {
    return {
      ok: false,
      serverId: server.id,
      tool: toolName,
      durationMs: Date.now() - startedAt,
      text: '',
      isError: true,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
