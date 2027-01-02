# public/js/pages/work.js

## 职责
单个作品页（`#/work/<id>`）——本里程碑为**占位页**（创作台留待里程碑 4）：读取作品详情并展示「作品已创建」横幅（仅当 `sessionStorage['deepfin.justCreated'] === id` 时，展示后移除）、作品头部（封面色、书名、状态徽标、模式/节奏标签、创建/更新时间）、「删除作品」（二次确认 → `DELETE /projects/:id` → 清缓存 → 回 `#/works`）、基础信息卡（一句话灵感、题材/标签、写作模式、创作节奏、每章字数、计划章数、视角、尺度、口味档案列表与权重、同人来源书书名）、口味与口味档案摘要、以及「创作台即将上线」提示卡（列出里程碑 4 将提供的逐章生成/对话式创作/大纲/故事圣经/自动连写等能力，附「返回作品列表」链接）。

## 导出与签名
- `export async function renderWork(container, ctx): Promise<void>`：`ctx.route.id` 为作品 id；读 `GET /projects/:id`；`justCreated` 标记消费；动作 `[data-work-action]`：`delete`（`confirmDialog({title:'删除这部作品？',…,danger:true})` → `api.del('/projects/:id')` → `store.invalidate('works')` → `emit('works:changed')` → `navigate('/works')`）、`retry`。加载/错误（404/网络）/删除中状态内联；`ctx.isActive()` 防过期写 DOM。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `work` 调用。依赖端点：`GET /api/v1/projects/:id`（返回 `{project, outline?, …}` 或项目详情）、`DELETE /api/v1/projects/:id`。`sessionStorage` 键 `deepfin.justCreated` 由 `work.js`（本页）创建后的 `workModal` 写入。

## 依赖
`api.js`、`store.js`（`invalidate`、`getCached('books')` 可选用于标题映射，详情已含口味档案摘要/来源书标题）、`ui.js`（`icon/esc/fmtWords/fmtNum/fmtDateTime/timeAgo/coverHtml/confirmDialog/toast/errorText/emptyState`）、`router.js`（`navigate`）。

## 数据流
创建成功 → `workModal` 存 `justCreated` 并导航 → 本页读取详情 → 头部显示「作品已创建」横幅（只显示一次）→ 用户删除需确认 → DELETE → 失效缓存 + 事件 → 返回作品列表。直接访问/刷新（无 justCreated）仍可看作品信息与删除；不存在则错误卡（返回列表/重试）。

## 示例
```js
const { project, profileRefs, sourceBook } = await api.get(`/projects/${encodeURIComponent(id)}`);
if (justCreated === id) { sessionStorage.removeItem('deepfin.justCreated'); showBanner = true; }
```

## 限制 / 备注
- 本页**没有**章节/大纲/对话/自动连写交互（创作台为里程碑 4），仅占位说明与基础信息；后端创作 API 已在里程碑 2 就绪（`docs/API.md` 第 12 节）。
- 删除不可恢复（二次确认文案已写明）；会级联删除该作品目录（后端处理）。
- 口味档案权重、来源书等展示字段取决于详情响应；缺失时以「—」占位，不报错。

---

## 里程碑 4：整页重写为「对话式创作台」（覆盖此前占位页说明）

## 职责
`#/work/:id` 页面：顶部作品名/模式与节奏分段（保存 PATCH、切换同人无来源书时弹出来源书选择）/导出菜单（全书 TXT、MD、MD+图片 ZIP、EPUB）/删除作品（二次确认后回 `#/works`）；三栏：章节目录（按卷、筛选 chips 全部/待写/草稿/已写、状态/字数、可收起、当前章高亮/写作中）、中间对话式创作或章节阅读/编辑、右侧 tabs（人物图鉴/大纲/故事圣经）。

