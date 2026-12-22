import { useWorkflowLocale, useWorkflowText } from '../../i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Atom,
  BookOpen,
  Database,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Folder,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Search,
  Server,
  Shapes,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  FIGURE_SKILL_CATEGORIES,
  type CanvasItem,
  type FigureDataSource,
  type FigureSkillCategory,
  type FigureSkillMeta,
} from '@/shared/figureStudio';
import type { FileEntry } from '@/shared/fileTransfer';
import { listRemoteFiles } from '../file-transfer/api';
import {
  attachClusterDataFile,
  attachDemoDataset,
  fetchPlottingSkillDetail,
  uploadLocalFigureFile,
} from './api';

export interface ConnectedClusterOption {
  sessionId: string;
  label: string;
  home?: string;
}

interface FigureSkillPickerProps {
  skills: FigureSkillMeta[];
  loadingSkills: boolean;
  selectedSkillIds: string[];
  dataSources: FigureDataSource[];
  items: CanvasItem[];
  selectedItemIds: string[];
  clusters: ConnectedClusterOption[];
  activeClusterSessionId?: string | null;
  onToggleSkill: (skillId: string) => void;
  onUseSkillPrompt: (skill: FigureSkillMeta) => void;
  onAddDataSource: (ds: FigureDataSource) => void;
  onRemoveDataSource: (id: string) => void;
  onAddUploadedImage: (payload: { name: string; url: string; svgMarkup?: string }) => void;
  onPromptWithDataset: (ds: FigureDataSource) => void;
  onSelectItemIds: (ids: string[]) => void;
  onChangeItems: (next: CanvasItem[], recordHistory?: boolean) => void;
}

