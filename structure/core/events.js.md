# src/core/events.js

## 职责
进程内 SSE 事件中心：按频道维护订阅连接、广播 JSON 事件、心跳保活、连接清理与优雅关闭。为任务进度（`task:<id>` / `book:<id>` / `global`）提供实时推送基础。不做事件持久化或重放。

## 导出与签名
- `export class EventHub`
  - `constructor({ heartbeatMs = 15000 } = {})` — 启动 `setInterval` 心跳（`unref`，不阻止进程退出）。
  - `subscribe(req, res, channel) -> client | null` — 写 SSE 响应头（`Content-Type: text/event-stream; charset=utf-8`、`Cache-Control: no-cache, no-transform`、`Connection: keep-alive`、`X-Accel-Buffering: no`），立即写 `retry: 3000` 与 `: connected`；把 `{res, channel, connectedAt}` 加入频道集合；监听 `req.close`/`res.error` 自动清理；已关闭的 hub 返回 `null`。
  - `publish(channel, type, payload = {}) -> envelope` — 构造信封 `{id: ++seq, type, channel, ts, ...payload}`；若频道有订阅者，向每个连接写 `id: <id>\nevent: <type>\ndata: <JSON>\n\n`；写失败则移除该订阅者。返回信封（即使无人订阅）。
  - `subscriberCount(channel) -> number`
  - `close()` — 清心跳定时器、对所有订阅连接 `res.end()`、清空频道表、置关闭标记。
- 内部 `_heartbeat()`：向所有连接写 `: ping <ms>\n\n`。

## 调用方式 / 参数 / 返回
```js
const hub = new EventHub();
hub.subscribe(req, res, 'book:b_123');            // 路由处理器内（SSE 长连接，不要 end）
hub.publish('book:b_123', 'progress', { taskId, progress: 50, stage: 'extracting', message: '…' });
hub.close();
```
频道约定：`task:<taskId>`、`book:<bookId>`、`global`。事件类型：`created/update/progress/completed/failed`（任务），另由路由直接写 `ready`/`snapshot` 帧到单个连接（不经 `publish`）。

## 依赖
无内部依赖（Node HTTP ServerResponse/IncomingMessage 接口）。被 `app.js` 创建（单例，传入 `TaskManager` 与路由），被 `tests/core.test.mjs` 直接测试（无订阅者时 publish 信封）。

## 数据流
`TaskManager._emit` → `hub.publish` → 遍历频道订阅者写 SSE 帧；客户端断开 → `req.close` → 从频道集合移除。心跳定时向所有连接写注释行。

## 示例
```js
// 路由：GET /api/v1/events
services.hub.subscribe(req, res, channel);
res.write(`event: ready\ndata: ${JSON.stringify({ type: 'ready', channel, ts: new Date().toISOString() })}\n\n`);
```

## 限制 / 备注
事件不缓存/不重放（重连后丢失旧事件，用 `/tasks/:id/events` 的 `snapshot` 或轮询）；无背压控制；`publish` 只对已连接订阅者写，未连接时事件静默丢弃。`res.write` 的异常被吞掉并移除订阅者；心跳间隔默认 15s。
