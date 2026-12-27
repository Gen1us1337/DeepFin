# public/styles.css

## 职责
正式前端的**基线样式**：从已审批的 `design/ui-prototype.html` 的 `<style>` 块抽取（E 清透冷白 / F 现代深色两套 token、布局与通用组件类），保持与原型一致；应用新增/覆盖样式在 `public/styles.app.css`。无外链字体/CDN/图片。

## 导出与签名
- 主题变量：`html[data-theme="light"]`（`--bg` 冷白、`--surface`、`--line`、`--ink`、`--accent`/`--accent-fill` 青蓝 `#10A7C4` 系）与 `html[data-theme="dark"]`（深底、`--accent` 亮绿 `#8BE04C` 系）；`--danger*`/`--warn*`/`--ok*` 语义色。
- 布局：`.app`（侧栏 + 主区）、`.sidebar`（240px 左右）、`.main`（滚动容器）、`.view`/`.page`/`.page-head`/`.page-title`/`.page-sub`、`.stat-row`/`.stat-card`、`.book-grid`/`.book-card`、`.report-grid`/`.report-main`/`.report-side`、`.dims-grid`/`.dim-card`、`.pref-grid`/`.pref-card`/`.taste-hero`、`.works-grid`/`.work-card`、`.set-section`/`.settings-row2`、`.plugin-grid` 等（正式页复用原型组件类）。
- 通用组件：`.btn`（`primary/secondary/soft/ghost/danger`、`sm/lg`）、`.icon-btn`、`.input`、`.tag`（`ok/warn/accent`…）、`.seg`/`.seg.accent`、`.chip`/`.pick-chip`、`.switch`、`.choice-grid`/`.choice-card`、`.theme-card`、`.modal`/`.overlay`、`.toast`、`.cover.cv-1..7`、`.spinner`、动画 `pageIn/toastIn` 等。
- 头部注释注明来源（原型 `<style>` 基线）与扩展文件 `styles.app.css`。

## 调用方式 / 参数 / 返回
由 `GET /styles.css` 提供（`text/css`）。主题切换只改 `<html data-theme>`；所有颜色/间距走 CSS 变量，JS 不写样式表。

## 依赖
无（纯 CSS）；被 `public/index.html` 引用；与 `styles.app.css` 级联配合（后者加载在后）。

## 数据流
无数据流（纯呈现）。截断、溢出、响应式断点由 CSS 负责；动态宽度（进度条）由 JS 设置 `style.width`。

## 示例
```css
html[data-theme="dark"] { --accent: #8be04c; --on-accent: #0f1113; }
.card { background: var(--surface); border: 1px solid var(--line); border-radius: 18px; }
```

## 限制 / 备注
- 直接提取自原型，不包含正式应用新增类（见 `styles.app.css`）；如原型更新需同步重新抽取。
- 字体使用系统字体栈，不打包任何字体文件；CSP `style-src 'self'` 下不允许内联样式，JS 仅通过 CSSOM（`el.style.width` 等）设置少量动态值。
