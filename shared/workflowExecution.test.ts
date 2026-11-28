import { describe, expect, it } from 'vitest';
import {
  extractRunDirFromText,
  findLatestWorkflowExecutionContext,
  formatWorkflowConfigureDirective,
  formatWorkflowExecutionContext,
  formatWorkflowRunDetached,
  normalizeWorkflowConfigureDirective,
  normalizeWorkflowExecutionContext,
  parseWorkflowConfigureDirective,
  parseWorkflowExecutionContext,
  parseWorkflowRunDetached,
  stripWorkflowConfigureDirectives,
  stripWorkflowRunDetachedMarkers,
  stripWorkflowExecutionMarkers,
  workflowRunIdentity,
} from './workflowExecution';

describe('workflow execution marker', () => {
  it('round trips a formal isolated run context', () => {
    const line = formatWorkflowExecutionContext({ workflowId: 'wf-1', runId: 'run-1', runDir: '/home/u/trace_lab_flows/wf/runs/run-1' });
    expect(parseWorkflowExecutionContext(`before\n${line}\nafter`)).toEqual({
      workflowId: 'wf-1', runId: 'run-1', runDir: '/home/u/trace_lab_flows/wf/runs/run-1', policy: 'isolated-run-v1',
    });
  });
  it('strips only valid run protocol lines and uses normalized run identity for breakpoint resumes', () => {
    const marker = formatWorkflowExecutionContext({ workflowId: 'w', runId: 'r', runDir: '/home/u/runs/r/' });
    expect(stripWorkflowExecutionMarkers(marker + '\n从断点继续。')).toBe('从断点继续。');
    expect(stripWorkflowExecutionMarkers('[TRACE_WORKFLOW_RUN] malformed')).toBe('[TRACE_WORKFLOW_RUN] malformed');
    expect(workflowRunIdentity(parseWorkflowExecutionContext(marker)!)).toBe(workflowRunIdentity({
      workflowId: 'w', runId: 'r', runDir: '/home/u/runs/r', policy: 'isolated-run-v1',
    }));
  });

  it('rejects traversal and malformed markers', () => {
    expect(parseWorkflowExecutionContext('[TRACE_WORKFLOW_RUN] nope')).toBeNull();
    expect(parseWorkflowExecutionContext('[TRACE_WORKFLOW_RUN] {"workflowId":"w","runId":"r","runDir":"/x/../etc","policy":"isolated-run-v1"}')).toBeNull();
  });

  it('restores the formal run from full history even when the transport window would omit it', () => {
    const marker = formatWorkflowExecutionContext({ workflowId: 'wf-1', runId: 'run-1', runDir: '/home/u/trace_lab_flows/wf/runs/run-1' });
    const messages = [
      { content: marker },
      ...Array.from({ length: 30 }, (_, index) => ({ content: `later message ${index}` })),
    ];
    expect(findLatestWorkflowExecutionContext(messages)?.runId).toBe('run-1');
  });

  it('validates a separately transported workflow context', () => {
    expect(normalizeWorkflowExecutionContext({
      workflowId: 'wf-2', runId: 'r2', runDir: '/home/u/trace_lab_flows/w/03_workspace/runs/r2/', policy: 'isolated-run-v1',
    })?.runDir).toBe('/home/u/trace_lab_flows/w/03_workspace/runs/r2');
    expect(normalizeWorkflowExecutionContext({
      workflowId: 'wf-2', runId: 'r2', runDir: '/home/u/trace_lab_flows/../etc', policy: 'isolated-run-v1',
    })).toBeNull();
  });
});

describe('workflow configure marker', () => {
  it('round trips a configure directive embedded in assistant text', () => {
    const line = formatWorkflowConfigureDirective({ workflowId: 'wf-rnaseq' });
    expect(parseWorkflowConfigureDirective(`我推荐用转录组流程，但还缺输入目录。\n${line}\n请在下方卡片里点选。`)).toEqual({
      workflowId: 'wf-rnaseq',
    });
  });

  it('rejects malformed and hostile directives', () => {
    expect(parseWorkflowConfigureDirective('[TRACE_WORKFLOW_CONFIGURE] nope')).toBeNull();
    expect(parseWorkflowConfigureDirective('[TRACE_WORKFLOW_CONFIGURE] {}')).toBeNull();
    expect(normalizeWorkflowConfigureDirective({ workflowId: `a\nb` })).toBeNull();
    expect(normalizeWorkflowConfigureDirective('wf-1')).toBeNull();
  });

  it('strips marker lines and keeps the readable remainder', () => {
    const line = formatWorkflowConfigureDirective({ workflowId: 'wf-1' });
    expect(stripWorkflowConfigureDirectives(`先确认参数。\n${line}\n选好后点确认运行。`)).toBe('先确认参数。\n选好后点确认运行。');
    expect(stripWorkflowConfigureDirectives(line)).toBe('');
  });

  it('does not confuse the run marker with the configure marker', () => {
    const runLine = formatWorkflowExecutionContext({ workflowId: 'wf-1', runId: 'r1', runDir: '/home/u/runs/r1' });
    expect(parseWorkflowConfigureDirective(runLine)).toBeNull();
    expect(parseWorkflowExecutionContext(formatWorkflowConfigureDirective({ workflowId: 'wf-1' }))).toBeNull();
  });
});

