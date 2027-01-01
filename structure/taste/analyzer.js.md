# src/taste/analyzer.js

## 职责
单书口味分析管线编排：发起/排队 `book_analysis` 任务（并发互斥），任务内执行 **01 分块抽取 → 02 单书汇总**，逐字引文校验与重试/降级，保存 `profile.json`、`report.md`、例句库并生成 embedding 向量，最后可选执行 03 更新全局画像；写任务进度与 `meta.analysis` 状态；管理失败状态。

## 导出与签名
- `export const MAX_REDUCE_BLOCKS = 24` — 汇总时最多送入 02 的成功块数（超出均匀抽样，warning 记录）。
- `export function summarizeProfile(profile) -> object|null` — 档案摘要：`{overall, updatedAt, styleCount, structureCount, contentCount, avoidCount, plotTypes:[…], degraded, sample, warningsCount}`。
- `export class BookAnalyzer`
  - `constructor({ bookStore, tasks, settings, llm, embedding, examplesStore, globalTaste, lock, logger, now = () => new Date() })`
  - `async startAnalysis(bookId, { supplement, updateGlobal } = {}) -> Promise<task>`
    - `bookStore.getMeta(bookId)`（不存在 404）→ `llm.ensureConfigured()`（未配置 400 `MODEL_NOT_CONFIGURED`，不创建任务）→ 校验 `supplement`（字符串 ≤4000 字）与 `updateGlobal`（布尔）；`tasks.init()`。
    - `lock.run('analyze:'+bookId, …)` 内：`tasks.activeForBook` 有活动任务 → `ANALYSIS_IN_PROGRESS`(409, `details:{taskId,status}`)；若给 `supplement` → 写入 `meta.analysis.supplement`；`doGlobal = updateGlobal ?? settings.analysis.updateGlobalByDefault`；`tasks.startTask('book_analysis', {bookId, title, updateGlobal: doGlobal}, runner)`；runner 调 `_run`，异常时 `_markFailure` 后重抛；返回 task（HTTP 202）。
  - `async _markFailure(bookId, taskId, err)` — `hasProfile` 决定 `meta.status`（`analyzed` 保留旧档案 / `failed`）；`analysis:{activeTaskId:null, lastError:{code,message,at}}`。
  - `async _run(bookId, { ctrl, updateGlobal }) -> result`（详见数据流）；`_chatForStage(messages, {maxTokens, model, temperature})` → `llm.chatJson({..., timeoutMs:180000, retries:1})`。
  - 内部候选比较 `compareCandidate(a,b)`（有效引文多 > 保留条目多 > 非降级）；`selectEvenly(list,max)`；模块常量 `FATAL_CODES = {MODEL_NOT_CONFIGURED, MODEL_AUTH_FAILED, MODEL_RATE_LIMITED}`（直接中止整个任务）。

### `_run` 流程（签名：`_run(bookId, {ctrl, updateGlobal}) -> result`）
1. 取 `meta`、`chapters`、`validator = makeQuoteValidator(chapters)`；`buildBlocks(chapters, {targetChars, maxChars, overlapChars})`；无块 → `ANALYSIS_FAILED`。`progress(3,'preparing')`；meta → `analyzing`（`activeTaskId`）。
2. 取 `globalTaste.injectionProfile()` → `formatExistingProfile`；`supplement = meta.analysis.supplement`。
3. 01 map（`progress` 5%→65%）：每块 `buildMapMessages` → `chatJson({maxTokens:8192, temperature, retries:1})` → `sanitizeMapExtraction`；若降级或异常，按 `1 + analysis.maxMapRetries` 次尝试（默认 2 次），每尝试保留最优候选；`FATAL_CODES` 立即抛出；模块级异常仅记 warning 并继续其它块；每块后 `saveExtractions(bookId, {savedAt, model, blocks, totals})`。
   - 记录 `{blockId, chapterId, chapterStart, chapterEnd, charCount, status:'ok'|'degraded'|'failed', attempts, stats, droppedQuotes?, extraction?|error?}`。
   - 全部失败 → `ANALYSIS_FAILED`(502, `details:{blocks, failed, lastError}`)；降级块加 warning。
