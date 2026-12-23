import {uid,end,valid,track,blank,sec} from './base.js'
import {isDeepStrictEqual as same} from 'node:util'
import {isAbsolute} from 'node:path'
import {sourceId,validPreset} from './library.js'
import {manualFields,cautionFields} from './manual.js'
import {applyLayer,validateLayers} from './layers.js'
import {validateExternal,externalStatus,vocalScoreChanged} from './external.js'
import {isLuoTrack,musicTrackRestrictions} from './shell/track-policy.js'
export function assert(v,m){if(!v)throw Error(m)}
export function create(a){
  const p=blank()
  for(const key of ['title','bpm','beats','bars','key','tempo','markers'])if(a[key]!=null)p[key]=a[key]
  if(a.kinds)p.tracks=a.kinds.map(k=>track(k))
  // An explicit empty list means build exactly the requested cast, no starter tracks.
  if(p.tracks.length||a.ops?.[0]?.op!=='addTrack')validate(p)
  return a.ops?applyOps(p,a.ops):p
}
function validateAssets(p){
  // Check shape only. Missing media must not prevent opening a project to
  // relink it. Workspace and renderer perform the actual path checks.
  const rows=p.assets??[],assets=new Map()
  assert(Array.isArray(rows)&&rows.length<=4096,'素材表无效或超过 4096 项')
  for(const row of rows){
    assert(row&&typeof row.id==='string'&&/^[\w-]{1,100}$/.test(row.id)&&!assets.has(row.id),'素材 ID 无效或重复')
    assert(typeof row.path==='string'&&isAbsolute(row.path)&&/\.(wav|mp3|flac|ogg|m4a)$/i.test(row.path)&&typeof row.name==='string'&&row.name.length<=150,'素材路径或名称无效')
    assert(Number.isFinite(row.duration)&&row.duration>=.001&&row.duration<=1800&&typeof row.sha256==='string'&&/^[0-9a-f]{64}$/.test(row.sha256),'音频素材应在 30 分钟内且具有有效指纹')
    assert(['reference','audio','vocalReference','backing'].includes(row.role),'素材用途无效')
    assets.set(row.id,row)
  }
  let backing=false
  for(const t of p.tracks){
    if(t.backing!==undefined)assert(typeof t.backing==='boolean'&&t.kind==='audio','仅音频轨可以指定伴奏')
    if(t.backing){assert(!backing&&t.assetId,'只允许一条已登记的伴奏轨');backing=true}
    if(t.assetId===undefined)continue
    const asset=assets.get(t.assetId)
    assert(t.kind==='audio'&&asset,'音频轨引用的素材不存在')
    for(const c of t.clips){
      assert(c.path===asset.path&&c.offset+c.length<=asset.duration+.000001,'音频片段与素材不符或超出原始时长')
      if(c.skipSeconds!==undefined)assert(Number.isFinite(c.skipSeconds)&&c.skipSeconds>=0&&c.skipSeconds<=1800,'音频偏移无效')
    }
  }
}
export function validate(p){valid(p);validateAssets(p);assert(Buffer.byteLength(JSON.stringify(p))<=48*1024*1024,'工程超过 48 MB');for(const t of p.tracks){
  validateExternal(t)
  validateLayers(t)
  if(t.sourcePolicy!=null){
    const x=t.sourcePolicy
    assert(!['vocal','audio'].includes(t.kind)&&x.instrument===t.instrument&&!!x.instrument&&x.bank===t.preset?.bank&&x.program===t.preset?.program,'播放策略与音源不匹配')
    for(const k of ['silentKeys','switches','ignoreSwitches'])if(x[k]!=null)assert(Array.isArray(x[k])&&x[k].length<=176&&x[k].every(v=>Number.isInteger(v)&&v>=-24&&v<=151),'播放策略音高无效')
    for(const k of ['ignorePitch','ignoreTuning'])if(x[k]!=null)assert(typeof x[k]==='boolean','奏法设置无效')
  }
  assert(t.name.length<=150&&[t.mute,t.solo,t.locked].every(v=>typeof v==='boolean'),'请检查轨道状态');assert(!t.instrument||sourceId(t.instrument),'未知音源：请用 sources 查询 ID');assert(!t.voice||/^[\w.\-]{1,80}$/.test(t.voice),'声库 ID 无效')
  if(t.preset!=null)assert(t.instrument?.startsWith('sf2-')&&validPreset(t.preset),'SF2 需 bank 0–16383、program 0–127')
  if(t.transpose!==undefined)assert(Number.isInteger(t.transpose)&&Math.abs(t.transpose)<=24,'移调须为 ±24 内整数半音')
  if(t.tuningCents!==undefined)assert(Number.isFinite(t.tuningCents)&&Math.abs(t.tuningCents)<=100,'微调须为 ±100 音分以内')
  if(t.performance!==undefined){
    const value=t.performance
    assert(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>k==='attack'||k==='dynamics'),'只支持触键和力度映射')
    assert([undefined,'soft','normal','firm'].includes(value.attack)&&[undefined,'natural','even','wide'].includes(value.dynamics),'演奏参数无效')
  }
  let last=-1;for(const [tick,db] of t.automation||[]){assert(Number.isInteger(tick)&&tick>last&&tick<=end(p)&&Number.isFinite(db)&&db>=-60&&db<=12,'自动化增益越界');last=tick}
  for(const n of t.notes){assert((n.lyric==null||n.lyric.length<=100)&&(n.pinyin==null||typeof n.pinyin==='string'&&n.pinyin.length<=60)&&(n.consonant==null||Number.isFinite(n.consonant)&&n.consonant>=0&&n.consonant<=n.duration)&&(n.tail_cents==null||Number.isFinite(n.tail_cents)&&Math.abs(n.tail_cents)<=1200),'歌词、发音或尾音异常')}
}return p}
export function resolveTrack(p,id){let list=p.tracks.filter(t=>t.id===id||t.name===id);if(!list.length)list=p.tracks.filter(t=>t.kind===(id==='主唱'?'vocal':id));assert(list.length===1,'请指定唯一轨名或轨道 ID：'+id);return list[0]}
export function rangeOf(p,r){if(!r)return [0,end(p)];assert(Array.isArray(r)&&r.length===2&&r.every(Number.isInteger)&&r[0]>=0&&r[1]<=end(p)&&r[0]<r[1],'区间应为 [起点,终点) 绝对 tick');return r}
const intersects=(n,[a,b])=>n.start<b&&n.start+n.duration>a
const protectedNote=n=>!!n.locked
function assign(target,patch,keys){assert(patch&&typeof patch==='object'&&!Array.isArray(patch),'需要 set 对象');for(const [k,v] of Object.entries(patch)){assert(keys.split(' ').includes(k),'不可设置 '+k);target[k]=v}}
const noteKeys='key start duration velocity lyric pinyin consonant tail_cents bend phonemes vocalCurves locked'
const trackKeys='name gain pan mute solo color locked fx instrument preset voice role automation singer transpose tuningCents performance rig'
export function checkAddedSources(ops,catalog){
  for(const spec of ops){
    if(spec.op!=='addTrack')continue
    if(spec.voice!=null)assert(catalog.a2&&catalog.voices?.some(v=>v.available&&!v.disabled&&v.id===spec.voice),'本地歌手已停用或不存在，请刷新音源库')
    if(spec.instrument!=null){
      const item=catalog.instruments.find(v=>v.id===spec.instrument)
      assert(item?.available&&!item.disabled&&item.kinds.includes(spec.kind),'采样已停用、不可用或与所选轨型不符')
      if(spec.preset!=null){
        assert(item.presets?.some(v=>v.bank===spec.preset.bank&&v.program===spec.preset.program),'此音色库中没有所选预设，请刷新音源库')
        if(spec.preset.bank===128&&item.kinds.includes('drums'))assert(spec.kind==='drums','此 SF2 鼓组预设请用 drums 轨')
      }
    }
  }
}
// Initial, editable mixer positions, not render-time normalization. In the
// shared pack the steel guitar is hot at strong attacks; the kit has brief
// transients. Keep bass at unity. Never infer a level from instrument family.
const startingGains=new Map([
  ['sfz-34d5189412e9edc8',-1], // Meta Piano
  ['sfz-9225c7bbc0e99b92',-3], // Meta Steel Guitar
  ['salamander',4]
])
export function initializeFragmentGains(source,implicitGains,baseline){
  const implicit=new Set(implicitGains)
  for(const t of source.tracks){
    if(!implicit.has(t.id)||t.gain!==0||!startingGains.has(t.instrument))continue
    // Keep the *source* fader for existing IDs: three-way sync can then
    // preserve a local mix, including a kit added before these defaults.
    t.gain=baseline?.tracks.find(old=>old.id===t.id)?.gain??startingGains.get(t.instrument)
  }
}
function newTrack(o){
  const t=track(o.kind,o.name)
  if(o.gain!==undefined)t.gain=o.gain
  else if(startingGains.has(o.instrument))t.gain=startingGains.get(o.instrument)
  if(o.kind==='vocal'){
    assert(o.instrument==null&&o.preset==null,'歌声轨请选择歌手而非采样乐器')
    if(o.singer!=null){
      assert(o.singer==='洛天依'&&o.voice==null&&o.role==null,'洛天依为独立的 X Studio 轨，不能混用本地声库')
      t.pendingSinger='洛天依';delete t.voice;delete t.role
    }else{
      if(o.voice!=null){assert(['qixuan-2.7.0','beike-0.6.0'].includes(o.voice),'未知歌手');t.voice=o.voice}
      if(o.role!=null){assert(['natural','warm','bright'].includes(o.role),'未知角色音色');t.role=o.role}
    }
  }else{
    assert(o.voice==null&&o.singer==null&&o.role==null,'只有人声轨可以分配歌手')
    if(o.instrument!=null){assert(o.kind!=='audio'&&sourceId(o.instrument),'无效采样轨');t.instrument=o.instrument}
    if(o.preset!=null){assert(validPreset(o.preset)&&t.instrument?.startsWith('sf2-'),'无效 SF2 预设');t.preset={bank:o.preset.bank,program:o.preset.program}}
  }
  return t
}

