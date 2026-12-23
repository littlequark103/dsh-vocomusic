import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {checkMusicVoice,resizeMusicVoice} from './editor/voice-data.js'
import {Workspace} from './workspace.js'
import {importScore} from './formats/index.js'
import {mergeScore} from './sync.js'
import {musicPlaybackState} from './shell/desk.js'

const n={duration:480,lyric:'你',phonemes:[{symbol:'zh/n',ticks:39},{symbol:'zh/i',ticks:441}],vocalCurves:{gain:[[0,-5],[240,0],[480,-3]],velocity:[[0,1.2]],gender:[[0,.5]],breathiness:[[0,6]],voicing:[[0,-5]]}}
function fixture(t){
  const root=mkdtempSync(join(tmpdir(),'eac-voice8-'))
  t.after(()=>{assert.equal(dirname(root),resolve(tmpdir()));assert.ok(root.startsWith(join(tmpdir(),'eac-voice8-')));rmSync(root,{recursive:true,force:true})})
  const w=new Workspace(root),sid='testvoice'
  return (data,ui=false)=>w.run(sid,structuredClone(data),{ui})
}
const newScore={action:'create',title:'声乐回归',bars:2,bpm:120,kinds:['vocal'],ops:[{op:'write',track:'vocal',notes:[[0,480,65,85,'你'],[480,240,66,85,'-'],[960,480,62,96,'银'],[1440,480,66,83,'行']]}]}

test('voice data guards, relative duration rescaling and colliding anchors',()=>{
  assert.equal(checkMusicVoice(n,'vocal'),7)
  assert.throws(()=>checkMusicVoice(n,'keys'))
  for(const patch of [{duration:20},{lyric:'-'},{phonemes:[]},{phonemes:[{symbol:'bad',ticks:480}]},{vocalCurves:{bad:[[0,1]]}},{vocalCurves:{velocity:[[0,0]]}},{vocalCurves:{gain:[[0,1],[0,2]]}},{vocalCurves:{gain:[[481,0]]}}])assert.throws(()=>checkMusicVoice({...n,...patch},'vocal'))
  for(const duration of [2,3,20,125,1999]){
    const v=structuredClone(n);resizeMusicVoice(v,480,duration);v.duration=duration;checkMusicVoice(v,'vocal')
    assert.equal(v.vocalCurves.gain.at(-1)[0],duration);assert.equal(v.phonemes[1].ticks+v.phonemes[0].ticks,duration)
  }
  assert.throws(()=>resizeMusicVoice(structuredClone(n),480,1))
})

test('owner edits survive save, EAMUSIC and event round trips, forced merge conflict, lock and undo',async t=>{
  const run=fixture(t),{id}=await run(newScore),{project}=await run({action:'status'},true),base=structuredClone(project)
  Object.assign(project.tracks[0].notes[0],n)
  const saved=await run({action:'save',project,id,revision:1},true)
  assert.deepEqual(saved.project.tracks[0].notes[0].manualFields,['phonemes','vocalCurves'])
  const next=structuredClone(base);next.tracks[0].notes[0].lyric='他'
  assert.ok(mergeScore(base,saved.project,next).conflicts.length)
  const result=await run({action:'finish',id,revision:2,formats:['eamusic','json','mid','svip3']})
  assert.equal(result.status,'done',JSON.stringify(result.errors));assert.ok(result.warnings.some(x=>x.includes('逐音素')))
  for(const path of result.files.slice(0,2)){
    const reloaded=await importScore(path);assert.deepEqual(reloaded.tracks[0].notes[0].phonemes,n.phonemes);assert.deepEqual(reloaded.tracks[0].notes[0].vocalCurves,n.vocalCurves)
  }
  const value=saved.project;value.tracks[0].notes[0].locked=true
  await run({action:'save',id,revision:2,project:value},true)
  value.tracks[0].notes[0].vocalCurves.gain[0][1]=-12
  await assert.rejects(run({action:'save',id,revision:3,project:value},true),/解锁/)
  await run({action:'restore',id,revision:3,from:1},true)
  assert.equal((await run({action:'read',track:'vocal'})).notes[0].phonemes,undefined)
})

test('one transport tracks only selected source including paused and unbuffered cue',()=>{
  const live={playing:false,enabled:false,duration:35,position:1},files=[{path:'mix',revision:2,ready:true,scope:'full',duration:35},{path:'other',revision:1,duration:11}]
  const s={source:'mix',transportMode:'file',cueFile:'other',cueSeconds:4,time:8,duration:35}
  assert.equal(musicPlaybackState(s,live,files,2,true).position,4)
  assert.equal(musicPlaybackState({...s,playing:true},live,files,2,true).position,8)
  assert.equal(musicPlaybackState({...s,transportMode:'live'},live,files,2,false).file,false)
  assert.equal(musicPlaybackState(s,{...live,playing:true},files,2,true).file,false)
})

test('actual dictionary lookup from UI and tool, contextual page, manual A2 render from persisted project',{skip:process.env.EAC_A2_TEST!=='1',timeout:180000},async t=>{
  const run=fixture(t),{id}=await run(newScore),{project}=await run({action:'status'},true)
  const track=project.tracks[0]
  const info=await run({action:'phonemes',track:track.id,draft:track,id,revision:1},true)
  assert.deepEqual(info.notes[0].phonemes,n.phonemes);assert.equal(info.supportsVariance,true)
  const dictionary=await run({action:'phonemes',track:track.id,draft:{voice:'beike-0.6.0',role:'natural',notes:[]},id,revision:1},true)
  assert(dictionary.symbols.length>0);assert.equal(dictionary.supportsVariance,false)
  assert.equal((await run({action:'phonemes',track:'vocal',offset:3,limit:1})).notes[0].pinyin,'hang')
  assert.equal((await run({action:'phonemes',track:'vocal',offset:1,limit:1})).notes[0].error,undefined)
  Object.assign(track.notes[0],structuredClone(n));track.notes[0].bend=[[0,-45],[150,25],[480,0]]
  await run({action:'save',id,revision:1,project},true)
  const job=await run({action:'render',vocalMode:'a2',id,revision:2,format:'wav',wait:true,analysis:true})
  assert.equal(job.status,'done',job.error);assert.equal(job.analysis.silent,false);assert.equal(job.analysis.duration,4)
  assert.ok(job.result.notices.some(x=>x.voice==='qixuan-2.7.0'))
})