4. 02 reduce（`progress(68,'summarizing')`）：成功块 >24 均匀抽样；`buildReduceMessages` → `chatJson({maxTokens:8192})` → `sanitizeBookProfile`；同上重试取最优；无最佳 → `ANALYSIS_FAILED`(502, `details:{causeCode, attempts}`)。
5. 组装 `profile`（`schemaVersion:1, bookId, bookTitle, author, analyzedAt, model, sample:false, overall, style, structure, content, avoids, plot_type_profiles, user_supplement_applied, userSupplement, stats{blocks,blocksOk,blocksFailed,blocksDegraded,quotes*,entries*,mapRetries,reduceAttempts,reduceQuotesDropped,reduceEntriesDropped,reduceQuotesKept,examples,embedded}, degraded{map,reduce,blocksFailed,quotesDropped,entriesDropped,embeddingFailed}, warnings, promptSources, globalUpdate`）；`progress(80,'saving')`；`saveProfile`、`saveReport(buildReportMarkdown(profile, metaForReport))`；**提前** `updateMeta(status:'analyzed', analysis:{lastAnalyzedAt:analyzedAt, model, overall, activeTaskId:ctrl.taskId, lastError:null, globalUpdate:'pending'})`（让 03 能计入本书）。
6. 例句（`progress(84,'examples')`）：`extractExamplesFromProfile(profile, meta, {limit:150})` → `examplesStore.replaceForBook(bookId, docs, {sample:false})`。
7. embedding（`progress(87,'embedding')`）：条件 `embedding.provider!=='local' && retrieval.mode!=='local' && embedding.isConfigured()` 且例句非空；满足则 `embedding.embed(savedExamples.map(text), {timeoutMs:60000, retries:1})` → `attachVectors`；失败仅 warning + `embeddingInfo.error`（`degraded.embeddingFailed`）。保存 `vectors.json` 清单 `{bookId, embeddingModel, dimensions, count, exampleIds, attempted, skipped, error, updatedAt}`（`skipped`: `no_examples|provider_local|mode_local|not_configured`）。
8. 03 全局（可选，`progress(90,'updating_global')`）：`globalTaste.update({onProgress: …映射到 90–98%})`；成功 `globalResult={status:'updated', updatedAt, summary, books}`；失败 `{status:'failed', error:{code,message}}` + warning（不影响本书成功）；跳过 → `{status:'skipped'}`。
9. 收尾：`profile.warnings = 全部 warning`、`degraded.embeddingFailed`、`stats.examples/embedded`、`profile.globalUpdate` → 再 `saveProfile` 与 `saveReport`；`updateMeta(status:'analyzed', analysis:{lastAnalyzedAt, model, overall, activeTaskId:null, lastError:null, degraded, globalUpdate:status})`；`progress(99,'finalizing')`。
10. 返回 result：`{bookId, analyzedAt, profile: summarizeProfile(profile), stats, warnings, degraded, examples:{count, embedded, embeddingModel, embeddingError, skipped}, global: globalResult}`。

## 调用方式 / 参数 / 返回
```js
const task = await analyzer.startAnalysis(bookId, { updateGlobal: true }); // HTTP 202 的来源
// 任务由 TaskManager 后台执行；通过 GET /tasks/:id、SSE 或 tasks.waitFor(task.id) 获取结果
const final = await tasks.waitFor(task.id, { timeoutMs: 120000 });
if (final.status === 'failed') final.error.code; // e.g. ANALYSIS_FAILED
```

## 依赖
`../core/errors.js`、`./chunker.js`、`./prompts.js`、`./validate.js`、`./report.js`、`./exampleExtract.js`；注入 `bookStore/tasks/settings/llm/embedding/examplesStore/globalTaste/lock`。被 `routes.js`（analyze / analysis 状态读取）、`tests/pipeline.test.mjs`（端到端 mock）使用；真实冒烟见 `tests/smoke/real-api.mjs`。

## 数据流
见上。写文件：`extractions.json`（每块后）、`profile.json`、`report.md`（多次）、`vectors.json`、`meta.json`（多次）、`taste/examples.json`（replaceForBook/attachVectors）、`taste/global.json`（03 可选）、`data/tasks/<id>.json`（TaskManager）。事件：`task:<id>`、`book:<id>`、`global` 的 created/update/progress/completed/failed。

## 示例
```js
// 降级场景：01 持续返回无效引文 → 仍生成档案（四层为空）+ overall，degraded=true，task 仍 completed
// 全部块失败 → task failed, error.code='ANALYSIS_FAILED'；meta.status='failed'（无旧档案时）
```

