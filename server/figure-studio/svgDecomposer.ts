import crypto from 'node:crypto';
import type {
  CanvasItem,
  CanvasSvgItem,
  CanvasTextItem,
  FigureScriptMeta,
} from '../../shared/figureStudio';

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface XmlTagSpan {
  tag: string;
  attrs: string;
  start: number;
  end: number;
  innerStart: number;
  innerEnd: number;
  raw: string;
  inner: string;
}

function makeEmptyBox(): Box {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

function expandBox(box: Box, x: number, y: number): void {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  if (x < box.minX) box.minX = x;
  if (x > box.maxX) box.maxX = x;
  if (y < box.minY) box.minY = y;
  if (y > box.maxY) box.maxY = y;
}

function mergeBox(target: Box, src: Box): void {
  if (!Number.isFinite(src.minX) || !Number.isFinite(src.minY)) return;
  expandBox(target, src.minX, src.minY);
  expandBox(target, src.maxX, src.maxY);
}

function isBoxValid(box: Box): boolean {
  return (
    Number.isFinite(box.minX) &&
    Number.isFinite(box.minY) &&
    Number.isFinite(box.maxX) &&
    Number.isFinite(box.maxY) &&
    (box.maxX >= box.minX && box.maxY >= box.minY) &&
    (box.maxX - box.minX > 0.01 || box.maxY - box.minY > 0.01)
  );
}

function getAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2]) : undefined;
}

function decodeXmlEntities(s: string): string {
  return String(s || '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function parseStyleProps(styleText: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!styleText) return out;
  for (const part of styleText.split(';')) {
    const idx = part.indexOf(':');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = part.slice(idx + 1).trim();
    if (k && v) out[k] = v;
  }
  return out;
}

function normalizeColor(c: string | undefined): string {
  if (!c) return '';
  const s = c.trim().toLowerCase();
  if (s === 'white' || s === '#fff' || s === '#ffffff' || s === 'rgb(255,255,255)' || s === 'rgb(255, 255, 255)') {
    return '#ffffff';
  }
  if (s === 'none' || s === 'transparent') return 'none';
  return s;
}

function isWhiteFill(attrs: string): boolean {
  const style = parseStyleProps(getAttr(attrs, 'style'));
  const fill = normalizeColor(style.fill || getAttr(attrs, 'fill'));
  return fill === '#ffffff';
}

function hasVisibleStroke(attrs: string): boolean {
  const style = parseStyleProps(getAttr(attrs, 'style'));
  const stroke = normalizeColor(style.stroke || getAttr(attrs, 'stroke'));
  return Boolean(stroke && stroke !== 'none' && stroke !== '#ffffff');
}

function isFaintGridStroke(attrs: string): boolean {
  const style = parseStyleProps(getAttr(attrs, 'style'));
  const stroke = normalizeColor(style.stroke || getAttr(attrs, 'stroke'));
  return ['#ebebeb', '#e5e5e5', '#f0f0f0', '#e2e8f0', '#f1f5f9', '#d9d9d9', '#eeeeee', '#cccccc'].includes(stroke);
}

function getEffectiveFill(attrs: string): string {
  const style = parseStyleProps(getAttr(attrs, 'style'));
  return normalizeColor(style.fill || getAttr(attrs, 'fill')) || 'default';
}

function getEffectiveStroke(attrs: string): string {
  const style = parseStyleProps(getAttr(attrs, 'style'));
  return normalizeColor(style.stroke || getAttr(attrs, 'stroke')) || 'default';
}

interface Transform2D {
  sx: number;
  sy: number;
  tx: number;
  ty: number;
}

const IDENTITY_TRANSFORM: Transform2D = { sx: 1, sy: 1, tx: 0, ty: 0 };

function parseTransform2D(transform: string | undefined): Transform2D {
  if (!transform) return IDENTITY_TRANSFORM;
  let sx = 1;
  let sy = 1;
  let tx = 0;
  let ty = 0;
  const re = /(translate|scale|matrix)\(\s*([^)]+)\)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(transform)) !== null) {
    const op = m[1].toLowerCase();
    const nums = m[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)?.map(Number) || [];
    if (op === 'translate' && nums.length >= 1) {
      const dx = nums[0] || 0;
      const dy = nums[1] ?? 0;
      tx += sx * dx;
      ty += sy * dy;
    } else if (op === 'scale' && nums.length >= 1) {
      const fx = nums[0];
      const fy = nums[1] ?? fx;
      if (Number.isFinite(fx) && Number.isFinite(fy)) {
        sx *= fx;
        sy *= fy;
      }
    } else if (op === 'matrix' && nums.length >= 6) {
      const [a, b, c, d, e, f] = nums;
      tx += sx * e;
      ty += sy * f;
      if (Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4) {
        sx *= a;
        sy *= d;
      }
    }
  }
  return { sx, sy, tx, ty };
}

function composeTransform(parent: Transform2D, child: Transform2D): Transform2D {
  if (child === IDENTITY_TRANSFORM) return parent;
  if (parent === IDENTITY_TRANSFORM) return child;
  return {
    sx: parent.sx * child.sx,
    sy: parent.sy * child.sy,
    tx: parent.tx + parent.sx * child.tx,
    ty: parent.ty + parent.sy * child.ty,
  };
}

function isIdentityTransform(tr: Transform2D): boolean {
  return (
    Math.abs(tr.sx - 1) < 1e-5 &&
    Math.abs(tr.sy - 1) < 1e-5 &&
    Math.abs(tr.tx) < 1e-5 &&
    Math.abs(tr.ty) < 1e-5
  );
}

function wrapWithTransform(xml: string, tr: Transform2D): string {
  if (isIdentityTransform(tr)) return xml;
  if (Math.abs(tr.sx - 1) < 1e-5 && Math.abs(tr.sy - 1) < 1e-5) {
    return `<g transform="translate(${tr.tx.toFixed(4)} ${tr.ty.toFixed(4)})">${xml}</g>`;
  }
  return `<g transform="matrix(${tr.sx.toFixed(6)} 0 0 ${tr.sy.toFixed(6)} ${tr.tx.toFixed(4)} ${tr.ty.toFixed(4)})">${xml}</g>`;
}

function applyTransformToBox(box: Box, tr: Transform2D, x: number, y: number): void {
  expandBox(box, tr.tx + tr.sx * x, tr.ty + tr.sy * y);
}

function parseTranslate(transform: string | undefined): { tx: number; ty: number } {
  const tr = parseTransform2D(transform);
  return { tx: tr.tx, ty: tr.ty };
}

function findTagClose(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '>') {
      return i;
    }
  }
  return -1;
}

/** 扫描指定文本片段中所有顶级直接子元素（按平衡标签栈准确匹配嵌套 <g>）。 */
function scanTopLevelElements(xml: string, offsetBase = 0): XmlTagSpan[] {
  const spans: XmlTagSpan[] = [];
  const len = xml.length;
  let i = 0;

  while (i < len) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    if (xml.startsWith('<!--', lt)) {
      const end = xml.indexOf('-->', lt + 4);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<?', lt)) {
      const end = xml.indexOf('?>', lt + 2);
      i = end < 0 ? len : end + 2;
      continue;
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const end = xml.indexOf(']]>', lt + 9);
      i = end < 0 ? len : end + 3;
      continue;
    }
    if (xml.startsWith('<!', lt)) {
      const end = xml.indexOf('>', lt + 2);
      i = end < 0 ? len : end + 1;
      continue;
    }
    if (xml[lt + 1] === '/') {
      const gt = xml.indexOf('>', lt + 2);
      i = gt < 0 ? len : gt + 1;
      continue;
    }

    const gt = findTagClose(xml, lt);
    if (gt < 0) break;
    const header = xml.slice(lt + 1, gt);
    const selfClosing = header.endsWith('/');
    const cleanHeader = selfClosing ? header.slice(0, -1).trim() : header.trim();
    const spaceIdx = cleanHeader.search(/[\s/]/);
    const tag = spaceIdx < 0 ? cleanHeader : cleanHeader.slice(0, spaceIdx);
    const attrs = spaceIdx < 0 ? '' : cleanHeader.slice(spaceIdx + 1).trim();

    if (selfClosing) {
      spans.push({
        tag,
        attrs,
        start: offsetBase + lt,
        end: offsetBase + gt + 1,
        innerStart: offsetBase + gt + 1,
        innerEnd: offsetBase + gt + 1,
        raw: xml.slice(lt, gt + 1),
        inner: '',
      });
      i = gt + 1;
      continue;
    }

    let depth = 1;
    let cur = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (cur < len && depth > 0) {
      const nextLt = xml.indexOf('<', cur);
      if (nextLt < 0) break;
      if (xml.startsWith('<!--', nextLt)) {
        const cEnd = xml.indexOf('-->', nextLt + 4);
        cur = cEnd < 0 ? len : cEnd + 3;
        continue;
      }
      if (xml.startsWith('<![CDATA[', nextLt)) {
        const cEnd = xml.indexOf(']]>', nextLt + 9);
        cur = cEnd < 0 ? len : cEnd + 3;
        continue;
      }
      const nextGt = findTagClose(xml, nextLt);
      if (nextGt < 0) break;
      const h = xml.slice(nextLt + 1, nextGt).trim();
      if (h.startsWith('/')) {
        const closeTag = h.slice(1).trim();
        if (closeTag === tag) {
          depth -= 1;
          if (depth === 0) {
            closeStart = nextLt;
            closeEnd = nextGt + 1;
          }
        }
      } else if (!h.endsWith('/')) {
        const sp = h.search(/[\s/]/);
        const openTag = sp < 0 ? h : h.slice(0, sp);
        if (openTag === tag) depth += 1;
      }
      cur = nextGt + 1;
    }

    if (closeEnd < 0) {
      i = gt + 1;
      continue;
    }
    spans.push({
      tag,
      attrs,
      start: offsetBase + lt,
      end: offsetBase + closeEnd,
      innerStart: offsetBase + gt + 1,
      innerEnd: offsetBase + closeStart,
      raw: xml.slice(lt, closeEnd),
      inner: xml.slice(gt + 1, closeStart),
    });
    i = closeEnd;
  }

  return spans;
}

