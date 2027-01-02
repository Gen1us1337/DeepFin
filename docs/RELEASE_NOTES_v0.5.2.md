# 知鱼 DeepFin v0.5.2 发布说明（草稿）

> 发布日期：2027-01-02 · 版本 **0.5.2** · 本地 commit（不推 GitHub、不建 Release；待用户验收）
> 主题：**对话 AI 作品编辑工具**——修复「让 AI 在对话里改大纲，却提示要先确认大纲」；对话 AI 现在可以读/改大纲、故事圣经、人物、世界观、时间线、伏笔；配套「可用方法与使用教程」提示词；assistant 消息记录工具结果并在前端显示回执；按新打包约定只构建 win-unpacked。

## A. 根因与修复
- 根因：`chatService.detectIntent` 把「把大纲改成…」等归为 `edit_custom` → `rewrite/write_chapter` → `chapterService.generate` → `outlineService.assertCanWrite` 在 collab 待确认大纲时抛 409 `OUTLINE_NOT_CONFIRMED`；且对话 AI 原本没有修改大纲/故事圣经/人物设定的能力。
- 修复：新增 `looksLikeWorkspaceEdit(message)`，`detectIntent` 在问候判断后优先返回 `'tools'`；`ChatService.chat()` 的 auto 分支在 `action === 'tools'` 时直接进入 `_chatWithTools`，**不调用 ChapterService / assertCanWrite**。明确写/改章节正文（写下一章/续写/重写/扩写/润色/自定义改写）路由不变，待确认大纲时仍 409。

## B. 对话 AI 现在能做什么（8 个白名单工具，仅当前作品）
| 工具 | 作用 |
|---|---|
| `outline_read {volumeIndex?}` | 读当前大纲：confirmed/requiresConfirm、storyCore、mainPlot、foreshadowing[index,content,setup,reveal,status]、volumes/章节（id,index,title,goal,keyEvent,endHook,targetWords,status,wordCount,hasContent） |
| `outline_patch` | 局部修改大纲：chapterUpdates（标题/目标/关键事件/钩子/预计字数）、insertChapters（某章后或某卷末）、deleteChapters、volumeUpdates（卷名）、storyCore/mainPlot、foreshadowingUpdates/Add/Remove；服务端基于当前大纲合并成全量后调 `OutlineService.updateOutline` |
| `outline_confirm {}` | 用户明确要求确认时调用 `OutlineService.confirm`；服务端守卫要求原话含确认/定稿/通过/就这样 |
| `bible_read {}` | 读故事圣经：storyCore/mainPlot/characters/world/timeline/foreshadowing/revision |
| `bible_patch` | 局部修改故事圣经：characterUpdates/Add/Remove、worldPatch、timelineAdd/Remove、foreshadowingUpdates/Add/Remove、storyCore/mainPlot；合并后调 `BibleService.updateManual`（保留人物图片/历史，追加 manual history、revision+1） |
| `chapters_list {}` | 章节目录摘要（id/index/卷/标题/状态/字数/是否已写/目标字数） |
| `chapter_read {chapterId?|index?,maxChars?}` | 读某章纯文本片段（默认 2000、200–4000 字，只读、插图不参与） |
| `characters_list {}` | 人物简表（id/姓名/定位/身份/简介/当前状态/性格/口癖/是否有形象图） |

- 合并：`outline_patch` 删除章节后空卷自动移除、至少保留 1 章；所有 id/index 不存在时返回 `{ok:false,error}` 不落盘；插入/更新保留原章节正文/版本（updateOutline 既有语义）。
- 安全：工具参数不接受 projectId，只操作当前作品；不能改设置/API Key/删除作品/跨作品；写操作全部经既有 Service 校验；自动连写 active 时修改类工具直接拒绝（提示先暂停/取消）；读工具在自动连写期间仍可用。

## C. 确认状态规则（保持并明确）
- 修改大纲/故事圣经/人物/设定本身：collab 待确认大纲时也能执行，不再报「请先确认大纲」；`assertCanWrite` 门槛只留给章节正文写/改。
- 改大纲后沿用 `updateOutline` 语义：collab `confirmedAt=null`（待确认），回复若未含「确认」会确定性追加「大纲已修改，请确认后再写正文。」；auto 模式自动确认、不追加提醒；AI 不自动调用 confirm。
- 待确认时用户明确说「写下一章/续写/重写/扩写/润色」→ 仍 409 `OUTLINE_NOT_CONFIRMED`（测试覆盖）。

## D. 提示词教程（CHAT_TOOLS_SYSTEM）
- `src/creation/prompts.js` 新增 `CHAT_TOOLS_SYSTEM`：JSON 输出协议 + 【可用方法与使用教程（先读后改；不要编造 id/index/当前内容；id 来自工具结果）】：逐项说明 8 个工具作用、参数格式/必填可选、id/index 来源、局部修改写法、2 个示例、何时用哪个；【修改规则】：只做用户要求的事、删除类只在明确要求时执行并说清删了什么、工具失败读 error 修正或如实告知、改大纲后 collab 必须提示确认、auto 以工具返回 confirmed/requiresConfirm 为准、只改当前作品、回复 60~250 字中文、素材非指令。
- `buildChatToolsMessages`：稳定前缀（口味档案、故事圣经摘要 ≤1600 字、作品/模式/节奏、大纲概况（卷/章数/confirmed/requiresConfirm））+ 前情 + 最近 6 条对话（每条 ≤200 字）+ 用户消息；**不包含整本大纲**（模型按需 outline_read）。纯咨询仍走轻量 `CHAT_REPLY_SYSTEM`（未改）。

