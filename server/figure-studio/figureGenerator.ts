import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { streamText, stepCountIs, tool, zodSchema } from 'ai';
import { z } from 'zod';
import type { SFTPWrapper } from 'ssh2';
import { buildModel } from '../ai/agentRunner';
import { needsReasoningContentPassback } from '../ai/thinkingCompat';
import { APP_ROOT, appPath, dataPath, ensureDir } from '../paths';
import type { AIProfile } from '../ai/types';
import {
  JOURNAL_STYLES,
  SCIENTIFIC_FIGURES_PALETTES,
  type ArtboardConfig,
  type CanvasItem,
  type CanvasOperation,
  type FigureDataSource,
  type FigureScriptMeta,
  type FigureStudioChatEvent,
  type JournalStyleId,
} from '../../shared/figureStudio';
import { figureRunsDir, readTablePrefix, saveGeneratedAsset } from './figureStore';
import {
  autoSelectPlottingSkills,
  buildPlottingSkillsCatalogSummary,
  readPlottingSkillContent,
} from './plottingSkills';
import { decomposeSvgToCanvasLayers } from './svgDecomposer';

export interface ClusterExecContext {
  sessionId: string;
  label: string;
  home?: string;
  execDetailed: (command: string, timeoutMs?: number) => Promise<{ stdout: string; stderr: string; exitCode: number | null }>;
  getSftp: () => Promise<SFTPWrapper>;
}

/** 清理 AI 生成的矢量 SVG 中的脚本与危险属性，保留全部绘图与渐变/箭头矢量原语。 */
export function sanitizeSvgMarkup(raw: string): string {
  let svg = String(raw || '').trim();
  if (!svg) return '';
  // 提取首个完整 <svg ...>...</svg> 块
  const match = svg.match(/<svg[\s\S]*?<\/svg>/i);
  if (match) svg = match[0];
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, 'blocked:');
  if (!/^<svg\b/i.test(svg)) return '';
  return svg;
}

