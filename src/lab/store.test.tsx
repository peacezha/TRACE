// @vitest-environment jsdom
import {beforeEach,describe,it,expect} from 'vitest';
import {initialState,readState,createTask,STORAGE_KEY} from './store';
describe('independent Lab workspace',()=>{
 beforeEach(()=>localStorage.clear());
 it('starts with its own schema and never imports TRACE settings',()=>{
  localStorage.setItem('trace_workspace',JSON.stringify({tasks:[{title:'Old private task'}]}));
  const s=readState();expect(s.schema).toBe('trace-lab/1');expect(s.tasks).toHaveLength(1);expect(s.tasks[0].title).not.toBe('Old private task');
 });
 it('restores task-specific notes, todos and conversation context',()=>{
  const s=initialState();const second=createTask('quick','Second');s.tasks[0].notes='First task note';second.notes='Second task note';second.todos=[{id:'step',text:'QC',done:true}];second.snapshot={messages:[{role:'user',content:'My research'}],sessionId:'local-workbench',activeConversationId:'saved-1',conversationContextId:'ctx-2',conversationSummary:''};s.tasks.push(second);s.taskId=second.id;
  localStorage.setItem(STORAGE_KEY,JSON.stringify(s));const loaded=readState();expect(loaded.tasks[0].notes).toBe('First task note');expect(loaded.tasks[1].notes).toBe('Second task note');expect(loaded.tasks[1].snapshot?.messages[0].content).toBe('My research');expect(loaded.taskId).toBe(second.id);
 });
 it('does not accept a legacy schema or an invalid selected task',()=>{
  const s=initialState();localStorage.setItem(STORAGE_KEY,JSON.stringify({...s,schema:'trace/0.5'}));expect(readState().schema).toBe('trace-lab/1');localStorage.setItem(STORAGE_KEY,JSON.stringify({...s,taskId:'missing'}));expect(readState().tasks.some(t=>t.id==='missing')).toBe(false);
 });
 it('recovers from corrupt storage and gives tasks distinct identifiers',()=>{
  localStorage.setItem(STORAGE_KEY,'{invalid');expect(readState().tasks.length).toBe(1);expect(createTask('a').id).not.toBe(createTask('a').id);
 });
});
