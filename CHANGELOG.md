# Changelog · 知鱼 DeepFin

本文件记录知鱼 DeepFin 的版本变更。格式参考 Keep a Changelog；版本号遵循语义化版本（当前 0.x 开发期）。

## [0.5.3] — 2027-01-02

v0.5.3：**完整大纲无损进 prompt + 前缀缓存布局 · 上一章上下文设置（全文/交接卡）· 续写交接卡随版本 · 后台一致性自检不挡写作 · 手动全量「更新故事圣经与摘要」固定文本格式机械解析**。自动连写不再自动更新故事圣经/摘要。详见 [docs/RELEASE_NOTES_v0.5.3.md](docs/RELEASE_NOTES_v0.5.3.md)。**不推 GitHub、不建 Release**。

### 改动摘要
- 新增 `src/creation/handoff.js`（固定标记/段/列解析、`splitChapterResponse` 最后独立标记切分、`isValidHandoff`、`buildPrevChapterContext` full/handoff/回退全文+warning、`formatHandoffForPrompt`）。
- 新增 `src/creation/bibleUpdateFormat.js`（`BIBLE_FULL_FORMAT_SPEC` + `parseBibleFullUpdateText`：固定段/列机械解析、缺章/缺标记/空摘要整次失败、坏行/未知段 warning 忽略、长度上限）。
- 新增 `src/creation/consistencyQueue.js`（同项目单 worker 串行、同章去重、不 await、`getStatus/waitForIdle`、失败只记 lastError/日志）。
- `src/creation/context.js`：`formatOutlineComplete`（整份大纲无损含全部卷/章字段，排除易变时间戳）、`buildStableVoiceCards`、`formatCurrentChapterPointer`、`buildRecap({omitPreviousText})`。
- `src/creation/prompts.js`：`CHAPTER_SYSTEM/EDIT_SYSTEM` 补冲突/连续性/交接卡；`buildChapterMessages/buildEditMessages` 新前缀布局（稳定块→边界行→动态区，用户要求末尾）并加完整大纲/上一章上下文/当前章指针/povStyles；`buildConsistencyMessages` 改用前后章大纲要点 + 本章全文（不含完整大纲）；新增 `BIBLE_FULL_UPDATE_SYSTEM`、`buildBibleFullUpdateMessages`；旧 `BIBLE_UPDATE_*` JSON 保留。
- `src/creation/chapterService.js`：_buildContexts 读 `creation.prevChapterContext`、prevContext/recentAnchor 去重/recap 从简；05/08 用 `splitChapterResponse` 切正文/卡；_commit 绑定 version.handoff；saveManual 清 handoff；restoreVersion 清卡；meta 增 outlineChars/prevContext*/handoffValid；listChapters 增 consistencyVersionId。
- `src/creation/consistencyService.js`：版本守卫（versionAtStart ≠ currentVersionId → stale/applied:false 不覆盖）；前后章要点注入；本章正文全文不截断。
- `src/creation/autoWriteService.js`：每章后读最新 autoConsistency→后台队列 enqueue（不 await）；去掉 await 自检/自动圣经/本地摘要兜底；构造注入 consistencyQueue。
- `src/creation/bibleService.js`：注入 tasks；`startFullUpdate`（锁+活跃任务检查+bible_full_update 任务）与 `_runFullUpdate`（全量已写正文+完整大纲+圣经/摘要 → llm.chat → 解析失败 502 不落盘 → 覆盖 summary + mergeBibleUpdate source=full_update）；旧 updateFromChapter 保留。
- 路由：`POST /api/v1/projects/:id/story-bible/full-update`（202 taskId）；`GET /api/v1/projects/:id/consistency-queue`。app.js 创建并注入 ConsistencyQueue、bibleService 注入 tasks。
- 设置：defaults creation { autoStoryBible:false, autoConsistency:true, prevChapterContext:'full' }；settings.js 校验 prevChapterContext ∈ full|handoff（其余 400）；设置页「写作流程（v0.5.3）」分段/开关即改即存；版本兜底 0.5.3。
- 前端 work.js：consistencyQueue 状态/1.5s 轮询（reloadConsistencyQueue/startConsistencyPolling/stop）→ 章节行「检查中…」、状态面板、完成自动刷新当前章/列表；故事圣经抽屉「更新故事圣经与摘要」按钮 → startBibleFullUpdate（subscribeTask 进度/错误/完成刷新与 toast）。
- 版本：package.json / package-lock 0.5.3；启动器 0.5.3.0；health/currentVersion/UA 测试断言 0.5.3。
- 测试：新增 `tests/v053-upgrade.test.mjs`（6 用例：230 章大纲无损/前缀稳定、交接卡解析切分与回退、全量圣经解析器、设置+交接卡生成/失效/回滚、后台自检不阻塞/版本守卫/自检瘦身、全量圣经任务落盘/去重/坏格式不落盘）；helpers 05/08 mock 追加 `mockHandoffCard`、全量圣经 mock；projects-api/token-saving/v050-voice 断言随新语义更新。`npm test` **187/187 通过**（约 85s）。
- 新增真实冒烟 `tests/smoke/real-v053.mjs`（隔离临时数据/随机端口、仅官方 DeepSeek LLM_*、关闭 embedding、约 7 次调用，结果写 tests/.tmp 不入库）。
- 文档/structure：新增 6 份（handoff/bibleUpdateFormat/consistencyQueue/v053 测试/real-v053 冒烟/启动器 DeepFinLauncher.cs 补建），增补 21 份既有结构文档；总数 172→178。
- 本轮完整验证（v0.5.3）：全量 `npm test` **187/187**（85.1s）；浏览器 E2E **48/48**（299.5s，108 截图；修 `.chat-quick-caret` 10px→12px）；桌面自测 **10/10**（隔离副本，32.2s，portableMode=true）；真实模型冒烟 **7/7**（8 次 deepseek-flash 调用，tokens 输入 64,300/输出 39,275/缓存命中 25,088，估算约 ¥0.3926，192.4s；真实交接卡/后台自检/handoff+full/full-update 固定格式解析均成功，重复更新相同键无重复、真实模型第二次生成新时间线与世界观条目使总数 8→10、4→6，详见 docs/RELEASE_NOTES_v0.5.3.md）。
- 打包：阶段一 `--dir` → `dist/win-unpacked-0.5.3`（主程序 188,784,640 B SHA256 c7b8a405c4281b253eabe7309b5d85fb03593a8b1caa01d7ef17dc1a40ca5397）+ 启动器 0.5.3.0（14,848 B SHA256 cc4721857d81669f9db24f7930f6e39e51fb0e31050917269fd46c00d2a2edd3）；阶段二 portable 80,622,860 B SHA256 71f06266a15ffee83d555396864c0def17773aacf141ebe68b2f03896ab24230、Setup 88,004,991 B SHA256 c3beb91de034f848b8f73ceffe04e19ef83a1a246fb118ab5bbaed268c82bf2e（及 blockmap/latest.yml/builder-debug.yml）；旧 win-unpacked/win-unpacked-0.5.2 因 app.asar 占用仅部分删除，保留 dist/data 与 dist/.deepfin-runtime。README/README-user/docs/API/FRONTEND/DEVELOPMENT/DESKTOP/RELEASE_NOTES_v0.5.3 同步。

## [0.5.2] — 2027-01-02

v0.5.2：**对话 AI 作品编辑工具**——对话里让 AI 改大纲/故事圣经/人物/世界观不再误报「请先确认大纲」，也真正具备读/改作品内容的能力。作品结构编辑消息路由到带工具的对话循环（模型无关 JSON 动作协议，白名单 8 个工具，最多 6 轮 / 180s 预算，工具结果回灌）；写操作仍走 OutlineService.updateOutline / BibleService.updateManual（collab 改大纲后待确认、auto 自动确认；待确认时写下一章等正文命令仍 409 OUTLINE_NOT_CONFIRMED）。工具调用与改动写入 assistant 消息 meta，前端显示回执标签并刷新大纲/人物/圣经。详见 [docs/RELEASE_NOTES_v0.5.2.md](docs/RELEASE_NOTES_v0.5.2.md)。**不推 GitHub、不建 Release**。

### 改动摘要
- 新增 `src/creation/chatTools.js`（8 个工具：outline_read/outline_patch/outline_confirm/bible_read/bible_patch/chapters_list/chapter_read/characters_list；局部补丁由服务端合并后调用现有 Service，自动连写中拒绝修改类工具）。
- `src/creation/chatService.js`：`looksLikeWorkspaceEdit` + `detectIntent` 新增 `tools` 路由、`parseToolResponse`、`_chatWithTools`（6 轮/180s、工具失败回灌不 500、无 finish 时确定性兜底、collab 待确认提醒、assistant meta）；构造函数注入 `bibleService`（`src/app.js` 传入）。
- `src/creation/prompts.js`：新增 `CHAT_TOOLS_SYSTEM`（JSON 协议 + 可用方法与使用教程：8 工具说明、参数、id 来源、2 示例、修改/失败/汇报规则）与 `buildChatToolsMessages`（只喂大纲概况，不塞整本大纲）；轻量纯咨询 `CHAT_REPLY_SYSTEM` 不变。
- 前端：`public/js/pages/work.js` 的 `messagesHtml()` 渲染 `meta.changes` 回执标签（最多 8 条 + N）；`public/styles.app.css` 新增 `.msg-tool-meta/.msg-tool-chip`；`sendChat` 既有 reloadOutlineBundle 已刷新大纲/人物/圣经与待确认状态。
- 版本/测试：package.json / package-lock 0.5.2；启动器 0.5.2.0；settings 兜底 0.5.2；tests 版本断言 0.5.2（health、currentVersion、GitHub UA）；`tests/helpers.mjs` 创作 mock 支持 `chatToolScript`；新增 `tests/chat-tools.test.mjs`（5 用例）。
- 验证：`node --test tests/chat-tools.test.mjs` 5/5；`npm test` **181/181 通过**（约 81s）；按用户要求未运行 E2E、desktop-smoke、截图、真实模型冒烟。
- 打包（新约定）：只执行 `electron-builder --win --x64 --dir` 产出 win-unpacked + 启动器，不生成 portable/Setup；替换 dist/win-unpacked、清理 dist 旧 0.5.1 portable/Setup/blockmap/latest.yml/builder-debug.yml（保留 dist/data 与 dist/.deepfin-runtime）。详见 docs/RELEASE_NOTES_v0.5.2.md、docs/DESKTOP.md §22、structure 新增 2 份（共 172）。

## [0.5.1] — 2027-01-02

v0.5.1：**创作台输入区收紧**（只改 `.chat-composer`）——7 个常驻换行快捷指令收进「快捷指令 ▾」向上浮层菜单；「本次模型 / 思考」与快捷指令入口合并为输入框上方同一行、展开面板改为向上浮层，不占消息区高度；输入框/发送按钮位置、其它页面与后端接口均未动。同时清理旧打包产物并重新打包 0.5.1。发布说明见 [docs/RELEASE_NOTES_v0.5.1.md](docs/RELEASE_NOTES_v0.5.1.md)。**不推 GitHub、不建 Release**。

### 改动摘要
- **输入区**：public/js/pages/work.js 新增 st.chatQuickOpen / quickMenuHtml() / toggle-quick-menu / Esc 关闭浮层；chatOverrideHtml() 补 aria-controls/id；renderChat() 用 .chat-tools-row 包裹快捷指令入口与模型/思考按钮；保留全部 7 条快捷指令（点击直接发送）、临时模型/思考覆盖/重置/发送后恢复默认、busy/无大纲禁用与原元素 id。
- **样式**：public/styles.app.css 新增 v0.5.1 段（胶囊按钮 30px/12px、.chat-quick-panel 与 .chat-override-panel 向上绝对定位宽 min(460px, calc(100vw - 96px))、max-height min(320px,46vh)）；未动输入框、发送按钮、其它页面。
- **版本/测试静态同步**：package.json/package-lock 0.5.1；启动器 0.5.1.0；settings 兜底 0.5.1；tests/api.test.mjs health 版本、tests/projects-api.test.mjs currentVersion 断言改 0.5.1；tests/ui/real-ui.mjs 写章步骤先展开快捷菜单再点 quick-chip（本轮未运行测试）。
- **清理与打包**：删除 dist 旧 0.4.2/0.4.3/0.5.0 portable 与 Setup、win-unpacked、latest.yml、builder-debug.yml（保留 dist/data 与 dist/.deepfin-runtime）；删除 tests/.tmp/{build-v042,build-v043,build-v050,desktop-exe-v021}；重新生成 0.5.1 portable / Setup / 启动器到 dist/。
- **验证**：仅 node --check 前端语法 + electron-builder 出包成功；按用户要求未运行 npm test / E2E / desktop-smoke / 截图 / 真实模型冒烟。文档：RELEASE_NOTES_v0.5.1、README、README-user（v0.5.1）、FRONTEND §22、DEVELOPMENT §28、DESKTOP §21、structure 8 份增补 + structures.md、design/UI-整体描述与设计稿提示词.md 同步。

## [0.5.0] — 2027-01-01

v0.5.0：**关闭提示框不再双弹**（ack 闸门）· **三处页面入口化 + 右侧浮层抽屉 + 放松排版**（创作台 / 画图工坊 / 单书页）· **画图参考章节多选（≤5）** · **全自动连写限额与一次性指令**（写完本章 / 自定义 N 章后暂停或取消）· **画图每次只生成一张、只调用一次** · **去 AI 味 P0+P1**（具体写作约束、人物口吻卡、最近原文锚点、原文引文锚点、例句短锚点、口吻示范/禁用腔调字段）。发布说明与真实 A/B 数据见 [docs/RELEASE_NOTES_v0.5.0.md](docs/RELEASE_NOTES_v0.5.0.md)。**不推 GitHub、不建 Release**。

