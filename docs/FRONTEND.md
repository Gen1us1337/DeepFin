# 知鱼 DeepFin · 正式前端工作台（里程碑 3）

> 原生 HTML/CSS/ES Modules 单页应用，**无构建步骤、无第三方运行时依赖、无外链/CDN/外部字体**；所有 UI 由 `public/` 下的代码渲染（不会把设计稿图片当界面）。
> 同一套前端同时运行在浏览器（`node server.js` → `http://127.0.0.1:8787/`）与 Electron 桌面窗口（见 [DESKTOP.md](DESKTOP.md)）。
> 逐文件说明见 `structure/public/**`；基线为已审批的 `design/ui-prototype.html`（E 亮色 / F 暗色）。

## 1. 设计基线与主题

- 颜色 token 来自 `design/ui-prototype.html`：E 亮色（`#F6F8FB` / `#FFFFFF` / `#1F2937` / 青蓝 `#10A7C4` 系）、F 暗色（`#0F1113` / `#17191C` / `#F2F2EF` / 亮绿 `#8BE04C` 系）。
- `public/styles.css` = 原型 `<style>` 抽取的基线（token + 通用组件类）；`public/styles.app.css` = 正式页面新增/覆盖样式（约 330 行）。
- `public/js/icons.js` = 从原型 `<symbol>` 抽取的 42 个内联 SVG 图标（`icon(name)` 输出 `<svg>` 字符串，`stroke="currentColor"`）。品牌鱼形同时用于 `public/favicon.svg`、侧栏品牌与 `build/icon.ico`。
- 主题：亮/暗一键切换（侧栏底部 + 设置 → 外观）；`<html data-theme="light|dark">`；`localStorage['deepfin.theme']`；默认亮色；优先级：URL `?theme=light|dark` > localStorage > light；切换派发 `deepfin:theme` 事件。
- CSP 兼容：不写内联 `<script>`、`onclick`、`style="..."`；事件全部用 `data-*` 委托；动态宽度（进度条）由 JS 通过 `el.style.width` 设置。现有 CSP 未放松：`default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`。

## 2. 目录与模块

```
public/
├─ index.html            单页外壳（#sidebar / #main>#view / #overlayRoot / #toastRoot）
├─ styles.css            原型基线样式（E/F token + 通用组件）
├─ styles.app.css        应用补充样式（页面组件 + 响应式 + reduced-motion）
├─ favicon.svg           品牌 favicon（青蓝圆角底白鱼）
└─ js/
   ├─ app.js             入口与外壳：主题初始化、路由驱动、侧栏、页面挂载、清理、事件、401 鉴权弹窗
   ├─ api.js             统一 API 客户端：fetch 封装 / ApiError / Token / SSE+轮询任务订阅 / 取消 / 上传
   ├─ theme.js           亮暗主题解析、应用、持久化
   ├─ router.js          hash 路由解析 + hashchange + 待滚动目标
   ├─ store.js           共享缓存（books/works/plugins/personas/health/globalTaste）+ 参考书分组辅助
   ├─ ui.js              esc / 格式化 / toast / 模态框 / confirmDialog / 错误文案 / 阶段映射 / emit·on
   ├─ icons.js           42 个内联 SVG 图标
   ├─ importModal.js     导入参考书弹窗（TXT/EPUB 真实上传；PDF/DOCX 提示需插件并跳市场；示例数据）
   ├─ workModal.js       新建作品弹窗（口味多选+权重 / 模式 / 节奏 / 字数 / 更多设置 / 校验）
   └─ pages/
      ├─ library.js      参考书库（统计/筛选/书卡/空态）
      ├─ book.js         单书口味报告（分析/取消/重跑、补充、手动编辑档案、证据展开、章节试读、口吻原文切换、CTA）
      ├─ taste.js        我的口味（全局画像、结构化偏好、偏好情节+参考例句、补充、重新归纳/取消、来源书）
      ├─ works.js        我的作品列表（统计/筛选/卡）
      ├─ work.js         作品占位页（作品已创建横幅、基础信息、删除二次确认、创作台即将上线）
      ├─ settings.js     设置六区（模型 API / 人设与口吻 / 外观 / 自动更新 / 应用间通信 / 关于）
      └─ plugins.js      插件市场（已安装、市场、PDF/DOCX 占位、zip 安装、启停/卸载）
```

逐文件职责/签名/数据流：`structure/public/js/*.md`、`structure/public/js/pages/*.md`、`structure/public/*.md`。

## 3. 路由

| hash | 页面模块 | 说明 |
|---|---|---|
| `#/library` | `pages/library.js` | 参考书库（默认；未知路由回退） |
| `#/book/<id>` | `pages/book.js` | 单书口味报告（刷新/直链可恢复；`id` 从 `route.id` 取） |
| `#/taste` | `pages/taste.js` | 我的口味（全局画像） |
| `#/works` | `pages/works.js` | 我的作品列表 |
| `#/work/<id>` | `pages/work.js` | 作品占位页（创作台里程碑 4） |
| `#/settings` | `pages/settings.js` | 设置（六个分区；侧栏可滚动定位 `#sec-*`） |
| `#/plugins` | `pages/plugins.js` | 插件市场（`#marketSection` 可被侧栏/导入弹窗滚动定位） |

- 启动无 hash 时以 `history.replaceState` 写入 `#/library`，不污染历史；`?theme=` 参数由 `theme.js` 读取。
- 路由切换：`app.js` `renderCurrent()` 递增 `routeToken`，调用旧页面通过 `ctx.onCleanup` 注册的清理函数（关闭 SSE/定时器/移除监听），静默关闭模态框，重置 `#main` 滚动，先渲染加载占位，再并行渲染侧栏与页面；异步结果用 `ctx.isActive()` 防过期写 DOM。
- 数据刷新（`books:changed` / `works:changed`）触发的重渲染使用 `keepModal:true`，不清掉当前弹窗（例如导入成功面板/新建作品弹窗）。

## 4. 数据流与状态

```
用户操作 → 页面/弹窗模块 → api.js（Authorization / ?token=） → 本机 /api/v1/*
        ← JSON data 或 ApiError(中文 message/code) ←
页面局部 state + 渲染 DOM；写操作成功后：
  store.invalidate('books'|'works'|'plugins'|'globalTaste'|'personas')
  ui.emit('books:changed'|'works:changed'|'plugins:changed'|'shell:refresh')  // document 上的 CustomEvent
  app.js 监听 → 刷新侧栏；书库/作品页在对应事件下重渲染（保留弹窗）；其它页仅刷新侧栏
```

- **不写死 mock 数据**：所有书、档案、口味、作品、插件、设置、任务都来自真实 API；UI 自测里的 mock 是「本机假上游模型」（后端仍真实处理/落盘）。
- **加载/错误/空状态**：每个页面都有 loading 占位、内联错误卡（含 `errorText` 与重试）、空状态（含下一步引导按钮）；`app.js` 有错误边界与 `retry`。
- **任务**：分析/重新归纳等启动后返回 `taskId`，`api.subscribeTask` 先 GET 快照，再 `EventSource('/api/v1/tasks/:id/events?token=…')`；SSE 出错自动 800ms 轮询；终态（completed/failed/cancelled）关闭连接并回调页面刷新。进度条宽度只用 `setProgressWidth(el, percent)`。
- **取消**：单书分析（`cancel-analysis`）与口味重新归纳（`cancel-rebuild`）调用 `POST /api/v1/tasks/:id/cancel`；UI 展示「分析已取消 / 已取消」结果卡与重试，不显示半成品报告；后端保证取消不落档案（见 `docs/API.md §13`）。
- **API Token**：启用后本界面自身继续可用——生成/重置时立即 `api.setToken` 保存到 `localStorage['deepfin.apiToken']`；此后所有 `fetch` 自动加 `Authorization: Bearer …`，SSE 与媒体 URL 由 `withToken()` 追加 `?token=`。换浏览器/清除站点数据遇到 401 → `app.js` 弹「需要 API Token」模态框 → `verifyToken` 成功后保存并重渲染当前页。设置页也提供「粘贴已有 Token / 保存并验证」。
- **密钥只写不读**：设置页 API 表单的 Key 输入始终为空；留空 = 发送 `'__KEEP__'` 保持不变；`清除 Key` 发送空串；`测试连接`/`拉取模型列表` 会先保存当前表单再请求；公开设置只回显掩码（如 `te***3456`）。
- **手动编辑档案**：弹窗内可改总体画像、四维条目（标签 + 要点）、雷点强度、补充说明；引文随条目回传（未改动的引文保留）；保存 `PUT /books/:id/profile`；成功后页面显示「已手动修改」与手动覆盖提示，并保留原文证据；弹窗说明「重新分析会覆盖手动修改」。

## 5. 页面要点（与需求逐条对应）

- **外壳**：左侧 240px 侧栏：鱼标 +「知鱼 / DeepFin」、主导航 5 项（参考书库/我的作品/我的口味/设置/插件市场）、当前板块列表（书库：「我的参考书」+ 导入书籍；作品：「作品目录」+ 新建作品；口味：来源书；设置：分区快捷跳转；插件：已安装插件 + 查看市场）、底部主题切换 + `● 本地运行 · 数据仅存本机`。约 1100px 宽可用（响应式断点 1280/1180/980/800）。
- **参考书库**：4 张统计卡（参考书藏书 / 已完成口味分析 / 累计章节 / 累计字数，来自真实数据）；筛选 全部/已分析/待分析；书卡（CSS 封面 + 书名/作者/字数/章数/分析状态/上次分析时间/一句话摘要/示例标记/分析中状态）；导入弹窗；空态含导入第一本书 + 载入示例数据。
- **单书报告**：书信息头 + 上次分析时间；开始分析/重新分析/取消分析；进度卡（阶段+百分比+取消）；补充说明；总体画像（一句话 + 关键词 + 口吻包装切换 + 手动修改提示）；四维卡（文风/结构/内容/雷点；雷点警示色；`<details>` 原文证据含引文与章节出处）；原文例句（复制）；章节预览（懒加载前段，>900 字截断提示）；手动编辑档案弹窗；「按这个口味开始写 →」预选本书档案；degraded/示例提示与无 Key 引导。
- **我的口味**：全局一句话（口吻/原文切换、示例标记）、结构化偏好分组、来源书、偏好情节类型卡 + 参考例句（按类型检索，复制；空/降级提示）、全局补充保存/清空、重新归纳（进度/取消/失败重试/轮询接管）、自动参考说明、无全局/无真实来源书引导。
- **我的作品 + 新建作品**：统计 + 筛选 + 作品卡（模式/节奏/进度/更新时间）；新建弹窗（作品名、灵感、题材、标签、口味多选（我的口味 + 已分析单书，≤6）+ 权重 0.1~5、写作模式（原创参照 / 同人续写·改写，白话说明；同人必选来源原书）、创作节奏（人机协作 / 全自动连写，白话说明）、每章字数（默认 2500，快捷 chips + 数字框）、更多设置（计划章数/视角/尺度）、校验/内联错误）；创建成功 → `#/work/<id>`（作品已创建 + 删除二次确认 + 返回列表 + 创作台占位）。
- **设置**：六区详见 `structure/public/js/pages/settings.js.md`；外观、更新检查（有新版本/最新/暂无发布/离线/失败）、Token 生成/重置/复制/启停、粘贴已有令牌、关于（数据目录/许可/GitHub）。
- **插件市场**：已安装（版本/描述/权限/格式/启停/卸载/zip 安装）与市场（刷新、安装、占位条目说明）两类卡片；`占位 · 未上架` 标签与「插件接口已就绪，解析插件后续上架」提示。
- **细节**：toast（成功/信息/警告/错误，自动消失+手动关闭）、确认弹窗（`confirmDialog`，ESC/遮罩视为取消）、悬停/选中态、键盘可用（按钮/链接原生、模态框 ESC 关闭 + Tab 焦点圈定 + 初始焦点、拖拽区 Enter/Space 打开文件选择）、防重复提交（按钮 disabled + busy 状态）、重试按钮、中文文案。

## 6. 关键交互约定

| 场景 | 行为 |
|---|---|
| 书库导入 TXT/EPUB | `POST /books/import`（multipart `file`）→ 成功展示解析结果（书名/章数/字数）→ 关闭后书卡「待分析」；`books:changed` 同步侧栏 |
| 导入 PDF/DOCX | 客户端直接进入「需要插件」状态（不请求后端），「前往插件市场」→ `#/plugins` 并滚动 `#marketSection`；后端若返回 `FORMAT_PLUGIN_REQUIRED` 也会以 `.import-error` 展示 |
| 分析取消后重跑 | 取消 → 任务 `cancelled`、书籍状态恢复、无档案 → 页面显示「分析已取消」+ 重试；重新分析成功后显示报告 |
| 手动编辑后重新分析 | 后端覆盖手动修改；弹窗内与提示条均写明「重新分析会用新结果覆盖手动编辑」 |
| 启用 API Token | 生成 32 位 hex → PUT settings（enabled=true）→ 本机保存 → 本页后续请求/SSE/图片自动带令牌；重置使旧令牌立即失效；停用后同机应用可无令牌访问 |
| 更新检查 | `GET /update/check?force=0`（加载时读缓存）与 `force=1`（立即检查）→ 状态面板 + toast；只检查不下载 |
| 删除作品/插件/人设 | 一律 `confirmDialog` 二次确认；人设删除后开关自动回退「默认编辑」并 toast |

## 7. 浏览器端到端自测（`tests/ui/real-ui.mjs`）

```powershell
node tests/ui/real-ui.mjs        # 或 npm.cmd run smoke:ui（需本机 Edge，无 Electron 依赖）
```

- 组成：真实后端（`startTestApp` + 临时数据目录）+ 本机 mock LLM/Embedding/Image 上游（`createCreativeMockHandler`，支持慢速 map/global 以观察进度与取消）+ Node 侧 `fetchImpl` 拦截更新检查地址；无头 Edge 通过 CDP 驱动（`tests/ui/cdp.mjs`，零依赖，Node ≥22）。
- 最近一次：**22 步全部通过**（约 50s），涵盖导入 TXT、PDF→插件市场、分析取消→重跑、证据展开、章节试读、补充说明、手动编辑档案、CTA 预选、我的口味（补充+重新归纳）、新建作品（校验/权重/同人/来源书/更多设置）→ 作品占位页、作品筛选与删除二次确认、设置（保存/三组连接/拉取模型/人设新增+预览+口吻+删除回退/更新检查有新版本与 404/外观/Token 生成·启用·停用·重置）、插件安装/禁用/启用/卸载、亮暗逐页截图、深链刷新与 `?theme=`、Esc 关闭弹窗、运行期 JS 异常 0 / CSP 违规 0 / console.error 0。
- 结果：`tests/smoke/last-ui-result.json`（gitignore，含步骤耗时/摘要/截图清单/错误采集）；失败时留 `docs/screenshots/_fail.png`。
- 截图（1440×900，mock 示例数据）：`docs/screenshots/` 下
  `light-library.png`、`light-report.png`、`light-taste.png`、`light-works.png`、`light-settings.png`、`light-plugins.png`、`light-new-work.png`、`light-work-created.png`；
  `dark-library.png`、`dark-report.png`、`dark-taste.png`、`dark-works.png`、`dark-settings.png`、`dark-plugins.png`、`dark-new-work.png`、`dark-work-placeholder.png`；
  桌面 `.exe` 实测截图：`desktop-exe-library.png`、`desktop-exe-settings.png`（见 [DESKTOP.md](DESKTOP.md)）。
- 自测不花真实模型费用；真实模型链路见 `tests/smoke/real-api.mjs`、`tests/smoke/real-creative.mjs`（里程碑 1/2 已通过；本轮未新增真实调用）。

## 8. 已知限制与未完成项

