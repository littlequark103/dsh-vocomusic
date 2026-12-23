import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,mkdir,symlink,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join,dirname,basename,parse} from 'node:path'
import {catalog} from './catalog.js'

async function fixture(t){
  const parent=resolve(tmpdir()),folder=await mkdtemp(join(parent,'eac-catalog-'))
  t.after(async()=>{
    assert.equal(dirname(folder),parent);assert.match(basename(folder),/^eac-catalog-[\w-]+$/)
    await rm(folder,{force:true,recursive:true})
  })
  return folder
}
const scan=(root,extra={})=>catalog(root,{includeDefaults:false,roots:[root],...extra})
const scanned=c=>c.instruments.filter(x=>x.root)

test('only fixed adapters can be active before adding any local maps',async()=>{
  const c=await catalog(undefined,{includeDefaults:false,disabled:['builtin','pianoteq-b'],favorites:['pianoteq-w2']})
  assert.deepEqual(c.roots,[]);assert.equal(c.scanned,0)
  const rows=Object.fromEntries(c.instruments.map(x=>[x.id,x]))
  assert.equal(rows.builtin.disabled,true);assert.equal(rows.builtin.available,false)
  assert.equal(rows.pianoteq.preset,'NY Steinway D Mix');assert.equal(rows['pianoteq-b'].preset,'Steinway B Close Mic')
  assert.equal(rows['pianoteq-w2'].preset,'W2 BritRock Dyna');assert.equal(rows['pianoteq-w2'].favorite,true)
  assert.deepEqual(rows.agml.range,[40,76]);assert.deepEqual(rows.abpl.range,[28,64]);assert.equal(rows['pianoteq-b'].available,false)
})

test('untrusted files, VST bundle deduplication, invalid SF2/SFZ, stable IDs and rescanning',async t=>{
  const root=await fixture(t),plugin=join(root,'AGML.vst3'),sub=join(root,'Bank')
  await mkdir(plugin);await mkdir(sub)
  for(const f of ['Unknown.NKI','Multi.nkm','free.clap','One.VST3','Bank/Custom.sf2','Bank/Custom.SFZ','AGML.vst3/hidden.nki','ignored.exe'])await writeFile(join(root,f),'not an instrument')
  const c=await scan(root,{roots:[root,root,sub]});const files=scanned(c)
  assert.equal(c.roots.length,2);assert.equal(files.length,7);assert.equal(new Set(files.map(i=>i.id)).size,files.length)
  assert.equal(files.every(i=>!i.available&&i.notice),true)
  for(const item of files){
    if(['sfz','sf2'].includes(item.format))assert.match(item.id,/^(sfz|sf2)-[a-f0-9]{16}$/)
    else{assert.equal(item.engine,'discovery');assert.deepEqual(item.kinds,[])}
  }
  const id=files.find(x=>x.format==='sf2').id
  await writeFile(join(root,'Bank/Custom.sf2'),'different bad data')
  const next=scanned(await scan(root,{favorites:[id],disabled:[id]})).find(i=>i.id===id)
  assert.ok(next.favorite&&next.disabled&&!next.available);assert.equal(next.size,18)
})

test('roots, traversal and scan budgets are bounded; file and directory links are not followed',async t=>{
  const dir=await fixture(t),root=join(dir,'root'),outside=join(dir,'not-scanned')
  await mkdir(join(root,'d','deep'),{recursive:true});await mkdir(join(outside,'nested'),{recursive:true})
  await writeFile(join(outside,'nested','private.nki'),'');await writeFile(join(root,'d','deep','deep.nkm'),'')
  await symlink(outside,join(root,'linked'),process.platform==='win32'?'junction':'dir')
  await symlink(root,join(root,'loop'),process.platform==='win32'?'junction':'dir')
  const c=await scan(root,{roots:[root,join(root,'linked'),join(root,'linked','nested'),parse(root).root,'./','//example.invalid/share'],maxDepth:1})
  assert.deepEqual(c.roots,[root]);assert.equal(scanned(c).length,0);assert.ok(c.partial&&c.linksSkipped>=2&&c.issues.length>=5)
  const d=await scan(root);assert.equal(scanned(d).length,1);assert.equal(scanned(d)[0].name,'deep')
  for(let i=0;i<5;i++)await writeFile(join(root,i+'.nki'),'')
  const a=await scan(root,{maxSources:2});assert.equal(scanned(a).length,2);assert.equal(a.partial,true)
  const b=await scan(root,{maxEntries:1});assert.equal(b.scanned,1);assert.equal(b.partial,true)
})

test('machine-specific inventory with observed adapters and no placeholder claim',{skip:process.env.EAC_CATALOG_LOCAL!=='1'},async()=>{
  const c=await catalog(resolve('../..')),rows=c.instruments
  assert.equal(new Set(rows.map(x=>x.id)).size,rows.length);assert.equal(c.partial,false)
  assert.equal(rows.filter(x=>x.id==='salamander').length,1)
  assert.equal(rows.find(x=>x.id==='salamander').available,true)
  const sc88=rows.find(x=>x.format==='sf2'&&x.name.includes('SC-88'))
  assert.ok(sc88.presets.length>=116);assert.equal(sc88.presets.length,sc88.keyRanges.length)
  assert.deepEqual(rows.find(x=>x.format==='sf2'&&x.name.includes('MuldjordKit')).range,[48,66])
  for(const name of ['04-green_twang','07-black_twang','Hohner_实响校准','Button Accordion','1st-violin-SEC-sustain']){
    const item=rows.find(i=>i.name.includes(name));assert.ok(item?.available,`${name}: ${item?.notice}`)
  }
  assert.equal(rows.some(x=>x.engine==='discovery'&&x.available),false)
})
