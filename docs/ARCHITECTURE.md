# 架构与数据流（docs/ARCHITECTURE.md）

> 范围：里程碑 1（基础层、数据层、书库、插件、模型适配、口味分析、例句检索、本地 API、测试）。正式前端工作台、作品创作、PDF/DOCX 解析插件为后续里程碑。

## 1. 全貌

```
浏览器（占位页 public/ 或未来的原生前端）        其它本机应用（Node/Python/…）
                 │ 同源 fetch / EventSource              │ REST + SSE（可选 Bearer Token）
                 └──────────────────────┬─────────────────┘
                                        ▼
                         server.js  →  src/app.js（createApp）
   安全头 → Host/Origin 校验 → API Token → Router(/api/v1) / 静态文件(public) → 统一错误
        │             │            │             │               │
        ▼             ▼            ▼             ▼               ▼
    SettingsStore  BookStore /  PluginManager  LLMAdapter     TaskManager + EventHub
    (defaults←env  ImportService + MarketManager EmbeddingAdapter (data/tasks, SSE 频道
     ←saved)      FormatRegistry             ImageAdapter      task:/book:/global)
        │             │            │             │               │
        │             ▼            ▼             ▼               ▼
        │        BookAnalyzer（01 map → 02 reduce → profile/report → 例句/向量 → 03 全局）
        │             │                 │
        │             ▼                 ▼
        │        GlobalTasteService  ExamplesStore + ExampleSearch
        │        (data/taste/global) (data/taste/examples + BM25/向量/混合)
        ▼
   data/settings.json、data/books/<id>/、data/taste/、data/plugins/、data/images/、data/projects/
```

设计原则：**纯 Node.js 标准库、零第三方依赖、ESM、无构建步骤**；单进程、只监听 `127.0.0.1`；数据全部落本地 `data/`；同步/异步长任务用持久化任务 + SSE 通知；错误统一归一化。

## 2. 启动与依赖装配（`server.js` → `src/app.js` `createApp`）

1. `server.js` 读取项目根 `.env.local`（`loadEnvFile`，不覆盖已存在的环境变量），调用 `createApp({ rootDir, dataDir, env })`。
2. `createApp` 解析 `rootDir` / `dataDir`（默认 `<root>/data`，可用 `DEEPFIN_DATA_DIR`）/ `publicDir`，创建数据子目录：`books/ taste/ tasks/ plugins/ images/ projects/`。
3. 依次装配：
   - `SettingsStore`（读 `data/settings.json`，登记密钥到 logger 脱敏表）
   - `KeyedLock`、`EventHub`（心跳 15s）、`TaskManager`（加载 `data/tasks/`，运行中任务标 `interrupted`）
   - `FormatRegistry` 注册内置 `txt`、`epub`
   - `PluginManager.init()`（按 `plugins-state.json` 自动加载启用的插件）
   - `MarketManager`
   - `BookStore`、`ImportService`
   - `LLMAdapter`、`EmbeddingAdapter`、`ImageAdapter`
   - `ExamplesStore`、`GlobalTasteService`、`ExampleSearch`、`BookAnalyzer`、`DemoSeeder`
   - `Router` 注册所有 `/api/v1` 路由
4. `app.start({ port, host:'127.0.0.1' })` 监听；`app.close()` 关闭 SSE → 关闭 HTTP → 刷新任务写盘。
5. 测试可注入 `{ rootDir, dataDir, publicDir, env, fetchImpl, logger, now, version }`，端口传 `0`。

## 3. 请求生命周期（`src/app.js` `handle`）

1. 所有响应先加安全头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-origin`、`Permissions-Policy`、`Content-Security-Policy`（API：`default-src 'none'; frame-ancestors 'none'`；HTML：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`）。
2. **Host 校验**：`Host` 必须是 `127.0.0.1` / `localhost` / `[::1]`（可带端口），否则 `403 FORBIDDEN_HOST`。
3. 解析 URL。`/api/...` 走 API：
   - 写方法（非 GET/HEAD）若带 `Origin`，其 host 必须等于请求 `Host`，否则 `403 FORBIDDEN_HOST`（同源校验，补足不启用 CORS 的 CSRF 面）。
   - 若 `apiToken.enabled` 且路径不是 `/api/v1/health`：读取 `Authorization: Bearer <token>`；仅 GET 的 SSE 路径（`/api/v1/events`、`/api/v1/tasks/:id/events`）允许 `?token=`；`timingSafeEqual` 比较；失败 `401 UNAUTHORIZED`。
   - `Router.match`：无匹配 `404 NOT_FOUND`；路径匹配但方法不允许 `405 METHOD_NOT_ALLOWED` + `Allow` 头。
   - 处理器抛出的 `AppError` 经 `sendError` 输出 `{ok:false,error:{code,message,details?}}`；未知异常记日志并输出 `INTERNAL_ERROR`（不泄露堆栈/内部信息）。
