import { desktopSecrets } from './desktopSecrets';
import { getStoredLocale } from '../i18n';
import { isPublicWeb, getPublicCluster } from './publicWeb';
import { type AIProvider, normalizeProvider, normalizeBaseUrl, normalizeProviderModel, normalizeProviderKey, PROVIDER_MODELS, TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';

export { type AIProvider, PROVIDER_MODELS } from '../../shared/aiProviderConfig';

export interface AIProfile {
  provider: AIProvider;
  baseUrl?: string;
  model: string;
  apiKey: string;
  name?: string;
  temperature?: number;
}

export type AIProfileInput = Omit<Partial<AIProfile>, 'provider'> & { provider?: string };

export const PROVIDER_LABELS: Record<AIProvider, string> = {
  deepseek: 'DeepSeek',
  ollama: '本地模型 · Ollama',
  'step-plan': 'StepFun · Step Plan（个人）',
  openai: 'OpenAI',
  gemini: 'Gemini',
  grok: 'Grok',
  moonshot: 'Moonshot/Kimi（开放平台 API Key）',
  'kimi-oauth': 'Kimi Code（账号 OAuth 登录）',
  'custom-openai': 'Custom OpenAI-compatible',
};

const STORAGE_KEY = 'trace_lab_ai_profile';
// 桌面端加密存储中本模块使用的 key（secret-store.cjs 白名单内）
const DESKTOP_SECRET_KEY = 'aiProfile';
const LEGACY_KEYS = ['trace_lab_ai_provider', 'trace_lab_ai_model', 'trace_lab_ai_api_key', 'trace_lab_ai_base_url'];

// 模块级内存缓存：AI 补全按键路径（aiTerminal.requestAutocomplete）每键都会调
// loadAIProfile，未命中时还要连读 4 个 legacy key；缓存后仅首次读存储。
// 一致性：仅本模块写这些 key，saveAIProfile 时同步缓存；另监听已有的
// trace-ai-profile-change 事件兜底，不引入跨窗口 storage 事件复杂度。
let profileCache: AIProfile | null = null;
// The active team profile is built separately. Only the private desktop record
// can contain both the previous personal configuration and the team selection.
let personalProfile: AIProfile | undefined;
let desktopProfileRead = false;
const publicProfiles = new Map<string, AIProfile>();

if (typeof window !== 'undefined') {
  window.addEventListener('trace_lab-ai-profile-change', (event) => {
    profileCache = (event as CustomEvent<AIProfile>).detail ?? null;
  });
}

export function hasTeamDeepSeek(): boolean {
  return typeof window !== 'undefined' && window.traceDesktop?.teamDeepSeek === true && !isPublicWeb();
}

function validTeamSelection(input: AIProfileInput): boolean {
  return hasTeamDeepSeek() && input.provider === 'deepseek' && !input.baseUrl?.trim()
    && (!input.model?.trim() || PROVIDER_MODELS.deepseek.includes(input.model.trim()));
}

export function normalizeAIProfile(input: AIProfileInput = {}): AIProfile {
  const provider = normalizeProvider(input.provider);
  const key = normalizeProviderKey(provider, input.apiKey);
  return {
    provider,
    baseUrl: normalizeBaseUrl(provider, input.baseUrl),
    model: normalizeProviderModel(provider, input.model),
    apiKey: key === TEAM_DEEPSEEK_MARKER && !validTeamSelection(input) ? '' : key,
    name: input.name?.trim() || undefined,
    temperature: typeof input.temperature === 'number' ? input.temperature : 0.1,
  };
}

export function defaultAIProfile(model?: string): AIProfile {
  return normalizeAIProfile({ provider: 'deepseek', model, apiKey: hasTeamDeepSeek() ? TEAM_DEEPSEEK_MARKER : '' });
}

export function personalProfileFor(provider: AIProvider): AIProfile | undefined {
  return hasTeamDeepSeek() && personalProfile?.provider === provider ? personalProfile : undefined;
}

export function removeStepPlanProfile(sessionId?: string): void {
  const active = loadAIProfile(sessionId);
  if (active.provider !== 'step-plan' && personalProfile?.provider !== 'step-plan') return;
  personalProfile = undefined;
  saveAIProfile(active.provider === 'step-plan' ? defaultAIProfile() : active, sessionId);
}

// 从 localStorage 读取（浏览器开发模式的回退路径，也是桌面端历史明文的迁移来源）
function loadFromLocalStorage(): AIProfile {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) return normalizeAIProfile(JSON.parse(stored));
  } catch {
    // Fall through to legacy keys.
  }
  return normalizeAIProfile({
    provider: localStorage.getItem('trace_lab_ai_provider') || undefined,
    model: localStorage.getItem('trace_lab_ai_model') || undefined,
    apiKey: localStorage.getItem('trace_lab_ai_api_key') || undefined,
    baseUrl: localStorage.getItem('trace_lab_ai_base_url') || undefined,
  });
}

