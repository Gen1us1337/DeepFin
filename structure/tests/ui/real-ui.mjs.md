# tests/ui/real-ui.mjs

## 职责
正式前端的真实浏览器端到端自测（`npm run smoke:ui`；不进默认 `npm test`）：启动**真实后端**（临时数据目录 + 本机 mock LLM/Embedding/Image 上游；更新检查用 `fetchImpl` 拦截 `https://updates.example.test/*` 返回可控的 Release/404）→ 无头 Edge（CDP）走通全部页面交互 → 亮/暗两主题 1440×900 截图写入 `docs/screenshots/` → 结果 JSON 写入 `tests/smoke/last-ui-result.json`（gitignored）。不花真实 API 费用。

## 导出与签名
CLI 脚本（无导出）。关键常/变量：`SAMPLE_FILE = tests/smoke/sample-book.txt`、`SHOT_DIR = docs/screenshots/`、`RESULT_FILE = tests/smoke/last-ui-result.json`；`slowAnalyze`/`slowGlobal` 开关与 `timing` 延迟（1.1s / 0.7s）用于观察进度与取消；`updateMode ∈ update|404|offline|same`；`ghCalls` 记录。辅助：`step(name, fn)` 记录步骤耗时/摘要/错误；`click(sel)`、`fill(sel, value)`（原生 setter + input/change 事件）、`textOf(sel)`、`exists(sel)`、`waitPage(selector)`、`waitModalReady/Gone()`、`go(hash, readySel)`、`setTheme(t)`、`shot(name)`、`modalLoaded()`。`finally` 写结果并在失败时留 `docs/screenshots/_fail.png`；清理浏览器/后端/mock 进程。

## 调用方式 / 参数 / 返回
`node tests/ui/real-ui.mjs`（或 `npm.cmd run smoke:ui`）。无参数；退出码 0=全部通过、1=失败。耗时约 50s（视机器）。前置：`tests/helpers.mjs`、`tests/ui/cdp.mjs`、本机 Edge；`docs/screenshots/` 自动创建。结果 JSON：`{ranAt,durationMs,ok,fatal,passed,failed,steps[],screenshots[],pages{jsErrors,consoleErrors,cspViolations},counts{…mock 计数},note}`。

## 验证步骤（22 步 · 最近一次全通过）
1. 首屏：空书库、侧栏 5 项导航/「本地运行 · 数据仅存本机」、默认亮色、JS/CSP 错误 0。
2. 导入弹窗：真实上传 `sample-book.txt`（CDP `DOM.setFileInputFiles`）→ 解析成功面板 → 书库书卡（待分析）与侧栏同步。
3. 导入弹窗：PDF 提示需插件 → 「前往插件市场」→ `#/plugins` 占位说明与 PDF/DOCX 占位条目可见。
4. 单书：开始分析 → 进度卡（含取消按钮）→ 取消 → 「分析已取消」结果卡、无报告、后端状态回 pending → 重新分析完成 → 总体画像/四维卡/例句/CTA；展开原文证据并核对章节出处。
5. 章节试读：展开首章懒加载正文（≤900 字完整、>900 字截断提示）。
6. 补充说明：弹窗保存 → 侧栏展示 + 后端 `analysis.supplement` 更新。
7. 手动编辑档案：编辑总体画像 → 保存 → 「已手动修改」标记 + 后端 `manualEdited` 与未编辑层保留。
8. 「按这个口味开始写 →」：新建作品弹窗预选本书口味。
9. 我的口味：全局画像/来源书/偏好情节/参考例句（等待检索完成）。
10. 我的口味：保存全局补充 → 重新归纳（进度卡）→ 完成并刷新 `generatedAt`。
11. 新建作品：空标题校验 → 填必填项、选 `global` + 本书档案、权重 1.5、同人模式+来源书、全自动、2000 字、计划 5 章、视角/尺度 → 校验后端字段 → 进入 `#/work/<id>` 占位页（「作品已创建」）+ `light-work-created.png`。
12. 我的作品：列表/筛选（同人/原创）；API 另建一部作品后进入详情 → 删除确认（先取消，再确认）→ 回列表且后端 404。
13. 设置页：加载六分区；3 个密钥密码框为空且显示「已配置（掩码）」。
14. 设置页：保存（不传 Key → 保持）；文本/画图/Embedding 三组「测试连接」成功；拉取模型列表并点击回填。
15. 设置页：人设新增弹窗实时气泡预览 → 保存；开启报告口吻并选人设（后端校验）；删除人设（确认）→ 口吻自动回退 `default` 且保持开启；关闭报告口吻。
16. 设置页：更新检查——开关开/关保存；`force=1` 下有新版本（说明+外链+安全 URL）、404「暂无发布版本」、再次有新版本。
17. 设置页：外观亮→暗→亮 + localStorage。
18. 设置页：API Token 生成（32 hex、存入 localStorage、公开设置不回显）、启用后本界面继续可用/无令牌 401/Bearer 200、停用、重置（旧令牌 401、新令牌 200，页面同步）、再停用。
19. 插件市场：安装示例插件 → 已启用 + 侧栏同步；禁用 → 启用 → 卸载（确认）→ 再次 API 安装 + 派发 `plugins:changed` 供截图。
20. 截图：亮/暗 × 6 页（library/report/taste/works/settings/plugins）+ 新建作品弹窗 + `dark-work-placeholder.png`（共 16 张；截图前等 toast 消失避免遮挡）。
21. 路由/主题：`/?theme=dark#/book/<id>` 全页加载（深色 + 手动编辑档案保留）→ 刷新保留 hash；Esc 关闭弹窗；恢复亮色。
22. 运行期 JS 异常 0 / CSP 违规 0 / console.error 0。

