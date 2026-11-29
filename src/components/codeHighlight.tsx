import React from 'react';

type TokenKind =
  | 'comment'
  | 'keyword'
  | 'string'
  | 'number'
  | 'fn'
  | 'flag'
  | 'var'
  | 'operator'
  | 'tag';

interface TokenRule {
  kind: TokenKind;
  pattern: string;
}

const MAX_HIGHLIGHT_CHARS = 30000;

function normalizeLang(lang: string): string {
  const l = lang.trim().toLowerCase();
  if (['bash', 'sh', 'shell', 'zsh', 'console', 'terminal', 'slurm', 'lsf', 'pbs', 'cmd', 'powershell', 'ps1'].includes(l)) {
    return 'shell';
  }
  if (['py', 'python', 'python3', 'snakemake', 'smk'].includes(l)) return 'python';
  if (['r', 'rlang', 'rscript'].includes(l)) return 'r';
  if (['json', 'jsonc', 'jsonl'].includes(l)) return 'json';
  if (['yml', 'yaml'].includes(l)) return 'yaml';
  if (['html', 'htm', 'xml', 'svg', 'xhtml'].includes(l)) return 'html';
  if (['sql', 'sqlite', 'postgres', 'mysql'].includes(l)) return 'sql';
  if (['css', 'scss', 'less'].includes(l)) return 'css';
  if (['js', 'jsx', 'ts', 'tsx', 'javascript', 'typescript', 'mjs', 'cjs', 'nextflow', 'nf', 'groovy', 'java', 'c', 'cpp', 'cc', 'h', 'hpp', 'go', 'rust', 'rs'].includes(l)) {
    return 'clike';
  }
  if (['perl', 'pl', 'awk', 'ruby', 'rb', 'toml', 'ini', 'conf', 'dockerfile', 'makefile'].includes(l)) {
    return 'script';
  }
  return 'plain';
}

