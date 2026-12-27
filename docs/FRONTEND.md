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