### 改动摘要
- **关闭提示框**：`electron/closeFlow.cjs` 新增 `CloseGate`；`close:request` 带 `requestId`；`preload.ackCloseRequest` → IPC `close:ack`；`closeDialog.js` 显示后立即 ack；main 收到 ack 取消 1.5s 原生回退，只有超时才原生回退，原生已出/无待处理请求的迟到 ack → `close:dismiss {requestId}` 收起应用内框；重复点 × 不叠框不重开计时；其余按钮/二次确认不变。
- **入口化 + 放松排版**：创作台顶部只留返回/作品名/状态/导出/删除；5 个入口（章节/人物/大纲/故事圣经/作品设置）展开右侧浮层抽屉，中间占满；画图工坊中间 = 结果 + 图片库 + 配置摘要，生成设置进「生成设置」抽屉；单书页顶部只留返回/书名/状态/主按钮 +「书籍信息」抽屉（封面/作者/字数/章数/评分说明/分析方式/分析选项/临时模型/编辑档案/历史版本/用量与费用等）。正文 14px、最小字号 12px、行高 1.6–1.75、按钮/输入 36px、分段 36px、图标 ≥32px；气泡 12×16、chips gap 8、草稿卡不叠字、故事圣经/大纲单列、`.studio-page` 100% 高；无 zoom/scale；1100×720、1263×812、1440×900、1920×1080 走查。
- **参考章节多选**：`art.js` 改为按钮 + 按卷分组可搜索复选列表 + 已选可移除 chips（上限 5、按章号顺序）；`artService.generateSceneDescription` 新增 `chapterIds`（≤5 去重、超 5/非法 400、不存在 404、兼容旧 `chapterId`）；按章号读取摘录（每章 ≤1500、合计 ≤4500 字）拼进提示词（`prompts.buildSceneDescriptionMessages` 上限 4600 字符）。
- **全自动连写**：`start` 支持 `limit`（all|正整数）与 `after`（pause|cancel）；只统计本次新写完章；limit 达到后 pause（可继续开新一批、计数清零、额度同 limit）或 cancel（优雅结束 stopReason=limit-cancel）；新增 `POST /projects/:id/auto-write/stop-after-chapter {action:'pause'|'cancel'|null}` 一次性指令（可撤销、不打断当前章）；「立即取消」保留；状态/结果新增 limit/after/batchWritten/writtenThisRun/limitReached/afterChapterAction/stopReason（旧 autowrite.json 兼容）；前端连写卡新增本次连写/写完后分段、自定义 N 默认 5 并记住、运行中待生效+撤销、立即取消文案区分。
- **画图单张**：`artService.generateImage`/`characterService.generateImage` 显式 `n:1`（上游 batch_size=1），不提供多张/多候选；换尺寸/备用模型重试保留。
- **去 AI 味 P0+P1**：`prompts.js`：CHAPTER_SYSTEM 具体约束（1 主场景、2~3 动作+1 生活物件、禁情绪告知/微表情、对话像人、标签规则、长短句、禁排比/段尾升华、少万能词）；buildChapterMessages 新增【人物口吻卡】【最近原文锚点】；EDIT_SYSTEM/buildEditMessages 续写读最后 1200 字+最近原文、前 2~3 句接住、不重起总结，润色保留语气词/口误/重复/停顿不改顺；OUTLINE/CHARACTERS schema 新增可选 speech_examples/speech_avoid。`context.js`：buildRecap 上一章结尾 800→1300 + 开头 300 字（短章给全文）；新增 buildCharacterVoiceCards（speechTics+traits+detailed+2 句示范，每人 ≤300 字）与 buildRecentAnchor（上章结尾 1300 + 开头 300 + 上上章结尾 500，≤2400 字）；口味档案结论后附 2–4 条原文引文（≤80 字、跳过金句、去鉴赏格式）；formatExamplesForPrompt 改 `[叙述/对话/情节] “原文”` 最多 3 条。`validate.js`/`bibleService.js`/`characterService.js` 清洗/合并/持久化口吻字段（旧数据兼容）；`work.js` 故事圣经/人物详情可看可改口吻字段。`clicheWords.js` 词表增补至 123 条 + 独立句式列表 DEFAULT_CLICHE_PATTERNS，接到避免约束/提示词（只作提示）。
- **旧断言与版本**：v0.4.3 遗留 max_tokens 断言更新为官方 DeepSeek 393216（testConnection 64）；版本 0.5.0（package/lock、启动器 0.5.0.0、settings 兜底、api/projects-api 版本/UA/更新检查 mock v0.6.0）；新增 tests/v050-voice.test.mjs、tests/smoke/real-ab-voice.mjs；tests/helpers mock 适配待处理正文新标题；E2E 全量适配并新增抽屉/多选/连写选项/单张/1263×812 步骤；desktop-smoke 新增书籍信息/抽屉/等 2.2s 不双弹（日志确认 ack）。文档：RELEASE_NOTES_v0.5.0、API/FRONTEND/DEVELOPMENT/DESKTOP/MODELS、README、README-user（v0.5.0，61 锚点保持）、CHANGELOG、structure 文档（新增 2 份，共 170 份）。

### A/B（真实模型，详见发布说明）
- deepseek-flash，温度 0.85，thinking=off，旧 vs 新各 2 章共 4 次调用全部成功；输入 tokens old 2903 / new 5466，输出 old 1350 / new 1720；估算费用（官方 flash 高峰价）old ¥0.0166 / new ¥0.0247 / 合计 ¥0.0413；自动计数（套话/千字、微表情、心理告知、升华预告、万能声线）两版均为 0；新版落地动作与生活细节更具体、篇幅更长；未做人工盲评。

### 验证
- **验证**：`npm test` **176/176 通过**（70.4s）；浏览器 E2E **46/46 步通过**（350.4s；108 次截图/106 唯一路径；JS/CSP 0，预期内 2 条 409 网络日志）；desktop-smoke **10/10 步通过**（62.7s；隔离副本、非 8787 端口 49550；关闭框等 2.2s 单框 + ack 日志）；`docs/screenshots/` 121 张（105 浏览器/工作流 + 7 开发窗口 + 9 最终 exe）；三个 exe：portable 80,580,228 B / `c7fa2cf1609be53d29feb5d55aee84802f0043abf74c6a2f594a16e59aea08a3`，Setup 87,974,843 B / `11f5821115f8f895dd77fc40cf1363e20f353dc82576e088a665b850d45a43c1`，启动器 14,336 B / `8913e996f6e5f32aebe7cafed378b2d4ea384e5c20cc98430e37cbd7a9778d00`（0.5.0.0）；均已复制到 `dist/`；本地 commit（不 push/不建 Release）。

## [0.4.3] — 2027-01-01

v0.4.3：依据用户选择的思考模式，官方 DeepSeek 的所有生成类文本请求（`chat()` / `chatJson()` / `chatStream()`）自动把 `max_tokens` 调到官方最高值 **384K（393216）**，不再受调用方 8192/700/900/6000 等小预算限制；其它供应商保持原值不变；连通测试 `testConnection` 例外（`autoMaxTokens:false`，保持 64）。本轮按要求未跑测试，直接打包；发布说明见 [docs/RELEASE_NOTES_v0.4.3.md](docs/RELEASE_NOTES_v0.4.3.md)。**不推 GitHub、不建 Release**。

### 改动
- `src/models/llm.js`：新增 `DEEPSEEK_MAX_OUTPUT_TOKENS = 393216`、`isOfficialDeepSeekConfig(cfg)`、`resolveRequestMaxTokens(cfg, requestedMaxTokens, { autoMax })`；`_chatOnce`（chat/chatJson）与 `_streamOnce`（chatStream）在组装请求 body 前统一计算 effective max_tokens（官方 DeepSeek → 393216；`autoMaxTokens` 内部开关不进入请求体）；`_chatResolved`/`chat`/`_streamOnce` 透传 `autoMaxTokens`；`testConnection` 传 `autoMaxTokens:false` 保持 max_tokens 64。未改 prompt/校验/重试等其它逻辑。
- **版本/文档**：0.4.3（package.json / package-lock.json、启动器程序集/文件版本 0.4.3.0、settings 兜底 0.4.3、tests/api.test.mjs 与 tests/projects-api.test.mjs 版本/UA 断言、README-user.md 文首「适用于 v0.4.3」）；新增 `docs/RELEASE_NOTES_v0.4.3.md`；`structure/models/llm.js.md` 与 `docs/MODELS.md §14` 增补规则说明。
- 已回滚 W34 停工残留的全部未提交改动（jsonUtil、creation 的 bible/character/consistency/outline/prompts/validate、llm 的预算自适应/多批大纲、taste 的 analyzer/globalTaste/keywordSuggest/questionnaire/styleFit），未带入本版本。

### 验证
- **本轮未运行任何测试/自检/E2E/桌面冒烟/截图**，直接构建 v0.4.3 三个 exe；既有测试中按旧 max_tokens 数值断言的用例（如大纲 8192、style.fit 700、关键词 900、taste.global 6000）未更新，需要时再调整。真实模型调用 0。

## [0.4.2] — 2027-01-01

v0.4.2（含合并收尾）：Electron 关闭提示框（最小化到任务栏 / 关闭应用 / 取消；有进行中任务时列任务并二次确认「仍要关闭」；1.5s 未应答回退原生对话框）+ 默认窗口 1100×720（小屏按工作区夹取居中，无 bounds 持久化）+ 1100×720 比例/自适应修复（容器查询重排单书页头部、全局换行，不缩放、不降字号）+ 修复「保存没权限」（桌面端统一原生保存对话框；权限失败自动改存应用数据目录 exports 并弹窗提示完整路径/复制路径）+ 计划章数改为大于 1 的整数、无上限（大纲卷/章上限随计划章数放宽）。版本保持 0.4.2；**不推 GitHub、不建 Release**。发布说明/SHA256/限制见 [docs/RELEASE_NOTES_v0.4.2.md](docs/RELEASE_NOTES_v0.4.2.md)。

### 改动
- **关闭流程**：新增 `electron/closeFlow.cjs`（`collectActiveTasks / buildClosePrompt / nextCloseAction / fitWindowBounds`）；`electron/main.cjs` 拦截 `close`（`allowClose` 防递归），汇总 `backend.services.tasks.list` 的 queued/running 任务，IPC `close:request / close:respond / close:dismiss`；无渲染应答 1.5s 回退 `dialog.showMessageBox`；`electron/preload.cjs` 新增受控 `onCloseRequest / respondClose / onCloseDismiss`（choice 白名单）；新增 `public/js/closeDialog.js`（独立 `#closeDialogRoot`，不占用 ui.js 单模态栈；Esc/遮罩取消、默认聚焦最小化、Tab 圈定、防连点）；`public/js/app.js initDesktopShell()` 调用 `initCloseDialog()`。
- **默认窗口**：`createWindow()` 1100×720（min 1100×720），`screen.getPrimaryDisplay().workArea` + `fitWindowBounds` 夹取居中；不读取/保存窗口 bounds。
- **1100×720 自适应**：`public/styles.app.css` v0.4.2 段——`.report-page` 容器查询（`container-name:bookpage`）：宽屏 3 列；≤900px 头部两列、操作区下移全宽横排左对齐、报告单列；封面 `flex:none; aspect-ratio:3/4` 72×96；`.bh-note` 等换行；通用 `.page-head/.page-actions/.book-foot/.book-card .book-top/.studio-tabs` 换行；设置页关于区 `.about-row .v` 允许换行；`.cd-*` 关闭弹窗样式；无 zoom/scale/字号缩小。
- **保存没权限修复（合并收尾）**：新增 `electron/saveFlow.cjs`（文件名/filters/数据校验、桌面→下载→文档真实可写探针、重名编号、写入失败 EACCES/EPERM/EROFS/EBUSY/EISDIR 自动改存 `<dataDir>/exports`）；`main.cjs` 新增 `ipcMain.handle('file:save')`（原生 `dialog.showSaveDialog`、200MB 上限、`DEEPFIN_SAVE_DIR` 仅测试钩子）；`preload.cjs` 受控 `saveFile`；`public/js/download.js` 新增 `saveBlob`（桌面走主进程原生保存；浏览器保持 `<a download>`），`downloadWithAuth`、我的口味卡片（`taste.js`）与作品/单章导出、画图图片下载全部统一；成功 toast「已保存：文件名」、取消静默、失败中文错误、权限失败弹 `.modal-save-fallback` 显示完整路径与「复制路径 / 知道了」。
- **计划章数无上限（合并收尾）**：`workModal.js` 计划章数 min=2、无 max、标签「大于 1 的整数，不设上限」、校验 ≥2 整数（默认 12）；`projectService` 新建/PATCH 提交时 ≥2 整数无上限，未携带 `plannedChapters` 的更新保留旧值（兼容旧数据 1 或 >100）；`sanitizeOutline` 去掉固定 20 卷/100 章截断（默认无上限，生成时按 `Math.max(100, plannedChapters)` 放宽）；`outlineService.updateOutline` 按 `max(100, plannedChapters, 既有)` 动态上限；`work.js` 大纲编辑弹窗同步动态上限与文案；`docs/API.md` 同步。
- **版本/测试**：0.4.2（package/lock、启动器 0.4.2.0、settings 兜底、api/projects-api 断言与 UA 正则）；新增 `tests/close-flow.test.mjs` 5 用例、`tests/save-flow.test.mjs` 6 用例、`tests/planned-chapters.test.mjs` 4 用例；E2E 新增 v0.4.2 1100×720 步骤并补充新建作品计划章数属性/文案/填 1 报错断言（46 步，10 张亮/暗 1100 截图）；desktop-smoke 不再强设 1440×900 视口，验证 1100×720、关闭弹窗与原生保存导出/回退全流程（10 步）。
- **文档**：`docs/RELEASE_NOTES_v0.4.2.md`、`docs/FRONTEND.md §20`、`docs/DEVELOPMENT.md §26`、`docs/DESKTOP.md §19`、`docs/API.md`、README、README-user.md、CHANGELOG；structure 新增 6 份 + 增补 19 份，`structures.md` 共 168 份。

### 验证（2027-01-01）
- `npm test`：**163/163 通过**（100.3s；148 旧 + 5 close-flow + 6 save-flow + 4 planned-chapters）。
- 浏览器 E2E：**46/46 步通过**（305.6s；84 次截图/82 个浏览器 PNG；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409））；新建作品步骤补充计划章数 min=2/无 max/默认 12/标签文案/填 1 报错断言；我的口味卡片 Markdown/HTML 浏览器下载步骤继续通过。
- 桌面 exe `desktop-smoke`（副本目录，隔离数据/端口，未碰用户进程/dist/data）：**10/10 步通过**（65.2s，启动 35.2s；默认窗口 1100×720、关闭弹窗取消/最小化/关闭应用 → exit 0 端口释放；新增原生保存步骤：`DEEPFIN_SAVE_DIR` 导出我的口味卡片 Markdown 落盘 565 字节 + toast「已保存：我的口味卡片.md」；只读 HTML 目标 EPERM → 自动回退 `data/exports/我的口味卡片.html`（2306 字符）并弹出改存提示（完整路径/复制路径/知道了，路径 13px）；新增 `desktop-exe-save-fallback.png` 与 `desktop-exe-close-dialog.png`，7 张 desktop-exe 截图更新为 1100×720）；真实模型调用 0。
- 截图：`docs/screenshots/` 共 **95 张** = 82 浏览器 + 7 最终 exe + 6 开发 Electron。
- 产物：`dist/DeepFin-0.4.2-portable.exe` 80,579,592 B / `d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04`；`dist/DeepFin-Setup-0.4.2.exe` 87,955,741 B / `9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488`；启动器 0.4.2.0 14,336 B / `67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d`（本次旧启动器文件锁已释放，三个 exe 均已复制到 `dist/`；首轮构建/复制情况见发布说明）；旧 0.4.1 portable/setup 保留未清理。

