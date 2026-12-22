// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LanguageToggle, LocaleProvider } from '../i18n';
import { translateUpdateMessage } from '../i18n/updateCopy';
import type { UpdateState } from '../types/desktop';
import UpdateCenterDialog from './UpdateCenterDialog';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

it('switches the live update dialog without changing the feed, release notes or progress', async () => {
  localStorage.setItem('trace_lab_language', 'en-US');
  const settings = { updateUrl: 'https://mirror.example.org/updates/', autoCheck: false };
  const state: UpdateState = {
    ...settings, phase: 'available', currentVersion: '1.0', availableVersion: '2.0', supported: true,
    releaseNotes: '保存', feedLabel: settings.updateUrl, deliveryMode: 'direct', configured: true,
    message: '发现新版本 v2.0（TRACE Setup.exe），点击“下载更新”即可在线下载安装包并升级。',
    percent: 0, transferred: 0, total: 1024, bytesPerSecond: 0,
  };
  let notify: (next: UpdateState) => void;
  const updates = {
    getState: vi.fn(async () => state), getSettings: vi.fn(async () => settings),
    onStatus: vi.fn((handler: typeof notify) => { notify = handler; return () => {}; }),
    saveSettings: vi.fn(async () => {
      throw new Error("Error invoking remote method 'trace:update:saveSettings': Error: 更新服务器地址必须使用 http:// 或 https:// 协议");
    }),
  };
  vi.stubGlobal('traceDesktop', { updates });
  render(<LocaleProvider><LanguageToggle /><UpdateCenterDialog onClose={vi.fn()} /></LocaleProvider>);
  await screen.findByRole('button', { name: 'Download update' });
  const dialog = screen.getByRole('dialog', { name: 'TRACE Lab updates' });
  expect(dialog.textContent?.replace('保存', '')).not.toMatch(/\p{Script=Han}/u);
  expect(dialog).toHaveTextContent('TRACE Setup.exe');
  expect(dialog).toHaveTextContent('Direct GitHub download with SHA-256 verification');
  expect(dialog).toHaveTextContent('latest.yml, the installer and its .blockmap file. To upgrade offline');
  expect(Array.from(dialog.querySelectorAll('code'), node => node.textContent))
    .toEqual(['github.com/peacezha/TRACE', 'latest.yml', '.blockmap']);
  expect(screen.getByRole('textbox')).toHaveValue(settings.updateUrl);
  expect(screen.getByText('保存')).toHaveAttribute('data-user-content', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Save update settings' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('The update server URL must use http:// or https://.');
  expect(updates.saveSettings).toHaveBeenCalledWith(settings);
  act(() => notify({ ...state, phase: 'downloading', percent: 42, message: '正在下载新版本 v2.0（42%）…' }));
  expect(screen.getByRole('status')).toHaveTextContent('Downloading update v2.0 (42%)…');
  fireEvent.click(screen.getByRole('button', { name: '切换到中文' }));
  expect(screen.getByRole('status')).toHaveTextContent('正在下载新版本 v2.0（42%）…');
  expect(dialog).toHaveTextContent('如国内直连较慢');
  fireEvent.click(screen.getByRole('button', { name: 'Switch to English' }));
  expect(screen.getByRole('status')).toHaveTextContent('Downloading update v2.0 (42%)…');
  expect(updates.getState).toHaveBeenCalledTimes(1);
  expect(updates.onStatus).toHaveBeenCalledTimes(1);
});

it('preserves installer filenames, source addresses and nested checksum details', () => {
  expect(translateUpdateMessage('正在启动本地安装包：发布版 1.0.exe…')).toBe('Starting local installer 发布版 1.0.exe…');
  expect(translateUpdateMessage('正在从 https://mirror.example.org/更新/ 检查新版本…'))
    .toBe('Checking https://mirror.example.org/更新/ for updates…');
  expect(translateUpdateMessage('检查或下载更新失败：安装包 SHA-256 校验不一致（期望 123456789abc…，实际 12345678ffff…），已中止安装。'))
    .toBe('Could not check for or download updates. Installer SHA-256 mismatch (expected 123456789abc…, received 12345678ffff…). Installation stopped.');
  expect(translateUpdateMessage('系统返回的原始错误')).toBe('系统返回的原始错误');
});

it.each([
  '当前已是安装版 v2.0，点击“检查更新”即可从 GitHub Releases (owner/repo) 检查并在线升级。',
  '当前为开发/便携运行环境（v2.0），可点击“检查更新”查看最新 Release 或选择本地安装包升级。',
  '更新源已切换为：GitHub Releases (owner/repo)。',
  '当前已是最新版本（v2.0），无需更新。',
  '当前已是最新版本（v2.0），远端仓库 owner/repo 暂无更高版本发布。',
  '当前已是最新版本（本地 v2.0，GitHub 最新发布为 v1.9），无需更新。',
  '远端仓库 owner/repo 暂未发布可用的 Windows 正式版 Release；发布后即可一键在线更新，或选择本地安装包升级。',
  '当前运行的不是安装版（v2.0），无法使用在线增量更新；可通过“选择本地安装包”升级。',
  '发现新版本 v2.0！支持 .blockmap 差量增量下载，点击“下载更新”即可在线升级。',
  '发现新版本 v2.0，但该版本尚未上传当前系统的安装程序；可点击下方链接前往 GitHub 发布页查看。',
  '正在连接 GitHub Releases (owner/repo) 下载更新包…',
  '正在从 GitHub Releases 下载新版本 v2.0…',
  '正在下载新版本（17%）…',
  '正在下载新版本 v2.0（4.2 MB）…',
  '新版本 已下载完成，点击“安装并重启”即可自动完成无缝升级。',
  '新版本 v2.0 已下载并校验完成，点击“安装并重启”即可自动完成升级。',
  '正在关闭后台并启动安装程序 TRACE Setup.exe，完成后请直接启动新版 TRACE Lab…',
  '正在关闭后台并启动安装程序，完成后将自动重新打开 TRACE Lab…',
  '无法连接到更新服务器（ETIMEDOUT）。若直连 GitHub 较慢或受限，可在下方填写国内加速镜像或实验室自建 HTTP 更新地址。',
  '检查或下载更新失败：下载安装包失败（HTTP 503）',
  '检查或下载更新失败：当前运行环境缺少网络下载接口',
  '检查或下载更新失败：当前运行环境缺少 fetch 实现',
  '无法启动已下载的安装包：EACCES',
  '启动安装失败：ENOENT',
  '无法打开安装包：EACCES',
  '当前环境不支持打开本地文件选择框。',
  '当前运行的不是安装版，不能在线下载增量更新；请选择本地安装包。',
  '当前运行的不是安装版，无法执行自动重启安装。',
  '更新服务器地址格式无效，请填写 http:// 或 https:// 开头的可访问地址',
  '更新服务器地址不能包含账号或密码',
  '更新服务器未找到 latest.yml 索引文件，请确认已将 latest.yml、安装包与 .blockmap 一同上传至更新目录。',
])('renders the desktop update message in English — %s', message => {
  expect(translateUpdateMessage(message)).not.toMatch(/\p{Script=Han}/u);
});
