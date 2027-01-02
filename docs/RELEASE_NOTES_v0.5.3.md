# 知鱼 DeepFin v0.5.3 发布说明

- 版本：**0.5.3**（2027-01-02）
- 主题：**完整大纲无损进提示词 + 前缀缓存布局 · 上一章上下文（全文/续写交接卡）· 交接卡随版本失效 · 后台一致性自检不挡下一章 · 手动全量「更新故事圣经与摘要」（固定文本格式机械解析）**
- 状态：本地构建与验证完成；**未 push、未创建 GitHub Release**（由 Chief 发布）。

## 一、改了什么

### 1. 章节上下文：完整大纲无损 + 前缀缓存布局
- 写章 `buildChapterMessages`（05）与编辑 `buildEditMessages`（续写/重写/扩写/润色，08）把**整份大纲无损**放进 user 消息：storyCore/mainPlot/foreshadowing/volumes 每卷每章 index/title/goal/keyEvent/endHook/targetWords 等全部字段，不删、不截断、不抽样（230 章约 3.7 万~6.3 万字符；`formatOutlineComplete` 仅排除易变 confirmedAt/updatedAt/createdAt/history/revision）。测试断言 230 章全部标题/目标/关键事件/钩子/id 均在 prompt。
- 缓存友好顺序：**system → 完整大纲 → 故事圣经 → 口味档案 → 人物口吻卡**（稳定块，不含章节号/时间戳）→ 边界行「—— 以下为易变内容（按当前章动态；缓存边界） ——」→ 世界观规则 → 原作素材 → 出场人物卡 → 视角/口吻参照 → 相关伏笔 → 例句 → 前情摘要（从简）→ 上一章上下文 → 最近原文锚点（使用上一章上下文时不放）→ 写作模式/本章大纲/当前章指针/目标字数 → 冲突提醒 → **用户当前要求（末尾）**→ 请写本章正文 + 交接卡提醒 + 避免约束。测试断言相邻两章在动态区前的前缀逐字相同（单元与原 API 实际 prompt）。
- 动态区靠近开写处重复「当前章：第 X 章《章名》｜目标：…｜关键事件：…｜结尾钩子：…｜目标字数：N 字」，明确「完整大纲是全书上下文，只写当前这一章，不要跳写后面章节或提前剧透」。
- 提示词新增冲突/连续性规则：已写正文既成事实、故事圣经优先于大纲里的称呼/细节，不得自行改名改数字；动笔前先在心中核对上一章结束时每人的位置、状态、持有物与数量、未结事项（不输出）。

```
user = 【全书大纲（完整、无损；稳定前缀 1）】
       【故事圣经（较稳定）】
       【口味档案（稳定）】
       【人物口吻卡（稳定）】
       —— 以下为易变内容（按当前章动态；缓存边界） ——
       相关世界观规则 / 原作素材 / 出场人物卡 / 视角口吻参照 / 相关伏笔 / 例句
       前情摘要（从简）
       上一章上下文（full=上一章全文；handoff=交接卡；第一章=占位）
       最近原文锚点（有上一章上下文时=未提供占位）
       写作模式 + 本章大纲 + 当前章指针 + 目标字数 + 冲突提醒
       用户当前要求（最高优先级）→ 请写本章正文 + 交接卡提醒
```

### 2. 上一章上下文（设置项）
- 新增 `creation.prevChapterContext`: `'full' | 'handoff'`，默认 `'full'`；设置页「分析与文笔 → 写作流程（v0.5.3）」分段按钮，即改即存，下一次写作生效；非法值 400。
- `full`：当前章 index-1（无正文继续往前找最近有正文章；第一章无）正文**全文原样**放动态区「上一章全文」，不截断不摘要（纯文本）；同时去掉 recentAnchor、recap 从简（`omitPreviousText`）。
- `handoff`：用上一章「续写交接卡」代替全文；有效=卡存在、`versionId === 该章 currentVersionId`、`!stale`、timePlace/nextStart 非空；缺失/版本不符/stale/格式坏 → 自动回退该章全文并记 warning（`meta.prevContextFallback=true`），不影响生成；同样不放 recentAnchor。
- 稳定口吻卡改为覆盖故事圣经全部人物、只依赖 bible（`buildStableVoiceCards`），可进缓存前缀。

