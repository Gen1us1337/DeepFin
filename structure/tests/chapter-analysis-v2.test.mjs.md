# tests/chapter-analysis-v2.test.mjs

## 职责
v0.2.0 阶段 2 逐章分析 v2 的自动化测试（`node --test`，mock 上游、临时数据目录）：分组/进度纯函数、S1/S3/S4/S5 单元、逐章提示词，以及逐章分析 E2E（短章合并回填、自动总评、单章/批量重分析、立即总评、stale、取消保留检查点、续跑、重启后继续、reset、降级/重试、并发、总评阶段取消、任务进度节流）。

## 用例清单（16 个；v0.2.1 新增 3 个见文末增补）
1. `buildChapterUnits`：相邻短章合并（≤maxBatchChars）、长章独立、关闭合并、`onlyIndexes` 只在指定章节内合并、空章跳过。
2. `chapterProgress`：done/failed/analyzing/pending/skipped、`allDone`/`percent`。
3. S1 `styleMetrics`：确定性、对话占比、句长、人称、标点、比喻、章末钩子（省略/疑问/感叹/动作/陈述）、空文本、`aggregateStyleMetrics` 加权与 hook、`chapters` 计数。
4. S4 `clicheWords`：内置词表 50–100 条且无重复；长词优先非重叠计数；上下文；`normalizeClicheWords`。
5. S3 `sceneTypes`：枚举、别名归一、`inferSceneTypeFromText`。
6. S5 `localStyleFit`：一致得 100；偏离降低并给出 1–3 条理由与 5 个分项；无目标 `baseline:'default'`。
7. 逐章提示词：`buildChapterAnalysisMessages`（逐章分析师 / `"chapters"` / `sceneType` / 章节块 / 短章合并批次说明）；`buildChapterReduceMessages`（逐章分析记录 / `style_scores` / `pov_styles` / 硬指标摘要 / 参与总评章节数）。
8. 逐章 E2E（SAMPLE_TXT 3 短章）：默认 chapter → 1 次合并批次调用 + 自动总评 1 次；task.result（mode/autoSummarized/usage.calls=2/usage tokens/embeddingCalls）；profile（mode、stats.basedOnChapters=3、reduceSampledChapters=3、styleScores 10、povStyles、styleMetrics、promptSources）；所有引文逐字；报告含文笔指纹/文风打分/视角口吻/逐章说明；章节列表/详情/合并批次 batchWith/引文只来自本章/cliche；S4 扫描端点与词表；例句库 sceneType 与过滤、types.sceneTypes；analysis 状态（profileStale/lastRun/usage/canSummarize）；单章重分析（`chapter_analysis`、usage.calls=1、不自动总评、batchWith 清空、profileStale=true、旧档案保留）；立即总评（`meta.mode='summarize'`、autoSummarized=false、usage.calls=1、stale=false）；再次 analyze 409 `ANALYSIS_NOTHING_TO_DO`。
9. 单章/部分流程：无完成章节 summarize 400 `NO_CHAPTER_ANALYSES`；只分析 1 章不自动总评；立即总评基于 1/3 章（提示词/报告包含 1 / 3）；批量 `indexes:[1]` → done 2 但 stale；列表 `status`/`q`/`limit&offset`；继续分析只补 1 章并自动总评；reset 清空重做（1 次合并批次）；非法 mode/reset/越界/批量后 stale。
10. 降级/重试：关闭短章合并；第 2 章始终返回 1 条无效引文（重试 1 次，`attempts=2`、`degraded=true`、`stats.quotesDropped=1`、保留 2 条有效引文、无效引文被丢弃）；第 3 章上游 500 两次（适配器内部重试 + 分析级重试）后成功 `attempts>=2`、`usage.retries>=1`；profile.degraded.map=true、warnings；所有保留引文仍逐字属于本章；清掉无效配置后单章重试恢复非降级并标 stale。
11. 并发/取消/续跑/重启（SIX_TXT 6 章、`chapterDelayMs`）：并发 2 时 `chapterMaxInflight` 2；取消后检查点 done 1–5、status pending、lastRun cancelled、pending+done=6、无档案；继续只处理未完成（analyzed=6−doneAtCancel、调用数不重做已完成）；结果按 index 归位；reset 后再次取消并 `app.close()` → 新 app 同 dataDir 检查点仍在（旧档案保留且 stale）→ 继续只补未完成 → 全部完成后自动总评 basedOn=6。
12. 总评阶段取消：先批量分析 3 章（不自动总评）→ summarize 运行到 `summarizing` 时取消 → 无半成品档案、检查点 3 章保留、status pending、lastError null → 立即总评重跑成功。
13. `TaskManager` 进度写盘节流：`progressPersistIntervalMs:60000`、fake hub 记录事件；同阶段多次 progress 磁盘停留在阶段变化时的值（40），内存为 45，事件每次广播；`flush()` 后磁盘为 45；完成后磁盘 completed/100/result。

## 调用方式
```powershell
node --test --test-concurrency=1 tests/chapter-analysis-v2.test.mjs
```

