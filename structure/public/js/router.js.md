# public/js/router.js

## 职责
极简 hash 路由：解析 `#/library`、`#/book/<id>`、`#/taste`、`#/works`、`#/work/<id>`、`#/settings`、`#/plugins`（未知路由回退 `library`），监听 `hashchange` 调用页面渲染回调；支持跨路由的待滚动目标（如从任何页面点击「模型 API」跳到设置并滚到对应分区）。

## 导出与签名
- `parseHash(hash = window.location.hash): {name: string, id?: string, raw: string}`：去掉前导 `#`/`/`；`book/<id>`、`work/<id>` 解析出 `id`（保留原始值，调用方负责解码/转义）；空或未知 name → `{name:'library'}`；`raw` 为原始片段。
- `currentRoute(): {name, id?, raw}`：`parseHash()` 的当前值。
- `navigate(path): void`：规范化为 `#...` 后赋给 `location.hash`（相同 hash 不重复触发）。
- `startRouter(handler: (route) => void): () => void`：先调用一次 `handler(currentRoute())`，再监听 `hashchange`；返回停止监听函数（测试/清理用）。
- `setPendingScroll(id: string)` / `takePendingScroll(): string|null`：设置/取出并清空「路由切换后要滚到的元素 id」。

## 调用方式 / 参数 / 返回
```js
import { navigate, startRouter, setPendingScroll } from './router.js';
navigate('/book/' + encodeURIComponent(id));   // #/book/...
setPendingScroll('sec-api'); navigate('/settings');
startRouter((route) => renderCurrent({ scrollTop: true }));
```

## 依赖
浏览器 `window.location`、`window.addEventListener('hashchange')`。无其他模块依赖；被 `app.js` 及页面/弹窗（导航）使用。

## 数据流
用户点击 `<a href="#/…">` 或调用 `navigate` → hash 变更 → `hashchange` → `startRouter` 回调 → `app.js` `renderCurrent()` 解析当前路由、清理旧页面、渲染新页面与侧栏；`app.js` 启动时在无 hash 情况下用 `history.replaceState` 写入 `#/library`。

## 示例
```js
parseHash('#/book/b_abc123') // { name:'book', id:'b_abc123', raw:'book/b_abc123' }
parseHash('#/unknown')       // { name:'library', raw:'unknown' }
```

## 限制 / 备注
- 仅支持 hash 路由，直链刷新不依赖服务端重写；`navigate` 接受带或不带 `#`/前导 `/`。
- 路由参数仅 `id` 一段，不做嵌套匹配；页面内部 tab/弹窗状态不入 URL（本里程碑范围）。

---

## 里程碑 5 增补
- `ROUTES` 新增 `{ name:'art', re:/^\/art\/?$/ }`（`#/art`，可带 `?project=<id>` 查询串；`parseHash` 仍以 `?` 截断返回 `hash:'#/art'`，页面可自行从 `location.hash` 读取查询参数）。其他路由不变。