### 3. 续写交接卡
- 与章节正文**同一次模型调用**：05/08 系统提示要求正文后另起行输出固定卡；不额外调用模型。
- 固定格式（程序机械解析；不受理自造段/列）：

```
<<<HANDOFF_CARD>>>
[章末时间地点] 傍晚 · 雾港邮局柜台
[人物状态]
林晚|邮局柜台后|轻微疲惫|半枚船票×1、退信一叠
周叙白|邮局门外|平静|另外半枚船票×1
[欠账承诺]
周叙白承诺三天内把迟到的信亲手交给林晚
[未结悬念]
旧钟为何停在七点一刻
[下一章承接点] 从门外脚步声靠近、林晚抬头写起
[注意事项] 林晚称呼周叙白为「周先生」；半枚船票共 2 枚
<<<END_HANDOFF_CARD>>>
```
- 段：章末时间地点 / 人物状态（每行 4 列 `姓名|位置|状态或伤势|持有物与数量`）/ 欠账承诺 / 未结悬念 / 下一章承接点 / 注意事项；总长约 400~500 字；值内禁 `|` 与换行。
- 本地 `splitChapterResponse` 按**最后一个独立起始标记**切分：标记前=正文（存版本、算字数、正文不显示标记/卡），标记后=卡；无标记/坏卡正文照常保存、handoff=null + warning，下一章自动回退全文。
- 存储：`version.handoff` 与 `chapter.handoff = { timePlace, characters[], debts[], threads[], nextStart, notes[], valid:true, versionId, createdAt, stale:false }`。生成/续写/重写/扩写/润色都产出新卡绑定新版本；**手动编辑正文立即清空旧卡**；回滚版本清空；删除章节随章节消失。任何改过情节后的旧卡不会被下一章使用。

### 4. 一致性自检：设置开关 + 后台队列
- 设置 `creation.autoConsistency`（默认 true）；设置页开关即改即存；关闭可提速，仍可手动点章节「一致性自检」。
- 自动连写每章保存后读取最新设置：开启→`ConsistencyQueue.enqueue(projectId, chapterId, {reason:'auto_write'})`（不 await、不挡下一章）；同一项目单 worker 串行、同章 running/pending 去重；失败只记 logger.warn/lastError，不影响写作。
- 结果写回 `chapter.consistency`（含 versionId）；写回时校验 `currentVersionId === versionAtStart`，若已被重写/编辑/回滚 → 不覆盖，返回 `{applied:false, stale:true}`。
- 自检 prompt 节省 token：**不含完整大纲**，只给当前章全文（不截断）+ 本章大纲 + 上一章/下一章大纲要点 + 故事圣经（≤5200 字）+ 前情/口味。
- 前端：新增 `GET /api/v1/projects/:id/consistency-queue`；创作台初始化/连写轮询同步队列并 1.5s 轮询，章节行显示「检查中…」，当前章显示「一致性自检进行中…」面板，完成后自动刷新成结果；全自动连写结束/取消后后台自检仍可完成并刷新。队列为内存态，进程重启丢失。

### 5. 故事圣经与摘要：手动全量更新（固定文本格式）
- `creation.autoStoryBible` 默认改 false；**自动连写不再自动更新故事圣经/摘要**（历史 true 也不跑），并移除本地摘要兜底。
- 故事圣经抽屉顶部新增「更新故事圣经与摘要」按钮 → `POST /api/v1/projects/:id/story-bible/full-update` → 后台任务 `bible_full_update`（有其它活跃任务时 409；无已写章节 400）。
- 输入：全部有正文章节按 index 升序**全文**（不截断）+ 完整大纲 + 现有故事圣经（≤12000 字）+ 现有摘要（≤8000 字）；`llm.chat`（taskId `bible.update`，temperature 0.2，maxTokens 8192，timeout 300s，retries 1）。
- 固定纯文本协议（不解析 JSON、不执行模型键名）：

