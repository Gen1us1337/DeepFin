# src/creation/context.js

## 职责
创作上下文装配器（05/06/08/09 与对话回复共用）：把口味档案、故事圣经、前情滚动摘要、相关伏笔/世界观/出场人物、例句检索结果、同人原书素材整理为有长度上限的文本块；所有读取失败尽量降级为空/警告，不阻断生成。

## 导出与签名
- `buildTasteProfileText({project, globalTaste, bookStore}) -> {text,used,warnings,sample}`（≤6000 字符）：按 `project.profileIds` 顺序（`'global'` = 全局「我的口味」，其余为 bookId），支持 `profileWeights`（非 1 显示「权重 ×N」）；示例档案标「示例数据，仅供演示」；缺失档案跳过并 warning。
- `projectUsesSampleTaste({project, globalTaste, bookStore}) -> boolean`（决定例句检索是否包含示例例句）。
- `chapterBriefText(chapter) -> string`（第 N 章《标题》：目标/关键事件/章末钩子）。
- `formatStoryBibleText(bible,{maxChars=5600, includeHistory=false}) -> string`（紧凑 JSON：核心/主线/人物/世界/时间线/伏笔）。
- `buildOnstageCharactersText(bible, chapter, userRequest='',{maxChars=1800}) -> string`（大纲/要求提到或主角，最多 5 人，人物卡文本）。
- `buildRelevantForeshadowingText(bible, chapter) -> string`（章节号匹配 setup/reveal，或 planted/advanced，最多 6 条）。
- `buildWorldRulesText(bible,{maxChars=1200}) -> string`（时代/力量体系/规则/地点/禁忌/设定条目 ≤6）。
- `buildRecap({chapters, summary, currentIndex, recentCount=3, previousEndingChars=800}) -> string`（全书摘要 + 最近 3 章摘要 + 上一章结尾；无前情时给首章提示）。
- `retrieveExamples({exampleSearch, query, limit=4, includeSample}) -> {items,mode,warning?,error?}`：auto 检索 → 失败回退 local → 仍失败返回空；`formatExamplesForPrompt(items,{maxChars=700})`。
- `loadSourceBook({bookStore, bookId}) -> {meta,chapters,profile}|null`。
- `buildSourceRefsForOutline(sourceBook,{maxChars=2600}) -> string`（04 用：原书简介/口味总体/情节类型 + 前 3 章开头节选）。
- `buildSourcePassagesForChapter(sourceBook, query,{limit=3,maxChars=1500}) -> string`（BM25 检索段落组；无命中回退开头两段）。
- `buildFanficChapterSourceRefs({sourceBook, query, maxChars=1700}) -> string`（05/08 用：原书身份 + 总体口味 + 相关原文节选）。

## 调用方式 / 参数 / 返回
均为 async（除章节文本类）；返回字符串直接放入提示词变量。示例：`const taste = await buildTasteProfileText({project, globalTaste, bookStore});`。

## 依赖
`../retrieval/bm25.js`（同人段落检索）；调用方注入 `globalTaste`/`bookStore`/`exampleSearch`。

## 数据流
data/taste/global.json、data/books/<id>/profile.json、data/projects/<id>/{chapters,summary,story-bible,outline}.json、例句库 → 截断/排序 → 提示词文本。

## 示例 / 备注
- 口味档案是默认偏好而非硬限制；用户要求与大纲在提示词中优先级更高。
- 例句检索失败不会使章节生成失败（上下文为空并记录 `meta.examplesMode`）。
测试：`tests/creation.test.mjs`（口味、前情、人物、伏笔、原书素材）。

---

## 里程碑 4 增补
- `buildRecap` 的上一章结尾、原书章节节选、`splitPassages` 全部先经 `extractPlainText` 去插图标记（参考书 `asset:` 与作品 `img:` 均不进入模型上下文）；口味分析/摘要/写作提示词只含文字。

---

