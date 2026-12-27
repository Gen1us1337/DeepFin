# src/taste/demo.js

## 职责
生成“示例”演示数据（**不调用任何模型/网络**）：内置原创示例书《雾港来信（示例）》（3 章约 1100 字）、示例单书档案（引文全部逐字截自示例正文）、示例报告、示例例句（`sample:true`，不生成向量）、示例全局「我的口味」（仅当没有真实画像时）。供 UI 走查与 `POST /api/v1/demo/seed` 使用；幂等，不重复建书，不覆盖真实画像。

## 导出与签名
- `export const SAMPLE_TITLE = '雾港来信（示例）'`、`SAMPLE_AUTHOR = 'DeepFin 示例'`。
- `export const SAMPLE_CHAPTERS` — 3 章 `{title, content}`：第一章 渡口 / 第二章 半枚船票 / 第三章 回信（原创文本）。
- `export function buildSampleTxt() -> string` — 章节标题 + 正文，空行分隔，末尾换行（导入用）。
- `export function buildSampleProfile(bookId, analyzedAt) -> profile` — 用 `pickQuote(chapterIndex, startPhrase)` 从正文逐字截取句子（到下一个 `。`），`makeQuoteValidator` 断言有效后组装：
  - `overall`（≤60 字）；`style` 4 条（句法/修辞/对白/节奏）；`structure` 3 条；`content` 3 条；`avoids` 2 条（直白抒情/激烈冲突，strength 强，带 evidence）；`plot_type_profiles` 2 条（克制留白/悬疑反转）；`user_supplement_applied:false`、`userSupplement:''`；`sample:true`、`model:'sample（示例数据，未调用模型）'`；`stats` 由 `countQuotes` 统计；`degraded` 各项 false + `sample:true`；`warnings` 含示例说明；`promptSources`；`sampleMeta:{chapters:3, charCount}`。
  - 内部 `pickQuote(chapterIndex, startPhrase)`（找不到起始短语抛普通 Error，属开发期数据错误）与 `countQuotes(profile)`。
- `export function buildSampleGlobal() -> global` — `summary`、`style_prefs`(2)、`plot_type_prefs`(2)、`content_prefs`(1)、`avoids`(2)、`diversity_note:'以上是默认偏好，不是硬性限制'`、`sample_size_note:'示例数据：1 本示例书（样本较少，结论待更多书确认）'`。
- `export class DemoSeeder`
  - `constructor({ bookStore, importService, examplesStore, globalTaste, logger, now = () => new Date() })`
  - `async seed() -> { sample:true, bookId, createdBook:boolean, globalSeeded:boolean, examples:number, profile:summarizeProfile, note }`
    1. `bookStore.list()` 找 `sample===true && title===SAMPLE_TITLE` 的书；无则 `importService.importBook({buffer: buildSampleTxt(), filename: SAMPLE_TITLE+'.txt', title: SAMPLE_TITLE, author: SAMPLE_AUTHOR})`（`createdBook:true`）。
    2. `updateMeta(sample:true, status:'analyzed')`；`buildSampleProfile` → `saveProfile`；`saveReport(buildReportMarkdown(profile, {chapterCount, charCount}))`。
    3. `extractExamplesFromProfile` → `examplesStore.replaceForBook(bookId, docs, {sample:true})`；保存 `vectors.json`（`embeddingModel:null, count:0, skipped:'sample'`）。
    4. `updateMeta(status:'analyzed', sample:true, analysis:{lastAnalyzedAt, model, overall, activeTaskId:null, lastError:null, degraded:false, globalUpdate:'sample'})`。
    5. `globalTaste.seedSample(buildSampleGlobal(), {books:[{bookId,title,author,analyzedAt,sample:true}], warnings:[…]})` → `globalSeeded`；`note` 区分是否写入示例全局。
    6. 记录日志并返回摘要（`examples` = 新增例句数）。

## 调用方式 / 参数 / 返回
```js
const seeder = new DemoSeeder({ bookStore, importService, examplesStore, globalTaste, logger });
const r = await seeder.seed();     // POST /api/v1/demo/seed（HTTP 201）
r.bookId; r.createdBook; r.globalSeeded; r.examples;   // 10 条例句（示例档案中 10 条不重复引文）
```
重复调用：同一本书被刷新（档案/报告/例句/时间戳），`createdBook:false`；若已有真实全局画像，`globalSeeded:false`（不覆盖）。由 `app.js` 创建、`routes.js` 的 `POST /demo/seed` 调用；`tests/api.test.mjs` 覆盖。

## 依赖
`./report.js`（`buildReportMarkdown`）、`./exampleExtract.js`、`./validate.js`（`makeQuoteValidator`、`stripWhitespace`）、`./analyzer.js`（`summarizeProfile`）；注入 `bookStore/importService/examplesStore/globalTaste/logger/now`。

## 数据流
内置正文 → `importService.importBook`（生成书目录、章节、meta）→ 覆盖 meta(sample/analyzed) 与档案/报告/例句/向量清单 → `globalTaste.seedSample`（条件写 global.json）→ 返回摘要。示例例句不参与真实检索默认结果、不参与 `/taste/embed`（`missingVectors` 默认跳过 sample）、不参与 03 聚合与真实分析注入。

## 示例
```js
// 未分析任何真实书：
await demo.seed();   // 创建示例书 + 示例画像 + 示例例句 + 示例「我的口味」
// 随后分析一本真实书并自动更新全局画像 → global.sample 变 false
// 再次 demo.seed() → 刷新示例书与例句，但保留真实全局画像（globalSeeded:false）
```

## 限制 / 备注
- 示例档案写死了与示例正文匹配的引文；若修改 `SAMPLE_CHAPTERS` 正文而未同步 `buildSampleProfile` 中的起始短语，`buildSampleProfile` 会抛错（测试/冒烟应能发现）。示例书为内置文本，用户不能替换；`seed()` 每次刷新示例例句（其 vector 清空，不生成向量）。
- 示例书与真实书一样出现在 `/books` 列表（`sample:true` 标记）；删除示例书后例句也删除，但示例全局画像仍保留直到被真实画像替换；再调用 `seed()` 会重建示例书。