- **创作台尚未实现**：`#/work/<id>` 仅占位页；里程碑 4 将接入大纲/逐章生成/对话式创作/故事圣经/人物图鉴/自动连写等（后端 API 已在里程碑 2 就绪）。
- 浏览器支持：只在 Chromium/Edge 测试；无 IE/Firefox 兼容承诺。
- 无后端分页（书库/作品一次拉取最多 500/200 条）；单机规模足够。
- 主题不跟随系统；首次加载可能有极短亮色闪烁（默认亮色）。
- 调试/自动化依赖具体 `data-*` 动作名与选择器；改动页面交互时需同步更新 `tests/ui/real-ui.mjs` 与 structure 文档。
- 截图与自测数据为 mock 示例（`sample-book` 等），不含真实用户内容与密钥。

---

## 9. 里程碑 4 更新：对话式创作台（覆盖 §5~§8 中「#/work 占位页」的旧说明）

### 9.1 路由与模块
- `#/work/:id` 不再是占位页，而是完整的「对话式创作台」；新建作品成功直接进入；删除作品后回到 `#/works`。
- 新增前端模块：
  - `public/js/content.js`：扩展 Markdown ↔ 编辑器 blocks（`parseBlocks/serializeBlocks`）、纯文本/字数（`plainTextOf/countWordsOf`）、TXT 正文（`toTxtContent`）、作品正文渲染（`renderProjectContentHtml`：`img:` → `.ce-figure` 图片+图注，缺失显示缺失段）、参考书正文渲染（`renderBookChapterHtml`：`asset:` → 图片+图注，按纯文本 900 字截断）。
  - `public/js/download.js`：`downloadWithAuth(url,{fallbackName})` 自动补 `/api/v1` 前缀与 Bearer 头，解析 `Content-Disposition`（`filename*` 优先），Blob+`<a download>` 下载；401 派发 `deepfin:auth-required`；`filenameFromDisposition`。
  - `public/js/imagePicker.js`：`openImagePicker({projectId,onPick,title})` 图片库选择器（`#pickerFile` 上传、`#pickerCaption`、卡片 `[data-pick-caption]`、`[data-pick-action="save-caption"|"pick"|"upload"|"cancel"|"reload"]`）。
- 修改：`public/js/pages/work.js`（整页重写为创作台，详见 structure 文档）、`public/js/pages/book.js`（书信息头插图数 + 章节试读渲染原书插图）、`public/styles.app.css`（里程碑 4 样式段约 380 行）。

### 9.2 创作台信息架构
- **顶部**：返回作品列表、书名、模式/节奏标签；写作模式分段（原创参照｜同人续写·改写；切到同人且无来源书时弹 `.modal-sourcebook` 选来源原书）与创作节奏分段（人机协作｜全自动连写），切换即 `PATCH /projects/:id` 并 toast 说明影响（不自动改已有大纲/正文）；导出菜单（全书 TXT、Markdown、Markdown+图片 ZIP、EPUB 3）与删除作品（确认框 → `DELETE` → 回作品列表）。
- **左栏章节目录**：按卷分组；状态筛选 chips（全部/待写/草稿/已写 + 计数）；行显示序号、标题、状态（待写/草稿/已写，自动连写当前章显示「写作中」）、字数；可收起；当前章高亮；点击打开章节视图。
- **中间对话式创作**：无大纲时显示引导卡（`#outlineInstructions` 可选要求 + 生成大纲）；生成时任务卡 + 进度条（SSE `subscribeTask`），完成后右栏切到大纲 tab 并 toast（全自动节奏自动确认并提示可开始连写）；人机协作未确认时显示提示条与「确认大纲」；全自动连写 banner（开始/暂停/继续/取消、进度、当前章/剩余章数；全部写完显示「全部章节已写完」且无开始按钮）。消息流：用户气泡、AI 气泡（带 `.draft-card` 草稿卡：标题/操作/字数/版本/查看草稿）、typing 气泡「书写中…」、错误条 + 重试。快捷 chips：根据大纲写下一章 / 续写一段 / 让{首位人物}更克制 / 加一个雨夜反转 / 扩写到 800 字 / 改成第一人称 / 润色这一章；输入框 Enter 发送、Shift+Enter 换行、≤2000 字。
- **章节视图**：头部（返回对话、状态 tag、字数、未保存标记；阅读工具：编辑/版本/一致性自检/导出本章 TXT；编辑工具：插入图片/保存/取消）。阅读：`renderProjectContentHtml` 渲染段落与 `.ce-figure`（宽度 small/medium/large），空章引导；AI 操作行（生成本章/续写/重写/扩写/润色 → `.modal-ce-prompt` 填额外要求 → `POST /chapters/:cid/generate {action,instructions}`），一致性面板（严重度/类型/位置/证据/建议 + 「让 AI 按建议修」）。编辑：`.ce-blocks` 文字块 `textarea.ce-text`（无边框自适应高度、focus 记录 activeBlock、Ctrl+S 保存）+ 图片块 `.ce-image-block`（缩略图、图注输入、宽度下拉小 40%/中 70%/大 100%、上移/下移、删除；图注默认取图片 caption）；「插入图片」把图片块插在当前文字块之后（没有 activeBlock 则章末）；保存 `PUT /chapters/:cid {content}`，返回阅读态与 toast（提示插图不计字数）；取消若有未保存修改需确认。
- **版本弹窗**（`.modal-versions`）：左侧版本列表（时间、字数、图片数、preview、当前 tag），右侧与当前版本并排对比（`.ver-compare` 两列渲染），`[data-ver-action="select"|"restore"|"close"|"reload"]`；恢复生成新版本并保留全部历史。
- **右栏 tabs**：人物图鉴（卡片头像/首字、姓名、定位、一句话简介、traits、剧情作用；「从正文提取」；点击开 `.modal-character`：详细设定、关系、出场情节节选、形象图/历史图、「生成形象图」→ `POST /characters/:cid/image/generate`，`#charUpload` 上传 → `POST .../image/upload`；完成后刷新卡片/图片库）；大纲（核心卖点/主题/钩子、主线节拍、伏笔折叠、分卷分章行点击跳章节；「确认大纲」「编辑大纲」→ `.modal-outline` 可改故事设定/六段节拍/卷章标题·目标·关键事件·章末钩子·目标字数，增删卷/章并前端校验：1~20 卷、1~100 章、每卷≥1 章、标题非空、目标字数 100~10000）；故事圣经（人物/世界/时间线/伏笔表单，`data-bible-kind` 编辑草稿，保存 `PUT /story-bible`；「根据最新章节更新」→ `POST /story-bible/update`；自动连写进行中禁用编辑）。
- **参考书页**：书信息头展示「N 张原书插图（仅预览/阅读显示，口味分析只用文字）」；章节试读用 `renderBookChapterHtml` 显示原书插图（`<figure class="ce-figure">` + 图注），图片 URL 带 Token。

### 9.3 选择器速查（E2E 依赖）
- 容器：`.studio-page`、`#studioTop`、`#studioLeft`、`#studioCenter`、`#studioRight`、`.chat-view`、`.chapter-view`、`.chapter-read`、`.chapter-editor`、`.ce-blocks`、`.ce-image-block`、`.consistency-panel`、`.auto-banner`、`.export-menu`、`.modal-outline`、`.modal-character`、`.modal-versions`、`.modal-picker`、`.modal-ce-prompt`、`.modal-sourcebook`。
- 动作（`data-studio-action`）：`toggle-export`、`delete-project`、`set-mode`、`set-pacing`、`toggle-chapters`、`right-tab`、`open-chapter`、`back-to-chat`、`generate-outline`、`confirm-outline`、`outline-edit`、`auto-start`/`auto-pause`/`auto-resume`/`auto-cancel`、`send-chat`、`retry-chat`、`quick-chip`、`extract-characters`、`open-character`、`chapter-edit`/`cancel-edit`/`save-chapter`/`chapter-insert-image`/`ce-move-image`/`ce-delete-image`/`chapter-versions`/`chapter-check`/`consistency-fix`/`chapter-generate`/`export-chapter`、`save-bible`/`update-bible`、`bible-add-*`/`bible-del-*`、`reload-page`。
- 其它：`[data-export="txt|md|mdzip|epub"]`、`[data-chapter-filter]`、`[data-ol-action]`/`[data-ol-vol]`/`[data-ol-field]`/`[data-ol-core]`/`[data-ol-beat]`、`[data-char-action="generate"|"pick-upload"|"close"|"reload"]`、`#charUpload`、`[data-ver-action]`、`[data-ce-prompt]`、`#cePromptInput`、`[data-sb-pick][data-id]`、`[data-pick-action]`、`#pickerFile`、`[data-bible-kind]`、`[data-bible-world]`、`[data-ce-caption]`、`[data-ce-width]`。

### 9.4 自测（已执行 2026-12-27）
- `node tests/ui/real-ui.mjs`：**29/29 步通过**（94.4s），**25 张截图**，JS 异常 0 / console.error 0 / CSP 违规 0。流程：导入 TXT→分析→报告/补充/编辑→新建作品→**创作台**（模式/节奏保存、同人来源书选择、5 章大纲生成/确认、快捷指令写章、对话改写、草稿卡）→**选段插图**（上传 `build/icon.png` 自动插入 + 图库选择并保存图注 + 改图注/宽度 + 保存、2 图 `naturalWidth>0`、字数不计图）→**版本**（追加补句→并排对比→恢复到含图版本→新版本 `restore`）→**一致性自检**（需改面板/按建议修）+ **润色** + 导出本章 TXT → **右栏**（人物详情/生图/上传、大纲增删改重确认、圣经编辑保存+最新章更新）→**全自动连写**（暂停/继续/取消/重跑完成 5 章、界面全部写完、导出 EPUB toast + 后端 txt/md/mdzip/epub 均 5 章 + EPUB 结构断言）→**含图 EPUB 导入**（图说雾港 2 图试读显示）→作品列表筛选/删除→设置/人设/更新/外观/Token→插件→亮/暗截图→路由/主题/Esc→错误汇总。
- 截图清单（`docs/screenshots/`，25 张）：`{light,dark}-{library,report,taste,works,new-work,settings,plugins}.png`（12）、`light-work-created.png`（新建后创作台空态）、`{light,dark}-studio-{chat,read,edit,character,export}.png`（10），另有桌面截图 `desktop-exe-{library,settings,studio}.png`（3）由 `desktop-smoke.mjs` 生成。原 `dark-work-placeholder.png` 已删除（占位页已不存在）。
- mock 控制：`slowAuto`（05 系统提示延迟 650ms，便于点击暂停/继续/取消）；`state.consistencyMode='needs'` 触发 1 个「需改」；`state.outlineCalls/chapterCalls/editCalls/editOps/bibleUpdateCalls` 计数断言；全流程未调用真实 API（成本 0）。

### 9.5 已知限制（前端）
- 单章导出按钮只导出 TXT（`GET /chapters/:cid/export?format=txt`）；全书导出按钮提供 TXT/MD/MD-ZIP/EPUB。
- Markdown 单文件不内嵌图片（链接指向同级 `images/`）；自包含请用 MD-ZIP 或 EPUB。
- 插图与图注不计字数；AI 重写/扩写/润色会把原插图标记保留到新正文末尾，不保持精确位置；章节编辑器里可手工移动/删除图片块或恢复旧版本。
- 选段插图按「段落之后」定位（插在当前/最近聚焦的文字块之后），不做字符级夹注；图片块可上下移动一格。
- 图片上传仅支持 PNG/JPG/WEBP（≤8MB 默认），不支持 GIF/SVG；图片宽高暂不解析；图片选择器目前未做分页（一次列出项目全部图片）。
- 全自动连写中手动编辑故事圣经/从正文提取人物会禁用（避免竞态）；轮询间隔 1.3s，进度显示有轻微延迟。
- 创作台三栏在 1100px 宽度下会收敛为 184/自适应/262 的窄列（仍可用）；更窄窗口未做单栏折叠。
- 无画图工坊入口（下一里程碑实现；本里程碑的人物图鉴生图与上传已进入同一项目图片库）。

---

## 10. 里程碑 5 更新：画图工坊（`#/art`）与人物图鉴联动

### 10.1 入口与路由
- 侧栏新增第 6 个主导航「画图工坊」（`image` 图标，`#/art`，位于「我的作品」之后）；未选中作品时侧栏「作品画室」列出全部作品（点击写入 `localStorage['deepfin.art.project']` 并进入工坊）。
- `#/art` 未选择作品时自动按「`?project=` 查询 → localStorage → 第一部署作品」选作品；没有作品时显示空态「去新建作品」。页面含作品下拉 `#artProject` 与「去创作台」链接。
- 新增模块 `public/js/pages/art.js`（详见 structure 文档）；修改 `public/js/app.js`（导航/侧栏分支/点击记忆作品）、`public/js/router.js`（`art` 路由）、`public/js/pages/work.js`（人物弹窗新流程）、`public/styles.app.css`（里程碑 5 样式段）。

### 10.2 页面结构与交互
- **顶部**：标题/副标题、当前作品下拉、「去创作台」；模型提示条——未配置画图模型时 `.art-model-warn`「画图模型未配置…」+「去设置配置画图模型」链接且「开始画图」禁用；未配置文本模型时 soft 提示「仍可手写画面情节描述后直接画图」。
- **左栏四步**：
  1. 画什么：分段「人物画图｜自由创作」；人物模式卡片（头像/首字、姓名、定位、简介、性格标签；选中高亮 `.art-char.active`）；无人物时提示 +「提取人物」（`POST /characters/extract`，busy 态）；自由创作模式直接是 `#artScene` 文本域（画面描述）。
  2. 画面情节描述：人物模式含参考章节 `#artChapter`（参考大纲 + 各章）、补充想法 `#artHint`、`#artScene` 文本域、「生成画面情节描述」；自由创作模式含「AI 帮我把描述写得更具体」按钮（要求 `#artScene` 非空）。错误内联显示（`MODEL_NOT_CONFIGURED` 给「去设置」，其他给「重试」）。说明文字写明 AI 参考人物/大纲/章节/想法、输出约 80–200 字。
  3. 画风：当前作品默认画风展示 + 「设为当前作品默认画风」/「清除默认画风」；预设分组 chips（二次元：国风二次元/日系二次元/赛璐璐/厚涂二次元/韩系半厚涂/二次元立绘；常见：水墨/国风工笔/写实摄影/水彩/油画/像素/赛博朋克/暗黑幻想/绘本）；点击预设把预设 prompt 填入 `#artStylePrompt`（可自由改写/追加）；保存默认时后端只把追加部分记为自定义词，加载默认时输入框显示「预设文本 + 自定义追加」。
  4. 画幅与开始：分段「竖图 1024×1536｜方图 1024×1024｜横图 1536×1024」；「开始画图」主按钮（`genBusy`/未配置画图模型/描述为空时禁用，空描述由提示文案引导），生成中显示「正在画图…」；错误内联（IMAGE_MODEL_NOT_CONFIGURED 给「去设置配置画图模型」，否则「重试」）。
- **右栏结果卡（`.art-result[data-result-id]`）**：标签（最新生成/类型/画风/宽高/时间）、大图（点击打开 `.modal-art-lightbox`）、`#artResCaption`、`#artResScene`、操作：「保存图注/描述」「重画」「复制描述」「下载」「插入到章节」「删除」。无结果时占位说明；结果卡 `position:sticky`（≤1120 单栏）。
- **图库（`#artGallery`）**：标题 + 张数；筛选 chips 全部/人物图/自由创作/本地上传（带计数，客户端按 `type`/`characterId` 过滤）；「上传本地图片」（隐藏 `#artUpload`，PNG/JPG/WEBP ≤8MB，上传后可改图注/情节描述）；卡片 `.art-card`（缩略图、类型徽标：人物图/自由创作/本地上传；`source==='character'` 右上「人物形象图」；图注/情节描述；人物名 · 时间 · 宽高）；空态/筛选空态。
- **图片详情弹窗（`.modal-art-detail`）**：左侧大图 + 画风/画幅/备用模型/关联人物 chips；右侧 `#artDetailCaption`、`#artDetailScene`、可折叠「查看最终画图提示词」、按钮 保存图注/描述 / 重画 / 复制描述 / 下载 / 插入到章节 / 删除 / 关闭。保存后同步更新图库与结果卡；重画/插入/删除关闭详情后走共享动作。
- **插入到章节弹窗（`.modal-art-insert`）**：图片预览 + 默认图片说明（caption 或情节描述前 60 字）；`#artInsertChapter`（第 N 章 标题 · 已写/草稿/待写 · 字数）；说明「插入位置：本章文末」；确认后关闭、刷新章节、toast「已插入到「第 N 章 标题」文末并生成新版本；可到创作台章节编辑中微调」；无章节时引导去创作台。
- **人物图鉴联动（创作台 `.modal-character`）**：新增「补充想法」`#charPrompt`、「生成画面情节描述」、`#charScene`、`#charStylePreset`（不选预设 + 15 预设）、`#charStylePrompt`；初始画风取项目默认画风；「生成形象图」描述为空时自动先写一段再出图（`images/generate {characterId, asPortrait:true}`）；保留上传本地图片；成功后重载人物详情/右侧栏/图片库，人物卡显示最新头像。

