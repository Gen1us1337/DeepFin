# src/creation/chapterService.js

## 职责
章节正文的生成与编辑：05 整章生成（generate）、08 续写/重写/扩写/润色（作为 generate 的 action）、手动保存（PUT）、版本列表/读取/恢复；所有改正文操作新建版本（每章最多保留 200 版）；正文变化清空 `chapter.consistency`；锁 `chapter:<projectId>:<chapterId>` 串行；自动连写进行中拒绝手动写操作（409 `AUTO_WRITE_IN_PROGRESS`，internal 除外）。

## 导出与签名
- `parseLengthHint(text) -> number|null`：从「扩写到 800 字」「续写 600 字」等解析 50..20000 的目标字数。
- `class ChapterService`
  - `constructor({store, llm, settings, globalTaste, bookStore, exampleSearch, outlineService, lock, logger?, now?})`。
  - `assertNoAutoWrite(projectId, {internal=false})`：读 autowrite.json，active 且非 internal → 409 `AUTO_WRITE_IN_PROGRESS`（details.taskId/currentChapterId）。
  - `listChapters(projectId) -> {total, items}`（摘要：id/index/volumeTitle/title/goal/status/wordCount/targetWords/hasContent/currentVersionId/consistencyOk/updatedAt，无正文）；`getChapter(projectId, chapterId) -> chapter`。
  - `generate({projectId, chapterId, instructions='', action='generate', internal=false, signal}) -> {chapter, version, action, warnings, meta, model}`：校验 action∈generate|continue|rewrite|expand|polish、instructions≤2000；`outlineService.assertCanWrite`；`generate` 或空章的 `continue` → 05（chat temp 0.85、`maxTokens=clamp(targetWords×2+1200,2000,8192)`、retries 1、timeout 240s）；其它空章 → 400；编辑走 08（continue 只输出新增部分由代码拼接为「原文 + 两换行 + 新增」；rewrite/expand/polish 输出整章清洗；润色字数>1.35× 或重写<0.4× 给 warnings；扩写目标取 parseLengthHint 否则约 1.5×）。`_commit` 写章节（status draft、wordCount、currentVersionId、consistency=null、generatedAt）并追加版本；返回实际 action（continue 遇空章 → 'generate'）。
  - `saveManual({projectId, chapterId, patch:{content?,title?,status?}}) -> {chapter, version|null}`：正文变化才建版本（action `save`）；status 可改 `pending|draft|done`（有正文不能改回 pending）；标题同步 outline；无实际变化 version=null；空正文/未知字段 → 400。
  - `listVersions(projectId, chapterId) -> {chapterId, currentVersionId, total, items}`（元数据 + preview≤80 + isCurrent）。
  - `getVersion(projectId, chapterId, versionId) -> version`（404 `VERSION_NOT_FOUND`）。
  - `restoreVersion({projectId, chapterId, versionId}) -> {chapter, version}`：把目标版本内容作为新版本（action `restore`、`restoredFrom`），不丢历史。
- 版本结构：`{versionId:'v_...', chapterId, createdAt, action:'generate|continue|rewrite|expand|polish|save|restore', instructions, content, wordCount, model, parentVersionId, restoredFrom?, meta?}`。

## 调用方式 / 参数 / 返回
路由：`PUT /projects/:id/chapters/:cid`、`POST .../chapters/:cid/generate`、版本 `GET .../versions`、`GET .../versions/:vid`、`POST .../versions/:vid/restore`；`ChatService` 写/改时调用 `generate`；`AutoWriteService` 以 `internal:true, signal` 调用 `generate`。

## 依赖
`../core/errors.js`、`../core/ids.js`、`./prompts.js`、`./validate.js`、`./context.js`、`../storage/projectStore.js`、`outlineService`、`llm`、`settings`、`globalTaste`、`bookStore`、`exampleSearch`、`lock`。

## 数据流
章节 + 大纲 + 圣经 + 前情 + 口味 + 例句 + 原书素材 → 05/08 提示词 → LLM → 清洗 → `chapters.json` + `versions/<cid>.json`。
注意：`_commit` 先 `mutateChapters`（project 锁）再 `appendVersion`（project 锁），顺序获取不嵌套，避免死锁。

## 示例
```js
const r = await chapterService.generate({ projectId: pid, chapterId: cid, action:'expand', instructions:'扩写到 800 字' });
// r.action='expand', r.version.content 为整章全文, r.chapter.wordCount 已更新
```
测试：`tests/creation.test.mjs`（parseLengthHint）、`tests/projects-api.test.mjs`（生成/08 操作/版本/恢复/手动保存/互斥）。

