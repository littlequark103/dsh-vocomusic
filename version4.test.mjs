import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join,resolve,dirname,extname} from 'node:path'
import {mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,statSync,mkdirSync,symlinkSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {apply} from './index.js'
import {defaults,settingsRecord,Library,sdkDir,listing} from './library.js'
import {compact} from './delivery.js'
import {Workspace} from './workspace.js'
import {create} from './score.js'
import {importScore} from './formats/index.js'
const signal=new AbortController().signal
function sandbox(t){const base=tmpdir(),root=mkdtempSync(join(base,'eac-files-'));t.after(()=>{assert.equal(dirname(root),resolve(base));assert(root.startsWith(join(base,'eac-files-')));rmSync(root,{recursive:true,force:true})});return root}
async function fixture(t,desktop){
  const root=sandbox(t),sid='session-test',agent={id:sid,session:{root}},other={id:'other',session:{root:sandbox(t)}},agents=new Map([[sid,agent],[other.id,other]])
  const db=new Map(),hooks={};let handle,registry,dispose
  const ctx={agents,connection:{rpc:{handle:(path,fn)=>{handle=fn}}},systemPrompt:{section:o=>{hooks.section=o.text},context:o=>{hooks.context=o.text}},tools:{include:v=>{registry=v}},workingDirectory:{host:()=>null,get:s=>s.root,defaultDirectory:root},effect:fn=>{dispose=fn()},storageDomain:{open:async({name,tables})=>{
    if(!db.has(name))db.set(name,new Map());const data=db.get(name)
    return {table:key=>({get:id=>data.get(id),put:async(id,v)=>data.set(id,tables[key].valueSchema.parse(v)),delete:id=>data.delete(id)}),close:async()=>{}}
  }}}
  if(desktop)ctx.get=name=>name==='desktopFiles'?desktop:undefined
  await apply(ctx);t.after(()=>dispose())
  const invoke=async(endpoint,data,sessionId=sid,kind='owner')=>{const result=await handle(endpoint,{sessionId,data},signal,{principal:{kind},signal});if(!result.ok)throw Error(result.error.message);return result.value}
  const call=async(name,data)=>{const x=await registry.get(name,agent).execute(Object.freeze(data),{agent,signal});return x.startsWith('{')?JSON.parse(x):x}
  return {root,agent,other,registry,hooks,invoke,call,sid}
}
test('environment page checks only the displayed workspace; no session enable or project write',async t=>{
  const {root,sid,other,registry,agent,invoke}=await fixture(t,{canOpen:()=>true})
  const data={action:'environment',workspace:root}
  await assert.rejects(invoke('home',data,sid,'guest'),/权限/)
  await assert.rejects(invoke('home',data,other.id),/切换/)
  await assert.rejects(invoke('home',{...data,action:'openInstallDirectory'},other.id),/切换/)
  const result=await invoke('home',data),rows=Object.fromEntries(result.rows.map(r=>[r.id,r]))
  assert.equal(rows.desktop.status,'ok');assert.equal(rows.xstudio.status,'manual');assert(!result.deep)
  assert.equal(result.samplePath,join(root,'VocoMusic','采样'));assert.equal(registry.getAll(agent).length,0)
  assert(!existsSync(join(root,'VocoMusic')));assert(!('context' in result));assert(!('projects' in result))
})
test('three owner-only home buttons open the requested folder, never reveal it or enable music',async t=>{
  const opened=[],desktop={canOpen:()=>true,open:async(req,signal)=>{assert(!signal.aborted);assert(statSync(req.path).isDirectory());opened.push(req);return {opened:true}}}
  const {root,other,invoke,sid,agent,registry}=await fixture(t,desktop)
  const open=(target,session=sid,workspace=root)=>invoke('home',{action:'openDirectory',workspace,target},session)
  await assert.rejects(open('works',other.id),/已切换/)
  await assert.rejects(open('../作品'),/未知/)
  await assert.rejects(invoke('home',{action:'openDirectory',target:'works',workspace:root},sid,'guest'),/权限/)
  await open('workspace');assert(!existsSync(join(root,'VocoMusic')))
  for(const [target,part] of [['works','作品'],['samples','采样']]){
    const res=await open(target);assert.deepEqual(res,{opened:true,path:join(root,'VocoMusic',part)})
  }
  await open('workspace',other.id,other.session.root)
  assert.deepEqual(opened,[root,join(root,'VocoMusic','作品'),join(root,'VocoMusic','采样'),other.session.root].map(path=>({path})))
  assert(!existsSync(join(root,'VocoMusic','记录')));assert.equal(registry.getAll(agent).length,0)
  desktop.open=async()=>({opened:false});await assert.rejects(open('samples'),/未接受/)
  desktop.canOpen=()=>false;await assert.rejects(open('works',other.id,other.session.root),/不支持/)
  assert(!existsSync(join(other.session.root,'VocoMusic')))
})
test('navigation rejects junctions, stale workspaces, aborted requests and no desktop',async t=>{
  const {root,other,invoke}=await fixture(t)
  await assert.rejects(invoke('home',{action:'openDirectory',target:'workspace',workspace:root}),/不支持/)
  const w=new Workspace(root,defaults,undefined,()=>({canOpen:()=>true,open:()=>assert.fail('should never open')}))
  await assert.rejects(w.openDirectory('samples',AbortSignal.abort()),{name:'AbortError'})
  symlinkSync(other.session.root,join(root,'VocoMusic'),process.platform==='win32'?'junction':'dir')
  await assert.rejects(w.openDirectory('works',signal),/链接/);assert(!existsSync(join(other.session.root,'作品')))
})
test('unbound home reads independently; no implicit tool activation, scoped prefs and proper revision checks',async t=>{
 const {root,agent,other,registry,hooks,invoke,call,sid}=await fixture(t)
 const first=await invoke('home',{action:'get'},null);assert.equal(first.enabled,false);assert(first.workspace);assert.equal(registry.getAll(agent).length,0)
 await assert.rejects(invoke('home',{action:'get'},'missing'),/尚未/);await assert.rejects(invoke('home',{action:'get'},null,'guest'),/权限/)
 await assert.rejects(invoke('home',{action:'create'}),/首页/);assert.equal(hooks.section({scope:agent}),'');assert.equal(hooks.context({scope:agent}),'')
 const info=await invoke('home',{action:'get'});assert.equal(info.workspace,root);assert(!existsSync(join(root,'作品')))
 const settings={...info.settings,context:'轻声短收，别用默认钢琴。',budget:2000,formats:['eamusic','mid'],defaults:{keys:'pianoteq-w2'},includeDefaults:false}
 const form={action:'settings',workspace:root,settings};await invoke('home',form);await assert.rejects(invoke('home',form),/设置已更新/)
 await assert.rejects(invoke('home',form,other.id),/工作区/);assert.equal((await invoke('home',{action:'get'},other.id)).settings.context,'')
 const catalog=await invoke('home',{action:'sources'});assert(catalog.instruments.some(x=>x.id==='builtin'));assert.equal(registry.getAll(agent).length,0)
 await invoke('run',{action:'toggle',enabled:true});assert.match(hooks.section({scope:agent}),/VocoMusic/);assert.match(hooks.context({scope:agent}),/轻声短收/);assert.equal(hooks.context({scope:other}),'');assert.equal(hooks.context({scope:{...agent}}),'')
 const start=await call('music_project',{action:'start'});assert.equal(start.current,null);assert.equal(start.mode,'auto');assert.equal(start.defaults.keys,'pianoteq-w2');assert(!existsSync(join(root,'作品')))
 const v=await call('music_project',{action:'create',title:'新工程',kinds:['keys'],ops:[{op:'write',track:'keys',notes:[[60,90,60,84],[60,60,60,75]]}]});assert.equal(v.tracks[0].instrument,'pianoteq-w2')
 const check=await call('music_project',{action:'check'});assert.equal(check.counts.duplicateOnset,1)
 const blocked=await call('music_project',{action:'finish',id:v.id,revision:v.revision});assert.equal(blocked.status,'partial');assert.equal(blocked.errors[0].format,'mid');assert.match(blocked.errors[0].error,/重叠/)
 const fixed=await call('music_project',{action:'edit',id:v.id,revision:v.revision,ops:[{op:'clean',track:'keys',range:[0,1920],expected:2}]});assert.equal(fixed.tracks[0].notes,1)
 const final=await call('music_project',{action:'finish',id:v.id,revision:fixed.revision});assert.equal(final.status,'done');assert.equal(final.files.length,2);assert.equal(final.rendered,false)
 await invoke('run',{action:'toggle',enabled:false});assert.equal(hooks.section({scope:agent}),'');assert.equal(registry.getAll(agent).length,0)
 const old=await invoke('home',{action:'legacy',query:'新工程',limit:1},sid);assert.ok(old.total>=2);assert.equal(old.items.length,1);assert.equal(old.next,1)
 assert.equal((await invoke('home',{action:'get'})).projects.length,1)
})
test('file-only SDK → real import → finish; does not search, render, schedule jobs, or require a voice installation',async t=>{
 const root=sandbox(t),w=new Workspace(root),sid='offline',run=a=>w.run(sid,a)
 w.library.catalog=w.library.legacy=()=>{throw Error('unexpected search')}
 const quick=await run({action:'guide',topic:'sdk'});assert(quick.includes('s.save('))
 const file=join(root,'quick.py');writeFileSync(file,quick.split('```python\n')[1].split('```')[0].replace(/sys\.path\.insert\(0, .*\)/,`sys.path.insert(0, ${JSON.stringify(sdkDir)})`))
 execFileSync(process.env.EAC_TEST_PYTHON||'python',['-B',file],{cwd:root,stdio:'inherit',timeout:12000})
 const score=await run({action:'import',path:'灯下.eamusic'});assert.equal(score.tracks.length,5)
 const data={action:'finish',id:score.id,revision:score.revision}
 const r=await run(data);assert.equal(r.status,'done');assert.equal(r.current,true);assert.deepEqual(r.files.map(f=>extname(f)),['.eamusic','.mid','.lrc','.txt']);assert.equal(w.jobs.size,0);assert.equal(w.library.cache,undefined)
 for(const f of r.files)assert(statSync(f).size>0)
 assert.equal((await importScore(r.files[0])).tracks[4].instrument,'salamander')
 const r2=await run(data);assert.notEqual(r2.path,r.path);await assert.rejects(run({...data,formats:['wav']}),/非音频/)
 await run({action:'snapshot',id:score.id,revision:1});await assert.rejects(run(data),/冲突/)
})
test('v3 draft wrapper including separate drum events; preserve original files, no fabricated vocal delivery',async t=>{
 const root=sandbox(t),w=new Workspace(root);const p=create({title:'测试',kinds:['keys']});const draft={project:p,drums:[{bar:1,beat:1.5,key:38,velocity:75}]};const file=join(root,'draft.json');writeFileSync(file,JSON.stringify(draft))
 const result=await w.run('A',{action:'import',path:file});assert.equal(result.tracks[1].notes,1);const row=await w.run('A',{action:'read',track:'drums'});assert.equal(row.notes[0].start,2640)
 const finish=await w.run('A',{action:'finish',id:result.id,revision:result.revision});assert.equal(finish.skipped.length,2);assert.equal(finish.files.length,2);assert.equal(readFileSync(file,'utf8'),JSON.stringify(draft))
})
test('bounded tool responses stay parseable; SF2 preset and settings validation',async()=>{
 const rows=Array.from({length:100},(_,i)=>({id:String(i),name:'x'.repeat(100),kinds:['keys'],presets:[{bank:0,program:45,name:'fiddle'}]}))
 const data=listing({instruments:rows},{query:'fiddle',limit:30});assert.equal(data.total,100);const text=compact(data,2000);assert(text.length<=2000);const result=JSON.parse(text);assert(result.truncated);assert.equal(result.next,result.items.length)
 assert.throws(()=>settingsRecord({...defaults(),context:'x'.repeat(4001)}));assert.throws(()=>settingsRecord({...defaults(),formats:['mp3']}));assert.throws(()=>settingsRecord({...defaults(),roots:['../']}));assert.throws(()=>settingsRecord({...defaults(),defaults:{keys:'sf2-0123456789abcdef'},presets:{keys:{bank:-1,program:0}}}))
})
test('unbound studio: actual short audition path, no project/session writes',async t=>{
 const root=sandbox(t),lib=new Library(root,()=>({...defaults(),includeDefaults:false})),out=await lib.sample({id:'builtin'},signal)
 assert.equal(out.analysis.silent,false);assert.equal(Buffer.from(out.chunk,'base64').subarray(0,4).toString(),'RIFF');assert.equal(existsSync(join(root,'作品')),false)
})
