# public/js/store.js

## 职责
前端共享数据缓存层（不是状态管理框架）：统一经 `api.js` 拉取 books / works / plugins / personas / health / globalTaste 并缓存，提供失效与 `force` 刷新、以及参考书状态分组辅助函数。所有数据来自真实 `/api/v1` 接口，不含写死 mock。

## 导出与签名
- 缓存键：`books`（`GET /books?limit=500` → 数组）、`works`（`GET /projects?limit=200` → 数组）、`plugins`（`GET /plugins` → 数组）、`personas`（`GET /personas` → 数组）、`health`（`GET /health` → 对象）、`globalTaste`（`GET /taste/global` → 对象）。
- `invalidate(...keys): void`：把指定键（或全部）置空；传未知键忽略。
- `getCached(key): any`：同步读缓存（未加载为 null）。
- `loadHealth(force=false)`、`loadBooks(force=false)`、`loadWorks(force=false)`、`loadPlugins(force=false)`、`loadPersonas(force=false)`、`loadGlobalTaste(force=false)`：命中缓存直接返回；否则调接口、规范化（数组/对象）写缓存并返回 Promise。
- `bookPhase(book): 'done'|'pending'`：`status==='analyzed' ? 'done' : 'pending'`。
- `analyzedBooks(books): Book[]`：已分析书（含示例，可用于创作口味）。
- `realAnalyzedBooks(books): Book[]`：已分析且非示例（参与全局口味归纳的真实来源书）。

## 调用方式 / 参数 / 返回
```js
import * as store from './store.js';
const books = await store.loadBooks(true);      // 强制刷新
store.invalidate('books', 'globalTaste');       // 写操作后失效
const list = await store.loadPlugins(false);    // 命中缓存
```

## 依赖
`public/js/api.js`。被 `app.js`（侧栏）、`pages/library.js`、`pages/book.js`、`pages/taste.js`、`pages/works.js`、`pages/taste`, `workModal.js`、`importModal.js`、`pages/settings.js`、`pages/plugins.js` 使用。

## 数据流
页面/弹窗首次加载 → `loadX(force)` → `api.get` → 缓存 → 返回；写操作（导入、分析完成、补充/编辑档案、新建/删除作品、安装/卸载插件、人设增删、快速重生成全局口味）→ `invalidate(...)` + `ui.emit('books:changed'|'works:changed'|'plugins:changed')` → `app.js` 重新渲染侧栏/书库或作品列表 → 页面以 `force=true` 重新拉取。

## 示例
```js
const books = await store.loadBooks(true);
const pending = books.filter(b => store.bookPhase(b) === 'pending');
const usable = await store.loadGlobalTaste(true); // { global, analyzedBooks, userSupplement, sample, hasRealGlobal }
```

## 限制 / 备注
- 缓存仅存内存，刷新即失效；不写 localStorage（除 Token 与主题）。
- 缓存的书籍数据可能与后台任务结果短暂不一致：任务完成/取消、导入、补充、编辑等路径都会主动失效并重新拉取（详见各页面）。
- 若接口返回结构异常（如缺 `items`/`plugins`），分别回落为空数组。
