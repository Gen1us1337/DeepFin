# public/js/importModal.js

## 职责
「导入参考书」弹窗：拖拽/选择文件 → 真实 multipart 上传 `POST /api/v1/books/import`（TXT/EPUB 原生解析）；选择 `.pdf/.docx` 时在前端即提示「需在插件市场安装对应插件」并提供「前往插件市场」；上传后展示解析结果（书名/章数/字数）或错误（`import-error`）；「载入示例数据」调用 `POST /api/v1/demo/seed`（标注「示例数据」，不调用模型）；支持再次导入/查看书籍/完成。

## 导出与签名
- `openImportModal({onDone} = {}): {close: Function}`：打开弹窗；`onDone(book)` 可选回调（导入/示例成功）；返回 `openModal` 的句柄。状态机 `state.kind ∈ idle|done|needPlugin`，`state.busy/demoBusy` 防重复提交；`ACCEPT_EXT = ['txt','epub','pdf','docx']`。

## 调用方式 / 参数 / 返回
由 `app.js` 侧栏「导入书籍」（`data-side-action="open-import"`）与书库页「导入书籍 / 导入第一本书」调用；不接收参数。用户动作通过弹窗内 `[data-import-action]` 委托：`close/cancel/finish`、`again`（重新选择）、`demo`（示例数据）、`go-plugins`（关闭并 `navigate('/plugins')` + 滚动到 `#marketSection`）、`open-book`（关闭并 `navigate('/book/<id>')`）。文件输入 `#importFile` 的 `change` 与 `#dropzone` 的 `dragover/dragleave/drop`（`dataTransfer.files`）都进入 `uploadFile(file)`；键盘 Enter/Space 打开文件选择。

## 依赖
`api.js`（`upload`/`post`）、`ui.js`（`openModal/closeModal/icon/esc/toast/errorText/emit/isModelConfigError`）、`router.js`（`navigate`）。后端端点：`POST /api/v1/books/import`、`POST /api/v1/demo/seed`（及未来插件解析错误 `FORMAT_PLUGIN_REQUIRED`）。

## 数据流
选择/拖入文件 → `uploadFile` 校验扩展名 → 不支持：`state.error` 内联展示；PDF/DOCX：本地判断为 `needPlugin`（不请求后端，展示「前往插件市场」/占位说明）；TXT/EPUB/其他：`FormData(file)` → `api.upload` → 成功后 `setResultBook(book)`（标 `sample` 若示例）→ `paint()` → `emit('books:changed')`（`app.js` 刷新书库并保留弹窗）→ `onDone` + toast；失败：`state.error = errorText(err)` 并展示。示例按钮 → `api.post('/demo/seed')` → 同上展示成功 + `books:changed`。

## 示例
```js
// 打开弹窗并等待用户导入
openImportModal({ onDone: (book) => console.log('imported', book.id) });
// 成功后弹窗按钮：
// <button data-import-action="open-book">查看书籍</button> → location.hash = '#/book/<id>'
```

## 限制 / 备注
- 文件只在本机解析（后端校验/限制：大小上限、格式校验）；弹窗文案注明不会上传到任何第三方服务器。
- PDF/DOCX 前端直接进入 `needPlugin`，展示占位说明（插件接口已就绪，解析插件后续上架）；后端格式注册表仍会在上传时返回 `FORMAT_PLUGIN_REQUIRED`（弹窗捕获并显示）。
- 上传期间禁用关闭/示例按钮；`input.value` 选择后清空以允许重复选择同一文件；CDP 自动化中 `DOM.setFileInputFiles` 后额外派发 `change` 事件（真实浏览器会自动触发一次，重复派发被 `state.busy` 防抖/忽略）。
- 导入成功后书库由 `books:changed` 事件刷新；书卡显示「待分析」。

---

## v0.4.0 增补（导入评分与说明）
- 解析成功面板新增 `.import-rating`：1–5 星按钮（`data-import-star`，0=清除）+ `#importNote`（我的说明 ≤1000 字）+ `data-import-action="save-rating"`（完成并保存）/ `finish`（跳过）。
- 状态新增 `rating:0..5`、`note`、`savingRating`；点击星即时重绘（保留 note）；输入事件同步 note；保存调 `PATCH /books/:id {userRating, userNote}`，成功后 emit `books:changed`、关闭弹窗、toast「已保存评分与说明」；失败在面板内显示错误并恢复可点；跳过不写任何字段。


---

