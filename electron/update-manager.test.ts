import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  compareVersions,
  createUpdateManager,
  normalizeUpdateUrl,
  parseGithubRepoUrl,
  selectReleaseInstallerAsset,
} from './update-manager.cjs';

function createMemoryFs(initial = '') {
  const values = new Map<string, string>();
  if (initial) values.set('settings.json', initial);
  return {
    readFileSync: (file: string) => {
      if (!values.has(file)) throw new Error('ENOENT');
      return values.get(file)!;
    },
    mkdirSync: vi.fn(),
    writeFileSync: (file: string, value: string) => { values.set(file, value); },
    renameSync: (from: string, to: string) => {
      values.set(to, values.get(from)!);
      values.delete(from);
    },
    read: (file: string) => values.get(file),
  };
}

class FakeUpdater extends EventEmitter {
  autoDownload = true;
  autoInstallOnAppQuit = false;
  allowDowngrade = true;
  allowPrerelease = true;
  setFeedURL = vi.fn();
  checkForUpdates = vi.fn(async () => undefined);
  downloadUpdate = vi.fn(async () => undefined);
  quitAndInstall = vi.fn();
}

function createManager(updateUrl = '') {
  const updater = new FakeUpdater();
  const files = createMemoryFs(updateUrl ? JSON.stringify({ updateUrl, autoCheck: true }) : '');
  const manager = createUpdateManager({
    app: { isPackaged: true, getVersion: () => '0.2.4', getPath: () => 'unused', quit: vi.fn() },
    autoUpdater: updater,
    dialog: {},
    shell: {},
    fsImpl: files,
    settingsFile: 'settings.json',
    platform: 'win32',
  });
  return { manager, updater, files };
}