## 主要函数（文件内闭包）
- 数据加载：`loadInitial()`（并行 GET project/chapters/messages/characters/story-bible/images/auto-write + 已存在时 outline）、`reloadChapters/Messages/Images/Characters/OutlineBundle()`；清理函数 `ctx.onCleanup` 停止轮询、取消任务订阅、移除容器事件监听。
- 渲染：`renderTop()`、`renderLeft()`（卷分组、状态筛选 `st.chapterFilter`、`data-chapter-filter`）、`renderChat()`（欢迎/空大纲引导/快捷 chips/消息气泡/草稿卡 `.draft-card`/typing/错误重试/输入框）、`autoBannerHtml()`（进行中/暂停/取消/全部章节已写完；**待写判断使用 `hasContent`**）、`outlineBusyHtml()`、`renderChapterInto()`、`consistencyHtml()`、`editorBlocksHtml()`、`renderRight()/renderRightBody()/charactersPanelHtml()/outlinePanelHtml()/biblePanelHtml()`。
- 对话与大纲：`sendChat(message)`、`generateOutline()`（`subscribeTask` 更新进度；完成后切到大纲 tab）、`confirmOutline()`（全自动节奏随后调用 `startAutoWrite()`）、`openOutlineEditor()`（`.modal-outline`：故事设定/主线节拍/分卷分章增删改，前端校验后 PUT /outline）。
- 章节：`openChapter(id, mode)`、`refreshOpenChapter()`、`enterEditState()`、`saveChapter()`（`serializeBlocks` → PUT，成功后回阅读态并刷新版本）、`openActionPrompt(action)`（`.modal-ce-prompt`，关闭时带 `{action,instructions}` 给 `onClose`）→ `chapterGenerate(action, instructions)`、`runConsistencyCheck()`、`fixByConsistency()`（把问题汇总发 `POST /chat {action:'custom', chapterId}`）、`openVersionsModal()`（`.modal-versions`：版本列表/并排对比/恢复）、`insertImageBlock(img)`（插在 `activeBlock+1`，否则章末，默认用图片 caption）、`exportChapter()`（`downloadWithAuth` → toast 文件名）。
- 右栏：`openCharacterModal(id)`（`.modal-character`：详情/出场/生成形象图/上传本地图/历史图）、`extractCharacters()`、`saveBible()`（PUT /story-bible；`data-bible-kind="character"` 映射 draft.characters）、`updateBibleFromChapter()`（POST /story-bible/update）、`mutateBibleDraft(fn)`。
- 全自动连写：`startAutoWrite()`、`autoAction('pause'|'resume'|'cancel')`、`startAutoPolling()`（每 1.3s GET /auto-write；仅在当前章/暂停/取消状态变化时重绘对话区，避免打断输入焦点；结束时刷新大纲/消息/图片/章节并 toast）、`stopAutoPolling()`。
- 导出/切换：`exportBook(format)`、`deleteProject()`、`onSetMode(value)`、`onSetPacing(value)`、`openSourceBookPicker(books,onChoose)`。

## 事件与状态
- 事件委托：容器 click/input/change/keydown/focusin；`data-studio-action` 动作（reload-page、toggle-export、delete-project、set-mode、set-pacing、toggle-chapters、right-tab、open-chapter、back-to-chat、generate-outline、confirm-outline、outline-edit、auto-start/pause/resume/cancel、send-chat、retry-chat、quick-chip、extract-characters、open-character、chapter-edit/cancel-edit/save-chapter/chapter-insert-image/ce-move-image/ce-delete-image/chapter-versions/chapter-check/consistency-fix/chapter-generate/export-chapter、save-bible/update-bible/bible-add-char|del-char|add-timeline|del-timeline|add-foreshadow|del-foreshadow）；导出项 `[data-export]`；章节筛选 `[data-chapter-filter]`。
- 编辑块：文字块 `textarea.ce-text[data-ce-block]`（自动高度、记住 `activeBlock`）；图片块 `.ce-image-block[data-ce-image]`（`[data-ce-caption]`、`[data-ce-width]`、上/下移、删除）；保存 `PUT /chapters/:cid {content}`；字数由后端纯文本口径计算（插图/图注不计）。
- 弹窗结果传递：`openModal` 返回 state 不返回 Promise——带结果关闭走 `closeModal(result)` + `onClose(result)`（`openActionPrompt` 即此模式）；其他模态框在 `onMount(el)` 内绑定事件委托。
- 依赖：`../api.js`、`../store.js`、`../router.js`、`../ui.js`（icon/esc/.../setProgressWidth/stageLabel/isModelConfigError）、`../imagePicker.js`、`../content.js`、`../download.js`。
- 已知限制：草稿卡与章节列表来自摘要接口（无正文，用 `hasContent`）；AI 改写会把旧图标记放末尾；旧版占位页的 `.created-banner` 等选择器已不存在（E2E 已更新）。

