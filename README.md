# 知鱼 DeepFin

> 本地优先的 AI 小说创作工作台。把喜欢的口味，写进下一本书。
>
> 英文名 **DeepFin** · 中文名 **知鱼** · 许可证 [PolyForm Noncommercial 1.0.0](LICENSE)

知鱼 DeepFin 是一个只在本机运行的 AI 小说创作工作台：读你喜欢的书、理解你的口味，再按你的口味陪你写下去。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测，不需要登录。

> **DeepFin** (知鱼) is a local-first AI novel-writing workbench for Windows and the browser: import and analyze the books you love, build a taste profile, then plan, draft, illustrate and export your own novels. All user data stays on your machine (`127.0.0.1` only, no telemetry, no login). Released under PolyForm Noncommercial 1.0.0.

**当前版本：v0.1.0（里程碑 6 · 发布准备已完成）** — 导入分析 → 口味画像 → 对话式创作 → 画图工坊 → 章节插图 → 导出 TXT/MD/EPUB 的完整本地工作流；Windows 桌面版（启动器 / 便携版 / NSIS 安装包）。变更记录见 [CHANGELOG.md](CHANGELOG.md)，发布说明与校验值见 [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md)。

> **v0.2.0 进行中（阶段 1 + 阶段 2，2027-01-01；package.json 为 0.2.0，尚未重新打包 exe）**：
> - **阶段 2 · 单书分析 v2**：默认「逐章分析」（相邻短章 ≤1500 字合并为一批、每批 ≤6000 字一次调用后按章逐字校验并回填；并发 1–4 默认 3；每章完成即写 `chapter-analyses.json` 检查点）；保留「整本分析」（原 01/02 流程）；单章/批量分析（`POST /books/:id/chapters/:index/analyze`、`POST /books/:id/chapters/analyze`）不自动总评、只标 `profileStale`；「立即总评」（`POST /books/:id/summarize`，≥1 章完成即可，全部完成时自动总评）；取消/失败/重启后保留检查点，「继续分析」只补未完成章节，「重新开始」清空重做；`lastRun.usage` 记录调用次数/tokens/向量次数/耗时，书页显示「N 次调用 · 输入 X / 输出 Y tokens · 用时 Z 秒」；TaskManager 进度写盘节流（默认 1s，SSE 仍即时）。
> - **阶段 2 · 文笔增强 S1–S6**：S1 文笔硬指标（纯本地：句长/对话占比/标点/人称/比喻/成语文言/高频意象/章末钩子 → `styleMetrics.json` + 报告「文笔指纹」）；S2 文风打分 10 维 0–10 分 + 权重 + 依据 + 引文（报告分数条，可手动编辑）；S3 场景化例句（11 种 `sceneType`，例句库/检索按场景过滤，写作上下文优先同场景例句）；S4 AI 腔/套路词（内置 96 词可改/恢复默认，确定性扫描展示命中与上下文，生成/润色/重写提示词自动附带「避免套路词」约束）；S5 文风贴合度自评（新任务 `style.fit`，默认关；本地 5 项硬指标对比 + 可选 LLM 评审，自动/手动评估写 `chapter.styleFit`）；S6 视角/角色口吻档案（`profile.povStyles`，报告折叠卡，写作上下文按大纲人物注入口吻与例句）。
> - **阶段 2 · UI**：单书页三 tab「口味报告 / 章节分析 / 关键词找情节（占位）」；头部主按钮按状态切换 + 分析方式下拉 + 分析选项（短章合并/阈值/并发/本次模型覆盖/S1·S5 快捷开关）+「立即总评」（过期高亮）；章节分析 tab 进度摘要/筛选/搜索/分批列表（每批 100 章）/单章分析/展开详情；报告新增文笔指纹、文风打分、视角口吻卡片与过期提示；设置页新增「分析与文笔」分区；创作台章节视图显示套路词检测与文风贴合度评分/重评。
> - **阶段 2 验证**：`npm test` 113/113；浏览器 E2E `real-ui.mjs` 37/37（CSP/console.error/JS 异常 0）；真实 DeepSeek 逐章冒烟 `npm run smoke:chapter` 7/7（7 次文本调用，含 1 次重试；输入 15,208 / 输出 24,532 tokens）。详见 [docs/API.md §17](docs/API.md)、[docs/ARCHITECTURE.md §22](docs/ARCHITECTURE.md)、[docs/FRONTEND.md §12](docs/FRONTEND.md)、[docs/DEVELOPMENT.md §18](docs/DEVELOPMENT.md)、[docs/MODELS.md §9](docs/MODELS.md)。
>
> **阶段 1（2026-12-31）**：
> - 设置页「模型与思考」重构：多提供商通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义；模型能力标签自动识别 + 手动改；测试连接、拉取模型勾选、Key 掩码/`__KEEP__`/清除）、15 个任务按能力分配模型（含预留 `keywords.suggest`）、思考强度滑块（Auto + Off/Low/High/Max + ↺，DeepSeek 官方参数经 10 次极小请求实测：`auto` 不传、`off→reasoning_effort:none`、`low/high/max` 同值；其他通道尽力映射/不支持自动忽略）。
> - 临时切换（override，不落盘）：创作台输入框旁「本次模型」、画图工坊/人物生图前「本次画图模型」、单书分析选项「本次抽取/总评模型与思考档」；`POST /channels/test`、`POST /channels/fetch-models`、`GET /model-catalog` 新接口；旧 `textModel/imageModel/embedding` 配置首次加载自动迁移成通道（不丢 Key、不重复）；错误码 `MODEL_CAPABILITY_MISMATCH` 等。
> - 主题自动保存 + 跟随系统：`settings.theme` 为权威（`light/dark/system`），外观三卡片即点即存（无保存按钮），localStorage 仅首帧缓存；系统外观变化实时跟随；Electron 标题栏/窗口颜色随主题。
> - Electron 无边框圆角窗口：透明窗口 + 根容器圆角 + 自绘标题栏（小鱼图标、「知鱼 DeepFin」、拖拽区、最小化/最大化↔还原/关闭；双击标题栏切换；最大化去圆角）；本机 Windows Server 2019 开发模式 Electron 实测通过（`tests/ui/desktop-dev.mjs` 7/7，截图 `desktop-window-*`），**本轮未重新打包 exe**，`dist/` 仍为 v0.1.0 构建；最终阶段统一打包并复测。
> - 详细说明：[docs/MODELS.md](docs/MODELS.md)、[docs/API.md §16](docs/API.md)、[docs/FRONTEND.md §11](docs/FRONTEND.md)、[docs/DESKTOP.md §11](docs/DESKTOP.md)、[docs/DEVELOPMENT.md §17](docs/DEVELOPMENT.md)。「按任务分配」现为 16 个任务（新增 `style.fit`）。

