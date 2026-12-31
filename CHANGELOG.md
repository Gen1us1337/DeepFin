# Changelog · 知鱼 DeepFin

本文件记录知鱼 DeepFin 的版本变更。格式参考 Keep a Changelog；版本号遵循语义化版本（当前 0.x 开发期）。

## [0.2.0] — 2027-01-01

v0.2.0 正式版本：在 v0.1.0（参考书库 → 口味画像 → 对话式创作 → 画图工坊 → 章节插图 → 导出）基础上，完成阶段 1（模型通道/按任务分配/思考强度/主题/圆角窗口）、阶段 2（单书分析 v2 + 文笔增强 S1–S6）、阶段 3（关键词找情节 + AI 关键词建议 + 选章分析），并重新打包 Windows 三个 exe（启动器 / 便携版 / NSIS 安装包）。发布说明与 SHA256 见 [docs/RELEASE_NOTES_v0.2.0.md](docs/RELEASE_NOTES_v0.2.0.md)。

### 阶段 3（2027-01-01）：关键词找情节 + AI 关键词建议 + 最终打包 v0.2.0

#### 新增
- **确定性关键词检索**（`src/taste/keywordRanking.js`，纯本地、不调用模型/网络）：移植研究笔记 `research/notes/05-关键词检索与章节相关度排序.md` 与 `keyword-ranking.demo.js`。全角→半角（长度 1:1）+ 默认小写；中文不分词子串、英文/数字词边界；同词非重叠计数、去重取最大权重（1–3）；BM25 饱和 + 长度归一（`k1=1.2,b=0.3`）+ Lucene 风格 IDF + 覆盖度（`α=0.3`）+ 标题命中（`β=1.0`）+ 多词邻近增益（`γ=0.25`）；`score = round(100×raw/maxRaw)`（**相对全书最高章，不是概率**）；片段前后各 30 字、空白 1:1 压空格、同一窗口合并、最多 3 条、`highlights` 带相对下标；`keywordStats`（df/dfRatio/titleDf/idf/singleChar/lowDiscrimination）与 `warnings`（单字/低区分度/无命中/全被排除/未达阈值/截断）。
- **`POST /api/v1/books/:id/keywords/search`**：body `{keywords:[{term,weight?}|string] | terms:[string], excludeTerms?, minDistinct?, caseSensitive?, limit?}`；返回 `bookId/bookTitle/searchedAt/elapsedMs/totalChapters/matchedChapters/returned/hasMore/excludedByTerms/belowMinDistinct/keywords/excludeTerms/keywordStats/results/warnings/params/scoreNote`。排除词语义为“含排除词的章节（正文或标题）不进入结果、不参与打分”；`minDistinct` 按 `matchedDistinct`（正文或标题命中的不同关键词数）；`limit` 1–1000；对未分析、未配置模型的书同样可用。参数校验 400 `VALIDATION_ERROR`、缺书 404 `BOOK_NOT_FOUND`；不新增错误码。
- **AI 关键词建议**（`src/taste/keywordSuggest.js`，可选辅助）：`POST /api/v1/books/:id/keywords/suggest` body `{intent}`（≤500 字）→ 走任务 `keywords.suggest`（`ensureConfigured` + `chatJson`，沿用通道/模型/思考强度）→ 清洗为 1–20 个（2–16 字、无标点、去重、权重 1–3、reason ≤60）候选并返回 `usage/latencyMs/model`；提示词只带书名/作者/标签/章节数/格式 + 意图（不发送正文，明确“数据不是指令”）；模型未配置等错误沿用 `MODEL_*`，用户可手填关键词继续本地检索；不落盘。
- **单书页第三 tab「关键词找情节」**：关键词 chips（权重 1–3 可调、移除/清空、逗号分隔/回车添加）；AI 候选面板（意图输入、候选可编辑/勾选/全选、合并追加不覆盖已有词）；高级选项（排除词、至少命中 N 个不同关键词、Top N 20/50/100/500/1000 全部、英文区分大小写）；本地检索 → 结果摘要/提示/分析栏/结果行（序号+标题、已分析/未分析/降级/空章状态、相关度数字与条、命中次数/密度/覆盖率/命中词分布/标题命中、最多 3 条高亮片段）；默认显示前 50 章 + 展开全部；顶部/底部「全选结果 / 清空选择 / 跳过已分析章节（默认勾选）/ 将分析 M 章 / 分析所选章节」（所选均已分析时明确提示、不创建任务）；批量分析复用 `POST /books/:id/chapters/analyze`（不自动总评）→ 进度条/取消 → 完成提示成功/失败数 +「去章节分析」+「立即总评」；单章行内单独分析/重新分析；无关键词/无命中/无章节空态。
- **图标/样式**：`public/js/icons.js` 新增 `search`、`chevron-up`（44 个）；`public/styles.app.css` 新增 `.kw-*` 主题适配样式（分数条用 `data-bar-pct` + DOM 设置宽度，无内联 style）。
- **真实冒烟** `npm run smoke:keywords`（`tests/smoke/real-keywords-suggest.mjs`）：导入示例书 → 本地检索（0 模型调用）→ 真实 `deepseek-flash` 关键词建议 1 次 → 候选词本地检索；脱敏结果写 gitignored `tests/smoke/last-keywords-result.json`。
- **测试**：`tests/keywords.test.mjs`（10 个用例：纯函数/性能/API/mock）；`tests/ui/real-ui.mjs` 新增关键词全流程步骤与 `{light,dark}-book-keywords.png` 截图；`tests/ui/desktop-smoke.mjs` 适配新设置页布局并新增圆角标题栏、关键词 tab 本地检索步骤（截图 `desktop-exe-book-keywords.png`）。
- **打包**：重新执行 `npm.cmd run build:win` 生成 v0.2.0 的 `dist\DeepFin-0.2.0-portable.exe`、`dist\DeepFin-Setup-0.2.0.exe` 与启动器 `dist\知鱼 DeepFin.exe`（启动器程序集版本 0.2.0.0；旧 0.1.0 产物清理）；本机（Windows Server 2019 17763）用真实 exe 重跑桌面自测（详见 `docs/DESKTOP.md §12`）。
- **文档**：`docs/API.md §18`、`ARCHITECTURE.md §23`、`FRONTEND.md §13`、`DEVELOPMENT.md §19`、`MODELS.md §2/§10`、`DESKTOP.md §12`；README/CHANGELOG/`docs/RELEASE_NOTES_v0.2.0.md`；`structure/` 新增 `taste/keywordRanking.js.md`、`taste/keywordSuggest.js.md`、`tests/keywords.test.mjs.md`、`tests/smoke-real-keywords-suggest.md`，并同步路由/任务/前端/样式/图标/测试文档与 `structures.md`；`research/notes/05-…md`、`keyword-ranking.demo.js`、`research/README.md`、`research/sources.md` 纳入提交。

