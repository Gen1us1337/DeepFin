# public/js/pages/book.js

## 职责
单书口味报告页（`#/book/<id>`）：书信息头（封面/书名/作者/字数/章数/上次分析时间/状态徽标）、操作区（开始分析 / 重新分析 / 取消分析 / 补充说明 / 编辑档案 / 按这个口味开始写 →）、分析进度卡（阶段步骤 `.an-steps`、进度条百分比、取消/重试；SSE 优先 + 轮询接管）、结果提示 `.outcome-card`、「已手动修改」提示和原文/口吻版切换（`personaReport`）、总体画像（一句话 + 关键词 chips + 补充说明生效提示）、四维卡（文风 / 结构 / 内容 / 雷点；标签 + 要点 + `<details class="ev">` 原文证据，含引文与章节出处）、原文例句（带复制按钮）、侧栏（我的补充说明、口味关键词、原书章节预览：章节标题/字数，展开懒加载正文前段，超过 900 字截断并提示）、章节加载/报告缺失/报告读取失败等状态、无档案空状态与模型未配置引导卡。手动编辑弹窗 `openProfileEditor`：编辑总体画像、各层标签+要点、雷点（强/弱）、补充说明；新增/删除条目（引文随条目回传；新增条目可填引文），PUT `/books/:id/profile`；保存后刷新档案并显示「已手动修改」；弹窗内说明重新分析会覆盖手动修改。

## 导出与签名
- `export async function renderBook(container, ctx): Promise<void>`：`ctx.route.id` 为书籍 id；`ctx.isActive()/onCleanup(fn)`。内部关键函数：`loadBook(showLoading)`、`loadChaptersMeta()`、`loadProfile()`、`maybeResumeTask()`、`subscribeTask(taskId)`、`startAnalyze()`、`cancelAnalysis()`、`openSupplement()`、`openProfileEditor()`、`openChapter(idx, el)`、`applyTask(task)`、`paint()`。动作委托 `[data-book-action]`：`analyze`、`cancel-analysis`、`edit-supplement`、`edit-profile`、`write-from-book`、`toggle-original`、`toggle-chapter`、`retry`；弹窗内 `[data-pf-action]`：`save/cancel/add/remove/restore-original`；补充弹窗 `[data-supplement-save]` / `#noteInput`；章节懒加载 `GET /books/:id/chapters/:index`（失败显示重试）。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `book` 调用。关键 API 流：
- 读：`GET /books/:id`、`GET /books/:id/chapters?meta=1`（或摘要）、`GET /books/:id/analysis`、`GET /books/:id/profile`（404/无档案则空态）、`GET /books/:id/report.md`。
- 分析：`POST /books/:id/analyze` `{supplement?}`（或 `POST /books/:id/analysis` 见后端）→ `{task}` → `subscribeTask(task.id,{onTask,onDone,onError})`；取消：`api.cancelTask(taskId)`（`POST /tasks/:id/cancel`）；`cancelled` 终态 → 显示「分析已取消」结果卡并可重试；`failed` → 错误提示 + 重试（`MODEL_NOT_CONFIGURED` 给设置引导）。
- 补充：`PATCH /books/:id {supplement}`；编辑档案：`PUT /books/:id/profile` body `{overall?, style?, structure?, content?, avoids?, plot_type_profiles?, userSupplement?}` → `{profile, changes, summary}`。
- 口吻：`personaReport.enabled` 时总体画像显示口吻包装文字（`profile.overallPersona` 或 `personaReport` 字段）并可切换原文；`manualOverride` 时提示关闭口吻；手动修改后 `manualEdited` 徽标。
- CTA：`openWorkModal({presetProfileIds:[bookId]})`。

## 依赖
`api.js`、`store.js`、`theme` 无关、`ui.js`（`icon/esc/fmtWords/fmtNum/fmtDateTime/timeAgo/coverHtml/deriveKeywords/setProgressWidth/copyWithToast/toast/openModal/closeModal/confirmDialog/errorText/isModelConfigError/stageLabel/analysisStepIndex/emptyState/emit`）、`workModal.js`。

## 数据流
进入 → 并行拉取 book + analysis 状态（+ 有档案时 profile/report）→ 若 `analysis.running` 有 activeTaskId → `subscribeTask` 接管进度（SSE/轮询）→ 终态后刷新 book/profile/report 与侧栏缓存并 `emit('books:changed')`（外壳刷新侧栏；书页保持并重绘自己）。启动分析 → POST → 进度卡 → 终态（completed/cancelled/failed）→ 刷新/提示。补充保存 → PATCH → 若已分析重新加载档案/报告；编辑档案 → PUT → 局部刷新。章节展开 → 首次 GET 章节正文 → 截断到 900 字 + `.chapter-more` 提示。

