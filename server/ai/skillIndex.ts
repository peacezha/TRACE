import fs from 'fs';
import path from 'path';
import matter from 'gray-matter';
import type { SkillIndex, SkillMetadata } from './types';
import { expandBioQuery, tokenizeRaw, type ExpandedBioQuery } from './bioQueryExpander';

export interface SkillIndexOptions {
  skillsDir: string;
  lsfSkillDir?: string;
  /** Bundled Donau (多瑙) scheduler skill pack directory (SKILL.md + references/). */
  donauSkillDir?: string;
  /** Optional writable directory for user-installed skills, scanned in addition to skillsDir. */
  userSkillsDir?: string;
  indexPath?: string;
  clusterSkills?: SkillMetadata[];
}

const SKILL_INDEX_VERSION = 3;

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.markdown',
  '.mplstyle',
  '.txt',
  '.rst',
  '.adoc',
  '.org',
  '.yml',
  '.yaml',
  '.json',
  '.toml',
  '.ini',
  '.conf',
  '.cfg',
  '.sh',
  '.bash',
  '.zsh',
  '.py',
  '.r',
  '.pl',
  '.rb',
  '.jl',
  '.lsf',
  '.sbatch',
  '.csv',
  '.tsv',
  '.log',
  '.out',
  '.err',
]);

export function isTextSkillFile(file: string): boolean {
  return file === 'SKILL.md' || TEXT_EXTENSIONS.has(path.extname(file).toLowerCase());
}

const LOCAL_INDEX_RECHECK_MS = 30_000;
const localIndexCache = new Map<string, {
  checkedAt: number;
  indexMtime: number;
  bundledVerified: boolean;
  index: SkillIndex;
}>();
const mergedClusterCache = new WeakMap<SkillIndex, {
  clusterSkills: SkillMetadata[];
  index: SkillIndex;
}>();
const lowerSkillCache = new WeakMap<SkillMetadata, {
  filename: string;
  name: string;
  desc: string;
  tags: string;
  tagsList: string[];
  content: string;
}>();

function toPosixPath(value: string): string {
  return value.split(path.sep).join('/');
}

function categoryFor(relativePath: string, source: SkillMetadata['source']): string {
  if (source === 'lsf' || source === 'donau') return 'system';
  if (source === 'cluster') return 'cluster';
  if (relativePath.startsWith('bio/')) return 'bio';
  if (relativePath.startsWith('nature/') || relativePath.includes('nature-')) return 'nature';
  if (relativePath.startsWith('ai/')) return 'ai';
  if (relativePath.startsWith('hpc/')) return 'hpc';
  return source === 'system' ? 'system' : 'user';
}

function normalizeSkillFilename(relativePath: string, source: SkillMetadata['source']): string {
  const filename = relativePath
    .replace(/\/SKILL\.md$/i, '')
    .replace(/\.[^/.]+$/i, '');
  return source === 'cluster' ? `cluster/${filename.replace(/^cluster\//, '')}` : filename;
}

function cleanExcerpt(content: string, maxChars = 1600): string {
  return content
    .replace(/^---[\s\S]*?---\s*/, '')
    .trim()
    .slice(0, maxChars);
}

function normalizeTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String).map(v => v.trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map(v => v.trim()).filter(Boolean);
  return [];
}

function skillFromFile(filePath: string, relativePath: string, source: SkillMetadata['source']): SkillMetadata | null {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = matter(raw);
    const filename = normalizeSkillFilename(relativePath, source);
    const name = String(parsed.data.name || path.basename(filename) || filename);
    const description = String(parsed.data.description || parsed.data.summary || cleanExcerpt(parsed.content, 240)).slice(0, 500);

    return {
      filename,
      name,
      description,
      tags: normalizeTags(parsed.data.tags),
      trigger: parsed.data.trigger ? String(parsed.data.trigger) : undefined,
      category: categoryFor(relativePath, source),
      content: raw,
      excerpt: cleanExcerpt(parsed.content),
      size: Buffer.byteLength(raw),
      isSystem: source === 'system' || source === 'lsf' || source === 'donau',
      source,
      sourcePath: filePath,
      dependsOn: Array.isArray(parsed.data.depends_on) ? parsed.data.depends_on.map(String) : undefined,
      relatedTo: Array.isArray(parsed.data.related_to) ? parsed.data.related_to.map(String) : undefined,
      usedWith: Array.isArray(parsed.data.used_with) ? parsed.data.used_with.map(String) : undefined,
      solves: Array.isArray(parsed.data.solves) ? parsed.data.solves.map(String) : undefined,
      relationsParsed: true,
    };
  } catch {
    return null;
  }
}

