import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

function hashDirectory(directory) {
  const hash = crypto.createHash('sha256');
  for (const file of fs.readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.relative(directory, path.join(entry.parentPath, entry.name)))
    .sort()) {
    hash.update(file + '\0');
    hash.update(crypto.createHash('sha256').update(fs.readFileSync(path.join(directory, file))).digest());
  }
  return hash.digest('hex');
}

// The desktop main process loads electron-updater. The bundled backend still
// loads ssh2 and its native optional acceleration from node_modules.
function desktopDependencies(root) {
  const kept = new Set();
  const pending = ['electron-updater', 'ssh2'].map(name => ({ name, parent: root }));
  while (pending.length) {
    const { name, parent, optional } = pending.pop();
    const from = createRequire(path.join(parent, 'package.json'));
    const directory = from.resolve.paths(name)?.map(search => path.join(search, name))
      .find(candidate => fs.existsSync(path.join(candidate, 'package.json')));
    if (!directory) {
      if (optional) continue;
      throw new Error('Missing desktop dependency: ' + name);
    }
    if (kept.has(directory)) continue;
    kept.add(directory);
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, 'package.json'), 'utf8'));
    for (const dependency of Object.keys(manifest.dependencies || {})) pending.push({ name: dependency, parent: directory });
    for (const dependency of Object.keys(manifest.optionalDependencies || {})) pending.push({ name: dependency, parent: directory, optional: true });
  }
  return kept;
}

export function windowsPackageConfig(root, config) {
  const modules = path.join(root, 'node_modules');
  const kept = new Set([...desktopDependencies(root)].map(p => fs.realpathSync(p)));
  const unused = [];
  function omitUnused(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const target = path.join(directory, entry.name);
      if (entry.name.startsWith('@')) {
        omitUnused(target);
      } else if (!kept.has(fs.realpathSync(target))) {
        unused.push('!' + path.relative(root, target).replaceAll(path.sep, '/'));
      }
    }
  }
  omitUnused(modules);

  const dsh = 'vendor/dsh';
  const dshModules = path.join(root, dsh, 'node_modules');
  const scope = path.join(dshModules, '@deepseek-ai');
  const duplicateZod = fs.readdirSync(scope).sort().map(name => path.join(scope, name, 'node_modules', 'zod'))
    .filter(directory => fs.existsSync(path.join(directory, 'package.json')));
  const zodSource = duplicateZod[0];
  const zodHash = zodSource && hashDirectory(zodSource);
  const sameZod = duplicateZod.filter(directory => hashDirectory(directory) === zodHash);
  const developmentFiles = '!**/*.{d.ts,d.cts,d.mts,map,tsbuildinfo}';
  const dshFilter = ['**/*', developmentFiles];
  const moduleFilter = ['**/*',
    '!{node,node-bin-setup}{,/**/*}',
    '!node-pty/prebuilds/{darwin-*,linux-*,win32-arm64}{,/**/*}',
    '!@img/sharp-wasm32{,/**/*}',
    developmentFiles,
  ];
  // electron-builder skips a root node_modules during file copies. Use it as
  // the source of its own file set so the shipped dependency tree is retained.
  const resources = [
    { from: dsh, to: 'trace-dsh', filter: dshFilter },
    { from: dsh + '/node_modules', to: 'trace-dsh/node_modules', filter: moduleFilter },
  ];
  const pythonRuntime = path.join(root, 'vendor', 'python-runtime');
  if (fs.existsSync(path.join(pythonRuntime, 'python.exe'))) {
    resources.push({
      from: 'vendor/python-runtime',
      to: 'python-runtime',
      filter: ['**/*', '!**/__pycache__/**', '!**/*.pyc', '!**/*.pyo', '!**/*.pdb'],
    });
  }
  const rRuntime = path.join(root, 'vendor', 'r-runtime');
  if (fs.existsSync(path.join(rRuntime, 'bin', 'x64', 'Rscript.exe')) || fs.existsSync(path.join(rRuntime, 'bin', 'Rscript.exe'))) {
    resources.push({
      from: 'vendor/r-runtime',
      to: 'r-runtime',
      filter: ['**/*', '!**/doc/**', '!**/tests/**', '!**/help/**', '!**/html/**'],
    });
  }
  if (sameZod.length > 1) {
    for (const directory of sameZod) {
      moduleFilter.push('!' + path.relative(dshModules, directory).replaceAll(path.sep, '/') + '{,/**/*}');
    }
    // Node resolves dependencies in the closest ancestor node_modules first,
    // so packages outside this scope retain the original root Zod version.
    resources.push({ from: path.relative(root, zodSource), to: 'trace-dsh/node_modules/@deepseek-ai/node_modules/zod',
      filter: ['**/*', '!**/*.{d.ts,d.cts,d.mts,map,tsbuildinfo}'] });
  }

  return {
    ...config,
    files: [...config.files, '!vendor/dsh{,/**/*}', '!vendor/python-runtime{,/**/*}', '!vendor/r-runtime{,/**/*}', '!dist-electron/public-web.cjs', ...unused],
    extraResources: [...(config.extraResources || []), ...resources],
    win: { ...config.win, electronLanguages: ['en-US', 'zh-CN'] },
  };
}
