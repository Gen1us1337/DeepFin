# 知鱼 DeepFin

> 本地优先的 AI 小说创作工作台。把喜欢的口味，写进下一本书。
>
> 英文名 **DeepFin** · 中文名 **知鱼** · 许可证 [PolyForm Noncommercial 1.0.0](LICENSE)

知鱼 DeepFin 是一个只在本机运行的 AI 小说创作工作台：读你喜欢的书、理解你的口味，再按你的口味陪你写下去。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测，不需要登录。

> **DeepFin** (知鱼) is a local-first AI novel-writing workbench for Windows and the browser: import and analyze the books you love, build a taste profile, then plan, draft, illustrate and export your own novels. All user data stays on your machine (`127.0.0.1` only, no telemetry, no login). Released under PolyForm Noncommercial 1.0.0.

> 普通用户？看这里：[普通用户使用说明（通俗版）](README-user.md)

**当前版本：v0.5.3（2027-01-02 完整大纲无损 + 前缀缓存布局 + 上一章全文/续写交接卡设置 + 后台一致性自检不阻塞 + 手动全量更新故事圣经与摘要（固定文本格式机械解析））** — 本地优先 AI 小说创作工作台：参考书库 → 单书口味分析 v2 / 逐章分析 → 文笔增强 S1–S6 → 关键词找情节 → 对话式创作台 → 画图工坊 → 章节插图 → 导出 TXT/MD/EPUB；Windows 桌面版（启动器 / 便携版 / NSIS 安装包）。变更记录见 [CHANGELOG.md](CHANGELOG.md)，当前发布说明与验证摘要见 [docs/RELEASE_NOTES_v0.5.3.md](docs/RELEASE_NOTES_v0.5.3.md)（v0.5.1 见 [docs/RELEASE_NOTES_v0.5.1.md](docs/RELEASE_NOTES_v0.5.1.md)，旧版本说明保留在 docs/ 对应版本）。

> **v0.5.3（2027-01-02）上下文/交接卡/后台自检/手动全量圣经更新**：
> - **完整大纲无损进 prompt**：写章（05）与编辑（续写/重写/扩写/润色）都把整份大纲（storyCore/mainPlot/foreshadowing/volumes 每卷每章的 index/title/goal/keyEvent/endHook/targetWords 等全部字段，不删不截断不抽样）放进 user 消息；顺序固定为稳定前缀（system → 完整大纲 → 故事圣经 → 口味档案 → 人物口吻卡）→ 边界行 → 易变动态区（世界观规则/原作素材/出场人物/口吻参照/伏笔/例句/前情摘要/上一章上下文/最近原文锚点/当前章指针/用户当前要求末尾）。大纲/稳定块不含章节号/时间戳，相邻两章在动态区前的前缀逐字相同。当前章指针「当前章：第 X 章《章名》｜目标｜关键事件｜结尾钩子｜目标字数」在动态区重复，并写明只写当前章不跳写不剧透、已写正文/故事圣经优先于大纲称呼细节不得改名改数字、动笔前核对上一章人物位置状态持有物数量。
> - **上一章上下文（设置项 `creation.prevChapterContext`，默认 `'full'`）**：full 把上一章（index-1，无正文往前找最近有正文章；第一章无）正文全文原样放动态区「上一章全文」，不截断不摘要；两种模式都去掉 recentAnchor，recap 从简（`omitPreviousText`）。handoff 用上一章的续写交接卡代替全文；卡有效条件=存在、版本==该章 currentVersionId、未 stale、含 timePlace/nextStart；无效/缺失/格式坏自动回退全文并记 warning。
> - **续写交接卡**：同一次 05/08 调用在正文后输出固定标记 `<<<HANDOFF_CARD>>>`…`<<<END_HANDOFF_CARD>>>`（段：章末时间地点/人物状态 4 列/欠账承诺/未结悬念/下一章承接点/注意事项，总长约 400~500 字）；本地 `splitChapterResponse` 用最后一个独立起始标记机械切分，标记前=正文、后=卡；卡不进正文、不算字数；解析失败/漏卡正文照常保存并记 warning。卡与版本绑定存于 version.handoff 与 chapter.handoff；手动编辑正文立即清空、重写/扩写/润色生成新卡绑定新版本、回滚版本清空（删除章节自然失效）→ 下一章回退全文。
> - **一致性自检**：设置页「每章写完后自动一致性自检」（`creation.autoConsistency`，默认 true，即改即存）；自动连写每章保存后把自检排入后台队列 `ConsistencyQueue`（同项目单 worker 串行、同章去重、不 await、不挡下一章）；结果写回 chapter.consistency（带 versionId），完成时若 currentVersionId 已变则丢弃并返回 stale；失败只记日志 warning。前端 1.5s 轮询 `GET /projects/:id/consistency-queue`：章节行显示「检查中…」、当前章显示自检进行中面板，完成后自动刷新成结果；保留手动重新自检。自检 prompt 只用当前章全文+本章大纲+前后各一章要点+故事圣经+前情，不用完整大纲。
> - **故事圣经与摘要改为手动全量更新**：自动连写不再自动更新圣经/摘要（`creation.autoStoryBible` 默认改 false，旧 true 也不再自动跑），也去掉本地摘要兜底。故事圣经抽屉新增「更新故事圣经与摘要」按钮 → `POST /story-bible/full-update` → 后台任务 `bible_full_update`：输入全部已写章节正文全文+完整大纲+现有圣经/摘要；模型按固定纯文本协议（`<<<BIBLE_FULL_UPDATE>>>`…`<<<END_BIBLE_FULL_UPDATE>>>`，固定段 [章节摘要] 每章一行 3 列 /[人物更新] 6 列/[新人物] 9 列/[时间线] 3 列/[伏笔] 4 列/[世界观] 2 列/[全书摘要]）回复；本地 `parseBibleFullUpdateText` 机械解析（不解析 JSON），缺起始标记/缺[章节摘要]/任一已写章缺摘要或章末为空 → 整次失败 MODEL_BAD_RESPONSE 不落盘；成功按章号覆盖 summary、合并 bible（保留 id/图片/history，时间线/世界观/伏笔/人物本地去重）。重复点击不堆积；旧单章 JSON 更新路径保留。
> - 验证（本轮按用户要求补跑）：`npm test` **187/187 通过**（约 85s；新增 `tests/v053-upgrade.test.mjs` 6 用例）；浏览器 E2E、desktop-smoke、真实模型冒烟（`tests/smoke/real-v053.mjs`，隔离数据/随机端口）结果与费用见 [docs/RELEASE_NOTES_v0.5.3.md](docs/RELEASE_NOTES_v0.5.3.md)。阶段一先出 `dist/win-unpacked-0.5.3` + 启动器 0.5.3.0 更新可运行 exe，再打 portable/Setup 0.5.3；旧 0.5.2/锁住的旧 win-unpacked 删不掉则跳过；保留 `dist/data` 与 `dist/.deepfin-runtime`。**不 push、不建 Release**。

> **v0.5.2（2027-01-02）对话 AI 作品编辑工具（修复「改大纲却要先确认大纲」）**：
> - 对话里说「把大纲改成…」「在大纲里加一章」「修改人物/世界观/伏笔」等，路由到带工具的对话循环（不再误判成写章节 → 不再报 OUTLINE_NOT_CONFIRMED）：AI 可先读大纲/故事圣经/章节列表/正文片段，再用白名单工具局部修改大纲（章节标题/目标/关键事件/钩子/预计字数、插入/删除章节、卷名、storyCore/mainPlot、伏笔增改）、故事圣经（人物/世界观/时间线/伏笔/storyCore/mainPlot）；局部补丁由服务端合并成全量后走既有 `OutlineService.updateOutline` / `BibleService.updateManual` 校验，保留章节正文/版本与人物图片/历史。
> - 人机协作模式修改大纲后仍为待确认（不自动确认），回复明确提示「大纲已修改，请确认后再写正文」；全自动模式保持自动确认；待确认时「写下一章/续写/重写/扩写/润色章节」仍按原规则 409 提示确认。
> - 工具协议：模型每轮输出一个 JSON 动作 `{"tool":"…","args":{…}}` 或 `{"tool":"finish","args":{"reply":"…"}}`；最多 6 轮 / 180s 预算；参数/工具/id 错误作为结果回给模型修正或如实告知，不让对话 500；工具只作用于当前作品，不能改设置/Key/删除作品/正文。
> - 系统提示词新增「可用方法与使用教程」（8 个工具的参数、id 来源、2 个示例、先读后改、出错处理、修改后汇报规则）；纯咨询仍走轻量回复。assistant 消息 `meta` 记录 toolCalls/changes/requiresConfirm，前端在消息下显示「已修改大纲：…」小标签并刷新大纲抽屉/人物/故事圣经与待确认状态。
> - 验证：`npm test` **181/181 通过**（约 81s；新增 `tests/chat-tools.test.mjs` 5 用例）；未运行 E2E/desktop-smoke/真实模型冒烟/截图。按新打包约定只构建 `--dir`（win-unpacked 0.5.2 + 启动器 0.5.2.0），不生成 portable/Setup；dist 清理旧 0.5.1 安装包并保留 `dist/data`、`dist/.deepfin-runtime`。详见 [docs/RELEASE_NOTES_v0.5.2.md](docs/RELEASE_NOTES_v0.5.2.md)。

> **v0.5.1（2027-01-02）创作台输入区收紧（只改 `.chat-composer`）**：
> - 原来常驻换行的 7 个快捷指令 chip 与独占一行的「本次模型：默认 · 思考：Auto」按钮，改为输入框上方同一行两个紧凑胶囊按钮：「快捷指令 ▾」（点开向上浮层菜单列出全部 7 条，点一条仍直接发送）与「本次模型 / 思考」（点开向上浮层：模型下拉 + 思考 5 档 + 重置默认 + 说明；仅本次消息有效、发送后恢复默认；busy/无大纲禁用不变）。
> - 展开面板改为向上绝对定位浮层（宽 `min(460px, calc(100vw - 96px))`、最高 `min(320px, 46vh)` 内滚），不占消息区高度；输入框、发送按钮位置与其它页面/后端接口均未动（模型未挪到发送键旁、整体宽度收敛仍未做）。
> - 同时清理旧包（dist 旧 0.4.2/0.4.3/0.5.0 portable 与 Setup、win-unpacked、latest.yml、builder-debug.yml；保留 dist/data 与 dist/.deepfin-runtime；tests/.tmp 旧构建/副本目录），重新打包 0.5.1：`DeepFin-0.5.1-portable.exe` 80,583,134 B SHA256 `5619abd8df48e2ba5966802fb14a992736e23d746fbfed70c06c9e42c21c390a`、`DeepFin-Setup-0.5.1.exe` 87,975,462 B `2aaecae0df3e979e5acd69e68ca9e673f4f614717a9dd957b8a3b2e88268bb0f`、`知鱼 DeepFin.exe` 14,336 B `35f9d170d7491a1732f45d0091d51d715bb82677d79d62b26e7fa260b76aff37`（0.5.1.0）。**本轮按用户要求只做语法检查 + 出包，未运行 npm test / E2E / desktop-smoke / 截图 / 真实模型冒烟**。详见 [docs/RELEASE_NOTES_v0.5.1.md](docs/RELEASE_NOTES_v0.5.1.md)。

> **v0.5.0（2027-01-01）关闭提示框不再双弹 · 入口化 + 放松排版 · 参考章节多选 · 连写限额 · 画图单张 · 去 AI 味 P0+P1**：
> - **关闭提示框**：新增 `CloseGate` 与 `close:ack` ack——应用内弹窗显示后立即向主进程确认，取消 1.5s 原生回退定时器；只有 1.5s 无 ack 才原生回退，原生已出后迟到 ack 发 `close:dismiss` 收起应用内框；重复点 × 不叠框不重开计时；按钮/活跃任务二次确认/最小化/取消/关闭不变。
> - **入口化 + 放松排版（只做三处）**：创作台顶部只留返回/作品名/状态/导出/删除，章节/人物/大纲/故事圣经/作品设置 5 个入口展开右侧浮层抽屉（中间对话/写作区占满）；画图工坊中间为生成结果+图片库+配置摘要，生成设置入右侧浮层抽屉；单书页顶部只留返回/书名/状态/主要分析按钮，其余书页级信息全入「书籍信息」抽屉；三处正文字号 14px、最小字号 12px、行高 1.6–1.75、按钮/输入/分段 36px、图标 ≥32px、气泡 12×16、chips gap 8、草稿卡不叠字、故事圣经/大纲字段单列、`.studio-page` 100% 高；无 zoom/scale、不降字号；1100×720/1263×812/1440×900/1920×1080 亮暗无横向滚动/重叠/裁切。
> - **参考章节多选**：画图工坊改「选择参考章节（可多选）」→ 按卷分组可搜索复选列表（上限 5、按章号顺序）→ 已选可移除 chips；后端 `chapterIds`（≤5 去重、超 5/非法 400、不存在 404、兼容旧 `chapterId`），每章 ≤1500 字/合计 ≤4500 字拼进提示词。
> - **全自动连写**：`limit`（all/正整数）+ `after`（pause/cancel）；只统计本次新写完章；达到 limit 后暂停（继续开新一批、计数清零）或优雅取消（stopReason=limit-cancel）；`POST .../auto-write/stop-after-chapter` 一次性「写完本章后暂停/取消」可撤销、不打断当前章；「立即取消」保留；前端连写卡新增本次连写/写完后分段、自定义 N 默认 5 并记住、待生效+撤销、结束文案区分。
> - **画图单张**：`artService.generateImage`/`characterService.generateImage` 显式 `n:1`（上游 batch_size=1），每次点击只调用一次、只保存一张；失败保留换尺寸/备用模型重试。
> - **去 AI 味 P0+P1**：CHAPTER_SYSTEM 换具体约束（1 主场景、2~3 动作+1 生活物件、禁情绪告知/微表情、对话像人、标签「他说/她说」、长短句、禁排比/段尾升华）；buildChapterMessages 加【人物口吻卡】【最近原文锚点】；EDIT_SYSTEM/buildEditMessages 续写读最后 1200 字+最近原文、前 2~3 句接住、不重起总结，润色保留语气词/口误/重复/停顿不改顺；buildRecap 上章结尾 800→1300 + 开头 300 字（短章给全文），新增 buildRecentAnchor（≤2400 字）；口味档案结论后附 2–4 条原文引文（≤80 字、跳金句）；例句短标签最多 3 条；大纲/人物提取 schema 新增可选 `speech_examples`（≤3 句）/ `speech_avoid`，validate/bible/character/work.js 清洗/持久化/可看可改；词表增补至 123 条 + 独立句式列表。
> - **真实 A/B（笔记 08 §5.9）**：deepseek-flash、温度 0.85、thinking=off、旧 vs 新各 2 章共 4 次调用全部成功；输入 old 2903→new 5466 tokens，输出 old 1350→new 1720；估算费用（flash 高峰价）old ¥0.0166 / new ¥0.0247 / 合计 ¥0.0413；自动计数两版均为 0，新版落地动作/生活细节更具体、篇幅更长；未做人工盲评（详见 [docs/RELEASE_NOTES_v0.5.0.md](docs/RELEASE_NOTES_v0.5.0.md)）。
> - **验证**：`npm test` **176/176**（70.4s）；浏览器 E2E **46/46 步**（350.4s，108 次截图/106 唯一路径；1100×720 与 1263×812 亮暗无横向溢出/重叠/裁切、最小字号 ≥12px、字号不缩小）；desktop-smoke **10/10**（62.7s；隔离副本、非 8787 端口；关闭框等 2.2s 单框 + ack 日志）；`docs/screenshots/` 共 **121 张**（105 浏览器/工作流 + 7 开发窗口 + 9 最终 exe）；真实 A/B 4 次 deepseek-flash 调用（估算合计 ¥0.0413，自动计数两版 0，新版细节更具体）；三个 exe 已复制到 `dist/`：`DeepFin-0.5.0-portable.exe` 80,580,228 B SHA256 `c7fa2cf1609be53d29feb5d55aee84802f0043abf74c6a2f594a16e59aea08a3`、`DeepFin-Setup-0.5.0.exe` 87,974,843 B `11f5821115f8f895dd77fc40cf1363e20f353dc82576e088a665b850d45a43c1`、`知鱼 DeepFin.exe` 14,336 B `8913e996f6e5f32aebe7cafed378b2d4ea384e5c20cc98430e37cbd7a9778d00`（0.5.0.0）；本地 commit（未 push、未建 Release）。详见 [docs/RELEASE_NOTES_v0.5.0.md](docs/RELEASE_NOTES_v0.5.0.md)。

