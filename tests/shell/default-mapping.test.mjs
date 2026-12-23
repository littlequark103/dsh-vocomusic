import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {settingsRecord} from '../library.js'

// Exercise the actual client closure and event handlers without writing the built client.
const src=['../sound/families.js','add-track.js','home.js'].map(name=>
  readFileSync(new URL(name,import.meta.url),'utf8').replace(/^export function /gm,'function ')).join('\n')
const kinds={keys:'键盘',guitar:'吉他',bass:'贝斯',drums:'鼓组',pad:'铺底',bell:'钟琴'}
const bank='sf2-12345678abcdef01',strings='sfz-12345678abcdef02'
const instruments=[
  {id:'builtin',name:'内置',available:true,format:'builtin',kinds:[...Object.keys(kinds),'vocal']},
  {id:bank,name:'SC-88',format:'sf2',available:true,kinds:['keys','pad','drums'],category:'复古',presets:[
    {bank:0,program:5,name:'Keys'},{bank:8,program:5,name:'Keys'},{bank:128,program:1,name:'Kit'}]},
  {id:strings,name:'Strings',format:'sfz',available:true,kinds:['keys','pad'],category:'弦乐'},
  {id:'pianoteq',name:'Piano',available:false,kinds:['keys']},
  {id:'discovery',name:'VST',available:true,engine:'discovery',kinds:['keys']}
]
function mount(settings){
  let index,config=settingsRecord(settings),writes=0
  const state=[]
  const React={useMemo:fn=>fn(),useState(initial){const i=index++;return [state[i]??initial,v=>{state[i]=v}]}}
  const h=(tag,props,...children)=>typeof tag==='function'?tag(props):{tag,props:props||{},children}
  const render=runInNewContext(src+'\nMusicDefaultMapping',{React,h,t:zh=>zh})
  const update=patch=>{writes++;config=settingsRecord({...config,...patch})}
  function draw(){
    index=0
    const elements=[]
    function visit(x){if(x?.tag){elements.push(x);x.children.forEach(visit)}}
    visit(render({instruments,config,kinds,update}))
    const list=elements.find(x=>x.props.size),category=elements.find(x=>x.props['aria-label']==='音源分类')
    const slot=k=>elements.find(x=>x.tag==='button'&&x.props.key===k).props
    const change=x=>value=>x.props.onChange({target:{value}})
    return {config,writes,slot,category:change(category),query:change(elements.find(x=>x.tag==='input')),choose:change(list),
      value:list.props.value,results:list.children.flatMap(x=>x?.props?.value?[x.props.value]:[]),
      categories:category.children.flatMap(x=>x.tag==='optgroup'?x.children.map(y=>y.props.value):[])}
  }
  return draw
}

test('default filters and type changes never write, even if the current preset is excluded',()=>{
  const ui=mount({defaults:{keys:bank},presets:{keys:{bank:8,program:5}},favorites:[bank]})
  assert.equal(ui().value,bank+'/8:5')
  assert.deepEqual(ui().results,['builtin/keys',bank+'/0:5',bank+'/8:5',strings])
  for(const key of ['cat:复古','format:sfz','bank:'+bank])assert(ui().categories.includes(key))
  ui().category('favorite');ui().query('SC-88 0:5')
  assert.deepEqual(ui().results,[bank+'/0:5']);assert.equal(ui().value,'')
  assert.match(ui().slot('keys').title,/8:5/)
  ui().query('nothing');assert.deepEqual(ui().results,[])
  ui().slot('drums').onClick();assert(ui().results.includes(bank+'/128:1'))
  assert(!ui().categories.includes('cat:弦乐'))
  ui().slot('keys').onClick();assert.equal(ui().value,bank+'/8:5');assert.equal(ui().writes,0)
})

test('only explicit compatible selections change one slot; exact presets survive storage and built-in clears the slot',()=>{
  const ui=mount({defaults:{pad:bank},presets:{pad:{bank:0,program:5}}})
  ui().choose(bank+'/128:1');assert.equal(ui().writes,0)
  ui().choose(bank+'/8:5');assert.deepEqual(ui().config.presets.keys,{bank:8,program:5})
  ui().choose(strings);assert.equal(ui().config.defaults.keys,strings);assert(!ui().config.presets.keys)
  ui().choose(bank+'/0:5');ui().choose('builtin/keys')
  assert.deepEqual(ui().config.defaults,{pad:bank});assert.deepEqual(ui().config.presets,{pad:{bank:0,program:5}})
})

test('legacy bank-only, missing and pending-disabled mappings are labelled and preserved',()=>{
  const ui=mount({defaults:{keys:bank,pad:strings,drums:bank},presets:{drums:{bank:128,program:42}},disabled:[strings]})
  assert.equal(ui().value,'');assert.match(ui().slot('keys').title,/默认预设/)
  assert(!ui().results.includes(strings));assert.match(ui().slot('pad').title,/不可用/)
  assert.match(ui().slot('drums').title,/128:42.*不可用/)
  ui().slot('pad').onClick();ui().choose('builtin/pad')
  assert.deepEqual(ui().config.defaults,{keys:bank,drums:bank})
  assert.deepEqual(ui().config.presets,{drums:{bank:128,program:42}})
})
