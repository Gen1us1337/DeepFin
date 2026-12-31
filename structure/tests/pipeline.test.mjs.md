# tests/pipeline.test.mjs

## 职责 / 覆盖范围
口味分析单元与端到端测试（8 个用例）：
1. **prompts**：01/02/03 草案来源文件存在且包含关键规则；`MAP_SYSTEM/REDUCE_SYSTEM/GLOBAL_SYSTEM` 关键句；无注入时 system 不含「【已有口味画像」；有画像/补充时包含注入片段与优先级语句；`buildReduceMessages`/`buildGlobalMessages` 的 JSON 数组与全局补充段。
2. **chunker**：5 章×3006 字 → 2 块（第 1–3 章、第 4–5 章）、`charCount≤10000`、块 2 以块 1 末尾 300 字 + `……` 开头；overlap=0 无 `……`；超长单章 ≥3 块且每块 `chapterId='第 1 章 · 长章'`；空章节跳过/空数组。
3. **validate**：引文逐字（去空白）校验、跨章不通过、出处覆盖、`sanitizeQuotes` 去重/上限；01 清洗（无效引文/无引文条目丢弃、avoids 需引文、统计、`degraded`）；02 清洗（overall 必填与 >60 截断 warning、frequency 夹取、strength 归一、`userSupplement` 保留、`degraded`、统计）；03 清洗（confidence/books 归一、去重、多样性提示兜底、样本较少提示、缺失分类 warning）；`extractExamplesFromProfile`（plot_type 在前、去重、过短跳过）；报告 Markdown 结构/降级/补充说明/示例提示。
4. **端到端单书**（mock 上游 + 真实 HTTP）：导入 → 202 分析 → 任务完成（map/reduce/global 各 1 次，例句 embedding 1 批次）；档案字段与全部引文逐字匹配 `SAMPLE_TXT`；报告 JSON/raw；详情/分析状态/任务；例句列表（有向量、无 vector 字段）；检索 hybrid/vector/local；全局画像（真实、来源书、摘要）；任务列表按书过滤；**重新分析**（`updateGlobal:false`）成功、例句整体替换不重复、不再次调用 03、任务列表累积为 2。
5. **补充优先与全局注入**：无已分析书 rebuild → `NO_ANALYZED_BOOKS`；PATCH 补充说明（及非法 PATCH 400）；分析 `updateGlobal:false` → 跳过全局、map prompt 含本书补充/无已画像占位；手动 rebuild 成功；第二本书分析自动注入已有全局画像（system 含摘要与优先级语句）并自动更新全局（books=2）；全局 supplement 保存/重建使用/长度校验。
6. **重试与降级/失败/未配置**：`invalidFirstMap` → map 调用 2 次、`stats.mapRetries=1`、无降级；`invalidAlwaysMap` → map 2 次后档案四层为空、degraded.map/reduce=true、任务仍 completed；全部分块 400 → 任务 failed `ANALYSIS_FAILED`、meta.status=failed、lastError、profile 404；未配置 LLM → analyze 400 `MODEL_NOT_CONFIGURED` 且不建任务、rebuild 400。
7. **embedding 失败降级与 /taste/embed**：`failEmbedding` → 分析完成、31 条例句无向量、warning、`degraded.embeddingFailed`；vector 检索 502 `MODEL_UPSTREAM_ERROR`、auto 回退本地带 warning；embedding 恢复但无向量时 vector → `VECTOR_INDEX_EMPTY`；`POST /taste/embed {bookId}` → embedded=count、stats.withVector 同步、vectors.json 清单刷新；vector 检索成功；再次 embed → embedded 0。
8. **provider=local**：设置 embedding.provider=local 后分析不调用 embedding（embedCalls=0）、examples.skipped='provider_local'、auto→local、vector→`EMBEDDING_NOT_CONFIGURED`、/taste/embed 400。

## 调用方式 / 依赖
`node --test tests/pipeline.test.mjs`；依赖 `./helpers.mjs`（`createTasteMockHandler`、`startMockUpstream`、`startTestApp`、`modelEnv`、`waitForTask`、`makeEpubBuffer`? 否、`ROOT`、`SAMPLE_TXT`）、`../src/taste/{prompts,chunker,validate,exampleExtract,report,demo}.js`。每个端到端用例独立 mock 上游 + 临时数据目录，finally 关闭并清理。

## 数据流
API 请求 → 真实 `createApp` 路由/任务 → `BookAnalyzer` → `LLMAdapter`/`EmbeddingAdapter` 经 HTTP 到 mock 上游（`createTasteMockHandler` 从块正文截取真实句子作为引文）→ 档案/例句/全局写入临时 `data/` → 断言响应与磁盘文件。

## 示例
```js
const state = {};
const mock = createTasteMockHandler({ state });
const upstream = await startMockUpstream(mock.handler);
const ctx = await startTestApp({ env: modelEnv(upstream) });
// 导入 SAMPLE_TXT → analyze → waitForTask → 校验 profile 引文与文件
```

## 限制 / 备注
mock 模型的 01/02/03 输出是脚本化的，不能代表真实模型质量/长度波动；真实模型行为由 `tests/smoke/real-api.mjs` 验证。部分断言会随提示词/降级策略调整而更新（例如 02 的条目统计）。测试中 `assert` 较多，失败时先看 `node --test --test-name-pattern` 定位用例。

---

## v0.2.0 阶段 2 增补
- 旧整本流程用例的 'POST /books/:id/analyze' 请求体显式加 'mode:'whole''（逐章已成为默认模式）；断言与 mock 输出未变。整本模式回归（01 分块 → 02 汇总 → 03 全局、补充优先、无效引文降级、Embedding 失败降级、未配置）全部保持通过。