## 依赖
`tests/helpers.mjs`（`startTestApp`、`startMockUpstream`、`createCreativeMockHandler`、`modelEnv`、`sleep`、`ROOT`）、`tests/ui/cdp.mjs`（`launchHeadless`、`findBrowserExe`、`waitFor`）、本机 Edge（msedge.exe）、`tests/smoke/sample-book.txt`；产物目录 `docs/screenshots/`、`tests/.tmp/`、`tests/smoke/`。不依赖 Electron/npm 安装的运行时依赖（UI 自测可在未安装 Electron 时运行）。

## 数据流
Node 启动 mock 上游（chat/embeddings/models/images 的本地实现 + 状态计数；全局/分块 handler 可加延迟）→ `startTestApp({env: modelEnv+更新地址, fetchImpl})` 起真实后端（随机端口 + 临时 dataDir）→ Edge 无头访问 `http://127.0.0.1:<port>/#/…` → 脚本用 CDP 操作 DOM/文件输入 → 后端真实处理并落盘、mock 上游被真实适配器调用 → 页面通过 SSE/轮询/刷新展示 → 断言页面文本 + 用 `api()`（测试进程直连后端）核对落盘/接口状态 → 截图 → 结果 JSON。

## 示例
```text
$ node tests/ui/real-ui.mjs
知鱼 DeepFin · 正式前端浏览器端到端自测（无头 Edge + 本机 mock 上游）
  ✔ 首屏加载：空书库、侧栏导航/主题/本地声明、无 JS 报错（…ms）— 侧栏 5 项导航、空状态与按钮齐全；JS/CSP 错误 0
  …
结果：通过（22 步通过，0 失败；耗时 50.0s；截图 16 张）
```

## 限制 / 备注
- 自测中更新检查的「有新版本/404」由 Node 侧 `fetchImpl` 模拟，非真实 GitHub 请求；模型上游全部为本机 mock（不花真钱、不验证真实模型效果——真实模型链路见 `tests/smoke/real-api.mjs` 与 `real-creative.mjs`）。
- 截图使用空/示例测试数据（`sample-book`、测试作品等），不含真实用户数据与密钥（掩码为 mock 值）。
- 只跑无头 Edge（Chromium）；未在 Firefox/Safari 测试。
- 依赖具体 DOM 选择器与动作名（`data-*-action`）；重构前端时需同步维护本脚本与 `structure` 文档。
- `counts` 字段包含 mock 状态（含少量提示词片段/正文样例，仅写本地 gitignored 结果文件，不提交）。
- 结果文件与 `_fail.png` 已 gitignore；正式截图 `docs/screenshots/{light,dark}-*.png` 入库。

---

## 里程碑 4 增补
- 脚本扩展为 **29 步**（原 M3 的 22 步改造 + M4 新增/改写）；截图由 16 张扩展为 **25 张**（去掉 `dark-work-placeholder`，新增 light/dark × `studio-chat / studio-read / studio-edit / studio-character / studio-export`；`light-work-created.png` 现为创作台初始空态）。2026-12-27 运行：29/29 通过，80.6s，JS 异常 0 / console.error 0 / CSP 违规 0。
- 主要改动/新增步骤：
  1. 新建作品后不再进占位页：断言 `.studio-page`、对话式创作/生成大纲/章节目录/人物图鉴/大纲/故事圣经/导出；`[data-work-action="delete"]` 改 `[data-studio-action="delete-project"]`。
  2. 「创作台：模式/节奏分段保存…」：PATCH 节奏 collab；切原创→切同人弹 `.modal-sourcebook` 选来源书；填 `#outlineInstructions` 生成 5 章大纲（SSE 完成、`outlineCalls` 增加、`confirmedAt` 为空）→ `confirm-outline` → 已确认。
  3. 「对话写下一章 → 对话改写 → 草稿卡」：快捷 chip → `.draft-card`；再发「让林晚更克制」→ 4 条消息；点草稿卡进 `.chapter-view .chapter-read`。
  4. 「章节在线编辑…」：`chapter-edit` → focus 第一段 → 打开 picker → `#pickerFile` 上传 `build/icon.png` 自动插入；再开 picker 保存图注（PATCH）并 `[data-pick-action="pick"]` 插入；断言默认带入图注、改图注/宽度 large、保存 → 阅读视图 2 张 `.ce-figure` 图片 `naturalWidth>0`、`wordCount` 不变、正文含 `![雾港码头·插图](img:…){width=large}`、版本 +1。
  5. 「章节版本…」：再编辑追加「【手动补句】…」保存 → 打开 `.modal-versions` → 选非当前手动保存版本 → `.ver-compare` → `restore` → 旧版含 2 图且无补句、版本 +1（`action:'restore'`）；mock 设 `consistencyMode='needs'` → 自检面板「需改/建议/时间线一致性」→ `consistency-fix` 完成；`chapter-generate polish` 弹窗填要求 → `editCalls`/润色记录；`export-chapter` → toast 文件名匹配 `第NNN章-*.txt`。
  6. 「创作台右栏…」：人物详情/生成形象图/上传 `build/icon.png`（图片库 `characterId` 记录 ≥2、卡片头像出现）；大纲编辑增删章节 + 卷名加「·改」保存 → `confirmedAt=null` → 重新确认；圣经改人物 short + 新增时间线 → 保存校验 → `update-bible`（`bibleUpdateCalls` 增加、toast）。
  7. 「全自动连写…」：切 auto；`slowAuto=true`（slowHandler 对「你是一位小说写手」延迟 650ms）→ start → pause → resume → cancel（API `active=false`）→ `slowAuto=false` → 再次 start → 等 API 5 章全 `hasContent` 且 `active=false` → 断言界面 `.auto-banner` 显示「全部章节已写完」且无 `auto-start`；导出菜单断言 → 点 EPUB → toast「已开始下载」含 `.epub`；fetch txt/md/mdzip/epub 均 200 且 `X-Export-Chapters=5`；EPUB 首条 `mimetype`、container/opf/nav、5 个 `OEBPS/text/chap-*.xhtml`、含 `OEBPS/images/`。
  8. 「导入含图 EPUB…」：用 `createZip` 现场构造「图说雾港」（1 章 2 张 PNG，alt 雾港码头/灯塔剪影）→ 导入成功 → 书信息头「2 张原书插图」→ 展开章节 `.chapter-text .ce-figure img` ×2 且 `naturalWidth>0`，正文/图注齐全。
  9. 截图步骤：每主题额外导航创作台拍 5 张（chat、阅读滚动到第一张插图、编辑并滚动到插入图片块、人物详情、导出菜单）；取消编辑无脏数据不触发确认。
