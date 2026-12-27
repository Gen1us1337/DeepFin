# src/core/router.js

## 职责
零依赖的极简路径路由器：支持 `/a/:param/b` 与尾部通配 `*`；匹配时返回已解码参数与允许方法（用于 405 + `Allow` 头）；不做中间件/正则路由/查询解析（查询由调用方从 URL 取）。

## 导出与签名
- `export class Router`
  - `constructor()` — `routes: Array<{method, pattern, regex, keys, wildcard, handler}>`。
  - `add(method, pattern, handler) -> this` — 将 pattern 段编译为正则：`:name` → `([^/]+)`（`keys` 记录名字）；`*` 整段 → `(.*)`；其余转义；允许末尾可选 `/`。
  - `get/post/put/patch/delete(pattern, handler) -> this` — `add` 的便捷方法。
  - `match(method, pathname) -> {handler, params, pattern} | {methodNotAllowed:true, allowed:string[]} | null` — 路径不存在 → null；路径匹配但方法不匹配 → `{methodNotAllowed:true, allowed}`（去重、按注册顺序）；匹配时逐个 `decodeURIComponent` 参数（失败保留原字符串）。
- `handler(ctx)` 的 `ctx` 由 `app.js` 传入：`{ req, res, params, query: URLSearchParams, url, services, app }`；handler 负责发送响应（或抛 `AppError`）。SSE handler 不结束响应。

## 调用方式 / 参数 / 返回
```js
const router = new Router();
router.get('/api/v1/books/:id', handler);
router.patch('/api/v1/books/:id', handler);
const m = router.match('DELETE', '/api/v1/books/b_1');  // { methodNotAllowed:true, allowed:['GET','PATCH'] }
```

## 依赖
无内部/外部依赖。`app.js` 持有实例并调用 `registerRoutes(router, services)`（`src/api/routes.js`）；`tests/core.test.mjs` 覆盖参数/通配/405。

## 数据流
请求 `method` + URL `pathname` → 顺序遍历路由（先注册先匹配）→ 命中返回 handler/params；`app.handle` 负责鉴权、执行 handler 与错误处理。

## 示例
```js
const r = new Router();
r.get('/api/v1/files/*', () => 'files');
r.match('GET', '/api/v1/files/a/b').handler(); // 'files'
```

## 限制 / 备注
路由按注册顺序线性匹配（路由数少，无性能问题）；不支持可选段、正则约束、同一路径多通配符组合；`pathname` 应为未解码的 URL pathname（参数在 match 内解码；若参数含 `%2F`，解码后成为 `/` 但不会再分词——使用 route 参数前业务层自行校验格式）。HTTP 方法大小写不敏感（转大写）。
