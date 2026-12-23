import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {Workspace} from '../workspace.js'
import {sdkDir} from '../library.js'
import {create,manageTrack} from '../score.js'
import {auditSource} from './audit.js'
import {effectiveDrumMap} from './audit-sfz.js'
import {inspectSfizz,renderSfizz} from './sfizz.js'

const piano='sfz-34d5189412e9edc8',steel='sfz-9225c7bbc0e99b92',bass='sfz-6829da97c98d0ddd'
async function temporary(t){
  const parent=resolve(tmpdir()),dir=await mkdtemp(join(parent,'voco-shared-'))
  t.after(async()=>{
    assert.equal(dirname(dir),parent);assert(dir.startsWith(join(parent,'voco-shared-')))
    await rm(dir,{recursive:true,force:true})
  })
  return dir
}

test('only calibrated new tracks receive starting faders; explicit values and swaps survive',()=>{
  const add=(kind,instrument,gain)=>({op:'addTrack',kind,instrument,gain})
  const p=create({kinds:[],ops:[add('keys',piano),add('guitar',steel),add('bass',bass),add('drums','salamander'),
    add('drums','salamander',0),add('keys',piano,-8),add('guitar','sfz-1122334455667788'),add('drums','builtin')]})
  assert.deepEqual(p.tracks.map(t=>t.gain),[-1,-3,0,4,0,-8,0,0])
  const track=p.tracks[5]
  manageTrack(p,{op:'source',track:track.id,source:{kind:'guitar',instrument:steel}},false,
    {instruments:[{id:steel,available:true,kinds:['guitar']}]})
  assert.equal(track.instrument,steel);assert.equal(track.gain,-8)
})

test('SDK submission distinguishes omitted gain from zero, including pre-calibration resyncs',async t=>{
  const root=await temporary(t)
  const parser=code=>JSON.parse(execFileSync(process.env.EAC_TEST_PYTHON||'python',
    ['-I','-S','-B','-X','utf8',join(sdkDir,'submit.py')],{input:code,encoding:'utf8',timeout:10000}))
  const w=new Workspace(root,undefined,parser),run=(args,opt)=>w.run('sound-check',args,opt)
  const initial=`s=Project('Mix',bars=1,sync_id='mix')\ns.drums('salamander').drums([(0,'kick',88)])\ns.instrument('${piano}',kind='keys',gain=0).note(0,1,64)`
  const extra=`\ns.instrument('${steel}',kind='guitar').note(0,1,60)`
  const first=await run({action:'submit',code:initial})
  const faders=async()=>(await run({action:'get'})).tracks.map(x=>x.gain)
  assert.deepEqual(await faders(),[4,0])
  await run({action:'submit',id:first.id,revision:1,code:initial.replace("'salamander'","'salamander',gain=0")})
  assert.deepEqual(await faders(),[0,0])
  // A pre-upgrade parser emitted zeroes with no omission metadata.
  w.parseScore=code=>{const parsed=parser(code);delete parsed.report.implicitGains;return parsed}
  const {id}=await run({action:'submit',code:initial})
  assert.deepEqual(await faders(),[0,0]);w.parseScore=parser
  const project=(await run({action:'status'},{ui:true})).project
  project.tracks[0].gain=-6
  await run({action:'save',id,revision:1,project},{ui:true})
  const synced=await run({action:'submit',id,revision:2,code:initial+extra})
  assert.equal(synced.status,'synced');assert.deepEqual(await faders(),[-6,0,-3])
})

test('a modified or third-party kit keeps its original SFZ and audit warnings',async t=>{
  const root=await temporary(t),path=join(root,'ALL.sfz'),source={root,path,id:'salamander',format:'sfz'}
  const input='<group> key=46\n<region> sample=one.wav lorand=0.45 hirand=60\n<group> key=64\n<region> sample=two.wav lorand=0.33 hirand=0.66s'
  assert.equal(effectiveDrumMap(input.padEnd(42180)),input.padEnd(42180))
  await writeFile(path,input);for(const n of ['one','two'])await writeFile(join(root,n+'.wav'),'x')
  const lines=[];await inspectSfizz(source,undefined,undefined,lines)
  assert.equal(lines.join('\n'),input)
  assert.equal((await auditSource(source)).warnings.filter(m=>m.includes('hirand=')).length,2)
})

const pack=process.env.VOCOMUSIC_TEST_SOUNDS
test('original shared pack: sfizz and audit agree; open hat and native bell sound without changing GM',
  {skip:!pack||process.platform!=='win32'||process.arch!=='x64'},async t=>{
    const dir=await temporary(t),root=resolve(pack,'采样'),path=join(root,'instruments','drum','ALL.sfz')
    const kit={root,path,id:'salamander',format:'sfz'},original=await readFile(path,'utf8'),lines=[]
    const info=await inspectSfizz(kit,undefined,undefined,lines)
    assert.equal(info.sampleCount,532);assert(info.keys.includes(46));assert(!info.keys.includes(64))
    assert(lines.some(l=>l.endsWith('hihatOpen_OH_P_4.wav lorand=0.45 hirand=0.60')))
    assert(lines.some(l=>l.endsWith('bellchime_F_2.wav lorand=0.33 hirand=0.66')))
    const audit=await auditSource(kit)
    assert.equal(audit.regions,532);assert(!audit.warnings.some(m=>m.includes('hirand=')))
    assert.equal(effectiveDrumMap(original+'\n'),original+'\n')
    for(const [key,velocity] of [[46,44],[64,88]]){
      // The native bell is not a public GM input. Use a raw SFZ source here only.
      const source=key===46?kit:{...kit,id:'native-test'},out=join(dir,`${key}.wav`)
      const options={source,fingerprint:(await inspectSfizz(source)).fingerprint,notes:[[0,key,velocity,.2]],duration:1,out}
      if(key===64)await assert.rejects(renderSfizz({...options,source:kit,fingerprint:info.fingerprint}),/GM/)
      await renderSfizz(options)
      const data=await readFile(out);let peak=0
      for(let i=56;i<data.length;i+=4)peak=Math.max(peak,Math.abs(data.readFloatLE(i)))
      assert(peak>.001&&peak<1)
    }
    assert.equal(await readFile(path,'utf8'),original)
  })
