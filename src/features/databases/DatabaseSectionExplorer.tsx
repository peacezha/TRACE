import { useMemo, useRef, useState, type CSSProperties } from 'react';
import { useWorkflowLocale, useWorkflowText } from '../../i18n';
import { Activity, ArrowUpRight, BookOpen, Check, ChevronDown, Dna, FlaskConical, GitBranch, LayoutGrid, Leaf, Microscope, X } from 'lucide-react';
import type { DossierHitLike } from '../../../shared/bioDossier';
import { buildDatabaseSections, type DatabaseSectionId, type SectionChart } from '../../../shared/databaseSections';
import './databaseSections.css';

const topics = {
  gene: { title: '基因与注释', icon: Dna, color: '#08816b' },
  protein: { title: '蛋白与结构', icon: Microscope, color: '#2477ba' },
  pathway: { title: '通路与组学', icon: GitBranch, color: '#8357be' },
  variant: { title: '变异', icon: Activity, color: '#c24866' },
  compound: { title: '化合物', icon: FlaskConical, color: '#b56717' },
  organism: { title: '物种与种质', icon: Leaf, color: '#58812d' },
  literature: { title: '文献', icon: BookOpen, color: '#5860bd' },
};

type Selection = {
  source: DossierHitLike[];
  focus?: DatabaseSectionId;
  chart: Partial<Record<DatabaseSectionId, number>>;
  bucket?: SectionChart['buckets'][number];
};

// A bucket is only meaningful inside the set of records from which it was built.
// Never reuse a label or an index to select records after a new search or facet change.
export function useDatabaseSections(hits: DossierHitLike[]) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const sections = useMemo(() => buildDatabaseSections(hits).filter(s => s.hits.length), [hits]);
  const [saved, set] = useState<Selection>();
  if (saved && saved.source !== hits) set(undefined);
  const view: Selection = saved?.source === hits ? saved : { source: hits, chart: {} };
  const current = sections.find(s => s.id === view.focus);
  const chartFor = (id: DatabaseSectionId) => view.chart[id] ?? 0;
  const { bucket } = view;
  const scope = current && [
    topics[current.id].title,
    ...(bucket ? [current.charts[chartFor(current.id)].title,
      `${bucket.label}（${bucket.start != null ? `${bucket.start}–` : ''}${bucket.value} ${current.charts[chartFor(current.id)].unit}）`] : []),
  ].join(' / ');
  return {
    sections, current, bucket, scope, chartFor,
    displayScope: english && current ? [
      t(topics[current.id].title),
      ...(bucket ? [t(current.charts[chartFor(current.id)].title),
        `${bucket.label} (${bucket.start != null ? `${bucket.start}–` : ''}${bucket.value} ${t(current.charts[chartFor(current.id)].unit)})`] : []),
    ].join(' / ') : scope,
    hits: bucket?.hits ?? current?.hits ?? hits,
    select: (focus?: DatabaseSectionId, next?: Selection['bucket']) =>
      set({ ...view, focus: sections.length === 1 && (!next || next === bucket) ? undefined : focus,
        bucket: next === bucket ? undefined : next }),
    switchChart: (id: DatabaseSectionId, index: number) =>
      set({ ...view, chart: { ...view.chart, [id]: index }, bucket: undefined }),
  };
}
export type SectionExplorerModel = ReturnType<typeof useDatabaseSections>;