function collectSkillFiles(root: string, sourceRoot: string, source: SkillMetadata['source'], out: SkillMetadata[]) {
  if (!fs.existsSync(root)) return;
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.skill-index.json') continue;
    const fullPath = path.join(root, entry.name);
    if (entry.isDirectory()) {
      collectSkillFiles(fullPath, sourceRoot, source, out);
      continue;
    }
    if (!entry.isFile() || !isTextSkillFile(entry.name)) continue;
    const rel = toPosixPath(path.relative(sourceRoot, fullPath));
    const item = skillFromFile(fullPath, rel, source);
    if (item) out.push(item);
  }
}

// Some example scripts share a stem across R and Python. Keep existing IDs and
// add a suffix for the additional file, including indexes written by older Lab versions.
function distinctSkillIds(skills: SkillMetadata[]): SkillMetadata[] {
  const used = new Set<string>();
  const reserved = new Set(skills.map(skill => skill.source + ':' + skill.filename));
  return skills.map(skill => {
    const prefix = skill.source + ':';
    if (!used.has(prefix + skill.filename)) { used.add(prefix + skill.filename); return skill; }
    const base = skill.filename + (path.extname(skill.sourcePath) || '.ref');
    let filename = base;
    for (let n = 2; reserved.has(prefix + filename) || used.has(prefix + filename); n++) filename = base + '-' + n;
    used.add(prefix + filename);
    return { ...skill, filename };
  });
}

export function refreshSkillIndex(options: SkillIndexOptions): SkillIndex {
  const skills: SkillMetadata[] = [];

  if (fs.existsSync(options.skillsDir)) {
    for (const entry of fs.readdirSync(options.skillsDir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.skill-index.json') continue;
      const fullPath = path.join(options.skillsDir, entry.name);
      if (entry.isDirectory()) {
        collectSkillFiles(fullPath, options.skillsDir, 'system', skills);
      } else if (entry.isFile() && isTextSkillFile(entry.name)) {
        const item = skillFromFile(fullPath, toPosixPath(entry.name), 'user');
        if (item) skills.push(item);
      }
    }
  }

  if (options.donauSkillDir && fs.existsSync(options.donauSkillDir)) {
    const skillPath = path.join(options.donauSkillDir, 'SKILL.md');
    if (fs.existsSync(skillPath)) {
      const item = skillFromFile(skillPath, 'donau-hpc.md', 'donau');
      if (item) skills.push({ ...item, filename: 'donau-hpc' });
    }
    const refs = path.join(options.donauSkillDir, 'references');
    if (fs.existsSync(refs)) {
      collectSkillFiles(refs, refs, 'donau', skills);
    }
  }

  if (options.lsfSkillDir && fs.existsSync(options.lsfSkillDir)) {
    const skillPath = path.join(options.lsfSkillDir, 'SKILL.md');
    if (fs.existsSync(skillPath)) {
      const item = skillFromFile(skillPath, 'lsf-ncpgr.md', 'lsf');
      if (item) skills.push({ ...item, filename: 'lsf-ncpgr' });
    }
    const refs = path.join(options.lsfSkillDir, 'references');
    if (fs.existsSync(refs)) {
      collectSkillFiles(refs, refs, 'lsf', skills);
    }
  }

  // Merge cluster skills when provided
  if (options.clusterSkills && options.clusterSkills.length > 0) {
    skills.push(...options.clusterSkills);
  }

  if (options.userSkillsDir
    && path.resolve(options.userSkillsDir) !== path.resolve(options.skillsDir)
    && fs.existsSync(options.userSkillsDir)) {
    collectSkillFiles(options.userSkillsDir, options.userSkillsDir, 'user', skills);
  }

  const index = {
    catalogVersion: SKILL_INDEX_VERSION,
    generatedAt: new Date().toISOString(),
    skills: distinctSkillIds(skills).sort((a, b) => a.filename.localeCompare(b.filename)),
  };

  const indexPath = options.indexPath || path.join(options.skillsDir, '.skill-index.json');
  try {
    if (!options.clusterSkills?.length) {
      fs.writeFileSync(indexPath, JSON.stringify(index));
      localIndexCache.set(path.resolve(indexPath), {
        checkedAt: Date.now(),
        indexMtime: fs.statSync(indexPath).mtimeMs,
        bundledVerified: true,
        index,
      });
    }
  } catch {
    // Index cache is an optimization; route responses can still use the in-memory index.
  }
  return index;
}

/** 目录树下最新的文件修改时间（用于缓存失效判定；目录不存在返回 0） */
function newestMtimeMs(root: string): number {
  let newest = 0;
  if (!fs.existsSync(root)) return 0;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.skill-index.json') continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(fullPath);
      else if (entry.isFile()) {
        const mt = fs.statSync(fullPath).mtimeMs;
        if (mt > newest) newest = mt;
      }
    }
  }
  return newest;
}

