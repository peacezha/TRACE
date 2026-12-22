import { useWorkflowLocale, useWorkflowText } from '../../i18n';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDownToLine,
  ArrowRight,
  ArrowUpToLine,
  Atom,
  Code2,
  Copy,
  Download,
  Eye,
  EyeOff,
  Grid,
  ImagePlus,
  Italic,
  Layers,
  LayoutGrid,
  Lock,
  Maximize2,
  Redo2,
  Search,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  Unlock,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ARTBOARD_PRESETS,
  JOURNAL_STYLES,
  type ArtboardConfig,
  type CanvasArrowHead,
  type CanvasArrowItem,
  type CanvasIconItem,
  type CanvasImageItem,
  type CanvasItem,
  type CanvasShapeItem,
  type CanvasShapeVariant,
  type CanvasSvgItem,
  type CanvasTextItem,
  type JournalStyleId,
} from '@/shared/figureStudio';
import { BIO_ICONS, getBioIcon } from './bioIcons';
import { SvgPreview } from './SvgPreview';
import {
  alignSelectedItems,
  autoArrangePanels,
  downloadBlob,
  exportCanvasToPng,
  exportCanvasToSvg,
  extractPrimarySvgColors,
  recolorSvgMarkup,
  type AlignMode,
} from './canvasExport';
import { exportCanvasToDrawio, exportCanvasToPptx } from './editableExporters';

interface FigureCanvasBoardProps {
  projectName: string;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  items: CanvasItem[];
  selectedIds: string[];
  canUndo: boolean;
  canRedo: boolean;
  onSelectIds: (ids: string[]) => void;
  onChangeItems: (next: CanvasItem[], recordHistory?: boolean) => void;
  onChangeArtboard: (next: ArtboardConfig) => void;
  onChangeJournalStyle: (style: JournalStyleId) => void;
  onUndo: () => void;
  onRedo: () => void;
  onUploadImageFile: (file: File) => Promise<void>;
  onInspectScript: (item: CanvasImageItem | CanvasSvgItem) => void;
  onDecomposeItem?: (item: CanvasImageItem | CanvasSvgItem, granularity?: 'fine' | 'atomic') => Promise<void>;
  onAskAiAboutItem: (item: CanvasItem) => void;
}

type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

interface GuideLine {
  orientation: 'v' | 'h';
  pos: number;
}

type DragSession =
  | {
      kind: 'move';
      startClientX: number;
      startClientY: number;
      initialItems: CanvasItem[];
      movingIds: string[];
    }
  | {
      kind: 'resize';
      handle: ResizeHandle;
      itemId: string;
      startClientX: number;
      startClientY: number;
      initialItem: CanvasItem;
      initialItems: CanvasItem[];
    }
  | {
      kind: 'arrow-end';
      endpoint: 'start' | 'end';
      itemId: string;
      startClientX: number;
      startClientY: number;
      initialArrow: CanvasArrowItem;
      initialItems: CanvasItem[];
    }
  | {
      kind: 'marquee';
      startX: number;
      startY: number;
      curX: number;
      curY: number;
      additive: boolean;
      baseSelectedIds: string[];
    };

const SHAPE_OPTIONS: Array<{ variant: CanvasShapeVariant; label: string; desc: string }> = [
  { variant: 'rounded', label: '圆角模块框', desc: '通路节点 / 步骤卡片' },
  { variant: 'dashed-box', label: '虚线区域框', desc: '细胞器 / 阶段分区' },
  { variant: 'rect', label: '直角矩形', desc: '标准数据框 / 表头' },
  { variant: 'ellipse', label: '椭圆节点', desc: '蛋白复合物 / 细胞核' },
  { variant: 'pill', label: '胶囊标签', desc: '基因名 / 药物分子' },
  { variant: 'membrane', label: '磷脂双分子层', desc: '细胞膜 / 核膜屏障' },
];

const ARROW_OPTIONS: Array<{ headStyle: CanvasArrowHead; curved?: boolean; dashed?: boolean; label: string; symbol: string }> = [
  { headStyle: 'arrow', label: '激活 / 流向箭头', symbol: '→' },
  { headStyle: 'tbar', label: '抑制 T 型阻断线', symbol: '⊣' },
  { headStyle: 'double', label: '双向互作箭头', symbol: '↔' },
  { headStyle: 'dot', label: '结合 / 修饰连线', symbol: '—●' },
  { headStyle: 'arrow', curved: true, label: '弯曲调控箭头', symbol: '↷' },
  { headStyle: 'arrow', dashed: true, label: '间接 / 预测虚线', symbol: '⇢' },
];

function computeNextPanelLetter(items: CanvasItem[]): string {
  const used = new Set(
    items
      .filter((i): i is CanvasTextItem => i.kind === 'text' && Boolean(i.isPanelBadge))
      .map(i => i.text.trim().toUpperCase()),
  );
  for (let code = 65; code <= 90; code++) {
    const letter = String.fromCharCode(code);
    if (!used.has(letter)) return letter;
  }
  return 'A';
}

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

