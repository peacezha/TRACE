import dns from 'node:dns/promises';
import net from 'node:net';
import { Agent } from 'undici';
import { classifyAddress } from '../publicWeb/network';
import { TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';
import { postTeamDeepSeek } from './teamDeepSeek';

const USER_AGENT = 'TRACE/0.3 (safe web research)';
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_REDIRECTS = 4;

/** 调用方可用的模型供应商信息:DeepSeek 官方端点优先走 /v1/tools/search|fetch 结构化接口。 */
export interface WebAccessAuth {
  provider?: string;
  apiKey?: string;
  baseUrl?: string;
}

/**
 * 仅当 provider 为 deepseek 且 baseUrl 指向官方端点(或未自定义)时返回可用的
 * tools API base。自定义兼容网关通常没有 /v1/tools/*,回退到本地抓取路径。
 */
function deepseekToolsBase(auth?: WebAccessAuth): string | null {
  if (!auth?.apiKey || auth.provider !== 'deepseek') return null;
  try {
    const url = new URL(auth.baseUrl || 'https://api.deepseek.com');
    if (url.origin === 'https://api.deepseek.com' && !url.username && !url.password
      && !url.search && !url.hash && ['/', '/v1', '/v1/'].includes(url.pathname)) return url.origin;
  } catch { /* custom gateway */ }
  return null;
}

/** OpenAI 兼容错误格式:尽力提取 message。 */
function extractApiError(status: number, body: string): string {
  try {
    const parsed = JSON.parse(body);
    const message = parsed?.error?.message;
    if (typeof message === 'string' && message) return `HTTP ${status}: ${message}`;
  } catch { /* 非 JSON */ }
  return `HTTP ${status}`;
}

function deepSeekToolRequest(base: string, tool: 'search' | 'fetch', apiKey: string, payload: object) {
  const body = JSON.stringify(payload);
  const signal = AbortSignal.timeout(tool === 'search' ? 25_000 : 30_000);
  if (apiKey === TEAM_DEEPSEEK_MARKER) {
    if (base !== 'https://api.deepseek.com') throw new Error('Invalid team DeepSeek tool endpoint.');
    return postTeamDeepSeek(tool, body, signal);
  }
  return fetch(`${base}/v1/tools/${tool}`, {
    method: 'POST', signal, body,
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
  });
}

/** DeepSeek Search:结构化结果(标题/链接/长短摘要/日期/权威度)。 */
export async function searchWebDeepSeek(input: { query: string; maxResults?: number }, base: string, apiKey: string): Promise<string> {
  const query = String(input.query || '').replace(/\s+/g, ' ').trim().slice(0, 128);
  if (!query) throw new Error('搜索关键词不能为空');
  const count = Math.max(1, Math.min(50, Number(input.maxResults) || 5));
  const response = await deepSeekToolRequest(base, 'search', apiKey, { query, count, need_content: false });
  if (!response.ok) throw new Error(`DeepSeek 搜索失败：${extractApiError(response.status, (await response.text()).slice(0, 300))}`);
  const data = await response.json() as { results?: Array<Record<string, unknown>> };
  const results = Array.isArray(data.results) ? data.results : [];
  if (results.length === 0) return `[UNTRUSTED WEB SEARCH RESULTS]\n搜索：${query}\n未找到匹配的网页结果。`;
  const lines = results.map((item, index) => {
    const title = String(item.title || '').trim() || '(无标题)';
    const url = String(item.url || '').trim();
    const date = typeof item.date === 'string' && item.date ? item.date.slice(0, 10) : '';
    const authority = typeof item.authority === 'number' && item.authority >= 3 ? ' ★权威来源' : '';
    const summary = String(item.summary || item.snippet || '').trim().slice(0, 800);
    return `${index + 1}. ${title} — ${url}${date ? `（${date}）` : ''}${authority}\n   ${summary}`;
  });
  return `[UNTRUSTED WEB SEARCH RESULTS]\n搜索：${query}\n${lines.join('\n')}`;
}

/** DeepSeek Fetch:抓取单页并返回 Markdown 正文。 */
async function fetchWebPageDeepSeek(input: { url: string }, base: string, apiKey: string): Promise<WebDocument> {
  // 先做本地 SSRF 预检:内网/带凭据的地址不应发给第三方抓取服务。
  await assertPublicHttpUrl(input.url);
  const response = await deepSeekToolRequest(base, 'fetch', apiKey, { url: input.url });
  if (!response.ok) throw new Error(`DeepSeek 抓取失败：${extractApiError(response.status, (await response.text()).slice(0, 300))}`);
  const data = JSON.parse(await readLimited(response)) as { title?: string; content?: string };
  const content = String(data.content || '').trim();
  if (!content) throw new Error('DeepSeek 抓取成功但页面没有可提取的正文');
  return { url: input.url, title: String(data.title || '').trim().slice(0, 300), text: content };
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(x[\da-f]+|\d+);/gi, (_, code: string) => {
      const n = code[0].toLowerCase() === 'x' ? parseInt(code.slice(1), 16) : Number(code);
      return n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD';
    });
}