## 限制 / 备注
- 无任务取消；`activeTaskId` 在任务运行期间保持；失败路径的 meta 状态写入包在 try/catch 中。
- 人工“取消”只能在服务重启后由 TaskManager 将任务标为 interrupted（meta.activeTaskId 可能残留，`activeForBook` 只看运行中任务，故不会阻塞重新分析）。
- 汇总阶段最多 24 块（均匀抽样）；提示词 system 含 schema 提示；`analysis.maxMapRetries` 是额外重试次数（总尝试 = 1 + 该值）。
- 等待/重试仍可能得到降级档案（overall 存在但四层为空）——任务 completed 且 `result.degraded=true`；这是设计选择：保留可读的总体画像 + 明确降级标记（见 pipeline 测试）。
- 向量生成/全局更新失败都不影响任务 `completed`，但会在 result/warnings/`degraded` 中体现。

## 里程碑 2 增补
- 构造函数新增可选 `personaService`（app.js 注入）；保存档案/报告之前，若存在 `personaService`：`personaService.wrap({switchKey:'report', content: profile.overall, maxTokens:600, taskLabel:'口味分析报告'})`。
- 仅当 `wrapped.applied` 为 true 时：保存 `profile.overallOriginal = 原 overall`，`profile.overall = 包装结果（压缩单行，≤300 字）`。始终写 `profile.personaReport = { applied, personaId, personaName, fallbackToDefault?, error? }`（即使开关关闭/失败也记录）。
- 结构化字段（style/structure/content/avoids/plot_type_profiles/stats/warnings 等）与引文校验逻辑完全不变；口吻失败不阻断分析。开关关闭时 `wrap` 不调用 LLM（0 次额外请求）。
- 相关测试：`tests/projects-api.test.mjs`『人设 CRUD 与口吻开关』（开/关两次真实分析用同一 mock，结构化字段深比较一致）。

## 里程碑 3 增补（分析任务可取消）
- `startAnalysis(bookId, ...)` 的 runner 接收 `ctrl.signal` 并传给 `_run(bookId, ..., { signal })`。
- 取消流程：用户 `POST /tasks/:id/cancel` → TaskManager 把任务置 `cancelled` 并 abort → runner 在安全点/LLM/embedding `fetch` 被 abort 后抛 `TASK_CANCELLED`；`startAnalysis` 捕获后执行 `_markCancelled(bookId, taskId)`：
  - 清 `activeTaskId`、`lastError`；书籍状态恢复：已有旧档案 → `analyzed`，无档案 → `pending`；不写 `lastError`；
  - 不保存本次半成品档案/报告/例句/向量；随后重新抛出 `TASK_CANCELLED`（TaskManager 识别任务已是 cancelled，不写 `failed`）。
- `_run` 多处 `checkAborted()` 安全点（分块开始、markdown 汇总前后、embedding 前、全局口味更新前、写盘前）；`_chatForStage`/persona wrap/embedding/globalTaste.update 均传 `signal`，上游请求可被 abort。
- 取消后的状态：任务终态 `cancelled`（SSE `task`/快照）；`GET /books/:id/analysis` 返回 `status` 恢复值、`running:false`、`activeTaskId:null`、`lastError:null`；可立刻重新分析（新任务）。
- 相关测试：`tests/frontend-api.test.mjs`（map 阶段取消 → 快速返回、不落半成品、幂等、不复活、可重跑；`taste_rebuild` 取消旧全局保留）。

---

## 里程碑 4 增补
- `_run` 中读取章节后先 `extractPlainText` 并把章节 `charCount` 重算为纯文本字数：分块、01 抽取提示词、02 汇总、引文校验都不含插图/图注/标记；口味分析只用文字（断言见 `tests/studio.test.mjs`）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `startAnalysis(bookId, {supplement, updateGlobal, override})`：校验 override 仅允许 map/reduce 两个键（对象）；`llm.ensureConfigured('taste.map', override?.map)` 与 `ensureConfigured('taste.reduce', override?.reduce)`（未配置/能力不匹配时不创建任务）；override 随任务 runner 传入 `_run`。
- `_chatForStage(messages, {maxTokens, taskId, override, temperature, label, signal})`：`llm.chatJson({messages, taskId, override, temperature, maxTokens, timeoutMs:180000, retries:1, signal})`。
- map 阶段用 `taskId:'taste.map'` + `override.map`，记录 `lastMapModel` 写入 extractions；reduce 阶段用 `taskId:'taste.reduce'` + `override.reduce`；profile.model 取 res.model 或 null；报告口吻包装透传 `override.reduce`。不再读取/传 `textModel.model`。
- embedding 调用默认 `taskId='embedding'`（EmbeddingAdapter 默认）；其余管线/校验/降级语义不变。

