# 知鱼 DeepFin v0.3.2 发布说明

发布日期：2027-01-01 · 版本号：0.3.2 · 主题：**紧急缺陷修复：536 章大书点「开始分析 / 立即总评」长时间无反应、进度卡在 1%「任务开始」**

> 本轮只在本地提交，**未推送 GitHub、未创建 Release**（由 Chief 统筹发布）。发布时 GitHub 会把启动器附件名规范化为 `DeepFin.exe`（本地构建文件名是 `知鱼 DeepFin.exe`）。

## 1. 根因确认

- 现场：536 章新书 `b_mycjzd6z_090fb06482`（chapters.json 4.75MB），任务 `t_myck54yp_a59185e99153` 停在 running/progress=1/stage=starting/message=任务开始，无章节完成记录；用户点击后无进度条。
- 代码根因（v0.3.0 机械拆章回归，静态核对 + 新增单测复现路径确认）：
  - `BookAnalyzer._plainChapters(bookId)` 逐章 `await bookStore.readChapterTextFile(bookId, c.index)`（536 次串行）。
  - `readChapterTextFile` 每次都先 `getChapters(id)`（读取并 `JSON.parse` 4.75MB `chapters.json`）再 `getChapterFileManifest(id)`（又读取一次 4.75MB chapters.json）再读 txt；536 章约 **1072 次大 JSON 解析（≈5GB 解析量）**且串行阻塞 Node 事件循环数十秒。
  - `ensureChapterSplitFiles` 也每次都读 chapters.json，且校验用 `files.find` 为 O(n²)；`getChapterFileManifest`/`readChapterTextFile` 即使 manifest 有效也重读大 JSON。
  - `startAnalysis`（pending 预检）、`startSummarize`（进度预检）和 `startChapterAnalysis` 都先 `await _plainChapters` → POST 长时间不返回，前端 `await api.post` 没有任务可 attach，所以没有进度条；已创建的任务在 `_runChapterV3` 再次 `_plainChapters` → 卡在 1%「任务开始」。
- 历史 running 任务：应用启动时 `TaskManager.init` 会把残留 running 任务标为 `interrupted`（真实副本验证：`t_myck54yp_a59185e99153` 启动后 status=`interrupted`），无需清数据即可重新点分析；本轮未改用户原 dist/data。

## 2. 修复内容

### 2.1 后端读取性能（`src/storage/bookStore.js`、`src/taste/analyzer.js`）
- `BookStore._manifestValid(manifest, expectedCount)`：校验 manifest 结构/长度/索引递增/安全唯一文件名（纯内存小对象）。
- `getChapterFileManifest(id)`：manifest 有效且长度=meta.chapterCount → 直接返回，不再读 chapters.json；否则才 ensure 补拆分。
- `readChapterTextFile(id,index)`：不再先 `getChapters(id)`；用 meta.chapterCount 判断越界（404），manifest 取文件直接读，缺失/失败再 ensure 重建。
- 新增 `readChapterTextFiles(id, indexes=null)`：manifest 并发（16）批量读 txt，缺失/失败对应 null；新增 `getChapterMetaList(id)`：从 manifest 提供 `{index,title,charCount}`（不读 chapters.json，失效时回退一次 getChapters）。
- `ensureChapterSplitFiles(id)`：manifest 有效且与 meta.chapterCount 一致时不再解析 chapters.json；用 Map 校验（消除 O(n²) find）并确认 txt 存在；仅缺失/损坏/无 meta.chapterCount 极旧数据时读 chapters.json 重建（保持幂等/锁/异常）。
- `Analyzer._plainChapters(bookId)` 重写：ensure 一次 → `getChapters` **只读一次**（chapters.json 仅解析一次）→ `readChapterTextFiles` 批量读 txt（并发 16）→ 统一换行与 charCount（`plain.replace(/\s+/g,'').length`），返回结构仍 `{...c, content, charCount}`；txt 缺失/读取失败回退 `extractPlainText(c.content)`（插图占位行/空章口径不变）；旧自定义 bookStore 无批量方法时兼容逐章回退。
- 新增 `Analyzer._preflightChapters(bookId)`：优先 `getChapterMetaList` 轻量元数据（不读 chapters.json/txt；`content` 占位供 chapterProgress 判空章）；`startAnalysis`/`startSummarize`/`startChapterAnalysis` 预检改用它，保持空章 skipped、ANALYSIS_NOTHING_TO_DO、参数校验与错误码一致；任务内 `_runChapterV3`/`_summarize` 仍各加载一次（已快速）。