## 示例
```js
// 手动编辑请求（仅改 overall，其余字段省略=保持原样）
await api.put(`/books/${id}/profile`, { overall: '偏爱冷色意象与克制的告别。' });
// → 200 { profile: { overall, style, … , manualEdited: true, manualEditCount: 1 }, changes:['overall'], summary }
```
```js
// 取原文例句
await copyWithToast(q.text, '原文例句已复制');
```

## 限制 / 备注
- 章节正文只取前 900 字供预览（`chapter-more` 提示），不改原文；章节元数据来自 `GET /books/:id/chapters?meta=1`。
- 「恢复为分析结果」不做单独 API：界面提示通过「重新分析」覆盖手动修改（`restore-original` 动作为说明/toast 引导）。
- 取消分析：后端立即置 `cancelled` 并 abort；页面展示 `outcome-card` 可重新分析；未完成不落档案（后端保证）。
- 无 LLM Key 时 `MODEL_NOT_CONFIGURED` → 显示引导去设置（或直接展示后端错误信息 + 打开设置按钮）。
- 页面里所有来自档案的文本均 `esc()` 渲染；证据引文默认折叠，避免长报告撑爆版面。

---

## 里程碑 4 增补
- import `renderBookChapterHtml`（`../content.js`）：章节试读 `previews[index]` 改为保存完整 `content`；展开时用 `renderBookChapterHtml(content, { esc, assetUrl: aid => api.withToken('/api/v1/books/'+id+'/assets/'+aid), maxChars:900 })` 渲染（原书 `asset:` 插图显示为 `.ce-figure img` + 图注，纯文本超 900 字截断并显示「仅预览前段」）。
- 书信息头 `.bh-meta` 在 `Number(b.imageCount)>0` 时追加「N 张原书插图（仅预览/阅读显示，口味分析只用文字）」。
- 试读字数仍用后端 `charCount`（纯文本口径）；分析/档案/编辑逻辑未改。

## v0.2.0 阶段 1 增补
### 职责/签名增补（v0.2.0 本次分析选项）
- 模块常量 `AN_THINK_LEVELS/LABELS/INDEX`（auto/off/low/high/max）；`state` 新增 `modelSettings`、`analysisOptionsOpen`、`analysisOverride: {map:{channelId,model,thinking}, reduce:{...}}`。
- 辅助：`anCapModels(cap)`（从 modelSettings.channels 列 text 模型）、`anParse(v) -> {channelId,model}`、`buildAnalysisOverride() -> {map?,reduce?}|null`（只带有值的字段）、`analysisOverridePanelHtml() -> string`（title 行 + 两行：`[data-an-model="map|reduce"]` 模型下拉、`[data-an-think="map|reduce"]` range 0..4 滑条、`[data-an-think-val]` 档位名、`[data-book-action="reset-analysis-override"][data-part]`）。
- `reloadData` 并行 GET /settings 存 state.modelSettings；HTML 头部 `.bh-actions` 新增 `[data-book-action="toggle-analysis-options"]` 按钮与面板（在「开始/重新分析」旁，运行中禁用）；`startAnalysis()` 请求体 `override ? {override} : {}`（POST /books/:id/analyze），开始后重置 override 并收起面板。
- 事件：`onClick` 新增 toggle-analysis-options / reset-analysis-override；新增容器 `input`（滑条更新 state/档位显示）与 `change`（模型下拉更新 state → paint 保持面板展开）监听并在 `ctx.onCleanup` 移除。
### 依赖/数据流
- 仅新增 GET /settings 与 POST /analyze 的 override 字段；不改变报告/编辑/章节预览流程。
### 限制
- 选项仅本次分析有效，不落盘；若所选模型在该通道不存在/能力不符，由后端返回清晰错误。

---

