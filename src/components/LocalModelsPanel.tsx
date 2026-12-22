import React, { useEffect, useRef, useState } from 'react';
import { Check, Cpu, Download, ExternalLink, FolderOpen, HardDrive, LoaderCircle, Play, RefreshCw } from 'lucide-react';
import type { localModelInstall } from '../services/localModelInstall';
import type { LocalModelStatus } from '../types/desktop';
import './localModelsPanel.css';

import MODELS from '../../electron/local-model-catalog.json';
import { canonicalTag, requiresUpgrade } from '../../electron/local-model-tags.mjs';

const smallest = MODELS.reduce((a, b) => a.bytes <= b.bytes ? a : b);

function bytes(value: number) {
  if (value >= 1e9) return `${(value / 1e9).toFixed(1)} GB`;
  if (value >= 1e6) return `${Math.round(value / 1e6)} MB`;
  if (value >= 1e3) return `${Math.round(value / 1e3)} KB`;
  return `${value} B`;
}

function errorMessage(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
}

function installStage(status: string, english: boolean) {
  switch (status) {
    case 'preparing': return english ? 'Preparing installation' : '正在准备安装';
    case 'runtime-download': return english ? 'Downloading Ollama' : '正在下载 Ollama';
    case 'runtime-verify': return english ? 'Verifying Ollama' : '正在校验 Ollama';
    case 'runtime-extract': return english ? 'Extracting Ollama' : '正在解压 Ollama';
    case 'starting': return english ? 'Starting Ollama' : '正在启动 Ollama';
    case 'pulling manifest': return english ? 'Reading manifest' : '正在读取模型清单';
    case 'verifying sha256 digest': return english ? 'Verifying files' : '正在校验文件';
    case 'writing manifest': return english ? 'Saving manifest' : '正在保存模型清单';
    case 'success':
    case 'checking model': return english ? 'Checking model' : '正在检查模型';
    case 'loading': return english ? 'Loading model' : '正在加载模型';
    default: return english ? 'Downloading model' : '正在下载模型';
  }
}

type PanelProps = {
  english: boolean;
  activeModel: string;
  installState?: ReturnType<typeof localModelInstall.get>;
  onUse: (model: string) => void | Promise<void>;
  disabled: boolean;
};

type Action = { type: 'use'; model: string } | { type: 'installer' | 'start' | 'folder' };