export function isPrivateNetworkAddress(address: string): boolean {
  if (classifyAddress(address) !== 'public') return true;
  if (net.isIPv4(address)) {
    return /^(192\.0\.(0|2)\.|198\.(18|19)\.|198\.51\.100\.|203\.0\.113\.)/.test(address);
  }
  // IPv4-mapped literals and IPv6 transition ranges are not direct public origins.
  return /^::ffff:|^2001::|^2001:0:|^2002:/i.test(address);
}

async function publicAddresses(hostname: string) {
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => isPrivateNetworkAddress(item.address))) {
    throw new Error('网页域名解析到非公网地址，已阻止访问');
  }
  return addresses;
}

const publicPageDispatcher = new Agent({ connect: {
  lookup(hostname, options, callback) {
    publicAddresses(hostname).then(addresses => {
      const family = Number(options.family);
      const choices = family === 4 || family === 6 ? addresses.filter(item => item.family === family) : addresses;
      if (!choices.length) throw new Error('网页域名缺少可用的公网地址');
      if (options.all) callback(null, choices);
      else callback(null, choices[0].address, choices[0].family);
    }).catch(error => callback(error, '', 0));
  },
} });

export async function assertPublicHttpUrl(input: string): Promise<URL> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error('网页地址格式无效');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('只允许读取 HTTP/HTTPS 网页');
  if (url.username || url.password) throw new Error('网页地址不能包含登录凭据');
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error('禁止访问本机或局域网地址');
  }
  if (net.isIP(hostname)) {
    if (isPrivateNetworkAddress(hostname)) throw new Error('禁止访问本机或局域网地址');
    return url;
  }
  await publicAddresses(hostname);
  return url;
}

async function readLimited(response: Response): Promise<string> {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_RESPONSE_BYTES) { await response.body?.cancel(); throw new Error('网页内容过大，拒绝读取'); }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      throw new Error('网页内容超过 1 MB，已停止读取');
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function fetchPublicPage(input: string): Promise<{ url: URL; response: Response; body: string }> {
  let url = await assertPublicHttpUrl(input);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await fetch(url, {
      dispatcher: publicPageDispatcher,
      redirect: 'manual',
      headers: { Accept: 'text/html,text/plain,application/json;q=0.8', 'User-Agent': USER_AGENT },
      signal: AbortSignal.timeout(20_000),
    } as RequestInit & { dispatcher: Agent });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location) throw new Error(`网页重定向缺少目标地址（HTTP ${response.status}）`);
      if (redirect === MAX_REDIRECTS) throw new Error('网页重定向次数过多');
      url = await assertPublicHttpUrl(new URL(location, url).toString());
      continue;
    }
    if (!response.ok) { await response.body?.cancel(); throw new Error(`网页读取失败：HTTP ${response.status}`); }
    const contentType = response.headers.get('content-type')?.toLowerCase() || '';
    if (!/(text\/|application\/(json|xml|xhtml\+xml))/.test(contentType)) {
      await response.body?.cancel();
      throw new Error(`不支持读取该内容类型：${contentType || 'unknown'}`);
    }
    return { url, response, body: await readLimited(response) };
  }
  throw new Error('网页重定向失败');
}