## 里程碑 2 真实冒烟修复
- 05 生成 `max_tokens = clamp(targetWords×3+2000, 4096, 8192)`、08 各操作 `×3+1500`（保底 4096），仍保持思考模式：修复真实 deepseek-flash 因 reasoning 占预算导致章节只写一半（曾目标 1000 字仅 581 字；调大后 1049 字）。

---

## 里程碑 4 增补
- **构造**：新增 `imageLibrary`（ProjectImageService，可空）；新增私有 `_sanitizeContent(projectId, content)`：`normalizeContentWithImages(content, { validImageIds: await imageLibrary.validIds(projectId), keepSchemes: ['img'] })`，写出前统一清理失效/非项目图标记。
- **新增方法** `exportChapter(projectId, chapterId) -> { filename, content, contentType, chapters:1, wordCount, imageCount }`：读取章节（空正文 400），用 `buildChapterTxt` 生成单章 TXT（文件名 `第NNN章-标题.txt`；插图输出 `[插图：图注]`/`[插图]`）；不调用模型。
- **getChapter**：返回前清理失效标记（不写盘），`wordCount` 用 `countContentWords`（纯文本、插图/图注不计）。
- **生成/改写上下文**：`_buildContexts` 等发往 LLM 的正文改用 `extractPlainText`；`_editText` 的 rewrite/expand/polish 输出经 `preserveImagesAfterEdit(新正文, 原含图正文)` 保留原图标记到末尾（续写保留原含图正文），提交前清理，`_commit` 字数用 `countContentWords`。
- **saveManual**：保存前 `explodeInlineImageMarkers`（行内标记提升到段后）→ `_sanitizeContent`；清理后空内容 400 `VALIDATION_ERROR`；`status='pending'` 时用 `hasRenderableContent` 判断；字数纯文本；返回新版本（含 `imageCount`）。
- **listVersions / restoreVersion**：preview 用纯文本并新增 `imageCount`；恢复前清理，空/无可渲染内容 400；恢复生成新版本（`action:'restore'`）。
- 测试：`tests/studio.test.mjs`、`tests/creation.test.mjs`、`tests/projects-api.test.mjs`。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `_chatText(messages, {maxTokens,temperature,signal,label,taskId,override=null}) -> Promise<chat 结果>`：`llm.chat({messages,taskId,override,temperature,maxTokens,timeoutMs:240000,retries:1,signal,label})`。
- `_generateText({..., override=null})` 使用 `taskId:'chapter.write'`；`_editText({..., override=null})` 使用 `taskId:'chapter.revise'`。
- `generate({projectId,chapterId,instructions='',action='generate',internal=false,signal,override=null})`：预检 `llm.ensureConfigured(action==='generate'?'chapter.write':'chapter.revise', override)`；override 透传到 `_generateText/_editText`；其余版本/保存/导出逻辑不变。
- 手动保存/导出/恢复不调用模型，不涉及任务路由。
### 示例
```js
await chapterService.generate({ projectId, chapterId, action:'rewrite', instructions:'更克制', override:{ channelId:'ch_alt', model:'alt-text', thinking:'low' } });
```

---

