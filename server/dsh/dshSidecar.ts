// dsh sdk sidecar 生命周期托管：provisioning（sdk profile 模板物化 + 插件安装 +
// cordis.patch.yml 合并）、spawn `dsh --profile sdk`（stdio 换行 JSON-RPC）、
// initialize 握手即就绪、崩溃指数退避重启、显式停止。同一时刻只允许一个启动流程，
// 并发 ensureSidecar 调用共享同一个 in-flight Promise。
//
// 0.2.1-alpha.5 起通信面从 HTTP/WS（dsh web）迁到官方 SDK stdio 通道：
// 不再有监听端口，EnsureSidecarResult.baseUrl 保留字段形状（调用方只做真值判断），
// 实际值为固定哨兵 SDK_CHANNEL_SENTINEL；真正的会话句柄经 getSidecarClient() 暴露。

import { exec, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { load as yamlLoad, dump as yamlDump } from 'js-yaml';
import { APP_ROOT, DATA_ROOT, dataPath, ensureDir } from '../paths';
import { terminateProcessTree } from '../processTree';
import { repairConflictingDeepSeekThinkingSetting, repairInvalidDeepSeekBaseUrlSetting } from './dshConfigSafety';
import { writeFileAtomic0600 } from './fileUtils';
import { DshSdkClient, type DshReasoningEffort } from './dshSdkClient';

export type SidecarStatus = 'stopped' | 'provisioning' | 'starting' | 'ready' | 'restarting' | 'failed';

export interface SidecarStatusInfo {
  status: SidecarStatus;
  baseUrl?: string;
  reason?: string;
  restarts: number;
}

export interface EnsureSidecarOptions {
  /** trace-dsh-plugin 源码目录（dev 下是真实目录；打包后是 .asar 内路径，会先拷出） */
  pluginSourceDir: string;
  /** 要暴露给 dsh 技能系统的技能目录列表（.asar 路径同样先拷出） */
  skillDirs: string[];
  /** 追加给 dsh 进程的环境变量（如 DEEPSEEK_API_KEY）；空值不设置 */
  extraEnv?: Record<string, string | undefined>;
  /** 缺省时在 skillDirs 里按约定相对路径探测 */
  wheatomicsScript?: string;
  githubMirrorScript?: string;
  /** 缺省 http://127.0.0.1:<PORT||3003> */
  traceBaseUrl?: string;
  /** initialize 的 provider 路由（缺省 deepseek-official）。变更触发 sidecar 重启。 */
  provider?: string;
  /** initialize 的模型（缺省 deepseek-flash）。变更触发 sidecar 重启。 */
  model?: string;
  /** 0.3.0-rc.1 推理深度档位（off / low / high / max）；省略沿用适配器默认。 */
  reasoningEffort?: DshReasoningEffort;
  /** 0.3.0-rc.1 待办清单未更新提醒开关（映射到 tool-todo.reminder.enabled）。 */
  todoReminder?: boolean;
  /** 后台作业自动续跑等场景保留当前已就绪 sidecar 的 reasoningEffort / todoReminder，不因缺省值触发重启。 */
  preserveActiveRuntimeTuning?: boolean;
}

// 显式 undefined 的判别联合：项目 tsconfig 未开 strict，属性在两个分支都直接可访问，
// 不依赖严格模式下的判别收窄。
export type EnsureSidecarResult =
  | { ok: true; baseUrl: string; reason?: undefined }
  | { ok: false; baseUrl?: undefined; reason: string };

/** sdk 通道没有 HTTP 端口；保留 baseUrl 字段仅为兼容既有调用方的真值判断。 */
export const SDK_CHANNEL_SENTINEL = 'sdk+stdio://local';

const MAX_RESTARTS = 3;
// 打包环境首启较慢（临时目录解压 + 依赖树大 + profile 初始化），实测首次 boot >30s；
// 给足 120s（此时 SSE 请求仍受 15 分钟看门狗保护，用户体验是"启动 dsh 引擎…"等待）。
const STARTUP_TIMEOUT_MS = 120_000;

let status: SidecarStatus = 'stopped';
let failReason: string | undefined;
let restarts = 0;
let sdkClient: DshSdkClient | undefined;
let intentionalStop = false;
let inFlight: Promise<EnsureSidecarResult> | undefined;
let lastOptions: EnsureSidecarOptions | undefined;
let activeOptionsFingerprint: string | undefined;
let activeNormalizedConfig: {
  provider: string;
  model: string;
  reasoningEffort: string;
  todoReminder: boolean;
  extraEnvKey: string;
  traceBaseUrl: string;
  pluginSourceDir: string;
  skillDirsKey: string;
} | undefined;
let activeSidecarLeases = 0;
let ensureQueue: Promise<void> = Promise.resolve();
let idleShutdownTimer: ReturnType<typeof setTimeout> | undefined;

const DEFAULT_IDLE_SHUTDOWN_MS = 20 * 60_000;

function idleShutdownMs(): number {
  const raw = Number(process.env.TRACE_DSH_IDLE_SHUTDOWN_MS);
  if (Number.isFinite(raw) && raw >= 0) return raw;
  return DEFAULT_IDLE_SHUTDOWN_MS;
}

function clearIdleShutdownTimer(): void {
  if (!idleShutdownTimer) return;
  clearTimeout(idleShutdownTimer);
  idleShutdownTimer = undefined;
}

function scheduleIdleShutdown(): void {
  clearIdleShutdownTimer();
  const timeoutMs = idleShutdownMs();
  if (timeoutMs <= 0 || status !== 'ready' || activeSidecarLeases > 0) return;
  idleShutdownTimer = setTimeout(() => {
    idleShutdownTimer = undefined;
    if (status === 'ready' && activeSidecarLeases === 0) {
      console.log('[dsh-sidecar] idle for %d min with 0 active turns; stopping sidecar to free memory', Math.round(timeoutMs / 60_000));
      stopSidecar();
    }
  }, timeoutMs);
  idleShutdownTimer.unref?.();
}

/** 供 dshAgentRunner / dshJobResumer 在整轮执行期间持有租约，防止并发请求触发 sidecar 重启误杀在途会话。 */
export function acquireSidecarLease(): () => void {
  clearIdleShutdownTimer();
  activeSidecarLeases += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeSidecarLeases = Math.max(0, activeSidecarLeases - 1);
    if (activeSidecarLeases === 0) {
      scheduleIdleShutdown();
    }
  };
}