const MODE_LABELS: Record<FigureSkillMeta['mode'], { text: string; cls: string }> = {
  'data-plot': { text: '数据绘图', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800' },
  schematic: { text: '矢量机制图', cls: 'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/50 dark:text-violet-300 dark:border-violet-800' },
  layout: { text: '排版规范', cls: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800' },
};

const DEMO_DATASETS: Array<{ id: 'volcano-deg' | 'expression-heatmap' | 'kegg-enrichment'; title: string; desc: string }> = [
  { id: 'volcano-deg', title: 'RNA-seq 差异表达表', desc: '180 基因 · log2FC / padj / baseMean' },
  { id: 'expression-heatmap', title: '多组学表达矩阵', desc: '18 基因 × 6 样本（Ctrl / Treat）' },
  { id: 'kegg-enrichment', title: 'KEGG 通路富集表', desc: '14 通路 · RichFactor / Count / padj' },
];

function formatBytes(size?: number): string {
  if (!size || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export default function FigureSkillPicker({
  skills,
  loadingSkills,
  selectedSkillIds,
  dataSources,
  items,
  selectedItemIds,
  clusters,
  activeClusterSessionId,
  onToggleSkill,
  onUseSkillPrompt,
  onAddDataSource,
  onRemoveDataSource,
  onAddUploadedImage,
  onPromptWithDataset,
  onSelectItemIds,
  onChangeItems,
}: FigureSkillPickerProps) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [paneTab, setPaneTab] = useState<'skills' | 'data' | 'layers'>('data');
  const prevItemCountRef = useRef(items.length);
  useEffect(() => {
    if (prevItemCountRef.current === 0 && items.length >= 2) {
      setPaneTab('layers');
    }
    prevItemCountRef.current = items.length;
  }, [items.length]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'all' | FigureSkillCategory>('all');
  const [skillModal, setSkillModal] = useState<{ meta: FigureSkillMeta; content: string } | null>(null);
  const [loadingModal, setLoadingModal] = useState(false);

  // Data upload & cluster browser state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [dataError, setDataError] = useState('');
  const [clusterModalOpen, setClusterModalOpen] = useState(false);
  const [clusterSessionId, setClusterSessionId] = useState<string>(
    activeClusterSessionId || clusters[0]?.sessionId || '',
  );
  const [clusterPath, setClusterPath] = useState<string>(clusters[0]?.home || '~');
  const [clusterEntries, setClusterEntries] = useState<FileEntry[]>([]);
  const [loadingClusterDir, setLoadingClusterDir] = useState(false);
  const [attachingRemote, setAttachingRemote] = useState(false);

  const filteredSkills = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skills.filter(s => {
      if (category !== 'all' && s.category !== category) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.titleEn.toLowerCase().includes(q) ||
        s.summary.toLowerCase().includes(q) ||
        s.tags.some(t => t.toLowerCase().includes(q)) ||
        s.tools.some(t => t.toLowerCase().includes(q))
      );
    });
  }, [skills, query, category]);

  const orderedLayers = useMemo(
    () => [...items].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0)),
    [items],
  );

  const handleOpenSkillDoc = async (skill: FigureSkillMeta) => {
    setLoadingModal(true);
    try {
      const detail = await fetchPlottingSkillDetail(skill.id);
      setSkillModal(detail);
    } catch {
      setSkillModal({ meta: skill, content: skill.summary });
    } finally {
      setLoadingModal(false);
    }
  };

  const handleLocalFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setDataError('');
    try {
      const result = await uploadLocalFigureFile(file);
      if (result.kind === 'image') {
        onAddUploadedImage({ name: result.name, url: result.url, svgMarkup: result.svgMarkup });
      } else {
        onAddDataSource(result.dataset);
      }
    } catch (err: any) {
      setDataError(err?.message || '上传失败');
    } finally {
      setUploading(false);
    }
  };

  const handleDemoAttach = async (demoId: 'volcano-deg' | 'expression-heatmap' | 'kegg-enrichment') => {
    setUploading(true);
    setDataError('');
    try {
      const ds = await attachDemoDataset(demoId);
      onAddDataSource(ds);
    } catch (err: any) {
      setDataError(err?.message || '加载示例数据集失败');
    } finally {
      setUploading(false);
    }
  };

  const directoryRequest = useRef(0);
  const browseClusterDir = async (sid: string, targetPath: string) => {
    if (!sid) return;
    const request = ++directoryRequest.current;
    setClusterEntries([]);
    setLoadingClusterDir(true);
    setDataError('');
    try {
      const res = await listRemoteFiles(sid, targetPath);
      if (request !== directoryRequest.current) return;
      setClusterEntries(res.entries || []);
      setClusterPath(targetPath);
    } catch (err: any) {
      if (request === directoryRequest.current) setDataError(err?.message || '读取集群目录失败');
    } finally {
      if (request === directoryRequest.current) setLoadingClusterDir(false);
    }
  };

  const openClusterBrowser = () => {
    const chosen = clusters.find(c => c.sessionId === (activeClusterSessionId || clusterSessionId)) || clusters[0];
    if (!chosen) return;
    const startPath = chosen.home || '~';
    setClusterSessionId(chosen.sessionId);
    setClusterPath(startPath);
    setClusterModalOpen(true);
    void browseClusterDir(chosen.sessionId, startPath);
  };

  const handleAttachClusterFile = async (remotePath: string) => {
    if (!clusterSessionId) return;
    setAttachingRemote(true);
    setDataError('');
    try {
      const ds = await attachClusterDataFile(clusterSessionId, remotePath);
      onAddDataSource(ds);
      setClusterModalOpen(false);
    } catch (err: any) {
      setDataError(err?.message || '挂载集群数据失败');
    } finally {
      setAttachingRemote(false);
    }
  };

  const layerIcon = (kind: CanvasItem['kind']) => {
    if (kind === 'image' || kind === 'svg') return <ImageIcon size={13} className="text-sky-500" />;
    if (kind === 'text') return <Type size={13} className="text-slate-500" />;
    if (kind === 'shape') return <Shapes size={13} className="text-indigo-500" />;
    if (kind === 'arrow') return <ArrowRight size={13} className="text-emerald-500" />;
    return <Atom size={13} className="text-amber-500" />;
  };

  const moveLayer = (id: string, dir: 'up' | 'down') => {
    const idx = orderedLayers.findIndex(i => i.id === id);
    const swapIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (idx < 0 || swapIdx < 0 || swapIdx >= orderedLayers.length) return;
    const a = orderedLayers[idx];
    const b = orderedLayers[swapIdx];
    const next = items.map(item => {
      if (item.id === a.id) return { ...item, zIndex: b.zIndex };
      if (item.id === b.id) return { ...item, zIndex: a.zIndex };
      return item;
    });
    onChangeItems(next, true);
  };

  return (
    <div className="flex h-full w-[308px] shrink-0 flex-col border-r border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* 3-Tab Header */}
      <div className="grid grid-cols-3 border-b border-slate-200/80 p-1.5 text-xs dark:border-slate-800">
        <button
          type="button"
          onClick={() => setPaneTab('data')}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
            paneTab === 'data'
              ? 'bg-sky-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Database size={13} />
          <span>数据 ({dataSources.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setPaneTab('layers')}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
            paneTab === 'layers'
              ? 'bg-sky-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <Layers size={13} />
          <span>图层 ({items.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setPaneTab('skills')}
          className={`flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition ${
            paneTab === 'skills'
              ? 'bg-sky-600 text-white shadow-sm'
              : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          <BookOpen size={13} />
          <span>技能库 ({skills.length})</span>
        </button>
      </div>

      {/* TAB 1: PLOTTING SKILLS */}
      {paneTab === 'skills' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-2 border-b border-slate-100 p-2.5 dark:border-slate-800">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-2.5 top-2 text-slate-400" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜索火山图、热图、图形摘要、通路..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2.5 text-xs text-slate-700 outline-none focus:border-sky-500 focus:bg-white dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              />
            </div>

            <div className="flex flex-wrap gap-1">
              {FIGURE_SKILL_CATEGORIES.map(cat => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setCategory(cat.id)}
                  className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition ${
                    category === cat.id
                      ? 'bg-slate-900 text-white dark:bg-sky-600'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </div>

            <div className="flex items-start gap-1.5 rounded-lg bg-sky-50/90 px-2.5 py-1.5 text-[11px] leading-relaxed text-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
              <Sparkles size={13} className="mt-0.5 shrink-0 text-sky-600" />
              <span>默认由 AI 匹配绘图技能。可指定优先使用的技能（{selectedSkillIds.length}/4）。</span>
            </div>
          </div>

          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
            {loadingSkills ? (
              <div className="flex items-center justify-center py-10 text-xs text-slate-400">
                <Loader2 size={16} className="mr-2 animate-spin" />
                正在加载科研绘图技能库…
              </div>
            ) : filteredSkills.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400">未匹配到相关绘图技能</div>
            ) : (
              filteredSkills.map(skill => {
                const badge = MODE_LABELS[skill.mode];
                const selected = selectedSkillIds.includes(skill.id);
                return (
                  <div
                    key={skill.id}
                    className="rounded-xl border border-slate-200/80 bg-white p-2.5 transition hover:border-sky-300 dark:border-slate-800 dark:bg-slate-900/60"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: skill.accentColor }}
                        />
                        <h4 className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100">
                          {english ? skill.titleEn || t(skill.title) : skill.title}
                        </h4>
                      </div>
                      <span className={`shrink-0 rounded border px-1.5 py-0.2 text-[10px] font-medium ${badge.cls}`}>
                        {badge.text}
                      </span>
                    </div>

                    <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                      {skill.summary}
                    </p>

                    <div className="mt-2 flex items-center justify-between gap-1">
                      <div className="flex flex-wrap items-center gap-1">
                        {skill.tags.slice(0, 2).map(tag => (
                          <span
                            key={tag}
                            className="rounded bg-slate-100 px-1.5 py-0.2 text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                          >
                            {tag}
                          </span>
                        ))}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          aria-label={english ? `Prefer ${skill.titleEn || t(skill.title)}` : `优先使用 ${skill.title}`}
                          aria-pressed={selected}
                          disabled={!selected && selectedSkillIds.length >= 4}
                          onClick={() => onToggleSkill(skill.id)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-sky-700 hover:bg-sky-100 aria-pressed:bg-sky-700 aria-pressed:text-white disabled:opacity-50 dark:text-sky-200"
                        >
                          {selected ? '已选' : '优先'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleOpenSkillDoc(skill)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800"
                        >
                          规范
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseSkillPrompt(skill)}
                          className="inline-flex items-center gap-0.5 rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-300"
                        >
                          <Sparkles size={10} />
                          <span>示例</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DATA SOURCES (LOCAL + CLUSTER + DEMO) */}
      {paneTab === 'data' && (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
          {/* Upload local */}
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragOver={e => e.preventDefault()}
            onDrop={e => {
              e.preventDefault();
              void handleLocalFileChange(e.dataTransfer.files?.[0]);
            }}
            className="cursor-pointer rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-center transition hover:border-sky-400 hover:bg-sky-50/40 dark:border-slate-700 dark:bg-slate-800/50"
          >
            <Upload size={18} className="mx-auto text-sky-600" />
            <p className="mt-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
              {uploading ? '正在解析文件…' : '上传本地数据或图片'}
            </p>
            <p className="mt-0.5 text-[10px] text-slate-400">
              支持 CSV / TSV / XLSX / JSON / TXT，或直接上传 PNG / SVG 置入画板
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.txt,.xlsx,.xls,.json,.png,.jpg,.jpeg,.webp,.svg"
              className="hidden"
              onChange={e => {
                void handleLocalFileChange(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>

          {/* Attach from HPC Cluster */}
          <button
            type="button"
            disabled={clusters.length === 0}
            onClick={openClusterBrowser}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition hover:border-sky-400 hover:text-sky-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <Server size={14} className="text-emerald-600" />
            <span>
              {clusters.length > 0 ? `从计算集群选取数据文件 (${clusters.length} 集群在线)` : '未连接集群（连接后可直接挂载集群数据）'}
            </span>
          </button>

          {dataError && (
            <div className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
              {dataError}
            </div>
          )}

          {/* Attached Datasets List */}
          <div className="mt-4">
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              已挂载数据 ({dataSources.length})
            </h4>
            {dataSources.length === 0 ? (
              <p className="rounded-lg border border-slate-100 bg-slate-50/70 p-3 text-center text-[11px] text-slate-400 dark:border-slate-800 dark:bg-slate-800/40">
                暂未挂载数据文件。你可以上传本地表格、选取集群分析结果，或点击下方示例数据快速体验。
              </p>
            ) : (
              <div className="space-y-2">
                {dataSources.map(ds => (
                  <div
                    key={ds.id}
                    className="rounded-xl border border-slate-200 bg-white p-2.5 dark:border-slate-700 dark:bg-slate-800/60"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <FileSpreadsheet size={14} className="shrink-0 text-emerald-600" />
                        <span className="truncate text-xs font-semibold text-slate-800 dark:text-slate-100" data-user-content="true" title={ds.path}>
                          {ds.name}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onRemoveDataSource(ds.id)}
                        className="text-slate-400 hover:text-rose-500"
                        title="移除此数据源"
                      >
                        <X size={13} />
                      </button>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px] text-slate-500">
                      <span
                        className={`rounded px-1.5 py-0.2 font-medium ${
                          ds.source === 'cluster'
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                            : ds.source === 'demo'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
                              : 'bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                        }`}
                      >
                        {ds.source === 'cluster' ? `集群 · ${ds.clusterLabel || 'HPC'}` : ds.source === 'demo' ? '内置示例' : '本地文件'}
                      </span>
                      {ds.rowCountHint ? <span>约 {ds.rowCountHint} 行</span> : null}
                      {ds.size ? <span>{formatBytes(ds.size)}</span> : null}
                    </div>
                    {ds.columns && ds.columns.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {ds.columns.slice(0, 6).map(col => (
                          <span
                            key={col}
                            className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-900 dark:text-slate-300"
                          >
                            {col}
                          </span>
                        ))}
                        {ds.columns.length > 6 && (
                          <span className="text-[10px] text-slate-400">+{ds.columns.length - 6} 列</span>
                        )}
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => onPromptWithDataset(ds)}
                      className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 hover:underline dark:text-sky-400"
                    >
                      <Sparkles size={11} />
                      <span>在对话框中基于此数据绘图</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Built-in Demo Datasets */}
          <div className="mt-4">
            <h4 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              一键加载科研示例数据
            </h4>
            <div className="space-y-1.5">
              {DEMO_DATASETS.map(demo => (
                <button
                  key={demo.id}
                  type="button"
                  disabled={uploading}
                  onClick={() => void handleDemoAttach(demo.id)}
                  className="flex w-full flex-col rounded-lg border border-slate-200/80 bg-slate-50/70 px-2.5 py-2 text-left transition hover:border-sky-400 hover:bg-sky-50/40 dark:border-slate-800 dark:bg-slate-800/40"
                >
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{demo.title}</span>
                  <span className="text-[10px] text-slate-400">{demo.desc}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LAYERS MANAGER */}
      {paneTab === 'layers' && (
        <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
          {orderedLayers.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">画板中尚无组件图层</div>
          ) : (
            <div className="space-y-1">
              {orderedLayers.map((item, idx) => {
                const selected = selectedItemIds.includes(item.id);
                return (
                  <div
                    key={item.id}
                    onClick={e => {
                      if (e.shiftKey) {
                        onSelectItemIds(
                          selected ? selectedItemIds.filter(i => i !== item.id) : [...selectedItemIds, item.id],
                        );
                      } else {
                        onSelectItemIds([item.id]);
                      }
                    }}
                    className={`flex cursor-pointer items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-xs transition ${
                      selected
                        ? 'border-sky-500 bg-sky-50/70 dark:bg-sky-950/40'
                        : 'border-transparent hover:bg-slate-100/80 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      {layerIcon(item.kind)}
                      <span className={`truncate ${item.hidden ? 'text-slate-400 line-through' : 'text-slate-700 dark:text-slate-200'}`}>
                        {item.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5" onClick={e => e.stopPropagation()}>
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveLayer(item.id, 'up')}
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        title="上移一层"
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedLayers.length - 1}
                        onClick={() => moveLayer(item.id, 'down')}
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700 disabled:opacity-30"
                        title="下移一层"
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeItems(
                            items.map(i => (i.id === item.id ? { ...i, hidden: !i.hidden } : i)),
                            true,
                          )
                        }
                        className="rounded p-0.5 text-slate-400 hover:text-slate-700"
                        title={item.hidden ? '显示' : '隐藏'}
                      >
                        {item.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeItems(
                            items.map(i => (i.id === item.id ? { ...i, locked: !i.locked } : i)),
                            true,
                          )
                        }
                        className={`rounded p-0.5 ${item.locked ? 'text-amber-600' : 'text-slate-400 hover:text-slate-700'}`}
                        title={item.locked ? '解锁' : '锁定'}
                      >
                        {item.locked ? <Lock size={12} /> : <Unlock size={12} />}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onChangeItems(items.filter(i => i.id !== item.id), true);
                          onSelectItemIds(selectedItemIds.filter(i => i !== item.id));
                        }}
                        className="rounded p-0.5 text-slate-400 hover:text-rose-500"
                        title="删除图层"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Skill Specification Preview Modal */}
      {(skillModal || loadingModal) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setSkillModal(null)}
        >
          <div
            className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {(english ? skillModal?.meta.titleEn : undefined) || skillModal?.meta.title || '加载技能规范…'}
                </h3>
                {skillModal && (
                  <p className="text-[11px] text-slate-400">{skillModal.meta.sourcePath}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSkillModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>
            <div className="prose prose-sm max-w-none flex-1 overflow-y-auto p-4 dark:prose-invert">
              {loadingModal ? (
                <div className="flex items-center justify-center py-12 text-slate-400">
                  <Loader2 size={18} className="mr-2 animate-spin" />
                  读取中…
                </div>
              ) : (
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{skillModal?.content || ''}</ReactMarkdown>
              )}
            </div>
            {skillModal && (
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 px-4 py-2.5 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => {
                    onUseSkillPrompt(skillModal.meta);
                    setSkillModal(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-700"
                >
                  <Sparkles size={13} />
                  <span>填入示例提示词让 AI 绘制</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Cluster File Picker Modal */}
      {clusterModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={() => setClusterModalOpen(false)}
        >
          <div
            className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Server size={16} className="text-emerald-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">从计算集群选择科研数据</h3>
              </div>
              <button
                type="button"
                onClick={() => setClusterModalOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>

            <div className="space-y-2 border-b border-slate-100 p-3 text-xs dark:border-slate-800">
              <div className="flex items-center gap-2">
                <select
                  value={clusterSessionId}
                  onChange={e => {
                    const nextSid = e.target.value;
                    const found = clusters.find(c => c.sessionId === nextSid);
                    setClusterSessionId(nextSid);
                    void browseClusterDir(nextSid, found?.home || '~');
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-medium dark:border-slate-700 dark:bg-slate-800"
                >
                  {clusters.map(c => (
                    <option key={c.sessionId} value={c.sessionId}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={clusterPath}
                  onChange={e => setClusterPath(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') void browseClusterDir(clusterSessionId, clusterPath);
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                  placeholder="输入集群目录路径回车跳转..."
                />
                <button
                  type="button"
                  onClick={() => void browseClusterDir(clusterSessionId, clusterPath)}
                  className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-700 dark:bg-sky-600"
                >
                  前往
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-2 text-xs">
              {clusterPath !== '/' && clusterPath !== '~' && (
                <button
                  type="button"
                  onClick={() => {
                    const parent = clusterPath.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/';
                    void browseClusterDir(clusterSessionId, parent);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Folder size={14} className="text-amber-500" />
                  <span>.. (上级目录)</span>
                </button>
              )}
              {loadingClusterDir ? (
                <div className="flex items-center justify-center py-10 text-slate-400">
                  <Loader2 size={16} className="mr-2 animate-spin" />
                  正在读取集群目录…
                </div>
              ) : (
                clusterEntries
                  .slice()
                  .sort((a, b) => ((a.kind === 'directory') === (b.kind === 'directory') ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1))
                  .map(entry => {
                    const isDir = entry.kind === 'directory';
                    return (
                    <div
                      key={entry.path}
                      className="flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (isDir) {
                            void browseClusterDir(clusterSessionId, entry.path);
                          } else {
                            void handleAttachClusterFile(entry.path);
                          }
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {isDir ? (
                          <Folder size={14} className="shrink-0 text-amber-500" />
                        ) : (
                          <FileSpreadsheet size={14} className="shrink-0 text-emerald-600" />
                        )}
                        <span data-user-content="true" className="truncate text-slate-700 dark:text-slate-200">{entry.name}</span>
                      </button>
                      {!isDir && (
                        <button
                          type="button"
                          disabled={attachingRemote}
                          onClick={() => void handleAttachClusterFile(entry.path)}
                          className="shrink-0 rounded bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:bg-sky-950/60 dark:text-sky-300"
                        >
                          挂载
                        </button>
                      )}
                    </div>
                  );
                  })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
