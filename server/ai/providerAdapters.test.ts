import { describe, expect, it } from 'vitest';
import { normalizeAIProfile, resolveOpenAIEndpoint } from './providerAdapters';

describe('provider adapter profile resolution', () => {
  it('normalizes legacy kimi provider to moonshot and keeps custom model names', () => {
    const profile = normalizeAIProfile({
      provider: 'kimi',
      model: 'moonshot-v1-auto',
      apiKey: 'key',
    });

    expect(profile.provider).toBe('moonshot');
    expect(profile.model).toBe('moonshot-v1-auto');
    expect(profile.apiKey).toBe('key');
  });

  it('uses custom OpenAI baseUrl without forcing a preset model', () => {
    const profile = normalizeAIProfile({
      provider: 'custom-openai',
      baseUrl: 'https://llm.example.com/v1',
      model: 'my/custom-model',
      apiKey: 'key',
    });

    expect(resolveOpenAIEndpoint(profile)).toBe('https://llm.example.com/v1/chat/completions');
    expect(profile.model).toBe('my/custom-model');
  });
});

it('preserves Kimi Code and uses its fixed endpoint even with a legacy key and address', () => {
  const profile = normalizeAIProfile({
    provider: 'kimi-oauth', model: 'kimi-k3.1-pro', apiKey: 'old-key', baseUrl: 'https://wrong.example.com/v1',
  });
  expect(profile).toMatchObject({ provider: 'kimi-oauth', model: 'k3.1-pro', apiKey: 'oauth-managed' });
  expect(profile.baseUrl).toBeUndefined();
  expect(resolveOpenAIEndpoint(profile)).toBe('https://api.kimi.com/coding/v1/chat/completions');
});

it('accepts a full completion URL and removes its suffix from the stored API address', () => {
  const profile = normalizeAIProfile({
    provider: 'custom-openai', baseUrl: 'https://example.com/compat/v1/chat/completions/', model: 'custom', apiKey: 'key',
  });
  expect(profile.baseUrl).toBe('https://example.com/compat/v1');
  expect(resolveOpenAIEndpoint(profile)).toBe('https://example.com/compat/v1/chat/completions');
});
