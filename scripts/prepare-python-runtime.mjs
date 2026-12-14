import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'vendor', 'python-runtime');
const PY_VER = '3.12.10';
const IS_CI = process.env.GITHUB_ACTIONS === 'true';
const EMBED_URLS = IS_CI
  ? [
      `https://www.python.org/ftp/python/${PY_VER}/python-${PY_VER}-embed-amd64.zip`,
      `https://registry.npmmirror.com/-/binary/python/${PY_VER}/python-${PY_VER}-embed-amd64.zip`,
    ]
  : [
      `https://registry.npmmirror.com/-/binary/python/${PY_VER}/python-${PY_VER}-embed-amd64.zip`,
      `https://www.python.org/ftp/python/${PY_VER}/python-${PY_VER}-embed-amd64.zip`,
    ];

const PACKAGES = [
  'numpy',
  'matplotlib',
  'pandas',
  'seaborn',
  'scipy',
  'openpyxl',
  'adjustText',
  'lxml',
  'pymupdf<2',
  'reportlab',
];

const PIP_INDEX_URLS = IS_CI
  ? [
      'https://pypi.org/simple',
      'https://pypi.tuna.tsinghua.edu.cn/simple',
    ]
  : [
      'https://pypi.tuna.tsinghua.edu.cn/simple',
      'https://pypi.org/simple',
    ];

function findHostPipPython() {
  const candidates = [];
  const home = os.homedir();
  const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  candidates.push(
    path.join(localApp, 'Programs', 'Python', 'Python312', 'python.exe'),
    path.join(home, 'miniconda3', 'python.exe'),
    'D:\\Anaconda3\\python.exe',
    'C:\\Anaconda3\\python.exe',
    path.join(home, 'anaconda3', 'python.exe'),
    'python',
  );
  for (const cand of candidates) {
    if (path.isAbsolute(cand) && !fs.existsSync(cand)) continue;
    const probe = spawnSync(cand, ['-m', 'pip', '--version'], { encoding: 'utf8', windowsHide: true });
    if (probe.status === 0) return cand;
  }
  throw new Error('需要宿主机存在可用 pip 才能打包内置 Python 依赖（未找到 pip）。');
}

async function downloadBuffer(urls) {
  let lastErr = null;
  for (const url of urls) {
    try {
      console.log(`[python-runtime] downloading ${url}`);
      const res = await fetch(url, { redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ab = await res.arrayBuffer();
      if (ab.byteLength < 1_000_000) throw new Error(`zip too small (${ab.byteLength} bytes)`);
      return Buffer.from(ab);
    } catch (err) {
      lastErr = err;
      console.warn(`[python-runtime] mirror failed (${url}): ${err.message}`);
    }
  }
  throw lastErr || new Error('Failed to download Python embeddable package');
}

function pruneBloat(dir) {
  if (!fs.existsSync(dir)) return;
  const removableDirNames = new Set([
    '__pycache__',
    'tests',
    'sample_data',
    'benchmarks',
  ]);

  const walk = (cur) => {
    for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        // Keep matplotlib/testing? No, matplotlib doesn't need testing at runtime;
        // Keep scipy._lib._testutils? Better keep underscore dirs untouched!
        if (removableDirNames.has(ent.name) && !ent.name.startsWith('_')) {
          // Keep pandas/io/excel etc., only remove top-level test suites and sample_data
          fs.rmSync(full, { recursive: true, force: true });
          continue;
        }
        walk(full);
      } else if (/\.(?:pyc|pyo|pdb|a|lib|chm)$/i.test(ent.name)) {
        try { fs.unlinkSync(full); } catch { /* ignore */ }
      }
    }
  };
  walk(dir);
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

if (process.platform !== 'win32') {
  console.log('[python-runtime] Skipping Windows embeddable Python preparation on non-Windows host.');
  process.exit(0);
}

const force = process.argv.includes('--force');
const pyExe = path.join(OUT_DIR, 'python.exe');
const sitePackages = path.join(OUT_DIR, 'Lib', 'site-packages');

if (!force && fs.existsSync(pyExe) && fs.existsSync(path.join(sitePackages, 'matplotlib'))) {
  const quick = spawnSync(pyExe, ['-c', 'import matplotlib, numpy, pandas, seaborn, scipy, openpyxl, lxml, pymupdf, reportlab; print("READY")'], {
    encoding: 'utf8',
    windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot || 'C:\\Windows', TEMP: os.tmpdir(), TMP: os.tmpdir() },
  });
  if (quick.status === 0 && quick.stdout.includes('READY')) {
    console.log(`[python-runtime] Existing bundled Python runtime verified (${(dirSizeBytes(OUT_DIR) / 1024 / 1024).toFixed(1)} MB).`);
    process.exit(0);
  }
}

