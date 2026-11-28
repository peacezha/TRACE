// Express routes for MCP server registry, live discovery, and tool invocation.
// Loopback-only guard mirrors server/webapis/registerWebApiRoutes.ts.

import type { Express, NextFunction, Request, Response } from 'express';
import {
  connectMcpServer,
  deleteMcpServer,
  getMcpServerRecord,
  invokeMcpTool,
  listMcpServerSummaries,
  searchEnabledMcpTools,
  upsertMcpServer,
} from './mcpRegistry';

function isLoopbackRequest(req: Request): boolean {
  const address = req.socket.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function loopbackOnly(req: Request, res: Response, next: NextFunction): void {
  if (!isLoopbackRequest(req)) {
    res.status(403).json({ error: 'forbidden', message: '仅允许本机（loopback）访问' });
    return;
  }
  next();
}

export function registerMcpRoutes(app: Express): void {
  app.get('/api/mcp/servers', loopbackOnly, (_req, res) => {
    const servers = listMcpServerSummaries();
    res.json({ ok: true, total: servers.length, servers });
  });

  app.post('/api/mcp/servers', loopbackOnly, (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const server = upsertMcpServer(body);
      res.status(201).json({ ok: true, server });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.put('/api/mcp/servers/:id', loopbackOnly, (req, res) => {
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const server = upsertMcpServer({ ...body, id: req.params.id });
      res.json({ ok: true, server });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/mcp/servers/:id', loopbackOnly, (req, res) => {
    try {
      const removed = deleteMcpServer(req.params.id);
      if (!removed) {
        res.status(404).json({ ok: false, error: `未找到 MCP 服务: ${req.params.id}` });
        return;
      }
      res.json({ ok: true });
    } catch (err: any) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:id/connect', loopbackOnly, async (req, res) => {
    try {
      const force = req.body?.force === true;
      const state = await connectMcpServer(req.params.id, { force });
      const server = getMcpServerRecord(req.params.id);
      res.json({
        ok: state.status === 'connected',
        server: server ? {
          ...server,
          status: state.status,
          toolCount: state.tools.length,
          lastConnectedAt: state.lastConnectedAt,
          latencyMs: state.latencyMs,
          error: state.error,
          instructions: state.instructions,
        } : undefined,
        tools: state.tools,
        error: state.error,
      });
    } catch (err: any) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/mcp/servers/:id/tools', loopbackOnly, async (req, res) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const state = await connectMcpServer(req.params.id, { force: refresh });
      const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
      const tools = q
        ? state.tools.filter(t => `${t.name} ${t.description || ''}`.toLowerCase().includes(q))
        : state.tools;
      res.json({
        ok: state.status === 'connected',
        status: state.status,
        total: state.tools.length,
        tools,
        instructions: state.instructions,
        error: state.error,
      });
    } catch (err: any) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/mcp/servers/:id/call', loopbackOnly, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const tool = typeof body.tool === 'string' ? body.tool.trim() : '';
    if (!tool) {
      res.status(400).json({ ok: false, error: '需要指定 tool 名称' });
      return;
    }
    const args = body.arguments && typeof body.arguments === 'object' && !Array.isArray(body.arguments)
      ? body.arguments as Record<string, unknown>
      : (body.params && typeof body.params === 'object' && !Array.isArray(body.params)
        ? body.params as Record<string, unknown>
        : {});
    const result = await invokeMcpTool(req.params.id, tool, args);
    res.json(result);
  });

  app.get('/api/mcp/tools/search', loopbackOnly, async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const serverId = typeof req.query.serverId === 'string' && req.query.serverId.trim() ? req.query.serverId.trim() : undefined;
    const limit = Number(req.query.limit) || 15;
    const matches = await searchEnabledMcpTools(q, { serverId, limit });
    res.json({ ok: true, total: matches.length, matches });
  });
}
