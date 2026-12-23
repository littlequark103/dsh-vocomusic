import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,realpathSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {join,dirname} from 'node:path'
import {tmpdir} from 'node:os'
import {environmentReport,openInstallDirectory,separationRow} from './environment.js'
import {readInstallation} from './local-install.js'
import {musicEnvClass} from './shell/environment.js'
import {Workspace} from './workspace.js'
import {defaults} from './library.js'
import {sfizzPaths} from './sound/sfizz.js'
function temp(t){
  const root=realpathSync(tmpdir()),dir=mkdtempSync(join(root,'voco-env-'))
  t.after(()=>{assert.equal(dirname(realpathSync(dir)),root);assert.ok(dir.startsWith(join(root,'voco-env-')));rmSync(dir,{recursive:true})})
  return dir
}
test('configuration diagnostics reject invalid fields, do not expose arbitrary values or create files',t=>{
  const dir=temp(t),file=join(dir,'installation.json')
  assert.equal(readInstallation(file).status,'unset');assert(!existsSync(file))
  for(const json of ['null','{','[]','x'.repeat(33000)]){writeFileSync(file,json);assert.equal(readInstallation(file).status,'invalid')}
  writeFileSync(file,JSON.stringify({tools:dir,python:'./python',token:'private'}))
  assert.deepEqual(readInstallation(file),{status:'invalid',paths:{tools:dir},invalid:['python']})
  writeFileSync(file,JSON.stringify({tools:dir}));assert.equal(readInstallation(file).status,'ok')
})
test('cover model checks distinguish detected, missing, damaged and tested weights',()=>{
  const model={available:true,path:'model.ckpt',inferenceTested:false}
  assert.equal(separationRow([],['models'],false).status,'missing')
  assert.equal(separationRow([{...model,available:false}],[],false).status,'mismatch')
  assert.equal(separationRow([model],[],false).status,'found')
  assert.equal(separationRow([model],[],true).status,'failed')
  assert.equal(separationRow([{...model,inferenceTested:true}],[],true).status,'verified')
})
test('environment status separates missing, disabled, manual and operational checks; no writes or fallback to other works',async t=>{
  const dir=temp(t),cfg=defaults();cfg.disabled=['qixuan-2.7.0'];let calls=0
  const w=new Workspace(dir,()=>cfg,async()=>{calls++;throw Error('sample SDK failure')})
  w.library.catalog=async()=>({roots:[dir],issues:[],instruments:[{id:'agml',disabled:true},{id:'sample',format:'sf2',available:true}]})
  const ctx={subprocess:{async resolveExecutable(cmd){assert.equal(cmd,'python');return join(dir,'python')}},sandbox:{}}
  const report=async params=>Object.fromEntries((await environmentReport(w,ctx,{signal:AbortSignal.timeout(60000),...params})).rows.map(r=>[r.id,r]))
  const data=await report({});assert.equal(data.library.sf2,1);assert.equal(data.library.sfz,0)
  assert.deepEqual(data.sfizz.paths,[sfizzPaths.dll,sfizzPaths.host]);assert(!data.aria)
  if(process.platform==='win32'&&process.arch==='x64')assert.equal(data.sfizz.status,'verified',data.sfizz.error)
  cfg.sfzEngine='legacy'
  const legacy=await environmentReport(w,ctx,{signal:AbortSignal.timeout(10000)})
  assert.equal(legacy.engine,'legacy');assert.equal(legacy.rows.find(r=>r.id==='sfizz').status,data.sfizz.status)
  assert.ok(legacy.rows.some(r=>r.id==='sampler'))
  for(const id of ['sampler','agml','abpl','pianoteq','beike-0.6.0'])assert.ok(!data[id])
  for(const id of ['separation','melody','visual'])assert.ok(data[id])
  assert.equal(data.library.total,1);assert.equal(data.sdk.status,'found');assert.equal(data['qixuan-2.7.0'].status,'disabled')
  assert.equal(musicEnvClass(data.xstudio.status),'other');assert.equal(musicEnvClass(data.sdk.status),'ready')
  assert.equal(musicEnvClass('unset'),'issue');assert.equal(musicEnvClass('mismatch'),'issue');assert.equal(calls,0)
  w.library.catalog=async()=>({roots:[],instruments:[{format:'sfz',disabled:true}]})
  const off=(await report({})).library;assert.equal(off.status,'unavailable');assert.equal(off.sfzTotal,1);assert.equal(off.sfz,0)
  w.library.catalog=async()=>{throw Error('catalog unavailable')}
  const broken=await report({deep:true,sid:'local'});assert.equal(broken.library.status,'failed');assert.ok(!broken.pianoteq);assert.equal(broken.sdk.status,'failed');assert.equal(calls,1)
  if(process.platform==='win32'&&process.arch==='x64')for(const id of ['melody','visual'])assert.equal(broken[id].status,'verified',broken[id].error)
  assert(!existsSync(join(dir,'VocoMusic')));assert.equal(broken.sdk.error,'sample SDK failure')
  await assert.rejects(report({signal:AbortSignal.abort()}),{name:'AbortError'})
  await assert.rejects(openInstallDirectory(null,AbortSignal.abort()),{name:'AbortError'})
})
