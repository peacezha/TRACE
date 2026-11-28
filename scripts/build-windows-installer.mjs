import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { windowsPackageConfig } from './windows-package-config.mjs';
import { getPath7za } from 'app-builder-lib/out/toolsets/7zip.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
// 默认输出到 release/；TRACE_RELEASE_DIR 可改到别的目录（例如 release/ 里的旧
// win-unpacked 被别的进程占用时，换个干净目录构建，构建产物不受影响）。
const configuredReleaseDir = process.env.TRACE_RELEASE_DIR;
const releaseDir = configuredReleaseDir
  ? path.resolve(root, configuredReleaseDir)
  : path.join(root, 'release');
const intermediateArchive = path.join(releaseDir, `${pkg.name}-${pkg.version}-x64.nsis.7z`);
const installer = path.join(releaseDir, `TRACE-Setup-${pkg.version}-x64.exe`);
const blockmap = installer + '.blockmap';
fs.mkdirSync(releaseDir, { recursive: true });
const configFile = path.join(releaseDir, 'windows-builder.json');
fs.writeFileSync(configFile, JSON.stringify(windowsPackageConfig(root, pkg.build), null, 2));

// electron-builder skips an archive whose timestamp looks current. A crashed
// 7-Zip process can leave a partial archive with a newer timestamp, so every
// installer build must remove these exact generated files first.
for (const generated of [intermediateArchive, installer, blockmap]) {
  fs.rmSync(generated, { force: true });
}

const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const builderCli = path.join(root, 'node_modules', 'electron-builder', 'cli.js');
const builderRoot = path.join(root, 'node_modules', 'app-builder-lib');
const nsisTemplates = path.join(builderRoot, 'templates', 'nsis');
const patchedFiles = new Map();

function patchBuilderFile(file, original, replacement) {
  const source = fs.readFileSync(file, 'utf8');
  const template = source.replaceAll('\r\n', '\n');
  if (!template.includes(original)) throw new Error('Installer template changed: ' + file);
  if (!patchedFiles.has(file)) patchedFiles.set(file, source);
  fs.writeFileSync(file, template.replace(original, replacement));
}

