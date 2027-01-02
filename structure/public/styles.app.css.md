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

---

## 里程碑 4 增补
- 追加「里程碑 4：创作台」样式段（约 380 行）：`.studio-page`（100vh 三栏网格，左 216 / 中自适应 / 右 326，窄屏 1320/1120 收紧）、`.studio-top/.studio-title-row/.studio-switches/.seg`、`.export-wrap/.export-menu/.export-item`、章节目录（`.ch-filters/.ch-filter/.vol-title/.ch-row/.ch-status.st-draft|done|writing`）、`.auto-banner/.studio-progress/.studio-task-card/.studio-notice`、对话（`.chat-view/.chat-empty/.chat-messages/.msg.user|assistant/.msg-bubble/.draft-card/.typing-bubble/.chat-composer/.chat-chips/.chip-btn/.chat-input-row/.chat-error`）、章节阅读（`.chapter-read/.ce-p/.ce-figure.width-small|medium|large/figcaption/.chapter-ai-row/.editor-toolbar/.ce-busy`）、编辑器（`.chapter-editor/.ce-blocks/.ce-text-wrap:focus-within/.ce-text/.ce-image-block/.ce-img-controls/.ce-width-select/.ce-dirty`）、一致性（`.consistency-panel.ok|needs/.consistency-head/.issue-card.sev-block|need|suggest/.issue-quote/.issue-sug`）、右栏（`.studio-tabs/.studio-tab/.tab-count/.tab-dot/.studio-tab-body/.right-tools/.char-grid/.char-card/.char-avatar/.char-initial/.char-line/.char-traits/.outline-summary/.outline-vol/.outline-ch-row/.bible-section/.bible-card/.bible-row-3`）、弹窗（`.char-detail-grid/.char-portrait/.char-history/.char-meta-grid/.char-appear`、`.modal-outline/.ol-h/.ol-vol/.ol-chapter/.ol-words`、`.ver-layout/.ver-list/.ver-item/.ver-compare/.ver-col/.ver-content/.ver-empty`、`.modal-picker/.picker-upload/.picker-grid/.picker-card/.picker-thumb/.picker-meta/.picker-cap-row`、`.modal-sourcebook/.sb-list/.sb-item`）。
- 依赖既有 CSS 变量（--surface/--line/--accent 系列/--warn/--danger/--ok 等，浅色与 F 暗色主题自动适配）；无内联样式需求（JS 仅用 `setProgressWidth` 与 textarea 自动高度设置 style.height）。

---

## 里程碑 5 增补
- 追加「里程碑 5：画图工坊」样式段（约 150 行）：`.art-page/.art-head/.art-project-pick`、`.art-model-warn(.soft)`、`.art-layout`（两栏 1.32fr/1fr，≤1120 单栏）、`.art-panel/.art-setup/.art-step/.art-step-head/.art-step-no`、`.art-chars/.art-char(.active)/.art-char-av/.art-char-initial/.art-char-info/.art-char-traits/.art-char-empty/.art-mode-hint`、`.art-refs/.art-textarea/.art-scene-actions/.art-inline-error`、`.art-default-style`、`.art-style-groups/.style-group-title/.style-chips/.style-chip(.active)`、`.art-aspect-row/.art-generate/.art-gen-hint`、结果面板（`.art-result-panel/.art-result-empty/.art-result/.art-result-img/.art-result-fields/.art-result-actions`）、图库（`.art-gallery/.art-gallery-head/.art-section-title/.art-section-sub/.art-gallery-tools/.chip-btn.active/.art-gallery-grid/.art-card/.art-card-thumb/.art-card-badge(.kind-character|freeform|upload|.right)/.art-card-body/.art-card-cap/.art-card-meta/.art-gallery-empty(.small)`）、弹窗（`.modal-art-detail/.art-detail-body/.art-detail-left/.art-detail-img/.art-detail-chips/.art-detail-right/.art-detail-actions/.art-prompt-details/.art-prompt-text`、`.modal-art-lightbox/.art-lightbox-body`、`.modal-art-insert/.art-insert-body/.art-insert-preview`）、人物弹窗补充（`.modal-character .align-center` 等）。
- 全部使用既有 CSS 变量，E 亮/F 暗自动适配；网格卡片类型徽标三色（人物图青蓝 / 自由创作紫 / 本地上传深灰）；无内联样式需求。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0 样式段）
- 桌面壳：`html.has-desktop-shell,html.has-desktop-shell body` 透明；`.titlebar` 固定顶部 38px、圆角顶部 12px、drag/no-drag；`.app` 高度 `calc(100vh - 38px)`、底部 12px 圆角、margin-top 38px；`body.is-maximized` 去圆角；`.tb-btn/.tb-close` 悬停态。
- 设置模型与思考：`.model-section/.channel-card/.channel-main/.channel-url/.channel-models/.channel-actions/.model-pill/.cap-badge(.cap-text/image/embedding)/.task-group/.task-group-sum/.task-rows/.task-row/.task-model-select/.task-fallback/.think-ctl/.think-track-wrap/.think-ticks/.think-range/.think-val/.think-reset/.adv-box/.adv-body/.appearance-grid-3/.theme-swatch.system` 及弹窗 `.ce-modal/.ce-body/.ce-models/.ce-model-row/.cap-toggle/.ce-fetched*/.ce-test`。
- override 面板：`.chat-override*/.co-field/.art-temp-model/.analysis-override-panel/.an-ov-row/.an-ov-label/.an-ov-field/.bh-actions`。
- 响应式：≤980px 外观三卡改单列、任务控件左对齐。