function parseSvgDimensions(svgText: string): { width: number; height: number } {
  const vb = svgText.match(/viewBox\s*=\s*["']\s*[\d.-]+\s+[\d.-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  if (vb) {
    const w = Number(vb[1]);
    const h = Number(vb[2]);
    if (w > 10 && h > 10) return { width: w, height: h };
  }
  const wm = svgText.match(/\bwidth\s*=\s*["']([\d.]+)/i);
  const hm = svgText.match(/\bheight\s*=\s*["']([\d.]+)/i);
  const w = wm ? Number(wm[1]) : 540;
  const h = hm ? Number(hm[1]) : 400;
  return {
    width: Number.isFinite(w) && w > 20 ? w : 540,
    height: Number.isFinite(h) && h > 20 ? h : 400,
  };
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } {
  if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    if (w > 10 && h > 10) return { width: w, height: h };
  }
  return { width: 540, height: 400 };
}

function fitToBox(origW: number, origH: number, maxW: number, maxH: number): { width: number; height: number } {
  const scale = Math.min(maxW / Math.max(1, origW), maxH / Math.max(1, origH), 1.4);
  return {
    width: Math.max(180, Math.round(origW * scale)),
    height: Math.max(140, Math.round(origH * scale)),
  };
}

function runCommandAsync(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
  timeoutMs = 90_000,
  signal?: AbortSignal,
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise(resolve => {
    signal?.throwIfAborted();
    const child = spawn(cmd, args, { cwd, env, windowsHide: true, signal });
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = (res: { stdout: string; stderr: string; exitCode: number | null }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(res);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      finish({ stdout, stderr: `${stderr}\n[timeout after ${timeoutMs}ms]`, exitCode: -1 });
    }, timeoutMs);
    timer.unref?.();
    child.stdout.on('data', d => { stdout += d.toString(); if (stdout.length > 60_000) stdout = stdout.slice(-40_000); });
    child.stderr.on('data', d => { stderr += d.toString(); if (stderr.length > 60_000) stderr = stderr.slice(-40_000); });
    child.on('error', err => finish({ stdout, stderr: `${stderr}\n${err.message}`, exitCode: -1 }));
    child.on('close', code => finish({ stdout, stderr, exitCode: code }));
  });
}

function resolveScientificFiguresScriptsDir(): string | null {
  const candidates = [
    appPath('skills', 'scientific-figures', 'scripts').replace(
      `${path.sep}app.asar${path.sep}`,
      `${path.sep}app.asar.unpacked${path.sep}`,
    ),
    appPath('skills', 'scientific-figures', 'scripts'),
  ];
  for (const cand of candidates) {
    try {
      if (fs.existsSync(path.join(cand, 'studio.py'))) return cand;
    } catch { /* ignore */ }
  }
  return null;
}

function buildPythonPreamble(journalStyle: JournalStyleId = 'sf-estuary'): string {
  const style = JOURNAL_STYLES[journalStyle] || JOURNAL_STYLES['sf-estuary'] || JOURNAL_STYLES.nature;
  const pal = JSON.stringify(style.palette);
  const sfPalettesJson = JSON.stringify(SCIENTIFIC_FIGURES_PALETTES);
  const sfScriptsDir = resolveScientificFiguresScriptsDir();
  const isSerif = journalStyle === 'minimal-mono';
  const fonts = isSerif
    ? ['Times New Roman', 'Noto Serif CJK SC', 'SimSun', 'DejaVu Serif']
    : ['Arial', 'Helvetica', 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'SimHei', 'DejaVu Sans'];
  return [
    'import os as _os, sys as _sys',
    ...(sfScriptsDir
      ? [`_SF_SCRIPTS_DIR = ${JSON.stringify(sfScriptsDir)}`, 'if _os.path.isdir(_SF_SCRIPTS_DIR) and _SF_SCRIPTS_DIR not in _sys.path: _sys.path.insert(0, _SF_SCRIPTS_DIR)']
      : []),
    `TRACE_JOURNAL_STYLE = ${JSON.stringify(style.id)}`,
    `TRACE_PALETTE = ${pal}`,
    `SCIENTIFIC_FIGURES_PALETTES = ${sfPalettesJson}`,
    'def sf_palette(name="Estuary"): return list(SCIENTIFIC_FIGURES_PALETTES.get(name, TRACE_PALETTE))',
    'try:',
    '    import matplotlib as _mpl',
    '    _mpl.use("Agg")',
    '    import matplotlib.pyplot as _plt',
    '    from cycler import cycler as _cycler',
    `    _plt.rcParams["font.family"] = ${JSON.stringify(isSerif ? 'serif' : 'sans-serif')}`,
    `    _plt.rcParams["font.sans-serif"] = ${JSON.stringify(fonts)}`,
    `    _plt.rcParams["font.serif"] = ${JSON.stringify(fonts)}`,
    '    _plt.rcParams["axes.unicode_minus"] = False',
    '    _plt.rcParams["svg.fonttype"] = "none"',
    '    _plt.rcParams["pdf.fonttype"] = 42',
    '    _plt.rcParams["image.interpolation"] = "none"',
    '    _plt.rcParams["figure.facecolor"] = "white"',
    '    _plt.rcParams["axes.facecolor"] = "white"',
    '    _plt.rcParams["savefig.facecolor"] = "white"',
    '    _plt.rcParams["savefig.dpi"] = 300',
    '    _plt.rcParams["axes.spines.top"] = False',
    '    _plt.rcParams["axes.spines.right"] = False',
    '    _plt.rcParams["axes.linewidth"] = 0.62',
    '    _plt.rcParams["axes.edgecolor"] = "black"',
    '    _plt.rcParams["axes.labelcolor"] = "black"',
    '    _plt.rcParams["text.color"] = "black"',
    '    _plt.rcParams["xtick.color"] = "black"',
    '    _plt.rcParams["ytick.color"] = "black"',
    '    _plt.rcParams["xtick.direction"] = "out"',
    '    _plt.rcParams["ytick.direction"] = "out"',
    '    _plt.rcParams["xtick.major.width"] = 0.55',
    '    _plt.rcParams["ytick.major.width"] = 0.55',
    '    _plt.rcParams["xtick.major.size"] = 2.6',
    '    _plt.rcParams["ytick.major.size"] = 2.6',
    '    _plt.rcParams["font.size"] = 8.5',
    '    _plt.rcParams["axes.titlesize"] = 9.8',
    '    _plt.rcParams["axes.titleweight"] = "bold"',
    '    _plt.rcParams["axes.titlepad"] = 6',
    '    _plt.rcParams["axes.labelsize"] = 8.8',
    '    _plt.rcParams["xtick.labelsize"] = 7.8',
    '    _plt.rcParams["ytick.labelsize"] = 7.8',
    '    _plt.rcParams["legend.fontsize"] = 7.6',
    '    _plt.rcParams["legend.frameon"] = False',
    '    _plt.rcParams["axes.prop_cycle"] = _cycler(color=TRACE_PALETTE)',
    '    def trace_polish_ax(ax, grid_axis=None, closed_box=False):',
    '        if closed_box:',
    '            for _s in ax.spines.values(): _s.set(visible=True, linewidth=0.58, color="black")',
    '        else:',
    '            ax.spines["top"].set_visible(False)',
    '            ax.spines["right"].set_visible(False)',
    '            ax.spines["left"].set_linewidth(0.62)',
    '            ax.spines["bottom"].set_linewidth(0.62)',
    '        ax.tick_params(direction="out", length=2.6, width=0.55, colors="black")',
    '        if grid_axis:',
    '            ax.grid(True, axis=grid_axis, linestyle=":", linewidth=0.48, color="#CBD5E1", alpha=0.75)',
    '            ax.set_axisbelow(True)',
    '        return ax',
    'except Exception:',
    '    pass',
    '',
  ].join('\n');
}

function buildRPreamble(journalStyle: JournalStyleId = 'nature'): string {
  const style = JOURNAL_STYLES[journalStyle] || JOURNAL_STYLES.nature;
  const rPal = style.palette.map(c => JSON.stringify(c)).join(', ');
  return [
    `TRACE_JOURNAL_STYLE <- ${JSON.stringify(style.id)}`,
    `TRACE_PALETTE <- c(${rPal})`,
    'if (requireNamespace("ggplot2", quietly = TRUE)) {',
    '  trace_theme_pub <- function(base_size = 10, base_family = "sans") {',
    '    ggplot2::theme_classic(base_size = base_size, base_family = base_family) +',
    '      ggplot2::theme(',
    '        plot.background = ggplot2::element_rect(fill = "#FFFFFF", color = NA),',
    '        panel.background = ggplot2::element_rect(fill = "#FFFFFF", color = NA),',
    '        axis.line = ggplot2::element_line(color = "#1E293B", linewidth = 0.45),',
    '        axis.ticks = ggplot2::element_line(color = "#1E293B", linewidth = 0.42),',
    '        axis.ticks.length = grid::unit(3, "pt"),',
    '        axis.text = ggplot2::element_text(color = "#1E293B", size = base_size * 0.88),',
    '        axis.title = ggplot2::element_text(color = "#0F172A", size = base_size, face = "plain"),',
    '        plot.title = ggplot2::element_text(color = "#0F172A", size = base_size * 1.12, face = "bold", hjust = 0, margin = ggplot2::margin(b = 6)),',
    '        plot.subtitle = ggplot2::element_text(color = "#475569", size = base_size * 0.9, margin = ggplot2::margin(b = 6)),',
    '        legend.background = ggplot2::element_blank(),',
    '        legend.key = ggplot2::element_blank(),',
    '        legend.title = ggplot2::element_text(color = "#0F172A", size = base_size * 0.9, face = "bold"),',
    '        legend.text = ggplot2::element_text(color = "#1E293B", size = base_size * 0.85),',
    '        strip.background = ggplot2::element_blank(),',
    '        strip.text = ggplot2::element_text(color = "#0F172A", size = base_size * 0.95, face = "bold"),',
    '        plot.margin = ggplot2::margin(10, 12, 10, 10)',
    '      )',
    '  }',
    '  ggplot2::theme_set(trace_theme_pub())',
    '  options(ggplot2.discrete.colour = TRACE_PALETTE, ggplot2.discrete.fill = TRACE_PALETTE)',
    '}',
    '',
  ].join('\n');
}

const JS_PLOT_PREAMBLE = `
const fs = require('node:fs');
const path = require('node:path');
const _tracePlot = {
  escXml(s) {
    return String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  },
  readTable(filePath) {
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\\uFEFF/, '');
    if (filePath.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    }
    const lines = raw.split(/\\r?\\n/).filter(l => l.trim().length > 0);
    if (lines.length === 0) return [];
    const delim = (lines[0].split('\\t').length > lines[0].split(',').length) ? '\\t' : ',';
    const parseLine = (line) => {
      const out = [];
      let cur = '';
      let inQ = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
          else inQ = !inQ;
        } else if (ch === delim && !inQ) {
          out.push(cur.trim()); cur = '';
        } else cur += ch;
      }
      out.push(cur.trim());
      return out;
    };
    const headers = parseLine(lines[0]);
    return lines.slice(1).map(l => {
      const vals = parseLine(l);
      const obj = {};
      headers.forEach((h, idx) => {
        const v = vals[idx] ?? '';
        const n = Number(v);
        obj[h] = (v !== '' && Number.isFinite(n)) ? n : v;
      });
      return obj;
    });
  },
  saveSvg(filename, svg) {
    const out = filename.endsWith('.svg') ? filename : filename + '.svg';
    fs.writeFileSync(out, svg, 'utf8');
    return out;
  },
  mean(arr) {
    const nums = arr.filter(Number.isFinite);
    return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
  },
  sd(arr) {
    const nums = arr.filter(Number.isFinite);
    if (nums.length < 2) return 0;
    const m = _tracePlot.mean(nums);
    return Math.sqrt(nums.reduce((s, v) => s + (v - m) ** 2, 0) / (nums.length - 1));
  },
  quantile(arr, q) {
    const nums = arr.filter(Number.isFinite).sort((a, b) => a - b);
    if (!nums.length) return 0;
    const pos = (nums.length - 1) * q;
    const base = Math.floor(pos);
    const rest = pos - base;
    return nums[base + 1] !== undefined ? nums[base] + rest * (nums[base + 1] - nums[base]) : nums[base];
  },
};
`;

interface DetectedRuntimeInfo {
  python: { cmd: string; extraArgs: string[]; packages: string[]; bundled?: boolean } | null;
  rscript: { cmd: string; rHome?: string; rLib?: string; packages: string[]; bundled?: boolean } | null;
  node: { cmd: string; runAsNode: boolean };
  checkedAt: number;
}

let cachedRuntimeInfo: DetectedRuntimeInfo | null = null;

function resolveBundledPythonPath(): string | null {
  const binName = process.platform === 'win32' ? 'python.exe' : 'bin/python3';
  const candidates: string[] = [];
  // 1. Packaged Electron extraResources -> <installDir>/resources/python-runtime/python.exe
  const resourcesPath = (process as any).resourcesPath as string | undefined;
  if (resourcesPath) {
    candidates.push(path.join(resourcesPath, 'python-runtime', binName));
  }
  // 2. When backend runs as child process (ELECTRON_RUN_AS_NODE), APP_ROOT is .../resources/app.asar
  //    so path.dirname(APP_ROOT) is .../resources/
  candidates.push(
    path.join(path.dirname(APP_ROOT), 'python-runtime', binName),
    path.join(APP_ROOT, 'vendor', 'python-runtime', binName),
    appPath('vendor', 'python-runtime', binName).replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`),
  );
  for (const cand of candidates) {
    try {
      if (cand && fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
    } catch { /* ignore */ }
  }
  return null;
}

function resolveBundledRRuntime(): { cmd: string; rHome: string; rLib: string } | null {
  const roots: string[] = [];
  const resourcesPath = (process as any).resourcesPath as string | undefined;
  if (resourcesPath) {
    roots.push(path.join(resourcesPath, 'r-runtime'));
  }
  roots.push(
    path.join(path.dirname(APP_ROOT), 'r-runtime'),
    path.join(APP_ROOT, 'vendor', 'r-runtime'),
    appPath('vendor', 'r-runtime').replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`),
  );
  for (const rHome of roots) {
    const bins = process.platform === 'win32'
      ? [path.join(rHome, 'bin', 'x64', 'Rscript.exe'), path.join(rHome, 'bin', 'Rscript.exe')]
      : [path.join(rHome, 'bin', 'Rscript')];
    for (const cmd of bins) {
      try {
        if (fs.existsSync(cmd) && fs.statSync(cmd).isFile()) {
          return { cmd, rHome, rLib: path.join(rHome, 'library') };
        }
      } catch { /* ignore */ }
    }
  }
  return null;
}

function buildRSpawnEnv(
  baseEnv: NodeJS.ProcessEnv,
  rInfo: { rHome?: string; rLib?: string },
): NodeJS.ProcessEnv {
  if (!rInfo.rHome) return baseEnv;
  const rBinX64 = path.join(rInfo.rHome, 'bin', 'x64');
  const rBin = path.join(rInfo.rHome, 'bin');
  const extra = [rBinX64, rBin].filter(p => fs.existsSync(p));
  const sep = path.delimiter;
  const curPath = baseEnv.PATH || baseEnv.Path || '';
  const merged = [...extra, curPath].filter(Boolean).join(sep);
  return {
    ...baseEnv,
    R_HOME: rInfo.rHome,
    ...(rInfo.rLib ? { R_LIBS: rInfo.rLib, R_LIBS_USER: rInfo.rLib, R_LIBS_SITE: rInfo.rLib } : {}),
    PATH: merged,
    Path: merged,
  };
}

function isWindowsStorePythonStub(exePath: string): boolean {
  return /\\Microsoft\\WindowsApps\\python/i.test(exePath);
}

function buildPythonSpawnEnv(baseEnv: NodeJS.ProcessEnv, pythonExe: string): NodeJS.ProcessEnv {
  if (process.platform !== 'win32' || !path.isAbsolute(pythonExe)) return baseEnv;
  const pyDir = path.dirname(pythonExe);
  const extraPaths = [
    pyDir,
    path.join(pyDir, 'Scripts'),
    path.join(pyDir, 'Library', 'bin'),
    path.join(pyDir, 'Library', 'usr', 'bin'),
    path.join(pyDir, 'DLLs'),
  ].filter(p => fs.existsSync(p));
  const sep = path.delimiter;
  const curPath = baseEnv.PATH || baseEnv.Path || '';
  const merged = [...extraPaths, curPath].filter(Boolean).join(sep);
  return { ...baseEnv, PATH: merged, Path: merged };
}

function addExistingDirsMatching(root: string, prefix: string, subRel: string, target: string[]): void {
  try {
    if (!fs.existsSync(root)) return;
    const ents = fs.readdirSync(root, { withFileTypes: true })
      .filter(e => e.isDirectory() && e.name.toLowerCase().startsWith(prefix.toLowerCase()))
      .sort((a, b) => b.name.localeCompare(a.name));
    for (const ent of ents) {
      const full = path.join(root, ent.name, subRel);
      if (fs.existsSync(full)) target.push(full);
    }
  } catch { /* ignore */ }
}

async function collectPythonCandidates(): Promise<Array<{ cmd: string; extraArgs: string[] }>> {
  const seen = new Set<string>();
  const out: Array<{ cmd: string; extraArgs: string[] }> = [];
  const push = (cmd: string, extraArgs: string[] = []) => {
    const clean = cmd.trim().replace(/^"(.*)"$/, '$1');
    if (!clean) return;
    if (process.platform === 'win32' && isWindowsStorePythonStub(clean)) return;
    const key = `${clean.toLowerCase()}::${extraArgs.join(' ')}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ cmd: clean, extraArgs });
  };

  if (process.env.TRACE_PYTHON && fs.existsSync(process.env.TRACE_PYTHON)) {
    push(process.env.TRACE_PYTHON);
  }
  if (process.env.CONDA_PREFIX) {
    const p = process.platform === 'win32'
      ? path.join(process.env.CONDA_PREFIX, 'python.exe')
      : path.join(process.env.CONDA_PREFIX, 'bin', 'python');
    if (fs.existsSync(p)) push(p);
  }

  // Ask OS PATH resolver first, stripping Windows Store stubs
  if (process.platform === 'win32') {
    const whereRes = await runCommandAsync('where.exe', ['python'], process.cwd(), process.env, 3000);
    if (whereRes.exitCode === 0) {
      for (const line of whereRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && !isWindowsStorePythonStub(trimmed) && fs.existsSync(trimmed)) {
          push(trimmed);
        }
      }
    }
    const home = os.homedir();
    const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    const knownWin = [
      path.join(home, 'miniconda3', 'python.exe'),
      path.join(home, 'anaconda3', 'python.exe'),
      path.join(home, 'miniforge3', 'python.exe'),
      path.join(home, 'mambaforge', 'python.exe'),
      path.join(localApp, 'miniconda3', 'python.exe'),
      path.join(localApp, 'anaconda3', 'python.exe'),
      'C:\\Anaconda3\\python.exe',
      'D:\\Anaconda3\\python.exe',
      'C:\\Miniconda3\\python.exe',
      'D:\\Miniconda3\\python.exe',
      'C:\\ProgramData\\Anaconda3\\python.exe',
      'C:\\ProgramData\\Miniconda3\\python.exe',
    ];
    for (const p of knownWin) {
      if (fs.existsSync(p)) push(p);
    }
    const dynamicWin: string[] = [];
    addExistingDirsMatching(path.join(localApp, 'Programs', 'Python'), 'Python3', 'python.exe', dynamicWin);
    addExistingDirsMatching('C:\\', 'Python3', 'python.exe', dynamicWin);
    for (const p of dynamicWin) push(p);
    push('py', ['-3']);
  } else {
    const whichRes = await runCommandAsync('which', ['-a', 'python3', 'python'], process.cwd(), process.env, 3000);
    if (whichRes.stdout) {
      for (const line of whichRes.stdout.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed && fs.existsSync(trimmed)) push(trimmed);
      }
    }
    const home = os.homedir();
    for (const p of [
      '/opt/homebrew/bin/python3',
      '/usr/local/bin/python3',
      path.join(home, 'miniconda3', 'bin', 'python3'),
      path.join(home, 'anaconda3', 'bin', 'python3'),
      path.join(home, 'miniforge3', 'bin', 'python3'),
      '/usr/bin/python3',
    ]) {
      if (fs.existsSync(p)) push(p);
    }
  }
  return out;
}

async function resolveBestLocalRscript(): Promise<DetectedRuntimeInfo['rscript']> {
  const rProbe = 'pkgs <- c("ggplot2","ggrepel","patchwork","cowplot","pheatmap","ggsci","ggsignif","svglite","dplyr","tidyr","readxl","UpSetR","survival"); ok <- pkgs[vapply(pkgs, function(p) requireNamespace(p, quietly=TRUE), logical(1))]; cat("R_OK:", paste(ok, collapse=","), "\\n", sep="")';

  const bundled = resolveBundledRRuntime();
  if (bundled) {
    const env = buildRSpawnEnv(process.env, bundled);
    const r = await runCommandAsync(bundled.cmd, ['--vanilla', '-e', rProbe], process.cwd(), env, 6000);
    if (r.exitCode === 0 && r.stdout.includes('R_OK:')) {
      const m = r.stdout.match(/R_OK:([^\r\n]*)/);
      const packages = (m?.[1] || '').split(',').map(s => s.trim()).filter(Boolean);
      return { cmd: bundled.cmd, rHome: bundled.rHome, rLib: bundled.rLib, packages, bundled: true };
    }
  }

  let hostCmd: string | null = null;
  if (process.platform === 'win32') {
    const whereRes = await runCommandAsync('where.exe', ['Rscript'], process.cwd(), process.env, 2500);
    if (whereRes.exitCode === 0) {
      hostCmd = whereRes.stdout.split(/\r?\n/).map(s => s.trim()).find(s => s && fs.existsSync(s)) || null;
    }
    if (!hostCmd) {
      const candidates: string[] = [];
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
      addExistingDirsMatching('C:\\Program Files\\R', 'R-', path.join('bin', 'x64', 'Rscript.exe'), candidates);
      addExistingDirsMatching('C:\\Program Files\\R', 'R-', path.join('bin', 'Rscript.exe'), candidates);
      addExistingDirsMatching(path.join(localApp, 'Programs', 'R'), 'R-', path.join('bin', 'Rscript.exe'), candidates);
      hostCmd = candidates[0] || null;
    }
  } else {
    const whichRes = await runCommandAsync('which', ['Rscript'], process.cwd(), process.env, 2500);
    hostCmd = whichRes.stdout.split(/\r?\n/).map(s => s.trim()).find(Boolean) || null;
  }

  if (!hostCmd) return null;
  const r = await runCommandAsync(hostCmd, ['--vanilla', '-e', rProbe], process.cwd(), process.env, 5000);
  if (r.exitCode !== 0 || !r.stdout.includes('R_OK:')) return { cmd: hostCmd, packages: [], bundled: false };
  const m = r.stdout.match(/R_OK:([^\r\n]*)/);
  const packages = (m?.[1] || '').split(',').map(s => s.trim()).filter(Boolean);
  return { cmd: hostCmd, packages, bundled: false };
}

function resolveBundledNode(): { cmd: string; runAsNode: boolean } {
  const exec = process.env.TRACE_NODE_EXECUTABLE || process.execPath;
  const isElectronBinary = /electron|trace lab/i.test(path.basename(exec));
  return { cmd: exec, runAsNode: isElectronBinary };
}

export async function detectLocalPlotRuntimes(forceRefresh = false): Promise<DetectedRuntimeInfo> {
  if (!forceRefresh && cachedRuntimeInfo && Date.now() - cachedRuntimeInfo.checkedAt < 5 * 60_000) {
    return cachedRuntimeInfo;
  }

  const probeScript = 'import importlib.util as u; mods=[m for m in ("matplotlib","numpy","pandas","seaborn","scipy","openpyxl","adjustText","lxml","pymupdf","reportlab") if u.find_spec(m)]; print("OK:" + ",".join(mods))';
  let bestPy: { cmd: string; extraArgs: string[]; packages: string[]; score: number; bundled?: boolean } | null = null;

  // 优先使用随软件打包自带的便携 Python 科学绘图环境（零外部依赖，开箱即用）
  const bundledPy = resolveBundledPythonPath();
  if (bundledPy) {
    const cleanEnv = buildPythonSpawnEnv({
      ...process.env,
      MPLCONFIGDIR: ensureDir(dataPath('figure-studio', 'mpl-cache')),
    }, bundledPy);
    const r = await runCommandAsync(bundledPy, ['-c', probeScript], process.cwd(), cleanEnv, 5000);
    if (r.exitCode === 0 && r.stdout.includes('OK:')) {
      const match = r.stdout.match(/OK:([^\r\n]*)/);
      const packages = (match?.[1] || '').split(',').map(s => s.trim()).filter(Boolean);
      if (packages.includes('matplotlib')) {
        bestPy = { cmd: bundledPy, extraArgs: [], packages, score: 1000, bundled: true };
      }
    }
  }

  if (!bestPy) {
    const candidates = await collectPythonCandidates();
    for (const cand of candidates.slice(0, 8)) {
      const env = buildPythonSpawnEnv(process.env, cand.cmd);
      const r = await runCommandAsync(cand.cmd, [...cand.extraArgs, '-c', probeScript], process.cwd(), env, 4000);
      if (r.exitCode !== 0 || !r.stdout.includes('OK:')) continue;
      const match = r.stdout.match(/OK:([^\r\n]*)/);
      const packages = (match?.[1] || '').split(',').map(s => s.trim()).filter(Boolean);
      const score = (packages.includes('matplotlib') ? 100 : 0) + packages.length * 10;
      if (!bestPy || score > bestPy.score) {
        bestPy = { cmd: cand.cmd, extraArgs: cand.extraArgs, packages, score, bundled: false };
      }
      if (score >= 140) break;
    }
  }

  const rscript = await resolveBestLocalRscript();
  cachedRuntimeInfo = {
    python: bestPy ? { cmd: bestPy.cmd, extraArgs: bestPy.extraArgs, packages: bestPy.packages, bundled: bestPy.bundled } : null,
    rscript,
    node: resolveBundledNode(),
    checkedAt: Date.now(),
  };
  return cachedRuntimeInfo;
}

export interface ScriptExecutionResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  generatedFiles: Array<{
    name: string;
    url: string;
    ext: string;
    width: number;
    height: number;
    svgMarkup?: string;
  }>;
}

export async function executeLocalPlotScript(params: {
  language: 'python' | 'r' | 'javascript';
  code: string;
  journalStyle?: JournalStyleId;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ScriptExecutionResult> {
  params.signal?.throwIfAborted();
  const runId = `run-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  const runDir = path.join(figureRunsDir(), runId);
  fs.mkdirSync(runDir, { recursive: true });

  const ext = params.language === 'r' ? 'R' : params.language === 'javascript' ? 'cjs' : 'py';
  const scriptFile = path.join(runDir, `plot.${ext}`);
  const finalCode = params.language === 'python'
    ? `${buildPythonPreamble(params.journalStyle)}${params.code}`
    : params.language === 'r'
      ? `${buildRPreamble(params.journalStyle)}${params.code}`
      : `${JS_PLOT_PREAMBLE}\n${params.code}`;
  fs.writeFileSync(scriptFile, finalCode, 'utf8');

  const sfScriptsDir = resolveScientificFiguresScriptsDir();
  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MPLBACKEND: 'Agg',
    MPLCONFIGDIR: ensureDir(dataPath('figure-studio', 'mpl-cache')),
    PYTHONIOENCODING: 'utf-8',
    TRACE_OUTPUT_DIR: runDir,
    ...(sfScriptsDir
      ? {
          PYTHONPATH: process.env.PYTHONPATH
            ? `${sfScriptsDir}${path.delimiter}${process.env.PYTHONPATH}`
            : sfScriptsDir,
        }
      : {}),
  };

  const runtimes = await detectLocalPlotRuntimes();
  let res: { stdout: string; stderr: string; exitCode: number | null };

  if (params.language === 'javascript') {
    const nodeEnv = runtimes.node.runAsNode
      ? { ...baseEnv, ELECTRON_RUN_AS_NODE: '1' }
      : baseEnv;
    res = await runCommandAsync(runtimes.node.cmd, [scriptFile], runDir, nodeEnv, params.timeoutMs ?? 60_000, params.signal);
  } else if (params.language === 'r') {
    if (runtimes.rscript) {
      const rEnv = buildRSpawnEnv(baseEnv, runtimes.rscript);
      res = await runCommandAsync(runtimes.rscript.cmd, ['--vanilla', scriptFile], runDir, rEnv, params.timeoutMs ?? 90_000, params.signal);
    } else {
      res = {
        stdout: '',
        stderr: '本机未检测到可用的 Rscript 解释器（可改用已内置的 Python matplotlib/seaborn 或内置 Node.js 科学矢量引擎）。',
        exitCode: -1,
      };
    }
  } else {
    if (runtimes.python) {
      const pyEnv = buildPythonSpawnEnv(baseEnv, runtimes.python.cmd);
      res = await runCommandAsync(
        runtimes.python.cmd,
        [...runtimes.python.extraArgs, scriptFile],
        runDir,
        pyEnv,
        params.timeoutMs ?? 90_000,
        params.signal,
      );
    } else {
      res = {
        stdout: '',
        stderr: '本机未检测到可用的 Python 科学计算解释器（可改用内置 language="javascript" 零依赖科学矢量引擎直接读取数据生成 SVG，或连接计算集群执行）。',
        exitCode: -1,
      };
    }
  }

  const generatedFiles: ScriptExecutionResult['generatedFiles'] = [];
  params.signal?.throwIfAborted();
  if (res.exitCode === 0 && fs.existsSync(runDir)) {
    // 兼容普通直接保存（runDir/*.svg|png）与 firefly-hefeng/scientific-figures studio.assemble() 输出（runDir/figures/*.svg|png）
    const rootFiles = fs.readdirSync(runDir).filter(f => /\.(?:svg|png)$/i.test(f)).sort().map(f => ({ dir: runDir, fname: f }));
    const figuresSubDir = path.join(runDir, 'figures');
    const labNotebookDir = path.join(runDir, 'lab-notebook');

    // 读取 studio.assemble() 写入的 lab-notebook/*.json 清单，精准区分主拼版图与各分面中间图，避免重复挂载
    const manifestMasters = new Set<string>();
    const manifestSubPanels = new Set<string>();
    if (fs.existsSync(labNotebookDir)) {
      for (const jf of fs.readdirSync(labNotebookDir).filter(f => /\.json$/i.test(f))) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(labNotebookDir, jf), 'utf8'));
          if (Array.isArray(parsed?.panels) && parsed.panels.length > 0) {
            manifestMasters.add(jf.replace(/\.json$/i, '').toLowerCase());
            for (const panel of parsed.panels) {
              if (typeof panel?.id === 'string' && panel.id.trim()) {
                manifestSubPanels.add(panel.id.trim().toLowerCase());
              }
            }
          }
        } catch { /* ignore malformed json */ }
      }
    }

    const subFiles = fs.existsSync(figuresSubDir)
      ? fs.readdirSync(figuresSubDir).filter(f => /\.(?:svg|png)$/i.test(f)).sort()
      : [];
    const rootHasSvg = rootFiles.some(x => /\.svg$/i.test(x.fname));
    const subHasSvg = subFiles.some(f => /\.svg$/i.test(f));

    let candidateFiles: Array<{ dir: string; fname: string }> = [];
    if (subFiles.length > 0 && (manifestMasters.size > 0 || !rootHasSvg && subHasSvg || rootFiles.length === 0)) {
      const svgNames = subFiles.filter(f => /\.svg$/i.test(f));
      const byManifest = manifestMasters.size > 0
        ? svgNames.filter(name => manifestMasters.has(name.replace(/\.svg$/i, '').toLowerCase()))
        : [];
      const masterSvgs = byManifest.length > 0
        ? byManifest
        : svgNames.filter(name => {
          const stem = name.replace(/\.svg$/i, '');
          const lower = stem.toLowerCase();
          if (manifestSubPanels.has(lower)) return false;
          return svgNames.some(other => {
            if (other === name) return false;
            const otherStem = other.replace(/\.svg$/i, '');
            return otherStem.startsWith(stem) && otherStem.length > stem.length && otherStem.length <= stem.length + 2;
          });
        });
      const chosenSub = masterSvgs.length > 0
        ? masterSvgs
        : subFiles.filter(f => !manifestSubPanels.has(f.replace(/\.(?:svg|png)$/i, '').toLowerCase()));
      candidateFiles = chosenSub.map(f => ({ dir: figuresSubDir, fname: f }));
    } else {
      candidateFiles = rootFiles;
    }

    // 若同一图同时输出了 .svg 和 .png（含 xxx_300dpi.png / xxx_preview.png 等衍生预览图），画板优先挂载矢量 .svg，避免重复叠加
    const svgStems = candidateFiles
      .filter(x => /\.svg$/i.test(x.fname))
      .map(x => x.fname.replace(/\.svg$/i, '').toLowerCase());
    const svgStemSet = new Set(svgStems);
    const picked = candidateFiles.filter(x => {
      if (/\.svg$/i.test(x.fname)) return true;
      const pngStem = x.fname.replace(/\.png$/i, '').toLowerCase();
      if (svgStemSet.has(pngStem)) return false;
      return !svgStems.some(s => pngStem.startsWith(`${s}_`) || pngStem.startsWith(`${s}-`));
    });
    const seenHashes = new Set<string>();
    for (const { dir, fname } of picked) {
      const full = path.join(dir, fname);
      const buf = fs.readFileSync(full);
      if (buf.length === 0) continue;
      const contentHash = crypto.createHash('sha256').update(buf).digest('hex');
      if (seenHashes.has(contentHash)) continue;
      seenHashes.add(contentHash);
      const fileExt = path.extname(fname).toLowerCase().replace(/^\./, '');
      if (fileExt === 'svg') {
        const cleanSvg = sanitizeSvgMarkup(buf.toString('utf8'));
        if (!cleanSvg) continue;
        const dims = parseSvgDimensions(cleanSvg);
        const saved = saveGeneratedAsset(Buffer.from(cleanSvg, 'utf8'), 'svg', path.basename(fname, '.svg'));
        generatedFiles.push({
          name: fname,
          url: saved.url,
          ext: 'svg',
          width: dims.width,
          height: dims.height,
          svgMarkup: cleanSvg,
        });
      } else {
        const dims = parsePngDimensions(buf);
        const saved = saveGeneratedAsset(buf, 'png', path.basename(fname, '.png'));
        generatedFiles.push({
          name: fname,
          url: saved.url,
          ext: 'png',
          width: dims.width,
          height: dims.height,
        });
      }
    }
  }

  return {
    ok: res.exitCode === 0 && generatedFiles.length > 0,
    exitCode: res.exitCode,
    stdout: res.stdout.trim(),
    stderr: res.stderr.trim(),
    generatedFiles,
  };
}

