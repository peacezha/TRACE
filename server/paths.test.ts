import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  for (const name of ['TRACE_APP_ROOT', 'TRACE_STATIC_ROOT', 'TRACE_DATA_ROOT', 'TRACE_LAB_DATA_ROOT']) {
    vi.stubEnv(name, undefined);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('TRACE Lab server paths', () => {
  it('keeps writable state in .lab-data even when legacy environment variables exist', async () => {
    vi.stubEnv('HPCLAW_DATA_ROOT', path.resolve('legacy-runtime'));
    const paths = await import('./paths');
    expect(paths.APP_ROOT).toBe(process.cwd());
    expect(paths.STATIC_ROOT).toBe(process.cwd());
    expect(paths.DATA_ROOT).toBe(path.join(process.cwd(), '.lab-data'));
    expect(paths.appPath('lsf_skills')).toBe(path.join(process.cwd(), 'lsf_skills'));
    expect(paths.staticPath('dist')).toBe(path.join(process.cwd(), 'dist'));
    expect(paths.dataPath('uploads')).toBe(path.join(process.cwd(), '.lab-data', 'uploads'));
  });

  it('resolves default data and static roots relative to the selected application', async () => {
    const app = path.resolve('Lab application');
    vi.stubEnv('TRACE_APP_ROOT', app);
    const paths = await import('./paths');
    expect(paths.STATIC_ROOT).toBe(app);
    expect(paths.DATA_ROOT).toBe(path.join(app, '.lab-data'));
  });

  it('supports the dedicated Lab runtime directory passed by Electron separately from bundled files', async () => {
    const app = path.resolve('TRACE Lab/resources/app.asar');
    const assets = path.resolve('TRACE Lab/assets');
    const runtime = path.resolve('profiles/TRACE Lab/runtime');
    vi.stubEnv('TRACE_APP_ROOT', app);
    vi.stubEnv('TRACE_STATIC_ROOT', assets);
    vi.stubEnv('TRACE_DATA_ROOT', runtime);
    const paths = await import('./paths');
    expect(paths.appPath('lsf_skills')).toBe(path.join(app, 'lsf_skills'));
    expect(paths.staticPath('dist')).toBe(path.join(assets, 'dist'));
    expect(paths.dataPath('skills')).toBe(path.join(runtime, 'skills'));
  });

  it('prefers the Lab-specific root when multiple data roots are configured', async () => {
    const runtime = path.resolve('profiles/TRACE Lab/runtime');
    vi.stubEnv('TRACE_DATA_ROOT', path.resolve('profiles/TRACE/runtime'));
    vi.stubEnv('TRACE_LAB_DATA_ROOT', runtime);
    const paths = await import('./paths');
    expect(paths.DATA_ROOT).toBe(runtime);
    expect(paths.dataPath('conversations')).toBe(path.join(runtime, 'conversations'));
  });
});
