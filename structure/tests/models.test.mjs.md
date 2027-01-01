# tests/models.test.mjs

## 职责 / 覆盖范围
模型适配层测试（7 个用例，全部使用本地 mock 上游 `startMockUpstream`，不连外网）：
- `LLMAdapter`：未配置 `MODEL_NOT_CONFIGURED`；`chat` 请求格式/响应解析/用量/鉴权头；`chatJson` 对代码围栏 JSON 的容错、`response_format` 传递、上游不支持时自动去参数重试、非 JSON/空内容 `MODEL_BAD_RESPONSE`；错误归一化（401→AUTH、429→RATE_LIMITED、400→BAD_REQUEST、500 重试 1 次后成功、60ms 超时→TIMEOUT、连接拒绝→NETWORK、脱敏不含密钥）；`chatStream` SSE 增量/完成/JSON 非 SSE 回退/401/流内 error 事件；`listModels`/`testConnection`。
- `EmbeddingAdapter`：分批（batchSize 2）、乱序 index 按 index 归位、维度不一致 `MODEL_BAD_RESPONSE`、鉴权头、`provider='local'` 与缺 key → `EMBEDDING_NOT_CONFIGURED`、空数组、空串校验、`testConnection`。
- `ImageAdapter`：b64_json 与 URL 下载保存本地（PNG 字节一致）、`image_size`/`X-Enable-Watermark: 0`/`negative_prompt`/`seed`/`batch_size` 请求体校验、备用模型回退与 `fallbackUsed`、坏数据/400 失败、参数校验、`listModels`/`testConnection`（仅列模型不发图）、未配置错误。

## 关键断言
- `req.headers.authorization === 'Bearer test-llm-key-123456'`（假 key）；错误信息/详情不包含该值。
- `chatBody` / SSE 帧解析结果：`deltas=['你','好','呀']`、`content='你好呀'`、`finishReason='stop'`、`usage.total_tokens=6`。
- 生成文件 `data/images`（临时目录下）内容等于 1×1 PNG 夹具字节；文件名 `.png`。
- 回退仅对可回退错误：主模型 400 + 备用 200 → `fallbackUsed:true`、`requestedModel:'image-main'`、`model:'image-fallback'`。

## 调用方式 / 依赖
`node --test tests/models.test.mjs`；依赖 `./helpers.mjs`（`startMockUpstream`、`modelEnv`、`chatBody`、`mockEmbeddingVector`、`makeTempDir`、`silentLogger`、`sleep`）、`../src/models/{llm,embedding,image,upstream}.js`、`../src/config/settings.js`。每个用例建临时目录并在 finally 关闭 mock/清理。

## 数据流
测试构造 `SettingsStore`（env 指向 `127.0.0.1:<随机端口>/v1`）→ 适配器 → mock 上游按请求内容返回脚本化响应或 SSE/延迟 → 断言返回对象/错误码/落盘文件。

## 示例
```js
const upstream = await startMockUpstream(async (rec) => ({ status: 200, body: chatBody('OK', { model: rec.body.model }) }));
const settings = await makeSettings(dir, modelEnv(upstream));
const llm = new LLMAdapter({ settings, logger: silentLogger });
await llm.testConnection(); // { ok:true, model:'deepseek-flash', reply:'OK', … }
```

## 限制 / 备注
mock 上游不验证真实 OpenAI 兼容性细节（字段/流格式按 DeepSeek/OpenAI 文档编写）；真实连通性由 `tests/smoke/real-api.mjs` 验证（文本与 embedding；画图仅未真实调用）。超时/重试测试用真实短定时器（400ms 退避），总耗时约 1s。

## v0.2.1 增补
- 既有 `LLMAdapter.chatStream…testConnection` 用例断言：`tc.thinking==='off'`、请求体 `max_tokens===64`、`reasoning_effort==='none'`（旧 16/无思考参数）。
- 新增用例「v0.2.1 LLMAdapter.testConnection：关闭思考 + max_tokens 64；空内容/长度截断自动重试一次；非固定回复；非思考型通道剥离思考参数后成功；鉴权错误不重试」：
  1. DeepSeek 官方（mock）：首次空 content + finish=length + usage reasoning_tokens=64 → 300ms 后自动重试成功；返回非固定串“可以连通（非 OK 固定串）”，`reply` 原样（非“OK”也成功）、`thinking:'off'`、`finishReason:'stop'`；2 次请求均 `max_tokens=64`、`reasoning_effort='none'`、消息为「请只回复两个字符：OK」。
  2. 非思考型自定义通道：请求只要带 `reasoning_effort`/`enable_thinking` 就返回通用 400（错误文本不含 reasoning 关键字，验证 `lenientThinkingStrip`）→ 剥离参数后第 2 次成功；首请求 `reasoning_effort='none'`，次请求无思考参数；`reply='连上了'`。
  3. 401：直接 `MODEL_AUTH_FAILED`，仅 1 次请求不重试。

## v0.5.0 增补
- 旧 max_tokens 断言更新：chat 测试（env provider=deepseek）期望 393216；新增「官方 DeepSeek 生成请求 max_tokens 自动 393216（chat/chatJson/chatStream），testConnection 仍 64；非 deepseek.com/custom 供应商保持原值」用例（纯函数 + fetchImpl mock）。testConnection 64 与推理参数断言保持。