export function getActiveSidecarLeaseCount(): number {
  return activeSidecarLeases;
}

function defaultTraceBaseUrl(): string {
  return `http://127.0.0.1:${Number(process.env.PORT || 3017)}`;
}

/**
 * 定位随应用分发的内嵌 dsh（vendor/dsh/lib/bin.js，整树 vendor、不经过 npm/打包器
 * 依赖收集——electron-builder 的生产依赖裁剪会丢掉 dsh 嵌套树里的三方包，实测踩坑）。
 * dev 下在 APP_ROOT/vendor；打包后由 windows-package-config.mjs 放进 resources/trace-dsh
 * （兼容旧版 trace_lab-dsh 以及 asarUnpack/vendor/dsh）。
 * node_modules/@deepseek-ai 路径仅作历史兼容兜底。
 */
export function resolveBundledDshBinForRoot(
  appRoot: string,
  existsSync: (p: string) => boolean = fs.existsSync,
): string | undefined {
  const candidates: string[] = [];
  if (path.basename(appRoot) === 'app.asar') {
    const resourcesDir = path.dirname(appRoot);
    candidates.push(path.join(resourcesDir, 'trace-dsh', 'lib', 'bin.js'));
    candidates.push(path.join(resourcesDir, 'trace_lab-dsh', 'lib', 'bin.js'));
  }
  for (const rel of [path.join('vendor', 'dsh', 'lib', 'bin.js'), path.join('node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js')]) {
    const asarPath = path.join(appRoot, rel);
    candidates.push(asarPath.replace(
      `${path.sep}app.asar${path.sep}`,
      `${path.sep}app.asar.unpacked${path.sep}`,
    ));
    candidates.push(asarPath);
  }
  for (const candidate of candidates) {
    try {
      if (existsSync(candidate)) return candidate;
    } catch { /* ignore */ }
  }
  return undefined;
}

function resolveBundledDshBin(): string | undefined {
  return resolveBundledDshBinForRoot(APP_ROOT);
}

/** 随包分发的 node 运行时（vendor/node-runtime/node.exe，0.2.1 起要求 Node≥24.2）。 */
function resolveBundledNode(): string | undefined {
  const rel = path.join('vendor', 'node-runtime', process.platform === 'win32' ? 'node.exe' : 'node');
  const asarPath = path.join(APP_ROOT, rel);
  const unpackedPath = asarPath.replace(
    `${path.sep}app.asar${path.sep}`,
    `${path.sep}app.asar.unpacked${path.sep}`,
  );
  for (const candidate of [unpackedPath, asarPath]) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch { /* ignore */ }
  }
  return undefined;
}

/**
 * 跑内嵌 dsh 的 node 可执行：优先随包的 node.exe——Electron 的 ELECTRON_RUN_AS_NODE
 * 跑不了 dsh loader 依赖的 node-addon-require-builtin 原生模块（打包实测：
 * 同一份 vendor 树系统 node 能 boot、Electron run-as-node 不能）。兜底才用
 * TRACE_NODE_EXECUTABLE（Electron）/ process.execPath。
 */
function dshNodeExecutable(): string {
  return resolveBundledNode() || process.env.TRACE_NODE_EXECUTABLE || process.execPath;
}

/** 仅当真的把 Electron 本体当 node 用时才需要 ELECTRON_RUN_AS_NODE=1。 */
function dshNodeEnv(): Record<string, string> {
  if (resolveBundledNode()) return {};
  return process.env.TRACE_NODE_EXECUTABLE ? { ELECTRON_RUN_AS_NODE: '1' } : {};
}

// TRACE authenticates its renderer separately. DSH tools use the scoped bridge
// credential and have no use for the server's desktop or storage secrets.
const serverSecrets = new Set([
  'TRACE_DESKTOP_TOKEN', 'TRACE_ENCRYPTION_KEY', 'TRACE_WEB_PASSWORD',
  'TRACE_PUBLIC_WORKER_TOKEN', 'SESSION_SECRET',
]);

export function dshLaunchEnv(extra?: NodeJS.ProcessEnv, inherited: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env = { ...inherited, ...dshNodeEnv() };
  for (const [key, value] of Object.entries(extra || {})) {
    if (value) env[key] = value;
  }
  for (const key of Object.keys(env)) {
    if (serverSecrets.has(key.toUpperCase())) delete env[key];
  }
  return env;
}

/**
 * dsh 启动命令：1. DSH_BIN 显式覆盖（完整命令行，shell 执行）；
 * 2. 内嵌 bin.js（node 直跑 argv，无 shell）；3. 全局安装兜底 npx。
 */
