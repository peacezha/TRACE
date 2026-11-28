import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { callMcpTool, initializeMcpServer, listMcpTools, parseMcpResponseText, validateMcpUrl } from './mcpClient';

const { state } = vi.hoisted(() => ({ state: { tmpRoot: '' } }));

vi.mock('../paths', () => ({
  appPath: (...segments: string[]) => path.join(process.cwd(), ...segments),
  dataPath: (...segments: string[]) => path.join(state.tmpRoot, ...segments),
  ensureDir: (dir: string) => {
    require('node:fs').mkdirSync(dir, { recursive: true });
    return dir;
  },
}));

describe('MCP client protocol', () => {
  it('validates HTTP(S) URLs and rejects metadata endpoints and invalid schemes', () => {
    expect(validateMcpUrl('https://askwheat.plantdatabases.org/mcp').hostname).toBe('askwheat.plantdatabases.org');
    expect(validateMcpUrl('http://127.0.0.1:8080/mcp').hostname).toBe('127.0.0.1');
    expect(() => validateMcpUrl('file:///etc/passwd')).toThrow();
    expect(() => validateMcpUrl('http://169.254.169.254/latest/meta-data')).toThrow();
  });

  it('parses both plain JSON and SSE event-stream JSON-RPC frames', () => {
    const plain = parseMcpResponseText('{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}', 'application/json', 1);
    expect(plain.result.tools).toEqual([]);

    const sse = [
      'event: message',
      'data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":1}}',
      '',
      'event: message',
      'data: {"jsonrpc":"2.0","id":2,"result":{"content":[{"type":"text","text":"{\\"gene\\":\\"Lr34\\"}"}]}}',
    ].join('\n');
    const parsedSse = parseMcpResponseText(sse, 'text/event-stream', 2);
    expect(parsedSse.id).toBe(2);
    expect(parsedSse.result.content[0].text).toContain('Lr34');
  });

  it('initializes, propagates Mcp-Session-Id, lists tools, and parses structured JSON tool outputs', async () => {
    const seenHeaders: Array<Record<string, string>> = [];
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers || {}) as Record<string, string>;
      seenHeaders.push({ ...headers });
      const body = JSON.parse(String(init?.body || '{}'));
      if (body.method === 'initialize') {
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { serverInfo: { name: 'askWheat', version: '1.0' }, instructions: 'Use resolve_gene first.' },
        }), { status: 200, headers: { 'content-type': 'application/json', 'Mcp-Session-Id': 'sid-123' } });
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.method === 'tools/list') {
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            tools: [{ name: 'resolve_gene', description: 'Resolve wheat gene ID', inputSchema: { type: 'object', properties: { identifier: { type: 'string' } }, required: ['identifier'] } }],
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (body.method === 'tools/call') {
        return new Response(JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: {
            content: [{ type: 'text', text: JSON.stringify({ gene: 'TraesCS7D02G080300', symbol: 'Lr34' }) }],
          },
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const server = { id: 'askwheat', url: 'https://askwheat.plantdatabases.org/mcp' };
    const initRes = await initializeMcpServer(server, fetchMock);
    expect(initRes.sessionId).toBe('sid-123');
    expect(initRes.instructions).toContain('resolve_gene');

    const listed = await listMcpTools(server, { sessionId: initRes.sessionId, fetchImpl: fetchMock });
    expect(listed.tools).toHaveLength(1);
    expect(listed.tools[0].name).toBe('resolve_gene');

    const callRes = await callMcpTool(server, 'resolve_gene', { identifier: 'Lr34' }, { sessionId: initRes.sessionId, fetchImpl: fetchMock });
    expect(callRes.ok).toBe(true);
    expect(callRes.parsed).toEqual({ gene: 'TraesCS7D02G080300', symbol: 'Lr34' });
    expect(seenHeaders.some(h => h['Mcp-Session-Id'] === 'sid-123')).toBe(true);
  });
});

describe('MCP registry', () => {
  beforeEach(async () => {
    state.tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'trace-lab-mcp-'));
    vi.resetModules();
  });

  it('pre-registers askWheat and supports custom MCP CRUD + bilingual tool search', async () => {
    const reg = await import('./mcpRegistry');
    reg.resetMcpRuntimeCacheForTest();

    const list = reg.listMcpServerSummaries();
    expect(list.some(s => s.id === 'askwheat' && s.enabled && s.builtin)).toBe(true);

    const custom = reg.upsertMcpServer({
      name: 'My Bio MCP',
      url: 'https://example.org/mcp',
      description: 'Custom analysis tools',
    });
    expect(custom.id).toBe('my-bio-mcp');
    expect(reg.listMcpServerRecords().some(s => s.id === custom.id)).toBe(true);

    // Built-in cannot be deleted, custom can be deleted
    expect(() => reg.deleteMcpServer('askwheat')).toThrow();
    expect(reg.deleteMcpServer(custom.id)).toBe(true);
    expect(reg.getMcpServerRecord(custom.id)).toBeUndefined();

    // Prompt summary includes askWheat guidance
    expect(reg.buildMcpPromptSummary()).toContain('askwheat');
    expect(reg.buildMcpPromptSummary()).toContain('resolve_gene');
  });
});
