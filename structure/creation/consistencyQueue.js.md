# src/creation/consistencyQueue.js

## 职责（v0.5.3 新增）
自动连写的后台一致性自检队列：同一项目单 worker 串行、同章去重、不阻塞下一章开写；失败只记日志/lastError 不影响写作。

## 类 ConsistencyQueue
构造：`new ConsistencyQueue({ consistencyService, logger, now = () => new Date() })`。

- `enqueue(projectId, chapterId, { reason = 'auto_write' } = {}) → { queued:boolean, reason?|position? }`：不 await 执行；若该章正在 running 或已在 pending 返回 `{queued:false}`；否则入队并启动 worker。
- `getStatus(projectId) → { running:{chapterId,reason,startedAt}|null, pending:[chapterId], lastResult:{chapterId,ok,applied,stale,versionId,at}|null, lastError:{chapterId,message,at}|null, updatedAt }`：供 `GET /api/v1/projects/:id/consistency-queue` 与前端轮询。
- `waitForIdle(projectId) → Promise<status>`：测试/脚本等待队列清空；生产路径不调用。

## 执行与失败语义
- worker 循环取 pending，调用 `consistencyService.checkChapter(projectId, chapterId, { background: true })`；结果记录到 `lastResult`；若 `stale:true` 记录 warn 日志；异常记 `lastError` + warn（继续后续任务）。
- 版本变化导致陈旧结果由 `ConsistencyService.checkChapter` 在写回时校验 `currentVersionId === versionAtStart` 拦截（返回 `{...result, applied:false, stale:true}` 不覆盖）。
- 内存队列：进程重启后丢失，章节可手动重新自检（未完成的自检不会自动续跑）。
- 依赖：`ConsistencyService`、logger、now；被 `app.js` 注入 `AutoWriteService` 与 routes；单测见 `tests/v053-upgrade.test.mjs`。
