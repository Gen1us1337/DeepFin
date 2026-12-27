# public/js/pages/library.js

## 职责
参考书库页（`#/library`）：四张统计卡（藏书 / 已分析 / 累计章节 / 累计字数，均由 `/books?limit=500` 真实数据计算）、筛选（全部 / 已分析 / 待分析，带计数）、书卡网格（CSS 书封、书名、作者、字数/章数、分析状态、上次分析时间、一句话摘要 `meta.analysis.overall`、示例标记）、加载/错误/空状态（空状态含「导入第一本书」「载入示例数据」）、顶部「导入书籍」按钮（打开 `importModal`）。点击书卡进入 `#/book/<id>`。

## 导出与签名
- `export async function renderLibrary(container, ctx): Promise<void>`：`ctx` 由 `app.js` 提供（`isActive()/onCleanup(fn)`）。内部：`store.loadBooks(true)` 拉取列表；`state.filter ∈ all|analyzed|pending`；`RUNNING_PHASES` 依据 `meta.analysis.status/running` 显示「分析中」；动作委托 `[data-lib-action]`：`import`、`demo`（`POST /demo/seed` → 失效缓存 + `emit('books:changed')`）、`retry`、`go-taste`、`filter-all` 及筛选按钮；书卡为 `<a href="#/book/<id>">`（或 `[data-lib-action="open-book"]`）。`onCleanup` 移除监听。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `library` 调用；不供其他模块 import。空状态按钮：`data-lib-action="import"` / `data-lib-action="demo"`；筛选按钮 `data-lib-filter="all|analyzed|pending"`。示例数据调用 `POST /api/v1/demo/seed`（返回 `{bookId,…}` 或 `{book}`，页面兼容处理）。

## 依赖
`api.js`、`store.js`、`ui.js`（`icon/esc/fmtWords/fmtNum/timeAgo/coverHtml/emptyState/errorText/toast/emit`）、`importModal.js`、`router.js`（navigate）。

## 数据流
进入页面 → 加载（`store.loadBooks(true)`）→ 失败显示错误卡 + 重试；成功按筛选渲染书卡 → 导入/示例 → `emit('books:changed')`（`app.js` 重渲染书库与侧栏）→ 重新拉取列表并刷新统计。书卡摘要优先 `book.meta?.analysis?.overall` / `book.oneLine`（后端列表字段），并截断。

## 示例
```js
// 书库渲染后 DOM：
// <a class="book-card" href="#/book/b_xxx"> <div class="cover cv-3">…</div> … </a>
```
```js
await api.post('/demo/seed', {}); store.invalidate('books','globalTaste'); emit('books:changed');
```

## 限制 / 备注
- 列表使用 `limit=500` 一次拉取用于统计/筛选（单机规模足够）；不做服务端分页。
- 书封为 CSS 生成的占位封面（按 id 哈希 `cv-1..7`），不上传/不生成图片。
- 点击书卡走 `<a href>`，刷新/直链可恢复；错误提示内联展示 `errorText`。
