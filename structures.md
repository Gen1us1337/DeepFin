# structures.md — structure 文档总索引与总说明

> 知鱼 DeepFin 的逐文件结构文档索引。规范见 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md)。
> 当前状态：**v0.5.0（2027-01-01 关闭提示框不再双弹（CloseGate + close:ack）· 三处页面入口化 + 右侧浮层抽屉（创作台 5 入口 / 画图生成设置 / 单书页书籍信息）+ 放松排版（正文 14px、最小 12px、控件 36px、100% 高、单列圣经/大纲）· 画图参考章节多选（≤5）· 全自动连写 limit/after 与写完本章后一次性指令 · 画图每次只生成一张（n:1）· 去 AI 味 P0+P1（具体写作约束/人物口吻卡/最近原文锚点/原文引文锚点/短例句/speechExamples+speechAvoid）**；v0.4.2 关闭提示框/默认窗口 1100×720/容器查询重排/原生保存管线/计划章数无上限；v0.4.1（导入弹窗内嵌口味问卷）：导入参考书弹窗 idle/done 同一折叠问卷区（10 题文心核心版、可展开/收起、复用 questionnaire.js 共享逻辑、草稿沿用旧键）、随「完成并保存」一并保存评分/说明/问卷（未改动不发请求；清空已保存答案则 DELETE；并行请求 + 部分失败只重试失败侧）**；v0.4.0 已交付报告/章节原地编辑删除、结论反馈、章节忽略、档案版本备份回滚、多书对比/时间线、导出口味卡片、评分/说明系统块与全局评分加权、冷启动口味问卷（文心核心 10 题）。 · 共 **170** 份 structure 文档：api 3、app 1、books 9、config 3、core 12、creation 17、electron 4、examples 2、models 7、plugins 4、public 27（根 4 + js 23）、retrieval 4、root 5、scripts 4、storage 2、taste 24、tests 41（含 ui 4）、update 1。
> 当前索引（v0.5.3，2027-01-02）：**共 178 份** structure 文档（api 3、app 1、books 9、config 3、core 12、creation 21、electron 4、examples 2、models 7、plugins 4、public 27、retrieval 4、root 5、scripts 5、storage 2、taste 24、tests 44（含 ui 4）、update 1）；v0.5.3 新增 6 份（creation/{handoff,bibleUpdateFormat,consistencyQueue}.js、tests/{v053-upgrade.test.mjs,smoke-real-v053}、scripts/launcher/DeepFinLauncher.cs），增补 21 份既有文档；总数 172→**178**。详见文末「v0.5.3 增补索引」。
> 最新版本：**v0.5.0（2027-01-01 关闭提示框 ack 单框 + 三处入口化/浮层抽屉/放松排版 + 参考章节多选 + 连写限额与一次性指令 + 画图单张 + 去 AI 味 P0+P1）**——新增 2 份文档：`structure/tests/v050-voice.test.mjs.md`、`structure/tests/smoke-real-ab-voice.md`；增补 32 份既有文档（electron/{closeFlow,main,preload}、public/js/{closeDialog,pages/{work,art,book},pages/settings}、public/styles.app.css、api/routes.projects、creation/{artService,autoWriteService,characterService,prompts,context,chapterService,validate,bibleService}、storage/projectStore、taste/clicheWords、tests/{art,close-flow,models,projects-api,helpers,style-enhance,creation,chapter-analysis-v2}、tests/ui/{real-ui,desktop-smoke}、root/package.json、scripts/build-launcher）；总数 168→**170**。真实 A/B 4 次 deepseek-flash 调用（旧 vs 新各 2 章，估算合计 ¥0.0413）见 `docs/RELEASE_NOTES_v0.5.0.md`。
> 前序最新：**v0.4.3（2027-01-01 官方 DeepSeek 生成请求 max_tokens 自动 384K）**——仅改 `src/models/llm.js`（常量 `DEEPSEEK_MAX_OUTPUT_TOKENS=393216`、`isOfficialDeepSeekConfig`、`resolveRequestMaxTokens`，chat/chatJson/chatStream 统一覆盖；testConnection 保持 64）与版本 0.4.3；结构文档增补 `structure/models/llm.js.md`，总数维持 168 份；本轮未跑测试直接打包。
> v0.4.2 合并收尾新增（3 份）：`electron/saveFlow.cjs`（`electron/saveFlow.cjs.md`）、`tests/save-flow.test.mjs`（`tests/save-flow.test.mjs.md`）、`tests/planned-chapters.test.mjs`（`tests/planned-chapters.test.mjs.md`）；增补既有 14 份（electron/main、electron/preload、public/js/download、public/styles.app.css、public/js/pages/{taste,work,art}、public/js/workModal、creation/{projectService,validate,outlineService}、tests/projects-api.test、tests/ui/{real-ui,desktop-smoke}）。v0.4.2 发布内容合并「原生保存管线（权限失败自动改存 exports）」与「计划章数 >1 整数无上限 + 大纲上限随计划章数放宽」，版本号保持 0.4.2。
> v0.4.2 新增（3 份）：`electron/closeFlow.cjs`（`electron/closeFlow.cjs.md`）、`public/js/closeDialog.js`（`public/js/closeDialog.js.md`）、`tests/close-flow.test.mjs`（`tests/close-flow.test.mjs.md`）；增补既有 11 份（electron/main、electron/preload、public/js/app、public/styles.app.css、tests/ui/real-ui、tests/ui/desktop-smoke、tests/api.test、tests/projects-api.test、root/package.json、scripts/build-launcher、public/js/pages/settings）。详见文末「v0.4.2 增补索引」。
> v0.4.1 增补（无新增文件；增补既有结构文档 10 份）：`public/js/importModal.js`（内嵌问卷区/state.q/保存语义/部分失败/again/跳过）、`public/js/questionnaire.js`（可复用导出与草稿键）、`public/styles.app.css`（v0.4.1 导入问卷样式）、`tests/v040-taste-enhance.test.mjs`（7→8 用例：问卷可复用逻辑）、`tests/ui/real-ui.mjs`（+1 步共 45 步、新增 5 张截图并重拍 taste-questionnaire）、`tests/api.test.mjs`、`tests/projects-api.test.mjs`（版本 0.4.1）、`root/package.json`、`scripts/build-launcher.mjs`（启动器 0.4.1.0）、`public/js/pages/settings.js`（兜底 0.4.1）。
> v0.4.0 新增（8 份）：`src/taste/supplement.js`（`taste/supplement.js.md`）、`src/taste/chapterEditor.js`（`taste/chapterEditor.js.md`）、`src/taste/profileVersions.js`（`taste/profileVersions.js.md`）、`src/taste/questionnaireQuestions.js`（`taste/questionnaireQuestions.js.md`）、`src/taste/questionnaire.js`（`taste/questionnaire.js.md`）、`src/taste/tasteCompare.js`（`taste/tasteCompare.js.md`）、`public/js/questionnaire.js`（`public/js/questionnaire.js.md`）、`tests/v040-taste-enhance.test.mjs`（`tests/v040-taste-enhance.test.mjs.md`）；增补既有结构文档 20 份（taste/analyzer、globalTaste、prompts、profileEditor、report、keywordRanking；storage/bookStore；api/routes；app/app；public/js/pages/{book,library,taste,settings}、importModal、styles.app.css；tests/ui/real-ui、api.test、projects-api.test；root/package.json、scripts/build-launcher.mjs）。
> v0.3.2 新增（2 份）：`tests/chapter-read-perf.test.mjs`（`tests/chapter-read-perf.test.mjs.md`，320 章性能/快路径回归）、`tests/smoke/real-bigbook.mjs`（`tests/smoke-real-bigbook.md`，536 章真实复现脚本）。
> v0.3.0 新增（5 份）：`src/models/pricing.js`（文档 `models/pricing.js.md`）、`src/books/chapterFiles.js`（`books/chapterFiles.js.md`）、`src/taste/session.js`（`taste/session.js.md`）、`tests/token-saving.test.mjs`（`tests/token-saving.test.mjs.md`）、`tests/smoke/real-token-saving.mjs`（`tests/smoke-real-token-saving.md`）；并提交算盘研究文件 `research/README.md`、`research/sources.md`、`research/notes/06-节省Token的文献与实践建议.md`。详见文末「v0.3.0 增补索引」。
> v0.2.1 新增（1 份）：`tests/smoke/real-summarize-book.mjs`（文档 `tests/smoke-real-summarize-book.md`，真实总评诊断/验收）；增补既有文档：`taste/analyzer.js`、`models/llm.js`、`public/js/pages/book.js`、`public/js/pages/settings.js`、`tests/helpers.mjs`、`tests/chapter-analysis-v2.test.mjs`、`tests/models.test.mjs`、`tests/model-channels.test.mjs`、`tests/api.test.mjs`、`tests/projects-api.test.mjs`、`tests/ui/real-ui.mjs`、`tests/ui/desktop-smoke.mjs`、`root/package.json`、`root/gitignore`、`scripts/build-launcher.mjs`。详见文末「v0.2.1 增补索引」。
> v0.2.0 阶段 3 新增（4 份）：`src/taste/keywordRanking.js`、`src/taste/keywordSuggest.js`（文档在 `taste/`）、`tests/keywords.test.mjs`、`tests/smoke/real-keywords-suggest.mjs`（文档 `tests/smoke-real-keywords-suggest.md`）；追加 11 份既有文档（routes/taskCatalog/book/icons/styles/helpers/real-ui/desktop-smoke/build-launcher/package.json/gitignore）及 `defaults/clicheWords` 99 词口径统一。详见文末「v0.2.0 阶段 3 增补索引」。
> v0.2.0 阶段 2 新增（7 份）：`src/taste/clicheWords.js`、`src/taste/styleMetrics.js`、`src/taste/sceneTypes.js`、`src/taste/styleFit.js`（文档在 `taste/`）、`tests/chapter-analysis-v2.test.mjs`、`tests/style-enhance.test.mjs`、`tests/smoke/real-chapter-analysis.mjs`（文档 `tests/smoke-real-chapter-analysis.md`）。增补 34 份既有文档（追加“v0.2.0 阶段 2 增补”）：taste analyzer/prompts/validate/report/profileEditor/exampleExtract/examplesStore/exampleSearch，config defaults/settings，core errors/tasks，models taskCatalog/embedding，storage bookStore，api routes/routes.projects，creation context/chapterService/prompts，public pages book/settings/work 与 styles.app.css，tests helpers/pipeline/frontend-api/projects-api/studio/model-channels/ui-real-ui/smoke-real-api/smoke-real-release，root package.json。docs 更新 `docs/API.md §17`、`docs/ARCHITECTURE.md §22`、`docs/FRONTEND.md §12`、`docs/DEVELOPMENT.md §18`、`docs/MODELS.md §2/§9`、README/CHANGELOG（v0.2.0 进行中）。
> v0.2.0 阶段 1 新增（4 份）：`src/models/taskCatalog.js`、`src/models/modelResolver.js`（文档在 `models/`）、`tests/model-channels.test.mjs`、`tests/ui/desktop-dev.mjs`。同步更新 35 份既有文档（追加“v0.2.0 阶段 1 增补”）：electron main/preload，public index/app/theme/pages（settings/work/art/book）/styles.app.css，config defaults/settings，core errors，api routes/routes.projects/routes.creation，creation 9 个服务，models llm/embedding/image，taste analyzer/globalTaste，tests api/projects-api/ui-real-ui，root package.json/gitignore。文档新增 `docs/MODELS.md`；更新 `docs/API.md §16`、`docs/ARCHITECTURE.md §21`、`docs/FRONTEND.md §11`、`docs/DEVELOPMENT.md §17`、`docs/DESKTOP.md §11`、README（v0.2.0 进行中）、CHANGELOG（0.2.0 进行中）。
> 里程碑 6 新增：`tests/smoke/real-release.mjs`（文档 `tests/smoke-real-release.md`）共 1 份。同步更新（“里程碑 6 增补”）：`creation/projectImages.js.md`（`_backfillDimensions` 旧记录宽高懒回填）、`tests/art.test.mjs.md`（回填断言）、`tests/smoke-real-art.md`（修复后重跑记录）、`root/package.json.md`（`smoke:release`）、`root/gitignore.md`（`last-release-*`）；文档：README 终稿（v0.1.0、FAQ、致谢、Release 附件说明）、`CHANGELOG.md`、`docs/RELEASE_NOTES_v0.1.0.md`、`docs/DESKTOP.md §10`（最终打包/SHA256/NSIS 冒烟）、`docs/DEVELOPMENT.md §16`、`docs/API.md §15.9`（M6 备注）。
> 里程碑 5 新增：`src/creation/artService.js`、`public/js/pages/art.js`、`tests/art.test.mjs`、`tests/smoke/real-art.mjs`（文档 `tests/smoke-real-art.md`）共 4 份。同步更新（“里程碑 5 增补”）：creation 的 projectImages/characterService/projectService/prompts，app/app.js，api/routes.projects.js，public 的 app.js/router.js/pages/work.js（人物图鉴新流程）/styles.app.css，tests/helpers.mjs、tests/projects-api.test.mjs、tests/ui/real-ui.mjs（33 步/33 图）、tests/ui/desktop-smoke.mjs（8 步）、root/package.json（smoke:art 脚本）；docs 更新 README、API §15、ARCHITECTURE §19、FRONTEND §10、DEVELOPMENT §15、DESKTOP §9。
> 里程碑 4 历史：新增 `contentMarkdown.js`、`projectImages.js`、`exporter.js`、`public/js/{content,download,imagePicker}.js`、`tests/studio.test.mjs`（7）；同步更新 20 份既有文档；docs 更新 API §14、ARCHITECTURE §18、FRONTEND §9、DEVELOPMENT §14、DESKTOP §8、README。
> 里程碑 3 历史：正式前端 `public/` 17 文件（index/styles.app/favicon + `js/*` 9 + `js/pages/*` 7）、`electron/`（2）、`scripts/`（make-icon / run-desktop / build-launcher）、`src/taste/profileEditor.js`、`tests/frontend-api.test.mjs`、`tests/ui/`（cdp / real-ui / desktop-smoke）。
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
| `public/*`（index.html / styles.css / styles.app.css / favicon.svg） | `structure/public/<文件名>.md` |
| `public/js/*.js` | `structure/public/js/<文件名>.md` |
| `public/js/pages/*.js` | `structure/public/js/pages/<文件名>.md` |
| `electron/*.cjs` | `structure/electron/<文件名>.md` |
| `examples/plugins/<id>/` + 打包 zip | `structure/examples/<id>.md` |
| `examples/market/`（registry + packages） | `structure/examples/market.md` |
| `scripts/*.mjs` | `structure/scripts/<文件名>.md` |
| `scripts/launcher/*.cs` | 归并在 `structure/scripts/build-launcher.mjs.md`（同文档说明 C# 入口/参数/退出码） |
| `tests/**`（helpers、测试、冒烟、示例文本） | `structure/tests/<文件名>.md` |
| `tests/ui/*.mjs`（CDP 驱动/浏览器 E2E/桌面 exe 自测） | `structure/tests/ui/<文件名>.md` |