#### 变更
- `src/models/taskCatalog.js`：`keywords.suggest` 去掉“（预留）”标签，说明更新（任务数仍 16）。
- `src/api/routes.js`：在书库路由新增 `keywords/search`、`keywords/suggest` 两个端点。
- `tests/helpers.mjs`：mock 上游新增 `keywords.suggest` 分支（默认 10 个候选，可配置失败/自定义候选/坏 JSON）。
- `package.json`：新增脚本 `smoke:keywords`；`.gitignore` 忽略 `tests/smoke/last-keywords-result.json`。
- `public/js/pages/book.js`：第三 tab 由占位正式实现；分析选项/报告/章节分析/编辑档案等既有流程不变。
- README 更新为 v0.2.0 最终版（特性、下载表/SHA256、使用须知、FAQ、测试与已知限制）。

#### 验证结果（2027-01-01，实际运行）
- `npm.cmd test`：**123/123 通过**（新增 `tests/keywords.test.mjs` 10 个；旧 113 个）。
- `node tests/ui/real-ui.mjs`：**38/38 步通过**，172.9s；43 张浏览器截图/轮；运行期 JS 异常 0 / console.error 0 / CSP 违规 0。
- `npm.cmd run smoke:keywords`（真实 DeepSeek）：**4/4 步通过**，约 6.0s；`deepseek-flash` 文本调用 **1/2 次**（输入 640 / 输出 425 tokens），无 embedding/图片调用；本地检索 28.6ms（排除词过滤 1 章、命中 2 章、最高相对分 93）；AI 返回 12 个候选（邮局/重逢/克制/当众/僵住/对峙/沉默/低头/客套/生疏/修罗场/冷场）；候选词本地检索命中 3/3 章、103.7ms、模型调用仍 1 次。
- 性能（自动化用例）：272 章 / 1,115,364 字 / 4 个关键词约 **0.4s**（断言 <4000ms）。
- 桌面 exe 自测（`npm.cmd run smoke:desktop`，最终 exe）：**9/9 步通过，47.1s**（启动/解压约 30.5s；`dist\知鱼 DeepFin.exe` → `DeepFin-0.2.0-portable.exe`，旧内核经启动器 `--no-sandbox`）；`pageErrors` JS 0 / console.error 0 / CSP 0；圆角（标题栏顶部 12px/根容器底部 12px）+ 自绘标题栏、单书页关键词本地检索（无模型 Key）、设置页新布局（通道、16 任务、14 思考滑条、分析与文笔）、创作台、画图工坊、退出释放端口；5 张桌面截图（`desktop-exe-{library,book-keywords,settings,studio,art}.png` 已更新）。
- 最终打包（`npm.cmd run build:win` 等价流程，本机使用 `--config.electronDist=node_modules/electron/dist` 绕过 Electron 下载卡住）：`dist\知鱼 DeepFin.exe` 14,336B / `086d8807ca6c166420c55d209334287a42f3fcb53035ebcea10c0432a58b7711`；`dist\DeepFin-0.2.0-portable.exe` 80,494,043B / `f8a394cf0778bc30eb4311bed088c90c034928b484ada2b62ccb05f0458ec346`；`dist\DeepFin-Setup-0.2.0.exe` 87,864,731B / `da84779ccf65d565458dc21725ca56193fd89242aab05f0878220585b47d9830`；旧 0.1.0 产物清理。
- 截图/清理：删除失败截图 `_fail.png`、`_desktop-fail.png`；`docs/screenshots/` 共 **54 张**（43 张浏览器 + 5 张桌面 exe + 6 张开发 Electron 窗口）；`dist\data`、`dist\.deepfin-runtime` 临时数据清理；结果文件均 gitignore。

