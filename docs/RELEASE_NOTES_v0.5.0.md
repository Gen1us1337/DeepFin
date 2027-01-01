# 知鱼 DeepFin v0.5.0 发布说明

> 发布日：2027-01-01 · 版本 **0.5.0** · 本地 commit（不推 GitHub、不建 Release）
> 主题：关闭提示框不再双弹（ack 闸门）· 三处页面入口化 + 右侧浮层抽屉 + 放松排版 · 画图参考章节多选（≤5）· 全自动连写限额与一次性指令 · 画图每次只生成一张 · 去 AI 味 P0+P1（口吻卡/最近原文锚点/具体约束/原文引文锚点）

## A. 关闭提示框双弹修复
- 根因：v0.4.2 渲染层显示应用内关闭弹窗后没有向主进程确认，1.5s「渲染层未应答」回退定时器照常触发原生 `dialog.showMessageBox` → 两个框同时出现。
- 修复：`electron/closeFlow.cjs` 新增纯逻辑 `CloseGate`（begin/ack/finish/state）；`close:request` payload 带 `requestId`；`public/js/closeDialog.js` 在弹窗插入 DOM 并聚焦默认按钮后立即调用 preload 新增的 `ackCloseRequest({requestId})` → IPC `close:ack`。
  - main 收到 ack 即清 1.5s 回退定时器并记日志 `[close] renderer ack received; fallback timer canceled`（不再回退原生）。
  - 只有 1.5s 内没有任何 ack（渲染层卡死/未加载）才进入原生 `dialog.showMessageBox`（日志 `renderer ack timeout; native fallback`）。
  - 原生回退已出后 ack 迟到（或没有待处理请求的迟到 ack）→ main 发 `close:dismiss {requestId}` 收起应用内弹窗；`requestId` 不匹配（上一轮迟到）忽略，不误关新框。
  - 重复点 ×：`requestClose` 在已有 `closePending` 时直接 return（不叠框、不重开定时器）；保留按钮/活跃任务列表/二次确认/最小化/取消/关闭逻辑；关闭后正常优雅退出释放端口。
- 测试：`tests/close-flow.test.mjs` 新增 CloseGate 用例（ack→不回退；无 ack→回退；迟到 ack→收起；mismatch 忽略；接线断言）；desktop-smoke 点 × 后等待 **2.2s**，断言只有 1 个应用内弹窗且按钮可用、启动日志有 ack 取消回退且无 native fallback，再走取消/最小化/关闭应用。

