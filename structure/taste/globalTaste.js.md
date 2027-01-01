# src/taste/globalTaste.js

## 职责
全局口味画像「我的口味」服务：读写 `data/taste/global.json`（全局画像 + 用户全局补充说明）；由已分析真实书籍 + 全局补充调用 03 提示词生成/更新（`update`）；为 01/02 提供已有画像注入（仅真实非示例）；保存全局补充（`setSupplement`）；写入示例画像（`seedSample`，不覆盖真实画像）；列出有分析记录的书籍。用 `KeyedLock('taste:global')` 串行化写入/聚合。

## 导出与签名
- `export function emptyGlobal() -> object` — 空全局结构：`{schemaVersion:1, generatedAt:null, updatedAt:null, summary:'', style_prefs:[], plot_type_prefs:[], content_prefs:[], avoids:[], diversity_note:'以上是默认偏好，不是硬性限制', sample_size_note:'', sourceBookIds:[], books:[], userSupplement:'', supplementUpdatedAt:null, user_supplement_applied:false, model:null, sample:false, warnings:[], degraded:{categoriesMissing:0}}`。
- `export class GlobalTasteService`
  - `constructor({ filePath, lock, settings, llm, bookStore, logger, now = () => new Date() })` — `maxBooks=30`、`maxSupplementChars=4000`；`_data` 延迟加载。
  - `init() -> Promise<void>`（幂等）— `ensureDir`；读文件（损坏备份 `.corrupt-<ts>` 并 warn → `emptyGlobal`）；与默认结构合并，保证 `userSupplement` 字符串。
  - `getView() -> Promise<object>` — 完整全局数据深拷贝（无画像时 `generatedAt:null`）。
  - `getSupplement() -> Promise<string>`；`setSupplement(text) -> Promise<{userSupplement, supplementUpdatedAt}>` — 校验字符串 ≤4000 字（换行统一、trim；否则 `VALIDATION_ERROR`）；锁 `taste:global` 内写入并保存（不触发重新归纳）。
  - `hasRealGlobal() -> Promise<boolean>` — `generatedAt` 存在且 `!sample`。
  - `injectionProfile() -> Promise<object|null>` — 仅当 `generatedAt && !sample` 时返回 `{summary, style_prefs, plot_type_prefs, content_prefs, avoids, diversity_note}`，否则 `null`（示例画像不注入真实分析）。
  - `listAnalyzedBooks() -> Promise<Array<{bookId,title,author,analyzedAt,sample}>>` — 来自 `bookStore.list()`，含 `sample` 书或 `analysis.lastAnalyzedAt` 有值的书；不读档案内容。
  - `update({ supplement, onProgress } = {}) -> Promise<object>`
    - 若传 `supplement` → 先 `setSupplement`；随后锁 `taste:global`：取 `bookStore.list()` 中 `!sample && analysis.lastAnalyzedAt` 的书 → 读 `profile.json`（需有 `overall`）→ 无 → `NO_ANALYZED_BOOKS`(400)；`llm.ensureConfigured()`（未配置 → `MODEL_NOT_CONFIGURED`）；`selectEvenly(reports, 30)`；`onProgress({percent:15, stage:'global_aggregating', message})`；`buildGlobalMessages({bookReports: 精简报告, userSupplementGlobal})` → `llm.chatJson({model: textModel.model, temperature:0.2, maxTokens:6000, timeoutMs:180000, retries:1})` → `sanitizeGlobalProfile(res.data, {bookCount: reports.length})` → `onProgress({percent:90, stage:'global_saving', …})` → 写新 `_data`（`generatedAt/updatedAt`、四类偏好、notes、`sourceBookIds`、`books:[{bookId,title,author,analyzedAt,sample:false}]`、保留 `userSupplement/supplementUpdatedAt`、`user_supplement_applied`、`model`、`sample:false`、`warnings`（含 30 本抽样提示）、`degraded:{categoriesMissing}`）→ 原子写 → 返回深拷贝。
    - 精简报告字段：`{book, overall, style, structure, content, avoids, plot_type_profiles, user_supplement_applied}`。
  - `seedSample(sampleProfile, { books = [], warnings = [] } = {}) -> Promise<boolean>` — 锁内：若当前 `generatedAt && !sample` 返回 `false`（不覆盖真实画像）；否则写入示例全局（保留现有 `userSupplement/supplementUpdatedAt`；`generatedAt/updatedAt=now`；`model:'sample（示例数据，未调用模型）'`；`sample:true`；books/sourceBookIds/warnings/degraded）→ 返回 `true`。
  - 内部：`_persist()`（`updatedAt=now` 后原子写）、`_validateSupplement(text)`、`_ready/_init`；模块函数 `trimReportForGlobal(profile)`、`selectEvenly(list,max)`、`clone(value)`。

## 调用方式 / 参数 / 返回
```js
const globalTaste = new GlobalTasteService({ filePath:'data/taste/global.json', lock, settings, llm, bookStore, logger });
await globalTaste.init();
const g = await globalTaste.update({ onProgress: (p) => console.log(p.percent, p.message) }); // 03 归纳
await globalTaste.setSupplement('我更偏爱悬疑反转');   // 只保存补充说明
const inj = await globalTaste.injectionProfile();      // 供 buildMapMessages/buildReduceMessages
```
`BookAnalyzer` 在单书任务末尾自动调用 `update()`（失败不影响单书）；`routes.js` 的 `GET /taste/global`、`PUT /taste/supplement`、`POST /taste/rebuild` 调用；`DemoSeeder` 调 `seedSample`；测试 `tests/pipeline.test.mjs`、`tests/api.test.mjs`。

