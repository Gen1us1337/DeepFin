# src/taste/keywordRanking.js

## 职责
「关键词找情节」的确定性本地检索与章节相关度排序（**不调用模型、不联网**）。按文心研究笔记 `research/notes/05-关键词检索与章节相关度排序.md` 与参考实现 `research/notes/keyword-ranking.demo.js` 移植：纯文本章节 + 关键词（1–3 权重）+ 可选排除词/最少命中阈值 → 按 `0–100` 相对相关度降序的结果、命中证据与片段高亮、逐关键词 `keywordStats` 与提示 `warnings`。被 `src/api/routes.js` 的 `POST /api/v1/books/:id/keywords/search` 调用；也被 `tests/keywords.test.mjs` 直接单测。

## 导出与签名
- 常量：
  - `KEYWORD_RANKING_PARAMS = { k1: 1.2, b: 0.3, alpha: 0.3, beta: 1.0, gamma: 0.25 }`（与笔记 §3.4 一致）。
  - `KEYWORD_WEIGHT_MIN=1`、`KEYWORD_WEIGHT_MAX=3`、`MAX_KEYWORDS=30`、`MAX_EXCLUDE_TERMS=20`、`MAX_TERM_LENGTH=40`、`DEFAULT_SEARCH_LIMIT=100`、`MAX_SEARCH_LIMIT=1000`、`LOW_DISCRIMINATION_RATIO=0.8`。
- `export function normalizeKeywordText(text, { caseSensitive = false } = {}) -> string`
  - 全角→半角（`0x3000→空格`、`0xFF01–0xFF5E→0x21–0x7E`，保持 UTF-16 长度 1:1，命中下标可回映射原文），默认 `.toLowerCase()`；`caseSensitive:true` 保留大小写。
- `export function findKeywordHits(textNorm, term) -> number[]`
  - 在**已归一化**文本中从左到右用 `indexOf` 非重叠扫描；命中后跳过整词长度（重叠不重复计数）；关键词首/尾为 ASCII 字母数字时要求前后邻字符不是 ASCII 字母数字（`ai` 不命中 `rain`，`cat` 不命中 `catch`）；中文按子串精确匹配，不加词边界。
- `export function parseKeywordSearchBody(body) -> { keywords:[{term,rawTerm,weight}], excludeTerms:[{term,rawTerm}], minDistinct:number, caseSensitive:boolean, limit:number }`
  - 校验请求体：只允许 `keywords/terms/excludeTerms/minDistinct/caseSensitive/limit`；`keywords` 与 `terms` 二选一，数组非空、≤30 项；项可为字符串或 `{term,weight}`（权重必须为 1–3 的**整数**）；`term` 去首尾空白、非空、≤40 字；归一化后去重，同词取最大权重。`excludeTerms` 为字符串或 `{term}` 数组（≤20，单条 ≤40 字，去重）。`minDistinct` 默认 1，0–去重后词数整数；`limit` 默认 100，1–1000 整数；`caseSensitive` 默认 `false`。非法输入抛 `AppError(VALIDATION_ERROR, 400)`，`details.field` 指明字段。
- `export function scoreKeywordChapters(chapters, keywords, options = {}) -> object`
  - 纯同步函数。`chapters` 为 `[{index,title,text}]`（纯文本）；`keywords` 可为字符串数组或 `{term,weight}` 数组（纯函数内也会去重并钳制权重 1–3）；`options`：`excludeTerms`、`minDistinct=1`、`caseSensitive=false`、`limit=100`、`k1/b/alpha/beta/gamma`、`snippetBefore=30`、`snippetAfter=30`、`maxSnippets=3`。
  - 返回：
    ```
    {
      totalChapters, matchedChapters, returned, hasMore,
      excludedByTerms, belowMinDistinct,
      keywords, excludeTerms,
      keywordStats: [{ term, rawTerm, weight, df, chaptersWithHit, dfRatio, titleDf, idf, singleChar, lowDiscrimination }],
      results: [{
        chapterIndex, chapterTitle, score, raw, hitTotal, hitsByKeyword, titleHits,
        coverage, matchedDistinct, densityPerK, charLength,
        snippets: [{ term, start, end, text, highlights:[{start,end,term}] }]
      }],
      warnings: [{ code, message, terms? }],
      params: { k1,b,alpha,beta,gamma,minDistinct,caseSensitive,limit,lowDiscriminationRatio },
      scoreNote
    }
    ```
  - 打分：`termScore = Σ w_t·idf(t)·sat(f,len)`，`sat = f·(k1+1)/(f + k1·(1-b+b·len/avgLen))`；`idf(t)=ln(1+(N-df+0.5)/(df+0.5))`（`df` 仅按正文命中章节统计，标题独有词取到 IDF 上限）；`coverage=正文命中的不同关键词数/关键词总数`（0–1，保留 2 位）；`raw = termScore×(1+α·coverage) + β·Σ标题命中 w·idf + γ·proximityGain`；`proximityGain` 仅在正文命中 ≥2 个不同词时计算覆盖所有已命中不同词的最短窗口跨度 `1 - minSpan/len`；`score = round(100×raw/maxRaw)`，`maxRaw` 为**全书章**最大 raw（含被排除/阈值过滤的章），所以过滤后可见最高分可能小于 100；`score` 是**相对分，不是概率**。
  - `matchedDistinct` = 正文或标题命中的不同关键词数（用于 `minDistinct` 过滤与“命中不同词”展示）；`coverage` 仍只按正文计。
  - 排除词：只作过滤——正文或标题命中任一排除词即不进入结果（`excluded`），不参与打分、不改变其它章的 raw/score。
  - 结果过滤顺序：排除词 → `raw>0` → `matchedDistinct ≥ minDistinct`；排序 `score desc, hitTotal desc, chapterIndex asc`；再按 `limit` 截断，`hasMore = matchedChapters > returned`。
  - 片段：每个命中取原文前后各 30 字，空白 1:1 压成空格（保证高亮下标仍对齐）；同一窗口已覆盖的后续命中不再重复生成片段，最多 3 条；`highlights` 的 `start/end` 相对 `snippet.text`（包含前置省略号偏移），可用于安全渲染 `<mark>`；`start/end` 另给原文 UTF-16 下标。
  - `warnings` 可能包含：`SINGLE_CHAR_TERM`（单字词噪声提示）、`LOW_DISCRIMINATION`（`df/N ≥ 0.8`）、`NO_MATCH`、`ALL_EXCLUDED_BY_TERMS`、`BELOW_MIN_DISTINCT`、`RESULTS_TRUNCATED`。
