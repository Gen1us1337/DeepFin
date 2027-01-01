# src/storage/projectStore.js

## 职责
作品数据仓库：`data/projects/<projectId>/` 下的全部文件读写与原子写；id/文件名白名单校验与媒体路径穿越防护；写操作统一经 `KeyedLock('project:<id>')` 串行（读直接读盘，原子写保证不读半文件）。

## 数据布局
`project.json`、`outline.json`、`story-bible.json`、`chapters.json`、`summary.json`、`messages.json`、`autowrite.json`、`versions/<chapterId>.json`（数组，每章最多 200 版）、`images/<fileName>`（只接受 `[A-Za-z0-9][A-Za-z0-9._-]{0,119}` 且扩展名 png/jpg/jpeg/webp、文件名不含 `..`、解析后必须位于 images 目录内）。

## 导出与签名
- `emptyStoryBible(projectId) -> bible`（schemaVersion 1、storyCore/mainPlot 空、characters/world/timeline/foreshadowing/history 空结构）；`emptySummary(projectId) -> {schemaVersion, projectId, bookSummary:'', chapterSummaries:[], updatedAt:null}`；`emptyAutoWrite() -> state`（active/paused/cancelling/taskId/fromChapterId/currentChapterId/pendingChapterIds/writtenChapterIds/skippedChapterIds/startedAt/updatedAt/pausedAt/completedAt/lastError/interrupted/result）。
- `class ProjectStore`
  - `constructor({projectsDir, lock, logger?, now?})`；`init()`（确保目录）。
  - 作品：`getProject(id)`（不存在/非法 id → 404 `PROJECT_NOT_FOUND`）、`projectExists(id)`、`listProjects()`（按 updatedAt 降序，损坏目录 warn 跳过）、`createProject(project)`（建目录 + images/versions + 初始 project/story-bible/summary/chapters/messages/autowrite）、`mutateProject(id, mutator)`（锁内读改写并更新 updatedAt）、`saveProject(project)`、`deleteProject(id)`（递归删除目录）。
  - 大纲：`getOutline(id)`（无 → null；作品不存在 404）、`saveOutline(id, outline)`。
  - 圣经：`getBible(id)`（缺失补空）、`saveBible(id, bible)`、`mutateBible(id, mutator)`。
  - 章节：`getChapters(id)`、`getChapter(id, chapterId)`（404 `CHAPTER_NOT_FOUND`）、`mutateChapters(id, mutator)`（锁内读改写）、`saveChapters(id, chapters)`。
  - 版本：`getVersions(id, chapterId)`、`appendVersion(id, chapterId, version)`（锁内追加，超过 200 截掉最旧）、`getVersion(id, chapterId, versionId)`（404 `VERSION_NOT_FOUND`）、`deleteVersions(id, chapterIds)`。
  - 消息：`getMessages(id)`、`appendMessage(id, message)`。
  - 摘要：`getSummary(id)`、`saveSummary(id, summary)`、`mutateSummary(id, mutator)`。
  - 自动连写：`getAutoWrite(id)`（缺省合并 emptyAutoWrite）、`saveAutoWrite(id, state)`、`mutateAutoWrite(id, mutator)`。
  - 图片：`imagesDir(id)`、`versionsDir(id)`、`resolveImagePath(id, fileName) -> absPath|null`（纯校验，不访问磁盘）、`writeImage(id, fileName, buffer)`（非法 → 400 `IMAGE_INVALID`）、`imageExists(id, fileName)`。
- 锁约定：**不要在 `mutateChapters`/`mutateProject`/`mutateBible` 的锁内再调用同样获取 `project:<id>` 锁的方法**（`KeyedLock` 不可重入，会死锁）；需要时先完成一个 mutator，再单独调用 `appendVersion` 等（如 ChapterService._commit）。

## 依赖
`node:fs/promises`、`node:path`、`../core/atomic.js`、`../core/errors.js`、`../core/lock.js`（`lock` 实例由 app 注入）。

## 示例
```js
const store = new ProjectStore({ projectsDir, lock, logger });
await store.createProject(project);
await store.mutateChapters(pid, (arr) => { arr[0].status = 'done'; });
await store.appendVersion(pid, cid, version);
store.resolveImagePath(pid, '../project.json'); // null
```
测试：`tests/creation.test.mjs`（初始文件、媒体白名单、越界、版本上限 200、删除）；其余经 API 测试间接覆盖。

---

## 里程碑 4 增补
- `createProject` 初始化 `images.json`（`{ schemaVersion:1, images:[] }`）与（按需创建的）`images/` 目录。
- 新增 `getImageIndex(id) -> {schemaVersion, images}`（不存在时返回空索引并确保文件）、`mutateImageIndex(id, mutator)`（作品锁内读-改-原子写 `images.json`）、`deleteImageFile(id, fileName)`（只删 `images/` 内白名单文件，防路径穿越）。
- 作品删除时随作品目录一并移除图片库；`getChapters`/`getChapter` 等既有读写不变。

## v0.3.1 增补（删除失败明确报错 + 残留校验）
- import `exists`；`deleteProject(id)` 仍持项目锁校验项目（404 PROJECT_NOT_FOUND）后删除整个作品目录（project.json/outline/story-bible/chapters/versions/images 等）；新增 try/catch 包装 removePath 失败为 AppError `INTERNAL_ERROR`(500)「删除作品目录失败：文件可能被占用或权限不足，请关闭占用后重试」，删除后目录仍存在 → 500「…目录仍有残留文件…」；成功返回 project。

## v0.5.0 增补（autowrite.json 新字段）
- `emptyAutoWrite()` 新增默认：`limit:'all'、after:'pause'、batchWritten:0、writtenThisRun:0、limitReached:false、afterChapterAction:null、stopReason:null`（旧文件缺字段由 autoWriteService.withAutoWriteDefaults 补齐）。