## v0.2.0 阶段 2 增补（整页重写：三 tab / 章节分析 / 新报告卡片 / 分析选项）
- 状态：'tab'（'auto|report|chapters|keywords'；auto = 有档案 report，否则 chapters）、'mode'（chapter|whole，按 'settings.analysis.defaultMode' 初始化，'modeTouched' 后保持）、'chapterList {items,total,allTotal,counts,filter,q,limit:100,hasMore,loading,error}'、'expanded'(Set)、'details{index}'、'detailBusy'、'analysisOverride{map,reduce}'、'optionsBusy'、'lastProgressRefresh'。
- 头部动作：'[data-book-action="analyze"]' 主按钮（整本：开始分析（整本）/重新分析（整本）；逐章：开始分析/继续分析/重新开始——全部完成时 confirm 后 '{mode:'chapter', reset:true}'；会带上 'buildAnalysisOverride()'）；'[data-book-action="summarize"]'（'prog.anyDone' 时显示；'!profile || profileStale' 时 'primary is-stale' 高亮，文案「立即总评 · 有更新」；只传本次 reduce override）；'[data-book-mode]' 下拉；'[data-book-action="toggle-analysis-options"]' → '.analysis-override-panel'（短章合并开关 '[data-an-merge-enabled]'、阈值 '[data-an-threshold]'、并发 '[data-an-concurrency]' + 'save-analysis-options' → 'PUT /settings {analysis:{shortMerge:{enabled,threshold,maxBatchChars},concurrency}}'；S1/S5 快捷开关 'quick-toggle-s1/s5'；本次 map/reduce 模型 '[data-an-model]' 与思考滑条 '[data-an-think]'、'reset-analysis-override'；开始分析后重置本次 override 并收起面板）；'[data-book-action="edit-supplement|edit-profile"]' 保留。头部显示 'lastRun' 摘要（N 次调用 / 输入 X / 输出 Y tokens / 用时 Z 秒）与「上次总评」时间。
- tab 按钮带 'data-book-action="tab"'、'data-book-tab="report|chapters|keywords"'、'data-tab'；口味报告 tab 有过期圆点 '.tab-dot'；章节分析 tab 显示 'done/need'；关键词 tab 占位 '#keywordRankingMount[data-keyword-mount]' + 「下一阶段开放」。
- 口味报告 tab：'reportTabHtml()' = 过期提示条 '.stale-callout'（带立即总评按钮）+ 'profileCardHtml(p)'；新增 'styleFingerprintHtml(p.styleMetrics)'（'.fp-card' 条形 'data-bar-pct' + 人称/标点/钩子/意象）、'styleScoresHtml(p.styleScores)'（'.ss-card/.ss-row/.ss-bar' 与证据）、'povStylesHtml(p.povStyles)'（'details.pov-card'）；总体画像卡 meta 增加「逐章总评 · 基于 x / y 章」。侧栏 'sideHtml()' 保留补充说明/关键词/原书章节预览（口味关键词按逐章/整本显示不同统计）。
- 章节分析 tab：'chaptersTabHtml()' = '.ch-summary-card'（已完成 x/y 章、失败/空章/未完成 tag、进度条 '[data-book-progress]'、总评状态文案、立即总评/继续/重新开始按钮）+ '.ch-list-card'（筛选 'data-book-action="chapter-filter"' all|done|pending|failed；搜索 '[data-chapter-search]' 280ms 防抖 + Enter；行 '.ch-row[data-chapter-index]' 含序号/标题/字数/状态 tag（降级显示「已分析 · 降级」）/场景 tag/套路词 tag/摘要/'analyze-one'/'toggle-detail'；展开 '.ch-detail' 由 'chapterDetailHtml(index)' 渲染：降级提示、要点、人物、情节类型、注意雷点、文笔/结构观察、逐字引文（tag+出处）、风格锚点、'clicheHitsHtml(cliches)'、元信息；每批 100 章「加载更多」'load-more-chapters'）。
- 弹窗：'openProfileEditor' 草稿新增 'styleScores'（维度/分数/权重/依据行；添加/删除；引文条数只读）与 'povStyles'（名称/类型/描述行；添加/删除；例句条数只读）；校验（分数 0–10、权重 0.2–3、名称/描述必填）→ payload 带这两个字段（引文/例句回传或空数组继承）；'openSupplementModal' 保留。
- 数据：'loadChapterList({append})' → 'GET /chapter-analyses?limit&offset&status&q'；'loadDetail(index,{force})' → 'GET /chapters/:index/analysis'；'loadChapterList' 同时以返回的 counts 兜底更新 'analysis.chapterProgress'（无 analysis 时）。'reloadData(showLoading)' 并行取 book/（有档案时）profile/chapters?limit=500/analysis/settings，然后刷新列表并强制刷新已展开详情缓存，再在 running 时 attachTask。'refreshProgressQuietly()' 每约 1.2s 拉 analysis + 当前筛选/搜索的 chapter-analyses（任务进度事件触发）。'handleTaskDone' 清空 'details' 缓存后 'reloadData(false)'。'attachTask' 同旧版（订阅任务 SSE）。
- 每次开始/继续/重新开始/单章/总评成功后 toast 提示（含「不自动总评」「继续只补未完成」语义）。
- 渲染安全（CSP 'style-src 'self''）：不写内联 'style' 属性；进度条/指纹/打分条用 'data-book-progress'、'data-bar-pct'、'data-bar-op'，'paint()' 在设置 innerHTML 后通过 DOM 'style.width/opacity' 赋值；'data-chart' 等无内联脚本。
- 兼容旧测试选择器（'.book-head'、'[data-book-action="analyze|cancel-analysis|edit-supplement|edit-profile|toggle-analysis-options|reset-analysis-override|toggle-chapter|write-from-book"]'、'.analysis-card/.outcome-card/.portrait-card/.dim-card/.ev/.chapter-toggle/.chapter-text/.chapter-more/#pfOverall/[data-pf-action]/.tone-note.manual/.book-tabs'）。
- 测试：'tests/ui/real-ui.mjs'（单书页 6 个步骤与截图：逐章分析/章节 tab/单章重建/立即总评/编辑 S2/原书试读），'tests/smoke/real-chapter-analysis.mjs'（真实 API 不依赖前端）。

