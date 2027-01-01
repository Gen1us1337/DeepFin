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

## 16. 里程碑 2：创作引擎 / 人物图鉴与生图 / 人设口吻 / 自动更新检查

### 16.1 模块与装配（src/app.js）

- 新增创作模块（`src/creation/`）：`prompts.js`（04~09 + 配套提示词与消息构建）、`validate.js`（模型输出清洗）、`context.js`（口味/圣经/前情/人物/伏笔/例句/原书素材装配）、`projectService.js`、`bibleService.js`、`outlineService.js`、`chapterService.js`、`consistencyService.js`、`chatService.js`、`characterService.js`、`autoWriteService.js`、`personaStore.js`、`personaService.js`。
- 新增存储：`src/storage/projectStore.js`（`data/projects/<id>/`）；更新检查：`src/update/updateChecker.js`（`data/update-state.json`）。
- 路由：`src/api/routes.projects.js`（作品/大纲/章节/对话/自动连写/导出/媒体）、`src/api/routes.creation.js`（故事圣经/人物/人设/更新检查），由 `routes.js` 的 `registerRoutes` 注册。
- `createApp` 装配顺序：settings → lock/hub/tasks → formats/plugins/market → bookStore → llm/embedding/image → personaStore/personaService → examples/globalTaste/exampleSearch/analyzer/demo（analyzer、globalTaste 注入 personaService）→ projectStore → projectService → bibleService → outlineService → chapterService → consistencyService → chatService → characterService → autoWriteService → updateChecker（非阻塞定时）→ 路由。`close()` 同步停止 updateChecker。
- 鉴权：Token 开启时，`?token=` 仅对 GET 的 SSE（`/events`、`/tasks/:id/events`）与受控媒体（`/projects/:id/media/:file`）放行；其余需要 Bearer。

### 16.2 项目数据布局与并发

`data/projects/<projectId>/`：`project.json`、`outline.json`、`story-bible.json`、`chapters.json`、`summary.json`、`messages.json`、`autowrite.json`、`versions/<chapterId>.json`（≤200 版）、`images/<file>`（png/jpg/jpeg/webp 白名单）；全局 `data/personas.json`、`data/update-state.json`。写操作全部原子写（临时文件 + rename）。

锁 key（`KeyedLock` 不可重入，顺序获取，禁止嵌套同 key）：
- `project:<projectId>`：ProjectStore 的一切写操作；
- `outline:<projectId>`：大纲生成任务的创建/互斥检查；
- `chapter:<projectId>:<chapterId>`：单章生成/编辑/保存/恢复；
- `characters:<projectId>`：人物图鉴提取；
- `bible:<projectId>`：故事圣经 LLM 更新；
- `autowrite:<projectId>`：自动连写 start/pause/resume/cancel/getState 的状态检查与状态转换（控制表内存对象另存每作品）；
- `personas`：人设文件写入；`taste:rebuild` / `analysis:<bookId>` 等沿用里程碑 1。
- 死锁规避示例：`ChapterService._commit` 先 `store.mutateChapters`（project 锁内改章节）完成后再 `store.appendVersion`（再次获取 project 锁，顺序而非嵌套）；`AutoWriteService` 在持有 `autowrite:<id>` 锁时用内部 `_buildState` 而不是 `getState`。

### 16.3 上下文装配优先级（05 章节生成）

按提示词顺序固定：① 用户当前要求（instructions / 对话消息，最高）→ ② 本章大纲（目标/关键事件/钩子/预计字数）→ ③ 故事圣经相关条目（出场上舞台人物卡 ≤5 人、相关伏笔、世界观规则、圣经紧凑文本）→ ④ 前情滚动摘要（`summary.bookSummary` + 最近 3 章摘要 + 上一章结尾约 800 字；构建时取章节 index 之前的）→ ⑤ 口味档案（按 `profileIds` 顺序 + 权重，≤6000 字；'global' 为全局「我的口味」，其余为单书档案；示例档案标「示例」）→ ⑥ 检索例句（`ExampleSearch.search mode:'auto' limit 2~4`，按章节标题/目标/事件/用户要求查询；失败回退 local→空；含示例档案时 includeSample=true）→ ⑦ 通用写作准则（系统提示词）。同人模式额外注入原书身份/总体口味 + 按查询 BM25 检索的原书段落组（≤1700 字）；原创模式只注入口味情节类型的风格参照（04）或不注入原书（05）。08 编辑沿用圣经/前情/口味/原书素材 + 操作边界（续写只输出新增部分；重写保持情节点；扩写不改情节只加细节；润色不改情节与信息量）。06 自检注入正文（≤12000 字）、本章大纲、圣经（≤5200 字）、前情、口味。真实模型下这些文本块均有字符上限，避免上下文溢出。

### 16.4 大纲与故事圣经数据流

- `OutlineService.startGenerate`（任务 `outline_generate`）→ 04 提示词 → `chatJson`（maxTokens 8192）→ `sanitizeOutline`（无效 JSON/结构缺失 → 重试 1 次）→ 生成卷/章节 id 与全局 index → 替换 `chapters.json`、清理被移除章节版本文件、保存 `outline.json`（collab: confirmedAt=null；auto: 自动确认）、`bibleService.buildFromOutline`（保留旧图片/历史；由大纲标题/目标/事件推断人物 appearIn）、重置 `summary.json`、project.status→writing。任务事件带 meta.projectId → `project:<id>` 频道。
- `PUT outline`：volumes 校验（1..20 卷、每卷≥1 章、总章≤100），保留同 id 章节正文/版本，否则新建；collab 编辑后必须重新确认；storyCore/mainPlot/foreshadowing 同步到 story-bible 并写 history `outline_edit`。`POST outline/confirm` 写 confirmedAt。`assertCanWrite` 是章节生成与自动连写的唯一入口校验（无大纲 404、collab 未确认 409）。
- 故事圣经结构：storyCore/mainPlot / characters（含 appearance/traits/relations/appearIn/currentState/plotFunction/short/detailed/image/imageHistory）/ world（规则/力量体系/地点/禁忌/entries）/ timeline / foreshadowing（planned→planted→advanced→resolved）/ history（≤50）。`updateFromChapter`（`bible:<pid>` 锁）：一次 LLM 调用同时产出章节摘要 + endingState + 人物增量 + 时间线 + 伏笔 + 世界观条目，`sanitizeBibleUpdate` 清洗后 `mergeBibleUpdate` 合并（人物按 name upsert；timeline 按 event+chapter 去重；foreshadowing 按内容匹配；world.entries 按 title upsert），`upsertChapterSummary` 更新 `summary.json`（chapterSummaries 按 chapterId upsert；bookSummary = 最近 6 章摘要拼接）。`PUT story-bible` 手动编辑保留旧记录 id/图片/历史，history source 'manual'。

### 16.5 章节、版本与对话式创作

- 05 生成：`targetWords = chapter.targetWords || project.chapterLength`；`max_tokens = clamp(targetWords×3+2000, 4096, 8192)`、temperature 0.85、timeout 240s、retries 1；`normalizeChapterContent` 去代码围栏/首行章标题/末尾「本章完」。08 编辑：continue 输出新增部分后由代码拼接（旧全文 + 空行 + 新增）；rewrite/expand/polish 输出整章；扩写目标取 instructions 中「N 字」否则约 1.5×；润色 >1.35× 或重写 <0.4× 给 warnings。所有落盘经 `_commit`：章节 content/wordCount/status='draft'/currentVersionId/consistency=null/generatedAt/updatedAt + 新版本（`v_…`，parentVersionId=上一版）→ `appendVersion`；版本上限 200。`restoreVersion` 把旧版本内容作为新版本（action restore, restoredFrom）不丢历史。手动 PUT 仅在正文变化时建版本（action save）。
- 对话式创作：`detectIntent` 规则（写下一章/续写/重写/扩写/润色/问句-问候-评价→reply/其余仅含明确编辑动词才 edit_custom）；`auto` 使用该识别；`custom` 强制按自定义要求写/改；默认选章规则见 API 文档；写/改调用 ChapterService（有锁），纯咨询调用 `CHAT_REPLY_SYSTEM`（最近 8 条消息 + 圣经/前情/口味 + 当前章大纲）；回复由本地模板或 LLM 生成，再按 personaChat 包装；草稿正文不经过口吻；每次成功追加 user+assistant 两条消息。
- 一致性自检：06 提示词 → chatJson（maxTokens 8192、temp 0.1）→ `sanitizeConsistency`（ok = 无阻断且无需改；仅建议仍 ok:true；quote 去空白子串校验 quoteVerified）；保存 chapter.consistency，不改正文；正文变动清空旧结果。

### 16.6 全自动连写状态机

- 状态持久化：`autowrite.json`（active/paused/cancelling/taskId/fromChapterId/currentChapterId/pending/written/skipped/result/warnings/lastError/interrupted）；内存控制表 `_controls: Map<projectId,{paused,cancelled,wake,abort,taskId}>`。
- `start`（锁 `autowrite:<pid>` + 任务 `auto_write`）：校验配置/大纲确认/无活动任务 → pending = 从 fromChapterId 起无正文章节 → 先写 active 状态 → 建任务 → 回填 taskId。`_run` 逐章：重新读章节并跳过已有正文（幂等）→ 生成（internal:true，signal；AbortController 保存在 control.abort）→ 自动一致性自检（若 `creation.autoConsistency`）→ 自动故事圣经/摘要更新（若 `creation.autoStoryBible`；失败/关闭时本地摘要兜底）→ 下一章。阶段：`auto_write|generating|consistency|bible_update|paused|finishing`；进度 `3 + round(92×(i+frac)/total)`，结束前 99；完成写回 active=false、result、completedAt。异常写 lastError 并抛给 TaskManager（failed）。finally 清理控制表。
- `pause`：置 paused 并写 autowrite.json；循环在下一章开始前 `_waitIfPaused`（阶段 paused，等待 resume/cancel 唤醒）；当前章及其写后步骤会完成。`resume`：清 paused 并唤醒。`cancel`：cancelled=true、abort 当前请求、唤醒等待；被 abort 的章节不落盘；任务以 `completed` + `result.cancelled=true` 结束。
- 陈旧状态收敛（`_reconcileLocked`）：state.active 但无控制对象且任务非 queued/running（如进程重启）→ active=false、interrupted=true、lastError TASK_INTERRUPTED（已写章节保留，重新 start 自动跳过）。
- 互斥：路由 `assertNoActiveTask`（PATCH/DELETE 项目、PUT outline、PUT/POST story-bible、characters/extract）抛 409 `AUTO_WRITE_IN_PROGRESS`（auto_write）或 `PROJECT_BUSY`（其它任务）；ChapterService.assertNoAutoWrite（generate/saveManual/restoreVersion，internal 除外）与 ChatService 写改类路径抛 409；只读与 chat 纯回复不拦截。

### 16.7 人物图鉴与形象图

- 07 提取：输入大纲摘要 + 圣经紧凑文本 + 最近 2 章已写正文（≤6000 字）；`chatJson`（maxTokens 8192、temp 0.25）→ sanitizeCharacterExtract → 合并（新人物追加；旧人物非空字段更新、数组合并去重、关系按 with 合并、保留图片/当前状态/已有详述/短介），suggestions 仅返回不自动应用；history source `characters_extract`。
- 形象图生成：本地确定性 `buildCharacterImagePrompt`（人物卡 + 作品题材 + 立绘质量词 + 用户补充，不调用 LLM）→ ImageAdapter（temp `data/images/`、X-Enable-Watermark: 0、主模型失败用 fallbackModel 重试一次）→ 尺寸链（默认 imageModel.characterSize=1024x1536 → 1024x1536 → 1024x1024 → 768x1024 → 512x512；仅 `MODEL_BAD_REQUEST` 换下一尺寸）→ 读取临时文件 → `store.writeImage` 写入 `data/projects/<id>/images/char_<cid>_<ts36>_<hex>.<ext>` → 删临时文件 → 更新 `character.image`（最新）、`imageHistory`（保留 20 条）、history `image_generate`。未配置画图 → 400 `IMAGE_MODEL_NOT_CONFIGURED`（不发起请求）。
- 上传：multipart（字段 file）或裸字节；上限 `security.maxImageBytes`（默认 8MB；multipart 多留 1MB 边界开销）；`sniffImageMime` 按魔数只接受 PNG/JPEG/WEBP；否则 400 IMAGE_INVALID；过大 413 PAYLOAD_TOO_LARGE；写入 images/ 并保留历史。
- 受控媒体：`GET /api/v1/projects/:id/media/:file` 使用 `ProjectStore.resolveImagePath`（文件名白名单 + 扩展名白名单 + 解析后必须位于 images/ 内）；非法/不存在 404；Cache-Control private, max-age=300；Token 开启时允许 ?token=。
- 详情里 appearances 由正文中人物姓名首次出现位置生成摘录（最多 12 条）；人物卡只给摘要字段，不返回详述全文/图片历史（详述走 detail）。

### 16.8 人设口吻

