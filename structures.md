# structures.md — structure 文档总索引与总说明

> 知鱼 DeepFin 的逐文件结构文档索引。规范见 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md)。
> 当前状态：**里程碑 2 完成** · 共 91 份 structure 文档，覆盖 `src/`（65 个源文件）、根文件（5）、`public/`（4）、`examples/`（2 组）、`scripts/`（1）、`tests/`（14，含新增 3 份）。里程碑 2 新增：`src/creation/`（13）、`src/update/`（1）、`src/storage/projectStore.js`、`src/api/routes.projects.js` / `routes.creation.js`、新测试与真实创作冒烟文档。
> 维护约定：每个新建/修改的代码、配置、脚本、测试、示例、静态资源文件都要同步更新对应 `.md`；删除/重命名文件要同步移动/删除文档并更新本索引。

## 怎么读

- 想理解整体设计 → 先读 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；要看 HTTP 对接细节 → [docs/API.md](docs/API.md)；写插件 → [docs/PLUGINS.md](docs/PLUGINS.md)。
- 想改某个文件 → 先读本页找到它的说明，再读源码；文档包含职责、导出与签名、参数/返回、依赖、数据流与示例。
- 想运行/测试 → [README.md](README.md) 或 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)。

## 目录映射

| 源 | 说明文档 |
|---|---|
| `src/core/*.js` | `structure/core/<文件名>.md` |
| `src/config/*.js` | `structure/config/<文件名>.md` |
| `src/books/*.js` | `structure/books/<文件名>.md` |
| `src/storage/*.js` | `structure/storage/<文件名>.md` |
| `src/plugins/*.js` | `structure/plugins/<文件名>.md` |
| `src/models/*.js` | `structure/models/<文件名>.md` |
| `src/retrieval/*.js` | `structure/retrieval/<文件名>.md` |
| `src/taste/*.js` | `structure/taste/<文件名>.md` |
| `src/creation/*.js` | `structure/creation/<文件名>.md`（里程碑 2） |
| `src/update/*.js` | `structure/update/<文件名>.md`（里程碑 2） |
| `src/api/*.js` | `structure/api/<文件名>.md` |
| `src/app.js` | `structure/app/app.js.md` |
| 根文件（server.js、package.json、.gitignore、LICENSE、start.bat） | `structure/root/<名>.md`（dotfile 去前导点） |
| `public/*` | `structure/public/<文件名>.md` |
| `examples/plugins/<id>/` + 打包 zip | `structure/examples/<id>.md` |
| `examples/market/`（registry + packages） | `structure/examples/market.md` |
| `scripts/*.mjs` | `structure/scripts/<文件名>.md` |
| `tests/**`（helpers、测试、冒烟、示例文本） | `structure/tests/<文件名>.md` |

豁免（不单文件建 structure 文档）：`docs/*.md`、`README.md`、本文件、`structure/**`、`design/**`、`research/**`（只读基线）、`data/**`（本地运行时数据，不入库）。生成物 `examples/market/packages/*.zip`、`examples/market/registry.json` 归并在 `market.md` 与插件文档。

---

## 1. 根与入口（5）

- [package.json](structure/root/package.json.md) — 包清单与脚本（start/test/smoke:real/build:market）、零依赖、ESM、Node ≥20。
- [.gitignore](structure/root/gitignore.md) — 忽略 `.env.local`、`data/`、测试临时产物、浏览器缓存、编辑器文件。
- [LICENSE](structure/root/LICENSE.md) — PolyForm Noncommercial 1.0.0 全文。
- [start.bat](structure/root/start.bat.md) — Windows 启动脚本（`node server.js`）。
- [server.js](structure/root/server.js.md) — 服务入口：加载 `.env.local` → `createApp` → 监听 `127.0.0.1`、优雅退出。

## 2. 应用装配与 HTTP 入口（1）

- [src/app.js](structure/app/app.js.md) — `createApp()` 依赖装配、请求生命周期（安全头/Host/Origin/Token/路由/静态/错误）、`start/close`。

## 3. core 基础层（12）