> **v0.4.2（2027-01-01 含合并收尾）关闭提示框 + 默认窗口 1100×720 + 自适应修复 + 保存没权限修复 + 计划章数无上限**：
> - **关闭提示框（Electron）**：标题栏 × / Alt+F4 / 系统关闭统一被主进程拦截 → 应用内样式化弹窗（`public/js/closeDialog.js`，独立根节点不打断已打开的 modal）：**最小化到任务栏**（默认，保留窗口与所有后台任务）/ **关闭应用** / **取消**；有进行中任务（queued/running，全任务类型）时列出任务名/书名/进度，选「关闭应用」后二次确认「仍要关闭 / 最小化到任务栏 / 取消」；Esc/遮罩=取消；1.5s 未应答回退原生 `dialog.showMessageBox`；纯逻辑在 `electron/closeFlow.cjs`，IPC 白名单 `close:request / close:respond / close:dismiss`（preload `onCloseRequest / respondClose / onCloseDismiss`）。`before-quit` 放行避免递归；确认关闭后正常优雅关闭后端并释放端口。
> - **默认窗口**：`createWindow()` 1100×720（min 1100×720，原 1440×900）；按 `screen.getPrimaryDisplay().workArea` 用 `fitWindowBounds` 夹取并居中（小屏收敛 min）；无窗口 bounds 持久化。
> - **1100×720 自适应（不缩放、不降字号）**：单书页 `.report-page` 容器查询——宽屏保持「封面 72×96 + 信息 + 右侧操作」三栏；内容宽 ≤900px 时操作区（分析方式 select + 4 按钮）移到信息下方全宽横排左对齐、报告单列；封面 `flex:none; aspect-ratio:3/4` 不再被压缩；标题占满信息列（实测 672px、1 行）；`.bh-note` 等换行；全局 `.page-head/.page-actions/.book-foot/.book-card .book-top/.studio-tabs` 换行、设置页关于区长文本可换行。无 `zoom`/`transform:scale`/`-webkit-text-size-adjust`，所有既有字号不变（body 14 / 标题 23 / 主按钮 13.5 / tab 14 / 问卷选项 13 均与 1440 一致）。
> - **保存没权限修复**：桌面端所有导出/下载改走 Electron 主进程原生保存对话框（`preload.saveFile` → IPC `file:save` → `dialog.showSaveDialog` + 直接写文件；纯逻辑 `electron/saveFlow.cjs`）；默认目录按「桌面 → 下载 → 文档」真实可写探针，都不可写用 `<dataDir>/exports`；写入遇 EACCES/EPERM/EROFS/EBUSY/EISDIR 自动改存 `<dataDir>/exports`（重名 ` (2)`）并弹应用内提示显示完整路径（可复制/知道了）；`public/js/download.js` 新增 `saveBlob`（`downloadWithAuth`、我的口味卡片、作品/单章导出、画图下载统一；浏览器仍 `<a download>`）；成功 toast「已保存：文件名」，取消静默，失败中文错误；`DEEPFIN_SAVE_DIR` 仅自动化测试钩子。
> - **计划章数无上限**：大于 1 的整数（≥2，不设上限），默认仍 12；`workModal` min=2/无 max、`projectService` 创建与 PATCH 提交时校验（未携带时保留旧值，兼容旧数据 1 或 >100）；`sanitizeOutline` 与 `outlineService.updateOutline`、`work.js` 大纲编辑弹窗不再写死 20 卷/100 章，按 `Math.max(100, plannedChapters, 既有)` 动态放宽（计划 250 章可保存 25 卷/120 章大纲）。
> - **验证**：`npm test` **163/163**（100.3s；新增 `tests/close-flow.test.mjs` 5 用例、`tests/save-flow.test.mjs` 6 用例、`tests/planned-chapters.test.mjs` 4 用例）；浏览器 E2E **46/46 步通过**（305.6s；84 次截图/82 个浏览器 PNG；docs/screenshots 共 **95 张** = 82 浏览器 + 7 最终 exe + 6 开发 Electron；新增 `{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`、`desktop-exe-close-dialog.png` 与 `desktop-exe-save-fallback.png`；新建作品步骤补充计划章数属性/文案/填 1 报错断言；JS/CSP 违规 0、非预期 console.error 0）；最终 exe `desktop-smoke` **10/10**（65.2s；默认窗口 1100×720、关闭弹窗取消/最小化/关闭应用 → exit 0 端口释放；新增原生保存步骤：Markdown 落盘 + toast，只读目标回退 data/exports 并弹改存提示/复制路径；隔离副本，未碰用户进程/dist/data）；真实模型调用 **0**；未联网查资料；不推 GitHub、不建 Release。详见 [docs/RELEASE_NOTES_v0.4.2.md](docs/RELEASE_NOTES_v0.4.2.md)。
>
> **v0.4.1（2027-01-01）导入参考书弹窗内嵌「口味问卷（选填）」**：
> - **位置与折叠**：打开导入弹窗时并行 `GET /api/v1/taste/questionnaire`（失败不阻塞导入，可重试）；idle（选文件）在 dropzone 下方、done（导入成功）在评分/说明之后，默认折叠（标题「口味问卷（选填）」+ 说明 + 「填写口味问卷」/已有答案「修改问卷答案」/展开「收起问卷」）；展开后在弹窗内原地做文心核心 10 题（弹窗 body 滚动、不嵌套滚动弹窗；已保存答案预填并标「已填写，可修改」）；答案存 state，点星/导入成功重绘不丢；草稿沿用 localStorage `deepfin.questionnaireDraft.v1`。
> - **随「完成并保存」一起保存**：并发 `PATCH /books/:id {userRating,userNote}` + 问卷请求——仅本次改动过问卷且答案非空 → `POST /taste/questionnaire`；把已保存答案全部清空 → `DELETE /taste/questionnaire`；未碰问卷不发请求（不重复调模型）；保存中按钮禁用并显示「正在生成临时口味画像…」/保存中 + 问卷区状态；部分失败保留弹窗与已成功一侧、重试只重发失败侧；成功 toast「已保存评分、说明和口味问卷」（fallback 追加提示）否则「已保存评分与说明」；「跳过」不写任何内容；「再次导入」重置问卷区并重新加载。
> - **复用与边界**：`public/js/questionnaire.js` 抽出可复用导出（`questionnaireItemsHtml / normalizeAnswers / collectAnswers / validateAnswers / applyQuestionnaireInput / applyQuestionnaireChange / syncQuestionnaireDom / 草稿读写`），导入弹窗与我的口味页弹窗共用同一套渲染/交互；**侧栏导航与「我的口味」页入口保持原样**（此前 W28 新增入口方案作废未实施）；后端接口/题目/数据格式无变化。
> - **验证**：`npm test` **148/148**（100.8s；新增 v0.4.1 单元用例：问卷可复用逻辑）；浏览器 E2E **45/45 步通过**（305.7s；74 次截图/72 个浏览器 PNG；docs/screenshots 共 **83 张**；新增 `{light,dark}-import-questionnaire-collapsed/expanded.png`、`light-import-questionnaire-done.png` 并重拍 `{light,dark}-taste-questionnaire.png`；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志））；最终 exe `desktop-smoke` **9/9**（见 [docs/DESKTOP.md §18](docs/DESKTOP.md)）；真实模型调用 **0**；不推 GitHub、不建 Release。详见 [docs/RELEASE_NOTES_v0.4.1.md](docs/RELEASE_NOTES_v0.4.1.md)。
>
> **v0.4.0（2027-01-01）口味分析增强**：
> - **报告页原地编辑/删除 + 结论反馈**：总体画像、文风/结构/内容条目、雷点（标签 chips 带 × 可直接删）、偏好情节类型、文风评分、视角/角色口吻都可原地小编辑/删除（引文手动编辑、不校验原文；保存只 PUT 变化层并保留未改引文）；每条要点/雷点/情节类型旁「准 / 不准」→ `profile.feedback`（仅反馈不算手动编辑）；重新分析/总评把「不准」结论作为校准提示注入（user 末尾，不破坏固定前缀缓存）并保留反馈。
> - **章节级结果可改/可删**：`PUT /api/v1/books/:id/chapters/:index/analysis`（白名单字段，404/400/409，`manualEdited`，保留 `analyzedAt`；已有总评→`profileStale`）；章节分析 tab「编辑本章分析」弹窗 + 已手动修改徽标；总评以修改后的记录为准。
> - **导入评分 + 我的说明 → 补充说明 → 全局评分加权**：meta 新增 `userRating`（1–5 或 null）/`userNote`（≤1000）/`userMetaUpdatedAt`；导入成功结果卡可选星级与说明（完成并保存 / 跳过）；书页头部点星/说明弹窗；书库书卡显示星级与说明；`analysis.supplement` 末尾维护系统块 `【我的评分与说明（系统生成…）】`，只同步该块、不覆盖用户手写（`autoSupplementText`；找不到旧块则追加；清空移除；>4000 字 400）；03 全局提示词新增评分加权规则（4–5 星权重≈1.5–2 倍、1–2 星作雷点/反例、未评分中性、note 优先）；`global.books` 记录 rating/note。
> - **S2 章节忽略**：`PUT /books/:id/chapters/:index/ignored`；`meta.analysis.ignoredChapters`；忽略章节在进度中记 skipped（不计 need/pending/done），逐章/整本/总评/例句都跳过；关键词结果标「已忽略」默认不勾选/禁用分析；忽略或恢复后已有总评→profileStale；章节 tab 行内忽略/恢复 + 筛选「已忽略」。
> - **S3 档案版本备份/回滚**：`data/books/<id>/profile-versions/` 保留最近 10 版（重新分析/总评/手动编辑/恢复前自动快照；仅 feedback 不快照）；`GET /books/:id/profile/versions`、`GET .../:vid`、`POST .../:vid/restore`（恢复前先备份当前）；报告「历史版本」弹窗列表/预览对比/内联确认恢复。
> - **S4 多书对比 + 口味时间线**：`GET /taste/compare?ids=`（2–4 本，纯本地）；我的口味页并排对比总体画像/评分/说明/字数/文风评分表/偏好情节类型/雷点，按集合交集并集突出共同点与差异；时间线按 analyzedAt 排列评分/画像/偏好标签；≥2 本自动选前 2 本。
> - **S6 导出口味卡片**：`我的口味卡片.md` + 自包含可打印 HTML（内联 CSS、E 亮色 / F 暗色可选、@media print、来源标注问卷/书籍、来源书与评分、平均文风评分）。
> - **S5 冷启动口味问卷（文心核心 10 题已替换占位题，版本 `wenxin-2027-01-01`）**：题目独立于 `src/taste/questionnaireQuestions.js`（后续只替换数据文件）；通用渲染器（multi/single/scale/text、maxSelect、hint、localStorage 草稿、跳过/清空/重做）；`GET/POST/DELETE /api/v1/taste/questionnaire` → `taste.global` 生成临时全局画像（`source:'questionnaire'`, `provisional:true`；未配置模型本地模板兜底 + 提示）；存 `data/taste/questionnaire.json`；重做覆盖 current 并保留 history；无真实全局画像时作为注入画像，有真实画像时作问卷参考补充进 03 归纳；我的口味页入口/临时画像卡/重新做问卷。
> - **验证**：`npm test` **147/147**（94.8s；新增 `tests/v040-taste-enhance.test.mjs` 7 用例）；浏览器 E2E **44/44 步通过**（233.4s，本轮 67 张截图，docs/screenshots 共 **78 张**；新增 3 步 v0.4.0；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志））；最终 exe `desktop-smoke` **9/9**（见 [docs/DESKTOP.md §17](docs/DESKTOP.md)）；真实模型调用 **0**；不推 GitHub、不建 Release。详见 [docs/RELEASE_NOTES_v0.4.0.md](docs/RELEASE_NOTES_v0.4.0.md)。
>
> **v0.3.2（2027-01-01）紧急缺陷修复：536 章大书点「开始分析 / 立即总评」无反应、卡在 1%**：
> - **根因**：v0.3.0 `_plainChapters` 对 536 章逐章串行调用 `readChapterTextFile`，每次重读并解析 4.75MB `chapters.json` 两次（约 1072 次解析 ≈5GB）并阻塞事件循环；`startAnalysis`/`startSummarize` 预检也先走它 → POST 长时间不返回（无进度条可显示）；已创建任务在任务内再次调用 → 卡 progress 1「任务开始」。
> - **读取优化**：`BookStore` manifest 有效且长度=meta.chapterCount 时不再读 chapters.json；`readChapterTextFile` 不再先 getChapters；新增 `readChapterTextFiles`（受限并发 16 批量读 txt）与 `getChapterMetaList`（manifest 轻量元数据）；`ensureChapterSplitFiles` 去掉每次都解析大 JSON 与 O(n²) find（Map 校验，缺失才重建）；`_plainChapters` 改为 ensure 一次 + getChapters 一次 + 批量读 txt；`startAnalysis`/`startSummarize`/`startChapterAnalysis` 预检改用轻量元数据（空章 skipped/ANALYSIS_NOTHING_TO_DO 等行为不变）。
> - **前端即时反馈**：点「开始分析 / 立即总评」后 POST 返回前按钮立即禁用、被点动作显示 spinner+「准备中…」、状态条「正在准备分析/总评…请稍候」；超过 2 秒追加「大书首次读取需要一点时间，请稍候」；返回/失败后恢复（原有错误/接管/确认行为不变）。
> - **验证**：`npm test` **140/140**（69.6s；新增 `tests/chapter-read-perf.test.mjs` 3 用例：320 章仅 1 次 getChapters/批量读/预检不读 chapters.json/损坏 chapters.json 快路径/缺失回退/改名同步）；真实副本复现（官方 deepseek-flash，费用估算 ¥0.0335）：残留任务启动后 interrupted，GET 书首次加载 218ms，**POST /analyze 38ms**、**1170ms** 进度 3% preparing、首批 3 章（默认 9000 字≈8610 字，1 次 map）**5746ms** 完成 progress 5%，取消→cancelled；**POST /summarize 20ms**、**469ms** 进度 68% summarizing、最终 completed 100%；未动原 dist/data。浏览器 E2E **41/41 步通过**（181.6s，50 张浏览器截图；新增 500 章大书步骤验证准备中按钮/spinner/2s 慢提示与 3 秒内进度卡，开始分析 527ms、立即总评含 2.2s 人为延迟 2733ms 出现进度卡；JS/CSP 违规 0、非预期 console.error 0）；桌面 exe `desktop-smoke` **9/9 步通过**（50.0s，启动 33.1s，5 张 `desktop-exe-*` 截图更新，见 [docs/DESKTOP.md §16](docs/DESKTOP.md)）。详见 [docs/RELEASE_NOTES_v0.3.2.md](docs/RELEASE_NOTES_v0.3.2.md)。
>
> **v0.3.1（2027-01-01）删除入口补齐（已重新打包三个 exe）**：
> - **参考书库每张书卡**新增始终可见的「删除」按钮（trash 图标 + “删除”文字 + title/aria-label；键盘可用、危险色 hover/focus；不再嵌套在链接内）；确认框「删除这本书？」含书名 + 明确级联提示（原文件备份与章节正文、`chapters/` 独立 txt 与索引、口味档案、章节分析记录/检查点、口味例句与向量、分析会话；**删除后不可恢复**）；确认后调 `DELETE /api/v1/books/:id`（请求中按钮禁用防重复）→ 成功 toast「已删除《书名》」+ 刷新卡片/统计条/筛选计数/侧栏「我的参考书」，失败中文提示（分析中 409 →「这本书正在分析中，请先取消分析再删除。」；404 刷新）。
> - **侧栏「我的参考书」**每项加低调小删除图标（不触发导航，同样确认+删除）。
> - **我的作品页**每张作品卡与**侧栏「作品目录」**每项加「删除」入口；确认框「删除这部作品？」含作品名 + 章节/版本、大纲、故事圣经、人物图鉴、图片库、对话/全自动连写状态等整作品目录（不可恢复；参考书库不受影响）；成功 toast「已删除作品《书名》」并刷新列表/统计/侧栏；运行中任务 409 提示先停止/等待（全自动连写/大纲生成）。
> - **创作台「删除作品」**保留并统一走 `public/js/deleteFlow.js`（确认文案/不可恢复提示/409 提示/请求禁用/成功 toast 与卡片、侧栏一致）。
> - **后端级联清理**：书删除整目录（含 `chapters/`、档案、章节分析、会话、源文件）并清理口味例句及向量；作品删除整目录（含 `images/` 等）；目录删除失败或仍有残留时返回明确 500 中文错误，例句库清理失败也明确报错；无新接口。
> - **验证**：`npm test` **137/137**（67.5s；新增 `tests/delete-flow.test.mjs` 2 用例覆盖目录级联/例句向量/404/409）；浏览器 E2E `smoke:ui` **40/40 步通过**（164.2s，50 张浏览器截图，docs/screenshots 共 61 张；JS 异常/CSP 违规 0，非预期 console.error 0（2 条为测试主动触发的 401/409 网络日志）；新增 `{light,dark}-delete-confirm-{book,work}.png` 4 张截图）；桌面 exe `desktop-smoke` **9/9 步通过**（48.7s，5 张 `desktop-exe-*` 截图更新，见 [docs/DESKTOP.md §15](docs/DESKTOP.md)）。详见 [docs/RELEASE_NOTES_v0.3.1.md](docs/RELEASE_NOTES_v0.3.1.md)。本次**未推送 GitHub、未创建 Release**。
>
> **v0.3.0（2027-01-01）省 Token 专项**：
> - **机械拆章（纯本地）**：导入 TXT/EPUB 时为每章生成独立 `chapters/第NNN章-标题.txt` + `chapters/index.json`；旧书首次加载/首次分析前自动幂等补拆分；章节标题/正文更新同步改名/重写 txt；不调用 AI、不花 token。
> - **分批发送（取代短章合并）**：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`（1–10 章、3000–20000 字）；相邻累计封批、单章超限独立；旧 `shortMerge` 自动迁移。固定 JSON `{"chapters":[{index,…}]}` 本地按 index 回填；缺章/降级章只单独重试；缺章不重发成功章；`content_filter` 不盲目重试。
> - **每本书独立分析会话**：`analysis-session.json`（固定 system 前缀指纹 + ≤320 字滚动摘要 + 批次数/revision）；滚动摘要/本批章节/文笔硬指标都在 system 之后，`metricsDigest` 不进 system；提示词版本/slim/补充/书名变化或重置时重建；`GET /api/v1/books/:id/analysis-session`。
> - **精简 schema 与上下文 + 引文降级**：逐章紧凑字段上限；`slimContext`（画像 420/补充 300/硬指标 360 字）默认开；`lenientQuoteDegrade` 默认开（坏引文/字段本地降级不整章重试，关闭则按 maxMapRetries 单章重试）；仅 `taste.map` 默认关思考（旧保存配置首次迁移 off，之后尊重用户修改；其余任务默认不变）。
> - **用量/费用与省钱预设**：`normalizeUsage` 采集缓存命中/未命中/reasoning；官方 DeepSeek flash 价目估算（命中 0.04/0.02、未命中 2/1、输出 8/4 元/百万 tokens，高峰/空闲；仅官方通道估算）；书页显示分析前估算、本次用量（输入/缓存命中/未命中/命中率/输出/推理/费用）与会话信息；设置页「一键应用省钱推荐配置」（确认后一次 PUT，不改通道/模型/密钥；outline/chapter.write/chapter.revise 强度不变）；写作端大纲/章节/编辑/一致/人物/圣经/对话提示词改为稳定前缀在前、易变内容/用户指令在后。
> - **真实冒烟（dist/data 副本，未动原数据）**：272 章书 4 个相邻短章（index 3,4,5,7，8897 字）默认 4 章/9000 字 + taste.map off → **1 次 map 调用**，按章回填全部 done/引文逐字通过；prompt 7,389（缓存命中 7,168）/completion 1,134，每章约 1,847 输入/284 输出 tokens（旧样本 5,035/2,546：输入 −63.3%、输出 −88.8%）；272 章立即总评（taste.reduce=low）成功：reduce 2 次（32768→65536 兜底），任务 usage calls=2/prompt 77,640/completion 23,145/reasoning 15,047/cacheHit 38,656；费用估算 ¥0.2647；档案四层 6/5/5/4、S2 10 维、S6 6 项、150 条例句全部嵌入。真实文本调用合计 5 次（含 1 次脚本断言误报后的重跑 map；另 1 次辅助调用），估算总费用约 ¥0.299（不含 embedding，以官方账单为准）。详见 [docs/RELEASE_NOTES_v0.3.0.md](docs/RELEASE_NOTES_v0.3.0.md) 与 [docs/DEVELOPMENT.md §21](docs/DEVELOPMENT.md)。
> - **验证**：`npm test` **135/135**；浏览器 E2E `smoke:ui` **39/39 步通过**（152.4s，46 张浏览器截图，JS/CSP/console.error 0）；桌面 exe 自测 最终 exe `desktop-smoke` **9/9 步通过**（47.8s，5 张 `desktop-exe-*` 截图更新，见 [docs/DESKTOP.md §14](docs/DESKTOP.md)）。本次**未推送 GitHub、未创建 Release**。
>
> **v0.2.1（2027-01-01）缺陷修复（v0.3.0 继续包含）**：
> - **272 章大书「立即总评」根治**：真实复现确认 `taste.reduce` 配置 `deepseek-flash` + `thinking=high` 时，旧 `max_tokens=8192` 被 reasoning tokens 全部耗尽（两次均 `finish_reason=length`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`，prompt 39,059 tokens/次），没有可解析 JSON。现改为：章节记录按体量自适应抽样（≤60 章且 JSON ≤80,000 字符）；首次 `max_tokens=32768` 并尊重任务思考强度；若仍遇预算/截断/空内容/JSON 类失败，自动以 `max_tokens=65536` + 临时关闭思考（`thinking:'off'`，不写回设置）兜底重试至少 1 次；失败调用若上游已返回 usage 也计入用量；错误 `details` 保留 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`；profile.stats 新增 `reduceInputChars`/`reduceBudgetFallbackUsed`。真实用户书副本（272 章）总评成功（任务 completed 78.7s：首轮 32768/high 被上游以 `content_filter` 空内容返回，32k→64k+off 兜底成功，完整四层/S2 10 维/S6/150 条例句向量/全局更新）；详见发布说明。
> - **总评失败后状态/UI 自洽**：`_markFailure` 如实写 `lastRun={taskId, mode:'summarize', status:'failed', usage, chaptersDone/Failed/Total, basedOnChapters, error}`、`lastError`（带 mode/causeCode/finishReason）与章节进度；不再残留旧 cancelled 逐章记录；章节检查点、旧档案与 `profileStale` 保留。书页失败卡改为「总评失败（章节分析已保留）」并说明“不需要重新分析章节”，主按钮「重试总评」/「立即总评」均重试总评；头部“上次运行”中文化并附原因；总评取消卡同样走总评。
> - **设置页「测试连接」确定性修复**：`testConnection` 显式关闭思考（DeepSeek 官方 `reasoning_effort:'none'`）、`max_tokens` 16→64、`temperature:0`、非空 content 即成功（不要求 “OK”）、空内容/瞬时错误自动重试 1 次（300ms）、鉴权/参数错误不重试；上游拒绝思考参数时自动剥离后重试（非思考型自定义通道不误失败）；设置页通道测试 `/channels/test` 与旧 `/models/test` 共用该实现。官方 DeepSeek 连续 3 次实测成功（820/392/433ms，每次 11/1 tokens，reasoning 0）。
> - **v0.2.1 验证（历史记录）**：`npm test` 127/127；浏览器 E2E 39/39（206.7s，46 张浏览器截图，JS/CSP/console.error 0；新增总评失败状态步骤与设置页测试连接截图）；真实 272 章总评成功；真实测试连接 3/3；最终 exe 的 `desktop-smoke` 结果见 [docs/DESKTOP.md §13](docs/DESKTOP.md)。
>
> **v0.2.1 补充细节**：
> - **272 章大书「立即总评」根治**：真实复现确认 `taste.reduce` 配置 `deepseek-flash` + `thinking=high` 时，旧 `max_tokens=8192` 被 reasoning tokens 全部耗尽（两次均 `finish_reason=length`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`，prompt 39,059 tokens/次），没有可解析 JSON。现改为：章节记录按体量自适应抽样（≤60 章且 JSON ≤80,000 字符）；首次 `max_tokens=32768` 并尊重任务思考强度；若仍遇预算/截断/空内容/JSON 类失败，自动以 `max_tokens=65536` + 临时关闭思考（`thinking:'off'`，不写回设置）兜底重试至少 1 次；失败调用若上游已返回 usage 也计入用量；错误 `details` 保留 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`；profile.stats 新增 `reduceInputChars`/`reduceBudgetFallbackUsed`。真实用户书副本（272 章）总评成功（任务 completed 78.7s：首轮 32768/high 被上游以 `content_filter` 空内容返回，32k→64k+off 兜底成功，完整四层/S2 10 维/S6/150 条例句向量/全局更新）；详见发布说明。
> - **总评失败后状态/UI 自洽**：`_markFailure` 如实写 `lastRun={taskId, mode:'summarize', status:'failed', usage, chaptersDone/Failed/Total, basedOnChapters, error}`、`lastError`（带 mode/causeCode/finishReason）与章节进度；不再残留旧 cancelled 逐章记录；章节检查点、旧档案与 `profileStale` 保留。书页失败卡改为「总评失败（章节分析已保留）」并说明“不需要重新分析章节”，主按钮「重试总评」/「立即总评」均重试总评；头部“上次运行”中文化并附原因；总评取消卡同样走总评。
> - **设置页「测试连接」确定性修复**：`testConnection` 显式关闭思考（DeepSeek 官方 `reasoning_effort:'none'`）、`max_tokens` 16→64、`temperature:0`、非空 content 即成功（不要求 “OK”）、空内容/瞬时错误自动重试 1 次（300ms）、鉴权/参数错误不重试；上游拒绝思考参数时自动剥离后重试（非思考型自定义通道不误失败）；设置页通道测试 `/channels/test` 与旧 `/models/test` 共用该实现。官方 DeepSeek 连续 3 次实测成功（820/392/433ms，每次 11/1 tokens，reasoning 0）。
> - **验证（2027-01-01 实际运行）**：`npm test` **127/127**；浏览器 E2E **39/39**（206.7s，46 张浏览器截图，JS/CSP/console.error 0；新增总评失败状态步骤与设置页测试连接截图）；真实 272 章总评成功；真实测试连接 3/3；最终 exe 的 `desktop-smoke` 结果见 [docs/DESKTOP.md §13](docs/DESKTOP.md)。
>
> **v0.2.0 主要特性（2027-01-01 阶段 1–3，v0.2.1 继续作为基线保留）**：
> - **模型与思考**：多提供商通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义；测试连接、拉取模型、模型能力标签）；**16 个任务**按能力分配模型 + 思考强度滑块（Auto/Off/Low/High/Max；DeepSeek 官方映射 `auto` 不传、`off→reasoning_effort:none`、`low/high/max` 同值）；本次临时切换 override（创作台、画图工坊/人物生图、单书分析）；旧 `textModel/imageModel/embedding` 配置首次加载自动迁移为通道；主题自动保存 + 跟随系统；Electron 圆角无边框窗口 + 自绘标题栏；本轮兼容性调整（构建使用本地 Electron 33.4.11 分发，避免网络下载卡住）。
> - **单书分析 v2**：默认「逐章分析」（相邻短章 ≤1500 字合并为一批、每批 ≤6000 字、并发 1–4 默认 3；每章完成即写 `chapter-analyses.json` 检查点；逐章引文逐字校验/降级）；保留「整本分析」；单章 `POST /books/:id/chapters/:index/analyze` 与批量 `POST /books/:id/chapters/analyze {indexes}` 不自动总评、只标 `profileStale`；「立即总评」`POST /books/:id/summarize`（≥1 章完成即可；全部完成自动总评一次）；取消/失败/重启后保留检查点，「继续分析」只补未完成章节，「重新开始」清空重做；`lastRun.usage` 记录调用次数/tokens/向量次数/耗时，书页显示「N 次调用 · 输入 X / 输出 Y tokens · 用时 Z 秒」。
> - **文笔增强 S1–S6**：S1 文笔硬指标（纯本地：句长/对话占比/标点/人称/比喻/成语文言/高频意象/章末钩子 → `styleMetrics.json` + 报告「文笔指纹」）；S2 文风打分 10 维 0–10 分 + 权重 + 依据 + 引文（报告分数条，可手动编辑）；S3 场景化例句（11 种 `sceneType`，检索/写作上下文按场景优先）；S4 AI 腔/套路词（内置词表可改/恢复默认，确定性扫描展示命中与上下文，生成/润色/重写提示词自动附带避免约束）；S5 文风贴合度自评（`style.fit`，默认关；本地 5 项指标 + 可选 LLM 评审，结果写 `chapter.styleFit`）；S6 视角/角色口吻档案（`profile.povStyles`，写作上下文按名称注入）。
> - **关键词找情节（阶段 3）**：单书页第三个 tab；**本地确定性检索**（中文不分词子串、英文词边界、重叠不重复、权重 1–3、标题命中加权、覆盖率与邻近度、Lucene IDF + BM25 饱和 `k1=1.2,b=0.3`；0–100 相对最高章，**不是概率**；高亮片段）；排除词过滤、至少命中 N 个关键词、Top N/全部（≤1000）；逐词 `keywordStats`（df/IDF、单字、低区分度提示）；**AI 关键词建议**（`keywords.suggest`，可选，8–12 个候选，可编辑/勾选/全选加入，不覆盖已有关键词）；结果行显示已分析/未分析状态，默认跳过已分析章节，勾选后批量章节分析（不自动总评），完成提示「立即总评」；272 章 111.5 万字 / 4 词约 0.4s；未配置模型/未分析的书也能本地检索。
> - **界面**：单书页三 tab（口味报告 / 章节分析 / 关键词找情节）；头部主按钮按状态切换 + 分析方式 + 分析选项 + 立即总评；设置页「模型与思考」「分析与文笔」分区；创作台章节视图 S4 套路词与 S5 贴合度面板；亮/暗双主题（E/F token）、无内联样式、CSP 零违规。
> - **验证**：`npm test` **123/123**；浏览器 E2E `real-ui.mjs` **38/38**（JS 异常 0 / console.error 0 / CSP 违规 0；43 张浏览器截图）；桌面 exe 自测见 [docs/DESKTOP.md §12](docs/DESKTOP.md)；真实 `smoke:keywords` **4/4**（`deepseek-flash` 1 次调用，输入 640 / 输出 425 tokens；本地检索 0 模型调用）；阶段 2 真实 `smoke:chapter` 7/7 记录保留。详细说明：[docs/API.md §18](docs/API.md)、[docs/ARCHITECTURE.md §23](docs/ARCHITECTURE.md)、[docs/FRONTEND.md §13](docs/FRONTEND.md)、[docs/DEVELOPMENT.md §19](docs/DEVELOPMENT.md)、[docs/MODELS.md §10](docs/MODELS.md)。

**v0.1.0 核心能力一览**（详细见下方「功能特性」）：
- 参考书库（TXT / EPUB 原生解析，PDF/DOCX 走插件占位）→ 单书口味分析（01/02）→ 「我的口味」全局画像（03）+ 例句库（向量/本地关键词/混合检索）。
- 对话式创作台（`#/work/<id>`）：大纲生成/编辑/确认、对话写章与改写、章节在线编辑与选段插图、版本对比/恢复、一致性自检与按建议修、故事圣经、人物图鉴、全自动连写、单章/全书导出 TXT、MD、MD-ZIP、EPUB 3。
- 画图工坊（`#/art`）：给作品人物或自由创作出图，AI 写可编辑画面情节描述，15 个画风预设（含 6 个二次元）+ 用户画风提示词优先 + 作品默认画风，项目图片库、插入章节、人物图鉴形象图联动。
- 参考书 EPUB 导入插图并试读显示；插件市场；亮/暗双主题；人设口吻（只换口吻不改数据/正文）；API Token；自动更新检查（只检查不自动覆盖）。

