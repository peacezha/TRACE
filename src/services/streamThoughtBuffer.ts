export interface ThoughtStep {
  step: number;
  content: string;
}

export interface StreamTurnBuffer {
  appendContent: (chunk: string) => void;
  appendReasoning: (chunk: string, step?: number) => void;
  markToolBoundary: () => void;
  markStepBoundary: () => void;
  getContent: () => string;
  getThoughtSteps: (options?: { trim?: boolean }) => ThoughtStep[];
  getReasoningText: () => string;
  resetContent: () => void;
  resetReasoning: () => void;
  resetAll: () => void;
}

/**
 * 统一管理单轮 AI 流式输出的正文与分步思考缓冲：
 * 1. 跨工具调用步骤输出正文时自动补 `\n\n` 段落分隔，防止 `## 标题`/列表粘在上一句末尾导致 Markdown 失效；
 * 2. 按服务端 `step` 编号或工具/步骤边界拆分思考步骤，不再把整轮多步思维链揉成一整坨 `Step 1`。
 */
export function createStreamTurnBuffer(): StreamTurnBuffer {
  let content = '';
  let contentBoundaryPending = false;
  let reasoningBoundaryPending = false;
  let activeReasoningStep = 0;
  const reasoningOrder: number[] = [];
  const reasoningByStep = new Map<number, string>();

  const appendContent = (chunk: string): void => {
    if (!chunk) return;
    if (contentBoundaryPending && content.length > 0 && !chunk.startsWith('\n')) {
      if (!content.endsWith('\n\n')) {
        content += content.endsWith('\n') ? '\n' : '\n\n';
      }
    }
    contentBoundaryPending = false;
    content += chunk;
  };

  const appendReasoning = (chunk: string, step?: number): void => {
    if (!chunk) return;
    const explicitStep = typeof step === 'number' && Number.isFinite(step) && step > 0
      ? Math.floor(step)
      : undefined;
    let targetStep: number;
    if (explicitStep !== undefined) {
      targetStep = explicitStep;
      activeReasoningStep = explicitStep;
      reasoningBoundaryPending = false;
    } else if (activeReasoningStep === 0 || reasoningBoundaryPending) {
      activeReasoningStep += 1;
      targetStep = activeReasoningStep;
      reasoningBoundaryPending = false;
    } else {
      targetStep = activeReasoningStep;
    }
    if (!reasoningByStep.has(targetStep)) {
      reasoningOrder.push(targetStep);
      reasoningByStep.set(targetStep, chunk);
    } else {
      reasoningByStep.set(targetStep, (reasoningByStep.get(targetStep) || '') + chunk);
    }
  };

  const markToolBoundary = (): void => {
    if (content.length > 0) contentBoundaryPending = true;
    reasoningBoundaryPending = true;
  };

  const markStepBoundary = (): void => {
    reasoningBoundaryPending = true;
  };

  const getThoughtSteps = (options: { trim?: boolean } = {}): ThoughtStep[] => {
    const shouldTrim = options.trim !== false;
    const steps: ThoughtStep[] = [];
    for (const rawStep of reasoningOrder) {
      const raw = reasoningByStep.get(rawStep) || '';
      const text = shouldTrim ? raw.trim() : raw;
      if (text.trim().length > 0) {
        steps.push({ step: steps.length + 1, content: text });
      }
    }
    return steps;
  };

  const getReasoningText = (): string =>
    getThoughtSteps({ trim: true }).map(item => item.content).join('\n\n');

  const resetContent = (): void => {
    content = '';
    contentBoundaryPending = false;
  };

  const resetReasoning = (): void => {
    reasoningOrder.length = 0;
    reasoningByStep.clear();
    activeReasoningStep = 0;
    reasoningBoundaryPending = false;
  };

  const resetAll = (): void => {
    resetContent();
    resetReasoning();
  };

  return {
    appendContent,
    appendReasoning,
    markToolBoundary,
    markStepBoundary,
    getContent: () => content,
    getThoughtSteps,
    getReasoningText,
    resetContent,
    resetReasoning,
    resetAll,
  };
}