describe('workflow run detached marker', () => {
  it('round trips a detached runDir', () => {
    const line = formatWorkflowRunDetached('/home/u/trace_lab_flows/wf/03_workspace/runs/run-1');
    expect(parseWorkflowRunDetached(`note\n${line}`)).toBe('/home/u/trace_lab_flows/wf/03_workspace/runs/run-1');
    expect(parseWorkflowRunDetached('no marker')).toBeNull();
    expect(parseWorkflowRunDetached('[TRACE_WORKFLOW_RUN_DETACHED] nope')).toBeNull();
  });

  it('strips detached marker lines for rendering', () => {
    const line = formatWorkflowRunDetached('/home/u/runs/r1');
    expect(stripWorkflowRunDetachedMarkers(`${line}\n已退出流程执行模式。`)).toBe('已退出流程执行模式。');
    expect(stripWorkflowRunDetachedMarkers(line)).toBe('');
  });

  it('detached runs are skipped when restoring the latest workflow context', () => {
    const runDir = '/home/u/trace_lab_flows/wf/03_workspace/runs/run-1';
    const marker = formatWorkflowExecutionContext({ workflowId: 'wf-1', runId: 'run-1', runDir });
    const messages = [
      { content: marker },
      { content: '用户补充说明' },
      { content: `${formatWorkflowRunDetached(runDir)}\n已退出流程执行模式` },
    ];
    expect(findLatestWorkflowExecutionContext(messages)).toBeNull();
  });

  it('a detached marker for one runDir does not hide a different live run', () => {
    const dead = formatWorkflowExecutionContext({ workflowId: 'wf-1', runId: 'run-1', runDir: '/home/u/runs/dead' });
    const live = formatWorkflowExecutionContext({ workflowId: 'wf-2', runId: 'run-2', runDir: '/home/u/runs/live' });
    const messages = [
      { content: dead },
      { content: formatWorkflowRunDetached('/home/u/runs/dead') },
      { content: live },
    ];
    expect(findLatestWorkflowExecutionContext(messages)?.runId).toBe('run-2');
  });
});

describe('extractRunDirFromText（贴路径询问场景的绑定恢复，v0.4.31）', () => {
  it('从「路径+任务情况」的消息里提取 RUN 目录', () => {
    const text = '/public/home/yxli26/trace_lab_flows/DAP-seq-b66e50/03_workspace/runs/DAP-seq-b66e50-20260927-103232-4fe4任务情况';
    expect(extractRunDirFromText(text))
      .toBe('/public/home/yxli26/trace_lab_flows/DAP-seq-b66e50/03_workspace/runs/DAP-seq-b66e50-20260927-103232-4fe4');
  });

  it('路径带引号或换行前缀也能提取，普通目录不误判', () => {
    expect(extractRunDirFromText('看下"/home/u/trace_lab_flows/f/03_workspace/runs/r1" 的状态'))
      .toBe('/home/u/trace_lab_flows/f/03_workspace/runs/r1');
    expect(extractRunDirFromText('/public/home/u/data 里有什么')).toBeNull();
    expect(extractRunDirFromText('/home/u/trace_lab_flows/f/02_reference 是什么')).toBeNull();
    expect(extractRunDirFromText('')).toBeNull();
  });

  it('拒绝穿越与尾斜杠归一', () => {
    expect(extractRunDirFromText('/home/u/trace_lab_flows/f/03_workspace/runs/../runs/x')).toBeNull();
    expect(extractRunDirFromText('/home/u/trace_lab_flows/f/03_workspace/runs/r1/'))
      .toBe('/home/u/trace_lab_flows/f/03_workspace/runs/r1');
  });
});
