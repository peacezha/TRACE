// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AIChat from './AIChat';
import { LocaleProvider } from '../i18n';
import { hydrateAIProfile, loadAIProfile, saveAIProfile } from '../services/aiProfile';
import { localModelInstall, restoreLocalModelService } from '../services/localModelInstall';
import { OLLAMA_BASE_URL, STEP_PLAN_BASE_URL, STEP_PLAN_MARKER, TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';

const model = 'lfm3:1.7b';
const smallest = 'bonsai-2:2b';
const localModels = {
  start: vi.fn(async () => {}),
  install: vi.fn(async (_model: string) => ({ tools: true })),
  check: vi.fn(async () => ({ tools: true })),
  status: vi.fn(async () => ({ online: true, installed: true, version: '0.40.22', memoryBytes: 32e9,
    modelsDir: 'D:/models', models: [{ name: model, size: 1.1e9 }] })),
};
const setup = (messages: React.ComponentProps<typeof AIChat>['messages'] = []) => render(<LocaleProvider><AIChat workspaceLayout isOpen sessionId="local-workbench"
  onSkillsChange={vi.fn()} onMessagesChange={vi.fn()} messages={messages} executeCommand={vi.fn()} socket={null}/>
</LocaleProvider>);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const sendMessage = () => {
  fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '继续上一个问题' } });
  click('发送');
};
let configured = false;
let stored: string[];
let requests: { url: string; body?: string }[];

async function sentProfile() {
  const streams = () => requests.filter(item => item.url === '/api/ai/stream');
  await waitFor(() => expect(streams()).toHaveLength(1));
  return JSON.parse(streams()[0].body!).profile;
}

beforeEach(async () => {
  vi.clearAllMocks();
  localStorage.clear();
  configured = false;
  stored = [];
  requests = [];
  (window as any).traceDesktop = { localModels, secrets: {
    get: async () => null,
    set: async (_key: string, data: string) => { stored.push(data); },
  } };
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body;
    requests.push({ url, body: typeof body === 'string' ? body : ArrayBuffer.isView(body) ? new TextDecoder().decode(body) : undefined });
    if (url === '/api/ai/stream') {
      return new Response('data: {"type":"done","content":"offline test response"}\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    }
    if (url === '/api/desktop/step-plan') {
      if (init?.method === 'PUT') configured = true;
      if (init?.method === 'DELETE') configured = false;
      return Response.json({ configured });
    }
    return Response.json({ success: true, skills: [] });
  }));
  await hydrateAIProfile();
});
afterEach(() => {
  cleanup();
  localModelInstall.dismiss();
  vi.unstubAllGlobals();
  delete (window as any).traceDesktop;
  delete (window as any).tracePublicWeb;
});

