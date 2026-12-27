# 知鱼 DeepFin

> 本地优先的 AI 小说创作工作台。把喜欢的口味，写进下一本书。
>
> 英文名 **DeepFin** · 中文名 **知鱼** · 许可证 [PolyForm Noncommercial 1.0.0](LICENSE)

知鱼 DeepFin 是一个只在本机运行的 AI 小说创作工作台：读你喜欢的书、理解你的口味，再按你的口味陪你写下去。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测，不需要登录。

**当前状态：里程碑 4 已完成（对话式创作台 + 章节在线编辑与插图 + 导出增强 + 含图 EPUB 导入 + 重新打包 Windows 桌面版）。**

- **对话式创作台（`#/work/<id>`）**：三栏布局——左侧章节目录（按卷/状态筛选/字数/可收起）、中间对话式创作（消息气泡、草稿卡、快捷指令、生成中提示、错误重试；大纲生成 SSE 进度、编辑、确认；全自动连写进度/暂停/继续/取消）、右侧 tabs（人物图鉴/大纲/故事圣经）。章节阅读与在线编辑：**选段插入图片**（项目图片库选择或临时上传本地图片；图注、宽度小/中/大、上下移、删除）、版本并排对比与恢复、一致性自检（问题类型/严重度/证据/建议，可让 AI 按建议修）、生成本章/续写/重写/扩写/润色、导出本章 TXT。详见 [docs/FRONTEND.md §9](docs/FRONTEND.md)。
- **项目图片库**：`data/projects/<id>/images.json` + `images/`；上传（PNG/JPG/WEBP 魔数 + 大小校验）、改图注/情节描述、删除；人物图鉴生成/上传的形象图纳入同一图库（旧数据懒登记）；为下一里程碑「画图工坊」预留 `style/prompt/model` 字段。
- **导出增强（全部确定性代码，不调用 AI）**：
  - TXT 两种：**单章导出**（一章一个 `.txt`，文件名 `第003章-标题.txt`；接口 `GET /projects/:id/chapters/:cid/export?format=txt`）与**全部已写章节合并导出**（含书名、卷/章标题）；插图位置输出 `[插图：图注]`（无图注 `[插图]`）。
  - **Markdown**：单文件 `.md`（图片引用指向 `images/<file>`，不内嵌）；**Markdown + 图片 ZIP**（`.md` + `images/`，推荐自包含）。
  - **EPUB 3**：纯 Node 标准库打包（首条 `mimetype` 未压缩、`META-INF/container.xml`、`OEBPS/content.opf`、`nav.xhtml`、`toc.ncx`、CSS、逐章 XHTML、图片、`<figcaption>` 图注），可在常见阅读器打开；含目录、正文、插图与图注。
- **含图 EPUB 导入**：解析原书 `<img>` / `<svg><image>` 图片（PNG/JPG/GIF/WEBP 魔数；SVG/远程图片跳过并提示），保存到 `data/books/<id>/assets/` 与 `assets.json`，章节正文保留 `![图注](asset:<assetId>)` 标记；单书页章节试读直接显示原书插图；口味分析与所有文本处理仍只用纯文字。
- **重新打包的 Windows 桌面版**：`dist\知鱼 DeepFin.exe`（启动器）/ `dist\DeepFin-0.1.0-portable.exe`（免安装便携版）/ `dist\DeepFin-Setup-0.1.0.exe`（NSIS 安装包）；已实际启动验证可进入创作台（见 [docs/DESKTOP.md §8](docs/DESKTOP.md)）。

![参考书库（亮色）](docs/screenshots/light-library.png)
![对话式创作台 · 对话（亮色）](docs/screenshots/light-studio-chat.png)
![章节在线编辑 · 插图（亮色）](docs/screenshots/light-studio-edit.png)
![章节阅读 · 插图（亮色）](docs/screenshots/light-studio-read.png)
![人物图鉴详情（暗色）](docs/screenshots/dark-studio-character.png)
![导出菜单（暗色）](docs/screenshots/dark-studio-export.png)
![桌面 exe 实测：进入创作台](docs/screenshots/desktop-exe-studio.png)

`docs/screenshots/` 共 28 张：亮/暗各 6 页基础截图（书库、口味报告、我的口味、我的作品、新建作品弹窗、设置、插件市场）+ 创作台 5 视角（对话、阅读含插图、编辑含插图、人物详情、导出菜单）各 10 张 + 新建后创作台空态 1 张 + 桌面 exe 实测 3 张（书库、设置、创作台）。自测数据均为 mock 示例，不含真实密钥或用户数据。

---

## 快速开始

### 方式 A：Windows 桌面版（推荐）

在项目根已构建后的产物（`dist/`，已 gitignore）：

