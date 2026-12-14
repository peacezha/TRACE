import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'vendor', 'r-runtime');

const CRAN_MIRRORS = process.env.GITHUB_ACTIONS === 'true'
  ? [
      'https://cloud.r-project.org',
      'https://mirrors.tuna.tsinghua.edu.cn/CRAN',
    ]
  : [
      'https://mirrors.tuna.tsinghua.edu.cn/CRAN',
      'https://cloud.r-project.org',
    ];

const R_PACKAGES = [
  'ggplot2',
  'ggrepel',
  'patchwork',
  'cowplot',
  'pheatmap',
  'ggsci',
  'ggsignif',
  'svglite',
  'RColorBrewer',
  'viridisLite',
  'scales',
  'dplyr',
  'tidyr',
  'readxl',
  'UpSetR',
];

function findRscript(rootDir) {
  const x64 = path.join(rootDir, 'bin', 'x64', 'Rscript.exe');
  if (fs.existsSync(x64)) return x64;
  const base = path.join(rootDir, 'bin', 'Rscript.exe');
  if (fs.existsSync(base)) return base;
  return null;
}

function buildIsolatedREnv(rHome, tmpDir) {
  const rBin = path.join(rHome, 'bin', 'x64');
  const rLib = path.join(rHome, 'library');
  const sysRoot = process.env.SystemRoot || 'C:\\Windows';
  const minimalPath = `${rBin};${path.join(rHome, 'bin')};${sysRoot}\\System32;${sysRoot}`;
  return {
    ...process.env,
    TEMP: tmpDir,
    TMP: tmpDir,
    R_HOME: rHome,
    R_LIBS: rLib,
    R_LIBS_USER: rLib,
    R_LIBS_SITE: rLib,
    R_USER: tmpDir,
    PATH: minimalPath,
    Path: minimalPath,
  };
}

function dirSizeBytes(dir) {
  let total = 0;
  const walk = (cur) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) walk(full);
      else total += fs.statSync(full).size;
    }
  };
  walk(dir);
  return total;
}

function pruneRBloat(rHome) {
  // Remove 32-bit binaries, heavy docs, Tcl/Tk GUI, translations not needed for headless plotting
  for (const rel of ['doc', 'tests', 'Tcl', 'src', path.join('bin', 'i386')]) {
    fs.rmSync(path.join(rHome, rel), { recursive: true, force: true });
  }
  const libDir = path.join(rHome, 'library');
  if (!fs.existsSync(libDir)) return;
  const pruneNames = new Set(['doc', 'html', 'help', 'demo', 'tests', 'testthat']);
  for (const pkg of fs.readdirSync(libDir, { withFileTypes: true })) {
    if (!pkg.isDirectory()) continue;
    const pkgPath = path.join(libDir, pkg.name);
    for (const sub of pruneNames) {
      fs.rmSync(path.join(pkgPath, sub), { recursive: true, force: true });
    }
    // Remove 32-bit dlls inside package libs/i386 if present
    fs.rmSync(path.join(pkgPath, 'libs', 'i386'), { recursive: true, force: true });
  }
}

async function resolveLatestWindowsRInstaller() {
  for (const mirror of CRAN_MIRRORS) {
    try {
      const baseUrl = `${mirror}/bin/windows/base/`;
      const res = await fetch(baseUrl, { redirect: 'follow' });
      if (!res.ok) continue;
      const html = await res.text();
      const match = html.match(/href="(R-4\.\d+\.\d+-win\.exe)"/i);
      if (match) {
        return { mirror, filename: match[1], url: `${baseUrl}${match[1]}` };
      }
    } catch { /* try next mirror */ }
  }
  throw new Error('无法从 CRAN 镜像获取最新的 Windows R 安装包地址');
}

async function downloadFile(url, destFile) {
  console.log(`[r-runtime] downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} downloading ${url}`);
  const ab = await res.arrayBuffer();
  if (ab.byteLength < 30_000_000) throw new Error(`Downloaded R installer too small (${ab.byteLength} bytes)`);
  fs.writeFileSync(destFile, Buffer.from(ab));
}

