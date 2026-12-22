import crypto from 'node:crypto';
import type { AIProfile } from './types';

const MAX_CACHED_ENTRIES = 300;

const THINKING_MODEL_RE = /deepseek|reasoner|v4-pro|r1\b|kimi|k2\.5|k3|qwq|qwen3|glm-4\.[5-9]|glm-5|thinking/i;
const THINKING_HOST_RE = /deepseek\.com|moonshot\.cn|moonshot\.ai|kimi\.com|siliconflow|volces\.com|dashscope|bigmodel\.cn|openrouter\.ai/i;
const MISSING_REASONING_ERR_RE = /reasoning_content.*(?:must be passed back|is required|missing|thinking mode)|thinking mode.*reasoning_content/i;
const UNSUPPORTED_TOOL_CHOICE_ERR_RE = /thinking mode does not support.*tool_choice|tool_choice.*not supported.*thinking/i;

/**
 * 判断该 OpenAI 兼容配置是否属于（或大概率启用）thinking/reasoning 模式、
 * 要求所有历史 assistant 消息携带 `reasoning_content` 字段的端点（如 DeepSeek V4 Pro / Reasoner、
 * Kimi K2.5/K3.1、Qwen3、GLM-4.5+ 等）。
 * 官方 api.openai.com 的非兼容模型不受影响。
 */
export function needsReasoningContentPassback(
  profile: Pick<AIProfile, 'provider' | 'model' | 'baseUrl'>,
): boolean {
  if (profile.provider === 'deepseek' || profile.provider === 'moonshot' || profile.provider === 'step-plan') return true;
  if (profile.provider === 'gemini' || profile.provider === 'kimi-oauth') return false;
  if (profile.baseUrl && THINKING_HOST_RE.test(profile.baseUrl)) return true;
  if (profile.model && THINKING_MODEL_RE.test(profile.model)) return true;
  return false;
}

export function isMissingReasoningContentError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return MISSING_REASONING_ERR_RE.test(bodyText || '');
}

export function isUnsupportedToolChoiceError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 422) return false;
  return UNSUPPORTED_TOOL_CHOICE_ERR_RE.test(bodyText || '');
}

function normalizeThinkingToolChoice(body: Record<string, unknown>): { body: Record<string, unknown>; changed: boolean } {
  const tc = body.tool_choice;
  if (tc === undefined || tc === null || tc === 'auto' || tc === 'none') {
    return { body, changed: false };
  }
  const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
  const next = { ...body };
  if (hasTools) {
    next.tool_choice = 'auto';
  } else {
    delete next.tool_choice;
  }
  return { body: next, changed: true };
}

function lruSet(map: Map<string, string>, key: string, value: string): void {
  if (!key) return;
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_CACHED_ENTRIES) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

function contentFingerprint(content: unknown): string {
  if (typeof content === 'string') {
    const trimmed = content.trim();
    if (!trimmed) return '';
    return crypto.createHash('sha1').update(trimmed).digest('hex');
  }
  if (Array.isArray(content)) {
    const text = content
      .map(part => (part && typeof part === 'object' && typeof (part as any).text === 'string' ? (part as any).text : ''))
      .join('')
      .trim();
    if (!text) return '';
    return crypto.createHash('sha1').update(text).digest('hex');
  }
  return '';
}

export interface EnsureReasoningOptions {
  fallbackReasoningByToolCallId?: Map<string, string>;
  fallbackReasoningByContent?: Map<string, string>;
  ensureAllAssistants?: boolean;
  ensureToolCallAssistants?: boolean;
}

/**
 * 为发送给 OpenAI 兼容 API 的 messages 补全缺失的 `reasoning_content`：
 * 1. 已有字符串形式的 `reasoning_content` 一律原样保留；
 * 2. 若 assistant 带有 `tool_calls` 或正文指纹，优先从本会话实时捕获的真实思维链恢复；
 * 3. 仍缺失且端点处于 thinking 模式时，补上 `reasoning_content: ""`（对齐 DeepSeek 官方 pi-ai 行为），
 *    避免服务端报 `The reasoning_content in the thinking mode must be passed back to the API`。
 */
