# src/models/llm.js

## 职责
文本推理适配器（OpenAI 兼容 `/chat/completions`），默认指向官方 DeepSeek（设置 `textModel`）。提供非流式对话、JSON 输出（容错解析、上游不支持 `response_format` 时自动去掉重试）、SSE 流式对话、连通性测试与模型列表；把超时/网络/限流/鉴权/上游错误归一化为 `MODEL_*` 错误码，且不泄露密钥。

## 导出与签名
- `export class LLMAdapter`
  - `constructor({ settings, logger, fetchImpl = globalThis.fetch, sleepImpl = sleep })`
  - `isConfigured() -> boolean` — `baseUrl(https?)+apiKey+model` 齐全。
  - `ensureConfigured() -> cfg` — 未配置抛 `MODEL_NOT_CONFIGURED`(400, `details.setting='textModel.apiKey'`)；返回 `{provider,baseUrl,model,proModel,apiKey}`。
  - `async chat({ messages, model, temperature=0.2, maxTokens, responseFormat, timeoutMs=120000, retries=1, signal, label='文本模型' }) -> { content, reasoningContent, model, finishReason, usage:{promptTokens,completionTokens,totalTokens}, raw:{id,created}, latencyMs }`
    - POST `${baseUrl}/chat/completions`，body `{model, messages, stream:false, temperature, max_tokens?, response_format?:{type}}`；默认模型 `textModel.model`（flash）。
    - 仅重试可重试错误（`withRetry`）；若 JSON 模式收到 400 且上游消息提及 `response_format|json_object`，去掉 `response_format` 再试一次（保留原重试次数）。
    - 上游 2xx 但 `choices[0].message.content` 为空/非字符串 → `MODEL_BAD_RESPONSE`(502)。
  - `async chatJson(opts) -> { data, raw, model, finishReason, usage, latencyMs }` — 以 `response_format:'json_object'` 调 `chat`；用 `parseJsonLoose` 容错解析；失败/非对象 → `MODEL_BAD_RESPONSE`(502, `details.preview` 前 200 字)。`opts` 同 `chat`（`temperature` 默认 0.2）。
  - `async json(opts)` — `chatJson` 别名。
  - `async chatStream({ messages, model, temperature=0.2, maxTokens, responseFormat, timeoutMs=180000, retries=0, signal, onDelta, label='文本模型' }) -> { content, model, finishReason, usage, latencyMs }`
    - 请求 `stream:true`，`Accept: text/event-stream`；逐行解析 `data:`（忽略 `:` 注释）；`[DONE]` 结束；累积 `choices[0].delta.content` 并 `await onDelta(delta)`；收集 `finish_reason`/`model`/`usage`；SSE 中出现 `{error}` → `MODEL_UPSTREAM_ERROR`。
    - 非 2xx：读文本分类；若响应是 `application/json`（非 SSE）则解析 JSON：有 `error` → `MODEL_UPSTREAM_ERROR`，有 `choices[0].message.content` → 视作一次性完成（`onDelta` 一次）。
    - 超时/中止/读流异常 → `MODEL_TIMEOUT` / `MODEL_NETWORK_ERROR`；空内容 → `MODEL_BAD_RESPONSE`。`retries` 仅在尚未输出任何增量（`emitted=false`）时重试。
  - `async testConnection({ model } = {}) -> { ok:true, provider, model, latencyMs, reply, usage }` — 短对话（`max_tokens:16`，`temperature:0`，`retries:0`，20s 超时，用户消息“请只回复两个字符：OK”）；未配置/上游错误抛对应 `AppError`。
  - `async listModels() -> { models:[{id, ownedBy}], latencyMs }` — GET `${baseUrl}/models`（15s 超时，不重试）；兼容 `data[]` 或 `models[]`；异常结构 → `MODEL_BAD_RESPONSE`。
  - 内部：`_cfg()`、`_requireConfigured()`、`_headers(cfg, extra)`、`_buildBody(messages, {model,temperature,maxTokens,responseFormat,stream})`（messages 非空校验 → `VALIDATION_ERROR`）、`_chatOnce(...)`、`_streamOnce(...)`；模块函数 `notConfigured(cfg)`。

## 调用方式 / 参数 / 返回
```js
const llm = new LLMAdapter({ settings, logger });
if (!llm.isConfigured()) return res.status(400) /* MODEL_NOT_CONFIGURED */;
const { data } = await llm.chatJson({ messages, temperature: 0.2, maxTokens: 8192, timeoutMs: 180000, retries: 1 });
const { content } = await llm.chat({ messages: [{ role:'user', content:'你好' }] });
let out = ''; await llm.chatStream({ messages, onDelta: (d) => { out += d; } });
```

## 依赖
`../core/errors.js`、`../core/jsonUtil.js`（`parseJsonLoose`）、`./upstream.js`；`settings`（`SettingsStore`）。被 `app.js` 创建，`BookAnalyzer`、`GlobalTasteService`、`routes.js`（`/models/test`、`/models`）使用；测试 `tests/models.test.mjs` 用 mock 上游覆盖全部路径。

## 数据流
messages + 配置 → `_chatOnce`（`fetchText`）→ 解析 `choices[0].message.content` → 返回内容/用量；`chatJson` → `parseJsonLoose` → 对象。流式：`fetch` → ReadableStream reader → 逐行 `data:` 解析 → `onDelta` 回调 → 汇总返回。错误：上游状态/网络/超时 → `AppError`（脱敏 `details`）。

