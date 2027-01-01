# src/creation/projectService.js

## 职责
作品服务：新建/更新校验与归一化、列表摘要（进度/状态/模式）、详情、删除、导出 TXT/Markdown。数据读写委托 `ProjectStore`；运行中任务（大纲生成/自动连写）期间修改类操作的互斥由路由层 `assertNoActiveTask` 负责。

## 导出与签名
- `computeProjectStats(chapters) -> {totalChapters, writtenChapters, doneChapters, wordCount, progressPercent}`（written=有正文；percent=round(written/total×100)）。
- `class ProjectService`
  - `constructor({store, globalTaste, bookStore, logger?, now?})`。
  - `validateProfiles(profileIds, profileWeights, {requireNonEmpty=true}) -> {profileIds, profileWeights}`：1..6 个不重复 id；`'global'` 需全局画像已生成；bookId 需书存在且有 profile；weights 0.1..5 且键∈profileIds。
  - `create(input) -> project`（201）：允许字段 title/inspiration/genre/tags/writingMode/pacing/profileIds/profileWeights/fanficSourceBookId/chapterLength/plannedChapters/perspective/rating；未知字段 400；title 1..80、inspiration 1..500 必填；genre≤40；tags≤10×20；writingMode `original|fanfic`（同人必须存在来源书，原创忽略并置 null）；pacing `collab|auto`；chapterLength 300..8000 默认 2500；plannedChapters 1..100 默认 12；perspective≤60 默认「第三人称限知」；rating≤30 默认「全年龄」；生成 `id='p_...'`、`status:'planning'`、`schemaVersion:1`、createdAt/updatedAt。
  - `update(id, patch) -> project`：同上字段 + status∈planning|writing|paused|completed；未知字段 400。
  - `get(id)`；`detail(id) -> {project, stats, outline:{exists, confirmed, confirmedAt, chapterCount}}`。
  - `list({status?, q?, limit=100, offset=0}) -> {total, items}`：摘要含进度/字数/模式/hasOutline/outlineConfirmed/plannedChapters/profileIds。
  - `remove(id) -> {deleted:true, id}`。
  - `exportProject(id, format:'txt'|'md') -> {filename, content, contentType, chapters, wordCount}`：只导出有正文章节；标题含书名、卷标题、`第 N 章 标题`（N=全局 index+1，TXT 一级/二级文本，MD 用 `#/##/###`）；无大纲时按章节顺序。

## 调用方式 / 参数 / 返回
被 `routes.projects.js` 的 `GET/POST/PATCH/DELETE /api/v1/projects`、`GET /projects/:id`、`GET /projects/:id/export` 调用；文件头由路由设置（含 `Content-Disposition: attachment; filename="project-<id>.<fmt>"; filename*=UTF-8''...` 与 `X-Export-Chapters/X-Export-WordCount`）。

## 依赖
`../core/errors.js`、`../core/ids.js`（`newId`）、`../storage/projectStore.js`、`globalTaste`、`bookStore`。

## 数据流
请求体 → 校验（含所选口味档案存在性）→ `ProjectStore.createProject`（建目录 + project/story-bible/summary/chapters/messages/autowrite 初始文件）；导出读 project+chapters+outline 拼文本。

## 示例
```js
const p = await projectService.create({ title:'雾港来信', inspiration:'等一封迟到三年的回信', profileIds:['global'], writingMode:'original', pacing:'collab', plannedChapters:3, chapterLength:800 });
const md = await projectService.exportProject(p.id, 'md');
```
测试：`tests/projects-api.test.mjs`、`tests/creation.test.mjs`（`computeProjectStats`）。

---

## 里程碑 4 增补
- **构造**：新增 `imageLibrary`（ProjectImageService，可空）。
- **exportProject(id, format)**：`format` 扩展为 `txt|md|mdzip|epub`（`assertExportable`：mdzip/epub 需至少 1 章已写，否则 400 `VALIDATION_ERROR`；txt/md 允许 0 章）。返回 `{ filename, content? , buffer?, contentType, chapters, wordCount, imageCount }`。
  - txt/md：从正文解析 `img:<imageId>` 图片标记，查作品图片库记录得到 `file`；md 图片引用写 `images/<file>`。
  - mdzip/epub：读取被引用且存在的图片文件 Buffer 组装 `Map<file, Buffer>`，调用 `buildMarkdownZip`/`buildEpub`；缺失图片不打包（EPUB 退化 `figure-missing` 段落）；不调用任何模型。
- 依赖新增 `node:fs/promises`、`./contentMarkdown.js`/`./exporter.js` 的导出构造器。
- 路由层为导出响应新增 `X-Export-Images`、`X-Export-Format` 等头（见 `api/routes.projects.js.md`）。

---

## 里程碑 5 增补
- `create` 在新建作品对象中初始化 `artStyle: null`（画图工坊默认画风；由 `ArtService.setDefaultStyle` 维护；`create`/`update` 的白名单均不接受 `artStyle`，`PATCH /projects/:id` 不会改动它）。
- `detail`/`list` 返回的作品对象自然包含 `artStyle`（详情透传完整 project；列表为精选字段，未含 artStyle——前端画图工坊读取 `GET /projects/:id` 详情）。


## v0.4.2 合并收尾增补（计划章数 ≥2 且无上限）
- _validateFields(fields, { validatePlanned = true })：plannedChapters 缺省 12；validatePlanned 时必须是整数且 >= 2（不再有 100 上限），否则抛 VALIDATION_ERROR，消息「计划章数必须是大于 1 的整数」。
- update()：仅当 patch.plannedChapters !== undefined 时按新规则校验（validatePlanned: patch.plannedChapters !== undefined）；请求未携带时保留旧值，兼容旧数据里已有的 1 或 >100 不报错。create 始终校验。
- 读取/列表/detail 不校验计划章数，旧数据可正常读取。
