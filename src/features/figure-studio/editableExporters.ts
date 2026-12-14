// TRACE Lab 多格式原生可编辑导出器与本地参考图视觉特征提取器：
// 1. 导出原生可编辑 .drawio（diagrams.net XML，含矢量图/形状/文本/箭头）
// 2. 导出原生可编辑 .pptx（零外部依赖 OOXML ZIP 打包器，PowerPoint / WPS / Keynote 直接二次编辑文本框、形状与嵌入高分图）
// 3. 本地参考图视觉签名提取（纵横比、4×4 空间视觉密度网格、5 色主导色板、估计行列布局）

import type {
  ArtboardConfig,
  CanvasArrowItem,
  CanvasIconItem,
  CanvasImageItem,
  CanvasItem,
  CanvasShapeItem,
  CanvasSvgItem,
  CanvasTextItem,
} from '@/shared/figureStudio';
import type { ImageVisualSignature } from '@/shared/compositeFigure';
import { getBioIcon } from './bioIcons';

function escapeXml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripHashHex(color: string | undefined, fallback = '1E293B'): string {
  const c = String(color || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(c)) return c.slice(1).toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(c)) {
    return `${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}`.toUpperCase();
  }
  return fallback;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

// ── 1. 本地参考图视觉签名分析（用于「以图找构图」与自动提取色板） ──────────

