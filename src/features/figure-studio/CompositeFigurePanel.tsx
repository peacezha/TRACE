import { useWorkflowLocale, useWorkflowText } from '../../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { SvgPreview } from './SvgPreview';
import {
  ArrowLeftRight,
  Bookmark,
  BookmarkCheck,
  Check,
  Download,
  FileCode2,
  FileImage,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Palette,
  Presentation,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  COMPOSITE_BLUEPRINTS,
  COMPOSITE_DISCIPLINE_LABELS,
  COMPOSITE_JOURNAL_PRESETS,
  COMPOSITE_ROLE_LABELS,
  CURATED_COMPOSITE_PALETTES,
  findSimilarBlueprints,
  formatPanelBadge,
  matchBlueprintsByImageSignature,
  renderBlueprintWireframeSvg,
  searchCompositeBlueprints,
  type BlueprintMatchResult,
  type CompositeBlueprint,
  type CompositeDiscipline,
  type CompositeSlotSpec,
  type CustomReferenceFigure,
  type PanelBadgeStyle,
} from '@/shared/compositeFigure';
import type {
  ArtboardConfig,
  CanvasArrowItem,
  CanvasIconItem,
  CanvasImageItem,
  CanvasItem,
  CanvasShapeItem,
  CanvasSvgItem,
  CanvasTextItem,
  FigureDataSource,
  JournalStyleId,
} from '@/shared/figureStudio';
import { uploadLocalFigureFile } from './api';
import { getBioIcon } from './bioIcons';
import { downloadBlob, exportCanvasToPng, exportCanvasToSvg } from './canvasExport';
import {
  analyzeReferenceImageFile,
  exportCanvasToDrawio,
  exportCanvasToPptx,
} from './editableExporters';

export interface CanvasPanelUnit {
  unitId: string;
  label: string;
  previewSrc?: string;
  previewSvg?: string;
  items: CanvasItem[];
  minX: number;
  minY: number;
  width: number;
  height: number;
}

export interface SlotBinding {
  kind: 'canvas-unit' | 'uploaded';
  label: string;
  unitId?: string;
  url?: string;
  svgMarkup?: string;
}

export interface CompositeAiBatchEvent {
  batchId: number;
  addedIds: string[];
  targetSlotId?: string | 'ALL';
}

export interface CompositeFigurePanelProps {
  projectName: string;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  items: CanvasItem[];
  dataSources: FigureDataSource[];
  latestAiBatch?: CompositeAiBatchEvent | null;
  onSyncToCanvas: (nextArtboard: ArtboardConfig, nextItems: CanvasItem[], nextStyle: JournalStyleId) => void;
  onPromptAiComposite: (prompt: string, targetSlotId?: string | 'ALL') => void;
}