- 其它：`slowHandler` 增加 `slowAuto`；导入 `readZipEntries`；分析取消断言改为 `waitFor` 轮询（消除竞态）。仍不调用真实 API（mock 上游），成本 0。

---

## 里程碑 5 增补
- 步骤由 29 扩为 **33 步**；截图由 25 扩为 **33 张**（新增 `{light,dark}-art-{main,gallery,detail,insert}.png` 共 8 张）。2026-12-27 运行：**33/33 通过，约 120s，33 张截图，JS 异常 0 / console.error 0 / CSP 违规 0**（全 mock 上游）。
- 新增 4 步（位于「导入含图 EPUB」之后、「我的作品：列表/筛选…」之前；使用 UI 项目 `uiProjectId`）：
  1. 「画图工坊：侧栏第 6 项入口 → 选作品/人物 → 生成画面情节描述并修改 → 二次元预设+自定义画风 → 开始画图」：断言 `.sidebar .nav .nav-item` 共 6 项且含「画图工坊」；点击 `a[href="#/art"]` 进入 `.art-page .art-setup`；15 个 `.style-chip` 含 6 个二次元 + 常见预设名；必要时 `fill('#artProject', uiProjectId)` 等 `.art-char`≥2；点选第一人物 `.art-char.active`；选有正文的 `#artChapter`、填 `#artHint` → `gen-scene` → `#artScene` 长度>40 且 `sceneCalls+1`，断言 `lastScenePrompts` 含人物名/hint/参考章节/大纲/外貌；在描述后追加「——她抬头看向远处的灯塔。」；点 `.style-chip[data-id="anime-jp"]` 断言 `#artStylePrompt` 含预设提示词，再追加「青蓝色调，胶片颗粒」；点 `generate` 等 `.art-result-img img` 加载且不出 spinner；断言 `imageCalls+1`、`imageSizes` 末项 `1024x1536`；API 最新图片 `type=generated/source=gallery/characterId=人物/caption=林晚·插画/sceneDescription 含用户修改/ styleName=日系二次元/stylePresetId=anime-jp/stylePrompt 含青蓝色调/width=height=256`，prompt 含描述与自定义词且自定义词在预设词之前；图库 `.art-card`≥1、结果卡含 人物图/日系二次元/插入到章节/重画。
  2. 「改图注与情节描述 → 重画 → 复制/下载 → 详情弹窗改图注 → 删除重复图」：`#artResCaption` 改「雾港回望·图注」、`#artResScene` 追加「（已编辑情节描述）」→ `save-result` 等 API 落库；`redraw` 等 `.art-result[data-result-id]` 变化、`imageCalls+1`、API 新增 1 张且描述/画风沿用；`copy-scene` 等 toast 匹配 `/复制/`（无用户手势的无头环境可能提示手动复制）；`download-image` 等 toast 含「已开始下载」且文件名 `.png`；点 `.art-card[data-id=新图]` 开 `.modal-art-detail`，断言详情含图注/画面情节描述/插入到章节/重画与 prompt 折叠；`#artDetailCaption` 改「详情里改的图注」→ `[data-art-detail="save"]` → API 更新；关闭；旧图卡片打开详情 → `delete` → `[data-confirm="yes"]` → API 移除该图、卡片消失。
  3. 「自由创作（AI 写具体→方图）→ 默认画风设置/清除/再设置 → 图库筛选 → 上传本地图」：`set-mode freeform` 后无 `.art-char`；填 `#artScene` 雨夜霓虹描述 → `gen-scene`（按钮文案「写得更具体」）→ 值变长且保留核心、`sceneCalls+1`、prompt 含自由创作且无【人物设定】；追加「镜头从低处仰拍」；点 `style-chip[data-id="cyber"]` +追加「银色反光」；`set-aspect square` → `generate` → 断言 `1024x1024`、最新图 `characterId=null/freeform=true/source=gallery/styleName=赛博朋克/aspect=square`、prompt 不含人物设定；`save-default-style` → API `project.artStyle.presetId=cyber` 且 UI 显示当前默认+清除按钮；`clear-default-style` → API `artStyle=null`、按钮消失；点 `anime-guofeng` + `save-default-style` → API `artStyle.presetId=anime-guofeng` 且 UI 显示国风二次元；图库筛选：按 API 计算 all/character/freeform/upload 计数，逐个点击 `filter-gallery` 断卡片数与徽标文字（upload 0 时断言空态；本流程中此前步骤已有上传图，故按实际数量断言）；`#artUpload` 设 `build/icon.png` 并派发 change → 等 API 出现 `type=uploaded,width=height=256` 新记录、卡片总数 +1；切 upload 筛选断言卡片数=原 upload 数+1 且徽标全为「本地上传」。
  4. 「插入到章节文末（生成版本、正文含图片标记）→ 人物图鉴快捷生成走新流程」：取最新自由创作图与最后一个有正文的章节；点结果卡 `open-insert` → `.modal-art-insert` 含「插入位置/本章文末/目标章节」→ `fill('#artInsertChapter', 章节 id)` → `[data-insert-action="confirm"]` → 弹窗关闭；API 章节 `content.endsWith('![自由创作·插画](img:<id>){width=medium}')`、`wordCount` 不变、版本数 +1；`go(#/work/uiProjectId)` → 切右栏人物 tab → 点第一人物 `.char-card` → 断言 `.modal-character` 含画面情节描述/画风预设/画风提示词/生成画面情节描述 且 `#charStylePreset option`≥15；填 `#charPrompt` → `[data-char-action="gen-scene"]` → `#charScene` 生成（`sceneCalls+1`）→ 追加「——侧脸特写。」；`fill('#charStylePreset','anime-guofeng')`、`fill('#charStylePrompt','青蓝调，柔光，工笔细节')` → `generate` → 等按钮恢复；断言 `imageCalls+1`、图库 +1 且最新图 `source=character/characterId/styleName=国风二次元/stylePrompt 含青蓝调/caption 含形象图/sceneDescription 含侧脸特写`；人物详情 `image.fileName=新图 file` 且 `image.libraryId=新图 id`；弹窗 `.char-portrait` 与人物卡 `img.char-avatar` 出现。
