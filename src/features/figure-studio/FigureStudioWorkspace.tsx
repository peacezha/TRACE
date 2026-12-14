import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Check,
  Code2,
  LayoutGrid,
  Loader2,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  type ArtboardConfig,
  type CanvasImageItem,
  type CanvasItem,
  type CanvasOperation,
  type CanvasSvgItem,
  type FigureChatMessage,
  type FigureDataSource,
  type FigureProject,
  type FigureSkillMeta,
  type JournalStyleId,
} from '@/shared/figureStudio';
import { useAiProfile } from '../../hooks/useAiProfile';
import {
  decomposeSvgComponent,
  fetchPlottingSkills,
  rerunFigureScript,
  uploadLocalFigureFile,
} from './api';
import { applyCanvasOperations } from './canvasExport';
import { useFigureProjects, type OpenProjectRequest } from './useFigureProjects';
import CompositeFigurePanel, { type CompositeAiBatchEvent } from './CompositeFigurePanel';
import FigureCanvasBoard from './FigureCanvasBoard';
import FigureChatPanel from './FigureChatPanel';
import FigureSkillPicker, { type ConnectedClusterOption } from './FigureSkillPicker';

type CanvasSnapshot = Pick<FigureProject, 'items' | 'artboard' | 'journalStyle'>;

function canvasSnapshot({ items, artboard, journalStyle }: FigureProject): CanvasSnapshot {
  return { items, artboard, journalStyle };
}

interface FigureStudioWorkspaceProps {
  openProjectRequest?: OpenProjectRequest | null;
  clusters: ConnectedClusterOption[];
  activeClusterSessionId?: string | null;
  onOpenAiSettings: () => void;
}

export default function FigureStudioWorkspace(props: FigureStudioWorkspaceProps) {
  const studio = useFigureProjects(props.openProjectRequest);
  const [skills, setSkills] = useState<FigureSkillMeta[]>([]);
  const [loadingSkills, setLoadingSkills] = useState(true);
  const [skillError, setSkillError] = useState('');
  const [skillRetry, setSkillRetry] = useState(0);
  useEffect(() => {
    let mounted = true;
    setLoadingSkills(true);
    setSkillError('');
    fetchPlottingSkills()
      .then(list => {
        if (mounted) setSkills(list);
      })
      .catch(() => { if (mounted) setSkillError('绘图技能库加载失败'); })
      .finally(() => {
        if (mounted) setLoadingSkills(false);
      });

    return () => { mounted = false; };
  }, [skillRetry]);

  return (
    <div className="flex h-full w-full flex-col overflow-hidden">
      {(studio.loadError || skillError) && (
        <div role="alert" className="bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {studio.loadError || skillError}
          <button className="ml-2 underline" onClick={() => studio.loadError ? studio.retryLoad() : setSkillRetry(n => n + 1)}>重试</button>
        </div>
      )}
      {studio.draft
        ? <FigureEditor key={studio.draft.project.id} {...props} studio={studio} skills={skills} loadingSkills={loadingSkills} />
        : !studio.loadError && (
          <div className="flex h-full items-center justify-center bg-slate-50 text-xs text-slate-600 dark:bg-slate-950">
            <Loader2 size={18} className="mr-2 animate-spin text-sky-600" />
            正在初始化科研绘图工坊…
          </div>
        )}
    </div>
  );
}

