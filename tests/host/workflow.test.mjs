import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync,existsSync,copyFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,dirname,resolve} from 'node:path'
import {toolsFor} from './index.js'
import {Workspace} from './workspace.js'
import {ff} from './render/audio.js'
import {projectArgs} from './tool-args.js'

function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'vm-end2end-')),sid='local-case'
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert.ok(root.startsWith(join(tmpdir(),'vm-end2end-')));rmSync(root,{recursive:true,force:true,maxRetries:3})})
  const w=new Workspace(root),tools=toolsFor((_,a)=>w.run(sid,a))
  async function ask(name,action,args={}){
    const t=tools.find(t=>t.name==='music_'+name)
    const raw=await t.execute({action,...args},{agent:{}})
    return raw.startsWith('{')?JSON.parse(raw):raw
  }
  return {root,w,sid,ask}
}

test('agent declarations are small, action-specific and null tolerant; legacy placeholders cannot leak into score export',async t=>{
  const tools=toolsFor(()=>{})
  assert.equal(tools.length,9)
  assert.ok(tools.some(tool=>tool.name==='music_run'))
  const actions=tools.flatMap(t=>t.parameters.properties.action.enum)
  assert.equal(actions.length,new Set(actions).size)
  for(const tool of tools){
    assert.deepEqual(tool.parameters.required,['action']);assert.ok(Object.keys(tool.parameters.properties).length<=14)
    assert.ok(Object.values(tool.parameters.properties).every(x=>x.type))
  }
  const {ask,w}=fixture(t)
  const params=await ask('knowledge','parameters',{query:'prepareCover'})
  assert.ok(params.items[0].parameters['options.vocalPath'])
  assert.match(await ask('study','guide',{bank:0,comparePath:'',deep:false,duration:0,focus:'',history:false,id:'',keys:[60],kind:'vocal',limit:10,maxFiles:1,notes:1,offset:0,offsetA:0,path:'',program:0,queries:['洛天依'],query:'洛天依',range:[0,480],refresh:false,source:'',stepTicks:480,topic:'cover',track:''}),/翻唱/)
  assert.ok(!existsSync(w.index()))
  assert.deepEqual(projectArgs({action:'export',id:'x',revision:1,format:'svip3',analysis:false,backingPath:'a.wav',bitDepth:24,duration:204,exactSeconds:0,mode:'mix',range:[0,480],tracks:['洛天依'],vocalMode:'a2',wait:true}),{action:'export',id:'x',revision:1,format:'svip3',backingPath:'a.wav',wait:true})
  assert.deepEqual(projectArgs({action:'export',range:[0,960],tracks:['a']}),{action:'export',range:[0,960],tracks:['a']})
  await assert.rejects(ask('vocal','express',{options:{revision:2}}),/不允许/)
  await assert.rejects(ask('compose','edit',{options:{validateOnly:true}}),/不支持/)
  await assert.rejects(ask('analyze','prepareCover',{options:{allowMixed:'yes'}}),/类型/)
  await assert.rejects(ask('project','importAudio',{path:'bad.wav',role:'reference',options:{mute:false}}),/静音/)
  const p=await ask('compose','create',{title:'只有器乐',ops:[{op:'write',track:'keys',notes:[[0,480,60,80]]}]})
  const partial=await ask('project','finish',{id:p.id,revision:p.revision,formats:['eamusic','svip3']})
  assert.equal(partial.status,'partial');assert.equal(partial.delivery.ready,false)
})

