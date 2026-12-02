// 对话工作目录推断与结果文件路径归一化工具（纯函数，便于单测）。
import { findLatestWorkflowExecutionContext } from '../../shared/workflowExecution';
import { isWindowsAbsolutePath } from '../components/rich-content/ContentFetcher';

export interface WorkingDirectoryMessage {
  role?: string;
  content?: string;
  thoughtSteps?: Array<{ step?: number; content?: string }>;
}

export interface WorkingDirectoryInfo {
  /** 该对话最可能正在使用的主工作目录（绝对路径，空串表示暂无） */
  primaryDir: string;
  /** 按可信度从高到低排序的候选基准目录，用于补全相对路径 */
  candidateDirs: string[];
}

const IGNORED_POSIX_PREFIXES = [
  '/dev/',
  '/proc/',
  '/sys/',
  '/bin/',
  '/sbin/',
  '/usr/bin/',
  '/usr/sbin/',
  '/usr/lib/',
  '/lib/',
  '/lib64/',
  '/etc/',
  '/run/',
  '/boot/',
  '/api/',
];

const FILE_EXT_TAIL_RE = /\.(?:png|jpe?g|gif|svg|bmp|webp|tiff?|csv|tsv|tab|pdf|x?html?|txt|md|json|log|out|err|fasta|fa|fna|ffn|fastq|fq|vcf|gvcf|bam|sam|cram|bed|gtf|gff3?|py|r|sh|bash|pl|rb|jl|c|cpp|h|hpp|js|ts|jsx|tsx|yml|yaml|xml|xlsx?|docx?|pptx?|zip|tar|gz|bz2|xz|rds|rdata|h5ad|loom|npy|npz|pkl|pt|pth|ckpt|pbs|slurm|lsf|sbatch|bsub)(?:\.gz)?$/i;

