const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

// Runtime executables always live inside TRACE's own per-user directory. The
// folder picker can only change where the managed server stores model weights.
function managedOllama({ userData, dialog, getWindow, text, runtime, platform = process.platform, arch = process.arch }) {
  if (!userData || platform !== 'win32' || arch !== 'x64') return undefined;
  const { findRuntime, installRuntime, RUNTIME_BYTES } = runtime || require('./ollama-runtime.cjs');
  const root = path.join(userData, 'ollama');
  const preference = path.join(root, 'storage.json');
  const usable = dir => typeof dir === 'string' && path.isAbsolute(dir) && !dir.startsWith('\\\\') && !dir.includes('\0');

  async function directory() {
    try {
      const { modelsDir } = JSON.parse(await fs.readFile(preference, 'utf8'));
      return usable(modelsDir) ? modelsDir : undefined;
    } catch { return undefined; }
  }

  async function select(current) {
    const result = await dialog.showOpenDialog(getWindow(), {
      title: text('选择本地模型存储目录', 'Choose a local model folder'),
      defaultPath: current, properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return;
    const modelsDir = result.filePaths[0];
    const unavailable = () => new Error(text('请选择本机可写目录。', 'Choose a writable folder on this PC.'));
    if (!usable(modelsDir)) throw unavailable();
    const tmp = path.join(root, randomUUID() + '.tmp');
    try {
      if (!(await fs.stat(modelsDir)).isDirectory()) throw unavailable();
      await fs.access(modelsDir, fs.constants.W_OK);
      await fs.mkdir(root, { recursive: true });
      await fs.writeFile(tmp, JSON.stringify({ modelsDir }), { flag: 'wx', mode: 0o600 });
      await fs.rename(tmp, preference);
    } catch {
      await fs.unlink(tmp).catch(() => {});
      throw unavailable();
    }
  }

  return {
    root, bytes: RUNTIME_BYTES, directory, select,
    find: () => findRuntime(root),
    install: (signal, onProgress) => installRuntime(root, { text, signal, onProgress }),
  };
}

module.exports = { managedOllama };
