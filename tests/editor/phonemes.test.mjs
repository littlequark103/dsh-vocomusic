import {test} from 'node:test';
import assert from 'node:assert/strict';
import {musicVocalPhones,musicVocalSpec,musicVocalValue,musicVocalStroke,musicVocalAnchor,musicApplyVocalLanes} from './phonemes.js';

const phones=[{symbol:'zh/n',ticks:40},{symbol:'zh/i',ticks:440}];
const info={symbols:['zh/n','zh/i','zh/a','zh/i0','SP','AP'],supportsVariance:true};
const note=(id,start,duration=480)=>({id,start,duration,lyric:'你',pinyin:'ni',consonant:40,bend:[[13,31]],velocity:80});
const vocal=()=>({kind:'vocal',role:'warm',notes:[note('a',0),note('b',480),{...note('c',960),lyric:'-'}]});
const gain=musicVocalSpec('gain');

test('boundary and duration edits preserve the exact sum and keep every part positive',()=>{
  const before=structuredClone(phones);
  for(const ticks of [-20,0,1,120,479,480,590]){
    const next=musicVocalPhones(phones,480,{op:'boundary',i:0,ticks});
    assert.deepEqual(next.map(p=>p.symbol),['zh/n','zh/i']);
    assert.equal(next[0].ticks,Math.max(1,Math.min(479,ticks)));
    assert.equal(next[0].ticks+next[1].ticks,480);
  }
  const three=musicVocalPhones(phones,480,{op:'split',i:1,symbol:'zh/a'});
  for(let i=0;i<3;i++)for(const ticks of [1,30,161,478]){
    const next=musicVocalPhones(three,480,{op:'duration',i,ticks});
    assert.equal(next[i].ticks,ticks);assert.ok(next.every(p=>Number.isInteger(p.ticks)&&p.ticks>=1));
    assert.equal(next.reduce((a,p)=>a+p.ticks,0),480);
  }
  for(const ticks of [0,1.5,479,NaN])assert.equal(musicVocalPhones(three,480,{op:'duration',i:1,ticks}),null);
  assert.deepEqual(phones,before);
});

test('manual initialization, symbol replacement, split and merge respect one to twelve parts',()=>{
  const first=musicVocalPhones([],3,{op:'init',symbol:'zh/n'});
  const two=musicVocalPhones(first,3,{op:'split',i:0});
  assert.deepEqual(two.map(p=>p.ticks),[2,1]);
  const next=musicVocalPhones(two,3,{op:'symbol',i:1,symbol:'zh/i0'});
  assert.equal(next[1].symbol,'zh/i0');assert.equal(two[1].symbol,'zh/n');
  assert.deepEqual(musicVocalPhones(next,3,{op:'remove',i:1}),first);
  assert.deepEqual(musicVocalPhones(next,3,{op:'remove',i:0}),[{symbol:'zh/i0',ticks:3}]);
  assert.equal(musicVocalPhones(first,3,{op:'remove',i:0}),null);
  assert.equal(musicVocalPhones(two,3,{op:'split',i:1}),null);
  assert.equal(musicVocalPhones(Array(12).fill({symbol:'SP',ticks:3}),36,{op:'split',i:1}),null);
});

test('manual pronunciation overrides but never deletes pinyin, onset, pitch, or other fields; reset deletes only phonemes',()=>{
  const track=vocal(),before=structuredClone(track),n=track.notes[0],input=structuredClone(phones);
  const commit=next=>musicApplyVocalLanes(track,'phonemes',[{note:structuredClone(n),next}],info);
  assert.equal(commit(input),null);input[0].ticks=2;assert.deepEqual(n.phonemes,phones);
  assert.equal(commit(null),null);assert.deepEqual(track,before);
  for(const bad of [[],[{symbol:'zh/n',ticks:479}],[{symbol:'bad',ticks:480}],[{symbol:'SP',ticks:0},{symbol:'AP',ticks:480}],Array(16).fill({symbol:'zh/a',ticks:30})]){
    assert.equal(commit(bad),'invalid');assert.deepEqual(track,before);
  }
  assert.equal(musicApplyVocalLanes(track,'phonemes',[{note:track.notes[2],next:phones}],info),'tie');
  assert.deepEqual(track,before);
});

