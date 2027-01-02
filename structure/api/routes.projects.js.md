# src/api/routes.projects.js

## 职责
注册作品相关 HTTP 路由：作品 CRUD / 详情 / 导出 / 受控媒体 / 摘要；大纲生成任务 / 读取 / 编辑 / 确认；章节列表 / 详情 / 手动保存 / 生成 / 自检 / 版本列表 / 版本详情 / 恢复；对话式创作（chat/messages）；全自动连写（start/pause/resume/cancel/state）。仅做参数校验、互斥检查与响应封装，业务在 services 层。

## 导出与签名
- `registerProjectRoutes(router, services) -> void`（使用 `router.get/post/put/delete(path, handler)`；`services` 需含 `projectStore, projectService, outlineService, chapterService, consistencyService, chatService, autoWriteService, characterService, tasks`）。
- 内部 helper：`needString`、`queryStr`、`queryInt`、`assertNoActiveTask(services, projectId)`（有 auto_write 活动任务 → 409 `AUTO_WRITE_IN_PROGRESS`；其它活动任务 → 409 `PROJECT_BUSY`）。
- 路由一览（全部前缀 `/api/v1`）：
  - `GET /projects?status&q&limit(1..200,默认100)&offset` → `{total,items}`
  - `POST /projects` → 201 `{project}`；`GET /projects/:id` → `{project,stats,outline}`；`PATCH /projects/:id`（先 404 校验，有活动任务 409）→ `{project}`；`DELETE /projects/:id` → `{deleted:true,id}`
  - `GET /projects/:id/export?format=txt|md` → 附件正文（`Content-Disposition: attachment; filename="project-<id>.<fmt>"; filename*=UTF-8''…`，`X-Export-Chapters`、`X-Export-WordCount`、`Cache-Control:no-store`）
  - `GET /projects/:id/media/:file` → 图片字节（404 JSON；`Cache-Control: private, max-age=300`）
  - `GET /projects/:id/summary` → `{summary}`
  - `POST /projects/:id/outline/generate`（body 仅允许 `instructions`）→ 202 `{taskId,status,task}`
  - `GET /projects/:id/outline` → `{outline}`；`PUT /projects/:id/outline` → `{outline}`；`POST /projects/:id/outline/confirm` → `{outline}`
  - `GET /projects/:id/chapters` → `{total,items}`；`GET .../chapters/:cid` → `{chapter}`；`PUT .../chapters/:cid`（body ≤512KB，仅 content/title/status）→ `{chapter,version}`
  - `POST .../chapters/:cid/generate`（body 仅 `instructions`/`action`）→ `{chapter,version,action,warnings,meta}`
  - `POST .../chapters/:cid/check` → `{ok,issues,summary,counts,checkedAt,model,chapterId,versionId}`
  - `GET .../chapters/:cid/versions` → `{chapterId,currentVersionId,total,items}`；`GET .../versions/:vid` → `{version}`；`POST .../versions/:vid/restore` → `{chapter,version}`
  - `POST /projects/:id/chat`（body 仅 message/action/chapterId；message 1..2000）→ chatService 结果；`GET /projects/:id/messages?limit(1..500,默认100)&offset` → `{total,offset,limit,items}`
  - `POST /projects/:id/auto-write`（body 仅 fromChapterId）→ 202 `{taskId,status,task,pendingChapterIds,state}`；`POST .../auto-write/pause` → `{paused:true,…state}`；`POST .../auto-write/resume` → `{paused:false,…state}`；`POST .../auto-write/cancel` → `{cancelling:true,…state}`；`GET .../auto-write` → state
- 请求体上限：JSON 128KB（章节手动保存 512KB）；统一由路由层 `readJsonBody`；未知字段 → 400 `VALIDATION_ERROR`（details.field）。

## 依赖
`../core/errors.js`、`../core/http.js`（`readJsonBody/sendOk/parseBool/parseIntParam`）；各创作服务；注册于 `api/routes.js` 的 `registerRoutes`。

## 数据流
HTTP 请求 → app.js 鉴权/路由匹配 → 本模块参数校验 + 互斥检查 → 服务层（ProjectStore/ProjectService/OutlineService/ChapterService/ConsistencyService/ChatService/AutoWriteService）→ `sendOk(res, data[, status])`（响应信封 `{ok:true,data}`）。

## 示例
```js
registerProjectRoutes(router, services);
// POST /api/v1/projects/:id/outline/generate → 202 { ok:true, data:{ taskId:'t_…', status:'queued', task:{…} } }
```
测试：`tests/projects-api.test.mjs`（全部路由的正向/错误路径/导出头/媒体安全/互斥/Token）。

---

## 里程碑 4 增补
- import `readRawBody`、`parseMultipart`；`GET /projects/:id/export` 支持 `format=txt|md|mdzip|epub`，按 `out.buffer/content` 输出，新增 `X-Export-Images`、`X-Export-Format`（Content-Type 用 `out.contentType`；mdzip 文件名 `.zip`）。
- 新增 `GET /projects/:id/chapters/:cid/export`（仅 `format=txt`，否则 400；`chapter-<cid>.txt` + `filename*=UTF-8''第NNN章-标题.txt`；`X-Export-Chapters:1`、WordCount、Images、Format）。
- 新增图片库路由：`GET /projects/:id/images` → `{items,total}`；`POST /projects/:id/images`（multipart `file`+`caption` 或 raw 图片字节；JSON/其他 → 415；201 `{image}`）；`PATCH /projects/:id/images/:imageId`（body 仅 `caption`）；`DELETE /projects/:id/images/:imageId`。请求体上限取 `security.maxImageBytes`。
- 人物 image/generate、image/upload 路由把服务层返回的 `libraryImage` 原样带出；图片库/单章导出路由在 `assertNoActiveTask` 适用范围外（读/独立导出），不改变既有鉴权与 CSRF/同源头要求。