豁免（不单文件建 structure 文档）：`docs/*.md`、`README.md`、本文件、`structure/**`、`design/**`、`research/**`（只读基线）、`data/**`（本地运行时数据，不入库）、`node_modules/**`、`dist/**`（桌面构建产物，gitignore）、`tests/.tmp/**`。生成物 `examples/market/packages/*.zip`、`examples/market/registry.json` 归并在 `market.md` 与插件文档；`build/icon.ico`、`build/icon.png` 归并在 `structure/scripts/make-icon.mjs.md`；`docs/screenshots/*.png` 随 docs 豁免；`package-lock.json` 在 `structure/root/package.json.md` 说明；`tests/smoke/last-*` 结果不入库、不建文档。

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

## 8. models 模型适配（6）

- [taskCatalog.js](structure/models/taskCatalog.js.md) — v0.2.0：15 个任务/4 分组/能力与提供商预设；模型名能力推断；旧设置→通道迁移；任务分配强校验；思考强度→请求参数映射（DeepSeek 实测 off→none/low/high/max 等）。
- [modelResolver.js](structure/models/modelResolver.js.md) — v0.2.0：`resolveTaskModel(settings, taskId, override)` / `resolveFromEffective` / `listCapabilityModels`；override 优先、自动兜底、能力/备用校验。
- [upstream.js](structure/models/upstream.js.md) — 上游 HTTP、超时、错误分类、脱敏、重试。
- [llm.js](structure/models/llm.js.md) — `LLMAdapter`（v0.2.0 按 taskId/override 解析通道/模型/思考强度；草稿 channel 测试/拉取；不支持参数剥离重试）。
- [embedding.js](structure/models/embedding.js.md) — `EmbeddingAdapter`（v0.2.0 任务 embedding/override/草稿 channel；批量、排序、维度校验、testConnection）。
- [image.js](structure/models/image.js.md) — `ImageAdapter`（v0.2.0 任务 image.generate/override/备用模型；b64/url 保存、零成本连通测试）。

## 9. retrieval 检索（4）

- [tokenize.js](structure/retrieval/tokenize.js.md) — 中文二元组 + 英文整词分词与停用词。
- [bm25.js](structure/retrieval/bm25.js.md) — `BM25Index` 本地关键词检索。
- [vector.js](structure/retrieval/vector.js.md) — 余弦相似度、向量排序、分数归一化。
- [hybrid.js](structure/retrieval/hybrid.js.md) — 向量 0.7 + BM25 0.3 混合打分。

## 10. taste 口味分析与例句（17）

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
- [clicheWords.js](structure/taste/clicheWords.js.md) — v0.2.0 阶段 2：S4 内置 AI 腔/套路词表（99 条）、规范化、长词优先非重叠扫描与上下文、提示词避免约束。
- [styleMetrics.js](structure/taste/styleMetrics.js.md) — v0.2.0 阶段 2：S1 纯本地文笔硬指标（句长/对话/标点/人称/比喻/成语文言/高频意象/章末钩子）与汇总。
- [sceneTypes.js](structure/taste/sceneTypes.js.md) — v0.2.0 阶段 2：S3 场景枚举（11 种）、归一化与文本场景推断。
- [styleFit.js](structure/taste/styleFit.js.md) — v0.2.0 阶段 2：S5 文风贴合度本地 5 项对比 + 可选 LLM 评审、目标解析。
- [keywordRanking.js](structure/taste/keywordRanking.js.md) — **v0.2.0 阶段 3**：确定性本地关键词检索与章节相关度排序（BM25 饱和 + Lucene IDF + 权重/覆盖/标题/邻近；相对分 0–100 非概率；`keywordStats`/片段高亮/排除词/阈值；`searchBookKeywords` 服务入口）。
- [keywordSuggest.js](structure/taste/keywordSuggest.js.md) — **v0.2.0 阶段 3**：AI 关键词建议（任务 `keywords.suggest`）提示词、候选清洗（2–16 字/去重/权重 1–3/≤20）与 `suggestKeywords` 服务入口。

## 11. api 路由（1）

- [routes.js](structure/api/routes.js.md) — 全部 `/api/v1` 路由、参数校验与响应映射表。

## 12. public 正式前端（24 = 根 4 + js 20）

**根静态资源（4）**
- [index.html](structure/public/index.html.md) — 单页外壳挂载点（#sidebar/#view/#overlayRoot/#toastRoot），无内联脚本/样式。
- [styles.css](structure/public/styles.css.md) — 从原型抽取的 E/F 基线 token 与通用组件类（无外链）。
- [styles.app.css](structure/public/styles.app.css.md) — 应用补充样式：报告/档案编辑/新建作品/口味/插件/设置/鉴权/创作台三栏与图片编辑/响应式。
- [favicon.svg](structure/public/favicon.svg.md) — 青蓝圆角底白鱼品牌图标（64×64）。

**核心模块（12）**
- [js/content.js](structure/public/js/content.js.md) — 里程碑 4：正文扩展 Markdown ↔ 编辑器 blocks、纯文本/字数、TXT 正文、作品（`img:`）与原书（`asset:`）HTML 渲染（`renderProjectContentHtml`/`renderBookChapterHtml`）。
- [js/download.js](structure/public/js/download.js.md) — 里程碑 4：带 Bearer 的文件下载（自动补 `/api/v1`、`filename*` 解析、Blob `<a download>`、401 事件、`downloadWithAuth`/`filenameFromDisposition`）。
- [js/imagePicker.js](structure/public/js/imagePicker.js.md) — 里程碑 4：图片库选择器模态框（上传本地图自动选中、图注保存、从图库插入、`openImagePicker({projectId,onPick,title})`）。
- [js/api.js](structure/public/js/api.js.md) — 统一 API 客户端：fetch 封装/ApiError/Token/上传/`subscribeTask`（SSE+轮询回退）/取消。
- [js/theme.js](structure/public/js/theme.js.md) — 亮暗主题解析（?theme= > localStorage > light）、应用、事件。
- [js/router.js](structure/public/js/router.js.md) — hash 路由解析/hashchange/导航/待滚动目标。
- [js/store.js](structure/public/js/store.js.md) — books/works/plugins/personas/health/globalTaste 内存缓存与失效、分组辅助。
- [js/ui.js](structure/public/js/ui.js.md) — esc/格式化/toast/模态框/确认框/错误文案/阶段映射/emit·on/空态。
- [js/icons.js](structure/public/js/icons.js.md) — 内联 SVG 图标库（原型抽取 42 个 + 阶段 3 新增 `search`/`chevron-up`，共 44 个）。
- [js/app.js](structure/public/js/app.js.md) — 入口与外壳：主题、路由驱动、侧栏、页面挂载/清理、事件总线、401 鉴权弹窗。
- [js/importModal.js](structure/public/js/importModal.js.md) — 导入参考书弹窗（TXT/EPUB 上传、PDF/DOCX 提示需插件并跳市场、示例数据）。
- [js/workModal.js](structure/public/js/workModal.js.md) — 新建作品弹窗（口味多选+权重、模式/节奏/字数/更多设置、校验、创建后跳作品页）。

**页面模块（8）**
- [js/pages/art.js](structure/public/js/pages/art.js.md) — 里程碑 5：**画图工坊**（选作品/人物提取/人物图与自由创作、AI 画面情节描述、15 个画风预设与画风提示词、作品默认画风、画幅、开始画图、结果卡/放大/重画/复制/下载/删除、图库筛选/上传/详情、插入章节弹窗；模型未配置引导）。
- [js/pages/library.js](structure/public/js/pages/library.js.md) — 参考书库（统计/筛选/书卡/空态/导入）。
- [js/pages/book.js](structure/public/js/pages/book.js.md) — 单书口味报告（分析/取消/重跑、证据、章节试读、补充、手动编辑档案、CTA）。
- [js/pages/taste.js](structure/public/js/pages/taste.js.md) — 我的口味（全局画像、结构化偏好、偏好情节+例句、补充、重新归纳/取消）。
- [js/pages/works.js](structure/public/js/pages/works.js.md) — 我的作品列表（统计/筛选/作品卡）。
- [js/pages/work.js](structure/public/js/pages/work.js.md) — 里程碑 4：**对话式创作台**（顶部模式/节奏/导出/删除、章节目录与筛选、对话式创作/大纲生成/全自动连写、章节阅读/编辑/选段插图/版本对比恢复/一致性自检/生成动作/单章 TXT、右栏人物图鉴/大纲/故事圣经）；里程碑 5：人物图鉴弹窗的「生成形象图」改走画图工坊流程（画面情节描述可改 + 画风预设/提示词 → `images/generate asPortrait`）。
- [js/pages/settings.js](structure/public/js/pages/settings.js.md) — 设置六区（模型 API/人设口吻/外观/自动更新/应用间通信/关于）。
- [js/pages/plugins.js](structure/public/js/pages/plugins.js.md) — 插件市场（已安装/市场/占位/zip 安装/启停/卸载）。

> 旧占位页 `public/app.js` 已删除（其文档同时移除）；占位页样式/结构被上述文件取代。

## 13. examples 示例（2）

- [example-markdown-format](structure/examples/example-markdown-format.md) — 示例插件（manifest + `index.mjs` + `parseMarkdown` + zip 产物）。
- [market](structure/examples/market.md) — 示例市场注册表与 packages（含 PDF/DOCX 占位条目）。

## 14. scripts 脚本（4）

- [build-market.mjs](structure/scripts/build-market.mjs.md) — `buildPluginZip` / `buildMarket`：打包示例插件并写注册表。
- [make-icon.mjs](structure/scripts/make-icon.mjs.md) — 零依赖生成 `build/icon.ico`（7 尺寸）/`build/icon.png`（白鱼青蓝底）。
- [run-desktop.mjs](structure/scripts/run-desktop.mjs.md) — `npm run desktop` 包装：清除 `ELECTRON_RUN_AS_NODE` 后启动 Electron 开发窗口。
- [build-launcher.mjs](structure/scripts/build-launcher.mjs.md) — 用系统 csc.exe 编译 `dist/知鱼 DeepFin.exe` 启动器（含 `scripts/launcher/DeepFinLauncher.cs` 的入口/参数/退出码/旧内核沙箱兼容说明）。

## 15. tests 测试（41）

- [keywords.test.mjs](structure/tests/keywords.test.mjs.md) — **v0.2.0 阶段 3**：关键词检索纯函数（归一化/边界/打分/权重/标题/覆盖/邻近/排除词/阈值/校验/272 章 111.5 万字约 0.4s）+ API 本地检索（0 模型调用）+ AI 建议 mock（任务模型/思考强度/清洗/错误）；共 10 用例，npm test 共 123。
- [smoke-real-keywords-suggest.md](structure/tests/smoke-real-keywords-suggest.md) — **v0.2.0 阶段 3**：真实冒烟 `tests/smoke/real-keywords-suggest.mjs`（`npm run smoke:keywords`）：本地检索 0 模型调用 + `deepseek-flash` 1 次 `keywords.suggest`（12 候选；输入 640/输出 425 tokens）+ 候选词本地检索；4/4 步通过、硬上限 2 次文本调用；脱敏结果 gitignore。
- [model-channels.test.mjs](structure/tests/model-channels.test.mjs.md) — v0.2.0：迁移、通道 CRUD/Key/主题、任务路由与思考映射、override 不落盘、能力校验、Image/Embedding 路由、通道测试/拉取/模型目录 API（5 用例；npm test 共 96）。
- [art.test.mjs](structure/tests/art.test.mjs.md) — 里程碑 5：画风预设/默认画风、画面情节描述（人物/自由创作/未配置/校验）、出图（人物/自由创作/画风优先/默认画风/宽高/`asPortrait` 联动/错误路径）、图库编辑·插入章节·删除·宽高解析（4 用例；M6 追加旧图片宽高懒回填断言；npm test 共 91）。
- [smoke-real-art.md](structure/tests/smoke-real-art.md) — 里程碑 5 真实冒烟脚本 `tests/smoke/real-art.mjs`（deepseek-flash 1 次画面情节描述 + 硅基流动 1 张真实生图；运行方式/结果/成本/脚本修复记录；M6 修复后重跑通过）。
- [smoke-real-release.md](structure/tests/smoke-real-release.md) — 里程碑 6 发布前组合真实链路冒烟 `tests/smoke/real-release.mjs`（导入→分析→我的口味→原创作品→大纲→写第 1 章→场景描述→1 张真实生图→插章→单章/全书 TXT+EPUB 导出→核对；真实调用次数/费用/结果/EPUBCheck 说明）。
- [studio.test.mjs](structure/tests/studio.test.mjs.md) — 里程碑 4：插图标记纯函数、图片库+章节插图、导出四格式（TXT/MD/MD-ZIP/EPUB）、含图 EPUB 导入与文本隔离（4 用例）。
- [frontend-api.test.mjs](structure/tests/frontend-api.test.mjs.md) — 里程碑 3：手动编辑档案 API、`applyManualProfileEdit`、取消分析/重建任务、TaskManager 取消语义（4 用例）。
- [v050-voice.test.mjs](structure/tests/v050-voice.test.mjs.md) — **v0.5.0 去 AI 味 P0+P1 单测**（7 用例）：CHAPTER/EDIT_SYSTEM 具体约束；口吻卡/最近原文锚点/避免句式注入与顺序；buildRecap 1300+开头 300；buildRecentAnchor 预算顺序；buildCharacterVoiceCards；口味档案原文锚点与例句短标签；speechExamples/speechAvoid 清洗与流转；词表 123 条 + DEFAULT_CLICHE_PATTERNS。
- [smoke-real-ab-voice.md](structure/tests/smoke-real-ab-voice.md) — **v0.5.0 去 AI 味真实 A/B 脚本** `tests/smoke/real-ab-voice.mjs`：读 .env.local 不打印密钥、隔离临时数据+随机端口、旧模块从 git HEAD 导出；deepseek-flash/0.85/thinking off 旧 vs 新各 2 章；4 次调用 tokens/费用/指标/片段；结果 gitignore。
- [ui/cdp.mjs](structure/tests/ui/cdp.mjs.md) — 零依赖 CDP 驱动（无头 Edge 启动、表达式求值、文件输入、截图、错误/CSP 采集）。
- [ui/real-ui.mjs](structure/tests/ui/real-ui.mjs.md) — 正式前端真实浏览器 E2E（**v0.2.0：38 步 + 43 张浏览器截图/轮**；新增单书页「关键词找情节」全流程步骤与 `{light,dark}-book-keywords.png`、阶段 2 章节分析/S1–S6/设置「分析与文笔」/创作台 S4·S5；mock 上游 + 真实后端；JS/CSP/console.error 0）。
- [ui/desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md) — 打包后 Windows 桌面 exe 启动自测（启动器→便携版→CDP；**v0.2.0：9 步**；圆角/自绘标题栏、导入、单书页关键词 tab 本地检索、设置页新布局（通道/16 任务/分析与文笔）、进入创作台/画图工坊、退出释放端口；截图 5 张含 `desktop-exe-book-keywords.png`）。
- [ui/desktop-dev.mjs](structure/tests/ui/desktop-dev.mjs.md) — v0.2.0：开发模式 Electron 窗口实测（**7 步**；自绘标题栏/透明圆角/最大化还原/双击、亮暗 6 张窗口截图 `desktop-window-*`、自绘关闭释放端口、清空 localStorage+换端口重启从服务端恢复主题）。
- [helpers.mjs](structure/tests/helpers.mjs.md) — 测试启动器、mock 上游、口味 mock 处理器、EPUB 夹具、SSE 读取（M3：`waitForTask` 终态加 `cancelled`）。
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