### 2.2 前端体验（`public/js/pages/book.js`、`public/styles.app.css`）
- 点「开始分析 / 立即总评」后、POST 返回前立即进入准备态：state.preparing（analyze/summarize）；所有分析/总评动作按钮 disabled（防重复），被点动作显示 spinner + **「准备中…」**；头部/报告 tab 显示 `[data-book-preparing]` 状态条「正在准备分析/总评… 请稍候」。
- POST 等待超过 2 秒：状态条追加「大书首次读取需要一点时间，请稍候」（定时器触发重绘）；POST 返回/失败后 finally 恢复按钮与状态（原有 409 接管、确认重置、错误提示、估算/会话行为不变）。
- 新样式 `.prepare-callout`（亮/暗主题 token，无内联样式/CSP 合规）；不改变其它页面/接口。

## 3. 验证（2027-01-01 实际运行）

### 3.1 自动化测试
- `npm test`：**140/140 通过**（v0.3.1 137 + 新增 `tests/chapter-read-perf.test.mjs` 3 用例）。
  - 320 章书 `_plainChapters`：getChapters 调用=1、readChapterTextFile=0、readChapterTextFiles=1；返回内容/charCount/插图行剥离/空章=0 正确；耗时在宽松上限内；`_preflightChapters` getChapters=0、不读 txt，空章 skipped=1。
  - 损坏 chapters.json 时 `getChapterFileManifest/readChapterTextFile/readChapterTextFiles/ensure/getChapterMetaList` 仍工作（证明不读大 JSON）；0 字节/缺失 txt 批量返回 null、单章触发 ensure 修复；越界/负数 404。
  - 改名/正文更新仍同步 manifest/txt/chars；无 txt/读取失败回退 `extractPlainText`、空白章 charCount=0。

### 3.2 真实复现（`tests/smoke/real-bigbook.mjs`，dist/data 临时副本，原数据只读，未打印密钥）
- 环境：Windows Server 2019、Node v26.15.1、官方 DeepSeek `deepseek-flash`、embedding bge-m3；副本设置 `batch=4 章/9000 字`、`concurrency=1`、slim/lenient 开、`taste.map=off`、`taste.reduce=low`（保留原通道/模型）。
- 启动后历史残留任务 `t_myck54yp_a59185e99153` → **interrupted**（stage starting, progress 1）。
- `GET /books/b_mycjzd6z...` 首次加载（536 章 ensureChapterSplitFiles）**218ms**。
- `POST /books/:id/analyze {mode:'chapter'}`：**返回 38ms**（修复前需等 536 章预检数十秒且无反馈）；任务 **1170ms** 首次进展到 progress=3% stage=preparing；首批（默认 9000 字 → 实际 3 章约 8610 字，1 次 map）完成于 **5746ms**，done=3、progress=5%、stage=extracting；随即取消任务 → cancelled（避免继续 536 章花费）。
- `POST /books/:id/summarize {updateGlobal:false}`（基于已完成 3 章）：**返回 20ms**；**469ms** 首次进展到 progress=68% stage=summarizing；任务最终 **completed 100%**（lastRun=summarize/completed）。
- 真实调用与费用：map(6716 输入/833 输出)、reduce(2388/5574)、other(553/34)，embedding 1 次；按官方 DeepSeek flash 高峰价估算合计 **¥0.0335**（< ¥0.1 预算；以官方账单为准）。结果 `tests/smoke/last-bigbook-result.json`（gitignore，仅脱敏耗时/进度/usage）。

