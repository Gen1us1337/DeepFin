# public/js/pages/settings.js

## 职责
设置页（`#/settings`）——六个分区独立渲染、共用根事件委托，保存某一分区不会丢失其它分区未保存的输入：
1. **模型 API**（`#apiBox`）：文本模型（预设 DeepSeek 官方 / 自定义；Base URL、模型、Pro 模型、API Key 密码框、清除 Key、测试连接、拉取模型列表并点击芯片回填）、画图模型（硅基流动 / 自定义；Base URL、模型、备用模型、Key、测试/拉取模型）、Embedding 与检索（检索方式 auto/local/vector 分段按钮；预设 硅基流动 / 自定义 / 本地；Base URL、模型、Key；测试；本地模式禁用 URL/模型/Key 并说明本地关键词 BM25）。密钥只写不读：输入框永远为空（placeholder 显示「已配置（掩码）· 留空保持不变」），保存时未输入则发送 `'__KEEP__'`，清除 Key 发送空串；「保存模型与检索设置」`PUT /settings`（`textModel/imageModel/embedding/retrieval`）；「测试连接」先保存当前表单再 `POST /models/test {kind}`（本地 embedding 不请求）；「拉取模型列表」`GET /models?kind=text|image`（表单有未保存 Key 时先保存再拉取）；结果 `.test-result.ok/.bad`；提示卡说明；密钥/保存说明。
2. **人设与口吻**（`#personasBox` / `#toneBox`）：人设列表（内置「默认编辑」不可编辑/删除；自定义人设编辑/删除按钮）；「新增人设」弹窗（`#pmName/#pmDesc/#pmExample`，实时更新 `#pmPreview` 气泡：首字头像 + 示例语气；`POST /personas` / `PUT /personas/:id` / `DELETE /personas/:id`（确认框；响应 `fallbackApplied` → toast 说明已回退默认编辑））；两个独立口吻开关 `personaReport`（口味分析报告口吻）/ `personaChat`（创作对话口吻）：`role=switch` + 人设下拉（开关关闭时禁用）+ 示例气泡 + 说明「只换口吻，不改数据与正文」（`PUT /settings {personaReport:{enabled|personaId}}`）；保存后重新 `GET /settings` 同步。
3. **外观**（`#appearBox`）：亮色/暗色大卡片（`aria-pressed`、`.active`），调用 `theme.applyTheme` + 尽力 `PUT /settings {theme}`；监听 `deepfin:theme` 重绘。
4. **自动更新**（`#updateBox`）：`autoUpdateCheck` 开关（`PUT /settings`）、当前版本徽标；「立即检查」→ `GET /update/check?force=1`；结果显示 `.update-box(.has-update/.ok/.bad)`：有新版本（版本号、名称、发布时间、更新说明 `<pre class="release-notes">` 截断 4000 字、安全外链 `target="_blank"`、只检查不下载提示）/ 已是最新 / 暂无发布版本（404）/ 离线或超时 / 检查失败；页面加载时后台 `GET /update/check?force=0` 读取缓存结果并更新 `#updateResult`。
5. **应用间通信**（`#connectBox`，卡片 `#connectCard`）：本地 API 基地址 `location.origin + '/api/v1'`（复制按钮，`#apiBaseUrl`）；API Token 状态标签（服务器已配置/掩码、当前浏览器已保存）；生成（`PUT /settings {apiToken:{token(32 hex),enabled:true}}` 后 `api.setToken` 并存本机）、重置（确认框 → 新 token → 旧 token 立即失效）、停用/启用（启用要求本浏览器已保存令牌，避免自锁）、复制令牌、展示 `#tokenShown`（仅本机可用时）；未保存但服务器已配置时显示粘贴框 `#tokenPaste` +「保存并验证」→ `api.verifyToken` 通过后 `api.setToken`；说明区（Bearer、`?token=` 用于 SSE/媒体、本界面自动携带、`/health` 公开、curl/SSE 示例）。
6. **关于**（`#aboutBox`，卡片 `#aboutCard`）：版本、许可证（PolyForm Noncommercial 1.0.0）、GitHub 外链、数据目录说明（Windows 安装版 `%APPDATA%\DeepFin\data`；便携版 `<exe 所在目录>\data`；浏览器/开发模式项目根 `data/`）、本地运行/无遥测声明。