function dshSpawnSpec(): { command: string; args: string[]; shell: boolean } {
  if (process.env.DSH_BIN) return { command: `${process.env.DSH_BIN} --profile sdk`, args: [], shell: true };
  const bundled = resolveBundledDshBin();
  if (bundled) return { command: dshNodeExecutable(), args: [bundled, '--profile', 'sdk'], shell: false };
  return { command: 'npx @deepseek-ai/dsh --profile sdk', args: [], shell: true };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function getSidecarStatus(): SidecarStatusInfo {
  return { status, baseUrl: status === 'ready' ? SDK_CHANNEL_SENTINEL : undefined, reason: failReason, restarts };
}

let cachedBundledDshVersion: string | undefined;

/** 读取内嵌 @deepseek-ai/dsh 的版本号（如 0.3.0-rc.1），供前端能力展示与诊断。 */
export function getBundledDshVersion(): string | undefined {
  if (cachedBundledDshVersion) return cachedBundledDshVersion;
  const bin = resolveBundledDshBin();
  if (!bin) return undefined;
  try {
    const pkgPath = path.resolve(path.dirname(bin), '..', 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version) {
      cachedBundledDshVersion = pkg.version;
      return cachedBundledDshVersion;
    }
  } catch { /* ignore */ }
  return undefined;
}

export function getSidecarRuntimeInfo() {
  return {
    version: getBundledDshVersion() || 'unknown',
    status,
    restarts,
    reason: failReason,
    provider: activeNormalizedConfig?.provider,
    model: activeNormalizedConfig?.model,
    reasoningEffort: activeNormalizedConfig?.reasoningEffort || 'high',
    todoReminder: activeNormalizedConfig?.todoReminder ?? false,
    activeTurns: activeSidecarLeases,
    features: [
      'slash_commands',       // /compact, /goal via session/query
      'multimodal_images',    // inline SdkEncodedImageBlock
      'reasoning_effort',     // off | low | high | max
      'todo_reminder',        // tool-todo reminder toggle
      'office_document_tools',// /office skill & document_* tools
      'apply_patch',          // structured patch editing
      'subagent_events',      // live subagent started/finished
      'compaction_summary',   // compaction summary preview
      'cordis_inspect',       // runtime self-inspection
    ],
  };
}

/** 就绪后的 stdio 协议客户端；sidecar 未就绪/已停止时为 undefined。 */
export function getSidecarClient(): DshSdkClient | undefined {
  return status === 'ready' ? sdkClient : undefined;
}

function normalizeOptionsForFingerprint(opts: EnsureSidecarOptions) {
  return {
    pluginSourceDir: path.resolve(opts.pluginSourceDir),
    skillDirs: [...opts.skillDirs].map(item => path.resolve(item)).sort(),
    wheatomicsScript: opts.wheatomicsScript || '',
    githubMirrorScript: opts.githubMirrorScript || '',
    // 与 provision() 保持完全一致的默认地址，防止省略 traceBaseUrl 的后台唤醒与前台请求指纹不一致而误杀 sidecar。
    traceBaseUrl: opts.traceBaseUrl || defaultTraceBaseUrl(),
    // provider/model/reasoningEffort 是 initialize 级配置，协议不支持运行中改路由：变更必须重启。
    provider: opts.provider || 'deepseek-official',
    model: opts.model || 'deepseek-flash',
    reasoningEffort: opts.reasoningEffort || '',
    todoReminder: opts.todoReminder === true,
    extraEnv: Object.entries(opts.extraEnv || {})
      .filter(([, value]) => Boolean(value))
      .sort(([a], [b]) => a.localeCompare(b)),
  };
}

export function computeSidecarOptionsFingerprint(opts: EnsureSidecarOptions): string {
  return createHash('sha256').update(JSON.stringify(normalizeOptionsForFingerprint(opts))).digest('hex');
}

function optionsFingerprint(opts: EnsureSidecarOptions): string {
  return computeSidecarOptionsFingerprint(opts);
}

function describeConfigDiff(
  prev: typeof activeNormalizedConfig,
  next: ReturnType<typeof normalizeOptionsForFingerprint>,
): string[] {
  if (!prev) return ['initial'];
  const nextExtraKey = createHash('sha256').update(JSON.stringify(next.extraEnv)).digest('hex');
  const nextSkillKey = next.skillDirs.join('\0');
  const diffs: string[] = [];
  if (prev.provider !== next.provider) diffs.push(`provider(${prev.provider}->${next.provider})`);
  if (prev.model !== next.model) diffs.push(`model(${prev.model}->${next.model})`);
  if (prev.reasoningEffort !== next.reasoningEffort) diffs.push(`reasoningEffort(${prev.reasoningEffort || 'default'}->${next.reasoningEffort || 'default'})`);
  if (prev.todoReminder !== next.todoReminder) diffs.push(`todoReminder(${prev.todoReminder}->${next.todoReminder})`);
  if (prev.extraEnvKey !== nextExtraKey) diffs.push('extraEnv');
  if (prev.traceBaseUrl !== next.traceBaseUrl) diffs.push(`traceBaseUrl(${prev.traceBaseUrl}->${next.traceBaseUrl})`);
  if (prev.pluginSourceDir !== next.pluginSourceDir) diffs.push('pluginSourceDir');
  if (prev.skillDirsKey !== nextSkillKey) diffs.push('skillDirs');
  return diffs.length > 0 ? diffs : ['other'];
}

async function waitForStoppedProcess(proc: ChildProcess | undefined): Promise<void> {
  if (!proc || proc.exitCode !== null) return;
  await Promise.race([
    new Promise<void>(resolve => proc.once('exit', () => resolve())),
    sleep(3_500),
  ]);
}

async function ensureConfiguredSidecar(opts: EnsureSidecarOptions): Promise<EnsureSidecarResult> {
  // 后台作业自动续跑（preserveActiveRuntimeTuning）或调用方未指定推理档位/提醒开关时，
  // 若当前 sidecar 已就绪，沿用其活跃配置，避免 max<->default 来回重启销毁实时会话。
  const effectiveOpts: EnsureSidecarOptions = (status === 'ready' && activeNormalizedConfig)
    ? {
        ...opts,
        reasoningEffort: opts.reasoningEffort ?? (
          (opts.preserveActiveRuntimeTuning || activeNormalizedConfig.reasoningEffort)
            ? (activeNormalizedConfig.reasoningEffort as DshReasoningEffort | undefined)
            : undefined
        ),
        todoReminder: opts.todoReminder !== undefined
          ? opts.todoReminder
          : (opts.preserveActiveRuntimeTuning ? activeNormalizedConfig.todoReminder : opts.todoReminder),
      }
    : opts;
  const normalized = normalizeOptionsForFingerprint(effectiveOpts);
  const fingerprint = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
  const normalizedSummary = {
    provider: normalized.provider,
    model: normalized.model,
    reasoningEffort: normalized.reasoningEffort,
    todoReminder: normalized.todoReminder,
    extraEnvKey: createHash('sha256').update(JSON.stringify(normalized.extraEnv)).digest('hex'),
    traceBaseUrl: normalized.traceBaseUrl,
    pluginSourceDir: normalized.pluginSourceDir,
    skillDirsKey: normalized.skillDirs.join('\0'),
  };
  if (status === 'failed') {
    // 上一次请求耗尽崩溃重试后，后续独立请求允许做一次全新冷启动，
    // 避免 sidecar 在整个桌面生命周期内永久熔断。
    stopSidecar();
  }
  if (status === 'ready' && activeOptionsFingerprint && activeOptionsFingerprint !== fingerprint) {
    const diffs = describeConfigDiff(activeNormalizedConfig, normalized);
    if (activeSidecarLeases > 0) {
      // 严禁在仍有 DSH 回合执行时重启 sidecar（会导致在途工具调用被 disposed 强杀）。
      const routeMatches = Boolean(
        activeNormalizedConfig
        && activeNormalizedConfig.provider === normalizedSummary.provider
        && activeNormalizedConfig.model === normalizedSummary.model
        && activeNormalizedConfig.reasoningEffort === normalizedSummary.reasoningEffort
        && activeNormalizedConfig.extraEnvKey === normalizedSummary.extraEnvKey,
      );
      if (routeMatches) {
        console.warn('[dsh-sidecar] ignoring non-routing config diff [%s] while %d turn(s) active', diffs.join(', '), activeSidecarLeases);
        return { ok: true, baseUrl: SDK_CHANNEL_SENTINEL };
      }
      console.warn('[dsh-sidecar] refusing restart for [%s] while %d DSH turn(s) are active', diffs.join(', '), activeSidecarLeases);
      return { ok: false, reason: `sidecar_busy_different_config: ${diffs.join(', ')}` };
    }
    console.log('[dsh-sidecar] provider configuration changed [%s]; restarting sidecar', diffs.join(', '));
    const previous = sdkClient?.process;
    stopSidecar();
    await waitForStoppedProcess(previous);
  }
  lastOptions = effectiveOpts;
  const result = await ensureLoop(effectiveOpts);
  if (result.ok) {
    activeOptionsFingerprint = fingerprint;
    activeNormalizedConfig = normalizedSummary;
  }
  return result;
}

export function ensureSidecar(opts: EnsureSidecarOptions): Promise<EnsureSidecarResult> {
  const run = ensureQueue.then(() => ensureConfiguredSidecar(opts));
  ensureQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function ensureLoop(opts: EnsureSidecarOptions): Promise<EnsureSidecarResult> {
  for (;;) {
    if (status === 'ready' && sdkClient) return { ok: true, baseUrl: SDK_CHANNEL_SENTINEL };
    if (status === 'failed') return { ok: false, reason: failReason || 'dsh sidecar failed' };
    if (inFlight) {
      const result = await inFlight;
      // 启动流程结束时若正处于崩溃重启窗口，继续等待重启结果而不是把中间失败抛给调用方。
      if (result.ok || status !== 'restarting') return result;
      continue;
    }
    if (status === 'restarting') {
      // 崩溃退避计时中：等重启流程被调度起来。
      await sleep(250);
      continue;
    }
    // status === 'stopped'（或首次调用）：发起唯一启动流程。本赋值同步完成，
    // 后续并发调用会撞上上面的 inFlight 分支，保证同一时刻只有一个 boot。
    intentionalStop = false;
    restarts = 0;
    inFlight = boot(opts).finally(() => { inFlight = undefined; });
  }
}

export function stopSidecar(): void {
  clearIdleShutdownTimer();
  intentionalStop = true;
  restarts = 0;
  failReason = undefined;
  activeOptionsFingerprint = undefined;
  activeNormalizedConfig = undefined;
  status = 'stopped';
  const client = sdkClient;
  sdkClient = undefined;
  if (client) {
    // 先给 shutdown RPC 一个优雅退出的机会（应答后 dsh 自行 exit 0），再杀树兜底。
    void client.shutdown(3_000).catch(() => { /* 尽力而为 */ });
    const proc = client.process;
    const completeTreeStopped = terminateProcessTree(proc);
    if (!completeTreeStopped) {
      const killer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch { /* 已退出 */ }
      }, 3_000);
      killer.unref?.();
    }
  }
}

