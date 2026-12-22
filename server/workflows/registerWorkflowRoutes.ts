import type { Express, Request, Response } from 'express';
import { generateText } from 'ai';
import { buildModel } from '../ai/agentRunner';
import { profileFromBody } from '../ai/contextBuilder';
import type { AIProfile } from '../ai/types';
import { deleteWorkflow, loadWorkflows, setWorkflowLifecycle, upsertWorkflow } from './workflowStore';
import { matchWorkflows } from './workflowMatch';
import { sanitizeManifest } from './flowManifest';
import {
  auditParameterCoverage, checkToolsInBioconda, extractEvidenceInventory, extractJsonObject,
  fetchPaperTextByDoi, fetchRepoCodeExcerpt, findRepoUrls, learnWorkflowFromText, normalizeDoi,
  markParameterEvidenceCoverage, paperModelOptions, paperTemperatureOption,
  parameterEvidenceFromInventory, parseWorkflowJson, preparePaperContext, rawDataFromEvidence,
  repairWorkflowJsonWithModel, reviseWorkflowDraftWithFeedback,
} from './learnFromPaper';
import {
  evaluatePaperReproducibility, evaluatePaperWorkflow, PAPER_IMPORTER_VERSION,
  recomputePaperImportAudit, sanitizePaperExtractionMeta,
} from './paperWorkflowQuality';
import {
  deleteLearnDraft, getLearnDraft, listLearnDrafts, saveLearnDraft, updateLearnDraft,
} from './learnDraftStore';
import type {
  LearnProgressEvent, PaperPdfMetadata, PaperToolCheckItem, Workflow, WorkflowPaperImport, WorkflowParam, WorkflowStep,
} from './workflowTypes';
import { hasUsablePaperSteps, recoverPaperWorkflow, scanPaperAnalysis } from './paperLearningRecovery';
import {
  attachPublicDataDownload, resolvePaperPublicData, restoreInlineDataPayload, stripInlineDataPayload,
} from './paperPublicData';

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ success: false, error: message });
}

function validateServerProfile(profile: AIProfile, locale: 'zh-CN' | 'en-US'): string | null {
  const en = locale === 'en-US';
  if (!profile.apiKey) return en ? 'Missing API Key or model credentials. Please configure AI settings first.' : '缺少 API Key 或模型凭据，请先在 AI 设置中完成配置';
  if (!profile.model?.trim()) return en ? 'No AI model selected. Please choose a model in AI settings.' : '尚未选择 AI 模型，请先在 AI 设置中选择模型';
  return null;
}

function normalizeUserRepoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const found = findRepoUrls(raw.trim());
  return found[0] || null;
}

function sanitizePdfMeta(value: unknown): PaperPdfMetadata | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  const pagesRead = Math.max(0, Math.round(Number(raw.pagesRead) || 0));
  const totalPages = Math.max(0, Math.round(Number(raw.totalPages) || 0));
  if (!pagesRead || !totalPages) return undefined;
  const skippedRanges = Array.isArray(raw.skippedRanges)
    ? raw.skippedRanges.map(v => String(v ?? '').trim()).filter(Boolean).slice(0, 20)
    : undefined;
  return { pagesRead, totalPages, ...(skippedRanges?.length ? { skippedRanges } : {}) };
}

function sanitizeSoftwareCheck(value: unknown): PaperToolCheckItem[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter(item => item && typeof item === 'object')
    .map((item: any): PaperToolCheckItem => ({
      name: String(item.name || '').trim().slice(0, 150),
      status: item.status === 'ok' || item.status === 'missing' ? item.status : 'unknown',
      ...(item.hit ? { hit: String(item.hit).trim().slice(0, 150) } : {}),
    }))
    .filter(item => item.name)
    .slice(0, 30);
  return items.length ? items : undefined;
}

export function sanitizeSteps(value: unknown): WorkflowStep[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(s => s && typeof s === 'object')
    .map((s: any): WorkflowStep => {
      const step: WorkflowStep = {
        title: String(s.title || '').trim(),
        command: String(s.command || '').trim(),
        notes: s.notes ? String(s.notes) : undefined,
        optional: Boolean(s.optional),
      };
      const stepId = String(s.id || '').trim();
      if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(stepId)) step.id = stepId.slice(0, 100);
      if (Array.isArray(s.dependsOn)) {
        const dependencies: string[] = (s.dependsOn as unknown[])
          .map((value: unknown) => String(value).trim())
          .filter((value: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value))
          .slice(0, 100);
        step.dependsOn = [...new Set<string>(dependencies)];
      }
      const phase = String(s.phase || '').trim();
      if (phase) step.phase = phase.slice(0, 100);
      if (Array.isArray(s.params)) {
        const params = sanitizeParams(s.params);
        if (params.length > 0) step.params = params;
      }
      if (s.agent && typeof s.agent === 'object') {
        const kind = ['decision', 'compute', 'qc', 'report'].includes(String(s.agent.kind))
          ? s.agent.kind as NonNullable<WorkflowStep['agent']>['kind']
          : 'compute';
        const skillRefs = Array.isArray(s.agent.skillRefs)
          ? s.agent.skillRefs.map((v: unknown) => String(v).trim()).filter(Boolean).slice(0, 30)
          : undefined;
        const sourceType = ['bioskills', 'paper', 'repository', 'user'].includes(String(s.agent.sourceType))
          ? s.agent.sourceType as NonNullable<WorkflowStep['agent']>['sourceType']
          : undefined;
        const confidence = ['high', 'medium', 'low'].includes(String(s.agent.confidence))
          ? s.agent.confidence as NonNullable<WorkflowStep['agent']>['confidence']
          : undefined;
        const inputs = Array.isArray(s.agent.inputs)
          ? s.agent.inputs.map((v: unknown) => String(v).trim()).filter(Boolean).slice(0, 30)
          : undefined;
        const outputs = Array.isArray(s.agent.outputs)
          ? s.agent.outputs.map((v: unknown) => String(v).trim()).filter(Boolean).slice(0, 30)
          : undefined;
        step.agent = {
          kind,
          ...(sourceType ? { sourceType } : {}),
          sourcePath: s.agent.sourcePath ? String(s.agent.sourcePath).slice(0, 500) : undefined,
          sourceSection: s.agent.sourceSection ? String(s.agent.sourceSection).slice(0, 300) : undefined,
          ...(s.agent.evidence ? { evidence: String(s.agent.evidence).slice(0, 1500) } : {}),
          ...(s.agent.sourceQuote ? { sourceQuote: String(s.agent.sourceQuote).slice(0, 1500) } : {}),
          ...(confidence ? { confidence } : {}),
          ...(inputs?.length ? { inputs } : {}),
          ...(outputs?.length ? { outputs } : {}),
          ...(s.agent.requiresReview === true ? { requiresReview: true } : {}),
          skillRefs: skillRefs?.length ? skillRefs : undefined,
          template: Boolean(s.agent.template),
          contractVersion: s.agent.contractVersion ? String(s.agent.contractVersion).slice(0, 30) : undefined,
        };
      }
      return step;
    })
    .filter(s => s.title && s.command);
}