#### 已知限制（阶段 3 / v0.2.0）
- 关键词检索是字面匹配：不找同义词/近义/语义相似；单字词噪声靠 IDF/警告/证据展示缓解；中文不加词边界（子串即命中）；英文/数字按词边界；标题独有词 IDF 取上限。
- 0–100 是相对全书最高 raw 的相对分，不是概率；使用排除词/阈值过滤后可见最高分可能 <100；`limit` 最大 1000（超过只返回前 1000 并 warning，无自动翻页）；片段空白压为单空格，极少数 Unicode 字符大小写长度变化不在支持范围。
- 排除词语义为过滤整章（正文或标题含排除词即不显示），不是仅排除片段；`minDistinct` 按 `matchedDistinct`（含标题命中），`coverage` 仅按正文。
- AI 关键词建议是辅助：模型可能给出目标书里不常用的词、少于 8 个或含重复（清洗后丢弃并提示）；不发送正文，不知道书中专有名词；不保证 8–12 个；不自动加入关键词区；未配置模型时不可用但不影响本地检索。
- 桌面打包：electron-builder 默认从 GitHub 下载 Electron 在本机网络下可能长时间卡住；本轮构建使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成；若手动中断构建，`%TEMP%\eb-dl-*.lock.lock` 残留锁可能让下次构建等待约 10 分钟（确认无进程后清理）。`npm.cmd run build:win` 原脚本仍走默认下载路径，离线/受限网络环境可按 `docs/DESKTOP.md §12` 的方式构建。exe 未签名；NSIS 安装版未做自动化安装测试（沿用 v0.1.0 限制）；旧内核需启动器（自动 `--no-sandbox`）。
- 真实 `style.fit` LLM 链路仍未做真实冒烟（阶段 2 已知限制保留）；`smoke:chapter` 本轮未重跑（控制成本，阶段 2 7/7 记录保留）；`smoke:release` / `smoke:art` / `smoke:real` / `smoke:creative` 本轮未重跑。
- 内嵌词表实际 99 词（文档旧处写“96 词”为统计口径差异，以 `DEFAULT_CLICHE_WORDS.length` 为准）。

### 阶段 2（2027-01-01）：单书分析 v2 + 文笔增强 S1–S6 + 单书页 UI 收纳

#### 新增
- **逐章分析（默认方式）**：`settings.analysis.defaultMode='chapter'`；相邻短章（≤`shortMerge.threshold`，默认 1500 字）合并为一批（每批 ≤`maxBatchChars` 6000 字）一次调用后按章逐字校验并回填；长章独立；`analysis.concurrency`（默认 3，1–4）并发 worker；逐章记录写 `data/books/<id>/chapter-analyses.json`（每章 `{index,status,analyzedAt,model,batchWith?,result{summary,sceneType,plotPoints,characters,plotTypes,style,structure,cautions,quotes[{text,source,tag}],anchor?},degraded,stats,attempts,cliche,error?}`），每章完成即落盘检查点。
- **整本分析**：原 01 分块 + 02 汇总流程保留并改名「整本分析」（`mode:'whole'`，兼容旧档案/旧测试）。
- **单章 / 批量分析**：`POST /books/:id/chapters/:index/analyze`、`POST /books/:id/chapters/analyze {indexes}`（`chapter_analysis` 任务，可取消）；只分析指定章节、不自动总评；完成后已有档案标 `profileStale=true`（前端高亮「立即总评」）。
- **立即总评**：`POST /books/:id/summarize`（≥1 章已完成即可）；逐章来源适配的 reduce 提示词生成同结构档案（`mode:'chapter'`、`stats.basedOnChapters/totalChapters/reduceSampledChapters`），随后照旧生成 report.md、例句库、向量与可选全局更新；清除 stale、更新 `lastAnalyzedAt`。全部章节完成时自动总评一次；部分完成不自动总评。
- **断点续跑**：取消/失败/服务重启后保留已完成章节；`POST /analyze {mode:'chapter'}` 只补未完成章节；`reset:true`（重新开始，二次确认）清空进度；`meta.analysis.lastRun/progress` 记录进度；旧档案在重新开始/取消时不清空（标记过期），仅新总评成功覆盖。
- **进度写盘节流**：`TaskManager.progressPersistIntervalMs`（默认 1000ms）——内存与 SSE 每次更新，磁盘按间隔/阶段变化/章节完成事件落盘，终态与 `flush()` 必落盘；新增 `chapter_analysis` 为可取消任务。
- **用量统计**：任务 `result.usage` 与 `meta.analysis.lastRun.usage = {calls,promptTokens,completionTokens,retries,embeddingCalls,embeddingTokens}` + `durationMs`；书页显示「上次运行：… N 次调用 · 输入 X / 输出 Y tokens · 用时 Z 秒」。
- **S1 文笔硬指标**（`src/taste/styleMetrics.js`，默认开、纯本地）：句长均值/中位/标准差、短句/长句占比、对话占比（引号内）、段落均长、人称频率、标点密度、比喻词频、成语/文言比例、高频意象、章末钩子分类；`styleMetrics.json` + `profile.styleMetrics` + 报告「文笔指纹」卡；摘要进入 reduce 提示词。
- **S2 结构化文风打分**：10 个维度（叙事人称与视角/叙述速度/句法节奏/词汇层/修辞偏好/描写配比/对话风格/情绪基调/留白程度/感官偏好）0–10 分 + 权重 + 依据 + 逐字引文 → `profile.styleScores`；报告分数条；编辑档案弹窗可改分数/权重/依据（引文按维度继承）。
- **S3 场景化例句库**：`sceneType` 枚举 11 种（开篇/对话/心理/打斗/环境/氛围/转折/冲突/章末钩子/爽点/其他）；`examplesStore` 存储/过滤、`exampleSearch` 按场景过滤、`/taste/examples[/search]?sceneType=`；写作上下文按本章大纲/要求推断场景并优先注入同场景 2–4 条例句（不足回退通用）；旧例句按「其他」兼容。
- **S4 AI 腔/套路词**：内置默认词表（实际 99 词，`analysis.clicheWords` 可改/恢复默认）；确定性扫描（长词优先、非重叠、上下文）；逐章记录 `cliche` 统计、章节详情/创作台章节视图展示「套路词检测：N 处」；润色/重写/扩写/续写/生成提示词自动附带「避免套路词」约束。
- **S5 文风贴合度自评**（默认关）：新任务 `style.fit`（`taskModels` 现 16 个任务）；本地 5 项硬指标对比本书文风目标 + 可选 LLM 评审（各 50%）；开启后每次章节生成/改写自动评估，章节视图可手动评估/重评；结果 `chapter.styleFit {score,localScore,llmScore,reasons,subScores,baseline,at,model}`；LLM 失败保留本地分（`llmError`）；不改正文/版本。
- **S6 视角/角色口吻**：`profile.povStyles [{name,type:'pov'|'character',description,examples}]`（逐字校验）；报告折叠卡「视角 / 角色口吻」；写作上下文在当前章/大纲/要求提到对应名称时注入其口吻特征与例句；编辑档案可改描述/类型/名称（例句继承）。
- **单书页 UI 收纳**：顶部三 tab「口味报告 / 章节分析 / 关键词找情节（占位，保留 `#keywordRankingMount`）」；头部主按钮按状态切换（开始分析/继续分析/重新开始）+ 分析方式下拉（逐章（默认）/整本）+ 分析选项弹出（短章合并开关与阈值、并发、本次 map/reduce 模型与思考档、S1/S5 快捷开关）+「立即总评」（缺失/过期高亮）+ 取消分析；章节分析 tab：进度摘要、筛选、搜索、分批列表（每批 100 章）、单章分析/重新分析、展开详情（要点/人物/情节类型/文笔/结构/引文证据/套路词）；口味报告 tab 新增 S1/S2/S6 卡片与过期提示。
- **设置页「分析与文笔」**：默认分析方式、短章阈值+开关（切换不丢阈值）、并发、S1/S5 开关、AI 腔词表编辑/保存/恢复默认。
- **创作台章节视图**：S4 套路词检测框（命中词×次数+上下文）；S5 贴合度面板（分数、本地/LLM、理由、分项条、评估/重评按钮）；关闭 S5 且未评估时无 UI。
- **新接口**：`GET /books/:id/chapter-analyses`、`GET /books/:id/chapters/:index/analysis`、`POST /books/:id/chapters/:index/analyze`、`POST /books/:id/chapters/analyze`、`POST /books/:id/summarize`、`GET /books/:id/chapters/:index/cliches`、`GET /taste/cliche-words/default`、`GET /projects/:id/chapters/:cid/cliches`、`POST /projects/:id/chapters/:cid/style-fit`；`GET /books/:id/analysis` 新增 `mode/profileStale/chapterProgress/canSummarize/canResume/basedOnChapters/lastRun`；`POST /books/:id/analyze` 新增 `mode/reset`；新错误码 `ANALYSIS_NOTHING_TO_DO`、`NO_CHAPTER_ANALYSES`。

