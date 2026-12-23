# 故障排查｜保留已完成工作，只重试失败步骤

先记录操作、工程 `id`、`revision`、任务 `jobId` 和错误。`wait:false` 返回并不代表完成；先用 `music_output job` 确认终态，运行中不重复提交。取消后检查已写文件，只有终态完成且核验通过的产物才可交付。

- **工作区缺目录**：`music_project workspaceCheck` 只读检查。按用户要求 `initialize` 或 `repair`，不重置已有工程。
- **参数报错**：只传当前动作需要的键。`query` 和 `queries` 二选一；不要填空路径、零时长或任意范围作为占位。主题查不到时用 `guide(index)` 或 `knowledgeSearch`。
- **找不到歌手**：`music_knowledge capabilities` 区分外部目标、未适配、本地可用。洛天依不安装到 A2，交付 `svip3`。仅用户明确要求时用 `music_study voiceWish` 本地登记愿望。
- **分离不可用**：见 `separation`。模型校验失败不能靠改名解决，缺模型时可请用户提供同版分轨，不全盘搜索或临时更换推理环境。
- **版本冲突**：重读当前稿和 `diff`，保留无关手调和显式锁。不要只替换 revision 后重放旧批次。谱面变化需要重绑时，旧干声不能代表新稿。
- **导出不全**：检查已生成文件、错误与警告；区分格式丢失、伴奏引用失效和真正写出失败。仅重试缺少的格式，另存新文件。见 `verification`。
