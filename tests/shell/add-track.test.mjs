import test from 'node:test'
import assert from 'node:assert/strict'
import {musicAddRows,musicAddResults,musicAddSpec} from './add-track.js'
import {musicSourceMatch} from '../sound/families.js'

const zh=first=>first,en=(_,second)=>second
const bank={id:'sf2-aabbccddeeff0011',name:'Roland_SC-88',format:'sf2',engine:'sf2',available:true,
  category:'复古',kinds:['keys','bass','pad','drums'],favorite:true,keyRanges:[[28,81],[35,90],[36,48]],
  presets:[{name:'Synth Bass',bank:0,program:38},{name:'Synth Bass',bank:8,program:38},{name:'Jazz Kit',bank:128,program:32}]}
const catalog={a2:true,instruments:[
  {id:'builtin',format:'builtin',name:'内置',available:true,kinds:['keys','guitar','bass','drums','bell','pad','vocal']},bank,
  {id:'sf2-1111222233334444',name:'MuldjordKit',format:'sf2',available:true,kinds:['drums'],presets:[{name:'MuldjordKit',bank:0,program:0}]},
  {id:'pianoteq',name:'Pianoteq',format:'vst3',available:true,category:'钢琴',kinds:['keys']},
  {id:'sfz-1122334455667788',name:'VPO · Strings',format:'sfz',category:'弦乐',available:true,kinds:['pad','keys']},
  {id:'unused',name:'Unsupported',available:true,engine:'discovery',kinds:['keys']},
  {id:'missing',name:'Unavailable',available:false,kinds:['keys']},
  {id:'disabled',name:'Disabled',available:true,disabled:true,kinds:['keys']}
],voices:[{id:'qixuan-2.7.0',name:'绮萱',available:true},{id:'beike-0.6.0',name:'贝壳',available:true},
  {id:'missing',name:'Unavailable',available:false},{id:'disabled',name:'Disabled',available:true,disabled:true}]}
const rows=musicAddRows(catalog,zh)
const find=(query='',group='',category='')=>musicAddResults(rows,group,category,query,musicSourceMatch)

test('all available instruments and individual bank presets are addressable, disabled or discovery-only entries are excluded',()=>{
  assert.equal(rows.length,6+4+2+6+2)
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length)
  assert.equal(find('','instrument').length,12)
  assert.equal(find('','','format:sf2').length,4)
  assert.equal(find('','','bank:'+bank.id).length,3)
  assert.equal(find('','','favorite').length,3)
  assert.equal(find('','','cat:复古').length,3)
  assert.equal(find('','','cat:弦乐')[0].name,'VPO · Strings')
  assert(!rows.some(x=>['unused','missing','disabled'].includes(x.source?.id)))
  assert.equal(find('贝壳','instrument').length,0)
})

test('SF2 selection retains exact bank/program/range; kit constraints include dedicated bank 0 kits',()=>{
  assert.equal(find('SC-88 Synth Bass').length,2)
  const [r]=find('SC-88 8:38')
  assert.deepEqual(r.range,[35,90]);assert.equal(find('SC-88 8:38 Jazz').length,0)
  assert.deepEqual(musicAddSpec(r,'bass','  '),{kind:'bass',name:'Synth Bass',instrument:bank.id,preset:{bank:8,program:38}})
  assert.deepEqual(find('128:32')[0].kinds,['drums'])
  assert.deepEqual(find('MuldjordKit')[0].kinds,['drums'])
  assert.throws(()=>musicAddSpec(find('128:32')[0],'keys',''),/track kind/)
  const selected=musicAddSpec(r,'keys','齐奏');selected.preset.bank=63
  assert.equal(r.preset.bank,8)
})

test('role, singer and external reference use independent payloads and can be used multiple times',()=>{
  assert.equal(find('','vocal').length,7)
  assert.deepEqual(find('绮萱').map(r=>r.role),['natural','bright','warm'])
  const [bright]=find('琦萱 明亮')
  assert.deepEqual(musicAddSpec(bright,'vocal','  领唱  '),{kind:'vocal',name:'领唱',voice:'qixuan-2.7.0',role:'bright'})
  assert.equal(musicAddSpec(find('贝壳 warm')[0],'vocal','').voice,'beike-0.6.0')
  const [luo]=find('X Studio','vocal')
  assert.match(luo.title,/只读/)
  for(const name of ['角色一','角色二'])assert.deepEqual(musicAddSpec(luo,'vocal',name),{name,kind:'vocal',singer:'洛天依'})
  assert.deepEqual(musicAddRows({...catalog,a2:false},zh).filter(x=>x.group==='vocal').map(x=>x.singer),['洛天依'])
})

test('built-ins, audio, multi-kind selection and custom names use only track schema fields',()=>{
  assert.equal(find('','','format:builtin').length,6)
  assert.deepEqual(musicAddSpec(find('内置 吉他')[0],'guitar',''),{kind:'guitar',name:'吉他',instrument:'builtin'})
  assert.deepEqual(musicAddSpec(find('','audio')[0],'audio','  人声记录 '),{kind:'audio',name:'人声记录'})
  const [strings]=find('VPO')
  assert.deepEqual(musicAddSpec(strings,'keys',''),{kind:'keys',name:'VPO · Strings',instrument:'sfz-1122334455667788'})
  assert.throws(()=>musicAddSpec(strings,'vocal',''))
  assert.equal(musicAddSpec(strings,'pad','字'.repeat(155)).name.length,100)
  assert.deepEqual(musicAddRows(null,en).map(r=>r.title),['洛天依 · X Studio · Read-only by default','Empty audio track'])
})

test('large banks do not lose tail presets or conflate equivalent programs on different banks',()=>{
  const presets=Array.from({length:1290},(_,i)=>({bank:i>>7,program:i%128,name:'Patch '+i}))
  const many=musicAddRows({instruments:[{...bank,presets}]},zh)
  const result=musicAddResults(many,'instrument','format:sf2','10:9',musicSourceMatch)
  assert.equal(many.length,1292);assert.equal(result.length,1);assert.equal(result[0].name,'Patch 1289')
})