| 入口 | 说明 | 大小（字节） |
|---|---|---|
| `dist\知鱼 DeepFin.exe` | **推荐双击**：启动器（现代 Windows 原样启动便携版；旧内核如 Windows Server 2019 自动处理 Chromium 沙箱兼容） | 14 KB（14,336） |
| `dist\DeepFin-0.1.0-portable.exe` | 免安装便携版（单文件；数据写在 exe 同目录 `data\`） | 76.51 MB（80,223,807） |
| `dist\DeepFin-Setup-0.1.0.exe` | NSIS 安装包（非一键、可选目录、当前用户；数据默认 `%APPDATA%\DeepFin\data`） | 83.59 MB（87,654,332） |
| `dist\win-unpacked\知鱼 DeepFin.exe` | 解包版（调试/自测用） | — |

- 直接双击 `dist\知鱼 DeepFin.exe`，或运行 `start.bat`（优先已构建的桌面程序/启动器，其次开发模式 Electron）。
- 首次启动便携版需要解压到临时目录（本机约 30 秒），请耐心等待窗口出现；**数据**在便携版为 `dist\data\`，`dist\.deepfin-runtime\` 是 Chromium 运行缓存（两者都不入库；删除即恢复初始状态）。
- 未做代码签名：SmartScreen 可能提示未知发布者，选择「更多信息 → 仍要运行」。
- 桌面版模型配置来自设置页（写入数据目录 `settings.json`）；**打包版不读取 `.env.local`**（也不会把它打进 exe）。首次使用请到「设置 → 模型 API」填写文本/画图/Embedding 的 Key，或导入示例数据先看界面。

从源码重新构建（需要 Node.js ≥ 20 与网络下载 Electron/打包工具）：

```powershell
npm.cmd install
npm.cmd run desktop       # 开发模式 Electron 窗口（数据在项目根 data/）
npm.cmd run build:win     # 生成图标 → 安装包/便携版 → 启动器（输出 dist/）
npm.cmd run smoke:desktop # 打包后 .exe 真实启动自测（7 步，约 45~90s）
```

### 方式 B：浏览器 / 开发模式（`node server.js`，仍完整可用）

要求：**Node.js ≥ 20**（开发与测试环境为 v26.15.1）；后端与前端运行时**零第三方依赖**（纯 Node 标准库 + 原生前端；Electron/electron-builder 仅在 devDependencies，用于打包桌面版）。

```powershell
# 1. 在项目根目录准备好 .env.local（已 gitignore；模型密钥放在这里；仅浏览器/开发模式读取）
#    最少需要：LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
#    可选：LLM_MODEL_PRO；EMBEDDING_*（不填则本地关键词检索）；IMAGE_*（画图）