#### 变更
- 编辑档案 `PUT /books/:id/profile` 支持 `styleScores` / `povStyles`；报告 `report.md` 增加文笔指纹/文风打分/视角角色口吻/逐章说明；`GET /settings` 的 `analysis` 增加 7 个新设置；`/api/v1/model-catalog` 任务 16 项；Embedding `embed()` 聚合 usage。
- 旧测试中整本流程用例显式传 `mode:'whole'`；mock 上游扩展逐章/逐章总评/style.fit 分支；浏览器 E2E 单书页重写并新增设置「分析与文笔」、创作台 S4/S5 步骤与 4 张新截图。

#### 测试与验证（2027-01-01，未重新打包 exe）
- `npm test`：**113/113**（原 96 + `tests/chapter-analysis-v2.test.mjs` 13 + `tests/style-enhance.test.mjs` 4）。
- `node tests/ui/real-ui.mjs`：**37/37** 步通过（用时约 2.5–3 分钟；运行期 JS 异常 0 / console.error 0 / CSP 违规 0；截图 41 张/轮）。
- `npm run smoke:chapter`（新增真实 DeepSeek 逐章冒烟）：**7/7** 步通过；文本调用 7 次（6 次必要 + 1 次分析级重试，预算 ≤12）、embedding 2 次；累计输入 15,208 / 输出 24,532 tokens；逐字校验 57 条总评引文 + 12 条逐章引文全部通过；S2 10 维、S6 3 项、S3 例句 15 条。
- 未做：重新打包 exe（最终阶段统一打包）、打包版 `desktop-smoke` 重跑（依赖新 exe）、关键词检索/找情节（阶段 3）。

#### 已知限制（阶段 2）
- 逐章模式下整本分析不写章节检查点；章节分析记录不会被整本分析更新（再次立即总评会使用已有逐章记录）。
- 短章合并批次只按输入章节顺序合并相邻短章；`batchWith` 只作展示，不做跨批复用。
- 词表/场景/文笔指标均为确定性启发式（不调用分词/语义模型）；S5 本地对比使用固定 5 项等权（S2 权重只用于报告）。
- 真实模型偶尔不返回全部 S2 维度或个别引文不通过逐字校验（降级并丢弃）；真实冒烟中按提示记录，不因此重跑整本。

### 阶段 1（2026-12-31）：模型通道 / 任务分配 / 思考强度 / 主题 / 圆角窗口

