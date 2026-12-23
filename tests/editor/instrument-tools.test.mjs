import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {musicSilentKey} from '../source-policy.js'
import {musicPitchMode,musicPitchOverlaps,musicPitchStroke,musicPitchApply,musicPitchTrace} from './editor.js'

const n=(id,start,key,duration=240)=>({id,start,key,duration,velocity:85})
const make=(kind='keys',instrument='builtin',notes=[])=>({id:'one',kind,instrument,name:'甲',notes,clips:[]})
const trace=(...points)=>points.reduce(musicPitchTrace,null)

test('instrument bends are reversible; channel bends reject overlaps, stale edits and incompatible hosts',()=>{
  const line=trace([0,6000],[120,6090],[240,6000])
  for(const instrument of ['builtin','sf2-test','sfz-test']){
    const tr=make('guitar',instrument,[n('a',0,60),n('b',240,64)])
    const plan=musicPitchStroke(tr,line)
    assert.equal(musicPitchApply(tr,plan),true)
    assert.deepEqual(tr.notes[0].bend,[[0,0],[120,90],[240,0]])
    assert.equal(tr.notes[1].bend,undefined)
    const erase=musicPitchStroke(tr,line,true)
    assert.equal(musicPitchApply(tr,erase),true);assert(!tr.notes[0].bend)
    assert.equal(musicPitchApply(tr,erase,true),true);assert.equal(tr.notes[0].bend[1][1],90)
    assert.equal(musicPitchApply(tr,plan,true),true);assert(!tr.notes[0].bend)
    tr.notes.push(n('c',180,67));if(instrument!=='builtin')assert.equal(musicPitchApply(tr,plan),false)
    tr.instrument='agml';assert.equal(musicPitchApply(tr,plan),false)
  }
  for(const tr of [make('drums'),make('audio'),make('keys','pianoteq-b'),make('guitar','agml'),make('bass','abpl'),
    make('pad','salamander'),{...make('keys','sf2-1'),preset:{bank:128,program:0}}]){
    tr.notes.push(n('a',0,60));assert.equal(musicPitchStroke(tr,line).changes.size,0)
  }
})

test('chord drawing only touches the target on per-voice sources; sfizz and SF2 skip all overlapping notes',()=>{
  const notes=[n('a',0,60,480),n('d',480,60),n('b',0,64),n('c',300,67,100)]
  const line=trace([0,6400],[120,6440],[240,6400])
  assert.deepEqual(musicPitchOverlaps(notes),new Set(['a','b','c']))
  for(const instrument of ['sfz-1','sf2-1','builtin']){
    const tr=make('pad',instrument,structuredClone(notes))
    const plan=musicPitchStroke(tr,line,false,{target:'b'})
    assert.deepEqual([...plan.changes.keys()],instrument==='builtin'?['b']:[])
    assert.equal(musicPitchStroke(tr,line).changes.size,0)
    if(instrument==='sfz-1'){
      const legacy=musicPitchStroke(tr,line,false,{target:'b',sfzEngine:'legacy'})
      assert.equal(musicPitchMode(tr,'legacy'),'poly');assert.equal(musicPitchMode(tr),'channel');assert.equal(musicPitchMode(tr,'sfizz'),'channel')
      assert.equal(musicPitchApply(tr,legacy),false);assert.equal(musicPitchApply(tr,legacy,false,'legacy'),true)
      assert.deepEqual(tr.notes.filter(x=>x.bend).map(x=>x.id),['b'])
    }
  }
})

// Use the same unbundled component/gesture handlers as the client. Hooks persist
// across redraws so a drag, an erase and undo use the actual previous edit.
const src=readFileSync(new URL('editor.js',import.meta.url),'utf8').replace(/^export /gm,'').replace(/^import \{musicSilentKey\} from '\.\.\/source-policy\.js'/m,'')
function mount(track,{sfzEngine,menu=true}={}){
  const calls=[],nodes=[],hooks=[],selection={track:track.id,ids:[],range:null}
  const state={p:{id:'p',revision:1,bars:1,beats:4,bpm:120,tracks:[track,{...make('audio'),name:'乙',id:'two'}]},selection}
  let cursor=0,nextId=0
  const React={useMemo:f=>f(),useLayoutEffect:f=>{},createContext:()=>({Provider:'provider'}),
    useState(v){const k=cursor++;if(!(k in hooks))hooks[k]=typeof v==='function'?v():v;return [hooks[k],x=>{hooks[k]=x}]},
    useRef:v=>hooks[cursor++]??(hooks[cursor-1]={current:v})}
  const h=(type,props,...children)=>{const node={type,props:props||{},children};nodes.push(node);return node}
  const editor=runInNewContext(src+'\n MusicEditor',{React,h,musicSilentKey,structuredClone,MusicVocalLanes(){},crypto:{randomUUID:()=>`id${++nextId}`}})
  const onTrackMenu=menu?(...args)=>calls.push(args):undefined
  function render(){
    cursor=0;nodes.length=0
    const result=editor({...state,sfzEngine,onTrackMenu,t:zh=>zh,setSelection:s=>{state.selection=s},edit(label,fn){const copy=structuredClone(state.p);fn(copy);state.p=copy;return true}})
    const score=result.children[0];score.type(score.props)
    const props=fn=>nodes.find(fn)?.props
    return {root:props(x=>x.props.className==='mwEd'),grid:props(x=>x.props['aria-label']==='钢琴卷帘'),
      lane:id=>props(x=>x.props.className==='mwEdLane'&&x.props.key===id),
      current:props(x=>x.type==='strong'&&x.props.title?.startsWith(track.name)),
      slider:label=>props(x=>x.type==='input'&&x.props['aria-label']===label),
      tool:label=>props(x=>x.type==='button'&&(x.props['aria-label']===label||x.children[0]===label)),
      alert:nodes.find(x=>x.props.role==='alert')?.children[0]}
  }
  const event=(tick,key,target)=>({clientX:tick,clientY:(127.5-key)*19,button:0,pointerId:1,preventDefault(){},stopPropagation(){},
    target:{dataset:{note:target}},currentTarget:{focus(){},setPointerCapture(){},getBoundingClientRect:()=>({left:0,top:0,width:1920,height:128*19})}})
  function drag(from,to){const ui=render();ui.grid.onPointerDown(event(...from));ui.root.onPointerMove(event(...to));ui.root.onPointerUp(event(...to))}
  return {render,calls,state,drag,notes:()=>state.p.tracks[0].notes}
}

