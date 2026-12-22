import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { checkPackagedAgent } from './smoke-agent.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import * as asar from '@electron/asar';
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const team = process.argv.includes('--team');
const resources=path.resolve(`release-${team ? 'team' : 'lab'}-${version}/win-unpacked/resources`);
const archive=path.join(resources,'app.asar');
const sandbox = fs.realpathSync(os.tmpdir());
const temporary = fs.mkdtempSync(path.join(sandbox, 'lab-smoke-'));
for(const item of asar.listPackage(archive)) {
 const name=item.replaceAll('\\','/').replace(/^\//,'');
 if (name === 'dist-electron/team.ds') continue;
 if(!/^(package.json|dist\/|dist-electron\/|electron\/|skills\/|lsf_skills\/|donau_skills\/|pipelines\/|demo-assets\/|node_modules\/(ssh2|asn1|safer-buffer|bcrypt-pbkdf|tweetnacl)\/)/.test(name))continue;
 const stat=asar.statFile(archive,path.normalize(name));if(stat.files||stat.link)continue;
 const target=path.join(temporary,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,asar.extractFile(archive,path.normalize(name)));
}
const pkg=JSON.parse(fs.readFileSync(path.join(temporary,'package.json'),'utf8'));
assert.equal(pkg.traceTeamDeepSeek === true, team);
assert.equal(fs.existsSync(path.join(resources,'team.wrap')), team);
assert.equal(pkg.version,version);assert.equal(pkg.name,'trace-lab');assert.equal(pkg.productName,'TRACE Lab');const config=JSON.parse(fs.readFileSync('package.json','utf8')).build;assert.equal(config.appId,'bio.trace.lab.desktop');assert.equal(config.publish?.provider,'github');
assert.equal(config.publish?.owner,'peacezha');
assert.equal(config.publish?.repo,'TRACE');
const identity=fs.readFileSync(path.join(temporary,'electron/app-identity.cjs'),'utf8');assert(identity.includes("path.join(appData,'TRACE Lab')"));assert(!identity.includes('cpSync'));
const files=asar.listPackage(archive);assert(!files.some(n=>/ai-profile.json|kimi-oauth.json|transfers.json|conversations\//.test(n)));
assert(!files.some(n=>/step-plan\.enc|deepseek-web\.cjs|server-key\.json|secrets\.json$/i.test(n)));
assert(files.some(n=>/electron[\\/]local-models\.cjs$/.test(n)));
for(const file of ['managed-ollama.cjs','ollama-runtime.cjs','ollama-extract.py','local-model-catalog.json','local-model-tags.mjs']) {
  assert(fs.existsSync(path.join(temporary,'electron',file)), 'Missing runtime component ' + file);
}
assert(fs.existsSync(path.join(resources,'python-runtime','python.exe')), 'Missing bundled Python for extraction');
const probe = net.createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const token = randomUUID();
const request = (endpoint, init = {}) => fetch('http://127.0.0.1:' + port + endpoint, {
  ...init, headers: { ...init.headers, 'X-TRACE-Desktop-Token': token }, signal: AbortSignal.timeout(30000),
});
// Isolate both new transports. Even a broken adapter must never contact a real
// subscription or the developer's local Ollama during the packaged smoke test.
const fixture = path.join(temporary, 'mock-providers.cjs');
const testKey = 'invalid-fixture-' + randomUUID();
fs.writeFileSync(fixture, `
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url === 'https://api.deepseek.com/chat/completions' && ${team}) {
    const auth = new Headers(init.headers).get('authorization') || '';
    const model = JSON.parse(init.body).model;
    if (init.redirect !== 'error' || !/^Bearer sk-[A-Za-z0-9_-]{20,240}$/.test(auth)
      || init.body.includes(auth.slice(7))) throw Error('Invalid team transport');
    return Response.json({choices:[{message:{role:'assistant',content:'team-ok-' + model}}]});
  }
  if (url.includes('deepseek.com')) throw Error('Unexpected DeepSeek URL');
  const remote = url === 'https://api.stepfun.ai/step_plan/v1/chat/completions';
  const local = url === 'http://127.0.0.1:11434/v1/chat/completions';
  if (url === 'http://127.0.0.1:11434/api/show') return Response.json({capabilities:['completion','tools']});
  if (!remote && !local) {
    if (url.includes('stepfun.ai') || url.includes(':11434/')) throw Error('Unexpected provider URL');
    return original(input, init);
  }
  const auth = new Headers(init.headers).get('authorization');
  if (remote && JSON.parse(init.body).model !== 'step-5') throw Error('Unexpected Step Plan default model');
  if (init.redirect !== 'error' || auth !== (remote ? 'Bearer ' + ${JSON.stringify(testKey)} : null))
    throw Error('Unexpected transport');
  return Response.json({choices:[{message:{role:'assistant',content:remote ? 'step-ok' : 'local-ok'}}]});
};`);
const child = spawn(team ? path.resolve(resources, '../TRACE Lab.exe') : path.join(resources, 'app.asar.unpacked/vendor/node-runtime/node.exe'),
  ['--require', fixture, path.join(team ? archive : temporary, 'dist-electron/server.cjs')], {
    cwd: temporary, windowsHide: true,
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'production', TRACE_HOST: '127.0.0.1',
      TRACE_DESKTOP_TOKEN: token, TRACE_APP_ROOT: temporary, TRACE_STATIC_ROOT: temporary,
      TRACE_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
      TRACE_LAB_DATA_ROOT: path.join(temporary, 'runtime'), TRACE_DATA_ROOT: path.join(temporary, 'runtime'),
      TRACE_PUBLIC_WORKER: '', TRACE_WEB_MODE: '', TRACE_PARENT_PID: '',
      TRACE_TEAM_DEEPSEEK: team ? '1' : '0', DEEPSEEK_API_KEY: '',
      ...(team ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    },
  });
const closed = once(child, 'close');
let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
try {
 let ready=false;for(let i=0;i<80;i++){try{const res=await request('/api/app-info');if(res.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}
 assert(ready,'Packaged backend failed to start: '+logs.slice(-1600));
 const page=await request('/');assert(page.ok);assert((await page.text()).includes('<title>TRACE Lab</title>'));
 const vault = '/api/desktop/step-plan';
 const json = { 'Content-Type': 'application/json' };
 assert.deepEqual(await (await request(vault)).json(), { configured: false });
 assert.deepEqual(await (await request(vault, {method:'PUT',headers:json,body:JSON.stringify({apiKey:testKey})})).json(), { configured:true });
 assert(!fs.readFileSync(path.join(temporary,'runtime/step-plan.enc'),'utf8').includes(testKey));
 assert.deepEqual(await (await request(vault)).json(), { configured: true });
 for (const [provider,model,apiKey,expected] of [
   ['step-plan','step-5','step-plan-managed','step-ok'],
   ['ollama','qwen3.5:9b','ollama','local-ok'],
   ...(team ? ['deepseek-flash','deepseek-v4-pro'].map(model=>['deepseek',model,'deepseek-team-managed','team-ok-'+model]) : []),
 ]) {
   const reply = await request('/api/ai',{method:'POST',headers:json,body:JSON.stringify({
     profile:{provider,model,apiKey},messages:[{role:'user',content:'offline fixture'}],
   })});
   assert.equal(reply.status, 200);
   assert.equal((await reply.json()).choices[0].message.content, expected);
 }
 assert.deepEqual(await (await request(vault, {method:'DELETE'})).json(), {configured:false});
 assert(!logs.includes(testKey));
 if (team) {
   assert(!/sk-[A-Za-z0-9_-]{20,240}/.test(logs), 'Unexpected credential in log');
   console.log('Packaged team transport passed for Flash and Pro with offline requests.');
 }
 console.log('Packaged providers: local and Step Plan mock calls verified, write-only credential encrypted and removed.');
 // Exercise the installed plugin without the renderer's desktop credential.
 // The isolated backend has no SSH session. It must reach the binding check.
 const plugin=await import(pathToFileURL(path.join(resources,'app.asar.unpacked/vendor/dsh-plugin/index.js')).href);
 const tools=new Map();
 plugin.apply({ tools:{register:tool=>tools.set(tool.name,tool)}, systemPrompt:{section(){}}, get(){}, on(){} },
   {bridgeStateFile:path.join(temporary,'runtime/dsh-bridge.json')});
 const execution={agent:{id:'unbound-smoke'}, signal:AbortSignal.timeout(10000)};
 for(const route of ['/api/workflows','/api/jobs/events']) {
   const reply=await tools.get('hpclaw_api_get').execute({path:route},execution);
   assert.equal(reply.status,200,route+' should work through the bridge');
 }
 const unbound=await tools.get('run_command').execute({command:'bjobs -w'},execution);
 assert.equal(unbound.error,'dsh_session_not_bound');
 assert.equal(unbound.ok,false);
 console.log('Packaged DSH bridge: workflows and events readable, unbound command correctly refused.');
 const skills=await request('/api/skills');assert(skills.ok);const data=await skills.json();assert(data.success&&data.skills.length>0);
 const ids = ['scientific-visualization', 'matplotlib', 'seaborn'].map(name => 'scientific-agent-skills/' + name);
 for (const id of ids) {
   const entry = data.skills.find(skill => skill.filename === id && skill.source === 'system');
   assert(entry?.description.includes('Scientific Agent Skills'), 'Missing bundled skill: ' + id);
 }
 const search = await (await request('/api/skills/search?q=' + encodeURIComponent('科研绘图'))).json();
 assert(search.skills.some(skill => ids.includes(skill.filename)), 'Chinese plotting search failed');
 const style = await (await request('/api/skills/content?source=system&filename=' + ids[0] + '/assets/publication')).json();
 assert(style.success && style.content.includes('font.size'), 'Bundled plotting style is unreadable');
 // Use synthetic results to cover the local handoff without a live database.
 const catalogue = await (await request('/api/webapis')).json();
 assert(catalogue.services?.length > 0);
 const jsonRequest = (endpoint, method, body) => request(endpoint, {
   method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
 });
 const rows = ['Library A', 'Library A', 'Library B'].map((sourceName, i) => ({
   id: 'sample-' + i, sourceName, title: 'Record ' + i, dataType: '文献', description: 'Example',
 }));
 const added = await jsonRequest('/api/figure-studio/from-search', 'POST', {
   query: 'example', totalHits: 9, failedSources: 1, rows,
 });
 assert.equal(added.status, 201);
 const { id } = await added.json();
 const { projects } = await (await request('/api/figure-studio/projects')).json();
 const chart = projects.find(project => project.id === id);
 assert(chart);
 assert.equal(chart.dataSources[0].rowCountHint, 3);
 assert.equal(fs.readFileSync(chart.dataSources[0].path, 'utf8').split('\n').length, 4);
 const widths = chart.items.filter(item => item.kind === 'shape' && item.name.startsWith('Library')).map(item => item.width);
 assert.deepEqual(widths, [720, 360]);
 const write = name => jsonRequest('/api/figure-studio/projects/' + id, 'PUT', {
   project: { ...chart, name }, expectedUpdatedAt: chart.updatedAt,
 });
 assert.equal((await write('Saved chart')).status, 200);
 const stale = await write('Stale chart');
 assert.equal(stale.status, 409);
 assert.equal((await stale.json()).project.name, 'Saved chart');
 const agent = await checkPackagedAgent(request);
 console.log(JSON.stringify({agent,databases:catalogue.services.length,searchChart:true,staleEditBlocked:true,version:pkg.version,identity:'TRACE Lab',backend:'ok',html:'ok',skills:data.skills.length,privateRuntimeExcluded:true}));
} finally {
  child.kill();
  await closed;
  if (path.dirname(temporary) === sandbox && path.basename(temporary).startsWith('lab-smoke-')) {
    fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 5 });
  }
}