**v0.1.0 核心能力一览**（详细见下方「功能特性」）：
- 参考书库（TXT / EPUB 原生解析，PDF/DOCX 走插件占位）→ 单书口味分析（01/02）→ 「我的口味」全局画像（03）+ 例句库（向量/本地关键词/混合检索）。
- 对话式创作台（`#/work/<id>`）：大纲生成/编辑/确认、对话写章与改写、章节在线编辑与选段插图、版本对比/恢复、一致性自检与按建议修、故事圣经、人物图鉴、全自动连写、单章/全书导出 TXT、MD、MD-ZIP、EPUB 3。
- 画图工坊（`#/art`）：给作品人物或自由创作出图，AI 写可编辑画面情节描述，15 个画风预设（含 6 个二次元）+ 用户画风提示词优先 + 作品默认画风，项目图片库、插入章节、人物图鉴形象图联动。
- 参考书 EPUB 导入插图并试读显示；插件市场；亮/暗双主题；人设口吻（只换口吻不改数据/正文）；API Token；自动更新检查（只检查不自动覆盖）。

- **画图工坊（`#/art`，侧栏第 6 个主导航）**：按作品选择主要人物（来自故事圣经/人物图鉴；没有人物可一键「提取人物」）或「自由创作」；AI 先写一段约 80–200 字、**可随意修改**的「画面情节描述」（人物模式参考人物设定/外貌/作品大纲/可选参考章节/补充想法；自由创作可让 AI 把已有描述写得更具体）；**15 个画风预设**（二次元：国风二次元、日系二次元、赛璐璐、厚涂二次元、韩系半厚涂、二次元立绘；常见：水墨、国风工笔、写实摄影、水彩、油画、像素、赛博朋克、暗黑幻想、绘本），点预设填入画风提示词后可自由改写/追加，**用户自己的画风提示词优先级最高**；可把当前画风「设为当前作品默认画风」/清除，之后该作品生成自动带出；竖图 1024×1536 / 方图 1024×1024 / 横图 1536×1024；走设置里的画图模型（预设硅基流动 Z-Image-Turbo，失败自动备用 Kolors）。生成结果展示在右侧：可放大、编辑并保存图注/画面情节描述、**重画**（同描述/画风再生成一张）、复制描述、下载、删除、**插入到章节**（选章节 → 文末追加图片标记并生成新版本，之后可去章节编辑微调）。下方项目图片库含全部图片（人物图/自由创作/本地上传/人物形象图），可筛选、点开详情、上传本地图（PNG/JPG/WEBP）；记录画风/预设/用户提示词/最终 prompt/模型/宽高/时间/来源。未配置画图模型时明确引导去设置；未配置文本模型时仍可手写描述再画图。详见 [docs/FRONTEND.md §10](docs/FRONTEND.md) 与 [docs/API.md §15](docs/API.md)。
- **人物图鉴联动**：创作台人物详情里的「生成形象图」也走新流程——可先生成/修改「画面情节描述」、选择画风预设与提示词，再出图作为该人物当前形象图并进入同一项目图片库（`source:'character'`）；「上传本地图片」保持可用。
- **图片库扩展**：新增 `sceneDescription`（画面情节描述）、`styleName/stylePrompt/stylePresetId`、`requestedModel/fallbackUsed/size/aspect/freeform`、真实 `width/height`（PNG/JPEG/WEBP/GIF 头解析）；`PATCH /images/:id` 可改图注与情节描述；图片库与人物图鉴/章节插图/导出继续共用。
- **Windows 桌面版**：`dist\知鱼 DeepFin.exe`（启动器）/ `dist\DeepFin-0.1.0-portable.exe`（免安装便携版）/ `dist\DeepFin-Setup-0.1.0.exe`（NSIS 安装包）已按里程碑 5 重新打包；启动器→便携版实测可进入创作台与画图工坊（见 [docs/DESKTOP.md §9](docs/DESKTOP.md)）。
- **此前里程碑仍全部可用**：对话式创作台（章节编辑、选段插图、版本、一致性自检、全自动连写、单章/全书 TXT/MD/MD-ZIP/EPUB 导出、含图 EPUB 导入）、正式前端各页面（参考书库/口味报告/我的口味/我的作品/设置/插件市场）、创作引擎后端、口味分析、插件框架等。

![参考书库（亮色）](docs/screenshots/light-library.png)
![画图工坊（亮色）](docs/screenshots/light-art-main.png)
![画图工坊 · 图库（亮色）](docs/screenshots/light-art-gallery.png)
![画图工坊 · 图片详情（暗色）](docs/screenshots/dark-art-detail.png)
![画图工坊 · 插入章节（暗色）](docs/screenshots/dark-art-insert.png)
![对话式创作台 · 对话（亮色）](docs/screenshots/light-studio-chat.png)
![章节在线编辑 · 插图（亮色）](docs/screenshots/light-studio-edit.png)
![桌面 exe 实测：进入画图工坊](docs/screenshots/desktop-exe-art.png)
![v0.2.0 设置 · 模型与思考（亮色）](docs/screenshots/light-settings.png)
![v0.2.0 设置 · 任务分配与思考滑条（暗色）](docs/screenshots/dark-settings.png)
![v0.2.0 单书本次分析选项（亮色）](docs/screenshots/light-book-analysis-override.png)
![v0.2.0 创作台本次模型（亮色）](docs/screenshots/light-studio-override.png)
![v0.2.0 桌面圆角窗口 + 自绘标题栏（亮色，开发模式 Electron）](docs/screenshots/desktop-window-light-library.png)
![v0.2.0 桌面圆角窗口 · 设置页（暗色，开发模式 Electron）](docs/screenshots/desktop-window-dark-settings.png)
![v0.2.0 阶段 2 单书页 · 章节分析 tab（亮色）](docs/screenshots/light-book-chapters.png)
![v0.2.0 阶段 2 单书页 · 文笔指纹 / 文风打分 / 视角口吻（暗色）](docs/screenshots/dark-book-report-style.png)

`docs/screenshots/` 共 51 张：亮/暗各 6 页基础截图（书库、口味报告/单书页、我的口味、我的作品、设置、插件市场）+ 新建作品弹窗 + 单书本次分析选项 + 单书文笔指纹/文风打分/视角口吻 + 单书章节分析（展开详情）+ 创作台 6 视角（对话、本次模型、阅读含插图、编辑含插图、人物详情、导出菜单）+ 画图工坊 4 视角（主页、图库、图片详情、插入弹窗），合计亮/暗 40 张 + 新建后创作台空态 1 张 = 41 张浏览器截图；另 4 张桌面 exe（v0.1.0 构建实测：书库、设置、创作台、画图工坊）与 6 张 v0.2.0 阶段 1 开发模式 Electron 窗口截图（`desktop-window-{light,dark}-{library,studio,settings}.png`，含自绘标题栏与透明圆角，窗口 1440×860 透明角 alpha=0）。**截图均为 mock 上游生成的示例图（品牌小鱼图标）或测试数据**；真实模型生图见 `tests/smoke/last-art-image.png`（gitignore，不入库）。自测数据不含真实密钥或用户数据。

---

## 快速开始