test('all parameters use the model ranges and role-dependent baseline',()=>{
  for(const [k,min,max,base] of [['gain',-36,12,0],['velocity',.5,2,1],['gender',-1,1,0],['breathiness',-24,24,0],['voicing',-24,24,0]]){
    const s=musicVocalSpec(k,'natural');assert.deepEqual([s.min,s.max,s.base],[min,max,base]);
    assert.deepEqual(musicVocalAnchor([],480,s,480,max),[[480,max]]);
    assert.equal(musicVocalAnchor([],480,s,480,max+.1),null);
    assert.equal(musicVocalAnchor([],480,s,0,min-.1),null);
  }
  assert.equal(musicVocalSpec('gender','bright').base,.4);
  assert.equal(musicVocalSpec('gender','warm').base,-.46);
  assert.equal(musicVocalSpec('bend'),null);
});

test('cross-note stroke interpolates skipped short notes and holds each note endpoint',()=>{
  const notes=[note('a',10,110),note('b',120,3),note('c',150,80)];
  const next=notes.map(n=>musicVocalStroke(n,'gain',gain,[[20,-10],[220,10]]));
  assert.deepEqual(next[0],[[9,0],[10,-10],[110,0]]);
  assert.equal(next[1][0][1],0);assert.ok(Math.abs(next[1][1][1]-.3)<1e-7);
  assert.deepEqual(next[2],[[0,3],[70,10],[71,0]]);
  const curve=[[25,-4],[35,2]];
  assert.equal(musicVocalValue(curve,0,0),-4);assert.equal(musicVocalValue(curve,30,0),-1);
  assert.equal(musicVocalValue(curve,480,0),2);assert.equal(musicVocalValue([],0,1),1);
});

test('local erase preserves every tick outside the stroke including held tails and uses the role baseline',()=>{
  const source=[[10,.1],[100,.6],[230,0],[340,-.2]],n={...note('x',400),vocalCurves:{gender:source}},s=musicVocalSpec('gender','warm');
  const next=musicVocalStroke(n,'gender',s,[[490,0],[570,0]],true);
  for(let x=0;x<=480;x++){
    const want=x>=90&&x<=170?s.base:musicVocalValue(source,x,s.base);
    assert.ok(Math.abs(musicVocalValue(next,x,s.base)-want)<1e-10);
  }
  assert.deepEqual(musicVocalStroke(n,'gender',s,[[400,0],[880,0]],true),[]);
  assert.strictEqual(musicVocalStroke(n,'gender',s,[[900,0]],true),source);
  assert.deepEqual(musicVocalStroke(note('b',0),'gender',s,[[20,0]],true),[]);
});

test('anchor move cannot collide or go out of bounds, upsert replaces one tick, and deletion removes one',()=>{
  const pts=[[1,-2],[100,4],[480,-2]];
  assert.deepEqual(musicVocalAnchor(pts,480,gain,50,1.123,100),[[1,-2],[50,1.123],[480,-2]]);
  assert.deepEqual(musicVocalAnchor(pts,480,gain,100,-10),[[1,-2],[100,-10],[480,-2]]);
  assert.deepEqual(musicVocalAnchor(pts,480,gain,1,null),[[100,4],[480,-2]]);
  for(const x of [-1,1.2,481,480])assert.equal(musicVocalAnchor(pts,480,gain,x,1,100),null);
  assert.equal(musicVocalAnchor(pts,480,gain,25,NaN),null);
  assert.deepEqual(pts,[[1,-2],[100,4],[480,-2]]);
});

test('no partial write on stale, locked, invalid, unsupported or over-limit edits',()=>{
  for(const expected of ['locked','track','stale','invalid','unsupported','limit']){
    const track=vocal(),edits=track.notes.map(note=>({note:structuredClone(note),next:[[0,1]]}));
    if(expected==='locked')track.notes[2].locked=true;
    if(expected==='track')track.locked=true;
    if(expected==='stale')track.notes[2].vocalCurves={gain:[[0,7]]};
    if(expected==='invalid')edits[2].next=[[0,1],[0,2]];
    if(expected==='limit')edits[2].next=Array.from({length:4097},(_,i)=>[i,0]);
    const before=structuredClone(track);
    assert.equal(musicApplyVocalLanes(track,expected==='unsupported'?'voicing':'gain',edits,{...info,supportsVariance:false}),expected==='track'?'locked':expected);
    assert.deepEqual(track,before);
  }
});

test('ties carry curves; deleting the final curve removes the container but not other edits',()=>{
  const track=vocal(),before=structuredClone(track),n=track.notes[2];
  const set=(lane,next)=>musicApplyVocalLanes(track,lane,[{note:structuredClone(n),next}],info);
  assert.equal(set('gain',[[1,2]]),null);assert.equal(set('velocity',[[10,.8],[480,1.1]]),null);
  assert.equal(set('gain',[]),null);assert.deepEqual(n.vocalCurves,{velocity:[[10,.8],[480,1.1]]});
  assert.equal(set('velocity',[]),null);assert.deepEqual(track,before);
});
