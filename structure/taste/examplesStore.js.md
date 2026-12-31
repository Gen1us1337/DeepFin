# src/taste/examplesStore.js

## 职责
全局例句库存储：`data/taste/examples.json`（记录 + 向量 + 元数据）。负责某书例句整体替换/删除、向量附加、缺失向量查询、对外视图（去向量）、统计；用 `KeyedLock('taste:examples')` 串行化所有写。不负责检索打分（见 `exampleSearch.js`）。

## 导出与签名
- `export function publicExample(ex) -> object` — 去掉 `vector`，附加 `hasVector`、`vectorDimensions`。
- `export class ExamplesStore`
  - `constructor({ filePath, lock, logger, now = () => new Date() })` — `_data` 延迟加载；`_ready` Promise。
  - `init() -> Promise<void>`（幂等）— `ensureDir`；读文件（损坏时备份为 `.corrupt-<ts>` 并 warn → 重建为空库）；结构校验 `{version:1, updatedAt, examples:[]}`，过滤无效记录（无 `id`/`text` 的条目丢弃）。
  - `list({ bookId, type, kind, includeSample=false, limit=50, offset=0 } = {}) -> { total, items: publicExample[] }` — 默认排除 `sample:true`；过滤 `bookId/type/kind`；按 `createdAt` 倒序、`id` 升序；分页；`items` 为公开视图。
  - `replaceForBook(bookId, docs, { sample = false } = {}) -> Promise<record[]>` — 锁内：删除该书全部旧例句，按 `docs`（`{kind,type,text,source,bookTitle?}`）新建记录：`{id:newId('ex',4), bookId, bookTitle: d.bookTitle||'', kind, type: d.type||'未分类', text, source: d.source||'', createdAt(同批同时间), sample, vector:null, embeddingModel:null}`；写盘；返回新增记录（含 id）。空 docs → 清空该书例句。
  - `removeForBook(bookId) -> Promise<number>` — 锁内删除该书例句并写盘（无删除则不写）；返回数量。
  - `attachVectors(entries) -> Promise<number>` — 锁内：`entries: [{id, vector:number[], embeddingModel}]`；仅更新存在且 `id` 匹配的记录（校验向量为非空有限数字数组）；写盘；返回实际更新条数。
  - `missingVectors({ bookId, model, includeSample=false } = {}) -> Promise<record[]>` — 返回缺向量或 `embeddingModel !== model`（当提供 model）的记录；默认跳过 sample。
  - `stats() -> Promise<{ total, real, sample, withVector, types:[{type,count}], kinds:[{kind,count}], embeddingModels:[{model,count}], updatedAt }>` — 按 type/kind/模型计数；`types` 按数量降序。
  - `all() -> Promise<record[]>` — 内部只读全部记录（含向量；调用方不得修改）。
  - `get file() -> string` — 数据文件路径（测试/文档用）。
  - 内部 `_persist()`（更新 `updatedAt` 并原子写）。

## 调用方式 / 参数 / 返回
```js
const store = new ExamplesStore({ filePath:'data/taste/examples.json', lock, logger });
await store.init();
const saved = await store.replaceForBook(bookId, docs);        // 分析后写例句（向量 null）
const emb = await embedding.embed(saved.map(e => e.text));
await store.attachVectors(saved.map((e, i) => ({ id: e.id, vector: emb.vectors[i], embeddingModel: emb.model })));
const { total, items } = await store.list({ bookId, includeSample: false });
```
被 `BookAnalyzer`、`ExampleSearch`、`DemoSeeder`、`routes.js`（`/taste/examples`、`/taste/examples/types`、`/taste/embed`、删除书籍时清理）使用；测试 `tests/retrieval.test.mjs`、`tests/pipeline.test.mjs`、`tests/api.test.mjs`。

## 依赖
`../core/atomic.js`（`atomicWriteFile`、`ensureDir`、`readJson`）、`../core/ids.js`（`newId`）；Node `fs/promises`（损坏备份 rename）、`path`。文件大小随例句与向量增长（每条向量 1024 维 float 数组约 10–20KB JSON 文本；数百条例句即数 MB，已接受）。

## 数据流
分析：`extractExamplesFromProfile` → `replaceForBook`（删除旧例句与旧向量）→ 可选 `embed` → `attachVectors` → 写 `examples.json`。检索：`all()` → `ExampleSearch` 过滤/打分。`/taste/embed`：`missingVectors` → `embedding.embed` → `attachVectors`。`sample:true` 记录只做示例展示（`includeSample=true`），不参与真实检索/向量补建。

## 示例
```js
await store.replaceForBook('b1', [{ kind:'style', type:'节奏', text:'新的例句文本，用来测试替换。', source:'第 1 章' }]);
await store.list({ bookId: 'b1' });   // { total:1, items:[{…, hasVector:false, vectorDimensions:0}] }
```

## 限制 / 备注
单文件 JSON，全部在内存中（`_data`）读写；记录不可按 id 更新文本（只能整体替换某书）；`list()` 的排序为倒序 `createdAt`（同一批例句 createdAt 相同则按 id 升序，id 含时间戳+随机段，顺序不严格等于抽取顺序）；`attachVectors` 不做模型一致性检查（调用方传当前模型）；`_data` 与磁盘在外部直接修改文件时不同步（单进程假设）；每次写全量文件（例句很多时写放大，本机规模可接受）。

---

## v0.2.0 阶段 2 增补（S3：sceneType 存储与过滤）
- 记录新增 'sceneType'（'replaceForBook' 写入：'normalizeSceneType(d.sceneType)'，缺省「其他」；旧记录无该字段时按「其他」处理）。
- 'list({bookId, type, kind, sceneType, includeSample, limit, offset})' 新增 'sceneType' 过滤；'publicExample' 不再额外处理 sceneType（原样返回）。
- 'stats()' 新增 'sceneTypes: [{sceneType, count}]'（按数量降序）。
- 文件结构/版本/锁定/去重语义不变；旧例句兼容。测试见 'tests/chapter-analysis-v2.test.mjs'（'/taste/examples?sceneType='、'/taste/examples/types.sceneTypes'）。
