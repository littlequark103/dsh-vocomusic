import {test} from 'node:test'
import assert from 'node:assert/strict'
import {musicProjects} from '../shell/home.js'
import {musicGroups,musicSeries,musicSourceMatch,musicSeriesPage,musicChoice} from './families.js'
import {catalog,vpoGlockTraits} from './catalog.js'
import {listing} from '../library.js'

const presets=[{name:'Grand Piano',bank:0,program:0},{name:'Glockenspiel',bank:0,program:9},{name:'PolySynth',bank:0,program:90}]
const bank={id:'sf2-1234567890123456',name:'Roland_SC-88',format:'sf2',presets,keyRanges:[[21,108],[55,96],[21,110]],available:true,kinds:['keys','bell']}
const custom=(id,name)=>({id,name,available:true,kinds:['keys']})
const vpo=custom('vpo-test','VPO · 打击乐 · glockenspiel')
const rows=[custom('pianoteq','NY Steinway D Mix'),custom('pianoteq-b','Steinway B Close Mic'),custom('pianoteq-w2','W2 BritRock Dyna'),
  bank,{...custom('sc-a','009_Glockenspiel'),path:'D:/Converted/Roland_SC88_sf2/000/009_Glockenspiel.sfz'},custom('sc-b','SC_88 · 052_Girls_Choir'),
  vpo,custom('u1','Same'),custom('u2','Same')]

test('known families preserve original members; unknown names and lookalikes stay independent',()=>{
  const groups=musicGroups(rows)
  assert.deepEqual(groups.map(g=>g.items.length),[3,3,1,1,1])
  assert.deepEqual(groups.map(g=>g.series).slice(0,2),['Pianoteq','Roland SC-88'])
  assert.equal(groups[1].items[0],bank)
  assert.equal(musicSeries(custom('other','SC-8800')),undefined)
  assert.deepEqual(musicGroups(rows.filter(x=>musicSourceMatch(x,'SC-88 钟琴').matched))[0].items,[bank,rows[4]])
  assert.equal(musicSourceMatch(bank,'piano glockenspiel').matched,false)
  assert.equal(musicSourceMatch(rows[1],'Pianoteq B Close').matched,true)
})

test('agent listing is bounded and pageable; a bank only returns the matched preset ranges',()=>{
  const cat={instruments:rows,voices:[{id:'voice',kinds:['vocal']}],ffmpeg:true}
  const first=listing(cat,{}),next=listing(cat,{offset:first.next})
  assert.equal(first.items.length,5);assert.equal(first.next,5)
  assert.deepEqual(new Set([...first.items,...next.items].map(x=>x.id)),new Set(rows.map(x=>x.id)))
  const search=listing(cat,{query:'钟琴',kind:'bell'})
  assert.equal(search.items[0].preset,presets[1]);assert.equal(search.items[0].id,bank.id)
  assert.equal(search.voices,undefined);assert.equal(listing(cat,{kind:'vocal'}).items[0].id,'voice')
  const detail=listing(cat,{source:bank.id,query:'SC88 0:9'})
  assert.equal(detail.keyRanges,undefined);assert.deepEqual(detail.presets.items,[{...presets[1],range:[55,96]}])
  assert.equal(listing(cat,{source:bank.id,query:'notfound'}).presets.total,0)
  assert.equal(listing(cat,{query:'pianoteq-b'}).total,1)
  assert.equal(listing(cat,{source:bank.id,offset:1,limit:1}).presets.next,2)
  assert.equal(bank.presets[1].range,undefined)
})

test('Glockenspiel traits come from group declarations; no guessing about overrides or other instruments',()=>{
  const sfz='// pitch_random=90\n<group>\nampeg_release=12\npitch_random=12\n<region> sample=a.wav'
  const traits=vpoGlockTraits(sfz)
  assert.equal(traits.pitchRandomCents,12);assert.equal(traits.releaseSeconds,12)
  assert.match(traits.source,/glockenspiel.sfz/);assert.match(traits.summary,/非谐和/)
  assert.equal(vpoGlockTraits(sfz+' pitch_random=0').pitchRandomCents,undefined)
  assert.equal(vpoGlockTraits(sfz+' <group>'),undefined)
  assert.equal(vpoGlockTraits('<group> // pitch_random=12'),undefined)
  assert.equal(vpoGlockTraits('<group> pitch_random=7.5').pitchRandomCents,7.5)
  assert.equal(listing({instruments:[{...vpo,traits}]},{query:'钟琴'}).items[0].traits,traits.summary)
  assert.equal(listing({instruments:[bank]},{query:'钟琴'}).items[0].traits,undefined)
})

test('a series only starts browsing, a single match resolves to the original source',()=>{
  const groups=musicGroups(rows)
  assert.deepEqual(musicChoice(groups,'series:Pianoteq'),{browse:'series:Pianoteq'})
  assert.equal(musicChoice(groups,'missing'),null)
  const found=musicGroups(rows.filter(x=>musicSourceMatch(x,'0:9').matched))
  assert.equal(musicChoice(found,'series:Roland SC-88').source,bank)
})

test('series children render only while open, with a bounded page of original IDs',()=>{
  const items=Array.from({length:20},(_,i)=>custom(String(i),String(i)))
  assert.deepEqual(musicSeriesPage(items,0,8,false).members,[])
  assert.deepEqual(musicSeriesPage(items,8,8,true).members,items.slice(8,16))
  assert.deepEqual(musicSeriesPage(items,24,8,true).members,items.slice(16))
})

test('experiments group beneath a main project, searchable even if the parent is missing',()=>{
  const projects=[{id:'a',title:'Main'},{id:'b',title:'Bell',parentId:'a'},{id:'c',title:'Celesta',parentId:'b'},{id:'d',title:'Other',parentId:'missing'}]
  const groups=musicProjects(projects,'')
  assert.equal(groups.length,2);assert.equal(groups[0].children.length,2);assert.equal(groups[1].children[0].id,'d')
  const hits=musicProjects(projects,'celesta');assert.equal(hits.length,1);assert.equal(hits[0].parent.id,'a');assert.equal(hits[0].children[0].id,'c')
})

test('local inventory groups the observed live adapters and only attaches VPO traits to the original mapping',{skip:process.env.EAC_CATALOG_LOCAL!=='1'},async()=>{
  const cat=await catalog(),groups=musicGroups(cat.instruments),members=name=>groups.find(g=>g.series===name).items
  assert.equal(members('Pianoteq').filter(x=>x.engine==='pianoteq').length,3)
  assert.ok(members('Roland SC-88').some(x=>x.format==='sf2'&&x.presets.length>=116))
  assert.ok(members('Roland SC-88').some(x=>x.format==='sfz'&&x.name.includes('Glockenspiel')))
  const traits=cat.instruments.filter(x=>x.traits);assert.equal(traits.length,1);assert.match(traits[0].name,/^VPO .*glockenspiel/i)
  assert.equal(traits[0].traits.releaseSeconds,12);assert.equal(traits[0].traits.pitchRandomCents,12)
})