### 10.3 选择器速查（画图工坊，E2E 依赖）
`.art-page`、`.art-setup`、`#artProject`、`.art-char[data-id]`、`.art-char.active`、`.art-char-empty`、`.art-refs`、`#artChapter`、`#artHint`、`#artScene`、`[data-art-action="gen-scene"|"generate"|"save-result"|"redraw"|"copy-scene"|"download-image"|"delete-image"|"open-insert"|"open-image"|"zoom-image"|"save-default-style"|"clear-default-style"|"filter-gallery"|"pick-style"|"pick-character"|"set-mode"|"set-aspect"|"extract-characters"|"upload-trigger"]`、`.art-result[data-result-id]`、`.art-result-img img`、`#artResCaption`、`#artResScene`、`.art-default-style`、`#artGallery`、`.art-card[data-id]`、`.art-card-badge`、`#artUpload`、`.modal-art-detail`、`#artDetailCaption`、`#artDetailScene`、`[data-art-detail="save|redraw|copy|download|insert|delete|close"]`、`.modal-art-insert`、`#artInsertChapter`、`[data-insert-action="confirm|cancel"]`、`.modal-art-lightbox`。人物弹窗：`#charScene`、`#charStylePreset`、`#charStylePrompt`、`[data-char-action="gen-scene"|"generate"]`。

### 10.4 自测（2026-12-27，全 mock）
- `node tests/ui/real-ui.mjs`：**33/33 步通过**（约 120s），**33 张截图**，JS 异常 0 / console.error 0 / CSP 违规 0。新增 4 步：工坊入口/选作品人物/生成并修改画面情节描述/二次元预设+自定义画风/出图入库；改图注与情节描述保存/重画/复制/下载/详情改图注/删除旧图；自由创作 AI 写具体+方图/默认画风设置·清除·再设置/图库筛选/上传本地图；插入章节文末（版本 +1、正文含标记、字数不变）+ 人物图鉴快捷生成（描述可改 + 国风二次元 → `source:'character'` 形象图 + 同图库）。
- 截图清单新增 8 张：`{light,dark}-art-{main,gallery,detail,insert}.png`（主页、图库、图片详情、插入弹窗）；桌面新增 `desktop-exe-art.png`。浏览器截图 33 张 + 桌面截图 4 张 = **37 张**。
- mock 扩展：`createCreativeMockHandler` 新增场景描述分支与 `sceneCalls/lastScenePrompts/lastImagePrompts`；`MOCK_PNG_B64` 改为 `build/icon.png`（256×256 可见图），生成图宽高 256×256、字节 3421，E2E 截图可见。
- 真实冒烟：`npm.cmd run smoke:art`（= `node tests/smoke/real-art.mjs`）：deepseek-flash 1 次（1501ms、224 字）+ Z-Image-Turbo 1 张（1024×1536 PNG 1,626,231 字节、约 16s），结果 `tests/smoke/last-art-result.json`（image 字段因脚本遗漏为 null，已修复）、图片 `tests/smoke/last-art-image.png`；真实消耗共 3 次文本 + 3 张图（约 ¥0.3），原因见 `structure/tests/smoke-real-art.md`。

### 10.5 已知限制（前端，M5）
- 画图工坊只支持文生图；不支持上传参考图/图生图/局部重绘/自定义负面提示词。
- 场景描述由模型生成约 80–200 字，服务端最长 500 字不硬截；未配置文本模型时只能手写描述。
- 重画使用已保存的描述与画风（编辑后先保存再重画）；切换人物/自由创作或作品会清空未提交的画面描述；输入框内容在生成/重画等整页重绘时由状态恢复，不丢失已输入内容。
- 插入固定章末、宽度中；插入后需到创作台章节编辑里移动/改图注/改宽度。插入会使原本「已写」的章节保存为「草稿」状态（与其他手动保存一致）。
- 图库一次取回项目全部图片并前端筛选，未分页；删除图片不可恢复；复制描述依赖剪贴板权限（失败提示手动复制）。
- 未配置画图模型时图库/预设/描述仍可用，仅「开始画图」禁用并给设置引导；未配置文本模型时「生成画面情节描述」给引导。
- 里程碑 6：无界面改动；旧图片记录的 `width/height` 由后端在读取图片库时按文件头懒回填（卡片宽高/详情随即显示），不再长期为 `null`。

---

## 11. v0.2.0 阶段 1：主题持久化、模型与思考设置、本次临时切换、桌面标题栏

### 11.1 主题（`public/js/theme.js`）

- 偏好：`light | dark | system`。`data-theme` 始终是实际外观（light/dark），`data-theme-preference` 是偏好；`deepfin:theme` 事件 detail 为 `{theme: 实际外观, preference: 偏好}`。
- 服务端 `settings.theme` 为权威：`app.js` 启动先 `initTheme()`（localStorage 首帧防闪）→ `await hydrateThemeFromServer()`（`GET /settings` 校准；若 URL 带 `?theme=` 则以该偏好显示并 `PUT /settings` 写回）→ 再进入路由。
- 任何切换（设置页外观三卡片或侧栏快捷）立即 `applyTheme()`：写 dataset/localStorage、通知 Electron 主进程（`window.deepfinDesktop.notifyTheme`）、`PUT /settings {theme}` 自动保存；无保存按钮。保存失败只 console.warn，下次启动仍以服务端为准。
- `system` 使用 `matchMedia('(prefers-color-scheme: dark)')` 并监听 change 实时重绘；侧栏快捷切换在偏好为 system 时按当前实际外观切到另一个（变为显式 light/dark）。侧栏仍高亮当前实际外观对应按钮。
- 设置 → 外观：三张卡片（亮色/暗色/跟随系统）`data-set-action="set-theme" data-value=...`，`aria-pressed` 与 `.active` 跟随偏好；说明改为「自动保存到服务端，localStorage 仅缓存」。

### 11.2 设置页「模型与思考」（`pages/settings.js`）

- `#apiBox` 顶部渲染 `#channelsCard`（提供商通道）+ `#tasksCard`（按任务分配）；旧版「文本/画图/Embedding」表单与检索方式保留 DOM 但收纳进折叠的 `<details id="advancedBox">`（「高级选项」），供旧配置兼容/回退；旧测试依赖的选择器仍在 DOM 中但默认不可见。
- 通道卡片 `.channel-card[data-channel-id]`：名称、provider 标签（名称与预设同名时省略重复标签）、Key 状态（`已配置 Key sk-****xxxx` / `未配置 Key`）、Base URL、模型胶囊（`.model-pill` + 能力徽标 `.cap-badge.cap-text|image|embedding`）、测试结果（`channelTestResult[id]`）、操作按钮：编辑/测试连接/删除。测试连接调 `POST /channels/test {channelId}`（逐能力测试并显示成功/失败行）。
- 新增/编辑通道弹窗（`.modal.ce-modal`，`openChannelModal(channelId)`）：
  - 本地草稿 `d`（不直接改 settings）；字段 name/provider/baseUrl/apiKey/clearKey/models；provider 切换联动预设 Base URL/名称/默认模型（新建时替换 Base URL；编辑时仅在原 URL 为空或等于旧预设时替换）。
  - 模型清单行 `.ce-model-row`：模型 id 输入（input 仅更新草稿不重绘）、能力切换按钮 `.cap-toggle[data-cap]`（至少保留一种）、移除；「手动添加」。
  - 拉取模型列表：`POST /channels/fetch-models {channelId?, channel: 草稿}` → `d.fetched`；显示复选列表 `.ce-fetched-item`；勾选后「加入所选」按 `suggestedCapabilities` 加入（去重）。
  - 草稿测试连接：`POST /channels/test {channelId?, channel: 草稿}` → `d.testResult`；Key 可先用未保存输入；未改的旧 Key 发送 `__KEEP__`。
  - 保存：`PUT /settings {channels: 其余通道(toChannelPayload，Key 保持 __KEEP__/空) + 当前通道}`；成功后 `applySettings` 重绘；失败弹窗内展示错误（如能力/引用校验、Key 校验）。删除通道：确认后 `PUT /settings {channels: 剩余, taskModels: 受影响任务重置为自动}`（一次提交），避免任务引用已删除通道。
- 任务分配：4 个 `<details class="task-group" data-task-group>`（口味分析/创作写作/辅助处理/画图与向量），默认展开；`summary` 右侧「恢复默认」`data-set-action="reset-group"`（`preventDefault` 不切换折叠）。
  - 任务行 `.task-row[data-task-row]`：名称+id+说明；模型下拉 `[data-task-model]`（选项值 `channelId|model`，空值=自动，仅列能力匹配模型；onChange 立即 `PUT /settings {taskModels:{id:entry}}` 并重绘）；图片任务额外 `[data-task-fallback]`（同通道其他 image 模型）；文本任务思考控件。
  - 思考控件 `.think-ctl[data-think-ctl]`：`input[type=range][data-task-thinking] min=0 max=4`（值映射 auto/off/low/high/max）+ `.think-ticks` 4 个档位点 + `.think-val` 英文档位名 + `↺` `data-set-action="reset-thinking"`；拖动即时更新显示并 380ms 防抖保存；`is-auto` 置灰。保存失败重新拉取 settings 并回滚显示。
  - 分组恢复默认：一次 PUT 该组所有任务为 `{channelId:null,model:null,thinking:'auto',fallbackModel:null}`。
- 初始加载并行 `GET /settings`、personas、health、`GET /model-catalog`；任务目录缺失时显示空提示。

### 11.3 本次临时切换（override）UI

- **创作台 `pages/work.js`**：对话输入区上方「本次模型：默认 · 思考：Auto 仅本次有效」按钮（`data-studio-action="toggle-chat-override"`）展开 `.chat-override-panel`：`#chatOverrideModel`（文本能力模型，`channelId|model`；空=默认）、`#chatOverrideThink`（同款 0–4 滑条 + `#chatOverrideThinkVal`）、「默认」复位（`reset-chat-override`）。状态在 `st.chatOverride`（不落盘）；`sendChat` 组 `override` 随 `POST /chat` 发送，成功后 `resetChatOverrideState(false)` 恢复默认；失败保留以便重试同一条。`loadInitial` 额外取 `GET /settings` 存 `st.modelSettings` 以生成能力模型列表。人物详情弹窗新增 `#charImageModel`（本次生图模型，image 模型），随 `POST /images/generate` 的 `override` 发送；成功后清空。页面重新加载时用 `capModels('image')` 生成选项。
- **画图工坊 `pages/art.js`**：`st.modelSettings` + 配置判断 `hasConfiguredCapability()`（按 channels 能力与 apiKeyConfigured，而不是只看旧字段）；步骤 4 新增 `#artImageOverride`（`仅本次有效 · 只列 image 能力模型`），`st.imageOverride` 仅在本次页面会话保存，`generate`/`redrawRecord` 的请求体附带 `override:{channelId,model}`；切换作品清空。`afterGenerateError` 仅在 `IMAGE_MODEL_NOT_CONFIGURED` 时置 `models.image=false`。
- **单书页 `pages/book.js`**：`state.modelSettings`（reloadData 并行取 `/settings`）+ `state.analysisOptionsOpen` + `state.analysisOverride.{map,reduce}`；按钮 `data-book-action="toggle-analysis-options"` 展开 `.analysis-override-panel`，每行：模型下拉 `[data-an-model="map|reduce"]` + 思考滑条 `[data-an-think]` + 对应档位名 `[data-an-think-val]` + 「默认」`reset-analysis-override`。`startAnalysis` 以 `override:{map?,reduce?}` 提交，然后清空并收起（仅本次有效）。面板打开状态在重新 paint 时保持（`state.analysisOptionsOpen`）。

### 11.4 桌面自绘标题栏（`public/js/app.js` + `index.html`）

- `index.html` `<body>` 首部新增 `<header class="titlebar" id="titlebar">`；浏览器默认 `display:none`。
- `initDesktopShell()`：检测 `window.deepfinDesktop?.isDesktop` 后给 `body` 加 `.desktop-shell`，填充 `.tb-brand`（鱼图标+「知鱼 DeepFin」）+ `.titlebar-actions` 三个按钮（最小化 `data-win="minimize"` / 最大化↔还原 `data-win="maximize"` / 关闭 `data-win="close"`，带 `aria-label`/`title` 与内联 SVG）；点击调 preload 对应方法；双击非按钮区域调 `toggleMaximize`；订阅 `onWindowState` 切换 `body.is-maximized` 并更新最大化按钮图标/标签。
- CSS：桌面壳下 `body` 透明、`.titlebar` 固定顶部 38px 且圆角 12px（顶部）、`.app` 高 `calc(100vh - 38px)` 且底部圆角 12px、`.sidebar/.main` 高 100%；`.is-maximized` 时 `.titlebar/.app` 圆角归零。标题栏 `-webkit-app-region: drag`，按钮区 `no-drag`。
- 浏览器截图/e2e 仍以普通页面运行（无 desktop-shell）；桌面窗口实测见 `tests/ui/desktop-dev.mjs`。

### 11.5 自测更新（2026-12-31，全 mock 上游 + Electron 开发模式）

- `node tests/ui/real-ui.mjs`：**33/33 步通过**（最终一轮 121.6s，截图 **37 张**）：新增断言覆盖新设置页（3 通道/15 任务/4 组/13 文本滑条）、通道测试三类能力、新增通道（拉取模型勾选/草稿测试/保存/删除）、任务分配（滑条自动保存/↺/分组恢复默认/能力不匹配 400）、外观三卡片（暗/跟随系统/亮 自动 PUT）、创作台本次模型（`deepseek-v4-pro` + `high` 请求断言 + 发送后恢复默认）、画图工坊与人物生图临时模型（`image-fallback` 请求断言、不写入 taskModels）、单书本次分析（map `deepseek-v4-pro/high`、reduce `deepseek-flash/low` 请求断言）。
- 新增 `node tests/ui/desktop-dev.mjs`：**7/7 步通过**（最终一轮 29.9s）：开发模式 Electron 窗口自绘标题栏/透明背景/12px 圆角、最大化去圆角/还原恢复/双击切换、亮暗 6 张窗口截图（`desktop-window-{light,dark}-{library,studio,settings}.png`，透明角 alpha=0）、自绘关闭按钮退出释放端口、全新 userData/换端口重启从服务端恢复暗色主题。**本轮未重新打包 exe**（最终阶段统一打包；打包版需加 CLI `--no-sandbox --disable-gpu` 才能在本机启动，见 docs/DESKTOP.md §11）。
- 截图更新：`docs/screenshots/` 现共 **47 张**（37 张浏览器：亮/暗各 6 页基础 12 + 新建作品弹窗 2 + 单书本次分析选项 2 + 创作台 6 视角 12 + 画图工坊 4 视角 8 + 新建后创作台空态 1；另 4 张旧桌面 exe 截图 + 6 张 v0.2.0 桌面窗口截图；`_fail.png` 已清理）。

---

## 12. v0.2.0 阶段 2：单书页三 tab、章节分析列表、报告新卡片、设置「分析与文笔」、创作台 S4/S5