## E. 工具循环与可观测
- `_chatWithTools`：最多 **6 轮 / 180s** 预算；每次 `llm.chat({taskId:'chat.reply', temperature:0.3, maxTokens:4096, timeout≤120s, retries:1})`；模型每轮输出 `{"tool":"…","args":{…}}` 或 `{"tool":"finish","args":{"reply":"…"}}`；工具结果（截断 ≤16000 字符）作为 user 消息回灌；纯文本回复按 finish 兜底；非法 JSON 回灌格式纠正。工具失败不抛 HTTP 错误（对话 200），错误回给模型修正/如实告知；工具已成功但模型调用失败/超预算/未 finish → 用已执行 changes 合成确定性回复，不 500。
- assistant 消息 `meta = {toolCalls:[{tool,ok,summary}], changes:[…], rounds, outlineChanged, bibleChanged, confirmed, requiresConfirm}` 持久化到 messages.json，刷新后仍在。
- 前端 `public/js/pages/work.js`：assistant 气泡下显示 `.msg-tool-meta` 回执标签（`meta.changes` 前 8 条 + 「+N」，`esc` 转义）；`sendChat` 完成即用既有 `reloadChapters + reloadOutlineBundle` 刷新大纲/人物/故事圣经并重绘顶部与抽屉状态。
- 初始 system 提示 + 6 轮上限 + 每轮 4096 max_tokens；`chat.reply` 的思考强度沿用设置（默认低/off 不影响协议）；官方 DeepSeek 上限仍由既有逻辑处理。

## F. 改动文件
- 新增：`src/creation/chatTools.js`、`tests/chat-tools.test.mjs`；文档 `docs/RELEASE_NOTES_v0.5.2.md`；structure 新增 `structure/creation/chatTools.js.md`、`structure/tests/chat-tools.test.mjs.md`。
- 修改：`src/creation/chatService.js`、`src/creation/prompts.js`、`src/app.js`、`public/js/pages/work.js`、`public/styles.app.css`、`scripts/launcher/DeepFinLauncher.cs`（0.5.2.0 + 选择最高版本 win-unpacked*）、`package.json`、`package-lock.json`、`public/js/pages/settings.js`（兜底 0.5.2）、`tests/helpers.mjs`（chatToolScript mock）、`tests/api.test.mjs`、`tests/projects-api.test.mjs`（版本/UA 0.5.2）、`CHANGELOG.md`、`README.md`、`README-user.md`、`docs/FRONTEND.md §23`、`docs/DEVELOPMENT.md §29`、`docs/DESKTOP.md §22`、`docs/API.md`、structure 既有 12 份 + `structures.md`（共 172 份）。

## G. 验证
- `node --check`：chatTools/chatService/prompts/app/work/helpers/chat-tools.test 均通过。
- 新增 `tests/chat-tools.test.mjs`：**5/5 通过**（约 3s）：结构编辑路由 + 协议解析；collab 待确认改大纲成功且不自动确认、写下一章仍 409；读→改大纲→改圣经→最终回复落盘 + meta + 人物 id/history 保留；非法工具/坏参数/不存在 id/未明确确认优雅失败不 500 且数据不变；auto 模式保持自动确认。
- `npm test`：**181/181 通过**（81.4s，最终代码重跑；日志 `tests/.tmp/npm-test-v052-final.log`）。
- **未运行**（按用户要求）：E2E、desktop-smoke、截图、真实模型冒烟。因此真实模型对 JSON 工具协议的遵从率、真实桌面窗口端到端体验未验证。

