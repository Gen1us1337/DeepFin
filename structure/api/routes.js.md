# src/api/routes.js

## 职责
把全部 `/api/v1` 路由注册到 `Router`：系统（health、settings、formats、tasks、SSE events、demo）、书库（导入/列表/详情/修改/删除/章节/档案/报告/分析）、插件与市场、模型测试/列表、口味（global、supplement、rebuild、examples、types、search、embed）。只做 HTTP 参数解析/校验与调用服务、映射响应；业务逻辑在各服务模块。

## 导出与签名
- `export function registerRoutes(router, services)` — 依次调用内部 `registerSystemRoutes / registerBookRoutes / registerPluginRoutes / registerModelRoutes / registerTasteRoutes`。`services` 为 `app.services`（含 settings、tasks、hub、demo、formats、plugins、market、bookStore、importService、llm、embedding、image、examplesStore、exampleSearch、globalTaste、analyzer、settings、lock、config 等）。
- 处理器签名：`async ({ req, res, params, query, url, services, app }) => void`；成功用 `sendOk(res, data, status?)`，失败抛 `AppError`（由 `app.handle` 统一发送）。
- 内部辅助：`appInfo(services)`（`{name:'DeepFin', nameZh:'知鱼', version}`）、`needString(value, field, {max, allowEmpty})`（校验字符串并抛 `VALIDATION_ERROR`）、`queryStr(query,key)`、`queryInt(query,key,fallback,{min,max})`、`parseChapterIndex(raw)`（非负整数，否则 `VALIDATION_ERROR`）、`readImportPayload(req, query, services)`、常量 `JSON_LIMIT=256KB`、`SMALL_JSON_LIMIT=64KB`；`kind` 由模型路由处理器直接从 query/body 读取。
- `readImportPayload(req, query, services) -> {buffer, filename, format?, title?, author?}`：
  - `multipart/form-data`：`readRawBody(limit = maxImportBytes + 1MB)` → `parseMultipart` → 文件取 `field==='file'` 或第一个文件（无 → `VALIDATION_ERROR` 400）；`filename` = 上传文件名 || fields.filename || query.filename || '未命名'；`format/title/author` 取 fields 优先、query 其次。
  - `application/json`：`UNSUPPORTED_MEDIA_TYPE` 415（提示用 multipart 或原始字节）。
  - 其它：原始字节 `readRawBody(limit = maxImportBytes)`；`filename = query.filename || 'book.'+(format||'bin')`；title/author/format 取 query。