---

## 里程碑 5 增补（画图工坊路由）
- `GET /api/v1/art/style-presets` → `services.artService.getStylePresets()`（无需作品）。
- `POST /api/v1/projects/:id/images/generate`：先 `projectStore.getProject`（404 先于 body），`readJsonBody` → `artService.generateImage(id, body)` → `201 { image, libraryImage, character, meta }`（注册在 `PATCH/DELETE /images/:imageId` 之前、同 `POST /images` 相邻；精确路径不冲突）。
- `POST /api/v1/projects/:id/images/:imageId/insert`：`getProject` → body → `assertNoActiveTask(services,id)`（自动连写/大纲进行中 409）→ `artService.insertIntoChapter(id, imageId, body)` → `200 { chapter, version, imageId, marker, position }`。
- `POST /api/v1/projects/:id/scene-description`：`getProject` → body → `artService.generateSceneDescription(id, body)` → `200 { sceneDescription, model, freeform, characterId, chapterId, usage }`（不写数据）。
- `PUT /api/v1/projects/:id/art-style`：`getProject` → body（允许 `stylePreset`/`stylePrompt`）→ `artService.setDefaultStyle(id, body)` → `200 { project, artStyle }`；不调用 `assertNoActiveTask`（只改作品外观设置，不碰正文/大纲）。
- 以上路由的 body 校验/错误码由 `ArtService` 负责；路由自身不重复校验字段（与场景/生成端点保持单一口径）。JSON 上限沿用 `JSON_LIMIT=128KB`。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 以下端点允许并透传 `override`（仅本次，不落盘）：
  - `POST /projects/:id/outline/generate` → `outlineService.startGenerate({instructions, override})`
  - `POST /projects/:id/chapters/:cid/generate` → `chapterService.generate({..., override})`
  - `POST /projects/:id/chapters/:cid/check`（现在读取 JSON body，仅允许 `override`）→ `consistencyService.checkChapter(...,{override})`
  - `POST /projects/:id/chat` → `chatService.chat(...,{override})`
  - `POST /projects/:id/images/generate` / `POST /projects/:id/scene-description`：body 交 `artService`（其字段白名单已含 override）
- 未知字段仍 400 VALIDATION_ERROR；所有既有响应结构不变。

---

## v0.2.0 阶段 2 增补（章节套路词 / 文风贴合度 / 生成响应 styleFit）
- 新路由（章节区，'GET /chapters/:cid' 之后）：'GET /api/v1/projects/:id/chapters/:cid/cliches' → 'chapterService.scanChapterCliches'（'{chapterId,total,distinct,hits,wordCount}'，当前 settings.analysis.clicheWords 实时扫描）；'POST /api/v1/projects/:id/chapters/:cid/style-fit'（body 仅允许 'override?'）→ 'chapterService.evaluateStyleFitForChapter' → '{styleFit, chapter}'。
- 'POST /api/v1/projects/:id/chapters/:cid/generate' 响应新增可选 'styleFit'（自动评估结果，S5 开启时）与 'styleFitError'（自动评估失败但不影响正文）；其余字段不变。
- 测试：'tests/style-enhance.test.mjs'、'tests/ui/real-ui.mjs'（创作台章节视图 S4/S5 步骤）。

## v0.5.0 增补（画图多选 / 连写限额与一次性指令）
- `GET/POST /api/v1/projects/:id/auto-write`：POST 允许字段 `fromChapterId, limit, after`（其它 400）；`autoWriteService.start(id,{fromChapterId, limit, after})`（limit=all|正整数，after=pause|cancel；默认 all/pause；非法由 sanitizeAutoWriteOptions 抛 400，details.field=limit/after）。
- 新增 `POST /api/v1/projects/:id/auto-write/stop-after-chapter`：body 仅 `action`（'pause'|'cancel'|null/省略=撤销；其它 400）→ `autoWriteService.stopAfterChapter(id, action)`（无活动任务 409 `AUTO_WRITE_NOT_ACTIVE`），返回 state。
- `POST /api/v1/projects/:id/auto-write/cancel`（立即取消）保留；GET 返回 state 带新字段（limit/after/batchWritten/writtenThisRun/limitReached/afterChapterAction/stopReason）。
- `POST /api/v1/projects/:id/scene-description` body 透传至 `artService.generateSceneDescription`，支持 `chapterIds`（≤5、去重、超 5/非法 400、不存在 404、兼容旧 chapterId，合并后 ≤5）；返回新增 chapterIds。
- `POST /api/v1/projects/:id/images/generate`、character 旧生图接口内部均单张（n:1）；路由形状不变。

## v0.5.3 增补
- 新增 `GET /api/v1/projects/:id/consistency-queue`：校验项目存在，返回 `services.consistencyQueue.getStatus(id)`；无队列时兜底 `{ running:null, pending:[], lastResult:null, lastError:null }`。前端轮询用于「检查中…」与完成刷新。

