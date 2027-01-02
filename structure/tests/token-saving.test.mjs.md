# tests/token-saving.test.mjs

## 职责
v0.3.0 省 Token 专项的新增回归测试（8 个 test，`node --test` 自动发现）：机械拆章/补拆分/重命名同步；分批组批；会话与固定前缀/精简上下文/紧凑 schema；usage 缓存/推理字段与官方 DeepSeek flash 费用估算（高峰/空闲）；`taste.map` 默认/迁移为 off + `shortMerge→batch` 迁移；E2E 分批回填/会话/usage/pricing 端点；缺章单独重试/lenient 开/关/content_filter；写作端上下文稳定前缀顺序。

## 用例与断言
1. `v0.3.0 机械拆章`：`chapterFileTitle/chapterFileName/safeChapterBasename/buildChapterFileManifest` 命名与穿越防护；`BookStore.create` 生成 `chapters/第NNN章-标题.txt` + `index.json`（过滤插图占位行）+ `analysis-session.json`；`renameChapter`/`updateChapter` 同步旧文件清理、新文件与正文；删 `chapters/` 后 `ensureChapterSplitFiles` 幂等补拆分。
2. `buildChapterUnits`：默认 `{maxChapters:4,maxChars:9000}` 相邻累计封批（含单章超 maxChars 独立）；`maxChapters:2`/`maxChars:3000`/`enabled:false`/`maxChapters:1`；`onlyIndexes` 内部同规则；空章跳过。
3. 会话与提示词：同一固定前缀的 system 逐字稳定；`metricsDigest` 不在 system（在 user 末尾）；滚动摘要在前、章节块次之、硬指标后置；`slimContext` 压缩 profile/supplement；`computePrefixFingerprint` 对补充/书名/slim 开关敏感；`prepareSession` 沿用/指纹变化重置 `revision+1`/reset（用 `s0.revision=1`，重置后=2）；`buildRollingSummary` ≤320 字；`sanitizeChapterAnalysisResult` 紧凑 schema 上限（summary≤50、plotPoints≤3×25、characters≤4、plotTypes≤3×12、style/structure≤2×30、cautions≤2×25、quotes≤2×30、anchor≤30）。
4. usage/费用：`normalizeUsage` 同时兼容 DeepSeek `prompt_cache_hit_tokens/prompt_cache_miss_tokens` 与 OpenAI `prompt_tokens_details.cached_tokens`，保留 reasoning；`pricePeriod` 北京时间工作日 9–12/14–18 高峰、其余/周末/自定义 holidays 空闲；`pricingInfo` 仅官方 DeepSeek flash eligible；`estimateUsageCost` 100 万输入(60 万命中/40 万未命中)+10 万输出 = 高峰 1.624 元/空闲 0.812 元；`estimateTokensCost`；`pricingCatalog` 结构。
5. 设置迁移：旧 `shortMerge{enabled:false,maxBatchChars:12000}` → `batch{enabled:false,maxChapters:4,maxChars:12000}` 且无 `shortMerge`；旧保存 `taste.map=high` 首次 effective 变 off，`taste.reduce/outline` 保持；首次保存写 `migrations.v030=true`；之后显式改 `taste.map` 为 high 被保留；新 store 默认 batch 开/4/9000、slim/lenient 开；batch 范围校验与嵌套部分更新保留自定义值。
6. E2E 分批+会话+usage（mock 上游）：默认 `taste.map=off` 请求体 `reasoning_effort:'none'`（DeepSeek 映射）；3 章 1 批 map + 1 次 reduce；task/lastRun 的 `cacheHitTokens=700`/`cacheMissTokens=500`/`reasoningTokens=0`/`promptTokens=1212`/`completionTokens=324`；非官方 mock 无 `costEstimate`；`GET /pricing` 结构；`GET /analysis-session` 指纹 32 hex/批次/滚动摘要；单章重分析沿用指纹与 revision、batchesCount+1、仍不自动总评且 system 逐字不变；reset 后 revision+1/batchesCount=1/指纹不变。
7. 分批回填分流：`chapterOmitCounts:{1:1}` → 首轮整批 + 第二轮仅 index=1（`chapterCalls=2`、attempts 1=2 其他=1、usage.calls=3/retries=1）；`chapterInvalidCounts:{1:99}` + lenient 开 → `chapterCalls=1`、ch1 degraded/attempts=1/quotesDropped=1/保留 1 条有效引文/retries=0；lenient 关 + maxMapRetries=1 → `chapterCalls=2`、第二轮仅 index=1、ch1 attempts=2；`chapterContentFilterCount=5` → 任务 failed、`chapterCalls=1`（不重试）、task.result=null、章节 failed 记录带 `finishReason='content_filter'`。
8. 写作端前缀：`buildChapterMessages` user 按 profile→世界规则→原作素材→人物卡→伏笔→前情→例句→大纲→用户当前要求（后接请写正文）顺序；system 不出现 marker 实际值；`buildOutlineMessages`/`buildEditMessages`/`buildChatReplyMessages` 稳定素材在前、最近消息/用户音讯在末尾。

## 依赖 / 测试夹具
导入 `../src/storage/bookStore.js`、`../src/books/chapterFiles.js`、`../src/taste/{analyzer,prompts,validate,session}.js`、`../src/models/{pricing,llm,taskCatalog}.js`、`../src/config/settings.js`、`../src/creation/prompts.js`、`./helpers.mjs`（`SAMPLE_TXT/modelEnv/startMockUpstream/createTasteMockHandler/startTestApp/waitForTask/makeTempDir/silentLogger`）。mock 章节 usage 默认 `{prompt:1200,completion:300,cacheHit:700,cacheMiss:500,reasoning:0}`；`tests/helpers.mjs` 的 `createTasteMockHandler` 支持 `chapterOmitCounts/chapterContentFilterCount/chapterEmptyCount/chapterPromptTokens/chapterCacheHitTokens/...` 等 state 控键。

## 运行
`node --test --test-concurrency=1 tests/token-saving.test.mjs`（包含在 `npm.cmd test`）。测试不访问网络/不打印密钥。

## v0.5.3 增补
- 「写作端上下文」布局断言更新为 v0.5.3：完整大纲占位 < 口味档案 < 世界观 < 原作素材 < 出场人物 < 伏笔 < 例句 < 前情 < 本章大纲 < 用户要求；存在缓存边界「—— 以下为易变内容」；编辑 prompt 断言「全书大纲」< 故事圣经 < 口味档案 < 前情，待处理正文 < 用户要求。完整大纲无损/前缀稳定新断言见 v053-upgrade.test.mjs。