## 导出与签名
- `export async function renderSettings(container, ctx): Promise<void>`：初始并行 `GET /settings`、`store.loadPersonas(true)`、`store.loadHealth(true)`（版本）；内部模块级状态 `s (公开设置)`、`personas`、`apiForm {text,image,embedding,retrievalMode,clearKey…}`、`modelLists`、`apiTest`、`busy {apiSave,apiTest,models,tone,autoSave,checkUpdate,token}`、`updateInfo {loading,result,error,checking}`；子渲染 `renderApiBox/renderPersonasBox/renderTonesBox/renderAppearBox/renderUpdateBox/renderConnectBox/renderAboutBox`。事件委托：`container` click/input/change；`document` 的 `deepfin:theme`；`ctx.onCleanup` 全部移除。动作名 `data-set-action`：`save-api`、`test-api`、`list-models`、`pick-model`、`toggle-clear-key`、`retrieval-mode`、`new-persona`、`edit-persona`、`delete-persona`、`toggle-tone`、`toggle-auto-update`、`check-update`、`generate-token`、`reset-token`、`toggle-token`、`store-token`、`copy`、`set-theme`；表单字段 `data-api="text.baseUrl"` 等；预设 `data-api-provider="text|image|embedding"`；口吻人设 `select[data-set-action="change-tone-persona"]`；弹窗内 `[data-pm-action="save|cancel"]`、`[data-pm-field]`。

## 调用方式 / 参数 / 返回
由 `app.js` 路由 `settings` 调用；侧栏「设置分区」通过 `#sec-api/#sec-people/#sec-look/#sec-connect/#sec-about` 滚动定位。关键端点：`GET/PUT /settings`、`POST /models/test`、`GET /models`、`GET /personas`、`POST/PUT/DELETE /personas…`、`GET /update/check?force=0|1`、`POST /tasks/:id/cancel`（无直接调用）、`GET /health`。`DATA_DIR_LABEL` 来自 `ui.js` 并附带桌面版/便携版说明。

## 依赖
`api.js`、`store.js`（`loadPersonas(true)`、`loadHealth(true)`、`invalidate('personas')`、`getCached` 无直接使用）、`theme.js`（`currentTheme/applyTheme`）、`ui.js`（`icon/esc/timeAgo/fmtDateTime/toast/errorText/confirmDialog/openModal/closeModal/copyWithToast/isModelConfigError/safeExternalUrl/DATA_DIR_LABEL/$$`）。

## 数据流
- 加载：`GET /settings` → `syncApiForm()` 填充表单（Key 字段始终空、`clearKey=false`）→ 渲染六区；`GET /health` 取版本；后台 `GET /update/check?force=0` 更新更新面板。
- API 保存：校验必填 → 组 payload（`apiKey: clearKey ? '' : (typed ? typed : '__KEEP__')`）→ PUT → `applySettings(data.settings, {syncApi:true})`（重置表单/清空测试结果）→ 重绘 → toast。测试：`runTest(kind)` 先 `doSaveApi(true)` 再 `POST /models/test`；`busy.apiTest` 确保只显示最近一次结果。模型列表：`GET /models?kind=…` → `modelLists[kind]` → 芯片；点击 → 写回 `apiForm[kind].model` → 重绘。
- 人设：弹窗保存 → 失效 personas → `refreshPersonasAndSettings()`（并列 `loadPersonas(true)` + `GET /settings`）→ 重绘人设/口吻两区；删除 → 确认 → DELETE → 同上（`fallbackApplied` toast）。
- 口吻：开关/下拉 → PUT → 用返回的 settings 更新 `s` → 重绘口吻区。
- 更新：开关 → PUT；立即检查 → `force=1` 结果面板 + toast；切换状态时用局部 `updateInfo.result` 调整。
- 令牌：生成/重置/启停 → PUT → 成功后 `api.setToken(new)` → 重绘连接区；「保存并验证」→ `api.verifyToken` → `api.setToken`；所有步骤页面自身后续请求自动携带令牌（已验证启用后本界面仍可用、无令牌 401、重置后旧令牌 401）。