---

## v0.2.0 阶段 3 增补（关键词找情节 tab 正式实现）
### 状态（`state.keyword`）
- `terms: [{term,weight(1–3)}]`、`input`、`excludeInput`、`minDistinct:1`、`limit:100`、`caseSensitive:false`、`advancedOpen`；
- `searchBusy/searchError/result/visibleCount:50/selected:Set<index>/skipAnalyzed:true/notice`；
- `statuses:{index:{status,degraded}}`、`statusesLoaded/statusesError`（`refreshKeywordStatuses()` 分页读取 `GET /chapter-analyses?limit=500` 全量状态，供结果行“已分析/未分析”与跳过逻辑）；
- `batch:{taskId,indexes,status:'running'|'done'|'cancelled'|'failed',analyzed,failed,incomplete,error,skipped}`；
- AI：`aiOpen/intent/aiBusy/aiError/aiNotice/aiCandidates:[{term,weight,reason,checked}]`。

### 内部辅助函数
- `kw()` 取状态；`kwSplitTerms(text)` 按 `,，、\n` 拆词去空；`kwNorm`；`kwStatusOf(index)`（先 statuses，再回退第一章列表缓存，默认 pending）；`kwTargets()`（已选章节按升序，`skipAnalyzed` 时跳过 `done/skipped`）。
- `refreshKeywordStatuses()`：循环 `GET /books/:id/chapter-analyses?limit=500&offset` 合并状态；若启用跳过则把已 `done/skipped` 从已选移除；失败只记 `statusesError` 不影响分析。
- `addKeywordParts(text,{weight=1}) -> {added,duplicate,invalid,full}`：单条 ≤40 字、去重（小写比较）、≤30 个；返回计数。
- `kwSnippetHtml(snippet)`：按 `highlights[{start,end}]` 安全转义切片并用 `<mark>` 包裹（不拼未转义 HTML）。
- `kwAnalyzeBarHtml(res, running)`：全选结果/清空选择/已选 N 章/跳过已分析章节复选/将分析 M 章（跳过 K 章已分析/空章）/「分析所选章节（M）」主按钮/所选均已分析 tag；顶部和底部各渲染一份（同一状态）。
- `keywordsTabHtml()`：查询卡（说明/权重 chips/输入+添加+AI 按钮/高级选项/AI 面板/检索/清空/错误）、批量进度与完成 callout、空状态引导或结果卡（摘要 tag、warnings、状态错误、分析栏、结果列表每页显示 50 章 + 展开全部/收起、底部证据提示）。空结果/无关键词/无章节分别空态；`#keywordRankingMount[data-keyword-mount]` 保留在包裹容器内。

