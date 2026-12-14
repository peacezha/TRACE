// Publish TRACE release to GitHub (peacezha/TRACE).
// Use a scoped CI job token or the local credential manager; never print either.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import * as yaml from 'js-yaml';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const OWNER = 'peacezha';
const REPO = 'TRACE';
const TAG = process.env.TRACE_RELEASE_TAG || `v${pkg.version}`;
const NAME = `TRACE Lab ${TAG}`;
const API = `https://api.github.com/repos/${OWNER}/${REPO}`;
const UPLOAD = `https://uploads.github.com/repos/${OWNER}/${REPO}`;

const releaseDir = process.argv[2] || pkg.build?.directories?.output || `release-lab-${pkg.version}`;
const versionStr = TAG.replace(/^v/i, '');
const labInstaller = `TRACE-Lab-Setup-${versionStr}-x64.exe`;
const legacyInstaller = `TRACE-Setup-${versionStr}-x64.exe`;
const installerFile = fs.existsSync(path.join(releaseDir, labInstaller)) ? labInstaller : legacyInstaller;
const sumsFile = installerFile.startsWith('TRACE-Lab-')
  ? `TRACE-Lab-${versionStr}-win-SHA256SUMS.txt`
  : `TRACE-${versionStr}-win-SHA256SUMS.txt`;
const artifacts = [
  { file: installerFile, type: 'application/octet-stream' },
  { file: `${installerFile}.blockmap`, type: 'application/octet-stream' },
  { file: sumsFile, type: 'text/plain; charset=utf-8' },
  // Publish update metadata last, after the installer and blockmap are present.
  { file: 'latest.yml', type: 'text/yaml' },
];

function readToken() {
  // CI uses its scoped job token; desktop publishing keeps the existing GCM flow.
  if (process.env.GITHUB_TOKEN?.trim()) return process.env.GITHUB_TOKEN.trim();
  const res = spawnSync('git', ['credential', 'fill'], {
    input: 'protocol=https\nhost=github.com\n\n',
    encoding: 'utf8',
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
  });
  const token = (res.stdout || '').split('\n').find(l => l.startsWith('password='))?.slice(9).trim();
  if (!token) throw new Error(`git credential fill 未返回 token: ${(res.stderr || '').slice(0, 200)}`);
  return token;
}