4. 非 `/api` 路径：`serveStatic` 仅处理 GET/HEAD；`resolveStaticPath` 拒绝 `..`、编码穿越、盘符、NUL，解析结果必须在 `publicDir` 内；HTML 套用 HTML CSP；未命中返回 JSON 404。

**统一响应**：成功 `{ ok: true, data: ... }`；失败 `{ ok: false, error: { code, message, details? } }`，`Cache-Control: no-store`。

## 4. 配置与设置（`src/config/`）

- 合并：`DEFAULT_SETTINGS` ← `buildEnvLayer(env)`（`LLM_*`/`DEEPSEEK_*`、`IMAGE_*`、`EMBEDDING_*`、`PORT`、`MARKET_REGISTRY_URL`）← `data/settings.json`。
- 密钥（`textModel.apiKey`、`imageModel.apiKey`、`embedding.apiKey`、`apiToken.token`）只回显 `*Configured` + `*Masked`；公开视图里字段为 `''`。
- 更新语义：省略/`__KEEP__` 保留；`''` 清空（并在 saved 层覆盖 env）；非空设置新值。更新前 `sanitizeSettingsPatch` 白名单 + 类型/范围/URL/枚举校验 + 跨字段校验（分块参数关系、启用 apiToken 必须有 ≥8 位 token）；写盘使用串行锁。
- `SettingsStore.getSecrets()` 返回生效密钥，用于给 logger 注册脱敏。

## 5. 数据目录与模型

```
data/
├─ settings.json            UI/API 保存的设置层（只含显式保存的键；密钥可能在此，勿入库）
├─ books/<bookId>/
│   ├─ meta.json            书名/作者/格式/章数/字数/状态 pending|analyzing|analyzed|failed/analysis{lastAnalyzedAt,supplement,model,overall,activeTaskId,lastError,degraded,globalUpdate}/sample/tags…
│   ├─ source.<ext>         导入的原始文件字节（原样保存）
│   ├─ chapters.json        [{id,index,title,content,charCount}]
│   ├─ profile.json         单书口味档案（02 清洗后 + stats/degraded/warnings/统计）
│   ├─ extractions.json     01 各分块抽取记录（ok/degraded/failed + stats + extraction）
│   ├─ report.md            可读 Markdown 报告
│   └─ vectors.json         该书例句向量清单（embeddingModel/dimensions/count/exampleIds/skipped/error）
├─ taste/
│   ├─ global.json          全局「我的口味」+ userSupplement + books + model + sample + warnings
│   └─ examples.json        例句库（全局）：[{id,bookId,bookTitle,kind,type,text,source,createdAt,sample,vector?,embeddingModel?}]
├─ tasks/<taskId>.json      任务（book_analysis / taste_rebuild）
├─ plugins/<pluginId>/      插件文件 + plugins-state.json（enabled/installedAt/source/version）
├─ images/                  画图适配器产物（文件名随机、按 MIME 扩展名；本里程碑仅测试/适配器使用）
└─ projects/                预留（后续里程碑）
```

- **原子写**（`src/core/atomic.js`）：同目录临时文件 → 写 → fsync（测试可关）→ rename 重试；`readJson` 对损坏内容抛 `DATA_CORRUPT`。
- **ID**：`newId(prefix)`；书籍目录名用正则白名单校验，拒绝路径穿越。
- **锁**（`KeyedLock`）：`book:<id>`（meta/章节写）、`analyze:<bookId>`（发起分析互斥，防并发重复创建任务）、`taste:rebuild`（全局重建任务创建互斥）、`taste:examples`（例句库写）、`taste:global`（全局画像写/重建）。不同 key 并行。