### 12.1 单书页 `public/js/pages/book.js`（重写）

- 本地状态：`tab`（`auto|report|chapters|keywords`；`auto` = 有档案进「口味报告」，否则进「章节分析」）、`mode`（`chapter|whole`，首次按 `settings.analysis.defaultMode` 初始化，用户改动 `modeTouched` 后保持）、`chapterList {items,total,allTotal,counts,filter,q,limit:100,hasMore,loading,error}`、`expanded`（Set index）、`details{index}`、`analysisOverride{map,reduce}`、`optionsBusy`。
- 头部：主按钮（`analyze`）按状态切换——整本模式「开始分析（整本）/重新分析（整本）」；逐章模式 无完成章「开始分析」/ 部分完成「继续分析」/ 全部完成「重新开始」（二次确认 → `POST /analyze {mode:'chapter', reset:true}`）；进行中禁用。相邻「分析方式」下拉 `[data-book-mode]`；「分析选项」小弹出（`toggle-analysis-options`）包含：短章合并开关 `[data-an-merge-enabled]`、阈值 `[data-an-threshold]`、并发 `[data-an-concurrency]` + 「保存为默认选项」（`save-analysis-options` → `PUT /settings {analysis:{shortMerge,concurrency}}`）、S1/S5 快捷开关（`quick-toggle-s1/s5` → `PUT /settings`）、本次抽取/总评模型 `[data-an-model="map|reduce"]` 与思考滑条（`[data-an-think]`，沿用阶段 1 组件）+ ↺ 默认；每次开始分析后恢复本次模型为默认并收起面板。≥1 章完成显示「立即总评」（`summarize`；总评缺失或 `profileStale` 时 `primary is-stale` 高亮）；运行中显示进度卡 `.analysis-card`（阶段/消息/百分比/取消按钮 + 「已完成 x/y 章」）；取消结果 `.outcome-card`。
- 三个 tab（`[data-book-tab="report|chapters|keywords"]`，带 `data-tab`）：口味报告 / 章节分析（计数 x/y）/ 关键词找情节（「下一阶段」徽标）。关键词 tab 为占位卡：`#keywordRankingMount[data-keyword-mount]` + 「下一阶段开放」说明。
- 口味报告 tab：原 `profileCardHtml`（总体画像、口吻原文切换、关键词、补充说明、四维卡、原文例句、CTA）+ 过期提示条（`stale-callout` + 立即总评按钮）→ `styleFingerprintHtml(p.styleMetrics)`（句长/短句/长句/对话/比喻/标点条形 + 人称频率、标点、章末钩子、高频意象）→ `styleScoresHtml(p.styleScores)`（0–10 分条 + 权重 tag + 依据 + 证据）→ `povStylesHtml(p.povStyles)`（`<details class="pov-card">` 折叠：名称、类型徽标、描述、引文）；旧档案缺字段时相应区块不渲染。侧栏保留补充说明、口味关键词（逐章模式显示「基于 x/y 章」）、原书章节预览（最多 60 章，懒加载正文前段；`renderBookChapterHtml` 渲染 `asset:` 插图）。
- 章节分析 tab：进度摘要卡 `.ch-summary-card`（已完成 x/y 章、失败/空章/未完成 tag、进度条、总评状态文案「总评已是最新 / 总评已过期 / 尚未总评」、`立即总评`（缺失/过期高亮）与「继续分析/重新开始/开始分析」按钮）；列表卡 `.ch-list-card`：筛选 `.seg`（全部/已分析/未分析/失败 → `chapter-filter` → 重新请求 `GET /chapter-analyses?status=`）、搜索框 `[data-chapter-search]`（输入 280ms 防抖 + Enter 立即；`q` 参数）、每批 100 章「加载更多」（`load-more-chapters` → offset=items.length）；行 `.ch-row[data-chapter-index]`：序号、标题、字数、状态徽标（已分析/已分析·降级/失败/未分析/空章）、场景 tag、套路词命中数 tag、摘要一行、操作「分析/重试/重新分析」（`analyze-one` → `POST /chapters/:index/analyze`，本次 map override 透传）与「展开/收起」（`toggle-detail` → 懒加载详情）。展开 `.ch-detail`：降级提示、情节要点、出场人物、情节类型、注意/雷点、文笔观察、结构/节奏观察、原文例句（tag + 逐字校验标注 + 出处）、风格锚点句、套路词命中 `<details class="cliche-box">`（词 ×次数 + 上下文 `<mark>`；实时扫描 `cliches`）、元信息（分析时间/模型/尝试次数/合并批次）。
- 编辑档案弹窗：在原有字段基础上新增「文风打分（S2）」行（维度、分数 0–10、权重 0.2–3、依据、引文条数只读、删除/添加）与「视角 / 角色口吻（S6）」行（名称、类型 select、描述 textarea、例句条数只读、删除/添加）；保存 payload 带 `styleScores`/`povStyles`（引文/例句为空数组时后端按维度/名称继承旧值）；校验失败定位到对应输入框。
- 任务订阅：`subscribeTask` 每次进度 `schedulePaint`；约每 1.2s 静默刷新 `GET /analysis` + `GET /chapter-analyses`（当前筛选/搜索）更新「已完成 x/y 章」与行状态；任务结束后 `handleTaskDone` 清详情缓存并 `reloadData(false)`（整页数据 + 列表 + 已展开详情）。
- 兼容旧选择器：`.book-head`、`[data-book-action="analyze|cancel-analysis|summarize|edit-supplement|edit-profile|toggle-analysis-options|reset-analysis-override|toggle-chapter|write-from-book"]`、`.analysis-override-panel`、`[data-an-model]`、`[data-an-think]`、`.analysis-card`、`.outcome-card`、`.portrait-card`、`.dim-card`、`.ev`、`.chapter-toggle`、`.chapter-text`、`.chapter-more`、`#pfOverall`、`[data-pf-action]`、`.tone-note.manual` 均保留。

### 12.2 设置页「分析与文笔」`public/js/pages/settings.js`

- 新增分区 `#sec-analysis` → `#analysisBox` → `analysisHtml()` 卡片 `#analysisCard`：默认分析方式分段按钮（`data-set-action="analysis-mode"`，PUT `analysis.defaultMode`）；并发下拉 `[data-set-action="analysis-concurrency"]`（change 保存）；短章合并开关（`analysis-shortmerge-toggle`，只发 `{enabled}`，依赖后端嵌套合并保留阈值）+ 阈值输入 `#anThreshold` +「保存阈值」（`analysis-save-merge`，同时带 enabled 与 maxBatchChars=max(threshold, 旧值)）；S1/S5 开关（`analysis-toggle` + `data-field="styleMetrics|styleFit"`，`aria-label` 用纯文本避免 SVG 破坏属性）；AI 腔词表 textarea `#clicheWordsInput`（每行一个）+「保存词表」（去空去重、≤300、每条 ≤30）与「恢复默认词表」（`GET /taste/cliche-words/default` 后 PUT）。
- 所有保存走 `analysisSave(patch, okMsg)` → `PUT /settings` → `applySettings(data.settings)` → 重渲染 `#analysisBox`；错误 toast。

### 12.3 创作台章节视图 `public/js/pages/work.js`

- `openChapter` 后异步 `refreshChapterCliches(chapterId)`（`GET /projects/:id/chapters/:cid/cliches`）→ `st.chapterView.cliches`；`chapterGenerate` / `saveChapter` / 版本恢复后也刷新。
- `chapterGenerate` 把响应里的 `styleFit` 合并进 chapter（`styleFitError` 时 toast 提示但不报错）；toast 显示文风贴合度分数与 LLM 不可用提示。
- 阅读视图在一致性面板与正文之间插入 `chapterInsightsHtml(cv)`：
  - S4 `details.cliche-box`：`套路词检测：N 处（M 个词）`，命中词 ×次数 + 上下文 `<mark>`；无命中显示「未发现套路词」；说明可在设置修改词表；生成/改写中隐藏。
  - S5 `section.stylefit-panel`：仅当 `st.modelSettings.analysis.styleFit` 为真 或 `chapter.styleFit` 已存在时显示（关闭且未评估 → 无 UI）；分数 tag（≥75 ok / ≥50 warn / 否则 danger）、本地/LLM 分、baseline 文案、时间/模型、理由列表、五项分项条、「评估/重评文风贴合度」按钮（`data-studio-action="chapter-style-fit"` → `runStyleFit()` → `POST /style-fit`，`cv.fitBusy` 防重入，成功后更新 `chapter.styleFit` 与左侧列表项；空正文/生成中/自检中禁用）。LLM 失败时显示 `llmError` 说明且保留本地评分。
- `st.modelSettings` 仍来自 `GET /settings`（进入创作台时加载）。

### 12.4 样式

- `public/styles.app.css` 追加：`.book-tabs/.book-tab/.tab-count/.tab-dot/.tab-badge-soon/.book-tab-panel/.bh-mode/.btn.is-stale/.stale-callout`；分析选项 `.an-opt-grid/.an-opt-check/.an-opt-num/.an-quick-row/.chip-toggle`；S1 `.fp-card/.fp-grid/.fp-bars/.fp-row/.fp-label/.fp-track/.fp-val/.fp-side/.fp-fact`；S2 `.ss-card/.ss-list/.ss-row/.ss-top/.ss-dim/.ss-score/.ss-bar/.ss-ev`；S6 `.pov-card/.pov-list/.pov-item/.pov-head/.pov-desc/.pov-quote`；章节列表 `.ch-summary-card/.ch-toolbar/.ch-search/.ch-row/.ch-row-main/.ch-no/.ch-title/.ch-chars/.ch-summary/.ch-actions/.ch-detail/.ch-dgrid/.ch-dsec/.ch-dtitle/.ch-points/.ch-obs/.ch-quotes/.ch-anchor/.ch-dmeta/.ch-more/.cliche-box/.cliche-list/.cliche-ctx/.keyword-placeholder/.keyword-preview`；编辑弹窗 `.pf-row-score/.pf-row-pov/.pf-num/.pf-quote-n`；创作台 `.chapter-insights/.stylefit-panel/.stylefit-body/.stylefit-reasons/.stylefit-subs/.stylefit-sub`。全部使用主题变量（亮/暗自动适配），窄屏媒体查询。

### 12.5 截图（最新）

- 新增 `docs/screenshots/{light,dark}-book-chapters.png`（章节分析 tab + 展开详情）与 `{light,dark}-book-report-style.png`（S1 文笔指纹 / S2 文风打分 / S6 视角口吻）。

---

## 13. v0.2.0 阶段 3：单书页「关键词找情节」tab

### 13.1 布局与控件
第三 tab 已由阶段 2 占位正式实现，挂载点仍为 `#keywordRankingMount[data-keyword-mount]`：
- **查询卡 `.kw-query-card`**：标题 + 「纯本地 · 无需模型」标签 + 说明（字面匹配规则、相关度是相对分不是概率、不调用 AI/不上传内容）。
  - 关键词 chips `.kw-chip`：词 + 权重下拉 `[data-kw-weight]`（1/2/3）+ 移除按钮；空态提示。
  - 输入行：`[data-kw-input]`（回车或「添加」；多个词可用逗号/顿号分隔）、`[data-book-action="kw-add"]`、「AI 帮我生成关键词」`kw-toggle-ai`。
  - AI 面板 `.kw-ai-panel`（可选）：`[data-kw-intent]`（≤500 字）+「生成候选词」`kw-suggest`；错误就地显示（`MODEL_NOT_CONFIGURED` 等还会提示可手填）；候选列表 `.kw-ai-cand` 每行：复选 `[data-kw-cand-check]`、可编辑词 `[data-kw-cand-term]`（≤40）、权重 `[data-kw-cand-weight]`、理由；「全选/取消全选」`kw-ai-toggle-all`、「加入关键词（N）」`kw-ai-add`；加入只追加合并，不覆盖已有词，成功后收起面板。
  - 高级选项（`kw-toggle-adv` 折叠）：`[data-kw-exclude]` 排除词（逗号分隔，含排除词的章节不显示、不参与打分）、`[data-kw-min-distinct]` 至少命中 N 个不同关键词、`[data-kw-limit]` Top N（20/50/100/500/1000 全部）、`[data-kw-case]` 英文区分大小写。
  - 操作：`kw-search` 开始检索（输入框中未添加文字会先按权重 1 自动加入）、`kw-clear-terms` 清空关键词、计数「已添加 x/30」、`.kw-search-error` 错误。
- **批量进度/完成提示**：`.kw-batch-run`（进度条 `data-book-progress`、百分比、任务消息、取消按钮 `cancel-analysis`）；`.kw-done-callout`（成功/失败数、不会自动总评、「去章节分析」与「立即总评」`summarize`）；`.kw-batch-cancelled` / `.kw-batch-failed`；`.kw-notice` 提示（如未勾选/全部已选章节均已分析）。
- **空状态**：无章节 → 引导导入；无关键词 → 引导输入或 AI 建议；有关键词未检索 → 开始检索按钮；无命中 → 引导换词/降阈值/去排除词。
- **结果卡 `.kw-result-card`**：摘要（命中章数/显示数量/过滤统计/相对分非概率/本地扫描耗时）；`.kw-warnings`（单字、低区分度、无命中、全被排除、未达最少命中、截断）；分析栏（顶部与底部各一份）：`kw-select-all`（全选结果）、`kw-clear-selection`、已选 N 章、`[data-kw-skip-analyzed]`（默认勾选）、「将分析 M 章（跳过 K 章已分析/空章）」、`kw-analyze-selected`（运行中禁用）。
  - 结果行 `.kw-row[data-kw-index]`：行首复选 `[data-kw-select]`；序号/标题/状态徽标 `[data-kw-status]`（已分析/已分析·降级/未分析/失败/空章）；相关度数字 + 条（`data-bar-pct`）；命中次数、密度（次/千字）、正文覆盖率、命中不同词数、每词命中次数 tag、标题命中 tag；最多 3 条高亮片段（`<mark>`，高亮位置由后端 `highlights` 提供）；行内 `kw-analyze-one`「单独分析/重新分析/重试」（不自动总评）与说明。
  - 默认只显示前 50 章；`kw-expand-results` 展开全部/收起。
- **E/F 主题**：全部使用既有 CSS 变量，新增样式 `.kw-*` 见 `structures/app.css` 文档；窄屏 ≤760px 适配；无内联 `style`，分数条宽度在 `paint()` 中由 `data-bar-pct` 设置；片段高亮经过转义后拼接，不注入原始 HTML。

### 13.2 状态与数据流
- 状态集中在 `state.keyword`（`terms/input/excludeInput/minDistinct/limit/caseSensitive/advancedOpen/searchBusy/searchError/result/visibleCount/selected/skipAnalyzed/statuses/batch/notice/ai*`）；刷新页面后不保留（未新增数据文件）。
- 检索：`kwRunSearch()` → `POST /books/:id/keywords/search` → 保存结果（默认显示前 50）→ `refreshKeywordStatuses()` 分页读取 `GET /chapter-analyses?limit=500` 更新行状态/清理已选 → 重绘。
- AI 建议：`kwRunSuggest()` → `POST /books/:id/keywords/suggest {intent}` → 候选列表（全部默认勾选）→ 用户编辑/勾选 → `kwAddAiCandidates()` 合并到 chips。
- 勾选分析：`kwAnalyzeSelected()` 过滤默认跳过的 `done/skipped` 章节 → `POST /books/:id/chapters/analyze {indexes, override?:{map}}`（复用本次分析选项的 map 临时覆盖）→ `kw.batch` + `attachTask()`（SSE/轮询、取消）→ 完成不自动总评，`.kw-done-callout` 可「立即总评」`POST /summarize`（开始总评时清掉 callout）；完成后 `reloadData` + `refreshKeywordStatuses()`。
- 单章行内分析：复用 `analyzeOne(index)`；若有关键词结果，任务完成后同样刷新状态。
- 关键词/权重/高级选项变化会清空旧结果与勾选（避免显示过期结果）；`batch` 完成提示保留到下一次检索/开始其它分析或总评。

