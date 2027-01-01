# tests/smoke/real-summarize-book.mjs（真实逐章总评诊断/验收脚本）

## 职责
v0.2.1 的手动真实 API 诊断/验收脚本（**不属于 `npm test`**，会调用真实模型并产生费用）：在**用户数据副本**上启动真实 `createApp` 服务并发起「立即总评」（`POST /api/v1/books/:id/summarize`），记录每次 `/chat/completions`、`/embeddings` 的脱敏摘要与任务/档案状态，用于复现和验证 272 章大书「逐章总评」修复。**不打印密钥、不打印正文/提示词全文、不修改项目原 `data/` 或 `dist/data`**。

## 调用方式 / 参数
```powershell
# 先复制用户数据到副本（绝不直接对 dist\data 运行）
Copy-Item -Recurse -Force 'dist\data' 'tests\.tmp\verify-v021\data'
node tests/smoke/real-summarize-book.mjs --data tests/.tmp/verify-v021/data --book b_mybtm5dr_3006d504ca --update-global --max-calls 5
```
- `--data <副本目录>`（必填）：包含 `settings.json` 的用户数据副本；脚本拒绝解析后等于或位于 `dist/data`、`data/` 的路径。副本里的通道/Key 由真实 `settings` 使用，脚本不读取/不打印 Key；无通道配置则按服务正常报错。
- `--book <bookId>`（必填）：已存在且有 ≥1 章 done 章节分析的书。
- `--update-global`（可选）：透传 `{updateGlobal:true}`，验证 03 全局口味更新/例句 embedding（默认 false，只跑总评本身）。
- `--max-calls N`（默认 6）：文本调用硬上限；包装 `app.services.llm.fetchImpl`（以及 `embedding.fetchImpl`）在每次 `/chat/completions` 前计数，超过即抛错中止，避免失控花费。
- `--what` 参数保留（默认 `summarize`），当前版本仅执行总评流程。
- 退出码：任务/验证成功 0，否则 1；启动失败 2。

## 依赖
`node:fs/promises`、`node:path`、`node:perf_hooks`、`../../src/app.js`（`createApp`）、`../../src/core/logger.js`；真实网络（官方 DeepSeek 文本 + 已配置的 embedding）。结果写 `tests/smoke/last-summarize-result.json`（已 `.gitignore`）。

## 数据流 / 捕获内容
1. `createApp({rootDir, dataDir:副本路径, env:{}, logger})` → `app.start({port:0})`；`app.services.llm.fetchImpl` 包装为 `wrapped`（embedding 同样包装），原 fetch 用于脚本自己的本地 API 请求。
2. 对每个文本请求记录：`model`、`promptChars/messageChars`、`maxTokens`、`thinkingParams`（`reasoning_effort` 等）、`responseFormat`、`status`、`ms`、上游 `finish_reason`、`usage`（原始）、`contentLength`、`reasoningLength`、`contentHead(80)`、`contentTail(80)`、`endsWithBrace`；embedding 记录 `inputCount`、`dimensions`、`usage`。**不输出密钥/正文全文**。
3. `GET /api/v1/books/:id` → 读取书名/章数；`POST /api/v1/books/:id/summarize {updateGlobal}` → 轮询 `GET /api/v1/tasks/:id` 至 `completed/failed/interrupted/cancelled`（500ms 间隔）。
4. 读取 `GET /books/:id/analysis`、`GET /books/:id/profile`（200 时），汇总 `task.status/error/result`、`analysis.lastError/lastRun/chapterProgress/profileStale/profileAvailable`、`profile` 结构计数/overall/stats/degraded/warnings 前 8 条。
5. 写 `tests/smoke/last-summarize-result.json`：`{ranAt, ok, dataDir, bookId, updateGlobal, budget:{maxTextCalls,textCalls,embeddingCalls,totalMs}, stage, elapsedMs, taskId, taskStatus, taskError, taskResult, analysis, profile, calls}`。
6. 控制台打印脱敏摘要（任务状态/耗时、error.details 截断 700 字、每次调用 finish/max_tokens/promptChars/contentLen/reasoningLen/usage、档案 overall 截 50 字与层数/stats/quotes 摘要），最后一行给出通过/未通过与调用计数。

## 真实运行记录（2027-01-01，用户 272 章书副本）
### 修复前复现（副本 `tests/.tmp/repro-v021/data`，`--max-calls 2`，无 `--update-global`）
- 任务 `t_myccblqx_927794acf164` **failed**（57.6s），`ANALYSIS_FAILED：逐章总评失败：文本模型返回内容为空或结构异常`，`details={causeCode:'MODEL_BAD_RESPONSE',attempts:2,basedOn:272}`。
- 调用 1：`model=deepseek-flash`、`max_tokens=8192`、`reasoning_effort=high`、`finish_reason=length`、`prompt_tokens=39059`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`、`reasoningLen=13034`。
- 调用 2：同上，`finish_reason=length`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`、`reasoningLen=17898`。
- 结论：60 章抽样记录 74,936 字符 ≈ 39k prompt tokens；`max_tokens=8192` 全部被 high 思考耗尽，模型未输出任何 content，JSON 自然无法解析；重试仍 8192 同配置，继续失败。