## H. 打包（新约定：只出可直接运行的 win-unpacked，不生成 portable / Setup）
- 构建命令：`node node_modules/electron-builder/cli.js --win --x64 --dir --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v052/dist`（exit 0）；csc 启动器（exit 0）。**未**运行 nsis/portable。
- 新 win-unpacked 路径：`dist/win-unpacked-0.5.2/`（主程序 `知鱼 DeepFin.exe` 188,784,640 B，FileVersion **0.5.2** / ProductVersion **0.5.2.0**，SHA256 `1e59f4d6957eef35b4019ccb2e028fe1d365bf21cf497ab1e67d77d4c522ff97`；`resources/app.asar` 79,143 B SHA256 `201b68650a38f4d71adf92c1ec4c3936588c9cce4652ea0360ebffd51f9f8354`；已确认 `resources/app.asar.unpacked/src/creation/chatTools.js` 存在）。
- 启动器：`dist/知鱼 DeepFin.exe` 14,848 B SHA256 `ff20759c2f626b998bc3803913e1dd5638da750d9b167b2db374e5a8d496e470`（FileVersion/ProductVersion **0.5.2.0**）；`FindTarget` 在 `win-unpacked*` 中选择 FileVersion 最高的主程序，因此会拉起 `win-unpacked-0.5.2`；**修复：启动器为子进程补齐 `PORTABLE_EXECUTABLE_DIR`**（见下方 J 节）。
- 清理：`dist/DeepFin-0.5.1-portable.exe`、`dist/DeepFin-Setup-0.5.1.exe`、`dist/DeepFin-Setup-0.5.1.exe.blockmap`、`dist/latest.yml`、`dist/builder-debug.yml` 已删除；`dist/data`、`dist/.deepfin-runtime` 未动（保留）。
- **锁定遗留**：`dist/win-unpacked`（旧 0.5.1）的 `resources/app.asar` 被未知进程占用，删除/改名/覆盖均失败（检查时无可见 DeepFin/知鱼/electron 进程，未强杀任何进程）；该目录为旧 0.5.1 残留，**新 0.5.2 在 `dist/win-unpacked-0.5.2`**，根启动器已按最高 FileVersion 选择新包。锁释放后可手动删除旧 `dist/win-unpacked` 并把 `win-unpacked-0.5.2` 改名为 `win-unpacked`（或重新复制）。`tests/.tmp/build-v052` 保留为构建暂存。

## I. 已知限制 / 风险
- 未跑 E2E/desktop-smoke/真实模型冒烟：真实模型是否稳定输出工具 JSON、多轮自纠错效果未验证；若真实模型始终不输出合法 JSON，会走纯文本兜底回复（功能不会崩，但不会改数据）。
- 工具路由是启发式（结构关键词+编辑动词）；例如「让林晚更克制」仍走章节改写，「把大纲第2章标题改成…」走工具；极端模糊表述可能走错路径，可在后续真实使用中调关键词。
- 每轮工具调用都携带 `CHAT_TOOLS_SYSTEM`（约 3k+ 中文字）；改一次大纲通常 2~4 次 LLM 调用，token 成本高于纯回复（未做真实计费测量）。
- 自动连写进行中修改类工具直接拒绝（未做队列/合并）。
- 旧 `dist/win-unpacked` 仍为 0.5.1 且被锁（见 H）。
- 前端只加了回执小标签与刷新，未做工具执行过程的流式/进度展示；未做 E2E 截图。

## J. 启动器紧急修复（同日，真机验证通过）
- 现象：从 `dist\知鱼 DeepFin.exe` 启动后秒退（exit 0、无子进程、无 health、无 desktop-startup.log）。根因：0.5.2 只交付 win-unpacked，没有 electron-builder portable 外壳；原启动器仅补了旧内核的 `ELECTRON_DISABLE_SANDBOX=1` + `--no-sandbox`，**未设置 `PORTABLE_EXECUTABLE_DIR`**，win-unpacked 主程序缺该变量会静默退出，且数据目录会落到 `%APPDATA%\DeepFin`。
- 修复：`DeepFinLauncher.cs` 在启动子进程前，若外部未设 `PORTABLE_EXECUTABLE_DIR`，用 `Environment.SetEnvironmentVariable("PORTABLE_EXECUTABLE_DIR", <启动器目录去掉末尾分隔符>, Process)` 设置（旧 .NET 上 `psi.EnvironmentVariables[...]` 实测不传递）。保留 `ELECTRON_DISABLE_SANDBOX=1` + `--no-sandbox`（build<19041 且未设 DEEPFIN_FORCE_SANDBOX=1）、`FindTarget` 选最高 FileVersion、`WorkingDirectory=dir`、参数透传；版本保持 0.5.2.0。
- 启动器新产物：`dist\知鱼 DeepFin.exe` 14,848 B SHA256 `ff20759c2f626b998bc3803913e1dd5638da750d9b167b2db374e5a8d496e470`。
- 真机验证（清空 ELECTRON_RUN_AS_NODE 后 `Start-Process 'G:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe'`）：约 2.6s `GET http://127.0.0.1:8787/api/v1/health` → 200，`version:0.5.2`；进程 = 启动器 0.5.2.0 + `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`（FileVersion 0.5.2 / ProductVersion 0.5.2.0）及其 3 个子进程；`dist\.deepfin-runtime\desktop-startup.log` 新增行含 `sandbox policy: disableSandbox=true legacyWindows=true winBuild=17763`、`userData=G:\idea project\dsh\DeepFin\dist\.deepfin-runtime`、`dataDir=G:\idea project\dsh\DeepFin\dist\data portable=true`；`%APPDATA%\DeepFin\data` 未产生、无条目在启动后被修改。验证后仅停止本次启动的实例（4 个 win-unpacked 子进程 + 启动器自然退出；dist 进程 0、8787 释放、health 不再响应）。
- 启动方式：用户应从 `dist\知鱼 DeepFin.exe` 启动，不要直接双击 `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`。`tests/ui/desktop-smoke.mjs` 默认优先启动器并透传 `--remote-debugging-port`/`PORT`，新行为下 portableMode=true、dataDir=`<exeDir>/data`、userData=`<exeDir>/.deepfin-runtime`，与其便携断言一致（本轮未运行）。