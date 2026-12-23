// Explicit offline maintenance only. Not run on plugin startup, or by a score.
import {catalog} from './catalog.js'
import {auditSource} from './audit.js'
import {resolve,dirname,join} from 'node:path'
import {writeFile,mkdir} from 'node:fs/promises'
import {dataPath} from '../data-paths.js'
import {localInstall,shared} from '../local-install.js'
import {trustedPath} from '../resources.js'
const global=process.argv[2]==='--shared'
const root=global?undefined:process.argv[2]?resolve(process.argv[2]):localInstall.workspace
if(!root&&!global)throw Error('请指定插件工作区根目录或 --shared')
const file=global?join(trustedPath(shared.root),'记录','reference.json'):dataPath(root,'记录','reference.json')
if(global){await mkdir(dirname(file)).catch(e=>{if(e.code!=='EEXIST')throw e});trustedPath(dirname(file))}
const cat=await catalog(root,{sfzEngine:'sfizz'})
if(cat.partial)throw Error('音源目录未完整扫描，拒绝生成不完整的本机参考表')
const entries=cat.instruments.filter(x=>!global||[join(shared.pack,'采样'),...shared.samples].includes(x.root)).flatMap(x=>(x.presets?.length?x.presets:[null]).map(preset=>({x,preset})))
const rows=new Array(entries.length)
const span=(samples,key)=>{const a=samples.map(s=>s[key]).filter(Number.isFinite);return a.length?[Math.min(...a),Math.max(...a)]:null}
let cursor=0
async function next(){
  while(cursor<entries.length){
    const i=cursor++,{x,preset}=entries[i],key=[x.id,preset?.bank,preset?.program].join(':')
    const base={id:x.id,name:x.name,format:x.format,engine:x.engine,fingerprint:x.fingerprint,preset,available:x.available}
    if(!x.available||!['sfz','sf2'].includes(x.format)){
      rows[i]=[key,{...base,status:x.available?'opaque':'unavailable'}];continue
    }
    const a=await auditSource(x,{preset,deep:true}),s=a.measurements?.keys||[]
    const {status,range,mappedRanges,rootKeys,velocityLayers,maxLayers,roundRobin,sampleCount,aliases,maxTranspose,warnings}=a
    rows[i]=[key,{...base,status,range,mappedRanges,rootKeys,velocityLayers,maxLayers,roundRobin,sampleCount,aliases,maxTranspose,warnings,
      measured:s.length,rmsDb:span(s,'rmsDb'),peakDb:span(s,'peakDb'),attackMs:span(s,'attackMs'),tailMs:span(s,'tailMs'),releaseMs:span(s,'declaredReleaseMs'),anomalies:a.measurements?.anomalies}]
  }
}
await Promise.all([next(),next(),next()])
const summary={sources:cat.instruments.length,patches:rows.length,measured:rows.filter(([,v])=>v.measured).length,counts:rows.reduce((a,[,v])=>{a[v.status]=(a[v.status]||0)+1;return a},{})}
const body={version:1,created:new Date().toISOString(),summary,units:'原始样本，力度96取代表分区，每预设至多12键；电平dBFS，时间ms；null表示不可测，非成品或VST实测。',patches:Object.fromEntries(rows)}
await mkdir(dirname(file),{recursive:true})
await writeFile(file,JSON.stringify(body,null,1),{flag:'wx'})
console.log(summary)
