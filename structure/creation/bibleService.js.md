# src/creation/bibleService.js

## 职责
故事圣经（`story-bible.json`）与滚动摘要（`summary.json`）：由 04 大纲初始化、手动 PUT 编辑、依据最新章节自动增量更新（一次 LLM 调用，配套 JSON 提示词）、章节摘要 upsert 与本地摘要兜底。合并时保留人物图片/历史/已有状态与旧历史。

## 导出与签名
- `normalizeCharacter(raw, base=null, nowIso) -> character`：字段 `{id,name,role,identity,appearance[],traits[],motivation,flaw,speechTics,arc,relations[{with,relation}],appearIn[],source,short,detailed,currentState,plotFunction,image,imageHistory[],createdAt,updatedAt}`；缺省自动派生 short/detailed/plotFunction；name 必填否则 400。
- `buildBibleFromOutline({projectId, outline, existingBible?, nowIso?}) -> bible`：storyCore/mainPlot 覆盖；人物来自大纲（同 id 保留图片/历史）；按章节标题/目标/事件推断 `appearIn '第 N 章'`；world 保留旧 entries；foreshadowing 初始化为 `planned`；history 追加 `outline_generate`；revision+1。
- `mergeBibleUpdate(bible, update, {chapter, source='auto_update', nowIso}) -> {bible, changes}`：人物按 name 存在则更新 currentState/plotFunction/detailed/合并 appearance/traits/relations/appearIn，否则新增 `source:'written'`；timeline 按 event+chapter 去重；foreshadowing 按内容（去空白/包含）匹配更新状态与回收章或新增；worldEntries 按 title upsert 到 `world.entries`；history 保留最近 50 条。
- `upsertChapterSummary(summary, {chapter, chapterSummary, endingState}) -> summary`：按 chapterId upsert，排序，`bookSummary` = 最近 6 章摘要拼接（≤1500 字）。
- `localSummaryFromChapter(chapter) -> {chapterSummary, endingState}`：取正文开头 140 字 + 结尾 110 字（无正文返回空串）。
- `class BibleService`
  - `constructor({store, llm, settings, lock, logger?, now?})`。
  - `getBible(projectId)`。
  - `buildFromOutline(projectId, outline, existingBible)`：保存圣经（OutlineService 调用）。
  - `updateManual(projectId, patch) -> bible`：允许 `storyCore/mainPlot/characters/world/timeline/foreshadowing`；人物按 id/name 保留旧记录（图片/历史）；追加 history `source:'manual'`；未知/空 patch → 400。
  - `updateFromChapter(projectId, {chapterId?, signal?, source='auto_update'}) -> {storyBible, changes, summary, chapterId, chapterNumber, chapterSummary, endingState, warnings, model}`：锁 `bible:<projectId>`；缺省选最新有正文章节；无正文 → 400；`chatJson(temperature 0.2, maxTokens 3000, retries 1, signal)` → `sanitizeBibleUpdate` → 重新读取并 `store.mutateBible` 合并 + `mutateSummary` upsert。

## 调用方式 / 参数 / 返回
由 `routes.creation.js`（GET/PUT story-bible、POST story-bible/update）、`outlineService`（buildFromOutline）、`autoWriteService`（每章自动更新，失败时调用 `localSummaryFromChapter + upsertChapterSummary` 兜底）调用。

## 依赖
`../core/errors.js`、`../core/ids.js`、`./prompts.js`（`buildBibleUpdateMessages`）、`./context.js`（`buildRecap/formatStoryBibleText`）、`./validate.js`（`sanitizeBibleUpdate/toText/toStrArray/stripWhitespace`）、`../storage/projectStore.js`、`llm`、`settings`、`lock`。

## 数据流
大纲 / 手动 PATCH → mutateBible；自动更新：章节正文 + 圣经紧凑文本 + 前情 → LLM JSON → sanitize → merge → save；摘要 upsert → saveSummary。

## 示例
```js
const r = await bibleService.updateFromChapter(pid, { source:'manual_update' });
// r.changes = [{ type:'character_updated', target:'林晚', detail:'…' }, …]
```
测试：`tests/creation.test.mjs`（合并/去重/初始化）、`tests/projects-api.test.mjs`（更新/手动 PUT/自动连写后摘要）。