### 13.3 可访问性与键盘
- 输入/按钮/复选/下拉均有 `aria-label` 或关联标签；关键词输入与 AI 意图输入支持 Enter 提交，Esc 失焦；结果行复选有「选择第 N 章：标题」；进度条 `.kw-batch-run` 带 `aria-live="polite"`，完成提示 `role="status"`，错误 `role="alert"`。
- 片段 `<mark>` 仅高亮后端给出的区间；所有标题/词/理由/提示均 `esc()`。

### 13.4 截图
- 新增 `docs/screenshots/{light,dark}-book-keywords.png`（关键词 tab：chips、检索按钮、提示、结果摘要、分析栏、第一条结果与高亮片段）；由 `tests/ui/real-ui.mjs` 截图循环自动生成。

---

## 14. v0.2.1：总评失败/取消状态一致与设置页测试连接

### 14.1 单书页总评失败状态
- 状态字段：`state.startErrorAction`（`''|'analyze'|'summarize'`）区分“无法开始”的来源；`state.lastOutcome` 在任务结束时记录 `{status, error, mode}`（`mode` 取自 task.meta.mode）；`attachTask`/`startAnalysis`/`startSummarize`/`analyzeOne` 开始时清空/重置。
- 判定总评上下文：`startErrorAction==='summarize'`，或 `lastOutcome.mode==='summarize'`，或页面刷新后无 `lastOutcome` 且 `analysis.lastRun.mode==='summarize'` 且 status 为 `failed|cancelled`。总评失败卡 class `.guidance-card.summary-failed-card`，标题「总评失败（章节分析已保留）」；文案明确“已完成的 N 章逐章分析结果完整保留，**不需要重新分析章节**；失败的只是总评。可点「重试总评 / 立即总评」重试；若仍失败，请检查模型配置（设置 → 模型与思考 → 口味分析·汇总/总评）或稍后再试。”。
- 按钮语义：总评失败卡主按钮「重试总评」+ 次要「立即总评」，两者 `data-book-action="summarize"`；逐章/整本失败卡仍为「重试」(`analyze`) +「立即总评」。总评取消卡标题「总评已取消」+「立即总评」(`summarize`)；逐章/整本取消仍为「分析已取消」+「继续分析/重新分析」(`analyze`)；刷新后若 `lastRun=summarize·cancelled` 也显示总评取消卡。
- 头部上次运行 `.bh-run`：状态映射中文（完成/部分完成/已取消/失败/已中断）；mode `立即总评/逐章分析/整本分析`；失败时追加“· 原因：…（截 90 字）”。失败卡出现时不再残留“上次运行：逐章分析 · cancelled”。
- 书页头部状态 tag 仍随后端：旧档案存在时显示「已分析」，失败说明里给“已完成 N 章”；章节 tab 的进度条仍显示 `已完成 3/3 章`，旧档案在总评失败期间保留且 `profileStale` 不因失败误标。若 `analysis.lastRun` 为 `mode:'summarize' && status:'failed'` 且当前无运行任务，章节 tab 的 `.note-meta` 改为“上次总评失败：当前报告仍是基于 N 章的旧版本（有旧档案时），已完成的 N 章逐章分析检查点完整保留，不需要重新分析章节；点「立即总评」重试总评。”，不再显示“总评已是最新”；重试成功后恢复“总评已是最新”。
- Toast：总评失败“总评失败（章节分析已保留，可重试总评）：…”；总评取消“已取消总评（章节检查点会保留，可重新点「立即总评」）”。

### 14.2 设置页「测试连接」反馈
- 未改动通道卡片布局；`POST /channels/test` 的文本结果现在来自关闭思考（`reasoning_effort:none`）+ `max_tokens:64` 的确定性短测试，空内容/瞬时失败自动重试 1 次（约 +300ms），成功仍显示“文本连接成功（模型 · N ms）”，失败显示服务端错误信息（用户可重试）。
- 旧「模型 API」折叠区的测试按钮（`/models/test`）与通道卡片测试共用实现，同样行为。

### 14.3 E2E 与截图
- `tests/ui/real-ui.mjs` 总步数 38 → **39**；新增步骤「单书页 · 总评失败状态（v0.2.1）」：mock `chapterReduceTruncateCount=2` → 点 `.ch-summary-card [data-book-action="summarize"]` → 等 `.summary-failed-card` → 断言文案/头部「立即总评 · 失败 · 2 次调用」/旧档案与 3 章进度保留/`lastRun={mode:'summarize',status:'failed',taskId:latestTask.id,usage.calls:2,retries:1}`/`lastError.mode='summarize'`/章节调用不增加 → 截图 `book-summary-failed.png` → 点失败卡「重试总评」→ 总评成功（reduce +1、不重跑章节、`lastRun.status='completed'`、`lastError=null`）。
- 截图循环在设置页额外点击首个通道卡片「测试连接」并等待 `.channel-test-out .test-result.ok` → 新增 `{light,dark}-settings-channel-test.png`。
- 最终一轮（v0.2.1）：**39/39 步通过**，206.7s；截图循环 45 张 + 步骤内失败状态截图 1 张 = **46 张浏览器截图**；运行期 JS 异常 0 / console.error 0 / CSP 违规 0。`docs/screenshots/` 共 **57 张** = 46 张浏览器截图 + 5 张最终 exe 实测（同名更新）+ 6 张开发模式 Electron 窗口截图（旧图保留）。


## 15. v0.3.0：省 Token 选项、用量与费用卡、会话信息、省钱预设

### 15.1 单书页分析选项（public/js/pages/book.js）
- state 新增 `pricing`（GET /api/v1/pricing）与 `analysisSession`（GET /books/:id/analysis-session），`reloadData` 并行获取；轮询/任务完成后刷新估算与用量。
- 选项面板（头部「分析选项」）：
  - **分批发送**开关 `[data-an-batch-enabled]` + 每批最多章数 `[data-an-batch-chapters]`（1–10）+ 每批最多字数 `[data-an-batch-chars]`（3000–20000）；替换旧短章合并控件。保存后 PUT `analysis.batch`（嵌套部分更新，保留其它设置），切换开关不重置自定义上限。
  - **精简固定上下文** `[data-an-slim-context]`、**引文校验失败本地降级** `[data-an-lenient-quote]` 开关；与并发、本次 map/reduce 模型覆盖/思考档同面板（override 仅本次有效）。
  - 估算行 `[data-analysis-estimate]`：按上次运行均值（无则按字数启发式）给出剩余批次约 X 万 tokens；当前 map/reduce 解析为官方 DeepSeek flash 时附 ≈¥ 估算与高峰/空闲时段提示，否则只显示 tokens（不误导）。
- 书页头部按钮下新增 `[data-book-price-estimate]` 分析前估算 + 时段/价目提示（仅 eligible 显示费用）。
- 用量展示：`.bh-run` 文案改为「本次用量：<模式> · <状态> · N 次调用 · 本次用时…」+ `usageSummaryText`：输入 / 缓存命中 / 未命中 / 命中率 / 输出 / 其中推理 / 费用估算（eligible）或“非官方 DeepSeek flash 通道不估算费用”；附会话批次数、revision、滚动摘要（会话摘要截断显示）。旧用量/tokens/耗时/error details 展示保持。
- 失败/取消仍用总评失败卡/取消卡（不改语义），章节分析已保留信息清楚；新会话信息只在分析相关卡片/用量行展示。

### 15.2 设置页（public/js/pages/settings.js）
- 「分析与文笔」分区：默认分析方式、**分批发送**开关 + `#anBatchChapters` / `#anBatchChars` + 保存按钮（`data-set-action="analysis-save-batch"`）、逐章并发数、**精简固定上下文**与**引文校验失败本地降级**开关（`data-set-action="analysis-toggle" data-field="slimContext|lenientQuoteDegrade"`，与原 S1/S5 开关同处理器）、S1/S5 开关、AI 腔词表。
- 分区顶部/底部：**一键应用省钱推荐配置**（`data-set-action="apply-savings-preset"`）。点击先弹 confirmDialog 列出将改任务/档位与两开关，确认后一次 PUT：`taste.map/keywords.suggest/consistency/characters.extract/bible.update/persona.wrap/style.fit/chat.reply/art.scene → off`；`taste.reduce/taste.global → low`；`outline/chapter.write/chapter.revise` 不动；不改 channels/密钥/模型/fallback；`analysis.slimContext=true, lenientQuoteDegrade=true`。成功 notice + 重新渲染按钮状态。
- 版本兜底 0.3.0；页面标题/说明出现「分批发送」「精简固定上下文」「引文降级」「省钱预设」；控件沿用现有 input/switch/tag 样式与亮/暗主题，无内联样式、CSP 合规。

### 15.3 其它页面 / 写作端
- 写作端（创作台）无 UI 布局变化，但生成/编辑/一致性/对话请求的消息顺序改为稳定前缀+后置易变内容（见 creation/prompts.js 文档）；提示词成本降低而界面不变。
- 关键词/画图/报告等页面不变。

### 15.4 E2E 与截图
- `tests/ui/real-ui.mjs`：更新单书本次分析选项、选项默认值、估算行、map 请求 system 不含硬指标、user 滚动摘要+本批章节、用量行/会话 API、设置页分批部分更新/两开关/省钱预设确认+结果；旧短章合并步骤替换。E2E 结束时自动刷新 `docs/screenshots/` 对应亮/暗截图（见 README 截图清单）。
- 桌面 exe：`tests/ui/desktop-smoke.mjs` 设置页断言改为“分批发送”“精简固定上下文”；其余 9 步流程不变。

### 15.5 已知 UI 限制
- 估算为启发式/上次均值，不是承诺；非官方通道不显示金额；法定节假日按工作日计价（未内置日历）；命中率在无输入时为“—”；会话滚动摘要只是短记忆，不提供查看完整历史的专门面板（API 可取全文）。


## 16. v0.3.1：参考书与「我的作品」删除入口（卡片 + 侧栏 + 统一确认）

### 16.1 统一流程模块 public/js/deleteFlow.js
- `bookDeleteDialog(book)` / `projectDeleteDialog(project)`：确认框标题「删除这本书？」/「删除这部作品？」，正文含 `《书名》` + 级联删除清单 + 危险色「删除后不可恢复」；confirmText「删除书籍」/「删除作品」，cancelText「取消」，danger:true。
  - 书籍清单：原文件备份与章节正文（chapters.json）、章节独立纯文本（chapters/ 全部 txt 与索引）、口味档案/章节分析记录与检查点、口味例句与向量、分析会话。
  - 作品清单：全部章节正文与历史版本、大纲/故事圣经/人物图鉴、图片库与图片文件、对话记录/全自动连写状态与其它创作数据；注明参考书库不受影响。
- `deleteBookFlow(book)` / `deleteProjectFlow(project)`：确认 → 请求期间把页面中所有匹配该 id 的删除按钮（含卡片/侧栏/创作台）置 disabled + aria-busy + is-busy，防重复点击（重复调用返回 busy）；DELETE 成功 → emit `books:changed`/`works:changed`（列表、统计/筛选计数、侧栏同步刷新）+ success toast「已删除《书名》」/「已删除作品《书名》」；取消不发请求；失败不删数据。
- 错误提示：书籍 409 →「这本书正在分析中，请先取消分析再删除。」；作品 AUTO_WRITE_IN_PROGRESS → 先暂停/取消连写，PROJECT_BUSY/409 →「这部作品有正在运行的任务（如大纲生成），请等任务完成或取消后再删除。」；404 → 对应「已不存在，已刷新列表。」并 emit 刷新；其它展示后端明确中文错误或 errorText；见 docs/API.md §21。

### 16.2 入口与 DOM 变化
- 参考书库（#/library）：`bookCard` 改为 `article.book-card[data-book-card]` = `a.book-card-main`（封面/书名/作者/字数章数/摘要/底部「去分析/查看报告 →」仍为强调色主操作）+ 同级始终可见的 `button.card-delete[data-lib-action="delete-book"][data-delete-book]`（trash 图标 + 「删除」文字，含 title/aria-label；非 hover-only、可键盘聚焦）。书卡主体仍在链接内，删除按钮不再嵌套于 `<a>`。
- 我的作品（#/works）：`workCard` 改为 `article.work-card[data-work-card]` = `a.work-card-main`（封面/标题/标签/进度）+ `.work-foot` 时间 + `.work-foot-actions`（`a.book-link` 打开作品 → + `button.card-delete[data-works-action="delete-project"][data-delete-project]` trash + 「删除」）。
- 侧栏「我的参考书」「作品目录」：每项改为 `.side-row` 包裹原有 `a.side-item` + 同级小图标按钮 `button.icon-btn.sm.side-del[data-side-action="delete-book"|"delete-project"]`（trash SVG，26×26，opacity .6 低对比，hover/focus 危险色，title/aria-label「删除《书名》/删除作品《作品名》」）；按钮为链接兄弟节点，不触发导航；带 stop 语义由独立点击处理保证。点击后同样弹统一确认框；删除当前打开的书/作品成功后导航回 #/library / #/works，否则由 books:changed/works:changed 刷新侧栏与当前列表。
- 创作台（#/work/:id）：保留顶部「删除作品」按钮（danger-outline），但删除逻辑改调 `deleteProjectFlow(st.project)`；确认框/不可恢复提示/请求禁用/409 提示/成功 toast 与作品卡、侧栏完全一致；成功后 `stopAutoPolling()` 并回到 #/works。
- 无新增后端接口；CSS 仅追加 public/styles.app.css 的 v0.3.1 段（`.book-card-main/.work-card-main/.card-delete/.side-row/.side-del/.delete-confirm-*`），沿用亮/暗主题 `--danger/--danger-soft/--danger-border/--ink-3` token，无内联样式/CSP 合规。

### 16.3 可访问性与视觉
- 删除按钮始终渲染，不是 hover 才出现；键盘 Tab 可聚焦，focus-visible 危险色描边；书卡/作品卡主操作（去分析/查看报告、打开作品）仍为强调色，删除为低对比危险操作（12px 辅助按钮/侧栏小图标）；书卡删除按钮固定右上（≥ 二维码可点），作品卡删除在底部操作区。
- 确认框内使用 `.delete-confirm-list` 危险软背景列出不可恢复范围，失败 toast 会明确给出下一步（取消分析/停止连写/等待任务完成/刷新列表）。

### 16.4 测试与截图
- `tests/ui/real-ui.mjs` 新增「删除入口（v0.3.1）」步骤：书卡确认取消保留 → 分析中 409 提示（mock 延迟 map 4000ms）→ 取消分析后确认删除（卡/侧栏/统计/筛选同步、toast、API 404）→ 侧栏书删除；作品卡大纲任务 409 提示（mock 延迟大纲 4000ms）→ 任务结束后取消/确认删除 → 侧栏作品删除；创作台删除步骤确认文案改为「不可恢复」并验证成功 toast。截图循环新增 `{light,dark}-delete-confirm-book.png`、`{light,dark}-delete-confirm-work.png`，并刷新 `{light,dark}-library.png`、`{light,dark}-works.png`（显示删除按钮）。
- `tests/ui/desktop-smoke.mjs` 书库步骤断言卡片/侧栏删除入口存在、点击书卡改为 `.book-card .book-card-main`。
- 后端级联/409/404：`tests/delete-flow.test.mjs` 2 用例（见 structure/tests/delete-flow.test.mjs.md）。
- 已知限制：不提供批量删除/回收站；删除不可恢复（需确认）；若文件被其它程序占用，Windows 上会给出 500 明确错误，用户需关闭占用后重试；删除当前打开的书/作品从侧栏操作成功后会回到列表（其它页面无需特殊处理）。


## 17. v0.3.2：单书页「准备中…」即时反馈（大书点击无反应修复的前端部分）