function writeToLocalStorage(profile: AIProfile): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  localStorage.setItem('trace_lab_ai_provider', profile.provider);
  localStorage.setItem('trace_lab_ai_model', profile.model);
  localStorage.setItem('trace_lab_ai_api_key', profile.apiKey);
  if (profile.baseUrl) localStorage.setItem('trace_lab_ai_base_url', profile.baseUrl);
  else localStorage.removeItem('trace_lab_ai_base_url');
}

// 密钥已入桌面端加密存储后，清掉 localStorage 里的历史明文
function clearPlaintextStorage(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
    for (const key of LEGACY_KEYS) localStorage.removeItem(key);
  } catch { /* localStorage unavailable */ }
}

/**
 * 启动时水合（main.tsx 首帧渲染前调用）：桌面端从 safeStorage 加密存储读取
 * AI 配置填充缓存；localStorage 里的历史明文自动搬迁到加密存储并删除明文。
 * 浏览器开发模式（无桌面通道）为 no-op，loadAIProfile 继续走 localStorage。
 */
export async function hydrateAIProfile(): Promise<void> {
  personalProfile = undefined;
  desktopProfileRead = false;
  if (isPublicWeb()) { clearPlaintextStorage(); profileCache = normalizeAIProfile(); return; }
  const desktop = desktopSecrets();
  if (!desktop) return;
  try {
    const stored = await desktop.get(DESKTOP_SECRET_KEY);
    const record = stored ? JSON.parse(stored) : null;
    const selected = record ? normalizeAIProfile(record) : loadFromLocalStorage();
    // Older versions left an empty Step selection after its key was removed.
    const profile = selected.provider === 'step-plan' && !isAIProfileConfigured(selected) ? normalizeAIProfile() : selected;
    if (!stored && profile.apiKey) await desktop.set(DESKTOP_SECRET_KEY, JSON.stringify(profile));
    if (stored || profile.apiKey) clearPlaintextStorage();
    desktopProfileRead = true;
    profileCache = profile;
    if (hasTeamDeepSeek()) {
      if (profile.apiKey && profile.apiKey !== TEAM_DEEPSEEK_MARKER) personalProfile = profile;
      if (PROVIDER_MODELS.deepseek.includes(record?.teamDeepSeekModel)) {
        profileCache = defaultAIProfile(record.teamDeepSeekModel);
      } else if (profile.provider === 'deepseek' && !profile.apiKey && !profile.baseUrl) {
        profileCache = defaultAIProfile();
      }
    }
  } catch (err) {
    // An unreadable profile may select a private endpoint. Do not reroute
    // these requests to a team account or fall back to plaintext storage.
    profileCache = normalizeAIProfile();
    console.warn('[aiProfile] 加密存储水合失败，仅使用内存配置:', err);
    window.dispatchEvent(new CustomEvent('trace_lab-persistence-error', {
      detail: '桌面加密存储不可用，AI 密钥仅保留在当前内存中，不会写入明文存储。',
    }));
  }
}

