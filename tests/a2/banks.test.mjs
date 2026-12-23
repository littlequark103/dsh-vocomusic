import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {basename,dirname,join,resolve} from 'node:path'
import {access,cp,link,mkdir,mkdtemp,open,readFile,realpath,rm,symlink,writeFile} from 'node:fs/promises'
import {inspectBank} from './banks.js'

async function temp(t){
  const base=await realpath(tmpdir()),root=await mkdtemp(join(base,'voco-bank-'))
  t.after(async()=>{
    assert.equal(dirname(await realpath(root)),base);assert(basename(root).startsWith('voco-bank-'))
    await rm(root,{recursive:true,force:true,maxRetries:3})
  })
  return root
}
// Synthetic ONNX ModelProto with one Identity node; used only as inert test data.
function field(id,bytes){return [id*8+2,bytes.length,...bytes]}
const model=Buffer.from([8,8,...field(7,[
  ...field(1,[...field(1,[120]),...field(2,[121]),...field(4,Buffer.from('Identity'))]),
  ...field(2,[103]),...field(11,field(1,[120])),...field(12,field(1,[121]))
]),...field(8,[16,13])])
const config='acoustic: "model.onnx"\nphonemes: phonemes.json\nsample_rate: 44100\nhop_size: 512\n'
async function fixture(root){
  await mkdir(root)
  await writeFile(join(root,'dsconfig.yaml'),config)
  await writeFile(join(root,'phonemes.json'),'{"SP": 0, "a": 1}')
  await writeFile(join(root,'model.onnx'),model)
}

test('unadapted DiffSinger is only a local wish, independent of folder name, without running scripts',async t=>{
  const base=await temp(t),root=join(base,'qixuan-2.7.0')
  await fixture(root)
  const marker=join(base,'must-not-exist')
  await writeFile(join(root,'index.js'),`require('node:fs').writeFileSync(${JSON.stringify(marker)},'executed')`)
  await writeFile(join(root,'__init__.py'),`open(${JSON.stringify(marker)},'w').close()`)
  const item=await inspectBank(root)
  assert.equal(item.status,'pending');assert.match(item.id,/^pending-[a-z0-9]{16}$/)
  assert.equal(item.path,root);assert.match(item.detail,/不能试唱/)
  assert.deepEqual(await inspectBank(root),item)
  await assert.rejects(access(marker),{code:'ENOENT'})
  await writeFile(join(root,'character.txt'),'name=deepseek贝壳\nversion=v0.6.0')
  await assert.rejects(inspectBank(root),/已知声库配置/)
})

test('reject invalid locations, missing references, malformed tables, truncated models and unsafe YAML',async t=>{
  const base=await temp(t),root=join(base,'声库 A')
  await fixture(root)
  for(const input of ['','relative','//server/share/foo','\\\\?\\C:\\folder',base,join(root,'model.onnx'),root+ '/../声库 A'])await assert.rejects(inspectBank(input))
  await writeFile(join(base,'model.onnx'),model)
  for(const change of ['../model.onnx','..\\model.onnx','absent.onnx','/model.onnx','D:/model.onnx','model.onnx:stream','run.py']){
    await writeFile(join(root,'dsconfig.yaml'),config.replace('model.onnx',change));await assert.rejects(inspectBank(root))
  }
  for(const text of ['','acoustic: model.onnx',config+'acoustic: model.onnx',config+'languages: missing.json',config+'value: !!python/object:bad',config+' '.repeat(262144)]){
    await writeFile(join(root,'dsconfig.yaml'),text);await assert.rejects(inspectBank(root))
  }
  await writeFile(join(root,'dsconfig.yaml'),config)
  for(const broken of [Buffer.alloc(0),Buffer.alloc(4096),model.subarray(0,model.length-1),Buffer.from('not an ONNX model')]){
    await writeFile(join(root,'model.onnx'),broken);await assert.rejects(inspectBank(root))
  }
  await writeFile(join(root,'model.onnx'),model)
  for(const text of ['{}','[','null','"foo"']){
    await writeFile(join(root,'phonemes.json'),text);await assert.rejects(inspectBank(root))
  }
})

test('reject links at bank, parent and nested paths, including file hard links',async t=>{
  const base=await temp(t),root=join(base,'actual'),alias=join(base,'alias'),outside=join(base,'outside')
  await fixture(root);await mkdir(outside);await fixture(join(outside,'nested'))
  await symlink(outside,alias,'junction')
  await assert.rejects(inspectBank(alias),/链接/)
  await assert.rejects(inspectBank(join(alias,'nested')),/链接/)
  await symlink(outside,join(root,'linked'),'junction')
  await assert.rejects(inspectBank(root),/链接/)
  await link(join(root,'model.onnx'),join(outside,'nested','extra.onnx'))
  await assert.rejects(inspectBank(join(outside,'nested')),/普通文件/)
})

// Explicit opt-in: tests copy one original bank at a time and mutate only the isolated copy.
const models=process.env.VOCOMUSIC_TEST_MODELS
for(const id of ['qixuan-2.7.0','beike-0.6.0'])test('full fingerprint, renamed folder and damaged copy: '+id,{skip:!models,timeout:120000},async t=>{
  const base=await temp(t),root=join(base,'重命名的声库'),source=resolve(models,id)
  const item=await inspectBank(source);assert.equal(item.id,id);assert.equal(item.status,'supported')
  await cp(source,root,{recursive:true,force:false,errorOnExist:true})
  assert.deepEqual(await inspectBank(root),{...item,path:root})
  const modelName=id.startsWith('qixuan')?'0101_qixuan_muon1_acoustic.qixuan.onnx':'acoustic.onnx'
  const handle=await open(join(root,modelName),'r+')
  try{
    const byte=Buffer.alloc(1);await handle.read(byte,0,1,64);byte[0]^=1;await handle.write(byte,0,1,64)
  }finally{await handle.close()}
  await assert.rejects(inspectBank(root),/指纹校验失败/)
  const notice=id.startsWith('qixuan')?'Terms_of_Use.zh-CN.pdf':'README.md'
  await writeFile(join(root,notice),'');await assert.rejects(inspectBank(root),/缺少文件|为空/)
  assert((await readFile(join(source,notice))).length>0)
})
