import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TEAM_DEEPSEEK_MARKER } from '../../shared/aiProviderConfig';
import { normalizeAIProfile, resolveOpenAIEndpoint } from '../ai/providerAdapters';
import {
  DEFAULT_DEEPSEEK_BASE_URL,
  dshDeepSeekEnvironment,
  normalizeDeepSeekBaseUrl,
  redactDshSensitiveText,
  repairInvalidDeepSeekBaseUrlSetting,
} from './dshConfigSafety';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('dshConfigSafety', () => {
  it.each([DEFAULT_DEEPSEEK_BASE_URL, 'https://gateway.example/v1'])('blocks team credentials in DSH launch and resume for %s', endpoint => {
    expect(dshDeepSeekEnvironment(endpoint, TEAM_DEEPSEEK_MARKER)).toBeUndefined();
    expect(dshDeepSeekEnvironment(endpoint, ' ' + TEAM_DEEPSEEK_MARKER + ' ')).toBeUndefined();
    expect(dshDeepSeekEnvironment(endpoint, 'personal-test-key')).toEqual({
      DEEPSEEK_BASE_URL: endpoint, DEEPSEEK_API_KEY: 'personal-test-key',
    });
  });

  it.each([
    undefined, '', '   ', 'https://api.deepseek.com', 'https://API.DEEPSEEK.COM:443/v1/',
    'https://api.deepseek.com/v1/chat/completions', 'https://api.deepseek.com/chat/completions/',
    'https://api.deepseek.com/v1/messages', 'https://api.deepseek.com/anthropic',
    'https://api.deepseek.com/anthropic/v1', 'https://api.deepseek.com/anthropic/v1/messages/',
  ])('selects the official Messages API exactly once for %s', input => {
    const resolved = normalizeDeepSeekBaseUrl(input);
    expect(resolved).toBe('https://api.deepseek.com/anthropic');
    expect(normalizeDeepSeekBaseUrl(resolved)).toBe(resolved);
  });

  it('uses separate DSH and native endpoints from one profile', () => {
    const profile = normalizeAIProfile({ provider: 'deepseek', model: 'deepseek-flash', apiKey: 'test' });
    expect(normalizeDeepSeekBaseUrl(profile.baseUrl)).toBe('https://api.deepseek.com/anthropic');
    expect(resolveOpenAIEndpoint(profile)).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(profile.baseUrl).toBeUndefined();
  });

  it.each([
    'https://api.deepseek.com.example.org/v1', 'https://api.deepseek.com:4443/v1',
    'https://gateway.example/tenant/anthropic/v1', 'https://api.deepseek.com/custom',
    'http://localhost:8901/v1',
  ])('does not redirect custom gateways or nonstandard paths (%s)', endpoint => {
    expect(normalizeDeepSeekBaseUrl(endpoint + '/')).toBe(endpoint);
  });

  it.each(['?api_key=example', '#token', '?', '#'])('rejects endpoint suffix %s', suffix => {
    expect(() => normalizeDeepSeekBaseUrl('https://api.deepseek.com/v1' + suffix)).toThrow('查询参数');
  });

  it('accepts HTTP(S) endpoints and supplies the official default', () => {
    expect(normalizeDeepSeekBaseUrl(undefined)).toBe(DEFAULT_DEEPSEEK_BASE_URL);
    expect(normalizeDeepSeekBaseUrl('https://proxy.example/v1/')).toBe('https://proxy.example/v1');
    expect(normalizeDeepSeekBaseUrl('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');
  });

  it('rejects API keys and credential-bearing URLs as endpoints', () => {
    expect(() => normalizeDeepSeekBaseUrl('sk-1234567890abcdef')).toThrow('http://');
    expect(() => normalizeDeepSeekBaseUrl('https://user:secret@example.com')).toThrow('API Key');
  });

  it('redacts credential-shaped values in DSH errors', () => {
    expect(redactDshSensitiveText('to sk-1234567890abcdef with Bearer abc.def failed'))
      .toBe('to sk-*** with Bearer *** failed');
  });

  it('removes only an invalid saved baseURL and preserves unrelated settings', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-dsh-settings-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'settings.yaml');
    fs.writeFileSync(file, [
      'ui-onboarding:',
      '  welcomeNoticeVersion: test',
      'permission:',
      '  defaultPreset: dangerous',
      'llm-deepseek:',
      '  baseURL: sk-1234567890abcdef',
      '',
    ].join('\n'));

    expect(repairInvalidDeepSeekBaseUrlSetting(file)).toEqual({ changed: true, reason: 'invalid-deepseek-base-url' });
    const repaired = fs.readFileSync(file, 'utf8');
    expect(repaired).toContain('defaultPreset: dangerous');
    expect(repaired).not.toContain('llm-deepseek');
    expect(repaired).not.toContain('sk-1234567890abcdef');
    expect(repairInvalidDeepSeekBaseUrlSetting(file)).toEqual({ changed: false });
  });

  it('keeps a valid custom baseURL untouched', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace_lab-dsh-settings-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'settings.yaml');
    const original = 'llm-deepseek:\n  baseURL: https://proxy.example/v1\n';
    fs.writeFileSync(file, original);
    expect(repairInvalidDeepSeekBaseUrlSetting(file)).toEqual({ changed: false });
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
  });
});
