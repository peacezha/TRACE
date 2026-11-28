import { useCallback, useEffect, useRef, useState } from 'react';
import type { QuestionField, UserQuestionAnswer, UserQuestionOption } from '@/shared/aiQuestions';
import { ensureUserChoiceOptions } from '@/shared/askOptions';
import { normalizeQuestionAnswer } from '@/shared/questionIntent';
import { formatQuestionAnswer, formatUserQuestionMessage, questionOptionDetails } from '@/shared/userQuestionMessage';

export interface PendingUserQuestion {
  key: string; id?: string; question: string; options: UserQuestionOption[]; multiSelect: boolean; expiresAt?: number;
  fields?: QuestionField[];
  transcript?: string;
  draft?: UserQuestionAnswer;
}

export function useUserQuestions(opts: { english: boolean; onAnswered: (text: string) => void;
  onLegacyAnswer: (text: string) => Promise<void> }) {
  const settings = useRef(opts); settings.current = opts;
  const queue = useRef(new Map<string, PendingUserQuestion>());
  const resolved = useRef(new Set<string>());
  const sending = useRef(new Set<string>());
  const loggedAnswers = useRef(new Set<string>());
  const generation = useRef(0);
  const [items, setItems] = useState<PendingUserQuestion[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const refresh = () => { setItems([...queue.current.values()]); setBusy(sending.current.has(queue.current.keys().next().value || '')); };
  const recordAnswer = (key: string, text: string) => {
    if (!text || loggedAnswers.current.has(key)) return;
    loggedAnswers.current.add(key);
    if (loggedAnswers.current.size > 512) loggedAnswers.current.delete(loggedAnswers.current.values().next().value!);
    settings.current.onAnswered(text);
  };
  const remove = (key: string) => {
    queue.current.delete(key); resolved.current.add(key); sending.current.delete(key);
    if (resolved.current.size > 512) resolved.current.delete(resolved.current.values().next().value!);
    refresh();
  };
  const reply = useCallback(async (answer: UserQuestionAnswer | null): Promise<void> => {
    const pending = queue.current.values().next().value;
    if (!pending || sending.current.has(pending.key)) return;
    if (answer) answer = normalizeQuestionAnswer(answer, pending.fields);
    const epoch = generation.current;
    const text = answer ? formatQuestionAnswer(answer, pending.fields) : '';
    if (answer && !text) return;
    // Replies entered in the main composer after deferral must also survive
    // delivery failures; that input is separate from the modal's local draft.
    if (answer) queue.current.set(pending.key, { ...pending, draft: answer });
    sending.current.add(pending.key); setError(''); refresh();
    try {
      if (!pending.id) {
        remove(pending.key);
        if (answer) await settings.current.onLegacyAnswer(text);
        return;
      }
      const response = await fetch('/api/ai/question', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: pending.id, ...(answer ? { answer } : { cancelled: true }) }), signal: AbortSignal.timeout(10_000) });
      const receipt = await response.json();
      if (epoch !== generation.current) return;
      if (!response.ok || receipt.success !== true) {
        if (['answered', 'expired', 'cancelled'].includes(receipt.reason)) {
          remove(pending.key);
          setNotice('settled');
          return;
        }
        throw new Error('question_not_acknowledged');
      }
      remove(pending.key);
      if (answer) recordAnswer(pending.key, text);
      setNotice(answer ? answer.intent === 'clarification' ? 'clarification' : 'answered' : 'cancelled');
    } catch {
      if (epoch === generation.current && queue.current.has(pending.key)) setError('delivery_unverified');
    } finally { if (epoch === generation.current) { sending.current.delete(pending.key); refresh(); } }
  }, []);
  const handleEvent = useCallback((event: any) => {
    const id = typeof event.id === 'string' && event.id ? event.id : undefined;
    if (event.type === 'ask_resolved' && id) {
      const wasPending = queue.current.has(id);
      // A server acknowledgement can arrive on SSE before the HTTP receipt or
      // turn/end. Persist the exact accepted answer once, even if that turn ends fast.
      if (wasPending && event.reason === 'answered' && Array.isArray(event.answer?.selected)) {
        recordAnswer(id, formatQuestionAnswer(event.answer, queue.current.get(id)?.fields));
      }
      remove(id);
      if (wasPending && ['expired', 'cancelled'].includes(event.reason)) {
        setError(''); setNotice('ended');
      }
      return;
    }
    const key = id || 'legacy-question';
    if (event.type !== 'ask' || (id && (resolved.current.has(key) || queue.current.has(key)))) return;
    if (typeof event.expiresAt === 'number' && event.expiresAt <= Date.now()) { remove(key); return; }
    const question = String(event.question || (settings.current.english ? 'Please confirm the next step.' : '请确认下一步。'));
    const fields: QuestionField[] | undefined = Array.isArray(event.questions) && event.questions.length ? event.questions : undefined;
    const labels: string[] = id || fields ? questionOptionDetails(event.options).map(item => item.label)
      : ensureUserChoiceOptions(question, event.options, settings.current.english ? 'en-US' : 'zh-CN');
    const options = questionOptionDetails(labels, [...questionOptionDetails(event.optionDetails), ...questionOptionDetails(event.options)]);
    queue.current.set(key, { key, id, question, fields, options,
      transcript: formatUserQuestionMessage(question, event.options, settings.current.english, event.optionDetails, fields),
      multiSelect: event.multiSelect === true, expiresAt: event.expiresAt });
    setError(''); setNotice(''); refresh();
  }, []);
  const clear = useCallback(() => {
    generation.current++; queue.current.clear(); sending.current.clear();
    setItems([]); setBusy(false); setError(''); setNotice('');
  }, []);
  useEffect(() => () => { generation.current++; }, []);
  const notices: Record<string, string> = opts.english ? {
    settled: 'This question is no longer pending. No new task was submitted.',
    answered: 'Answer delivered. The agent will continue the existing task.',
    clarification: 'Explanation requested. No option was selected and no execution was authorized.',
    cancelled: 'Question cancelled; no cluster job was terminated.',
    ended: 'The question expired or was cancelled; this was not a user rejection. No cluster job was terminated.',
  } : {
    settled: '该问题已回答、过期或取消；没有重新提交任务。',
    answered: '回答已送达，Agent 将继续原任务。',
    clarification: '已要求 Agent 解释方案；未替你选择，也未授权执行。',
    cancelled: '已取消本次问答，未终止任何集群作业。',
    ended: '问答已过期或取消，不代表你拒绝了操作；未终止任何集群作业。',
  };
  return { pending: items[0], count: items.length, busy,
    error: error ? opts.english ? 'Answer delivery is unverified. Your answer is retained; retry this question. No new task was submitted.'
      : '回答送达状态尚未核验，已保留你的答案。请重试本次问答；没有重新提交任务。' : '',
    notice: notices[notice] || '', handleEvent, reply, clear };
}
