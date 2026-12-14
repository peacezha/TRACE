import type {
  ArtboardConfig,
  CanvasArrowItem,
  CanvasIconItem,
  CanvasImageItem,
  CanvasItem,
  CanvasOperation,
  CanvasShapeItem,
  CanvasSvgItem,
  CanvasTextItem,
} from '@/shared/figureStudio';
import { getBioIcon } from './bioIcons';

function escapeXml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** 将服务端或 AI 工具返回的增量画板指令（CanvasOperation[]）应用到画板组件列表。 */
export function applyCanvasOperations(
  currentItems: CanvasItem[],
  operations: CanvasOperation[],
  currentArtboard?: ArtboardConfig,
): { items: CanvasItem[]; artboard?: ArtboardConfig; addedIds: string[] } {
  let items = [...currentItems];
  let artboard = currentArtboard ? { ...currentArtboard } : undefined;
  const addedIds: string[] = [];

  for (const op of operations) {
    if (op.op === 'set_artboard') {
      artboard = artboard
        ? { ...artboard, ...op.artboard }
        : ({
            presetId: op.artboard.presetId || 'custom',
            label: op.artboard.label || '自定义画板',
            width: op.artboard.width || 1200,
            height: op.artboard.height || 675,
            background: op.artboard.background || '#FFFFFF',
            dpi: op.artboard.dpi || 300,
          });
      continue;
    }

    if (op.op === 'add_items') {
      if (op.replaceBoard) {
        items = [];
      }
      const maxZ = items.reduce((m, item) => Math.max(m, item.zIndex || 0), 0);
      const existingIds = new Set(items.map(i => i.id));
      op.items.forEach((raw, idx) => {
        let nextId = raw.id || `item-${Date.now().toString(36)}-${idx}`;
        while (existingIds.has(nextId)) {
          nextId = `${nextId}-${idx + 1}`;
        }
        existingIds.add(nextId);
        const normalized: CanvasItem = {
          ...raw,
          id: nextId,
          zIndex: typeof raw.zIndex === 'number' && !op.replaceBoard ? Math.max(raw.zIndex, maxZ + idx + 1) : (raw.zIndex || idx + 1),
        };
        items.push(normalized);
        addedIds.push(nextId);
      });
      continue;
    }

    if (op.op === 'update_item') {
      items = items.map(item => {
        if (item.id !== op.id) return item;
        const merged = { ...item, ...op.patch } as CanvasItem;
        if (merged.kind === 'arrow') {
          const minX = Math.min(merged.x1, merged.x2);
          const minY = Math.min(merged.y1, merged.y2);
          merged.x = minX;
          merged.y = minY;
          merged.width = Math.max(24, Math.abs(merged.x2 - merged.x1));
          merged.height = Math.max(24, Math.abs(merged.y2 - merged.y1));
        }
        return merged;
      });
      continue;
    }

    if (op.op === 'remove_items') {
      const drop = new Set(op.ids);
      items = items.filter(item => !drop.has(item.id));
    }
  }

  return { items, artboard, addedIds };
}

export type AlignMode = 'left' | 'center-x' | 'right' | 'top' | 'center-y' | 'bottom' | 'distribute-h' | 'distribute-v';

