# public/index.html

## 职责
里程碑 1 的最小占位页（正式工作台前端下一里程碑实现）：展示品牌「知鱼 DeepFin」、一句定位、四张运行状态卡（服务 / 文本模型 / 向量检索 / 访问保护）、里程碑能力清单与常用 API 链接、主题切换（亮/暗/跟随系统）。不含业务数据读写，仅由 `public/app.js` 调只读 API 填充状态。

## 导出与签名
静态 HTML。结构：`<main class="shell">` → `header.topbar`（brand：内联 SVG 鱼标 + 字标；`theme-switch` 三个按钮 `data-theme-choice=light|dark|system`）→ `section.hero`（eyebrow/h1/lead/actions：`#refresh` 按钮 + `/api/v1/health` 链接）→ `section.grid` 四张 `.card`（`#status-service/#status-version`、`#status-text/#status-text-model`、`#status-embedding/#status-embedding-model`、`#status-token`）→ `section.panel`（能力清单 `.capabilities`、接口链接 `.links`、`.hint`）→ `footer.footer` → `<script type="module" src="/app.js">`。`<head>` 引入 `/favicon.svg` 与 `/styles.css`。

## 调用方式 / 参数 / 返回
由静态服务在 `GET /`（或 `/index.html`）返回；CSP 由 `serveStatic` 自动设置：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`。**不得添加内联 `<script>`、内联事件属性（onclick 等）或内联 `style` 属性**（会被 CSP 拦截）。

## 依赖
`/styles.css`（E/F 双主题 token）、`/app.js`（状态读取与主题切换）、`/favicon.svg`；`app.js` 读取 `/api/v1/health` 与 `/api/v1/settings`（不提交 Token；401 时提示受保护）。

## 数据流
浏览器加载 HTML → CSS/JS → `app.js` `refresh()` 调只读 API → 更新 `#status-*` 文本；主题按钮写 `localStorage['deepfin.theme']` 并切换 `<html data-theme>`。无用户输入提交（`#refresh` 仅重新读取状态）。

## 示例
```html
<button type="button" class="theme-btn" data-theme-choice="dark">暗色</button>
<article class="card"><span class="card-label">文本模型 · DeepSeek</span><strong id="status-text">检测中…</strong><span class="muted" id="status-text-model">—</span></article>
```

## 限制 / 备注
占位页不提供书库/分析/设置等交互（下一里程碑按 `design/ui-prototype.html` 实现）；所有动态文本由 `app.js` 写入（`textContent`），HTML 本身无用户数据；`lang="zh-CN"`、`color-scheme` 声明亮/暗支持。
