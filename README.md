# 知鱼 DeepFin

> 本地优先的 AI 小说创作工作台。把喜欢的口味，写进下一本书。
>
> 英文名 **DeepFin** · 中文名 **知鱼** · 许可证 [PolyForm Noncommercial 1.0.0](LICENSE)

知鱼 DeepFin 是一个只在本机运行的 AI 小说创作工作台：读你喜欢的书、理解你的口味，再按你的口味陪你写下去。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测，不需要登录。

**当前状态：里程碑 3（正式前端工作台 + Windows 桌面 .exe）已完成。**
- **桌面程序**：Electron 独立窗口，所有 UI 由 `public/` 的 HTML/CSS/JS 代码渲染；`dist\知鱼 DeepFin.exe`（启动器）/ `dist\DeepFin-0.1.0-portable.exe`（免安装便携版）/ `dist\DeepFin-Setup-0.1.0.exe`（NSIS 安装包）。详见 [docs/DESKTOP.md](docs/DESKTOP.md)。
- **正式前端**：参考书库、单书口味报告（分析/取消/手动编辑档案/原文证据/章节试读）、我的口味（补充/重新归纳）、我的作品 + 新建作品、设置六区（模型 API / 人设口吻 / 外观 / 自动更新 / 应用间通信/API Token / 关于）、插件市场；亮/暗双主题；空/错误/加载态；CSP 兼容。详见 [docs/FRONTEND.md](docs/FRONTEND.md)。
- `#/work/<id>` 目前是「创作台即将上线」占位页（含创建横幅、基础信息、删除二次确认）；创作台留待里程碑 4。后端创作引擎 API 已在里程碑 2 就绪（[docs/API.md](docs/API.md) §12）。

![参考书库（亮色）](docs/screenshots/light-library.png)
![单书口味报告（暗色）](docs/screenshots/dark-report.png)
![我的口味（亮色）](docs/screenshots/light-taste.png)
![新建作品弹窗（亮色）](docs/screenshots/light-new-work.png)
![设置页（亮色）](docs/screenshots/light-settings.png)
![插件市场（暗色）](docs/screenshots/dark-plugins.png)
![桌面 exe 实测：参考书库](docs/screenshots/desktop-exe-library.png)
![桌面 exe 实测：设置页](docs/screenshots/desktop-exe-settings.png)

更多截图（亮/暗各 6 页 + 新建弹窗 + 作品占位页等 16 张）见 `docs/screenshots/`。

---

## 快速开始

### 方式 A：Windows 桌面版（推荐）

在项目根已构建后的产物（`dist/`，已 gitignore）：

| 入口 | 说明 | 大小 |
|---|---|---|
| `dist\知鱼 DeepFin.exe` | **推荐双击**：启动器（现代 Windows 原样启动便携版；旧内核如 Windows Server 2019 自动处理 Chromium 沙箱兼容） | 14 KB |
| `dist\DeepFin-0.1.0-portable.exe` | 免安装便携版（单文件；数据写在 exe 同目录 `data\`） | 76.47 MB |
| `dist\DeepFin-Setup-0.1.0.exe` | NSIS 安装包（非一键、可选目录、当前用户；数据默认 `%APPDATA%\DeepFin\data`） | 83.55 MB |
| `dist\win-unpacked\知鱼 DeepFin.exe` | 解包版（调试/自测用） | — |

- 直接双击 `dist\知鱼 DeepFin.exe`，或运行 `start.bat`（优先已构建的桌面程序/启动器，其次开发模式 Electron）。
- 首次启动便携版需要解压到临时目录（本机约 30 秒），请耐心等待窗口出现；**数据**在便携版为 `dist\data\`，`dist\.deepfin-runtime\` 是 Chromium 运行缓存（两者都不入库；删除即恢复初始状态）。
- 未做代码签名：SmartScreen 可能提示未知发布者，选择「更多信息 → 仍要运行」。
- 桌面版模型配置来自设置页（写入数据目录 `settings.json`）；**打包版不读取 `.env.local`**（也不会把它打进 exe）。

从源码重新构建（需要 Node.js ≥ 20 与网络下载 Electron/打包工具）：

```powershell
npm.cmd install
npm.cmd run desktop       # 开发模式 Electron 窗口（数据在项目根 data/）
npm.cmd run build:win     # 生成图标 → 安装包/便携版 → 启动器（输出 dist/）
npm.cmd run smoke:desktop # 打包后 .exe 真实启动自测（6 步，约 40s）
```

### 方式 B：浏览器 / 开发模式（`node server.js`，仍完整可用）

要求：**Node.js ≥ 20**（开发与测试环境为 v26.15.1）；后端与前端运行时**零第三方依赖**（纯 Node 标准库 + 原生前端；Electron/electron-builder 仅在 devDependencies，用于打包桌面版）。

```powershell
# 1. 在项目根目录准备好 .env.local（已 gitignore；模型密钥放在这里；仅浏览器/开发模式读取）
#    最少需要：LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
#    可选：LLM_MODEL_PRO；EMBEDDING_*（不填则本地关键词检索）；IMAGE_*（画图）