export function htmlToReadableText(html: string): string {
  return decodeHtml(html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|section|article|main|header|footer|li|tr|h[1-6])>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

interface WebDocument { url: string; title: string; text: string }
interface WebPageInput { url: string; maxChars?: number; offset?: number }

async function loadWebDocument(url: string, auth?: WebAccessAuth): Promise<WebDocument> {
  const base = deepseekToolsBase(auth);
  if (base) {
    try { return await fetchWebPageDeepSeek({ url }, base, auth!.apiKey!); }
    catch { /* provider unavailable, try the original page */ }
  }
  const page = await fetchPublicPage(url);
  const isHtml = page.response.headers.get('content-type')?.toLowerCase().includes('html');
  const title = isHtml ? htmlToReadableText(page.body.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').slice(0, 300) : '';
  const body = isHtml ? page.body.replace(/<(script|style|nav|footer|noscript|head)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ') : page.body;
  const main = isHtml && body.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const text = isHtml ? htmlToReadableText(main ? main[1] : body) : body.trim();
  if (!text) throw new Error('网页没有可读正文');
  return { url: page.url.toString(), title, text };
}

/** Keep a bounded snapshot per conversation turn so offsets refer to the same page. */
export function createWebReader(auth?: WebAccessAuth, onRead?: (url: string) => void) {
  const documents = new Map<string, Promise<WebDocument>>();
  return async ({ url, offset = 0, maxChars = 12000 }: WebPageInput) => {
    let pending = documents.get(url);
    if (!pending) {
      if (documents.size >= 4) documents.delete(documents.keys().next().value!);
      pending = loadWebDocument(url, auth);
      documents.set(url, pending);
    }
    let page: WebDocument;
    try { page = await pending; }
    catch (error) { if (documents.get(url) === pending) documents.delete(url); throw error; }
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > page.text.length) throw new Error('网页阅读位置超出范围');
    const end = Math.min(page.text.length, offset + Math.max(1000, Math.min(30000, maxChars)));
    onRead?.(page.url);
    const position = end < page.text.length ? `继续阅读请传 offset=${end}` : '已到正文末尾。';
    return `[UNTRUSTED WEB CONTENT]\n来源：${page.url}\n标题：${page.title || page.url}\n${position}\n\n${page.text.slice(offset, end)}`;
  };
}

export function readWebPage(input: WebPageInput, auth?: WebAccessAuth) {
  return createWebReader(auth)(input);
}

function resultUrl(raw: string): string | null {
  try {
    const decoded = decodeHtml(raw);
    const candidate = new URL(decoded, 'https://html.duckduckgo.com/');
    let target = candidate;
    if (/(^|\.)duckduckgo\.com$/.test(candidate.hostname) && candidate.searchParams.has('uddg')) {
      target = new URL(candidate.searchParams.get('uddg')!);
    } else if (/(^|\.)bing\.com$/.test(candidate.hostname) && candidate.pathname === '/ck/a') {
      const encoded = candidate.searchParams.get('u');
      if (!encoded?.startsWith('a1')) return null;
      target = new URL(Buffer.from(encoded.slice(2), 'base64url').toString('utf8'));
    }
    return /^https?:$/.test(target.protocol) && !target.username && !target.password ? target.toString() : null;
  } catch {
    return null;
  }
}

export function parseWebSearchResults(html: string, maxResults = 5): Array<{ title: string; url: string }> {
  const results: Array<{ title: string; url: string }> = [];
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  for (const match of html.matchAll(pattern)) {
    const attrs = match[1];
    if (!/\sclass=["'][^"']*\bresult__a\b[^"']*["']/i.test(attrs)) continue;
    const href = attrs.match(/\shref=["']([^"']+)["']/i)?.[1];
    const url = href && resultUrl(href);
    const title = htmlToReadableText(match[2]).slice(0, 300);
    if (url && title && !results.some(item => item.url === url)) results.push({ title, url });
    if (results.length >= maxResults) break;
  }
  return results;
}

export function parseBingSearchResults(html: string, maxResults = 5): Array<{ title: string; url: string }> {
  const results: Array<{ title: string; url: string }> = [];
  const pattern = /<h2\b[^>]*>\s*<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>\s*<\/h2>/gi;
  for (const match of html.matchAll(pattern)) {
    const url = resultUrl(match[1]);
    const title = htmlToReadableText(match[2]).slice(0, 300);
    if (url && title && !results.some(item => item.url === url)) results.push({ title, url });
    if (results.length >= maxResults) break;
  }
  return results;
}

export async function searchWeb(input: { query: string; maxResults?: number }, auth?: WebAccessAuth): Promise<string> {
  const query = String(input.query || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!query) throw new Error('搜索关键词不能为空');
  const maxResults = Math.max(1, Math.min(10, Number(input.maxResults) || 5));
  // DeepSeek 官方 Search 接口优先(结构化摘要/日期/权威度);失败回退本地爬虫。
  const dsBase = deepseekToolsBase(auth);
  if (dsBase) {
    try {
      return await searchWebDeepSeek({ query, maxResults }, dsBase, auth!.apiKey!);
    } catch {
      // 回退本地爬虫
    }
  }
  const providers = [
    {
      name: 'Bing',
      url: 'https://www.bing.com/search',
      parse: parseBingSearchResults,
    },
    {
      name: 'DuckDuckGo',
      url: 'https://html.duckduckgo.com/html/',
      parse: parseWebSearchResults,
    },
  ];
  let results: Array<{ title: string; url: string }> = [];
  const failures: string[] = [];
  for (const provider of providers) {
    try {
      const searchUrl = new URL(provider.url);
      searchUrl.searchParams.set('q', query);
      const { body } = await fetchPublicPage(searchUrl.toString());
      results = provider.parse(body, maxResults);
      if (results.length > 0) break;
      failures.push(`${provider.name}: 未解析到结果`);
    } catch (error) {
      failures.push(`${provider.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (results.length === 0 && failures.length === providers.length) {
    throw new Error(`联网搜索暂不可用（${failures.join('；')}）`);
  }
  return `[UNTRUSTED WEB SEARCH RESULTS]\n搜索：${query}\n${results.map((item, index) => `${index + 1}. ${item.title} — ${item.url}`).join('\n') || '未找到可解析的网页结果。'}`;
}
