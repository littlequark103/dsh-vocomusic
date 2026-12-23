import test from 'node:test'
import assert from 'node:assert/strict'
import {listing} from '../library.js'
import {musicSourceMatch,musicTrackPresets} from './families.js'
import {catalog} from './catalog.js'

const bank={id:'sf2-0011223344556677',name:'SoundFont · Roland_SC-88',format:'sf2',available:true,kinds:['keys','bass','drums','pad'],
  presets:[[0,'Piano'],[32,'Acoustic Bass'],[36,'SlapBass 1'],[38,'SynBass 1'],[39,'Syn.Bass 2'],[54,'Synth Voice'],[70,'Bassoon'],[81,'Saw Wave'],[90,'PolySynth']].map(([program,name])=>({bank:0,program,name})),
  keyRanges:[[0,127],[24,84],[12,72],[12,100],[10,89]]}
const rows=[bank,{id:'sfz-test',name:'SC-88 · 038_SynBass_1',kinds:['bass'],available:true,favorite:true},
  {id:'builtin',name:'内置',kinds:['bass','keys','guitar','drums','pad','bell'],available:true}]
const cat={instruments:rows,voices:[{id:'qixuan',name:'绮萱',kinds:['vocal'],available:true}]}

test('bank filtering never treats track kinds as preset names; UI and listing agree',()=>{
  for(const [query,programs] of [['Bass',[32,36,38,39]],['Synth Bass',[38,39]],['Syn.Bass',[38,39]],['SC88 合成贝斯',[38,39]],['0:81',[81]],['Bassoon',[70]],['piano bass',[]],['guitar',[]]]){
    const match=musicSourceMatch(bank,query,'keys bass guitar pad 贝斯')
    assert.deepEqual(match.matched?bank.presets.filter(match.accepts).map(x=>x.program):[],programs,query)
    assert.deepEqual(listing(cat,{source:bank.id,query}).presets.items.map(x=>x.program),programs,query)
  }
  assert.equal(musicSourceMatch(rows[2],'Bass').matched,false)
  assert.equal(listing(cat,{source:'sc_88',query:'合成贝斯',offset:1,limit:1}).presets.items[0].range,bank.keyRanges[4])
  assert.equal(listing(cat,{query:'Synth Bass'}).items[0].preset.program,38)
})

test('filtering an assigned SF2 keeps its current program until a user chooses a match',()=>{
  const current={bank:0,program:0},view=musicTrackPresets(bank,current,'Synth Bass')
  assert.equal(view.active,current);assert.equal(view.other.name,'Piano');assert.deepEqual(view.hits.map(x=>x.program),[38,39])
  assert.equal(musicTrackPresets(bank,current,'0:0').other,null)
  assert.equal(musicTrackPresets(bank,current,'absent').hits.length,0)
  assert.equal(musicTrackPresets(bank,current,'').hits.length,bank.presets.length)
})
test('unique SC-88 alias prefers the bank over SFZ family children and refuses ambiguous banks',()=>{
  for(const source of ['SC-88','sc88','Roland SC_88',bank.id])assert.equal(listing(cat,{source}).id,bank.id)
  const two={instruments:[...rows,{...bank,id:'sf2-1111222233334444'}]}
  assert.throws(()=>listing(two,{source:'SC-88'}),/多个.*唯一/)
  assert.equal(listing(two,{source:bank.id}).id,bank.id)
  assert.throws(()=>listing({instruments:rows.slice(1)},{source:'SC-88'}),/未找到.*SF2/)
  assert.throws(()=>listing(cat,{source:'SC-88',kind:'voice'}),/kind/)
})

test('kind aliases normalize independently of name search; errors suggest valid values',()=>{
  for(const [kind,alias] of [['keys','钢琴'],['keys','piano'],['drums','鼓组'],['drums','drum'],['drums','percussion'],['guitar','吉他'],['bass','低音'],['vocal','人声'],['vocal','voice'],['bell','钟琴'],['pad','铺底'],['instrument','全部乐器']]){
    const result=listing(cat,{kind:alias});assert.ok(result.total);assert.deepEqual(result,listing(cat,{kind}))
  }
  assert.equal(listing(cat,{kind:'instrument'}).total,rows.length)
  assert.throws(()=>listing(cat,{kind:'tuba'}),/kind.*drums.*query/)
})

test('batch preserves order, empty and repeated queries, ranks presets and pages each query independently',()=>{
  const queries=['Bass','Saw Wave','Missing','Bass'],batch=listing(cat,{source:'SC-88',queries,kind:'贝斯'})
  assert.equal(batch.batch,true);assert.deepEqual(batch.items.map(x=>x.query),queries)
  assert.deepEqual(batch.items.map(x=>x.total),[4,1,0,4]);assert.deepEqual(batch.items.map(x=>x.next),[3,null,null,3])
  assert.deepEqual(batch.items[0].items.map(x=>x.program),[32,36,38]);assert.deepEqual(batch.items[2].items,[])
  const next=listing(cat,{queries,source:bank.id,offset:3,limit:1}).items[0]
  assert.equal(next.next,null);assert.equal(next.items[0].program,39);assert.deepEqual(next.items[0].range,[10,89])
  const mixed=listing(cat,{queries:['Synth Bass']}).items[0].items
  assert.deepEqual(mixed.map(x=>x.id),[bank.id,bank.id,'sfz-test']);assert.equal(mixed[0].bank,0)
  assert.equal(listing(cat,{queries:Array(12).fill('Square')}).items.length,12)
  for(const invalid of [[],[' '],['a'.repeat(101)],Array(13).fill('a'),[3],'a'])assert.throws(()=>listing(cat,{queries:invalid}),/queries/)
  assert.throws(()=>listing(cat,{queries,query:'Bass'}),/只选一项/)
})

test('local SC-88 preset regression: exact bank/program lookup and instrument kind aliases',{skip:process.env.EAC_CATALOG_LOCAL!=='1'},async()=>{
  const actual=await catalog(),source='SC-88',bass=listing(actual,{source,query:'Bass',limit:10})
  assert.deepEqual(bass.presets.items.map(x=>[x.bank,x.program]),[32,33,34,35,36,37,38,39,87].map(i=>[0,i]).concat([[1,39]]))
  const queries=['Synth Bass','Syn.Bass','合成贝斯','Saw Wave','Square','PolySynth','Bassoon','不存在的舞曲预设']
  const result=listing(actual,{source,queries})
  assert.deepEqual(result.items.map(q=>q.items.map(x=>x.program)),[[38,39],[38,39],[38,39],[81],[80],[90],[70],[]])
  assert.ok(result.items.every(q=>q.items.every(x=>x.id===bass.id&&x.available)))
  assert.equal(listing(actual,{kind:'drum'}).total,listing(actual,{kind:'drums'}).total)
  assert.equal(listing(actual,{kind:'instrument'}).total,actual.instruments.length)
})