## v0.2.0 阶段 2 增补（S3/S4/S5/S6 接入）
- 新增导入：'buildPovStylesContext'（context）、'inferSceneTypeFromText'（sceneTypes）、'scanClicheWords, avoidWordsForText'（clicheWords）、'evaluateStyleFit'（taste/styleFit）。
- '_buildContexts'：'sceneType = inferSceneTypeFromText(标题+目标+关键事件+userRequest)' 传入 'retrieveExamples({…, sceneType})'；调用 'buildPovStylesContext' 并把口吻块追加到 'tasteText'；返回值新增 'povText'、'sceneType'。
- '_generateText'：读取 'analysis.clicheWords'，用 'avoidWordsForText(目标/关键事件/标题, words, {max:20})' 生成 'avoidWords' 传给 'buildChapterMessages'；meta 增加 'sceneType, examplesSceneTypeMatched, povStylesInjected'。
- '_editText'（续写/重写/扩写/润色）：'avoidWordsForText(oldContent, analysis.clicheWords, {max:28})' → 'buildEditMessages({…, avoidWords})'（提示词末尾「【避免套路词 / AI 腔】」约束）；meta 增加 'sceneType, examplesSceneTypeMatched, povStylesInjected, avoidWords'。
- '_commit'：更新章节时清空 'ch.styleFit = null'（正文变化旧评分失效），其余同旧版。
- 'generate()'：commit 之后若 'settings.analysis.styleFit' 为真 → '_evaluateAndStoreStyleFit({project, chapter: committed.chapter, chapters: 最新章节, override})'；成功返回 'styleFit'，失败返回 'styleFitError {code,message}'（不抛错、不影响正文/版本）；返回值 'chapter' 仍为 '_commit' 的 chapter（styleFit 在顶层 'styleFit' 与 GET 章节中可见）。
- 新方法 '_evaluateAndStoreStyleFit({project, chapter, chapters, override})'：'evaluateStyleFit(...)' + 'store.mutateChapters' 只写 'ch.styleFit'（不改 updatedAt/正文/版本）。
- 新方法 'evaluateStyleFitForChapter(projectId, chapterId, {override=null})'：章节锁内加载 project/chapters/chapter；空正文字符（纯文本）→ 400 VALIDATION_ERROR；评估并保存，返回 '{styleFit, chapter}'（手动「评估/重评」始终可用，LLM 失败仅记 'llmError'）。
- 新方法 'scanChapterCliches(projectId, chapterId) -> {chapterId,total,distinct,hits,wordCount}'：按当前 'analysis.clicheWords' 扫描纯文本。
- 依赖：'taste/styleFit.js'、'taste/clicheWords.js'、'taste/sceneTypes.js'、'creation/context.js'。
- 测试：'tests/style-enhance.test.mjs'（自动评估/关闭/手动/LLM 失败/套路词约束/场景与口吻注入）、'tests/ui/real-ui.mjs'（章节视图 S4/S5、润色提示约束）。

## v0.5.0 增补（上下文接入口吻卡/最近原文/避免句式）
- import `buildCharacterVoiceCards`、`buildRecentAnchor`。
- `_buildContexts(project, chapter, chapters, bible, summary, userRequest, {forEdit})`：用纯文本章节计算 `voiceCards = buildCharacterVoiceCards(bible, plainChapter, userRequest)`、`recentAnchor = buildRecentAnchor({chapters: plainChapters, currentIndex: plainChapter.index, maxChars: forEdit ? 1800 : 2400})`，返回新增 `voiceCards/recentAnchor`。
- `_generateText`：buildChapterMessages 传 `characterVoiceCards: ctx.voiceCards, recentAnchor: ctx.recentAnchor`（avoidLine 默认带句式列表）；meta 新增 `voiceCardsInjected/recentAnchorChars`。
- `_editText`：buildEditMessages 传同样两个字段；meta 同步 voiceCardsInjected/recentAnchorChars；续写仍取原正文最后 2000 字、润色/重写/扩写 8000 字上限与版本/字数保护不变。

## v0.5.3 增补（完整大纲/上一章上下文/交接卡/后台自检）
- 依赖新增：context 的 `formatOutlineComplete/buildStableVoiceCards/formatCurrentChapterPointer`，handoff 的 `buildPrevChapterContext/splitChapterResponse`。
- `_buildContexts(project, chapter, chapters, bible, summary, userRequest, { forEdit=false, outline=null })`：读 `settings.getEffective().creation.prevChapterContext`（'handoff' 否则 'full'）；构建 fullOutline/prevContext/voiceCards/currentChapterPointer；使用上一章上下文（used !== 'none'）时 `recentAnchor=''` 且 `buildRecap({..., omitPreviousText:true})`；tasteText 不再拼 povText（`povText` 单独返回，经 `povStyles` 参数进入动态区）；返回新增 `fullOutline, prevContext, currentChapterPointer`。
- `_generateText({..., outline})` / `_editText({..., outline})`：把 fullOutline/storyBible/prevChapterContext/currentChapterPointer/povStyles 传给 builders；模型回复用 `splitChapterResponse` 切正文/卡；返回 `{ content, actualAction, model, handoff, warnings, meta }`；warnings 汇总 prevContext.warning 与 split.warning；meta 新增 `outlineChars, prevContextUsed, prevContextFallback, handoffValid`。
- `_commit({..., handoff=null})`：版本创建后若有有效 handoff → `version.handoff = {...handoff, valid:true, versionId:version.versionId, createdAt, stale:false}`；章节 `ch.handoff = version.handoff || null`（无卡/解析失败清空）。
- `generate()` 把 `result.handoff` 与 warnings 传入/返回。
- `saveManual()`：正文变化生成新版本时 `next.handoff = null`（旧卡立即作废）；`restoreVersion()` 走无 handoff 的 `_commit` 清空卡。
- `listChapters()` 每项新增 `consistencyVersionId: c.consistency?.versionId || null`（前端/自检完成判断用）。