export function loadOrRefreshSkillIndex(options: SkillIndexOptions): SkillIndex {
  const indexPath = options.indexPath || path.join(options.skillsDir, '.skill-index.json');
  const cacheKey = path.resolve(indexPath);
  const now = Date.now();
  let localIndex: SkillIndex | undefined;
  const memoryCached = localIndexCache.get(cacheKey);

  if (memoryCached && now - memoryCached.checkedAt < LOCAL_INDEX_RECHECK_MS) {
    localIndex = memoryCached.index;
  }

  try {
    if (!localIndex && fs.existsSync(indexPath)) {
      // 缓存失效判定：首次加载核对内置技能目录，后续仅检查可写的 userSkillsDir，
      // 避免每轮 AI 请求同步遍历 2,000+ 只读内置技能文件拖慢主事件循环。
      const cacheMtime = fs.statSync(indexPath).mtimeMs;
      const hasSeparateUserDir = Boolean(
        options.userSkillsDir
        && path.resolve(options.userSkillsDir) !== path.resolve(options.skillsDir),
      );
      const skipBundledWalk = Boolean(memoryCached?.bundledVerified && hasSeparateUserDir);
      const freshest = skipBundledWalk
        ? (options.userSkillsDir ? newestMtimeMs(options.userSkillsDir) : 0)
        : Math.max(
            newestMtimeMs(options.skillsDir),
            options.lsfSkillDir ? newestMtimeMs(options.lsfSkillDir) : 0,
            options.donauSkillDir ? newestMtimeMs(options.donauSkillDir) : 0,
            options.userSkillsDir ? newestMtimeMs(options.userSkillsDir) : 0,
          );
      if (freshest <= cacheMtime) {
        if (memoryCached?.index && memoryCached.indexMtime === cacheMtime) {
          memoryCached.checkedAt = now;
          memoryCached.bundledVerified = true;
          localIndex = memoryCached.index;
        } else {
          const index = JSON.parse(fs.readFileSync(indexPath, 'utf-8')) as SkillIndex;
          if (index.catalogVersion === SKILL_INDEX_VERSION && Array.isArray(index.skills)) {
            index.skills = distinctSkillIds(index.skills);
            localIndex = index;
            localIndexCache.set(cacheKey, { checkedAt: now, indexMtime: cacheMtime, bundledVerified: true, index });
          }
        }
      }
    }
  } catch {
    // Fall through and rebuild.
  }

  if (!localIndex) {
    // 远程技能不能写入本地索引文件，否则每轮对话都会把整个 1958 项技能库重建一遍。
    localIndex = refreshSkillIndex({ ...options, clusterSkills: undefined });
    let indexMtime = 0;
    try { indexMtime = fs.statSync(indexPath).mtimeMs; } catch { /* writable cache is optional */ }
    localIndexCache.set(cacheKey, { checkedAt: now, indexMtime, bundledVerified: true, index: localIndex });
  }

  const clusterSkills = options.clusterSkills;
  if (!clusterSkills || clusterSkills.length === 0) return localIndex;

  const mergedCached = mergedClusterCache.get(localIndex);
  if (mergedCached?.clusterSkills === clusterSkills) return mergedCached.index;

  const merged: SkillIndex = {
    generatedAt: new Date().toISOString(),
    skills: [...localIndex.skills, ...distinctSkillIds(clusterSkills)].sort((a, b) => a.filename.localeCompare(b.filename)),
  };
  mergedClusterCache.set(localIndex, { clusterSkills, index: merged });
  return merged;
}

