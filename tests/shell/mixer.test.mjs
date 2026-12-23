import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {musicMeterSample,musicMeterTap} from './mixer.js'

// Exercise the same closure that the client build creates, including real handlers.
const src=['desk.js','mixer.js'].map(name=>readFileSync(new URL(name,import.meta.url),'utf8').replace(/^export function /gm,'function ')).join('\n')
const h=(type,props,...children)=>({type,props:props||{},children})
const {strip,css}=runInNewContext(src+'\n;({strip:MusicMixerStrip,css:musicDialogCSS})',{h})
const event={preventDefault(){},stopPropagation(){}}
function mount(patch={}){
  const tk={id:'v2',kind:'vocal',name:'主唱',color:'#ab0123',gain:-5,pan:-.2,mute:false,solo:false,locked:false,...patch}
  const changes=[],menus=[],details=h('button',{onClick:()=>changes.push('details')},'绑定干声')
  const tree=strip({tk,numbered:'02 · '+tk.name,details,t:zh=>zh,update:(k,v)=>changes.push([k,v]),onTrackMenu:(...args)=>menus.push(args)})
  const nodes=[]
  function visit(node){if(node?.props){nodes.push(node);node.children.forEach(visit)}}
  visit(tree)
  const find=(key,value)=>nodes.find(n=>n.props[key]===value)
  const fader=find('aria-orientation','vertical').props
  return {tk,tree,changes,menus,nodes,details,find,fader,key:(key,extra)=>fader.onKeyDown({...event,key,...extra})}
}

test('shared mixer stays in one scrollable row; floating fader and dB marks use the same non-inverted scale',()=>{
  assert.match(css,/\.mwMixerGrid\{[^}]*row nowrap[^}]*overflow-x:auto/)
  assert.match(css,/\.mwMixFader input\[type=range\]\{[^}]*writing-mode:vertical-lr;direction:rtl/)
  for(const [gain,position] of [[-60,0],[-24,50],[0,100*5/6],[12,100]]){
    const {tree,find,fader,nodes}=mount({gain})
    assert.equal(tree.props.style['--track'],'#ab0123')
    const bottom=find('className','mwMixKnob').props.style.bottom
    assert(bottom.endsWith('%')&&Math.abs(parseFloat(bottom)-position)<1e-8)
    assert.equal(find('data-db',gain).props.style.bottom,bottom)
    assert.equal(fader.value,gain);assert.equal(fader.min,-60);assert.equal(fader.max,12)
    assert.equal(fader['aria-valuetext'],gain.toFixed(1)+' dB')
    assert.equal(nodes.find(n=>n.type?.name==='MusicStereoMeter').props.id,'v2')
  }
})

test('gain and pan remain operable when score locked; keyboard, pointer, reset and limits',()=>{
  const {key,changes,find,fader}=mount({locked:true})
  key('ArrowUp');key('ArrowDown',{shiftKey:true});key('PageUp');key('PageDown');key('Tab')
  fader.onChange({target:{value:'-31.6'}});fader.onDoubleClick()
  const pan=find('aria-label','02 · 主唱 · 声像').props
  assert.equal(pan['aria-valuetext'],'左 20');pan.onChange({target:{value:'0.34'}});pan.onDoubleClick()
  assert.deepEqual(changes,[['gain',-4.5],['gain',-5.1],['gain',1],['gain',-11],['gain',-31.6],['gain',0],['pan',.34],['pan',0]])
  const max=mount({gain:12});max.key('ArrowUp');max.fader.onChange({target:{value:'13'}});assert.deepEqual(max.changes,[])
  const min=mount({gain:-59});min.key('PageDown');assert.deepEqual(min.changes,[['gain',-60]])
})