- [errors.js](structure/core/errors.js.md) — `AppError`、`ErrorCodes`、统一错误响应。
- [ids.js](structure/core/ids.js.md) — `newId` / `randomToken`。
- [atomic.js](structure/core/atomic.js.md) — 原子写（临时文件→fsync→rename）、`readJson/writeJson`、fsync 开关。
- [lock.js](structure/core/lock.js.md) — `KeyedLock` 按 key 串行互斥。
- [jsonUtil.js](structure/core/jsonUtil.js.md) — LLM JSON 容错解析、平衡片段截取。
- [logger.js](structure/core/logger.js.md) — 结构化日志、密钥脱敏与掩码。
- [events.js](structure/core/events.js.md) — `EventHub` 进程内 SSE 频道订阅/广播/心跳。
- [tasks.js](structure/core/tasks.js.md) — `TaskManager` 任务状态机、持久化、事件发布、重启恢复。
- [multipart.js](structure/core/multipart.js.md) — 内存 multipart（字段+文件）解析。
- [http.js](structure/core/http.js.md) — 安全头、JSON/错误响应、有上限读体、静态路径安全解析与静态服务。
- [router.js](structure/core/router.js.md) — 极简路由器（参数/通配/405）。
- [zip.js](structure/core/zip.js.md) — ZIP 读（stored/deflate + 限制）与写（stored）、CRC、`ZipError`。

## 4. config 配置层（3）

- [env.js](structure/config/env.js.md) — `.env` 解析与加载（`parseEnvText/loadEnvFile/envInt`）。
- [defaults.js](structure/config/defaults.js.md) — 默认设置、枚举、`deepMerge/cloneSettings`。
- [settings.js](structure/config/settings.js.md) — `SettingsStore` 三层合并、校验、密钥语义、公开掩码视图。

## 5. books 书库解析（8）

- [encoding.js](structure/books/encoding.js.md) — TXT 编码检测（UTF-8/UTF-16/GB18030/Big5 等）与规范化。
- [chapterSplitter.js](structure/books/chapterSplitter.js.md) — TXT 章节标题识别、聚合、长度回退与细分。
- [xml.js](structure/books/xml.js.md) — EPUB 用 XML 工具（实体、属性、元素、文本）。
- [html.js](structure/books/html.js.md) — XHTML 转纯文本与标题提取。
- [txtParser.js](structure/books/txtParser.js.md) — TXT 解析（元信息嗅探 + 解码 + 切章）。
- [epubParser.js](structure/books/epubParser.js.md) — EPUB 解析（ZIP→container→OPF→spine + nav/NCX 目录）。
- [formatRegistry.js](structure/books/formatRegistry.js.md) — 格式注册表、冲突校验、按插件注销、`PLUGIN_REQUIRED_FORMATS`。
- [importService.js](structure/books/importService.js.md) — 导入路由与错误分类（需插件/不支持/EPUB 无效等）。

## 6. storage 书架（1）

- [bookStore.js](structure/storage/bookStore.js.md) — `data/books/<id>/` 全部文件读写、章节重命名、删除、锁。

## 7. plugins 插件框架与市场（4）

- [manifest.js](structure/plugins/manifest.js.md) — manifest 校验与 API 版本兼容、常量。
- [context.js](structure/plugins/context.js.md) — `activate(context)` 上下文与 `registerBookFormat`。
- [loader.js](structure/plugins/loader.js.md) — `PluginManager` 安装/启用/禁用/卸载/自动加载/失败隔离。
- [market.js](structure/plugins/market.js.md) — `MarketManager` 注册表读取、列表、下载安装、错误归一化。

## 8. models 模型适配（4）

- [upstream.js](structure/models/upstream.js.md) — 上游 HTTP、超时、错误分类、脱敏、重试。
- [llm.js](structure/models/llm.js.md) — `LLMAdapter`（chat / chatJson / chatStream / testConnection / listModels）。
- [embedding.js](structure/models/embedding.js.md) — `EmbeddingAdapter`（批量、排序、维度校验、testConnection）。
- [image.js](structure/models/image.js.md) — `ImageAdapter`（b64/url 保存、备用模型、零成本连通测试）。