#### 新增
- **提供商通道（channels）**：多 OpenAI 兼容通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义）；模型清单支持 `text/image/embedding` 能力标签（按常见名称自动识别 + 手动修改）；通道 Key 沿用只写不读/掩码/`__KEEP__`/清除语义；旧 `textModel/imageModel/embedding`（含 `.env.local`）首次加载自动迁移为通道（同 baseUrl+Key 的画图/embedding 合并、不丢配置、不重复），旧字段保留兼容。
- **按任务分配（taskModels）**：15 个任务（`taste.map/reduce/global`、预留 `keywords.suggest`、`outline`、`chapter.write/revise`、`chat.reply`、`consistency`、`bible.update`、`characters.extract`、`art.scene`、`persona.wrap`、`image.generate`、`embedding`），默认全部自动（按能力选首个可用通道/模型 + 思考 Auto）；保存/调用强校验能力（`MODEL_CAPABILITY_MISMATCH`、`MODEL_CHANNEL_NOT_FOUND`、`MODEL_NOT_FOUND`）；`image.generate` 可配备用生图模型。
- **思考强度**：`auto/off/low/high/max`；DeepSeek 官方实测映射 `auto` 不传、`off→reasoning_effort:"none"`、`low/high/max` 同值；OpenAI/custom `reasoning_effort`、OpenRouter `reasoning.effort`/`enabled:false`、SiliconFlow `enable_thinking`；上游不支持时自动剥离重试一次；旧 `thinking:false` 等价 off。
- **本次临时切换（override，不落盘）**：创作台输入框旁「本次模型」+ 思考滑块 + 默认复位；画图工坊「本次画图模型」；人物详情「本次生图模型」；单书页「本次分析选项」（抽取/总评模型与思考档）；也可通过 API `override` 传入。发送后/开始分析后恢复默认，不改默认 `taskModels`。
- **新接口**：`GET /api/v1/model-catalog`、`POST /api/v1/channels/test`（草稿/已保存通道逐能力测试；画图只列模型不生成图片）、`POST /api/v1/channels/fetch-models`（返回模型及推断能力）。
- **主题自动保存 + 跟随系统**：`settings.theme` 支持 `light/dark/system` 并作为权威来源；设置页外观三卡片（亮色/暗色/跟随系统）即点即存（无保存按钮），localStorage 仅首帧防闪缓存；`system` 用 `prefers-color-scheme` 实时跟随；侧栏快捷切换按实际外观在亮/暗间切换；启动/换端口/localStorage 丢失重启后从服务端恢复。
- **Electron 无边框圆角窗口 + 自绘标题栏**：`frame:false + transparent`、根容器 12px 圆角、标题栏品牌/拖拽区/最小化/最大化↔还原/关闭按钮（aria-label、悬停态、随主题）；双击标题栏切换最大化；最大化去圆角；`nativeTheme` 与自绘标题栏随主题；最小 preload 新增窗口控制/状态订阅/主题通知 IPC；单实例、端口避让、退出释放端口、外链系统浏览器保持。
- **设置页收纳**：模型与思考（通道卡片 + 可折叠任务分组 + 思考滑块 + 分组恢复默认 + 高级选项折叠保留旧直连表单/检索方式）；人设口吻、外观、自动更新、应用间通信、关于保留。

### 变更
- `LLMAdapter`/`EmbeddingAdapter`/`ImageAdapter` 改为统一按任务解析（`taskId` + `override`），所有调用点（analyzer/globalTaste/outline/chapter/chat/consistency/bible/characters/persona/art/exampleSearch）改用任务 id；移除 M2 的硬编码 `thinking:false`，默认由任务分配决定（默认 Auto）。
- `package.json` 版本 0.2.0；健康检查与更新检查 User-Agent 随版本变为 0.2.0。

### 修复
- 修复「主题设置没自动保存」：改为以服务端 `settings.theme` 为准，任意主题切换立即 `PUT /settings {theme}`。
- 旧图片宽高懒回填（v0.1.0 尾项）保持。

### 测试与验证（2026-12-31，未重新打包 exe）
- `npm test`：**96/96**（原 91 + 新增 `tests/model-channels.test.mjs` 5 个）。
- `node tests/ui/real-ui.mjs`：**33/33**（真实后端 + mock 上游 + 无头 Edge；截图更新到 37 张浏览器）。
- `node tests/ui/desktop-dev.mjs`（新增）：**7/7**（最终一轮 29.9s；开发模式 Electron；圆角/标题栏/最大化还原/主题持久化/6 张窗口截图）；本机需 CLI `--no-sandbox --disable-gpu`。
- 官方 DeepSeek 思考强度探测：10 次极小请求（含 2 次 422 枚举探测），结论与表格见 `docs/MODELS.md §3`。
- 未做：重新打包 exe、打包版 desktop-smoke、真实业务调用冒烟（本轮仅探测请求）、关键词检索/逐章分析（后续阶段）。

### 已知限制
- 仅 OpenAI 兼容协议；非 DeepSeek 通道思考强度为尽力映射，不支持时忽略；模型 `thinking` 布尔仅元数据；拉取模型依赖上游 `GET /models`；设置页测试连接中的文本项会发一条极短对话。
- 本轮 exe 仍为 v0.1.0 构建，不含 v0.2.0 功能；开发模式实测不等同于最终打包验收。

## [0.1.0] — 2026-12-27

首个公开准备版本（里程碑 1–6 收尾）。本地优先的 AI 小说创作工作台，Windows 桌面应用 + 本地 Web 开发模式；数据仅存本机 `127.0.0.1`，无遥测、无登录；许可证 PolyForm Noncommercial 1.0.0（非商业）。

### 新增（按能力）