- **画图工坊（`#/art`，侧栏第 6 个主导航）**：按作品选择主要人物（来自故事圣经/人物图鉴；没有人物可一键「提取人物」）或「自由创作」；AI 先写一段约 80–200 字、**可随意修改**的「画面情节描述」（人物模式参考人物设定/外貌/作品大纲/可选参考章节/补充想法；自由创作可让 AI 把已有描述写得更具体）；**15 个画风预设**（二次元：国风二次元、日系二次元、赛璐璐、厚涂二次元、韩系半厚涂、二次元立绘；常见：水墨、国风工笔、写实摄影、水彩、油画、像素、赛博朋克、暗黑幻想、绘本），点预设填入画风提示词后可自由改写/追加，**用户自己的画风提示词优先级最高**；可把当前画风「设为当前作品默认画风」/清除，之后该作品生成自动带出；竖图 1024×1536 / 方图 1024×1024 / 横图 1536×1024；走设置里的画图模型（预设硅基流动 Z-Image-Turbo，失败自动备用 Kolors）。生成结果展示在右侧：可放大、编辑并保存图注/画面情节描述、**重画**（同描述/画风再生成一张）、复制描述、下载、删除、**插入到章节**（选章节 → 文末追加图片标记并生成新版本，之后可去章节编辑微调）。下方项目图片库含全部图片（人物图/自由创作/本地上传/人物形象图），可筛选、点开详情、上传本地图（PNG/JPG/WEBP）；记录画风/预设/用户提示词/最终 prompt/模型/宽高/时间/来源。未配置画图模型时明确引导去设置；未配置文本模型时仍可手写描述再画图。详见 [docs/FRONTEND.md §10](docs/FRONTEND.md) 与 [docs/API.md §15](docs/API.md)。
- **人物图鉴联动**：创作台人物详情里的「生成形象图」也走新流程——可先生成/修改「画面情节描述」、选择画风预设与提示词，再出图作为该人物当前形象图并进入同一项目图片库（`source:'character'`）；「上传本地图片」保持可用。
- **图片库扩展**：新增 `sceneDescription`（画面情节描述）、`styleName/stylePrompt/stylePresetId`、`requestedModel/fallbackUsed/size/aspect/freeform`、真实 `width/height`（PNG/JPEG/WEBP/GIF 头解析）；`PATCH /images/:id` 可改图注与情节描述；图片库与人物图鉴/章节插图/导出继续共用。
- **Windows 桌面版**：`dist\知鱼 DeepFin.exe`（启动器）/ `dist\DeepFin-0.1.0-portable.exe`（免安装便携版）/ `dist\DeepFin-Setup-0.1.0.exe`（NSIS 安装包）已按里程碑 5 重新打包；启动器→便携版实测可进入创作台与画图工坊（见 [docs/DESKTOP.md §9](docs/DESKTOP.md)）。
- **此前里程碑仍全部可用**：对话式创作台（章节编辑、选段插图、版本、一致性自检、全自动连写、单章/全书 TXT/MD/MD-ZIP/EPUB 导出、含图 EPUB 导入）、正式前端各页面（参考书库/口味报告/我的口味/我的作品/设置/插件市场）、创作引擎后端、口味分析、插件框架等。

![参考书库（亮色）](docs/screenshots/light-library.png)
![画图工坊（亮色）](docs/screenshots/light-art-main.png)
![画图工坊 · 图库（亮色）](docs/screenshots/light-art-gallery.png)
![画图工坊 · 图片详情（暗色）](docs/screenshots/dark-art-detail.png)
![画图工坊 · 插入章节（暗色）](docs/screenshots/dark-art-insert.png)
![对话式创作台 · 对话（亮色）](docs/screenshots/light-studio-chat.png)
![章节在线编辑 · 插图（亮色）](docs/screenshots/light-studio-edit.png)
![桌面 exe 实测：进入画图工坊](docs/screenshots/desktop-exe-art.png)
![v0.2.0 设置 · 模型与思考（亮色）](docs/screenshots/light-settings.png)
![v0.2.0 设置 · 任务分配与思考滑条（暗色）](docs/screenshots/dark-settings.png)
![v0.2.0 单书本次分析选项（亮色）](docs/screenshots/light-book-analysis-override.png)
![v0.2.0 创作台本次模型（亮色）](docs/screenshots/light-studio-override.png)
![v0.2.0 桌面圆角窗口 + 自绘标题栏（亮色，开发模式 Electron）](docs/screenshots/desktop-window-light-library.png)
![v0.2.0 桌面圆角窗口 · 设置页（暗色，开发模式 Electron）](docs/screenshots/desktop-window-dark-settings.png)
![v0.2.0 阶段 2 单书页 · 章节分析 tab（亮色）](docs/screenshots/light-book-chapters.png)
![v0.2.0 阶段 2 单书页 · 文笔指纹 / 文风打分 / 视角口吻（暗色）](docs/screenshots/dark-book-report-style.png)
![v0.2.0 阶段 3 单书页 · 关键词找情节（亮色）](docs/screenshots/light-book-keywords.png)
![v0.2.0 阶段 3 单书页 · 关键词找情节（暗色）](docs/screenshots/dark-book-keywords.png)
![v0.4.1 最终 exe 实测 · 书库（书卡删除入口 + 侧栏小删除图标）](docs/screenshots/desktop-exe-library.png)
![v0.4.1 最终 exe 实测 · 单书页关键词找情节本地检索（无需模型 Key）](docs/screenshots/desktop-exe-book-keywords.png)
![v0.4.1 最终 exe 实测 · 设置页「分析与文笔」新布局（分批发送/精简固定上下文/引文降级/一键省钱预设）](docs/screenshots/desktop-exe-settings.png)
![v0.2.1 单书页 · 总评失败状态（章节分析已保留，可重试总评）](docs/screenshots/book-summary-failed.png)
![v0.2.1 设置页 · 通道测试连接成功（亮色）](docs/screenshots/light-settings-channel-test.png)

![v0.4.2 1100×720 单书页头部重排（亮色，操作区移到信息下方）](docs/screenshots/light-1100-book-head.png)
![v0.4.2 1100×720 单书页头部重排（暗色）](docs/screenshots/dark-1100-book-head.png)
![v0.4.2 最终 exe 关闭提示框（应用内样式化弹窗）](docs/screenshots/desktop-exe-close-dialog.png)
![v0.4.2 最终 exe 原生保存回退提示（只读目标 → 自动改存 data/exports）](docs/screenshots/desktop-exe-save-fallback.png)

`docs/screenshots/` 共 **95 张**（v0.4.2 实测已刷新）：**82 张浏览器截图**（v0.4.2 新增亮/暗 1100×720：`{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`；另含 v0.4.1 导入弹窗问卷折叠/展开/保存后截图、v0.4.0 报告原地编辑/雷点×/版本/章节编辑/对比/问卷弹窗、亮/暗 6 页基础截图、新建作品弹窗、单书本分析选项/文笔指纹/章节分析/关键词、设置页通道测试、创作台 6 视角、画图工坊 4 视角、删除确认框）+ **7 张 v0.4.2 最终 exe 实测**（`desktop-exe-{library,book-keywords,settings,studio,art,close-dialog,save-fallback}.png`，前 5 张更新为 1100×720）+ **6 张 v0.2.0 阶段 1 开发模式 Electron 窗口截图**（`desktop-window-{light,dark}-{library,studio,settings}.png`）。**截图均为 mock 上游生成的示例图（品牌小鱼图标）或测试数据**；自测数据不含真实密钥或用户数据；失败截图 `_fail.png` / `_desktop-fail.png` 已清理。

---

## 快速开始

### 方式 A：Windows 桌面版（推荐）

**下载与安装（GitHub Release 附件，v0.4.2）**：到 GitHub Releases 页面（`github.com/Gen1us1337/DeepFin/releases`）下载附件。推荐下载 `DeepFin-0.4.2-portable.exe`（便携版）或 `DeepFin-Setup-0.4.2.exe`（安装包）；`DeepFin.exe` 是启动器，需与便携版放在同一目录后双击。当前本地构建产物位于项目 `dist/`（已 gitignore），文件名与大小见下表。三者的 SHA256 与发布说明见 [docs/RELEASE_NOTES_v0.4.2.md](docs/RELEASE_NOTES_v0.4.2.md)。

| Release 附件 | 用途 | 数据目录 | 备注 |
|---|---|---|---|
| `DeepFin.exe`（启动器，14 KB；本地构建文件名为 `知鱼 DeepFin.exe`） | **推荐双击**：启动同目录的便携版；在旧版 Windows（OS build < 19041，如 Windows Server 2019）自动为子进程关闭 Chromium 沙箱并追加 `--no-sandbox`，现代 Windows 保持沙箱 | 同便携版 | 需与 `DeepFin-0.4.2-portable.exe` 放在同一目录；GitHub 会把附件名规范化为 ASCII（中文名变成 `DeepFin.exe`），与本地 `dist/知鱼 DeepFin.exe` 是同一文件；程序集/文件版本 0.4.2.0（本地 dist 已是 0.4.2.0 启动器） |
| `DeepFin-0.4.2-portable.exe`（免安装便携版，约 76.85 MB） | 单文件绿色版，解压到临时目录运行，不写安装信息 | `<exe 所在目录>\data`（如 `dist\data`）；Chromium 运行缓存在 `<exe 所在目录>\.deepfin-runtime` | 首次启动解压较慢（本机约 30–60 秒）；旧内核请用启动器启动 |
| `DeepFin-Setup-0.4.2.exe`（NSIS 安装包，约 83.88 MB） | 安装向导：可选目录、当前用户、创建快捷方式 | `%APPDATA%\DeepFin\data` | 需要管理员权限时不勾选 per-machine 即可当前用户安装；未做代码签名 |

- **未签名提示**：三个 exe 均未做代码签名，Windows SmartScreen 可能提示「未知发布者」→ 点击「更多信息 → 仍要运行」；如不放心可自行核对 Release Notes 中的 SHA256。
- 直接双击 `知鱼 DeepFin.exe`（或 `DeepFin-0.4.2-portable.exe`），或运行项目根 `start.bat`（优先已构建桌面程序/启动器，其次开发模式 Electron）。
- 便携版首次启动需要解压到临时目录（本机约 30–60 秒），请耐心等待窗口出现；**数据**在 `data\`，`.deepfin-runtime\` 是 Chromium 运行缓存（两者都不入库；删除即恢复初始状态）；**从 v0.4.0 及更早版本升级请先备份 `data\`，替换 exe 即可**（向后兼容旧数据；本版本后端接口/数据格式/问卷题目未变）。
- 桌面版模型配置来自设置页（写入数据目录 `settings.json`）；**打包版不读取 `.env.local`**（也不会把它打进 exe）。首次使用请到「设置 → 模型与思考」添加通道并分配任务（或先载入示例数据看界面）；**关键词找情节的本地检索不需要模型 Key**。
- 安装版卸载不会自动删除 `%APPDATA%\DeepFin\data`（避免误删作品）；如需彻底清除请手动删除该数据目录。

在当前项目根已构建后的产物（`dist/`，已 gitignore；**`dist\data` 用户真实数据未删除/未覆盖**）：

| 入口 | 说明 | 大小（字节） |
|---|---|---|
| `dist\知鱼 DeepFin.exe` | **推荐双击**：启动器 0.4.2.0（已覆盖为本次终版；旧文件锁已释放，复制成功） | 14 KB（14,336） |
| `dist\DeepFin-0.4.2-portable.exe` | 免安装便携版（单文件；数据写在 exe 同目录 `data\`） | 76.85 MB（80,579,592） |
| `dist\DeepFin-Setup-0.4.2.exe` | NSIS 安装包（非一键、可选目录、当前用户；数据默认 `%APPDATA%\DeepFin\data`） | 83.88 MB（87,955,741） |
| `dist\DeepFin-0.4.1-portable.exe` / `dist\DeepFin-Setup-0.4.1.exe` | 旧版 0.4.1（按边界未清理，用户可能正在使用） | 80,539,892 / 87,941,741 |
| `dist\win-unpacked\知鱼 DeepFin.exe` | 解包版（调试/自测用，旧版内容） | — |

> v0.4.2 最终构建 SHA256（小写十六进制，含合并收尾重新打包）：便携版 `d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04`；安装包 `9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488`；启动器 0.4.2.0 `67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d`（三个 exe 均已复制到 `dist/`；构建于 2027-01-01 18:23–18:35，隔离临时目录，桌面自测 10/10 通过后复制）。

> 本地构建产物即上表 `dist\` 下三个 exe（`dist\` 不入库）；在项目根运行 `start.bat` 也会优先启动已构建的桌面程序/启动器，其次开发模式 Electron。
>
> **本机构建网络备注**：electron-builder 默认从 GitHub 下载 Electron 在本机网络下会卡住；本次正式构建在清除代理/残留锁后使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成，然后运行 `node scripts/build-launcher.mjs` 生成启动器。详细步骤与排障见 [docs/DESKTOP.md §12](docs/DESKTOP.md)。`npm.cmd run build:win` 脚本本身仍按默认下载路径工作。

从源码重新构建（需要 Node.js ≥ 20；Windows 下 PowerShell 请用 `npm.cmd`）：

```powershell
npm.cmd install
npm.cmd run desktop       # 开发模式 Electron 窗口（数据在项目根 data/）
npm.cmd run build:win     # 生成图标 → 安装包/便携版 → 启动器（输出 dist/；默认下载 Electron）
npm.cmd run smoke:desktop # 打包后 .exe 真实启动自测（9 步；含圆角标题栏、关键词 tab、新设置页、创作台与画图工坊）
```

### 方式 B：浏览器 / 开发模式（`node server.js`，仍完整可用）

要求：**Node.js ≥ 20**（开发与测试环境为 v26.15.1）；后端与前端运行时**零第三方依赖**（纯 Node 标准库 + 原生前端；Electron/electron-builder 仅在 devDependencies，用于打包桌面版）。

```powershell
# 1. 在项目根目录准备好 .env.local（已 gitignore；模型密钥放在这里；仅浏览器/开发模式读取）
#    最少需要：LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
#    可选：LLM_MODEL_PRO；EMBEDDING_*（不填则本地关键词检索）；IMAGE_*（画图）

