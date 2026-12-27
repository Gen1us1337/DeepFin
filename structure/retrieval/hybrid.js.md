# src/retrieval/hybrid.js

## 职责
混合检索打分：把向量相似度列表与 BM25 分数列表各自按最大值归一化后加权求和（默认向量 0.7 + BM25 0.3），供 `auto` 模式在二者都可用时融合排序。纯函数。

## 导出与签名
- `export function combineScores({ vector = [], bm25 = [], alpha = 0.7 } = {}) -> Array<{ id, score, vectorScore, bm25Score }>`
  - `alpha` 夹在 [0,1]（向量权重）；`normalizeScores(vector)` 与 `normalizeScores(bm25)` 各得 `id → [0,1]`。
  - 取两表 id 并集：`score = alpha*vectorScore + (1-alpha)*bm25Score`；仅保留 `score > 0`。
  - 按 `score` 降序、`id` 升序排序。只出现在一个列表中的 id，另一路按 0 计；分项分数保留归一化值。

## 调用方式 / 参数 / 返回
```js
import { combineScores } from './hybrid.js';
const fused = combineScores({ vector: vectorHits, bm25: bm25Hits, alpha: 0.7 });
// [{ id, score, vectorScore, bm25Score }, …]
```
由 `taste/exampleSearch.js` 的 `mode='auto'` 分支调用（向量列表来自 `rankByVector`，BM25 列表来自 `BM25Index.search`，均不截断/或至少覆盖最终 limit）。

## 依赖
`./vector.js`（`normalizeScores`）。被 `ExampleSearch` 使用；`tests/retrieval.test.mjs` 覆盖权重与缺项计算。

## 数据流
向量分（余弦）× BM25 分（原始 BM25）→ 各自归一化 → 加权和 → 排序 →（上层）截取 `limit` 并把 `scores.{vector,bm25,bm25Raw}` 写进响应。

## 示例
```js
combineScores({ vector:[{id:'a',score:0.9},{id:'b',score:0.3}], bm25:[{id:'b',score:5},{id:'c',score:2.5}], alpha:0.7 });
// a: 0.7*1 + 0.3*0 = 0.7；b: 0.7*(1/3) + 0.3*1 ≈ 0.5333；c: 0 + 0.3*0.5 = 0.15
```

## 限制 / 备注
归一化是相对“本次候选中的最大值”，不同查询之间的绝对分数不可直接比较；若某一路全为 0，该路归一化返回空 Map（不报错）；不做 RRF（倒数排名融合）；`vectorScore/bm25Score` 为归一化值，原始 BM25 分由上层另附（`bm25Raw`）。