function boundedScore(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(100, Math.round(number))) : 0;
}

function shortList(value: unknown, limit = 30, length = 500): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(item => String(item ?? '').trim()).filter(Boolean).slice(0, limit).map(item => item.slice(0, length));
}

/** 清洗随流程保存的文献证据与质量报告。 */
export function sanitizePaperImport(value: unknown): WorkflowPaperImport | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as any;
  const quality = raw.quality && typeof raw.quality === 'object' ? raw.quality : {};
  const readiness = ['ready_for_review', 'needs_input', 'insufficient'].includes(String(quality.readiness))
    ? quality.readiness as WorkflowPaperImport['quality']['readiness']
    : 'insufficient';
  const dimensions = quality.dimensions && typeof quality.dimensions === 'object' ? quality.dimensions : {};
  const unresolvedQuestions = Array.isArray(raw.unresolvedQuestions)
    ? raw.unresolvedQuestions
      .filter((item: unknown) => item && typeof item === 'object')
      .map((item: any) => {
        const affectsSteps = Array.isArray(item.affectsSteps)
          ? item.affectsSteps.map(Number).filter((n: number) => Number.isInteger(n) && n > 0).slice(0, 30)
          : undefined;
        return {
          question: String(item.question || '').trim().slice(0, 500),
          blocking: item.blocking !== false,
          ...(affectsSteps?.length ? { affectsSteps } : {}),
        };
      })
      .filter((item: { question: string }) => item.question)
      .slice(0, 30)
    : [];
  const toolLinks = Array.isArray(raw.toolLinks)
    ? raw.toolLinks
      .filter((item: unknown) => item && typeof item === 'object')
      .map((item: any) => {
        const status = ['matched', 'paper_only', 'code_only', 'unverified'].includes(String(item.status))
          ? item.status
          : 'unverified';
        const link: Record<string, unknown> = {
          canonicalName: String(item.canonicalName || '').trim().slice(0, 150),
          status,
        };
        for (const key of ['paperMention', 'codeMention', 'paperSection', 'codePath', 'knowledgeBase']) {
          const field = String(item[key] || '').trim();
          if (field) link[key] = field.slice(0, key === 'codePath' ? 500 : 200);
        }
        return link;
      })
      .filter(item => item.canonicalName)
      .slice(0, 50) as WorkflowPaperImport['toolLinks']
    : [];
  const extractionExtras = sanitizePaperExtractionMeta({
    rawData: raw.rawData,
    parameterEvidence: raw.parameterEvidence,
  });
  const paperImport: WorkflowPaperImport = {
    importerVersion: String(raw.importerVersion || PAPER_IMPORTER_VERSION).slice(0, 50),
    sourceLabel: String(raw.sourceLabel || '文献导入').trim().slice(0, 300),
    methodSections: shortList(raw.methodSections, 30, 200),
    excludedBranches: shortList(raw.excludedBranches),
    unresolvedQuestions,
    toolLinks,
    rawData: extractionExtras.rawData,
    parameterEvidence: extractionExtras.parameterEvidence,
    quality: {
      score: boundedScore(quality.score),
      readiness,
      dimensions: {
        evidence: boundedScore(dimensions.evidence),
        executability: boundedScore(dimensions.executability),
        parameters: boundedScore(dimensions.parameters),
        resources: boundedScore(dimensions.resources),
        qc: boundedScore(dimensions.qc),
      },
      blockers: shortList(quality.blockers),
      warnings: shortList(quality.warnings),
      supportedSteps: Math.max(0, Math.round(Number(quality.supportedSteps) || 0)),
      totalSteps: Math.max(0, Math.round(Number(quality.totalSteps) || 0)),
    },
  };
  if (raw.doi) paperImport.doi = String(raw.doi).trim().slice(0, 300);
  if (raw.repoUrl) paperImport.repoUrl = String(raw.repoUrl).trim().slice(0, 500);
  if (typeof raw.repoCommit === 'string' && /^[a-f0-9]{40}$/.test(raw.repoCommit)) paperImport.repoCommit = raw.repoCommit;
  const repoFiles = shortList(raw.repoFiles, 30, 500);
  if (repoFiles.length) paperImport.repoFiles = repoFiles;
  if (raw.primaryPath) paperImport.primaryPath = String(raw.primaryPath).trim().slice(0, 500);
  const softwareCheck = sanitizeSoftwareCheck(raw.softwareCheck);
  if (softwareCheck) paperImport.softwareCheck = softwareCheck;
  const pdfMeta = sanitizePdfMeta(raw.pdfMeta);
  if (pdfMeta) paperImport.pdfMeta = pdfMeta;
  if (raw.contextSelectionMode === 'methods' || raw.contextSelectionMode === 'fulltext-fallback') {
    paperImport.contextSelectionMode = raw.contextSelectionMode;
  }
  if (typeof raw.contextTruncated === 'boolean') paperImport.contextTruncated = raw.contextTruncated;
  if (raw.reproducibility && typeof raw.reproducibility === 'object') {
    const repro = raw.reproducibility as any;
    paperImport.reproducibility = {
      rawDataStatus: ['complete', 'partial', 'missing'].includes(String(repro.rawDataStatus)) ? repro.rawDataStatus : 'missing',
      parameterStatus: ['complete', 'partial', 'missing'].includes(String(repro.parameterStatus)) ? repro.parameterStatus : 'missing',
      hasAcquisitionStep: repro.hasAcquisitionStep === true,
      missing: shortList(repro.missing, 30, 500),
    };
  }
  const reviewedAt = Number(raw.reviewedAt);
  if (Number.isFinite(reviewedAt) && reviewedAt > 0) paperImport.reviewedAt = reviewedAt;
  return paperImport;
}

const PARAM_TYPES = ['text', 'number', 'select', 'boolean', 'path'] as const;

export function sanitizeParams(value: unknown): WorkflowParam[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(p => p && typeof p === 'object')
    .map((p: any): WorkflowParam => {
      const param: WorkflowParam = {
        name: String(p.name || '').replace(/[{}]/g, '').trim(),
        label: String(p.label || p.name || '').trim(),
        defaultValue: p.defaultValue !== undefined ? String(p.defaultValue) : undefined,
      };
      if ((PARAM_TYPES as readonly string[]).includes(p.type)) param.type = p.type;
      if (Array.isArray(p.options)) {
        const options = p.options.map((o: unknown) => String(o).trim()).filter(Boolean).slice(0, 20);
        if (options.length > 0) param.options = options;
      }
      if (p.placeholder) param.placeholder = String(p.placeholder).slice(0, 200);
      if (typeof p.required === 'boolean') param.required = p.required;
      if (Number.isFinite(Number(p.min))) param.min = Number(p.min);
      if (Number.isFinite(Number(p.max))) param.max = Number(p.max);
      if (Number.isFinite(Number(p.step)) && Number(p.step) > 0) param.step = Number(p.step);
      if (p.pattern) param.pattern = String(p.pattern).slice(0, 300);
      if (p.help) param.help = String(p.help).slice(0, 500);
      return param;
    })
    .filter(p => p.name);
}

function sanitizeKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(v => String(v).trim()).filter(Boolean).slice(0, 20);
}

/**
 * 清洗流程分类：字符串去空白并限长 50；空串表示“清除分类”，
 * 非字符串返回 undefined（编辑时表示保持原值不变）。
 */
export function sanitizeCategory(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return value.trim().slice(0, 50);
}

/** POST 创建来源白名单：尊重前端明示的 user/ai，缺省按文献导入推断（历史行为）。 */
function sanitizeCreateSource(body: any): 'user' | 'ai' {
  if (body?.source === 'ai' || body?.source === 'user') return body.source;
  return body?.paperImport ? 'ai' : 'user';
}

export function sanitizeAssets(value: unknown): import('./workflowTypes').WorkflowAsset[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const assets = value
    .filter(a => a && typeof a === 'object')
    .map((a: any) => ({
      source: String(a.source || '').replace(/\.\./g, '').replace(/^[/\\]+/, '').trim(),
      remotePath: String(a.remotePath || '').replace(/\.\./g, '').replace(/^[/\\]+/, '').trim(),
      label: a.label ? String(a.label).slice(0, 100) : undefined,
    }))
    .filter(a => a.source && a.remotePath)
    .slice(0, 20);
  return assets.length > 0 ? assets : undefined;
}

/** Recompute paperImport audit deterministically on save so manual edits refresh readiness & prevent false quarantine. */
function refreshPaperImportForWorkflow(
  workflow: Pick<Workflow, 'params' | 'steps' | 'manifest'>,
  paperImport: WorkflowPaperImport | undefined,
  locale: 'zh-CN' | 'en-US' = 'zh-CN',
): WorkflowPaperImport | undefined {
  if (!paperImport) return undefined;
  const updatedParams = paperImport.parameterEvidence?.length
    ? markParameterEvidenceCoverage(paperImport.parameterEvidence, workflow)
    : paperImport.parameterEvidence;
  return recomputePaperImportAudit(
    workflow,
    { ...paperImport, parameterEvidence: updatedParams },
    locale,
  );
}

const DRAFT_SYSTEM_PROMPT = `你是生信分析流程设计助手。根据用户描述，输出一个分析流程的 JSON 对象，不要输出任何其他内容（不要 markdown 代码块）。

JSON 格式：
{
  "name": "流程名称（中文）",
  "description": "一句话说明用途",
  "keywords": ["触发关键词，含中文别名和英文术语，5-8个"],
  "params": [{"name": "SAMPLE", "label": "参数说明", "defaultValue": "可选默认值"}],
  "steps": [{"title": "步骤名", "command": "命令模板", "notes": "可选注意事项", "optional": false}],
  "manifest": {
    "software": [{"name": "软件名", "module": "module名/版本（不确定可省略）", "required": true}],
    "references": [{"name": "参考数据名", "path": "集群路径（需用户指定时写 {{参数名}}）", "type": "genome|index|annotation|database|other", "required": true}],
    "inputHint": "询问用户数据位置的提示语",
    "qcGates": [{"afterStep": 2, "metric": "指标名", "pass": "通过标准", "warn": "警告标准（可选）"}]
  }
}

规则：
- 命令必须符合 HPC 集群规范：耗时超过 2 分钟的任务用 bsub -q normal 提交，禁止 rm（用 mv 到 /tmp 代替）
- 可变参数用 {{PARAM}} 占位，并在 params 中声明
- 3-7 个步骤，按真实分析顺序排列
- manifest 描述运行前必须就绪的软件与参考数据；纯运维类流程（无软件/参考依赖）可省略 manifest
- 只输出 JSON 对象本身`;

