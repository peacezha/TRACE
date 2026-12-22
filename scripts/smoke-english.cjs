// Run with Electron after npm run build, or use --packaged to check the
// Windows archive. The hidden page uses only synthetic HTTP and desktop data.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const os = require('node:os');
const { setTimeout: pause } = require('node:timers/promises');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-english-ui-'));
app.setPath('userData', scratch);
app.setPath('sessionData', scratch);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-background-networking');
app.disableHardwareAcceleration();

async function smoke() {
  await app.whenReady();
  const root = path.resolve(__dirname, '..');
  const team = process.argv.includes('--team');
  const dir = process.argv.includes('--packaged')
    ? path.join(root, (team ? 'release-team-' : 'release-lab-') + require('../package.json').version, 'win-unpacked', 'resources', 'app.asar', 'dist')
    : path.join(root, 'dist');
  assert(fs.existsSync(path.join(dir, 'index.html')), 'Build the requested renderer first');
  const isolated = session.fromPartition('offline-english-ui');
  const mock = `<script>
    localStorage.setItem('trace_lab_language','en-US'); window.traceDesktop = {
      teamDeepSeek: ${team},
      profiles: {list:async()=>[]}, secrets:{get:async()=>'',set:async()=>{}},
      localModels:{status:async()=>({online:false,installed:false,autoInstall:true,managed:true,
        canChooseFolder:true,runtimeBytes:1770695005,
        models:[],freeBytes:220000000000,memoryBytes:34359738368,modelsDir:'D:/Models'}),
        install:async model=>{window.installed=model;return {tools:true}}}
    };
  </script>`;
  isolated.protocol.handle('https', request => {
    const url = new URL(request.url);
    if (url.origin !== 'https://trace.invalid') return new Response(null, {status: 403});
    if (url.pathname === '/') {
      const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<head>', '<head>' + mock);
      return new Response(html, {headers:{'Content-Type':'text/html'}});
    }
    if (/^\/assets\/[\w.-]+\.(?:js|css)$/.test(url.pathname)) {
      return new Response(fs.readFileSync(path.join(dir, url.pathname)), {
        headers: {'Content-Type': url.pathname.endsWith('css') ? 'text/css' : 'text/javascript'},
      });
    }
    if (url.pathname === '/api/desktop/step-plan') return Response.json({configured:false});
    if (url.pathname === '/api/webapis') return Response.json({total:0, services:[], categories:{}, probeCache:null});
    return Response.json({success:true,projects:[],servers:[],skills:[],conversations:[],profiles:[],runs:[],workflows:[],jobs:[]});
  });
  const win = new BrowserWindow({show:false,width:1580,height:970,
    webPreferences:{session:isolated,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
  if (process.argv.includes('--packaged')) {
    const appPath = path.dirname(dir);
    const enabled = JSON.parse(fs.readFileSync(path.join(appPath, 'package.json'), 'utf8')).traceTeamDeepSeek === true;
    assert.equal(enabled,team);
    const bridge = new BrowserWindow({show:false,webPreferences:{
      session:isolated, contextIsolation:true, nodeIntegration:false,
      additionalArguments:enabled ? ['--trace-team-deepseek'] : [],
      preload:path.join(appPath, 'electron', 'preload.cjs'),
    }});
    await bridge.loadURL('data:text/html,<title>TRACE offline preload check</title>');
    assert.equal(await bridge.webContents.executeJavaScript('window.traceDesktop?.teamDeepSeek'), team);
    bridge.destroy();
  }
  const reset = async () => {
    await win.loadURL('https://trace.invalid/');
    await pause(640);
  };
  await reset();
  const execute = source => win.webContents.executeJavaScript(source);
  const found = {};
  const preview = async label => {
    if (!process.argv.includes('--preview')) return;
    // A hidden window may not have painted the new route at the first capture.
    win.webContents.invalidate();
    await win.webContents.capturePage();
    await pause(140);
    fs.writeFileSync(path.join(scratch,label.replace(/[^\w .-]/g,'_')+'.png'), (await win.webContents.capturePage()).toPNG());
  };
  const collect = async label => {
    await pause(460);
    assert.equal(await execute('document.documentElement.lang'), 'en-US', label);
    assert.equal(await execute(`Boolean(document.querySelector('.lab-rail-nav'))`), true, label + ' failed to render');
    const items = await execute(`(() => {
      const chinese = /\\p{Script=Han}/u;
      const lines = document.body.innerText.split('\\n').map(s=>s.trim()).filter(s=>chinese.test(s) && s!=='中文');
      const fields = ['title','aria-label','aria-description','aria-valuetext','placeholder','alt','data-tooltip','label'];
      for(const node of document.querySelectorAll('*')) {
        if (!node.getClientRects().length && node.tagName !== 'OPTION') continue;
        if (node.closest('[data-user-content],.language-toggle')) continue;
        for(const name of fields) {
          const value = node.getAttribute(name);
          if (value && chinese.test(value)) lines.push(name+'='+value);
        }
        if (['INPUT','OPTION','TEXTAREA'].includes(node.tagName) && chinese.test(node.value)) lines.push(node.tagName+'='+node.value);
        if (node.tagName==='OPTION' && chinese.test(node.textContent)) lines.push('OPTION='+node.textContent);
      }
      return [...new Set(lines)];
    })()`);
    if (items.length) found[label]=items;
    await preview(label);
  };
  const click = async selector => {
    await execute(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await pause(180);
  };
  await collect('home');
  await click('button[title="View running tasks and cluster jobs"]');
  await collect('activity');
  await click('button[title="View running tasks and cluster jobs"]');
  const tabs = await execute(`Array.from(document.querySelectorAll('.lab-rail-nav button'),b=>b.title)`);
  assert.deepEqual(tabs, ['Tasks', 'Skills', 'Workflows', 'Scientific Plotting', 'Compute Resource', 'Files', 'Databases']);
  for (const [index,name] of tabs.entries()) {
    if (index) await reset();
    await execute(`document.querySelectorAll('.lab-rail-nav button')[${index}].click()`);
    await collect(name);
  }
  const settings = 'button[aria-label="Settings & Tools"]';
  await reset();
  await click(settings);
  await collect('settings');
  await click('.language-toggle');
  assert.equal(await execute('document.documentElement.lang'),'zh-CN');
  assert.equal(await execute(`document.querySelector('.lab-breadcrumb input').value`),'新的研究任务');
  await click('.language-toggle');
  await collect('switched');
  assert.equal(await execute(`document.querySelector('.lab-breadcrumb input').value`),'New Research Task');
  await click('[data-testid="lab-settings-update-btn"]');
  await collect('update');
  await reset();
  await click('button[aria-label="View all tasks"]');
  await collect('overview');
  await reset();
  await click('button[aria-label="Rename Project"]');
  await collect('rename');
  await reset();
  await click('button[title="Open AI model and execution settings"]');
  await collect('models');
  assert.equal(await execute(`document.getElementById('ai-model-options-settings-provider').value`), team ? 'team-deepseek' : 'deepseek');
  if (team) {
    assert.equal(await execute(`document.getElementById('ai-model-options-settings-model').value`),'deepseek-flash');
    assert(await execute(`!document.getElementById('ai-model-options-settings-key') && !document.body.innerHTML.includes('deepseek-team-managed')`));
  }
  for (const provider of [...(team ? ['deepseek'] : []), 'ollama', 'step-plan']) {
    await execute(`(() => {
      const field = document.getElementById('ai-model-options-settings-provider');
      field.value = ${JSON.stringify(provider)};
      if (!field.value) throw new Error('Missing model option for ' + ${JSON.stringify(provider)});
      field.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await collect(provider);
  }
  await reset();
  await click(settings);
  await click('.lab-settings button.lab-setting-row:nth-of-type(2)');
  await collect('notifications');
  if (team) {
    await reset();
    await click(settings);
    await click('.language-toggle');
    await click('.lab-settings button[aria-label="关闭设置与工具"]');
    await click('button[title="打开 AI 模型与执行设置"]');
    await pause(500);
    assert(await execute(`document.body.innerText.includes('无需填写 API Key')`));
    assert.equal(await execute(`document.getElementById('ai-model-options-settings-provider').value`), 'team-deepseek');
    await preview('team-zh');
  }
  console.log('Offline English UI',process.argv.includes('--preview') ? scratch : '', JSON.stringify(found));
  win.destroy();
  assert.deepEqual(found,{});
}
setTimeout(()=>app.exit(1),90000);
smoke().then(()=>app.exit(0),err=>{console.error(err.message.slice(0,120));app.exit(1);});