function parseSvgViewBox(svgMarkup: string): { vx: number; vy: number; vw: number; vh: number } {
  const vb = svgMarkup.match(/viewBox\s*=\s*["']\s*([\d.-]+)\s+([\d.-]+)\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vb) {
    const vx = Number(vb[1]);
    const vy = Number(vb[2]);
    const vw = Number(vb[3]);
    const vh = Number(vb[4]);
    if (vw > 0.5 && vh > 0.5) return { vx, vy, vw, vh };
  }
  const wm = svgMarkup.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const hm = svgMarkup.match(/\bheight\s*=\s*["']([\d.]+)/i);
  const vw = wm ? Number(wm[1]) || 600 : 600;
  const vh = hm ? Number(hm[1]) || 420 : 420;
  return { vx: 0, vy: 0, vw, vh };
}

/** 为每个拆分后的独立 SVG 图层加唯一前缀，防止多个内联 SVG 在同一 DOM 中 clipPath/symbol ID 互相冲突。 */
export function prefixSvgIds(svg: string, prefix: string): string {
  const ids = new Set<string>();
  const idRe = /\bid\s*=\s*(?:"([^"]+)"|'([^']+)')/g;
  let m: RegExpExecArray | null;
  while ((m = idRe.exec(svg)) !== null) {
    const id = m[1] ?? m[2];
    if (id) ids.add(id);
  }
  if (ids.size === 0) return svg;
  let out = svg;
  for (const id of ids) {
    const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nextId = `${prefix}_${id}`;
    out = out
      .replace(new RegExp(`(\\bid\\s*=\\s*)(["'])${escaped}\\2`, 'g'), `$1$2${nextId}$2`)
      .replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${nextId})`)
      .replace(new RegExp(`((?:xlink:)?href\\s*=\\s*)(["'])#${escaped}\\2`, 'g'), `$1$2#${nextId}$2`);
  }
  return out;
}

/** 收集整个 SVG 中所有 <defs> 内容（包含路径符号、clipPath、渐变、样式）。 */
function collectAllDefsAndStyles(svgMarkup: string): string {
  const parts: string[] = [];
  const defsRe = /<defs\b[^>]*>([\s\S]*?)<\/defs>/gi;
  let m: RegExpExecArray | null;
  while ((m = defsRe.exec(svgMarkup)) !== null) {
    if (m[1].trim()) parts.push(m[1]);
  }
  const strippedDefs = svgMarkup.replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, '');
  const styleRe = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
  while ((m = styleRe.exec(strippedDefs)) !== null) {
    parts.push(m[0]);
  }
  return parts.length > 0 ? `<defs>${parts.join('\n')}</defs>` : '';
}

/** 预先解析 <defs> 中所有带 id 的路径/符号的局部包围盒，用于精准估算 <use xlink:href="#m..."> 的真实尺寸。 */
function buildDefSymbolBoxMap(defsXml: string): Map<string, Box> {
  const map = new Map<string, Box>();
  if (!defsXml) return map;
  const pathRe = /<path\b([^>]*)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = pathRe.exec(defsXml)) !== null) {
    const id = getAttr(m[1], 'id');
    const d = getAttr(m[1], 'd');
    if (!id || !d) continue;
    const b = computePathBBox(d);
    if (isBoxValid(b)) map.set(id, b);
  }
  const circleRe = /<circle\b([^>]*)\/?>/gi;
  while ((m = circleRe.exec(defsXml)) !== null) {
    const id = getAttr(m[1], 'id');
    if (!id) continue;
    const cx = Number(getAttr(m[1], 'cx') ?? 0);
    const cy = Number(getAttr(m[1], 'cy') ?? 0);
    const r = Number(getAttr(m[1], 'r') ?? 3);
    map.set(id, { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r });
  }
  return map;
}

/** 解析 <clipPath id="..."> 中的裁剪矩形，用于 R svglite 面板区域定位。 */
function parseClipPathBoxes(svgMarkup: string): Map<string, Box> {
  const out = new Map<string, Box>();
  const cpRe = /<clipPath\b([^>]*)>([\s\S]*?)<\/clipPath>/gi;
  let m: RegExpExecArray | null;
  while ((m = cpRe.exec(svgMarkup)) !== null) {
    const id = getAttr(m[1], 'id');
    if (!id) continue;
    const b = estimateFragmentBBox(m[2]);
    if (isBoxValid(b)) out.set(id, b);
  }
  return out;
}

function computePathBBox(d: string): Box {
  const box = makeEmptyBox();
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return box;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let idx = 0;
  const nextNum = () => Number(tokens[idx++]);
  while (idx < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[idx])) {
      cmd = tokens[idx++];
      if (cmd === 'Z' || cmd === 'z') {
        cx = sx;
        cy = sy;
        continue;
      }
    }
    if (!cmd) { idx++; continue; }
    if (cmd === 'M' || cmd === 'L' || cmd === 'T') {
      const x = nextNum();
      const y = nextNum();
      cx = x;
      cy = y;
      if (cmd === 'M') { sx = x; sy = y; cmd = 'L'; }
      expandBox(box, cx, cy);
    } else if (cmd === 'm' || cmd === 'l' || cmd === 't') {
      const x = cx + nextNum();
      const y = cy + nextNum();
      cx = x;
      cy = y;
      if (cmd === 'm') { sx = x; sy = y; cmd = 'l'; }
      expandBox(box, cx, cy);
    } else if (cmd === 'H') {
      cx = nextNum();
      expandBox(box, cx, cy);
    } else if (cmd === 'h') {
      cx += nextNum();
      expandBox(box, cx, cy);
    } else if (cmd === 'V') {
      cy = nextNum();
      expandBox(box, cx, cy);
    } else if (cmd === 'v') {
      cy += nextNum();
      expandBox(box, cx, cy);
    } else if (cmd === 'C') {
      const x1 = nextNum(); const y1 = nextNum();
      const x2 = nextNum(); const y2 = nextNum();
      const x = nextNum(); const y = nextNum();
      expandBox(box, x1, y1);
      expandBox(box, x2, y2);
      expandBox(box, x, y);
      cx = x; cy = y;
    } else if (cmd === 'c') {
      const x1 = cx + nextNum(); const y1 = cy + nextNum();
      const x2 = cx + nextNum(); const y2 = cy + nextNum();
      const x = cx + nextNum(); const y = cy + nextNum();
      expandBox(box, x1, y1);
      expandBox(box, x2, y2);
      expandBox(box, x, y);
      cx = x; cy = y;
    } else if (cmd === 'S' || cmd === 'Q') {
      const x1 = nextNum(); const y1 = nextNum();
      const x = nextNum(); const y = nextNum();
      expandBox(box, x1, y1);
      expandBox(box, x, y);
      cx = x; cy = y;
    } else if (cmd === 's' || cmd === 'q') {
      const x1 = cx + nextNum(); const y1 = cy + nextNum();
      const x = cx + nextNum(); const y = cy + nextNum();
      expandBox(box, x1, y1);
      expandBox(box, x, y);
      cx = x; cy = y;
    } else if (cmd === 'A' || cmd === 'a') {
      nextNum(); nextNum(); nextNum(); nextNum(); nextNum();
      const x = cmd === 'A' ? nextNum() : cx + nextNum();
      const y = cmd === 'A' ? nextNum() : cy + nextNum();
      expandBox(box, x, y);
      cx = x; cy = y;
    } else {
      idx++;
    }
  }
  return box;
}

