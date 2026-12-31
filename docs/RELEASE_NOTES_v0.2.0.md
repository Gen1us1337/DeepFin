# 知鱼 DeepFin v0.2.0 · Release Notes（发布说明）

发布日期：2027-01-01 · 版本号：`0.2.0` · 许可证：[PolyForm Noncommercial 1.0.0](../LICENSE)（非商业）

知鱼 DeepFin 是一个本地优先的 AI 小说创作工作台：导入并分析你喜欢的书、建立口味档案，再按你的口味陪你从大纲、逐章写作、关键词找情节、文笔打磨一直走到插图与导出。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测、不需要登录。

v0.2.0 是继 v0.1.0 之后的首个功能版本：在原有「参考书库 → 口味画像 → 对话式创作 → 画图工坊 → 章节插图 → 导出」完整流程上，新增**模型通道/按任务分配与思考强度、单书分析 v2（逐章分析/立即总评/续跑）、文笔增强 S1–S6、关键词找情节 + AI 关键词建议 + 选章分析、圆角窗口与新主题**，并**重新打包三个 Windows exe**。v0.1.0 发布说明保持不动：[docs/RELEASE_NOTES_v0.1.0.md](RELEASE_NOTES_v0.1.0.md)。

## 下载附件（Windows x64）

GitHub Releases 页面提供下列附件（本地构建产物在 `dist/`，不入库；GitHub 会把附件名规范化为 ASCII，启动器在 Release 中显示为 `DeepFin.exe`，与本地 `dist\知鱼 DeepFin.exe` 是同一文件）：