if (process.platform !== 'win32') {
  console.log('[r-runtime] Skipping Windows portable R preparation on non-Windows host.');
  process.exit(0);
}

const force = process.argv.includes('--force');
const existingRscript = findRscript(OUT_DIR);
if (!force && existingRscript && fs.existsSync(path.join(OUT_DIR, 'library', 'ggplot2'))) {
  pruneRBloat(OUT_DIR);
  const tmpCheck = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-r-check-'));
  try {
    const check = spawnSync(
      existingRscript,
      ['--vanilla', '-e', 'suppressPackageStartupMessages({library(ggplot2);library(ggrepel);library(patchwork);library(pheatmap);library(ggsci);library(svglite);cat("R_READY")})'],
      { encoding: 'utf8', windowsHide: true, env: buildIsolatedREnv(OUT_DIR, tmpCheck) },
    );
    if (check.status === 0 && check.stdout.includes('R_READY')) {
      console.log(`[r-runtime] Existing bundled R runtime verified (${(dirSizeBytes(OUT_DIR) / 1024 / 1024).toFixed(1)} MB).`);
      process.exit(0);
    }
  } finally {
    fs.rmSync(tmpCheck, { recursive: true, force: true });
  }
}

console.log('[r-runtime] Building self-contained Windows R scientific plotting runtime...');
const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-r-build-'));
const stageDir = path.join(workDir, 'r-stage');
const installerCacheDir = path.join(os.tmpdir(), 'trace-r-cache');
fs.mkdirSync(installerCacheDir, { recursive: true });

