import type { QuestionField, QuestionChoice, UserQuestionAnswer, UserQuestionOption } from '../../shared/aiQuestions';
import { normalizeQuestionAnswer } from '../../shared/questionIntent';

type QuestionReason = 'answered' | 'cancelled' | 'expired' | 'unavailable';
type QuestionReceipt = { success: boolean; reason: QuestionReason; error?: string };

function readChoice(input: unknown, options: string[], multiSelect: boolean): QuestionChoice | null {
  if (typeof input === 'string') {
    const value = input.trim();
    input = options.includes(value) ? { selected: [value] } : { selected: [], custom: value };
  }
  const raw = input as Partial<QuestionChoice> | null;
  if (!raw || !Array.isArray(raw.selected) || raw.selected.some(value => !options.includes(value))
    || (raw.intent !== undefined && raw.intent !== 'clarification')
    || (raw.custom !== undefined && typeof raw.custom !== 'string')) return null;
  const selected = [...new Set(raw.selected)];
  if (!multiSelect && selected.length > 1) return null;
  const choice = normalizeQuestionAnswer({
    selected, ...(raw.custom?.trim() ? { custom: raw.custom.trim() } : {}), ...(raw.intent ? { intent: raw.intent } : {}),
  });
  return choice.selected.length || choice.custom ? choice : null;
}

/** A reply belongs to one pending question, never to a new Agent prompt. */
export class UserQuestions {
  private pending = new Map<string, { options: string[]; multiSelect: boolean; questions?: QuestionField[]; requestId?: string;
    settle: (reason: QuestionReason, answer?: UserQuestionAnswer) => void }>();
  private settled = new Map<string, QuestionReason>();

  request(opts: { id: string; question: string; options: UserQuestionOption[]; questions?: QuestionField[]; multiSelect?: boolean;
    signal: AbortSignal; send: (event: any) => void; requestId?: string; timeoutMs?: number }): Promise<UserQuestionAnswer | null> {
    return new Promise(resolve => {
      const expiresAt = Date.now() + (opts.timeoutMs ?? 14 * 60_000);
      let finished = false;
      const settle = (reason: QuestionReason, answer?: UserQuestionAnswer) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        opts.signal.removeEventListener('abort', onAbort);
        this.pending.delete(opts.id);
        this.settled.set(opts.id, reason);
        if (this.settled.size > 256) this.settled.delete(this.settled.keys().next().value!);
        opts.send({ type: 'ask_resolved', id: opts.id, reason, answered: reason === 'answered',
          ...(answer ? { answer } : {}), requestId: opts.requestId });
        resolve(reason === 'answered' && answer ? answer : null);
      };
      const onAbort = () => settle('cancelled');
      const timer = setTimeout(() => settle('expired'), Math.max(1, expiresAt - Date.now()));
      timer.unref?.();
      this.pending.set(opts.id, { questions: opts.questions, options: opts.options.map(option => option.label), multiSelect: opts.multiSelect === true, requestId: opts.requestId, settle });
      opts.signal.addEventListener('abort', onAbort, { once: true });
      if (opts.signal.aborted) { settle('cancelled'); return; }
      // Register before emitting: immediate replies must not be lost.
      opts.send({ type: 'ask', id: opts.id, question: opts.question, options: opts.options.map(option => option.label),
        ...(opts.questions ? { questions: opts.questions } : {}), optionDetails: opts.options, multiSelect: opts.multiSelect === true, source: 'dsh', expiresAt, requestId: opts.requestId });
    });
  }

  respond(id: string, input: unknown, cancelled = false): QuestionReceipt {
    const pending = this.pending.get(id);
    if (!pending) return { success: false, reason: this.settled.get(id) ?? 'unavailable', error: 'question_no_longer_pending' };
    if (cancelled) { pending.settle('cancelled'); return { success: true, reason: 'cancelled' }; }
    const invalid: QuestionReceipt = { success: false, reason: 'unavailable', error: 'invalid_question_answer' };
    let answer: UserQuestionAnswer | null;
    if (pending.questions?.length) {
      const raw = input as Partial<UserQuestionAnswer> | null;
      if (raw?.intent === 'clarification' && typeof raw.custom === 'string' && raw.custom.trim()) {
        answer = { selected: [], custom: raw.custom.trim(), intent: 'clarification' };
      } else {
        const single = pending.questions.length === 1 && raw?.answers === undefined;
        if (!single && (!Array.isArray(raw?.answers) || raw.answers.length !== pending.questions.length)) return invalid;
        const answers: NonNullable<UserQuestionAnswer['answers']> = [];
        for (const field of pending.questions) {
          const value = single ? input : raw!.answers!.find(item => item?.id === field.id);
          const choice = readChoice(value, field.options.map(option => option.label), field.multiSelect === true);
          if (!choice) return invalid;
          answers.push({ id: field.id, ...choice });
        }
        answer = normalizeQuestionAnswer({ selected: [], answers }, pending.questions);
      }
    } else {
      answer = readChoice(input, pending.options, pending.multiSelect);
      if (!answer) return invalid;
    }
    pending.settle('answered', answer);
    return { success: true, reason: 'answered' };
  }

  cancel(id: string): void { this.pending.get(id)?.settle('cancelled'); }

  /**
   * steer 兼容路径：AI 运行中用户插话时，若该请求正挂在一个反问上，
   * 把插话文本直接当作该反问的回答（自由文本语义与主输入框回答一致）。
   */
  respondForRequest(requestId: string, input: unknown): (QuestionReceipt & { id?: string }) {
    for (const [id, entry] of this.pending) {
      if (entry.requestId === requestId) {
        const receipt = this.respond(id, input);
        return { ...receipt, id };
      }
    }
    return { success: false, reason: 'unavailable', error: 'question_no_longer_pending' };
  }
}
