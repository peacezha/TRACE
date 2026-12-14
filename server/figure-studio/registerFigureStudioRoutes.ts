import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { Express, Request, RequestHandler } from 'express';
import multer from 'multer';
import { resolveAgentTarget } from '../cluster/sessionRequest';
import type { AIProfile } from '../ai/types';
import { normalizeAIProfile } from '../ai/providerAdapters';
import {
  buildClusterDataSource,
  createFigureProject,
  deleteFigureProject,
  FigureProjectConflictError,
  figureUploadsDir,
  isFigureProject,
  inspectLocalDataFile,
  loadFigureProjects,
  materializeDemoDataset,
  resolveSafeAssetPath,
  saveGeneratedAsset,
  upsertFigureProject,
  type DemoDatasetId,
} from './figureStore';
import { listPlottingSkills, readPlottingSkillContent } from './plottingSkills';
import {
  executeClusterPlotScript,
  executeLocalPlotScript,
  figureDataTargetError,
  runFigureStudioChat,
  sanitizeSvgMarkup,
  type ClusterExecContext,
} from './figureGenerator';
import { decomposeSvgToCanvasLayers } from './svgDecomposer';

export interface FigureStudioRouteDeps {
  resolveCluster: (req: Request) => ClusterExecContext | null;
  getFallbackAiProfile: () => AIProfile | null;
}

function requestedTargetError(req: Request, cluster: ClusterExecContext | null): string | undefined {
  const targets = [req.get('X-SSH-Session-Id'), req.body?.sessionId, req.query.sessionId];
  for (const id of targets) {
    if (id == null || id === '') continue;
    if (typeof id === 'string') {
      const target = resolveAgentTarget(id, undefined, value => value === cluster?.sessionId);
      if (target.kind === 'cluster' || (target.kind === 'local' && !cluster)) continue;
    }
    return '指定的绘图集群已断开或与当前选择不一致，请重新选择计算环境。';
  }
}

function projectRoute(handler: RequestHandler): RequestHandler {
  return (req, res, next) => {
    try {
      handler(req, res, next);
    } catch (error) {
      if (error instanceof FigureProjectConflictError) {
        res.status(409).json({ code: 'figure_project_conflict', error: error.message, project: error.project });
        return;
      }
      res.status(500).json({
        code: 'figure_project_storage',
        error: '无法读写画板数据，原文件已保留。请检查磁盘空间、文件权限和 projects.json 格式。',
      });
    }
  };
}

