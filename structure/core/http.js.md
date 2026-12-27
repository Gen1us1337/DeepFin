# src/core/http.js

## 职责
HTTP 通用工具：安全响应头、JSON 响应/统一错误、有上限的请求体读取、查询参数解析、静态文件安全路径解析与静态服务（含 HTML CSP）。

## 导出与签名
- `export const MIME_TYPES` — 扩展名 → MIME（html/js/mjs/css/json/svg/png/jpg/webp/gif/ico/txt/md/woff2/map；未知 → `application/octet-stream`）。
- `export function applySecurityHeaders(res, { isHtml = false } = {})` — `X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-origin`、`Permissions-Policy`；CSP：HTML 为 `default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`，其它为 `default-src 'none'; frame-ancestors 'none'`。
- `export function sendJson(res, status, payload, extraHeaders = {}) -> void` — 设置 `Content-Type: application/json; charset=utf-8`、`Content-Length`、`Cache-Control: no-store` 并结束；`headersSent` 时只 `end()`。
- `export function sendOk(res, data, status = 200, extraHeaders = {}) -> void` — `{ok:true,data}`。
- `export function sendError(res, err, { logger } = {}) -> void` — `AppError` 按其 `status` + `toJSON()` 发送；否则 `logger.error` 并发送 500 `INTERNAL_ERROR`（不泄露堆栈）。
- `export function readRawBody(req, { limit = 1MB } = {}) -> Promise<Buffer>` — 预检 `content-length`；流式累计超过上限即 `PAYLOAD_TOO_LARGE`(413, `details.limit`)、`req.resume()` 丢弃剩余；`aborted` → `BAD_REQUEST`；`error` 透传。空体返回空 Buffer。
- `export async function readJsonBody(req, { limit = 1MB } = {}) -> Promise<object>` — 读体；空体 → `{}`；非法 JSON → `BAD_REQUEST`(400)；非对象（null/数组/原始值）→ `BAD_REQUEST`。
- `export function queryObject(searchParams) -> Record<string,string>` — 查询参数单值对象（保留最后一个同名值）。
- `export function resolveStaticPath(publicDir, pathname) -> string | null` — `decodeURIComponent` 失败/含 NUL/盘符样式 `C:`/任一段为 `..`/解析结果越出 `publicDir` → `null`；反斜杠按 `/` 处理；返回绝对路径（根路径返回 `publicDir`）。
- `export async function serveStatic(req, res, { publicDir, pathname }) -> Promise<boolean>` — 仅 GET/HEAD；`/api` 前缀返回 false；解析路径 → 目录补 `index.html` → 读文件 → `applySecurityHeaders(res,{isHtml})` → 200（HTML `Cache-Control: no-cache`，其余 `public, max-age=60`）；HEAD 不发 body；未命中返回 false；不处理 Range/ETag。
- `export function parseBool(value, fallback=false) -> boolean` — `1/true/yes/on` 为真。
- `export function parseIntParam(value, fallback, { min=0, max=MAX_SAFE_INTEGER } = {}) -> number` — 空值返回 fallback；非整数或越界抛 `VALIDATION_ERROR`(400)。

## 调用方式 / 参数 / 返回
```js
import { readJsonBody, sendOk, sendError, serveStatic } from '../core/http.js';
const body = await readJsonBody(req, { limit: 64 * 1024 });
sendOk(res, { taskId: task.id }, 202);
if (!(await serveStatic(req, res, { publicDir, pathname }))) sendError(res, new AppError('NOT_FOUND', '资源不存在', { status: 404 }));
```

## 依赖
Node 内置 `fs/promises`、`path`；`./errors.js`。被 `app.js` 与 `api/routes.js` 广泛使用；`tests/core.test.mjs` 覆盖 `resolveStaticPath` 穿越拒绝与参数解析。

## 数据流
请求 → `readRawBody`/`readJsonBody`（带 `limit`）→ 路由业务；响应 → `sendOk/sendError`（统一包裹与安全头）。静态：`app.handle` → `serveStatic` → 读 `public/` 下文件（越界路径解析为 null → 404）。

## 示例
```js
resolveStaticPath('public', '/index.html');       // <root>/public/index.html
resolveStaticPath('public', '/..%2fpackage.json'); // null
parseIntParam('10', 1, { min: 1, max: 50 });      // 10
```

## 限制 / 备注
`readRawBody` 为内存读取；multipart 分帧由 `multipart.js` 处理。`sendError` 假定 `res` 尚未发送响应头（已发送时直接 `end()`）。静态服务不设 `Content-Security-Policy` 以外的额外缓存校验；没有 gzip/压缩。