export function loadAIProfile(sessionId = getPublicCluster()): AIProfile {
  if (isPublicWeb()) return sessionId ? publicProfiles.get(sessionId) || normalizeAIProfile() : normalizeAIProfile();
  if (profileCache) return profileCache;
  // legacy key 派生的结果同样缓存——未命中时连读 4 次正是要消除的开销
  profileCache = desktopSecrets() ? normalizeAIProfile() : loadFromLocalStorage();
  return profileCache;
}

// A long download may outlive the settings drawer or a switch to a different
// provider. Do not reactivate it over a newer profile. Wait for the desktop
// write before reporting installation success, including on immediate restart.
export async function commitLocalModel(profile: AIProfile, previous: AIProfile): Promise<boolean> {
  const desktop = desktopSecrets();
  if (!desktop || isPublicWeb() || profile.provider !== 'ollama' || !profile.model) {
    throw new Error('本地模型配置不可用。');
  }
  if (loadAIProfile() !== previous) return false;
  const next = normalizeAIProfile(profile);
  await desktop.set(DESKTOP_SECRET_KEY, JSON.stringify(next));
  if (loadAIProfile() !== previous) return false;
  clearPlaintextStorage();
  profileCache = next;
  if (hasTeamDeepSeek()) personalProfile = next;
  window.dispatchEvent(new CustomEvent('trace_lab-ai-profile-change', { detail: next }));
  return true;
}

export function saveAIProfile(profile: AIProfileInput, sessionId = getPublicCluster()): AIProfile {
  const normalized = normalizeAIProfile(profile);
  if (isPublicWeb()) {
    if (sessionId) publicProfiles.set(sessionId, normalized);
    window.dispatchEvent(new CustomEvent('trace_lab-ai-profile-change', { detail: normalized }));
    return normalized;
  }
  profileCache = normalized; // 本模块写入即同步缓存
  const desktop = desktopSecrets();
  const usingTeam = normalized.apiKey === TEAM_DEEPSEEK_MARKER;
  if (desktop && usingTeam && !desktopProfileRead) {
    window.dispatchEvent(new CustomEvent('trace_lab-persistence-error', {
      detail: getStoredLocale() === 'en-US'
        ? 'Personal AI settings could not be read. The team default will be used only for this session to preserve your saved settings.'
        : '尚未读取个人 AI 配置。为保留原设置，团队默认仅在本次会话中生效。',
    }));
  } else if (desktop) {
    // 桌面端：密文写 safeStorage 存储（同步 API 下 IPC 为异步 fire-and-forget），
    // 成功后清掉历史明文；失败时保留内存值并提示，绝不写入 localStorage 明文。
    if (hasTeamDeepSeek() && !usingTeam) personalProfile = normalized;
    const record = usingTeam ? { ...personalProfile, teamDeepSeekModel: normalized.model } : normalized;
    desktop.set(DESKTOP_SECRET_KEY, JSON.stringify(record))
      .then(() => clearPlaintextStorage())
      .catch(err => {
        console.warn('[aiProfile] 加密存储写入失败，仅保留内存配置:', err);
        window.dispatchEvent(new CustomEvent('trace_lab-persistence-error', {
          detail: 'AI 密钥保存到桌面加密存储失败，当前仅在内存中生效，重启后需重新配置。',
        }));
      });
  } else if (!hasTeamDeepSeek()) {
    writeToLocalStorage(normalized);
  }
  window.dispatchEvent(new CustomEvent('trace_lab-ai-profile-change', { detail: normalized }));
  return normalized;
}

export function isAIProfileConfigured(profile: AIProfile): boolean {
  return !!profile.apiKey && !!profile.model && (profile.apiKey !== TEAM_DEEPSEEK_MARKER || validTeamSelection(profile));
}