# 2. 启动开发服务器
npm start                 # = node server.js
# 3. 浏览器打开 http://127.0.0.1:8787/  （或下面 npx electron 方式）
npm.cmd run desktop       # Electron 开发窗口（读取 .env.local，数据 data/）
```

首次启动会在 `data/` 下自动创建 `settings.json`、`books/`、`taste/`、`tasks/`、`plugins/`、`images/`、`projects/`。想不调用模型先看界面：在书库/导入弹窗点「载入示例数据」（`POST /api/v1/demo/seed`，数据标「示例」）。

> Windows 提示：若 PowerShell 因执行策略禁止运行 `npm.ps1`，请改用 `npm.cmd start`、`npm.cmd test`、`npm.cmd run smoke:ui` 等，或直接 `node server.js` / `node --test --test-concurrency=1`。

可选环境变量：`PORT`（默认 8787）、`DEEPFIN_DATA_DIR`（自定义数据目录；桌面版亦可用）、`DEEPFIN_USER_DATA_DIR`（桌面版 Chromium userData）、`DEEPFIN_LOG_LEVEL`、`DEEPFIN_UPDATE_RELEASES_URL`、`DEEPFIN_DISABLE_UPDATE_CHECK=1`、`DEEPFIN_NO_SANDBOX=1` / `DEEPFIN_FORCE_SANDBOX=1`（桌面沙箱兼容，见 DESKTOP.md）。
端口优先级：`data/settings.json` 的 `server.port` > `.env.local` 的 `PORT` > 默认 8787；桌面版若 8787 被占用会自动改用系统空闲端口（设置页「应用间通信」显示实际基地址）。

---

## 配置

设置合并顺序：**内置默认值 ← `.env.local` 环境层（仅开发/浏览器模式）← `data/settings.json`（通过界面/API 保存优先）**。
所有密钥只保存在本地 `.env.local` 与数据目录的 `settings.json`，接口只返回“是否已配置 + 掩码”，不返回明文；日志会做密钥脱敏。设置页的 Key 输入框始终为空，留空保存 = 保持已有 Key；「清除 Key」才会清空。

| 设置项 | 说明 | 默认 |
|---|---|---|
| `textModel` | 文本推理（只走官方 DeepSeek，OpenAI 兼容 `/chat/completions`）：`provider/baseUrl/model/proModel/apiKey` | `https://api.deepseek.com/v1`、`deepseek-flash`、`deepseek-v4-pro` |
| `imageModel` | 画图（只走硅基流动，`/images/generations`）：`provider/baseUrl/model/fallbackModel/characterSize/apiKey` | `https://api.siliconflow.cn/v1`、`Tongyi-MAI/Z-Image-Turbo`、`Kwai-Kolors/Kolors`、`1024x1536` |
| `embedding` | 向量：`provider: 'siliconflow' \| 'custom' \| 'local'`、`baseUrl/model/apiKey` | 硅基流动 `BAAI/bge-m3`；选 `local` 只走本地关键词 |
| `retrieval` | 检索：`mode: 'auto' \| 'local' \| 'vector'`、分块与例句上限 | `auto`、7000 / 10000 / 350、8 |
| `apiToken` | 对外本地 API 的可选 Bearer Token（`enabled` 默认 `false`；token ≥ 8 位；设置页生成 32 位 hex） | 关闭 |
| `autoUpdateCheck` | 自动更新检查（默认开；启动非阻塞检查 + 每 24h；只检查不下载） | 开 |
| `creation` | `autoStoryBible` / `autoConsistency`（自动连写写后步骤） | 均 `true` |
| `personaReport` / `personaChat` | 两个独立口吻开关 `{enabled, personaId}`：分析报告口吻 / 创作对话口吻；只换口吻，不改数据与正文 | 均关闭，`default` |
| `theme` | `light \| dark`（界面保存同步；实际展示以本机 localStorage/`?theme=` 优先） | `light` |
| `market.registryUrl` | 插件市场注册表地址 | `examples/market/registry.json` |
| `analysis` | `temperature`、`maxMapRetries`、`updateGlobalByDefault` | 0.2、1、true |
| `security` | `maxImportBytes`(50MB)、`maxJsonBytes`(2MB)、`maxImageBytes`(8MB) | — |

