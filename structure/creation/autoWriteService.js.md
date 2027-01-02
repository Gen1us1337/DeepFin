# src/creation/autoWriteService.js

## 职责
全自动连写：后台任务 `auto_write` 逐章调用 ChapterService（05）生成正文；按设置 `creation.autoConsistency`/`creation.autoStoryBible` 在每章写完后自动运行一致性自检（06）与故事圣经/滚动摘要更新（失败记 warnings；关闭或失败用本地摘要兜底）；支持暂停（下一章开始前生效）、继续、取消（AbortController 中断当前 LLM 请求，任务以 completed + `result.cancelled=true` 结束）、幂等跳过已有正文章节、状态持久化到 `autowrite.json` 并收敛陈旧 active 状态。

## 导出与签名
- `class AutoWriteService`
  - `constructor({store, tasks, chapterService, consistencyService, bibleService, outlineService, settings, llm, lock, logger?, now?})`；内存控制表 `_controls: Map<projectId,{paused,cancelled,wake,abort,taskId}>`。
  - `getState(projectId) -> state`（锁 `autowrite:<projectId>`，先 `_reconcileLocked`）：`{active,paused,cancelling,taskId,fromChapterId,currentChapterId,pendingChapterIds(从 from 起当前无正文章节),writtenChapterIds,skippedChapterIds,startedAt,updatedAt,pausedAt,completedAt,lastError,interrupted,result,warnings,task:{id,status,progress,stage,message,error,result,…}|null}`。陈旧收敛：state.active 但无控制对象且任务非 queued/running → active=false、interrupted=true、lastError TASK_INTERRUPTED（已写章节保留）。
  - `start(projectId, {fromChapterId?}) -> {task, pendingChapterIds, state}`（路由 202）：`llm.ensureConfigured`（→ 400 MODEL_NOT_CONFIGURED）；锁内：`outlineService.assertCanWrite`（无大纲 404 / collab 未确认 409）；已有运行中的 auto_write → 409 `AUTO_WRITE_IN_PROGRESS`；其它活动任务 → 409 `PROJECT_BUSY`；fromChapterId 不存在 → 404；pending=从起始章起无正文章节；先写 autowrite.json（active=true）→ 建任务 → 回填 taskId；无待写章节也建任务并很快 completed（`nothingToDo:true`）。
  - `pause(projectId) -> state`；`resume(projectId) -> state`；`cancel(projectId) -> state & {cancelling:true}`：均要求存在活动控制对象与运行中任务，否则 409 `AUTO_WRITE_NOT_ACTIVE`；pause 设置 paused 并置 autowrite.json；resume 清 paused 并唤醒等待；cancel 标记 cancelled、abort 当前章节请求并唤醒暂停。
  - `_run(projectId, ctrl, control, pendingIds) -> result`：逐章 `chapterService.generate({internal:true, signal})`（已写章节重新检查后跳过）→ consistency（开启时）→ bibleService.updateFromChapter（开启时；失败/关闭时本地摘要兜底）→ 进度阶段 `auto_write / generating / consistency / bible_update / paused / finishing`；百分比 `3 + round(92×(i+frac)/total)`；结果 `{projectId, writtenChapterIds, skippedChapterIds:[{chapterId,reason}], cancelled, nothingToDo, totalPending, warnings:[{chapterId,step,messages}]}`；结束写回 active=false、completedAt、result；异常写 lastError 并重抛（任务 failed）；finally 清理控制表。取消时若生成请求被 abort 则该章不落盘。

## 调用方式 / 参数 / 返回
路由：`POST /projects/:id/auto-write`（202 `{taskId,status,task,pendingChapterIds,state}`）、`POST .../auto-write/pause|resume|cancel`、`GET .../auto-write`。任务进度/完成可经 `GET /api/v1/tasks/:id`、SSE `/api/v1/events?channel=project:<pid>` 或 task 频道获取；活动期间手动改正文/大纲/故事圣经/作品设置由路由与 ChapterService 返回 409 `AUTO_WRITE_IN_PROGRESS`。

## 依赖
`../core/errors.js`、`../storage/projectStore.js`（`emptyAutoWrite`）、`./bibleService.js`（`localSummaryFromChapter/upsertChapterSummary`）、`chapterService`、`consistencyService`、`bibleService`、`outlineService`、`tasks`、`settings`、`llm`、`lock`。

