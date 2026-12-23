import {join,resolve,relative,isAbsolute,sep} from 'node:path'
import {lstatSync} from 'node:fs'

// Keep creation, history and samples in one private tree. Do not follow a
// junction back into a different library, including within this workspace.
export function dataPath(workspace,...parts){
  const root=resolve(workspace),base=join(root,'VocoMusic'),dest=join(base,...parts)
  const rel=relative(base,dest)
  if(isAbsolute(rel)||rel==='..'||rel.startsWith('..'+sep))throw Error('插件数据路径越界')
  let p=root
  for(const name of relative(root,dest).split(sep)){
    p=join(p,name)
    const st=lstatSync(p,{throwIfNoEntry:false})
    if(!st)break
    if(st.isSymbolicLink())throw Error('VocoMusic 数据目录不能使用链接')
  }
  return dest
}
