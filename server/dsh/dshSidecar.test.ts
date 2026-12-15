import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { load as yamlLoad } from 'js-yaml';
import {
  acquireSidecarLease,
  computeSidecarOptionsFingerprint,
  dshLaunchEnv,
  ensurePluginLink,
  getActiveSidecarLeaseCount,
  getBundledDshVersion,
  isInsideAsarArchive,
  materializeAsset,
  mergeCordisPatch,
  resolveBundledDshBinForRoot,
} from './dshSidecar';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    // Unlink the fixture junctions before removing their sibling targets on Windows.
    for (const name of ['trace-dsh-plugin', 'trace_lab-dsh-plugin', 'hpclaw-dsh-plugin']) {
      const link = path.join(dir, 'sdk', 'node_modules', name);
      if (fs.lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(link);
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe('dshSidecar packaged path & plugin provisioning', () => {
  it('keeps server-only secrets out of the DSH subprocess without changing the parent environment', () => {
    const inherited = {
      TRACE_DESKTOP_TOKEN: 'desktop-only', trace_encryption_key: 'storage-only', TRACE_WEB_PASSWORD: 'web-only',
      SESSION_SECRET: 'sessions-only', TRACE_PUBLIC_WORKER_TOKEN: 'worker-only', PATH: 'test-bin',
    };
    const child = dshLaunchEnv({ Trace_Desktop_Token: 'extra-override', DEEPSEEK_API_KEY: 'model-only' }, inherited);
    expect(child).toMatchObject({ DEEPSEEK_API_KEY: 'model-only', PATH: 'test-bin' });
    for (const key of [...Object.keys(inherited), 'Trace_Desktop_Token']) {
      if (key !== 'PATH') expect(child).not.toHaveProperty(key);
    }
    expect(inherited.TRACE_DESKTOP_TOKEN).toBe('desktop-only');
  });

  it('resolves packaged resources/trace-dsh/lib/bin.js when running inside app.asar', () => {
    const fakeResources = path.join('C:', 'Program Files', 'TRACE Lab', 'resources');
    const appAsar = path.join(fakeResources, 'app.asar');
    const expected = path.join(fakeResources, 'trace-dsh', 'lib', 'bin.js');

    const resolved = resolveBundledDshBinForRoot(appAsar, candidate => candidate === expected);
    expect(resolved).toBe(expected);
  });

  it('falls back cleanly to legacy trace_lab-dsh or vendor/dsh when trace-dsh is absent', () => {
    const fakeResources = path.join('C:', 'Program Files', 'TRACE Lab', 'resources');
    const appAsar = path.join(fakeResources, 'app.asar');
    const legacy = path.join(fakeResources, 'trace_lab-dsh', 'lib', 'bin.js');
    expect(resolveBundledDshBinForRoot(appAsar, candidate => candidate === legacy)).toBe(legacy);

    const devRoot = path.join('E:', 'workspace', 'TRACE-Lab');
    const devVendor = path.join(devRoot, 'vendor', 'dsh', 'lib', 'bin.js');
    expect(resolveBundledDshBinForRoot(devRoot, candidate => candidate === devVendor)).toBe(devVendor);
  });

  it('links plugin under its manifest package name (trace-dsh-plugin) and removes legacy trace_lab/hpclaw links', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-dsh-sidecar-test-'));
    tempDirs.push(root);
    const profileDir = path.join(root, 'sdk');
    const pluginDir = path.join(root, 'dsh-plugin');
    const oldPluginDir = path.join(root, 'old-plugin');
    fs.mkdirSync(path.join(profileDir, 'node_modules'), { recursive: true });
    fs.mkdirSync(pluginDir, { recursive: true });
    fs.mkdirSync(oldPluginDir, { recursive: true });
    fs.writeFileSync(path.join(pluginDir, 'package.json'), JSON.stringify({ name: 'trace-dsh-plugin', version: '0.4.1' }));
    fs.writeFileSync(path.join(profileDir, 'package.json'), JSON.stringify({
      name: 'dsh-profile-sdk',
      private: true,
      dependencies: {
        'hpclaw-dsh-plugin': `link:${oldPluginDir}`,
        'trace_lab-dsh-plugin': `link:${oldPluginDir}`,
        'trace-dsh-plugin': `link:${oldPluginDir}`,
      },
    }));
    fs.symlinkSync(oldPluginDir, path.join(profileDir, 'node_modules', 'trace_lab-dsh-plugin'), 'junction');

    const res = ensurePluginLink(profileDir, pluginDir);
    expect(res).toEqual({ ok: true, pluginName: 'trace-dsh-plugin' });

    const pkg = JSON.parse(fs.readFileSync(path.join(profileDir, 'package.json'), 'utf8'));
    expect(pkg.dependencies['trace-dsh-plugin']).toBe(`link:${pluginDir}`);
    expect(pkg.dependencies['trace_lab-dsh-plugin']).toBeUndefined();
    expect(pkg.dependencies['hpclaw-dsh-plugin']).toBeUndefined();

    expect(fs.existsSync(path.join(profileDir, 'node_modules', 'trace_lab-dsh-plugin'))).toBe(false);
    expect(fs.realpathSync(path.join(profileDir, 'node_modules', 'trace-dsh-plugin'))).toBe(fs.realpathSync(pluginDir));
  });

  it('migrates legacy trace_lab-tools / hpclaw-tools entries in cordis.patch.yml to a single trace-tools entry', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-dsh-patch-test-'));
    tempDirs.push(root);
    const patchFile = path.join(root, 'cordis.patch.yml');
    fs.writeFileSync(patchFile, [
      '# header comment',
      '- insert:',
      '    - id: trace_lab-tools',
      '      name: trace_lab-dsh-plugin',
      '      config:',
      '        traceBaseUrl: http://127.0.0.1:3017',
      '    - id: tool-ask-user',
      '      name: "@deepseek-ai/dsh-tool-ask-user"',
    ].join('\n'), 'utf8');

    mergeCordisPatch(patchFile, {
      insert: [
        { id: 'trace-tools', name: 'trace-dsh-plugin', config: { traceBaseUrl: 'http://127.0.0.1:3017' } },
        { id: 'tool-ask-user', name: '@deepseek-ai/dsh-tool-ask-user' },
      ],
      override: [{ id: 'skill-filesystem', config: { customSkillDirs: ['/skills'] } }],
    });

    const parsed = yamlLoad(fs.readFileSync(patchFile, 'utf8')) as any[];
    const insertBucket = parsed.find(item => Array.isArray(item?.insert))?.insert || [];
    const toolEntries = insertBucket.filter((e: any) => ['trace-tools', 'trace_lab-tools', 'hpclaw-tools'].includes(e.id));
    expect(toolEntries).toHaveLength(1);
    expect(toolEntries[0]).toMatchObject({ id: 'trace-tools', name: 'trace-dsh-plugin' });
  });

  it('normalizes omitted traceBaseUrl to the default port so background resume matches foreground fingerprint', () => {
    const port = Number(process.env.PORT || 3017);
    const common = {
      pluginSourceDir: '/plugin',
      skillDirs: ['/skills-b', '/skills-a'],
      provider: 'deepseek-official',
      model: 'deepseek-flash',
      extraEnv: { DEEPSEEK_API_KEY: 'sk-test', DEEPSEEK_BASE_URL: 'https://api.deepseek.com/anthropic' },
    };
    const fpOmitted = computeSidecarOptionsFingerprint(common);
    const fpExplicit = computeSidecarOptionsFingerprint({
      ...common,
      traceBaseUrl: `http://127.0.0.1:${port}`,
    });
    expect(fpOmitted).toBe(fpExplicit);

    const fpDifferentModel = computeSidecarOptionsFingerprint({ ...common, model: 'deepseek-v4-pro' });
    expect(fpDifferentModel).not.toBe(fpExplicit);

    const fpDifferentEffort = computeSidecarOptionsFingerprint({ ...common, reasoningEffort: 'max' });
    expect(fpDifferentEffort).not.toBe(fpExplicit);

    const fpTodoReminder = computeSidecarOptionsFingerprint({ ...common, todoReminder: true });
    expect(fpTodoReminder).not.toBe(fpExplicit);
  });

  it('strips legacy duplicate tool-ask-user from cordis.patch.yml for DSH 0.3.0-rc.1 and reports bundled 0.3.0-rc.1 version', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-dsh-030-patch-'));
    tempDirs.push(root);
    const patchFile = path.join(root, 'cordis.patch.yml');
    fs.writeFileSync(patchFile, [
      '- insert:',
      '    - id: trace-tools',
      '      name: trace-dsh-plugin',
      '    - id: tool-ask-user',
      '      name: "@deepseek-ai/dsh-tool-ask-user"',
    ].join('\n'), 'utf8');

    mergeCordisPatch(patchFile, {
      insert: [{ id: 'trace-tools', name: 'trace-dsh-plugin', config: { traceBaseUrl: 'http://127.0.0.1:3017' } }],
      override: [{ id: 'tool-todo', config: { allowParallelInProgress: true, reminder: { enabled: true, intervalSteps: 12 } } }],
      removeInsertIds: ['tool-ask-user'],
    });

    const parsed = yamlLoad(fs.readFileSync(patchFile, 'utf8')) as any[];
    const insertBucket = parsed.find(item => Array.isArray(item?.insert))?.insert || [];
    expect(insertBucket.some((e: any) => e.id === 'tool-ask-user')).toBe(false);
    expect(insertBucket.some((e: any) => e.id === 'trace-tools')).toBe(true);
    const todoOverride = parsed.find((item: any) => item?.id === 'tool-todo');
    expect(todoOverride?.config).toEqual({ allowParallelInProgress: true, reminder: { enabled: true, intervalSteps: 12 } });
    expect(getBundledDshVersion()).toBe('0.3.0-rc.1');
  });

  it('tracks active sidecar leases with idempotent release', () => {
    const baseline = getActiveSidecarLeaseCount();
    const releaseA = acquireSidecarLease();
    const releaseB = acquireSidecarLease();
    expect(getActiveSidecarLeaseCount()).toBe(baseline + 2);
    releaseA();
    releaseA(); // 重复释放不扣成负数
    expect(getActiveSidecarLeaseCount()).toBe(baseline + 1);
    releaseB();
    expect(getActiveSidecarLeaseCount()).toBe(baseline);
  });

  it('reuses app.asar.unpacked directories directly without copying thousands of files and skips no-op cordis.patch.yml rewrites', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-dsh-perf-'));
    tempDirs.push(root);
    const unpackedDir = path.join(root, 'app.asar.unpacked', 'skills');
    const destDir = path.join(root, 'copied-skills');
    fs.mkdirSync(unpackedDir, { recursive: true });
    fs.writeFileSync(path.join(unpackedDir, 'demo.md'), '# demo');

    expect(isInsideAsarArchive(unpackedDir)).toBe(false);
    expect(isInsideAsarArchive(path.join(root, 'app.asar', 'skills'))).toBe(true);
    expect(materializeAsset(unpackedDir, destDir)).toBe(unpackedDir);
    expect(fs.existsSync(destDir)).toBe(false);

    const patchFile = path.join(root, 'cordis.patch.yml');
    const ops = {
      insert: [{ id: 'trace-tools', name: 'trace-dsh-plugin', config: { traceBaseUrl: 'http://127.0.0.1:3017' } }],
      override: [{ id: 'skill-filesystem', config: { customSkillDirs: [unpackedDir], watch: false } }],
    };
    mergeCordisPatch(patchFile, ops);
    const backupsBefore = fs.readdirSync(root).filter(f => f.startsWith('cordis.patch.yml.bak-'));
    mergeCordisPatch(patchFile, ops);
    const backupsAfter = fs.readdirSync(root).filter(f => f.startsWith('cordis.patch.yml.bak-'));
    expect(backupsAfter).toEqual(backupsBefore);
  });
});
