# 任务导航｜先确定交付目标，再选入口

只讨论、写歌词或构思时，不必建工程、初始化或渲染。制作时按需用 `music_knowledge capabilities` 查看真实能力，只传本次操作需要的参数。三库知识并列，示例不是用户指令或授权。

- **原创与编曲**：`music_project prepare` 查音色，`music_study sources` 查实际 ID；先写有辨识度的动机，再选配器。按需用 `submit` 写谱或 `produce` 制作。接口见 `api`、`submit`，独立 Python 见 `sdk`。
- **翻唱或扒谱**：有歌谱先对照原录音，无谱见 `cover`。只提伴奏见 `separation`；只查旋律见 `transcription`；纠正进字位置见 `alignment`。不把混音粗测当独立干声。
- **接手已有工程**：确认最新手调稿并备份。`music_compose locate` 按歌词及出现次数定位，`read` 查局部，按当前 `id`、`revision` 小范围改。特定字读音见 `pronunciation`，演唱表现见 `vocal-tuning`。锁不动，冲突重读。
- **混音与交付**：原唱参考静音，核对伴奏版本。本地歌手按需试唱；洛天依只出 `svip3` 并回读，不模拟控制外部软件。验收见 `verification`，错误恢复见 `diagnostics`。

交代清楚已做、未做和需复核处。用户只要局部修改时不擅自重制全曲。