---

## v0.2.0 阶段 2 增补（逐章分析 v2 / 立即总评 / 断点续跑 / usage / S1/S2/S3/S6）
- 新增导出：'MAX_REDUCE_CHAPTERS=60'、'chapterProgress(chapters, analyses) -> {done,failed,analyzing,pending,skipped,total,need,percent,allDone,anyDone}'、'buildChapterUnits(chapters, {shortMerge, onlyIndexes}) -> [{indexes, chapters:[{index,title,charCount}], charCount}]'（相邻短章 ≤threshold 合并、每批 ≤maxBatchChars、长章独立、可只对指定 index 集合合并）。'summarizeProfile' 增加 mode/basedOnChapters/totalChapters/styleScoreCount/povStyleCount/hasStyleMetrics。
- 入口：'startAnalysis(bookId, {supplement, updateGlobal, override, mode, reset})'（mode 缺省取 settings.analysis.defaultMode；chapter 非 reset 只处理未完成章节，全部完成返回 409 ANALYSIS_NOTHING_TO_DO；whole=旧流程 '_runWhole'）；'startChapterAnalysis(bookId, indexes, {override})'（单章/批量 'chapter_analysis' 任务，越界 404 CHAPTER_NOT_FOUND、空章 400、去重升序 ≤500；不自动总评；完成后若有档案 profileStale=true）；'startSummarize(bookId, {updateGlobal, override, supplement})'（≥1 章 done 否则 400 NO_CHAPTER_ANALYSES；任务类型 book_analysis 且 meta.mode='summarize'；autoSummarized=false）。
- 逐章执行 '_runChapter'：worker 池 'min(concurrency, units.length)'；每批一次 'buildChapterAnalysisMessages'（taste.map，override.map）→ 按 chapters[].index 归位 → 'makeChapterValidator(该章正文)' + 'sanitizeChapterAnalysisResult'；降级/缺章按 1+maxMapRetries 重试并保留最优候选（引文多 > 非降级）；章节失败仅记 failed 记录；鉴权/未配置为致命错误；worker 共享 analyses 对象，写盘经 'persistChain' 串行；每章完成写 'record {index,title,status:'done'|'failed',analyzedAt,model,batchWith?,result,degraded,stats,attempts,cliche?,error?}' 并 'ctrl.progress(...,'extracting', '逐章分析：已完成 x/y 章（第 N 章…）')'。S1：每批前把各章 'computeStyleMetrics' 写入 styleMetrics.json（'styleData' 经 'metricsChain' 落盘）。'explicitIndexes'（单章/批量）会先删除选中 index 旧记录再分析（不带旧 batchWith）。
- 自动总评条件：'!selective && !explicitIndexes && progress.allDone' → '_summarize(..., auto:true, analyzedThisRun, failedThisRun)'；否则收尾为 partial/completed：保留检查点、'meta.analysis' 写 'progress'、'profileStale = hasProfile'（有档案即标过期）、'lastRun {taskId, mode:'chapter', selective, autoSummarized:false, status, startedAt, finishedAt, durationMs, usage, chaptersDone, chaptersFailed, chaptersTotal, basedOnChapters:null}'，'status = hasProfile ? 'analyzed' : 'pending''，返回 '{bookId, mode:'chapter', selective, analyzedAt, analyzed, failedThisRun, chaptersDone, chaptersFailed, chaptersTotal, incomplete, profile:null, profileStale, warnings, usage, durationMs, batches, batchMerged}'。
- 总评 '_summarize'：取 'done' 章节记录（>60 均匀抽样）；'buildChapterReduceMessages'（basedOn=已完成章节数, totalChapters, metricsDigest）+ 'sanitizeBookProfile'（新增 'cleanStyleScores/cleanPovStyles'，blockCount=完成章节数）；profile 'mode:'chapter''，'stats {mode:'chapter', basedOnChapters, totalChapters, reduceSampledChapters, chaptersFailed, chaptersDegraded, chapterQuotesKept/Dropped, quotes*, entries*, reduceAttempts, mapRetries:usage.retries, examples, embedded}'，'degraded {map: 失败或降级章节>0, reduce, blocksFailed: failed, chaptersFailed, chaptersDegraded, quotesDropped, entriesDropped}'，'promptSources' 追加 'chapter/chapterReduce'。'styleMetrics' 仅 S1 开启时写入（已分析章节汇总）。
- 收尾共用 '_finalizeProfile({…, runInfo, analysesData, progress})'：口吻包装 → 保存 profile/report → 提前写 meta（含 mode/profileStale:false/basedOnChapters）→ S3 例句 'extractExamplesFromProfile(profile, meta, {limit:150, chapterAnalyses})' → embedding（'usage.embeddingCalls += emb.batches'、'embeddingTokens += emb.usage.promptTokens'）→ 可选 03 → 最终保存 + meta '{lastAnalyzedAt, model, overall, activeTaskId:null, lastError:null, degraded, globalUpdate, mode, lastMode, profileStale:false, lastRun {…, autoSummarized, usage, chaptersDone, chaptersFailed, chaptersTotal, basedOnChapters, examples, embedded}, progress}'；返回结果增加 'mode, autoSummarized, analyzed, failedThisRun, basedOnChapters, totalChapters, usage, durationMs'。
- 取消 '_markCancelled(bookId, taskId, {usage, startedAt, mode, selective})'：保留检查点；chapter 模式触碰过章节且有旧档案 → 'profileStale:true'（保留旧 profileStaleAt）；status 有档案 analyzed / 无档案 pending；写 'lastRun.status='cancelled'' 与用量；progress 写入（若 chapter/summarize/上次为 chapter）。整本模式行为同旧版（不改 profileStale）。'_markFailure' 同旧版。
- 整本 '_runWhole'：逻辑同旧 '_run'，新增 S1 指标（'_refreshStyleMetrics'，reduce 末尾附加 digest，profile.styleMetrics）、usage 统计（'_chatForStage' 记录 'calls/promptTokens/completionTokens'；分析级重试 'usage.retries++'；embedding 记录）、profile 'mode:'whole''、'stats.mode/totalChapters'、S2/S6 字段、'_finalizeProfile' 收尾（lastRun.mode='whole'）。
- '_refreshStyleMetrics(bookId, chapters, {mode, analyzedIndexes})'：仅 'analysis.styleMetrics' 为真时计算缺失章节指标并保存 'styleMetrics.json'，返回 '{overall, digest}'。
- 依赖新增：'styleMetrics.js'、'clicheWords.js'、'sceneTypes.js'（通过 validate）；prompts 新构建器；'extractPlainText' 已在用。
- 测试：'tests/chapter-analysis-v2.test.mjs'（13）、'tests/style-enhance.test.mjs'（4）、旧 pipeline/projects-api/studio/frontend-api 用例显式 'mode:'whole''；真实冒烟 'tests/smoke/real-chapter-analysis.mjs'。