async function boot(opts: EnsureSidecarOptions): Promise<EnsureSidecarResult> {
  status = 'provisioning';
  try {
    const provisioned = await provision(opts);
    if (!provisioned.ok) {
      status = 'stopped';
      failReason = provisioned.reason || 'provisioning_failed';
      return { ok: false, reason: failReason };
    }
  } catch (err) {
    status = 'stopped';
    failReason = `provisioning_failed: ${err instanceof Error ? err.message : String(err)}`;
    return { ok: false, reason: failReason };
  }

  status = 'starting';
  const started = await spawnAndHandshake(opts);
  if (!started.ok || !started.client) {
    status = 'stopped';
    failReason = started.reason || 'startup_failed';
    return { ok: false, reason: failReason };
  }
  status = 'ready';
  sdkClient = started.client;
  failReason = undefined;
  scheduleIdleShutdown();
  return { ok: true, baseUrl: SDK_CHANNEL_SENTINEL };
}

/* ---------------- provisioning ---------------- */

function quoteArg(value: string): string {
  return `"${value.replace(/"/g, '\\"')}"`;
}

/** 判断路径是否仍位于未解包的 .asar 归档内（app.asar.unpacked 属于真实磁盘目录，无需拷贝）。 */
export function isInsideAsarArchive(targetPath: string): boolean {
  const normalized = targetPath.replace(/\\/g, '/').toLowerCase();
  return (normalized.includes('.asar/') && !normalized.includes('.asar.unpacked/'))
    || normalized.endsWith('.asar');
}

/** .asar 归档内路径对 dsh/pnpm 不可读，先递归拷到 DATA_ROOT/dsh-assets 下再使用；真实目录及 app.asar.unpacked 直接复用，避免每次启动同步复制数千文件。 */
export function materializeAsset(sourceDir: string, destDir: string): string | undefined {
  const realSource = toUnpackedPath(sourceDir);
  if (!isInsideAsarArchive(realSource)) {
    return fs.existsSync(realSource) ? realSource : undefined;
  }
  if (!fs.existsSync(realSource)) return undefined;
  fs.rmSync(destDir, { recursive: true, force: true });
  ensureDir(path.dirname(destDir));
  // bioSkills 体量大且不在 customSkillDirs 挂载列表（两层嵌套 dsh 发现不了），跳过以省启动拷贝
  copyDirRecursive(realSource, destDir, new Set(['bioSkills']));
  return destDir;
}

/** `...\resources\app.asar\<rel>` → `...\resources\app.asar.unpacked\<rel>`（unpacked 存在才换，否则原样）。 */
function toUnpackedPath(p: string): string {
  const unpacked = p.replace(
    `${path.sep}app.asar${path.sep}`,
    `${path.sep}app.asar.unpacked${path.sep}`,
  );
  if (unpacked !== p) {
    try {
      if (fs.existsSync(unpacked)) return unpacked;
    } catch { /* ignore */ }
  }
  return p;
}

/**
 * 递归目录拷贝。不能用 fs.cpSync：Electron 的 asar 补丁覆盖 readdir/stat/readFile
 * 等经典 API，但不覆盖 cpSync（打包后从 app.asar 拷出时会抛 ENOENT——实测踩中）。
 */
function copyDirRecursive(sourceDir: string, destDir: string, excludeNames?: Set<string>): void {
  ensureDir(destDir);
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if (excludeNames?.has(entry.name)) continue;
    const src = path.join(sourceDir, entry.name);
    const dst = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(src, dst, excludeNames);
    } else if (entry.isFile()) {
      fs.writeFileSync(dst, fs.readFileSync(src));
    }
  }
}