`.env.local` 支持的键名：`LLM_BASE_URL/API_KEY/MODEL/MODEL_PRO`（回退 `DEEPSEEK_*`）；`IMAGE_BASE_URL/API_KEY/MODEL/MODEL_FALLBACK`；`EMBEDDING_BASE_URL/API_KEY/MODEL/PROVIDER`；`PORT`、`MARKET_REGISTRY_URL`。**不要把真实密钥写进任何文档、测试或提交。**

未配置文本模型时，分析接口返回 `MODEL_NOT_CONFIGURED`（HTTP 400），前端显示引导卡，不会伪造结果。无 embedding 配置或选择 `local` 时，例句检索自动使用本地 BM25（中文二元组 + 停用词）。

---

## 测试与自测

```powershell
npm.cmd test               # 自动化测试（node:test，83 个用例；临时数据目录 + 本机 mock 上游，不调用真实外网）
npm.cmd run smoke:ui       # 正式前端浏览器 E2E（无头 Edge + CDP；22 步；截图到 docs/screenshots/；约 50s）
npm.cmd run smoke:desktop  # 打包后 .exe 真实启动自测（启动器→便携版→Electron 窗口；6 步；约 40s）
npm.cmd run smoke:real     # 真实 API 小成本冒烟（口味分析 DeepSeek 01→02→03 + 基流 bge-m3）【里程碑 1/2 使用，本轮未跑】
npm.cmd run smoke:creative # 真实创作引擎冒烟（DeepSeek 04/05/08/06/07 + 1 张形象图）【里程碑 2 使用，本轮未跑】
npm.cmd run build:market   # 重新打包示例插件并生成 examples/market/registry.json
```

- **`npm test`（本轮 83 个用例）**：里程碑 1 的 55 个 + 里程碑 2 的 24 个（creation 13 + projects-api 11）+ 里程碑 3 新增 `tests/frontend-api.test.mjs` 4 个（手动编辑档案 API、`applyManualProfileEdit`、取消分析/重建任务、TaskManager 取消语义）。全部使用 `tests/.tmp/` 临时目录与本机 mock 上游。
- **`smoke:ui`（本轮 22/22 通过）**：真实后端 + 本机 mock 模型上游 + 无头 Edge（CDP 驱动）。覆盖：空书库 → 导入 TXT → PDF 提示需插件并跳市场 → 分析（取消→重跑）→ 报告/证据展开/章节试读 → 补充说明 → 手动编辑档案 → CTA 预选新建作品 → 我的口味（补充+重新归纳）→ 新建作品（校验/权重/同人/来源书/更多设置）→ 作品占位页 → 作品筛选与删除二次确认 → 设置（保存/三组测试连接/拉取模型/人设新增+预览+口吻+删除回退/更新检查有新版本与 404/外观/Token 生成·启用·停用·重置）→ 插件安装/禁用/启用/卸载 → 亮暗逐页截图 → 深链刷新/`?theme=dark`/Esc → 运行期 JS 异常 0、CSP 违规 0、console.error 0。结果写 `tests/smoke/last-ui-result.json`（gitignore）。
- **`smoke:desktop`（本轮 6/6 通过）**：默认用 `dist\知鱼 DeepFin.exe` 启动真实桌面窗口（CDP 验证）：标题/品牌/侧栏、preload 只读标志且未暴露 `require/process`、便携模式 `packaged=true`、数据目录 `dist\data`、真实导入 TXT 落盘、设置页读取与密钥不回显、`window.close()` 后进程退出与 8787 端口释放。结果 `tests/smoke/last-desktop-result.json`（gitignore）；截图 `docs/screenshots/desktop-exe-*.png`。
- **成本**：本轮真实 API 花费 **0**（UI/桌面自测全部使用本机 mock 上游；未发起真实 DeepSeek/硅基流动调用）。
- 真实冒烟记录（里程碑 2，`smoke:creative`）：13/13 步通过，116.4s；DeepSeek 7 次 + 1 张 Z-Image-Turbo；详见 `docs/ARCHITECTURE.md §16.10` 与历史回报（结果文件均 gitignore，未入库）。
- 测试会在助手模块加载时关闭 `fsync`（仅测试环境；临时文件 + 原子 rename 保留），避免慢磁盘拖慢整套测试。

