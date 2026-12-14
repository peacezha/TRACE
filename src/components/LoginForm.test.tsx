// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import LoginForm from './LoginForm';
import { LocaleProvider } from '../i18n';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

function renderForm(
  onLogin = vi.fn(async () => null as string | null),
  props: { storageOnly?: boolean } = {},
) {
  const utils = render(
    <LocaleProvider>
      <LoginForm
        onLogin={onLogin}
        isLoggingIn={false}
        loginError=""
        embedded
        storageOnly={props.storageOnly}
        onCancel={() => {}}
      />
    </LocaleProvider>,
  );
  return { onLogin, ...utils };
}

describe('LoginForm 验证码选填与集群任务配置', () => {
  it('验证码明确标注选填，占位提示可留空', () => {
    renderForm();
    expect(screen.getByText('连接计算资源')).toBeInTheDocument();
    expect(screen.getByText('（选填）')).toBeInTheDocument();
    expect(screen.getByPlaceholderText('服务器无二次验证可留空')).toBeInTheDocument();
  });

  it('验证码留空也能正常提交', async () => {
    const { onLogin, container } = renderForm();
    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(onLogin).toHaveBeenCalledWith(expect.objectContaining({ verificationCode: '' }));
  });

  it('展开集群任务配置后可按不同集群切换优化预设并随登录提交', async () => {
    const { onLogin, container } = renderForm();
    const toggle = screen.getByRole('button', { name: /集群任务配置/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // 选择 Slurm GPU 预设：显示 Slurm 专属 QOS/分区与 gpu:1
    fireEvent.click(screen.getByRole('button', { name: 'Slurm GPU' }));
    expect(screen.getByText('默认分区 (Partition)')).toBeInTheDocument();
    expect(screen.getByText('Slurm QOS (--qos)')).toBeInTheDocument();
    expect(screen.getByDisplayValue('gpu:1')).toBeInTheDocument();

    // 填写分区并提交
    const partitionInput = screen.getByPlaceholderText('如 compute、cpu、gpu');
    fireEvent.change(partitionInput, { target: { value: 'a100_gpu' } });

    // 切换到 Donau 多瑙预设：出现 -aa 开关，不再显示 Slurm QOS
    fireEvent.click(screen.getByRole('button', { name: 'Donau 多瑙' }));
    expect(screen.queryByText('Slurm QOS (--qos)')).not.toBeInTheDocument();
    expect(screen.getByText(/自动附加/)).toBeInTheDocument();

    fireEvent.submit(container.querySelector('form')!);
    await waitFor(() => expect(onLogin).toHaveBeenCalled());
    expect(onLogin).toHaveBeenCalledWith(expect.objectContaining({
      jobConfig: expect.objectContaining({
        scheduler: 'donau',
        presetId: 'donau-hpc',
        queue: 'a100_gpu',
        cores: 16,
        donauAutoAssign: true,
      }),
    }));
  });

  it('仅挂载集群存储（storageOnly）时隐藏集群任务配置面板', () => {
    renderForm(undefined, { storageOnly: true });
    expect(screen.queryByRole('button', { name: /集群任务配置/ })).not.toBeInTheDocument();
  });
});
