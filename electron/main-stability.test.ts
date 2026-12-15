import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const mainSource = fs.readFileSync(path.join(process.cwd(), 'electron', 'main.cjs'), 'utf8');

describe('desktop renderer stability guards', () => {
  it('keeps hardware acceleration on by default and arms crash-triggered software fallback before app readiness', () => {
    expect(mainSource).toContain('GPU_FALLBACK_FLAG');
    expect(mainSource).toContain('if (softwareRenderingFallback)');
    expect(mainSource).toContain('app.disableHardwareAcceleration()');
    expect(mainSource).not.toContain("if (process.platform === 'win32') app.disableHardwareAcceleration()");
    expect(mainSource.indexOf('app.disableHardwareAcceleration()'))
      .toBeLessThan(mainSource.indexOf('app.whenReady().then('));
    expect(mainSource).toContain("details?.type === 'GPU'");
    expect(mainSource).toContain('MAX_GPU_CRASHES_BEFORE_FALLBACK');
  });

  it('uses async buffered log streaming with runtime rotation and duplicate console suppression', () => {
    expect(mainSource).toContain('fs.createWriteStream(logFile');
    expect(mainSource).toContain('rotateLogFileAsync');
    expect(mainSource).toContain('repeatedConsoleCount');
  });

  it('recovers a crashed renderer and detects crash loops', () => {
    expect(mainSource).toContain("win.webContents.on('render-process-gone'");
    expect(mainSource).toContain('reloadIgnoringCache()');
    expect(mainSource).toContain('MAX_RENDERER_RECOVERIES');
  });

  it('resyncs Windows renderer focus after splash/native dialogs and avoids native confirm/alert in App.tsx', () => {
    expect(mainSource).toContain('function refocusWindow(win)');
    expect(mainSource).toContain("ipcMain.handle('trace:window:refocus'");
    expect(mainSource).toContain('win.webContents.focus()');
    const appSource = fs.readFileSync(path.join(process.cwd(), 'src', 'App.tsx'), 'utf8');
    expect(appSource).not.toMatch(/\bwindow\.(confirm|alert)\(/);
  });

  it('auto-restarts an unexpectedly exited backend on the same port and desktop token', () => {
    expect(mainSource).toContain('MAX_BACKEND_RESTARTS');
    expect(mainSource).toContain('function startBackend(port, reusedDesktopToken)');
    expect(mainSource).toContain('startBackend(port, desktopToken)');
  });
});
