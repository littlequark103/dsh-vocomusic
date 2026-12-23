import {test} from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,dirname,join,isAbsolute} from 'node:path'
import {bandEnvironment,resolveBandEnvironment,stageBandModels} from './environment.js'

function temporary(t){
  const parent=fs.realpathSync.native(tmpdir()),root=fs.mkdtempSync(join(parent,'vm-band-env-'))
  t.after(()=>{
    assert.equal(fs.realpathSync.native(root),root)
    assert.equal(dirname(root),parent)
    assert.match(basename(root),/^vm-band-env-[A-Za-z0-9]+$/)
    fs.rmSync(root,{recursive:true})
  })
  return root
}
test('environment calls never run an arbitrary command or trust a caller-provided path',async()=>{
  for(const data of [{op:'register'},{op:'install'},{op:'probe',python:'C:/fake.exe'},{op:'status',weights:'D:/unknown.th'},{op:'adopt',root:'D:/fake'}]){
    await assert.rejects(bandEnvironment(data),/不支持|不接受/)
  }
  const ctrl=new AbortController();ctrl.abort()
  for(const op of ['probe','status'])await assert.rejects(bandEnvironment({op},{signal:ctrl.signal}),{name:'AbortError'})
  await assert.rejects(bandEnvironment({op:'adopt'}),/不支持/)
})
test('model import refuses same-size invalid data and existing directories; no partial publication',t=>{
  const root=temporary(t),target=join(root,'Models'),weights=join(root,'bad.th')
  fs.writeFileSync(weights,'bad');fs.truncateSync(weights,54996327)
  assert.throws(()=>stageBandModels({weights},target),/SHA-256/)
  assert.deepEqual(fs.readdirSync(root),['bad.th'])
  fs.mkdirSync(target);fs.writeFileSync(join(target,'mine'),'untouched')
  assert.throws(()=>stageBandModels({weights},target),/不覆盖/)
  assert.equal(fs.statSync(join(target,'mine')).size,9)
})
test('non-configured hosts get an explicit reason; available hosts can stage a complete read-only pair',async t=>{
  const {basic,sixStem,...info}=await bandEnvironment({op:'status'})
  assert.deepEqual(sixStem,info)
  assert.equal(basic.tested,false);assert.ok(basic.message);assert.equal(basic.source,'bundled')
  assert.ok(basic.python.endsWith(join('a2','runtime','python.exe')))
  assert.ok(basic.onnx.endsWith(join('models','band','nmp.onnx')))
  assert.equal(info.tested,false);assert.ok(info.message);assert.ok(isAbsolute(info.installGuide))
  if(!info.available){assert.throws(resolveBandEnvironment);return}
  assert.deepEqual(info,resolveBandEnvironment())
  assert.equal(info.managed,true);assert.equal(info.python,join(info.root,'.venv','Scripts','python.exe'))
  for(const name of ['weights','onnx'])assert.equal(dirname(info[name]),join(info.root,'Models'))
  const dir=temporary(t),target=join(dir,'Models')
  for(const key of ['python','weights','onnx'])assert.ok(isAbsolute(info[key]))
  stageBandModels(info,target)
  assert.deepEqual(fs.readdirSync(target).sort(),['5c90dfd2-34c22ccb.th','nmp.onnx'])
  const bad=join(dir,'wrong.onnx');fs.writeFileSync(bad,'not a model')
  assert.throws(()=>stageBandModels({...info,onnx:bad},join(dir,'failed')),/SHA-256/)
  assert.deepEqual(fs.readdirSync(dir).sort(),['Models','wrong.onnx'])
})
test('opt-in: execute a real Basic Pitch inference, not just a package lookup',{skip:process.env.VOCO_BAND_PROBE!=='1'},async()=>{
  const info=await bandEnvironment({op:'probe'})
  assert.ok(info.available,info.message);assert.ok(info.tested)
  assert.ok(info.devices.includes('cpu'));assert.equal(info.onnxDevice,'cpu')
  assert.equal(info.versions.demucs,'4.0.1');assert.equal(info.versions.basic_pitch,'0.4.0')
})
