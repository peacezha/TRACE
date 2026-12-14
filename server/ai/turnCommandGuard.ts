import path from 'node:path';

type CommandTarget = 'cluster' | 'local';

/** Per turn, including automatic continuations. Only started commands consume budget. */
export class TurnCommandGuard {
  private readonly completed = new Map<string, CommandTarget>();
  private previousKey = '';
  private repeats = 0;
  private attempts = 0;
  mutations = 0;

  constructor(private readonly maxCommands: number, private readonly maxRepeats: number) {}

  check(key: string) {
    if (this.completed.has(key)) return 'duplicate';
    if (this.previousKey === key && this.repeats >= this.maxRepeats) return 'repeat';
    if (this.attempts >= this.maxCommands) return 'budget';
  }

  started(key: string) {
    this.attempts++;
    this.repeats = this.previousKey === key ? this.repeats + 1 : 1;
    this.previousKey = key;
  }

  mutated(target: CommandTarget, commandKey?: string) {
    this.mutations++;
    if (commandKey) {
      this.completed.set(commandKey, target);
      return;
    }
    // A file edit permits another attempt at the same script. Keep the other
    // compute target's successful commands and the overall budget intact.
    for (const [key, origin] of this.completed) {
      if (origin === target) this.completed.delete(key);
    }
    this.previousKey = '';
    this.repeats = 0;
  }
}

function resolveDirectory(value: string, current: string, home?: string) {
  if (value === '~') return home || '';
  if (value.startsWith('~/')) return path.posix.join(home || '', value.slice(2));
  return path.posix.isAbsolute(value) ? path.posix.normalize(value) : path.posix.join(current, value);
}

/** Resolve explicit cwd or a simple leading cd against the last successful SSH call.
 * Leave shell expressions such as cd "$PROJECT" to the remote shell. */
export function clusterCommandDirectory(command: string, cwd: string | undefined, current: string, home?: string) {
  const base = cwd?.trim() ? resolveDirectory(cwd.trim(), current, home) : current;
  const leadingCd = command.match(/^\s*cd[ \t]+(?:--[ \t]+)?(?:'([^'\n]+)'|"([^"\\$`\n]+)"|([^\s'"\\$`;|&<>*?()[\]{}]+))[ \t]*(?:&&|;|\r?\n|$)/);
  if (!leadingCd) return { cwd: base, command };
  const target = leadingCd[1] || leadingCd[2] || leadingCd[3];
  if (target.startsWith('-') || (target.startsWith('~') && !leadingCd[3])) return { cwd: base, command };
  return {
    cwd: resolveDirectory(target, base, home),
    command: command.slice(leadingCd[0].length).trimStart() || ':',
  };
}