function rgbToHex(r: number, g: number, b: number): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`.toUpperCase();
}

export async function analyzeReferenceImageFile(
  file: File,
): Promise<{ dataUrl: string; width: number; height: number; signature: ImageVisualSignature }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取参考图失败'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('解析参考图失败'));
    el.src = dataUrl;
  });

  const width = Math.max(1, img.naturalWidth || img.width || 800);
  const height = Math.max(1, img.naturalHeight || img.height || 600);
  const sampleW = 160;
  const sampleH = Math.max(60, Math.min(200, Math.round((sampleW * height) / width)));

  const canvas = document.createElement('canvas');
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return {
      dataUrl,
      width,
      height,
      signature: {
        aspectRatio: Number((width / height).toFixed(3)),
        densityGrid: new Array<number>(16).fill(0.5),
        palette: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'],
        estimatedCols: width / height > 1.3 ? 2 : 1,
        estimatedRows: 2,
      },
    };
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sampleW, sampleH);
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const gridInk = new Array<number>(16).fill(0);
  const gridTotal = new Array<number>(16).fill(0);
  const colInk = new Array<number>(sampleW).fill(0);
  const rowInk = new Array<number>(sampleH).fill(0);
  const colorBins = new Map<string, { count: number; r: number; g: number; b: number }>();

  for (let y = 0; y < sampleH; y++) {
    const gr = Math.min(3, Math.floor((y / sampleH) * 4));
    for (let x = 0; x < sampleW; x++) {
      const gc = Math.min(3, Math.floor((x / sampleW) * 4));
      const idx = (y * sampleW + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      const ink = lum < 0.93 ? 1 - lum : 0;
      const cell = gr * 4 + gc;
      gridInk[cell] += ink;
      gridTotal[cell] += 1;
      if (ink > 0.08) {
        colInk[x] += 1;
        rowInk[y] += 1;
      }
      // 收集饱和色用于提取论文配色（排除纯白、浅灰与纯黑文字）
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      if (sat >= 0.22 && maxC >= 45 && minC <= 220) {
        const key = `${Math.floor(r / 32)}-${Math.floor(g / 32)}-${Math.floor(b / 32)}`;
        const prev = colorBins.get(key) || { count: 0, r: 0, g: 0, b: 0 };
        prev.count += 1;
        prev.r += r;
        prev.g += g;
        prev.b += b;
        colorBins.set(key, prev);
      }
    }
  }

  const densityGrid = gridInk.map((sum, i) => {
    const raw = sum / Math.max(1, gridTotal[i]);
    return Number(Math.min(1, raw * 3.2).toFixed(3));
  });

  // 检测内部空白分割带估算列数/行数
  const countInteriorGutters = (profile: number[], limit: number): number => {
    const start = Math.floor(profile.length * 0.15);
    const end = Math.floor(profile.length * 0.85);
    let gutters = 0;
    let inGap = false;
    let gapWidth = 0;
    for (let i = start; i < end; i++) {
      if (profile[i] <= limit) {
        gapWidth += 1;
        if (!inGap && gapWidth >= 3) {
          inGap = true;
          gutters += 1;
        }
      } else {
        inGap = false;
        gapWidth = 0;
      }
    }
    return Math.min(3, gutters);
  };

  const estimatedCols = Math.max(1, Math.min(3, countInteriorGutters(colInk, sampleH * 0.04) + 1));
  const estimatedRows = Math.max(1, Math.min(3, countInteriorGutters(rowInk, sampleW * 0.04) + 1));

  const sortedColors = [...colorBins.values()]
    .sort((a, b) => b.count - a.count)
    .map(b => ({ r: b.r / b.count, g: b.g / b.count, b: b.b / b.count }));

  const picked: Array<{ r: number; g: number; b: number }> = [];
  for (const c of sortedColors) {
    if (picked.length >= 5) break;
    const tooClose = picked.some(p => Math.hypot(p.r - c.r, p.g - c.g, p.b - c.b) < 52);
    if (!tooClose) picked.push(c);
  }
  const fallbackPalette = ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F'];
  const palette = picked.map(c => rgbToHex(c.r, c.g, c.b));
  while (palette.length < 5) {
    palette.push(fallbackPalette[palette.length]);
  }

  return {
    dataUrl,
    width,
    height,
    signature: {
      aspectRatio: Number((width / height).toFixed(3)),
      densityGrid,
      palette,
      estimatedCols,
      estimatedRows,
    },
  };
}

// ── 2. 原生可编辑 .drawio（diagrams.net XML）导出 ────────────────────────────

export function svgToDataUri(svgMarkup: string): string {
  const bytes = new TextEncoder().encode(svgMarkup);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

export async function resolveImageDataUri(src: string): Promise<string> {
  if (!src || src.startsWith('data:')) return src;
  try {
    const resp = await fetch(src);
    if (!resp.ok) return src;
    const blob = await resp.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || src));
      reader.onerror = () => reject(new Error('read failed'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return src;
  }
}

export async function buildDrawioXml(artboard: ArtboardConfig, items: CanvasItem[]): Promise<string> {
  const ordered = [...items].filter(i => !i.hidden).sort((a, b) => a.zIndex - b.zIndex);
  const cells: string[] = [
    '<mxCell id="0"/>',
    '<mxCell id="1" parent="0"/>',
  ];

  let nextId = 2;
  for (const item of ordered) {
    const cid = String(nextId++);
    const rot = item.rotation ? `rotation=${Math.round(item.rotation)};` : '';
    const op = item.opacity < 1 ? `opacity=${Math.round(item.opacity * 100)};` : '';

    if (item.kind === 'text') {
      const t = item as CanvasTextItem;
      const bold = t.fontWeight === 'bold' ? 'fontStyle=1;' : '';
      const bg = t.backgroundColor && t.backgroundColor !== 'transparent'
        ? `fillColor=${t.backgroundColor};`
        : 'fillColor=none;';
      const style = `text;html=0;strokeColor=none;${bg}align=${t.align || 'left'};verticalAlign=top;whiteSpace=wrap;rounded=0;fontSize=${Math.round(t.fontSize)};fontColor=${t.color};fontFamily=Arial;${bold}${rot}${op}`;
      cells.push(
        `<mxCell id="${cid}" value="${escapeXml(t.text)}" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(t.x)}" y="${Math.round(t.y)}" width="${Math.round(t.width)}" height="${Math.round(t.height)}" as="geometry"/></mxCell>`,
      );
      continue;
    }

    if (item.kind === 'shape') {
      const s = item as CanvasShapeItem;
      const baseShape = s.variant === 'ellipse'
        ? 'ellipse;'
        : s.variant === 'pill'
          ? 'rounded=1;arcSize=50;'
          : s.variant === 'rounded' || s.variant === 'dashed-box'
            ? 'rounded=1;arcSize=12;'
            : 'rounded=0;';
      const dashed = s.variant === 'dashed-box' || Boolean(s.strokeDasharray) ? 'dashed=1;' : '';
      const fill = !s.fill || s.fill === 'transparent' || s.fill === 'none' ? 'fillColor=none;' : `fillColor=${s.fill};`;
      const style = `${baseShape}whiteSpace=wrap;html=0;${fill}strokeColor=${s.stroke || '#334155'};strokeWidth=${s.strokeWidth || 1.5};fontColor=${s.labelColor || '#0F172A'};fontSize=${Math.round(s.fontSize || 13)};fontFamily=Arial;${dashed}${rot}${op}`;
      cells.push(
        `<mxCell id="${cid}" value="${escapeXml(s.label || '')}" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(s.x)}" y="${Math.round(s.y)}" width="${Math.round(s.width)}" height="${Math.round(s.height)}" as="geometry"/></mxCell>`,
      );
      continue;
    }

    if (item.kind === 'arrow') {
      const a = item as CanvasArrowItem;
      const endArrow = a.headStyle === 'tbar' ? 'dash' : a.headStyle === 'none' ? 'none' : 'block';
      const startArrow = a.headStyle === 'double' ? 'block' : 'none';
      const dashed = a.dashed ? 'dashed=1;' : '';
      const style = `endArrow=${endArrow};startArrow=${startArrow};endFill=1;strokeColor=${a.stroke || '#0F172A'};strokeWidth=${a.strokeWidth || 2};${dashed}${op}`;
      cells.push(
        `<mxCell id="${cid}" value="${escapeXml(a.label || '')}" style="${style}" edge="1" parent="1"><mxGeometry relative="1" as="geometry"><mxPoint x="${Math.round(a.x1)}" y="${Math.round(a.y1)}" as="sourcePoint"/><mxPoint x="${Math.round(a.x2)}" y="${Math.round(a.y2)}" as="targetPoint"/></mxGeometry></mxCell>`,
      );
      continue;
    }

    if (item.kind === 'icon') {
      const ic = item as CanvasIconItem;
      const iconDef = getBioIcon(ic.iconId);
      if (iconDef) {
        const inner = iconDef.buildInner(
          ic.color || iconDef.defaultColor,
          ic.secondaryColor || iconDef.defaultSecondary,
        );
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${iconDef.viewBox}">${inner}</svg>`;
        const uri = svgToDataUri(svg);
        const style = `shape=image;verticalLabelPosition=bottom;verticalAlign=top;imageAspect=0;aspect=fixed;image=${uri};${rot}${op}`;
        cells.push(
          `<mxCell id="${cid}" value="${escapeXml(ic.label || '')}" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(ic.x)}" y="${Math.round(ic.y)}" width="${Math.round(ic.width)}" height="${Math.round(ic.height)}" as="geometry"/></mxCell>`,
        );
      }
      continue;
    }

    if (item.kind === 'svg') {
      const sv = item as CanvasSvgItem;
      const uri = svgToDataUri(sv.svgMarkup);
      const style = `shape=image;imageAspect=0;image=${uri};${rot}${op}`;
      cells.push(
        `<mxCell id="${cid}" value="" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(sv.x)}" y="${Math.round(sv.y)}" width="${Math.round(sv.width)}" height="${Math.round(sv.height)}" as="geometry"/></mxCell>`,
      );
      continue;
    }

    if (item.kind === 'image') {
      const im = item as CanvasImageItem;
      const uri = im.svgMarkup ? svgToDataUri(im.svgMarkup) : await resolveImageDataUri(im.src);
      const style = `shape=image;imageAspect=0;image=${uri};${rot}${op}`;
      cells.push(
        `<mxCell id="${cid}" value="" style="${style}" vertex="1" parent="1"><mxGeometry x="${Math.round(im.x)}" y="${Math.round(im.y)}" width="${Math.round(im.width)}" height="${Math.round(im.height)}" as="geometry"/></mxCell>`,
      );
    }
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<mxfile host="TRACE Lab Composite Studio" modified="${new Date().toISOString()}" version="1.0">
  <diagram id="trace-figure-1" name="${escapeXml(artboard.label || 'TRACE Figure')}">
    <mxGraphModel dx="0" dy="0" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="${Math.round(artboard.width)}" pageHeight="${Math.round(artboard.height)}" background="${escapeXml(artboard.background || '#FFFFFF')}">
      <root>
        ${cells.join('\n        ')}
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`;
}

export async function exportCanvasToDrawio(
  artboard: ArtboardConfig,
  items: CanvasItem[],
  filename = 'trace-composite.drawio',
): Promise<void> {
  const xml = await buildDrawioXml(artboard, items);
  triggerDownload(new Blob([xml], { type: 'application/xml;charset=utf-8' }), filename);
}

// ── 3. 零依赖原生可编辑 .pptx（PowerPoint OOXML ZIP）导出 ───────────────────

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
  }
  return (c ^ 0xFFFFFFFF) >>> 0;
}

/** 轻量无依赖标准 ZIP（STORE 模式）打包器，生成 100% 合规的 .pptx 归档字节流 */
export function buildZipArchive(entries: Array<{ name: string; data: Uint8Array | string }>): Uint8Array {
  const encoder = new TextEncoder();
  const prepared = entries.map(entry => {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
    return { nameBytes, dataBytes, crc: crc32(dataBytes) };
  });

  let localSize = 0;
  let centralSize = 0;
  for (const p of prepared) {
    localSize += 30 + p.nameBytes.length + p.dataBytes.length;
    centralSize += 46 + p.nameBytes.length;
  }
  const out = new Uint8Array(localSize + centralSize + 22);
  const view = new DataView(out.buffer);
  let offset = 0;
  const offsets: number[] = [];

  for (const p of prepared) {
    offsets.push(offset);
    view.setUint32(offset, 0x04034B50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // version needed
    view.setUint16(offset + 6, 0x0800, true); // UTF-8 filename flag
    view.setUint16(offset + 8, 0, true); // compression method: store
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint32(offset + 14, p.crc, true);
    view.setUint32(offset + 18, p.dataBytes.length, true);
    view.setUint32(offset + 22, p.dataBytes.length, true);
    view.setUint16(offset + 26, p.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);
    out.set(p.nameBytes, offset + 30);
    out.set(p.dataBytes, offset + 30 + p.nameBytes.length);
    offset += 30 + p.nameBytes.length + p.dataBytes.length;
  }

  const centralStart = offset;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    view.setUint32(offset, 0x02014B50, true); // Central directory signature
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    view.setUint16(offset + 8, 0x0800, true);
    view.setUint16(offset + 10, 0, true);
    view.setUint16(offset + 12, 0, true);
    view.setUint16(offset + 14, 0, true);
    view.setUint32(offset + 16, p.crc, true);
    view.setUint32(offset + 20, p.dataBytes.length, true);
    view.setUint32(offset + 24, p.dataBytes.length, true);
    view.setUint16(offset + 28, p.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    view.setUint32(offset + 42, offsets[i], true);
    out.set(p.nameBytes, offset + 46);
    offset += 46 + p.nameBytes.length;
  }

  view.setUint32(offset, 0x06054B50, true); // End of central directory
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralSize, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true);
  return out;
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** 将 SVG 字符串或图像 URL 栅格化为高分辨率 PNG 字节（便于所有版本 PowerPoint/WPS 无损打开嵌入子图） */
async function rasterizeToPngBytes(
  source: { svgMarkup?: string; imageUrl?: string },
  width: number,
  height: number,
): Promise<Uint8Array | null> {
  if (typeof document === 'undefined') {
    // 非浏览器环境（如单元测试）：若已有 data:image/png 直接解出
    if (source.imageUrl?.startsWith('data:image/png;base64,')) {
      return base64ToUint8Array(source.imageUrl.split(',')[1]);
    }
    return null;
  }

  // 若本身已是 PNG data URI，直接提取原始字节
  if (!source.svgMarkup && source.imageUrl?.startsWith('data:image/png;base64,')) {
    return base64ToUint8Array(source.imageUrl.split(',')[1]);
  }

  try {
    const srcUri = source.svgMarkup
      ? svgToDataUri(source.svgMarkup)
      : await resolveImageDataUri(source.imageUrl || '');
    if (!srcUri) return null;

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image load failed'));
      el.src = srcUri;
    });

    const scale = 2;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(16, Math.round(width * scale));
    canvas.height = Math.max(16, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const pngDataUrl = canvas.toDataURL('image/png');
    return base64ToUint8Array(pngDataUrl.split(',')[1]);
  } catch {
    return null;
  }
}

/** 生成原生可编辑 PowerPoint .pptx 字节流（文本框、矩形/椭圆、箭头均可直接在 PPT 中编辑） */
export async function buildPptxBytes(
  artboard: ArtboardConfig,
  items: CanvasItem[],
): Promise<Uint8Array> {
  // 固定页面宽度 13.333 英寸（12192000 EMU），按画板纵横比自动计算页面高度
  const slideCx = 12_192_000;
  const aspect = Math.max(0.4, Math.min(2.6, artboard.width / Math.max(1, artboard.height)));
  const slideCy = Math.round(slideCx / aspect);
  const scaleX = slideCx / Math.max(1, artboard.width);
  const scaleY = slideCy / Math.max(1, artboard.height);
  const toEmuX = (v: number) => Math.round(v * scaleX);
  const toEmuY = (v: number) => Math.round(v * scaleY);
  const ptScale = (slideCx / 914400) * 72 / Math.max(1, artboard.width); // canvas px -> PPT pt

  const ordered = [...items].filter(i => !i.hidden).sort((a, b) => a.zIndex - b.zIndex);
  const shapesXml: string[] = [];
  const slideRels: Array<{ id: string; target: string }> = [];
  const mediaFiles: Array<{ name: string; data: Uint8Array }> = [];

  let shapeId = 2;
  let mediaIdx = 1;

  for (const item of ordered) {
    const id = shapeId++;
    const rotAttr = item.rotation ? ` rot="${Math.round(item.rotation * 60000)}"` : '';

    if (item.kind === 'text') {
      const t = item as CanvasTextItem;
      const fontPt100 = Math.max(600, Math.round(t.fontSize * ptScale * 100));
      const algn = t.align === 'center' ? 'ctr' : t.align === 'right' ? 'r' : 'l';
      const fillXml = t.backgroundColor && t.backgroundColor !== 'transparent'
        ? `<a:solidFill><a:srgbClr val="${stripHashHex(t.backgroundColor, 'FFFFFF')}"/></a:solidFill>`
        : '<a:noFill/>';
      const lines = (t.text || '').split('\n');
      const paras = lines.map(line =>
        `<a:p><a:pPr algn="${algn}"/><a:r><a:rPr lang="zh-CN" sz="${fontPt100}" b="${t.fontWeight === 'bold' ? '1' : '0'}" i="${t.fontStyle === 'italic' ? '1' : '0'}" dirty="0"><a:solidFill><a:srgbClr val="${stripHashHex(t.color, '0F172A')}"/></a:solidFill><a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/></a:rPr><a:t>${escapeXml(line)}</a:t></a:r></a:p>`,
      ).join('');
      shapesXml.push(`<p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(t.name || `Text ${id}`)}"/>
          <p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${toEmuX(t.x)}" y="${toEmuY(t.y)}"/><a:ext cx="${Math.max(120000, toEmuX(t.width))}" cy="${Math.max(90000, toEmuY(t.height))}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          ${fillXml}<a:ln><a:noFill/></a:ln>
        </p:spPr>
        <p:txBody><a:bodyPr wrap="square" lIns="18000" tIns="12000" rIns="18000" bIns="12000"/><a:lstStyle/>${paras}</p:txBody>
      </p:sp>`);
      continue;
    }

    if (item.kind === 'shape') {
      const s = item as CanvasShapeItem;
      const prst = s.variant === 'ellipse'
        ? 'ellipse'
        : s.variant === 'rounded' || s.variant === 'dashed-box' || s.variant === 'pill'
          ? 'roundRect'
          : 'rect';
      const fillXml = !s.fill || s.fill === 'transparent' || s.fill === 'none'
        ? '<a:noFill/>'
        : `<a:solidFill><a:srgbClr val="${stripHashHex(s.fill, 'F8FAFC')}"/></a:solidFill>`;
      const strokeW = Math.max(6350, Math.round((s.strokeWidth || 1.5) * 12700));
      const dashXml = s.variant === 'dashed-box' || Boolean(s.strokeDasharray) ? '<a:prstDash val="dash"/>' : '';
      const labelXml = s.label
        ? `<p:txBody><a:bodyPr anchor="ctr" wrap="square"/><a:lstStyle/><a:p><a:pPr algn="ctr"/><a:r><a:rPr lang="zh-CN" sz="1100" dirty="0"><a:solidFill><a:srgbClr val="${stripHashHex(s.labelColor, '0F172A')}"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>${escapeXml(s.label)}</a:t></a:r></a:p></p:txBody>`
        : '<p:txBody><a:bodyPr/><a:lstStyle/><a:p/></p:txBody>';
      shapesXml.push(`<p:sp>
        <p:nvSpPr><p:cNvPr id="${id}" name="${escapeXml(s.name || `Shape ${id}`)}"/>
          <p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${toEmuX(s.x)}" y="${toEmuY(s.y)}"/><a:ext cx="${Math.max(50000, toEmuX(s.width))}" cy="${Math.max(50000, toEmuY(s.height))}"/></a:xfrm>
          <a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>
          ${fillXml}
          <a:ln w="${strokeW}"><a:solidFill><a:srgbClr val="${stripHashHex(s.stroke, '334155')}"/></a:solidFill>${dashXml}</a:ln>
        </p:spPr>
        ${labelXml}
      </p:sp>`);
      continue;
    }

    if (item.kind === 'arrow') {
      const a = item as CanvasArrowItem;
      const minX = Math.min(a.x1, a.x2);
      const minY = Math.min(a.y1, a.y2);
      const cx = Math.max(10000, toEmuX(Math.abs(a.x2 - a.x1)));
      const cy = Math.max(10000, toEmuY(Math.abs(a.y2 - a.y1)));
      const flipH = a.x2 < a.x1 ? ' flipH="1"' : '';
      const flipV = a.y2 < a.y1 ? ' flipV="1"' : '';
      const strokeW = Math.max(9525, Math.round((a.strokeWidth || 2) * 12700));
      const dashXml = a.dashed ? '<a:prstDash val="dash"/>' : '';
      const tailEnd = a.headStyle === 'none' ? '' : a.headStyle === 'tbar' ? '<a:tailEnd type="diamond" w="med" len="med"/>' : '<a:tailEnd type="triangle" w="med" len="med"/>';
      const headEnd = a.headStyle === 'double' ? '<a:headEnd type="triangle" w="med" len="med"/>' : '';
      shapesXml.push(`<p:cxnSp>
        <p:nvCxnSpPr><p:cNvPr id="${id}" name="${escapeXml(a.name || `Arrow ${id}`)}"/>
          <p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr>
        <p:spPr>
          <a:xfrm${flipH}${flipV}><a:off x="${toEmuX(minX)}" y="${toEmuY(minY)}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>
          <a:prstGeom prst="line"><a:avLst/></a:prstGeom>
          <a:ln w="${strokeW}"><a:solidFill><a:srgbClr val="${stripHashHex(a.stroke, '0F172A')}"/></a:solidFill>${dashXml}${headEnd}${tailEnd}</a:ln>
        </p:spPr>
      </p:cxnSp>`);
      continue;
    }

    // SVG / Image / BioIcon -> 高清 PNG 嵌入幻灯片图片对象（独立图层，PPT 中可自由移动缩放）
    let pngBytes: Uint8Array | null = null;
    if (item.kind === 'svg') {
      pngBytes = await rasterizeToPngBytes({ svgMarkup: (item as CanvasSvgItem).svgMarkup }, item.width, item.height);
    } else if (item.kind === 'image') {
      const im = item as CanvasImageItem;
      pngBytes = await rasterizeToPngBytes({ svgMarkup: im.svgMarkup, imageUrl: im.src }, item.width, item.height);
    } else if (item.kind === 'icon') {
      const ic = item as CanvasIconItem;
      const def = getBioIcon(ic.iconId);
      if (def) {
        const inner = def.buildInner(ic.color || def.defaultColor, ic.secondaryColor || def.defaultSecondary);
        pngBytes = await rasterizeToPngBytes({ svgMarkup: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${def.viewBox}">${inner}</svg>` }, item.width, item.height);
      }
    }

    if (pngBytes) {
      const idx = mediaIdx++;
      const rId = `rIdImg${idx}`;
      const filename = `image${idx}.png`;
      mediaFiles.push({ name: `ppt/media/${filename}`, data: pngBytes });
      slideRels.push({ id: rId, target: `../media/${filename}` });
      shapesXml.push(`<p:pic>
        <p:nvPicPr><p:cNvPr id="${id}" name="${escapeXml(item.name || `Graphic ${id}`)}"/>
          <p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>
        <p:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>
        <p:spPr>
          <a:xfrm${rotAttr}><a:off x="${toEmuX(item.x)}" y="${toEmuY(item.y)}"/><a:ext cx="${Math.max(50000, toEmuX(item.width))}" cy="${Math.max(50000, toEmuY(item.height))}"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
        </p:spPr>
      </p:pic>`);
    }
  }

  const bgHex = stripHashHex(artboard.background, 'FFFFFF');

  const slideXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${shapesXml.join('\n      ')}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;

  const slideRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  ${slideRels.map(r => `<Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${r.target}"/>`).join('\n  ')}