### 3.3 浏览器 E2E（mock）
- `tests/ui/real-ui.mjs`：**41/41 步通过**（181.6s，50 张浏览器截图；docs/screenshots 共 61 张 = 50 浏览器 + 5 最终 exe + 6 开发 Electron）。新增「大书（500 章）」步骤：API 导入 500 章书；MutationObserver 捕获「准备中…」按钮禁用 + spinner + `.prepare-callout`；开始分析点击后 **527ms** 出现进度卡；立即总评（人为延迟 POST 2.2s 以验证 >2s 慢提示）出现「大书首次读取需要一点时间」后 **2733ms** 出现进度卡，任务完成 lastRun.status=completed/autoSummarized=false/档案可用；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）。

### 3.4 桌面 exe
- 最终 v0.3.2 便携版 + 启动器复制到 `tests\.tmp\desktop-exe-v032\` 后运行 `tests/ui/desktop-smoke.mjs`：**9/9 步通过，50.0s**（启动窗口 33.1s）；打包/便携模式、仅 127.0.0.1:8787、圆角+自绘标题栏、JS/CSP/console.error 0、书卡/侧栏删除入口断言、导入/关键词本地检索/设置页/创作台/画图工坊、关闭 exit 0 释放端口；数据在副本目录，原 `dist\data` 未被测试写入；5 张 `desktop-exe-*` 截图更新为 v0.3.2；详见 `docs/DESKTOP.md §16`。

## 4. 附件与 SHA256（v0.3.2 本地构建）

| 附件 | 本地文件名 | 大小（字节） | SHA256 |
| --- | --- | ---: | --- |
| 便携版 | `DeepFin-0.3.2-portable.exe` | 80,525,359 | `4940ac9208ee340ea6ed0452e7e6c97732f94a30fd221f8abd3c69bfda202023` |
| NSIS 安装包 | `DeepFin-Setup-0.3.2.exe` | 87,892,431 | `eb4bdca70207392257775e213f4f9fee864d858aa9fbc54066abed2144640e37` |
| 启动器 | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`，FileVersion 0.3.2.0） | 14,336 | `e2eb0dba7c29f179ff14de24495ce3c7e9437e5e8a6405bcbe8ff00825ea4fb3` |

- 三个 exe 均未签名；旧 0.3.1 exe 已从 `dist/` 清理；便携版数据在 exe 同目录 `data\`，安装版默认 `%APPDATA%\DeepFin\data`；升级保留数据即可，格式未变。
- 从 v0.3.1/v0.3.0/v0.2.x 升级：替换 exe（或安装包覆盖）即可；v0.3.2 只优化读取/预检/反馈，不改数据格式与模型提示词。

## 5. 已知限制
- 536 章首次导入/机械拆章写出 txt 文件仍需少量时间（每章一个独立文件，这是导入一次的成本）；之后打开书/分析只读一次 chapters.json + 批量读 txt（不再逐章解析大 JSON）。
- 极旧/自定义缺少 meta.chapterCount 或 manifest 缺失的数据，首次仍可能回退读一次 chapters.json 并补拆分（幂等，一次性）。
- 前端 2 秒慢提示基于计时器；若 POST 在 2 秒内返回则只短暂显示准备中/进度卡，属正常。
- 真实复现只跑了首批（3 章）与 3 章立即总评后取消/完成，未跑整本 536 章（控制成本）；整本可靠性沿用 v0.2.1/v0.3.0 总评逻辑（预算/兜底/会话按章检查点）。
- 三个 exe 未签名；NSIS 安装包未做自动化安装/卸载验证；历史真实模型 smoke 未重跑（本轮只复现大书路径）。
