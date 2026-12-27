# src/retrieval/vector.js

## 职责
向量相似度工具：余弦相似度、按查询向量对候选排序、把分数列表按最大值归一化（供混合检索融合）。纯函数、无 I/O。

## 导出与签名
- `export function cosineSimilarity(a, b) -> number` — 任一非数组/空/维度不一致/含非有限值/零向量 → `0`；否则 `dot/(|a||b|)`，范围 [-1,1]。
- `export function rankByVector(queryVector, items, { limit = 10, filter, getVector = (it) => it.vector, minScore = 0 } = {}) -> Array<{id, score}>` — 遍历 `items`，经 `filter(item)` 且向量数组长度等于查询向量时算余弦；仅保留 `score > minScore`；按分数降序、id 升序；取前 `limit` 条。
- `export function normalizeScores(list) -> Map<string, number>` — 取列表中最大正值 `max`；返回 `id → max(0, score)/max`；空列表/最大 ≤0 → 空 Map（重复 id 后者覆盖）。

## 调用方式 / 参数 / 返回
```js
import { cosineSimilarity, rankByVector, normalizeScores } from './vector.js';
const hits = rankByVector(queryVec, candidates, { limit: 20, filter: (e) => Array.isArray(e.vector) });
const fused = combineScores({ vector: hits, bm25, alpha: 0.7 }); // hybrid.js 内部用 normalizeScores
```
`items[].id` 必需；`getVector` 默认读 `item.vector`（例句记录字段名即 `vector`）。上层（`ExampleSearch`）在调用前已筛选出 `embeddingModel === 当前查询模型` 且维度一致的候选项。

## 依赖
无内部/外部依赖。被 `taste/exampleSearch.js`、`retrieval/hybrid.js` 使用；`tests/retrieval.test.mjs` 覆盖余弦边界、排序、归一化。

## 数据流
查询向量（来自 `EmbeddingAdapter.embed([q])`）与候选向量 → 余弦分数 → 排序列表 `{id, score}` →（混合时）`normalizeScores` → `combineScores`。

## 示例
```js
cosineSimilarity([1,0], [1,0]);         // 1
cosineSimilarity([1,0], [1,0,0]);       // 0（维度不一致）
normalizeScores([{id:'a',score:4},{id:'b',score:2}]); // a→1, b→0.5
```

## 限制 / 备注
余弦相似度未做中心化；高维向量点积精度使用 JS Number（double），足够；`rankByVector` 对全量候选线性扫描（当前规模很小，未做 ANN 索引）；`normalizeScores` 只按最大值缩放，不改变排序；负相似度会被混合打分裁成 0 贡献（`normalizeScores` 里 `Math.max(0, score)`）。