- [README.md](README.md) — v0.1.0 终稿：中英简介、功能特性、Release 附件/下载与安装、配置、使用须知与注意事项（9 节）、常见问题（FAQ 10 问）、开发与测试、测试/验证结果、目录结构、文档、致谢、许可证、已知限制。
- [CHANGELOG.md](CHANGELOG.md) — 变更记录（v0.1.0 新增/修复/验证摘要/已知限制 + 里程碑 1–6 历史）。
- [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md) — v0.1.0 发布说明（附件文件名/字节/SHA256、下载与数据目录、验证摘要、已知限制、构建与发布说明）。
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（硬性规则、技术约定、配置/密钥、模型通道、持久化、测试、structure 同步、安全、Git/许可证）。
- [docs/FRONTEND.md](docs/FRONTEND.md) — 正式前端工作台（路由/模块/数据流/交互约定/浏览器 E2E/截图/限制）。
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版（Electron 架构、数据目录、构建与排障、沙箱兼容、exe 实测、限制）。
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构与数据流（请求生命周期、导入、插件、模型、分析管线、检索、任务/SSE、数据布局、取舍、真实接口发现、§17 前端与桌面）。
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

---

## 17. 里程碑 3 新增文档（正式前端 + Electron 桌面）

### electron 桌面外壳（2）

- [electron/main.cjs.md](structure/electron/main.cjs.md) — Electron 主进程：单实例、后端装配与端口避让、可写目录解析（便携/安装/开发/覆盖）、窗口与安全策略、外链/导航拦截、退出关闭后端、启动日志。
- [electron/preload.cjs.md](structure/electron/preload.cjs.md) — 最小 preload：仅暴露只读 `window.deepfinDesktop` 标志（不暴露 ipc/require/process）。

### 后端增补与测试（2）

- [taste/profileEditor.js.md](structure/taste/profileEditor.js.md) — 手动编辑档案：`applyManualProfileEdit`（白名单校验/引文继承/口吻失效/标记）+ `saveManualBookProfile`（写 profile/report/meta；无变化不写盘）。
- [tests/frontend-api.test.mjs.md](structure/tests/frontend-api.test.mjs.md) — 4 个测试：手动编辑 API、纯函数、取消分析/重建、TaskManager 取消。

### 前端/桌面自测（3）

- [tests/ui/cdp.mjs.md](structure/tests/ui/cdp.mjs.md) — 零依赖 CDP 驱动（Edge 无头/Electron 窗口共用）。
- [tests/ui/real-ui.mjs.md](structure/tests/ui/real-ui.mjs.md) — 浏览器端到端 22 步 + 16 张截图 + 结果 JSON。
- [tests/ui/desktop-smoke.mjs.md](structure/tests/ui/desktop-smoke.mjs.md) — 打包 exe 真实启动 6 步（数据目录/导入落盘/设置/退出释放端口）+ 2 张截图。

### 同步更新的既有文档

- `root/package.json.md`（`main`、devDependencies、desktop/pack/build:win/launcher/smoke:ui/smoke:desktop 脚本、electron-builder `build` 配置）、`root/gitignore.md`（dist/、.deepfin-*、自测结果与失败截图）、`root/start.bat.md`（改启动桌面版）。
- `core/errors.js.md`（`TASK_CANCELLED`）、`core/tasks.js.md`（`cancelled` 终态、`AbortController`、`cancel(id)`、`CANCELLABLE_TASK_TYPES`、`throwIfCancelled`）、`taste/analyzer.js.md`（取消信号/安全点/`_markCancelled` 状态恢复/不落半成品）、`taste/globalTaste.js.md`（`update({signal})`）、`api/routes.js.md`（`POST /tasks/:id/cancel`、`PUT /books/:id/profile`、`taste/rebuild` signal）、`tests/helpers.mjs.md`（`waitForTask` 加 `cancelled`、`fetchImpl` 支持）。
- `public/index.html.md`、`public/styles.css.md`、`public/favicon.svg.md` 重写为正式前端说明；`public/app.js.md` 删除。
- 首页文档新增 [docs/FRONTEND.md](docs/FRONTEND.md)、[docs/DESKTOP.md](docs/DESKTOP.md)（见下）。

### 首页文档索引增补

- [docs/FRONTEND.md](docs/FRONTEND.md) — 正式前端：设计基线与主题、路由、模块表、数据流/状态/Token/任务、页面要点、交互约定、浏览器 E2E 与 16 张截图、已知限制。
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版：构建命令/产物与大小、目录策略（便携版 exe 同目录 data/）、安全设置与旧内核沙箱兼容、打包后实测记录、已知限制。
- 更新：`docs/API.md` §13（任务取消/手动编辑档案/Token 口径）、`docs/ARCHITECTURE.md` §17、`docs/DEVELOPMENT.md` §13、`README.md`（桌面版入口/启动/截图/83 用例/22 步 E2E/6 步 exe 自测/数据目录/限制）、`docs/STRUCTURE_GUIDE.md` 映射表（public/js、electron、tests/ui、启动器）。

## 本轮摘要（里程碑 3 收尾）

- 前端：`public/` 从占位页替换为正式单页应用——`index.html`、`styles.css`（原型基线抽取）、`styles.app.css`、`favicon.svg`、`js/` 9 个核心模块 + `js/pages/` 7 个页面模块；原生 ES Modules、无构建、无外链、CSP 兼容（无内联脚本/样式/事件）。
- 后端增补：`POST /api/v1/tasks/:id/cancel`（可取消 `book_analysis`/`taste_rebuild`；终态 `cancelled`、幂等、不可取消 400、`TASK_CANCELLED`、AbortController、取消后状态恢复不落半成品）；`PUT /api/v1/books/:id/profile`（`profileEditor.js`：校验/引文按同名标签继承/口吻失效/手动标记/重建报告与 meta/无变化不写盘）；`taste/rebuild` 支持 signal。测试 `tests/frontend-api.test.mjs` 4 个。
- 桌面：`electron/main.cjs`（单实例、同进程后端、端口自动避让、最小 preload、安全窗口策略、便携/安装/开发目录解析、退出优雅关闭、启动日志）、`preload.cjs`、`scripts/make-icon.mjs`（`build/icon.ico` 7 尺寸 + `icon.png`）、`scripts/run-desktop.mjs`、`scripts/build-launcher.mjs` + `scripts/launcher/DeepFinLauncher.cs`（`dist/知鱼 DeepFin.exe` 启动器；旧内核 build<19041 自动沙箱兼容）；`package.json` 增加 devDependencies（electron ^33.4.11 / electron-builder ^26.18.0）、`main`、`desktop/pack/build:win/launcher/smoke:ui/smoke:desktop` 脚本与 electron-builder `build` 配置（白名单 files / asarUnpack / nsis / portable）。
- 产物（`dist/`，gitignore）：`知鱼 DeepFin.exe` 14 KB（启动器）、`DeepFin-0.1.0-portable.exe` 76.47 MB（免安装便携版）、`DeepFin-Setup-0.1.0.exe` 83.55 MB（NSIS 安装包）、`win-unpacked/`。
- 实测：`npm test` **83 个用例全绿**（79 M2 + 4 M3）；`node tests/ui/real-ui.mjs` **22/22 步通过**（约 50s；16 张亮/暗截图 `docs/screenshots/{light,dark}-*.png`、`light-work-created.png`、`dark-work-placeholder.png`；JS 异常 0、CSP 违规 0、console.error 0）；`node tests/ui/desktop-smoke.mjs` **6/6 步通过**（32.4s；`dist/知鱼 DeepFin.exe` → 便携版 → Electron 窗口；标题/品牌/侧栏、preload 只读、未暴露 require/process、`packaged=true`、`portableMode=true`、数据目录 `dist/data`、真实导入 TXT 落盘、设置页六区与密钥不回显、关闭后端口释放；截图 `docs/screenshots/desktop-exe-{library,settings}.png`）。本轮真实 API 调用 **0 次**（全 mock）。详细验证见 `docs/FRONTEND.md §7`、`docs/DESKTOP.md §5` 与最终交付回报。
- 已知取舍/限制：`#/work/<id>` 仍为创作台占位（里程碑 4）；旧内核（Windows Server 2019 17763 等）需经启动器运行（其自动关闭 Chromium 沙箱，现代 Windows 保持沙箱开启）；NSIS 安装包未做真实安装自动化测试；便携版首次解压较慢（本机约 30s）；未做代码签名（SmartScreen 提示）；`styles.app.css` 汇总页面补充样式（~330 行）；`settings.js` 单文件 ~700 行（六区独立渲染 + 根委托）；截图与自测数据均为 mock 示例，不含真实密钥/用户数据。`_fail.png`、`_desktop-fail.png`、`tests/smoke/last-ui-result.json`、`last-desktop-result.json`、`tests/.tmp/`、`.deepfin-userdata/`、`.deepfin-runtime/`、`dist/` 均不入库。
- 维护提示：后续修改 `public/`、`electron/`、`scripts/` 或后端取消/手动编辑端点时，请同步对应 `.md`、`docs/FRONTEND.md` / `DESKTOP.md` / `API.md`、`tests/ui/*.mjs`；改前端/electron 后需重新 `npm.cmd run build:win` 并跑 `smoke:ui`/`smoke:desktop`。

---

## 18. 里程碑 4 新增文档（7）

### creation 创作引擎（3）

- [creation/contentMarkdown.js.md](structure/creation/contentMarkdown.js.md) — 插图标记纯函数：`parseImageLine/formatImageMarker/normalizeContentWithImages/extractPlainText/countContentWords/toTxtContent/explodeInlineImageMarkers/preserveImagesAfterEdit` 等。
- [creation/projectImages.js.md](structure/creation/projectImages.js.md) — 项目图片库服务：`ProjectImageService`（list/validIds/get/registerCharacterImage/upload/update/remove；上传魔数+大小校验、旧人物图懒登记、删除解除人物引用）。
- [creation/exporter.js.md](structure/creation/exporter.js.md) — 确定性导出：`buildChapterTxt/buildBookTxt/buildBookMarkdown/buildMarkdownZip/buildEpub/assertExportable`（EPUB 3 mimetype 首条未压缩、XHTML/figure、图片打包；无 AI）。

### public/js 前端模块（3）

- [public/js/content.js.md](structure/public/js/content.js.md) — 前端正文解析/序列化/渲染（作品 `img:` 与参考书 `asset:` 插图、字数口径、TXT 正文、900 字截断）。
- [public/js/download.js.md](structure/public/js/download.js.md) — 带鉴权下载（Bearer、`/api/v1` 前缀补全、`Content-Disposition filename*`、Blob 下载、401 事件）。
- [public/js/imagePicker.js.md](structure/public/js/imagePicker.js.md) — 图片库选择器（`openImagePicker`；上传/图注保存/选择；模态框选择器）。

### tests（1）

- [tests/studio.test.mjs.md](structure/tests/studio.test.mjs.md) — 里程碑 4 后端测试 4 用例（标记纯函数、图片库+章节、导出四格式、含图 EPUB 导入）。

### 同步更新的既有文档（“里程碑 4 增补”）

