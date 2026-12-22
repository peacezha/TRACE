import { useState } from 'react';
import { Code2, Copy, Check, Download } from 'lucide-react';
import type { CardProps } from './RendererRegistry';
import { writeClipboardText } from '../../services/clipboard';
import { useWorkflowLocale } from '../../i18n';
import { highlightCode } from '../codeHighlight';

const LANGUAGE_LABELS: Record<string, string> = {
  py: 'Python', R: 'R', r: 'R', sh: 'Bash', bash: 'Bash',
  js: 'JavaScript', ts: 'TypeScript', jsx: 'React', tsx: 'React',
  pl: 'Perl', rb: 'Ruby', jl: 'Julia', c: 'C', cpp: 'C++',
  json: 'JSON', yml: 'YAML', yaml: 'YAML', sql: 'SQL',
  smk: 'Snakemake', nf: 'Nextflow', html: 'HTML', css: 'CSS',
};

function detectLanguage(fileName: string): { ext: string; label: string } {
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return { ext, label: LANGUAGE_LABELS[ext] || ext || 'text' };
}

export default function CodeCard({ content }: CardProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);
  const english = useWorkflowLocale() === 'en-US';

  const { ext, label: lang } = detectLanguage(content.fileName);
  const codeText = content.content.startsWith('data:')
    ? (() => { try { return atob(content.content.split(',')[1] || content.content); } catch { return content.content; } })()
    : content.content;
  const displayedText = codeText.slice(0, 50000);

  const handleCopy = async () => {
    try {
      await writeClipboardText(codeText);
      setCopyError(false);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setCopyError(true); }
  };

  return (
    <div className="rich-card trace-code-block !my-0">
      <div className="trace-code-header">
        <span className="text-xs font-medium text-scholar-100 flex items-center gap-1.5 min-w-0">
          <Code2 className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="truncate">{content.fileName}</span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--inline-code-bg)] border border-[var(--inline-code-border)] text-[var(--inline-code-ink)] shrink-0">
            {lang}
          </span>
        </span>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="trace-code-copy"
            data-copied={copied ? 'true' : undefined}
            aria-label={english ? 'Copy code' : '复制代码'}
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copied ? (english ? 'Copied' : '已复制') : (english ? 'Copy' : '复制')}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              const a = document.createElement('a');
              a.href = `/api/files/download?path=${encodeURIComponent(content.filePath)}`;
              a.download = content.fileName;
              a.click();
            }}
            className="trace-code-copy"
            aria-label={english ? 'Download file' : '下载文件'}
            title={english ? 'Download file' : '下载文件'}
          >
            <Download className="w-3 h-3" />
          </button>
        </div>
      </div>
      {copyError && <p role="alert" className="px-3 py-1 text-xs text-[var(--color-danger)]">{english ? 'Copy failed. Select the code and press Ctrl+C.' : '复制失败，请选择代码并使用 Ctrl+C。'}</p>}
      <pre className="max-h-80 overflow-y-auto overflow-x-auto leading-relaxed">
        <code>
          {highlightCode(displayedText, ext)}
          {codeText.length > 50000 && (english ? '\n\n... (Only the first 50,000 characters are shown.)' : '\n\n... (文件过大，仅显示前 50000 字符)')}
        </code>
      </pre>
    </div>
  );
}