## 示例
```js
// JSON 模式，自动容错解析 ```json 围栏
const { data } = await llm.chatJson({ messages: [{ role:'user', content:'输出 JSON' }] });
// 模型服务连通测试
const t = await llm.testConnection(); // { ok:true, model:'deepseek-flash', reply:'OK', latencyMs, usage }
```

## 限制 / 备注
`temperature` 默认 0.2（分析管线传设置值）；`max_tokens` 若服务端上限更小会得到 `MODEL_BAD_REQUEST`（真实冒烟中 8192 被 `deepseek-flash` 接受）；`chatStream` 的 `retries` 默认 0（避免重复生成）；流式超时为整个流的总时长；不解析/返回 `reasoning_content` 到 content（单独字段返回）；`chatJson` 要求响应为对象/数组（`parseJsonLoose` 返回标量时 → `MODEL_BAD_RESPONSE`）。不记录 prompt/响应正文到日志。


## 里程碑 2 增补（思考型模型的 thinking 开关）

- `chat()` / `_chatOnce()` / `_buildBody()` 新增可选参数 `thinking`（默认 `undefined`，行为与里程碑 1 完全一致）：传 `thinking: false` 时请求体附加 `thinking: { type: 'disabled' }`，用于关闭 `deepseek-flash` 等思考型模型的 reasoning。
- 真实接口探测（2026-12 本机 .env.local）：`deepseek-flash` 默认返回 `reasoning_content` 且 `reasoning_tokens` 计入 `max_tokens`；`thinking:{type:'disabled'}` 被官方接口接受，reasoning 为 0、延迟明显下降（小请求约 0.4s vs 0.8s）。曾出现 06 一致性自检在 8192 预算下仍被超长 reasoning 耗尽导致 `content` 为空（502 `MODEL_BAD_RESPONSE`，约 60s）。修复：06/07/圣经更新/对话纯回复/口吻包装等**工具型调用**传 `thinking: false`（`max_tokens` 也保留 4096~8192 余量）；04 大纲、05 章节正文、08 续写/重写/扩写/润色等创作型调用保持默认思考模式以保留质量。
- 兼容回退：若上游对 `thinking` 参数返回 400（错误信息含 thinking），`chat()` 自动去掉该参数重试一次（日志 warn）；同时若带 `response_format` 的被 400 拒绝（response_format/json_object），保留 M1 的去掉 `response_format` 重试逻辑（重试时仍带原 thinking 选择）。
- `chatJson()` 通过 `...opts` 透传 `thinking`；流式 `chatStream` 未改动（不使用 thinking 参数）。
- 测试：`tests/models.test.mjs` 既有用例不受影响（未传 thinking）；`tests/creation.test.mjs` / `tests/projects-api.test.mjs` 的 mock 忽略请求体额外字段，全绿；真实冒烟见 `structures.md` 与 `tests/smoke/real-creative.mjs`。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0 重构）
- 新增导入 `resolveTaskModel`、`thinkingRequestParams/THINKING_BODY_KEYS/THINKING_LEVELS`；导出 `normalizeThinkingValue(v) -> 'auto'|'off'|'low'|'high'|'max'`（false→off、true→auto、字符串透传）。
- `_resolveRequest({taskId, override, model, thinking, channel}) -> {cfg, thinking, taskId, source, channelId}`：显式草稿 channel（设置页测试）→ 用 channel cfg；否则按 `taskId || 'chapter.write'` 调 `resolveTaskModel(settings, task, override)`（无 taskId 且传 model 时作为 override.model）；thinking 参数可覆盖。
- `_requireResolved(req)` 校验 baseUrl/apiKey/model；`isConfigured(taskId='chapter.write', override=null)`；`ensureConfigured(taskId='chapter.write', override=null) -> cfg`。
- `_buildBody(messages, {model,temperature,maxTokens,responseFormat,stream,thinkingParams})` 使用 `thinkingRequestParams(provider, level)` 合并参数（auto 不传）；`_chatOnce(cfg, {..., thinkingParams, model})`。
- `_chatResolved(req, opts)`：`withRetry` + 参数回退循环（最多 3 轮）：response_format 被拒 → 去 format 重试；思考参数被 400/422 拒绝且错误文本匹配 reasoning/thinking/enable_thinking/unknown/unsupported → 剥掉全部思考参数再试一次并 warn（`_looksLikeUnknownThinkingParam`）。
- `chat(opts)` 新增/保留参数 `taskId`、`override`、`thinking`（兼容 false/字符串）并返回新增 `taskId/channelId/thinking/reasoningContent`；`chatJson` 透传同样字段；`chatStream/_streamOnce` 同样按 taskId/override 解析并带思考参数（无参数回退重试）。
- `testConnection({model, channel, override, taskId})` / `listModels({channel})` 支持草稿通道（listModels 草稿无模型时用占位模型名，仅 GET /models）；其余错误码/解析/流式逻辑不变。
### 兼容/限制
- 无 taskId 的旧调用按 chapter.write 任务解析（旧测试 env 迁移后仍指向原模型/Key）；旧的直接字段 `_cfg()` 仅诊断/兼容保留；DeepSeek 官方映射见 docs/MODELS.md §3。