function samePath(a: string, b: string): boolean {
  const na = path.resolve(a);
  const nb = path.resolve(b);
  return process.platform === 'win32' ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

function isPluginInstalledAt(linkPath: string, targetDir: string): boolean {
  try {
    if (!fs.existsSync(linkPath)) return false;
    // pnpm 本地目录装为 link:（Windows 上是 junction），realpath 可解到真实目标。
    return samePath(fs.realpathSync(linkPath), targetDir);
  } catch {
    return false;
  }
}

function runShell(command: string, timeoutMs = 120_000): Promise<{ ok: true; error?: undefined } | { ok: false; error: string }> {
  return new Promise(resolve => {
    exec(command, { cwd: DATA_ROOT, windowsHide: true, timeout: timeoutMs, env: dshLaunchEnv() }, (error, _stdout, stderr) => {
      if (error) {
        const detail = String(stderr || '').trim();
        resolve({ ok: false, error: `${error.message}${detail ? `\n${detail.slice(0, 2000)}` : ''}` });
      } else {
        resolve({ ok: true });
      }
    });
  });
}

function resolveScript(opts: EnsureSidecarOptions, explicit: string | undefined, relative: string, skillDirs: string[]): string | undefined {
  if (explicit) return explicit;
  for (const dir of skillDirs) {
    const candidate = path.join(dir, ...relative.split('/'));
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

const DEFAULT_DSH_PLUGIN_NAME = 'trace-dsh-plugin';
const LEGACY_DSH_PLUGIN_NAMES = ['hpclaw-dsh-plugin', 'trace_lab-dsh-plugin', 'trace-dsh-plugin'];

function readPluginPackageName(pluginDir: string): string {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(pluginDir, 'package.json'), 'utf8'));
    if (typeof raw?.name === 'string' && raw.name.trim()) return raw.name.trim();
  } catch { /* fall back to canonical package name */ }
  return DEFAULT_DSH_PLUGIN_NAME;
}

function unlinkJunctionOrFile(targetPath: string): void {
  // junction 绝不能用 rmSync(recursive):Windows 下会穿透 junction 删除目标目录
  // 内容（本机实测 vendor/dsh-plugin 被清空过）。junction/符号链接用 unlink 或
  // rmdir 只摘链接本身。
  try {
    const st = fs.lstatSync(targetPath);
    if (st.isSymbolicLink()) fs.unlinkSync(targetPath);
    else if (st.isDirectory()) fs.rmdirSync(targetPath);
    else fs.unlinkSync(targetPath);
  } catch { /* 不存在或非空真实目录则忽略 */ }
}

/**
 * 直接建立 profile 的插件 link（package.json 依赖条目 + node_modules junction），
 * 不经 `dsh plugin add`（其本质转发 pnpm，打包环境下调用不可靠——实测首请求因此
 * plugin_install_failed 回退）。junction 创建失败时调用方才回退到 plugin add。
 */
