# src/taste/validate.js

## 职责
口味分析输出的“引文逐字校验 + schema 清洗 + 降级统计”：校验引文是否逐字来自原文（去除所有空白后为原文某一章的子串，≥4 字），出处按实际所在章覆盖；对 01 分块抽取、02 单书汇总、03 全局画像的返回 JSON 做容错清洗（丢弃无效引文/无有效引文的条目，记录统计与 degraded，不编造证据）；同时导出文本标准化辅助。

## 导出与签名
- `export function stripWhitespace(text) -> string` — 去掉全部空白字符（引文比较/去重用）。
- `export function makeQuoteValidator(chapters) -> (text) => { ok:true, chapterIndex, chapterNumber, source:'第 N 章' } | { ok:false, reason }`
  - `chapters: [{content}]`；把各章内容去空白后缓存；引文要求字符串、去空白后 4–1200 字；在章节顺序中查找第一个包含它的章；缓存结果（`Map`）。`reason`：`not_string` / `too_short` / `too_long` / `not_found`。
- `export function sanitizeQuotes(quotes, validator, { max = 3 } = {}) -> { quotes:[{text, source}], dropped:[{text,reason}], total }` — 兼容 `{text,source}` 与纯字符串；`text` 压缩空白后校验；通过者按去空白文本去重、最多 `max` 条，`source` 用校验得到的实际章；不通过记录到 `dropped`（文本截 80 字）。
- `export function sanitizeMapExtraction(raw, { bookTitle='', chapterId='', blockId='', validator, maxEntries=12 } = {}) -> { extraction, stats, degraded, droppedQuotes }`
  - `raw` 非对象 → `MODEL_BAD_RESPONSE`(502)。
  - `extraction = {book, chapter, block_id, style, structure, content, avoids, plot_types}`：
    - `style` 条目：`{dimension（≤60，默认 未分类）, observation（≤400）, quotes}`，**要求 observation 非空且 ≥1 条有效引文**；
    - `structure`/`content`：`{aspect, observation, quotes}`；`avoids`：`{type, observation, evidence, quotes}`（要求 observation 或 evidence 至少一个非空，且 ≥1 条有效引文）；`plot_types`：`{type, description, quotes}`（type+description 非空且 ≥1 条有效引文）；
    - 每类最多 `maxEntries` 条（超出计入 entriesDropped）；每条最多 3 条引文。
  - `stats = {quotesTotal, quotesKept, quotesDropped, entriesTotal, entriesKept, entriesDropped}`；`degraded = quotesDropped>0 || entriesDropped>0`；`droppedQuotes` 最多保留 20 条。
- `export function sanitizeBookProfile(raw, { bookTitle, validator, userSupplement='', model=null, blockCount=1 } = {}) -> { profile, stats, degraded, warnings, droppedQuotes, model }`
  - `raw` 非对象或缺 `overall` → `MODEL_BAD_RESPONSE`(502)；`overall` 压缩空白后 >60 字截断并 warning。
  - `style`/`structure`/`content`：`{dimension|aspect, conclusion, frequency, quotes}`；`conclusion` 非空且 ≥1 条有效引文；`frequency` 夹在 1..blockCount（非数 → 1）；按 frequency 降序；每条最多 3 条引文；每类最多 12 条。
  - `avoids`：`{type, conclusion, strength, quotes}`；`strength` 仅 `强` 否则 `弱`；要求前两者与 ≥1 条有效引文；最多 12 条。
  - `plot_type_profiles`：`{type, how_it_is_written, quotes}`；最多 16 条；要求 type+how 非空且有有效引文。
  - `profile = {book, overall, style, structure, content, avoids, plot_type_profiles, user_supplement_applied: bool(raw)||bool(补充), userSupplement: trim(补充)}`。
  - 统计同 01（entries/quotes total/kept/dropped）；`degraded = quotesDropped>0 || entriesDropped>0`；`warnings` 在降级时给出数量说明（建议重试由调用方负责）。
- `export function sanitizeGlobalProfile(raw, { bookCount = 1 } = {}) -> { global, warnings, degraded }`
  - `raw` 非对象或 `summary` 空 → `MODEL_BAD_RESPONSE`(502)。
  - 四类偏好（`style_prefs.pref`、`plot_type_prefs.type`、`content_prefs.pref`、`avoids.type`）：去重（小写）、每类最多 12 条、标签 ≤80 字；`confidence` 仅 高/中/低 否则 低；`books` 夹在 1..bookCount（非数 → 1）；缺字段/空标签跳过。
  - `diversity_note` 若不含「默认偏好」或「硬性限制」→ 前置「以上是默认偏好，不是硬性限制。」；`sample_size_note` 缺省 `已聚合 N 本书`，`bookCount ≤ 2` 且未提及“样本较少”时追加「（样本较少，结论待更多书确认）」。
  - 空分类列入 `warnings`（含分类名）并使 `degraded=true`；返回 `global` 对象（上述字段）。
- 内部：`cleanQuoteText`、`cleanStr(value,max)`、`normalizeFrequency`、`sanitizePrefList`。

## 调用方式 / 参数 / 返回
```js
const validator = makeQuoteValidator(chapters);
const cleaned = sanitizeMapExtraction(res.data, { bookTitle, chapterId, blockId, validator });
if (cleaned.degraded) retryOrAccept(cleaned);
const reduced = sanitizeBookProfile(res2.data, { bookTitle, validator, userSupplement, blockCount: successes.length });
```
调用方（`BookAnalyzer`）在 `degraded` 时按 `analysis.maxMapRetries` 重试并保留“最优候选”（`stats.quotesKept` 多者优先）；仍降级则把 warning 写入档案。