export function registerWorkflowRoutes(app: Express): void {
  app.get('/api/workflows', async (_req, res) => {
    try {
      res.json({ success: true, workflows: await loadWorkflows() });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.post('/api/workflows/match', async (req, res) => {
    try {
      const query = String(req.body?.query || '');
      if (!query.trim()) return res.json({ success: true, matches: [] });
      const matches = matchWorkflows(await loadWorkflows(), query, 3);
      res.json({ success: true, matches });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.post('/api/workflows', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return sendError(res, 400, 'name is required');
      const steps = sanitizeSteps(req.body?.steps);
      if (steps.length === 0) return sendError(res, 400, 'steps is required');
      const params = sanitizeParams(req.body?.params);
      const manifest = sanitizeManifest(req.body?.manifest);
      const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
      const sanitizedPaperImport = sanitizePaperImport(req.body?.paperImport);
      const paperImport = refreshPaperImportForWorkflow({ params, steps, manifest }, sanitizedPaperImport, locale);
      const workflow = await upsertWorkflow({
        name,
        description: String(req.body?.description || ''),
        keywords: sanitizeKeywords(req.body?.keywords),
        category: sanitizeCategory(req.body?.category),
        params,
        steps,
        manifest,
        assets: sanitizeAssets(req.body?.assets),
        paperImport,
        source: sanitizeCreateSource(req.body),
      });
      res.status(201).json({ success: true, workflow });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.put('/api/workflows/:id', async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) return sendError(res, 400, 'name is required');
      const steps = sanitizeSteps(req.body?.steps);
      if (steps.length === 0) return sendError(res, 400, 'steps is required');
      const params = sanitizeParams(req.body?.params);
      const manifest = sanitizeManifest(req.body?.manifest);
      const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
      const sanitizedPaperImport = sanitizePaperImport(req.body?.paperImport);
      const paperImport = refreshPaperImportForWorkflow({ params, steps, manifest }, sanitizedPaperImport, locale);
      const workflow = await upsertWorkflow({
        id: String(req.params.id),
        name,
        description: String(req.body?.description || ''),
        keywords: sanitizeKeywords(req.body?.keywords),
        category: sanitizeCategory(req.body?.category),
        params,
        steps,
        manifest,
        assets: sanitizeAssets(req.body?.assets),
        paperImport,
        source: req.body?.source === 'builtin' ? 'builtin' : req.body?.source === 'ai' ? 'ai' : 'user',
      });
      res.json({ success: true, workflow });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.delete('/api/workflows/:id', async (req, res) => {
    try {
      const removed = await deleteWorkflow(String(req.params.id));
      if (!removed) return sendError(res, 404, 'Workflow not found');
      res.json({ success: true });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.patch('/api/workflows/:id/lifecycle', async (req, res) => {
    try {
      const state = req.body?.state;
      if (state !== 'active' && state !== 'pending_disposal') return sendError(res, 400, 'Invalid workflow lifecycle state');
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 1000) : '';
      const workflow = await setWorkflowLifecycle(String(req.params.id), state, reason);
      if (!workflow) return sendError(res, 404, 'Workflow not found');
      res.json({ success: true, workflow });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // AI 辅助起草流程：根据自然语言描述生成流程草稿（不落库，用户确认后保存）
  app.post('/api/workflows/draft', async (req, res) => {
    const clientAbort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) clientAbort.abort(); });
    try {
      const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
      const en = locale === 'en-US';
      const profile = profileFromBody(req.body);
      const profileErr = validateServerProfile(profile, locale);
      if (profileErr) return sendError(res, 400, profileErr);
      const description = String(req.body?.description || '').trim();
      if (!description) return sendError(res, 400, en ? 'Description is required.' : '请填写流程需求描述');
      const languageRule = en
        ? '\n\nLANGUAGE OVERRIDE: Write all human-readable JSON values in English. Keep commands, paths, filenames, tool names, database names and scientific identifiers unchanged.'
        : '\n\n语言要求：所有面向用户的 JSON 文本使用中文；命令、路径、文件名、工具名、数据库名和科学标识符保持原样。';

      const { text } = await generateText({
        model: buildModel(profile),
        system: DRAFT_SYSTEM_PROMPT + languageRule,
        prompt: en
          ? `Design an analysis workflow for the following request:\n${description.slice(0, 1000)}`
          : `请为以下需求设计分析流程：\n${description.slice(0, 1000)}`,
        ...paperTemperatureOption(profile, 0.3),
        ...paperModelOptions(profile, 3000),
        abortSignal: AbortSignal.any([clientAbort.signal, AbortSignal.timeout(120_000)]),
      });

      const parsed = extractJsonObject(text) as any;
      if (!parsed) return sendError(res, 502, en ? 'AI did not return valid JSON. Please retry.' : 'AI 未返回有效 JSON，请重试');

      const draft: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'> = {
        name: String(parsed.name || description.slice(0, 30)),
        description: String(parsed.description || ''),
        keywords: sanitizeKeywords(parsed.keywords),
        params: sanitizeParams(parsed.params),
        steps: sanitizeSteps(parsed.steps),
        source: 'ai',
      };
      const manifest = sanitizeManifest(parsed.manifest);
      if (manifest) draft.manifest = manifest;
      if (draft.steps.length === 0) return sendError(res, 502, en ? 'AI generated no valid steps. Please retry.' : 'AI 生成的流程没有有效步骤，请重试');
      res.json({ success: true, draft });
    } catch (err: any) {
      if (clientAbort.signal.aborted) return;
      sendError(res, 500, err.message || String(err));
    }
  });

  // 从文献学习流程：DOI 或论文全文文本（PDF 由前端提取）→ LLM 提取为流程草稿（支持 SSE 实时分阶段进度）
  app.post('/api/workflows/learn', async (req, res) => {
    const learnStartedAt = Date.now();
    const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
    const en = locale === 'en-US';
    const wantStream = Boolean(req.body?.stream) || String(req.headers.accept || '').includes('text/event-stream');
    let sseOpen = false;
    const clientAbort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) clientAbort.abort(); });

    const ensureSse = () => {
      if (!wantStream || sseOpen || res.headersSent) return;
      sseOpen = true;
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
    };

    const emitProgress = (event: LearnProgressEvent) => {
      if (!wantStream || clientAbort.signal.aborted || res.writableEnded) return;
      ensureSse();
      res.write(`event: progress\ndata: ${JSON.stringify(event)}\n\n`);
    };

    const fail = (status: number, message: string) => {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      if (sseOpen) {
        res.write(`event: error\ndata: ${JSON.stringify({ status, error: message })}\n\n`);
        res.end();
      } else {
        sendError(res, status, message);
      }
    };

    const succeed = (payload: Record<string, unknown>) => {
      if (clientAbort.signal.aborted || res.writableEnded) return;
      if (sseOpen) {
        emitProgress({ stage: 'done', label: en ? 'Completed' : '文献学习完成', percent: 100 });
        res.write(`event: result\ndata: ${JSON.stringify(payload)}\n\n`);
        res.end();
      } else {
        res.json(payload);
      }
    };

    let modelDeadline: AbortSignal | undefined;
    const learnLog = (stage: string) =>
      console.log(`[paper-workflow] learn ${stage} elapsed=${Date.now() - learnStartedAt}ms`);

    try {
      learnLog('start');
      const profile = profileFromBody(req.body);
      const profileErr = validateServerProfile(profile, locale);
      if (profileErr) return fail(400, profileErr);

      const pasteSource = req.body?.pasteSource === 'paste' ? 'paste' : undefined;
      const pdfMeta = sanitizePdfMeta(req.body?.pdfMeta);
      const userRepoUrl = normalizeUserRepoUrl(req.body?.repoUrl);

      let paperText = String(req.body?.paperText || '').trim();
      let source = en ? 'Uploaded PDF text' : '用户上传的 PDF 文本';
      const directText = Boolean(paperText);
      if (pasteSource === 'paste') source = en ? 'Pasted Methods text' : '用户粘贴的方法学文本';
      let doi: string | undefined;

      if (wantStream) ensureSse();

      if (!paperText) {
        const doiInput = String(req.body?.doi || '').trim();
        if (!doiInput) return fail(400, en ? 'DOI or paper text is required.' : '需要 DOI 或论文文本');
        doi = normalizeDoi(doiInput) || undefined;
        emitProgress({
          stage: 'source',
          label: en ? 'Fetching full text via DOI (Europe PMC / PMC / Preprint)' : '正在通过 DOI 获取开放全文（Europe PMC / PMC / 预印本）',
          detail: doi || doiInput,
          percent: 8,
        });
        const fetched = await fetchPaperTextByDoi(doiInput, locale, clientAbort.signal);
        paperText = fetched.text;
        source = fetched.source;
        learnLog(`fetched doi source=${source} chars=${paperText.length}`);
      } else {
        emitProgress({
          stage: 'source',
          label: en ? 'Locating Methods and Data Availability sections' : '正在定位论文 Methods 与数据可用性章节',
          detail: en ? `${Math.round(paperText.length / 1000)}k characters` : `已接收 ${Math.round(paperText.length / 1000)}k 字符`,
          percent: 10,
        });
      }

      // 直接提供的文本（PDF 提取/用户粘贴的方法片段）允许较短；DOI 抓取的全文太短说明没抓到
      if (paperText.length < (directText ? 300 : 800)) {
        if (pasteSource === 'paste') {
          return fail(400, en
            ? 'Pasted text is too short (at least 300 characters required). Please paste the full computational Methods paragraphs.'
            : '粘贴的文本太短（至少需要 300 字符），请粘贴完整的生信数据分析 Methods 段落。');
        }
        return fail(502, en
          ? 'Retrieved paper content is too short (likely paywalled). Please upload the PDF or paste the Methods text instead.'
          : '获取到的论文内容太少（可能非开放获取），请改用上传 PDF 或直接粘贴方法学文本');
      }

      // 定位 Methods 与 Data Availability
      const context = preparePaperContext(paperText);
      emitProgress({
        stage: 'public_data',
        label: en ? 'Resolving public data accessions (GEO / ENA / GSA)' : '正在核验公共数据编号（GEO / ENA / GSA）',
        detail: context.methodSections.length
          ? (en ? `Methods: ${context.methodSections.slice(0, 2).join(', ')}` : `已定位：${context.methodSections.slice(0, 2).join('、')}`)
          : undefined,
        percent: 16,
      });

      const publicData = await resolvePaperPublicData(context.text, clientAbort.signal, en);
      learnLog(`public data runs=${publicData.records.length} projects=${publicData.projects.length}`);
      const dataSummary = JSON.stringify(publicData.projects.map(project => {
        const rows = publicData.records.filter(row => row.projectAccession === project);
        return {
          project,
          runs: rows.length,
          samples: new Set(rows.map(row => row.sampleAccession)).size,
          examples: rows.slice(0, 3).map(row => ({
            sample: row.sampleAccession, name: row.sampleName, run: row.runAccessions,
            layout: row.layout, assay: row.assay, files: row.files,
          })),
          warnings: publicData.warnings.filter(item => item.startsWith(project)),
        };
      }));

      // 配套代码仓库：用户手动填写优先，其次按论文 Code Availability 权重排序
      const discoveredRepos = findRepoUrls(paperText);
      const repoUrls = [...new Set([...(userRepoUrl ? [userRepoUrl] : []), ...discoveredRepos])];
      let codeExcerpt: Awaited<ReturnType<typeof fetchRepoCodeExcerpt>> = null;
      if (repoUrls.length > 0) {
        emitProgress({
          stage: 'repository',
          label: en ? 'Fetching companion code repository' : '正在抓取配套代码仓库流程文件',
          detail: repoUrls[0],
          percent: 22,
        });
        for (const repoUrl of repoUrls) {
          if (clientAbort.signal.aborted) break;
          codeExcerpt = await fetchRepoCodeExcerpt(repoUrl, clientAbort.signal);
          if (codeExcerpt) break;
        }
        learnLog(`repo ${codeExcerpt ? 'fetched ' + codeExcerpt.repoUrl : 'unavailable'}`);
      }

      if (clientAbort.signal.aborted) return;

      // 第一段：证据清单（工具/参数/阈值带逐字出处句）。失败不阻断，退化为单段提取。
      modelDeadline = AbortSignal.timeout(360_000);
      const combinedSignal = AbortSignal.any([modelDeadline, clientAbort.signal]);
      emitProgress({
        stage: 'evidence',
        label: en ? 'Extracting verifiable paper evidence' : '正在提取论文工具与参数证据',
        percent: 26,
      });
      let evidence: Awaited<ReturnType<typeof extractEvidenceInventory>>['inventory'] = null;
      const evidenceWarnings: string[] = [];
      try {
        const inv = await extractEvidenceInventory(
          context.text,
          profile,
          locale,
          AbortSignal.any([combinedSignal, AbortSignal.timeout(120_000)]),
          emitProgress,
        );
        evidence = inv.inventory;
        evidenceWarnings.push(...(inv.warnings || []));
        learnLog(`evidence tools=${evidence?.tools.length ?? 'n/a'} params=${evidence?.parameters.length ?? 'n/a'}`);
      } catch (err) {
        if (clientAbort.signal.aborted) return;
        learnLog(`evidence failed: ${err instanceof Error ? err.message : String(err)}`);
      }

      const hasVerifiedEnaRuns = publicData.records.some(r => r.repository === 'ENA' && r.runAccessions.length > 0);
      const predeclaredParams = hasVerifiedEnaRuns ? ['OUTPUT_DIR', 'DATA_PROJECT', 'DOWNLOAD_RUNS'] : undefined;

      const raw = await learnWorkflowFromText(
        context.text,
        profile,
        codeExcerpt,
        context,
        locale,
        evidence,
        undefined,
        combinedSignal,
        dataSummary,
        { predeclaredParams, onProgress: emitProgress },
      );
      learnLog('llm done');
      let parseResult = await parseWorkflowJson(raw);
      let parsed = parseResult.value as any;
      const hasWorkflowSteps = hasUsablePaperSteps;
      if (!parsed) {
        console.warn('[paper-workflow] first JSON parse incomplete mode=%s chars=%d; requesting syntax repair', parseResult.mode, raw.length);
        try {
          const repairedRaw = await repairWorkflowJsonWithModel(raw, profile, combinedSignal);
          parseResult = await parseWorkflowJson(repairedRaw);
          parsed = parseResult.value as any;
        } catch (error) {
          if (combinedSignal.aborted) throw error;
          learnLog('syntax recovery failed: ' + (error instanceof Error ? error.message : String(error)));
        }
      }
      // 证据清单找到了分析步骤、模型却交了空 steps（湿实验排除规则被过度执行）：定向重试一次
      const sourceEvidence = scanPaperAnalysis(context.text);
      if (!hasWorkflowSteps(parsed) && (evidence?.stepsMentioned.length || sourceEvidence.stepsMentioned.length)) {
        const recoveryEvidence = evidence?.stepsMentioned.length ? evidence : sourceEvidence;
        learnLog(`missing executable steps despite ${recoveryEvidence!.stepsMentioned.length} evidence steps; retrying with enforcement`);
        try {
          const retryRaw = await learnWorkflowFromText(
            context.text,
            profile,
            codeExcerpt,
            context,
            locale,
            recoveryEvidence,
            '上次回答没有有效的 title + command。原文有计算分析证据，不得误判为只有湿实验。每个分析步骤须保留；缺 CLI 时写 REVIEW_REQUIRED 并标记 requiresReview=true，不得编造命令。',
            combinedSignal,
            dataSummary,
            { predeclaredParams },
          );
          const retryParsed = await parseWorkflowJson(retryRaw);
          if (retryParsed.value) {
            parsed = retryParsed.value;
            parseResult = retryParsed;
          }
        } catch (error) {
          if (combinedSignal.aborted) throw error;
          learnLog('targeted recovery failed: ' + (error instanceof Error ? error.message : String(error)));
        }
      }
      const recovered = recoverPaperWorkflow(parsed, evidence, context.text, en, codeExcerpt?.excerpt);
      if (recovered.recovered) { parsed = recovered.value; learnLog('recovered review steps=' + recovered.recovered); }
      if (!parsed) {
        return fail(502, en
          ? 'AI returned incomplete output that could not be repaired into valid JSON. Try shortening the input or retrying.'
          : 'AI 返回内容不完整，系统自动修复后仍无法解析；请缩短论文文本或重试');
      }

      emitProgress({
        stage: 'audit',
        label: en ? 'Auditing parameters, tools and reproducibility' : '正在执行参数覆盖、工具库与可复现审计',
        percent: 88,
      });

      const workflowRaw = parsed.workflow && typeof parsed.workflow === 'object' ? parsed.workflow : parsed;
      attachPublicDataDownload(workflowRaw, publicData, en);
      const extraction = sanitizePaperExtractionMeta(parsed.extraction);
      extraction.warnings.push(...publicData.warnings, ...evidenceWarnings);
      if (pdfMeta?.skippedRanges?.length) {
        extraction.warnings.push(en
          ? `PDF exceeded page limit (${pdfMeta.pagesRead}/${pdfMeta.totalPages} pages read); skipped pages: ${pdfMeta.skippedRanges.join(', ')}.`
          : `PDF 超过页数上限（已读取 ${pdfMeta.pagesRead}/${pdfMeta.totalPages} 页），已跳过第 ${pdfMeta.skippedRanges.join('、')} 页，请核对是否遗漏方法段。`);
      }
      if (!evidence) evidence = sourceEvidence;
      if (evidence) {
        const evidenceRawData = rawDataFromEvidence(evidence);
        const evidenceParameters = parameterEvidenceFromInventory(evidence, workflowRaw);
        if (evidenceRawData.length > 0) extraction.rawData = evidenceRawData;
        if (evidenceParameters.length > 0) extraction.parameterEvidence = evidenceParameters;
      }
      if (publicData.records.length) {
        const resolved = new Set(publicData.records.map(row => row.projectAccession));
        extraction.rawData = [
          ...(extraction.rawData || []).filter(row => !resolved.has(row.projectAccession)),
          ...publicData.records,
        ];
        if (hasVerifiedEnaRuns) {
          extraction.unresolvedQuestions.push({
            question: en
              ? 'Confirm DATA_PROJECT and DOWNLOAD_RUNS before downloading; sample conditions/replicates are not inferred from names.'
              : '已取得真实 FASTQ 地址与校验值；运行前确认 DATA_PROJECT 和 DOWNLOAD_RUNS。条件/重复不能仅凭样本名猜测，需按实验设计核对。',
            blocking: true,
          });
        }
      }
      extraction.parameterEvidence = markParameterEvidenceCoverage(extraction.parameterEvidence, workflowRaw);
      if (parseResult.truncated || parseResult.mode === 'partial-repair') {
        extraction.warnings.push(en
          ? 'AI JSON output was truncated and auto-closed; carefully review the final steps.'
          : 'AI 返回的 JSON 曾被截断，系统已自动闭合并恢复可解析结构；请重点复核最后几个步骤是否完整');
      } else if (parseResult.mode === 'common-repair') {
        extraction.warnings.push(en
          ? 'AI JSON output had syntax issues that were automatically repaired; verify details against the paper.'
          : 'AI 返回的 JSON 存在格式问题，系统已自动修复语法；流程内容仍需按文献证据复核');
      }
      extraction.methodSections = [...new Set([...extraction.methodSections, ...context.methodSections])];
      if (repoUrls.length > 0 && !codeExcerpt) {
        extraction.warnings.push(en
          ? `Paper references repository (${repoUrls[0]}), but no recognizable workflow code files could be fetched.`
          : `论文包含代码仓库链接（${repoUrls[0]}），但本次未能读取到可识别的流程代码文件`);
      }

      const draft: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'> = {
        name: String(workflowRaw.name || (en ? 'Paper Workflow' : '文献流程')).slice(0, 60),
        description: String(workflowRaw.description || '').slice(0, 500),
        keywords: sanitizeKeywords(workflowRaw.keywords),
        params: sanitizeParams(workflowRaw.params),
        steps: sanitizeSteps(workflowRaw.steps),
        source: 'ai',
      };
      const manifest = sanitizeManifest(workflowRaw.manifest);
      if (manifest) draft.manifest = manifest;
      if (draft.steps.length === 0) {
        const reason = extraction.warnings[0] || extraction.primaryPath || '';
        return fail(422, en
          ? `No verifiable computational analysis steps were extracted${reason ? ` (${reason.slice(0, 200)})` : ''}. Located sections: ${context.methodSections.join(', ') || 'none'}. Check whether Methods or Supplementary Methods pages are missing.`
          : `当前输入没有可核验的计算分析步骤${reason ? `（提取说明：${reason.slice(0, 200)}）` : ''}。已定位章节：${context.methodSections.join('、') || '未定位'}；可能缺少方法页、补充方法或只有实验操作。请检查 PDF 提取内容，不代表整篇论文没有分析流程。`);
      }

      // 确定性参数覆盖审计（只对可执行字段与非湿实验参数做核验）
      const coverage = auditParameterCoverage(context.text, draft);
      if (coverage.missing.length > 0) {
        extraction.warnings.push(en
          ? `Parameter coverage audit: ${coverage.missing.length} paper parameter/version/threshold item(s) not reflected in the draft: ${coverage.missing.slice(0, 10).map(m => m.token).join(', ')}${coverage.missing.length > 10 ? ', ...' : ''}`
          : `参数覆盖审计：原文明确出现但草稿未纳入的参数/版本/阈值共 ${coverage.missing.length} 项：${coverage.missing.slice(0, 10).map(m => m.token).join('、')}${coverage.missing.length > 10 ? ' 等' : ''}`);
        for (const item of coverage.missing.slice(0, 5)) {
          extraction.unresolvedQuestions.push({
            question: en
              ? `Paper mentions "${item.token}" (${item.kind}) which is unused in the draft: ${item.sentence.slice(0, 120)}`
              : `原文给出了「${item.token}」（${item.kind}）但草稿未使用：${item.sentence.slice(0, 120)}`,
            blocking: true,
          });
        }
      }

      // KB 工具验证（跳过标准运行时，内置国内网络熔断）
      const softwareCheck = manifest
        ? await checkToolsInBioconda(manifest.software.map(s => s.name), clientAbort.signal)
        : [];
      for (const link of extraction.toolLinks) {
        const normalized = link.canonicalName.toLowerCase();
        const hit = softwareCheck.find(item => item.status === 'ok' && (
          item.name.toLowerCase() === normalized
          || item.hit === normalized
          || item.name.toLowerCase() === link.paperMention?.toLowerCase()
          || item.name.toLowerCase() === link.codeMention?.toLowerCase()
        ));
        if (hit?.hit) link.knowledgeBase = hit.hit === 'runtime' ? 'Runtime' : `Bioconda:${hit.hit}`;
      }
      const quality = evaluatePaperWorkflow(draft, extraction, context, source, locale);
      const reproducibility = evaluatePaperReproducibility(draft, extraction, locale);
      const paperImport: WorkflowPaperImport = {
        importerVersion: PAPER_IMPORTER_VERSION,
        sourceLabel: source,
        ...(doi ? { doi } : {}),
        ...(codeExcerpt ? { repoUrl: codeExcerpt.repoUrl, repoFiles: codeExcerpt.files, repoCommit: codeExcerpt.commit } : {}),
        ...(extraction.primaryPath ? { primaryPath: extraction.primaryPath } : {}),
        methodSections: extraction.methodSections,
        excludedBranches: extraction.excludedBranches,
        unresolvedQuestions: extraction.unresolvedQuestions,
        toolLinks: extraction.toolLinks,
        rawData: extraction.rawData,
        parameterEvidence: extraction.parameterEvidence,
        reproducibility,
        ...(softwareCheck.length ? { softwareCheck } : {}),
        ...(pdfMeta ? { pdfMeta } : {}),
        contextSelectionMode: context.selectionMode,
        contextTruncated: context.truncated,
        quality,
      };
      draft.paperImport = paperImport;
      learnLog(`assemble done steps=${draft.steps.length}`);

      let draftId: string | null = null;
      try {
        draftId = saveLearnDraft({
          name: draft.name,
          sourceLabel: source,
          doi,
          repoUrl: codeExcerpt?.repoUrl || userRepoUrl || undefined,
          draft,
          paperContext: context.text,
          repoExcerpt: codeExcerpt?.excerpt,
          contextSummary: {
            originalChars: context.originalChars,
            selectedChars: context.selectedChars,
            truncated: context.truncated,
            selectionMode: context.selectionMode,
            methodSections: context.methodSections,
            dataSections: context.dataSections,
          },
          softwareCheck,
          pdfMeta,
        }).id;
      } catch (err) {
        console.warn('[paper-workflow] learn draft persist failed (non-blocking):', err instanceof Error ? err.message : err);
      }

      succeed({
        success: true,
        draft,
        draftId,
        source,
        paperChars: paperText.length,
        repoUsed: codeExcerpt?.repoUrl || null,
        repoFiles: codeExcerpt?.files || [],
        softwareCheck,
        paperImport,
        parameterCoverage: {
          covered: coverage.found.length,
          missingCount: coverage.missing.length,
          missing: coverage.missing.slice(0, 10),
        },
        evidenceStats: evidence ? {
          tools: evidence.tools.length,
          parameters: evidence.parameters.length,
          thresholds: evidence.thresholds.length,
          references: evidence.references.length,
          datasets: evidence.datasets.length,
        } : null,
        context: {
          selectedChars: context.selectedChars,
          methodSections: context.methodSections,
          dataSections: context.dataSections,
          selectionMode: context.selectionMode,
          truncated: context.truncated,
        },
      });
    } catch (err: any) {
      if (clientAbort.signal.aborted) return;
      const timedOut = Boolean(modelDeadline?.aborted);
      fail(
        timedOut ? 504 : 502,
        timedOut
          ? (en
            ? 'Literature learning exceeded the 6-minute model timeout and was stopped. This is a model latency timeout, not a lack of computational methods.'
            : 'AI 文献学习超过 6 分钟，已停止模型请求；这是模型响应超时，不代表论文没有计算分析步骤。')
          : (err.message || String(err)),
      );
    }
  });

  // ── 文献学习草稿箱：学习成果持久化，可找回、可自动保存编辑、可继续与 AI 交流修订 ──

  app.get('/api/workflows/learn-drafts', async (_req, res) => {
    try {
      res.json({ success: true, drafts: listLearnDrafts() });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.get('/api/workflows/learn-drafts/:id', async (req, res) => {
    try {
      const entry = getLearnDraft(String(req.params.id));
      if (!entry) return sendError(res, 404, '学习草稿不存在（可能已被清理）');
      const { paperContext: _paperContext, repoExcerpt: _repoExcerpt, ...rest } = entry;
      res.json({ success: true, draft: rest });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 持久化编辑器中的手动改动回草稿箱，并确定性重算质量审计
  app.put('/api/workflows/learn-drafts/:id', async (req, res) => {
    try {
      const entry = getLearnDraft(String(req.params.id));
      if (!entry) return sendError(res, 404, '学习草稿不存在（可能已被清理）');
      const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
      const incoming = req.body?.draft;
      if (!incoming || typeof incoming !== 'object') return sendError(res, 400, 'draft is required');

      const nextParams = sanitizeParams(incoming.params);
      const nextSteps = sanitizeSteps(incoming.steps);
      const nextManifest = sanitizeManifest(incoming.manifest) ?? entry.draft.manifest;
      const basePaperImport = sanitizePaperImport(incoming.paperImport) ?? entry.draft.paperImport;
      const refreshedPaperImport = refreshPaperImportForWorkflow(
        { params: nextParams, steps: nextSteps.length ? nextSteps : entry.draft.steps, manifest: nextManifest },
        basePaperImport,
        locale,
      );
      const nextDraft: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'> = {
        name: String(incoming.name ?? entry.draft.name).trim().slice(0, 80) || entry.draft.name,
        description: String(incoming.description ?? entry.draft.description).slice(0, 500),
        keywords: Array.isArray(incoming.keywords) ? sanitizeKeywords(incoming.keywords) : entry.draft.keywords,
        ...(sanitizeCategory(incoming.category) ? { category: sanitizeCategory(incoming.category) } : {}),
        params: nextParams,
        steps: nextSteps.length ? nextSteps : entry.draft.steps,
        ...(nextManifest ? { manifest: nextManifest } : {}),
        ...(refreshedPaperImport ? { paperImport: refreshedPaperImport } : {}),
        source: 'ai',
      };
      const updated = updateLearnDraft(entry.id, { name: nextDraft.name, draft: nextDraft });
      res.json({
        success: true,
        draft: updated?.draft ?? nextDraft,
        paperImport: refreshedPaperImport,
        updatedAt: updated?.updatedAt,
      });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  app.delete('/api/workflows/learn-drafts/:id', async (req, res) => {
    try {
      if (!deleteLearnDraft(String(req.params.id))) return sendError(res, 404, '学习草稿不存在');
      res.json({ success: true });
    } catch (err: any) {
      sendError(res, 500, err.message || String(err));
    }
  });

  // 按用户反馈修订草稿：支持带入当前手动改动、自动折叠大载荷、监听取消并重新审计写回草稿箱。
  app.post('/api/workflows/learn-drafts/:id/revise', async (req, res) => {
    const locale: 'zh-CN' | 'en-US' = req.body?.locale === 'en-US' ? 'en-US' : 'zh-CN';
    const en = locale === 'en-US';
    const clientAbort = new AbortController();
    res.on('close', () => { if (!res.writableEnded) clientAbort.abort(); });
    const reviseDeadline = AbortSignal.timeout(240_000);
    const signal = AbortSignal.any([reviseDeadline, clientAbort.signal]);

    try {
      const profile = profileFromBody(req.body);
      const profileErr = validateServerProfile(profile, locale);
      if (profileErr) return sendError(res, 400, profileErr);
      const feedback = String(req.body?.feedback || '').trim();
      if (!feedback) return sendError(res, 400, en ? 'Revision feedback is required.' : '请填写修改意见');
      const entry = getLearnDraft(String(req.params.id));
      if (!entry) return sendError(res, 404, en ? 'Learning draft no longer exists.' : '学习草稿不存在（可能已被清理）');

      // Prefer the user's latest edited draft from the frontend if supplied, so manual edits are never wiped out.
      const baseDraft: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'> = req.body?.currentDraft && typeof req.body.currentDraft === 'object'
        ? {
          name: String(req.body.currentDraft.name ?? entry.draft.name).slice(0, 80),
          description: String(req.body.currentDraft.description ?? entry.draft.description).slice(0, 500),
          keywords: Array.isArray(req.body.currentDraft.keywords) ? sanitizeKeywords(req.body.currentDraft.keywords) : entry.draft.keywords,
          ...(sanitizeCategory(req.body.currentDraft.category) ? { category: sanitizeCategory(req.body.currentDraft.category) } : {}),
          params: Array.isArray(req.body.currentDraft.params) ? sanitizeParams(req.body.currentDraft.params) : entry.draft.params,
          steps: sanitizeSteps(req.body.currentDraft.steps).length > 0 ? sanitizeSteps(req.body.currentDraft.steps) : entry.draft.steps,
          manifest: sanitizeManifest(req.body.currentDraft.manifest) ?? entry.draft.manifest,
          paperImport: sanitizePaperImport(req.body.currentDraft.paperImport) ?? entry.draft.paperImport,
          source: 'ai',
        }
        : entry.draft;

      // Fold compressed ENA Base64 payload before sending to LLM so the 60k prompt cap never chops off steps 2..N.
      const rawDraftJson = JSON.stringify({ workflow: baseDraft }, null, 1);
      const { stripped: promptDraftJson, payload: preservedPayload } = stripInlineDataPayload(rawDraftJson);

      const reviseStartedAt = Date.now();
      let raw: string;
      try {
        raw = await reviseWorkflowDraftWithFeedback(
          promptDraftJson,
          feedback,
          entry.paperContext,
          profile,
          locale,
          { signal, repoExcerpt: entry.repoExcerpt },
        );
      } finally {
        console.log(`[paper-workflow] revise llm elapsed=${Date.now() - reviseStartedAt}ms draft=${entry.id}`);
      }
      if (clientAbort.signal.aborted) return;

      let parseResult = await parseWorkflowJson(raw);
      let parsed = parseResult.value as any;
      const workflowOf = (value: any) => (value?.workflow && typeof value.workflow === 'object' ? value.workflow : value);
      if (!parsed || sanitizeSteps(workflowOf(parsed)?.steps).length === 0) {
        const repairedRaw = await repairWorkflowJsonWithModel(raw, profile, signal);
        parseResult = await parseWorkflowJson(repairedRaw);
        parsed = parseResult.value as any;
      }
      const workflowRaw = workflowOf(parsed);
      const sanitizedSteps = sanitizeSteps(workflowRaw?.steps).map(step => ({
        ...step,
        command: restoreInlineDataPayload(step.command, preservedPayload),
      }));
      if (!parsed || sanitizedSteps.length === 0) {
        return sendError(res, 502, en
          ? 'AI revision output was incomplete and could not be parsed; your draft remains unchanged. Please rephrase and retry.'
          : 'AI 修订结果不完整，自动修复后仍无法解析；草稿保持原样，请换个表述重试');
      }

      const revisionNote = typeof parsed?.extraction?.revisionNote === 'string'
        ? parsed.extraction.revisionNote.trim().slice(0, 500)
        : '';
      const extraction = sanitizePaperExtractionMeta(parsed.extraction ?? {
        primaryPath: baseDraft.paperImport?.primaryPath,
        methodSections: baseDraft.paperImport?.methodSections,
        excludedBranches: baseDraft.paperImport?.excludedBranches,
        unresolvedQuestions: baseDraft.paperImport?.unresolvedQuestions,
        toolLinks: baseDraft.paperImport?.toolLinks,
        rawData: baseDraft.paperImport?.rawData,
        parameterEvidence: baseDraft.paperImport?.parameterEvidence,
      });
      if (extraction.rawData.length === 0 && baseDraft.paperImport?.rawData) {
        extraction.rawData = baseDraft.paperImport.rawData;
      }
      if (extraction.parameterEvidence.length === 0 && baseDraft.paperImport?.parameterEvidence) {
        extraction.parameterEvidence = baseDraft.paperImport.parameterEvidence;
      }
      if (parseResult.truncated || parseResult.mode === 'partial-repair') {
        extraction.warnings.push(en
          ? 'Revised JSON output was truncated and auto-closed; please verify the final steps.'
          : 'AI 修订返回的 JSON 曾被截断，系统已自动闭合；请重点复核末尾步骤');
      }

      const revised: Omit<Workflow, 'id' | 'createdAt' | 'updatedAt'> = {
        name: String(workflowRaw.name || baseDraft.name).slice(0, 60),
        description: String(workflowRaw.description ?? baseDraft.description).slice(0, 500),
        keywords: sanitizeKeywords(workflowRaw.keywords ?? baseDraft.keywords),
        ...(baseDraft.category ? { category: baseDraft.category } : {}),
        params: sanitizeParams(workflowRaw.params),
        steps: sanitizedSteps,
        source: 'ai',
      };
      const manifest = sanitizeManifest(workflowRaw.manifest);
      if (manifest) revised.manifest = manifest;
      else if (baseDraft.manifest) revised.manifest = baseDraft.manifest;
      extraction.parameterEvidence = markParameterEvidenceCoverage(extraction.parameterEvidence, revised);

      const paperContextSummary = entry.contextSummary ?? {
        originalChars: entry.paperContext?.length || 0,
        selectedChars: entry.paperContext?.length || 0,
        truncated: Boolean(baseDraft.paperImport?.contextTruncated),
        selectionMode: baseDraft.paperImport?.contextSelectionMode ?? (extraction.methodSections.length ? 'methods' as const : 'fulltext-fallback' as const),
        methodSections: extraction.methodSections,
      };
      const quality = evaluatePaperWorkflow(revised, extraction, paperContextSummary, entry.sourceLabel, locale);
      const reproducibility = evaluatePaperReproducibility(revised, extraction, locale);
      revised.paperImport = {
        importerVersion: PAPER_IMPORTER_VERSION,
        sourceLabel: entry.sourceLabel,
        ...(entry.doi ? { doi: entry.doi } : {}),
        ...(entry.repoUrl ? { repoUrl: entry.repoUrl } : {}),
        ...(baseDraft.paperImport?.repoCommit ? { repoCommit: baseDraft.paperImport.repoCommit } : {}),
        ...(baseDraft.paperImport?.repoFiles ? { repoFiles: baseDraft.paperImport.repoFiles } : {}),
        ...(extraction.primaryPath ? { primaryPath: extraction.primaryPath } : {}),
        methodSections: extraction.methodSections,
        excludedBranches: extraction.excludedBranches,
        unresolvedQuestions: extraction.unresolvedQuestions,
        toolLinks: extraction.toolLinks,
        rawData: extraction.rawData,
        parameterEvidence: extraction.parameterEvidence,
        reproducibility,
        ...(entry.softwareCheck?.length || baseDraft.paperImport?.softwareCheck?.length
          ? { softwareCheck: entry.softwareCheck || baseDraft.paperImport?.softwareCheck }
          : {}),
        ...(entry.pdfMeta || baseDraft.paperImport?.pdfMeta ? { pdfMeta: entry.pdfMeta || baseDraft.paperImport?.pdfMeta } : {}),
        contextSelectionMode: paperContextSummary.selectionMode,
        contextTruncated: paperContextSummary.truncated,
        quality,
      };

      const updated = updateLearnDraft(entry.id, {
        name: revised.name,
        draft: revised,
        revisionNote: revisionNote || feedback.slice(0, 120),
      });
      res.json({
        success: true,
        draft: revised,
        revisionNote,
        paperImport: revised.paperImport,
        updatedAt: updated?.updatedAt,
      });
    } catch (err: any) {
      if (clientAbort.signal.aborted) return;
      const timedOut = reviseDeadline.aborted;
      sendError(
        res,
        timedOut ? 504 : 502,
        timedOut
          ? (en ? 'AI revision timed out (over 4 minutes). Your draft remains unchanged; please retry.' : 'AI 修订超时（超过 4 分钟）。草稿保持原样，请直接重试。')
          : (err.message || String(err)),
      );
    }
  });
}