- 截图步骤：每个主题在创作台 5 视角之后 `go('/art', '.art-page .art-setup')`，等 `.art-char`≥2、`.art-card`≥2、`.style-chip`=15 且 toast 清空 → 截图 `{theme}-art-main.png`；把 `#main` 滚到 `#artGallery.offsetTop-12` 并确认卡片图加载完 → `shot(..., {keepScroll:true})` 截 `{theme}-art-gallery.png`；点首张 `.art-card` → 等 `.modal-art-detail` 大图加载 → 截 `{theme}-art-detail.png`；点 `[data-art-detail="insert"]` → 等 `.modal-art-insert #artInsertChapter` → 截 `{theme}-art-insert.png` → 取消关闭。
- `shot(name, { keepScroll=false } = {})` 新增 `keepScroll`（为 true 时不重置 `#main`/窗口滚动，用于图库截图）；其余旧行为不变；步骤总数/截图总数在返回摘要与结果 JSON 中更新。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0 更新，2026-12-31）
- 设置段替换为新 UI 测试（仍 33 步）：
  - 模型与思考分区：3 通道卡片（公开 Key 仅掩码、无明文）、15 任务行/4 组/13 文本思考滑条（每滑条 4 档位点 + Auto）、编辑通道弹窗 Key 空/密码框/已配置占位。
  - 通道：对现有通道逐个「测试连接」（文本/生图/向量均成功）；新增通道（provider=custom、mock 地址、Key、拉取模型、勾选 image-main 加入、自动 image 能力、草稿测试连接、保存、公开无明文、删除确认）。
  - 任务分配：能力不匹配直接 API 返回 400 MODEL_CAPABILITY_MISMATCH；滑条设 consistency=high → 自动保存（仅改思考、不改模型）→ ↺ 回 Auto；outline 模型下拉指定 → 保存；writing 分组恢复默认。
  - 外观：三卡片（暗/跟随系统/亮）即时生效且自动 PUT /settings {theme}；system 匹配 prefers-color-scheme；localStorage 缓存 light/dark/system。
- 创作台步：展开「本次模型」选 deepseek-v4-pro + 滑条 high → 快捷写下一章请求体断言 `model/reasoning_effort`，成功后恢复默认且 taskModels 未变。
- 画图工坊自由创作步：`#artImageOverride` 选 image-fallback → 生图请求 model=image-fallback、taskModels 未变；人物详情步：`#charImageModel` 选 image-fallback → 人物形象图请求 model=image-fallback、taskModels 未变。
- 单书分析步（重跑）：打开「本次分析选项」设 map 模型 deepseek-v4-pro + high、reduce deepseek-flash + low → 断言 mock 上游收到的 map/reduce 请求体；分析开始后面板收起、taskModels 保持自动。
- 截图段：新增 `{light,dark}-book-analysis-override.png`、`{light,dark}-studio-override.png`；现共 37 张浏览器截图（+ 原有 33 张含新设置页）。运行结果 33/33 通过（最终一轮 121.6s）、JS/CSP/console.error 0；全目录共 47 张截图（37 浏览器 + 4 旧 exe + 6 桌面窗口）。
- 测试顶部新增的 `textCh`/`imgCh` 等变量均为各自 step 函数内局部；跨 step 需要时重新查 settings。

---

## v0.2.0 阶段 2 增补（浏览器 E2E 更新）
- slowHandler 的慢分析条件扩展为整本/逐章/逐章总评提示词（'你是一位严谨的小说口味分析师' / '你是一位严谨的小说逐章分析师' / '逐章分析记录'）。
- 单书页步骤重写为 6 步：① 三 tab（关键词占位）+ 默认逐章分析 → 进度卡 → 取消（未完成任何章节、无档案、lastRun cancelled）→ 本次 map/reduce override（v4-pro+high / flash+low）生效 → 自动总评 → 报告四维卡 + 文笔指纹 + 文风打分 + 视角口吻 + 逐字证据；② 章节分析 tab：进度摘要/总评最新、3 行、状态与套路词 tag（测试开头用 API 把 clicheWords 设为含「雾/旧钟」的 4 词，便于命中）、筛选未分析为空/全部恢复、搜索「半枚」→1 行、清空恢复、展开第 1 章详情（要点/人物/情节类型/文笔/结构/引文/套路词/逐字校验与出处）；③ 单章重分析（chapterCalls+1、reduce 不增、profileStale=true、报告 tab 圆点、tab 提示过期）→ 立即总评（reduce+1、stale=false、lastRun.autoSummarized=false）；④ 原书章节试读（先切回口味报告 tab）；⑤ 补充说明；⑥ 手动编辑：除总体画像外把第 1 个 S2 维度分数改为 9.5、依据改为「【手改依据】…」，断言分值与依据保存、S2 引文按维度继承、S6 原样、'.ss-score' 显示 9.5；⑦ 预选本书档案新建作品。
- 导入含图 EPUB 步骤：未分析新书默认在「章节分析」tab，先点 '[data-book-tab="report"]' 再等待 '.chapter-toggle'。
- 设置页：任务 16 行/文本滑条 14 个并断言 '[data-task-row="style.fit"]'；新增「分析与文笔」步骤（默认方式 whole↔chapter、并发 2↔3、阈值 1800↔1500、切开关不丢阈值、S1 关开、S5 开启保留、词表保存为新的 4 词（严格等顺序）→ 恢复默认 99 词且 textarea 同步）。
- 新增「创作台章节视图：S4/S5」步骤：打开第 1 章 → '.cliche-box' 与 '/cliches' 统计一致（总数/词数）→ '.stylefit-panel' 手动评估 → 'chapter.styleFit {score, localScore, llmScore, reasons, subScores, at}' 写盘 → 重评 'styleFitCalls+1' → 返回设置页。
- 截图循环：在 report 页额外截 '{theme}-book-report-style.png'（滚动到 '.fp-card'）与 '{theme}-book-chapters.png'（章节分析 tab 展开第 1 章详情）；总截图 41 张（每主题 20 + 1 首页）。
- 运行期无 JS 异常/console.error/CSP 违规步骤覆盖全部新 UI（内联 style 已全部移除，进度/分数条用 DOM style 设置）。