export function alignSelectedItems(
  items: CanvasItem[],
  selectedIds: string[],
  mode: AlignMode,
): CanvasItem[] {
  const targets = items.filter(i => selectedIds.includes(i.id) && !i.locked);
  if (targets.length < 2) return items;

  const updates = new Map<string, { dx: number; dy: number }>();
  const minX = Math.min(...targets.map(i => i.x));
  const maxX = Math.max(...targets.map(i => i.x + i.width));
  const minY = Math.min(...targets.map(i => i.y));
  const maxY = Math.max(...targets.map(i => i.y + i.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (mode === 'left') {
    targets.forEach(t => updates.set(t.id, { dx: minX - t.x, dy: 0 }));
  } else if (mode === 'right') {
    targets.forEach(t => updates.set(t.id, { dx: maxX - (t.x + t.width), dy: 0 }));
  } else if (mode === 'center-x') {
    targets.forEach(t => updates.set(t.id, { dx: midX - (t.x + t.width / 2), dy: 0 }));
  } else if (mode === 'top') {
    targets.forEach(t => updates.set(t.id, { dx: 0, dy: minY - t.y }));
  } else if (mode === 'bottom') {
    targets.forEach(t => updates.set(t.id, { dx: 0, dy: maxY - (t.y + t.height) }));
  } else if (mode === 'center-y') {
    targets.forEach(t => updates.set(t.id, { dx: 0, dy: midY - (t.y + t.height / 2) }));
  } else if (mode === 'distribute-h' && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.x - b.x);
    const totalWidth = sorted.reduce((s, t) => s + t.width, 0);
    const span = (sorted[sorted.length - 1].x + sorted[sorted.length - 1].width) - sorted[0].x;
    const gap = (span - totalWidth) / (sorted.length - 1);
    let cursor = sorted[0].x;
    sorted.forEach(t => {
      updates.set(t.id, { dx: cursor - t.x, dy: 0 });
      cursor += t.width + gap;
    });
  } else if (mode === 'distribute-v' && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.y - b.y);
    const totalHeight = sorted.reduce((s, t) => s + t.height, 0);
    const span = (sorted[sorted.length - 1].y + sorted[sorted.length - 1].height) - sorted[0].y;
    const gap = (span - totalHeight) / (sorted.length - 1);
    let cursor = sorted[0].y;
    sorted.forEach(t => {
      updates.set(t.id, { dx: 0, dy: cursor - t.y });
      cursor += t.height + gap;
    });
  }

  return items.map(item => {
    const delta = updates.get(item.id);
    if (!delta) return item;
    if (item.kind === 'arrow') {
      return {
        ...item,
        x: Math.round(item.x + delta.dx),
        y: Math.round(item.y + delta.dy),
        x1: Math.round(item.x1 + delta.dx),
        y1: Math.round(item.y1 + delta.dy),
        x2: Math.round(item.x2 + delta.dx),
        y2: Math.round(item.y2 + delta.dy),
      };
    }
    return {
      ...item,
      x: Math.round(item.x + delta.dx),
      y: Math.round(item.y + delta.dy),
    };
  });
}

