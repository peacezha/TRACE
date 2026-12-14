import { describe, expect, it } from 'vitest';
import { createStreamTurnBuffer } from './streamThoughtBuffer';

describe('createStreamTurnBuffer', () => {
  it('inserts paragraph break across tool boundaries so Markdown headings never glue onto prior text', () => {
    const buf = createStreamTurnBuffer();
    buf.appendContent('我先查一下调度器和产出目录的真实状态，再告诉你。');
    buf.markToolBoundary();
    buf.appendContent('## 现状结论\n\n全部核实完成。');

    expect(buf.getContent()).toBe('我先查一下调度器和产出目录的真实状态，再告诉你。\n\n## 现状结论\n\n全部核实完成。');
  });

  it('splits reasoning into distinct steps by explicit step id or tool boundaries', () => {
    const buf = createStreamTurnBuffer();
    buf.appendReasoning('第一步：先查作业队列', 1);
    buf.appendReasoning('与日志目录。', 1);
    buf.markToolBoundary();
    buf.appendReasoning('第二步：发现 smp2 无权限，改用 high。', 2);

    expect(buf.getThoughtSteps()).toEqual([
      { step: 1, content: '第一步：先查作业队列与日志目录。' },
      { step: 2, content: '第二步：发现 smp2 无权限，改用 high。' },
    ]);
  });

  it('splits unnumbered reasoning chunks across tool/step boundaries automatically', () => {
    const buf = createStreamTurnBuffer();
    buf.appendReasoning('检查脚本语法');
    buf.markToolBoundary();
    buf.appendReasoning('重新提交作业');

    expect(buf.getThoughtSteps()).toEqual([
      { step: 1, content: '检查脚本语法' },
      { step: 2, content: '重新提交作业' },
    ]);
  });
});