## 示例
```js
// 保存（密钥留空 = 保持已保存的 Key）
await api.put('/settings', {
  textModel: { provider:'deepseek', baseUrl:'https://api.deepseek.com/v1', model:'deepseek-flash', proModel:'deepseek-v4-pro', apiKey:'__KEEP__' },
  imageModel: { … }, embedding: { … }, retrieval: { mode:'auto' },
});
```
```js
// 生成并启用 API Token（同时存到本机浏览器）
const token = randomToken(); // 32 hex
await api.put('/settings', { apiToken: { token, enabled: true } });
api.setToken(token);
```

## 限制 / 备注
- 密钥只在输入框存在期间留在内存 `apiForm`，保存成功后立即清空；公开设置只回显掩码；未输入 Key 时不会POST 明文；`清除 Key` 需保存后生效并可撤销。
- 「拉取模型列表」若仅修改了 Base URL/模型但未改 Key，可能使用已保存配置（如需按新地址拉取请先保存）；带新 Key 时会自动先保存再拉取。
- 启用 Token 的「启用」按钮在浏览器未保存令牌时禁用（防止把当前页面锁在外面）；换浏览器需要粘贴已有令牌或重置。
- 自动更新只检查、不下载、不自动覆盖；外链通过 `target="_blank" rel="noopener noreferrer"`（Electron 壳会交给系统浏览器打开）。
- 设置页无独立保存按钮用于人设/口吻/外观/令牌操作（即时生效）；API 表单需点「保存模型与检索设置」才写入。
- 页面关闭/路由离开后仍在飞行的请求回调通过 `ctx.isActive()` 检查或渲染到已移除节点，无副作用。

## v0.2.0 阶段 1 增补
### 职责增补（v0.2.0 模型与思考 / 外观三卡片）
- 模块级状态新增：`catalog`（GET /model-catalog）、`channelBusy{test,delete}`、`channelTestResult{}`、`taskSaveTimers Map`、`taskSaveChain`。
- 新辅助函数：`providerDef(id)`、`capabilityModels(cap)`、`taskList()`、`groupList()`、`ensureTaskModel(id)`、`toChannelPayload(c)`（masked 已配置 Key → '__KEEP__'）、`saveTaskEntry/saveTaskNow/queueTaskThinking`、`channelTestHtml(test)`、`channelCardHtml(ch)`、`thinkingCtlHtml(task)`、`taskRowHtml(task)`、`modelSectionHtml()`、`apiHtml`（新 UI + `<details id="advancedBox">` 内保留 `legacyApiHtml()` 旧表单）、`openChannelModal(channelId)`、`deleteChannel(id)`、`testChannelCard(id)`、`resetTaskGroup(groupId)`、`resetTaskThinking(taskId)`、`updateThinkUi(ctl, level)`。
- 新动作 `data-set-action`：`new-channel`、`edit-channel`、`delete-channel`、`test-channel`、`reset-group`、`reset-thinking`；表单 data 属性：`[data-task-model]`、`[data-task-fallback]`、`[data-task-thinking]`（range 0..4 → auto/off/low/high/max）、`[data-think-ctl]`、`[data-think-val]`。通道弹窗动作 `data-ce-action`：`cancel/toggle-clear/add-model/remove-model/cap/fetch-models/add-fetched/test/save`；字段 `data-ce-field`；拉取复选框 `[data-ce-fetched]`；模型行 `[data-ce-row]`。
- 通道弹窗本地草稿 `d`：`{id,name,provider,baseUrl,apiKey,clearKey,apiKeyConfigured,apiKeyMasked,models[],fetched,fetchedError,testResult,error,busy,isNew}`；provider 切换联动预设 baseUrl/name/默认模型；fetch 调 `POST /channels/fetch-models {channelId?,channel:草稿}`；test 调 `POST /channels/test`；save 调 `PUT /settings {channels:[...others,payload], apiKey: clearKey?'':typed||'__KEEP__'}`。
- 外观：`appearanceHtml()` 三卡片（light/dark/system，`data-set-action="set-theme" data-value=...`，`aria-pressed` 依据 `theme.currentThemePreference()`）；点击仅 `s.theme=pref; theme.applyTheme(pref,{persist:true,syncServer:true}); renderAppearBox()`（自动保存，无单独 PUT）。
- 初始加载并行 `api.get('/model-catalog').catch(()=>null)`；`version` 默认 '0.2.0'；页面标题「模型与思考（模型 API）」。
### 事件/数据流
- 初始 GET /settings → 渲染通道卡+任务分组；任务模型下拉/备用下拉/滑条触发 PUT `{taskModels:{id:entry}}`（滑条 380ms 防抖），成功 applySettings 返回；失败回滚重新 GET settings。删除通道把引用任务重置为自动并在同一 PUT 提交。通道测试/拉取结果只存内存。
### 依赖
- 仍依赖 `api/store/theme/ui`；使用 `theme.currentThemePreference/applyTheme`；无新第三方依赖。
### 限制
- 旧版直连表单与检索方式仅保留在折叠的「高级选项」中（DOM 存在但不可见），新模型配置以 channels+taskModels 为准；切通道删除被任务引用的通道时 UI 自动重置相关任务；编辑通道中移除被引用模型会被后端拒绝并显示在弹窗。