// A keyed editor owns one board's gestures, undo history, dialogs and live stream.
function FigureEditor({
  clusters,
  activeClusterSessionId,
  onOpenAiSettings,
  studio,
  skills,
  loadingSkills,
}: FigureStudioWorkspaceProps & {
  studio: ReturnType<typeof useFigureProjects>;
  skills: FigureSkillMeta[];
  loadingSkills: boolean;
}) {
  const { profile, isConfigured } = useAiProfile();
  const {
    projects, select: handleSwitchProject, create: handleCreateProject, remove: handleDeleteProject,
    change: updateActiveProject, setPrompt: setDraftPrompt,
  } = studio;
  const draft = studio.draft!;
  const { project: activeProject, prompt: draftPrompt } = draft;
  const [editorError, setEditorError] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');

  const [studioMode, setStudioMode] = useState<'canvas' | 'composite'>('canvas');
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [autoSendRequest, setAutoSendRequest] = useState<{ nonce: number; prompt: string } | null>(null);
  const [latestAiBatch, setLatestAiBatch] = useState<CompositeAiBatchEvent | null>(null);
  const pendingCompositeTargetRef = useRef<string | 'ALL' | undefined>(undefined);
  const aiBatchSeqRef = useRef(0);

  // Undo / Redo history per active project
  const [past, setPast] = useState<CanvasSnapshot[]>([]);
  const [future, setFuture] = useState<CanvasSnapshot[]>([]);

  // Script Inspector & Live Re-run modal
  const [inspectingItem, setInspectingItem] = useState<CanvasImageItem | CanvasSvgItem | null>(null);
  const [scriptCode, setScriptCode] = useState('');
  const [scriptLang, setScriptLang] = useState<'python' | 'r' | 'javascript'>('python');
  const [scriptTarget, setScriptTarget] = useState<'local' | 'cluster'>('local');
  const [scriptRunning, setScriptRunning] = useState(false);
  const [scriptOutput, setScriptOutput] = useState('');
  const [scriptError, setScriptError] = useState('');

  const gestureStart = useRef<CanvasSnapshot | null>(null);
  const activeDraft = useRef<typeof draft | null>(draft);
  useLayoutEffect(() => {
    activeDraft.current = draft;
    return () => { activeDraft.current = null; };
  }, [draft]);

  const handleChangeItems = useCallback(
    (nextItems: CanvasItem[], recordHistory = true) => {
      const current = activeDraft.current?.project;
      if (!current) return;
      if (!recordHistory && !gestureStart.current) gestureStart.current = canvasSnapshot(current);
      if (recordHistory) {
        const snapshot = gestureStart.current ?? canvasSnapshot(current);
        gestureStart.current = null;
        if (snapshot.items === nextItems) return;
        setPast(p => [...p.slice(-39), snapshot]);
        setFuture([]);
      }
      updateActiveProject(prev => ({ ...prev, items: nextItems }));
    },
    [updateActiveProject],
  );

  const handleUndo = useCallback(() => {
    if (past.length === 0 || !activeDraft.current?.project) return;
    const previous = past[past.length - 1];
    const current = canvasSnapshot(activeDraft.current?.project);
    setPast(p => p.slice(0, -1));
    setFuture(f => [current, ...f.slice(0, 39)]);
    updateActiveProject(prev => ({ ...prev, ...previous }));
  }, [past, updateActiveProject]);

  const handleRedo = useCallback(() => {
    if (future.length === 0 || !activeDraft.current?.project) return;
    const next = future[0];
    const current = canvasSnapshot(activeDraft.current?.project);
    setFuture(f => f.slice(1));
    setPast(p => [...p.slice(-39), current]);
    updateActiveProject(prev => ({ ...prev, ...next }));
  }, [future, updateActiveProject]);

  const handleApplyCanvasOps = useCallback(
    (ops: CanvasOperation[]): string[] => {
      const currentDraft = activeDraft.current;
      const current = currentDraft?.project;
      if (!currentDraft || !current) return [];
      if (gestureStart.current) {
        const previous = gestureStart.current;
        gestureStart.current = null;
        setPast(p => [...p.slice(-39), previous]);
      }
      const result = applyCanvasOperations(current.items, ops, current.artboard);
      const nextProject: FigureProject = {
        ...current,
        items: result.items,
        artboard: result.artboard || current.artboard,
      };
      // 同步刷新 activeDraft.current，防止同一帧内连续到达多条 canvas_ops（如先删旧图再加新图）读到过期快照导致重复叠加
      activeDraft.current = { ...currentDraft, project: nextProject };
      setPast(p => [...p.slice(-39), canvasSnapshot(current)]);
      setFuture([]);
      updateActiveProject(prev => ({
        ...prev,
        items: result.items,
        artboard: result.artboard || prev.artboard,
      }));
      // 当 AI 一次性生成多图层组合图时，不全部同时框选，方便用户直接点选拖拽单个子图、图例或标注
      if (result.addedIds.length === 1) {
        setSelectedIds(result.addedIds);
      } else if (result.addedIds.length > 1) {
        setSelectedIds([]);
      }
      // 将本轮 AI 新增画板组件同步通知给组合图工坊，自动挂载展示到对应槽位
      if (result.addedIds.length > 0) {
        aiBatchSeqRef.current += 1;
        const targetSlotId = pendingCompositeTargetRef.current;
        pendingCompositeTargetRef.current = undefined;
        setLatestAiBatch({
          batchId: aiBatchSeqRef.current,
          addedIds: result.addedIds,
          targetSlotId,
        });
      }
      return result.addedIds;
    },
    [updateActiveProject],
  );

  const handleDecomposeItem = useCallback(
    async (target: CanvasImageItem | CanvasSvgItem, granularity: 'fine' | 'atomic' = 'atomic') => {
      const svgMarkup = target.kind === 'svg' ? target.svgMarkup : target.svgMarkup;
      const proj = activeDraft.current?.project;
      if (!svgMarkup || !proj) return;
      try {
        const res = await decomposeSvgComponent({
          svgMarkup,
          title: target.name,
          x: target.x,
          y: target.y,
          width: target.width,
          height: target.height,
          zIndex: target.zIndex || 1,
          groupId: target.groupId,
          script: target.script,
          granularity,
        });
        if (!res.decomposed || res.items.length < 2) return;
        const latest = activeDraft.current?.project;
        if (!latest || latest.items.find(item => item.id === target.id) !== target) return;
        const remaining = latest.items.filter(i => i.id !== target.id);
        handleChangeItems([...remaining, ...res.items], true);
        setSelectedIds([]);
      } catch (err) {
        setEditorError(err instanceof Error ? err.message : '拆分图层失败');
      }
    },
    [handleChangeItems],
  );

  const handleAddUploadedImage = useCallback(
    (payload: { name: string; url: string; svgMarkup?: string }) => {
      const proj = activeDraft.current?.project;
      if (!proj) return;
      const maxZ = proj.items.reduce((m, i) => Math.max(m, i.zIndex || 0), 0);
      const x = Math.round(proj.artboard.width * 0.12 + (proj.items.length % 4) * 32);
      const y = Math.round(proj.artboard.height * 0.12 + (proj.items.length % 4) * 28);
      const width = Math.min(580, Math.round(proj.artboard.width * 0.52));
      const height = Math.min(440, Math.round(proj.artboard.height * 0.6));

      // 若本地上传的是矢量 SVG，自动尝试拆分为可自由移动的多图层组件
      if (payload.svgMarkup) {
        void decomposeSvgComponent({
          svgMarkup: payload.svgMarkup,
          title: payload.name.replace(/\.svg$/i, ''),
          x,
          y,
          width,
          height,
          zIndex: maxZ + 1,
        }).then(res => {
          const latest = activeDraft.current?.project;
          if (!latest) return;
          if (res.decomposed && res.items.length >= 2) {
            handleChangeItems([...latest.items, ...res.items], true);
            setSelectedIds([]);
            return;
          }
          const single: CanvasImageItem = {
            id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            kind: 'image',
            name: payload.name,
            x,
            y,
            width,
            height,
            rotation: 0,
            opacity: 1,
            zIndex: maxZ + 1,
            src: payload.url,
            svgMarkup: payload.svgMarkup,
            preserveAspectRatio: true,
          };
          handleChangeItems([...latest.items, single], true);
          setSelectedIds([single.id]);
        }).catch(() => {
          const latest = activeDraft.current?.project;
          if (!latest) return;
          const single: CanvasImageItem = {
            id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
            kind: 'image',
            name: payload.name,
            x,
            y,
            width,
            height,
            rotation: 0,
            opacity: 1,
            zIndex: maxZ + 1,
            src: payload.url,
            svgMarkup: payload.svgMarkup,
            preserveAspectRatio: true,
          };
          handleChangeItems([...latest.items, single], true);
          setSelectedIds([single.id]);
        });
        return;
      }

      const item: CanvasImageItem = {
        id: `img-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
        kind: 'image',
        name: payload.name,
        x,
        y,
        width,
        height,
        rotation: 0,
        opacity: 1,
        zIndex: maxZ + 1,
        src: payload.url,
        preserveAspectRatio: true,
      };
      handleChangeItems([...proj.items, item], true);
      setSelectedIds([item.id]);
    },
    [handleChangeItems],
  );

  const handleUploadImageFromCanvas = useCallback(
    async (file: File) => {
      try {
        const res = await uploadLocalFigureFile(file);
        if (res.kind === 'image') {
          handleAddUploadedImage({ name: res.name, url: res.url, svgMarkup: res.svgMarkup });
        } else {
          updateActiveProject(prev => ({
            ...prev,
            dataSources: [res.dataset, ...prev.dataSources.filter(d => d.id !== res.dataset.id)],
          }));
        }
      } catch (err) {
        setEditorError(err instanceof Error ? err.message : '上传绘图文件失败');
      }
    },
    [handleAddUploadedImage, updateActiveProject],
  );

  const scriptRun = useRef(0);
  const closeScriptInspector = () => {
    scriptRun.current++;
    setScriptRunning(false);
    setInspectingItem(null);
  };

  const openScriptInspector = (item: CanvasImageItem | CanvasSvgItem) => {
    setInspectingItem(item);
    setScriptCode(item.script?.code || '');
    setScriptLang(
      item.script?.language === 'r'
        ? 'r'
        : item.script?.language === 'javascript'
          ? 'javascript'
          : 'python',
    );
    setScriptTarget(item.script?.executedOn === 'cluster' ? 'cluster' : 'local');
    setScriptOutput([item.script?.stdout, item.script?.stderr].filter(Boolean).join('\n'));
    setScriptError('');
  };

  const handleRerunScript = async () => {
    if (!inspectingItem || !scriptCode.trim() || scriptRunning) return;
    if (scriptTarget === 'cluster' && !activeClusterSessionId) {
      setScriptError('请先选择已连接的集群，再重跑脚本。');
      return;
    }
    const run = ++scriptRun.current;
    setScriptRunning(true);
    setScriptError('');
    try {
      const res = await rerunFigureScript({
        language: scriptLang,
        code: scriptCode,
        executedOn: scriptTarget,
        journalStyle: activeDraft.current?.project?.journalStyle || 'nature',
        sessionId: scriptTarget === 'cluster' ? activeClusterSessionId : undefined,
        dataSources: draft.project.dataSources,
      });
      if (run !== scriptRun.current || !activeDraft.current) return;
      setScriptOutput([res.stdout, res.stderr].filter(Boolean).join('\n'));
      const files = Array.isArray(res.generatedFiles) ? res.generatedFiles : [];
      if (!res.ok || files.length === 0) {
        setScriptError(res.error || '脚本运行未生成图片文件，请检查代码中的保存路径。');
        return;
      }
      const asset = files[0];
      const proj = activeDraft.current?.project;
      if (proj) {
        if (proj.items.find(item => item.id === inspectingItem.id) !== inspectingItem) {
          setScriptError('该图层已修改或移除，未覆盖现有内容。请重新打开脚本。');
          return;
        }
        if (inspectingItem.kind === 'svg' && !asset.svgMarkup) {
          setScriptError('脚本未生成 SVG，原矢量图层已保留。');
          return;
        }
        const nextItems = proj.items.map(item => {
          if (item.id !== inspectingItem.id) return item;
          if (item.kind === 'image') {
            return {
              ...item,
              src: asset.url,
              svgMarkup: asset.svgMarkup,
              script: {
                ...(item.script || {}),
                language: scriptLang,
                code: scriptCode,
                executedOn: scriptTarget,
                stdout: res.stdout,
                stderr: res.stderr,
              },
            };
          }
          if (item.kind === 'svg' && asset.svgMarkup) {
            return {
              ...item,
              svgMarkup: asset.svgMarkup,
              script: {
                ...(item.script || {}),
                language: scriptLang,
                code: scriptCode,
                executedOn: scriptTarget,
                stdout: res.stdout,
                stderr: res.stderr,
              },
            };
          }
          return item;
        });
        handleChangeItems(nextItems, true);
        const updated = nextItems.find(item => item.id === inspectingItem.id);
        if (updated?.kind === 'svg' || updated?.kind === 'image') setInspectingItem(updated);
      }
    } catch (err: any) {
      if (run === scriptRun.current) setScriptError(err?.message || '重跑脚本失败');
    } finally {
      if (run === scriptRun.current) setScriptRunning(false);
    }
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-slate-100 dark:bg-slate-950">
      {/* Studio Top Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setLeftOpen(o => !o)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:text-slate-300"
            title={leftOpen ? '收起技能与数据面板' : '展开技能与数据面板'}
          >
            {leftOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>

          <div className="flex items-center gap-1.5">
            <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-indigo-600 text-white shadow-xs">
              <Palette size={13} />
            </div>
            <span className="hidden text-xs font-bold tracking-tight text-slate-900 sm:inline dark:text-slate-100">
              科研绘图工坊
            </span>
            <span
              className="hidden rounded-full border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-medium text-teal-700 lg:inline dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
              title="主绘图方案：firefly-hefeng/scientific-figures V4（8 组学术色卡 · 毫米精准拼版 · studio.py / vectorart.py · 可编辑 SVG/PDF）"
            >
              scientific-figures V4
            </span>
          </div>

          <span className="h-4 w-px bg-slate-200 dark:bg-slate-700" />

          {/* Dedicated Mode Switcher: Free Canvas vs Composite Figure Studio */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-[11px] dark:border-slate-700 dark:bg-slate-800">
            <button
              type="button"
              onClick={() => setStudioMode('canvas')}
              data-testid="figure-studio-tab-canvas"
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                studioMode === 'canvas'
                  ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-900 dark:text-slate-100'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Palette size={12} /> 自由画板
            </button>
            <button
              type="button"
              onClick={() => setStudioMode('composite')}
              data-testid="figure-studio-tab-composite"
              className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                studioMode === 'composite'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-indigo-700 dark:text-slate-300 dark:hover:text-indigo-300'
              }`}
            >
              <LayoutGrid size={12} /> 组合图工坊
            </button>
          </div>

          <span className="h-4 w-px bg-slate-200 dark:bg-slate-700" />

          {/* Project Switcher & Rename */}
          {renaming ? (
            <form
              className="flex items-center gap-1"
              onBlur={e => {
                if (!e.currentTarget.contains(e.relatedTarget)) setRenaming(false);
              }}
              onSubmit={e => {
                e.preventDefault();
                if (renameText.trim()) {
                  updateActiveProject(prev => ({ ...prev, name: renameText.trim() }));
                }
                setRenaming(false);
              }}
            >
              <input
                autoFocus
                value={renameText}
                onChange={e => setRenameText(e.target.value)}
                aria-label="画板名称"
                className="h-7 w-44 rounded-md border border-sky-500 bg-white px-2 text-xs text-slate-800 outline-none dark:bg-slate-800 dark:text-slate-100"
              />
              <button type="submit" aria-label="保存画板名称" onMouseDown={e => e.preventDefault()} className="rounded p-1 text-emerald-600 hover:bg-emerald-50">
                <Check size={14} />
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-1">
              <select
                aria-label="切换科研画板项目"
                value={activeProject.id}
                onChange={e => handleSwitchProject(e.target.value)}
                className="h-7 max-w-[200px] rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-700 outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {projects.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  setRenameText(activeProject.name);
                  setRenaming(true);
                }}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800"
                title="重命名当前画板"
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                onClick={() => void handleCreateProject()}
                className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:border-sky-400 hover:text-sky-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                title="新建科研画板"
              >
                <Plus size={12} />
                <span className="hidden md:inline">新建画板</span>
              </button>
              {projects.length > 1 && (
                <button
                  type="button"
                  disabled={draft.deleting || !!draft.conflict}
                  onClick={() => void handleDeleteProject()}
                  className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                  title="删除当前画板"
                >
                  <Trash2 size={12} />
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[11px] text-slate-400">
          <span role="status" className="text-slate-700 dark:text-slate-200">
            {draft.deleting ? '正在删除…'
              : draft.error ? '操作失败'
              : draft.dirty ? '自动保存中…'
              : draft.version ? '已保存' : `${activeProject.items.length} 个自由组件`}
          </span>
          <button
            type="button"
            onClick={() => setRightOpen(o => !o)}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-slate-800 dark:text-slate-300"
            title={rightOpen ? '收起 AI 对话绘图面板' : '展开 AI 对话绘图面板'}
          >
            {rightOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
        </div>
      </div>

      {(draft.error || editorError) && (
        <div role="alert" className="bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {draft.error || editorError}
          {draft.error && (draft.dirty || draft.conflict)
            ? <button className="ml-2 underline" onClick={studio.retrySave}>{draft.conflict ? '另存为副本' : '重试保存'}</button>
            : <button className="ml-2 underline" onClick={() => { setEditorError(''); studio.dismissError(); }}>关闭</button>}
        </div>
      )}

      {/* Main Studio Body: Free Canvas Mode or Dedicated Composite Figure Studio */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 保持组合图工坊挂载保活，切去自由画板精修再切回来时保留已选蓝图、托盘和槽位绑定 */}
        <div className={studioMode === 'composite' ? 'flex min-h-0 flex-1 overflow-hidden' : 'hidden'}>
          <CompositeFigurePanel
            projectName={activeProject.name}
            artboard={activeProject.artboard}
            journalStyle={activeProject.journalStyle}
            items={activeProject.items}
            dataSources={activeProject.dataSources}
            latestAiBatch={latestAiBatch}
            onSyncToCanvas={(nextArtboard, nextItems, nextStyle) => {
              setPast(p => [...p.slice(-39), canvasSnapshot(activeProject)]);
              setFuture([]);
              updateActiveProject(prev => ({
                ...prev,
                artboard: nextArtboard,
                journalStyle: nextStyle,
                items: nextItems,
              }));
              setSelectedIds([]);
              setStudioMode('canvas');
            }}
            onPromptAiComposite={(prompt, targetSlotId) => {
              pendingCompositeTargetRef.current = targetSlotId;
              setRightOpen(true);
              if (isConfigured) {
                setAutoSendRequest({ nonce: Date.now(), prompt });
              } else {
                setDraftPrompt(prompt);
              }
            }}
          />
        </div>
        <div className={studioMode === 'canvas' ? 'flex min-h-0 flex-1 overflow-hidden' : 'hidden'}>
        {leftOpen && (
          <FigureSkillPicker
            skills={skills}
            loadingSkills={loadingSkills}
            selectedSkillIds={activeProject.selectedSkillIds}
            dataSources={activeProject.dataSources}
            items={activeProject.items}
            selectedItemIds={selectedIds}
            clusters={clusters}
            activeClusterSessionId={activeClusterSessionId}
            onToggleSkill={skillId =>
              updateActiveProject(prev => ({
                ...prev,
                selectedSkillIds: prev.selectedSkillIds.includes(skillId)
                  ? prev.selectedSkillIds.filter(id => id !== skillId)
                  : [...prev.selectedSkillIds, skillId],
              }))
            }
            onUseSkillPrompt={skill => {
              setRightOpen(true);
              setDraftPrompt(skill.examplePrompt);
            }}
            onAddDataSource={ds =>
              updateActiveProject(prev => ({
                ...prev,
                dataSources: [ds, ...prev.dataSources.filter(item => item.id !== ds.id)],
              }))
            }
            onRemoveDataSource={id =>
              updateActiveProject(prev => ({
                ...prev,
                dataSources: prev.dataSources.filter(ds => ds.id !== id),
              }))
            }
            onAddUploadedImage={handleAddUploadedImage}
            onPromptWithDataset={ds => {
              setRightOpen(true);
              setDraftPrompt(
                `请读取已挂载的数据集「${ds.name}」（列：${(ds.columns || []).slice(0, 6).join(', ') || '自动探查'}），结合当前选中的绘图技能与期刊风格绘制发表级科研图谱。`,
              );
            }}
            onSelectItemIds={setSelectedIds}
            onChangeItems={handleChangeItems}
          />
        )}

        <FigureCanvasBoard
          projectName={activeProject.name}
          artboard={activeProject.artboard}
          journalStyle={activeProject.journalStyle}
          items={activeProject.items}
          selectedIds={selectedIds}
          canUndo={past.length > 0}
          canRedo={future.length > 0}
          onSelectIds={setSelectedIds}
          onChangeItems={handleChangeItems}
          onChangeArtboard={(next: ArtboardConfig) => {
            setPast(p => [...p.slice(-39), canvasSnapshot(activeProject)]);
            setFuture([]);
            updateActiveProject(prev => ({ ...prev, artboard: next }));
          }}
          onChangeJournalStyle={(style: JournalStyleId) => {
            setPast(p => [...p.slice(-39), canvasSnapshot(activeProject)]);
            setFuture([]);
            updateActiveProject(prev => ({ ...prev, journalStyle: style }));
          }}
          onUndo={handleUndo}
          onRedo={handleRedo}
          onUploadImageFile={handleUploadImageFromCanvas}
          onInspectScript={openScriptInspector}
          onDecomposeItem={handleDecomposeItem}
          onAskAiAboutItem={item => {
            setRightOpen(true);
            setDraftPrompt(`请微调画板组件「${item.name}」(id=${item.id})：`);
          }}
        />
        </div>

        <div className={rightOpen ? 'contents' : 'hidden'}>
          <FigureChatPanel
            profile={profile}
            isAiConfigured={isConfigured}
            artboard={activeProject.artboard}
            journalStyle={activeProject.journalStyle}
            skills={skills}
            selectedSkillIds={activeProject.selectedSkillIds}
            dataSources={activeProject.dataSources}
            items={activeProject.items}
            messages={activeProject.messages}
            activeClusterSessionId={activeClusterSessionId}
            autoSendRequest={autoSendRequest}
            draftPrompt={draftPrompt}
            onDraftPromptChange={setDraftPrompt}
            onMessagesChange={(next: FigureChatMessage[]) =>
              updateActiveProject(prev => ({ ...prev, messages: next }))
            }
            onApplyCanvasOperations={handleApplyCanvasOps}
            onFocusItems={setSelectedIds}
            onOpenAiSettings={onOpenAiSettings}
          />
        </div>
      </div>

      {/* Script Inspector & Re-run Modal */}
      {inspectingItem && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
          onClick={closeScriptInspector}
        >
          <div
            className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
              <div className="flex items-center gap-2">
                <Code2 size={16} className="text-indigo-600" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  绘图脚本查看与实时重跑 — {inspectingItem.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeScriptInspector}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center gap-2">
                <select
                  value={scriptLang}
                  onChange={e => setScriptLang(e.target.value as 'python' | 'r' | 'javascript')}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="python">Python (matplotlib / seaborn)</option>
                  <option value="r">R (ggplot2 / ComplexHeatmap)</option>
                  <option value="javascript">Node.js 内置科学矢量引擎 (零依赖)</option>
                </select>
                <select
                  value={scriptTarget}
                  onChange={e => setScriptTarget(e.target.value as 'local' | 'cluster')}
                  className="rounded-md border border-slate-200 bg-white px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="local">本机运行</option>
                  <option value="cluster" disabled={!activeClusterSessionId}>
                    集群运行 {clusters.find(c => c.sessionId === activeClusterSessionId)?.label || '(未选择)'}
                  </option>
                </select>
              </div>
              <button
                type="button"
                disabled={scriptRunning || !scriptCode.trim()}
                onClick={() => void handleRerunScript()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {scriptRunning ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
                <span>重新运行并更新画板组件</span>
              </button>
            </div>

            <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden p-4">
              <textarea
                value={scriptCode}
                onChange={e => setScriptCode(e.target.value)}
                spellCheck={false}
                className="min-h-[260px] flex-1 resize-none rounded-xl border border-slate-200 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 outline-none focus:border-indigo-500 dark:border-slate-700"
              />
              {scriptError && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
                  {scriptError}
                </div>
              )}
              {scriptOutput && (
                <pre className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                  {scriptOutput}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
