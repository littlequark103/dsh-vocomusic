import test from 'node:test'
import assert from 'node:assert/strict'
import {musicDraftTransfer} from './nav.js'

function fixture(sid='selected'){
  const session={removed:false,subagent:null}
  const binding={sessionId:sid,ctx:{},session:{getSnapshot:()=>session}}
  const state={enabled:true,project:{id:'song'}},events=[]
  const f={session,state,binding,events,valid:true,phase:'plain',result:'applied'}
  const ctx={
    sessions:{binding:id=>id===sid?f.binding:undefined},
    conversation:{
      blocks:{storeFor:id=>{assert.equal(id,sid);return {getSnapshot:()=>f.block}}},
      input:{
        for(scope){assert.equal(scope,binding.ctx);return {state:{getSnapshot:()=>({phase:f.phase})}}},
        requestDraftInitialization(target,options){
          assert.equal(target,binding)
          assert.deepEqual(options,{prompt:'原样\n保留 🎶',whenDraftExists:'append'})
          events.push('append:'+target.sessionId);return f.result
        }
      }
    },
    sidebarRight:{mounted:{getSnapshot:()=>'main'},hide:id=>events.push('hide:'+id)},
    layout:{selectPanel:id=>events.push('panel:'+id)},
    uiWorkspace:{openSession:id=>{if(f.failOpen)throw Error('failed');events.push('open:'+id)}}
  }
  const append=musicDraftTransfer(ctx,zh=>zh,id=>id==='main')
  const client={snapshot:()=>state,flush:async()=>{events.push('flush');await f.save?.()}}
  f.run=(text='原样\n保留 🎶')=>append({sid,client,projectId:'song',text,valid:()=>f.valid,tab:{id:'music'}})
  return f
}

test('append via retained binding, reveal selected conversation, never touch another sidebar or submit',async()=>{
  const f=fixture()
  assert.equal(await f.run(),true)
  assert.deepEqual(f.events,['flush','append:selected','open:selected'])
  const main=fixture('main')
  assert.equal(await main.run(),true)
  assert.deepEqual(main.events,['flush','append:main','hide:music','panel:null'])
})

test('a session switch, rebind, removal, disabled music or project change during save invalidates the handoff',async()=>{
  for(const mutate of [f=>f.valid=false,f=>f.binding={...f.binding},f=>f.session.removed=true,
    f=>f.session.subagent={},f=>f.state.enabled=false,f=>f.state.project={id:'other'}]){
    const f=fixture();f.save=()=>mutate(f)
    await assert.rejects(f.run(),/切换|不可用/)
    assert.deepEqual(f.events,['flush'])
  }
})

test('no navigation on empty prompt, failed save, locked composer or refused draft',async()=>{
  const empty=fixture();await assert.rejects(empty.run('  '),/没有可填/);assert.deepEqual(empty.events,[])
  for(const opts of [{save(){throw Error('save')}},{block:{reason:'locked'}},{phase:'claimed'},{phase:'sending'}]){
    const f=Object.assign(fixture(),opts);await assert.rejects(f.run(),/save|locked|解锁/)
    assert.deepEqual(f.events,['flush'])
  }
  for(const result of ['blocked','preserved']){
    const f=fixture();f.result=result
    await assert.rejects(f.run(),/暂不可编辑/)
    assert.deepEqual(f.events,['flush','append:selected'])
  }
})

test('one append during concurrent clicks; navigation errors do not automatically append a second time',async()=>{
  const f=fixture()
  assert.deepEqual(await Promise.all([f.run(),f.run()]),[true,false])
  assert.deepEqual(f.events,['flush','append:selected','open:selected'])
  const bad=fixture();bad.failOpen=true
  await assert.rejects(bad.run(),/已追加，未发送/)
  assert.deepEqual(bad.events,['flush','append:selected'])
})