# 2. 启动开发服务器
npm start                 # = node server.js
# 3. 浏览器打开 http://127.0.0.1:8787/  （或 npm.cmd run desktop 打开 Electron 开发窗口）
```

首次启动会在 `data/` 下自动创建 `settings.json`、`books/`、`taste/`、`tasks/`、`plugins/`、`images/`、`projects/`。想不调用模型先看界面：在书库空态点「载入示例数据」（`POST /api/v1/demo/seed`，数据标「示例」），再在「我的作品」新建作品即可进入创作台；没有模型 Key 时大纲/章节/生图接口会返回 `MODEL_NOT_CONFIGURED` 或明确错误提示，不会伪造结果。

> Windows 提示：若 PowerShell 因执行策略禁止运行 `npm.ps1`，请改用 `npm.cmd start`、`npm.cmd test`、`npm.cmd run smoke:ui` 等，或直接 `node server.js` / `node --test --test-concurrency=1`。

可选环境变量：`PORT`（默认 8787）、`DEEPFIN_DATA_DIR`（自定义数据目录；桌面版亦可用）、`DEEPFIN_USER_DATA_DIR`（桌面版 Chromium userData）、`DEEPFIN_LOG_LEVEL`、`DEEPFIN_UPDATE_RELEASES_URL`、`DEEPFIN_DISABLE_UPDATE_CHECK=1`、`DEEPFIN_NO_SANDBOX=1` / `DEEPFIN_FORCE_SANDBOX=1`（桌面沙箱兼容，见 DESKTOP.md）。
端口优先级：`data/settings.json` 的 `server.port` > `.env.local` 的 `PORT` > 默认 8787；桌面版若 8787 被占用会自动改用系统空闲端口（设置页「应用间通信」显示实际基地址）。

---

## 功能特性（累计）

### 里程碑 4（本轮）
- **对话式创作台**：顶部作品名、写作模式（原创参照｜同人续写·改写）与创作节奏（人机协作｜全自动连写）分段保存（切换同人且无来源书时选择来源原书；提示对后续写作的影响，不自动改已有内容）；导出菜单（全书 TXT / Markdown / Markdown+图片 ZIP / EPUB 3）；删除作品二次确认。
- **大纲流程**：无大纲空态 + 额外要求（≤2000 字）→ 生成大纲（04，任务/SSE 进度条与阶段）→ 右侧展示故事设定/主线节拍/伏笔/分卷分章；编辑大纲（改卷名/章标题/目标/关键事件/钩子/目标字数、增删卷章、前端校验 1~20 卷、1~100 章）→ 确认（人机协作需确认才能写；全自动节奏生成后自动确认，可点击开始连写）。
- **对话式创作**：快捷指令（根据大纲写下一章 / 续写一段 / 让首位角色更克制 / 加一个雨夜反转 / 扩写到 800 字 / 改成第一人称 / 润色这一章）+ 自由输入；`POST /chat {action:'auto'}` 意图识别写下一章/续写/重写/扩写/润色/改人称/自定义；消息持久化、草稿卡（标题/操作/字数/版本）点开阅读、typing 气泡、错误重试。
- **章节阅读与在线编辑**：正文按扩展 Markdown 渲染插图（`.ce-figure`，小 40%/中 70%/大 100%）与图注；编辑模式把正文拆为文字块 + 图片块：文字块自适应高度 textarea；图片块含缩略图、图注输入、宽度下拉、上移/下移、删除；**「插入图片」**在当前段落之后插入，可从项目图片库选择（可改图注）或临时上传本地图片（上传成功自动插入并加入图库）；保存生成新版本，取消有未保存修改时确认；Ctrl+S 保存；插图与图注不计字数。
- **版本**：版本列表（操作类型/时间/字数/图片数/纯文本预览/当前标记）；并排对比当前版本与所选版本（渲染插图）；恢复生成新版本（`action:'restore'`）且不删除历史；每章保留最近 200 版。
- **一致性自检**：`POST /chapters/:cid/check` 返回问题类型/严重度（阻断/需改/建议）/位置/证据/建议；面板展示，「让 AI 按建议修」把问题汇总发对话自定义修改并保存新版本。
- **章节 AI 操作**：「生成本章 / 续写 / 重写 / 扩写 / 润色」入口（`.modal-ce-prompt` 填额外要求）；发给模型的是纯文本，重写/扩写/润色后原插图标记保留到新正文末尾；续写保留原含图正文。
- **右栏**：人物图鉴（卡片头像/姓名/定位/简介/性格标签/剧情作用；「从正文提取」；详情弹窗：详细设定/关系/出场情节/生成形象图（真实接口，生成图进同一图片库）/上传本地图片/历史图）；大纲（核心卖点/主线节拍/伏笔/分卷分章点选跳转）；故事圣经（人物/世界/时间线/伏笔编辑草稿、保存、根据最新章节更新；连写进行中禁用编辑）。
- **全自动连写 UI**：进度条、当前章、剩余章数、暂停（当前章完成后生效）/继续/取消；每 1.3s 轮询 + 任务 SSE 进度；完成后刷新章节/大纲/消息/图片，banner 显示「全部章节已写完」；失败/中断提示。
- **单章/全书导出**：见上方「导出增强」；接口与响应头见 [docs/API.md §14](docs/API.md)。
- **含图 EPUB 导入**：见上方；书库与书信息头显示原书插图数，单书页试读渲染原书插图。
- **后端增补**：4 个图片库端点、单章导出、书籍资产路由、`format=mdzip|epub` 与 `X-Export-*` 头、`IMAGE_NOT_FOUND`/`ASSET_NOT_FOUND` 错误码、人物图入同一图库（响应新增 `libraryImage`）；全文本处理纯文本隔离（分析/自检/圣经/摘要/上下文）。
- **测试**：87 个自动化用例（+4 `studio.test.mjs`）、29 步浏览器 E2E（+7 步创作台/插图/版本/右栏/连写/导出/含图 EPUB，25 张截图）、7 步桌面 exe 自测（+桌面内进入创作台，3 张截图）。

### 里程碑 3（正式前端 + Windows 桌面 .exe）
- 正式单页应用（原生 ES Modules，无构建/无外链/无 CDN/无外部字体）：hash 路由 `#/library` `#/book/<id>` `#/taste` `#/works` `#/work/<id>` `#/settings` `#/plugins`；亮/暗双主题（E 亮色 `#F6F8FB/#FFFFFF/#1F2937/#10A7C4`、F 暗色 `#0F1113/#17191C/#F2F2EF/#8BE04C`；`localStorage` 记忆、`?theme=light|dark`，默认亮色）；统一 API 客户端（错误中文化、任务 SSE+轮询、取消、401 鉴权弹窗）；toast/确认框/模态框键盘焦点管理/防重复提交/加载·错误·空态；CSP 兼容。
- 参考书库（统计、筛选、书卡、导入 TXT/EPUB 弹窗、PDF/DOCX 提示需插件并跳市场、示例数据）；单书口味报告（开始/重新分析/取消/重跑、SSE 进度、总体画像与四维卡、可展开原文证据与章节出处、例句复制、章节试读、补充说明、**手动编辑档案**、CTA 预选新建作品、降级/无 Key 引导）；我的口味（口吻包装/原文切换、结构化画像、偏好情节、参考例句、来源书、全局补充、重新归纳）；我的作品 + 新建作品（口味档案多选+权重、模式/节奏白话解释、同人来源原书、每章字数、视角/尺度）；设置六区（模型 API 三组 + 测试连接/拉取模型/密钥只写不读、人设 CRUD+实时气泡预览+两个口吻开关、外观、自动更新、API Token 生成/重置/复制/启停、关于）；插件市场（已安装启停/卸载/zip 安装 + 市场刷新/安装 + PDF/DOCX 占位说明）。
- Windows 桌面版：Electron 独立窗口、单实例、同进程启动后端、端口自动避让、只监听 `127.0.0.1`、`contextIsolation:true`/`nodeIntegration:false`/最小 preload、外链仅 http/https 交系统浏览器、禁止新窗口与外部导航、退出释放端口；便携版数据在 exe 同目录 `data\`，安装版 `%APPDATA%\DeepFin\data`；`build/icon.ico` + 启动器 `dist\知鱼 DeepFin.exe`（旧内核自动关闭 Chromium 沙箱）；`start.bat` 启动桌面版。

### 里程碑 2（创作引擎后端 / 人物图鉴 / 人设口吻 / 自动更新）
- 作品数据模型与 CRUD、导出 TXT/MD、大纲生成（04，SSE）与编辑确认、故事圣经（07 自动抽取更新 + 变更记录 + 滚动摘要）。
- 章节生成（05）、08 四操作（续写/重写/扩写/润色，严格保留/改变边界）、对话式创作（09 意图识别）、版本、一致性自检（06，只报告不改正文）；全自动连写（pause/resume/cancel、幂等跳过已有正文、重启收敛为 interrupted）。
- 人物图鉴（07）：人物卡、提取/刷新、形象图生成（硅基流动，默认 1024x1536、主备模型、失败换尺寸重试）、上传、受控媒体路由、历史图。
- 人设口吻：内置「默认编辑」+ 自定义；`personaReport` / `personaChat` 两个独立开关；只换口吻，不改分析数据/结论/小说正文。
- 自动更新检查：GitHub latest release（8s 超时、24h 缓存、force、404/离线优雅返回、只检查不下载）；`data/update-state.json`。

### 里程碑 1（书库 / 插件 / 模型适配 / 口味分析）
- 原生 TXT（编码识别、章节切分、元信息嗅探）与 EPUB（标准库 zlib 解 ZIP、container/OPF/spine/nav/NCX）解析；`.pdf`/`.docx` 返回 `FORMAT_PLUGIN_REQUIRED` 并引导插件市场。
- 插件框架与市场：`manifest.json` 规范、同进程 ESM 加载、`registerBookFormat`、启停/卸载/回滚、ZIP 安装校验、市场注册表（本地/HTTP）、示例插件 `example-markdown-format`。
- 模型适配层：LLM（非流式、SSE 流式、JSON、超时、重试、错误归一化、`testConnection`、`listModels`）、Embedding（OpenAI 兼容 / 本地）、Image（OpenAI 兼容，硅基流动预设，b64/url 下载保存）。
- 口味分析管线（research 01/02/03）：6–10k 分块 → 01 抽取 → 02 汇总 → `profile.json` + `report.md`；引文逐字校验（重试/降级）；情节类型标签与例句；补充说明最高优先；全局「我的口味」（03）与自动注入；`POST /taste/rebuild`；任务进度（SSE/轮询）。
- 例句库与检索：embedding 向量（可补建）+ 本地 BM25（中文二元组+停用词）/ vector / auto 混合检索。
- 本地 API 与安全：REST + SSE、统一响应与错误、可选 API Token（Bearer；SSE/媒体/导出/资产允许 `?token=`）、Host/Origin 校验、安全头与 CSP、静态防路径穿越。

---

## 配置说明

设置合并顺序：**内置默认值 ← `.env.local` 环境层（仅开发/浏览器模式）← 数据目录 `settings.json`（通过界面/API 保存优先）**。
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

未配置文本模型时，分析/大纲/章节/对话接口返回 `MODEL_NOT_CONFIGURED`（HTTP 400），前端显示引导卡，不会伪造结果；未配置画图 Key 时人物形象图接口给出明确错误。无 embedding 配置或选择 `local` 时，例句检索自动使用本地 BM25。上传图片上限默认 8MB（`security.maxImageBytes`），仅接受 PNG/JPG/WEBP。

接口文档：完整端点/参数/响应/错误码/SSE/鉴权与示例见 [docs/API.md](docs/API.md)（§14 为里程碑 4 图片库/导出/EPUB 插图增补）；插件规范见 [docs/PLUGINS.md](docs/PLUGINS.md)。

---

## 使用须知与注意事项

请在安装和使用前仔细阅读以下内容；继续使用即表示你理解并同意这些事项。

### 1. 数据仅保存在本机
- 所有用户数据只保存在本机数据目录，不上传任何自建服务器，也没有遥测/统计/账号系统。数据位置：
  - **便携版**：`<exe 所在目录>\data`（默认即 `dist\data`）；Chromium 运行缓存/用户数据在 `<exe 所在目录>\.deepfin-runtime`。
  - **NSIS 安装版**：`%APPDATA%\DeepFin\data`。
  - **开发/浏览器模式**（`node server.js` / `npm run desktop`）：项目根 `data/`；可用 `DEEPFIN_DATA_DIR` 覆盖。
- 数据目录包含：`settings.json`（**可能含你填写的模型 API Key 明文，仅本机**）、`books/`（参考书与图片资产）、`taste/`、`projects/`（作品/大纲/章节/版本/故事圣经/消息/图片库）、`plugins/`、`personas.json`、`update-state.json`、`tasks/`。卸载或删除应用不会自动删除数据；如需彻底清除，请手动删除上述数据目录。
- 建议定期自行备份数据目录；清理 `.deepfin-runtime`、临时目录或 `dist\win-unpacked` 不影响数据。
- 请勿把 `data/`、`.env.local`、`dist/data` 提交到 Git 或打包分享；`.gitignore` 已排除这些路径。

### 2. API Key 与账号安全
- 本项目**不内置任何模型密钥**。你需要在设置页（或开发模式的 `.env.local`）自行填写 DeepSeek、硅基流动等服务的 API Key；Key 由你自行保管，费用与配额由你的账号承担。
- 密钥仅保存在本机数据目录的 `settings.json` 或 `.env.local`；设置接口只返回“是否已配置/掩码”，不回显明文；设置页密码框始终为空，留空保存不会覆盖已有 Key。日志与报错会尽量避免输出密钥。
- **不要把 `.env.local`、`settings.json` 或含密钥的截图/日志发给他人或提交到公开仓库**；共用电脑请使用系统账户隔离，或在用完后到设置页「清除 Key」并删除 `.env.local`。
- 本地服务只监听 `127.0.0.1`（回环地址），默认不对外网开放；如启用「API Token」，其他本机应用需携带 `Authorization: Bearer <token>`（部分媒体/导出/SSE GET 支持 `?token=`）。不要把端口反向代理到公网。请只在信任的本机环境中使用。
- 若怀疑 Key 泄露，请立即到对应模型服务商控制台吊销/轮换。

### 3. 上传素材须拥有合法使用权
- 你导入的参考书（TXT/EPUB，含其中的插图）、为同人模式指定的来源原书、上传到书籍/人物图鉴/项目图片库的图片，以及据此生成的大纲、章节、改写内容，都应当是你拥有合法权利或已获授权的素材；**不要导入或传播盗版、侵权、违法内容**。
- 同人续写·改写仅作为个人学习与创作辅助；将 AI 生成或改写的内容用于商业出版、公开发布或分发前，请自行确认原作品授权、著作权、商标、肖像及其他第三方权利，并核实是否违反原作品作者或平台的规则。
- 参考书中的插图仅用于本机阅读/预览显示；导出时不会打包原书插图，口味分析只用文字。

### 4. AI 生成内容的责任
- 文本、大纲、章节、改写、一致性自检、情节建议、人物形象图等均由第三方大模型/画图模型生成或辅助生成，**可能包含错误、事实不准确、逻辑矛盾、风格不符合预期或与既有作品相似的内容**；使用前请人工复核、修改并自行承担最终责任。
- 本工具不保证生成内容的原创性、合法性、可发表性或商业适用性；默认生成内容不代表你的个人观点。请遵守所在地区法律法规、公序良俗及发布平台的规则，不生成或传播违法违规内容，并尊重他人知识产权与隐私。
- 插图与图注不计入章节字数；AI 重写/扩写/润色会把原有插图标记保留到新正文末尾而不保持精确位置；字数为纯文本口径（去空白后的字符数），与部分文字处理软件的统计方式可能不同。

### 5. 第三方模型 / 服务说明
- **文本推理**：仅走官方 DeepSeek API（OpenAI 兼容 `/chat/completions`，默认模型 `deepseek-flash` / `deepseek-v4-pro`）。请求会把你作品内的灵感、大纲、章节正文、故事圣经、参考书相关片段与偏好等发送到 `api.deepseek.com`（或你在设置中自定义的 Base URL），请了解并遵守 DeepSeek 的服务条款与隐私政策。
- **画图**：仅走硅基流动 API（预设 `https://api.siliconflow.cn/v1`，默认模型 `Tongyi-MAI/Z-Image-Turbo`，备用 `Kwai-Kolors/Kolors`；可自定义 OpenAI 兼容端点）。请求会把人物设定、场景/形象提示词发送给该服务。
- **Embedding**：默认走硅基流动 `BAAI/bge-m3`，可改为自定义 OpenAI 兼容服务或选择本地关键词检索（`local` 不上传）。
- **网络访问**：本软件不包含遥测，但运行时除上述模型/Embedding/画图服务外，还可能访问：`127.0.0.1` 本地服务；已配置的插件市场注册表地址（安装/刷新插件）；自动更新检查时的 `api.github.com`（见下）；从模型/插件返回的图片 URL（如画图结果）。请在防火墙/代理环境中自行放行或禁止；离线时除模型相关功能外其余功能可用。
- 第三方服务可用性、价格、模型名称与政策由服务商决定，可能随时变动；本项目不对第三方服务作任何担保。请自行阅读并同意各服务商的条款。

