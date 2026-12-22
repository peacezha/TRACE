import { useWorkflowLocale, useWorkflowText } from '../../i18n';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Loader2,
  Send,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type {
  ArtboardConfig,
  CanvasItem,
  CanvasOperation,
  FigureChatMessage,
  FigureDataSource,
  FigureSkillMeta,
  JournalStyleId,
} from '@/shared/figureStudio';
import type { AIProfile } from '../../services/aiProfile';
import { streamFigureStudioChat } from './api';

interface FigureChatPanelProps {
  profile: AIProfile;
  isAiConfigured: boolean;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  skills: FigureSkillMeta[];
  selectedSkillIds: string[];
  dataSources: FigureDataSource[];
  items: CanvasItem[];
  messages: FigureChatMessage[];
  activeClusterSessionId?: string | null;
  draftPrompt: string;
  autoSendRequest?: { nonce: number; prompt: string } | null;
  onDraftPromptChange: (val: string) => void;
  onMessagesChange: (next: FigureChatMessage[]) => void;
  onApplyCanvasOperations: (ops: CanvasOperation[]) => string[];
  onFocusItems: (ids: string[]) => void;
  onOpenAiSettings: () => void;
}

const TOOL_NAME_ZH: Record<string, string> = {
  select_plotting_skills: 'AI 自动匹配绘图技能',
  inspect_dataset: '检查数据结构',
  run_local_plot_script: '运行本地绘图脚本',
  run_cluster_plot_script: '运行集群绘图脚本',
  emit_canvas_components: '绘制自由画板组件',
  update_canvas_layout: '调整画板布局样式',
};

