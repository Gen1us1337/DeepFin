# src/models/image.js

## 职责
画图适配器（OpenAI 兼容 `/images/generations`，默认硅基流动）：生成请求带 `image_size` 与 `X-Enable-Watermark: 0`；处理 `b64_json` 或下载 URL 并把图片保存到 `data/images/`；主模型失败按条件用备用模型重试一次；提供零成本连通性测试（只列模型，不发图）。本里程碑只交付适配器与测试，不接创作台/API 生成端点。

## 导出与签名
- `export function sniffImageMime(buf) -> 'image/png'|'image/jpeg'|'image/webp'|'image/gif'|null` — 根据文件头识别。
- `export class ImageAdapter`
  - `constructor({ settings, imagesDir, logger, fetchImpl = globalThis.fetch, maxBytes = 25MB })`
  - `isConfigured() -> boolean`；`_requireConfigured()`（未配置 `MODEL_NOT_CONFIGURED` 400，`details.setting='imageModel.apiKey'`，`provider='siliconflow'`）。
  - `async generate({ prompt, negativePrompt, size='1024x1024', seed, model, n=1, timeoutMs=120000, signal } = {}) -> { images:[{ fileName, absolutePath, bytes, mime, size, model, seed }], requestedModel, model, fallbackUsed, latencyMs }`
    - 校验：prompt trim 非空且 ≤4000 字；`size` 匹配 `^\d{2,5}x\d{2,5}$`；`n` 1–4 整数；`seed` 若提供必须整数；否则 `VALIDATION_ERROR`。
    - 模型顺序：`[model || imageModel.model, imageModel.fallbackModel（若不同且非空）]`。逐个尝试 `_generateOnce`；仅对 `_shouldFallback` 的错误（`MODEL_BAD_REQUEST / MODEL_TIMEOUT / MODEL_NETWORK_ERROR / MODEL_UPSTREAM_ERROR / MODEL_RATE_LIMITED / MODEL_BAD_RESPONSE`）换下一个模型；最终失败时把 `{model, modelsTried}` 写入 `details`；成功用备用模型时 `fallbackUsed:true` 并 warn。
    - `_generateOnce(cfg, model, {...})`：POST `${baseUrl}/images/generations`，头 `Authorization: Bearer`、`X-Enable-Watermark: 0`、`Accept: application/json`；body `{model, prompt, image_size:size, batch_size:n, negative_prompt?, seed?}`；解析 `data[]`：优先 `b64_json`（base64 解码、≤maxBytes、嗅探 MIME），否则 `url` → `_downloadImage`（GET，≤60s，重试 1 次，校验状态与大小；MIME 以嗅探优先，其次响应 `Content-Type`）；两者都无 → `MODEL_BAD_RESPONSE`；无法识别图片 → `MODEL_BAD_RESPONSE`；写入 `data/images/img_<ts36>_<8hex>.<ext>`（`ensureDir` + `atomicWriteFile`）；返回 `{images, model, usage, latencyMs}`。
  - `async listModels() -> { models:[{id, ownedBy}], latencyMs }` — GET `${baseUrl}/models`（15s 超时，不重试）。
  - `async testConnection({ model } = {}) -> object` — 校验配置后只调 `listModels()`，不发图；成功返回 `{ ok:true, provider, model, modelAvailable, fallbackModel, fallbackAvailable, latencyMs, checked:'models', note:'仅验证接口连通、密钥与模型列表（未生成图片，不产生画图费用）' }`；上游返回 400/结构异常时返回 `{ ok:false, checked:'models', message:'接口已连通但未能读取模型列表…' }`（HTTP 200）；认证/网络等错误照常抛出。
  - 内部：`_cfg()`、`_headers(cfg)`、`_downloadImage(url, cfg, {timeoutMs, signal})`、`_shouldFallback(err)`；模块常量 `SIZE_RE`、`MAX_IMAGE_BYTES`、`EXT_BY_MIME`；`notConfigured(cfg)`。

## 调用方式 / 参数 / 返回
```js
const image = new ImageAdapter({ settings, imagesDir: 'data/images', logger });
const r = await image.generate({ prompt: '雾港邮局，冷色插画', size: '1024x1536', seed: 99 });
// r.images[0] = { fileName:'img_….png', absolutePath:'…/data/images/img_….png', bytes, mime:'image/png', size, model, seed }
const t = await image.testConnection();  // 只列模型，不生成图片
```
由 `app.js` 创建；`routes.js` 的 `/models/test` 与 `/models`（kind=image）调用 `testConnection/listModels`；`generate` 尚未接 API（后续人物图鉴使用）；测试 `tests/models.test.mjs`。

## 依赖
Node `path`；`../core/errors.js`、`../core/atomic.js`、`../core/ids.js`、`./upstream.js`；`settings`。写入目录 `data/images/`。

## 数据流
prompt/参数 → `_generateOnce` → `/images/generations` → `data[0].b64_json` 或 `url` 下载 → Buffer → `sniffImageMime` → 写 `data/images/<随机文件名>` → 返回本地文件信息。失败按可回退错误换备用模型一次；不回退认证错误（同 key）。

## 示例
```js
try { const r = await image.generate({ prompt: '一只在雾港写信的猫' }); console.log(r.images[0].fileName); }
catch (e) { if (e.code === 'MODEL_NOT_CONFIGURED') { /* 去设置填 Key */ } }
```

## 限制 / 备注
- 请求字段使用硅基流动的 `image_size` / `batch_size` / `negative_prompt` / `seed`；不兼容只接受 OpenAI `size` 字段的端点。
- `testConnection` 在 `/models` 不支持时返回 `ok:false`（HTTP 200），不代表图片生成能力已验证；真实生成需用户显式触发（后续里程碑）。
- 从 URL 下载时携带无认证 GET；若图片 URL 需要鉴权会失败；不校验像素尺寸/内容安全；`maxBytes` 默认 25MB；生成张数 `n` 最多 4；`seed` 由上游决定是否支持；不删除/清理旧图片。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 新增 `cfgFromChannel(channel, modelOverride)`、`_resolve({taskId='image.generate', override, channel, model}) -> {cfg, fallbackModel, taskId}`、`ensureConfigured(opts) -> req`。
- `isConfigured(taskId='image.generate', override=null)`；`_requireConfigured(opts)`（错误 details 保留旧 setting `imageModel.apiKey`，附 taskId；文案指向模型与思考）。
- `generate({prompt, negativePrompt, size, seed, model, n, timeoutMs, signal, taskId='image.generate', override, channel})`：模型顺序 = 请求模型（显式 model 或解析模型）+ 解析出的 fallbackModel（仅非草稿 channel 且不同）；临时 override 切通道时 resolver 不返回旧任务备用；返回结构不变（images/requestedModel/model/fallbackUsed/latencyMs）。
- `listModels({channel, override, taskId='image.generate'})` 与 `testConnection({model, channel, override})` 支持未保存草稿通道；testConnection 仍只列模型不生成图片。
### 依赖
- 新增 `./modelResolver.js`；行为兼容旧 `imageModel` 字段（通过迁移通道/默认任务）。

