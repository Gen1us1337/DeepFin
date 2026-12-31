# public/index.html

## 职责
正式前端工作台的单页应用外壳（无内联脚本/样式，CSP 兼容）：只提供挂载点，所有界面由 `/js/app.js` 及其 ES 模块用代码渲染。
- `<html lang="zh-CN" data-theme="light">`：默认亮色；`theme.js` 启动时按 `?theme=` / `localStorage.deepfin.theme` 切换。
- `<aside id="sidebar" class="sidebar">`（外壳渲染品牌/导航/板块列表/主题切换/本地声明）
- `<main id="main" class="main" tabindex="-1"><div id="view" class="view" aria-live="polite"></div></main>`（页面挂载点）
- `<div id="overlayRoot">`（模态框）、`<div id="toastRoot" aria-live="polite">`（toast）、`<noscript>` 提示。
- `<head>`：`favicon.svg`、`/styles.css`（原型基线）、`/styles.app.css`（应用补充）、`<title>知鱼 DeepFin</title>`。

## 导出与签名
静态 HTML（`<!doctype html>`）。关键 id/选择器：`#sidebar`、`#main`、`#view`、`#overlayRoot`、`#toastRoot`；入口 `<script type="module" src="/js/app.js"></script>`。

## 调用方式 / 参数 / 返回
`GET /` 或 `/index.html` 由 `src/core/http.js` 的 `serveStatic` 返回，带 CSP：`default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`。URL 支持 `?theme=light|dark`（`theme.js` 读取）与 hash 路由（`#/library` 等）。

## 依赖
`/styles.css`、`/styles.app.css`、`/js/app.js`（其再导入 api/theme/router/store/ui/icons/importModal/workModal/pages/*）、`/favicon.svg`。

## 数据流
浏览器加载 HTML → 模块图执行 → `app.js` 调 `initTheme()`、`startRouter()`、`renderCurrent()` → 各页面模块通过 `/api/v1` 拉取真实数据并渲染到 `#view`、`#sidebar`；写操作后通过 `document` 上的 CustomEvent（`books:changed` / `works:changed` / `plugins:changed` / `shell:refresh`）刷新外壳或当前页。HTML 本身不含用户数据。

## 示例
```html
<aside class="sidebar" id="sidebar" aria-label="主导航"></aside>
<main class="main" id="main" tabindex="-1"><div id="view" class="view" aria-live="polite"></div></main>
<div id="overlayRoot"></div>
<div id="toastRoot" aria-live="polite" aria-atomic="false"></div>
<script type="module" src="/js/app.js"></script>
```

## 限制 / 备注
- 禁止内联 `<script>`、内联事件属性（onclick 等）与 `style="..."`：全部用 `data-*` 事件委托 + `element.style`（如进度条宽度）设置。
- 无外链字体/CDN/图片；图标来自 `icons.js`（从已审批原型抽取的内联 SVG symbols）。
- 旧占位页 `public/app.js` 已删除（由 `public/js/*` 取代）。

## v0.2.0 阶段 1 增补
### 增补
- `<body>` 首部新增 `<header class="titlebar" id="titlebar" aria-label="窗口标题栏"></header>`（浏览器默认 `display:none`；Electron 桌面壳由 `app.js` 填充品牌/三按钮）。其余结构（`#app/.sidebar/.main/#view/#overlayRoot/#toastRoot`）不变。
- CSP 仍无内联脚本/样式；标题栏按钮 SVG 由可信本地 JS 模块生成。

