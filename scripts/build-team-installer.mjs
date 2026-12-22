// Internal Windows build only. Feed the credential on stdin from a secret
// manager. Never put it in argv, VITE_* or the normal distributable directories.
import { createCipheriv, randomBytes, createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Agent } from 'undici';
import { windowsPackageConfig } from './windows-package-config.mjs';

const root = process.cwd();
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const options = process.argv.slice(2);
if (options.some(opt => opt !== '--check-models')) throw new Error('Unsupported build option. Use stdin for the credential.');
if (process.stdin.isTTY) throw new Error('Read the team credential from a trusted pipe. Do not type it into the shell.');
const key = readFileSync(0);
let end = key.length;
while (end && [10,13].includes(key[end - 1])) end--;
const credential = key.subarray(0, end);
if (!/^sk-[A-Za-z0-9_-]{20,240}$/.test(credential.toString())) {
  key.fill(0);
  throw new Error('Missing or invalid DeepSeek team credential on stdin.');
}

// This optional probe does not send a chat, a project or a user prompt.
if (options.includes('--check-models')) {
  const agent = new Agent({ connect: { rejectUnauthorized: true } });
  try {
    const response = await fetch('https://api.deepseek.com/models', {
      dispatcher: agent, redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + credential.toString() },
    });
    const models = response.ok ? (await response.json()).data : [];
    const has = name => Array.isArray(models) && models.some(m => m?.id === name);
    console.log('DeepSeek /models:', response.status, 'Flash:', has('deepseek-flash'), 'Pro:', has('deepseek-v4-pro'));
    if (!response.ok) process.exitCode = 1;
  } catch {
    console.error('Could not verify the official model list. No response details were logged.');
    process.exitCode = 1;
  } finally {
    key.fill(0);
    await agent.close();
  }
} else {
  const wrappingKey = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', wrappingKey, iv);
  cipher.setAAD(Buffer.from('TRACE Lab Team v1/' + pkg.version));
  const ciphertext = Buffer.concat([cipher.update(credential), cipher.final()]);
  const record = Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
  const digest = createHash('sha256').update(credential).digest();
  key.fill(0);
  const { build } = await import('electron-builder');
  const asar = await import('@electron/asar');
  const config = windowsPackageConfig(root, structuredClone(pkg.build));
  config.electronDist = 'node_modules/electron/dist';
  // Same install and profile identity as TRACE Lab, distinct private artifacts.
  config.directories.output = 'release-team-' + pkg.version;
  config.win.artifactName = 'TRACE-Lab-Team-Setup-${version}-${arch}.${ext}';
  config.publish = null;
  config.extraMetadata = { ...config.extraMetadata, traceTeamDeepSeek: true };
  const stage = mkdtempSync(path.join(tmpdir(), 'trace-team-sealed-'));
  const staged = path.join(stage, 'team.ds');
  try {
    writeFileSync(staged, record, { flag: 'wx', mode: 0o600 });
    config.files.push({ from: stage, to: 'dist-electron', filter: ['team.ds'] });
    config.afterPack = ({ appOutDir }) => {
      const resources = path.join(appOutDir, 'resources');
      const archive = path.join(resources, 'app.asar');
      const manifest = JSON.parse(asar.extractFile(archive, 'package.json').toString());
      if (manifest.traceTeamDeepSeek !== true || manifest.version !== pkg.version
          || !asar.extractFile(archive, path.join('dist-electron','team.ds')).equals(record)) {
        throw new Error('Internal package metadata or sealed credential missing');
      }
      writeFileSync(path.join(resources, 'team.wrap'), wrappingKey, { flag: 'wx', mode: 0o600 });
      // Reject accidental plaintext copies anywhere in the packaged application.
      const matches = readFileSync(archive).toString('latin1').match(/sk-[A-Za-z0-9_-]{20,240}/g) || [];
      if (matches.some(v => createHash('sha256').update(v).digest().equals(digest))) {
        throw new Error('Credential found in plaintext in the application archive.');
      }
    };
    await build({ config, publish: 'never' });
    const installer = path.join(config.directories.output, `TRACE-Lab-Team-Setup-${pkg.version}-x64.exe`);
    if (!existsSync(installer)) throw new Error('Missing team installer');
    console.log('Internal team build ready. Do not publish:', installer);
  } finally {
    wrappingKey.fill(0);
    if (existsSync(staged)) unlinkSync(staged);
    rmdirSync(stage);
  }
}