---

## 里程碑 5 增补：人物图鉴「生成形象图」统一走画图工坊流程
- `openCharacterModal(characterId)` 重写（其余创作台逻辑不变）：闭包新增 `sceneText`（画面情节描述草稿）、`sceneBusy`、`stylePresetId`、`stylePrompt`（初始取 `st.project.artStyle`：`presetId`/`stylePrompt`）、`artPresets`（`load()` 时 `GET /art/style-presets` 一次，失败不影响手写提示词）。
- 弹窗左列新增：`#charPrompt`（补充想法，≤500，用于生成描述）、`[data-char-action="gen-scene"]`「生成画面情节描述」按钮 + `#charScene` 文本域（≤1200，可编辑；留空时点生成形象图会自动先写一段）、`#charStylePreset`（「不选预设」+ 15 个预设名）、`#charStylePrompt`（画风提示词，优先级最高）；保留原有「上传本地图片」`#charUpload` / `pick-upload`。
- 点击 `gen-scene`：`POST /projects/:pid/scene-description {characterId, hint?}` → 写入 `sceneText` 并重绘/toast「可修改后再点生成形象图」（不画图）。
- 点击 `generate`：若 `sceneText` 为空先调用同一场景描述接口；随后 `POST /projects/:pid/images/generate {characterId, asPortrait:true, sceneDescription, stylePreset, stylePrompt, aspect:'portrait'}`（取代旧的 `/characters/:cid/image/generate` 调用）；成功后 `reloadCharacters()/reloadImages()` + `load()` 重新读取人物详情 + `renderRight()`，toast「形象图已生成并设为人物形象图（已进入项目图片库）」；失败在弹窗内 `err` 与 toast 展示（未配置模型时由后端错误 message 引导去设置）。
- 输入/变更监听：`input` 同步 `charPrompt/charScene/charStylePrompt`；`change` 同步 `charStylePreset` 与 `charUpload`；渲染期间 `busy` 禁用相关控件。人物卡头像仍由 `reloadCharacters()` 刷新（最新形象图 URL）。
- E2E：`tests/ui/real-ui.mjs` 中人物图鉴步骤改为先生成/编辑画面情节描述、选 `anime-guofeng` + 画风词，再出图并断言 `source:'character'` 与人物 `image.libraryId`；旧 `tests/projects-api.test.mjs` 仍覆盖旧人物接口的兼容行为。

## v0.2.0 阶段 1 增补
### 职责/签名增补（v0.2.0 本次模型）
- `st.modelSettings`（loadInitial 并行 GET /settings）；`st.chatOverride={open,channelId,model,thinking}`（仅本次、不落盘）。
- 辅助：`capModels(cap) -> [{channelId,channelName,model}]`；`parseModelVal(v) -> {channelId,model}`（`channelId|model`）；`chatOverridePayload() -> {channelId?,model?,thinking?}|null`；`resetChatOverrideState(keepOpen)`；`chatOverrideHtml() -> string`（折叠按钮 `[data-studio-action="toggle-chat-override"]` + 展开面板 `#chatOverrideModel`、`#chatOverrideThink`、`#chatOverrideThinkVal`、`[data-studio-action="reset-chat-override"]`）。
- `sendChat(rawMessage)`：请求体新增 `...(override ? {override} : {})`（POST /chat）；成功后 `resetChatOverrideState(false)`；失败保留 override 以便重试同一条。
- 事件：`onClick` 新增 toggle/reset-chat-override（重新 renderCenter 并滚动消息到底）；`onInput` 处理 `#chatOverrideThink`（更新 st.chatOverride.thinking/档位名/控件 class）；`onChange` 处理 `#chatOverrideModel`（解析 channelId/model → renderCenter）。
- 人物详情弹窗 `openCharacterModal`：新增局部 `imageOverrideVal` 与 `#charImageModel`（本次生图模型，只列 image 模型）；`change` 记录；`images/generate` 请求体附 `override:{channelId,model}`，成功后清空并重载详情。
- 依赖：仅新增 GET /settings 与上述 DOM/事件；其余创作台流程不变。
### 示例
```js
const override = chatOverridePayload(); // 例如 {channelId:'ch_text', model:'deepseek-v4-pro', thinking:'high'}
await api.post(`/projects/${pid}/chat`, { message, action:'auto', ...(override?{override}:{}) });
```

