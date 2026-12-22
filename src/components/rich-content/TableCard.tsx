import { useWorkflowLocale } from '../../i18n';
import { useState, useMemo } from 'react';
import { Table2, Download, ChevronDown } from 'lucide-react';
import type { CardProps } from './RendererRegistry';
import { buildFileViewUrl } from './ContentFetcher';

const PAGE_SIZE = 25;

function parseCSV(text: string, delimiter: ',' | '\t'): string[][] {
  const lines = text.trim().split('\n');
  return lines.map(line => {
    const result: string[] = [];
    let cell = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQuotes = !inQuotes; continue; }
      if (ch === delimiter && !inQuotes) { result.push(cell.trim()); cell = ''; continue; }
      cell += ch;
    }
    result.push(cell.trim());
    return result;
  });
}

export default function TableCard({ content }: CardProps) {
  const english = useWorkflowLocale() === 'en-US';
  const [expanded, setExpanded] = useState(false);

  const delimiter = content.fileName.endsWith('.tsv') || content.fileName.endsWith('.tab') ? '\t' : ',';

  const { headers, rows, totalRows } = useMemo(() => {
    let text = content.content;
    if (text.startsWith('data:')) {
      const base64 = text.split(',')[1] || text;
      try { text = atob(base64); } catch { /* not base64 */ }
    }
    const parsed = parseCSV(text, delimiter);
    if (parsed.length === 0) return { headers: [], rows: [], totalRows: 0 };
    return {
      headers: parsed[0],
      rows: parsed.slice(1),
      totalRows: parsed.length - 1,
    };
  }, [content.content, delimiter]);

  const displayRows = expanded ? rows : rows.slice(0, PAGE_SIZE);

  return (
    <div className="rich-card bg-scholar-900 border border-scholar-700 rounded-lg overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 bg-scholar-800 border-b border-scholar-700">
        <span className="text-xs text-scholar-50 flex items-center gap-1.5">
          <Table2 className="w-3.5 h-3.5 text-accent" />
          {content.fileName}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-scholar-50">{english
            ? `${totalRows} ${totalRows === 1 ? 'row' : 'rows'} × ${headers.length} ${headers.length === 1 ? 'column' : 'columns'}`
            : `${totalRows} 行 × ${headers.length} 列`}</span>
          <button
            onClick={() => {
              const a = document.createElement('a');
              // 本地下载没有 /api/files/download 对应物：用 view 字节流 + download 属性另存
              a.href = content.local
                ? buildFileViewUrl(content.filePath, { local: true, workspace: content.workspace })
                : `/api/files/download?path=${encodeURIComponent(content.filePath)}${content.sessionId ? `&sessionId=${encodeURIComponent(content.sessionId)}` : ''}`;
              a.download = content.fileName;
              a.click();
            }}
            className="p-1 text-scholar-50 hover:text-accent"
            aria-label={english ? 'Download table' : '下载表格'}
          >
            <Download className="w-3 h-3" />
          </button>
        </div>
      </div>
      <div className="trace-table-scroll max-h-80">
        <table className="trace-data-table">
          <thead className="sticky top-0">
            <tr>
              <th scope="col">#</th>
              {headers.map((h, i) => (
                <th key={i} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {displayRows.map((row, ri) => (
              <tr key={ri}>
                <td className="tabular-nums">{ri + 1}</td>
                {row.map((cell, ci) => (
                  <td key={ci} title={cell}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > PAGE_SIZE && !expanded && (
        <button
          onClick={() => setExpanded(true)}
          className="w-full py-2 text-center text-xs text-scholar-50 bg-scholar-800 hover:bg-scholar-700 flex items-center justify-center gap-1"
        >
          <ChevronDown className="w-3 h-3" />
          {english ? `Show all ${totalRows} rows` : `显示全部 ${totalRows} 行`}
        </button>
      )}
    </div>
  );
}
