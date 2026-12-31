# src/models/modelResolver.js

## 职责
统一解析“某个任务本次实际使用哪个通道/模型/思考强度/备用模型”：按能力匹配、支持仅本次的 `override`（不落盘）、对未分配任务自动兜底首个可用通道/模型，并抛出清晰错误码（任务/通道/模型不存在、能力不匹配、未配置）。

## 导出与签名
- `resolveFromEffective(effective, taskId, override=null) -> Resolved`
  - `Resolved = { taskId, capability, channel, channelId, model, thinking, fallbackModel, fallbackEntry, source:'override'|'task'|'auto', modelEntry }`
  - `effective`：`settings.getEffective()` 结果（含迁移后 `channels` 与完整 `taskModels`）。
  - `override`：`{channelId?, model?, thinking?}` 或 null；其他键抛 `VALIDATION_ERROR`。
  - 解析优先级：
    1. 有 `override.channelId` / `override.model`：`channelId+model` 直接校验；仅 `channelId` 选该通道首个有能力的模型；仅 `model` 在所有通道中查找（优先任务通道），要求具备任务能力。
    2. 否则若 `taskModels[taskId].channelId/model` 显式分配：两者必须齐全；校验通道/模型/能力。
    3. 否则自动：按 `channels` 顺序找首个具备任务能力的模型；没有则抛 `MODEL_NOT_CONFIGURED`（text/image）或 `EMBEDDING_NOT_CONFIGURED`（embedding）。
  - 思考强度：`override.thinking` → `taskModels.thinking` → `'auto'`；非文本任务只允许 auto，否则 `VALIDATION_ERROR`。
  - 备用模型：仅 `image.generate` 且当前仍用任务通道时取 `taskModels.fallbackModel`，须为同通道 image 模型；缺失/能力不符分别 `MODEL_NOT_FOUND` / `MODEL_CAPABILITY_MISMATCH`；临时 override 切换通道时不沿用旧备用。
- `resolveTaskModel(settings, taskId, override=null) -> Resolved` — 从 SettingsStore 取 effective 后调用 `resolveFromEffective`。
- `listCapabilityModels(effective, capability) -> Array<{channelId,channelName,provider,model,thinking}>` — 供 UI 列出某能力全部可选模型（能力判断与 resolver 一致）。

## 调用方式 / 参数 / 返回
```js
const r = resolveTaskModel(settings, 'outline', { channelId: 'ch_alt', model: 'alt-text', thinking: 'low' });
// r = { channel, channelId:'ch_alt', model:'alt-text', thinking:'low', source:'override', fallbackModel:null, ... }
```
由 `LLMAdapter._resolveRequest`、`EmbeddingAdapter._resolve`、`ImageAdapter._resolve` 调用；测试 `tests/model-channels.test.mjs` 直接调用。

## 依赖
`../core/errors.js`、`./taskCatalog.js`（TASK_BY_ID/THINKING_LEVELS/taskCapability）。不直接读文件/网络。

## 数据流
`settings.getEffective()`（已迁移 channels） + taskId + override → 校验/查找 → 返回通道对象（含明文 apiKey，仅供适配器内部使用；禁止写入响应/日志）。

## 示例
```js
// 任务未分配且无 override：自动选第一个具备能力的模型
try { resolveTaskModel(settings, 'image.generate'); }
catch (e) { if (e.code === 'MODEL_NOT_CONFIGURED') console.log(e.message); /* 引导到 设置 → 模型与思考 */ }
```

## 限制 / 备注
- 模型 id 相同但分属多个通道时，仅 `override.model` 解析优先任务通道，否则取通道顺序第一个；精确指定请同时给 `channelId`。
- 解析结果包含明文 `channel.apiKey`，只在服务端适配器内使用，不得直接返回客户端或打日志。
- 显式分配失效时不会静默回退到其他通道（保证用户可感知，错误信息指导重新分配）；只有完全未分配（自动）才兜底。
