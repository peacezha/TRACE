import { desktopModelFetch } from './desktopModelFetch';
import type { AIMessage, AIProfile, GatewayRequest, LegacyAIProvider, StreamEvent } from './types';

import { normalizeProvider, normalizeProviderModel, normalizeBaseUrl, normalizeProviderKey, PROVIDER_MODELS, PROVIDER_BASE_URLS, KIMI_CODE_BASE_URL } from '../../shared/aiProviderConfig';
import { requireKimiAccessToken } from './kimiOAuth';
import { createReasoningAwareFetch, ensureReasoningContentInMessages, needsReasoningContentPassback } from './thinkingCompat';

export function normalizeAIProfile(input: Omit<Partial<AIProfile>, 'provider'> & { provider?: LegacyAIProvider | string } = {}): AIProfile {
  const provider = normalizeProvider(input.provider);
  return {
    provider,
    baseUrl: normalizeBaseUrl(provider, input.baseUrl),
    model: normalizeProviderModel(provider, input.model),
    apiKey: normalizeProviderKey(provider, input.apiKey),
    name: input.name?.trim() || undefined,
    temperature: typeof input.temperature === 'number' ? input.temperature : 0.1,
  };
}

export function resolveOpenAIEndpoint(profile: AIProfile): string {
  if (profile.provider === 'gemini') {
    throw new Error('Gemini does not use an OpenAI-compatible endpoint');
  }
  const base = profile.provider === 'kimi-oauth'
    ? KIMI_CODE_BASE_URL
    : normalizeBaseUrl(profile.provider, profile.baseUrl) || PROVIDER_BASE_URLS[profile.provider];
  if (!base) throw new Error('请在 AI 设置中填写兼容接口的 API 地址');
  return base + '/chat/completions';
}

async function resolveOpenAIKey(profile: AIProfile): Promise<string> {
  return profile.provider === 'kimi-oauth' ? requireKimiAccessToken() : profile.apiKey;
}

function normalizeOpenAIMessages(messages: AIMessage[]): AIMessage[] {
  return messages.map((msg, index) => {
    if (msg.role === 'system' && index > 0) {
      return { role: 'user', content: `[System Instruction]\n${msg.content}` };
    }
    return msg;
  });
}

function splitGeminiMessages(messages: AIMessage[]) {
  let systemInstruction = '';
  const contents: any[] = [];

  for (const msg of messages) {
    if (msg.role === 'system') {
      systemInstruction += `${msg.content}\n`;
    } else {
      contents.push({
        role: msg.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: msg.content || ' ' }],
      });
    }
  }

  return { systemInstruction: systemInstruction.trim() || undefined, contents };
}

function buildOpenAIBody(request: GatewayRequest, stream: boolean) {
  const normalizedMsgs = normalizeOpenAIMessages(request.messages);
  const messages = needsReasoningContentPassback(request.profile)
    ? ensureReasoningContentInMessages(normalizedMsgs, { ensureAllAssistants: true }).messages
    : normalizedMsgs;
  const body: any = {
    model: request.profile.model,
    messages,
    temperature: request.profile.temperature ?? 0.1,
    stream,
  };

  if (request.maxTokens) body.max_tokens = request.maxTokens;
  if (request.isFastMode && request.profile.provider === 'deepseek' && (body.model === 'deepseek-reasoner' || body.model === 'deepseek-v4-pro')) {
    body.model = 'deepseek-flash';
  }
  if (request.profile.provider === 'kimi-oauth' || /reasoner|v4-pro|deepseek-flash|r1\b|thinking/i.test(body.model || '')) delete body.temperature;
  if (!stream) delete body.stream;
  return body;
}

export async function completeAI(request: GatewayRequest): Promise<any> {
  if (!request.profile.apiKey) throw new Error('Missing API Key');

  if (request.profile.provider === 'gemini') {
    const { GoogleGenAI, ThinkingLevel } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey: request.profile.apiKey });
    const { systemInstruction, contents } = splitGeminiMessages(request.messages);
    const config: any = {
      systemInstruction,
      temperature: request.profile.temperature ?? 0.1,
    };
    if (request.isFastMode) config.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };

    const response = await ai.models.generateContent({
      model: request.profile.model || PROVIDER_MODELS.gemini[0],
      contents,
      config,
    });

    return { choices: [{ message: { content: response.text || '' } }] };
  }

  const safeFetch = createReasoningAwareFetch(desktopModelFetch(request.profile), {
    alwaysEnsureAssistants: needsReasoningContentPassback(request.profile),
    trackStreamReasoning: false,
  });
  const response = await safeFetch(resolveOpenAIEndpoint(request.profile), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await resolveOpenAIKey(request.profile)}`,
    },
    body: JSON.stringify(buildOpenAIBody(request, false)),
    signal: request.signal,
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error?.message || `${request.profile.provider} API Error: ${response.status}`);
  }

  return response.json();
}

export async function streamAICompletion(
  request: GatewayRequest,
  onEvent: (event: StreamEvent) => void,
): Promise<void> {
  if (!request.profile.apiKey) throw new Error('Missing API Key');

  if (request.profile.provider === 'gemini') {
    const data = await completeAI(request);
    onEvent({ type: 'content', content: data.choices?.[0]?.message?.content || '' });
    onEvent({ type: 'done' });
    return;
  }

  const safeFetch = createReasoningAwareFetch(desktopModelFetch(request.profile), {
    alwaysEnsureAssistants: needsReasoningContentPassback(request.profile),
    trackStreamReasoning: false,
  });
  const response = await safeFetch(resolveOpenAIEndpoint(request.profile), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${await resolveOpenAIKey(request.profile)}`,
    },
    body: JSON.stringify(buildOpenAIBody(request, true)),
    signal: request.signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => '');
    throw new Error(errText || `${request.profile.provider} API Error: ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data: ')) continue;
        const data = trimmed.slice(6);
        if (data === '[DONE]') {
          onEvent({ type: 'done' });
          continue;
        }

        try {
          const parsed = JSON.parse(data);
          const delta = parsed.choices?.[0]?.delta;
          if (delta?.reasoning_content) onEvent({ type: 'reasoning', content: delta.reasoning_content });
          if (delta?.content) onEvent({ type: 'content', content: delta.content });
        } catch {
          // Ignore malformed provider chunks.
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function extractAIText(data: any): string {
  const msg = data?.choices?.[0]?.message;
  if (!msg) return '';
  if (msg.reasoning_content) {
    return `<thought>\n${msg.reasoning_content}\n</thought>\n${msg.content || ''}`;
  }
  return msg.content || '';
}
