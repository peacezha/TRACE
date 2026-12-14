import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { dataPath, ensureDir } from '../paths';
import { ARTBOARD_PRESETS, type FigureDataSource, type FigureProject } from '../../shared/figureStudio';

export function figureStudioRoot(): string {
  return ensureDir(dataPath('figure-studio'));
}

export function figureUploadsDir(): string {
  return ensureDir(path.join(figureStudioRoot(), 'uploads'));
}

export function figureAssetsDir(): string {
  return ensureDir(path.join(figureStudioRoot(), 'assets'));
}

export function figureRunsDir(): string {
  return ensureDir(path.join(figureStudioRoot(), 'runs'));
}

function projectsFilePath(): string {
  return path.join(figureStudioRoot(), 'projects.json');
}

export function createDefaultFigureProject(name = '科研绘图画板 1'): FigureProject {
  const now = new Date().toISOString();
  return {
    id: `fig-${crypto.randomUUID().slice(0, 8)}`,
    name,
    createdAt: now,
    updatedAt: now,
    artboard: { ...ARTBOARD_PRESETS[0] },
    journalStyle: 'sf-estuary',
    selectedSkillIds: [],
    dataSources: [],
    items: [],
    messages: [],
  };
}

export class FigureProjectConflictError extends Error {
  constructor(readonly project: FigureProject | null) {
    super(project
      ? '画板已在其他窗口更新，请保留当前草稿并重新加载最新版本。'
      : '画板已被删除，请将当前草稿另存为新画板。');
  }
}

export function isFigureProject(value: unknown): value is FigureProject {
  const project = value as Partial<FigureProject> | null;
  return typeof project?.id === 'string' && !!project.id.trim()
    && typeof project.name === 'string'
    && typeof project.updatedAt === 'string' && Number.isFinite(Date.parse(project.updatedAt))
    && !!project.artboard && typeof project.artboard === 'object' && !Array.isArray(project.artboard)
    && Array.isArray(project.items) && Array.isArray(project.messages)
    && Array.isArray(project.selectedSkillIds) && Array.isArray(project.dataSources);
}

function readProjects(): FigureProject[] {
  let raw: string;
  try {
    raw = fs.readFileSync(projectsFilePath(), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || !parsed.every(isFigureProject)
      || new Set(parsed.map(project => project.id)).size !== parsed.length) {
    throw new Error('画板存储文件格式异常');
  }
  return parsed;
}

export function loadFigureProjects(): FigureProject[] {
  const projects = readProjects();
  if (projects.length > 0) return projects;
  const initial = [createDefaultFigureProject()];
  saveFigureProjects(initial);
  return initial;
}

export function saveFigureProjects(projects: FigureProject[]): void {
  const file = projectsFilePath();
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(projects), 'utf8');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

// 同一桌面服务进程内，读取、比对、替换文件之间不让出事件循环。
// undefined 兼容旧版写入；null 仅允许新建；时间戳仅允许更新对应版本。
function checkVersion(current: FigureProject | undefined, expected: string | null | undefined): void {
  if (expected !== undefined && expected !== (current?.updatedAt ?? null)) {
    throw new FigureProjectConflictError(current ?? null);
  }
}

export function createFigureProject(name?: string): FigureProject {
  const projects = readProjects();
  return saveProject(projects, createDefaultFigureProject(name || `科研绘图画板 ${projects.length + 1}`), null);
}

export function upsertFigureProject(project: FigureProject, expectedUpdatedAt?: string | null): FigureProject {
  return saveProject(readProjects(), project, expectedUpdatedAt);
}

function saveProject(projects: FigureProject[], project: FigureProject, expectedUpdatedAt?: string | null): FigureProject {
  const idx = projects.findIndex(p => p.id === project.id);
  const current = projects[idx];
  checkVersion(current, expectedUpdatedAt);
  // 同一毫秒多次保存或本机时间回拨时，版本仍需严格递增。
  const timestamp = current ? Math.max(Date.now(), Date.parse(current.updatedAt) + 1) : Date.now();
  const next = { ...project, updatedAt: new Date(timestamp).toISOString() };
  if (!isFigureProject(next)) throw new Error('无效的画板项目数据');
  if (current) projects[idx] = next;
  else projects.unshift(next);
  saveFigureProjects(projects);
  return next;
}

export function deleteFigureProject(projectId: string, expectedUpdatedAt?: string): FigureProject[] {
  const projects = readProjects();
  checkVersion(projects.find(p => p.id === projectId), expectedUpdatedAt);
  const remaining = projects.filter(p => p.id !== projectId);
  const next = remaining.length > 0 ? remaining : [createDefaultFigureProject()];
  saveFigureProjects(next);
  return next;
}

export function sanitizeAssetFilename(name: string): string {
  return path.basename(name).replace(/[^A-Za-z0-9._-]/g, '_');
}

export function saveGeneratedAsset(buffer: Buffer, ext: string, hint = 'plot'): {
  filename: string;
  url: string;
  fullPath: string;
} {
  const cleanExt = ext.replace(/^\./, '').toLowerCase() || 'png';
  const cleanHint = hint.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 32) || 'plot';
  const filename = `${cleanHint}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}.${cleanExt}`;
  const fullPath = path.join(figureAssetsDir(), filename);
  fs.writeFileSync(fullPath, buffer);
  return {
    filename,
    url: `/api/figure-studio/assets/${encodeURIComponent(filename)}`,
    fullPath,
  };
}

