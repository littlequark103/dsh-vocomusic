// Owner-initiated, read-only registration. No YAML loader, model runtime or code from a bank.
import {createHash} from 'node:crypto'
import {lstat,open,opendir,realpath} from 'node:fs/promises'
import {basename,isAbsolute,join,parse,relative,resolve,sep} from 'node:path'

function check(ok,message){if(!ok)throw Error(message)}
const sha=value=>createHash('sha256').update(value).digest('hex')
const stamp=st=>[st.dev,st.ino,st.size,st.ctimeMs,st.mtimeMs].join(':')
async function hashStream(handle){
  const digest=createHash('sha256')
  for await(const block of handle.createReadStream({autoClose:false,highWaterMark:1024**2}))digest.update(block)
  return digest.digest('hex')
}
// Only discovery caches file identities. Explicit registration, a deep refresh
// and the Python renderer independently verify the original bytes.
const verified=new Map()
function cachedCheck(key,signature,refresh,checkBytes){
  const old=verified.get(key)
  if(!refresh&&old?.signature===signature)return old.promise
  if(verified.size>=16)verified.clear()
  const promise=checkBytes().catch(e=>{if(verified.get(key)?.promise===promise)verified.delete(key);throw e})
  verified.set(key,{signature,promise})
  return promise
}
export async function verifyVocoder(path,refresh=false){
  const st=await lstat(path)
  check(st.isFile()&&st.size===56616643&&!relative(path,await realpath(path)),'OpenVPI 声码器文件无效或已重定向')
  await cachedCheck(path,stamp(st),refresh,async()=>{
    const handle=await open(path,'r')
    try{
      check(stamp(await handle.stat())===stamp(st)&&await hashStream(handle)==='b297c0c790dbcfe6b2123d87cc20bf8718969f91ffa3170a198c8fb53686155d'&&stamp(await handle.stat())===stamp(st),'OpenVPI 声码器版本不符')
    }finally{await handle.close()}
  })
}
const folders=['','dsdur','dspitch','dsvariance']
const prefix=['0101_qixuan_muon1_acoustic','0102_qixuan_newdict_dur','0102_qixuan_muon1_pitch','0102_qixuan_muon1_multivar']
function files(qixuan){
  const common=folders.flatMap((dir,i)=>{
    const stem=qixuan?prefix[i]+'.':'',model=qixuan?stem+'qixuan.':''
    const weights=dir?[model+'linguistic.onnx',model+dir.slice(2)+'.onnx']:[qixuan?stem+'qixuan.onnx':'acoustic.onnx']
    return ['dsconfig.yaml',stem+'languages.json',stem+'phonemes.json',...weights].map(key=>dir?dir+'/'+key:key)
  })
  const extras=qixuan?['Terms_of_Use.zh-CN.pdf','qixuan.png','qixuan1000x1000.png','qixuan256x256.png','dsdur/dsdict.yaml','dsvariance/dsdict.yaml']:
    ['README.md','avatar.png','portrait.png','dspitch/variance.onnx','dsdur/dsdict-ko.yaml','dsdur/dsdict-nan.yaml','dsdur/dsdict-zh-yue.yaml']
  return [...common,...extras,'character.yaml','character.txt','dsdur/dsdict-en.yaml','dsdur/dsdict-ja.yaml','dsdur/dsdict-zh.yaml','dspitch/dsdict.yaml'].sort()
}

// SHA-256 of compact JSON {relativePosixPath:sha256(bytes), ...}, sorted by ASCII key.
// Pin the complete original packages, including Beike's extra pitch model and both notices.
const known=[
  {id:'qixuan-2.7.0',name:'绮萱',files:files(true),
   config:'94dba50da20964c04224dc351dba16feceeada18a755981f90c3bac315951127',
   digest:'bc12b9fc2d96b9cf46f06c639bb50d21a9bfe6965a7465b4c2eda3951cf58d0a',
   detail:'绮萱 2.7.0 原版文件校验通过。请阅读使用须知；发布须显著标明 AI 合成、绮萱和 DiffSinger。'},
  {id:'beike-0.6.0',name:'deepseek贝壳',files:files(false),
   config:'a0529da5da32b646d6e611be87bd43520b862cd2cb43d7721d3ad6a90f53e86e',
   digest:'ec769aa0d5ea66fa3f595d0f753e11e9db43789331ec473fb87e3986c15b6c3d',
   detail:'deepseek贝壳 0.6.0 原版文件校验通过。SingularityT. / Singularity Team 第三方制作，非官方；商用与再分发请另行确认授权。'}
]

