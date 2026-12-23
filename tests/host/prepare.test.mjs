import test from 'node:test'
import assert from 'node:assert/strict'
import {Library,listing} from './library.js'
import {prepare} from './prepare.js'
import {folkMapping} from './sound/catalog.js'
import {salamanderAliases} from './sound/sfizz.js'

const bank={id:'sf2-0000000000000001',name:'SoundFont · Roland_SC-88',format:'sf2',engine:'sf2',available:true,
  kinds:['keys','guitar','drums'],presets:[{bank:0,program:0,name:'Piano'},{bank:0,program:30,name:'Distortion Guitar'}],
  keyRanges:[[21,108],[0,127]],singleSampleGuitars:[30]}
const fake=(instruments=[bank])=>({catalog:async()=>({instruments,voices:[],ffmpeg:true,sfzEngine:'sfizz'})})

test('prepare shares the Library, validates before scanning, and does not invent candidates',async()=>{
  const calls=[],library={catalog:async refresh=>{calls.push(refresh);return fake().catalog()}}
  for(const options of [{instruments:[],queries:[]},{instruments:null},{queries:''},{queries:[' ']},{queries:[]},
    {instruments:['a'.repeat(101)]},{instruments:Array(13).fill('x')},{queries:[1]},
    {limit:0},{limit:1.5},{limit:6},{limit:null},{sdk:'false'},{refresh:1},{audit:1},{deep:'yes'}]){
    await assert.rejects(prepare(library,options))
  }
  await assert.rejects(prepare(library,{},AbortSignal.abort()),{name:'AbortError'})
  assert.deepEqual(calls,[])
  const empty=await prepare(library)
  assert.deepEqual(empty.items,[]);assert.equal(empty.environment.ffmpeg,true)
  assert.ok(empty.sdk.signatures.some(s=>s.includes('Project(')))
  assert.deepEqual(empty.drumAliases,{kick:36,snare:38,hat:42,open:46,tom:45,crash:49,ride:51,pedal:44})
  const result=await prepare(library,{queries:Array(12).fill('missing'),limit:5,sdk:false,refresh:true})
  assert.equal(result.items.length,12);assert.ok(result.items.every(x=>!x.total&&!x.items.length));assert.ok(!('sdk' in result))
  assert.deepEqual(calls,[false,true])
  const abort=new AbortController()
  await assert.rejects(prepare({catalog(){abort.abort();return {}}},{},abort.signal),{name:'AbortError'})
})

test('SF2 source, matched preset, kinds and bounds survive preparation in input order',async()=>{
  const queries=['SC88','失真电吉他','SC88 0:0','0:30'],copy=structuredClone(bank)
  const batch=listing({instruments:[bank]},{queries})
  assert.ok(batch.items.every(row=>row.items[0].kinds.includes('guitar')))
  const out=await prepare(fake(),{instruments:queries})
  assert.deepEqual(out.items.map(row=>row.query),queries)
  const [source,g,p,again]=out.items.map(row=>row.items[0])
  assert.equal(source.defaultPreset,'Piano');assert.equal(source.bank,0);assert.equal(source.program,0)
  assert.deepEqual(g,again);assert.equal(g.id,bank.id);assert.equal(g.program,30);assert.match(g.limitations,/单采样/)
  assert.deepEqual(g.mappedRange,[0,127]);assert.equal(g.testedRange,undefined);assert.deepEqual(p.mappedRange,[21,108])
  assert.ok(g.capabilities.includes('bend')&&!g.capabilities.includes('tuningCents'))
  assert.deepEqual(bank,copy)
})