describe('update manager', () => {
  it.each([
    ['win32', 'TRACE Lab Windows installer', ['exe']],
    ['darwin', 'TRACE Lab installer', ['dmg', 'pkg']],
  ] as const)('uses the active language for the %s picker without changing file filters', async (platform, name, extensions) => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true }));
    let english = true;
    const manager = createUpdateManager({
      platform, dialog: { showOpenDialog }, app: { getVersion: () => '1.0' },
      text: (zh: string, en: string) => english ? en : zh,
    });
    await manager.pickAndInstall();
    expect(showOpenDialog).toHaveBeenLastCalledWith(undefined, {
      title: 'Choose a TRACE Lab installer to upgrade', properties: ['openFile'], filters: [{ name, extensions }],
    });
    english = false;
    await manager.pickAndInstall();
    expect(showOpenDialog).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ title: '选择 TRACE Lab 安装包进行升级' }));
    expect(manager.getState().phase).toBe('idle');
    manager.dispose();
  });

  it('normalizes an HTTP update feed and rejects unsafe schemes or credentials', () => {
    expect(normalizeUpdateUrl('https://updates.example.com/hpclaw')).toBe('https://updates.example.com/hpclaw/');
    expect(() => normalizeUpdateUrl('file:///tmp/updates')).toThrow('http://');
    expect(() => normalizeUpdateUrl('https://user:secret@example.com/updates')).toThrow('账号或密码');
  });

  it('persists update settings atomically', () => {
    const { manager, files } = createManager();
    expect(manager.saveSettings({ updateUrl: 'https://updates.example.com/releases', autoCheck: false }))
      .toEqual({ updateUrl: 'https://updates.example.com/releases/', autoCheck: false });
    expect(JSON.parse(files.read('settings.json')!)).toEqual({
      updateUrl: 'https://updates.example.com/releases/',
      autoCheck: false,
    });
  });

  it('checks the configured generic feed and exposes an available update', async () => {
    const { manager, updater } = createManager('https://updates.example.com/hpclaw/');
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-available', { version: '0.2.5' });
      return undefined;
    });

    const state = await manager.check();

    expect(updater.setFeedURL).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'generic',
      url: 'https://updates.example.com/hpclaw/',
    }));
    expect(state).toMatchObject({ phase: 'available', currentVersion: '0.2.4', availableVersion: '0.2.5' });
  });

  it('tracks download progress and the downloaded state', async () => {
    const { manager, updater } = createManager('https://updates.example.com/hpclaw/');
    updater.downloadUpdate.mockImplementation(async () => {
      updater.emit('download-progress', { percent: 42.4, transferred: 424, total: 1000, bytesPerSecond: 50 });
      updater.emit('update-downloaded', { version: '0.2.5' });
      return undefined;
    });

    const state = await manager.download();

    expect(state).toMatchObject({ phase: 'downloaded', percent: 100, availableVersion: '0.2.5' });
  });

  it('uses the built-in GitHub Releases feed when no custom server is configured', async () => {
    const { manager, updater } = createManager();
    updater.checkForUpdates.mockImplementation(async () => {
      updater.emit('update-not-available', { version: '0.2.4' });
      return undefined;
    });

    const state = await manager.check();

    expect(updater.setFeedURL).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'github',
      owner: 'peacezha',
      repo: 'TRACE',
    }));
    expect(state).toMatchObject({ phase: 'not-available', currentVersion: '0.2.4' });
  });

  it('routes a saved github.com repo URL to the github provider instead of generic', async () => {
    expect(parseGithubRepoUrl('https://github.com/peacezha/HPClaw/releases')).toEqual({ owner: 'peacezha', repo: 'TRACE' });
    expect(parseGithubRepoUrl('https://github.com/someone/HPClaw')).toEqual({ owner: 'someone', repo: 'HPClaw' });
    expect(parseGithubRepoUrl('https://github.com/peacezha/TRACE/')).toEqual({ owner: 'peacezha', repo: 'TRACE' });
    expect(parseGithubRepoUrl('https://github.com/peacezha/TRACE.git')).toEqual({ owner: 'peacezha', repo: 'TRACE' });
    expect(parseGithubRepoUrl('https://github.com/peacezha/TRACE/releases')).toEqual({ owner: 'peacezha', repo: 'TRACE' });
    expect(parseGithubRepoUrl('https://updates.example.com/hpclaw/')).toBeNull();
    expect(parseGithubRepoUrl('https://github.com/peacezha')).toBeNull();

    const { manager, updater } = createManager('https://github.com/peacezha/TRACE/');
    updater.checkForUpdates.mockImplementation(async () => undefined);
    await manager.check();
    expect(updater.setFeedURL).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'github',
      owner: 'peacezha',
      repo: 'TRACE',
    }));
  });

  it('compares semantic versions and selects platform installer assets accurately', () => {
    expect(compareVersions('2.0.0', '1.9.7')).toBe(1);
    expect(compareVersions('v1.9.7', '2.0.0')).toBe(-1);
    expect(compareVersions('v2.0.0', '2.0.0')).toBe(0);

    const winAsset = selectReleaseInstallerAsset([
      '/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-2.1.0-mac-arm64.dmg',
      '/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-Setup-2.1.0-x64.exe',
      '/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-Setup-2.1.0-x64.exe.blockmap',
    ], 'win32', 'x64');
    expect(winAsset?.name).toBe('TRACE-Lab-Setup-2.1.0-x64.exe');
    expect(winAsset?.url).toBe('https://github.com/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-Setup-2.1.0-x64.exe');
  });

  it('falls back cleanly to not-available when GitHub release lacks latest.yml and local version is newer', async () => {
    const updater = new FakeUpdater();
    const files = createMemoryFs();
    updater.checkForUpdates.mockImplementation(async () => {
      const err = new Error('Cannot find latest.yml in the latest release artifacts (v1.9.7): HttpError: 404');
      updater.emit('error', err);
      throw err;
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          url: 'https://github.com/peacezha/TRACE/releases/tag/v1.9.7',
          text: async () => '<div class="markdown-body"><p>v1.9.7 release</p></div>',
        };
      }
      return {
        ok: true,
        status: 200,
        url,
        text: async () => '<a href="/peacezha/TRACE/releases/download/v1.9.7/TRACE-Lab-Setup-1.9.7-x64.exe">exe</a>',
      };
    });

    const manager = createUpdateManager({
      app: { isPackaged: true, getVersion: () => '2.0.0', getPath: () => 'C:\\tmp', quit: vi.fn() },
      autoUpdater: updater,
      dialog: {},
      shell: {},
      fsImpl: files,
      fetchImpl: fetchMock,
      settingsFile: 'settings.json',
      platform: 'win32',
    });

    const state = await manager.check();
    expect(state.phase).toBe('not-available');
    expect(state.availableVersion).toBe('1.9.7');
    expect(state.message).toContain('当前已是最新版本');
    expect(state.releaseUrl).toBe('https://github.com/peacezha/TRACE/releases/tag/v1.9.7');
  });

  it('downloads, SHA-256 verifies, and launches newer GitHub release installer when latest.yml is absent', async () => {
    const updater = new FakeUpdater();
    const files = createMemoryFs();
    const binary = Buffer.from('fake-nsis-installer-bytes-v2.1.0');
    const sha256 = crypto.createHash('sha256').update(binary).digest('hex');

    updater.checkForUpdates.mockImplementation(async () => {
      const err = new Error('Cannot find latest.yml in the latest release artifacts: HttpError: 404');
      updater.emit('error', err);
      throw err;
    });

    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/releases/latest')) {
        return {
          ok: true,
          status: 200,
          url: 'https://github.com/peacezha/TRACE/releases/tag/v2.1.0',
          text: async () => '<div class="markdown-body"><p>新特性说明</p></div>',
        };
      }
      if (url.includes('/expanded_assets/')) {
        return {
          ok: true,
          status: 200,
          url,
          text: async () => [
            '<a href="/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-Setup-2.1.0-x64.exe">exe</a>',
            '<a href="/peacezha/TRACE/releases/download/v2.1.0/TRACE-Lab-2.1.0-win-SHA256SUMS.txt">sum</a>',
          ].join('\n'),
        };
      }
      if (url.endsWith('.exe')) {
        return {
          ok: true,
          status: 200,
          headers: { get: (k: string) => (k.toLowerCase() === 'content-length' ? String(binary.length) : null) },
          arrayBuffer: async () => binary.buffer.slice(binary.byteOffset, binary.byteOffset + binary.byteLength),
        };
      }
      if (url.endsWith('SHA256SUMS.txt')) {
        return {
          ok: true,
          status: 200,
          text: async () => `${sha256}  TRACE-Lab-Setup-2.1.0-x64.exe\n`,
        };
      }
      throw new Error(`Unexpected url: ${url}`);
    });

    const openPath = vi.fn(async () => '');
    const beforeInstall = vi.fn();
    const quit = vi.fn();

    const manager = createUpdateManager({
      app: { isPackaged: true, getVersion: () => '2.0.0', getPath: () => 'user-data', quit },
      autoUpdater: updater,
      dialog: {},
      shell: { openPath },
      fsImpl: files,
      fetchImpl: fetchMock,
      settingsFile: 'settings.json',
      platform: 'win32',
      beforeInstall,
    });

    const checked = await manager.check();
    expect(checked.phase).toBe('available');
    expect(checked.availableVersion).toBe('2.1.0');
    expect(checked.deliveryMode).toBe('direct');
    expect(checked.releaseNotes).toContain('新特性说明');

    const downloaded = await manager.download();
    expect(downloaded.phase).toBe('downloaded');
    expect(downloaded.percent).toBe(100);
    expect(downloaded.deliveryMode).toBe('direct');

    const installing = await manager.installDownloaded();
    expect(installing.phase).toBe('installing');
    expect(openPath).toHaveBeenCalledWith(expect.stringContaining('TRACE-Lab-Setup-2.1.0-x64.exe'));
    expect(beforeInstall).toHaveBeenCalledTimes(1);
  });
});
