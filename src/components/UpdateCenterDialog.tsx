import { useEffect, useState } from 'react';
import { useWorkflowLocale, useWorkflowText } from '../i18n';
import { translateUpdateMessage } from '../i18n/updateCopy';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import type { UpdateSettings, UpdateState } from '../types/desktop';

interface UpdateCenterDialogProps {
  onClose: () => void;
}

const initialState: UpdateState = {
  phase: 'idle',
  currentVersion: '—',
  availableVersion: '',
  percent: 0,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0,
  message: '正在读取更新状态…',
  updateUrl: '',
  autoCheck: true,
  configured: false,
  supported: false,
};

function formatBytes(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / (1024 ** index)).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

export default function UpdateCenterDialog({ onClose }: UpdateCenterDialogProps) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const updater = window.traceDesktop?.updates;
  const [state, setState] = useState<UpdateState>(initialState);
  const [settings, setSettings] = useState<UpdateSettings>({ updateUrl: '', autoCheck: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!updater) {
      setState(previous => ({ ...previous, message: '更新中心仅在 TRACE 桌面版中可用' }));
      return;
    }
    let active = true;
    const stop = updater.onStatus(next => {
      if (active) setState(next);
    });
    Promise.all([updater.getState(), updater.getSettings()])
      .then(([nextState, nextSettings]) => {
        if (!active) return;
        setState(nextState);
        setSettings(nextSettings);
      })
      .catch(reason => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      active = false;
      stop();
    };
  }, [updater]);

  const run = async (operation: () => Promise<UpdateState>) => {
    setBusy(true);
    setError('');
    try {
      setState(await operation());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = async () => {
    if (!updater) return;
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = await updater.saveSettings(settings);
      setSettings(next);
      setState(await updater.getState());
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2000);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const activeOperation = busy || ['checking', 'downloading', 'installing'].includes(state.phase);
  const hasNewerUpdate = (state.phase === 'available' || state.phase === 'downloading' || state.phase === 'downloaded')
    && Boolean(state.availableVersion && state.availableVersion !== state.currentVersion);
  const statusTone = state.phase === 'error'
    ? 'border-red-500/40 bg-red-500/5 text-red-400'
    : state.phase === 'downloaded' || state.phase === 'not-available'
      ? 'border-emerald-500/40 bg-emerald-500/5 text-emerald-400'
      : state.phase === 'available'
        ? 'border-accent/45 bg-accent/10 text-scholar-100'
        : 'border-scholar-700 bg-scholar-900/70 text-scholar-300';

  return (
    <div
      className="fixed inset-0 z-[85] bg-scholar-950/75 flex items-center justify-center p-4 backdrop-blur-sm"
      onClick={onClose}
      onKeyDown={e => { if (e.key === 'Escape') onClose(); }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('TRACE Lab 在线更新')}
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-lg border border-scholar-600 bg-scholar-800 shadow-lg"
        onClick={event => event.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-scholar-700 flex items-center gap-2 sticky top-0 bg-scholar-800 z-10">
          <RefreshCw className="w-4.5 h-4.5 text-accent" />
          <div className="flex-1 min-w-0">
            <h2 className="text-sm font-semibold text-scholar-100">{t('TRACE Lab 在线更新')}</h2>
            <p className="text-[10px] text-scholar-500 truncate">
              {t('当前版本 v')}{state.currentVersion} {english ? '· Source ' : '· 更新源：'}
              <span data-user-content="true">{state.feedLabel || 'GitHub Releases (peacezha/TRACE)'}</span>
            </p>
          </div>
          {state.releaseUrl && /^https?:\/\//i.test(state.releaseUrl) && (
            <a
              href={state.releaseUrl}
              target="_blank"
              rel="noreferrer"
              className="btn-ghost !px-2 !py-1 text-[11px] shrink-0"
              title={t('在浏览器打开 GitHub Releases 发布页')}
            >
              <ExternalLink className="w-3.5 h-3.5" /> {t('发布页')}
            </a>
          )}
          <button onClick={onClose} className="btn-icon" aria-label={t('关闭更新中心')}><X className="w-4 h-4" /></button>
        </div>

        <div className="p-4 space-y-4">
          {window.traceDesktop?.teamDeepSeek && (
            <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed" role="note">
              {english
                ? 'Team build. Automatic update checks are off. Install a team package to keep shared DeepSeek access. A public update will remove that access.'
                : '当前为团队版，已停用自动检查更新。请使用团队安装包升级，安装公开版会移除团队 DeepSeek 额度入口。'}
            </p>
          )}
          <div className={`rounded-lg border px-3 py-3 flex items-start gap-2 ${statusTone}`}>
            {activeOperation
              ? <Loader2 className="w-4 h-4 animate-spin shrink-0 mt-0.5" />
              : state.phase === 'downloaded' || state.phase === 'not-available'
                ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                : state.phase === 'error'
                  ? <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  : <RefreshCw className="w-4 h-4 shrink-0 mt-0.5" />}
            <div className="min-w-0 flex-1">
              <p className="text-xs leading-relaxed" role="status" data-i18n-skip="true">
                {state.message === initialState.message || !updater
                  ? t(state.message)
                  : english ? translateUpdateMessage(state.message) : state.message}
              </p>
              {hasNewerUpdate && (
                <p className="text-[10px] mt-1 opacity-85 font-medium">
                  {t('发现可用版本：v')}{state.availableVersion}{english ? ' (' : '（'}
                  {t(state.deliveryMode === 'direct' ? 'GitHub Releases 直连安装包 + SHA-256 校验' : '支持 .blockmap 差异增量更新')}{english ? ')' : '）'}
                </p>
              )}
              {state.releaseNotes && (
                <div data-user-content="true" className="mt-2 max-h-32 overflow-y-auto rounded border border-scholar-700/70 bg-scholar-950/60 p-2 text-[11px] leading-relaxed text-scholar-300 whitespace-pre-wrap">
                  {state.releaseNotes}
                </div>
              )}
            </div>
          </div>

          {(state.phase === 'downloading' || state.phase === 'downloaded') && (
            <div>
              <div className="h-2 rounded-full bg-scholar-700 overflow-hidden">
                <div className="h-full bg-accent transition-[width] duration-300" style={{ width: `${state.percent}%` }} />
              </div>
              <div className="mt-1 flex justify-between text-[10px] text-scholar-500">
                <span>{Math.round(state.percent)}%</span>
                <span>{state.total > 0 ? `${formatBytes(state.transferred)} / ${formatBytes(state.total)}` : ''}{state.bytesPerSecond > 0 ? ` · ${formatBytes(state.bytesPerSecond)}/s` : ''}</span>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              className="btn-primary justify-center"
              disabled={!updater || activeOperation}
              onClick={() => updater && void run(updater.check)}
            >
              {state.phase === 'checking' ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              {t('检查更新')}
            </button>
            {state.phase === 'available' ? (
              <button className="btn-primary justify-center" disabled={!updater || activeOperation} onClick={() => updater && void run(updater.download)}>
                <Download className="w-4 h-4" />{t('下载更新')}
              </button>
            ) : state.phase === 'downloaded' ? (
              <button className="btn-primary justify-center" disabled={!updater || activeOperation} onClick={() => updater && void run(updater.install)}>
                <Download className="w-4 h-4" />{t('安装并重启')}
              </button>
            ) : (
              <button className="btn-ghost justify-center" disabled={!updater || activeOperation} onClick={() => updater && void run(updater.pickAndInstall)}>
                <FolderOpen className="w-4 h-4" />{t('选择本地安装包')}
              </button>
            )}
          </div>

          <div className="border-t border-scholar-700 pt-4 space-y-3">
            <div>
              <label className="block text-xs text-scholar-300 mb-1">{t('自定义更新服务器地址（可选）')}</label>
              <input
                type="url"
                value={settings.updateUrl}
                onChange={event => setSettings(previous => ({ ...previous, updateUrl: event.target.value }))}
                placeholder={t('留空：默认从 GitHub Releases 更新')}
                className="w-full bg-scholar-950 border border-scholar-600 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent/50 focus:border-accent"
              />
              <p className="mt-1 text-[10px] text-scholar-500 leading-relaxed">
                {english ? 'By default, TRACE Lab checks GitHub Releases (' : '默认自动从 GitHub Releases（'}
                <code className="text-scholar-300">github.com/peacezha/TRACE</code>
                {english
                  ? ') and downloads only the changes instead of the full 300 MB installer. If GitHub is slow, enter a mirror or an HTTP directory hosted by your lab. It must contain '
                  : '）检查并下载差异增量更新（仅下载变更部分，无需重下完整 300MB 安装包）。 如国内直连较慢，可在此填写加速镜像或实验室自建 HTTP 更新目录（需含 '}
                <code className="text-scholar-300">latest.yml</code>
                {english ? ', the installer and its ' : '、安装包与 '}
                <code className="text-scholar-300">.blockmap</code>
                {english ? ' file. To upgrade offline, select “Choose local installer” above.' : '）；也可用上方“选择本地安装包”离线升级。'}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-scholar-300">
              <input
                type="checkbox"
                checked={!window.traceDesktop?.teamDeepSeek && settings.autoCheck}
                disabled={window.traceDesktop?.teamDeepSeek}
                onChange={event => setSettings(previous => ({ ...previous, autoCheck: event.target.checked }))}
              />
              {t('启动后自动检查，并每 6 小时检查一次')}
            </label>
            <button className="btn-ghost w-full justify-center" disabled={!updater || busy} onClick={() => void saveSettings()}>
              {saved ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <Save className="w-4 h-4" />}
              {t(saved ? '已保存' : '保存更新设置')}
            </button>
          </div>

          {error && <p role="alert" data-i18n-skip="true" className="text-xs text-red-400 flex items-start gap-1.5">
            <AlertCircle className="w-4 h-4 shrink-0" />{english ? translateUpdateMessage(error) : error}
          </p>}
          {!state.supported && updater && (
            <p className="text-[10px] text-amber-400 leading-relaxed">{t('当前运行的不是安装版，不能使用在线增量更新；仍可选择本地安装包升级。')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