## 6. 书库导入管线

```
POST /books/import（raw 或 multipart） → readImportPayload（大小上限 security.maxImportBytes）
  → ImportService.importBook({buffer, filename, format?, title?, author?})
      → 扩展名/强制格式 → FormatRegistry.getByExtension()
          ├─ 命中内置 txt  → parseTxt：编码检测 → 章节切分（标题行/长度回退）→ 元信息嗅探
          ├─ 命中内置 epub → parseEpub：ZIP 解包（stored/deflate）→ container.xml → OPF 元数据/manifest/spine → nav/NCX 目录 → XHTML 转文本
          ├─ 命中插件格式   → plugin.parse(buffer, ctx)
          ├─ 未命中且是 .pdf/.docx → FORMAT_PLUGIN_REQUIRED（415，details 带 pluginId 与提示）
          └─ 其他 → FORMAT_UNSUPPORTED（415）
      → 校验 chapters 非空/≤10000 → BookStore.create() 写 source、chapters.json、meta.json（status=pending）
```

- TXT 编码：UTF-8 BOM、UTF-16 LE/BE BOM、无 BOM 的 UTF-16 零字节启发式、严格 UTF-8、GB18030/GBK/Big5、宽松回退；回退时写入 `warnings`。
- 章节切分：`第X章/卷/节/回/部/篇/集`（允许「第 12 卷」空格）、`Chapter N`、序章/楔子/番外等；卷首归入「卷首」章节；空标题章节丢弃；无标题按 6000 字阈值回退切分（约 3000 字/部分）；超 15000 字单章再细分。重名标题且有正文时保留。
- EPUB：仅支持非加密 ZIP（stored/deflate）、非 ZIP64，条目/解压大小上限；路径归一化拒绝越界；nav 优先，其次 NCX（扫描全部 navPoint 开始标签，支持嵌套；子项标题优先于父级卷名，带 `#fragment` 的子节不覆盖章名），最后回退正文标题/自动编号。
- 章节 API：列表（分页、摘要）、单章正文、重命名；书列表（status/q 过滤）；删除书会同时删除该书例句（`ExamplesStore.removeForBook`），分析进行中拒绝删除（409）。

## 7. 插件系统与市场

- **安装**：`data/plugins/<id>/`，状态文件 `plugins-state.json`。ZIP 安装（市场下载或 `POST /plugins/upload`）：`readZipEntries` 限制（≤500 条目、单条 10MB、总计 30MB、包 ≤20MB）→ 路径归一化（拒绝绝对路径、`..`、盘符/冒号、NUL、重复条目）→ 根目录必须有 `manifest.json` → `validateManifest`（id 规则、语义化版本、apiVersion 主版本 = 1、`entry` 相对路径 `.js/.mjs`）→ 要求 zip 中存在 `entry` → 解压到 `.staging-*` 再 rename 到 `<id>/` → 记状态 → 加载启用。加载失败则回滚目录/状态/格式注册。
- **加载**：同进程动态 `import(fileURL + '?v=…')`（cache-bust），取 `activate`（或 default），传入 `createPluginContext` 生成的上下文：`plugin{id,name,version,dir}`、`host{name,apiVersion}`、`logger`、`registerBookFormat(spec)`。格式经 `FormatRegistry.register({source:'plugin', pluginId})` 注册；启用/加载前先按 pluginId 注销旧格式。
- **失败隔离**：启动时逐个加载启用插件，单个失败只把 runtime 标为 `error` 并记日志，不影响宿主与其他插件；`list()` 暴露 `status: loaded|disabled|error|missing`、`error`、`formats`。
- **禁用/卸载**：`formats.unregisterByPlugin(id)`；卸载删除目录与状态。API 统一走 PluginManager 串行队列。
- **市场**：`MarketManager._loadRegistry()` 读取 `market.registryUrl`（`http(s)` 用注入 fetch + 超时；否则解析为项目根相对路径/绝对路径）。校验 `{plugins:[…]}` 与条目 `id/name`；`downloadUrl` 支持绝对 http(s) 或相对注册表位置（URL 相对或本地目录，本地拒绝 `..` 越出市场目录）。`list()` 合并已安装状态并给出 `installable/installed/installedVersion/updateAvailable`；`install(id)`：占位（`available:false`）返回 `PLUGIN_NOT_AVAILABLE`(409)，下载（≤20MB）→ `plugins.installZip({expectedId})`。注册表读取失败 `MARKET_UNAVAILABLE`(502)、结构非法 `MARKET_INVALID`(502)。
- 示例：`examples/plugins/example-markdown-format`（`activate` 注册 `markdown` 格式），`scripts/build-market.mjs` 生成 zip 与 `examples/market/registry.json`（含 `deepfin.pdf`/`deepfin.docx` 占位）。
- **安全说明**：v1 插件与宿主同进程运行，`permissions` 只是声明，不提供隔离/沙箱；只安装可信插件。