function tokenize(query: string): string[] {
  return tokenizeRaw(query);
}

const HELPER_PATH_RE = /(?:^|\/)(?:usage-guide|readme|agents\/|scripts\/|examples\/|references\/)/i;
const NON_MARKDOWN_EXT_RE = /\.(?:py|r|sh|bash|zsh|pl|rb|jl|ya?ml|json|toml|ini|conf|cfg|csv|tsv|txt|mplstyle|lsf|sbatch|log|out|err)$/i;

export function isPrimarySkillEntry(skill: SkillMetadata): boolean {
  const srcPath = (skill.sourcePath || '').replace(/\\/g, '/');
  if (srcPath && NON_MARKDOWN_EXT_RE.test(srcPath)) return false;
  if (HELPER_PATH_RE.test(skill.filename)) return false;
  return true;
}

export function scoreSkill(skill: SkillMetadata, query: string): number {
  return scoreExpandedSkill(skill, query.trim().toLowerCase(), expandBioQuery(query));
}

function getLowerSkillFields(skill: SkillMetadata) {
  let cached = lowerSkillCache.get(skill);
  if (!cached) {
    const tagsList = skill.tags.map(tag => tag.toLowerCase());
    cached = {
      filename: skill.filename.toLowerCase(),
      name: skill.name.toLowerCase(),
      desc: skill.description.toLowerCase(),
      tags: tagsList.join(' '),
      tagsList,
      content: `${skill.trigger || ''}\n${skill.excerpt}`.toLowerCase(),
    };
    lowerSkillCache.set(skill, cached);
  }
  return cached;
}

function scoreExpandedSkill(skill: SkillMetadata, query: string, expanded: ExpandedBioQuery): number {
  const lower = getLowerSkillFields(skill);
  const filename = lower.filename;
  const name = lower.name;
  const exactPath = query === filename || query === `${skill.source}:${filename}`;
  const exactName = query === name || filename.endsWith('/' + query);
  if (!exactPath && !exactName && expanded.primaryTerms.length === 0 && expanded.expandedTerms.length === 0) return 0;
  const desc = lower.desc;
  const tags = lower.tags;
  const content = lower.content;

  let score = 0;
  if (exactPath) score += 100;
  else if (exactName) score += 40;
  if (lower.tagsList.some(tag => expanded.primaryTerms.includes(tag))) score += 12;
  for (const term of expanded.primaryTerms) {
    if (filename.includes(term)) score += 8;
    if (name.includes(term)) score += 7;
    if (tags.includes(term)) score += 6;
    if (desc.includes(term)) score += 4;
    if (content.includes(term)) score += 2;
  }

  for (const term of expanded.expandedTerms) {
    if (filename.includes(term)) score += 9;
    if (name.includes(term)) score += 7;
    if (tags.includes(term)) score += 5;
    if (desc.includes(term)) score += 3;
    if (content.includes(term)) score += 1;
  }

  for (const slug of expanded.blueprintSlugs) {
    if (filename.endsWith(`/${slug}`) || filename === slug || filename.includes(`workflows/${slug}`)) {
      score += 24;
    }
  }

  if (score <= 0) return 0;

  // Bulk RNA-seq queries should not be hijacked by small-rna-seq unless miRNA/small-RNA was asked
  if (!expanded.wantsSmallRna && filename.includes('small-rna-seq/')) {
    score = Math.round(score * 0.25);
  }
  // Single-cell queries should not be hijacked by spatial-transcriptomics unless spatial was asked
  if (!expanded.wantsSpatial && filename.includes('spatial-transcriptomics/')) {
    score = Math.round(score * 0.4);
  }

  // Primary SKILL.md entries rank decisively above auxiliary scripts, usage-guides, and agent manifests
  const primary = isPrimarySkillEntry(skill);
  if (primary) {
    score = Math.round(score * 1.25);
    if (expanded.wantsWorkflow && filename.startsWith('bioskills/workflows/')) {
      score += 10;
    }
  } else if (!expanded.wantsCodeAsset) {
    score = Math.max(1, Math.round(score * 0.35));
  }

  if (skill.source === 'imported') score += 1;
  return score;
}

