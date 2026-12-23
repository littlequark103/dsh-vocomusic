import {defaultSvipSinger as defaultSinger} from './codec.js';

// Adapter behavior, not a claim about everything the file format can store.
// Do not touch the filesystem, load a singer or synthesize audio to answer this.
const formats={
  svip3:'X Studio 3.0.3 演唱轨；单条整曲伴奏外链，可随包复制',
  eamusic:'母工程与可选快照；音频和音源仍须另存',
  json:'v1 事件谱及扩展轨；不含音频片段、音频轨和快照',
  mid:'SMF 1 音符、歌词、力度、速度与标记；近似 GM 乐器',
  musicxml:'4.0 实响谱、和弦、连线与歌词；不含演唱曲线',
  lrc:'自动断句的演唱歌词和行起点（厘秒）',txt:'自动断句的演唱歌词，无时间戳',
  wav:'PCM 渲染',flac:'无损压缩渲染',mp3:'有损压缩渲染'
};
const score={notes:'native',lyrics:'native',velocity:'native',tempo:'native',markers:'native'};
const expression={pitch:'native',tail:'native',pinyin:'native',consonant:'native',phonemes:'native',vocalCurves:'native'};
const matrices={
  svip3:{...score,notes:'vocalOnly',velocity:'unmapped',tempo:'0.01 BPM',pitch:'float32',tail:'bakedIntoPitch',
    pinyin:'native',consonant:'native',phonemes:'unmapped',vocalCurves:'unmapped',extraLines:'unchangedTimelineOnly',
    singer:'importedIdOrDefaultLuoTianyi',backing:'externalAbsolutePath',mix:'partial',instruments:'unmapped',
    breath:'noGenericMapping',timbre:'noGenericMapping',synthesis:'external',verification:'sourceVsDecoded'},
  eamusic:{...score,...expression,mix:'native',backing:'reference',versions:'optional',media:'notEmbedded',expressionLayers:'native'},
  json:{...score,...expression,mix:'nonAudioTracks',media:'notEmbedded',versions:'unmapped',compatibility:'xEacTracks',expressionLayers:'xEacTracks'},
  mid:{...score,tempo:'integerMicrosecondsPerQuarter',pitch:'unmapped',instruments:'approximateGM',mix:'unmapped'},
  musicxml:{...score,velocity:'roundedDynamics',pitch:'unmapped',mix:'unmapped'},
  lrc:{lyrics:'vocalPhrases',timing:'centisecondLineStart'},txt:{lyrics:'vocalPhrases'}
};