---

## v0.2.1 增补（大书总评预算/兜底、失败状态一致、失败调用计用量）
- **根因（真实复现，用户 272 章书副本）**：`taste.reduce` 配置为 `deepseek-flash` 且 `thinking=high`；60 章抽样记录 JSON 约 74,936 字符 → 39,059 prompt tokens；旧代码 `max_tokens:8192` 而 reasoning tokens 计入 `max_tokens`，两次都 `finish_reason=length`、`completion_tokens=8192` 全被 reasoning 耗尽、`content` 为空（usage 含 `reasoning_tokens:8192`）→ 旧错误“模型返回内容为空或结构异常 / JSON 无法解析”。修复后真实首轮（32768/high）遇到上游 `finish_reason=content_filter` 空内容，自动关闭思考+65536 兜底成功（见 docs/CHANGELOG/RELEASE_NOTES）。
- **新增导出常量**：
  - `REDUCE_MAX_TOKENS = 32768`（逐章/整本 reduce 首次/默认输出预算；旧值 8192）。
  - `REDUCE_RETRY_MAX_TOKENS = 65536`（预算相关失败后的重试预算）。
  - `MAX_REDUCE_RECORD_CHARS = 80000`（逐章 reduce 章节记录 JSON 字符预算）。
  - `MAX_REDUCE_CHAPTERS = 60` 保留。
