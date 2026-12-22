// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LocalModelStatus } from '../types/desktop';
import LocalModelsPanel from './LocalModelsPanel';

const model = 'lfm3:1.7b';
const smallest = 'bonsai-2:2b';
const item = { name: model, size: 1.1e9 };
const props = { english: false, activeModel: '', disabled: false, onUse: vi.fn() };
const uninstalled = {
  installed: false, online: false, version: undefined, autoInstall: true, managed: true,
  canChooseFolder: true, runtimeBytes: 1770695005,
};

function mockDesktop(initial: Partial<LocalModelStatus> = {}) {
  const state: LocalModelStatus = {
    installed: true, online: true, version: '0.40.22', models: [], memoryBytes: 32 * 2 ** 30,
    modelsDir: 'C:\\Models', freeBytes: 14e9, ...initial,
  };
  const api = {
    status: vi.fn(async () => ({ ...state })),
    openInstaller: vi.fn(async () => {}),
    start: vi.fn(async () => {}),
    chooseFolder: vi.fn(async () => {}),
    pull: vi.fn(),
    cancel: vi.fn(async () => {}),
    check: vi.fn(),
  };
  vi.stubGlobal('traceDesktop', { localModels: api });
  return { api, state };
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}

function card(name: string) {
  return within(screen.getByRole('article', { name }));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
  props.onUse.mockReset();
});

