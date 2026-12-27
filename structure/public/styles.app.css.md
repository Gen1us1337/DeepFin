# public/styles.app.css

## 职责
正式前端工作台在原型基线（`styles.css`）之上的**补充样式**：工具类、侧栏补充、书库四列统计、导入/报告/档案编辑/作品/新建作品/我的口味/插件市场/设置六区/鉴权弹窗等自定义组件，以及 1280/1180/980/800px 响应式断点与 `prefers-reduced-motion` 降级。只使用 E/F 主题变量，随 `data-theme` 自动切换；不写任何内联样式。

## 导出与签名
纯 CSS（约 330 行）。主要分组：
- 工具类：`.u-mt8/.u-mt12/.u-mb12/.u-hidden/.justify-center/.self-center/.wrap-end/.grid-2/.loading-block/.loading-inline/.spinner.sm/.link-btn/.clipboard-proxy`。
- toast 变体：`.toast.toast-error/.toast-warn/.toast-info/.toast-success/.toast-msg/.toast-x`。
- 模态框：`.modal{max-height:calc(100vh - 44px);display:flex;flex-direction:column}`、`.modal > .modal-body{overflow-y:auto}`；宽度变体 `.modal-wide/.modal-md/.modal-sm/.modal-import/.modal-work/.modal-profile-edit/.modal-auth`。
- 表单：`.field/.f-label/.field-note(.warn)/.form-row`、`select.input`、禁用态、`.import-error`、`.import-progress`。
- 侧栏：`.side-static/.side-add/.side-empty/.side-pdot(.on/.err)/.mini-cover`。
- 书库：`.stat-row.four`、`.book-tags-inline`、`.empty-actions`。
- 报告页：`.analysis-bottom`、`.outcome-card/.guidance-card`、`.tone-note(.manual)`、`.portrait-card`、`.ev`（`details` 原文证据）、`.ev-list/.ev-text/.ev-src`、`.dim-tags`、`.chapter-list/.chapter-toggle/.chapter-text/.chapter-more`、`.cta-band`。
- 档案编辑：`.pf-section/.pf-head/.pf-row`（三/四列表单行）。
- 作品：`.created-banner/.work-head-card/.wh-main/.work-info-grid/.kv-row/.coming-soon/.coming-tags`。
- 新建作品弹窗：`.modal-work/.wm-len-row/.wm-len-input/.wm-len-seg/.wm-weights/.wm-weight-row/.wm-weight/.wm-adv/.wm-adv-row/.taste-pick/.pick-chip.sm`。
- 我的口味：`.pref-exs/.pref-ex-title/.pref-ex-text/.pref-groups/.pref-group/.pref-group-title/.taste-quote`。
- 插件：`.plugin-grid/.plugin-card(.is-placeholder)/.plugin-main/.plugin-ic/.plugin-meta/.plugin-desc/.plugin-perms/.plugin-formats/.plugin-foot/.plugin-local`。
- 设置：`.key-row/.test-result(.ok/.bad)/.model-chips/.tips-list/.persona-row/.persona-desc/.persona-ex/.tone-row/.tone-title/.tone-sub/.persona-preview-inner/.update-switch-row/.update-box(.has-update/.ok/.bad)/.update-title/.update-sub/.release-notes/.connect-grid/.copy-row/.copy-code/.token-status/.token-code/.code-sample/.about-list/.about-row`。
- 响应式：`@media (max-width:1280px)` 统计 2 列/连接区单列；`(max-width:1180px)` 报告三变二、插件单列、设置行单列、作品信息单列、四维 2 列；`(max-width:980px)` 书库/口味/API 单列；`(max-width:800px)` 表单单列、档案编辑行折行；`prefers-reduced-motion: reduce` 关闭动画/平滑滚动。

## 调用方式 / 参数 / 返回
`<link rel="stylesheet" href="/styles.app.css">`（在 `styles.css` 之后）。页面仅通过 className 切换状态，例如 `is-busy`、`drag-over`、`selected`、`active`、`has-update`、`ok/bad`。

## 依赖
`public/styles.css` 中定义的 CSS 变量与基线类；`public/js/ui.js` 生成的类名/结构。

## 数据流
无数据流。JS 仅在进度条上通过 `el.style.width = pct + '%'` 写动态宽度（CSP 允许的 CSSOM 操作，不写内联 `style` 属性）。

## 示例
```html
<details class="ev"><summary>原文证据（1 条）</summary><ul class="ev-list"><li>…<span class="ev-src">—— 第1章</span></li></ul></details>
```

## 限制 / 备注
- 仅面向桌面工作台（~1100px 起），更窄时折行/单列但不保证手机体验。
- 若原型基线类改名，需同步检查本文件中的覆盖。
- `.ev summary` 设置 `white-space:nowrap` 以避免窄列中「原文证据（1 条）」断行。
