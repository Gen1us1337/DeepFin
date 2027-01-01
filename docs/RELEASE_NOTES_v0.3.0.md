# 知鱼 DeepFin v0.3.0 发布说明

发布日期：2027-01-01 · 版本号：0.3.0 · 主题：**省 Token 专项 + 每本书独立分析会话 + 机械拆章 + 分批多章**

> 本轮只在本地提交，**未推送 GitHub、未创建 Release**（由 Chief 统筹发布）。发布时 GitHub 会把启动器附件名规范化为 `DeepFin.exe`（本地构建文件名是 `知鱼 DeepFin.exe`）。

## 1. 这一版解决什么

针对长篇逐章分析/写作 token 消耗高与提示词缓存利用率低的问题，v0.3.0 在保持原有功能与数据兼容的前提下做了六件事：

1. **机械拆章（纯本地代码，不调用 AI）**：导入 TXT/EPUB 时，除原文件备份与 `chapters.json` 外，在书目录 `chapters/` 下为每章生成独立纯文本 txt（如 `第001章-标题.txt`）+ `index.json`；旧书首次加载/章节列表/首次分析前自动幂等补拆分；章节标题/正文更新同步重命名/重写 txt；纯本地、不花 token。
2. **分批发送（取代旧「短章合并」）**：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`（每批最多 1–10 章、3000–20000 字），按待分析章节顺序相邻累计封批、单章超限独立；旧 `shortMerge` 设置自动迁移（保留 enabled 含义）。
3. **写死固定 JSON + 本地按章回填 + 缺章/降级单独重试**：`{"chapters":[{"index":…}]}` 必须恰好包含本批每个 index 一次；本地按 index 拆分、逐章引文校验；缺章只把缺的章单独重试（绝不重发整批/成功章）；`lenientQuoteDegrade` 默认开——坏引文/字段本地丢弃并标 degraded，不整章重试；关闭时仍按 `maxMapRetries` 重试降级章；`content_filter` 不盲目重试。
4. **每本书独立分析会话 + 固定前缀**：`analysis-session.json` 保存固定 system 前缀指纹（sha256 截 32）、≤320 字滚动摘要、批次数/revision；同书同会话固定前缀逐字不变；滚动摘要/本批章节/文笔硬指标全部放在 system 之后（`metricsDigest` 不拼进 chapter/reduce system）；提示词版本/slim 开关/画像/补充/书名变化或「重新开始」时重建会话；`GET /api/v1/books/:id/analysis-session` 可查。
5. **精简 schema 与上下文、taste.map 默认关思考**：逐章紧凑 JSON 字段上限（summary≤50、plotPoints 1–3×25、characters≤4、plotTypes 1–3×12、style/structure 1–2×30、cautions 0–2×25、quotes 1–2×30、anchor≤30）；`slimContext` 默认开（画像 420/补充 300/硬指标 360 字）；仅 `taste.map` 默认 `thinking:'off'`（其余任务默认不变）；旧保存配置首次加载自动把 `taste.map` 迁移为 off（写 `migrations.v030`），之后尊重用户直接修改。
6. **用量/费用可见 + 引导式省钱**：采集缓存命中/未命中与 reasoning tokens；内置官方 DeepSeek `deepseek-flash` 价目估算（仅官方通道生效，其他通道不估算，避免误导）；书页显示分析前估算、本次用量（输入/缓存命中/未命中/命中率/输出/推理/费用）与会话信息；设置页「一键应用省钱推荐配置」（先确认改动；不动通道/模型/密钥；`outline/chapter.write/chapter.revise` 强度不变）。写作端（大纲/章节/编辑/一致性/人物/圣经/对话）提示词布局也改为稳定前缀在前、前情/例句/本章大纲/用户当前要求/最近消息在后。

## 2. 附件与 SHA256（v0.3.0 本地构建）

| 附件 | 本地文件名 | 大小（字节） | SHA256 |
| --- | --- | ---: | --- |
| 便携版 | `DeepFin-0.3.0-portable.exe` | 80,502,060 | `1be0aee63dd03235ad9461c4af7f556f16ee8738eab05d03e3ff4d9334f8d675` |
| NSIS 安装包 | `DeepFin-Setup-0.3.0.exe` | 87,886,054 | `056e34cfe36933f18976b4e61b52bdf25801c1226f68daf0b64125c7b3cb3247` |
| 启动器 | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`，FileVersion 0.3.0.0） | 14,336 | `3c8da47f8faad1e99fbc7f47966ac23395e1f7548dc2366dd740a1040adc96f1` |