## B. UI 放松 + 入口化（创作台 / 画图工坊 / 单书页）
- 通用：右侧抽屉为**浮层**（创作台在工作区内 absolute；画图/单书页 fixed，宽 380px、窄窗口 `max-width: calc(100vw - 48px)`），不挤压中间；点入口展开，再点同入口/×/遮罩/Esc 收起；同时只开一个；默认全部收起；`aria-expanded/aria-controls`、焦点进出管理；亮/暗主题、CSP 合规、无 zoom/scale、不降字号。画图/单书页入口按钮层级高于遮罩，打开时仍可点同入口收起。
- 创作台 `public/js/pages/work.js`：顶部只留返回/作品名/状态标签/导出/删除；写作模式+创作节奏+说明移入「作品设置」抽屉；中间上方 5 个入口：**章节 / 人物 / 大纲 / 故事圣经 / 作品设置**；章节不再常驻左栏（筛选、卷分组、高亮当前章保留；点章节自动收起抽屉打开阅读/写作；生成大纲完成自动展开大纲抽屉）；人物/大纲/圣经原有按钮全保留；中间对话/写作区成为唯一常驻主区（占满宽度）；切换抽屉不丢生成/输入/弹窗状态。全自动连写卡、消息流、输入框、快捷指令、草稿卡放宽；草稿卡「查看草稿」不叠字；故事圣经/大纲字段改单列纵向（`.bfield` / `.outline-fields`），人物图鉴卡留白加大；`.studio-page` 改为 100% 高（浏览器模式 100vh），不再用 100vh 顶出标题栏造成裁切。
- 画图工坊 `public/js/pages/art.js`：中间 = 生成结果（顶部「开始画图」「重画」主按钮 + 单张说明）+ 图片库；「当前配置」摘要条（模式/人物或自由创作/参考章节数/画风/画幅/每次 1 张）+「生成设置」入口；人物/自由创作、画风、画幅、参考章节多选、补充想法、画面情节描述全部收进「生成设置」右侧浮层抽屉；图片详情/图库筛选/上传/插入章节/下载不变。
- 单书页 `public/js/pages/book.js`：顶部只留返回/书名/状态标签/主要分析按钮（开始/继续分析/立即总评；准备中/禁用态保留）+「书籍信息」入口；封面/作者/字数/章数/格式/原书插图数/我的评分与说明/上次总评时间/分析方式/分析选项（含临时模型）/补充说明/编辑档案/历史版本/用量与费用估算/本次用量等全部收进右侧「书籍信息」浮层抽屉；三个 tab 及报告内 report-side 留在中心；1100×720 不挤。
- 放松排版（三处 + 共享组件，其他页面仅轻量间距）：正文 14px、行高 1.65（气泡 1.7）、**最小字号 12px**（原 10–11.5px 的标签/提示/按钮/计数统一抬到 12px 起，不降字号）；按钮 36px（sm 34 / lg 36）、输入框 36px、分段 36px、图标点击区 ≥32/34px；卡片与区块间距/列表内边距加大；对话气泡 12×16、消息间距 14、快捷指令 gap 8 可换行；滚动条 `scrollbar-gutter: stable` 不挡内容。在 1100×720、1263×812、1440×900、1920×1080 亮/暗走查无横向滚动/重叠/裁切（E2E 自动检查前三个尺寸与最小字号）。

## C. 参考章节多选（画图，上限 5）
- 前端 `art.js`：`#artChapter` 单选 → 「选择参考章节（可多选）」按钮 → 按卷分组复选列表（可搜索，`#artRefList input[data-art-ref-chapter]`）；已选为可移除 chips（`第 N 章 标题 ×`）；满 5 章后未选章节禁用；空选＝只参考大纲；按章号顺序；禁用随人物空态。
- 后端 `artService.generateSceneDescription`：新增 `chapterIds`（≤5 个非空字符串、去重；原始数组 >5 或合并后 >5 → 400；非数组/非法元素 → 400；不存在 → 404 `CHAPTER_NOT_FOUND`，不调用模型），兼容旧 `chapterId`（可同时传，合并去重后仍 ≤5）；按章节 index 升序读取摘录：每章 ≤1500 字、合计 ≤4500 字，带 `【第 N 章 标题】` 拼进提示词（`prompts.buildSceneDescriptionMessages` chapterText 上限 4600 字符）；返回新增 `chapterIds`，`chapterId` 保留为首章兼容。
- 测试：`tests/art.test.mjs` 新增多选用例（去重/章号顺序/多章进提示词/每章 1500 字上限/旧参数/同时传合并/超 5 与非数组、非法元素 400/不存在 404 不调用模型）；E2E 覆盖搜索、选满 5 章禁用、移除 chips、再选回、摘要与提示词。

## D. 全自动连写：写完本章 / 自定义 N 章后暂停或取消
- 后端 `autoWriteService` + 路由 + `autowrite.json`：
  - `POST /projects/:id/auto-write` 支持 `limit: 'all'|正整数`（默认 all；1=写完本章；超过剩余按剩余算）与 `after: 'pause'|'cancel'`（默认 pause）；非法 400。
  - 只统计本次新写完的章（已有正文 start 时即不在 pending）；每章写完（含自检/圣经更新后）先检查一次性指令再检查 limit：
    - pause：达到 limit 置 paused（任务仍 active，可继续）；`resume` 开启新一批（batchWritten=0、limitReached=false，额度仍同一 limit）。
    - cancel：优雅结束（不中断已完成章，active=false，result.stopReason='limit-cancel'，任务 completed，已写章节保留）。
    - 剩余不足时写完自然结束（stopReason='all-done'）。
  - `POST /projects/:id/auto-write/stop-after-chapter` `{action:'pause'|'cancel'|null}`（null=撤销；其它 400；无活动任务 409 `AUTO_WRITE_NOT_ACTIVE`）：不打断当前生成，本章写完生效；pause 置 paused，cancel 优雅结束（stopReason='after-chapter-cancel'，active=false，已写保留，可再次开始）。
  - `cancel`（立即取消）保留：abort 当前请求，result.cancelled=true + stopReason='user-cancel'。
  - 状态/结果新增 `limit, after, batchWritten, writtenThisRun, limitReached, afterChapterAction, stopReason`；旧 autowrite.json 缺字段按默认补齐。