- 后端：`creation/chapterService.js.md`（`_sanitizeContent`、`exportChapter`、纯文本上下文/编辑保留标记、版本 `imageCount`）、`creation/projectService.js.md`（`exportProject` 四格式 + 图片 Map）、`creation/characterService.js.md`（`imageLibrary`/`libraryImage`）、`creation/consistencyService.js.md`、`creation/context.js.md`、`creation/bibleService.js.md`、`taste/analyzer.js.md`（纯文本隔离）、`storage/projectStore.js.md`（images 索引/删文件）、`storage/bookStore.js.md`（assets 落盘/`readAsset`/纯文本 charCount）、`books/epubParser.js.md`（图片资产/`htmlToTextWithAssets`）、`books/importService.js.md`（assets 透传）、`core/errors.js.md`（`IMAGE_NOT_FOUND`/`ASSET_NOT_FOUND`）、`app/app.js.md`（imageLibrary 装配 + allowsQueryToken）、`api/routes.projects.js.md`（图片库/单章导出/导出格式）、`api/routes.js.md`（书籍资产路由）。
- 前端/测试：`public/js/pages/work.js.md`（整页重写为创作台）、`public/js/pages/book.js.md`（原书插图预览 + imageCount）、`public/styles.app.css.md`（创作台样式段）、`tests/ui/real-ui.mjs.md`（29 步/25 图）、`tests/ui/desktop-smoke.mjs.md`（第 7 步桌面创作台）。
- 文档：`docs/API.md §14`、`docs/ARCHITECTURE.md §18`、`docs/FRONTEND.md §9`、`docs/DEVELOPMENT.md §14`、`docs/DESKTOP.md §8`、`README.md`（M4 能力 + 使用须知与注意事项 + 截图/测试/目录结构更新）。

## 本轮摘要（里程碑 4 收尾）

- 后端新增：`src/creation/contentMarkdown.js`（插图标记/纯文本/字数/TXT 占位/保留标记）、`src/creation/projectImages.js`（项目图片库：list/validIds/get/registerCharacterImage/upload/update/remove + 旧数据懒登记）、`src/creation/exporter.js`（单章 TXT、全书 TXT/MD/MD-ZIP/EPUB 3）；`ProjectStore` 新增 images 索引读写/删文件；`BookStore` 支持 assets 落盘/`readAsset`、纯文本 `charCount`；`epubParser` 解析 `<img>`/`<svg><image>` 为 `asset:` 标记与资产（光栅魔数、200 张/5MB/30MB 限制、SVG/远程跳过）；`chapterService` 清理/字数/导出单章/纯文本上下文/AI 改写保留图标记；`projectService` 四格式导出；`characterService` 人物图入同一图库；`consistencyService/context/bibleService/analyzer` 纯文本隔离；路由新增 4 个图片库端点、单章导出、书籍资产路由，全书导出扩展 mdzip/epub 与 `X-Export-*` 头；错误码 `IMAGE_NOT_FOUND`/`ASSET_NOT_FOUND`。
- 前端：`pages/work.js` 整页重写为对话式创作台（顶部模式/节奏/导出/删除；章节目录按卷+筛选；对话式创作/大纲生成 SSE/编辑/确认/全自动连写轮询+暂停继续取消；章节阅读/编辑/选段插图/版本并排对比恢复/一致性自检与按建议修/生成四操作/单章 TXT；右栏人物图鉴详情·生图·上传/大纲编辑/故事圣经编辑与更新）；新增 `content.js`/`download.js`/`imagePicker.js`；`pages/book.js` 书页显示原书插图与数量；`styles.app.css` 追加创作台样式（约 380 行）。
- 测试与验证（2026-12-27）：`npm test` **87/87**（新增 `tests/studio.test.mjs` 4 用例）；`node tests/ui/real-ui.mjs` **29/29 步**（94.4s，**25 张截图**，JS 异常 0/CSP 0/console.error 0）；`node tests/ui/desktop-smoke.mjs` **7/7 步**（进入创作台，新增 `desktop-exe-studio.png`；详见 `docs/DESKTOP.md §8`）；真实 DeepSeek/硅基流动调用 **0 次**（全 mock）。
- 已知取舍/限制：单章导出仅 TXT；MD 单文件不内嵌图片（自包含用 MD-ZIP/EPUB）；EPUB 为自实现打包器（无独立 epubcheck；mimetype 首条 stored）；图片库 `width/height` 暂为 null；上传仅 PNG/JPG/WEBP、≤8MB；AI 重写/扩写/润色把原图标记放末尾；画图工坊留待下一里程碑（复用同一图片库与 `style/prompt/model` 字段）；NSIS 安装向导未做自动化安装；便携版解压耗时；未签名。
- 维护提示：修改插图标记规则只改 `src/creation/contentMarkdown.js` 并同步 `public/js/content.js`；新增导出格式在 `exporter.js` 写纯函数 + `tests/studio.test.mjs` 结构断言；改 `work.js` 交互时同步 `tests/ui/real-ui.mjs` 选择器与本文档；改 `public/` 后重新 `npm.cmd run build:win` 并跑 `smoke:ui`/`smoke:desktop`。

---

## 19. 里程碑 5 新增文档（4）

### creation 创作引擎（1）

- [creation/artService.js.md](structure/creation/artService.js.md) — 画图工坊服务：`ART_STYLE_PRESETS`（15 预设）、`buildArtPrompt/sanitizeSceneDescription`、`ArtService`（getStylePresets / setDefaultStyle / generateSceneDescription / generateImage / insertIntoChapter）；用户画风词优先、默认画风、`asPortrait` 联动、尺寸链与错误归一化。

### public/js 页面（1）

- [public/js/pages/art.js.md](structure/public/js/pages/art.js.md) — 画图工坊页面：状态/加载、四步设置面板、结果卡、图库与筛选、详情/大图/插入章节弹窗、动作函数、事件委托、选择器、限制。

### tests（2）

- [tests/art.test.mjs.md](structure/tests/art.test.mjs.md) — 里程碑 5 后端测试 4 用例（预设与默认画风；场景描述；出图与人物联动/错误；图库编辑·插入·删除·宽高解析）。
- [tests/smoke-real-art.md](structure/tests/smoke-real-art.md) — 真实画图工坊冒烟 `tests/smoke/real-art.mjs`（1 次 deepseek-flash 画面情节描述 + 1 张 Z-Image-Turbo 生图；运行记录/结果文件/真实消耗/脚本修复）。

### 同步更新的既有文档（“里程碑 5 增补”）

- 后端：`creation/projectImages.js.md`（`readImageDimensions`/`registerGenerated`/`_view` 新字段/`update` 允许 sceneDescription/上传与人物图宽高/`source` 值）、`creation/characterService.js.md`（宽高、`_appendImage skipLibrary`、旧接口兼容）、`creation/projectService.js.md`（新建 `artStyle:null`）、`creation/prompts.js.md`（`SCENE_DESCRIPTION_SYSTEM` + `buildSceneDescriptionMessages`）、`app/app.js.md`（ArtService 装配）、`api/routes.projects.js.md`（5 个新路由）、`root/package.json.md`（`smoke:art`）。
- 前端：`public/js/app.js.md`（第 6 导航、作品画室侧栏、data-art-work）、`public/js/router.js.md`（art 路由）、`public/js/pages/work.js.md`（人物弹窗新流程）、`public/styles.app.css.md`（画图工坊样式段）。
- 测试：`tests/helpers.mjs.md`（可见 mock PNG、场景描述 mock、`sceneCalls/lastScenePrompts/lastImagePrompts`）、`tests/projects-api.test.mjs.md`（mock 图字节断言适配）、`tests/ui/real-ui.mjs.md`（33 步/33 图）、`tests/ui/desktop-smoke.mjs.md`（8 步/4 图）。
- 文档：`docs/API.md §15`、`docs/ARCHITECTURE.md §19`、`docs/FRONTEND.md §10`、`docs/DEVELOPMENT.md §15`、`docs/DESKTOP.md §9`、`README.md`（画图工坊功能/使用说明/注意事项/测试数字/截图/目录/真实冒烟记录）。

## 本轮摘要（里程碑 5 收尾）

- 后端新增：`src/creation/artService.js`（画风预设 15 个；默认画风 `project.artStyle`；场景描述 LLM 轻量调用；出图 ImageAdapter + 尺寸链 + `asPortrait` 人物联动 + 图库入库；插入章节文末并生成版本）；`prompts.js` 新增场景描述提示词/消息构建；`projectImages.js` 新增 `readImageDimensions`（PNG/JPEG/WEBP/GIF 头）、`registerGenerated`、视图扩展、`update` 支持 `sceneDescription`、上传/人物图记录宽高；`characterService` 记录宽高与 `skipLibrary`；`projectService.create` 初始化 `artStyle:null`；路由新增 `GET /art/style-presets`、`POST /projects/:id/scene-description`、`POST /projects/:id/images/generate`、`PUT /projects/:id/art-style`、`POST /projects/:id/images/:imageId/insert`，`PATCH /images/:imageId` 扩展；`app.js` 装配 `services.artService`。
- 前端：新增 `public/js/pages/art.js`（画图工坊：选作品/人物/提取、自由创作、AI 画面情节描述可改、15 画风预设+用户画风提示词优先、默认画风设为/清除、竖/方/横图、开始画图、结果卡（放大/改图注与描述/重画/复制/下载/删除/插入章节）、图库筛选/上传/详情、插入弹窗、未配置模型引导）；侧栏第 6 项「画图工坊」+「作品画室」；`work.js` 人物图鉴弹窗改为「补充想法 → 生成/编辑画面情节描述 → 选画风预设/写画风词 → 生成形象图（`asPortrait`）」并保留上传；`styles.app.css` 里程碑 5 样式段。
- 测试与验证（2026-12-27）：`npm test` **91/91**（新增 `tests/art.test.mjs` 4 用例；`tests/projects-api.test.mjs` 适配可见 mock PNG）；`node tests/ui/real-ui.mjs` **33/33 步**（约 120s，**33 张截图**，JS 异常 0/CSP 违规 0/console.error 0；新增画图工坊 4 步与 `{light,dark}-art-{main,gallery,detail,insert}.png`）；`node tests/smoke/real-art.mjs` 最终 **4/4 步通过**（deepseek-flash 场景描述 1501ms/224 字；Z-Image-Turbo 1 张 1024×1536 PNG 1,626,231 字节，约 16s；真实消耗合计 3 次文本 + 3 张图 ≈ ¥0.3，多出的 2 张为冒烟脚本断言错误导致的重跑，详见 `structure/tests/smoke-real-art.md`）；`node tests/ui/desktop-smoke.mjs` **8/8 步**（进入画图工坊，新增 `desktop-exe-art.png`；见 `docs/DESKTOP.md §9`）。
- 产物（`dist/`，gitignore）：重新打包后的 `知鱼 DeepFin.exe`、`DeepFin-0.1.0-portable.exe`、`DeepFin-Setup-0.1.0.exe`（字节数/时间见 `docs/DESKTOP.md §9` 与最终回报）。
- 已知取舍/限制：仅文生图（无图生图/局部重绘/参考图/自定义负面词）；场景描述约 80–200 字由模型决定（最长 500）；插入固定章末+medium、章节保存为 draft；空画风时默认画风才自动套用，显式传空即不用默认；图片库筛选在前端、未分页；复制依赖剪贴板权限；旧 M4 图片记录宽高仍为 null；NSIS 安装向导未自动化；未签名；便携版首次解压较慢。
- 维护提示：改画风预设/提示词拼装只改 `src/creation/artService.js`（前端预设来自 `GET /art/style-presets`，不要在前端硬编码名称）；改场景提示词改 `prompts.js` 的 `SCENE_DESCRIPTION_SYSTEM/buildSceneDescriptionMessages` 并同步 `tests/helpers.mjs` 的 mock 分支；改图片库字段时同步 `projectImages._view`、`tests/art.test.mjs`、`tests/studio.test.mjs`、`public/js/pages/art.js` 与 `work.js` 人物弹窗；改 `public/`/`src/` 后重新 `npm.cmd run build:win`，跑 `smoke:ui` / `smoke:desktop`；真实冒烟 `npm.cmd run smoke:art` 会花钱，非必要不跑。


---

## 20. 里程碑 6 新增文档（1）

### tests（1）

- [tests/smoke-real-release.md](structure/tests/smoke-real-release.md) — 发布前组合真实链路冒烟 `tests/smoke/real-release.mjs`（导入→分析→我的口味→原创作品→大纲→第 1 章→场景描述→1 张真实生图→插章→单章/全书 TXT+EPUB→核对；12 步、LLM 6/Embedding 2/Image fetch 2、费用估算、EPUBCheck 对象与结果）。

### 同步更新的既有文档（“里程碑 6 增补”）

- 后端：`creation/projectImages.js.md`（`_backfillDimensions` 旧记录宽高懒回填，list/get 调用；缺失文件保持 null）、`tests/art.test.mjs.md`（第 4 用例回填断言）。
- 测试/配置：`tests/smoke-real-art.md`（脚本修复后 M6 重跑 4/4、22.4s、完整 image 结果块）、`root/package.json.md`（`smoke:release`）、`root/gitignore.md`（`tests/smoke/last-release-*`）。
- 文档：`docs/API.md §15.9`（M6 备注：懒回填、无新增端点/错误码、EPUBCheck 结论）、`docs/FRONTEND.md` M6 备注、`docs/DESKTOP.md §10`（最终打包/SHA256、desktop-smoke 8/8、NSIS 尝试记录）、`docs/DEVELOPMENT.md §16`（M6 修补/真实冒烟/EPUBCheck/NSIS/全历史检查/打包/遗留）、`docs/ARCHITECTURE.md §20`（发布前验证与仓库卫生）、README 终稿、`CHANGELOG.md`、`docs/RELEASE_NOTES_v0.1.0.md`。

## 本轮摘要（v0.2.0 阶段 1，2026-12-31）

