/** Identify executable scheduler invocations, rather than mentions in diagnostics.
 * This is submission accounting, not the command permission/safety boundary. */
export interface SchedulerSubmission { scheduler: 'bsub' | 'sbatch' | 'qsub' | 'dsub'; script?: string }
interface Token { value: string; operator?: boolean; substitutions?: string[]; heredoc?: boolean }

function shellTokens(text: string): Token[] {
  const tokens: Token[] = [];
  const documents: Array<{ delimiter: string; stripTabs: boolean }> = [];
  let i = 0;
  const substitution = (): string => {
    const start = i += 2;
    let depth = 1, quote = '';
    while (i < text.length) {
      const c = text[i++];
      if (c === '\\' && quote !== "'") { i++; continue; }
      if (quote) { if (c === quote) quote = ''; continue; }
      if (c === '"' || c === "'") { quote = c; continue; }
      if (c === '(') depth++;
      if (c === ')' && --depth === 0) return text.slice(start, i - 1);
    }
    return text.slice(start);
  };
  while (i < text.length) {
    const c = text[i];
    if (c === '\n' && documents.length) {
      i++;
      for (const doc of documents.splice(0)) {
        const lines: string[] = [];
        while (i < text.length) {
          const end = text.indexOf('\n', i);
          const line = text.slice(i, end < 0 ? text.length : end).replace(/\r$/, '');
          i = end < 0 ? text.length : end + 1;
          if ((doc.stripTabs ? line.replace(/^\t+/, '') : line) === doc.delimiter) break;
          lines.push(line);
        }
        tokens.push({ value: lines.join('\n'), heredoc: true });
      }
      tokens.push({ value: '\n', operator: true }); continue;
    }
    if (/\s/.test(c) && c !== '\n') { i++; continue; }
    if (c === '#') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (';&|\n(){}<>'.includes(c)) {
      const op = text.slice(i).match(/^(?:<<<|<<-|<<|&&|\|\||>>|[;&|\n(){}<>])/)![0];
      tokens.push({ value: op, operator: true }); i += op.length; continue;
    }
    let value = '', quote = '';
    const substitutions: string[] = [];
    while (i < text.length) {
      const next = text[i];
      if (!quote && (/\s/.test(next) || ';&|(){}<>'.includes(next))) break;
      if (next === '\\' && quote !== "'") { i++; if (text[i] !== '\n') value += text[i] || ''; i++; continue; }
      if (next === "'" || next === '"') {
        if (!quote) { quote = next; i++; continue; }
        if (quote === next) { quote = ''; i++; continue; }
      }
      if (quote !== "'" && next === '$' && text[i + 1] === '(' && text[i + 2] !== '(') {
        substitutions.push(substitution()); value += '$()'; continue;
      }
      if (quote !== "'" && next === '`') {
        const start = ++i;
        while (i < text.length && text[i] !== '`') { if (text[i] === '\\') i++; i++; }
        substitutions.push(text.slice(start, i)); if (i < text.length) i++;
        value += '`...`'; continue;
      }
      value += next; i++;
    }
    tokens.push({ value, substitutions });
    const prior = tokens.at(-2)?.value;
    if (prior === '<<' || prior === '<<-') documents.push({ delimiter: value, stripTabs: prior === '<<-' });
  }
  return tokens;
}

export function findSchedulerSubmissions(command: string, depth = 0): SchedulerSubmission[] {
  if (depth > 8) return [];
  const tokens = shellTokens(String(command || ''));
  const submissions: SchedulerSubmission[] = [];
  let segment: Token[] = [], forHeader = false;
  const inspect = () => {
    const words: Token[] = [];
    for (let i = 0; i < segment.length; i++) {
      const token = segment[i];
      if (token.operator && /^(?:<|>|>>|<<|<<-|<<<)$/.test(token.value)) {
        if (/^\d+$/.test(words.at(-1)?.value || '')) words.pop();
        i++; // Redirection targets are not positional scheduler arguments.
      } else if (!token.operator && !token.heredoc) words.push(token);
    }
    let n = 0;
    while (n < words.length) {
      const word = words[n].value;
      if (/^[A-Za-z_]\w*=/.test(word) || ['if','then','elif','else','while','until','do','!','time'].includes(word)) { n++; continue; }
      if (['command','exec','nohup','sudo','env','timeout'].includes(word)) {
        n++;
        if (word === 'command' && words[n] && /^(?:-v|-V)$/.test(words[n].value)) return;
        while (n < words.length && words[n].value.startsWith('-')) {
          const option = words[n++].value;
          if ((word === 'sudo' && ['-u','-g','-h'].includes(option)) || (word === 'env' && ['-u','--unset'].includes(option)) || (word === 'timeout' && ['-s','-k','--signal','--kill-after'].includes(option))) n++;
        }
        if (word === 'timeout') n++;
        continue;
      }
      break;
    }
    const executable = words[n]?.value.replace(/^.*\//, '');
    if (!executable) return;
    const args = words.slice(n + 1).map(t => t.value);
    if (/^(?:ba|da|k|z)?sh$/.test(executable)) {
      const flag = args.findIndex(a => /^-[a-z]*c[a-z]*$/.test(a));
      if (flag >= 0 && args[flag + 1]) submissions.push(...findSchedulerSubmissions(args[flag + 1], depth + 1));
      for (const doc of segment.filter(t => t.heredoc)) submissions.push(...findSchedulerSubmissions(doc.value, depth + 1));
    }
    if (!['bsub','sbatch','qsub','dsub'].includes(executable)) return;
    if (args.some(a => ['--help','--version','-V','--test-only', ...(executable === 'qsub' ? [] : ['-h'])].includes(a))) return;
    if (executable === 'dsub' && !args.includes('-s')) return;
    let script: string | undefined;
    if (executable === 'bsub') {
      const redirect = segment.findIndex(t => t.operator && t.value === '<');
      if (redirect >= 0) script = segment[redirect + 1]?.value;
    } else if (executable === 'dsub') script = args[args.indexOf('-s') + 1];
    else if (!(executable === 'sbatch' && args.some(a => a === '--wrap' || a.startsWith('--wrap=')))) script = args.filter(a => !a.startsWith('-')).at(-1);
    submissions.push({ scheduler: executable as SchedulerSubmission['scheduler'], ...(script ? { script } : {}) });
  };
  for (const token of tokens) {
    for (const nested of token.substitutions || []) submissions.push(...findSchedulerSubmissions(nested, depth + 1));
    if (!token.operator && !segment.length && token.value === 'for') forHeader = true;
    if (!token.operator && forHeader && token.value === 'do') { forHeader = false; segment = []; continue; }
    if (token.operator && [';','&&','||','|','\n','(',')','{','}','&'].includes(token.value)) {
      if (!forHeader) inspect();
      segment = []; continue;
    }
    segment.push(token);
  }
  if (!forHeader) inspect();
  return submissions;
}