### 路由清单（详细语义/字段/示例见 `docs/API.md`）
| 方法 | 路径 | 处理器要点 |
|---|---|---|
| GET | `/api/v1/health` | 返回状态/版本/uptime/apiTokenRequired（Token 校验豁免） |
| GET | `/api/v1/settings` | `{settings: getPublic(), app}` |
| PUT | `/api/v1/settings` | `readJsonBody`(256KB) → `settings.update(body)`（校验/密钥语义在 `SettingsStore`） |
| GET | `/api/v1/formats` | `formats.list()` + `PLUGIN_REQUIRED_FORMATS`（映射 extension/name/pluginId/message）+ `maxImportBytes/maxJsonBytes` |
| GET | `/api/v1/tasks` | `tasks.list({type,status,bookId,limit≤200,offset})` |
| GET | `/api/v1/tasks/:id` | `tasks.get` 或 `TASK_NOT_FOUND` 404 |
| GET | `/api/v1/tasks/:id/events` | 校验任务存在（404）→ `hub.subscribe(req,res,'task:'+id)` → 直接写 `event: snapshot`（完整任务） |
| GET | `/api/v1/events` | `channel` 默认 `global`，校验 `global|book:<id>|task:<id>`（否则 400）→ `hub.subscribe` → 写 `event: ready` |
| POST | `/api/v1/demo/seed` | `demo.seed()` → 201 |
| POST | `/api/v1/books/import` | `readImportPayload` → `importService.importBook(payload)` → 201 `{book}` |
| GET | `/api/v1/books` | `bookStore.list({status,q})` → 分页切片 `{total, items}`（limit≤500 默认 100） |
| GET | `/api/v1/books/:id` | `getMeta` + `getProfile` → `{book, hasProfile, profileSummary}` |
| PATCH | `/api/v1/books/:id` | 白名单 `title/author/tags/analysis.supplement`；校验类型/长度（title 1–200、author ≤120、tags ≤30×30、supplement ≤4000）→ `updateMeta` → `{book}` |
| DELETE | `/api/v1/books/:id` | `getMeta`（404）→ `tasks.activeForBook` 有活动任务 → 409 → `bookStore.delete` → `examplesStore.removeForBook` → `{deleted:true,id}` |
| GET | `/api/v1/books/:id/chapters` | `listChapters(id,{limit≤500 默认 100, offset})` |
| GET | `/api/v1/books/:id/chapters/:index` | `parseChapterIndex` → `getChapter` → `{chapter}` |
| PATCH | `/api/v1/books/:id/chapters/:index` | `{title}` 1–120 字 → `renameChapter` → `{chapter}` |
| GET | `/api/v1/books/:id/profile` | 书存在检查 → 无档案 `PROFILE_NOT_FOUND` 404 → `{profile, summary}` |
| GET | `/api/v1/books/:id/report` | 书存在检查 → 无报告 `PROFILE_NOT_FOUND` 404；`?raw=1` 或 `Accept: text/markdown` 直接返回 `text/markdown`；否则 `{report, format:'markdown', analyzedAt}` |
| POST | `/api/v1/books/:id/analyze` | body `{supplement?, updateGlobal?}`（其它键 400）→ `analyzer.startAnalysis` → 202 `{taskId, status, task}` |
| GET | `/api/v1/books/:id/analysis` | `{bookId, status, running, latestTask, lastAnalyzedAt, profileAvailable, lastError, degraded}` |
| GET | `/api/v1/plugins` | `plugins.list()` → `{plugins}` |
| POST | `/api/v1/plugins/install` | body `{id}` → `market.install(id)` → 201 `{plugin}` |
| POST | `/api/v1/plugins/upload` | multipart 字段 `file` 或原始 zip 字节（限 20MB / 21MB）→ `plugins.installZip(buffer,{source:'upload'})` → 201 `{plugin}` |
| POST | `/api/v1/plugins/:id/enable` | `plugins.enable(id)` → `{plugin}` |
| POST | `/api/v1/plugins/:id/disable` | `plugins.disable(id)` → `{plugin}` |
| DELETE | `/api/v1/plugins/:id` | `plugins.uninstall(id)` → `{id, deleted:true}` |
| GET | `/api/v1/market` | `market.list()` |
| POST | `/api/v1/market/install` | body `{id}` → `market.install(id)` → 201 `{plugin}` |
| POST | `/api/v1/models/test` | body `{kind='text', model?}`：text→`llm.testConnection`；embedding→`embedding.testConnection`；image→`image.testConnection`（只列模型）；其它 400；data 附 `kind` |
| GET | `/api/v1/models?kind=` | `text`→`llm.listModels`；`image`→`image.listModels`；`embedding`/其他 → 400 `VALIDATION_ERROR` |
| GET | `/api/v1/taste/global` | `{global: hasGenerated? view : null, userSupplement, supplementUpdatedAt, analyzedBooks, hasRealGlobal, sample}` |
| PUT | `/api/v1/taste/supplement` | body `{supplement}`（≤4000，可空）→ `globalTaste.setSupplement` |
| POST | `/api/v1/taste/rebuild` | body `{supplement?}`（其它键 400）；`llm.ensureConfigured()`；要求存在非 sample 且有 `lastAnalyzedAt` 的书（否则 `NO_ANALYZED_BOOKS` 400）；`lock.run('taste:rebuild')` 内查活动 `taste_rebuild` 任务（409）→ 可选保存 supplement → `tasks.startTask('taste_rebuild',{broadcastProgress:false}, runner)`（runner 调 `globalTaste.update`，进度映射 2–95%）→ 202 `{taskId,status,task}` |
| GET | `/api/v1/taste/examples/types` | `examplesStore.stats()` |
| GET | `/api/v1/taste/examples/search` | 解析 q/type/kind/mode/limit(默认 10)/bookId/includeSample → `exampleSearch.search(...)` |
| GET | `/api/v1/taste/examples` | 解析 bookId/type/kind/includeSample/limit(1–200 默认 50)/offset → `examplesStore.list(...)` |
| POST | `/api/v1/taste/embed` | body `{bookId?, batchSize?}`（其它键 400；bookId 必须存在；batchSize 1–128）；`embedding.ensureConfigured()`；`missingVectors({bookId, model, includeSample:false})`；无缺失 → `{embedded:0, …, message, stats}`；否则 `embedding.embed` → `attachVectors` → 逐书刷新 `vectors.json` 清单 → `{embedded, processed, model, dimensions, batches, books, stats}` |

