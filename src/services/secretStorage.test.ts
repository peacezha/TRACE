// @vitest-environment jsdom
// 桌面端加密存储通道：aiProfile/totpStorage 的水合、迁移与 write-through 行为
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';

function createDesktopSecrets(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    get: vi.fn(async (key: string) => map.get(key) ?? ''),
    set: vi.fn(async (key: string, value: string) => { map.set(key, value); }),
    delete: vi.fn(async (key: string) => { map.delete(key); }),
    has: (key: string) => map.has(key),
    value: (key: string) => map.get(key),
  };
}

async function loadModules() {
  vi.resetModules();
  const aiProfile = await import('./aiProfile');
  const totpStorage = await import('./totpStorage');
  return { aiProfile, totpStorage };
}

describe('桌面端加密存储：水合与迁移', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    delete (window as any).traceDesktop;
    delete (window as any).tracePublicWeb;
  });

  it('only enables the team default on an opted-in desktop with no personal settings', async () => {
    const secrets = createDesktopSecrets();
    (window as any).traceDesktop = { secrets, teamDeepSeek: true };
    const { aiProfile } = await loadModules();
    await aiProfile.hydrateAIProfile();
    const team = aiProfile.loadAIProfile();
    expect(team).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', apiKey: TEAM_DEEPSEEK_MARKER });
    expect(team.baseUrl).toBeUndefined();
    expect(aiProfile.isAIProfileConfigured(team)).toBe(true);
    expect(secrets.set).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    aiProfile.saveAIProfile({ ...team, model: 'deepseek-v4-pro' });
    expect(JSON.parse(secrets.value('aiProfile')!)).toEqual({ teamDeepSeekModel: 'deepseek-v4-pro' });
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile()).toMatchObject({ apiKey: TEAM_DEEPSEEK_MARKER, model: 'deepseek-v4-pro' });
    (window as any).traceDesktop.teamDeepSeek = false;
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile().apiKey).toBe('');
    expect(aiProfile.isAIProfileConfigured(team)).toBe(false);
  });

  it.each(['desktop', 'legacy'])('preserves personal credentials from %s storage when using the team default', async source => {
    const personal = { provider: 'openai', model: 'gpt-4o-mini', apiKey: 'personal-fixture', baseUrl: 'https://example.test/v1' };
    const stored = JSON.stringify(personal);
    const secrets = createDesktopSecrets(source === 'desktop' ? { aiProfile: stored } : {});
    if (source === 'legacy') localStorage.setItem('trace_lab_ai_profile', stored);
    (window as any).traceDesktop = { secrets, teamDeepSeek: true };
    const { aiProfile } = await loadModules();
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile()).toMatchObject(personal);
    expect(secrets.set).toHaveBeenCalledTimes(source === 'desktop' ? 0 : 1);
    aiProfile.saveAIProfile(aiProfile.defaultAIProfile());
    const { aiProfile: restarted } = await loadModules();
    await restarted.hydrateAIProfile();
    expect(restarted.loadAIProfile().apiKey).toBe(TEAM_DEEPSEEK_MARKER);
    expect(JSON.stringify(restarted.loadAIProfile())).not.toContain(personal.apiKey);
    expect(restarted.loadAIProfile().baseUrl).toBeUndefined();
    expect(restarted.personalProfileFor('openai')).toMatchObject(personal);
    expect(restarted.personalProfileFor('deepseek')).toBeUndefined();
    expect(localStorage.length).toBe(0);
    (window as any).traceDesktop.teamDeepSeek = false;
    await restarted.hydrateAIProfile();
    expect(restarted.loadAIProfile()).toMatchObject(personal);
  });

  it('rejects copied markers on public web, ordinary desktops, unrelated providers, models and endpoints', async () => {
    const team = { provider: 'deepseek', model: 'deepseek-flash', apiKey: TEAM_DEEPSEEK_MARKER };
    const secrets = createDesktopSecrets({ aiProfile: JSON.stringify(team) });
    const { aiProfile } = await loadModules();
    expect(aiProfile.normalizeAIProfile(team).apiKey).toBe('');
    (window as any).traceDesktop = { secrets };
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile().apiKey).toBe('');
    (window as any).traceDesktop.teamDeepSeek = true;
    for (const change of [{ provider: 'openai' }, { provider: 'custom-openai' }, { provider: 'unknown' },
      { model: 'custom' }, { model: 'gpt-4o-mini' }, { baseUrl: 'https://example.test/v1' }]) {
      expect(aiProfile.normalizeAIProfile({ ...team, ...change }).apiKey).toBe('');
    }
    (window as any).tracePublicWeb = true;
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.saveAIProfile(team, 'session').apiKey).toBe('');
    expect(aiProfile.loadAIProfile('session').apiKey).toBe('');
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it('does not automatically reroute or overwrite unreadable personal settings', async () => {
    const secrets = createDesktopSecrets();
    secrets.get.mockRejectedValueOnce(new Error('unreadable'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    (window as any).traceDesktop = { secrets, teamDeepSeek: true };
    const { aiProfile } = await loadModules();
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile().apiKey).toBe('');
    aiProfile.saveAIProfile(aiProfile.defaultAIProfile());
    expect(aiProfile.loadAIProfile().apiKey).toBe(TEAM_DEEPSEEK_MARKER);
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it.each(['desktop', 'legacy'])('uses DeepSeek for an empty Step selection left in %s storage', async source => {
    const inactive = JSON.stringify({ provider: 'step-plan', model: 'step-5', apiKey: '' });
    if (source === 'legacy') localStorage.setItem('trace_lab_ai_profile', inactive);
    const secrets = createDesktopSecrets(source === 'desktop' ? { aiProfile: inactive } : {});
    (window as any).traceDesktop = { secrets };
    const { aiProfile } = await loadModules();
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile()).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', apiKey: '' });
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it('keeps an explicitly saved Step selection on restart', async () => {
    const selection = { provider: 'step-plan', model: 'step-5', apiKey: 'step-plan-managed' };
    const secrets = createDesktopSecrets({ aiProfile: JSON.stringify(selection) });
    (window as any).traceDesktop = { secrets };
    const { aiProfile } = await loadModules();
    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile()).toMatchObject(selection);
    expect(secrets.set).not.toHaveBeenCalled();
  });

  it('only reads and migrates Lab credentials, preserving unrelated browser keys', async () => {
    const legacy = {
      ai_api_key: 'unscoped-key',
      hpclaw_ai_profile: JSON.stringify({ apiKey: 'hpclaw-key' }),
      trace_ai_profile: JSON.stringify({ apiKey: 'trace-key' }),
      trace_totp_secret: 'TRACESEED',
      hpclaw_saved_password: 'old-password',
    };
    for (const [key, value] of Object.entries(legacy)) localStorage.setItem(key, value);
    const get = vi.spyOn(Storage.prototype, 'getItem');
    const set = vi.spyOn(Storage.prototype, 'setItem');
    const remove = vi.spyOn(Storage.prototype, 'removeItem');
    const secrets = createDesktopSecrets();
    (window as any).traceDesktop = { secrets };
    const { aiProfile, totpStorage } = await loadModules();
    await aiProfile.hydrateAIProfile();
    await totpStorage.hydrateTotpStorage();
    expect(aiProfile.loadAIProfile().apiKey).toBe('');
    expect(totpStorage.getStoredSecret()).toBe('');
    expect(totpStorage.getSavedPassword()).toBe('');
    expect(secrets.set).not.toHaveBeenCalled();
    aiProfile.saveAIProfile({ apiKey: 'lab-key' });
    await Promise.resolve();
    totpStorage.clearSavedCredentials();
    for (const key of Object.keys(legacy)) {
      expect(get).not.toHaveBeenCalledWith(key);
      expect(remove).not.toHaveBeenCalledWith(key);
      expect(set).not.toHaveBeenCalledWith(key, expect.anything());
    }
    expect({ ...localStorage }).toEqual(legacy);
  });

  it('aiProfile：localStorage 历史明文在水合时迁入加密存储并删除明文', async () => {
    localStorage.setItem('trace_lab_ai_profile', JSON.stringify({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-plain' }));
    localStorage.setItem('trace_lab_ai_api_key', 'sk-plain');
    const secrets = createDesktopSecrets();
    (window as any).traceDesktop = { secrets };
    const { aiProfile } = await loadModules();

    await aiProfile.hydrateAIProfile();

    expect(secrets.set).toHaveBeenCalledWith('aiProfile', expect.stringContaining('sk-plain'));
    expect(localStorage.getItem('trace_lab_ai_profile')).toBeNull();
    expect(localStorage.getItem('trace_lab_ai_api_key')).toBeNull();
    expect(aiProfile.loadAIProfile().apiKey).toBe('sk-plain');
  });

  it('aiProfile：加密存储已有值时优先使用，保存走加密存储不写 localStorage', async () => {
    const stored = JSON.stringify({ provider: 'openai', model: 'gpt-4o', apiKey: 'sk-enc' });
    const secrets = createDesktopSecrets({ aiProfile: stored });
    (window as any).traceDesktop = { secrets };
    const { aiProfile } = await loadModules();

    await aiProfile.hydrateAIProfile();
    expect(aiProfile.loadAIProfile().apiKey).toBe('sk-enc');

    aiProfile.saveAIProfile({ provider: 'openai', model: 'gpt-4o-mini', apiKey: 'sk-new' });
    expect(secrets.set).toHaveBeenCalledWith('aiProfile', expect.stringContaining('sk-new'));
    expect(localStorage.getItem('trace_lab_ai_api_key')).toBeNull();
    expect(aiProfile.loadAIProfile().apiKey).toBe('sk-new');
  });

  it('Kimi Code survives an encrypted settings reload without storing an OAuth token in the profile', async () => {
    const secrets = createDesktopSecrets();
    (window as any).traceDesktop = { secrets };
    const { aiProfile } = await loadModules();
    aiProfile.saveAIProfile({ provider: 'kimi-oauth', model: 'kimi-k3.1-pro', apiKey: 'legacy-oauth-token' });
    const { aiProfile: restarted } = await loadModules();
    await restarted.hydrateAIProfile();
    expect(restarted.loadAIProfile()).toMatchObject({ provider: 'kimi-oauth', model: 'k3.1-pro' });
    expect(secrets.value('aiProfile')).not.toContain('legacy-oauth-token');
  });

  it('totpStorage：TOTP 种子与记住密码在水合时迁入加密存储', async () => {
    localStorage.setItem('trace_lab_totp_secret', 'JBSWY3DPEHPK3PXP');
    localStorage.setItem('trace_lab_saved_password', 'pw-123');
    const secrets = createDesktopSecrets();
    (window as any).traceDesktop = { secrets };
    const { totpStorage } = await loadModules();

    await totpStorage.hydrateTotpStorage();

    expect(secrets.value('totpSecret')).toBe('JBSWY3DPEHPK3PXP');
    expect(secrets.value('clusterPassword')).toBe('pw-123');
    expect(localStorage.getItem('trace_lab_totp_secret')).toBeNull();
    expect(localStorage.getItem('trace_lab_saved_password')).toBeNull();
    expect(totpStorage.getStoredSecret()).toBe('JBSWY3DPEHPK3PXP');
    expect(totpStorage.getSavedPassword()).toBe('pw-123');
  });

  it('totpStorage：桌面端写入走加密存储，清除凭据走 delete', async () => {
    const secrets = createDesktopSecrets({ totpSecret: 'AAA', clusterPassword: 'pw' });
    (window as any).traceDesktop = { secrets };
    const { totpStorage } = await loadModules();
    await totpStorage.hydrateTotpStorage();

    totpStorage.storeSecret('BBB');
    expect(secrets.value('totpSecret')).toBe('BBB');
    expect(totpStorage.getStoredSecret()).toBe('BBB');
    expect(localStorage.getItem('trace_lab_totp_secret')).toBeNull();

    totpStorage.clearSavedCredentials();
    expect(totpStorage.getSavedPassword()).toBe('');
    expect(secrets.has('clusterPassword')).toBe(false);
    // TOTP 种子是应用配置，clearSavedCredentials 不清
    expect(totpStorage.getStoredSecret()).toBe('BBB');
  });

  it('桌面加密写入失败：仅保留内存值并提示，不回退 localStorage 明文', async () => {
    localStorage.setItem('trace_lab_ai_api_key', 'sk-old');
    localStorage.setItem('trace_lab_totp_secret', 'OLDSECRET');
    localStorage.setItem('trace_lab_saved_password', 'old-pw');
    const secrets = {
      get: vi.fn(async () => { throw new Error('safeStorage unavailable'); }),
      set: vi.fn(async () => { throw new Error('safeStorage unavailable'); }),
      delete: vi.fn(async () => { throw new Error('safeStorage unavailable'); }),
    };
    (window as any).traceDesktop = { secrets };
    const persistenceError = vi.fn();
    window.addEventListener('trace_lab-persistence-error', persistenceError);
    const { aiProfile, totpStorage } = await loadModules();

    await aiProfile.hydrateAIProfile();
    await totpStorage.hydrateTotpStorage();
    expect(aiProfile.loadAIProfile().apiKey).toBe('');
    expect(totpStorage.getStoredSecret()).toBe('');
    expect(totpStorage.getSavedPassword()).toBe('');

    aiProfile.saveAIProfile({ provider: 'openai', model: 'gpt-4o', apiKey: 'sk-memory' });
    totpStorage.storeSecret('MEMORYSECRET');
    totpStorage.savePassword('memory-pw');
    await vi.waitFor(() => expect(persistenceError).toHaveBeenCalled());
    expect(aiProfile.loadAIProfile().apiKey).toBe('sk-memory');
    expect(totpStorage.getStoredSecret()).toBe('MEMORYSECRET');
    expect(totpStorage.getSavedPassword()).toBe('memory-pw');
    expect(localStorage.getItem('trace_lab_ai_api_key')).toBe('sk-old');
    expect(localStorage.getItem('trace_lab_totp_secret')).toBe('OLDSECRET');
    expect(localStorage.getItem('trace_lab_saved_password')).toBe('old-pw');
    window.removeEventListener('trace_lab-persistence-error', persistenceError);
  });

  it('浏览器开发模式：无桌面通道时维持 localStorage 现状行为', async () => {
    const { aiProfile, totpStorage } = await loadModules();

    await aiProfile.hydrateAIProfile(); // no-op
    await totpStorage.hydrateTotpStorage(); // no-op

    aiProfile.saveAIProfile({ provider: 'deepseek', model: 'deepseek-chat', apiKey: 'sk-dev' });
    expect(localStorage.getItem('trace_lab_ai_api_key')).toBe('sk-dev');

    totpStorage.storeSecret('DEVSECRET');
    totpStorage.savePassword('dev-pw');
    expect(localStorage.getItem('trace_lab_totp_secret')).toBe('DEVSECRET');
    expect(localStorage.getItem('trace_lab_saved_password')).toBe('dev-pw');
  });
});
