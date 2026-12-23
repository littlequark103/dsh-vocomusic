import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {musicSilentKey} from '../source-policy.js'

// Exercise the actual score and context-menu handlers without mounting a browser.
const src=['editor.js','lyrics.js'].map(name=>readFileSync(new URL(name,import.meta.url),'utf8').replace(/^export /gm,'').replace(/^import \{musicSilentKey\} from '\.\.\/source-policy\.js'/m,'')).join('\n')
function setup(kind='keys',{locked=false,lock,luo=false,guideOnly=false,ids=['a','c']}={}){
  const notes=['a','b','c'].map((id,i)=>({id,start:i*240,duration:240,key:60,velocity:90,lyric:'风',locked:id===lock,hand:id==='c'}))
  const track={id:'t',notes,clips:[],name:'轨',kind,locked}
  const state={p:{id:'p',revision:1,bars:4,beats:4,bpm:120,tracks:[track]},selection:{track:'t',ids,range:[0,720]},edits:0}
  let cursor=0
  const hooks=[],nodes=[]
  const React={useLayoutEffect(){},useMemo:f=>f(),useRef:current=>({current}),useState(initial){
    const i=cursor++;if(!(i in hooks))hooks[i]=typeof initial==='function'?initial():initial
    return [hooks[i],v=>{hooks[i]=v}]
  }}
  function h(type,props,...children){const node={type,props:props||{},children};nodes.push(node);return node}
  const score=runInNewContext(src+'\nMusicEditorScore',{React,h,musicSilentKey,MusicVocalLanes(){}})
  function render(){
    cursor=0;nodes.length=0
    score({...state,t:zh=>zh,guideOnly,isLuoTrack:()=>luo,setSelection:s=>{state.selection=s},edit(label,fn){
      const draft=structuredClone(state.p);fn(draft);state.p=draft;state.edits++;return true
    }})
    const popup=nodes.find(n=>n.type?.name==='MusicEditorLyrics')
    if(popup)popup.type(popup.props)
    return nodes.find(n=>n.props.onContextMenu).props
  }
  const common={preventDefault(){},stopPropagation(){},nativeEvent:{}}
  return {state,ids:()=>state.p.tracks[0].notes.map(n=>n.id).join(''),selected:()=>state.selection.ids.join(''),
    click:note=>render().onContextMenu({...common,target:{dataset:{note}},currentTarget:{focus(){}}}),
    key:key=>render().onKeyDown({...common,key}),
    menu(){render();return nodes.find(n=>n.props.role==='menuitem'&&n.children[0].startsWith('删除选中音符'))}}
}

test('instrument context deletes exactly the hit and preserves the rest of a sparse selection',()=>{
  for(const [hit,after,selection] of [['a','bc','c'],['b','ac','ac'],['c','ab','a'],[undefined,'abc','ac']]){
    const e=setup();e.click(hit);assert.equal(e.ids(),after);assert.equal(e.selected(),selection);assert.equal(e.state.edits,hit?1:0)
    assert.deepEqual(e.state.selection.range,[0,720])
  }
  const e=setup('drums',{ids:[]});e.click('c');assert.equal(e.ids(),'ab')
})

test('instrument locks protect the target, not a different selected note; keyboard Delete still applies to the group',()=>{
  for(const config of [{locked:true},{lock:'a'}]){
    const e=setup('keys',config);e.click('a');e.key('Delete');assert.equal(e.state.edits,0);assert.equal(e.selected(),'ac')
  }
  const e=setup('keys',{lock:'a'});e.click('c');assert.equal(e.ids(),'ab');assert.equal(e.selected(),'a')
  const k=setup();k.key('Delete');assert.equal(k.ids(),'b');assert.equal(k.selected(),'')
})

test('vocal context waits for menu action, preserves sparse groups and retargets an outside click',()=>{
  for(const [hit,after] of [['c','b'],['b','ac']]){
    const e=setup('vocal');e.click(hit);assert.equal(e.state.edits,0)
    const button=e.menu();assert.equal(button.props.disabled,false);button.props.onClick()
    assert.equal(e.ids(),after);assert.equal(e.selected(),'');assert.equal(e.menu(),undefined)
  }
})

test('vocal deletion respects track and note locks, stale groups and Luo monitoring',()=>{
  for(const config of [{locked:true},{luo:true}]){
    const e=setup('vocal',config);e.click('a');assert.equal(e.menu(),undefined);e.key('Delete');assert.equal(e.state.edits,0)
  }
  const locked=setup('vocal',{lock:'c'});locked.click('a');assert.equal(locked.menu().props.disabled,true)
  const stale=setup('vocal');stale.click('a');stale.state.p.tracks[0].notes.pop();assert.equal(stale.menu().props.disabled,true)
  const guide=setup('vocal',{luo:true,guideOnly:true});guide.click('a');guide.menu().props.onClick();assert.equal(guide.ids(),'b')
})
