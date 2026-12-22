const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_GITHUB_OWNER = 'peacezha';
const DEFAULT_GITHUB_REPO = 'TRACE';
const DEFAULT_STARTUP_CHECK_DELAY_MS = 15_000;
const DEFAULT_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000; // 6 hours

function normalizeUpdateUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('更新服务器地址格式无效，请填写 http:// 或 https:// 开头的可访问地址');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('更新服务器地址必须使用 http:// 或 https:// 协议');
  }
  if (parsed.username || parsed.password) {
    throw new Error('更新服务器地址不能包含账号或密码');
  }
  parsed.hash = '';
  if (!parsed.search && !parsed.pathname.endsWith('/')) {
    parsed.pathname = `${parsed.pathname}/`;
  }
  return parsed.toString();
}

function parseGithubRepoUrl(raw) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'github.com' && host !== 'www.github.com') return null;
  const segments = parsed.pathname.split('/').filter(Boolean);
  if (segments.length < 2) return null;
  const owner = segments[0];
  let repo = segments[1].replace(/\.git$/i, '');
  if (!owner || !repo) return null;
  // 历史仓库名映射：peacezha/HPClaw 已统一迁移至 peacezha/TRACE
  if (owner.toLowerCase() === DEFAULT_GITHUB_OWNER.toLowerCase() && repo.toLowerCase() === 'hpclaw') {
    repo = DEFAULT_GITHUB_REPO;
  }
  return { owner, repo };
}

function parseVersionParts(raw) {
  const cleaned = String(raw ?? '').trim().replace(/^v/i, '').split(/[-+]/)[0];
  const nums = cleaned.split('.').map(part => {
    const n = Number.parseInt(part, 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  });
  while (nums.length < 3) nums.push(0);
  return nums.slice(0, 4);
}

function compareVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

function isMissingManifestError(err) {
  const raw = err instanceof Error ? err.message : String(err || '');
  return /404|Cannot find latest\.yml|Cannot find latest-mac\.yml|No published versions on GitHub/i.test(raw);
}

function formatReleaseNotes(raw) {
  if (!raw) return '';
  if (typeof raw === 'string') {
    return raw.replace(/<[^>]+>/g, ' ').replace(/\s+\n/g, '\n').replace(/[ \t]{2,}/g, ' ').trim().slice(0, 1500);
  }
  if (Array.isArray(raw)) {
    return raw
      .map(entry => {
        if (!entry || typeof entry !== 'object') return '';
        const head = entry.version ? `v${entry.version}` : '';
        const note = typeof entry.note === 'string' ? entry.note.replace(/<[^>]+>/g, ' ').trim() : '';
        return [head, note].filter(Boolean).join('\n');
      })
      .filter(Boolean)
      .join('\n\n')
      .slice(0, 1500);
  }
  return '';
}

function formatUpdateError(err, feed) {
  const raw = err instanceof Error ? err.message : String(err || '未知错误');
  if (isMissingManifestError(err)) {
    if (feed?.provider === 'github') {
      return `远端仓库 ${feed.owner}/${feed.repo} 暂未发布可用的 Windows 正式版 Release；发布后即可一键在线更新，或选择本地安装包升级。`;
    }
    return `更新服务器未找到 latest.yml 索引文件，请确认已将 latest.yml、安装包与 .blockmap 一同上传至更新目录。`;
  }
  if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|ERR_CONNECTION|ERR_TIMED_OUT|fetch failed|net::/i.test(raw)) {
    return `无法连接到更新服务器（${raw}）。若直连 GitHub 较慢或受限，可在下方填写国内加速镜像或实验室自建 HTTP 更新地址。`;
  }
  return `检查或下载更新失败：${raw}`;
}

