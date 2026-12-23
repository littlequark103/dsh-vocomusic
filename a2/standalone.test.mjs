import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,realpathSync,rmSync,mkdirSync,existsSync} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {voiceEnvironment,runA2} from './host.js'
const root=fileURLToPath(new URL('../',import.meta.url))
const pkg=JSON.parse(readFileSync(join(root,'package.json')))
function temporary(t){
  const base=realpathSync(tmpdir()),dir=mkdtempSync(join(base,'voco-a2-'))
  t.after(()=>{assert.equal(dirname(realpathSync(dir)),base);assert(basename(dir).startsWith('voco-a2-'));rmSync(dir,{recursive:true,force:true})})
  return dir
}
test('release contains portable A2 without singer weights, private settings or old workers',()=>{
  const files=pkg.files.filter(x=>x.startsWith('a2/')&&x!=='a2/runtime'||['render/voice_editor.py','render/instruments.js'].includes(x))
  assert.equal(files.length,11);assert(pkg.files.includes('a2/runtime'))
  assert(!JSON.parse(readFileSync(join(root,'a2/runtime/manifest.json'))).files.some(f=>/\.(onnx|wav|sfz|sf2)$/i.test(f.path)))
  for(const file of files){
    assert(!/\.(onnx|dll|exe|wav|zip|pcm|pdf)$/i.test(file))
    assert.doesNotMatch(readFileSync(join(root,file),'utf8'),/EAC_A2_DIR|EACMusic\/Windows|原型A|cfg_prod\.py|importlib\.util|\/mnt\/d\/|localInstall\.ds2/)
  }
})
test('no fallback to an old setup, even when old paths or environment variables exist',async t=>{
  const dir=temporary(t),privateDir=join(dir,'VocoMusic');mkdirSync(privateDir)
  writeFileSync(join(privateDir,'installation.json'),JSON.stringify({tools:dir,ds2:dir}))
  const result=execFileSync(process.execPath,['--input-type=module','-e',
    "import {voiceEnvironment} from './a2/host.js';console.log(JSON.stringify(await voiceEnvironment()))"],
    {cwd:root,env:{...process.env,LOCALAPPDATA:dir,EAC_A2_DIR:dir},timeout:10000,encoding:'utf8'})
  const state=JSON.parse(result);assert(!state.paths.some(p=>p.startsWith(privateDir)));assert(!existsSync(join(privateDir,'A2')))
  if(process.platform==='win32'){
    assert(state.banks.some(b=>b.id==='qixuan-2.7.0'))
    for(const b of state.banks){
      assert(['external','bundled'].includes(b.source))
      if(b.source==='bundled')assert.equal(b.id,'qixuan-2.7.0')
      assert.equal(b.bank,join(b.source==='external'?'D:/vocomusic/声库':join(root,'models/voices'),b.id))
    }
  }
  if(process.platform==='win32'&&process.arch==='x64'){assert(state.verified,state.error);assert.equal(state.paths[0],join(root,'a2/runtime/python.exe'))}
  await assert.rejects(runA2('unknown'),/未知/)
})
test('standalone runtime imports its own offline stack and both installed model folders',{skip:process.env.EAC_A2_TEST!=='1'},async()=>{
  const info=await voiceEnvironment({deep:true,signal:AbortSignal.timeout(30000)})
  assert(info.verified,info.error);assert.match(info.version,/ONNX Runtime/);assert.equal(info.banks.length,2)
  for(const x of info.banks){assert(x.vocoderFound);assert.deepEqual(x.absent,[]);assert.equal(basename(x.bank),x.id)}
})
