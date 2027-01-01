# tests/smoke/real-token-saving.mjs

## 职责
v0.3.0 省 Token 专项的真实 API 小成本冒烟（手动运行，不属于 `npm test`）：在 `dist/data` 的**临时副本**上验证机械拆章/4 章一批真实抽取/usage 缓存字段/费用估算/立即总评。绝不修改用户原 `dist/data`，不打印密钥；结果只写 `tests/smoke/last-token-saving-result.json`（gitignore）。运行：`node tests/smoke/real-token-saving.mjs`。

## 流程（脚本行为）
1. 读取根 `.env.local`（LLM_*/EMBEDDING_*，只打印模型名与主机）；把 `dist/data` 复制到 `tests/.tmp/verify-token-saving-<随机>/data`；用 `createApp({dataDir:副本})` 起临时服务（随机端口 127.0.0.1）。
2. PUT 副本设置：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`、`concurrency:1`、`slimContext/lenientQuoteDegrade=true`、`styleFit=false`；`taskModels['taste.map']={thinking:'off'}`、`taste.reduce={thinking:'low'}`（不改通道/模型）；校验 `GET /api/v1/pricing` 官方 DeepSeek flash eligible。
3. 对 272 章书（`b_mybtm5dr_3006d504ca`）index `[3,4,5,7]`（4 个相邻短章，合计 8897 字 ≤ 9000）POST `/chapters/analyze`：期望恰好 1 次 map 文本调用、请求体 `reasoning_effort='none'`、4 章各自 `batchWith`=同批其余 3 章（如 index 3 → [4,5,7]）/`attempts=1`/done、引文逐字来自本章、usage 含缓存字段、会话 batchesCount≥1/rollingSummary 非空。
4. POST `/summarize {updateGlobal:false}`（基于副本已有 272 条章节记录）：期望 1–2 次 reduce 文本调用成功（失败会走既有兜底/重试），档案四层非空、S2=10 维、S6≥1、S1 指标存在、`profileStale=false`、usage.costEstimate 存在；校验 4 章引文仍逐字。
5. 对比旧逐章样本（约 5,035 输入 / 2,546 输出 tokens 每次调用），记录每章 tokens 与节省百分比、调用次数、embedding 次数、任务费用估算；结果 JSON 含脱敏 steps/usage/会话摘要。
6. 硬上限：文本调用 6 次（fetch 计数，超出即中止）；finally 关闭 app 并删除临时副本。

## 依赖
`src/app.js`、`src/config/env.js`（parseEnvText）、`src/core/logger.js`、`src/taste/validate.js`（stripWhitespace）；通过 HTTP 调本地应用 API；依赖副本内 `settings.json` 的官方 DeepSeek/SiliconFlow 通道配置。`npm.cmd test` 不包含 smoke 文件。

## 注意
- 真实调用会花少量费用（以官方计费为准）；脚本不记录/不输出密钥或正文。
- 选章依据副本现有数据：4 章合计 8897 字恰好落在默认 9000 字一批内；换书/换数据后需调整 `TARGET_INDEXES` 或 `maxChars`。
- 副本内旧配置迁移后 `taste.map` 本应自动 off，脚本仍显式 PUT，确保运行参数明确。