## 依赖
`src/taste/analyzer.js`（`buildChapterUnits`、`chapterProgress`）、`src/taste/styleMetrics.js`、`src/taste/clicheWords.js`、`src/taste/sceneTypes.js`、`src/taste/styleFit.js`、`src/taste/prompts.js`、`src/core/tasks.js`、`tests/helpers.mjs`（`createTasteMockHandler` 的逐章/逐章总评分支与状态开关、`startTestApp`/`startMockUpstream`/`waitForTask`/`waitUntil`/`makeTempDir`）。全部使用临时数据目录与 mock 上游，不访问外网。

## 数据流 / 备注
- 请求全部经 HTTP API（`/api/v1/books/:id/analyze`、`/chapters/:index/analyze`、`/chapters/analyze`、`/summarize`、`/chapter-analyses`、`/chapters/:index/analysis`、`/chapters/:index/cliches`、`/analysis`、`/tasks/:id/cancel`）。
- `reset` 后取消测试需等任务进度进入 `extracting` 且 `progress ≥ 6` 再取消（避免读取 reset 前旧列表）。
- 取消后应 `waitUntil` `status==='pending' && !running && lastRun.status==='cancelled'`（`activeForBook` 在 runner 收尾前即返回 null）。
- 测试不写入真实 `data/`；`restart` 用例显式删除临时目录。

## v0.2.1 增补（3 个用例，共 16 个）
- 导入新增：`buildReduceChapterPayload`、`REDUCE_MAX_TOKENS=32768`、`REDUCE_RETRY_MAX_TOKENS=65536`、`MAX_REDUCE_RECORD_CHARS=80000`。
- 用例 14：`buildReduceChapterPayload` 体量自适应——3 章小书不裁剪；120 章、summary 3,000 字每章 → 抽样 <60 且 JSON ≤80,000 字符、`cappedByBudget=true`、均匀升序、去重、保留首尾章（0/119）、只含 reduce 字段（无 cliche/stats）。
- 用例 15：首轮预算耗尽兜底——mock `chapterReduceTruncateCount=1`（空 content + finish=length + reasoning_tokens=8192）；`taste.reduce` 设 high；批量分析 3 章后立即总评：2 次 reduce 请求，首轮 `max_tokens=32768/reasoning_effort='high'`，次轮 `max_tokens=65536/reasoning_effort='none'`；task completed、`usage.calls=2/retries=1` 且失败轮 39059 prompt/8192 completion 计入；`profile.stats.reduceBudgetFallbackUsed=true/reduceAttempts=2/reduceInputChars>0/basedOnChapters=3/reduceSampledChapters=3`；S2=10 维、S6、四层齐全；lastError null。
- 用例 16：总评失败状态与重试——先批量+成功总评生成旧档案 → 单章重分析标 stale → `chapterReduceTruncateCount=2` → 立即总评失败：`task.error.code='ANALYSIS_FAILED'`、details `{causeCode:'MODEL_BAD_RESPONSE', attempts:2, basedOn:3, finishReason:'length', truncated:true, budgetFallbackUsed:true, preview(≤201), usage.completionTokens:8192}`；`analysis.lastRun={taskId:failedTaskId,mode:'summarize',selective:false,status:'failed',usage.calls:2,retries:1,usage.completionTokens:16384,chaptersDone:3,chaptersTotal:3,basedOnChapters:3,error.code:'ANALYSIS_FAILED',error.finishReason:'length'}`；`lastError={code:'ANALYSIS_FAILED',mode:'summarize'}`；旧档案保留（overall 不变、profileAvailable=true）、profileStale 仍 true、章节 done=3、canSummarize=true、book.status='analyzed'；再点立即总评成功：lastError null、profileStale false、lastRun completed 指向新任务、章节仍 3、hasProfile true。

## v0.3.0 增补（默认值与断言随新实现调整）
- 默认分析设置断言改为 batch{enabled:true,maxChapters:4,maxChars:9000}、slimContext/lenientQuoteDegrade=true、shortMerge=undefined、taste.map.thinking='off'；非法校验改为 batch.maxChapters=11 / maxChars=20001。
- buildChapterUnits 旧用例仍以显式 shortMerge 调用（buildChapterUnits 保留旧兼容分支，测试通过）；旧 E2E 使用短章合并字段的 PUT（enabled）由设置迁移为 batch.enabled，组批默认 4 章/9000 字覆盖旧 3 章短章合并场景；提示词断言改为新批次块（index=0、index=1、index=2）与 reduce digest 在 user。
- 引文降级重试用例显式设 lenientQuoteDegrade:false（旧行为：降级按 maxMapRetries 重试），mock 返回 2 条引文 → 降级后保留 1 条/清 invalid 后 2 条；usage.retries 断言仍成立（失败请求现也计 perAttempts）。
- 其余 v0.2.1 大书总评预算/失败状态用例保留并通过；新增功能断言在 tests/token-saving.test.mjs。

## v0.5.0 增补
- 总评预算兜底用例两轮 max_tokens 期望改为 393216（官方 DeepSeek 规则覆盖）；内置词表长度上限断言 100→140（增补后 123 条，独立句式见 DEFAULT_CLICHE_PATTERNS）。