## 8. 模型适配层

| 模块 | 关键行为 |
|---|---|
| `models/upstream.js` | `joinUrl`、`fetchText`（超时/中止、分类状态码、读取响应体）、`classifyHttpStatus`、`sanitizeUpstreamText`（抹密钥+截断）、`withRetry`（仅限流/超时/网络/5xx）、`parseUpstreamJson` |
| `LLMAdapter` | `chat`（非流式）、`chatJson/json`（`response_format=json_object`，上游不支持时自动去参数重试一次，`parseJsonLoose` 解析）、`chatStream`（SSE 增量 + `onDelta`，`[DONE]`，JSON 非 SSE 回退，首字前可重试）、`testConnection`（短对话）、`listModels`、`ensureConfigured`/`isConfigured`。模型取 `textModel.model`（flash）；`proModel` 仅设置项 |
| `EmbeddingAdapter` | `embed(texts,{batchSize=32,retries,timeoutMs})` → 分批 `/embeddings`，按 `index` 排序、校验数量与维度一致；`provider==='local'`/缺配置抛 `EMBEDDING_NOT_CONFIGURED`；`testConnection`、`ensureConfigured`；单条输入截断到 2000 字符 |
| `ImageAdapter` | `generate({prompt,negativePrompt,size='1024x1024',seed,n,model})` → `POST /images/generations`，body `image_size`/`batch_size`/可选 `negative_prompt`/`seed`，头 `X-Enable-Watermark: 0`；url 下载（重试 1 次、≤25MB、嗅探文件头）或 `b64_json` 解码；保存 `data/images/img_<ts>_<rand>.<ext>`；主模型失败（400/401 除外，按可回退错误集合）用 `fallbackModel` 重试一次并标记 `fallbackUsed`；`listModels`、`testConnection`（只列模型、不发图，零成本） |

错误归一化（对外）：`MODEL_NOT_CONFIGURED`(400) / `MODEL_AUTH_FAILED`(502) / `MODEL_RATE_LIMITED`(429) / `MODEL_TIMEOUT`(504) / `MODEL_NETWORK_ERROR`(502) / `MODEL_BAD_REQUEST`(400) / `MODEL_UPSTREAM_ERROR`(502) / `MODEL_BAD_RESPONSE`(502) / `EMBEDDING_NOT_CONFIGURED`(400)。上游错误片段经脱敏/截断后只放入 `details.upstreamStatus/upstreamMessage`。

## 9. 口味分析管线（核心）

### 9.1 提示词（`src/taste/prompts.js`）

- 直接采用 `research/prompts/01`（system/user）、`02`、`03` 的正文；另外把草案中「输出格式（JSON schema）」转写为 `MAP_SCHEMA_HINT / REDUCE_SCHEMA_HINT / GLOBAL_SCHEMA_HINT` 追加到对应 system 之后——因为草案模板写着“严格遵循给定 JSON 结构”，而 schema 单列在模板之外，真实模型必须收到它才能产出正确字段（真实 API 冒烟发现的必要补充，见 §15）。
- 注入片段（03 附带）：存在已有全局画像或本书补充时，追加到 01/02 system 末尾（schema 之后），明确「用户补充说明 > 本书原文证据 > 已有口味画像」，画像只是默认偏好、非硬限制。已有画像只取真实全局画像（`generatedAt && !sample`），压缩为 `{summary, style_prefs, plot_type_prefs, content_prefs, avoids, diversity_note}` JSON，超 2000 字符截断。
- 03 的 user 消息在 JSON 报告数组之后追加 `【用户全局补充说明（优先级最高）】`（草案 system 引用了 `{user_supplement_global}` 变量但 user 模板未列，这里补上）。

