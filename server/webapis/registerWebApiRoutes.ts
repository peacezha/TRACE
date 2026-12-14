// Web 数据资源路由：目录 / 单服务详情 / 调用 / 健康检测。
// 与主服务一致仅面向本机（server 只监听 127.0.0.1），这里再显式校验
// loopback 来源，防止意外绑定到非回环地址时把公共 API 调用能力暴露出去。

import type { Express, NextFunction, Request, Response } from 'express';
import {
  getWebApiService,
  isValidWebApiSpeciesId,
  WEB_API_CATEGORY_LABELS,
  WEB_API_SERVICES,
  WEB_API_SPECIES_META,
  WEB_API_SPECIES_ORDER,
  type WebApiCategory,
  type WebApiSpeciesId,
} from './registry';
import { invokeWebApi, summarizeWebApiService } from './invoke';
import { getCachedProbeAll, probeAllWebApis, probeWebApi, type WebApiProbeResult } from './health';
import { FEDERATED_BIO_TOOLS, runFederatedBioSearch } from './federatedSearch';
import { fetchProxiedBioImage } from './imageProxy';
import { SharedRequests } from './requestControl';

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

function readString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

// Request bodies have already been consumed by express.json(); only response
// closure reliably distinguishes a disconnected client from normal POST completion.
async function sendLookup(res: Response, lookup: (signal: AbortSignal) => Promise<unknown>): Promise<void> {
  if (res.destroyed) return;
  const controller = new AbortController();
  const disconnected = () => controller.abort();
  res.once('close', disconnected);
  try {
    const result = await lookup(controller.signal);
    if (!res.destroyed) res.json(result);
  } catch (error) {
    if (!controller.signal.aborted && !res.headersSent) {
      res.status(500).json({ ok: false, error: {
        code: 'internal_error', message: error instanceof Error ? error.message : '数据库查询失败',
      } });
    }
  } finally {
    res.off('close', disconnected);
  }
}