export default function FigureCanvasBoard({
  projectName,
  artboard,
  journalStyle,
  items,
  selectedIds,
  canUndo,
  canRedo,
  onSelectIds,
  onChangeItems,
  onChangeArtboard,
  onChangeJournalStyle,
  onUndo,
  onRedo,
  onUploadImageFile,
  onInspectScript,
  onDecomposeItem,
  onAskAiAboutItem,
}: FigureCanvasBoardProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const artboardRef = useRef<HTMLDivElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const t = useWorkflowText();
  const english = useWorkflowLocale() === 'en-US';
  // Translate the generated suffix on screen, leaving layer names in the document unchanged.
  const layerName = (name: string) => {
    if (!english) return name;
    const base = name.replace(/(?: 副本)+$/, '');
    return t(base) + name.slice(base.length).replaceAll(' 副本', ' (copy)');
  };
  const [zoom, setZoom] = useState(0.75);
  const [showGrid, setShowGrid] = useState(true);
  const [openMenu, setOpenMenu] = useState<'none' | 'shapes' | 'arrows' | 'icons'>('none');
  const [layersPanelOpen, setLayersPanelOpen] = useState(false);
  const [layerQuery, setLayerQuery] = useState('');
  const [editingTextId, setEditingTextId] = useState<string | null>(null);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [marqueeBox, setMarqueeBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [guides, setGuides] = useState<GuideLine[]>([]);
  const [exporting, setExporting] = useState<'idle' | 'svg' | 'png' | 'pptx' | 'drawio'>('idle');
  const [dragOverCanvas, setDragOverCanvas] = useState(false);

  const dragRef = useRef<DragSession | null>(null);
  const latestItemsRef = useRef<CanvasItem[]>(items);
  latestItemsRef.current = items;

  const palette = JOURNAL_STYLES[journalStyle]?.palette || JOURNAL_STYLES.nature.palette;
  const sortedItems = useMemo(
    () => [...items].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)),
    [items],
  );
  const selectedItems = useMemo(
    () => items.filter(i => selectedIds.includes(i.id)),
    [items, selectedIds],
  );
  const singleSelected = selectedItems.length === 1 ? selectedItems[0] : null;

  const hasFittedVisibleRef = useRef(false);
  const fitArtboard = useCallback(() => {
    const el = viewportRef.current;
    if (!el || el.clientWidth < 120 || el.clientHeight < 120) return;
    const availW = Math.max(320, el.clientWidth - 64);
    const availH = Math.max(240, el.clientHeight - 64);
    const nextZoom = Math.min(availW / artboard.width, availH / artboard.height, 1.15);
    setZoom(Math.max(0.25, Math.round(nextZoom * 100) / 100));
    hasFittedVisibleRef.current = true;
  }, [artboard.width, artboard.height]);

  useEffect(() => {
    const id = requestAnimationFrame(fitArtboard);
    return () => cancelAnimationFrame(id);
  }, [fitArtboard]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      if (!hasFittedVisibleRef.current && el.clientWidth >= 120 && el.clientHeight >= 120) {
        fitArtboard();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitArtboard]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.08 : -0.08;
        setZoom(z => Math.min(2.5, Math.max(0.25, Math.round((z + delta) * 100) / 100)));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // Close floating popovers on outside click
  useEffect(() => {
    if (openMenu === 'none') return;
    const close = () => setOpenMenu('none');
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [openMenu]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 当科研绘图工作区或自由画板处于 hidden 保活状态时，绝不拦截主页面/其他视图的全局按键
      if (!artboardRef.current || artboardRef.current.closest('.hidden, [hidden]')) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) onRedo();
        else onUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        onRedo();
        return;
      }
      if (selectedIds.length === 0) return;

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        const drop = new Set(
          items.filter(i => selectedIds.includes(i.id) && !i.locked).map(i => i.id),
        );
        if (drop.size > 0) {
          onChangeItems(items.filter(i => !drop.has(i.id)), true);
          onSelectIds([]);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        const maxZ = items.reduce((m, i) => Math.max(m, i.zIndex || 0), 0);
        const clones: CanvasItem[] = [];
        selectedItems.forEach((item, idx) => {
          const cloneId = makeUid(item.kind);
          if (item.kind === 'arrow') {
            clones.push({
              ...item,
              id: cloneId,
              name: `${item.name} 副本`,
              x: item.x + 24,
              y: item.y + 24,
              x1: item.x1 + 24,
              y1: item.y1 + 24,
              x2: item.x2 + 24,
              y2: item.y2 + 24,
              locked: false,
              zIndex: maxZ + idx + 1,
            });
          } else {
            clones.push({
              ...item,
              id: cloneId,
              name: `${item.name} 副本`,
              x: item.x + 24,
              y: item.y + 24,
              locked: false,
              zIndex: maxZ + idx + 1,
            });
          }
        });
        if (clones.length > 0) {
          onChangeItems([...items, ...clones], true);
          onSelectIds(clones.map(c => c.id));
        }
        return;
      }

      const step = e.shiftKey ? 10 : 1;
      let dx = 0;
      let dy = 0;
      if (e.key === 'ArrowLeft') dx = -step;
      else if (e.key === 'ArrowRight') dx = step;
      else if (e.key === 'ArrowUp') dy = -step;
      else if (e.key === 'ArrowDown') dy = step;
      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        const moveSet = new Set(selectedIds);
        const next = items.map(item => {
          if (!moveSet.has(item.id) || item.locked) return item;
          if (item.kind === 'arrow') {
            return {
              ...item,
              x: item.x + dx,
              y: item.y + dy,
              x1: item.x1 + dx,
              y1: item.y1 + dy,
              x2: item.x2 + dx,
              y2: item.y2 + dy,
            };
          }
          return { ...item, x: item.x + dx, y: item.y + dy };
        });
        onChangeItems(next, true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [items, selectedIds, selectedItems, onChangeItems, onSelectIds, onUndo, onRedo]);

  // Global pointer drag / resize / arrow-endpoint movement
  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const session = dragRef.current;
      if (!session) return;

      if (session.kind === 'marquee') {
        const rect = artboardRef.current?.getBoundingClientRect();
        if (!rect) return;
        const curX = (e.clientX - rect.left) / zoom;
        const curY = (e.clientY - rect.top) / zoom;
        session.curX = curX;
        session.curY = curY;
        const x = Math.min(session.startX, curX);
        const y = Math.min(session.startY, curY);
        const w = Math.abs(curX - session.startX);
        const h = Math.abs(curY - session.startY);
        setMarqueeBox({ x, y, w, h });
        return;
      }

      const dx = (e.clientX - session.startClientX) / zoom;
      const dy = (e.clientY - session.startClientY) / zoom;

      if (session.kind === 'move') {
        let snapDx = dx;
        let snapDy = dy;
        const activeGuides: GuideLine[] = [];

        // Magnetic alignment when dragging a single non-arrow item
        if (session.movingIds.length === 1) {
          const moving = session.initialItems.find(i => i.id === session.movingIds[0]);
          if (moving && moving.kind !== 'arrow') {
            const rawX = moving.x + dx;
            const rawY = moving.y + dy;
            const threshold = 6;
            const xAnchors: number[] = [0, artboard.width / 2, artboard.width];
            const yAnchors: number[] = [0, artboard.height / 2, artboard.height];
            for (const other of session.initialItems) {
              if (other.id === moving.id || other.hidden) continue;
              xAnchors.push(other.x, other.x + other.width / 2, other.x + other.width);
              yAnchors.push(other.y, other.y + other.height / 2, other.y + other.height);
            }
            const candX = [
              { offset: 0, val: rawX },
              { offset: moving.width / 2, val: rawX + moving.width / 2 },
              { offset: moving.width, val: rawX + moving.width },
            ];
            let bestXDist = threshold + 1;
            let bestXGuide: number | null = null;
            for (const c of candX) {
              for (const anchor of xAnchors) {
                const dist = Math.abs(c.val - anchor);
                if (dist < bestXDist) {
                  bestXDist = dist;
                  snapDx = anchor - c.offset - moving.x;
                  bestXGuide = anchor;
                }
              }
            }
            if (bestXGuide !== null) activeGuides.push({ orientation: 'v', pos: bestXGuide });

            const candY = [
              { offset: 0, val: rawY },
              { offset: moving.height / 2, val: rawY + moving.height / 2 },
              { offset: moving.height, val: rawY + moving.height },
            ];
            let bestYDist = threshold + 1;
            let bestYGuide: number | null = null;
            for (const c of candY) {
              for (const anchor of yAnchors) {
                const dist = Math.abs(c.val - anchor);
                if (dist < bestYDist) {
                  bestYDist = dist;
                  snapDy = anchor - c.offset - moving.y;
                  bestYGuide = anchor;
                }
              }
            }
            if (bestYGuide !== null) activeGuides.push({ orientation: 'h', pos: bestYGuide });
          }
        }
        setGuides(activeGuides);

        const moveSet = new Set(session.movingIds);
        // Preserve new layers added by a stream/upload during this gesture.
        const origin = new Map(session.initialItems.map(item => [item.id, item]));
        const next = latestItemsRef.current.map(item => {
          const start = origin.get(item.id);
          if (!start || !moveSet.has(item.id) || item.locked) return item;
          if (item.kind === 'arrow' && start.kind === 'arrow') {
            return {
              ...item,
              x: Math.round(start.x + snapDx),
              y: Math.round(start.y + snapDy),
              x1: Math.round(start.x1 + snapDx),
              y1: Math.round(start.y1 + snapDy),
              x2: Math.round(start.x2 + snapDx),
              y2: Math.round(start.y2 + snapDy),
            };
          }
          return {
            ...item,
            x: Math.round(start.x + snapDx),
            y: Math.round(start.y + snapDy),
          };
        });
        latestItemsRef.current = next;
        onChangeItems(next, false);
        return;
      }

      if (session.kind === 'resize') {
        const init = session.initialItem;
        const h = session.handle;
        let x = init.x;
        let y = init.y;
        let w = init.width;
        let ht = init.height;

        if (h.includes('e')) w = Math.max(24, init.width + dx);
        if (h.includes('s')) ht = Math.max(20, init.height + dy);
        if (h.includes('w')) {
          const nextW = Math.max(24, init.width - dx);
          x = init.x + (init.width - nextW);
          w = nextW;
        }
        if (h.includes('n')) {
          const nextH = Math.max(20, init.height - dy);
          y = init.y + (init.height - nextH);
          ht = nextH;
        }

        // Preserve aspect ratio on corner drag when Shift is pressed (or for images by default unless Alt held)
        const isCorner = h.length === 2;
        const lockRatio = isCorner && (e.shiftKey || ((init.kind === 'image' || init.kind === 'svg') && !e.altKey));
        if (lockRatio && init.height > 0) {
          const ratio = init.width / init.height;
          ht = Math.max(20, Math.round(w / ratio));
          if (h.includes('n')) y = init.y + (init.height - ht);
        }

        const next = latestItemsRef.current.map(item =>
          item.id === session.itemId
            ? { ...item, x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(ht) }
            : item,
        );
        latestItemsRef.current = next;
        onChangeItems(next, false);
        return;
      }

      if (session.kind === 'arrow-end') {
        const a = session.initialArrow;
        const nextX1 = session.endpoint === 'start' ? Math.round(a.x1 + dx) : a.x1;
        const nextY1 = session.endpoint === 'start' ? Math.round(a.y1 + dy) : a.y1;
        const nextX2 = session.endpoint === 'end' ? Math.round(a.x2 + dx) : a.x2;
        const nextY2 = session.endpoint === 'end' ? Math.round(a.y2 + dy) : a.y2;
        const next = latestItemsRef.current.map(item =>
          item.id === session.itemId && item.kind === 'arrow'
            ? {
                ...item,
                x1: nextX1,
                y1: nextY1,
                x2: nextX2,
                y2: nextY2,
                x: Math.min(nextX1, nextX2),
                y: Math.min(nextY1, nextY2),
                width: Math.max(24, Math.abs(nextX2 - nextX1)),
                height: Math.max(24, Math.abs(nextY2 - nextY1)),
              }
            : item,
        );
        latestItemsRef.current = next;
        onChangeItems(next, false);
      }
    };

    const onPointerUp = () => {
      const session = dragRef.current;
      if (!session) return;
      dragRef.current = null;
      setGuides([]);
      if (session.kind === 'marquee') {
        setMarqueeBox(null);
        const minX = Math.min(session.startX, session.curX);
        const maxX = Math.max(session.startX, session.curX);
        const minY = Math.min(session.startY, session.curY);
        const maxY = Math.max(session.startY, session.curY);
        if (maxX - minX > 4 || maxY - minY > 4) {
          const hit = latestItemsRef.current
            .filter(item => {
              if (item.hidden || item.locked) return false;
              const ix2 = item.x + item.width;
              const iy2 = item.y + item.height;
              return item.x <= maxX && ix2 >= minX && item.y <= maxY && iy2 >= minY;
            })
            .map(item => item.id);
          const merged = session.additive
            ? [...new Set([...session.baseSelectedIds, ...hit])]
            : hit;
          onSelectIds(merged);
        }
        return;
      }
      // Commit final drag state into undo history
      onChangeItems(latestItemsRef.current, true);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [zoom, artboard.width, artboard.height, onChangeItems, onSelectIds]);

  const startMove = (e: React.PointerEvent, item: CanvasItem) => {
    e.stopPropagation();
    if (editingTextId && editingTextId !== item.id) {
      setEditingTextId(null);
    }
    if (editingLabelId && editingLabelId !== item.id) {
      setEditingLabelId(null);
    }
    let nextSelected = selectedIds;
    if (e.shiftKey) {
      nextSelected = selectedIds.includes(item.id)
        ? selectedIds.filter(id => id !== item.id)
        : [...selectedIds, item.id];
      onSelectIds(nextSelected);
    } else if (!selectedIds.includes(item.id)) {
      nextSelected = [item.id];
      onSelectIds(nextSelected);
    }
    if (item.locked) return;
    const movingIds = nextSelected.filter(id => {
      const found = items.find(i => i.id === id);
      return found && !found.locked;
    });
    if (movingIds.length === 0) return;
    dragRef.current = {
      kind: 'move',
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialItems: items,
      movingIds,
    };
  };

  const startResize = (e: React.PointerEvent, item: CanvasItem, handle: ResizeHandle) => {
    e.stopPropagation();
    if (item.locked) return;
    dragRef.current = {
      kind: 'resize',
      handle,
      itemId: item.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialItem: item,
      initialItems: items,
    };
  };

  const startArrowEndpoint = (e: React.PointerEvent, arrow: CanvasArrowItem, endpoint: 'start' | 'end') => {
    e.stopPropagation();
    if (arrow.locked) return;
    dragRef.current = {
      kind: 'arrow-end',
      endpoint,
      itemId: arrow.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      initialArrow: arrow,
      initialItems: items,
    };
  };

  const nextZ = () => items.reduce((m, i) => Math.max(m, i.zIndex || 0), 0) + 1;

  const addText = (isPanelBadge = false) => {
    const letter = isPanelBadge ? computeNextPanelLetter(items) : '';
    const item: CanvasTextItem = {
      id: makeUid(isPanelBadge ? 'badge' : 'text'),
      kind: 'text',
      name: isPanelBadge ? `子图角标 ${letter}` : '文本标注',
      x: isPanelBadge ? 36 + (items.length % 5) * 30 : Math.round(artboard.width * 0.36),
      y: isPanelBadge ? 32 : Math.round(artboard.height * 0.12),
      width: isPanelBadge ? 38 : 260,
      height: isPanelBadge ? 34 : 44,
      rotation: 0,
      opacity: 1,
      zIndex: nextZ(),
      text: isPanelBadge ? letter : t('双击编辑科研标注'),
      fontSize: isPanelBadge ? 24 : 16,
      fontWeight: isPanelBadge ? 'bold' : 'normal',
      fontFamily: JOURNAL_STYLES[journalStyle]?.font || 'Arial, Helvetica, sans-serif',
      color: '#0F172A',
      align: isPanelBadge ? 'center' : 'left',
      isPanelBadge,
    };
    onChangeItems([...items, item], true);
    onSelectIds([item.id]);
  };

  const addShape = (variant: CanvasShapeVariant) => {
    const accent = palette[items.length % palette.length];
    const isMembrane = variant === 'membrane';
    const isDashed = variant === 'dashed-box';
    const item: CanvasShapeItem = {
      id: makeUid('shape'),
      kind: 'shape',
      name: SHAPE_OPTIONS.find(s => s.variant === variant)?.label || '模块框',
      x: Math.round(artboard.width * 0.25 + (items.length % 4) * 28),
      y: Math.round(artboard.height * 0.28 + (items.length % 4) * 24),
      width: isMembrane ? 340 : isDashed ? 280 : 180,
      height: isMembrane ? 44 : isDashed ? 200 : variant === 'pill' ? 46 : 92,
      rotation: 0,
      opacity: 1,
      zIndex: nextZ(),
      variant,
      fill: isDashed ? `${accent}10` : isMembrane ? '#FEF3C7' : `${accent}1C`,
      stroke: isMembrane ? '#D97706' : accent,
      strokeWidth: isDashed ? 1.8 : 2,
      strokeDasharray: isDashed ? '7 5' : undefined,
      label: isMembrane ? '' : t(isDashed ? '细胞分区 / 模块组' : '蛋白 / 过程节点'),
      labelColor: '#0F172A',
      fontSize: 14,
    };
    onChangeItems([...items, item], true);
    onSelectIds([item.id]);
    setOpenMenu('none');
  };

  const addArrow = (opt: (typeof ARROW_OPTIONS)[number]) => {
    const x1 = Math.round(artboard.width * 0.32);
    const y1 = Math.round(artboard.height * 0.5);
    const x2 = x1 + 170;
    const y2 = y1;
    const item: CanvasArrowItem = {
      id: makeUid('arrow'),
      kind: 'arrow',
      name: opt.label,
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      width: Math.abs(x2 - x1),
      height: 24,
      rotation: 0,
      opacity: 1,
      zIndex: nextZ(),
      x1,
      y1,
      x2,
      y2,
      stroke: opt.headStyle === 'tbar' ? '#DC2626' : '#1E293B',
      strokeWidth: 2.5,
      dashed: opt.dashed,
      curved: opt.curved,
      headStyle: opt.headStyle,
      label: '',
    };
    onChangeItems([...items, item], true);
    onSelectIds([item.id]);
    setOpenMenu('none');
  };

  const addBioIcon = (iconId: string) => {
    const def = getBioIcon(iconId);
    const item: CanvasIconItem = {
      id: makeUid('icon'),
      kind: 'icon',
      name: def.label,
      x: Math.round(artboard.width * 0.42 + (items.length % 4) * 24),
      y: Math.round(artboard.height * 0.36 + (items.length % 4) * 20),
      width: 88,
      height: 102,
      rotation: 0,
      opacity: 1,
      zIndex: nextZ(),
      iconId: def.id,
      color: def.defaultColor,
      secondaryColor: def.defaultSecondary,
      label: t(def.label),
    };
    onChangeItems([...items, item], true);
    onSelectIds([item.id]);
    setOpenMenu('none');
  };

  const patchSingle = (patch: Partial<CanvasItem>) => {
    if (!singleSelected) return;
    const next = items.map(item =>
      item.id === singleSelected.id ? ({ ...item, ...patch } as CanvasItem) : item,
    );
    onChangeItems(next, true);
  };

  const bringToFront = () => {
    if (!singleSelected) return;
    const maxZ = items.reduce((m, i) => Math.max(m, i.zIndex || 0), 0);
    patchSingle({ zIndex: maxZ + 1 });
  };

  const sendToBack = () => {
    if (!singleSelected) return;
    const minZ = items.reduce((m, i) => Math.min(m, i.zIndex || 0), 1);
    patchSingle({ zIndex: Math.max(0, minZ - 1) });
  };

  const duplicateSingle = () => {
    if (!singleSelected) return;
    const id = makeUid(singleSelected.kind);
    const clone: CanvasItem =
      singleSelected.kind === 'arrow'
        ? {
            ...singleSelected,
            id,
            name: `${singleSelected.name} 副本`,
            x: singleSelected.x + 28,
            y: singleSelected.y + 28,
            x1: singleSelected.x1 + 28,
            y1: singleSelected.y1 + 28,
            x2: singleSelected.x2 + 28,
            y2: singleSelected.y2 + 28,
            locked: false,
            zIndex: nextZ(),
          }
        : {
            ...singleSelected,
            id,
            name: `${singleSelected.name} 副本`,
            x: singleSelected.x + 28,
            y: singleSelected.y + 28,
            locked: false,
            zIndex: nextZ(),
          };
    onChangeItems([...items, clone], true);
    onSelectIds([id]);
  };

  const deleteSelected = () => {
    const drop = new Set(items.filter(i => selectedIds.includes(i.id) && !i.locked).map(i => i.id));
    if (drop.size === 0) return;
    onChangeItems(items.filter(i => !drop.has(i.id)), true);
    onSelectIds([]);
  };

  const handleAlign = (mode: AlignMode) => {
    onChangeItems(alignSelectedItems(items, selectedIds, mode), true);
  };

  const handleAutoArrange = () => {
    onChangeItems(autoArrangePanels(items, artboard, true), true);
  };

  const handleExportSvg = async () => {
    setExporting('svg');
    try {
      const svg = await exportCanvasToSvg(artboard, items);
      const safeName = (projectName || 'scientific-figure').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_');
      downloadBlob(`${safeName}.svg`, new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    } finally {
      setExporting('idle');
    }
  };

  const handleExportPng = async () => {
    setExporting('png');
    try {
      const safeName = (projectName || 'scientific-figure').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_');
      await exportCanvasToPng(artboard, items, `${safeName}-300dpi.png`, 3);
    } finally {
      setExporting('idle');
    }
  };

  const handleExportPptx = async () => {
    setExporting('pptx');
    try {
      const safeName = (projectName || 'scientific-figure').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_');
      await exportCanvasToPptx(artboard, items, `${safeName}.pptx`);
    } finally {
      setExporting('idle');
    }
  };

  const handleExportDrawio = async () => {
    setExporting('drawio');
    try {
      const safeName = (projectName || 'scientific-figure').replace(/[^A-Za-z0-9_\u4e00-\u9fa5-]/g, '_');
      await exportCanvasToDrawio(artboard, items, `${safeName}.drawio`);
    } finally {
      setExporting('idle');
    }
  };

  const handleDropOnCanvas = async (e: React.DragEvent) => {
    e.preventDefault();
    setDragOverCanvas(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      await onUploadImageFile(file);
    }
  };

  const renderShapeSvg = (item: CanvasShapeItem) => {
    const w = item.width;
    const h = item.height;
    const sw = item.strokeWidth || 2;
    return (
      <svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} className="block overflow-visible">
        {item.variant === 'ellipse' ? (
          <ellipse
            cx={w / 2}
            cy={h / 2}
            rx={Math.max(1, w / 2 - sw)}
            ry={Math.max(1, h / 2 - sw)}
            fill={item.fill}
            stroke={item.stroke}
            strokeWidth={sw}
            strokeDasharray={item.strokeDasharray}
          />
        ) : item.variant === 'membrane' ? (
          <g>
            <rect x={0} y={6} width={w} height={Math.max(4, h - 12)} rx={4} fill={item.fill} opacity={0.5} />
            {Array.from({ length: Math.max(2, Math.floor((w - 16) / 14) + 1) }, (_, idx) => {
              const x = 8 + idx * 14;
              return (
                <g key={idx}>
                  <circle cx={x} cy={8} r={4.5} fill={item.stroke} />
                  <line x1={x - 1.5} y1={12.5} x2={x - 1.5} y2={h / 2 - 1} stroke={item.stroke} strokeWidth={1.3} opacity={0.65} />
                  <line x1={x + 1.5} y1={12.5} x2={x + 1.5} y2={h / 2 - 1} stroke={item.stroke} strokeWidth={1.3} opacity={0.65} />
                  <circle cx={x} cy={h - 8} r={4.5} fill={item.stroke} />
                  <line x1={x - 1.5} y1={h - 12.5} x2={x - 1.5} y2={h / 2 + 1} stroke={item.stroke} strokeWidth={1.3} opacity={0.65} />
                  <line x1={x + 1.5} y1={h - 12.5} x2={x + 1.5} y2={h / 2 + 1} stroke={item.stroke} strokeWidth={1.3} opacity={0.65} />
                </g>
              );
            })}
          </g>
        ) : (
          <rect
            x={sw / 2}
            y={sw / 2}
            width={Math.max(1, w - sw)}
            height={Math.max(1, h - sw)}
            rx={item.variant === 'pill' ? h / 2 : item.variant === 'rounded' || item.variant === 'dashed-box' ? 12 : 2}
            fill={item.fill}
            stroke={item.stroke}
            strokeWidth={sw}
            strokeDasharray={item.variant === 'dashed-box' ? (item.strokeDasharray || '7 5') : item.strokeDasharray}
          />
        )}
        {item.label && (
          <text
            x={w / 2}
            y={item.variant === 'dashed-box' ? 22 : h / 2 + (item.fontSize || 14) * 0.35}
            textAnchor="middle"
            fontFamily="Arial, Helvetica, sans-serif"
            fontSize={item.fontSize || 14}
            fontWeight={600}
            fill={item.labelColor || '#0F172A'}
          >
            {item.label}
          </text>
        )}
      </svg>
    );
  };

  const renderArrowsLayer = () => {
    const arrows = sortedItems.filter((i): i is CanvasArrowItem => i.kind === 'arrow' && !i.hidden);
    if (arrows.length === 0) return null;
    return (
      <svg
        width={artboard.width}
        height={artboard.height}
        viewBox={`0 0 ${artboard.width} ${artboard.height}`}
        className="pointer-events-none absolute inset-0 overflow-visible"
        style={{ zIndex: 900 }}
      >
        <defs>
          {arrows.map(a => {
            const c = a.stroke || '#1E293B';
            return (
              <React.Fragment key={`def-${a.id}`}>
                {(a.headStyle === 'arrow' || a.headStyle === 'double') && (
                  <marker id={`mk-end-${a.id}`} viewBox="0 0 12 12" refX="10" refY="6" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
                    <path d="M1,1.5 L11,6 L1,10.5 L3.2,6 Z" fill={c} />
                  </marker>
                )}
                {a.headStyle === 'tbar' && (
                  <marker id={`mk-end-${a.id}`} viewBox="0 0 12 12" refX="8" refY="6" markerWidth="8" markerHeight="10" orient="auto">
                    <line x1="8" y1="1" x2="8" y2="11" stroke={c} strokeWidth="2.4" strokeLinecap="round" />
                  </marker>
                )}
                {a.headStyle === 'dot' && (
                  <marker id={`mk-end-${a.id}`} viewBox="0 0 12 12" refX="6" refY="6" markerWidth="7" markerHeight="7" orient="auto">
                    <circle cx="6" cy="6" r="4" fill={c} />
                  </marker>
                )}
                {a.headStyle === 'double' && (
                  <marker id={`mk-start-${a.id}`} viewBox="0 0 12 12" refX="2" refY="6" markerWidth="8" markerHeight="8" orient="auto">
                    <path d="M11,1.5 L1,6 L11,10.5 L8.8,6 Z" fill={c} />
                  </marker>
                )}
              </React.Fragment>
            );
          })}
        </defs>
        {arrows.map(a => {
          const isSelected = selectedIds.includes(a.id);
          const mx = (a.x1 + a.x2) / 2;
          const my = (a.y1 + a.y2) / 2;
          const cx = mx - (a.y2 - a.y1) * 0.18;
          const cy = my + (a.x2 - a.x1) * 0.18;
          const d = a.curved ? `M ${a.x1} ${a.y1} Q ${cx} ${cy} ${a.x2} ${a.y2}` : `M ${a.x1} ${a.y1} L ${a.x2} ${a.y2}`;
          const labelX = a.curved ? (a.x1 + 2 * cx + a.x2) / 4 : mx;
          const labelY = (a.curved ? (a.y1 + 2 * cy + a.y2) / 4 : my) - 8;

          return (
            <g key={a.id} opacity={a.opacity ?? 1} data-canvas-item={a.id}>
              {/* Wide transparent hit area for easy dragging */}
              <path
                d={d}
                fill="none"
                stroke="transparent"
                strokeWidth={16}
                className="pointer-events-auto cursor-move"
                onPointerDown={e => startMove(e, a)}
              />
              {isSelected && (
                <path
                  d={d}
                  fill="none"
                  stroke="#0EA5E9"
                  strokeOpacity={0.35}
                  strokeWidth={(a.strokeWidth || 2.5) + 6}
                  strokeLinecap="round"
                />
              )}
              <path
                d={d}
                fill="none"
                stroke={a.stroke || '#1E293B'}
                strokeWidth={a.strokeWidth || 2.5}
                strokeLinecap="round"
                strokeDasharray={a.dashed ? '7 5' : undefined}
                markerStart={a.headStyle === 'double' ? `url(#mk-start-${a.id})` : undefined}
                markerEnd={a.headStyle !== 'none' ? `url(#mk-end-${a.id})` : undefined}
              />
              {a.label && (
                <text
                  x={labelX}
                  y={labelY}
                  textAnchor="middle"
                  fontFamily="Arial, Helvetica, sans-serif"
                  fontSize={12}
                  fontWeight={600}
                  fill={a.stroke || '#1E293B'}
                >
                  {a.label}
                </text>
              )}
              {isSelected && !a.locked && (
                <>
                  <circle
                    cx={a.x1}
                    cy={a.y1}
                    r={6}
                    fill="#FFFFFF"
                    stroke="#0284C7"
                    strokeWidth={2}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={e => startArrowEndpoint(e, a, 'start')}
                  />
                  <circle
                    cx={a.x2}
                    cy={a.y2}
                    r={6}
                    fill="#0284C7"
                    stroke="#FFFFFF"
                    strokeWidth={2}
                    className="pointer-events-auto cursor-grab"
                    onPointerDown={e => startArrowEndpoint(e, a, 'end')}
                  />
                </>
              )}
            </g>
          );
        })}
      </svg>
    );
  };

  const matchesPreset = ARTBOARD_PRESETS.some(p =>
    p.presetId === artboard.presetId && p.width === artboard.width && p.height === artboard.height);

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-slate-100/80 dark:bg-slate-950">
      {/* Top Toolbar (z-40 sits strictly above z-0 artboard viewport so dropdowns/bio-icons never get occluded) */}
      <div className="relative z-40 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-white/95 px-3 py-2 text-xs backdrop-blur dark:border-slate-800 dark:bg-slate-900/95">
        {/* Left: Artboard preset + Journal style + Add Element controls */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="画板规格"
            value={matchesPreset ? artboard.presetId : 'custom'}
            onChange={e => {
              const found = ARTBOARD_PRESETS.find(p => p.presetId === e.target.value);
              if (found) onChangeArtboard({ ...found });
            }}
            className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {!matchesPreset && (
              <option value="custom">自定义 ({artboard.width}×{artboard.height})</option>
            )}
            {ARTBOARD_PRESETS.map(p => (
              <option key={p.presetId} value={p.presetId}>
                {p.label} ({p.width}×{p.height})
              </option>
            ))}
          </select>

          <select
            aria-label="期刊配色风格"
            value={journalStyle}
            onChange={e => onChangeJournalStyle(e.target.value as JournalStyleId)}
            className="h-7 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title={JOURNAL_STYLES[journalStyle]?.subtitle}
          >
            {Object.values(JOURNAL_STYLES).map(s => (
              <option key={s.id} value={s.id}>
                风格：{s.name}
              </option>
            ))}
          </select>

          <div className="hidden items-center gap-0.5 px-1 xl:flex" title="当前期刊调色板">
            {palette.slice(0, 5).map(hex => (
              <span
                key={hex}
                className="h-3 w-3 rounded-full border border-black/10"
                style={{ backgroundColor: hex }}
              />
            ))}
          </div>

          <span className="mx-0.5 h-4 w-px bg-slate-200 dark:bg-slate-700" />

          {/* Quick Add Components */}
          <button
            type="button"
            onClick={() => addText(false)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 font-medium text-slate-700 transition hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="添加可自由拖动编辑的文本标注"
          >
            <Type size={13} />
            <span>文本</span>
          </button>

          <button
            type="button"
            onClick={() => addText(true)}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 font-bold text-slate-700 transition hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="一键插入论文子图角标 (A/B/C/D)"
          >
            <span>A/B</span>
          </button>

          {/* Shapes Popover */}
          <div className="relative" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setOpenMenu(m => (m === 'shapes' ? 'none' : 'shapes'))}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition ${
                openMenu === 'shapes'
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
              title="添加通路节点框、虚线分区或细胞膜"
            >
              <Shapes size={13} />
              <span>模块框</span>
            </button>
            {openMenu === 'shapes' && (
              <div className="absolute left-0 top-8 z-50 w-56 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                {SHAPE_OPTIONS.map(opt => (
                  <button
                    key={opt.variant}
                    type="button"
                    onClick={() => addShape(opt.variant)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-100">{opt.label}</span>
                    <span className="text-[11px] text-slate-400">{opt.desc}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Arrows Popover */}
          <div className="relative" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setOpenMenu(m => (m === 'arrows' ? 'none' : 'arrows'))}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition ${
                openMenu === 'arrows'
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
              title="添加激活/抑制/双向调控箭头"
            >
              <ArrowRight size={13} />
              <span>箭头</span>
            </button>
            {openMenu === 'arrows' && (
              <div className="absolute left-0 top-8 z-50 w-52 rounded-lg border border-slate-200 bg-white p-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900">
                {ARROW_OPTIONS.map((opt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => addArrow(opt)}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <span className="font-medium text-slate-800 dark:text-slate-100">{opt.label}</span>
                    <span className="font-mono text-sm text-sky-600">{opt.symbol}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bio Icons Popover */}
          <div className="relative" onClick={e => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setOpenMenu(m => (m === 'icons' ? 'none' : 'icons'))}
              className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition ${
                openMenu === 'icons'
                  ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
              title="插入内置科研矢量生物/实验图标"
            >
              <Atom size={13} />
              <span>生物图标</span>
            </button>
            {openMenu === 'icons' && (
              <div className="absolute left-0 top-8 z-50 grid max-h-[65vh] w-80 grid-cols-3 gap-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
                {BIO_ICONS.map(icon => (
                  <button
                    key={icon.id}
                    type="button"
                    onClick={() => addBioIcon(icon.id)}
                    className="flex flex-col items-center gap-1 rounded-lg border border-transparent p-1.5 hover:border-sky-300 hover:bg-sky-50/60 dark:hover:bg-slate-800"
                  >
                    <div
                      className="h-9 w-9"
                      dangerouslySetInnerHTML={{
                        __html: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${icon.viewBox}" width="36" height="36">${icon.buildInner(icon.defaultColor, icon.defaultSecondary)}</svg>`,
                      }}
                    />
                    <span className="max-w-full truncate text-[10px] text-slate-600 dark:text-slate-300">
                      {icon.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => imageInputRef.current?.click()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 font-medium text-slate-700 transition hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="插入本地 PNG/SVG 科研子图到画板"
          >
            <ImagePlus size={13} />
            <span>插图</span>
          </button>
          <input
            ref={imageInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.svg"
            className="hidden"
            onChange={e => {
              const f = e.target.files?.[0];
              if (f) void onUploadImageFile(f);
              e.target.value = '';
            }}
          />
        </div>

        {/* Right: Arrange, Undo/Redo, Zoom, Export */}
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setLayersPanelOpen(open => !open)}
            className={`inline-flex h-7 items-center gap-1 rounded-md border px-2 font-medium transition ${
              layersPanelOpen
                ? 'border-sky-500 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                : 'border-slate-200 bg-white text-slate-700 hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
            }`}
            title="打开精细图层管理器（按名称筛选、定位、隐藏或锁定任意坐标轴/点/小块/文字）"
          >
            <Layers size={13} />
            <span>图层 ({items.length})</span>
          </button>

          <button
            type="button"
            onClick={handleAutoArrange}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 font-medium text-slate-700 hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            title="自动将画板上的多个图谱组件网格排版并添加 A/B/C 子图角标"
          >
            <LayoutGrid size={13} />
            <span className="hidden sm:inline">一键拼图</span>
          </button>

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-sky-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title="撤销 (Ctrl+Z)"
          >
            <Undo2 size={13} />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-600 hover:border-sky-400 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
            title="重做 (Ctrl+Y)"
          >
            <Redo2 size={13} />
          </button>

          <button
            type="button"
            onClick={() => setShowGrid(g => !g)}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border ${
              showGrid
                ? 'border-sky-400 bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-300'
                : 'border-slate-200 bg-white text-slate-500 dark:border-slate-700 dark:bg-slate-800'
            }`}
            title="显示/隐藏对齐网格"
          >
            <Grid size={13} />
          </button>

          <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setZoom(z => Math.max(0.25, Math.round((z - 0.1) * 100) / 100))}
              className="flex h-7 w-6 items-center justify-center text-slate-600 hover:text-sky-600 dark:text-slate-300"
              title="缩小"
            >
              <ZoomOut size={12} />
            </button>
            <button
              type="button"
              onClick={fitArtboard}
              className="px-1.5 text-[11px] font-medium tabular-nums text-slate-700 hover:text-sky-600 dark:text-slate-200"
              title="点击自适应窗口"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom(z => Math.min(2.5, Math.round((z + 0.1) * 100) / 100))}
              className="flex h-7 w-6 items-center justify-center text-slate-600 hover:text-sky-600 dark:text-slate-300"
              title="放大"
            >
              <ZoomIn size={12} />
            </button>
            <button
              type="button"
              onClick={fitArtboard}
              className="flex h-7 w-6 items-center justify-center border-l border-slate-200 text-slate-500 hover:text-sky-600 dark:border-slate-700 dark:text-slate-300"
              title="适应窗口"
            >
              <Maximize2 size={11} />
            </button>
          </div>

          <button
            type="button"
            disabled={exporting !== 'idle'}
            onClick={() => void handleExportSvg()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-600/30 bg-emerald-50 px-2.5 font-medium text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-500/40 dark:bg-emerald-950/60 dark:text-emerald-300"
            title="导出可直接在 Illustrator / Inkscape / PPT 二次编辑的矢量 SVG"
          >
            <Download size={12} />
            <span>SVG</span>
          </button>
          <button
            type="button"
            disabled={exporting !== 'idle'}
            onClick={() => void handleExportPng()}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-sky-600 px-2.5 font-medium text-white shadow-sm transition hover:bg-sky-700 disabled:opacity-50"
            title="导出 300+ DPI 出版级高清 PNG"
          >
            <Download size={12} />
            <span>PNG</span>
          </button>
          <button
            type="button"
            disabled={exporting !== 'idle'}
            onClick={() => void handleExportPptx()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-orange-500/35 bg-orange-50 px-2 font-medium text-orange-700 transition hover:bg-orange-100 disabled:opacity-50 dark:border-orange-500/40 dark:bg-orange-950/60 dark:text-orange-300"
            title="导出原生可编辑 PowerPoint (.pptx)"
          >
            <Download size={12} />
            <span>PPTX</span>
          </button>
          <button
            type="button"
            disabled={exporting !== 'idle'}
            onClick={() => void handleExportDrawio()}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-violet-500/35 bg-violet-50 px-2 font-medium text-violet-700 transition hover:bg-violet-100 disabled:opacity-50 dark:border-violet-500/40 dark:bg-violet-950/60 dark:text-violet-300"
            title="导出原生可编辑 diagrams.net (.drawio)"
          >
            <Download size={12} />
            <span>draw.io</span>
          </button>
        </div>
      </div>

      {/* Interactive Artboard Viewport + Floating Layers Drawer */}
      <div className="relative z-0 flex min-h-0 flex-1 overflow-hidden">
      <div
        ref={viewportRef}
        onDragOver={e => {
          e.preventDefault();
          setDragOverCanvas(true);
        }}
        onDragLeave={() => setDragOverCanvas(false)}
        onDrop={e => void handleDropOnCanvas(e)}
        onPointerDown={e => {
          setEditingTextId(null);
          setEditingLabelId(null);
          const rect = artboardRef.current?.getBoundingClientRect();
          if (rect && e.button === 0) {
            const startX = (e.clientX - rect.left) / zoom;
            const startY = (e.clientY - rect.top) / zoom;
            dragRef.current = {
              kind: 'marquee',
              startX,
              startY,
              curX: startX,
              curY: startY,
              additive: e.shiftKey,
              baseSelectedIds: selectedIds,
            };
          }
          if (!e.shiftKey) onSelectIds([]);
        }}
        className={`relative z-0 flex-1 overflow-auto p-8 transition ${
          dragOverCanvas ? 'bg-sky-50/70 ring-2 ring-inset ring-sky-400 dark:bg-sky-950/30' : ''
        }`}
        style={{
          backgroundImage: 'radial-gradient(rgba(148,163,184,0.28) 1px, transparent 1px)',
          backgroundSize: '18px 18px',
        }}
      >
        <div
          className="relative mx-auto shadow-2xl ring-1 ring-slate-300/80 dark:ring-slate-700"
          style={{
            width: Math.round(artboard.width * zoom),
            height: Math.round(artboard.height * zoom),
          }}
        >
          {/* Artboard Root at Native Logical Pixel Space */}
          <div
            ref={artboardRef}
            data-testid="figure-artboard"
            className="relative origin-top-left select-none overflow-hidden"
            style={{
              width: artboard.width,
              height: artboard.height,
              transform: `scale(${zoom})`,
              backgroundColor: artboard.background || '#FFFFFF',
              backgroundImage: showGrid
                ? 'linear-gradient(to right, rgba(148,163,184,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.14) 1px, transparent 1px)'
                : undefined,
              backgroundSize: showGrid ? '24px 24px' : undefined,
            }}
          >
            {/* Empty Artboard Guidance */}
            {items.length === 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-10 text-center">
                <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 ring-1 ring-sky-200">
                  <Sparkles size={26} />
                </div>
                <p className="text-lg font-semibold text-slate-700">自由组件科研画板</p>
                <p className="mt-1.5 max-w-md text-sm text-slate-500">
                  直接上传本地或集群数据（可选），在右侧对话框说出你想画的图表、信号通路或图形摘要（TOC），AI 将自动判断并调用最佳科研绘图技能；生成的统计图与机制模块均支持自由拖动、缩放、对齐与出版级导出。
                </p>
                <p className="mt-3 text-xs text-slate-400">
                  也支持直接拖拽本地 PNG / SVG 图片到此画板，或使用上方工具栏添加模块框、箭头与生物图标
                </p>
              </div>
            )}

            {/* Non-arrow movable components */}
            {sortedItems
              .filter(item => item.kind !== 'arrow' && !item.hidden)
              .map(item => {
                const isSelected = selectedIds.includes(item.id);
                const isEditing = editingTextId === item.id;
                return (
                  <div
                    key={item.id}
                    data-canvas-item={item.id}
                    title={layerName(item.name)}
                    onPointerDown={e => startMove(e, item)}
                    onDoubleClick={e => {
                      e.stopPropagation();
                      if (item.kind === 'text' && !item.locked) {
                        setEditingTextId(item.id);
                      } else if ((item.kind === 'shape' || item.kind === 'icon') && !item.locked) {
                        setEditingLabelId(item.id);
                      } else if ((item.kind === 'image' || item.kind === 'svg') && item.script) {
                        onInspectScript(item);
                      }
                    }}
                    style={{
                      position: 'absolute',
                      left: item.x,
                      top: item.y,
                      width: item.width,
                      height: item.height,
                      transform: item.rotation ? `rotate(${item.rotation}deg)` : undefined,
                      opacity: item.opacity ?? 1,
                      zIndex: item.zIndex || 1,
                    }}
                    className={`group ${item.locked ? 'cursor-default' : 'cursor-move'} ${
                      isSelected
                        ? 'ring-2 ring-sky-500 ring-offset-1'
                        : 'hover:ring-1 hover:ring-sky-400/70'
                    }`}
                  >
                    {/* Content by kind */}
                    {(item.kind === 'svg' || item.kind === 'image') && (
                      item.svgMarkup ? (
                        <SvgPreview markup={item.svgMarkup} label={layerName(item.name)} />
                      ) : item.kind === 'image' && (
                        <img
                          src={item.src}
                          alt={layerName(item.name)}
                          draggable={false}
                          className="h-full w-full select-none"
                          style={{ objectFit: item.preserveAspectRatio === false ? 'fill' : 'contain' }}
                        />
                      )
                    )}

                    {item.kind === 'shape' && (
                      <div className="relative h-full w-full">
                        {renderShapeSvg(item)}
                        {editingLabelId === item.id && (
                          <input
                            autoFocus
                            type="text"
                            value={item.label || ''}
                            onPointerDown={e => e.stopPropagation()}
                            onChange={e => {
                              const val = e.target.value;
                              onChangeItems(
                                items.map(i => (i.id === item.id && i.kind === 'shape' ? { ...i, label: val } : i)),
                                false,
                              );
                            }}
                            onKeyDown={e => {
                              if (e.key === 'Enter' || e.key === 'Escape') {
                                setEditingLabelId(null);
                                onChangeItems(latestItemsRef.current, true);
                              }
                            }}
                            onBlur={() => {
                              setEditingLabelId(null);
                              onChangeItems(latestItemsRef.current, true);
                            }}
                            className="absolute inset-x-2 top-1/2 -translate-y-1/2 rounded border border-sky-500 bg-white/95 px-2 py-1 text-center text-xs font-semibold text-slate-900 shadow outline-none"
                          />
                        )}
                      </div>
                    )}

                    {item.kind === 'icon' && (() => {
                      const def = getBioIcon(item.iconId);
                      const inner = def.buildInner(item.color || def.defaultColor, item.secondaryColor || def.defaultSecondary);
                      return (
                        <div className="relative flex h-full w-full flex-col items-center justify-between">
                          <div className="min-h-0 w-full flex-1">
                            <SvgPreview label={layerName(item.name)} markup={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${def.viewBox}">${inner}</svg>`} />
                          </div>
                          {editingLabelId === item.id ? (
                            <input
                              autoFocus
                              type="text"
                              value={item.label || ''}
                              onPointerDown={e => e.stopPropagation()}
                              onChange={e => {
                                const val = e.target.value;
                                onChangeItems(
                                  items.map(i => (i.id === item.id && i.kind === 'icon' ? { ...i, label: val } : i)),
                                  false,
                                );
                              }}
                              onKeyDown={e => {
                                if (e.key === 'Enter' || e.key === 'Escape') {
                                  setEditingLabelId(null);
                                  onChangeItems(latestItemsRef.current, true);
                                }
                              }}
                              onBlur={() => {
                                setEditingLabelId(null);
                                onChangeItems(latestItemsRef.current, true);
                              }}
                              className="w-full rounded border border-sky-500 bg-white px-1 py-0.5 text-center text-[11px] font-semibold text-slate-900 outline-none"
                            />
                          ) : item.label ? (
                            <div data-user-content="true" className="w-full truncate text-center text-[12px] font-semibold leading-tight text-slate-800">
                              {item.label}
                            </div>
                          ) : null}
                        </div>
                      );
                    })()}

                    {item.kind === 'text' && (
                      isEditing ? (
                        <textarea
                          autoFocus
                          value={item.text}
                          onPointerDown={e => e.stopPropagation()}
                          onChange={e => {
                            const val = e.target.value;
                            onChangeItems(
                              items.map(i => (i.id === item.id && i.kind === 'text' ? { ...i, text: val } : i)),
                              false,
                            );
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Escape') {
                              setEditingTextId(null);
                              onChangeItems(latestItemsRef.current, true);
                            }
                          }}
                          onBlur={() => {
                            setEditingTextId(null);
                            onChangeItems(latestItemsRef.current, true);
                          }}
                          className="h-full w-full resize-none rounded border border-sky-500 bg-white/95 p-1 outline-none"
                          style={{
                            fontSize: item.fontSize,
                            fontWeight: item.fontWeight,
                            fontStyle: item.fontStyle || 'normal',
                            fontFamily: item.fontFamily,
                            color: item.color,
                            textAlign: item.align,
                          }}
                        />
                      ) : (
                        <div
                          data-user-content="true"
                          className="h-full w-full whitespace-pre-wrap break-words leading-snug"
                          style={{
                            fontSize: item.fontSize,
                            fontWeight: item.fontWeight,
                            fontStyle: item.fontStyle || 'normal',
                            fontFamily: item.fontFamily,
                            color: item.color,
                            textAlign: item.align,
                            backgroundColor: item.backgroundColor || 'transparent',
                            border: item.borderColor ? `1.5px solid ${item.borderColor}` : undefined,
                            borderRadius: item.borderRadius ?? 6,
                            padding: item.padding ?? (item.backgroundColor ? 8 : 2),
                          }}
                        >
                          {item.text}
                        </div>
                      )
                    )}

                    {/* Floating badge for script-backed plots */}
                    {(item.kind === 'image' || item.kind === 'svg') && item.script && isSelected && (
                      <button
                        type="button"
                        onPointerDown={e => e.stopPropagation()}
                        onClick={e => {
                          e.stopPropagation();
                          onInspectScript(item);
                        }}
                        className="absolute -top-7 right-0 inline-flex items-center gap-1 rounded bg-slate-900/90 px-2 py-0.5 text-[11px] font-medium text-white shadow hover:bg-sky-600"
                        title="查看/修改并重新运行绘图代码"
                      >
                        <Code2 size={11} />
                        <span>代码</span>
                      </button>
                    )}

                    {/* 8-point resize handles on single selected unlocked item */}
                    {isSelected && selectedIds.length === 1 && !item.locked && !isEditing && (
                      <>
                        {(['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as ResizeHandle[]).map(h => {
                          const posClass: Record<ResizeHandle, string> = {
                            nw: '-left-1.5 -top-1.5 cursor-nwse-resize',
                            n: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize',
                            ne: '-right-1.5 -top-1.5 cursor-nesw-resize',
                            e: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize',
                            se: '-bottom-1.5 -right-1.5 cursor-nwse-resize',
                            s: 'left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize',
                            sw: '-bottom-1.5 -left-1.5 cursor-nesw-resize',
                            w: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize',
                          };
                          return (
                            <div
                              key={h}
                              data-resize-handle={h}
                              onPointerDown={e => startResize(e, item, h)}
                              className={`absolute h-3 w-3 rounded-sm border border-sky-600 bg-white shadow ${posClass[h]}`}
                            />
                          );
                        })}
                      </>
                    )}
                  </div>
                );
              })}

            {/* Arrow vector layer */}
            {renderArrowsLayer()}

            {/* Magnetic alignment guides */}
            {guides.map((g, i) =>
              g.orientation === 'v' ? (
                <div
                  key={`gv-${i}`}
                  className="pointer-events-none absolute bottom-0 top-0 w-px bg-sky-500"
                  style={{ left: g.pos, zIndex: 1000 }}
                />
              ) : (
                <div
                  key={`gh-${i}`}
                  className="pointer-events-none absolute left-0 right-0 h-px bg-sky-500"
                  style={{ top: g.pos, zIndex: 1000 }}
                />
              ),
            )}

            {/* Rubber-band marquee box selection */}
            {marqueeBox && marqueeBox.w > 2 && marqueeBox.h > 2 && (
              <div
                className="pointer-events-none absolute border border-sky-500 bg-sky-500/15"
                style={{
                  left: marqueeBox.x,
                  top: marqueeBox.y,
                  width: marqueeBox.w,
                  height: marqueeBox.h,
                  zIndex: 1100,
                }}
              />
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Fine-Grained Layers Inspector Drawer */}
      {layersPanelOpen && (
        <aside
          aria-label="图层管理器"
          className="flex w-60 shrink-0 flex-col border-l border-slate-200/80 bg-white/95 text-xs backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
        >
          <div className="flex items-center justify-between border-b border-slate-200/80 px-2.5 py-2 dark:border-slate-800">
            <span className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Layers size={13} className="text-sky-600" />
              精细图层 ({items.length})
            </span>
            <button
              type="button"
              onClick={() => setLayersPanelOpen(false)}
              className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
              aria-label="关闭图层管理器"
            >
              <X size={13} />
            </button>
          </div>
          <div className="border-b border-slate-200/60 p-2 dark:border-slate-800">
            <div className="relative">
              <Search size={12} className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="search"
                value={layerQuery}
                onChange={e => setLayerQuery(e.target.value)}
                placeholder="筛选：X轴 / 刻度 / 点 / 小块 / 文字"
                className="w-full rounded border border-slate-200 bg-slate-50 py-1 pl-6 pr-2 text-[11px] text-slate-700 outline-none focus:border-sky-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              />
            </div>
          </div>
          <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
            {[...sortedItems]
              .reverse()
              .filter(item => {
                const q = layerQuery.trim().toLowerCase();
                if (!q) return true;
                const hay = `${item.name} ${layerName(item.name)} ${item.kind} ${item.kind === 'text' ? item.text : ''}`.toLowerCase();
                return hay.includes(q);
              })
              .map(item => {
                const isSelected = selectedIds.includes(item.id);
                const badge = item.kind === 'text' ? 'T' : item.kind === 'svg' ? 'V' : item.kind === 'arrow' ? '→' : item.kind === 'icon' ? '✦' : '□';
                return (
                  <div
                    key={`layer-${item.id}`}
                    onClick={e => {
                      if (e.shiftKey) {
                        onSelectIds(isSelected ? selectedIds.filter(id => id !== item.id) : [...selectedIds, item.id]);
                      } else {
                        onSelectIds([item.id]);
                      }
                    }}
                    className={`flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 transition ${
                      isSelected
                        ? 'bg-sky-50 text-sky-700 ring-1 ring-sky-300 dark:bg-sky-900/40 dark:text-sky-200'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    } ${item.hidden ? 'opacity-45' : ''}`}
                  >
                    <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-100 font-mono text-[10px] font-bold text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {badge}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[11px]" title={item.kind === 'text' ? item.text : layerName(item.name)}>
                      {layerName(item.name)}
                    </span>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        onChangeItems(items.map(i => (i.id === item.id ? { ...i, hidden: !i.hidden } : i)), true);
                      }}
                      className="rounded p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                      title={item.hidden ? '显示图层' : '隐藏图层'}
                    >
                      {item.hidden ? <EyeOff size={11} /> : <Eye size={11} />}
                    </button>
                    <button
                      type="button"
                      onClick={e => {
                        e.stopPropagation();
                        onChangeItems(items.map(i => (i.id === item.id ? { ...i, locked: !i.locked } : i)), true);
                      }}
                      className={`rounded p-0.5 ${item.locked ? 'text-amber-600' : 'text-slate-400 hover:text-slate-700'}`}
                      title={item.locked ? '解锁' : '锁定'}
                    >
                      {item.locked ? <Lock size={11} /> : <Unlock size={11} />}
                    </button>
                  </div>
                );
              })}
          </div>
        </aside>
      )}
      </div>

      {/* Bottom Selected Component Property Strip */}
      <div className="flex min-h-[42px] flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 bg-white/95 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900/95">
        {selectedItems.length === 0 ? (
          <div className="flex items-center gap-3 text-slate-500 dark:text-slate-400">
            <span>共 {items.length} 个组件</span>
            <span>·</span>
            <span>画板 {artboard.width} × {artboard.height} px ({artboard.dpi} DPI)</span>
            <span>·</span>
            <span>提示：拖拽空白处可框选多图层，点击任意坐标轴/点/小块可移动改色，双击任意文字直接修改</span>
          </div>
        ) : selectedItems.length > 1 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-sky-600">已选中 {selectedItems.length} 个组件</span>
            <span className="mx-1 h-4 w-px bg-slate-200 dark:bg-slate-700" />
            <button type="button" onClick={() => handleAlign('left')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="左对齐"><AlignStartVertical size={14} /></button>
            <button type="button" onClick={() => handleAlign('center-x')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="水平居中"><AlignCenterVertical size={14} /></button>
            <button type="button" onClick={() => handleAlign('right')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="右对齐"><AlignEndVertical size={14} /></button>
            <button type="button" onClick={() => handleAlign('top')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="顶对齐"><AlignStartHorizontal size={14} /></button>
            <button type="button" onClick={() => handleAlign('center-y')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="垂直居中"><AlignCenterHorizontal size={14} /></button>
            <button type="button" onClick={() => handleAlign('bottom')} className="rounded p-1 hover:bg-slate-100 dark:hover:bg-slate-800" title="底对齐"><AlignEndHorizontal size={14} /></button>
            {selectedItems.length >= 3 && (
              <>
                <button type="button" onClick={() => handleAlign('distribute-h')} className="rounded border border-slate-200 px-1.5 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">水平等距</button>
                <button type="button" onClick={() => handleAlign('distribute-v')} className="rounded border border-slate-200 px-1.5 py-0.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800">垂直等距</button>
              </>
            )}
            <button
              type="button"
              onClick={deleteSelected}
              className="ml-2 inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-rose-600 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300"
            >
              <Trash2 size={12} />
              <span>删除所选</span>
            </button>
          </div>
        ) : singleSelected ? (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <span className="max-w-[140px] truncate font-semibold text-slate-800 dark:text-slate-100" title={layerName(singleSelected.name)}>
                {layerName(singleSelected.name)}
              </span>

              {/* Coordinates */}
              {singleSelected.kind !== 'arrow' && (
                <div className="flex items-center gap-1 text-[11px] text-slate-500">
                  <label className="flex items-center gap-0.5">
                    X
                    <input
                      type="number"
                      value={Math.round(singleSelected.x)}
                      onChange={e => patchSingle({ x: Number(e.target.value) || 0 })}
                      className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    />
                  </label>
                  <label className="flex items-center gap-0.5">
                    Y
                    <input
                      type="number"
                      value={Math.round(singleSelected.y)}
                      onChange={e => patchSingle({ y: Number(e.target.value) || 0 })}
                      className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    />
                  </label>
                  <label className="flex items-center gap-0.5">
                    W
                    <input
                      type="number"
                      value={Math.round(singleSelected.width)}
                      onChange={e => patchSingle({ width: Math.max(20, Number(e.target.value) || 20) })}
                      className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    />
                  </label>
                  <label className="flex items-center gap-0.5">
                    H
                    <input
                      type="number"
                      value={Math.round(singleSelected.height)}
                      onChange={e => patchSingle({ height: Math.max(20, Number(e.target.value) || 20) })}
                      className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    />
                  </label>
                  <label className="flex items-center gap-0.5" title="旋转角度">
                    °
                    <input
                      type="number"
                      value={Math.round(singleSelected.rotation || 0)}
                      onChange={e => patchSingle({ rotation: Number(e.target.value) || 0 })}
                      className="w-11 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    />
                  </label>
                </div>
              )}

              {/* Text-specific controls (direct text input + font + size + B/I + color) */}
              {singleSelected.kind === 'text' && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="编辑文本内容"
                    value={singleSelected.text}
                    onChange={e => patchSingle({ text: e.target.value })}
                    className="w-36 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    placeholder="编辑文字..."
                    title="直接修改文字内容（含旋转坐标轴与刻度文字）"
                  />
                  <select
                    aria-label="字体"
                    value={singleSelected.fontFamily}
                    onChange={e => patchSingle({ fontFamily: e.target.value })}
                    className="rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    title="字体"
                  >
                    <option value="Arial, Helvetica, sans-serif">Arial</option>
                    <option value="Helvetica, Arial, sans-serif">Helvetica</option>
                    <option value="Times New Roman, serif">Times</option>
                    <option value="Microsoft YaHei, PingFang SC, sans-serif">微软雅黑</option>
                  </select>
                  <input
                    type="number"
                    min={8}
                    max={96}
                    value={singleSelected.fontSize}
                    onChange={e => patchSingle({ fontSize: Math.max(8, Number(e.target.value) || 14) })}
                    className="w-12 rounded border border-slate-200 bg-slate-50 px-1 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    title="字号"
                  />
                  <button
                    type="button"
                    onClick={() => patchSingle({ fontWeight: singleSelected.fontWeight === 'bold' ? 'normal' : 'bold' })}
                    className={`rounded border px-1.5 py-0.5 font-bold ${singleSelected.fontWeight === 'bold' ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200'}`}
                    title="加粗"
                  >
                    B
                  </button>
                  <button
                    type="button"
                    onClick={() => patchSingle({ fontStyle: singleSelected.fontStyle === 'italic' ? 'normal' : 'italic' })}
                    className={`rounded border px-1.5 py-0.5 ${singleSelected.fontStyle === 'italic' ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200'}`}
                    title="斜体（基因名规范）"
                  >
                    <Italic size={11} />
                  </button>
                  <input
                    type="color"
                    value={singleSelected.color?.startsWith('#') && singleSelected.color.length === 7 ? singleSelected.color : '#0F172A'}
                    onChange={e => patchSingle({ color: e.target.value })}
                    className="h-6 w-6 cursor-pointer rounded border border-slate-200"
                    title="文字颜色"
                  />
                </div>
              )}

              {/* SVG vector recolor controls (points, bars, blocks, axes, threshold lines) */}
              {((singleSelected.kind === 'svg') || (singleSelected.kind === 'image' && Boolean(singleSelected.svgMarkup))) && (() => {
                const rawSvg = singleSelected.kind === 'svg' ? singleSelected.svgMarkup : (singleSelected.svgMarkup || '');
                const curColors = extractPrimarySvgColors(rawSvg);
                const applySvgRecolor = (opts: { fill?: string; stroke?: string }) => {
                  const nextSvg = recolorSvgMarkup(rawSvg, opts);
                  patchSingle({ svgMarkup: nextSvg } as Partial<CanvasItem>);
                };
                return (
                  <div className="flex items-center gap-1.5">
                    <label className="flex items-center gap-0.5 text-[11px] text-slate-500" title="修改该点/小块/图元的填充色">
                      填
                      <input
                        type="color"
                        aria-label="矢量填充色"
                        value={curColors.fill}
                        onChange={e => applySvgRecolor({ fill: e.target.value })}
                        className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                      />
                    </label>
                    <label className="flex items-center gap-0.5 text-[11px] text-slate-500" title="修改该坐标轴/线条/边框的描边色">
                      线
                      <input
                        type="color"
                        aria-label="矢量描边色"
                        value={curColors.stroke}
                        onChange={e => applySvgRecolor({ stroke: e.target.value })}
                        className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                      />
                    </label>
                    <div className="hidden items-center gap-0.5 lg:flex" title="一键套用当前期刊调色板">
                      {palette.slice(0, 5).map(hex => (
                        <button
                          key={`recolor-${hex}`}
                          type="button"
                          onClick={() => applySvgRecolor({ fill: hex })}
                          className="h-4 w-4 rounded-full border border-black/15 transition hover:scale-110"
                          style={{ backgroundColor: hex }}
                          title={`改填充为 ${hex}`}
                        />
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Shape-specific controls */}
              {singleSelected.kind === 'shape' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={singleSelected.label || ''}
                    placeholder="模块标签..."
                    onChange={e => patchSingle({ label: e.target.value })}
                    className="w-28 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  />
                  <label className="flex items-center gap-0.5 text-[11px] text-slate-500">
                    填
                    <input
                      type="color"
                      value={singleSelected.fill.startsWith('#') && singleSelected.fill.length === 7 ? singleSelected.fill : '#E0F2FE'}
                      onChange={e => patchSingle({ fill: e.target.value })}
                      className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                    />
                  </label>
                  <label className="flex items-center gap-0.5 text-[11px] text-slate-500">
                    框
                    <input
                      type="color"
                      value={singleSelected.stroke || '#3C5488'}
                      onChange={e => patchSingle({ stroke: e.target.value })}
                      className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                    />
                  </label>
                </div>
              )}

              {/* Arrow-specific controls */}
              {singleSelected.kind === 'arrow' && (
                <div className="flex items-center gap-1.5">
                  <select
                    value={singleSelected.headStyle}
                    onChange={e => patchSingle({ headStyle: e.target.value as CanvasArrowHead })}
                    className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <option value="arrow">激活箭头 →</option>
                    <option value="tbar">抑制 T 型 ⊣</option>
                    <option value="double">双向 ↔</option>
                    <option value="dot">圆点 —●</option>
                    <option value="none">无端点 —</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => patchSingle({ dashed: !singleSelected.dashed })}
                    className={`rounded border px-1.5 py-0.5 ${singleSelected.dashed ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200'}`}
                  >
                    虚线
                  </button>
                  <button
                    type="button"
                    onClick={() => patchSingle({ curved: !singleSelected.curved })}
                    className={`rounded border px-1.5 py-0.5 ${singleSelected.curved ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-slate-200'}`}
                  >
                    曲线
                  </button>
                  <input
                    type="text"
                    value={singleSelected.label || ''}
                    placeholder="箭头标注..."
                    onChange={e => patchSingle({ label: e.target.value })}
                    className="w-24 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="color"
                    value={singleSelected.stroke || '#1E293B'}
                    onChange={e => patchSingle({ stroke: e.target.value })}
                    className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                  />
                </div>
              )}

              {/* Icon-specific controls */}
              {singleSelected.kind === 'icon' && (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={singleSelected.label || ''}
                    placeholder="图标标注..."
                    onChange={e => patchSingle({ label: e.target.value })}
                    className="w-24 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 dark:border-slate-700 dark:bg-slate-800"
                  />
                  <input
                    type="color"
                    value={singleSelected.color || '#3C5488'}
                    onChange={e => patchSingle({ color: e.target.value })}
                    className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                    title="主色"
                  />
                  <input
                    type="color"
                    value={singleSelected.secondaryColor || '#4DBBD5'}
                    onChange={e => patchSingle({ secondaryColor: e.target.value })}
                    className="h-5 w-5 cursor-pointer rounded border border-slate-200"
                    title="辅色"
                  />
                </div>
              )}
            </div>

            {/* Right Action Buttons */}
            <div className="flex items-center gap-1">
              {singleSelected.groupId && items.filter(i => i.groupId === singleSelected.groupId).length >= 2 && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectIds(items.filter(i => i.groupId === singleSelected.groupId && !i.hidden).map(i => i.id))
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                  title="一键选中同组的所有子图、图例与标注，方便整体移动"
                >
                  <Layers size={12} />
                  <span>选中整组 ({items.filter(i => i.groupId === singleSelected.groupId).length})</span>
                </button>
              )}
              {onDecomposeItem && ((singleSelected.kind === 'svg') || (singleSelected.kind === 'image' && Boolean(singleSelected.svgMarkup))) && (
                <button
                  type="button"
                  onClick={() => void onDecomposeItem(singleSelected, 'atomic')}
                  className="inline-flex items-center gap-1 rounded-md border border-violet-200 bg-violet-50 px-2 py-1 font-medium text-violet-700 hover:bg-violet-100 dark:border-violet-800 dark:bg-violet-950/60 dark:text-violet-300"
                  title="将该矢量图层彻底拆散为单个点、单个小块、单条线段与独立文字"
                >
                  <Ungroup size={12} />
                  <span>精细拆散</span>
                </button>
              )}
              {(singleSelected.kind === 'image' || singleSelected.kind === 'svg') && singleSelected.script && (
                <button
                  type="button"
                  onClick={() => onInspectScript(singleSelected)}
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 font-medium text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/60 dark:text-indigo-300"
                >
                  <Code2 size={12} />
                  <span>查看/重跑代码</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onAskAiAboutItem(singleSelected)}
                className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-300"
                title="让 AI 对话框针对该组件进行配色、布局或内容微调"
              >
                <Sparkles size={12} />
                <span>AI 微调</span>
              </button>
              <button type="button" onClick={bringToFront} className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" title="置于顶层"><ArrowUpToLine size={13} /></button>
              <button type="button" onClick={sendToBack} className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" title="置于底层"><ArrowDownToLine size={13} /></button>
              <button type="button" onClick={duplicateSingle} className="rounded p-1 text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800" title="复制组件 (Ctrl+D)"><Copy size={13} /></button>
              <button
                type="button"
                onClick={() => patchSingle({ locked: !singleSelected.locked })}
                className={`rounded p-1 ${singleSelected.locked ? 'bg-amber-100 text-amber-700' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}
                title={singleSelected.locked ? '解锁组件' : '锁定位置'}
              >
                {singleSelected.locked ? <Lock size={13} /> : <Unlock size={13} />}
              </button>
              <button
                type="button"
                onClick={deleteSelected}
                className="rounded p-1 text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                title="删除组件 (Delete)"
              >
                <Trash2 size={13} />
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