### 9.2 发起与任务（`BookAnalyzer.startAnalysis(bookId, {supplement?, updateGlobal?})`）

```
校验书存在 → llm.ensureConfigured()（未配置 400 MODEL_NOT_CONFIGURED，不建任务）
→ 校验 supplement(≤4000) / updateGlobal(boolean)
→ lock('analyze:<bookId>')：tasks.activeForBook 检查（有则 409 ANALYSIS_IN_PROGRESS）
   → 若给 supplement 则写入 meta.analysis.supplement
   → tasks.startTask('book_analysis', {bookId, title, updateGlobal}, runner) → 返回 task（HTTP 202）
```

`updateGlobal` 省略时取 `settings.analysis.updateGlobalByDefault`（默认 true）。

### 9.3 单书执行 `_run`

```
preparing：读 meta、chapters → makeQuoteValidator(chapters)（按章去除空白后的标准化原文）
        → buildBlocks(chapters, {targetChars, maxChars, overlapChars})：按章聚合至 6~10k，超 max 断块，
          单章超 max 用段落/句末切分；除首块外每块前缀“上一块末尾 overlapChars 字 + ……”，块 id block_1…；meta → analyzing(activeTaskId)
        → 取已有真实全局画像（injectionProfile）与本书 supplement
extracting（5%→65%）：对每个块：
        buildMapMessages → llm.chatJson(maxTokens 6000, temperature=analysis.temperature, retries=1)
        → sanitizeMapExtraction：
            · 每条引文去空白后必须是原文某章的子串（≥4 字），出处覆盖为实际章（第 N 章）；max 3 条/条
            · style/structure/content 需 observation+有效引文；avoids 需 observation 或 evidence 且有有效引文；plot_types 需 type+description+有效引文
            · 无有效引文条目整条丢弃；每层最多 12 条
            · 统计 quotesTotal/Kept/Dropped、entriesTotal/Kept/Dropped；有丢弃 → degraded
        → 若 degraded（引文无效或条目丢失）或有异常，按 analysis.maxMapRetries 重试该块（默认 1 次，总尝试≤4）
          每次保留“最优候选”（有效引文多 > 条目多 > 非降级）；MODEL_NOT_CONFIGURED/AUTH/RATE_LIMITED 直接中止任务
        → 记录 extractionRecord（ok/degraded/failed + stats + 抽取 JSON / 错误），每块后保存 extractions.json
        → 全部块失败 → ANALYSIS_FAILED（502，details 带 blocks/failed）
summarizing（68%→80%）：
        successes 超过 24 块时均匀抽样 → buildReduceMessages(成功块抽取 JSON, 已有画像, 补充)
        → llm.chatJson(maxTokens 6000) → sanitizeBookProfile：
            · overall 必填，>60 字截断并警告
            · style/structure/content：label+conclusion+有效引文；frequency 夹在 1..成功块数；按 frequency 降序
            · avoids：type+conclusion+有效引文，strength ∈ 强/弱（否则 弱）
            · plot_type_profiles：type+how_it_is_written+有效引文（≤16 条）
            · 其余同上丢弃+降级；user_supplement_applied 取模型值或存在补充
        → 若降级/异常按 maxMapRetries 重试取最优；全部失败 → ANALYSIS_FAILED
saving（80%）：组装 profile（schemaVersion、bookId、analyzedAt、model、overall、四层、plot_type_profiles、
        user_supplement_applied、userSupplement、stats、degraded{map,reduce,blocksFailed,quotesDropped,entriesDropped}、
        warnings、promptSources）→ 保存 profile.json 与 report.md
        → 提前 updateMeta：status=analyzed、lastAnalyzedAt、model、overall（使随后的 03 聚合能计入本书；activeTaskId 暂留）
examples（84%）：extractExamplesFromProfile(profile)：plot_type 在前，其后 style/structure/content/avoid；
        按去空白文本去重、长度≥6、最多 150 条 → ExamplesStore.replaceForBook()（删除该书旧例句后重建）
embedding（87%）：
        条件：embedding.provider !== 'local' && retrieval.mode !== 'local' && embedding.isConfigured()
        满足 → embedding.embed(例句文本)（batch 32）→ ExamplesStore.attachVectors(ids, vectors, model)；
             保存 vectors.json 清单 {embeddingModel, dimensions, count, exampleIds, attempted, skipped, error}
        失败 → 仅记 warning + degraded.embeddingFailed=true；例句保留（可 POST /taste/embed 补建）
updating_global（90%→98%，可选）：
        GlobalTasteService.update()（见 9.4），进度回传 90~98%；失败只记 warning + global.status='failed'
收尾：profile.warnings 合并全部 warning、stats.examples/embedded、globalUpdate → 再次保存 profile 与报告
      → updateMeta：activeTaskId=null、lastError=null、degraded、globalUpdate=status
      任务 result：{bookId, analyzedAt, profile:摘要, stats, warnings, degraded, examples:{count,embedded,embeddingModel,embeddingError,skipped}, global}
异常：_markFailure：meta.status = 已有档案 ? analyzed : failed；analysis.lastError={code,message,at}；activeTaskId=null；任务由 TaskManager 标 failed
```

