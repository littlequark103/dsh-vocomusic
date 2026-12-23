// Small interpreted score language. Neither text nor AST nodes become JS.
// The only capabilities are opaque tokens registered by trusted host code.
import {types} from 'node:util'
import {performance} from 'node:perf_hooks'
import {setImmediate as yieldTurn} from 'node:timers/promises'

const functions=new WeakMap(), objects=new WeakMap(), fields=new WeakMap(), userFns=new WeakMap()
const dict=()=>Object.create(null)
const fail=message=>{throw Error(message)}
const reserved=new Set(['prototype','constructor','then','toJSON','valueOf','toString','hasOwnProperty','isPrototypeOf','propertyIsEnumerable','toLocaleString'])
function key(k){
  if(typeof k==='number'&&Number.isFinite(k))return String(k)
  if(typeof k!=='string'||k.length>1024||k.startsWith('__')||reserved.has(k))fail('不允许的字段名或字典键')
  return k
}
function own(v,k){
  const d=Object.getOwnPropertyDescriptor(v,k)
  if(!d||!Object.hasOwn(d,'value'))fail('仅允许自有数据字段，不支持访问器')
  return d.value
}
function record(v){
  if(!v||typeof v!=='object'||types.isProxy(v)||![null,Object.prototype].includes(Object.getPrototypeOf(v)))fail('需要普通数据字典')
  return v
}
function token(map,payload){const h=Object.freeze(dict());map.set(h,payload);return h}
export function musicFn(fn){
  if(typeof fn!=='function')fail('musicFn 需要显式函数')
  return token(functions,fn)
}
export function musicField(get,set){
  if(typeof get!=='function'||(set!=null&&typeof set!=='function'))fail('musicField 需要读取函数和可选写入函数')
  return token(fields,{get,set})
}
export function musicObject(props={},extra={}){
  const members=new Map()
  for(const spec of [props,extra])for(const k of Object.keys(record(spec)))members.set(key(k),own(spec,k))
  return token(objects,members)
}

const defaults={maxSteps:5_000_000,maxList:100_000,maxString:262144,maxCalls:100_000,maxDepth:64,maxStack:32,
  maxValues:1_500_000,maxChars:32*1024*1024,maxOutputBytes:8*1024*1024,maxTokens:48_000,maxCodeBytes:131072,timeoutMs:120000}
function limits(opts){
  const cfg={...defaults}
  for(const k of Object.keys(cfg))if(opts[k]!=null){
    if(!Number.isSafeInteger(opts[k])||opts[k]<1||opts[k]>1_000_000_000)fail('运行预算无效：'+k)
    cfg[k]=opts[k]
  }
  cfg.maxDepth=Math.min(cfg.maxDepth,128);cfg.maxStack=Math.min(cfg.maxStack,128)
  return cfg
}
function budget(cfg,signal){
  let count=0,chars=0,steps=0,next=2048,calls=0,due=false
  const end=performance.now()+cfg.timeoutMs
  function check(){signal?.throwIfAborted();if(performance.now()>=end)fail('音乐程序执行超时')}
  function work(n=1){
    if((steps+=n)>cfg.maxSteps)fail('音乐程序计算步数超出预算')
    if(steps>=next){check();next=steps+2048;due=true}
  }
  // Synchronous array operations can use entire quanta. Yield on the next
  // interpreter boundary even if work() crossed the threshold inside a copy.
  function tick(){
    work()
    if(due){due=false;return true}
    return false
  }
  function size(n){if(n>cfg.maxList)fail('列表或字典长度超出预算');return n}
  function alloc(n=1){if((count+=n)>cfg.maxValues)fail('数据元素总量超出预算')}
  function text(n){if(n>cfg.maxString||(chars+=n)>cfg.maxChars)fail('字符串长度超出预算')}
  function call(){check();if(++calls>cfg.maxCalls)fail('函数调用次数超出预算')}
  return {cfg,signal,check,work,tick,size,alloc,text,call}
}
function number(v){if(typeof v!=='number'||!Number.isFinite(v))fail('需要有限数值');return v}
function integer(v){if(!Number.isSafeInteger(v))fail('需要安全整数');return v}
function string(v){if(typeof v!=='string')fail('需要字符串');return v}
function list(v){if(!Array.isArray(v))fail('需要列表或元组');return v}
function opaque(v){return functions.has(v)||objects.has(v)||fields.has(v)||userFns.has(v)}
function mapping(v){return v!==null&&typeof v==='object'&&!Array.isArray(v)&&!opaque(v)}