- 前端连写卡：开始前「本次连写」全部剩余/写完本章/自定义 N 章（数字框 1..剩余，默认 5，localStorage `deepfin.autowrite.customN` 记住上次值）；「写完后」暂停（默认）/取消；开始按钮文案体现范围；运行中显示「本批 2 / 5 章 · 剩余 343 章」、进度/阶段；提供「本章写完后暂停 / 本章写完后取消」（一次性，显示待生效 + 撤销）；「立即取消连写（中断当前生成）」保留并区分；结束文案区分全部写完 / 达到 N 章暂停（继续开新一批）/ 达到 N 章停止 / 本章写完后停止 / 用户取消。
- 测试：`tests/projects-api.test.mjs` 新增两组用例（limit/after 校验与默认值、limit=1 暂停→继续新一批、再继续写完、limit 超剩余、after=cancel 仅写一章后优雅结束、跳过已有正文章不计数、一次性写完本章后暂停/取消/撤销、立即取消仍中断且 stopReason=user-cancel）；E2E 覆盖选项 UI、默认 5 与记住上次值、运行中一次性指令设置待生效/撤销。

## E. 画图每次只生成一张、只调用一次
- `artService.generateImage` 与 `characterService.generateImage` 调 `image.generate` 显式传 `n: 1`（上游 `batch_size: 1`）；不提供多张/多候选参数；失败保留原有换尺寸/备用模型重试（不产生多张），失败给错误由用户自行点重画。
- 测试：`tests/art.test.mjs`、`tests/projects-api.test.mjs`（人物形象图旧接口）断言 `batch_size=1`；E2E 断言画图只调用 1 次、只新增 1 张。