function validVersion(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function registerFigureStudioRoutes(app: Express, deps: FigureStudioRouteDeps): void {
  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, figureUploadsDir()),
      filename: (_req, file, cb) => {
        const rawName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        const ext = path.extname(rawName).replace(/[^A-Za-z0-9.]/g, '') || '.dat';
        const stem = path.basename(rawName, path.extname(rawName)).replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_').slice(0, 40) || 'data';
        cb(null, `${stem}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}${ext}`);
      },
    }),
    limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max single scientific table/image upload
  });

  // 1. Curated Scientific Plotting Skills catalog
  app.get('/api/figure-studio/skills', (req, res) => {
    const query = typeof req.query.q === 'string' ? req.query.q : undefined;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    res.json({ skills: listPlottingSkills({ query, category }) });
  });

  app.get('/api/figure-studio/skills/:id', (req, res) => {
    const found = readPlottingSkillContent(decodeURIComponent(req.params.id), 16_000);
    if (!found) {
      res.status(404).json({ error: '未找到指定绘图技能' });
      return;
    }
    res.json(found);
  });

  // 2. Canvas Projects CRUD
  app.get('/api/figure-studio/projects', projectRoute((_req, res) => {
    res.json({ projects: loadFigureProjects() });
  }));

  app.post('/api/figure-studio/projects', projectRoute((req, res) => {
    const name = typeof req.body?.name === 'string' && req.body.name.trim()
      ? req.body.name.trim().slice(0, 80)
      : undefined;
    const created = createFigureProject(name);
    res.status(201).json({ project: created });
  }));

  app.put('/api/figure-studio/projects/:id', projectRoute((req, res) => {
    const { project, expectedUpdatedAt } = req.body || {};
    if (!isFigureProject(project) || project.id !== req.params.id
        || (expectedUpdatedAt != null && !validVersion(expectedUpdatedAt))) {
      res.status(400).json({ error: '无效的画板项目数据或保存版本' });
      return;
    }
    res.json({ project: upsertFigureProject(project, expectedUpdatedAt) });
  }));

  app.delete('/api/figure-studio/projects/:id', projectRoute((req, res) => {
    const { expectedUpdatedAt } = req.query;
    if (expectedUpdatedAt !== undefined && !validVersion(expectedUpdatedAt)) {
      res.status(400).json({ error: '无效的画板保存版本' });
      return;
    }
    res.json({ projects: deleteFigureProject(req.params.id, typeof expectedUpdatedAt === 'string' ? expectedUpdatedAt : undefined) });
  }));

  // 3. Upload local scientific data OR image directly onto canvas
  app.post('/api/figure-studio/upload-local', upload.single('file'), (req, res) => {
    const file = (req as any).file as Express.Multer.File | undefined;
    if (!file) {
      res.status(400).json({ error: '请选择要上传的本地文件' });
      return;
    }
    const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const ext = path.extname(originalName).toLowerCase();

    // 图片落盘到 assets 后不再依赖 multer 的上传临时文件。
    if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) {
      try {
        const rawBuf = fs.readFileSync(file.path);
        if (ext === '.svg') {
          const clean = sanitizeSvgMarkup(rawBuf.toString('utf8'));
          if (!clean) {
            res.status(400).json({ error: '未识别到有效的 SVG 图像' });
            return;
          }
          const saved = saveGeneratedAsset(Buffer.from(clean, 'utf8'), 'svg', path.basename(originalName, ext));
          res.json({
            kind: 'image',
            name: originalName,
            url: saved.url,
            svgMarkup: clean,
          });
          return;
        }
        const saved = saveGeneratedAsset(rawBuf, ext.slice(1), path.basename(originalName, ext));
        res.json({
          kind: 'image',
          name: originalName,
          url: saved.url,
        });
        return;
      } catch (err: any) {
        res.status(500).json({ error: `保存图片失败：${err?.message || String(err)}` });
        return;
      } finally {
        fs.rmSync(file.path, { force: true });
      }
    }

    try {
      const dataset = inspectLocalDataFile(file.path, originalName);
      res.json({ kind: 'dataset', dataset });
    } catch (err: any) {
      fs.rmSync(file.path, { force: true });
      res.status(500).json({ error: `解析本地数据失败：${err?.message || String(err)}` });
    }
  });

  // 4. Attach a remote cluster data file (peeking columns via SSH)
  app.post('/api/figure-studio/attach-cluster-file', async (req, res) => {
    const cluster = deps.resolveCluster(req);
    const targetError = requestedTargetError(req, cluster);
    if (!cluster || targetError) {
      res.status(400).json({ error: targetError || '请先连接目标计算集群后再挂载集群数据文件' });
      return;
    }
    const rawPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    if (!rawPath || /[\0\r\n]/.test(rawPath)) {
      res.status(400).json({ error: '请提供有效的集群文件路径' });
      return;
    }
    const expanded = rawPath === '~' && cluster.home
      ? cluster.home
      : rawPath.startsWith('~/') && cluster.home
        ? `${cluster.home.replace(/\/+$/, '')}/${rawPath.slice(2)}`
        : rawPath;
    try {
      const quoted = `'${expanded.replace(/'/g, `'\\''`)}'`;
      const probe = await cluster.execDetailed(
        `test -f ${quoted} && stat -c '%s' -- ${quoted} && head -c 16384 -- ${quoted}`,
        15_000,
      );
      const header = /^(\d+)\r?\n/.exec(probe.stdout);
      if (probe.exitCode !== 0 || !header) {
        res.status(404).json({ error: `集群文件不存在或无权读取：${expanded}` });
        return;
      }
      const sizeNum = Number(header[1]);
      const headPart = probe.stdout.slice(header[0].length);
      const dataset = buildClusterDataSource({
        remotePath: expanded,
        sessionId: cluster.sessionId,
        clusterLabel: cluster.label,
        headText: headPart,
        size: Number.isFinite(sizeNum) ? sizeNum : undefined,
      });
      res.json({ dataset });
    } catch (err: any) {
      res.status(500).json({ error: `读取集群文件失败：${err?.message || String(err)}` });
    }
  });

  // 5. Attach built-in demo scientific dataset
  app.post('/api/figure-studio/attach-demo', (req, res) => {
    const demoId = String(req.body?.demoId || 'volcano-deg') as DemoDatasetId;
    if (!['volcano-deg', 'expression-heatmap', 'kegg-enrichment'].includes(demoId)) {
      res.status(400).json({ error: '未知示例数据集' });
      return;
    }
    try {
      const dataset = materializeDemoDataset(demoId);
      res.json({ dataset });
    } catch (err: any) {
      res.status(500).json({ error: `生成示例数据集失败：${err?.message || String(err)}` });
    }
  });

  // 6. Direct script re-execution from Canvas Code Inspector
  app.post('/api/figure-studio/run-script', async (req, res) => {
    const language = req.body?.language === 'r'
      ? 'r'
      : req.body?.language === 'javascript'
        ? 'javascript'
        : 'python';
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const executedOn = req.body?.executedOn === 'cluster' ? 'cluster' : 'local';
    if (!code.trim()) {
      res.status(400).json({ error: '脚本内容不能为空' });
      return;
    }
    const journalStyle = typeof req.body?.journalStyle === 'string' ? req.body.journalStyle : 'nature';
    const controller = new AbortController();
    res.once('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const { signal } = controller;
    try {
      if (executedOn === 'cluster') {
        if (language === 'javascript') {
          res.status(400).json({ error: '内置 JavaScript 绘图引擎仅支持本机运行。' });
          return;
        }
        const cluster = deps.resolveCluster(req);
        const sources = Array.isArray(req.body?.dataSources) ? req.body.dataSources : [];
        const targetError = requestedTargetError(req, cluster) || figureDataTargetError(sources, cluster);
        if (!cluster || targetError) {
          res.status(400).json({ error: targetError || '集群未连接，无法在集群重跑脚本' });
          return;
        }
        const out = await executeClusterPlotScript({ cluster, language, code, journalStyle: journalStyle as any, signal });
        if (!signal.aborted) res.json(out);
        return;
      }
      const out = await executeLocalPlotScript({ language, code, journalStyle: journalStyle as any, signal });
      if (!signal.aborted) res.json(out);
    } catch (err: any) {
      if (!signal.aborted) res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // 6b. On-demand SVG decomposition into movable canvas layers
  app.post('/api/figure-studio/decompose-svg', (req, res) => {
    const rawSvg = typeof req.body?.svgMarkup === 'string' ? req.body.svgMarkup : '';
    const clean = sanitizeSvgMarkup(rawSvg);
    if (!clean) {
      res.status(400).json({ error: '无效的矢量 SVG 内容，无法拆分图层' });
      return;
    }
    const granularity = req.body?.granularity === 'atomic' ? 'atomic' : 'fine';
    const items = decomposeSvgToCanvasLayers(clean, {
      title: typeof req.body?.title === 'string' && req.body.title.trim() ? req.body.title.trim() : '矢量图',
      originX: Number(req.body?.x) || 40,
      originY: Number(req.body?.y) || 40,
      targetWidth: Math.max(24, Number(req.body?.width) || 560),
      targetHeight: Math.max(24, Number(req.body?.height) || 400),
      startZIndex: Math.max(1, Number(req.body?.zIndex) || 1),
      groupId: typeof req.body?.groupId === 'string' && req.body.groupId.trim() ? req.body.groupId.trim() : undefined,
      fontFamily: typeof req.body?.fontFamily === 'string' ? req.body.fontFamily : undefined,
      script: req.body?.script,
      granularity,
    });
    if (!items || items.length < 2) {
      res.json({ decomposed: false, items: [], message: '该 SVG 已是最小独立矢量单元，无需继续拆分。' });
      return;
    }
    res.json({ decomposed: true, items });
  });

  // 7. Serve generated & uploaded canvas assets safely
  app.get('/api/figure-studio/assets/:filename', (req, res) => {
    const full = resolveSafeAssetPath(req.params.filename);
    if (!full) {
      res.status(404).end();
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (full.endsWith('.svg')) {
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    }
    res.sendFile(full);
  });

  // 8. Conversational AI Plotting SSE endpoint
  app.post('/api/figure-studio/chat/stream', async (req, res) => {
    const rawProfile = req.body?.profile;
    const fallback = deps.getFallbackAiProfile();
    const profile = normalizeAIProfile(rawProfile && rawProfile.apiKey ? rawProfile : (fallback || {}));
    if (!profile.apiKey) {
      res.status(400).json({ error: '请先在 AI 设置中配置模型 API Key 后再使用科研绘图对话。' });
      return;
    }

    const messages = Array.isArray(req.body?.messages)
      ? req.body.messages
        .filter((m: any) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
        .map((m: any) => ({ role: m.role as 'user' | 'assistant', content: m.content }))
      : [];
    if (messages.length === 0) {
      res.status(400).json({ error: '请输入绘图需求描述' });
      return;
    }

    const cluster = deps.resolveCluster(req);
    const dataSources = Array.isArray(req.body?.dataSources) ? req.body.dataSources : [];
    const targetError = requestedTargetError(req, cluster) || figureDataTargetError(dataSources, cluster);
    if (targetError) {
      res.status(400).json({ error: targetError });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    const heartbeat = setInterval(() => {
      if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
    }, 15_000);
    heartbeat.unref?.();
    // Node 18/22 中 req.on('close') 在请求体被 express.json() 读完后立刻触发，
    // 必须监听响应流 res.on('close') 才能准确识别客户端真实断开连接。
    res.on('close', () => {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        console.log('[FigureStudio] client disconnected before stream ended, aborting');
        abortController.abort();
      }
    });

    const send = (payload: unknown) => {
      if (res.destroyed || res.writableEnded || abortController.signal.aborted) return;
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    const startTs = Date.now();
    console.log(
      '[FigureStudio] chat start provider=%s model=%s messages=%d datasets=%d manualSkills=%d',
      profile.provider,
      profile.model,
      messages.length,
      Array.isArray(req.body?.dataSources) ? req.body.dataSources.length : 0,
      Array.isArray(req.body?.selectedSkillIds) ? req.body.selectedSkillIds.length : 0,
    );

    try {
      await runFigureStudioChat({
        profile,
        messages,
        artboard: req.body?.artboard || { presetId: 'graphical-abstract', label: '图形摘要', width: 1200, height: 675, background: '#FFFFFF', dpi: 300 },
        journalStyle: req.body?.journalStyle || 'nature',
        selectedSkillIds: Array.isArray(req.body?.selectedSkillIds) ? req.body.selectedSkillIds : [],
        dataSources,
        currentItems: Array.isArray(req.body?.currentItems) ? req.body.currentItems : [],
        cluster,
        signal: abortController.signal,
        onEvent: send,
      });
      console.log('[FigureStudio] chat finished elapsed=%dms', Date.now() - startTs);
    } catch (err: any) {
      console.error('[FigureStudio] chat error elapsed=%dms err=%s', Date.now() - startTs, err?.message || String(err));
      send({ type: 'error', error: err?.message || String(err) });
    } finally {
      clearInterval(heartbeat);
      if (!res.destroyed && !res.writableEnded) res.end();
    }
  });
}