### 已知限制
- 有活跃任务的二次确认、原生 dialog 1.5s 回退只在单测覆盖；CDP 在 Electron 33 不支持 `Browser.getWindowBounds`，最小化以进程/后端/页面存活为证。
- 桌面原生保存的 `dialog.showSaveDialog` 本身未在无人值守测试中点击（desktop-smoke 使用仅自动化用的 `DEEPFIN_SAVE_DIR` 钩子跳过对话框；目录选择/探针/重名/只读回退由单测与真实只读文件覆盖）；`DEEPFIN_SAVE_DIR` 不对渲染层暴露。
- >100 章大纲编辑弹窗一次渲染全部章节行，未专门做超大编辑器性能优化（120 章/25 卷实测正常；数千章可能卡顿）；`sanitizeOutline` 生成上限 `Math.max(100, plannedChapters)`，`updateOutline` 上限 `Math.max(100, plannedChapters, 既有章/卷数)`。
- 旧 `dist/DeepFin-0.4.1-portable.exe` / Setup 0.4.1 保留在 dist；三个 exe 未签名、NSIS 未自动化安装/卸载、desktop-smoke 为无 Key mock 自测、真实模型调用 0。

## [0.4.1] — 2027-01-01

v0.4.1：把「冷启动口味问卷」放进「导入参考书」弹窗，随「完成并保存」一并保存评分、说明与问卷；不做 W28 的侧栏/页面新增入口（侧栏与我的口味页现有入口保持不变）。版本升至 0.4.1 并重新打包三个 exe。**不推 GitHub、不建 Release**。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.4.1.md](docs/RELEASE_NOTES_v0.4.1.md)。

### 改动
- **问卷复用层**（`public/js/questionnaire.js`）：导出 `questionnaireItemsHtml / normalizeAnswers / collectAnswers / validateAnswers / applyQuestionnaireInput / applyQuestionnaireChange / syncQuestionnaireDom / loadQuestionnaireDraft / saveQuestionnaireDraft / clearQuestionnaireDraft`；`openQuestionnaireModal` 改为调用同一套，行为不变；草稿键仍 `deepfin.questionnaireDraft.v1`；兼容 `exclusive` 选项、text/scale 截断、无 localStorage 环境静默降级。
- **导入弹窗内嵌问卷**（`public/js/importModal.js`）：idle 与 done 状态同一 `qSectionHtml()`/`state.q`；默认折叠（标题「口味问卷（选填）」+ 说明 + 「填写口味问卷」/已有答案「修改问卷答案」/展开「收起问卷」）；点开原地展开 10 题（弹窗 body 滚动、无嵌套滚动弹窗；自动滚动到问卷区；已保存答案预填并标「已填写，可修改」）；加载/重试只更新 `[data-import-q-slot]`；答案保存在 state，点星/导入成功重绘不丢；input/change 复用 apply* + sync + 草稿。
- **保存语义**（`save-rating`「完成并保存」）：先必答校验；并行 PATCH 评分/说明 + （仅 touched 且答案与已保存不同）POST 问卷或（清空全部已保存答案时）DELETE 问卷；未改动问卷不发请求；保存中禁用按钮、显示「正在生成临时口味画像…」/「保存中…」及问卷区状态；部分失败保留弹窗、记录已成功一侧、重试只重发失败侧；全部成功 emit `books:changed` + `taste:changed`、关闭弹窗、toast「已保存评分、说明和口味问卷」（fallback 追加提示）或「已保存评分与说明」；保存问卷成功清草稿；「跳过」不写；「再次导入」重置问卷区并重新加载；关闭再打开按服务端答案预填。
- **样式**：题目条目选择器扩展到 `.import-q-body .q-item`；新增 `.import-q/.import-q-head/.import-q-title/.import-q-panel/.import-q-msg/.import-q-status` 与窄屏适配（E/F 主题变量，CSP 合规）。
- **版本/测试**：0.4.1（package/lock、启动器 0.4.1.0、settings 兜底、api/projects-api 断言）；新增 v0.4.1 单元用例（问卷可复用逻辑）；E2E 新增「v0.4.1 导入弹窗内嵌口味问卷」步骤（45 步）。
- **文档**：`docs/RELEASE_NOTES_v0.4.1.md`、`docs/FRONTEND.md §19`、`docs/DEVELOPMENT.md §25`、`docs/DESKTOP.md §18`、README、CHANGELOG；structure 文档 10 份增补 + `structures.md`（共 162 份）。

### 验证（2027-01-01）
- `npm test`：**148/148 通过**（100.8s；新增 v0.4.1 单元用例；首次全量 147/148 为新用例期望值笔误，修正后全通过）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**45/45 步通过**（305.7s；74 次截图/72 个浏览器 PNG；docs/screenshots 共 **83 张**；新增 `{light,dark}-import-questionnaire-collapsed.png`、`{light,dark}-import-questionnaire-expanded.png`、`light-import-questionnaire-done.png`，重拍 `{light,dark}-taste-questionnaire.png` 及亮/暗基础页；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志））。
- 桌面 exe `desktop-smoke`（副本目录）：**9/9 步通过**（60.9s，启动窗口 37.6s；原 `dist\data` 未被写入（books mtime 16:06，早于本轮 16:13 开始）；5 张 desktop-exe-* 截图更新为 v0.4.1；见 docs/DESKTOP.md §18）；原 `dist\data` 未被写入；真实模型调用 0。
- 产物（dist/）：`DeepFin-0.4.1-portable.exe` 80,539,892 B / `a43b2e7a1d506a75d0b70c5a3d7ed6daa69a6148bcc324b536daf172ff41efba`；`DeepFin-Setup-0.4.1.exe` 87,941,741 B / `56f3f7276bb83c6b3b04cd3f4a9940eca75c5fc746ac97e24a93de9d85335c93`；`知鱼 DeepFin.exe` 14,336 B / `9aed44a23681f95cee856f02c5f91f81f3ac3fd214d01565320d53b30304f4ec`（FileVersion 0.4.1.0）。旧 0.4.0 exe 已清理。

### 已知限制
- 问卷展开后弹窗较长（随 body 滚动，不嵌套滚动条）；草稿沿用旧键且已保存答案优先；问卷区加载失败不阻塞导入（仅保存评分/说明）；问卷 POST 同步最长约 180s（按钮显示进行中）；「跳过」不写任何内容，全部清空已保存答案后保存才 DELETE；不支持「其他」自由文本；exe 未签名、NSIS 未自动化安装/卸载、desktop-smoke 为无 Key mock 自测、本轮真实模型调用 0。

## [0.4.0] — 2027-01-01

v0.4.0 口味分析增强：报告页原地编辑/删除 + 章节级分析结果可改/删 + 导入评分与说明进补充说明 + 全局口味按评分加权 + S1 结论反馈 / S2 章节可忽略 / S3 档案版本备份回滚 / S4 多书对比与时间线 / S6 导出口味卡片 + S5 冷启动口味问卷（文心核心 10 题已替换占位题）。版本升至 0.4.0 并重新打包三个 exe。**不推 GitHub、不建 Release**。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.4.0.md](docs/RELEASE_NOTES_v0.4.0.md)。

### 新增 / 改动
- **A 报告原地编辑/删除**：总体画像/文风/结构/内容/雷点/偏好情节类型/文风打分/视角口吻均加原地编辑/删除；雷点 chips ×；引文手动编辑（不校验原文）；复用 PUT profile；原「编辑档案」弹窗保留。
- **B 章节结果可改/删**：新增 `PUT /books/:id/chapters/:index/analysis`（白名单字段；404/400/409；manualEdited；保留 analyzedAt；有总评→profileStale）；章节分析 tab「编辑本章分析」弹窗 + 徽标。
- **C 评分/说明**：书 meta `userRating/userNote/userMetaUpdatedAt`；PATCH 支持校验；导入结果卡评分+说明（完成并保存/跳过）；书页头部点星/说明弹窗；书卡星级与说明；补充说明系统块同步（`autoSupplementText`，保留手写，改评分/说明只替换系统块；找不到则追加；清空移除；4000 字上限）；全局 03 提示词评分加权规则（4–5 星权重≈1.5–2 倍；1–2 星作雷点/反例；未评分中性；note 优先）；global.books 记录 rating/note。
- **S1 反馈**：`profile.feedback`（target/label/verdict up|down/at）；报告准/不准按钮；仅反馈不算手动编辑/不快照；重新分析/总评把「不准」结论作为校准提示注入 user 末尾并保留反馈。
- **S2 忽略章节**：`meta.analysis.ignoredChapters`；`PUT /books/:id/chapters/:index/ignored`；忽略章节不计 need/pending/done；逐章/整本/总评/例句跳过；关键词结果标 ignored 默认不勾选；忽略/恢复→profileStale；章节 tab 行内忽略/恢复 + 已忽略筛选/徽标。
- **S3 版本备份/回滚**：`data/books/<id>/profile-versions/`，保留最近 10 版；重新分析/总评/手动编辑/恢复前自动快照；`GET /books/:id/profile/versions`、`GET .../:vid`、`POST .../:vid/restore`；报告「历史版本」弹窗列表/预览对比/内联确认恢复。
- **S4 对比/时间线**：`GET /taste/compare?ids=`（2–4 本，纯本地）；我的口味页多书对比（总体画像/评分/说明/字数/文风评分对比表/情节类型/雷点交集差异）与口味时间线；≥2 本自动选前 2 本。
- **S6 导出卡片**：`我的口味卡片.md` + 自包含可打印 HTML（E 亮色 / F 暗色、@media print、来源标注问卷/书籍、来源书与评分、平均文风评分）。
- **S5 问卷**：`src/taste/questionnaireQuestions.js` 可替换题目定义（已替换为文心核心 10 题，版本 `wenxin-2027-01-01`）；通用渲染器 `public/js/questionnaire.js`（multi/single/scale/text、maxSelect、hint、localStorage 草稿、跳过/清空/重做）；`QuestionnaireService` + `GET/POST/DELETE /taste/questionnaire`（taste.global 生成临时画像；未配置模型本地模板兜底；重做保留历史；`data/taste/questionnaire.json`）；无真实全局画像时作为注入画像，有真实画像时作问卷参考补充进 03 提示词；我的口味页入口/临时画像卡/重新做问卷。
- **其他**：版本 0.4.0；buildReportMarkdown 评分说明区块；`buildGlobalMessages` 问卷参考；`GLOBAL_SYSTEM` 规则 9/10；`formatCalibrationFeedback`；`chapterProgress` 第三参数 ignored；docs/API §23、ARCHITECTURE §27、FRONTEND §18、DEVELOPMENT §24、MODELS §13、DESKTOP §17；structure 文档新增 8 份 + 增补 20 份（共 162 份）；提交文心研究笔记 07 与 research 更新。

