# public/js/api.js

## 职责
统一 API 客户端（ES 模块）：封装 `fetch`（JSON 自动序列化/解析、统一错误对象、401 广播）、multipart 上传、API Token 的本地保存与自动携带（`Authorization: Bearer`，SSE/媒体用 `?token=`）、任务订阅（SSE 优先，失败自动回退轮询）与取消。

## 导出与签名
- `class ApiError extends Error`：字段 `status`、`code`、`message`、`details`、`payload`；`errorText(err)` 可识别 `code === 'MODEL_NOT_CONFIGURED'`。
- `hasToken(): boolean`、`getToken(): string`、`setToken(value)`：Token 存 `localStorage['deepfin.apiToken']`（仅本机浏览器），空值移除。
- `withToken(path): string`：给 SSE / 图片 URL 追加 `?token=`（已有查询参数用 `&`）。
- `mediaUrl(url): string`：相对媒体路径转同源绝对路径并按需附 token（`<img>` 用）。
- `request(path, {method='GET', body, rawBody, headers={}, signal}): Promise<any>`：`path` 为 `/api/v1` 之后的部分（如 `/books`）；`body` 存在则 JSON 序列化并设 `Content-Type: application/json`；`rawBody` 允许直接传字符串；带 token 时附 `Authorization`；`res.status === 401` 时派发 `window` 事件 `deepfin:auth-required`；非 2xx 抛 `ApiError(message = payload.error.message 或 HTTP 状态, {status, code, details, payload})`；204 返回 null；非 JSON 返回文本。
- `upload(path, formData, {signal}={}): Promise<any>`：POST multipart（不手设 Content-Type，由浏览器带 boundary），同样带 token 与统一错误。
- `verifyToken(candidate): Promise<any>`：用候选 token 请求 `/settings`（不依赖本地已存 token），失败抛 `ApiError`（401 → 「API Token 无效」）；成功后由调用方 `setToken`。
- 便捷方法：`get(path, opts)`、`post(path, body={}, opts)`、`put(path, body={}, opts)`、`patch(path, body={}, opts)`、`del(path, opts)`（均返回 Promise）。
- `isTerminalStatus(status): boolean`：`completed/failed/cancelled` 等终态。
- `subscribeTask(taskId, {onTask, onDone, onError}): () => void`：先 `GET /tasks/:id` 取快照并回调 `onTask`；非终态用 `EventSource('/api/v1/tasks/:id/events?token=…')` 接收 `snapshot`/`progress`/`task` 等事件；`EventSource.onerror` 或不可用时自动回退每 800ms 的轮询；终态调用 `onDone(task)` 并关闭连接/定时器；返回取消订阅函数（关闭 ES、清定时器、标记停止）。
- `cancelTask(taskId): Promise<any>`：`POST /tasks/:id/cancel`。

## 调用方式 / 参数 / 返回
```js
import * as api from './api.js';
const data = await api.get('/books?limit=500');          // { items, total }
await api.put('/settings', { theme: 'dark' });
const un = api.subscribeTask(task.id, { onTask(t){…}, onDone(t){…}, onError(e){…} });
un(); // 离开页面时取消订阅（不取消服务端任务）
```
路径以 `/api/v1` 为根；所有方法失败都抛 `ApiError`，页面用 `errorText(e)` 转中文提示。

## 依赖
浏览器全局 `fetch`、`EventSource`、`localStorage`、`window` 事件；无第三方库。被 `store.js` 与全部 `pages/*`、`importModal.js`、`workModal.js`、`app.js` 使用。

## 数据流
页面/弹窗 → `api.*` → 同源 `/api/v1/*`（普通请求带 `Authorization`）→ 后端统一 `{ok:true,data}` 或 `{ok:false,error}` → 解包 `data` 返回或抛 `ApiError`；401 → `window` 派发 `deepfin:auth-required` → `app.js` 弹鉴权框 → `verifyToken` 通过后 `setToken` 并重渲染当前页。任务：`POST` 启动 → 返回 `task.id` → `subscribeTask` 读取快照/SSE/轮询 → 终态回调页面刷新数据。

## 示例
```js
try { const profile = await api.get(`/books/${id}/profile`); }
catch (err) { if (err.code === 'MODEL_NOT_CONFIGURED') toast(errorText(err), 'warn'); }
const es = api.subscribeTask(taskId, { onTask: t => setWidth(t.progress), onDone: () => refresh() });
```

## 限制 / 备注
- Token 以明文保存在本机浏览器 localStorage（设计取舍：本地单机应用，便于刷新后继续访问；请勿在共享电脑保留令牌）。
- 未启用 Token 时不发送 `Authorization`；启用后前端自身靠本地保存的令牌工作；换浏览器需要「设置 → 应用间通信 → 粘贴已有 Token」或重置 Token。
- `subscribeTask` 自动回退轮询，兼容 SSE 被代理/断线；每次收到终态只调用一次 `onDone`。
- 不打印密钥；请求体/响应仅用于界面渲染，不写日志。
