import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

describe('reproducible clean platform installs', () => {
  it('includes vendored runtime distributions without unignoring user conversations', () => {
    const files = [
      'vendor/dsh/node_modules/sharp/dist/index.cjs',
      'vendor/dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html',
      'vendor/dsh/node_modules/@deepseek-ai/dsh-sdk-protocol/lib/index.js',
      'vendor/dsh/node_modules/openai/resources/conversations/index.js',
    ];
    for (const file of files) expect(fs.existsSync(file), file).toBe(true);
    // The standalone source archive may have no .git directory. Check the real
    // ignore file in an isolated repo without touching the developer's index.
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-lab-ignore-'));
    try {
      fs.copyFileSync('.gitignore', path.join(cwd, '.gitignore'));
      const git = (...args: string[]) => spawnSync('git', ['-c', 'core.excludesFile=', ...args], { cwd, encoding: 'utf8' });
      // Minimal empty repository. Avoid git init's filesystem probes (on
      // Windows a dangling symlink probe may survive the test).
      fs.mkdirSync(path.join(cwd, '.git', 'objects'), { recursive: true });
      fs.mkdirSync(path.join(cwd, '.git', 'refs'));
      fs.writeFileSync(path.join(cwd, '.git', 'HEAD'), 'ref: refs/heads/main\n');
      const checked = git('check-ignore', '--no-index', ...files);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      for (const file of ['conversations/private.json', '.lab-data/ai-profile.json']) {
        expect(git('check-ignore', '--no-index', file).status).toBe(0);
      }
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  it('keeps package.json dependency ranges and version synchronized with the lockfile', () => {
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
    const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
    expect(lock.version).toBe(pkg.version);
    expect(lock.packages[''].version).toBe(pkg.version);
    expect(lock.packages[''].dependencies).toEqual(pkg.dependencies);
    expect(lock.packages[''].devDependencies).toEqual(pkg.devDependencies);
    for (const name of Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })) {
      expect(lock.packages['node_modules/' + name], name).toBeDefined();
    }
  });
});
