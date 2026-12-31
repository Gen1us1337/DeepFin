# src/core/tasks.js

## 职责
后台任务管理（`book_analysis`、`taste_rebuild`）：创建任务、异步执行 runner、维护进度/阶段/结果/错误、持久化到 `data/tasks/<taskId>.json`、通过 `EventHub` 广播事件；启动时恢复任务列表并把未完成任务标记为 `interrupted`。不做取消/暂停/重试队列。

## 导出与签名
- `export class TaskManager`
  - `constructor({ tasksDir, hub, logger, now = () => new Date() })`
  - `init() -> Promise<void>`（幂等）：确保目录；逐个读取 `*.json`，损坏文件跳过并 warn；非终态（非 `completed/failed/interrupted`）任务改为 `status:'interrupted'`、`error:{code:'TASK_INTERRUPTED', message:'服务重启，任务已中断，请重新发起'}`、`finishedAt/updatedAt` 更新。
  - `create(type, meta = {}) -> task` — 创建 `queued` 任务：`{id:newId('t',6), type, status:'queued', progress:0, stage:'queued', message:'', meta, result:null, error:null, createdAt, updatedAt, startedAt:null, finishedAt:null}`；异步落盘并发布 `created`。
  - `update(id, patch, eventType='update', extra={}) -> Promise<task|null>` — 浅合并字段 + `updatedAt` → 落盘 → 广播。
  - `progress(id, {percent, stage, message, ...extra}={}) -> Promise<task|null>` — 夹取 percent 到 0–100 取整；设置 `status:'running'`、首次 `startedAt`；落盘并发布 `progress`。
  - `complete(id, result) -> Promise<task|null>` — `status:'completed'`、`progress:100`、`result`、`finishedAt`；发布 `completed`（extra 带 `result`）。
  - `fail(id, error) -> Promise<task|null>` — `status:'failed'`；错误归一化 `{code, message, details?}`（非对象 → `TASK_FAILED`）；发布 `failed`（extra 带 `error`）。
  - `startTask(type, meta, runner) -> Promise<task>` — `await init()` → `create` → 构造 `ctrl = { taskId, progress(percent, stage, message, extra?), update(patch, eventType, extra) }` → 微任务中执行 `progress(1,'starting','任务开始')` → `await runner(ctrl)` → 若未被标失败则 `complete(result)`；任何异常 `fail(err)` 并记录 error 日志。立即返回 queued 任务（runner 后台执行）。
  - `get(id) -> task | null`
  - `list({ type, status, bookId, limit=50, offset=0 } = {}) -> { total, items }`（按 `createdAt` 倒序；`bookId` 匹配 `meta.bookId`）
  - `activeForBook(bookId) -> task | null`（该书 `queued`/`running` 的任务）
  - `waitFor(id, { timeoutMs=60000, intervalMs=25 }) -> Promise<task>`（测试/内部；等到终态，超时抛 Error）
  - `flush() -> Promise<void>`（等待所有挂起的落盘写，测试清理/关闭前调用）
- 内部 `_persist` 对同一任务串行化写；`_emit` 发布：`hub.publish('task:'+id, type, payload)`、若有 `meta.bookId` 再发 `book:<id>`、`global`（`meta.broadcastProgress===false` 且 `type==='progress'` 时不发）。payload：`{taskId, taskType, status, progress, stage, message, ...extra}`。

## 调用方式 / 参数 / 返回
```js
const task = await tasks.startTask('book_analysis', { bookId, title, updateGlobal: true }, async (ctrl) => {
  await ctrl.progress(10, 'extracting', '分块抽取 1/3');
  return { done: true };
});
const final = await tasks.get(task.id);   // 或 GET /api/v1/tasks/:id 轮询 / SSE
```
`runner` 返回的值作为任务 `result`；抛出的 `AppError` 的 `code/message/details` 进入 `task.error`。

## 依赖
`./ids.js`、`./atomic.js`（`atomicWriteFile`、`ensureDir`）；`hub`（EventHub）、`logger`。被 `app.js` 创建；`BookAnalyzer`、`taste/rebuild` 路由调用 `startTask`；API 路由调用 `list/get/activeForBook`。

## 数据流
`startTask` → `data/tasks/<id>.json` 写 → EventHub `task:<id>` / `book:<id>` / `global` → SSE 客户端；重启 `init()` 读取任务文件 → 非终态转 `interrupted`。`progress` 每次都会写盘（可能较多；测试关闭 fsync）。

