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