- **新增 `buildReduceChapterPayload(doneList, {maxChapters=MAX_REDUCE_CHAPTERS, maxChars=MAX_REDUCE_RECORD_CHARS}) -> {selected, chapterResults, inputChars, cappedByBudget}`**（导出供测试/诊断）：`toReduceChapterRecord(r)` 只保留 `index/title/sceneType/summary/plotPoints/characters/plotTypes/style/structure/cautions/quotes/anchor`；从 `min(maxChapters, doneList.length)` 开始用 `selectEvenly` 均匀抽样；若 `JSON.stringify(chapterResults).length > maxChars` 按比例减少抽样数（至少 1 章）直到满足预算；`cappedByBudget` 表示因字符预算少抽了章。272 章/74,936 字符时仍抽 60 章（`reduceInputChars` 记录）。
- **`_summarize` 重试/预算策略**：`maxAttempts = Math.max(2, 1 + retries)`（即使 `maxMapRetries=0` 至少保留一次预算/关闭思考兜底）；每次尝试 `maxTokens = attempt===0 ? 32768 : 65536`。首轮尊重任务/本次 override 的思考强度；若上一轮 `isBudgetRelatedError(err)`（`details.finishReason==='length'`、`details.truncated===true`，或 `MODEL_BAD_RESPONSE` 消息含“内容为空/JSON/截断/结构异常”），重试以 `override = {...原 override, thinking:'off'}` 关闭思考（DeepSeek 官方映射 `reasoning_effort:'none'`），标记 `reduceBudgetFallbackUsed=true`。
- **profile.stats 新增**：`reduceInputChars`（送入 reduce 的章节记录 JSON 字符数）、`reduceBudgetFallbackUsed`（布尔）；`reduceSampledChapters`、`reduceAttempts` 保留。用户补充/旧档案/降级/引文校验/S2/S6/例句/全局更新逻辑不变。
- **失败错误 details 增强**：最终抛 `ANALYSIS_FAILED`（文案“逐章总评失败：…”）时 `details = {causeCode, attempts, basedOn, reduceMaxTokens, budgetFallbackUsed, finishReason?, truncated?, contentLength?, preview?, tail?, usage?}`（从最后一次模型错误 details 透传，preview/tail 为脱敏后前/后 200 字，usage 为归一化 tokens，便于排查预算/截断/空内容）。
- **`_markFailure(bookId, taskId, err, info={usage, startedAt, mode, selective})` 重写**（v0.2.1 取代上方“同旧版”描述）：
  - 读 `meta`、章节与 `chapter-analyses` 计算 `progress`；`analysis.activeTaskId=null`；
  - `lastError = {code, message, at, mode?, causeCode?, finishReason?}`（保留旧 `code/message/at`）；
  - 若传 `usage`：写 `lastRun = {taskId, mode, selective, status:'failed', startedAt, finishedAt, durationMs, usage:usageSnapshot(usage), chaptersDone?, chaptersFailed?, chaptersTotal?, basedOnChapters?(mode=summarize), error:{code,message,causeCode?,finishReason?}}`，因此总评失败后 `lastRun.mode='summarize'/status='failed'`、`taskId` 指向本次失败任务，不再残留旧的 cancelled/chapter lastRun；
  - `progress` 仅在 mode 为 chapter/summarize 或上次为 chapter 时更新；`status = hasProfile ? 'analyzed' : 'failed'`；不清理章节、不改旧档案、`profileStale` 按浅合并保留之前值（总评失败本身不改变 overdue 判定）。
  - 调用方：`startAnalysis` 传 `{usage, startedAt, mode:useMode, selective:false}`；`startChapterAnalysis` 传 `{usage, startedAt, mode:'chapter', selective:true}`；`startSummarize` 传 `{usage, startedAt, mode:'summarize', selective:false}`。
