import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import * as asar from '@electron/asar';
const version=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const resources=path.resolve(`release-lab-${version}/win-unpacked/resources`);
const archive=path.join(resources,'app.asar');
const temporary=fs.mkdtempSync(path.resolve('lab-smoke-'));
for(const item of asar.listPackage(archive)) {
 const name=item.replaceAll('\\','/').replace(/^\//,'');
 if(!/^(package.json|dist\/|dist-electron\/|electron\/|skills\/|lsf_skills\/|donau_skills\/|pipelines\/|demo-assets\/|node_modules\/(ssh2|asn1|safer-buffer|bcrypt-pbkdf|tweetnacl)\/)/.test(name))continue;
 const stat=asar.statFile(archive,path.normalize(name));if(stat.files||stat.link)continue;
 const target=path.join(temporary,name);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,asar.extractFile(archive,path.normalize(name)));
}
const pkg=JSON.parse(fs.readFileSync(path.join(temporary,'package.json'),'utf8'));
assert.equal(pkg.version,version);assert.equal(pkg.name,'trace-lab');assert.equal(pkg.productName,'TRACE Lab');const config=JSON.parse(fs.readFileSync('package.json','utf8')).build;assert.equal(config.appId,'bio.trace.lab.desktop');assert(!config.publish);
const identity=fs.readFileSync(path.join(temporary,'electron/app-identity.cjs'),'utf8');assert(identity.includes("path.join(appData,'TRACE Lab')"));assert(!identity.includes('cpSync'));
const files=asar.listPackage(archive);assert(!files.some(n=>/ai-profile.json|kimi-oauth.json|transfers.json|conversations\//.test(n)));
const child=spawn(path.join(resources,'app.asar.unpacked/vendor/node-runtime/node.exe'),[path.join(temporary,'dist-electron/server.cjs')],{cwd:temporary,windowsHide:true,env:{...process.env,PORT:'39171',NODE_ENV:'production',TRACE_APP_ROOT:temporary,TRACE_DATA_ROOT:path.join(temporary,'runtime')}});
let logs='';child.stdout.on('data',d=>logs+=d);child.stderr.on('data',d=>logs+=d);
try {
 let ready=false;for(let i=0;i<80;i++){try{const res=await fetch('http://127.0.0.1:39171/api/app-info');if(res.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,250));}
 assert(ready,'Packaged backend failed to start: '+logs.slice(-1600));
 const page=await fetch('http://127.0.0.1:39171/');assert(page.ok);assert((await page.text()).includes('<title>TRACE Lab</title>'));
 const skills=await fetch('http://127.0.0.1:39171/api/skills');assert(skills.ok);const data=await skills.json();assert(data.success&&data.skills.length>0);
 const ids = ['scientific-visualization', 'matplotlib', 'seaborn'].map(name => 'scientific-agent-skills/' + name);
 for (const id of ids) {
   const entry = data.skills.find(skill => skill.filename === id && skill.source === 'system');
   assert(entry?.description.includes('Scientific Agent Skills'), 'Missing bundled skill: ' + id);
 }
 const search = await (await fetch('http://127.0.0.1:39171/api/skills/search?q=' + encodeURIComponent('科研绘图'))).json();
 assert(search.skills.some(skill => ids.includes(skill.filename)), 'Chinese plotting search failed');
 const style = await (await fetch('http://127.0.0.1:39171/api/skills/content?source=system&filename=' + ids[0] + '/assets/publication')).json();
 assert(style.success && style.content.includes('font.size'), 'Bundled plotting style is unreadable');
 console.log(JSON.stringify({version:pkg.version,identity:'TRACE Lab',backend:'ok',html:'ok',skills:data.skills.length,privateRuntimeExcluded:true}));
}finally {child.kill();}