- 范围：多提供商通道 + 模型能力标签；15 任务按能力分配（`keywords.suggest` 预留）+ 思考强度（Auto + off/low/high/max）+ 每组恢复默认；临时 override（创作台本次模型、画图工坊/人物本次生图模型、单书本次分析抽取/总评）；主题自动保存 + 跟随系统；Electron 无边框透明圆角窗口 + 自绘标题栏；设置页收纳（旧直连表单折叠在「高级选项」）；package.json 0.2.0；**暂不重新打包 exe**。
- 真实探测：官方 DeepSeek `deepseek-flash` 10 次极小请求（≤10）：baseline 200、`thinking:{type:'disabled'}` 200 无 reasoning、`reasoning_effort: low/high/max` 200、`none` 200 无 reasoning、`off/bogus` 422（枚举 `none,minimal,low,medium,high,xhigh,ultra,max`）；同题 `none` 0 reasoning vs `high` 78 reasoning_tokens。结论与表见 `docs/MODELS.md §3`。
- 验证：`npm test` **96/96**（约 42s；原 91 + `model-channels.test.mjs` 5）；`node tests/ui/real-ui.mjs` **33/33**（最终一轮 121.6s，**37 张浏览器截图**，JS/CSP/console.error 0）；`node tests/ui/desktop-dev.mjs` **7/7**（最终一轮 29.9s，**6 张窗口截图**，透明角 alpha=0）；本轮真实 API 仅 10 次探测请求，无画图/embedding 真实调用。
- 文档：新增 `docs/MODELS.md`；追加 `docs/API.md §16`、`docs/ARCHITECTURE.md §21`、`docs/FRONTEND.md §11`、`docs/DEVELOPMENT.md §17`、`docs/DESKTOP.md §11`；README/CHANGELOG 标注 v0.2.0 进行中；新增 4 份 structure 文档 + 35 份既有文档“v0.2.0 阶段 1 增补”；截图新增 `{light,dark}-{book-analysis-override,studio-override}.png` 与 `desktop-window-{light,dark}-{library,studio,settings}.png`（共 47 张：37 张浏览器 + 4 张旧桌面 exe + 6 张桌面窗口）。
- 未完成/限制：未重新打包 exe（`dist/` 仍 v0.1.0，不含本轮功能）；`desktop-smoke.mjs` 未在本轮重跑且断言需适配新设置页；本机开发 Electron 需 CLI `--no-sandbox --disable-gpu`，最终启动器需检查兼容参数；关键词检索/逐章分析改造在后续阶段；非 DeepSeek 思考强度为尽力映射；exe 未签名/NSIS 未验证等 M6 遗留保持。
- 工作区提醒：`research/README.md`、`research/sources.md` 及 `research/notes/*` 存在外部改动/未跟踪文件，**未由本轮修改、未纳入提交**（保持只读基线）。

## 本轮摘要（里程碑 6 / v0.1.0 收尾）

- 修补：`ProjectImageService._backfillDimensions` 读取图片库时为旧记录（width/height=null）按文件头懒回填宽高并写回 `images.json`（缺失/损坏文件保持 null）；`tests/art.test.mjs` 增补断言；`tests/smoke/real-art.mjs` 修复后重跑并得到完整结果 JSON；清理失败截图与桌面测试数据；`tests/.tmp` 保持 gitignore。
- 真实验证（2026-12-27）：`tests/smoke/real-release.mjs` **12/12 步、82.9s、一次通过**（导入 TXT→分析 01→02+自动 03→我的口味→原创作品 2 章×700 字→大纲→确认→第 1 章 1194 字→场景描述 205 字→Z-Image-Turbo 1 张 1024×1536 PNG 1,637,694B/asPortrait→插章新版本→单章 TXT `第001章-七点一刻.txt`/全书 TXT/EPUB 1,646,118B 8 条目→核对）；**LLM fetch=6、Embedding fetch=2（免费 bge-m3）、Image fetch=2（1 生成+1 URL 下载，实际 1 张图，无重试/无备用）**；`tests/smoke/real-art.mjs` 重跑 **4/4、22.4s**（1 文本+1 图 1,712,339B）；M6 真实花费 ≈ **¥0.3–0.5**（7 次文本 + 2 张图 + 2 次免费 embedding，≤ ¥1）；`smoke:real`/`smoke:creative` 未重跑（控制成本）。
- EPUBCheck 5.4.0：用 Java 27 + Maven Central 的 epubcheck jar 及临时依赖（`tests/.tmp`，不入库）校验真实链路导出 EPUB → **通过**（EPUB 3.3 规则，0 fatals / 0 errors / 0 warnings / 0 infos，exit 0）。
- NSIS：最终安装包 3 次静默安装（`/S /D=...`×2、`/S`）均 exit 0（约 16s）但无安装目录/注册表/快捷方式/残留 → **未验证**（受限环境/静默模式限制，原因未定位）；便携版 + 启动器链路实测通过，推荐分发方式；GUI 安装向导未人工走查。
- 全历史检查：5 个 key 值 × 6 个提交 0 命中；475 个受控文件/478 个历史路径中禁用路径 0；无 >50MB 文件/历史 blob；HEAD 最大 2.41MB；`.git` 约 77.5MB；`design/`、`research/` 自 M4 起无改动；无失败截图/temp 残留。
- 最终验证：`npm test` **91/91**（约 60s）；`real-ui.mjs` **33/33**（109.0s，33 截图，JS/CSP/console.error 均 0）；`desktop-smoke.mjs`（最终 exe）**8/8**（37.7s，4 张桌面截图）；链接检查实际文件链接 0 缺失（5 条代码示例误报）。
- 最终构建（`dist/`，gitignore）：`知鱼 DeepFin.exe` 14,336B / SHA256 `f5ec4f76460c1b059337f7bce30bcbfd4102280b626612818530f7eb4b14f447`；`DeepFin-0.1.0-portable.exe` 80,254,346B（76.54MB）/ `9e1236f4b8d2a064adbd083cf916ec09ac4deffeb0a8e4a9600b7b97a5039942`；`DeepFin-Setup-0.1.0.exe` 87,682,124B（83.62MB）/ `a817e68eb75a4a4f7e04f1cd29aef823c8bcf920cb64e39b8f9377732543bec2`；构建时间 17:12–17:17（2026-12-27）。
- 发布文档：README 终稿（中英简介、v0.1.0 状态、Release 附件/数据目录/SmartScreen、功能特性、使用须知 9 节、FAQ 10 问、开发与测试、目录、文档、致谢、许可证）、`CHANGELOG.md`、`docs/RELEASE_NOTES_v0.1.0.md`（附件+字节+SHA256+验证摘要+已知限制）。structure 文档 **129** 份（新增 `tests/smoke-real-release.md`；`smoke-real-art.md` 不新增，沿用原文档 + M6 补充；M6 共修改 5 份既有文档）。
- 遗留 minor：NSIS 安装版未验证；exe 未签名；便携首次解压 30–40s；`smoke:real`/`smoke:creative` 未重跑；EPUBCheck 仅 1 章+1 图真实样本；画图工坊仅文生图；单章导出仅 TXT；MD 单文件不内嵌图；旧图片宽高读取时懒回填。最终本地 commit 由本轮收尾创建（不推 GitHub、未加远端）。


---

## v0.2.0 阶段 2 增补索引（7 份新增 + 34 份增补）

- 新增（taste）：[clicheWords.js](structure/taste/clicheWords.js.md)（S4 词表/扫描/约束）、[styleMetrics.js](structure/taste/styleMetrics.js.md)（S1 文笔硬指标）、[sceneTypes.js](structure/taste/sceneTypes.js.md)（S3 场景枚举/推断）、[styleFit.js](structure/taste/styleFit.js.md)（S5 本地对比 + LLM 评审）。
- 新增（tests）：[chapter-analysis-v2.test.mjs](structure/tests/chapter-analysis-v2.test.mjs.md)（13 用例）、[style-enhance.test.mjs](structure/tests/style-enhance.test.mjs.md)（4 用例）、[smoke-real-chapter-analysis.mjs](structure/tests/smoke-real-chapter-analysis.md)（真实 API 冒烟，7/7 通过）。
- 增补（核心）：[analyzer.js](structure/taste/analyzer.js.md)、[prompts.js](structure/taste/prompts.js.md)、[validate.js](structure/taste/validate.js.md)、[report.js](structure/taste/report.js.md)、[profileEditor.js](structure/taste/profileEditor.js.md)、[exampleExtract.js](structure/taste/exampleExtract.js.md)、[examplesStore.js](structure/taste/examplesStore.js.md)、[exampleSearch.js](structure/taste/exampleSearch.js.md)。
- 增补（配置/核心/模型/存储/路由）：[defaults.js](structure/config/defaults.js.md)、[settings.js](structure/config/settings.js.md)、[errors.js](structure/core/errors.js.md)、[tasks.js](structure/core/tasks.js.md)、[taskCatalog.js](structure/models/taskCatalog.js.md)、[embedding.js](structure/models/embedding.js.md)、[bookStore.js](structure/storage/bookStore.js.md)、[routes.js](structure/api/routes.js.md)、[routes.projects.js](structure/api/routes.projects.js.md)。
- 增补（创作/前端）：[context.js](structure/creation/context.js.md)、[chapterService.js](structure/creation/chapterService.js.md)、[creation/prompts.js](structure/creation/prompts.js.md)、[book.js](structure/public/js/pages/book.js.md)、[settings.js](structure/public/js/pages/settings.js.md)、[work.js](structure/public/js/pages/work.js.md)、[styles.app.css](structure/public/styles.app.css.md)。
- 增补（测试/根）：[helpers.mjs](structure/tests/helpers.mjs.md)、[pipeline.test.mjs](structure/tests/pipeline.test.mjs.md)、[frontend-api.test.mjs](structure/tests/frontend-api.test.mjs.md)、[projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)、[studio.test.mjs](structure/tests/studio.test.mjs.md)、[model-channels.test.mjs](structure/tests/model-channels.test.mjs.md)、[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)、[smoke-real-api.md](structure/tests/smoke-real-api.md)、[smoke-real-release.md](structure/tests/smoke-real-release.md)、[package.json](structure/root/package.json.md)。
- 关键数据文件：`data/books/<id>/chapter-analyses.json`（逐章检查点）、`data/books/<id>/styleMetrics.json`（S1 指标）；`chapter.styleFit`（作品章节记录）；`settings.analysis.*`（分析选项/S1/S4/S5 开关与词表）；`meta.analysis.lastRun`（用量/耗时）。

---

## v0.2.0 阶段 3 增补索引（4 份新增 + 既有文档增补）

- 新增（taste）：[keywordRanking.js](structure/taste/keywordRanking.js.md)（确定性关键词检索/排序/片段/统计/服务入口，纯本地不调用模型）、[keywordSuggest.js](structure/taste/keywordSuggest.js.md)（`keywords.suggest` 提示词/清洗/服务入口）。
- 新增（tests）：[keywords.test.mjs](structure/tests/keywords.test.mjs.md)（10 用例：纯函数 + 性能 + API + AI 建议 mock）、[smoke-real-keywords-suggest.md](structure/tests/smoke-real-keywords-suggest.md)（真实 API 冒烟 `tests/smoke/real-keywords-suggest.mjs`，4/4 步、1 次 `deepseek-flash`）。
- 增补（核心/路由/模型）：[routes.js](structure/api/routes.js.md)（`POST /books/:id/keywords/search` 与 `/keywords/suggest`）、[taskCatalog.js](structure/models/taskCatalog.js.md)（`keywords.suggest` 去掉预留、任务仍 16）、[book.js](structure/public/js/pages/book.js.md)（第三 tab 正式实现：状态/辅助/事件/数据流/限制）、[icons.js](structure/public/js/icons.js.md)（+2 图标共 44 个）、[styles.app.css](structure/public/styles.app.css.md)（`.kw-*` 样式段）。
- 增补（测试）：[helpers.mjs](structure/tests/helpers.mjs.md)（mock `keywords.suggest` 分支/状态）、[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)（关键词全流程步骤、`{light,dark}-book-keywords.png`、38/38 步、43 张截图）、[desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md)（圆角标题栏/关键词 tab/新设置页、9 步、5 张桌面截图）。
- 增补（脚本/根）：[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)（启动器程序集版本 0.2.0.0）、[package.json](structure/root/package.json.md)（`smoke:keywords`）、[.gitignore](structure/root/gitignore.md)（`tests/smoke/last-keywords-result.json`）。
- 文档：`docs/API.md §18`、`docs/ARCHITECTURE.md §23`、`docs/FRONTEND.md §13`、`docs/DEVELOPMENT.md §19`、`docs/MODELS.md §2/§10`、`docs/DESKTOP.md §12`、`docs/RELEASE_NOTES_v0.2.0.md`（新建）、README/CHANGELOG 终稿；`docs/RELEASE_NOTES_v0.1.0.md` 保持不动。
- research 提交：`research/README.md`、`research/sources.md`、`research/notes/05-关键词检索与章节相关度排序.md`、`research/notes/keyword-ranking.demo.js`（文心研究资料；作为 `docs(research): …` 提交，不删不改内容）。
- 关键验证：`npm test` **123/123**；`real-ui.mjs` **38/38**（172.9s，43 张浏览器截图，JS/CSP/console.error 0）；`smoke:keywords` **4/4**（1 次 deepseek-flash，输入 640/输出 425 tokens，本地检索 28.6ms）；桌面 exe `desktop-smoke` 结果见 `docs/DESKTOP.md §12` 与最终回报。
- 构建记录：本轮 `electron-builder` 默认下载 Electron 在本机卡住（代理/直连均卡；中断残留 `%TEMP%\eb-dl-*.lock.lock` 需清理）；改用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成 v0.2.0 打包（`DeepFin-Setup-0.2.0.exe`、`DeepFin-0.2.0-portable.exe`、启动器 0.2.0.0）；旧 0.1.0 产物清理。
- 无新增持久化数据文件；关键词结果/勾选/AI 候选均为前端内存态；检索不读不写盘。

---

## v0.2.1 增补索引（1 份新增 + 15 份既有增补）