test('transcribe to new revision, no implicit reuse, linked export, diagnostics, undo-safe expression and visualization',{skip:process.platform!=='win32',timeout:120000},async t=>{
  const {ask,root,w,sid}=fixture(t)
  const path=join(root,'原始.wav'),back=join(root,'伴奏.wav')
  function sound(freq,name){
    const buf=Buffer.alloc(44100*2*4)
    for(let i=0;i<44100*4;i++)if(i%22050<16500)buf.writeInt16LE(Math.round(5000*Math.sin(i*2*Math.PI*freq/44100)),2*i)
    writeFileSync(name,buf)
  }
  for(const [name,hz] of [[path,330],[back,160]]){
    sound(hz,name+'.raw');await ff(['-f','s16le','-ar','44100','-ac','1','-i',name+'.raw','-c:a','pcm_s16le',name])
  }
  const seed=await ask('analyze','prepareCover',{title:'本地测试',path,singer:'洛天依',wait:true,options:{vocalPath:path,backingPath:back,lyrics:'[00:00.00]春风吹过\n[00:02.00]春风吹过',bpm:120}})
  assert.equal(seed.status,'done',seed.error)
  const ref={id:seed.id,revision:1,analysisId:seed.result.analysisId}
  const summary=await ask('analyze','analysisSummary',{...ref,options:{detail:'phrases'}})
  assert.equal(summary.summary.hasBacking,true);assert.ok(summary.summary.notes>0)
  const v=await ask('analyze','applyAnalysis',ref),rev={id:seed.id,revision:2}
  assert.equal(v.tracks.length,4);assert.equal(v.tracks.filter(t=>t.mute).length,2)
  assert.ok(v.tracks.find(t=>t.backing));assert.equal(v.tracks.find(t=>t.kind==='vocal').pendingSinger,'洛天依')
  await assert.rejects(ask('analyze','applyAnalysis',{...rev,analysisId:ref.analysisId}),/重新分析/)
  const notes=await ask('compose','read',{...rev,track:'洛天依',lyric:'春风',occurrence:2})
  assert.equal(notes.matches,2);assert.ok(notes.items[0].seconds[0]>1)
  const meta=await ask('compose','read',{...rev,track:'洛天依',detail:'summary'})
  assert.equal(meta.phrases,2);assert.equal(meta.lyrics,8)
  await assert.rejects(ask('output','exportSvip',{...rev,tracks:['ignored'],range:[1,2],vocalMode:'a2'}),/INVALID_ARGUMENT/)
  const draft=await ask('output','exportSvip',rev)
  assert.equal(draft.status,'done',draft.error);assert.equal(draft.result.verification.ok,true);assert.equal(draft.result.backingLinked,true)
  assert.equal(draft.result.vocalSynthesized,false);assert.ok(!('vocalMode' in draft.result))
  const check=await ask('output','verifyExport',{...rev,path:draft.result.path});assert.equal(check.ok,true)
  const img=await ask('analyze','visualize',{...rev,analysisId:ref.analysisId,view:'notes',wait:true,options:{rangeSeconds:[0,3]}})
  assert.equal(img.status,'done',img.error);assert.equal(readFileSync(img.result.path).toString('ascii',1,4),'PNG')
  const query={...rev,action:'analysisImage',jobId:img.jobId}
  await assert.rejects(w.run(sid,query),/过期/);assert.match((await w.run(sid,query,{ui:true})).dataUrl,/^data:image\/png/)
  await assert.rejects(ask('output','job',{jobId:draft.jobId}),/任务已切换/)
  const latestExport=await ask('output','exportSvip',rev)
  assert.equal(latestExport.delivery.current,true)
  const q={...rev,track:'洛天依',lyric:'春风',occurrence:2,options:{expression:{pitchApproach:'subtle',legato:null}}}
  const demo=await ask('vocal','express',{...q,previewOnly:true});assert.ok(demo.changed);assert.equal(demo.written,false)
  const edit=await ask('vocal','express',q);assert.equal(edit.revision,3)
  assert.equal((await ask('output','job',{jobId:latestExport.jobId})).delivery.current,false)
  await assert.rejects(ask('vocal','express',q),/版本冲突/)
  const diff=await ask('project','diff',{id:rev.id,revision:3,options:{from:2,summaryOnly:true}});assert.ok(diff.changedCurves>0)
  const ab=await ask('output','renderChanges',{id:rev.id,revision:3,from:2,wait:true,vocalMode:'guide'});assert.equal(ab.status,'done',ab.error);assert.equal(ab.result.scope,'comparison');assert.ok(ab.result.bStart>0)
  const result=await ask('project','finish',{id:rev.id,revision:3,formats:['svip3','eamusic']});assert.equal(result.verification?.ok,true,JSON.stringify(result.errors))
  const job=await ask('analyze','prepareCover',{path,options:{vocalPath:path}});await ask('output','cancel',{jobId:job.jobId});await w.queue
  assert.equal((await ask('output','job',{jobId:job.jobId})).status,'cancelled')
  assert.equal((await ask('analyze','analysisSummary',{id:job.id,revision:1})).analysisId,null)
})

test('aligned stems, user tempo protection, changed references and playback fingerprints',{skip:process.platform!=='win32',timeout:120000},async t=>{
  const {ask,root}=fixture(t),source=join(root,'full.wav'),voice=join(root,'short.wav')
  const buf=Buffer.alloc(44100*2*2)
  for(let i=0;i<44100*2;i++)buf.writeInt16LE(Math.round(7500*Math.sin(i*2*Math.PI*440/44100)),2*i)
  writeFileSync(source+'.raw',buf)
  for(const [name,duration] of [[source,'2'],[voice,'1.95']])await ff(['-f','s16le','-ar','44100','-ac','1','-i',source+'.raw','-t',duration,'-c:a','pcm_s16le',name])
  const initial=await ask('project','importAudio',{path:source,role:'reference',options:{bpm:96,bars:8}})
  const {id,assetId,trackId}=initial
  const scan=await ask('analyze','prepareCover',{id,assetId,revision:1,wait:true,options:{vocalPath:voice,backingPath:source,bpm:108}})
  assert.equal(scan.status,'done',scan.error);assert.equal(scan.result.summary.timingAdjustments[0].differenceMs,-50)
  const analysisId=scan.result.analysisId
  const added=await ask('analyze','applyAnalysis',{id,revision:1,analysisId,singer:'洛天依'})
  assert.equal(added.bpm,96);assert.equal(added.bars,8)
  const shifted=await ask('project','editAudio',{id,revision:2,track:trackId,assetId,options:{offsetSeconds:.1}})
  const reject=await ask('analyze','prepareCover',{id,revision:shifted.revision,assetId,wait:true,options:{vocalPath:voice}})
  assert.equal(reject.status,'failed');assert.match(reject.error,/零起/)
  const replace=await ask('project','replaceAudio',{id,revision:3,path:voice,assetId})
  const latest=await ask('analyze','analysisSummary',{id,revision:replace.revision});assert.equal(latest.analysisId,null)
  const previous=await ask('analyze','analysisSummary',{id,revision:replace.revision,analysisId});assert.equal(previous.sourceCurrent,false)
  const media=await ask('project','listAssets',{id,revision:4})
  const old=media.items.find(x=>x.role==='backing');copyFileSync(voice,old.path)
  const bad=await ask('output','render',{id,revision:4,vocalMode:'guide',wait:true})
  assert.equal(bad.status,'failed');assert.match(bad.error,/素材|原件|音频/)
  const score=await ask('output','exportSvip',{id,revision:4})
  assert.equal(score.status,'failed');assert.match(score.error,/素材/)
})