export function resolveSafeAssetPath(filename: string): string | null {
  const base = path.basename(filename);
  if (!base || base !== filename || base.includes('..') || /[/\\]/.test(base)) return null;
  const full = path.join(figureAssetsDir(), base);
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
  return full;
}

function splitDelimitedLine(line: string, sep: string): string[] {
  if (sep !== ',') return line.split(sep).map(s => s.trim().replace(/^"|"$/g, ''));
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseTabularPreview(rawText: string, filename: string): {
  format: string;
  columns?: string[];
  previewRows?: string[][];
  rowCountHint?: number;
} {
  const ext = path.extname(filename).toLowerCase().replace(/^\./, '');
  const lines = rawText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter(l => l.trim().length > 0 && !l.startsWith('##'));
  if (lines.length === 0) return { format: ext || 'txt' };

  if (ext === 'json') {
    try {
      const parsed = JSON.parse(rawText);
      const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.data) ? parsed.data : null);
      if (arr && arr.length > 0 && typeof arr[0] === 'object' && arr[0] !== null) {
        const cols = Object.keys(arr[0]).slice(0, 24);
        const rows = arr.slice(0, 5).map((r: any) => cols.map(c => String(r?.[c] ?? '').slice(0, 48)));
        return { format: 'json', columns: cols, previewRows: rows, rowCountHint: arr.length };
      }
    } catch {
      return { format: 'json' };
    }
  }

  const first = lines[0];
  const sep = ext === 'tsv' || ext === 'bed' || ext === 'vcf' || ext === 'gff' || ext === 'gff3' || first.includes('\t')
    ? '\t'
    : first.includes(',')
      ? ','
      : /\s+/.test(first)
        ? ' '
        : ',';
  const cols = (sep === ' ' ? first.trim().split(/\s+/) : splitDelimitedLine(first, sep)).slice(0, 30);
  const previewRows = lines.slice(1, 6).map(line =>
    (sep === ' ' ? line.trim().split(/\s+/) : splitDelimitedLine(line, sep)).slice(0, cols.length).map(v => v.slice(0, 48)),
  );
  return {
    format: ext || (sep === '\t' ? 'tsv' : 'csv'),
    columns: cols,
    previewRows,
    rowCountHint: Math.max(0, lines.length - 1),
  };
}

/** Only read a bounded prefix, including when inspecting a very large attached table. */
export function readTablePrefix(filePath: string, limit = 64 * 1024): { text: string; complete: boolean } {
  const fd = fs.openSync(filePath, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const buffer = Buffer.alloc(Math.min(size, limit));
    const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return { text: buffer.toString('utf8', 0, bytesRead), complete: bytesRead === size };
  } finally {
    fs.closeSync(fd);
  }
}

