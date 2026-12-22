import { useWorkflowLocale } from '../../i18n';
import { useState, useMemo } from 'react';
import { Dna, ChevronDown, Download } from 'lucide-react';
import type { CardProps } from './RendererRegistry';

interface SeqRecord {
  header: string;
  sequence: string;
  length: number;
  gcContent: number;
}

function parseFasta(text: string): SeqRecord[] {
  const records: SeqRecord[] = [];
  let current: SeqRecord | null = null;

  const lines = text.split('\n');
  for (const line of lines) {
    if (line.startsWith('>')) {
      if (current) records.push(current);
      current = { header: line.slice(1).trim(), sequence: '', length: 0, gcContent: 0 };
    } else if (current) {
      const seq = line.trim().toUpperCase();
      current.sequence += seq;
    }
  }
  if (current) records.push(current);

  for (const rec of records) {
    rec.length = rec.sequence.length;
    const gc = (rec.sequence.match(/[GC]/g) || []).length;
    rec.gcContent = rec.length > 0 ? (gc / rec.length) * 100 : 0;
  }

  return records;
}

function isFastq(text: string): boolean {
  return text.trim().startsWith('@') && text.includes('\n+\n');
}

export default function FastaCard({ content }: CardProps) {
  const english = useWorkflowLocale() === 'en-US';
  const [expandedIdx, setExpandedIdx] = useState<number | null>(null);

  const records = useMemo(() => {
    let text = content.content;
    if (text.startsWith('data:')) {
      try { text = atob(text.split(',')[1] || text); } catch {}
    }
    if (isFastq(text)) {
      const lines = text.split('\n');
      const seqLines = lines.filter((_, i) => i % 4 === 1);
      const seqText = seqLines.map((s, i) => `>read_${i + 1}\n${s}`).join('\n');
      return parseFasta(seqText);
    }
    return parseFasta(text);
  }, [content.content]);

  const isFastqFile = content.fileName.endsWith('.fastq') || content.fileName.endsWith('.fq');
  const totalBp = records.reduce((sum, r) => sum + r.length, 0);
  const avgGC = records.length > 0 ? records.reduce((sum, r) => sum + r.gcContent, 0) / records.length : 0;

  return (
    <div className="rich-card rounded-lg overflow-hidden">
      <div className="trace-code-header">
        <span className="text-xs font-medium text-scholar-100 flex items-center gap-1.5 min-w-0">
          <Dna className="w-3.5 h-3.5 text-[var(--color-ok)] shrink-0" />
          <span className="truncate">{content.fileName}</span>
          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-[var(--inline-code-bg)] border border-[var(--inline-code-border)] text-[var(--inline-code-ink)]">
            {isFastqFile ? 'FASTQ' : 'FASTA'}
          </span>
        </span>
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
        >
          <Download className="w-3 h-3" />
        </button>
      </div>

      <div className="px-3 py-2 grid grid-cols-4 gap-2 text-center bg-scholar-950/60 border-b border-scholar-700/60">
        <div>
          <div className="text-sm font-semibold text-[var(--color-ok)]">{records.length}</div>
          <div className="text-[10px] text-scholar-400">Sequences</div>
        </div>
        <div>
          <div className="text-sm font-semibold text-accent">{(totalBp / 1000).toFixed(1)}k</div>
          <div className="text-[10px] text-scholar-400">Total bp</div>
        </div>
        <div>
          <div className="text-sm font-semibold text-[var(--color-warn)]">{avgGC.toFixed(1)}%</div>
          <div className="text-[10px] text-scholar-400">Avg GC</div>
        </div>
        <div>
          <div className="text-sm font-semibold text-scholar-100">
            {records.length > 0 ? (totalBp / records.length).toFixed(0) : 0}
          </div>
          <div className="text-[10px] text-scholar-400">Avg Length</div>
        </div>
      </div>

      <div className="max-h-60 overflow-y-auto p-2 space-y-1">
        {records.slice(0, 20).map((rec, i) => (
          <div key={i} className="text-xs">
            <button
              type="button"
              onClick={() => setExpandedIdx(expandedIdx === i ? null : i)}
              className="w-full flex items-center gap-1.5 p-1.5 rounded hover:bg-scholar-800/70 text-left"
            >
              <ChevronDown className={`w-3 h-3 text-scholar-400 transition-transform ${expandedIdx === i ? '' : '-rotate-90'}`} />
              <span className="text-scholar-100 truncate flex-1">{rec.header.slice(0, 60)}</span>
              <span className="text-[10px] text-scholar-400 shrink-0">{rec.length}bp</span>
            </button>
            {expandedIdx === i && (
              <div className="ml-5 mt-1 p-2 trace-code-surface rounded text-[11px] text-[var(--syn-string)] break-all max-h-32 overflow-y-auto">
                {rec.sequence.slice(0, 1000)}
                {rec.sequence.length > 1000 && <span className="text-scholar-400"> ... ({rec.sequence.length - 1000} more bp)</span>}
              </div>
            )}
          </div>
        ))}
        {records.length > 20 && (
          <div className="text-center text-[10px] text-scholar-400 py-1">
            {english ? `… ${records.length - 20} more ${records.length === 21 ? 'sequence' : 'sequences'}` : `... 还有 ${records.length - 20} 条序列`}
          </div>
        )}
      </div>
    </div>
  );
}