---

## v0.2.0 阶段 3 增补（关键词找情节 E2E + 截图）
- 单书页首步的三 tab 检查：`[data-book-tab="keywords"]` 后等待 `#keywordRankingMount[data-keyword-mount]`、`.kw-query-card`、`.kw-intro-card`，断言不再出现「下一阶段」占位文案。
- 新增独立步骤 **「单书页 · 关键词找情节：AI 建议候选 → 关键词/权重 → 排除词与阈值 → 勾选并跳过已分析批量分析 → 立即总评」**（位于单章重分析/立即总评之后、原书试读之前）：
  1. 空关键词点检索 → `.kw-search-error` 提示「请先添加至少一个关键词」。
  2. 打开 AI 面板 → 填意图「想看当众对峙、空气都僵住的修罗场」→ 生成候选：mock `keywordSuggestCalls` +1；提示词含意图与真实书名（`sample-book`）；候选 8–12 个（默认 10）。
  3. 取消全选 → 仅勾选第 1 个，改词为「林晚」、权重 3 → 加入：chip 1 个且 AI 面板收起（不覆盖已有）。
  4. 手动回车添加「信」、按钮添加「旧钟」；把「信」权重调为 2；chips=3。
  5. 高级选项：排除词「回信」、至少命中 2、Top 20 → 检索 → 结果 2 行（第 3 章含「回信」被过滤），摘要含「相对分非概率」「排除词过滤 1 章」、有 `<mark>` 高亮、分数降序且 0–100（过滤后可见最高分不一定 100）。
  6. 直接移除 `chapter-analyses.json` 中第 2 章记录（模拟部分未分析）；清空排除词、阈值回 1 → 再检索 → 3 行，第 2 章状态 `data-kw-status="pending"`。
  7. 点「全选结果」→ 已选 3 章；默认跳过已分析 → 分析栏「将分析 1 章（跳过 2 章已分析/空章）」；设 `slowAnalyze=true`（map 延迟 900ms）→ 点「分析所选章节」→ 出现 `.kw-batch-run`（进度条 + 取消按钮）→ 完成出现 `.kw-done-callout`（成功 1 章、不自动总评、含「立即总评」入口）；`chapterCalls +1`、`chapterReduceCalls` 不变、`profileStale=true`、`done=total`；第 2 章状态等待刷新为 done。
  8. 点完成提示里的「立即总评」→ 等待进度卡/过期提示/完成 callout 消失；`profileStale=false`、`lastRun.autoSummarized=false/mode='chapter'`、`chapterReduceCalls +1`；章节分析 tab 显示「总评已是最新」。
- 截图循环：在 report 页额外切到关键词 tab → 输入「林晚，旧钟」→ 添加 → 检索（3 行）→ 截 `{theme}-book-keywords.png`（现每主题 21 张 + 首次导入 1 张 = **43 张浏览器截图**）；截图后切回 report。
- 最终一轮结果（2027-01-01）：**38/38 步通过**，172.9s，43 张浏览器截图；运行期 JS 异常 0 / console.error 0 / CSP 违规 0。`docs/screenshots/` 含 43 张浏览器截图 + 4 张旧桌面 exe（v0.1.0）+ 6 张开发 Electron 窗口；本轮 exe 重打包后另更新/新增桌面 exe 截图。

---

## v0.2.1 增补（总评失败状态步骤 + 设置页测试连接截图）
- 总步数 38 → **39**；在关键词步骤之后、原书试读之前新增步骤 **「单书页 · 总评失败状态（v0.2.1）：章节保留、lastRun=summarize·failed、重试总评按钮 → 成功」**：
  1. 记下 `chapterReduceCalls`、`chapterCalls`；设 `state.tasteState.chapterReduceTruncateCount=2`（两次总评尝试都返回空 content + `finish_reason=length` + reasoning usage）。
  2. 点章节分析 tab 的 `.ch-summary-card [data-book-action="summarize"]`；等 `.guidance-card.summary-failed-card` 出现且 `.analysis-card` 消失。
  3. 断言失败卡含「总评失败（章节分析已保留）」「不需要重新分析章节」「重试总评」「立即总评」；书页头部仍「已分析」+「3 章」；头部 `.book-head [data-book-action="summarize"]` 存在且未 disabled；`.bh-run` 含「立即总评」「失败」，不含「已取消」「逐章分析」；章节 3 行且 ≥3 个 `.tag.ok`。
  4. API 断言：`profileAvailable=true`、`profileStale=false`（失败不误标过期）、`chapterProgress.done=3`、`canSummarize=true`、`lastRun={mode:'summarize',status:'failed',taskId:latestTask.id,usage:{calls:2,retries:1}}`、`lastError={code:'ANALYSIS_FAILED',mode:'summarize'}`；`chapterReduceCalls=before+2`、`chapterCalls` 不变（不重跑章节）。
  5. 关闭残留 toast（`.toast .toast-x`，避免旧“总评完成”提示干扰截图）→ 截图 `book-summary-failed.png`。
  6. 点失败卡内主按钮「重试总评」（`data-book-action="summarize"`）→ 等失败卡/进度卡消失且 `.ch-summary-card` 含「总评已是最新」；断言 `lastError=null`、`profileStale=false`、`lastRun.status='completed'`、`lastRun.taskId=latestTask.id`、`lastRun.usage.calls=1`、`chapterReduceCalls=before+3`、`chapterCalls` 仍不变；`.bh-run` 含「完成」不含「失败」。
