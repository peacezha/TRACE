import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { pathToFileURL } from 'node:url';
import { checkPackagedAgent } from './smoke-agent.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import * as asar from '@electron/asar';
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const resources=path.resolve(`release-lab-${version}/win-unpacked/resources`);
const archive=path.join(resources,'app.asar');
const sandbox = fs.realpathSync(os.tmpdir());
const temporary = fs.mkdtempSync(path.join(sandbox, 'lab-smoke-'));
for(const item of asar.listPackage(archive)) {
 const name=item.replaceAll('\\','/').replace(/^\//,'');
 if(!/^(package.json|dist\/|dist-electron\/|electron\/|skills\/|lsf_skills\/|donau_skills\/|pipelines\/|demo-assets\/|node_modules\/(ssh2|asn1|safer-buffer|bcrypt-pbkdf|tweetnacl)\/)/.test(name))continue;
 const stat=asar.statFile(archive,path.normalize(name));if(stat.files||stat.link)continue;
 const target=path.join(temporary,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,asar.extractFile(archive,path.normalize(name)));
}
const pkg=JSON.parse(fs.readFileSync(path.join(temporary,'package.json'),'utf8'));
assert.equal(pkg.version,version);assert.equal(pkg.name,'trace-lab');assert.equal(pkg.productName,'TRACE Lab');const config=JSON.parse(fs.readFileSync('package.json','utf8')).build;assert.equal(config.appId,'bio.trace.lab.desktop');assert.equal(config.publish?.provider,'github');
assert.equal(config.publish?.owner,'peacezha');
assert.equal(config.publish?.repo,'TRACE');
const identity=fs.readFileSync(path.join(temporary,'electron/app-identity.cjs'),'utf8');assert(identity.includes("path.join(appData,'TRACE Lab')"));assert(!identity.includes('cpSync'));
const files=asar.listPackage(archive);assert(!files.some(n=>/ai-profile.json|kimi-oauth.json|transfers.json|conversations\//.test(n)));
const probe = net.createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const token = randomUUID();
const request = (endpoint, init = {}) => fetch('http://127.0.0.1:' + port + endpoint, {
  ...init, headers: { ...init.headers, 'X-TRACE-Desktop-Token': token }, signal: AbortSignal.timeout(30000),
});
const child = spawn(path.join(resources, 'app.asar.unpacked/vendor/node-runtime/node.exe'),
  [path.join(temporary, 'dist-electron/server.cjs')], {
    cwd: temporary, windowsHide: true,
    env: {
      ...process.env, PORT: String(port), NODE_ENV: 'production', TRACE_HOST: '127.0.0.1',
      TRACE_DESKTOP_TOKEN: token, TRACE_APP_ROOT: temporary, TRACE_STATIC_ROOT: temporary,
      TRACE_LAB_DATA_ROOT: path.join(temporary, 'runtime'), TRACE_DATA_ROOT: path.join(temporary, 'runtime'),
      TRACE_PUBLIC_WORKER: '', TRACE_WEB_MODE: '', TRACE_PARENT_PID: '',
    },
  });
const closed = once(child, 'close');
let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
try {
 let ready=false;for(let i=0;i<80;i++){try{const res=await request('/api/app-info');if(res.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}
 assert(ready,'Packaged backend failed to start: '+logs.slice(-1600));
 const page=await request('/');assert(page.ok);assert((await page.text()).includes('<title>TRACE Lab</title>'));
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
