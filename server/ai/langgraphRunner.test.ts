import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatOpenAI } from '@langchain/openai';

// 直接打桩模型的 invoke：供应商立即报错，且不走网络重试，错误路径确定可测。
vi.spyOn(ChatOpenAI.prototype, 'invoke').mockRejectedValue(new Error('provider down'));

import { runLangGraphAgent } from './langgraphRunner';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('langgraphRunner', () => {
  it('模型调用失败时通过 onErr 收尾而不是抛出未捕获异常', async () => {
    const onErr = vi.fn();
    const onDone = vi.fn();
    await runLangGraphAgent(
      {
        sid: 'test',
        profile: { provider: 'openai', model: 'gpt-test', apiKey: 'test', baseUrl: 'http://127.0.0.1:1/v1' },
        run: vi.fn().mockResolvedValue(''),
      } as never,
      {
        onText: vi.fn(), onReason: vi.fn(), onToolCall: vi.fn(), onToolResult: vi.fn(),
        onStep: vi.fn(), onAsk: vi.fn(), onErr, onDone, sig: () => undefined,
      },
      [{ role: 'user', content: '你好' }],
    );
    expect(onErr).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  }, 30_000);

  it('正式流程上下文存在时仍可由调用方选择原生引擎（本引擎不处理 workflowRun）', () => {
    const fs = require('node:fs');
    const source = fs.readFileSync(require('node:path').join(__dirname, '..', '..', 'server.ts'), 'utf-8');
    expect(source).toContain("agentConfig?.engine === 'langgraph' && !workflowRunContext");
  });
});