// Expand shared references and charge every occurrence. A tiny DAG must not
// produce an enormous JSON result. Never read inherited keys, hooks or proxies.
function copy(value,b,mode){
  const stack=new Set()
  let remaining=b.cfg.maxOutputBytes
  function bytes(n){if((remaining-=n)<0)fail('返回数据超出预算，请缩小范围或使用资源引用')}
  // Account as we go, before JSON encoding could allocate an expanded DAG.
  function encoded(s){
    if(s.length>remaining)fail('返回数据超出预算，请缩小范围或使用资源引用')
    bytes(Buffer.byteLength(JSON.stringify(s)))
  }
  function visit(v,depth){
    if(depth>b.cfg.maxDepth)fail('数据嵌套过深')
    b.alloc();b.work()
    if(v===null||typeof v==='boolean'){if(mode==='out')bytes(v===false?5:4);return v}
    if(typeof v==='number'){number(v);if(mode==='out')bytes(String(v).length);return v}
    if(typeof v==='string'){b.text(v.length);if(mode==='out')encoded(v);return v}
    if(mode==='in'&&v===undefined)return null
    if(!v||typeof v!=='object'||types.isProxy(v))fail('只允许普通数据与已注册的音乐对象')
    if(opaque(v)){
      if((mode==='in'&&functions.has(v))||(mode!=='out'&&objects.has(v)))return v
      fail('不能输出函数、字段或音乐对象句柄，请读取其数据字段')
    }
    if(stack.has(v))fail('不允许循环数据')
    stack.add(v)
    let result
    if(Array.isArray(v)){
      b.size(v.length);result=[];if(mode==='out')bytes(2+Math.max(0,v.length-1))
      for(let i=0;i<v.length;i++)result.push(visit(own(v,i),depth+1))
    }else{
      const names=Object.keys(record(v));b.size(names.length);result=dict()
      if(mode==='out')bytes(2+Math.max(0,names.length-1)+names.length)
      for(const k of names){key(k);b.text(k.length);if(mode==='out')encoded(k);result[k]=visit(own(v,k),depth+1)}
    }
    stack.delete(v);return result
  }
  return visit(value,0)
}
export function musicData(value,opts={}){return copy(value,budget(limits(opts),opts.signal),'out')}