---

## v0.2.0 阶段 2 增补（样式）
- 追加约 150 行，全部使用主题 CSS 变量（亮/暗自动适配）：单书页 '.book-tabs/.book-tab/.tab-count/.tab-dot/.tab-badge-soon/.book-tab-panel/.bh-primary-row/.bh-mode/.bh-run/.btn.is-stale/.stale-callout'（.is-stale 用 color-mix 描边）；分析选项 '.an-opt-grid/.an-opt-check/.an-opt-num/.an-quick-row/.chip-toggle(.on)/.an-threshold-input'；S1 '.fp-card/.fp-grid/.fp-bars/.fp-row/.fp-label/.fp-track/.fp-val/.fp-side/.fp-fact'；S2 '.ss-card/.ss-list/.ss-row/.ss-top/.ss-dim/.ss-score/.ss-bar/.ss-ev'；S6 '.pov-card/.pov-list/.pov-item/.pov-head/.pov-desc/.pov-quote'；章节分析 '.ch-summary-card/.ch-sum-actions/.ch-list-card/.ch-toolbar/.ch-search/.ch-list-meta/.ch-list/.ch-row(.open/.failed)/.ch-row-main/.ch-no/.ch-title/.ch-summary/.ch-actions/.ch-detail/.ch-detail-loading/.ch-dgrid/.ch-dsec/.ch-dtitle/.ch-points/.ch-obs/.ch-quotes/.ch-anchor/.ch-dmeta/.ch-more/.cliche-box/.cliche-list/.cliche-ctx(mark)'；关键词占位 '.keyword-placeholder/.keyword-preview'；编辑弹窗 '.pf-row-score/.pf-row-pov/.pf-num/.pf-quote-n'；创作台 '.chapter-insights/.stylefit-panel/.stylefit-body/.stylefit-reasons/.stylefit-subs/.stylefit-sub'；'@media (max-width:860px)' 单列适配。
- 无内联 style 依赖（进度/分数条宽度由 JS 设置），CSP 'style-src 'self'' 保持零违规。

---

## v0.2.0 阶段 3 增补（关键词找情节样式）
- 追加约 75 行，全部主题变量（亮/暗自动适配）：
  - 查询区：`.kw-wrap/.kw-query-card/.kw-query-head/.kw-chips/.kw-chip/.kw-chip-term/.kw-weight/.kw-chip-x/.kw-chips-empty/.kw-input-row/.kw-input/.kw-input-hint/.kw-query-actions/.kw-count-note/.kw-search-error`。
  - AI 面板：`.kw-ai-panel/.kw-ai-input-row/.kw-ai-error/.kw-ai-cands/.kw-ai-cand(.on)/.kw-cand-term/.kw-cand-weight/.kw-cand-reason/.kw-ai-actions`。
  - 高级选项：`.kw-adv-panel/.kw-adv-field/.kw-adv-label/.kw-adv-num/.kw-adv-check`。
  - 批量分析/结果：`.kw-callout(.kw-done-callout/.kw-batch-failed)/.kw-intro-card/.kw-result-head/.kw-summary/.kw-warnings/.kw-warn(-CODE)/.kw-analyze-bar/.kw-skip/.kw-all-done-hint/.kw-list/.kw-row(.checked)/.kw-row-check/.kw-row-main/.kw-row-top/.kw-row-no/.kw-row-title/.kw-score-wrap/.kw-score-num/.kw-score-track>i/.kw-row-metrics/.kw-snippets/.kw-snippet(mark)/.kw-no-snippet/.kw-row-foot/.kw-more/.kw-foot-bar/.kw-evidence-note/.kw-notice`。
  - 分数条 `.kw-score-track i` 宽度由 `data-bar-pct` 在 `paint()` 中通过 DOM `style.width` 设置；无内联 style、无新脚本，CSP `style-src 'self'` 保持 0 违规。
  - `@media (max-width:760px)`：分数条/分析栏/计数左对齐与换行适配。