const archiveNeedle = 'const args = debug7zArgs("a");';
const extractTemplate = path.join(nsisTemplates, 'include', 'extractAppPackage.nsh');
const installTemplate = path.join(nsisTemplates, 'include', 'installer.nsh');
let built;
try {
  // Keep a single-threaded archive writer and use LZMA2 without executable
  // filters so the bundled NSIS extractor does not depend on newer codecs.
  patchBuilderFile(path.join(builderRoot, 'out', 'targets', 'archive.js'), archiveNeedle,
    archiveNeedle + '\n    args.push("-mmt=1");');
  patchBuilderFile(path.join(builderRoot, 'out', 'targets', 'archive.js'),
    'args.push("-mtm=off", "-mta=off");', 'args.push("-mf=off", "-mtm=off", "-mta=off");');

  // Skip the old uninstaller without touching its registry entries. Its
  // cross-volume rename can fail during upgrades even with no running app.
  const installUtil = path.join(nsisTemplates, 'include', 'installUtil.nsh');
  patchBuilderFile(installUtil, 'Function GetInQuotes', '!ifndef TRACE_IN_PLACE_UPGRADE\nFunction GetInQuotes');
  patchBuilderFile(installUtil, 'Var /GLOBAL isTryToKeepShortcuts', '!endif\n\nVar /GLOBAL isTryToKeepShortcuts');
  patchBuilderFile(installUtil, '!macro readReg VAR ROOT_KEY SUB_KEY NAME',
    '!ifndef TRACE_IN_PLACE_UPGRADE\n!macro readReg VAR ROOT_KEY SUB_KEY NAME');
  const uninstallMacro = '!macro uninstallOldVersion ROOT_KEY\n  Push "${ROOT_KEY}"\n  Call uninstallOldVersion\n!macroend';
  patchBuilderFile(installUtil, uninstallMacro, uninstallMacro + '\n!endif');
  const installSection = path.join(nsisTemplates, 'installSection.nsh');
  patchBuilderFile(installSection, '!insertmacro uninstallOldVersion SHELL_CONTEXT',
    '!ifndef TRACE_IN_PLACE_UPGRADE\n!insertmacro uninstallOldVersion SHELL_CONTEXT');
  patchBuilderFile(installSection, 'SetOutPath $INSTDIR', '!endif\n\nSetOutPath $INSTDIR');

  patchBuilderFile(installTemplate, '!include "extractAppPackage.nsh"', 'Var /GLOBAL TRACE_STAGE_DIR\n!include "extractAppPackage.nsh"');
  patchBuilderFile(extractTemplate, '  CreateDirectory "$PLUGINSDIR\\7z-out"\n  ClearErrors\n  SetOutPath "$PLUGINSDIR\\7z-out"',
    ['  ClearErrors',
      '  GetTempFileName $TRACE_STAGE_DIR "$INSTDIR"',
      '  IfErrors TraceStageFailed',
      '  Delete "$TRACE_STAGE_DIR"',
      '  CreateDirectory "$TRACE_STAGE_DIR"',
      '  IfErrors TraceStageFailed',
      '  SetOutPath "$TRACE_STAGE_DIR\\payload"',
      '  IfErrors TraceStageFailed'].join('\n'));

  patchBuilderFile(extractTemplate, '  Nsis7z::Extract "${FILE}"\n  Pop $R0\n  SetOutPath $R0',
    ['  Nsis7z::Extract "${FILE}"',
      '  IfErrors TraceExtractionFailed',
      '  IfFileExists "$TRACE_STAGE_DIR\\payload\\${APP_EXECUTABLE_FILENAME}" 0 TraceExtractionFailed',
      '  IfFileExists "$TRACE_STAGE_DIR\\payload\\resources\\app.asar" 0 TraceExtractionFailed',
      '  Pop $R0', '  SetOutPath $R0',
      '  Rename "$TRACE_STAGE_DIR\\payload\\resources" "$TRACE_STAGE_DIR\\resources"',
      '  IfErrors TraceStageFailed'].join('\n'));

  const extractSource = fs.readFileSync(extractTemplate, 'utf8');
  const fallbackStart = extractSource.indexOf('    # As an absolutely last resort');
  const fallbackEnd = extractSource.indexOf('  RetryExtract7za:', fallbackStart);
  if (fallbackStart < 0 || fallbackEnd < 0) throw new Error('NSIS extraction fallback changed');
  patchBuilderFile(extractTemplate, extractSource.slice(fallbackStart, fallbackEnd),
    ['    Goto AbortExtract7za',
      '  TraceStageFailed:',
      '    IfSilent AbortExtract7za',
      '    MessageBox MB_OK|MB_ICONSTOP "$(traceInstallWriteFailed)$\\r$\\n$INSTDIR"',
      '    Goto AbortExtract7za',
      '  TraceExtractionFailed:',
      '    DetailPrint "Could not extract the TRACE installation files."',
      '    IfSilent AbortExtract7za',
      '    MessageBox MB_OK|MB_ICONSTOP "$(traceExtractionFailed)"',
      '  AbortExtract7za:', '    SetOutPath "$INSTDIR"',
      '    StrCmp $TRACE_STAGE_DIR "" +2', '      RMDir /r "$TRACE_STAGE_DIR"',
      '    SetErrorLevel 1', '    Quit', '',
      '  TracePromoteResources:',
      '    ClearErrors',
      '    IfFileExists "$INSTDIR\\resources\\*.*" 0 TraceMoveResources',
      '    Rename "$INSTDIR\\resources" "$TRACE_STAGE_DIR\\previous-resources"',
      '    IfErrors TraceRetryFiles',
      '  TraceMoveResources:',
      '    Rename "$TRACE_STAGE_DIR\\resources" "$INSTDIR\\resources"',
      '    IfErrors 0 DoneExtract7za',
      '    IfFileExists "$TRACE_STAGE_DIR\\previous-resources\\*.*" 0 TraceRetryFiles',
      '    ClearErrors',
      '    Rename "$TRACE_STAGE_DIR\\previous-resources" "$INSTDIR\\resources"',
      '    IfErrors 0 TraceRetryFiles',
      '    DetailPrint "Could not restore the previous TRACE resources: $TRACE_STAGE_DIR"',
      '    IfSilent +2',
      '      MessageBox MB_OK|MB_ICONSTOP "$(traceInstallWriteFailed)$\\r$\\n$TRACE_STAGE_DIR"',
      '    SetErrorLevel 1',
      '    Quit', '', ''].join('\n'));
  patchBuilderFile(extractTemplate, '    CopyFiles /SILENT "$PLUGINSDIR\\7z-out\\*" $OUTDIR\n    IfErrors 0 DoneExtract7za',
    ['    ClearErrors', '    CopyFiles /SILENT "$TRACE_STAGE_DIR\\payload\\*" $OUTDIR',
      '    IfErrors 0 TracePromoteResources', '  TraceRetryFiles:'].join('\n'));
  patchBuilderFile(extractTemplate, '  DoneExtract7za:\n!macroend',
    '  DoneExtract7za:\n    RMDir /r "$TRACE_STAGE_DIR"\n!macroend');
  patchBuilderFile(extractTemplate,
    '      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDRETRY IDCANCEL AbortExtract7za',
    ['      IfSilent AbortExtract7za',
      '      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(traceInstallWriteFailed)$\\r$\\n$INSTDIR" /SD IDCANCEL IDRETRY RetryExtract7za',
      '      Goto AbortExtract7za'].join('\n'));

  built = spawnSync(process.execPath, [
    builderCli,
    '--win',
    'nsis',
    '--publish',
    'never',
    '--config', configFile,
    '--config.compression=normal',
    `--config.electronDist=${electronDist}`,
    `--config.directories.output=${releaseDir}`,
  ], {
    cwd: root,
    env: { ...process.env, ELECTRON_BUILDER_COMPRESSION_LEVEL: '1', ELECTRON_BUILDER_7Z_FILTER: '' },
    stdio: 'inherit',
  });
} finally {
  for (const [file, source] of patchedFiles) fs.writeFileSync(file, source);
}
if (built.status !== 0) process.exit(built.status ?? 1);

for (const artifact of [installer, blockmap, path.join(releaseDir, 'latest.yml')]) {
  if (!fs.statSync(artifact).isFile() || fs.statSync(artifact).size === 0) {
    throw new Error(`installer artifact is missing or empty: ${artifact}`);
  }
}

// Test the archive embedded in the finished installer.
const sevenZip = await getPath7za();
const verified = spawnSync(sevenZip, ['t', installer], { cwd: root, stdio: 'inherit' });
if (verified.status !== 0) {
  throw new Error(`installer CRC verification failed: ${installer}`);
}
console.log(`[installer] CRC verification passed: ${installer}`);
