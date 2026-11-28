const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {resolveDesktopIdentity,migrateDesktopProfile}=require('./app-identity.cjs');
test('Lab identity never falls back to a legacy directory',()=>{
 for(const competition of [true,false]) {
  const identity=resolveDesktopIdentity({appData:'C:/Profiles',competition,exists:()=>true});
  assert.equal(identity.userData,path.join('C:/Profiles','TRACE Lab'));
  assert.equal(identity.legacy,false);assert.equal(identity.runtimeName,'TRACE Lab');
  assert.deepEqual(migrateDesktopProfile({appData:'C:/Profiles',competition}),identity);
 }
});