---

## v0.2.0 阶段 2 增补（章节视图 S4 套路词 / S5 文风贴合度）
- 新函数：'fitEnabled()'（'st.modelSettings?.analysis?.styleFit'）；'refreshChapterCliches(chapterId,{render=true})'（GET '/projects/:id/chapters/:cid/cliches' → 'st.chapterView.cliches' → 可选 'renderCenter()'；失败静默）；'applyFitBars()'（把 '[data-fit-bar]' 映射为 DOM 'style.width'，CSP 无内联 style）；'runStyleFit()'（'cv.fitBusy' 防重入 → 'POST /style-fit' → 更新 'chapter.styleFit' 与 'st.chapters[idx]' → toast「文风贴合度评估完成：N 分（本地指标；LLM 评审不可用）」；失败 'cv.error' + toast）；'chapterInsightsHtml(cv)'。
- 'chapterInsightsHtml(cv)' 输出 '.chapter-insights'：① S4 'details.cliche-box'（仅 'cv.cliches' 存在且非生成中）：摘要「套路词检测：N 处（M 个词）· 按设置里的 AI 腔词表（X 个词）确定性扫描」，有命中时列出词 ×次数 + 上下文 '…before<mark>text</mark>after…'；无命中提示仍会附带约束；② S5 'section.stylefit-panel'（仅 'fitEnabled()' 为真或 'cv.chapter.styleFit' 已存在且非生成中）：分数 tag（≥75 ok / ≥50 warn / 否则 danger）、本地/LLM 分、baseline 文案（book/chapters/default）、时间/模型；按钮 'data-studio-action="chapter-style-fit"'（无正文/生成中/自检中禁用）；已评估时显示理由列表与五项分项条（'data-fit-bar'）、'llmError' 时提示仅本地评分。
- 'renderChapterInto'：阅读视图顺序改为 '${consistencyHtml()}${chapterInsightsHtml(cv)}${readHtml}'；末尾调用 'applyProgressBars(); applyFitBars();'。
- 刷新时机：'openChapter' 成功后 'refreshChapterCliches(chapterId)'；'chapterGenerate' 把响应 'data.styleFit' 合并进 'ch' 并更新 'st.chapterView.chapter'/'st.chapters[idx]'，toast 分数或 'styleFitError'，随后 'refreshChapterCliches'；'saveChapter'、版本恢复后也刷新套路词；'data-studio-action="chapter-style-fit"' → 'runStyleFit()'。
- 'st.modelSettings' 仍来自页面加载时的 'GET /settings'；S5 关闭且无 'styleFit' 时不渲染面板（无 UI/调用）。
- 测试：'tests/ui/real-ui.mjs'（「创作台章节视图：S4/S5」步骤断言 cliches API 与视图一致、手动评估写 'chapter.styleFit'、重评调用 +1；截图 '{light,dark}-studio-read.png' 含面板）。

## v0.3.1 增补（创作台删除统一流程）
- import `deleteProjectFlow`（deleteFlow.js）；`deleteProject()` 重写：`const result = await deleteProjectFlow(st.project); if (result?.deleted) { stopAutoPolling(); navigate('/works'); }`。
- 确认框文案/级联范围/「不可恢复」/请求期间禁用同名删除按钮（含创作台 `[data-studio-action="delete-project"]`）/409 中文提示（AUTO_WRITE_IN_PROGRESS/PROJECT_BUSY）/成功 toast「已删除作品《书名》」/works:changed 刷新均与作品卡、侧栏一致；失败时不停止轮询、不跳转。
- 旧文案「将删除…无法恢复」改为统一「将永久删除作品《书名》…删除后不可恢复」；旧 e2e 断言同步为不可恢复。


## v0.4.2 合并收尾增补
- 导出提示：exportBook / exportChapter 在桌面端保存成功由 saveBlob 显示「已保存：文件名」或改存提示，不再额外 toast；浏览器端（!r.desktop）仍提示「已开始下载：文件名」。
- 大纲编辑弹窗（openOutlineEditor）上限动态化：maxOutlineChapters = Math.max(100, 计划章数, 既有大纲章节数)、maxOutlineVolumes = Math.max(20, maxOutlineChapters, 既有卷数)；标题文案「每卷至少 1 章；上限随计划章数放宽（最多 N 卷 / M 章）」；add-volume 按钮禁用/点击与 add-chapter 防超限、保存校验改为动态上限错误文案「卷数需在 1~N 之间」「章节总数不能超过 M 章」。不再写死 20 卷 / 100 章。