## v0.4.1 增补（弹窗内嵌口味问卷，随「完成并保存」一并保存）
- **问卷区**：idle（选文件）与 done（导入成功）两个状态的 body 都渲染 `<div data-import-q-slot>`（由 qSectionHtml() 填充）；needPlugin 状态不渲染。折叠头 `.import-q[data-import-q]`：标题「口味问卷（选填）」+ 说明（10 题约 2 分钟、可跳过、随「完成并保存」一起保存）+ 按钮 `data-import-action="q-toggle"`（默认「填写口味问卷」；已保存答案时「修改问卷答案」；展开后「收起问卷」）；展开容器 `.import-q-panel` 内 `.import-q-body` 渲染 `questionnaireItemsHtml(questions, answers)` 全部 10 题（不套第二层滚动弹窗，由弹窗 body 自身滚动；展开时 scrollIntoView 到问卷区）。已保存答案预填并标「已填写，可修改」。
- **state.q**：`{loaded, loading, error, questions, saved, answers, open, answeredBefore, touched, submitting, status}`；`newQState()` 初始化。`loadQuestionnaire()` 在 onMount 时并行 GET `/taste/questionnaire`：成功 → `saved=normalizeAnswers(answers)`，`answers = saved 非空 ? saved : normalizeAnswers(草稿)`，`touched = 无已保存答案且草稿非空`；失败 → `error=errorText(err)`，问卷区显示错误 + 「重试」(`data-import-action="q-retry"`)，不阻塞导入。`refreshQSection()` 只替换 `[data-import-q-slot]` innerHTML（加载/重试完成时不重绘整个弹窗，避免打断文件输入）。
- **重绘保留**：`setResultBook` 保留同一个 `state.q`；点星/切换状态触发 `paint()` 时答案从 `state.q.answers` 重新渲染，不丢失。`input` 事件：`[data-import-note]` 更新 note；`applyQuestionnaireInput(ev, questions, answers)` 处理 text/scale 并写草稿 + `touched=true`。`change` 事件：文件输入优先；`applyQuestionnaireChange(...)` 返回 `{changed,message}` → 提示超上限、写草稿、`syncQuestionnaireDom(modalEl, ...)` 同步选中/禁用/计数。`click`：q-toggle（未加载/失败时触发重新加载）/q-retry。
- **保存（done 状态 `save-rating`，按钮文案仍「完成并保存」）**：
  1) 先 `validateAnswers(questions, answers)`（required 未答 → 展开问卷、提示并定位，不提交）；
  2) `collected = collectAnswers(questions, answers)`；`dirty = q.loaded && !q.error && q.touched && JSON.stringify(collected) !== JSON.stringify(q.saved)`（没碰问卷/改回原样不发问卷请求）；
  3) 并行：`PATCH /books/:id {userRating, userNote}`；`dirty` 时若 collected 非空 `POST /taste/questionnaire {answers: collected}`，若全清空 `DELETE /taste/questionnaire`；否则不发；
  4) 保存中 `savingRating=true`、`q.submitting=dirty && 非清空`，按钮禁用并显示 spinner +「正在生成临时口味画像…」/「保存中…」，问卷区显示 `[data-import-q-status]`（清空时「正在清空口味问卷…」）；防重复点击；
  5) 部分失败：保留弹窗与错误（`state.error`），已成功一侧写回本地状态（PATCH 成功更新 result/rating/note；问卷成功则更新 `q.answers/q.saved/q.touched=false` 并清草稿）→ 重试时只重发失败的一侧（避免重复调用模型）；
  6) 全部成功：`emit('books:changed')`、`emit('taste:changed', {questionnaire, fallback})`、关闭弹窗、toast「已保存评分、说明和口味问卷」（fallback 时追加「（未配置模型，已用本地模板生成临时画像）」）或「已保存评分与说明」；清问卷草稿。
- **其它**：`again` 重置整个 state（含 `q: newQState()`，touched=false）并重新 `loadQuestionnaire()`（按服务端状态/草稿重新预填）；`finish`（跳过）/关闭按钮不写评分、说明、问卷；`open-book` 关闭后跳转书页。问卷题目/选项渲染、归一化、收集、必答校验、input/change 处理、草稿读写全部来自 `public/js/questionnaire.js` 的导出，无重复逻辑。
- 测试：E2E 步骤「v0.4.1 导入弹窗内嵌口味问卷…」；单测 `tests/v040-taste-enhance.test.mjs` 的问卷可复用逻辑用例。