export function ensurePluginLink(
  profileDir: string,
  targetDir: string,
): { ok: true; pluginName: string; error?: undefined } | { ok: false; pluginName?: undefined; error: string } {
  try {
    const pluginName = readPluginPackageName(targetDir);
    const pkgFile = path.join(profileDir, 'package.json');
    // 最小骨架必须自带 sdk profile 的 bundles 声明——模板物化失败时（断网等）
    // profile 仍能按 dsh-base + dsh-sdk-app 组合启动，而不是空树空转。
    let pkg: Record<string, unknown> = {
      name: 'dsh-profile-sdk',
      private: true,
      dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-sdk-app'] } },
    };
    try {
      const parsed = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) pkg = parsed;
    } catch { /* 文件不存在：用最小骨架（profile 其余文件由 dsh boot 自愈补齐） */ }
    const workspaceFile = path.join(profileDir, 'pnpm-workspace.yaml');
    if (!fs.existsSync(workspaceFile)) {
      writeFileAtomic0600(workspaceFile, "packages:\n  - .\n\nnodeLinker: hoisted\nautoInstallPeers: false\n");
    }
    const deps = ((pkg as { dependencies?: Record<string, string> }).dependencies ||= {});
    const linkSpec = `link:${targetDir}`;
    let pkgChanged = deps[pluginName] !== linkSpec;
    for (const legacyName of LEGACY_DSH_PLUGIN_NAMES) {
      if (legacyName !== pluginName && Object.prototype.hasOwnProperty.call(deps, legacyName)) {
        delete deps[legacyName];
        pkgChanged = true;
      }
    }
    if (pkgChanged) {
      deps[pluginName] = linkSpec;
      writeFileAtomic0600(pkgFile, JSON.stringify(pkg, null, 2));
    }
    // 清理旧名遗留 junction，避免同一插件以不同包名被重复加载或指向旧工作区。
    for (const legacyName of LEGACY_DSH_PLUGIN_NAMES) {
      if (legacyName !== pluginName) {
        unlinkJunctionOrFile(path.join(profileDir, 'node_modules', legacyName));
      }
    }
    const linkPath = path.join(profileDir, 'node_modules', pluginName);
    if (!isPluginInstalledAt(linkPath, targetDir)) {
      ensureDir(path.dirname(linkPath));
      unlinkJunctionOrFile(linkPath);
      fs.symlinkSync(targetDir, linkPath, 'junction');
    }
    return { ok: true, pluginName };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * sdk profile 模板只能由 dsh 自己物化（预先建目录会让模板跳过、profile 空转退出）。
 * 目录缺失时先跑一次 `--profile sdk --help` 触发物化；物化失败不致命——
 * 后续 ensurePluginLink/mergeCordisPatch 会自建最小可用 profile。
 */
async function materializeSdkProfile(profileDir: string): Promise<void> {
  if (fs.existsSync(path.join(profileDir, 'cordis.patch.yml'))) return;
  if (fs.existsSync(profileDir)) return; // 目录已存在时不碰（避免挡住模板物化语义）
  const spec = dshSpawnSpec();
  const command = spec.shell ? `${spec.command} --help` : `${quoteArg(spec.command)} ${spec.args.map(quoteArg).join(' ')} --help`;
  const result = await runShell(command, 90_000);
  if (!result.ok) {
    console.warn('[dsh-sidecar] sdk profile 模板物化命令失败（将按最小 profile 继续）: %s', result.error);
  }
}

async function provision(opts: EnsureSidecarOptions): Promise<{ ok: true; reason?: undefined } | { ok: false; reason: string }> {
  const dshHome = path.join(os.homedir(), '.dsh');
  const profileDir = path.join(dshHome, 'profiles', 'sdk');

  // DSH user settings override launch environment variables. Repair the one
  // known unsafe legacy state (an API key pasted into baseURL) before booting,
  // otherwise every request fails and the secret is copied into DSH history.
  try {
    const settingsPath = path.join(dshHome, 'settings.yaml');
    const repair = repairInvalidDeepSeekBaseUrlSetting(settingsPath);
    if (repair.changed) {
      console.warn('[dsh-sidecar] 已移除无效的 DeepSeek baseURL；将使用 TRACE 中配置的接口地址');
    }
    const thinkingRepair = repairConflictingDeepSeekThinkingSetting(settingsPath, opts.reasoningEffort);
    if (thinkingRepair.changed) {
      console.warn('[dsh-sidecar] 已移除冲突的 llm-deepseek.thinking=disabled 以启用 DSH 深度推理');
    }
  } catch (err) {
    console.warn('[dsh-sidecar] DSH 设置安全检查失败（继续启动）: %s', err instanceof Error ? err.message : String(err));
  }

  await materializeSdkProfile(profileDir);

  // a. 插件目录（.asar → 拷出）
  const unpackedPluginSource = toUnpackedPath(opts.pluginSourceDir);
  if (!fs.existsSync(unpackedPluginSource) && !fs.existsSync(opts.pluginSourceDir)) {
    return { ok: false, reason: `plugin_install_failed: source dir not found: ${opts.pluginSourceDir}` };
  }
  const pluginTarget = materializeAsset(opts.pluginSourceDir, dataPath('dsh-assets', 'dsh-plugin'));
  if (!pluginTarget) {
    return { ok: false, reason: `plugin_install_failed: unable to materialize plugin from ${opts.pluginSourceDir}` };
  }
  let pluginName = readPluginPackageName(pluginTarget);
  {
    const linked = ensurePluginLink(profileDir, pluginTarget);
    if (linked.ok) {
      pluginName = linked.pluginName;
    } else {
      console.warn('[dsh-sidecar] 直接建立插件 link 失败（%s），回退 dsh plugin add', linked.error);
      const spec = dshSpawnSpec();
      const pluginAdd = spec.shell
        ? spec.command.replace(/--profile sdk\s*$/, 'plugin --profile sdk')
        : `${quoteArg(spec.command)} ${quoteArg(spec.args[0])} plugin --profile sdk`;
      const added = await runShell(`${pluginAdd} add ${quoteArg(pluginTarget)}`);
      if (!added.ok) return { ok: false, reason: `plugin_install_failed: ${added.error}` };
    }
  }

  // b. cordis.patch.yml 合并 insert/override 条目
  const materializedSkillDirs: string[] = [];
  const seenSkillDirs = new Set<string>();
  const usedBasenames = new Map<string, number>();
  for (const dir of opts.skillDirs) {
    const base = path.basename(dir) || 'skills';
    const count = usedBasenames.get(base) || 0;
    usedBasenames.set(base, count + 1);
    const destName = count === 0 ? base : `${base}-${count}`;
    const materialized = materializeAsset(dir, dataPath('dsh-assets', 'skills', destName));
    if (!materialized) continue;
    const key = process.platform === 'win32' ? path.resolve(materialized).toLowerCase() : path.resolve(materialized);
    if (seenSkillDirs.has(key)) continue;
    seenSkillDirs.add(key);
    materializedSkillDirs.push(materialized);
  }
  const dshBin = resolveBundledDshBinForRoot(APP_ROOT);
  const dshPresetSkills = dshBin
    ? path.resolve(path.dirname(dshBin), '..', 'node_modules', '@deepseek-ai', 'dsh-agent-preset', 'skills')
    : '';
  if (dshPresetSkills && fs.existsSync(dshPresetSkills)) {
    const presetKey = process.platform === 'win32' ? dshPresetSkills.toLowerCase() : dshPresetSkills;
    if (!seenSkillDirs.has(presetKey)) {
      seenSkillDirs.add(presetKey);
      materializedSkillDirs.push(dshPresetSkills);
    }
  }
  const resolvedBaseUrl = opts.traceBaseUrl || defaultTraceBaseUrl();
  const pluginConfig: Record<string, unknown> = {
    pythonBin: 'python',
    traceBaseUrl: resolvedBaseUrl,
    hpclawBaseUrl: resolvedBaseUrl,
    bridgeStateFile: dataPath('dsh-bridge.json'),
    commandPolicy: 'deny',
    guardedTools: ['bash', 'pwsh'],
  };
  const wheatomicsScript = resolveScript(opts, opts.wheatomicsScript, 'wheatomics-query/scripts/wheatomics.py', materializedSkillDirs);
  const githubMirrorScript = resolveScript(opts, opts.githubMirrorScript, 'github-mirror/scripts/mirror-scout.py', materializedSkillDirs);
  if (wheatomicsScript) pluginConfig.wheatomicsScript = wheatomicsScript;
  if (githubMirrorScript) pluginConfig.githubMirrorScript = githubMirrorScript;

  // DSH 0.3.0-rc.1 的 dsh-sdk-app 已内置 tool-ask-user；升级老用户时主动移除旧补丁里的重复行，
  // 否则 Cordis loader 会报 duplicate loader entry id。
  // 禁用 skill-filesystem 的 watch（默认 chokidar + 100ms fs.watchFile 轮询 2000+ 只读内置技能文件），
  // 避免后台持续占用磁盘与 CPU。
  const patchOverrides: PatchInsertEntry[] = [
    { id: 'skill-filesystem', config: { customSkillDirs: materializedSkillDirs, watch: false } },
    {
      id: 'tool-todo',
      config: {
        allowParallelInProgress: true,
        reminder: {
          enabled: opts.todoReminder === true,
          intervalSteps: 12,
        },
      },
    },
  ];
  mergeCordisPatch(path.join(profileDir, 'cordis.patch.yml'), {
    insert: [
      { id: 'trace-tools', name: pluginName, config: pluginConfig },
    ],
    override: patchOverrides,
    removeInsertIds: ['tool-ask-user'],
  });
  return { ok: true };
}

/* ---------------- cordis.patch.yml 合并 ---------------- */

type PatchInsertEntry = Record<string, unknown> & { id?: string };
/**
 * insert：新插件条目，进 `- insert:` 列表（如 trace-tools）。
 * override：对 bundle 既有行整体替换 config 的顶层 patch op（如 skill-filesystem）——
 * dsh-base/cordis.patch.yml 注释明确 "A patch replaces the targeted row's whole config"；
 * 把 override 放进 insert 会因 id 已存在于 bundle 树而报 duplicate loader entry id（本机实测踩中）。
 */
type PatchOps = { insert: PatchInsertEntry[]; override: PatchInsertEntry[]; removeInsertIds?: string[] };

function backupPatchFile(patchFile: string): void {
  if (!fs.existsSync(patchFile)) return;
  try {
    fs.copyFileSync(patchFile, `${patchFile}.bak-${Date.now()}`);
    // 仅保留最近 3 份备份，避免长期运行堆积大量 .bak-* 文件
    const dir = path.dirname(patchFile);
    const prefix = `${path.basename(patchFile)}.bak-`;
    const backups = fs.readdirSync(dir)
      .filter(name => name.startsWith(prefix))
      .sort();
    for (const stale of backups.slice(0, Math.max(0, backups.length - 3))) {
      try { fs.unlinkSync(path.join(dir, stale)); } catch { /* ignore */ }
    }
  } catch (err) {
    console.warn('[dsh-sidecar] cordis.patch.yml 备份失败: %s', err instanceof Error ? err.message : String(err));
  }
}

function upsertInsertEntry(insert: PatchInsertEntry[], entry: PatchInsertEntry): void {
  const index = insert.findIndex(item => item && typeof item === 'object' && item.id === entry.id);
  if (index >= 0) {
    // 已有同 id 条目：同步最新的 name 与 config，其余字段（group/disabled/inject 等）原样保留。
    const next: PatchInsertEntry = {
      ...insert[index],
      ...(entry.name ? { name: entry.name } : {}),
    };
    if (entry.config !== undefined) next.config = entry.config;
    insert[index] = next;
  } else {
    insert.push(entry);
  }
}

/**
 * 提取原文件的头部注释块（首个非注释/非空行之前的所有行，外加一个孤立的 `[]` 行）。
 * sdk profile 模板是注释头 + `[]`，js-yaml 往返会丢注释，重写时把头部原样保留。
 */
function extractHeaderComments(original: string): string {
  const lines = original.split('\n');
  const header: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('#') || trimmed === '') {
      header.push(line);
      continue;
    }
    if (trimmed === '[]') continue; // 空数组占位：由重写后的数组内容取代
    break;
  }
  while (header.length > 0 && header[header.length - 1].trim() === '') header.pop();
  return header.length > 0 ? header.join('\n') + '\n' : '';
}

