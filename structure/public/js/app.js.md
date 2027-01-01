# public/js/app.js

## 职责
正式前端入口与外壳：初始化主题、hash 路由驱动、渲染左侧边栏（品牌、5 项主导航、当前板块列表、底部主题切换与本地声明）、按路由挂载页面模块、页面切换时清理旧监听/SSE、全局错误边界、事件总线监听（books/works/plugins changed、shell:refresh）、401 鉴权弹窗（输入/验证 API Token 后保存到本机并重渲染当前页）。

## 导出与签名
无导出（模块入口，由 `index.html` `<script type="module">` 加载）。内部：
- 路由表 `PAGES = {library, book, taste, works, work, settings, plugins}`；`NAV` 为 5 项主导航。
- `initTheme()`：启动即应用主题。
- `renderSidebar()`：按当前路由板块渲染侧栏；`library` 板块读取 `store.loadBooks`（列出「我的参考书」+ 导入书籍按钮）；`works` 读取 `store.loadWorks`（作品目录 + 新建作品）；`taste` 列出真实已分析来源书；`plugins` 读取 `store.loadPlugins`；`settings` 显示设置分区快捷跳转（`data-side-action="scroll-to"` → 定位 `sec-api/sec-people/sec-look/sec-connect/sec-about`）。底部主题切换（`data-side-action="theme"`）与 `本地运行 · 数据仅存本机`。
- `renderCurrent({scrollTop=true, keepModal=false})`：递增 `routeToken` 并清理旧页面 `cleanups`；`keepModal=false`（路由切换）时静默关闭模态框，`keepModal=true`（数据刷新）保留（如导入成功面板）；解析当前路由、重置 `#main` 滚动、写入 `body.dataset.route`、显示加载占位；并行执行侧栏渲染与页面函数 `pageFn(view, ctx)`；页面异常 → 错误边界视图（`retry` 按钮；`UNAUTHORIZED` → 提示需要 Token）。`ctx = {route, isActive(), onCleanup(fn), takePendingScroll()}`。
- `showAuthModal()`：401 时打开不可关闭的鉴权弹窗（`#authTokenInput`）；验证通过 `api.setToken` 后关闭并 `renderCurrent({scrollTop:false})`；错误内联提示；链接「先看看设置说明」→ 进设置（仍会被 401 拦截，仅作说明入口）。
- 全局事件：`deepfin:auth-required` → `showAuthModal`；`deepfin:theme` → `syncThemeButtons`；`books:changed` → 失效 `books/globalTaste` 缓存，书库页则 `renderCurrent({keepModal:true})`，否则只刷新侧栏；`works:changed` → 失效 works、刷新侧栏、作品页保留弹窗重渲染；`plugins:changed` → 失效 plugins + 刷新侧栏；`shell:refresh` → 刷新侧栏。`[data-side-action]` 委托：主题、打开导入弹窗、打开新建作品弹窗、设置分区滚动、跳到插件市场 `#marketSection`；`[data-shell-action="retry"]` 重试渲染。
- 路由启动：无 hash 时 `history.replaceState(null,'','#/library')`；`startRouter(() => renderCurrent({scrollTop:true}))` 并先手动 `renderCurrent`（startRouter 自身也会立即回调一次，幂等）。

## 调用方式 / 参数 / 返回
由 `public/index.html` 引入；不供其他模块 import。页面模块签名：`export async function renderX(container, ctx)`（见 `structure/public/js/pages/*.md`）。弹窗通过 `ui.emit` 通知外壳，导航通过 `router.navigate`。鉴权弹窗在 `window` 收到 `deepfin:auth-required` 时打开（`api.js` 401 时派发）。

## 依赖
全部页面模块（`pages/library.js`、`book.js`、`taste.js`、`works.js`、`work.js`、`settings.js`、`plugins.js`）、`importModal.js`、`workModal.js`、`api.js`、`theme.js`、`router.js`、`store.js`、`ui.js`。

## 数据流
启动 → `initTheme` → `startRouter` → `renderCurrent` → 并行渲染侧栏与页面（页面自行 loading/错误/空状态）→ 用户操作触发页面 API 调用与事件 → 事件使侧栏/当前页重渲染。页面切换时 `onCleanup` 释放 `EventSource` 订阅、定时器与监听。Token 401 → `api.js` 派发 `deepfin:auth-required` → `showAuthModal` → `api.verifyToken` 成功 → `api.setToken` → `renderCurrent`（后续请求自动带 Bearer）。

## 示例
```js
// 页面/弹窗完成写操作后通知外壳
emit('books:changed');            // 书库/侧栏重载；当前页若为 library 自动刷新且保留弹窗
emit('plugins:changed');          // 侧栏「已安装插件」刷新
```
```js
// 侧栏设置分区快捷跳转
document.getElementById('sec-api')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
```