| 附件 | 大小 | SHA256（本地最终构建） | 说明 |
|---|---:|---|---|
| `DeepFin.exe`（本地名 `知鱼 DeepFin.exe`） | 14 KB（14,336 字节） | `086d8807ca6c166420c55d209334287a42f3fcb53035ebcea10c0432a58b7711` | 启动器：与便携版放在同一目录后双击；现代 Windows 原样启动便携版，旧内核（OS build < 19041，如 Windows Server 2019）自动为子进程关闭 Chromium 沙箱并加 `--no-sandbox`；程序集版本 0.2.0.0 |
| `DeepFin-0.2.0-portable.exe` | 76.77 MB（80,494,043 字节） | `f8a394cf0778bc30eb4311bed088c90c034928b484ada2b62ccb05f0458ec346` | 免安装便携版：单文件 7z 自解压，首次启动解压到临时目录（本机约 30–60 秒）；数据在 `<exe 所在目录>\data`；Chromium 缓存在 `.deepfin-runtime\` |
| `DeepFin-Setup-0.2.0.exe` | 83.79 MB（87,864,731 字节） | `da84779ccf65d565458dc21725ca56193fd89242aab05f0878220585b47d9830` | NSIS 安装包：可选安装目录 / 当前用户；默认数据在 `%APPDATA%\DeepFin\data` |

- 三个 exe **均未做代码签名**：Windows SmartScreen 可能提示未知发布者 → 选择「更多信息 → 仍要运行」；如不放心请对照上表 SHA256（PowerShell：`Get-FileHash <文件> -Algorithm SHA256`）。
- **旧内核**（如 Windows Server 2019，OS build 17763）请通过 `DeepFin.exe` 启动器（本地 `dist\知鱼 DeepFin.exe`）启动，不要直接双击便携版；现代 Windows 10 2004+/11 可直接双击便携版。启动器需与 `DeepFin-0.2.0-portable.exe` 放在同一目录；只下载便携版或安装包也可以直接运行对应文件。
- 安装版卸载不会删除 `%APPDATA%\DeepFin\data`；彻底清除请手动删除数据目录。便携版删除 exe、`data\`、`.deepfin-runtime\` 即完全清除。
- 模型 Key 不内置、不打进 exe：打包版不读取 `.env.local`；首次启动后请到「设置 → 模型与思考」添加通道并分配任务（文本默认官方 DeepSeek，画图默认硅基流动，Embedding 可用硅基流动免费 `BAAI/bge-m3` 或本地检索）。**「关键词找情节」本地检索无需模型 Key**。
- 本地 `dist/` 已清理旧 v0.1.0 产物，只保留 v0.2.0 的便携版/安装包/启动器与 `win-unpacked/`（测试用 `data/`、`.deepfin-runtime/` 已清理）。

## v0.2.0 包含什么

- **模型与思考（设置页重构）**：多提供商通道（DeepSeek 官方 / 硅基流动 / OpenRouter / OpenAI / 自定义；Base URL、Key 只写不读/掩码/`__KEEP__`/清除、模型能力标签）；16 个任务按能力分配模型与思考强度滑块（Auto/Off/Low/High/Max；DeepSeek 官方 `auto` 不传、`off→reasoning_effort:none`、`low/high/max` 同值）；测试连接、拉取模型；旧配置自动迁移成通道；本次临时模型覆盖（创作台、画图工坊/人物生图、单书页分析选项）。
- **主题与桌面窗口**：`settings.theme`（light/dark/system）自动保存并实时跟随系统；Electron 无边框圆角窗口 + 自绘标题栏（品牌/拖拽/最小化/最大化↔还原/关闭）。
- **单书分析 v2**：默认逐章分析（短章合并批次、并发 1–4、逐章落盘检查点、逐章引文逐字校验/降级）；保留整本分析；单章/批量分析不自动总评、只标总评过期；立即总评（≥1 章完成即可；全部完成自动总评一次）；取消/失败/重启后续跑（继续只补未完成、重新开始清空重做）；用量统计（调用次数/输入输出 tokens/向量/耗时）。
- **文笔增强 S1–S6**：S1 文笔硬指标/文笔指纹；S2 十维文风打分（权重/依据/引文，可编辑）；S3 场景化例句（11 类，同场景优先）；S4 AI 腔/套路词检测（内置 99 词可改/恢复默认、提示词约束）；S5 文风贴合度自评（`style.fit`，默认关）；S6 视角/角色口吻。
- **关键词找情节**：单书页第三 tab；本地确定性关键词检索（中文不分词子串、英文词边界、权重 1–3、标题命中/覆盖度/邻近度、0–100 相对分非概率、高亮片段、逐词 df/IDF 与低区分度提示）；排除词/至少命中 N 个关键词/Top N（≤1000）；AI 关键词建议（`keywords.suggest`，8–12 个候选，不覆盖已有关键词）；结果行已分析/未分析状态、默认跳过已分析、勾选批量章节分析、完成提示立即总评；未配置模型也能本地检索。
- **界面**：单书页三 tab（口味报告/章节分析/关键词找情节）；分析选项（短章合并/阈值/并发、本次 map/reduce 模型与思考档、S1/S5 快捷开关）；章节分析列表（进度/筛选/搜索/分批 100 章/详情）；报告新卡片与过期提示；设置页「分析与文笔」；创作台章节视图 S4/S5 面板；亮/暗双主题。
- **原有能力保持**：参考书库 TXT/EPUB（含插图）；对话式创作台（大纲/写章/改写/选段插图/版本/一致性自检/故事圣经/人物图鉴/全自动连写）；画图工坊（15 画风预设/默认画风/图库/插入章节）；人设口吻、API Token、自动更新检查、插件市场。

详细功能见 [README](../README.md)，接口见 [docs/API.md](API.md)，架构见 [docs/ARCHITECTURE.md](ARCHITECTURE.md)，前端见 [docs/FRONTEND.md](FRONTEND.md)，模型路由见 [docs/MODELS.md](MODELS.md)，桌面见 [docs/DESKTOP.md](DESKTOP.md)。

## 验证摘要（发布前，2027-01-01）

| 验证 | 结果 |
|---|---|
| `npm.cmd test`（node:test，全 mock，不进真实外网） | **123 / 123 通过**（新增 `tests/keywords.test.mjs` 10 个；272 章/111.5 万字/4 词性能约 0.4s） |
| `node tests/ui/real-ui.mjs`（无头 Edge + 真实后端 + mock 上游） | **38 / 38 步**，172.9s，**43 张浏览器截图**/轮；JS 异常 0 / console.error 0 / CSP 违规 0 |
| `npm.cmd run smoke:keywords`（真实 DeepSeek，小成本） | **4 / 4 步**，约 6.0s；`deepseek-flash` **1/2 次**（输入 640 / 输出 425 tokens），无 embedding/图片；本地检索 28.6ms（排除词过滤 1 章、命中 2 章、最高相对分 93）；AI 返回 12 个候选；候选词本地检索命中 3/3 章、103.7ms、模型调用仍 1 次 |
| `npm.cmd run smoke:desktop`（最终 v0.2.0 exe 真实启动） | **9 / 9 步**，47.1s（首次解压/窗口出现约 30.5s；`dist\知鱼 DeepFin.exe` → `DeepFin-0.2.0-portable.exe`）；`pageErrors` JS 0 / console.error 0 / CSP 0；圆角（标题栏顶部 12px / 根容器底部 12px）+ 自绘标题栏 3 按钮、单书页关键词找情节本地检索（无模型 Key）、设置页新布局（通道、16 任务行、14 个思考滑条、分析与文笔）、创作台、画图工坊、关闭后退出释放端口；5 张桌面截图（`desktop-exe-{library,book-keywords,settings,studio,art}.png`） |
| `node tests/ui/desktop-dev.mjs`（开发模式 Electron 窗口，阶段 1 记录） | 7/7 通过（圆角/自绘标题栏/最大化还原/主题恢复/6 张窗口截图）；本轮未重跑（窗口代码未变） |
| `npm.cmd run smoke:chapter`（阶段 2 真实逐章分析记录） | 7/7 通过（文本 7 次、embedding 2 次；输入 15,208 / 输出 24,532 tokens）；本轮控制成本未重跑 |
| 全历史密钥/数据扫描 | **0 泄漏**：`.env.local` 的 5 个真实密钥值在暂存文件（83 个）与全部 10 个提交历史中 **0 命中**；517 个历史路径中禁用路径（`.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`tests/smoke/last-*`、`.deepfin-*`、`_fail*`、`release/`）**0**；暂存最大文件 174 KB；`research/` 4 个文件已纳入独立 `docs(research)` 提交；工作区干净 |
| 截图/数据清理 | 删除失败截图 `_fail.png`；`docs/screenshots/` 共 54 张（43 张浏览器 + 5 张桌面 exe + 6 张开发 Electron 窗口）；测试临时数据目录清理；`tests/smoke/last-*.json` 均 gitignore |