### 验证（2027-01-01）
- `npm test`：**147/147 通过**（94.8s；新增 `tests/v040-taste-enhance.test.mjs` 7 用例；首次全量唯一失败为 update-check 夹具 URL v0.4.0→v0.5.0，已修正复跑）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**44/44 步通过**（233.4s；本轮 67 张截图；docs/screenshots 共 **78 张**；新增 3 步 v0.4.0；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志）；首次因旧断言 `.dim-card === 4`（现为 5）超时，改 5 后通过，_fail.png 已清理）。
- 桌面 exe `desktop-smoke`（副本 `tests\.tmp\desktop-exe-v040\`，运行后清理）：**9/9 步通过**（53.8s，启动窗口 31.9s；打包/便携模式、仅 127.0.0.1:8787、圆角自绘标题栏、导入 TXT、单书三 tab+关键词检索、设置页、示例数据新建作品进创作台、画图工坊、关闭 exit 0；5 张 desktop-exe-* 截图更新为 v0.4.0；见 docs/DESKTOP.md §17）；原 `dist\data` 未被写入；真实模型调用 0。
- 产物（dist/）：`DeepFin-0.4.0-portable.exe`、`DeepFin-Setup-0.4.0.exe`、`知鱼 DeepFin.exe`（FileVersion 0.4.0.0）；字节数与 SHA256 见 docs/RELEASE_NOTES_v0.4.0.md §4；旧 0.3.2 exe 已清理。

## [0.3.2] — 2027-01-01

v0.3.2 紧急缺陷修复：修复 536 章大书点击「开始分析 / 立即总评」长时间无反应、进度卡在 1%「任务开始」；版本升至 0.3.2 并重新打包三个 exe。**不推 GitHub、不建 Release**。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.3.2.md](docs/RELEASE_NOTES_v0.3.2.md)。

### 根因
- v0.3.0 `_plainChapters` 逐章串行调用 `readChapterTextFile`，每次都 `getChapters`（JSON.parse 4.75MB chapters.json）+ `getChapterFileManifest`（再次读 chapters.json）→ 536 章约 1072 次大 JSON 解析（≈5GB）并阻塞事件循环数十秒；`startAnalysis`/`startSummarize` 预检也先 `_plainChapters`，POST 不返回/无进度，已创建任务在 V3 再次 `_plainChapters` 卡 1%；`ensureChapterSplitFiles` 每次读 chapters.json 且 files.find O(n²)；manifest 有效时仍重读大 JSON。
- 现场任务 `t_myck54yp_a59185e99153`（running/progress 1/starting/任务开始）在副本启动后由 TaskManager.init 正确标 interrupted，可无需清数据重新分析。

### 修复
- `BookStore`：新增 `_manifestValid`；`getChapterFileManifest` manifest 有效且长度=meta.chapterCount 时不读 chapters.json；`readChapterTextFile` 去掉 `getChapters`（用 meta.chapterCount 校验 404，直接 manifest→txt，缺失再 ensure）；新增 `readChapterTextFiles(id,indexes)`（受限并发 16，批量读 txt，null 回退）、`getChapterMetaList(id)`（manifest 轻量 index/title/charCount）；`ensureChapterSplitFiles` 有效 manifest 不再解析 chapters.json、Map 校验替代 O(n²) find、txt 缺失/无效时读一次 chapters.json 重建。
- `Analyzer`：`_plainChapters` 重写为 ensure 一次 → getChapters 仅一次 → readChapterTextFiles 批量读取；保留 {...c,content,charCount}、插图占位行/空章/回退 extractPlainText 口径；真实读取失败/旧 bookStore 回退兼容；新增 `_preflightChapters` 基于 getChapterMetaList 的轻量元数据，`startAnalysis`/`startSummarize`/`startChapterAnalysis` 预检改用它，空章 skipped / ANALYSIS_NOTHING_TO_DO / 校验行为保持。
- 前端 `public/js/pages/book.js` + `styles.app.css`：新增 `preparing` 状态与 `prepare-callout`；点击「开始分析 / 立即总评」后 POST 返回前立即按钮禁用、被点动作显示 spinner+「准备中…」、状态条「正在准备分析/总评…请稍候」；超过 2 秒追加「大书首次读取需要一点时间，请稍候」；finally 恢复（原 409/重置/错误/估算/会话逻辑不变）。

### 测试 / 验证（2027-01-01）
- `npm test`：**140/140 通过**（69.6s；新增 `tests/chapter-read-perf.test.mjs` 3 用例：320 章 _plainChapters 仅一次 getChapters/一次批量读/不逐章单读、预检不读 chapters.json、损坏 chapters.json 快路径仍工作、缺失 txt/回退/改名正文同步；旧 137 回归）。
- 真实复现（`tests/smoke/real-bigbook.mjs`，dist/data 副本只读复制，原数据未动，未打印密钥；官方 deepseek-flash；副本 batch 4/9000、并发 1、taste.map=off、taste.reduce=low）：残留任务启动后 interrupted；GET book 首次加载（536 章 ensure）218ms；POST /analyze **返回 38ms**，**1170ms** 首次进度 3% preparing，首批（默认 9000 字实际 3 章≈8610 字，1 次 map）完成 **5746ms** done=3/progress 5%，随即取消→cancelled；POST /summarize **返回 20ms**，**469ms** 首次进度 68% summarizing，最终 **completed 100%**（lastRun=summarize/completed）；文本调用 map(6716/833)+reduce(2388/5574)+other(553/34)，embedding 1 次，费用估算 **¥0.0335**（<¥0.1；以官方账单为准）。结果 `tests/smoke/last-bigbook-result.json`（gitignore）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**41/41 步通过**（181.6s，50 张浏览器截图；含 500 章大书步骤：准备中按钮禁用+spinner+callout、2s 慢提示、开始分析 527ms 出现进度卡、立即总评含 2.2s 人为 POST 延迟 2733ms 出现进度卡、完成状态正确；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 网络日志））。
- 桌面 exe `desktop-smoke`（最终 v0.3.2 启动器 0.3.2.0 + 便携版，副本目录）：**9/9 步通过**（50.0s，启动 33.1s；5 张 desktop-exe 截图更新为 v0.3.2；原 dist/data 未被测试写入）。
- 最终产物（dist/）：`DeepFin-0.3.2-portable.exe` 80,525,359 B / `4940ac9208ee340ea6ed0452e7e6c97732f94a30fd221f8abd3c69bfda202023`；`DeepFin-Setup-0.3.2.exe` 87,892,431 B / `eb4bdca70207392257775e213f4f9fee864d858aa9fbc54066abed2144640e37`；`知鱼 DeepFin.exe` 14,336 B / `e2eb0dba7c29f179ff14de24495ce3c7e9437e5e8a6405bcbe8ff00825ea4fb3`（FileVersion 0.3.2.0）。旧 0.3.1 exe 已清理。

### 已知限制
- 536 章首次导入写独立 txt 仍有一次性的少量耗时；之后读路径已快；极旧/无 meta.chapterCount 或 manifest 缺失数据首次仍可能回退读一次 chapters.json 并补拆分。
- 前端 2 秒慢提示依赖计时器，POST 小于 2s 时只短暂显示准备中/进度卡；真实复现只跑首批与 3 章立即总评（未跑整本 536 章花费）；exe 未签名；NSIS 安装包未做自动化安装/卸载验证；历史真实 smoke 未重跑。

## [0.3.1] — 2027-01-01

v0.3.1 小改动：为参考书库书籍、侧栏「我的参考书」、我的作品卡、侧栏「作品目录」补齐删除入口；统一确认文案/删除流程/409 错误提示；后端删除目录失败明确报错与残留校验；重新打包 Windows 三个 exe。**不推 GitHub、不建 Release**（Chief 负责发布）。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.3.1.md](docs/RELEASE_NOTES_v0.3.1.md)。

### 新增（Added）
- `public/js/deleteFlow.js`：统一删除流程（书卡/侧栏/作品卡/创作台共用）：`bookDeleteDialog` / `projectDeleteDialog` 二次确认（含书名/作品名 + 明确级联范围 + 「删除后不可恢复」）；`deleteBookFlow` / `deleteProjectFlow` 确认后调用既有 DELETE、请求期间禁用同名删除按钮（卡片/侧栏/创作台，防重复）、成功 emit `books:changed`/`works:changed` + toast「已删除《书名》」/「已删除作品《书名》」；`deleteErrorMessage` 映射 409/404/500 中文提示。
- 参考书库页（#/library）书卡新增始终可见的「删除」按钮（trash 图标 + 文字 + title/aria-label，危险色 hover/focus；不嵌套在链接内，键盘可用）；侧栏「我的参考书」每项新增低调小删除图标（`.side-del`，title/aria-label，不触发导航）。
- 我的作品页（#/works）作品卡新增「删除」按钮；侧栏「作品目录」每项新增小删除图标；创作台「删除作品」按钮改走同一 `deleteProjectFlow`（确认文案/不可恢复提示/409 提示/请求禁用/成功 toast 一致）。
- 后端：`BookStore.delete`/`ProjectStore.deleteProject` 删除目录抛错或仍有残留时返回 500 `INTERNAL_ERROR` 明确中文错误（不再静默/通用 500）；`DELETE /books/:id` 包装例句库清理失败为明确 500（书籍目录已删但例句清理失败）；无新增接口。
- 测试：新增 `tests/delete-flow.test.mjs`（2 用例：书籍/作品整目录级联清理含 chapters/ 与 images/、例句向量清理、404、运行中 409 与取消/任务结束后删除）；E2E 新增删除入口完整步骤与 4 张确认框截图；桌面 smoke 适配书卡 DOM 与删除入口断言。
- 文档：新增 `docs/RELEASE_NOTES_v0.3.1.md`；docs/API.md §21、docs/FRONTEND.md §16、docs/DEVELOPMENT.md §22、docs/DESKTOP.md §15、README/CHANGELOG；structure\ 新增 2 份（deleteFlow.js.md、delete-flow.test.mjs.md）并增补相关文档 + structures.md。

### 变更（Changed）
- 书卡/作品卡 DOM：整卡 `<a class="book-card|work-card">` 改为 `<article class="book-card|work-card">` + 主体链接 `a.book-card-main|work-card-main` + 同级删除按钮（作品卡底部 `.work-foot-actions` 含打开链接 + 删除）；删除按钮在亮/暗主题均低对比、危险 hover/focus。
- 版本 0.3.1：package.json / package-lock.json / 启动器程序集与文件版本 0.3.1.0 / settings 版本兜底；旧 0.3.0 exe 清理。
- `tests/ui/cdp.mjs` `setFileInput` 对弹窗异步重绘导致的 nodeId 失效短暂重试（4 次/160ms），修复 E2E 偶发“Could not find node with given id”。

### 测试与验证（2027-01-01）
- `npm test`：**137/137 通过**（67.5s；新增 delete-flow 2 用例，旧 135 用例回归通过）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**40/40 步通过**（164.2s，50 张浏览器截图；docs/screenshots 共 61 张；JS/CSP 违规 0、非预期 console.error 0（2 条预期内为测试主动触发的 401/409 网络日志））；新增 `{light,dark}-delete-confirm-{book,work}.png` 4 张确认框截图。
- 修复 `tests/ui/cdp.mjs` `setFileInput` 偶发 nodeId 失效（4 次/160ms 重试），E2E 稳定通过。
- 桌面 exe `desktop-smoke`（最终 v0.3.1 启动器 0.3.1.0 + 便携版，副本目录）：**9/9 步通过**（48.7s，启动 29.7s；书卡/侧栏删除入口断言通过；5 张 desktop-exe 截图更新；原 dist/data 未被测试写入）。
- 最终产物（dist/）：`DeepFin-0.3.1-portable.exe` 80,498,340 B / `d150bd30a5aa28b21048b60363af6fdb7b1a14aca6398c798a22bb2cac606cb4`；`DeepFin-Setup-0.3.1.exe` 87,890,205 B / `79533e0cd90510e22a4e601000d1319fe60ebb6ce1c570118abae5a28d4667f0`；`知鱼 DeepFin.exe` 14,336 B / `f66dea1cd1219d7c79d1106a53d9b17ae44aec1884391172eae2687ddf18013b`（FileVersion 0.3.1.0）。旧 0.3.0 exe 已清理。

### 已知限制
- 删除不可恢复，无回收站/批量删除；确认框必须确认；文件被占用/权限不足时 Windows 会返回明确 500 错误，需关闭占用后重试。
- 书卡/作品卡主点击区域现为内部链接（整卡 padding 空白处点击不再导航，链接/按钮均可键盘操作）；桌面 smoke 同步改为点击 `.book-card .book-card-main`。
- 侧栏删除当前打开的书/作品成功后会回到列表（`#/library`/`#/works`）；其它页面不特殊处理。
- 旧版未做批量/撤销；exe 未签名；NSIS 安装包未做自动化安装/卸载验证（沿用既有记录）。

## [0.3.0] — 2027-01-01

v0.3.0「省 Token 专项 + 每本书独立分析会话 + 机械拆章 + 分批多章」。文本推理仍只走官方 DeepSeek（.env.local 的 LLM_*），画图只走硅基流动（IMAGE_*），embedding 走 .env.local 的 EMBEDDING_*；本轮本地 commit，**不推 GitHub、不建 Release**。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.3.0.md](docs/RELEASE_NOTES_v0.3.0.md)。

### 新增（Added）
- **机械拆章（纯本地，不调用 AI）**：`src/books/chapterFiles.js` + `BookStore`：导入时写 `data/books/<id>/chapters/第NNN章-标题.txt`（UTF-8 纯文本，去 Markdown 图片标记与 TXT `[插图…]` 占位行）+ `chapters/index.json`；旧书首次加载/章节列表/首次分析前幂等补拆分；章节标题/正文更新同步重命名/重写 txt；安全 basename 防路径穿越。
- **分批发送（取代短章合并）**：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`（1–10 章、3000–20000 字）；相邻累计封批、单章超限独立、`onlyIndexes` 同规则；旧 `analysis.shortMerge` 自动迁移（保留 enabled 语义/maxChars 夹取）；设置页与单书分析选项面板可开关/调上限。
- **写死固定 JSON + 本地按 index 回填**：`{chapters:[{index,...,quotes,...}]}` 逐章回填；缺章/降级章只单独重试、不重发整批/成功章；`lenientQuoteDegrade`（默认开）坏引文/字段本地丢弃标 degraded 不整章重试，关闭则按 `maxMapRetries` 重试降级章；`content_filter` 不重试；`batchWith` 为同批其它章节；`attempts` 含失败请求与单章重试。
- **每本书独立分析会话**：`analysis-session.json`（`src/taste/session.js`）：固定 system 前缀指纹（sha256 截 32）+ ≤320 字滚动摘要 + batchesCount/revision；指纹/版本/slim 变化或 reset 重建；`GET /api/v1/books/:id/analysis-session`；旧书导入不存在时按需生成。
- **精简上下文与 schema**：`CHAPTER_PROMPT_VERSION='v0.3.0-chapter-batch-v2-slim-schema'`；逐章紧凑字段上限（summary≤50、plotPoints 1–3×25、characters≤4、plotTypes 1–3×12、style/structure 1–2×30、cautions 0–2×25、quotes 1–2×30、anchor≤30）；`analysis.slimContext` 默认开（画像 420/补充 300/硬指标 360 字）；`buildChapterSystemPrompt` 固定 system，滚动摘要/本批章节/硬指标全部放 user；`metricsDigest` 不拼进 chapter system，reduce 的 `metricsDigest` 也移到 user 末尾；`formatExistingProfileSlim`。
- **usage 新字段与费用估算**：`normalizeUsage` 导出并采集 `cacheHitTokens/cacheMissTokens/reasoningTokens`（兼容 DeepSeek `prompt_cache_hit_tokens/prompt_cache_miss_tokens` 与 OpenAI `prompt_tokens_details.cached_tokens`）；`src/models/pricing.js` 内置官方 DeepSeek flash 价目（元/百万 tokens：命中 0.04/0.02、未命中 2/1、输出 8/4 高峰/空闲；reasoning 计入 completion 按输出价；北京时间工作日 9–12/14–18 高峰，其余空闲；未内置法定节假日日历）；仅官方 DeepSeek flash 的 usageSnapshot 附 `costEstimate`；`GET /api/v1/pricing`；书页头部/选项面板显示分析前估算（tokens，合规时附≈¥与时段）、`.bh-run` 本次用量（输入/命中/未命中/命中率/输出/推理/费用）与会话批次数/revision/滚动摘要。
- **taste.map 默认关思考与迁移**：`DEFAULT_TASK_THINKING={'taste.map':'off'}`，其余任务默认不变；旧保存 taskModels 首次迁移强制 `taste.map.thinking='off'`（写 `migrations.v030=true`），之后尊重用户显式修改。
- **设置页一键省钱预设**：确认弹窗后一次 PUT——off：taste.map/keywords.suggest/consistency/characters.extract/bible.update/persona.wrap/style.fit/chat.reply/art.scene；low：taste.reduce/taste.global；outline/chapter.write/chapter.revise 不动；不改通道/模型/密钥；`slimContext/lenientQuoteDegrade=true`。
- **写作端缓存友好布局**：`src/creation/prompts.js` 大纲/章节/编辑/一致性/人物/圣经/对话提示词均改为稳定档案/圣经/世界观/原作素材在前，前情/例句/本章大纲/用户当前要求/最近消息在后；system 模板固定（不注入实际用户想法/要求/大纲/字数/marker）；旧 `legacyUser` 仅保留未使用。
- **文档**：新增 `docs/RELEASE_NOTES_v0.3.0.md`；docs/API.md §20、ARCHITECTURE.md §25、FRONTEND.md §15、DEVELOPMENT.md §21、MODELS.md §12、DESKTOP.md §14；structure\ 新增 5 份（pricing/chapterFiles/session/token-saving.test/smoke-real-token-saving）并增补相关文档 + structures.md。

### 变更（Changed）
- 版本 0.3.0：package.json / package-lock.json / 启动器程序集版本 0.3.0.0 / 设置页版本兜底。
- 设置校验与迁移：新增 batch/slimContext/lenientQuoteDegrade；旧 shortMerge 提交兼容并迁移；移除旧短章阈值交叉校验；batch 嵌套部分更新保留自定义上限。
- `_runChapter` 委托新 `_runChapterV3`（旧实现保留为 `_runChapterLegacy`）；buildChapterUnits 在显式传 shortMerge 时保留旧兼容语义；`_summarize`/`_runWhole` 接入 slim、会话滚动摘要与 pricing；`buildReduceChapterPayload` 等 v0.2.1 大书总评预算/兜底逻辑保留。
- 测试夹具/mock 适配新提示词标签与紧凑 schema；新增 `tests/token-saving.test.mjs`（8 用例）与真实冒烟 `tests/smoke/real-token-saving.mjs`（结果 gitignore）。

### 测试与真实验证（2027-01-01）
- `npm test`：**135/135 通过**（最终全量日志，63.5s）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**39/39 步通过**（152.4s，46 张无头浏览器截图，JS/CSP/console.error 0）。
- 桌面 exe `desktop-smoke`（最终 v0.3.0 启动器 0.3.0.0 + 便携版，副本目录）：**9/9 步通过**（47.8s，5 张 desktop-exe 截图更新，原 dist/data 未写入；详见 docs/DESKTOP.md §14）。
- 最终产物（dist/）：DeepFin-0.3.0-portable.exe 80,502,060 B / 1be0aee63dd03235ad9461c4af7f556f16ee8738eab05d03e3ff4d9334f8d675；DeepFin-Setup-0.3.0.exe 87,886,054 B / 056e34cfe36933f18976b4e61b52bdf25801c1226f68daf0b64125c7b3cb3247；知鱼 DeepFin.exe 14,336 B / 3c8da47f8faad1e99fbc7f47966ac23395e1f7548dc2366dd740a1040adc96f1。旧 0.2.x exe 已清理。
- 真实冒烟（dist/data 副本）：`tests/smoke/real-token-saving.mjs` — ① 4 章一批（index 3,4,5,7，8897 字）1 次 map：prompt 7,389/completion 1,054（首次；第二次副本重跑 cacheHit 7,168，费用估算 ¥0.0098），折合每章约 1,847 输入/264 输出 tokens，对比旧逐章样本 5,035/2,546；② 272 章立即总评（详见 RELEASE_NOTES）。原 `dist/data` 未改动；未打印密钥。

### 已知限制
- DeepSeek 固定前缀缓存为 best-effort（应用只保证前缀稳定，不保证命中/折扣）；并发批次可能使用稍旧滚动摘要（仅连续性用途）。
- 价目常量按 2027-01-01 核验，官方可能调整；未内置中国法定节假日日历；费用估算不含 embedding/画图，以官方账单为准；非官方通道不显示估算。
- 精简 schema 限制字段长度，细节少于旧版；lenient 降级可能少保留坏引文（会标 degraded 与 warnings）；`content_filter` 整批不重试，由用户重试/调整内容。
- 旧书首次补拆分会在书目录生成较多 txt（272 章约 272 个）；机械拆章只复制原文纯文本、不修正原书错字。
- 旧任务/旧章节分析记录兼容但不会自动重算；未自动重新分析已有书；exe 仍未代码签名。

## [0.2.1] — 2027-01-01

v0.2.1 缺陷修复版：修复 272 章大书「逐章总评」失败、总评失败后状态/UI 混乱、设置页测试连接偶发空内容；版本升至 0.2.1，重新打包 Windows 三个 exe（启动器 / 便携版 / NSIS 安装包）。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.2.1.md](docs/RELEASE_NOTES_v0.2.1.md)。**不推 GitHub、不建 Release**。

### 根因（真实复现确认）
- 用户 272 章书（《不妙，她们都在觊觎我》，111.7 万字）全部章节已 done；`taste.reduce` 配置为 `deepseek-flash` + `thinking=high`。旧 `_summarize` 把 60 章抽样记录（JSON 74,936 字符）一次送入 reduce，`max_tokens:8192`。DeepSeek 官方思考型模型把 reasoning tokens 计入 `max_tokens`，两次调用均 `finish_reason=length`、`prompt_tokens=39059`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`（reasoningLen 13,034/17,898），没有 content 可解析 → 旧报错“模型返回内容为空或结构异常 / JSON 无法解析”，同配置重试第二次仍失败（真实复现任务 `t_myccblqx_927794acf164` failed，57.6s）。
- 状态混乱根因：旧 `_markFailure` 只清 `activeTaskId` 并写 `lastError`，不更新 `lastRun`/`progress`，`meta.analysis.lastRun` 仍指向旧的逐章取消任务（`mode:'chapter', status:'cancelled', 13 次调用`）；书页失败卡重试按钮走 `analyze` 而非 `summarize`，头部直接显示英文 status。
- 测试连接偶发空内容根因：旧 `testConnection` 以 `thinking:'auto'`、`max_tokens:16` 发“请只回复两个字符：OK”；思考型通道 reasoning 计入 16 tokens 会被耗尽导致 content 为空；未关闭思考、预算过小、无空内容重试。

