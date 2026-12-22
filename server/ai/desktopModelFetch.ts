import { Agent } from 'undici';
import { OLLAMA_BASE_URL, PROVIDER_MODELS, STEP_PLAN_BASE_URL, STEP_PLAN_MARKER, TEAM_DEEPSEEK_MARKER, validOllamaName } from '../../shared/aiProviderConfig';
import { postTeamDeepSeek } from './teamDeepSeek';
import type { AIProfile } from './types';
import { readStepCredential } from './stepCredential';

// Do not hand a personal subscription key to an SDK, a model, a job record or a client.
// Resolve it only when sending a validated POST to the fixed provider endpoint.
const direct = new Agent();
const directRequest = { dispatcher: direct, redirect: 'error' as const };
function requireDesktop() {
  if (!process.env.TRACE_DESKTOP_TOKEN || process.env.TRACE_PUBLIC_WORKER === '1' || process.env.TRACE_WEB_MODE === '1') {
    throw new Error('请在 TRACE 桌面端使用此模型。');
  }
}

async function localCapabilities(model: string, signal?: AbortSignal | null) {
  if (!validOllamaName(model)) throw new Error('请选择本机安装的 Ollama 模型。');
  const timeout = AbortSignal.timeout(12_000);
  const res = await fetch('http://127.0.0.1:11434/api/show', {
    ...directRequest, method: 'POST', headers: { 'Content-Type': 'application/json' },
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout, body: JSON.stringify({ model }),
  }).catch(error => {
    if (signal?.aborted) throw error;
    throw new Error('无法连接本机 Ollama，请在 AI 设置中启动本地服务。');
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error('本机模型不可用，请在 AI 设置中检查安装状态。');
  }
  const info = await res.json();
  if (info?.remote_model || info?.remote_host || info?.details?.remote_model || info?.details?.remote_host ||
      !Array.isArray(info?.capabilities) || !info.capabilities.includes('completion')) {
    throw new Error('需要已安装的本地对话模型，无法使用云端或嵌入模型。');
  }
  return { tools: info.capabilities.includes('tools') };
}

export function desktopModelFetch(profile: AIProfile): typeof fetch {
  const { provider, model } = profile;
  const team = profile.apiKey === TEAM_DEEPSEEK_MARKER;
  if (!team && provider !== 'step-plan' && provider !== 'ollama') return globalThis.fetch;
  const endpoint = team ? 'https://api.deepseek.com/v1/chat/completions'
    : (provider === 'ollama' ? OLLAMA_BASE_URL : STEP_PLAN_BASE_URL) + '/chat/completions';
  return async (input, init) => {
    requireDesktop();
    const url = input instanceof Request ? input.url : String(input);
    if (url !== endpoint || init?.method?.toUpperCase() !== 'POST' || typeof init.body !== 'string') {
      throw new Error('已阻止不匹配的模型服务地址或请求方式。');
    }
    const body = JSON.parse(init.body);
    if (team) {
      // Fast completion (including terminal autocomplete) downgrades Pro to Flash.
      const fast = model === 'deepseek-v4-pro' && body?.model === 'deepseek-flash';
      if (provider !== 'deepseek' || profile.baseUrl || !PROVIDER_MODELS.deepseek.includes(model)
        || (body?.model !== model && !fast) || !Array.isArray(body.messages)) {
        throw new Error('Team DeepSeek only supports the official DeepSeek models and endpoint.');
      }
      return postTeamDeepSeek('chat', init.body, init.signal);
    }
    if (!model || model !== body?.model || !Array.isArray(body.messages)) throw new Error('模型参数不匹配。');
    const headers = new Headers({ 'Content-Type': 'application/json' });
    if (provider === 'ollama') {
      // A tag may have been replaced since setup. Check it before disclosing chat content.
      const caps = await localCapabilities(model, init.signal);
      if (!caps.tools) {
        delete body.tools;
        delete body.tool_choice;
        delete body.parallel_tool_calls;
      }
      return fetch(endpoint, { ...directRequest, method: 'POST', headers, signal: init.signal, body: JSON.stringify(body) });
    }
    if (!PROVIDER_MODELS['step-plan'].includes(model) || profile.apiKey !== STEP_PLAN_MARKER) {
      throw new Error('请选择有效的 Step Plan 模型并先配置个人密钥。');
    }
    const key = readStepCredential();
    if (!key) throw new Error('请在 AI 设置中重新配置本机 Step Plan 密钥。');
    headers.set('Authorization', 'Bearer ' + key);
    let response: Response;
    try {
      response = await fetch(endpoint, { ...directRequest, method: 'POST', headers, signal: init.signal, body: init.body });
    } catch (error) {
      if (init.signal?.aborted) throw error;
      throw new Error('无法连接 Step Plan，请检查网络后重试。');
    }
    if (response.ok) return response;
    // Do not propagate gateway response bodies, which can echo an Authorization header.
    await response.body?.cancel().catch(() => {});
    const message = response.status === 401 || response.status === 403 ? '请检查 Step Plan 密钥和订阅权限。'
      : response.status === 429 ? '请求过于频繁或套餐额度已用完，请检查 Step Plan 用量。'
      : '请检查模型权限、输入长度和服务状态。';
    return Response.json({ error: { message: `Step Plan HTTP ${response.status} · ${message}` } }, { status: response.status });
  };
}