## v0.5.0 增补（入口化抽屉 + 连写新选项 + 单列圣经 + 口吻字段）
- 结构/状态：`paintShell()` = `#studioTop` + `#studioDrawerBar`（.studio-toolbar）+ `.studio-workspace`（`#studioCenter` + `#studioDrawer`）；`st.drawer: null|'chapters'|'characters'|'outline'|'bible'|'settings'`；移除 `rightTab/chaptersCollapsed/studioLeft/studioRight`。新增 `chaptersPanelHtml()`、`settingsPanelHtml()`（写作模式/节奏+说明+摘要）、`renderDrawerBar()`、`renderDrawer()`、`setDrawer(k,{focus})`；`renderLeft()/renderRight()` 为重绘入口栏+抽屉的包装。入口按钮 `[data-studio-action="drawer"][data-drawer]`（5 个，aria-expanded/controls），`drawer-close` 关闭；Esc 关闭；打开聚焦抽屉关闭按钮、关闭回原入口；仅一个 `st.drawer`。`openChapter()` 自动清空 `st.drawer`；`generateOutline()` 完成切 `st.drawer='outline'`。
- 连写：`autoPendingCount()`、`autoLimitValue()`、`autoLimitLabel()`、`autoStartLabel()`；状态 `st.autoLimitMode('all'|'current'|'custom')`、`st.autoCustomN`（localStorage `deepfin.autowrite.customN`，默认 5）、`st.autoAfter('pause'|'cancel')`。`startAutoWrite()` POST `{limit, after}`；`autoBannerHtml()` 输出开始前分段/自定义 N 输入 `#autoCustomN`/开始按钮 `data-auto-start-label`、运行中「本批 x / N 章 · 剩余 y 章」+ 进度、`auto-stop-after`（pause/cancel/空=撤销）待生效与撤销、`auto-cancel`「立即取消连写（中断当前生成）」；`stopAfterChapter(action)` 调 `POST .../stop-after-chapter`；轮询 key 加入 batchWritten/stopReason/afterChapterAction，结束 toast 区分 limit-cancel/after-chapter-cancel/user-cancel/完成。
- 故事圣经：人物卡新增 口癖（speechTics）、口吻对话示范（speechExamples，每行一句、≤3 句）、禁用腔调（speechAvoid）→ `bfield` 单列；`onInput` 对 speechExamples 按行切数组；`saveBible()` 原样提交；人物详情弹窗显示「口吻设定」；大纲摘要 `.outline-fields` 单列；时间线卡保留 `bible-row-3` 类（布局单列）。
- 样式：.studio-drawer 为工作区内 absolute 浮层（宽 380/最大 calc(100%-48px)）；`.studio-page` 100% 高（浏览器 100vh）；见 styles.app.css v0.5.0 段。