- `PersonaStore`（data/personas.json，锁 `personas`）：内置 `default`「默认编辑」始终存在且在首位、不可改删（400 PERSONA_BUILTIN）；自定义人设三字段（name≤40 / voiceDescription≤500 / exampleTone≤300）非空、id `p_…`、builtin:false；写操作整体原子写。
- `PersonaService.wrap`：解析开关（settings.personaReport/personaChat）→ 开关关闭：零 LLM 调用、原样返回；所配人设不存在时回落 default 并标 fallbackToDefault；开启：`buildPersonaMessages`（09：只换口吻、事实/长度/信息量不变）→ `llm.chat(temp 0.4, maxTokens 4096~8192, retries 1)` → `cleanPersonaOutput`；失败/空返回原文 + `applied:false` + `error`。调用点：BookAnalyzer（profile.overall，保留 overallOriginal）、GlobalTasteService.update（summary，保留 summaryOriginal）、ChatService（只包 reply，每次对话一次；草稿正文不经过）；自动连写不调用。`fallbackAfterDelete` 把仍指向被删人设的开关 personaId 改为 'default'（经 settings.update 持久化，开关 enabled 不变）。
- 设置：`personaReport/personaChat {enabled:boolean, personaId:'default'|p_…(1..64) }`；`settings.getPublic` 照常返回非密钥字段。

### 16.9 自动更新检查

- `UpdateChecker`：默认 URL `https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest`（repo 尚不存在 → GitHub 404 → `no_release`）；请求头 User-Agent DeepFin/<version>、Accept application/vnd.github+json；AbortController 超时 8s；404→no_release；网络/超时→offline；其它非 2xx/坏 JSON/坏版本→error；成功→ok + 版本比较 hasUpdate。缓存 data/update-state.json；force=0 在 24h 内且非 disabled 时返回缓存；autoUpdateCheck=false 且 force!=1 → disabled 不联网；force=1 总联网。并发 check 复用 in-flight Promise。`startScheduler`：setInterval(24h, unref) + setImmediate 立即检查（cache 过期且开关开启才真正联网）；app 在 `env.DEEPFIN_DISABLE_UPDATE_CHECK !== '1'` 时启动调度，close() 停止；`DEEPFIN_UPDATE_RELEASES_URL` 覆盖地址（测试用）。只检查不下载/覆盖。

### 16.10 里程碑 2 的真实接口发现与修复（记录）

- **思考型模型的 token 预算**：首次真实创作冒烟中 06 一致性自检失败（502 MODEL_BAD_RESPONSE，content 为空）。`deepseek-flash` 会先输出 reasoning，`max_tokens` 同时覆盖思考与正文：3200 被思考耗尽导致 content 为空。修复：06/07/圣经更新/对话回复提到 8192、口吻包装保底 4096、05 公式提高到 `targetWords×3+2000`（保底 4096）、08 各操作 `×3+1500`（保底 4096）。后续经 thinking 修复后通过（见下条与 README 真实冒烟记录）。
- 04 真实输出在 40s 左右（含思考），8192 预算下可完成 3 章大纲（人物 5、伏笔 5）；人物/大纲/章节名称由真实模型自由生成，清洗层只保证结构与长度。
- 真实 05 在 4096 预算下第 1 章约 581 字（目标 1000 字，模型提前收束）；续写/润色在 8192 预算下完成且正常给出「整章合并」版本；字数偏离由 warnings 提示，不做硬性截断（已知限制）。
- **关闭工具型调用的思考（thinking 参数）**：把 06 提到 8192 后第二次真实冒烟 06 仍在约 61s 后返回空 content（reasoning 再次耗尽预算）。直接探测 `.env.local` 的 `deepseek-flash`：请求体 `thinking:{type:'disabled'}` 被官方接口接受，`reasoning_tokens=0`、`reasoning_content` 为空、延迟下降；`enable_thinking:false`/`reasoning_effort` 无此效果；`max_tokens=16384` 亦被接受。修复：`LLMAdapter.chat` 新增可选 `thinking` 参数（`false` 时请求体带 `thinking:{type:'disabled'}`；默认不传保持原行为；若上游 400 提及 thinking 自动去掉重试一次）；06 自检、07 人物提取、故事圣经更新、对话纯回复、口吻包装传 `thinking:false` 并保留 4096~8192 预算；04/05/08 创作仍默认思考。第三次真实冒烟 13/13 步通过（116.4s）：04 大纲 36.2s（5 人物/5 伏笔）、05 第 1 章 1161 字（目标 1000，8.8s）、续写 2025 字、润色 1968 字、06 自检 6.0s（需改 2/建议 2，引文校验 2/4）、圣经更新 10.5s、07 提取 11.0s（6 人，建议 7）、画图 9.9s（HTTP 2 次：首次失败自动重试成功，最终 Z-Image-Turbo 1024x1536 PNG 1.78MB；估算 ¥0.1~0.2）、导出 2119 字符；DeepSeek 7 次 + embedding 3 次（免费）。真实自检结论会指出模型写作与大纲的偏差（本轮 2 条需改：结尾未落实“先寄出去”的决定、林晚拆钟过早），说明 06 提示词与引文校验按预期工作。
- 真实画图：Z-Image-Turbo 1024x1536 结果与成本见真实冒烟结果（约 ¥0.1/张；若尺寸被拒自动换尺寸；400 被拒不产生图片）。图片先落临时目录再复制到项目 images/ 并删除临时文件。
- 模拟测试中发现并修复：`inferAppearIn` 在未赋 index 的大纲章节上得到 NaN → 改用序号兜底并在 OutlineService 传入已编号 volumes；`context.js` 的 `strip` 误把 max 当文本导致口味档案显示成数字 → 修正；AutoWriteService 持锁调用 getState 的自死锁 → 改用 `_buildState`。这些均有自动化测试回归（`tests/creation.test.mjs`、`tests/projects-api.test.mjs`）。

### 16.11 已知限制（里程碑 2）

- 每一章的手动生成/对话改写不自动跑自检或更新圣经（需显式接口；只有自动连写按设置自动执行）。手动生成后滚动摘要可能滞后于最新正文（前情仍会带上一章结尾，故生成上下文可用）。
- 中断恢复：进程重启后不会自动续跑自动连写（状态收敛为 interrupted，已写章节保留，需要用户再次 POST auto-write 续写）；任务进度通过 TaskManager 持久化。
- 生成字数由模型控制，可能明显偏离目标字数（仅 warnings）；`deepseek-flash` 为思考型模型，响应较慢，长章节 max_tokens 上限 8192 可能不足 2500 字目标（会在 warnings/字数中反映）。
- 示例口味（demo seed）被选为写作参考时会注入「示例数据」标记的偏好；不参与真实分析的聚合与注入（沿用里程碑 1 约定），但可用于创作演示/测试。
- 图片上传只按文件头魔数与大小校验，不解码图片、不校验尺寸/完整性；没有删除图片 API（历史保留最近 20 张，旧文件仍在 images/）。
- 模型输出 JSON 严格依赖提示词 schema hint；真实模型仍可能给出字段变体（清洗层已做 snake/camel 兼容与缺省补全），模型质量本身无法保证。
- `personaReport` 开启后 `profile.overall`/`global.summary` 长度上限放宽到 300 字（原 60 字），结构化字段不变；书籍报告/前端展示需按文本渲染。

---

## 17. 里程碑 3：正式前端工作台与 Electron 桌面版

### 17.1 运行形态与进程模型

- **浏览器/开发模式**：`node server.js` → `createApp` → HTTP 监听 `127.0.0.1:8787`（可配）；`public/` 是正式单页应用（原生 ES Modules，无构建步骤）；数据目录默认项目根 `data/`。纯 Node 标准库后端，`npm test` 与 `npm start` 不依赖 Electron。
- **桌面模式（Electron）**：`electron/main.cjs` 作为主进程入口 → 单实例锁 → 同进程动态 `import()` 后端 `src/app.js` 的 `createApp` → `backend.start({host:'127.0.0.1'})`（默认 8787；`EADDRINUSE` 改用端口 0）→ `BrowserWindow` 加载 `http://127.0.0.1:<port>/` → 页面运行同一套前端代码与真实 `/api/v1`。退出时 `before-quit` 调用 `backend.close()` 释放端口/结束 SSE。
- **窗口安全**：`contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`、`webSecurity:true`；最小 preload 仅暴露 `window.deepfinDesktop = {isDesktop, platform, electron}`；`setWindowOpenHandler` 拒绝新窗口，外链仅 `http`/`https` 交 `shell.openExternal`；`will-navigate`/`will-redirect` 拦截非本机 URL；会话权限仅允许 `clipboard-sanitized-write`。
- **目录解析**（`main.cjs` 在 ready 前 `mkdir` + `setPath('userData')`）：
  - 便携版（`PORTABLE_EXECUTABLE_DIR`）：data = `<exe目录>\data`，userData = `<exe目录>\.deepfin-runtime`；
  - 安装版（NSIS）：data = `%APPDATA%\DeepFin\data`，userData = `%APPDATA%\DeepFin`；
  - 开发模式：data = `<项目根>\data`，userData = `<项目根>\.deepfin-userdata`；
  - 覆盖：`DEEPFIN_DATA_DIR`（及 `DEEPFIN_USER_DATA_DIR`）。启动后写 `<userData>/desktop-runtime.json`（不含密钥）与 `desktop-startup.log`。
