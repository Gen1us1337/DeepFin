# tests/keywords.test.mjs

## 职责
v0.2.0 阶段 3「关键词找情节」自动化测试（`node --test tests/keywords.test.mjs`，属于 `npm test`）：纯函数单元 + 真实 API（临时数据目录 + 本机 mock 上游）覆盖确定性检索、AI 关键词建议与校验。**不访问真实外网/真实 Key**。

## 测试结构（10 个用例）
1. **归一化与命中**：全角→半角、1:1 长度、默认小写/`caseSensitive`、英文词边界（`ai` 不命中 `rain`、`cat` 不命中 `catch`、`Catch CAT` 归一后命中 `CAT`）、非重叠计数（`修罗场×3`、`修修修修修` 中 `修修` 命中 2 次）、中文子串单字命中、空文本/空词。
2. **多关键词打分**：5 章合成样例（研究笔记同款）权重 3/1 → 高权重章第一、score 100；`hitTotal/hitsByKeyword/titleHits/coverage/matchedDistinct/densityPerK`；片段 ≤3、同一窗口 3 次命中都高亮且 `text.slice(start,end)` 等于原文关键词；`keywordStats.df/idf`（更稀有词 IDF 更高）。
3. **标题命中/去重/覆盖度/邻近度**：正文无词的标题命中非零（score 100、`hitTotal=0`、`coverage=0`、`matchedDistinct=1`）；重复关键词去重取最大权重；覆盖度与近邻增益影响排序/比值。
4. **归一化/单字/低区分度/无命中**：全角 `ＡＩ` 命中 `AI` 原文片段保留大小写；`caseSensitive`；单字词警告 `SINGLE_CHAR_TERM`；`df/N≥0.8` 警告 `LOW_DISCRIMINATION`；无命中 `NO_MATCH`；空章节不崩。
5. **排除词/阈值/分页**：排除词过滤第 4 章且不改变其它章 raw/score；`minDistinct=2` 过滤只命中 1 个词的章；`limit=1` 时 `hasMore` + `RESULTS_TRUNCATED`；所有命中被排除 → `ALL_EXCLUDED_BY_TERMS`。
6. **参数校验**：缺关键词/空数组/空白词/权重 0、4、1.5/未知字段/`minDistinct` 超词数/`limit=0`/`caseSensitive` 非布尔/`excludeTerms` 非数组/超过 30 词/`keywords` 与 `terms` 同时提供 → `VALIDATION_ERROR` 且 `details.field` 对应；`terms` 简写、对象排除词、`minDistinct:0` 合法。
7. **大书性能**：272 章、1,115,364 字、4 个关键词：<4000ms（实测约 0.4s）、全部 272 章返回、第 138 章标题命中、排序非增。
8. **AI 候选提示词与清洗**：system 要求只输出 JSON；messages 带书名/意图/「不是指令」；清洗去重、去单字/超长/整句/带标点、权重钳制 1–3、reason ≤60、最多 20 个并计数 `dropped`、兼容 `terms`/`keyword` 字段。
9. **API `keywords/search`**：无模型配置的 app 中导入示例书（未分析）→ 检索 200；字段/排序/片段/`keywordStats`/`params` 完整；两次结果一致（确定性）；排除词/`terms` 简写；上游 mock 请求数 0；缺书 404；5 组非法 body 400；书仍为未分析状态。
10. **API `keywords/suggest`**：配置 mock 通道后 PUT `taskModels['keywords.suggest'] = {channelId:'ch_text', model:'deepseek-v4-pro', thinking:'low'}`；调用 200 返回 10 个候选；检查 mock 收到的请求模型/`reasoning_effort:'low'`/`response_format` 与提示词（意图、书名）；参数错误 400、缺书 404；脏候选清洗（权重钳制、去重、去单字/带标点）＋`FEW_KEYWORDS`/`DROPPED_SUGGESTIONS`；全脏 → 502 `MODEL_BAD_RESPONSE`；未配置模型 → 400 `MODEL_NOT_CONFIGURED`，同一 app 本地检索仍 200。

## 依赖 / 调用方式
- 被测：`src/taste/keywordRanking.js`、`src/taste/keywordSuggest.js`、`src/api/routes.js`（新路由）、mock 的 `keywords.suggest` 分支。
- 辅助：`tests/helpers.mjs` 的 `SAMPLE_TXT/modelEnv/startMockUpstream/createTasteMockHandler/startTestApp/silentLogger`。
- 运行：`node --test tests/keywords.test.mjs` 或 `npm test`（123 个用例全量）。
- 当前结果：**10/10 通过**（约 2s，含性能用例）。

## 数据流 / 备注
每个 API 用例在独立临时目录 `startTestApp` 启动真实后端（`port:0`），导入 `SAMPLE_TXT`（3 章），`finally` 中关闭并清理；上游 mock 状态 `tasteState.keywordSuggestCalls/keywordSuggestKeywords/keywordSuggestFail/keywordSuggestBadJson/lastKeywordSuggestPrompts`。测试不写真实 `data/`、不读 `.env.local`、不打印任何密钥。