# 2. 启动开发服务器
npm start                 # = node server.js
# 3. 浏览器打开 http://127.0.0.1:8787/  （或 npm.cmd run desktop 打开 Electron 开发窗口）
```

首次启动会在 `data/` 下自动创建 `settings.json`、`books/`、`taste/`、`tasks/`、`plugins/`、`images/`、`projects/`。想不调用模型先看界面：在书库空态点「载入示例数据」（`POST /api/v1/demo/seed`，数据标「示例」），再在「我的作品」新建作品即可进入创作台；**单书页「关键词找情节」的本地检索完全不需要模型 Key**；没有模型 Key 时大纲/章节/生图/分析/「AI 帮我生成关键词」会返回 `MODEL_NOT_CONFIGURED` 或明确错误提示并引导去「设置 → 模型与思考」，不会伪造结果。

> Windows 提示：若 PowerShell 因执行策略禁止运行 `npm.ps1`，请改用 `npm.cmd start`、`npm.cmd test`、`npm.cmd run smoke:ui` 等，或直接 `node server.js` / `node --test --test-concurrency=1`。

可选环境变量：`PORT`（默认 8787）、`DEEPFIN_DATA_DIR`（自定义数据目录；桌面版亦可用）、`DEEPFIN_USER_DATA_DIR`（桌面版 Chromium userData）、`DEEPFIN_LOG_LEVEL`、`DEEPFIN_UPDATE_RELEASES_URL`、`DEEPFIN_DISABLE_UPDATE_CHECK=1`、`DEEPFIN_NO_SANDBOX=1` / `DEEPFIN_FORCE_SANDBOX=1`（桌面沙箱兼容，见 DESKTOP.md）。
端口优先级：`data/settings.json` 的 `server.port` > `.env.local` 的 `PORT` > 默认 8787；桌面版若 8787 被占用会自动改用系统空闲端口（设置页「应用间通信」显示实际基地址）。

---

## 功能特性（累计）

### v0.4.2（2027-01-01）：关闭提示框、默认窗口 1100×720 与自适应修复

- **关闭提示框（Electron）**：`electron/closeFlow.cjs`（纯逻辑）+ `electron/main.cjs` `close` 拦截 + preload 白名单 IPC（`onCloseRequest / respondClose / onCloseDismiss`）+ `public/js/closeDialog.js` 应用内弹窗（`.cd-overlay/.cd-box`，独立 `#closeDialogRoot`）。默认聚焦「最小化到任务栏」；有 queued/running 任务时列任务名/书名/进度，选「关闭应用」二次确认「仍要关闭」；Esc/遮罩取消；1.5s 无应答回退原生 `dialog.showMessageBox`；确认关闭后 `allowClose` 放行并正常优雅退出释放端口；启动失败 app.quit 不拦截。
- **默认窗口**：1100×720（min 1100×720），`fitWindowBounds` 按主屏工作区夹取居中，无 bounds 持久化。
- **1100×720 自适应**：`.report-page` 容器查询（≤900px 时头部操作区移到信息下方全宽、报告单列；宽屏保持三栏）；封面 `flex:none; aspect-ratio:3/4`；`.bh-note` 与全局若干 flex 容器允许换行；设置页关于区长文本可换行；不缩放、不降字号。
- **保存没权限修复（合并收尾）**：`electron/saveFlow.cjs`（文件名/filters/≤200MB 校验、桌面→下载→文档真实探针、exports 回退、重名编号）+ `main.cjs` `ipcMain.handle('file:save')`（原生 showSaveDialog、`DEEPFIN_SAVE_DIR` 仅测试钩子）+ `preload.cjs` 受控 `saveFile` + `download.js` `saveBlob` / 改存提示模态 `.modal-save-fallback`（完整路径/复制路径/知道了）；我的口味卡片、作品/单章导出、画图下载全部统一，浏览器仍走 a[download]。
- **计划章数无上限（合并收尾）**：`workModal.js` min=2/无 max/标签「大于 1 的整数，不设上限」/校验 ≥2；`projectService` 新建与 PATCH 提交 ≥2 整数无上限，未携带时保留旧值（旧数据 1 或 >100 兼容）；`sanitizeOutline` 默认不截断、生成按 `Math.max(100, plannedChapters)`；`updateOutline` 与 `work.js` 大纲编辑弹窗按 `Math.max(100, plannedChapters, 既有)` 动态放宽（计划 250 章可存 25 卷/120 章）；`docs/API.md` 同步。
- **测试/文档**：`tests/close-flow.test.mjs` + `tests/save-flow.test.mjs` + `tests/planned-chapters.test.mjs`；E2E 46 步（新增 10 张 1100×720 亮/暗截图）；desktop-smoke 10 步（1100×720 + 关闭弹窗 + 原生保存导出/回退）；`docs/RELEASE_NOTES_v0.4.2.md`、`docs/FRONTEND.md §20`、`docs/DEVELOPMENT.md §26`、`docs/DESKTOP.md §19`、structure 新增 6 份 + 增补 19 份（共 168 份）。

### v0.4.1（2027-01-01）：导入参考书弹窗内嵌口味问卷，随「完成并保存」一并保存

- **问卷复用层**（`public/js/questionnaire.js`）：新增可复用导出（题目 HTML 渲染、答案归一化/收集/必答校验、input/change 交互、DOM 同步、草稿读写）；`openQuestionnaireModal` 改为调用同一套，我的口味页行为不变；支持 `exclusive` 互斥项、text/scale 截断、无 localStorage 环境静默降级。草稿键保持 `deepfin.questionnaireDraft.v1`。
- **导入弹窗**（`public/js/importModal.js`）：idle 与 done 状态同一问卷区（默认折叠，可展开/收起，10 题原地渲染，已保存答案预填并标「已填写，可修改」）；加载/重试只刷新问卷槽位不重绘文件输入；答案保存在 `state.q.answers`，点星/导入成功重绘不丢；input/change 复用共享逻辑与草稿。
- **保存语义**：`save-rating`（「完成并保存」）先必答校验 → 并行 PATCH 评分/说明 + （仅 `touched` 且答案与已保存不同）POST 问卷 /（全部清空已保存答案时）DELETE 问卷 / 未改动不发请求；保存中禁用并显示「正在生成临时口味画像…」或「保存中…」+ 问卷区状态；部分失败保留弹窗、记录已成功一侧、重试只重发失败侧；全部成功 emit `books:changed` + `taste:changed`、关闭弹窗、toast「已保存评分、说明和口味问卷」（fallback 追加提示）或「已保存评分与说明」；保存问卷成功清草稿；「跳过」不写；「再次导入」重置问卷区并重新加载；关闭再打开按服务端已保存答案预填。
- **样式**：题目条目样式扩展到 `.import-q-body .q-item`，新增 `.import-q*/.import-q-*` 折叠头/展开容器/提示与窄屏适配（E/F 主题变量、CSP 合规、无嵌套滚动条）。
- **说明**：按用户定案，本版本不做侧栏主导航或「我的口味」页新入口（W28 方案作废、未实施）；后端接口/数据格式/问卷题目未变；版本 0.4.1（package/lock、启动器 0.4.1.0、settings 兜底）。文档见 `docs/RELEASE_NOTES_v0.4.1.md`、`docs/FRONTEND.md §19`、`docs/DEVELOPMENT.md §25`、`docs/DESKTOP.md §18` 与 `structure/` 对应结构文档。

### v0.4.0（2027-01-01）：口味分析增强（报告/章节编辑、反馈、忽略、版本、对比、问卷、导出口味卡片）

- **A 报告原地编辑/删除**：见上方 v0.4.0 摘要；权限/限制：手动编辑引文不校验原文；空数组/空层显示空态；原「编辑档案」大弹窗保留（含反馈保留）。
- **B 章节可改/可删**：`PUT /api/v1/books/:id/chapters/:index/analysis` 白名单字段（summary/sceneType/plotPoints/characters/plotTypes/style/structure/cautions/quotes/anchor）；不存在的记录 404、非法 400、任务中 409；`manualEdited/manualEditedAt`；有总评→profileStale；GET 列表/详情新增 `manualEdited/ignored`。
- **C 评分/说明**：`PATCH /books/:id {userRating?, userNote?}`；导入弹窗评分+说明；书页头部星级/说明；书库书卡星级；补充说明系统块同步规则见 RELEASE_NOTES §1C；`GLOBAL_SYSTEM` 规则 9/10。
- **S1/S2/S3/S4/S6/S5**：见上方摘要与 `docs/RELEASE_NOTES_v0.4.0.md`、`docs/API.md §23`、`docs/FRONTEND.md §18`、`docs/MODELS.md §13`。
- **结构文档**：新增 8 份（`taste/supplement`、`taste/chapterEditor`、`taste/profileVersions`、`taste/questionnaireQuestions`、`taste/questionnaire`、`taste/tasteCompare`、`public/js/questionnaire`、`tests/v040-taste-enhance.test.mjs`）+ 增补 20 份，共 162 份（见 `structures.md`）。

### v0.3.2（2027-01-01）：大书（536 章）读取性能修复 + 开始分析/立即总评「准备中…」反馈

- **根因修复（纯读取路径优化，不改提示词/数据格式）**：`BookStore.getChapterFileManifest`/`readChapterTextFile`/`ensureChapterSplitFiles` 在 manifest 有效且长度=meta.chapterCount 时不再重复读取/解析 4.75MB `chapters.json`；`ensureChapterSplitFiles` 用 Map 校验（去 O(n²) find）；新增 `readChapterTextFiles(id,indexes)`（并发 16 批量读 txt，返回 Map，缺失为 null 由调用方回退）与 `getChapterMetaList(id)`（manifest 轻量 index/title/charCount）；`_plainChapters` 改为 ensure 一次 + `getChapters` 只读一次 + 批量读 txt，返回结构/charCount/插图占位行剥离/空章/回退 `extractPlainText` 口径不变；`startAnalysis`/`startSummarize`/`startChapterAnalysis` 预检用 `_preflightChapters` 轻量元数据（空章 skipped / ANALYSIS_NOTHING_TO_DO / 校验行为不变）。
- **前端「准备中…」**：`public/js/pages/book.js` 新增 preparing 状态；点开始分析/立即总评后 POST 返回前所有分析/总评按钮禁用，被点动作显示 spinner+「准备中…」，头部/报告区显示 `[data-book-preparing]` 状态条；超过 2 秒追加「大书首次读取需要一点时间，请稍候」；POST 返回/失败 finally 恢复。新样式 `.prepare-callout`（styles.app.css）。
- **历史卡住任务**：应用启动时 TaskManager.init 自动将 running 标 interrupted（真实副本验证 `t_myck54yp_a59185e99153` → interrupted），无需清数据，直接重新点开始分析。
- **实测**：320 章单测：`_plainChapters` getChapters=1/批量读=1/单章读=0；真实 536 章副本：GET 书 218ms、POST analyze 38ms、1170ms 进度 3%、首批 3 章 5746ms 完成 progress 5%，取消；POST summarize 20ms、469ms 进度 68%、completed 100%；费用估算 ¥0.0335；E2E 500 章大书验证准备中按钮/2s 慢提示/3 秒内进度卡；详见 docs/RELEASE_NOTES_v0.3.2.md。

### v0.3.1（2027-01-01）：参考书库与「我的作品」删除入口

- **书卡 + 侧栏书删除**：`#/library` 每张书卡始终显示「删除」按钮（trash 图标 + 文字 + title/aria-label；危险色 hover/focus；键盘可用），不再只有「去分析 →」；点击弹确认框（书名 + 原文件/章节正文/`chapters/` 独立 txt/口味档案/章节分析记录/例句与向量/分析会话 + 不可恢复）；确认后 `DELETE /api/v1/books/:id`，请求期间按钮禁用，成功 toast「已删除《书名》」并刷新书库、统计条、筛选计数与侧栏；409 分析中提示先取消分析，404 刷新列表。侧栏「我的参考书」每项加小删除图标（不触发导航）。
- **作品卡 + 侧栏作品删除**：`#/works` 每张作品卡与侧栏「作品目录」每项加删除入口；确认框含作品名 + 章节/历史版本、大纲、故事圣经、人物图鉴、图片库、对话/连写状态等整作品目录（不可恢复；参考书库不受影响）；成功 toast「已删除作品《书名》」并刷新列表/统计/侧栏；409 运行中任务提示先停止/等待。创作台原有「删除作品」统一走同一流程/文案。
- **后端级联明确化**：`BookStore.delete`/`ProjectStore.deleteProject` 整目录删除（含 `chapters/`、`images/` 等）并在删除失败或仍有残留时返回明确 500 中文错误；`DELETE /books/:id` 对例句库清理失败明确报错；不新增接口。
- **测试/文档**：新增 `tests/delete-flow.test.mjs`（2 用例）、E2E 删除入口步骤与 4 张亮/暗确认框截图、桌面 smoke 适配；docs/API.md §21、docs/FRONTEND.md §16、docs/DEVELOPMENT.md §22、docs/DESKTOP.md §15、docs/RELEASE_NOTES_v0.3.1.md；structure\ 新增 2 份并增补。

### v0.3.0（2027-01-01）：省 Token 专项（机械拆章、每书会话、分批多章、精简 schema/上下文、引文降级、用量费用、省钱预设）

- **机械拆章（纯本地，不花 token）**：导入 TXT/EPUB 时在书目录 `chapters/` 为每章写独立纯文本 txt（`第NNN章-标题.txt`，UTF-8，去 Markdown/插图占位标记）+ `index.json`（映射稳定、安全 basename 防路径穿越）；旧书首次加载/章节列表/首次分析前自动幂等补拆分；章节标题/正文更新同步重命名/重写 txt；失败不阻塞导入/分析。
- **分批发送（替代旧短章合并）**：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`（maxChapters 1–10、maxChars 3000–20000）；相邻累计封批、单章超限独立；可关/设 1 章；旧 `shortMerge` 自动迁移（保留 enabled 含义、maxChars 夹取）。
- **固定 JSON 与本地回填**：`{"chapters":[{"index":…}]}` 必须恰好含本批每个 index 一次；本地按 index 拆分回填并逐章引文校验；缺章/非法章只把缺失章单独重试一次（不整批重发、不重发成功章）；`lenientQuoteDegrade` 默认开：坏引文/字段本地丢弃并标 degraded（不触发整章重试）；关闭时按 maxMapRetries 重试降级章；`content_filter` 不重试；预算类失败 32768+关闭思考兜底。
- **每本书独立会话（固定前缀 + 滚动摘要）**：`analysis-session.json` 保存前缀指纹（固定 system 逐字稳定，sha256 截 32）、≤320 字滚动摘要、batchesCount/revision；提示词版本/slim/画像/补充/书名变化或「重新开始」→ 重建；滚动摘要/本批章节/文笔硬指标全在 system 之后，`metricsDigest` 不拼进 chapter/reduce system；新增 `GET /api/v1/books/:id/analysis-session`。
- **精简与省 token 开关**：`CHAPTER_PROMPT_VERSION='v0.3.0-chapter-batch-v2-slim-schema'`；紧凑 schema 上限（summary≤50、plotPoints 1–3×25、characters≤4、plotTypes 1–3×12、style/structure 1–2×30、cautions 0–2×25、quotes 1–2×30、anchor≤30）；`slimContext` 默认开（画像 420/补充 300/硬指标 360 字）；`taste.map` 默认 `thinking:'off'`（其它任务默认不变），旧保存配置首次迁移 off（写 `migrations.v030`），之后尊重用户修改。
- **用量/费用**：`normalizeUsage` 导出并采集 `cacheHitTokens/cacheMissTokens/reasoningTokens`（兼容 DeepSeek 与 OpenAI 字段）；`src/models/pricing.js` 内置官方 DeepSeek `deepseek-flash` 价目（2027-01-01 核验：元/百万 tokens，命中 0.04/0.02、未命中 2/1、输出 8/4，高峰/空闲；高峰=北京时间工作日 9–12/14–18，其余空闲；未内置法定节假日日历）；仅官方 DeepSeek flash 渠道 usage 附 `costEstimate`（其它通道不估算）；新增 `GET /api/v1/pricing`；书页显示分析前剩余估算（tokens/≈¥/时段）、本次用量（输入/缓存命中/未命中/命中率/输出/推理/费用）与会话批次数/revision/滚动摘要。
- **设置页**：分批发送开关 + 每批最多章数/字数（嵌套部分更新保留自定义值）；精简固定上下文、引文校验失败本地降级开关；「一键应用省钱推荐配置」：确认弹窗后一次 PUT——taste.map/keywords.suggest/consistency/characters.extract/bible.update/persona.wrap/style.fit/chat.reply/art.scene→off，taste.reduce/taste.global→low；outline/chapter.write/chapter.revise 不动；不改通道/模型/密钥；开启两个省 token 开关。
- **写作端前缀缓存友好**：大纲/章节/编辑/一致性/人物/圣经/对话提示词改为口味档案/故事圣经/世界观/原作素材等稳定内容在前，前情/例句/本章大纲/用户当前要求/最近消息在后；system 模板固定（不注入实际用户想法/要求/大纲/字数/易变素材）。
- **测试与文档**：`tests/token-saving.test.mjs` 8 个新用例、`tests/smoke/real-token-saving.mjs` 真实冒烟（dist/data 副本）；docs/API.md §20、ARCHITECTURE.md §25、FRONTEND.md §15、DEVELOPMENT.md §21、MODELS.md §12、DESKTOP.md §14、docs/RELEASE_NOTES_v0.3.0.md；structure\ 新增 5 份并增补相关文档。研究依据：`research/notes/06-节省Token的文献与实践建议.md`（算盘，本轮一并纳入本地提交）。

### v0.2.1（2027-01-01）：大书总评稳定性、总评失败状态、连通测试确定性
- **逐章总评预算/兜底**（`src/taste/analyzer.js`）：`REDUCE_MAX_TOKENS=32768`、`REDUCE_RETRY_MAX_TOKENS=65536`、`MAX_REDUCE_RECORD_CHARS=80000`（`MAX_REDUCE_CHAPTERS=60`）；`buildReduceChapterPayload` 按记录体量自适应抽样；预算/截断/空内容/JSON 类失败后自动以 `65536` + `thinking:'off'` 兜底（至少 1 次）；`stats.reduceInputChars`/`reduceBudgetFallbackUsed`；失败 `ANALYSIS_FAILED.details` 保留 `finishReason/truncated/contentLength/preview/tail/usage`；模型已返回 usage 的失败调用也计入 `usage.calls/promptTokens/completionTokens`；整本 reduce 预算同步 32768。
- **失败状态自洽**（`src/taste/analyzer.js` + `public/js/pages/book.js`）：`_markFailure` 写 `lastRun(status:'failed', mode, taskId, usage, 耗时, 章节进度, basedOnChapters, error)`、`lastError`（mode/causeCode/finishReason）与 progress；不清理章节/旧档案，`profileStale` 按原值保留。书页失败卡「总评失败（章节分析已保留）」+ 说明“不需要重新分析章节”+「重试总评 / 立即总评」都走 `summarize`；头部 `.bh-run` 中文状态+失败原因；章节进度说明与失败卡一致（不再同时显示“总评已是最新”）；总评取消卡同样重试总评。
- **连通测试**（`src/models/llm.js`）：`testConnection` 固定 `thinking:'off'`、`max_tokens:64`、`temperature:0`、非空 content 即成功、空内容/瞬时错误重试 1 次（300ms）、鉴权/参数错误不重试、400/422 拒绝思考参数时先用 `lenientThinkingStrip` 剥离重试；`/channels/test` 与 `/models/test` 共用。`chatJson`/`_chatOnce` 错误 details 增强；`normalizeUsage` 保留 `reasoningTokens`。
- **验证与文档**：`npm test` 127/127；浏览器 E2E 39/39（206.7s，46 浏览器截图，JS/CSP/console.error 0）；真实 272 章总评成功（78.7s，首轮 32768/high 被 `content_filter` 返回空内容 → 65536/off 兜底成功，任务 usage calls=2/prompt 78,093/completion 17,842，150 条例句已嵌入，全局更新）；真实测试连接 3/3；release notes 见 [docs/RELEASE_NOTES_v0.2.1.md](docs/RELEASE_NOTES_v0.2.1.md)，接口见 [docs/API.md §19](docs/API.md)，架构见 [docs/ARCHITECTURE.md §24](docs/ARCHITECTURE.md)。

### v0.2.0（2027-01-01）：模型与思考、单书分析 v2、文笔增强 S1–S6、关键词找情节
- **模型与思考**：设置页「模型与思考」支持多提供商通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义；Base URL/Key/模型能力标签，Key 只写不读/掩码/`__KEEP__`/清除；测试连接与拉取模型）；16 个任务（`taste.map/reduce/global`、`keywords.suggest`、`style.fit`、`outline`、`chapter.write/revise`、`chat.reply`、`consistency`、`bible.update`、`characters.extract`、`art.scene`、`persona.wrap`、`image.generate`、`embedding`）分别分配通道/模型与思考强度滑块（Auto/Off/Low/High/Max，DeepSeek 官方 `off→reasoning_effort:none`），保存与调用时校验能力（`MODEL_CAPABILITY_MISMATCH` 等）；旧 `textModel/imageModel/embedding` 配置首次加载自动迁移为通道。本次临时模型覆盖（override，不落盘）：创作台输入框旁、画图工坊/人物生图前、单书页分析选项；另提供 `GET /model-catalog`、`POST /channels/test`、`POST /channels/fetch-models`。详见 [docs/MODELS.md](docs/MODELS.md)。
- **主题与桌面窗口**：`settings.theme`（light/dark/system）为权威，外观三卡片即点即存；`system` 实时跟随系统；localStorage 仅首帧缓存；Electron 无边框圆角窗口 + 自绘标题栏（品牌/拖拽/最小化/最大化↔还原/关闭，双击标题栏切换，最大化去圆角）；打包版 v0.2.0 已实测。
- **单书分析 v2**：默认「逐章分析」（短章合并 `analysis.shortMerge`、并发 `analysis.concurrency` 1–4；每章完成即写 `data/books/<id>/chapter-analyses.json`；逐章引文按章逐字校验、失败只降级该章）；保留「整本分析」（`mode:'whole'`）；单章/批量分析不自动总评、只标总评过期（`profileStale`）；「立即总评」≥1 章完成即可，全部章节完成时自动总评一次；取消/失败/重启后保留检查点（继续只补未完成/重新开始清空并二次确认）；用量 `lastRun.usage`（调用次数/输入输出 tokens/向量次数/耗时）。接口见 [docs/API.md §17](docs/API.md)。
- **文笔增强 S1–S6**：S1 本地文笔硬指标 → 报告「文笔指纹」；S2 十维文风打分（权重/依据/引文，可手动编辑）；S3 场景化例句（11 种场景，同场景优先注入）；S4 AI 腔/套路词检测（内置词表 99 条，长词优先、非重叠、上下文高亮，生成/润色/改写提示词附带避免约束）；S5 文风贴合度自评（`style.fit`，默认关；本地 5 项指标 + 可选 LLM，写 `chapter.styleFit`）；S6 视角/角色口吻（`profile.povStyles`，写作上下文按名称注入）。
- **关键词找情节（阶段 3）**：单书页第三 tab。本地确定性检索 `POST /books/:id/keywords/search`（不调用模型；`research/notes/05-关键词检索与章节相关度排序.md` 算法：中文不分词子串、英文词边界、非重叠计数、BM25 饱和 `k1=1.2,b=0.3` + Lucene IDF + 权重 1–3 + `coverage` + 标题命中 + 邻近增益；0–100 相对最高章，不是概率；`snippets` 高亮片段）；每词 `keywordStats`（df/IDF、单字/低区分度提示）；排除词过滤、至少命中 N 个关键词、Top N/全部（≤1000）；AI 关键词建议 `POST /books/:id/keywords/suggest`（任务 `keywords.suggest`，8–12 个候选，2–16 字、权重 1–3、理由，可编辑/勾选加入、不覆盖已有关键词）；结果行显示已分析/未分析状态（读取 `chapter-analyses`），默认跳过已分析章节，勾选后批量章节分析（不自动总评），完成后提示「立即总评」。272 章 / 111.5 万字 / 4 词约 0.4s；未配置模型/未分析的书也能用本地检索。详见 [docs/API.md §18](docs/API.md)、[docs/FRONTEND.md §13](docs/FRONTEND.md)。
- **界面**：单书页三 tab「口味报告 / 章节分析 / 关键词找情节」；分析选项（短章合并/阈值/并发、本次 map/reduce 模型与思考档、S1/S5 快捷开关）；章节分析 tab 进度/筛选/搜索/分批列表/详情；报告新增文笔指纹/文风打分/视角口吻/过期提示；设置页新增「分析与文笔」；创作台章节视图 S4/S5 面板。截图见 `docs/screenshots/`（浏览器 43 张 + 桌面 exe 截图）。

### 里程碑 5（画图工坊）
- **画图工坊**（`#/art`）：选作品/人物（或自由创作、无人物时一键提取）；AI 画面情节描述（可编辑，人物+大纲+参考章节+补充想法 / 自由创作具体化）；15 个画风预设 + 用户画风提示词优先；作品默认画风（设为/清除，自动带出）；竖/方/横图；开始画图；结果卡（放大、改图注/情节描述、重画、复制、下载、删除、插入章节）；项目图片库（全部/人物图/自由创作/本地上传筛选、详情弹窗、上传本地图）；未配置模型引导。
- **人物图鉴新流程**：人物详情内「生成画面情节描述」+ 画风 → 「生成形象图」走 `images/generate asPortrait`，更新人物当前/历史形象图并进同一图库；上传本地图保留。
- **后端**：`ArtService`（`artService.js`）+ `prompts.js` 场景描述提示词 + 路由 `GET /art/style-presets`、`POST /projects/:id/scene-description`、`POST /projects/:id/images/generate`、`PUT /projects/:id/art-style`、`POST /projects/:id/images/:imageId/insert`；`PATCH /images/:id` 支持 `sceneDescription`；图片宽高解析（PNG/JPEG/WEBP/GIF 头）；`asPortrait`/`source` 字段；详见 [docs/API.md §15](docs/API.md)。
- **测试**：91 个自动化用例（+4 `tests/art.test.mjs`）、33 步浏览器 E2E（+4 步画图工坊、33 张截图）、8 步桌面 exe 自测（+桌面内进入画图工坊、4 张截图）；真实冒烟 `smoke:art`（deepseek-flash 1 次画面情节描述 + Z-Image-Turbo 1 张竖图；记录见「开发与测试」）。