## 调用方式 / 参数 / 返回
```js
// app.js 内：
const router = new Router();
registerRoutes(router, services);
// 请求由 app.handle 路由到各 handler；失败经 sendError 统一输出
```
所有响应为 `{ok:true,data}` / `{ok:false,error}`；字段与示例见 `docs/API.md` 对应端点；错误码来自各服务（见错误码表）。

## 依赖
`../core/errors.js`、`../core/http.js`（`readJsonBody/readRawBody/parseBool/parseIntParam/sendOk`）、`../core/multipart.js`、`../books/formatRegistry.js`（`PLUGIN_REQUIRED_FORMATS`）、`../taste/analyzer.js`（`summarizeProfile`）；`services` 注入。由 `app.js` 调用；`tests/api.test.mjs` 端到端覆盖所有端点（除 `taste/rebuild` 的 409 并发场景外）。

## 数据流
HTTP 请求 → `app.handle`（安全头/Host/Origin/Token）→ Router → handler：读 query/body（带上限）→ 校验 → 调服务（settings/books/plugins/market/llm/embedding/tasks/analyzer/globalTaste/examplesStore/exampleSearch/demo）→ `sendOk` 或抛 `AppError`。SSE handler 订阅 `EventHub` 并直接写 `ready`/`snapshot` 帧，不结束响应。

## 示例
```js
// POST /api/v1/books/import?filename=雾港来信.txt  (Content-Type: text/plain)
// → 201 { ok:true, data:{ book:{ id:'b_…', title:'雾港来信', chapterCount:3, … } } }
// POST /api/v1/books/b_…/analyze  { "updateGlobal": false }
// → 202 { ok:true, data:{ taskId:'t_…', status:'queued'|'running', task:{…} } }
```

## 限制 / 备注
- JSON 请求体上限：settings 256KB、其它 64KB（`readJsonBody` 在各处显式传 limit）；导入/上传另算。
- 路由顺序：`/taste/examples/types` 在 `/taste/examples/search` 与 `/taste/examples` 之前注册（静态路径与无参数通配不冲突）；`/tasks/:id/events` 是 SSE（需避免被 `tasks/:id` 抢先匹配——按具体路径顺序注册）。
- `POST /taste/rebuild` 的 `taste_rebuild` 任务 `meta.broadcastProgress=false`，因此 progress 不进入 `global` 频道（避免干扰），`task:<id>` 频道仍会收到；完成/失败仍在 `global` 广播。
- `taste/rebuild` 的 `NO_ANALYZED_BOOKS` 检查在任务创建前（按 `meta.analysis.lastAnalyzedAt` 且非 sample）；若书籍存在但档案文件丢失，任务内 `globalTaste.update` 会按无有效报告处理并抛 `NO_ANALYZED_BOOKS`（任务 failed）。
- `GET /api/v1/health` 的 `apiTokenRequired` 暴露 token 是否启用（非敏感）；其余接口均受保护。

