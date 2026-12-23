// The scale represents the stored fader setting, not an audio level meter.
const musicMixTicks=[12,6,0,-6,-12,-24,-36,-48,-60]
function musicMixPosition(db){return (db+60)/72*100+'%'}

// dBFS, not an integrated LUFS measurement. Fast attack, slower release and
// an independent peak hold so a brief drum hit is visible between fader edits.
export function musicMeterSample(data,prior,now){
  let sum=0,max=0
  for(let i=0;i<data.length;i++){
    const x=data[i];sum+=x*x;max=Math.max(max,Math.abs(x))
  }
  const rms=Math.max(-60,10*Math.log10(sum/data.length||0))
  const peak=Math.max(-60,20*Math.log10(max))
  const value=Math.max(rms,(prior?.value??-60)-32*(now-(prior?.time??now))/1000)
  const held=prior?prior.peak-26*Math.max(0,now-Math.max(prior.until,prior.time))/1000:-60
  return {time:now,value,peak:Math.max(peak,held),until:peak>=held?now+550:prior.until}
}

export function musicMeterTap(source){
  const audio=source.context,split=audio.createChannelSplitter(2)
  const sides=[0,1].map(i=>{
    const analyser=audio.createAnalyser();analyser.fftSize=2048
    const samples=new Float32Array(analyser.fftSize)
    split.connect(analyser,i)
    let prior
    return now=>{analyser.getFloatTimeDomainData(samples);return prior=musicMeterSample(samples,prior,now)}
  })
  source.connect(split)
  return {read:now=>sides.map(fn=>fn(now)),close(){
    // Stopping playback may have already detached this bus.
    try{source.disconnect(split)}catch{}split.disconnect()
  }}
}

function MusicStereoMeter({id,source,label,t}){
  const root=React.useRef(null)
  const hint=label+' · '+t('左右声道 RMS / 峰值（dBFS）','L/R RMS / peak (dBFS)')
  React.useLayoutEffect(()=>{
    const box=root.current,lanes=Array.from(box.children)
    let raf,tap,node,last=-Infinity,report=-Infinity
    const reset=()=>{
      tap?.close();tap=null;node=null;report=-Infinity
      for(const lane of lanes){lane.removeAttribute('style');lane.setAttribute('aria-valuenow','-60');lane.setAttribute('aria-valuetext',t('无信号','No signal'))}
      box.dataset.over='false';box.title=hint
    }
    function draw(now){
      raf=requestAnimationFrame(draw)
      if(now-last<30)return
      last=now
      const current=source(id)??null
      if(node!==current){reset();if(current){node=current;tap=musicMeterTap(node)}}
      if(!tap)return
      const levels=tap.read(now),text=[]
      for(const [i,{value,peak}] of levels.entries()){
        const lane=lanes[i],css=lane.style
        css.setProperty('--cut',(12-Math.min(12,value))/72*100+'%')
        css.setProperty('--peak',peak<=-60?'-4px':`min(calc(100% - 2px), ${musicMixPosition(peak)})`)
        css.setProperty('--mark',peak>=-3?'var(--red)':peak>=-12?'var(--amber)':'var(--green)')
        if(now-report>=200){
          const fmt=db=>db<=-60?'−∞':db.toFixed(1)
          const reading=`${fmt(value)} / ${fmt(peak)} dBFS`
          lane.setAttribute('aria-valuenow',Math.min(12,value).toFixed(1));lane.setAttribute('aria-valuetext',reading)
          text.push((i?'R ':'L ')+reading)
        }
      }
      box.dataset.over=String(levels.some(x=>x.peak>=0))
      if(text.length){report=now;box.title=hint+'\n'+text.join('\n')}
    }
    reset();if(source)raf=requestAnimationFrame(draw)
    return ()=>{if(raf!=null)cancelAnimationFrame(raf);reset()}
  },[id,source,hint])
  return h('div',{className:'mwMixMeters',ref:root,title:hint},...['L','R'].map(side=>h('div',{
    key:side,className:'mwMixMeter',role:'meter','aria-label':hint+' · '+side,'aria-valuemin':-60,'aria-valuemax':12,'aria-valuenow':-60})))
}