### 里程碑 4（对话式创作台 / 章节插图 / 导出增强 / EPUB 插图导入）
- **对话式创作台**：顶部作品名、写作模式（原创参照｜同人续写·改写）与创作节奏（人机协作｜全自动连写）分段保存（切换同人且无来源书时选择来源原书；提示对后续写作的影响，不自动改已有内容）；导出菜单（全书 TXT / Markdown / Markdown+图片 ZIP / EPUB 3）；删除作品二次确认。
- **大纲流程**：无大纲空态 + 额外要求（≤2000 字）→ 生成大纲（04，任务/SSE 进度条与阶段）→ 右侧展示故事设定/主线节拍/伏笔/分卷分章；编辑大纲（改卷名/章标题/目标/关键事件/钩子/目标字数、增删卷章、前端校验 1~20 卷、1~100 章）→ 确认（人机协作需确认才能写；全自动节奏生成后自动确认，可点击开始连写）。
- **对话式创作**：快捷指令（根据大纲写下一章 / 续写一段 / 让首位角色更克制 / 加一个雨夜反转 / 扩写到 800 字 / 改成第一人称 / 润色这一章）+ 自由输入；`POST /chat {action:'auto'}` 意图识别写下一章/续写/重写/扩写/润色/改人称/自定义；消息持久化、草稿卡（标题/操作/字数/版本）点开阅读、typing 气泡、错误重试。
- **章节阅读与在线编辑**：正文按扩展 Markdown 渲染插图（`.ce-figure`，小 40%/中 70%/大 100%）与图注；编辑模式把正文拆为文字块 + 图片块：文字块自适应高度 textarea；图片块含缩略图、图注输入、宽度下拉、上移/下移、删除；**「插入图片」**在当前段落之后插入，可从项目图片库选择（可改图注）或临时上传本地图片（上传成功自动插入并加入图库）；保存生成新版本，取消有未保存修改时确认；Ctrl+S 保存；插图与图注不计字数。
- **版本**：版本列表（操作类型/时间/字数/图片数/纯文本预览/当前标记）；并排对比当前版本与所选版本（渲染插图）；恢复生成新版本（`action:'restore'`）且不删除历史；每章保留最近 200 版。
- **一致性自检**：`POST /chapters/:cid/check` 返回问题类型/严重度（阻断/需改/建议）/位置/证据/建议；面板展示，「让 AI 按建议修」把问题汇总发对话自定义修改并保存新版本。
- **章节 AI 操作**：「生成本章 / 续写 / 重写 / 扩写 / 润色」入口（`.modal-ce-prompt` 填额外要求）；发给模型的是纯文本，重写/扩写/润色后原插图标记保留到新正文末尾；续写保留原含图正文。
- **右栏**：人物图鉴（卡片头像/姓名/定位/简介/性格标签/剧情作用；「从正文提取」；详情弹窗：详细设定/关系/出场情节/生成形象图（真实接口，生成图进同一图片库）/上传本地图片/历史图）；大纲（核心卖点/主线节拍/伏笔/分卷分章点选跳转）；故事圣经（人物/世界/时间线/伏笔编辑草稿、保存、根据最新章节更新；连写进行中禁用编辑）。
- **全自动连写 UI**：进度条、当前章、剩余章数、暂停（当前章完成后生效）/继续/取消；每 1.3s 轮询 + 任务 SSE 进度；完成后刷新章节/大纲/消息/图片，banner 显示「全部章节已写完」；失败/中断提示。
- **单章/全书导出**：见上方「导出增强」；接口与响应头见 [docs/API.md §14](docs/API.md)。
- **含图 EPUB 导入**：见上方；书库与书信息头显示原书插图数，单书页试读渲染原书插图。
- **后端增补**：4 个图片库端点、单章导出、书籍资产路由、`format=mdzip|epub` 与 `X-Export-*` 头、`IMAGE_NOT_FOUND`/`ASSET_NOT_FOUND` 错误码、人物图入同一图库（响应新增 `libraryImage`）；全文本处理纯文本隔离（分析/自检/圣经/摘要/上下文）。
- **测试（里程碑 4 交付时）**：87 个自动化用例（+4 `studio.test.mjs`）、29 步浏览器 E2E（+7 步创作台/插图/版本/右栏/连写/导出/含图 EPUB，25 张截图）、7 步桌面 exe 自测（+桌面内进入创作台，3 张截图）；里程碑 5 在此基础上新增 4 个后端用例、4 步 E2E、1 步桌面自测。

### 里程碑 3（正式前端 + Windows 桌面 .exe）
- 正式单页应用（原生 ES Modules，无构建/无外链/无 CDN/无外部字体）：hash 路由 `#/library` `#/book/<id>` `#/taste` `#/works` `#/work/<id>` `#/settings` `#/plugins`；亮/暗双主题（E 亮色 `#F6F8FB/#FFFFFF/#1F2937/#10A7C4`、F 暗色 `#0F1113/#17191C/#F2F2EF/#8BE04C`；`localStorage` 记忆、`?theme=light|dark`，默认亮色）；统一 API 客户端（错误中文化、任务 SSE+轮询、取消、401 鉴权弹窗）；toast/确认框/模态框键盘焦点管理/防重复提交/加载·错误·空态；CSP 兼容。
- 参考书库（统计、筛选、书卡、导入 TXT/EPUB 弹窗、PDF/DOCX 提示需插件并跳市场、示例数据）；单书口味报告（开始/重新分析/取消/重跑、SSE 进度、总体画像与四维卡、可展开原文证据与章节出处、例句复制、章节试读、补充说明、**手动编辑档案**、CTA 预选新建作品、降级/无 Key 引导）；我的口味（口吻包装/原文切换、结构化画像、偏好情节、参考例句、来源书、全局补充、重新归纳）；我的作品 + 新建作品（口味档案多选+权重、模式/节奏白话解释、同人来源原书、每章字数、视角/尺度）；设置六区（模型 API 三组 + 测试连接/拉取模型/密钥只写不读、人设 CRUD+实时气泡预览+两个口吻开关、外观、自动更新、API Token 生成/重置/复制/启停、关于）；插件市场（已安装启停/卸载/zip 安装 + 市场刷新/安装 + PDF/DOCX 占位说明）。
- Windows 桌面版：Electron 独立窗口、单实例、同进程启动后端、端口自动避让、只监听 `127.0.0.1`、`contextIsolation:true`/`nodeIntegration:false`/最小 preload、外链仅 http/https 交系统浏览器、禁止新窗口与外部导航、退出释放端口；便携版数据在 exe 同目录 `data\`，安装版 `%APPDATA%\DeepFin\data`；`build/icon.ico` + 启动器 `dist\知鱼 DeepFin.exe`（旧内核自动关闭 Chromium 沙箱）；`start.bat` 启动桌面版。

### 里程碑 2（创作引擎后端 / 人物图鉴 / 人设口吻 / 自动更新）
- 作品数据模型与 CRUD、导出 TXT/MD、大纲生成（04，SSE）与编辑确认、故事圣经（07 自动抽取更新 + 变更记录 + 滚动摘要）。
- 章节生成（05）、08 四操作（续写/重写/扩写/润色，严格保留/改变边界）、对话式创作（09 意图识别）、版本、一致性自检（06，只报告不改正文）；全自动连写（pause/resume/cancel、幂等跳过已有正文、重启收敛为 interrupted）。
- 人物图鉴（07）：人物卡、提取/刷新、形象图生成（硅基流动，默认 1024x1536、主备模型、失败换尺寸重试）、上传、受控媒体路由、历史图。
- 人设口吻：内置「默认编辑」+ 自定义；`personaReport` / `personaChat` 两个独立开关；只换口吻，不改分析数据/结论/小说正文。
- 自动更新检查：GitHub latest release（8s 超时、24h 缓存、force、404/离线优雅返回、只检查不下载）；`data/update-state.json`。

### 里程碑 1（书库 / 插件 / 模型适配 / 口味分析）
- 原生 TXT（编码识别、章节切分、元信息嗅探）与 EPUB（标准库 zlib 解 ZIP、container/OPF/spine/nav/NCX）解析；`.pdf`/`.docx` 返回 `FORMAT_PLUGIN_REQUIRED` 并引导插件市场。
- 插件框架与市场：`manifest.json` 规范、同进程 ESM 加载、`registerBookFormat`、启停/卸载/回滚、ZIP 安装校验、市场注册表（本地/HTTP）、示例插件 `example-markdown-format`。
- 模型适配层：LLM（非流式、SSE 流式、JSON、超时、重试、错误归一化、`testConnection`、`listModels`）、Embedding（OpenAI 兼容 / 本地）、Image（OpenAI 兼容，硅基流动预设，b64/url 下载保存）。
- 口味分析管线（research 01/02/03）：6–10k 分块 → 01 抽取 → 02 汇总 → `profile.json` + `report.md`；引文逐字校验（重试/降级）；情节类型标签与例句；补充说明最高优先；全局「我的口味」（03）与自动注入；`POST /taste/rebuild`；任务进度（SSE/轮询）。
- 例句库与检索：embedding 向量（可补建）+ 本地 BM25（中文二元组+停用词）/ vector / auto 混合检索。
- 本地 API 与安全：REST + SSE、统一响应与错误、可选 API Token（Bearer；SSE/媒体/导出/资产允许 `?token=`）、Host/Origin 校验、安全头与 CSP、静态防路径穿越。

---

## 配置说明

设置合并顺序：**内置默认值 ← `.env.local` 环境层（仅开发/浏览器模式）← 数据目录 `settings.json`（通过界面/API 保存优先）**。
所有密钥只保存在本地 `.env.local` 与数据目录的 `settings.json`，接口只返回“是否已配置 + 掩码”，不返回明文；日志会做密钥脱敏。设置页的 Key 输入框始终为空，留空保存 = 保持已有 Key；「清除 Key」才会清空。

| 设置项 | 说明 | 默认 |
|---|---|---|
| `textModel` | 文本推理（只走官方 DeepSeek，OpenAI 兼容 `/chat/completions`）：`provider/baseUrl/model/proModel/apiKey` | `https://api.deepseek.com/v1`、`deepseek-flash`、`deepseek-v4-pro` |
| `imageModel` | 画图（只走硅基流动，`/images/generations`）：`provider/baseUrl/model/fallbackModel/characterSize/apiKey` | `https://api.siliconflow.cn/v1`、`Tongyi-MAI/Z-Image-Turbo`、`Kwai-Kolors/Kolors`、`1024x1536` |
| `embedding` | 向量：`provider: 'siliconflow' \| 'custom' \| 'local'`、`baseUrl/model/apiKey` | 硅基流动 `BAAI/bge-m3`；选 `local` 只走本地关键词 |
| `retrieval` | 检索：`mode: 'auto' \| 'local' \| 'vector'`、分块与例句上限 | `auto`、7000 / 10000 / 350、8 |
| `apiToken` | 对外本地 API 的可选 Bearer Token（`enabled` 默认 `false`；token ≥ 8 位；设置页生成 32 位 hex） | 关闭 |
| `autoUpdateCheck` | 自动更新检查（默认开；启动非阻塞检查 + 每 24h；只检查不下载） | 开 |
| `creation` | `autoStoryBible` / `autoConsistency`（自动连写写后步骤） | 均 `true` |
| `personaReport` / `personaChat` | 两个独立口吻开关 `{enabled, personaId}`：分析报告口吻 / 创作对话口吻；只换口吻，不改数据与正文 | 均关闭，`default` |
| `theme` | `light \| dark`（界面保存同步；实际展示以本机 localStorage/`?theme=` 优先） | `light` |
| `market.registryUrl` | 插件市场注册表地址 | `examples/market/registry.json` |
| `analysis` | `temperature`、`maxMapRetries`、`updateGlobalByDefault` | 0.2、1、true |
| `security` | `maxImportBytes`(50MB)、`maxJsonBytes`(2MB)、`maxImageBytes`(8MB) | — |

`.env.local` 支持的键名：`LLM_BASE_URL/API_KEY/MODEL/MODEL_PRO`（回退 `DEEPSEEK_*`）；`IMAGE_BASE_URL/API_KEY/MODEL/MODEL_FALLBACK`；`EMBEDDING_BASE_URL/API_KEY/MODEL/PROVIDER`；`PORT`、`MARKET_REGISTRY_URL`。**不要把真实密钥写进任何文档、测试或提交。**

未配置文本模型时，分析/大纲/章节/对话接口返回 `MODEL_NOT_CONFIGURED`（HTTP 400），前端显示引导卡，不会伪造结果；未配置画图 Key 时人物形象图接口给出明确错误。无 embedding 配置或选择 `local` 时，例句检索自动使用本地 BM25。上传图片上限默认 8MB（`security.maxImageBytes`），仅接受 PNG/JPG/WEBP。

接口文档：完整端点/参数/响应/错误码/SSE/鉴权与示例见 [docs/API.md](docs/API.md)（§14 为里程碑 4 图片库/导出/EPUB 插图增补）；插件规范见 [docs/PLUGINS.md](docs/PLUGINS.md)。

---

## 使用须知与注意事项

请在安装和使用前仔细阅读以下内容；继续使用即表示你理解并同意这些事项。

### 1. 数据仅保存在本机
- 所有用户数据只保存在本机数据目录，不上传任何自建服务器，也没有遥测/统计/账号系统。数据位置：
  - **便携版**：`<exe 所在目录>\data`（默认即 `dist\data`）；Chromium 运行缓存/用户数据在 `<exe 所在目录>\.deepfin-runtime`。
  - **NSIS 安装版**：`%APPDATA%\DeepFin\data`。
  - **开发/浏览器模式**（`node server.js` / `npm run desktop`）：项目根 `data/`；可用 `DEEPFIN_DATA_DIR` 覆盖。
- 数据目录包含：`settings.json`（**可能含你填写的模型 API Key 明文，仅本机**）、`books/`（参考书与图片资产）、`taste/`、`projects/`（作品/大纲/章节/版本/故事圣经/消息/图片库）、`plugins/`、`personas.json`、`update-state.json`、`tasks/`。卸载或删除应用不会自动删除数据；如需彻底清除，请手动删除上述数据目录。
- 建议定期自行备份数据目录；清理 `.deepfin-runtime`、临时目录或 `dist\win-unpacked` 不影响数据。
- 请勿把 `data/`、`.env.local`、`dist/data` 提交到 Git 或打包分享；`.gitignore` 已排除这些路径。

### 2. API Key 与账号安全
- 本项目**不内置任何模型密钥**。你需要在设置页（或开发模式的 `.env.local`）自行填写 DeepSeek、硅基流动等服务的 API Key；Key 由你自行保管，费用与配额由你的账号承担。
- 密钥仅保存在本机数据目录的 `settings.json` 或 `.env.local`；设置接口只返回“是否已配置/掩码”，不回显明文；设置页密码框始终为空，留空保存不会覆盖已有 Key。日志与报错会尽量避免输出密钥。
- **不要把 `.env.local`、`settings.json` 或含密钥的截图/日志发给他人或提交到公开仓库**；共用电脑请使用系统账户隔离，或在用完后到设置页「清除 Key」并删除 `.env.local`。
- 本地服务只监听 `127.0.0.1`（回环地址），默认不对外网开放；如启用「API Token」，其他本机应用需携带 `Authorization: Bearer <token>`（部分媒体/导出/SSE GET 支持 `?token=`）。不要把端口反向代理到公网。请只在信任的本机环境中使用。
- 若怀疑 Key 泄露，请立即到对应模型服务商控制台吊销/轮换。

### 3. 上传素材须拥有合法使用权
- 你导入的参考书（TXT/EPUB，含其中的插图）、为同人模式指定的来源原书、上传到书籍/人物图鉴/项目图片库的图片，以及据此生成的大纲、章节、改写内容，都应当是你拥有合法权利或已获授权的素材；**不要导入或传播盗版、侵权、违法内容**。
- 同人续写·改写仅作为个人学习与创作辅助；将 AI 生成或改写的内容用于商业出版、公开发布或分发前，请自行确认原作品授权、著作权、商标、肖像及其他第三方权利，并核实是否违反原作品作者或平台的规则。
- 参考书中的插图仅用于本机阅读/预览显示；导出时不会打包原书插图，口味分析只用文字。

### 4. AI 生成内容的责任
- 文本、大纲、章节、改写、一致性自检、情节建议、人物形象图等均由第三方大模型/画图模型生成或辅助生成，**可能包含错误、事实不准确、逻辑矛盾、风格不符合预期或与既有作品相似的内容**；使用前请人工复核、修改并自行承担最终责任。
- 本工具不保证生成内容的原创性、合法性、可发表性或商业适用性；默认生成内容不代表你的个人观点。请遵守所在地区法律法规、公序良俗及发布平台的规则，不生成或传播违法违规内容，并尊重他人知识产权与隐私。
- 插图与图注不计入章节字数；AI 重写/扩写/润色会把原有插图标记保留到新正文末尾而不保持精确位置；字数为纯文本口径（去空白后的字符数），与部分文字处理软件的统计方式可能不同。

