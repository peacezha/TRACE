// 受白名单保护的公共生信科学图像代理（仅本机 loopback 调用）：
// 统一拉取来自 RCSB PDB、AlphaFold、STRING-db、KEGG、Reactome、PubChem、ChEMBL、QuickGO、
// Ensembl、NCBI、Human Protein Atlas、askWheat 等权威站点的 PNG/JPEG/SVG 科学图像，
// 避免前端因 CORS / Referer / CSP 拦截而无法显示外部生成的通路图、互作网络与 3D 结构渲染图。

const ALLOWED_IMAGE_HOSTS = new Set([
  'cdn.rcsb.org',
  'www.rcsb.org',
  'pubchem.ncbi.nlm.nih.gov',
  'www.ebi.ac.uk',
  'alphafold.ebi.ac.uk',
  'rest.ensembl.org',
  'www.ensembl.org',
  'rest.kegg.jp',
  'www.kegg.jp',
  'reactome.org',
  'www.reactome.org',
  'plantreactome.gramene.org',
  'string-db.org',
  'version-12-0.string-db.org',
  'europepmc.org',
  'www.ncbi.nlm.nih.gov',
  'cdn.ncbi.nlm.nih.gov',
  'www.proteinatlas.org',
  'images.proteinatlas.org',
  'askwheat.plantdatabases.org',
  'wheat.pw.usda.gov',
  'ensembl.gramene.org',
]);

const ALLOWED_IMAGE_MIMES = [
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/svg+xml',
  'image/webp',
  'image/gif',
];

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
const FETCH_TIMEOUT_MS = 14_000;
const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX_ENTRIES = 80;

interface CachedImage {
  contentType: string;
  buffer: Buffer;
  expiresAt: number;
}

const imageCache = new Map<string, CachedImage>();

export function isAllowedBioImageUrl(rawUrl: string): { ok: true; parsed: URL } | { ok: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: '无效的图像 URL' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: '仅允许代理 HTTPS 科学图像地址' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: '不允许携带鉴权凭据的 URL' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_IMAGE_HOSTS.has(host)) {
    return { ok: false, reason: `域名 ${host} 不在受信任的公共生信图像白名单内` };
  }
  return { ok: true, parsed };
}

/** 清理外部 SVG 中潜在的脚本与事件处理器，防止 SVG 注入 */
export function sanitizeSvgBuffer(input: Buffer): Buffer {
  let svg = input.toString('utf8');
  svg = svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, 'blocked:');
  return Buffer.from(svg, 'utf8');
}

export function clearBioImageCache(): void {
  imageCache.clear();
}

function getCached(url: string): CachedImage | undefined {
  const hit = imageCache.get(url);
  if (!hit) return undefined;
  if (hit.expiresAt < Date.now()) {
    imageCache.delete(url);
    return undefined;
  }
  // LRU refresh
  imageCache.delete(url);
  imageCache.set(url, hit);
  return hit;
}

function setCached(url: string, contentType: string, buffer: Buffer): void {
  if (buffer.length > 3 * 1024 * 1024) return; // 超大图不进内存 LRU，节省常驻内存
  imageCache.set(url, { contentType, buffer, expiresAt: Date.now() + CACHE_TTL_MS });
  while (imageCache.size > CACHE_MAX_ENTRIES) {
    const oldestKey = imageCache.keys().next().value;
    if (!oldestKey) break;
    imageCache.delete(oldestKey);
  }
}

export async function fetchProxiedBioImage(
  rawUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ ok: true; contentType: string; buffer: Buffer } | { ok: false; status: number; message: string }> {
  const check = isAllowedBioImageUrl(rawUrl);
  if (check.ok === false) {
    return { ok: false, status: 400, message: check.reason };
  }
  const canonicalUrl = check.parsed.href;
  const cached = getCached(canonicalUrl);
  if (cached) {
    return { ok: true, contentType: cached.contentType, buffer: cached.buffer };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timer.unref?.();

  try {
    const upstream = await fetchImpl(canonicalUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'TRACE-Lab-BioWorkbench/1.9 (Scientific Image Viewer)',
        Accept: 'image/png,image/svg+xml,image/jpeg,image/webp,image/*;q=0.8,*/*;q=0.1',
      },
    });

    // 重定向后的最终目标也必须仍在白名单域名内，防 SSRF 绕过
    if (upstream.url) {
      const finalCheck = isAllowedBioImageUrl(upstream.url);
      if (finalCheck.ok === false) {
        return { ok: false, status: 403, message: `重定向目标不受信任：${finalCheck.reason}` };
      }
    }

    if (!upstream.ok) {
      return { ok: false, status: upstream.status === 404 ? 404 : 502, message: `上游图像返回 HTTP ${upstream.status}` };
    }

    const rawMime = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    const isSvgPath = /\.svg(?:\?|$)/i.test(canonicalUrl);
    const isPngPath = /\.png(?:\?|$)|\/image(?:$|\?)|\/chart(?:$|\?)|\/PNG(?:$|\?)/i.test(canonicalUrl);
    const isJpegPath = /\.jpe?g(?:\?|$)/i.test(canonicalUrl);
    const contentType = ALLOWED_IMAGE_MIMES.includes(rawMime)
      ? rawMime
      : isSvgPath && rawMime.includes('xml')
        ? 'image/svg+xml'
        : isPngPath && (!rawMime || rawMime === 'application/octet-stream')
          ? 'image/png'
          : isJpegPath && (!rawMime || rawMime === 'application/octet-stream')
            ? 'image/jpeg'
            : '';

    if (!contentType) {
      return { ok: false, status: 415, message: `上游响应并非图像格式 (${rawMime || 'unknown'})` };
    }

    const declaredLen = Number(upstream.headers.get('content-length') || '0');
    if (Number.isFinite(declaredLen) && declaredLen > MAX_IMAGE_BYTES) {
      return { ok: false, status: 413, message: '图像超过 10MB 大小上限' };
    }

    const arrayBuf = await upstream.arrayBuffer();
    if (arrayBuf.byteLength === 0) {
      return { ok: false, status: 404, message: '上游返回空图像' };
    }
    if (arrayBuf.byteLength > MAX_IMAGE_BYTES) {
      return { ok: false, status: 413, message: '图像超过 10MB 大小上限' };
    }

    let buffer: Buffer = Buffer.from(arrayBuf);
    if (contentType === 'image/svg+xml') {
      buffer = sanitizeSvgBuffer(buffer);
    }

    setCached(canonicalUrl, contentType, buffer);
    return { ok: true, contentType, buffer };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: isAbort ? 504 : 502,
      message: isAbort ? '拉取外部科学图像超时' : (err instanceof Error ? err.message : '拉取外部科学图像失败'),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function buildBioImageProxyUrl(directUrl: string): string {
  return `/api/webapis/image-proxy?url=${encodeURIComponent(directUrl)}`;
}