describe('team desktop DeepSeek', () => {
  beforeEach(async () => {
    (window as any).traceDesktop.teamDeepSeek = true;
    window.traceDesktop!.secrets.get = async () => stored.at(-1) || '';
    await hydrateAIProfile();
  });

  it('can send immediately with the team selection and shows no credentials or endpoint', async () => {
    setup();
    expect(screen.queryByText('配置 AI')).toBeNull();
    expect(stored).toEqual([]);
    sendMessage();
    const profile = await sentProfile();
    expect(profile).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', apiKey: TEAM_DEEPSEEK_MARKER });
    expect(profile.baseUrl).toBeUndefined();
    click('团队默认 · deepseek-flash');
    expect(screen.getByLabelText('AI 服务商')).toHaveValue('team-deepseek');
    expect(screen.getByText(/无需填写 API Key/)).toBeInTheDocument();
    expect(screen.queryByLabelText('API Key')).toBeNull();
    expect(screen.queryByLabelText(/API 地址/)).toBeNull();
    expect(document.body.innerHTML).not.toContain(TEAM_DEEPSEEK_MARKER);
    const options = within(screen.getByLabelText('模型')).getAllByRole('option');
    expect(options.map(o => o.textContent)).toEqual(['deepseek-flash', 'deepseek-v4-pro']);
  });

  it('keeps team and personal DeepSeek choices separate on save, cancel and restart', async () => {
    const view = setup();
    const personal = { provider: 'deepseek', apiKey: 'personal-fixture', baseUrl: 'https://example.test/v1', model: 'private-model' };
    const choose = (value: string) => fireEvent.change(screen.getByLabelText('AI 服务商'), { target: { value } });
    click('团队默认 · deepseek-flash');
    choose('deepseek');
    expect(screen.getByLabelText('API Key')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: personal.apiKey } });
    fireEvent.change(screen.getByLabelText(/API 地址/), { target: { value: personal.baseUrl } });
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: personal.model } });
    click('保存设置');
    await waitFor(() => expect(loadAIProfile()).toMatchObject(personal));
    await waitFor(() => expect(screen.queryByLabelText('AI 服务商')).toBeNull());
    click('个人 · private-model');
    choose('team-deepseek');
    expect(document.body.innerHTML).not.toContain(personal.apiKey);
    click('关闭 AI 设置');
    await waitFor(() => expect(screen.queryByLabelText('AI 服务商')).toBeNull());
    expect(loadAIProfile()).toMatchObject(personal);
    click('个人 · private-model');
    choose('team-deepseek');
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'deepseek-v4-pro' } });
    click('保存设置');
    await waitFor(() => expect(loadAIProfile().apiKey).toBe(TEAM_DEEPSEEK_MARKER));
    const latest = requests.filter(r => r.url === '/api/ai-profile').at(-1)!.body!;
    expect(latest).not.toContain(personal.apiKey);
    expect(latest).not.toContain(personal.baseUrl);
    expect(JSON.stringify(localStorage)).not.toContain(personal.apiKey);
    view.unmount();
    await hydrateAIProfile();
    setup();
    click('团队默认 · deepseek-v4-pro');
    expect(document.body.innerHTML).not.toContain(personal.apiKey);
    choose('deepseek');
    expect(screen.getByLabelText('API Key')).toHaveValue(personal.apiKey);
    expect(screen.getByLabelText(/API 地址/)).toHaveValue(personal.baseUrl);
    expect(screen.getByLabelText('模型')).toHaveValue(personal.model);
    click('保存设置');
    await waitFor(() => expect(loadAIProfile()).toMatchObject(personal));
    sendMessage();
    expect(await sentProfile()).toMatchObject(personal);
  });

  it('does not copy the team selection into personal or custom endpoint fields', async () => {
    setup();
    click('团队默认 · deepseek-flash');
    for (const value of ['openai', 'deepseek', 'custom-openai']) {
      fireEvent.change(screen.getByLabelText('AI 服务商'), { target: { value } });
      expect(screen.getByLabelText('API Key')).toHaveValue('');
      expect(document.body.innerHTML).not.toContain(TEAM_DEEPSEEK_MARKER);
    }
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: TEAM_DEEPSEEK_MARKER } });
    fireEvent.change(screen.getByLabelText('API 地址'), { target: { value: 'https://example.test/v1' } });
    fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'my-model' } });
    click('保存设置');
    expect(await screen.findByText('请填写当前服务商的 API Key。')).toBeInTheDocument();
    expect(requests.some(r => r.body?.includes('example.test'))).toBe(false);
    expect(stored).toEqual([]);
  });

  it('identifies the default and the personal alternative in English', async () => {
    localStorage.setItem('trace_lab_language', 'en-US');
    setup();
    click('Team default · deepseek-flash');
    expect(await screen.findByText(/No API key is needed/)).toBeInTheDocument();
    expect(screen.getByRole('option', { name: 'DeepSeek · Personal API key' })).toHaveValue('deepseek');
    expect(screen.getByLabelText('Model')).toHaveValue('deepseek-flash');
  });
});