test('folk original, distinct articulation, balanced version and empty maps stay addressable',async()=>{
  const instruments=['suona-oboe','suona-oboe_staccato_solo','suona-oboe_sustain_solo','suona-oboe_sustain_balanced_solo',
    'xiao','xiao_vibrato_solo','guzheng','guzheng_one_solo','guzheng_pluck_solo'].map((stem,i)=>({
    ...folkMapping(stem),format:'sfz',engine:'sfizz',id:'sfz-'+String(i).padStart(16,'0'),available:!stem.includes('_one')}))
  const queries=['唢呐','箫','古筝','suona-oboe_sustain_solo','唢呐断奏','箫 原始','guzheng_one_solo',instruments[0].id]
  const {items}=await prepare(fake(instruments),{queries})
  assert.equal(items[0].total,4);assert.deepEqual(items[0].items.map(x=>x.id),[instruments[3].id,instruments[2].id])
  assert.match(items[0].items[0].name,/双簧管代.*均衡独奏长音/);assert.match(items[1].items[0].name,/竖笛代.*独奏颤音/)
  assert.match(items[2].items[0].name,/独奏拨弦/);assert.match(items[2].items[1].limitations,/多 RR.*叠响/)
  assert.equal(items[3].items[0].id,instruments[2].id);assert.equal(items[4].items[0].id,instruments[1].id)
  assert.match(items[5].items[0].limitations,/长音、颤音、断奏.*叠响/);assert.equal(items[6].items[0].available,false)
  assert.equal(items[7].items[0].id,instruments[0].id)
  const favorite={...instruments[0],favorite:true}
  assert.equal(listing({instruments:[favorite,...instruments.slice(1)]},{query:'唢呐'}).items[0].id,favorite.id)
  assert.equal(folkMapping('unrelated'),undefined)
})

test('SDK aliases are distinct from physical GM aliases; disabled sources are never audited',async()=>{
  const drums={id:'salamander',name:'Salamander',format:'sfz',engine:'sfizz',available:true,kinds:['drums'],keyAliases:salamanderAliases()}
  const rows=[drums,{...bank,disabled:true},{id:'abpl',name:'ABPL',kinds:['bass'],available:true,engine:'ample',testedRange:[28,64]}]
  const {items}=await prepare(fake(rows),{queries:['0:30','ABPL'],audit:true})
  assert.equal(items[0].items[0].available,false);assert.equal(items[0].items[0].audit.status,'unsupported')
  const bass=items[1].items[0];assert.deepEqual(bass.testedRange,[28,64]);assert.equal(bass.mappedRange,undefined)
  const kit=(await prepare(fake(rows),{queries:['Salamander']})).items[0].items[0]
  assert.deepEqual(kit.keyAliases,[[41,43,45],[47,48,50]]);assert.deepEqual(kit.capabilities,['drums'])
})

test('read-only local catalog: real band and folk queries, keys and sample levels',{skip:process.env.EAC_CATALOG_LOCAL!=='1'},async()=>{
  const library=new Library(),queries=['古筝','箫','唢呐','节奏吉他','失真电吉他','电贝斯','摇滚鼓组','大锣','弦乐','Green','Black','SC-88']
  const {items}=await prepare(library,{queries})
  assert.ok(items.every(row=>row.items[0]?.available&&row.items[0].kinds.length))
  const hits=items.map(row=>row.items[0])
  for(const x of hits.slice(0,3)){assert.match(x.name,/_solo$/);assert.equal(x.testedRange,undefined);assert.ok(x.mappedRange)}
  assert.match(hits[3].name,/_staccato/);assert.equal(hits[4].program,30);assert.match(hits[4].limitations,/单采样/)
  assert.match(hits[5].limitations,/加 12/);assert.equal(hits[6].id,'salamander');assert.match(hits[7].name,/daluo/)
  assert.match(hits[8].name,/all-strings-SEC-sustain/);assert.match(hits[9].name,/green_twang/);assert.match(hits[10].name,/black_twang/)
  const clean=await prepare(library,{queries:['清音电吉他']})
  assert.deepEqual(clean.items[0].items.map(x=>x.id),[hits[9].id,hits[10].id])
  const deep=await prepare(library,{queries:['SC88 0:30','大锣'],deep:true,limit:1})
  const [sc,gong]=deep.items.map(row=>row.items[0].audit)
  assert.equal(sc.sampleCount,1);assert.deepEqual(gong.range,[36,85]);assert.ok(sc.measuredKeys&&gong.measuredKeys)
  for(const audit of [sc,gong]){assert.match(audit.levels.source,/原始样本.*非成品/);assert.ok(Number.isFinite(audit.levels.peakDbFS))}
})
