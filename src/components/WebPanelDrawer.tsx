// 侧边网页栏：AI 答复里的 http(s) 链接用 <webview> 内嵌；集群远程 HTML
// （report.html 等）经专用流式接口取回后用沙箱 iframe 渲染。
// 支持多标签：新页面追加为标签，内容常驻（切换不重载），全部关闭后面板隐藏。
import { useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft, ArrowRight, ExternalLink, FileCode2, Globe, GripVertical, Loader2, Maximize2, Minimize2, PanelRightClose, RefreshCw, X } from 'lucide-react';
import { webPanelTabKey } from '../services/webPanelTabs';
import HtmlReportFrame from './rich-content/HtmlReportFrame';

export interface WebPanelRequest {
  /** http(s) 外链：<webview> 内嵌浏览 */
  url?: string;
  /** 集群远程 HTML 路径：经 /api/files/read 取回后沙箱渲染 */
  remotePath?: string;
  /** 标题栏展示名（链接文本或文件名） */
  title?: string;
  /** remotePath 所属的集群会话；本地工作台为 null（远程模式不会出现） */
  sessionId?: string | null;
  workspace?: string;
  /** Known project/run directories for resolving a relative cluster report. */
  remoteBasePaths?: string[];
}

interface WebPanelDrawerProps {
  panels: WebPanelRequest[];
  activeIndex: number;
  onSelectTab: (index: number) => void;
  onCloseTab: (index: number) => void;
  /** 关闭整个面板（全部标签） */
  onClose: () => void;
}

type LoadState = 'loading' | 'ready' | 'error';

function tabLabel(tab: WebPanelRequest): string {
  return tab.title || tab.url || tab.remotePath || '';
}