describe('LocalModelsPanel', () => {
  it('stays hidden without the desktop bridge', () => {
    const { container } = render(<LocalModelsPanel {...props} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('offers the six presets before Ollama is installed and delegates setup and activation to onUse once', async () => {
    const { api } = mockDesktop(uninstalled);
    render(<LocalModelsPanel {...props} />);
    const cards = await screen.findAllByRole('article');
    expect(cards.map(el => el.dataset.model)).toEqual([
      model, smallest, 'qwen3.5:0.8b', 'bonsai-2:4b', 'bonsai-2:9b', 'qwen3.5:4b',
    ]);
    expect(cards[0]).toHaveTextContent(/推荐.*1\.1 GB.*中文问答与工具调用/);
    expect(cards[1]).toHaveTextContent(/体积最小.*911 MB/);
    expect(cards[2]).toHaveTextContent('1.3 GB');
    expect(cards[3]).toHaveTextContent('1.6 GB');
    expect(cards[4]).toHaveTextContent('3.2 GB');
    expect(cards[5]).toHaveTextContent('3.3 GB');
    expect(screen.getByText(/额外下载 Ollama/)).toHaveTextContent(/1.77 GB.*4.3 GB/);
    expect(screen.getAllByRole('button', { name: '安装并使用' })).toHaveLength(6);
    expect(props.onUse).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(card('qwen3.5:4b').getByRole('button', { name: '安装并使用' })));
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith('qwen3.5:4b');
    expect(api.openInstaller).not.toHaveBeenCalled();
    expect(api.start).not.toHaveBeenCalled();
    expect(api.pull).not.toHaveBeenCalled();
    expect(api.check).not.toHaveBeenCalled();
  });

  it('updates drive information and per-model space warnings after choosing a folder', async () => {
    const { api, state } = mockDesktop({ ...uninstalled, freeBytes: 1e9 });
    render(<LocalModelsPanel {...props} english />);
    await screen.findByText('Change folder');
    expect(screen.getByText(/1\.0 GB free/)).toHaveTextContent('32 GiB RAM');
    expect(screen.getByText(/Model folder ·/)).toHaveTextContent(state.modelsDir);
    expect(screen.queryByText(/OLLAMA_MODELS/)).toBeNull();
    expect(card(model).getByText('Recommended')).toBeVisible();
    expect(card(model).getByText(/Space may be tight/)).toBeVisible();
    expect(card(smallest).getByText('Smallest')).toBeVisible();
    expect(card(smallest).queryByText(/Space may be tight/)).toBeNull();
    api.chooseFolder.mockImplementationOnce(async () => { state.modelsDir = 'D:\\Models'; state.freeBytes = 25e9; });
    click('Change folder');
    expect(await screen.findByText(/25.0 GB free/)).toBeVisible();
    expect(screen.getByText(/Model folder ·/)).toHaveTextContent('D:\\Models');
    expect(screen.queryByText(/Space may be tight/)).toBeNull();
    expect(api.chooseFolder).toHaveBeenCalledOnce();
    expect(props.onUse).not.toHaveBeenCalled();
  });

  it('offers an update only for incompatible downloads and rechecks the version on refresh', async () => {
    const previous = 'qwen3.5:9b';
    const { api, state } = mockDesktop({ version: '0.40.9', models: [{ name: previous, size: 6.6e9 }] });
    render(<LocalModelsPanel {...props} />);
    await screen.findByText('其他已安装模型');
    expect(card(model).getByText('需要 Ollama 0.40.13 或更高版本')).toBeVisible();
    expect(card(smallest).getByRole('button', { name: '安装并使用' })).toBeEnabled();
    expect(card(previous).getByRole('button', { name: '使用模型' })).toBeEnabled();
    await act(async () => fireEvent.click(card(model).getByRole('button', { name: '更新 Ollama' })));
    expect(api.openInstaller).toHaveBeenCalledOnce();
    expect(props.onUse).not.toHaveBeenCalled();
    state.version = '0.40.13';
    click('刷新 Ollama 状态');
    expect(await card(model).findByRole('button', { name: '安装并使用' })).toBeEnabled();
    expect(card(model).queryByText(/需要 Ollama/)).toBeNull();
  });

  it('keeps the official installer fallback and enables presets for a stopped service', async () => {
    const { api, state } = mockDesktop({ installed: false, online: false, version: undefined });
    render(<LocalModelsPanel {...props} />);
    await screen.findByText('前往官网下载');
    expect(card(model).getByRole('button')).toBeDisabled();
    expect(screen.queryByText('更换目录')).toBeNull();
    fireEvent.click(screen.getByText('如何更换模型目录'));
    expect(screen.getByText(/OLLAMA_MODELS/)).toBeVisible();
    await act(async () => click('前往官网下载'));
    expect(api.openInstaller).toHaveBeenCalledOnce();
    state.installed = true;
    click('刷新 Ollama 状态');
    await screen.findByText('启动 Ollama');
    await act(async () => fireEvent.click(card(model).getByRole('button', { name: '安装并使用' })));
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith(model);
    expect(api.start).not.toHaveBeenCalled();
    api.start.mockImplementationOnce(async () => { state.online = true; state.models = [item]; });
    click('启动 Ollama');
    expect(await screen.findByRole('button', { name: '使用模型' })).toBeEnabled();
    expect(api.start).toHaveBeenCalledOnce();
  });

  it('shows installed presets once, preserves other installed models and disables the active model', async () => {
    const custom = 'my-model:latest';
    const { api } = mockDesktop({ models: [item, { name: custom, size: 5e9 }], freeBytes: 0 });
    const view = render(<LocalModelsPanel {...props} activeModel={model} />);
    expect(await screen.findAllByRole('article')).toHaveLength(7);
    expect(card(model).getByRole('button', { name: '使用中' })).toBeDisabled();
    expect(card(model).queryByText(/剩余空间/)).toBeNull();
    expect(card(custom).getByText('5.0 GB')).toBeVisible();
    await act(async () => click('使用模型'));
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith(custom);
    expect(api.check).not.toHaveBeenCalled();
    view.rerender(<LocalModelsPanel {...props} activeModel={custom} disabled />);
    expect(card(custom).getByRole('button', { name: '使用中' })).toBeDisabled();
    expect(card(model).getByRole('button', { name: '使用模型' })).toBeDisabled();
    expect(card(smallest).getByRole('button')).toBeDisabled();
  });

  it('recognizes installed aliases without offering a second download', async () => {
    mockDesktop({ version: '0.40.9', models: [
      { ...item, name: 'registry.ollama.ai/library/LFM3:1.7B' }, { name: 'mine:latest', size: 1e9 },
    ] });
    render(<LocalModelsPanel {...props} activeModel="Mine" english />);
    expect(await screen.findAllByRole('article')).toHaveLength(7);
    expect(card(model).getByRole('button', { name: 'Use model' })).toBeEnabled();
    expect(card('mine:latest').getByRole('button', { name: 'In use' })).toBeDisabled();
    await act(async () => click('Use model'));
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith(model);
  });

  it('keeps activation in flight across drawer unmount and resumes observation on reopen', async () => {
    const { api, state } = mockDesktop(uninstalled);
    let finish: () => void;
    props.onUse.mockImplementationOnce(name => new Promise<void>(resolve => {
      finish = resolve;
      state.progress = { model: name, status: 'runtime-download', completed: 500e6, total: 1e9 };
    }));
    const view = render(<LocalModelsPanel {...props} />);
    await screen.findByText(model);
    fireEvent.click(card(model).getByRole('button'));
    expect(card(smallest).getByRole('button')).toBeDisabled();
    expect(await screen.findByText(/正在下载 Ollama/)).toBeVisible();
    expect(screen.getByText(/Ollama.*500 MB.*50%/)).toBeVisible();
    expect(screen.getByText(/可关闭设置/)).toBeVisible();
    view.unmount();
    state.progress = { model, status: 'loading' };
    const next = render(<LocalModelsPanel {...props} disabled />);
    expect(await screen.findByText(/正在加载模型/)).toBeVisible();
    expect(screen.getByRole('button', { name: '取消安装' })).toBeEnabled();
    expect(api.cancel).not.toHaveBeenCalled();
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith(model);
    state.progress = undefined;
    state.models = [item];
    state.online = state.installed = true;
    await act(async () => finish());
    next.rerender(<LocalModelsPanel {...props} activeModel={model} />);
    click('刷新 Ollama 状态');
    expect(await screen.findByRole('button', { name: '使用中' })).toBeDisabled();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('retries status and installation failures without changing the active model', async () => {
    const { api } = mockDesktop({ models: [item] });
    api.status.mockRejectedValueOnce(new Error('Service unavailable'));
    props.onUse.mockRejectedValueOnce(new Error("Error invoking remote method 'local:install': Error: Download failed"));
    render(<LocalModelsPanel {...props} english activeModel={model} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Service unavailable');
    click('Refresh Ollama status');
    await screen.findByText(smallest);
    fireEvent.click(card(smallest).getByRole('button', { name: 'Install and use' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/^bonsai-2:2b · Download failed$/);
    expect(card(model).getByRole('button', { name: 'In use' })).toBeDisabled();
    await act(async () => click('Retry'));
    expect(props.onUse.mock.calls).toEqual([[smallest], [smallest]]);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('allows retry after a background load failure even when the saved model is now on disk', async () => {
    mockDesktop({ models: [item] });
    render(<LocalModelsPanel {...props} activeModel={model}
      installState={{ model, phase: 'failed', message: '模型未能加载' }} />);
    expect(screen.getByRole('alert')).toHaveTextContent('模型未能加载');
    const retry = await screen.findByRole('button', { name: '重试' });
    expect(retry).toBeEnabled();
    await act(async () => fireEvent.click(retry));
    expect(props.onUse).toHaveBeenCalledExactlyOnceWith(model);
  });

  it('shows activation after the desktop task ends and reports a chat-only result', async () => {
    mockDesktop({ models: [item] });
    const view = render(<LocalModelsPanel {...props} disabled
      installState={{ model, phase: 'installing', message: '正在安装' }} />);
    expect(await screen.findByText(/正在启用模型/)).toBeVisible();
    expect(screen.queryByRole('button', { name: '取消安装' })).toBeNull();
    view.rerender(<LocalModelsPanel {...props} activeModel={model}
      installState={{ model, phase: 'active', message: '已启用，仅支持对话' }} />);
    expect(await screen.findByText(/已启用，仅支持对话/)).toBeVisible();
    expect(card(model).getByRole('button', { name: '使用中' })).toBeDisabled();
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('reports layer progress and cancels a pending installation without treating it as an error', async () => {
    const { api, state } = mockDesktop();
    props.onUse.mockImplementationOnce(name => new Promise((_, reject) => {
      state.progress = { model: name, status: 'pulling abcdef', completed: 1e9, total: 4e9 };
      api.cancel.mockImplementationOnce(async () => {
        state.progress = undefined;
        reject(new Error('已取消模型下载'));
      });
    }));
    render(<LocalModelsPanel {...props} />);
    await screen.findByText(model);
    fireEvent.click(card(model).getByRole('button'));
    expect(await screen.findByText(/当前分片.*25%/)).toBeVisible();
    expect(screen.getByRole('progressbar')).toHaveAttribute('max', '4000000000');
    click('取消安装');
    await screen.findByText('已取消安装。');
    expect(api.cancel).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(card(model).getByRole('button', { name: '安装并使用' })).toBeEnabled());
  });

  it.each([
    ['preparing', 'Preparing installation'], ['runtime-download', 'Downloading Ollama'],
    ['runtime-verify', 'Verifying Ollama'], ['runtime-extract', 'Extracting Ollama'],
    ['starting', 'Starting Ollama'], ['loading', 'Loading model'],
  ])('shows the %s stage while disabling folder changes and duplicate installs', async (status, label) => {
    mockDesktop({ ...uninstalled, progress: { model, status } });
    render(<LocalModelsPanel {...props} english />);
    expect(await screen.findByRole('status')).toHaveTextContent(`${model} · ${label}`);
    expect(screen.getByRole('progressbar')).not.toHaveAttribute('value');
    expect(screen.getByRole('button', { name: 'Change folder' })).toBeDisabled();
    expect(card('bonsai-2:9b').getByRole('button')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel installation' })).toBeEnabled();
    expect(props.onUse).not.toHaveBeenCalled();
  });

  it('only polls while visible and does not cancel a background task at unmount', async () => {
    vi.useFakeTimers();
    const { api, state } = mockDesktop({ progress: { model, status: 'verifying sha256 digest' } });
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const view = render(<LocalModelsPanel {...props} english />);
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(screen.getByText(/Verifying files/)).toBeVisible();
    const calls = api.status.mock.calls.length;
    hidden.mockReturnValue(true);
    fireEvent(document, new Event('visibilitychange'));
    await act(async () => vi.advanceTimersByTimeAsync(6000));
    expect(api.status).toHaveBeenCalledTimes(calls);
    state.progress = undefined;
    state.models = [item];
    hidden.mockReturnValue(false);
    await act(async () => { fireEvent(document, new Event('visibilitychange')); });
    expect(screen.getByRole('button', { name: 'Use model' })).toBeEnabled();
    view.unmount();
    api.status.mockClear();
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(api.status).not.toHaveBeenCalled();
    expect(api.cancel).not.toHaveBeenCalled();
  });
});
