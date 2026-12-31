# src/taste/exampleSearch.js

## 职责
例句检索服务：按关键词 / 情节类型 / 相似度检索例句。支持 `local`（本地 BM25 中文二元组）、`vector`（查询 embedding + 例句向量余弦）、`auto`（已配置 embedding 且有当前模型向量时混合：向量 0.7 + BM25 0.3；否则回退本地）；返回排序结果、分项分数与降级 warning。默认排除 `sample:true` 的示例例句。

## 导出与签名
- `export class ExampleSearch`
  - `constructor({ examplesStore, embedding, settings, logger })`
  - `async search({ q, type, kind, mode, limit = 10, bookId, includeSample = false } = {}) -> { query, requestedMode, mode, total, items, embeddingModel?, skippedWithoutVector?, warning? }`
    - 校验：`q` 去空白非空且 ≤500 字；`limit` 必须为 1–50 整数；`requestedMode = mode || settings.retrieval.mode || 'auto'` 且 ∈ `auto|local|vector`；否则 `VALIDATION_ERROR`(400)。
    - 候选过滤：`includeSample || !e.sample`；`bookId/type/kind` 精确过滤。候选为空 → `{query, requestedMode, mode: (vector? 'vector' : auto? (embedding.isConfigured()?'hybrid':'local') : 'local'), total:0, items:[]}`。
    - `requestedMode==='vector'` 且 `!embedding.isConfigured()` → `EMBEDDING_NOT_CONFIGURED`(400)。
    - `local` 或（`auto` 且未配置 embedding）：`runBm25()`（对候选重建 `BM25Index`，文本=`${type} ${text}`）→ 前 `limit` 条 → `mode:'local'`，`items[].score` 与 `scores.bm25` 为原始分（保留 4 位小数）。
    - 否则执行查询 embedding（`embedding.embed([q], {timeoutMs:20000, retries:1})`）：
      - 调用失败：`vector` → 原样抛出；`auto` → 回退本地 BM25，附 `warning:{code: err.code||'EMBEDDING_FAILED', message:'向量检索不可用，已回退本地关键词检索：…'}`。
      - 匹配候选：`has vector && vector.length===查询向量长度 && embeddingModel===查询返回模型`；为空时：`vector` → `VECTOR_INDEX_EMPTY`(400, `details:{embeddingModel, candidates}`)；`auto` → 回退本地并附 warning（`VECTOR_INDEX_EMPTY`）。
      - `vector`：`rankByVector` 前 `limit` 条 → `mode:'vector'`、`embeddingModel`、`skippedWithoutVector`、`scores:{vector}`。
      - `auto` 且有匹配向量：`vectorScores=rankByVector(..., limit=withVectors.length)`、`bm25All=runBm25()`、`combineScores({vector, bm25, alpha:0.7})` 前 `limit` → `mode:'hybrid'`、`embeddingModel`、`skippedWithoutVector`、`items[].scores={vector,bm25,bm25Raw}`。
    - 每个 `items` 用 `publicExample(ex)`（无向量本体）+ `score`（4 位小数）+ `scores`。
  - 内部 `_embedQuery(q)`（返回 `{vector, model, dimensions}`）、模块函数 `round4(n)`。
- 常量 `VALID_MODES = ['auto','local','vector']`。

## 调用方式 / 参数 / 返回
```js
const search = new ExampleSearch({ examplesStore, embedding, settings, logger });
const r = await search.search({ q:'半枚船票 克制留白', mode:'auto', limit:5, type:'克制留白' });
// r.mode: 'hybrid' | 'local' | 'vector'；r.items[i] = { id, bookId, kind, type, text, source, …, score, scores }
```
由 `routes.js` 的 `GET /taste/examples/search` 调用；`tests/retrieval.test.mjs`（模式/回退/错误）、`tests/pipeline.test.mjs`（真实分析后的 hybrid 检索）、`tests/api.test.mjs` 覆盖。

## 依赖
`../core/errors.js`、`../retrieval/bm25.js`、`../retrieval/vector.js`（`rankByVector`）、`../retrieval/hybrid.js`、`./examplesStore.js`（`publicExample`）；`embedding`（`EmbeddingAdapter`）、`settings`（`SettingsStore`）。无 I/O 自身；读例句库经 `examplesStore.all()`。

## 数据流
查询参数 → 候选过滤（例句库）→ 构造 BM25 索引 / 查询 embedding → 分数列表 →（hybrid）归一化加权 → 映射例句 → 对外 JSON。任何 embedding 失败在 auto 下降级本地并带 warning；vector 模式不静默降级。

## 示例
```js
await search.search({ q:'船票', mode:'local' });   // { mode:'local', items:[{…, scores:{bm25} }] }
await search.search({ q:'修罗场', mode:'vector' }); // 需已有向量，否则 VECTOR_INDEX_EMPTY / EMBEDDING_NOT_CONFIGURED
```

## 限制 / 备注
- `vector` 模式在 embedding 服务故障时返回上游错误（如 502），而不是 `VECTOR_INDEX_EMPTY`；后者只在查询成功但无匹配模型向量时出现（`tests/pipeline.test.mjs` 明确覆盖）。
- BM25 索引文本包含 `type`，所以查询类型名会命中同类型全部例句（配合 `type` 精确过滤更精准）。
- 向量匹配严格要求 `embeddingModel === 查询返回的模型名` 且维度一致；更换 embedding 模型后旧向量被忽略（auto 回退本地 / vector 报 `VECTOR_INDEX_EMPTY`），需 `POST /taste/embed` 补建。
- `total` 是返回条数（≤limit），不是候选总数；混合分数是相对本次候选最大值的加权和，不可跨查询比较绝对大小。

---

## v0.2.0 阶段 2 增补（S3：按 sceneType 过滤）
- 'search({ q, type, kind, mode, limit = 10, bookId, includeSample = false, sceneType } = {})'：'sceneType' 非空时仅保留 '(e.sceneType || '其他') === sceneType' 的候选（旧例句无 sceneType 视为「其他」）；其余 local/vector/hybrid 评分与回退逻辑不变。
- 路由 'GET /taste/examples/search' 与 'GET /taste/examples' 透传 'sceneType' 查询参数。
- 测试：'tests/chapter-analysis-v2.test.mjs'（搜索过滤返回全部为对话场景）、'tests/style-enhance.test.mjs'。