## 数据流
autowrite.json + 控制表 → 逐章生成（chapters.json/versions）→ chapter.consistency → story-bible.json/summary.json → autowrite.json(result) + 任务结果。注意：所有内部状态组装用 `_buildState`，不在持有 `autowrite:<id>` 锁时再次进入 `getState`（避免自死锁）。

## 示例
```js
const { task, pendingChapterIds } = await autoWriteService.start(pid, {});
await autoWriteService.pause(pid);       // 下一章开始前生效
await autoWriteService.cancel(pid);      // task.result.cancelled === true
```
测试：`tests/projects-api.test.mjs`（完成/幂等/nothingToDo/关闭写后步骤/pause-resume/cancel/并发互斥/未确认/未配置）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `_assertConfigured()` 调 `this.llm.ensureConfigured('chapter.write')`（按任务校验文本模型）；逐章写作/自检/圣经更新由 `chapterService.generate` / `consistencyService.checkChapter` / `bibleService.updateFromChapter` 内部按各自任务 id（chapter.write / consistency / bible.update）解析模型与思考强度。自动连写不支持 override（使用默认任务分配）。


## v0.5.0 增补（limit / after / 一次性指令 / 新状态字段）
- 新增导出 `sanitizeAutoWriteOptions({limit, after}) -> {limit, after}`：limit 仅 'all' 或正整数（1=写完本章）；after 仅 'pause'|'cancel'，默认 pause；非法抛 400 VALIDATION_ERROR（details.field）。内部 `withAutoWriteDefaults(state)` 兼容旧 autowrite.json（缺字段补 all/pause/0/false/null）。
- `start(projectId, {fromChapterId, limit, after})`：写状态 limit/after/batchWritten=0/writtenThisRun=0/limitReached=false/afterChapterAction=null/stopReason=null；任务 meta 带 limit/after；control 增 limit/after/batchWritten/writtenThisRun/limitPaused/limitReached/afterChapter。
- `_run`：只统计本次新写完章节；generate 成功后 batchWritten++/writtenThisRun++ 并持久化；每章全部写后步骤完成后：一次性指令 pause→paused=true（stopReason=after-chapter-pause，active 仍 true）、cancel→优雅结束（after-chapter-cancel）；再检查 limit（若还有剩余可写章）：after=cancel→stopByAfter='limit-cancel'、limitReached=true；after=pause→paused=true、limitPaused=true、stopReason='limit-pause'（等 resume 唤醒）；循环顶部 sync control.batchWritten。剩余不足时自然 all-done。
- `resume`：若 limitPaused → 清零 batchWritten/limitReached、stopReason=null 后继续（新一批，额度同 limit）；手动/一次性暂停继续不清零。`pause` 设 stopReason=user-pause（若空）。`cancel`（立即取消）清 afterChapter、abort 当前请求，最终 stopReason=user-cancel、cancelled=true。
- 新增 `stopAfterChapter(projectId, action)`：action 'pause'|'cancel'|null（撤销；其它 400）；需活动 control/task（否则 409 AUTO_WRITE_NOT_ACTIVE）；写 control.afterChapter 与 state.afterChapterAction，返回 state；不打断当前生成。
- 结果/状态字段：limit、after、batchWritten、writtenThisRun、limitReached、afterChapterAction、stopReason（all-done|limit-pause|limit-cancel|after-chapter-pause|after-chapter-cancel|user-pause|user-cancel|interrupted|error）；result 同步含上述（afterChapterAction 除外）；旧字段保留。超时/异常分支 stopReason=error；陈旧收敛置 interrupted。

## v0.5.3 增补（后台自检不阻塞；不再自动更新圣经/摘要）
- 构造参数新增 `consistencyQueue = null`，保存 `this.consistencyQueue`。
- `_run` 移除开头的 `doConsistency/doBible` 与每章 await 自检/圣经更新/本地摘要兜底；每章保存后读取最新 `settings.getEffective().creation.autoConsistency !== false`：开启且有队列则 `consistencyQueue.enqueue(projectId, chapterId, { reason:'auto_write' })`（不 await），无队列则 `Promise.resolve().then(checkChapter)` fire-and-forget；关闭则不入队。
- 不再调用 `bibleService.updateFromChapter`，也不再写 summary（自动连写后摘要为空，需手动全量更新）。
- `_localSummaryFallback` 方法保留但不再被 _run 调用。
- 失败语义：入队异常只记 warning；后台自检失败由 ConsistencyQueue 记日志，不影响任务结果。