### 方式 A：Windows 桌面版（推荐）

**下载与安装（GitHub Release 附件，v0.1.0）**：到 GitHub Releases 页面（`github.com/Gen1us1337/DeepFin/releases`）下载附件。推荐下载 `DeepFin-0.1.0-portable.exe`（便携版）或 `DeepFin-Setup-0.1.0.exe`（安装包）；`DeepFin.exe` 是启动器，需与便携版放在同一目录后双击。当前本地构建产物位于项目 `dist/`（已 gitignore），文件名与大小见下表。三者的 SHA256 与发布说明见 [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md)。

| Release 附件 | 用途 | 数据目录 | 备注 |
|---|---|---|---|
| `DeepFin.exe`（启动器，14 KB；本地构建文件名为 `知鱼 DeepFin.exe`） | **推荐双击**：启动同目录的便携版；在旧版 Windows（OS build < 19041，如 Windows Server 2019）自动关闭 Chromium 沙箱以兼容，现代 Windows 保持沙箱 | 同便携版 | 需与 `DeepFin-0.1.0-portable.exe` 放在同一目录；GitHub 会把附件名规范化为 ASCII（中文名变成 `DeepFin.exe`），与本地 `dist\知鱼 DeepFin.exe` 是同一文件 |
| `DeepFin-0.1.0-portable.exe`（免安装便携版，约 76.5 MB） | 单文件绿色版，解压到临时目录运行，不写安装信息 | `<exe 所在目录>\data`（如 `dist\data`）；Chromium 运行缓存在 `<exe 所在目录>\.deepfin-runtime` | 首次启动解压较慢（本机约 30 秒）；旧内核请用启动器启动 |
| `DeepFin-Setup-0.1.0.exe`（NSIS 安装包，约 83.6 MB） | 安装向导：可选目录、当前用户、创建快捷方式 | `%APPDATA%\DeepFin\data` | 需要管理员权限时不勾选 per-machine 即可当前用户安装；未做代码签名 |

- **未签名提示**：三个 exe 均未做代码签名，Windows SmartScreen 可能提示「未知发布者」→ 点击「更多信息 → 仍要运行」；如不放心可自行核对 Release Notes 中的 SHA256。
- 直接双击 `知鱼 DeepFin.exe`（或 `DeepFin-0.1.0-portable.exe`），或运行项目根 `start.bat`（优先已构建桌面程序/启动器，其次开发模式 Electron）。
- 便携版首次启动需要解压到临时目录（本机约 30 秒），请耐心等待窗口出现；**数据**在 `data\`，`.deepfin-runtime\` 是 Chromium 运行缓存（两者都不入库；删除即恢复初始状态）。
- 桌面版模型配置来自设置页（写入数据目录 `settings.json`）；**打包版不读取 `.env.local`**（也不会把它打进 exe）。首次使用请到「设置 → 模型 API」填写文本/画图/Embedding 的 Key，或先载入示例数据看界面。
- 安装版卸载不会自动删除 `%APPDATA%\DeepFin\data`（避免误删作品）；如需彻底清除请手动删除该数据目录。

在当前项目根已构建后的产物（`dist/`，已 gitignore）：

| 入口 | 说明 | 大小（字节） |
|---|---|---|
| `dist\知鱼 DeepFin.exe` | **推荐双击**：启动器（现代 Windows 原样启动便携版；旧内核如 Windows Server 2019 自动处理 Chromium 沙箱兼容） | 14 KB（14,336） |
| `dist\DeepFin-0.1.0-portable.exe` | 免安装便携版（单文件；数据写在 exe 同目录 `data\`） | 76.54 MB（80,254,346） |
| `dist\DeepFin-Setup-0.1.0.exe` | NSIS 安装包（非一键、可选目录、当前用户；数据默认 `%APPDATA%\DeepFin\data`） | 83.62 MB（87,682,124） |
| `dist\win-unpacked\知鱼 DeepFin.exe` | 解包版（调试/自测用） | — |

> 最终构建 SHA256（小写十六进制）：启动器 `f5ec4f76460c1b059337f7bce30bcbfd4102280b626612818530f7eb4b14f447`；便携版 `9e1236f4b8d2a064adbd083cf916ec09ac4deffeb0a8e4a9600b7b97a5039942`；安装包 `a817e68eb75a4a4f7e04f1cd29aef823c8bcf920cb64e39b8f9377732543bec2`。发布时间/构建时间 2026-12-27（安装包 17:12:26、便携版 17:17:51、启动器 17:17:54）。

> 本地构建产物即上表 `dist\` 下三个 exe（`dist\` 不入库）；在项目根运行 `start.bat` 也会优先启动已构建的桌面程序/启动器，其次开发模式 Electron。

从源码重新构建（需要 Node.js ≥ 20 与网络下载 Electron/打包工具；Windows 下 PowerShell 请用 `npm.cmd`）：

```powershell
npm.cmd install
npm.cmd run desktop       # 开发模式 Electron 窗口（数据在项目根 data/）
npm.cmd run build:win     # 生成图标 → 安装包/便携版 → 启动器（输出 dist/）
npm.cmd run smoke:desktop # 打包后 .exe 真实启动自测（8 步，约 60~90s；含进入创作台与画图工坊）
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

### 里程碑 5（画图工坊）
- **画图工坊**（`#/art`）：选作品/人物（或自由创作、无人物时一键提取）；AI 画面情节描述（可编辑，人物+大纲+参考章节+补充想法 / 自由创作具体化）；15 个画风预设 + 用户画风提示词优先；作品默认画风（设为/清除，自动带出）；竖/方/横图；开始画图；结果卡（放大、改图注/情节描述、重画、复制、下载、删除、插入章节）；项目图片库（全部/人物图/自由创作/本地上传筛选、详情弹窗、上传本地图）；未配置模型引导。
- **人物图鉴新流程**：人物详情内「生成画面情节描述」+ 画风 → 「生成形象图」走 `images/generate asPortrait`，更新人物当前/历史形象图并进同一图库；上传本地图保留。
- **后端**：`ArtService`（`artService.js`）+ `prompts.js` 场景描述提示词 + 路由 `GET /art/style-presets`、`POST /projects/:id/scene-description`、`POST /projects/:id/images/generate`、`PUT /projects/:id/art-style`、`POST /projects/:id/images/:imageId/insert`；`PATCH /images/:id` 支持 `sceneDescription`；图片宽高解析（PNG/JPEG/WEBP/GIF 头）；`asPortrait`/`source` 字段；详见 [docs/API.md §15](docs/API.md)。
- **测试**：91 个自动化用例（+4 `tests/art.test.mjs`）、33 步浏览器 E2E（+4 步画图工坊、33 张截图）、8 步桌面 exe 自测（+桌面内进入画图工坊、4 张截图）；真实冒烟 `smoke:art`（deepseek-flash 1 次画面情节描述 + Z-Image-Turbo 1 张竖图；记录见「开发与测试」）。