- `export async function searchBookKeywords({ bookStore, bookId, body, now = () => new Date() }) -> object`
  - 先 `parseKeywordSearchBody(body)`；`bookStore.getMeta(bookId)`（不存在 → 404 `BOOK_NOT_FOUND`）；`bookStore.getChapters(bookId)` 并用 `extractPlainText(c.content)` 取纯文本（**不含插图/图注标记**）；调用 `scoreKeywordChapters`；返回 `{ bookId, bookTitle, searchedAt, elapsedMs, ...scoreKeywordChapters 结果 }`。

## 调用方式 / 参数 / 返回
```js
// routes.js
const data = await searchBookKeywords({ bookStore: services.bookStore, bookId: params.id, body });
// body 例：{ keywords:[{term:'修罗场',weight:3},{term:'打脸'}], excludeTerms:['回忆'], minDistinct:1, limit:100 }
```
或纯函数：
```js
const r = scoreKeywordChapters(chapters, ['修罗场', { term: '打脸', weight: 2 }], { excludeTerms: ['回忆'], limit: 20 });
r.results[0].snippets[0].highlights // [{start,end,term}] → 前端安全转义并包 <mark>
```
HTTP 包装为 `{ok:true,data}`；错误由 `AppError` 统一输出（参数错误 400 `VALIDATION_ERROR`）。

## 依赖
- `node:perf_hooks`（`performance.now` 计时）。
- `../core/errors.js`（`AppError`、`ErrorCodes.VALIDATION_ERROR`）。
- `../creation/contentMarkdown.js`（`extractPlainText`，只取正文纯文本）。
- `bookStore`（`getMeta/getChapters`）由路由注入；无模型/网络依赖。

## 数据流
`POST /books/:id/keywords/search` → `readJsonBody(≤64KB)` → `searchBookKeywords` → `parseKeywordSearchBody` 校验/归一/去重 → 读取元数据与章节 → 逐章 `extractPlainText` → `scoreKeywordChapters`（归一化 → df/idf → 命中/打分 → 排除/阈值/排序/片段）→ JSON 响应。**不读不写**任何持久化文件；**不调用** LLM/embedding/image；对未分析、未配置模型的书同样可用。性能：O(全书长度 × 关键词数)，`indexOf` 原生扫描；测试中 272 章 / 1,115,364 字 / 4 个关键词约 0.4 秒。

## 示例
```js
// 纯函数：标题命中（正文无词）非零，且相对分为 100（若为全书最高 raw）
const r = scoreKeywordChapters([{ index: 0, title: '第四章 潮汐', text: '潮水退去…' }], ['潮汐']);
// r.results[0] → { score:100, hitTotal:0, titleHits:['潮汐'], coverage:0, matchedDistinct:1, snippets:[] }
```
```json
// 片段（来自真实检索的形态）
{ "text": "…林晚把信按在胸口。", "term": "林晚", "start": 0, "end": 15, "highlights": [{ "start": 1, "end": 3, "term": "林晚" }] }
```

## 限制 / 备注
- 子串精确匹配，不找同义/近义；单字词会命中所有包含该字的词（靠 IDF 压低 + 警告 + UI 提示，不根除）；英文/数字按词边界，中文不按词边界。
- 关键词相互包含（如「修罗」「修罗场」）各自独立计数；同一关键词非重叠计数；`df` 只统计正文，标题命中的稀有词会拿到较高 IDF（有意为之，见研究笔记）。
- `matchedDistinct` 含标题命中；`coverage` 仅正文命中；`minDistinct` 作用于 `matchedDistinct`。
- 排除词当前语义为“过滤含排除词的章节（正文或标题）”，不是“排除片段”；过滤后可见最高分不一定为 100（相对分仍以全书最大 raw 为基准）。
- `limit` 最大 1000；超过 1000 章命中时响应 `hasMore:true` 并给 `RESULTS_TRUNCATED` 警告（UI 可提示调大或分页需求）。
- 片段空白按 `/\s/g` 压成单空格（1:1，保留高亮下标）；极少数 Unicode 字符小写化后长度变化的语言不在支持范围（中文/ASCII 长度保持 1:1）。
- 不持久化检索结果；不参与分析档案/例句/向量；不自动把结果送入分析（由用户勾选后调用章节批量分析接口）。

---

## v0.4.0 增补（忽略章节标记）
- `searchBookKeywords`：读取 `meta.analysis.ignoredChapters`，返回 `results` 的每一项新增 `ignored:boolean`，响应新增 `ignoredChapters:number[]`；检索评分与排序不变（忽略章节仍展示，由前端标「已忽略」并默认禁用勾选；分析链路排除）。
- 相关测试：`tests/v040-taste-enhance.test.mjs`。

