import {dirname} from 'node:path'
import {createHash} from 'node:crypto'
import {check} from './audit-io.js'

// Same GM input -> source note translation as the two Salamander hosts.
export const drumMap={35:35,36:36,37:41,38:38,40:40,41:43,42:42,43:43,44:44,45:43,46:46,47:45,48:45,49:55,50:45,51:52,52:59,53:53,55:63,56:47,57:57,59:48}
// The shared pack's original ALL.sfz has two malformed random upper bounds.
// Match that exact map only; the following samples start at 0.60 and 0.66.
// Never guess a decimal in a user-edited kit or modify the installed file.
export function effectiveDrumMap(text){
  if(text.length!==42180||createHash('sha256').update(text).digest('hex')!=='d03938af27c6580b5d7558da18ae2dbe38e7e17f5383228df7ba378ba0355b35')return text
  return text.replace('lorand=0.45 hirand=60','lorand=0.45 hirand=0.60')
    .replace('lorand=0.33 hirand=0.66s','lorand=0.33 hirand=0.66')
}
function midi(v) {
  const m=/^([a-g])([#b]?)(-?\d+)$/i.exec(v)
  const key=m?12*(1+Number(m[3]))+'c d ef g a b'.indexOf(m[1].toLowerCase())+({'':0,'#':1,b:-1})[m[2].toLowerCase()]:Number(v)
  check(v!==''&&Number.isInteger(key)&&key>=0&&key<=127,'SFZ 键名或范围无效');return key
}
const fields=new Set('sample lokey hikey pitch_keycenter pitch_keytrack lovel hivel seq_length seq_position lorand hirand trigger offset end loop_mode transpose tune ampeg_release sw_last'.split(' '))

export async function sfz(io) {
  const base=dirname(io.file),warnings=new Set(),rows=[],samples=new Map(),active=new Set()
  let bytes=0,visits=0,ops=0,dir=base,global={},master={},group={},current,kind,conditional=false,partial=false,randomWarning=false
  // Insert includes in place, not as independent programs: they can contain just
  // opcodes, or the same file may be used under several different master gates.
  async function expand(file) {
    check(active.size<12&&!active.has(file)&&++visits<=256&&/\.(sfz|inc|txt)$/i.test(file),'SFZ 引用递归、类型错误或数量过多')
    active.add(file)
    const raw=await io.readFile(file,async(read,size)=>{
      check((bytes+=size)<=8*1024**2,'SFZ 展开超过 8 MiB')
      return effectiveDrumMap((await read(0,size)).toString('utf8')).replace(/^\uFEFF/,'')
    })
    check(!/[\0\uFFFD]/.test(raw),'SFZ 编码不支持','unsupported')
    let comment=false
    for(const [line] of raw.matchAll(/[^\r\n]+/g)){
      check(line.length<=32768,'SFZ 行过长')
      let data='',i=0
      while(i<line.length){
        if(comment){const end=line.indexOf('*/',i);if(end<0)break;i=end+2;comment=false;data+=' '}
        else if(line.startsWith('//',i))break
        else if(line.startsWith('/*',i)){comment=true;i+=2}
        else data+=line[i++]
      }
      data=data.trim();if(!data)continue
      if(data.startsWith('#')){
        const inc=/^#include\s*=?\s*"([^"]+)"\s*$/i.exec(data)
        check(inc,'不执行 SFZ 宏或非标准指令','unsupported')
        await expand(io.child(base,inc[1]));continue
      }
      check(!data.includes('$')&&!data.includes('#include'),'不执行 SFZ 变量或内嵌指令','unsupported')
      const tokens=[...data.matchAll(/<(\w+)>|(?:^|\s|(?<=>))(\w+)\s*=\s*/g)]
      check((ops+=tokens.length)<=300000&&tokens.length&&tokens[0].index===0,'SFZ 语法不支持或指令过多','unsupported')
      for(const [n,t] of tokens.entries()) {
        if(t[1]) {
          finish();kind=t[1].toLowerCase()
          if(kind==='global'){global={};master={};group={};current=global}
          else if(kind==='master'){master={};group={};current=master}
          else if(kind==='group'){group={};current=group}
          else if(kind==='region')current={...global,...master,...group}
          else {check(['control','curve'].includes(kind),'不解析 SFZ 脚本或扩展段','unsupported');current={}}
          continue
        }
        const op=t[2].toLowerCase(),value=data.slice(t.index+t[0].length,tokens[n+1]?.index).trim()
        check(current&&value.length<=1024&&!/[<>]/.test(value),'SFZ 指令或值无效')
        check(!['script','lua_script','note_offset','octave_offset','script_path'].includes(op),'SFZ 脚本或全局键偏移未解析','unsupported')
        if(op==='default_path')dir=io.child(base,value)
        if(op==='key')current.lokey=current.hikey=current.pitch_keycenter=value
        if(fields.has(op))current[op]=value
        if(/^(?:sw_|(?:on_|xfin_|xfout_)?(?:hi|lo)(?:cc|chan|bend|bpm|aft|hdcc)|xf(?:in|out)_(?:lo|hi)(?:key|vel))/.test(op))conditional=true
      }
    }
    check(!comment,'SFZ 未闭合的注释');active.delete(file)
  }
  function finish() {
    if(kind!=='region')return
    const a=current
    check(a.sample,'SFZ 分区缺少采样')
    if(a.sample.startsWith('*')){partial=true;warnings.add('已略过内置振荡器或静音区。');return}
    const file=io.child(dir,a.sample)
    check(/\.(?:wav|flac|ogg|aiff?)$/i.test(file),'SFZ 采样格式未支持','unsupported')
    const name=process.platform==='win32'?file.toLowerCase():file
    if(!samples.has(name))samples.set(name,{file,id:samples.size})
    const sample=samples.get(name)
    check(samples.size<=12000&&rows.length<16384,'SFZ 采样或分区数量过多')
    function num(op,d,min,max,integer=true) {
      if(a[op]==null)return d
      const n=Number(a[op]);check(a[op]!==''&&Number.isFinite(n)&&n>=min&&n<=max&&(!integer||Number.isInteger(n)),`SFZ ${op} 超出范围`);return n
    }
    const lo=midi(a.lokey??0),hi=midi(a.hikey??127),root=midi(a.pitch_keycenter??60)
    const min=Math.max(1,num('lovel',0,0,127)),max=num('hivel',127,0,127)
    const seq=num('seq_length',1,1,1024),pos=num('seq_position',1,1,seq)
    const left=num('lorand',0,0,1,false),upper=Number(a.hirand??1),right=upper<=1?upper:1
    // Some otherwise usable kits declare e.g. hirand=60. Only intersect
    // with the probability domain; do not infer a missing decimal point.
    if(!(upper<=1)&&warnings.size<8){
      randomWarning=true;warnings.add(`键 ${lo} 的 hirand=${a.hirand.slice(0,16)} 无效；只按上界 1 估计，实际随机触发需试奏。`)
    }
    check(lo<=hi&&min<=max&&left<right,'SFZ 键位、力度或随机范围异常')
    const trigger=a.trigger?.toLowerCase()||'attack',release=trigger.startsWith('release')
    if(trigger!=='attack'&&!release)conditional=true
    rows.push({lo,hi,min,max,root,seq,pos,left,right,release,file:sample.file,sample:sample.id,
      track:num('pitch_keytrack',100,-1200,1200,false),tune:num('transpose',0,-127,127)*100+num('tune',0,-2400,2400,false),
      offset:num('offset',0,0,2**31-1),end:num('end',-1,-1,2**31-1),loop:/^loop_/.test(a.loop_mode),
      releaseMs:a.ampeg_release!=null?num('ampeg_release',0,0,120,false)*1000:null})
  }
  await expand(io.file);finish()
  check(samples.size||!partial,'只有振荡器或静音区，无原始采样可审计','unsupported')
  if(conditional)warnings.add('含切换键、控制器或条件分区：键域为声明并集，叠层为上界，不保证当前奏法能触发。')
  await io.validate([...samples.values()].map(s=>s.file))
  return {rows,warnings,partial:partial||conditional||randomWarning,mappingComplete:!partial}
}