/** 递归遍历 SVG 片段（完整累加各层 <g transform="translate/scale/matrix">）精准估算坐标包围盒。 */
function estimateFragmentBBox(
  fragment: string,
  clipBounds?: { vx: number; vy: number; vw: number; vh: number },
  symbolBoxes?: Map<string, Box>,
  parentTransform: Transform2D = IDENTITY_TRANSFORM,
): Box {
  const box = makeEmptyBox();

  const walk = (xml: string, tr: Transform2D) => {
    const nodes = scanTopLevelElements(xml);
    for (const node of nodes) {
      const tag = node.tag.toLowerCase();
      if (['defs', 'style', 'title', 'desc', 'metadata', 'clippath', 'lineargradient', 'radialgradient', 'mask', 'filter'].includes(tag)) {
        continue;
      }
      const ownTr = parseTransform2D(getAttr(node.attrs, 'transform'));
      const curTr = composeTransform(tr, ownTr);

      if (tag === 'g' || tag === 'svg' || tag === 'a') {
        walk(node.inner, curTr);
        continue;
      }

      if (tag === 'path') {
        const d = getAttr(node.attrs, 'd');
        if (!d) continue;
        const pb = computePathBBox(d);
        if (Number.isFinite(pb.minX)) {
          applyTransformToBox(box, curTr, pb.minX, pb.minY);
          applyTransformToBox(box, curTr, pb.maxX, pb.maxY);
        }
        continue;
      }

      if (tag === 'rect' || tag === 'image') {
        const x = Number(getAttr(node.attrs, 'x') ?? 0);
        const y = Number(getAttr(node.attrs, 'y') ?? 0);
        const w = Number(getAttr(node.attrs, 'width') ?? 0);
        const h = Number(getAttr(node.attrs, 'height') ?? 0);
        if (w > 0 && h > 0) {
          applyTransformToBox(box, curTr, x, y);
          applyTransformToBox(box, curTr, x + w, y + h);
        }
        continue;
      }

      if (tag === 'circle') {
        const cx = Number(getAttr(node.attrs, 'cx') ?? 0);
        const cy = Number(getAttr(node.attrs, 'cy') ?? 0);
        const r = Math.max(0.5, Number(getAttr(node.attrs, 'r') ?? 2));
        applyTransformToBox(box, curTr, cx - r, cy - r);
        applyTransformToBox(box, curTr, cx + r, cy + r);
        continue;
      }

      if (tag === 'ellipse') {
        const cx = Number(getAttr(node.attrs, 'cx') ?? 0);
        const cy = Number(getAttr(node.attrs, 'cy') ?? 0);
        const rx = Math.max(0.5, Number(getAttr(node.attrs, 'rx') ?? 2));
        const ry = Math.max(0.5, Number(getAttr(node.attrs, 'ry') ?? 2));
        applyTransformToBox(box, curTr, cx - rx, cy - ry);
        applyTransformToBox(box, curTr, cx + rx, cy + ry);
        continue;
      }

      if (tag === 'line') {
        applyTransformToBox(box, curTr, Number(getAttr(node.attrs, 'x1') ?? 0), Number(getAttr(node.attrs, 'y1') ?? 0));
        applyTransformToBox(box, curTr, Number(getAttr(node.attrs, 'x2') ?? 0), Number(getAttr(node.attrs, 'y2') ?? 0));
        continue;
      }

      if (tag === 'polygon' || tag === 'polyline') {
        const ptsStr = getAttr(node.attrs, 'points');
        if (!ptsStr) continue;
        const pts = ptsStr.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g);
        if (!pts) continue;
        for (let i = 0; i + 1 < pts.length; i += 2) {
          applyTransformToBox(box, curTr, Number(pts[i]), Number(pts[i + 1]));
        }
        continue;
      }

      if (tag === 'use') {
        const x = Number(getAttr(node.attrs, 'x') ?? 0);
        const y = Number(getAttr(node.attrs, 'y') ?? 0);
        const href = (getAttr(node.attrs, 'xlink:href') || getAttr(node.attrs, 'href') || '').replace(/^#/, '');
        const sym = href && symbolBoxes ? symbolBoxes.get(href) : undefined;
        if (sym) {
          applyTransformToBox(box, curTr, x + sym.minX, y + sym.minY);
          applyTransformToBox(box, curTr, x + sym.maxX, y + sym.maxY);
        } else if (Number.isFinite(x) && Number.isFinite(y)) {
          applyTransformToBox(box, curTr, x - 3.5, y - 3.5);
          applyTransformToBox(box, curTr, x + 3.5, y + 3.5);
        }
        continue;
      }

      if (tag === 'text') {
        const info = parseSvgTextElement(node.attrs, node.inner, tr);
        if (info) mergeBox(box, info.box);
      }
    }
  };

  walk(fragment, parentTransform);

  if (clipBounds && isBoxValid(box)) {
    box.minX = Math.max(clipBounds.vx - 8, box.minX);
    box.minY = Math.max(clipBounds.vy - 8, box.minY);
    box.maxX = Math.min(clipBounds.vx + clipBounds.vw + 8, box.maxX);
    box.maxY = Math.min(clipBounds.vy + clipBounds.vh + 8, box.maxY);
  }

  return box;
}

interface ParsedSvgText {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontWeight: 'normal' | 'bold';
  fontStyle: 'normal' | 'italic';
  color: string;
  align: 'left' | 'center' | 'right';
  rotation: number;
  box: Box;
  estWidth: number;
  estHeight: number;
}

function estimateTextWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    units += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch) ? 1.02 : 0.6;
  }
  return Math.max(fontSize * 0.9, units * fontSize);
}

