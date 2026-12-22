// @vitest-environment jsdom
import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LabSidebar from './LabSidebar';
import LabPanels, { LabHeader } from './LabPanels';
import { LabProvider } from './store';
import { taskContextForResource } from './resourceContext';
vi.mock('../components/WorkbenchSidebar', () => ({ default: () => <div>资源目录</div> }));
vi.mock('../components/JobsPanel', () => ({ default: () => null }));
vi.mock('../components/DetectedFilesStrip', () => ({ default: () => null }));
vi.mock('../i18n', () => ({
  LanguageToggle: () => <button>切换语言</button>,
  useWorkflowLocale: () => 'zh-CN',
  useI18n: () => ({ isEnglish: false, locale: 'zh-CN', t: (s: string) => s }),
}));

function setup(extra: Record<string,unknown> = {}) {
  const props = {
    activeTab:'conversations' as const,onActiveTabChange:vi.fn(),connectedComputeCount:1,
    onOpenQQBotSettings:vi.fn(),onOpenUpdateCenter:vi.fn(),theme:'light' as const,onToggleTheme:vi.fn(),
    onLoadConversation:vi.fn(),onNewConversation:vi.fn(),onSelectWorkflow:vi.fn(),onManageWorkflows:vi.fn(),onSelectPath:vi.fn(),
    computeTargets:[{id:'local-workbench',kind:'local' as const,label:'本地计算',detail:''},{id:'cluster-a',kind:'cluster' as const,label:'research@cluster-a',detail:'SSH 已连接'}],
    activeComputeTargetId:'local-workbench',onSelectComputeTarget:vi.fn(),onAddCluster:vi.fn(),onOpenComputeBackend:vi.fn(),
    onOpenAiSettings:vi.fn(),onSaveTask:vi.fn().mockResolvedValue(undefined),...extra,
  };
  render(<LabProvider><LabSidebar {...props}/><LabHeader/></LabProvider>);
  return props;
}
describe('sidebar-first workspace',()=>{
 beforeEach(()=>{cleanup();localStorage.clear();});
 it('keeps named primary actions on the side and removes header actions',()=>{
  setup();
  const sidebar=screen.getByLabelText('工作台侧边栏');
  for(const name of ['新建任务','技能库','计算资源','文件存储','保存任务','设置与工具']) expect(sidebar.contains(screen.getByRole('button',{name,exact:true}))).toBe(true);
  const header=screen.getByRole('banner');expect(header.querySelector('button')).toBeNull();expect(header.querySelectorAll('select')).toHaveLength(1);
 });
 it('shows save failures and allows retry instead of reporting success',async()=>{
  const save=vi.fn().mockRejectedValueOnce(new Error('存储空间不足')).mockResolvedValueOnce(undefined);
  setup({onSaveTask:save});fireEvent.click(screen.getByRole('button',{name:'保存任务',exact:true}));
  await screen.findByText('存储空间不足');expect(save).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'保存任务',exact:true}));await screen.findByText('任务与对话已保存');expect(save).toHaveBeenCalledTimes(2);
 });
 it('adds an expanded skill from the library to the current conversation', async () => {
  const useSkill = vi.fn();
  const skill = { filename: 'example', source: 'system', name: '统计检查', description: '检查方法' };
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(
    url.startsWith('/api/skills/content') ? { content: '核对实际输出。' } : { skills: [skill] })));
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<LabProvider><LabPanels onCompute={vi.fn()} onFiles={vi.fn()} onUseSkill={useSkill} /></LabProvider>);
    fireEvent(window, new Event('lab-skills-open'));
    fireEvent.click(await screen.findByRole('button', { name: '统计检查' }));
    await screen.findByText('核对实际输出。');
    expect(fetchMock.mock.calls.some(([url]) => url.includes('source=system'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '用于当前对话' }));
    expect(useSkill).toHaveBeenCalledWith('system:example');
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally { vi.unstubAllGlobals(); }
 });
 it('opens AI settings through the sidebar tools',()=>{
  const props=setup();fireEvent.click(screen.getByRole('button',{name:'设置与工具',exact:true}));
  fireEvent.click(screen.getByRole('button',{name:/AI 服务设置/}));expect(props.onOpenAiSettings).toHaveBeenCalledOnce();expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('selects computation in the resource list independently from storage navigation',()=>{
  const props=setup({activeTab:'compute'});fireEvent.click(screen.getByRole('button',{name:/research@cluster-a/}));
  expect(props.onSelectComputeTarget).toHaveBeenCalledWith('cluster-a');
  fireEvent.click(screen.getByRole('button',{name:'文件存储',exact:true}));expect(props.onActiveTabChange).toHaveBeenCalledWith('files');expect(props.onSelectComputeTarget).toHaveBeenCalledTimes(1);
 });
 it('retains task text and file origins with a new resource execution context',()=>{
  const current={sessionId:'cluster-a',messages:[{role:'assistant' as const,content:'/results/report.html'}],conversationSummary:'Task A'};
  const moved=taskContextForResource(current);expect(moved.messages[0].content).toBe('/results/report.html');expect(moved.messages[0].resourceSessionId).toBe('cluster-a');expect(moved.conversationSummary).toBe('Task A');expect(moved.activeConversationId).toBeNull();
  const next=taskContextForResource({...moved,sessionId:'cluster-b'});expect(next.messages[0].resourceSessionId).toBe('cluster-a');expect(next.conversationContextId).not.toBe(moved.conversationContextId);expect(current.messages[0]).not.toHaveProperty('resourceSessionId');
 });
 it('supports inline task deletion with confirmation and keeps at least one task',()=>{
  setup();
  fireEvent.click(screen.getByRole('button',{name:'新建任务'}));
  const deleteButtons=screen.getAllByTitle('删除任务');
  expect(deleteButtons.length).toBe(2);
  fireEvent.click(deleteButtons[0]);
  fireEvent.click(screen.getByRole('button',{name:/^确认删除/}));
  expect(screen.getAllByTitle('删除任务')).toHaveLength(1);
 });
 it('filters skills by category pills inside the skills modal',async()=>{
  const skills=[
    {filename:'scientific-visualization/volcano.md',source:'system',name:'火山图绘制',description:'matplotlib plotting'},
    {filename:'bio/deseq2.md',source:'system',name:'DESeq2 差异分析',description:'RNA-seq'},
  ];
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({skills}))));
  try{
    render(<LabProvider><LabPanels onCompute={vi.fn()} onFiles={vi.fn()}/></LabProvider>);
    fireEvent(window,new Event('lab-skills-open'));
    await screen.findByRole('button',{name:'火山图绘制'});
    expect(screen.getByRole('button',{name:'DESeq2 差异分析'})).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:/科研绘图/}));
    expect(screen.getByRole('button',{name:'火山图绘制'})).toBeInTheDocument();
    expect(screen.queryByRole('button',{name:'DESeq2 差异分析'})).toBeNull();
  }finally{vi.unstubAllGlobals();}
 });
 it('shows view-aware header controls and back button on non-chat views',()=>{
  const onBack=vi.fn();
  const onOpenAi=vi.fn();
  render(<LabProvider><LabHeader workspaceView="webapis" aiModelLabel="deepseek-v4-pro" aiConfigured onOpenAiSettings={onOpenAi} onBackToChat={onBack}/></LabProvider>);
  expect(screen.getByText('公共生信数据库')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:/返回任务/}));
  expect(onBack).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button',{name:'deepseek-v4-pro'}));
  expect(onOpenAi).toHaveBeenCalledOnce();
 });
});
