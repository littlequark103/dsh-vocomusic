import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {syncBuiltinESMExports} from 'node:module'
import {tmpdir} from 'node:os'
import {join,dirname,basename} from 'node:path'

// Isolated test process: simulate no D: only at shared-root discovery. Never
// edit the profile or temporarily rename a user's real library for these tests.
const exists=fs.existsSync
try{
  fs.existsSync=path=>!/^d:[\\/]?$/i.test(String(path))&&exists(path)
  syncBuiltinESMExports()
  await import('./local-install.js')
}finally{fs.existsSync=exists;syncBuiltinESMExports()}
const {bundledVoices,bundledSeparation,sharedRoot,initialPaths,activatePaths}=await import('./local-install.js')
const {voiceResources,voiceEnvironment}=await import('./a2/host.js')
const {modelDirectories,models,chooseModel,modelFile}=await import('./perception/host.js')
const {openResources}=await import('./resources.js')
const {vocalInfo,external}=await import('./render/instruments.js')
const id='qixuan-2.7.0',vocoder='pc_nsf_hifigan_44.1k_hop512_128bin_2025.02.onnx'
const model=join(bundledSeparation,'model_bs_roformer_ep_317_sdr_12.9755.ckpt')
const windows=process.platform==='win32'&&process.arch==='x64'
const configure=(models='',banks=[])=>activatePaths({paths:{...initialPaths,a2:'',models},banks})
function fixture(t){
  configure()
  const parent=fs.realpathSync(tmpdir()),root=fs.mkdtempSync(join(parent,'voco-no-drive-'))
  t.after(()=>{
    activatePaths()
    assert.equal(dirname(fs.realpathSync(root)),parent);assert(basename(root).startsWith('voco-no-drive-'))
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3})
  })
  return root
}
test('no shared drive: resource report uses only bundled Qixuan, without registering a bank',async t=>{
  const root=fixture(t)
  assert.equal(sharedRoot,'')
  const ctx={storageDomain:{open:async()=>({table:()=>({get:()=>({revision:1,paths:{},banks:[],wishes:[],externalDefaults:true})}),close(){}})}}
  const resources=await openResources(ctx,()=>{});t.after(()=>resources.close())
  const r=await resources.handle(root,{action:'resources'})
  assert.deepEqual(r.banks,[]);assert.equal(r.defaults.models,bundledVoices)
  assert.deepEqual(r.voiceResources.map(v=>v.id),[id]);assert.deepEqual(r.sharedIssues,[])
  const b=r.voiceResources[0]
  assert.equal(b.source,'bundled');assert.equal(b.bank,join(bundledVoices,id));assert.deepEqual(b.absent,[])
  assert.equal(b.vocoderSource,'bundled');assert.equal(b.vocoder,join(bundledVoices,'vocoder',vocoder));assert(b.vocoderFound)
  assert.deepEqual(fs.readdirSync(root),[])
})
test('automatic fallback rejects damaged files; explicit registration never swaps singers',async t=>{
  const root=fixture(t),folder=join(root,id)
  fs.mkdirSync(folder);fs.writeFileSync(join(folder,'dsconfig.yaml'),'bad')
  fs.mkdirSync(join(root,'vocoder'));fs.writeFileSync(join(root,'vocoder',vocoder),'bad')
  configure(root)
  const [auto]=await voiceResources()
  assert.equal(auto.source,'bundled');assert.equal(auto.vocoderSource,'bundled');assert(auto.vocoderFound)
  configure(root,[{id,status:'supported',path:folder}])
  const [pinned]=await voiceResources()
  assert.equal(pinned.source,'registered');assert.equal(pinned.bank,folder);assert(pinned.absent.length)
  if(windows)await assert.rejects(vocalInfo({voice:id,notes:[]}),/缺少文件/)
})
test('registered bank and external vocoder are independent; a changed external vocoder loses priority',async t=>{
  const root=fixture(t),file=join(root,'vocoder',vocoder)
  fs.mkdirSync(dirname(file));fs.copyFileSync(join(bundledVoices,'vocoder',vocoder),file)
  configure(root,[{id,status:'supported',path:join(bundledVoices,id)}])
  const [a]=await voiceResources()
  assert.equal(a.source,'registered');assert.equal(a.vocoderSource,'external');assert.equal(a.vocoder,file)
  const fd=fs.openSync(file,'r+')
  try{const v=Buffer.alloc(1);fs.readSync(fd,v,0,1,80);v[0]^=1;fs.writeSync(fd,v,0,1,80)}finally{fs.closeSync(fd)}
  const [b]=await voiceResources()
  assert.equal(b.source,'registered');assert.equal(b.vocoderSource,'bundled');assert(b.vocoderFound)
})
test('only the pinned bundled checkpoint is selectable; invalid explicit choices never fall back',async t=>{
  const root=fixture(t),w={root,local:()=>assert.fail('outside approved model directories')}
  const [dir,internal]=modelDirectories(w);assert.equal(internal,bundledSeparation)
  fs.mkdirSync(dir,{recursive:true});const bad=join(dir,'custom.ckpt');fs.writeFileSync(bad,'bad')
  assert.equal(modelFile(w,model),model)
  assert.throws(()=>modelFile(w,join(internal,'custom.ckpt')),/未登记/)
  await assert.rejects(chooseModel(w,{modelPath:bad}),/未适配/)
  if(windows){
    const available=(await models(w,undefined,{device:'cpu'})).filter(m=>m.available)
    assert.equal(available.length,1);assert.equal(available[0].path,model);assert.equal(available[0].source,'bundled')
    assert.equal(await chooseModel(w,{device:'cpu'}),model)
  }
})
test('no D: deep CPU separation, real A2 phonemes and audio from packaged weights',{
  skip:!windows||process.env.EAC_A2_TEST!=='1',timeout:120000
},async t=>{
  const root=fixture(t),signal=AbortSignal.timeout(110000)
  const env=await voiceEnvironment({deep:true,signal});assert(env.verified,env.error)
  assert.deepEqual(env.banks.map(x=>x.id),[id]);assert.equal(env.banks[0].source,'bundled')
  const track={id:'voice',voice:id,kind:'vocal',notes:[{id:'a',start:0,duration:480,lyric:'你',key:65,velocity:96}]}
  const info=await vocalInfo(track,signal);assert.equal(info.notes[0].pinyin,'ni')
  const notices=[]
  const wav=fs.readFileSync(await external({bpm:120,bars:1,tempo:[],beats:4},track,'a2',null,{tmp:root,signal,notices}))
  assert.equal(notices[0].voice,id);assert.equal(wav.readUInt32LE(24),48000)
  assert(wav.indexOf('data')>=0);assert(wav.subarray(wav.indexOf('data')+8).some(x=>x!==0))
  const list=await models({root},signal,{device:'cpu',deep:true,refresh:true})
  assert.equal(list.length,1);assert.equal(list[0].path,model);assert(list[0].inferenceTested,list[0].message)
})