### 事件（`[data-book-action]` 新增）
- `kw-add`、`kw-remove-term`、`kw-clear-terms`、`kw-toggle-ai`、`kw-suggest`、`kw-ai-toggle-all`、`kw-ai-add`、`kw-toggle-adv`、`kw-search`、`kw-select-all`、`kw-clear-selection`、`kw-expand-results`、`kw-analyze-selected`、`kw-analyze-one`。
- `onBookInput`：`[data-kw-input]`/`[data-kw-intent]`/`[data-kw-exclude]`/`[data-kw-min-distinct]` 只更新状态不重绘（保持输入焦点）；`[data-kw-cand-term]` 编辑候选词。`onBookKeydown`：关键词输入回车 → 添加；AI 意图回车 → 生成；Esc 失焦。
- `onBookChange`：`[data-kw-weight]` 改权重（并清空旧结果）；`[data-kw-cand-check]`/`[data-kw-cand-weight]`；`[data-kw-select]` 勾选结果；`[data-kw-skip-analyzed]` 切换（勾选时剔除已选 done/skipped）；`[data-kw-limit]`/`[data-kw-case]` 更新并清空旧结果。
- 关键词/权重/排除/高级选项变化使旧结果失效（`kwInvalidateResult()` 清 result/selected/notice/error，保留 batch callout）；添加 AI 候选只追加合并、不覆盖已有关键词与权重，重复跳过；加入后面板收起并清空候选。

### 关键数据流
1. **检索**：`kwRunSearch()`（输入框未添加的文字自动按权重 1 先加入）→ 校验关键词/排除词 ≤20、单条 ≤40、minDistinct 夹取 1..词数 → `POST /books/:id/keywords/search {keywords,excludeTerms,minDistinct,limit,caseSensitive?}` → 保存 result、visibleCount=min(50,len)、清空 selected/batch → `refreshKeywordStatuses()` → 重绘；toast 命中章数。
2. **AI 建议**：`kwRunSuggest()` → 校验 intent → `POST /book/:id/keywords/suggest {intent}`（`MODEL_NOT_CONFIGURED` 等错误就地显示并提示可手填）→ 候选全部默认勾选；可全选/取消/编辑词与权重 → `kwAddAiCandidates()` 合并入 chips。
3. **批量分析**：`kwAnalyzeSelected()` 先按 `skipAnalyzed` 过滤；已选为空/全部已分析/空章时给出 `notice` + toast；否则 `POST /books/:id/chapters/analyze {indexes: targets, override?:{map}}`（沿用本次分析选项的 map override，开始后复位 override）→ 设置 `kw.batch` → 复用 `attachTask()` 的 SSE/轮询进度与取消；关键词 tab 内显示 `.kw-batch-run`（进度条/百分比/取消按钮）。
4. **完成收尾**：`handleTaskDone()` 若 `kw.batch.taskId === taskId` 更新 batch 状态/成功失败数；toast 明确「未自动总评，可点立即总评」；`reloadData(false)` 刷新书/分析/章节列表与状态；若有关键词结果再 `refreshKeywordStatuses()`，已分析章节从已选中移除。`.kw-done-callout` 提供「去章节分析」与「立即总评」（`data-book-action="summarize"` 复用现有流程，开始总评时清空 `kw.batch`，不自动重做章节）。取消显示 `.kw-batch-cancelled`（保留检查点）；失败 `.kw-batch-failed`。
5. **单章行内分析**：`kw-analyze-one` 清空 batch 后调用现有 `analyzeOne(index)`（不自动总评）；完成后同样刷新状态。
6. 结果行展示：序号/标题/状态徽标/相关度分数与 `data-bar-pct` 条、命中次数/密度/正文覆盖/命中不同词/每词命中数与标题命中 tag、高亮片段（最多 3 条，含仅标题命中说明）、行内单独分析/重新分析链接。结果行按分降序；筛选/搜索无关（检索即全库排序）。

### 限制 / 备注
- 检索结果与关键词状态只在前端内存中（页面刷新后需重新检索）；勾选/跳过状态不持久化。
- 关键词 tab 的结果状态刷新依赖额外 `GET /chapter-analyses`（每页 500，按需循环；272 章 1 次请求）；读取失败时行状态回退为已有第一章列表缓存/pending，不阻止勾选分析。
- 结果最多显示后端 `limit`（默认 100、最大 1000）；前端默认先显示前 50，可展开全部；超过 1000 章不自动分页，由后端 `RESULTS_TRUNCATED` 提示。
- 排除词语义为过滤含该词的章节（标题/正文）；`minDistinct` 按正文或标题命中的不同关键词数（`matchedDistinct`）；相对分以全书最大 raw 为基准，过滤后最高可见分可能 <100。
- 不改动既有分析/报告/编辑流程；新增选择器见 `tests/ui/real-ui.mjs` 关键词步骤与 `tests/ui/desktop-smoke.mjs`。