- 截图循环（设置页）：在 `shot('${theme}-settings.png')` 后点击首个 `.channel-card` 的 `[data-set-action="test-channel"]`，等待该卡片 `.channel-test-out .test-result.ok` 且无 `.bad`/spinner → 截图 `${theme}-settings-channel-test.png`（亮/暗各 1 张新增）。
- 版本相关：E2E 设置页每主题截图数由 21 增至 22；浏览器截图总数 43 → **46**（截图循环 45 = 每主题 22 + 首次新建作品亮色 1；步骤内失败截图 1）。
- 最终一轮结果（v0.2.1，复跑清理 toast 后）：**39/39 步通过，206.7s**；`tests/smoke/last-ui-result.json` `ok=true`、`passed=39`、`failed=0`；运行期 JS 异常 0 / console.error 0 / CSP 违规 0；`docs/screenshots/` 共 57 张 = 46 浏览器 + 5 最终 exe + 6 开发 Electron 窗口；失败截图 `_fail.png` 无残留。

## v0.3.0 增补（E2E 新 UI 步骤）
- 分析选项面板等待/断言新控件：data-an-batch-enabled、data-an-batch-chapters、data-an-batch-chars、data-an-slim-context、data-an-lenient-quote、data-analysis-estimate；默认 taste.map=off 断言。
- 开始分析前断言估算文本含“预计剩余/万 tokens/估算”，默认 batch 输入 4/9000；捕获 map 请求断言 system 不含“文笔硬指标”、user 含“会话滚动摘要/本批章节/index=0”、max_tokens=8192。
- 完成后断言 .bh-run 文案含“本次用量/缓存命中/未命中/命中率/其中推理/会话”；lastRun.usage.cacheHitTokens=700/cacheMissTokens=500/reasoningTokens=0；GET analysis-session 前缀指纹 32 hex、batchesCount≥1、rollingSummary 非空。
- 设置页：文案含“分批发送/精简固定上下文/引文校验失败本地降级/一键应用省钱推荐配置”；默认 batch 4/9000/slim/lenient；分批上限 2/6000 保存 → 开关切换不丢自定义值 → 恢复 4/9000；slimContext 与 lenientQuoteDegrade 开关关闭再开启；一键省钱预设确认弹窗含 taste.map/taste.reduce/精简固定上下文 → 确认后 taste.map/keywords.suggest/consistency/style.fit/chat.reply/art.scene=off、taste.reduce/taste.global=low、outline/chapter.write/chapter.revise 仍 auto、通道/模型未改、slim/lenient=true。
- 旧短章合并设置步骤已替换；预设按钮在设置页流程中点击一次（会改变副本默认 taskModels，后续 mock 断言不受影响）；截图由脚本末尾统一更新（计数见 README/docs）。

## v0.3.1 增补（删除入口 E2E + 新截图）
- 新增步骤「删除入口（v0.3.1）」：API 导入《待删书A》《待删书B》、创建《待删作品卡》《待删作品侧栏》；启动 pending 分析（wrapper 延迟 4000ms）→ 书卡删除确认框断言标题/书名/原文件/章节/chapters/档案/分析/例句向量/会话/不可恢复 → 取消保留 → 确认遇 409 toast「正在分析中…请先取消分析再删除」且书仍在 → 取消任务后确认删除 → 卡片与侧栏移除、toast「已删除《待删书A》」、统计条与「全部」筛选计数同步、API 404；侧栏小删除《待删书B》→ 确认删除 → 侧栏/书卡移除 404。
- 作品：启动《待删作品卡》大纲生成（慢大纲 wrapper 4000ms）→ 作品卡删除确认框断言标题/作品名/章节/版本/大纲/故事圣经/人物/图片库/对话/不可恢复 → 确认遇 409 任务忙 toast（正在运行的任务/请先暂停或取消连写）且作品仍在 → 等任务终态后重开确认框先取消再确认 → 卡片/侧栏移除、toast「已删除作品《待删作品卡》」、作品筛选计数同步、API 404；侧栏作品目录小删除《待删作品侧栏》→ 确认 → 侧栏/卡片移除 404。
- 既有创作台删除作品步骤确认文案断言改「不可恢复」，并断言成功 toast「已删除作品《待删除的原创作品》」；mock wrapper 新增 `slowOutline`/`timing.outlineDelayMs`（拦截「你是一位小说策划」延迟）。
- 截图循环新增 `{light,dark}-delete-confirm-book.png`、`{light,dark}-delete-confirm-work.png`（打开首个书卡/作品卡删除确认框截图后点取消），并刷新 `{light,dark}-library.png`、`{light,dark}-works.png`（显示删除按钮）；v0.3.1 实测 40 步、50 张浏览器截图（旧 46 + 4 张确认框）。

- v0.3.1 最终实测：40/40 步通过（164.2s，50 张浏览器截图；docs/screenshots 共 61 张：50 浏览器 + 5 最终 exe + 6 开发 Electron）；JS/CSP 违规 0、非预期 console.error 0（2 条预期内为 401/409 网络日志）。