## 里程碑 2 增补
- 引入并调用 `registerProjectRoutes(router, services)` 与 `registerCreationRoutes(router, services)`（在 `registerRoutes` 末尾，位于系统/书库/插件/模型/口味之后）。
- `GET /api/v1/tasks` 增加 `projectId` 查询参数并传给 `tasks.list`。
- `GET /api/v1/events` 的 `channel` 新增 `project:<id>`（正则 `^project:[A-Za-z0-9_-]{3,80}$`）；错误信息同步。
- 其余既有路由（settings/books/plugins/models/taste/demo）未改动；新端点详见 `structure/api/routes.projects.js.md`、`structure/api/routes.creation.js.md` 与 `docs/API.md §12`。

## 里程碑 3 增补（前端所需端点）
- `POST /api/v1/tasks/:id/cancel`：无需 body；调 `services.tasks.cancel(id)` → 200 `{ taskId, cancelled, task }`；不存在 404 `TASK_NOT_FOUND`；不可取消类型（非 `book_analysis`/`taste_rebuild`）400 `VALIDATION_ERROR`；已终态幂等 `{ cancelled:false, task }`。取消语义与 `TASK_CANCELLED` 见 `structure/core/tasks.js.md`。
- `PUT /api/v1/books/:id/profile`（body ≤128KB）：手动编辑单书口味档案。调 `saveManualBookProfile({bookStore, bookId, patch, now})` → 200 `{ profile, changes, summary }`；无档案 404 `PROFILE_NOT_FOUND`；无变化不写盘（`changes:[]`）；校验失败 400 `VALIDATION_ERROR`（`details.field`）。支持的 patch 字段：`overall`（≤300 必填）、`style/structure/content`（数组 ≤12，项 `{label, conclusion, quotes?}`；`label≤60`、`conclusion≤400` 必填）、`avoids`（≤8：`{type, conclusion, strength:'强'|'弱', evidence?, quotes?}`）、`plot_type_profiles`（≤16：`{type, how_it_is_written≤500}`）、`userSupplement`（≤4000）。未知字段/空 patch/类型错误 → 400。引文 `quotes` 省略时按同名标签继承旧引文（新标签不继承）、`[]` 清空、最多 3 条 `{text≤400,source≤80}`。改动 `overall` 时 `personaReport={applied:false,manualOverride:true,…}` 并保留 `overallOriginal`；写 `manualEdited/manualEditedAt/manualEditCount`；重建 `report.md` 并同步 `meta.analysis.overall/manualEditedAt/supplement`。重新分析会覆盖手动修改。
- `POST /api/v1/taste/rebuild`（既有）任务 runner 现在传入 `signal: ctrl.signal` 到 `globalTaste.update`（可取消）；`GET /taste/global`、`PUT /taste/supplement` 不变。
- 其余路由与响应结构不变。测试：`tests/frontend-api.test.mjs`（4 个用例）。

---

## 里程碑 4 增补
- import `registerBookRoutes` 所在链中新增 `GET /api/v1/books/:id/assets/:assetId`（位于 `chapters/:index` 之后）：调用 `bookStore.readAsset`，成功返回图片字节 + `Content-Type: mime` + `Cache-Control: private, max-age=600` + `X-Content-Type-Options: nosniff`；不存在/非法 id → 404 `ASSET_NOT_FOUND`。`allowsQueryToken` 已加入该路径（见 app.js）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 新路由（`registerModelRoutes` 内）：
  - `GET /api/v1/model-catalog` → `{tasks: TASKS, groups: TASK_GROUPS, capabilities, thinkingLevels, providers, modelIdPlaceholder}`。
  - `POST /api/v1/channels/test`：body `{channel?, channelId?, kind?, model?}`，经 `resolveDraftChannel`（草稿/已保存合并 Key，'__KEEP__'/省略沿用；缺 Key → 400 MODEL_NOT_CONFIGURED；baseUrl 非法 → VALIDATION_ERROR）、`pickChannelTestModel`（模型能力校验）；`kind` 省略时测试通道具备的全部能力；逐能力 try/catch 返回 `{ok, channelId, name, results:[{kind, ok, model?, latencyMs, error?}], 单项平铺}`；不生成图片。
  - `POST /api/v1/channels/fetch-models`：body `{channel?, channelId?}` → `services.llm.listModels({channel})` → `{channelId, latencyMs, models:[{id, ownedBy, suggestedCapabilities}]}`。
