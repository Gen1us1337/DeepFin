# public/js/pages/taste.js

## 职责
「我的口味」页（`#/taste`）：全局口味画像 hero（一句话 / 示例标记 / 口吻版与原文切换、关键词、来源书、生成时间/降级说明/来源书数量统计）、「之后分析新书时会自动参考这些偏好」说明、结构化偏好（文风/内容/回避与雷点分组）、偏好情节类型卡（类型名、置信度、来源书数、说明、参考例句：`GET /taste/examples/search?q=<type>&kind=plot_type&type=<type>&limit=2&includeSample=…`，带复制按钮与空/降级提示）、右侧「我的补充」（全局补充编辑 + 保存/清空 + 已保存状态 + 优先级说明）、「来源书籍」列表（真实已分析来源书 + 可回看单书报告）；「重新归纳」按钮触发 `POST /taste/rebuild`（任务/SSE 进度卡、取消、失败重试/轮询接管），无全局画像/无真实来源书/无 Key 时的引导（载入示例 / 去参考书库 / 去设置）。

## 导出与签名
- `export async function renderTaste(container, ctx): Promise<void>`：内部 `load(showLoading)` 并行/顺序拉取 `GET /taste/global`（含 `global`、`analyzedBooks`、`userSupplement`、`sample`、`hasRealGlobal` 等）、`GET /taste/examples/search`（按偏好类型懒加载）与任务订阅。动作委托 `[data-taste-action]`：`save-supplement`（`PUT /taste/supplement {supplement}`，成功后局部刷新/保留输入并提示优先级）、`clear-supplement`（保存空串，带确认）、`rebuild`（`POST /taste/rebuild` → `{task}`，`subscribeTask`）、`cancel-rebuild`（`api.cancelTask`）、`retry`、`toggle-original`（口吻/原文切换）、复制例句（`copyWithToast`）。输入 `#tasteNoteInput` 绑定草稿与按钮可用状态。`ctx.onCleanup` 取消订阅。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `taste` 调用。关键端点：`GET /api/v1/taste/global`、`PUT /api/v1/taste/supplement`、`POST /api/v1/taste/rebuild`、`GET /api/v1/taste/examples/search`、`POST /api/v1/tasks/:id/cancel`。例子查询带 `q=type`、`kind=plot_type`、`type=<类型>`、`limit=2`、`includeSample=0|1`；检索结果可能 `degraded`（向量不可用回退本地等）→ 界面用 muted 文案说明。

## 依赖
`api.js`、`store.js`（`invalidate('globalTaste'/'books')`、`loadBooks`）、`ui.js`（`icon/esc/timeAgo/fmtDateTime/copyWithToast/toast/errorText/emptyState/stageLabel/analysisStepIndex/setProgressWidth/emit`）、`router.js`（返回书库/设置链接）。

## 数据流
进入 → 读取全局视图（含 `hasRealGlobal`/`sample`）→ 渲染 hero/结构化偏好/来源书 → 对每个偏好情节类型异步查参考例句（并发、页面失效时停止；无结果/错误则不阻塞其它区块）。保存补充 → PUT → 更新 `global.userSupplement` 局部重绘（保留补充区焦点/内容）→ `store.invalidate('globalTaste')`。重新归纳 → POST 任务 → 进度卡（步骤/百分比/取消）→ SSE/轮询终态 → 重新 `GET /taste/global` 并重绘；`failed` 显示错误与重试；`cancelled` 显示已取消结果并可重试。示例来源的全局画像带「示例」标签（真实来源书数为 0 时给出引导）。

## 示例
```js
await api.put('/taste/supplement', { supplement: '多看群像戏，人物立场比感情线更重要。' });
const task = await api.post('/taste/rebuild', {});
const off = api.subscribeTask(task.taskId || task.id, { onDone: () => load(true) });
```

## 限制 / 备注
- 参考资料例句检索失败/为空时只在对应偏好卡内提示，不使全页失败。
- 全局补充最多 4000 字（后端校验）；清除需确认（保存空串）。
- 页面说明优先级：单书补充 > 全局「我的口味」> 新书原文；示例样本不参与真实全局画像归纳（由后端保证）。
- 口吻包装（`personaReport`）只影响全局一句话/说明文字，结构化偏好与来源书数据保持稳定；原文一键切换可见。

---

## v0.4.0 增补（问卷 / 对比 / 时间线 / 导出卡片）
- **问卷**：`view.questionnaire` 有临时画像时显示 `.q-card[data-questionnaire-profile]`（来自问卷徽标、summary、偏好标签、时间/重做次数、fallback 提示、「重新做问卷」）；无则显示 `.q-card[data-questionnaire-entry]` 入口。`openQuestionnaire()` 调 `openQuestionnaireModal`（`public/js/questionnaire.js`），onSubmit POST `/taste/questionnaire` → `loadView(false)` → toast。
- **多书对比 + 时间线**：`compareSectionHtml()` 在 `.taste-main` 内；≥2 本已分析真实书时渲染勾选（最多 4 本，`data-taste-cmp-book`）+「对比所选」→ GET `/taste/compare?ids=`；结果含每书卡片（总体画像/评分/我的说明）、文风评分对比表（差异分差）、集合共同点/差异（情节类型/雷点/文风偏好）；时间线 `.timeline[data-taste-timeline]`（按 analyzedAt 排序，评分/总体画像/偏好标签）。loadView 首次且已选为空时自动选前 2 本并加载。
- **导出口味卡片**：`.export-card[data-taste-export]` 含风格选择 `[data-taste-export-theme]`（E 亮色/F 暗色）、Markdown 与 HTML 按钮；`buildCardData()` 取真实全局画像（无则问卷临时画像），汇总来源书评分/说明与平均文风评分；`cardMarkdown()` 生成「我的口味卡片.md」，`cardHtml(d, theme)` 生成自包含可打印 HTML（内联 CSS、@media print、E/F 配色），Blob 下载（文件名「我的口味卡片.md / .html」）。
- 事件：click 动作新增 `open-questionnaire/compare/export-md/export-html`；change 处理对比勾选（超 4 回退并 toast）与导出风格。



## v0.4.2 合并收尾增补
- downloadText(filename, content, mime) 改为 async：构造 Blob 后调用 download.js 的 saveBlob(blob, filename)（桌面原生保存/回退提示；浏览器保持 a download）。
- exportCard(kind) 改为 async：await downloadText；桌面端（r.desktop）由 saveBlob 负责「已保存：…」toast 或改存提示弹窗，不再重复 toast；浏览器端保留「已导出口味卡片（HTML/Markdown）」toast；异常 toast errorText。