test('note pencil clicks and drags on pitched, unsupported and drum tracks; right click still deletes just one',()=>{
  for(const tr of [make('drums'),make('keys','pianoteq'),make('keys'),make('guitar','agml'),make('bass','abpl')]){
    const {render,drag,notes}=mount(tr)
    const tools=render();assert.equal(tools.tool('音符画笔').disabled,false)
    if(tr.kind==='drums')assert.equal(tools.tool('音高画笔'),undefined)
    else assert.equal(tools.tool('音高画笔').disabled,tr.instrument!=='builtin')
    tools.tool('音符画笔').onClick();assert.equal(render().tool('音符画笔')['aria-pressed'],true)
    drag([120,60],[120,60]);drag([780,63],[400,63])
    assert.deepEqual(Array.from(notes(),x=>[x.start,x.key,x.duration]),[[120,60,120],[360,63,480]])
    render().grid.onContextMenu({target:{dataset:{note:notes()[0].id}},currentTarget:{focus(){}},preventDefault(){},stopPropagation(){}})
    assert.equal(notes().length,1);assert.equal(notes()[0].key,63)
  }
})

test('a gray note can be moved back into range without changing the patch or note identity',()=>{
  const tr=make('guitar','agml',[n('a',0,39)])
  tr.sourcePolicy={instrument:'agml',silentKeys:[39]}
  const {state,drag,notes}=mount(tr)
  assert.equal(musicSilentKey(tr,notes()[0]),true)
  drag([60,39,'a'],[60,40,'a'])
  assert.equal(notes()[0].key,40);assert.equal(notes()[0].id,'a')
  assert.equal(musicSilentKey(state.p.tracks[0],notes()[0]),false)
  assert.deepEqual(state.p.tracks[0].sourcePolicy,tr.sourcePolicy)
})

test('roll handles pitch pen, erase and undo, and enforces channel restrictions when writing another note',()=>{
  for(const tr of [make('keys'),make('guitar','sfz-test'),make('vocal')]){
    tr.notes.push(n('a',0,60));const {render,drag,notes}=mount(tr)
    render().tool('音高画笔').onClick();drag([0,60,'a'],[240,61]);assert.equal(notes()[0].bend.at(-1)[1],100)
    render().tool('擦除音高').onClick();drag([0,60,'a'],[240,60]);assert.equal(notes()[0].bend,undefined)
    render().tool('撤销上笔').onClick();assert.equal(notes()[0].bend.at(-1)[1],100)
    if(tr.kind!=='vocal'){
      render().tool('音符画笔').onClick();drag([0,64],[240,64]);assert.equal(notes().length,tr.kind==='keys'?2:1)
      if(tr.kind==='guitar')assert.match(render().alert,/通道弯音/)
    }
  }
})

test('arrangement lane and lower name forward the right track and viewport position without selection or mixer changes',()=>{
  const {render,calls,state}=mount(make()),ui=render(),before=structuredClone(state)
  let prevented=0,stopped=0
  const e={clientX:130,clientY:228,preventDefault(){prevented++},stopPropagation(){stopped++},target:{getBoundingClientRect:()=>({left:10,width:20,bottom:60})}}
  ui.lane('two').onContextMenu(e);ui.current.onContextMenu(e);ui.lane('two').onKeyDown({...e,key:'F10',shiftKey:true})
  ui.current.onKeyDown({...e,key:'ContextMenu'});ui.current.onKeyDown({...e,key:'Enter'})
  assert.deepEqual(calls,[['two',130,228],['one',130,228],['two',20,60],['one',20,60]])
  assert.equal(prevented,4);assert.equal(stopped,4);assert.deepEqual(state,before)
  assert.equal(mount(make(),{menu:false}).render().lane('two').onContextMenu,undefined)
})

test('lower mix tab has vertical gain, effects and master, with independent horizontal pan',()=>{
  const {render,state}=mount({...make(),gain:0,pan:0,fx:{low:0,mid:0,high:0,compress:0,reverb:0,delay:0}})
  state.p.master=0;render().tool('混音').onClick()
  const adjust=(label,v)=>render().slider(label).onChange({currentTarget:{value:String(v)}})
  for(const label of ['增益','低频','压缩','总线'])assert.equal(render().slider(label)['aria-orientation'],'vertical')
  assert.equal(render().slider('声像')['aria-orientation'],'horizontal')
  adjust('增益',-4.1);adjust('声像',.4);adjust('压缩',.2);adjust('总线',-3)
  const part=state.p.tracks[0];assert.equal(part.gain,-4.1);assert.equal(part.pan,.4);assert.equal(part.fx.compress,.2);assert.equal(state.p.master,-3)
  render().slider('增益').onDoubleClick();assert.equal(state.p.tracks[0].gain,0)
})