## v0.3.2 增补（大书 500 章点击反馈步骤）
- 位置：截图循环之后、路由/主题恢复步骤之前（不影响 50 张浏览器截图与库页截图）。
- 构造：API 导入 500 章 TXT（每章短正文 ~40 字）→ 断言 chapterCount=500 → 进入单书页；用 MutationObserver 监听 `#view` 记录：头部 analyze/summarize 按钮 innerText 含「准备中」且 disabled、`[data-book-preparing]` 状态条出现次数。
- 开始分析：slowAnalyze=true/mapDelayMs=900；点击后 2.2s 内断言捕获「准备中…」+禁用+callout；3 秒内断言出现 `.analysis-card` + 取消按钮并记录耗时（≤3000ms）；随后取消任务并轮询 API 确认收敛；再经 API 对第 1 章单章分析（mock 完成），离开再回单书页刷新（同 hash 不重渲染）。
- 立即总评：安装一次性 fetch 延迟包装（/summarize POST 延迟 2.2s）+ slowAnalyze reduce 延迟 0.7s；点击前重置观察者；点击后断言「准备中…」+禁用+callout；随后断言 callout 出现「大书首次读取需要一点时间」（>2s 慢提示）；延迟到点后 3 秒内出现 `.analysis-card`（记录耗时含 2.2s 人为延迟，≤3300ms）；等待任务完成收起进度卡（lastRun=summarize/completed）、恢复 fetch/观察者。
- 最终实测：- v0.3.2 最终实测：41/41 步通过（181.6s，50 张浏览器截图；docs/screenshots 共 61 张）；大书步骤：开始分析准备中→进度卡 527ms；立即总评准备中+2s 慢提示→进度卡 2733ms（含 2.2s 人为 POST 延迟）；JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409 日志）。


---

## v0.4.0 增补（3 个新步骤，共 44 步）
- 步骤「v0.4.0 书页」：导入 TXT 走真实 UI 上传 → 导入评分弹窗（4 星 + 说明 → 完成并保存，断言 userRating/userNote/supplement 系统块）→ 主书头部点星与我的说明弹窗 → 报告第一条文风原地编辑弹窗（保留引文）→ 反馈不准高亮保存 → 雷点 chips × 删除（确认）→ 删除一条结构条目 → 历史版本预览、内联确认恢复（断言恢复前自动备份与恢复后 overall 不变）。
- 步骤「v0.4.0 章节分析」：编辑本章分析弹窗（改 summary → 已手动修改徽标，断言 analyzedAt/status 保留）→ 忽略章节（已忽略徽标、ignoredChapters、profileStale）→ 恢复。
- 步骤「v0.4.0 我的口味」：API 启动第二本书分析（mock）→ 我的口味自动多书对比/时间线 → 拦截 Blob 校验「我的口味卡片.md」与暗色自包含 HTML（@media print、F 配色）→ 问卷弹窗选择并提交 → 临时画像显示（source/provisional/historyCount）。
- 新增亮/暗截图：`{light,dark}-import-rating.png`、`{light,dark}-report-inline-edit.png`、`{light,dark}-avoid-chip-delete.png`、`{light,dark}-profile-versions.png`、`{light,dark}-chapter-edit-modal.png`、`-chapter-ignored.png`（仅亮）、`{light,dark}-taste-compare.png`、`{light,dark}-questionnaire-modal.png`、`{light,dark}-taste-questionnaire.png`。原有亮/暗基础截图在后续截图步骤重拍（包含新 UI）。本轮 E2E 缓存 67 张、docs/screenshots 共 78 张 PNG（含 5 张最终 exe 与 6 张开发 Electron）；44/44 步通过（233.4s）。


---

## v0.4.1 增补（+1 步，共 45 步）
- 新步骤「v0.4.1 导入弹窗内嵌口味问卷」：先 DELETE 清空问卷 → 打开导入弹窗（idle）断言 `.import-q` 折叠态文案与「填写口味问卷」→ 亮/暗折叠截图 → 展开 10 题（亮/暗截图）→ 答 Q1/Q2/Q3/Q5 并断言 localStorage 草稿 → 上传新 TXT 进入 done（问卷保持展开且答案保留）→ 点 4 星触发 paint 后答案仍保留 → 填说明 → 点「完成并保存」→ toast「已保存评分、说明和口味问卷」→ 断言书 userRating/userNote/补充说明系统块、GET 问卷 answers 一致且 current.profile/summary 存在（mock 模型，fallback=false，historyCount≥2）、草稿清除 → 我的口味显示临时画像并重拍亮/暗 `{light,dark}-taste-questionnaire.png` → 再次打开导入弹窗折叠区为「修改问卷答案」+「已填写，可修改」，展开后 Q1/Q5 已预填 → 取消关闭。
- 新增截图：`{light,dark}-import-questionnaire-collapsed.png`、`{light,dark}-import-questionnaire-expanded.png`、`light-import-questionnaire-done.png`；重拍 `{light,dark}-taste-questionnaire.png`。本轮 E2E 45/45 步（305.7s；74 次截图 / 72 个浏览器 PNG），docs/screenshots 共 83 张 PNG（72 浏览器 + 5 最终 exe + 6 开发 Electron）。


## v0.4.2 增补（+1 步，共 46 步）
- 新增步骤「v0.4.2 1100×720 自适应」：先在 1440×900 单书页测三栏基线与 6 项字号基线（body/bh-title/按钮/tab/侧栏导航/meta）→ `setViewport(1100,720)` → 亮/暗各检查：
  - 书库：无横向溢出（documentElement/#main/#view 的 scrollWidth-clientWidth ≤1、无元素越出视口），截图 `{light,dark}-1100-library.png`。
  - 导入弹窗：打开并展开口味问卷 10 题，无溢出/弹窗在视口内、`.q-option` 字号 ≥13，截图 `{light,dark}-1100-import-questionnaire.png`，取消关闭。
  - 单书页：无溢出；`.bh-title` 宽 >200 且 ≤3 行；封面 72×96（宽高比 0.70–0.79）；`.bh-actions` 在 `.bh-main` 下方且宽 ≥560、按钮全部在视口内且高 ≥28；字号不小于 1440 基线与下限；截图 `{light,dark}-1100-book-head.png`；再检查章节/关键词 tab 无溢出。
  - 我的口味/设置/创作台/画图工坊/我的作品/编辑档案弹窗：无横向溢出；我的口味与设置截图 `{light,dark}-1100-taste.png`、`{light,dark}-1100-settings.png`。
  - 1440×900 回归：操作区回到信息右侧、标题宽度与基线差异 ≤8px、封面 72×96。