## 依赖
`../core/atomic.js`（`atomicWriteFile`、`ensureDir`、`readJson`）、`../core/errors.js`、`./prompts.js`（`buildGlobalMessages`）、`./validate.js`（`sanitizeGlobalProfile`）；注入 `lock/settings/llm/bookStore`；Node `fs/promises`、`path`。不直接调用 embedding。

## 数据流
`bookStore.list()` + 每本 `profile.json` → 精简报告数组 → `buildGlobalMessages`（含全局补充）→ `llm.chatJson` → `sanitizeGlobalProfile` → `global.json`。注入：`injectionProfile()` → `formatExistingProfile` → 01/02 system 末尾。示例：`seedSample` 仅在没有真实画像时写示例。全局补充保存不触发 03；`rebuild` 任务或下次单书分析才重新归纳。

## 示例
```js
const g = await globalTaste.getView();
g.summary; g.sample; g.books; g.userSupplement; g.diversity_note;
// 示例画像时 g.sample === true；真实画像 g.sample === false
```

## 限制 / 备注
- 03 的输入最多 30 本书（均匀抽样，warning 记录）；并发单书分析的自动更新通过锁串行化，后完成者能看到前者已写入的 `lastAnalyzedAt`（`BookAnalyzer` 在调用 `update` 前先写 meta）——因此通常包含所有已完成书；但若更早完成的书尚未写 meta（极端中断）可能漏计。
- `update()` 失败不改动旧 `global.json`（异常向上抛；自动更新场景由 analyzer 捕获并记 warning）。
- `seedSample` 在已有真实画像时不覆盖（返回 false）；但若用户删除/清空 global.json，示例画像可能再次写入。
- 全局补充说明没有独立文件：无画像时 `getView().userSupplement` 仍可用；`emptyGlobal` 的 `updatedAt/generatedAt` 为 null。
- `GLOBAL_SYSTEM` 规则要求“样本不足时在总结里加说明”；代码在 `sample_size_note` 中保底追加“（样本较少，结论待更多书确认）”，并保底 `diversity_note` 含“默认偏好/硬性限制”字样。

## 里程碑 2 增补
- 构造函数新增可选 `personaService`（app.js 注入）。
- `update()` 在 `sanitizeGlobalProfile` 之后、组装 `next` 之前：`wrap({switchKey:'report', content: clean.summary, maxTokens:600, taskLabel:'我的口味报告'})`；applied 时保存 `summaryOriginal` 并把 `clean.summary` 替换为包装结果（≤300 字）；`next.personaReport` 记录 `{applied, personaId, personaName, fallbackToDefault?, error?}`。
- 结构化数组（style_prefs/plot_type_prefs/content_prefs/avoids）、置信度、来源书、sample 逻辑不变；`seedSample` 不触发口吻包装（示例数据保持原样）。

## 里程碑 3 增补（全局归纳可取消）
- `update({ supplement, onProgress, signal })` 新增 `signal` 并传递给 `llm.chatJson`、persona `wrap` 与各安全点（`checkAborted` 抛 `TASK_CANCELLED`）。
- `POST /api/v1/taste/rebuild` 的 runner 把 `ctrl.signal` 传入 `update`；取消后任务 `cancelled`、旧 `global.json` 不被半成品覆盖，可重新发起 `rebuild`（`tests/frontend-api.test.mjs` 覆盖）。
- 全局补充保存/清空（`PUT /taste/supplement`）与示例数据逻辑不变。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `update({supplement, onProgress, signal, override=null})`：`ensureConfigured('taste.global', override)`；`chatJson({messages, taskId:'taste.global', override, temperature:0.2,maxTokens:6000,timeoutMs:180000,retries:1,signal})`；不再读 `textModel.model`；`personaService.wrap({..., override})`；结果 `model: res.model || null`。返回/保存结构不变。


---

## v0.4.0 增补（评分加权 + 问卷补充）
- 构造函数新增可选依赖 `questionnaire`（app.js 注入 `QuestionnaireService`）。
- `trimReportForGlobal(profile, meta)`：输出新增 `rating`（meta.userRating 或 profile.userRating，1–5/null）、`note`（≤1000）、`profileSummary`（overall 截 300），继续保留原字段。
- `injectionProfile()`：先取 `questionnaire.injectionProfile()`；当前无真实全局画像（或为 sample）时直接返回问卷临时画像（含 `provisional:true, source:'questionnaire'`）；有真实画像时返回原结构并附加 `questionnaire_summary`（供 `formatExistingProfile/Slim` 以「问卷补充（仅供参考）」注入，受 maxChars 截断）。
- `listAnalyzedBooks()`：改为逐本读取（可选 profile），返回新增 `importedAt`、`rating`、`note`、`overall`、`topPlotTypes(≤4)`、`styleScores([{dimension,score,weight}])`；供我的口味来源列表、时间线与导出卡片使用。
- `update()`：reports 传 meta 以带 rating/note/profileSummary；读取 `questionnaire.seedSummary()` 传入 `buildGlobalMessages({bookReports, userSupplementGlobal, questionnaire})`；`books[]` 记录新增 `rating`、`note`。
- 相关测试：`tests/v040-taste-enhance.test.mjs`（全局提示词含评分加权规则与说明、books 记录评分）。