- 背景：536 章书旧版点击开始分析/立即总评时，后端预检耗时数十秒导致 POST 不返回，页面没有任何状态变化；前端本轮在 POST 发出前即进入准备态。
- state/控制：`preparing: null|'analyze'|'summarize'`、`prepareSlow:false`、`prepareTimer`（ctx.onCleanup 清理）；`beginPrepare(kind)` 在调用 api.post 前同步设置并 `paint()`，2 秒后若仍在准备则置 `prepareSlow=true` 重绘；`endPrepare()` 在 `finally` 清理并重绘（POST 返回 attachTask 或失败后恢复）。
- 视觉/交互：所有 `data-book-action="analyze"`/`"summarize"` 按钮在准备期间 disabled（防重复点击/防并发启动）；被点击的动作按钮显示 `<span class="spinner sm">` + 「准备中…」；头部 `.bh-actions` / 报告 tab 显示 `[data-book-preparing]` 的 `.prepare-callout`（spinner +「正在准备分析/总评… 请稍候」；>2s 追加「大书首次读取需要一点时间，请稍候」）。样式在 `public/styles.app.css` v0.3.2 段，沿用 accent 主题 token（亮/暗适配、CSP 合规、无内联样式）。
- 行为不变：`startAnalysis` 的重新开始确认、本次 override、重置 details、409 接管/ANALYSIS_NOTHING_TO_DO/错误卡、toast；`startSummarize` 的 override/409/错误卡/toast；估算/会话/进度卡/取消/轮询等原有逻辑保留。
- 验证：E2E 500 章大书步骤（见 docs/DEVELOPMENT.md §23、structure/tests/ui/real-ui.mjs.md）；真实 536 章副本 POST analyze 38ms / summarize 20ms 后立即进入进度。


---

## 18. v0.4.0：口味分析增强前端（原地编辑、反馈、版本、章节编辑/忽略、导入评分、问卷、对比、导出卡片）

- **书页头部（`public/js/pages/book.js`）**：`.bh-rating[data-book-rating]` 五星（`rate-book` data-star=1..5/0；点击即 PATCH，成功后 reloadData）、`edit-user-note` 弹窗（星+`#userNoteInput`≤1000 → PATCH `{userRating,userNote}`）、`.bh-note` 显示我的说明。E/F 主题沿用现有 `--warn` 等 token。
- **口味报告卡片**：`dimCard(layer, items, {feedback})` 为每条要点（style/structure/content/avoids/plot_type_profiles）输出编辑/删除小图标与「准/不准」按钮；新增「偏好情节类型」dim-card（现在固定 5 张：文风/结构/内容/雷点/偏好情节类型）；雷点 chips 带 ×（`avoid-chip-delete`，确认后按 type 删除）；`styleScores` 每行与 `povStyles` 每项带编辑/删除；总体画像右上角编辑按钮（`profile-edit-item` layer=overall）。原地编辑用 `openProfileItemEditor` 小弹窗（按层不同字段；引文按「文本 | 出处」多行文本编辑；保存只 PUT 该层完整数组，未改条目原样回传以保留引文），删除确认后 PUT 过滤后的数组。
- **反馈**：`feedback` 按钮（data-target/label/verdict）点击 upsert/取消 → PUT `{feedback:[…]}`；仅反馈不标「已手动修改」；报告顶部 `report-tools` 提示「已记录 N 条不准反馈」。
- **历史版本**：`report-tools` 的「历史版本」按钮 → `openVersionsModal()`（`.modal-versions`）：列表（时间/原因/手动修改/基于章数/overall 摘要）→ 预览（总体画像 + 各层条目数与当前对比表 `.ver-table`）→ 恢复使用**弹窗内联确认**（`.ver-confirm[data-ver-confirm]` + `[data-ver-action="confirm-restore"]`，不再嵌套 confirmDialog 以免替换当前弹窗）→ 恢复后重载列表并显示「恢复前自动备份」。
- **章节分析 tab**：行内 `toggle-ignored`（忽略/恢复，忽略时禁用分析按钮）、已忽略/已手动修改徽标、筛选项「已忽略」、进度标签含「已忽略」；详情顶部「编辑本章分析」（`edit-chapter-analysis` → `openChapterAnalysisEditor` `.modal-chapter-edit`：summary/sceneType 下拉/plotPoints/characters/plotTypes/cautions 每行一条、style/structure 每行 `方面 | 观察`、quotes 每行 `标签 | 引文`、anchor；保存 PUT 章节编辑接口后关闭、toast、reloadData）；忽略章节详情显示提示横幅。
- **关键词找情节**：`ignored` 结果显示「已忽略 · 不参与分析」徽标、勾选框禁用、单章分析禁用；`kwTargets` 排除；全选只选未忽略结果。
- **导入弹窗（`importModal.js`）**：解析成功面板新增 `.import-rating`（5 星按钮 `data-import-star`、`#importNote` 我的说明≤1000 字、「完成并保存」`save-rating` / 「跳过」`finish` / 「查看书籍」/「继续导入」）；保存 PATCH 后 emit `books:changed` 并关闭；跳过不写；失败面板内提示。导入结果卡样式在 CSS v0.4.0 段。
- **参考书库（`library.js`）**：书卡 `.book-rating[data-book-rating]`（★★★★☆）与 `.book-note`（我的说明前 80 字，title 全文）。
- **我的口味（`taste.js` + `questionnaire.js`）**：顶部问卷卡（有临时画像 `data-questionnaire-profile`：徽标/摘要/标签/来源与重做次数/「重新做问卷」；无则 `data-questionnaire-entry` 入口 + 空态按钮）；`openQuestionnaire()` 弹出 `.modal-questionnaire`（通用渲染，题目来自后端；选项 `hint` 小字；草稿 localStorage；清空/跳过/提交；多选上限、必答校验、提交中状态）；提交 POST 后 `loadView(false)` 显示临时画像。`compareSectionHtml()`：≥2 本已分析真实书时自动选前 2 本并 GET `/taste/compare?ids=`，渲染每书卡（评分/我的说明/总体画像）、文风评分对比表（差异分差）、集合共同点/差异、时间线 `.timeline[data-taste-timeline]`（.tl-item）。`.export-card[data-taste-export]`：风格下拉 `[data-taste-export-theme]`（E 亮色 / F 暗色）+ 导出 Markdown / HTML 按钮 → Blob 下载 `我的口味卡片.md` / `我的口味卡片.html`（HTML 自包含内联 CSS、@media print、E/F 配色；来源标注问卷/书籍；含来源书与评分、平均文风评分）。
- **样式（`styles.app.css` v0.4.0 段）**：`.dim-point/.item-actions/.icon-btn.danger-ic`、`.chip-del/.chip-x`、`.fb-btns/.fb-btn(.on.up/.down)`、`.rating-stars/.star-btn(.on)`、`.bh-rating/.bh-note`、`.ver-*`、`.ce-grid/.field-row`、`.import-rating`、`.q-card/.export-card/.cmp-*/.timeline/.tl-*`、`.modal-questionnaire/.q-*`（含 `.q-opt-hint`）。全部使用主题变量，无内联样式（CSP 合规）。
- **截图**：E2E 新增 `{light,dark}-import-rating.png`、`{light,dark}-report-inline-edit.png`、`{light,dark}-avoid-chip-delete.png`、`{light,dark}-profile-versions.png`、`{light,dark}-chapter-edit-modal.png`、`{light}-chapter-ignored.png`、`{light,dark}-taste-compare.png`、`{light,dark}-questionnaire-modal.png`、`{light,dark}-taste-questionnaire.png`；既有亮/暗基础页截图重拍包含新 UI。



---

## 19. v0.4.1：导入参考书弹窗内嵌「口味问卷（选填）」，随「完成并保存」一并保存

> 背景：用户预期是「口味问卷」加在导入参考书界面中一并保存；本版本不做侧栏/我的口味页新增入口（W28 作废），我的口味页现有问卷入口与弹窗行为保持不变。

### 19.1 复用层（`public/js/questionnaire.js`）
- 抽出并导出（导入弹窗与我的口味弹窗共用，DTO 级复用、无重复逻辑）：
  - `questionnaireItemsHtml(questions, answers, {startIndex})`：渲染题目 HTML（`section.q-item[data-q-item]`、`[data-q-opt]`、`[data-q-scale]`、`[data-q-text]`、`[data-q-count]`；选项 `hint` 小字；`exclusive` 互斥项在已选互斥项/达上限时禁用）。
  - `normalizeAnswers(questions, rawAnswers)`：过滤未知题/无效选项；multi 去重、按选项顺序排序、截断到 `maxSelect`、`exclusive` 独占；single/scale/text 校验与截断；空答案省略。
  - `collectAnswers(questions, answers)`：按题目顺序输出已作答 payload（空答案省略）。
  - `validateAnswers(questions, answers)`：通用必答校验（`required` 为真的题缺失才报错；文心 10 题全部可选，保留通用能力）。
  - `applyQuestionnaireInput(ev, questions, answers)` / `applyQuestionnaireChange(ev, questions, answers)` / `syncQuestionnaireDom(root, questions, answers)`：range/text 输入、选项勾选（含 maxSelect 回退与提示、exclusive）、DOM 选中/禁用/计数同步。
  - `loadQuestionnaireDraft() / saveQuestionnaireDraft(answers) / clearQuestionnaireDraft()`：沿用既有 localStorage 键 `deepfin.questionnaireDraft.v1`；无 `localStorage` 环境静默降级。
- `openQuestionnaireModal` 改为调用上述导出，行为不变（仍为独立弹窗、标题/跳过/清空/提交/草稿/必答校验、成功后清草稿）；我的口味页调用未改。
- 草稿草稿键未变（按定案「沿用现有草稿逻辑，不要求新草稿键」）。

### 19.2 导入弹窗内嵌问卷（`public/js/importModal.js`）
- **位置**：idle（选文件）状态在 dropzone 下方；done（导入成功）状态在评分/说明 `.import-rating` 之后、操作按钮之前；两者使用同一份 `qSectionHtml()` 与同一 `state.q`。`needPlugin` 状态不显示问卷区。
- **折叠/展开**：默认折叠，仅一行标题「口味问卷（选填）」+ 说明（10 题约 2 分钟、可跳过；会随「完成并保存」一起保存，用来生成临时口味画像）+ 按钮 `data-import-action="q-toggle"`（未答过「填写口味问卷」；已有已保存答案「修改问卷答案」；展开后「收起问卷」）。展开后原地渲染 10 题（`.import-q-panel` / `.import-q-body`，弹窗 body 自身滚动、无嵌套滚动弹窗），展开时 `scrollIntoView` 到问卷区；可收起。已保存答案预填并标「已填写，可修改」。
- **数据加载**：打开弹窗时并行 `GET /api/v1/taste/questionnaire`（`loadQuestionnaire()`）：成功 → `saved=normalizeAnswers(answers)`，`answers = saved 非空 ? saved : normalizeAnswers(草稿)`，`touched = 无已保存答案且草稿非空`；失败 → 显示错误 + 「重试」（`q-retry`），不阻塞文件上传/导入。加载/重试/回填只更新 `[data-import-q-slot]`（`refreshQSection()`），不重绘 dropzone，避免打断文件选择。
- **状态保留**：答案保存在 `state.q.answers`；点星/切换状态/导入成功触发 `paint()` 后按 state 重新渲染，答案与展开状态不丢；`setResultBook` 保留同一个 `state.q`。
- **保存语义（done 状态「完成并保存」`save-rating`）**：
  1) `validateAnswers` 先校验必答（有 required 未答 → 展开问卷、提示并滚动定位，不提交）；
  2) `collected = collectAnswers(...)`；`dirty = q.loaded && !q.error && q.touched && JSON.stringify(collected) !== JSON.stringify(q.saved)`（用户没碰问卷/改回原样 → 不发问卷请求，避免重复调模型）；
  3) 并行：`PATCH /books/:id {userRating, userNote}`；`dirty` 时：答案非空 → `POST /taste/questionnaire {answers: collected}`；原本已保存的答案被全部清空 → `DELETE /taste/questionnaire`；
  4) 保存中按钮禁用 + spinner：问卷提交时显示「正在生成临时口味画像…」，仅评分/说明时「保存中…」；问卷区显示 `[data-import-q-status]`（清空时「正在清空口味问卷…」）；防重复点击；
  5) 部分失败：保留弹窗、显示错误（`state.error`），并写回已成功一侧的本地状态（PATCH 成功 → result/rating/note；问卷成功 → `q.answers/q.saved/q.touched=false` 并清草稿），重试时只重发失败侧（避免重复模型调用）；
  6) 全部成功：`emit('books:changed')` + `emit('taste:changed', {questionnaire, fallback})`、关闭弹窗、toast：保存了问卷 → 「已保存评分、说明和口味问卷」（`fallback` 时追加「（未配置模型，已用本地模板生成临时画像）」）；否则「已保存评分与说明」。保存问卷成功时清草稿。
- **其它**：「跳过」（`finish`）/关闭不写评分、说明、问卷；「再次导入」（`again`）重置 `state`（含新 `q`，`touched=false`）并重新 `loadQuestionnaire()`（按服务端已保存答案/草稿重新预填）；「查看书籍」不变。问卷答案与题目校验全部复用 `public/js/questionnaire.js`，无复制实现。

### 19.3 样式（`public/styles.app.css` v0.4.1 段）
- 题目条目样式选择器扩展为 `.modal-questionnaire .q-item, .import-q-body .q-item`，复用既有题目/选项/滑块/计数样式；新增 `.import-q`（左对齐卡片）、`.import-q-head/.import-q-title`、`.import-q-panel`（虚线上分隔）、`.import-q-msg/.import-q-status`、`.import-q-body .q-item` 间距；≤640px 折叠头纵排。全部使用 E/F 主题变量、无内联样式（CSP 合规）。

### 19.4 测试与截图
- 单测：`tests/v040-taste-enhance.test.mjs` 新增「v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限」（用例数 7→8；总测试 148）。
- 浏览器 E2E `tests/ui/real-ui.mjs` 新增步骤「v0.4.1 导入弹窗内嵌口味问卷…」（共 45 步）：清空问卷 → 打开导入弹窗（折叠态文案/按钮）→ 展开 10 题 → 答 Q1/Q2/Q3/Q5（断言草稿）→ 导入 TXT 进入 done（答案/展开保留）→ 点星触发 paint 后答案仍保留 → 填写说明 → 点击「完成并保存」→ 断言 toast、书籍 `userRating/userNote/补充说明系统块`、`GET /taste/questionnaire` answers 一致且 `profile/summary` 存在（mock 模型 `fallback=false`，`historyCount` 递增）、草稿清除 → 我的口味页显示临时画像 → 再次打开导入弹窗显示「修改问卷答案」+「已填写，可修改」且已保存答案预填 → 取消关闭。
- 截图：新增 `{light,dark}-import-questionnaire-collapsed.png`、`{light,dark}-import-questionnaire-expanded.png`、`light-import-questionnaire-done.png`，重拍 `{light,dark}-taste-questionnaire.png`；`docs/screenshots/` 共 83 张 PNG（亮/暗基础页截图同时重拍）。
- JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）；E2E 全部使用 mock LLM，真实模型调用 0。


---

## 20. v0.4.2：关闭提示框、默认窗口 1100×720 与 1100×720 自适应修复