### 5. 第三方模型 / 服务说明
- **文本推理**：仅走官方 DeepSeek API（OpenAI 兼容 `/chat/completions`，默认模型 `deepseek-flash` / `deepseek-v4-pro`）。请求会把你作品内的灵感、大纲、章节正文、故事圣经、参考书相关片段与偏好等发送到 `api.deepseek.com`（或你在设置中自定义的 Base URL），请了解并遵守 DeepSeek 的服务条款与隐私政策。
- **画图**：仅走硅基流动 API（预设 `https://api.siliconflow.cn/v1`，默认模型 `Tongyi-MAI/Z-Image-Turbo`，备用 `Kwai-Kolors/Kolors`；可自定义 OpenAI 兼容端点）。请求会把人物设定、场景/形象提示词发送给该服务。
- **Embedding**：默认走硅基流动 `BAAI/bge-m3`，可改为自定义 OpenAI 兼容服务或选择本地关键词检索（`local` 不上传）。
- **关键词找情节**：本地检索（`/books/:id/keywords/search`）**不发出任何网络请求、不调用模型**；只有你点击「AI 帮我生成关键词」时才会通过任务 `keywords.suggest` 调用所配置的文本服务，发送书名/作者/标签/章节数/格式与你的情节描述（不发送书本正文）。
- **网络访问**：本软件不包含遥测，但运行时除上述模型/Embedding/画图服务外，还可能访问：`127.0.0.1` 本地服务；已配置的插件市场注册表地址（安装/刷新插件）；自动更新检查时的 `api.github.com`（见下）；从模型/插件返回的图片 URL（如画图结果）。请在防火墙/代理环境中自行放行或禁止；离线时除模型相关功能外其余功能可用（本地关键词检索、书库、试读、导出等可离线使用；自动更新检查会优雅降级）。
- 第三方服务可用性、价格、模型名称与政策由服务商决定，可能随时变动；本项目不对第三方服务作任何担保。请自行阅读并同意各服务商的条款。

### 6. 自动更新行为
- 默认开启 `autoUpdateCheck`：应用启动时**非阻塞**检查一次，此后每 24 小时检查一次（`https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest`，带 User-Agent 与 8 秒超时），结果缓存在 `data/update-state.json`。
- 自动检查**只查询并展示**是否有新版本、更新说明与 Release 链接；**不会自动下载、不会覆盖安装、不会修改程序**。你可以到设置页关闭自动检查，或点击「立即检查」（`GET /api/v1/update/check?force=1`）手动刷新；仓库暂无 Release（404）或离线时会优雅显示「暂无发布版本」/「离线」，不报错弹窗。
- 是否更新由你自行决定：下载前请核对 GitHub Releases 页面与签名/哈希（当前构建**未做代码签名**）；更新不会删除你的数据目录，但重大版本仍建议先备份数据。

### 7. 其他使用提醒
- **系统与兼容**：桌面版仅提供 Windows x64 构建并在本机 Windows Server 2019（17763）上实测；较旧内核直接用便携版可能因 Chromium 沙箱无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat` 启动（启动器只在 OS build < 19041 时关闭子进程沙箱，现代 Windows 10 2004+/11 保持沙箱）。未在 macOS/Linux/Firefox/Safari 上测试。
- **便携版启动较慢**：每次启动需解压单文件到临时目录（本机约 30 秒）；数据在 `dist\data`，请勿把便携版放在只读/受管目录。
- **插件**：v1 插件与宿主同进程运行，`permissions` 仅用于展示声明，不是安全沙箱；只安装你信任的插件。示例市场中的 PDF/DOCX 条目目前仅为占位说明，尚无解析实现。
- **格式支持**：原生支持 TXT 与 EPUB（不加密/无 DRM、非 ZIP64；EPUB 导入会解析光栅插图，SVG/远程图片跳过）；PDF/DOCX 需插件（当前未上架）。导出 EPUB 为 EPUB 3 结构（自实现打包器），如阅读器显示异常请尝试 MD-ZIP 或 TXT。
- **内容占用**：长篇作品、多张插图、多个版本会占用磁盘；版本每章最多保留最近 200 个，单张上传图片默认不超过 8MB；删除作品/图片/书籍不可撤销。
- **合规与年龄**：请根据所在地区法律法规与平台规则设置合适的尺度；不要生成违法或侵害他人权益的内容。

### 8. 画图工坊使用说明与注意事项
- **需自行配置画图 API**：画图工坊只使用你在「设置 → 画图模型」配置的服务（预设硅基流动，OpenAI 兼容 `/images/generations`；Z-Image-Turbo 为主模型、Kolors 为备用模型；也可自定义 Base URL/模型/Key）。未配置时「开始画图」会禁用并引导去设置；文本模型未配置时仍可手写画面情节描述后直接画图。生成图片按服务商价格计费（例如 Z-Image-Turbo 约 ¥0.1/张，价格以服务商为准）；**「重画」与重新生成都会再次调用并计费**，失败后的尺寸重试/备用模型也可能增加调用，请留意账户余额与限额。
- **AI 生图内容由模型决定**：生成结果可能不符合预期、存在肢体/五官/文字瑕疵、风格偏差或与描述不完全一致，也可能与既有作品相似；请自行筛选、复核并承担使用责任。请勿生成或传播违法、暴力、色情、仇恨、误导性内容，也不要用于冒充真实人物、伪造证据、侵犯他人肖像权/著作权/商标权或进行虚假宣传。
- **提示词会发送到画图服务**：出图时发送到你所配置的画图服务的内容包括：你编辑后的画面情节描述、画风提示词（含预设文本）、人物设定要点（姓名、定位、身份、外貌、气质）与画质约束；不包含 API Key 之外的账号凭据，也不会上传作品正文全文（参考章节仅在生成「画面情节描述」时作为纯文本节选发送给文本模型）。请阅读对应服务商的条款与隐私政策后再使用。
- **上传与素材**：图库支持上传本地 PNG/JPG/WEBP（≤8MB，按文件头校验）；请确保你拥有这些图片及其中人物肖像、美术作品的使用权。生成的图片保存在本机 `data/projects/<项目ID>/images/` 并登记在 `images.json`；删除图片不可恢复，若该图是人物当前形象图还会解除引用，章节里残留的失效图片标记会在后续读取/保存/导出时自动清理。
- **图片与章节**：插入章节默认插入**本章文末**、宽度「中」，并生成新版本；若章节原为「已写」会变为「草稿」，可在创作台章节编辑里移动图片、修改图注/宽度后再次保存。插图与图注不计入章节字数；导出 TXT 时插图位置输出 `[插图：图注]`/`[插图]`。
- **画风提示词优先级**：点选预设会把预设提示词填入输入框，你可以自由改写或追加；最终提示词里**你输入的自定义部分排在预设之前**（用户优先）；若你把预设原文整段删改，改写后的整段会被当作自定义词，预设原文仍会附在其后。作品默认画风只在你未另行选择画风时自动带出；清除默认画风不影响你当前输入框里的内容。
- **复制/下载**：复制画面情节描述依赖浏览器剪贴板权限（失败时会提示手动选择文本复制）；下载图片通过本机受控媒体路由（启用 API Token 时自动携带令牌）。

### 9. 关键词找情节 / 文笔辅助与 AI 建议
- **关键词检索是确定性本地算法**：`POST /books/:id/keywords/search` 与书页「关键词找情节」的检索完全不调用 AI、不联网，只按字面（中文子串、英文词边界、权重、标题命中、覆盖率/邻近度）在本地章节正文中打分排序；0–100 是**相对全书最高章的相关度分，不是概率**，请结合命中次数、密度、命中词分布与原文高亮片段判断。单字词/高频词（在 ≥80% 章节出现）会提示低区分度但仍可能显示较高相对分；不找同义词，换更具体的词或使用 AI 候选可改善。
- **AI 关键词建议是可选辅助**：只在你点击「AI 帮我生成关键词」并填写描述时，调用 `keywords.suggest` 任务配置文本模型；只发送书名/作者/标签/章节数/格式与你的描述（不发送书本正文），返回 8–12 个左右的字面候选（单字/带标点/超 16 字会被过滤，最多 20 个）。模型可能给出书中不常用的词、候选少于 8 个或建议不准确，请自行筛选/编辑；未配置文本模型时该按钮会给出清晰错误，你仍可手填关键词并使用本地检索。AI 候选不会自动覆盖你已有关键词。
- **AI 腔 / 套路词表是写作辅助**：内置词表（默认 99 条，可自行增删/恢复默认）用于确定性扫描章节正文并提示常见套路表达，属于启发式提醒，不代表文学评价或硬性禁令；生成/润色提示词会自动附带「避免使用这些套路词」约束，但模型输出不保证完全遵守，也不影响引文逐字校验。请按自己的文风需要调整词表。
- **AI 生成内容责任**：文本/大纲/章节/改写/文风评分/关键词建议/画图等均可能出错或不符合预期，请人工复核并对最终发布内容负责（同第 4 条）；关键词建议与文笔评分不可视为对作品质量或商业可行性的保证。

### 10. 许可证（非商业）
- 本项目以 **[PolyForm Noncommercial License 1.0.0](LICENSE)** 发布：仅允许非商业用途使用、修改与分发（许可全文见 `LICENSE`）。任何商业用途（包括销售、收费服务、商业产品集成等）需另行取得许可；请阅读许可证全文并以它为准。
- 最终开源仓库地址：`github.com/Gen1us1337/DeepFin`（当前本地仓库，未配置远端、未推送）。第三方依赖（Electron 等）与其组件遵循各自许可证；`design/`、`research/` 目录为项目只读设计/研究资料。

---

### 11. 省 Token、缓存与费用估算（v0.3.0）

- **哪些操作花 token**：逐章/整本口味分析、立即总评、关键词 AI 建议、创作台生成/改写/自检/连写、画图工坊画面描述、故事圣经/人物更新、人设口吻等会调用文本模型；**机械拆章、关键词本地检索、S1/S4 套路词扫描、S5 本地指标、费用估算、会话指纹计算**均为纯本地代码，不调用模型、不花 token。
- **节省手段（默认/可选）**：`taste.map` 默认关思考（只影响逐章/分批抽取）；`slimContext` 与紧凑逐章 schema 默认开；`lenientQuoteDegrade` 默认开（坏引文本地降级不整章重试）；分批发送默认 4 章/9000 字；每本书固定 system 前缀 + ≤320 字滚动摘要；写作端稳定素材前缀在前；设置页可一键应用「省钱推荐配置」（先确认，不改通道/模型/密钥，outline/chapter.write/chapter.revise 强度不变）。
- **缓存**：DeepSeek 对相同固定前缀自动 best-effort 缓存（命中按更低价格计费）；应用只保证固定前缀（规则+schema+版本+本书固定信息+精简画像）不混入章节/滚动摘要/文笔硬指标/时间戳，**不保证命中**。并发批次可能使用稍旧的滚动摘要（只用于连续性）。
- **费用估算**：内置 DeepSeek 官方 `deepseek-flash` 价目（2027-01-01 核验，元/百万 tokens）：缓存命中 0.04 / 0.02、未命中 2 / 1、输出 8 / 4（高峰 / 空闲）；reasoning tokens 计入输出；高峰期=北京时间工作日（周一至周五）09:00–12:00、14:00–18:00，其余含周末为空闲半价。**未内置中国法定节假日日历**（节假日按工作日计）；仅官方 DeepSeek `deepseek-flash` 通道显示估算金额（其他通道不估算）；不含 embedding 与画图费用。估算仅供参考，**以 DeepSeek 官方账单为准**。
- **实测参考（2027-01-01，272 章书副本）**：4 个相邻短章（8897 字）一批 + taste.map off：1 次调用 7,389 输入（缓存命中 7,168）/1,134 输出，折合每章 1,847 输入 / 284 输出（旧逐章样本 5,035 / 2,546：输入约 −63%、输出约 −89%）；272 章立即总评 reduce 2 次（32768→65536 兜底），任务 usage 77,640 输入 / 23,145 输出（含推理 15,047、缓存命中 38,656），估算 ¥0.2647；详见 docs/RELEASE_NOTES_v0.3.0.md 与 docs/DEVELOPMENT.md §21。
- **省钱预设改了哪些**：`taste.map / keywords.suggest / consistency / characters.extract / bible.update / persona.wrap / style.fit / chat.reply / art.scene` → off；`taste.reduce / taste.global` → low；`outline / chapter.write / chapter.revise` 不动。可随时在设置页把任意任务改回 Auto/Low/High/Max。

## 常见问题（FAQ）

**Q1：首次启动为什么很久才出现窗口？**
便携版是单文件 7z 压缩包，每次启动需先解压到临时目录（本机约 30–40 秒，杀软扫描时更久）；窗口出现后数据在 exe 同目录 `data\`，缓存 `.deepfin-runtime\`。之后启动同样需要解压；不想每次解压请使用 NSIS 安装包或 `win-unpacked`。

**Q2：为什么点击分析 / 生成大纲 / 写章 / 画图提示未配置模型？**
文本、画图、Embedding 的 Key 不会打包进 exe，也没有内置额度。请到「设置 → 模型与思考」添加提供商通道并分配任务（默认可先添加 DeepSeek 官方文本通道：`https://api.deepseek.com/v1`、`deepseek-flash`；画图默认硅基流动 `https://api.siliconflow.cn/v1`、`Tongyi-MAI/Z-Image-Turbo`，备用 `Kwai-Kolors/Kolors`；Embedding 可用硅基流动免费 `BAAI/bge-m3` 或选择本地检索）。未配置文本模型时返回 `MODEL_NOT_CONFIGURED`、未配置画图时返回 `IMAGE_MODEL_NOT_CONFIGURED` 或相应错误，界面会显示去设置的引导；**「关键词找情节」的本地检索不需要任何模型**，未配置模型也可使用（只有「AI 帮我生成关键词」「分析章节」等需要文本模型）。也可以先「载入示例数据」浏览界面（示例数据不参与真实分析/全局口味）。

**Q3：端口 8787 被占用 / 数据目录在哪 / 怎么迁移或备份？**
浏览器开发模式默认监听 `http://127.0.0.1:8787`，端口优先级 `settings.json → .env.local PORT → 8787`；桌面版若 8787 被占会自动换空闲端口（设置页「应用间通信」显示实际基地址）。数据位置：便携版 `<exe 目录>\data`、安装版 `%APPDATA%\DeepFin\data`、开发模式 `<项目根>\data`；可用 `DEEPFIN_DATA_DIR` 指定任意可写目录。备份/迁移只需复制整个 `data\` 目录；`docs/screenshots` 与测试产物不属于用户数据。

**Q4：为什么 PDF / DOCX 导入提示需要插件？**
v0.1.0 原生只解析 TXT 与 EPUB（纯代码，无 AI）。PDF/DOCX 在导入弹窗中显示「需在插件市场安装对应插件」并引导到插件市场；目前市场里 `deepfin.pdf` / `deepfin.docx` 仅为占位说明（接口已就绪、解析插件后续上架），请先用其它工具转为 TXT/EPUB 再导入。

**Q5：导出的 EPUB 能通过严格校验吗？**
EPUB 由项目内自实现打包器生成（EPUB 3 结构、mimetype 未压缩首条、XHTML/CSS/图注/nav/NCX/图片），v0.1.0 发布前用 EPUBCheck 5.4.0 对真实链路导出样本校验为「0 fatals / 0 errors / 0 warnings / 0 infos」。但打包器没有覆盖所有边界（如复杂 CSS、外部字体、固定版式、EPUB2 特性），极端内容/阅读器兼容仍请以实际阅读器为准；单章导出目前只支持 TXT，Markdown 单文件不内嵌图片（需自包含请用 MD-ZIP/EPUB）。

**Q6：画图失败 / 很慢 / 画得不像怎么办？**
画图走你配置的画图服务（默认硅基流动 Z-Image-Turbo，约 1024×1536 竖图 10–40 秒；失败会自动换尺寸/备用模型），速度与质量取决于上游和提示词。可先「生成画面情节描述」并手动修改，再选画风预设/追加你自己的画风提示词（用户自定义部分优先）；重画会再次计费。超时、400、额度、鉴权等错误会以中文提示并可重试；若多次失败请检查账户余额、模型名与网络。生成内容由模型决定，请自行核对与承担使用责任（见「使用须知」）。

**Q7：模型用的是哪家？密钥会被上传或写进日志吗？**
文本只走你在设置里配置的 OpenAI 兼容文本服务（预设官方 DeepSeek）；画图只走配置的画图服务（预设硅基流动）；Embedding 可配硅基流动/自定义或本地检索。没有自建后端或遥测；密钥仅存本机数据目录 `settings.json` 或开发模式 `.env.local`，接口只返回是否已配置/掩码，日志脱敏，不写入导出/文档/提交。请勿把 `.env.local`、`settings.json` 或含密钥的截图发给他人。

**Q8：自动更新会自动下载覆盖吗？**
不会。默认启动时非阻塞检查一次 + 每 24 小时检查 GitHub latest release（8s 超时），只展示是否有新版本、更新说明与 Release 链接，不下载、不覆盖、不修改程序；可在设置页关闭或点「立即检查」。无 Release（404）/离线会优雅显示，不报错。

**Q9：Windows 提示未知发布者 / 旧系统打不开？**
exe 未做代码签名，SmartScreen 选择「更多信息 → 仍要运行」。Windows 10 2004+/11 直接双击便携版即可；旧内核（OS build < 19041，如 Windows Server 2019）请用 `知鱼 DeepFin.exe` 启动器或 `start.bat`（仅在旧内核自动关闭子进程 Chromium 沙箱）。`%APPDATA%` 不可写的受限环境建议用便携版或设置 `DEEPFIN_DATA_DIR`。

**Q10：如何反馈问题 / 从哪里了解设计与研究来源？**
问题与发布说明见 GitHub 仓库（当前由维护者在发布时创建/推送，应用内「关于」与自动更新链接指向 `github.com/Gen1us1337/DeepFin`）；设计与提示词研究依据见 [research/README.md](research/README.md) 与 [research/sources.md](research/sources.md)（只读基线；关键词检索算法见 `research/notes/05-关键词检索与章节相关度排序.md`；省 token 研究见 `research/notes/06-节省Token的文献与实践建议.md`）。

**Q11：v0.3.0 怎么更省 token？费用估算准吗？**
- 默认已生效：逐章抽取 `taste.map` 关思考、精简 schema/上下文（`slimContext`）、引文校验失败本地降级（`lenientQuoteDegrade`）、分批发送 4 章/9000 字、每本书固定前缀 + 短滚动摘要、写作端稳定素材前缀在前。设置页还可一键应用「省钱推荐配置」（会先确认改动；不动模型通道/密钥，不影响大纲/写章/改稿的思考强度）。
- 机械拆章、关键词本地检索、S1/S4/S5 本地计算不花 token。缓存命中由 DeepSeek 服务端 best-effort 决定（应用保证固定前缀不被易变内容污染，但不保证每次命中）。
- 书页费用是**估算**：仅官方 DeepSeek `deepseek-flash` 通道按 2027-01-01 核验价目（高峰/空闲）计算，不含 embedding/画图，未内置中国法定节假日日历；其他通道不显示估算；以 DeepSeek 官方账单为准。已实测 4 章一批每章约 1,847 输入/284 输出 tokens（旧逐章样本 5,035/2,546），272 章立即总评估算 ¥0.2647（详见 docs/RELEASE_NOTES_v0.3.0.md）。


**Q11：关键词找情节的「相关度 0–100」是概率吗？为什么有时最高分不是 100？**
不是概率。它是相对相关度：`round(100 × raw / 全书最高章 raw)`，用于排序同一本书内的章节；没有校准数据，不代表「命中概率」。使用排除词或「至少命中 N 个关键词」过滤后，原本 raw 最高的章可能被过滤掉，所以剩余可见结果的最高分可能小于 100。请同时看命中次数、每千字密度、正文覆盖、命中不同词数与原文片段。单字词或 ≥80% 章节都出现的词会提示「区分度低」，此时最高章仍可能是 100，不代表它真的最相关。

**Q12：AI 关键词建议失败 / 没配置模型还能用关键词找情节吗？**
可以。本地检索（`/keywords/search`）完全不调用模型；未配置文本模型、上游限流/超时、模型返回格式异常只影响「AI 帮我生成关键词」，错误会就地显示，你可以直接手填关键词。AI 建议走任务 `keywords.suggest` 的模型与思考强度（设置 → 模型与思考 → 口味分析），只发送书名/标签/你的描述，不发送正文；返回的候选经过清洗（2–16 字、去重、最多 20 个），可编辑/勾选后才加入关键词区，不会覆盖已有关键词。

**Q13：272 章大书点「立即总评」失败 / 提示“逐章总评失败”怎么办？**
v0.2.1 已修复根因：旧版 `taste.reduce` 的 `max_tokens=8192` 会被思考型模型（如 `deepseek-flash` + `thinking=high`）的 reasoning tokens 全部耗尽，没有任何 content 输出。现在总评首次用 32768 输出预算并尊重你的思考强度；若上游仍返回空内容/长度截断/非法 JSON，会自动以 65536 + 临时关闭思考再试一次（不写回设置），并且章节记录按体量自适应抽样（≤60 章且 JSON ≤80,000 字符）。若仍失败：章节检查点与旧报告完整保留，书页会显示「总评失败（章节分析已保留）」——不需要重跑章节，点「重试总评 / 立即总评」即可；可查看任务错误（`finishReason/usage` 等 details）或检查「设置 → 模型与思考 → 口味分析·汇总/总评」配置。真实 272 章实测中，首轮高思考被上游以 `content_filter` 返回空内容，自动兜底成功；因此偶尔会多 1 次总评调用（计入用量）。如果上游账号/模型本身拒绝该请求（如鉴权、额度、余额、通道不支持 `max_tokens=65536`），重试仍会失败并保留明确错误。

**Q14：设置页点「测试连接」偶发失败 / 返回内容为空？**
v0.2.1 的文本连通测试固定关闭思考（DeepSeek 官方→`reasoning_effort:none`）、`max_tokens=64`、`temperature=0`，只要上游返回非空 content 即成功（不再要求固定回复“OK”）；遇到空内容或网络/超时/5xx 会自动重试 1 次（间隔 300ms，最多 2 次尝试），鉴权/参数错误不重试。非思考型自定义通道若拒绝思考参数，会自动剥离后重试一次。设置页通道卡片与旧 `/models/test` 共用这一实现；连续 3 次官方 DeepSeek 实测均成功。如仍失败，请按卡片上的错误检查 Key、余额、Base URL 与模型名；测试只验证连通性，不代表该模型能完成长文/JSON 输出。

---

## 开发与测试

```powershell
npm.cmd test               # 自动化测试（node:test，140 个用例；临时数据目录 + 本机 mock 上游，不访问真实模型）
npm.cmd run smoke:ui       # 正式前端浏览器 E2E（无头 Edge + CDP；39 步；截图到 docs/screenshots/；约 3 分钟）
node tests/smoke/real-token-saving.mjs  # v0.3.0 真实省 Token 冒烟（dist/data 副本；4 章一批 + 立即总评；≤6 次文本调用；会花钱，不进 npm test）
node tests/smoke/real-summarize-book.mjs --data tests/.tmp/verify-v021/data --book <bookId> [--update-global] [--max-calls 5]  # v0.2.1 真实总评诊断/验收（先复制用户数据副本；会花钱；不进 npm test）
npm.cmd run smoke:keywords # 关键词找情节真实冒烟（本地检索 0 模型调用 + deepseek-flash 1 次 AI 关键词建议；约 ¥0.01；会花钱）
npm.cmd run smoke:chapter  # 真实 DeepSeek 逐章分析 v2 小成本冒烟（≤12 次文本调用；阶段 2 7/7 记录保留；会花钱，非必要不跑）
npm.cmd run smoke:desktop  # 打包后 .exe 真实启动自测（启动器→便携版→Electron 窗口；9 步；约 2~4 分钟，首次解压较慢）
node tests/ui/desktop-dev.mjs # 开发模式 Electron 窗口自测（圆角/自绘标题栏/主题持久化；7 步；约 30s；不需打包 exe）
npm.cmd run smoke:release  # 发布前组合真实链路冒烟（真实分析/大纲/写章/画面描述 + 1 张真实生图 + 导出；会花钱，非必要不跑）
npm.cmd run smoke:art      # 画图工坊真实冒烟（deepseek-flash 1 次画面情节描述 + 1 张真实生图；会花钱）
npm.cmd run smoke:real     # 真实 API 小成本冒烟（口味分析 DeepSeek 01→02→03 + bge-m3；【里程碑 1/2 使用，发布前未重跑】）
npm.cmd run smoke:creative # 真实创作引擎冒烟（DeepSeek 04/05/08/06/07 + 1 张形象图；【里程碑 2 使用，发布前未重跑】）
npm.cmd run build:market   # 重新打包示例插件并生成 examples/market/registry.json
npm.cmd run build:win      # 重新打包 Windows 桌面版（图标 → 安装包/便携版 → 启动器）
npm.cmd run desktop        # 开发模式 Electron 窗口（数据在项目根 data/）
```

- **v0.4.2 验证（2027-01-01 实际运行，含合并收尾）**：`npm test` **163/163 通过**（100.3s；148 旧 + 5 close-flow + 6 save-flow + 4 planned-chapters）；浏览器 E2E `smoke:ui` **46/46 步通过**（305.6s；84 次截图 / 82 个浏览器 PNG；docs/screenshots 共 **95 张** = 82 浏览器 + 7 最终 exe + 6 开发 Electron；新建作品步骤补充计划章数属性/文案/填 1 报错断言；1100×720 无溢出/头部重排/字号不缩小/1440 三栏回归；浏览器导出仍 a[download] 不回归；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409））；最终 v0.4.2 exe `smoke:desktop` **10/10 步通过**（65.2s，启动 35.2s；默认窗口 1100×720；新增原生保存步骤：`DEEPFIN_SAVE_DIR` 导出 Markdown 落盘 + toast，只读 HTML 目标 EPERM 自动改存 `data/exports/我的口味卡片.html` 并弹改存提示/复制路径/知道了；关闭弹窗取消/最小化/关闭应用 → exit 0 端口释放；见 [docs/DESKTOP.md §19](docs/DESKTOP.md)）；真实模型调用 0；未联网查资料；未动用户 `dist\data`（mtime 17:00:21 未变）；三个终版 exe 均已复制到 `dist/`（首次启动器文件锁已释放，覆盖成功）；未推送 GitHub、未创建 Release。
- **v0.4.1 验证（2027-01-01 实际运行）**：`npm test` **148/148 通过**（100.8s；新增「v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限」，`tests/v040-taste-enhance.test.mjs` 7→8 用例；首次全量 147/148 为新用例期望值笔误，修正后复跑通过）；浏览器 E2E `smoke:ui` **45/45 步通过**（305.7s；74 次截图 / 72 个浏览器 PNG；docs/screenshots 共 **83 张**；新增步骤「v0.4.1 导入弹窗内嵌口味问卷」：折叠/展开 10 题 → 答题与草稿 → 导入 done 保留答案 → 点星重绘不丢 → 完成并保存（评分+说明+问卷）→ 我的口味临时画像 → 再次打开预填已保存答案；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 网络日志））；最终 v0.4.1 exe `smoke:desktop` **9/9 步通过**（60.9s，启动窗口 37.6s；见 [docs/DESKTOP.md §18](docs/DESKTOP.md)）；真实模型调用 0；未动用户 `dist\data`；未推送 GitHub、未创建 Release。
- **v0.4.0 验证（2027-01-01 实际运行）**：`npm test` **147/147 通过**（94.8s；新增 `tests/v040-taste-enhance.test.mjs` 7 用例；首次全量唯一失败为 update-check 夹具 URL 未同步，已修正并复跑通过）；浏览器 E2E `smoke:ui` **44/44 步通过**（233.4s，本轮缓存 67 张截图，docs/screenshots 共 78 张；新增 3 步：v0.4.0 书页（导入评分/头部评分说明/原地编辑保留引文/反馈/雷点×/删除条目/历史版本预览与恢复+恢复前备份）、章节分析（编辑弹窗/忽略与恢复）、我的口味（多书对比/时间线/Markdown 与暗色自包含 HTML 导出 Blob 校验/问卷 10 题提交与临时画像）；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 网络日志））；最终 v0.4.0 exe `smoke:desktop` **9/9 步通过**（53.8s，启动窗口 31.9s；见 [docs/DESKTOP.md §17](docs/DESKTOP.md)）；真实模型调用 0；未动用户 `dist\data`；未推送 GitHub、未创建 Release。
- **v0.3.2 验证（2027-01-01 实际运行）**：`npm test` **140/140 通过**（69.6s；新增 `tests/chapter-read-perf.test.mjs` 3 用例）；真实 `tests/smoke/real-bigbook.mjs`（536 章副本，官方 deepseek-flash，估算 ¥0.0335）通过：残留任务启动后 interrupted，GET 书 218ms、POST analyze 38ms、1170ms 进度 3%、首批 3 章 5746ms 完成 progress 5% 后取消；POST summarize 20ms、469ms 进度 68%、completed 100%；`smoke:ui` **41/41 步通过**（181.6s，50 张浏览器截图；新增大书 500 章步骤：开始分析 527ms 出现进度卡、立即总评含 2.2s 人为延迟 2733ms 出现进度卡，准备中/2s 慢提示/完成状态均验证）。
- **`smoke:desktop`（v0.3.2 最终 exe：9/9 步通过，50.0s，见 [docs/DESKTOP.md §16](docs/DESKTOP.md)）**：把 `dist\知鱼 DeepFin.exe`（启动器 0.3.2.0）与 `dist\DeepFin-0.3.2-portable.exe` 复制到 `tests\.tmp\desktop-exe-v032\` 后运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v032\知鱼 DeepFin.exe"`（不直接运行 dist 启动器、不写用户 `dist\data`）。9 步通过：启动窗口 33.1s；标题/preload 只读、圆角+自绘标题栏、packaged/portableMode、仅 127.0.0.1:8787；导入 TXT 并断言书卡/侧栏删除入口；点击 `.book-card .book-card-main` 进入单书页三 tab + 关键词本地检索；设置页新布局；示例数据新建作品进创作台；画图工坊；关闭 exit 0 释放端口、副本清理。5 张 `desktop-exe-*` 截图已更新为 v0.3.2；结果 `tests/smoke/last-desktop-result.json`（gitignore）；失败截图无残留。

