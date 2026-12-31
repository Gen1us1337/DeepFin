# tests/smoke/real-chapter-analysis.mjs

## 职责
v0.2.0 阶段 2 真实 API 小成本冒烟（手动运行，不属于 `npm test`）：用根目录 `.env.local` 的真实 DeepSeek（`LLM_*`）与可选 Embedding（`EMBEDDING_*`），在临时数据目录启动完整应用，验证逐章分析 v2 的真实链路：3 章逐章抽取（关闭短章合并，每章独立调用、并发 2）→ 全部完成后自动总评 → 引文逐字校验（逐章 + 总评，S1/S2/S3/S4/S6 字段、usage、report.md）→ 单章重分析（不自动总评、`profileStale=true`、旧档案不变）→ 立即总评（清除 stale、`basedOnChapters=3`、只 1 次 reduce）。绝不打印任何密钥；结果写入 `tests/smoke/last-chapter-analysis-result.json`（gitignore），仅含脱敏摘要与用量。

## 运行
```powershell
npm run smoke:chapter
# 或 node tests/smoke/real-chapter-analysis.mjs
```
前置：`.env.local` 存在 `LLM_API_KEY / LLM_BASE_URL / LLM_MODEL`（缺任一即中止）；`tests/smoke/sample-book.txt`（3 章，约 1100 字）。

## 内部步骤 / 断言
1. `GET /api/v1/health` → 200。
2. 导入 `sample-book.txt`（`POST /api/v1/books/import?filename=…&title=…&author=…`，原始字节）→ 3 章。
3. `GET /settings` 断言 `analysis.defaultMode==='chapter'`；`PUT /settings {analysis:{shortMerge:{enabled:false}, concurrency:2, styleMetrics:true, styleFit:false}}`。
4. `POST /books/:id/analyze {updateGlobal:false}` → 轮询任务 → `completed`、`result.mode==='chapter'`、`autoSummarized===true`、`basedOnChapters===3`、`usage.calls===4`（3 章 + 1 总评）、token >0；打印用量与用时。
5. 校验：读取 `profile`、章节元数据与每章正文（`/chapters/:index`）；`profile.mode/stats`；overall 与文风/结构/内容非空；S1 `styleMetrics.chars>0`；S2 `styleScores` 非空且每项 0–10；逐条总评引文（5 层 + styleScores + povStyles）必须是对应章节去空白后的子串；`/chapter-analyses` 3 章 done；逐章详情（`/chapters/:index/analysis`）记录 `result.quotes` 全部逐字属于本章、`anchor` 逐字、`plotPoints` 非空、`cliche.hits` 存在；`report.md` 含「分析方式：逐章分析（总评基于 3 / 3 章）」「## 文笔指纹（本地硬指标）」「## 文风打分」（有分数时）「## 视角 / 角色口吻」（有则）；例句库每条带 `sceneType`；`/analysis` 的 `profileStale=false`、`lastRun.status='completed'`、`autoSummarized=true`、`basedOnChapters=3`。
6. 单章重分析 `POST /books/:id/chapters/1/analyze {}` → 任务 `completed`、`result.profile===null`、`analyzed===1`、`usage.calls===1`、文本调用增量 1；`/analysis.profileStale===true`；旧 `profile.analyzedAt` 不变；第 2 章新记录 done 且引文 ≥1。
7. 立即总评 `POST /books/:id/summarize {updateGlobal:false}` → `autoSummarized===false`、`basedOnChapters===3`、`usage.calls===1`、文本调用增量 1；`profileStale=false`；`lastRun.autoSummarized=false`；新档案引文全部逐字、`basedOnChapters===3`。

## 预算
- 硬上限 `MAX_TEXT_CALLS = 12`（`countedFetch` 统计 `/chat/completions` 请求；超过即抛错中止）。正常 6 次（3 章抽取 + 1 自动总评 + 1 单章重分析 + 1 立即总评，`deepseek-flash`），分析级重试可能 +1（2027-01-01 实测 7 次，`usage.retries=1`）。
- Embedding：例句向量每批 1 次（`BAAI/bge-m3`，实测每次约 300–350 tokens）；`EMBEDDING_*` 未配置时 embedding 步骤跳过（`degraded.embeddingFailed` 记 warning，不影响主流程）。
- 只统计 `/chat/completions` 与 `/embeddings` 请求；token 累计来自响应 `usage`（只计数，不记录内容）。

## 实测记录（2027-01-01，v0.2.0 阶段 2 开发时）
- 结果：**7/7 步通过**；文本调用 7 次（3 章抽取 + 1 自动总评 + 1 单章重分析 + 1 立即总评 + 1 次分析级重试），embedding 调用 2 次；累计输入 15,208 / 输出 24,532 tokens。
- 首次逐章 + 自动总评：`usage = {calls:4, promptTokens:7331, completionTokens:9851, retries:1, embeddingCalls:1, embeddingTokens:348}`，用时 54.5s；总评引文 57 条 + 逐章引文 12 条全部逐字通过；S2 10 个维度；S6 3 项；S3 例句 15 条（sceneType 齐全）。
- 单章重分析：`calls=1`，约 9.6s；立即总评：`calls=1`，约 19.3s。
- 脱敏结果：`tests/smoke/last-chapter-analysis-result.json`（gitignore；含 steps、budget、profile 摘要、配置 host/model，不含任何 Key 或原文）。

## 依赖
`src/config/env.js`（`parseEnvText`）、`src/app.js`（`createApp`）、`src/core/logger.js`、`src/creation/contentMarkdown.js`（`extractPlainText`）、`src/taste/validate.js`（`stripWhitespace`）；`package.json` 脚本 `smoke:chapter`。

## 备注 / 限制
- 真实模型返回的引文可能有个别未通过逐字校验而被丢弃（降级），脚本会打印提示但仍判定该章通过（只要至少有 1 条要点与 1 条保留引文）；若模型完全不返回 S2 分数，脚本会在「校验档案」步骤失败并提示，需调整提示词/模型后重跑。
- 临时数据目录位于 `tests/.tmp/smoke-chapter-*`，`finally` 中删除；不影响根目录 `data/`。
- 脚本不测试真实取消（取消/续跑/并发语义由 `tests/chapter-analysis-v2.test.mjs` 的 mock 用例覆盖，避免额外真实调用）。
