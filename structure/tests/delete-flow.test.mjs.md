# tests/delete-flow.test.mjs

## 职责
v0.3.1 新增后端删除级联/状态回归测试（2 个 test，`npm test` 自动发现）：验证书籍与作品删除的整目录级联清理、404、运行中任务 409 以及取消/任务结束后可删除。使用 `tests/helpers.mjs` 的临时数据目录 + 本机 mock 上游，不访问真实模型、不打印密钥。

## 用例
1. `v0.3.1 删除书籍：整目录级联清理…，404 与运行中 409`：
   - 导入 3 章 TXT 书 → 断言 `data/books/<id>/chapters/index.json`、`analysis-session.json` 已生成；用 mock 走完逐章分析（3 章一批 + 自动总评）→ 断言 `profile.json`、`chapter-analyses.json` 存在、`GET /taste/examples?bookId=…` total≥1 且 items 带 bookId、`chapters/` 有 3 个 txt。
   - `DELETE /api/v1/books/:id` → 200 `{deleted:true,id}`；书目录整个不存在（源文件、chapters/、档案、分析、会话全部清除）；`GET /books/:id` 404；例句接口 total=0（例句与向量清理）；再次 DELETE 404。
   - 第二本书设置 `state.tasteState.chapterDelayMs=700` 启动分析→立即 DELETE → 409 `ANALYSIS_IN_PROGRESS` 且 message 含「正在分析中」、书目录仍在；`POST /tasks/:taskId/cancel` + `waitForTask` 后 DELETE → 200，目录不存在。
2. `v0.3.1 删除作品：整作品目录级联清理…，404 与运行中 409`：
   - `POST /demo/seed` 后用 `POST /projects` 建作品；上传 1×1 PNG 原始字节到 `/projects/:id/images`（201）→ 断言 `project.json` 与 `images/` 下图片文件存在；DELETE → 200 `{deleted:true,id}`；作品目录整个不存在；GET 404；再次 DELETE 404。
   - 第二部作品启动大纲生成（mock 延迟 600ms，wrapper 拦 `你是一位小说策划`）→ 立即 DELETE → 409（`PROJECT_BUSY` 或 `AUTO_WRITE_IN_PROGRESS`）且 message 含「正在」、作品目录仍在；等待任务终态后 DELETE → 200，目录不存在。

## 夹具 / 依赖
- `setup({delayOutline})`：`createCreativeMockHandler` + 可选延迟 wrapper + `startMockUpstream` + `startTestApp({env:modelEnv(upstream)})`；返回 `{...ctx,state,closeAll()}`。
- 导入用 `POST /books/import?filename=…` raw UTF-8；图片用 1×1 PNG；断言文件存在用 `fsp.access`。
- 覆盖 `src/storage/bookStore.delete` / `projectStore.deleteProject` 的 v0.3.1 残留校验与 `routes.js` 的例句清理错误包装（正常路径与 409；权限/残留失败分支由代码静态保证，不强制模拟系统权限）。

## 运行
`node --test --test-concurrency=1 tests/delete-flow.test.mjs`（随 `npm.cmd test` 全量执行；v0.3.1 用例总数 137）。
