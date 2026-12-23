# 翻唱｜从用户录音到可编辑歌谱

0.25 的可选入口见 `music_knowledge guide(topic="studio")`。下列为用法示例，不是固定流程。`options.pitchPolicy` 默认 measured，旧式曲线压缩选 legacy，不写曲线选 none；`options.autoCorrect`、`options.reviewHints` 默认关闭。用 `music_inspect inspectPhrase` 可先观察候选而不导入。`music_output job` 支持 wait:true 与 timeoutMs。

1. 用 `music_knowledge capabilities(intent="cover", singer="洛天依")` 分清本地歌手、外部歌手和缺失依赖。若用户已有手调工程，先备份最新稿，按 `xstudio` 局部修，不重新扒谱覆盖。用户只要伴奏则在分离后停下。
2. 原曲和歌词先置于工作区，可用界面上传。用 `music_analyze prepareCover` 传 `path`、`title`、`singer`、`lyrics` 或 `lyricsPath`；有现成人声和伴奏传 `vocalPath`、`backingPath`，否则选通过校验的分离模型（见 `separation`）。没有模型或干声时，只有明确同意混音粗测才传 `allowMixed:true`；不能据此宣称已分离。只填当前操作所需字段。
3. 该操作先建参考轨工程，不要另建同名作品。`wait:false` 时保留 `jobId`，用 `music_output job(jobId)` 看终态；核对 `id`、`revision` 和 `result.analysisId`。不要用未完成分块写谱。用 `analysisSummary`、`visualize` 复核第一句、各段高低音和末句；歌词时间戳仅作锚点，缺词时的“啦”不是原词。
4. 复核版本后用 `music_analyze applyAnalysis(id, revision, analysisId, singer)` 追加歌轨；有分离伴奏时核对伴奏轨，避免重复应用。检查错八度、延音、重叠、多音字和换气。主歌升八度是改编选择，保留原调方案，不自动改伴奏。
5. 洛天依止于 `svip3` 导出与反读，见 `xstudio`、`verification`。本地适配歌手按要求试唱。导音、原唱和其他歌手均不是洛天依人声。