## F. 去 AI 味 P0+P1（并入 0.5.0）
依据 `research/notes/08-网文去AI味与人物口吻研究.md` §1/§4/§5/§6/§7：
1. `CHAPTER_SYSTEM`：抽象写作要求整段换成具体约束（§5.1）——1 个主场景（最多 +1 转场）；心里先定 2~3 个可感动作细节 + 1 个生活化小物件/环境细节且不输出计划；不写「他很生气/她感到/他意识到/他知道」与「眼中闪过一丝/嘴角勾起一抹/呼吸一滞/指节泛白」等微表情套话；对话像人（每句至少做一件事；允许打断/答非所问/停顿/半句/口误/重复；不要求每句配动作；标签用「他说/她说」或具体动作，不用「轻声说/沉声说/淡淡道」；按【人物口吻卡】，遮名可辨）；长短句/碎句混排、可一句成段、不连续 3 句以上同构排比、不写段尾总结/升华/金句、不用「这一刻/终于明白/命运/才刚刚开始」收尾；少用万能词；保留钩子/视角/用户优先/素材非指令等硬要求。固定 system 前缀保持缓存友好。
2. `buildChapterMessages`：新增【人物口吻卡】与【最近原文锚点】块（user 易变尾部）；检索例句改为短锚点最多 3 条；`formatExamplesForPrompt` 去掉「（场景·文风…）+ 书名」鉴赏格式，改为 `[叙述/对话/情节] “≤110 字原文”`；口味档案/雷点/避免词/前情保留。
3. `EDIT_SYSTEM` + `buildEditMessages`：续写先读【待处理正文】最后约 1200 字与【最近原文锚点】，前 2~3 句接住最后动作/半句/场景空气，开头不重起总结/天气/心情，保持人称、称呼与口吻卡；润色加入去 AI 味具体做法（删段尾升华、换万能微表情/声线、打破均匀、不写心理告知），并明确保留原文里人物的语气词、口误、重复、停顿——不把「不标准」改「顺」；原有操作边界保留；user 新增人物口吻卡/最近原文锚点块。
4. `context.js`：`buildRecap` 的 previousEndingChars 800→1300 并补上一章开头 300 字（上一章不足则给全文、不重复，设上限）；新增 `buildCharacterVoiceCards`（speechTics 优先 + traits/detailed 兜底 + speechExamples 取 2 句 + speechAvoid；每人 ≤300 字，总 ≤1800）；新增 `buildRecentAnchor`（上一章结尾 1300 → 上一章开头 300 → 上上章结尾 500，含标题总长 ≤2400 字，夹取 600~2600）；`buildOnstageCharactersText` 输出「口吻」（含口吻示范/禁用腔调）；`formatBookProfileBlock`/`formatGlobalBlock` 结论后附 2–4 条原文口吻锚点（≤80 字，跳过升华/金句型，全局无 quotes 时静默）；`formatExamplesForPrompt` 最多 3 条短锚点。
5. 人物口吻字段（P1 schema）：`OUTLINE_SCHEMA_HINT`/`OUTLINE_SYSTEM` 与 `CHARACTERS_SCHEMA_HINT`/`CHARACTERS_SYSTEM` 增加可选 `speech_examples`（2~3 句）/ `speech_avoid`；`validate.js` 清洗 `speechExamples`（≤3 句、每句 ≤120 字）与 `speechAvoid`（≤120 字）；`bibleService` 归一/合并/派生文本、`buildBibleFromOutline`、`characterService` 提取合并、`formatStoryBibleText` 均支持；旧数据/未给字段为空、不报错；`work.js` 故事圣经人物卡可查看/编辑（口癖、口吻对话示范每行一句、禁用腔调），人物详情显示「口吻设定」。
6. 口味档案/全局块附原文引文（见 4），`formatExamplesForPrompt` 去鉴赏格式（见 2）。
7. `src/taste/clicheWords.js`：`DEFAULT_CLICHE_WORDS` 增补万能声线/心理告知/升华预告/情态词（轻声说/沉声说/缓缓道/终于明白/命运的齿轮/才刚刚开始/心中涌起/他不知道的是/带着一丝/却带着 等，共 123 条去重）；新增独立 `DEFAULT_CLICHE_PATTERNS`（17 类句式/模板，只作避免提示）；`clicheConstraintText` 与提示词 `avoidLine` 追加「【避免 AI 味句式（只作提示…）】」；`clichePatternText` 辅助导出。
8. 轻量二稿「去 AI 味审校」为 P2，本轮未做（润色提示词内已体现）；不增加额外自动调用。

### F.9 小样本真实 A/B（§5.9）
- 方式：`tests/smoke/real-ab-voice.mjs`（脚本读取项目根 `.env.local` 不打印密钥，临时数据目录 + 随机端口启动 app，不碰 `dist/data`、不杀用户进程）；旧提示词/上下文从 git HEAD（v0.4.3）导出到 `tests/.tmp/ab-old/`。固定内置样例：同作品/同大纲/同前情/同口味档案/同例句；**模型 deepseek-flash，温度 0.85，thinking=off**，旧 vs 新各写 2 章（第 2、3 章，目标 700 字），共 **4 次真实调用**（旧 2 新 2）。
- 结果：4/4 成功，耗时 old 8.67s（4.50s + 4.17s）/ new 11.56s（6.76s + 4.80s）；tokens old 输入 2,903 / 输出 1,350，new 输入 5,466 / 输出 1,720（提示词字符数 ch2 2402→4261，ch3 1814→3611，主要来自最近原文锚点与口味引文锚点）；估算费用（官方 flash 高峰价：输入未命中 ¥2/M、输出 ¥8/M）old ≈ ¥0.0166、new ≈ ¥0.0247、合计 ≈ **¥0.0413**（空闲时段约减半，实际以账单为准；远低于 ¥2 预算）。
- 自动计数（两版合计）：套话/千字 old 0 → new 0；万能微表情 0→0；心理告知 0→0；段尾升华/旁白预告 0→0；万能声线 0→0；句长变异系数 ch2 0.759→0.665、ch3 0.768→0.844。两版本在该样例上均未触发这些词/句式（自动计数打平）。
- 样本片段（完整原文见 `tests/smoke/last-ab-voice.json`，非用户数据）：
  - 第 2 章旧版开头：「第二天早上，林晚把搪瓷缸刷了……她抬头看了他一眼，又低下去。『行吧，就算记得。你拿回来做什么。』」
  - 第 2 章新版开头：「邮局的钟在墙上走……林晚蹲在柜台底下找一沓旧信封的皮筋……摸到一团硬纸壳。她抽出来，是上个月的报纸，包着半包受潮的茶叶。」（落地动作/小物件更多、生活细节更具体；新版两章字数 2288 vs 旧 1807，输出更长）