export function inspectLocalDataFile(filePath: string, originalName: string): FigureDataSource {
  const stat = fs.statSync(filePath);
  const ext = path.extname(originalName).toLowerCase().replace(/^\./, '') || 'txt';
  let meta: { format: string; columns?: string[]; previewRows?: string[][]; rowCountHint?: number } = { format: ext };

  if (ext === 'xlsx' || ext === 'xls') {
    try {
      const wb = XLSX.readFile(filePath, { sheetRows: 12 });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1 });
      if (rows.length > 0) {
        const cols = (rows[0] || []).map(v => String(v ?? '').trim()).slice(0, 30);
        const previewRows = rows.slice(1, 6).map(r => cols.map((_, idx) => String(r?.[idx] ?? '').slice(0, 48)));
        const range = sheet['!fullref'] ? XLSX.utils.decode_range(sheet['!fullref']) : undefined;
        const rowCountHint = range ? range.e.r - range.s.r : rows.length < 12 ? rows.length - 1 : undefined;
        meta = { format: ext, columns: cols, previewRows, rowCountHint };
      }
    } catch {
      meta = { format: ext };
    }
  } else if (['csv', 'tsv', 'txt', 'json', 'bed', 'vcf', 'gff', 'gff3', 'gtf', 'tab'].includes(ext)) {
    try {
      const { text, complete } = readTablePrefix(filePath);
      meta = parseTabularPreview(text, originalName);
      if (!complete) meta.rowCountHint = undefined;
    } catch {
      meta = { format: ext };
    }
  }

  return {
    id: `ds-${crypto.randomUUID().slice(0, 8)}`,
    name: originalName,
    source: 'local',
    path: filePath,
    size: stat.size,
    format: meta.format,
    columns: meta.columns,
    previewRows: meta.previewRows,
    rowCountHint: meta.rowCountHint,
    uploadedAt: new Date().toISOString(),
  };
}

export function buildClusterDataSource(params: {
  remotePath: string;
  sessionId: string;
  clusterLabel?: string;
  headText?: string;
  size?: number;
}): FigureDataSource {
  const name = path.posix.basename(params.remotePath) || params.remotePath;
  const meta = params.headText ? parseTabularPreview(params.headText, name) : { format: path.posix.extname(name).replace(/^\./, '') || 'file' };
  return {
    id: `ds-${crypto.randomUUID().slice(0, 8)}`,
    name,
    source: 'cluster',
    path: params.remotePath,
    sessionId: params.sessionId,
    clusterLabel: params.clusterLabel,
    size: params.size,
    format: meta.format,
    columns: meta.columns,
    previewRows: meta.previewRows,
    rowCountHint: params.headText && Buffer.byteLength(params.headText) === params.size ? meta.rowCountHint : undefined,
    uploadedAt: new Date().toISOString(),
  };
}

export type DemoDatasetId = 'volcano-deg' | 'expression-heatmap' | 'kegg-enrichment';