- 新增（tests）：[smoke-real-summarize-book.md](structure/tests/smoke-real-summarize-book.md) — 真实逐章总评诊断/验收脚本 `tests/smoke/real-summarize-book.mjs`（只允许用户数据副本、拒绝 `dist/data` 与 `data/`、文本调用硬上限默认 6；脱敏记录 finishReason/usage/contentLen/head/tail；结果 `tests/smoke/last-summarize-result.json` 已 gitignore）。
- 增补（核心/模型）：[analyzer.js](structure/taste/analyzer.js.md)（`REDUCE_MAX_TOKENS=32768`/`REDUCE_RETRY_MAX_TOKENS=65536`/`MAX_REDUCE_RECORD_CHARS=80000`、`buildReduceChapterPayload`、预算兜底与失败调用计用量、错误 details、`_markFailure` 重写、`reduceInputChars/reduceBudgetFallbackUsed`）、[llm.js](structure/models/llm.js.md)（`normalizeUsage`、空内容/解析失败 details、`lenientThinkingStrip`、`testConnection` 关闭思考+max_tokens 64+空内容重试+通用 400 剥离参数、`/channels/test` 与 `/models/test` 共用）。
- 增补（前端）：[book.js](structure/public/js/pages/book.js.md)（`startErrorAction`、总评失败/取消卡与按钮语义、头部中文状态+原因、章节进度说明与失败卡一致、toast）、[settings.js](structure/public/js/pages/settings.js.md)（版本兜底 0.2.1、测试连接截图对应行为）。
- 增补（测试）：[helpers.mjs](structure/tests/helpers.mjs.md)（mock `chapterReduceTruncateCount`）、[chapter-analysis-v2.test.mjs](structure/tests/chapter-analysis-v2.test.mjs.md)（13→16 用例与逐项断言）、[models.test.mjs](structure/tests/models.test.mjs.md)（6→7 用例）、[model-channels.test.mjs](structure/tests/model-channels.test.mjs.md)（`/models/test` 共用实现断言）、[api.test.mjs](structure/tests/api.test.mjs.md) 与 [projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)（版本 0.2.1 断言）、[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)（38→39 步、总评失败状态步骤、设置页测试连接截图、最终 39/39·46 浏览器截图）、[desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md)（最终 v0.2.1 exe 实测记录）。
- 增补（根/脚本）：[package.json](structure/root/package.json.md)（0.2.1、127 用例、打包说明）、[.gitignore](structure/root/gitignore.md)（`last-summarize-result.json`）、[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)（启动器 0.2.1.0）。
- 文档：`docs/API.md §19`、`docs/ARCHITECTURE.md §24`、`docs/FRONTEND.md §14`、`docs/DEVELOPMENT.md §20`、`docs/MODELS.md §11`、`docs/DESKTOP.md §13`、新建 `docs/RELEASE_NOTES_v0.2.1.md`、README/CHANGELOG 更新；`docs/RELEASE_NOTES_v0.2.0.md`/`v0.1.0.md` 保持历史。
- 关键验证：`npm test` **127/127**；`real-ui.mjs` **39/39**（206.7s，46 张浏览器截图，JS/CSP/console.error 0）；真实 272 章总评成功（副本，78.7s，首轮 32768/high `content_filter` 空内容 → 65536/off 兜底，任务 usage 2 次/78,093 输入/17,842 输出，150 条例句已嵌入，全局更新）；真实连接测试 3/3（820/392/433ms，各 11/1 tokens）；最终 exe 自测结果见 `docs/DESKTOP.md §13` 与回报。
- 数据安全：真实调用全部在 `tests/.tmp/` 副本或独立小探针；原始 `dist/data` 只读复制、未写入；无密钥/用户数据入库；本地 commit，不推 GitHub、不建 Release。

---

## v0.3.0 增补索引（5 份新增 + 既有增补；省 Token 专项）

- 新增（源码，3 份）：[models/pricing.js](structure/models/pricing.js.md)（价目/北京时间高峰空闲/官方 DeepSeek flash 资格/费用估算）、[books/chapterFiles.js](structure/books/chapterFiles.js.md)（机械拆章命名与安全 basename）、[taste/session.js](structure/taste/session.js.md)（固定前缀指纹/会话准备/滚动摘要）。
- 新增（测试，2 份）：[tests/token-saving.test.mjs](structure/tests/token-saving.test.mjs.md)（8 个 v0.3.0 用例）、[tests/smoke-real-token-saving.md](structure/tests/smoke-real-token-saving.md)（真实 4 章一批 + 立即总评冒烟 `tests/smoke/real-token-saving.mjs`）。
- 增补（核心/配置/路由）：[llm.js](structure/models/llm.js.md)（normalizeUsage 导出/缓存与推理字段）、[taskCatalog.js](structure/models/taskCatalog.js.md)（DEFAULT_TASK_THINKING taste.map off）、[defaults.js](structure/config/defaults.js.md)（batch/slimContext/lenientQuoteDegrade）、[settings.js](structure/config/settings.js.md)（校验/迁移/嵌套更新/首次 v030）、[bookStore.js](structure/storage/bookStore.js.md)（chapters/ txt、index.json、analysis-session、updateChapter、补拆分）、[analyzer.js](structure/taste/analyzer.js.md)（_runChapterV3、batch 组批、缺章单章重试、lenient、会话、pricing、slim）、[prompts.js](structure/taste/prompts.js.md)（固定 system、紧凑 schema、slim、digest 后置）、[validate.js](structure/taste/validate.js.md)（maxLen/上限）、[routes.js](structure/api/routes.js.md)（/pricing、/analysis-session、旧书补拆分）、[creation/prompts.js](structure/creation/prompts.js.md)（写作端稳定前缀布局）。
- 增补（前端）：[book.js](structure/public/js/pages/book.js.md)（分批选项/精简/引文降级开关/估算/本次用量/会话摘要/时段提示）、[settings.js](structure/public/js/pages/settings.js.md)（分批设置/两开关/一键省钱预设）。
- 增补（测试/夹具/脚本/根）：[helpers.mjs](structure/tests/helpers.mjs.md)（章节 mock 紧凑 schema/usage 控键/缺章/content_filter/正则适配）、[chapter-analysis-v2.test.mjs](structure/tests/chapter-analysis-v2.test.mjs.md)、[api.test.mjs](structure/tests/api.test.mjs.md)、[projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)、[model-channels.test.mjs](structure/tests/model-channels.test.mjs.md)、[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)、[desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md)、[package.json](structure/root/package.json.md)、[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)。
- 文档：新增 `docs/RELEASE_NOTES_v0.3.0.md`；`docs/API.md §20`、`docs/ARCHITECTURE.md §25`、`docs/FRONTEND.md §15`、`docs/DEVELOPMENT.md §21`、`docs/MODELS.md §12`、`docs/DESKTOP.md §14`、README/CHANGELOG 更新；v0.2.1 及更早发布说明保留。研究文件 `research/README.md`、`research/sources.md`、`research/notes/06-节省Token的文献与实践建议.md` 随本轮一并提交。
- 关键验证：`npm test` **135/135**（63.5s）；`real-ui.mjs` **39/39**（152.4s，46 张浏览器截图，JS/CSP/console.error 0）；真实 `real-token-saving.mjs` 3 步通过（4 章一批 1 次 map：7,389 输入/1,134 输出，缓存命中 7,168，每章 1,847/284 vs 旧样本 5,035/2,546；272 章立即总评 reduce 2 次 32768→65536，usage 77,640/23,145，reasoning 15,047，cacheHit 38,656，估算 ¥0.2647；合计真实文本 5 次含一次重跑约 ¥0.299，<¥0.5）；最终 v0.3.0 exe `desktop-smoke` **9/9**（47.8s，5 张 exe 截图更新）；产物：`DeepFin-0.3.0-portable.exe` 80,502,060 B、`DeepFin-Setup-0.3.0.exe` 87,886,054 B、`知鱼 DeepFin.exe` 14,336 B（哈希见 RELEASE_NOTES/DESKTOP §14）。
- 数据安全：真实调用全部用 `dist/data` 临时副本（运行后删除），原 `dist/data` 只读复制未写入；`dist\data` 与 DOM 数据未入库；不打印密钥；本地 commit，不推 GitHub、不建 Release。


---

## v0.3.1 增补索引（2 份新增 + 既有增补；参考书/作品删除入口）

- 新增（前端，1 份）：[public/js/deleteFlow.js](structure/public/js/deleteFlow.js.md)（统一删除确认文案、DELETE 调用、请求期间禁用、成功 toast/事件、409/404/500 错误映射；书卡/侧栏/作品卡/侧栏/创作台共用）。
- 新增（测试，1 份）：[tests/delete-flow.test.mjs](structure/tests/delete-flow.test.mjs.md)（2 用例：书籍/作品整目录级联清理含 chapters/、images/、例句向量、404、运行中 409 与取消/任务结束后删除）。
- 增补（前端）：[library.js](structure/public/js/pages/library.js.md)（书卡 article + 主体链接 + 始终可见删除按钮/确认/刷新）、[works.js](structure/public/js/pages/works.js.md)（作品卡 article + 底部打开链接 + 删除）、[work.js](structure/public/js/pages/work.js.md)（创作台删除改走统一流）、[app.js](structure/public/js/app.js.md)（侧栏书/作品目录 .side-row + 小删除图标 + sideDelete；删除当前打开项后回列表）、[styles.app.css](structure/public/styles.app.css.md)（.card-delete/.side-del/.delete-confirm-* 等样式与亮暗适配）。
- 增补（后端）：[bookStore.js](structure/storage/bookStore.js.md)（delete 失败/残留明确 500）、[projectStore.js](structure/storage/projectStore.js.md)（同上，整作品目录）、[routes.js](structure/api/routes.js.md)（DELETE /books/:id 例句清理失败明确 500；无新接口）。
- 增补（测试/根/脚本）：[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)（新增删除入口步骤、4 张确认框截图、40/40·50 浏览器截图）、[desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md)（删除入口断言、点击 book-card-main、最终 9/9）、[cdp.mjs](structure/tests/ui/cdp.mjs.md)（setFileInput 重试）、[api.test.mjs](structure/tests/api.test.mjs.md) 与 [projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)（版本 0.3.1）、[package.json](structure/root/package.json.md)、[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)。
- 文档：新增 `docs/RELEASE_NOTES_v0.3.1.md`；`docs/API.md §21`、`docs/FRONTEND.md §16`、`docs/DEVELOPMENT.md §22`、`docs/DESKTOP.md §15`、README/CHANGELOG 更新；v0.3.0 及更早发布说明保留。
- 关键验证：`npm test` **137/137**（67.5s）；`real-ui.mjs` **40/40**（164.2s，50 张浏览器截图；docs/screenshots 共 61 张；JS/CSP 0、非预期 console.error 0（2 条预期内 401/409 网络日志））；最终 v0.3.1 exe `desktop-smoke` **9/9**（48.7s，启动 29.7s，5 张 desktop-exe 截图更新）。产物：`DeepFin-0.3.1-portable.exe` 80,498,340 B / `d150bd30a5aa28b21048b60363af6fdb7b1a14aca6398c798a22bb2cac606cb4`；`DeepFin-Setup-0.3.1.exe` 87,890,205 B / `79533e0cd90510e22a4e601000d1319fe60ebb6ce1c570118abae5a28d4667f0`；`知鱼 DeepFin.exe` 14,336 B / `f66dea1cd1219d7c79d1106a53d9b17ae44aec1884391172eae2687ddf18013b`（FileVersion 0.3.1.0）。
- 数据安全：桌面自测用 `tests\.tmp\desktop-exe-v031` 副本并清理；原 `dist\data` 未被本轮测试写入（meta.json mtime 仍 09:48:37）；不提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；不打印密钥；本地 commit，不推 GitHub、不建 Release。


---

## v0.3.2 增补索引（2 份新增 + 既有增补；大书 536 章读取性能与点击反馈）

- 新增（测试，2 份）：[tests/chapter-read-perf.test.mjs](structure/tests/chapter-read-perf.test.mjs.md)（320 章 _plainChapters 只读一次 chapters.json/批量读/预检轻量/损坏 chapters.json 快路径/回退/改名同步）、[tests/smoke-real-bigbook.md](structure/tests/smoke-real-bigbook.md)（536 章真实复现脚本）。
- 增补（核心）：[bookStore.js](structure/storage/bookStore.js.md)（_manifestValid、manifest 快路径不读 chapters.json、readChapterTextFile 去 getChapters、ensure Map 校验、readChapterTextFiles 并发 16、getChapterMetaList）、[analyzer.js](structure/taste/analyzer.js.md)（_plainChapters 一次 getChapters+批量读、_preflightChapters 轻量预检接入 startAnalysis/startSummarize/startChapterAnalysis）。
- 增补（前端）：[book.js](structure/public/js/pages/book.js.md)（preparing 状态、按钮禁用/spinner/「准备中…」、2s 慢提示、finally 恢复）、[styles.app.css](structure/public/styles.app.css.md)（.prepare-callout）。
- 增补（测试/根/脚本）：[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)（500 章大书步骤、41/41、50 浏览器截图）、[desktop-smoke.mjs](structure/tests/ui/desktop-smoke.mjs.md)（最终 9/9）、[api.test.mjs](structure/tests/api.test.mjs.md)、[projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)（版本 0.3.2）、[package.json](structure/root/package.json.md)、[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)、[.gitignore](structure/root/gitignore.md)（last-bigbook-result.json）。
- 文档：新增 `docs/RELEASE_NOTES_v0.3.2.md`；`docs/API.md §22`、`docs/ARCHITECTURE.md §26`、`docs/FRONTEND.md §17`、`docs/DEVELOPMENT.md §23`、`docs/DESKTOP.md §16`、README/CHANGELOG 更新；v0.3.1 及更早发布说明保留。
- 关键验证：`npm test` **140/140**（69.6s）；真实 `real-bigbook.mjs`（536 章副本，费用估算 ¥0.0335）：残留任务 interrupted、GET 书 218ms、POST analyze 38ms / 1170ms 进度 3% / 首批 3 章 5746ms 完成 progress 5% 后取消、POST summarize 20ms / 469ms 进度 68% / completed 100%；`real-ui.mjs` **41/41**（181.6s，50 张浏览器截图；大书 500 章：开始分析 527ms 出现进度卡，立即总评含 2.2s 人为延迟 2733ms 出现进度卡；准备中/2s 慢提示/完成状态通过；JS/CSP 0、非预期 console.error 0（2 条预期内 401/409 日志））；最终 v0.3.2 exe `desktop-smoke` **9/9**（50.0s，5 张 desktop-exe 截图更新为 v0.3.2）。产物：`DeepFin-0.3.2-portable.exe` 80,525,359 B / `4940ac9208ee340ea6ed0452e7e6c97732f94a30fd221f8abd3c69bfda202023`；`DeepFin-Setup-0.3.2.exe` 87,892,431 B / `eb4bdca70207392257775e213f4f9fee864d858aa9fbc54066abed2144640e37`；`知鱼 DeepFin.exe` 14,336 B / `e2eb0dba7c29f179ff14de24495ce3c7e9437e5e8a6405bcbe8ff00825ea4fb3`（FileVersion 0.3.2.0）。
- 数据安全：真实复现只用 dist/data 临时副本（脚本结束删除），原 dist/data 未被本轮测试写入（536 章书时间戳仍 13:29–13:30，早于 W25 开始）；桌面自测用 `tests\.tmp\desktop-exe-v032` 副本并清理；不提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；不打印密钥；本地 commit，不推 GitHub、不建 Release。


