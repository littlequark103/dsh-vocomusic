import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {join,dirname,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import {Workspace} from '../workspace.js'
import {defaults} from '../library.js'
import {liveClock,liveBalance,liveTransport} from './live.js'
import {closeSfizz} from '../sound/sfizz.js'

function fixture(t,local=false){
  const dir=fs.mkdtempSync(join(tmpdir(),'voco-real-monitor-'))
  t.after(()=>{
    assert.equal(dirname(dir),resolve(tmpdir()));assert.ok(dir.startsWith(join(tmpdir(),'voco-real-monitor-')))
    fs.rmSync(dir,{recursive:true,force:true})
  })
  const w=new Workspace(dir,()=>({...defaults(),includeDefaults:local})),sid='monitor-check'
  const run=a=>w.run(sid,a,{ui:true})
  return {w,sid,dir,run}
}

// Reconstruct the stereo balance and gain stages from the *actual* RPC payloads.
// The fixture has no automation, so amplitudes are constant through the song.
async function comparePCM(run,p,tracks,wav,guide=false){
  const ref={id:p.id,revision:p.revision},parts=[]
  const wave=fs.readFileSync(wav),start=wave.indexOf('data')+8
  assert.ok(start>8);assert.equal(wave.readUInt16LE(34),24)
  const frames=Math.round(liveClock(p).duration*48000)
  assert.equal(wave.readUInt32LE(start-4),frames*6)
  for(const track of tracks){
    assert.ok(!track.automation?.length)
    const rec=await run({...ref,action:'monitor',track:track.id,pcm:true,guide})
    assert.equal(rec.frames,frames);assert.ok(rec.token&&!rec.path&&!rec.file)
    parts.push({...rec,vol:Math.fround(10**(track.gain/20)),lr:liveBalance(track.pan).map(Math.fround)})
  }
  const tokens=parts.map(row=>row.token),{gain}=await run({...ref,action:'monitorLevel',tokens})
  let power=0,err=0,max=0
  for(let frame=0;frame<frames;frame+=96000){
    const n=Math.min(96000,frames-frame)*2,sum=new Float32Array(n)
    for(const {token,vol,lr} of parts){
      const {chunk}=await run({...ref,action:'monitorChunk',token,frame})
      const bytes=Buffer.from(chunk,'base64'),pcm=new Float32Array(bytes.buffer,bytes.byteOffset,n)
      assert.equal(bytes.length,n*4)
      for(let i=0;i<n;i++)sum[i]+=Math.fround(Math.fround(pcm[i]*vol)*lr[i%2])
    }
    const master=Math.fround(10**(p.master/20)),trim=Math.fround(gain)
    for(let i=0;i<n;i++){
      const y=wave.readIntLE(start+(frame*2+i)*3,3)/8388608
      const delta=y-Math.fround(Math.fround(sum[i]*master)*trim)
      err+=delta*delta;power+=y*y;max=Math.max(max,Math.abs(delta))
    }
  }
  const residual=10*Math.log10(err/(frames*2))
  console.log({frames,engines:parts.map(p=>p.engine),gain,residualDbFS:residual,maxError:max})
  assert.ok(power>0&&residual < -115&&max<0.00001)
  return tokens
}

test('real monitor uses export PCM: stereo, FX, peak trim, ownership, no output history',async t=>{
  const {w,run,sid}=fixture(t)
  const {id,revision}=await run({action:'create',title:'一致性',bpm:120,bars:3,kinds:['keys','bass'],ops:[
    {op:'track',track:'keys',set:{pan:.8,gain:11,fx:{reverb:.25,low:3}}},
    {op:'track',track:'bass',set:{pan:-.45,gain:9}},
    {op:'project',set:{master:10}},
    {op:'write',track:'keys',notes:[[0,1800,62,120],[1920,960,66,121],[4200,500,76,81]]},
    {op:'write',track:'bass',notes:[[0,900,44,120],[1440,720,46,120]]}
  ]})
  const p=w.load(w.check(sid,{id,revision})),result=await run({action:'render',id,revision,format:'wav',wait:true,bitDepth:24})
  assert.equal(result.status,'done',result.error)
  const before=w.state(sid),tokens=await comparePCM(run,p,p.tracks,result.result.path)
  assert.deepEqual(w.state(sid),before)
  const q={id,revision,action:'monitorChunk',token:tokens[0],frame:0}
  await assert.rejects(w.run('another',q,{ui:true}))
  await assert.rejects(run({...q,frame:-1}))
  await assert.rejects(run({action:'monitorLevel',id,revision,tokens:[tokens[0],tokens[0]]}))
  await run({action:'edit',id,revision,ops:[{op:'track',track:'bass',set:{gain:-5}}]})
  await assert.rejects(run({action:'monitorLevel',id,revision,tokens}),/版本冲突/)
  assert.ok((await run({action:'monitorLevel',id,revision:2,tokens})).gain>0)
})

test('optional full-song reference: copy an instrument score and compare every stereo sample',
  {skip:!process.env.VOCO_MONITOR_SCORE,timeout:200000},async t=>{
    const {dir,w,sid,run}=fixture(t,true);t.after(()=>closeSfizz())
    const file=process.env.VOCO_MONITOR_SCORE,p=JSON.parse(fs.readFileSync(file))
    assert.ok(!p.assets?.length&&p.tracks.every(q=>!q.clips?.length&&!q.externalVocal))
    const {id,revision}=w.commit(sid,p,'monitor test copy'),m=w.check(sid,{id,revision})
    const cache=join(dir,m.dir,'.cache'),orig=join(dirname(file),'.cache');fs.mkdirSync(cache)
    for(const f of fs.readdirSync(orig))if(/^[a-f0-9]{64}\.f32$/.test(f))fs.copyFileSync(join(orig,f),join(cache,f),fs.constants.COPYFILE_EXCL)
    const tracks=p.tracks.filter(q=>q.kind!=='vocal'&&!q.mute)
    await comparePCM(run,p,tracks,process.env.VOCO_MONITOR_WAV)
    if(process.env.VOCO_MONITOR_GUIDE)await comparePCM(run,p,p.tracks,process.env.VOCO_MONITOR_GUIDE,true)
  })

test('streamed instrument playback aligns windows, seeks, reuses stems and cancels pending clicks',async t=>{
  const nodes=[],out=[],calls=[],params=()=>({setValueAtTime(v){this.value=v},cancelScheduledValues(){},setTargetAtTime(v){this.value=v},exponentialRampToValueAtTime(){}})
  const node=()=>({gain:params(),connect(n){if(n===dest)out.push(this);return n},disconnect(){}}),dest={}
  class Context {
    destination=dest;currentTime=0;state='running';createGain=node;createChannelMerger=node;createChannelSplitter=node
    createBuffer(_,n){const data=[new Float32Array(n),new Float32Array(n)];return {getChannelData:i=>data[i]}}
    createBufferSource(){const src={...node(),start(...a){this.args=a;nodes.push(this)},stop(){this.stopped=true}};return src}
    async close(){this.state='closed'}
  }
  const p={id:'p',revision:1,bars:3,beats:4,bpm:120,tracks:['keys','bass'].map((kind,i)=>({kind,id:kind,name:kind,gain:0,pan:.3,notes:[{id:'n'+i,start:0,key:60,duration:960}]}))}
  const chunk=Buffer.alloc(96000*8);chunk.writeFloatLE(.125,0);chunk.writeFloatLE(-.25,4)
  let gate=null,dirty=false
  const channel={claimLive(){},set(){},snapshot:()=>({dirty}),rpc:async a=>{
    calls.push(a);if(a.action==='monitor')return {token:a.track,frames:288000}
    if(a.action==='monitorLevel')return {gain:.7}
    if(gate)await gate.promise
    return {chunk:chunk.toString('base64')}
  }}
  const e=liveTransport(channel,x=>x,Context),update=()=>e.update(structuredClone(p),liveClock(p),'sing'),next=()=>new Promise(r=>setImmediate(r))
  t.after(()=>e.dispose());update();e.play();await next();assert.equal(e.snapshot().error,'');assert.ok(e.snapshot().playing)
  assert.equal(e.meterSource(null),out[0]);assert.ok(e.meterSource('keys'));assert.notEqual(e.meterSource('keys'),e.meterSource('bass'))
  assert.equal(out[0].gain.value,.7);assert.equal(nodes.length,4);assert.deepEqual(nodes[0].args,nodes[1].args)
  assert.equal(nodes[0].buffer.getChannelData(0)[0],.125);assert.equal(nodes[0].buffer.getChannelData(1)[0],-.25)
  assert.equal(nodes[2].args[0]-nodes[0].args[0],2)
  e.seek(4320);await next();assert.equal(nodes.at(-1).args[1],.5);assert.ok(nodes[0].stopped)
  p.tracks[0].pan=-.4;dirty=true;update();assert.equal(nodes.at(-1).stopped,undefined)
  dirty=false;p.revision++;p.tracks[0].solo=true;update();await next();assert.deepEqual(calls.filter(a=>a.action==='monitorLevel').at(-1).tokens,['keys'])
  assert.ok(e.meterSource('keys'));assert.equal(e.meterSource('bass'),undefined)
  p.tracks[0].solo=false;update();await next();assert.equal(calls.filter(a=>a.action==='monitor').length,2)
  e.stop();assert.equal(e.meterSource(null),null);assert.equal(e.meterSource('bass'),null)
  p.tracks[0].notes[0].key++;update();e.toggle();gate=Promise.withResolvers()
  e.auditionNote(p.tracks[0],p.tracks[0].notes[0]);await next();assert.ok(e.snapshot().waiting)
  const count=nodes.length;p.tracks[0].mute=true;update();gate.resolve();await next()
  assert.equal(e.snapshot().playing,false);assert.equal(e.snapshot().waiting,false);assert.equal(nodes.length,count)
  e.stop();gate=null;p.tracks[0].mute=false;p.tracks[0].notes[0].key++;p.tracks[1].notes[0].key++
  update();e.toggle();calls.length=0;e.auditionNote(p.tracks[1],p.tracks[1].notes[0]);await next()
  assert.deepEqual(calls.filter(a=>a.action==='monitor').map(a=>a.track),['bass']);assert.equal(nodes.length,count+1)
  e.stop();gate=Promise.withResolvers();e.play();await next();assert.equal(e.snapshot().waiting,true)
  e.auditionNote(p.tracks[1],p.tracks[1].notes[0]);gate.resolve();await next();assert.ok(e.snapshot().playing)
  e.pause();const levels=calls.filter(a=>a.action==='monitorLevel').length
  p.tracks[1].gain=-9;dirty=true;update();e.play();await next()
  assert.equal(calls.filter(a=>a.action==='monitorLevel').length,levels)
  e.stop();dirty=false;p.revision++;update();e.play();await next()
  assert.equal(calls.filter(a=>a.action==='monitorLevel').length,levels+1)
})
