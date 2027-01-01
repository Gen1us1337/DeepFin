# tests/smoke/real-bigbook.mjs

## 职责
v0.3.2 大书（536 章）真实复现/验收脚本（手动运行，不属于 `npm test`）：用 `dist/data` 的临时副本验证修复后「开始分析/立即总评」POST 响应快、任务进度很快离开 1% 并推进。绝不动原 `dist/data`、不打印密钥；结果只写 `tests/smoke/last-bigbook-result.json`（gitignore）。运行：`node tests/smoke/real-bigbook.mjs`。

## 流程
1. 读取根 `.env.local`（LLM_*/EMBEDDING_*，只打印模型名/主机）；复制 `dist/data` → `tests/.tmp/verify-bigbook-<随机>/data`；`createApp({dataDir:副本})` 后启动随机端口服务。`TaskManager.init` 应把副本中历史 running 任务 `t_myck54yp_a59185e99153` 标为 `interrupted`（GET /tasks/:id 验证并记录）。
2. 副本 PUT 设置（保留原通道/模型）：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`、`concurrency:1`、slimContext/lenientQuoteDegrade=true、styleMetrics=true、styleFit=false；`taste.map.thinking='off'`、`taste.reduce.thinking='low'`。
3. 测 `GET /api/v1/books/b_mycjzd6z_090fb06482` 首次加载（含 ensureChapterSplitFiles）耗时。
4. 测 `POST /books/:id/analyze {mode:'chapter'}` 响应耗时；轮询任务：记录首次 `progress>1`（preparing 3%）耗时/阶段/消息；等到首批章节完成（`/analysis chapterProgress.done>=1 && task.progress>=2`）记录耗时/完成章数/进度/消息；然后 `POST /api/v1/tasks/:taskId/cancel` 并等待终态（避免继续分析其余 530+ 章花费）。实际默认 9000 字会按每章约 2860 字把 3 章组成首批（≈8610 字，1 次 map；taste.map=off）。
5. 基于已完成章节测 `POST /books/:id/summarize {updateGlobal:false}` 响应耗时；轮询记录首次 `progress>1`（summarizing 68% 等）耗时；最多等 90s 完成，超时则取消并记录终态/错误。记录 `/analysis` lastRun/chapterProgress。
6. fetch 计数（`app.services.llm.fetchImpl` / embedding）：记录每次 chat 的 kind/model/max_tokens/reasoning_effort/finish/prompt/completion/cacheHit/cacheMiss/reasoning 与官方 DeepSeek flash 费用估算（`pricing.js`，按调用时刻高峰/空闲）；embedding 次数；硬上限文本 8 次；最后删除临时副本，写脱敏结果 JSON。

## 依赖 / 注意
依赖 `src/app.js`、`src/config/env.js`、`src/core/logger.js`、`src/models/pricing.js`；通过本地 HTTP API 调用。真实调用会花少量费用（以官方账单为准）；脚本只输出脱敏耗时/进度/usage，不打印密钥或正文。副本内旧任务状态/章节数据来自用户 dist/data 快照；原数据只读。若 .tmp 中副本残留需手动清理（finally 正常会删）。

- v0.3.2 实测记录：残留任务启动后 interrupted；GET 书 218ms；POST analyze 38ms、1170ms 进度 3%、首批 3 章 5746ms 完成 progress 5% 后取消→cancelled；POST summarize 20ms、469ms 进度 68%、completed 100%；文本 map(6716/833)+reduce(2388/5574)+other(553/34)，embedding 1，估算 ¥0.0335。