### 里程碑 4（对话式创作台 / 章节插图 / 导出增强 / EPUB 插图导入）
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
- **测试（里程碑 4 交付时）**：87 个自动化用例（+4 `studio.test.mjs`）、29 步浏览器 E2E（+7 步创作台/插图/版本/右栏/连写/导出/含图 EPUB，25 张截图）、7 步桌面 exe 自测（+桌面内进入创作台，3 张截图）；里程碑 5 在此基础上新增 4 个后端用例、4 步 E2E、1 步桌面自测。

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

### 8. 画图工坊使用说明与注意事项
- **需自行配置画图 API**：画图工坊只使用你在「设置 → 画图模型」配置的服务（预设硅基流动，OpenAI 兼容 `/images/generations`；Z-Image-Turbo 为主模型、Kolors 为备用模型；也可自定义 Base URL/模型/Key）。未配置时「开始画图」会禁用并引导去设置；文本模型未配置时仍可手写画面情节描述后直接画图。生成图片按服务商价格计费（例如 Z-Image-Turbo 约 ¥0.1/张，价格以服务商为准）；**「重画」与重新生成都会再次调用并计费**，失败后的尺寸重试/备用模型也可能增加调用，请留意账户余额与限额。
- **AI 生图内容由模型决定**：生成结果可能不符合预期、存在肢体/五官/文字瑕疵、风格偏差或与描述不完全一致，也可能与既有作品相似；请自行筛选、复核并承担使用责任。请勿生成或传播违法、暴力、色情、仇恨、误导性内容，也不要用于冒充真实人物、伪造证据、侵犯他人肖像权/著作权/商标权或进行虚假宣传。
- **提示词会发送到画图服务**：出图时发送到你所配置的画图服务的内容包括：你编辑后的画面情节描述、画风提示词（含预设文本）、人物设定要点（姓名、定位、身份、外貌、气质）与画质约束；不包含 API Key 之外的账号凭据，也不会上传作品正文全文（参考章节仅在生成「画面情节描述」时作为纯文本节选发送给文本模型）。请阅读对应服务商的条款与隐私政策后再使用。
- **上传与素材**：图库支持上传本地 PNG/JPG/WEBP（≤8MB，按文件头校验）；请确保你拥有这些图片及其中人物肖像、美术作品的使用权。生成的图片保存在本机 `data/projects/<项目ID>/images/` 并登记在 `images.json`；删除图片不可恢复，若该图是人物当前形象图还会解除引用，章节里残留的失效图片标记会在后续读取/保存/导出时自动清理。
- **图片与章节**：插入章节默认插入**本章文末**、宽度「中」，并生成新版本；若章节原为「已写」会变为「草稿」，可在创作台章节编辑里移动图片、修改图注/宽度后再次保存。插图与图注不计入章节字数；导出 TXT 时插图位置输出 `[插图：图注]`/`[插图]`。
- **画风提示词优先级**：点选预设会把预设提示词填入输入框，你可以自由改写或追加；最终提示词里**你输入的自定义部分排在预设之前**（用户优先）；若你把预设原文整段删改，改写后的整段会被当作自定义词，预设原文仍会附在其后。作品默认画风只在你未另行选择画风时自动带出；清除默认画风不影响你当前输入框里的内容。
- **复制/下载**：复制画面情节描述依赖浏览器剪贴板权限（失败时会提示手动选择文本复制）；下载图片通过本机受控媒体路由（启用 API Token 时自动携带令牌）。

### 9. 许可证（非商业）
- 本项目以 **[PolyForm Noncommercial License 1.0.0](LICENSE)** 发布：仅允许非商业用途使用、修改与分发（许可全文见 `LICENSE`）。任何商业用途（包括销售、收费服务、商业产品集成等）需另行取得许可；请阅读许可证全文并以它为准。
- 最终开源仓库地址：`github.com/Gen1us1337/DeepFin`（当前本地仓库，未配置远端、未推送）。第三方依赖（Electron 等）与其组件遵循各自许可证；`design/`、`research/` 目录为项目只读设计/研究资料。

---

## 常见问题（FAQ）

**Q1：首次启动为什么很久才出现窗口？**
便携版是单文件 7z 压缩包，每次启动需先解压到临时目录（本机约 30–40 秒，杀软扫描时更久）；窗口出现后数据在 exe 同目录 `data\`，缓存 `.deepfin-runtime\`。之后启动同样需要解压；不想每次解压请使用 NSIS 安装包或 `win-unpacked`。

**Q2：为什么点击分析 / 生成大纲 / 写章 / 画图提示未配置模型？**
文本、画图、Embedding 的 Key 不会打包进 exe，也没有内置额度。请到「设置 → 模型 API」填写：文本模型默认官方 DeepSeek（`https://api.deepseek.com/v1`、`deepseek-flash`）；画图默认硅基流动（`https://api.siliconflow.cn/v1`、`Tongyi-MAI/Z-Image-Turbo`，备用 `Kwai-Kolors/Kolors`）；Embedding 可用硅基流动免费 `BAAI/bge-m3` 或选择「本地关键词检索」。未配置文本模型时返回 `MODEL_NOT_CONFIGURED`、未配置画图时返回 `IMAGE_MODEL_NOT_CONFIGURED`，界面会显示去设置的引导；也可以先「载入示例数据」浏览界面（示例数据不参与真实分析/全局口味）。