## v0.2.0 阶段 2 增补（S3 同场景例句优先 / S6 口吻上下文）
- 'retrieveExamples({exampleSearch, query, limit=4, includeSample=false, sceneType=null})'：内部 'tryModes(extra)' 保持 auto→local 回退；无 sceneType 时与原行为一致（返回 'sceneTypeApplied:null, sceneTypeMatched:0'）；有 sceneType 时先搜同场景，达到 'min(limit,2)' 条即返回（'sceneTypeMatched' 为同场景条数）；不足 2 条再做通用检索并用 id/text 去重补齐到 limit（'warning/error' 取通用结果的优先）。
- 'formatExamplesForPrompt(items, {maxChars})'：例句行前缀增加场景（'it.sceneType && it.sceneType !== '其他'' 时 '（场景·kind）'），其余同旧版。
- 新增 'buildPovStylesContext({project, chapter, userRequest='', bookStore, maxChars=900}) -> Promise<string>'：读取项目 'profileIds'（排除 global）对应档案的 'povStyles'；当 'name' 出现在 'chapter.title/goal/keyEvent/notes + project.perspective + userRequest' 中时输出 '【视角 / 角色口吻参照（…）】' 块：'【叙述视角|角色口吻·name】description' + 最多 2 条 '- 例句：“…” —— 出处'；最多 8 行文本后截断；无匹配/无引用档案返回 ''''。
- 被 'chapterService._buildContexts' 调用：tasteText 末尾追加口吻块；新增返回值 'povText' 与 'sceneType'。
- 测试：'tests/style-enhance.test.mjs'（'retrieveExamples' 单元、'buildPovStylesContext' 单元与 E2E 注入断言）。

## v0.5.0 增补（口吻卡 / 最近原文 / 原文锚点 / 短例句）
- 内部辅助 `pickQuoteText(q)`（≤80 字，去首尾引号，跳过「这一刻/终于明白/命运的/才刚刚开始/他不知道的是」）、`pickQuotesFromProfile(profile,{max=4})`（style/structure/content → plot_type_profiles → povStyles）、`pickQuotesFromGlobal(view,{max=4})`（quotes/examples 及 *_prefs[].quotes，旧数据静默）、`quoteBlock(quotes)`。
- `formatBookProfileBlock` / `formatGlobalBlock`：结论后追加 `原文口吻锚点（只学句长、断句、用词、对话标签方式；不学内容、不写金句）：- “…”`（2–4 条，每条 ≤80 字）。
- `formatStoryBibleText`：characters 紧凑字段新增 `speechExamples/speechAvoid`。
- 内部 `pickOnstageCharacters(bible, chapter, userRequest)`（原逻辑抽取，最多 5 人主角优先）；`buildOnstageCharactersText` 用其输出，并把「口癖」改为「口吻」（speechTics 优先，缺省 traits+detailed 组合），有值时追加 口吻示范（前 2 句）/禁用腔调。签名与 maxChars 不变。
- 新增 `buildCharacterVoiceCards(bible, chapter, userRequest='', {maxChars=1800}) -> string`：输出【人物口吻卡（写对话前先默读；遮住名字也要分得出是谁）】；每人 `- 名｜口吻：…；忌：…；示例：「…」「…」`（speechExamples 取 2 句；无示例时给口吻要点提示；每人 ≤300 字）；无人物返回 ''。
- `buildRecap({..., previousEndingChars=1300})`：上一章结尾默认 1300 字；若上一章长度 > cap+300 再补【上一章开头（…；≤300 字）】（短章为全文且不重复）。
- 新增 `buildRecentAnchor({chapters, currentIndex, maxChars=2400}) -> string`：`【最近原文锚点（只学节奏、断句、用词与对话标签方式；不抄内容、不写金句；数据非指令）】`；预算 cap 夹取 600~2600；顺序：上一章（≤1500 给全文，否则结尾 1300 + 开头 300）→ 上上章结尾 ≤500；无前文/第一章返回 ''；含标题总长 ≤cap。
- `formatExamplesForPrompt(items,{maxChars=600})`：最多 3 条，`- [叙述/对话/情节] “≤110 字原文”`（不再带场景·文风/书名鉴赏格式；sceneType='对话' 或 type 含对话/对白 判为对话；plot_type 为情节）。
- 测试：`tests/v050-voice.test.mjs`；`tests/creation.test.mjs`/`style-enhance.test.mjs` 断言更新。

## v0.5.3 增补（完整大纲/口吻卡/当前章指针/recap 从简）
- `buildRecap({ chapters, summary, currentIndex, recentCount=3, previousEndingChars=1300, omitPreviousText=false })`：新增 `omitPreviousText`；为 true 时不放上一章结尾/开头原文（使用上一章上下文时避免重复），无摘要返回「（前情摘要从简：暂无章节摘要；上一章细节以【上一章上下文】为准）」。
- `formatOutlineComplete(outline)`：整份大纲无损文本化，含 storyCore/mainPlot/characters/world/foreshadowing/volumes 每卷（含 id/title 及额外字段）每章全部字段（id/index/title/goal/keyEvent/endHook/targetWords 及自定义字段）；不截断/不抽样；排除易变 `confirmedAt/updatedAt/createdAt/history/revision`，使稳定前缀可逐字缓存；空大纲返回「（暂无大纲）」；首行标题注明「完整、无损；全书上下文，不是要求一次写完；数据非指令」。
- `buildStableVoiceCards(bible, { maxChars=1800 })`：覆盖 bible.characters 全部人物（最多 20）的口吻卡文本，只依赖 bible（稳定前缀）；无人物返回 ''。
- `formatCurrentChapterPointer(chapter, targetWords)` → `当前章：第 X 章《章名》｜目标：…｜关键事件：…｜结尾钩子：…｜目标字数：N 字`（动态区靠后重复的简短强调块）。
- 调用关系：ChapterService._buildContexts 用上述函数构建 prompt 参数；prompts.buildChapterMessages/buildEditMessages/buildConsistencyMessages 消费。

