// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultClusterJobConfig, formatClusterJobConfigSummary } from '../../shared/clusterJobConfig';
import { LanguageToggle, LocaleProvider, translateUiText } from '../i18n';
import ConflictDialog from '../features/file-transfer/ConflictDialog';
import { MarkdownPreview, SheetPreview } from '../features/file-transfer/previewRenderers';
import ClusterConsole from './ClusterConsole';
import ClusterJobConfigEditor from './ClusterJobConfigEditor';
import CommandSuggest from './CommandSuggest';
import { searchCommands, suggestByContext } from '../services/commandIndex';

afterEach(() => {
  cleanup();
  localStorage.removeItem('trace_lab_language');
  vi.restoreAllMocks();
});

describe('Compute and transfer language switching', () => {
  it('translates the local command index and history without changing the completion', ({ onTestFinished }) => {
    // jsdom does not implement scrolling.
    const original = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = vi.fn();
    onTestFinished(() => {
      if (original) HTMLElement.prototype.scrollIntoView = original;
      else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
    });
    const onAccept = vi.fn();
    const suggestions = [
      searchCommands('ls -la')[0], suggestByContext('bsub -q')[0],
      { completion: '保存', explanation: '历史（用过 3 次）' },
    ];
    render(<LocaleProvider>
      <LanguageToggle />
      <CommandSuggest suggestions={suggestions} cursorPixelX={0} cursorPixelY={0}
        lineHeight={18} charWidth={8} containerRef={{ current: null }}
        onAccept={onAccept} onDismiss={vi.fn()} />
    </LocaleProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(screen.getByText('List file details, including hidden files')).toBeInTheDocument();
    expect(screen.getByText('Queue name')).toBeInTheDocument();
    fireEvent.click(screen.getByText('History (used 3 times)'));
    expect(onAccept).toHaveBeenCalledWith('保存');
    fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
    expect(screen.getByText('队列名')).toBeInTheDocument();
  });

  it('translates job controls and generated comments without editing user commands', () => {
    localStorage.setItem('trace_lab_language', 'en-US');
    const config = {
      ...createDefaultClusterJobConfig(), scheduler: 'none' as const,
      cores: 4, envInit: 'echo 保存 # 默认并发线程', workDir: '/目录/保存',
    };
    const { container } = render(<LocaleProvider>
      <LanguageToggle />
      <ClusterJobConfigEditor value={config} onChange={vi.fn()} />
    </LocaleProvider>);
    expect(screen.getByRole('combobox', { name: 'Cluster job scheduler' })).toHaveValue('none');
    expect(screen.getByPlaceholderText(/^Example:/)).toHaveValue(config.envInit);
    const preview = container.querySelector('pre');
    expect(preview).toHaveTextContent('Default thread limit');
    expect(preview).toHaveTextContent(config.envInit);
    expect(preview).toHaveTextContent(config.workDir);
    expect(formatClusterJobConfigSummary({ ...config, scheduler: 'slurm', queue: '保存' }, undefined, 'en-US'))
      .toContain('Slurm · Partition 保存 · 4 cores');
    fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
    expect(screen.getByRole('combobox', { name: '集群任务调度系统' })).toHaveValue('none');
    expect(preview).toHaveTextContent('长任务后台执行');
    expect(screen.getByPlaceholderText(/^如:/)).toHaveValue(config.envInit);
  });

  it('keeps paths, sheet values and Markdown intact across language changes', () => {
    render(<LocaleProvider>
      <LanguageToggle />
      <ConflictDialog conflict={{
        taskId: 'a', sourcePath: '保存', targetPath: '/数据/保存', existingKind: 'file',
        existingSize: 1024, existingModifiedAt: 1, totalConflicts: 3, conflictIndex: 2,
      }} onResolve={vi.fn()} onClose={vi.fn()} />
      <MarkdownPreview text="保存" />
      <SheetPreview text={'保存,上传\n1,2'} />
    </LocaleProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(screen.getByText('Conflict 2 of 3')).toBeInTheDocument();
    expect(screen.getByText('File (1.0 KB)')).toBeInTheDocument();
    expect(screen.getAllByText('保存')).toHaveLength(3);
    expect(screen.getByTitle('/数据/保存')).toHaveTextContent('/数据/保存');
    fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
    expect(screen.getByText('第 2 / 3 个重名项')).toBeInTheDocument();
    expect(screen.getAllByText('保存')).toHaveLength(3);
  });

  it('uses the active language in the native disconnect prompt', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const close = vi.fn();
    render(<LocaleProvider>
      <LanguageToggle />
      <ClusterConsole tabs={[{ id: 'a', label: '保存' }]} activeId="a" hasCluster
        onSelectTab={vi.fn()} onReorderTabs={vi.fn()} onCloseTab={close}
        onAddCluster={vi.fn()} terminalContent={null} jobsContent={null} jobsOpen={false}
        onToggleJobs={vi.fn()} onOpenFileTransfer={vi.fn()} onOpenBackend={vi.fn()} />
    </LocaleProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
    expect(screen.getByText('保存')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('cluster-console-disconnect-btn'));
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Disconnect and remove “保存”'));
    expect(close).not.toHaveBeenCalled();
  });

  it('translates complete status messages and leaves unrelated text unchanged', () => {
    expect(translateUiText('已加入队列 3 项，跳过 2 个同名文件', 'en-US')).toBe('Queued: 3 · Duplicates skipped: 2');
    expect(translateUiText('网络连接波动，正在自动恢复集群连接（第 2/5 次尝试）…', 'en-US')).toContain('attempt 2/5');
    expect(translateUiText('源文件已变化：/数据/保存', 'en-US')).toBe('Source file changed: /数据/保存');
    expect(translateUiText('echo 已加入队列 3 项', 'en-US')).toBe('echo 已加入队列 3 项');
  });
});