try {
  const { mirror, filename, url } = await resolveLatestWindowsRInstaller();
  const installerPath = path.join(installerCacheDir, filename);
  if (!fs.existsSync(installerPath) || fs.statSync(installerPath).size < 30_000_000) {
    await downloadFile(url, installerPath);
  } else {
    console.log(`[r-runtime] Using cached installer ${installerPath}`);
  }

  console.log(`[r-runtime] Silently unpacking ${filename} into temporary staging directory...`);
  const unpack = spawnSync(
    installerPath,
    [
      '/VERYSILENT',
      '/SUPPRESSMSGBOXES',
      '/NORESTART',
      '/CURRENTUSER',
      '/NOICONS',
      '/TASKS=""',
      `/DIR=${stageDir}`,
    ],
    { stdio: 'inherit', windowsHide: true },
  );
  if (unpack.status !== 0 || !findRscript(stageDir)) {
    throw new Error(`Unpacking R installer failed (exit=${unpack.status})`);
  }

  // Copy portable runtime files into vendor/r-runtime and immediately uninstall staging to leave ZERO registry entries
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const sub of ['bin', 'etc', 'library', 'modules', 'share']) {
    const src = path.join(stageDir, sub);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(OUT_DIR, sub), { recursive: true });
    }
  }
  for (const file of ['COPYING', 'README']) {
    const src = path.join(stageDir, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(OUT_DIR, file));
  }

  const uninstaller = path.join(stageDir, 'unins000.exe');
  if (fs.existsSync(uninstaller)) {
    console.log('[r-runtime] Cleaning temporary Windows uninstall registration...');
    spawnSync(uninstaller, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { windowsHide: true });
  }

  const rscript = findRscript(OUT_DIR);
  if (!rscript) throw new Error('Copied vendor/r-runtime is missing Rscript.exe');

  console.log(`[r-runtime] Installing publication R plotting packages (${R_PACKAGES.join(', ')}) from ${mirror}...`);
  const libPosix = path.join(OUT_DIR, 'library').replaceAll('\\', '/');
  const pkgVec = R_PACKAGES.map(p => `'${p}'`).join(', ');
  const installScript = `
options(timeout = 300, install.packages.check.source = 'no')
pkgs <- c(${pkgVec})
repos <- c('${mirror}', 'https://cloud.r-project.org')
install.packages(pkgs, lib = '${libPosix}', repos = repos, type = 'binary', dependencies = c('Depends', 'Imports', 'LinkingTo'))
missing <- pkgs[!vapply(pkgs, function(p) requireNamespace(p, quietly = TRUE, lib.loc = '${libPosix}'), logical(1))]
if (length(missing) > 0) {
  stop(paste('Missing R packages after install:', paste(missing, collapse = ', ')))
}
cat('ALL_R_PKGS_INSTALLED\\n')
`;
  const installFile = path.join(workDir, 'install_pkgs.R');
  fs.writeFileSync(installFile, installScript, 'utf8');

  const instEnv = { ...buildIsolatedREnv(OUT_DIR, workDir) };
  if (process.env.HTTP_PROXY) instEnv.HTTP_PROXY = process.env.HTTP_PROXY;
  if (process.env.HTTPS_PROXY) instEnv.HTTPS_PROXY = process.env.HTTPS_PROXY;

  const instRes = spawnSync(rscript, ['--vanilla', installFile], {
    stdio: 'inherit',
    windowsHide: true,
    env: instEnv,
  });
  const missingAfter = R_PACKAGES.filter(p => !fs.existsSync(path.join(OUT_DIR, 'library', p, 'DESCRIPTION')));
  if (missingAfter.length > 0) {
    throw new Error(`Installing R plotting packages failed (exit=${instRes.status}), missing: ${missingAfter.join(', ')}`);
  }

  console.log('[r-runtime] Trimming docs, tests, and 32-bit binaries...');
  pruneRBloat(OUT_DIR);

  // Isolated zero-host-PATH smoke test rendering a ggplot2 + ggrepel + ggsci + svglite SVG
  const smokeDir = path.join(workDir, 'smoke');
  fs.mkdirSync(smokeDir, { recursive: true });
  const smokeScript = `
suppressPackageStartupMessages({
  library(ggplot2)
  library(ggrepel)
  library(patchwork)
  library(pheatmap)
  library(ggsci)
  library(ggsignif)
  library(svglite)
  library(dplyr)
  library(tidyr)
  library(readxl)
  library(survival)
})
df <- data.frame(
  gene = c('TP53', 'BRCA1', 'EGFR', 'PTEN', 'MYC', 'RB1'),
  log2FC = c(3.4, 2.8, 3.9, -3.2, 2.5, -2.4),
  negLogP = c(15.6, 12.4, 17.7, 14.1, 10.1, 8.5),
  status = c('Up', 'Up', 'Up', 'Down', 'Up', 'Down')
)
p <- ggplot(df, aes(log2FC, negLogP, color = status)) +
  geom_point(size = 3) +
  geom_text_repel(aes(label = gene), size = 3.2) +
  scale_color_npg() +
  theme_classic(base_size = 11) +
  labs(title = 'R Bundled Volcano Smoke Test')
svglite::svglite('smoke_r.svg', width = 5, height = 4)
print(p)
dev.off()
cat('BUNDLED_R_SMOKE_OK', R.version.string, '\\n')
`;
  const smokeFile = path.join(smokeDir, 'smoke.R');
  fs.writeFileSync(smokeFile, smokeScript, 'utf8');

  const smokeRes = spawnSync(rscript, ['--vanilla', smokeFile], {
    cwd: smokeDir,
    encoding: 'utf8',
    windowsHide: true,
    env: buildIsolatedREnv(OUT_DIR, smokeDir),
  });
  if (smokeRes.status !== 0 || !smokeRes.stdout.includes('BUNDLED_R_SMOKE_OK')) {
    throw new Error(`Bundled R smoke test failed (exit=${smokeRes.status}):\n${smokeRes.stdout}\n${smokeRes.stderr}`);
  }
  const svgSize = fs.statSync(path.join(smokeDir, 'smoke_r.svg')).size;
  const totalMb = (dirSizeBytes(OUT_DIR) / 1024 / 1024).toFixed(1);
  console.log(`[r-runtime] ${smokeRes.stdout.trim()} | svg=${svgSize}B | total=${totalMb} MB`);
} finally {
  fs.rmSync(workDir, { recursive: true, force: true });
}
