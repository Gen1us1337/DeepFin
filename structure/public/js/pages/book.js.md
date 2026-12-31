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