// Tokens distinguish quoted literals from syntax, including keywords, newlines
// and indentation. Logical lines may span balanced brackets.
function lex(code,b){
  if(typeof code!=='string'||code.length>b.cfg.maxCodeBytes||Buffer.byteLength(code)>b.cfg.maxCodeBytes||!code.trim())fail('音乐代码为空或超长')
  const out=[],indents=[0],brackets=[],pairs={'(':')','[':']','{':'}'}
  const ident=/[\p{L}_][\p{L}\p{M}\p{N}_]*/uy,num=/(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y
  const op=/(?:\*\*|\/\/|[+\-*/%<>=!]=|[+\-*/%=<>():.,\[\]{};])/y
  const lines=code.replace(/\r\n?/g,'\n').split('\n')
  let line=0
  function error(s){fail(`第 ${line} 行：${s}`)}
  function add(type,value){if(out.length>=b.cfg.maxTokens)error('代码符号超出预算');out.push({type,value,line})}
  function symbol(x){add(x,x)}
  for(const s of lines){
    line++;b.check()
    let i=0
    while(s[i]===' ')i++
    if(s[i]==='\t')error('缩进请使用空格')
    if(i===s.length||s[i]==='#')continue
    if(!brackets.length){
      if(i>indents.at(-1)){indents.push(i);symbol('INDENT')}
      else{while(i<indents.at(-1)){indents.pop();symbol('DEDENT')}if(i!==indents.at(-1))error('缩进不一致')}
    }
    while(i<s.length){
      let c=s[i]
      if(c==='#')break
      if(c===' '||c==='\t'){i++;continue}
      if(c==='"'||c==="'"){
        let text='';i++
        while(i<s.length&&s[i]!==c){
          let v=s[i++]
          if(v==='\\'){
            const esc=s[i++]
            if(esc==='u'){
              const hex=s.slice(i,i+4);if(!/^[a-fA-F0-9]{4}$/.test(hex))error('无效 Unicode 转义')
              v=String.fromCharCode(parseInt(hex,16));i+=4
            }else v=({n:'\n',t:'\t',r:'\r',b:'\b',f:'\f','\\':'\\','"':'"',"'":"'"})[esc]??error('无效转义')
          }
          text+=v
        }
        if(i===s.length)error('字符串未闭合')
        i++;b.text(text.length);add('literal',text);continue
      }
      ident.lastIndex=num.lastIndex=op.lastIndex=i
      let m=ident.exec(s)
      if(m){
        const name=m[0];if(name.length>128||name.startsWith('__')||reserved.has(name))error('不允许的名称')
        add(words.has(name)?name:'id',name);i=ident.lastIndex;continue
      }
      m=num.exec(s);if(m){add('literal',number(Number(m[0])));i=num.lastIndex;continue}
      m=op.exec(s);if(!m)error('不支持的符号：'+c)
      if(Object.hasOwn(pairs,c))brackets.push(pairs[c]);else if(')]}'.includes(c)&&brackets.pop()!==c)error('括号不匹配')
      symbol(m[0]);i=op.lastIndex
    }
    if(!brackets.length)symbol('NL')
  }
  if(brackets.length)error('括号未闭合')
  while(indents.length>1){indents.pop();symbol('DEDENT')}
  symbol('EOF');return out
}
const words=new Set('if elif else for in def return break continue pass True False None and or not is import from while lambda class try except with raise yield global nonlocal del async await'.split(' '))
const binary=new Map([['or',1],['and',2],...['in','is','not','==','!=','<','<=','>','>='].map(x=>[x,4]),['+',5],['-',5],['*',6],['/',6],['//',6],['%',6],['**',8]])
function parse(tokens,b){
  let i=0,depth=0
  const at=(k=0)=>tokens[i+k]?.type
  const eat=k=>at()===k?(i++,true):false
  const error=s=>fail(`第 ${tokens[i].line} 行：${s}`)
  const need=k=>eat(k)?tokens[i-1].value:error(`需要 ${k}，遇到 ${at()}`)
  const enter=()=>{if(++depth>b.cfg.maxDepth)error('语法嵌套过深')}
  const node=(kind,props,line=tokens[i-1]?.line)=>({kind,line,...props})
  function targets(){
    const paren=eat('('),names=[need('id')]
    while(eat(','))names.push(need('id'))
    if(paren)need(')')
    return names
  }
  function expression(min=0){
    enter();const first=tokens[i],line=first.line;let x
    if(eat('id'))x=node('name',{name:first.value})
    else if(eat('literal')||eat('None')||eat('True')||eat('False'))x=node('value',{v:first.type==='literal'?first.value:first.type==='None'?null:first.type==='True'})
    else if(eat('-')||eat('+')||eat('not'))x=node('unary',{op:first.type,arg:expression(first.type==='not'?3:7)},line)
    else if(eat('(')||eat('[')){
      const close=first.type==='('?')':']'
      if(eat(close))x=node('list',{items:[]},line)
      else{
        const value=expression()
        if(close===']'&&eat('for')){
          const names=targets();need('in');const iterable=expression(1),filter=eat('if')?expression():null
          need(close);x=node('comprehension',{value,names,iterable,filter},line)
        }else if(close===')'&&eat(close))x=value
        else{
          const items=[value]
          while(eat(',')&&at()!==close)items.push(expression())
          need(close);x=node('list',{items},line)
        }
      }
    }else if(eat('{')){
      const items=[]
      if(at()!=='}')do{const k=expression();need(':');items.push([k,expression()])}while(eat(',')&&at()!=='}')
      need('}');x=node('dict',{items},line)
    }else error('不支持的表达式或关键字：'+at())
    while(true){
      if(eat('.'))x=node('field',{base:x,name:need('id')},line)
      else if(eat('[')){
        const start=at()===':'?null:expression()
        if(eat(':')){
          const end=[':',']'].includes(at())?null:expression(),step=eat(':')&&at()!==']'?expression():null
          x=node('slice',{base:x,start,end,step},line)
        }else x=node('index',{base:x,index:start},line)
        need(']')
      }else if(eat('(')){
        const args=[],kwargs=[],names=new Set()
        if(at()!==')')do{
          if(at()==='id'&&at(1)==='='){
            const k=need('id');need('=');if(names.has(k))error('关键字参数重复')
            names.add(k);kwargs.push([k,expression()])
          }else{if(kwargs.length)error('位置实参应在关键字参数之前');args.push(expression())}
          if(args.length+kwargs.length>128)error('实参过多')
        }while(eat(',')&&at()!==')')
        need(')');x=node('call',{callee:x,args,kwargs},line)
      }else if(min===0&&eat('if')){
        const test=expression(1);need('else');x=node('choose',{yes:x,test,no:expression()},line)
      }else{
        const prec=binary.get(at());if(!prec||prec<min)break
        const op=()=>{let v=tokens[i++].type;if(v==='not'){need('in');v='not in'}else if(v==='is'&&eat('not'))v='is not';return v}
        if(prec===4){
          const pairs=[]
          do{pairs.push([op(),expression(5)])}while(binary.get(at())===4)
          x=node('compare',{x,pairs},line)
        }else{const k=op();x=node('binary',{x,op:k,y:expression(k==='**'?prec:prec+1)},line)}
      }
    }
    depth--;return x
  }
  const endLine=()=>at()===';'||at()==='NL'
  function values(){
    const first=expression();if(at()!==',')return first
    const items=[first];while(eat(',')&&!endLine())items.push(expression())
    return node('list',{items},first.line)
  }
  function simple(loop){
    const line=tokens[i].line
    if(eat('return'))return node('return',{expr:endLine()?null:values()},line)
    if(eat('pass'))return node('pass',{})
    if(at()==='break'||at()==='continue'){if(!loop)error('仅限循环内使用');return node(tokens[i++].type,{})}
    const lhs=values()
    if(['=','+=','-=','*=','/=','%='].includes(at())){
      const op=tokens[i++].type
      if(!['name','index','field'].includes(lhs.kind)&&!(op==='='&&lhs.kind==='list'&&lhs.items.length&&lhs.items.every(x=>x.kind==='name')))error('赋值目标无效')
      return node('assign',{lhs,op,expr:values()},line)
    }
    return node('expr',{expr:lhs},line)
  }
  function simpleLine(loop){
    const block=[simple(loop)]
    while(eat(';')&&at()!=='NL')block.push(simple(loop))
    need('NL');return block
  }
  function suite(loop){
    need(':');if(!eat('NL'))return simpleLine(loop)
    need('INDENT');const body=block(loop);need('DEDENT');return body
  }
  function block(loop){
    enter();const body=[]
    while(!['EOF','DEDENT'].includes(at())){
      const line=tokens[i].line
      if(eat('if')){
        const branches=[];do{branches.push([expression(),suite(loop)])}while(eat('elif'))
        body.push(node('if',{branches,other:eat('else')?suite(loop):[]},line))
      }else if(eat('for')){
        const names=targets();need('in');const iterable=expression()
        body.push(node('for',{names,iterable,body:suite(true)},line))
      }else if(eat('def')){
        const name=need('id'),params=[],names=new Set();need('(');let optional=false
        if(at()!==')')do{
          const k=need('id');if(names.has(k)||params.length>=64)error('形参重复或过多')
          names.add(k);const def=eat('=')?expression():null
          if(optional&&!def)error('默认参数必须放在最后');optional=!!def;params.push([k,def])
        }while(eat(',')&&at()!==')')
        need(')');body.push(node('def',{name,params,body:suite(false)},line))
      }else body.push(...simpleLine(loop))
    }
    depth--;return body
  }
  const tree=block(false);need('EOF');return tree
}

function scalar(v){
  if(v===null)return 'None'
  if(typeof v==='boolean')return v?'True':'False'
  if(typeof v==='string'||typeof v==='number')return String(v)
  fail('复合值不可转换为文本，请指定数据字段')
}
function normalize(i,n){integer(i);if(i<0)i+=n;if(i<0||i>=n)fail('下标越界');return i}
function checkArgs(args,kwargs,min,max=min,allowed=[]){
  if(args.length<min||args.length>max||Object.keys(kwargs).some(k=>!allowed.includes(k)))fail('参数数量或关键字不正确')
}
function scope(parent=null){return {vars:new Map(),parent}}
function resolve(env,name){
  for(let e=env;e;e=e.parent)if(e.vars.has(name))return e.vars.get(name)
  fail('未定义变量：'+name)
}
function engine(b){
  const root=scope(),internals=new WeakMap(),counts=new WeakMap()
  let stack=0,line=1
  function make(fn){const h=token(functions,null);internals.set(h,fn);return h}
  function length(v){
    if(!mapping(v))return typeof v==='string'?v.length:list(v).length
    if(!counts.has(v)){const n=Object.keys(v).length;b.work(n);counts.set(v,n)}
    return counts.get(v)
  }
  function truth(v){return typeof v==='string'||Array.isArray(v)||mapping(v)?length(v)>0:!!v}
  function put(v,k,value){
    key(k)
    if(!Object.hasOwn(v,k)){
      const n=b.size(length(v)+1);b.alloc();b.text(k.length);counts.set(v,n)
    }
    v[k]=value
  }
  function array(n,fn){b.size(n);b.work(n);b.alloc(n+1);return Array.from({length:n},(_,i)=>fn(i))}
  function chars(v){b.size(v.length);b.work(v.length);b.alloc(v.length);return [...v]}
  function iter(v){
    if(typeof v==='string')return chars(v)
    if(Array.isArray(v))return v
    if(mapping(v)){const n=length(v);b.work(n);b.alloc(n);return Object.keys(v)}
    fail('需要可迭代列表、字典或字符串')
  }
  function bind(env,names,value){
    if(names.length===1){env.vars.set(names[0],value);return}
    const values=iter(value);if(values.length!==names.length)fail('解包数量不一致')
    names.forEach((name,i)=>env.vars.set(name,values[i]))
  }
  function append(v,x){b.size(v.length+1);b.alloc();v.push(x)}
  function cmp(a,c){
    if(typeof a==='string'&&typeof c==='string')b.work(1+Math.min(a.length,c.length))
    else{number(a);number(c)}
    return a===c?0:a<c?-1:1
  }
  function eq(a,c,d=0){
    if(d>b.cfg.maxDepth)fail('比较嵌套过深')
    b.work()
    if(typeof a==='string'&&typeof c==='string')b.work(Math.min(a.length,c.length))
    if(a===c)return true
    if(Array.isArray(a)&&Array.isArray(c))return a.length===c.length&&a.every((v,i)=>eq(v,c[i],d+1))
    if(mapping(a)&&mapping(c)){
      if(length(a)!==length(c))return false
      b.work(length(a));return Object.keys(a).every(k=>Object.hasOwn(c,k)&&eq(a[k],c[k],d+1))
    }
    return false
  }
  function compare(a,op,c){
    if(op==='is'||op==='is not')return (a===c)===(op==='is')
    if(op==='=='||op==='!=')return eq(a,c)===(op==='==')
    if(op==='in'||op==='not in'){
      let found
      if(typeof c==='string'){b.work(c.length);found=c.includes(string(a))}
      else if(mapping(c))found=Object.hasOwn(c,key(a))
      else found=list(c).some(x=>eq(x,a))
      return found===(op==='in')
    }
    const n=cmp(a,c);return op==='<'?n<0:op==='>'?n>0:op==='<='?n<=0:n>=0
  }
  function arithmetic(a,op,c){
    if(op==='+'&&typeof a==='string'){b.text(a.length+string(c).length);return a+c}
    if(op==='+'&&Array.isArray(a))return array(a.length+list(c).length,i=>i<a.length?a[i]:c[i-a.length])
    if(op==='*'){
      if(typeof c==='string'||Array.isArray(c))[a,c]=[c,a]
      if(typeof a==='string'||Array.isArray(a)){
        const n=Math.max(0,integer(c)),size=n*a.length
        if(typeof a==='string'){b.text(size);return size?a.repeat(n):''}
        return array(size,i=>a[i%a.length])
      }
    }
    number(a);number(c)
    if((op==='/'||op==='//'||op==='%')&&c===0)fail('除数不能为零')
    switch(op){
      case '+':return number(a+c)
      case '-':return number(a-c)
      case '*':return number(a*c)
      case '/':return number(a/c)
      case '//':return number(Math.floor(a/c))
      case '%':{const r=a%c;return r&&Math.sign(r)!==Math.sign(c)?r+c:r}
      case '**':return number(a**c)
      default:fail('不支持的运算')
    }
  }
  function slice(v,start,end,step){
    const str=typeof v==='string',xs=str?chars(v):list(v),n=xs.length
    step=step==null?1:integer(step);if(!step)fail('切片步长不能为零')
    const forward=step>0,lo=forward?0:-1,hi=forward?n:n-1
    const index=(k,defaultValue)=>k==null?defaultValue:Math.min(hi,Math.max(lo,integer(k)<0?k+n:k))
    const first=index(start,forward?lo:hi),last=index(end,forward?hi:lo)
    const result=array(Math.max(0,Math.ceil((last-first)/step)),i=>xs[first+i*step])
    if(str){const s=result.join('');b.text(s.length);return s}
    return result
  }
  function intrinsic(v,k){
    if(Array.isArray(v)){
      if(k==='append')return make((a,q)=>{checkArgs(a,q,1);append(v,a[0]);return null})
      if(k==='extend')return make((a,q)=>{
        checkArgs(a,q,1);const added=iter(a[0]),n=added.length;b.size(v.length+n);b.work(n);b.alloc(n)
        for(let i=0;i<n;i++)v.push(added[i]);return null
      })
      if(k==='pop')return make((a,q)=>{checkArgs(a,q,0,1);const i=normalize(a.length?a[0]:-1,v.length);b.work(v.length-i);return v.splice(i,1)[0]})
      if(k==='count')return make((a,q)=>{checkArgs(a,q,1);return v.reduce((n,x)=>n+Number(eq(x,a[0])),0)})
      if(k==='copy')return make((a,q)=>{checkArgs(a,q,0);return array(v.length,i=>v[i])})
      if(k==='reverse')return make((a,q)=>{checkArgs(a,q,0);b.work(v.length);v.reverse();return null})
    }
    if(mapping(v)){
      if(k==='get')return make((a,q)=>{checkArgs(a,q,1,2);const name=key(a[0]);return Object.hasOwn(v,name)?v[name]:a[1]??null})
      if(['keys','values','items'].includes(k))return make((a,q)=>{
        checkArgs(a,q,0);const ks=iter(v)
        return k==='keys'?ks:array(ks.length,i=>k==='values'?v[ks[i]]:array(2,j=>j?v[ks[i]]:ks[i]))
      })
    }
    if(typeof v==='string'){
      if(['lower','upper','strip'].includes(k))return make((a,q)=>{
        checkArgs(a,q,0);b.work(v.length);const s=k==='lower'?v.toLowerCase():k==='upper'?v.toUpperCase():v.trim();b.text(s.length);return s
      })
      if(k==='startswith'||k==='endswith')return make((a,q)=>{
        checkArgs(a,q,1);const s=string(a[0]);b.work(s.length);return k==='startswith'?v.startsWith(s):v.endsWith(s)
      })
      if(k==='split')return make((a,q)=>{
        checkArgs(a,q,0,1);b.work(v.length);b.text(v.length)
        if(a.length&&!string(a[0]))fail('分隔符不能为空')
        const parts=a.length?v.split(a[0],b.cfg.maxList+1):v.trim()?v.trim().split(/\s+/u,b.cfg.maxList+1):[]
        b.alloc(b.size(parts.length));return parts
      })
      if(k==='join')return make((a,q)=>{
        checkArgs(a,q,1);const xs=list(a[0]);b.work(xs.length);let n=Math.max(xs.length-1,0)*v.length
        for(const x of xs)n+=string(x).length
        b.text(n);return xs.join(v)
      })
    }
    fail('没有可用的字段或方法：'+k)
  }
  // Host callbacks must opt in. Validate before promise assimilation so a
  // plain object with a getter or a custom then() never gets executed here.
  async function host(fn,...args){
    b.check()
    let result=fn(...args)
    if(types.isPromise(result)){
      const {signal}=b
      let stop
      try{
        const aborted=new Promise((_,reject)=>{stop=()=>reject(signal.reason);if(signal.aborted)stop();else signal.addEventListener('abort',stop,{once:true})})
        result=await Promise.race([result,aborted])
      }finally{signal.removeEventListener('abort',stop)}
    }
    b.check();return copy(result,b,'in')
  }
  async function get(v,k,dot){
    if(!dot&&(typeof v==='string'||Array.isArray(v))){const xs=typeof v==='string'?chars(v):v;return xs[normalize(k,xs.length)]}
    k=key(k)
    if(objects.has(v)){
      const members=objects.get(v);if(!members.has(k))fail('未注册音乐字段：'+k)
      const member=members.get(k)
      if(fields.has(member))return host(fields.get(member).get)
      return copy(member,b,'in')
    }
    if(mapping(v)&&Object.hasOwn(v,k))return v[k]
    if(dot)return intrinsic(v,k)
    fail('字典缺少键：'+k)
  }
  async function set(v,k,dot,x){
    if(!dot&&Array.isArray(v)){v[normalize(k,v.length)]=x;return}
    k=key(k)
    if(objects.has(v)){
      const field=fields.get(objects.get(v).get(k))
      if(!field?.set)fail('音乐字段未注册或只读：'+k)
      await host(field.set,copy(x,b,'out'));return
    }
    if(mapping(v)){put(v,k,x);return}
    fail('不可写入该目标')
  }
  function builtin(name,min,max,fn,allowed=[]){
    root.vars.set(name,make((a,q)=>{checkArgs(a,q,min,max,allowed);return fn(a,q)}))
  }
  function sort(xs,rev=false){
    const out=array(xs.length,i=>xs[i]);return out.sort((a,c)=>rev?cmp(c,a):cmp(a,c))
  }
  const math=dict(),stats=dict()
  for(const name of ['abs','floor','ceil','sqrt','sin','cos','tan','log','log2','log10','exp','trunc','sign','pow']){
    const n=name==='pow'?2:1
    builtin(name,n,n,a=>number(Math[name](...a.map(number))))
    math[name]=root.vars.get(name)
  }
  math.pi=Math.PI;math.e=Math.E;root.vars.set('math',math)
  builtin('round',1,2,([v,d=0])=>{
    number(v);if(Math.abs(integer(d))>15)fail('round 精度应在 ±15 以内')
    const power=10**d,x=number(v*power),n=Math.floor(x)
    return number((x-n===.5&&n%2===0?n:Math.round(x))/power)
  })
  builtin('clamp',3,3,([x,lo,hi])=>Math.min(number(hi),Math.max(number(lo),number(x))))
  builtin('len',1,1,([v])=>typeof v==='string'?chars(v).length:length(v))
  builtin('bool',1,1,([v])=>truth(v));builtin('str',1,1,([v])=>{const s=scalar(v);b.text(s.length);return s})
  for(const name of ['int','float'])builtin(name,1,1,([v])=>{
    if(typeof v==='string'){b.work(v.length);if(!v.trim())fail('数字文本不能为空');v=Number(v)}
    if(typeof v==='boolean')v=Number(v)
    return name==='int'?integer(Math.trunc(number(v))):number(v)
  })
  builtin('range',1,3,a=>{
    const [start,end,step=1]=a.length===1?[0,a[0]]:a;integer(start);integer(end);if(!integer(step))fail('range 步长不能为零')
    return array(Math.max(0,Math.ceil((end-start)/step)),i=>integer(start+i*step))
  })
  builtin('list',0,1,a=>{const xs=a.length?iter(a[0]):[];return array(xs.length,i=>xs[i])})
  builtin('dict',0,1,([v=dict()])=>{
    if(!mapping(v))fail('需要字典');const out=dict();for(const k of iter(v))put(out,k,v[k]);return out
  })
  builtin('enumerate',1,2,([v,start=0])=>{const xs=iter(v);integer(start);return array(xs.length,i=>array(2,j=>j?xs[i]:integer(start+i)))})
  builtin('zip',1,64,a=>{const xs=a.map(iter);return array(Math.min(...xs.map(x=>x.length)),i=>array(xs.length,j=>xs[j][i]))})
  builtin('reversed',1,1,([v])=>{const xs=iter(v);return array(xs.length,i=>xs[xs.length-1-i])})
  builtin('sorted',1,1,([v],q)=>sort(iter(v),truth(q.reverse)),['reverse'])
  for(const name of ['all','any'])builtin(name,1,1,([v])=>{const xs=iter(v);b.work(xs.length);return name==='all'?xs.every(truth):xs.some(truth)})
  for(const name of ['min','max'])builtin(name,1,128,a=>{
    const xs=a.length===1?iter(a[0]):a;if(!xs.length)fail('空序列没有极值');b.work(xs.length)
    return xs.reduce((x,y)=>cmp(x,y)===(name==='min'?1:-1)?y:x)
  })
  for(const name of ['sum','mean','median','stdev','pstdev','quantile']){
    const n=name==='quantile'?2:1
    builtin(name,n,n,([v,q])=>{
      const xs=list(v),n=xs.length;b.work(n)
      if(!n&&name!=='sum'||name==='stdev'&&n<2)fail('样本数量不足')
      const total=number(xs.reduce((s,x)=>s+number(x),0))
      if(name==='sum')return total
      const avg=total/n;if(name==='mean')return avg
      if(name==='stdev'||name==='pstdev')return number(Math.sqrt(xs.reduce((s,x)=>s+(x-avg)**2,0)/(name==='stdev'?n-1:n)))
      if(name==='median')q=.5
      if(number(q)<0||q>1)fail('分位数应为 0–1')
      const ordered=sort(xs),p=(n-1)*q,i=Math.floor(p),w=p-i
      return number((1-w)*ordered[i]+w*ordered[Math.ceil(p)])
    })
    stats[name]=root.vars.get(name)
  }
  root.vars.set('statistics',stats)

  async function invoke(fn,args,kwargs){
    b.call()
    if(internals.has(fn))return internals.get(fn)(args,kwargs)
    if(functions.has(fn)){
      if(!functions.get(fn))fail('不可跨运行时复用函数')
      return host(functions.get(fn),copy(args,b,'args'),copy(kwargs,b,'args'),{signal:b.signal})
    }
    const f=userFns.get(fn);if(!f)fail('目标不是注册函数')
    if(++stack>b.cfg.maxStack)fail('函数栈超出预算')
    try{
      const env=scope(f.env)
      if(args.length>f.params.length)fail('位置参数过多')
      for(let i=0;i<f.params.length;i++){
        const [k,def]=f.params[i],named=Object.hasOwn(kwargs,k)
        if(named&&i<args.length)fail('重复实参：'+k)
        if(!named&&i>=args.length&&def===undefined)fail('缺少实参：'+k)
        env.vars.set(k,named?kwargs[k]:i<args.length?args[i]:def)
        if(named)delete kwargs[k]
      }
      if(Object.keys(kwargs).length)fail('未知关键字参数')
      return (await block(f.body,env))?.value??null
    }finally{stack--}
  }
  async function expr(x,env,d=0){
    if(d>b.cfg.maxDepth)fail('表达式嵌套过深')
    if(b.tick())await yieldTurn(undefined,{signal:b.signal})
    const run=arg=>expr(arg,env,d+1)
    line=x.line
    switch(x.kind){
      case 'value':return x.v
      case 'name':return resolve(env,x.name)
      case 'unary':{const v=await run(x.arg);return x.op==='not'?!truth(v):x.op==='+'?number(v):-number(v)}
      case 'binary':{
        const a=await run(x.x)
        if(x.op==='and')return truth(a)?run(x.y):a
        if(x.op==='or')return truth(a)?a:run(x.y)
        return arithmetic(a,x.op,await run(x.y))
      }
      case 'choose':return run(truth(await run(x.test))?x.yes:x.no)
      case 'compare':{
        let a=await run(x.x)
        for(const [op,y] of x.pairs){const c=await run(y);if(!compare(a,op,c))return false;a=c}
        return true
      }
      case 'field':return get(await run(x.base),x.name,true)
      case 'index':return get(await run(x.base),await run(x.index),false)
      case 'slice':return slice(await run(x.base),x.start&&await run(x.start),x.end&&await run(x.end),x.step&&await run(x.step))
      case 'list':{const xs=[];for(const arg of x.items)append(xs,await run(arg));return xs}
      case 'dict':{const v=dict();for(const [k,arg] of x.items)put(v,key(await run(k)),await run(arg));return v}
      case 'comprehension':{
        const local=scope(env),xs=[],source=iter(await run(x.iterable))
        for(let i=0,n=source.length;i<n&&i<source.length;i++){
          bind(local,x.names,source[i])
          if(!x.filter||truth(await expr(x.filter,local,d+1)))append(xs,await expr(x.value,local,d+1))
        }
        return xs
      }
      case 'call':{
        const fn=await run(x.callee),args=[],kwargs=dict()
        for(const arg of x.args)args.push(await run(arg))
        for(const [k,v] of x.kwargs)kwargs[k]=await run(v)
        line=x.line;return invoke(fn,args,kwargs)
      }
      default:fail('无效表达式')
    }
  }
  async function assign(x,env){
    const l=x.lhs,field=l.kind==='field',simple=l.kind==='name',aug=x.op!=='='
    if(l.kind==='list'){bind(env,l.items.map(n=>n.name),await expr(x.expr,env));return}
    let v,k,prev,value
    if(!aug)value=await expr(x.expr,env)
    if(!simple){v=await expr(l.base,env);k=field?l.name:await expr(l.index,env)}
    if(aug){prev=simple?resolve(env,l.name):await get(v,k,field);value=arithmetic(prev,x.op[0],await expr(x.expr,env))}
    line=x.line
    if(simple)env.vars.set(l.name,value);else await set(v,k,field,value)
  }
  async function block(stmts,env){
    for(const x of stmts){
      if(b.tick())await yieldTurn(undefined,{signal:b.signal})
      line=x.line
      switch(x.kind){
        case 'expr':await expr(x.expr,env);break
        case 'assign':await assign(x,env);break
        case 'pass':break
        case 'break':case 'continue':return {kind:x.kind}
        case 'return':return {kind:'return',value:x.expr?await expr(x.expr,env):null}
        case 'if':{
          let chosen=x.other
          for(const [test,yes] of x.branches)if(truth(await expr(test,env))){chosen=yes;break}
          const r=await block(chosen,env);if(r)return r;break
        }
        case 'for':{
          const xs=iter(await expr(x.iterable,env))
          for(let i=0,n=xs.length;i<n&&i<xs.length;i++){
            bind(env,x.names,xs[i]);const r=await block(x.body,env)
            if(r?.kind==='break')break
            if(r?.kind==='return')return r
          }
          break
        }
        case 'def':{
          const params=[]
          for(const [k,def] of x.params)params.push([k,def?await expr(def,env):undefined])
          env.vars.set(x.name,token(userFns,{params,env,body:x.body}));break
        }
        default:fail('无效语句')
      }
    }
  }
  return async(tree,globals)=>{
    for(const k of Object.keys(record(globals)))root.vars.set(key(k),copy(own(globals,k),b,'in'))
    try{
      const r=await block(tree,root);b.check();const result=copy(r?.value??null,b,'out');b.check();return result
    }catch(e){
      b.signal.throwIfAborted()
      if(types.isNativeError(e))throw Object.assign(Error(`音乐程序第 ${line} 行：${e.message}`),{code:e.code})
      fail(`音乐程序第 ${line} 行：操作失败`)
    }
  }
}

export async function executeMusic(code,globals={},options={}){
  const cfg=limits(options),controller=new AbortController()
  const signal=options.signal?AbortSignal.any([controller.signal,options.signal]):controller.signal
  const timer=setTimeout(()=>controller.abort(Error('音乐程序执行超时')),cfg.timeoutMs)
  try{
    const b=budget(cfg,signal);b.check()
    const tree=parse(lex(code,b),b)
    return await engine(b)(tree,globals)
  }finally{clearTimeout(timer)}
}