async function inventory(input){
  check(typeof input==='string'&&input.length<=2048&&isAbsolute(input)&&!/^[/\\]{2}|[\x00-\x1f]|(?:^|[/\\])\.\.(?:[/\\]|$)/.test(input),'请选择已完整解压的本机声库绝对目录')
  if(process.platform==='win32')check(/^[a-z]:[/\\]/i.test(input)&&!input.slice(2).includes(':'),'不支持网络、设备或相对路径')
  const root=resolve(input),volume=parse(root).root,entries=new Map()
  check(root!==volume,'不能选择磁盘根目录')
  let current=volume
  for(const part of root.slice(volume.length).split(sep)){
    current=join(current,part)
    check((await lstat(current)).isDirectory()&&!relative(current,await realpath(current)),'声库目录及其上级不能是链接或重定向')
  }
  let count=0
  async function scan(dir,depth){
    check(depth<=8,'声库子目录过深')
    for await(const item of await opendir(dir)){
      check(++count<=2048,'声库文件过多，请只选择单个歌手目录')
      const path=join(dir,item.name),key=relative(root,path).split(sep).join('/'),stat=await lstat(path)
      check(!stat.isSymbolicLink()&&!relative(path,await realpath(path)),'声库内不允许链接或重定向：'+key)
      if(stat.isDirectory())await scan(path,depth+1)
      else{
        check(stat.isFile()&&stat.nlink===1,'声库内只允许普通文件：'+key)
        entries.set(key,{path,stat})
      }
    }
  }
  await scan(root,0)
  async function read(key,limit,action){
    const entry=entries.get(key)
    check(entry&&entry.stat.size>0,'声库缺少文件或文件为空：'+key)
    const {path,stat}=entry
    check(stat.size<=limit,'声库文件过大：'+key)
    const handle=await open(path,'r')
    try{
      const unchanged=s=>s.dev===stat.dev&&s.ino===stat.ino&&s.size===stat.size&&s.ctimeMs===stat.ctimeMs&&s.nlink===1
      check(unchanged(await handle.stat())&&!relative(path,await realpath(path)),'声库文件已改变：'+key)
      const value=await action(handle,stat.size)
      check(unchanged(await handle.stat()),'校验期间声库文件已改变：'+key)
      return value
    }finally{await handle.close()}
  }
  const bytes=(key,max=262144)=>read(key,max,h=>h.readFile())
  const hash=key=>read(key,1024**3,hashStream)
  return {root,entries,bytes,hash,read}
}