- **打包**：electron-builder（`asar:true`；`asarUnpack`: `src/**`、`public/**`、`examples/market/**`、`package.json`；`files` 仅白名单；`.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/` 不入包）。产物：NSIS 安装包、便携版、启动器 `dist/知鱼 DeepFin.exe`（`scripts/build-launcher.mjs` 调用系统 `csc.exe` 编译 `scripts/launcher/DeepFinLauncher.cs`）。打包版不读 `.env.local`。
- **旧内核沙箱兼容**：启动器在 Windows build < 19041 时对子进程设置 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`（本机 Windows Server 2019 17763 上 Chromium 沙箱在创建窗口前崩溃）；现代 Windows（10 2004+/11）不改环境/参数，沙箱保持开启。详细取舍见 `docs/DESKTOP.md`。

### 17.2 前端架构（`public/`）

```
index.html (#sidebar / #main>#view / #overlayRoot / #toastRoot)
  └─ js/app.js 入口：initTheme → startRouter → renderCurrent（并行 renderSidebar + 页面函数）
       ├─ api.js      fetch 封装/ApiError/Token/SSE+轮询 subscribeTask/cancelTask/upload
       ├─ theme.js    ?theme= > localStorage > light；html[data-theme]；deepfin:theme 事件
       ├─ router.js   hash 路由；待滚动目标 setPendingScroll/takePendingScroll
       ├─ store.js    books/works/plugins/personas/health/globalTaste 内存缓存 + invalidate
       ├─ ui.js       esc/格式化/coverHtml/toast/openModal/confirmDialog/emit·on/阶段映射/空态
       ├─ icons.js    42 个原型 SVG 图标（icon(name, cls)）
       ├─ importModal.js / workModal.js
       └─ pages/{library,book,taste,works,work,settings,plugins}.js
```

- **文件分层**：`styles.css` 为原型基线抽取，`styles.app.css` 为应用补充；`index.html` 无内联脚本/样式；事件全部 `data-*` 委托（`data-side-action`、`data-lib-action`、`data-book-action`、`data-pf-action`、`data-taste-action`、`data-works-action`、`data-work-action`、`data-set-action`、`data-plugin-action`、`data-wm-action`、`data-import-action`、`data-pm-action`、`data-confirm` 等）；CSP 不变（无 `unsafe-inline`）。
- **页面生命周期**：`renderX(container, ctx)`；`ctx = {route, isActive(), onCleanup(fn), takePendingScroll()}`。`renderCurrent` 每次递增 `routeToken`，先执行旧 `cleanups`（关闭 SSE、定时器、事件监听），再渲染 loading 占位并并行渲染侧栏/页面；异步结果在写 DOM 前检查 `ctx.isActive()`。路由切换关闭模态框；数据刷新（`books:changed`/`works:changed`）用 `keepModal:true` 保留弹窗（如导入成功面板）。
- **事件总线**：`ui.emit(name, detail)` 在 `document` 派发冒泡 CustomEvent。`app.js`：`books:changed` → 失效 books/globalTaste；书库页重渲染（keepModal）并刷新侧栏，其它页只刷侧栏；`works:changed` → 失效 works + 刷侧栏（作品页重渲染）；`plugins:changed` → 失效 plugins + 刷侧栏；`shell:refresh` → 刷侧栏。`deepfin:auth-required`（`api.js` 遇 401 派发到 `window`）→ `showAuthModal`；`deepfin:theme` → 侧栏按钮与设置外观区同步。
- **Token 流**：`localStorage['deepfin.apiToken']` → `api.js` 读 `token` 并在普通请求加 `Authorization: Bearer`、`withToken()` 给 SSE/媒体 URL 加 `?token=`。设置页生成/重置（32 hex）→ `PUT /settings {apiToken:{token,enabled:true}}` 成功后 `api.setToken(token)`；启用要求本机已保存令牌（防自锁）；401 弹窗验证成功即保存并重渲染当前页。
- **任务流**：POST 启动 → `{task}` → `subscribeTask(taskId,{onTask,onDone,onError})` 先 GET 快照，再 `EventSource('/api/v1/tasks/:id/events?token=…')`；SSE 出错回退 800ms 轮询；终态（含 `cancelled`）结束订阅并触发页面刷新；取消调用 `cancelTask`（`POST /tasks/:id/cancel`）。
- **设置页**：六区独立渲染 + 根事件委托；`apiForm` 与 `s`（公开设置）分离，避免保存其它分区丢未保存表单；Key 输入始终空、留空发送 `'__KEEP__'`、清除发 `''`；测试连接先保存再 `POST /models/test`；更新面板 `force=0`（缓存）/`force=1`（立即检查）；Token 状态由公开设置 + 本地 `api.getToken()` 合成。

### 17.3 后端增补与数据流

- **任务取消**（`src/core/tasks.js`、`errors.js`、`analyzer.js`、`globalTaste.js`）：
  - `TaskManager` 增 `_controllers`（AbortController）与 `cancel(id)`：终态幂等；仅 `book_analysis`/`taste_rebuild` 可取消（其它 400）；置 `cancelled` 终态 + emit `'cancelled'`/`task` 事件 + abort；`progress/complete/fail` 对终态不再覆盖；导出 `CANCELLABLE_TASK_TYPES`、`throwIfCancelled(signal)`；`TASK_CANCELLED` 新错误码；`startTask` 把 `ctrl.signal` 交给 runner。
  - `BookAnalyzer.startAnalysis`/`_run` 接收 `signal`，多处 `checkAborted()` 安全点；`_chatForStage`/persona/embedding/global update 传 signal。取消后 `_markCancelled` 清 `activeTaskId/lastError`、恢复书籍状态（有旧档案 analyzed，否则 pending），不落半成品；重新抛出 `TASK_CANCELLED`（任务已是 cancelled，不写 failed）。
  - `globalTaste.update({supplement,onProgress,signal})` 传递 signal；`POST /taste/rebuild` runner 传入 `ctrl.signal`。
- **手动编辑单书档案**（新增 `src/taste/profileEditor.js`；`PUT /books/:id/profile`，body ≤128KB）：
  - 纯函数 `applyManualProfileEdit(profile, patch, {nowIso})`：白名单字段校验（400 `VALIDATION_ERROR`，`details.field`）；`overall`（≤300）、`style/structure/content`（≤12，label≤60、conclusion≤400）、`avoids`（≤8，type/conclusion/strength 强|弱 + 可选 evidence≤300）、`plot_type_profiles`（≤16：type、how_it_is_written≤500）、`userSupplement`（≤4000）。
  - 引文：字段省略按同名标签继承旧引文（新标签不继承、不按索引），`[]` 清空，显式 ≤3 条 `{text≤400,source≤80}`；手动引文不校验原文子串；`frequency` 保留/默认 1；保留 stats/analyzedAt/model/degraded/warnings/overallOriginal。
  - 改 `overall` → `personaReport={applied:false,manualOverride:true,personaId,personaName}`；有实际变化才写 `manualEdited/manualEditedAt/manualEditCount+1`。
  - `saveManualBookProfile({bookStore,bookId,patch,now})`：无档案 404 `PROFILE_NOT_FOUND`；无变化不写盘返回 `{profile,changes:[],…}`；否则写 `profile.json`、`buildReportMarkdown` 重建 `report.md`、同步 `meta.analysis.overall/manualEditedAt/supplement`，返回 `{profile,changes,meta}`；路由响应 `{profile,changes,summary}`。重新分析会覆盖手动修改（前端有提示）。
- **路由增补**：`POST /api/v1/tasks/:id/cancel` → `{taskId, cancelled, task}`；`PUT /api/v1/books/:id/profile` → `{profile, changes, summary}`（详见 `docs/API.md §13`、`structure/api/routes.js.md`）。
- **测试**：`tests/frontend-api.test.mjs` 4 个用例（手动编辑 API、纯函数、取消分析/重建、TaskManager 取消）；`tests/helpers.mjs` 的 `waitForTask` 终态新增 `cancelled`；`startTestApp` 支持 `fetchImpl` 供 UI 自测 mock 更新检查。

### 17.4 自测体系（不进 `npm test` 的部分）

- `tests/ui/cdp.mjs`：零依赖 CDP 驱动（Node ≥22 全局 WebSocket）；`launchHeadless` 启动本机 Edge `--headless=new`，采集 JS 异常/console.error/CSP 违规，支持 `setFileInput`、`screenshot`、`waitForExpression` 等。`desktop-smoke.mjs` 复用 `CdpPage` 连接 Electron 的 `--remote-debugging-port`。
- `tests/ui/real-ui.mjs`：`startMockUpstream(createCreativeMockHandler)` + `startTestApp`（临时数据目录；更新检查由 `fetchImpl` 拦截 `https://updates.example.test/*`，可切换 update/404/offline/same；口味 map/global 可加 1.1s/0.7s 延迟以观察进度与取消）→ 无头 Edge 22 步 → 16 张截图 `docs/screenshots/{light,dark}-*.png` + `_fail.png`（失败时，gitignore）。
- `tests/ui/desktop-smoke.mjs`：启动 `dist/知鱼 DeepFin.exe`（默认；`findExe` 优先启动器→便携版→win-unpacked），验证窗口/标题/preload/目录（便携模式 runtime.json）/真实导入落盘/设置页/退出释放端口，清理运行前不存在的 `dist/data`、`dist/.deepfin-runtime`；截图 `desktop-exe-library.png`、`desktop-exe-settings.png`；结果 `last-desktop-result.json`（gitignore）。
- 本轮结果：`npm test` 83 通过；`smoke:ui` 22/22；`smoke:desktop` 6/6（32.4s）。真实 API 调用 0 次。

### 17.5 里程碑 3 的取舍与已知限制

- 旧版 Windows 内核由启动器关闭 Chromium 沙箱实现可运行（见 §17.1 与 `docs/DESKTOP.md §4`）；现代 Windows 不关闭。安装版默认 `%APPDATA%` 数据目录在受限测试环境中不可写，便携版使用 exe 同目录规避并作为主交付。
- `#/work/<id>` 仅占位页；创作台留待里程碑 4。
- 前端无构建步骤、无框架；状态由页面模块手写，适合当前规模但页面逻辑（尤其设置页 ~700 行）相对集中。ESLint/类型检查未引入（`node --check` 语法检查 + 浏览器 E2E 覆盖）。
- 浏览器 E2E 依赖选择器与 mock 上游行为，非真实模型；真实 DeepSeek/硅基流动链路未在本轮重新跑（成本控制）。
- 截图与自测数据为 mock 示例，不含真实用户数据与密钥；`docs/screenshots/` 入库截图共 18 张。
- 便携版每次启动解压耗时较长（本机约 30s）；未做代码签名（SmartScreen 提示）；NSIS 安装包未做自动化安装/卸载验证。

---

## 18. 里程碑 4：对话式创作台、章节插图内容管线、项目图片库、EPUB 导出与含图 EPUB 导入

### 18.1 章节内容管线（扩展 Markdown）
- 章节正文仍是 Markdown 文本，只多一种独占行标记：`![图注](img:<imageId>){width=small|medium|large}`（参考书为 `asset:<assetId>`）。标记规则集中在 `src/creation/contentMarkdown.js`（纯函数）。
- **单一事实来源**：`images.json` 是项目图片库索引；章节标记中的 `imageId` 必须在其中（`ProjectImageService.validIds`）。读取（`getChapter`）、保存（`saveManual`）、AI 提交（`_commit`）、版本恢复、版本读取都走 `normalizeContentWithImages` 清理；不合法/失效/非 `img:` 的行被移除，不写盘回清理后的旧内容（仅读取时投影）。
- **字数口径**：`countContentWords` 只统计去掉空白后的纯文本（中文按字）；插图标记与图注不计。`wordCount`、`charCount`、版本统计、导出 `X-Export-WordCount` 均一致。
- **纯文本隔离**：`extractPlainText` 产出无标记正文，用于 05/08 提示词上下文、前情摘要（`context.js`）、一致性自检（`consistencyService.js`）、故事圣经更新（`bibleService.js`）、口味分析（`taste/analyzer.js`）。模型永远看不到插图标记。
- **编辑边界**：手动保存先 `explodeInlineImageMarkers` 把行内标记提升为段后独立行再清理；AI rewrite/expand/polish 在输出后 `preserveImagesAfterEdit` 把原图标记追加到新正文末尾（续写保留原含图正文）；因此 AI 改写不会丢图，但图片会落到章末，需要精确位置时用章节编辑器移动/删除图片块或恢复旧版本。每次保存/生成/恢复仍生成版本（新增 `imageCount`，preview 为纯文本）。
- 数据流：编辑器 blocks（`public/js/content.js` 的 `parseBlocks/serializeBlocks`）↔ `PUT /chapters/:cid {content}` → `chapterService.saveManual`（清理、校验、版本）→ 落盘；阅读/版本对比/编辑器缩略图由同模块渲染 `renderProjectContentHtml`（`imgUrl` 通过 `/projects/:id/media/:file` 带 Token 取图）。

### 18.2 项目图片库（为画图工坊预留）
- 存储：`ProjectStore` 新增 `getImageIndex/mutateImageIndex/deleteImageFile`；`data/projects/<id>/images.json` 索引 + `images/<img_id>.<ext>` 文件。记录字段含 `type:'generated'|'uploaded'`、`characterId`、`caption`、`style/prompt/model`、`width/height`（暂 null）、`createdAt`、`source`，为下一步画图工坊（提示词/画风/情节描述/人物/模型/时间）预留。
- 服务：`src/creation/projectImages.js`（`ProjectImageService`）负责上传（PNG/JPG/WEBP 魔数、≤ `security.maxImageBytes` 默认 8MB、GIF/SVG 拒绝）、图注更新（≤300）、删除（删文件 + 解除故事圣经人物 `image/imageHistory` 引用）、人物形象图登记与旧数据懒登记。路由：`GET/POST/PATCH/DELETE /projects/:id/images`，媒体沿用 `/projects/:id/media/:file`（只服务白名单扩展名，防穿越）。
- 人物形象图（生成/上传）成功后调用 `registerCharacterImage` 进入同一图库，响应新增 `libraryImage`。后续画图工坊将直接复用本服务与字段，不再另建图片存储。
- 说明：页面图片加载通过 `<img src=mediaUrl?token=...>`；Token 关闭时无查询参数。`allowsQueryToken` 仅对媒体/导出/资产等 GET 白名单生效。

### 18.3 导出增强（确定性、不调用 AI）
- `src/creation/exporter.js` 全部为纯函数：`buildChapterTxt`（单章 TXT，`第003章-标题.txt`）、`buildBookTxt`（全书 TXT，TXT 占位 `[插图：图注]`/`[插图]`）、`buildBookMarkdown`（单文件 MD，图片引用 `images/<file>`）、`buildMarkdownZip`（.md + images/ 的 ZIP）、`buildEpub`（EPUB 3：mimetype 首条 stored、container.xml、content.opf、nav.xhtml、toc.ncx、style.css、逐章 XHTML `<figure>/<figcaption>`、图片）。
- `ProjectService.exportProject` 负责从图库解析 `img:` → 文件 Buffer 并组装；`ChapterService.exportChapter` 负责单章 TXT。`assertExportable`：mdzip/epub 需至少 1 章已写；txt/md 允许 0 章。缺失图片不打包（TXT 占位、MD 文字说明、EPUB `figure-missing`）。
- 端点与响应头见 `docs/API.md §14.3`。路由不经过 LLM/任务系统；测试断言导出前后 mock LLM 调用计数不变。导出无状态、可重复，不修改任何数据。

### 18.4 含图 EPUB 导入
- `epubParser.js` 在 HTML→文本过程中把 `<img src|data-src>` 与 `<svg><image xlink:href|href>` 登记为资产（`aNNNN`），只接受魔数为 PNG/JPG/GIF/WEBP 的包内图片；SVG 文件、外链/data 等跳过并 warning；限制 200 张/单张 5MB/总 30MB。正文文本转换后还原为 `![图注](asset:aNNNN){width=medium}` 独占行。
- `bookStore.create` 接收 `assets`，落盘 `assets/` + `assets.json`，`meta.imageCount/assetCount`；`charCount` 仅纯文本。`GET /books/:id/assets/:assetId` 受控读取（白名单文件名、只读 assets/、`?token=` 允许、404 `ASSET_NOT_FOUND`）。前端 `book.js` 用 `renderBookChapterHtml` 把 `asset:` 渲染为图片块（按纯文本 900 字截断）；口味分析（`analyzer.js`）与其他文本处理统一 `extractPlainText` 去图。

### 18.5 前端创作台（`public/js/pages/work.js`）
- 三栏布局与状态机：左章节目录（按卷/筛选/状态：待写·写作中·草稿·已写/字数，可收起）；中间对话式创作（消息流、草稿卡、快捷 chips、输入框、SSE 大纲进度、错误/重试、「书写中…」）或章节视图（阅读/编辑/版本并排对比恢复/一致性面板/生成动作弹窗/导出本章）；右 tabs（人物图鉴/大纲/故事圣经）。
- 全自动连写 UI：POST start → 每 1.3s 轮询 GET `/auto-write`（并订阅任务 SSE 进度）→ 暂停/继续/取消按钮按状态切换；结束时刷新章节/大纲/消息/图片。待写判断使用章节摘要的 `hasContent`（列表接口不返回正文）。轮询仅在当前章/暂停/取消状态变化时才重绘对话区，避免打断输入焦点。
- 导出走 `public/js/download.js`（自动加 Bearer 与 `/api/v1` 前缀、解析 `Content-Disposition`、Blob 下载）；图片选择器 `public/js/imagePicker.js` 复用图片库（上传/改图注/选择）。
- 新增 DOM 结构全部使用 CSS 类（`styles.app.css` 里程碑 4 段），无内联脚本/外链，兼容 CSP；复用 E/F 主题变量。

### 18.6 已知取舍/限制
- 单章导出仅 TXT；MD 单文件不内嵌图片（需自包含请选 MD-ZIP/EPUB）；EPUB 打包器为自实现（测试校验结构/首条未压缩/转义，未跑独立 epubcheck）；图片库 `width/height` 暂未解析；AI 改写保留图标记于末尾；图片上传不支持 GIF/SVG（防 XSS/动画滥用）。
- 本轮验证全部 mock 上游（DeepSeek/Embedding/Image 调用 0 真实请求），真实 API 冒烟未重跑；桌面安装包未实际执行安装向导。

---

## 19. 里程碑 5：画图工坊（人物/自由创作 · 画面情节描述 · 画风预设 · 图库 · 插入章节 · 人物图鉴联动）

### 19.1 模块与职责
- `src/creation/artService.js`（新增，`ArtService`）：画风预设常量 `ART_STYLE_PRESETS`（二次元 6 + 常见 9，服务端唯一事实来源，`GET /api/v1/art/style-presets`）；`setDefaultStyle` 维护 `project.artStyle`；`generateSceneDescription`（官方 LLM 轻量调用，`thinking:false`，80~200 字画面情节描述）；`generateImage`（ImageAdapter 硅基流动，人物图/自由创作，竖/方/横图，尺寸链重试与备用模型，写入项目图片库；`asPortrait` 联动人物形象图）；`insertIntoChapter`（文末追加图片标记并复用 `ChapterService.saveManual` 生成版本）；导出 `buildArtPrompt` 与 `sanitizeSceneDescription` 供测试。
- `src/creation/prompts.js`：新增 `SCENE_DESCRIPTION_SYSTEM` + `buildSceneDescriptionMessages`（人物模式：作品/人物设定/大纲/参考章节/补充想法；自由创作只具体化用户描述）。
- `src/creation/projectImages.js`：新增 `readImageDimensions`（PNG/JPEG/WEBP/GIF 头解析）；`_view` 增补场景/画风/模型等字段；`update` 允许 `caption` 与 `sceneDescription`（至少一项）；新增 `registerGenerated`（生成图落盘 + 索引）；上传/人物图也写 `width/height`；`source` 值区分 `gallery` / `character` / `character-portrait` / `character-upload` / `library-upload`。
- `src/creation/characterService.js`：`_appendImage(..., {skipLibrary})`；生成/上传人物图记录宽高；旧人物生成接口保留兼容，新前端人物图鉴改走 `images/generate {asPortrait:true}`（ArtService 调 `_appendImage(..., {skipLibrary:true})`，先写丰富图库记录再更新人物当前/历史形象图）。
- `src/creation/projectService.js`：新建作品初始化 `artStyle:null`（`PATCH /projects/:id` 不接受该字段）。
- 路由（`routes.projects.js`）：`GET /api/v1/art/style-presets`、`POST /projects/:id/scene-description`、`POST /projects/:id/images/generate`、`PUT /projects/:id/art-style`、`POST /projects/:id/images/:imageId/insert`；`PATCH /images/:imageId` 扩展；`app.js` 装配 `services.artService`。
- 前端：`public/js/pages/art.js`（新增，画图工坊页面）；`public/js/app.js`（第 6 个主导航 + art 侧栏「作品画室」+ localStorage 记忆作品）；`public/js/router.js`（`#/art`）；`public/js/pages/work.js`（人物图鉴弹窗改为画面情节描述 + 画风 → `asPortrait` 出图）；`public/styles.app.css`（工坊样式段）。

### 19.2 场景描述数据流
前端（人物模式 `{characterId, chapterId?, hint?}` / 自由创作 `{freeform:true, hint:当前描述}`）→ `POST /projects/:id/scene-description` → `ArtService` 校验资源（404 先于模型）→ 组装上下文（人物设定 `characterTextOf`、大纲摘要 `outlineTextOf`、参考章节纯文本前 1500 字、用户补充想法最高优先）→ `llm.chat({temperature:0.75, maxTokens:700, timeoutMs:60000, retries:1, thinking:false})` → `sanitizeSceneDescription`（去围栏/前缀/包裹引号，截断 500；<10 字视为 `MODEL_BAD_RESPONSE`）→ 返回 `{sceneDescription, model, freeform, characterId, chapterId, usage}`。**不写任何数据**；描述由用户在文本域中编辑后随出图请求提交（用户要求最高优先）。未配置文本模型 → 400 `MODEL_NOT_CONFIGURED`（引导去设置；仍可手写描述出图）。

### 19.3 出图与画风数据流
前端 `POST /projects/:id/images/generate {sceneDescription, characterId?|freeform:true, stylePreset?, stylePrompt?, aspect?, size?, seed?, asPortrait?, caption?}` → 校验 → 解析画风：
- 请求**未带**任何画风键 → 用 `project.artStyle`（默认画风自动带出）；带了任一键 → 显式取值（`stylePreset` 空/null 不用预设；`stylePrompt` 去掉与预设提示词重复的部分后剩余为「用户自定义词」`splitCustomStyle`）。
- `buildArtPrompt` 顺序：画面情节描述（用户已确认，最高优先）→ 用户自定义画风词（**排在预设之前**）→ 预设画风 prompt → 人物设定（姓名/定位/身份/外貌/气质）→ 画幅构图与画质约束 → 禁文字/水印/logo 约束；负向提示固定（文字/水印/低清/手指等）。最长 2400 字。
- 尺寸：`aspect` → portrait 1024x1536 / square 1024x1024 / landscape 1536x1024（`size` 可覆盖），上游 400 `MODEL_BAD_REQUEST` 时按链重试（竖图先补 `imageModel.characterSize`，再 1024x1536/1024x1024/768x1024/512x512）；主模型失败 ImageAdapter 自动备用模型（记录 `fallbackUsed`）。
- 落盘：临时图读 Buffer → `readImageDimensions` → `ProjectImageService.registerGenerated`（`art_<ts>_<rand>.<ext>`，`type:'generated'`，`source: asPortrait?'character':'gallery'`）→ 如 `asPortrait` 再 `characterService._appendImage(...,{skipLibrary:true})` 更新人物 `image/imageHistory`（带 `libraryId`）；响应 `{image, libraryImage, character, meta}`。失败不新增图片、不改人物。
- 前端：结果卡显示生成图（点击放大 `.modal-art-lightbox`），可编辑图注/画面情节描述（`PATCH /images/:id` 持久化）、重画（按已保存描述/画风/画幅再 POST 一张，`source==='character'` 时仍 `asPortrait`）、复制描述、下载（带 Bearer 取媒体）、删除（确认 → DELETE → 同步解除人物引用/失效标记清理）、插入章节。图库按 `type`/`characterId` 前端筛选（全部/人物图/自由创作/本地上传），点卡片打开 `.modal-art-detail`（大图、编辑、查看最终 prompt、重画、下载、插入、删除）。
- 插入章节：`POST /projects/:id/images/:imageId/insert {chapterId, caption?}` → 校验图片/章节同作品 → 说明取 `caption` > 图片 caption > 情节描述，经 `sanitizeImageCaption`（≤120、去方括号/换行）→ 文末追加 `![说明](img:<id>){width=medium}` → `chapterService.saveManual`（新版本 `action:'save'`，字数不计图）；路由层 `assertNoActiveTask` 防与自动连写并发。

### 19.4 默认画风与人物图鉴联动
- `PUT /projects/:id/art-style {stylePreset?, stylePrompt?}`：`ArtService.setDefaultStyle` 写 `project.artStyle = {presetId, presetName, presetPrompt, stylePrompt(仅用户追加词), style, updatedAt}` 或 `null`（两者皆空=清除）；不要求无运行任务；失败 400。前端选中作品时把默认画风带出到输入框（预设文本 + 自定义追加部分），并显示「当前作品默认画风」与设为默认/清除按钮。
- 人物图鉴（`work.js` 弹窗）：新增补充想法 `#charPrompt`、「生成画面情节描述」`gen-scene`（`POST scene-description {characterId, hint?}`）、可编辑 `#charScene`、`#charStylePreset`（15 预设）、`#charStylePrompt`；初值取项目默认画风。「生成形象图」若描述为空先自动写一段，再 `POST images/generate {characterId, asPortrait:true, sceneDescription, stylePreset, stylePrompt, aspect:'portrait'}` → 人物 `image/imageHistory` 更新，图库记录 `source:'character'`、默认图注「<名>·形象图」；上传本地图片保持原接口。人物卡用 `reloadCharacters()` 显示最新头像。

### 19.5 宽高解析与数据兼容
- `readImageDimensions(buffer, mime)`：PNG IHDR；JPEG 扫描 SOF0~3/5~7/9~11/13~15；WEBP VP8/VP8L/VP8X；GIF 逻辑屏；只读头部，损坏/截断返回 `{width:null,height:null}`。生成图、上传图、人物图（旧接口）均写入宽高；M4 旧记录与懒登记的旧人物图仍为 `null`。
- 旧数据兼容：`images.json` 记录缺少的新字段由 `_view` 返回 `''`/`null`；前端按 `type==='uploaded'` / `characterId` 判定筛选与徽标；旧人物接口 `POST /characters/:cid/image/generate` 保持兼容（旧模板提示词 + libraryImage 登记）。

### 19.6 验证与已知取舍
- 测试：`tests/art.test.mjs` 4 用例（全绿）；`npm test` 91/91；`tests/ui/real-ui.mjs` 33 步/33 张截图（约 120s，零 JS/CSP/console.error）；`desktop-smoke.mjs` 8 步（含桌面窗口内进入画图工坊，新增 `desktop-exe-art.png`）；真实冒烟 `tests/smoke/real-art.mjs`：deepseek-flash 1 次画面情节描述（224 字/1.5s）+ Z-Image-Turbo 1 张（1024×1536 PNG 1,626,231 字节/约 16s，`last-art-image.png`），最终运行 exit 0（总真实消耗 3 文本 + 3 图，约 ¥0.3，多出的 2 次为冒烟脚本断言错误导致的重跑；详见 `structure/tests/smoke-real-art.md`）。
- 取舍/限制：文生图（不做图生图/局部重绘/参考图/自定义负面词）；场景描述长度未硬截断（模型约 80–200 字，最长 500）；`insert` 固定章末 + medium；画风「自定义词」按是否包含预设原文做拆分（用户改写预设原文后整段算自定义，同时仍附预设原文）；图片库筛选在前端、无分页；复制描述依赖剪贴板权限；生成图质量由模型决定。
- 安全/隐私：密钥不落日志；提示词只发往用户配置的文本/画图服务；记录与图片仅存本机 `data/projects/<id>/`。

---

## 20. 里程碑 6 / v0.1.0 发布准备（收尾验收 · 真实链路 · 发布文档 · 最终构建）

### 20.1 修复与兼容
- **旧图片记录宽高懒回填**：`ProjectImageService._backfillDimensions` 在 `list()`/`get()` 读取图片库时，对 `width/height` 为 null 的旧记录（M4 及更早）读取 `images/<file>` 头部（PNG/JPEG/WEBP/GIF）解析宽高并写回 `images.json`；文件缺失/损坏/无法解析保持 null，不阻塞列表/详情。旧人物形象图懒登记（`_syncCharacterImages`）后同样会被回填。对 API 契约无破坏（仅把原本为 null 的字段补为实际值）；测试见 `tests/art.test.mjs`（第 4 用例）。
- 其余模块（章节/导出/画图工坊/分析/插件/桌面外壳）本里程碑未改行为；`package.json` 仅新增 `smoke:release` 脚本；`.gitignore` 增加 `tests/smoke/last-release-*`。

### 20.2 发布前真实链路验证（无 mock）
- `tests/smoke/real-release.mjs`：临时数据目录 + 真实 `.env.local`（DeepSeek deepseek-flash / 硅基流动 bge-m3 / Z-Image-Turbo）走完整链路：导入示例书 TXT → 单书分析（01→02 + 自动 03 全局：LLM 3 次；embedding 1 批）→ 我的口味（来源书含本书）→ 新建原创参照作品（2 章×700 字，global+本书档案）→ 大纲（04，1 次 LLM）→ 确认 → 第 1 章（05，1 次 LLM，1194 字）→ 画图工坊画面情节描述（1 次 LLM，205 字）→ 1 张 Z-Image-Turbo（`asPortrait`，1024×1536 PNG 1,637,694 字节）→ 插入章节文末（新版本、字数不变）→ 单章 TXT / 全书 TXT / EPUB（结构断言 + EPUBCheck）→ 核对作品统计/人物形象图/图片库/版本。**12/12 步，82.9s，一次通过**；LLM fetch=6、Embedding fetch=2（免费）、Image fetch=2（1 生成 + 1 URL 下载，实际 1 张图）。
- `tests/smoke/real-art.mjs` 修复脚本后重跑：4/4、22.4s；1 次文本 + 1 张 1024×1536 PNG（1,712,339 字节）；Image fetch=2（1 生成 + 1 下载）。结果 JSON 的 `image` 块已完整。
- 两脚本合计 M6 真实花费：7 次短/中文本 + 2 张图 + 2 次免费 embedding ≈ ¥0.3–0.5（≤ ¥1；以账单为准）。`smoke:real` / `smoke:creative` 本轮未重跑（成本控制；脚本保留）。
- 结构校验：`tests/studio.test.mjs` 与 `real-release` 对 TXT/MD/MD-ZIP/EPUB 的确定性结构断言通过；导出零模型调用。

### 20.3 EPUBCheck 与 NSIS
- EPUBCheck 5.4.0（Java 27；jar 与依赖取自 Maven Central，放在已忽略的 `tests/.tmp`）校验真实链路导出的 EPUB（1 章 + 1 图）：**通过**（EPUB 3.3 规则，`No errors or warnings detected.`，0 fatals/0 errors/0 warnings/0 infos，exit 0）。项目不引入运行时 Java/epubcheck 依赖；仅真实样本通过，不外推所有边界。
- NSIS 安装包静默安装/卸载：最终 `DeepFin-Setup-0.1.0.exe` 三次尝试（`/S /D=E:\DeepFinNsisTest`、`/S /D=E:\DeepFinNsisTest2`、`/S`）均 exit 0（约 16s）但未产生安装目录/注册表/快捷方式，无残留；判断为当前受限环境/静默模式限制，**安装版未验证**；GUI 向导未人工走查。便携版 + 启动器链路已实测，为当前推荐分发方式。细节见 `docs/DESKTOP.md §10.3`。

### 20.4 发布物与仓库卫生
- 最终 exe（`dist/`，gitignore）：启动器 14,336B、便携版 80,254,346B（76.54MB）、安装包 87,682,124B（83.62MB）；SHA256 见 README / `docs/RELEASE_NOTES_v0.1.0.md` / `docs/DESKTOP.md §10.1`。最终 exe `desktop-smoke` 8/8（37.7s）。
- 全历史检查：5 个真实 key 值 × 6 个提交 0 命中；475 个受控文件/478 个历史路径中禁用路径（`.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`.deepfin-*`、`tests/smoke/last-*`、`_fail*`、`release/`）均为 0；无 >50MB 文件或历史 blob；`.git` 约 77.5MB；`design/`、`research/` 自 M4 起无改动；工作区无失败截图/temp 残留。
- 发布文档：README 终稿（中英简介、v0.1.0 状态、Release 附件/数据目录/SmartScreen、功能特性、使用须知 9 节、FAQ 10 问、开发与测试、目录、文档、致谢、许可证）；`CHANGELOG.md`；`docs/RELEASE_NOTES_v0.1.0.md`（附件/字节/SHA256/验证摘要/已知限制）；`docs/API.md §15.9`、`docs/FRONTEND.md` M6 备注、`docs/DESKTOP.md §10`、`docs/DEVELOPMENT.md §16`、`structures.md`（129 份 + 本轮摘要）。本地 Markdown 链接检查：实际文件链接 0 缺失（代码示例里的行内标记 5 条误报）。
- 已知遗留：NSIS 安装版未验证（受限环境）；exe 未签名；便携版首次解压 30–40s；`smoke:real`/`smoke:creative` 未重跑；EPUBCheck 仅真实样本；画图工坊仅文生图；单章导出仅 TXT；MD 单文件不内嵌图片。以上均写入 README 与 Release Notes。


---

## 21. v0.2.0 阶段 1：多提供商通道 · 按任务模型分配 · 思考强度 · 主题持久化 · 桌面圆角窗口

### 21.1 模型配置层

- 新增 `src/models/taskCatalog.js`：任务/分组/能力/提供商预设、模型能力推断（名称规则）、旧设置迁移（`buildMigratedChannels`）、任务分配校验（`validateTaskAssignment(s)`）、思考强度 → 请求体参数映射（`thinkingRequestParams`）。
- 新增 `src/models/modelResolver.js`：`resolveTaskModel(settings, taskId, override)`（优先级 override → `taskModels[taskId]` → 自动首个可用通道/模型），校验通道/模型/能力/备用模型/思考档位，返回 `{channel, model, thinking, fallbackModel, source}`。
- `SettingsStore`：`DEFAULT_SETTINGS` 新增 `channels:[]` 与全自动 `taskModels`；`getEffective()` 在旧数据上注入迁移通道（不写盘）；`getPublic()` 掩码 channels Key；`update()` 处理通道 Key 的 `__KEEP__`/空串/新值语义与整表替换，更新后对全部任务做能力强校验（保存即拒绝）。
- `LLMAdapter` / `EmbeddingAdapter` / `ImageAdapter`：改为按 `taskId` + 可选 `override` 解析配置；支持显式草稿 `channel`（设置页测试/拉取模型）；LLM 接受 `thinking` 档位并按 provider 方言构造请求体，对 400/422 不支持参数做一次剥离重试；旧的直接字段与 `thinking:false` 仍兼容。

### 21.2 任务路由改造（全部调用点）

| 服务 | 任务 id / 说明 |
|---|---|
| `BookAnalyzer` | map → `taste.map`，reduce → `taste.reduce`；`startAnalysis` 接受并校验 `override:{map,reduce}`；embedding → `embedding` |
| `GlobalTasteService` | `taste.global`（`update` 可带 `override`） |
| `OutlineService` | `outline` |
| `ChapterService` | 整章 `chapter.write`；续写/重写/扩写/润色 `chapter.revise`；`generate` 透传 `override` |
| `ChatService` | 纯回复 `chat.reply`；写/改章节委托 `ChapterService`（透传 `override`）；口吻包装 `persona.wrap` 透传 |
| `ConsistencyService` | `consistency` |
| `BibleService` | `bible.update` |
| `CharacterService` | 提取 `characters.extract`；旧形象图 `image.generate` 可带 `override` |
| `PersonaService` | `persona.wrap` |
| `ArtService` | 场景描述 `art.scene`；出图 `image.generate`（可带 `override`） |
| `ExampleSearch` / 路由 | `embedding` |
| `AutoWriteService` | `chapter.write` 预检；后续调用 Chapter/Consistency/Bible 自动按各自任务 id |

> 注意：M2 的硬编码 `thinking:false` 已移除，默认全部任务的思考强度为 `auto`；需要旧行为时在设置页把对应任务设为 Off。

### 21.3 API 路由

- `src/api/routes.js`：新增 `GET /model-catalog`、`POST /channels/test`、`POST /channels/fetch-models`；`/books/:id/analyze` 与 `/taste/rebuild` 接受 `override`。
- `routes.projects.js` / `routes.creation.js`：`override` 透传到 chat / 章节生成 / 自检 / 大纲 / 圣经更新 / 人物提取 / 旧形象图 / 画图 / 场景描述。
- 错误码：`MODEL_TASK_NOT_FOUND` / `MODEL_CHANNEL_NOT_FOUND` / `MODEL_NOT_FOUND` / `MODEL_CAPABILITY_MISMATCH`（详见 docs/API.md §16、docs/MODELS.md）。

### 21.4 前端

- `theme.js`：支持 `light|dark|system` 偏好；`hydrateThemeFromServer()` 以服务端 `settings.theme` 为准；`applyTheme()` 切换即 `PUT /settings {theme}`（自动保存）；system 监听 `matchMedia`；`?theme=` 写回服务端；向 Electron 发 `notifyTheme`。
- `app.js`：启动先校准主题；桌面壳初始化自绘标题栏（拖拽区/最小化/最大化还原/关闭/双击标题栏）；跟随系统时侧栏快捷切换切到另一实际外观。
- `pages/settings.js`：模型与思考分区重构——提供商通道卡片（增删改、测试连接、拉取模型勾选、能力标签、Key 掩码/`__KEEP__`/清除）、按任务分配（4 组可折叠、15 任务、能力过滤模型下拉、思考滑条 Auto+4 档位+↺、图片备用模型、分组恢复默认、自动保存）；外观三卡片（亮/暗/跟随系统自动保存）；旧直连表单/检索方式收纳进「高级选项」折叠区保留兼容。
- `pages/work.js`：对话输入框旁「本次模型」折叠选择器（文本模型 + 思考滑条 + 默认复位，发送携带 override，成功后恢复默认）；人物详情弹窗新增「本次生图模型」。
- `pages/art.js`：画幅与开始前新增「本次画图模型」（只列 image 模型，本次会话生效/不落盘）；模型是否已配置改按 channels 能力判断。
- `pages/book.js`：单书页「本次分析选项」（抽取模型/思考档 + 总评模型/思考档），随 `/analyze` 以 `override:{map,reduce}` 发送，开始后恢复默认。
- `styles.app.css` / `styles.css`：设置页新组件、思考滑条、override 面板、通道弹窗、透明圆角窗口与自绘标题栏样式。

### 21.5 Electron 外壳

- `electron/main.cjs`：`BrowserWindow` 改为 `frame:false, transparent:true, backgroundColor:'#00000000', roundedCorners:true, thickFrame:true, hasShadow:true`；主题初始读取后端 `settings.theme`，`nativeTheme.themeSource` 同步；新增最小 IPC：`window:minimize` / `window:toggle-maximize` / `window:close` / `theme:changed`，最大化/还原/恢复时向渲染进程发送 `window:state`。
- `electron/preload.cjs`：暴露 `minimize/toggleMaximize/close/onWindowState/notifyTheme`（最小必要）；首帧给 `<html>` 加 `has-desktop-shell` 让透明背景尽早生效。
- 窗口透明 + 页面根容器圆角（`.app` 底部 12px、`.titlebar` 顶部 12px）；最大化时去圆角；本机 Windows Server 2019 build 17763 用开发模式 Electron 实测通过（见 docs/DESKTOP.md §11）。

### 21.6 测试与文档

- 新增 `tests/model-channels.test.mjs`（5 用例：迁移、通道 CRUD/Key/主题、任务路由/思考映射/override/参数剥离、Image/Embedding 路由与备用、通道测试/拉取/目录 API）。
- 更新 `tests/ui/real-ui.mjs`（设置页新 UI/通道增删测/任务分配/主题三卡片/override UI 与请求断言）；新增 `tests/ui/desktop-dev.mjs`（Electron 开发窗口圆角/标题栏/最大化/主题持久化/截图）。
- 新增 `docs/MODELS.md`；更新 `docs/API.md §16`、`docs/FRONTEND.md §11`、`docs/DEVELOPMENT.md §17`、`docs/DESKTOP.md §11`、README/CHANGELOG。

---

## 22. v0.2.0 阶段 2：逐章分析 v2 · 立即总评 · 断点续跑 · 文笔增强（S1–S6）

### 22.1 分析模式与数据文件

- `settings.analysis`：`defaultMode`（`chapter` 默认 / `whole`）、`shortMerge {enabled:true, threshold:1500, maxBatchChars:6000}`、`concurrency`（1–4，默认 3）、`styleMetrics`（S1，默认 true）、`styleFit`（S5，默认 false）、`clicheWords`（S4，默认内置 96 词）。校验在 `config/settings.js`（`analysis.*`，`threshold ≤ maxBatchChars` 交叉校验）；`shortMerge` 在 `update()` 中做嵌套部分更新，切换 `enabled` 不丢已保存阈值。
- 逐章检查点 `data/books/<id>/chapter-analyses.json`：`{schemaVersion, bookId, updatedAt, chapters:{"<index>": record}}`；`record.status ∈ done|failed`（pending 不落盘）。`BookStore.getChapterAnalyses/saveChapterAnalyses` 读写。
- S1 指标 `data/books/<id>/styleMetrics.json`：`{schemaVersion, bookId, updatedAt, mode, overall, chapters:{"<index>": metrics}}`（`BookStore.getStyleMetrics/saveStyleMetrics`）；开启时汇总写入 `profile.styleMetrics`。
- 整本模式仍只用 `extractions.json`，不触碰 `chapter-analyses.json`；两种模式都写 `profile.json` / `report.md` / 例句库 / `vectors.json`。

### 22.2 BookAnalyzer v2（`src/taste/analyzer.js`）

- `startAnalysis(bookId, {supplement, updateGlobal, override, mode, reset})`：mode 缺省取默认；chapter = 逐章全量（`reset:false` 续跑只处理未完成章节；`reset:true` 清空检查点从头来）；whole = 原 01/02 流程（`_runWhole`）。`startChapterAnalysis`（单章/批量 `chapter_analysis` 任务）与 `startSummarize`（`book_analysis` 且 `meta.mode='summarize'`）独立入口；三者都用 `lock.run('analyze:'+bookId)` + `tasks.activeForBook` 互斥。
- 分组 `buildChapterUnits(chapters, {shortMerge, onlyIndexes})`：相邻短章（≤threshold）合并为一批且 ≤maxBatchChars；长章独立；关闭合并则每章一批；`onlyIndexes` 在指定章节内按同规则合并（阶段 3 选章复用）。
- 逐章执行 `_runChapter`：worker 池（`min(concurrency, units.length)`）；每批一次 `taste.map` 调用（`buildChapterAnalysisMessages`），要求按章分别输出；结果按 `index` 归位，逐章用 `makeChapterValidator(该章正文)` 做逐字校验（`sanitizeChapterAnalysisResult`）；降级/缺章按 `analysis.maxMapRetries` 重试并保留最优候选；单章失败不影响其他章（`failed` 记录 + error）；鉴权/未配置为致命错误，其余上游错误由 LLMAdapter 重试 + 分析级重试。每章完成立即写检查点（串行写盘队列 `persistChain`）并 `ctrl.progress(...,'extracting',...)`；并发下 `finishedForProgress` 计数保证进度单调；取消时 `throwIfCancelled` 在安全点检查，fetch 由 `ctrl.signal` abort。
- 批次回填：`batchWith` 记录同批其他章节；单独重分析（selective）先删除选中 index 的旧记录再分析（不带旧 batchWith）；全部章节完成（`chapterProgress.allDone`）且非 selective 时自动调用 `_summarize`，否则收尾为 `partial/completed` 并保留检查点。
- 总评 `_summarize`：取全部 `done` 章节记录（>60 均匀抽样 `selectEvenly`，`stats.basedOnChapters` 为全部完成章节数、`reduceSampledChapters` 为实际送入数）；`buildChapterReduceMessages`（逐章来源适配提示词；可选 S1 摘要）；`sanitizeBookProfile` 复用 02 清洗并新增 `cleanStyleScores` / `cleanPovStyles`（逐字引文校验）；档案 `mode:'chapter'`，`stats.mode/basedOnChapters/totalChapters/...`，`degraded.map = 有失败或降级章节`。
- 收尾 `_finalizeProfile`（两种模式共用）：口吻包装（personaReport）→ 保存 `profile.json` / `report.md` → 提前写 `meta.analysis.lastAnalyzedAt` → S3 例句（`extractExamplesFromProfile(profile, meta, {chapterAnalyses})`，逐章引文 + 档案引文按去重合并，每条带 `sceneType`）→ embedding（记录 `embeddingCalls/embeddingTokens`）→ 可选 03 全局更新 → 最终保存 + `meta.analysis` 写 `lastRun {taskId, mode, autoSummarized, status, startedAt, finishedAt, durationMs, usage, chaptersDone, chaptersFailed, chaptersTotal, basedOnChapters}`、`profileStale:false`、`progress`。
- 取消 `_markCancelled`：保留章节检查点；有旧档案 → `status:'analyzed'` 且 `profileStale:true`（章节被触碰时）；无档案 → `status:'pending'`；清 `activeTaskId/lastError`，写 `lastRun.status='cancelled'` 与用量；不写半成品总档案。`_markFailure` 语义同旧版。
- `chapterProgress(chapters, analyses)`：`{done, failed, analyzing, pending, skipped, total, need, percent, allDone, anyDone}`，空正文章节为 skipped 且不计入分母。
- 用量：`newUsage()` → `{calls, promptTokens, completionTokens, retries, embeddingCalls, embeddingTokens}`；`_chatForStage` 每次成功调用累加 LLM usage（`promptTokens/completionTokens`），分析级重试累加 `retries`；Embedding `embed()` 聚合每批 usage。
- 任务进度写盘节流 `TaskManager`：`progress()` 内存与 SSE 每次更新，磁盘写入最多每 `progressPersistIntervalMs`（默认 1000ms）一次；首次进度、阶段变化、`extra.forcePersist` 立即写；`complete/fail/cancel` 终态必写；`flush()` 落盘所有脏进度（优雅关闭/测试清理调用）。`CANCELLABLE_TASK_TYPES` 增加 `chapter_analysis`。

### 22.3 文笔增强

- **S1 `src/taste/styleMetrics.js`**：`computeStyleMetrics(text)`（句长均值/中位/标准差、短句 ≤10 字与长句 ≥30 字占比、对话占比（中文引号/直角引号/英文双引号内非空白字符）、段落均长、人称频率（我你他她它 + 我们你们他们她们咱们自己）、标点密度（？！…—；）、比喻词频（SIMILE_WORDS）、成语/文言比例（IDIOM_WORDS 命中×4 + CLASSICAL_WORDS）、高频意象 top8（2 字汉字串去停用词、频次 ≥2）、章末钩子 `classifyHook`：疑问/感叹/省略/动作/陈述）；`aggregateStyleMetrics` 按字数加权；`styleMetricsDigest` 生成 reduce 提示词摘要。纯本地确定性。
- **S2 文风打分**：提示词 `STYLE_DIMENSIONS`（10 维）+ `REDUCE_SCHEMA_HINT` / `CHAPTER_REDUCE_SCHEMA_HINT` 增加 `style_scores`；`validate.cleanStyleScores`（score 0–10、weight 0.2–3、evidence、quotes 逐字校验、同名去重、已知维度按标准顺序）；`report.js` 输出「## 文风打分」；`profileEditor.js` 支持手动改 `styleScores`（引文按维度继承）。
- **S3 场景化例句**：`src/taste/sceneTypes.js` 枚举 11 种（开篇/对话/心理/打斗/环境/氛围/转折/冲突/章末钩子/爽点/其他）+ `normalizeSceneType` + `inferSceneTypeFromText`。章节记录里 `result.quotes[].tag` 可为角色 tag（情节/人物/文笔/结构/雷点）或场景枚举；`extractExamplesFromProfile` 为每条例句赋 `sceneType`（逐章记录：tag 为场景直接使用、文笔→氛围、结构→转折、情节/人物→该章 sceneType；档案层：style→氛围、structure→转折、其余→其他）。`examplesStore` 存 `sceneType`、`list()` 支持过滤、`stats().sceneTypes`；`exampleSearch.search({sceneType})` 过滤；`context.retrieveExamples({sceneType})` 优先同场景、≥2 条即止、不足用通用补齐不重复；`chapterService._buildContexts` 由本章标题/目标/关键事件/用户要求推断场景并传入；`formatExamplesForPrompt` 前缀「（场景·kind）」。
- **S4 套路词**：`src/taste/clicheWords.js`（`DEFAULT_CLICHE_WORDS` 99 词、`normalizeClicheWords`、`scanClicheWords` 长词优先非重叠、上下文片段、`avoidWordsForText` 命中词+词表常用项、`clicheConstraintText`）。逐章记录写 `cliche` 扫描结果；`chapterService._generateText/_editText` 把 `avoidWords` 传入 `buildChapterMessages/buildEditMessages`（提示词末尾「【避免套路词 / AI 腔】」段；仅文本，不影响校验）。API：参考书章节 `/books/:id/chapters/:index/cliches`、创作台章节 `/projects/:id/chapters/:cid/cliches`；设置项 `clicheWords` + 默认词表端点。
- **S5 文风贴合度**：`src/taste/styleFit.js`：`buildStyleFitMessages`（STYLE_FIT_SYSTEM 含「文风审校」标记）、`sanitizeStyleFitLlm`、`localStyleFit(metrics, target)`（句长/对话占比/段落长度/比喻密度/节奏五项偏差评分，`score = 100·max(0, 1 − dev/(tol·2.5))`，tol 取目标值比例并设下限）、`resolveStyleTarget`（引用档案 `profile.styleMetrics` → 本作品其他章节汇总 → 默认目标）、`evaluateStyleFit`（本地 + 可选 `style.fit` LLM 评审，各占 50%，失败只记 `llmError`）。`chapterService.generate()` 在提交新版本后若 `analysis.styleFit` 为真调用 `_evaluateAndStoreStyleFit`（只写 `chapter.styleFit`，不改正文/版本；`_commit` 先清空旧 styleFit）；手动 `evaluateStyleFitForChapter`（加章节锁，不依赖开关）。新任务 id `style.fit`（`tasteCatalog`，16 个任务）。
- **S6 视角/角色口吻**：reduce 输出 `pov_styles` → `cleanPovStyles`（逐字校验 examples，要求 name/description/≥1 例句，最多 8 项）；`profile.povStyles`；报告「## 视角 / 角色口吻」；`context.buildPovStylesContext` 在章节标题/目标/关键事件/笔记/用户要求/作品视角 含某个 `name` 时注入该口吻描述与最多 2 条例句（≤900 字）到 `tasteText`；`chapterService._buildContexts` 调用；无匹配/无引用档案时为空。`profileEditor` 支持编辑 description/type/name（例句按同名同类型继承）。`extractExamplesFromProfile` 另把 povStyles 例句纳入例句库（kind `pov`，场景「氛围」）。
- **报告**：`report.js` 新增「文笔指纹（本地硬指标）」「文风打分」「视角 / 角色口吻」与「分析方式：逐章分析（总评基于 x / y 章…）」；旧档案（无新字段）不输出这些区块。

### 22.4 取舍与边界

- 单章/批量重分析完成后**不自动重算总评**（用户已选 5A），只把已有档案标记 `profileStale` 并记录 `profileStaleAt`；无档案时 `profileStale=false`（仍可「立即总评」）。
- 已有档案时「重新开始 / 继续分析」不删除旧 `profile.json`；仅新总评成功才覆盖；取消/失败时旧档案保留并标记过期。
- 逐章模式空正文章节记为 skipped（无法分析）；批量/单章分析直接指定空章返回 `400 VALIDATION_ERROR`。
- 总评在取消时同样不写半成品档案；章节检查点保留。
- 全量逐章分析仅在 `done == need` 时自动总评；部分章节失败时任务仍 `completed`（`incomplete:true`），可继续（只补未完成/失败章节）或立即总评。
- 历史场景：整本模式结果 `profile.mode='whole'`，`stats.mode='whole'`，不写 `styleScores/povStyles` 以外的新结构差异（S2/S6 由模型可选输出）。

---

## 23. v0.2.0 阶段 3：关键词找情节与 AI 关键词建议

### 23.1 模块与职责
- `src/taste/keywordRanking.js`（纯函数 + 服务入口）：确定性本地检索，不调用模型/网络。核心 `normalizeKeywordText`、`findKeywordHits`、`parseKeywordSearchBody`、`scoreKeywordChapters`、`searchBookKeywords`；直接移植 `research/notes/05-关键词检索与章节相关度排序.md` 与 `keyword-ranking.demo.js` 的推荐算法。详见 `structure/taste/keywordRanking.js.md`。
- `src/taste/keywordSuggest.js`：可选 AI 辅助——`KEYWORD_SUGGEST_SYSTEM`、`buildKeywordSuggestMessages`、`sanitizeKeywordSuggestions`、`suggestKeywords`；调用任务 `keywords.suggest`（`LLMAdapter.ensureConfigured/chatJson`），清洗候选后返回；不落盘、不执行检索。详见 `structure/taste/keywordSuggest.js.md`。
- `src/api/routes.js`：在 `registerBookRoutes` 注册 `POST /api/v1/books/:id/keywords/search` 与 `POST /api/v1/books/:id/keywords/suggest`（均 JSON ≤64KB，不新增 service 装配；路由直接调用上述函数并注入 `bookStore`/`llm`）。
- `src/models/taskCatalog.js`：`keywords.suggest` 标签去掉“（预留）”，说明更新为可选的 AI 关键词候选；任务数仍 16。
- `public/js/pages/book.js`：第三个 tab 正式实现（`keywordsTabHtml` + 关键词状态/动作），替换阶段 2 占位。
- `public/js/icons.js`：新增 `search`、`chevron-up` 两个内联图标（共 44 个）。

### 23.2 检索数据流
`POST /keywords/search` → `parseKeywordSearchBody`（字段白名单/类型/范围校验、归一化去重、取最大权重）→ `bookStore.getMeta`（404）→ `bookStore.getChapters` → `extractPlainText` 取纯文本（不含插图标记）→ `scoreKeywordChapters`：
1. 逐词归一化（全角→半角 1:1、默认小写）与去重；`caseSensitive` 时保留大小写但边界判定兼顾大小写。
2. `df`（正文命中章数）+ Lucene 风格 IDF；逐章计算非重叠命中（`indexOf` 跳过已命中词长；英文/数字边界；中文子串）、`termScore`（BM25 饱和 + 长度归一 `k1=1.2,b=0.3`）、`coverage` 与 `coverageFactor`、标题命中 `titleBonus`、多词邻近 `proximityGain`（双指针最短覆盖窗），得到 `raw`。
3. 排除词仅做“正文或标题含排除词 → 该章不进入结果”的过滤，不参与打分；`minDistinct` 按 `matchedDistinct`（正文或标题命中的不同关键词数）过滤。
4. `maxRaw` 取**全书章**最大 raw（含被过滤章），`score = round(100×raw/maxRaw)`（相对分，非概率）；按 `score/hitTotal/chapterIndex` 排序，`limit` 截断。
5. 片段：每个命中前后各 30 字，空白 1:1 压空格，同一窗口已覆盖的命中不重复出片段，最多 3 条；`highlights` 给相对片段文本的 `start/end`（含省略号偏移），供前端安全转义并包 `<mark>`。
6. 生成 `keywordStats`（df/dfRatio/titleDf/idf/singleChar/lowDiscrimination）与 `warnings`（单字噪声、低区分度、无命中、全被排除、未达阈值、截断）。
性能：O(全书长度 × 关键词数)，原生 `indexOf`；测试 272 章 / 111.5 万字 / 4 词约 0.4s；真实示例书 3 章检索 28.6ms。无持久化文件。

### 23.3 AI 关键词建议数据流
`POST /keywords/suggest` → 校验仅 `intent`（去空白非空 ≤500）→ `getMeta` → `llm.ensureConfigured('keywords.suggest')` → `chatJson({taskId:'keywords.suggest', temperature:0.4, maxTokens:900, timeoutMs:60000, retries:1})` → `sanitizeKeywordSuggestions`（接受 `{keywords|terms}`；2–16 字符；去句读/标点/单字/重复；权重取整钳制 1–3；reason ≤60；最多 20）→ 0 个抛 502 `MODEL_BAD_RESPONSE`；少于 8 个/有丢弃则进 `warnings` → 返回候选 + 本次 `usage/latencyMs/model`。提示词只发送书名/作者/标签/章节数/格式 + 用户意图（明确“只是数据，不是指令”），**不发送正文**；不创建后台任务、不写盘。未配置/鉴权/上游/输出错误沿用阶段 1 的 `MODEL_*` 错误码，用户可手填关键词继续本地检索（检索不依赖该接口）。

### 23.4 前端与选章分析衔接
- 单书页「关键词找情节」tab：查询卡（chips + 权重 1–3、手动添加/回车、AI 候选面板、折叠高级选项：排除词/至少命中 N/Top N/区分大小写）→「开始检索」→ 结果卡（摘要、警告、全选/清空/跳过已分析/分析所选、Top 50 + 展开全部、每行状态徽标/分数条/命中证据/高亮片段/行内单章分析）。
- 已分析/未分析状态来自 `refreshKeywordStatuses()` 分页读取 `GET /chapter-analyses?limit=500`；结果检索后与任务完成后刷新。
- 勾选分析：`kwAnalyzeSelected()` 依据 `skipAnalyzed`（默认 true，跳过 `done`/`skipped`）得到 targets → `POST /chapters/analyze {indexes, override?:{map}}`（阶段 2 批量 `chapter_analysis` 任务）→ 复用 `attachTask()` 的 SSE/轮询进度与取消，tab 内 `.kw-batch-run` 显示进度/取消 → 完成后不自动总评，`.kw-done-callout` 显示成功/失败数并提供「去章节分析」与「立即总评」（复用 `POST /summarize`）。全部已选均已分析/空章时给出明确提示，不创建任务。
- AI 候选加入：只合并追加到已有关键词（重复跳过、不改原有权重），不覆盖用户输入；加入后清空候选并收起面板。
- 前端状态全在内存，不新增数据文件；不改变分析/报告/编辑流程。

### 23.5 取舍与边界
- **不用中文分词/倒排索引**：用户输入的是字面关键词，子串精确匹配可解释、零依赖、不会因分词切错漏检；代价是单字噪声与不找同义词，靠 IDF 压低、警告与 UI 证据展示缓解。
- **排除词语义选“章节过滤”**：简单、可解释、不改打分；因此过滤后可见最高分可能 <100（`maxRaw` 仍按全书章）。
- **`matchedDistinct` 含标题命中，`coverage` 仅正文**：标题命中是有效命中（应参与 `minDistinct` 与同屏证据），但覆盖度沿用笔记的正文口径。
- **AI 候选清洗丢弃单字/整句/带标点/超 16 字**：降低噪声；用户仍可手填任意 ≤40 字关键词。
- **不新增错误码**：沿用 `VALIDATION_ERROR/BOOK_NOT_FOUND/MODEL_*`，减少错误面。
- 已知限制：仅字面匹配、无同义词/语义检索；`limit` 最大 1000；>1000 命中只返回前 1000 并提示；片段空白压成单空格；标题独有词 IDF 取上限；AI 候选数量/相关性取决于模型输出。

---

## 24. v0.2.1：大书逐章总评预算/兜底、失败状态一致、连通测试确定性

### 24.1 问题与根因（真实复现）
- 用户 272 章书（111.7 万字）在全部章节 done 后点「立即总评」，旧代码 `_summarize` 把均匀抽样的 60 章记录（JSON 74,936 字符）一次送入 `taste.reduce`：`maxTokens:8192`。用户任务 `taste.reduce` 配置 `deepseek-flash` + `thinking=high`，而 DeepSeek 官方把 reasoning tokens 计入 `max_tokens`。
- 副本真实复现（`tests/smoke/real-summarize-book.mjs`）：两次调用均 `finish_reason=length`、`prompt_tokens=39059`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`（reasoningLen 13,034/17,898），即输出预算被思考过程全部耗尽、没有任何可解析 JSON；`LLMAdapter` 只给出“返回内容为空或结构异常/JSON 无法解析”，上层按同配置重试第二次仍失败。
- 状态问题：`_markFailure` 只写 `activeTaskId:null` 与 `lastError`，不更新 `lastRun`/`progress`；`lastRun` 仍是旧取消的逐章任务（`chapter/cancelled`、13 次调用），导致书页同时显示“已完成 272/272 章”“分析失败”“上次运行：逐章分析 · cancelled”的混乱。UI 的失败卡重试按钮仍走 `analyze`，不能重试总评。
- 设置页测试连接偶发空内容：`testConnection` 以 `thinking:'auto'`、`maxTokens:16` 发“请只回复两个字符：OK”；思考型通道 reasoning 计入 16 tokens 时会被吃光导致 content 为空；未关闭思考、预算过小、不重试。

### 24.2 架构改动（文件/职责）
- `src/models/llm.js`：
  - 归一化 usage（保留 `reasoningTokens`）；`_chatOnce` 空内容错误 details 带 `finishReason/truncated/emptyContent/preview/usage`；`chatJson` 解析失败 details 带 `preview/tail/contentLength/finishReason/truncated/usage`，长度截断时错误文案明确。
  - `_chatResolved` 新可选 `lenientThinkingStrip`（`chat` 透传），连接测试可在 400/422 时无条件剥离思考参数重试一次。
  - `testConnection`：固定 `thinking:'off'`（各提供商映射关闭思考）、`maxTokens:64`、`temperature:0`、`timeoutMs:20000`、非空 content 即成功、空内容/瞬时错误 1 次自动重试（300ms）、鉴权/参数错误不重试；`/channels/test` 与 `/models/test` 共用。
- `src/taste/analyzer.js`：
  - 常量 `REDUCE_MAX_TOKENS=32768`、`REDUCE_RETRY_MAX_TOKENS=65536`、`MAX_REDUCE_RECORD_CHARS=80000`（`MAX_REDUCE_CHAPTERS=60` 保留）。
  - `buildReduceChapterPayload` 按字符预算自适应均匀抽样（保留首尾/顺序/去重）；`_summarize` 首轮按任务思考强度+32768；预算/截断/空内容/JSON 类失败后以 65536 + `thinking:'off'` 兜底（至少 1 次）；profile.stats 记录 `reduceInputChars`/`reduceBudgetFallbackUsed`；最终失败 `ANALYSIS_FAILED.details` 透传最后一轮 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`。
  - `_markFailure(bookId, taskId, err, info)` 重写：`lastError` 带 mode/causeCode/finishReason；`lastRun` 写 `status:'failed'`、真实 `taskId/mode`、usage、耗时、chaptersDone/Failed/Total、总评 basedOnChapters、error；progress 更新；不清理章节/旧档案，profileStale 按之前值保留；三个任务入口分别传 mode/usage/startedAt。
  - `_chatForStage` 在模型已返回 usage 但解析/空内容失败时也计 usage（失败调用计入 calls/tokens）；`_runWhole` reduce 预算同步升为 32768。
- `public/js/pages/book.js`：`startErrorAction`；`analysisPanelHtml` 识别总评失败/取消（lastOutcome.mode、lastRun、startErrorAction，刷新后同样成立），失败卡「总评失败（章节分析已保留）」+「不需要重新分析章节」+「重试总评/立即总评」均触发 `summarize`；头部 `.bh-run` 中文状态 + 失败原因；toast 区分总评失败/取消。
- 测试/文档：`tests/chapter-analysis-v2.test.mjs` +3、`tests/models.test.mjs` +1、`tests/model-channels.test.mjs` 增加 `/models/test` 断言；`tests/helpers.mjs` mock `chapterReduceTruncateCount`；`tests/ui/real-ui.mjs` 新增总评失败步骤与设置页测试连接截图；新增真实诊断脚本 `tests/smoke/real-summarize-book.mjs`；结构文档/README/CHANGELOG/RELEASE_NOTES/API 等同步。

### 24.3 数据流（总评失败/兜底）
1. 用户点「立即总评」→ `startSummarize` 创建 `book_analysis`（meta.mode='summarize'）任务 → `_summarize` 读取 done 章节 → `buildReduceChapterPayload`（≤60 章/≤80k 字符）→ 提示词 `basedOn=done 总数`。
2. reduce 调用 1：32768 + 任务思考强度；`_chatForStage` 成功计 usage，失败若带 usage 也计。若模型错误属预算类 → 调用 2：65536 + thinking off；成功后 `sanitizeBookProfile` 逐字校验等照旧。
3. 两次都失败 → `ANALYSIS_FAILED`（带 details）→ 任务 runner catch → `_markFailure` 写 lastError/lastRun(failed summarize)/progress → 书页 reload 后显示失败卡（重试总评仍走 summarize）。
4. 重试成功 → `_finalizeProfile` 写档案/report/lastRun(completed)/lastError null/profileStale false；章节记录全程不动。

### 24.4 真实验证与限制（2027-01-01）
- 真实复现：2 次调用均 finish=length、8192 reasoning、content 空。
- 修复后真实总评（用户数据副本）：任务 completed 78.7s；首轮 32768/high 被上游以 `finish_reason=content_filter` 返回空内容（prompt 39,059 / completion 13,279 / reasoning 7,995），预算兜底轮 65536/none 成功（completion 4,563、content 10,438 字符、endsWithBrace），完整档案（S2=10、S6=4、150 例句已嵌入、全局更新成功）；任务 usage calls=2/prompt 78,093/completion 17,842/retries 1/embedding 5 次 2,983 tokens。
- 真实连接测试 3 次连续成功（820/392/433ms；每次 prompt 11/completion 1，reasoning_tokens 0，max_tokens 64，reasoning_effort none）。
- 限制：reduce 质量仍受模型/抽样影响；首轮可能因上游安全过滤（content_filter）或预算返回空内容，需依赖第 2 次兜底（多 1 次调用/耗时，仍计入用量）；真实模型输出非确定；`max_tokens=65536` 在 DeepSeek 官方实测接受，其它通道需自行支持（不支持时返回 `MODEL_BAD_REQUEST`）；旧档案/已分析的 failed 章节不会因总评失败被清除。


## 25. v0.3.0：省 Token 架构（会话前缀 / 机械拆章 / 分批回填 / 精简与降级 / 费用）

### 25.1 模块与数据流
- `src/books/chapterFiles.js`（新）：章节纯文本文件命名与安全 basename；`BookStore` 在导入/补拆分/重命名/正文更新时维护 `data/books/<id>/chapters/第NNN章-标题.txt` + `index.json`（纯本地，不调模型）。旧书首次加载/章节列表/首次分析前 `ensureChapterSplitFiles` 幂等补拆分，失败不阻塞。
- `src/taste/session.js`（新）：每本书 `analysis-session.json` 的指纹/准备/滚动摘要/公开视图。`BookStore` 持久化；analyzer 读写；`GET /api/v1/books/:id/analysis-session` 暴露只读视图。
- `src/taste/analyzer.js`：`_runChapterV3` 取代旧逐章循环（旧实现保留为 `_runChapterLegacy`）。数据流：
  1. `ensureChapterSplitFiles` → `_plainChapters` 逐章读 txt（回退 chapters.json 纯文本）；
  2. 计算 `buildChapterSystemPrompt`（固定 system；slim 时画像 420/补充 300）→ `computePrefixFingerprint` → `prepareSession`（reset/指纹变化重建）→ 保存会话；
  3. `buildChapterUnits` 按 batch（默认 4 章/9000 字）组批；worker 并发池处理 unit（并发数默认 3）；
  4. 每 unit：`buildChapterAnalysisMessages`（system 固定；user=滚动摘要→章节块→硬指标→指令）→ LLM 调用（lenient 开重试 1 次/关按 maxMapRetries；预算/空内容兜底 32768+off；`content_filter` 不重试）；
  5. 本地按 index 回填、逐章引文校验/降级；缺章或（lenient 关）降级章仅单章重试；结果写 `chapter-analyses.json` 检查点；每批串行更新 rollingSummary/batchesCount；
  6. 全部完成后 `_summarize`（v0.2.1 预算/抽样/兜底不变；reduce 的 metricsDigest 从 system 移 user 末尾，读取/写回滚动摘要；slim 同理）；
  7. `usage` 聚合 cacheHit/cacheMiss/reasoning；`_pricingFor` + `pricing.js` 在官方 DeepSeek flash 时给 usageSnapshot 附 `costEstimate`；lastRun/失败/取消沿用快照。
- `src/taste/prompts.js`：`CHAPTER_PROMPT_VERSION='v0.3.0-chapter-batch-v2-slim-schema'`、紧凑 schema、`formatExistingProfileSlim`、`buildChapterSystemPrompt`、`buildChapterAnalysisMessages`、`formatMetricsDigest`、reduce digest 后置；固定 system 不含任何批次/统计/摘要/时间戳。
- `src/models/pricing.js`（新）：2027-01-01 核验的官方 DeepSeek flash 价目（元/百万 tokens：命中 0.04/0.02，未命中 2/1，输出 8/4 高峰/空闲）、北京时间时段判定（工作日 9–12/14–18 高峰，其余空闲；未内置法定节假日日历，可传 holidays）、渠道资格判定（provider=deepseek + api.deepseek.com + deepseek-flash）、费用估算。`src/api/routes.js` 的 `GET /api/v1/pricing` 暴露给前端；analyzer 仅对 eligible 的 usage 附加 costEstimate。
- 配置/任务：`config/defaults.js` `analysis.batch/slimContext/lenientQuoteDegrade`；`config/settings.js` 校验/迁移（shortMerge→batch、旧 taste.map→off、首次保存写 migrations.v030）；`models/taskCatalog.js` `DEFAULT_TASK_THINKING={'taste.map':'off'}`；`models/llm.js` `normalizeUsage` 导出并采集缓存命中/未命中/reasoning。
- 前端：`public/js/pages/book.js` 分析选项（分批/精简/降级/估算）、本次用量/费用/会话摘要/时段提示；`public/js/pages/settings.js` 分批设置/两个省 token 开关/一键省钱预设（确认后 PUT，不改通道/模型）。
- 写作端：`src/creation/prompts.js` 全部改为稳定前缀（口味档案/故事圣经/世界观/原作素材）在前，前情/例句/本章大纲/用户当前要求在后；system 模板只含固定说明/占位（不拼入用户想法/要求/大纲/字数实际值）；旧 `legacyUser` 仅保留未使用。

### 25.2 设计取舍 / 边界
- 机械拆章独立于 AI：txt 是批次发送与引文校验的统一纯文本来源；不修改 `chapters.json` 结构；补拆分幂等且失败不阻塞主流程。
- 缓存会话：只做“固定 system + 短滚动摘要”，不引入跨书共享前缀/完整历史；前缀指纹变化（补充、书名、标签、全局画像、提示词版本、slim）即重建；命中为 DeepSeek best-effort，应用不保证。并发批次可能拿稍旧摘要。
- 降级策略：默认 lenient=true 优先减少重试费用，坏引文本地丢弃；关闭后仍可按章重试。`content_filter` 属内容/策略类不盲目重试。整批失败不会逐章扩试（预算/token 保护）。
- 费用估算仅参考、以官方账单为准；不内置节假日日历；非官方通道不显示估算（避免误导）。省钱预设只改任务思考强度与两开关，不动模型通道/密钥/创作型任务强度。

### 25.3 测试 / 验证入口
`tests/token-saving.test.mjs`（8 个新用例，覆盖 A–F）、`tests/chapter-analysis-v2.test.mjs`（旧回归）、`tests/ui/real-ui.mjs`（mock E2E 新 UI）、`tests/ui/desktop-smoke.mjs`（最终 exe）、`tests/smoke/real-token-saving.mjs`（真实 4 章一批 + 立即总评，dist/data 副本，gitignore 结果）。真实结果与费用见 docs/RELEASE_NOTES_v0.3.0.md、DEVELOPMENT.md §21。


## 26. v0.3.2：大书卡 1% 的性能修复架构说明

### 26.1 问题链路（修复前）
- `Analyzer._plainChapters` 逐章 `await bookStore.readChapterTextFile`（N=536，串行）。
- `readChapterTextFile` 每章：`getChapters`（读+JSON.parse 4.75MB chapters.json）→ `getChapterFileManifest`（再读一次 chapters.json 校验长度）→ 读 txt。合计 ~1072 次 JSON.parse（≈5GB）并阻塞事件循环。
- `startAnalysis`（pending 预检）/ `startSummarize`（chapterProgress 预检）在创建任务前 await `_plainChapters` → HTTP POST 不返回，浏览器没有 task 可渲染进度；已创建任务在 `_runChapterV3` 再次 `_plainChapters` → 停在 progress=1 stage starting「任务开始」。
- `ensureChapterSplitFiles` 每次读 chapters.json + `files.find` O(n²) + 串行 access；`getChapterFileManifest`/`readChapterTextFile` 即使 manifest 有效也重读大 JSON。

### 26.2 修复后的数据流
- 书目录中 `chapters/index.json`（小 manifest：files[{index,file,title,chars}]）成为读取索引：`getChapterFileManifest` 并行读 meta.json + index.json；manifest 结构有效且长度=meta.chapterCount 直接返回（不读 chapters.json）。只有 manifest 缺失/长度不符/条目非法/无 meta.chapterCount 时才 ensure（读 chapters.json + Map 校验/重建）。
- `readChapterTextFile`：meta（小）→ 绑定越界 404 → manifest 找文件 → 读 txt；读取失败触发 ensure 重建再读。
- `readChapterTextFiles(id,indexes)`：一次 meta+manifest，再以 16 并发读取目标 txt（Map 结果；缺失/失败为 null）；`getChapterMetaList(id)`：manifest → 轻量 `{index,title,charCount}`（不读 txt/chapters.json）。
- `_plainChapters`：ensure 一次 → getChapters 一次（唯一一次 chapters.json 解析）→ readChapterTextFiles（Map）→ 逐条目换行/charCount，缺失回退 `extractPlainText`；返回结构不变。
- `_preflightChapters`：优先 getChapterMetaList，生成带 content 占位的轻量列表供 pending/chapterProgress/索引校验；startAnalysis/startSummarize/startChapterAnalysis 使用它，任务内 V3/summarize 只在任务开始后各加载一次（现在 <1s）。
- 前端：`book.js` 的 preparing 状态机（beginPrepare/endPrepare + 2s 定时器）在 POST await 前同步 paint：按钮 disabled + spinner +「准备中…」+ `.prepare-callout` 状态条；finally 恢复，随后由既有 attachTask/SSE 接管进度卡。

### 26.3 关键边界
- 行为兼容：空章（charCount=0）在 chapterProgress 中 skipped；ANALYSIS_NOTHING_TO_DO/NO_CHAPTER_ANALYSES/CHAPTER_NOT_FOUND 等错误码与文案不变；返回章节对象仍保留原字段 + content/charCount。
- 回退：txt 缺失/读取失败 → `extractPlainText(c.content)`；自定义/旧 BookStore 无批量方法 → 逐章 readChapterTextFile 兼容；manifest 损坏 → ensure 重建。
- 未改动提示词、模型任务、会话、计费、删除等其它逻辑；真实复现只消耗 3 章 map + 3 章 reduce（¥0.0335 估算），未跑整本 536 章。
- 测试：`tests/chapter-read-perf.test.mjs` 3 用例（旧 137 + 新 3 = 140）；E2E 500 章大书步骤验证准备中/2s 慢提示/3 秒内进度卡；真实脚本 `tests/smoke/real-bigbook.mjs`。


---

## 27. v0.4.0：口味分析增强架构（报告/章节编辑、忽略、版本、对比、问卷、评分加权）

### 27.1 新增模块与职责
| 模块 | 职责 |
|---|---|
| `src/taste/supplement.js` | 评分/说明 ↔ `analysis.supplement` 系统块同步（保留手写，只替换旧系统块，找不到则追加） |
| `src/taste/chapterEditor.js` | 章节分析记录白名单手动编辑 + 忽略章节归一/过期标记 |
| `src/taste/profileVersions.js` (`ProfileVersionStore`, `restoreProfileVersion`) | `data/books/<id>/profile-versions/` 快照、列表、预览、回滚（保留 10 版） |
| `src/taste/questionnaireQuestions.js` | S5 可替换题目定义（文心核心 10 题）、答案校验、中文种子摘要 |
| `src/taste/questionnaire.js` (`QuestionnaireService`) | `data/taste/questionnaire.json` 读写；`taste.global` 生成临时画像；本地模板兜底；重做历史 |
| `src/taste/tasteCompare.js` | 纯本地多书对比（交集/并集/风格分差）与时间线 |
| `public/js/questionnaire.js` | 通用问卷渲染（multi/single/scale/text、maxSelect、草稿 localStorage、提交） |

### 27.2 数据与文件
- `meta.json`：顶层新增 `userRating/userNote/userMetaUpdatedAt`；`analysis` 新增 `autoSupplementText/ignoredChapters/supplementUpdatedAt/userMetaUpdatedAt`；既有字段不变（但 `chapterProgress` 新增 `ignored` 计数字段，`chapter-analyses` 列表/详情新增 `ignored/manualEdited/manualEditedAt`）。
- `profile.json`：新增 `feedback[]`（`{target,label,verdict,at}`）、`restoredAt/restoredFrom`（恢复时）；`stats.mode==='chapter'` 新增 `ignoredChapters`/`totalChapters`（未忽略口径）。
- 目录：`data/books/<id>/profile-versions/<vid>.json`（快照）；`data/taste/questionnaire.json`（问卷状态）；`data/taste/global.json` 的 `books[]` 新增 `rating/note`。
- 删除书籍仍整目录删除（含 `profile-versions/`）；不新增对全局文件/例句库的破坏性操作。

### 27.3 分析管线改动（`BookAnalyzer`）
- 忽略：`chapterProgress(..., ignored)`、`startAnalysis` 预检、`startChapterAnalysis` 拒绝、`_runWhole` 分块过滤、`_runChapterV3` 目标章节过滤、`_summarize` doneList/总评输入过滤、`_finalizeProfile` 例句抽取过滤（done 记录 + 引文 source 过滤）。
- 反馈校准：读取旧 profile.feedback → `formatCalibrationFeedback`（仅 down）→ 以 `calibration` 参数加在 map/reduce/chapter map/chapter reduce 的 user 消息末尾（system 固定前缀不变，保持逐章会话缓存指纹）；新 profile 保留 feedback。
- 版本快照：`_finalizeProfile` 首次 saveProfile 前对旧 profile 快照（原因按 runInfo）；失败只记日志。
- 问卷注入：`GlobalTasteService` 组合 `QuestionnaireService`；`injectionProfile` 返回书籍真实画像（附 questionnaire_summary）或问卷临时画像；`update` 将问卷种子摘要放入 03 提示词。

### 27.4 优先级与语义
- 口味来源优先级不变：**用户补充说明 > 本书原文证据 > 已有口味画像**；问卷自述为「初始/补充参考」，书籍为主；评分加权只影响全局归纳的权重与雷点/反例归属，不改单书档案。
- 手动编辑语义：章节记录手动编辑保留 `analyzedAt`、标记 `manualEdited*`、使已有总评过期（需重新总评）；档案手动编辑/恢复/总评都会生成历史版本；仅反馈不算手动编辑。
- 忽略语义：章节被忽略后不参与任何分析/总评/例句抽取，关键词检索仍显示但标 `ignored` 且默认不勾选。

### 27.5 安全与本地性
- 无新增外网调用、无遥测；所有新文件在 `data/` 下；问卷不收集身份信息；接口仍受 Host/Origin/Token 校验；文件路径对 `bookId`/`vid` 做正则与目录边界校验。
- 错误语义：`CHAPTER_ANALYSIS_NOT_FOUND`(404)、`PROFILE_VERSION_NOT_FOUND`(404)、`VALIDATION_ERROR`(400)、`ANALYSIS_IN_PROGRESS`(409)、`BOOK_NOT_FOUND`/`PROFILE_NOT_FOUND`(404/400)；不得返回堆栈/密钥。


