# public/js/deleteFlow.js

## 职责
v0.3.1 新增：参考书与作品的统一删除流程（书库卡片、侧栏「我的参考书」、作品卡片、侧栏「作品目录」、创作台删除作品共用）。负责二次确认文案、调用既有 DELETE 接口、请求期间禁用同名删除按钮防重复、成功 toast + 事件刷新、409/404/其它错误中文提示。不改变后端级联逻辑与接口。

## 导出与签名
- `bookDeleteDialog(book) -> {title:'删除这本书？', confirmText:'删除书籍', cancelText:'取消', danger:true, html}`：纯函数；html 包含书名 + 原文件备份/章节正文、`chapters/` 独立 txt、口味档案/章节分析记录/检查点、例句与向量/分析会话，以及「删除后不可恢复」。
- `projectDeleteDialog(project) -> {title:'删除这部作品？', confirmText:'删除作品', cancelText:'取消', danger:true, html}`：纯函数；html 包含作品名 + 章节正文/历史版本、大纲、故事圣经、人物图鉴、图片库、对话记录/全自动连写状态，以及「删除后不可恢复；参考书库不受影响」。
- `deleteErrorMessage(err, kind: 'book'|'project') -> string`：
  - book：`ANALYSIS_IN_PROGRESS`/409 →「这本书正在分析中，请先取消分析再删除。」；`BOOK_NOT_FOUND`/404 →「这本书已不存在，已刷新列表。」；
  - project：`AUTO_WRITE_IN_PROGRESS` → 提示先暂停/取消连写；`PROJECT_BUSY`/409 →「这部作品有正在运行的任务（如大纲生成），请等任务完成或取消后再删除。」；`PROJECT_NOT_FOUND`/404 →「这部作品已不存在，已刷新列表。」；
  - 其它 `INTERNAL_ERROR` 且带后端中文消息（如目录删除失败/例句清理失败）原样显示；否则 `errorText(err)`。
- `deleteBookFlow(book) -> Promise<{deleted?:true,cancelled?:true,missing?:true,busy?:true,id?,error?,status?,code?}>`：确认取消→`{cancelled:true}`；确认后置忙、禁用页面中所有 `[data-delete-book=id]` 按钮（disabled/aria-busy/is-busy），`DELETE /api/v1/books/:id`；成功 emit `books:changed` + toast「已删除《书名》」；404/缺失时 emit 刷新 + warn toast；其它 toast 中文错误；finally 释放忙碌标记并恢复按钮。重复调用同 id 在请求中返回 `{busy:true}`。
- `deleteProjectFlow(project) -> Promise<同上>`：`DELETE /api/v1/projects/:id`；成功 emit `works:changed` + toast「已删除作品《书名》」；409/404/其它提示同上；同样禁用所有 `[data-delete-project=id]` 按钮（含创作台「删除作品」）。`deleteFlow.js` 在 `public/js/pages/work.js` 中由创作台删除按钮调用，成功后调用方才 `stopAutoPolling()` 并 `navigate('/works')`。

## 数据流 / 调用方
- `pages/library.js`：书卡 `[data-lib-action="delete-book"][data-id][data-delete-book]` → `deleteBookFlow(book)`；成功后 `books:changed` 让 app.js 重渲染书库与侧栏（统计条/筛选计数同步）；侧栏删除由 app.js `sideDelete('book', id)` 调用。
- `pages/works.js`：作品卡 `[data-works-action="delete-project"][data-id][data-delete-project]` → `deleteProjectFlow(project)`；成功后 `works:changed` 让 app.js 重渲染作品列表与侧栏。
- `app.js`：侧栏 `[data-side-action="delete-book"|"delete-project"]` → `sideDelete` 从 store 读取标题后走同一 flow；若删除的是当前打开发书/作品，成功后再 `navigate('/library'|'/works')`。
- `pages/work.js`：创作台 `[data-studio-action="delete-project"]` 删除按钮改走 `deleteProjectFlow(st.project)`（确认框/提示/禁用/成功 toast 与作品卡一致）。

## CSS / 无障碍
- `public/styles.app.css` v0.3.1 段：`.book-card-main` / `.work-card-main`（卡片主体链接）、`.card-delete`（始终可见、低对比、hover/focus 危险色）、`.work-foot-actions`、`.side-row` / `.side-del`（侧栏小图标，26×26 可点，带 title/aria-label）、`.delete-confirm-*`（确认框列表与不可恢复提示）；亮/暗主题使用既有 `--danger/--danger-soft/--danger-border/--ink-3` token。
- 卡片删除按钮带明确文字「删除」+ trash 图标 + title/aria-label；侧栏仅图标但带 title/aria-label；焦点可见 outline；触屏/键盘可用（非 hover-only）。书卡主操作「去分析/查看报告」仍为强调色链接。

## 依赖 / 限制
依赖 `api.js`（del）、`ui.js`（confirmDialog/toast/errorText/icon/esc/emit）。确认框关闭后才发请求；请求期间按钮禁用；后端仍负责真正级联删除与 409 校验；若在复杂网络下 DELETE 已成功但响应丢失，后续列表刷新会自然消失（用户可再点删除得到 404 刷新）。未新增后端接口。