const TOKEN = readToken();
const headers = {
  Authorization: `Bearer ${TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'User-Agent': 'trace-release-script',
};

async function apiJson(url, options = {}) {
  const res = await fetch(url, { ...options, headers: { ...headers, ...(options.headers || {}) } });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* keep raw */ }
  return { status: res.status, json, text };
}

async function main() {
  for (const file of [installerFile, `${installerFile}.blockmap`, 'latest.yml']) {
    const artifact = path.join(releaseDir, file);
    if (!fs.statSync(artifact).isFile() || fs.statSync(artifact).size === 0) throw new Error(`Missing release artifact: ${file}`);
  }
  const shaLines = [];
  for (const file of [installerFile, `${installerFile}.blockmap`, 'latest.yml']) {
    const h = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(path.join(releaseDir, file))) h.update(chunk);
    shaLines.push(`${h.digest('hex')}  ${file}`);
  }
  fs.writeFileSync(path.join(releaseDir, sumsFile), shaLines.join('\n') + '\n', 'utf8');
  const metadata = yaml.load(fs.readFileSync(path.join(releaseDir, 'latest.yml'), 'utf8'));
  const installerName = artifacts[0].file;
  const installerPath = path.join(releaseDir, installerName);
  const hash = crypto.createHash('sha512');
  for await (const chunk of fs.createReadStream(installerPath)) hash.update(chunk);
  const sha512 = hash.digest('base64');
  const manifestFile = metadata.files?.find(file => file.url === installerName);
  if (metadata.version !== TAG.slice(1) || metadata.path !== installerName || metadata.sha512 !== sha512
      || manifestFile?.sha512 !== sha512 || manifestFile?.size !== fs.statSync(installerPath).size) {
    throw new Error('latest.yml does not match the version, filename, size and SHA-512 of this installer');
  }
  console.log('verified update manifest:', metadata.version, installerName);
  const notesFile = process.env.TRACE_RELEASE_NOTES
    || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', `v${TAG.slice(1)}_更新说明.md`);
  let body = `TRACE ${TAG} 更新。`;
  let hasCustomNotes = false;
  try {
    body = fs.readFileSync(notesFile, 'utf8').split('## 验证')[0].trim();
    hasCustomNotes = Boolean(body);
  } catch { /* 无说明文件时用占位 */ }

  // 1) create or reuse release by tag
  let release;
  let existing = await apiJson(`${API}/releases/tags/${TAG}`);
  if (existing.status === 404) {
    const listed = await apiJson(`${API}/releases?per_page=100`);
    const drafts = listed.json?.filter(item => item.tag_name === TAG && item.draft) || [];
    if (drafts.length > 1) throw new Error('Multiple matching draft releases; resolve before publishing');
    if (drafts.length === 1) existing = { status: 200, json: drafts[0] };
  }
  if (existing.status === 200) {
    release = existing.json;
    console.log('release exists:', release.html_url);
    // Preserve existing release notes when no explicit notes file is supplied,
    // and preserve platform/public-web sections appended by independent verified builds.
    if ((!hasCustomNotes && release.body?.trim()) || release.body?.startsWith(body)) body = release.body;
    const patched = await apiJson(`${API}/releases/${release.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: NAME, body, tag_name: TAG, target_commitish: release.target_commitish }),
    });
    if (patched.status !== 200) console.warn('warn: 更新 Release 正文失败', patched.status);
  } else {
    const created = await apiJson(`${API}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: TAG,
        target_commitish: process.env.TRACE_TARGET_COMMITISH || 'main',
        name: NAME,
        body,
        draft: true,
        prerelease: false,
      }),
    });
    if (created.status !== 201) throw new Error(`create release failed: ${created.status} ${created.text.slice(0, 400)}`);
    release = created.json;
    console.log('release created:', release.html_url);
  }

  // 2) Upload immutable assets; retry only when the existing bytes match.
  const existingAssets = new Map((release.assets || []).map(a => [a.name, a]));
  const uploadOne = async ({ file, type }) => {
    const full = path.join(releaseDir, file);
    const size = fs.statSync(full).size;
    const sha256 = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(full)) sha256.update(chunk);
    const digest = 'sha256:' + sha256.digest('hex');
    const existingAsset = existingAssets.get(file);
    if (existingAsset) {
      if (existingAsset.size === size && existingAsset.digest === digest && existingAsset.state === 'uploaded') {
        console.log('already verified:', file); return;
      }
      if (existingAsset.state !== 'uploaded') {
        console.log(`deleting incomplete asset (${existingAsset.state}): ${file}`);
        await apiJson(`${API}/releases/assets/${existingAsset.id}`, { method: 'DELETE' });
      } else {
        throw new Error('Refusing to overwrite a different existing release asset: ' + file);
      }
    }
    const doUpload = async () => {
      const res = await fetch(`${UPLOAD}/releases/${release.id}/assets?name=${encodeURIComponent(file)}`, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': type, 'Content-Length': String(size) },
        body: fs.createReadStream(full),
        duplex: 'half',
      });
      return { status: res.status, text: await res.text() };
    };
    const up = await doUpload();
    if (up.status !== 201) throw new Error(`upload ${file} failed: ${up.status} ${up.text.slice(0, 400)}`);
    const asset = JSON.parse(up.text);
    if (asset.state !== 'uploaded' || asset.size !== size || asset.digest !== digest) {
      throw new Error('Uploaded asset checksum or size mismatch: ' + file);
    }
    console.log(`uploaded: ${asset.name} ${(asset.size / 1024 / 1024).toFixed(1)} MB state=${asset.state}`);
  };
  for (const artifact of artifacts) {
    await uploadOne(artifact);
  }

  const uploaded = await apiJson(`${API}/releases/${release.id}/assets?per_page=100`);
  if (uploaded.status !== 200) throw new Error('Could not verify uploaded release assets');
  for (const { file } of artifacts) {
    const asset = uploaded.json.find(item => item.name === file);
    if (!asset || asset.state !== 'uploaded' || asset.size !== fs.statSync(path.join(releaseDir, file)).size) throw new Error(`Uploaded asset incomplete: ${file}`);
  }
  if (release.draft && process.env.TRACE_KEEP_RELEASE_DRAFT !== '1') {
    const published = await apiJson(`${API}/releases/${release.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tag_name: TAG, draft: false, make_latest: 'true' }),
    });
    if (published.status !== 200) throw new Error(`Publish release failed: ${published.status}`);
  }

  // 3) verify release assets are publicly reachable
  const finalRel = await apiJson(`${API}/releases/${release.id}`);
  const names = (finalRel.json?.assets || []).map(a => a.name);
  console.log('final assets:', names.join(', '));
  if (!names.includes('latest.yml')) throw new Error('latest.yml missing from release assets!');
  console.log('DONE', finalRel.json.html_url);
}

main().catch(err => { console.error('FAILED:', err.message); process.exit(1); });