### 6. 自动更新行为
- 默认开启 `autoUpdateCheck`：应用启动时**非阻塞**检查一次，此后每 24 小时检查一次（`https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest`，带 User-Agent 与 8 秒超时），结果缓存在 `data/update-state.json`。
- 自动检查**只查询并展示**是否有新版本、更新说明与 Release 链接；**不会自动下载、不会覆盖安装、不会修改程序**。你可以到设置页关闭自动检查，或点击「立即检查」（`GET /api/v1/update/check?force=1`）手动刷新；仓库暂无 Release（404）或离线时会优雅显示「暂无发布版本」/「离线」，不报错弹窗。
- 是否更新由你自行决定：下载前请核对 GitHub Releases 页面与签名/哈希（当前构建**未做代码签名**）；更新不会删除你的数据目录，但重大版本仍建议先备份数据。

### 7. 其他使用提醒
- **系统与兼容**：桌面版仅提供 Windows x64 构建并在本机 Windows Server 2019（17763）上实测；较旧内核直接用便携版可能因 Chromium 沙箱无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat` 启动（启动器只在 OS build < 19041 时关闭子进程沙箱，现代 Windows 10 2004+/11 保持沙箱）。未在 macOS/Linux/Firefox/Safari 上测试。
- **便携版启动较慢**：每次启动需解压单文件到临时目录（本机约 30 秒）；数据在 `dist\data`，请勿把便携版放在只读/受管目录。
- **插件**：v1 插件与宿主同进程运行，`permissions` 仅用于展示声明，不是安全沙箱；只安装你信任的插件。示例市场中的 PDF/DOCX 条目目前仅为占位说明，尚无解析实现。
- **格式支持**：原生支持 TXT 与 EPUB（不加密/无 DRM、非 ZIP64；EPUB 导入会解析光栅插图，SVG/远程图片跳过）；PDF/DOCX 需插件（当前未上架）。导出 EPUB 为 EPUB 3 结构（自实现打包器），如阅读器显示异常请尝试 MD-ZIP 或 TXT。
- **内容占用**：长篇作品、多张插图、多个版本会占用磁盘；版本每章最多保留最近 200 个，单张上传图片默认不超过 8MB；删除作品/图片/书籍不可撤销。
- **合规与年龄**：请根据所在地区法律法规与平台规则设置合适的尺度；不要生成违法或侵害他人权益的内容。

### 8. 许可证（非商业）
- 本项目以 **[PolyForm Noncommercial License 1.0.0](LICENSE)** 发布：仅允许非商业用途使用、修改与分发（许可全文见 `LICENSE`）。任何商业用途（包括销售、收费服务、商业产品集成等）需另行取得许可；请阅读许可证全文并以它为准。
- 最终开源仓库地址：`github.com/Gen1us1337/DeepFin`（当前本地仓库，未配置远端、未推送）。第三方依赖（Electron 等）与其组件遵循各自许可证；`design/`、`research/` 目录为项目只读设计/研究资料。

---

## 开发与测试

```powershell
npm.cmd test               # 自动化测试（node:test，87 个用例；临时数据目录 + 本机 mock 上游，不访问真实模型）
npm.cmd run smoke:ui       # 正式前端浏览器 E2E（无头 Edge + CDP；29 步；截图到 docs/screenshots/；约 80~95s）
npm.cmd run smoke:desktop  # 打包后 .exe 真实启动自测（启动器→便携版→Electron 窗口；7 步；约 60~90s）
npm.cmd run smoke:real     # 真实 API 小成本冒烟（口味分析 DeepSeek 01→02→03 + bge-m3；【里程碑 1/2 使用，本轮未跑】）
npm.cmd run smoke:creative # 真实创作引擎冒烟（DeepSeek 04/05/08/06/07 + 1 张形象图；【里程碑 2 使用，本轮未跑】）
npm.cmd run build:market   # 重新打包示例插件并生成 examples/market/registry.json
npm.cmd run build:win      # 重新打包 Windows 桌面版（图标 → 安装包/便携版 → 启动器）
```

- **`npm test`（本轮 87 个用例，全部通过，约 41s）**：里程碑 1（55）+ 里程碑 2（24）+ 里程碑 3 `frontend-api.test.mjs`（4）+ 里程碑 4 `studio.test.mjs`（4：插图标记纯函数；图片库上传校验/章节插图/字数/版本与人物图同库；单章 TXT + 全书 TXT/MD/MD-ZIP/EPUB 结构·转义·无 AI 调用；含图 EPUB 导入 + 原书插图受控访问 + 口味分析纯文本）。全部使用 `tests/.tmp/` 临时目录与本机 mock 上游，不调用真实外网/模型。
- **`smoke:ui`（本轮 29/29 通过，94.4s（此前一次 80.6s），25 张截图）**：真实后端 + 本机 mock 模型上游 + 无头 Edge（CDP）。覆盖 M3 全部页面流程（导入 TXT、PDF→插件市场、分析取消→重跑、报告/补充/手动编辑档案、CTA、我的口味、设置六区/测试连接/人设/更新检查/外观/API Token、插件安装/禁用/启用/卸载、路由与主题）以及 M4 创作台全流程：模式/节奏保存与来源书选择 → 生成 5 章大纲（SSE）→ 确认 → 快捷指令写章 → 对话改写 → 草稿卡阅读 → 编辑章节上传图+从图库选图+改图注/宽度 → 保存（2 图实际加载、字数不计图）→ 版本并排对比与恢复 → 一致性自检「需改」+按建议修 → 润色 → 导出本章 TXT → 人物详情/生成形象图/上传 → 大纲增删改重确认 → 故事圣经编辑/更新 → 全自动连写（开始/暂停/继续/取消/重启完成 5 章）→ 导出 EPUB（toast + 后端 txt/md/mdzip/epub 均为 5 章、EPUB 结构校验）→ 导入含图 EPUB「图说雾港」并在单书页看到 2 张原书插图实际加载。运行期 JS 异常 0、console.error 0、CSP 违规 0；结果写 `tests/smoke/last-ui-result.json`（gitignore）。
- **`smoke:desktop`（本轮 7/7 通过；见 [docs/DESKTOP.md §8](docs/DESKTOP.md)）**：默认用 `dist\知鱼 DeepFin.exe` 启动真实桌面窗口（CDP 验证）：标题/品牌/侧栏、preload 只读标志且未暴露 `require/process`、便携模式 `packaged=true`、数据目录 `dist\data`、真实导入 TXT 落盘、设置页读取且密钥不回显、**在桌面窗口内载入示例数据→新建作品→进入对话式创作台并落盘**、关闭窗口后进程退出与端口释放。结果 `tests/smoke/last-desktop-result.json`（gitignore）；截图 `docs/screenshots/desktop-exe-{library,settings,studio}.png`。
- **真实 API 成本**：本轮（里程碑 4）真实 DeepSeek/硅基流动调用 **0 次**（UI/桌面自测全部走本机 mock 上游；未跑真实冒烟，符合本轮预算 0 的要求）。历史真实冒烟记录：里程碑 2 `smoke:creative` 13/13 步通过、116.4s（DeepSeek 7 次 + 1 张 Z-Image-Turbo，详见 `docs/ARCHITECTURE.md §16.10`）；里程碑 1 `smoke:real` 记录见 `docs/ARCHITECTURE.md`。
- 测试辅助会关闭 `fsync`（仅测试环境；仍用临时文件 + 原子 rename），避免慢磁盘拖慢测试。
- 开发规范（**每次新建/修改代码或重要文件必须同步更新 `structure/` 下对应 `.md` 与根目录 `structures.md`**、密钥/数据不入库、提示词/设计要求、结构文档写法、提交检查清单等）见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 与 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md)。`structure/` 共 124 份逐文件文档，`structures.md` 为总索引。

---

## 目录结构

```
DeepFin/
├─ server.js                  服务入口（加载 .env.local → createApp → 监听 127.0.0.1；浏览器/开发模式）
├─ start.bat                  Windows 启动脚本（优先已构建桌面程序/启动器，其次开发模式 Electron；保留 node server.js 说明）
├─ package.json / package-lock.json / LICENSE / .gitignore / README.md / structures.md
├─ electron/                  桌面外壳：main.cjs（单实例/后端装配/窗口/安全/退出）、preload.cjs（最小只读标志）
├─ public/                    正式单页应用（原生 HTML/CSS/ES Modules，无构建、无外链）
│  ├─ index.html / styles.css（原型基线） / styles.app.css（页面与创作台补充） / favicon.svg
│  └─ js/                     api / app / theme / router / store / ui / icons / importModal / workModal /
│                             content（M4 正文/插图）/ download（M4 下载）/ imagePicker（M4 图片选择器）/ pages/*
│      pages/                 library / book / taste / works / work（M4 对话式创作台）/ settings / plugins
├─ src/                       后端（零第三方运行时依赖）
│  ├─ app.js                  createApp：依赖装配/HTTP 生命周期/鉴权/静态服务
│  ├─ core/                   错误码、任务、ZIP、工具、流式/SSE 等
│  ├─ config/                 默认值、设置存储、.env 加载、脱敏
│  ├─ books/                  TXT/EPUB 解析（含 M4 插图资产）、章节切分、导入服务
│  ├─ storage/                书库 bookStore（含 assets）、作品 projectStore（含 images/story-bible/versions）
│  ├─ plugins/                插件框架、加载、安装、市场
│  ├─ models/                 LLM / Embedding / Image 适配器
│  ├─ retrieval/              关键词 BM25/向量/混合检索与例句库
│  ├─ taste/                  口味分析（01/02/03）、全局画像、报告、手动编辑档案
│  ├─ creation/               作品/大纲/章节/对话/一致性/故事圣经/自动连写/人物/人设口吻
│  │                          + M4：contentMarkdown.js、projectImages.js、exporter.js（EPUB 等）
│  ├─ update/                 自动更新检查
│  └─ api/                    routes.js、routes.projects.js、routes.creation.js、校验/流式工具
├─ examples/                  示例插件与市场注册表（example-markdown-format；deepfin.pdf/docx 占位）
├─ scripts/                   build-market.mjs、make-icon.mjs、run-desktop.mjs、build-launcher.mjs、launcher/DeepFinLauncher.cs
├─ build/                     应用图标（icon.ico 多尺寸、icon.png；由 make-icon.mjs 生成，入库）
├─ tests/                     node:test 自动化（含 studio.test.mjs）、helpers、真实冒烟、ui/（cdp.mjs、real-ui.mjs、desktop-smoke.mjs）
├─ docs/                      FRONTEND.md、DESKTOP.md、API.md、ARCHITECTURE.md、DEVELOPMENT.md、PLUGINS.md、STRUCTURE_GUIDE.md、screenshots/
├─ structure/                 逐文件结构说明（与代码同步；见 structures.md；共 124 份）
├─ design/                    已审批设计资料与交互原型（只读基线，未修改）
├─ research/                  提示词研究草案（只读；01/02/03/04~09 已落地）
├─ data/                      开发/浏览器模式运行时数据（gitignore；首次启动自动创建）
└─ dist/                      桌面构建产物（gitignore；npm run build:win 生成）
```

桌面版数据目录：便携版 `<exe 所在目录>\data`（= 本仓库 `dist\data`）；NSIS 安装版 `%APPDATA%\DeepFin\data`；开发模式 `<项目根>\data`；`DEEPFIN_DATA_DIR` 可覆盖。数据布局（全部本机）：

```
data/
├─ settings.json              保存的设置（含密钥时仅存本机，不入库）
├─ books/<bookId>/            meta.json、source.<ext>、chapters.json、profile.json、extractions.json、report.md、vectors.json、
│                             assets/<assetId>.<ext> + assets.json（M4：原书插图）
├─ taste/global.json          全局「我的口味」画像 + 全局补充说明
├─ taste/examples.json        例句库（含向量与元数据，全局）
├─ tasks/<taskId>.json        后台任务状态（重启后运行中任务标记 interrupted；可取消任务终态 cancelled）
├─ plugins/<pluginId>/        已安装插件 + plugins-state.json
├─ images/                    画图适配器的临时图片
├─ projects/<projectId>/      project.json、outline.json、story-bible.json、chapters.json、summary.json、messages.json、
│                             autowrite.json、versions/<cid>.json、images.json + images/<file>（M4 项目图片库）
├─ personas.json              人设（内置「默认编辑」+ 自定义）
└─ update-state.json          自动更新检查缓存（24h）
```

---

## 文档

- [docs/FRONTEND.md](docs/FRONTEND.md) — 前端：路由/模块/组件/数据流、页面要点、交互约定、自测、截图、已知限制（**§9 为里程碑 4 创作台**）
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版：Electron 架构、数据/userData 目录、构建与排障、沙箱兼容、打包后实测记录（**§8 为里程碑 4 重新打包与实测**）
- [docs/API.md](docs/API.md) — 本地 API 完整文档（**§14 为里程碑 4：插图标记、图片库、导出增强、含图 EPUB 导入、错误码**）
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、模块职责、数据流、存储布局、并发与安全边界（**§18 为里程碑 4**）
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、manifest、市场注册表格式、示例插件
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（structure 同步、密钥/数据边界、模型通道、测试与截图约定；**§14 为里程碑 4 约定**）
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — `structure/` 文档规范与映射
- [structures.md](structures.md) — `structure/` 总索引与总说明（124 份文档；含里程碑 4 新增/同步清单）
- [design/README.md](design/README.md)、[research/README.md](research/README.md) — 设计与提示词研究基线（只读）

---

## 尚未包含 / 留待后续

- **画图工坊**（下一里程碑，用户已确认需求、排在 M4 之后紧接着做）：独立侧栏入口「画图工坊」；对象为作品主要人物（故事圣经/人物图鉴）与自由创作；AI 先写可编辑的「画面情节描述」；画风预设（二次元分类 + 水墨/国风/写实/水彩/油画/像素/赛博等）+ 用户提示词优先 + 作品默认画风；记录 prompt/画风/情节描述/人物/模型/时间/文件；可重画/编辑描述/删除；直接插入章节或回创作台从图库选；人物图鉴生图复用同一流程。本轮的 `ProjectImageService` 与 `style/prompt/model` 字段已为它预留。
- PDF / DOCX 解析插件实现（当前仅占位条目）；插件沙箱与权限隔离（v1 为同进程加载）。
- 全局口味分析/归纳的暂停（仅取消）、并发分析队列限流；自动连写进程重启后的自动续跑（当前收敛为 interrupted，需再次发起）。
- 真实 API 冒烟在本轮未重跑（成本控制）；独立 `epubcheck` 校验；图片库 `width/height` 解析与图片管理界面（改图注/删除仅在图片选择器内提供改图注与上传）。
- 桌面的自动下载更新（当前只检查并展示 Release 链接）、代码签名、托盘/开机自启；NSIS 安装包的自动化安装测试。

## 已知限制（如实说明）

- **前端/桌面**：只在 Chromium/Edge 与 Windows 上验证；无 Firefox/Safari/macOS/Linux 测试。无后端分页（书库限 500、作品限 200、图片选择器一次列出全部图片）。主题不跟随系统；首次加载可能有极短亮色闪烁。便携版每次启动需解压（本机约 30 秒）。NSIS 安装包仅构建、未做真实安装/卸载自动化测试。
- **沙箱兼容**：启动器仅在 OS build < 19041 时对子进程关闭 Chromium 沙箱（如本机 Windows Server 2019 17763，否则窗口进程启动即崩溃）；现代 Windows 10 2004+/11 保持沙箱开启。旧内核直接双击原始便携版可能无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat`。
- **桌面配置**：打包版不读取 `.env.local`；首次使用需在设置页填写模型 Key（或在数据目录预置 `settings.json`）。`%APPDATA%` 不可写的受限环境中安装版可能无法启动（改用便携版或 `DEEPFIN_DATA_DIR`）。
- **创作台/插图**：单章导出仅 TXT；MD 单文件不内嵌图片（自包含用 MD-ZIP/EPUB）；EPUB 为自实现打包器（测试校验 ZIP 结构、首条 `mimetype` 未压缩、XML 转义、图片条目，未跑独立 epubcheck）；插图与图注不计字数；AI 重写/扩写/润色把原图标记保留到新正文末尾；插图按段落之后插入（非字符级夹注）；上传仅 PNG/JPG/WEBP 且默认 ≤8MB（GIF/SVG 拒绝）；图片库 `width/height` 暂为 null；全自动连写轮询间隔 1.3s；创作台在 1100px 宽度下窄列可用但更窄未做单栏折叠。
- **导入/导出**：EPUB 导入不支持加密/DRM、ZIP64、非 UTF-8 OPF/正文；图片仅导入 PNG/JPG/GIF/WEBP（每本 ≤200 张、单张 ≤5MB、总 ≤30MB），SVG/远程/`data:` 图片跳过并 warning；TXT 的插图占位符为 `[插图：图注]`/`[插图]`。导入/导出均为确定性代码，不调用模型。
- **插件**：与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **口味分析**：分块重叠为上一块末尾固定字数（可能从句子中间开始），引文校验对照整本书；汇总分块超过 24 个时均匀抽样送入 02；全局画像自动更新在每次单书分析结束前串行执行，未做重试队列。示例数据（`sample:true`）不参与真实分析注入、03 聚合与默认例句检索。
- **创作引擎**：手动生成/对话改写不自动跑自检或更新圣经（仅自动连写按设置执行）；`deepseek-flash` 为思考型模型、响应较慢，章节字数可能低于目标（仅 warnings 不硬截断）；滚动摘要可能滞后于手动生成的最新章。`personaReport` 开启后 `overall`/`summary` 为口吻包装文字（≤300 字），原文字保存在 `overallOriginal`/`summaryOriginal`，结构化字段不变。
- **模型**：输出质量依赖上游；代码只保证结构清洗、引文/JSON 校验与降级标注。本轮真实 API 调用为 0（UI/桌面自测全部 mock），真实链路记录来自里程碑 1/2 历史冒烟。
- **测试**：E2E 依赖 `data-*` 选择器与 mock 上游行为；自测数据为 mock 示例，不含真实密钥/用户数据。

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)（非商业用途）。最终开源仓库：`github.com/Gen1us1337/DeepFin`。本轮只做本地 git 提交，**未添加远端、未推送到 GitHub**。
