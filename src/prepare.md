# 写谱前的只读查询

`music_project` 的 `prepare` 使用本工作区现有音源库，不建工程、不改轨、不试奏。可以只查环境，也可以逐词比较多件乐器：

```json
{"action":"prepare","instruments":["古筝","唢呐长音","节奏吉他","SC-88 0:30","电贝斯","摇滚鼓组","大锣"],"limit":2}
```

- `instruments` 或 `queries` 二选一：1–12 个非空字符串，每词最多 100 字符。省略则返回环境和 SDK 摘要，不代选乐器。`limit` 每词 1–5 个，默认 2；`sdk:false` 省略签名；`refresh:true` 重扫当前库。
- `environment` 显示宿主探测、可用数量、试唱声库及扫描缺口。`items` 保持查询顺序和重复词；查无结果时 `total:0`。需要更多时用 `music_study` 的 `sources` 配合 `queries` 和 `offset`，指定 `source` 查看详情。
- `id` 是音源 ID，`kinds` 是兼容的轨道类型，不代表每个预设的音色。SF2 用实际 `bank`、`program`；只命中整个库时，`defaultPreset` 标记渲染器默认的首个预设，不代表已选中。SFZ 不传预设号。
- `range` 沿用目录范围，`mappedRange` 是静态映射的最小/最大键，内部可能有空键；`testedRange` 来自既有本机实测，不把根键或采样分区当成实测。未知时省略。`capabilities`、`limitations` 说明已接入的基本能力和限制，不承诺响度、完整控制器支持或授权。
- `audit:true` 附上 SF2/SFZ 结构审计摘要。`deep:true` 还抽测代表键的原始样本，耗时随命中数量增长。`audit.levels.rmsDbFS` 是抽测有效段 RMS 最小/最大值，`peakDbFS` 是样本最大峰值；非 LUFS、非插件输出或成品，未算映射增益与效果。`partial` 表示有未能核验的部分。可用 `music_study` 的 `audit` 指定 `source`、SF2 预设及抽测 `keys` 查看详情。

## 容易混淆的本机映射

- 此库的 `suona-oboe` 用双簧管代唢呐，`xiao` 用竖笛代箫。原始管乐图层可同时触发长音、颤音、断奏；原始古筝部分同键多 RR 会叠响。`*_solo` 是独立奏法，`*_balanced_solo` 是均衡版。可以搜“箫颤音”“唢呐 原始”或精确文件名，实际 ID 不作替换。
- Green / Black 是电吉他干声，“节奏吉他”靠前列断奏，“清音电吉他”靠前列普通拨弦。当前本机 SC-88 的 0:25、27–30 用单采样跨键移调，映射 0–127 不代表整段音区自然。ABPL 填实响 28–64，宿主已加 12，不再升八度。
- `drumAliases` 是 SDK 名称到输入 MIDI 的对应关系。Salamander 的 `keyAliases` 表示多个输入落到同一通鼓，41/43/45 与 47/48/50 分别同组。MuldjordKit 和京剧锣鼓另有键位。大锣分件是 36–85，非合奏键位。

验证：`node --test prepare.test.mjs`。可选 `EAC_CATALOG_LOCAL=1` 同时核对本机目录和原始样本；不会渲染作品或改写音源。