---

## v0.2.0 阶段 2 增补（「分析与文笔」分区）
- 新分区 '#sec-analysis'（位于「模型与思考」之后、「人设与口吻」之前）→ '#analysisBox'；'analysisHtml()' 渲染 '#analysisCard'：默认分析方式分段按钮（'data-set-action="analysis-mode"' data-value chapter|whole）、并发下拉 '[data-set-action="analysis-concurrency"]'（onChange 保存）、短章合并开关（'analysis-shortmerge-toggle'，仅提交 '{enabled}'）、阈值输入 '#anThreshold' +「保存阈值」（'analysis-save-merge'，提交 '{enabled, threshold, maxBatchChars:max(threshold,旧值)}'）、S1/S5 开关（'analysis-toggle' data-field styleMetrics|styleFit；'aria-label' 使用纯文本，标题 HTML 不放进属性）、词表 textarea '#clicheWordsInput' +「保存词表」（'analysis-save-cliches' → 每行一个、去空去重、≤300 且每条 ≤30、非空校验）+「恢复默认词表」（'analysis-reset-cliches' → 'GET /taste/cliche-words/default' 后 PUT 并回填 textarea）。
- 辅助：'analysisSave(patch, okMsg)' → 'PUT /settings' → 'applySettings(data.settings)' → 'renderAnalysisBox()'；'saveClicheWords()'；'resetClicheWords()'；'renderAnalysisBox = () => $box('#analysisBox').innerHTML = analysisHtml()'（初始渲染调用；'paint'/事件后局部重绘）。
- 事件：'onClick' 新增 'analysis-mode / analysis-toggle / analysis-shortmerge-toggle / analysis-save-merge / analysis-save-cliches / analysis-reset-cliches' 分支（置于 new-channel 之前）；'onChange' 顶部处理 '[data-set-action="analysis-concurrency"]'。
- 阈值输入用 '.an-threshold-input'（CSS 宽 110px，无内联 style，满足 CSP 'style-src 'self''）。
- 其它分区（模型与思考、人设与口吻、外观、自动更新、连接、关于）逻辑不变；任务列表现 16 行（style.fit 在「口味分析」组），文本思考滑条 14 个。
- 测试：'tests/ui/real-ui.mjs'（设置页 16 任务断言 + 新「分析与文笔」步骤：默认方式切换、并发 2↔3、阈值 1800↔1500、开关不丢阈值、S1/S5 开关、词表 4 词↔恢复默认 99 词；S5 保持开启供后续章节视图验证）。