function preview(p,format){
  const svip=format==='svip3',text=format==='lrc'||format==='txt',events=format==='json',
    audio=!Object.hasOwn(matrices,format),master=format==='eamusic';
  const losses={},blockers=new Set();
  let notes=0,lyrics=0,clips=0,selected=0;
  const add=(k,n=1)=>{if(n)losses[k]=(losses[k]||0)+n};
  if(svip){
    for(const c of [p,...(p.tempo||[])])if(c.bpm!==Math.round(c.bpm*100)/100)add('tempoRounded');
    // Match verification: all velocities are unmapped; this counts only values
    // that change when read back with the default velocity of 96.
    losses.velocityUnmapped=0;losses.voiceUnmapped=0;
  }
  for(const t of p.tracks){
    const vocal=t.kind==='vocal',ns=t.notes||[];
    notes+=ns.length;clips+=t.clips?.length||0;
    if(!master&&!events)add('layerControlsOmitted',t.expressionLayers?.items?.length||0);
    if(master||audio)continue;
    if(t.kind==='audio'){add('audioTracksNotSerialized');continue}
    if(text)add('notesNotEditable',ns.length);
    if((svip||text)&&!vocal){if(svip)add('instrumentNotesOmitted',ns.length);continue}
    selected+=ns.length;
    if(events)continue;
    if(text){lyrics+=ns.filter(n=>n.lyric?.trim()&&n.lyric!=='-').length;continue}
    if(t.transpose||t.tuningCents||t.performance?.attack&&t.performance.attack!=='normal'||t.performance?.dynamics&&t.performance.dynamics!=='natural')add('trackTransformsNotBaked');
    if(t.rig||Object.values(t.fx||{}).some(Boolean))add('fxChainsUnmapped');
    if(svip){
      if(t.pendingSinger==='洛天依'&&t.xs?.singer&&t.xs.singer!==defaultSinger)blockers.add('导入歌手 ID 与洛天依目标不一致');
      if(t.xs&&(t.xs.noteCount!==ns.length||ns.some(n=>n.xs?.start!==n.start||n.xs.duration!==n.duration))){
        add('gapSamplesOmitted',t.xs.gaps?.length||0);
        add('parameterSamplesOmitted',Object.values(t.xs.lines||{}).reduce((sum,v)=>sum+v.length,0));
      }
    }
    const last=new Map();
    for(const n of ns.slice().sort((a,b)=>a.start-b.start)){
      if(svip||format==='mid'){
        const lane=svip?'v':n.key;
        if(n.start<last.get(lane))blockers.add(svip?'演唱轨音符重叠，需分轨':'同轨同音重叠，需分轨');
        last.set(lane,n.start+n.duration);
      }
      if(n.phonemes||Object.keys(n.vocalCurves||{}).length)add('voiceUnmapped');
      if(svip){
        if((n.velocity??96)!==96)add('velocityUnmapped');
        if(n.tail_cents)add('tailsBakedIntoPitch');
        const b=n.bend||[];
        if(n.tail_cents&&b.at(-1)?.[0]>=n.duration-1)add('explicitTailOverlaps');
        if(b.at(-1)?.[0]===n.duration){
          add('endpointsMovedOneTick');
          if(b.at(-2)?.[0]===n.duration-1&&b.at(-2)[1]!==b.at(-1)[1])blockers.add('相异末点占用同一 tick，请合并 duration−1 和 duration 的曲线点');
        }
        if(b.some(([x],i)=>i&&x<=b[i-1][0]))blockers.add('弯音时间必须严格递增');
      }else{
        if(n.bend?.length||n.tail_cents)add('pitchNotesUnmapped');
        if(n.pinyin||n.consonant)add('pronunciationUnmapped');
        if(format==='musicxml'&&t.kind!=='drums'&&n.key<12)blockers.add('MusicXML 非鼓音须为 MIDI 12–127');
      }
    }
  }
  if(audio)add('notesNotEditable',notes);
  if(!audio&&!master)add('audioClipsNotSerialized',clips);
  if(text&&!lyrics)blockers.add('缺少可输出的演唱歌词');
  if(!text&&!audio&&!master&&!selected)blockers.add(svip?'缺少含音符的演唱轨':'没有可写的音符');
  return {id:p.id,revision:p.revision,notes,clips,losses,blockers:[...blockers]};
}

export function exportCapabilities(p,a={}){
  let format=String(a.format??'svip3').trim().toLowerCase();
  if(format==='midi')format='mid';
  if(!Object.hasOwn(formats,format))throw Object.assign(Error(`未知导出格式，请选 ${Object.keys(formats).join('/')}`),{code:'UNSUPPORTED_FORMAT'});
  const matrix=Object.hasOwn(matrices,format)?{...matrices[format]}:{audio:'rendered',notes:'notEditable',voice:'dependsOnEngineAndSource'};
  const result={format,formats:{...formats},matrix,losses:null,blockers:[],scope:'当前适配器的静态预览，非完整预检、目标软件或听感验收。保留母工程及素材。'};
  if(format==='svip3'){
    result.targetSinger=a.singer||null;
    result.notesOnMapping='只保留导入歌手 ID 或默认洛天依；查询不改歌手。力度不映射，计数仅含偏离回读默认 96 的音。explicitTailOverlaps 表示 tail_cents 将与显式手绘末点相加。可另关联一条整曲伴奏，便携副本移动后须重关联。';
  }
  return p?Object.assign(result,preview(p,format)):result;
}