function parseSvgTextElement(
  attrs: string,
  innerHtml: string,
  parentTransform: Transform2D = IDENTITY_TRANSFORM,
): ParsedSvgText | null {
  const text = decodeXmlEntities(
    innerHtml
      .replace(/<\/tspan>\s*<tspan[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ''),
  ).trim();
  if (!text) return null;

  const style = parseStyleProps(getAttr(attrs, 'style'));
  const fontSizeRaw = style['font-size'] || getAttr(attrs, 'font-size') || '10px';
  const parentScale = Math.max(0.1, (Math.abs(parentTransform.sx) + Math.abs(parentTransform.sy)) / 2);
  const fontSize = Math.max(6.5, (parseFloat(fontSizeRaw) || 10) * parentScale);
  const weightRaw = (style['font-weight'] || getAttr(attrs, 'font-weight') || '').toLowerCase();
  const fontWeight: 'normal' | 'bold' = weightRaw === 'bold' || Number(weightRaw) >= 600 ? 'bold' : 'normal';
  const styleRaw = (style['font-style'] || getAttr(attrs, 'font-style') || '').toLowerCase();
  const fontStyle: 'normal' | 'italic' = styleRaw === 'italic' ? 'italic' : 'normal';
  const color = style.fill || getAttr(attrs, 'fill') || '#0F172A';
  const anchor = (style['text-anchor'] || getAttr(attrs, 'text-anchor') || 'start').toLowerCase();
  const align: 'left' | 'center' | 'right' = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';

  let x = Number(getAttr(attrs, 'x'));
  let y = Number(getAttr(attrs, 'y'));
  let rotation = 0;

  const transform = getAttr(attrs, 'transform') || '';
  const tr = parseTranslate(transform);
  if (tr.tx !== 0 || tr.ty !== 0) {
    x = Number.isFinite(x) ? x + tr.tx : tr.tx;
    y = Number.isFinite(y) ? y + tr.ty : tr.ty;
  }
  // Support matplotlib matrix/rotate syntax: transform="rotate(-90 12.3 45.6)" or "translate(x y) rotate(-90)"
  const rotMatch = transform.match(/rotate\(\s*([\d.-]+)/i);
  if (rotMatch) {
    rotation = Number(rotMatch[1]) || 0;
  }
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  x = parentTransform.tx + parentTransform.sx * x;
  y = parentTransform.ty + parentTransform.sy * y;

  const lines = text.split('\n');
  const textLenAttr = parseFloat(getAttr(attrs, 'textLength') || '');
  const longestW = Math.max(...lines.map(l => estimateTextWidth(l, fontSize)));
  const estWidth = Math.max(Number.isFinite(textLenAttr) && textLenAttr > 3 ? textLenAttr * Math.abs(parentTransform.sx) + 6 : longestW + 6, 16);
  const estHeight = Math.max(fontSize * 1.42 * lines.length + 3, 13);

  const box = makeEmptyBox();
  const left = align === 'center' ? x - estWidth / 2 : align === 'right' ? x - estWidth : x;
  const top = y - fontSize * 0.9;
  if (Math.abs(Math.abs(rotation) - 90) < 15) {
    expandBox(box, x - estHeight / 2, y - estWidth / 2);
    expandBox(box, x + estHeight / 2, y + estWidth / 2);
  } else {
    expandBox(box, left, top);
    expandBox(box, left + estWidth, top + estHeight);
  }

  return {
    text,
    x,
    y,
    fontSize,
    fontWeight,
    fontStyle,
    color: color === 'none' ? '#0F172A' : color,
    align,
    rotation: Math.abs(rotation) < 0.5 ? 0 : Math.round(rotation),
    box,
    estWidth,
    estHeight,
  };
}

/** 判定 matplotlib 的 patch_* 是否是空白或透明（transparent=True）画布/子图背景矩形（避免把整块底框拆成遮挡层）。 */
function isWhiteOrTransparentBackgroundPatch(node: XmlTagSpan, refBox?: Box): boolean {
  if (hasVisibleStroke(node.raw)) return false;
  const isWhiteOrNone = isWhiteFill(node.attrs)
    || /fill\s*:\s*(?:#ffffff|white|none|transparent)\b|fill\s*=\s*["'](?:#ffffff|white|none|transparent)["']/i.test(node.raw);
  if (!isWhiteOrNone) return false;
  if (!refBox) return true;
  const b = estimateFragmentBBox(node.raw);
  if (!isBoxValid(b)) return false;
  const rw = refBox.maxX - refBox.minX;
  const rh = refBox.maxY - refBox.minY;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  return bw >= rw * 0.72 && bh >= rh * 0.72;
}

/** 判定 matplotlib 的 patch_* 是否是纯描边坐标轴边框线（spine）。 */
function classifyMatplotlibSpine(node: XmlTagSpan, axBgBox?: Box): 'x-spine' | 'y-spine' | 'other-spine' | null {
  if (!/fill:\s*none\b/i.test(node.raw)) return null;
  const b = estimateFragmentBBox(node.raw);
  if (!isBoxValid(b)) return null;
  const bw = b.maxX - b.minX;
  const bh = b.maxY - b.minY;
  if (bw < 2.5 && bh > 20) {
    if (axBgBox && Math.abs(b.minX - axBgBox.minX) < 12) return 'y-spine';
    return 'other-spine';
  }
  if (bh < 2.5 && bw > 20) {
    if (axBgBox && Math.abs(b.minY - axBgBox.maxY) < 12) return 'x-spine';
    return 'other-spine';
  }
  return null;
}

export interface DecomposeSvgOptions {
  title: string;
  originX: number;
  originY: number;
  targetWidth: number;
  targetHeight: number;
  startZIndex: number;
  groupId?: string;
  fontFamily?: string;
  script?: FigureScriptMeta;
  /**
   * 'fine'（默认自动拆解）：自动拆分横纵坐标轴线、所有坐标刻度与标题/注释文本、图例、每个独立柱/块、参考线以及小规模散点（≤60点逐点拆，>60点按颜色系列分组）。
   * 'atomic'（点击“精细拆散元素”）：将任意选中的 SVG 图层彻底打散至单个点（<use>/<circle>）、单个小块（<rect>/<polygon>/<path>）、单条线段与单个文本。
   */
  granularity?: 'fine' | 'atomic';
}

/**
 * 将 Python (matplotlib) / R (svglite/ggplot2) / AI 生成的矢量 SVG 自动拆分为精细可移动、
 * 可改色、可双击改字的画板图层（横纵坐标轴、每个刻度与文本、图例、每个柱/块/点/线条）。
 */
export function decomposeSvgToCanvasLayers(
  svgMarkup: string,
  opts: DecomposeSvgOptions,
): CanvasItem[] | null {
  const { vx, vy, vw, vh } = parseSvgViewBox(svgMarkup);
  if (vw <= 1 || vh <= 1) return null;

  const granularity = opts.granularity || 'fine';
  const scaleX = opts.targetWidth / vw;
  const scaleY = opts.targetHeight / vh;
  const uniformScale = Math.min(scaleX, scaleY);
  const offsetX = opts.originX + (opts.targetWidth - vw * uniformScale) / 2;
  const offsetY = opts.originY + (opts.targetHeight - vh * uniformScale) / 2;

  const toCanvasX = (sx: number) => Math.round(offsetX + (sx - vx) * uniformScale);
  const toCanvasY = (sy: number) => Math.round(offsetY + (sy - vy) * uniformScale);

  const groupId = opts.groupId || `grp-${crypto.randomUUID().slice(0, 8)}`;
  const allDefs = collectAllDefsAndStyles(svgMarkup);
  const symbolBoxes = buildDefSymbolBoxMap(allDefs);
  const fontFamily = opts.fontFamily || 'Arial, Helvetica, sans-serif';
  let z = opts.startZIndex;

  const makeTextLayer = (parsed: ParsedSvgText, layerName: string, extra?: Partial<CanvasTextItem>): CanvasTextItem => {
    const scaledFs = Math.max(8, Math.min(48, Math.round(parsed.fontSize * uniformScale)));
    const scaledW = Math.max(22, Math.round((parsed.estWidth + 6) * uniformScale));
    const scaledH = Math.max(16, Math.round((parsed.estHeight + 3) * uniformScale));
    const isVert = Math.abs(Math.abs(parsed.rotation) - 90) < 15;
    let cx: number;
    let cy: number;
    if (isVert) {
      cx = Math.round(toCanvasX(parsed.x) - scaledW / 2);
      cy = Math.round(toCanvasY(parsed.y) - scaledH / 2);
    } else {
      const anchorX = toCanvasX(parsed.x);
      const baselineY = toCanvasY(parsed.y);
      cx = parsed.align === 'center'
        ? Math.round(anchorX - scaledW / 2)
        : parsed.align === 'right'
          ? Math.round(anchorX - scaledW)
          : Math.round(anchorX - 2);
      cy = Math.round(baselineY - scaledFs * 1.0);
    }
    const isPanelLetter = /^[A-H]$/.test(parsed.text.trim()) && parsed.fontWeight === 'bold' && scaledFs >= 14;
    return {
      id: `item-${crypto.randomUUID().slice(0, 8)}`,
      kind: 'text',
      name: layerName,
      x: cx,
      y: cy,
      width: scaledW,
      height: scaledH,
      rotation: parsed.rotation,
      opacity: 1,
      zIndex: z++,
      groupId,
      text: parsed.text,
      fontSize: scaledFs,
      fontWeight: parsed.fontWeight,
      fontStyle: parsed.fontStyle,
      fontFamily,
      color: parsed.color,
      align: isVert ? 'center' : parsed.align,
      isPanelBadge: isPanelLetter || undefined,
      ...extra,
    };
  };

  /**
   * 将任意 SVG 片段按精准包围盒封装为独立图层。
   * 对细线或小散点自动对称扩展最小可点击安全包围盒（≥12px），避免缩放变形与偏移。
   */
  const wrapSvgLayer = (
    bodyXml: string,
    bbox: Box,
    name: string,
    attachScript?: FigureScriptMeta,
    pad = 3,
    wrapperClass?: string,
  ): CanvasSvgItem => {
    const id = `item-${crypto.randomUUID().slice(0, 8)}`;
    const minCanvasPx = 14;
    const minSvgSpan = minCanvasPx / Math.max(0.05, uniformScale);

    const rawW = Math.max(0, bbox.maxX - bbox.minX);
    const rawH = Math.max(0, bbox.maxY - bbox.minY);
    const padX = Math.max(pad, (minSvgSpan - rawW) / 2);
    const padY = Math.max(pad, (minSvgSpan - rawH) / 2);

    const minX = bbox.minX - padX;
    const minY = bbox.minY - padY;
    const maxX = bbox.maxX + padX;
    const maxY = bbox.maxY + padY;
    const bw = Math.max(0.5, maxX - minX);
    const bh = Math.max(0.5, maxY - minY);

    const cleanBody = bodyXml
      .replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
    const wrappedBody = wrapperClass ? `<g class="${wrapperClass}">${cleanBody}</g>` : cleanBody;
    const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="${minX.toFixed(2)} ${minY.toFixed(2)} ${bw.toFixed(2)} ${bh.toFixed(2)}" width="${bw.toFixed(2)}" height="${bh.toFixed(2)}">${allDefs}${wrappedBody}</svg>`;
    const prefixed = prefixSvgIds(rawSvg, id.replace(/[^a-zA-Z0-9]/g, ''));
    return {
      id,
      kind: 'svg',
      name,
      x: toCanvasX(minX),
      y: toCanvasY(minY),
      width: Math.max(12, Math.round(bw * uniformScale)),
      height: Math.max(12, Math.round(bh * uniformScale)),
      rotation: 0,
      opacity: 1,
      zIndex: z++,
      groupId,
      svgMarkup: prefixed,
      script: attachScript,
    };
  };

  /** 递归提取 XML 中全部 <text> 为可双击编辑的文本图层（完整累加嵌套 <g transform>），并返回剥离 <text> 后的残余 XML。 */
  const extractAllTextsFromXml = (
    xml: string,
    labelPrefix: string,
    parentTransform: Transform2D = IDENTITY_TRANSFORM,
    skipSingleLegendGlyphA = false,
  ): { cleaned: string; texts: CanvasTextItem[] } => {
    const texts: CanvasTextItem[] = [];
    const stripRecursive = (chunk: string, tr: Transform2D): string => {
      const nodes = scanTopLevelElements(chunk);
      if (nodes.length === 0) return chunk;
      let out = '';
      let cursor = 0;
      for (const node of nodes) {
        out += chunk.slice(cursor, node.start);
        cursor = node.end;
        const tag = node.tag.toLowerCase();
        if (tag === 'text') {
          const parsed = parseSvgTextElement(node.attrs, node.inner, tr);
          if (!parsed || (skipSingleLegendGlyphA && parsed.text === 'a' && parsed.fontSize <= 11.5)) {
            out += node.raw;
          } else {
            const short = parsed.text.replace(/\s+/g, ' ').slice(0, 18);
            texts.push(makeTextLayer(parsed, `${labelPrefix}：${short}`));
          }
          continue;
        }
        if (tag === 'g' || tag === 'a') {
          const ownTr = parseTransform2D(getAttr(node.attrs, 'transform'));
          const nextTr = composeTransform(tr, ownTr);
          const cleanedInner = stripRecursive(node.inner, nextTr);
          out += `${chunk.slice(node.start, node.innerStart)}${cleanedInner}${chunk.slice(node.innerEnd, node.end)}`;
          continue;
        }
        out += node.raw;
      }
      out += chunk.slice(cursor);
      return out;
    };
    const cleaned = stripRecursive(xml, parentTransform);
    return { cleaned, texts };
  };

  const outerMatch = svgMarkup.match(/^[\s\S]*?<svg\b[^>]*>([\s\S]*)<\/svg>\s*$/i);
  if (!outerMatch) return null;
  const svgInner = outerMatch[1];
  const topNodes = scanTopLevelElements(svgInner);
  const isSvgliteDoc = topNodes.some(n => n.tag === 'g' && /\bsvglite\b/i.test(getAttr(n.attrs, 'class') || ''));

  // ── ATOMIC MODE: explode ANY selected SVG into every individual point/block/line/text ──
  if (granularity === 'atomic') {
    const outTexts: CanvasTextItem[] = [];
    const outShapes: CanvasSvgItem[] = [];
    const MAX_ATOMIC = 280;
    const wrapperCls = isSvgliteDoc ? 'svglite' : undefined;
    let attachedScript = false;

    const walkAtomic = (xml: string, parentTr: Transform2D) => {
      const nodes = scanTopLevelElements(xml);
      for (const node of nodes) {
        const tag = node.tag.toLowerCase();
        if (['defs', 'style', 'title', 'desc', 'metadata', 'clippath'].includes(tag)) continue;
        const ownTr = parseTransform2D(getAttr(node.attrs, 'transform'));
        const curTr = composeTransform(parentTr, ownTr);

        if (tag === 'text') {
          const parsed = parseSvgTextElement(node.attrs, node.inner, parentTr);
          if (parsed) {
            outTexts.push(makeTextLayer(parsed, `文本：${parsed.text.slice(0, 18)}`));
          }
          continue;
        }
        if (tag === 'g') {
          walkAtomic(node.inner, curTr);
          continue;
        }
        if (['circle', 'ellipse', 'rect', 'polygon', 'polyline', 'line', 'path', 'use'].includes(tag)) {
          if (outShapes.length >= MAX_ATOMIC) continue;
          // 跳过铺满整个画布的纯白底框
          if (tag === 'rect' && isWhiteFill(node.attrs) && !hasVisibleStroke(node.attrs)) {
            const rb = estimateFragmentBBox(node.raw, undefined, symbolBoxes, parentTr);
            if (isBoxValid(rb) && (rb.maxX - rb.minX) >= vw * 0.85 && (rb.maxY - rb.minY) >= vh * 0.85) {
              continue;
            }
          }
          const b = estimateFragmentBBox(node.raw, undefined, symbolBoxes, parentTr);
          if (!isBoxValid(b)) continue;
          const shiftedRaw = wrapWithTransform(node.raw, parentTr);
          const kindLabel = tag === 'circle' || tag === 'use'
            ? '数据点'
            : tag === 'rect'
              ? '小块'
              : tag === 'line' || tag === 'polyline'
                ? '线条'
                : '图元';
          outShapes.push(
            wrapSvgLayer(
              shiftedRaw,
              b,
              `${kindLabel} ${outShapes.length + 1}`,
              !attachedScript ? opts.script : undefined,
              2,
              wrapperCls,
            ),
          );
          attachedScript = true;
        }
      }
    };

    walkAtomic(svgInner, IDENTITY_TRANSFORM);
    const ordered: CanvasItem[] = [...outShapes, ...outTexts];
    if (ordered.length >= 2) {
      let curZ = opts.startZIndex;
      ordered.forEach(item => { item.zIndex = curZ++; });
      return ordered;
    }
    return null;
  }

  // ── STRATEGY 1: matplotlib SVG（同时兼容原生 <g id="figure_1"> 与 scientific-figures studio.assemble() 多面板拼版 SVG）──
  interface MatplotlibFigureEntry {
    figureNode: XmlTagSpan;
    transform: Transform2D;
    panelLabel: string;
  }
  const matplotlibFigures: MatplotlibFigureEntry[] = [];
  const collectMatplotlibFigures = (nodes: XmlTagSpan[], parentTr: Transform2D, inheritedLabel: string) => {
    for (const n of nodes) {
      if (n.tag.toLowerCase() !== 'g') continue;
      const gid = getAttr(n.attrs, 'id') || '';
      const ownTr = parseTransform2D(getAttr(n.attrs, 'transform'));
      const curTr = composeTransform(parentTr, ownTr);
      const inkLabel = getAttr(n.attrs, 'inkscape:label') || '';
      const panelLabel = inheritedLabel || (inkLabel && !/^(Artwork|Annotations)$/i.test(inkLabel) ? inkLabel : '');
      if (/(?:^|_)figure_\d+$/i.test(gid)) {
        matplotlibFigures.push({ figureNode: n, transform: curTr, panelLabel });
        continue;
      }
      // 深入 studio.assemble() 的面板包装层（p0 / p1 / item0_p0 等）
      if (/(?:^|_)p\d+$/i.test(gid) || Boolean(inkLabel)) {
        collectMatplotlibFigures(scanTopLevelElements(n.inner), curTr, panelLabel);
      }
    }
  };
  collectMatplotlibFigures(topNodes, IDENTITY_TRANSFORM, '');

  if (matplotlibFigures.length > 0) {
    const bgLayers: CanvasSvgItem[] = [];
    const axisLayers: CanvasSvgItem[] = [];
    const dataLayers: CanvasSvgItem[] = [];
    const legendLayers: CanvasSvgItem[] = [];
    const textLayers: CanvasTextItem[] = [];
    let attachedScript = false;
    const attachOnce = () => {
      if (attachedScript) return undefined;
      attachedScript = true;
      return opts.script;
    };

    const totalAxesCount = matplotlibFigures.reduce(
      (sum, entry) => sum + scanTopLevelElements(entry.figureNode.inner).filter(n => n.tag === 'g' && /(?:^|_)axes_\d+$/i.test(getAttr(n.attrs, 'id') || '')).length,
      0,
    );
    let globalAxIdx = 0;

    for (const entry of matplotlibFigures) {
      const figTr = entry.transform;
      const figChildren = scanTopLevelElements(entry.figureNode.inner);
      const axesNodes = figChildren.filter(n => n.tag === 'g' && /(?:^|_)axes_\d+$/i.test(getAttr(n.attrs, 'id') || ''));

      for (const axNode of axesNodes) {
        globalAxIdx += 1;
        const axPrefix = entry.panelLabel
          ? `面板${entry.panelLabel}·`
          : totalAxesCount > 1
            ? `子图${globalAxIdx}·`
            : '';
        const axChildren = scanTopLevelElements(axNode.inner);

        // 定位子图背景矩形包围盒（在 figure 本地坐标系中，兼容白底与 transparent=True 透明底），用于精准识别 X轴 / Y轴 / 边框 spine
        const firstPatch = axChildren.find(c => c.tag === 'g' && /(?:^|_)patch_\d+$/i.test(getAttr(c.attrs, 'id') || ''));
        const axBgBox = firstPatch && isWhiteOrTransparentBackgroundPatch(firstPatch) ? estimateFragmentBBox(firstPatch.raw) : undefined;

        const xAxisXmlParts: string[] = [];
        const yAxisXmlParts: string[] = [];
        const otherSpineParts: string[] = [];
        const dataPatches: XmlTagSpan[] = [];
        let lineCounter = 0;
        let seriesCounter = 0;
        let polyCounter = 0;

        for (const child of axChildren) {
          const cid = getAttr(child.attrs, 'id') || '';

          // 1a. Independent Legend (extract editable legend texts + keep swatches movable)
          if (child.tag === 'g' && /(?:^|_)legend_\d+$/i.test(cid)) {
            const { cleaned, texts } = extractAllTextsFromXml(child.raw, `${axPrefix}图例文字`, figTr);
            textLayers.push(...texts);
            const lb = estimateFragmentBBox(cleaned, { vx, vy, vw, vh }, symbolBoxes, figTr);
            if (isBoxValid(lb)) {
              legendLayers.push(wrapSvgLayer(wrapWithTransform(cleaned, figTr), lb, `${axPrefix}图例`, undefined, 4));
            }
            continue;
          }

          // 1b. Direct subplot texts (Title, Gene annotations TP53/EGFR, Panel a/b, P-values)
          if (child.tag === 'g' && /(?:^|_)text_\d+$/i.test(cid)) {
            const { texts } = extractAllTextsFromXml(child.raw, `${axPrefix}标注`, figTr);
            textLayers.push(...texts);
            continue;
          }

          // 1c. X-Axis & Y-Axis (matplotlib.axis_1 = X, matplotlib.axis_2 = Y)
          if (child.tag === 'g' && /(?:^|_)matplotlib\.axis_(\d+)$/i.test(cid)) {
            const axisNum = Number(cid.match(/(\d+)$/)?.[1] || 1);
            const isYAxis = axisNum === 2;
            const axisTag = isYAxis ? 'Y' : 'X';
            const axisChildren = scanTopLevelElements(child.inner);
            const tickMarkXmls: string[] = [];

            for (const ac of axisChildren) {
              const acid = getAttr(ac.attrs, 'id') || '';
              if (ac.tag === 'g' && /(?:^|_)text_\d+$/i.test(acid)) {
                const { texts } = extractAllTextsFromXml(ac.raw, `${axPrefix}${axisTag}轴标题`, figTr);
                textLayers.push(...texts);
              } else if (ac.tag === 'g' && /(?:^|_)[xy]tick_\d+$/i.test(acid)) {
                // 提取每个刻度文字（支持数字与分类名，双击即可直接修改）并保留刻度短线与网格线
                const { cleaned, texts } = extractAllTextsFromXml(ac.raw, `${axPrefix}${axisTag}刻度`, figTr);
                textLayers.push(...texts);
                if (/<(?:use|path|line)\b/i.test(cleaned)) {
                  tickMarkXmls.push(cleaned);
                }
              } else {
                const { cleaned, texts } = extractAllTextsFromXml(ac.raw, `${axPrefix}${axisTag}轴`, figTr);
                textLayers.push(...texts);
                if (/<(?:use|path|line)\b/i.test(cleaned)) {
                  tickMarkXmls.push(cleaned);
                }
              }
            }
            if (isYAxis) yAxisXmlParts.push(...tickMarkXmls);
            else xAxisXmlParts.push(...tickMarkXmls);
            continue;
          }

          // 1d. PathCollection (scatter / bubble / dotplot points)
          if (child.tag === 'g' && /(?:^|_)PathCollection_\d+$/i.test(cid)) {
            seriesCounter += 1;
            const uses = [...child.raw.matchAll(/<use\b[^>]*\/?>/gi)].map(m => m[0]);
            if (uses.length > 0 && uses.length <= 60) {
              uses.forEach((uTag, uIdx) => {
                const ub = estimateFragmentBBox(uTag, { vx, vy, vw, vh }, symbolBoxes, figTr);
                if (isBoxValid(ub)) {
                  dataLayers.push(
                    wrapSvgLayer(wrapWithTransform(uTag, figTr), ub, `${axPrefix}数据点 ${seriesCounter}-${uIdx + 1}`, attachOnce(), 2),
                  );
                }
              });
            } else {
              const pb = estimateFragmentBBox(child.raw, { vx, vy, vw, vh }, symbolBoxes, figTr);
              if (isBoxValid(pb)) {
                dataLayers.push(
                  wrapSvgLayer(
                    wrapWithTransform(child.raw, figTr),
                    pb,
                    `${axPrefix}点组 ${seriesCounter}${uses.length > 0 ? ` (${uses.length}点)` : ''}`,
                    attachOnce(),
                    4,
                  ),
                );
              }
            }
            continue;
          }

          // 1e. PolyCollection (violins, ribbons, areas, filled polygons)
          if (child.tag === 'g' && /(?:^|_)PolyCollection_\d+$/i.test(cid)) {
            polyCounter += 1;
            const paths = [...child.raw.matchAll(/<path\b[^>]*\/?>/gi)].map(m => m[0]);
            if (paths.length > 0 && paths.length <= 40) {
              paths.forEach((pTag, pIdx) => {
                const pb = estimateFragmentBBox(pTag, { vx, vy, vw, vh }, symbolBoxes, figTr);
                if (isBoxValid(pb)) {
                  dataLayers.push(
                    wrapSvgLayer(wrapWithTransform(pTag, figTr), pb, `${axPrefix}图形块 ${polyCounter}-${pIdx + 1}`, attachOnce(), 2),
                  );
                }
              });
            } else {
              const pb = estimateFragmentBBox(child.raw, { vx, vy, vw, vh }, symbolBoxes, figTr);
              if (isBoxValid(pb)) {
                dataLayers.push(wrapSvgLayer(wrapWithTransform(child.raw, figTr), pb, `${axPrefix}面积/块组 ${polyCounter}`, attachOnce(), 4));
              }
            }
            continue;
          }

          // 1f. Line2D (curves, threshold dashed lines, error bars, whiskers)
          if (child.tag === 'g' && /(?:^|_)line2d_\d+$/i.test(cid)) {
            const lb = estimateFragmentBBox(child.raw, { vx, vy, vw, vh }, symbolBoxes, figTr);
            if (isBoxValid(lb)) {
              lineCounter += 1;
              dataLayers.push(wrapSvgLayer(wrapWithTransform(child.raw, figTr), lb, `${axPrefix}线条 ${lineCounter}`, attachOnce(), 3));
            }
            continue;
          }

          // 1g. Patches (subplot background, spines, OR individual bars / boxes / heatmap blocks!)
          if (child.tag === 'g' && /(?:^|_)patch_\d+$/i.test(cid)) {
            if (child === firstPatch && isWhiteOrTransparentBackgroundPatch(child, axBgBox)) {
              continue; // 纯白/透明底框不单独生成遮挡层
            }
            const spine = classifyMatplotlibSpine(child, axBgBox);
            if (spine === 'x-spine') {
              xAxisXmlParts.unshift(child.raw);
              continue;
            }
            if (spine === 'y-spine') {
              yAxisXmlParts.unshift(child.raw);
              continue;
            }
            if (spine === 'other-spine') {
              otherSpineParts.push(child.raw);
              continue;
            }
            dataPatches.push(child);
            continue;
          }

          // 1h. Any other collections/images/containers inside axes (QuadMesh heatmaps, BarContainer, etc.)
          const { cleaned, texts } = extractAllTextsFromXml(child.raw, `${axPrefix}标注`, figTr);
          textLayers.push(...texts);
          const ob = estimateFragmentBBox(cleaned, { vx, vy, vw, vh }, symbolBoxes, figTr);
          if (isBoxValid(ob)) {
            dataLayers.push(
              wrapSvgLayer(wrapWithTransform(cleaned, figTr), ob, `${axPrefix}${cid || '图块'}`, attachOnce(), 3),
            );
          }
        }

        // 柱状图/箱线图/热图小块：≤80 个逐块独立分层；超大规模按颜色分组（支持后续一键拆散）
        if (dataPatches.length <= 80) {
          dataPatches.forEach((patch, pIdx) => {
            const pb = estimateFragmentBBox(patch.raw, { vx, vy, vw, vh }, symbolBoxes, figTr);
            if (isBoxValid(pb)) {
              dataLayers.push(wrapSvgLayer(wrapWithTransform(patch.raw, figTr), pb, `${axPrefix}小块 ${pIdx + 1}`, attachOnce(), 2));
            }
          });
        } else {
          const byFill = new Map<string, string[]>();
          for (const patch of dataPatches) {
            const fMatch = patch.raw.match(/fill:\s*([^;"'\s]+)/i);
            const key = fMatch ? fMatch[1].toLowerCase() : 'default';
            const arr = byFill.get(key) || [];
            arr.push(patch.raw);
            byFill.set(key, arr);
          }
          let gIdx = 0;
          for (const [fillKey, items] of byFill.entries()) {
            gIdx += 1;
            const combined = items.join('');
            const pb = estimateFragmentBBox(combined, { vx, vy, vw, vh }, symbolBoxes, figTr);
            if (isBoxValid(pb)) {
              dataLayers.push(
                wrapSvgLayer(wrapWithTransform(combined, figTr), pb, `${axPrefix}色块组 ${gIdx} (${fillKey})`, attachOnce(), 3),
              );
            }
          }
        }

        // X 轴线与刻度、Y 轴线与刻度、其它边框线分别作为独立可移动图层
        if (xAxisXmlParts.length > 0) {
          const xXml = xAxisXmlParts.join('');
          const xb = estimateFragmentBBox(xXml, { vx, vy, vw, vh }, symbolBoxes, figTr);
          if (isBoxValid(xb)) {
            axisLayers.push(wrapSvgLayer(wrapWithTransform(xXml, figTr), xb, `${axPrefix}X轴（轴线与刻度）`, attachOnce(), 3));
          }
        }
        if (yAxisXmlParts.length > 0) {
          const yXml = yAxisXmlParts.join('');
          const yb = estimateFragmentBBox(yXml, { vx, vy, vw, vh }, symbolBoxes, figTr);
          if (isBoxValid(yb)) {
            axisLayers.push(wrapSvgLayer(wrapWithTransform(yXml, figTr), yb, `${axPrefix}Y轴（轴线与刻度）`, attachOnce(), 3));
          }
        }
        if (otherSpineParts.length > 0) {
          const sXml = otherSpineParts.join('');
          const sb = estimateFragmentBBox(sXml, { vx, vy, vw, vh }, symbolBoxes, figTr);
          if (isBoxValid(sb)) {
            bgLayers.push(wrapSvgLayer(wrapWithTransform(sXml, figTr), sb, `${axPrefix}边框线`, undefined, 3));
          }
        }
      }

      // Top-level figure_1 texts (suptitle) and figure-level legends
      const figPrefix = entry.panelLabel ? `面板${entry.panelLabel}·` : '';
      for (const child of figChildren) {
        const cid = getAttr(child.attrs, 'id') || '';
        if (child.tag === 'g' && /(?:^|_)legend_\d+$/i.test(cid)) {
          const { cleaned, texts } = extractAllTextsFromXml(child.raw, `${figPrefix}图例文字`, figTr);
          textLayers.push(...texts);
          const lb = estimateFragmentBBox(cleaned, { vx, vy, vw, vh }, symbolBoxes, figTr);
          if (isBoxValid(lb)) {
            legendLayers.push(wrapSvgLayer(wrapWithTransform(cleaned, figTr), lb, `${figPrefix}全局图例`, undefined, 4));
          }
        } else if (child.tag === 'g' && /(?:^|_)text_\d+$/i.test(cid)) {
          const { texts } = extractAllTextsFromXml(child.raw, `${figPrefix}主标题`, figTr);
          textLayers.push(...texts);
        }
      }
    }

    // Layer z-order: Spines/Bg (bottom) -> Axes -> Data points/blocks/lines -> Legends -> Editable Texts (top)
    const ordered: CanvasItem[] = [...bgLayers, ...axisLayers, ...dataLayers, ...legendLayers, ...textLayers];
    if (ordered.length >= 2) {
      let curZ = opts.startZIndex;
      ordered.forEach(item => { item.zIndex = curZ++; });
      return ordered;
    }
  }

  // ── STRATEGY 2: R svglite / ggplot2 SVG (<g class="svglite">) ──
  const svgliteGroup = topNodes.find(n => n.tag === 'g' && /\bsvglite\b/i.test(getAttr(n.attrs, 'class') || ''));
  if (svgliteGroup) {
    const clipBoxes = parseClipPathBoxes(svgMarkup);
    const children = scanTopLevelElements(svgliteGroup.inner);

    const gridLayers: CanvasSvgItem[] = [];
    const axisLayers: CanvasSvgItem[] = [];
    const dataLayers: CanvasSvgItem[] = [];
    const legendLayers: CanvasSvgItem[] = [];
    const textLayers: CanvasTextItem[] = [];
    let attachedScript = false;
    const attachOnce = () => {
      if (attachedScript) return undefined;
      attachedScript = true;
      return opts.script;
    };

    const panelClips: Box[] = [];
    for (const child of children) {
      if (child.tag !== 'g') continue;
      const cp = (getAttr(child.attrs, 'clip-path') || '').match(/url\(#([^)]+)\)/)?.[1];
      const cb = cp ? clipBoxes.get(cp) : undefined;
      if (cb && ((cb.maxX - cb.minX) < vw * 0.94 || (cb.maxY - cb.minY) < vh * 0.94)) {
        panelClips.push(cb);
      }
    }

    const panelCount = panelClips.length;
    let panelSeen = 0;

    for (const child of children) {
      if (child.tag !== 'g') continue;
      const cp = (getAttr(child.attrs, 'clip-path') || '').match(/url\(#([^)]+)\)/)?.[1];
      const cb = cp ? clipBoxes.get(cp) : undefined;
      const isPanelGroup = Boolean(cb && ((cb.maxX - cb.minX) < vw * 0.94 || (cb.maxY - cb.minY) < vh * 0.94));
      const elems = scanTopLevelElements(child.inner);

      if (isPanelGroup && cb) {
        panelSeen += 1;
        const pPrefix = panelCount > 1 ? `子图${panelSeen}·` : '';
        const rects: XmlTagSpan[] = [];
        const circles: XmlTagSpan[] = [];
        const polys: XmlTagSpan[] = [];
        const lines: XmlTagSpan[] = [];
        const gridXmls: string[] = [];

        for (const el of elems) {
          const tag = el.tag.toLowerCase();
          if (tag === 'text') {
            const parsed = parseSvgTextElement(el.attrs, el.inner);
            if (parsed) {
              textLayers.push(makeTextLayer(parsed, `${pPrefix}标注：${parsed.text.slice(0, 18)}`));
            }
            continue;
          }
          if (tag === 'rect') {
            const rb = estimateFragmentBBox(el.raw);
            const coversPanel = isBoxValid(rb) &&
              (rb.maxX - rb.minX) >= (cb.maxX - cb.minX) * 0.92 &&
              (rb.maxY - rb.minY) >= (cb.maxY - cb.minY) * 0.92;
            if (coversPanel && isWhiteFill(el.attrs) && !hasVisibleStroke(el.attrs)) continue;
            if (coversPanel && hasVisibleStroke(el.attrs)) {
              gridLayers.push(wrapSvgLayer(el.raw, rb, `${pPrefix}边框`, undefined, 2, 'svglite'));
              continue;
            }
            rects.push(el);
          } else if (tag === 'circle' || tag === 'ellipse') {
            circles.push(el);
          } else if (tag === 'polygon' || tag === 'path') {
            polys.push(el);
          } else if (tag === 'line' || tag === 'polyline') {
            if (isFaintGridStroke(el.attrs)) gridXmls.push(el.raw);
            else lines.push(el);
          }
        }

        if (gridXmls.length > 0) {
          const gx = gridXmls.join('');
          const gb = estimateFragmentBBox(gx, { vx, vy, vw, vh });
          if (isBoxValid(gb)) {
            gridLayers.push(wrapSvgLayer(gx, gb, `${pPrefix}网格线`, undefined, 2, 'svglite'));
          }
        }

        // 每个柱子/热图格/箱体小块（≤80 个逐块独立拆分）
        if (rects.length <= 80) {
          rects.forEach((el, idx) => {
            const b = estimateFragmentBBox(el.raw, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(el.raw, b, `${pPrefix}小块 ${idx + 1}`, attachOnce(), 2, 'svglite'));
            }
          });
        } else {
          const byFill = new Map<string, string[]>();
          for (const el of rects) {
            const k = getEffectiveFill(el.attrs);
            const arr = byFill.get(k) || [];
            arr.push(el.raw);
            byFill.set(k, arr);
          }
          let gIdx = 0;
          for (const [k, list] of byFill.entries()) {
            gIdx += 1;
            const xml = list.join('');
            const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(xml, b, `${pPrefix}色块组 ${gIdx} (${k})`, attachOnce(), 2, 'svglite'));
            }
          }
        }

        // 每个多边形/小提琴/区域块
        if (polys.length <= 50) {
          polys.forEach((el, idx) => {
            const b = estimateFragmentBBox(el.raw, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(el.raw, b, `${pPrefix}图形块 ${idx + 1}`, attachOnce(), 2, 'svglite'));
            }
          });
        } else {
          const byFill = new Map<string, string[]>();
          for (const el of polys) {
            const k = getEffectiveFill(el.attrs);
            const arr = byFill.get(k) || [];
            arr.push(el.raw);
            byFill.set(k, arr);
          }
          let gIdx = 0;
          for (const [k, list] of byFill.entries()) {
            gIdx += 1;
            const xml = list.join('');
            const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(xml, b, `${pPrefix}图形组 ${gIdx} (${k})`, attachOnce(), 2, 'svglite'));
            }
          }
        }

        // 线条/参考线/误差棒/曲线
        if (lines.length <= 45) {
          lines.forEach((el, idx) => {
            const b = estimateFragmentBBox(el.raw, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(el.raw, b, `${pPrefix}线条 ${idx + 1}`, attachOnce(), 2, 'svglite'));
            }
          });
        } else {
          const byStroke = new Map<string, string[]>();
          for (const el of lines) {
            const k = getEffectiveStroke(el.attrs);
            const arr = byStroke.get(k) || [];
            arr.push(el.raw);
            byStroke.set(k, arr);
          }
          let gIdx = 0;
          for (const [k, list] of byStroke.entries()) {
            gIdx += 1;
            const xml = list.join('');
            const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(xml, b, `${pPrefix}线条组 ${gIdx} (${k})`, attachOnce(), 2, 'svglite'));
            }
          }
        }

        // 数据点（≤60 点逐点拆分，>60 点按填充色分组为独立系列且支持二次一键拆散至单点）
        if (circles.length <= 60) {
          circles.forEach((el, idx) => {
            const b = estimateFragmentBBox(el.raw, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(wrapSvgLayer(el.raw, b, `${pPrefix}数据点 ${idx + 1}`, attachOnce(), 2, 'svglite'));
            }
          });
        } else {
          const byFill = new Map<string, string[]>();
          for (const el of circles) {
            const k = getEffectiveFill(el.attrs);
            const arr = byFill.get(k) || [];
            arr.push(el.raw);
            byFill.set(k, arr);
          }
          let gIdx = 0;
          for (const [k, list] of byFill.entries()) {
            gIdx += 1;
            const xml = list.join('');
            const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
            if (isBoxValid(b)) {
              dataLayers.push(
                wrapSvgLayer(xml, b, `${pPrefix}点组 ${gIdx} (${list.length}点·${k})`, attachOnce(), 3, 'svglite'),
              );
            }
          }
        }
      } else {
        // 外层：横纵坐标轴线、刻度线、所有文字（含数字刻度/分类名/坐标轴标题/总标题/图例文字）与图例图形
        const xAxisXmls: string[] = [];
        const yAxisXmls: string[] = [];
        const legendXmls: string[] = [];

        const unionPanel = makeEmptyBox();
        panelClips.forEach(b => mergeBox(unionPanel, b));
        const hasPanelRef = isBoxValid(unionPanel);

        for (const el of elems) {
          const tag = el.tag.toLowerCase();
          if (tag === 'text') {
            const parsed = parseSvgTextElement(el.attrs, el.inner);
            if (!parsed || (parsed.text === 'a' && parsed.fontSize <= 11.5)) continue;
            const short = parsed.text.replace(/\s+/g, ' ').slice(0, 18);
            let prefix = '标注';
            if (Math.abs(Math.abs(parsed.rotation) - 90) < 15) {
              prefix = 'Y轴标题';
            } else if (hasPanelRef && parsed.y > unionPanel.maxY + 18) {
              prefix = 'X轴标题';
            } else if (hasPanelRef && parsed.y > unionPanel.maxY && parsed.x >= unionPanel.minX - 10 && parsed.x <= unionPanel.maxX + 10) {
              prefix = 'X刻度';
            } else if (hasPanelRef && parsed.x < unionPanel.minX && parsed.y >= unionPanel.minY - 8 && parsed.y <= unionPanel.maxY + 8) {
              prefix = 'Y刻度';
            } else if (hasPanelRef && parsed.x > unionPanel.maxX + 4) {
              prefix = '图例文字';
            } else if (parsed.fontSize >= 12) {
              prefix = '标题';
            }
            textLayers.push(makeTextLayer(parsed, `${prefix}：${short}`));
            continue;
          }

          if (tag === 'rect') {
            const rb = estimateFragmentBBox(el.raw);
            if (!isBoxValid(rb)) continue;
            // 跳过纯白整画布背景或纯白无边框图例底框
            if (isWhiteFill(el.attrs) && !hasVisibleStroke(el.attrs)) continue;
            legendXmls.push(el.raw);
            continue;
          }

          if (tag === 'line' || tag === 'polyline') {
            const lb = estimateFragmentBBox(el.raw);
            if (!isBoxValid(lb)) continue;
            const lw = lb.maxX - lb.minX;
            const lh = lb.maxY - lb.minY;
            if (hasPanelRef) {
              const nearBottom = Math.abs(lb.minY - unionPanel.maxY) <= 10 || Math.abs(lb.maxY - unionPanel.maxY) <= 10;
              const nearLeft = Math.abs(lb.minX - unionPanel.minX) <= 10 || Math.abs(lb.maxX - unionPanel.minX) <= 10;
              // 底部 X 轴线与 X 轴短竖刻度
              if (nearBottom && lb.maxX >= unionPanel.minX - 8 && lb.minX <= unionPanel.maxX + 8 && (lw > 12 || lh <= 10)) {
                xAxisXmls.push(el.raw);
                continue;
              }
              // 左侧 Y 轴线与 Y 轴短横刻度
              if (nearLeft && lb.maxY >= unionPanel.minY - 8 && lb.minY <= unionPanel.maxY + 8 && (lh > 12 || lw <= 10)) {
                yAxisXmls.push(el.raw);
                continue;
              }
            }
            legendXmls.push(el.raw);
            continue;
          }

          if (['circle', 'ellipse', 'polygon', 'path'].includes(tag)) {
            legendXmls.push(el.raw);
          }
        }

        if (xAxisXmls.length > 0) {
          const xml = xAxisXmls.join('');
          const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
          if (isBoxValid(b)) {
            axisLayers.push(wrapSvgLayer(xml, b, 'X轴（轴线与刻度）', attachOnce(), 3, 'svglite'));
          }
        }
        if (yAxisXmls.length > 0) {
          const xml = yAxisXmls.join('');
          const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
          if (isBoxValid(b)) {
            axisLayers.push(wrapSvgLayer(xml, b, 'Y轴（轴线与刻度）', attachOnce(), 3, 'svglite'));
          }
        }
        if (legendXmls.length > 0) {
          const xml = legendXmls.join('');
          const b = estimateFragmentBBox(xml, { vx, vy, vw, vh });
          if (isBoxValid(b)) {
            legendLayers.push(wrapSvgLayer(xml, b, '图例图形', undefined, 4, 'svglite'));
          }
        }
      }
    }

    const ordered: CanvasItem[] = [...gridLayers, ...axisLayers, ...dataLayers, ...legendLayers, ...textLayers];
    if (ordered.length >= 2) {
      let curZ = opts.startZIndex;
      ordered.forEach(item => { item.zIndex = curZ++; });
      return ordered;
    }
  }

  // ── STRATEGY 3: Generic / Custom / Node.js / AI SVGs ──
  // 提取所有文本（含 <g> 内部的文字，并累加父级 translate）为独立可双击编辑的文字图层，
  // 同时将所有 <g> 分组或顶级几何图元拆分为独立可拖动/改色图层。
  const contentNodes = topNodes.filter(n => !['defs', 'style', 'title', 'desc', 'metadata'].includes(n.tag.toLowerCase()));
  const shapeLayers: CanvasSvgItem[] = [];
  const textLayers: CanvasTextItem[] = [];
  let attachedScript = false;
  const attachOnce = () => {
    if (attachedScript) return undefined;
    attachedScript = true;
    return opts.script;
  };

  const processGenericNodes = (nodes: XmlTagSpan[], parentTr: Transform2D) => {
    nodes.forEach((node, idx) => {
      const tag = node.tag.toLowerCase();
      if (['defs', 'style', 'title', 'desc', 'metadata', 'clippath'].includes(tag)) return;

      if (tag === 'text') {
        const parsed = parseSvgTextElement(node.attrs, node.inner, parentTr);
        if (parsed) {
          textLayers.push(makeTextLayer(parsed, `标注：${parsed.text.slice(0, 18)}`));
        }
        return;
      }

      if (tag === 'g') {
        const gid = getAttr(node.attrs, 'inkscape:label') || getAttr(node.attrs, 'id') || getAttr(node.attrs, 'data-name') || '';
        const ownTr = parseTransform2D(getAttr(node.attrs, 'transform'));
        const curTr = composeTransform(parentTr, ownTr);

        // 如果整个文档只有一个包装 <g>（例如 vectorart.Art 的 <g transform="scale(2.8346)">），展开它的直接子元素以获得更细粒度分层
        if (nodes.length === 1 && contentNodes.length === 1) {
          processGenericNodes(scanTopLevelElements(node.inner), curTr);
          return;
        }

        const { cleaned, texts } = extractAllTextsFromXml(node.inner, gid || '标注', curTr);
        textLayers.push(...texts);
        const strippedGroup = `<g ${node.attrs}>${cleaned}</g>`;
        const shifted = wrapWithTransform(strippedGroup, parentTr);
        const box = estimateFragmentBBox(shifted, { vx, vy, vw, vh }, symbolBoxes);
        if (isBoxValid(box)) {
          shapeLayers.push(
            wrapSvgLayer(shifted, box, gid || `${opts.title} - 图层 ${idx + 1}`, attachOnce(), 4),
          );
        }
        return;
      }

      if (['rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'path', 'use'].includes(tag)) {
        if (tag === 'rect' && isWhiteFill(node.attrs) && !hasVisibleStroke(node.attrs)) {
          const rb = estimateFragmentBBox(node.raw, undefined, symbolBoxes, parentTr);
          if (isBoxValid(rb) && (rb.maxX - rb.minX) >= vw * 0.85 && (rb.maxY - rb.minY) >= vh * 0.85) {
            return; // 跳过整幅纯白画布背景
          }
        }
        if (shapeLayers.length >= 120) return;
        const shifted = wrapWithTransform(node.raw, parentTr);
        const box = estimateFragmentBBox(shifted, { vx, vy, vw, vh }, symbolBoxes);
        if (isBoxValid(box)) {
          const name = tag === 'circle' || tag === 'use'
            ? `数据点 ${shapeLayers.length + 1}`
            : tag === 'rect'
              ? `小块 ${shapeLayers.length + 1}`
              : tag === 'line' || tag === 'polyline'
                ? `线条 ${shapeLayers.length + 1}`
                : `图元 ${shapeLayers.length + 1}`;
          shapeLayers.push(wrapSvgLayer(shifted, box, name, attachOnce(), 2));
        }
      }
    });
  };

  processGenericNodes(contentNodes, IDENTITY_TRANSFORM);

  const ordered: CanvasItem[] = [...shapeLayers, ...textLayers];
  if (ordered.length >= 2) {
    let curZ = opts.startZIndex;
    ordered.forEach(item => { item.zIndex = curZ++; });
    return ordered;
  }

  return null;
}