**降级策略总结**
- 单块上游错误（非致命）：该块标 failed，继续其它块；无任何成功块才整体失败。
- 引文/条目校验失败：重试 → 仍失败则丢弃并保留档案，`degraded` 与 `warnings` 如实记录；不编造证据。
- embedding 失败：分析照常完成，overlay 检索回退 BM25（auto）或报错（vector）。
- 全局更新失败：不影响单书成功，warning + `global.status='failed'`，可稍后 `POST /taste/rebuild`。

### 9.4 全局画像（`GlobalTasteService.update`）

- 串行锁 `taste:global`。取 `BookStore.list()` 中 `!sample && analysis.lastAnalyzedAt` 的书 → 逐本读 `profile.json`（需有 overall）→ 无则 `NO_ANALYZED_BOOKS`(400)；`llm.ensureConfigured()`。
- 取精简报告 `{book,overall,style,structure,content,avoids,plot_type_profiles,user_supplement_applied}`，超过 30 本均匀抽样。
- `buildGlobalMessages({bookReports, userSupplementGlobal})` → `llm.chatJson(maxTokens 4096)` → `sanitizeGlobalProfile`：
  - `summary` 必填；四类偏好（`style_prefs.pref` / `plot_type_prefs.type` / `content_prefs.pref` / `avoids.type`）去重、最多 12 条、`confidence∈高/中/低`（否则 低）、`books` 夹在 1..bookCount；
  - `diversity_note` 必须包含「默认偏好」「硬性限制」，否则补前缀；`sample_size_note` 缺省“已聚合 N 本书”，N≤2 时补“（样本较少，结论待更多书确认）”；
  - 空分类记 warnings/degraded。
- 组装并原子写 `data/taste/global.json`：`generatedAt`、`updatedAt`、`books:[{bookId,title,author,analyzedAt,sample:false}]`、`sourceBookIds`、`userSupplement/supplementUpdatedAt`、`user_supplement_applied`、`model`、`sample:false`、`warnings`、`degraded`。
- `setSupplement` 单独保存全局补充说明（不触发归纳）；`seedSample` 只在没有真实画像时写示例画像；`injectionProfile` 只返回真实非示例画像。

### 9.5 示例数据（`DemoSeeder.seed`，不调用模型）

- 内置原创示例书《雾港来信（示例）》（3 章约 1100 字，`src/taste/demo.js` 中 `SAMPLE_CHAPTERS`），首次 seed 用 `ImportService.importBook` 导入后标 `sample:true`；引文用 `pickQuote()` 从正文逐字截取并经 `makeQuoteValidator` 断言。
- 写示例档案（4 层 + 2 情节类型）、报告、例句（`sample:true`，不生成向量）、`vectors.json`、meta；调用 `GlobalTasteService.seedSample`（若无真实全局画像）。重复调用幂等：不重复建书、不重复例句；已有真实全局画像时保留（返回 `globalSeeded:false`）。

## 10. 例句库与检索

