export const KIMI_CODE_BASE_URL = 'https://api.kimi.com/coding/v1';
// A saved profile selects the channel. Its credentials are managed by the server.
export const KIMI_OAUTH_MARKER = 'oauth-managed';
export const OLLAMA_BASE_URL = 'http://127.0.0.1:11434/v1';
export const STEP_PLAN_BASE_URL = 'https://api.stepfun.ai/step_plan/v1';
export const STEP_PLAN_MARKER = 'step-plan-managed';
// Selects the internal desktop transport. Never an API credential.
export const TEAM_DEEPSEEK_MARKER = 'deepseek-team-managed';
export const STEP_PLAN_DEFAULT_MODEL = 'step-5';

export function validOllamaName(name: string): boolean {
  return name.length <= 200 && /^(?:[\w][\w.-]*\/){0,2}[\w][\w.-]*(?::[\w][\w.-]*)?$/.test(name)
    && !/(?:^|[.:/_-])(?:cloud|remote)(?:[.:/_-]|$)/i.test(name);
}

export const PROVIDER_MODELS = {
  deepseek: ['deepseek-flash', 'deepseek-v4-pro'],
  ollama: [],
  'step-plan': [STEP_PLAN_DEFAULT_MODEL, 'step-5-preview', 'step-3.7-flash', 'step-3.5-flash', 'step-3.5-flash-2603'],
  openai: ['gpt-5.5', 'gpt-5.4', 'gpt-5-mini', 'gpt-4o-mini'],
  gemini: ['gemini-3.1-pro-preview', 'gemini-3.1-flash-preview', 'gemini-2.5-pro', 'gemini-2.5-flash'],
  grok: ['grok-4', 'grok-4-fast', 'grok-3', 'grok-2-latest'],
  moonshot: ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3'],
  'kimi-oauth': ['kimi-for-coding', 'k3.1-pro', 'k3.1-pro-highspeed', 'k3', 'k3-256k', 'kimi-for-coding-highspeed'],
  'custom-openai': [],
};

export type AIProvider = keyof typeof PROVIDER_MODELS;

export const PROVIDER_BASE_URLS: Partial<Record<AIProvider, string>> = {
  deepseek: 'https://api.deepseek.com/v1',
  ollama: OLLAMA_BASE_URL,
  'step-plan': STEP_PLAN_BASE_URL,
  openai: 'https://api.openai.com/v1',
  grok: 'https://api.x.ai/v1',
  moonshot: 'https://api.moonshot.cn/v1',
  'kimi-oauth': KIMI_CODE_BASE_URL,
};

export function normalizeProvider(value: unknown): AIProvider {
  const provider = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (provider === 'kimi') return 'moonshot';
  return Object.prototype.hasOwnProperty.call(PROVIDER_MODELS, provider) ? provider as AIProvider : 'deepseek';
}

export function normalizeBaseUrl(provider: AIProvider, value?: string): string | undefined {
  if (provider === 'ollama') return OLLAMA_BASE_URL;
  if (provider === 'step-plan') return STEP_PLAN_BASE_URL;
  if (provider === 'gemini' || provider === 'kimi-oauth') return undefined;
  return value?.trim().replace(/\/+$/, '').replace(/\/chat\/completions$/i, '') || undefined;
}

export function normalizeProviderModel(provider: AIProvider, value?: string): string {
  const model = value?.trim();
  if (provider === 'ollama') return model && validOllamaName(model) ? model : '';
  if (provider === 'step-plan') {
    return model ? (PROVIDER_MODELS[provider].includes(model) ? model : '') : PROVIDER_MODELS[provider][0];
  }
  if (provider === 'kimi-oauth') {
    if (model === 'kimi-k3.1-pro') return 'k3.1-pro';
    if (model === 'kimi-k2.7-code' || model === 'kimi-k2.6') return 'kimi-for-coding';
  }
  const known = PROVIDER_MODELS[provider];
  if (!model) return known[0] || '';
  if (provider !== 'custom-openai' && !known.includes(model)
      && Object.values(PROVIDER_MODELS).some(models => models.includes(model))) {
    return provider === 'deepseek' ? 'deepseek-v4-pro' : known[0];
  }
  return model;
}

export function normalizeProviderKey(provider: AIProvider, value?: string): string {
  if (provider === 'ollama') return 'ollama';
  if (provider === 'kimi-oauth') return KIMI_OAUTH_MARKER;
  const key = value?.trim();
  if (key === TEAM_DEEPSEEK_MARKER) return provider === 'deepseek' ? key : '';
  if (provider === 'step-plan') return key === STEP_PLAN_MARKER ? STEP_PLAN_MARKER : '';
  return key && key !== KIMI_OAUTH_MARKER && key !== STEP_PLAN_MARKER ? key : '';
}
