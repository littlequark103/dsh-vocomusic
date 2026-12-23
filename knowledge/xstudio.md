# 洛天依与 X Studio｜交付可用 SVIP3，不承诺已发声

`music_knowledge capabilities(intent="cover",singer="洛天依")` 查目标。洛天依是外部工程歌手，不在本地 A2 可渲染名单；无需搜索旧环境或操作 X Studio。建轨用 `kind:"vocal", singer:"洛天依"`，不同时指定本地 voice。Python 用 `s.vocal('洛天依', name='主唱')`，见 `guide sdk`。多个角色分轨命名。

有用户手调稿时先确认最新保存版本并备份，按音符 ID 局部修改，核对时值、拼音和音高线。变动时间轴可能使原参数线无法原样保留；不重跑旧脚本覆盖。用 `music_project listAssets` 核对伴奏；同工程 `importAudio` 传 `id`、`revision`、`path`、`role:"backing"`，已有素材用 `bindBacking`。原唱参考静音，避免重复叠加。

优先 `music_output exportSvip`，只传当前 `id`、`revision`，自动使用正式的整曲伴奏。需指明伴奏时改用 `music_output export`，传 `format:"svip3"`、`wait:true` 与 `backingPath` 指向已核对的整曲音频；空字符串表示明确不关联。外部路径引用不是嵌入，不包含插件混音效果。偏移、裁切或淡化过的伴奏先另备从零开始的整曲文件，核对起唱和末尾。避免随意移动或改名。回读见 `verification`。

交付说明：这是待外部合成的洛天依工程，导音不是真人声。仅当用户另交同版干声时，才按 `voice` 的 `bindVocal` 流程继续；重写谱后旧干声失效时明确提醒。不要把旧录音当作新词或冒用别的歌手。
