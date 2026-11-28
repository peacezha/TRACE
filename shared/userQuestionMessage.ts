import type { QuestionField, UserQuestionAnswer, UserQuestionOption } from './aiQuestions';

export function formatQuestionFields(fields: QuestionField[]): string {
  return fields.map((field, index) => [
    `${index + 1}. ${field.header ? field.header + ' · ' : ''}${field.question}`,
    field.detail,
    ...field.options.map(option => `- ${option.label}${option.description ? ' — ' + option.description : ''}`),
  ].filter(Boolean).join('\n')).join('\n\n');
}

export function formatQuestionAnswer(answer: UserQuestionAnswer, fields?: QuestionField[]): string {
  const text = (choice: { selected: string[]; custom?: string }) => [...choice.selected, choice.custom].filter(Boolean).join('\n');
  if (!answer.answers?.length) return text(answer);
  return answer.answers.map((choice, index) => {
    const field = fields?.find(item => item.id === choice.id);
    return `${index + 1}. ${field?.question ?? choice.id}\n${text(choice)}`;
  }).join('\n\n');
}

export function questionOptionDetails(options: unknown, details: unknown = []): UserQuestionOption[] {
  if (!Array.isArray(options)) return [];
  const result: UserQuestionOption[] = [];
  for (const item of options) {
    const label = typeof item === 'string' ? item.trim() : typeof item?.label === 'string' ? item.label.trim() : '';
    if (!label || result.some(o => o.label === label)) continue;
    const detail = typeof item === 'object' && item ? item : Array.isArray(details) ? details.find(d => d?.label === label) : undefined;
    result.push({ label, ...(detail?.recommended === true ? { recommended: true } : {}), ...(typeof detail?.description === 'string' && detail.description.trim() ? { description: detail.description.trim() } : {}) });
  }
  return result.slice(0, 6);
}

/** Persist the actual choices with the question, so the conversation remains
 * intelligible after the live card is answered, deferred, or the app restarts. */
export function formatUserQuestionMessage(question: string, options: unknown, english = false, details?: unknown, fields?: QuestionField[]): string {
  const heading = english ? '[Decision needed]' : '【需要你确认】';
  if (fields?.length) return heading + '\n\n' + (question.trim() || formatQuestionFields(fields));
  const choices = questionOptionDetails(options, details);
  return [heading, question.trim(),
    ...(choices.length ? [english ? 'Available actions:' : '可选操作：', choices.map((o, i) => `${i + 1}. ${o.label}${o.description ? `：${o.description}` : ''}`).join('\n')] : []),
    english ? 'Choose an action or describe your requirements in your reply.' : '可以选择一项，也可以直接回复你的要求。',
  ].join('\n\n');
}

export function readUserQuestionMessage(content: string): string | undefined {
  const text = content.trim();
  if (text.startsWith('❓')) return text.replace(/^❓\s*/, '');
  if (!/^(?:【需要你确认】|\[Decision needed\])/.test(text)) return undefined;
  return text.replace(/^(?:【需要你确认】|\[Decision needed\])\s*/, '')
    .split(/\n\n(?:可选操作：|Available actions:|可以选择一项|Choose an action)/)[0].trim();
}