/**
 * 解析失败（典型：含 !!js 自定义标签）时不覆盖用户文件，降级为文本追加。
 * patch 文件顶层是 YAML 数组，追加 `- insert:` / `- id:` 顶层元素即可延续该数组；
 * 已有同 id 条目（文本可检出）则跳过，避免重复。
 */
function appendEntriesAsText(patchFile: string, original: string, ops: PatchOps): void {
  const missingInsert = ops.insert.filter(entry => !entry.id || !original.includes(`id: ${entry.id}`));
  const missingOverride = ops.override.filter(entry => !entry.id || !original.includes(`id: ${entry.id}`));
  if (missingInsert.length === 0 && missingOverride.length === 0) return;
  backupPatchFile(patchFile);
  const opsDoc: Array<Record<string, unknown>> = [];
  if (missingInsert.length > 0) opsDoc.push({ insert: missingInsert });
  for (const entry of missingOverride) opsDoc.push({ id: entry.id, config: entry.config });
  const snippet = yamlDump(opsDoc, { lineWidth: -1, noRefs: true });
  const separator = original.length === 0 || original.endsWith('\n') ? '' : '\n';
  fs.writeFileSync(patchFile, original + separator + snippet, 'utf8');
}

export function mergeCordisPatch(patchFile: string, ops: PatchOps): void {
  ensureDir(path.dirname(patchFile));
  const original = fs.existsSync(patchFile) ? fs.readFileSync(patchFile, 'utf8') : '';
  const header = extractHeaderComments(original);

  const buildMinimal = (): string => {
    const minimalDoc: Array<Record<string, unknown>> = [{ insert: ops.insert }];
    for (const entry of ops.override) minimalDoc.push({ id: entry.id, config: entry.config });
    return header + yamlDump(minimalDoc, { lineWidth: -1, noRefs: true });
  };

  if (!original.trim()) {
    // 文件不存在（或空）：直接创建最小文件（等价于先 `--dump-config` 引导再写，但更确定）。
    writeFileAtomic0600(patchFile, buildMinimal());
    return;
  }

  let doc: unknown;
  try {
    doc = yamlLoad(original);
  } catch (err) {
    console.warn(
      '[dsh-sidecar] cordis.patch.yml 解析失败（可能含 !!js 自定义标签），降级为文本追加、不覆盖用户文件: %s',
      err instanceof Error ? err.message : String(err),
    );
    appendEntriesAsText(patchFile, original, ops);
    return;
  }

  // 注释头-only（doc 为 null/undefined）按空数组处理，等价于模板的 `[]` 语义。
  if (doc === null || doc === undefined) doc = [];

  if (!Array.isArray(doc)) {
    console.warn('[dsh-sidecar] cordis.patch.yml 顶层不是数组（%s），备份后重建为最小文件', typeof doc);
    backupPatchFile(patchFile);
    writeFileAtomic0600(patchFile, buildMinimal());
    return;
  }

  const root = doc as Array<Record<string, unknown>>;
  // Replace our one legacy plugin row in place; do not load two copies of tools.
  const currentPluginEntry = ops.insert.find(entry => entry.id === 'trace-tools');
  const targetPluginId = currentPluginEntry?.id || 'trace-tools';
  const targetPluginName = typeof currentPluginEntry?.name === 'string' ? currentPluginEntry.name : DEFAULT_DSH_PLUGIN_NAME;
  const hasCurrentPlugin = root.some(item => Array.isArray(item?.insert)
    && (item.insert as PatchInsertEntry[]).some(entry => entry?.id === targetPluginId));
  for (const item of root) {
    if (!item || !Array.isArray(item.insert)) continue;
    const entries = item.insert as PatchInsertEntry[];
    for (let index = entries.length - 1; index >= 0; index--) {
      const entry = entries[index];
      const isLegacyPlugin = (entry?.id === 'hpclaw-tools' && entry.name === 'hpclaw-dsh-plugin')
        || (entry?.id === 'trace_lab-tools' && (entry.name === 'trace_lab-dsh-plugin' || entry.name === 'trace-dsh-plugin'))
        || (entry?.id === 'trace-tools' && entry.name === 'trace_lab-dsh-plugin');
      if (isLegacyPlugin) {
        if (hasCurrentPlugin) entries.splice(index, 1);
        else { entry.id = targetPluginId; entry.name = targetPluginName; }
      }
    }
  }
  const overrideIds = new Set(ops.override.map(entry => entry.id).filter(Boolean));
  const removeInsertIds = new Set((ops.removeInsertIds || []).filter(Boolean));
  const managedIds = new Set([...ops.insert, ...ops.override].map(entry => entry.id).filter(Boolean));

  // 1) 从所有 insert 桶中剔除 override 条目及已内置于新版 bundle 的历史重复条目（如 0.3.0 内置的 tool-ask-user）。
  for (const item of root) {
    if (item && typeof item === 'object' && Array.isArray((item as { insert?: unknown }).insert)) {
      const arr = (item as { insert: PatchInsertEntry[] }).insert;
      for (let i = arr.length - 1; i >= 0; i -= 1) {
        if (arr[i] && typeof arr[i] === 'object' && arr[i].id && (overrideIds.has(arr[i].id) || removeInsertIds.has(arr[i].id))) {
          arr.splice(i, 1);
        }
      }
    }
  }

  // 2) 顶层非 insert 的同 id op 全部移除（去重；override 稍后以新 config 重写，
  //    insert 条目若曾以顶层 op 形式存在也一并清掉，避免与 insert 桶里的重复）。
  for (let i = root.length - 1; i >= 0; i -= 1) {
    const item = root[i];
    if (item && typeof item === 'object' && !Array.isArray((item as { insert?: unknown }).insert)) {
      const id = (item as { id?: string }).id;
      if (id && managedIds.has(id)) root.splice(i, 1);
    }
  }

  // 3) insert 条目 upsert 进第一个 insert 桶。
  let bucket = root.find(item => item && typeof item === 'object' && Array.isArray((item as { insert?: unknown }).insert)) as
    { insert: PatchInsertEntry[] } | undefined;
  if (!bucket) {
    bucket = { insert: [] };
    root.push(bucket as unknown as Record<string, unknown>);
  }
  for (const entry of ops.insert) upsertInsertEntry(bucket.insert, entry);

  // 4) override 条目以顶层 op 形式重写（整体替换 config）。
  for (const entry of ops.override) root.push({ id: entry.id, config: entry.config });

  const nextContent = header + yamlDump(root, { lineWidth: -1, noRefs: true });
  if (nextContent === original) return;

  backupPatchFile(patchFile);
  writeFileAtomic0600(patchFile, nextContent);
}

