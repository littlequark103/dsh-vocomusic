import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync,realpathSync} from 'node:fs'
import {join,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import {runInNewContext} from 'node:vm'
import {Workspace} from './workspace.js'
import {defaults} from './library.js'
import {isLuoTrack,musicSingerWarnings,musicTrackRestrictions} from './shell/track-policy.js'
import {create,manageTrack} from './score.js'

const bank='sf2-0123456789abcdef',preset={bank:8,program:2},voice='beike-0.6.0'
const catalog={a2:true,voices:[{id:voice,available:true,name:'贝壳'}],instruments:[
  {id:'builtin',kinds:['keys','guitar','drums'],available:true,name:'合成'},
  {id:bank,format:'sf2',kinds:['keys','guitar'],available:true,name:'Bank',presets:[{...preset,name:'Test'}]},
  {id:'agml',kinds:['guitar'],available:true,name:'AGML'},{id:'abpl',kinds:['bass'],available:false,name:'ABPL'}]}
async function setup(t){
  const temp=realpathSync(tmpdir()),root=mkdtempSync(join(temp,'vm-track-')),cfg=defaults(),sid='test'
  t.after(()=>{assert.equal(dirname(realpathSync(root)),temp);assert.match(basename(root),/^vm-track-[a-zA-Z0-9]+$/);rmSync(root,{recursive:true})})
  const w=new Workspace(root,()=>cfg);w.library.catalog=async()=>catalog
  const state=()=>w.status(sid,{}),p=()=>state().project
  const run=(a,ui=true)=>w.run(sid,{id:p()?.id,revision:p()?.revision,...a},{ui})
  await run({action:'create',kinds:['keys','keys','vocal','audio'],ops:[{op:'write',track:'vocal',notes:[[0,240,60,77,'春',{bend:[[0,12],[100,20]]}]]}]})
  const manage=(track,op,extra={})=>run({action:'manageTrack',track,op,...extra})
  return {root,w,sid,state,p,cfg,run,manage}
}

test('renaming or replacing a duplicate uses the exact id; invalid choices and stale revisions do not write',async t=>{
  const {p,run,manage}=await setup(t),[a,b,v,sound]=p().tracks
  assert.equal(a.name,b.name)
  await assert.rejects(manage(a.name,'rename',{name:'x'}),/目标轨道/)
  await assert.rejects(manage(b.id,'rename',{name:'   '}),/轨道名/)
  await manage(b.id,'rename',{name:'  第二轨  '});assert.equal(p().tracks[0].name,a.name)
  await run({action:'edit',ops:[{op:'write',track:b.id,notes:[[0,120,65,94]]},{op:'track',track:b.id,set:{gain:-6,pan:.5}}]})
  const version=p().revision,before=p().tracks[1]
  for(const source of [{kind:'bass',instrument:'abpl'},{kind:'keys',instrument:'agml'},{kind:'keys',instrument:bank,preset:{bank:8,program:4}},{kind:'vocal',voice}]){
    await assert.rejects(manage(b.id,'source',{source}))
  }
  await assert.rejects(manage(v.id,'source',{source:{kind:'keys',instrument:'builtin'}}),/分别/)
  await assert.rejects(manage(sound.id,'source',{source:{kind:'keys',instrument:'builtin'}}),/音频/)
  assert.equal(p().revision,version)
  await manage(b.id,'source',{source:{kind:'keys',instrument:bank,preset,name:'不能覆盖原名'}})
  assert.deepEqual(p().tracks[1],{...before,instrument:bank,preset})
  await manage(b.id,'source',{source:{kind:'guitar',instrument:'agml'}})
  assert.deepEqual(p().tracks[1],{...before,kind:'guitar',instrument:'agml'})
  await assert.rejects(manage(b.id,'remove',{confirmed:true,revision:version}),/冲突/)
  await assert.rejects(run({action:'manageTrack',op:'remove',track:b.id,confirmed:true},false),/未知音乐操作/)
})

test('voice changes keep lyrics, pitch and mix; Luo restrictions and existing audio associations are explicit',async t=>{
  const {p,manage,cfg,state,run}=await setup(t),v=p().tracks[2]
  const change=source=>manage(v.id,'source',{source:{kind:'vocal',...source}})
  await change({voice,role:'warm'});assert.equal(p().tracks[2].role,'warm')
  await change({singer:'洛天依'});assert.equal(state().bindings[v.id],'pending');assert.equal(p().tracks[2].voice,undefined)
  await manage(v.id,'rename',{name:'甲'})
  assert.equal(cfg.guideOnly,false)
  const manual=p();manual.tracks[2].notes[0].key=66
  await assert.rejects(run({action:'save',project:manual}),/X Studio/)
  await assert.rejects(change({singer:'洛天依'}),/当前已是/)
  await assert.rejects(manage(v.id,'remove',{confirmed:true}),/导音/)
  await change({voice,role:'bright'});assert.equal(state().bindings[v.id],undefined)
  assert.deepEqual(p().tracks[2],{...v,voice,role:'bright',name:'甲'})
  const draft=p(),part=draft.tracks[2];part.externalVocal={singer:'洛天依',path:'archive.wav'}
  part.xs={singer:'75805007-db40-4125-a22e-87742c6d3e65',lines:[1,2]}
  const data={op:'source',track:v.id,source:{kind:'vocal',voice,role:'natural'}}
  assert.throws(()=>manageTrack(draft,data,false,catalog),/确认解除/);assert(part.externalVocal)
  part.locked=true;assert.throws(()=>manageTrack(draft,{...data,confirmed:true},false,catalog),/解锁/);part.locked=false
  manageTrack(draft,{...data,confirmed:true},false,catalog)
  assert(!isLuoTrack(part));assert(!part.externalVocal);assert.deepEqual(part.xs.lines,[1,2]);assert.deepEqual(part.notes,v.notes)
})

test('delete is confirmed, never affects disk, honors locks, retains history and at least one track',async t=>{
  const {root,p,run,manage,w,sid}=await setup(t),proj=p(),[a,b,v,sound]=proj.tracks
  const path=join(root,'original.wav');writeFileSync(path,'unchanged')
  proj.tracks[3].clips.push({id:'clip1',name:'片段',path,start:0,offset:0,length:1,gain:0,fadeIn:0,fadeOut:0})
  await run({action:'save',project:proj})
  const revision=p().revision
  await assert.rejects(manage(sound.id,'remove'),/确认/)
  await manage(sound.id,'remove',{confirmed:true});assert.equal(p().tracks.length,3)
  assert.equal(readFileSync(path,'utf8'),'unchanged');assert.equal(w.load(w.check(sid,p()),revision).tracks[3].clips[0].path,path)
  await run({action:'edit',ops:[{op:'track',track:a.id,set:{locked:true}},{op:'patch',track:v.id,notes:[[v.notes[0].id,{locked:true}]]}]})
  for(const id of [a.id,v.id])await assert.rejects(manage(id,'remove',{confirmed:true}),/锁/)
  await assert.rejects(manage(a.id,'rename',{name:'x'}),/锁/)
  await manage(b.id,'remove',{confirmed:true});assert.equal(p().tracks[1].id,v.id)
  const single=create({kinds:['keys']});assert.throws(()=>manageTrack(single,{op:'remove',confirmed:true,track:single.tracks[0].id}),/至少/)
})

// Render the actual popup, forms and source picker with a tiny hook harness.
const source=['sound/families.js','shell/track-policy.js','shell/add-track.js','shell/track-menu.js'].map(file=>readFileSync(new URL(file,import.meta.url),'utf8').replace(/^export function /gm,'function ')).join('\n')
function view(){
  let i=0,values=[],effects=[]
  const React={useState:init=>{const k=i++;if(!(k in values))values[k]=init;return [values[k],x=>{values[k]=x}]},useRef:current=>({current}),useLayoutEffect(){},useMemo:fn=>fn(),useEffect:fn=>effects.push(fn)}
  const h=(type,props,...children)=>({type,props:props||{},children})
  const mod=runInNewContext(source+'\n;({MusicTrackMenu,MusicTrackPopup,MusicAddTrack})',{React,h,MusicWindow(){},AbortController})
  const render=(component,props)=>{i=0;effects=[];return component({...props,t:zh=>zh})}
  return {...mod,render,mount:()=>effects.forEach(fn=>fn())}
}
function nodes(x){return !x?.type&&!x?.children?[]:[x,...x.children.flatMap(nodes)]}
test('Luo popup allows replacement only; compatibility is visible before a single explicit unlink action',async()=>{
  const {render,mount,MusicTrackPopup,MusicAddTrack}=view(),p=create({kinds:['vocal','keys']}),tk=p.tracks[0]
  tk.externalVocal={singer:'洛天依',path:'take.wav'}
  tk.notes=[{xs:{vibrato:[1]},vocalCurves:{breathiness:[[0,1]],voicing:[[0,2]]}}]
  const can=musicTrackRestrictions(p,tk,false);assert(can.readOnly&&can.source&&!can.remove)
  const entries=nodes(render(MusicTrackPopup,{tk,can})).filter(x=>x.props.role==='menuitem')
  assert.equal(entries[1].props.disabled,false);assert.equal(entries[2].props.disabled,true)
  const c={rpc:async()=>catalog},calls=[]
  const draw=()=>nodes(render(MusicAddTrack,{target:tk,c,create:(...args)=>calls.push(args)}))
  draw();mount();await Promise.resolve()
  const action=()=>draw().find(x=>x.children[0]==='更换歌手并解绑 WAV')
  assert(action().props.disabled)
  draw().find(x=>x.props.size===7).props.onChange({target:{value:'voice/'+voice+'/warm'}})
  const hints=draw().flatMap(x=>x.children.filter(y=>typeof y==='string')).join(' ')
  assert.match(hints,/贝壳不支持气声/);assert.match(hints,/有声度/);assert.match(hints,/原生颤音/)
  assert.equal(calls.length,0);assert.equal(action().props.disabled,false)
  await action().props.onClick();assert.equal(calls.length,1);assert.equal(calls[0][0].voice,voice);assert.equal(calls[0][1],true)
})
test('warnings are singer-specific and preserve phonemes, X Studio settings and curves',()=>{
  const tk={kind:'vocal',notes:[{phonemes:[{symbol:'zh/a',ticks:1}],vocalCurves:{breathiness:[[0,1]]}}]}
  const old=structuredClone(tk),warnings=(s,symbols)=>musicSingerWarnings(tk,s,x=>x,symbols).join(' ')
  assert.equal(warnings('qixuan-2.7.0',['zh/a']),'');assert.match(warnings(voice,[]),/气声.*zh\/a/)
  assert(!warnings(voice).includes('有声度'));assert.match(warnings('洛天依'),/SVIP3/)
  assert.deepEqual(tk,old)
})
test('popup routes to the correct form; delete does not fire before confirmation and selects adjacent track',async()=>{
  const {render,MusicTrackMenu}=view(),p=create({kinds:['keys','keys','audio']}),target=p.tracks[1],point={track:target.id,id:p.id,revision:0}
  let closed=false,calls=[],state={project:p,selection:{track:target.id,ids:[]}}
  const c={snapshot:()=>state,set:x=>Object.assign(state,x),request:async a=>{calls.push(a);state.project={...p,tracks:p.tracks.filter(x=>x.id!==a.track)}}}
  const draw=()=>render(MusicTrackMenu,{p,point,c,close:()=>{closed=true}})
  const popup=draw(),menu=popup.type(popup.props)
  const entries=nodes(menu).filter(x=>x.props.role==='menuitem');assert.equal(entries.length,3)
  entries[2].props.onClick();const form=draw();assert.equal(calls.length,0)
  await nodes(form).find(x=>x.children[0]==='确认删除轨道').props.onClick()
  assert.equal(calls[0].track,target.id);assert(calls[0].confirmed);assert.equal(state.selection.track,p.tracks[2].id);assert(closed)
})
test('replacement picker lists the right family, commits only explicit choices and preserves SF2 bank numbers',async()=>{
  for(const kind of ['keys','vocal']){
    const {render,mount,MusicAddTrack}=view(),target=create({kinds:[kind]}).tracks[0],c={rpc:async()=>catalog}
    let chosen;const draw=()=>nodes(render(MusicAddTrack,{target,c,create:async s=>{chosen=s}}))
    draw();mount();await Promise.resolve();await Promise.resolve()
    const list=draw().find(x=>x.props.size===7),options=list.children.filter(x=>x?.props?.value).map(x=>x.props.value)
    assert.equal(options.includes('xstudio'),kind==='vocal');assert.equal(options.includes(bank+'/8:2'),kind==='keys')
    assert(draw().find(x=>x.children[0]==='应用更改').props.disabled)
    list.props.onChange({target:{value:kind==='keys'?bank+'/8:2':'voice/'+voice+'/warm'}})
    await draw().find(x=>x.children[0]==='应用更改').props.onClick()
    if(kind==='keys'){assert.equal(chosen.instrument,bank);assert.equal(chosen.preset.bank,8);assert.equal(chosen.preset.program,2)}
    else {assert.equal(chosen.voice,voice);assert.equal(chosen.role,'warm')}
  }
})
