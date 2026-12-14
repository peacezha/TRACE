import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_NAME, GITHUB_REPOSITORY, GITHUB_URL, currentProductText } from './branding';
import { LAB_VERSION } from '../src/lab/version';
import { workflowMetadataText } from './workflowLocale';
import { translateUiText } from '../src/i18n';

describe('TRACE Lab packaging and legacy display metadata', () => {
  it('aligns packaging, update publishing and rendered branding', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    const lock = JSON.parse(fs.readFileSync(new URL('../package-lock.json', import.meta.url), 'utf8'));
    const title = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    expect(pkg.name).toBe('trace-lab');
    expect(pkg.productName).toBe('TRACE Lab');
    expect(pkg.build.productName).toBe(pkg.productName);
    expect(pkg.build.nsis.shortcutName).toBe(pkg.productName);
    expect(title).toContain(`<title>${pkg.productName}</title>`);
    expect(pkg.build.appId).toBe('bio.trace.lab.desktop');
    expect(pkg.build.nsis.guid).toBe('c02c5fb7-5e55-46e8-a59a-e01bb62755f9');
    expect(pkg.build.nsis.deleteAppDataOnUninstall).toBe(false);
    expect(pkg.build.publish).toMatchObject({
      provider: 'github', owner: 'peacezha', repo: 'TRACE', releaseType: 'release',
    });
    expect(GITHUB_REPOSITORY).toBe(`${pkg.build.publish.owner}/${pkg.build.publish.repo}`);
    expect(pkg.build.win.artifactName).toBe('TRACE-Lab-Setup-${version}-${arch}.${ext}');
    expect(pkg.build.directories.output).toBe(`release-lab-${pkg.version}`);
    expect(LAB_VERSION).toBe(pkg.version);
    expect(lock.version).toBe(pkg.version);
    expect(lock.name).toBe(pkg.name);
    expect(lock.packages[''].version).toBe(pkg.version);
  });
  it('updates legacy display text and this repository URL only', () => {
    expect(APP_NAME).toBe('TRACE');
    expect(currentProductText('TRACE Lab')).toBe('TRACE Lab');
    expect(currentProductText(undefined as any)).toBeUndefined();
    expect(currentProductText('HPClaw 智能助手')).toBe('TRACE 智能助手');
    expect(currentProductText('an HPClaw extension')).toBe('a TRACE extension');
    expect(currentProductText('https://github.com/peacezha/HPClaw/releases/latest')).toBe(GITHUB_URL + '/releases/latest');
    expect(currentProductText('https://github.com/someone/HPClaw')).toBe('https://github.com/someone/HPClaw');
    for (const value of ['C:/Users/u/AppData/Roaming/HPClaw/runtime', 'C:\\Program Files\\HPClaw\\HPClaw.exe', 'X-HPClaw-Bridge', 'hpclaw_workflow_habits_v1']) {
      expect(currentProductText(value)).toBe(value);
    }
  });
  it('still translates legacy saved display phrases correctly in both languages', () => {
    expect(translateUiText('HPClaw 原生智能体', 'en-US')).toBe('TRACE native agent');
    expect(translateUiText('HPClaw 原生智能体', 'zh-CN')).toBe('TRACE 原生智能体');
    expect(workflowMetadataText('HiDOG V11 管线与 HPClaw 启动器', 'en')).toBe('HiDOG V11 pipeline and TRACE launcher');
  });
});
