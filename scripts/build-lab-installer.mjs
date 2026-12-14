import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { build } from 'electron-builder';
import * as yaml from 'js-yaml';
import { windowsPackageConfig } from './windows-package-config.mjs';

const root = process.cwd();
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const config = windowsPackageConfig(root, structuredClone(pkg.build));
config.electronDist = 'node_modules/electron/dist';
// package.json.build.publish 已声明 GitHub Releases 发布配置；避免与传入 config 重复 deepAssign
delete config.publish;

await build({ config, publish: 'never' });

// 确保输出目录存在完整的在线更新三件套（.exe + .blockmap + latest.yml）
const outDir = path.resolve(root, config.directories?.output || `release-lab-${pkg.version}`);
const installerName = `TRACE-Lab-Setup-${pkg.version}-x64.exe`;
const installerPath = path.join(outDir, installerName);
const blockmapPath = `${installerPath}.blockmap`;
const latestYmlPath = path.join(outDir, 'latest.yml');

if (!fs.existsSync(installerPath)) {
  throw new Error(`Expected installer not found: ${installerPath}`);
}

const stat = fs.statSync(installerPath);
const hash = crypto.createHash('sha512');
for await (const chunk of fs.createReadStream(installerPath)) {
  hash.update(chunk);
}
const sha512 = hash.digest('base64');

if (!fs.existsSync(latestYmlPath)) {
  const manifest = {
    version: pkg.version,
    files: [
      {
        url: installerName,
        sha512,
        size: stat.size,
      },
    ],
    path: installerName,
    sha512,
    releaseDate: new Date().toISOString(),
  };
  fs.writeFileSync(latestYmlPath, yaml.dump(manifest, { lineWidth: -1 }), 'utf8');
  console.log('[build-lab-installer] Generated latest.yml:', latestYmlPath);
} else {
  const manifest = yaml.load(fs.readFileSync(latestYmlPath, 'utf8'));
  const entry = manifest?.files?.find(file => file.url === installerName);
  if (manifest?.version !== pkg.version || manifest?.path !== installerName
    || manifest.sha512 !== sha512 || entry?.sha512 !== sha512 || entry.size !== stat.size) {
    throw new Error('latest.yml does not match the newly built installer');
  }
  console.log('[build-lab-installer] Verified latest.yml:', latestYmlPath);
}

const appUpdateYml = path.join(outDir, 'win-unpacked', 'resources', 'app-update.yml');
console.log('[build-lab-installer] Artifacts ready:');
console.log(`  - ${installerName} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
console.log(`  - ${path.basename(blockmapPath)} (${fs.existsSync(blockmapPath) ? 'OK' : 'MISSING'})`);
console.log(`  - latest.yml (${fs.existsSync(latestYmlPath) ? 'OK' : 'MISSING'})`);
console.log(`  - win-unpacked/resources/app-update.yml (${fs.existsSync(appUpdateYml) ? 'OK' : 'fallback runtime feed'})`);