- 新增 10 张浏览器 PNG：`{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`；原 1440 截图步骤不变。


## v0.4.2 合并收尾增补（计划章数前端校验）
- 新建作品步骤新增断言：#wmPlanned min="2"、无 max 属性、默认值 12、标签含「大于 1 的整数，不设上限」；填 1 提交出现「计划章数必须是大于 1 的整数」；随后改为 5 正常创建。其余步骤/截图数不变（仍 46 步/84 次截图）。

## v0.5.0 增补
- 全量步骤适配入口化抽屉：单书页分析方式/分析选项/补充说明/编辑档案/历史版本/用量等先开「书籍信息」抽屉；创作台写作模式/节奏入「作品设置」抽屉，人物/大纲/故事圣经/章节各自开抽屉再交互（点章节后自动收起）；画图工坊先生成设置抽屉再填多选/预设/画风，生成按钮在中间与抽屉皆可。
- 新断言：默认全部抽屉收起 + aria-expanded；创作台 5 个入口逐一打开全部通过（宽度 ≤380、无横向溢出、最小字号 ≥12px）；点章节后抽屉关闭；画图配置摘要条 + 参考章节多选（搜索、选满 5 章禁用、移除 chips、再选回、按章号顺序、提示词含多章）；连写选项 UI（默认 all/pause、写完本章、自定义 N 默认 5、记住上次填值 localStorage、写完后取消/暂停、运行中一次性指令设置待生效/撤销、立即取消文案/行为）；每点一次画图只调用 1 次模型、batch_size=1、只新增 1 张。
- 截图：新增 `{light,dark}-book-info.png`、`{light,dark}-studio-settings-drawer.png`、`{light,dark}-studio-outline-drawer.png`、`{light,dark}-art-drawer.png`。
- 布局步骤重写为 v0.5.0：1440×900 基线 + 1100×720 与 1263×812 亮/暗：无横向溢出、书页紧凑头部（标题 ≤2 行、按钮 ≥32px、不重叠、头部不出界）、书籍信息/创作台五抽屉/生成设置抽屉宽度与内容无溢出、抽屉与三处页面最小字号 ≥12px、字号 1440→1100 不缩小（标题基线 22px 起）、1100 问卷选项 13px、1440 回归；新增截图 `{light,dark}-1100-{book-info,studio,studio-settings-drawer,art,art-drawer}.png` 与 `{light,dark}-1263-{book-head,studio,studio-drawer,art-drawer}.png`（book-info 1263 也拍）。其余单书/口味/设置/作品/大书步骤保留。


### v0.5.0 最终实测（2027-01-01）
- 46/46 步通过，350.4s；108 次截图/106 唯一路径；JS 异常 0 / CSP 0 / 非预期 console.error 0（2 条预期 409 网络日志）。
- 布局步骤最终覆盖 1440 基线 + 1100×720/1263×812 亮暗：无横向溢出；三处页面与抽屉最小字号 ≥12px（补齐 report-page 的 tab-count/sub/fb-btn/kw-label/note-meta/dim-desc、抽屉内 ev-src 等共享小字号与封面 cover-author）；书页紧凑头部（标题 ≤2 行、按钮 ≥32px、不重叠不出界）；书籍信息抽屉内容/封面 72×96/操作按钮；创作台 5 抽屉逐一开合、宽度 ≤380、无横向溢出、同时只开一个；画图配置摘要/生成设置抽屉/参考章节多选面板；1440 回归标题宽度差 ≤8px，字号 1440→1100 不缩小（标题 22px 起）。
- 删除入口步骤的「全部」计数断言改为 waitFor 等待界面异步刷新（避免删除后即时读取的竞态）。

## v0.5.1 增补
- 创作台写章步骤：填完「本次模型 / 思考」后先点 `[data-studio-action="toggle-quick-menu"]` 并等待 `#chatQuickMenu [data-studio-action="quick-chip"][data-message="根据大纲写下一章"]` 出现，再点该快捷指令（贴合 v0.5.1 快捷指令收起进浮层菜单）；截图步骤中「本次模型」展开/收起逻辑不变。本轮按要求未运行 E2E。

## v0.5.3 增补
- slowHandler 新增 `slowConsistency`/`timing.consistencyDelayMs`（对 06 审校 system 延迟）。
- 设置页新增步骤「设置页 v0.5.3」：断言写作流程区块/文案/默认 full 与自动自检开；点击 handoff→API 校验→点 full；点自动自检关→API false/aria-checked=false→点开恢复 true。
- 全自动连写步骤：开始时设慢自检 5s；全部 5 章完成后校验队列 running/pending 仍在（不阻塞）→ 打开章节目录看到「检查中…」→ 等队列清空且 5 章 `consistencyVersionId === currentVersionId` → 再开目录确认「检查中…」消失 → 关闭慢自检。
- 自动连写步骤后新增「故事圣经抽屉：更新故事圣经与摘要」：点击 `bible-full-update` → 等 state.bibleFullCalls 增 → 等 老邮差 落盘/按钮恢复 → 断言 summary 5 章 + bookSummary 含雾港邮局 + 老邮差/世界观条目；记录各集合数量 → 再点一次 → 等 history 增加 → 断言时间线/世界观/伏笔/人物数量不变、摘要仍 5 章。

## 2027-01-02 实测
- 第 4 次运行通过：**48 步通过 / 0 失败，299.5s，截图 108 张**（`tests/.tmp/e2e-v053-4.log`）。前 3 次失败与修复：① 自检完成判据误用 consistencyOk=true（mock 此前把状态设为“需改”）→ 改为按 `consistencyVersionId === currentVersionId`；② 第 1 章为手写不参与自动连写 → 断言其余 4 章写回；③ 最后布局步发现 v0.5.1 遗留 `.chat-quick-caret` 10px → CSS 改为 12px。
