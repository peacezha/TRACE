import { useWorkflowLocale, useWorkflowText } from '../i18n';
import React, { useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Code2,
  Copy,
  Database,
  FileImage,
  FileText,
  Flame,
  Info,
  Lightbulb,
  PanelRightOpen,
  Play,
  Sparkles,
} from 'lucide-react';
import type { Element } from 'hast';
import type { WebPanelRequest } from './WebPanelDrawer';
import { buildChatFileViewUrls, isWindowsAbsolutePath } from './rich-content/ContentFetcher';
import HtmlArtifactCard from './rich-content/HtmlArtifactCard';
import ImageLightbox from './ImageLightbox';
import { highlightCode } from './codeHighlight';
import { stripDsmlMarkup } from '../../shared/dsml';

/** Agent 协议标签转 Markdown：<execute>→代码块，<done>/<ask>→加粗摘要；
 *  顺带剥离模型误写进正文的 DSML 工具标记（历史消息渲染时同样生效）。 */
function normalizeAgentMarkup(content: string): string {
  return stripDsmlMarkup(content)
    .replace(/<execute>([\s\S]*?)<\/execute>/g, (_: string, command: string) => `\`\`\`bash\n${command.trim()}\n\`\`\``)
    .replace(/<done>([\s\S]*?)<\/done>/g, (_: string, summary: string) => `**${summary.trim()}**`)
    .replace(/<ask>([\s\S]*?)<\/ask>/g, (_: string, question: string) => `**${question.trim()}**`);
}

/**
 * Windows 路径保护（图片与链接）：CommonMark 把链接目的地里的 `\` 当转义符（`\.`→`.`、`\_`→`_`），
 * `C:\dir\.hidden\x.png` / `[报告](C:\dir\.hidden\report.md)` 这类路径会被吃掉一层导致 404。
 * 解析前把单反斜杠翻倍，转义处理后恰好还原。（尖括号目的地 <...> 不处理转义，无需保护。）
 */
function protectWindowsImagePaths(content: string): string {
  return content.replace(
    /(!?\[[^\]]*\]\(\s*)([a-zA-Z]:\\[^)\s]+)/g,
    (_m: string, pre: string, p: string) => pre + p.replace(/\\/g, '\\\\'),
  );
}

/**
 * Safe AST remark plugin converting `==highlighted text==` inside prose text nodes
 * into `<mark class="trace-highlight">`. Code blocks and inline code are never touched.
 */
function remarkHighlight() {
  const transform = (node: any) => {
    if (!node || !Array.isArray(node.children)) return;
    if (node.type === 'code' || node.type === 'inlineCode') return;
    const nextChildren: any[] = [];
    for (const child of node.children) {
      if (child.type === 'text' && typeof child.value === 'string' && child.value.includes('==')) {
        const regex = /==([^=\n]+?)==/g;
        let lastIndex = 0;
        let match: RegExpExecArray | null;
        let matched = false;
        while ((match = regex.exec(child.value)) !== null) {
          if (match[1].trim().length === 0) continue;
          matched = true;
          if (match.index > lastIndex) {
            nextChildren.push({ type: 'text', value: child.value.slice(lastIndex, match.index) });
          }
          nextChildren.push({
            type: 'highlight',
            data: { hName: 'mark', hProperties: { className: ['trace-highlight'] } },
            children: [{ type: 'text', value: match[1] }],
          });
          lastIndex = match.index + match[0].length;
        }
        if (matched) {
          if (lastIndex < child.value.length) {
            nextChildren.push({ type: 'text', value: child.value.slice(lastIndex) });
          }
        } else {
          nextChildren.push(child);
        }
      } else {
        transform(child);
        nextChildren.push(child);
      }
    }
    node.children = nextChildren;
  };
  return transform;
}

export type SemanticLinkKind = 'database' | 'paper' | 'code' | 'web';