/** 清理从 Markdown/命令输出中提取出的路径边缘噪音字符 */
export function cleanExtractedPath(raw: string): string {
  return raw
    .trim()
    .replace(/^['"`<(\[]+/, '')
    .replace(/['"`>),.;:!?\]。，；：]+$/, '')
    .trim();
}

/** 归一化 POSIX 绝对路径（展开 ~/、合并重复斜杠、解析 ./ 与 ../） */
export function normalizePosixPath(input: string, home?: string): string {
  let raw = cleanExtractedPath(input).replace(/\\/g, '/');
  if (!raw) return '';
  if (raw === '~') {
    raw = home ? home.replace(/\/+$/, '') : '';
  } else if (raw.startsWith('~/')) {
    raw = home ? `${home.replace(/\/+$/, '')}/${raw.slice(2)}` : raw;
  }
  if (!raw.startsWith('/')) return raw;
  const parts = raw.split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return `/${stack.join('/')}`;
}

/** 归一化本地路径（Windows 反斜杠 / POSIX 斜杠） */
export function normalizeLocalPath(input: string): string {
  const cleaned = cleanExtractedPath(input);
  if (!cleaned) return '';
  if (/^[A-Za-z]:[\\/]/.test(cleaned)) {
    const drive = cleaned.slice(0, 2);
    const rest = cleaned.slice(2).replace(/\//g, '\\');
    const parts = rest.split('\\');
    const stack: string[] = [];
    for (const part of parts) {
      if (!part || part === '.') continue;
      if (part === '..') stack.pop();
      else stack.push(part);
    }
    return stack.length === 0 ? `${drive}\\` : `${drive}\\${stack.join('\\')}`;
  }
  if (cleaned.startsWith('/')) {
    return normalizePosixPath(cleaned);
  }
  return cleaned;
}

/** 获取路径的父目录（支持 POSIX 和 Windows 路径） */
export function parentDirOf(filePath: string): string | undefined {
  const cleaned = cleanExtractedPath(filePath);
  if (!cleaned) return undefined;
  if (/^[A-Za-z]:[\\/]/.test(cleaned)) {
    const normalized = normalizeLocalPath(cleaned);
    if (/^[A-Za-z]:\\$/.test(normalized)) return normalized;
    const idx = normalized.lastIndexOf('\\');
    if (idx <= 2) return `${normalized.slice(0, 2)}\\`;
    return normalized.slice(0, idx);
  }
  if (cleaned.startsWith('/')) {
    const normalized = normalizePosixPath(cleaned);
    if (normalized === '/') return '/';
    const idx = normalized.lastIndexOf('/');
    return idx <= 0 ? '/' : normalized.slice(0, idx);
  }
  return undefined;
}

function isUsefulRemoteDir(dir: string): boolean {
  if (!dir.startsWith('/') || dir === '/') return false;
  const lower = `${dir.toLowerCase()}/`;
  if (IGNORED_POSIX_PREFIXES.some(prefix => lower.startsWith(prefix))) return false;
  // 排除单级根系统目录（如 /usr, /opt），保留两级以上目录或用户目录
  const segments = dir.split('/').filter(Boolean);
  if (segments.length < 2) return false;
  return true;
}

function toDirectoryFromPosixToken(token: string, home?: string): string | null {
  const expanded = normalizePosixPath(token, home);
  if (!expanded.startsWith('/')) return null;
  if (FILE_EXT_TAIL_RE.test(expanded)) {
    const parent = parentDirOf(expanded);
    return parent && isUsefulRemoteDir(parent) ? parent : null;
  }
  return isUsefulRemoteDir(expanded) ? expanded : null;
}

function toDirectoryFromLocalToken(token: string): string | null {
  const normalized = normalizeLocalPath(token);
  if (!isWindowsAbsolutePath(normalized) && !normalized.startsWith('/')) return null;
  if (FILE_EXT_TAIL_RE.test(normalized)) {
    return parentDirOf(normalized) || null;
  }
  return normalized;
}

function collectTexts(messages: WorkingDirectoryMessage[]): string[] {
  const texts: string[] = [];
  const recent = messages.slice(-30).reverse();
  for (const msg of recent) {
    // 优先看最近一条消息正文，再看其工具执行步骤（包含 cd / pwd / 输出路径）
    if (msg.content) texts.push(msg.content);
    if (Array.isArray(msg.thoughtSteps) && msg.thoughtSteps.length > 0) {
      for (let i = msg.thoughtSteps.length - 1; i >= 0; i--) {
        const stepContent = msg.thoughtSteps[i]?.content;
        if (stepContent) texts.push(stepContent);
      }
    }
  }
  return texts;
}

/**
 * 推断当前对话最主要的工作目录及候选基准目录列表：
 * 1. 正式流程 runDir（优先 runDir 与 runDir/results）
 * 2. 最近消息和 Agent 工具步骤中的显式工作目录（cd / pwd / WORKDIR / 工作目录 / --outdir）
 * 3. 最近消息和工具步骤中高频出现的绝对文件父目录（不再局限于固定前缀，兼容任意集群挂载点）
 * 4. 端点家目录或本地配置的工作区
 */
export function extractWorkingDirectoryInfo(
  messages: WorkingDirectoryMessage[],
  options: {
    isRemote: boolean;
    endpointHome?: string;
    localWorkspaces?: string[];
  },
): WorkingDirectoryInfo {
  const ordered: string[] = [];
  const push = (dir?: string | null) => {
    if (!dir) return;
    const normalized = options.isRemote
      ? normalizePosixPath(dir, options.endpointHome)
      : normalizeLocalPath(dir);
    if (!normalized) return;
    if (options.isRemote && !isUsefulRemoteDir(normalized) && normalized !== normalizePosixPath(options.endpointHome || '', options.endpointHome)) {
      return;
    }
    const key = options.isRemote ? normalized : normalized.toLowerCase();
    if (!ordered.some(existing => (options.isRemote ? existing : existing.toLowerCase()) === key)) {
      ordered.push(normalized);
    }
  };

  if (options.isRemote) {
    const wf = findLatestWorkflowExecutionContext(
      messages.map(m => ({ role: m.role || 'user', content: m.content || '' })),
    );
    if (wf?.runDir) {
      push(wf.runDir);
      push(`${wf.runDir.replace(/\/+$/, '')}/results`);
    }

    const texts = collectTexts(messages);
    // 显式目录命令或标注：cd /path, pwd 输出, 工作目录: /path, --outdir /path, WORKDIR=/path
    const explicitPosixRe = /(?:(?:^|[;&|(\s])cd\s+(?:--\s+)?|(?:工作目录|输出目录|当前目录|目录|workdir|cwd|pwd|outdir|--out(?:put)?(?:-dir)?|-o)\s*[:=\s]+)(['"`]?)((?:~|\/)[^\s'"`;&|)\],，。;]+)\1/gi;
    // 任意 POSIX 绝对路径（排除 URL 中的 // 与相对路径）
    const anyPosixRe = /(?:^|[\s(`"'=:,，：\[])((?:~\/|\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._\-+]+)+))/g;

    const explicitDirs: string[] = [];
    const freq = new Map<string, { dir: string; count: number; recency: number }>();

    texts.forEach((text, textIdx) => {
      // 先扫显式目录指示
      explicitPosixRe.lastIndex = 0;
      let em: RegExpExecArray | null;
      while ((em = explicitPosixRe.exec(text)) !== null) {
        const rawTok = em[2];
        if (!rawTok || rawTok.startsWith('//')) continue;
        const dir = toDirectoryFromPosixToken(rawTok, options.endpointHome);
        if (dir && !explicitDirs.includes(dir)) explicitDirs.push(dir);
      }

      // 再扫所有绝对路径统计工作目录
      anyPosixRe.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = anyPosixRe.exec(text)) !== null) {
        const start = am.index;
        // 跳过 https://... 或 http://...
        const prefixCheck = text.slice(Math.max(0, start - 8), start + 2);
        if (/https?:\/?$/i.test(prefixCheck)) continue;
        const dir = toDirectoryFromPosixToken(am[1], options.endpointHome);
        if (!dir) continue;
        const prev = freq.get(dir);
        if (prev) {
          prev.count += 1;
        } else {
          freq.set(dir, { dir, count: 1, recency: textIdx });
        }
      }
    });

    for (const d of explicitDirs.slice(0, 6)) push(d);
    const ranked = [...freq.values()]
      .sort((a, b) => (b.count * 2 - b.recency * 0.35) - (a.count * 2 - a.recency * 0.35))
      .slice(0, 8);
    for (const item of ranked) push(item.dir);
    if (options.endpointHome) push(options.endpointHome);
  } else {
    const texts = collectTexts(messages);
    const explicitWinRe = /(?:(?:^|[;&|(\s])(?:cd|Set-Location)\s+(?:\/d\s+)?|(?:工作目录|输出目录|当前目录|目录|workdir|cwd|--out(?:put)?(?:-dir)?)\s*[:=\s]+)(['"`]?)([A-Za-z]:[\\/][^\r\n'"`;&|)\],，。]+)\1/gi;
    const anyWinRe = /([A-Za-z]:[\\/](?:[\w. -]+[\\/])*[\w. -]+)/g;

    const explicitDirs: string[] = [];
    const freq = new Map<string, { dir: string; count: number; recency: number }>();

    texts.forEach((text, textIdx) => {
      explicitWinRe.lastIndex = 0;
      let em: RegExpExecArray | null;
      while ((em = explicitWinRe.exec(text)) !== null) {
        const dir = toDirectoryFromLocalToken(em[2]);
        if (dir && !explicitDirs.some(d => d.toLowerCase() === dir.toLowerCase())) {
          explicitDirs.push(dir);
        }
      }
      anyWinRe.lastIndex = 0;
      let am: RegExpExecArray | null;
      while ((am = anyWinRe.exec(text)) !== null) {
        const dir = toDirectoryFromLocalToken(am[1]);
        if (!dir || /^[A-Za-z]:\\$/.test(dir)) continue;
        const key = dir.toLowerCase();
        const prev = freq.get(key);
        if (prev) prev.count += 1;
        else freq.set(key, { dir, count: 1, recency: textIdx });
      }
    });

    for (const d of explicitDirs.slice(0, 6)) push(d);
    const ranked = [...freq.values()]
      .sort((a, b) => (b.count * 2 - b.recency * 0.35) - (a.count * 2 - a.recency * 0.35))
      .slice(0, 6);
    for (const item of ranked) push(item.dir);
    for (const ws of options.localWorkspaces ?? []) push(ws);
  }

  return {
    primaryDir: ordered[0] || '',
    candidateDirs: ordered,
  };
}

/** 为远程相对路径或 ~/ 路径生成按优先级排序的绝对路径候选列表 */
export function resolveRemotePathCandidates(
  rawPath: string,
  candidateDirs: string[],
  endpointHome?: string,
): string[] {
  const cleaned = cleanExtractedPath(rawPath).replace(/\\/g, '/');
  if (!cleaned) return [];

  const results: string[] = [];
  const add = (p: string) => {
    const normalized = normalizePosixPath(p, endpointHome);
    if (normalized && normalized.startsWith('/') && !results.includes(normalized)) {
      results.push(normalized);
    }
  };

  if (cleaned.startsWith('/') || cleaned.startsWith('~/') || cleaned === '~') {
    add(cleaned);
    return results;
  }

  const rel = cleaned.replace(/^\.\//, '');
  for (const base of candidateDirs) {
    if (!base) continue;
    const normBase = normalizePosixPath(base, endpointHome);
    if (!normBase.startsWith('/')) continue;
    // 若 rel 本身带有第一段目录且与 normBase 末尾目录名重叠（例如 base=/work/results, rel=results/a.png），优先尝试去重后的路径
    const baseTail = normBase.split('/').filter(Boolean).pop();
    if (baseTail && rel.startsWith(`${baseTail}/`)) {
      add(`${normBase.replace(/\/+$/, '')}/${rel.slice(baseTail.length + 1)}`);
    }
    add(`${normBase.replace(/\/+$/, '')}/${rel}`);
  }
  if (endpointHome) {
    add(`${endpointHome.replace(/\/+$/, '')}/${rel}`);
  }
  return results;
}

/** 为本地相对路径生成候选路径列表 */
export function resolveLocalPathCandidates(
  rawPath: string,
  candidateDirs: string[],
): string[] {
  const cleaned = cleanExtractedPath(rawPath);
  if (!cleaned) return [];
  const results: string[] = [];
  const add = (p: string) => {
    const normalized = normalizeLocalPath(p);
    if (normalized && !results.some(x => x.toLowerCase() === normalized.toLowerCase())) {
      results.push(normalized);
    }
  };

  if (isWindowsAbsolutePath(cleaned) || cleaned.startsWith('/')) {
    add(cleaned);
    return results;
  }

  const rel = cleaned.replace(/^\.[\\/]/, '');
  for (const base of candidateDirs) {
    if (!base) continue;
    const sep = base.includes('\\') || /^[A-Za-z]:/.test(base) ? '\\' : '/';
    const joined = `${base.replace(/[\\/]+$/, '')}${sep}${rel.replace(/[\\/]+/g, sep)}`;
    add(joined);
  }
  add(cleaned);
  return results;
}