export default function LocalModelsPanel({ english, activeModel, installState, onUse, disabled }: PanelProps) {
  const api = window.traceDesktop?.localModels;
  const panel = useRef<HTMLElement>(null);
  const panelId = React.useId();
  const [status, setStatus] = useState<LocalModelStatus>();
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [error, setError] = useState<{ message: string; model?: string }>();
  const [pending, setPending] = useState<Action>();
  const [activating, setActivating] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const progress = status?.progress;
  const installing = progress?.model || (pending?.type === 'use' ? pending.model : '')
    || (installState?.phase === 'installing' ? installState.model : '');
  const failure = error || (installState?.phase === 'failed' ? installState : undefined);
  const refresh = () => setRevision(value => value + 1);

  // AIChat owns the task. Closing the drawer stops only this observer.
  useEffect(() => {
    if (!api || !panel.current) return;
    let visible = typeof IntersectionObserver === 'undefined';
    let timer: number;
    let disposed = false;
    let polling = false;
    async function poll() {
      window.clearTimeout(timer);
      if (disposed || document.hidden || !visible || polling) return;
      polling = true;
      try {
        const snapshot = await api.status();
        if (disposed) return;
        setStatus(snapshot);
        // Once desktop work ends, profile persistence may still be in flight.
        setActivating(!!installing && !snapshot.progress && snapshot.models.some(
          model => canonicalTag(model.name) === canonicalTag(installing),
        ));
        setStatusError('');
      } catch (reason) {
        if (!disposed) setStatusError(errorMessage(reason));
      } finally {
        polling = false;
        if (!disposed) setRefreshing(false);
        if (!disposed && visible && !document.hidden) {
          timer = window.setTimeout(poll, installing ? 1000 : 5000);
        }
      }
    }
    const observer = visible ? undefined : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      void poll();
    });
    observer?.observe(panel.current);
    document.addEventListener('visibilitychange', poll);
    void poll();
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', poll);
    };
  }, [api, revision, installing]);

  if (!api) return null;
  const installed = new Map(status?.models.map(item => [canonicalTag(item.name), item]));
  const otherModels = [...installed.values()].filter(model => !MODELS.some(item => item.name === canonicalTag(model.name)));
  const busy = disabled || !!pending || !!installing || cancelling || !!statusError;
  const available = status?.online || status?.installed || status?.autoInstall;
  const windows = /^[a-z]:[\\/]/i.test(status?.modelsDir ?? '');
  const runtimeGB = ((status?.runtimeBytes || 1.77e9) / 1e9).toFixed(2);
  const total = progress?.total || 0;
  const completed = Math.min(total, progress?.completed || 0);
  const stage = activating ? (english ? 'Activating model' : '正在启用模型')
    : installStage(progress?.status || 'preparing', english);
  const transferLabel = progress?.status === 'runtime-download' ? 'Ollama' : english ? 'Current layer' : '当前分片';
  const title = english ? 'Local models' : '本地模型';
  const refreshLabel = english ? 'Refresh Ollama status' : '刷新 Ollama 状态';

  async function run(action: Action) {
    setPending(action);
    setError(undefined);
    setActivating(false);
    setCancelled(false);
    try {
      if (action.type === 'installer') await api.openInstaller();
      if (action.type === 'start') await api.start();
      if (action.type === 'folder') await api.chooseFolder();
      if (action.type === 'use') await onUse(action.model);
    } catch (reason) {
      const message = errorMessage(reason);
      if (action.type === 'use' && /cancelled|canceled|已取消/i.test(message)) setCancelled(true);
      else setError({ message, model: action.type === 'use' ? action.model : undefined });
    } finally {
      setPending(undefined);
      setCancelling(false);
      refresh();
    }
  }

  async function cancel() {
    setCancelling(true);
    setError(undefined);
    try {
      await api.cancel();
      // For a task started here, onUse confirms cancellation or reports a separate failure.
      if (pending?.type !== 'use') {
        setCancelled(true);
        setCancelling(false);
      }
    } catch (reason) {
      setError({ message: errorMessage(reason) });
      setCancelling(false);
    } finally {
      refresh();
    }
  }

  function modelCard(name: string, preset?: typeof MODELS[number]) {
    const tag = canonicalTag(name);
    const model = installed.get(tag);
    const recommended = preset === MODELS[0];
    const working = tag === canonicalTag(installing);
    const retry = failure?.model && tag === canonicalTag(failure.model);
    const active = !retry && !working && !!model && tag === canonicalTag(activeModel) && status?.online;
    const updateNeeded = !model && preset && status?.online && requiresUpgrade(status.version, preset.minVersion);
    const lowSpace = !model && preset && !installing && status?.freeBytes !== undefined
      && status.freeBytes < preset.bytes;
    const label = working ? (english ? 'In progress' : '进行中')
      : active ? (english ? 'In use' : '使用中')
      : updateNeeded ? (english ? 'Update Ollama' : '更新 Ollama')
      : retry ? (english ? 'Retry' : '重试')
      : model ? (english ? 'Use model' : '使用模型')
      : (english ? 'Install and use' : '安装并使用');
    const Icon = working ? LoaderCircle : updateNeeded ? ExternalLink : retry ? RefreshCw : model ? Check : Download;
    return (
      <article key={name} className="local-model-card" data-model={name} aria-label={name}
        data-active={active} data-working={working}>
        <div>
          <div className="local-models-row">
            <b id={`${panelId}-${name}`}>{name}</b>
            {recommended && <span className="local-model-badge">{english ? 'Recommended' : '推荐'}</span>}
            {preset === smallest && <span className="local-model-badge">{english ? 'Smallest' : '体积最小'}</span>}
            {model && !active && <span className="local-model-installed">{english ? 'Installed' : '已安装'}</span>}
          </div>
          <p className="local-model-info">
            <span>{model ? bytes(model.size) : `~${bytes(preset.bytes)}`}</span>
            {preset && <span>{english ? preset.en : preset.zh}</span>}
          </p>
          {updateNeeded && <p className="local-models-warning">{english
            ? `Requires Ollama ${preset.minVersion} or later` : `需要 Ollama ${preset.minVersion} 或更高版本`}</p>}
          {!updateNeeded && lowSpace && <p className="local-models-warning">{english ? 'Space may be tight' : '剩余空间可能不足'}</p>}
        </div>
        <button type="button" aria-describedby={`${panelId}-${name}`} disabled={busy || !available || active}
          onClick={() => run(updateNeeded ? { type: 'installer' } : { type: 'use', model: name })}
          className={recommended && !active && !working && !updateNeeded ? 'btn-primary' : 'btn-ghost'}>
          <Icon aria-hidden size={14} className={working ? 'motion-safe:animate-spin' : ''} />{label}
        </button>
      </article>
    );
  }

  return (
    <section className="local-models" aria-label={title} ref={panel} data-i18n-skip="true">
      <div className="local-models-row">
        <strong><Cpu size={16} />{title}</strong>
        <span className="local-models-state" data-online={!statusError && status?.online}>
          Ollama {status?.version} · {statusError ? (english ? 'Unavailable' : '状态未知')
            : !status ? (english ? 'Checking…' : '检测中…')
            : status.online ? (english ? 'Online' : '在线')
            : status.installed ? (english ? 'Stopped' : '未启动')
            : (english ? 'Not found' : '未检测到')}
        </span>
        <button type="button" className="btn-icon" title={refreshLabel} aria-label={refreshLabel} disabled={refreshing}
          onClick={() => { setRefreshing(true); setError(undefined); setCancelled(false); refresh(); }}>
          <RefreshCw size={14} className={refreshing ? 'motion-safe:animate-spin' : ''} />
        </button>
      </div>

      {installing ? (
        <div className="local-models-transfer">
          <div className="local-models-row">
            <span role="status">{installing} · {stage}</span>
            {!activating && <button type="button" className="btn-ghost" disabled={cancelling || cancelled} onClick={cancel}>
              {cancelling || cancelled ? (english ? 'Cancelling…' : '取消中…') : (english ? 'Cancel installation' : '取消安装')}
            </button>}
          </div>
          <progress aria-label={total ? transferLabel : stage} max={total || 1} value={total ? completed : undefined} />
          {total > 0 && <p>{transferLabel} · {bytes(completed)} / {bytes(total)} · {Math.floor(completed * 100 / total)}%</p>}
          <p>{english ? 'You can close settings. The model will activate when ready.' : '可关闭设置，安装完成后会自动启用模型。'}</p>
        </div>
      ) : status && !status.online && (
        <div className="local-models-row local-models-service">
          {status.installed ? <>
            <span>{english ? 'Start Ollama to see installed models.' : '启动 Ollama 可查看已安装的模型。'}</span>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => run({ type: 'start' })}>
              <Play size={14} />{pending?.type === 'start' ? (english ? 'Starting…' : '启动中…') : (english ? 'Start Ollama' : '启动 Ollama')}
            </button>
          </> : <>
            <span>{status.autoInstall
              ? (english ? `First use downloads Ollama (~${runtimeGB} GB). Allow 4.3 GB of temporary space on the system drive.`
                : `首次安装会额外下载 Ollama（约 ${runtimeGB} GB），系统盘需临时预留约 4.3 GB。`)
              : (english ? 'Install and open Ollama, then refresh.' : '请安装并打开 Ollama，再刷新状态。')}
            </span>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => run({ type: 'installer' })}>
              <ExternalLink size={14} />{english ? 'Get Ollama' : '前往官网下载'}
            </button>
          </>}
        </div>
      )}

      {!installing && (installState?.phase === 'active'
        ? <p role="status" className="local-model-installed">{installState.model} · {installState.message}</p>
        : cancelled && <p role="status">{english ? 'Installation cancelled.' : '已取消安装。'}</p>)}
      {(failure || statusError) && <p role="alert" className="local-models-error">
        {failure?.model && `${failure.model} · `}{failure?.message || statusError}
      </p>}

      {status && <>
        <div className="local-models-storage">
          <div className="local-models-row">
            <HardDrive size={14} />
            <span>{status.freeBytes === undefined
              ? (english ? 'Free space unknown' : '可用空间未知')
              : (english ? `${bytes(status.freeBytes)} free` : `可用 ${bytes(status.freeBytes)}`)}
              {status.memoryBytes > 0 && ` · ${Math.round(status.memoryBytes / 2 ** 30)} GiB ${english ? 'RAM' : '内存'}`}
            </span>
            {status.canChooseFolder && <button type="button" className="btn-ghost" disabled={busy} onClick={() => run({ type: 'folder' })}>
              <FolderOpen size={14} />{english ? 'Change folder' : '更换目录'}
            </button>}
          </div>
          <p>{english ? 'Model folder' : '模型目录'} · {status.modelsDir}</p>
          {status.canChooseFolder && status.installed && (
            <p>{english ? 'Changing folders leaves existing models in place.' : '更换目录不会迁移已有模型。'}</p>
          )}
          {!status.managed && !status.canChooseFolder && <details>
            <summary>{english ? 'How to change the folder' : '如何更换模型目录'}</summary>
            {windows
              ? (english ? 'Quit Ollama from the system tray. In Windows, open “Edit environment variables for your account” and set OLLAMA_MODELS to a folder such as D:\\Ollama\\models. Save, then restart Ollama and TRACE Lab.'
                : '从系统托盘退出 Ollama。在 Windows 搜索“编辑帐户的环境变量”，将用户变量 OLLAMA_MODELS 设为新目录，如 D:\\Ollama\\models。保存后重新启动 Ollama 和 TRACE Lab。')
              : (english ? 'Set OLLAMA_MODELS in the Ollama service environment to a writable folder. Restart Ollama and TRACE Lab.'
                : '在 Ollama 服务的环境变量中，将 OLLAMA_MODELS 设为可读写的新目录，再重启 Ollama 和 TRACE Lab。')}
          </details>}
        </div>
        <div className="local-model-presets">
          {MODELS.map(item => modelCard(item.name, item))}
        </div>
        {otherModels.length > 0 && <>
          <strong>{english ? 'Other installed models' : '其他已安装模型'}</strong>
          {otherModels.map(item => modelCard(item.name))}
        </>}
      </>}
    </section>
  );
}