const LANG_RULES: Record<string, { rules: TokenRule[]; flags?: string }> = {
  shell: {
    rules: [
      { kind: 'var', pattern: '#(?:SBATCH|BSUB|PBS|MSUB)[^\\n]*' },
      { kind: 'comment', pattern: '#[^\\n]*' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:[^\'\\\\]|\\\\.)*\'' },
      { kind: 'var', pattern: '\\$\\{[^}]+\\}|\\$[A-Za-z_][A-Za-z0-9_]*|\\$[0-9@*#?$!]' },
      { kind: 'flag', pattern: '(?:(?<=^|[\\s(=]))--?[A-Za-z][A-Za-z0-9_-]*' },
      {
        kind: 'keyword',
        pattern:
          '\\b(?:if|then|else|elif|fi|for|in|do|done|while|until|case|esac|function|return|exit|export|local|readonly|set|unset|shift|source|echo|printf|cd|pwd|mkdir|rm|cp|mv|ls|cat|head|tail|grep|egrep|awk|sed|cut|sort|uniq|wc|find|xargs|chmod|chown|ln|tar|gzip|gunzip|bgzip|tabix|curl|wget|ssh|scp|rsync|module|conda|mamba|micromamba|sbatch|squeue|scancel|sacct|srun|sinfo|bsub|bjobs|bkill|qsub|qstat|qdel|python|python3|Rscript|perl|java|docker|singularity|apptainer|nextflow|snakemake|samtools|bcftools|bedtools|bwa|bowtie2|hisat2|STAR|fastp|fastqc|multiqc|salmon|kallisto|featureCounts|gatk|picard|minimap2|blastn|blastp|diamond|mafft|iqtree|plink)\\b',
      },
      { kind: 'number', pattern: '(?<![A-Za-z0-9_.-])\\d+(?:\\.\\d+)?(?:[KMGTPE]i?B?)?(?![A-Za-z0-9_.-])' },
      { kind: 'operator', pattern: '\\|\\||&&|>>|2>&1|[|><;]' },
    ],
  },
  python: {
    rules: [
      { kind: 'comment', pattern: '#[^\\n]*' },
      { kind: 'string', pattern: '"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|f?"(?:\\\\.|[^"\\\\])*"|f?\'(?:\\\\.|[^\'\\\\])*\'' },
      { kind: 'var', pattern: '@[A-Za-z_][A-Za-z0-9_.]*' },
      {
        kind: 'keyword',
        pattern:
          '\\b(?:def|class|return|import|from|as|if|elif|else|for|while|break|continue|pass|try|except|finally|raise|with|yield|lambda|and|or|not|in|is|None|True|False|async|await|global|nonlocal|assert|del|match|case|rule|input|output|params|threads|resources|shell|run|script|log|benchmark|conda|container|wildcard_constraints|expand)\\b',
      },
      { kind: 'fn', pattern: '\\b[A-Za-z_][A-Za-z0-9_]*(?=\\s*\\()' },
      { kind: 'number', pattern: '\\b(?:0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b' },
    ],
  },
  r: {
    rules: [
      { kind: 'comment', pattern: '#[^\\n]*' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'' },
      { kind: 'operator', pattern: '<-|->|%>%|\\|>|::' },
      {
        kind: 'keyword',
        pattern:
          '\\b(?:function|if|else|for|in|while|repeat|next|break|return|library|require|source|TRUE|FALSE|NULL|NA|NaN|Inf|T|F)\\b',
      },
      { kind: 'fn', pattern: '\\b[A-Za-z.][A-Za-z0-9._]*(?=\\s*\\()' },
      { kind: 'number', pattern: '\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?L?\\b' },
    ],
  },
  json: {
    rules: [
      { kind: 'comment', pattern: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/' },
      { kind: 'fn', pattern: '"(?:\\\\.|[^"\\\\])*"(?=\\s*:)' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"' },
      { kind: 'keyword', pattern: '\\b(?:true|false|null)\\b' },
      { kind: 'number', pattern: '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b' },
    ],
  },
  yaml: {
    rules: [
      { kind: 'comment', pattern: '#[^\\n]*' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:[^\'\\\\]|\\\\.)*\'' },
      { kind: 'fn', pattern: '(?:(?<=^|\\n)[ \\t]*(?:-[ \\t]+)?)[A-Za-z0-9_.-]+(?=\\s*:)' },
      { kind: 'keyword', pattern: '\\b(?:true|false|null|yes|no|on|off)\\b' },
      { kind: 'number', pattern: '(?<![A-Za-z0-9_.-])-?\\d+(?:\\.\\d+)?(?![A-Za-z0-9_.-])' },
    ],
  },
  html: {
    rules: [
      { kind: 'comment', pattern: '<!--[\\s\\S]*?-->' },
      { kind: 'keyword', pattern: '<!doctype[^>]*>' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'' },
      { kind: 'tag', pattern: '<\\/?[A-Za-z][A-Za-z0-9:-]*|\\/?\\>' },
      { kind: 'flag', pattern: '\\b[A-Za-z_:][A-Za-z0-9_.:-]*(?=\\s*=)' },
    ],
    flags: 'gi',
  },
  sql: {
    rules: [
      { kind: 'comment', pattern: '--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/' },
      { kind: 'string', pattern: '\'(?:\'\'|[^\'])*\'|"(?:\\\\.|[^"\\\\])*"' },
      {
        kind: 'keyword',
        pattern:
          '\\b(?:SELECT|FROM|WHERE|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|ON|GROUP|BY|ORDER|ASC|DESC|LIMIT|OFFSET|HAVING|AS|AND|OR|NOT|IN|IS|NULL|DISTINCT|COUNT|SUM|AVG|MIN|MAX|CREATE|TABLE|VIEW|INDEX|INSERT|INTO|VALUES|UPDATE|SET|DELETE|DROP|ALTER|UNION|ALL|CASE|WHEN|THEN|ELSE|END|WITH|LIKE|BETWEEN|EXISTS)\\b',
      },
      { kind: 'number', pattern: '\\b\\d+(?:\\.\\d+)?\\b' },
    ],
    flags: 'gi',
  },
  css: {
    rules: [
      { kind: 'comment', pattern: '\\/\\*[\\s\\S]*?\\*\\/' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'' },
      { kind: 'keyword', pattern: '@[A-Za-z-]+' },
      { kind: 'var', pattern: '--[A-Za-z0-9_-]+' },
      { kind: 'fn', pattern: '\\b[A-Za-z-]+(?=\\s*:)' },
      { kind: 'number', pattern: '#[0-9a-fA-F]{3,8}\\b|\\b\\d+(?:\\.\\d+)?(?:px|rem|em|vh|vw|%|ms|s|deg)?\\b' },
    ],
  },
  clike: {
    rules: [
      { kind: 'comment', pattern: '\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/' },
      { kind: 'string', pattern: '`(?:\\\\.|[^`\\\\])*`|"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'' },
      {
        kind: 'keyword',
        pattern:
          '\\b(?:const|let|var|function|return|if|else|for|while|do|switch|case|default|break|continue|try|catch|finally|throw|new|class|extends|implements|interface|type|enum|export|import|from|as|async|await|typeof|instanceof|void|true|false|null|undefined|this|super|public|private|protected|static|readonly|struct|fn|pub|use|mod|impl|trait|match|def|process|workflow|channel|input|output|script|include|int|float|double|char|bool|auto|namespace|template)\\b',
      },
      { kind: 'fn', pattern: '\\b[A-Za-z_$][A-Za-z0-9_$]*(?=\\s*\\()' },
      { kind: 'number', pattern: '\\b(?:0x[0-9a-fA-F]+|\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?)\\b' },
    ],
  },
  script: {
    rules: [
      { kind: 'comment', pattern: '#[^\\n]*' },
      { kind: 'string', pattern: '"(?:\\\\.|[^"\\\\])*"|\'(?:[^\'\\\\]|\\\\.)*\'' },
      { kind: 'var', pattern: '\\$\\{?\\w+\\}?' },
      { kind: 'keyword', pattern: '\\b(?:FROM|RUN|COPY|ADD|WORKDIR|ENV|ARG|EXPOSE|CMD|ENTRYPOINT|BEGIN|END|if|else|for|while|sub|my|use|our|return|print|printf|next|exit|def|end|do)\\b' },
      { kind: 'number', pattern: '\\b\\d+(?:\\.\\d+)?\\b' },
    ],
  },
};

const COMPILED_CACHE = new Map<string, { regex: RegExp; kinds: TokenKind[] }>();

function getCompiledMatcher(family: string): { regex: RegExp; kinds: TokenKind[] } | null {
  if (family === 'plain') return null;
  const cached = COMPILED_CACHE.get(family);
  if (cached) return cached;
  const spec = LANG_RULES[family];
  if (!spec) return null;
  const combined = spec.rules.map((r) => `(${r.pattern})`).join('|');
  const compiled = {
    regex: new RegExp(combined, spec.flags || 'g'),
    kinds: spec.rules.map((r) => r.kind),
  };
  COMPILED_CACHE.set(family, compiled);
  return compiled;
}

/**
 * Lightweight, zero-dependency, pure-React syntax highlighter.
 * Guarantees 100% text fidelity (concatenated textContent === input code).
 */
export function highlightCode(code: string, lang: string): React.ReactNode {
  if (!code || code.length > MAX_HIGHLIGHT_CHARS) return code;
  const family = normalizeLang(lang);
  const matcher = getCompiledMatcher(family);
  if (!matcher) return code;

  const { regex, kinds } = matcher;
  regex.lastIndex = 0;

  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let tokenKey = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(code)) !== null) {
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index));
    }
    let kind: TokenKind | null = null;
    for (let i = 0; i < kinds.length; i++) {
      if (match[i + 1] !== undefined) {
        kind = kinds[i];
        break;
      }
    }
    if (kind) {
      nodes.push(
        <span key={tokenKey++} className={`trace-syn-${kind}`}>
          {match[0]}
        </span>,
      );
    } else {
      nodes.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex === 0) return code;
  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex));
  }
  return nodes;
}