export function searchSkillIndex(
  index: SkillIndex,
  query: string,
  limit = 5,
  options?: { excludeFilenames?: string[] },
): SkillMetadata[] {
  const excluded = options?.excludeFilenames?.length ? new Set(options.excludeFilenames) : null;
  const text = query.trim().toLowerCase();
  if (!text || limit <= 0) return [];
  // Tokenization and bilingual expansion depend on the query, not on each of the ~2,000 entries.
  const expanded = expandBioQuery(query);
  return index.skills
    .filter(skill => !excluded || !excluded.has(skill.filename))
    .map(skill => ({ ...skill, score: scoreExpandedSkill(skill, text, expanded) }))
    .filter(skill => (skill.score || 0) > 0)
    .sort((a, b) => (b.score || 0) - (a.score || 0) || a.filename.localeCompare(b.filename))
    .slice(0, limit);
}

// Keep selection identity, order and the per-turn reading limit identical in the
// native runner and both routing paths. Ordinary text quoting a skill stays intact.
export function parseSkillRequest(query: string) {
  const selected = new Map<string, { source: string; filename: string }>();
  const referenceLine = /^(?:参考技能「(system|user|imported|cluster|lsf|donau):([^」\r\n]{1,1000})」|Use skill “(system|user|imported|cluster|lsf|donau):([^”\r\n]{1,1000})”)[ \t]*\r?$/gm;
  const text = query.replace(referenceLine, (_, zhSource, zhFile, enSource, enFile) => {
    const source = zhSource ?? enSource;
    const filename = zhFile ?? enFile;
    if (selected.size < 3) selected.set(`${source}:${filename}`, { source, filename });
    return '';
  }).trim();
  return { text, references: [...selected.values()] };
}

export function resolveTaskSkills(index: SkillIndex | undefined, query: string, hints: string[], limit: number) {
  const { text, references } = parseSkillRequest(query);
  const candidates: SkillMetadata[] = [];
  const missing: string[] = [];
  for (const { source, filename } of references) {
    const selected = index?.skills.find(skill => skill.source === source && skill.filename === filename);
    if (selected) candidates.push(selected);
    else missing.push(`${source}:${filename}`);
  }

  if (!references.length && index) {
    // Historical context is a fallback for follow-ups, not a competing search query.
    const followUp = /^(?:请|帮我|麻烦)?(?:继续|继续执行|接着做|下一步|按计划执行|分析数据|处理数据|继续分析|continue|next step|go ahead)[!！。.?？\s]*$/i.test(text);
    const search = followUp && hints.some(Boolean) ? hints.join(' ') : text;
    const matches = searchSkillIndex(index, search, limit, { excludeFilenames: ['trace-master-router'] });
    candidates.push(...matches.filter(skill => (skill.score ?? 0) >= 8));
  }
  return { text, candidates, missing, explicit: references.length > 0 };
}

export function readSkillPage(index: SkillIndex, source: string, filename: string, offset = 0) {
  const skill = index.skills.find(item => item.source === source && item.filename === filename);
  if (!skill) throw new Error('未找到此技能，请重新搜索或刷新技能库。');
  const end = Math.min(offset + 8000, skill.content.length);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > end) throw new Error('技能阅读位置超出范围。');
  const next = end < skill.content.length ? end : null;
  const cachedExcerpt = skill.source === 'cluster' && skill.size > Buffer.byteLength(skill.content);
  const footer = next !== null ? `继续阅读请传 offset=${next}` : cachedExcerpt ? '已到集群缓存末尾，原文件还有内容。' : '已到正文末尾。';
  return { filename, source, content: skill.content.slice(offset, end), offset, nextOffset: next, footer };
}

