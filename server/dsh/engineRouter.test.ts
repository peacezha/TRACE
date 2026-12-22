import { describe, expect, it } from 'vitest';
import { selectAgentEngine, selectDshEngine } from './engineRouter';

describe('selectDshEngine', () => {
  it('routes plain agent mode with a supported provider to the native engine by default', () => {
    expect(selectDshEngine({ mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'default (native engine since v0.4.57)' });
  });

  it('lets env=legacy veto everything', () => {
    expect(selectDshEngine({ envEngine: 'legacy', mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'env override' });
  });

  it('routes workflow run contexts to legacy even with env=dsh', () => {
    expect(selectDshEngine({ envEngine: 'dsh', mode: 'agent', hasWorkflowRunContext: true, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'workflow run context' });
  });

  it('routes every non-DeepSeek provider to legacy even with env=dsh', () => {
    for (const provider of ['gemini', 'openai', 'grok', 'moonshot', 'custom-openai']) {
      expect(selectDshEngine({ envEngine: 'dsh', mode: 'agent', hasWorkflowRunContext: false, provider }))
        .toEqual({ engine: 'legacy', reason: 'provider not supported by dsh' });
    }
  });

  it('routes non-agent modes to legacy', () => {
    for (const mode of ['chat', 'analysis', 'autocomplete']) {
      expect(selectDshEngine({ mode, hasWorkflowRunContext: false, provider: 'deepseek' }))
        .toEqual({ engine: 'legacy', reason: 'non-agent mode' });
    }
    expect(selectDshEngine({ envEngine: 'dsh', mode: 'chat', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'non-agent mode' });
  });

  it('honors env=dsh when no other rule forces legacy', () => {
    expect(selectDshEngine({ envEngine: 'dsh', mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'dsh', reason: 'env override' });
  });

  it('lets the user select native or dsh for compatible agent requests', () => {
    expect(selectDshEngine({ requestedEngine: 'native', mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'user selected native' });
    expect(selectDshEngine({ requestedEngine: 'dsh', mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'dsh', reason: 'user selected dsh' });
    expect(selectDshEngine({ requestedEngine: 'dsh', needsStructuredPlan: true, mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'structured plan review' });
  });

  it('still routes auto/env large structured plans to native when user did not explicitly select dsh', () => {
    expect(selectDshEngine({ envEngine: 'dsh', needsStructuredPlan: true, mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'structured plan review' });
  });

  it('keeps structured workflows on the native engine even when dsh is selected', () => {
    expect(selectDshEngine({ requestedEngine: 'dsh', mode: 'agent', hasWorkflowRunContext: true, provider: 'deepseek' }))
      .toEqual({ engine: 'legacy', reason: 'workflow run context' });
  });

  it('applies env=legacy before the other constraints', () => {
    expect(selectDshEngine({ envEngine: 'legacy', mode: 'chat', hasWorkflowRunContext: true, provider: 'gemini' }))
      .toEqual({ engine: 'legacy', reason: 'env override' });
  });
});

describe('turn capability routing', () => {
  const base = {
    mode: 'agent', hasWorkflowRunContext: false, provider: 'deepseek',
    connected: true, nativeOnly: false,
  };
  it.each(['dsh', 'langgraph'])('keeps active reviews and multi-stage work on native for %s', requestedEngine => {
    const choose = (opts = {}) => selectAgentEngine({ ...base, requestedEngine, ...opts }).engine;
    expect(choose()).toBe(requestedEngine);
    expect(choose({ connected: false })).toBe('native');
    expect(choose({ needsStructuredPlan: true })).toBe('native');
    expect(choose({ resumePlan: { steps: [{ status: 'waiting' }] } })).toBe('native');
    expect(choose({ resumePlan: { steps: [{ status: 'done' }] } })).toBe(requestedEngine);
    expect(choose({ planReview: 'always' })).toBe('native');
    expect(choose({ nativeOnly: true })).toBe('native');
  });
  it('honors explicit LangGraph before an environment preference for DSH', () => {
    expect(selectAgentEngine({ ...base, envEngine: 'dsh', requestedEngine: 'langgraph' }).engine).toBe('langgraph');
  });
  it('keeps team DeepSeek on desktop transports even when DSH is forced', () => {
    const team = { ...base, usesTeamDeepSeek: true };
    expect(selectAgentEngine({ ...team, requestedEngine: 'dsh' }).engine).toBe('native');
    expect(selectAgentEngine({ ...team, envEngine: 'dsh' }).engine).toBe('native');
    expect(selectAgentEngine({ ...team, requestedEngine: 'native', envEngine: 'dsh' }).engine).toBe('native');
    expect(selectAgentEngine({ ...team, requestedEngine: 'langgraph', envEngine: 'dsh' }).engine).toBe('langgraph');
    expect(selectAgentEngine({ ...base, usesTeamDeepSeek: false, requestedEngine: 'dsh' }).engine).toBe('dsh');
  });
});