- `POST /api/v1/books/:id/analyze`：允许字段增加 `override`，传 `analyzer.startAnalysis({override})`；`POST /api/v1/taste/rebuild`：允许 `override`，`ensureConfigured('taste.global', override)`，并传入 `globalTaste.update({override})`。
- 依赖：`src/models/taskCatalog.js` 的任务/预设定量；`resolveDraftChannel/pickChannelTestModel` 为文件内局部函数。
### 限制/备注
- 草稿通道测试不会写入 settings；`/models/test` 与 `/models` 旧端点保留不变（仍走默认任务/旧调用）；新 UI 使用 /channels/*。

---

## v0.2.0 阶段 2 增补（逐章分析 / 立即总评 / 套路词 / 场景过滤）
- 导入 'chapterProgress'、'scanClicheWords, DEFAULT_CLICHE_WORDS'、'extractPlainText'；新增内部 helpers：'plainChaptersFor(services, bookId)'（纯文本章节）、'bookProgressFor(services, bookId, meta)'、'mapOverrideFromBody(raw)'（直接 '{channelId,model,thinking}' 或 '{map}' → '{map}'）、'reduceOverrideFromBody(raw)'（直接或 '{reduce}' → '{reduce}'），未知字段 400。
- 'POST /api/v1/books/:id/analyze'：允许字段扩展为 'supplement, updateGlobal, override, mode, reset'，透传 'mode/reset'。
- 'GET /api/v1/books/:id/analysis'：新增 'mode, profileStale, profileStaleAt, basedOnChapters, profileTotalChapters, chapterProgress, canSummarize, canResume, lastRun'（原字段保留）。
- 新路由（注册在 'registerBookRoutes'）：
  - 'GET /api/v1/books/:id/chapter-analyses?status=&q=&limit=&offset=' → '{bookId,total,allTotal,offset,limit,items[],hasMore,counts,stale,profileStale}'（item：index,title,charCount,status,degraded,analyzedAt,model,batchWith,error,summary,plotTypes,characters,sceneType,clicheTotal；limit 1–500 默认 100；'status' 精确匹配 done/failed/pending/skipped）。
  - 'GET /api/v1/books/:id/chapters/:index/analysis' → '{bookId,index,chapter:{index,title,charCount},record|null,status,cliches:{total,distinct,hits},profileStale}'（实时扫描用当前词表；越界 404 CHAPTER_NOT_FOUND）。
  - 'POST /api/v1/books/:id/chapters/:index/analyze'（单章）与 'POST /api/v1/books/:id/chapters/analyze'（批量 '{indexes, override?}'）→ 202 '{taskId,status,task,indexes}'；调用 'analyzer.startChapterAnalysis'。
  - 'POST /api/v1/books/:id/summarize'（'{updateGlobal?, override?, supplement?}'）→ 202；调用 'analyzer.startSummarize'，override 经 'reduceOverrideFromBody'。
  - 'GET /api/v1/books/:id/chapters/:index/cliches' → '{bookId,index,total,distinct,hits,wordCount}'。
  - 'GET /api/v1/taste/cliche-words/default' → '{clicheWords, count}'（内置默认词表）。
- 既有路由扩展：'GET /taste/examples/search' 与 'GET /taste/examples' 透传 'sceneType'。
- 测试：'tests/chapter-analysis-v2.test.mjs'、'tests/style-enhance.test.mjs'、'tests/ui/real-ui.mjs'、真实冒烟。

---

## v0.2.0 阶段 3 增补（关键词找情节 + AI 关键词建议）
- 新增导入：`searchBookKeywords`（`../taste/keywordRanking.js`）、`suggestKeywords`（`../taste/keywordSuggest.js`）。
- 新路由（注册在 `registerBookRoutes`，位于 `POST /books/:id/summarize` 之后、`GET /books/:id/chapters/:index/cliches` 之前；均需同源校验/可选 API Token，除 `:id` 外无路径参数）：
  - **`POST /api/v1/books/:id/keywords/search`**：`readJsonBody(≤64KB)` → `searchBookKeywords({bookStore, bookId, body})` → 200 `{ok:true,data}`。请求体：`{keywords:[{term,weight?}|string] | terms:[string], excludeTerms?:[{term}|string], minDistinct?:0..去重词数, caseSensitive?:boolean, limit?:1..1000}`（`keywords` 与 `terms` 二选一，≤30 词，权重 1–3 整数；默认 `minDistinct=1`、`caseSensitive=false`、`limit=100`）。响应字段：`bookId, bookTitle, searchedAt, elapsedMs, totalChapters, matchedChapters, returned, hasMore, excludedByTerms, belowMinDistinct, keywords, excludeTerms, keywordStats[], results[]（chapterIndex, chapterTitle, score, raw, hitTotal, titleHits, hitsByKeyword, coverage, matchedDistinct, densityPerK, charLength, snippets[{term,start,end,text,highlights}]）, warnings[], params, scoreNote`。**纯本地确定性，不调用任何模型**；任意已导入书（未分析、未配置模型亦可）可用；缺书 404 `BOOK_NOT_FOUND`；参数错误 400 `VALIDATION_ERROR`（`details.field`）。
  - **`POST /api/v1/books/:id/keywords/suggest`**：`readJsonBody(≤64KB)` → `suggestKeywords({llm, bookStore, bookId, body})` → 200。请求体仅 `{intent:string}`（去空白非空、≤500 字）；走任务 `keywords.suggest`（`ensureConfigured` + `chatJson({taskId:'keywords.suggest', temperature:0.4, maxTokens:900, timeoutMs:60000, retries:1})`）。响应：`{bookId, intent, keywords:[{term,rawTerm,weight,reason}], dropped, model, taskId:'keywords.suggest', usage:{promptTokens,completionTokens,totalTokens}, latencyMs, warnings[]}`（候选 1–20 个；单字/带标点/超 16 字/重复被清洗；少于 8 个 warning `FEW_KEYWORDS`）；全无可清洗词 → 502 `MODEL_BAD_RESPONSE`；未配置/能力不匹配 → 与阶段 1 相同的 `MODEL_*` 错误（如 400 `MODEL_NOT_CONFIGURED`）；缺书 404；参数错误 400。不落盘、不改书。
- 既有路由未变：关键词结果列表的“已分析/未分析”状态由前端调用 `GET /books/:id/chapter-analyses` 获取；批量分析复用 `POST /books/:id/chapters/analyze {indexes, override?}`（阶段 2），立即总评复用 `POST /books/:id/summarize`。
- 测试：`tests/keywords.test.mjs`（API 2 个用例 + 校验）；`tests/smoke/real-keywords-suggest.mjs`（真实 1 次 DeepSeek）；浏览器 E2E 关键词全流程；文档 `docs/API.md §18`。

## v0.3.0 增补（定价 / 分析会话端点 / 旧书补拆分）
- GET /api/v1/pricing（公开视图，不泄露密钥）：返回 pricingCatalog(new Date(), analysis) —— model/currency/unit/prices{peak,offpeak}{cacheHit,cacheMiss,output}/period/periodLabel/current(北京时间)/note，以及 analysis:{ 'taste.map': pricingInfo(resolveTaskModel), 'taste.reduce':…, 'taste.global':… }（各自 eligible/provider/model/pricingModel）；前端据此显示高峰/空闲与是否估算费用。
- GET /api/v1/books/:id/analysis-session：返回 publicSession(await bookStore.getAnalysisSession(id))（bookId/prefixFingerprint/prefixChars/promptVersion/slimContext/rollingSummary/batchesCount/revision/createdAt/updatedAt）。旧书尚无会话时返回 null 或新会话依 store 实现。
- GET /api/v1/books/:id 与 GET /api/v1/books/:id/chapters：在读取前调用 bookStore.ensureChapterSplitFiles(id)（幂等、纯本地、catch 忽略失败，不阻塞响应）；使旧书首次加载即自动补拆分 chapters/。分析前 analyzer._plainChapters 也会确保补拆分。
- 既有章节分析相关路由语义：POST /books/:id/analyze（mode chapter/whole/summarize、reset、override）；POST /books/:id/chapters/analyze（indexes 强制重新分析指定章节，自动按 batch 组批，不自动总评）；POST /books/:id/summarize（≥1 章 done 即可立即总评，不重跑抽取）；任务/最后运行状态的 usage 增加 cacheHitTokens/cacheMissTokens/reasoningTokens 与官方 DeepSeek flash 的 costEstimate。
- 设置 API（PUT /api/v1/settings）接受 analysis.batch/slimContext/lenientQuoteDegrade 与旧 analysis.shortMerge（迁移）；详情见 docs/API.md §20。

## v0.3.1 增补（DELETE /books/:id 级联清理错误明确）
- 既有 `DELETE /api/v1/books/:id`：getMeta(404) → tasks.activeForBook 活动任务 409 `ANALYSIS_IN_PROGRESS`「这本书正在分析中，暂时不能删除；请等待任务结束后再试」→ `bookStore.delete`（整目录校验/残留报错见 bookStore.js v0.3.1）→ `examplesStore.removeForBook`（移除该书的口味例句及其内嵌向量）。
- 新增包装：若例句清理抛错，返回 AppError(500, INTERNAL_ERROR)「书籍目录已删除，但清理口味例句库中的本书例句失败；请检查数据文件权限后重试」（details.id/bookDeleted/cause）；成功仍 `{deleted:true,id}`。无新接口。

---

## v0.4.0 增补（报告/章节编辑、忽略、版本、对比、问卷、评分说明）
- `PATCH /api/v1/books/:id`：允许字段新增 `userRating`（1–5 或 null）、`userNote`（≤1000 字，trim）；与 `analysis.supplement` 一起经 `computeMetaSupplementUpdate` 同步系统块并写 `analysis.autoSupplementText/supplementUpdatedAt/userMetaUpdatedAt` 与顶层 `userMetaUpdatedAt`；非法 400。
- `PUT /api/v1/books/:id/profile`：传 `versionStore`（手动修改前自动快照）；仅 feedback 不快照。
- 新增 `GET /api/v1/books/:id/profile/versions`、`GET .../versions/:vid`、`POST .../versions/:vid/restore`（分析中 409；404 PROFILE_VERSION_NOT_FOUND）。
- 新增 `PUT /api/v1/books/:id/chapters/:index/analysis`：章节分析白名单编辑（分析中 409；记录不存在 404；非法 400；返回 record/changes/profileStale/meta；有总评标 profileStale）。
- 新增 `PUT /api/v1/books/:id/chapters/:index/ignored`：body `{ignored:boolean}`（分析中 409；index 越界 404；返回 ignoredChapters/ignored/changed/profileStale）。
- `GET /api/v1/books/:id/chapter-analyses`：items 新增 `ignored`、`manualEdited`、`manualEditedAt`；忽略章节 status 为 `ignored`（支持 status=ignored 筛选）；counts 来自 ignored-aware `chapterProgress`（含 `ignored`）。
- `GET /api/v1/books/:id/chapters/:index/analysis`：新增 `ignored`、`manualEdited`、`manualEditedAt`；忽略章节 status='ignored'。
- `GET /api/v1/books/:id/analysis` 的 chapterProgress 经 `bookProgressFor` 传入 ignored（`chapterProgress(chapters, analyses, meta.analysis.ignoredChapters)`）。
- 新增 `GET /api/v1/taste/compare?ids=a,b`（2–4 本；不带 ids 返回时间线；400/404 语义见 `taste/tasteCompare.js`）。
- 新增 `GET /api/v1/taste/questionnaire`、`POST /api/v1/taste/questionnaire`（body `{answers, override?}`）、`DELETE /api/v1/taste/questionnaire`。
- `GET /api/v1/taste/global`：响应新增 `questionnaire`（`QuestionnaireService.getState()`，无则 null）；`analyzedBooks` 来自增强后的 `listAnalyzedBooks`（带 rating/note/overall/topPlotTypes/styleScores/importedAt）。
- 相关测试：`tests/v040-taste-enhance.test.mjs`。

