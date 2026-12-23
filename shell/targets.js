// A studio selection is not a navigation event. Only the explicitly selected
// generation gets a reference; listing must not open other sessions' messages.
export function musicTargetRows(list,active,main){
  const granted=new Set(active),rows=[]
  for(const id of new Set([main,...list.ids])){
    const row=id&&list.byId[id]
    if(!row||row.origin==='subagent'||id!==main&&!granted.has(id))continue
    rows.push({id,main:id===main,enabled:granted.has(id),blank:row.blank,title:row.displayTitle||row.title,
      cwd:list.projectionsBySession?.[id]?.values?.workingDirectory??row.projectionValues?.workingDirectory??row.cwd})
  }
  return rows
}

export function musicTargetLease(sessions,id,signal,bind){
  const ref=sessions.retain(id,{source:'controllerOperation',connection:false,signal})
  let released=false
  const release=()=>{if(!released){released=true;ref.release()}}
  const valid=()=>{
    if(released||signal.aborted)return false
    try{return sessions.binding(id)===ref.binding&&!ref.binding.session.getSnapshot().removed}
    catch{return false} // A removed generation no longer exposes its binding.
  }
  const ready=(async()=>{
    try{
      const selected=await ref.ready
      if(!valid()||selected!==ref.binding)throw Error('目标会话已变更')
      const checked=await bind(id,signal)
      if(!valid()||checked?.id!==id||!checked.enabled)throw Error('创作会话不可用')
      return checked
    }catch(e){release();throw e}
  })()
  return {id,release,valid,ready}
}

export function musicSwitchGate(blocks,message){
  const pending=new Map()
  function clear(id){
    const own=pending.get(id);if(!own)return
    pending.delete(id)
    if(blocks?.storeFor(id)===own.store&&own.store?.getSnapshot()===own.block)blocks.set(id,undefined)
  }
  return {dispose(){for(const id of pending.keys())clear(id)},async run(id,fn){
    if(pending.has(id))return
    const store=blocks?.storeFor(id),other=store?.getSnapshot()
    if(other)throw Error(other.reason||message)
    const block={reason:message};pending.set(id,{store,block})
    try{blocks?.set(id,block);return await fn()}finally{clear(id)}
  }}
}