// Owner menu commands are narrower than a raw project save. Resolve only the id
// captured at menu open, never fall back to a duplicate name or a track index.
export function manageTrack(p,a,guideOnly,catalog){
  const index=p.tracks.findIndex(t=>t.id===a.track)
  assert(index>=0,'目标轨道已变化，请重新选择')
  const t=p.tracks[index],can=musicTrackRestrictions(p,t,guideOnly)
  assert(!t.locked,'请先解锁轨道')
  if(a.op==='rename'){
    assert(typeof a.name==='string'&&a.name.trim()&&a.name.trim().length<=150&&!/[\x00-\x1f\x7f]/.test(a.name),'请输入 1–150 个字符的轨道名')
    const label=`重命名 · ${t.name} → ${a.name.trim()}`
    t.name=a.name.trim();return label
  }
  if(a.op==='remove'){
    assert(!can.readOnly,'洛天依谱面只读，请先在设置中开启「人声只听导音」')
    assert(a.confirmed===true,'请先确认删除轨道')
    assert(!can.lockedNotes,'此轨含锁定音符，请先解锁')
    assert(can.remove,'工程至少保留一条轨道')
    p.tracks.splice(index,1)
    return `删除轨道 · ${t.name}`
  }
  assert(a.op==='source'&&can.source,'音频轨不使用乐器或歌手')
  const spec=a.source
  assert(spec&&typeof spec==='object'&&!Array.isArray(spec),'请选择音源或歌手')
  assert((t.kind==='vocal')===(spec.kind==='vocal')&&spec.kind!=='audio','歌声和器乐须分别换源')
  if(t.kind==='vocal'){
    assert(spec.voice||spec.singer,'请选择歌手')
    assert(!(spec.singer==='洛天依'&&isLuoTrack(t)),'当前已是洛天依，请直接关联干声')
    if(can.readOnly)assert(spec.voice&&!spec.singer,'只读洛天依轨仅可整轨换用其他歌手')
    if(t.externalVocal||t.take)assert(a.confirmed===true,'请确认解除旧录音关联后更换歌手')
  }else assert(spec.instrument,'请选择乐器音源')
  checkAddedSources([{...spec,op:'addTrack'}],catalog)
  const next=newTrack(spec)
  if(t.kind==='vocal'){
    // A take is singer-specific. Never relabel it as another voice. Preserve all
    // notes, manual marks and X Studio pitch/parameter lines on the same lane.
    for(const k of ['singer','voice','role','externalVocal','pendingSinger','take'])delete t[k]
    if(t.xs)delete t.xs.singer
    if(next.pendingSinger)t.pendingSinger=next.pendingSinger
    else {t.voice=next.voice;t.role=next.role}
    return `更换歌手 · ${t.name}`
  }
  assert(!(next.kind==='drums'&&(t.transpose||t.tuningCents)),'换用鼓组前请先将移调和微调归零')
  delete t.sourcePolicy
  t.kind=next.kind;t.instrument=next.instrument
  if(next.preset)t.preset=next.preset;else delete t.preset
  return `更换乐器 · ${t.name}`
}