---

## 目录结构

```
DeepFin/
├─ server.js                  服务入口（加载 .env.local → createApp → 监听 127.0.0.1；浏览器/开发模式）
├─ start.bat                  Windows 启动脚本（优先 dist\DeepFin-*-portable.exe，其次开发模式 Electron；保留 node server.js 说明）
├─ package.json / package-lock.json / LICENSE / .gitignore / README.md / structures.md
├─ electron/                  桌面外壳：main.cjs（单实例/后端装配/窗口/安全/退出）、preload.cjs（最小只读标志）
├─ public/                    正式单页应用（原生 HTML/CSS/ES Modules，无构建）
│  ├─ index.html / styles.css（原型基线） / styles.app.css（补充） / favicon.svg
│  └─ js/                     app / api / theme / router / store / ui / icons / importModal / workModal + pages/*
├─ src/                       后端（零第三方运行时依赖）
│  ├─ app.js                  createApp：依赖装配/HTTP 生命周期/鉴权/静态服务
│  ├─ core/ config/ books/ storage/ plugins/ models/ retrieval/ taste/ creation/ update/ api/
├─ examples/                  示例插件与市场注册表（example-markdown-format；deepfin.pdf/docx 占位）
├─ scripts/                   build-market.mjs、make-icon.mjs、run-desktop.mjs、build-launcher.mjs、launcher/DeepFinLauncher.cs
├─ build/                     应用图标（icon.ico 多尺寸、icon.png；由 make-icon.mjs 生成，入库）
├─ tests/                     node:test 自动化、helpers、真实冒烟、ui/（cdp.mjs、real-ui.mjs、desktop-smoke.mjs）
├─ docs/                      FRONTEND.md、DESKTOP.md、API.md、ARCHITECTURE.md、DEVELOPMENT.md、PLUGINS.md、STRUCTURE_GUIDE.md、screenshots/
├─ structure/                 逐文件结构说明（与代码同步；见 structures.md）
├─ design/                    已审批设计资料与交互原型（只读基线，未修改）
├─ research/                  提示词研究草案（只读；01/02/03/04~09 已落地）
├─ data/                      开发/浏览器模式运行时数据（gitignore；首次启动自动创建）
└─ dist/                      桌面构建产物（gitignore；npm run build:win 生成）
```

桌面版数据目录：便携版 `<exe 所在目录>\data`（= 本仓库 `dist\data`）；NSIS 安装版 `%APPDATA%\DeepFin\data`；开发模式 `<项目根>\data`；`DEEPFIN_DATA_DIR` 可覆盖。数据布局（全部本机）：

```
data/
├─ settings.json              保存的设置（含密钥时仅存本机，不入库）
├─ books/<bookId>/            meta.json、source.<ext>、chapters.json、profile.json、extractions.json、report.md、vectors.json
├─ taste/global.json          全局「我的口味」画像 + 全局补充说明
├─ taste/examples.json        例句库（含向量与元数据，全局）
├─ tasks/<taskId>.json        后台任务状态（重启后运行中任务标记 interrupted；可取消任务终态 cancelled）
├─ plugins/<pluginId>/        已安装插件 + plugins-state.json
├─ images/                    画图适配器的临时图片
├─ projects/<projectId>/      project.json、outline.json、story-bible.json、chapters.json、summary.json、messages.json、autowrite.json、versions/<cid>.json、images/<file>
├─ personas.json              人设（内置「默认编辑」+ 自定义）
└─ update-state.json          自动更新检查缓存（24h）
```