---

## v0.2.1 增补（总评失败/取消状态一致与“重试总评”）
- **state 新增 `startErrorAction: ''`**：标记发起失败的是 `'analyze'` 还是 `'summarize'`；`startAnalysis`/`startSummarize`/`analyzeOne` 开始时清空，catch 时分别设 `'analyze'`/`'summarize'`；`attachTask` 清空。
- **`analysisPanelHtml()` 重写错误/取消来源判定**：
  - 计算 `summaryOutcome`：`startErrorAction==='summarize'`、或 `lastOutcome.mode==='summarize'`、或无 `lastOutcome` 且 `analysis.lastRun.mode==='summarize'` 且状态为 `failed`/`cancelled`（页面刷新后仍能识别）。
  - `errSource` 增加 `action:'summarize'|'analyze'` 与 `summarize` 标记；标题：总评失败为「总评失败（章节分析已保留）」，发起失败为「无法开始总评」，取消为「总评已取消」；总评上下文的重试按钮为 `data-book-action="summarize"`（主按钮「重试总评」+ 次要「立即总评」），不再错误触发逐章/整本 `analyze`；逐章/整本失败保持原「重试」(analyze)。错误卡 class 增加 `summary-failed-card`。
  - 总评失败说明明确“已完成的 N 章逐章分析结果完整保留，**不需要重新分析章节**；失败的只是总评。可点「重试总评 / 立即总评」重试；若仍失败请检查模型配置（设置 → 模型与思考 → 口味分析·汇总/总评）或稍后再试。”；模型配置类错误（`isModelConfigError`/`MODEL_AUTH_FAILED`）仍展示「去设置配置模型」。
  - 取消卡：总评取消显示「总评已取消」+「立即总评」(summarize)，文案说明检查点保留；逐章/整本取消仍为「分析已取消」+「继续分析/重新分析」(analyze)。刷新后若 `lastRun` 为 summarize·cancelled 也显示该卡。
- **头部上次运行摘要（`.bh-run`）中文化**：`lastRun.status` 映射 `completed/partial/cancelled/failed/interrupted → 完成/部分完成/已取消/失败/已中断`；mode 仍映射 `chapter/whole/summarize → 逐章分析/整本分析/立即总评`；失败时追加“· 原因：{error.message 或 analysis.lastError.message 截 90 字}”。不再直接显示英文 `failed/cancelled`（后端 lastRun 修正后，总评失败显示「上次运行：立即总评 · 失败 · 2 次调用 · … · 原因：逐章总评失败…」）。
- **章节分析 tab 进度说明（`.ch-summary-card .note-meta`）与失败卡一致**：`chaptersTabHtml()` 新增 `lastSummaryFailed = !running && analysis.lastRun?.mode==='summarize' && status==='failed'`；为真时不再显示“总评已是最新”，改为“上次总评失败：当前报告仍是基于 N 章的旧版本（有旧档案时），已完成的 N 章逐章分析检查点完整保留，不需要重新分析章节；点「立即总评」重试总评。”；重试成功后 lastRun 变为 completed 且恢复“总评已是最新”。E2E 失败状态步骤同时断言 `.ch-summary-card` 含“上次总评失败/不需要重新分析章节”且不含“总评已是最新”。
- **`handleTaskDone(t)`**：`state.lastOutcome = {status, error, mode: t.meta?.mode || state.task?.meta?.mode || null}`；失败 toast：总评失败追加“（章节分析已保留，可重试总评）”；取消 toast 区分总评/分析。
- **刷新/旧状态一致性**：总评失败后 reloadData 得到的 `analysis.lastError`+`lastRun(summarize,failed)` 也能渲染失败卡；`analysis.profileStale` 由后端保留，不因总评失败误标；`profileAvailable` 存在时头部仍为「已分析」tag（`statusTag` 逻辑未改），章节进度数显示在失败说明/章节 tab。
- **E2E**：`tests/ui/real-ui.mjs` 新增「总评失败状态（v0.2.1）」步骤（mock 两次空内容/`finish_reason=length` → 断言失败卡文案/头部「立即总评 · 失败 · 2 次调用」/旧档案与章节进度保留/`lastRun.mode=summarize,status=failed,taskId=latestTask.id,usage.calls=2,retries=1`/`lastError.mode=summarize` → 截图 `book-summary-failed.png` → 点失败卡「重试总评」→ 仅 +1 次 reduce 成功、不重跑章节、状态恢复）；截图循环新增设置页通道测试成功截图 `${theme}-settings-channel-test.png`。