test('master fader has gain only, with no synthetic track switches, pan or source control',()=>{
  const {fader,nodes,changes}=mount({kind:'master',gain:0,pan:0})
  assert.equal(nodes.find(n=>n.type?.name==='MusicStereoMeter').props.id,null)
  assert(!nodes.some(x=>x.type==='button'||x.type==='details'))
  assert.equal(nodes.filter(x=>x.props.type==='range').length,1)
  fader.onChange({target:{value:'-3.1'}});assert.deepEqual(changes,[['gain',-3.1]])
})
test('meter: dBFS from samples, silence floor, fast attack, peak hold, decay and overload',()=>{
  const quiet=new Float32Array(2048),hit=quiet.slice();hit[0]=1
  const zero=musicMeterSample(quiet,null,0);assert.equal(zero.value,-60);assert.equal(zero.peak,-60)
  const impulse=musicMeterSample(hit,zero,10);assert.equal(impulse.peak,0);assert.ok(Math.abs(impulse.value+33.1133)<.001)
  const decay=musicMeterSample(quiet,impulse,410);assert.equal(decay.peak,0);assert.ok(decay.value<impulse.value)
  const settled=musicMeterSample(quiet,decay,4000);assert.equal(settled.peak,-60);assert.equal(settled.value,-60)
  const loud=musicMeterSample([1.5,-1.5],settled,4010);assert.ok(loud.peak>3&&loud.value>3)
})
test('meter: independent stereo taps leave the audio destination connected on cleanup',()=>{
  const dest={},links=new Set([dest]),nodes=[]
  const split={connect(n,i){nodes[i]=n},disconnect(){nodes.length=0}}
  const source={connect(n){links.add(n)},disconnect(n){assert.equal(n,split);links.delete(n)},context:{
    createChannelSplitter(n){assert.equal(n,2);return split},
    createAnalyser(){return {getFloatTimeDomainData(a){assert.equal(a.length,2048);a.fill(this===nodes[0] ? .5 : -.125)}}}
  }}
  const tap=musicMeterTap(source);assert.equal(links.size,2)
  const [left,right]=tap.read(0);assert.ok(Math.abs(left.value+6.0206)<.001);assert.ok(Math.abs(right.value+18.0618)<.001)
  tap.close();assert.deepEqual([...links],[dest]);assert.equal(nodes.length,0)
})
test('numeric input commits on Enter; Escape, blank and out-of-range edits leave the score alone',()=>{
  const {changes,find}=mount(),input=find('type','number').props
  const box={checkValidity:()=>Number(box.value)>=-60&&Number(box.value)<=12,blur:()=>input.onBlur({currentTarget:box})}
  for(const [value,key] of [['','Enter'],['13','Enter'],['-12','Escape']]){
    box.value=value;input.onKeyDown({...event,currentTarget:box,key});assert.equal(box.value,'-5.0')
  }
  box.value='-2.5';input.onKeyDown({...event,currentTarget:box,key:'Enter'})
  assert.deepEqual(changes,[['gain',-2.5]])
})

test('switches keep their real state; supplied controls and menu get the exact track id and coordinates',()=>{
  const {find,changes,menus,nodes,details}=mount({mute:true,solo:true})
  for(const k of ['mute','solo','locked']){
    const button=find('data-mix-switch',k).props
    assert.equal(button['aria-pressed'],k!=='locked');button.onClick()
  }
  assert.equal(find('className','mwMixState mwline').children[0],'静音优先')
  assert(nodes.includes(details));details.props.onClick()
  assert.deepEqual(changes,[['mute',false],['solo',false],['locked',true],'details'])
  const name=find('className','mwMixName').props
  assert.equal(name['aria-label'],'02 · 主唱');assert.equal(find('className','mwMixIndex').children[0],'02')
  name.onContextMenu({...event,clientX:42,clientY:63})
  const currentTarget={getBoundingClientRect:()=>({left:90,bottom:150})}
  name.onKeyDown({...event,currentTarget,key:'F10',shiftKey:true});name.onClick({...event,currentTarget,detail:0})
  assert.deepEqual(menus,[['v2',42,63],['v2',90,150],['v2',90,150]])
})