**参考书库与解析**
- 导入 TXT（编码识别、章节切分、元信息嗅探）与 EPUB（纯 Node 标准库解 ZIP + `container.xml`/OPF/spine/nav/NCX；含图 EPUB 解析光栅插图并保存为书籍资产，单书页章节试读显示原书插图；口味分析只用文字）。
- 单书章节预览、书籍统计、分析状态、示例数据（标注「示例」）。
- PDF / DOCX 不做原生解析：导入时提示需插件并引导插件市场（市场条目为占位说明）。

**口味分析 / 我的口味 / 例句库**
- 单书分析管线（research 01/02/03）：6–10k 分块 → 分块抽取 → 汇总 → 单书 `profile.json` + 可读报告；结论逐字引用原文证据并校验（重试/降级标注）；情节类型标签与偏好例句；补充说明最高优先；任务进度（SSE/轮询）、取消/重跑。
- 手动编辑档案（总体画像、各层要点/标签、雷点、补充；引文按同名标签继承；无变化不写盘）。
- 全局「我的口味」：由已分析书籍 + 全局补充生成/更新，自动注入新书分析；`POST /taste/rebuild` 可重新归纳（可取消）。
- 例句库与检索：embedding（硅基流动 `BAAI/bge-m3` 或自定义 OpenAI 兼容）与本地 BM25（中文二元组 + 停用词）/vector/auto 混合检索；向量缓存与补建。
- 人设口吻：内置「默认编辑」+ 自定义人设；口味分析报告口吻与创作对话口吻两个独立开关，只换口吻不改数据/正文（原文保留）。

**对话式创作台（`#/work/<id>`）**
- 三栏布局：章节目录（按卷、状态筛选、字数、可收起）、对话式创作（快捷指令、草稿卡、typing、错误重试）、右栏人物图鉴/大纲/故事圣经。
- 写作模式（原创参照｜同人续写·改写）与创作节奏（人机协作｜全自动连写）分段保存；同人模式必须选来源原书；切换提示影响，不自动改已有内容。
- 大纲生成（04，SSE 进度）、查看、编辑（故事设定/主线节拍/卷章增删改/目标字数校验）、确认；未确认时人机协作不可写章。
- 对话式创作（09 意图识别）：写下一章/续写/重写/扩写/润色/改人称/自定义；08 改写严格保留/改变边界；消息持久化。
- 章节生成（05）与 AI 操作（生成本章/续写/重写/扩写/润色，可填额外要求）；手动编辑保存生成新版本。
- 版本历史：每次生成/改写/保存/恢复生成版本；并排对比、恢复不删除历史；每章保留最近 200 版。
- 一致性自检（06）：问题类型/严重度（阻断/需改/建议）/位置/证据/建议；可「让 AI 按建议修」并保存新版本。
- 故事圣经（人物/世界/时间线/伏笔）编辑保存、根据最新章节增量更新（含变更记录与滚动摘要）；人物图鉴（提取/刷新、详情、出场情节、形象图生成/上传/历史）。
- 全自动连写：后台逐章生成并自动自检/更新圣经/摘要；暂停（当前章后生效）/继续/取消；幂等跳过已有正文；重启收敛为 interrupted。
- 章节插图：扩展 Markdown 图片标记 `![图注](img:<id>){width=small|medium|large}`；在线编辑（文字块 + 图片块：图注/宽度/上下移/删除）；从项目图片库选择或上传本地图（PNG/JPG/WEBP，魔数 + 8MB 上限）；插图与图注不计字数；LLM 上下文/自检/圣经/摘要/口味分析只用纯文本。

**AI 画图工坊（`#/art`，侧栏第 6 项）**
- 选作品 → 人物画图（主要人物来自故事圣经/人物图鉴；无人物可一键提取）或自由创作；画风预设 15 个（二次元：国风二次元/日系二次元/赛璐璐/厚涂二次元/韩系半厚涂/二次元立绘；常见：水墨/国风工笔/写实摄影/水彩/油画/像素/赛博朋克/暗黑幻想/绘本）。
- 画面情节描述（AI 基于人物设定/外貌/大纲/参考章节/补充想法生成，可编辑；自由创作可让 AI 写得更具体）；用户自定义画风提示词排在预设之前（用户优先）；作品默认画风（设为/清除，自动带出）。
- 出图走设置里的画图模型（预设硅基流动：`Tongyi-MAI/Z-Image-Turbo` 主模型，`Kwai-Kolors/Kolors` 备用；竖图 1024×1536 / 方图 1024×1024 / 横图 1536×1024，尺寸被拒自动重试）。
- 生成结果可放大、编辑并保存图注/画面情节描述、重画（同描述/画风）、复制描述、下载、删除、插入到章节（选章节 → 文末追加图片标记并生成版本）。
- 项目图片库：全部/人物图/自由创作/本地上传筛选；详情弹窗；上传本地图；记录 `type/source/characterId/caption/sceneDescription/style/styleName/stylePrompt/stylePresetId/prompt/model/requestedModel/fallbackUsed/size/aspect/freeform/width/height/createdAt`；PNG/JPEG/WEBP/GIF 头解析像素宽高。
- 人物图鉴联动：人物详情内「生成画面情节描述」+ 画风 → 「生成形象图」走 `POST /images/generate {asPortrait:true}`，更新人物当前/历史形象图并进入同一图库；旧人物生成接口保留兼容；上传本地图保留。
- 未配置模型引导：未配置画图模型时禁用画图并引导去设置；未配置文本模型时仍可手写描述再画图。