> 真实消耗（阶段 3）：`smoke:keywords` 1 次 `deepseek-flash`（约 ¥0.01，以账单为准）；本地检索不花钱。阶段 2 的真实逐章冒烟 7 次文本 + 2 次 embedding 为既有记录（约 ¥0.05–0.15）。本轮未重跑 `smoke:release` / `smoke:art` / `smoke:real` / `smoke:creative`。

## 安装与数据目录

- **便携版** `DeepFin-0.2.0-portable.exe`：放在任意可写目录；数据 `<exe 所在目录>\data`；缓存 `<exe 所在目录>\.deepfin-runtime`。旧内核请用启动器（`DeepFin.exe` 与便携版同目录）。
- **安装版** `DeepFin-Setup-0.2.0.exe`：当前用户安装、可选目录、桌面/开始菜单快捷方式；数据 `%APPDATA%\DeepFin\data`；卸载不删除数据。
- **启动器** `DeepFin.exe`（本地 `知鱼 DeepFin.exe`）：启动同目录的 `DeepFin-0.2.0-portable.exe`；现代 Windows 保持 Chromium 沙箱，旧内核（build < 19041）自动关闭子进程沙箱并追加 `--no-sandbox`。
- 开发/浏览器模式：`npm.cmd start` → `http://127.0.0.1:8787/`；数据在项目根 `data/`；`.env.local` 仅浏览器/开发模式读取（打包版不读取、不包含）。
- 数据全部在本机：`settings.json`（含 Key 明文时仅存本机）、`books/`、`taste/`、`projects/`、`plugins/`、`tasks/` 等；备份/迁移复制整个 `data\` 目录即可。不要提交 `data/`、`dist/`、`.env.local`。

## 已知限制（如实说明）

- **关键词检索**：字面匹配，不做中文分词/同义词/语义检索；单字与高频词噪声靠 IDF、低区分度警告与证据展示缓解；中文子串即命中（无词边界），英文/数字按词边界；标题独有词 IDF 取上限；0–100 是相对全书最高 raw 的分数不是概率，使用排除词/阈值后可见最高分可能 <100；`limit` 最大 1000，超过只返回前 1000 并提示；排除词语义为过滤整章（正文或标题含排除词即不显示）；`minDistinct` 按正文或标题命中的不同词数（`matchedDistinct`），`coverage` 仅按正文；片段空白压为单空格；极少数 Unicode 大小写长度变化不在支持范围。
- **AI 关键词建议**：只是字面候选辅助，不发送正文、不知道书中专有名词；可能少于 8 个、含重复或不常用的词（服务端清洗并提示）；最多 20 个；不自动加入/覆盖关键词；失败或未配置模型时不影响本地检索；`usage` 仅本次调用统计；无临时 override/备用模型。
- **文笔增强**：S1/S3/S4 为确定性启发式（非语义模型）；S2 依赖模型按维度输出；S5 本地 5 项等权、LLM 失败保留本地分；真实 `style.fit` LLM 调用未做真实冒烟（仅 mock 与 DeepSeek 同协议）；词表默认 99 词（旧文档“96 词”为统计口径差异，以源码 `DEFAULT_CLICHE_WORDS.length` 为准）。
- **单书分析 v2**：逐章模式不更新整本分析的分块记录；短章只按顺序合并相邻章；逐章引文逐字校验失败只降级该章；总评 >60 章均匀抽样；示例数据不参与真实分析。
- **桌面**：exe 未签名（SmartScreen 提示）；便携版首次启动需解压（较慢）；旧内核须用启动器；打包版不读取 `.env.local`，首次使用需在设置页填 Key；NSIS 安装向导未做自动化安装/卸载验证（沿用 v0.1.0 的静默安装未验证记录）；仅在 Windows Server 2019 17763 与现代 Windows/Edge 验证，无 macOS/Linux/Firefox/Safari 测试。
- **构建网络**：electron-builder 默认从 GitHub 获取 Electron 在本机可能卡住；本轮正式构建使用本地 `node_modules/electron/dist`（`--config.electronDist=node_modules/electron/dist`）完成；被中断的构建会留下 `%TEMP%\eb-dl-*.lock.lock` 锁（等待约 10 分钟过期，确认无进程后可删除）；详见 `docs/DESKTOP.md §12`。`npm.cmd run build:win` 脚本本身仍使用默认下载路径（除非按文档追加参数）；离线/受限网络环境可按该方式构建。
- **其他**：真实 `smoke:chapter`/`smoke:release`/`smoke:art`/`smoke:real`/`smoke:creative` 本轮未重跑（控制成本）；PDF/DOCX 无原生解析（插件占位）；插件同进程非沙箱；E2E 为 mock 上游、自测数据不含真实密钥/用户数据；UI 仅在 Chromium/Edge 验证。

## 从源码构建 / 开发

```powershell
npm.cmd install
npm.cmd test               # 123 个用例（mock 上游）
npm.cmd run desktop        # 开发模式 Electron 窗口（数据在项目 data/）
npm.cmd start              # 浏览器开发模式 http://127.0.0.1:8787/
npm.cmd run build:win      # 默认：图标 → NSIS 安装包 + 便携版 → 启动器（dist/，不入库）
npm.cmd run smoke:desktop  # 最终 exe 启动自测（9 步）
npm.cmd run smoke:ui       # 浏览器 E2E（38 步，mock 上游）
npm.cmd run smoke:keywords # 真实关键词建议冒烟（会花钱，1 次文本调用）
```

> 本机网络受限时可在清除代理并确认无残留锁后使用：`node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist`，再运行 `node scripts/build-launcher.mjs`（详见 [docs/DESKTOP.md §12](DESKTOP.md)）。

详见 [README](../README.md)、[docs/DEVELOPMENT.md](DEVELOPMENT.md)、[structures.md](../structures.md)（structure 文档 144 份）、[CHANGELOG.md](../CHANGELOG.md)。

## 发布与仓库说明

- 本仓库由维护者本地提交；**建 GitHub 仓库、推送、创建 Release 与上传附件由项目负责人（Chief）完成**。本说明中的 SHA256 对应本地最终构建，上传后请以 GitHub Release 附件为准再次核对。
- 许可证：**PolyForm Noncommercial 1.0.0**（允许个人非商业使用、修改与分发；**禁止商业盈利**；全文见 [LICENSE](../LICENSE)）。
- 第三方模型/服务：文本默认官方 DeepSeek、画图默认硅基流动（Z-Image-Turbo 主 / Kolors 备用）、Embedding 默认硅基流动免费 `BAAI/bge-m3` 或本地检索；需自备 Key 并遵守各服务条款与计费规则。使用须知与注意事项（本地数据、Key 安全、素材版权、AI 生成内容责任、关键词/文笔辅助说明、自动更新行为等）见 [README](../README.md#使用须知与注意事项)。
- 致谢：提示词研究来源见 [research/sources.md](../research/sources.md)、关键词检索研究见 [research/notes/05-关键词检索与章节相关度排序.md](../research/notes/05-关键词检索与章节相关度排序.md)；设计与原型见 `design/`（只读基线）。