export default function FigureChatPanel({
  profile,
  isAiConfigured,
  artboard,
  journalStyle,
  skills,
  selectedSkillIds,
  dataSources,
  items,
  messages,
  activeClusterSessionId,
  draftPrompt,
  autoSendRequest,
  onDraftPromptChange,
  onMessagesChange,
  onApplyCanvasOperations,
  onFocusItems,
  onOpenAiSettings,
}: FigureChatPanelProps) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const [streaming, setStreaming] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [streamContent, setStreamContent] = useState('');
  const [streamReasoning, setStreamReasoning] = useState('');
  const [streamMatchedSkills, setStreamMatchedSkills] = useState<Array<{ id: string; title: string; accentColor: string }>>([]);
  const [streamTools, setStreamTools] = useState<Array<{ name: string; status: 'running' | 'ok' | 'error'; summary: string }>>([]);
  const [errorText, setErrorText] = useState('');
  const [openReasoningIds, setOpenReasoningIds] = useState<Record<string, boolean>>({});
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastAutoSendNonceRef = useRef<number>(0);

  const activeSkills = useMemo(
    () => skills.filter(s => selectedSkillIds.includes(s.id)),
    [skills, selectedSkillIds],
  );

  // Auto-scroll chat viewport on new messages or streaming deltas
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, streamContent, streamTools.length, statusText]);

  // Focus input when an external action prefills draftPrompt
  useEffect(() => {
    if (draftPrompt && inputRef.current) {
      inputRef.current.focus();
    }
  }, [draftPrompt]);

  // Auto-send immediately when triggered by Composite Figure Studio's 「AI 绘此槽」/「一键生成整套组合图」
  useEffect(() => {
    if (!autoSendRequest || !autoSendRequest.prompt.trim()) return;
    if (autoSendRequest.nonce === lastAutoSendNonceRef.current) return;
    lastAutoSendNonceRef.current = autoSendRequest.nonce;
    if (isAiConfigured && !streaming) {
      void handleSend(autoSendRequest.prompt);
    } else {
      onDraftPromptChange(autoSendRequest.prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSendRequest]);

  const starterPrompts = useMemo(() => {
    const list: string[] = [];
    if (activeSkills.length > 0 && activeSkills[0].examplePrompt) {
      list.push(activeSkills[0].examplePrompt);
    }
    if (dataSources.length > 0) {
      list.push(`读取已挂载的数据文件 ${dataSources[0].name}，按当前期刊风格绘制高分辨发表级统计图，并自动标注核心显著位点/指标。`);
    }
    list.push('请绘制一张三阶段图形摘要（Graphical Abstract / TOC）：左侧样本与多组学测序、中间核心调控机制通路、右侧表型与临床验证，所有模块与箭头需作为独立可拖动组件输出。');
    if (items.length >= 2) {
      list.push('请重新排布当前画板上的所有组件，按出版级多子图网格整齐对齐，并补全 A / B / C 子图角标与总标题。');
    }
    return list.slice(0, 3);
  }, [activeSkills, dataSources, items.length]);

  useLayoutEffect(() => () => {
    abortRef.current?.abort();
    abortRef.current = null;
  }, []);

  const handleStop = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStreaming(false);
    setStatusText('');
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draftPrompt).trim();
    if (!text || streaming || abortRef.current) return;
    if (!isAiConfigured) {
      onDraftPromptChange(text);
      setErrorText('请先配置 AI 模型，再发送绘图请求。');
      return;
    }

    setErrorText('');
    onDraftPromptChange('');
    const userMsg: FigureChatMessage = {
      id: `msg-${Date.now().toString(36)}-u`,
      role: 'user',
      content: text,
      skillIds: [...selectedSkillIds],
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...messages, userMsg];
    onMessagesChange(nextHistory);

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setStatusText('正在理解科研绘图需求…');
    setStreamContent('');
    setStreamReasoning('');
    setStreamMatchedSkills([]);
    setStreamTools([]);

    let accContent = '';
    let accReasoning = '';
    const accTools: Array<{ name: string; status: 'ok' | 'error'; summary: string }> = [];
    const accMatchedSkills: Array<{ id: string; title: string; accentColor: string }> = [];
    const accCreatedIds: string[] = [];

    try {
      await streamFigureStudioChat({
        profile,
        messages: nextHistory.slice(-16).map(m => ({ role: m.role, content: m.content })),
        artboard,
        journalStyle,
        selectedSkillIds,
        dataSources,
        currentItems: items,
        sessionId: activeClusterSessionId,
        signal: controller.signal,
        onEvent: (ev) => {
          if (abortRef.current !== controller) return;
          if (ev.type === 'status' && ev.message) {
            setStatusText(ev.message);
          } else if (ev.type === 'skills_selected' && Array.isArray(ev.skills)) {
            for (const s of ev.skills) {
              if (!accMatchedSkills.some(x => x.id === s.id)) {
                accMatchedSkills.push(s);
              }
            }
            setStreamMatchedSkills([...accMatchedSkills]);
            if (ev.reason) {
              setStatusText(`${ev.reason}：${ev.skills.map(s => s.title).join('、')}`);
            }
          } else if (ev.type === 'reasoning' && ev.content) {
            accReasoning += ev.content;
            setStreamReasoning(accReasoning);
          } else if (ev.type === 'content' && ev.content) {
            accContent += ev.content;
            setStreamContent(accContent);
          } else if (ev.type === 'tool_call' && ev.tool) {
            const toolName = ev.tool;
            setStatusText(`正在执行：${TOOL_NAME_ZH[toolName] || toolName}…`);
            setStreamTools(prev => [
              ...prev,
              { name: toolName, status: 'running', summary: '执行中…' },
            ]);
          } else if (ev.type === 'tool_result' && ev.tool) {
            const toolName = ev.tool;
            const st = ev.status === 'error' ? 'error' : 'ok';
            const sum = ev.result || (st === 'ok' ? '已完成' : '执行失败');
            accTools.push({ name: toolName, status: st, summary: sum });
            setStreamTools(prev => {
              const copy = [...prev];
              let idx = -1;
              for (let i = copy.length - 1; i >= 0; i--) {
                if (copy[i].name === toolName && copy[i].status === 'running') {
                  idx = i;
                  break;
                }
              }
              if (idx >= 0) copy[idx] = { name: toolName, status: st, summary: sum };
              else copy.push({ name: toolName, status: st, summary: sum });
              return copy;
            });
          } else if (ev.type === 'canvas_ops' && Array.isArray(ev.ops)) {
            const added = onApplyCanvasOperations(ev.ops);
            accCreatedIds.push(...added);
          } else if (ev.type === 'done' && ev.content && !accContent) {
            accContent = ev.content;
            setStreamContent(accContent);
          }
        },
      });

      if (abortRef.current !== controller) return;
      const assistantMsg: FigureChatMessage = {
        id: `msg-${Date.now().toString(36)}-a`,
        role: 'assistant',
        content:
          accContent.trim() ||
          (accCreatedIds.length > 0
            ? `已在画板生成 ${accCreatedIds.length} 个可自由拖动编辑的科研绘图组件。你可以直接在中间画板拖动位置、调整尺寸，或继续告诉我修改意见。`
            : '已完成处理。'),
        reasoning: accReasoning.trim() || undefined,
        skillIds: accMatchedSkills.map(s => s.id),
        matchedSkills: accMatchedSkills.length > 0 ? accMatchedSkills : undefined,
        createdItemIds: accCreatedIds.length > 0 ? accCreatedIds : undefined,
        toolLogs: accTools.length > 0 ? accTools : undefined,
        createdAt: new Date().toISOString(),
      };
      onMessagesChange([...nextHistory, assistantMsg]);
    } catch (err: any) {
      if (abortRef.current === controller && err?.name !== 'AbortError') {
        setErrorText(err?.message || 'AI 科研绘图请求失败');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreaming(false);
        setStatusText('');
        setStreamContent('');
        setStreamReasoning('');
        setStreamMatchedSkills([]);
        setStreamTools([]);
      }
    }
  };

  return (
    <div className="flex h-full w-[356px] shrink-0 flex-col border-l border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-2.5 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-600 text-white shadow-xs">
            <Sparkles size={13} />
          </div>
          <div>
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">AI 科研绘图助手</h3>
            <p className="text-[10px] text-slate-400">对话生成统计图与可拆分矢量模块</p>
          </div>
        </div>
        {messages.length > 0 && (
          <button
            type="button"
            disabled={streaming}
            onClick={() => onMessagesChange([])}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-rose-500 disabled:opacity-40 dark:hover:bg-slate-800"
            title="清空绘图对话记录（保留画板组件）"
          >
            <Trash2 size={13} />
          </button>
        )}
      </div>

      {/* Active Context Chips (Auto Skill Mode + Attached Data) */}
      <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-950/40">
        <div className="flex flex-wrap items-center gap-1">
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-100/80 px-2 py-0.5 text-[10px] font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-300">
            <Sparkles size={10} />
            {activeSkills.length > 0 ? english ? `Preferred skills: ${activeSkills.map(s => s.titleEn || t(s.title)).join(', ')}` : `优先使用：${activeSkills.map(s => s.title).join('、')}` : `AI 自动匹配技能（${skills.length} 项）`}
          </span>
          {dataSources.map(ds => (
            <span
              key={ds.id}
              className="inline-flex items-center gap-1 rounded-full bg-emerald-100/80 px-2 py-0.5 text-[10px] font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
              title={ds.path}
            >
              <Database size={10} />
              {ds.name}
            </span>
          ))}
        </div>
      </div>

      {/* Missing AI config warning */}
      {!isAiConfigured && (
        <div className="mx-3 mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-1.5">
            <AlertCircle size={14} className="shrink-0" />
            <span>尚未配置 AI 模型 API Key</span>
          </div>
          <button
            type="button"
            onClick={onOpenAiSettings}
            className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-700"
          >
            <Settings2 size={11} />
            <span>去配置</span>
          </button>
        </div>
      )}

      {/* Messages Thread */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3 text-xs">
        {messages.length === 0 && !streaming && (
          <div className="space-y-2.5 pt-2">
            <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              快捷绘图指令（点击直接发送）：
            </p>
            {starterPrompts.map((prompt, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => void handleSend(prompt)}
                className="block w-full rounded-xl border border-slate-200/80 bg-slate-50/70 p-2.5 text-left text-[11px] leading-relaxed text-slate-700 transition hover:border-sky-400 hover:bg-sky-50/60 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-200"
              >
                {t(prompt)}
              </button>
            ))}
          </div>
        )}

        {messages.map(msg => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[94%] rounded-2xl px-3 py-2 ${
                msg.role === 'user'
                  ? 'bg-sky-600 text-white'
                  : 'border border-slate-200/80 bg-slate-50/80 text-slate-800 dark:border-slate-800 dark:bg-slate-800/70 dark:text-slate-100'
              }`}
            >
              {msg.reasoning && (
                <div className="mb-2 border-b border-slate-200/70 pb-1.5 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenReasoningIds(prev => ({ ...prev, [msg.id]: !prev[msg.id] }))
                    }
                    className="flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400"
                  >
                    <Brain size={11} />
                    <span>深度思考过程</span>
                    {openReasoningIds[msg.id] ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>
                  {openReasoningIds[msg.id] && (
                    <div className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded bg-white/70 p-2 text-[10px] text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
                      {msg.reasoning}
                    </div>
                  )}
                </div>
              )}

              {msg.matchedSkills && msg.matchedSkills.length > 0 && (
                <div className="mb-2 flex flex-wrap items-center gap-1">
                  <span className="text-[10px] text-slate-400">AI 选用技能：</span>
                  {msg.matchedSkills.map(s => (
                    <span
                      key={s.id}
                      className="inline-flex items-center gap-1 rounded-full bg-sky-100/90 px-2 py-0.5 text-[10px] font-medium text-sky-800 dark:bg-sky-950 dark:text-sky-300"
                    >
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.accentColor }} />
                      {s.title}
                    </span>
                  ))}
                </div>
              )}

              {msg.toolLogs && msg.toolLogs.length > 0 && (
                <div className="mb-2 space-y-1">
                  {msg.toolLogs.map((t, i) => (
                    <div
                      key={i}
                      className="flex items-start gap-1.5 rounded-lg bg-white/80 px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-900/70 dark:text-slate-300"
                    >
                      {t.status === 'ok' ? (
                        <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-600" />
                      ) : (
                        <XCircle size={12} className="mt-0.5 shrink-0 text-rose-500" />
                      )}
                      <div className="min-w-0">
                        <span className="font-semibold">{TOOL_NAME_ZH[t.name] || t.name}：</span>
                        <span className="break-words">{t.summary}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div data-user-content="true" className={`prose prose-xs max-w-none leading-relaxed ${msg.role === 'user' ? 'prose-invert text-white' : 'dark:prose-invert'}`}>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
              </div>

              {msg.createdItemIds && msg.createdItemIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => onFocusItems(msg.createdItemIds!)}
                  className="mt-2 inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-[10px] font-medium text-sky-700 hover:bg-sky-200 dark:bg-sky-900/60 dark:text-sky-300"
                >
                  <Sparkles size={10} />
                  <span>选中本次生成的 {msg.createdItemIds.length} 个组件</span>
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Live Streaming Bubble */}
        {streaming && (
          <div className="rounded-2xl border border-sky-200 bg-sky-50/40 p-3 dark:border-sky-800/60 dark:bg-sky-950/20">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-sky-700 dark:text-sky-300">
              <Loader2 size={13} className="animate-spin" />
              <span>{statusText || '正在绘制中…'}</span>
            </div>

            {streamMatchedSkills.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                {streamMatchedSkills.map(s => (
                  <span
                    key={s.id}
                    className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-medium text-sky-800 shadow-2xs dark:bg-slate-900 dark:text-sky-300"
                  >
                    <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: s.accentColor }} />
                    {s.title}
                  </span>
                ))}
              </div>
            )}

            {streamReasoning && (
              <div className="mt-1.5 max-h-24 overflow-y-auto whitespace-pre-wrap rounded bg-white/70 p-1.5 text-[10px] text-slate-500 dark:bg-slate-900/60">
                {streamReasoning.slice(-500)}
              </div>
            )}

            {streamTools.length > 0 && (
              <div className="mt-2 space-y-1">
                {streamTools.map((t, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-1.5 rounded bg-white/80 px-2 py-1 text-[10px] text-slate-600 dark:bg-slate-900/80 dark:text-slate-300"
                  >
                    {t.status === 'running' ? (
                      <Wrench size={11} className="animate-pulse text-sky-600" />
                    ) : t.status === 'ok' ? (
                      <CheckCircle2 size={11} className="text-emerald-600" />
                    ) : (
                      <XCircle size={11} className="text-rose-500" />
                    )}
                    <span className="font-medium">{TOOL_NAME_ZH[t.name] || t.name}</span>
                    <span className="truncate text-slate-400">{t.summary}</span>
                  </div>
                ))}
              </div>
            )}

            {streamContent && (
              <div className="prose prose-xs mt-2 max-w-none leading-relaxed dark:prose-invert">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{streamContent}</ReactMarkdown>
              </div>
            )}
          </div>
        )}

        {errorText && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-2.5 text-[11px] text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
            {errorText}
            {messages.at(-1)?.role === 'user' && !draftPrompt && (
              <button className="ml-2 underline" onClick={() => onDraftPromptChange(messages.at(-1)!.content)}>恢复提问</button>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="border-t border-slate-200/80 p-2.5 dark:border-slate-800">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 focus-within:border-sky-500 focus-within:bg-white dark:border-slate-700 dark:bg-slate-800/80">
          <textarea
            ref={inputRef}
            rows={3}
            value={draftPrompt}
            onChange={e => onDraftPromptChange(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="描述你要绘制的科研图表、图形摘要（TOC）或通路机制；例如：用已上传的 DEG 数据绘制 Nature 风格火山图并标注前 8 个显著基因…"
            className="w-full resize-none bg-transparent text-xs leading-relaxed text-slate-800 outline-none placeholder:text-slate-400 dark:text-slate-100"
          />
          <div className="mt-1.5 flex items-center justify-between">
            <span className="text-[10px] text-slate-400">Enter 发送 · Shift+Enter 换行</span>
            {streaming ? (
              <button
                type="button"
                onClick={handleStop}
                className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700"
              >
                <Square size={11} />
                <span>停止</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={!draftPrompt.trim()}
                onClick={() => void handleSend()}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1 text-xs font-medium text-white shadow-xs transition hover:bg-sky-700 disabled:opacity-40"
              >
                <Send size={12} />
                <span>绘制</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