```
<<<BIBLE_FULL_UPDATE>>>
[章节摘要]      每行 3 列：章号|章节摘要(≤400)|章末状态(≤240)   ← 每个已写章节恰好一行（必需）
[人物更新]      每行 6 列：姓名|当前状态|出场章节|剧情作用|详述|关系（姓名须在现有故事圣经）
[新人物]        每行 9 列：姓名|定位|身份|当前状态|出场章节|剧情作用|详述|外貌|关系
[时间线]        每行 3 列：时间|事件|章号
[伏笔]          每行 4 列：内容|埋设章|回收章|状态(planned/planted/advanced/resolved)
[世界观]        每行 2 列：标题|内容
[全书摘要]      可选一段（≤600）
<<<END_BIBLE_FULL_UPDATE>>>
```
- 解析：缺起始标记 / 缺 `[章节摘要]` / 任一已写章缺摘要或章末为空 → `ok:false`，任务 failed（502 MODEL_BAD_RESPONSE，消息「故事圣经与摘要更新失败（格式不合规，未写入任何数据）：…」），**旧摘要与圣经保持原样**。坏行/未知段/未知人物/非法状态/空行 → 忽略 + warning（task.result.warnings 可见）。长度上限：summary 400、ending 240、currentState 300、plotFunction 200、detailed 800、relations 120、identity 120、appearance 80、time 80、event 300、content 240、setup/reveal 30、world title 80/content 600、bookSummary 600。
- 成功：summary 覆盖已写章节摘要+章末状态（保留未写章节旧条目），bookSummary 用解析的[全书摘要]或最近 6 章拼接；bible 经 `mergeBibleUpdate(fresh, update, {chapter:null, source:'full_update'})` 保留 id/图片/history，人物按姓名/别名匹配（对不上的进新角色段只来自 [新人物]），时间线/伏笔/世界观本地去重（重复点击不堆积，按相同键）。
- 旧 `POST /story-bible/update`（单章 JSON）与抽屉「根据最新章节更新」保留未删，自动化连写不调用。
- 前端：按钮 POST → `api.subscribeTask` 进度/错误/完成；成功后重新拉取大纲/章节/圣经并 toast「故事圣经与摘要已全量更新」；失败显示「更新失败（旧数据未改动）：…」。

## 二、验证结果（本轮按用户要求全部执行）

| 项目 | 结果 | 说明 |
|---|---|---|
| 全量单测/API `npm test` | **187/187 通过**（85,134.8ms） | `tests/.tmp/npm-test-v053-b.log`；新增 `tests/v053-upgrade.test.mjs` 6 用例；更新 projects-api/token-saving/v050-voice |
| 浏览器 E2E `npm run smoke:ui` | **48/48 通过**（299.5s，截图 108 张） | `tests/.tmp/e2e-v053-4.log`；新增设置页 v0.5.3 步骤、慢自检「检查中…」→写回、故事圣经全量更新按钮落盘/重复不堆积；修复 v0.5.1 遗留 `.chat-quick-caret` 10px→12px（前 3 次分别因自检完成判据/完成条件/最小字号失败，已修并重跑通过） |
| 桌面自测 `smoke:desktop` | **10/10 通过**（32.2s） | 隔离副本 `tests/.tmp/desktop-exe-v053`（启动器 0.5.3.0 + win-unpacked-0.5.3，FileVersion 0.5.3）；packaged=true、portableMode=true、数据目录=副本 data、仅 127.0.0.1 随机端口；未触碰 dist/data 与 dist/.deepfin-runtime；副本已清理 |
| 真实模型冒烟 | **7/7 通过**（192.4s，8 次 DeepSeek 调用） | `tests/smoke/real-v053.mjs`，deepseek-flash，隔离临时 dataDir/随机端口，不打印密钥；结果 `tests/.tmp/v053-real-smoke-result.json`（不入库） |