- **v0.3.1 验证（2027-01-01 实际运行）**：`npm test` **137/137 通过**（67.5s；新增 `tests/delete-flow.test.mjs` 2 用例：书籍/作品整目录删除含 `chapters/`、`images/` 不残留，口味例句与向量清理，404，运行中 409 不删除、取消/任务结束后可删）；`smoke:ui` **40/40 步通过**（164.2s，50 张浏览器截图；docs/screenshots 共 61 张；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 网络日志））；新增「删除入口（v0.3.1）」步骤与 4 张确认框截图。
- **`smoke:desktop`（v0.3.1 最终 exe：9/9 步通过，48.7s，见 [docs/DESKTOP.md §15](docs/DESKTOP.md)）**：把 `dist\知鱼 DeepFin.exe`（启动器 0.3.1.0）与 `dist\DeepFin-0.3.1-portable.exe` 复制到 `tests\.tmp\desktop-exe-v031\` 后运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v031\知鱼 DeepFin.exe"`（不直接运行 dist 启动器、不写用户 `dist\data`）。9 步通过：启动窗口 29.7s；标题/preload 只读、圆角+自绘标题栏、packaged/portableMode、仅 127.0.0.1:8787；导入 TXT 后断言书卡与侧栏删除入口存在且 aria-label 含「删除」；点击 `.book-card .book-card-main` 进入单书页三 tab + 关键词本地检索；设置页新布局；示例数据新建作品进创作台；画图工坊；关闭 exit 0 释放端口、副本清理。5 张 `desktop-exe-*` 截图已更新为 v0.3.1；结果 `tests/smoke/last-desktop-result.json`（gitignore）；failed 截图无残留。

