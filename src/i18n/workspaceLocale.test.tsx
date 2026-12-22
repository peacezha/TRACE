// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LanguageToggle, LocaleProvider, translateUiText } from './index';
import { projectDisplayName, taskDisplayName } from '../lab/displayNames';
import { safeConfirm } from '../services/safeConfirm';
import ResultTableExplorer from '../components/ResultTableExplorer';
import { humanizeValue, type ResultTable } from '../components/dataResultTables';

const en = (s: string) => translateUiText(s, 'en-US');

describe('workspace language boundaries', () => {
  beforeEach(() => {
    localStorage.setItem('trace_lab_language', 'en-US');
  });
  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('updates new hints and accessible names without editing filenames or notes', async () => {
    render(<LocaleProvider>
      <LanguageToggle />
      <img alt="任务名称" title="任务名称" aria-description="任务名称" data-tooltip="任务名称" />
      <textarea aria-label="任务名称" placeholder="任务名称" defaultValue="任务名称" />
      <section data-user-content="true" title="任务名称">任务名称</section>
    </LocaleProvider>);
    const img = screen.getByRole('img') as HTMLImageElement;
    const notes = screen.getByRole('textbox') as HTMLTextAreaElement;
    const protectedName = screen.getByText('任务名称', {selector:'section'});
    for (const attr of ['alt', 'title', 'aria-description', 'data-tooltip']) {
      expect(img.getAttribute(attr)).toBe('Task name');
    }
    expect(notes.placeholder).toBe('Task name');
    expect(notes.getAttribute('aria-label')).toBe('Task name');
    img.setAttribute('alt', '运行概览');
    await waitFor(() => expect(img.alt).toBe('Activity'));
    fireEvent.click(screen.getByRole('button', {name:'切换到中文'}));
    await waitFor(() => expect(img.alt).toBe('运行概览'));
    expect(notes.placeholder).toBe('任务名称');
    fireEvent.click(screen.getByRole('button', {name:'Switch to English'}));
    await waitFor(() => expect(notes.placeholder).toBe('Task name'));
    expect(protectedName.title).toBe('任务名称');
    expect(protectedName.textContent).toBe('任务名称');
    expect(notes.value).toBe('任务名称');
  });

  it('localizes synthetic titles and dynamic labels without persisting translated names', () => {
    expect(taskDisplayName('新的研究任务 · 分支', true)).toBe('New Research Task · Branch');
    expect(taskDisplayName('任务名称', true)).toBe('任务名称');
    expect(taskDisplayName('', true)).toBe('');
    const project = {id: 'quick', name: '默认项目'};
    expect(projectDisplayName(project, true)).toBe('Default Project');
    expect(projectDisplayName(project, false)).toBe('默认项目');
    expect(projectDisplayName({...project, id:'custom'}, true)).toBe('默认项目');
    expect(en('网络断开，正在自动恢复连接（第 2/5 次）')).toBe('Reconnecting (2/5)…');
    expect(en('（共 2 个对话待保存）')).toBe('(2 unsaved chats)');
    expect(en('下载 结果表.tsv')).toBe('Download 结果表.tsv');
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    expect(safeConfirm('删除任务 结果表')).toBe(false);
    expect(confirm).toHaveBeenCalledWith('Delete task 结果表');
  });

  it('translates nested result headers and controls, preserving original result cells', async () => {
    const table: ResultTable = {
      sourceKey: 'results', kind: 'records', columns: ['source.name', 'name', 'active'],
      rows: [{ 'source.name': 'A', name: '任务名称', active: true }, { 'source.name': 'B', name: 'B', active: false }],
    };
    render(<LocaleProvider>
      <LanguageToggle />
      <ResultTableExplorer table={table} full showSummary onExpand={vi.fn()} onOpenLink={vi.fn()} />
    </LocaleProvider>);
    expect(screen.getByRole('cell', {name:'任务名称'})).toBeTruthy();
    expect(screen.getByRole('cell', {name:'Yes'})).toBeTruthy();
    expect(screen.getByRole('table').textContent?.replace('任务名称','')).not.toMatch(/\p{Script=Han}/u);
    expect(humanizeValue([true,false], 0, en)).toBe('Yes · No');
    const search = screen.getByLabelText('Filter table rows');
    fireEvent.change(search, {target:{value:'Yes'}});
    expect(screen.queryByRole('cell', {name:'No'})).toBeNull();
    expect(document.body.textContent).toContain('Filtered 1 / 2');
    fireEvent.change(search, {target:{value:''}});
    fireEvent.click(screen.getByRole('button', {name:'切换到中文'}));
    await waitFor(() => expect(screen.getByRole('cell', {name:'是'})).toBeTruthy());
    expect(table.rows[0].name).toBe('任务名称');
  });
});