## 限制 / 备注
- 路由切换会静默关闭任何已打开的模态框；数据刷新（keepModal=true）保留当前弹窗（导入结果/步骤面板）。
- `startRouter` 立即回调 + 末尾手动 `renderCurrent` 会产生一次并发渲染，`routeToken` 保证只有最新一次生效（旧渲染的 `ctx.isActive()` 为 false 不落盘 DOM）。
- 401 鉴权弹窗不可点遮罩关闭；输入令牌后才可继续（`/health` 公开，但外壳首屏请求 `/settings` 等会 401）。
- 前端不使用任何写死 mock 数据；所有列表/详情来自 `/api/v1`。

---

## 里程碑 5 增补
- import `renderArt`（`./pages/art.js`）；`PAGES.art = renderArt`；`NAV` 新增 `['art','画图工坊','image','#/art']`（位于「我的作品」之后，共 6 个主导航项）；`sectionOf` 无需改（`art` 直接返回 `art`）。
- `renderSidebar()` 新增 `section === 'art'` 分支：标题「作品画室」+ 作品数；列出全部作品的 `a.side-item[href="#/art"][data-art-work="<id>"]`（当前 `localStorage['deepfin.art.project']` 对应项加 `.active`）；没有作品时提示 + 「新建作品」链接到 `#/works`。
- 全局 click 监听新增：命中 `[data-art-work]` 时写入 `localStorage['deepfin.art.project']`（随后正常导航到 `#/art`，画图工坊据此预选作品）。

## v0.2.0 阶段 1 增补
### 职责/签名增补
- 导入 `theme.js` 的 `currentThemePreference/toggleTheme/hydrateThemeFromServer/applyTheme/initTheme/currentTheme`；启动流程改为异步 IIFE：`initDesktopShell()` → `await hydrateThemeFromServer()` → `startRouter` / `renderCurrent`（服务端 theme 先于首屏）。
- `initDesktopShell() -> void`：仅 `window.deepfinDesktop.isDesktop` 时执行；给 `body` 加 `desktop-shell`；填充 `#titlebar`（`icon('fish')`+「知鱼 DeepFin」+ `[data-win="minimize|maximize|close"]` 三按钮，内联 SVG，aria-label/title）；点击调 preload 方法；双击品牌/非按钮区调 `toggleMaximize`；`onWindowState` 切换 `body.is-maximized` 并更新最大化/还原按钮图标+标签。
- 侧栏主题点击：若 `currentThemePreference()==='system'` 调 `toggleTheme()`（按实际外观切到另一个）；否则 `applyTheme(sideBtn.dataset.value,{persist:true,syncServer:true})`。
- 侧栏设置分区文案「模型 API」→「模型与思考」；其余导航/鉴权弹窗/事件总线/路由不变。
### 依赖
- 新增依赖 `window.deepfinDesktop`（可选，浏览器不存在）；`theme.js` 新增 API；`icon()` 既有。
### 示例
```js
// 桌面窗口最大化状态同步
window.deepfinDesktop.onWindowState(({maximized}) => document.body.classList.toggle('is-maximized', maximized));
```


## v0.3.1 增补（侧栏小删除图标）
- import `deleteBookFlow, deleteProjectFlow`。
- renderSidebar：library 段每本书、works 段每部作品由裸 `<a class="side-item">` 改为 `.side-row` 包裹：`<a class="side-item">…</a><button class="icon-btn sm side-del" data-side-action="delete-book|delete-project" data-id data-delete-book|data-delete-project title/aria-label="删除…">trash</button>`；按钮与链接为兄弟节点，不触发导航，始终可见（低对比/危险 hover），带无障碍标签。
- 全局 click：`[data-side-action="delete-book"|"delete-project"]` → `void sideDelete(kind,id)`（新增 async 函数）：从 store 读取标题，缺失则 toast 并 emit 刷新；存在则调用统一 flow；若删除的是当前路由打开的书（`book`）或作品（`work`），成功后再 `navigate('/library'|'/works')`；其它情况由 `books:changed`/`works:changed` 让外壳与页面重渲染（app.js 既有监听）。
- 侧栏其它 section（作品画室/画像来源/插件/设置）不变；侧栏高亮逻辑不变。


## v0.4.2 增补
- import `initCloseDialog`（`./closeDialog.js`）；`initDesktopShell()` 在给 `body` 加 `desktop-shell` 后立即调用（仅桌面壳）订阅主进程关闭提示请求。侧栏/路由/鉴权弹窗/事件逻辑不变。
