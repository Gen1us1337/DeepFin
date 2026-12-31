# src/models/embedding.js

## 职责
Embedding 适配器（OpenAI 兼容 `/embeddings`），默认硅基流动 `BAAI/bge-m3`；支持自定义提供方；`provider='local'` 或配置不完整时不可用（抛 `EMBEDDING_NOT_CONFIGURED`，由检索层回退 BM25）。批量请求、按 index 排序、校验条数与维度、超时重试与连通性测试。

## 导出与签名
- `export const EMBEDDING_MAX_INPUT_CHARS = 2000` — 单条文本送入前压缩空白并截断到 2000 字符。
- `export class EmbeddingAdapter`
  - `constructor({ settings, logger, fetchImpl = globalThis.fetch })`
  - `getConfig() -> { provider, baseUrl, model, configured }`（不含 apiKey）。
  - `isConfigured() -> boolean` — `provider !== 'local'` 且 baseUrl(https?)/apiKey/model 齐全。
  - `ensureConfigured() -> cfg` — 否则抛 `EMBEDDING_NOT_CONFIGURED`(400, `details:{setting:'embedding.apiKey', provider}`)。
  - `async embed(texts, { model, timeoutMs=60000, retries=1, batchSize=32, signal } = {}) -> { vectors:number[][], model, dimensions, provider, batches }`
    - 校验 `texts` 为字符串数组（否则 `VALIDATION_ERROR`）；空数组 → `{vectors:[], model, dimensions:0, provider, batches:0}`；清洗后任一条为空 → `VALIDATION_ERROR`。
    - 按 `batchSize`（1–256）分批 POST `${baseUrl}/embeddings`，body `{model, input: batch}`；每批 `withRetry`；按 `index` 排序；`data.length !== inputs.length` 或向量非有限数字数组 → `MODEL_BAD_RESPONSE`(502)；跨批维度不一致 → `MODEL_BAD_RESPONSE`（“维度不一致”）。
    - 返回最后一次响应里的 `model`（无则请求模型）与 `dimensions`。
  - `async testConnection({ timeoutMs = 20000 } = {}) -> { ok:true, provider, model, dimensions, latencyMs }` — 对 `['DeepFin 连接测试']` 生成向量（`retries:0`）。
  - 内部：`_cfg()`、`_requireConfigured()`、`_embedBatch(cfg, inputs, model, {timeoutMs, signal})`（用 `fetchText` + `parseUpstreamJson`，label 'Embedding 服务'）；模块函数 `notConfigured(cfg)`、`sanitizeInput(text)`。

## 调用方式 / 参数 / 返回
```js
const emb = new EmbeddingAdapter({ settings, logger });
const { vectors, dimensions, model } = await emb.embed(['例句一', '例句二'], { batchSize: 32 });
const t = await emb.testConnection();
```
由 `BookAnalyzer`（例句向量化）、`ExampleSearch`（查询向量）、`routes.js`（`/taste/embed`、`/models/test`）使用；`tests/models.test.mjs`、`tests/retrieval.test.mjs` 覆盖。

## 依赖
`../core/errors.js`、`./upstream.js`（`fetchText`、`joinUrl`、`withRetry`、`parseUpstreamJson`）；`settings`。无第三方依赖。

## 数据流
文本数组 → 空白压缩/截断（≤2000 字）→ 分批 → HTTP `/embeddings` → 按 index 归位 → 校验维度 → 返回向量数组（顺序与输入一致）。失败抛 `AppError`（不写入任何缓存；调用方决定回退/报错）。

## 示例
```js
try { await emb.embed(['x']); }
catch (e) { if (e.code === 'EMBEDDING_NOT_CONFIGURED') { /* 改用本地 BM25 */ } }
```

## 限制 / 备注
`provider='local'` 时所有 `embed/testConnection/ensureConfigured` 均抛 `EMBEDDING_NOT_CONFIGURED`（不在这里实现本地向量）；对输入不做分词，只截断前 2000 字符；请求体不含 `encoding_format`（依赖服务端默认 float 数组）；若服务端默认返回 base64 向量会解析失败（`MODEL_BAD_RESPONSE`）；每批独立重试（最多 `retries` 次）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 构造依赖不变；新增内部 `_resolve({channel, override, model, taskId='embedding'})`、`_valid(c)`、`_requireConfigured(opts)`（能力/通道/模型/未配置错误保留，不把 MODEL_CAPABILITY_MISMATCH 等吞成 EMBEDDING_NOT_CONFIGURED）。
- `isConfigured(taskId='embedding', override=null) -> boolean`；`getConfig(taskId='embedding', override=null) -> {provider,baseUrl,model,configured,channelId}`（无法解析返回 configured:false）。
- `ensureConfigured({channel?,override?,taskId?} = {}) -> cfg`；`embed(texts, {model, channel, override, taskId='embedding', timeoutMs=60000, retries=1, batchSize=32, signal}) -> {vectors, model, dimensions, provider, channelId, batches}`（`model` 参数仍可临时覆盖请求体模型名，用于旧测试/兼容；任务路由走 resolver）。
- `testConnection({timeoutMs=20000, channel, model, override})` 支持未保存通道草稿；未配置/错误语义不变；错误文案指向 设置 → 模型与思考。
### 依赖
- 新增 `./modelResolver.js`（resolveTaskModel）；输出多 `channelId` 字段。

---

## v0.2.0 阶段 2 增补（usage 聚合）
- 'embed()' 改为在批循环中累加各批响应 'usage'（'prompt_tokens'/'promptTokens'、'total_tokens'/'totalTokens'），返回对象新增 'usage: { promptTokens, totalTokens }'（无 usage 的兼容服务为 0）；空输入返回无 usage 字段（旧行为），调用方以 'Number(emb.usage?.promptTokens) || 0' 兼容。
- 向量、批次、重试、维度校验逻辑不变；analyzer 用 'emb.batches' 计 'usage.embeddingCalls'、'emb.usage.promptTokens' 计 'usage.embeddingTokens'。