## 9. retrieval 检索（4）

- [tokenize.js](structure/retrieval/tokenize.js.md) — 中文二元组 + 英文整词分词与停用词。
- [bm25.js](structure/retrieval/bm25.js.md) — `BM25Index` 本地关键词检索。
- [vector.js](structure/retrieval/vector.js.md) — 余弦相似度、向量排序、分数归一化。
- [hybrid.js](structure/retrieval/hybrid.js.md) — 向量 0.7 + BM25 0.3 混合打分。

## 10. taste 口味分析与例句（10）

- [prompts.js](structure/taste/prompts.js.md) — 01/02/03 提示词、schema 提示、注入片段、消息构建器。
- [chunker.js](structure/taste/chunker.js.md) — 6–10k 字分块、少量重叠、超长章切分。
- [validate.js](structure/taste/validate.js.md) — 引文逐字校验、01/02/03 清洗、降级统计。
- [report.js](structure/taste/report.js.md) — 单书档案 → Markdown 报告。
- [exampleExtract.js](structure/taste/exampleExtract.js.md) — 从档案抽取例句文档（去重/上限/排序）。
- [examplesStore.js](structure/taste/examplesStore.js.md) — 例句库 JSON 存储（替换/删除/向量/统计）。
- [exampleSearch.js](structure/taste/exampleSearch.js.md) — 例句检索（local/vector/auto 回退与混合）。
- [globalTaste.js](structure/taste/globalTaste.js.md) — 全局「我的口味」服务（03 聚合/注入/补充/示例）。
- [analyzer.js](structure/taste/analyzer.js.md) — `BookAnalyzer` 单书分析管线与任务编排。
- [demo.js](structure/taste/demo.js.md) — 示例书/档案/例句/全局画像（不调用模型、sample 标记）。

## 11. api 路由（1）

- [routes.js](structure/api/routes.js.md) — 全部 `/api/v1` 路由、参数校验与响应映射表。

## 12. public 占位页（4）

- [index.html](structure/public/index.html.md) — 占位页结构、状态卡、主题切换按钮。
- [styles.css](structure/public/styles.css.md) — E 亮色 / F 暗色 token、布局与组件样式。
- [app.js](structure/public/app.js.md) — 主题切换与只读状态刷新（textContent 写入）。
- [favicon.svg](structure/public/favicon.svg.md) — 站点图标。

## 13. examples 示例（2）

- [example-markdown-format](structure/examples/example-markdown-format.md) — 示例插件（manifest + `index.mjs` + `parseMarkdown` + zip 产物）。
- [market](structure/examples/market.md) — 示例市场注册表与 packages（含 PDF/DOCX 占位条目）。

## 14. scripts 脚本（1）

- [build-market.mjs](structure/scripts/build-market.mjs.md) — `buildPluginZip` / `buildMarket`：打包示例插件并写注册表。

## 15. tests 测试（11）

- [helpers.mjs](structure/tests/helpers.mjs.md) — 测试启动器、mock 上游、口味 mock 处理器、EPUB 夹具、SSE 读取。
- [core.test.mjs](structure/tests/core.test.mjs.md) — core 基础模块单测。
- [books.test.mjs](structure/tests/books.test.mjs.md) — 解析、章节、存储、导入错误路径单测。
- [settings.test.mjs](structure/tests/settings.test.mjs.md) — 设置合并、密钥掩码/更新语义、校验、脱敏。
- [plugins.test.mjs](structure/tests/plugins.test.mjs.md) — 插件规范、安装/启用/禁用/卸载/回滚、市场（本地 + HTTP）。
- [models.test.mjs](structure/tests/models.test.mjs.md) — LLM/Embedding/Image 适配器（mock 上游：流式、重试、错误、超时、回退）。
- [retrieval.test.mjs](structure/tests/retrieval.test.mjs.md) — 分词/BM25/向量/混合与 `ExampleSearch` 全模式。
- [pipeline.test.mjs](structure/tests/pipeline.test.mjs.md) — 提示词/分块/校验/报告单测 + 口味分析端到端（重试/降级/注入/补建向量）。
- [api.test.mjs](structure/tests/api.test.mjs.md) — API 端到端（安全、Token、导入、演示数据、插件市场、模型、SSE）。
- [smoke-real-api.md](structure/tests/smoke-real-api.md) — 真实 API 冒烟脚本 `tests/smoke/real-api.mjs`（流程、步骤、输出、结果文件）。
- [sample-book.txt.md](structure/tests/sample-book.txt.md) — 冒烟用约 1100 字中文示例书。

