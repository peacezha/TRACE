import type { ReactNode } from 'react';
import { ChevronDown, ListChecks } from 'lucide-react';
import type { PlanBrief, PlanDocument } from '../../shared/chatPlan';

export function PlanSections({ brief, english, children, onChange, disabled }: {
  brief: PlanBrief; english: boolean; children: ReactNode; onChange?: (brief: PlanBrief) => void; disabled?: boolean;
}) {
  function section(key: keyof PlanBrief, label: string) {
    const value = brief[key];
    const list = Array.isArray(value);
    return <section><h3>{label}</h3>{onChange ? <textarea aria-label={label} disabled={disabled}
      rows={list ? Math.max(2, Math.min(6, value.length)) : 3}
      maxLength={key === 'summary' ? 2500 : key === 'compute' ? 1500 : 10000}
      value={list ? value.join('\n') : value}
      onChange={event => onChange({ ...brief, [key]: list ? (event.target.value ? event.target.value.split('\n') : []) : event.target.value })} />
      : list ? value.length ? <ul>{value.map((row, index) => <li key={index}>{row}</li>)}</ul>
        : <p>{english ? 'No additional assumptions.' : '无额外假设。'}</p> : <p>{value}</p>}</section>;
  }
  return <div className="lab-plan-sections" data-user-content="true">
    {section('summary', english ? 'Summary' : '任务概述')}
    <section><h3>{english ? 'Steps' : '执行步骤'}</h3>{children}</section>
    {section('deliverables', english ? 'Deliverables' : '交付物')}
    {section('assumptions', english ? 'Assumptions' : '假设与限制')}
    {section('compute', english ? 'Compute' : '算力与耗时')}
  </div>;
}

export function PlanSteps({ steps }: { steps: Array<{ title: string; verification: string }> }) {
  return <ol className="lab-plan-steps">{steps.map((step, index) =>
    <li key={index}><strong>{step.title}</strong><p>{step.verification}</p></li>)}</ol>;
}

export default function PlanDocumentCard({ plan, english }: { plan: PlanDocument; english: boolean }) {
  const status = plan.status === 'cancelled' ? (english ? 'Cancelled' : '已取消')
    : plan.reviewStatus === 'approved' || plan.reviewStatus === 'edited' ? (english ? 'Approved' : '已批准')
    : plan.reviewStatus === 'expired' ? (english ? 'Review expired' : '审批已过期')
    : plan.reviewStatus === 'pending' ? (english ? 'Awaiting approval' : '待批准') : (english ? 'Plan' : '计划');
  return <details className="lab-plan-document" open>
    <summary><ChevronDown size={15}/><ListChecks size={17}/><strong data-user-content="true">{plan.goal}</strong><span>{status}</span></summary>
    <PlanSections brief={plan.brief} english={english}><PlanSteps steps={plan.steps}/></PlanSections>
  </details>;
}
