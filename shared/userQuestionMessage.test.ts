import { describe, expect, it } from 'vitest';
import { formatUserQuestionMessage, readUserQuestionMessage } from './userQuestionMessage';
describe('persisted question context', () => {
  it('retains diagnosis and real options after the live card closes', () => {
    const question='已核实：同一样本被调度多次。修复范围仅为去重。\n\n选择恢复方式。';
    const text=formatUserQuestionMessage(question,[{label:'仅修复脚本',description:'保留现有作业和结果。'},{label:'停止异常作业后重跑',description:'仅处理已核实的异常作业。'}]);
    expect(text).toContain('已核实');expect(text).toContain('1. 仅修复脚本');expect(text).toContain('保留现有作业和结果。');
    expect(readUserQuestionMessage(text)).toBe(question);
    expect(readUserQuestionMessage('❓ 选择参考版本')).toBe('选择参考版本');
  });
  it('does not invent choices for missing input or lose option descriptions', () => {
    const text=formatUserQuestionMessage('Enter the input path.',[],true);
    expect(text).not.toContain('Available actions:');expect(readUserQuestionMessage(text)).toBe('Enter the input path.');
    expect(formatUserQuestionMessage('Choose.', ['A','B'],true,[{label:'A',description:'Keep outputs'}])).toContain('Keep outputs');
  });
});