---

## 文档索引（不属于 structure/ 的文档）

- [README.md](README.md) — 项目介绍、快速开始、配置、测试、目录结构、已知限制。
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（硬性规则、技术约定、配置/密钥、模型通道、持久化、测试、structure 同步、安全、Git/许可证）。
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构与数据流（请求生命周期、导入、插件、模型、分析管线、检索、任务/SSE、数据布局、取舍、真实接口发现）。
- [docs/API.md](docs/API.md) — 对外本地 API 完整文档（通用约定、错误码表、SSE、全部端点、对接示例）。
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、manifest、上下文、ZIP、注册表、示例插件、PDF/DOCX 占位与限制。
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — structure 文档规范与模板。
- 基线资料（只读）：[design/README.md](design/README.md)、[design/ui-prototype.html](design/ui-prototype.html)、[research/README.md](research/README.md)、[research/prompts/](research/prompts/)。

---

## 本轮摘要（里程碑 1 收尾）

- 新增/迁移并统一在「知鱼 DeepFin」品牌下：48 个 `src/` 源文件、`server.js`、占位页、示例插件与市场、构建脚本、8 个测试文件 + helpers + 真实冒烟脚本与示例书、6 份 docs 文档、本索引与 71 份 structure 文档。
- 规范同步点：`src/taste/prompts.js` 追加 `*_SCHEMA_HINT`（真实冒烟发现必需）与 03 全局补充段；`src/taste/analyzer.js` 在自动更新全局画像前先写 `lastAnalyzedAt`、`max_tokens` 提到 8192；`src/books/chapterSplitter.js` 标题正则允许「第 12 卷」空格；`src/books/epubParser.js` NCX 嵌套目录与标题覆盖规则；`src/models/*` 提供 `ensureConfigured()` 公开方法；`src/core/atomic.js` 增加测试用 fsync 开关；`src/core/errors.js` 增加 `FORMAT_INVALID/FORMAT_CONFLICT/VECTOR_INDEX_EMPTY` 并移除未用错误码。
- 测试状态：`npm test` 55 个用例全部通过（含端到端、SSE、安全与错误路径）；`npm run smoke:real` 真实 API 冒烟（DeepSeek deepseek-flash 01→02→03 + 硅基流动 bge-m3）通过（详见 `tests/smoke/last-smoke-result.json`，不提交）。已验证项、未完成项与已知限制见交付回报与 [README.md](README.md)。
- 维护提示：后续修改 `src/` 等文件时，请同步更新本页对应条目指向的 `.md` 及其签名/数据流小节；新增类别时在本页增加一节并更新 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) 的映射表。

---

## 16. 里程碑 2 新增文档（20）

### creation 创作引擎（13）