export function MusicMixerStrip({tk,numbered,update,details,t,onTrackMenu,meterSource}){
  const master=tk.kind==='master'
  const label=what=>numbered+' · '+what
  const id=numbered.match(/^(\d+)\s*·\s*/)?.[1]
  const gain=tk.gain.toFixed(1),pan=Math.round(tk.pan*100)
  const balance=pan===0?t('居中','Center'):(pan<0?t('左 ','L '):t('右 ','R '))+Math.abs(pan)
  const type=({vocal:t('歌声','Vocal'),audio:t('音频','Audio'),guitar:t('吉他','Guitar'),drums:t('鼓组','Drums'),
    keys:t('键盘','Keys'),bass:t('贝斯','Bass'),pad:t('铺底','Pad'),bell:t('钟琴','Bell')})[tk.kind]||tk.kind
  const status=tk.mute?(tk.solo?t('静音优先','Mute first'):t('已静音','Muted')):tk.solo?t('独奏中','Solo'):type
  const toggle=(key,text,title)=>h('button',{type:'button',className:'mwbt','data-mix-switch':key,
    title:label(title),'aria-label':label(title),'aria-pressed':!!tk[key],onClick:()=>update(key,!tk[key])},text)
  const menu=(e,pointer)=>{
    if(!onTrackMenu)return
    e.preventDefault();e.stopPropagation()
    if(pointer){onTrackMenu(tk.id,e.clientX,e.clientY);return}
    const r=e.currentTarget.getBoundingClientRect();onTrackMenu(tk.id,r.left,r.bottom)
  }
  const changeGain=value=>{
    if(Number.isFinite(value)&&value>=-60&&value<=12&&value!==tk.gain)update('gain',value)
  }
  function faderKey(e){
    // Use the same up/down convention irrespective of the engine's RTL behavior.
    const step=e.shiftKey ? .1 : .5
    const delta={ArrowUp:step,ArrowRight:step,ArrowDown:-step,ArrowLeft:-step,PageUp:6,PageDown:-6}[e.key]
    if(delta===undefined||e.ctrlKey||e.metaKey||e.altKey)return
    e.preventDefault();e.stopPropagation()
    changeGain(Math.min(12,Math.max(-60,Math.round((tk.gain+delta)*10)/10)))
  }
  function enterGain(e){
    const box=e.currentTarget
    if(box.value!==''&&box.checkValidity()&&Number(box.value)!==Number(gain))changeGain(Number(box.value))
    else box.value=gain
  }
  const title=t('音量（dB）','Volume (dB)'),reset=t('双击归零','Double-click to reset')
  return h('section',{className:'mwMixStrip',style:{'--track':tk.color},'aria-label':numbered,'data-muted':tk.mute,'data-master':master||undefined},
    master?h('div',{className:'mwMixName'},numbered):h('button',{className:'mwMixName',type:'button',title:onTrackMenu?label(t('轨道菜单','Track menu')):numbered,
      'aria-label':numbered,'aria-haspopup':onTrackMenu?'menu':undefined,disabled:!onTrackMenu,
      onContextMenu:e=>menu(e,true),onClick:e=>menu(e,e.detail>0),
      onKeyDown:e=>{if(e.key==='ContextMenu'||e.key==='F10'&&e.shiftKey)menu(e,false)}},
      id&&h('span',{className:'mwMixIndex'},id),h('span',{className:'mwline'},id?tk.name:numbered)),
    h('div',{className:'mwMixState mwline'},master?'MASTER':status),
    master?h('div',{className:'mwMixMasterLabel'},t('整首作品','Full mix')):h('div',{className:'mwMixSwitches'},toggle('mute','M',t('静音','Mute')),toggle('solo','S',t('独奏','Solo')),
      toggle('locked',h('svg',{viewBox:'0 0 16 16',width:14,height:14,fill:'none',stroke:'currentColor',strokeWidth:1.5,'aria-hidden':true},
        h('rect',{x:3,y:7,width:10,height:7,rx:1.5}),h('path',{d:tk.locked?'M5 7V5a3 3 0 0 1 6 0v2':'M5 7V5a3 3 0 0 1 6 0'}),h('path',{d:'M8 9.5v2'})),t('锁定轨道','Lock track'))),
    master?h('div',{className:'mwMixPan'},h('div',null,t('总增益','Output')),h('div',{style:{height:20}})):h('div',{className:'mwMixPan'},h('div',null,t('声像','Pan'),h('span',null,balance)),
      h('input',{type:'range',min:-1,max:1,step:.01,value:tk.pan,'aria-label':label(t('声像','Pan')),'aria-valuetext':balance,
        title:label(balance+' · '+t('双击居中','Double-click to center')),onChange:e=>update('pan',+e.target.value),onDoubleClick:()=>update('pan',0)})),
    h('div',{className:'mwMixFader'},
      h('div',{className:'mwMixScale','aria-hidden':true},...musicMixTicks.map(db=>h('span',{key:db,'data-db':db,style:{bottom:musicMixPosition(db)}},db>0?'+'+db:String(db))),
        h('i',{className:'mwMixKnob',style:{bottom:musicMixPosition(tk.gain)}})),
      h(MusicStereoMeter,{id:master?null:tk.id,source:meterSource,label:numbered,t}),
      h('input',{type:'range',min:-60,max:12,step:.1,value:tk.gain,'aria-orientation':'vertical','aria-label':label(title),'aria-valuetext':gain+' dB',
        title:label(gain+' dB · '+reset),onChange:e=>changeGain(+e.target.value),onKeyDown:faderKey,onDoubleClick:()=>changeGain(0)})),
    h('label',{className:'mwMixReadout'},h('input',{type:'number',key:tk.gain,min:-60,max:12,step:.1,defaultValue:gain,
      'aria-label':label(t('输入音量（dB）','Enter volume (dB)')),onBlur:enterGain,onKeyDown:e=>{
        if(e.key==='Escape'||e.key==='Enter'){
          e.preventDefault();e.stopPropagation();if(e.key==='Escape')e.currentTarget.value=gain;e.currentTarget.blur()
        }
      }}),'dB'),
    master?h('div',{className:'mwMixState'},t('立体声','Stereo')):h('details',{className:'mwMixDetails',onToggle:e=>{
      const node=e.currentTarget
      if(node.open&&e.target===node)node.scrollIntoView({block:'nearest',inline:'nearest'})
    }},h('summary',null,t('通道设置','Channel')),h('div',{className:'mwcol'},details)))
}