const fmt = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 12 });
function Plot({ chart, compact, model, id, onSelect }: {
  chart: SectionChart;
  compact: boolean;
  model: SectionExplorerModel;
  id: DatabaseSectionId;
  onSelect: (bucket: Selection['bucket']) => void;
}) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const { buckets, kind, unit } = chart;
  const range = kind === 'range';
  const time = kind === 'timeline';
  const min = range ? Math.min(...buckets.map(b => b.start!)) : 0;
  const max = Math.max(...buckets.map(b => b.value));
  const span = max - min || 1;
  const count = new Set(buckets.flatMap(b => b.hits)).size;
  const total = model.sections.find(s => s.id === id)!.hits.length;
  const rows = compact ? (time ? buckets.slice(-7) : buckets.slice(0, 4)) : buckets;
  const clipped = rows.length < buckets.length;
  const percent = (n: number) => `${100 * n / span}%`;
  return (
    <>
      <div className="db-chart-key">
        <span>单位 {unit} · 覆盖 {count}/{total} 条记录</span>
        {clipped && <span>{time ? '最近' : '前'} {rows.length} / {buckets.length} 项</span>}
      </div>
      <div className={time ? 'db-years' : 'db-bars'} role="group" aria-label={english ? `${t(chart.title)} chart` : chart.title + '图表'}>
        {rows.map((b, i) => {
          const value = range ? `${fmt.format(b.start!)}–${fmt.format(b.value)}` : fmt.format(b.value);
          const description = english ? `${b.label}, ${value} ${t(unit)}, view ${b.hits.length} records` : `${b.label}，${value} ${unit}，查看 ${b.hits.length} 条记录`;
          return (
            <button type="button" key={i} className={range ? 'db-range' : undefined}
              aria-label={description} title={description} aria-pressed={model.bucket === b} onClick={() => onSelect(b)}>
              <span className="db-label">{b.label}</span>
              <span className="db-track" aria-hidden="true">
                <span style={time ? { height: percent(b.value) } : range ? {
                  left: percent(b.start! - min), width: percent(b.value - b.start!), minWidth: 3,
                } : { width: percent(b.value) }} />
              </span>
              <strong>{value}</strong>
            </button>
          );
        })}
      </div>
      {range && <div className="db-chart-key"><span>{fmt.format(min)} bp</span><span>{fmt.format(max)} bp</span></div>}
      {chart.note && (!compact || unit === '篇') && <p className="db-note">{chart.note}</p>}
    </>
  );
}

export default function DatabaseSectionExplorer({ model }: { model: SectionExplorerModel }) {
  const english = useWorkflowLocale() === 'en-US';
  const t = useWorkflowText();
  const { sections, current, select, bucket } = model;
  const root = useRef<HTMLDivElement>(null);
  const compact = !current && sections.length > 1;
  function focus(id?: DatabaseSectionId, next?: Selection['bucket']) {
    select(id, next);
    // Selecting a card near the end of the overview can shorten the page considerably.
    if (root.current && (compact || root.current.getBoundingClientRect().top < 0)) {
      root.current.scrollIntoView?.({ block: 'start' });
    }
  }
  return (
    <div className="db-explorer" ref={root}>
      {sections.length > 1 && <div role="group" aria-label="检索结果按主题浏览" className="db-topics">
        <button type="button" aria-pressed={!current} onClick={() => focus()}><LayoutGrid size={14} />总览</button>
        {sections.map(s => <button type="button" key={s.id} aria-pressed={s === current}
          onClick={() => focus(s.id)}>{topics[s.id].title}<b>{s.hits.length}</b></button>)}
      </div>}
      <div className={compact ? 'db-grid' : ''}>
        {(current ? [current] : sections).map(s => {
          const { title, icon: Icon, color } = topics[s.id];
          const index = model.chartFor(s.id);
          const chart = s.charts[index];
          const first = s.hits[0];
          return (
            <section key={s.id} className="db-pane" aria-label={title} style={{ '--topic-color': color } as CSSProperties}>
              <header>
                <h3><Icon size={17} />{title}</h3>
                <span>{s.hits.length} 条 · {new Set(s.hits.map(h => h.sourceId)).size} 个来源</span>
                {compact && <button type="button" onClick={() => focus(s.id)} aria-label={english ? `View all ${t(title)} records` : `查看${title}全部记录`}>
                  详情 <ArrowUpRight size={14} />
                </button>}
              </header>
              {s.charts.length > 1 ? (
                <div className="db-select">
                  <select value={index} aria-label={english ? `${t(title)} chart metric` : `${title}图表指标`} title={chart.title}
                    onChange={event => model.switchChart(s.id, Number(event.target.value))}>
                    {s.charts.map((c, i) => <option key={i} value={i}>{c.title}</option>)}
                  </select>
                  <ChevronDown size={15} />
                </div>
              ) : <h4>{chart?.title || '记录摘要'}</h4>}
              {chart && <Plot chart={chart} compact={compact} model={model} id={s.id} onSelect={b => focus(s.id, b)} />}
              {compact && <button data-user-content="true" className="db-preview" type="button" onClick={() => focus(s.id)}>
                <strong>{first.title}</strong>
                <span>{first.sourceName}{first.description ? ` · ${first.description}` : ''}</span>
              </button>}
              {!compact && <div className="db-selection" role="status">
                {bucket ? <><Check size={15} /><strong>{bucket.label}</strong>
                  <span>{model.hits.length} 条来源记录</span>
                  <button type="button" onClick={() => select(s.id)}><X size={14} />清除选中</button></>
                  : <span>点击图中任一项，查看对应的来源记录。</span>}
              </div>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