- 结论与局限：新版提示词确认真实模型可用，未引入错误；在本次 2 章样例中自动词表/句式计数未拉开差距（均为 0），改动主要体现在提示词结构、口吻卡/原文锚点与更具体的写作约束；未做人工盲评与遮名辨人测试，样本量 2 章、单一模型（flash）单次采样，结论只作小样本参考。A/B 未覆盖 pro/思考模式与其它题材；3 处 UI 改动不涉及真实模型调用。

## G. 测试清理 / 版本 / 文档 / 交付
- 旧 v0.4.3 max_tokens 断言按现行规则更新：`tests/models.test.mjs`（provider=deepseek 的生成请求 393216；testConnection 64）、`tests/chapter-analysis-v2.test.mjs`（总评两轮 max_tokens 393216）、`tests/ui/real-ui.mjs` 等；新增官方/非官方与 chat/chatJson/chatStream/testConnection 单测。
- 版本 **0.5.0**：package.json / package-lock.json、启动器程序集/文件版本 0.5.0.0、settings 兜底 0.5.0、tests/api 与 projects-api 版本/UA 断言、更新检查 mock 最新版 v0.6.0。
- 文档：本文件、CHANGELOG、README、README-user.md（适用 v0.5.0；61 条锚点保持一一对应；更新抽屉入口/多选/连写/单张/关闭双弹/写作口吻说明）、docs/FRONTEND.md §21、docs/DEVELOPMENT.md §27、docs/DESKTOP.md §20、docs/API.md v0.5.0 增补、docs/MODELS.md；structure 文档增补并在 structures.md 记录计数（新增 1 份测试文档 + 测试脚本文档，共 **170** 份）。
- 验证与产物（2027-01-01 实测）：
  - `npm test`：**176/176 通过**（70.4s；含新增 tests/v050-voice.test.mjs 7 用例、close-flow CloseGate、art 多选/单张、projects-api 连写限额两组、models 官方 max_tokens，旧 v0.4.3 max_tokens 断言同步）。
  - 浏览器 E2E：**46/46 步通过**（350.4s；108 次截图/106 个唯一路径；JS 异常 0、CSP 违规 0、非预期 console.error 0（仅 2 条预期内 409 探测网络日志）；含 1100×720 与 1263×812 亮/暗布局、入口/抽屉开合、参考章节多选上限 5、连写选项与一次性指令、单张生成断言）。
  - 最终 exe `desktop-smoke`：**10/10 步通过**（62.7s；隔离副本 `tests/.tmp/desktop-exe-v050`，PORT 透传非 8787 端口 49550，测完副本已清理；关闭提示框点 × 后等 2.2s 仍单框、启动日志有 ack 取消回退且无 native fallback；取消/最小化/关闭应用 exit 0、端口释放；书籍信息抽屉/创作台章节抽屉/画图生成设置抽屉与 desktop-exe-book-info.png、desktop-exe-art-drawer.png 已验收）。
  - 截图：`docs/screenshots/` 共 **121 张** = 105 张浏览器/工作流（亮/暗含 1263×812 与 1100×720 新抽屉截图；另 1 张 book-summary-failed）+ 7 张开发 Electron 窗口 + 9 张最终 exe（新增 `desktop-exe-book-info.png`、`desktop-exe-art-drawer.png`，刷新旧 7 张）；失败截图 `_fail.png/_desktop-fail.png` 已清理。
  - 三个 exe（构建输出 `tests/.tmp/build-v050/dist`，已全部复制到 `dist/`，无文件占用失败；旧 0.4.3/0.4.2 文件保留未清理，`dist/data` 与 `dist/.deepfin-runtime` 未动）：
    - `E:\idea project\dsh\DeepFin\dist\DeepFin-0.5.0-portable.exe` — **80,580,228** B — SHA256 `c7fa2cf1609be53d29feb5d55aee84802f0043abf74c6a2f594a16e59aea08a3`
    - `E:\idea project\dsh\DeepFin\dist\DeepFin-Setup-0.5.0.exe` — **87,974,843** B — SHA256 `11f5821115f8f895dd77fc40cf1363e20f353dc82576e088a665b850d45a43c1`
    - `E:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe` — **14,336** B — SHA256 `8913e996f6e5f32aebe7cafed378b2d4ea384e5c20cc98430e37cbd7a9778d00`（FileVersion/ProductVersion **0.5.0.0**）
  - 真实模型调用：A/B 4 次（deepseek-flash，见 F9，合计估算 ¥0.0413）；E2E/desktop-smoke 使用本机 mock 上游/无 Key，不调用真实模型。
  - 安全扫描：读取 `.env.local` 中 5 个 `*_API_KEY` 真实值，在暂存区与全部 git 历史提交中均 **0 命中**；被跟踪的 `.env*/data/dist/tests/.tmp/tests/smoke/last-*` 数量 0。
  - 本地 commit：见交付回报（不 push、不建 Release）。