- **v0.3.0 验证（2027-01-01 实际运行）**：`npm test` **135/135 通过**（63.5s；新增 `tests/token-saving.test.mjs` 8 个用例）；`smoke:ui` **39/39 步通过**（152.4s，46 张浏览器截图，JS/CSP/console.error 0；新增分批选项/估算/用量缓存字段/会话/设置页分批嵌套更新/省钱预设/两开关断言）；真实 `tests/smoke/real-token-saving.mjs` 3 步通过（见下）；最终 exe 的 desktop-smoke 记录见 docs/DESKTOP.md §14。
- **`real-token-saving`（v0.3.0，dist/data 副本）**：① 272 章书 4 个相邻短章（index 3,4,5,7；8897 字 ≤ 9000）默认 4 章/9000 字 + taste.map off：**1 次 map 调用**（reasoning_effort none），4 章回填 done、引文逐字通过、batchWith 同批其余 3 章；prompt 7,389（缓存命中 7,168/未命中 221）/completion 1,134 → 每章 1,847 输入/284 输出（旧逐章样本 5,035/2,546：输入 −63.3%、输出 −88.8%），估算 ¥0.0098；② 272 章立即总评（taste.reduce=low）：reduce 2 次（32768/low 首轮后本地校验降级触发兜底 → 65536/low 第二轮，缓存命中 38,656），calls=2/prompt 77,640/completion 23,145/reasoning 15,047/cacheHit 38,656，估算 ¥0.2647；四层 6/5/5/4、S2 10 维、S6 6、150 例句全部嵌入、basedOn 272/272、reduce 引文 73/74；③ 该轮脚本捕获 4 次文本（+1 辅助 570/80）+embedding 5 次；加一次早期断言误报后的重跑 map（¥0.0232），合计真实文本 5 次、估算约 ¥0.299（不含 embedding，以官方账单为准）。结果文件 gitignore。详细见 docs/DEVELOPMENT.md §21 与 docs/RELEASE_NOTES_v0.3.0.md。
- **`smoke:desktop`（v0.3.0 最终 exe：9/9 步通过，47.8s，见 [docs/DESKTOP.md §14](docs/DESKTOP.md)）**：把 `dist\知鱼 DeepFin.exe`（启动器 0.3.0.0）与 `dist\DeepFin-0.3.0-portable.exe` 复制到 `tests\.tmp\desktop-exe-v030\` 后运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v030\知鱼 DeepFin.exe"`（**不直接运行 dist 启动器、不写用户 `dist\data`**）。9 步：启动窗口（30.3s，启动器→便携版→Electron CDP）；标题/preload 只读、圆角（顶 12px/底 12px）+ 自绘标题栏 3 按钮；`packaged=true/portableMode=true`、仅 127.0.0.1:8787、数据目录为副本 `tests\.tmp\desktop-exe-v030\data`；真实导入 TXT 3 章落盘；单书页三 tab + 关键词本地检索「林晚」3 章命中/高亮/勾选（无模型 Key）；设置页新布局（2 个通道空态、16 任务行/14 滑条、分析与文笔新文案「分批发送」「精简固定上下文」「引文降级」「省钱预设」/词表、密钥框为空）；示例数据新建作品进创作台；画图工坊（15 预设/未配置引导）；关闭后进程 exit 0、端口 8787 释放、副本清理。`pageErrors` JS 0 / console.error 0 / CSP 0；5 张 `desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新为 v0.3.0 exe；结果 `tests/smoke/last-desktop-result.json`（gitignore）。测试后核对原 `dist\data` 未写入（书目录 mtime 仍为 09:48 等旧时间）；失败截图无残留。
- **`npm test`（v0.2.1 历史：127 个用例，全部通过）**：v0.1.0 的 91 个 + 阶段 1 `tests/model-channels.test.mjs` 5 个 + 阶段 2 `tests/chapter-analysis-v2.test.mjs` 16 个（v0.2.0 的 13 + v0.2.1 新增 3：自适应抽样/预算兜底成功且失败轮 usage 计入/总评失败 lastRun+错误 details+旧档案/stale+重试总评）+ `tests/style-enhance.test.mjs` 4 个 + 阶段 3 `tests/keywords.test.mjs` 10 个 + v0.2.1 `tests/models.test.mjs` 连接测试新增 1 个（共 7）。全部使用 `tests/.tmp/` 临时目录与本机 mock 上游；`docs/DEVELOPMENT.md §17–§20` 有逐项说明。
- **`smoke:ui`（v0.2.1：39/39 通过，206.7s，46 张浏览器截图/轮）**：真实后端 + mock 上游 + 无头 Edge（CDP）。新增「总评失败状态（v0.2.1）」步骤：两次截断总评失败 → 失败卡「总评失败（章节分析已保留）」+“不需要重新分析章节”+「重试总评/立即总评」、头部「立即总评 · 失败 · 2 次调用」、章节进度说明“上次总评失败”（不再显示总评已是最新）、旧档案与 3 章检查点保留、`lastRun={mode:'summarize',status:'failed',taskId:latestTask.id,usage:{calls:2,retries:1}}`、`lastError.mode='summarize'` → 截图 `book-summary-failed.png` → 点失败卡「重试总评」1 次 reduce 成功且不重跑章节、状态恢复；设置页截图循环新增点击首个通道卡片「测试连接」成功的 `{light,dark}-settings-channel-test.png`。v0.2.0 原有步骤（逐章分析/取消/override/章节 tab/单章重建/关键词找情节/S2 手动编辑/试读/补充/新建作品预选、设置页通道/16 任务/分析与文笔/外观/更新/API Token、创作台、画图工坊、含图 EPUB、插件市场）继续通过。运行期 JS 异常 0 / console.error 0 / CSP 违规 0；结果 `tests/smoke/last-ui-result.json`（gitignore）。
- **`smoke:keywords`（v0.2.0 阶段 3：4/4 步通过，真实 DeepSeek，约 6s）**：示例书本地检索（权重/排除词/minDistinct：过滤 1 章、命中 2 章、最高相对分 93、28.6ms、**0 次模型调用**）→ `deepseek-flash` `keywords.suggest` **1 次调用**（输入 640 / 输出 425 tokens）返回 12 个候选（邮局/重逢/克制/当众/僵住/对峙/沉默/低头/客套/生疏/修罗场/冷场）→ 候选词本地检索命中 3/3 章、103.7ms、模型调用仍 1 次。脱敏结果 `tests/smoke/last-keywords-result.json`（gitignore），详见 [structure/tests/smoke-real-keywords-suggest.md](structure/tests/smoke-real-keywords-suggest.md)。
- **`smoke:chapter`（v0.2.0 阶段 2 记录保留：7/7 步通过，真实 DeepSeek）**：阶段 2 已记录：文本 7 次（含 1 次分析级重试，硬上限 12）、embedding 2 次、累计输入 15,208 / 输出 24,532 tokens；本轮控制成本未重跑。详见 [structure/tests/smoke-real-chapter-analysis.md](structure/tests/smoke-real-chapter-analysis.md)。
- **`desktop-dev`（v0.2.0 阶段 1 记录：7/7 通过，约 30s，6 张窗口截图）**：开发模式 Electron：透明无边框圆角窗口、自绘标题栏三按钮/双击最大化、最大化去圆角/还原恢复、6 张窗口截图（`desktop-window-{light,dark}-{library,studio,settings}.png`）、关闭退出释放端口、清空 localStorage+换端口重启从服务端恢复暗色主题。本轮未重跑（窗口代码未变）；结果文件 `tests/smoke/last-desktop-dev-result.json`（gitignore）。
- **`smoke:desktop`（v0.2.1 最终 exe：9/9 步通过，45.3s，见 [docs/DESKTOP.md §13](docs/DESKTOP.md)）**：把 `dist\知鱼 DeepFin.exe`（启动器 0.2.1.0）与 `dist\DeepFin-0.2.1-portable.exe` 复制到 `tests\.tmp\desktop-exe-v021\` 后运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"`（**不直接运行 dist 启动器、不写用户 `dist\data`**）。9 步：启动窗口（26.1s，启动器→便携版→Electron CDP）；标题/preload 只读、圆角（标题栏顶部 12px / 根容器底部 12px）+ 自绘标题栏 3 按钮；`packaged=true/portableMode=true`、仅 127.0.0.1:8787、数据目录为副本 `tests\.tmp\desktop-exe-v021\data`；真实导入 TXT 3 章落盘；单书页三 tab →「关键词找情节」本地检索「林晚」3 章命中/高亮/勾选（无模型 Key）；设置页新布局（通道卡片、16 任务行/14 滑条、分析与文笔/词表、密钥框为空）；示例数据新建作品进创作台（`projects/` 落盘）；画图工坊（15 预设/未配置引导）；关闭后进程 exit 0、端口 8787 释放、副本 data/runtime 清理。`pageErrors` JS 0 / console.error 0 / CSP 0；5 张 `desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新为 v0.2.1 exe；结果 `tests/smoke/last-desktop-result.json`（gitignore）。测试后核对原 `dist\data` 无 profile、lastRun 仍 `chapter/cancelled`、meta.json mtime 09:48:37 未变（未被写入）；失败截图无残留。
- **`smoke:release`（发布前组合真实链路，12/12 步通过，82.9s，exit 0）**：`tests/smoke/real-release.mjs` 用真实 `.env.local` 与临时数据目录走通：导入示例书 TXT（3 章/1104 字）→ 单书口味分析（01→02 + 自动 03 全局，45 条引文通过校验）→ 我的口味（全局画像来源书含本书）→ 新建原创参照作品（2 章×700 字，口味档案 global+本书）→ 生成大纲（2 章/5 人物/5 伏笔）→ 确认 → 写第 1 章（《七点一刻》1194 字）→ 画图工坊真实生成 1 次画面情节描述（205 字）→ 真实生图 1 张（Z-Image-Turbo，1024×1536 PNG 1,637,694 字节，约 9.8s，`asPortrait` 作为人物形象图）→ 插入第 1 章文末（新版本、字数不变）→ 导出单章 TXT（`第001章-七点一刻.txt`，含 `[插图：雾港回望·发布冒烟]`）/ 全书 TXT / EPUB（1,646,118 字节、8 条目、首条 mimetype 未压缩、1 章 XHTML 含 figure+figcaption、1 张图）→ 核对作品统计/人物形象图/图片库/版本。**上游 fetch 计数：LLM=6**（分析 map+reduce+自动全局 3、大纲 1、第 1 章 1、画面情节描述 1）、**Embedding=2**（例句批量向量 + 查询向量；BAAI/bge-m3 免费）、**Image=2**（1 次生成 + 1 次返回 URL 的图片下载，**实际仅 1 张图**，无重试/无备用）。费用估算约 **¥0.2–0.4**。结果 `tests/smoke/last-release-result.json`（gitignore），真实图 `tests/smoke/last-release-image.png`（gitignore），导出副本 `tests/.tmp/release-export.epub`（sha256 `89a7d12a589a6bfd3856e51b0f5f43f3e0cc012f687e90b737b592abc4739e06`）。
- **`smoke:art`（M6 修复脚本后重跑，4/4 步通过，22.4s，exit 0）**：deepseek-flash 1 次（1802ms、191 字）+ Z-Image-Turbo 1 张（1024×1536 PNG 1,712,339 字节 = 1672.2KB、约 19.2s；Image fetch=2 = 1 生成 + 1 下载；无备用/无重试）；`tests/smoke/last-art-result.json` 现已包含完整 `image` 块，`tests/smoke/last-art-image.png` 更新（均 gitignore）。M5 时真实消耗另计 3 次文本 + 3 张图（约 ¥0.3，脚本断言错误导致重跑，详见 [structure/tests/smoke-real-art.md](structure/tests/smoke-real-art.md)）。
- **发布前真实花费合计（M6）**：`smoke:release`（6 次 deepseek-flash + 2 次免费 bge-m3 fetch + 1 张 Z-Image-Turbo）+ `smoke:art` 重跑（1 次短文本 + 1 张 Z-Image-Turbo）= **7 次文本 + 2 张图 + 2 次免费 embedding**，估算约 **¥0.3–0.5（≤ ¥1）**；最终以服务商账单为准。`smoke:real` / `smoke:creative` 发布前未重跑（控制成本；脚本保留）。
- **全历史密钥/数据检查（发布前）**：读取 `.env.local` 的 5 个 key 值对全部 6 个提交 `git grep -F -l` → **0 命中**；`git ls-files` 475 个文件、历史 478 个不同路径中，`.env.local`/`data/`/`dist/`/`node_modules/`/`tests/.tmp/`/`.deepfin-*`/`tests/smoke/last-*`/`_fail*`/`release/` 均为 **0**；HEAD 跟踪最大文件 2.41MB，无 >50MB 文件或历史 blob；`.git` 约 77.5MB；`design/`、`research/` 自 M4 起未改动。
- **EPUBCheck 独立校验（通过）**：用 EPUBCheck 5.4.0（Java 27；从 Maven Central 取 `epubcheck-5.4.0.jar` 及依赖，GitHub Release zip 下载超时）校验上述真实链路导出的 EPUB：`Validating using EPUB version 3.3 rules. / No errors or warnings detected. / Messages: 0 fatals / 0 errors / 0 warnings / 0 infos`，exit 0（输出 `tests/.tmp/epubcheck-out.txt`，gitignore）。仅代表该导出样本；EPUB 打包器仍为自实现，见「已知限制」。
- 历史真实冒烟：里程碑 2 `smoke:creative` 13/13 步通过、116.4s（DeepSeek 7 次 + 1 张 Z-Image-Turbo，详见 `docs/ARCHITECTURE.md §16.10`）；里程碑 1 `smoke:real` 记录见 `docs/ARCHITECTURE.md`。
- 测试辅助会关闭 `fsync`（仅测试环境；仍用临时文件 + 原子 rename），避免慢磁盘拖慢测试。mock 画图返回 `build/icon.png`（256×256 可见图）以便 UI 自测与截图可见。
- 开发规范（**每次新建/修改代码或重要文件必须同步更新 `structure/` 下对应 `.md` 与根目录 `structures.md`**、密钥/数据不入库、提示词/设计要求、结构文档写法、提交检查清单等）见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 与 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md)。`structure/` 共 **145 份**逐文件文档，`structures.md` 为总索引（v0.2.1 新增 1 份 `tests/smoke-real-summarize-book.md`、追加 15 份既有文档；v0.2.0 阶段 3 新增 4 份、追加 11 份既有文档 + 2 份词表口径统一；阶段 2 新增 7 份、追加 34 份；阶段 1 新增 4 份、追加 35 份；旧份数为当时里程碑历史记录）。

---

## 目录结构

```
DeepFin/
├─ server.js                  服务入口（加载 .env.local → createApp → 监听 127.0.0.1；浏览器/开发模式）
├─ start.bat                  Windows 启动脚本（优先已构建桌面程序/启动器，其次开发模式 Electron；保留 node server.js 说明）
├─ package.json / package-lock.json / LICENSE / .gitignore / README.md / CHANGELOG.md / structures.md
├─ electron/                  桌面外壳：main.cjs（单实例/后端装配/窗口/安全/退出）、preload.cjs（最小只读标志）
├─ public/                    正式单页应用（原生 HTML/CSS/ES Modules，无构建、无外链）
│  ├─ index.html / styles.css（原型基线） / styles.app.css（页面与创作台补充） / favicon.svg
│  └─ js/                     api / app / theme / router / store / ui / icons / importModal / workModal /
│                             content（M4 正文/插图）/ download（M4 下载）/ imagePicker（M4 图片选择器）/ pages/*
│      pages/                 library / book / taste / works / work（M4 对话式创作台）/ art（M5 画图工坊）/ settings / plugins
├─ src/                       后端（零第三方运行时依赖）
│  ├─ app.js                  createApp：依赖装配/HTTP 生命周期/鉴权/静态服务
│  ├─ core/                   错误码、任务、ZIP、工具、流式/SSE 等
│  ├─ config/                 默认值、设置存储、.env 加载、脱敏
│  ├─ books/                  TXT/EPUB 解析（含 M4 插图资产）、章节切分、导入服务
│  ├─ storage/                书库 bookStore（含 assets）、作品 projectStore（含 images/story-bible/versions）
│  ├─ plugins/                插件框架、加载、安装、市场
│  ├─ models/                 LLM / Embedding / Image 适配器
│  ├─ retrieval/              关键词 BM25/向量/混合检索与例句库
│  ├─ taste/                  口味分析 v2（逐章/整本/立即总评/续跑）、全局画像、报告、手动编辑档案、S1–S6、关键词检索（keywordRanking.js）与 AI 关键词建议（keywordSuggest.js）
│  ├─ creation/               作品/大纲/章节/对话/一致性/故事圣经/自动连写/人物/人设口吻
│  │                          + M4：contentMarkdown.js、projectImages.js、exporter.js（EPUB 等）
│  │                          + M5：artService.js（画图工坊：场景描述/出图/默认画风/插入章节）
│  ├─ update/                 自动更新检查
│  └─ api/                    routes.js、routes.projects.js、routes.creation.js、校验/流式工具
├─ examples/                  示例插件与市场注册表（example-markdown-format；deepfin.pdf/docx 占位）
├─ scripts/                   build-market.mjs、make-icon.mjs、run-desktop.mjs、build-launcher.mjs、launcher/DeepFinLauncher.cs
├─ build/                     应用图标（icon.ico 多尺寸、icon.png；由 make-icon.mjs 生成，入库）
├─ tests/                     node:test 自动化（含 studio/art/keywords 等）、helpers、真实冒烟（real-api / real-creative / real-art / real-release / real-chapter-analysis / real-keywords-suggest）、ui/（cdp.mjs、real-ui.mjs、desktop-smoke.mjs、desktop-dev.mjs）
├─ docs/                      FRONTEND.md、DESKTOP.md、API.md、ARCHITECTURE.md、DEVELOPMENT.md、MODELS.md、PLUGINS.md、STRUCTURE_GUIDE.md、RELEASE_NOTES_v0.1.0.md、RELEASE_NOTES_v0.2.0.md、screenshots/
├─ structure/                 逐文件结构说明（与代码同步；见 structures.md；共 145 份）
├─ design/                    已审批设计资料与交互原型（只读基线，未修改）
├─ research/                  提示词研究草案（只读；01/02/03/04~09 已落地）
├─ data/                      开发/浏览器模式运行时数据（gitignore；首次启动自动创建）
└─ dist/                      桌面构建产物（gitignore；npm run build:win 生成）
```

桌面版数据目录：便携版 `<exe 所在目录>\data`（= 本仓库 `dist\data`）；NSIS 安装版 `%APPDATA%\DeepFin\data`；开发模式 `<项目根>\data`；`DEEPFIN_DATA_DIR` 可覆盖。数据布局（全部本机）：

```
data/
├─ settings.json              保存的设置（含密钥时仅存本机，不入库）
├─ books/<bookId>/            meta.json、source.<ext>、chapters.json、profile.json、extractions.json、report.md、vectors.json、
│                             assets/<assetId>.<ext> + assets.json（M4：原书插图）
├─ taste/global.json          全局「我的口味」画像 + 全局补充说明
├─ taste/examples.json        例句库（含向量与元数据，全局）
├─ tasks/<taskId>.json        后台任务状态（重启后运行中任务标记 interrupted；可取消任务终态 cancelled）
├─ plugins/<pluginId>/        已安装插件 + plugins-state.json
├─ images/                    画图适配器的临时图片
├─ projects/<projectId>/      project.json（含 artStyle 默认画风）、outline.json、story-bible.json、chapters.json、summary.json、messages.json、
│                             autowrite.json、versions/<cid>.json、images.json + images/<file>（项目图片库：M4 插图，M5 画图工坊生成图/上传图/人物形象图）
├─ personas.json              人设（内置「默认编辑」+ 自定义）
└─ update-state.json          自动更新检查缓存（24h）
```

---

## 文档

- [docs/FRONTEND.md](docs/FRONTEND.md) — 前端：路由/模块/组件/数据流、页面要点、交互约定、自测、截图、已知限制（**§11 模型与思考/主题/桌面壳；§12 单书分析 v2 与 S1–S6；§13 关键词找情节；§14 v0.2.1 总评失败状态与测试连接**）
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版：Electron 架构、数据/userData 目录、构建与排障、沙箱兼容、打包后实测记录（**§11 v0.2.0 阶段 1 圆角窗口；§12 v0.2.0 打包；§13 v0.2.1 打包与桌面实测**）
- [docs/API.md](docs/API.md) — 本地 API 完整文档（**§16 阶段 1；§17 阶段 2 逐章分析/立即总评/S1–S6；§18 阶段 3 关键词检索 + AI 建议；§19 v0.2.1 总评预算/失败状态/连通测试**）
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、模块职责、数据流、存储布局、并发与安全边界（**§21 模型与思考；§22 单书分析 v2/S1–S6；§23 关键词找情节；§24 v0.2.1 修复**）
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、manifest、市场注册表格式、示例插件
- [docs/MODELS.md](docs/MODELS.md) — 模型通道、按任务分配、思考强度映射、`style.fit`/`keywords.suggest` 说明（**§11 v0.2.1 连通测试与总评预算**）
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（structure 同步、密钥/数据边界、模型通道、测试与截图约定；**§17 阶段 1；§18 阶段 2；§19 关键词找情节与打包排障；§20 v0.2.1 测试/真实验收/发布核查**）
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — `structure/` 文档规范与映射
- [structures.md](structures.md) — `structure/` 总索引与总说明（145 份文档；含 v0.2.1 与里程碑 4/5/6/0.2.0 新增/同步清单）
- [CHANGELOG.md](CHANGELOG.md) — 变更记录（v0.2.1 修复、v0.2.0、v0.1.0 及里程碑摘要）
- [docs/RELEASE_NOTES_v0.2.1.md](docs/RELEASE_NOTES_v0.2.1.md) — **v0.2.1 发布说明（当前版本）**：修复说明、三个 exe 附件表与 SHA256、真实验证/费用、安装/数据目录、已知限制
- [docs/RELEASE_NOTES_v0.2.0.md](docs/RELEASE_NOTES_v0.2.0.md) — v0.2.0 发布说明（历史）
- [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md) — v0.1.0 发布说明（历史，保持不动）
- [design/README.md](design/README.md)、[research/README.md](research/README.md)、[research/sources.md](research/sources.md) — 设计与提示词研究基线（只读）

---

## 尚未包含 / 留待后续

- **关键词找情节的语义能力**：目前是字面关键词匹配（+ AI 建议字面候选），不做同义词/语义向量检索；后续可叠加语义检索与 RRF 融合。AI 候选不读取正文，无法自动识别书中专有名词。
- **画图工坊进阶能力**：图生图 / 参考图 / 局部重绘 / 自定义负面提示词 / 多张批量生成 / 图片库分页；目前为文生图 + 单张生成。
- PDF / DOCX 解析插件实现（当前仅占位条目）；插件沙箱与权限隔离（v1 为同进程加载）。
- 全局口味分析/归纳的暂停（仅取消）、并发分析队列限流；自动连写进程重启后的自动续跑（当前收敛为 interrupted，需再次发起）。
- 桌面自动下载更新（当前只检查并展示 Release 链接）、代码签名、托盘/开机自启；NSIS 安装向导自动化测试。
- 真实 `style.fit` LLM 评审的商业级冒烟、跨模型兼容性矩阵；`smoke:release` / `smoke:art` / `smoke:real` / `smoke:creative` 本轮未重跑（控制成本；脚本保留）。

## 已知限制（如实说明）

- **关键词找情节（v0.2.0 阶段 3）**：中文按子串精确匹配（不分词、无同义词/近义/语义）；单字词与高频词（≥80% 章节出现）会提示低区分度但最高章仍可能相对到 100；0–100 是相对全书最大 raw 的分数，不是概率；使用排除词或 `minDistinct` 过滤后可见最高分可能 <100；排除词语义为过滤整章（正文或标题含排除词即不显示），不参与打分；`minDistinct` 按 `matchedDistinct`（正文或标题命中的不同关键词数），`coverage` 仅按正文；`limit` 最大 1000，超出只返回前 1000 并提示；片段空白压为单空格；标题独有词 IDF 取上限；仅英文/数字按词边界。
- **AI 关键词建议**：只发送书名/作者/标签/章节数/格式 + 你的描述（不发正文）；可能少于 8 个、含重复/不常用词或目标书里不存在的词，服务端清洗（2–16 字、去标点、去重、权重 1–3、最多 20 个）并提示；不自动加入/覆盖关键词；未配置模型或上游失败时给出清晰错误，但本地检索仍可用；`usage` 仅本次调用统计，非后台任务；无临时 override/备用模型。
- **文笔增强 S1–S6**：S1 指标、S3 场景推断、S4 套路词扫描均为确定性启发式（非语义模型）；S2 由模型按 10 维输出，可能缺维度或引文降级；S5 本地 5 项等权，LLM 评审失败保留本地分；**真实 `style.fit` LLM 调用未做真实冒烟**（仅 mock 与 DeepSeek 同协议验证）；内置词表实际 99 词（旧文档“96 词”为口径差异，以 `DEFAULT_CLICHE_WORDS.length` 为准）；完整真实逐章/文笔链路证据为阶段 2 `smoke:chapter` 7/7（本轮未重跑）。
- **单书分析 v2**：逐章模式不更新整本分析的分块记录；短章只按顺序合并相邻章；逐章总评最多送 60 章且章节记录 JSON ≤80,000 字符（更多/更大时均匀抽样，`stats.basedOnChapters` 仍是全部已完成章节数、`stats.reduceSampledChapters` 是实际送入的抽样数），不是对每章都直接进入 reduce；**v0.2.1 预算/兜底**：首次 reduce `max_tokens=32768`，预算/截断/空内容/JSON 类失败后自动 `65536` + 临时关闭思考重试至少 1 次（`maxMapRetries=0` 时也保留这次兜底；`usage.retries` 统计它；失败调用若上游已返回 usage 也计入 calls/tokens）；上游安全过滤（`content_filter`）或空内容可能使首轮失败并多 1 次调用，最终失败会保留 `finishReason/truncated/preview/tail/usage` details；其他 OpenAI 兼容通道若不接受 32768/65536 会返回 `MODEL_BAD_REQUEST`（未做按错误自动下调预算的适配）。`usage.retries` 不含 LLMAdapter 内部瞬时重试；单章/批量重分析不自动重算总评；空正文章节不计入分母；总评失败/取消不清理章节、旧档案与 `profileStale` 保持原值。
- **前端/桌面**：只在 Chromium/Edge 与 Windows 上验证；无 Firefox/Safari/macOS/Linux 测试。无后端分页（书库限 500、作品限 200、图片选择器一次列出全部图片）。便携版每次启动需解压（本机约 30–60 秒）；NSIS 安装包仅构建，未做真实安装/卸载自动化验证（沿用 v0.1.0 静默安装未验证记录）；`desktop-dev.mjs` 本轮未重跑（窗口代码未变）；旧 `docs/screenshots/desktop-window-*` 仍为阶段 1 开发 Electron 截图（v0.2.0 窗口）。
- **沙箱/启动器**：启动器仅在 OS build < 19041 时对子进程关闭 Chromium 沙箱并加 `--no-sandbox`（如本机 Windows Server 2019 17763）；现代 Windows 10 2004+/11 保持沙箱开启。旧内核直接双击原始便携版可能无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat`。
- **桌面配置**：打包版不读取 `.env.local`；首次使用需在设置页添加通道并分配任务（或在数据目录预置 `settings.json`）。`%APPDATA%` 不可写的受限环境中安装版可能无法启动（改用便携版或 `DEEPFIN_DATA_DIR`）。
- **构建网络（v0.2.0 实测）**：electron-builder 默认下载 Electron 在本机网络下会卡住；正式构建使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成；若构建被手动中断，`%TEMP%\eb-dl-*.lock.lock` 残留锁会让下次构建等待约 10 分钟（确认无构建进程后删除，或等待 stale）。`npm.cmd run build:win` 原脚本仍走默认下载；受限网络按 [docs/DESKTOP.md §12](docs/DESKTOP.md) 操作。
- **创作台/插图**：单章导出仅 TXT；MD 单文件不内嵌图片（自包含用 MD-ZIP/EPUB）；EPUB 为自实现打包器（v0.1.0 曾用 EPUBCheck 5.4.0 校验真实样本通过；v0.2.0 未重跑独立 EPUBCheck）；插图与图注不计字数；AI 重写/扩写/润色把原图标记保留到新正文末尾；插图按段落之后插入（非字符级夹注）；上传仅 PNG/JPG/WEBP 且默认 ≤8MB（GIF/SVG 拒绝）；全自动连写轮询间隔 1.3s；创作台在 1100px 宽度下窄列可用但更窄未做单栏折叠。
- **画图工坊**：仅文生图（不做图生图/参考图/局部重绘/自定义负面提示词）；画面情节描述由模型生成约 80–200 字、服务端最长 500 字不硬截断；人物模式需先选人物；「重画」按已保存描述/画风重新计费；画风提示词「用户优先」；默认画风仅在请求未带画风字段时套用；插入章节固定文末 + 宽度中、生成新版本；图库一次取回全部图片（未分页）；删除不可恢复；复制依赖剪贴板权限；未配置画图模型时无法生成；未配置文本模型时只能手写描述。
- **画图模型与成本**：出图质量/尺寸/行为取决于所配置服务；Z-Image-Turbo 主模型失败会自动尝试备用模型并可能按尺寸链重试（增加调用与费用）；阶段 3 真实调用仅 `smoke:keywords` 1 次 `deepseek-flash`（约 ¥0.01），阶段 2 曾做 7 次文本 + 2 次免费 embedding 的逐章冒烟；**v0.2.1 真实调用**（均在用户数据副本/小探针，未改原数据）：修复前复现 2 次（各 39,059/8,192 tokens）、max_tokens 探测 3 次（各 11/1）、修复后 272 章真实总评 5 次文本（reduce 2 次：39,059/13,279、39,034/4,563；口吻/说明 2 次：579/122、581/111；全局 03 一次：2,605/1,090）+ 5 次 embedding 共 2,983 prompt tokens、官方测试连接 3 次（各 11/1 tokens）；未查询账单，具体费用以 DeepSeek/硅基流动账单为准。本轮未跑 `smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords`，其历史费用与结果记录保留在 CHANGELOG/结构文档中。
- **导入/导出**：EPUB 导入不支持加密/DRM、ZIP64、非 UTF-8 OPF/正文；图片仅导入 PNG/JPG/GIF/WEBP（每本 ≤200 张、单张 ≤5MB、总 ≤30MB），SVG/远程/`data:` 图片跳过并 warning；TXT 插图占位符为 `[插图：图注]`/`[插图]`；导入/导出均为确定性代码，不调用模型。
- **插件与模型**：插件与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；模型输出质量依赖上游，代码只保证结构清洗、引文/JSON 校验与降级标注；`personaReport` 开启后 `overall`/`summary` 为口吻包装文字（原文保留在 `overallOriginal`/`summaryOriginal`）；部分第三方 OpenAI 兼容服务不返回 usage 时用量为 0。
- **测试**：E2E 依赖 `data-*` 选择器与 mock 上游行为；自测数据为 mock 示例，不含真实密钥/用户数据；`npm test` 全部使用临时目录与 mock 上游，不访问真实外网。`tests/smoke/real-summarize-book.mjs` 默认拒绝指向 `dist/data` 或 `data/`，只允许在副本上运行并设文本调用硬上限（默认 6 次）；真实模型输出有随机性，验收以任务完成与结构/引文校验为准，而非固定回复文本。

## 致谢

- **研究来源**：口味分析（01/02/03）、逐章生成（04/05/08/09）、一致性自检（06）、人物图鉴（07）与创作对话口吻等提示词设计，参考了 [research/sources.md](research/sources.md) 中列出的论文、开源项目、写作教材与文章（如 Save the Cat 节拍、Scene/Sequel、Re3 递归重写、novelist / oh-story-claudecode / awesome-story-skills 等），以及 [research/README.md](research/README.md) 的方法说明；研究资料作为只读基线保留在仓库中，未在本版本中修改。
- **设计与原型**：界面信息架构与 E 亮色 / F 暗色设计 token 来自项目 `design/` 下已审批的 `ui-prototype.html` 与 `design/README.md`（只读基线）。
- **开源与平台**：感谢 Electron、electron-builder、Node.js 以及 DeepSeek、硅基流动等为本项目提供运行与模型能力的基础设施；各组件遵循其各自许可证。
- **参与试用与反馈**：感谢在里程碑验收中提出需求与问题清单的用户与 Chief，包括导出增强、画图工坊与发布前检查等要求。

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)（非商业用途：允许个人非商业使用、修改与分发，**禁止商业盈利**；许可全文见 `LICENSE`）。最终开源仓库：`github.com/Gen1us1337/DeepFin`。本轮只做本地 git commit，**未添加远端、未推送到 GitHub**（建仓库、推送、发 Release 由 Chief 完成）。