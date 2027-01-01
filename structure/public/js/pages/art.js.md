# public/js/pages/art.js

## 职责
「画图工坊」页面（`#/art`，侧栏第 6 个主导航，里程碑 5）：按作品展示人物与图片库；两种画图对象（人物画图 / 自由创作）；AI 生成可编辑的「画面情节描述」；画风预设 chips（二次元 + 常见风格，15 个）+ 可改写/追加的画风提示词 + 作品默认画风；画幅（竖/方/横）；调用后端出图并展示结果（放大、编辑图注/情节描述、重画、复制描述、下载、删除、插入章节）；项目图片库（筛选：全部/人物图/自由创作/本地上传，详情弹窗，上传本地图）；未配置模型时的引导。纯代码渲染、无内联脚本/样式；数据全部来自 `/api/v1`。

## 主要状态 `st`（页面闭包）
`loading/fatal/works/projectId/projectLoading/project/characters/images/chapters/presets/presetMap/models{text,image}`、`mode:'character'|'freeform'`、`selectedCharId`、`hint`、`chapterId`、`scene`（画面情节描述/自由创作描述，两种模式共用一个状态但切换模式时清空）、`stylePresetId`、`stylePrompt`（画风提示词输入框文本）、`aspect`、`sceneBusy/genBusy/uploadBusy/extractBusy/defaultBusy/resultEditBusy`、`sceneError/sceneErrorCode/genError/genErrorCode/projectError`、`resultId/resultEdit{caption,sceneDescription}`、`galleryFilter`。

## 数据加载与状态
- `loadInitial()`：并行 `store.loadWorks(true)`、`GET /art/style-presets`、`GET /settings`（读 `textModel.apiKeyConfigured` / `imageModel.apiKeyConfigured` → `models`）；选作品优先级：hash 查询 `?project=<id>` → `localStorage['deepfin.art.project']` → 第一部署作品；无作品显示空态（去新建作品）。
- `selectProject(pid)`：并行 `GET /projects/:pid`、`/characters`、`/images`、`/chapters`；重置选择/结果/筛选；默认画风自动带出：`stylePresetId = project.artStyle.presetId`，`stylePrompt = [preset.prompt, artStyle.stylePrompt].filter(Boolean).join('，')`（若只有自定义词则只显示自定义词）；记住到 localStorage。
- `refreshImages()/refreshCharacters()/refreshChapters()`：动作后局部刷新。
- `loadInitial()` 的 `/settings` 失败不影响页面（默认 `models` 全 true，由实际调用错误兜底）。

## 渲染函数（返回 HTML 字符串，`render()` 整页重绘）
- `pageHtml()`：页头（标题/副标题/`#artProject` 作品下拉/「去创作台」）、`modelWarnHtml()`（未配置画图模型：`.art-model-warn` +「去设置配置画图模型」链接；未配置文本模型：soft 提示仍可手写描述）、`.art-layout`（`setupPanelHtml()` 左 + `resultCardHtml()` 右）、`galleryHtml()`。
- `setupPanelHtml()` 四个步骤：
  1. **画什么**：分段 `[data-art-action="set-mode"]`（character/freeform）；人物模式 `charsHtml()`（卡片 `.art-char[data-id]`，头像/首字/姓名/定位/简介/性格标签；无人物 `.art-char-empty` + `extract-characters` 按钮）；自由创作模式直接渲染 `#artScene` 文本域（画面描述）。
  2. **画面情节描述**：人物模式 `#artChapter`（参考大纲 + 各章）、`#artHint`（补充想法）、`#artScene` 文本域（可编辑 ≤1200）、`[data-art-action="gen-scene"]`「生成画面情节描述」+ 说明；自由创作模式 `gen-scene` 显示为「AI 帮我把描述写得更具体」+ 说明；`.art-inline-error` 展示 `sceneError`（MODEL_NOT_CONFIGURED 时给「去设置」链接，否则「重试」按钮调用 `gen-scene`）。
  3. **画风**：`defaultStyleHtml()`（当前作品默认画风展示、「设为当前作品默认画风」`save-default-style`、「清除默认画风」`clear-default-style`）；`presetsHtml()`（按组渲染 `.style-chip[data-id]`，active=已选）；`#artStylePrompt` 文本域（点预设填入预设 prompt，用户可改写/追加；标签注明「你的画风提示词优先级最高」）。
  4. **画幅与开始**：`.seg` `set-aspect`（竖图/方图/横图，显示 1024×1536 等）；`[data-art-action="generate"]`「开始画图」（`genBusy || !models.image` 时 disabled）；提示/`.art-inline-error`（IMAGE_MODEL_NOT_CONFIGURED 时给「去设置配置画图模型」链接，否则「重试」）。
