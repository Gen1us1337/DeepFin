# src/creation/outlineService.js

## 职责
大纲服务：04 生成（后台任务 `outline_generate`，SSE/轮询进度）、读取视图（叠加章节实时状态）、用户 PUT 编辑（改标题/目标/增删章节/卷）、确认；生成/编辑同步 `chapters.json`（保留已有章节 id 的正文与版本）并初始化/同步故事圣经；`assertCanWrite` 统一校验（无大纲 404、collab 未确认 409）。

## 导出与签名
- `makeChapterRecord(input, nowIso) -> chapter`：`{id:'c_...', index, volumeTitle, title, goal, keyEvent, endHook, targetWords, status:'pending', content:'', wordCount:0, currentVersionId:null, consistency:null, createdAt, updatedAt, generatedAt:null}`。
- `class OutlineService`
  - `constructor({store, llm, settings, globalTaste, bookStore, bibleService, tasks, lock, logger?, now?})`。
  - `startGenerate(projectId, {instructions?}) -> task`：`llm.ensureConfigured`；锁 `outline:<projectId>`；作品有活动任务 → 409 `PROJECT_BUSY`；创建任务 type `outline_generate`，meta `{projectId,title,broadcastProgress:false}`（project 频道）。
  - `_runGenerate(projectId, ctrl, {instructions, signal})`：04 提示词（`buildOutlineMessages`；模式标签、口味档案、同人原书材料 `buildSourceRefsForOutline`、原创风格参照、`预计 N 章 / 每章 M 字`）→ `chatJson(temperature 0.5, maxTokens 8192, timeoutMs 240000, retries 1)` → `sanitizeOutline`（无效 JSON/结构 → 重试一次，仍失败抛 502 `MODEL_BAD_RESPONSE`）；生成卷 id `v_...`、章节 id `c_...`、全局 index；`confirmedAt`：pacing=auto 自动确认，collab 为 null；替换 chapters.json、清理被移除章节的版本文件（`deleteVersions`）、保存 outline、初始化 story-bible（保留旧历史/图片）、重置 summary、project.status→writing。任务结果 `{projectId, chapterCount, volumeCount, confirmedAt, requiresConfirm, warnings, model}`。
  - `getOutlineView(projectId)`：无大纲 → 404 `OUTLINE_NOT_FOUND`；每章叠加 `status/wordCount/hasContent`。
  - `updateOutline(projectId, body)`：只允许 `volumes/storyCore/mainPlot/foreshadowing`；volumes 1..20 卷、每卷 ≥1 章、总章 ≤100、每章 title 必填≤120、targetWords 100..10000（默认作品 chapterLength）、id 可复用（重复 id → 400）；保留同 id 章节正文/版本并删除被移除章节的版本；collab 编辑后 `confirmedAt=null`、auto 自动确认；storyCore/mainPlot/foreshadowing 同步到 story-bible 并写 history `outline_edit`；返回视图。
  - `confirm(projectId)`：无大纲 404；设置 `confirmedAt`（已有则保留）、updatedAt；project.status planning→writing；返回视图。
  - `assertCanWrite(project, outline)`：无大纲 → 404 `OUTLINE_NOT_FOUND`；`pacing==='collab' && !confirmedAt` → 409 `OUTLINE_NOT_CONFIRMED`。

## 调用方式 / 参数 / 返回
路由：`POST /projects/:id/outline/generate`（202 `{taskId,status,task}`）、`GET /projects/:id/outline`、`PUT /projects/:id/outline`、`POST /projects/:id/outline/confirm`；`ChapterService`/`AutoWriteService` 调用 `assertCanWrite`。

## 依赖
`../core/errors.js`、`../core/ids.js`、`./prompts.js`、`./validate.js`、`./context.js`、`../storage/projectStore.js`、`llm`、`settings`、`globalTaste`、`bookStore`、`bibleService`、`tasks`、`lock`。

## 数据流
项目 + 口味档案 + 原书素材 → 04 → JSON 清洗 → outline.json + chapters.json + story-bible.json + summary 重置 + versions 清理；PUT 反向同步。

## 示例
```js
const task = await outlineService.startGenerate(pid, { instructions:'突出旧钟与船票' });
const view = await outlineService.getOutlineView(pid);   // view.volumes[0].chapters[i].status
```
测试：`tests/creation.test.mjs`、`tests/projects-api.test.mjs`（生成/编辑/确认/自动确认/未确认拦截）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `startGenerate(projectId, {instructions, override=null})`：`ensureConfigured('outline', override)`；override 随任务 runner 传入 `_runGenerate`。
- `_chatOutline(messages, {signal, override=null})`：`chatJson({taskId:'outline', override, temperature:0.5,maxTokens:8192,timeoutMs:240000,retries:1,signal})`；生成/清洗/保存/确认逻辑不变。



## v0.4.2 合并收尾增补（大纲上限随计划章数放宽）
- generateOutline：sanitizeOutline 传入 maxChapters = Math.max(100, plannedChapters, 0)、maxVolumes = Math.max(20, maxChapters)，填 200 章不再被截到 100 章。
- updateOutline：maxChapters = Math.max(100, plannedChapters, 既有大纲章节数)、maxVolumes = Math.max(20, maxChapters, 既有卷数)；校验 volumes.length > maxVolumes → 400「最多 N 卷」，idx >= maxChapters → 400「总章节数不能超过 N」；注释同步。