---

## v0.4.0 增补索引（口味分析增强）

**代码（新增 8 份 structure 文档）**
- 后端模块：[supplement.js](structure/taste/supplement.js.md)（评分/说明 ↔ 补充说明系统块同步，不覆盖手写）、[chapterEditor.js](structure/taste/chapterEditor.js.md)（章节分析白名单编辑 + ignore 归一/过期标记）、[profileVersions.js](structure/taste/profileVersions.js.md)（档案版本快照/列表/预览/回滚，保留 10 版）、[questionnaireQuestions.js](structure/taste/questionnaireQuestions.js.md)（S5 可替换题目定义 + 校验 + 种子摘要；替换步骤见文档）、[questionnaire.js](structure/taste/questionnaire.js.md)（问卷服务：taste.global 生成临时画像 / 本地模板兜底 / 重做历史）、[tasteCompare.js](structure/taste/tasteCompare.js.md)（S4 对比交集差异 + 时间线）。
- 前端：[questionnaire.js](structure/public/js/questionnaire.js.md)（通用问卷渲染 + localStorage 草稿）。
- 测试：[v040-taste-enhance.test.mjs](structure/tests/v040-taste-enhance.test.mjs.md)（8 个测试覆盖 C/B/S1/S2/S3/S4/全局/问卷）。

**增补既有文档（20 份）**
- 后端：[analyzer.js](structure/taste/analyzer.js.md)（ignored-aware chapterProgress、忽略章节全环节、feedback 校准与保留、版本快照、例句过滤）、[globalTaste.js](structure/taste/globalTaste.js.md)（评分/说明加权输入、问卷参考与临时画像注入、analyzedBooks 增强、books 记录 rating/note）、[prompts.js](structure/taste/prompts.js.md)（GLOBAL_SYSTEM 评分加权/问卷规则、formatCalibrationFeedback、calibration 参数、QUESTIONNAIRE_SYSTEM/buildQuestionnaireMessages）、[profileEditor.js](structure/taste/profileEditor.js.md)（feedback 字段、仅反馈不算手动编辑/不快照、versionStore 快照）、[report.js](structure/taste/report.js.md)（我的评分与说明区块）、[keywordRanking.js](structure/taste/keywordRanking.js.md)（结果 ignored 标记/ignoredChapters）、[bookStore.js](structure/storage/bookStore.js.md)（create 新 meta 字段）、[routes.js](structure/api/routes.js.md)（PATCH 评分说明、PUT profile 版本、版本 3 路由、章节编辑/忽略 2 路由、chapter-analyses/detail/analysis 字段、taste/compare、taste/questionnaire GET/POST/DELETE、global questionnaire）、[app.js](structure/app/app.js.md)（QuestionnaireService/ProfileVersionStore 装配）。
- 前端/样式：[book.js](structure/public/js/pages/book.js.md)（头部评分/说明、报告原地编辑/删除/雷点×/反馈、历史版本弹窗与内联恢复、章节编辑弹窗与忽略/恢复、关键词 ignored）、[library.js](structure/public/js/pages/library.js.md)（书卡星级/说明）、[taste.js](structure/public/js/pages/taste.js.md)（问卷卡/对比/时间线/导出卡片）、[importModal.js](structure/public/js/importModal.js.md)（导入评分/说明）、[settings.js](structure/public/js/pages/settings.js.md)（版本兜底）、[styles.app.css](structure/public/styles.app.css.md)（v0.4.0 样式）。
- 测试/根/脚本：[real-ui.mjs](structure/tests/ui/real-ui.mjs.md)（3 个新步骤共 44 步 + 新截图）、[api.test.mjs](structure/tests/api.test.mjs.md)、[projects-api.test.mjs](structure/tests/projects-api.test.mjs.md)（版本 0.4.0 / fake release 0.5.0）、[package.json](structure/root/package.json.md)、[build-launcher.mjs](structure/scripts/build-launcher.mjs.md)。

**文档与验证（见 docs/）**
- 新增 docs/RELEASE_NOTES_v0.4.0.md；增补 docs/API.md §23、docs/ARCHITECTURE.md §27、docs/FRONTEND.md §18、docs/DEVELOPMENT.md §24、docs/MODELS.md §13、docs/DESKTOP.md §17、README、CHANGELOG。
- 最终验证：`npm test` **147/147**（94.8s）；浏览器 E2E **44/44**（233.4s；本轮 67 张截图；docs/screenshots 共 78 张；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志））；最终 exe `desktop-smoke` **9/9**（53.8s，启动 31.9s）；真实模型调用 0；问卷题目已用文心核心 10 题替换（版本 wenxin-2027-01-01）。产物 `dist/`：DeepFin-0.4.0-portable.exe 80,539,918 B / 19b39194d7362e5d059affcf36f52529a968514294eb4af57b2629dd62f0ed15；DeepFin-Setup-0.4.0.exe 87,937,505 B / 3ecd2e621a669211549397bca98b05a8491d502f3b99e80ac96e6a808903573b；知鱼 DeepFin.exe 14,336 B / d6bca013ecdef545aedc9963ef43a4f72148b01ec73abba9f71657a2fe679b65（FileVersion 0.4.0.0；GitHub 附件名 DeepFin.exe）。旧 0.3.2 exe 已清理；未推 GitHub、未建 Release。
- 版本：package.json/lock 0.4.0、启动器程序集 0.4.0.0、settings 兜底 0.4.0。
- 不推 GitHub、不建 Release；不提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；不打印密钥；真实 API 调用 0（mock/本地夹具）。

- 问卷题目：已用 `research/notes/07-冷启动口味问卷设计.md`（文心 · 核心版 10 题）替换占位题（版本 `wenxin-2027-01-01`），无需改逻辑；E2E 从 API 动态读取题目提交。

---

## v0.4.1 增补索引（导入弹窗内嵌口味问卷）

- 需求定案：问卷放进「导入参考书」弹窗，随「完成并保存」一并保存；此前 W28 的侧栏/页面新增入口方案作废、未实施，侧栏导航与我的口味页现有入口保持不变。
- 代码：`public/js/questionnaire.js`（导出 `questionnaireItemsHtml / normalizeAnswers / collectAnswers / validateAnswers / applyQuestionnaireInput / applyQuestionnaireChange / syncQuestionnaireDom / loadQuestionnaireDraft / saveQuestionnaireDraft / clearQuestionnaireDraft`；`openQuestionnaireModal` 复用同一套，行为不变；草稿键 `deepfin.questionnaireDraft.v1`）；`public/js/importModal.js`（`state.q`、`qSectionHtml`、`loadQuestionnaire`、`refreshQSection`、`scrollToQuestionnaire`；idle/done 同区；保存语义；`again`/`skip`）；`public/styles.app.css`（`.import-q*` 与 `.import-q-body .q-item`）；版本 0.4.1（package/lock、启动器 0.4.1.0、settings 兜底、api/projects-api 测试断言）；后端接口/题目数据/数据格式无改动。
- 文档：新增 `docs/RELEASE_NOTES_v0.4.1.md`；增补 `docs/FRONTEND.md §19`、`docs/DEVELOPMENT.md §25`、`docs/DESKTOP.md §18`、README、CHANGELOG；结构文档 10 份增补（importModal、questionnaire、styles.app.css、v040 测试、real-ui、api.test、projects-api.test、package.json、build-launcher、settings.js）；structures.md 维持 162 份（无新增/删除文件）。
- 验证：`npm test` **148/148**（100.8s；新增 v0.4.1 单元用例）；浏览器 E2E **45/45**（305.7s；74 次截图 / 72 个浏览器 PNG；docs/screenshots 共 **83 张** = 72 浏览器 + 5 最终 exe + 6 开发 Electron；新增 `{light,dark}-import-questionnaire-collapsed/expanded.png`、`light-import-questionnaire-done.png`，重拍 `{light,dark}-taste-questionnaire.png`；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志））；最终 exe `desktop-smoke` **9/9**（60.9s，启动 37.6s；原 dist\data 未写入）；真实模型调用 0；产物 `dist/`：DeepFin-0.4.1-portable.exe 80,539,892 B / a43b2e7a1d506a75d0b70c5a3d7ed6daa69a6148bcc324b536daf172ff41efba；DeepFin-Setup-0.4.1.exe 87,941,741 B / 56f3f7276bb83c6b3b04cd3f4a9940eca75c5fc746ac97e24a93de9d85335c93；知鱼 DeepFin.exe 14,336 B / 9aed44a23681f95cee856f02c5f91f81f3ac3fd214d01565320d53b30304f4ec（FileVersion 0.4.1.0；GitHub 附件名 DeepFin.exe）。旧 0.4.0 exe 已清理；未推 GitHub、未建 Release。


---

## v0.4.2 增补索引（关闭提示框 + 默认窗口 1100×720 + 1100×720 自适应修复）

