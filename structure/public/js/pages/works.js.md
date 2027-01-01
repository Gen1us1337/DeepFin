# public/js/pages/works.js

## 职责
「我的作品」页（`#/works`）：统计卡（总作品数 / 原创参照 / 同人续写·改写 / 已完结或进行中）、筛选（全部 / 原创参照 / 同人续写·改写 / 已完结）、作品卡（CSS 书封、书名、状态徽标、灵感一句话、模式/节奏/每章字数/题材标签、进度条（已写章数/计划章数、字数）、最近更新时间、「打开作品 →」）、空状态（「还没有作品」+ 新建作品引导）、加载/错误重试；顶部「新建作品」按钮（打开 `workModal`）。作品卡跳转 `#/work/<id>`。

## 导出与签名
- `export async function renderWorks(container, ctx): Promise<void>`：`store.loadWorks(true)`；`state.filter ∈ all|original|fanfic|done`；`FILTERS` 数组（`{key,label,predicate}`）；动作 `[data-works-action]`：`new`（`openWorkModal()`）、`retry`、筛选按钮（`data-works-filter`）；`[data-works-action="filter-all"]` 兼容重置筛选。进度按 `project.progress?.writtenChapters / plannedChapters` 或 `chapters` 统计；空/错误态内联。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `works` 调用。新建成功后由 `workModal` 调度到 `#/work/<id>` 并 `emit('works:changed')`；本页收到 `works:changed` 时（`app.js`）以 `keepModal` 重渲染。删除作品在作品页完成后回到本页。

## 依赖
`api.js`（间接）、`store.js`、`ui.js`（`icon/esc/fmtWords/fmtNum/timeAgo/coverHtml/emptyState/errorText`）、`workModal.js`（`openWorkModal`）。

## 数据流
进入 → 加载作品列表（`GET /projects?limit=200`）→ 统计/筛选/渲染；点击新建 → workModal → 创建成功 → 跳作品页；回到列表时重新加载。点击作品卡 `<a href="#/work/<id>">`。

## 示例
```html
<button class="btn primary" data-works-action="new">新建作品</button>
<a class="work-card" href="#/work/p_xxx"> …进度条… </a>
```

## 限制 / 备注
- 进度信息来自列表摘要（`writtenChapters/plannedChapters/wordCount`）；创作台尚未上线（里程碑 4），当前作品均为 0 章进度。
- 「已完结」筛选依据 `project.status === 'completed'`；当前后端新建作品默认 `status='draft'`（或 `writing/planning`），故通常为空。
- 空状态区分「无作品」与「筛选无匹配」。

## v0.3.1 增补（作品卡删除入口）
- `workCard(w)` 改为 `<article class="work-card" data-work-card="id">`：`<a class="work-card-main">` 承载封面/标题/标签/进度；底部 `.work-foot` 独立为时间 + `.work-foot-actions`（`<a class="book-link">打开作品 →` + `<button class="card-delete" data-works-action="delete-project" data-id="id" data-delete-project="id" title/aria-label="删除作品《书名》">trash 删除</button>`）。
- import `deleteProjectFlow`、`toast`；`onClick` 改为 async，新增 `delete-project` → 从 state.works 查作品后 `await deleteProjectFlow(project)`；确认/409/404/请求禁用/toast/列表与侧栏刷新统一由 deleteFlow.js + `works:changed` 完成。
- 相关测试：tests/ui/real-ui.mjs（作品卡删除取消/409/确认、侧栏作品删除、截图）；tests/ui/desktop-smoke.mjs 不直接点击作品卡。