## v0.3.1 增补（删除按钮与确认框样式）
- 新增段落 `.book-card-main`（卡片主体链接 flex）、`.book-card-main .book-top{padding-right:64px}`、`.card-delete`（绝对定位卡片右上；12px 低对比文字+trash 图标；hover/focus 危险色 var(--danger)/danger-soft/danger-border；focus-visible outline；disabled 降透明与 not-allowed）、`.work-card-main`（纵向主体链接）、`.work-foot-actions`、`.work-foot .card-delete`（静态位置）、`.side-row`/`.side-del`（侧栏行 flex；26×26 小图标，opacity .6，hover/focus 危险色）、`.delete-confirm-lead/list/warn`（确认框：危险软背景列表、危险色「不可恢复」提示）。全部使用既有主题 token，适配亮/暗与 .dark 主题；无内联样式、CSP 兼容。
- 现有卡片/按钮基础样式（styles.css）未改动；书卡「去分析/查看报告」仍为强调色主操作，删除为低对比危险操作。

## v0.3.2 增补
- 新增 `.prepare-callout`（inline-flex、accent 软背景/边框、12px 文案、spinner 14px）用于单书页开始分析/立即总评 POST 返回前的「准备中…」状态条；沿用亮/暗主题 token，无内联样式。

---

## v0.4.0 增补（口味增强样式）
- 追加：`.book-rating/.book-note`、`.rating-stars/.star-btn(.on)`、`.bh-rating/.bh-note`、`.report-tools`、`.dim-point/.dim-point-main/.item-actions/.icon-btn.danger-ic`、`.chip-del/.chip-x`、`.fb-btns/.fb-btn(.on.up/.down)`、`.portrait-fb`、`.ch-dactions`、`.ch-row.ignored`、历史版本 `.ver-*`、章节编辑弹窗 `.ce-grid/.field-row`、导入评分 `.import-rating`、口味页 `.q-card/.export-card/.cmp-*/.timeline/.tl-*`、问卷 `.modal-questionnaire/.q-*`。全部使用 E/F 主题变量，无内联样式（CSP 合规）。


---

## v0.4.1 增补（导入弹窗内嵌问卷样式）
- 将问卷条目样式选择器扩展为 `.modal-questionnaire .q-item, .import-q-body .q-item`（复用既有题目/选项/滑块/计数样式）。
- 追加：`.import-q`（边框卡片，左对齐）、`.import-q-head/.import-q-title`、`.import-q-panel`（虚线上分隔）、`.import-q-msg/.import-q-status`、`.import-q-body .q-item` 间距；≤640px 折叠头纵排。使用 E/F 主题变量、无内联样式（CSP 合规）；弹窗内不嵌套独立滚动容器。



---

## v0.4.2 增补（关闭提示框样式 + 1100×720 自适应）
- 单书页容器查询：`.report-page{container-type:inline-size;container-name:bookpage}`；`.report-page .book-head` 改 3 列 grid（封面 72×96 + `aspect-ratio:3/4` + 信息 `minmax(0,1fr)` + 操作区 `max-width:360px` 右对齐）；`@container bookpage (max-width:900px)` 时头部 2 列、`.bh-actions` 跨整行（`grid-column:1/-1`）转横向 wrap 左对齐、顶部虚线分隔；`.report-grid` 单列；`.bh-note` 允许换行；`@container (max-width:560px)` 进一步单列。
- 全局换行补充：`.page-head/.page-actions/.book-foot/.book-card .book-top/.studio-tabs` flex-wrap、长标题 `overflow-wrap:anywhere`、对比书卡 auto-fit minmax(200px,1fr)。
- 关闭提示框（`.cd-*`，独立根 `#closeDialogRoot`）：`.cd-overlay`（fixed、z-index 400、overlay 背景+blur）内含 `.cd-box`（min(540px,100%)、max-height 滚动、surface/line/shadow-lg、20px 圆角）；`.cd-head/.cd-ic(.is-confirm 用 warn)/.cd-title/.cd-message`、`.cd-tasks/.cd-task*/.cd-task-state`、`.cd-desc/.cd-actions/.cd-note`；≤520px 按钮等宽换行。全部主题变量，无内联样式。
- 不引入 `zoom` / `transform:scale` / 字号缩小；仅调列宽/换行/间距。


### v0.4.2 合并收尾增补（改存提示弹窗样式）
- 追加 .modal-save-fallback：.save-fallback-note（13.5px 说明）、.save-fallback-path（完整路径块：等宽 13px、user-select:all、自动换行、最大高 160px 内滚）、.save-fallback-filename（12px 辅助说明）。主题变量、无内联样式。

