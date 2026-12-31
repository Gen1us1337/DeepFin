# tests/smoke/real-api.mjs 与 sample-book.txt

## 职责
真实 API 小成本冒烟脚本（`npm run smoke:real`）与其中文示例文本。**手动运行，不属于 `npm test`**：使用项目根 `.env.local` 的真实 DeepSeek（`deepseek-flash`）与硅基流动 `BAAI/bge-m3`，在**临时数据目录**启动完整 app（不写入项目 `data/`、不污染真实数据），跑通导入 → 01 分块 → 02 汇总 → 03 全局画像 → 例句向量 → 混合检索 → embedding 连通测试；结果写 `tests/smoke/last-smoke-result.json`（已 gitignore，仅脱敏摘要），并打印逐步结果。

## 脚本流程 / 步骤
1. 读取 `.env.local`（`parseEnvText`，不打印内容）；检查必要键存在：`LLM_API_KEY/LLM_BASE_URL/LLM_MODEL/EMBEDDING_API_KEY/EMBEDDING_BASE_URL/EMBEDDING_MODEL`；只打印 host/model/是否已配置。
2. `tests/.tmp/smoke-real-*` 临时目录 + `createApp({rootDir, dataDir, env, logger: createLogger({level:'error'})})` + `app.start({port:0})`；替换 `llm.fetchImpl`/`embedding.fetchImpl` 仅用于计数上游请求（不打印请求内容）。
3. 步骤（用统一的 `step(name, fn)` 记录 `{name, ok, ms, info|error}`，失败继续/必要时中止）：
   - 健康检查 `GET /api/v1/health`；
   - 导入 `tests/smoke/sample-book.txt`（约 1100 字，3 章）为《雾港来信（真实冒烟）》；
   - `POST /books/:id/analyze {}`（默认自动更新全局画像）→ 轮询任务（最长 420s，600ms 间隔；打印阶段/百分比）；失败时把 `task.error`（带 details）记入步骤并中止；
   - 读取档案：所有 `quotes[].text` 去空白后必须是示例原文子串（逐条校验，失败即报错）；统计四层/情节类型/引文数；
   - 读取报告 JSON 与 raw Markdown；读取 `/taste/global`（必须真实非示例、来源书包含本次书）；读取例句库（全部 `hasVector`、打印模型名与维度）；
   - `GET /taste/examples/search?q=克制留白 旧钟 船票&mode=auto&limit=5`（hybrid 检索必须返回结果）；
   - `POST /models/test {kind:'embedding'}`（打印模型/维度/延迟）；
   - 汇总任务 result 的分块/引文/例句统计。
4. 无论成功失败：关闭 app、删除临时数据目录；写 `last-smoke-result.json`（`ranAt, durationMs, ok, fatal, passed, failed, upstreamCalls, taskError, model, profile{overall, counts, stats, degraded, warnings}, steps, note`）；退出码 0（全通过）或 1。
5. `sample-book.txt`：原创中文短篇（3 章：雾港的旧钟 / 半枚船票 / 回信，约 1100 字），用于冒烟导入与分析。

## 调用方式 / 参数 / 返回
```powershell
npm run smoke:real
# 或 node tests/smoke/real-api.mjs
```
无参数；读取 `.env.local` 与 `tests/smoke/sample-book.txt`；输出到 stdout + `tests/smoke/last-smoke-result.json`。估计调用：文本 3 次（01+02+03，可能因引文校验重试而略多）+ embedding 约 3 次（例句批次、查询、连通测试）。

## 依赖
`../../src/config/env.js`（`parseEnvText`）、`../../src/app.js`（`createApp`）、`../../src/core/logger.js`；Node 内置 `fs/promises`、`path`、`url`。**不加载** `tests/helpers.mjs`（避免关闭 fsync）。

## 数据流
`.env.local` → env 层 → `createApp` → 临时 `data/`（books/taste/tasks/...）→ HTTP 自调用（`127.0.0.1:随机端口`）→ 真实 DeepSeek/SiliconFlow API → 结果 JSON 文件。

## 示例（最近一次通过时的输出摘要）
```
✔ 发起单书分析（默认自动更新全局画像）— 完成：全局=updated，例句 31 条（已向量化 31），降级=false
✔ 读取档案并校验全部引文逐字来自原文 — 引文 39 条全部通过；文风 6 / 结构 5 / 内容 5 / 雷点 3；情节类型 克制留白、久别重逢、信物呼应、双向等待
✔ 读取「我的口味」全局画像（03 输出）— 预置偏好：文风 5 / 情节 4 / 内容 5 / 雷点 3
✔ 读取例句库并确认向量已生成（BAAI/bge-m3）— 31 条例句，全部带向量（1024 维）
✔ 例句相似度检索 GET ...&mode=auto — mode=hybrid，Top1 类型「克制留白」
✔ Embedding 连通测试 — 模型 BAAI/bge-m3，1024 维
结果：通过（10 步通过，0 步失败；上游请求约 6 次；耗时约 30s）
```

## 限制 / 备注
- 仅用于真实接口冒烟；结果受模型输出波动影响（可能触发 01 重试/降级或偶发上游错误），失败时按输出中的错误码/details 排查，不要把它当作确定性测试。
- 不会调用画图生成；图片适配器只由 `tests/models.test.mjs`（mock）验证。
- 临时数据目录在结束时删除；`last-smoke-result.json` 只含脱敏摘要（overall、计数、步骤信息），不含密钥/请求头/完整 prompt；如需保留结果请自行复制（不要提交密钥相关内容）。

---

## v0.2.0 阶段 2 增补
- analyze 请求体显式加 'mode:'whole''（继续验证整本 01/02/03 流程）；其余步骤与预算不变。逐章分析真实冒烟见 'structure/tests/smoke-real-chapter-analysis.md'（'npm run smoke:chapter'）。
