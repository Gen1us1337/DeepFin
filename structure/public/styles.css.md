# public/styles.css

## 职责
占位页样式：按已审批设计 token 实现 E 清透冷白（亮色）与 F 现代深色（暗色）双主题；定义布局（顶栏/hero/状态卡网格/面板/页脚）、组件（按钮、主题切换、卡片、徽章、标签链接）与响应式规则。仅本地文件，无外链字体/图片/样式。

## 导出与签名
CSS 变量（`:root` 亮色 / `:root[data-theme="dark"]` 暗色）：
- 亮色（E）：`--bg:#f6f8fb`、`--surface:#ffffff`、`--panel:#f9fafc`、`--raised:#eef2f7`、`--line:#e5e9ef`、`--ink:#1f2937`、`--ink-2:#6b7280`、`--accent:#0b7f95`（加深的青蓝用于文字对比）、`--accent-bright:#10a7c4`、`--accent-weak:#e8f6fa`、`--on-accent:#ffffff`、`--shadow:0 8px 24px rgba(17,24,39,.06)`、圆角 24/16/10。
- 暗色（F）：`--bg:#0f1113`、`--surface:#17191c`、`--panel:#1b1e22`、`--raised:#22252a`、`--line:#2c3036`、`--ink:#f2f2ef`、`--ink-2:#8b9097`、`--accent:#8be04c`、`--accent-bright:#8be04c`、`--accent-weak:#23301f`、`--on-accent:#0f1113`、`--shadow:none`。
- 选择器/类：`.shell`（最大宽 1080）、`.topbar`、`.brand/.brand-mark/.brand-name/.brand-en`、`.theme-switch/.theme-btn`（`aria-pressed="true"` 为选中态）、`.hero/.eyebrow/h1/.lead/.hero-actions`、`.btn.primary/.btn.ghost`、`.grid`（4 列 → 920px 2 列 → 560px 1 列）、`.card/.card-label/.muted`、`.panel/.panel-head/h2/.badge/.capabilities/.links/.hint`、`.footer`。
- 可访问性：`:focus-visible` 轮廓；`@media (prefers-reduced-motion: no-preference)` 下才启用过渡动画。

## 调用方式 / 参数 / 返回
由 `/styles.css` 静态提供（`text/css; charset=utf-8`，缓存 60 秒）；主题切换靠 JS 修改 `<html data-theme="light|dark">`（同时 `data-theme-choice` 记录用户选择）。所有样式在外部文件，符合 CSP `style-src 'self'`。

## 依赖
无（纯 CSS）；被 `public/index.html` 引用。

## 数据流
无数据流；只做视觉呈现。

## 示例
```css
:root[data-theme="dark"] { --accent: #8be04c; --on-accent: #0f1113; }
.btn.primary { background: var(--accent-bright); color: var(--on-accent); }
```

## 限制 / 备注
仅覆盖占位页组件；正式工作台设计组件（三栏创作台、报告卡、弹窗等）在下一里程碑实现。品牌字体使用系统字体栈（`Segoe UI/PingFang SC/Microsoft YaHei/Noto Sans SC` 等），未打包字体；暗色 `--accent` 为亮青柠绿，亮色文字强调使用加深版 `#0b7f95` 以满足对比度。
