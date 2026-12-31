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