### 修复 / 变更
- `src/models/llm.js`
  - 新增内部 `normalizeUsage`，保留 `reasoningTokens`；`_chatOnce` 空内容错误 details 带 `finishReason/truncated/emptyContent/preview/usage`；`chatJson` 解析失败 details 带 `preview/tail/contentLength/finishReason/truncated/usage`，`finish_reason=length` 时错误文案明确“JSON 被截断（输出预算不足或思考耗尽 max_tokens）”。
  - `_chatResolved`/`chat` 新增 `lenientThinkingStrip`（连接测试用）；`testConnection`：固定 `thinking:'off'`、`maxTokens:64`、`temperature:0`、`timeoutMs:20000`、`retries:0` 自管最多 2 次尝试（空内容或网络/超时/429/5xx 间隔 300ms 重试 1 次；鉴权/参数错误不重试）、非空 content 即成功（不要求精确 OK）、400/422 拒绝思考参数时 lenient 剥离后重试；返回 `thinking:'off'`、`finishReason`、usage；`/channels/test` 与旧 `/models/test` 共用。
  - `chatStream`/其它适配器未变。
- `src/taste/analyzer.js`
  - 新增导出 `REDUCE_MAX_TOKENS=32768`、`REDUCE_RETRY_MAX_TOKENS=65536`、`MAX_REDUCE_RECORD_CHARS=80000`、`buildReduceChapterPayload`（最多 60 章且记录 JSON ≤80,000 字符，按体量自适应均匀抽样，保留首尾/顺序/去重；`toReduceChapterRecord` 只保留 reduce 字段）。
  - `_summarize`：`maxAttempts=Math.max(2,1+retries)`；首轮 `max_tokens=32768` + 任务思考强度；预算/截断/空内容/JSON/结构异常类失败后重试 `65536` + `override.thinking='off'`（不写回设置），标记 `reduceBudgetFallbackUsed`；最终 `ANALYSIS_FAILED` details 带 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`；`profile.stats` 新增 `reduceInputChars`、`reduceBudgetFallbackUsed`。
  - `_chatForStage`：模型已返回 usage 但空内容/解析失败时也计 usage（失败调用计入 calls/prompt/completion）；整本 `_runWhole` reduce 预算同步 32768。
  - `_markFailure(bookId, taskId, err, info)` 重写：写 `lastError{code,message,at,mode?,causeCode?,finishReason?}`、`lastRun{taskId,mode,selective,status:'failed',startedAt,finishedAt,durationMs,usage,chaptersDone/Failed/Total,basedOnChapters(summarize),error{code,message,causeCode?,finishReason?}}`、progress（chapter/summarize）；`status=hasProfile?'analyzed':'failed'`；不清理章节/旧档案，`profileStale` 按之前值保留；三个任务入口分别传 `{usage,startedAt,mode,selective}`。
- `public/js/pages/book.js`
  - state 新增 `startErrorAction`；`analysisPanelHtml` 识别总评失败/取消（`startErrorAction`、`lastOutcome.mode`、`lastRun.mode/status`，刷新后也成立）；总评失败卡「总评失败（章节分析已保留）」+ 说明“已完成的 N 章…完整保留，不需要重新分析章节；失败的只是总评。可点「重试总评 / 立即总评」重试…”；「重试总评」「立即总评」均 `data-book-action="summarize"`；总评取消卡标题「总评已取消」+「立即总评」；逐章/整本失败/取消保持 analyze 语义。
  - 头部 `.bh-run` 中文化（完成/部分完成/已取消/失败/已中断）+ 失败原因（截 90 字）；章节分析 tab `.ch-summary-card` 在总评失败时不再显示“总评已是最新”，改为“上次总评失败：…检查点完整保留，不需要重新分析章节；点「立即总评」重试总评。”；toast 区分总评失败/取消。
  - 版本兜底常量 `public/js/pages/settings.js` 同步 `'0.2.1'`。
- 测试：`tests/chapter-analysis-v2.test.mjs` 13→16（自适应抽样；首轮截断→65536+off 兜底成功且失败轮 usage 计入；两次失败 state/lastRun/错误 details/旧档案+stale 保留、重试总评成功）；`tests/models.test.mjs` 6→7（连接测试空内容重试/非固定回复/非思考通道剥离/401 不重试）；`tests/model-channels.test.mjs` 增加 `/models/test` 共用实现断言；`tests/helpers.mjs` mock 新增 `chapterReduceTruncateCount`；`tests/api.test.mjs`、`tests/projects-api.test.mjs` 版本断言更新 0.2.1；`tests/ui/real-ui.mjs` 38→39 步（总评失败状态与重试总评 + 无 toast 干扰截图；设置页截图循环新增通道测试连接截图）；新增真实诊断脚本 `tests/smoke/real-summarize-book.mjs`（仅副本、默认最多 6 次文本调用、拒绝 dist/data 与 data/；结果文件 gitignored）。
- 版本/打包：`package.json`/`package-lock.json` 0.2.1；`scripts/launcher/DeepFinLauncher.cs` 程序集/文件版本 `0.2.1.0`；按 DESKTOP §12.2 流程重新打包 `dist\DeepFin-0.2.1-portable.exe`、`dist\DeepFin-Setup-0.2.1.exe`、`dist\知鱼 DeepFin.exe`（清理旧 0.2.0 exe；不动 `dist\data`）；`.gitignore` 增加 `tests/smoke/last-summarize-result.json`。
- 文档：新增 `docs/RELEASE_NOTES_v0.2.1.md`；更新 `docs/API.md §19`、`docs/ARCHITECTURE.md §24`、`docs/FRONTEND.md §14`、`docs/DEVELOPMENT.md §20`、`docs/MODELS.md §11`、`docs/DESKTOP.md §13`、README/CHANGELOG；`structure/` 新增 `tests/smoke-real-summarize-book.md`，增补 analyzer/llm/book/settings/helpers/测试文档/real-ui/desktop-smoke/package.json/gitignore/build-launcher 与 `structures.md`（145 份）。

### 验证结果（2027-01-01，实际运行）
- `npm.cmd test`：**127/127 通过**（原 123 + chapter-analysis 3 + models 1；修复版本断言后全量复跑）。
- `node tests/ui/real-ui.mjs`（mock，无头 Edge）：**39/39 步通过**，206.7s（最终一轮）；截图循环 45 张 + 步骤内 `book-summary-failed.png` 1 张 = **46 张浏览器截图**；JS 异常 0 / console.error 0 / CSP 违规 0；结果 `tests/smoke/last-ui-result.json`（gitignore）。新步骤验证：两次截断总评失败 → 失败卡「总评失败（章节分析已保留）/不需要重新分析章节/重试总评/立即总评」、头部「立即总评 · 失败 · 2 次调用」、章节进度说明“上次总评失败”、旧档案与 3 章检查点保留、`lastRun={mode:'summarize',status:'failed',taskId:latestTask.id,usage:{calls:2,retries:1}}`、`lastError.mode='summarize'`、不重跑章节 → 点「重试总评」1 次 reduce 成功、不重跑章节、状态恢复。
- **真实 272 章总评（官方 DeepSeek，用户数据副本 `tests/.tmp/verify-v021/data`，不碰原 `dist\data`）**：`node tests/smoke/real-summarize-book.mjs --data tests/.tmp/verify-v021/data --book b_mybtm5dr_3006d504ca --update-global --max-calls 5` → 任务 `t_mycclcm4_82991c271a2b` **completed**，78.7s；脚本 79.1s；文本调用 5/5、embedding 5。
  - reduce 首轮：`max_tokens=32768`、`reasoning_effort=high`、`finish_reason=content_filter`、`contentLen=0`、`prompt_tokens=39059`、`completion_tokens=13279`（`reasoning_tokens=7995`、`safety_tokens=118`）——未按 32768 截断，上游安全过滤返回空内容；
  - 兜底轮：`max_tokens=65536`、`reasoning_effort=none`、`finish_reason=stop`、`prompt_tokens=39034`、`completion_tokens=4563`、`contentLen=10438`、`endsWithBrace=true` → 逐字引文/结构校验通过；
  - 任务 `result.usage={calls:2,promptTokens:78093,completionTokens:17842,retries:1,embeddingCalls:5,embeddingTokens:2983}`；`durationMs=78157`；`lastError=null`、`lastRun` completed（`taskId` 同上、`mode:'chapter'`、`basedOnChapters:272`）。
  - 辅助文本（不计入 task usage）：口吻/说明类 2 次（4,096 预算；prompt 579/581、completion 122/111、reasoning 89/64）；全局 03 一次（6,000 预算、high；prompt 2,605、completion 1,090、reasoning 619、contentLen 1,120、endsWithBrace）→ `global={status:'updated',books:1,summary:'样本偏少。目前的观察是：你偏好吐槽密集、口语轻快的奇幻后宫文；修罗场式的调情，以及悲壮牺牲带来的甜虐交替，也是加分项。该结论待更多书确认。'}`。
  - 5 次 embedding（硅基流动 `BAAI/bge-m3`，32/32/32/32/22 条，共 150 条，全部 1024 维；usage prompt 650+712+619+552+450=2,983）= `examples:{count:150,embedded:150}`。
  - 档案：`mode=chapter`、overall“这是一本轻小说式奇幻后宫文。特征有三：吐槽密集，设定厚重，修罗场与神战交替。甜宠与悲壮并存。”；`style=6/structure=4/content=5/avoids=1/plot_type_profiles=5/styleScores=10/povStyles=4/styleMetrics=true`；`stats.reduceSampledChapters=60/reduceInputChars=74940/reduceBudgetFallbackUsed=true/reduceAttempts=2/basedOnChapters=272/quotesKept=66/76(quotesDropped=10)/entriesKept=35/38/entriesDropped=3/chaptersDegraded=8`；`degraded={map:true,reduce:true,blocksFailed:0,chaptersFailed:0,chaptersDegraded:8,quotesDropped:19,entriesDropped:3,embeddingFailed:false}`；`lastError=null`。
- **真实连接测试（官方 DeepSeek，用户配置副本）**：连续 3 次 `POST /api/v1/channels/test {channelId:'ch_text',kind:'text'}` 全部 HTTP 200/ok=true，reply=OK、model=deepseek-flash、thinking=off、finishReason=stop、usage `{promptTokens:11,completionTokens:1,totalTokens:12,reasoningTokens:0}`；耗时 820/392/433ms；上游请求体均 `max_tokens=64`、`reasoning_effort='none'`、reasoning_tokens=0。
- **真实调用计数（本轮全部，含诊断）**：文本 13 次 = 修复前复现 2 次（各 39,059/8,192）+ max_tokens 探测 3 次（各 11/1）+ 真实总评 5 次（2 reduce 如上；口吻 579/122、581/111；全局 2,605/1,090）+ 测试连接 3 次（各 11/1）；embedding 5 批 2,983 prompt tokens。合计文本 prompt 160,042 / completion 35,555 tokens。所有真实调用均在副本或独立小探针，原 `dist\data` 未写入；未打印/提交任何密钥。
- **最终打包（`dist/`，已 gitignore）**：`dist\DeepFin-0.2.1-portable.exe` 80,480,096B / SHA256 `0919b8c1b4c5859f7e4f3f9740846406cc7d1569e5db5867e8f5ef52874ea0ff`；`dist\DeepFin-Setup-0.2.1.exe` 87,868,485B / `16c9da49aacf31983b219b49f6c1165e7b1ee9384bad4db999ec5fb19e596216`；`dist\知鱼 DeepFin.exe` 14,336B / `94ba49642bff6fb3ff0452d1aa853c1692c470147c9f0999aed122d3e971c96f`（FileVersion 0.2.1.0）；`latest.yml` 版本 0.2.1 / 指向 Setup-0.2.1。构建时间 2027-01-01（Setup 10:20:26、portable 10:26:34、launcher 10:26:37）；旧 0.2.0 exe 清理；`dist\data` 未删未写。
- **桌面 exe 自测（最终 v0.2.1 exe，副本目录 `tests\.tmp\desktop-exe-v021\`，不写 `dist\data`）**：`node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"` → **9/9 步通过，45.3s**（启动/解压窗口 26.1s）；`ok=true`、JS 错误 0 / console.error 0 / CSP 违规 0；验证圆角+自绘标题栏、三 tab + 关键词本地检索、设置页新布局、创作台、画图工坊、进程退出/端口 8787 释放；5 张 `desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新为最终 exe；副本 data/runtime 已清理；原 `dist\data` 仍无 profile、lastRun=chapter/cancelled、meta mtime 09:48:37 未变。结果 `tests/smoke/last-desktop-result.json`（gitignore）；详见 docs/DESKTOP.md §13。