export function ensureReasoningContentInMessages(
  messages: unknown[],
  options: EnsureReasoningOptions = {},
): { messages: unknown[]; changed: boolean } {
  const {
    fallbackReasoningByToolCallId,
    fallbackReasoningByContent,
    ensureAllAssistants = false,
    ensureToolCallAssistants = false,
  } = options;

  let changed = false;
  const next = messages.map(raw => {
    if (!raw || typeof raw !== 'object') return raw;
    const msg = raw as Record<string, unknown>;
    if (msg.role !== 'assistant') return raw;
    if (typeof msg.reasoning_content === 'string') return raw;

    let recovered: string | undefined;
    const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
    if (fallbackReasoningByToolCallId && toolCalls.length > 0) {
      for (const tc of toolCalls) {
        const id = tc && typeof tc === 'object' ? String((tc as any).id || '') : '';
        if (id && fallbackReasoningByToolCallId.has(id)) {
          recovered = fallbackReasoningByToolCallId.get(id);
          break;
        }
      }
    }
    if (recovered === undefined && fallbackReasoningByContent) {
      const fp = contentFingerprint(msg.content);
      if (fp && fallbackReasoningByContent.has(fp)) {
        recovered = fallbackReasoningByContent.get(fp);
      }
    }

    if (recovered !== undefined) {
      changed = true;
      return { ...msg, reasoning_content: recovered };
    }
    if (ensureAllAssistants || (ensureToolCallAssistants && toolCalls.length > 0)) {
      changed = true;
      return { ...msg, reasoning_content: '' };
    }
    return raw;
  });

  return { messages: next, changed };
}

function cloneHeadersWithoutContentLength(headers?: HeadersInit): Headers {
  const out = new Headers(headers);
  out.delete('content-length');
  return out;
}

export interface ReasoningAwareFetchOptions {
  /** 已知处于 thinking 模式的端点：主动为所有缺失 reasoning_content 的 assistant 消息补齐字段。 */
  alwaysEnsureAssistants?: boolean;
  /** 是否旁路捕获响应中的真实 reasoning_content（用于 LangGraph 等会丢弃该字段的 SDK）。默认 true。 */
  trackStreamReasoning?: boolean;
}

/**
 * 包装 fetch，实现三层 thinking 模式 `reasoning_content` 透明兼容：
 * 1. 旁路无延迟捕获 SSE 流 / JSON 响应中的真实 `reasoning_content` 并按 tool_call_id / 内容指纹缓存；
 * 2. 出站请求时优先回填真实 `reasoning_content`，thinking 端点上其余历史 assistant 消息兜底补 `""`；
 * 3. 若未知代理/模型仍返回 HTTP 400 `reasoning_content must be passed back`，自动激活补齐并透明重试一次。
 */