### 修复后验证（全新副本 `tests/.tmp/verify-v021/data`，`--update-global --max-calls 5`）
- 任务 `t_mycclcm4_82991c271a2b` **completed**；脚本总耗时 79.1s；文本调用 **5/5**、embedding **5**。
- 总评 reduce（任务内）：
  1. 首轮 `max_tokens=32768`、`reasoning_effort=high` → `finish_reason=content_filter`、`contentLen=0`、`reasoningLen=0`、`prompt_tokens=39059`、`completion_tokens=13279`（`reasoning_tokens=7995`、`safety_tokens=118`）。上游未按预算截断（未用满 32768），但因安全过滤返回空内容；`_chatOnce` 报“返回内容为空或结构异常”，`isBudgetRelatedError` 命中“内容为空”，进入兜底。
  2. 兜底轮 `max_tokens=65536`、`reasoning_effort=none` → `finish_reason=stop`、`prompt_tokens=39034`、`completion_tokens=4563`（`reasoning_tokens=0`）、`contentLen=10438`、`endsWithBrace=true` → JSON 校验/引文逐字校验通过。
  - 任务 `result.usage = {calls:2, promptTokens:78093, completionTokens:17842, retries:1, embeddingCalls:5, embeddingTokens:2983}`，`durationMs=78157`，`retries=1`。
- 辅助文本（任务 usage 之外，脚本记录）：profile 人设口吻包装/说明类调用 2 次（`max_tokens=4096`、prompt 830/837、completion 46/69、reasoning 89/64）+ 03 全局口味更新 1 次（`max_tokens=6000`、`reasoning_effort=high`、prompt 2605、completion 1090、reasoning 619、contentLen 1120、endsWithBrace=true）。共 5 次文本调用（含 reduce 2 次）。
- Embedding（硅基流动 `BAAI/bge-m3`）：5 批，输入条数 32/32/32/32/22 = **150** 条例句全部生成 1024 维向量；usage prompt tokens 650+712+619+552+450=**2,983**；`examples:{count:150,embedded:150,embeddingError:null}`。
- 档案：`mode=chapter`、`overall="这是一本轻小说式奇幻后宫文。特征有三：吐槽密集，设定厚重，修罗场与神战交替。甜宠与悲壮并存。"`；`style=6/structure=4/content=5/avoids=1/plot_type_profiles=5/styleScores=10/povStyles=4`、`styleMetrics=true`；`stats.reduceSampledChapters=60`、`reduceInputChars=74940`、`reduceBudgetFallbackUsed=true`、`reduceAttempts=2`、`basedOnChapters=272/272`、`quotesKept=66/76（dropped 10）`、`entriesKept=35/38`、`chaptersDegraded=8`、`examples=150/embedded=150`；`degraded={map:true,reduce:true,blocksFailed:0,chaptersFailed:0,chaptersDegraded:8,quotesDropped:19,entriesDropped:3,embeddingFailed:false}`；`lastError=null`；`lastRun={mode:'chapter',status:'completed',taskId:'t_mycclcm4_82991c271a2b',usage:{calls:2,…}}`。
- 全局：`taskResult.global={status:'updated',books:1,summary:'样本偏少。目前的观察是：你偏好吐槽密集、口语轻快的奇幻后宫文；修罗场式的调情，以及悲壮牺牲带来的甜虐交替，也是加分项。该结论待更多书确认。'}`。
- 结果文件 `tests/smoke/last-summarize-result.json`（脱敏，gitignore）。

## 限制 / 备注
- 真实模型响应有随机性：复现为 `finish_reason=length`（8192 全被思考耗尽），修复后首轮为 `finish_reason=content_filter`（空内容）——两者都会被 `_chatOnce` 判为空内容并由 `_summarize` 的预算/关闭思考兜底覆盖；真实验收以任务完成且档案结构/引文完整为准，不保证每次首轮都直接成功（首轮失败会多 1 次 reduce 调用）。
- 脚本的 `promptChars` 是 messages 总字符数；`usage` 为上游原始对象（下划线字段）。`ms` 为本地 fetch 包装测得的耗时（服务端/网络处理时间受环境与缓存影响）。
- 只适用于副本；脚本不负责复制原始数据，也不清理副本（`tests/.tmp/` 已 gitignore；可按需手动删除）。
- 不替代 `npm test`（mock，免费、确定）或浏览器 E2E；真实调用成本与次数以结果文件/输出为准。