- `resultCardHtml()`：无结果 `.art-result-empty`；有结果 `.art-result[data-result-id]`：标签（最新生成/类型/画风/宽高/时间）、`.art-result-img`（点击 `zoom-image` 打开 `.modal-art-lightbox` 大图）、`#artResCaption`、`#artResScene`、操作按钮 `save-result`、`redraw`、`copy-scene`、`download-image`、`open-insert`、`delete-image`。
- `galleryHtml()`：头部标题/说明/筛选 chips（`filter-gallery` 值 all|character|freeform|upload，带计数）+ 隐藏 `#artUpload`（accept png/jpeg/webp）+「上传本地图片」（`upload-trigger` 点击触发文件框）；网格 `.art-gallery-grid` 卡片 `.art-card[data-id]`（`open-image`）：缩略图、类型徽标（人物图/自由创作/本地上传；`source==='character'` 时另有「人物形象图」）、图注（caption || sceneDescription）、人物名/时间/宽高；空态分「无图片」与「筛选下无图片」。

## 动作函数
- `genScene()`：人物模式需选人物，body `{characterId, chapterId?, hint?}`；自由创作需非空描述，body `{freeform:true, hint:scene}`；POST `/projects/:pid/scene-description` → 覆盖 `st.scene` 并 toast（提示可修改后再画图）；捕获错误到 `sceneError/sceneErrorCode`，`MODEL_NOT_CONFIGURED` 时置 `models.text=false`。
- `pick-style`：同一预设重复点击不动作；换预设时 `stylePrompt = preset.prompt`（覆盖输入框）。
- `saveDefaultStyle()` / `clearDefaultStyle()`：PUT `/projects/:pid/art-style`（`{stylePreset, stylePrompt}` / `{stylePreset:null, stylePrompt:''}`）；成功后用返回的 `project` 合并到 `st.project` 并重绘；`store.invalidate('works')`；空画风时保存按钮禁用或 toast 提醒。
- `generate()`：校验 `models.image`、人物/描述；body `{sceneDescription, stylePreset, stylePrompt, aspect, characterId | freeform:true}`；POST `/projects/:pid/images/generate` → `refreshImages()` → `setResult` → toast（备用模型提示/尺寸宽高）；失败设置 `genError/genErrorCode`（IMAGE_MODEL_NOT_CONFIGURED 时置 `models.image=false`）。
- `saveResult()`：PATCH `{caption, sceneDescription}`；更新 `st.images` 与 `resultEdit`；toast。
- `redrawRecord(record)`：按已保存记录的 `sceneDescription/stylePresetId/stylePrompt/aspect/characterId/freeform` 重新 POST generate（`source==='character'` 时带 `asPortrait:true`，普通人物图/自由创作带原 caption 仅 gallery 时）；成功后 `refreshImages`（必要时 `refreshCharacters`）、`setResult(new)`、toast「已按相同描述与画风重画」。
- `deleteRecord(id)`：`confirmDialog` → DELETE → 更新 `st.images`/`resultId` → `refreshCharacters()` → toast。
- `uploadLocal(file)`：客户端校验类型/大小（PNG/JPG/WEBP、≤8MB）→ `api.upload('/projects/:pid/images', FormData)` → `refreshImages()` → toast。
- `downloadRecord(img)`：`downloadWithAuth(img.url, fallbackName 由图注派生)` → toast 文件名。
- `openLightbox(id)`：`.modal-art-lightbox` 大图；点击图片/关闭按钮关闭。
- `openImageDetail(id)`：`.modal-art-detail`（左大图 + 画风/画幅/备用模型/关联人物 chips；右 `#artDetailCaption`、`#artDetailScene`、`<details>` 最终 prompt（`img.prompt`）、按钮 `[data-art-detail="save|redraw|copy|download|insert|delete|close"]`）；保存 PATCH 后同步本地记录/结果卡/页面，重画/插入/删除关闭弹窗后调用共享动作。
- `openInsertModal(imageId)`：刷新章节 → `.modal-art-insert`（无章节时提示去创作台；有章节时图片预览 + 默认图片说明 + `#artInsertChapter` 下拉（序号/标题/状态/字数）+「插入位置：本章文末」说明）；确认 POST `/projects/:pid/images/:imageId/insert {chapterId}` → 关闭、`refreshChapters()`、toast「已插入到「第 N 章 标题」文末并生成新版本；可到创作台章节编辑中微调」、派发 `works:changed`；失败在弹窗内显示 `err`。

