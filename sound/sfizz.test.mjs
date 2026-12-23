import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile,mkdir,readFile} from 'node:fs/promises'
import {resolve,dirname,join} from 'node:path'
import {tmpdir} from 'node:os'
import {catalog} from './catalog.js'
import {inspectSfizz,closeSfizz,renderSfizz,sfizzAvailable} from './sfizz.js'
import {render,audition} from '../render/index.js'
import {settingsRecord,defaults} from '../library.js'
const local=process.env.EAC_SFIZZ_TEST==='1'
async function temp(t){const dir=await mkdtemp(join(tmpdir(),'eac-sfizz-'));t.after(async()=>{closeSfizz();assert.equal(dirname(dir),resolve(tmpdir()));assert(dir.startsWith(join(tmpdir(),'eac-sfizz-')));await rm(dir,{recursive:true,force:true})});return dir}
test('SFZ defaults, explicit compatibility, bad maps and nonlocal references',async t=>{
 const saved={sfzEngine:'sforzando',revision:15,favorites:['salamander']}
 assert.deepEqual(settingsRecord(saved),{...defaults(),...saved,sfzEngine:'sfizz'});assert.equal(saved.sfzEngine,'sforzando')
 const root=await temp(t),path=join(root,'test.sfz');assert.equal(defaults().sfzEngine,'sfizz');assert.equal(settingsRecord({sfzEngine:'legacy'}).sfzEngine,'legacy');assert.throws(()=>settingsRecord({sfzEngine:'guess'}))
 for(const data of ['<group>','<region> sample=../x.wav','<region> sample=//server/share/tone.wav','#include "../outside.sfz"','<control> script=x.lua\n<region> sample=a.wav','<region> sample=notfound.wav']){await writeFile(path,data);await assert.rejects(inspectSfizz({root,path}))}
})
test('native sfizz: Chinese sample paths, flattened include, 12-semitone wheel, reset and stale data',{skip:process.platform!=='win32'||process.arch!=='x64'},async t=>{
 const root=await temp(t),dir=join(root,'中文 空格'),path=join(dir,'测试.sfz')
 await mkdir(dir);await sfizzAvailable(true)
 const tone=Buffer.alloc(44+48000*4)
 tone.write('RIFF');tone.writeUInt32LE(tone.length-8,4);tone.write('WAVEfmt ',8);tone.writeUInt32LE(16,16)
 tone.writeUInt16LE(1,20);tone.writeUInt16LE(1,22);tone.writeUInt32LE(48000,24);tone.writeUInt32LE(96000,28)
 tone.writeUInt16LE(2,32);tone.writeUInt16LE(16,34);tone.write('data',36);tone.writeUInt32LE(tone.length-44,40)
 for(let i=0;i<96000;i++)tone.writeInt16LE(Math.round(14000*Math.sin(2*Math.PI*i*440/48000)),44+i*2)
 await writeFile(join(dir,'原声 440.wav'),tone)
 await writeFile(path,'#include "音区.inc"')
 await writeFile(join(dir,'音区.inc'),'<global> sw_lokey=a0 sw_hikey=a1 sw_last=f1\n<region> sample=原声 440.wav key=69 bend_up=200 bend_down=-200')
 const source={root,path}, {fingerprint}=await inspectSfizz(source)
 const params={source,fingerprint,out:join(dir,'测试.wav'),duration:1.501,notes:[[0,69,90,.6,[[0,1200]]],[.75,69,90,.6]]}
 await assert.rejects(renderSfizz({...params,signal:AbortSignal.abort()}),{name:'AbortError'})
 await assert.rejects(renderSfizz({...params,notes:[[0,69,90,.6,[[0,5]]],[.5,69,90,.4]]}),/通道级/)
 const result=await renderSfizz(params);assert.equal(result.engine,'sfizz')
 const wave=await readFile(params.out);assert.equal(wave.length,56+72048*8)
 function freq(start){let count=0;for(let i=start;i<start+12000;i++)if(wave.readFloatLE(56+i*8)<0&&wave.readFloatLE(64+i*8)>=0)count++;return count*4}
 assert(Math.abs(freq(12000)-880)<=4,`wheel ${freq(12000)} Hz`);assert(Math.abs(freq(48000)-440)<=4,`reset ${freq(48000)} Hz`)
 await assert.rejects(renderSfizz(params),/cannot create new WAV/)
 await writeFile(path,'#include "音区.inc"\n// changed')
 await assert.rejects(renderSfizz(params),/已发生变化/)
})
test('actual single backend for formerly rejected SFZ and existing mapped tracks; no stale state',{skip:!local,timeout:240000},async t=>{
 const root=await temp(t),target=await catalog(root),legacy=await catalog(root,{sfzEngine:'legacy'})
 const all=target.instruments.filter(x=>x.format==='sfz');assert(all.length&&all.every(x=>x.engine==='sfizz'));assert(legacy.instruments.every(x=>x.engine!=='sfizz'))
 console.log('SFZ',all.length,'preflight',all.filter(x=>x.available).length,'legacy',legacy.instruments.filter(x=>x.format==='sfz'&&x.available).length)
 const options=(n,cat=target)=>({workspace:root,dir:join(root,'take-'+n),cacheDir:join(root,'cache'+n),catalog:cat})
 const selections=[/Hohner_实响/,/timpani-KS-C6/,/01-green_keyswitch/,/meta-steel-guitar/,/MDM Acoustic Guitar F$/, /000_Standard$/, /Salamander Drumkit/,/04-green_twang/,/07-black_twang/,/1st-violin-SEC-sustain/,/Button Accordion HN tuned/,/Hohner_实响/]
 const report=[]
 for(const [i,re] of selections.entries()){
   const x=all.find(x=>re.test(x.name));assert(x?.available,String(re));
   try{const a=await audition(x,options(i));assert(a.notices.some(n=>n.engine==='sfizz'));assert(!a.analysis.silent);report.push(a.analysis.rmsDb);console.log(x.name,a.analysis.peakDb,a.analysis.rmsDb,a.tracks[0].cacheHit)}catch(e){console.error('FAILED',x.name,e.message);report.push(null)}
 }
 assert.equal(report.filter(v=>v===null).length,0);assert(Math.abs(report[0]-report.at(-1))<.2)
 const x=all.find(x=>/Hohner_实响/.test(x.name));const p={beats:4,bars:1,bpm:120,tempo:[],tracks:[{id:'a',kind:'keys',instrument:x.id,notes:[{start:0,duration:720,velocity:89,key:60,bend:[[0,0],[600,100]]}]}]}
 const first=await render(p,options('pitch'));assert(!first.analysis.silent);const second=await render(p,{...options('pitch'),dir:join(root,'copy')});assert.equal(second.cacheHits,1)
 const back=await render(p,{...options('pitch',legacy),dir:join(root,'legacy')});assert.equal(back.cacheHits,0);assert(!back.analysis.silent)
})