---

## 里程碑 3 已实现的能力

- **正式前端工作台**（`public/`，原生 ES Modules，无构建步骤/无外链）：hash 路由（library/book/taste/works/work/settings/plugins）；亮/暗双主题（侧栏+设置，`localStorage` 记忆，`?theme=` 支持，默认亮色）；统一 API 客户端（错误中文化、SSE+轮询任务、取消、401 鉴权弹窗）；E/F 设计 token（样式抽取自 `design/ui-prototype.html`）+ 42 个内联 SVG 图标；toast/确认框/模态框焦点管理/键盘可用/防重复提交/加载·错误·空状态。详见 [docs/FRONTEND.md](docs/FRONTEND.md)。
- **参考书库**：真实统计（藏书/已分析/章节/字数）、筛选、书卡（封面/作者/字数/章数/状态/时间/一句话摘要）、导入弹窗（TXT/EPUB 真实上传；PDF/DOCX 提示需插件并跳市场；载入示例数据）、空态。
- **单书口味报告**：分析/重新分析/取消（SSE 进度阶段与百分比，取消后状态恢复、可重跑）、总体画像（口吻包装切换/手动修改标记）、四维卡（文风/结构/内容/雷点）+ 可展开原文证据（引文+章节出处）、原文例句复制、章节懒加载试读（>900 字截断提示）、补充说明、**手动编辑档案**（`PUT /books/:id/profile`：总体画像/各层标签+要点/雷点强度/补充；引文按同名标签继承；无变化不写盘；重建报告与 meta）、「按这个口味开始写 →」预选档案、degraded/示例提示与无 Key 引导。
- **我的口味**：全局一句话（口吻/原文切换）、结构化偏好、偏好情节类型 + 参考例句检索、来源书、全局补充保存/清空、重新归纳（可取消/进度/失败重试/轮询接管）。
- **我的作品 + 新建作品**：列表/统计/筛选/进度条；新建弹窗（标题/灵感/题材/标签、口味多选（全局 + 单书，≤6）+ 权重 0.1~5、原创参照/同人续写·改写（同人必须选来源原书）、人机协作/全自动连写、每章字数默认 2500（300~8000）、计划章数/视角/尺度）、校验与内联错误；创建成功进 `#/work/<id>` 占位页（作品已创建横幅、基础信息、删除二次确认、返回列表）。
- **设置六区**：模型 API（文本/画图/Embedding 与检索；密钥只写不读、掩码；保存；测试连接=先保存再测；拉取模型列表并点击回填；清除 Key；`__KEEP__` 语义）；人设与口吻（人设 CRUD + 实时气泡预览；两个独立口吻开关；删除后自动回退默认编辑）；外观；自动更新（开关、当前版本、立即检查→有新版本/最新/暂无发布/离线/失败）；应用间通信（API Token 生成/重置/复制/启停；本地基地址；粘贴已有 Token；说明；本界面自动携带令牌，启用后仍可用、重置使旧令牌立即 401）；关于（版本/许可/GitHub/数据目录/本地声明）。
- **插件市场**：已安装（版本/描述/权限/格式/启停/卸载/本地 zip 安装）与市场（刷新/安装/占位说明）；PDF/DOCX 占位条目「占位 · 未上架」+「插件接口已就绪，解析插件后续上架」。
- **后端增补**：`POST /api/v1/tasks/:id/cancel`（可取消类型 `book_analysis`/`taste_rebuild`；终态 `cancelled`；幂等；不可取消类型 400；`TASK_CANCELLED`）；`PUT /api/v1/books/:id/profile`（手动编辑档案 + 校验 + 引文继承 + 重建报告/meta）；分析/全局归纳管线支持取消信号与安全点（不落半成品；取消后书籍状态恢复）。详见 [docs/API.md](docs/API.md) §13。
- **Windows 桌面版**：Electron 单实例、同进程启动后端、127.0.0.1、端口自动避让、最小 preload（contextIsolation/nodeIntegration:false/sandbox）、禁止外部导航与新窗口（外链交系统浏览器）、仅允许剪贴板写入权限、退出关闭后端释放端口；便携版数据在 exe 同目录 `data\`；`build/icon.ico` + 启动器 `dist\知鱼 DeepFin.exe`（旧内核沙箱兼容）；`start.bat` 改为启动桌面版。详见 [docs/DESKTOP.md](docs/DESKTOP.md)。
- **测试**：83 个自动化用例 + 22 步浏览器 E2E + 6 步打包 exe 启动自测；截图 18 张（16 张亮/暗页面 + 2 张 exe 实测）。

## 里程碑 2 已实现的能力

- **作品与数据**：`data/projects/<projectId>/` 下 project/outline/story-bible/chapters/summary/messages/autowrite/versions/images；作品 CRUD（标题/灵感/题材/标签/原创参照|同人续写·改写/人机协作|全自动连写/口味档案+权重/同人来源书/每章字数/计划章数/视角/尺度）；导出 TXT/Markdown。
- **大纲与故事圣经**（04）：后台任务生成（`outline_generate`，SSE/轮询）→ 故事核心/主线/人物卡/世界观/伏笔/分卷分章；GET/PUT 编辑、确认（collab 必须确认后写章；auto 自动确认）；故事圣经 GET/PUT + POST update 自动增量更新 + 滚动摘要。
- **逐章生成与对话式创作**（05/08/09/06）：`chapters/:cid/generate`（generate/continue/rewrite/expand/polish）；`chat`（auto 意图识别；写下一章/续写/重写/扩写/润色/改写）；手动保存/版本列表/读取/恢复；一致性自检（只报告不改正文）。
- **全自动连写**：`auto-write` 后台逐章生成并自动自检/更新圣经/摘要；pause/resume/cancel；幂等跳过已有正文；状态持久化与重启收敛。
- **人物图鉴与形象图**（07）：人物卡、提取/刷新（合并保留图片）、生图走硅基流动（默认 1024x1536、400 自动换尺寸、主备模型）、上传校验、受控媒体路由、最近 20 张历史。
- **人设口吻**：内置「默认编辑」+ 自定义 CRUD；`personaReport` / `personaChat` 两个独立开关；关闭零调用；失败降级原文；删除自动回退。
- **自动更新检查**：GitHub latest release（8s 超时、24h 缓存、404→no_release、离线→offline、失败→error 均 HTTP 200 优雅返回）；`force=1` 强制刷新；只检查不下载。
- **测试与冒烟**：79 个自动化用例 + 真实口味/创作引擎冒烟（历史记录见 `docs/ARCHITECTURE.md §16.10`）。

## 里程碑 1 已实现的能力

- **书库与解析**：原生 TXT（编码识别/章节切分/元信息嗅探/章节重命名与预览）与 EPUB（标准库 zlib 解 ZIP + container/OPF/spine + nav/NCX）；`.pdf`/`.docx` 返回 `FORMAT_PLUGIN_REQUIRED` 并引导插件市场。
- **插件框架与市场**：`manifest.json` 规范、同进程 ESM 加载、`registerBookFormat`、启动自动加载、启停/卸载/回滚；ZIP 安装校验；市场注册表（本地/HTTP）；示例插件 `example-markdown-format`。
- **模型适配层**：`LLMAdapter`（非流式、SSE 流式、JSON、超时、重试、错误归一化、`testConnection`、`listModels`、可选 `thinking:false`）；`EmbeddingAdapter`；`ImageAdapter`（b64/url 保存、备用模型、零成本连通测试）。
- **口味分析管线**（research 01/02/03）：6–10k 分块 → 01 抽取 → 02 汇总 → `profile.json` + `report.md`；引文逐字校验（重试/降级）；情节类型标签与例句；补充说明最高优先；全局「我的口味」（03）与自动注入；`POST /taste/rebuild`；任务进度（SSE/轮询）。
- **例句库与检索**：embedding 向量生成（可补建）与 local BM25 / vector / auto 混合检索。
- **本地 API 与安全**：REST + SSE，统一响应与错误；可选 API Token（Bearer，SSE/媒体允许 `?token=`）；Host/Origin 校验；安全头与 CSP；静态防路径穿越。

---

## 文档

- [docs/FRONTEND.md](docs/FRONTEND.md) — 正式前端：路由/模块/组件/数据流/交互约定/浏览器自测/截图/已知限制
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版：Electron 架构、数据/userData 目录、构建与排障、沙箱兼容、打包后实测记录、已知限制
- [docs/API.md](docs/API.md) — 本地 API 完整文档（§13 为里程碑 3 增补：任务取消、手动编辑档案、Token 口径）
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、模块职责、数据流、存储布局、并发与安全边界
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、manifest、市场注册表格式、示例插件
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（structure 同步、密钥/数据边界、模型通道、测试与截图约定）
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — `structure/` 文档规范与映射
- [structures.md](structures.md) — `structure/` 总索引与总说明
- [design/README.md](design/README.md)、[research/README.md](research/README.md) — 设计与提示词研究基线（只读）

---

## 尚未包含 / 留待后续

- **创作台（里程碑 4）**：`#/work/<id>` 现为占位页；大纲/故事圣经/逐章生成/对话式创作/人物图鉴/全自动连写的界面尚未实现（后端 API 已在里程碑 2 就绪）。
- PDF / DOCX 解析插件实现（当前仅占位条目）；插件沙箱与权限隔离（v1 为同进程加载）。
- 全局口味分析/归纳的暂停（仅取消）、并发分析队列限流；自动连写进程重启后的自动续跑（当前收敛为 interrupted，需再次发起）。
- 图片/章节/版本的删除管理接口；人物形象图历史清理。
- 桌面的自动下载更新（当前只检查并展示 Release 链接）、代码签名、托盘/开机自启；NSIS 安装包的自动化安装测试。