## 示例
```js
const failed = await tasks.startTask('demo', {}, async () => { throw new AppError('MY_CODE', '出错了'); });
await tasks.waitFor(failed.id);   // status 'failed', error.code 'MY_CODE'
```

## 限制 / 备注
无 cancel/abort；无并发上限；`startTask` 立即返回（HTTP 202 中 `status` 可能已是 `running`）；`meta.broadcastProgress` 仅影响 `global` 频道（`taste_rebuild` 使用）。任务 `result`/`error` 不裁剪大小；保留全部历史任务文件（后续里程碑可加清理）。

## 里程碑 2 增补
- `_emit(task, event, extra)` 在原有频道外，当任务 `meta.projectId` 存在时额外发布到 `project:<projectId>` 频道（大纲生成任务、`auto_write` 任务均带 meta.projectId，供作品页订阅）。
- `list({type,status,bookId,projectId,limit,offset})` 新增按作品过滤（`task.meta?.projectId === projectId`）。
- 新增 `activeForProject(projectId, type = null)`：返回该作品首个 `queued|running` 的任务（可按 type 过滤），供大纲生成、自动连写、手工修改互斥判断。
- 任务结果/取消语义不变；自动连写取消以任务 `completed` + `result.cancelled=true` 表达（非 failed）。

## 里程碑 3 增补（任务取消 · 终态 `cancelled`）
- `TERMINAL` 新增 `'cancelled'`；`TaskManager` 新增 `_controllers` 映射（taskId → AbortController）与 `async cancel(id)`：
  - 不存在 → 404 `TASK_NOT_FOUND`；任务已是终态 → 幂等返回 `{ task, cancelled: false }`；
  - 仅允许 `CANCELLABLE_TASK_TYPES = ['book_analysis','taste_rebuild']`；其它任务类型抛 400 `VALIDATION_ERROR`；
  - 取消 = 立即把任务置 `cancelled` 终态、`updatedAt/finishedAt`、写持久化、emit `'cancelled'` 事件（SSE `task`）并 `controller.abort()`；返回 `{ task, cancelled: true }`；
  - `startTask` 把 `signal` 注入 `ctrl.signal` 传给 runner；`progress()`/`complete()`/`fail()` 对已终态任务不再覆盖（`cancelled` 不会被迟到的结果复活）；runner 被 abort 后若任务已是 `cancelled` 则不写 `failed`。
- 新增导出 `throwIfCancelled(signal)`（`signal.aborted` 时抛 `AppError(TASK_CANCELLED)`）与 `CANCELLABLE_TASK_TYPES`。
- 事件：`cancel(id)` emit `'cancelled'`；`EventHub` 订阅者收到 `task` 快照（status=cancelled）。测试：`tests/frontend-api.test.mjs`。

---

## v0.2.0 阶段 2 增补（进度写盘节流 / chapter_analysis 可取消）
- 'CANCELLABLE_TASK_TYPES' 增加 'chapter_analysis'（现为 'book_analysis'、'chapter_analysis'、'taste_rebuild'）。
- 'TaskManager' 构造函数新增 'progressPersistIntervalMs = 1000'（0 = 每次写盘）；新字段 '_progressPersistAt'（每任务上次进度写盘时间）、'_dirty'（被节流的脏进度任务集合）。
- 'progress(id,{percent,stage,message,...extra})'：内存状态与 '_emit' 每次更新；写盘条件 = 'extra.forcePersist' 或阶段变化 或 该任务首次进度 或 间隔 ≤0 或 距上次写盘 ≥ 间隔；不写盘时加入 '_dirty'；'extra.forcePersist' 不进入事件 payload。终态（已完成/失败/取消）由 'complete/fail/cancel' 清除 '_dirty/_progressPersistAt' 并必定落盘。
- 'flush()'：先对所有 '_dirty' 任务执行一次 '_persist'（落盘最新内存状态），再等待全部挂起写；优雅关闭（'app.close'）与测试清理调用。'init()' 行为不变（非终态任务标 'interrupted'）。
- 测试：'tests/chapter-analysis-v2.test.mjs'（节流 60s：磁盘停留 40、内存 45、事件 6+、flush 后 45、完成后 completed/100/result）、旧 'core.test.mjs'/'frontend-api.test.mjs' TaskManager 用例。