describe('desktop model settings', () => {
  it('defaults regular Step Plan settings to step-5 and sends just the marker through profile settings', async () => {
    const fake = 'fixture-key-not-real-42';
    const view = setup();
    click('Step Plan');
    const password = await screen.findByLabelText('个人 Step Plan 密钥');
    expect(password).toHaveAttribute('type', 'password');
    expect(screen.queryByLabelText(/API 地址/)).toBeNull();
    fireEvent.change(password, { target: { value: fake } });
    expect(screen.getByLabelText('模型')).toHaveValue('step-5');
    click('保存设置');
    await waitFor(() => expect(loadAIProfile()).toMatchObject({ provider: 'step-plan', model: 'step-5',
      apiKey: STEP_PLAN_MARKER, baseUrl: STEP_PLAN_BASE_URL }));
    expect(requests.filter(r => r.body?.includes(fake))).toEqual([{ url: '/api/desktop/step-plan', body: JSON.stringify({ apiKey: fake }) }]);
    expect(stored.join('')).not.toContain(fake);
    expect(JSON.stringify(localStorage)).not.toContain(fake);
    view.unmount();
    setup();
    click('Step Plan · step-5');
    await screen.findByText('本机已配置');
    expect(screen.queryByLabelText('个人 Step Plan 密钥')).toBeNull();
    expect(document.body.innerHTML).not.toContain(fake);
    click('更换密钥');
    expect(screen.getByLabelText('个人 Step Plan 密钥')).toHaveValue('');
    click('取消更换');
    click('移除密钥');
    click('确认移除');
    await screen.findByLabelText('个人 Step Plan 密钥');
    expect(configured).toBe(false);
    expect(loadAIProfile().apiKey).toBe('');
  });

  it('opens DeepSeek settings on send without querying a stored Step Plan key or sending history', async () => {
    configured = true;
    setup([{ role: 'user', content: 'earlier question' }, { role: 'assistant', content: 'earlier response' }]);
    expect(loadAIProfile()).toMatchObject({ provider: 'deepseek', model: 'deepseek-flash', apiKey: '' });
    sendMessage();
    expect(await screen.findByLabelText('AI 服务商')).toHaveValue('deepseek');
    expect(screen.getByLabelText('模型')).toHaveValue('deepseek-flash');
    expect(screen.getByLabelText('API Key')).toHaveValue('');
    expect(requests.some(r => r.url === '/api/desktop/step-plan' || r.url === '/api/ai-profile' || r.url === '/api/ai/stream')).toBe(false);
    expect(stored).toEqual([]);
  });

  it('uses the saved model for chat even when a Step Plan key is present', async () => {
    configured = true;
    const active = saveAIProfile({ provider: 'deepseek', model: 'deepseek-v4-pro', apiKey: 'fixture-only' });
    setup();
    sendMessage();
    expect(await sentProfile()).toMatchObject({ provider: active.provider, model: active.model, apiKey: active.apiKey });
    expect(requests.some(r => r.url === '/api/desktop/step-plan')).toBe(false);
  });

  it('uses an existing Step Plan key for chat only after the user selects and saves Step Plan', async () => {
    configured = true;
    setup();
    click('Step Plan');
    await screen.findByText('本机已配置');
    expect(screen.getByLabelText('模型')).toHaveValue('step-5');
    click('关闭 AI 设置');
    sendMessage();
    expect(await screen.findByLabelText('AI 服务商')).toHaveValue('deepseek');
    expect(requests.some(r => r.url === '/api/ai/stream' || r.url === '/api/ai-profile')).toBe(false);
    fireEvent.change(screen.getByLabelText('AI 服务商'), { target: { value: 'step-plan' } });
    await screen.findByText('本机已配置');
    click('保存设置');
    await screen.findByRole('button', { name: 'Step Plan · step-5' });
    expect(requests.some(r => r.url === '/api/ai/stream')).toBe(false);
    sendMessage();
    expect(await sentProfile()).toMatchObject({
      provider: 'step-plan', apiKey: STEP_PLAN_MARKER, baseUrl: STEP_PLAN_BASE_URL, model: 'step-5',
    });
  });

  it('clears unsaved keys on provider change and blocks empty saves', async () => {
    setup();
    click('Step Plan');
    await screen.findByLabelText('个人 Step Plan 密钥');
    click('保存设置');
    await screen.findByText('请输入个人 Step Plan 密钥。');
    fireEvent.change(screen.getByLabelText('个人 Step Plan 密钥'), { target: { value: 'temporary' } });
    fireEvent.change(screen.getByLabelText('AI 服务商'), { target: { value: 'deepseek' } });
    expect(screen.getByLabelText('API Key')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('AI 服务商'), { target: { value: 'step-plan' } });
    expect(await screen.findByLabelText('个人 Step Plan 密钥')).toHaveValue('');
    expect(configured).toBe(false);
    expect(loadAIProfile().provider).toBe('deepseek');
  });

  it('uses a checked local model without requesting or persisting any provider key', async () => {
    setup();
    click('安装本地模型');
    await screen.findByText('使用模型');
    expect(screen.queryByLabelText('API Key')).toBeNull();
    click('使用模型');
    await waitFor(() => expect(loadAIProfile()).toMatchObject({ provider: 'ollama', model,
      apiKey: 'ollama', baseUrl: OLLAMA_BASE_URL }));
    expect(localModels.install).toHaveBeenCalledExactlyOnceWith(model);
    expect(localModels.check).not.toHaveBeenCalled();
    expect(requests.some(req => req.url === '/api/ai/stream')).toBe(false);
    expect(screen.getByText('本机 · ' + model)).toBeInTheDocument();
  });

  it('activates an uninstalled preset once, even when the drawer was closed during the download', async () => {
    let finish!: (caps: { tools: boolean }) => void;
    localModels.install.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    setup();
    click('安装本地模型');
    await screen.findByText('使用模型');
    const card = screen.getByRole('article', { name: smallest });
    fireEvent.click(within(card).getByRole('button', { name: '安装并使用' }));
    expect(localModels.install).toHaveBeenCalledExactlyOnceWith(smallest);
    expect(loadAIProfile().provider).toBe('deepseek');
    click('关闭 AI 设置');
    await screen.findByText('查看进度');
    await act(async () => { finish({ tools: false }); });
    await screen.findByText('本机 · ' + smallest);
    expect(loadAIProfile()).toMatchObject({ provider: 'ollama', model: smallest });
    expect(requests.filter(req => req.url === '/api/ai-profile')).toHaveLength(1);
    expect(stored.at(-1)).toContain(smallest);
    expect(requests.some(req => req.url === '/api/ai/stream')).toBe(false);
  });

  it('preserves the saved provider on cancellation or a load failure and supports retry', async () => {
    localModels.install.mockRejectedValueOnce(new Error('已取消模型安装')).mockRejectedValueOnce(new Error('内存不足'));
    setup();
    click('安装本地模型');
    await screen.findByText('使用模型');
    const card = screen.getByRole('article', { name: model });
    click('使用模型');
    await screen.findByText('已取消安装。');
    click('使用模型');
    await screen.findByText(/内存不足/);
    expect(loadAIProfile().provider).toBe('deepseek');
    expect(requests.some(req => req.url === '/api/ai-profile')).toBe(false);
    fireEvent.click(within(card).getByRole('button', { name: '重试' }));
    await screen.findByText('本机 · ' + model);
  });

  it('respects provider changes made while the model was downloading', async () => {
    let finish!: (caps: { tools: boolean }) => void;
    localModels.install.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    setup();
    click('安装本地模型');
    await screen.findByText('使用模型');
    click('使用模型');
    await act(async () => {
      saveAIProfile({ provider: 'openai', model: 'gpt-5', apiKey: 'fixture-only' });
      finish({ tools: true });
    });
    expect(loadAIProfile().provider).toBe('openai');
    expect(requests.some(req => req.url === '/api/ai-profile')).toBe(false);
  });

  it('restores a saved model dropped from the presets on restart without downloading', async () => {
    const previous = 'qwen3.5:9b';
    await restoreLocalModelService();
    expect(localModels.start).not.toHaveBeenCalled();
    saveAIProfile({ provider: 'ollama', model: previous });
    await restoreLocalModelService();
    expect(localModels.start).toHaveBeenCalledOnce();
    expect(localModels.check).toHaveBeenCalledExactlyOnceWith(previous);
    expect(localModels.install).not.toHaveBeenCalled();
  });

  it('keeps desktop-only providers out of public web', () => {
    (window as any).tracePublicWeb = true;
    setup();
    click('配置 AI');
    expect(screen.queryByText(/Step Plan|Ollama|安装本地模型/)).toBeNull();
  });
});
