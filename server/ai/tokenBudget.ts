import type { TokenAllocation, TokenBudget } from './types';

export const MODEL_WINDOWS: Record<string, number> = {
  // DeepSeek
  'deepseek-v4-pro': 131072,
  'deepseek-flash': 1000000,
  'deepseek-chat': 65536,
  'deepseek-reasoner': 65536,
  'deepseek-v3': 131072,
  'deepseek-r1': 131072,
  // OpenAI
  'gpt-5.5': 256000,
  'gpt-5.4': 256000,
  'gpt-5-mini': 256000,
  'gpt-4o': 128000,
  'gpt-4o-mini': 131072,
  'o3': 200000,
  'o3-mini': 200000,
  'o4-mini': 200000,
  // Google Gemini
  'gemini-3.1-pro-preview': 1048576,
  'gemini-3.1-flash-preview': 1048576,
  'gemini-2.5-pro': 1048576,
  'gemini-2.5-flash': 1048576,
  // xAI Grok
  'grok-4': 256000,
  'grok-4-fast': 256000,
  'grok-3': 131072,
  'grok-2-latest': 131072,
  // Moonshot / Kimi
  'moonshot-v1-32k': 32768,
  'moonshot-v1-128k': 131072,
  'kimi-k3.1-pro': 262144,
  'kimi-k3.1-pro-highspeed': 262144,
  'kimi-k3': 262144,
  'kimi-for-coding': 262144,
  'kimi-for-coding-highspeed': 262144,
  'k3.1-pro': 262144,
  'k3.1-pro-highspeed': 262144,
  'k3': 262144,
  'k3-256k': 262144,
};

const DEFAULT_WINDOW = 65536;

export function resolveModelWindow(model: string): number {
  if (MODEL_WINDOWS[model]) return MODEL_WINDOWS[model];
  const lower = (model || '').toLowerCase();
  if (/gemini-2\.5|gemini-3/.test(lower)) return 1048576;
  if (/kimi|k3-256k|gpt-5|grok-4/.test(lower)) return 256000;
  if (/claude-|o1|o3|o4|qwen3|qwen-2\.5|gpt-4\.1|gpt-4o|deepseek-v3|deepseek-r1/.test(lower)) return 131072;
  if (/-128k\b/.test(lower)) return 131072;
  if (/-256k\b/.test(lower)) return 262144;
  if (/-32k\b/.test(lower)) return 32768;
  return DEFAULT_WINDOW;
}

function isCJKCode(code: number): boolean {
  return (code >= 0x4E00 && code <= 0x9FFF) ||
    (code >= 0x3400 && code <= 0x4DBF) ||
    (code >= 0x3040 && code <= 0x309F) ||
    (code >= 0x30A0 && code <= 0x30FF) ||
    (code >= 0xAC00 && code <= 0xD7AF);
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  let otherCount = 0;
  const len = text.length;
  for (let i = 0; i < len; i += 1) {
    const code = text.charCodeAt(i);
    if (isCJKCode(code)) {
      cjkCount += 1;
    } else {
      otherCount += 1;
      // Skip low surrogate of a surrogate pair so astral code points count as 1 unit like `for..of`.
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) i += 1;
      }
    }
  }
  return Math.ceil(cjkCount / 1.5) + Math.ceil(otherCount / 4);
}

/** Truncate using the same units as estimateTokens, including the marker, without splitting Unicode characters. */
export function clipByTokens(text: string, maxTokens: number, marker = '\n...[truncated]'): string {
  if (!text || maxTokens <= 0) return '';
  if (estimateTokens(text) <= maxTokens) return text;
  const suffix = estimateTokens(marker) < maxTokens ? marker : '';
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < suffix.length; i += 1) {
    const code = suffix.charCodeAt(i);
    if (isCJKCode(code)) {
      cjk += 1;
    } else {
      other += 1;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < suffix.length) {
        const next = suffix.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) i += 1;
      }
    }
  }
  let end = 0;
  const len = text.length;
  for (let i = 0; i < len; ) {
    const code = text.charCodeAt(i);
    let step = 1;
    if (isCJKCode(code)) {
      cjk += 1;
    } else {
      other += 1;
      if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len) {
        const next = text.charCodeAt(i + 1);
        if (next >= 0xDC00 && next <= 0xDFFF) step = 2;
      }
    }
    if (Math.ceil(cjk / 1.5) + Math.ceil(other / 4) > maxTokens) break;
    i += step;
    end = i;
  }
  return text.slice(0, end) + suffix;
}

export class TokenBudgetManager {
  private budget: TokenBudget;

  constructor(model: string) {
    const total = resolveModelWindow(model);
    this.budget = {
      total,
      used: 0,
      allocations: new Map(),
    };
    // Reserve 15% for AI response
    this.budget.used = Math.ceil(total * 0.15);
    // Reserve ~3% for system overhead
    this.budget.used += 800;
  }

  total(): number {
    return this.budget.total;
  }

  used(): number {
    return this.budget.used;
  }

  available(): number {
    return Math.max(0, this.budget.total - this.budget.used);
  }

  request(component: string, desired: number): number {
    const alloc = this.budget.allocations.get(component);
    const max = alloc?.max ?? this.budget.total;
    const available = this.available();
    const granted = Math.min(desired, max, available);
    if (granted <= 0) return 0;

    this.budget.allocations.set(component, {
      min: alloc?.min ?? 0,
      max,
      used: granted,
      priority: alloc?.priority ?? 5,
    });
    this.budget.used += granted;
    return granted;
  }

  /**
   * Reconcile a component's reserved ceiling down to its actual token usage so
   * unused tokens are refunded back to the shared pool (especially conversation history).
   */
  commit(component: string, actualTokens: number): void {
    const alloc = this.budget.allocations.get(component);
    if (!alloc) return;
    const clamped = Math.max(0, Math.min(alloc.used, Math.ceil(actualTokens)));
    const refunded = alloc.used - clamped;
    if (refunded > 0) {
      alloc.used = clamped;
      this.budget.used = Math.max(0, this.budget.used - refunded);
    }
  }

  setPriority(component: string, priority: number): void {
    const alloc = this.budget.allocations.get(component);
    if (alloc) {
      alloc.priority = priority;
    } else {
      this.budget.allocations.set(component, { min: 0, max: this.budget.total, used: 0, priority });
    }
  }

  setLimits(component: string, min: number, max: number): void {
    const existing = this.budget.allocations.get(component);
    this.budget.allocations.set(component, {
      min,
      max,
      used: existing?.used ?? 0,
      priority: existing?.priority ?? 5,
    });
  }

  getAllocation(component: string): TokenAllocation | undefined {
    return this.budget.allocations.get(component);
  }

  rebalance(requiredTokens: number): void {
    if (this.available() >= requiredTokens) return;
    const shortage = requiredTokens - this.available();
    const sorted = [...this.budget.allocations.entries()]
      .sort((a, b) => a[1].priority - b[1].priority);

    let reclaimed = 0;
    for (const [name, alloc] of sorted) {
      if (reclaimed >= shortage) break;
      const excess = Math.max(0, alloc.used - alloc.min);
      const take = Math.min(excess, shortage - reclaimed);
      if (take > 0) {
        alloc.used -= take;
        this.budget.used -= take;
        reclaimed += take;
      }
    }
  }
}