export default function WebPanelDrawer({ panels, activeIndex, onSelectTab, onCloseTab, onClose }: WebPanelDrawerProps) {
  const active = panels[activeIndex] ?? panels[panels.length - 1];
  const [maximized, setMaximized] = useState(false);
  const resizeCleanup = useRef<(() => void) | null>(null);
  // 本组件把 body.userSelect 置为 'none' 前记住的原值；null 表示当前值不是我们设置的
  const bodySelectionRestore = useRef<string | null>(null);
  useEffect(() => () => resizeCleanup.current?.(), []);
  // 兜底：拖拽中在窗口外松开鼠标时 pointerup 可能到不了 document，body 上残留的
  // userSelect:'none' 会让全应用无法选中文字。后续任何 pointerup 到达时，若拖拽已结束
  // 而残留值确实是本组件设置的，写回记住的原值（不清别人设置的值）。
  useEffect(() => {
    const restoreBodySelection = () => {
      if (resizeCleanup.current) return;
      if (bodySelectionRestore.current === null) return;
      document.body.style.userSelect = bodySelectionRestore.current;
      bodySelectionRestore.current = null;
    };
    window.addEventListener('pointerup', restoreBodySelection);
    return () => window.removeEventListener('pointerup', restoreBodySelection);
  }, []);
  const [panelWidth, setPanelWidth] = useState(() => {
    // Classic layout starts at v0.4.39's 600px; do not inherit the redesigned width.
    const stored = Number(window.localStorage.getItem('trace_lab_web_panel_width_classic'));
    return Number.isFinite(stored) && stored >= 440 ? stored : 600;
  });
  useEffect(() => {
    window.localStorage.setItem('trace_lab_web_panel_width_classic', String(Math.round(panelWidth)));
  }, [panelWidth]);

  const beginResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (maximized) return;
    resizeCleanup.current?.();
    event.preventDefault();
    // 指针捕获到拖拽柄：鼠标在窗口外松开时 pointerup/pointercancel 仍会派发到本组件
    // 并冒泡到 document，避免恢复逻辑丢失导致 body.userSelect='none' 永久残留
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* 测试环境等不支持指针捕获时忽略 */ }
    const startX = event.clientX;
    const startWidth = panelWidth;
    const previousCursor = document.body.style.cursor;
    const previousSelection = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    bodySelectionRestore.current = previousSelection;
    const move = (moveEvent: PointerEvent) => {
      const next = Math.max(440, Math.min(window.innerWidth - 32, startWidth + startX - moveEvent.clientX));
      setPanelWidth(next);
    };
    const finish = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', finish);
      document.removeEventListener('pointercancel', finish);
      document.body.style.cursor = previousCursor;
      if (bodySelectionRestore.current !== null) {
        document.body.style.userSelect = bodySelectionRestore.current;
        bodySelectionRestore.current = null;
      }
      resizeCleanup.current = null;
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', finish, { once: true });
    document.addEventListener('pointercancel', finish, { once: true });
    resizeCleanup.current = finish;
  };
  return (
    <AnimatePresence>
      {panels.length > 0 && active && (
        <motion.aside
          initial={{ x: '100%' }}
          animate={{ x: 0 }}
          exit={{ x: '100%' }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          style={{ width: maximized ? '100vw' : `${panelWidth}px`, maxWidth: maximized ? '100vw' : '92vw' }}
          className="fixed inset-y-0 right-0 z-40 flex flex-col bg-scholar-900 border-l border-scholar-700 shadow-2xl shadow-black/50"
          data-testid="web-panel-drawer"
        >
          {!maximized && (
            <button
              type="button"
              onPointerDown={beginResize}
              className="absolute inset-y-0 left-0 z-10 w-2 -translate-x-1 cursor-col-resize text-transparent hover:text-accent focus:text-accent"
              aria-label="调整网页面板宽度"
              title="拖动调整宽度"
            >
              <GripVertical className="absolute left-0 top-1/2 h-5 w-5 -translate-x-1/3 -translate-y-1/2" />
            </button>
          )}
          {/* 标签条：标题截断 + 单个关闭 × */}
          <div
            className="flex items-stretch gap-0.5 px-2 pt-1.5 border-b border-scholar-700 bg-scholar-950/80 overflow-x-auto shrink-0"
            data-testid="web-panel-tabs"
          >
            {panels.map((tab, index) => {
              const label = tabLabel(tab);
              const isActive = index === activeIndex;
              return (
                <div
                  key={webPanelTabKey(tab)}
                  className={`group flex items-center rounded-t-md border border-b-0 max-w-[180px] ${
                    isActive
                      ? 'bg-scholar-900 border-scholar-700 text-scholar-100'
                      : 'border-transparent text-scholar-400 hover:text-scholar-200 hover:bg-scholar-800/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTab(index)}
                    aria-current={isActive}
                    title={label}
                    className="flex items-center gap-1.5 min-w-0 pl-2 pr-1 py-1.5 text-[11px]"
                  >
                    {tab.url
                      ? <Globe className="w-3 h-3 text-accent shrink-0" />
                      : <FileCode2 className="w-3 h-3 text-accent shrink-0" />}
                    <span className="truncate">{label}</span>
                  </button>
                  <button
                    type="button"
                    onClick={event => { event.stopPropagation(); onCloseTab(index); }}
                    aria-label={`关闭标签：${label}`}
                    title="关闭标签"
                    className={`p-1 mr-0.5 rounded text-scholar-500 hover:text-scholar-200 hover:bg-scholar-700/70 shrink-0 ${
                      isActive ? '' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
          <WebPanelHeader panel={active} onClose={onClose} maximized={maximized} onToggleMaximized={() => setMaximized(value => !value)} />
          {/* 内容常驻：切换标签不重载网页，隐藏的标签保持加载状态 */}
          {panels.map((tab, index) => (
            <div
              key={webPanelTabKey(tab)}
              className={index === activeIndex ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}
            >
              <WebPanelContent panel={tab} />
            </div>
          ))}
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

function isUrlPanel(panel: WebPanelRequest): boolean {
  return !!panel.url && /^https?:\/\//i.test(panel.url);
}

function WebPanelHeader({ panel, onClose, maximized, onToggleMaximized }: { panel: WebPanelRequest; onClose: () => void; maximized: boolean; onToggleMaximized: () => void }) {
  const isUrlMode = isUrlPanel(panel);
  const displayTarget = panel.url || panel.remotePath || '';
  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b border-scholar-700 bg-scholar-950/60 shrink-0">
      {isUrlMode
        ? <Globe className="w-3.5 h-3.5 text-accent shrink-0" />
        : <FileCode2 className="w-3.5 h-3.5 text-accent shrink-0" />}
      <div className="flex-1 min-w-0">
        {panel.title && <div className="text-xs text-scholar-100 truncate">{panel.title}</div>}
        <div className={`text-[10px] text-scholar-500 truncate font-mono ${panel.title ? '' : 'text-xs text-scholar-300'}`}>
          {displayTarget}
        </div>
      </div>
      {isUrlMode && (
        // 主进程 setWindowOpenHandler 兜底：http(s) 一律进系统浏览器
        <a
          href={panel.url}
          target="_blank"
          rel="noreferrer"
          className="btn-icon"
          title="在浏览器中打开"
          aria-label="在浏览器中打开"
        >
          <ExternalLink className="w-3.5 h-3.5" />
        </a>
      )}
      <button type="button" onClick={onToggleMaximized} className="btn-icon" title={maximized ? '退出全屏预览' : '全屏预览'} aria-label={maximized ? '退出全屏预览' : '全屏预览'}>
        {maximized ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
      </button>
      <button type="button" onClick={onClose} className="btn-icon" title="关闭" aria-label="关闭">
        <PanelRightClose className="w-4 h-4" />
      </button>
    </div>
  );
}

function WebPanelContent({ panel }: { panel: WebPanelRequest }) {
  return isUrlPanel(panel)
    ? <WebViewContent url={panel.url!} />
    : <RemoteHtmlContent panel={panel} />;
}

/** http(s) 外链：Electron <webview> 内嵌（partition 隔离会话，不影响主窗口登录态） */
function WebViewContent({ url }: { url: string }) {
  return window.traceDesktop
    ? <DesktopWebViewContent url={url} />
    : <BrowserWebContent url={url} />;
}

/** Browsers have no Electron webview. Some sites forbid frames; keep an explicit external-open fallback. */
function BrowserWebContent({ url }: { url: string }) {
  const [revision, setRevision] = useState(0);
  const [currentUrl, setCurrentUrl] = useState(url);
  const [addressInput, setAddressInput] = useState(url);

  useEffect(() => {
    setCurrentUrl(url);
    setAddressInput(url);
  }, [url]);

  const navigate = (e: FormEvent) => {
    e.preventDefault();
    const raw = addressInput.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setCurrentUrl(normalized);
    setAddressInput(normalized);
    setRevision(v => v + 1);
  };

  return <div className="flex-1 min-h-0 flex flex-col bg-white">
    <form onSubmit={navigate} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-scholar-950 border-b border-scholar-700 text-[11px] text-scholar-300">
      <button type="button" className="btn-icon !w-6 !h-6" title="重新加载" onClick={() => setRevision(value => value + 1)}>
        <RefreshCw className="w-3 h-3" />
      </button>
      <input
        value={addressInput}
        onChange={e => setAddressInput(e.target.value)}
        aria-label="网址"
        className="flex-1 min-w-0 rounded border border-scholar-700 bg-scholar-900 px-2 py-0.5 font-mono text-[11px] text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
      />
      <a href={currentUrl} target="_blank" rel="noopener noreferrer" className="shrink-0 text-[11px] text-accent hover:underline">新标签页打开</a>
    </form>
    <div className="flex items-center justify-between gap-2 px-3 py-1 bg-scholar-900 text-[10px] text-scholar-500">
      <span>部分网站禁止内嵌显示；空白时请在新标签页打开，或使用桌面端内置浏览器。</span>
      <button type="button" className="text-accent hover:underline shrink-0" onClick={() => setRevision(value => value + 1)}>重新加载</button>
    </div>
    <iframe
      key={`${currentUrl}-${revision}`}
      title="网页浏览"
      src={currentUrl}
      sandbox="allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
      referrerPolicy="no-referrer"
      className="flex-1 min-h-0 w-full border-0"
      data-testid="webpanel-browser-iframe"
    />
  </div>;
}

interface ElectronWebviewElement extends HTMLElement {
  addEventListener: (type: string, listener: (event: any) => void) => void;
  removeEventListener: (type: string, listener: (event: any) => void) => void;
  reload?: () => void;
  goBack?: () => void;
  goForward?: () => void;
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  loadURL?: (url: string) => void;
  getURL?: () => string;
}

function DesktopWebViewContent({ url }: { url: string }) {
  const webviewRef = useRef<HTMLElement | null>(null);
  const [state, setState] = useState<LoadState>('loading');
  const [errorDetail, setErrorDetail] = useState('');
  const [addressInput, setAddressInput] = useState(url);
  const [canBack, setCanBack] = useState(false);
  const [canForward, setCanForward] = useState(false);

  useEffect(() => {
    setAddressInput(url);
    setState('loading');
    setErrorDetail('');
  }, [url]);

  useEffect(() => {
    const view = webviewRef.current as ElectronWebviewElement | null;
    if (!view || typeof view.addEventListener !== 'function') return undefined;
    const syncNav = () => {
      try {
        setCanBack(Boolean(view.canGoBack?.()));
        setCanForward(Boolean(view.canGoForward?.()));
        const current = view.getURL?.();
        if (current) setAddressInput(current);
      } catch { /* ignore */ }
    };
    const onStartLoading = () => {
      setState('loading');
      setErrorDetail('');
    };
    const onReady = () => {
      setState('ready');
      syncNav();
    };
    const onNavigate = (event: { url?: string }) => {
      if (event?.url) setAddressInput(event.url);
      syncNav();
    };
    // 关键修复：只对主框架错误置 error；忽略子资源/广告/追踪脚本失败以及正常跳转触发的 ERR_ABORTED (-3)
    const onFail = (event: { isMainFrame?: boolean; errorCode?: number; errorDescription?: string; validatedURL?: string }) => {
      if (event?.isMainFrame === false) return;
      if (event?.errorCode === -3) return;
      setErrorDetail(event?.errorDescription ? `${event.errorDescription} (${event.errorCode ?? ''})` : '');
      setState('error');
    };
    view.addEventListener('did-start-loading', onStartLoading);
    view.addEventListener('dom-ready', onReady);
    view.addEventListener('did-stop-loading', onReady);
    view.addEventListener('did-navigate', onNavigate);
    view.addEventListener('did-navigate-in-page', onNavigate);
    view.addEventListener('did-fail-load', onFail);
    return () => {
      view.removeEventListener?.('did-start-loading', onStartLoading);
      view.removeEventListener?.('dom-ready', onReady);
      view.removeEventListener?.('did-stop-loading', onReady);
      view.removeEventListener?.('did-navigate', onNavigate);
      view.removeEventListener?.('did-navigate-in-page', onNavigate);
      view.removeEventListener?.('did-fail-load', onFail);
    };
  }, [url]);

  const handleRetry = () => {
    setState('loading');
    setErrorDetail('');
    const view = webviewRef.current as ElectronWebviewElement | null;
    if (view?.reload) view.reload();
    else setState('ready');
  };

  const handleNavigateSubmit = (e: FormEvent) => {
    e.preventDefault();
    const raw = addressInput.trim();
    if (!raw) return;
    const normalized = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    setAddressInput(normalized);
    setState('loading');
    const view = webviewRef.current as ElectronWebviewElement | null;
    if (view?.loadURL) view.loadURL(normalized);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white">
      <form
        onSubmit={handleNavigateSubmit}
        className="flex items-center gap-1 px-2 py-1.5 bg-scholar-950 border-b border-scholar-700 shrink-0"
      >
        <button
          type="button"
          disabled={!canBack}
          onClick={() => (webviewRef.current as ElectronWebviewElement | null)?.goBack?.()}
          className="btn-icon !w-6 !h-6 disabled:opacity-35"
          title="后退"
          aria-label="后退"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={!canForward}
          onClick={() => (webviewRef.current as ElectronWebviewElement | null)?.goForward?.()}
          className="btn-icon !w-6 !h-6 disabled:opacity-35"
          title="前进"
          aria-label="前进"
        >
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={handleRetry}
          className="btn-icon !w-6 !h-6"
          title="刷新网页"
          aria-label="刷新网页"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${state === 'loading' ? 'animate-spin text-accent' : ''}`} />
        </button>
        <input
          value={addressInput}
          onChange={e => setAddressInput(e.target.value)}
          aria-label="网页地址栏"
          className="flex-1 min-w-0 rounded border border-scholar-700 bg-scholar-900 px-2 py-0.5 font-mono text-[11px] text-scholar-100 focus:outline-none focus:ring-1 focus:ring-accent/50"
        />
      </form>
      <div className="flex-1 min-h-0 relative bg-white">
        {state === 'loading' && (
          <div className="pointer-events-none absolute right-3 top-3 z-10 flex items-center gap-1.5 rounded-full border border-scholar-700 bg-scholar-900/90 px-2.5 py-1 text-[11px] text-scholar-300 shadow">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" /> 加载中…
          </div>
        )}
        {state === 'error' && <LoadError detail={errorDetail} onRetry={handleRetry} />}
        <webview
          ref={webviewRef}
          src={url}
          partition="trace_lab-webpanel"
          {...{ allowpopups: 'true' as unknown as boolean }}
          className={`h-full w-full border-0 ${state === 'error' ? 'invisible' : ''}`}
          data-testid="webpanel-webview"
        />
      </div>
    </div>
  );
}

/** 集群/本地 HTML：专用接口流式传输，保留 CSP 沙箱渲染。
 *  默认启用脚本——这是用户自己的结果网页，交互图表需要 JS；CSP 仍禁外部网络，可手动关闭。 */
function RemoteHtmlContent({ panel }: { panel: WebPanelRequest }) {
  if (!panel.remotePath) return <LoadError detail="未提供报告路径" onRetry={() => {}} />;
  return <HtmlReportFrame path={panel.remotePath} sessionId={panel.sessionId} workspace={panel.workspace} remoteBasePaths={panel.remoteBasePaths} />;
}
function LoadError({ detail, onRetry }: { detail?: string; onRetry: () => void }) {
  return (
    <div className="flex-1 h-full flex flex-col items-center justify-center gap-2 bg-scholar-900 px-6 text-center">
      <p className="text-sm text-scholar-300">网页加载失败</p>
      {detail && <p className="text-[11px] text-scholar-500 break-all">{detail}</p>}
      <button type="button" onClick={onRetry} className="btn-ghost !text-[11px] !px-2.5 flex items-center gap-1">
        <RefreshCw className="w-3 h-3" /> 重试
      </button>
    </div>
  );
}
