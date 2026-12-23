import test from 'node:test'
import assert from 'node:assert/strict'
import {executeMusic,musicData,musicField,musicFn,musicObject} from './language.js'

const run=(code,g={},o={})=>executeMusic(code,g,o)
test('score math, precedence, conditional values, chained comparisons and short circuit',async()=>{
  assert.deepEqual(await run(`return [2**3**2, -2**2, 3**-1, 7//-3, -7%3,
    5 if 2<3<5 and 3 not in [0,1] else 0,
    None is None, False or 7, 0 and missing, not []]`),[512,-4,1/3,-3,2,5,true,7,0,true])
  assert.deepEqual(await run(`x = 12; y = 13; x, y = y, x
return x, y, .5, 25e-2, 1.5e+2, '钢琴\\n吉他', '🎵x'[0], 'True', 'return'`),[13,12,.5,.25,150,'钢琴\n吉他','🎵','True','return'])
})
test('def, positional/keyword binding, nested scopes, tuple unpacking, loops and slices',async()=>{
  const code=`# mixed unicode score
def phrase(start, count=4, step=2):
    notes = []
    for i in range(count):
        if i == 1: continue
        elif i >= 5: break
        else:
            notes.append(start+i*step)
    return notes
first = phrase(60,step=3,count=8)
next = [k + offset for k, offset in zip(first, [1,2,3,4]) if k>60]
return [first, next, first[::-1], first[-3:-1], first[3:0:-2], first[:], first[-1]]`
  assert.deepEqual(await run(code),[[60,66,69,72],[68,72,76],[72,69,66,60],[66,69],[72,66],[60,66,69,72],72])
  assert.equal(await run('def sum_to(n):\n    if n == 0: return 0\n    return n + sum_to(n-1)\nreturn sum_to(10)'),55)
  assert.equal(await run('def f(x):\n    def g(y): return x*y\n    return g\nreturn f(6)(7)'),42)
})
test('dict and list methods are explicit; score summary does not mutate JS input',async()=>{
  const notes=[{key:36,vel:90},{key:60,vel:75}]
  const out=await run(`d = {'total':0}
for i, n in enumerate(notes):
    d[n.key] = i
    n.vel += 1
    d.total += n.vel
x = [d.get('absent',5)]; x.extend([d[36], d['60']]); x.reverse()
return {'notes':notes,'values':x,'sum':d.total,'num':len(d.items())}`,{notes})
  assert.equal(Object.getPrototypeOf(out),null);assert.equal(Object.getPrototypeOf(out.notes[0]),null)
  assert.deepEqual(out.values,[1,0,5]);assert.equal(out.sum,167);assert.equal(out.num,3)
  assert.equal(notes[0].vel,90);assert.equal(out.notes[0].vel,91)
})
test('basic mathematical and statistical operations',async()=>{
  assert.deepEqual(await run(`a=[1,2,3,4]
return [math.sqrt(9), round(2.5), round(3.5), round(-1.5), floor(-2.4), ceil(2.1), sum(a), min(a), max(3,8), mean(a), statistics.median(a), quantile(a,.25), stdev([1,2,3]), pstdev([2,4]), sorted(a,reverse=True), clamp(120,0,100), any(a), all(a), str(2)]`),[3,2,4,-2,-3,3,10,1,8,2.5,2.5,1.75,1,1,[4,3,2,1],100,true,true,'2'])
  assert.equal(await run(`return '-'.join(' a,b '.strip().upper().split(','))`),'A-B')
})
test('opaque music handles, async properties/methods, copy-on-write and explicit mutable fields',async()=>{
  let key=61,value,impulse={gain:0},called=0
  const note=musicObject({id:'n',key:musicField(()=>key,async v=>{key=v}),data:musicField(()=>impulse,v=>{value=v})})
  const lane=musicObject({notes:musicField(async()=>[note]),gain:musicField(()=>impulse.gain,v=>{impulse.gain=v}),play:musicFn(async(args,kwargs,{signal})=>{
    called++;assert.equal(args[0],note);assert.equal(kwargs.velocity,90);assert.equal(Object.getPrototypeOf(kwargs),null)
    signal.throwIfAborted();return {status:'done'}
  })})
  const p=musicObject({track:musicFn(([name])=>{assert.equal(name,'钢琴');return lane})})
  const result=await run(`t=p.track('钢琴')
t.notes[0].key=60
t.gain -= 3
data = t.notes[0].data
data.gain = 4
t.notes[0].data = data
data.gain = 5
return t.play(t.notes[0], velocity=90).status`,{p})
  assert.equal(result,'done');assert.equal(key,60);assert.equal(called,1);assert.equal(value.gain,4);assert.equal(impulse.gain,-3)
  await assert.rejects(run('note.id = 9',{note}),/只读/)
  await assert.rejects(run('note.new = 9',{note}),/只读/)
  await assert.rejects(run('note.key = note',{note}),/句柄/)
})
test('import boundary never calls prototype methods, accessors or arbitrary functions',async()=>{
  let touched=false
  const trap=()=>{touched=true;throw Error('must not run')}
  const getter=Object.defineProperty({},'field',{enumerable:true,get:trap}),p=new Proxy({},{get:trap,ownKeys:trap})
  for(const v of [trap,new Date(),new Set(),Object.create({key:2}),getter,p,[trap],{then:trap},Object.defineProperty([],0,{get:trap})]){
    await assert.rejects(run('return v',{v}));assert.throws(()=>musicData(v))
  }
  await assert.rejects(run('return f()',{f:musicFn(()=>getter)}))
  await assert.rejects(run('return f()',{f:musicFn(()=>({then:trap}))}))
  assert.equal(touched,false)
})
test('only declared methods; no host globals, dangerous dynamic keys, coercion or function export',async()=>{
  const obj=musicObject({x:3,fn:musicFn(()=>1)}),g={obj,f:musicFn(()=>null)}
  for(const code of ['import os','return process','return globalThis','return window','return obj.constructor',
    `return {}['__proto__']`,`return {'then':f}`,`return {'constructor':1}`,`o={};o['__'+'proto__']={}`,
    `return []['map']`,`return [1].map`, `return str(obj)`, `return obj + 1`, `return ['x'] < []`,
    'return f', 'return [obj]', 'return {"f":obj.fn}', 'return len', 'return [1].append', 'def f(): pass\nreturn f',
    'return f(len)','return f([obj.fn])','x=[];x.append(x);return x','x={};x.s=x;return f(x)'])await assert.rejects(run(code,g),code)
})
test('trusted copy rejects handles and cycles; bounds expanded aliases, size and depth',()=>{
  const arr=[];arr.push(arr)
  for(const v of [arr,NaN,Infinity,undefined,Symbol(),1n,()=>1,musicFn(()=>1),musicObject(),musicField(()=>1)])assert.throws(()=>musicData(v))
  const x=['abc'],y=[x,x,x];assert.throws(()=>musicData(y,{maxValues:6}),/元素/)
  assert.throws(()=>musicData('大',{maxOutputBytes:4}),/返回数据/)
  assert.throws(()=>musicData(y,{maxDepth:1}),/嵌套/)
  assert.deepEqual(musicData(y),y);assert.notEqual(musicData(y)[0],x)
  const sample={'曲序':[1.2,-0,'案\n例',null,false,{},[]],part:'🎶'}
  const bytes=Buffer.byteLength(JSON.stringify(sample))
  assert.equal(JSON.stringify(musicData(sample,{maxOutputBytes:bytes})),JSON.stringify(sample))
  assert.throws(()=>musicData(sample,{maxOutputBytes:bytes-1}),/返回数据/)
})
test('large local arrays yield for cancellation; host callback cannot alter script-owned data',async()=>{
  const controller=new AbortController()
  setTimeout(()=>controller.abort(Error('中止大列表')),1)
  await assert.rejects(run('for i in range(500): x = range(3000)',{},{signal:controller.signal,maxValues:2_000_000}),/中止大列表/)
  const mutate=musicFn(([v])=>{v.notes[0].key=40})
  assert.equal(await run(`s={'notes':[{'key':43}]}\nmutate(s)\nreturn s.notes[0].key`,{mutate}),43)
})
test('invalid programs fail with line context, no partial callback on parse error',async()=>{
  let calls=0
  for(const code of ['if True:\n    x=3\n  return x', 'if 1:','return 5[0]', 'return 7/0','return x\n', 'return (3+2]',
    'return 1e999', 'return (1,2)[::0]', 'return range(1,4,0)','return 2**1024','return 1.5%0',
    'return max([])','def f(a,a):return a','def f(a): return a\nreturn f(1,a=1)','return y(a=1,a=2)',
    'return [1][2]', 'break','continue','return (',`return '\\q'`,`return 'unfinished`])await assert.rejects(run(code),code)
  await assert.rejects(run('op()\nimport os',{op:musicFn(()=>{calls++})}),/第 2 行/);assert.equal(calls,0)
  await assert.rejects(run('x=2\ny=3\nreturn x/0'),/第 3 行/)
})
test('loops, repeated strings, expanding structures and recursion are metered',async()=>{
  for(const [code,opts,reason] of [
    ['for i in range(100): pass',{maxSteps:120},/步数/],['return "x"*21',{maxString:20},/字符串/],
    ['return [1,2]*200',{maxList:100},/列表/],['x=[1];x.extend(x);x.extend(x);return x',{maxList:3},/列表/],
    ['return [1,2,3]',{maxValues:5},/元素/],['return min(1,max(2,3))',{maxCalls:1},/次数/],
    ['def f(): return f()\nreturn f()',{maxStack:4},/函数栈/],['return '+'('.repeat(100)+'0'+')'.repeat(100),{},/嵌套/],
    ['return '+'1+'.repeat(200)+'0',{},/嵌套/],['return range(1000000000)',{},/列表/],['return 0',{maxTokens:2},/符号/],
    ['x=[]\nfor i in range(30): x=[x,x]\nreturn x',{maxValues:5000},/元素/],['return "abc"',{maxOutputBytes:3},/返回数据/]
  ])await assert.rejects(run(code,{},opts),reason)
})
test('timeouts interrupt async host waits, cancel during CPU loop and honor pre-abort',async()=>{
  const slow=musicFn((a,q,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})))
  await assert.rejects(run('return slow()',{slow},{timeoutMs:30}),/超时/)
  const controller=new AbortController();setTimeout(()=>controller.abort(Error('手动取消')),3)
  await assert.rejects(run('for i in range(100000):\n    x = 2*i+3',{},{signal:controller.signal}),/手动取消/)
  await assert.rejects(run('return 1',{},{signal:controller.signal}),/手动取消/)
})
test('large source: many wrapped notes, edited in place and exported via selected fields',async()=>{
  const keys=Array.from({length:25000},(_,i)=>i%100)
  const notes=keys.map((_,i)=>musicObject({key:musicField(()=>keys[i],v=>{keys[i]=v})}))
  const out=await run(`for n in notes:\n    if n.key < 10: n.key += 12\nreturn [n.key for n in notes]`,{notes})
  assert.deepEqual(out,keys);assert.equal(out.length,25000);assert.equal(Math.min(...out),10)
})
