# tests/retrieval.test.mjs

## 职责 / 覆盖范围
检索层测试（4 个用例）：`tokenize`（中文二元组/英文整词/停用词/标点）；`BM25Index`（相关性排序、limit、filter、空查询、clear）；`vector`（余弦边界、`rankByVector`、`normalizeScores`）；`hybrid.combineScores`（权重与缺项）；`ExampleSearch` 全流程（真实 `ExamplesStore` + mock embedding 上游：local 命中「船票」且默认排除示例；类型过滤/limit/includeSample；auto 无向量回退本地并附 `VECTOR_INDEX_EMPTY`；vector 无向量报 `VECTOR_INDEX_EMPTY`；补建向量后 vector 命中「修罗场」、auto 变 hybrid 且带 `scores.vector/bm25`；`retrieval.mode='vector'` 省略 mode 时走向量；auto 下 embedding 调用失败回退本地并 warning；vector 下 embedding 失败抛 `MODEL_UPSTREAM_ERROR`；`provider='local'` 时 auto→local、vector→`EMBEDDING_NOT_CONFIGURED`；参数校验；统计；替换/删除某书例句；对外列表不含 `vector`）。

## 关键断言
- `combineScores`：a=0.7、b≈0.5333（0.7*(1/3)+0.3*1）、c=0.15（0.3*0.5）。
- 例句数据 5 条来自 `DOCS`（plot_type×2、style×2、content×1）+ 1 条 sample；`stats.total=6`、`sample=1`、`withVector=5`。
- 向量由 `mockEmbeddingVector`（12 维词袋）生成；查询「修罗场」Top1 类型为「修罗场」。

## 调用方式 / 依赖
`node --test tests/retrieval.test.mjs`；依赖 `./helpers.mjs`（`makeTempDir`、`silentLogger`、`startMockUpstream`、`mockEmbeddingVector`）、`../src/retrieval/*`、`../src/taste/{examplesStore,exampleSearch}.js`、`../src/models/embedding.js`、`../src/config/settings.js`、`../src/core/lock.js`。临时目录 `tests/.tmp/search-*` 用后删除；`setupSearchEnv` 组装 store/settings/embedding/search。

## 数据流
`startMockUpstream(embedHandler)` 提供 `/v1/embeddings`（`state.fail` 时 500）→ 例句写入临时 `examples.json` → 查询 embedding 请求 mock → `ExampleSearch` 组合 BM25/向量/混合结果。

## 示例
```js
const hybrid = await search.search({ q: '船票 灯塔', mode: 'auto', limit: 10 });
assert.equal(hybrid.mode, 'hybrid'); assert.ok(hybrid.items[0].scores.vector !== undefined);
```

## 限制 / 备注
mock embedding 是词袋向量，只适合验证流程/排序逻辑（同义/语义相似不真实）；真实 bge-m3 检索由 `npm run smoke:real` 覆盖（31 条例句 + `mode=hybrid` 查询）。