## v0.3.0 增补（分批选项 / 用量与费用 / 会话 / 估算）
- state 新增 pricing（GET /api/v1/pricing）与 analysisSession（GET /books/:id/analysis-session），reloadData 并行刷新。
- 新辅助：anPricingEligible(定价视图)（当前分析任务是否官方 DeepSeek flash 可估算）、fmtYuanBook、pricePeriodHintHtml（仅 eligible 时显示当前北京时间高峰/空闲与价目提示）、preRunEstimateHtml（按上次运行均值或字数启发式估算剩余批次约 X 万 tokens；eligible 时附 ≈¥ 费用与时段；否则仅 tokens）、usageSummaryText(usage/costEstimate)（输入/缓存命中/未命中/命中率/输出/其中推理 + 费用估算/非官方不估算提示）。
- 分析选项面板（[data-book-action="toggle-analysis-options"]）：分批发送开关 data-an-batch-enabled + 每批最多章数 data-an-batch-chapters(1–10) + 每批最多字数 data-an-batch-chars(3000–20000)，取代旧短章合并控件；新增精简固定上下文 data-an-slim-context、引文校验失败本地降级 data-an-lenient-quote 开关；估算行 data-analysis-estimate；saveAnalysisOptions PUT analysis:{batch:{enabled,maxChapters,maxChars},concurrency,slimContext,lenientQuoteDegrade}（嵌套部分更新保留其它）。
- 书页头部按钮下 [data-book-price-estimate] 显示分析前剩余章估算（tokens / 合规时费用与时段提示）；运行完成/失败/取消的 .bh-run 显示“本次用量：<模式> · <状态> · …” + usageSummaryText + 会话批次数/revision/滚动摘要；失败卡片仍清楚区分“章节分析已保留，仅总评失败”。
- 隐藏面板/空闲估算在轮询任务更新时刷新；模型覆盖仅本次有效逻辑不变；默认 taste.map off 由后端设置驱动。
- 相关 E2E：tests/ui/real-ui.mjs 断言选项控件/估算/用量缓存字段/会话信息；纯费用估算金额单测在 tests/token-saving.test.mjs（mock 上游非官方 baseUrl 不显示金额）。

## v0.3.2 增补（开始分析/立即总评「准备中…」即时反馈）
- state 新增 `preparing: null | 'analyze' | 'summarize'`、`prepareSlow: false`；新增 `prepareTimer` 与清理（ctx.onCleanup 清定时器）。
- 辅助：`isPreparing()`、`prepDisabled(running)`、`actionIcon(kind,iconName)`（被点动作显示 `<span class="spinner sm">`）、`actionLabel(kind,label)`（返回「准备中…」）、`prepareCalloutHtml()`（`[data-book-preparing] .prepare-callout`：spinner +「正在准备分析/总评… 请稍候」；POST >2s 时文案追加「大书首次读取需要一点时间，请稍候」）。
- 开始分析/立即总评按钮（头部主按钮、空报告、过期提示、章节进度卡、关键词批量完成卡、失败/取消结果卡的重试按钮）在准备期间全部 disabled；被点击类型的按钮显示 spinner +「准备中…」，其它动作禁用但保留原文字；头部/报告 tab 显示 prepare-callout；操作期间再次点击被 guard（isRunning() || state.preparing）拦截。
- `startAnalysis`/`startSummarize`：确认/参数准备后同步 `beginPrepare(kind)` → 立即 paint（POST 发出前按钮即禁用/显示准备中/spinner）；2s 定时器触发 prepareSlow 再 paint；`try { await api.post(...) ... } catch ... finally { endPrepare(); if (ctx.isActive()) paint(); }`，POST 返回（attachTask）或失败后恢复按钮/清提示；ANALYSIS_IN_PROGRESS/NOTHING_TO_DO 等原有分支不变。其它行为（模型 override、reset 确认、估算、会话）不变。
- 样式见 styles.app.css v0.3.2 段 `.prepare-callout`。
- E2E：tests/ui/real-ui.mjs 新 500 章大书步骤，用 MutationObserver 捕获准备中文案+禁用状态、2s 慢提示（人为延迟 summarize POST 2.2s）、开始分析/立即总评点击到出现进度卡耗时（≤3s 量级）与任务完成 lastRun=summarize/completed。