export function luoRebindHint(before,after){
  const names=[]
  for(const [i,t] of after.tracks.entries()){
    if(!isLuoTrack(t)||!t.notes.length)continue
    const old=before?.tracks.find(x=>x.id===t.id)
    if(!vocalScoreChanged(before,old,after,t)||externalStatus(after,t)==='current')continue
    names.push(`${String(i+1).padStart(2,'0')}「${t.name.slice(0,48)}」`)
  }
  if(names.length)return `洛天依谱面已更新：${names.slice(0,5).join('、')}${names.length>5?`等 ${names.length} 轨`:''}。请提醒用户写出新版 SVIP3，在 X Studio 从零点重新导出各轨 WAV 干声，再通过「导入 → 歌声谱 / 绑定干声」关联对应轨道。`
}

// Don't use the persistent track lock: faders, effects and selection remain live.
export function protectLuo(before,after,guideOnly,importTrack){
  if(guideOnly===true)return
  const message='洛天依歌声谱只读，请去 X Studio 修改后回录；如需在此改谱，请先到首页设置开启「人声只听导音」。'
  const music=({notes,kind,clips,xs,voice,singer,role,transpose,tuningCents,performance,pendingSinger,externalVocal})=>
    ({notes:notes.map(({hand,manualFields,locked,...note})=>note),kind,clips,xs,voice,singer,role,transpose,tuningCents,performance,pendingSinger,externalVocal})
  for(const old of before.tracks.filter(isLuoTrack)){
    if(old.notes.length)assert(before.bpm===after.bpm&&before.beats===after.beats&&same(before.tempo,after.tempo),message)
    if(old.id===importTrack)continue
    const current=after.tracks.find(t=>t.id===old.id)
    assert(current&&same(music(old),music(current)),message)
  }
}
export function applyOps(p,ops,notices=[]){
  assert(Array.isArray(ops)&&ops.length>0&&ops.length<=256,'请提交 1–256 条修改')
  const alias=new Map(),get=id=>resolveTrack(p,alias.get(id)||id)
  for(const o of ops){
    if(o.op==='project'){assign(p,o.set,'bpm beats bars master title tempo markers key');continue}
    if(o.op==='addTrack'){const t=newTrack(o);if(o.alias){assert(!alias.has(o.alias),'重复别名');alias.set(o.alias,t.id)}p.tracks.push(t);continue}
    const t=get(o.track),r=rangeOf(p,o.range)
    if(o.op==='track'){
      if(t.locked)assert(Object.keys(o.set).every(k=>['gain','mute','solo','pan'].includes(k)),'轨道已锁定')
      if(Object.hasOwn(o.set,'instrument')&&t.instrument!==o.set.instrument)delete t.preset
      if(('instrument' in o.set&&o.set.instrument!==t.instrument)||('preset' in o.set&&!same(t.preset,o.set.preset)))delete t.sourcePolicy
      const patch={...o.set};if(o.set.fx)patch.fx={...t.fx,...o.set.fx}
      if(o.set.performance&&typeof o.set.performance==='object'&&!Array.isArray(o.set.performance))patch.performance={...t.performance,...o.set.performance}
      assign(t,patch,trackKeys);continue
    }
    assert(!t.locked&&t.kind!=='audio','音轨已锁定或不是乐谱轨')
    if(o.op==='performanceLayer'){applyLayer(t,o);continue}
    if(o.ids!=null)assert(Array.isArray(o.ids)&&o.ids.every(id=>typeof id==='string'),'ids 需要音符 ID 数组')
    const ids=o.ids?new Set(o.ids):null
    const items=t.notes.filter(n=>intersects(n,r)&&(!ids||ids.has(n.id)))
    const reviewed=new Set(Array.isArray(o.reviewIds)?o.reviewIds:[]),touched=new Set()
    const safe=n=>{
      assert(!protectedNote(n),'音符已明确锁定，请由用户解锁')
      assert(n.start>=r[0]&&n.start+n.duration<=r[1],'区间切穿音符')
      if(!cautionFields(n).length)return
      const marked=manualFields(n).length||n.legacyFields?.length||n.xs
      if(marked&&o.op!=='patch'&&!(o.op==='transform'&&Array.isArray(o.ids)))assert(reviewed.has(n.id),'批量操作涉及手调：先 read 核对并传 reviewIds，或用 patch 定点修改。')
      touched.add(n.id)
    }
    if(o.op==='clean'){
      assert(t.kind!=='vocal'&&o.range&&!o.ids&&items.length===o.expected,'仅整理器乐；先 read 并指定 range 与 expected 原音数')
      const last=new Map(),drop=new Set()
      for(const n of [...items].sort((a,b)=>a.start-b.start)){
        const prev=last.get(n.key)
        if(prev&&prev.start===n.start){safe(prev);safe(n);prev.velocity=Math.max(prev.velocity,n.velocity);prev.duration=Math.max(prev.duration,n.duration);drop.add(n);continue}
        if(prev&&prev.start+prev.duration>n.start&&o.trim===true){safe(prev);safe(n);prev.duration=n.start-prev.start}
        last.set(n.key,n)
      }
      t.notes=t.notes.filter(n=>!drop.has(n))
    }else if(o.op==='write'||o.op==='replace'){
      if(o.op==='replace'){assert(o.range&&!o.ids&&o.expected===items.length,'先读取目标区间并提交 expected 原音符数');items.forEach(safe);const removed=new Set(items);t.notes=t.notes.filter(n=>!removed.has(n))}
      const repeat=o.repeat??1;assert(Array.isArray(o.notes)&&o.notes.length<=10000&&Number.isInteger(repeat)&&repeat>=1&&repeat<=512&&o.notes.length*repeat+t.notes.length<=100000,'请分批写入音符')
      for(let i=0;i<repeat;i++)for(const row of o.notes){
        const n={id:uid()};if(Array.isArray(row)){
          const [start,duration,key,velocity=90,lyric,detail]=row;Object.assign(n,{start,duration,key,velocity});if(lyric!=null)n.lyric=lyric;if(detail)assign(n,detail,'pinyin consonant tail_cents bend phonemes vocalCurves locked')
        }else assign(n,row,noteKeys)
        n.start+=i*(o.step??0);assert(n.start>=r[0]&&n.start+n.duration<=r[1],'写入超出目标范围');t.notes.push(n)
      }
    }else if(o.op==='patch'){
      const map=new Map(items.map(n=>[n.id,n]));for(const [id,patch] of o.notes){const n=map.get(id);assert(n,'音符未找到');safe(n);assign(n,patch,noteKeys)}
    }else if(o.op==='transform'){
      assert((o.range||o.ids)&&items.length,'请指定变换范围或音符');for(const n of items){safe(n);n.start+=o.shift??0;n.key+=o.semitones??0;n.velocity+=o.velocityDelta??0}
    }else if(o.op==='copy'){
      const dest=get(o.dest);assert(!dest.locked&&dest.kind!=='audio'&&o.range&&items.length&&dest.notes.length+items.length<=100000,'复制需有源范围和可写目标轨');for(const n of items){const {start,duration,key,velocity,lyric}=n;dest.notes.push({id:uid(),start:o.at+start-r[0],duration,key:key+(o.semitones||0),velocity,lyric})}
    }else throw Error('未知操作 '+o.op)
    if(touched.size)notices.push(`${t.name} · ${o.op} 涉及 ${touched.size} 个手调或调声音符，原稿仍在版本历史。`)
  }
  validate(p);for(const t of p.tracks){if(t.kind!=='vocal')continue;let last=0;for(const n of t.notes){assert(n.start>=last,'人声重叠，请分轨');last=n.start+n.duration}}
  return p
}
export function manualCheck(old,p){
  assert(same(old.assets,p.assets),'请通过素材导入、替换或重联操作更改素材表')
  const bindings=new Map(old.tracks.map(t=>[t.id,t]))
  for(const t of p.tracks){
    const before=bindings.get(t.id)
    assert(same(before?.expressionLayers,t.expressionLayers),'请通过调教图层操作更改图层和基线')
    assert(before?.assetId===t.assetId&&before?.backing===t.backing,'请通过音频素材操作更改引用及伴奏')
    assert(same(before?.externalVocal,t.externalVocal)&&before?.pendingSinger===t.pendingSinger,'请通过绑定、解绑或待回录操作更改外部干声')
  }
  for(const t of old.tracks){const next=p.tracks.find(n=>n.id===t.id);assert(next,'不可移除原轨道');if(t.locked){const {locked,mute,solo,gain,pan,...a}=t;const {locked:l,mute:m,solo:s,gain:g,pan:b,...rest}=next;assert(same(a,rest),'请先单独解锁轨道并保存')}
    const byId=new Map(next.notes.map(n=>[n.id,n]));for(const n of t.notes)if(n.locked)assert(same({...n,locked:false},{...byId.get(n.id),locked:false}),'请先单独解锁音符')
  }
}
function bindingSummary(p,t){
  if(!t.externalVocal)return
  const {singer,offsetSeconds,duration,path}=t.externalVocal
  return {singer,offsetSeconds,duration,path,status:externalStatus(p,t)}
}
export function summary(p){return {...Object.fromEntries(['id','revision','title','bpm','beats','bars','master','key'].map(k=>[k,p[k]])),tpq:480,duration:sec(p,end(p)),tempo:p.tempo.slice(0,100),markers:p.markers.slice(0,100),warnings:p.warnings?.slice(0,20),tracks:p.tracks.map((t)=>{
  const {id,kind,name,notes,clips,gain,pan,locked,mute,solo,instrument,preset,voice,role,transpose,tuningCents,performance,rig}=t
  return {id,kind,name,gain,pan,locked,mute,solo,instrument,preset,transpose,tuningCents,performance,rig,...(t.sourcePolicy&&{sourcePolicy:t.sourcePolicy}),voice:kind==='vocal'?voice:undefined,role:kind==='vocal'?role:undefined,externalVocal:bindingSummary(p,t),pendingSinger:t.pendingSinger,notes:notes.length,clips:clips.length,protected:locked?notes.length:notes.filter(protectedNote).length,manual:notes.filter(n=>n.hand).length||undefined,...(t.assetId&&{assetId:t.assetId,backing:t.backing===true})}
})}}
export function page(p,a){
  const t=resolveTrack(p,a.track),r=rangeOf(p,a.range),all=t.notes.filter(n=>intersects(n,r)),offset=Math.max(0,a.offset|0),limit=Math.min(256,Math.max(1,a.limit||32))
  const notes=all.slice(offset,offset+limit).map(({xs,...n})=>{
    const caution=cautionFields({...n,xs})
    return {...n,protected:t.locked||protectedNote(n),caution:caution.length?caution:undefined}
  })
  return {id:p.id,revision:p.revision,track:t.id,range:r,total:all.length,offset,next:offset+limit<all.length?offset+limit:null,notes,clips:t.clips.slice(0,limit),fx:t.fx,rig:t.rig,automation:t.automation,transpose:t.transpose,tuningCents:t.tuningCents,performance:t.performance,externalVocal:bindingSummary(p,t),pendingSinger:t.pendingSinger,...(t.assetId&&{assetId:t.assetId,backing:t.backing===true})}
}
