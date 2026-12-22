// Run with Electron after npm run build. The hidden page has no desktop access;
// all HTTP responses and all model states below are synthetic.
const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const os = require('node:os');
const { setTimeout: pause } = require('node:timers/promises');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-model-ui-'));
app.setPath('userData', scratch);
app.setPath('sessionData', scratch);
app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND');
app.commandLine.appendSwitch('disable-background-networking');
app.disableHardwareAcceleration();

async function smoke() {
  await app.whenReady();
  const dir = path.resolve(__dirname, '..', 'dist');
  const isolated = session.fromPartition('offline-model-ui');
  const mock = `<script>
    window.traceDesktop = {
      profiles: {list:async()=>[]}, secrets:{get:async()=>'',set:async()=>{}},
      localModels:{status:async()=>({online:false,installed:false,autoInstall:true,managed:true,
        canChooseFolder:true,runtimeBytes:1770695005,
        models:[],freeBytes:220000000000,memoryBytes:34359738368,modelsDir:'D:/Models'}),
        install:async model=>{window.installed=model;return {tools:true}}}
    };
  </script>`;
  let configured = false;
  let sharedSaves = 0;
  let stepRequests = 0;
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
    if (url.pathname === '/api/desktop/step-plan') {
      stepRequests++;
      if (request.method === 'PUT') configured = true;
      return Response.json({configured});
    }
    if (url.pathname === '/api/ai-profile' && request.method === 'POST') sharedSaves++;
    return Response.json({success:true,skills:[],conversations:[],profiles:[],runs:[],workflows:[],jobs:[]});
  });
  const win = new BrowserWindow({show:false,width:1340,height:1100,
    webPreferences:{session:isolated,backgroundThrottling:false,contextIsolation:true,nodeIntegration:false}});
  await win.loadURL('https://trace.invalid/');
  const execute = async source => {
    try {
      return await win.webContents.executeJavaScript(source);
    } catch (error) {
      console.error('Model panel check failed', source.slice(0, 78),
        await win.webContents.executeJavaScript('document.body.innerText.slice(-290)'));
      throw error;
    }
  };
  const click = async text => {
    const selector = `Array.from(document.querySelectorAll('button')).find(b=>b.innerText.trim()===${JSON.stringify(text)})`;
    for(let i=0;i<40;i++) {
      if (await execute(`Boolean(${selector})`)) { await execute(`${selector}.click()`); return; }
      await pause(100);
    }
    throw Error('Missing '+text+': '+await execute('document.body.innerText.slice(-300)'));
  };
  await click('安装本地模型');
  await pause(800);
  assert(await execute("document.body.innerText.includes('安装并使用') && document.querySelectorAll('.local-model-presets .local-model-card').length===6"));
  const take = async (name, selector) => {
    const info = await execute(`(() => {
      const el=document.querySelector(${JSON.stringify(selector)}); if(!el)return null;
      const r=el.getBoundingClientRect();
      return {x:Math.floor(r.x-18),y:Math.floor(r.y-6),width:Math.ceil(r.width+36),height:Math.ceil(r.height+22),overflow:el.scrollWidth-el.clientWidth};
    })()`);
    assert(info && info.overflow <= 1, name + ' overflow');
    delete info.overflow;
    if (process.argv.includes('--preview')) {
      for (let frame=0;frame<3;frame++) {
        win.webContents.invalidate();
        await win.webContents.capturePage(info);
        await pause(110);
      }
      fs.writeFileSync(path.join(scratch, name + '.png'),(await win.webContents.capturePage(info)).toPNG());
    }
  };
  await take('local', '.local-models');
  assert(await execute(`document.querySelector('.local-model-card[data-model="bonsai-2:2b"]').innerText.includes('911 MB')`));
  await execute(`document.querySelector('.local-model-card[data-model="lfm3:1.7b"] button').click()`);
  for(let i=0;i<40 && await execute("!!document.querySelector('.local-models')");i++) {
    win.webContents.invalidate();
    await pause(100);
  }
  assert(await execute("window.installed==='lfm3:1.7b' && !document.querySelector('.local-models')"),
    await execute("JSON.stringify([window.installed, document.querySelector('.local-models')?.innerText,document.body.innerText.slice(-200)])"));
  await click('本机 · lfm3:1.7b');
  await pause(350);
  const beforeSelection = sharedSaves;
  assert.equal(stepRequests, 0);
  await execute(`(() => {
    const provider = document.getElementById('ai-model-options-settings-provider');
    provider.value = 'step-plan'; provider.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await pause(450);
  assert.equal(await execute(`document.querySelector('section[aria-label="Step Plan"] select').value`), 'step-5');
  await take('step-first-use','section[aria-label="Step Plan"]');
  await execute(`document.querySelector('section[aria-label="Step Plan"] input').value='smoke-fixture-only'`);
  assert(!await execute(`document.body.innerText.includes('仅保存为保底')`));
  await click('保存设置');
  await pause(850);
  assert(configured && await execute(`document.body.innerText.includes('Step Plan · step-5')`));
  assert.equal(sharedSaves, beforeSelection + 1);
  const beforeRestart = stepRequests;
  // Mock desktop storage is empty after reload, only the simulated key remains.
  await win.loadURL('https://trace.invalid/');
  // Wait for the desktop profile and selected workspace to finish hydrating.
  await pause(650);
  await click('配置 AI');
  await pause(450);
  assert.equal(await execute(`document.getElementById('ai-model-options-settings-provider').value`), 'deepseek');
  assert.equal(await execute(`document.getElementById('ai-model-options-settings-model').value`), 'deepseek-flash');
  assert.equal(await execute(`document.getElementById('ai-model-options-settings-key').value`), '');
  assert.equal(stepRequests, beforeRestart);
  assert.equal(sharedSaves, beforeSelection + 1);
  await execute(`(() => {
    const provider = document.getElementById('ai-model-options-settings-provider');
    provider.value = 'step-plan'; provider.dispatchEvent(new Event('change',{bubbles:true}));
  })()`);
  await pause(450);
  assert(await execute(`document.body.innerText.includes('本机已配置') && !document.querySelector('section[aria-label="Step Plan"] input')`));
  assert.equal(sharedSaves, beforeSelection + 1);
  await take('step','section[aria-label="Step Plan"]');
  console.log('Offline desktop model panels passed',process.argv.includes('--preview') ? scratch : '');
  win.destroy();
}
setTimeout(()=>app.exit(1),15000);
smoke().then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