console.log('[python-runtime] Building self-contained Windows Python 3.12 scientific plotting runtime...');
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const zipBuf = await downloadBuffer(EMBED_URLS);
const zip = new AdmZip(zipBuf);
zip.extractAllTo(OUT_DIR, true);

// Configure python312._pth for fully isolated portable site-packages
const pthFile = path.join(OUT_DIR, 'python312._pth');
fs.writeFileSync(pthFile, [
  'python312.zip',
  '.',
  'Lib/site-packages',
  'import site',
  '',
].join('\r\n'), 'utf8');

fs.mkdirSync(sitePackages, { recursive: true });

const hostPipPython = findHostPipPython();
console.log(`[python-runtime] Installing plotting stack (${PACKAGES.join(', ')}) via ${hostPipPython}...`);

let installed = false;
for (const indexUrl of PIP_INDEX_URLS) {
  const args = [
    '-m', 'pip', 'install',
    '--target', sitePackages,
    '--platform', 'win_amd64',
    '--python-version', '312',
    '--implementation', 'cp',
    '--abi', 'cp312',
    '--only-binary=:all:',
    '--no-compile',
    '--upgrade',
    '-i', indexUrl,
    ...PACKAGES,
  ];
  const r = spawnSync(hostPipPython, args, { stdio: 'inherit', windowsHide: true });
  if (r.status === 0) {
    installed = true;
    break;
  }
  console.warn(`[python-runtime] pip install failed on ${indexUrl}, trying next mirror...`);
}
if (!installed) {
  throw new Error('安装内置 Python 科研绘图依赖失败');
}

console.log('[python-runtime] Trimming test suites and cache files to minimize installer size...');
pruneBloat(sitePackages);

// Clean isolated smoke test with ZERO host PATH / PYTHONPATH / PYTHONHOME
const smokeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-py-smoke-'));
try {
  const smokeCode = `
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import seaborn as sns
import scipy.stats as stats
import openpyxl
import adjustText
import lxml.etree as ET
import pymupdf
import reportlab
fig, ax = plt.subplots(figsize=(4, 3))
x = np.linspace(0, 6, 40)
ax.scatter(x, np.sin(x), color='#E64B35')
fig.savefig('smoke.svg', bbox_inches='tight')
print('BUNDLED_PYTHON_SMOKE_OK', matplotlib.__version__, np.__version__, pd.__version__, pymupdf.__version__)
`;
  const smokeRes = spawnSync(pyExe, ['-c', smokeCode], {
    cwd: smokeDir,
    encoding: 'utf8',
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot || 'C:\\Windows',
      TEMP: smokeDir,
      TMP: smokeDir,
      MPLCONFIGDIR: smokeDir,
    },
  });
  if (smokeRes.status !== 0 || !smokeRes.stdout.includes('BUNDLED_PYTHON_SMOKE_OK')) {
    throw new Error(`Bundled Python smoke test failed (exit=${smokeRes.status}):\n${smokeRes.stdout}\n${smokeRes.stderr}`);
  }
  const svgSize = fs.statSync(path.join(smokeDir, 'smoke.svg')).size;
  const totalMb = (dirSizeBytes(OUT_DIR) / 1024 / 1024).toFixed(1);
  console.log(`[python-runtime] ${smokeRes.stdout.trim()} | svg=${svgSize}B | total=${totalMb} MB`);
} finally {
  fs.rmSync(smokeDir, { recursive: true, force: true });
}