## 已知限制（如实说明）

- **前端/桌面**：只在 Chromium/Edge 与 Windows 上验证；无 Firefox/Safari/macOS/Linux 测试。`#/work/<id>` 无创作交互。无后端分页（书库限 500、作品限 200）。主题不跟随系统；首次加载可能有极短亮色闪烁。便携版每次启动需解压（本机约 30 秒）。NSIS 安装包仅构建、未做真实安装/卸载自动化测试。
- **沙箱兼容**：启动器仅在 OS build < 19041 时对子进程关闭 Chromium 沙箱（如本机 Windows Server 2019 17763，否则窗口进程启动即崩溃）；现代 Windows 10 2004+/11 保持沙箱开启。旧内核直接双击原始便携版可能无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat`。
- **桌面配置**：打包版不读取 `.env.local`；首次使用需在设置页填写模型 Key（或在数据目录预置 `settings.json`）。`%APPDATA%` 不可写的受限环境中安装版可能无法启动（改用便携版或 `DEEPFIN_DATA_DIR`）。
- **插件**：与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **EPUB**：不支持加密/DRM、ZIP64、非 UTF-8 OPF/正文，不解析内嵌图片/样式；章节取 spine，按 nav/NCX 或正文标题命名。ZIP 仅 stored/deflate；单文件上限 64MB、总计 256MB（EPUB）与 30MB（插件包）。
- **口味分析**：分块重叠为上一块末尾固定字数（可能从句子中间开始），引文校验对照整本书；汇总分块超过 24 个时均匀抽样送入 02；全局画像自动更新在每次单书分析结束前串行执行，未做重试队列。示例数据（`sample:true`）不参与真实分析注入、03 聚合与默认例句检索。
- **创作引擎**：手动生成/对话改写不自动跑自检或更新圣经（仅自动连写按设置执行）；`deepseek-flash` 为思考型模型、响应较慢，章节字数可能低于目标（仅 warnings 不硬截断）；滚动摘要可能滞后于手动生成的最新章。`personaReport` 开启后 `overall`/`summary` 为口吻包装文字（≤300 字），原文字保存在 `overallOriginal`/`summaryOriginal`，结构化字段不变。
- **人物图**：上传只按魔数与大小校验，不校验尺寸/解码完整性；无删除图片接口。
- **模型**：输出质量依赖上游；代码只保证结构清洗、引文/JSON 校验与降级标注。本轮真实 API 冒烟未新增（仅 mock），真实链路结果来自里程碑 1/2 记录。
- **桌面自测**：`smoke:desktop` 走启动器→便携版链路；`win-unpacked` 可作参数传入；未测便携版直接双击（旧内核限制）。测试使用 `--remote-debugging-port`（仅本机回环）驱动窗口。

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)（非商业用途）。最终开源仓库：`github.com/Gen1us1337/DeepFin`。本里程碑只做本地 git 提交，**未添加远端、未推送到 GitHub**。