// Only accept simple, unambiguous scalar references in an unadapted package.
function metadata(bytes){
  const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes)
  check(!/[\0\t]|(?:^|[\s"'])\.\.[/\\]|(?:^|\s)[!&*]/m.test(text),'配置包含无效路径或不支持的 YAML 引用')
  const values=new Map()
  for(const line of text.split(/\r?\n/)){
    if(!line.trim()||/^\s*#|^---\s*$|^\.\.\.\s*$/.test(line))continue
    const pair=/^([\w-]+):\s*(.*?)\s*(?:\s+#.*)?$/.exec(line)
    if(!pair){check(/^ +/.test(line)&&!/^ +(?:acoustic|phonemes|languages|linguistic|dur|pitch|variance):/.test(line),'无法安全识别声库配置');continue}
    const [,key,value]=pair
    check(!values.has(key),'重复的声库配置项：'+key)
    values.set(key,value.replace(/^(["'])(.*)\1$/,'$2'))
  }
  return values
}

// Walk protobuf envelopes only. Skip tensor payloads by offset; never instantiate an ONNX graph.
async function modelEnvelope(handle,size){
  const error='ONNX 文件损坏、截断或结构不受支持'
  let pos=0,start=-1,buffer=Buffer.alloc(0),fields=0,reads=0
  async function integer(end){
    let value=0,scale=1
    for(let i=0;i<10;i++){
      check(pos<end,error)
      if(pos>=start+buffer.length){
        check(++reads<=2048,error)
        start=pos;buffer=Buffer.alloc(Math.min(8192,size-pos))
        const {bytesRead}=await handle.read(buffer,0,buffer.length,pos)
        check(bytesRead===buffer.length,error)
      }
      const byte=buffer[pos++-start];value+=(byte&127)*scale
      if(byte<128)return value
      scale*=128
    }
    throw Error(error)
  }
  let ir=false,graph=false,opset=false,node=false,output=false
  async function walk(end,inGraph){
    while(pos<end){
      check(++fields<=100000,error)
      const tag=await integer(end),id=Math.floor(tag/8),type=tag%8
      check(id>0&&id<2**29,error)
      if(type===0){const value=await integer(end);if(!inGraph&&id===1)ir=value>0}
      else if(type===1||type===5)pos+=type===1?8:4
      else if(type===2){
        const length=await integer(end),next=pos+length
        check(next<=end,error)
        if(!inGraph&&id===7){check(!graph,error);graph=true;await walk(next,true)}
        else if(!inGraph&&id===8&&length)opset=true
        else if(inGraph&&id===1&&length)node=true
        else if(inGraph&&id===12&&length)output=true
        pos=next
      }else throw Error(error)
      check(pos<=end,error)
    }
  }
  await walk(size,false)
  check(ir&&graph&&opset&&node&&output,error)
}

async function inspectPending(bank,config){
  const {entries,bytes,read}=bank
  const fields=['acoustic','linguistic','dur','pitch','variance','phonemes','languages']
  for(const dir of folders){
    const base=dir?dir+'/':''
    if(dir&&![...entries.keys()].some(k=>k.startsWith(base)))continue
    const values=metadata(dir?await bytes(base+'dsconfig.yaml'):config)
    for(const key of dir?['linguistic',dir.slice(2)]:['acoustic','phonemes'])check(values.get(key),'缺少声库配置项：'+key)
    if(values.get('use_lang_id')==='true')check(values.get('languages'),'缺少语言表配置')
    for(const key of fields){
      if(!values.has(key))continue
      const file=values.get(key).replaceAll('\\','/')
      check(!/[\x00-\x1f:*?<>|"']/.test(file)&&file.split('/').every(p=>p&&p!=='.'&&p!=='..'&&!/[. ]$/.test(p)),'配置引用不能越界：'+key)
      const path=base+file
      if(key==='phonemes'||key==='languages'){
        check(/\.(json|txt)$/i.test(file),'不支持的音素或语言表格式')
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await bytes(path,4194304)).trim()
        check(text&&!text.includes('\0'),'音素或语言表为空或损坏')
        if(/\.json$/i.test(file)){
          const table=JSON.parse(text)
          check(table&&typeof table==='object'&&Object.keys(table).length,'音素或语言表损坏')
        }
      }else{
        check(/\.onnx$/i.test(file),'仅支持已解压的 ONNX 声库')
        await read(path,2*1024**3,modelEnvelope)
      }
    }
  }
}

async function verifyKnown(bank,item,refresh){
  if(item.id==='beike-0.6.0')check(![...bank.entries.keys()].some(k=>k.toLowerCase()==='dsdur/dsdict.yaml'),'贝壳存在额外的默认词典，请使用完整原版')
  let size=0
  const signature=item.files.map(key=>{
    const entry=bank.entries.get(key)
    check(entry&&entry.stat.size>0,'声库缺少文件或文件为空：'+key)
    size+=entry.stat.size
    return stamp(entry.stat)
  }).join('|')
  check(size===(item.id==='qixuan-2.7.0'?540817652:582517328),item.name+' 声库文件大小不符，请重新完整解压原版')
  await cachedCheck(item.id+'|'+bank.root,signature,refresh,async()=>{
    const hashes={}
    for(const key of item.files)hashes[key]=await bank.hash(key)
    check(sha(JSON.stringify(hashes))===item.digest,item.name+' 声库原版指纹校验失败，请检查版本、模型和词典')
  })
}
export async function verifyVoiceBank(path,id,refresh=false){
  const item=known.find(x=>x.id===id)
  check(item,'未知声库')
  await verifyKnown(await inventory(path),item,refresh)
}
export async function inspectBank(path){
  const bank=await inventory(path),config=await bank.bytes('dsconfig.yaml'),fingerprint=sha(config)
  const item=known.find(x=>x.config===fingerprint)
  if(item){
    await verifyKnown(bank,item,true)
    const {id,name,detail}=item
    return {id,name,path:bank.root,status:'supported',detail:detail+' 合成另需可用的 A2 环境及匹配声码器。'}
  }
  // A damaged known release must not be mistaken for a new wish.
  const character=bank.entries.has('character.txt')?(await bank.bytes('character.txt')).toString('utf8'):''
  check(!bank.entries.has(prefix[0]+'.qixuan.onnx')&&!/^(?:name|voice)\s*=\s*(?:deepseek贝壳|绮萱_v2\.7\.0)\s*$/im.test(character),'已知声库配置与支持版本不符，请检查原版声库')
  await inspectPending(bank,config)
  const name=basename(bank.root).replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,100)
  const id='pending-'+sha(JSON.stringify([process.platform==='win32'?bank.root.toLowerCase():bank.root,fingerprint])).slice(0,16)
  return {id,name,path:bank.root,status:'pending',detail:'仅通过 DiffSinger 文件结构初检，尚未适配，不能试唱或用于渲染。许愿请提供声库名、版本、语言、公开来源和使用条款，不要上传模型或私人路径。'}
}
