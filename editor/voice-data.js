// Shared score contract. Times are relative to the note, not seconds or model frames.
export function checkMusicVoice(n,kind){
  const limits={gain:[-36,12],velocity:[.5,2],gender:[-1,1],breathiness:[-24,24],voicing:[-24,24]}
  let count=0
  if(n.phonemes===null||n.vocalCurves===null)throw Error('还原参数时请移除对应属性，不可写入空值')
  if(n.phonemes==null&&n.vocalCurves==null)return count
  if(kind!=='vocal')throw Error('音素与歌声参数只适用于人声轨')
  if(n.phonemes!=null){
    const items=n.phonemes
    if(n.lyric==='-'||!Array.isArray(items)||items.length<1||items.length>12)throw Error('请在主字上设置 1–12 个音素；延音沿用前字')
    let sum=0
    for(const v of items){
      if(!v||typeof v.symbol!=='string'||!/^(?:zh\/[a-zA-Z0-9_+.-]{1,24}|SP|AP)$/.test(v.symbol)||!Number.isInteger(v.ticks)||v.ticks<1||Object.keys(v).some(k=>k!=='symbol'&&k!=='ticks'))throw Error('音素需为声库符号和正整数 tick')
      sum+=v.ticks
    }
    if(sum!==n.duration)throw Error('音素时长总和必须等于所在音符时长')
  }
  if(n.vocalCurves!=null){
    if(typeof n.vocalCurves!=='object'||Array.isArray(n.vocalCurves))throw Error('无效的歌声参数曲线')
    for(const [key,points] of Object.entries(n.vocalCurves)){
      if(!Object.hasOwn(limits,key)||!Array.isArray(points)||!points.length||points.length>4096)throw Error('无效的歌声参数或超过 4096 点')
      const [low,high]=limits[key];let last=-1
      for(const pair of points){
        if(!Array.isArray(pair)||pair.length!==2||!Number.isInteger(pair[0])||pair[0]<=last||pair[0]>n.duration||!Number.isFinite(pair[1])||pair[1]<low||pair[1]>high)throw Error(`${key} 须按音内 tick 递增，参数值 ${low}～${high}`)
        last=pair[0];count++
      }
    }
  }
  return count
}

export function resizeMusicVoice(n,oldDuration,newDuration){
  if(!n.phonemes&&!n.vocalCurves||oldDuration===newDuration)return
  if(!Number.isInteger(newDuration)||newDuration<1||newDuration<(n.phonemes?.length||0))throw Error('音符过短，无法保留音素分界')
  const scale=x=>Math.min(newDuration,Math.round(x*newDuration/oldDuration))
  if(n.phonemes){
    let end=0,previous=0
    n.phonemes=n.phonemes.map(({symbol,ticks},i,rows)=>{
      end+=ticks
      const tick=Math.max(previous+1,Math.min(newDuration-rows.length+i+1,scale(end)))
      const item={symbol,ticks:tick-previous};previous=tick;return item
    })
  }
  if(n.vocalCurves)n.vocalCurves=Object.fromEntries(Object.entries(n.vocalCurves).map(([key,values])=>[key,[...new Map(values.map(([x,y])=>[scale(x),y]))]]))
}