### 真实模型冒烟明细
- 调用分类：outline 2、chapter_write 3、consistency 1、bible_full_update 2；tokens 输入 64,300 / 输出 39,275（缓存命中 25,088）；按 flash 高峰价（未命中 ¥2/M、输出 ¥8/M）估算约 **¥0.3926**（未查询账单）。
- 第 1 章（autoWrite limit=1）：真实模型输出交接卡，`splitChapterResponse` 正确切分——正文不含 `<<<HANDOFF_CARD>>>`/`<<<END_HANDOFF_CARD>>>`，卡绑定 `currentVersionId`（timePlace/characters/nextStart 等字段齐全）；后台自检 1 次写回（versionId 匹配；模型报 6 条提示，未自动改正文）；autoWrite 任务在自检完成前已暂停（队列完成后才清空）。
- 第 2 章（handoff 模式 + autoConsistency=false）：真实请求 user 含「【上一章续写交接卡」「【全书大纲（完整、无损」、不含「【上一章全文」；自检调用次数不增、chapter.consistency=null；新卡有效绑定新版本。
- 第 3 章（full 模式）：真实请求 user 含「【上一章全文」及第 2 章全文尾段（30 字命中）、不含交接卡与 recentAnchor；新卡有效；自检未跑。
- 全量圣经第 1 次：真实模型按固定格式返回并被解析落盘——summary 3 章均有摘要/章末状态 + bookSummary；bible 新增老邮差等（时间线 8、世界观 4、伏笔 5、人物 5、history full_update）；请求含完整大纲与全部已写章节全文。
- 全量圣经第 2 次：摘要仍 3 章；相同键严格无重复（时间线 event|chapter、世界观 title、伏笔 content、人物 name 的重复键均为 0）；数量时间线 8→10、世界观 4→6（真实模型第二次生成了**新的不同**时间线事件/世界观条目，非本地重复堆积；相同键的重复行被本地去重）。

## 三、构建产物

### 阶段一（先更新可运行 exe，供用户先写）
- `dist/win-unpacked-0.5.3/`：`知鱼 DeepFin.exe` 188,784,640 B，FileVersion **0.5.3** / ProductVersion **0.5.3.0**，SHA256 `c7b8a405c4281b253eabe7309b5d85fb03593a8b1caa01d7ef17dc1a40ca5397`（由 `electron-builder --win --x64 --dir --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v053/dist` 产出后整目录复制）。
- 启动器 `dist/知鱼 DeepFin.exe`：14,848 B，FileVersion/ProductVersion **0.5.3.0**，SHA256 `cc4721857d81669f9db24f7930f6e39e51fb0e31050917269fd46c00d2a2edd3`（`node scripts/build-launcher.mjs`；保留 PORTABLE_EXECUTABLE_DIR/旧内核 --no-sandbox/FindTarget 最高 FileVersion 逻辑）。

### 阶段二（portable + NSIS Setup）
- `dist/DeepFin-0.5.3-portable.exe`：80,622,860 B，FileVersion/ProductVersion **0.5.3**，SHA256 `71f06266a15ffee83d555396864c0def17773aacf141ebe68b2f03896ab24230`。
- `dist/DeepFin-Setup-0.5.3.exe`：88,004,991 B，FileVersion/ProductVersion **0.5.3**，SHA256 `c3beb91de034f848b8f73ceffe04e19ef83a1a246fb118ab5bbaed268c82bf2e`。
- `dist/DeepFin-Setup-0.5.3.exe.blockmap`：92,231 B，SHA256 `d4318883c7d1a4fca84e3eb103dfdf0ad7053486618c93a81d16d6af7945364f`。
- `dist/latest.yml`：342 B，SHA256 `d2265fb6b5b5986590bb35166a87fa3104fef471a784449a42d9a51f8dfffe45`；`dist/builder-debug.yml`：6,263 B，SHA256 `fc608691a76c63b43c3a2b65c260b3b9f1c1524fd216e251e61d60dfb65626da`。
- 构建命令：`node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v053-ship/dist`（输出先到 tests/.tmp 再复制到 dist；不签名）。