export function materializeDemoDataset(demoId: DemoDatasetId): FigureDataSource {
  const dir = figureUploadsDir();
  if (demoId === 'volcano-deg') {
    const filePath = path.join(dir, 'demo_rna_seq_deg.csv');
    if (!fs.existsSync(filePath)) {
      const rows = ['gene,log2FoldChange,pvalue,padj,baseMean'];
      const highlights: Array<[string, number, number, number, number]> = [
        ['TP53', 3.45, 1.2e-18, 2.4e-16, 4820],
        ['BRCA1', 2.88, 3.8e-15, 3.8e-13, 3150],
        ['EGFR', 3.92, 6.4e-21, 1.9e-18, 6210],
        ['MYC', 2.54, 1.5e-12, 7.5e-11, 5340],
        ['CDK4', 2.12, 4.2e-10, 1.4e-8, 2890],
        ['VEGFA', 3.15, 8.7e-16, 1.1e-13, 4120],
        ['MMP9', 4.18, 2.1e-22, 1.1e-19, 3780],
        ['PTEN', -3.28, 4.9e-17, 7.8e-15, 3920],
        ['CDKN1A', -2.76, 2.3e-13, 1.5e-11, 4410],
        ['RB1', -2.41, 7.6e-11, 3.0e-9, 2670],
        ['BAX', -2.95, 9.1e-14, 7.3e-12, 3100],
        ['FOXO3', -2.25, 3.4e-9, 9.5e-8, 2190],
      ];
      for (const [g, lfc, pv, padj, bm] of highlights) {
        rows.push(`${g},${lfc},${pv},${padj},${bm}`);
      }
      // Deterministic background genes
      let seed = 42;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      };
      for (let i = 1; i <= 168; i += 1) {
        const lfc = Number(((rand() - 0.5) * 4.4).toFixed(3));
        const sigBoost = Math.abs(lfc) > 1.2 && rand() > 0.45 ? rand() * 8 + 1.5 : rand() * 2.2;
        const pv = Math.max(1e-12, Math.pow(10, -sigBoost));
        const padj = Math.min(1, pv * (3 + rand() * 4));
        const bm = Math.round(120 + rand() * 4500);
        rows.push(`Gene_${String(i).padStart(3, '0')},${lfc},${pv.toExponential(3)},${padj.toExponential(3)},${bm}`);
      }
      fs.writeFileSync(filePath, rows.join('\n') + '\n', 'utf8');
    }
    const ds = inspectLocalDataFile(filePath, 'demo_rna_seq_deg.csv');
    return { ...ds, source: 'demo' };
  }

  if (demoId === 'expression-heatmap') {
    const filePath = path.join(dir, 'demo_expression_matrix.csv');
    if (!fs.existsSync(filePath)) {
      const lines = [
        'gene,Ctrl_1,Ctrl_2,Ctrl_3,Treat_1,Treat_2,Treat_3',
        'IL6,2.1,2.4,1.9,8.5,8.9,8.2',
        'TNF,1.8,2.0,1.7,7.9,8.3,7.6',
        'CXCL8,2.5,2.2,2.7,9.1,8.8,9.4',
        'STAT3,4.2,4.5,4.0,7.8,8.1,7.5',
        'NFKB1,3.9,4.1,3.7,7.4,7.2,7.7',
        'VEGFA,3.1,2.9,3.3,7.6,7.9,7.3',
        'MMP9,1.5,1.7,1.4,6.9,7.3,6.8',
        'HIF1A,3.4,3.6,3.2,7.1,6.9,7.4',
        'PTEN,8.2,8.5,7.9,3.1,2.8,3.4',
        'CDKN1A,7.8,7.5,8.0,2.9,3.2,2.7',
        'FOXO3,7.4,7.1,7.6,3.5,3.2,3.8',
        'RB1,6.9,7.2,6.7,3.3,3.0,3.5',
        'BAX,7.1,6.8,7.3,2.6,2.9,2.4',
        'CASP3,6.5,6.8,6.3,2.8,2.5,3.0',
        'SOD2,6.2,6.0,6.5,3.4,3.7,3.2',
        'CAT,5.9,6.1,5.7,2.9,3.1,2.6',
      ];
      fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
    }
    const ds = inspectLocalDataFile(filePath, 'demo_expression_matrix.csv');
    return { ...ds, source: 'demo' };
  }

  const filePath = path.join(dir, 'demo_kegg_enrichment.csv');
  if (!fs.existsSync(filePath)) {
    const lines = [
      'Pathway,Category,Count,RichFactor,padj',
      'PI3K-Akt signaling pathway,Signal Transduction,28,0.245,1.2e-11',
      'MAPK signaling pathway,Signal Transduction,24,0.218,4.5e-10',
      'Cytokine-cytokine receptor interaction,Immune System,22,0.204,1.8e-9',
      'Cell cycle,Cell Growth & Death,19,0.281,3.2e-9',
      'p53 signaling pathway,Cell Growth & Death,14,0.312,8.9e-9',
      'TNF signaling pathway,Signal Transduction,16,0.267,2.1e-8',
      'IL-17 signaling pathway,Immune System,13,0.255,6.4e-8',
      'Focal adhesion,Cellular Community,21,0.189,1.9e-7',
      'HIF-1 signaling pathway,Signal Transduction,15,0.232,4.3e-7',
      'Apoptosis,Cell Growth & Death,17,0.195,9.1e-7',
      'ECM-receptor interaction,Signaling Molecules,12,0.241,2.7e-6',
      'Oxidative phosphorylation,Energy Metabolism,18,0.168,8.4e-6',
      'FoxO signaling pathway,Signal Transduction,14,0.184,1.5e-5',
      'Autophagy - animal,Transport & Catabolism,13,0.172,3.9e-5',
    ];
    fs.writeFileSync(filePath, lines.join('\n') + '\n', 'utf8');
  }
  const ds = inspectLocalDataFile(filePath, 'demo_kegg_enrichment.csv');
  return { ...ds, source: 'demo' };
}
