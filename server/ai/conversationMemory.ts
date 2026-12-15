import type { AIMessage, KeyFact, StructuredMemory } from './types';

export interface ConversationWithMemory {
  messages?: AIMessage[];
  summary?: string;
  memory?: string;
  skillHints?: string[];
  structuredMemory?: StructuredMemory;
  [key: string]: any;
}

const PATH_OR_JOB = /(?:[A-Za-z]:\\[^\s"'<>|]{3,}|\/(?:[^\s"'<>|/]+\/)+[^\s"'<>|]*|\b(?:Job\s*<|job(?:\s*id)?\s*[:#=]?|作业(?:号|ID)?\s*[:#=]?)\s*\d+)/i;
const DECISION = /(?:决定|选择|采用|改用|确认|保持|不要|必须|优先|prefer|choose|decid(?:ed|ing)|let's use|we will use|must\b)/i;
const NEGATED_ERROR = /(?:无报错|没有报错|无错误|没有错误|零错误|no errors?|0 errors?|without errors?)/i;
const ERROR = /(?:报错|失败|异常|超时|内存不足|权限|不存在|error|failed|exception|timeout|out of memory|permission denied|not found)/i;
const RESULT = /(?:完成|成功|通过|产出|结果|提交|已写入|已生成|done|success|passed|created|submitted)/i;
const METHOD = /(?:参数|命令|流程|方法|模型|队列|线程|内存|版本|工具|软件|parameter|command|pipeline|model|queue|thread|memory|version|tool)/i;

const MAX_SCAN_CHARS = 12_000;

function scanSlice(text: string): string {
  return text.length > MAX_SCAN_CHARS ? text.slice(0, MAX_SCAN_CHARS) : text;
}

function hasActualError(text: string): boolean {
  const sample = scanSlice(text);
  return ERROR.test(sample) && !NEGATED_ERROR.test(sample);
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function clip(value: string, maxChars: number): string {
  const sample = value.length > maxChars * 4 ? value.slice(0, maxChars * 4) : value;
  const compact = clean(sample);
  return compact.length > maxChars ? `${compact.slice(0, Math.max(0, maxChars - 3))}...` : compact;
}

function meaningfulMessages(messages: AIMessage[]): AIMessage[] {
  return messages.filter(msg => msg.role !== 'system' && Boolean((msg.content || '').trim()));
}

function uniqueByText<T>(items: T[], text: (item: T) => string, limit: number): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    const key = clean(text(item)).toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    result.push(item);
    if (result.length >= limit) break;
  }
  return result;
}

function uniqueLatestByText<T>(items: T[], text: (item: T) => string, limit: number): T[] {
  return uniqueByText([...items].reverse(), text, limit).reverse();
}

function taskFromUseful(useful: AIMessage[]): string {
  const firstUser = useful.find(msg => msg.role === 'user');
  if (!firstUser) return '';
  // A conversation is an isolation boundary. Preserve its original goal and let
  // the recent-turn section carry later refinements instead of silently replacing it.
  return clip(firstUser.content, 320);
}

function salientFromUseful(useful: AIMessage[]): AIMessage[] {
  const highSignal = useful.filter(msg => {
    const sample = scanSlice(msg.content);
    return PATH_OR_JOB.test(sample) || DECISION.test(sample) || hasActualError(sample) || RESULT.test(sample);
  });
  const initialGoal = useful.find(msg => msg.role === 'user');
  return uniqueByText(
    [...(initialGoal ? [initialGoal] : []), ...highSignal.slice(-8), ...useful.slice(-10)],
    item => `${item.role}:${scanSlice(item.content)}`,
    14,
  );
}

function summarizeFromUseful(useful: AIMessage[], maxChars = 1_200): string {
  const task = taskFromUseful(useful);
  const recent = useful.slice(-8);
  const lines: string[] = [];
  if (task) lines.push(`目标: ${task}`);
  for (const msg of recent) {
    lines.push(`${msg.role === 'user' ? '用户' : '助手'}: ${clip(msg.content, 240)}`);
  }
  const summary = uniqueByText(lines, line => line, 10).join('\n');
  return summary.length > maxChars ? `${summary.slice(0, Math.max(0, maxChars - 3))}...` : summary;
}

export function summarizeConversation(messages: AIMessage[] = [], maxChars = 1_200): string {
  return summarizeFromUseful(meaningfulMessages(messages), maxChars);
}

function inferFactCategory(text: string): KeyFact['category'] {
  const sample = scanSlice(text);
  if (RESULT.test(sample)) return 'result';
  if (DECISION.test(sample)) return 'preference';
  if (METHOD.test(sample)) return 'method';
  if (PATH_OR_JOB.test(sample)) return 'environment';
  return 'data';
}

function buildStructuredFromUseful(messages: AIMessage[], useful: AIMessage[]): StructuredMemory {
  const toolSignals = messages
    .filter(msg => {
      if (msg.role !== 'system') return false;
      const sample = scanSlice(msg.content || '');
      return /^\[(?:AI 执行命令|命令输出|📋|🔧|已保存技能)/.test(sample.trim())
        && (PATH_OR_JOB.test(sample) || hasActualError(sample));
    })
    .slice(-6)
    .map(msg => ({
      category: inferFactCategory(msg.content || ''),
      fact: `工具记录: ${clip(msg.content || '', 240)}`,
      timestamp: Date.now(),
    } satisfies KeyFact));

  const facts = uniqueByText(
    [
      ...salientFromUseful(useful)
        .filter(msg => {
          const sample = scanSlice(msg.content);
          return PATH_OR_JOB.test(sample) || DECISION.test(sample) || hasActualError(sample) || RESULT.test(sample);
        })
        .map(msg => ({
          category: inferFactCategory(msg.content),
          fact: `${msg.role === 'user' ? '用户' : '助手'}: ${clip(msg.content, 260)}`,
          timestamp: Date.now(),
        } satisfies KeyFact)),
      ...toolSignals,
    ],
    fact => fact.fact,
    16,
  );

  const decisions = uniqueByText(
    useful
      .filter(msg => DECISION.test(scanSlice(msg.content)))
      .slice(-8)
      .map(msg => ({
        what: clip(msg.content, 220),
        why: msg.role === 'user' ? '用户明确指定' : '对话中已确认',
      })),
    decision => decision.what,
    6,
  );

  const errors = uniqueByText(
    useful
      .map((msg, index) => ({ msg, index }))
      .filter(({ msg }) => hasActualError(msg.content))
      .slice(-5)
      .map(({ msg, index }) => {
        const next = useful.slice(index + 1).find(item => item.role === 'assistant');
        const nextSample = next ? scanSlice(next.content) : '';
        return {
          error: clip(msg.content, 180),
          resolution: next && (RESULT.test(nextSample) || /(?:修复|解决|改为|原因|fix|resolv)/i.test(nextSample))
            ? clip(next.content, 220)
            : '尚无已验证的解决记录',
        };
      }),
    item => item.error,
    4,
  );

  let userCount = 0;
  let assistantCount = 0;
  let lastAssistant: AIMessage | undefined;
  for (const msg of useful) {
    if (msg.role === 'user') userCount += 1;
    else if (msg.role === 'assistant') {
      assistantCount += 1;
      lastAssistant = msg;
    }
  }
  return {
    task: taskFromUseful(useful),
    progress: {
      phase: Math.max(1, userCount),
      description: lastAssistant ? clip(lastAssistant.content, 240) : '等待开始',
      completed: assistantCount,
    },
    keyFacts: facts,
    decisions,
    skillsUsed: extractSkillHints(messages),
    errors,
    generatedAt: Date.now(),
  };
}

export function buildStructuredConversationMemory(messages: AIMessage[] = []): StructuredMemory {
  return buildStructuredFromUseful(messages, meaningfulMessages(messages));
}

function mergeStructuredMemory(existing: StructuredMemory | undefined, incoming: StructuredMemory): StructuredMemory {
  if (!existing) return incoming;
  return {
    task: incoming.task || existing.task,
    progress: incoming.progress.description ? incoming.progress : existing.progress,
    keyFacts: uniqueLatestByText([...existing.keyFacts, ...incoming.keyFacts], fact => fact.fact, 20),
    decisions: uniqueLatestByText([...existing.decisions, ...incoming.decisions], decision => decision.what, 10),
    skillsUsed: [...new Set([...existing.skillsUsed, ...incoming.skillsUsed])].slice(0, 20),
    errors: uniqueLatestByText([...existing.errors, ...incoming.errors], error => error.error, 6),
    generatedAt: Date.now(),
  };
}

function formatPersistentMemory(useful: AIMessage[], memory: StructuredMemory, maxChars = 2_400): string {
  const lines: string[] = [];
  if (memory.task) lines.push(`当前目标: ${memory.task}`);
  if (memory.keyFacts.length > 0) {
    lines.push('已确认事实:');
    for (const fact of memory.keyFacts.slice(-10)) lines.push(`- [${fact.category}] ${fact.fact}`);
  }
  if (memory.decisions.length > 0) {
    lines.push('已确认决策:');
    for (const decision of memory.decisions.slice(-5)) lines.push(`- ${decision.what}（${decision.why}）`);
  }
  lines.push('最近进展:', summarizeFromUseful(useful, 1_000));
  const result = lines.filter(Boolean).join('\n');
  return result.length > maxChars ? `${result.slice(0, Math.max(0, maxChars - 3))}...` : result;
}

export function extractSkillHints(messages: AIMessage[] = []): string[] {
  const hints = new Set<string>();
  for (const msg of messages) {
    const text = scanSlice(msg.content || '');
    if (!text) continue;
    if (text.includes('<search_skill>')) {
      for (const match of text.matchAll(/<search_skill>([\s\S]*?)<\/search_skill>/g)) {
        const value = clean(match[1]).slice(0, 80);
        if (value) hints.add(value);
      }
    }
    for (const match of text.matchAll(/\b(?:fastqc|multiqc|bsub|sbatch|samtools|bcftools|blast|rnaseq|RNA-seq|lsf|slurm|nextflow|snakemake)\b/gi)) {
      hints.add(match[0].toLowerCase());
    }
    if (hints.size >= 20) break;
  }
  return [...hints].slice(0, 20);
}

export function mergeConversationMemory<T extends ConversationWithMemory>(conversation: T): T & Required<Pick<ConversationWithMemory, 'summary' | 'memory' | 'skillHints' | 'structuredMemory'>> {
  const messages = conversation.messages || [];
  const useful = meaningfulMessages(messages);
  const structuredMemory = mergeStructuredMemory(
    conversation.structuredMemory,
    buildStructuredFromUseful(messages, useful),
  );
  return {
    ...conversation,
    summary: summarizeFromUseful(useful),
    memory: formatPersistentMemory(useful, structuredMemory),
    skillHints: structuredMemory.skillsUsed,
    structuredMemory,
  };
}