## 事件委托 / 输入
- 容器监听 `click`（`[data-art-action]` 动作：reload、reload-project、set-mode、pick-character、extract-characters、gen-scene、pick-style、save-default-style、clear-default-style、set-aspect、generate、zoom-image、save-result、redraw、copy-scene、download-image、delete-image、open-image、open-insert、filter-gallery、upload-trigger）、`input`（`#artScene`、`#artHint`、`#artStylePrompt`、`#artResCaption`、`#artResScene`；同时更新生成/保存按钮可用状态）、`change`（`#artProject` 选作品、`#artChapter`、`#artUpload` 上传）、`keydown`（`#artResScene` 内 Ctrl/Cmd+S 保存）。
- 切换模式会清空 `scene/hint/chapterId` 与两类错误；切换作品会重置全部编辑/结果/默认画风字段。
- `ctx.onCleanup`：置 `dead=true` 并移除容器上的四个监听，避免跨页面残留。

## 调用方式 / 依赖
- `src/app.js`（前端）：`PAGES.art = renderArt`、`NAV` 增加 `['art','画图工坊','image','#/art']` 作为第 3 项（共 6 项）；`renderSidebar` 的 `art` 分支显示「作品画室」作品列表（`a[data-art-work]` 点击写入 `localStorage['deepfin.art.project']`）；`src/router.js` 增加 `art` 路由 `/art`。
- 依赖：`../api.js`（get/post/put/patch/del/upload/mediaUrl）、`../store.js`（loadWorks/invalidate）、`../router.js`（navigate 未直接使用）、`../ui.js`（icon/esc/fmtNum/fmtDateTime/timeAgo/toast/errorText/confirmDialog/openModal/closeModal/emptyState/copyWithToast/copyText）、`../download.js`（downloadWithAuth）。
- 选择器（E2E 依赖）：`.art-page`、`.art-setup`、`#artProject`、`.art-char[data-id]`、`.art-char-empty`、`#artChapter`、`#artHint`、`#artScene`、`[data-art-action="gen-scene"|"generate"|"save-result"|"redraw"|"save-default-style"|"clear-default-style"|"filter-gallery"|"open-insert"|"upload-trigger"]`、`.style-chip[data-id]`、`#artStylePrompt`、`.art-result[data-result-id]`、`.art-result-img img`、`#artResCaption`、`#artResScene`、`.art-default-style`、`#artGallery`、`.art-card[data-id]`、`#artUpload`、`.modal-art-detail`、`#artDetailCaption`、`#artDetailScene`、`[data-art-detail]`、`.modal-art-insert`、`#artInsertChapter`、`[data-insert-action="confirm|cancel"]`、`.modal-art-lightbox`。
- 样式：`public/styles.app.css` 里程碑 5 段（`.art-*`、`.style-chip*`、`.modal-art-*`、响应式 1120/720）。
- 截图（`docs/screenshots/`）：`{light,dark}-art-{main,gallery,detail,insert}.png`；桌面 `desktop-exe-art.png`。

## 已知限制
- 图片库筛选在前端完成（一次取回该项目全部图片）；当前无分页。
- 删除确认后立即删库并关闭弹窗；章节里的失效标记由后端读取/保存/导出时清理。
- 「重画」使用已保存的描述与画风；弹窗/结果卡里尚未保存的修改不会带入（界面有提示）。
- 未配置文本模型时只能手写描述（`gen-scene` 报 `MODEL_NOT_CONFIGURED` 并给设置链接）；未配置画图模型时开始画图禁用并引导去设置。
- 复制描述依赖浏览器剪贴板权限；失败时 toast 提示手动选择文本复制（自动化无用户手势环境可能走失败提示）。