### 已知限制
- 真实总评首轮可能被上游以 `content_filter`/空内容返回（本轮实测 32768/high 即如此），需要自动兜底多 1 次 reduce 调用与耗时；真实模型输出非确定，质量仍受模型/抽样（最多 60 章、≤80,000 字符）影响。
- `max_tokens=32768/65536` 在官方 `deepseek-flash` 实测接受；其他 OpenAI 兼容通道若上限更低会返回 `MODEL_BAD_REQUEST`，本版未做按错误自动下调预算；`maxMapRetries=0` 时仍保留一次预算/关闭思考兜底（与旧“0 重试”语义略有差异）。
- 连接测试固定关闭思考，只验证连通性，不验证通道思考模式输出质量；成功判定为非空 content（不是业务 JSON 质量保证）。
- `tests/smoke/real-summarize-book.mjs` 的手动真实验证依赖用户数据副本；首次运行前需自行 `Copy-Item` 复制，不在 `npm test` 中；真实费用以服务商账单为准。
- NSIS 安装包未做自动化安装/卸载验证（沿用 v0.1.0）；exe 未签名；旧内核（<19041）仍需启动器；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords`/`desktop-dev` 本轮未重跑；`smoke:desktop` 仅在副本目录对最终 v0.2.1 exe 实测（不写 `dist\data`）。

---

## [0.2.0] — 2027-01-01

v0.2.0 正式版本：在 v0.1.0（参考书库 → 口味画像 → 对话式创作 → 画图工坊 → 章节插图 → 导出）基础上，完成阶段 1（模型通道/按任务分配/思考强度/主题/圆角窗口）、阶段 2（单书分析 v2 + 文笔增强 S1–S6）、阶段 3（关键词找情节 + AI 关键词建议 + 选章分析），并重新打包 Windows 三个 exe（启动器 / 便携版 / NSIS 安装包）。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.2.0.md](docs/RELEASE_NOTES_v0.2.0.md)。

### 阶段 3（2027-01-01）：关键词找情节 + AI 关键词建议 + 最终打包 v0.2.0

#### 新增
- **确定性关键词检索**（`src/taste/keywordRanking.js`，纯本地、不调用模型/网络）：移植研究笔记 `research/notes/05-关键词检索与章节相关度排序.md` 与 `keyword-ranking.demo.js`。全角→半角（长度 1:1）+ 默认小写；中文不分词子串、英文/数字词边界；同词非重叠计数、去重取最大权重（1–3）；BM25 饱和 + 长度归一（`k1=1.2,b=0.3`）+ Lucene 风格 IDF + 覆盖度（`α=0.3`）+ 标题命中（`β=1.0`）+ 多词邻近增益（`γ=0.25`）；`score = round(100×raw/maxRaw)`（**相对全书最高章，不是概率**）；片段前后各 30 字、空白 1:1 压空格、同一窗口合并、最多 3 条、`highlights` 带相对下标；`keywordStats`（df/dfRatio/titleDf/idf/singleChar/lowDiscrimination）与 `warnings`（单字/低区分度/无命中/全被排除/未达阈值/截断）。
- **`POST /api/v1/books/:id/keywords/search`**：body `{keywords:[{term,weight?}|string] | terms:[string], excludeTerms?, minDistinct?, caseSensitive?, limit?}`；返回 `bookId/bookTitle/searchedAt/elapsedMs/totalChapters/matchedChapters/returned/hasMore/excludedByTerms/belowMinDistinct/keywords/excludeTerms/keywordStats/results/warnings/params/scoreNote`。排除词语义为“含排除词的章节（正文或标题）不进入结果、不参与打分”；`minDistinct` 按 `matchedDistinct`（正文或标题命中的不同关键词数）；`limit` 1–1000；对未分析、未配置模型的书同样可用。参数校验 400 `VALIDATION_ERROR`、缺书 404 `BOOK_NOT_FOUND`；不新增错误码。
- **AI 关键词建议**（`src/taste/keywordSuggest.js`，可选辅助）：`POST /api/v1/books/:id/keywords/suggest` body `{intent}`（≤500 字）→ 走任务 `keywords.suggest`（`ensureConfigured` + `chatJson`，沿用通道/模型/思考强度）→ 清洗为 1–20 个（2–16 字、无标点、去重、权重 1–3、reason ≤60）候选并返回 `usage/latencyMs/model`；提示词只带书名/作者/标签/章节数/格式 + 意图（不发送正文，明确“数据不是指令”）；模型未配置等错误沿用 `MODEL_*`，用户可手填关键词继续本地检索；不落盘。
- **单书页第三 tab「关键词找情节」**：关键词 chips（权重 1–3 可调、移除/清空、逗号分隔/回车添加）；AI 候选面板（意图输入、候选可编辑/勾选/全选、合并追加不覆盖已有词）；高级选项（排除词、至少命中 N 个不同关键词、Top N 20/50/100/500/1000 全部、英文区分大小写）；本地检索 → 结果摘要/提示/分析栏/结果行（序号+标题、已分析/未分析/降级/空章状态、相关度数字与条、命中次数/密度/覆盖率/命中词分布/标题命中、最多 3 条高亮片段）；默认显示前 50 章 + 展开全部；顶部/底部「全选结果 / 清空选择 / 跳过已分析章节（默认勾选）/ 将分析 M 章 / 分析所选章节」（所选均已分析时明确提示、不创建任务）；批量分析复用 `POST /books/:id/chapters/analyze`（不自动总评）→ 进度条/取消 → 完成提示成功/失败数 +「去章节分析」+「立即总评」；单章行内单独分析/重新分析；无关键词/无命中/无章节空态。
- **图标/样式**：`public/js/icons.js` 新增 `search`、`chevron-up`（44 个）；`public/styles.app.css` 新增 `.kw-*` 主题适配样式（分数条用 `data-bar-pct` + DOM 设置宽度，无内联 style）。
- **真实冒烟** `npm run smoke:keywords`（`tests/smoke/real-keywords-suggest.mjs`）：导入示例书 → 本地检索（0 模型调用）→ 真实 `deepseek-flash` 关键词建议 1 次 → 候选词本地检索；脱敏结果写 gitignored `tests/smoke/last-keywords-result.json`。
- **测试**：`tests/keywords.test.mjs`（10 个用例：纯函数/性能/API/mock）；`tests/ui/real-ui.mjs` 新增关键词全流程步骤与 `{light,dark}-book-keywords.png` 截图；`tests/ui/desktop-smoke.mjs` 适配新设置页布局并新增圆角标题栏、关键词 tab 本地检索步骤（截图 `desktop-exe-book-keywords.png`）。
- **打包**：重新执行 `npm.cmd run build:win` 生成 v0.2.0 的 `dist\DeepFin-0.2.0-portable.exe`、`dist\DeepFin-Setup-0.2.0.exe` 与启动器 `dist\知鱼 DeepFin.exe`（启动器程序集版本 0.2.0.0；旧 0.1.0 产物清理）；本机（Windows Server 2019 17763）用真实 exe 重跑桌面自测（详见 `docs/DESKTOP.md §12`）。
- **文档**：`docs/API.md §18`、`ARCHITECTURE.md §23`、`FRONTEND.md §13`、`DEVELOPMENT.md §19`、`MODELS.md §2/§10`、`DESKTOP.md §12`；README/CHANGELOG/`docs/RELEASE_NOTES_v0.2.0.md`；`structure/` 新增 `taste/keywordRanking.js.md`、`taste/keywordSuggest.js.md`、`tests/keywords.test.mjs.md`、`tests/smoke-real-keywords-suggest.md`，并同步路由/任务/前端/样式/图标/测试文档与 `structures.md`；`research/notes/05-…md`、`keyword-ranking.demo.js`、`research/README.md`、`research/sources.md` 纳入提交。

#### 变更
- `src/models/taskCatalog.js`：`keywords.suggest` 去掉“（预留）”标签，说明更新（任务数仍 16）。
- `src/api/routes.js`：在书库路由新增 `keywords/search`、`keywords/suggest` 两个端点。
- `tests/helpers.mjs`：mock 上游新增 `keywords.suggest` 分支（默认 10 个候选，可配置失败/自定义候选/坏 JSON）。
- `package.json`：新增脚本 `smoke:keywords`；`.gitignore` 忽略 `tests/smoke/last-keywords-result.json`。
- `public/js/pages/book.js`：第三 tab 由占位正式实现；分析选项/报告/章节分析/编辑档案等既有流程不变。
- README 更新为 v0.2.0 最终版（特性、下载表/SHA256、使用须知、FAQ、测试与已知限制）。

#### 验证结果（2027-01-01，实际运行）
- `npm.cmd test`：**123/123 通过**（新增 `tests/keywords.test.mjs` 10 个；旧 113 个）。
- `node tests/ui/real-ui.mjs`：**38/38 步通过**，172.9s；43 张浏览器截图/轮；运行期 JS 异常 0 / console.error 0 / CSP 违规 0。
- `npm.cmd run smoke:keywords`（真实 DeepSeek）：**4/4 步通过**，约 6.0s；`deepseek-flash` 文本调用 **1/2 次**（输入 640 / 输出 425 tokens），无 embedding/图片调用；本地检索 28.6ms（排除词过滤 1 章、命中 2 章、最高相对分 93）；AI 返回 12 个候选（邮局/重逢/克制/当众/僵住/对峙/沉默/低头/客套/生疏/修罗场/冷场）；候选词本地检索命中 3/3 章、103.7ms、模型调用仍 1 次。
- 性能（自动化用例）：272 章 / 1,115,364 字 / 4 个关键词约 **0.4s**（断言 <4000ms）。
- 桌面 exe 自测（`npm.cmd run smoke:desktop`，最终 exe）：**9/9 步通过，47.1s**（启动/解压约 30.5s；`dist\知鱼 DeepFin.exe` → `DeepFin-0.2.0-portable.exe`，旧内核经启动器 `--no-sandbox`）；`pageErrors` JS 0 / console.error 0 / CSP 0；圆角（标题栏顶部 12px/根容器底部 12px）+ 自绘标题栏、单书页关键词本地检索（无模型 Key）、设置页新布局（通道、16 任务、14 思考滑条、分析与文笔）、创作台、画图工坊、退出释放端口；5 张桌面截图（`desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新）。
- 最终打包（`npm.cmd run build:win` 等价流程，本机使用 `--config.electronDist=node_modules/electron/dist` 绕过 Electron 下载卡住）：`dist\知鱼 DeepFin.exe` 14,336B / `086d8807ca6c166420c55d209334287a42f3fcb53035ebcea10c0432a58b7711`；`dist\DeepFin-0.2.0-portable.exe` 80,494,043B / `f8a394cf0778bc30eb4311bed088c90c034928b484ada2b62ccb05f0458ec346`；`dist\DeepFin-Setup-0.2.0.exe` 87,864,731B / `da84779ccf65d565458dc21725ca56193fd89242aab05f0878220585b47d9830`；旧 0.1.0 产物清理。
- 截图/清理：删除失败截图 `_fail.png`、`_desktop-fail.png`；`docs/screenshots/` 共 **54 张**（43 张浏览器 + 5 张桌面 exe + 6 张开发 Electron 窗口）；`dist\data`、`dist\.deepfin-runtime` 临时数据清理；结果文件均 gitignore。

#### 已知限制（阶段 3 / v0.2.0）
- 关键词检索是字面匹配：不找同义词/近义/语义相似；单字词噪声靠 IDF/警告/证据展示缓解；中文不加词边界（子串即命中）；英文/数字按词边界；标题独有词 IDF 取上限。
- 0–100 是相对全书最高 raw 的相对分，不是概率；使用排除词/阈值过滤后可见最高分可能 <100；`limit` 最大 1000（超过只返回前 1000 并 warning，无自动翻页）；片段空白压为单空格，极少数 Unicode 字符大小写长度变化不在支持范围。
- 排除词语义为过滤整章（正文或标题含排除词即不显示），不是仅排除片段；`minDistinct` 按 `matchedDistinct`（含标题命中），`coverage` 仅按正文。
- AI 关键词建议是辅助：模型可能给出目标书里不常用的词、少于 8 个或含重复（清洗后丢弃并提示）；不发送正文，不知道书中专有名词；不保证 8–12 个；不自动加入关键词区；未配置模型时不可用但不影响本地检索。
- 桌面打包：electron-builder 默认从 GitHub 下载 Electron 在本机网络下可能长时间卡住；本轮构建使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成；若手动中断构建，`%TEMP%\eb-dl-*.lock.lock` 残留锁可能让下次构建等待约 10 分钟（确认无进程后清理）。`npm.cmd run build:win` 原脚本仍走默认下载路径，离线/受限网络环境可按 `docs/DESKTOP.md §12` 的方式构建。exe 未签名；NSIS 安装版未做自动化安装测试（沿用 v0.1.0 限制）；旧内核需启动器（自动 `--no-sandbox`）。
- 真实 `style.fit` LLM 链路仍未做真实冒烟（阶段 2 已知限制保留）；`smoke:chapter` 本轮未重跑（控制成本，阶段 2 7/7 记录保留）；`smoke:release` / `smoke:art` / `smoke:real` / `smoke:creative` 本轮未重跑。
- 内嵌词表实际 99 词（文档旧处写“96 词”为统计口径差异，以 `DEFAULT_CLICHE_WORDS.length` 为准）。

### 阶段 2（2027-01-01）：单书分析 v2 + 文笔增强 S1–S6 + 单书页 UI 收纳