/* ---------------- spawn / initialize 握手 / 崩溃重启 ---------------- */

function spawnAndHandshake(opts: EnsureSidecarOptions): Promise<{ ok: true; client: DshSdkClient; reason?: undefined } | { ok: false; client?: undefined; reason: string }> {
  return new Promise(resolve => {
    const env = dshLaunchEnv(opts.extraEnv);
    const spec = dshSpawnSpec();
    console.log('[dsh] spawning sidecar: %s', spec.shell ? spec.command : `${spec.command} ${spec.args.join(' ')}`);
    const client = DshSdkClient.spawn(
      { command: spec.command, args: spec.args, shell: spec.shell, env, cwd: DATA_ROOT },
      { onLog: line => console.log('[dsh] %s', line) },
    );

    let settled = false;
    const done = (result: { ok: true; client: DshSdkClient } | { ok: false; reason: string }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try { client.process.kill('SIGTERM'); } catch { /* ignore */ }
      const killer = setTimeout(() => {
        try { client.process.kill('SIGKILL'); } catch { /* ignore */ }
      }, 3_000);
      killer.unref?.();
      done({ ok: false, reason: `startup_timeout: dsh sdk 未在 ${STARTUP_TIMEOUT_MS / 1000}s 内完成 initialize 握手` });
    }, STARTUP_TIMEOUT_MS);
    timer.unref?.();

    client.onExit((code, signal) => {
      done({ ok: false, reason: `dsh sdk 启动阶段提前退出 code=${code ?? 'null'} signal=${signal ?? 'none'}` });
      onProcessExit(code, signal, client);
    });

    // 就绪 = initialize 握手成功（sdk-jsonrpc-server 在 loader 全部就绪后才应答）。
    client.initialize({
      cwd: DATA_ROOT,
      provider: opts.provider || 'deepseek-official',
      model: opts.model || 'deepseek-flash',
      ...(opts.reasoningEffort ? { reasoningEffort: opts.reasoningEffort } : {}),
    }, STARTUP_TIMEOUT_MS).then(
      info => {
        console.log('[dsh] sdk runtime ready: %s@%s', info.serverInfo.name, info.serverInfo.version);
        done({ ok: true, client });
      },
      err => {
        try { client.process.kill('SIGKILL'); } catch { /* ignore */ }
        done({ ok: false, reason: `initialize_failed: ${err instanceof Error ? err.message : String(err)}` });
      },
    );
  });
}

function onProcessExit(code: number | null, signal: NodeJS.Signals | null, exited?: DshSdkClient): void {
  // 迟到的旧进程退出事件不能清掉重启后已就位的客户端。
  if (exited && sdkClient && sdkClient !== exited) return;
  sdkClient = undefined;
  if (intentionalStop) return;
  if (status !== 'ready' && status !== 'restarting') return; // 启动阶段的退出由 spawnAndHandshake 自己收尾
  if (restarts >= MAX_RESTARTS) {
    status = 'failed';
    failReason = `dsh sidecar 反复退出（已达 ${MAX_RESTARTS} 次重启上限，最后 code=${code ?? 'null'} signal=${signal ?? 'none'}）`;
    console.error('[dsh-sidecar] %s', failReason);
    return;
  }
  restarts += 1;
  status = 'restarting';
  const delayMs = 1_000 * 2 ** (restarts - 1); // 1s / 2s / 4s
  console.warn('[dsh-sidecar] 进程退出 code=%s，%dms 后进行第 %d/%d 次重启', code ?? 'null', delayMs, restarts, MAX_RESTARTS);
  const opts = lastOptions;
  const timer = setTimeout(() => {
    if (intentionalStop || status !== 'restarting' || !opts || inFlight) return;
    inFlight = boot(opts).finally(() => { inFlight = undefined; });
  }, delayMs);
  timer.unref?.();
}