**Q3：端口 8787 被占用 / 数据目录在哪 / 怎么迁移或备份？**
浏览器开发模式默认监听 `http://127.0.0.1:8787`，端口优先级 `settings.json → .env.local PORT → 8787`；桌面版若 8787 被占会自动换空闲端口（设置页「应用间通信」显示实际基地址）。数据位置：便携版 `<exe 目录>\data`、安装版 `%APPDATA%\DeepFin\data`、开发模式 `<项目根>\data`；可用 `DEEPFIN_DATA_DIR` 指定任意可写目录。备份/迁移只需复制整个 `data\` 目录；`docs/screenshots` 与测试产物不属于用户数据。

**Q4：为什么 PDF / DOCX 导入提示需要插件？**
v0.1.0 原生只解析 TXT 与 EPUB（纯代码，无 AI）。PDF/DOCX 在导入弹窗中显示「需在插件市场安装对应插件」并引导到插件市场；目前市场里 `deepfin.pdf` / `deepfin.docx` 仅为占位说明（接口已就绪、解析插件后续上架），请先用其它工具转为 TXT/EPUB 再导入。

**Q5：导出的 EPUB 能通过严格校验吗？**
EPUB 由项目内自实现打包器生成（EPUB 3 结构、mimetype 未压缩首条、XHTML/CSS/图注/nav/NCX/图片），v0.1.0 发布前用 EPUBCheck 5.4.0 对真实链路导出样本校验为「0 fatals / 0 errors / 0 warnings / 0 infos」。但打包器没有覆盖所有边界（如复杂 CSS、外部字体、固定版式、EPUB2 特性），极端内容/阅读器兼容仍请以实际阅读器为准；单章导出目前只支持 TXT，Markdown 单文件不内嵌图片（需自包含请用 MD-ZIP/EPUB）。

**Q6：画图失败 / 很慢 / 画得不像怎么办？**
画图走你配置的画图服务（默认硅基流动 Z-Image-Turbo，约 1024×1536 竖图 10–40 秒；失败会自动换尺寸/备用模型），速度与质量取决于上游和提示词。可先「生成画面情节描述」并手动修改，再选画风预设/追加你自己的画风提示词（用户自定义部分优先）；重画会再次计费。超时、400、额度、鉴权等错误会以中文提示并可重试；若多次失败请检查账户余额、模型名与网络。生成内容由模型决定，请自行核对与承担使用责任（见「使用须知」）。

**Q7：模型用的是哪家？密钥会被上传或写进日志吗？**
文本只走你在设置里配置的 OpenAI 兼容文本服务（预设官方 DeepSeek）；画图只走配置的画图服务（预设硅基流动）；Embedding 可配硅基流动/自定义或本地检索。没有自建后端或遥测；密钥仅存本机数据目录 `settings.json` 或开发模式 `.env.local`，接口只返回是否已配置/掩码，日志脱敏，不写入导出/文档/提交。请勿把 `.env.local`、`settings.json` 或含密钥的截图发给他人。

**Q8：自动更新会自动下载覆盖吗？**
不会。默认启动时非阻塞检查一次 + 每 24 小时检查 GitHub latest release（8s 超时），只展示是否有新版本、更新说明与 Release 链接，不下载、不覆盖、不修改程序；可在设置页关闭或点「立即检查」。无 Release（404）/离线会优雅显示，不报错。

**Q9：Windows 提示未知发布者 / 旧系统打不开？**
exe 未做代码签名，SmartScreen 选择「更多信息 → 仍要运行」。Windows 10 2004+/11 直接双击便携版即可；旧内核（OS build < 19041，如 Windows Server 2019）请用 `知鱼 DeepFin.exe` 启动器或 `start.bat`（仅在旧内核自动关闭子进程 Chromium 沙箱）。`%APPDATA%` 不可写的受限环境建议用便携版或设置 `DEEPFIN_DATA_DIR`。

**Q10：如何反馈问题 / 从哪里了解设计与研究来源？**
问题与发布说明见 GitHub 仓库（当前由维护者在发布时创建/推送，应用内「关于」与自动更新链接指向 `github.com/Gen1us1337/DeepFin`）；设计与提示词研究依据见 [research/README.md](research/README.md) 与 [research/sources.md](research/sources.md)（只读基线）。

---

## 开发与测试

```powershell
npm.cmd test               # 自动化测试（node:test，113 个用例；临时数据目录 + 本机 mock 上游，不访问真实模型）
npm.cmd run smoke:ui       # 正式前端浏览器 E2E（无头 Edge + CDP；37 步；截图到 docs/screenshots/；约 2.5~3 分钟）
npm.cmd run smoke:chapter  # 真实 DeepSeek 逐章分析 v2 小成本冒烟（逐章→自动总评→单章重分析→立即总评；≤12 次文本调用；会花钱）
node tests/ui/desktop-dev.mjs # v0.2.0 开发模式 Electron 窗口自测（圆角/自绘标题栏/主题持久化；7 步；约 30s；不需打包 exe）
npm.cmd run smoke:desktop  # 打包后 .exe 真实启动自测（启动器→便携版→Electron 窗口；8 步；v0.2.0 最终阶段需重跑/适配）
npm.cmd run smoke:release  # 发布前组合真实链路冒烟（真实分析/大纲/写章/画面描述 + 1 张真实生图 + 导出；会花钱，非必要不跑）
npm.cmd run smoke:art      # 画图工坊真实冒烟（deepseek-flash 1 次画面情节描述 + 1 张真实生图；会花钱）
npm.cmd run smoke:real     # 真实 API 小成本冒烟（口味分析 DeepSeek 01→02→03 + bge-m3；【里程碑 1/2 使用，发布前未重跑】）
npm.cmd run smoke:creative # 真实创作引擎冒烟（DeepSeek 04/05/08/06/07 + 1 张形象图；【里程碑 2 使用，发布前未重跑】）
npm.cmd run build:market   # 重新打包示例插件并生成 examples/market/registry.json
npm.cmd run build:win      # 重新打包 Windows 桌面版（图标 → 安装包/便携版 → 启动器）
npm.cmd run desktop        # 开发模式 Electron 窗口（数据在项目根 data/）
```

- **`npm test`（v0.2.0 阶段 2：113 个用例，全部通过，约 50~70s）**：v0.1.0 的 91 个 + 阶段 1 `tests/model-channels.test.mjs` 5 个 + 阶段 2 `tests/chapter-analysis-v2.test.mjs` **13 个**（短章合并分组/进度、S1/S3/S4/S5 单元、逐章提示词、逐章 E2E（合并回填/自动总评/S1·S2·S3·S6/usage/报告）、只分析部分章节→立即总评→续跑只补未完成→reset、逐字校验降级只影响该章+重试、并发≤上限+取消保留检查点+继续+重启续跑、总评阶段取消、TaskManager 进度写盘节流）+ `tests/style-enhance.test.mjs` **4 个**（S3 同场景优先检索单元、S6 口吻匹配单元、S5 自动/手动/关闭/LLM 失败+润色套路词约束 E2E、S3/S6 写作上下文注入 E2E）。旧整本流程用例显式传 `mode:'whole'`；全部使用 `tests/.tmp/` 临时目录与本机 mock 上游。`docs/DEVELOPMENT.md §18` 有逐项说明。
- **`smoke:ui`（v0.2.0 阶段 2：37/37 通过，约 2.5~3 分钟，41 张浏览器截图/轮）**：真实后端 + mock 上游 + 无头 Edge（CDP）。单书页：三 tab（关键词占位）、默认逐章分析（合并批次 + 本次 map/reduce override 请求体断言 + 自动总评）、取消（未完成章节、无半成品）、章节分析 tab（进度摘要/筛选/搜索/展开详情/套路词）、单章重分析→总评过期高亮→立即总评、S2 分值 9.5 手动编辑与引文继承；设置页：16 任务/14 文本滑条 + 新「分析与文笔」步骤（默认方式、并发、阈值 1800↔1500、开关不丢阈值、S1/S5、词表保存/恢复默认 99 词）；创作台章节视图：S4 套路词检测、S5 手动评估/重评写 `chapter.styleFit`；原有 M3–M5 全流程（创作台/画图工坊/导出/含图 EPUB/外观/令牌/插件市场）继续通过。运行期 JS 异常 0 / console.error 0 / CSP 违规 0；结果 `tests/smoke/last-ui-result.json`（gitignore）。
- **`smoke:chapter`（v0.2.0 阶段 2：7/7 步通过，真实 DeepSeek）**：3 章逐章抽取（关闭短章合并、并发 2）→ 自动总评 → 校验 S1 指标 / S2 10 维 / S6 3 项 / S3 15 条例句 / 逐字引文（总评 57 条 + 逐章 12 条）/ 报告区块 / usage / lastRun → 单章重分析（1 次调用，不自动总评，stale）→ 立即总评（1 次 reduce，清除 stale）。文本调用 **7 次**（6 次必要 + 1 次分析级重试；硬上限 12）、embedding 2 次；累计输入 15,208 / 输出 24,532 tokens；脱敏结果 `tests/smoke/last-chapter-analysis-result.json`（gitignore），详见 [structure/tests/smoke-real-chapter-analysis.md](structure/tests/smoke-real-chapter-analysis.md)。
- **`desktop-dev`（v0.2.0 阶段 1：7/7 通过，约 30s，6 张窗口截图）**：开发模式 Electron（本机需 `--no-sandbox --disable-gpu`）：透明无边框圆角窗口、自绘标题栏三按钮/双击最大化、最大化去圆角/还原恢复、亮暗 6 张窗口截图（`desktop-window-{light,dark}-{library,studio,settings}.png`，透明角 alpha=0）、自绘关闭退出释放端口、清空 localStorage+换端口重启从服务端恢复暗色主题。结果 `tests/smoke/last-desktop-dev-result.json`（gitignore）。本轮未重新打包 exe，故 `smoke:desktop` 仍为 v0.1.0 构建旧结果（8/8），最终阶段需重跑。
- **`smoke:desktop`（发布前 8/8 通过，见 [docs/DESKTOP.md §10](docs/DESKTOP.md)）**：最终 exe `dist\知鱼 DeepFin.exe` → 便携版 → Electron 窗口（CDP）：标题/品牌/侧栏、preload 只读且未暴露 `require/process`、`packaged=true`、数据目录 `dist\data`、真实导入 TXT 落盘、设置页读取且密钥不回显、桌面窗口内载入示例数据→新建作品→进入对话式创作台、进入画图工坊（侧栏 6 项、15 个预设、人物空态、自由创作输入、无画图模型时引导去设置且按钮禁用）、关闭后进程退出与端口释放。截图 `desktop-exe-{library,settings,studio,art}.png`（4 张）；结果 `tests/smoke/last-desktop-result.json`（gitignore）。
- **`smoke:release`（发布前组合真实链路，12/12 步通过，82.9s，exit 0）**：`tests/smoke/real-release.mjs` 用真实 `.env.local` 与临时数据目录走通：导入示例书 TXT（3 章/1104 字）→ 单书口味分析（01→02 + 自动 03 全局，45 条引文通过校验）→ 我的口味（全局画像来源书含本书）→ 新建原创参照作品（2 章×700 字，口味档案 global+本书）→ 生成大纲（2 章/5 人物/5 伏笔）→ 确认 → 写第 1 章（《七点一刻》1194 字）→ 画图工坊真实生成 1 次画面情节描述（205 字）→ 真实生图 1 张（Z-Image-Turbo，1024×1536 PNG 1,637,694 字节，约 9.8s，`asPortrait` 作为人物形象图）→ 插入第 1 章文末（新版本、字数不变）→ 导出单章 TXT（`第001章-七点一刻.txt`，含 `[插图：雾港回望·发布冒烟]`）/ 全书 TXT / EPUB（1,646,118 字节、8 条目、首条 mimetype 未压缩、1 章 XHTML 含 figure+figcaption、1 张图）→ 核对作品统计/人物形象图/图片库/版本。**上游 fetch 计数：LLM=6**（分析 map+reduce+自动全局 3、大纲 1、第 1 章 1、画面情节描述 1）、**Embedding=2**（例句批量向量 + 查询向量；BAAI/bge-m3 免费）、**Image=2**（1 次生成 + 1 次返回 URL 的图片下载，**实际仅 1 张图**，无重试/无备用）。费用估算约 **¥0.2–0.4**。结果 `tests/smoke/last-release-result.json`（gitignore），真实图 `tests/smoke/last-release-image.png`（gitignore），导出副本 `tests/.tmp/release-export.epub`（sha256 `89a7d12a589a6bfd3856e51b0f5f43f3e0cc012f687e90b737b592abc4739e06`）。
- **`smoke:art`（M6 修复脚本后重跑，4/4 步通过，22.4s，exit 0）**：deepseek-flash 1 次（1802ms、191 字）+ Z-Image-Turbo 1 张（1024×1536 PNG 1,712,339 字节 = 1672.2KB、约 19.2s；Image fetch=2 = 1 生成 + 1 下载；无备用/无重试）；`tests/smoke/last-art-result.json` 现已包含完整 `image` 块，`tests/smoke/last-art-image.png` 更新（均 gitignore）。M5 时真实消耗另计 3 次文本 + 3 张图（约 ¥0.3，脚本断言错误导致重跑，详见 [structure/tests/smoke-real-art.md](structure/tests/smoke-real-art.md)）。
- **发布前真实花费合计（M6）**：`smoke:release`（6 次 deepseek-flash + 2 次免费 bge-m3 fetch + 1 张 Z-Image-Turbo）+ `smoke:art` 重跑（1 次短文本 + 1 张 Z-Image-Turbo）= **7 次文本 + 2 张图 + 2 次免费 embedding**，估算约 **¥0.3–0.5（≤ ¥1）**；最终以服务商账单为准。`smoke:real` / `smoke:creative` 发布前未重跑（控制成本；脚本保留）。
- **全历史密钥/数据检查（发布前）**：读取 `.env.local` 的 5 个 key 值对全部 6 个提交 `git grep -F -l` → **0 命中**；`git ls-files` 475 个文件、历史 478 个不同路径中，`.env.local`/`data/`/`dist/`/`node_modules/`/`tests/.tmp/`/`.deepfin-*`/`tests/smoke/last-*`/`_fail*`/`release/` 均为 **0**；HEAD 跟踪最大文件 2.41MB，无 >50MB 文件或历史 blob；`.git` 约 77.5MB；`design/`、`research/` 自 M4 起未改动。
- **EPUBCheck 独立校验（通过）**：用 EPUBCheck 5.4.0（Java 27；从 Maven Central 取 `epubcheck-5.4.0.jar` 及依赖，GitHub Release zip 下载超时）校验上述真实链路导出的 EPUB：`Validating using EPUB version 3.3 rules. / No errors or warnings detected. / Messages: 0 fatals / 0 errors / 0 warnings / 0 infos`，exit 0（输出 `tests/.tmp/epubcheck-out.txt`，gitignore）。仅代表该导出样本；EPUB 打包器仍为自实现，见「已知限制」。
- 历史真实冒烟：里程碑 2 `smoke:creative` 13/13 步通过、116.4s（DeepSeek 7 次 + 1 张 Z-Image-Turbo，详见 `docs/ARCHITECTURE.md §16.10`）；里程碑 1 `smoke:real` 记录见 `docs/ARCHITECTURE.md`。
- 测试辅助会关闭 `fsync`（仅测试环境；仍用临时文件 + 原子 rename），避免慢磁盘拖慢测试。mock 画图返回 `build/icon.png`（256×256 可见图）以便 UI 自测与截图可见。
- 开发规范（**每次新建/修改代码或重要文件必须同步更新 `structure/` 下对应 `.md` 与根目录 `structures.md`**、密钥/数据不入库、提示词/设计要求、结构文档写法、提交检查清单等）见 [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) 与 [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md)。`structure/` 共 140 份逐文件文档，`structures.md` 为总索引（v0.2.0 阶段 2 新增 7 份、追加 34 份既有文档；阶段 1 新增 4 份、追加 35 份；旧 `S` 号的份数描述为当时里程碑历史记录）。

---

## 目录结构

```
DeepFin/
├─ server.js                  服务入口（加载 .env.local → createApp → 监听 127.0.0.1；浏览器/开发模式）
├─ start.bat                  Windows 启动脚本（优先已构建桌面程序/启动器，其次开发模式 Electron；保留 node server.js 说明）
├─ package.json / package-lock.json / LICENSE / .gitignore / README.md / CHANGELOG.md / structures.md
├─ electron/                  桌面外壳：main.cjs（单实例/后端装配/窗口/安全/退出）、preload.cjs（最小只读标志）
├─ public/                    正式单页应用（原生 HTML/CSS/ES Modules，无构建、无外链）
│  ├─ index.html / styles.css（原型基线） / styles.app.css（页面与创作台补充） / favicon.svg
│  └─ js/                     api / app / theme / router / store / ui / icons / importModal / workModal /
│                             content（M4 正文/插图）/ download（M4 下载）/ imagePicker（M4 图片选择器）/ pages/*
│      pages/                 library / book / taste / works / work（M4 对话式创作台）/ art（M5 画图工坊）/ settings / plugins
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
│  │                          + M5：artService.js（画图工坊：场景描述/出图/默认画风/插入章节）
│  ├─ update/                 自动更新检查
│  └─ api/                    routes.js、routes.projects.js、routes.creation.js、校验/流式工具
├─ examples/                  示例插件与市场注册表（example-markdown-format；deepfin.pdf/docx 占位）
├─ scripts/                   build-market.mjs、make-icon.mjs、run-desktop.mjs、build-launcher.mjs、launcher/DeepFinLauncher.cs
├─ build/                     应用图标（icon.ico 多尺寸、icon.png；由 make-icon.mjs 生成，入库）
├─ tests/                     node:test 自动化（含 studio.test.mjs、art.test.mjs）、helpers、真实冒烟（real-api / real-creative / real-art / real-release）、ui/（cdp.mjs、real-ui.mjs、desktop-smoke.mjs）
├─ docs/                      FRONTEND.md、DESKTOP.md、API.md、ARCHITECTURE.md、DEVELOPMENT.md、PLUGINS.md、STRUCTURE_GUIDE.md、RELEASE_NOTES_v0.1.0.md、screenshots/
├─ structure/                 逐文件结构说明（与代码同步；见 structures.md；共 129 份）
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
├─ projects/<projectId>/      project.json（含 artStyle 默认画风）、outline.json、story-bible.json、chapters.json、summary.json、messages.json、
│                             autowrite.json、versions/<cid>.json、images.json + images/<file>（项目图片库：M4 插图，M5 画图工坊生成图/上传图/人物形象图）
├─ personas.json              人设（内置「默认编辑」+ 自定义）
└─ update-state.json          自动更新检查缓存（24h）
```

---

## 文档

- [docs/FRONTEND.md](docs/FRONTEND.md) — 前端：路由/模块/组件/数据流、页面要点、交互约定、自测、截图、已知限制（**§9 为里程碑 4 创作台；§10 为里程碑 5 画图工坊与人物图鉴联动**）
- [docs/DESKTOP.md](docs/DESKTOP.md) — Windows 桌面版：Electron 架构、数据/userData 目录、构建与排障、沙箱兼容、打包后实测记录（**§8 为里程碑 4；§9 为里程碑 5 重新打包与实测**）
- [docs/API.md](docs/API.md) — 本地 API 完整文档（**§14 为里程碑 4；§15 为里程碑 5：画风预设、场景描述、出图、默认画风、图库编辑、插入章节、宽高解析**）
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、模块职责、数据流、存储布局、并发与安全边界（**§18 为里程碑 4；§19 为里程碑 5 画图工坊**）
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、manifest、市场注册表格式、示例插件
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（structure 同步、密钥/数据边界、模型通道、测试与截图约定；**§14 为里程碑 4；§15 为里程碑 5 约定**）
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — `structure/` 文档规范与映射
- [structures.md](structures.md) — `structure/` 总索引与总说明（129 份文档；含里程碑 4/5/6 新增/同步清单）
- [CHANGELOG.md](CHANGELOG.md) — 变更记录（v0.1.0 及里程碑 1–5 摘要）
- [docs/RELEASE_NOTES_v0.1.0.md](docs/RELEASE_NOTES_v0.1.0.md) — v0.1.0 发布说明：下载附件、校验值（SHA256）、安装/数据目录、已知限制
- [design/README.md](design/README.md)、[research/README.md](research/README.md)、[research/sources.md](research/sources.md) — 设计与提示词研究基线（只读）

---

## 尚未包含 / 留待后续

- **画图工坊进阶能力**（M5 未做）：图生图 / 参考图 / 局部重绘 / 自定义负面提示词 / 多张批量生成 / 图片库分页；目前为文生图 + 单张生成。
- PDF / DOCX 解析插件实现（当前仅占位条目）；插件沙箱与权限隔离（v1 为同进程加载）。
- 全局口味分析/归纳的暂停（仅取消）、并发分析队列限流；自动连写进程重启后的自动续跑（当前收敛为 interrupted，需再次发起）。
- 独立 `epubcheck` 校验；旧 M4 图片记录（宽高为 null）的批量回填；NSIS 安装向导自动化测试。
- 桌面的自动下载更新（当前只检查并展示 Release 链接）、代码签名、托盘/开机自启。
- 历史真实冒烟 `smoke:real` / `smoke:creative` 发布前未重跑（控制成本；其中 `smoke:creative` 依赖旧的 `characters/:cid/image/generate` 兼容接口，该接口保留且仍由 `projects-api.test.mjs` mock 覆盖；`smoke:art` 已在 M6 修复脚本后重跑通过并得到完整结果 JSON）。
- 独立 EPUBCheck 只对真实链路导出的 1 章 + 1 图样本跑过（通过）；对其它复杂内容的 EPUB 兼容性仍以实际阅读器为准。

## 已知限制（如实说明）

- **前端/桌面**：只在 Chromium/Edge 与 Windows 上验证；无 Firefox/Safari/macOS/Linux 测试。无后端分页（书库限 500、作品限 200、图片选择器一次列出全部图片）。主题不跟随系统；首次加载可能有极短亮色闪烁。便携版每次启动需解压（本机约 30 秒）。NSIS 安装包仅构建、未做真实安装/卸载自动化测试。
- **沙箱兼容**：启动器仅在 OS build < 19041 时对子进程关闭 Chromium 沙箱（如本机 Windows Server 2019 17763，否则窗口进程启动即崩溃）；现代 Windows 10 2004+/11 保持沙箱开启。旧内核直接双击原始便携版可能无法启动，请用 `dist\知鱼 DeepFin.exe` 或 `start.bat`。
- **桌面配置**：打包版不读取 `.env.local`；首次使用需在设置页填写模型 Key（或在数据目录预置 `settings.json`）。`%APPDATA%` 不可写的受限环境中安装版可能无法启动（改用便携版或 `DEEPFIN_DATA_DIR`）。
- **创作台/插图**：单章导出仅 TXT；MD 单文件不内嵌图片（自包含用 MD-ZIP/EPUB）；EPUB 为自实现打包器（测试校验 ZIP 结构、首条 `mimetype` 未压缩、XML 转义、图片条目，未跑独立 epubcheck）；插图与图注不计字数；AI 重写/扩写/润色把原图标记保留到新正文末尾；插图按段落之后插入（非字符级夹注）；上传仅 PNG/JPG/WEBP 且默认 ≤8MB（GIF/SVG 拒绝）；旧 M4 图片记录若 `width/height` 为 null，会在读取图片库时按文件头懒回填并写回索引（缺失/损坏文件保持 null；M5 起生成/上传/人物图都直接解析）；全自动连写轮询间隔 1.3s；创作台在 1100px 宽度下窄列可用但更窄未做单栏折叠。
- **画图工坊**：仅文生图（不做图生图/参考图/局部重绘/自定义负面提示词）；画面情节描述由模型生成约 80–200 字、服务端最长 500 字不硬截断；人物模式需先选人物（无人物先提取）；「重画」按已保存的描述与画风重新计费生成，不沿用未保存的编辑；画风提示词「用户优先」通过把输入框内容中预设原文之外的追加部分排到预设之前实现——若整段改写则整段视为自定义词（预设原文仍附后）；默认画风仅在请求未带画风字段时自动套用，显式清空画风即本次不用；插入章节固定文末 + 宽度中，章节保存为草稿并生成新版本；图库筛选在前端一次取回全部图片（未分页）；图片详情/结果卡/弹窗中删除不可恢复；复制描述依赖浏览器剪贴板权限；空描述时人物弹窗点「生成形象图」会先自动写一段描述（多 1 次文本调用）；未配置画图模型时无法生成（图库/预设/默认画风仍可用），未配置文本模型时只能手写描述。
- **画图模型与成本**：出图质量、可用尺寸与模型行为取决于你所配置的画图服务；Z-Image-Turbo 主模型失败会自动尝试备用模型并可能按尺寸链重试（增加调用与费用，响应 `meta.sizesTried`/`fallbackUsed` 可见）；真实链路本次验证为 1 次场景描述 + 1 张图，但冒烟脚本因两次断言错误重跑，实际消耗 3 次短文本 + 3 张图（约 ¥0.3）。
- **导入/导出**：EPUB 导入不支持加密/DRM、ZIP64、非 UTF-8 OPF/正文；图片仅导入 PNG/JPG/GIF/WEBP（每本 ≤200 张、单张 ≤5MB、总 ≤30MB），SVG/远程/`data:` 图片跳过并 warning；TXT 的插图占位符为 `[插图：图注]`/`[插图]`。导入/导出均为确定性代码，不调用模型。
- **插件**：与宿主同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **口味分析**：分块重叠为上一块末尾固定字数（可能从句子中间开始），引文校验对照整本书；汇总分块超过 24 个时均匀抽样送入 02；全局画像自动更新在每次单书分析结束前串行执行，未做重试队列。示例数据（`sample:true`）不参与真实分析注入、03 聚合与默认例句检索。
- **创作引擎**：手动生成/对话改写不自动跑自检或更新圣经（仅自动连写按设置执行）；`deepseek-flash` 为思考型模型、响应较慢，章节字数可能低于目标（仅 warnings 不硬截断）；滚动摘要可能滞后于手动生成的最新章。`personaReport` 开启后 `overall`/`summary` 为口吻包装文字（≤300 字），原文字保存在 `overallOriginal`/`summaryOriginal`，结构化字段不变。
- **模型**：输出质量依赖上游；代码只保证结构清洗、引文/JSON 校验与降级标注。浏览器/桌面 E2E 全部 mock（不花钱）；发布前真实调用为 `smoke:release`（6 次文本 + 2 次免费 embedding + 1 张图）与 `smoke:art` 重跑（1 次文本 + 1 张图），合计约 ¥0.3–0.5；M5 的 `smoke:art` 历史 3 次运行（3 文本 + 3 图，约 ¥0.3）详见「开发与测试」与 structure 文档。真实链路历史记录另见里程碑 1/2 的冒烟。
- **EPUBCheck / NSIS**：EPUBCheck 5.4.0 已对真实链路导出样本通过（0 errors / 0 warnings）；NSIS 安装包静默安装/卸载冒烟**未验证**（最终安装包 3 次 `/S` 均 exit 0 约 16s 但未产生安装目录/注册表/快捷方式，无残留；详见 [docs/DESKTOP.md §10.3](docs/DESKTOP.md)）；推荐使用便携版 + 启动器；未签名导致 SmartScreen 提示属于预期。
- **测试**：E2E 依赖 `data-*` 选择器与 mock 上游行为；自测数据为 mock 示例，不含真实密钥/用户数据。

## 致谢

- **研究来源**：口味分析（01/02/03）、逐章生成（04/05/08/09）、一致性自检（06）、人物图鉴（07）与创作对话口吻等提示词设计，参考了 [research/sources.md](research/sources.md) 中列出的论文、开源项目、写作教材与文章（如 Save the Cat 节拍、Scene/Sequel、Re3 递归重写、novelist / oh-story-claudecode / awesome-story-skills 等），以及 [research/README.md](research/README.md) 的方法说明；研究资料作为只读基线保留在仓库中，未在本版本中修改。
- **设计与原型**：界面信息架构与 E 亮色 / F 暗色设计 token 来自项目 `design/` 下已审批的 `ui-prototype.html` 与 `design/README.md`（只读基线）。
- **开源与平台**：感谢 Electron、electron-builder、Node.js 以及 DeepSeek、硅基流动等为本项目提供运行与模型能力的基础设施；各组件遵循其各自许可证。
- **参与试用与反馈**：感谢在里程碑验收中提出需求与问题清单的用户与 Chief，包括导出增强、画图工坊与发布前检查等要求。

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)（非商业用途：允许个人非商业使用、修改与分发，**禁止商业盈利**；许可全文见 `LICENSE`）。最终开源仓库：`github.com/Gen1us1337/DeepFin`。本轮只做本地 git commit，**未添加远端、未推送到 GitHub**（建仓库、推送、发 Release 由 Chief 完成）。