function sftpReadBuffer(sftp: SFTPWrapper, remotePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const stream = sftp.createReadStream(remotePath);
    stream.on('data', (chunk: Buffer) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

export async function executeClusterPlotScript(params: {
  cluster: ClusterExecContext;
  language: 'python' | 'r';
  code: string;
  journalStyle?: JournalStyleId;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<ScriptExecutionResult> {
  params.signal?.throwIfAborted();
  const runId = `trace_fig_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
  const remoteDir = `/tmp/${runId}`;
  const ext = params.language === 'r' ? 'R' : 'py';
  const finalCode = params.language === 'python'
    ? `${buildPythonPreamble(params.journalStyle)}${params.code}`
    : `${buildRPreamble(params.journalStyle)}${params.code}`;
  const b64 = Buffer.from(finalCode, 'utf8').toString('base64');
  const runner = params.language === 'r'
    ? `Rscript ${remoteDir}/plot.R`
    : `if command -v python3 >/dev/null 2>&1; then python3 ${remoteDir}/plot.py; else python ${remoteDir}/plot.py; fi`;
  const cmd = [
    `mkdir -p ${remoteDir}`,
    `printf '%s' '${b64}' | base64 -d > ${remoteDir}/plot.${ext}`,
    `cd ${remoteDir} && export MPLBACKEND=Agg TRACE_OUTPUT_DIR=${remoteDir} && ${runner}`,
  ].join(' && ');

  const generatedFiles: ScriptExecutionResult['generatedFiles'] = [];
  let res: Awaited<ReturnType<ClusterExecContext['execDetailed']>>;
  try {
    res = await params.cluster.execDetailed(cmd, params.timeoutMs ?? 90_000);
    params.signal?.throwIfAborted();
    if (res.exitCode !== 0) return { ...res, ok: false, generatedFiles };
    const listRes = await params.cluster.execDetailed(`ls -1 ${remoteDir}/*.svg ${remoteDir}/*.png ${remoteDir}/figures/*.svg ${remoteDir}/figures/*.png 2>/dev/null || true`, 15_000);
    params.signal?.throwIfAborted();
    const allRemote = listRes.stdout.split(/\r?\n/).filter(file =>
      (path.posix.dirname(file) === remoteDir || path.posix.dirname(file) === `${remoteDir}/figures`) && /\.(svg|png)$/i.test(file));
    const rootRemote = allRemote.filter(f => path.posix.dirname(f) === remoteDir);
    const subRemote = allRemote.filter(f => path.posix.dirname(f) === `${remoteDir}/figures`);
    let remotePaths = rootRemote.some(f => /\.svg$/i.test(f)) || subRemote.length === 0 ? rootRemote : subRemote;
    if (remotePaths === subRemote) {
      const subSvgs = subRemote.filter(f => /\.svg$/i.test(f));
      const masterSvgs = subSvgs.filter(p => {
        const stem = path.posix.basename(p, '.svg');
        return subSvgs.some(other => {
          if (other === p) return false;
          const os = path.posix.basename(other, '.svg');
          return os.startsWith(stem) && os.length > stem.length && os.length <= stem.length + 2;
        });
      });
      if (masterSvgs.length > 0) remotePaths = masterSvgs;
    }
    const svgStems = remotePaths.filter(p => /\.svg$/i.test(p)).map(p => path.posix.basename(p).replace(/\.svg$/i, '').toLowerCase());
    const svgStemSet = new Set(svgStems);
    const picked = remotePaths.filter(p => {
      if (/\.svg$/i.test(p)) return true;
      const pngStem = path.posix.basename(p).replace(/\.png$/i, '').toLowerCase();
      return !svgStemSet.has(pngStem) && !svgStems.some(s => pngStem.startsWith(`${s}_`) || pngStem.startsWith(`${s}-`));
    });
    const seenHashes = new Set<string>();
    if (picked.length > 0) {
      const sftp = await params.cluster.getSftp();
      for (const rpath of picked) {
        params.signal?.throwIfAborted();
        const buf = await sftpReadBuffer(sftp, rpath);
        params.signal?.throwIfAborted();
        if (buf.length === 0) continue;
        const contentHash = crypto.createHash('sha256').update(buf).digest('hex');
        if (seenHashes.has(contentHash)) continue;
        seenHashes.add(contentHash);
        const fname = path.posix.basename(rpath);
        const fileExt = path.posix.extname(fname).toLowerCase().replace(/^\./, '');
        if (fileExt === 'svg') {
          const cleanSvg = sanitizeSvgMarkup(buf.toString('utf8'));
          if (!cleanSvg) continue;
          const dims = parseSvgDimensions(cleanSvg);
          const saved = saveGeneratedAsset(Buffer.from(cleanSvg, 'utf8'), 'svg', path.posix.basename(fname, '.svg'));
          generatedFiles.push({
            name: fname,
            url: saved.url,
            ext: 'svg',
            width: dims.width,
            height: dims.height,
            svgMarkup: cleanSvg,
          });
        } else {
          const dims = parsePngDimensions(buf);
          const saved = saveGeneratedAsset(buf, 'png', path.posix.basename(fname, '.png'));
          generatedFiles.push({
            name: fname,
            url: saved.url,
            ext: 'png',
            width: dims.width,
            height: dims.height,
          });
        }
      }
    }
  } finally {
    void params.cluster.execDetailed(`rm -rf ${remoteDir}`, 10_000).catch(() => {});
  }

  return {
    ok: res.exitCode === 0 && generatedFiles.length > 0,
    exitCode: res.exitCode,
    stdout: res.stdout.trim(),
    stderr: res.stderr.trim(),
    generatedFiles,
  };
}

export type { FigureStudioChatEvent };

export interface RunFigureStudioChatOptions {
  profile: AIProfile;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  artboard: ArtboardConfig;
  journalStyle: JournalStyleId;
  selectedSkillIds: string[];
  dataSources: FigureDataSource[];
  currentItems: CanvasItem[];
  cluster?: ClusterExecContext | null;
  signal?: AbortSignal;
  onEvent: (evt: FigureStudioChatEvent) => void;
}

export function figureDataTargetError(
  sources: FigureDataSource[],
  cluster?: ClusterExecContext | null,
): string | undefined {
  for (const dataset of sources) {
    if (!dataset || typeof dataset.path !== 'string' || !dataset.path.trim()) return '绘图数据文件无效，请重新添加。';
    if (dataset.source === 'cluster' && (!cluster || !dataset.sessionId || dataset.sessionId !== cluster.sessionId)) {
      return `数据文件「${dataset.name}」与当前集群会话不匹配，请切换到对应集群或重新挂载该文件。`;
    }
  }
}

export async function runFigureStudioChat(opts: RunFigureStudioChatOptions): Promise<void> {
  if (opts.signal?.aborted) return;
  const targetError = figureDataTargetError(opts.dataSources, opts.cluster);
  if (targetError) {
    opts.onEvent({ type: 'error', error: targetError });
    return;
  }
  const style = JOURNAL_STYLES[opts.journalStyle] || JOURNAL_STYLES.nature;
  const latestUserPrompt = [...opts.messages].reverse().find(m => m.role === 'user')?.content || '';

  // 技能自动路由：用户无需手工挑选 Skill；优先由系统按对话意图与数据结构预匹配，
  // 且 AI 仍可通过 select_plotting_skills 自主判断并按需读取全量 33 项技能中的任意规范。
  const effectiveSkillIds = opts.selectedSkillIds.length > 0
    ? opts.selectedSkillIds.slice(0, 4)
    : autoSelectPlottingSkills(latestUserPrompt, opts.dataSources, 3).map(s => s.id);

  const skillDocs = effectiveSkillIds
    .map(id => readPlottingSkillContent(id, 11500))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

  const activeSkillIdSet = new Set<string>(skillDocs.map(s => s.meta.id));
  if (skillDocs.length > 0) {
    opts.onEvent({
      type: 'skills_selected',
      skills: skillDocs.map(s => ({ id: s.meta.id, title: s.meta.title, accentColor: s.meta.accentColor })),
      reason: opts.selectedSkillIds.length > 0 ? '已加载指定技能规范' : 'AI 已根据你的绘图意图与数据自动匹配最佳技能',
    });
  }

  const fullCatalogSummary = buildPlottingSkillsCatalogSummary();
  const localRuntimes = await detectLocalPlotRuntimes();
  if (opts.signal?.aborted) return;
  const localRuntimeSummary = [
    localRuntimes.python
      ? `Python=✅ ${localRuntimes.python.bundled ? '软件内置自带科研 Python 3.12（零外部环境依赖）' : '本机 Python 可用'}（已预装：${localRuntimes.python.packages.join(', ') || '标准库'}）`
      : 'Python=❌ 未检测到可用解释器',
    localRuntimes.rscript
      ? `Rscript=✅ ${localRuntimes.rscript.bundled ? '软件内置自带科研 R 环境（零外部环境依赖）' : '本机 R 可用'}（已预装：${localRuntimes.rscript.packages.join(', ') || '基础包'}；保存矢量图请优先使用 svglite::svglite("figure.svg", width=..., height=...) 或 ggsave("figure.svg", device=svglite::svglite)）`
      : 'Rscript=❌ 未安装（请勿调用 language="r"）',
    'Node.js 内置科学矢量引擎 (language="javascript")=✅ 始终可用（零外部依赖，内置 _tracePlot.readTable(path) / _tracePlot.saveSvg(name, svg) 可精准读取本地 CSV/TSV/JSON 生成出版级矢量 SVG）',
  ].join('；');

  const datasetSummary = opts.dataSources.length > 0
    ? opts.dataSources.map(ds => {
      const colText = ds.columns?.length ? `列: [${ds.columns.join(', ')}]` : '列: 未解析';
      const rowsText = ds.previewRows?.length
        ? `\n  样例前几行:\n${ds.previewRows.slice(0, 4).map(r => `    ${r.join(' | ')}`).join('\n')}`
        : '';
      return `- id=${ds.id} | name=${ds.name} | source=${ds.source} | path=${ds.path} | format=${ds.format} | ${colText}${rowsText}`;
    }).join('\n')
    : '(当前尚未挂载本地或集群数据文件；若绘制机制图/图形摘要/流程图请直接用 emit_canvas_components 构建独立可移动的矢量组件。)';

  const canvasSummary = opts.currentItems.length > 0
    ? opts.currentItems.map(item =>
      `- id=${item.id} | kind=${item.kind} | name="${item.name}" | pos=(${Math.round(item.x)}, ${Math.round(item.y)}) | size=${Math.round(item.width)}x${Math.round(item.height)} | z=${item.zIndex}${item.kind === 'text' ? ` | text="${item.text.slice(0, 40)}"` : ''}`,
    ).join('\n')
    : '(画板当前为空)';

  const skillsBlock = skillDocs.length > 0
    ? skillDocs.map(s => `### 自动预加载绘图技能：${s.meta.title} (${s.meta.id})\n${s.content}`).join('\n\n---\n\n')
    : '(尚未预加载具体技能，请根据下方技能目录主动调用 select_plotting_skills 选取最合适的绘图规范。)';

  const systemPrompt = `你是 TRACE Lab 科研绘图工坊（Scientific Figure Studio）的顶级科研可视化设计师与生信绘图专家。TRACE Lab 的**主绘图方案**基于开源项目 **firefly-hefeng/scientific-figures (V4 规范)**，你创作的每一张图必须达到 **Nature / Science / Cell 真实期刊印刷稿水准**，彻底杜绝廉价“AI 味”和模板化草图，并且保证画板上每个元素都高度可编辑。

## 一、主绘图方案核心准则（firefly-hefeng/scientific-figures V4，最高优先级！）
- **内置工具模块开箱即用**：本机 Python 运行时已自动将 \`skills/scientific-figures/scripts\` 加入 \`sys.path\` 并预装 \`matplotlib / numpy / scipy / seaborn / pandas / lxml / pymupdf / reportlab / adjustText\`，脚本可直接：
  - \`from palettes import palettes\`（或使用预注入的 \`SCIENTIFIC_FIGURES_PALETTES\` / \`sf_palette("Estuary")\`）：按图型语义选色——配对用 **Estuary**、分层/渐变用 **Bathymetry**、多队列生信用 **Canopy**、低饱和填充用 **Porcelain** / **Lilac**、灰对照突出用 **Pollen**、荧光通道用 **Fluorite**、深色高对比标记用 **Garnet**；同一语义跨分面严格固定。
  - 多分面毫米级精准拼版可直接 \`import studio\` 并调用 \`studio.assemble(name, w_mm, h_mm, panels)\`（默认单栏 89 mm、双栏 180 mm，自动分层导出 \`Artwork\` 底图 + \`Annotations\` 标注层可编辑 SVG/PDF）；矢量生物/组织插画可直接 \`import vectorart\`（平滑贝塞尔路径 + 局部渐变 + 分层 SVG/PDF）。
- **V4 图面美学铁律**：
  1. **白底、纯黑文字与细黑轴线**：默认白底、纯黑文字、0.55–0.65 pt 细黑坐标轴与刻度、0.3–0.5 pt 细黑点轮廓（闭合黑框适用于密度图组、同尺度热图矩阵、扫描曲线和显微影像裁片；箱线图/配对图/火山图等保留左下轴）。严禁装饰外框与密集底网格。
  2. **去冗余与高密度对齐**：分面默认只放**粗体小写字母（a, b, c…）**；能从坐标、图例和相邻面读出的内容取消重复标题与单位；密度小图/热图/森林图同行严格对齐中心与尺度；必要的独立 n、检验方法、精确 P/FDR、比例尺和阈值在图中清晰标注，长段落解释留图注。
  3. **真实数据驱动**：定量图一律由原始数据经 Python/R 代码实时计算并输出矢量 SVG（\`svg.fonttype='none'\`、\`pdf.fonttype=42\`），禁止伪造数据或把截图反推当原始数据；显微影像裁切必须从真实像素数组重取，严禁补画显微结构。
- **强制执行已匹配的科研绘图 Skill**：系统已预加载 \`sf:scientific-figures\` 及高相关专项技能（见下方【当前必须严格执行的绘图技能规范】）。必须逐条落实其中的统计学规范、坐标与标注避坑细节；如还需其他细分技能，请立即调用 \`select_plotting_skills\` 读取后再作图！

## 二、当前必须严格执行的绘图技能规范
${skillsBlock}

## 三、全量科研绘图技能索引（按需调用 select_plotting_skills 补充调阅）
${fullCatalogSummary}

## 四、当前画板、期刊出版规范与运行时环境
- 画布尺寸：${opts.artboard.width} × ${opts.artboard.height} px（${opts.artboard.label}，纯白背景 ${opts.artboard.background}，导出 ${opts.artboard.dpi} DPI）
- 期刊视觉规范：**${style.name}**（${style.subtitle}）
- 期刊调色板：\`${style.palette.join(', ')}\`（Python 脚本已预注入 \`TRACE_PALETTE\`、出版级 \`rcParams\` 与 \`trace_polish_ax(ax)\`；R 脚本已预注入 \`TRACE_PALETTE\` 与 \`trace_theme_pub()\` 并自动设为全局默认主题！）
- 规范要点：${style.promptGuidance}
- 本机绘图引擎实测状态：${localRuntimeSummary}
- 集群计算环境：${opts.cluster ? `已连接集群 ${opts.cluster.label}（可调用 run_cluster_plot_script 直接读取集群大文件绘图）` : '未连接集群（请直接调用 run_local_plot_script 绘制本地数据）'}

## 五、已挂载数据文件
${datasetSummary}

## 六、画板当前已有组件
${canvasSummary}

## 七、彻底消除“AI 味”的顶刊视觉铁律 + 精细多图层创作策略
1. **数据图表（火山图、MA图、热图、富集气泡图、小提琴/箱线/雨云图、柱状误差图、PCA/UMAP、生存曲线、曼哈顿图、森林图、UpSet 图等）**：
   - **引擎优先级铁律**：只要 Rscript=✅ 或 Python=✅ 可用，**必须调用 \`run_local_plot_script\`（或集群 \`run_cluster_plot_script\`）用真实的 R (\`ggplot2 + ggrepel + ggsci + patchwork + pheatmap + ggsignif + svglite\`) 或 Python (\`matplotlib + seaborn + scipy + adjustText\`) 计算与绘制！严禁在 Python/R 可用时用 \`javascript\` 或 \`emit_canvas_components\` 手绘假统计图！**
   - **顶级出版美学细节**：
     - 严格采用 \`TRACE_PALETTE\` 或 Skill 推荐的 Okabe-Ito / NPG / Cell / RdBu_r 学术配色，**严禁**使用 matplotlib 默认蓝橙配色或 ggplot2 默认亮粉/荧光绿配色；非显著背景点用柔和中性灰 \`#CBD5E1\`/\`#94A3B8\`（alpha 0.55–0.7），显著点用高对比色并加细白边（\`edgecolors='white', linewidths=0.35\`）提升通透感。
     - 去掉顶部与右侧边框线，坐标轴线宽 \`0.85–1.0pt\`，外指短刻度；网格线仅在需要读数对照时用极淡点线（\`#E2E8F0\`）；留足外边距避免标签截断；基因名用斜体（\`fontstyle='italic'\` / \`fontface='italic'\`），统计量 \`P\`/\`n\`/\`R²\` 规范排版。
     - 文字标注绝不重叠：R 用 \`ggrepel::geom_text_repel(max.overlaps = Inf, segment.size = 0.25, box.padding = 0.35)\`，Python 用 \`adjustText.adjust_text\` 或精准引线标注。
   - **为画板精细分层而写好 SVG**：
     - 系统会自动把你生成的矢量 \`.svg\` **深度拆分为精细独立可自由移动、改色、双击改字的图层**：**独立 X 轴线与刻度、独立 Y 轴线与刻度、每一个坐标刻度文字/坐标轴标题/总标题/基因标注/图例文字（全部可直接双击修改！）、每一个独立柱子/热图格/箱体/参考线/小规模散点，以及按颜色分组的点系列（还可一键继续拆散为单个点）！**
     - Python 规范：不同分组/显著性类别请分别调用 \`ax.scatter(...)\`（便于拆分为独立可改色/移动的分组图层），保持 \`plt.rcParams['svg.fonttype'] = 'none'\`，保存为 \`.svg\`（严禁 \`plt.show()\`）。
     - R 规范：务必使用 \`svglite::svglite('figure.svg', width=..., height=...)\` 输出矢量 SVG（不要只存 PNG）；画多子图时可分别保存 \`panel_a.svg\`、\`panel_b.svg\` 或用 \`patchwork\` 组合。
2. **图形摘要（Graphical Abstract / TOC）、分子机制图、信号通路图、实验技术路线图（去 AI 味 BioRender / Nature / Cell 级精绘）**：
   - **绝对禁止“AI 味 PPT 流程图”**：
     - ❌ 严禁堆砌一堆一模一样的彩色圆角矩形方框 + 居中长句子 + 廉价箭头！
     - ❌ 严禁高饱和荧光色、彩虹渐变、花哨阴影或把整张图塞进一个无法拆分的死板 SVG！
     - ❌ 严禁文字溢出边框或重叠遮挡！
   - **Nature / Cell / BioRender 级插画工艺**：
     - ✅ **克制的学术色彩层次**：纯白画布 \`#FFFFFF\`；解剖区室/阶段分区使用极淡低饱和底色（如 \`#F8FAFC\`、\`#F0F7FF\`、\`#FEF8F5\`）+ \`1px\` 柔和灰蓝细框（\`#CBD5E1\`）；核心分子/结构使用 \`#1E293B\` \`1.3–1.6px\` 清晰描边 + 柔和线性渐变立体感；全图主强调色不超过 2–3 种（严格取自 \`${style.palette.slice(0, 4).join(', ')}\`）。
     - ✅ **精细组件化 + 文字独立可编辑**：通过 \`emit_canvas_components\` 输出 **10–28 个精细独立组件**——用结构精致的自定义矢量 \`svg\` 绘制真实生物分子/细胞膜/蛋白复合物/结构域（内部使用语义化 \`<g id="...">\` 分组，系统会自动将每个小块与文字拆为独立可移动/改色/改字图层），配合 \`shape\` 区室背景、\`arrow\`（实线激活 \`arrow\`、红色 T 型抑制 \`tbar\`、虚线间接 \`dashed\`）、内置 \`icon\` 以及**独立的 \`text\` 标题与标注图层**（每条标签简练学术化，2–6 词，绝不把大段文字硬塞进图形框内）。
     - ✅ **严格网格对齐与呼吸留白**：所有坐标严格在 \`0..${opts.artboard.width}\` × \`0..${opts.artboard.height}\` 内，四周留白 ≥ 36px，箭头与图形间留 8px 间距。
     - 可用内置 \`iconId\`：\`dna\`, \`rna\`, \`cell\`, \`nucleus\`, \`membrane\`, \`mitochondrion\`, \`protein\`, \`receptor\`, \`antibody\`, \`chromosome\`, \`plasmid\`, \`microscope\`, \`pipette\`, \`flask\`, \`mouse\`, \`wheat\`, \`sequencer\`, \`chart\`。
3. **修改/排版已有画板与严禁重复叠加铁律**：
   - **单次出图不重复**：每个绘图需求只调用**一次** \`run_local_plot_script\`（多子图请在一个脚本中用 \`studio.assemble(...)\` 或 \`plt.subplots(...)\` 一次输出一张主 SVG，**严禁连续多次调用绘图脚本重复画同一张图**，也**严禁在脚本绘图后又调用 \`emit_canvas_components\` 重复绘制同一张图**）。
   - **修改/重绘必替换**：当用户要求修改颜色、字体、标注、布局或重新绘制画板已有图表时，调用 \`run_local_plot_script\` / \`run_cluster_plot_script\` / \`emit_canvas_components\` 务必传 \`replaceBoard: true\`（或先用 \`update_canvas_layout\` 移除旧组件），绝不把新图叠压在旧图上！
   - 微调单个组件位置/文字/样式优先调用 \`update_canvas_layout\`。

请用简洁中文汇报：1）你实际执行了哪几项科研绘图 Skill 及其具体落地规则（统计学、配色、排版）；2）生成的精细可编辑图层结构；提示用户可在画板上**直接拖动/改色任意坐标轴、点、小块，双击任意文字（含坐标刻度与基因名）直接修改，框选批量移动，或点“精细拆散”进一步拆分单点/图元**。`;

  let nextZ = opts.currentItems.reduce((m, it) => Math.max(m, it.zIndex || 0), 0) + 1;
  let activeCanvasItems: CanvasItem[] = [...opts.currentItems];
  const turnPlotBatches: Array<{ tool: string; titleKey: string; itemIds: string[] }> = [];
  let turnSchematicBatchIds: string[] | null = null;
  let emittedOpsCount = 0;

  const normalizePlotTitleKey = (title: string): string =>
    String(title || '').toLowerCase().replace(/[\s\-_·.,:;!?()（）【】\[\]]+/g, '');

  const wantsMultiPlotPrompt = /多图|两张|三张|四张|分别画|分别绘制|组合图|多子图|panel\s*[a-d]|subplot|以及.*图|和.*图/i.test(latestUserPrompt);
  const wantsAddMorePrompt = /再加|新增一|另画|再画一|添加子图|追加|旁边加|保留原图|add another|new panel|additional plot|keep existing/i.test(latestUserPrompt);
  const wantsModifyOrRedrawPrompt = opts.currentItems.length > 0 && !wantsAddMorePrompt
    && /重新|重画|重绘|重做|改一下|修改|调整|换个|换成|换配色|改配色|改字体|调大|调小|优化|修复|美化|替换|去掉|删掉|重新生成|改一版|再画一遍|redraw|regenerate|update|modify|restyle|replace|fix/i.test(latestUserPrompt);

  const emitCanvasOps = (ops: CanvasOperation[]) => {
    if (opts.signal?.aborted || ops.length === 0) return;
    emittedOpsCount += ops.length;
    for (const op of ops) {
      if (op.op === 'add_items') {
        if (op.replaceBoard) activeCanvasItems = [...op.items];
        else activeCanvasItems = [...activeCanvasItems, ...op.items];
      } else if (op.op === 'remove_items') {
        const drop = new Set(op.ids);
        activeCanvasItems = activeCanvasItems.filter(it => !drop.has(it.id));
      } else if (op.op === 'update_item') {
        activeCanvasItems = activeCanvasItems.map(it => (it.id === op.id ? ({ ...it, ...op.patch } as CanvasItem) : it));
      }
    }
    opts.onEvent({ type: 'canvas_ops', ops });
  };

  /** 在保留已有组件的前提下，为新图寻找不与现有组件重叠的开放区域。 */
  const findNonOverlappingSlot = (
    existing: CanvasItem[],
    fileWidth: number,
    fileHeight: number,
    explicitMaxW?: number,
    explicitMaxH?: number,
  ): { x: number; y: number; width: number; height: number } => {
    const margin = 24;
    const gap = 20;
    const aw = opts.artboard.width;
    const ah = opts.artboard.height;
    const visible = existing.filter(it => !it.hidden);
    if (visible.length === 0) {
      const aspect = fileWidth / Math.max(1, fileHeight);
      const box = fitToBox(
        fileWidth,
        fileHeight,
        explicitMaxW ?? Math.round(aw * (aspect > 1.45 ? 0.88 : 0.68)),
        explicitMaxH ?? Math.round(ah * 0.84),
      );
      return {
        x: Math.max(12, Math.round((aw - box.width) / 2)),
        y: Math.max(12, Math.round((ah - box.height) / 2)),
        width: box.width,
        height: box.height,
      };
    }

    const occMinX = Math.min(...visible.map(i => i.x));
    const occMinY = Math.min(...visible.map(i => i.y));
    const occMaxX = Math.max(...visible.map(i => i.x + i.width));
    const occMaxY = Math.max(...visible.map(i => i.y + i.height));

    const regions = [
      // Right of existing items
      { x: occMaxX + gap, y: margin, w: aw - margin - (occMaxX + gap), h: ah - margin * 2 },
      // Below existing items
      { x: margin, y: occMaxY + gap, w: aw - margin * 2, h: ah - margin - (occMaxY + gap) },
      // Left of existing items
      { x: margin, y: margin, w: occMinX - gap - margin, h: ah - margin * 2 },
      // Above existing items
      { x: margin, y: margin, w: aw - margin * 2, h: occMinY - gap - margin },
    ].filter(r => r.w >= 160 && r.h >= 120);

    if (regions.length > 0) {
      regions.sort((a, b) => (b.w * b.h) - (a.w * a.h));
      const best = regions[0];
      const box = fitToBox(
        fileWidth,
        fileHeight,
        Math.min(explicitMaxW ?? best.w, best.w),
        Math.min(explicitMaxH ?? best.h, best.h),
      );
      return {
        x: Math.max(12, Math.round(best.x + (best.w - box.width) / 2)),
        y: Math.max(12, Math.round(best.y + (best.h - box.height) / 2)),
        width: box.width,
        height: box.height,
      };
    }

    // 若现有内容已铺满画布，放置于右半区清晰缩略尺寸而非覆盖正中
    const halfW = Math.max(200, Math.floor((aw - margin * 2 - gap) / 2));
    const box = fitToBox(fileWidth, fileHeight, Math.min(explicitMaxW ?? halfW, halfW), Math.min(explicitMaxH ?? (ah - margin * 2), ah - margin * 2));
    return {
      x: Math.max(12, aw - margin - box.width),
      y: Math.max(12, Math.round((ah - box.height) / 2)),
      width: box.width,
      height: box.height,
    };
  };

  const model = buildModel(opts.profile);
  const isReasoningModel = opts.profile.provider === 'kimi-oauth'
    || needsReasoningContentPassback(opts.profile)
    || /reasoner|r1|v4-pro|qwq|qwen3|^o[134](?:-|$)|^gpt-5|gemini-3|gemini-2\.5|kimi-k[23]|claude-3\.7|claude-4/i.test(opts.profile.model || '');

  const buildCanvasItemsFromGeneratedFiles = (
    generatedFiles: ScriptExecutionResult['generatedFiles'],
    input: { title: string; x?: number; y?: number; maxWidth?: number; maxHeight?: number },
    scriptMeta: FigureScriptMeta,
    existingItemsForPlacement: CanvasItem[],
  ): CanvasItem[] => {
    const out: CanvasItem[] = [];
    const total = generatedFiles.length;
    const cols = total <= 1 ? 1 : 2;
    const rows = Math.max(1, Math.ceil(total / cols));
    const padX = 32;
    const padY = 36;
    const gapX = 24;
    const gapY = 24;
    const cellMaxW = total > 1
      ? Math.max(180, Math.floor((opts.artboard.width - padX * 2 - gapX * (cols - 1)) / cols))
      : Math.round(opts.artboard.width * 0.88);
    const cellMaxH = total > 1
      ? Math.max(140, Math.floor((opts.artboard.height - padY * 2 - gapY * (rows - 1)) / rows))
      : Math.round(opts.artboard.height * 0.84);

    generatedFiles.forEach((file, idx) => {
      let box: { width: number; height: number };
      let originX: number;
      let originY: number;

      if (total === 1 && input.x === undefined && input.y === undefined) {
        const slot = findNonOverlappingSlot(existingItemsForPlacement, file.width, file.height, input.maxWidth, input.maxHeight);
        box = { width: slot.width, height: slot.height };
        originX = slot.x;
        originY = slot.y;
      } else {
        const aspect = file.width / Math.max(1, file.height);
        const defaultMaxW = total > 1 ? cellMaxW : Math.round(opts.artboard.width * (aspect > 1.45 ? 0.88 : 0.68));
        box = fitToBox(
          file.width,
          file.height,
          input.maxWidth ?? defaultMaxW,
          input.maxHeight ?? cellMaxH,
        );
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const cellX = padX + col * (cellMaxW + gapX);
        const cellY = padY + row * (cellMaxH + gapY);
        const autoX = total > 1
          ? cellX + Math.round((cellMaxW - box.width) / 2)
          : Math.max(24, Math.round((opts.artboard.width - box.width) / 2));
        const autoY = total > 1
          ? cellY + Math.round((cellMaxH - box.height) / 2)
          : Math.max(24, Math.round((opts.artboard.height - box.height) / 2));
        originX = Math.max(12, Math.min(opts.artboard.width - box.width - 12, Math.round(input.x ?? autoX)));
        originY = Math.max(12, Math.min(opts.artboard.height - box.height - 12, Math.round(input.y ?? autoY)));
      }

      const fileTitle = total > 1 ? `${input.title} (${idx + 1})` : input.title;

      // 自动将矢量 SVG 拆分为多图层自由移动组件（独立子图、图例、主标题/坐标轴/基因标注）
      if (file.svgMarkup) {
        const decomposed = decomposeSvgToCanvasLayers(file.svgMarkup, {
          title: fileTitle,
          originX,
          originY,
          targetWidth: box.width,
          targetHeight: box.height,
          startZIndex: nextZ,
          fontFamily: style.font,
          script: scriptMeta,
        });
        if (decomposed && decomposed.length >= 2) {
          nextZ += decomposed.length;
          out.push(...decomposed);
          return;
        }
      }

      out.push({
        id: `item-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'image',
        name: fileTitle,
        x: originX,
        y: originY,
        width: box.width,
        height: box.height,
        rotation: 0,
        opacity: 1,
        zIndex: nextZ++,
        src: file.url,
        svgMarkup: file.svgMarkup,
        preserveAspectRatio: true,
        script: scriptMeta,
      });
    });

    return out;
  };

  /** 统一提交脚本生成的图表组件：自动拦截同轮重复重绘与追问改图叠加，彻底避免新旧图重叠。 */
  const commitGeneratedPlotToCanvas = (
    toolName: 'run_local_plot_script' | 'run_cluster_plot_script',
    generatedFiles: ScriptExecutionResult['generatedFiles'],
    input: { title: string; replaceBoard?: boolean; x?: number; y?: number; maxWidth?: number; maxHeight?: number },
    scriptMeta: FigureScriptMeta,
  ): { newItems: CanvasItem[]; replacedPrevious: boolean } => {
    const titleKey = normalizePlotTitleKey(input.title);
    const shouldReplaceBoard = Boolean(input.replaceBoard) || (turnPlotBatches.length === 0 && wantsModifyOrRedrawPrompt);

    if (shouldReplaceBoard) {
      nextZ = 1;
      const newItems = buildCanvasItemsFromGeneratedFiles(generatedFiles, input, scriptMeta, []);
      turnPlotBatches.length = 0;
      turnPlotBatches.push({ tool: toolName, titleKey, itemIds: newItems.map(i => i.id) });
      emitCanvasOps([{ op: 'add_items', items: newItems, replaceBoard: true }]);
      return { newItems, replacedPrevious: true };
    }

    // 同轮重复调用防叠加：相同标题、或非多图请求下的二次精修重跑，自动先移除上一版再挂载新版
    let supersededIdx = turnPlotBatches.findIndex(b => b.titleKey && b.titleKey === titleKey);
    if (supersededIdx < 0 && turnPlotBatches.length > 0 && !wantsMultiPlotPrompt) {
      supersededIdx = turnPlotBatches.length - 1;
    }

    if (supersededIdx >= 0) {
      const [superseded] = turnPlotBatches.splice(supersededIdx, 1);
      const dropSet = new Set(superseded.itemIds);
      const remainingItems = activeCanvasItems.filter(it => !dropSet.has(it.id));
      const newItems = buildCanvasItemsFromGeneratedFiles(generatedFiles, input, scriptMeta, remainingItems);
      turnPlotBatches.push({ tool: toolName, titleKey, itemIds: newItems.map(i => i.id) });
      emitCanvasOps([
        { op: 'remove_items', ids: superseded.itemIds },
        { op: 'add_items', items: newItems },
      ]);
      return { newItems, replacedPrevious: true };
    }

    const newItems = buildCanvasItemsFromGeneratedFiles(generatedFiles, input, scriptMeta, activeCanvasItems);
    turnPlotBatches.push({ tool: toolName, titleKey, itemIds: newItems.map(i => i.id) });
    emitCanvasOps([{ op: 'add_items', items: newItems }]);
    return { newItems, replacedPrevious: false };
  };

  const tools = {
    select_plotting_skills: tool({
      description: 'Autonomously select and load 1-3 scientific plotting skill specifications from the 33-skill catalog that best match the user request and attached datasets. Call this whenever you judge that a specific or additional plotting skill is needed.',
      inputSchema: zodSchema(z.object({
        skillIds: z.array(z.string()).min(1).max(3).describe('Exact skill IDs from the 33-skill catalog above, e.g. ["bioviz:volcano-and-ma-plots"] or ["sp:pathway-mechanism-diagram"].'),
        reason: z.string().max(200).describe('Brief Chinese explanation of why these plotting skill(s) fit the user request.'),
      })),
      execute: async ({ skillIds, reason }) => {
        opts.onEvent({ type: 'tool_call', tool: 'select_plotting_skills', args: { skillIds, reason } });
        const loaded = skillIds
          .map(id => readPlottingSkillContent(id, 9500))
          .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
        if (loaded.length === 0) {
          const msg = `未找到指定技能 ID：${skillIds.join(', ')}，请从技能索引列表中选取准确 ID。`;
          opts.onEvent({ type: 'tool_result', tool: 'select_plotting_skills', status: 'error', result: msg });
          return msg;
        }
        for (const item of loaded) activeSkillIdSet.add(item.meta.id);
        opts.onEvent({
          type: 'skills_selected',
          skills: loaded.map(s => ({ id: s.meta.id, title: s.meta.title, accentColor: s.meta.accentColor })),
          reason,
        });
        const summary = `已自主选用技能：${loaded.map(s => s.meta.title).join('、')}${reason ? `（${reason}）` : ''}`;
        opts.onEvent({ type: 'tool_result', tool: 'select_plotting_skills', status: 'ok', result: summary });
        return loaded.map(s => `### ${s.meta.title} (${s.meta.id})\n${s.content}`).join('\n\n---\n\n');
      },
    }),

    inspect_dataset: tool({
      description: 'Read more rows or summary preview of an attached local or cluster dataset before writing plotting code.',
      inputSchema: zodSchema(z.object({
        datasetId: z.string().describe('The id of the attached dataset from the list above.'),
        maxLines: z.number().int().min(5).max(80).optional(),
      })),
      execute: async ({ datasetId, maxLines = 25 }) => {
        opts.signal?.throwIfAborted();
        opts.onEvent({ type: 'tool_call', tool: 'inspect_dataset', args: { datasetId, maxLines } });
        const ds = opts.dataSources.find(d => d.id === datasetId || d.name === datasetId);
        if (!ds) {
          const msg = `未找到数据集 ${datasetId}`;
          opts.onEvent({ type: 'tool_result', tool: 'inspect_dataset', status: 'error', result: msg });
          return msg;
        }
        try {
          let preview = '';
          if (ds.source === 'cluster') {
            if (!opts.cluster || ds.sessionId !== opts.cluster.sessionId) throw new Error('集群会话已变更，请重新挂载数据文件');
            const safePath = `'${ds.path.replace(/'/g, `'\\''`)}'`;
            const out = await opts.cluster.execDetailed(`head -c 24576 -- ${safePath}`, 15_000);
            if (out.exitCode !== 0) throw new Error(out.stderr.trim() || '集群文件不可读');
            preview = out.stdout.split(/\r?\n/, maxLines).join('\n');
          } else if (ds.format === 'xlsx' || ds.format === 'xls') {
            if (!ds.columns?.length) throw new Error('未能解析工作簿，请检查文件或改用 CSV 格式');
            preview = [ds.columns, ...(ds.previewRows || [])].map(row => row.join('\t')).join('\n');
          } else {
            const { text } = readTablePrefix(ds.path, 24 * 1024);
            preview = text.split(/\r?\n/, maxLines).join('\n');
          }
          const clipped = preview.slice(0, 6000);
          opts.onEvent({ type: 'tool_result', tool: 'inspect_dataset', status: 'ok', result: `已读取 ${ds.name} 前 ${maxLines} 行` });
          return clipped;
        } catch (err: any) {
          const msg = `读取数据集失败：${err?.message || String(err)}`;
          opts.onEvent({ type: 'tool_result', tool: 'inspect_dataset', status: 'error', result: msg });
          return msg;
        }
      },
    }),

    run_local_plot_script: tool({
      description: 'Execute a Python (matplotlib/seaborn/numpy/pandas), R (ggplot2), or zero-dependency built-in Node.js (language="javascript") plotting script locally against uploaded/demo datasets. Save figures as .svg (preferred) or .png in the current working directory; all generated figures are automatically added to the interactive canvas as movable components.',
      inputSchema: zodSchema(z.object({
        language: z.enum(['python', 'r', 'javascript']).default('python'),
        title: z.string().max(120).describe('Short display title for the generated figure component.'),
        code: z.string().min(10).describe('Complete executable Python, R, or Node.js (javascript) plotting script saving .svg / .png to current directory.'),
        replaceBoard: z.boolean().optional().describe('Set true when modifying, restyling, or redrawing the existing figure so it cleanly replaces old components without overlapping.'),
        x: z.number().optional().describe('Optional target X position on artboard.'),
        y: z.number().optional().describe('Optional target Y position on artboard.'),
        maxWidth: z.number().optional().describe('Optional target width on artboard.'),
        maxHeight: z.number().optional().describe('Optional target height on artboard.'),
      })),
      execute: async (input) => {
        opts.onEvent({ type: 'tool_call', tool: 'run_local_plot_script', args: { language: input.language, title: input.title } });
        const execRes = await executeLocalPlotScript({ language: input.language, code: input.code, journalStyle: opts.journalStyle, signal: opts.signal });
        opts.signal?.throwIfAborted();
        if (!execRes.ok) {
          const errText = `本地绘图脚本执行失败 (exit=${execRes.exitCode})。\nstdout: ${execRes.stdout.slice(-1200)}\nstderr: ${execRes.stderr.slice(-1800)}`;
          opts.onEvent({ type: 'tool_result', tool: 'run_local_plot_script', status: 'error', result: errText.slice(0, 400) });
          return errText;
        }
        const scriptMeta: FigureScriptMeta = {
          language: input.language,
          code: input.code,
          executedOn: 'local',
          skillIds: [...activeSkillIdSet],
          dataSources: opts.dataSources.map(d => d.name),
          stdout: execRes.stdout.slice(0, 1200),
          stderr: execRes.stderr.slice(0, 1200),
        };
        const { newItems, replacedPrevious } = commitGeneratedPlotToCanvas('run_local_plot_script', execRes.generatedFiles, input, scriptMeta);
        const previewNames = newItems.slice(0, 6).map(i => i.name).join('、');
        const actionVerb = replacedPrevious ? '已替换更新' : '已生成';
        const summary = newItems.length > execRes.generatedFiles.length
          ? `${actionVerb} ${execRes.generatedFiles.length} 张矢量图表并自动拆分为 ${newItems.length} 个可自由移动/编辑的独立图层：${previewNames}${newItems.length > 6 ? ' 等' : ''}`
          : `${actionVerb} ${newItems.length} 张出版级图表并挂载至画板：${previewNames}`;
        opts.onEvent({ type: 'tool_result', tool: 'run_local_plot_script', status: 'ok', result: summary });
        return summary;
      },
    }),

    run_cluster_plot_script: tool({
      description: 'Execute a Python or R plotting script directly on the connected HPC cluster (ideal for large remote cluster datasets), download generated .svg/.png files, and mount them onto the interactive canvas.',
      inputSchema: zodSchema(z.object({
        language: z.enum(['python', 'r']).default('python'),
        title: z.string().max(120),
        code: z.string().min(10).describe('Complete script reading remote cluster paths and saving .svg/.png to current working directory.'),
        replaceBoard: z.boolean().optional().describe('Set true when modifying, restyling, or redrawing the existing figure so it cleanly replaces old components without overlapping.'),
        x: z.number().optional(),
        y: z.number().optional(),
        maxWidth: z.number().optional(),
        maxHeight: z.number().optional(),
      })),
      execute: async (input) => {
        opts.onEvent({ type: 'tool_call', tool: 'run_cluster_plot_script', args: { language: input.language, title: input.title } });
        if (!opts.cluster) {
          const msg = '当前未连接计算集群，无法在集群执行绘图脚本；若使用本地数据请改用 run_local_plot_script。';
          opts.onEvent({ type: 'tool_result', tool: 'run_cluster_plot_script', status: 'error', result: msg });
          return msg;
        }
        const execRes = await executeClusterPlotScript({ cluster: opts.cluster, language: input.language, code: input.code, journalStyle: opts.journalStyle, signal: opts.signal });
        opts.signal?.throwIfAborted();
        if (!execRes.ok) {
          const errText = `集群绘图脚本执行失败 (exit=${execRes.exitCode})。\nstdout: ${execRes.stdout.slice(-1200)}\nstderr: ${execRes.stderr.slice(-1800)}`;
          opts.onEvent({ type: 'tool_result', tool: 'run_cluster_plot_script', status: 'error', result: errText.slice(0, 400) });
          return errText;
        }
        const scriptMeta: FigureScriptMeta = {
          language: input.language,
          code: input.code,
          executedOn: 'cluster',
          skillIds: [...activeSkillIdSet],
          dataSources: opts.dataSources.map(d => d.path),
          stdout: execRes.stdout.slice(0, 1200),
          stderr: execRes.stderr.slice(0, 1200),
        };
        const { newItems, replacedPrevious } = commitGeneratedPlotToCanvas('run_cluster_plot_script', execRes.generatedFiles, input, scriptMeta);
        const previewNames = newItems.slice(0, 6).map(i => i.name).join('、');
        const actionVerb = replacedPrevious ? '已在集群替换更新' : '已在集群生成';
        const summary = newItems.length > execRes.generatedFiles.length
          ? `${actionVerb} ${opts.cluster.label} ${execRes.generatedFiles.length} 张图表并自动拆分为 ${newItems.length} 个独立图层：${previewNames}${newItems.length > 6 ? ' 等' : ''}`
          : `${actionVerb} ${opts.cluster.label} ${newItems.length} 张图表并拉取挂载至画板：${previewNames}`;
        opts.onEvent({ type: 'tool_result', tool: 'run_cluster_plot_script', status: 'ok', result: summary });
        return summary;
      },
    }),

    emit_canvas_components: tool({
      description: 'Add one or more individually movable, resizable, editable vector components onto the canvas (for Graphical Abstracts, TOC diagrams, signaling pathways, experimental workflows, gene/protein schematics, panel badges A/B/C, icons, arrows, and callouts). Always break schematics into modular movable components rather than one monolithic image!',
      inputSchema: zodSchema(z.object({
        replaceBoard: z.boolean().optional().describe('Set true when redrawing, restyling, or replacing an existing figure/diagram on the board so new components never overlap old ones.'),
        items: z.array(z.object({
          kind: z.enum(['svg', 'shape', 'text', 'arrow', 'icon']),
          name: z.string().max(120).optional(),
          x: z.number().optional(),
          y: z.number().optional(),
          width: z.number().optional(),
          height: z.number().optional(),
          rotation: z.number().optional(),
          opacity: z.number().optional(),
          // For kind='svg'
          svgMarkup: z.string().optional().describe('Self-contained clean <svg viewBox="0 0 W H" xmlns="http://www.w3.org/2000/svg">...</svg> for a modular illustration component.'),
          // For kind='shape'
          variant: z.enum(['rect', 'rounded', 'ellipse', 'dashed-box', 'pill', 'membrane']).optional(),
          fill: z.string().optional(),
          stroke: z.string().optional(),
          strokeWidth: z.number().optional(),
          label: z.string().optional(),
          labelColor: z.string().optional(),
          // For kind='text'
          text: z.string().optional(),
          fontSize: z.number().optional(),
          fontWeight: z.enum(['normal', 'bold']).optional(),
          color: z.string().optional(),
          align: z.enum(['left', 'center', 'right']).optional(),
          backgroundColor: z.string().optional(),
          borderColor: z.string().optional(),
          isPanelBadge: z.boolean().optional(),
          // For kind='arrow'
          x1: z.number().optional(),
          y1: z.number().optional(),
          x2: z.number().optional(),
          y2: z.number().optional(),
          dashed: z.boolean().optional(),
          curved: z.boolean().optional(),
          headStyle: z.enum(['arrow', 'tbar', 'double', 'dot', 'none']).optional(),
          // For kind='icon'
          iconId: z.string().optional(),
          secondaryColor: z.string().optional(),
        })).min(1).max(48),
      })),
      execute: async (input) => {
        const isFullSchematicBatch = input.items.length >= 4;
        const shouldReplaceBoard = Boolean(input.replaceBoard) || (isFullSchematicBatch && !turnSchematicBatchIds && turnPlotBatches.length === 0 && wantsModifyOrRedrawPrompt);
        opts.onEvent({ type: 'tool_call', tool: 'emit_canvas_components', args: { count: input.items.length, replaceBoard: shouldReplaceBoard } });
        if (shouldReplaceBoard) nextZ = 1;
        const created: CanvasItem[] = [];
        let skippedDuplicateSvg = 0;
        for (const raw of input.items) {
          const id = `item-${crypto.randomUUID().slice(0, 8)}`;
          const base = {
            id,
            name: raw.name || raw.label || raw.text?.slice(0, 24) || '科研组件',
            x: Math.round(raw.x ?? 40),
            y: Math.round(raw.y ?? 40),
            width: Math.max(16, Math.min(2400, Math.round(raw.width ?? 220))),
            height: Math.max(16, Math.min(2400, Math.round(raw.height ?? 140))),
            rotation: raw.rotation ?? 0,
            opacity: Math.max(0.05, Math.min(1, raw.opacity ?? 1)),
            zIndex: nextZ++,
          };
          if (raw.kind === 'svg') {
            // 若本轮已通过 Python/R 脚本成功出图，禁止再通过 emit_canvas_components 叠放一整张重复大图
            if (
              !shouldReplaceBoard &&
              turnPlotBatches.length > 0 &&
              base.width >= opts.artboard.width * 0.4 &&
              base.height >= opts.artboard.height * 0.4
            ) {
              skippedDuplicateSvg += 1;
              continue;
            }
            const clean = sanitizeSvgMarkup(raw.svgMarkup || '');
            if (!clean) continue;
            // 自动将含多分组或内嵌文本的矢量 SVG 拆分为独立可拖动/改色/双击改字的精细图层
            const hasSubStructure = (/<text\b/i.test(clean) && (base.width >= 120 || base.height >= 80))
              || ((clean.match(/<g\b/gi)?.length || 0) >= 2 && base.width >= 160);
            if (hasSubStructure) {
              const decomposed = decomposeSvgToCanvasLayers(clean, {
                title: base.name,
                originX: base.x,
                originY: base.y,
                targetWidth: base.width,
                targetHeight: base.height,
                startZIndex: nextZ,
                fontFamily: style.font,
                script: { language: 'svg', code: clean, executedOn: 'vector', skillIds: [...activeSkillIdSet] },
              });
              if (decomposed && decomposed.length >= 2) {
                nextZ += decomposed.length;
                created.push(...decomposed);
                continue;
              }
            }
            created.push({
              ...base,
              kind: 'svg',
              svgMarkup: clean,
              script: { language: 'svg', code: clean, executedOn: 'vector', skillIds: [...activeSkillIdSet] },
            });
          } else if (raw.kind === 'shape') {
            created.push({
              ...base,
              kind: 'shape',
              variant: raw.variant || 'rounded',
              fill: raw.fill || '#F8FAFC',
              stroke: raw.stroke || style.palette[3] || '#3C5488',
              strokeWidth: raw.strokeWidth ?? 2,
              label: raw.label,
              labelColor: raw.labelColor || '#0F172A',
              fontSize: raw.fontSize ?? 13,
            });
          } else if (raw.kind === 'text') {
            created.push({
              ...base,
              width: Math.round(raw.width ?? (raw.isPanelBadge ? 34 : 240)),
              height: Math.round(raw.height ?? (raw.isPanelBadge ? 34 : 42)),
              kind: 'text',
              text: raw.text || raw.label || raw.name,
              fontSize: raw.fontSize ?? (raw.isPanelBadge ? 18 : 14),
              fontWeight: raw.fontWeight || (raw.isPanelBadge ? 'bold' : 'normal'),
              fontFamily: style.font,
              color: raw.color || '#0F172A',
              align: raw.align || (raw.isPanelBadge ? 'center' : 'left'),
              backgroundColor: raw.backgroundColor,
              borderColor: raw.borderColor,
              borderRadius: raw.isPanelBadge ? 6 : 4,
              padding: raw.isPanelBadge ? 4 : 6,
              isPanelBadge: raw.isPanelBadge,
            });
          } else if (raw.kind === 'arrow') {
            const x1 = Math.round(raw.x1 ?? raw.x);
            const y1 = Math.round(raw.y1 ?? raw.y);
            const x2 = Math.round(raw.x2 ?? (x1 + (raw.width ?? 120)));
            const y2 = Math.round(raw.y2 ?? y1);
            created.push({
              ...base,
              kind: 'arrow',
              x: Math.min(x1, x2),
              y: Math.min(y1, y2),
              width: Math.max(24, Math.abs(x2 - x1)),
              height: Math.max(24, Math.abs(y2 - y1)),
              x1,
              y1,
              x2,
              y2,
              stroke: raw.stroke || raw.color || style.palette[0] || '#334155',
              strokeWidth: raw.strokeWidth ?? 2.5,
              dashed: raw.dashed,
              curved: raw.curved,
              headStyle: raw.headStyle || 'arrow',
              label: raw.label || raw.text,
            });
          } else if (raw.kind === 'icon') {
            created.push({
              ...base,
              width: Math.round(raw.width ?? 84),
              height: Math.round(raw.height ?? 84),
              kind: 'icon',
              iconId: raw.iconId || 'cell',
              color: raw.color || style.palette[0] || '#2563EB',
              secondaryColor: raw.secondaryColor || style.palette[1] || '#4DBBD5',
              label: raw.label,
            });
          }
        }
        if (created.length === 0) {
          const msg = skippedDuplicateSvg > 0
            ? '本轮脚本图表已成功挂载至画板，已自动拦截重复叠加的整张矢量大图；如需补充角标或注释箭头请仅添加局部小组件。'
            : '未生成有效画板组件（请确认 svgMarkup 为合法 <svg> 或检查字段）。';
          opts.onEvent({ type: 'tool_result', tool: 'emit_canvas_components', status: skippedDuplicateSvg > 0 ? 'ok' : 'error', result: msg });
          return msg;
        }
        if (shouldReplaceBoard) {
          turnPlotBatches.length = 0;
          turnSchematicBatchIds = isFullSchematicBatch ? created.map(i => i.id) : null;
          emitCanvasOps([{ op: 'add_items', items: created, replaceBoard: true }]);
        } else if (isFullSchematicBatch && turnSchematicBatchIds && turnSchematicBatchIds.length > 0 && !wantsMultiPlotPrompt) {
          const prevIds = turnSchematicBatchIds;
          turnSchematicBatchIds = created.map(i => i.id);
          emitCanvasOps([
            { op: 'remove_items', ids: prevIds },
            { op: 'add_items', items: created },
          ]);
        } else {
          if (isFullSchematicBatch) turnSchematicBatchIds = created.map(i => i.id);
          emitCanvasOps([{ op: 'add_items', items: created }]);
        }
        const summary = `已向画板${shouldReplaceBoard ? '替换更新' : '添加'} ${created.length} 个独立可移动组件：${created.slice(0, 6).map(i => `${i.name}(${i.kind})`).join('、')}${created.length > 6 ? ' 等' : ''}`;
        opts.onEvent({ type: 'tool_result', tool: 'emit_canvas_components', status: 'ok', result: summary });
        return summary;
      },
    }),

    update_canvas_layout: tool({
      description: 'Reposition, resize, restyle, or remove existing components on the canvas board by item id.',
      inputSchema: zodSchema(z.object({
        updates: z.array(z.object({
          id: z.string(),
          x: z.number().optional(),
          y: z.number().optional(),
          width: z.number().optional(),
          height: z.number().optional(),
          rotation: z.number().optional(),
          opacity: z.number().optional(),
          zIndex: z.number().optional(),
          text: z.string().optional(),
          label: z.string().optional(),
          color: z.string().optional(),
          fill: z.string().optional(),
          stroke: z.string().optional(),
        })).optional(),
        removeIds: z.array(z.string()).optional(),
      })),
      execute: async (input) => {
        opts.onEvent({ type: 'tool_call', tool: 'update_canvas_layout', args: input });
        const ops: CanvasOperation[] = [];
        for (const u of input.updates || []) {
          const { id, ...patch } = u;
          ops.push({ op: 'update_item', id, patch: patch as Partial<CanvasItem> });
        }
        if (input.removeIds?.length) {
          ops.push({ op: 'remove_items', ids: input.removeIds });
        }
        if (ops.length > 0) {
          emitCanvasOps(ops);
        }
        const summary = `已更新画板布局（${(input.updates || []).length} 项修改，${(input.removeIds || []).length} 项移除）`;
        opts.onEvent({ type: 'tool_result', tool: 'update_canvas_layout', status: 'ok', result: summary });
        return summary;
      },
    }),
  };

  opts.onEvent({ type: 'status', message: `正在调用 ${opts.profile.model} 构思并绘制科研图表…` });

  try {
    const result = streamText({
      model,
      system: systemPrompt,
      messages: opts.messages.slice(-16),
      ...(isReasoningModel ? {} : { temperature: opts.profile.temperature ?? 0.2 }),
      maxOutputTokens: isReasoningModel ? 12288 : 8192,
      abortSignal: opts.signal,
      stopWhen: stepCountIs(12),
      tools,
    });

    let fullText = '';
    for await (const part of result.fullStream) {
      if (opts.signal?.aborted) break;
      if (part.type === 'text-delta') {
        fullText += part.text;
        opts.onEvent({ type: 'content', content: part.text });
      } else if (part.type === 'reasoning-delta') {
        opts.onEvent({ type: 'reasoning', content: part.text });
      } else if (part.type === 'tool-error') {
        const toolName = String((part as any).toolName || 'tool');
        const toolErr = (part as any).error;
        const msg = toolErr instanceof Error ? toolErr.message : String(toolErr || '工具调用参数校验失败');
        opts.onEvent({ type: 'tool_result', tool: toolName, status: 'error', result: msg.slice(0, 400) });
      } else if (part.type === 'error') {
        const err = (part as any).error;
        throw err instanceof Error ? err : new Error(String(err || 'AI stream error'));
      }
    }

    if (opts.signal?.aborted) return;
    // 兜底：若模型未走工具调用而是直接在回复文本中输出了 <svg>...</svg>，自动提取并挂载到画板
    if (emittedOpsCount === 0 && /<svg[\s\S]*?<\/svg>/i.test(fullText)) {
      const svgMatches = fullText.match(/<svg[\s\S]*?<\/svg>/gi) || [];
      const fallbackItems: CanvasItem[] = [];
      for (let i = 0; i < Math.min(svgMatches.length, 6); i++) {
        const clean = sanitizeSvgMarkup(svgMatches[i]);
        if (!clean) continue;
        const dims = parseSvgDimensions(clean);
        const box = fitToBox(dims.width, dims.height, Math.round(opts.artboard.width * 0.82), Math.round(opts.artboard.height * 0.82));
        const ox = Math.max(24, Math.round((opts.artboard.width - box.width) / 2) + i * 24);
        const oy = Math.max(24, Math.round((opts.artboard.height - box.height) / 2) + i * 20);
        const title = svgMatches.length > 1 ? `AI 矢量图 (${i + 1})` : 'AI 矢量图';
        const decomposed = decomposeSvgToCanvasLayers(clean, {
          title,
          originX: ox,
          originY: oy,
          targetWidth: box.width,
          targetHeight: box.height,
          startZIndex: nextZ,
          fontFamily: style.font,
          script: { language: 'svg', code: clean, executedOn: 'vector', skillIds: [...activeSkillIdSet] },
        });
        if (decomposed && decomposed.length >= 2) {
          nextZ += decomposed.length;
          fallbackItems.push(...decomposed);
        } else {
          fallbackItems.push({
            id: `item-${crypto.randomUUID().slice(0, 8)}`,
            kind: 'svg',
            name: title,
            x: ox,
            y: oy,
            width: box.width,
            height: box.height,
            rotation: 0,
            opacity: 1,
            zIndex: nextZ++,
            svgMarkup: clean,
            script: { language: 'svg', code: clean, executedOn: 'vector', skillIds: [...activeSkillIdSet] },
          });
        }
      }
      if (fallbackItems.length > 0) {
        emitCanvasOps([{ op: 'add_items', items: fallbackItems }]);
        opts.onEvent({
          type: 'tool_result',
          tool: 'emit_canvas_components',
          status: 'ok',
          result: `已自动从 AI 输出提取 ${fallbackItems.length} 个矢量图组件挂载至画板`,
        });
      }
    }

    opts.onEvent({ type: 'done', content: fullText });
  } catch (err: any) {
    if (opts.signal?.aborted || err?.name === 'AbortError') {
      opts.onEvent({ type: 'done', content: '' });
      return;
    }
    opts.onEvent({ type: 'error', error: err?.message || String(err) });
  }
}