- **失败调用计用量**：`_chatForStage` 在 catch 中若 `err.details.usage` 存在（`_chatOnce` 空内容/`chatJson` JSON 解析失败等模型已返回 usage 的错误）也 `addLlmUsage(usage,{usage:u})`，使失败任务的 `usage.calls/promptTokens/completionTokens` 包含失败调用（如 2 次空内容失败 → calls=2、completionTokens=16384）。网络/鉴权错误没有 usage 不计。
- **整本 `_runWhole` reduce** 的 `maxTokens` 也由 8192 提升为 `REDUCE_MAX_TOKENS`（其余逻辑不变）。
- **测试**：`tests/chapter-analysis-v2.test.mjs` 新增 3 个 v0.2.1 用例（buildReduceChapterPayload 体量自适应；首轮空内容/长度截断 → 32768 high → 65536 thinking off 兜底成功、usage 计失败轮；总评两次失败后 lastRun=summarize/failed、旧档案+profileStale 保留、错误 details 含 finishReason/truncated/preview/usage、重试总评成功）；真实诊断脚本见 `structure/tests/smoke-real-summarize-book.md`。

## v0.3.0 增补（分批多章 / 每书会话 / 引文降级 / 精简上下文 / usage 费用）
- buildChapterUnits(chapters, { batch, onlyIndexes, shortMerge })：新逻辑按 batch 相邻累计组批——达 maxChapters（默认 4）或再加入会超 maxChars（默认 9000）即封批；单章超 maxChars 独立成批不切章；enabled:false 或 maxChapters:1 逐章；onlyIndexes 在指定集合内同规则；空正文章跳过。显式传旧 shortMerge 时保留 v0.2.x 旧语义（仅供旧测试/兼容调用，应用不再传）。
- _plainChapters(chapters)：先 bookStore.ensureChapterSplitFiles，逐章 readChapterTextFile（失败回退 chapters.json 纯文本）；批次提示词/引文校验使用 txt 纯文本。
- _runChapterV3（_runChapter 委托；旧实现保留为 _runChapterLegacy）：逐章实际入口。
  - 配置：retryLimit = lenientQuoteDegrade ? 1 : maxMapRetries；lenientQuoteDegrade=true 时引文/字段校验失败只本地丢弃（degraded=true + stats），首次即接受不触发整章重试；关闭时降级候选按 maxMapRetries 单独重试取最优。
  - 会话：buildChapterSystemPrompt 生成固定 system → computePrefixFingerprint → prepareSession（reset 支持）→ 保存；worker 共享 latestSession。每批完成（含部分失败章）更新 rollingSummary（buildRollingSummary，≤320 字）与 batchesCount，串行保存。system 不含滚动摘要/统计/时间；slim 时画像截 420、补充截 300。
  - 请求：每 unit 构造 buildChapterAnalysisMessages（system 固定；user 顺序：滚动摘要→本批章节块→文笔硬指标→输出指令）；每次 callOnce 开头对请求内章节 perAttempts+1（失败也计 attempts）。整批网络/超时/429/5xx/空内容/非法 JSON 重试 1 次（lenient 开）或 retryLimit；预算类失败用 max_tokens=32768 + thinking off 兜底；content_filter 不重试。
  - 本地回填：固定 JSON {chapters:[{index,...}]} 按 index 精确匹配（重复/非法舍弃；单章允许无 index 唯一对象）；缺失或降级章（lenient 关）仅对这些章单独重试（首轮多章缺章用单章请求，single=true；不重发整批/成功章）；仍失败记 failed/degraded+error（含 finishReason 等 details）；progress.done===0 抛 ANALYSIS_FAILED。batchWith 保留原 unit 分组；返回 session:{prefixFingerprint,rollingSummary,batchesCount,revision}。
- _summarize / _runWhole：usage.pricing = _pricingFor('taste.reduce'|'taste.map', override)；slim 时精简画像/补充；reduce 读取会话滚动摘要进入 user，成功后把总评摘要写回会话；reduce 的 metricsDigest 留在 user 末尾（不在 system）。
- usage：newUsage/usageSnapshot/addLlmUsage 新增 reasoningTokens/cacheHitTokens/cacheMissTokens/pricing；usageSnapshot 对官方 DeepSeek flash 附加 costEstimate（基于当前北京时间高峰/空闲与 pricing.js）；lastRun/失败/取消用量均快照带出。profile.promptSources 字段名不变。
- 相关测试：tests/chapter-analysis-v2.test.mjs（旧 v0.2.1 回归）、tests/token-saving.test.mjs（新功能）、tests/ui/real-ui.mjs。