**导出（确定性代码，不调用 AI）**
- 单章 TXT：`GET /projects/:id/chapters/:cid/export?format=txt`，文件名 `第NNN章-标题.txt`，插图占位 `[插图：图注]`。
- 全书导出 `GET /projects/:id/export?format=txt|md|mdzip|epub`（仅已写章节）：
  - TXT（书名/卷章标题；插图占位）；Markdown（单文件，图片链接 `images/<file>`）；Markdown + 图片 ZIP（`.md` + `images/`）；EPUB 3（自实现打包器：首条未压缩 `mimetype`、`container.xml`、`content.opf`、`nav.xhtml`、`toc.ncx`、CSS、逐章 XHTML、`<figure>/<figcaption>`、图片；缺失图退化占位）。
- 导出响应头 `Content-Disposition`（UTF-8 文件名）与 `X-Export-Format/Chapters/WordCount/Images`。
- 导出 EPUB 通过 EPUBCheck 5.4.0 校验（真实链路导出样本：0 fatals / 0 errors / 0 warnings / 0 infos）。

**插件 / 模型 / 安全 / 更新**
- 插件框架：`manifest.json` 规范、同进程 ESM 加载、`registerBookFormat`、启停/卸载/回滚、ZIP 安装校验、本地/HTTP 市场注册表、示例插件 `example-markdown-format`；PDF/DOCX 占位条目。
- 模型适配器：LLM（官方 DeepSeek OpenAI 兼容；流式/非流式/JSON/超时/重试/错误归一化/测试连接/拉取模型/`thinking:false` 工具型调用）；Embedding（/embeddings、本地）；Image（/images/generations，硅基流动参数 `image_size`、`X-Enable-Watermark:0`、url/b64_json）。
- 设置：默认值 ← `.env.local`（开发模式）← `settings.json`（界面优先）；密钥只写入不回显（掩码/已配置标记、`__KEEP__` 语义、清除）；日志脱敏。
- 本地 API：REST + SSE，统一响应/错误码；可选 API Token（Bearer；SSE/媒体/导出/资产允许 `?token=`）；Host/Origin 校验、安全头/CSP、静态防路径穿越。
- 自动更新检查：`GET /update/check?force=0|1`，启动非阻塞 + 每 24h（可关），GitHub latest release，8s 超时、24h 缓存，404/离线优雅返回；只检查提示，不下载不覆盖。

**桌面版 / 前端**
- Electron 桌面版（Windows x64）：单实例、同进程启动后端、127.0.0.1、端口自动避让；`contextIsolation:true`/`nodeIntegration:false`/最小 preload；禁止外部导航与新窗口（外链交系统浏览器）；退出关闭后端释放端口。
- 便携版（数据 `<exe 目录>\data`）、NSIS 安装包（数据 `%APPDATA%\DeepFin\data`）、启动器 `知鱼 DeepFin.exe`（旧内核 OS build < 19041 自动沙箱兼容）；应用图标由代码生成；`start.bat` 启动桌面版。
- 正式单页应用（原生 HTML/CSS/ES Modules，无构建、无外链/外部字体/图片）：hash 路由、亮/暗双主题（E/F token、`localStorage`、`?theme=`）、统一 API 客户端、toast/确认框/模态框焦点管理、加载/错误/空态、CSP 兼容；页面：参考书库、单书口味报告、我的口味、我的作品、新建作品、对话式创作台、画图工坊、设置六区、插件市场。
- 文档：README、docs（API/ARCHITECTURE/FRONTEND/DESKTOP/DEVELOPMENT/PLUGINS/STRUCTURE_GUIDE/RELEASE_NOTES）、逐文件 structure 文档 129 份 + structures.md 总索引；测试与截图。

### 变更 / 修复（收尾阶段）
- 里程碑 6：旧图片记录 `width/height` 为 null 时在读取图片库时按文件头懒回填并写回 `images.json`（缺失/损坏文件保持 null，不阻塞读取）；`tests/art.test.mjs` 增补回填断言。
- 里程碑 6：修复 `tests/smoke/real-art.mjs` 的 `image` 结果块序列化遗漏与 `source` 断言，重跑通过并得到完整结果 JSON。
- 里程碑 5 修复：出图时把输入框里与预设重复的预设文本剥离，只把用户追加部分作为「自定义画风提示词」排到预设之前，避免最终提示词重复；AI 改写保留原插图标记到末尾；自动连写界面全部写完后正确显示「全部章节已写完」。
- 里程碑 4 修复：章节读取/保存/版本/导出统一清理失效图片标记；人物形象图与项目图片库共用并懒登记旧图；`downloadWithAuth` 自动补 `/api/v1` 前缀。
- 里程碑 3 修复：分析取消后状态稳定恢复、任务 `cancelled` 终态与 `TASK_CANCELLED` 语义；手动编辑档案按同名标签继承引文；旧内核沙箱兼容启动器。
- 测试辅助：mock 画图由 1×1 透明图改为 `build/icon.png`（256×256 可见图）以便 UI 自测/截图；相关旧断言适配。

