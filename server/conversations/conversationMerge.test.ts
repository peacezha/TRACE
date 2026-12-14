import { describe, expect, it } from 'vitest';
import { mergeConversationMessagesForSave } from './conversationMerge';
import type { AIMessage } from '../ai/types';

describe('mergeConversationMessagesForSave', () => {
  it('preserves server-appended background reply against a stale shorter PUT snapshot', () => {
    const existing: AIMessage[] = [
      { role: 'user', content: '分析这批 Ribo-seq 数据' },
      { role: 'system', content: '[Agent step 1]' },
      { role: 'assistant', content: '已完成分析，结果在 /data/results。' },
    ];
    const staleIncoming: AIMessage[] = [
      { role: 'user', content: '分析这批 Ribo-seq 数据' },
      { role: 'system', content: '[Agent step 1]' },
    ];
    const merged = mergeConversationMessagesForSave(existing, staleIncoming);
    expect(merged.mergedFromServer).toBe(true);
    expect(merged.messages).toEqual(existing);
  });

  it('preserves server-appended reply even when incoming ends with a partial streaming prefix', () => {
    const existing: AIMessage[] = [
      { role: 'user', content: '检查目录' },
      { role: 'assistant', content: '目录下共有 12 个文件，总计 2.9 GB。' },
      { role: 'system', content: '[AI 已在后台完成]' },
    ];
    const staleStreaming: AIMessage[] = [
      { role: 'user', content: '检查目录' },
      { role: 'assistant', content: '目录下共有 12' },
    ];
    const merged = mergeConversationMessagesForSave(existing, staleStreaming);
    expect(merged.mergedFromServer).toBe(true);
    expect(merged.messages).toEqual(existing);
  });

  it('honors explicit truncation when allowTruncate=true', () => {
    const existing: AIMessage[] = [
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'reply 1' },
      { role: 'user', content: 'turn 2' },
      { role: 'assistant', content: 'reply 2' },
    ];
    const forked: AIMessage[] = [
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'reply 1' },
    ];
    const merged = mergeConversationMessagesForSave(existing, forked, { allowTruncate: true });
    expect(merged.mergedFromServer).toBe(false);
    expect(merged.messages).toEqual(forked);
  });

  it('saves normal longer incoming snapshots directly', () => {
    const existing: AIMessage[] = [{ role: 'user', content: 'turn 1' }];
    const incoming: AIMessage[] = [
      { role: 'user', content: 'turn 1' },
      { role: 'assistant', content: 'reply 1' },
    ];
    const merged = mergeConversationMessagesForSave(existing, incoming);
    expect(merged.mergedFromServer).toBe(false);
    expect(merged.messages).toEqual(incoming);
  });
});
