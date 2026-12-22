import { commitLocalModel, loadAIProfile, normalizeAIProfile, type AIProfile } from './aiProfile';
import { isPublicWeb } from './publicWeb';

type InstallState = {
  model: string;
  phase: 'installing' | 'active' | 'failed';
  message: string;
};
let current: InstallState | null = null;
let expiry: number | undefined;
const listeners = new Set<() => void>();

export const localModelInstall = {
  get: () => current,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  dismiss() { if (current?.phase !== 'installing') update(null); },
};

function update(state: InstallState | null) {
  window.clearTimeout(expiry);
  current = state;
  if (state?.phase === 'active') expiry = window.setTimeout(() => update(null), 9000);
  listeners.forEach(listener => listener());
}

async function syncProfile(profile: AIProfile) {
  const response = await fetch('/api/ai-profile', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ profile }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error('Unable to save profile');
}

// Module lifetime is independent of the task tab and the settings drawer.
export async function installAndUseLocalModel(model: string, english: boolean) {
  const api = window.traceDesktop?.localModels;
  if (!api || isPublicWeb()) throw new Error(english ? 'Desktop only' : '请在桌面端使用本地模型。');
  if (current?.phase === 'installing') throw new Error(english ? 'Installation in progress' : '已有模型正在安装。');
  const prior = loadAIProfile();
  const changed = english ? 'Model installed. Your new provider selection was kept.' : '模型已安装，已保留你后来选择的 AI 服务。';
  update({ model, phase: 'installing', message: english ? 'Installing' : '正在安装' });
  try {
    const { tools } = await api.install(model);
    if (loadAIProfile() !== prior) throw new Error(changed);
    const profile = normalizeAIProfile({ provider: 'ollama', model });
    let saved = false;
    try {
      await syncProfile(profile);
      saved = await commitLocalModel(profile, prior);
    } catch {
      if (prior.apiKey && loadAIProfile() === prior) await syncProfile(prior).catch(() => {});
      throw new Error(english ? 'Model installed. Could not save settings. Retry activation.' : '模型已安装，配置保存失败，请重试启用。');
    }
    if (!saved) {
      const latest = loadAIProfile();
      if (latest.apiKey) await syncProfile(latest).catch(() => {});
      throw new Error(changed);
    }
    update({ model, phase: 'active', message: tools
      ? (english ? 'Ready for chat and tools' : '已启用，可对话和调用工具')
      : (english ? 'Ready for chat only' : '已启用，仅支持对话') });
  } catch (error) {
    const message = (error instanceof Error ? error.message : String(error))
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    if (/已取消|cancelled|canceled/i.test(message)) update(null);
    else update({ model, phase: 'failed', message });
    throw new Error(message);
  }
}

// Never initiate a download at startup. The user can retry from the model panel.
export async function restoreLocalModelService() {
  const api = window.traceDesktop?.localModels;
  if (!api || isPublicWeb()) return;
  const profile = loadAIProfile();
  if (profile.provider !== 'ollama' || !profile.model || current) return;
  try {
    await api.start();
    await api.check(profile.model);
  } catch (error) {
    if (loadAIProfile() !== profile || current) return;
    const message = (error instanceof Error ? error.message : String(error))
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
    update({ model: profile.model, phase: 'failed', message });
  }
}
