# 知鱼 DeepFin v0.1.0 · Release Notes（发布说明）

发布日期：2026-12-27 · 版本号：`0.1.0` · 许可证：[PolyForm Noncommercial 1.0.0](../LICENSE)（非商业）

知鱼 DeepFin 是一个本地优先的 AI 小说创作工作台：导入并理解你喜欢的书，建立口味画像，再按你的口味陪你从大纲、逐章写作、人物设定、一致性检查一直走到插图与导出。数据只保存在本机，服务只监听 `127.0.0.1`，没有遥测、不需要登录。本版本是首个公开准备版本，汇总里程碑 1–6 的能力。

## 下载附件（Windows x64）

Release 附件（GitHub Releases 页面提供下列文件名；本地构建产物在项目 `dist/`，不入库。GitHub 会把附件名规范化为 ASCII，启动器附件在 Release 中显示为 `DeepFin.exe`，与本地 `dist\知鱼 DeepFin.exe` 是同一文件）：

| 附件 | 大小 | SHA256（本地最终构建） | 说明 |
|---|---:|---|---|
| `DeepFin.exe`（本地名 `知鱼 DeepFin.exe`） | 14 KB（14,336 字节） | `f5ec4f76460c1b059337f7bce30bcbfd4102280b626612818530f7eb4b14f447` | 启动器：与便携版放在同一目录后双击；现代 Windows 原样启动便携版，旧内核（OS build < 19041）自动关闭子进程 Chromium 沙箱 |
| `DeepFin-0.1.0-portable.exe` | 76.54 MB（80,254,346 字节） | `9e1236f4b8d2a064adbd083cf916ec09ac4deffeb0a8e4a9600b7b97a5039942` | 免安装便携版：首次启动解压到临时目录（约 30–40 秒）；数据在 `<exe 所在目录>\data`；运行缓存在 `.deepfin-runtime\` |
| `DeepFin-Setup-0.1.0.exe` | 83.62 MB（87,682,124 字节） | `a817e68eb75a4a4f7e04f1cd29aef823c8bcf920cb64e39b8f9377732543bec2` | NSIS 安装包：可选安装目录 / 当前用户；数据在 `%APPDATA%\DeepFin\data` |

- 三个 exe **均未做代码签名**：Windows SmartScreen 可能提示未知发布者 → 选择「更多信息 → 仍要运行」；如不放心请对照上表 SHA256（PowerShell：`Get-FileHash <文件> -Algorithm SHA256`）。
- 旧内核（如 Windows Server 2019，OS build 17763）请通过 `DeepFin.exe` 启动器（本地 `dist\知鱼 DeepFin.exe`）启动，不要直接双击便携版；现代 Windows 10 2004+/11 可直接双击便携版。注意：启动器 `DeepFin.exe` 需要与 `DeepFin-0.1.0-portable.exe` 放在同一目录才能工作；只下载便携版或安装包也可以直接运行。
- 安装版卸载不会删除 `%APPDATA%\DeepFin\data`；彻底清除请手动删除数据目录。便携版删除 exe、`data\`、`.deepfin-runtime\` 即完全清除。
- 模型 Key 不内置、不打进 exe：打包版不读取 `.env.local`；首次启动后请到「设置 → 模型 API」填写文本（官方 DeepSeek，默认）、画图（硅基流动预设）、Embedding（硅基流动免费 `BAAI/bge-m3` 或本地关键词检索）。

## v0.1.0 包含什么

- **参考书库**：TXT / EPUB 原生解析（确定式代码、不调用 AI）；导入弹窗、筛选、统计、章节预览；含图 EPUB 导入光栅插图并在试读中显示；PDF/DOCX 提示需插件并引导市场（当前为占位条目）。
- **口味分析**：单书分析（01 分块抽取 → 02 汇总；引文逐字校验/重试/降级）、四维报告、手动编辑档案、补充说明最高优先；我的口味全局画像（03）+ 重新归纳；例句库与向量/本地 BM25/混合检索。
- **对话式创作台 `#/work/<id>`**：大纲生成/编辑/确认；对话式写章与改写（续写/重写/扩写/润色/改人称/自定义）；章节在线编辑与**选段插图**（图片库或上传、图注/宽度/上下移/删除）；版本并排对比与恢复；一致性自检与按建议修；故事圣经编辑/增量更新/滚动摘要；人物图鉴（提取、详情、出场情节、形象图生成/上传/历史）；全自动连写（暂停/继续/取消、进度）；单章 TXT + 全书 TXT / Markdown / Markdown+图片 ZIP / EPUB 3 导出。
- **AI 画图工坊 `#/art`**：作品人物或自由创作；AI 画面情节描述可编辑；15 个画风预设（6 个二次元 + 9 个常见风格）+ 用户画风提示词优先 + 作品默认画风；竖/方/横图；结果放大/改图注与描述/重画/复制/下载/删除/插入章节；项目图片库筛选/详情/上传；人物图鉴「生成形象图」走同一流程并入同一图库；未配置模型时明确引导。
- **人物图鉴 / 人设口吻 / 自动更新 / 插件市场 / API Token**：人设口吻只换说话口吻不改数据与正文；自动更新仅检查并提示；插件安装/启停/禁用/卸载（同进程，权限仅展示）；可选 Bearer Token 保护本机 API。
- **桌面版**：Electron 独立窗口、单实例、同进程后端、端口自动避让、安全窗口设置、外链交系统浏览器、退出释放端口；启动器 / 便携版 / NSIS 安装包；亮/暗双主题（E/F token）、全代码渲染、CSP 兼容。

