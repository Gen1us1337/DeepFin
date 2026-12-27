# src/models/upstream.js

## 职责
模型上游 HTTP 调用的共用基础：URL 拼接、带超时的文本请求、HTTP 状态码 → `AppError` 归一化、密钥脱敏、重试退避、JSON 解析。供 LLM/Embedding/Image 适配器复用。

## 导出与签名
- `export function joinUrl(baseUrl, pathname) -> string` — 去重首尾斜杠拼接。
- `export function sanitizeUpstreamText(text, { apiKey = '', max = 300 } = {}) -> string` — 压缩空白、把 `apiKey`（长度 ≥4）替换为 `***`、截断到 `max` 并加 `…`。
- `export function classifyHttpStatus(status, text, { apiKey = '', label = '模型服务' } = {}) -> AppError`
  - 401/403 → `MODEL_AUTH_FAILED`(502)；429 → `MODEL_RATE_LIMITED`(429)；400/404/422 → `MODEL_BAD_REQUEST`(400)；≥500 → `MODEL_UPSTREAM_ERROR`(502)；其它 → `MODEL_UPSTREAM_ERROR`(502)。`details:{upstreamStatus, upstreamMessage}`（已脱敏截断）。
- `export function isRetryableError(err) -> boolean` — `MODEL_RATE_LIMITED`、`MODEL_TIMEOUT`、`MODEL_NETWORK_ERROR`、`MODEL_UPSTREAM_ERROR`。
- `export function sleep(ms) -> Promise<void>`
- `export async function fetchText(fetchImpl, url, { method='GET', headers={}, body, timeoutMs=60000, signal, apiKey='', label='模型服务' } = {}) -> { status, ok:true, headers, text, latencyMs }`
  - 用 `AbortController` + 定时器（`unref`）；与外部 `signal` 组合（`AbortSignal.any`）；`fetch` 抛错：超时 → `MODEL_TIMEOUT`(504)，外部中止/AbortError → `MODEL_TIMEOUT`（aborted），其它 → `MODEL_NETWORK_ERROR`(502, `details.cause` = `err.cause.code||err.code||err.name`）；读响应体失败按超时/网络错误归类；非 2xx → `classifyHttpStatus`。返回文本响应（JSON 由调用方 `parseUpstreamJson` 解析）。
- `export async function withRetry(fn, { retries = 1, baseDelayMs = 300, onRetry } = {}) -> any` — 最多重试 `retries` 次；仅 `isRetryableError` 重试；退避 `baseDelayMs * attempt`；`onRetry(err, attempt)` 回调。
- `export function parseUpstreamJson(text, { apiKey = '', label = '模型服务' } = {}) -> any` — `JSON.parse` 失败 → `MODEL_BAD_RESPONSE`(502, `details.preview` 脱敏前 200 字)。

## 调用方式 / 参数 / 返回
```js
const res = await fetchText(fetch, url, { method:'POST', headers, body: JSON.stringify(payload), timeoutMs: 120000, apiKey: cfg.apiKey, label:'文本模型' });
const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label:'文本模型' });
```
所有 `AppError` 的 message 与 details 不包含密钥原文（脱敏/截断）。

## 依赖
`../core/errors.js`；Node 全局 `fetch`、`AbortController`、`AbortSignal`、`setTimeout`。被 `llm.js`、`embedding.js`、`image.js` 使用；`tests/models.test.mjs` 经适配器覆盖超时、重试、错误码、脱敏。

## 数据流
适配器组装 URL/头/体 → `fetchText`（超时/网络/状态归一化，返回文本）→ `parseUpstreamJson` → 适配器校验结构。错误以 `AppError` 向上抛；任务层只记录 code。

## 示例
```js
await withRetry(() => fetchText(fetch, url, { method:'GET', headers, timeoutMs: 15000, apiKey }), { retries: 1 });
```

## 限制 / 备注
仅 `fetchText` 读完整响应体后才返回（流式在 `llm.js` 自行处理）；重试不判断 `Retry-After`；超时覆盖连接+读取响应体（`fetchText` 的定时器在 finally 清除）；`classifyHttpStatus` 把 404 归为 `MODEL_BAD_REQUEST`（模型不存在等参数问题）。
