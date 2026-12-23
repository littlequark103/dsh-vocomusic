import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {mkdtempSync,mkdirSync,rmSync,readFileSync,existsSync,writeFileSync,symlinkSync,rmdirSync} from 'node:fs'
import {apply} from './index.js'
import {workspaceHealth,ensureShared} from './resources.js'
import {localInstall,registeredBanks,initialPaths,locationsAt,effectivePaths,shared,seedRoot,migrateOverrides} from './local-install.js'
import {voiceEnvironment} from './a2/host.js'
function temp(t){
  const root=mkdtempSync(join(tmpdir(),'voco-registry-'))
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert(root.startsWith(join(tmpdir(),'voco-registry-')));rmSync(root,{recursive:true,force:true,maxRetries:3})})
  return root
}
const dir=p=>(mkdirSync(p,{recursive:true}),p)
test('default resource locations are independent of installation and workspace, seeding never overwrites edits',async t=>{
  const base=temp(t),root=join(base,'新共享目录'),defaults=locationsAt(root)
  const first=ensureShared(root);assert.deepEqual(first.issues,[]);assert.equal(first.created.filter(p=>p.endsWith('.md')).length,26)
  const paths=effectivePaths(initialPaths,defaults);assert.equal(paths.common,join(root,'通用知识库'));assert.deepEqual(paths.extensions,[join(root,'全局扩展知识库')]);assert.equal(paths.models,join(root,'声库'))
  assert.equal(paths.pack,join(root,'VocoMusic-Sounds'));assert(!existsSync(paths.pack));assert.deepEqual(paths.samples,[join(root,'采样')]);assert(!existsSync(join(root,'作品')))
  assert.equal(migrateOverrides({...initialPaths,common:seedRoot}).common,'')
  const f=join(paths.common,'voice.md');writeFileSync(f,'# 已手改，保留');assert.deepEqual(ensureShared(root).created,[])
  const missing=join(paths.common,'mix.md');assert.equal(missing,join(base,'新共享目录','通用知识库','mix.md'));rmSync(missing)
  assert.deepEqual(ensureShared(root).created,[]);assert.deepEqual(ensureShared(root,true).created,[missing]);assert.equal(readFileSync(f,'utf8'),'# 已手改，保留')
  const alias=join(base,'重定向'),outside=dir(join(base,'不应写入'));symlinkSync(outside,alias,'junction');assert(ensureShared(alias).issues.length);assert(!existsSync(join(outside,'采样')))
  assert.equal(shared.root,process.platform==='win32'&&existsSync('D:/')?'D:\\vocomusic':'')
})
function host(t){
  const root=temp(t),data=new Map(),agents=new Map(['a','b'].map(id=>[id,{id,session:{root:dir(join(root,id))}}]))
  let rpc,registry,dispose
  const ctx={agents,workingDirectory:{defaultDirectory:root,host:()=>null,get:s=>s.root},effect:fn=>dispose=fn(),systemPrompt:{section(){},context(){}},tools:{include:r=>registry=r},connection:{rpc:{handle:(_,fn)=>rpc=fn}},
    storageDomain:{open:async({name,tables})=>({table:k=>({get:id=>data.get(name+k+id),put:async(id,v)=>data.set(name+k+id,tables[k].valueSchema.parse(v)),delete:id=>data.delete(name+k+id)}),close:async()=>{}})}}
  const api=async(sid,action,more={},kind='owner',route='home')=>{
    const signal=AbortSignal.timeout(60000),workspace=agents.get(sid).session.root
    const result=await rpc(route,{sessionId:sid,data:{action,workspace,...more}},signal,{principal:{kind},signal})
    if(!result.ok)throw Error(result.error.message);return result.value
  }
  async function tool(sid,action,more={},name='music_project'){
    const agent=agents.get(sid),out=await registry.get(name,agent).execute({action,...more},{agent,signal:AbortSignal.timeout(60000)})
    return out.startsWith('{')?JSON.parse(out):out
  }
  t.after(async()=>dispose?.())
  return {root,api,tool,load:async()=>{await dispose?.();await apply(ctx)},enable:sid=>api(sid,'toggle',{enabled:true},'owner','run')}
}
test('home and enabled AI share additive workspace repair; no owner-only path or cross-session grants',async t=>{
  const {root,api,tool,enable,load}=host(t);await load()
  const before=await api('a','resources');assert(!before.work.ready);assert(!existsSync(before.work.root))
  await assert.rejects(api('a','initialize',{},'guest'),/权限/)
  await assert.rejects(api('a','initialize',{workspace:join(root,'b')}),/切换/)
  const first=await api('a','initialize');assert(first.work.ready);assert(first.work.created.length);assert(!existsSync(join(first.work.root,'采样')))
  await enable('a');assert.deepEqual(await tool('a','workspaceCheck'),(await api('a','resources')).work)
  const note=join(first.work.root,'知识库','笔记.md');writeFileSync(note,'手调保留')
  const missing=join(first.work.root,'记录','sessions');assert.equal(missing,join(root,'a','VocoMusic','记录','sessions'));rmdirSync(missing)
  assert.deepEqual((await tool('a','repair')).created,[missing]);assert.deepEqual((await api('a','repair')).work.created,[])
  assert.equal(readFileSync(note,'utf8'),'手调保留');assert(!existsSync(join(root,'b','VocoMusic')))
  await assert.rejects(tool('a','saveResources'),/未知操作/)
  const external=dir(join(root,'other'));symlinkSync(external,join(root,'b','VocoMusic'),'junction')
  const check=workspaceHealth(join(root,'b'),true);assert(!check.ready);assert(check.issues.length>0);assert(!existsSync(join(external,'作品')))
})
test('persistent global paths, independent works, equal common/extension/workspace guides, fresh catalog on save',async t=>{
  const {root,api,tool,enable,load}=host(t);await load();await enable('a');await enable('b')
  await tool('a','initialize');await tool('b','initialize')
  const common=dir(join(root,'通用')),extension=dir(join(root,'扩展')),pack=dir(join(root,'音源包')),samples=dir(join(pack,'采样'))
  for(const [i,p] of [common,extension,join(root,'a','VocoMusic','知识库')].entries())writeFileSync(join(p,'voice.md'),'# 并列录音'+i+'\n'+`演奏提示${i}`)
  const paths={common,extensions:[extension],pack,samples:[]}
  dir(join(pack,'记录'));writeFileSync(join(pack,'记录','采样标识.json'),JSON.stringify({'声源.sfz':'sfz-0123456789abcdef'}))
  writeFileSync(join(samples,'声源.sfz'),'<region> sample=a.wav key=60');writeFileSync(join(samples,'a.wav'),'metadata')
  await assert.rejects(api('a','saveResources',{revision:0,paths:{common:'../bad'}}),/绝对路径/)
  await assert.rejects(api('a','saveResources',{revision:0,paths:{common:join(root,'missing')}}),/不存在/)
  const saved=await api('a','saveResources',{revision:0,paths});assert.equal(saved.revision,1)
  assert.equal((await api('b','resources')).paths.pack,pack);assert.equal(localInstall.pack,pack)
  await assert.rejects(api('b','saveResources',{revision:0,paths}),/已更新/)
  const query=(sid,action,p)=>tool(sid,action,p,'music_study')
  const docs=await query('a','knowledgeSearch',{query:'并列录音'});assert.equal(docs.total,3)
  const page=await query('a','knowledgeRead',{id:docs.items[0].id});assert.match(page.text,/演奏提示/)
  assert.equal((await query('b','knowledgeSearch',{query:'并列录音'})).total,2)
  assert.equal((await query('a','guide',{topic:'voice'})).match(/演奏提示/g).length,3)
  assert.equal((await api('b','sources')).instruments.find(x=>x.id==='sfz-0123456789abcdef').path,join(samples,'声源.sfz'))
  const result=await query('a','voiceWish',{query:'想用绮萱'});assert(result.localOnly);assert.match(result.detail,/2.7.0/)
  await load();const loaded=await api('b','resources');assert.equal(loaded.paths.extensions[0],extension);assert.equal(loaded.wishes.length,1)
  await api('a','saveResources',{revision:loaded.revision,paths:{}})
  assert.equal((await api('b','sources')).instruments.some(x=>x.id==='sfz-0123456789abcdef'),false)
  await assert.rejects(query('b','knowledgeRead',{id:page.id}),/重新/)
})
test('registered singer is not a cosmetic card: model lookup changes across sessions and survives reload',{skip:!process.env.VOCOMUSIC_TEST_MODELS},async t=>{
  const {api,load,root}=host(t);await load();const path=join(process.env.VOCOMUSIC_TEST_MODELS,'qixuan-2.7.0')
  await api('a','saveResources',{revision:0,paths:{models:dir(join(root,'only-vocoder'))}})
  await assert.rejects(api('b','addBank',{revision:1,path:root}),/声库|文件|模型|目录|配置|dsconfig/)
  const rec=await api('a','addBank',{revision:1,path});assert.equal(rec.banks[0].status,'supported');await load()
  const id=rec.banks[0].id;assert.equal(registeredBanks[id],path)
  assert.equal((await voiceEnvironment()).banks.find(b=>b.id===id).bank,path)
  await api('b','removeBank',{revision:2,id});assert(!registeredBanks[id]);assert(existsSync(join(path,'dsconfig.yaml')))
})