---

## v0.4.0 增补（报告/章节增强 UI）
- **头部评分/我的说明**：`.bh-rating` 五星按钮（`data-book-action="rate-book"` data-star=1..5/0）→ PATCH `{userRating}`；`edit-user-note` 弹窗（评分 + `#userNoteInput` ≤1000 字）→ PATCH `{userRating,userNote}`；展示 `.bh-note`。
- **报告卡片原地编辑/删除**（`dimCard(layer, items, opts)` 与 styleScores/pov 渲染新增按钮）：每层条目/评分行/口吻项带 `profile-edit-item`（弹窗小编辑，按层字段不同；引文用「文本 | 出处」行解析；保存只 PUT 该层完整数组，未改条目原样回传以保留引文）、`profile-delete-item`（确认后 PUT 去掉该项的数组）；新增「偏好情节类型」dim-card；雷点 chips 带 ×（`avoid-chip-delete`，确认后按 type 删除）；总体画像右上角编辑按钮（弹窗）；`report-tools` 含「历史版本」按钮。
- **结论反馈**：每条要点/雷点/情节类型及总体画像带「准/不准」小按钮（`data-book-action="feedback"` target/label/verdict），点击切换 upsert/取消 → PUT `{feedback:[...]}`；仅反馈不标手动编辑。
- **历史版本**：`openVersionsModal()` 列表 / 预览（总体画像 + 各层条目数对比表）/ 内联二次确认恢复（`[data-ver-confirm] [data-ver-action="confirm-restore"]`，不替换弹窗）→ 恢复后自动重载并显示「恢复前自动备份」。
- **章节分析**：行内 `toggle-ignored`（忽略/恢复，禁用分析按钮）、`ignored` 状态徽标与筛选「已忽略」、已手动修改徽标；详情顶部「编辑本章分析」按钮（`edit-chapter-analysis`）→ `openChapterAnalysisEditor(index)` 弹窗（summary/sceneType/plotPoints/characters/plotTypes/cautions/style/structure/quotes/anchor；多处文本按行解析）→ PUT `/chapters/:index/analysis`，保留 analyzedAt，保存后提示总评过期。忽略章节详情显示提示横幅。
- **关键词结果**：`ignored` 结果显示「已忽略 · 不参与分析」、禁用勾选与单章分析、`kwTargets` 排除；全选跳过忽略项。
- 状态新增 `profileSaving/ratingBusy/ignoreBusy`；`saveProfilePatch` 统一 PUT+重载+toast。


## v0.5.0 增补（紧凑头部 + 书籍信息抽屉）
- 状态新增 `drawerOpen: false`。`html()` 顶部 `.book-head.book-head-compact`：状态标签（分析中/已分析/待分析/总评过期/示例）+ `.bh-title` + 主按钮 analyze/summarize（保留 `actionIcon/actionLabel/prepDisabled/state.preparing` 与 `prepareCalloutHtml()`）+ `.book-info-toggle[data-book-action="toggle-info"]`（aria-expanded/controls，`drawer-entry-btn`）；原封面/作者/字数/章数/格式/插图数/上次总评/评分说明/本次用量/分析方式/分析选项面板/补充说明/编辑档案/历史版本按钮/费用估算全部移入 `infoDrawerHtml`（`#bookInfoDrawer.app-drawer.book-drawer`，仅 `state.drawerOpen` 时渲染；默认收起）。tab 与 report-side 留在中心；`.report-page` 加 `has-info-drawer` 类。
- 事件：onClick 新增 `toggle-info`/`close-info`（切换/收起 `state.drawerOpen` 后 paint；打开聚焦抽屉关闭按钮、关闭回 `.book-info-toggle`）；`onBookKeydown` 开头 Esc 且 drawerOpen → 收起并回焦入口。
- 抽屉内保留原按钮 data-book-action（toggle-analysis-options / edit-supplement / edit-profile / profile-versions / data-book-mode / data-an-*）；报告内原「历史版本」入口保留（重复入口）。`openProfileEditor/openSupplement/openVersionsModal` 逻辑未变。
- 样式见 styles.app.css v0.5.0 段（compact 头部、抽屉内封面 72×96、meta 12.5px、评分/用量卡、分析设置区、≤900px 头部换行）。