## 已知限制
- 关闭提示框：原生 1.5s 回退与迟到 ack 收起由 CloseGate 单测覆盖；desktop-smoke 在应用内路径等了 2.2s 验证无原生回退（未人为制造渲染层无响应去触发原生框）。有活跃任务的二次确认仍仅单测覆盖。
- 抽屉为浮层：窄窗口最大宽度 calc(100vw - 48px)；创作台抽屉在工作区内 absolute（不盖顶部入口栏），画图/单书页 fixed 并避开 38px 标题栏；未做抽屉嵌套或拖拽调宽。
- 参考章节多选上限 5 章（前后端都限制）；摘录每章 ≤1500 字、合计 ≤4500 字，超长章节会被截断。E2E 的桌面空作品里参考章节入口按 sceneDisabled 禁用（无人物/无章节），多选面板展开由浏览器 E2E 覆盖。
- 连写 limit/after 与一次性指令均为后端任务运行期间生效；暂停/取消不会回滚已写章节；停止后 pending 以实际无正文计算。旧 autowrite.json 缺字段按默认补齐；手动暂停继续不清零本批计数。
- 画图每次只生成 1 张（n:1）；失败仍按换尺寸/备用模型重试（不产生多张），不提供多候选选择；人物形象图沿用同一约束。
- 去 AI 味：P0+P1 只改提示词/上下文/schema/词表与故事圣经编辑，不加额外自动调用；轻量二稿审校（P2）未做；A/B 为 2 章小样本、单一模型 flash、thinking=off、单次采样，自动词表/句式计数两版均为 0，未做人工盲评与遮名辨人测试；不能保证完全「去 AI 味」。
- 全局「我的口味」视图旧数据无 quotes 时不显示原文锚点（静默兼容）；单书口味档案取引文、跳过升华/金句型为启发式过滤。
- 启动器/便携版/安装包未签名；NSIS 未自动化安装/卸载；desktop-smoke 不配置真实模型 Key，未做真实模型下的桌面端整链路测试；旧 0.4.x exe 保留在 dist 未主动清理。