/** 从独立 SVG 图层中提取主填充色与主描边色，用于画板属性条初始化颜色选择器。 */
export function extractPrimarySvgColors(svgMarkup: string): { fill: string; stroke: string } {
  const body = String(svgMarkup || '').replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, '');
  const hexOf = (raw?: string): string | null => {
    if (!raw) return null;
    const s = raw.trim().toLowerCase();
    if (!s || s === 'none' || s === 'transparent' || s === 'inherit' || s === '#fff' || s === '#ffffff' || s === 'white') return null;
    if (/^#[0-9a-f]{6}$/i.test(s)) return s;
    if (/^#[0-9a-f]{3}$/i.test(s)) {
      return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
    }
    const rgb = s.match(/^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/);
    if (rgb) {
      const h = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
      return `#${h(rgb[1])}${h(rgb[2])}${h(rgb[3])}`;
    }
    return null;
  };
  let fill = '#3C5488';
  let stroke = '#1E293B';
  for (const m of body.matchAll(/(?:fill\s*:\s*([^;"']+)|\bfill\s*=\s*["']([^"']+)["'])/gi)) {
    const found = hexOf(m[1] || m[2]);
    if (found) { fill = found; break; }
  }
  for (const m of body.matchAll(/(?:stroke\s*:\s*([^;"']+)|\bstroke\s*=\s*["']([^"']+)["'])/gi)) {
    const found = hexOf(m[1] || m[2]);
    if (found) { stroke = found; break; }
  }
  return { fill, stroke };
}

/** 修改单个 SVG 图层的填充色或描边色（保留 <defs> 与 fill:none/stroke:none 语义，避免破坏空心轴线或裁剪路径）。 */
export function recolorSvgMarkup(
  svgMarkup: string,
  opts: { fill?: string; stroke?: string },
): string {
  const raw = String(svgMarkup || '');
  if (!raw || (!opts.fill && !opts.stroke)) return raw;

  // 保护 <defs>...</defs> 不被全局替换（仅在存在 .svglite 全局 stroke 样式时按需调整）
  const defsStash: string[] = [];
  let work = raw.replace(/<defs\b[^>]*>[\s\S]*?<\/defs>/gi, match => {
    let updatedDef = match;
    if (opts.stroke && /\.svglite\s+line/.test(updatedDef)) {
      updatedDef = updatedDef.replace(/(stroke\s*:\s*)#[0-9a-fA-F]{3,6}/g, `$1${opts.stroke}`);
    }
    const idx = defsStash.push(updatedDef) - 1;
    return `__TRACE_DEFS_${idx}__`;
  });

  if (opts.fill) {
    const c = opts.fill;
    let changed = false;
    work = work.replace(/(fill\s*:\s*)([^;"'}]+)/gi, (full, prefix, val) => {
      const v = String(val).trim().toLowerCase();
      if (v === 'none' || v === 'transparent' || v.startsWith('url(')) return full;
      changed = true;
      return `${prefix}${c}`;
    });
    work = work.replace(/(\bfill\s*=\s*)(["'])([^"']+)\2/gi, (full, prefix, q, val) => {
      const v = String(val).trim().toLowerCase();
      if (v === 'none' || v === 'transparent' || v.startsWith('url(')) return full;
      changed = true;
      return `${prefix}${q}${c}${q}`;
    });
    if (!changed) {
      work = work.replace(/<(path|rect|circle|ellipse|polygon|use)\b([^>]*?)(\/?)>/i, (full, tag, attrs, slash) => {
        if (/fill\s*:\s*none|fill\s*=\s*["']none["']/i.test(attrs)) return full;
        return `<${tag}${attrs} fill="${c}"${slash}>`;
      });
    }
  }

  if (opts.stroke) {
    const c = opts.stroke;
    let changed = false;
    work = work.replace(/(stroke\s*:\s*)([^;"'}]+)/gi, (full, prefix, val) => {
      const v = String(val).trim().toLowerCase();
      if (v === 'none' || v === 'transparent' || v.startsWith('url(')) return full;
      changed = true;
      return `${prefix}${c}`;
    });
    work = work.replace(/(\bstroke\s*=\s*)(["'])([^"']+)\2/gi, (full, prefix, q, val) => {
      const v = String(val).trim().toLowerCase();
      if (v === 'none' || v === 'transparent' || v.startsWith('url(')) return full;
      changed = true;
      return `${prefix}${q}${c}${q}`;
    });
    if (!changed) {
      work = work.replace(/<(path|rect|circle|ellipse|polygon|polyline|line|use)\b([^>]*?)(\/?)>/gi, (_full, tag, attrs, slash) => {
        return `<${tag}${attrs} stroke="${c}"${slash}>`;
      });
    }
  }

  return work.replace(/__TRACE_DEFS_(\d+)__/g, (_, i) => defsStash[Number(i)] || '');
}

/** 一键多子图网格排布（自动按 groupId 聚合精细拆分后的子图组，避免打散同组坐标轴/点/文字，并按需添加 A/B/C/D 角标）。 */
export function autoArrangePanels(
  items: CanvasItem[],
  artboard: ArtboardConfig,
  addPanelBadges = true,
): CanvasItem[] {
  const candidates = items
    .filter(i => !i.hidden && !i.locked)
    .sort((a, b) => a.zIndex - b.zIndex);

  // 将拥有相同 groupId 的精细图层聚合成一个完整子图单元；未分组的 image/svg 各自作为独立单元
  interface PanelUnit {
    key: string;
    members: CanvasItem[];
    minX: number;
    minY: number;
    width: number;
    height: number;
  }
  const units: PanelUnit[] = [];
  const grouped = new Map<string, CanvasItem[]>();
  const ungrouped: CanvasItem[] = [];

  for (const item of candidates) {
    if (item.groupId) {
      const arr = grouped.get(item.groupId) || [];
      arr.push(item);
      grouped.set(item.groupId, arr);
    } else if (item.kind === 'image' || item.kind === 'svg') {
      ungrouped.push(item);
    }
  }

  for (const [gid, members] of grouped.entries()) {
    const minX = Math.min(...members.map(m => m.x));
    const minY = Math.min(...members.map(m => m.y));
    const maxX = Math.max(...members.map(m => m.x + m.width));
    const maxY = Math.max(...members.map(m => m.y + m.height));
    units.push({ key: gid, members, minX, minY, width: Math.max(40, maxX - minX), height: Math.max(40, maxY - minY) });
  }
  for (const item of ungrouped) {
    units.push({ key: item.id, members: [item], minX: item.x, minY: item.y, width: item.width, height: item.height });
  }
  if (units.length === 0) return items;

  const cols = units.length === 1 ? 1 : units.length <= 4 ? 2 : 3;
  const rows = Math.ceil(units.length / cols);
  const padX = 40;
  const padY = 48;
  const gapX = 28;
  const gapY = 32;
  const cellW = Math.floor((artboard.width - padX * 2 - gapX * (cols - 1)) / cols);
  const cellH = Math.floor((artboard.height - padY * 2 - gapY * (rows - 1)) / rows);

  const memberPatches = new Map<string, Partial<CanvasItem>>();
  const badgeSpecs: Array<{ x: number; y: number; letter: string }> = [];

  units.forEach((unit, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cellX = padX + col * (cellW + gapX);
    const cellY = padY + row * (cellH + gapY);
    const letter = String.fromCharCode(65 + (idx % 26));
    badgeSpecs.push({ x: Math.max(8, cellX - 6), y: Math.max(8, cellY - 26), letter });

    if (unit.members.length === 1) {
      memberPatches.set(unit.members[0].id, { x: cellX, y: cellY, width: cellW, height: cellH, rotation: 0 });
    } else {
      const scale = Math.min(cellW / unit.width, cellH / unit.height, 1.35);
      const offsetX = cellX + (cellW - unit.width * scale) / 2;
      const offsetY = cellY + (cellH - unit.height * scale) / 2;
      for (const m of unit.members) {
        const nx = Math.round(offsetX + (m.x - unit.minX) * scale);
        const ny = Math.round(offsetY + (m.y - unit.minY) * scale);
        const nw = Math.max(12, Math.round(m.width * scale));
        const nh = Math.max(12, Math.round(m.height * scale));
        if (m.kind === 'text') {
          memberPatches.set(m.id, {
            x: nx,
            y: ny,
            width: nw,
            height: nh,
            fontSize: Math.max(8, Math.round(m.fontSize * scale)),
          } as Partial<CanvasTextItem>);
        } else {
          memberPatches.set(m.id, { x: nx, y: ny, width: nw, height: nh });
        }
      }
    }
  });

  const baseItems = addPanelBadges
    ? items.filter(i => !(i.kind === 'text' && i.isPanelBadge && i.id.startsWith('auto-badge-')))
    : items;

  const updated = baseItems.map(item => {
    const patch = memberPatches.get(item.id);
    return patch ? ({ ...item, ...patch } as CanvasItem) : item;
  });

  if (!addPanelBadges) return updated;

  const maxZ = updated.reduce((m, i) => Math.max(m, i.zIndex || 0), 0);
  const badges: CanvasTextItem[] = badgeSpecs.map((spec, idx) => ({
    id: `auto-badge-${spec.letter}-${idx}`,
    kind: 'text',
    name: `子图角标 ${spec.letter}`,
    x: spec.x,
    y: spec.y,
    width: 34,
    height: 28,
    rotation: 0,
    opacity: 1,
    zIndex: maxZ + idx + 1,
    text: spec.letter,
    fontSize: 22,
    fontWeight: 'bold',
    fontFamily: 'Arial, Helvetica, sans-serif',
    color: '#0F172A',
    align: 'left',
    isPanelBadge: true,
  }));

  return [...updated, ...badges];
}

async function fetchUrlAsDataUri(url: string): Promise<string> {
  if (url.startsWith('data:')) return url;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return url;
    const blob = await resp.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : url);
      reader.onerror = () => resolve(url);
      reader.readAsDataURL(blob);
    });
  } catch {
    return url;
  }
}

function stripOuterSvgTag(svgMarkup: string): { viewBox: string; inner: string } {
  const vbMatch = svgMarkup.match(/viewBox\s*=\s*["']([^"']+)["']/i);
  const wMatch = svgMarkup.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const hMatch = svgMarkup.match(/\bheight\s*=\s*["']([\d.]+)/i);
  const viewBox = vbMatch
    ? vbMatch[1]
    : `0 0 ${wMatch ? Number(wMatch[1]) || 400 : 400} ${hMatch ? Number(hMatch[1]) || 300 : 300}`;
  const inner = svgMarkup
    .replace(/^[\s\S]*?<svg[^>]*>/i, '')
    .replace(/<\/svg>\s*$/i, '');
  return { viewBox, inner };
}

function renderShapeToSvg(item: CanvasShapeItem): string {
  const { width: w, height: h, variant, fill, stroke, strokeWidth, strokeDasharray, label, labelColor, fontSize } = item;
  let body = '';
  if (variant === 'ellipse') {
    body = `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${Math.max(1, w / 2 - strokeWidth)}" ry="${Math.max(1, h / 2 - strokeWidth)}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}"${strokeDasharray ? ` stroke-dasharray="${escapeXml(strokeDasharray)}"` : ''}/>`;
  } else if (variant === 'membrane') {
    const step = 14;
    const dots: string[] = [];
    for (let x = 8; x <= w - 8; x += step) {
      dots.push(`<circle cx="${x}" cy="8" r="4.5" fill="${escapeXml(stroke)}"/>`);
      dots.push(`<line x1="${x - 1.5}" y1="12.5" x2="${x - 1.5}" y2="${h / 2 - 1}" stroke="${escapeXml(stroke)}" stroke-width="1.3" opacity="0.65"/>`);
      dots.push(`<line x1="${x + 1.5}" y1="12.5" x2="${x + 1.5}" y2="${h / 2 - 1}" stroke="${escapeXml(stroke)}" stroke-width="1.3" opacity="0.65"/>`);
      dots.push(`<circle cx="${x}" cy="${h - 8}" r="4.5" fill="${escapeXml(stroke)}"/>`);
      dots.push(`<line x1="${x - 1.5}" y1="${h - 12.5}" x2="${x - 1.5}" y2="${h / 2 + 1}" stroke="${escapeXml(stroke)}" stroke-width="1.3" opacity="0.65"/>`);
      dots.push(`<line x1="${x + 1.5}" y1="${h - 12.5}" x2="${x + 1.5}" y2="${h / 2 + 1}" stroke="${escapeXml(stroke)}" stroke-width="1.3" opacity="0.65"/>`);
    }
    body = `<rect x="0" y="6" width="${w}" height="${Math.max(4, h - 12)}" rx="4" fill="${escapeXml(fill)}" opacity="0.5"/>${dots.join('')}`;
  } else {
    const rx = variant === 'pill' ? h / 2 : variant === 'rounded' || variant === 'dashed-box' ? 12 : 2;
    const dash = variant === 'dashed-box' ? (strokeDasharray || '7 5') : strokeDasharray;
    body = `<rect x="${strokeWidth / 2}" y="${strokeWidth / 2}" width="${Math.max(1, w - strokeWidth)}" height="${Math.max(1, h - strokeWidth)}" rx="${rx}" fill="${escapeXml(fill)}" stroke="${escapeXml(stroke)}" stroke-width="${strokeWidth}"${dash ? ` stroke-dasharray="${escapeXml(dash)}"` : ''}/>`;
  }

  const labelMarkup = label
    ? `<text x="${w / 2}" y="${variant === 'dashed-box' ? 22 : h / 2 + (fontSize || 14) * 0.35}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="${fontSize || 14}" font-weight="600" fill="${escapeXml(labelColor || '#0F172A')}">${escapeXml(label)}</text>`
    : '';
  return `${body}${labelMarkup}`;
}

function renderTextToSvg(item: CanvasTextItem): string {
  const pad = item.padding ?? (item.backgroundColor ? 8 : 2);
  const bg = item.backgroundColor || item.borderColor
    ? `<rect x="0" y="0" width="${item.width}" height="${item.height}" rx="${item.borderRadius ?? 6}" fill="${escapeXml(item.backgroundColor || 'none')}"${item.borderColor ? ` stroke="${escapeXml(item.borderColor)}" stroke-width="1.4"` : ''}/>`
    : '';
  const lines = String(item.text || '').split('\n');
  const anchor = item.align === 'center' ? 'middle' : item.align === 'right' ? 'end' : 'start';
  const tx = item.align === 'center' ? item.width / 2 : item.align === 'right' ? item.width - pad : pad;
  const lineHeight = item.fontSize * 1.32;
  const startY = pad + item.fontSize * 0.92;
  const textEls = lines.map((line, i) => (
    `<text x="${tx}" y="${startY + i * lineHeight}" text-anchor="${anchor}" font-family="${escapeXml(item.fontFamily || 'Arial, Helvetica, sans-serif')}" font-size="${item.fontSize}" font-weight="${item.fontWeight}" font-style="${item.fontStyle || 'normal'}" fill="${escapeXml(item.color || '#0F172A')}">${escapeXml(line)}</text>`
  )).join('');
  return `${bg}${textEls}`;
}

function renderArrowToSvg(item: CanvasArrowItem, markerPrefix: string): { defs: string; body: string } {
  const { x1, y1, x2, y2, stroke, strokeWidth, dashed, curved, headStyle, label } = item;
  const color = escapeXml(stroke || '#1E293B');
  const endId = `${markerPrefix}-end`;
  const startId = `${markerPrefix}-start`;
  let defs = '';
  let markerEnd = '';
  let markerStart = '';

  if (headStyle === 'arrow' || headStyle === 'double') {
    defs += `<marker id="${endId}" viewBox="0 0 12 12" refX="10" refY="6" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M1,1.5 L11,6 L1,10.5 L3.2,6 Z" fill="${color}"/></marker>`;
    markerEnd = ` marker-end="url(#${endId})"`;
  } else if (headStyle === 'tbar') {
    defs += `<marker id="${endId}" viewBox="0 0 12 12" refX="8" refY="6" markerWidth="8" markerHeight="10" orient="auto"><line x1="8" y1="1" x2="8" y2="11" stroke="${color}" stroke-width="2.4" stroke-linecap="round"/></marker>`;
    markerEnd = ` marker-end="url(#${endId})"`;
  } else if (headStyle === 'dot') {
    defs += `<marker id="${endId}" viewBox="0 0 12 12" refX="6" refY="6" markerWidth="7" markerHeight="7" orient="auto"><circle cx="6" cy="6" r="4" fill="${color}"/></marker>`;
    markerEnd = ` marker-end="url(#${endId})"`;
  }

  if (headStyle === 'double') {
    defs += `<marker id="${startId}" viewBox="0 0 12 12" refX="2" refY="6" markerWidth="8" markerHeight="8" orient="auto"><path d="M11,1.5 L1,6 L11,10.5 L8.8,6 Z" fill="${color}"/></marker>`;
    markerStart = ` marker-start="url(#${startId})"`;
  }

  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const cx = mx - dy * 0.18;
  const cy = my + dx * 0.18;
  const pathD = curved
    ? `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`
    : `M ${x1} ${y1} L ${x2} ${y2}`;

  const labelX = curved ? (x1 + 2 * cx + x2) / 4 : mx;
  const labelY = (curved ? (y1 + 2 * cy + y2) / 4 : my) - 8;
  const labelEl = label
    ? `<text x="${labelX}" y="${labelY}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="600" fill="${color}">${escapeXml(label)}</text>`
    : '';

  const body = `<g opacity="${item.opacity ?? 1}"><path d="${pathD}" fill="none" stroke="${color}" stroke-width="${strokeWidth || 2.5}" stroke-linecap="round"${dashed ? ' stroke-dasharray="7 5"' : ''}${markerStart}${markerEnd}/>${labelEl}</g>`;
  return { defs, body };
}

/** 将整个科研画板合成为自包含、矢量可编辑的出版级 SVG（可直接导入 Illustrator / Inkscape / PPT）。 */
export async function exportCanvasToSvg(
  artboard: ArtboardConfig,
  items: CanvasItem[],
): Promise<string> {
  const visible = [...items]
    .filter(item => !item.hidden)
    .sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  const defsParts: string[] = [];
  const layers: string[] = [];

  for (let idx = 0; idx < visible.length; idx++) {
    const item = visible[idx];
    if (item.kind === 'arrow') {
      const { defs, body } = renderArrowToSvg(item, `arrow-${idx}`);
      if (defs) defsParts.push(defs);
      layers.push(body);
      continue;
    }

    const cx = item.x + item.width / 2;
    const cy = item.y + item.height / 2;
    const transform = item.rotation
      ? `translate(${item.x}, ${item.y}) rotate(${item.rotation}, ${item.width / 2}, ${item.height / 2})`
      : `translate(${item.x}, ${item.y})`;
    const opacity = item.opacity ?? 1;

    if (item.kind === 'svg') {
      const { viewBox, inner } = stripOuterSvgTag((item as CanvasSvgItem).svgMarkup);
      layers.push(
        `<g transform="${transform}" opacity="${opacity}" data-id="${escapeXml(item.id)}" data-center="${cx},${cy}">` +
        `<svg x="0" y="0" width="${item.width}" height="${item.height}" viewBox="${escapeXml(viewBox)}" preserveAspectRatio="xMidYMid meet">${inner}</svg></g>`,
      );
    } else if (item.kind === 'image') {
      const imgItem = item as CanvasImageItem;
      if (imgItem.svgMarkup) {
        const { viewBox, inner } = stripOuterSvgTag(imgItem.svgMarkup);
        layers.push(
          `<g transform="${transform}" opacity="${opacity}">` +
          `<svg x="0" y="0" width="${item.width}" height="${item.height}" viewBox="${escapeXml(viewBox)}" preserveAspectRatio="xMidYMid meet">${inner}</svg></g>`,
        );
      } else {
        const href = await fetchUrlAsDataUri(imgItem.src);
        layers.push(
          `<g transform="${transform}" opacity="${opacity}">` +
          `<image href="${escapeXml(href)}" x="0" y="0" width="${item.width}" height="${item.height}" preserveAspectRatio="${imgItem.preserveAspectRatio === false ? 'none' : 'xMidYMid meet'}"/></g>`,
        );
      }
    } else if (item.kind === 'shape') {
      layers.push(`<g transform="${transform}" opacity="${opacity}">${renderShapeToSvg(item)}</g>`);
    } else if (item.kind === 'text') {
      layers.push(`<g transform="${transform}" opacity="${opacity}">${renderTextToSvg(item)}</g>`);
    } else if (item.kind === 'icon') {
      const iconItem = item as CanvasIconItem;
      const def = getBioIcon(iconItem.iconId);
      const inner = def.buildInner(iconItem.color || def.defaultColor, iconItem.secondaryColor || def.defaultSecondary);
      const iconH = iconItem.label ? Math.max(24, item.height - 20) : item.height;
      const labelEl = iconItem.label
        ? `<text x="${item.width / 2}" y="${item.height - 4}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="12" font-weight="600" fill="#1E293B">${escapeXml(iconItem.label)}</text>`
        : '';
      layers.push(
        `<g transform="${transform}" opacity="${opacity}">` +
        `<svg x="0" y="0" width="${item.width}" height="${iconH}" viewBox="${def.viewBox}" preserveAspectRatio="xMidYMid meet">${inner}</svg>${labelEl}</g>`,
      );
    }
  }

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${artboard.width}" height="${artboard.height}" viewBox="0 0 ${artboard.width} ${artboard.height}">`,
    defsParts.length > 0 ? `<defs>${defsParts.join('')}</defs>` : '',
    `<rect x="0" y="0" width="${artboard.width}" height="${artboard.height}" fill="${escapeXml(artboard.background || '#FFFFFF')}"/>`,
    ...layers,
    `</svg>`,
  ].filter(Boolean).join('\n');
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportCanvasToPng(
  artboard: ArtboardConfig,
  items: CanvasItem[],
  filename: string,
  scale = 3,
): Promise<void> {
  const svgString = await exportCanvasToSvg(artboard, items);
  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('渲染高分辨率 PNG 失败，请改用矢量 SVG 导出。'));
      el.src = svgUrl;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(artboard.width * scale);
    canvas.height = Math.round(artboard.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法初始化浏览器画布上下文');
    ctx.fillStyle = artboard.background || '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, artboard.width, artboard.height);

    const pngBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!pngBlob) throw new Error('生成 PNG 图像失败');
    downloadBlob(filename.endsWith('.png') ? filename : `${filename}.png`, pngBlob);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