详细功能见 [README](../README.md)，接口见 [docs/API.md](API.md)，架构与各里程碑记录见 [docs/ARCHITECTURE.md](ARCHITECTURE.md)。

## 验证摘要（发布前，2026-12-27）

| 验证 | 结果 |
|---|---|
| `npm test`（node:test，全 mock，不进真实外网） | **91 / 91 通过**（约 50s） |
| `node tests/ui/real-ui.mjs`（无头 Edge + 真实后端 + mock 上游） | **33 / 33 步**，约 2 分钟，33 张浏览器截图，JS 异常 0 / console.error 0 / CSP 违规 0 |
| `node tests/ui/desktop-smoke.mjs`（最终 exe 真实启动 → 便携版 → Electron 窗口） | ****8 / 8 步通过**，37.7s（最终 exe；进入创作台与画图工坊、无 JS/CSP 报错、退出释放端口）** |
| `node tests/smoke/real-release.mjs`（真实 DeepSeek + 硅基流动 embedding + 1 张 Z-Image-Turbo 组合链路） | **12 / 12 步**，82.9s；LLM fetch=6、Embedding fetch=2（免费 bge-m3）、Image fetch=2（1 次生成 + 1 次 URL 下载，实际 1 张图，无重试/无备用）；约 ¥0.2–0.4 |
| `node tests/smoke/real-art.mjs`（修复脚本后重跑） | **4 / 4 步**，22.4s；deepseek-flash 1 次（191 字）+ Z-Image-Turbo 1 张（1024×1536 PNG，1,712,339 字节）；约 ¥0.1–0.2 |
| **EPUBCheck 5.4.0**（真实链路导出 EPUB，EPUB 3.3 规则） | **通过**：`No errors or warnings detected.` · 0 fatals / 0 errors / 0 warnings / 0 infos（exit 0） |
| 全历史密钥 / 数据扫描（`git log -p --all` + `git ls-files`） | **0 泄漏**：`.env.local` 的 5 个 key 值 × 6 个提交全历史 `git grep -F` 0 命中；受控 475 个文件 / 历史 478 个不同路径中禁用路径（`.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`.deepfin-*`、`tests/smoke/last-*`、`_fail*`、`release/`）均为 0；无 >50MB 文件/历史对象；`.git` 约 77.5 MB；`design/`、`research/` 自 M4 起无改动 |
| NSIS 安装包静默安装/卸载冒烟 | **已尝试但未验证**：最终安装包 3 次静默安装（`/S /D=...`×2、仅 `/S`×1）均 exit 0（约 16s）但未产生安装目录/注册表/快捷方式（受限环境，原因未定位）；未做残留；GUI 安装向导未人工走查。详见 docs/DESKTOP.md §10.3 |

> 真实消耗：`smoke:release` 6 次 deepseek-flash + 2 次免费 embedding fetch + 1 张 Z-Image-Turbo；`smoke:art` 重跑 1 次 deepseek-flash + 1 张 Z-Image-Turbo；**合计 7 次文本 + 2 张图 + 2 次免费 embedding，估算约 ¥0.3–0.5（≤ ¥1）**，以服务商账单为准。M5 期间 `smoke:art` 另发生过 3 文本 + 3 图（脚本断言错误导致重跑，约 ¥0.3），记录在 `structure/tests/smoke-real-art.md`。真实汇总结果文件与真实图片均在 `tests/smoke/last-*`（已 gitignore，不入库；本地可见 `last-release-result.json`、`last-release-image.png`、`last-art-result.json`、`last-art-image.png`）。

## 已知限制（如实说明）

- **EPUB**：导出打包器为项目内自实现（无运行时 `epubcheck` 依赖）；本次用 EPUBCheck 5.4.0 校验 1 章 + 1 图的真实链路导出通过，但未穷尽复杂 CSS、外部字体、固定版式、EPUB2 等特性；缺失图片退化为占位。单章导出仅支持 TXT；Markdown 单文件不内嵌图片（需自包含请用 `MD-ZIP` / `EPUB`）。
- **桌面**：未代码签名（SmartScreen 提示）；NSIS 安装包仅做静默安装/卸载冒烟（见上表）；便携版每次启动解压约 30–40 秒；旧内核需用启动器；打包版不读取 `.env.local`，首次使用需在设置页填 Key；NSIS 未做自动化安装向导 UI 测试。
- **画图工坊**：仅文生图（无图生图/参考图/局部重绘/自定义负面词/批量生成）；场景描述由模型生成约 80–200 字（服务端最长 500 字不硬截）；「重画」按已保存描述/画风再次计费；插入章节固定文末 + 宽度 medium，并保存为草稿版本；图库筛选在前端、无分页；复制依赖剪贴板权限；旧 M4 图片记录宽高为 null 的在读取图片库时懒回填（缺失/损坏文件保持 null）。
- **PDF / DOCX**：无原生解析，仅插件占位；解析插件未上架。
- **插件**：同进程运行，`permissions` 仅声明展示，不是安全沙箱；只安装可信插件。
- **口味分析 / 创作引擎**：分块重叠从上一块末尾固定字数（可能从句子中间开始），汇总分块 >24 时均匀抽样；示例数据不参与真实分析注入/03 聚合/默认例句检索；手动生成/对话改写不自动自检或更新圣经（仅自动连写按设置执行）；`deepseek-flash` 为思考型模型，章节字数可能低于目标（仅 warnings，不硬截断）；滚动摘要可能滞后；`personaReport` 开启后 `overall/summary` 为口吻包装文字（原文保留在 `overallOriginal`/`summaryOriginal`）。
- **平台**：仅在 Windows（Server 2019 17763 与现代 Windows）与 Chromium/Edge 验证；无 macOS/Linux/Firefox/Safari 测试；无后端分页（书库 500 / 作品 200 / 图片库一次取回）；主题不跟随系统。
- **真实冒烟**：`smoke:real` / `smoke:creative` 发布前未重跑（控制成本；脚本保留）；`smoke:release` 与 `smoke:art` 已通过。真实生成图与结果均 gitignore，不入库。

## 从源码构建 / 开发

```powershell
npm.cmd install
npm.cmd test               # 91 个用例（mock 上游）
npm.cmd run desktop        # 开发模式 Electron 窗口（数据在项目 data/）
npm.cmd start              # 浏览器开发模式 http://127.0.0.1:8787/
npm.cmd run build:win      # 图标 → NSIS 安装包 + 便携版 → 启动器（dist/，不入库）
npm.cmd run smoke:desktop  # 最终 exe 启动自测（8 步）
npm.cmd run smoke:ui       # 浏览器 E2E（33 步，mock 上游）
npm.cmd run smoke:release  # 真实组合链路冒烟（会花钱，非必要不跑）
```

详见 [README](../README.md)、[docs/DEVELOPMENT.md](DEVELOPMENT.md)、[structures.md](../structures.md)（structure 文档 129 份）、[CHANGELOG.md](../CHANGELOG.md)。

## 发布与仓库说明

- 本仓库由维护者本地提交；**建 GitHub 仓库、推送、创建 Release 与上传附件由项目负责人（Chief）完成**。本说明中的 SHA256 对应本地最终构建，上传后请以 GitHub Release 附件为准再次核对。
- 许可证：**PolyForm Noncommercial 1.0.0**（允许个人非商业使用、修改与分发；**禁止商业盈利**；全文见 [LICENSE](../LICENSE)）。
- 第三方模型/服务：文本默认官方 DeepSeek、画图默认硅基流动（Z-Image-Turbo 主 / Kolors 备用）、Embedding 默认硅基流动免费 `BAAI/bge-m3` 或本地检索；需自备 Key 并遵守各服务条款与计费规则。使用须知与注意事项（本地数据、Key 安全、素材版权、AI 生成内容责任、自动更新行为等）见 [README](../README.md#使用须知与注意事项)。
- 致谢：提示词研究来源见 [research/sources.md](../research/sources.md)；设计与原型见 `design/`（只读基线）。
