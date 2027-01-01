# tests/model-channels.test.mjs

## 职责
v0.2.0 阶段 1 自动化测试（5 个 `node:test` 用例，全 mock 上游，不发真实请求）：覆盖旧设置迁移、通道 CRUD 与 Key 语义、任务能力强校验、主题保存读取、LLM/Image/Embedding 按任务路由、思考强度映射与不支持参数剥离、本次 override 生效且不落盘、新通道测试/拉取模型/模型目录 API。

## 用例结构
1. **迁移**：`SettingsStore` env 含 text/image/embedding 同 Key 媒体配置 → `channels` 2 条（`ch_text` + 合并的 `ch_siliconflow`）；模型能力/Key 保留；公开视图不含明文/仅掩码；默认任务全部 auto；`image.generate.fallbackModel` 继承旧 `imageModel.fallbackModel`；`inferModelCapabilities` 断言。
2. **通道 CRUD/Key/能力/主题**：`update({channels})` 新增 2 通道；掩码；`__KEEP__`/省略/空串/新值；重启后持久化；`taskModels` 文本→image、生图→text、向量→image、备用→text 均 `MODEL_CAPABILITY_MISMATCH`；非文本任务 thinking 非 auto → `VALIDATION_ERROR`；有效分配；删除仍被任务引用的通道 → `MODEL_CHANNEL_NOT_FOUND`；主题 dark/light/system 保存读取、非法值拒绝。
3. **任务路由/思考/override**：`startMockUpstream` 记录 chat 请求；5 个通道（deepseek 主/备、openai、openrouter、custom）；代表任务 `outline/chapter.write/chapter.revise/consistency/art.scene/persona.wrap/chat.reply/bible.update/characters.extract` 断言 `model`、`Authorization`、`reasoning_effort`/`reasoning.effort`；custom 上游 400 `unknown parameter: reasoning_effort` 时剥离重试一次；override 改模型/思考/仅 model/仅 thinking；能力不匹配/通道/模型/任务不存在错误码；override 后 `taskModels` 未变；旧 `thinking:false` 等价 off；`resolveTaskModel`/`listCapabilityModels`/`thinkingRequestParams`。
4. **Image/Embedding 路由**：主模型 `img-a` 400 → 备用 `img-b` 成功（`fallbackUsed:true`）；override 切 `ch_img2/img-c` 直接成功不沿用旧备用；override 选文本模型 → `MODEL_CAPABILITY_MISMATCH`；改任务为无备用只请求一次；embedding 走 `ch_img/emb-a`；override 选 image 模型 → 能力不匹配；override 不落盘。
5. **API**：`startTestApp + mock upstream`；`GET /model-catalog` 15 任务/5 档位/预设；PUT channels Key 掩码；`POST /channels/fetch-models` 返回模型+推断能力；`POST /channels/test` 一次测试 text/image/embedding 三项（画图只列模型不生图，embedding 维度 12）；草稿通道 `__KEEP__` 与缺 Key（400 `MODEL_NOT_CONFIGURED`）；theme 读写与非法 400。

## 调用方式 / 依赖
- 运行：`node --test --test-concurrency=1 tests/model-channels.test.mjs`（包含在 `npm test`）。
- 依赖：`tests/helpers.mjs`（`makeTempDir`/`silentLogger`/`startMockUpstream`/`startTestApp`/`chatBody`/`mockEmbeddingVector`）、`src/config/settings.js`、`src/models/{llm,embedding,image,modelResolver,taskCatalog}.js`。无真实网络、无密钥。

## 数据流
测试内启动临时 mock HTTP 上游（`/v1/chat/completions`、`/v1/embeddings`、`/v1/images/generations`、`/v1/models`）→ 构造 SettingsStore 或临时 app → 断言上游收到的请求体/头、设置公开视图与错误码；全部临时目录 finally 清理。

## 限制 / 备注
- 测试用假 Key（`sk-*` 字符串）仅用于断言透传与脱敏，不是真实密钥。
- 不测试真实第三方接口行为；真实 DeepSeek 探测见 `docs/MODELS.md §3`（不入自动化）。
- 新任务/新能力/新 provider 方言变更时需同步扩展本测试与 `docs/MODELS.md`。

---

## v0.2.0 阶段 2 增补
- 模型目录任务数断言由 15 改为 16，并断言存在 'style.fit'（capability text）；其余通过。

## v0.2.1 增补
- API 用例末尾（主题读写前）新增：`POST /api/v1/models/test {kind:'text'}` 返回 200/ok=true，并在上游请求中断言该请求与设置页通道测试同实现——`max_tokens===64`、`reasoning_effort==='none'`（custom provider thinking off 映射）。
- `/channels/test` 的 mock 上游不校验新思考参数；实测 `testConnection` 发送关闭思考参数后 mock 返回 OK，原有 text/image/embedding 三项测试与草稿 `__KEEP__`/缺 Key 断言不变。

## v0.3.0 增补
- 默认任务模型断言改为 taste.map.thinking='off'，其余任务仍 'auto'；通道/任务滑条/迁移其余用例不变。