export function createReasoningAwareFetch(
  baseFetch: typeof fetch = globalThis.fetch,
  options: ReasoningAwareFetchOptions = {},
): typeof fetch {
  let ensureAllAssistants = Boolean(options.alwaysEnsureAssistants);
  let observedReasoning = false;
  const trackStreamReasoning = options.trackStreamReasoning !== false;
  const reasoningByToolCallId = new Map<string, string>();
  const reasoningByContent = new Map<string, string>();

  const recordCaptured = (reasoning: string, toolCallIds: Set<string>, content: string) => {
    if (reasoning.length > 0) observedReasoning = true;
    if (!observedReasoning && !ensureAllAssistants) return;
    for (const id of toolCallIds) {
      lruSet(reasoningByToolCallId, id, reasoning);
    }
    const fp = contentFingerprint(content);
    if (fp && reasoning.length > 0) {
      lruSet(reasoningByContent, fp, reasoning);
    }
  };

  const tapResponse = async (res: Response): Promise<Response> => {
    if (!trackStreamReasoning || !res.ok) return res;
    const ct = (res.headers.get('content-type') || '').toLowerCase();

    if (ct.includes('text/event-stream') && res.body) {
      const decoder = new TextDecoder();
      let lineBuf = '';
      let reasoning = '';
      let content = '';
      const toolCallIds = new Set<string>();
      const flushRecord = () => {
        if (reasoning.length > 0 || toolCallIds.size > 0) {
          recordCaptured(reasoning, toolCallIds, content);
        }
      };

      const processLine = (rawLine: string) => {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) return;
        const data = line.slice(5).trim();
        if (!data) return;
        if (data === '[DONE]') {
          flushRecord();
          return;
        }
        try {
          const parsed = JSON.parse(data);
          const choice = parsed?.choices?.[0];
          const delta = choice?.delta;
          if (delta && typeof delta === 'object') {
            const rc = typeof delta.reasoning_content === 'string'
              ? delta.reasoning_content
              : (typeof delta.reasoning === 'string' ? delta.reasoning : '');
            if (rc) {
              reasoning += rc;
              observedReasoning = true;
            }
            if (typeof delta.content === 'string' && delta.content) {
              content += delta.content;
            }
            if (Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                if (tc && typeof tc.id === 'string' && tc.id) {
                  toolCallIds.add(tc.id);
                }
              }
            }
          }
          if (typeof choice?.finish_reason === 'string' && choice.finish_reason.length > 0) {
            flushRecord();
          }
        } catch {
          // 忽略非标准 SSE 行
        }
      };

      const transform = new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          lineBuf += decoder.decode(chunk, { stream: true });
          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? '';
          for (const line of lines) processLine(line);
          controller.enqueue(chunk);
        },
        flush() {
          lineBuf += decoder.decode();
          if (lineBuf) processLine(lineBuf);
          flushRecord();
        },
      });

      const tappedBody = res.body.pipeThrough(transform);
      return new Response(tappedBody, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      });
    }

    if (ct.includes('application/json')) {
      try {
        const data = await res.clone().json() as any;
        const msg = data?.choices?.[0]?.message;
        if (msg && typeof msg === 'object') {
          const rc = typeof msg.reasoning_content === 'string'
            ? msg.reasoning_content
            : (typeof msg.reasoning === 'string' ? msg.reasoning : '');
          const ids = new Set<string>();
          if (Array.isArray(msg.tool_calls)) {
            for (const tc of msg.tool_calls) {
              if (tc && typeof tc.id === 'string' && tc.id) ids.add(tc.id);
            }
          }
          const text = typeof msg.content === 'string' ? msg.content : '';
          if (rc || ids.size > 0) {
            recordCaptured(rc, ids, text);
          }
        }
      } catch {
        // 忽略非标准 JSON 响应
      }
    }

    return res;
  };

  return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    let parsedBody: Record<string, unknown> | null = null;
    let effectiveInit = init;

    if (init && typeof init.body === 'string') {
      try {
        const parsed = JSON.parse(init.body);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.messages)) {
          parsedBody = parsed as Record<string, unknown>;
          const { messages, changed: messagesChanged } = ensureReasoningContentInMessages(parsed.messages, {
            fallbackReasoningByToolCallId: reasoningByToolCallId,
            fallbackReasoningByContent: reasoningByContent,
            ensureAllAssistants: ensureAllAssistants || observedReasoning,
            ensureToolCallAssistants: observedReasoning || reasoningByToolCallId.size > 0,
          });
          let nextBody: Record<string, unknown> = messagesChanged ? { ...parsedBody, messages } : parsedBody;
          let changed = messagesChanged;
          // DeepSeek 等 thinking 模式拒绝 tool_choice: 'required' 或指定函数；预先降级为 'auto' 避免 400 中断
          if (ensureAllAssistants || observedReasoning) {
            const normalizedTc = normalizeThinkingToolChoice(nextBody);
            if (normalizedTc.changed) {
              nextBody = normalizedTc.body;
              changed = true;
            }
          }
          if (changed) {
            effectiveInit = {
              ...init,
              headers: cloneHeadersWithoutContentLength(init.headers),
              body: JSON.stringify(nextBody),
            };
          }
        }
      } catch {
        // 非 JSON 请求体直接透传
      }
    }

    let res = await baseFetch(input, effectiveInit);

    // 兜底自愈：若未知代理或模型意外开启 thinking 模式并报 400（缺少 reasoning_content 或不支持该 tool_choice），
    // 自动补全所有 assistant 消息的 reasoning_content、规范化 tool_choice 并透明重试一次。
    if (!res.ok && parsedBody && Array.isArray(parsedBody.messages) && (res.status === 400 || res.status === 422)) {
      const errText = await res.clone().text().catch(() => '');
      const missingReasoning = isMissingReasoningContentError(res.status, errText);
      const badToolChoice = isUnsupportedToolChoiceError(res.status, errText);
      if (missingReasoning || badToolChoice) {
        ensureAllAssistants = true;
        const { messages } = ensureReasoningContentInMessages(parsedBody.messages, {
          fallbackReasoningByToolCallId: reasoningByToolCallId,
          fallbackReasoningByContent: reasoningByContent,
          ensureAllAssistants: true,
          ensureToolCallAssistants: true,
        });
        let retryBody: Record<string, unknown> = { ...parsedBody, messages };
        if (badToolChoice) {
          retryBody = normalizeThinkingToolChoice(retryBody).body;
        }
        const retryInit: RequestInit = {
          ...init,
          headers: cloneHeadersWithoutContentLength(init?.headers),
          body: JSON.stringify(retryBody),
        };
        res = await baseFetch(input, retryInit);
      }
    }

    return tapResponse(res);
  }) as typeof fetch;
}