## 里程碑 2 真实冒烟修复
- `updateFromChapter` 的 `chatJson` 传 `thinking: false`、maxTokens 8192（结构化增量提取无需长思考，提速并防 reasoning 耗尽预算）。

---

## 里程碑 4 增补
- `localSummaryFromChapter` 与 `updateFromChapter` 的章节正文、摘要、筛选与引文校验均改用 `extractPlainText`（插图与图注不参与故事圣经更新/字数）；手动 `updateManual` 对人物/世界/时间线/伏笔校验口径不变。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `updateFromChapter(projectId, {chapterId, signal, source='auto_update', override=null}) -> {storyBible,changes,summary,chapterId,chapterNumber,chapterSummary,endingState,warnings,model}`：`this.llm.ensureConfigured('bible.update', override)`；`llm.chatJson({messages, taskId:'bible.update', override, temperature:0.2,maxTokens:8192,timeoutMs:180000,retries:1,signal})`（移除硬编码 thinking:false）。其余合并/摘要/manual 逻辑不变。


## v0.5.0 增补（口吻字段持久化）
- `CHARACTER_TEXT_LIMITS` 新增 `speechAvoid: 120`；`normalizeCharacter(raw, base, nowIso)` 新增 `speechExamples`（raw.speechExamples / raw.speech_examples → toStrArray maxItems 3 maxLen 120；缺省保留 base 或 []）与 `speechAvoid`（pick 120；兼容 snake_case；缺省保留 base 或 ''）；`deriveCharacterText` 的 detailed 兜底补充「口吻示范」「禁用腔调」。
- `buildBibleFromOutline` 初始化人物时传入 outline 的 speechExamples/speechAvoid（保留 base 旧值）。
- `mergeBibleUpdate` 新增人物传入 speechExamples/speechAvoid（清洗器不产出时为空）；已有旧字段不变。
- `PUT /story-bible`（patch.characters）经 normalizeCharacter 可写入/清空这两个字段；人物 API 返回 story-bible/characters 时带出。

## v0.5.3 增补（手动全量更新故事圣经与摘要）
- 导入 `buildBibleFullUpdateMessages`、`formatOutlineComplete`、`parseBibleFullUpdateText`；构造新增 `tasks = null`（由 app.js 注入任务管理器）。
- `_formatExistingSummaryText(summary)`：把 bookSummary + 已有各章摘要（含章末）压成参考文本（≤8000 字）。
- `startFullUpdate(projectId, { override=null }) → Promise<task>`：ensureConfigured('bible.update')；锁 `bible:<pid>` 内检查 `tasks.activeForProject(projectId)` 有活跃任务 → 409 PROJECT_BUSY；否则 `tasks.startTask('bible_full_update', { projectId, title, broadcastProgress:false }, ctrl => _runFullUpdate)`。
- `_runFullUpdate(projectId, ctrl, { override })`：取所有有正文章节按 index 升序；prompt = 完整大纲(无损) + 现有圣经(formatStoryBibleText maxChars 12000) + 现有摘要 + 全部已写章节纯文本全文（不截断）。`llm.chat({ messages, taskId:'bible.update', override, temperature:0.2, maxTokens:8192, timeoutMs:300000, retries:1, label:'故事圣经与摘要全量更新', signal })`。`parseBibleFullUpdateText(res.content, { chapterNumbers: 1-based, existingNames })`：`!ok` → 抛 502 MODEL_BAD_RESPONSE（消息「故事圣经与摘要更新失败（格式不合规，未写入任何数据）：…」，details 含 errors/warnings），**不写任何数据**。成功 → `mutateSummary` 覆盖已写章节的 chapterSummaries（保留未写章节旧条目，bookSummary 取解析的[全书摘要]或最近 6 章拼接）+ `mutateBible(mergeBibleUpdate(fresh, parsed.data.update, { chapter:null, source:'full_update', nowIso }))`（沿用保留 id/图片/history 与时间线/世界观/伏笔/人物去重语义）。返回 `{ projectId, chapterCount, chapterNumbers, changes, warnings, summary, storyBible, model, usage }`。
- 旧 `updateFromChapter`（JSON 单章增量）保留，仍供旧 API/UI「根据最新章节更新」，但自动连写不再调用。