- 三个 exe 均未做代码签名；Windows SmartScreen 可能提示「未知发布者」。可自行核对上表 SHA256。
- 启动器程序集/文件版本 0.3.0.0；旧 0.2.x exe 已从 `dist/` 清理避免混淆。
- 便携版数据在 exe 同目录 `data\`；NSIS 安装版默认 `%APPDATA%\DeepFin\data`；开发/浏览器模式数据在项目根 `data\`。升级不会清理数据；v0.3.0 首次加载旧书会自动生成 `chapters/` 与按需建立 `analysis-session.json`。

## 3. 安装与升级

- 推荐下载 **启动器 + 便携版**（或安装包）：把 `DeepFin.exe`（本地 `知鱼 DeepFin.exe`）与便携版放在同一目录，双击启动器；旧版 Windows（如 Windows Server 2019）启动器会自动为子进程加 `--no-sandbox --disable-gpu` 等兼容参数；现代 Windows 原样启动。也可直接双击便携版。
- 从 v0.2.1 升级：保留原 `data\` 目录即可；旧设置自动迁移（`shortMerge→batch`、`taste.map.thinking→off`、首次保存写 `migrations.v030`）；旧 `chapter-analyses.json` 继续可用。
- 价格估算与模型费用：以 DeepSeek 官方账单为准；应用内金额为参考估算（不含 embedding/画图，不内置中国法定节假日日历，周末/工作日按北京时间高峰 9–12、14–18 判断）。

## 4. 验证摘要（2027-01-01 实际运行）

- **自动化测试**：`npm test` **135/135 通过**（原 127 + 新增 8 个 v0.3.0 用例；含机械拆章/分批回填/会话/费用/迁移/降级/写作端顺序）。
- **真实 API 冒烟**（`tests/smoke/real-token-saving.mjs`，`dist/data` 临时副本，原数据未动，未打印密钥）：
  - ① 272 章书 4 个相邻短章（index 3,4,5,7；合计 8897 字）用默认 `batch 4 章/9000 字` + `taste.map=off`：**1 次 map 调用**（`reasoning_effort:'none'`、max_tokens 8192），按章回填 4 条 done、引文逐字校验通过；prompt 7,389（缓存命中 7,168 / 未命中 221）、completion 1,134；折合每章 1,847 输入 / 284 输出 tokens，对比旧逐章样本 5,035 / 2,546：**输入约 −63.3%、输出约 −88.8%**；任务费用估算 ¥0.0098（高峰）。
  - ② 副本 272 章记录「立即总评」`taste.reduce=low`：成功；reduce 2 次（首轮 32768/low 后本地校验降级触发兜底；第二轮 65536/low，prompt 38,820 中缓存命中 38,656）；任务 usage calls=2 / prompt 77,640 / completion 23,145 / reasoning 15,047 / cacheHit 38,656 / miss 38,984 / retries=1；费用估算 **¥0.2647**（高峰）；档案四层 6/5/5/4、plot_type_profiles 6、S2 10 维、S6 6 项、S1 存在、150 条例句全部嵌入、`basedOnChapters=272/272`、reduce 抽样 60 章/74,399 字符；仅 1 条 reduce 引文被校验丢弃并记 warnings；`profileStale=false`。
  - 脚本全流程捕获文本调用 4 次（map 1 + reduce 2 + 1 次辅助调用 570/80）+ embedding 5 次；另早期一次脚本断言误报后的重试成功 map 调用（7,389/1,054，估算 ¥0.0232）。合计真实文本调用 5 次，估算费用约 **¥0.299**（不含 embedding；以官方账单为准），低于 ¥0.5 预算。
  - 详细数据见 `docs/DEVELOPMENT.md §21`；脱敏结果在 `tests/smoke/last-token-saving-result.json`（gitignore，不随仓库提交）。
- **浏览器 E2E**：`npm.cmd run smoke:ui`（`tests/ui/real-ui.mjs`，真实后端 + mock 上游 + 无头 Edge）**39/39 步通过，152.4s，46 张浏览器截图**，JS 异常 0 / console.error 0 / CSP 违规 0。新增/更新断言覆盖：单书页分批选项/估算行（tokens）、map 请求 system 不含硬指标且 user 含滚动摘要+本批章节、完成后 .bh-run 显示缓存命中/未命中/命中率/推理/会话、analysis-session API；设置页分批上限保存与开关不丢自定义值、精简固定上下文/引文降级两开关、一键省钱预设确认弹窗与结果（不改通道/模型、创作型任务强度不变）。截图已刷新（`docs/screenshots/` 共 57 张：46 浏览器 + 5 最终 exe + 6 开发 Electron 窗口；最终 exe 的 5 张在桌面冒烟后更新）。
- **桌面 exe**：最终 v0.3.0 便携版 + 启动器复制到 `tests\.tmp\desktop-exe-v030\` 后运行 `tests/ui/desktop-smoke.mjs`：**9/9 步通过，47.8s**（启动窗口 30.3s；打包/便携模式、仅 127.0.0.1:8787、圆角+自绘标题栏、JS/CSP/console.error 0、导入/关键词本地检索/设置页新布局/创作台/画图工坊、关闭 exit 0 并释放端口）；数据在副本目录，原 `dist\data` 未写入；5 张 `desktop-exe-*` 截图已更新为 v0.3.0；详见 `docs/DESKTOP.md §14`。
- **未完成项**：仅未推送 GitHub / 未创建 Release（按本轮边界）；无其他未完成功能。

## 5. 已知限制

- DeepSeek 固定前缀缓存是服务端 best-effort 能力；应用只保证前缀稳定、不被易变内容污染，不保证每次命中或折扣；并发批次可能使用稍旧的滚动摘要（仅连续性用途，不影响章节结果）。
- 费用估算基于 2027-01-01 核验的官方 `deepseek-flash` 价目常量，官方可能调价；未内置中国法定节假日日历（节假日按工作日计价，以官方账单为准）；估算不含 embedding/画图；非官方/自定义通道不估算费用。
- 精简 schema 限制字段长度，逐章描述细节少于旧版；`lenientQuoteDegrade=true` 可能少保留坏引文（会在记录/档案中标 degraded 与 warnings）；`content_filter` 整批失败不自动逐章扩试，需要用户重试或调整内容。
- 机械拆章只复制原文纯文本（去掉插图标记）不修正原书错误；旧书首次加载会生成较多 txt（272 章约 272 个）。
- 旧数据兼容但不自动重算已有章节分析或档案；已有书不会自动应用省钱预设（需要时可手动一键应用）。
- 三个 exe 未代码签名；旧内核兼容参数仅针对便携版子进程（见 DESKTOP.md）。