> 本轮约束：用户正在使用知鱼分析书——测试/E2E/桌面自测使用隔离数据副本与独立端口，不杀任何用户进程、不用 8787 端口跑测试、不动 `dist\data` 与 `dist\.deepfin-runtime`；打包输出先到 `tests\.tmp\build-v042\dist`，桌面自测通过后再复制到 `dist\`。

### 20.1 Electron 关闭提示框（应用内样式化弹窗）
- **主进程拦截**（`electron/main.cjs` + 纯逻辑 `electron/closeFlow.cjs`）：
  - `mainWindow.on('close', e => { if (allowClose) return; e.preventDefault(); requestClose(mainWindow); })`：标题栏 ×（`window:close` → `win.close()`）、Alt+F4、系统关闭与渲染层 `window.close()` 统一走此路径；最小化按钮仍直接最小化。
  - `requestClose`：用 `backend.services.tasks.list({limit:200})` → `collectActiveTasks` 只保留非终态 `queued/running`（分析、总评、整本分析、口味归纳、大纲生成、自动连写等所有任务类型）；整理为 `{title, tasks:[{label,title,status,progress}], hiddenCount}`；弹窗已开时忽略重复触发；窗口最小化时先恢复/显示/聚焦。
  - 渲染层回传：`ipcMain.on('close:respond')` 仅接受当前待处理窗口且 `mode==='renderer'` 的回传；`nextCloseAction`：minimize → `win.minimize()`（后端/任务继续）；cancel → 留在应用；首次提示且存在活跃任务时选 close → stage 变 `confirm` 重新发 `close:request`；confirm 阶段选 close 或无活跃任务选 close → `approveAndClose`（`allowClose=true` 后 `win.close()` → window-all-closed → app.quit → before-quit 优雅关闭后端并释放端口）。
  - **双保险回退**：渲染层 1.5s 未应答 / webContents 已销毁或崩溃 → `dialog.showMessageBox` 原生对话框（先 prompt，必要时再 confirm；按钮/默认/取消由 `buildClosePrompt` 生成，列出任务名与状态）；原生流程最小化/取消后向渲染层发 `close:dismiss` 收起残留弹窗（preload 暴露 `onCloseDismiss`）。
  - 防递归：`before-quit` 首次进入时设 `allowClose=true` 并清理待处理提示；启动失败路径的 `app.quit()` 无窗口、不拦截；窗口 `closed` 清理状态。
- **preload 白名单**（`electron/preload.cjs`）：`onCloseRequest(cb) -> unsubscribe`、`respondClose({choice})`（choice 仅 `minimize|close|cancel`）、`onCloseDismiss(cb)`；仍 contextIsolation+sandbox，不暴露 ipcRenderer/Node。
- **渲染层**（`public/js/closeDialog.js`，由 `app.js initDesktopShell()` 初始化）：独立 `#closeDialogRoot`，不占用 `ui.js` 的单模态栈（用户已打开的导入/编辑弹窗不被替换）。弹窗结构 `.cd-overlay > .cd-box[role=alertdialog][aria-modal=true]`：
  - 首次提示：标题「关闭知鱼 DeepFin？」，说明当前是否有进行中任务；有任务时显示「还有 N 个任务正在进行：」+ 任务列表（最多 6 行 + 另有 N 个）；按钮「最小化到任务栏」（默认聚焦）/「关闭应用」/「取消」。
  - 二次确认：标题「还有 N 个任务正在进行」，说明关闭会中断这些任务、已完成进度会保留；按钮「仍要关闭」（danger）/「最小化到任务栏」/「取消」。
  - Esc、点遮罩、取消按钮均视为取消；Tab 焦点限制在弹窗按钮内；选择后防连点；字体 13–19px（正常大小，不缩小）。
- **样式**（`public/styles.app.css` v0.4.2 段 `.cd-*`）：主题变量、`z-index:400`、`width:min(540px,100%)`、`max-height:calc(100vh - 40px)` 内滚、≤520px 按钮换行放大；CSP 合规无内联样式。

### 20.2 默认窗口 1100×720
- `DEFAULT_WINDOW={width:1100,height:720,minWidth:1100,minHeight:720}`；`createWindow()` 读取 `screen.getPrimaryDisplay().workArea`（缺失时回退 workAreaSize），`fitWindowBounds(workArea, DEFAULT_WINDOW)` 夹取到工作区并居中（保留 workArea.x/y 偏移）；小屏时 min 尺寸同步收敛到实际宽高。
- 无窗口 bounds 持久化：`desktop-runtime.json` 只写 url/port/dataDir/themePreference 等运行信息，不保存/恢复窗口位置大小；每次启动都用默认 1100×720（居中）。
- main.cjs 顶部注释、`structure/electron/main.cjs.md`、`docs/DESKTOP.md §19` 已同步。

### 20.3 1100×720 自适应修复（不缩放、不降字号）
- 原则：禁止 `zoom` / `transform:scale()` / `-webkit-text-size-adjust` / 整体 rem/em 缩放；不改任何既有字号；只调列宽、换行、间距（`clamp` 仅用于间距未用于字号）。
- **单书页头部**（`.report-page` 容器查询，`container-type:inline-size; container-name:bookpage`）：
  - 宽屏（容器 > 900px，如 1440 下内容 1136px）：保持「封面 72×96 + 信息 + 右侧操作」三栏 grid；封面 `flex:none; aspect-ratio:3/4`，不再被压缩；`.bh-actions` `max-width:360px` 右对齐列。
  - 窄内容（≤900px，如 1100 下 .report-page 内容宽 796px）：头部变两列，`.bh-actions` 跨整行（`grid-column:1/-1`）移到信息下方、横向 wrap、左对齐、顶部虚线分隔；`.bh-title` 自然占据信息列宽（实测 672px、1 行），永不竖排；`.bh-rating/.bh-note/.bh-run/.bh-meta/.bh-time` 全部可换行；分析方式 select 与 4 个按钮在操作区换行且不溢出。
  - 同时 `.report-grid` 在容器 ≤900px 变单列、`.report-side` 纵排；章节详情网格 `.ch-dgrid` minmax(240px,1fr)。
- **全局走查修复**：`.page-head/.page-actions/.book-foot/.book-card .book-top/.studio-tabs` 允许换行；书卡/作品标题 `overflow-wrap:anywhere`；对比书卡 auto-fit minmax(200px,1fr)；设置页关于区 `.about-row` 顶部对齐、`.v` 与内部 `.tiny` 允许换行（原来 `white-space:nowrap` 会把数据目录长文本撑出容器）；`.report-tools/.ch-toolbar/.art-gallery-tools` 子项 `min-width:0`。
- **1100×720 实测**（E2E 新步骤）：书库、导入弹窗（含展开口味问卷 10 题）、单书页报告/章节/关键词、编辑档案弹窗、我的口味、设置、作品页均无横向溢出（documentElement/#main/#view scrollWidth-clientWidth ≤1 且无元素越出视口）；创作台、画图工坊同步骤亦通过溢出探针。
- **字号对比（1440 → 1100，computed）**：body 14→14、`.bh-title` 23→23、主按钮 `.btn.lg` 13.5→13.5、`.book-tab` 14→14、侧栏 `.nav-item` 14→14、`.bh-meta` 12.5→12.5、导入问卷 `.q-option` 13；页面内无任何 `zoom/scale` 适配。
- **1440×900 回归**：单书页操作区回到信息右侧（三栏）、标题宽度与改动前一致（622px，差异 ≤8px）、封面 72×96。

### 20.4 测试与截图（v0.4.2）
- 单元：新增 `tests/close-flow.test.mjs` 5 用例（活跃任务收集/文案/确认分支/窗口夹取居中/接线静态断言）；`tests/v040-taste-enhance.test.mjs` 8 用例不变；`tests/api.test.mjs`、`tests/projects-api.test.mjs` 版本断言升 0.4.2（含 UA 正则）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**46/46 步通过**（336.1s；84 张截图），新增步骤「v0.4.2 1100×720 自适应」（亮/暗共 10 张新截图：`{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`），JS/CSP 违规 0、非预期 console.error 0（2 条预期内 401/409）。
- 桌面 exe `tests/ui/desktop-smoke.mjs`：`connectToApp` 不再覆盖视口为 1440×900，验证真实默认窗口 1100×720；第 10 步为关闭提示框（× → 弹窗 → 取消留下 → 最小化到任务栏后进程/后端仍在 → 关闭应用退出码 0 与端口释放）；新增截图 `desktop-exe-close-dialog.png`。


### 20.5 v0.4.2 合并收尾：桌面原生保存管线（修复「保存没权限」）
- **根因**：Low 完整性（受限权限）实例受 Windows no-write-up 限制，Chromium Blob「另存为」无法写 Desktop/Documents 等 Medium 目录。改为桌面端所有导出/下载走 Electron 主进程原生保存对话框 + 直接写文件；权限失败自动改存 `<dataDir>/exports` 并应用内提示完整路径。
- **模型层**：`electron/saveFlow.cjs`（纯逻辑）——`sanitizeFileName`（basename、非法字符、保留名 CON/NUL 等、≤180 保留扩展名）、`sanitizeFilters`（最多 8 组/8 扩展名、去重、白名单字符）、`toBuffer`（ArrayBuffer/TypedArray、≤200MB）、`isWritableDir`（写临时探针文件再删）、`pickDefaultDir`（桌面→下载→文档→exports）、`uniqueFileName`（` (2)` 编号）、`writeExportFile`（直接写 / EACCES|EPERM|EROFS|EBUSY|EISDIR 回退 exports 并保留 originalPath / 其它中文错误）、`friendlyWriteError`。
- **主进程/预加载**：`main.cjs` 新增 `ipcMain.handle('file:save')`：仅主窗口请求；默认目录真实可写探测；`dialog.showSaveDialog({title:'保存文件',defaultPath,filters})`（取消返回 `{saved:false,canceled:true}`）；写入成功/回退返回 `{saved:true,path,fallback,originalPath}`；失败 `{saved:false,error}`；启动日志记录路径/字节数（不含内容/密钥）；环境变量 `DEEPFIN_SAVE_DIR` 仅自动化测试用（跳过原生对话框，直接写该目录并走同一写入/回退逻辑，不对渲染层暴露任意路径）。`preload.cjs` 仅新增受控 `saveFile({suggestedName,filters,data})` → `ipcRenderer.invoke('file:save')`（data 为 ArrayBuffer/TypedArray）。
- **渲染层**：`public/js/download.js` 新增 `saveBlob(blobOrArrayBuffer, filename, {filters})`：桌面桥存在时转 ArrayBuffer 调 `saveFile`——成功 toast「已保存：<文件名>」；取消静默；失败抛中文错误（调用方 toast）；`fallback:true` 弹应用内模态 `.modal-save-fallback`：「文件已改存到应用数据目录」+ 说明「所选位置没有写入权限（应用当前以受限权限运行，可能由自动化/受限方式启动），文件已改存到：」+ 可选中完整路径块 `.save-fallback-path` + 「复制路径」（`copyText` 后 toast）+「知道了」（`closeModal`）。浏览器模式保持 `URL.createObjectURL`+`<a download>` 原逻辑，返回 `{desktop:false}`，调用方保留原「已开始下载」/「已导出口味卡片」toast。`downloadWithAuth` fetch 后调用 `saveBlob`（保留 Authorization、Content-Disposition 中文名、401 事件、HTTP 错误）。`filtersForName` 按扩展名生成 filters。
- **入口覆盖**：`pages/taste.js` `downloadText`（我的口味卡片 .md/.html）改走 `saveBlob`（`exportCard` async + 错误 toast）；`pages/work.js`（作品 TXT/MD/MD-ZIP/EPUB3 + 单章 TXT）与 `pages/art.js`（图片下载）经 `downloadWithAuth` 自动生效，桌面端不再重复 toast。全项目仅 `download.js` 保留 `createObjectURL` / `a.click()`。
- **样式**：`.modal-save-fallback` 的 `.save-fallback-note`(13.5px)/`.save-fallback-path`(13px 等宽、`user-select:all`、可换行、最大高 160px 内滚)/`.save-fallback-filename`(12px)；E/F 主题变量、CSP 合规。
- **测试**：`tests/save-flow.test.mjs` 6 用例（文件名/filters/toBuffer/可写探测顺序/重名/直接写入+真实只读文件 EPERM 回退 exports 含 (2)/ENOSPC 中文错误/接线静态断言）；desktop-smoke 第 9 步用 `DEEPFIN_SAVE_DIR=<副本>/save-out`：导出我的口味卡片 Markdown 断言 toast「已保存：我的口味卡片.md」+ 文件开头「# 我的口味卡片」；将 `我的口味卡片.html` 设为只读触发 EPERM → 自动改存 `data/exports/我的口味卡片.html`，断言弹窗路径/文案/按钮/路径字号 13px、截图 `desktop-exe-save-fallback.png`、点复制路径与知道了关闭。

### 20.6 v0.4.2 合并收尾：计划章数无上限（>1 的整数）与大纲上限放宽
- `public/js/workModal.js`：`#wmPlanned` `min="2"`、无 `max`、标签「大于 1 的整数，不设上限」；校验 `Number.isInteger && >= 2`，错误「计划章数必须是大于 1 的整数。」；默认仍 12。
- `src/creation/projectService.js`：`_validateFields(fields,{validatePlanned=true})`——plannedChapters 必须整数且 ≥2、无上限，默认 12；`update()` 仅在 patch 携带 `plannedChapters` 时校验，未携带保留旧值（旧数据 1 或 >100 可读取、可改其它字段）；一旦提交必须 ≥2。
- `src/creation/validate.js` `sanitizeOutline(raw,{chapterLength,maxVolumes=Infinity,maxChapters=Infinity})` 默认不截断；`outlineService.generateOutline` 按 `maxChapters=Math.max(100, plannedChapters)`、`maxVolumes=Math.max(20,maxChapters)` 传入；`updateOutline` 动态 `maxChapters=Math.max(100, plannedChapters, 既有大纲章节数)`、`maxVolumes=Math.max(20,maxChapters, 既有卷数)`，超限 400 文案「最多 N 卷」「总章节数不能超过 N」。
- `public/js/pages/work.js` 大纲编辑弹窗：同样动态上限；文案「每卷至少 1 章；上限随计划章数放宽（最多 N 卷 / M 章）」；`add-volume`/`add-chapter` 防超限；保存校验用动态上限。超过 100 章/20 卷（如计划 250 章）可正常保存回读；不专门做超大编辑器性能优化。
- `docs/API.md`：`POST /projects` `plannedChapters(大于 1 的整数,不设上限,默认12)`；`PATCH /projects/:id` 说明旧值兼容；`PUT /projects/:id/outline` 上限随 plannedChapters 动态放宽的公式。
- **测试**：`tests/planned-chapters.test.mjs` 4 用例（0/1/2.5/字符串/null 等 400；2/12/250/100000 创建回读；PATCH 1 400 / 300 成功；旧数据 1 读取与更新其它字段保留；sanitizeOutline 默认接受 120 章/25 卷且显式上限可截断；PUT outline 250 章作品保存 25 卷/120 章并回读一致，260 卷/101 卷超限 400）；`tests/projects-api.test.mjs` 既有 plannedChapters:1 改 2；E2E 新建作品步骤断言 min=2/无 max/默认 12/标签文案与填 1 报错。
- **最终验证（v0.4.2 合并收尾）**：`npm test` **163/163 通过**（100.3s；148 旧 + 5 close-flow + 6 save-flow + 4 planned-chapters）；浏览器 E2E **46/46 步通过**（305.6s；84 次截图/82 个浏览器 PNG）；desktop-smoke 结果见 `docs/DESKTOP.md §19`。

---

## §21 v0.5.0：UI 放松 + 入口化（三处）/ 抽屉 / 参考章节多选 / 连写新选项 / 去 AI 味展示点

### 通用浮层抽屉
- 三处页面共用样式：`.app-drawer-overlay`（fixed 遮罩，z-index 90；桌面壳 top 38px）、`.app-drawer`（fixed 右侧、宽 380px、窄窗口 `max-width: calc(100vw - 48px)`、z-index 93）、`.app-drawer-head/.app-drawer-title/.app-drawer-close/.app-drawer-body`；创作台的 `.studio-drawer-overlay/.studio-drawer` 改为工作区内 `.studio-workspace` 的 absolute 浮层（z-index 40/41），不盖顶部工具条，不挤压中间。
- 开合：点入口展开；再点同一入口 / × / 遮罩 / Esc 收起；同时只开一个（`st.drawer` 单值）；默认全部收起；入口 `aria-expanded` + `aria-controls`；打开后焦点到抽屉关闭按钮，关闭后回到原入口；Esc 由各页 keydown 处理；遮罩/关闭按钮均带 `data-*-action` 可点。
- 入口按钮（画图工坊 `.art-drawer-toggle`、单书页 `.book-info-toggle`）z-index 高于遮罩（书页头部/画图摘要条 `position:relative; z-index:92`），画图与书页在抽屉打开时仍可点同一入口收起；抽屉本体内可滚动、`scrollbar-gutter: stable`。

