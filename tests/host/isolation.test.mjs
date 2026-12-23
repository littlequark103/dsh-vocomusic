import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {Workspace} from './workspace.js'
import {guide} from './knowledge/index.js'
import {catalog} from './sound/catalog.js'
import {create} from './score.js'
import {exportScore} from './formats/index.js'

function fixture(t){
  const tmp=fs.realpathSync(tmpdir()),root=fs.mkdtempSync(join(tmp,'voco-iso-'))
  t.after(()=>{assert.equal(dirname(fs.realpathSync(root)),tmp);assert.match(basename(root),/^voco-iso-[\w-]+$/);fs.rmSync(root,{recursive:true})})
  const write=(name,data)=>{const f=join(root,name);fs.mkdirSync(dirname(f),{recursive:true});fs.writeFileSync(f,data);return f}
  const w=new Workspace(root),run=a=>w.run('same-session',a)
  return {root,w,run,write}
}
test('old projects, history, settings, sample roots and song instructions do not populate plugin data',async t=>{
  const {w,root,run,write}=fixture(t)
  write('AGENTS.md','legacy-only');write('工具音源/.eac-music-v3/projects/old.json','invalid');write('工具音源/.eac-music-v3/sessions/same-session.json','invalid')
  write('工具音源/音源/legacy.nki','test');write('作品/private/notes.txt','hidden')
  const spec={kinds:['keys'],ops:[{op:'write',track:'keys',notes:[[0,120,60],[120,120,64],[240,120,62]]}]}
  await exportScore(create({...spec,title:'legacy-only'}),{dir:join(root,'作品/private'),format:'eamusic'})
  assert.deepEqual(w.list(),[]);assert.deepEqual(w.state('same-session'),{});assert.equal((await run({action:'history'})).total,0)
  assert(!(await guide('workspace',root)).includes('legacy-only'));assert(!fs.existsSync(join(root,'VocoMusic')))
  write('VocoMusic/偏好.md','plugin-only');assert.match(await guide('workspace',root),/plugin-only/)
  const sample=write('VocoMusic/采样/test.nki','test'),sources=await catalog(root)
  assert(sources.instruments.some(x=>x.path===sample));assert(!sources.instruments.some(x=>x.name==='legacy'))
  const {id,revision,file,tracks}=await run({action:'create',...spec,title:'plugin-only'})
  assert(file.startsWith(join(root,'VocoMusic','作品','plugin-only','工程',id)))
  assert.equal(w.index(),join(root,'VocoMusic','记录'));assert.throws(()=>w.folder('作品/overwrite'))
  const output=await run({id,revision,action:'finish',formats:['eamusic']})
  assert(output.files.every(f=>f.startsWith(join(root,'VocoMusic','作品'))))
  const history=await run({action:'history',refresh:true});assert.equal(history.total,1);assert.equal(history.items[0].title,'plugin-only')
  const match=await run({action:'motif',track:tracks[0].id,history:true,notes:3});assert.equal(match.library.root,join(root,'VocoMusic','作品'));assert(!JSON.stringify(match).includes('legacy-only'))
})
test('private data cannot be junctioned back to an existing collection',async t=>{
  const {w,root,run,write}=fixture(t);write('作品/偏好.md','private')
  fs.symlinkSync(join(root,'作品'),join(root,'VocoMusic'),process.platform==='win32'?'junction':'dir')
  assert(!/private/.test(await guide('workspace',root)));assert.throws(()=>w.list(),/链接/)
  await assert.rejects(run({action:'create',kinds:['keys']}),/链接/);await assert.rejects(w.library.legacy({}),/链接/)
  assert.deepEqual(fs.readdirSync(join(root,'作品')),['偏好.md'])
})