export function formatSkillSearchResults(results: SkillMetadata[], maxSnippetChars = 3000): string[] {
  return results.map(skill => {
    const snippet = (skill.excerpt || skill.content).slice(0, maxSnippetChars);
    return `[${skill.filename}]\n${snippet}${(skill.excerpt || skill.content).length > maxSnippetChars ? '\n...(truncated)' : ''}`;
  });
}

// ── Bible Chunking ──

export interface BibleChunk {
  chapter: string;
  content: string;
  tokenCount: number;
  relevanceScore: number;
}


// Cluster skill parser. Works from content strings, not the local filesystem.

export function skillFromContent(
  relativePath: string,
  raw: string,
  source: SkillMetadata['source'],
  size: number,
): SkillMetadata | null {
  try {
    const parsed = matter(raw);
    const filename = normalizeSkillFilename(relativePath, source);
    const name = String(parsed.data.name || path.basename(filename) || filename);
    const description = String(parsed.data.description || parsed.data.summary || cleanExcerpt(parsed.content, 240)).slice(0, 500);
    return {
      filename,
      name,
      description,
      tags: normalizeTags(parsed.data.tags),
      trigger: parsed.data.trigger ? String(parsed.data.trigger) : undefined,
      category: categoryFor(relativePath, source),
      content: raw,
      excerpt: cleanExcerpt(parsed.content),
      size,
      isSystem: false,
      source,
      sourcePath: source === 'cluster' ? `cluster:~/trace_lab_skills/${relativePath}` : relativePath,
      dependsOn: Array.isArray(parsed.data.depends_on) ? parsed.data.depends_on.map(String) : undefined,
      relatedTo: Array.isArray(parsed.data.related_to) ? parsed.data.related_to.map(String) : undefined,
      usedWith: Array.isArray(parsed.data.used_with) ? parsed.data.used_with.map(String) : undefined,
      solves: Array.isArray(parsed.data.solves) ? parsed.data.solves.map(String) : undefined,
      relationsParsed: true,
    };
  } catch {
    return null;
  }
}

export function buildBibleChunks(content: string): BibleChunk[] {
  const body = content.replace(/^---[\s\S]*?---\s*/, '').trim();
  const sections = body.split(/^## /m);
  const chunks: BibleChunk[] = [];

  for (const section of sections) {
    if (!section.trim()) continue;
    const newlineIdx = section.indexOf('\n');
    const chapter = newlineIdx > 0 ? section.slice(0, newlineIdx).trim() : section.trim();
    const text = newlineIdx > 0 ? section.slice(newlineIdx + 1).trim() : '';
    if (!text) continue;

    chunks.push({
      chapter,
      content: `## ${chapter}\n${text}`,
      tokenCount: estimateTokenCount(text),
      relevanceScore: 0,
    });
  }

  return chunks;
}

function estimateTokenCount(text: string): number {
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if ((code >= 0x4E00 && code <= 0x9FFF) || (code >= 0x3040 && code <= 0x30FF)) {
      cjk += 1;
    } else {
      other += 1;
    }
  }
  return Math.ceil(cjk / 1.5) + Math.ceil(other / 4);
}

export function searchBibleChunks(chunks: BibleChunk[], query: string, limit = 3): BibleChunk[] {
  const terms = tokenize(query);
  if (terms.length === 0) return chunks.slice(0, limit);

  const scored = chunks.map(chunk => {
    const lower = chunk.content.toLowerCase();
    let score = 0;
    for (const term of terms) {
      const count = lower.split(term).length - 1;
      score += count * 5;
      if (chunk.chapter.toLowerCase().includes(term)) score += 10;
    }
    return { ...chunk, relevanceScore: score };
  });

  const matched = scored.filter(c => c.relevanceScore > 0);
  if (matched.length > 0) return matched.sort((a, b) => b.relevanceScore - a.relevanceScore).slice(0, limit);

  // No matches — return first chunks sorted by token count so the caller can
  // fit at least some general context into its budget.
  return [...scored].sort((a, b) => a.tokenCount - b.tokenCount).slice(0, limit);
}