const DATABASE_HOST_RE = /(?:askwheat\.plantdatabases\.org|plantdatabases\.org|wheatomics|wheatgenome|graingenes|gramene|ensembl\.org|ncbi\.nlm\.nih\.gov|uniprot\.org|genome\.jp|kegg\.jp|alphafold\.ebi\.ac\.uk|rcsb\.org|ebi\.ac\.uk|string-db\.org|chembl|pubchem|gnomad|ngdc\.cncb\.ac\.cn|arabidopsis\.org|rice\.uga\.edu|maizegdb\.org|phytozome|jgi\.doe\.gov)/i;
const PAPER_HOST_RE = /(?:doi\.org|pubmed|europepmc\.org|pmc\.ncbi|biorxiv\.org|medrxiv\.org|arxiv\.org|nature\.com|science\.org|cell\.com|springer\.com|wiley\.com|oup\.com|oxfordjournals|plos\.org|frontiersin\.org|sciencedirect\.com|pnas\.org|mdpi\.com|bmc|academic\.oup)/i;
const CODE_HOST_RE = /(?:github\.com|gitlab\.com|bitbucket\.org|bioconductor\.org|pypi\.org|cran\.r-project\.org|npmjs\.com|readthedocs\.io|huggingface\.co)/i;

export function classifyLinkKind(href?: string): SemanticLinkKind {
  if (!href || !/^https?:\/\//i.test(href)) return 'web';
  if (DATABASE_HOST_RE.test(href)) return 'database';
  if (PAPER_HOST_RE.test(href)) return 'paper';
  if (CODE_HOST_RE.test(href)) return 'code';
  return 'web';
}

/**
 * Markdown 图片 src → 原始文件路径：剥 file:// scheme；mdast-util-to-hast 的
 * normalizeUri 会把反斜杠等字符 percent-encode（Windows 路径进来是 `C:%5C...`），
 * 盘符路径解码还原（含裸 % 的非法串保持原样）。
 */
export function normalizeChatImagePath(src: string): string {
  let filePath = src.replace(/^file:\/\//i, '');
  if (/^\/[a-zA-Z]:/.test(filePath)) filePath = filePath.slice(1);
  if (/^[a-zA-Z]:/.test(filePath)) {
    try { filePath = decodeURIComponent(filePath); } catch { /* keep as-is */ }
  }
  return filePath;
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 识别对话 Markdown 链接中的集群/本地文件路径，防止浏览器把 `/public/home/...`
 * 错误拼成 `http://127.0.0.1:3017/public/home/...` 并在外部打开空白网页。
 * 支持：
 * - POSIX 绝对路径：`/public/home/.../ANALYSIS_REPORT.md`（排除 `/api/...`）
 * - 主目录相对路径：`~/trace/results/ANALYSIS_REPORT.md`
 * - 相对路径：`results/ANALYSIS_REPORT.md`、`./report.html`
 * - `file://` 路径：`file:///public/home/...`、`file:///C:/...`
 * - Windows 绝对路径：`C:\work\report.md`
 * - 误拼接的本机回环链接：`http://127.0.0.1:3017/public/home/...` 或 `/api/files/view?path=...`
 */
export function parseChatFileLink(href?: string): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  if (/^(?:mailto|tel|javascript|data|blob):/i.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase();
      if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]') {
        return null;
      }
      if (parsed.pathname === '/api/files/view' || parsed.pathname === '/api/local/files/view' || parsed.pathname === '/api/files/download') {
        const paramPath = parsed.searchParams.get('path')?.trim();
        return paramPath ? safeDecodeUri(paramPath) : null;
      }
      if (parsed.pathname === '/' || parsed.pathname.startsWith('/api/')) {
        return null;
      }
      return safeDecodeUri(parsed.pathname);
    } catch {
      return null;
    }
  }

  if (/^file:\/\//i.test(trimmed)) {
    const cleaned = normalizeChatImagePath(trimmed).split(/[?#]/)[0];
    return cleaned ? safeDecodeUri(cleaned) : null;
  }

  if (/^[a-zA-Z]:(?:[\\/]|%5[cC])/.test(trimmed)) {
    const cleaned = safeDecodeUri(trimmed.split(/[?#]/)[0]);
    return cleaned || null;
  }

  // 其它带协议头的链接（ftp://, ssh://, vscode:// 等）不当作文件链接处理
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return null;
  }

  if (trimmed.startsWith('//')) {
    return null;
  }

  const withoutQuery = trimmed.split(/[?#]/)[0];
  if (!withoutQuery || withoutQuery === '/' || withoutQuery.startsWith('/api/')) {
    return null;
  }
  return safeDecodeUri(withoutQuery);
}

export function resolveChatFileHref(
  filePath: string,
  opts: { sessionId?: string | null; workspace?: string } = {},
): string {
  return buildChatFileViewUrls(filePath, opts)[0];
}

export function resolveChatImageCandidates(
  src: string,
  opts: { sessionId?: string | null; workspace?: string } = {},
): string[] {
  if (/^(https?:|data:|blob:)/i.test(src)) return [src];
  const filePath = normalizeChatImagePath(src);
  return buildChatFileViewUrls(filePath, { sessionId: opts.sessionId, workspace: opts.workspace });
}

export function resolveChatImageSrc(
  src: string,
  opts: { sessionId?: string | null; workspace?: string } = {},
): string {
  return resolveChatImageCandidates(src, opts)[0];
}

function chatUrlTransform(url: string): string {
  if (/^(file:|data:|blob:)/i.test(url) || /^[a-zA-Z]:(?:[\\/]|%5c)/i.test(url)) return url;
  return defaultUrlTransform(url);
}

function ChatImage({ src, alt, sessionId, workspace, onOpenWebPanel, onExpandImage }: {
  src: string;
  alt: string;
  sessionId?: string | null;
  workspace?: string;
  onOpenWebPanel?: (request: WebPanelRequest) => void;
  onExpandImage?: (src: string, title?: string) => void;
}) {
  const t = useWorkflowText();
  const [attempt, setAttempt] = useState(0);
  const candidates = resolveChatImageCandidates(src, { sessionId, workspace });

  if (attempt >= candidates.length) {
    return (
      <span className="inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded bg-scholar-900/70 border border-scholar-700/60 text-xs text-scholar-400">
        <FileImage className="w-3 h-3 shrink-0" />
        <code className="break-all" title={alt || undefined}>{normalizeChatImagePath(src)}</code>
      </span>
    );
  }

  const resolved = candidates[attempt];
  const isWebImage = /^https?:\/\//i.test(resolved);
  const openSidePanel = isWebImage && onOpenWebPanel
    ? () => onOpenWebPanel({ url: resolved, title: alt || undefined })
    : undefined;
  const expand = !isWebImage && onExpandImage
    ? () => onExpandImage(resolved, alt || undefined)
    : undefined;
  const clickable = !!(openSidePanel || expand);
  return (
    <img
      src={resolved}
      alt={alt}
      loading="lazy"
      className={`max-w-full max-h-96 object-contain rounded-lg border border-scholar-700/60 bg-scholar-950/40 ${clickable ? 'cursor-pointer' : ''} ${openSidePanel ? 'hover:border-accent/50' : ''}`}
      title={openSidePanel ? t('点击在侧边打开') : expand ? t('点击放大') : undefined}
      onError={() => setAttempt(a => a + 1)}
      onClick={openSidePanel ?? expand}
    />
  );
}

function hastText(node: Element | Element['children'][number] | undefined): string {
  if (!node) return '';
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map(child => hastText(child)).join('');
  return '';
}

function extractCodeMeta(preNode: unknown): { lang: string; text: string; fullPageHtml: string | null } {
  const element = preNode as Element | undefined;
  if (!element || element.type !== 'element') return { lang: '', text: '', fullPageHtml: null };
  const code = element.children.find(
    (child): child is Element => child.type === 'element' && child.tagName === 'code',
  );
  if (!code) return { lang: '', text: '', fullPageHtml: null };
  const className = code.properties?.className;
  const classes = Array.isArray(className) ? className.join(' ') : typeof className === 'string' ? className : '';
  const langMatch = classes.match(/(?:^|\s)language-([a-zA-Z0-9_+-]+)(?:\s|$)/);
  const lang = langMatch ? langMatch[1] : '';
  const text = hastText(code).replace(/\n$/, '');
  const fullPageHtml = lang.toLowerCase() === 'html' && /<!doctype\s+html|<html[\s>]/i.test(text) ? text : null;
  return { lang, text, fullPageHtml };
}

function HtmlFenceLauncher({ html }: { html: string }) {
  const t = useWorkflowText();
  const [rendered, setRendered] = useState(false);
  if (rendered) return <HtmlArtifactCard html={html} />;
  return (
    <button
      type="button"
      onClick={() => setRendered(true)}
      className="mt-1 mb-2 inline-flex items-center gap-1 px-2 py-1 rounded-md border border-accent/40 bg-accent/10 text-[11px] text-accent hover:bg-accent/20 transition-colors"
    >
      <Play className="w-3 h-3" />
      {t('渲染为交互页面')}
    </button>
  );
}

/** 代码块渲染：主题自适应配色 + 轻量语法高亮 + 语言标签与一键复制栏，```html 完整页面围栏追加交互渲染入口 */
function ChatPre({ node, children }: { node?: unknown; children?: React.ReactNode }) {
  const t = useWorkflowText();
  const { lang, text, fullPageHtml } = extractCodeMeta(node);
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="trace-code-block" data-code-lang={lang || 'text'}>
      {(lang || text.length > 0) && (
        <div className="trace-code-header">
          <span className="trace-code-lang">
            <Code2 className="w-3.5 h-3.5 opacity-75 shrink-0" aria-hidden="true" />
            <span>{lang || 'text'}</span>
          </span>
          {text.length > 0 && (
            <button
              type="button"
              onClick={handleCopy}
              className="trace-code-copy"
              data-copied={copied ? 'true' : undefined}
              title={t('复制代码')}
              aria-label={t('复制代码')}
            >
              {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{t(copied ? '已复制' : '复制')}</span>
            </button>
          )}
        </div>
      )}
      <pre>
        {text.length > 0 ? (
          <code className={lang ? `language-${lang}` : undefined}>{highlightCode(text, lang)}</code>
        ) : (
          children
        )}
      </pre>
      {fullPageHtml !== null && <HtmlFenceLauncher html={fullPageHtml} />}
    </div>
  );
}

type CalloutKind = 'note' | 'tip' | 'important' | 'warning' | 'caution';

const CALLOUT_META: Record<CalloutKind, { label: string; icon: typeof Info }> = {
  note: { label: '说明', icon: Info },
  tip: { label: '建议', icon: Lightbulb },
  important: { label: '核心要点', icon: Sparkles },
  warning: { label: '注意', icon: AlertTriangle },
  caution: { label: '警告', icon: Flame },
};

function detectCalloutFromNode(node: unknown): { kind: CalloutKind; markerText: string } | null {
  const raw = hastText(node as Element | undefined).trim();
  const gfm = raw.match(/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i);
  if (gfm) {
    return { kind: gfm[1].toLowerCase() as CalloutKind, markerText: gfm[0] };
  }
  if (/^(?:核心结论|关键结论|重要提示|重点)[:：]/.test(raw)) {
    return { kind: 'important', markerText: '' };
  }
  if (/^(?:提示|建议|小贴士)[:：]/.test(raw)) {
    return { kind: 'tip', markerText: '' };
  }
  if (/^(?:注意|风险提示|局限性)[:：]/.test(raw)) {
    return { kind: 'warning', markerText: '' };
  }
  if (/^(?:警告|严重警告|禁止)[:：]/.test(raw)) {
    return { kind: 'caution', markerText: '' };
  }
  return null;
}

function stripCalloutMarkerFromChildren(children: React.ReactNode): React.ReactNode {
  let stripped = false;
  const stripNode = (node: React.ReactNode): React.ReactNode => {
    if (stripped) return node;
    if (typeof node === 'string') {
      const next = node.replace(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i, '');
      if (next !== node) {
        stripped = true;
        return next;
      }
      return node;
    }
    if (Array.isArray(node)) {
      return node.map(item => stripNode(item));
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(node) && node.props?.children !== undefined) {
      return React.cloneElement(node, {}, stripNode(node.props.children));
    }
    return node;
  };
  return stripNode(children);
}

function ChatBlockquote({ node, children }: { node?: unknown; children?: React.ReactNode }) {
  const t = useWorkflowText();
  const callout = detectCalloutFromNode(node);
  if (!callout) {
    return <blockquote>{children}</blockquote>;
  }
  const meta = CALLOUT_META[callout.kind];
  const Icon = meta.icon;
  const body = callout.markerText ? stripCalloutMarkerFromChildren(children) : children;
  return (
    <blockquote className={`trace-callout trace-callout-${callout.kind}`} data-callout={callout.kind}>
      <div className="trace-callout-title">
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span>{t(meta.label)}</span>
      </div>
      <div className="trace-callout-body">{body}</div>
    </blockquote>
  );
}

export interface ChatFileLinkRequest {
  path: string;
  title?: string;
  sessionId?: string | null;
  workspace?: string;
}

interface MarkdownMessageProps {
  content: string;
  onOpenWebPanel?: (request: WebPanelRequest) => void;
  onOpenFileLink?: (request: ChatFileLinkRequest) => void;
  sessionId?: string | null;
  workspace?: string;
}

const REMARK_PLUGINS = [remarkGfm, remarkHighlight];

const MarkdownTable = ({ children }: { children?: React.ReactNode }) => (
  <div className="trace-table-scroll"><table className="trace-data-table">{children}</table></div>
);

const MarkdownMessage = React.memo(function MarkdownMessage({ content, onOpenWebPanel, onOpenFileLink, sessionId, workspace }: MarkdownMessageProps) {
  const [lightbox, setLightbox] = useState<{ src: string; title?: string } | null>(null);
  const t = useWorkflowText();
  const english = useWorkflowLocale() === 'en-US';
  const normalizedContent = React.useMemo(
    () => protectWindowsImagePaths(normalizeAgentMarkup(content)),
    [content],
  );
  const markdownComponents = React.useMemo(() => ({
    pre: ChatPre,
    blockquote: ChatBlockquote,
    table: MarkdownTable,
    a: ({ children, href, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { children?: React.ReactNode }) => {
      const filePath = parseChatFileLink(href);
      if (filePath) {
        const isRemoteFile = Boolean(sessionId && sessionId !== 'local-workbench' && !isWindowsAbsolutePath(filePath));
        const safeHref = resolveChatFileHref(filePath, { sessionId, workspace });
        return (
          <a
            {...props}
            href={safeHref}
            data-link-kind={isRemoteFile ? 'cluster-file' : 'local-file'}
            data-file-path={filePath}
            className="trace-link trace-link-code"
            title={english
              ? `Preview ${isRemoteFile ? 'cluster' : 'local'} file in the app: ${filePath}`
              : isRemoteFile ? `点击在软件内预览集群文件：${filePath}` : `点击在软件内预览本地文件：${filePath}`}
            onClick={(event) => {
              if (onOpenFileLink) {
                event.preventDefault();
                onOpenFileLink({
                  path: filePath,
                  title: typeof children === 'string' ? children : undefined,
                  sessionId,
                  workspace,
                });
              }
            }}
          >
            <FileText className="trace-link-icon" aria-hidden="true" />
            {children}
          </a>
        );
      }
      const isWebLink = !!href && /^https?:\/\//i.test(href);
      const linkKind = classifyLinkKind(href);
      const LinkIcon = linkKind === 'database' ? Database : linkKind === 'paper' ? BookOpen : linkKind === 'code' ? Code2 : null;
      return (
        <>
          <a
            {...props}
            href={href}
            target="_blank"
            rel="noreferrer"
            data-link-kind={isWebLink ? linkKind : undefined}
            className={isWebLink ? `trace-link trace-link-${linkKind}` : undefined}
          >
            {isWebLink && LinkIcon && <LinkIcon className="trace-link-icon" aria-hidden="true" />}
            {children}
          </a>
          {isWebLink && onOpenWebPanel && (
            <button
              type="button"
              className="inline-flex items-center align-middle ml-0.5 p-0.5 rounded text-accent/70 hover:text-accent hover:bg-accent/10"
              title={t('在侧边打开')}
              aria-label={t('在侧边打开')}
              onClick={(event) => {
                event.preventDefault();
                onOpenWebPanel({ url: href, title: typeof children === 'string' ? children : undefined });
              }}
            >
              <PanelRightOpen className="w-3 h-3" />
            </button>
          )}
        </>
      );
    },
    img: ({ src, alt }: React.ImgHTMLAttributes<HTMLImageElement>) => (
      <ChatImage
        key={typeof src === 'string' ? src : ''}
        src={typeof src === 'string' ? src : ''}
        alt={typeof alt === 'string' ? alt : ''}
        sessionId={sessionId}
        workspace={workspace}
        onOpenWebPanel={onOpenWebPanel}
        onExpandImage={(resolved, title) => setLightbox({ src: resolved, title })}
      />
    ),
  }), [onOpenWebPanel, onOpenFileLink, sessionId, workspace, english, t]);

  return (
    <div className="trace-markdown text-sm leading-6 break-words">
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        urlTransform={chatUrlTransform}
        components={markdownComponents}
      >
        {normalizedContent}
      </ReactMarkdown>
      {lightbox && (
        <ImageLightbox
          src={lightbox.src}
          title={lightbox.title}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
});

export default MarkdownMessage;