## v0.2.1 增补
- 版本兜底常量由 `'0.2.0'` 改为 `'0.2.1'`（`health?.version || appMeta?.version || '0.2.1'`）；设置页布局/通道卡片/测试连接渲染逻辑不变。
- 通道测试后端 `LLMAdapter.testConnection` 改为关闭思考 + `max_tokens=64` + 空内容重试 1 次；设置页仍在通道卡片显示“文本连接成功（模型 · N ms）”。E2E 截图循环新增 `{light,dark}-settings-channel-test.png`（点击首个通道卡片测试连接成功后的结果）；`tests/ui/real-ui.mjs` 既有通道测试步骤（文本/生图/向量、草稿测试）继续通过。

## v0.3.0 增补（设置页分批设置 / 省 token 开关 / 一键省钱预设）
- 版本兜底改 0.3.0；分析与文笔分区标题/说明更新（包含分批发送、精简固定上下文、引文降级、一键省钱预设）。
- 原短章合并控件替换为“分批发送”：开关 data-set-action="analysis-batch-toggle"，每批最多章数 #anBatchChapters（1–10），每批最多字数 #anBatchChars（3000–20000），保存 data-set-action="analysis-save-batch"；PUT analysis.batch 嵌套部分更新，切换开关保留自定义章数/字数。
- 两个新开关（data-set-action="analysis-toggle" data-field）：slimContext（精简固定上下文）、lenientQuoteDegrade（引文校验失败本地降级）；与 styleMetrics/styleFit 共用处理器；默认均 true。
- “一键应用省钱推荐配置”按钮 data-set-action="apply-savings-preset"：confirmDialog 列出将改项 → PUT taskModels（off：taste.map、keywords.suggest、consistency、characters.extract、bible.update、persona.wrap、style.fit、chat.reply、art.scene；low：taste.reduce、taste.global；outline/chapter.write/chapter.revise 不动；不改通道/模型/fallbackModel）+ analysis:{slimContext:true,lenientQuoteDegrade:true}；成功 notice 并重新渲染按钮状态。
- 其余设置卡片/通道/任务滑条逻辑不变；desktop-smoke 断言新文案“分批发送/精简固定上下文”；real-ui E2E 覆盖默认值/嵌套更新/开关/预设确认与结果。

---

## v0.4.0 增补
- 关于页版本兜底字符串由 `0.3.2` 改为 `0.4.0`（优先使用 /health 或 appMeta 的返回）。


---

### v0.4.1
- 关于页版本兜底字符串更新为 `0.4.1`。



## v0.4.2 增补
- 关于区版本兜底常量由 `0.4.1` 更新为 `0.4.2`（正常仍优先 `/health.version`）。

## v0.5.0 增补
- 关于页版本兜底 '0.5.0'（health/version 或 appMeta.version 优先）；其余逻辑不变。

## v0.5.1 增补
- 关于页版本兜底由 `0.5.0` 改为 `0.5.1`（health.version / appMeta.version 优先）；其余逻辑不变。

## v0.5.2 增补
- 关于页版本兜底由 `0.5.1` 改为 `0.5.2`（health.version / appMeta.version 优先）；其余逻辑不变。

## v0.5.3 增补
- 版本兜底字符串 `'0.5.3'`。
- `analysisHtml` 新增「写作流程（v0.5.3）」区块（位于词表编辑之前）：`creation.prevChapterContext` 分段按钮（`data-set-action="creation-prev-context"`，data-value full/handoff，aria-selected/active），默认 full；`creation.autoConsistency` 开关（`data-set-action="creation-auto-consistency"`，role=switch aria-checked），默认开；说明全文 vs 交接卡与自检关闭可提速/可手动触发，并说明自动连写不再自动更新圣经/摘要。
- 点击 handlers：调用既有 `analysisSave({ creation: {... } }, msg)` 即改即存并重渲染；文案「上一章上下文已设为「…」，下一次写作生效」「每章写完后自动一致性自检已开启/关闭」。