</Relationships>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Default Extension="png" ContentType="image/png"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  <Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>
  <Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>
  <Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>
  <Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`;

  const presentationXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>
  <p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst>
  <p:sldSz cx="${slideCx}" cy="${slideCy}"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`;

  const presentationRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>
</Relationships>`;

  const slideLayoutXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">
  <p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

  const slideLayoutRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>
</Relationships>`;

  const slideMasterXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst>
</p:sldMaster>`;

  const slideMasterRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>
</Relationships>`;

  const themeXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="TRACE Lab Theme">
  <a:themeElements>
    <a:clrScheme name="TRACE"><a:dk1><a:srgbClr val="0F172A"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="334155"/></a:dk2><a:lt2><a:srgbClr val="F8FAFC"/></a:lt2><a:accent1><a:srgbClr val="3C5488"/></a:accent1><a:accent2><a:srgbClr val="E64B35"/></a:accent2><a:accent3><a:srgbClr val="00A087"/></a:accent3><a:accent4><a:srgbClr val="4DBBD5"/></a:accent4><a:accent5><a:srgbClr val="F39B7F"/></a:accent5><a:accent6><a:srgbClr val="8491B4"/></a:accent6><a:hlink><a:srgbClr val="0284C7"/></a:hlink><a:folHlink><a:srgbClr val="6366F1"/></a:folHlink></a:clrScheme>
    <a:fontScheme name="Arial"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="Microsoft YaHei"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme>
    <a:fmtScheme name="Default"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
  </a:themeElements>
</a:theme>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'ppt/presentation.xml', data: presentationXml },
    { name: 'ppt/_rels/presentation.xml.rels', data: presentationRelsXml },
    { name: 'ppt/slides/slide1.xml', data: slideXml },
    { name: 'ppt/slides/_rels/slide1.xml.rels', data: slideRelsXml },
    { name: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml },
    { name: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRelsXml },
    { name: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
    { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRelsXml },
    { name: 'ppt/theme/theme1.xml', data: themeXml },
    ...mediaFiles,
  ]);
}

export async function exportCanvasToPptx(
  artboard: ArtboardConfig,
  items: CanvasItem[],
  filename = 'trace-composite.pptx',
): Promise<void> {
  const bytes = await buildPptxBytes(artboard, items);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  triggerDownload(
    new Blob([copy], {
      type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    }),
    filename,
  );
}
