import {test} from 'node:test'
import assert from 'node:assert/strict'
import {musicResourceArgs,musicResourceResult} from './resources.js'

const zh=(zh,en)=>zh,en=(zh,en)=>en
const snapshot={revision:7,banks:[{id:'bank-a'}],paths:{a2:'',tools:'',workspace:'',python:'',fluid:'',common:'',pack:'',models:'',extensions:[],samples:[]}}
const args=(action,value)=>musicResourceArgs(action,snapshot,value,zh)

test('资源管理：工作区操作不使用用户输入的路径，打开目录只认固定目标',()=>{
  for(const action of ['initialize','repair','repairShared','resources'])assert.deepEqual(args(action,{path:'local'}),{})
  for(const target of ['common','extension','workspaceKnowledge','pack','models','shared','samples'])assert.deepEqual(args('resourcesOpen',target),{target})
  for(const target of ['C:/temp','workspace','install','tools',''])assert.throws(()=>args('resourcesOpen',target))
  assert.throws(()=>args('openInstallDirectory'))
})

test('资源管理：保存带读取的修订号，保留空值，剔除重复、空行、引号和无关字段',()=>{
  const draft={...snapshot.paths,pack:'  "E:\\声音 库" ',extensions:['','D:/A','D:/B',' D:/B '],samples:['"E:/音色"',' '],unknown:'bad',revision:9}
  const saved=args('saveResources',draft)
  assert.deepEqual(saved,{revision:7,paths:{...snapshot.paths,pack:'E:\\声音 库',extensions:['D:/A','D:/B'],samples:['E:/音色']}})
  assert.equal(draft.extensions.length,4)
  for(const bad of ['D:/','//remote/share','\\\\network\\foo','C:folder','./relative','~','C:/folder\nD:/path']){
    assert.throws(()=>args('saveResources',{...draft,common:bad}),/绝对路径/)
    assert.throws(()=>args('saveResources',{...draft,extensions:[bad]}),/绝对路径/)
    assert.throws(()=>args('addBank',bad),/绝对路径/)
  }
})

test('DiffSinger 向导：显式登记与本地愿望不混用，解除登记只能选择当前声库',()=>{
  assert.deepEqual(args('addBank','"D:/声库/中文 1"'),{revision:7,path:'D:/声库/中文 1'})
  assert.deepEqual(args('removeBank','bank-a'),{revision:7,id:'bank-a'})
  assert.throws(()=>args('removeBank','bank-b'))
  const bundled={id:'qixuan-2.7.0',source:'bundled'}
  assert.throws(()=>musicResourceArgs('removeBank',{...snapshot,voiceResources:[bundled]},bundled.id,zh))
  assert.deepEqual(args('voiceWish','  想要温暖的中文男声  '),{query:'想要温暖的中文男声'})
  for(const op of ['voiceWish','addBank'])assert.throws(()=>args(op,'   '))
  assert.match(musicResourceResult('voiceWish',snapshot,{},zh),/未下载或安装/)
  assert.match(musicResourceResult('removeBank',snapshot,{},zh),/未删除/)
  assert.match(musicResourceResult('addBank',snapshot,{},en),/does not guarantee/)
})

test('资源管理：区分就绪、待处理、热更新与重启提示',()=>{
  const feedback=diff=>musicResourceResult('saveResources',snapshot,{paths:{...snapshot.paths,...diff}},zh)
  for(const key of ['common','pack','models','samples','extensions'])assert.match(feedback({[key]:'D:/test'}),/无需重启/)
  for(const key of ['a2','tools','fluid','python','workspace'])assert.match(feedback({[key]:'D:/test'}),/请重启 DSH/)
  assert.match(musicResourceResult('initialize',snapshot,{work:{ready:false}},zh),/待处理/)
  assert.match(musicResourceResult('repair',snapshot,{work:{ready:true}},zh),/已就绪/)
})