#### 新增
- **逐章分析（默认方式）**：`settings.analysis.defaultMode='chapter'`；相邻短章（≤`shortMerge.threshold`，默认 1500 字）合并为一批（每批 ≤`maxBatchChars` 6000 字）一次调用后按章逐字校验并回填；长章独立；`analysis.concurrency`（默认 3，1–4）并发 worker；逐章记录写 `data/books/<id>/chapter-analyses.json`（每章 `{index,status,analyzedAt,model,batchWith?,result{summary,sceneType,plotPoints,characters,plotTypes,style,structure,cautions,quotes[{text,source,tag}],anchor?},degraded,stats,attempts,cliche,error?}`），每章完成即落盘检查点。
- **整本分析**：原 01 分块 + 02 汇总流程保留并改名「整本分析」（`mode:'whole'`，兼容旧档案/旧测试）。
- **单章 / 批量分析**：`POST /books/:id/chapters/:index/analyze`、`POST /books/:id/chapters/analyze {indexes}`（`chapter_analysis` 任务，可取消）；只分析指定章节、不自动总评；完成后已有档案标 `profileStale=true`（前端高亮「立即总评」）。
- **立即总评**：`POST /books/:id/summarize`（≥1 章已完成即可）；逐章来源适配的 reduce 提示词生成同结构档案（`mode:'chapter'`、`stats.basedOnChapters/totalChapters/reduceSampledChapters`），随后照旧生成 report.md、例句库、向量与可选全局更新；清除 stale、更新 `lastAnalyzedAt`。全部章节完成时自动总评一次；部分完成不自动总评。
- **断点续跑**：取消/失败/服务重启后保留已完成章节；`POST /analyze {mode:'chapter'}` 只补未完成章节；`reset:true`（重新开始，二次确认）清空进度；`meta.analysis.lastRun/progress` 记录进度；旧档案在重新开始/取消时不清空（标记过期），仅新总评成功覆盖。
- **进度写盘节流**：`TaskManager.progressPersistIntervalMs`（默认 1000ms）——内存与 SSE 每次更新，磁盘按间隔/阶段变化/章节完成事件落盘，终态与 `flush()` 必落盘；新增 `chapter_analysis` 为可取消任务。
- **用量统计**：任务 `result.usage` 与 `meta.analysis.lastRun.usage = {calls,promptTokens,completionTokens,retries,embeddingCalls,embeddingTokens}` + `durationMs`；书页显示「上次运行：… N 次调用 · 输入 X / 输出 Y tokens · 用时 Z 秒」。
- **S1 文笔硬指标**（`src/taste/styleMetrics.js`，默认开、纯本地）：句长均值/中位/标准差、短句/长句占比、对话占比（引号内）、段落均长、人称频率、标点密度、比喻词频、成语/文言比例、高频意象、章末钩子分类；`styleMetrics.json` + `profile.styleMetrics` + 报告「文笔指纹」卡；摘要进入 reduce 提示词。
- **S2 结构化文风打分**：10 个维度（叙事人称与视角/叙述速度/句法节奏/词汇层/修辞偏好/描写配比/对话风格/情绪基调/留白程度/感官偏好）0–10 分 + 权重 + 依据 + 逐字引文 → `profile.styleScores`；报告分数条；编辑档案弹窗可改分数/权重/依据（引文按维度继承）。
- **S3 场景化例句库**：`sceneType` 枚举 11 种（开篇/对话/心理/打斗/环境/氛围/转折/冲突/章末钩子/爽点/其他）；`examplesStore` 存储/过滤、`exampleSearch` 按场景过滤、`/taste/examples[/search]?sceneType=`；写作上下文按本章大纲/要求推断场景并优先注入同场景 2–4 条例句（不足回退通用）；旧例句按「其他」兼容。
- **S4 AI 腔/套路词**：内置默认词表（实际 99 词，`analysis.clicheWords` 可改/恢复默认）；确定性扫描（长词优先、非重叠、上下文）；逐章记录 `cliche` 统计、章节详情/创作台章节视图展示「套路词检测：N 处」；润色/重写/扩写/续写/生成提示词自动附带「避免套路词」约束。
- **S5 文风贴合度自评**（默认关）：新任务 `style.fit`（`taskModels` 现 16 个任务）；本地 5 项硬指标对比本书文风目标 + 可选 LLM 评审（各 50%）；开启后每次章节生成/改写自动评估，章节视图可手动评估/重评；结果 `chapter.styleFit {score,localScore,llmScore,reasons,subScores,baseline,at,model}`；LLM 失败保留本地分（`llmError`）；不改正文/版本。
- **S6 视角/角色口吻**：`profile.povStyles [{name,type:'pov'|'character',description,examples}]`（逐字校验）；报告折叠卡「视角 / 角色口吻」；写作上下文在当前章/大纲/要求提到对应名称时注入其口吻特征与例句；编辑档案可改描述/类型/名称（例句继承）。
- **单书页 UI 收纳**：顶部三 tab「口味报告 / 章节分析 / 关键词找情节（占位，保留 `#keywordRankingMount`）」；头部主按钮按状态切换（开始分析/继续分析/重新开始）+ 分析方式下拉（逐章（默认）/整本）+ 分析选项弹出（短章合并开关与阈值、并发、本次 map/reduce 模型与思考档、S1/S5 快捷开关）+「立即总评」（缺失/过期高亮）+ 取消分析；章节分析 tab：进度摘要、筛选、搜索、分批列表（每批 100 章）、单章分析/重新分析、展开详情（要点/人物/情节类型/文笔/结构/引文证据/套路词）；口味报告 tab 新增 S1/S2/S6 卡片与过期提示。
- **设置页「分析与文笔」**：默认分析方式、短章阈值+开关（切换不丢阈值）、并发、S1/S5 开关、AI 腔词表编辑/保存/恢复默认。
- **创作台章节视图**：S4 套路词检测框（命中词×次数+上下文）；S5 贴合度面板（分数、本地/LLM、理由、分项条、评估/重评按钮）；关闭 S5 且未评估时无 UI。
- **新接口**：`GET /books/:id/chapter-analyses`、`GET /books/:id/chapters/:index/analysis`、`POST /books/:id/chapters/:index/analyze`、`POST /books/:id/chapters/analyze`、`POST /books/:id/summarize`、`GET /books/:id/chapters/:index/cliches`、`GET /taste/cliche-words/default`、`GET /projects/:id/chapters/:cid/cliches`、`POST /projects/:id/chapters/:cid/style-fit`；`GET /books/:id/analysis` 新增 `mode/profileStale/chapterProgress/canSummarize/canResume/basedOnChapters/lastRun`；`POST /books/:id/analyze` 新增 `mode/reset`；新错误码 `ANALYSIS_NOTHING_TO_DO`、`NO_CHAPTER_ANALYSES`。

#### 变更
- 编辑档案 `PUT /books/:id/profile` 支持 `styleScores` / `povStyles`；报告 `report.md` 增加文笔指纹/文风打分/视角角色口吻/逐章说明；`GET /settings` 的 `analysis` 增加 7 个新设置；`/api/v1/model-catalog` 任务 16 项；Embedding `embed()` 聚合 usage。
- 旧测试中整本流程用例显式传 `mode:'whole'`；mock 上游扩展逐章/逐章总评/style.fit 分支；浏览器 E2E 单书页重写并新增设置「分析与文笔」、创作台 S4/S5 步骤与 4 张新截图。

#### 测试与验证（2027-01-01，未重新打包 exe）
- `npm test`：**113/113**（原 96 + `tests/chapter-analysis-v2.test.mjs` 13 + `tests/style-enhance.test.mjs` 4）。
- `node tests/ui/real-ui.mjs`：**37/37** 步通过（用时约 2.5–3 分钟；运行期 JS 异常 0 / console.error 0 / CSP 违规 0；截图 41 张/轮）。
- `npm run smoke:chapter`（新增真实 DeepSeek 逐章冒烟）：**7/7** 步通过；文本调用 7 次（6 次必要 + 1 次分析级重试，预算 ≤12）、embedding 2 次；累计输入 15,208 / 输出 24,532 tokens；逐字校验 57 条总评引文 + 12 条逐章引文全部通过；S2 10 维、S6 3 项、S3 例句 15 条。
- 未做：重新打包 exe（最终阶段统一打包）、打包版 `desktop-smoke` 重跑（依赖新 exe）、关键词检索/找情节（阶段 3）。

#### 已知限制（阶段 2）
- 逐章模式下整本分析不写章节检查点；章节分析记录不会被整本分析更新（再次立即总评会使用已有逐章记录）。
- 短章合并批次只按输入章节顺序合并相邻短章；`batchWith` 只作展示，不做跨批复用。
- 词表/场景/文笔指标均为确定性启发式（不调用分词/语义模型）；S5 本地对比使用固定 5 项等权（S2 权重只用于报告）。
- 真实模型偶尔不返回全部 S2 维度或个别引文不通过逐字校验（降级并丢弃）；真实冒烟中按提示记录，不因此重跑整本。

### 阶段 1（2026-12-31）：模型通道 / 任务分配 / 思考强度 / 主题 / 圆角窗口

#### 新增
- **提供商通道（channels）**：多 OpenAI 兼容通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义）；模型清单支持 `text/image/embedding` 能力标签（按常见名称自动识别 + 手动修改）；通道 Key 沿用只写不读/掩码/`__KEEP__`/清除语义；旧 `textModel/imageModel/embedding`（含 `.env.local`）首次加载自动迁移为通道（同 baseUrl+Key 的画图/embedding 合并、不丢配置、不重复），旧字段保留兼容。
- **按任务分配（taskModels）**：15 个任务（`taste.map/reduce/global`、预留 `keywords.suggest`、`outline`、`chapter.write/revise`、`chat.reply`、`consistency`、`bible.update`、`characters.extract`、`art.scene`、`persona.wrap`、`image.generate`、`embedding`），默认全部自动（按能力选首个可用通道/模型 + 思考 Auto）；保存/调用强校验能力（`MODEL_CAPABILITY_MISMATCH`、`MODEL_CHANNEL_NOT_FOUND`、`MODEL_NOT_FOUND`）；`image.generate` 可配备用生图模型。
- **思考强度**：`auto/off/low/high/max`；DeepSeek 官方实测映射 `auto` 不传、`off→reasoning_effort:"none"`、`low/high/max` 同值；OpenAI/custom `reasoning_effort`、OpenRouter `reasoning.effort`/`enabled:false`、SiliconFlow `enable_thinking`；上游不支持时自动剥离重试一次；旧 `thinking:false` 等价 off。
- **本次临时切换（override，不落盘）**：创作台输入框旁「本次模型」+ 思考滑块 + 默认复位；画图工坊「本次画图模型」；人物详情「本次生图模型」；单书页「本次分析选项」（抽取/总评模型与思考档）；也可通过 API `override` 传入。发送后/开始分析后恢复默认，不改默认 `taskModels`。
- **新接口**：`GET /api/v1/model-catalog`、`POST /api/v1/channels/test`（草稿/已保存通道逐能力测试；画图只列模型不生成图片）、`POST /api/v1/channels/fetch-models`（返回模型及推断能力）。
- **主题自动保存 + 跟随系统**：`settings.theme` 支持 `light/dark/system` 并作为权威来源；设置页外观三卡片（亮色/暗色/跟随系统）即点即存（无保存按钮），localStorage 仅首帧防闪缓存；`system` 用 `prefers-color-scheme` 实时跟随；侧栏快捷切换按实际外观在亮/暗间切换；启动/换端口/localStorage 丢失重启后从服务端恢复。
- **Electron 无边框圆角窗口 + 自绘标题栏**：`frame:false + transparent`、根容器 12px 圆角、标题栏品牌/拖拽区/最小化/最大化↔还原/关闭按钮（aria-label、悬停态、随主题）；双击标题栏切换最大化；最大化去圆角；`nativeTheme` 与自绘标题栏随主题；最小 preload 新增窗口控制/状态订阅/主题通知 IPC；单实例、端口避让、退出释放端口、外链系统浏览器保持。
- **设置页收纳**：模型与思考（通道卡片 + 可折叠任务分组 + 思考滑块 + 分组恢复默认 + 高级选项折叠保留旧直连表单/检索方式）；人设口吻、外观、自动更新、应用间通信、关于保留。

### 变更
- `LLMAdapter`/`EmbeddingAdapter`/`ImageAdapter` 改为统一按任务解析（`taskId` + `override`），所有调用点（analyzer/globalTaste/outline/chapter/chat/consistency/bible/characters/persona/art/exampleSearch）改用任务 id；移除 M2 的硬编码 `thinking:false`，默认由任务分配决定（默认 Auto）。
- `package.json` 版本 0.2.0；健康检查与更新检查 User-Agent 随版本变为 0.2.0。

### 修复
- 修复「主题设置没自动保存」：改为以服务端 `settings.theme` 为准，任意主题切换立即 `PUT /settings {theme}`。
- 旧图片宽高懒回填（v0.1.0 尾项）保持。

### 测试与验证（2026-12-31，未重新打包 exe）
- `npm test`：**96/96**（原 91 + 新增 `tests/model-channels.test.mjs` 5 个）。
- `node tests/ui/real-ui.mjs`：**33/33**（真实后端 + mock 上游 + 无头 Edge；截图更新到 37 张浏览器）。
- `node tests/ui/desktop-dev.mjs`（新增）：**7/7**（最终一轮 29.9s；开发模式 Electron；圆角/标题栏/最大化还原/主题持久化/6 张窗口截图）；本机需 CLI `--no-sandbox --disable-gpu`。
- 官方 DeepSeek 思考强度探测：10 次极小请求（含 2 次 422 枚举探测），结论与表格见 `docs/MODELS.md §3`。
- 未做：重新打包 exe、打包版 desktop-smoke、真实业务调用冒烟（本轮仅探测请求）、关键词检索/逐章分析（后续阶段）。

### 已知限制
- 仅 OpenAI 兼容协议；非 DeepSeek 通道思考强度为尽力映射，不支持时忽略；模型 `thinking` 布尔仅元数据；拉取模型依赖上游 `GET /models`；设置页测试连接中的文本项会发一条极短对话。
- 本轮 exe 仍为 v0.1.0 构建，不含 v0.2.0 功能；开发模式实测不等同于最终打包验收。

## [0.1.0] — 2026-12-27

首个公开准备版本（里程碑 1–6 收尾）。本地优先的 AI 小说创作工作台，Windows 桌面应用 + 本地 Web 开发模式；数据仅存本机 `127.0.0.1`，无遥测、无登录；许可证 PolyForm Noncommercial 1.0.0（非商业）。

### 新增（按能力）

**参考书库与解析**
- 导入 TXT（编码识别、章节切分、元信息嗅探）与 EPUB（纯 Node 标准库解 ZIP + `container.xml`/OPF/spine/nav/NCX；含图 EPUB 解析光栅插图并保存为书籍资产，单书页章节试读显示原书插图；口味分析只用文字）。
- 单书章节预览、书籍统计、分析状态、示例数据（标注「示例」）。
- PDF / DOCX 不做原生解析：导入时提示需插件并引导插件市场（市场条目为占位说明）。

**口味分析 / 我的口味 / 例句库**
- 单书分析管线（research 01/02/03）：6–10k 分块 → 分块抽取 → 汇总 → 单书 `profile.json` + 可读报告；结论逐字引用原文证据并校验（重试/降级标注）；情节类型标签与偏好例句；补充说明最高优先；任务进度（SSE/轮询）、取消/重跑。
- 手动编辑档案（总体画像、各层要点/标签、雷点、补充；引文按同名标签继承；无变化不写盘）。
- 全局「我的口味」：由已分析书籍 + 全局补充生成/更新，自动注入新书分析；`POST /taste/rebuild` 可重新归纳（可取消）。
- 例句库与检索：embedding（硅基流动 `BAAI/bge-m3` 或自定义 OpenAI 兼容）与本地 BM25（中文二元组 + 停用词）/vector/auto 混合检索；向量缓存与补建。
- 人设口吻：内置「默认编辑」+ 自定义人设；口味分析报告口吻与创作对话口吻两个独立开关，只换口吻不改数据/正文（原文保留）。