## v0.5.1 增补（输入区收紧：快捷指令浮层菜单 + 模型/思考同行）
- 状态新增 `st.chatQuickOpen: false`（与 `st.chatOverride` 并列；不落盘；切页/发送/打开模型浮层时收起）。
- 新增 `quickMenuHtml(chips, hasOutline) -> string`：`.chat-quick` 内为「快捷指令 ▾」按钮（`data-studio-action="toggle-quick-menu"`，`aria-expanded / aria-haspopup="true" / aria-controls="chatQuickMenu"`，`st.chatBusy || !hasOutline` 时 disabled）+ 展开时的 `#chatQuickMenu.chat-quick-panel[role="menu"]`，内含原 7 个 `.chip-btn[role="menuitem"][data-studio-action="quick-chip"][data-message]`（点击仍直接 `sendChat(message)`；菜单项不再单独写 disabled，因为禁用时入口按钮不可展开）。
- `chatOverrideHtml()` 保留原按钮、`#chatOverrideModel`、`#chatOverrideThink`、`#chatOverrideThinkVal` 与 `reset-chat-override`；按钮新增 `aria-controls="chatOverridePanel"`，面板新增 `id="chatOverridePanel"`；展开面板改为向上绝对定位浮层（见 styles.app.css v0.5.1 段）。
- `renderChat()` 输入区 DOM：移除原 `.chat-chips` 常驻行；改为 `.chat-tools-row` 一行 = `quickMenuHtml(...)`（左）+ `chatOverrideHtml()`（右），其下 `.chat-input-row`（textarea + 发送按钮）与 `.chat-tip` 位置不变；外层 `.chat-composer` 类名不变。
- 事件（`onClick`）：新增 `toggle-quick-menu`（busy/无大纲直接 return；切换 `st.chatQuickOpen`，打开时关 `st.chatOverride.open`；renderCenter 后聚焦菜单首项或回到入口按钮）；`toggle-chat-override` 打开时同步关 `st.chatQuickOpen`；`quick-chip` 先将 `st.chatQuickOpen=false` 再 `sendChat`。`onKeydown`：Esc 在无抽屉时关闭已展开的快捷指令/模型浮层并把焦点还给对应按钮（原抽屉 Esc 优先）。
- 行为不变：7 条快捷指令仍直接发送、无大纲/生成中禁用、`chatOverridePayload()`、`resetChatOverrideState`、发送成功后恢复默认、失败保留 override 等均未改。
- 对应 E2E（tests/ui/real-ui.mjs）：写章步骤先点 `toggle-quick-menu` 等 `#chatQuickMenu` 出现再点 quick-chip（本轮未运行测试，仅静态更新）。

## v0.5.2 增补（对话工具回执标签）
- `messagesHtml()`：assistant 消息若带 `meta.changes`（非空字符串数组），在气泡下方渲染 `.msg-tool-meta`（`aria-label="已执行的作品修改"`）小标签列表：最多显示前 8 条 `.msg-tool-chip`（check 图标 + `esc(change)`），超出显示「+N」；老消息无 meta 不渲染；`esc` 转义。草稿卡仍在其后。
- 刷新：沿用 `sendChat` 成功后 `reloadChapters() + reloadOutlineBundle()` 再 `renderTop/renderLeft/renderRight/renderCenter`——大纲（含 confirmedAt）、人物、故事圣经缓存与待确认状态会即时同步（大纲抽屉/顶部标签随 re-render 更新）；无需新接口。
- 样式见 styles.app.css v0.5.2 段（`.msg-tool-meta/.msg-tool-chip`）。

## v0.5.3 增补（后台自检轮询 + 全量更新故事圣经与摘要）
- state 新增 `consistencyQueue:{running:null,pending:[]}`、`consistencyPollTimer:null`、`bibleFull:null`。
- 新函数：`queueActive(q)`、`isChapterChecking(id)`、`stopConsistencyPolling()`、`reloadConsistencyQueue(render=true)`（GET /projects/:id/consistency-queue；队列归属变化时刷新列表/右栏/当前章）、`startConsistencyPolling()`（1.5s 轮询；队列清空后停轮询并刷新列表/当前章结果）。
- `chapterRowHtml`：`isChapterChecking(ch.id)` 为真时状态显示「检查中…」+ `st-writing` 样式。
- `loadInitial` 并行拉取 consistency-queue，初始化队列并在活跃时启动轮询；`startAutoPolling` 两分支同步队列并在活跃时启动轮询；`startAutoWrite` 成功后拉队列；`onCleanup` 停止轮询。
- `consistencyHtml`：当前章在后台检查且尚无结果时显示「一致性自检进行中… / 检查中…」面板。
- 新函数 `startBibleFullUpdate()`：POST `/story-bible/full-update` → 记录 `st.bibleFull = {active,taskId,status,progress,message,error}` → `api.subscribeTask`（onTask 更新进度/错误；onDone completed 时刷新 outline/chapters、render、toast「故事圣经与摘要已全量更新」；失败显示「更新失败（旧数据未改动）：…」）；`biblePanelHtml` 顶部新增 primary 按钮 `data-studio-action="bible-full-update"`（文案「更新故事圣经与摘要」，进度/错误行；禁用条件 autoWrite/outlineBusy/bibleBusy/savingBible/bibleFull.active）；旧 `update-bible` 保留；自动连写提示改为不再自动维护圣经。
- 事件代理 `data-studio-action` 新增 `bible-full-update`。

