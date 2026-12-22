// The desktop updater emits display messages independently of the renderer.
// Match its templates at render time so an open dialog follows locale changes.
const messages = new Map<string, string>([
  ['更新服务器地址格式无效，请填写 http:// 或 https:// 开头的可访问地址', 'Enter a valid update server URL starting with http:// or https://.'],
  ['更新服务器地址必须使用 http:// 或 https:// 协议', 'The update server URL must use http:// or https://.'],
  ['更新服务器地址不能包含账号或密码', 'The update server URL cannot contain a username or password.'],
  ['未知错误', 'Unknown error'],
  ['更新服务器未找到 latest.yml 索引文件，请确认已将 latest.yml、安装包与 .blockmap 一同上传至更新目录。', 'The update server is missing latest.yml. Upload latest.yml, the installer and its .blockmap file to the same update directory.'],
  ['当前运行环境缺少 fetch 实现', 'This environment does not support fetch.'],
  ['当前运行环境缺少网络下载接口', 'Downloads are unavailable in this environment.'],
  ['当前运行的不是安装版，不能在线下载增量更新；请选择本地安装包。', 'Differential downloads require an installed version. Choose a local installer.'],
  ['当前运行的不是安装版，无法执行自动重启安装。', 'Automatic installation and restart require an installed version.'],
  ['正在关闭后台并启动安装程序，完成后将自动重新打开 TRACE Lab…', 'Stopping background services and starting the installer. TRACE Lab will reopen automatically…'],
  ['当前环境不支持打开本地文件选择框。', 'The local file picker is unavailable in this environment.'],
]);

// Keep versions, source URLs, installer names, digests and diagnostic details
// verbatim. The updater can wrap a download error inside another message.
function updateDetail(value: string): string {
  const exact = messages.get(value);
  if (exact) return exact;
  const http = value.match(/^下载安装包失败（HTTP (\d+)）$/);
  if (http) return `Installer download failed (HTTP ${http[1]}).`;
  const checksum = value.match(/^安装包 SHA-256 校验不一致（期望 (.+)，实际 (.+)），已中止安装。$/);
  if (checksum) return `Installer SHA-256 mismatch (expected ${checksum[1]}, received ${checksum[2]}). Installation stopped.`;
  return value;
}

export function translateUpdateMessage(message: string): string {
  const value = message.replace(/^Error invoking remote method ['"]trace:update:[\w-]+['"]:\s*(?:Error:\s*)?/, '');
  let m: RegExpMatchArray | null;
  if ((m = value.match(/^当前已是安装版 v(.+)，点击“检查更新”即可从 (.+) 检查并在线升级。$/))) {
    return `Version ${m[1]} is installed. Select “Check for updates” to look for a newer version on ${m[2]}.`;
  }
  if ((m = value.match(/^当前为开发\/便携运行环境（v(.+)），可点击“检查更新”查看最新 Release 或选择本地安装包升级。$/))) {
    return `You are running a development or portable build (v${m[1]}). Select “Check for updates” to view the latest release or choose a local installer.`;
  }
  if ((m = value.match(/^更新源已切换为：(.+)。$/))) return `Update source changed to ${m[1]}.`;
  if ((m = value.match(/^正在从 (.+) 检查新版本…$/))) return `Checking ${m[1]} for updates…`;
  if ((m = value.match(/^当前已是最新版本（v(.+)），无需更新。$/))) return `You are up to date (v${m[1]}).`;
  if ((m = value.match(/^当前已是最新版本（v(.+)），远端仓库 (.+) 暂无更高版本发布。$/))) {
    return `You are up to date (v${m[1]}). No newer release is available from ${m[2]}.`;
  }
  if ((m = value.match(/^当前已是最新版本（本地 v(.+)，GitHub 最新发布为 v(.+)），无需更新。$/))) {
    return `Your version (v${m[1]}) is newer than the latest GitHub release (v${m[2]}). No update is needed.`;
  }
  if ((m = value.match(/^远端仓库 (.+) 暂未发布可用的 Windows 正式版 Release；发布后即可一键在线更新，或选择本地安装包升级。$/))) {
    return `No stable Windows release is available from ${m[1]} yet. Check again later or choose a local installer.`;
  }
  if ((m = value.match(/^当前运行的不是安装版（v(.+)），无法使用在线增量更新；可通过“选择本地安装包”升级。$/))) {
    return `This build (v${m[1]}) cannot use differential updates. Select “Choose local installer” to upgrade.`;
  }
  if ((m = value.match(/^发现新版本 v(.+)！支持 \.blockmap 差量增量下载，点击“下载更新”即可在线升级。$/))) {
    return `Version ${m[1]} is available. Select “Download update” to download only the changes using .blockmap.`;
  }
  if ((m = value.match(/^发现新版本 v(.+?)（(.+)），点击“下载更新”即可在线下载安装包并升级。$/))) {
    return `Version ${m[1]} is available. Select “Download update” to get ${m[2]}.`;
  }
  if ((m = value.match(/^发现新版本 v(.+)，但该版本尚未上传当前系统的安装程序；可点击下方链接前往 GitHub 发布页查看。$/))) {
    return `Version ${m[1]} is available, but there is no installer for your system yet. See GitHub Releases for details.`;
  }
  if ((m = value.match(/^正在连接 (.+) 下载更新包…$/))) return `Connecting to ${m[1]} to download the update…`;
  if ((m = value.match(/^正在从 GitHub Releases 下载新版本 v(.+)…$/))) return `Downloading v${m[1]} from GitHub Releases…`;
  if ((m = value.match(/^正在下载新版本( v.+)?（(\d+%|[\d.]+ MB)）…$/))) return `Downloading update${m[1] || ''} (${m[2]})…`;
  if ((m = value.match(/^新版本( v.+)? 已下载(并校验)?完成，点击“安装并重启”即可自动完成(?:无缝)?升级。$/))) {
    return `Update${m[1] || ''} downloaded${m[2] ? ' and verified' : ''}. Select “Install and restart” to finish the upgrade.`;
  }
  if ((m = value.match(/^正在关闭后台并启动安装程序 (.+)，完成后请直接启动新版 TRACE Lab…$/))) {
    return `Stopping background services and launching ${m[1]}. Open the new version of TRACE Lab after installation…`;
  }
  if ((m = value.match(/^正在启动本地安装包：(.+)…$/))) return `Starting local installer ${m[1]}…`;
  if ((m = value.match(/^无法连接到更新服务器（([\s\S]+)）。若直连 GitHub 较慢或受限，可在下方填写国内加速镜像或实验室自建 HTTP 更新地址。$/))) {
    return `Could not connect to the update server (${m[1]}). If GitHub is slow or blocked, enter a mirror or your lab’s HTTP update URL below.`;
  }
  if ((m = value.match(/^检查或下载更新失败：([\s\S]+)$/))) return `Could not check for or download updates. ${updateDetail(m[1])}`;
  if ((m = value.match(/^无法启动已下载的安装包：([\s\S]+)$/))) return `Could not launch the downloaded installer. ${updateDetail(m[1])}`;
  if ((m = value.match(/^启动安装失败：([\s\S]+)$/))) return `Could not start installation. ${updateDetail(m[1])}`;
  if ((m = value.match(/^无法打开安装包：([\s\S]+)$/))) return `Could not open the installer. ${updateDetail(m[1])}`;
  return updateDetail(value);
}