## 依赖
`../core/errors.js`（`AppError`、`ErrorCodes.MODEL_BAD_RESPONSE`）。无 I/O。被 `analyzer.js`、`globalTaste.js`、`demo.js`、`exampleExtract.js`（`stripWhitespace`）使用；`tests/pipeline.test.mjs` 覆盖校验规则与三级清洗、降级统计。

## 数据流
模型 JSON → 引文逐字校验（按实际章节覆盖 source）→ 丢弃无效引文/无引文条目 → 统计/降级/warnings → 返回干净对象 → 档案/全局画像/重试决策。原文为“数据”不做解释或指令执行。

## 示例
```js
const v = makeQuoteValidator([{ content: '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。' }]);
v('林晚正把最后一封退信塞进帆布包'); // { ok:true, chapterIndex:0, chapterNumber:1, source:'第 1 章' }
v('编造的引文');                     // { ok:false, reason:'too_short' }
```

## 限制 / 备注
- 只做“去空白 + 子串”匹配，不做标点/异体字/引号样式归一化——模型改写标点会被判无效（符合“逐字照抄”要求）；跨章拼接的句子不会通过（按单章查找）。
- 无有效引文的条目一律丢弃（包括 `avoids`；草案允许“未见此类写法”的无引文说明，但按当前决策为保证证据可验证统一要求引文——后续里程碑可评估放宽）。
- `overall` 超 60 字是截断而非报错；`frequency` 超界夹取；被丢弃的引文不进入档案（只计数量，droppedQuotes 仅供调试/测试，不持久化）。
- 清洗不改写模型给出的结论文本语义（只 trim/截断长度）；条目过多时直接丢弃超出部分并计入 entriesDropped（触发降级）。

---

## v0.2.0 阶段 2 增补（逐章结果清洗 / S2 打分 / S6 口吻 / 逐章引文校验）
- 新增导入：'normalizeSceneType, SCENE_TYPES'（sceneTypes.js）、'STYLE_DIMENSIONS'（prompts.js）。
- 'makeChapterValidator(chapterText) -> (text) => {ok:true}|{ok:false, reason}'：去空白后必须是**该章**正文子串（4–1200 字）。
- 'sanitizeChapterAnalysisResult(raw, {validator, chapterIndex, chapterTitle}) -> {result, stats:{quotesTotal,quotesKept,quotesDropped}, degraded, droppedQuotes}'：非对象抛 'MODEL_BAD_RESPONSE'；'result = {summary, sceneType(normalizeSceneType), plotPoints≤8, characters≤12, plotTypes≤6, style≤6[{aspect,observation}], structure≤5, cautions≤5, quotes≤5[{text, source:'第 N 章', tag}], anchor|null}'；引文/锚点逐条逐字校验并计数；'tag' 合法角色 tag（情节/人物/文笔/结构/雷点）或场景枚举，否则归一；'degraded = quotesDropped>0'。
- 'cleanStyleScores(raw, validator, {max:12}) -> {list, stats}'：每项 '{dimension(≤40), score 0–10(1 位小数), weight 0.2–3(默认1), evidence(≤160), quotes≤2}'；score 非有限/无 dimension 丢弃；evidence 与有效 quotes 都为空丢弃；同名维度只保留第一条；已知维度按 'STYLE_DIMENSIONS' 顺序排前。
- 'cleanPovStyles(raw, validator, {max:8}) -> {list, stats}'：每项 '{name(≤40), type:'pov'|'character', description(≤200), examples≤2(逐字校验)}'；name/description/≥1 有效例句 缺一丢弃；同 name+type 去重。
- 'sanitizeBookProfile'：新增 'styleScores = cleanStyleScores(raw.style_scores, …)'、'povStyles = cleanPovStyles(raw.pov_styles, …)'，其引文/条目统计合并进 'stats'（使降级判定包含 S2/S6 丢弃）；返回 profile 增加 'styleScores'、'povStyles'（旧输出缺失 → '[]'）。
- 辅助 'addStats(target, src)'；'normalizeQuoteTag' 内部函数。
- 测试：'tests/chapter-analysis-v2.test.mjs'、'tests/style-enhance.test.mjs'、旧 'pipeline.test.mjs' validate 用例保持通过。

## v0.3.0 增补（紧凑 schema 收口与 maxLen）
- sanitizeQuotes(rawQuotes, validator, {maxQuotes, maxLen})：新增 maxLen（>0 时把候选引文截取前 maxLen 字后再走逐字 validator；通过则保留截断后的逐字前缀），tag/来源/长度仍清洗。
- sanitizeChapterAnalysisResult(raw, {validator, chapterIndex, chapterTitle})：按 v0.3.0 紧凑 schema 收口——summary ≤50；sceneType 归一；plotPoints 取 1–3 条×≤25；characters ≤4（去重/清洗）；plotTypes 1–3×≤12；style 1–2 项（aspect/observation，observation ≤30）；structure 1–2×≤30；cautions 0–2×≤25；quotes 1–2 条×≤30；anchor 可选且 text ≤30。保留 degraded 判定与 stats（quotesDropped 等）；全量清洗函数 sanitizeBookProfile 不变（v0.2.1 大书总评逻辑沿用）。
- 相关测试：tests/token-saving.test.mjs 覆盖上限；tests/chapter-analysis-v2.test.mjs 原有 validate 测试沿用。
