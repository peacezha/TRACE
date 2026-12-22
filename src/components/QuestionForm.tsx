import { useEffect, useId, useRef, useState } from 'react';
import { Check, ListChecks } from 'lucide-react';
import type { QuestionField, UserQuestionAnswer } from '@/shared/aiQuestions';
import { isManualInputChoice, isPathPickerChoice } from '@/shared/askOptions';
import { formatQuestionFields } from '@/shared/userQuestionMessage';

type Draft = { selected: string[]; other: boolean; text: string; note: string };
const emptyDraft: Draft = { selected: [], other: false, text: '', note: '' };

interface Props {
  fields: QuestionField[];
  prompt: string;
  english: boolean;
  busy: boolean;
  error: string;
  open: boolean;
  draft?: UserQuestionAnswer;
  onReply: (answer: UserQuestionAnswer | null) => Promise<void>;
  onDefer: () => void;
  onPickPath?: () => Promise<string | null>;
}

export default function QuestionForm({ fields, prompt, english, open, busy, error, draft, onReply, onDefer, onPickPath }: Props) {
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [picking, setPicking] = useState(false);
  const [pickError, setPickError] = useState('');
  const form = useRef<HTMLFormElement>(null);
  const prefix = useId();
  const disabled = busy || picking;
  const formatted = formatQuestionFields(fields);
  const context = prompt.endsWith(formatted)
    ? prompt.slice(0, prompt.length - formatted.length).trim() : '';
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      form.current?.focus({ preventScroll: true });
      form.current?.scrollIntoView?.({ block: 'start' });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);
  useEffect(() => {
    if (!draft?.answers) return;
    setDrafts(previous => {
      const next = { ...previous };
      for (const answer of draft.answers!) {
        next[answer.id] = { ...(previous[answer.id] ?? emptyDraft), selected: answer.selected,
          other: answer.selected.length === 0, ...(answer.selected.length ? { note: answer.custom ?? '' } : { text: answer.custom ?? '' }) };
      }
      return next;
    });
  }, [draft]);
  const update = (id: string, patch: Partial<Draft>) => setDrafts(previous => ({
    ...previous, [id]: { ...(previous[id] ?? emptyDraft), ...patch },
  }));
  const pick = async (id: string) => {
    if (!onPickPath) return;
    setPicking(true);
    setPickError('');
    try {
      const path = await onPickPath();
      if (path) update(id, { other: true, selected: [], text: path });
    } catch {
      setPickError(english ? 'Could not open the file picker. Enter the path below.' : '未能打开文件选择器，可在下方填写路径。');
    } finally { setPicking(false); }
  };
  const answers = fields.map(field => {
    const value = drafts[field.id] ?? emptyDraft;
    const custom = (value.other ? value.text : value.selected.length ? value.note : '').trim();
    return { id: field.id, selected: value.other ? [] : value.selected, ...(custom ? { custom } : {}) };
  });
  const completed = answers.filter(answer => answer.selected.length || answer.custom).length;
  if (!open) return null;
  return <form ref={form} data-question-form className="lab-question-form" tabIndex={-1}
    aria-label={english ? 'Decisions for this task' : '当前任务待确认的问题'}
    onKeyDown={event => { if (event.key === 'Escape' && !disabled) { event.preventDefault(); onDefer(); } }}
    onSubmit={event => {
      event.preventDefault();
      if (!disabled && completed === fields.length) void onReply({ selected: [], answers });
    }}>
    <header><ListChecks size={18} /><h2>{english ? 'A few details to confirm' : '请确认以下问题'}</h2>
      <span>{completed} / {fields.length}</span>
    </header>
    {context && <p data-user-content="true" className="lab-question-context">{context}</p>}
    {fields.map((field, index) => {
      const value = drafts[field.id] ?? emptyDraft;
      const group = prefix + '-' + field.id;
      const options = field.options.filter(option => !isManualInputChoice(option.label) && !/^(?:其他|其它|other)$/i.test(option.label));
      const showText = !options.length || value.other;
      return <fieldset key={field.id} disabled={disabled}>
        <legend data-user-content="true">{index + 1}. {field.header || field.question}</legend>
        {field.header && <p data-user-content="true" className="lab-question-prompt">{field.question}</p>}
        {field.detail && <p data-user-content="true" className="lab-question-context">{field.detail}</p>}
        {field.multiSelect && <small>{english ? 'Select all that apply' : '可选择多项'}</small>}
        {options.map(option => {
          const chosen = !value.other && value.selected.includes(option.label);
          const picker = onPickPath && isPathPickerChoice(option.label);
          return <label key={option.label} className="lab-question-choice" data-selected={chosen}>
            <input type={field.multiSelect ? 'checkbox' : 'radio'} name={group} checked={chosen}
              onChange={() => {
                if (picker) { void pick(field.id); return; }
                const selected = !field.multiSelect ? [option.label] : chosen
                  ? value.selected.filter(label => label !== option.label) : [...value.selected, option.label];
                update(field.id, { selected, other: false });
              }} />
            <span><b data-user-content="true">{option.label}</b>{option.recommended && !/推荐|recommended/i.test(option.label) && !picker &&
              <em>{english ? 'Recommended' : '推荐'}</em>}
              {option.description && <small data-user-content="true">{option.description}</small>}
            </span>
          </label>;
        })}
        {options.length > 0 && <label className="lab-question-choice" data-selected={value.other}>
          <input type={field.multiSelect ? 'checkbox' : 'radio'} name={group} checked={value.other}
            onChange={() => update(field.id, { other: !value.other, selected: [] })} />
          <b>{english ? 'Other answer' : '其他答案'}</b>
        </label>}
        {showText && <textarea aria-label={field.question} placeholder={english ? 'Enter your answer…' : '填写你的答案…'}
          rows={2} value={value.text} onChange={event => update(field.id, { other: true, text: event.target.value })} />}
        {!showText && value.selected.length > 0 && <details className="lab-question-note">
          <summary>{english ? 'Additional details' : '补充说明'}</summary>
          <textarea aria-label={english ? 'Additional details' : '补充说明'} rows={2} value={value.note}
            onChange={event => update(field.id, { note: event.target.value })} />
        </details>}
      </fieldset>;
    })}
    {(error || pickError) && <p className="lab-question-error" role="alert">{error || pickError}</p>}
    <footer>
      <button type="button" disabled={disabled} onClick={onDefer}>{english ? 'Answer later' : '稍后回答'}</button>
      <button type="button" disabled={disabled} onClick={() => void onReply({ selected: [], intent: 'clarification',
        custom: english ? 'Please explain the options before I decide.' : '请先解释各个选项和推荐理由。' })}>{english ? 'Explain options' : '先解释选项'}</button>
      <button type="button" disabled={disabled} onClick={() => void onReply(null)}>{english ? 'Cancel question' : '取消问答'}</button>
      <button className="lab-question-submit" type="submit" disabled={disabled || completed !== fields.length}>
        <Check size={15} />{busy ? english ? 'Sending…' : '提交中…' : english ? 'Submit answers' : '提交回答'}
      </button>
    </footer>
  </form>;
}