function escapeXmlAttr(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractSvgViewBoxAndInner(markup: string): { viewBox: string; inner: string } | null {
  const raw = String(markup || '').trim();
  const open = raw.match(/<svg\b([^>]*)>/i);
  const closeIdx = raw.lastIndexOf('</svg>');
  if (!open || closeIdx < 0) return null;
  const attrs = open[1] || '';
  const vbMatch = attrs.match(/viewBox\s*=\s*["']([^"']+)["']/i);
  let viewBox = vbMatch ? vbMatch[1].trim() : '';
  if (!viewBox) {
    const wM = attrs.match(/\bwidth\s*=\s*["']([0-9.]+)/i);
    const hM = attrs.match(/\bheight\s*=\s*["']([0-9.]+)/i);
    if (wM && hM) viewBox = `0 0 ${wM[1]} ${hM[1]}`;
    else viewBox = '0 0 600 450';
  }
  const startIdx = (open.index ?? 0) + open[0].length;
  const inner = raw.slice(startIdx, closeIdx);
  return { viewBox, inner };
}

/** 将一个多图层 CanvasPanelUnit（含精细拆分后的全部 SVG/图像/文本/形状/箭头/生物图标）完整合成为自包含 SVG 预览，保证 AI 绘出的每一层都在组合图槽位里 100% 清晰可见。 */
export function renderCanvasUnitCompositeSvg(unit: CanvasPanelUnit): string {
  const pad = 8;
  const w = Math.max(60, Math.round(unit.width + pad * 2));
  const h = Math.max(50, Math.round(unit.height + pad * 2));
  const ordered = [...unit.items].filter(i => !i.hidden).sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  const layers = ordered.map((item, idx) => {
    const rx = Math.round(item.x - unit.minX + pad);
    const ry = Math.round(item.y - unit.minY + pad);
    const rw = Math.max(4, Math.round(item.width));
    const rh = Math.max(4, Math.round(item.height));
    const op = item.opacity < 1 ? ` opacity="${item.opacity}"` : '';
    const rot = item.rotation
      ? ` transform="rotate(${item.rotation} ${(rx + rw / 2).toFixed(1)} ${(ry + rh / 2).toFixed(1)})"`
      : '';

    if (item.kind === 'svg') {
      const sv = item as CanvasSvgItem;
      const parsed = extractSvgViewBoxAndInner(sv.svgMarkup);
      if (!parsed) return '';
      // 为不同子图层作用域化 <clipPath>/<linearGradient> ID，避免同槽多图层互相覆盖
      const prefix = `u${idx}_`;
      const scopedInner = parsed.inner
        .replace(/\bid="([^"]+)"/g, `id="${prefix}$1"`)
        .replace(/url\(#([^)]+)\)/g, `url(#${prefix}$1)`)
        .replace(/href="#([^"]+)"/g, `href="#${prefix}$1"`);
      return `<g${op}${rot}><svg x="${rx}" y="${ry}" width="${rw}" height="${rh}" viewBox="${escapeXmlAttr(parsed.viewBox)}" preserveAspectRatio="xMidYMid meet">${scopedInner}</svg></g>`;
    }

    if (item.kind === 'image') {
      const im = item as CanvasImageItem;
      if (im.svgMarkup) {
        const parsed = extractSvgViewBoxAndInner(im.svgMarkup);
        if (parsed) {
          return `<g${op}${rot}><svg x="${rx}" y="${ry}" width="${rw}" height="${rh}" viewBox="${escapeXmlAttr(parsed.viewBox)}" preserveAspectRatio="xMidYMid meet">${parsed.inner}</svg></g>`;
        }
      }
      return `<image x="${rx}" y="${ry}" width="${rw}" height="${rh}" href="${escapeXmlAttr(im.src)}" preserveAspectRatio="xMidYMid meet"${op}${rot}/>`;
    }

    if (item.kind === 'text') {
      const t = item as CanvasTextItem;
      const anchor = t.align === 'center' ? 'middle' : t.align === 'right' ? 'end' : 'start';
      const tx = t.align === 'center' ? rx + rw / 2 : t.align === 'right' ? rx + rw : rx;
      const lines = String(t.text || '').split('\n');
      const fs = Math.max(7, Math.round(t.fontSize || 12));
      const bg = t.backgroundColor && t.backgroundColor !== 'transparent'
        ? `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="${t.borderRadius || 2}" fill="${escapeXmlAttr(t.backgroundColor)}"/>`
        : '';
      const tspans = lines
        .map((line, li) => `<tspan x="${tx}" dy="${li === 0 ? fs : Math.round(fs * 1.25)}">${escapeXmlAttr(line)}</tspan>`)
        .join('');
      return `<g${op}${rot}>${bg}<text x="${tx}" y="${ry}" text-anchor="${anchor}" font-family="${escapeXmlAttr(t.fontFamily || 'Arial, sans-serif')}" font-size="${fs}" font-weight="${t.fontWeight || 'normal'}" font-style="${t.fontStyle || 'normal'}" fill="${escapeXmlAttr(t.color || '#0F172A')}">${tspans}</text></g>`;
    }

    if (item.kind === 'shape') {
      const s = item as CanvasShapeItem;
      const dash = s.variant === 'dashed-box' || s.strokeDasharray ? ` stroke-dasharray="${escapeXmlAttr(s.strokeDasharray || '5 4')}"` : '';
      const shapeEl = s.variant === 'ellipse'
        ? `<ellipse cx="${rx + rw / 2}" cy="${ry + rh / 2}" rx="${rw / 2}" ry="${rh / 2}" fill="${escapeXmlAttr(s.fill || 'none')}" stroke="${escapeXmlAttr(s.stroke || '#334155')}" stroke-width="${s.strokeWidth || 1.5}"${dash}/>`
        : `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" rx="${s.variant === 'pill' ? Math.round(rh / 2) : s.variant === 'rect' ? 0 : 8}" fill="${escapeXmlAttr(s.fill || 'none')}" stroke="${escapeXmlAttr(s.stroke || '#334155')}" stroke-width="${s.strokeWidth || 1.5}"${dash}/>`;
      const labelEl = s.label
        ? `<text x="${rx + rw / 2}" y="${ry + rh / 2 + 4}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${Math.max(9, Math.round(s.fontSize || 12))}" fill="${escapeXmlAttr(s.labelColor || '#0F172A')}">${escapeXmlAttr(s.label)}</text>`
        : '';
      return `<g${op}${rot}>${shapeEl}${labelEl}</g>`;
    }

    if (item.kind === 'arrow') {
      const a = item as CanvasArrowItem;
      const rawX1 = Number.isFinite(a.x1) ? a.x1 : a.x;
      const rawY1 = Number.isFinite(a.y1) ? a.y1 : a.y;
      const rawX2 = Number.isFinite(a.x2) ? a.x2 : a.x + a.width;
      const rawY2 = Number.isFinite(a.y2) ? a.y2 : a.y + a.height;
      const x1 = Math.round(rawX1 - unit.minX + pad);
      const y1 = Math.round(rawY1 - unit.minY + pad);
      const x2 = Math.round(rawX2 - unit.minX + pad);
      const y2 = Math.round(rawY2 - unit.minY + pad);
      const dash = a.dashed ? ' stroke-dasharray="5 4"' : '';
      const mid = `arr-mk-${idx}`;
      return `<g${op}><defs><marker id="${mid}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,1 L8,4 L0,7 Z" fill="${escapeXmlAttr(a.stroke || '#0F172A')}"/></marker></defs><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXmlAttr(a.stroke || '#0F172A')}" stroke-width="${a.strokeWidth || 2}"${dash}${a.headStyle !== 'none' ? ` marker-end="url(#${mid})"` : ''}/></g>`;
    }

    if (item.kind === 'icon') {
      const ic = item as CanvasIconItem;
      const def = getBioIcon(ic.iconId);
      if (!def) return '';
      const inner = def.buildInner(ic.color || def.defaultColor, ic.secondaryColor || def.defaultSecondary);
      return `<g${op}${rot}><svg x="${rx}" y="${ry}" width="${rw}" height="${rh}" viewBox="${escapeXmlAttr(def.viewBox)}">${inner}</svg></g>`;
    }

    return '';
  }).join('');

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet"><rect width="${w}" height="${h}" fill="#FFFFFF"/>${layers}</svg>`;
}

/** 从当前自由画板中识别可复用的独立子图单元（按 groupId 聚合精细拆分图层、独立 image/svg 项，以及未分组的矢量机制/流程示意组件） */
export function extractCanvasPanelUnits(items: CanvasItem[]): CanvasPanelUnit[] {
  const visible = items.filter(i => !i.hidden);
  const grouped = new Map<string, CanvasItem[]>();
  const standalone: CanvasItem[] = [];
  const schematicLeftovers: CanvasItem[] = [];

  for (const item of visible) {
    if (item.groupId) {
      const arr = grouped.get(item.groupId) || [];
      arr.push(item);
      grouped.set(item.groupId, arr);
    } else if (item.kind === 'image' || item.kind === 'svg') {
      standalone.push(item);
    } else if (!(item.kind === 'text' && (item as CanvasTextItem).isPanelBadge)) {
      schematicLeftovers.push(item);
    }
  }

  const units: CanvasPanelUnit[] = [];
  let idx = 1;
  for (const [gid, members] of grouped.entries()) {
    const minX = Math.min(...members.map(m => m.x));
    const minY = Math.min(...members.map(m => m.y));
    const maxX = Math.max(...members.map(m => m.x + m.width));
    const maxY = Math.max(...members.map(m => m.y + m.height));
    const firstImg = members.find(m => m.kind === 'image') as CanvasImageItem | undefined;
    const titleItem = members.find(m => m.kind === 'text' && !(m as CanvasTextItem).isPanelBadge) as CanvasTextItem | undefined;
    const unit: CanvasPanelUnit = {
      unitId: `group:${gid}`,
      label: titleItem?.text?.slice(0, 28) || firstImg?.name || members[0]?.name || `画板子图组 ${idx}`,
      items: members,
      minX,
      minY,
      width: Math.max(40, maxX - minX),
      height: Math.max(40, maxY - minY),
    };
    // 当该组只有单张位图且无额外图层时直接用位图 URL，否则合成为完整多图层矢量 SVG 预览
    if (members.length === 1 && firstImg && !firstImg.svgMarkup) {
      unit.previewSrc = firstImg.src;
    } else {
      unit.previewSvg = renderCanvasUnitCompositeSvg(unit);
    }
    units.push(unit);
    idx += 1;
  }

  for (const item of standalone) {
    const unit: CanvasPanelUnit = {
      unitId: `item:${item.id}`,
      label: item.name || `画板图像 ${idx}`,
      items: [item],
      minX: item.x,
      minY: item.y,
      width: Math.max(40, item.width),
      height: Math.max(40, item.height),
    };
    if (item.kind === 'image' && !(item as CanvasImageItem).svgMarkup) {
      unit.previewSrc = (item as CanvasImageItem).src;
    } else {
      unit.previewSvg = renderCanvasUnitCompositeSvg(unit);
    }
    units.push(unit);
    idx += 1;
  }

  // 若 AI 直接用 shape + arrow + icon + text 画了一张矢量机制图/流程图且未设 groupId，也自动识别为可绑定单元
  if (schematicLeftovers.length >= 2) {
    const minX = Math.min(...schematicLeftovers.map(m => m.x));
    const minY = Math.min(...schematicLeftovers.map(m => m.y));
    const maxX = Math.max(...schematicLeftovers.map(m => m.x + m.width));
    const maxY = Math.max(...schematicLeftovers.map(m => m.y + m.height));
    const titleText = schematicLeftovers.find(m => m.kind === 'text') as CanvasTextItem | undefined;
    const unit: CanvasPanelUnit = {
      unitId: `schematic:${schematicLeftovers.map(m => m.id).slice(0, 3).join('_')}`,
      label: titleText?.text?.slice(0, 24) || `矢量机制图 (${schematicLeftovers.length} 组件)`,
      items: schematicLeftovers,
      minX,
      minY,
      width: Math.max(60, maxX - minX),
      height: Math.max(50, maxY - minY),
    };
    unit.previewSvg = renderCanvasUnitCompositeSvg(unit);
    units.push(unit);
  }

  return units;
}

/** 将当前组合图配置与槽位绑定物化为完整可编辑 CanvasItem[]（支持自由画板微调与 SVG/PNG/PPTX/draw.io 导出） */
export function buildCompositeCanvasItems(params: {
  blueprint: CompositeBlueprint;
  slots: CompositeSlotSpec[];
  artboard: ArtboardConfig;
  badgeStyle: PanelBadgeStyle;
  gutter: number;
  palette: string[];
  figureTitle: string;
  bindings: Record<string, SlotBinding>;
  canvasUnits: CanvasPanelUnit[];
}): CanvasItem[] {
  const { slots, artboard, badgeStyle, gutter, palette, figureTitle, bindings, canvasUnits } = params;
  const padX = Math.max(24, Math.round(gutter * 1.4));
  const titleOffset = figureTitle.trim() ? 46 : 0;
  const padTop = Math.max(28, Math.round(gutter * 1.4)) + titleOffset;
  const padBottom = Math.max(24, Math.round(gutter * 1.2));
  const contentW = Math.max(200, artboard.width - padX * 2);
  const contentH = Math.max(160, artboard.height - padTop - padBottom);

  const out: CanvasItem[] = [];
  let z = 1;
  const unitMap = new Map(canvasUnits.map(u => [u.unitId, u]));

  if (figureTitle.trim()) {
    const titleItem: CanvasTextItem = {
      id: `comp-title-${Date.now().toString(36)}`,
      kind: 'text',
      name: '组合图主标题',
      x: padX,
      y: 14,
      width: contentW,
      height: 34,
      rotation: 0,
      opacity: 1,
      zIndex: z++,
      text: figureTitle.trim(),
      fontSize: 18,
      fontWeight: 'bold',
      fontFamily: 'Arial, Helvetica, sans-serif',
      color: '#0F172A',
      align: 'left',
    };
    out.push(titleItem);
  }

  slots.forEach((slot, idx) => {
    const halfGap = Math.round(gutter / 2);
    const sx = Math.round(padX + slot.x * contentW + (slot.x > 0.01 ? halfGap : 0));
    const sy = Math.round(padTop + slot.y * contentH + (slot.y > 0.01 ? halfGap : 0));
    const rightGap = slot.x + slot.w < 0.99 ? halfGap : 0;
    const bottomGap = slot.y + slot.h < 0.99 ? halfGap : 0;
    const sw = Math.max(80, Math.round(slot.w * contentW - (slot.x > 0.01 ? halfGap : 0) - rightGap));
    const sh = Math.max(70, Math.round(slot.h * contentH - (slot.y > 0.01 ? halfGap : 0) - bottomGap));

    const badgeText = formatPanelBadge(idx, badgeStyle);
    const innerTop = badgeText ? 26 : 6;
    const plotX = sx + 4;
    const plotY = sy + innerTop;
    const plotW = Math.max(60, sw - 8);
    const plotH = Math.max(50, sh - innerTop - 6);

    const binding = bindings[slot.id];
    const unit = binding?.kind === 'canvas-unit' && binding.unitId ? unitMap.get(binding.unitId) : undefined;

    if (unit && unit.items.length > 0) {
      const scale = Math.min(plotW / unit.width, plotH / unit.height);
      const offsetX = plotX + (plotW - unit.width * scale) / 2;
      const offsetY = plotY + (plotH - unit.height * scale) / 2;
      const newGroupId = `comp-slot-${slot.label}-${Date.now().toString(36)}`;
      for (const m of unit.items) {
        const nx = Math.round(offsetX + (m.x - unit.minX) * scale);
        const ny = Math.round(offsetY + (m.y - unit.minY) * scale);
        const nw = Math.max(10, Math.round(m.width * scale));
        const nh = Math.max(10, Math.round(m.height * scale));
        const clonedId = `${m.id}-c${idx}`;
        if (m.kind === 'text') {
          out.push({
            ...m,
            id: clonedId,
            groupId: newGroupId,
            x: nx,
            y: ny,
            width: nw,
            height: nh,
            fontSize: Math.max(8, Math.round(m.fontSize * scale)),
            zIndex: z++,
          });
        } else if (m.kind === 'arrow') {
          out.push({
            ...m,
            id: clonedId,
            groupId: newGroupId,
            x: nx,
            y: ny,
            width: nw,
            height: nh,
            x1: Math.round(offsetX + (m.x1 - unit.minX) * scale),
            y1: Math.round(offsetY + (m.y1 - unit.minY) * scale),
            x2: Math.round(offsetX + (m.x2 - unit.minX) * scale),
            y2: Math.round(offsetY + (m.y2 - unit.minY) * scale),
            zIndex: z++,
          });
        } else {
          out.push({
            ...m,
            id: clonedId,
            groupId: newGroupId,
            x: nx,
            y: ny,
            width: nw,
            height: nh,
            zIndex: z++,
          });
        }
      }
    } else if (binding?.kind === 'uploaded' && (binding.url || binding.svgMarkup)) {
      if (binding.svgMarkup && !binding.url) {
        const sv: CanvasSvgItem = {
          id: `comp-svg-${slot.id}-${idx}`,
          kind: 'svg',
          name: `${slot.label} · ${binding.label}`,
          x: plotX,
          y: plotY,
          width: plotW,
          height: plotH,
          rotation: 0,
          opacity: 1,
          zIndex: z++,
          svgMarkup: binding.svgMarkup,
        };
        out.push(sv);
      } else {
        const im: CanvasImageItem = {
          id: `comp-img-${slot.id}-${idx}`,
          kind: 'image',
          name: `${slot.label} · ${binding.label}`,
          x: plotX,
          y: plotY,
          width: plotW,
          height: plotH,
          rotation: 0,
          opacity: 1,
          zIndex: z++,
          src: binding.url || '',
          svgMarkup: binding.svgMarkup,
          preserveAspectRatio: true,
        };
        out.push(im);
      }
    } else {
      // 未绑定子图时输出干净的可编辑布局占位框 + 角色标题，方便进入自由画板继续放置或 AI 补绘
      const accent = palette[idx % palette.length] || '#3C5488';
      const frame: CanvasShapeItem = {
        id: `comp-frame-${slot.id}-${idx}`,
        kind: 'shape',
        name: `面板 ${slot.label} 占位框`,
        x: plotX,
        y: plotY,
        width: plotW,
        height: plotH,
        rotation: 0,
        opacity: 1,
        zIndex: z++,
        variant: 'dashed-box',
        fill: '#F8FAFC',
        stroke: accent,
        strokeWidth: 1.5,
        strokeDasharray: '6 4',
        label: `${slot.title}\n(${COMPOSITE_ROLE_LABELS[slot.role]})`,
        labelColor: '#334155',
      };
      out.push(frame);
    }

    if (badgeText) {
      const badge: CanvasTextItem = {
        id: `comp-badge-${slot.id}-${idx}`,
        kind: 'text',
        name: `子图角标 ${badgeText}`,
        x: sx,
        y: sy,
        width: 44,
        height: 26,
        rotation: 0,
        opacity: 1,
        zIndex: z++,
        text: badgeText,
        fontSize: 20,
        fontWeight: 'bold',
        fontFamily: 'Arial, Helvetica, sans-serif',
        color: '#0F172A',
        align: 'left',
        isPanelBadge: true,
      };
      out.push(badge);
    }

    if (slot.title.trim()) {
      const subTitle: CanvasTextItem = {
        id: `comp-sub-${slot.id}-${idx}`,
        kind: 'text',
        name: `子图标题 ${slot.label}`,
        x: sx + (badgeText ? 34 : 4),
        y: sy + 3,
        width: Math.max(80, sw - (badgeText ? 40 : 8)),
        height: 22,
        rotation: 0,
        opacity: 1,
        zIndex: z++,
        text: slot.title.trim(),
        fontSize: 12,
        fontWeight: 'bold',
        fontFamily: 'Arial, Helvetica, sans-serif',
        color: '#334155',
        align: 'left',
      };
      out.push(subTitle);
    }
  });

  return out;
}

export default function CompositeFigurePanel({
  projectName,
  artboard: projectArtboard,
  journalStyle,
  items,
  dataSources,
  latestAiBatch,
  onSyncToCanvas,
  onPromptAiComposite,
}: CompositeFigurePanelProps) {
  // ── 左侧离线构图参考库状态 ──
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [searchQuery, setSearchQuery] = useState('');
  const [discipline, setDiscipline] = useState<CompositeDiscipline | 'all'>('all');
  const [panelFilter, setPanelFilter] = useState<'all' | '2-3' | '4' | '5+'>('all');
  const [retrievalMode, setRetrievalMode] = useState<'text' | 'similar' | 'image'>('text');
  const [similarTargetId, setSimilarTargetId] = useState<string | null>(null);
  const similarTarget = COMPOSITE_BLUEPRINTS.find(blueprint => blueprint.id === similarTargetId);
  const [matchedImageRef, setMatchedImageRef] = useState<CustomReferenceFigure | null>(null);
  const [customRefs, setCustomRefs] = useState<CustomReferenceFigure[]>([]);
  const [pinnedBlueprintIds, setPinnedBlueprintIds] = useState<string[]>(['nature-deg-2x2']);
  const [analyzingRef, setAnalyzingRef] = useState(false);

  // ── 中间组合台状态 ──
  const [activeBlueprint, setActiveBlueprint] = useState<CompositeBlueprint>(COMPOSITE_BLUEPRINTS[0]);
  const [slots, setSlots] = useState<CompositeSlotSpec[]>(() => COMPOSITE_BLUEPRINTS[0].slots.map(s => ({ ...s })));
  const [composerArtboard, setComposerArtboard] = useState<ArtboardConfig>(() => ({ ...COMPOSITE_BLUEPRINTS[0].artboard }));
  const [badgeStyle, setBadgeStyle] = useState<PanelBadgeStyle>('upper');
  const [gutter, setGutter] = useState<number>(20);
  const [activePalette, setActivePalette] = useState<string[]>(() => [...COMPOSITE_BLUEPRINTS[0].palette]);
  const [figureTitle, setFigureTitle] = useState<string>('');
  const [bindings, setBindings] = useState<Record<string, SlotBinding>>({});
  const [swapSourceSlotId, setSwapSourceSlotId] = useState<string | null>(null);
  const [bindingPickerSlotId, setBindingPickerSlotId] = useState<string | null>(null);
  const [exporting, setExporting] = useState<'idle' | 'svg' | 'png' | 'pptx' | 'drawio'>('idle');
  const [syncNotice, setSyncNotice] = useState('');
  const [autoBindNotice, setAutoBindNotice] = useState('');
  const lastHandledBatchRef = useRef<number>(0);

  const refUploadInputRef = useRef<HTMLInputElement>(null);
  const slotUploadInputRef = useRef<HTMLInputElement>(null);
  const slotUploadTargetRef = useRef<string | null>(null);

  const canvasUnits = useMemo(() => extractCanvasPanelUnits(items), [items]);
  const canvasUnitMap = useMemo(() => new Map(canvasUnits.map(u => [u.unitId, u])), [canvasUnits]);

  // 自动承接 AI 新生成的绘图组件并直接展示在组合图槽位上
  useEffect(() => {
    if (!latestAiBatch || latestAiBatch.batchId <= lastHandledBatchRef.current) return;
    if (!latestAiBatch.addedIds || latestAiBatch.addedIds.length === 0) return;

    const addedSet = new Set(latestAiBatch.addedIds);
    // 找出本轮 AI 新增涉及到的画板子图单元
    let matchedUnits = canvasUnits.filter(u => u.items.some(m => addedSet.has(m.id)));
    if (matchedUnits.length === 0) {
      const newlyAddedItems = items.filter(i => addedSet.has(i.id));
      if (newlyAddedItems.length > 0) {
        matchedUnits = extractCanvasPanelUnits(newlyAddedItems);
      }
    }
    if (matchedUnits.length === 0) return;
    lastHandledBatchRef.current = latestAiBatch.batchId;

    const target = latestAiBatch.targetSlotId;
    const assignedLabels: string[] = [];

    setBindings(prev => {
      const next = { ...prev };
      if (target && target !== 'ALL' && slots.some(s => s.id === target)) {
        const unit = matchedUnits[0];
        next[target] = {
          kind: 'canvas-unit',
          label: unit.label,
          unitId: unit.unitId,
          url: unit.previewSrc,
          svgMarkup: unit.previewSvg,
        };
        const slotMeta = slots.find(s => s.id === target);
        if (slotMeta) assignedLabels.push(slotMeta.label);
        return next;
      }

      // 整套组合图生成或自由对话绘图：优先填充尚未绑定的槽位；若 AI 一次产出多个子图则依次铺满 A/B/C/D
      const candidateSlots =
        target === 'ALL' && matchedUnits.length >= slots.length
          ? slots
          : [...slots.filter(s => !next[s.id]), ...slots.filter(s => Boolean(next[s.id]))];

      matchedUnits.slice(0, candidateSlots.length).forEach((unit, idx) => {
        const targetSlot = candidateSlots[idx];
        if (!targetSlot) return;
        next[targetSlot.id] = {
          kind: 'canvas-unit',
          label: unit.label,
          unitId: unit.unitId,
          url: unit.previewSrc,
          svgMarkup: unit.previewSvg,
        };
        assignedLabels.push(targetSlot.label);
      });
      return next;
    });

    if (assignedLabels.length > 0) {
      setAutoBindNotice(`已自动展示 AI 绘制结果至槽位 ${assignedLabels.join(' / ')}`);
      window.setTimeout(() => setAutoBindNotice(''), 5000);
    }
  }, [latestAiBatch, canvasUnits, items, slots]);

  const handleAutoPopulateFromCanvas = () => {
    if (canvasUnits.length === 0) return;
    const assigned: string[] = [];
    setBindings(prev => {
      const next = { ...prev };
      canvasUnits.slice(0, slots.length).forEach((unit, idx) => {
        const slot = slots[idx];
        if (!slot) return;
        next[slot.id] = {
          kind: 'canvas-unit',
          label: unit.label,
          unitId: unit.unitId,
          url: unit.previewSrc,
          svgMarkup: unit.previewSvg,
        };
        assigned.push(slot.label);
      });
      return next;
    });
    if (assigned.length > 0) {
      setAutoBindNotice(`已从自由画板载入 ${assigned.length} 个子图至槽位 ${assigned.join(' / ')}`);
      window.setTimeout(() => setAutoBindNotice(''), 3500);
    }
  };

  // ── 检索结果计算（文本混合 / 找相似 / 以图找构图） ──
  const retrievalResults: BlueprintMatchResult[] = useMemo(() => {
    if (retrievalMode === 'similar' && similarTargetId) {
      return findSimilarBlueprints(similarTargetId, 10);
    }
    if (retrievalMode === 'image' && matchedImageRef) {
      return matchBlueprintsByImageSignature(matchedImageRef.signature, 10);
    }
    return searchCompositeBlueprints(searchQuery, { discipline, panelFilter });
  }, [retrievalMode, similarTargetId, matchedImageRef, searchQuery, discipline, panelFilter]);

  const pinnedBlueprints = useMemo(
    () => COMPOSITE_BLUEPRINTS.filter(bp => pinnedBlueprintIds.includes(bp.id)),
    [pinnedBlueprintIds],
  );

  const applyBlueprint = (bp: CompositeBlueprint) => {
    setActiveBlueprint(bp);
    setSlots(bp.slots.map(s => ({ ...s })));
    setComposerArtboard({ ...bp.artboard });
    setActivePalette([...bp.palette]);
    setSwapSourceSlotId(null);
    setBindingPickerSlotId(null);
    // 保留按序号能对齐的已有绑定，避免切换构图白丢已传子图
    setBindings(prev => {
      const oldValues = Object.values(prev);
      const remapped: Record<string, SlotBinding> = {};
      bp.slots.forEach((slot, idx) => {
        if (oldValues[idx]) remapped[slot.id] = oldValues[idx];
      });
      return remapped;
    });
  };

  const togglePinBlueprint = (id: string) => {
    setPinnedBlueprintIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      return [...prev.slice(-3), id];
    });
  };

  const handleUploadReferenceFigure = async (file: File) => {
    setAnalyzingRef(true);
    try {
      const analyzed = await analyzeReferenceImageFile(file);
      const customRef: CustomReferenceFigure = {
        id: `ref-${Date.now().toString(36)}`,
        name: file.name,
        dataUrl: analyzed.dataUrl,
        width: analyzed.width,
        height: analyzed.height,
        signature: analyzed.signature,
        createdAt: new Date().toISOString(),
      };
      setCustomRefs(prev => [customRef, ...prev.slice(0, 5)]);
      setMatchedImageRef(customRef);
      setRetrievalMode('image');
    } catch {
      // ignore invalid image
    } finally {
      setAnalyzingRef(false);
    }
  };

  const handleUploadSlotFile = async (slotId: string, file: File) => {
    try {
      const uploaded = await uploadLocalFigureFile(file);
      if (uploaded.kind === 'image') {
        setBindings(prev => ({
          ...prev,
          [slotId]: {
            kind: 'uploaded',
            label: uploaded.name,
            url: uploaded.url,
            svgMarkup: uploaded.svgMarkup,
          },
        }));
      }
    } catch {
      // fallback to local dataUrl preview if server upload unavailable
      const reader = new FileReader();
      reader.onload = () => {
        setBindings(prev => ({
          ...prev,
          [slotId]: {
            kind: 'uploaded',
            label: file.name,
            url: String(reader.result || ''),
          },
        }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleSwapSlot = (targetSlotId: string) => {
    if (!swapSourceSlotId) {
      setSwapSourceSlotId(targetSlotId);
      return;
    }
    if (swapSourceSlotId === targetSlotId) {
      setSwapSourceSlotId(null);
      return;
    }
    // 交换两个槽位的绑定内容与标题/角色（保持网格几何稳定）
    setSlots(prev => {
      const a = prev.find(s => s.id === swapSourceSlotId);
      const b = prev.find(s => s.id === targetSlotId);
      if (!a || !b) return prev;
      return prev.map(s => {
        if (s.id === a.id) return { ...s, title: b.title, role: b.role, hint: b.hint };
        if (s.id === b.id) return { ...s, title: a.title, role: a.role, hint: a.hint };
        return s;
      });
    });
    setBindings(prev => {
      const next = { ...prev };
      const ba = prev[swapSourceSlotId];
      const bb = prev[targetSlotId];
      if (bb) next[swapSourceSlotId] = bb; else delete next[swapSourceSlotId];
      if (ba) next[targetSlotId] = ba; else delete next[targetSlotId];
      return next;
    });
    setSwapSourceSlotId(null);
  };

  const materializeCurrentComposite = () =>
    buildCompositeCanvasItems({
      blueprint: activeBlueprint,
      slots,
      artboard: composerArtboard,
      badgeStyle,
      gutter,
      palette: activePalette,
      figureTitle,
      bindings,
      canvasUnits,
    });

  const handleSyncToFreeCanvas = () => {
    const composed = materializeCurrentComposite();
    onSyncToCanvas(composerArtboard, composed, activeBlueprint.journalStyle || journalStyle);
    setSyncNotice('已同步至自由画板');
    window.setTimeout(() => setSyncNotice(''), 2000);
  };

  const handleExport = async (fmt: 'svg' | 'png' | 'pptx' | 'drawio') => {
    setExporting(fmt);
    try {
      const composed = materializeCurrentComposite();
      const safeName = (projectName || activeBlueprint.id || 'trace-composite').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_');
      if (fmt === 'svg') {
        const svg = await exportCanvasToSvg(composerArtboard, composed);
        downloadBlob(`${safeName}-composite.svg`, new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
      } else if (fmt === 'png') {
        await exportCanvasToPng(composerArtboard, composed, `${safeName}-composite-300dpi.png`, 3);
      } else if (fmt === 'pptx') {
        await exportCanvasToPptx(composerArtboard, composed, `${safeName}-composite.pptx`);
      } else if (fmt === 'drawio') {
        await exportCanvasToDrawio(composerArtboard, composed, `${safeName}-composite.drawio`);
      }
    } finally {
      setExporting('idle');
    }
  };

  const buildAiCompositePrompt = (onlySlot?: CompositeSlotSpec, onlySlotIdx?: number) => {
    const dsNote = dataSources.length > 0
      ? `已挂载数据集：${dataSources.map(d => `${d.name}（列：${(d.columns || []).slice(0, 6).join(', ')}）`).join('；')}。`
      : '若当前未挂载数据文件，请自动构造符合该领域真实统计特征的发表级示例数据并清晰标注。';
    const refNote = pinnedBlueprints.length > 0 || customRefs.length > 0
      ? `参考托盘构图契约：${[
          ...pinnedBlueprints.map(b => `${b.title}（${b.journal} / ${b.narrativePattern}）`),
          ...customRefs.map(r => `本地参考图「${r.name}」（约 ${r.signature.estimatedCols}×${r.signature.estimatedRows} 布局，主色 ${r.signature.palette.slice(0, 4).join('/')}）`),
        ].join('；')}。`
      : '';

    if (onlySlot) {
      const badge = formatPanelBadge(onlySlotIdx ?? 0, badgeStyle) || onlySlot.label;
      return `请按顶刊 ${activeBlueprint.journal} 规范，为组合图槽位 ${badge} 绘制「${onlySlot.title}」（图表类型：${COMPOSITE_ROLE_LABELS[onlySlot.role]}，设计要点：${onlySlot.hint}）。统一配色：${activePalette.join(', ')}。${dsNote} 请输出为矢量 SVG 并保持坐标轴、数据点、图例与标注文本精细可分层编辑。`;
    }

    const slotLines = slots
      .map((s, i) => {
        const badge = formatPanelBadge(i, badgeStyle) || s.label;
        const pxX = Math.round(s.x * composerArtboard.width);
        const pxY = Math.round(s.y * composerArtboard.height);
        const pxW = Math.round(s.w * composerArtboard.width);
        const pxH = Math.round(s.h * composerArtboard.height);
        return `  - 面板 ${badge}「${s.title}」（${COMPOSITE_ROLE_LABELS[s.role]}，区域 x=${pxX}, y=${pxY}, w=${pxW}, h=${pxH}）：${s.hint}`;
      })
      .join('\n');

    return [
      `请按照「${activeBlueprint.title}」（${activeBlueprint.journal}，画板 ${composerArtboard.width}×${composerArtboard.height}px，${activeBlueprint.narrativePattern}）生成一套完整的可编辑发表级多面板组合图：`,
      slotLines,
      `统一期刊色板：${activePalette.join(', ')}；角标样式：${badgeStyle === 'none' ? '无角标' : formatPanelBadge(0, badgeStyle) + '/' + formatPanelBadge(1, badgeStyle)}；面板间距 ${gutter}px。`,
      refNote,
      dsNote,
      '要求：每个子图均通过脚本生成矢量 SVG 并自动拆分为可独立移动/改色的精细图层，所有子图与角标严格对齐无重叠，符合顶刊直接投稿规范。',
    ]
      .filter(Boolean)
      .join('\n');
  };

  const boundCount = Object.keys(bindings).length;
  const aspectRatio = composerArtboard.width / Math.max(1, composerArtboard.height);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden bg-slate-50 dark:bg-slate-950" data-testid="composite-figure-panel">
      {/* Hidden inputs for local reference image matching & per-slot plot upload */}
      <input
        ref={refUploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          if (f) void handleUploadReferenceFigure(f);
          e.target.value = '';
        }}
      />
      <input
        ref={slotUploadInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={e => {
          const f = e.target.files?.[0];
          const tid = slotUploadTargetRef.current;
          if (f && tid) void handleUploadSlotFile(tid, f);
          e.target.value = '';
        }}
      />

      {/* Left Column: Offline Academic Composite Blueprint Gallery + Reference Tray */}
      <aside className="flex w-[340px] shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-slate-200 p-3 dark:border-slate-800">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <LayoutGrid size={14} className="text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-xs font-bold text-slate-900 dark:text-slate-100">顶刊组合图参考库</h2>
              <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                {COMPOSITE_BLUEPRINTS.length} 蓝图 · 离线秒搜
              </span>
            </div>
            <button
              type="button"
              onClick={() => refUploadInputRef.current?.click()}
              disabled={analyzingRef}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/50 dark:text-indigo-300"
              title="上传本地论文参考图：自动解析版面拓扑、提取 5 色期刊色板并匹配最相近构图"
            >
              {analyzingRef ? <Loader2 size={11} className="animate-spin" /> : <ImagePlus size={11} />}
              <span>以图找构图</span>
            </button>
          </div>

          {/* Search box */}
          <div className="relative mt-2">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={searchQuery}
              onChange={e => {
                setSearchQuery(e.target.value);
                setRetrievalMode('text');
              }}
              placeholder="检索构图：单细胞、GWAS、RNA-seq、生存、机制图…"
              aria-label="检索学术组合图蓝图"
              className="h-8 w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-7 text-xs text-slate-800 outline-none focus:border-indigo-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setRetrievalMode('text');
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Active special retrieval mode banner */}
          {retrievalMode !== 'text' && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
              <span className="truncate">
                {retrievalMode === 'similar'
                  ? (english ? `Similar layouts: ${similarTarget?.titleEn ?? ''}` : `拓扑找相似：${similarTarget?.title ?? ''}`)
                  : `以图找构图：${matchedImageRef?.name || ''} (${matchedImageRef?.signature.estimatedCols}×${matchedImageRef?.signature.estimatedRows})`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRetrievalMode('text');
                  setSimilarTargetId(null);
                }}
                className="inline-flex shrink-0 items-center gap-0.5 font-semibold underline"
              >
                <RotateCcw size={10} /> 返回全部
              </button>
            </div>
          )}

          {/* Discipline & panel-count filter chips */}
          {retrievalMode === 'text' && (
            <div className="mt-2 flex flex-col gap-1.5">
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  onClick={() => setDiscipline('all')}
                  className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                    discipline === 'all'
                      ? 'bg-slate-900 text-white dark:bg-sky-500 dark:text-slate-950'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  全部领域
                </button>
                {(Object.keys(COMPOSITE_DISCIPLINE_LABELS) as CompositeDiscipline[]).map(key => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setDiscipline(key)}
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium transition ${
                      discipline === key
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                    }`}
                  >
                    {english ? COMPOSITE_DISCIPLINE_LABELS[key].en : COMPOSITE_DISCIPLINE_LABELS[key].zh}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-1 text-[10px] text-slate-500">
                <span>面板数：</span>
                {(['all', '2-3', '4', '5+'] as const).map(pf => (
                  <button
                    key={pf}
                    type="button"
                    onClick={() => setPanelFilter(pf)}
                    className={`rounded px-1.5 py-0.5 transition ${
                      panelFilter === pf
                        ? 'bg-sky-100 font-semibold text-sky-700 dark:bg-sky-950 dark:text-sky-300'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {pf === 'all' ? '不限' : `${pf} 面板`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Blueprint Cards List */}
        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3" data-testid="composite-blueprint-list">
          {retrievalResults.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400 dark:border-slate-700">
              未匹配到组合构图蓝图，请清空筛选词或上传本地参考图匹配。
            </div>
          )}
          {retrievalResults.map(({ blueprint: bp, score, reasons }) => {
            const isActive = activeBlueprint.id === bp.id;
            const isPinned = pinnedBlueprintIds.includes(bp.id);
            const wireframe = renderBlueprintWireframeSvg(bp, { width: 290, height: 132 });
            return (
              <div
                key={bp.id}
                data-testid={`blueprint-card-${bp.id}`}
                className={`group rounded-xl border p-2.5 transition ${
                  isActive
                    ? 'border-indigo-500 bg-indigo-50/40 ring-1 ring-indigo-500/30 dark:border-indigo-400 dark:bg-indigo-950/30'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:shadow-xs dark:border-slate-800 dark:bg-slate-900/70'
                }`}
              >
                {/* Live vector wireframe preview */}
                <button
                  type="button"
                  onClick={() => applyBlueprint(bp)}
                  className="block w-full overflow-hidden rounded-lg border border-slate-200/80 bg-white text-left dark:border-slate-700"
                  title="点击载入此构图到右侧组合台"
                >
                  <div
                    className="flex items-center justify-center bg-white p-1"
                    dangerouslySetInnerHTML={{ __html: wireframe }}
                  />
                </button>

                <div className="mt-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="truncate text-xs font-bold text-slate-900 dark:text-slate-100" title={english ? bp.titleEn : bp.title}>
                      {english ? bp.titleEn : bp.title}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {bp.journal}
                      </span>
                      <span>{bp.slots.length} 面板</span>
                      <span>·</span>
                      <span>{bp.widthMm}×{bp.heightMm}mm</span>
                      {retrievalMode !== 'text' && (
                        <span className="rounded bg-emerald-50 px-1 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                          相似度 {Math.round(score * 100)}%
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                    {bp.palette.slice(0, 4).map(col => (
                      <span
                        key={col}
                        className="h-2.5 w-2.5 rounded-full border border-black/10"
                        style={{ backgroundColor: col }}
                      />
                    ))}
                  </div>
                </div>

                {reasons.length > 0 && (
                  <p className="mt-1 truncate text-[10px] text-slate-500 dark:text-slate-400">
                    {reasons.map(t).join(' · ')}
                  </p>
                )}

                <div className="mt-2 flex items-center justify-between gap-1.5 border-t border-slate-100 pt-2 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => applyBlueprint(bp)}
                    className={`inline-flex flex-1 items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition ${
                      isActive
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {isActive ? <Check size={11} /> : <LayoutGrid size={11} />}
                    <span>{isActive ? '当前构图' : '应用构图'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSimilarTargetId(bp.id);
                      setRetrievalMode('similar');
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] text-slate-600 hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:text-slate-300"
                    title="检索拓扑与子图角色最相近的其它顶刊组合图"
                  >
                    <Sparkles size={11} /> 找相似
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePinBlueprint(bp.id)}
                    className={`inline-flex items-center gap-0.5 rounded-md border px-2 py-1 text-[11px] transition ${
                      isPinned
                        ? 'border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                        : 'border-slate-200 text-slate-500 hover:border-amber-300 hover:text-amber-600 dark:border-slate-700'
                    }`}
                    title="加入底部参考灵感托盘（供 AI 生成组合图时参考版式与配色）"
                  >
                    {isPinned ? <BookmarkCheck size={11} /> : <Bookmark size={11} />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Bottom Reference Inspiration Tray */}
        <div className="border-t border-slate-200 bg-slate-50/90 p-2.5 dark:border-slate-800 dark:bg-slate-900/95" data-testid="composite-reference-tray">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              参考灵感托盘（{pinnedBlueprints.length + customRefs.length}）
            </span>
            {(pinnedBlueprints.length > 0 || customRefs.length > 0) && (
              <button
                type="button"
                onClick={() => {
                  setPinnedBlueprintIds([]);
                  setCustomRefs([]);
                  setMatchedImageRef(null);
                  if (retrievalMode === 'image') setRetrievalMode('text');
                }}
                className="text-[10px] text-slate-400 hover:text-rose-500"
              >
                清空托盘
              </button>
            )}
          </div>

          {pinnedBlueprints.length === 0 && customRefs.length === 0 ? (
            <p className="mt-1 text-[10px] text-slate-400">
              收藏蓝图或上传本地参考图后，将自动作为 AI 生成组合图的版式与配色参考契约。
            </p>
          ) : (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {pinnedBlueprints.map(bp => (
                <span
                  key={bp.id}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-0.5 text-[10px] text-slate-700 dark:border-indigo-800 dark:bg-slate-800 dark:text-slate-200"
                >
                  <span className="truncate max-w-[120px]">{english ? bp.titleEn : bp.title}</span>
                  <button
                    type="button"
                    onClick={() => togglePinBlueprint(bp.id)}
                    className="text-slate-400 hover:text-rose-500"
                  >
                    <X size={10} />
                  </button>
                </span>
              ))}
              {customRefs.map(ref => (
                <div
                  key={ref.id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-white px-1.5 py-0.5 text-[10px] text-slate-700 dark:border-emerald-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <img src={ref.dataUrl} alt={ref.name} className="h-4 w-5 rounded object-cover" />
                  <span className="truncate max-w-[90px]">{ref.name}</span>
                  <button
                    type="button"
                    onClick={() => setActivePalette([...ref.signature.palette])}
                    className="rounded bg-emerald-50 px-1 text-[9px] font-medium text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:text-emerald-300"
                    title="将该参考图提取的 5 色论文色板应用到当前组合图"
                  >
                    取色
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomRefs(prev => prev.filter(x => x.id !== ref.id));
                      if (matchedImageRef?.id === ref.id) {
                        setMatchedImageRef(null);
                        setRetrievalMode('text');
                      }
                    }}
                    className="text-slate-400 hover:text-rose-500"
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </aside>

      {/* Center Interactive Multi-Panel Slot Composer */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Composer Spec & Export Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-3.5 py-2 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="选择期刊版面尺寸"
              value={
                COMPOSITE_JOURNAL_PRESETS.find(
                  p => p.artboard.width === composerArtboard.width && p.artboard.height === composerArtboard.height,
                )?.id || 'custom'
              }
              onChange={e => {
                const found = COMPOSITE_JOURNAL_PRESETS.find(p => p.id === e.target.value);
                if (found) setComposerArtboard({ ...found.artboard });
              }}
              className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="custom">蓝图默认 ({composerArtboard.width}×{composerArtboard.height})</option>
              {COMPOSITE_JOURNAL_PRESETS.map(p => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>

            <select
              aria-label="选择面板角标样式"
              value={badgeStyle}
              onChange={e => setBadgeStyle(e.target.value as PanelBadgeStyle)}
              className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-[11px] font-medium text-slate-700 outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="upper">角标 A / B / C</option>
              <option value="lower">角标 a / b / c</option>
              <option value="paren">角标 (A) / (B)</option>
              <option value="numeric">角标 1 / 2 / 3</option>
              <option value="none">隐藏角标</option>
            </select>

            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
              <span>间距</span>
              <input
                type="range"
                min={8}
                max={36}
                step={2}
                value={gutter}
                onChange={e => setGutter(Number(e.target.value))}
                className="w-16 accent-indigo-600"
              />
              <span className="w-6 font-mono text-[10px]">{gutter}</span>
            </label>

            <div className="flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 dark:border-slate-700 dark:bg-slate-800">
              <Palette size={11} className="text-slate-400" />
              <select
                aria-label="切换统一顶刊配色"
                value={CURATED_COMPOSITE_PALETTES.find(p => p.colors.join(',') === activePalette.join(','))?.id || 'custom'}
                onChange={e => {
                  const found = CURATED_COMPOSITE_PALETTES.find(p => p.id === e.target.value);
                  if (found) setActivePalette([...found.colors]);
                }}
                className="bg-transparent text-[11px] font-medium text-slate-700 outline-none dark:text-slate-200"
              >
                <option value="custom">当前色板</option>
                {CURATED_COMPOSITE_PALETTES.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
              <div className="ml-1 flex items-center gap-0.5">
                {activePalette.slice(0, 5).map((col, idx) => (
                  <span
                    key={`${col}-${idx}`}
                    className="h-3 w-3 rounded-full border border-black/15"
                    style={{ backgroundColor: col }}
                    title={col}
                  />
                ))}
              </div>
            </div>
          </div>

          {/* Multi-format Native Editable Export Bar */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={exporting !== 'idle'}
              onClick={() => void handleExport('svg')}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-50 px-2 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-300"
              title="导出矢量 SVG（Illustrator / Inkscape 可继续逐层编辑）"
            >
              <Download size={11} /> SVG
            </button>
            <button
              type="button"
              disabled={exporting !== 'idle'}
              onClick={() => void handleExport('png')}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-sky-600/30 bg-sky-50 px-2 text-[11px] font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-500/40 dark:bg-sky-950/60 dark:text-sky-300"
              title="导出 300+ DPI 出版级高清 PNG"
            >
              <FileImage size={11} /> PNG
            </button>
            <button
              type="button"
              disabled={exporting !== 'idle'}
              onClick={() => void handleExport('pptx')}
              data-testid="composite-export-pptx"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-orange-500/35 bg-orange-50 px-2 text-[11px] font-medium text-orange-700 hover:bg-orange-100 disabled:opacity-50 dark:border-orange-500/40 dark:bg-orange-950/50 dark:text-orange-300"
              title="导出原生可编辑 PowerPoint (.pptx)：文本框、角标、形状与子图均可在 PPT / WPS 中自由修改"
            >
              <Presentation size={11} /> PPTX
            </button>
            <button
              type="button"
              disabled={exporting !== 'idle'}
              onClick={() => void handleExport('drawio')}
              data-testid="composite-export-drawio"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-violet-500/35 bg-violet-50 px-2 text-[11px] font-medium text-violet-700 hover:bg-violet-100 disabled:opacity-50 dark:border-violet-500/40 dark:bg-violet-950/50 dark:text-violet-300"
              title="导出原生可编辑 diagrams.net (.drawio) 流程图/组合图源文件"
            >
              <FileCode2 size={11} /> draw.io
            </button>
          </div>
        </div>

        {/* Blueprint Meta & Optional Figure Header Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 bg-slate-50/80 px-4 py-2 dark:border-slate-800 dark:bg-slate-900/50">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="shrink-0 rounded-md bg-indigo-600/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
              {activeBlueprint.journal} · {activeBlueprint.narrativePattern}
            </span>
            <input
              value={figureTitle}
              onChange={e => setFigureTitle(e.target.value)}
              placeholder="可选：输入组合图顶部主标题（如 Figure 1. Multi-omics landscape…）"
              className="h-7 min-w-[200px] flex-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs text-slate-800 outline-none focus:border-indigo-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>
          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            {autoBindNotice && (
              <span
                className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 font-medium text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                data-testid="composite-autobind-notice"
              >
                <Check size={11} /> {autoBindNotice}
              </span>
            )}
            {canvasUnits.length > 0 && (
              <button
                type="button"
                onClick={handleAutoPopulateFromCanvas}
                className="inline-flex items-center gap-1 rounded-md border border-indigo-300 bg-indigo-50 px-2 py-0.5 font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                title="把当前自由画板中已有的子图依次载入下方槽位"
              >
                <Layers size={11} /> 一键载入画板子图 ({canvasUnits.length})
              </button>
            )}
            <span>已绑定 {boundCount}/{slots.length} 槽位</span>
            {swapSourceSlotId && (
              <span className="rounded bg-amber-100 px-2 py-0.5 font-medium text-amber-800">
                请点击目标槽位完成互换（或再点取消）
              </span>
            )}
          </div>
        </div>

        {/* Live WYSIWYG Slot Board */}
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <div
            className="relative mx-auto w-full max-w-[920px] rounded-xl border border-slate-300/90 bg-white p-4 shadow-md dark:border-slate-700"
            style={{ aspectRatio: `${aspectRatio}` }}
            data-testid="composite-slot-board"
          >
            {figureTitle.trim() && (
              <div data-user-content="true" className="mb-2 truncate text-sm font-bold text-slate-900">{figureTitle}</div>
            )}
            <div className="relative h-full w-full" style={{ height: figureTitle.trim() ? 'calc(100% - 28px)' : '100%' }}>
              {slots.map((slot, idx) => {
                const badge = formatPanelBadge(idx, badgeStyle);
                const binding = bindings[slot.id];
                const isSwapSource = swapSourceSlotId === slot.id;
                const isPickerOpen = bindingPickerSlotId === slot.id;
                const accent = activePalette[idx % activePalette.length] || '#3C5488';
                const singleSlotSvg = renderBlueprintWireframeSvg(
                  { ...activeBlueprint, slots: [{ ...slot, x: 0, y: 0, w: 1, h: 1 }] },
                  { width: 220, height: 120, palette: activePalette, badgeStyle: 'none' },
                );

                return (
                  <div
                    key={slot.id}
                    data-testid={`composite-slot-${slot.id}`}
                    style={{
                      left: `${slot.x * 100}%`,
                      top: `${slot.y * 100}%`,
                      width: `${slot.w * 100}%`,
                      height: `${slot.h * 100}%`,
                      padding: `${Math.max(3, Math.round(gutter / 4))}px`,
                    }}
                    className="absolute box-border"
                  >
                    <div
                      className={`relative flex h-full w-full flex-col overflow-hidden rounded-lg border bg-slate-50/75 transition ${
                        isSwapSource
                          ? 'border-amber-500 ring-2 ring-amber-400/50'
                          : binding
                            ? 'border-emerald-400/80 bg-white'
                            : 'border-dashed border-slate-300 hover:border-indigo-400'
                      }`}
                    >
                      {/* Slot Header Bar */}
                      <div className="flex shrink-0 items-center justify-between gap-1 border-b border-slate-200/70 bg-white/95 px-2 py-1">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          {badge && (
                            <span
                              className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded px-1 text-[11px] font-bold text-white"
                              style={{ backgroundColor: accent }}
                            >
                              {badge}
                            </span>
                          )}
                          <input
                            value={activeBlueprint.slots.some(template => template.title === slot.title) ? t(slot.title) : slot.title}
                            onChange={e =>
                              setSlots(prev => prev.map(s => (s.id === slot.id ? { ...s, title: e.target.value } : s)))
                            }
                            aria-label={english ? `Slot ${slot.label} title` : `槽位 ${slot.label} 标题`}
                            className="min-w-0 flex-1 truncate bg-transparent text-[11px] font-semibold text-slate-800 outline-none focus:bg-sky-50/60"
                          />
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => handleSwapSlot(slot.id)}
                            className={`rounded p-1 transition ${
                              isSwapSource
                                ? 'bg-amber-100 text-amber-700'
                                : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                            }`}
                            title="与另一槽位互换内容"
                          >
                            <ArrowLeftRight size={11} />
                          </button>
                          {binding && (
                            <button
                              type="button"
                              onClick={() =>
                                setBindings(prev => {
                                  const copy = { ...prev };
                                  delete copy[slot.id];
                                  return copy;
                                })
                              }
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                              title="解绑此槽位子图"
                            >
                              <Trash2 size={11} />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Slot Body: Bound Preview or Mini Wireframe + Quick Actions */}
                      <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center overflow-hidden p-1.5">
                        {binding ? (() => {
                          const liveUnit = binding.kind === 'canvas-unit' && binding.unitId
                            ? canvasUnitMap.get(binding.unitId)
                            : undefined;
                          const displaySvg = liveUnit?.previewSvg || binding.svgMarkup;
                          const displayUrl = liveUnit?.previewSrc || binding.url;
                          return (
                            <div className="flex h-full w-full flex-col items-center justify-center overflow-hidden" data-testid={`composite-slot-bound-${slot.id}`}>
                              {displaySvg ? (
                                <SvgPreview markup={displaySvg} label={binding.label} />
                              ) : displayUrl ? (
                                <img
                                  src={displayUrl}
                                  alt={binding.label}
                                  className="max-h-full max-w-full object-contain"
                                />
                              ) : (
                                <div className="rounded-lg bg-emerald-50 px-3 py-2 text-center text-[11px] font-medium text-emerald-700">
                                  已绑定画板图组：{binding.label}
                                </div>
                              )}
                            </div>
                          );
                        })() : (
                          <>
                            <div
                              className="pointer-events-none flex max-h-[62%] w-full items-center justify-center opacity-75 [&>svg]:max-h-full [&>svg]:max-w-[90%]"
                              dangerouslySetInnerHTML={{ __html: singleSlotSvg }}
                            />
                            <div className="mt-1 flex flex-wrap items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() => setBindingPickerSlotId(isPickerOpen ? null : slot.id)}
                                className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-indigo-50 hover:text-indigo-700"
                              >
                                <Layers size={10} /> 选画板子图 ({canvasUnits.length})
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  slotUploadTargetRef.current = slot.id;
                                  slotUploadInputRef.current?.click();
                                }}
                                className="inline-flex items-center gap-0.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700 shadow-xs ring-1 ring-slate-200 hover:bg-sky-50 hover:text-sky-700"
                              >
                                <Upload size={10} /> 上传图
                              </button>
                              <button
                                type="button"
                                onClick={() => onPromptAiComposite(buildAiCompositePrompt(slot, idx), slot.id)}
                                className="inline-flex items-center gap-0.5 rounded bg-indigo-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-700"
                              >
                                <Wand2 size={10} /> AI 绘此槽
                              </button>
                            </div>
                          </>
                        )}

                        {/* Canvas-Unit Picker Popover */}
                        {isPickerOpen && (
                          <div className="absolute inset-1 z-30 flex flex-col overflow-hidden rounded-lg border border-indigo-300 bg-white/98 p-2 shadow-lg">
                            <div className="mb-1 flex items-center justify-between text-[10px] font-bold text-slate-700">
                              <span>从自由画板选择子图绑定到 {slot.label}</span>
                              <button
                                type="button"
                                onClick={() => setBindingPickerSlotId(null)}
                                className="text-slate-400 hover:text-slate-700"
                              >
                                <X size={11} />
                              </button>
                            </div>
                            {canvasUnits.length === 0 ? (
                              <p className="py-3 text-center text-[10px] text-slate-400">
                                当前自由画板暂无子图，可点击「上传图」或「AI 绘此槽」直接生成。
                              </p>
                            ) : (
                              <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
                                {canvasUnits.map(unit => (
                                  <button
                                    key={unit.unitId}
                                    type="button"
                                    onClick={() => {
                                      setBindings(prev => ({
                                        ...prev,
                                        [slot.id]: {
                                          kind: 'canvas-unit',
                                          label: unit.label,
                                          unitId: unit.unitId,
                                          url: unit.previewSrc,
                                          svgMarkup: unit.previewSvg,
                                        },
                                      }));
                                      setBindingPickerSlotId(null);
                                    }}
                                    className="flex w-full items-center justify-between rounded border border-slate-200 px-2 py-1 text-left text-[10px] text-slate-700 hover:border-indigo-400 hover:bg-indigo-50"
                                  >
                                    <span className="truncate font-medium">{unit.label}</span>
                                    <span className="shrink-0 text-[9px] text-slate-400">
                                      {unit.items.length} 图层
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <p className="mx-auto mt-3 max-w-[920px] text-center text-[11px] text-slate-500 dark:text-slate-400">
            {activeBlueprint.summary} · 当前画板像素：{composerArtboard.width}×{composerArtboard.height}（参考 {projectArtboard.dpi || 300} DPI）
          </p>
        </div>

        {/* Bottom Primary Synthesis & Sync Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] text-slate-500 dark:text-slate-400">
            可先绑定已有子图或上传本地图，再一键同步到 <span className="font-semibold text-slate-700 dark:text-slate-200">自由画板</span> 进行逐点/逐字精细排版，或直接导出可编辑 PPTX / draw.io。
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {syncNotice && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700">
                <Check size={12} /> {syncNotice}
              </span>
            )}
            <button
              type="button"
              onClick={() => onPromptAiComposite(buildAiCompositePrompt(), 'ALL')}
              data-testid="composite-ai-generate"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-400/40 dark:bg-indigo-950/60 dark:text-indigo-200"
            >
              <Sparkles size={13} /> 按构图 + 参考托盘让 AI 生成整套组合图
            </button>
            <button
              type="button"
              onClick={handleSyncToFreeCanvas}
              data-testid="composite-sync-to-canvas"
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-600 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-sky-700 hover:to-indigo-700"
            >
              <Layers size={13} /> 同步到自由画板精修
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