### 创作台 `public/js/pages/work.js`
- 顶部（`#studioTop`）：返回 / 作品名 / 状态标签（模式、节奏、同人来源书）/ 导出 / 删除作品；原写作模式+创作节奏分段与说明移入「作品设置」抽屉（`settingsPanelHtml()`：模式/节奏分段 + 说明 + 题材/每章字数/计划章数/视角摘要）。
- 结构：`paintShell()` → `#studioTop` + `#studioDrawerBar`（`.studio-toolbar`）+ `.studio-workspace`（`#studioCenter` + `#studioDrawer`）；`renderLeft()`/`renderRight()` 改为重绘入口栏+抽屉的包装；新增 `chaptersPanelHtml() / settingsPanelHtml() / renderDrawerBar() / renderDrawer() / setDrawer(k,{focus}) / renderRightBody()`（按 `st.drawer` 分发）；状态 `st.drawer: null|'chapters'|'characters'|'outline'|'bible'|'settings'`，移除 `rightTab/chaptersCollapsed`。
- 入口栏 5 项：章节（数量）/ 人物（数量）/ 大纲（待确认圆点）/ 故事圣经 / 作品设置；> `data-studio-action="drawer" data-drawer="..."`。点击章节行 → `openChapter()` 自动清空 `st.drawer` 后打开阅读/写作视图；`generateOutline()` 完成自动切到 `st.drawer='outline'`。
- 全自动连写卡（`autoBannerHtml`，中间更宽松）：`st.autoLimitMode`（all|current|custom）、`st.autoCustomN`（localStorage `deepfin.autowrite.customN`，默认 5）、`st.autoAfter`（pause|cancel）。开始前分段「本次连写」「写完后」+ 自定义 N 输入 `#autoCustomN` + 按钮文案 `data-auto-start-label`；开始 POST `{limit, after}`。运行中显示本批/本次计数、剩余、进度；`auto-stop-after`（pause/cancel/空=撤销）调 `POST .../stop-after-chapter` 并显示待生效 tag 与撤销；「立即取消连写（中断当前生成）」保留 `auto-cancel`。轮询 key 含 currentChapterId/paused/cancelling/batchWritten/stopReason/afterChapterAction；结束 toast 区分 limit-cancel/after-chapter-cancel/user-cancel/完成。
- 故事圣经人物卡新增字段：口癖（`speechTics`）、口吻对话示范（`speechExamples` textarea 每行一句最多 3 句）、禁用腔调（`speechAvoid`）；`onInput` 对 speechExamples 按行切数组；人物详情弹窗显示「口吻设定」（口癖/口吻示范/禁用腔调）。所有字段单列纵向 `.bfield`；大纲摘要 `.outline-fields` 单列。

### 画图工坊 `public/js/pages/art.js`
- 页头下新增 `.art-summary-bar`（当前配置摘要：模式/人物或自由创作/参考几章或仅大纲/画风/画幅/每次 1 张 + 「生成设置」入口）；中间 `.art-layout.art-layout-single` = `#artResultPanel`（`.art-result-topbar` 含「开始画图」「重画」+ 说明「每次只生成一张、只调用一次图像模型」+ `resultCardHtml()`）→ `#artGallery`。
- `setupPanelHtml()` 现在只在抽屉里渲染（`drawerHtml()`，`st.drawerOpen` 默认 false）；参考章节 #artChapter 单选改为 `chapterPickerHtml()`：`[data-art-action="toggle-chapter-picker"]` 按钮、已选 `.ref-chip` + `.ref-chip-x` 移除、可搜索 `#artChapterSearch`、按 `volumeTitle` 分组复选列表 `#artRefList input[data-art-ref-chapter]`（最多 5，满 5 后未选禁用；空选=仅大纲；按章节 index 排序）。
- 状态：`st.chapterIds: string[] / chapterPickerOpen / chapterSearch / drawerOpen`；`genScene()` 人物模式传 `chapterIds`（按章号顺序，非空时）；`syncRefPickerDom()` 局部刷新 chips/计数/列表并更新摘要；复选框 change 与移除动作都维护 `st.chapterIds` 顺序；切换作品/切模式清空已选与搜索。
- 事件：`toggle-drawer / close-drawer / toggle-chapter-picker / remove-ref-chapter`；Esc 收起抽屉；输入 `#artChapterSearch` 局部过滤列表；`syncGenerateBtn()` 更新所有 generate 按钮（抽屉+中间各一个）。`redrawRecord/generate` 每点一次只发一次请求。

### 单书页 `public/js/pages/book.js`
- 顶部 `.book-head.book-head-compact`（`position:relative; z-index:92`）：状态标签（分析中/已分析/待分析/总评过期/示例数据）+ 书名 + 主按钮「开始/继续/重新开始分析」「立即总评」（保留准备中/禁用态 `actionIcon/actionLabel/prepDisabled`）+ 「书籍信息」入口 `.book-info-toggle[data-book-action="toggle-info"]`（`aria-expanded`）；`prepareCalloutHtml()` 仍在头部下方显示准备提示。
- 书籍信息抽屉 `#bookInfoDrawer`：`infoDrawerHtml`（`state.drawerOpen`，默认 false）内含封面、标签、作者/字数/章数/原书插图数/格式、上次总评时间、我的评分（5 星+清除）/我的说明、本次用量 `.bh-run`、分析方式 `[data-book-mode]`、分析选项按钮+面板（含临时模型/分批等）、补充说明、编辑档案、历史版本按钮、`[data-book-price-estimate]` 费用估算、说明文字；版本/报告 tab 中心内容与 report-side 不动。
- 状态 `state.drawerOpen`；动作 `toggle-info / close-info`；Esc 收起抽屉（`onBookKeydown` 开头）；打开聚焦抽屉关闭按钮，关闭回入口；`html()` 的 `.page` 带 `has-info-drawer` 类。
- 报告内原有「历史版本」按钮保留；抽屉中新增同名入口（`data-book-action="profile-versions"`）。

### 样式 `public/styles.app.css`（v0.5.0 段）
- 三处页面字号/行高/控件：正文 14px、行高 1.65（气泡 1.7）；`.tiny/.field-note/.chip-mini/.opt/.tab-count/.tag` → 12px 起；`.btn` 36px（`.sm` 34、`.lg` 36）、`.input` 36px、`.seg` 36px、`.icon-btn` 34px（`.sm` 32px）；提示/标签字号不降低，新增抽屉与正文 14px。
- 创作台：`.main .view:has(> .studio-page){height:100%}`；`.studio-page{height:100%; max-height:100%; min-height:0; padding:14px 18px 16px; gap:10px}`（非 desk-mode 浏览器用 100vh）；顶部/入口栏 flex:none；`.studio-workspace{position:relative; flex:1; min-height:0; display:flex}`；`.studio-center{flex:1; overflow-y:auto; scrollbar-gutter:stable}`。对话气泡 12×16、消息 gap 14、chips gap 8 可换行、草稿卡 `.draft-main` flex 换行 + `.draft-open` nowrap 防叠字；入口按钮 36px；连写卡 padding 14×16、选项分段/自定义 N 输入样式；抽屉内人物卡单列留白 14px、圣经 `.bfield` 单列、大纲单列。
- 画图工坊：摘要条与结果 topbar、抽屉内 `.art-step` 分隔、参考章节/选择器/chips/复选列表样式。
- 单书页：`.report-page` padding 20×26；`.book-head-compact` flex 布局、标题 22px、操作区右侧（≤900px 换行）；抽屉内封面 72×96、meta 12.5px、评分/用量卡、分析设置区；`.book-tabs`/`.book-tab` 最小高度 36px；报告与侧栏间距 16/14；全局最小 12px（旧 10–11.5px 元素在三处与抽屉内统一提升）。
- 未改其它页面布局，仅 `.page-head` gap 14px 轻量调整；无 zoom/transform:scale。

---

## §22 v0.5.1：创作台输入区收紧（快捷指令浮层 + 模型/思考同行）

- 范围：只改 `public/js/pages/work.js` 的输入区（`renderChat()` 的 `.chat-composer` 内）与 `public/styles.app.css` 新增的 v0.5.1 段；输入框、发送按钮位置、其它页面与后端接口未动。
- 布局（.chat-composer 内，自上而下）：
  1. `.chat-tools-row`：左「快捷指令 ▾」30px 胶囊按钮（`data-studio-action="toggle-quick-menu"`，`aria-expanded / aria-haspopup="true" / aria-controls="chatQuickMenu"`，`st.chatBusy || !hasOutline` 时 disabled）；右「本次模型 / 思考」原按钮（保留 `toggle-chat-override` 与 `.chat-override-toggle` 类，新增 `aria-controls="chatOverridePanel"`）。
  2. `.chat-input-row`（`textarea#chatInput` + 发送按钮，未改）。
  3. `.chat-tip`（未改）。
- 快捷指令菜单：`st.chatQuickOpen` 控制；展开时输出 `#chatQuickMenu.chat-quick-panel[role="menu"]`，7 条 `button.chip-btn[role="menuitem"][data-studio-action="quick-chip"][data-message]` 文案与 `quickChips()` 完全一致；点击继续走原 `sendChat(btn.dataset.message)`（先 `st.chatQuickOpen=false`），无大纲/生成中入口按钮 disabled。
- 模型/思考浮层：原 `chatOverrideHtml()` 的 `#chatOverrideModel`、`#chatOverrideThink`、`#chatOverrideThinkVal`、`reset-chat-override` 全部保留；面板 `#chatOverridePanel` 改为向上绝对定位（`bottom: calc(100% + 8px); right: 0; width: min(460px, calc(100vw - 96px)); max-height: min(320px, 46vh)`），不影响消息区高度；`chatOverridePayload()`、`resetChatOverrideState`、发送成功恢复默认、失败保留 override 均未改。
- 互斥与关闭：打开快捷菜单会收起模型面板，反之亦然；Esc 在无抽屉时关闭打开的浮层并把焦点还给入口按钮（抽屉 Esc 仍优先）；`toggle-quick-menu` 打开后聚焦首条指令。
- 样式：胶囊 30px 高 / 12px 字 / 圆角 999 / surface-2 底 / 1px line 边（hover accent-softer）；浮层 surface 底 + shadow。
- 测试同步（本轮未运行）：`tests/ui/real-ui.mjs` 写章步骤先点 `toggle-quick-menu`，等 `#chatQuickMenu ...` 出现再点 quick-chip；截图步骤不变。版本断言 0.5.1（`tests/api.test.mjs`、`tests/projects-api.test.mjs`）。

---

## §23 v0.5.2：对话 AI 作品编辑工具（JSON 动作循环）

- 前端 `public/js/pages/work.js`：`messagesHtml()` 读取 assistant 消息的 `m.meta.changes`（字符串数组），在气泡下方渲染 `.msg-tool-meta` 小标签（最多前 8 条 `.msg-tool-chip`，超出显示「+N」；每条带 check 图标并 `esc()` 转义）；无 `meta` 的旧消息不渲染；草稿卡仍在标签之后。`reloadMessages`/`sendChat` 已从服务端返回与 messages.json 读取 `meta`。
- 数据刷新：沿用 `sendChat` 成功后的 `reloadChapters() + reloadOutlineBundle()`（刷新 chapters/outline/story-bible/characters）再 `renderTop(); renderLeft(); renderRight(); renderCenter()`——大纲抽屉/人物/故事圣经缓存与待确认状态（`outline.confirmedAt`）会即时同步；无需新接口。
- 样式：`public/styles.app.css` v0.5.2 段 `.msg-tool-meta/.msg-tool-chip`（flex wrap、accent-soft 胶囊、accent-border 边、12px、max-width 100%、overflow-wrap anywhere）。
- 接口返回（仅新增字段，不改请求体/路由）：`POST /api/v1/projects/:id/chat` 的 `action:'reply'` 可带 `tools:[{tool,ok,summary}]` 与 `meta:{toolCalls,changes,rounds,outlineChanged,bibleChanged,confirmed,requiresConfirm}`；`messages.assistant.meta` 持久化同结构。
- 测试说明：本轮未运行 E2E/desktop-smoke；既有 E2E 对话消息「让林晚更克制」经 `looksLikeWorkspaceEdit` 单测确认不进入工具循环（仍走 rewrite）；真实模型的 JSON 遵从率未冒烟。

## §24 v0.5.3：写作流程设置 / 后台自检轮询 / 全量更新故事圣经与摘要

- **设置页**（`public/js/pages/settings.js`）：`analysisHtml` 在「AI 腔词表」之前新增「写作流程（v0.5.3）」块：
  - 上一章上下文分段：`[data-set-action="creation-prev-context"][data-value="full"|"handoff"]`，role=tab/aria-selected，active 样式；说明 full=上一章全文、handoff=交接卡（无效回退全文）、不重复放最近原文锚点、即改即存下一次写作生效。
  - 自动一致性自检开关：`button.switch[role=switch][data-set-action="creation-auto-consistency"][aria-checked]`；说明开启=后台自检不挡下一章，关闭=可提速仍可手动自检；并说明自动连写不再自动更新圣经/摘要（改故事圣经抽屉手动全量更新）。
  - handler：`analysisSave({ creation: { prevChapterContext } }, '上一章上下文已设为「…」，下一次写作生效')`、`analysisSave({ creation: { autoConsistency: !cur } }, '每章写完后自动一致性自检已开启/关闭')`；即改即存并重渲染，不丢其它设置。
- **创作台后台自检**（`public/js/pages/work.js`）：
  - state `consistencyQueue:{running,pending[]}`、`consistencyPollTimer`；`queueActive(q)`、`isChapterChecking(chapterId)`。
  - `loadInitial` 并行拉 `GET /projects/:id/consistency-queue` 并在活跃时 `startConsistencyPolling()`；`startAutoWrite` 成功后与 `startAutoPolling` 每次 tick 同步队列（`reloadConsistencyQueue(false/true)`），活跃即启动 1.5s 轮询；队列清空自动停轮询并刷新章节目录/右栏/当前章结果；`onCleanup` 停轮询。
  - 章节目录行：`isChapterChecking(ch.id)` 为真显示「检查中…」+ `st-writing`；当前章无旧结果但后台检查中时 `consistencyHtml()` 显示「一致性自检进行中…（检查中…）」面板；完成自动刷新出结果（不要求手动刷新）；保留手动「一致性自检」按钮。
- **故事圣经抽屉手动全量更新**：
  - 顶部 primary 按钮 `[data-studio-action="bible-full-update"]` 文案「更新故事圣经与摘要」（生成中 spinner）；禁用条件：`st.bibleFull?.active || st.bibleBusy || st.autoWrite?.active || st.outlineBusy || st.savingBible`；旁边保留旧「根据最新章节更新」secondary 按钮。
  - `startBibleFullUpdate()`：POST `/story-bible/full-update` → `st.bibleFull={active,taskId,status,progress,message,error}` → `api.subscribeTask`：onTask 更新进度/文案；onDone completed → `reloadOutlineBundle()+reloadChapters()`、render、toast「故事圣经与摘要已全量更新」；失败/格式不合规 → 显示「更新失败（旧数据未改动）：<错误>」并 toast；按钮恢复可用。进度/错误行渲染在圣经面板顶部 field-note。
  - 自动连写进行中提示文案改为「暂不能手动更新故事圣经（可暂停并等当前章完成，或取消连写后再改）」。
- **版本/测试**：settings 兜底/health/currentVersion/UA 断言 0.5.3；E2E `tests/ui/real-ui.mjs` 新增「设置页 v0.5.3」步骤、全自动连写步骤的慢自检「检查中…」/写回断言、以及「更新故事圣经与摘要」按钮全量落盘+重复不堆积步骤，见 `structure/tests/ui/real-ui.mjs.md`。