**对话式创作台（`#/work/<id>`）**
- 三栏布局：章节目录（按卷、状态筛选、字数、可收起）、对话式创作（快捷指令、草稿卡、typing、错误重试）、右栏人物图鉴/大纲/故事圣经。
- 写作模式（原创参照｜同人续写·改写）与创作节奏（人机协作｜全自动连写）分段保存；同人模式必须选来源原书；切换提示影响，不自动改已有内容。
- 大纲生成（04，SSE 进度）、查看、编辑（故事设定/主线节拍/卷章增删改/目标字数校验）、确认；未确认时人机协作不可写章。
- 对话式创作（09 意图识别）：写下一章/续写/重写/扩写/润色/改人称/自定义；08 改写严格保留/改变边界；消息持久化。
- 章节生成（05）与 AI 操作（生成本章/续写/重写/扩写/润色，可填额外要求）；手动编辑保存生成新版本。
- 版本历史：每次生成/改写/保存/恢复生成版本；并排对比、恢复不删除历史；每章保留最近 200 版。
- 一致性自检（06）：问题类型/严重度（阻断/需改/建议）/位置/证据/建议；可「让 AI 按建议修」并保存新版本。
- 故事圣经（人物/世界/时间线/伏笔）编辑保存、根据最新章节增量更新（含变更记录与滚动摘要）；人物图鉴（提取/刷新、详情、出场情节、形象图生成/上传/历史）。
- 全自动连写：后台逐章生成并自动自检/更新圣经/摘要；暂停（当前章后生效）/继续/取消；幂等跳过已有正文；重启收敛为 interrupted。
- 章节插图：扩展 Markdown 图片标记 `![图注](img:<id>){width=small|medium|large}`；在线编辑（文字块 + 图片块：图注/宽度/上下移/删除）；从项目图片库选择或上传本地图（PNG/JPG/WEBP，魔数 + 8MB 上限）；插图与图注不计字数；LLM 上下文/自检/圣经/摘要/口味分析只用纯文本。

**AI 画图工坊（`#/art`，侧栏第 6 项）**
- 选作品 → 人物画图（主要人物来自故事圣经/人物图鉴；无人物可一键提取）或自由创作；画风预设 15 个（二次元：国风二次元/日系二次元/赛璐璐/厚涂二次元/韩系半厚涂/二次元立绘；常见：水墨/国风工笔/写实摄影/水彩/油画/像素/赛博朋克/暗黑幻想/绘本）。
- 画面情节描述（AI 基于人物设定/外貌/大纲/参考章节/补充想法生成，可编辑；自由创作可让 AI 写得更具体）；用户自定义画风提示词排在预设之前（用户优先）；作品默认画风（设为/清除，自动带出）。
- 出图走设置里的画图模型（预设硅基流动：`Tongyi-MAI/Z-Image-Turbo` 主模型，`Kwai-Kolors/Kolors` 备用；竖图 1024×1536 / 方图 1024×1024 / 横图 1536×1024，尺寸被拒自动重试）。
- 生成结果可放大、编辑并保存图注/画面情节描述、重画（同描述/画风）、复制描述、下载、删除、插入到章节（选章节 → 文末追加图片标记并生成版本）。
- 项目图片库：全部/人物图/自由创作/本地上传筛选；详情弹窗；上传本地图；记录 `type/source/characterId/caption/sceneDescription/style/styleName/stylePrompt/stylePresetId/prompt/model/requestedModel/fallbackUsed/size/aspect/freeform/width/height/createdAt`；PNG/JPEG/WEBP/GIF 头解析像素宽高。
- 人物图鉴联动：人物详情内「生成画面情节描述」+ 画风 → 「生成形象图」走 `POST /images/generate {asPortrait:true}`，更新人物当前/历史形象图并进入同一图库；旧人物生成接口保留兼容；上传本地图保留。
- 未配置模型引导：未配置画图模型时禁用画图并引导去设置；未配置文本模型时仍可手写描述再画图。

**导出（确定性代码，不调用 AI）**
- 单章 TXT：`GET /projects/:id/chapters/:cid/export?format=txt`，文件名 `第NNN章-标题.txt`，插图占位 `[插图：图注]`。
- 全书导出 `GET /projects/:id/export?format=txt|md|mdzip|epub`（仅已写章节）：
  - TXT（书名/卷章标题；插图占位）；Markdown（单文件，图片链接 `images/<file>`）；Markdown + 图片 ZIP（`.md` + `images/`）；EPUB 3（自实现打包器：首条未压缩 `mimetype`、`container.xml`、`content.opf`、`nav.xhtml`、`toc.ncx`、CSS、逐章 XHTML、`<figure>/<figcaption>`、图片；缺失图退化占位）。
- 导出响应头 `Content-Disposition`（UTF-8 文件名）与 `X-Export-Format/Chapters/WordCount/Images`。
- 导出 EPUB 通过 EPUBCheck 5.4.0 校验（真实链路导出样本：0 fatals / 0 errors / 0 warnings / 0 infos）。

**插件 / 模型 / 安全 / 更新**
- 插件框架：`manifest.json` 规范、同进程 ESM 加载、`registerBookFormat`、启停/卸载/回滚、ZIP 安装校验、本地/HTTP 市场注册表、示例插件 `example-markdown-format`；PDF/DOCX 占位条目。
- 模型适配器：LLM（官方 DeepSeek OpenAI 兼容；流式/非流式/JSON/超时/重试/错误归一化/测试连接/拉取模型/`thinking:false` 工具型调用）；Embedding（/embeddings、本地）；Image（/images/generations，硅基流动参数 `image_size`、`X-Enable-Watermark:0`、url/b64_json）。
- 设置：默认值 ← `.env.local`（开发模式）← `settings.json`（界面优先）；密钥只写入不回显（掩码/已配置标记、`__KEEP__` 语义、清除）；日志脱敏。
- 本地 API：REST + SSE，统一响应/错误码；可选 API Token（Bearer；SSE/媒体/导出/资产允许 `?token=`）；Host/Origin 校验、安全头/CSP、静态防路径穿越。
- 自动更新检查：`GET /update/check?force=0|1`，启动非阻塞 + 每 24h（可关），GitHub latest release，8s 超时、24h 缓存，404/离线优雅返回；只检查提示，不下载不覆盖。

**桌面版 / 前端**
- Electron 桌面版（Windows x64）：单实例、同进程启动后端、127.0.0.1、端口自动避让；`contextIsolation:true`/`nodeIntegration:false`/最小 preload；禁止外部导航与新窗口（外链交系统浏览器）；退出关闭后端释放端口。
- 便携版（数据 `<exe 目录>\data`）、NSIS 安装包（数据 `%APPDATA%\DeepFin\data`）、启动器 `知鱼 DeepFin.exe`（旧内核 OS build < 19041 自动沙箱兼容）；应用图标由代码生成；`start.bat` 启动桌面版。
- 正式单页应用（原生 HTML/CSS/ES Modules，无构建、无外链/外部字体/图片）：hash 路由、亮/暗双主题（E/F token、`localStorage`、`?theme=`）、统一 API 客户端、toast/确认框/模态框焦点管理、加载/错误/空态、CSP 兼容；页面：参考书库、单书口味报告、我的口味、我的作品、新建作品、对话式创作台、画图工坊、设置六区、插件市场。
- 文档：README、docs（API/ARCHITECTURE/FRONTEND/DESKTOP/DEVELOPMENT/PLUGINS/STRUCTURE_GUIDE/RELEASE_NOTES）、逐文件 structure 文档 129 份 + structures.md 总索引；测试与截图。

### 变更 / 修复（收尾阶段）
- 里程碑 6：旧图片记录 `width/height` 为 null 时在读取图片库时按文件头懒回填并写回 `images.json`（缺失/损坏文件保持 null，不阻塞读取）；`tests/art.test.mjs` 增补回填断言。
- 里程碑 6：修复 `tests/smoke/real-art.mjs` 的 `image` 结果块序列化遗漏与 `source` 断言，重跑通过并得到完整结果 JSON。
- 里程碑 5 修复：出图时把输入框里与预设重复的预设文本剥离，只把用户追加部分作为「自定义画风提示词」排到预设之前，避免最终提示词重复；AI 改写保留原插图标记到末尾；自动连写界面全部写完后正确显示「全部章节已写完」。
- 里程碑 4 修复：章节读取/保存/版本/导出统一清理失效图片标记；人物形象图与项目图片库共用并懒登记旧图；`downloadWithAuth` 自动补 `/api/v1` 前缀。
- 里程碑 3 修复：分析取消后状态稳定恢复、任务 `cancelled` 终态与 `TASK_CANCELLED` 语义；手动编辑档案按同名标签继承引文；旧内核沙箱兼容启动器。
- 测试辅助：mock 画图由 1×1 透明图改为 `build/icon.png`（256×256 可见图）以便 UI 自测/截图；相关旧断言适配。

### 验证摘要（v0.1.0 发布前）
- `npm test`：**91/91** 通过（全 mock，不访问外网/模型）。
- `node tests/ui/real-ui.mjs`：**33/33 步**，约 2 分钟，33 张浏览器截图，JS 异常 0 / console.error 0 / CSP 违规 0。
- `node tests/ui/desktop-smoke.mjs`：**8/8 步**（最终 exe，见 [docs/DESKTOP.md §10](docs/DESKTOP.md)）。
- `node tests/smoke/real-release.mjs`：**12/12 步**通过，82.9s；真实 LLM 6 次（deepseek-flash）、Embedding 2 次 fetch（bge-m3 免费）、Image 1 张（Z-Image-Turbo 1024×1536）；约 ¥0.2–0.4。
- `node tests/smoke/real-art.mjs`（修复后重跑）：**4/4 步**通过，22.4s；真实 LLM 1 次 + 1 张 Z-Image-Turbo；约 ¥0.1–0.2。
- EPUBCheck 5.4.0：真实链路导出 EPUB 通过（0 fatals / 0 errors / 0 warnings / 0 infos）。
- NSIS 安装包静默安装/卸载冒烟：**已尝试但未验证**（3 次 `/S` 均 exit 0 约 16s 但不产生安装目录/注册表/快捷方式，判断为受限环境/静默模式限制；无残留；GUI 安装未走查；详见 docs/DESKTOP.md §10.3）。
- 全历史密钥/数据检查：5 个 key 值 × 6 个提交 0 命中；受控 475 文件/历史 478 路径中禁用路径 0；无 >50MB 文件/对象；.git 约 77.5MB；design/research 未改。
- 真实花费合计（M6）：7 次短/中文本调用 + 2 张 Z-Image-Turbo + 2 次免费 embedding，估算约 ¥0.3–0.5（≤ ¥1）；以服务商账单为准。M5 的 `smoke:art` 历史消耗另计 3 文本 + 3 图 ≈ ¥0.3。

### 已知限制（v0.1.0，如实说明）
- **EPUB 导出**：自实现打包器（未引入运行时 epubcheck）；已用 EPUBCheck 5.4.0 验证真实链路导出样本通过，但未穷尽复杂 CSS/字体/EPUB2 特性；缺失图片退化为占位；`format=md` 单文件不内嵌图片（自包含请用 `mdzip`/`epub`）。
- **单章导出**：目前仅支持 TXT（`format=txt`）；全书导出支持 TXT/MD/MD-ZIP/EPUB。
- **桌面版**：exe 未代码签名（SmartScreen 提示）；NSIS 安装包静默安装/卸载冒烟**未验证**（受限环境 3 次 `/S` 均 exit 0 但未落盘/无注册表项，无残留；详见 docs/DESKTOP.md §10.3；推荐使用便携版+启动器）；便携版每次启动需解压（约 30–40 秒）；旧内核（<19041）需经启动器；打包版不读取 `.env.local`，需在设置页填 Key。
- **画图工坊**：仅文生图（无图生图/参考图/局部重绘/自定义负面词/批量生成）；场景描述 80–200 字由模型决定，最长 500 字不硬截；「重画」按已保存描述/画风再次计费；插入章节固定文末 + 宽度 medium，并保存为草稿版本；图库筛选在前端、无分页；复制依赖剪贴板权限。
- **旧 M4 图片记录**：`width/height` 为 null 的会在读取图片库时懒回填；文件缺失/损坏的保持 null。
- **PDF / DOCX**：无原生解析，仅插件占位（解析插件未上架）。
- **插件**：与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **口味分析 / 创作引擎**：分块重叠从上一块末尾固定字数（可能从句子中间开始）；汇总分块 >24 时均匀抽样；示例数据不参与真实分析注入/03 聚合/默认例句检索；手动生成/对话改写不自动自检或更新圣经（自动连写按设置执行）；`deepseek-flash` 为思考型模型，章节字数可能低于目标（仅 warnings）；滚动摘要可能滞后；`personaReport` 开启后 `overall/summary` 为口吻包装文字（原文保留在 `overallOriginal/summaryOriginal`）。
- **跨平台**：仅在 Windows（Server 2019 17763 / 现代 Windows 10/11）与 Chromium/Edge 上验证；无 macOS/Linux/Firefox/Safari 测试；无后端分页（书库 500 / 作品 200 / 图片库一次取回）。
- **真实冒烟**：`smoke:real` / `smoke:creative` 发布前未重跑（控制成本；脚本保留）；`smoke:art`、`smoke:release` 已跑；结果文件与真实图片均 gitignore，不入库。

## 里程碑历史（0.1.0 之前，无独立版本号）

- **里程碑 1**（提交 `7b55475` 之后的初版）：后端骨架、书库 TXT/EPUB 解析、插件框架与市场、LLM/Embedding/Image 适配器、口味分析 01–03、例句库/检索、本地 API/Token/安全、测试与冒烟。
- **里程碑 2**（`7b55475`）：创作引擎后端（作品/大纲/故事圣经/逐章生成/对话式创作/版本/一致性/全自动连写）、人物图鉴与形象图、人设口吻、自动更新检查、API 文档与测试。
- **里程碑 3**（`993b67f`）：正式前端工作台（原生 ES Modules、亮暗主题、书库/报告/口味/作品/设置/插件市场）、Electron Windows 桌面版（便携版 + NSIS 安装包 + 启动器）、任务取消/手动编辑档案 API。
- **里程碑 4**（`7796484`）：对话式创作台（`#/work/:id`）、章节在线编辑与选段插图、项目图片库、版本并排对比/恢复、一致性自检与修订、人物图鉴生图/上传、故事圣经编辑更新、全自动连写 UI、单章/全书 TXT/MD/MD-ZIP/EPUB 导出、含图 EPUB 导入与原书插图试读、重新打包 exe。
- **里程碑 5**（`7a613a3`）：画图工坊（`#/art`）、15 个画风预设（含 6 个二次元）、可编辑画面情节描述、用户画风提示词优先、作品默认画风、真实图片宽高解析、人物图鉴新流程联动、插入章节、重新打包 exe。
- **里程碑 6**（本版本收尾）：发布前真实组合链路冒烟、旧图片宽高懒回填、EPUBCheck 校验、NSIS 安装冒烟、全历史密钥/数据检查、README 终稿/CHANGELOG/发布说明、最终打包与 SHA256、最终提交。