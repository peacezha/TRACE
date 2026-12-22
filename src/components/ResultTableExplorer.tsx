import { useWorkflowLocale, useWorkflowText } from '../i18n';
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Download, ExternalLink, Search, X } from 'lucide-react';
import {
  cellText,
  fieldPath,
  hasValue,
  summarize,
  summaryOptions,
  type ResultTable,
} from './dataResultTables';

interface Props {
  table: ResultTable;
  showSummary: boolean;
  full: boolean;
  onExpand: () => void;
  onOpenLink: (url: string, label?: string) => void;
  title?: string;
}

function downloadRows(table: ResultTable, rows: ResultTable['rows'], title?: string) {
  const escape = (value: unknown) => {
    const raw = value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
    const text = typeof value === 'string' && /^\s*[=+@-]/.test(raw) && !Number.isFinite(Number(raw)) ? `'${raw}` : raw;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const csv = [
    table.columns.map(escape).join(','),
    ...rows.map(row => table.columns.map(col => escape(row[col])).join(',')),
  ].join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${title || 'bio-result'}-${table.sourceKey}.csv`.replace(/[\\/:*?"<>|]/g, '_');
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ResultTableExplorer({ table, showSummary, full, onExpand, onOpenLink, title }: Props) {
  const [summaryIndex, setSummaryIndex] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<{ column: string; ascending: boolean } | null>(null);
  const [page, setPage] = useState(0);
  useEffect(() => {
    setSummaryIndex(0);
    setSelected(null);
    setQuery('');
    setSort(null);
    setPage(0);
  }, [table]);

  const { rows, columns, kind } = table;
  const locale = useWorkflowLocale();
  const english = locale === 'en-US';
  const t = useWorkflowText();
  const labelFor = (key: string) => fieldPath(key).split(' / ').map(t).join(' / ');
  const displayValue = React.useCallback((value: unknown, column: string) =>
    kind === 'fields' && column === 'valueType' ? t(String(value)) : cellText(value, t), [kind, t]);
  const unit = kind === 'fields' ? '个字段' : '条';
  const countLabel = (count: number) => t(`${count} ${unit}`);
  const options = useMemo(() => showSummary ? summaryOptions(table) : [], [showSummary, table]);
  const option = options[summaryIndex] ?? options[0];
  const buckets = useMemo(() => option ? summarize(table, option) : [], [table, option]);
  const current = selected == null ? null : buckets[selected];
  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    const matching = current ? new Set(current.rows) : null;
    const result = rows.filter(row => (!matching || matching.has(row)) && (!term ||
      columns.some(col => hasValue(row[col]) && displayValue(row[col], col).toLowerCase().includes(term))));
    if (sort) {
      result.sort((a, b) => {
        const left = a[sort.column];
        const right = b[sort.column];
        if (!hasValue(left) || !hasValue(right)) return Number(hasValue(right)) - Number(hasValue(left));
        const difference = Number.isFinite(Number(left)) && Number.isFinite(Number(right))
          ? Number(left) - Number(right)
          : displayValue(left, sort.column).localeCompare(displayValue(right, sort.column), locale, { numeric: true });
        return sort.ascending ? difference : -difference;
      });
    }
    return result;
  }, [columns, rows, current, query, sort, displayValue, locale]);

  const ranking = option?.mode === 'rank';
  const index = option?.mode === 'index';
  const lower = Math.min(0, ...buckets.map(bucket => bucket.amount));
  const upper = ranking ? Math.max(0, ...buckets.map(bucket => bucket.amount)) : rows.length;
  const range = upper - lower || 1;
  const size = full ? 50 : 8;
  const start = full ? Math.min(page, Math.max(0, Math.ceil(filtered.length / size) - 1)) * size : 0;
  const visible = filtered.slice(start, start + size);
  const visibleColumns = full ? columns : columns.slice(0, 6);
  const filteredActive = !!current || !!query.trim();
  const paginated = filtered.length > size;
  const clearFilters = () => {
    setSelected(null);
    setQuery('');
    setPage(0);
  };

  return (
    <section
      className="min-w-0 space-y-3 rounded-xl border border-scholar-700/70 bg-scholar-900/60 p-3 text-xs text-scholar-100"
      data-testid={kind === 'fields' ? 'viz-structured-properties' : 'viz-result-table'}
    >
      {option && !full && (
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            {options.length > 1 ? (
              <select
                aria-label="汇总方式"
                value={summaryIndex}
                onChange={event => { setSummaryIndex(Number(event.target.value)); clearFilters(); }}
                className="max-w-full rounded-md border border-scholar-700 bg-scholar-950 px-2 py-1 font-semibold text-scholar-50"
              >
                {options.map((choice, i) => <option key={i} value={i}>{choice.title}</option>)}
              </select>
            ) : <h4 className="font-semibold text-scholar-50">{option.title}</h4>}
            <span className="text-[11px] text-scholar-200">
              {kind !== 'fields' && `${labelFor(table.sourceKey)} · `}{english ? 'Returned ' : '本次返回 '}{countLabel(rows.length)}
              {kind === 'records' && ` · ${columns.length} 个字段`}
            </span>
          </div>
          <div
            role="group"
            aria-label={option.title}
            className={index ? 'flex flex-wrap gap-1.5' : 'space-y-1'}
          >
            {buckets.map((bucket, i) => {
              const pressed = i === selected;
              const count = ranking ? String(bucket.amount) : countLabel(bucket.amount);
              const label = option.mode === 'coverage' ? bucket.label.split(' / ').map(t).join(' / ') : t(bucket.label);
              const percentage = rows.length ? Math.round(bucket.amount * 1000 / rows.length) / 10 : 0;
              return (
                <button
                  key={i}
                  type="button"
                  title={label}
                  aria-label={english ? `Filter by ${label}${index ? '' : `, ${count}`}` : `筛选 ${label}${index ? '' : `，${count}`}`}
                  aria-pressed={pressed}
                  onClick={() => {
                    setSelected(pressed ? null : i);
                    setQuery('');
                    setPage(0);
                  }}
                  className={`${index
                    ? 'max-w-full truncate rounded-full border px-2.5 py-1'
                    : 'grid w-full grid-cols-[minmax(0,32%)_minmax(0,1fr)_auto] items-center gap-2 rounded-md border px-2 py-1.5 text-left'
                  } ${pressed ? 'bio-pill-sky' : index
                    ? 'border-scholar-700 bg-scholar-950 hover:border-sky-600'
                    : 'border-transparent hover:bg-scholar-800/60'}`}
                >
                  <span className="truncate font-medium text-scholar-50">{label}</span>
                  {!index && (
                    <>
                      <span className="relative block h-2 overflow-hidden rounded-sm bg-scholar-800" aria-hidden="true">
                        <span
                          className="absolute inset-y-0 rounded-sm"
                          style={{
                            left: `${(Math.min(0, bucket.amount) - lower) * 100 / range}%`,
                            width: `${Math.abs(bucket.amount) * 100 / range}%`,
                            backgroundColor: pressed ? '#0369a1' : i % 2 ? '#0d9488' : '#0284c7',
                          }}
                        />
                      </span>
                      <span className="text-right text-[11px] font-semibold tabular-nums text-scholar-100">
                        {count}
                        {!ranking && <span className="ml-2 inline-block min-w-11 font-normal text-scholar-200">{percentage}%</span>}
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          <div className="mt-2 text-[11px] text-scholar-200">
            {index && rows.length > buckets.length && (english ? `First ${buckets.length} items · ` : `展示前 ${buckets.length} 项 · `)}
            {ranking && (english ? `Top ${buckets.length} valid values · ` : `前 ${buckets.length} 条有效数值 · `)}
            {option.mode === 'coverage' && '按有值的记录数升序，最多展示 8 个字段 · '}
            点击筛选下方记录，再次点击取消
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span aria-live="polite" className="font-medium tabular-nums text-scholar-50">
          {filteredActive ? `${english ? 'Filtered' : '已筛选'} ${filtered.length} / ${countLabel(rows.length)}`
            : `${kind === 'fields' ? t('字段明细') : labelFor(table.sourceKey)} · ${countLabel(rows.length)}`}
        </span>
        {(full || rows.length > 8) && (
          <label className="relative w-36 min-w-0 flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2 top-2 h-3 w-3" />
            <input
              aria-label="筛选表格行"
              placeholder="筛选表格行..."
              value={query}
              onChange={event => { setQuery(event.target.value); setPage(0); }}
              className="w-full rounded-md border border-scholar-700 bg-scholar-950 py-1 pl-6 pr-2 text-xs"
            />
          </label>
        )}
        {filteredActive && (
          <button type="button" onClick={clearFilters} className="inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 bio-pill-sky">
            <span className="truncate">{current?.label.split(' / ').map(t).join(' / ')} {t('清除筛选')}</span><X className="h-3 w-3 shrink-0" />
          </button>
        )}
        {!!rows.length && (
          <button type="button" disabled={!filtered.length} onClick={() => downloadRows(table, filtered, title)}
            className="inline-flex items-center gap-1 text-[11px] font-medium hover:underline disabled:opacity-50">
            <Download className="h-3 w-3" />{filteredActive ? '导出筛选结果 CSV' : '导出 CSV'}
          </button>
        )}
        {!full && (paginated || columns.length > visibleColumns.length) && (
          <button type="button" onClick={onExpand} className="text-[11px] font-medium hover:underline">展开表格 →</button>
        )}
      </div>

      {!visible.length ? (
        <p className="rounded-lg bg-scholar-950 p-3 text-center">{rows.length ? '没有符合条件的记录' : '本次查询未返回记录'}</p>
      ) : (
        <div className="max-h-96 overflow-auto rounded-lg border border-scholar-700/70">
          <table className="w-full border-collapse text-left text-[11px]" aria-label={labelFor(table.sourceKey)}>
            <thead className="sticky top-0 bg-scholar-800 text-scholar-50">
              <tr>
                {visibleColumns.map(column => (
                  <th key={column} title={column} className="whitespace-nowrap px-2.5 py-2 font-semibold">
                    <button type="button" className="inline-flex items-center gap-1" onClick={() => {
                      setSort({ column, ascending: sort?.column !== column || !sort.ascending });
                      setPage(0);
                    }}>
                      {labelFor(column)}
                      {sort?.column === column && (sort.ascending ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map((row, i) => (
                <tr key={i} className="border-t border-scholar-700/70 bg-scholar-950/60 hover:bg-scholar-800/50">
                  {visibleColumns.map(column => {
                    const value = row[column];
                    const text = displayValue(value, column);
                    const url = typeof value === 'string' && /^https?:\/\/\S+$/i.test(value);
                    return (
                      <td key={column} data-user-content={url ? undefined : 'true'} className="max-w-[260px] truncate px-2.5 py-1.5 tabular-nums text-scholar-50" title={text}>
                        {url ? (
                          <button type="button" onClick={() => onOpenLink(value, labelFor(column))} className="inline-flex items-center gap-1 hover:underline">
                            <ExternalLink size={12} /> 打开
                          </button>
                        ) : text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {paginated && (
        <div className="flex flex-wrap items-center justify-end gap-3 text-[11px] tabular-nums">
          {start + 1}–{start + visible.length} / {countLabel(filtered.length)}
          {full && (
            <>
              <button type="button" disabled={!start} onClick={() => setPage(page - 1)} className="disabled:opacity-50">上一页</button>
              <button type="button" disabled={start + size >= filtered.length} onClick={() => setPage(page + 1)} className="disabled:opacity-50">下一页</button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