- **ExamplesStore**（`data/taste/examples.json`）：`replaceForBook`（先删后加）、`removeForBook`、`attachVectors`、`missingVectors({bookId, model, includeSample})`（无向量或 `embeddingModel !== model` 视为缺失）、`list`（默认排除 `sample`，对外去除向量、附 `hasVector`）、`stats`（types/kinds/embeddingModels/withVector/sample）。
- **ExampleSearch.search({q,type,kind,mode,limit,bookId,includeSample})**：过滤候选（默认排除示例）→ 求有效模式：
  - `mode=local` 或（`auto` 且 embedding 未配置）→ BM25（索引文本 = `type + ' ' + text`，中文二元组 + 停用词）→ top N，`scores.bm25`。
  - `mode=auto` 且 embedding 已配置 → 查询向量 → 候选按长度一致且 `embeddingModel === 当前模型` 过滤：
    - 有向量 → 向量余弦与 BM25 各自 max 归一化后加权（向量 0.7、BM25 0.3），`mode='hybrid'`，`scores.vector/bm25`；
    - 无向量 → 回退本地 BM25，`mode='local'`，`warning.code=VECTOR_INDEX_EMPTY`；
    - embedding 调用失败 → 回退本地，`warning` 带原错误码。
  - `mode=vector`：未配置 embedding → `EMBEDDING_NOT_CONFIGURED`(400)；查询失败 → 原错误（如 502）；无匹配模型向量 → `VECTOR_INDEX_EMPTY`(400)；成功 → 余弦 top N（`skippedWithoutVector` 记录被跳过的候选数）。
- 向量由 `POST /taste/embed` 补建（只处理缺失项，非示例），刷新受影响书的 `vectors.json`。
- 已知：更换 embedding 模型后旧向量失配，需要重新 `taste/embed`（或重新分析）在当前模型下生成新向量。

## 11. 任务与 SSE

- `TaskManager.startTask(type, meta, runner)`：`create`（queued，落盘）→ 微任务执行 → `progress(1, starting)` → `runner(ctrl)`（ctrl.progress/update）→ 成功 `complete(result)` / 异常 `fail(error)`。每次状态变化：写 `data/tasks/<id>.json`，并向 `EventHub` 发布：`task:<id>`、`book:<bookId>`（若有）、`global`（progress 事件可被 `meta.broadcastProgress=false` 抑制；`taste_rebuild` 任务设了该项）。
- 事件信封：`{id, type, channel, ts, taskId, taskType, status, progress, stage, message, ...extra}`；`completed` 带 `result`，`failed` 带 `error`。
- SSE 端点：
  - `GET /api/v1/events?channel=global|book:<id>|task:<id>`：先订阅，随后写 `event: ready`。
  - `GET /api/v1/tasks/:id/events`：订阅后立即写 `event: snapshot`（当前任务完整对象），随后接收增量事件；任务不存在先返回 404。
  - 帧格式：`id:`（事件中心序号）/`event:`/`data: JSON`；心跳 `: ping` 每 15s；连接关闭清理订阅者。
  - SSE 响应与 API 一样安全头；`Cache-Control: no-cache, no-transform`、`Connection: keep-alive`、`X-Accel-Buffering: no`。
- 重启恢复：`TaskManager.init()` 读取 `data/tasks/*.json`，非终态任务标记 `interrupted`（error.code=TASK_INTERRUPTED）。本里程碑不提供取消/暂停。

## 12. 安全与隐私

- 网络面：只绑定 `127.0.0.1`；Host/Origin 校验；无 CORS 头；Token 可选；不发起更新检查/遥测。只有模型适配器会按配置访问上游（DeepSeek / 硅基流动 / 用户自填 embedding / 市场 URL），且只在用户操作触发时访问。
- 数据面：只写 `data/`（或 `DEEPFIN_DATA_DIR`）；不写系统目录；`.env.local` 与 `data/` 在 `.gitignore`；日志写 stderr，经密钥脱敏。
- 内容安全：静态页 CSP 禁内联脚本/样式；HTML 转义由前端安全使用 `textContent`（占位页 `public/app.js` 全部用 `textContent`）。
- 输入面：导入大小、章节数、ZIP 限制、插件清单/路径校验、请求体大小上限、查询参数范围校验、路径穿越拒绝。

## 13. 关键取舍记录