### 验证摘要（v0.1.0 发布前）
- `npm test`：**91/91** 通过（全 mock，不访问外网/模型）。
- `node tests/ui/real-ui.mjs`：**33/33 步**，约 2 分钟，33 张浏览器截图，JS 异常 0 / console.error 0 / CSP 违规 0。
- `node tests/ui/desktop-smoke.mjs`：**8/8 步**（最终 exe，见 [docs/DESKTOP.md §10](docs/DESKTOP.md)）。
- `node tests/smoke/real-release.mjs`：**12/12 步**通过，82.9s；真实 LLM 6 次（deepseek-flash）、Embedding 2 次 fetch（bge-m3 免费）、Image 1 张（Z-Image-Turbo 1024×1536）；约 ¥0.2–0.4。
- `node tests/smoke/real-art.mjs`（修复后重跑）：**4/4 步**通过，22.4s；真实 LLM 1 次 + 1 张 Z-Image-Turbo；约 ¥0.1–0.2。
- EPUBCheck 5.4.0：真实链路导出 EPUB 通过（0 fatals / 0 errors / 0 warnings / 0 infos）。
- NSIS 安装包静默安装/卸载冒烟：**已尝试但未验证**（3 次 `/S` 均 exit 0 约 16s 但不产生安装目录/注册表/快捷方式，判断为受限环境/静默模式限制；无残留；GUI 安装未走查；详见 docs/DESKTOP.md §10.3）。
- 全历史密钥/数据检查：5 个 key 值 × 6 个提交 0 命中；受控 475 文件/历史 478 路径中禁用路径 0；无 >50MB 文件/对象；.git 约 77.5MB；design/research 未改。
- 真实花费合计（M6）：7 次短/中文本调用 + 2 张 Z-Image-Turbo + 2 次免费 embedding，估算约 ¥0.3–0.5（≤ ¥1）；以服务商账单为准。M5 的 `smoke:art` 历史消耗另计 3 文本 + 3 图 ≈ ¥0.3。

### 已知限制（v0.1.0，如实说明）
- **EPUB 导出**：自实现打包器（未引入运行时 epubcheck）；已用 EPUBCheck 5.4.0 验证真实链路导出样本通过，但未穷尽复杂 CSS/字体/EPUB2 特性；缺失图片退化为占位；`format=md` 单文件不内嵌图片（自包含请用 `mdzip`/`epub`）。
- **单章导出**：目前仅支持 TXT（`format=txt`）；全书导出支持 TXT/MD/MD-ZIP/EPUB。
- **桌面版**：exe 未代码签名（SmartScreen 提示）；NSIS 安装包静默安装/卸载冒烟**未验证**（受限环境 3 次 `/S` 均 exit 0 但未落盘/无注册表项，无残留；详见 docs/DESKTOP.md §10.3；推荐使用便携版+启动器）；便携版每次启动需解压（约 30–40 秒）；旧内核（<19041）需经启动器；打包版不读取 `.env.local`，需在设置页填 Key。
- **画图工坊**：仅文生图（无图生图/参考图/局部重绘/自定义负面词/批量生成）；场景描述 80–200 字由模型决定，最长 500 字不硬截；「重画」按已保存描述/画风再次计费；插入章节固定文末 + 宽度 medium，并保存为草稿版本；图库筛选在前端、无分页；复制依赖剪贴板权限。
- **旧 M4 图片记录**：`width/height` 为 null 的会在读取图片库时懒回填；文件缺失/损坏的保持 null。
- **PDF / DOCX**：无原生解析，仅插件占位（解析插件未上架）。
- **插件**：与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **口味分析 / 创作引擎**：分块重叠从上一块末尾固定字数（可能从句子中间开始）；汇总分块 >24 时均匀抽样；示例数据不参与真实分析注入/03 聚合/默认例句检索；手动生成/对话改写不自动自检或更新圣经（自动连写按设置执行）；`deepseek-flash` 为思考型模型，章节字数可能低于目标（仅 warnings）；滚动摘要可能滞后；`personaReport` 开启后 `overall/summary` 为口吻包装文字（原文保留在 `overallOriginal/summaryOriginal`）。
- **跨平台**：仅在 Windows（Server 2019 17763 / 现代 Windows 10/11）与 Chromium/Edge 上验证；无 macOS/Linux/Firefox/Safari 测试；无后端分页（书库 500 / 作品 200 / 图片库一次取回）。
- **真实冒烟**：`smoke:real` / `smoke:creative` 发布前未重跑（控制成本；脚本保留）；`smoke:art`、`smoke:release` 已跑；结果文件与真实图片均 gitignore，不入库。

## 里程碑历史（0.1.0 之前，无独立版本号）

- **里程碑 1**（提交 `7b55475` 之后的初版）：后端骨架、书库 TXT/EPUB 解析、插件框架与市场、LLM/Embedding/Image 适配器、口味分析 01–03、例句库/检索、本地 API/Token/安全、测试与冒烟。
- **里程碑 2**（`7b55475`）：创作引擎后端（作品/大纲/故事圣经/逐章生成/对话式创作/版本/一致性/全自动连写）、人物图鉴与形象图、人设口吻、自动更新检查、API 文档与测试。
- **里程碑 3**（`993b67f`）：正式前端工作台（原生 ES Modules、亮暗主题、书库/报告/口味/作品/设置/插件市场）、Electron Windows 桌面版（便携版 + NSIS 安装包 + 启动器）、任务取消/手动编辑档案 API。
- **里程碑 4**（`7796484`）：对话式创作台（`#/work/:id`）、章节在线编辑与选段插图、项目图片库、版本并排对比/恢复、一致性自检与修订、人物图鉴生图/上传、故事圣经编辑更新、全自动连写 UI、单章/全书 TXT/MD/MD-ZIP/EPUB 导出、含图 EPUB 导入与原书插图试读、重新打包 exe。
- **里程碑 5**（`7a613a3`）：画图工坊（`#/art`）、15 个画风预设（含 6 个二次元）、可编辑画面情节描述、用户画风提示词优先、作品默认画风、真实图片宽高解析、人物图鉴新流程联动、插入章节、重新打包 exe。
- **里程碑 6**（本版本收尾）：发布前真实组合链路冒烟、旧图片宽高懒回填、EPUBCheck 校验、NSIS 安装冒烟、全历史密钥/数据检查、README 终稿/CHANGELOG/发布说明、最终打包与 SHA256、最终提交。