## v0.3.2 增补（大书 536 章卡在 1% 的性能修复）
- 根因：旧 `_plainChapters` 对每章 `await readChapterTextFile`，而后者每章 `getChapters`（JSON.parse 4.75MB chapters.json）+ `getChapterFileManifest`（再次读 chapters.json）→ 536 章约 1000+ 次解析数 GB JSON 且串行阻塞事件循环；`startAnalysis`/`startSummarize` 预检也先 `_plainChapters`，POST 迟迟不返回、任务卡 1%。
- `_plainChapters(bookId)` 重写：ensure 一次 → `getChapters` 仅一次（chapters.json 只解析一次）→ `bookStore.readChapterTextFiles(bookId)`（manifest 快路径 + 并发 16）批量读 txt；txt 缺失/null 回退 `extractPlainText(c.content)`；统一 CRLF→LF 并计算 charCount=plain.replace(/\s+/g,'').length；返回结构保持 `{...c, content: plain, charCount}`。旧/自定义 bookStore 无 readChapterTextFiles 时回退逐章 readChapterTextFile（兼容），两者都无则全部回退 chapters.json 纯文本；批量读失败记录 warn 回退。
- 新增 `_preflightChapters(bookId)`：优先 `bookStore.getChapterMetaList`（不读 chapters.json/txt），返回 `{index,title,charCount,content: charCount>0?'x':''}`（content 占位供 chapterProgress 判空章）；无该方法/失败回退 `_plainChapters` 并映射。`startAnalysis`（chapter 且非 reset 的 pending 预检）、`startSummarize`（chapterProgress 预检）、`startChapterAnalysis`（indexes 校验）改用轻量预检，行为（空章 skipped / ANALYSIS_NOTHING_TO_DO / 参数校验 / 错误码）保持一致；任务真正开始后 `_runChapterV3`/`_summarize` 仍各调用一次（现已快速）加载全文。
- 说明：`_markFailure`/`_markCancelled` 仍用 `_plainChapters`（低频，现也快速）。`_runChapter` 内 buildChapterUnits 仍用 batch 配置；legacy 保留。
- 验证：tests/chapter-read-perf.test.mjs（320 章 getChapters=1/readChapterTextFile=0/readChapterTextFiles=1、预检不读 chapters.json）、真实 536 章副本（tests/smoke/real-bigbook.mjs，见 RELEASE_NOTES_v0.3.2）、E2E 500 章点击反馈。

---

## v0.4.0 增补（口味分析增强）
- `chapterProgress(chapters, analyses, ignored = null)`：第三参数可为 `Set` 或数组（读取 `meta.analysis.ignoredChapters`）；被忽略章节计入 `skipped` 与 `ignored` 计数，不计入 `need/pending/done`，`allDone/anyDone` 基于未忽略章节。
- 忽略章节（S2）：`startAnalysis` 预检跳过 ignored；`startChapterAnalysis` 对 ignored 的 index 返回 400；`startSummarize` 的 anyDone 基于 ignored-aware 进度；`_runWhole` 用未忽略章节构建分块；`_runChapterV3` 的 targetIndexes 排除 ignored（`explicitIndexes` 再过滤一次）；`_summarize` 的 doneList 排除 ignored，`stats.totalChapters` 为未忽略章节数并新增 `stats.ignoredChapters`；`_finalizeProfile` 例句抽取只取未忽略的 done 章节，并按引文 source（第 N 章）过滤忽略章节的例句。
- 反馈校准（S1）：`_runWhole`/`_runChapterV3`/`_summarize` 读取旧档案 `feedback` → `formatCalibrationFeedback`（仅 verdict='down'）→ 作为 `calibration` 传入各提示词构建器（只加在 user 末尾，保持 system 固定前缀）；新档案保留旧 `feedback`（不再因重新分析丢反馈）。
- 版本备份（S3）：构造函数新增 `profileVersions` 可选依赖；`_finalizeProfile` 在首次 `saveProfile` 覆盖前，若磁盘上已有旧档案则 `snapshot(bookId, {reason, profile, meta})`（整本重新分析前 / 自动总评前 / 总评前；失败仅日志不阻塞分析）。
- 相关测试：`tests/v040-taste-enhance.test.mjs`（章节编辑/反馈/忽略/版本/例句过滤）；旧回归保持。