export function registerWebApiRoutes(app: Express): void {
  const sharedSearch = new SharedRequests<Awaited<ReturnType<typeof runFederatedBioSearch>>>();
  // 目录：全部服务摘要 + 类别统计 + 分物种统计 + 缓存的探针结果（不触发真实探测）。
  app.get('/api/webapis', loopbackOnly, (_req, res) => {
    const categories = {} as Record<WebApiCategory, { count: number; label: { zh: string; en: string } }>;
    for (const category of Object.keys(WEB_API_CATEGORY_LABELS) as WebApiCategory[]) {
      categories[category] = { count: 0, label: WEB_API_CATEGORY_LABELS[category] };
    }
    const speciesGroups = {} as Record<WebApiSpeciesId, { count: number; meta: typeof WEB_API_SPECIES_META[WebApiSpeciesId] }>;
    for (const sp of WEB_API_SPECIES_ORDER) {
      speciesGroups[sp] = { count: 0, meta: WEB_API_SPECIES_META[sp] };
    }
    for (const service of WEB_API_SERVICES) {
      categories[service.category].count += 1;
      for (const sp of service.species) {
        if (speciesGroups[sp]) speciesGroups[sp].count += 1;
      }
    }
    const cachedProbe = getCachedProbeAll();
    const probeByService = new Map<string, WebApiProbeResult>(
      (cachedProbe?.results || []).map(result => [result.serviceId, result]),
    );
    res.json({
      total: WEB_API_SERVICES.length,
      categories,
      speciesGroups,
      speciesOrder: WEB_API_SPECIES_ORDER,
      probeCache: cachedProbe ? { at: cachedProbe.at, ttlMs: 600_000 } : null,
      services: WEB_API_SERVICES.map(service => ({
        id: service.id,
        name: service.name,
        category: service.category,
        categoryLabel: WEB_API_CATEGORY_LABELS[service.category],
        species: service.species,
        description: service.description,
        homepage: service.homepage,
        docsUrl: service.docsUrl,
        ...(service.authNote ? { authNote: service.authNote } : {}),
        endpointCount: service.endpoints.length,
        endpoints: service.endpoints.map(endpoint => ({
          id: endpoint.id,
          name: endpoint.name,
          method: endpoint.method,
          path: endpoint.path,
        })),
        probe: probeByService.get(service.id) || null,
      })),
    });
  });

  // 联邦生信可视化检索：单次检索并发聚合多库并返回分面、结构化记录与科学图像画廊。
  app.get('/api/webapis/tools', loopbackOnly, (_req, res) => {
    res.json({ tools: FEDERATED_BIO_TOOLS });
  });

  // 受白名单保护的外部科学图像代理（RCSB PDB / AlphaFold / STRING / KEGG / Reactome / PubChem / ChEMBL / QuickGO 等）
  app.get('/api/webapis/image-proxy', loopbackOnly, async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'missing url parameter' });
      return;
    }
    const result = await fetchProxiedBioImage(rawUrl);
    if (result.ok === false) {
      res.status(result.status).json({ ok: false, error: result.message });
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Length', String(result.buffer.length));
    res.setHeader('Cache-Control', 'public, max-age=900');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(result.buffer);
  });

  app.post('/api/webapis/federated', loopbackOnly, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const query = readString(body, 'query').trim();
    if (!query) {
      res.status(400).json({ ok: false, error: { code: 'invalid_request', message: '请输入检索关键词或 ID' } });
      return;
    }
    const rawTool = readString(body, 'tool').trim() || 'all';
    const tool = FEDERATED_BIO_TOOLS.find(item => item.id === rawTool)?.id;
    const species = readString(body, 'species').trim() || 'all';
    if (!tool || (body.tool != null && typeof body.tool !== 'string')) {
      res.status(400).json({ ok: false, error: { code: 'invalid_request', message: '未知的检索专题，请重新选择' } });
      return;
    }
    if ((species !== 'all' && !isValidWebApiSpeciesId(species)) || (body.species != null && typeof body.species !== 'string')) {
      res.status(400).json({ ok: false, error: { code: 'invalid_request', message: '未知的物种分组，请重新选择' } });
      return;
    }
    const key = JSON.stringify([query, tool, species]);
    await sendLookup(res, async signal => {
      const result = await sharedSearch.run(key, signal, sharedSignal =>
        runFederatedBioSearch(query, tool, { species, signal: sharedSignal }),
      );
      return { ok: true, ...result };
    });
  });

  // 单服务详情：含端点参数说明与探针定义。
  app.get('/api/webapis/:id', loopbackOnly, (req, res) => {
    const service = getWebApiService(req.params.id);
    if (!service) {
      res.status(404).json({ ok: false, error: { code: 'unknown_service', message: `未注册的数据服务: ${req.params.id}` } });
      return;
    }
    const cachedProbe = getCachedProbeAll();
    res.json({
      ...summarizeWebApiService(service),
      baseUrl: service.baseUrl,
      endpoints: service.endpoints,
      probe: service.probe,
      lastProbe: cachedProbe?.results.find(result => result.serviceId === service.id) || null,
    });
  });

  // 调用：body { service, endpoint, params }。
  app.post('/api/webapis/invoke', loopbackOnly, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const service = readString(body, 'service');
    const endpoint = readString(body, 'endpoint');
    if (!service.trim() || !endpoint.trim()) {
      res.status(400).json({ ok: false, error: { code: 'invalid_request', message: 'body 需要 { service, endpoint, params? }' } });
      return;
    }
    const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
      ? body.params as Record<string, unknown>
      : {};
    await sendLookup(res, signal => invokeWebApi(service.trim(), endpoint.trim(), params, { signal }));
  });

  // 健康检测：body { service?, force? }；带 service 单测，否则全量（并发 6，10 分钟缓存）。
  app.post('/api/webapis/probe', loopbackOnly, async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const service = readString(body, 'service').trim();
    const force = body.force === true;
    await sendLookup(res, async signal => {
      if (service) {
        const result = await probeWebApi(service, signal);
        return { ok: result.ok, results: [result] };
      }
      const all = await probeAllWebApis(6, { force, signal });
      return {
        ok: all.results.every(result => result.ok),
        at: all.at,
        cached: all.cached,
        total: all.results.length,
        okCount: all.results.filter(result => result.ok).length,
        results: all.results,
      };
    });
  });
}