## v0.2.0 阶段 1 增补
### 职责/签名增补（v0.2.0 本次画图模型）
- 状态 `st.modelSettings`、`st.imageOverride`（'|' 分隔，切换作品清空，不落盘）；`st.models` 改为按 channels 能力判断。
- 辅助：`hasConfiguredCapability(settings, cap) -> boolean`（通道 apiKeyConfigured 且含能力模型；无 channels 时回退旧字段）；`configuredImageModels() -> [{channelId,channelName,model}]`（只含已配置通道的 image 模型）；`imageOverridePayload() -> {channelId,model}|null`；`imageOverrideHtml() -> string`（`#artImageOverride` 下拉，选项「默认（按任务分配）」+ 模型列表）。
- setup 步骤 4 渲染 `imageOverrideHtml()`；`onInput` 处理 `#artImageOverride` 更新 st.imageOverride；`generate()` 与 `redrawRecord()` 请求体：`if (imageOverride) body.override = imageOverride`。
- `afterGenerateError` 仅在 `IMAGE_MODEL_NOT_CONFIGURED` 置 `st.models.image=false`；未配置提示文案/链接保持（«画图模型未配置»«去设置配置画图模型»）。
### 依赖/数据流
- `loadInitial` 已 GET /settings；不新增端点；临时 override 只随当前页面会话存在，切作品重置。
### 限制
- 场景描述仍走 `art.scene` 任务（不随本次画图模型变化）；重画沿用当前临时画图模型（若已选择）。



## v0.4.2 合并收尾增补
- downloadRecord 经 downloadWithAuth → saveBlob：桌面端成功/回退/失败由保存管线提示（toast「已保存：文件名」或改存弹窗/错误 toast），仅在浏览器端（!r.desktop）保留「已开始下载：文件名」。

## v0.5.0 增补（生成设置抽屉 + 配置摘要 + 参考章节多选 + 单张）
- 状态新增 `chapterIds: string[]`、`chapterPickerOpen`、`chapterSearch`、`drawerOpen`（默认 false）；清空时机：`selectProject()`、`set-mode`、作品默认重置。常量 `MAX_REF_CHAPTERS=5`。
- 布局：`pageHtml()` 页头下新增 `.art-summary-bar`（`configSummaryHtml()`：模式/人物或自由创作/参考章节数或仅大纲/画风/画幅/每次 1 张 + `.art-drawer-toggle[data-art-action="toggle-drawer"]`）；中间 `.art-layout.art-layout-single` = `#artResultPanel`（`.art-result-topbar` 说明「每次只生成一张、只调用一次图像模型」+ 主按钮「开始画图」+ 有结果时「重画」+ `resultCardHtml()`）→ `galleryHtml()`；`setupPanelHtml()` 仅由 `drawerHtml()`（`#artDrawerPanel.app-drawer`，标题「生成设置」）渲染。
- 多选：`selectedRefChapters()`（按章节 index 排序）、`orderedRefIds()`、`chapterPickerHtml()`（按钮「选择参考章节（可多选）」+ 已选 `.ref-chip` 可移除 chips + 展开的 `#artChapterSearch` 搜索框 + `#artRefList` 按 `volumeTitle` 分组复选列表；满 5 后未选禁用）、`chapterPickerListHtml()`、`syncRefPickerDom()`（局部刷新 chips/计数/列表，不重绘整页以保留搜索焦点）。`genScene()` 人物模式传 `chapterIds: orderedRefIds()`（非空时），不再传旧 chapterId。
- 事件：`toggle-drawer`/`close-drawer`（打开聚焦抽屉关闭按钮，关闭回入口）、`toggle-chapter-picker`（聚焦搜索框/按钮）、`remove-ref-chapter`；change 处理 `input[data-art-ref-chapter]`（上限校验、按章号排序、更新摘要）；input 处理 `#artChapterSearch` 过滤列表；Esc 收起抽屉；`syncGenerateBtn()` 遍历全部 generate 按钮。`generate()/redrawRecord()` 每次只发一次请求。