- [creation/prompts.js.md](structure/creation/prompts.js.md) — 04~09 与配套提示词/schema hint/消息构建器/绘画提示词。
- [creation/validate.js.md](structure/creation/validate.js.md) — 04/06/07/圣经增量/正文的清洗与字数、标题规范化。
- [creation/context.js.md](structure/creation/context.js.md) — 口味档案/圣经/前情/人物/伏笔/世界观/例句/同人原书素材的上下文装配。
- [creation/personaStore.js.md](structure/creation/personaStore.js.md) — 人设存储（内置默认编辑不可改删、自定义 CRUD、data/personas.json）。
- [creation/personaService.js.md](structure/creation/personaService.js.md) — 两个口吻开关的包装/降级/删除后设置回退。
- [creation/projectService.js.md](structure/creation/projectService.js.md) — 作品校验、CRUD、列表摘要、详情与 TXT/MD 导出。
- [creation/bibleService.js.md](structure/creation/bibleService.js.md) — 故事圣经初始化/手动编辑/增量合并、滚动摘要与本地兜底。
- [creation/outlineService.js.md](structure/creation/outlineService.js.md) — 04 大纲任务生成、读取叠加状态、PUT 编辑、确认、assertCanWrite。
- [creation/chapterService.js.md](structure/creation/chapterService.js.md) — 05 生成、08 四操作、手动保存、版本/恢复、自动连写互斥。
- [creation/chatService.js.md](structure/creation/chatService.js.md) — 对话式创作（detectIntent、短回复/草稿、消息记录、口吻只包 reply）。
- [creation/consistencyService.js.md](structure/creation/consistencyService.js.md) — 06 一致性自检与 chapter.consistency 保存。
- [creation/characterService.js.md](structure/creation/characterService.js.md) — 07 人物图鉴、形象图生成/尺寸自适应、上传校验、受控媒体。
- [creation/autoWriteService.js.md](structure/creation/autoWriteService.js.md) — 自动连写后台任务、写后自检/圣经、pause/resume/cancel、幂等与状态收敛。

### update / storage / api（4）

- [update/updateChecker.js.md](structure/update/updateChecker.js.md) — 版本比较、GitHub latest 检查、24h 缓存、force/开关、调度器。
- [storage/projectStore.js.md](structure/storage/projectStore.js.md) — data/projects/<id>/ 全部文件读写、锁、媒体路径白名单。
- [api/routes.projects.js.md](structure/api/routes.projects.js.md) — 作品/大纲/章节/对话/自动连写/导出/媒体路由。
- [api/routes.creation.js.md](structure/api/routes.creation.js.md) — 故事圣经/人物与上传/人设/更新检查路由。

### tests（3）

- [tests/creation.test.mjs.md](structure/tests/creation.test.mjs.md) — 13 个单元用例（意图/清洗/提示词/上下文/人设/项目存储/更新检查）。
- [tests/projects-api.test.mjs.md](structure/tests/projects-api.test.mjs.md) — 11 个 API 端到端用例（全链路 + 错误路径 + 自动连写 pause/cancel + 更新检查 + Token）。
- [tests/smoke-real-creative.md](structure/tests/smoke-real-creative.md) — 真实创作引擎冒烟脚本（约 7 次 DeepSeek + 1 张 Z-Image-Turbo）。

### 同步更新的既有文档

`config/defaults.js.md`、`config/settings.js.md`、`core/errors.js.md`、`core/tasks.js.md`、`taste/analyzer.js.md`、`taste/globalTaste.js.md`、`app/app.js.md`、`api/routes.js.md`、`tests/helpers.mjs.md`、`root/gitignore.md`、`root/package.json.md` 均追加「里程碑 2 增补」章节。

## 本轮摘要（里程碑 2 收尾）

- 新增 17 个源文件（creation 13、update 1、storage 1、api 2）、2 个测试文件、1 个真实冒烟脚本；修改 9 个源文件（defaults、settings、errors、tasks、analyzer、globalTaste、app、routes、tests/helpers）与 package.json、.gitignore。
- 测试：`npm test` 79 个用例（55 M1 + 13 creation + 11 projects-api）全绿。真实冒烟 `smoke:creative` 13/13 步通过（DeepSeek 7 次 + 画图 HTTP 2 次/成功 1 张 Z-Image-Turbo + embedding 3 次；116.4s；摘要 `tests/smoke/last-creative-result.json` 与图片 `last-creative-image.png` 已 gitignore）。真实排障：deepseek-flash 思考预算耗尽 → 上调预算 + 工具型调用 `thinking:false`。
- 文档：`docs/API.md` 第 12 节（全部新端点/错误码/SSE/Token/示例）、`docs/ARCHITECTURE.md` 第 16 节、`docs/DEVELOPMENT.md` 第 12 节、`README.md`、`docs/STRUCTURE_GUIDE.md` 映射表。