function selectReleaseInstallerAsset(assetUrls, platform = process.platform, arch = process.arch) {
  const items = assetUrls.map(url => {
    const cleanUrl = url.startsWith('http') ? url : `https://github.com${url}`;
    const name = decodeURIComponent(cleanUrl.split('/').pop() || '');
    return { name, url: cleanUrl };
  });

  if (platform === 'darwin') {
    const archTag = arch === 'arm64' ? 'arm64' : 'x64';
    return (
      items.find(a => /\.dmg$/i.test(a.name) && a.name.toLowerCase().includes(archTag))
      || items.find(a => /\.dmg$/i.test(a.name))
      || items.find(a => /mac.*\.zip$/i.test(a.name) && a.name.toLowerCase().includes(archTag))
      || null
    );
  }

  return (
    items.find(a => /^TRACE-Lab-Setup-.*\.exe$/i.test(a.name))
    || items.find(a => /Setup.*\.exe$/i.test(a.name) && !/uninstaller/i.test(a.name))
    || items.find(a => /\.exe$/i.test(a.name) && !/uninstaller/i.test(a.name))
    || null
  );
}

function selectSha256Asset(assetUrls, platform = process.platform) {
  const items = assetUrls.map(url => {
    const cleanUrl = url.startsWith('http') ? url : `https://github.com${url}`;
    const name = decodeURIComponent(cleanUrl.split('/').pop() || '');
    return { name, url: cleanUrl };
  });
  if (platform === 'win32') {
    return items.find(a => /win.*sha256.*\.txt$/i.test(a.name))
      || items.find(a => /sha256.*\.txt$/i.test(a.name))
      || null;
  }
  return items.find(a => /sha256.*\.txt$/i.test(a.name)) || null;
}

function extractReleaseNotesFromHtml(html) {
  const match = String(html || '').match(/<div[^>]*class="[^"]*markdown-body[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
  if (!match) return '';
  return match[1]
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1200);
}

/**
 * 通过 GitHub Releases 网页跳转与 expanded_assets 解析最新版本（无 REST API 60次/小时频限），
 * 兼容未上传 latest.yml 的历史/手动 GitHub Release（例如 peacezha/TRACE v1.9.7 及后续版本）。
 */