### dist 清理
- 尝试删除旧 `dist/win-unpacked-0.5.2`、`dist/win-unpacked` 时两者均因 `app.asar` 被其它进程占用而失败（删除前核对无 DeepFin/Electron 进程与 8787 监听；未强杀任何进程），各残留约 20 个文件（主要是锁住的 app.asar）；启动器按最高 FileVersion 会继续选择 `win-unpacked-0.5.3`，不影响使用。
- 保留 `dist/data`（用户数据，1572 项）与 `dist/.deepfin-runtime`（108 项）；本轮未删除/修改其中用户数据（清理前检查无 DeepFin 进程）。
- `tests/.tmp/desktop-exe-v053` 隔离副本已删除；`tests/.tmp/build-v053*` 为构建临时目录（不入库）。

## 四、风险 / 已知限制（如实说明）
- **真实模型格式稳定性**：全量圣经更新只做 1 次真实成功（3 章小项目）；长书（几十~几百章）时输出可能超 maxTokens 8192、变慢或漏章 → 解析失败会整次不落盘并报错，需要重试/分批或调高预算（本轮未做分卷/分批全量）。固定格式仍可能被模型加 Markdown 围栏/解释（本轮真实返回无问题，mock/单测覆盖坏行与缺段）。
- **真实重复调用**：相同键（时间线事件+章号、世界观标题、伏笔内容、人物姓名）本地严格去重；但真实模型每次可能产出语义相近、措辞不同的新条目，因此重复点击后总条数仍可能增加（本次 8→10、4→6），不等于“总数不变”。
- **大 prompt 成本/耗时**：写章/编辑 prompt 现含完整大纲（230 章约 3.7 万~6.3 万字符）+ 上一章全文；DeepSeek 前缀缓存可缓解重复计费，但完整大纲或上一章全文变化会使缓存失效；自检已瘦身（不用完整大纲）但本章全文更长（不再截断 12000）。真实费用/耗时未做 230 章大书实测。
- **v0.5.3 自动连写行为变化**：不再自动更新故事圣经/摘要，也不再写本地摘要兜底；需要摘要/圣经更新要在故事圣经抽屉手动点「更新故事圣经与摘要」；旧单章 JSON「根据最新章节更新」仍保留但不会被自动调用。
- **后台自检队列**：内存队列，进程重启丢失未排队/进行中的自检（不自动续跑，可手动重新自检）；同项目跨重启无持久化。前端轮询 1.5s，完成刷新有最多约 1.5s 延迟；当前章编辑中不强制刷新编辑器内容。自检失败只记日志/lastError 与 UI 轮询状态，不弹全局错误。
- **交接卡**：若模型漏写/写坏卡，正文照常保存、下一章自动回退全文（多花全文 token）；首章/上一章无正文没有上下文；卡总长限制靠提示词约束（未做硬截断），过长卡可能占用更多 token（解析器对字段做长度上限）。
- **打包与旧目录**：旧 win-unpacked 目录因 app.asar 锁仅部分删除；portable/Setup 为未签名构建（CSC_IDENTITY_AUTO_DISCOVERY=false）；桌面自测在隔离副本运行，未直接对 dist 启动器启动以免写入 dist/.deepfin-runtime / dist/data。打包产物哈希见上。
- **历史遗留**：旧单章 JSON 路径与旧 API、v0.5.2 对话工具编辑均保留；settings 仍接受 autoStoryBible 布尔但自动连写不再读取它。

## 五、提交
- 本地 git 提交见最终回报（不 push、不建 Release）。