- 新增结构文档 3 份：[electron/closeFlow.cjs.md](structure/electron/closeFlow.cjs.md)（活跃任务收集/提示文案/确认分支/窗口夹取居中的纯逻辑）、[public/js/closeDialog.js.md](structure/public/js/closeDialog.js.md)（渲染层关闭提示框，独立根节点，Esc/遮罩取消、默认聚焦最小化、二次确认）、[tests/close-flow.test.mjs.md](structure/tests/close-flow.test.mjs.md)（5 个单测：活跃任务/文案/分支/窗口/接线静态断言）。
- 增补既有结构文档 11 份：`electron/main.cjs`（1100×720 + workArea 居中；close 拦截/allowClose；close:request/respond；1.5s 原生 dialog 回退；close:dismiss）、`electron/preload.cjs`（onCloseRequest/respondClose/onCloseDismiss 白名单）、`public/js/app.js`（initDesktopShell 调 initCloseDialog）、`public/styles.app.css`（v0.4.2 容器查询/关闭弹窗样式/全局换行，无 zoom/scale/降字号）、`tests/ui/real-ui.mjs`（46 步，1100×720 新步骤 + 10 张亮/暗截图）、`tests/ui/desktop-smoke.mjs`（不再覆盖 1440 视口；第 2 步 1100×720 与无溢出；末步关闭提示框全流程，9 步）、`tests/api.test.mjs`、`tests/projects-api.test.mjs`（版本 0.4.2，含 UA 正则）、`root/package.json`、`scripts/build-launcher.mjs`（启动器 0.4.2.0）、`public/js/pages/settings.js`（兜底 0.4.2）。
- 代码：`electron/closeFlow.cjs`、`electron/main.cjs`、`electron/preload.cjs`、`public/js/closeDialog.js`、`public/js/app.js`、`public/styles.app.css`、版本 0.4.2（package/lock、启动器程序集、settings 兜底、api/projects-api 断言）。
- 文档：新增 `docs/RELEASE_NOTES_v0.4.2.md`；增补 `docs/FRONTEND.md §20`、`docs/DEVELOPMENT.md §26`、`docs/DESKTOP.md §19`、README、CHANGELOG；`structures.md` 共 165 份（electron 3、public 27/根 4+js 23、tests 37）。
- 验证：`npm test` **153/153**（101.7s；新增 5 个 v0.4.2 用例）；浏览器 E2E **46/46**（336.1s；84 次截图 / 82 个浏览器 PNG；docs/screenshots 共 **94 张** = 82 浏览器 + 6 最终 exe + 6 开发 Electron；新增 `{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`；1100×720 无横向溢出、标题宽 672px/1 行、封面 72×96、操作区下移、字号 1440→1100 不缩小、1440 三栏回归；JS/CSP/非预期 console.error 0）；desktop-smoke **9/9**（62.0s；默认窗口 1100×720；关闭弹窗取消/最小化/关闭应用 → exit 0、端口 54592 释放；新增 `desktop-exe-close-dialog.png`，5 张旧图更新为 1100×720；副本测试未写用户 `dist/data`）；真实模型调用 0；未联网查资料。
- 产物：`dist/DeepFin-0.4.2-portable.exe` 80,554,941 B / `c7d62ba7dc05c786eb56bfffb1ca613c6ae7bca3c7fa63683c0eb377d847d705`；`dist/DeepFin-Setup-0.4.2.exe` 87,949,792 B / `e9efa0d393e3ce2b5ad1992f030d5dafb9aae893e5d30d323c31763e7e305e9b`；新版启动器 0.4.2.0 14,336 B / `50462a524dbc0e2f4d8c70cce9f10b91cf02816ac08eaf371a254a087578f455` 保留在 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`（复制到 dist 失败：`dist/知鱼 DeepFin.exe` 被用户运行中的进程占用，未杀进程；dist 仍为旧 0.4.1.0 启动器，会按名称排序启动最新 0.4.2 便携版）；旧 0.4.1 portable/setup 未清理（用户可能在用）；未推 GitHub、未建 Release。
- 已知限制：有活跃任务的二次确认仅单测覆盖（桌面未造长任务）；原生 dialog 1.5s 回退未自动化触发；CDP 在 Electron 33 不支持 `Browser.getWindowBounds`（最小化以进程/后端/页面存活为证）；dist 启动器仍 0.4.1.0（文件锁）；exe 未签名、NSIS 未自动化安装/卸载、desktop-smoke 为无 Key mock 自测。


---

## v0.4.2 合并收尾增补索引（原生保存管线 + 计划章数无上限；版本号保持 0.4.2）

- 新增结构文档 3 份：[electron/saveFlow.cjs.md](structure/electron/saveFlow.cjs.md)（文件名/filters/数据校验、可写探针、重名、写入与回退 exports）、[tests/save-flow.test.mjs.md](structure/tests/save-flow.test.mjs.md)（6 用例）、[tests/planned-chapters.test.mjs.md](structure/tests/planned-chapters.test.mjs.md)（4 用例）。
- 增补既有 14 份：electron/main.cjs（file:save IPC、DEEPFIN_SAVE_DIR 测试钩子、exports 回退、日志）、electron/preload.cjs（saveFile invoke 白名单）、public/js/download.js（saveBlob、filtersForName、改存提示弹窗、downloadWithAuth）、public/styles.app.css（.modal-save-fallback）、public/js/pages/taste.js（downloadText→saveBlob、exportCard async）、public/js/pages/work.js（桌面不重复 toast、大纲动态上限）、public/js/pages/art.js（桌面不重复 toast）、public/js/workModal.js（#wmPlanned min=2/无 max/标签/校验/默认 12）、creation/projectService.js（plannedChapters ≥2 整数无上限；旧数据更新其它字段保留原值）、creation/validate.js（sanitizeOutline maxVolumes/maxChapters 默认 Infinity）、creation/outlineService.js（generate/updateOutline 按计划章数动态放宽）、tests/projects-api.test.mjs（plannedChapters:1→2）、tests/ui/real-ui.mjs（新建作品计划章数属性/文案/填 1 报错断言）、tests/ui/desktop-smoke.mjs（10 步，新增原生保存导出步骤 + DEEPFIN_SAVE_DIR + 只读回退）。
- 代码：electron/saveFlow.cjs（新）、electron/main.cjs、electron/preload.cjs、public/js/download.js、public/js/pages/{taste,work,art}.js、public/js/workModal.js、public/styles.app.css、src/creation/{projectService,validate,outlineService}.js；版本仍 0.4.2（package/lock、启动器 0.4.2.0、settings 兜底不变）。
- 文档：docs/RELEASE_NOTES_v0.4.2.md（补「保存没权限修复」「计划章数无上限」两节与重打包 SHA/测试结果）、CHANGELOG [0.4.2]、README、README-user.md（补保存位置说明与计划章数无上限，适用于 v0.4.2）、docs/API.md（plannedChapters/PUT outline 上限描述）、docs/FRONTEND.md、docs/DEVELOPMENT.md、docs/DESKTOP.md；structures.md 共 168 份（electron 4、tests 39）。
- 测试：npm test 163/163（100.3s；新增 tests/save-flow.test.mjs 6 用例 + tests/planned-chapters.test.mjs 4 用例，共 +10）；浏览器 E2E 46/46（305.6s；84 次截图/82 个浏览器 PNG；docs/screenshots 共 95 张 = 82 浏览器 + 7 最终 exe + 6 开发 Electron）；desktop-smoke 10/10（65.2s；隔离副本；DEEPFIN_SAVE_DIR 导出 Markdown 落盘 + 只读目标 EPERM 回退 data/exports 并弹改存提示；新增 desktop-exe-save-fallback.png）；终版产物（均已复制到 dist/）：portable 80,579,592 B / d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04；Setup 87,955,741 B / 9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488；启动器 0.4.2.0 14,336 B / 67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d；版本保持 0.4.2；未推 GitHub、未建 Release。

---

## v0.5.0 增补索引（2027-01-01）
- 新增（2）：`structure/tests/v050-voice.test.mjs.md`（去 AI 味 P0+P1 单测 7 用例）、`structure/tests/smoke-real-ab-voice.md`（真实模型 A/B 脚本与 2027-01-01 实测数据）。
- 增补（32）：electron/{closeFlow,main,preload}、public/js/{closeDialog,pages/{work,art,book},pages/settings}、public/styles.app.css、api/routes.projects、creation/{artService,autoWriteService,characterService,prompts,context,chapterService,validate,bibleService}、storage/projectStore、taste/clicheWords、tests/{art,close-flow,models,projects-api,helpers,style-enhance,creation,chapter-analysis-v2}、tests/ui/{real-ui,desktop-smoke}、root/package.json、scripts/build-launcher。总数 168 → **170**。
- 相关文档：`docs/RELEASE_NOTES_v0.5.0.md`、`docs/API.md`（v0.5.0 增补）、`docs/FRONTEND.md §21`、`docs/DEVELOPMENT.md §27`、`docs/DESKTOP.md §20`、`docs/MODELS.md §15`、`README.md`、`README-user.md`（v0.5.0，61 个锚点保持一一对应）、`CHANGELOG.md [0.5.0]`。

## v0.5.1 增补索引（2027-01-02）
- 仅创作台输入区收紧（.chat-composer：快捷指令浮层菜单 + 模型/思考同行）+ 版本 0.5.1 + 旧打包清理重打包；无新增结构文档，总数保持 **170**。
- 增补（8）：structure/public/js/pages/work.js.md、structure/public/styles.app.css.md、structure/public/js/pages/settings.js.md、structure/root/package.json.md、structure/scripts/build-launcher.mjs.md、structure/tests/api.test.mjs.md、structure/tests/projects-api.test.mjs.md、structure/tests/ui/real-ui.mjs.md。
- 相关文档：docs/RELEASE_NOTES_v0.5.1.md、docs/FRONTEND.md §22、docs/DEVELOPMENT.md §28、docs/DESKTOP.md §21、README.md、README-user.md（v0.5.1，锚点不变）、CHANGELOG.md [0.5.1]、design/UI-整体描述与设计稿提示词.md（同步 v0.5.1 输入区现状）。

## v0.5.2 增补索引（2027-01-02）
- 新增结构文档 2 份：`structure/creation/chatTools.js.md`（对话 AI 作品编辑工具：8 个工具的参数/返回/校验/锁/自动连写守卫）、`structure/tests/chat-tools.test.mjs.md`（5 个单测/API 用例）。总数 170 → **172**（creation 18、tests 42）。
- 增补既有 14 份：structure/creation/{chatService,prompts}.js.md、structure/app/app.js.md、structure/public/js/pages/{work,settings}.js.md、structure/public/styles.app.css.md、structure/tests/{helpers.mjs,api.test.mjs,projects-api.test.mjs}.md、structure/root/package.json.md、structure/scripts/build-launcher.mjs.md、structures.md；另有 design/UI… 与 v0.5.2 文档。
- 代码：src/creation/chatTools.js（新）、src/creation/chatService.js（looksLikeWorkspaceEdit、detectIntent tools、parseToolResponse、_chatWithTools 6 轮/180s 工具循环、消息 meta）、src/creation/prompts.js（CHAT_TOOLS_SYSTEM + buildChatToolsMessages）、src/app.js（bibleService 透传）、public/js/pages/work.js（meta.changes 回执标签）、public/styles.app.css（.msg-tool-meta/.msg-tool-chip）。
- 版本/测试：package.json/lock 0.5.2；启动器 0.5.2.0；settings 兜底 0.5.2；tests/api.test.mjs、tests/projects-api.test.mjs 版本/UA 断言 0.5.2；tests/helpers.mjs 工具脚本 mock；新增 tests/chat-tools.test.mjs。
- 测试：`node --test tests/chat-tools.test.mjs` 5/5；相关 5 文件 46 项（修 UA 断言后）；`npm test` **181/181 通过**（约 79s）。未运行 E2E/desktop-smoke/真实模型冒烟/截图。
- 构建（新约定，仅 `--dir`）：输出 tests/.tmp/build-v052/dist（win-unpacked + 启动器 0.5.2.0）；新 win-unpacked 因旧 dist/win-unpacked 的 app.asar 被未知进程占用而放 dist/win-unpacked-0.5.2，启动器进 dist/知鱼 DeepFin.exe（FindTarget 选 win-unpacked* 中最高 FileVersion → 0.5.2）；旧 0.5.1 portable/setup/blockmap/latest.yml/builder-debug.yml 已删；保留 dist/data 与 dist/.deepfin-runtime；旧 dist/win-unpacked 锁定残留 0.5.1。详见 docs/RELEASE_NOTES_v0.5.2.md、docs/DESKTOP.md §22。

---

## v0.5.3 增补索引（完整大纲无损 + 交接卡 + 后台自检 + 手动全量圣经与摘要；2027-01-02）

- 新增（6 份）：
  - [creation/handoff.js.md](structure/creation/handoff.js.md) — 交接卡固定标记/段/列格式、`parseHandoffFields`、`splitChapterResponse`（最后独立标记切分）、`formatHandoffForPrompt`、`isValidHandoff`、`buildPrevChapterContext`（full/handoff/回退全文+warning）。
  - [creation/bibleUpdateFormat.js.md](structure/creation/bibleUpdateFormat.js.md) — 全量圣经固定纯文本协议（`<<<BIBLE_FULL_UPDATE>>>` 7 段固定列）、`parseBibleFullUpdateText`（缺章/缺标记失败、坏行 warning、长度上限）、`BIBLE_FULL_FORMAT_SPEC`。
  - [creation/consistencyQueue.js.md](structure/creation/consistencyQueue.js.md) — `ConsistencyQueue`：同项目单 worker 串行、同章去重、`enqueue/getStatus/waitForIdle`、不 await、失败记 lastError。
  - [tests/v053-upgrade.test.mjs.md](structure/tests/v053-upgrade.test.mjs.md) — 6 用例（230 章大纲无损/前缀稳定；交接卡解析/回退；全量圣经解析器；设置+交接卡生成/失效/回滚；后台自检不阻塞/版本守卫/自检瘦身；全量圣经任务落盘/去重/坏格式不落盘）。
  - [tests/smoke-real-v053.md](structure/tests/smoke-real-v053.md) — `tests/smoke/real-v053.mjs` 真实模型冒烟流程（约 7 次 LLM、隔离数据/随机端口、只读 LLM_*、结果写 tests/.tmp）。
  - [scripts/launcher/DeepFinLauncher.cs.md](structure/scripts/launcher/DeepFinLauncher.cs.md) — 补建启动器文档；0.5.3.0（保留 PORTABLE_EXECUTABLE_DIR、旧内核 --no-sandbox、FindTarget 选最高 FileVersion）。
- 增补既有（21 份）：
  - 后端/配置：creation/context.js（`formatOutlineComplete` 无损大纲、`buildStableVoiceCards`、`formatCurrentChapterPointer`、`buildRecap({omitPreviousText})`）、creation/prompts.js（稳定前缀→边界行→动态区布局、冲突/连续性/交接卡规则、`buildConsistencyMessages` 前后章要点、`BIBLE_FULL_UPDATE_SYSTEM`/`buildBibleFullUpdateMessages`）、creation/chapterService.js（prevContext/recentAnchor 去重、`splitChapterResponse` 切正卡、`_commit` 绑定 version.handoff、手动编辑/回滚清卡、meta/listChapters）、creation/consistencyService.js（版本守卫 stale/applied:false、全文不截断、前后章要点）、creation/autoWriteService.js（后台 enqueue 不 await、去自动圣经/摘要/本地兜底）、creation/bibleService.js（`startFullUpdate`/`_runFullUpdate`、tasks 注入、坏格式不落盘）、app/app.js（ConsistencyQueue 创建注入、BibleService 注入 tasks）、config/defaults.js（autoStoryBible=false、prevChapterContext='full'）、config/settings.js（prevChapterContext 校验 400）、api/routes.creation.js（`POST /story-bible/full-update` 202 taskId）、api/routes.projects.js（`GET /consistency-queue`）。
  - 前端：public/js/pages/settings.js（「写作流程（v0.5.3）」分段/开关即改即存、版本兜底 0.5.3）、public/js/pages/work.js（consistencyQueue 轮询 1.5s、章节行「检查中…」、完成自动刷新、故事圣经抽屉「更新故事圣经与摘要」按钮/进度/错误/刷新）。
  - 测试：tests/helpers.mjs（`mockHandoffCard` 加到 05/08 mock；全量圣经固定格式 mock 与 `bibleFullCalls/lastBibleFullPrompt/bibleFullBadFormat`）、tests/api.test.mjs（health 0.5.3）、tests/projects-api.test.mjs（版本/UA 0.5.3；全自动连写改为队列空闲后自检 2 次、bibleUpdateCalls 0、summary 空；关闭 autoConsistency 不跑无本地兜底）、tests/token-saving.test.mjs（新动态区顺序与边界标记）、tests/v050-voice.test.mjs（口吻卡进稳定前缀、新占位与标签）、tests/ui/real-ui.mjs（设置页 v0.5.3 步骤、慢自检「检查中…」→写回、全量圣经按钮落盘/去重步骤）。
  - 样式：public/styles.app.css（`.chat-quick-caret` 字号 10px→12px，修复 E2E 最小字号检查）。
  - 版本/启动器：root/package.json（0.5.3）。
- 文档同步：CHANGELOG [0.5.3]、docs/RELEASE_NOTES_v0.5.3.md、README、README-user（适用于 v0.5.3，功能索引标题锚点不变）、docs/API.md（v0.5.3 增补：设置/队列/全量更新/章节 API 变化）、docs/FRONTEND.md §24、docs/DEVELOPMENT.md §30、docs/DESKTOP.md §23。
- 测试与验证记录：npm test 187/187（约 85s）；浏览器 E2E、desktop-smoke、真实模型冒烟（`tests/smoke/real-v053.mjs`）结果写在 docs/RELEASE_NOTES_v0.5.3.md 与本索引对应结构文档。