| 决策 | 原因 |
|---|---|
| 零依赖 Node 标准库 | 本地工具可离线/长期可维护；安装即用；避免供应链与原生模块（sharp/sqlite 等）问题 |
| ESM 插件同进程加载 | 无需子进程 IPC 即可注册书籍格式；v1 接受“无可信沙箱”的限制并文档化；ZIP 安装时校验路径与 manifest |
| JSON 文件存储 + 原子写 + KeyedLock | 数据规模（个人书库/例句库）小；方便备份/查看；避免引入数据库依赖 |
| 引文校验去空白后子串匹配 | 防止模型“润色引用”；模型换行/空格差异不影响判定；出处以实际章节覆盖 |
| 不采用把 schema 写进 base system 常量 | 保持 research 系统提示词逐字一致，schema 作为“输出格式”部分在构建 messages 时追加 |
| 示例数据 `sample:true` 隔离 | UI 走查数据不能污染真实口味画像、03 聚合和检索 |
| 全局更新在单书任务末尾同步执行 | 不额外建任务/排队；失败不拖垮单书；提前写 `lastAnalyzedAt` 保证 03 计入本书 |
| 画图测试只列模型 | 发图会花钱；`/models/test {kind:'image'}` 只验证连通、密钥与模型列表 |
| API Token 默认关闭 | 本机单用户使用零门槛；开启后除 health 外全部保护，SSE 特例支持 `?token=` |

## 14. 后续里程碑的扩展点

- 前端：`public/` 可直接替换/扩展为原生 SPA，同源调用 `/api/v1` 与 `/api/v1/events`；E/F token 已在 `public/styles.css` 起步。
- 作品与创作（04–09 提示词）：在 `data/projects/` 上新增存储与路由；沿用 `LLMAdapter.chat/chatJson/chatStream`、`ExampleSearch.search`（检索例句注入）、`GlobalTasteService.injectionProfile`、任务/SSE 机制。
- 人物图鉴与画图：接 `ImageAdapter.generate()`，图片已在 `data/images/`；可加静态图片路由（走 `resolveStaticPath` 同思路限定 data/images）。
- PDF/DOCX 插件：实现 `activate` 注册 `bookFormat` 并发布 zip + 更新市场注册表；宿主无需改动即可导入与错误提示切换。
- 任务取消/并发控制：在 `TaskManager` 增加 cancel 信号与 `AbortController` 透传到 LLMAdapter 的 `signal`。
- 插件沙箱：可改为 worker/子进程 + 权限清单；当前接口（context.registerBookFormat）可保持不变。

## 15. 实现过程中的真实接口发现（记录）

- 首次真实冒烟在 02 汇总阶段失败：`ANALYSIS_FAILED 单书汇总结果缺少 overall（总体画像）`。原因是草案的 System 模板写明“严格遵循给定 JSON 结构”，但 JSON schema 单列在草案正文、未包含在代码最初的 messages 中，真实模型自行选择了其它字段。修复：把草案的 JSON schema 转写为 `*_SCHEMA_HINT`（含每层条数/长度上限）追加到 01/02/03 的 system（注入片段仍保持在末尾）；并在 schema 提示中限制每层条数与文本长度。
- 第二次冒烟在 01 分块阶段失败（单块两次尝试均未产出有效结果，`ANALYSIS_FAILED`）。排查：`deepseek-flash` 在该 schema 下输出约 4400 completion tokens，`max_tokens=6000` 有截断 JSON 的风险，截断后 JSON 无法解析；同时模型输出详略波动较大。修复：01/02 的 `max_tokens` 提到 8192、03 提到 6000，schema 提示限制每层 1~5/3~6 条、单条结论 ≤50/60 字、引文 1~2 条。之后真实冒烟通过（10/10 步，约 6 次上游请求，耗时约 30s；01 单块一次通过，37 条引文全部通过校验；02 产出 6+5+5+3 条四层结论与 4 个情节类型；03 全局画像成功；31 条例句全部生成 1024 维向量，hybrid 检索 Top1 为「克制留白」）。
- 真实模型偶有把说话人写错（如把“他说”写成“她说”）的引文：引文子串校验会把它丢弃并触发重试；仍失败则标注 degraded，不编造证据。
- 测试方面：mock 上游不能替代真实接口验证；`npm run smoke:real` 的结果保存在 `tests/smoke/last-smoke-result.json`（已 gitignore）。
