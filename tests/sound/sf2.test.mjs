// Optional, local-only smoke test. Does not create or alter any project.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {probeSF2,renderSF2,sf2Keys} from './sf2.js';
import {analyze} from '../render/audio.js';
const root=dirname(fileURLToPath(import.meta.url));
const samples=join(root,'../../../VocoMusic/采样');
const sc=join(samples,'soundfonts/Roland_SC-88.sf2');
const kit=join(samples,'instruments/drum/MuldjordKit-SF2-20201018/MuldjordKit 20201018.sf2');
const jing=join(samples,'音源/戏曲音源整理/JingPerc/JingPerc.sf2');
async function fixture(t){
  const dir=await fs.mkdtemp(join(root,'sf2-test-'));
  t.after(async()=>{assert.equal(dirname(dir),root);assert.ok(dir.startsWith(join(root,'sf2-test-')));await fs.rm(dir,{recursive:true,force:true})});
  return dir;
}
test('reject malformed, truncated and non-local banks, and cancel before launch',async t=>{
  const dir=await fixture(t),path=join(dir,'junk.sf2');
  for(const bytes of [Buffer.alloc(0),Buffer.from('not a soundfont'),Buffer.from('52494646ffffffff7366626b','hex')]){
    await fs.writeFile(path,bytes);assert.equal((await probeSF2(path)).available,false);
  }
  for(const invalid of ['.\\data.sf2','//server/share/file.sf2','C:/evil.exe'])assert.deepEqual((await probeSF2(invalid)).presets,[]);
  await assert.rejects(renderSF2({signal:AbortSignal.abort()}),{name:'AbortError'});
});
test('local SF2 files, pitched banks and channel 10, real 48 kHz stereo frames',{skip:!(await probeSF2(sc)).available},async t=>{
  const dir=await fixture(t),piano=[[0,60,99,.33],[.45,67,92,.3]],drums=[[0,36,112,.2],[.35,38,109,.2],[.62,42,97,.2]];
  const params={source:{path:sc},notes:piano,preset:{bank:0,program:0},duration:1,out:join(dir,'sc.wav')};
  const list=await probeSF2(sc);assert.equal(list.presets.length,116);assert.equal(list.presets[0].name,'Grand Piano');
  await assert.rejects(renderSF2({...params,preset:{bank:99,program:33}}),/未找到/);
  await assert.rejects(renderSF2({...params,notes:[[0,256,96,.25]]}),/越界/);
  const takes=[];
  const rock=[[0,48,110,.25],[.26,50,99,.2],[.52,52,101,.2]];
  for(const [path,bank,program,notes] of [[sc,0,0,piano],[sc,0,18,piano],[sc,1,18,piano],[sc,2,18,piano],[sc,128,0,drums],[kit,0,0,rock],[jing,0,0,[[0,36,100,.2],[.25,39,88,.2],[.52,45,82,.2]]]]){
    const meta=await probeSF2(path);if(!meta.available){console.warn('SKIP',path,meta.notice);continue}
    if(path===kit){
      assert.deepEqual(meta.keyRanges,[[48,66]]);
      assert.deepEqual(await sf2Keys(path,{bank:0,program:0}),Array.from({length:19},(_,i)=>48+i));
      await assert.rejects(renderSF2({...params,source:{path},notes:drums}),/未映射键位/);
    }
    const out=join(dir,`take-${takes.length}.wav`),preset={bank,program};
    const result=await renderSF2({source:{path},notes,preset,out,duration:1});
    const info=await analyze(out);
    console.log(result.preset,info.frames,info.peakDb,info.rmsDb);
    assert.equal(info.sampleRate,48000);assert.equal(info.frames,48000);assert.equal(info.channels,2);assert.ok(!info.silent&&info.peakDb>-75);
    takes.push(await fs.readFile(out));
    await assert.rejects(renderSF2({...params,out}),/覆盖/);
  }
  for(const i of [1,2,3])for(let j=1;j<i;j++)assert.ok(!takes[i].subarray(1000).equals(takes[j].subarray(1000)),'same program, different bank must render differently');
});