## v0.5.0 增补（放松排版 + 浮层抽屉）
- 文末 `v0.5.0` 段：通用抽屉 `.app-drawer-overlay/.app-drawer/.app-drawer-head/.app-drawer-title/.app-drawer-close/.app-drawer-body/.drawer-entry-btn`（fixed 遮罩 z-index 90、抽屉 93、宽 380/max-width calc(100vw-48px)、桌面壳 top 38px、入场动画在 prefers-reduced-motion 关闭）；三处页面字号/行高/控件基线（正文 14px、行高 1.65、`.tiny/.field-note/.chip-mini/.opt/.tab-count/.tag` ≥12px、按钮/输入/分段 36px、`.btn.sm` 34、`.btn.lg` 36、`.icon-btn` 34/.sm 32）；`.page-head` gap 14px。
- 创作台：`.main .view:has(> .studio-page)` 100% 高；`.studio-page` 100% 高（非 desk-mode 浏览器 100vh）、`.studio-toolbar/.studio-drawer-btn/.studio-workspace/.studio-drawer-overlay/.studio-drawer`（工作区内 absolute 浮层 380px/最大 calc(100%-48px)）；消息/气泡/草稿卡/chips/连写卡/抽屉内人物卡/圣经 `.bfield` 单列/大纲 `.outline-fields`/设置面板样式；`.studio-drawer .bible-card` 等字号≥12px。
- 画图工坊：`.art-page` padding、`.art-summary-bar`（relative z-index 92）、`.art-summary-item/.art-drawer-toggle/.art-layout-single/.art-result-topbar/.art-result-fields/.art-result-actions/.art-panel.card/.art-setup`、`.art-ref-chapters/.art-ref-toggle/.ref-chip/.ref-chip-x/.art-ref-picker/.art-ref-list/.art-ref-group/.art-ref-option/.art-ref-no/.art-ref-title` 等。
- 单书页：`.report-page` padding 20×26、`.book-head.book-head-compact`（relative z-index 92；flex、标题 22px、操作区右对齐/≤900px 全宽换行）、`.book-drawer`（封面 72×96、`.bh-main/.bh-meta/.bh-time/.bh-rating/.bh-run/.book-info-section/.book-info-title/.bh-mode`）、`.book-tabs/.book-tab`、report-grid/report-main gap 16、`.pref-ex-title/.tone-sub/.persona-ex/.ev-src/.chapter-more` ≥12px、`.report-page .card` radius 16。
- 未改其它页面布局结构；无 zoom/transform:scale；亮/暗均使用现有 CSS 变量。

## v0.5.1 增补（创作台输入区收紧）
- 文末 `v0.5.1` 段（只作用于 `.chat-composer`）：`.chat-tools-row` 为单行 flex（两端对齐、gap 8px）；`.chat-quick`/`.chat-override` 为 relative；`.studio-page .chat-composer .chat-quick-toggle` / `.chat-override-toggle` 压成 30px 高胶囊（12px 字、1px 线、surface-2 底、圆角 999、hover accent-softer，禁用 opacity .5），图标 14px（选择器带 `.studio-page` 以压过 `.studio-page .btn.sm`）；`.chat-quick-panel`（左对齐）与 `.chat-override-panel`（右对齐）改为 `position:absolute; bottom:calc(100% + 8px); z-index:20` 的向上浮层，宽 `min(460px, calc(100vw - 96px))`、max-height `min(320px, 46vh)` 内滚、surface 底 + line 边 + shadow，不占消息区高度；快捷菜单内 `.chip-btn` 30px 高、12px 字、可换行；模型面板内 `.tiny` 12px。
- 未动 `.chat-input-row`、`.chat-send`、`.chat-input` 与其它页面样式；原 `.chat-chips` 类保留在历史样式里但创作台已不再输出该容器（`.chip-btn` 仍供画图图库筛选使用）。

## v0.5.2 增补（工具回执标签）
- 文末 `v0.5.2` 段：`.msg-tool-meta`（flex wrap、gap 6px、align center）；`.msg-tool-chip`（inline-flex、gap 4px、max-width 100%、padding 3px 9px、圆角 999、accent-border 边 + accent-soft 底 + accent-text 字、12px/1.45、overflow-wrap anywhere）；`.msg-tool-chip .ic` 12×12。仅影响 assistant 消息气泡下的工具修改标签，不改其它消息/页面样式。

## v0.5.3 增补
- `.chat-quick-caret`（v0.5.1 快捷指令 ▾ 小箭头）字号 10px → 12px：修复浏览器 E2E 最后一步「1100×720 创作台存在小于 12px 的文字（chat-quick-caret 10px ▾）」失败，保持全站最小字号 ≥12px；无其它样式改动。