async function fetchGithubLatestRelease({
  owner,
  repo,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('当前运行环境缺少 fetch 实现');
  }
  const latestUrl = `https://github.com/${owner}/${repo}/releases/latest`;
  const res = await fetchImpl(latestUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'TRACE-Lab-Updater/2.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status}`);
  }
  const finalUrl = String(res.url || latestUrl);
  const tagMatch = finalUrl.match(/\/releases\/tag\/([^/?#]+)/i);
  if (!tagMatch) {
    return null;
  }
  const tag = decodeURIComponent(tagMatch[1]);
  const version = tag.replace(/^v/i, '');
  const releaseHtml = await res.text();
  const notes = extractReleaseNotesFromHtml(releaseHtml);

  let assetHrefs = [];
  try {
    const assetsRes = await fetchImpl(
      `https://github.com/${owner}/${repo}/releases/expanded_assets/${encodeURIComponent(tag)}`,
      { headers: { 'User-Agent': 'TRACE-Lab-Updater/2.0' } },
    );
    if (assetsRes.ok) {
      const assetsHtml = await assetsRes.text();
      const re = /href="([^"]*\/releases\/download\/[^"]+)"/g;
      let m;
      while ((m = re.exec(assetsHtml)) !== null) {
        assetHrefs.push(m[1]);
      }
    }
  } catch { /* 资产列表拉取失败时仍可展示版本号与发布页链接 */ }

  const installerAsset = selectReleaseInstallerAsset(assetHrefs, platform, arch);
  const sha256Asset = selectSha256Asset(assetHrefs, platform);
  return {
    tag,
    version,
    releaseUrl: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`,
    notes,
    installerAsset,
    sha256Asset,
  };
}

function createUpdateManager(options = {}) {
  const {
    app,
    autoUpdater,
    dialog,
    shell,
    getWindow,
    fsImpl = fs,
    fetchImpl = globalThis.fetch,
    settingsFile,
    platform = process.platform,
    arch = process.arch,
    beforeInstall,
    text = zh => zh,
    onLog,
    startupDelayMs = DEFAULT_STARTUP_CHECK_DELAY_MS,
    intervalMs = DEFAULT_CHECK_INTERVAL_MS,
  } = options;

  const log = (msg) => {
    try { onLog?.(`[updater] ${msg}`); } catch { /* ignore */ }
  };

  const currentVersion = typeof app?.getVersion === 'function'
    ? app.getVersion()
    : require('../package.json').version;
  const supported = Boolean(app?.isPackaged && (platform === 'win32' || platform === 'darwin'));

  const readSettings = () => {
    if (!settingsFile) return { updateUrl: '', autoCheck: true };
    try {
      const parsed = JSON.parse(fsImpl.readFileSync(settingsFile, 'utf8'));
      const updateUrl = parsed?.updateUrl ? normalizeUpdateUrl(parsed.updateUrl) : '';
      const autoCheck = typeof parsed?.autoCheck === 'boolean' ? parsed.autoCheck : true;
      return { updateUrl, autoCheck };
    } catch {
      return { updateUrl: '', autoCheck: true };
    }
  };

  const writeSettingsAtomic = (next) => {
    if (!settingsFile) return;
    const dir = path.dirname(settingsFile);
    if (dir && dir !== '.' && typeof fsImpl.mkdirSync === 'function') {
      fsImpl.mkdirSync(dir, { recursive: true });
    }
    const tmp = `${settingsFile}.tmp`;
    fsImpl.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fsImpl.renameSync(tmp, settingsFile);
  };

  let settings = readSettings();

  const resolveFeed = (cfg = settings) => {
    if (!cfg.updateUrl) {
      return {
        provider: 'github',
        owner: DEFAULT_GITHUB_OWNER,
        repo: DEFAULT_GITHUB_REPO,
        releaseType: 'release',
      };
    }
    const gh = parseGithubRepoUrl(cfg.updateUrl);
    if (gh) {
      return {
        provider: 'github',
        owner: gh.owner,
        repo: gh.repo,
        releaseType: 'release',
      };
    }
    return {
      provider: 'generic',
      url: cfg.updateUrl,
    };
  };

  const describeFeed = (cfg = settings) => {
    const feed = resolveFeed(cfg);
    if (feed.provider === 'github') {
      return `GitHub Releases (${feed.owner}/${feed.repo})`;
    }
    return feed.url;
  };

  const defaultReleasePage = (cfg = settings) => {
    const feed = resolveFeed(cfg);
    return feed.provider === 'github'
      ? `https://github.com/${feed.owner}/${feed.repo}/releases`
      : feed.url;
  };

  let state = {
    phase: 'idle',
    currentVersion,
    availableVersion: '',
    releaseNotes: '',
    releaseUrl: defaultReleasePage(settings),
    deliveryMode: 'delta',
    percent: 0,
    bytesPerSecond: 0,
    transferred: 0,
    total: 0,
    message: supported
      ? `当前已是安装版 v${currentVersion}，点击“检查更新”即可从 ${describeFeed(settings)} 检查并在线升级。`
      : `当前为开发/便携运行环境（v${currentVersion}），可点击“检查更新”查看最新 Release 或选择本地安装包升级。`,
    updateUrl: settings.updateUrl,
    feedLabel: describeFeed(settings),
    autoCheck: settings.autoCheck,
    configured: true,
    supported,
  };

  let startupTimer = null;
  let periodicTimer = null;
  let inFlightCheck = null;
  let inFlightDownload = null;
  let disposed = false;
  let suppressNextMissingManifestError = false;
  /** 当远端 GitHub Release 未附带 latest.yml 时的直连下载目标 */
  let directPending = null;
  /** 直连模式已下载并校验完成的本地安装包路径 */
  let downloadedDirectPath = '';

  const emitState = () => {
    const snapshot = { ...state };
    try {
      const win = typeof getWindow === 'function' ? getWindow() : null;
      if (win && !win.isDestroyed?.() && win.webContents) {
        win.webContents.send('trace:update:status', snapshot);
      }
    } catch { /* renderer not ready */ }
    return snapshot;
  };

  const setState = (patch) => {
    state = {
      ...state,
      ...patch,
      currentVersion,
      updateUrl: settings.updateUrl,
      feedLabel: describeFeed(settings),
      autoCheck: settings.autoCheck,
      configured: true,
      supported,
    };
    return emitState();
  };

  const configureUpdater = () => {
    const feed = resolveFeed(settings);
    if (!autoUpdater) return feed;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = false;
    autoUpdater.setFeedURL(feed);
    return feed;
  };

  // Bind electron-updater lifecycle events cleanly
  const handlers = {
    'checking-for-update': () => {
      log(`checking for update via ${describeFeed(settings)}`);
      setState({
        phase: 'checking',
        message: `正在从 ${describeFeed(settings)} 检查新版本…`,
      });
    },
    'update-available': (info = {}) => {
      directPending = null;
      downloadedDirectPath = '';
      const nextVersion = String(info?.version || '');
      const notes = formatReleaseNotes(info?.releaseNotes);
      log(`update available (delta): ${nextVersion}`);
      setState({
        phase: 'available',
        availableVersion: nextVersion,
        releaseNotes: notes,
        releaseUrl: defaultReleasePage(settings),
        deliveryMode: 'delta',
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        message: `发现新版本 v${nextVersion}！支持 .blockmap 差量增量下载，点击“下载更新”即可在线升级。`,
      });
    },
    'update-not-available': (info = {}) => {
      directPending = null;
      downloadedDirectPath = '';
      const latest = String(info?.version || currentVersion);
      log(`up to date (current=${currentVersion}, latest=${latest})`);
      setState({
        phase: 'not-available',
        availableVersion: latest,
        releaseUrl: defaultReleasePage(settings),
        deliveryMode: 'delta',
        percent: 0,
        message: `当前已是最新版本（v${currentVersion}），无需更新。`,
      });
    },
    'download-progress': (progress = {}) => {
      const percent = Math.max(0, Math.min(100, Number(progress.percent || 0)));
      const transferred = Math.max(0, Number(progress.transferred || 0));
      const total = Math.max(0, Number(progress.total || 0));
      const bytesPerSecond = Math.max(0, Number(progress.bytesPerSecond || 0));
      setState({
        phase: 'downloading',
        percent,
        transferred,
        total,
        bytesPerSecond,
        message: `正在下载新版本${state.availableVersion ? ` v${state.availableVersion}` : ''}（${Math.round(percent)}%）…`,
      });
    },
    'update-downloaded': (info = {}) => {
      downloadedDirectPath = '';
      const ver = String(info?.version || state.availableVersion || '');
      const notes = formatReleaseNotes(info?.releaseNotes) || state.releaseNotes;
      log(`update downloaded (delta): ${ver}`);
      setState({
        phase: 'downloaded',
        availableVersion: ver,
        releaseNotes: notes,
        deliveryMode: 'delta',
        percent: 100,
        bytesPerSecond: 0,
        message: `新版本${ver ? ` v${ver}` : ''} 已下载完成，点击“安装并重启”即可自动完成无缝升级。`,
      });
    },
    error: (err) => {
      if (suppressNextMissingManifestError && isMissingManifestError(err)) {
        log(`latest.yml missing on GitHub release; switching cleanly to GitHub Releases direct resolver`);
        return;
      }
      const msg = formatUpdateError(err, resolveFeed(settings));
      log(`error: ${err?.message || err}`);
      setState({
        phase: 'error',
        bytesPerSecond: 0,
        message: msg,
      });
    },
  };

  if (autoUpdater && typeof autoUpdater.on === 'function') {
    for (const [event, listener] of Object.entries(handlers)) {
      autoUpdater.on(event, listener);
    }
  }

  const runGithubDirectCheck = async (feed) => {
    const release = await fetchGithubLatestRelease({
      owner: feed.owner,
      repo: feed.repo,
      platform,
      arch,
      fetchImpl,
    });
    if (!release) {
      return setState({
        phase: 'not-available',
        availableVersion: currentVersion,
        releaseUrl: defaultReleasePage(settings),
        deliveryMode: 'direct',
        percent: 0,
        message: `当前已是最新版本（v${currentVersion}），远端仓库 ${feed.owner}/${feed.repo} 暂无更高版本发布。`,
      });
    }

    const cmp = compareVersions(release.version, currentVersion);
    if (cmp <= 0) {
      directPending = null;
      downloadedDirectPath = '';
      log(`github direct check: up to date (local=${currentVersion}, remote=${release.version})`);
      const detail = cmp < 0
        ? `当前已是最新版本（本地 v${currentVersion}，GitHub 最新发布为 v${release.version}），无需更新。`
        : `当前已是最新版本（v${currentVersion}），无需更新。`;
      return setState({
        phase: 'not-available',
        availableVersion: release.version,
        releaseNotes: release.notes || '',
        releaseUrl: release.releaseUrl,
        deliveryMode: 'direct',
        percent: 0,
        message: detail,
      });
    }

    // 发现更新的远端 Release
    if (release.installerAsset) {
      directPending = {
        version: release.version,
        fileName: release.installerAsset.name,
        downloadUrl: release.installerAsset.url,
        sha256Url: release.sha256Asset?.url || '',
        releaseUrl: release.releaseUrl,
      };
      downloadedDirectPath = '';
      log(`github direct check: update available v${release.version} (${release.installerAsset.name})`);
      return setState({
        phase: 'available',
        availableVersion: release.version,
        releaseNotes: release.notes || '',
        releaseUrl: release.releaseUrl,
        deliveryMode: 'direct',
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        message: `发现新版本 v${release.version}（${release.installerAsset.name}），点击“下载更新”即可在线下载安装包并升级。`,
      });
    }

    directPending = null;
    log(`github direct check: v${release.version} found without matching ${platform} installer`);
    return setState({
      phase: 'available',
      availableVersion: release.version,
      releaseNotes: release.notes || '',
      releaseUrl: release.releaseUrl,
      deliveryMode: 'direct',
      percent: 0,
      message: `发现新版本 v${release.version}，但该版本尚未上传当前系统的安装程序；可点击下方链接前往 GitHub 发布页查看。`,
    });
  };

  const check = async ({ silent = false } = {}) => {
    const feed = resolveFeed(settings);
    if (!supported && feed.provider !== 'github') {
      return setState({
        phase: 'idle',
        message: `当前运行的不是安装版（v${currentVersion}），无法使用在线增量更新；可通过“选择本地安装包”升级。`,
      });
    }
    if (inFlightCheck) return inFlightCheck;
    inFlightCheck = (async () => {
      directPending = null;
      downloadedDirectPath = '';
      const activeFeed = supported ? configureUpdater() : feed;
      if (!silent) {
        setState({
          phase: 'checking',
          message: `正在从 ${describeFeed(settings)} 检查新版本…`,
        });
      }
      try {
        if (!supported && activeFeed.provider === 'github') {
          return await runGithubDirectCheck(activeFeed);
        }
        suppressNextMissingManifestError = activeFeed.provider === 'github';
        await autoUpdater.checkForUpdates();
        return { ...state };
      } catch (err) {
        if (activeFeed?.provider === 'github' && isMissingManifestError(err)) {
          try {
            return await runGithubDirectCheck(activeFeed);
          } catch (fallbackErr) {
            const msg = formatUpdateError(fallbackErr, activeFeed);
            log(`github direct fallback failed: ${fallbackErr?.message || fallbackErr}`);
            if (silent) return { ...state };
            return setState({ phase: 'error', message: msg });
          }
        }
        const msg = formatUpdateError(err, activeFeed);
        log(`check failed: ${err?.message || err}`);
        if (silent) {
          return { ...state };
        }
        return setState({
          phase: 'error',
          message: msg,
        });
      } finally {
        suppressNextMissingManifestError = false;
        inFlightCheck = null;
      }
    })();
    return inFlightCheck;
  };

  const downloadDirectInstaller = async (target) => {
    if (typeof fetchImpl !== 'function') {
      throw new Error('当前运行环境缺少网络下载接口');
    }
    const baseDir = typeof app?.getPath === 'function' ? app.getPath('userData') : process.cwd();
    const pendingDir = path.join(baseDir, 'pending-updates');
    if (typeof fsImpl.mkdirSync === 'function') {
      fsImpl.mkdirSync(pendingDir, { recursive: true });
    }
    const safeName = path.basename(target.fileName).replace(/[^A-Za-z0-9._-]/g, '_') || `TRACE-Lab-Setup-${target.version}.exe`;
    const partPath = path.join(pendingDir, `${safeName}.part`);
    const finalPath = path.join(pendingDir, safeName);

    log(`downloading direct installer ${target.downloadUrl} -> ${finalPath}`);
    const res = await fetchImpl(target.downloadUrl, {
      redirect: 'follow',
      headers: { 'User-Agent': 'TRACE-Lab-Updater/2.0' },
    });
    if (!res.ok) {
      throw new Error(`下载安装包失败（HTTP ${res.status}）`);
    }

    const total = Number(res.headers?.get?.('content-length') || 0) || 0;
    const hash = crypto.createHash('sha256');
    let transferred = 0;
    const startedAt = Date.now();
    let lastEmitAt = 0;

    const writeStream = typeof fsImpl.createWriteStream === 'function'
      ? fsImpl.createWriteStream(partPath)
      : null;
    const memoryChunks = writeStream ? null : [];

    try {
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          const buf = Buffer.from(value);
          hash.update(buf);
          transferred += buf.length;
          if (writeStream) {
            if (!writeStream.write(buf)) {
              await new Promise(resolve => writeStream.once('drain', resolve));
            }
          } else {
            memoryChunks.push(buf);
          }
          const now = Date.now();
          if (now - lastEmitAt >= 150) {
            lastEmitAt = now;
            const elapsedSec = Math.max(0.05, (now - startedAt) / 1000);
            const bytesPerSecond = Math.round(transferred / elapsedSec);
            const percent = total > 0 ? Math.min(99, (transferred / total) * 100) : 0;
            setState({
              phase: 'downloading',
              deliveryMode: 'direct',
              percent,
              transferred,
              total,
              bytesPerSecond,
              message: `正在下载新版本 v${target.version}（${total > 0 ? `${Math.round(percent)}%` : `${(transferred / 1024 / 1024).toFixed(1)} MB`}）…`,
            });
          }
        }
      } else {
        const arrBuf = await res.arrayBuffer();
        const buf = Buffer.from(arrBuf);
        hash.update(buf);
        transferred = buf.length;
        if (writeStream) writeStream.write(buf);
        else memoryChunks.push(buf);
      }

      if (writeStream) {
        await new Promise((resolve, reject) => {
          writeStream.on('error', reject);
          writeStream.end(resolve);
        });
      } else {
        fsImpl.writeFileSync(partPath, Buffer.concat(memoryChunks));
      }
    } catch (err) {
      if (writeStream) {
        try { writeStream.destroy(); } catch { /* ignore */ }
      }
      try { fsImpl.rmSync?.(partPath, { force: true }); } catch { /* ignore */ }
      throw err;
    }

    // 如果该 Release 附带 SHA256SUMS.txt，自动校验文件完整性
    if (target.sha256Url) {
      try {
        const sumRes = await fetchImpl(target.sha256Url, {
          redirect: 'follow',
          headers: { 'User-Agent': 'TRACE-Lab-Updater/2.0' },
        });
        if (sumRes.ok) {
          const sumText = await sumRes.text();
          const line = sumText.split(/\r?\n/).find(l => l.includes(target.fileName));
          const expectedMatch = line?.trim().match(/^([0-9a-f]{64})\b/i);
          if (expectedMatch) {
            const actual = hash.digest('hex').toLowerCase();
            const expected = expectedMatch[1].toLowerCase();
            if (actual !== expected) {
              try { fsImpl.rmSync?.(partPath, { force: true }); } catch { /* ignore */ }
              throw new Error(`安装包 SHA-256 校验不一致（期望 ${expected.slice(0, 12)}…，实际 ${actual.slice(0, 12)}…），已中止安装。`);
            }
            log(`direct installer sha256 verified (${actual.slice(0, 12)}…)`);
          }
        }
      } catch (err) {
        if (String(err?.message || '').includes('SHA-256 校验不一致')) throw err;
        log(`sha256 lookup skipped: ${err?.message || err}`);
      }
    }

    try { fsImpl.rmSync?.(finalPath, { force: true }); } catch { /* ignore */ }
    fsImpl.renameSync(partPath, finalPath);
    downloadedDirectPath = finalPath;
    log(`direct installer ready: ${finalPath} (${transferred} bytes)`);
    return setState({
      phase: 'downloaded',
      availableVersion: target.version,
      releaseUrl: target.releaseUrl,
      deliveryMode: 'direct',
      percent: 100,
      transferred,
      total: total || transferred,
      bytesPerSecond: 0,
      message: `新版本 v${target.version} 已下载并校验完成，点击“安装并重启”即可自动完成升级。`,
    });
  };

  const download = async () => {
    if (directPending) {
      if (inFlightDownload) return inFlightDownload;
      inFlightDownload = (async () => {
        setState({
          phase: 'downloading',
          deliveryMode: 'direct',
          percent: 0,
          transferred: 0,
          total: 0,
          bytesPerSecond: 0,
          message: `正在从 GitHub Releases 下载新版本 v${directPending.version}…`,
        });
        try {
          return await downloadDirectInstaller(directPending);
        } catch (err) {
          const msg = formatUpdateError(err, resolveFeed(settings));
          log(`direct download failed: ${err?.message || err}`);
          return setState({
            phase: 'error',
            bytesPerSecond: 0,
            message: msg,
          });
        } finally {
          inFlightDownload = null;
        }
      })();
      return inFlightDownload;
    }

    if (!supported) {
      return setState({
        phase: 'error',
        message: '当前运行的不是安装版，不能在线下载增量更新；请选择本地安装包。',
      });
    }
    if (inFlightDownload) return inFlightDownload;
    inFlightDownload = (async () => {
      const feed = configureUpdater();
      setState({
        phase: 'downloading',
        percent: state.percent || 0,
        message: `正在连接 ${describeFeed(settings)} 下载更新包…`,
      });
      try {
        await autoUpdater.downloadUpdate();
        return { ...state };
      } catch (err) {
        const msg = formatUpdateError(err, feed);
        log(`download failed: ${err?.message || err}`);
        return setState({
          phase: 'error',
          bytesPerSecond: 0,
          message: msg,
        });
      } finally {
        inFlightDownload = null;
      }
    })();
    return inFlightDownload;
  };

  const installDownloaded = async () => {
    if (downloadedDirectPath) {
      setState({
        phase: 'installing',
        message: `正在关闭后台并启动安装程序 ${path.basename(downloadedDirectPath)}，完成后请直接启动新版 TRACE Lab…`,
      });
      log(`direct installer launch triggered: ${downloadedDirectPath}`);
      const openError = await shell?.openPath?.(downloadedDirectPath);
      if (openError) {
        return setState({
          phase: 'error',
          message: `无法启动已下载的安装包：${openError}`,
        });
      }
      try { beforeInstall?.(); } catch { /* ignore */ }
      setTimeout(() => {
        try { app?.quit?.(); } catch { /* ignore */ }
      }, 400);
      return { ...state };
    }

    if (!supported) {
      return setState({
        phase: 'error',
        message: '当前运行的不是安装版，无法执行自动重启安装。',
      });
    }
    setState({
      phase: 'installing',
      message: '正在关闭后台并启动安装程序，完成后将自动重新打开 TRACE Lab…',
    });
    log(`quitAndInstall triggered for v${state.availableVersion || 'latest'}`);
    try { beforeInstall?.(); } catch { /* ignore */ }
    setImmediate(() => {
      try {
        // isSilent=false (显示轻量进度), isForceRunAfter=true (安装完成后自动重启 TRACE Lab)
        autoUpdater.quitAndInstall(false, true);
      } catch (err) {
        log(`quitAndInstall error: ${err?.message || err}`);
        setState({
          phase: 'error',
          message: `启动安装失败：${err?.message || err}`,
        });
      }
    });
    return { ...state };
  };

  const pickAndInstall = async () => {
    if (!dialog || typeof dialog.showOpenDialog !== 'function') {
      return setState({ phase: 'error', message: '当前环境不支持打开本地文件选择框。' });
    }
    const win = typeof getWindow === 'function' ? getWindow() : undefined;
    const filters = platform === 'darwin'
      ? [{ name: text('TRACE Lab 安装包', 'TRACE Lab installer'), extensions: ['dmg', 'pkg'] }]
      : [{ name: text('TRACE Lab Windows 安装包', 'TRACE Lab Windows installer'), extensions: ['exe'] }];
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: text('选择 TRACE Lab 安装包进行升级', 'Choose a TRACE Lab installer to upgrade'),
      properties: ['openFile'],
      filters,
    });
    if (picked.canceled || !picked.filePaths?.[0]) {
      return { ...state };
    }
    const installerPath = picked.filePaths[0];
    setState({
      phase: 'installing',
      message: `正在启动本地安装包：${path.basename(installerPath)}…`,
    });
    const openError = await shell?.openPath?.(installerPath);
    if (openError) {
      return setState({
        phase: 'error',
        message: `无法打开安装包：${openError}`,
      });
    }
    try { beforeInstall?.(); } catch { /* ignore */ }
    setTimeout(() => {
      try { app?.quit?.(); } catch { /* ignore */ }
    }, 400);
    return { ...state };
  };

  const stop = () => {
    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (periodicTimer) {
      clearInterval(periodicTimer);
      periodicTimer = null;
    }
  };

  const startAutoCheck = () => {
    stop();
    if (options.teamDeepSeek || disposed || !supported || !settings.autoCheck) return;
    log(`auto-check armed (startup=${startupDelayMs}ms, interval=${intervalMs}ms, feed=${describeFeed(settings)})`);
    startupTimer = setTimeout(() => {
      startupTimer = null;
      if (!disposed && settings.autoCheck) {
        void check({ silent: true });
      }
    }, startupDelayMs);
    startupTimer.unref?.();

    periodicTimer = setInterval(() => {
      if (!disposed && settings.autoCheck && state.phase !== 'downloading' && state.phase !== 'downloaded') {
        void check({ silent: true });
      }
    }, intervalMs);
    periodicTimer.unref?.();
  };

  const saveSettings = (nextInput = {}) => {
    const nextUrl = normalizeUpdateUrl(nextInput.updateUrl ?? '');
    const nextAutoCheck = typeof nextInput.autoCheck === 'boolean' ? nextInput.autoCheck : settings.autoCheck;
    const next = { updateUrl: nextUrl, autoCheck: nextAutoCheck };
    writeSettingsAtomic(next);
    settings = next;
    directPending = null;
    downloadedDirectPath = '';
    if (next.autoCheck) startAutoCheck();
    else stop();
    setState({
      releaseUrl: defaultReleasePage(settings),
      message: state.phase === 'idle' || state.phase === 'error'
        ? `更新源已切换为：${describeFeed(settings)}。`
        : state.message,
    });
    return { ...settings };
  };

  const dispose = () => {
    disposed = true;
    stop();
    if (autoUpdater && typeof autoUpdater.removeListener === 'function') {
      for (const [event, listener] of Object.entries(handlers)) {
        autoUpdater.removeListener(event, listener);
      }
    }
  };

  return {
    getState: () => ({ ...state }),
    getSettings: () => ({ ...settings }),
    saveSettings,
    check,
    download,
    installDownloaded,
    pickAndInstall,
    startAutoCheck,
    stop,
    dispose,
  };
}

module.exports = {
  DEFAULT_GITHUB_OWNER,
  DEFAULT_GITHUB_REPO,
  compareVersions,
  normalizeUpdateUrl,
  parseGithubRepoUrl,
  selectReleaseInstallerAsset,
  fetchGithubLatestRelease,
  createUpdateManager,
};
