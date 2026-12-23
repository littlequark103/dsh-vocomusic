import {test} from 'node:test'
import check from 'node:assert/strict'
import {mkdtempSync,rmSync,existsSync,statSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {apply} from './index.js'
import {Workspace} from './workspace.js'
import {listen} from './bridge.js'
import {createMusicChannel} from './shell/state.js'
const testSession='session-abcb0454-11a1-4e0d-bca6-903284d5c26d'
const signal=new AbortController().signal
const words='你把灯留在门外', pitches=[62,65,69,67,65,64,62]
const tune=[...words].map((char,i)=>[120+i*480,i===4?360:300,pitches[i],88,char])
const demo={action:'create',title:'门外 · 验收',bpm:112,bars:4,kinds:['vocal','keys','bass','drums'],ops:[{op:'write',track:'主唱',notes:tune},{op:'write',track:'电钢琴',notes:[[0,960,57,73],[0,960,62,81],[0,960,65,78],[1120,720,60,73],[1120,720,64,68]],repeat:4,step:1920},{op:'write',track:'贝斯',notes:[[0,640,38,100],[960,480,45,86],[1600,240,48,89]],repeat:4,step:1920},{op:'write',track:'鼓组',notes:[[0,120,36,98],[480,120,38,91],[800,120,42,64],[960,120,36,91],[1440,120,38,92]],repeat:4,step:1920}]}
function fixture(t){const temp=mkdtempSync(join(tmpdir(),'eac-music-v3-'));t.after(()=>{check.equal(dirname(temp),resolve(tmpdir()));check.ok(temp.startsWith(join(tmpdir(),'eac-music-v3-')));rmSync(temp,{recursive:true,force:true})});return temp}
test('plugin API: selected session only, tool flow, manual-save, conflicts, fork and re-open',async t=>{
 const dir=fixture(t),records=new Map(),agents=new Map(),agent={id:testSession,session:{}},other={id:'other',session:{}};agents.set(testSession,agent);agents.set(other.id,other)
 let rpc,registry,dispose
 const ctx={systemPrompt:{section(){},context(){}},connection:{rpc:{handle:(ch,handler)=>{check.equal(ch,'/eac-music');rpc=handler}}},agents,storageDomain:{open:async()=>({table:()=>({get:id=>records.get(id),put:(id,v)=>records.set(id,v),delete:id=>records.delete(id)}),close:async()=>{}})},workingDirectory:{host:()=>undefined,get:()=>dir},tools:{include:r=>registry=r},effect:fn=>dispose=fn()}
 await apply(ctx)
 const ask=(data,sid=testSession,kind='owner')=>rpc('run',{sessionId:sid,data},signal,{principal:{kind},signal})
 const ui=async data=>{const r=await ask(data);if(!r.ok)throw Error(r.error.message);return r.value}
 check.deepEqual(await ui({action:'status'}),{enabled:false});check.equal(registry.getAll(agent).length,0);check.equal((await ask({action:'toggle',enabled:true},testSession,'guest')).ok,false);check.equal((await ask({action:'create'})).ok,false)
 check.equal((await ui({action:'toggle',enabled:true})).enabled,true);check.equal(registry.getAll(agent).length,9);check.ok(registry.get('music_run',agent));check.equal(registry.getAll(other).length,0);check.equal(registry.getAll({...agent}).length,0)
 const exec=async(name,data)=>{const r=await registry.get('music_'+name,agent).execute(data,{agent,signal});return JSON.parse(r)}
 const made=await exec('project',demo);check.equal(made.revision,1);check.equal(made.tracks[0].notes,7)
 const status=await ui({action:'status'}),p=status.project;p.tracks[0].notes[0].duration=200
 const v2=await ui({action:'save',project:p,id:p.id,revision:1,label:'手调'});check.equal(v2.revision,2)
 const note=(await exec('project',{action:'read',track:'主唱'})).notes[0];check.equal(note.duration,200);check.equal(note.hand,true);check.ok(!note.locked);check.ok(note.manualFields.includes('duration'))
 await check.rejects(exec('project',{action:'edit',id:p.id,revision:1,ops:[{op:'project',set:{bpm:109}}]}),/版本冲突/)
 const edited=await exec('project',{action:'edit',id:p.id,revision:2,ops:[{op:'patch',track:'主唱',notes:[[note.id,{key:60}]]},{op:'track',track:'鼓组',set:{gain:-3}}]})
 check.equal(edited.revision,3);check.ok(edited.notices.length)
 const changed=(await exec('project',{action:'read',track:'主唱'})).notes[0];check.equal(changed.key,60);check.equal(changed.duration,200);check.equal(changed.hand,true)
 await check.rejects(ui({action:'save',project:p,id:p.id,revision:2}),/冲突/)
 const diff=await exec('project',{action:'diff',from:1});check.equal(diff.changed.length,2)
 const report=await exec('study',{action:'review'});check.ok(report.summary)
 const audio=await exec('output',{action:'render',id:p.id,revision:3,wait:true,stems:true});check.equal(audio.status,'done',audio.error);check.ok(!audio.analysis.silent);check.equal(audio.result.files.length,5)
 const chunk=await ui({action:'chunk',path:audio.result.path,offset:0});check.ok(chunk.size>10000);check.equal(Buffer.from(chunk.chunk,'base64').subarray(0,4).toString(),'RIFF')
 check.equal(audio.delivery.scope,'guidePreview');check.equal(audio.delivery.vocalSynthesized,false)
 check.equal((await exec('output',{action:'handoff',id:p.id,revision:3,wait:true})).status,'failed')
 const handoff=await exec('output',{action:'handoff',id:p.id,revision:3,wait:true,options:{allowGuide:true},path:audio.result.path});check.equal(handoff.status,'done',handoff.error);check.equal(handoff.result.files.length,4);check.equal(handoff.result.notices[0].audio,audio.result.path)
 const before={...process.env};try{
   process.env.EAC_MUSIC_AUDIO_MODEL='stub';process.env.EAC_MUSIC_AUDIO_PORT='54321'
   const result=await listen(audio.result.path,{duration:1},dir,async(url,opts)=>{check.equal(url,'http://127.0.0.1:54321/v1/chat/completions');const data=JSON.parse(opts.body).messages[1].content[1].input_audio;check.equal(data.format,'wav');check.ok(data.data.length>100000);return {ok:true,json:async()=>({choices:[{message:{content:'transport-test'}}]})}})
   check.equal(result.assessment,'transport-test')
 }finally{for(const k of ['EAC_MUSIC_AUDIO_MODEL','EAC_MUSIC_AUDIO_PORT']){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k]}}
 for(const format of ['mid','svip3','eamusic','json','musicxml','txt','lrc','flac','mp3']){const out=await exec('output',{action:'export',format,id:p.id,revision:3,wait:true});check.equal(out.status,'done',out.error);check.ok(statSync(out.result.path).size>0)}
 console.log('Tool flow PASS · v3 4 tracks + 9 formats',audio.analysis.duration,'s',audio.analysis.lufs,'LUFS')
 await dispose();await apply(ctx);check.equal(registry.getAll(agent).length,9);check.equal((await ui({action:'status'})).project.revision,3)
 await ui({action:'toggle',enabled:false});check.equal(registry.getAll(agent).length,0);check.equal((await ask({action:'get'})).ok,false);await dispose()
})
test('shared project, separate session bindings, revision preservation, input boundaries',async t=>{
 const dir=fixture(t),w=new Workspace(dir),a=data=>w.run('A',data),b=data=>w.run('B',data)
 const first=await a(demo);check.equal((await b({action:'get'})).project,null);await b({action:'open',id:first.id});const rev={id:first.id,revision:1};await a({action:'edit',...rev,ops:[{op:'project',set:{bpm:115}}]});await check.rejects(b({action:'edit',...rev,ops:[]}),/冲突/)
 const m=await b({action:'export',id:first.id,revision:2,format:'eamusic',wait:true});const next=await a({action:'import',path:m.result.path});check.notEqual(next.id,first.id);check.equal((await b({action:'get'})).id,first.id)
 check.throws(()=>w.local('../other'),/工作区/);await check.rejects(b({action:'open',id:'../bad'}),/编号/);check.ok(existsSync(first.file))
})
test('studio draft: explicit save, leave while saving, automatic save, concurrent manual revisions and rescue',async t=>{
 const w=new Workspace(fixture(t)),sid=testSession,run=data=>w.run(sid,structuredClone(data),{ui:true});await run(demo)
 const channel=createMusicChannel(sid,(actual,data)=>{check.equal(actual,sid);return run(data)},zh=>zh)
 await channel.sync();channel.edit('first',p=>p.bpm=115);const explicit=channel.flush()
 channel.edit('changed during save',p=>p.bpm=117);await Promise.all([explicit,channel.flush()]);check.equal(channel.snapshot().dirty,false);check.equal((await run({action:'status'})).project.bpm,117)
 const unsub=channel.subscribe(()=>{});channel.edit('leave before debounce',p=>p.bpm=119);unsub();await channel.flush();check.equal((await run({action:'status'})).project.bpm,119)
 channel.edit('timed save',p=>p.bpm=122);await new Promise(resolve=>setTimeout(resolve,760));const persisted=await run({action:'status'});check.equal(persisted.project.bpm,122)
 channel.edit('concurrent draft',p=>p.bpm=123);await run({action:'edit',id:persisted.id,revision:persisted.revision,ops:[{op:'project',set:{bpm:124}}]})
 await check.rejects(channel.flush(),/冲突/);check.equal(channel.snapshot().project.bpm,123);check.equal((await run({action:'status'})).project.bpm,124);await channel.reset(true);check.notEqual(channel.snapshot().project.id,persisted.id);check.equal(channel.snapshot().project.bpm,123);channel.dispose()
})
