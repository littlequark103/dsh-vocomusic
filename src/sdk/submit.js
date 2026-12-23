import {join} from 'node:path'
import {sdkDir} from '../library.js'
import {verifyBundle} from '../bundles.js'
import {packageRoot} from '../local-install.js'

export async function sdkPython(subprocess,signal){
  if(process.platform!=='win32'||process.arch!=='x64')return subprocess.resolveExecutable('python',undefined,signal)
  await verifyBundle('a2/runtime');signal?.throwIfAborted()
  return join(packageRoot,'a2/runtime/python.exe')
}

// The selected executable and entry point are never supplied by the score.
// The parser only sees stdin. The regular project service owns all disk writes.
export const maxScoreBytes=128*1024
export function sdkRunner({subprocess,sandbox}){
  return async function parse(code,{sid,workspace,signal}){
    if(!subprocess||!sandbox)throw Error('SDK 提交需要 DSH 子进程和沙箱服务')
    const deadline=AbortSignal.timeout(15000)
    const stop=signal?AbortSignal.any([signal,deadline]):deadline
    stop.throwIfAborted()
    const python=await sdkPython(subprocess,stop)
    const args=[python,'-I','-S','-B','-X','utf8',join(sdkDir,'submit.py')]
    const confined=await sandbox.confine(args,{mode:'read-only',workspaceRoot:workspace,sessionId:sid},stop)
    const proc=subprocess.spawn({argv:confined.argv,cwd:workspace,signal:stop,graceMs:500,
      stdio:{stdin:{data:code},stdout:{maxBytes:9*1024*1024},stderr:{maxBytes:8192}}})
    const outcome=await proc.done
    stop.throwIfAborted()
    if(outcome.exitCode!==0){
      const error=proc.collected.stderr.readFrom(0).text.trim()
      throw Error(`SDK 校验失败：${error.slice(0,1200)||outcome.signal||outcome.exitCode}`)
    }
    const out=proc.collected.stdout.readFrom(0)
    if(out.lossy)throw Error('SDK 结果过大，未写入工程')
    try{return JSON.parse(out.text)}catch{throw Error('SDK 未返回有效工程，未写入')}
  }
}
