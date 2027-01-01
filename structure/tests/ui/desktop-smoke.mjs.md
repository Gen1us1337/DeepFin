# tests/ui/desktop-smoke.mjs

## 职责
打包后的 Windows 桌面 `.exe` 真实启动自测（`npm run smoke:desktop`；不进默认 `npm test`）：用 `--remote-debugging-port=<port>` 启动真实 exe（默认 `dist/知鱼 DeepFin.exe` 启动器，其次便携版，再次 `win-unpacked`），通过 CDP 驱动独立桌面窗口验证：窗口加载/无 JS 报错、数据目录按约定落在可写位置（便携版 `<exe 目录>\data` + `.deepfin-runtime`；安装版 `%APPDATA%\DeepFin\data`）、真实导入 TXT 并写入数据目录、设置页读取真实后端设置且密钥不回显、截图、关闭窗口后进程退出与后端端口释放、清理本次测试数据。结果写 `tests/smoke/last-desktop-result.json`（gitignored）。

## 导出与签名
CLI 脚本（无导出）。`findExe(arg)`：传入路径优先；否则 `dist/知鱼 DeepFin.exe` → `dist/DeepFin-*-portable.exe`（排序最后一个）→ `dist/win-unpacked/*.exe`。`connectToApp(debugPort,{timeoutMs=60000})`：轮询 `http://127.0.0.1:<debugPort>/json/list` 找 `type==='page'` 且 URL 匹配 `^http://127\.0\.0\.1:\d+/` 的目标 → `CdpPage.connect()` → `setViewport(1440,900)`。`httpStatus(url)`、`killTree(pid)`（taskkill /T /F 兜底）。`step(name, fn)` 记录步骤。清理目标 `cleanupTargets` 仅限运行前不存在的：`<exe目录>\data`、`<exe目录>\.deepfin-runtime`、`%APPDATA%\DeepFin`（由 `preExisting` 映射与名称/位置白名单校验）。

## 启动环境
- `spawn(exePath, ['--remote-debugging-port=<port>'], {cwd:exeDir, env: DEEPFIN_DISABLE_UPDATE_CHECK=1, DEEPFIN_LOG_LEVEL=warn, DEEPFIN_NO_ERROR_DIALOG=1})`；env 为父进程环境副本，**删除 `ELECTRON_RUN_AS_NODE`**（否则 Electron 退化为普通 Node）；不设 `DEEPFIN_DATA_DIR`（验证默认目录）。
- 启动器在旧内核（build<19041）上会为子进程关闭 Chromium 沙箱并追加 `--no-sandbox`；现代 Windows 不做改动。

## 验证步骤（最近一次全通过，结果字段见下）
1. 启动 .exe（启动器 → 便携版解压 → Electron 窗口）并发现页面 CDP 目标（窗口标题最终为「知鱼 DeepFin」、URL 为 `http://127.0.0.1:<port>/`）。
2. 页面加载完成：书库首屏/侧栏可见；`document.title` 含品牌；`window.deepfinDesktop.isDesktop === true`；`window.require`/`window.process` 为 undefined（preload 最小暴露）；JS/CSP 错误 0。
3. 读取 `desktop-runtime.json`（便携版在 `<exe目录>\.deepfin-runtime\`）：`packaged=true`、`portableMode=true`、`dataDir=<exe目录>\data`、`userDataDir=<exe目录>\.deepfin-runtime`；数据目录不在 asar 内；`GET /api/v1/health` 正常（仅 127.0.0.1）。
4. 窗口内真实导入 `tests/smoke/sample-book.txt`：导入成功 → 书卡出现 → `<dataDir>\books\<id>\meta.json` 与 `chapters.json`（3 章）存在；截 `docs/screenshots/desktop-exe-library.png`。
5. 窗口内切到设置页：六区渲染、`#apiBaseUrl === http://127.0.0.1:<后端端口>/api/v1`、3 个密钥输入框为空（不回显）；截 `docs/screenshots/desktop-exe-settings.png`。
6. `window.close()` → 等待启动器/子进程退出（12s，兜底 `Browser.close`/taskkill）→ 轮询后端端口连接失败（释放）；清理测试数据目录；结果 `{ok:true,exePath,exeSizeMB,backendPort,dataDir,steps,screenshots,pageErrors}`。

## 调用方式 / 参数 / 返回
`node tests/ui/desktop-smoke.mjs [exePath]` 或 `npm.cmd run smoke:desktop`。无参数时按 `findExe` 选择。退出码 0=通过、1=失败；失败截图 `docs/screenshots/_desktop-fail.png`（gitignored）。最近一次结果摘要见 `docs/DESKTOP.md` 与最终交付回报（`tests/smoke/last-desktop-result.json` 不入库）。

## 依赖
Node 内置 `child_process/fs/promises/os/path/url`、`tests/ui/cdp.mjs`（`CdpPage`、`waitFor`、`freePort`、`sleep`）、已构建的 `dist/` 产物（`npm run build:win`）、`tests/smoke/sample-book.txt`。运行环境需允许 GUI 窗口（本机 Session 1 交互会话验证）。

## 数据流
spawn exe → 启动器/便携版 → Electron 主进程（`PORTABLE_EXECUTABLE_DIR` → userData/data 解析）→ 后端监听回环端口 → 窗口加载 → `desktop-runtime.json` → CDP 操作窗口（导入/路由）→ 真实数据写入 `<exe目录>\data` → 截图/断言 → `window.close()` → Electron `before-quit` 关闭后端 → 启动器/stub 退出 → 测试进程等端口释放并清理。

## 示例
```text
$ node tests/ui/desktop-smoke.mjs
知鱼 DeepFin · Windows 桌面版（.exe）启动自测
  可执行文件：E:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe（… MB）
  ✔ 启动 .exe 并发现独立桌面窗口（CDP）…
  ✔ 窗口页面加载完成：品牌/书库首屏、无 JS/CSP 报错…
  ✔ 读取运行信息：打包模式、后端端口、默认数据目录…
  ✔ 桌面窗口内真实导入 TXT：书库出现书卡，数据写入默认数据目录…
  ✔ 桌面窗口内打开设置页：读取真实后端设置、六分区渲染、无报错…
  ✔ 关闭窗口 → 应用退出 → 后端端口释放…
结果：通过（6 步通过，0 失败）
```

## 限制 / 备注
- 只验证便携版/启动器链路（`dist/知鱼 DeepFin.exe` → `DeepFin-0.1.0-portable.exe` → Electron）；NSIS 安装包的真实安装/开始菜单快捷方式未在自动化中执行（未静默安装测试），仅构建成功并存在于 `dist/`。`win-unpacked` 也可作为参数传入做冒烟。
- 强制使用 `--remote-debugging-port` 调试端口（仅本机回环）；自测结束关闭该窗口与进程。若误留 Electron 进程会占单实例锁，测试会失败退出（可手动结束 `electron` 进程）。
- 本机（Windows Server 2019 17763）需由启动器对旧内核关闭 Chromium 沙箱；直接运行原始便携版验证时需自行加 `--no-sandbox` 或 `ELECTRON_DISABLE_SANDBOX=1`（见 `docs/DESKTOP.md` 已知限制）。
- 自测数据使用 `sample-book.txt`（3 章 mock 文本），不含真实用户数据与密钥；运行前已存在的用户数据目录不会被删除。
- 测试环境 `%APPDATA%` 可能不可写（如受限运行环境）：便携版数据/运行目录位于 exe 同目录，避开该限制；安装版默认 `%APPDATA%\DeepFin\data` 在普通 Windows 用户环境可用。

---

## 里程碑 4 增补
- 新增第 7 步「桌面窗口内进入创作台」（关闭窗口前）：Node fetch 对 `http://127.0.0.1:<port>/api/v1/demo/seed` POST `{}` 注入示例数据 → 页面 `location.hash='/works'` → 点 `.works-page .page-head [data-works-action="new"]` → 填 `#wmTitle='桌面端创作台验证'`、`#wmInsp`（原生 setter + input 事件）→ 点 submit → 等 `#/work/` + `.studio-page #studioCenter .studio-center-inner` 且无加载块 → 断言创作台文本含 桌面端创作台验证/对话式创作/生成大纲/章节目录/人物图鉴/大纲/故事圣经/导出 → 数据目录 `data/projects/` 有作品目录 → 无 JS/CSP 错误 → 截图 `docs/screenshots/desktop-exe-studio.png`。
- 步骤数由 6 变为 7；截图新增 `desktop-exe-studio.png`。运行结果见 `docs/DESKTOP.md`。

---

## 里程碑 5 增补
- 新增第 8 步「桌面窗口进入画图工坊」（在进入创作台之后、关闭窗口之前）：`location.hash='/art'` → 等 `.art-page .art-setup`、15 个 `.style-chip` 与 `.art-char-empty`；断言页面文本含 画图工坊/人物画图/自由创作/画面情节描述/国风二次元/日系二次元/赛璐璐/水墨/赛博朋克/开始画图；断言无模型配置的桌面环境显示「画图模型未配置」「去设置配置画图模型」+ `a[href="#/settings"]`，且 `[data-art-action="generate"]` 为 disabled；切自由创作模式出现 `#artScene`、可输入描述且无画图键时生成按钮仍 disabled；切回人物模式显示 `.art-char-empty`；侧栏主导航数=6；JS/CSP 错误 0；截图 `docs/screenshots/desktop-exe-art.png`。
- 步骤总数 7 → **8**；桌面截图 3 → **4**（`desktop-exe-{library,settings,studio,art}.png`）。运行结果见 `docs/DESKTOP.md §9`。

---

## v0.2.0 阶段 3 增补（最终 exe 适配：圆角标题栏 / 关键词 tab / 设置页新布局）
- **步骤总数 8 → 9**（在导入与设置之间新增关键词步骤；设置步骤重写；首屏步骤增加桌面壳断言）：
  1. 启动 exe + 发现窗口（同前）。
  2. 页面加载：保留原断言，新增 `.app` 底部圆角 `borderBottomLeftRadius > 0`、`#titlebar` 顶部圆角 `borderTopLeftRadius > 0`（实际均为 12px）、`#titlebar` 显示且含品牌「知鱼 DeepFin」、`[data-win]` 3 个按钮、`body.desktop-shell` 类。
  3. 运行信息（同前；临时数据目录清理逻辑不变）。
  4. 导入 TXT（同前；`desktop-exe-library.png` 更新）。
  5. **新增「桌面窗口内进入单书页」**：点 `.book-card` → 等 `#/book/` + `.book-head` + `.book-tabs` 三 tab（口味报告/章节分析/关键词找情节）→ 点 `[data-book-tab="keywords"]` → 等 `.kw-query-card` + `.kw-intro-card` + `#keywordRankingMount` → 输入「林晚」→ `kw-add` → `kw-search` → 等 `.kw-row` 与 `.kw-summary` 含「章命中」→ 断言结果含「相对分非概率/命中/密度」与 `mark` 高亮 → 勾选第一条 `[data-kw-select]` → 等 `.kw-analyze-bar` 含「已选 1 章」→ 截图 `docs/screenshots/desktop-exe-book-keywords.png`；**无模型 Key 也通过（本地检索不调用模型）**；JS/CSP 0。
  6. **设置页步骤重写**：等待 `#tasksCard .task-row` 16、`#analysisCard`、`#connectBox .connect-grid`、`#aboutBox .about-list`、`#personasBox`、`#appearBox`、`#updateBox`；文本断言「模型与思考/分析与文笔/人设与口吻/外观/自动更新/应用间通信/关于」；`#apiBaseUrl` 等于动态后端地址；`#tasksCard .task-row` = 16、滑块 ≥14（实际 14）、任务文本含「AI 关键词建议」且不含「预留」；`#channelsCard .channel-card` 或 `.note-empty` 存在；`#analysisCard` 含 `#clicheWordsInput`/默认分析方式/短章合并/AI 腔词表；`#apiBox input[type=password]`（旧直连折叠区）与设置页密码输入值全为空（不回显明文）；截图 `desktop-exe-settings.png` 更新。
  7. 创作台（同前；`desktop-exe-studio.png` 更新）。
  8. 画图工坊（同前；`desktop-exe-art.png` 更新）。
  9. 关闭窗口 → 退出 → 端口释放（同前）。
- **最终运行（2027-01-01，`dist\知鱼 DeepFin.exe` → `DeepFin-0.2.0-portable.exe`）**：**9/9 步通过，47.1s**（启动/解压 30.5s；旧内核经启动器追加 `--no-sandbox`）；`pageErrors` JS 0 / console.error 0 / CSP 0；5 张桌面截图；首次失败为测试断言 `.app` 顶部圆角（实际圆角在标题栏顶部 + `.app` 底部），修正测试后通过；失败截图 `_desktop-fail.png` 删除，遗留测试数据清理。
- **截图**：`docs/screenshots/` 桌面 exe 截图 4 → **5** 张（新增 `desktop-exe-book-keywords.png`）；全目录共 54 张（43 浏览器 + 5 桌面 exe + 6 开发 Electron 窗口）。
- 结果文件：`tests/smoke/last-desktop-result.json`（gitignore）。运行记录与 SHA256 见 `docs/DESKTOP.md §12`。
- 限制：NSIS 安装包未做自动化安装验证；`desktop-dev.mjs` 未重跑；本地构建用 `node_modules/electron/dist` 绕过 Electron 下载卡住（见 `docs/DESKTOP.md §12.2`）。

---

## v0.2.1 增补（最终 v0.2.1 exe 实测，副本目录）
- 做法：把 `dist\知鱼 DeepFin.exe`（FileVersion 0.2.1.0）与 `dist\DeepFin-0.2.1-portable.exe` 复制到 `tests\.tmp\desktop-exe-v021\`，执行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"`；不直接运行 `dist` 启动器、不写用户 `dist\data`（数据目录为副本 `tests\.tmp\desktop-exe-v021\data`）。
- 结果（2027-01-01）：**9/9 步通过，45.3s**（启动/解压发现窗口 26,114ms）；`ok=true`、`pageErrors={jsErrors:[],consoleErrors:[],cspViolations:[]}`；结果 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤结果：① 启动 launcher→portable→Electron CDP 26.1s；② 标题「知鱼 DeepFin」、preload 只读、无 `window.require/process`、圆角（`#titlebar` 顶 12px / `.app` 底 12px）+ 3 窗口按钮；③ `packaged=true`/`portableMode=true`、仅 `127.0.0.1:8787`、数据/ userData 均在副本目录；④ 真实导入 `sample-book`（3 章）落盘；⑤ 单书页三 tab + 关键词「林晚」本地检索 3 章命中/高亮/勾选 1 条、未调用模型；⑥ 设置页 2 通道卡片/16 任务/14 思考滑条/分析与文笔/密钥框为空、API 基地址一致；⑦ 示例数据→新建作品→创作台渲染且 `projects/` 落盘；⑧ 画图工坊 15 预设/无画图模型引导/禁用生成；⑨ `window.close()` → exit 0 → 端口 8787 释放。
- 截图：`desktop-exe-{library,book-keywords,settings,studio,art}.png` 5 张更新为最终 v0.2.1 exe；`docs/screenshots/` 共 57 张（46 浏览器 + 5 exe + 6 开发 Electron 窗口）。
- 清理/数据安全：脚本清理自建副本 data/.deepfin-runtime（`Test-Path` 均 False）；原 `dist\data` 无 `profile.json`、`meta.analysis.lastRun=chapter/cancelled`、meta.json mtime 09:48:37 未变（未被写入）；旧 0.2.0 exe 已清理；无 `_desktop-fail.png`。
- 限制：未重跑 `desktop-dev.mjs`；NSIS 包未自动化安装/卸载验证；`desktop-smoke` 不连接真实模型；未重跑 `smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords`。

## v0.3.0 增补
- 设置页分析区文案断言由“短章合并”改为“分批发送”并断言“精简固定上下文”；其余 9 步（窗口/圆角/页面/关闭）/任务滑条数量 16 等断言不变；v0.3.0 最终 exe 需重跑。

- v0.3.0 最终 exe 实测：9/9 步通过（47.8s，启动 30.3s），pageErrors 0，5 张 desktop-exe 截图更新；见 docs/DESKTOP.md §14。

## v0.3.1 增补
- 桌面书库步骤新增断言：`.book-card [data-lib-action="delete-book"]` 与 `#sidebar [data-side-action="delete-book"]` 存在且 aria-label 含「删除」；点击书卡改用 `.book-card .book-card-main`（书卡现为 article + 内层链接 + 同级删除按钮）。其余步骤不变；最终 v0.3.1 exe 重跑 9 步并刷新 5 张 desktop-exe 截图。

- v0.3.1 最终 exe 实测：9/9 步通过（48.7s，启动 29.7s），书卡/侧栏删除入口断言通过，5 张 desktop-exe 截图更新为 v0.3.1；docs/screenshots 共 61 张；见 docs/DESKTOP.md §15。

- v0.3.2 最终 exe 实测：9/9 步通过（50.0s，启动 33.1s），5 张 desktop-exe 截图更新为 v0.3.2；原 dist/data 未写入；见 docs/DESKTOP.md §16。


## v0.4.2 增补（10 步）
- `connectToApp` 不再设置 `Emulation.setDeviceMetricsOverride 1440×900`，保留真实默认窗口 1100×720（5 张 desktop-exe 截图随之变为 1100×720）。
- 第 2 步新增：读取 `window.outerWidth/outerHeight/innerWidth/innerHeight` 与（可用时）CDP `Browser.getWindowForTarget/Browser.getWindowBounds`，断言默认窗口 1100×720；断言文档与 #main 无横向溢出（书库页）。
- 原「关闭窗口」步骤替换为第 10 步「关闭提示框（v0.4.2）」：点标题栏 `[data-win="close"]` → 等 `#closeDialogRoot .cd-box`（3 按钮、默认聚焦最小化、alertdialog/aria-modal、文案含无任务提示）→ 截图 `docs/screenshots/desktop-exe-close-dialog.png` → 点取消（弹窗消失、页面/后端仍可用）→ 再开 → 点「最小化到任务栏」（弹窗消失、进程未退出、/health 200；尽量读 CDP windowState）→ 再开 → 点「关闭应用」→ 等进程退出且 exit code 0、后端端口释放。兜底 `killTree(child.pid)` 仅作用于本测试启动的子进程（不触碰用户进程）。


## v0.4.2 合并收尾增补（原生保存导出步骤，共 10 步）
- 启动环境新增 DEEPFIN_SAVE_DIR=<exe 目录>/save-out（测试钩子：跳过原生保存对话框直接落盘，走同一写入/回退逻辑），启动前创建该目录；cleanupCandidates/清理白名单加入 save-out（仅 exe 目录下）。
- 新增「桌面原生保存（v0.4.2）」步骤（位于画图工坊之后、关闭提示框之前）：API POST /taste/questionnaire 生成临时画像 → #/taste 等导出按钮可用 → 点「导出 Markdown」→ 断言 toast「已保存：我的口味卡片.md」且 save-out/我的口味卡片.md 存在、开头「# 我的口味卡片」→ 把 save-out/我的口味卡片.html 设为只读（chmod 0444）→ 点「导出 HTML 卡片」→ 写入 EPERM → 自动回退 data/exports/我的口味卡片.html → 断言 .modal-save-fallback 显示「所选位置没有写入权限」、完整路径等于 <dataDir>/exports/我的口味卡片.html、含「复制路径」「知道了」按钮、路径字体 13px；HTML 文件存在且含 <html 与「我的口味卡片」→ 截图 docs/screenshots/desktop-exe-save-fallback.png → 点复制路径（等待含「复制」toast，失败容错）→ 点知道了关闭弹窗；JS/CSP 0。

## v0.5.0 增补
- 单书页：紧凑头部检查 + 书籍信息抽屉（含分析方式/选项/补充说明/历史版本/费用估算/评分说明）与截图 desktop-exe-book-info.png。
- 创作台：标题/对话/导出 + 5 个入口；章节抽屉默认收起，点入口展开 aria-expanded=true，再点同入口收起；文字断言适配新入口名。
- 画图工坊：等待改为 .art-summary-bar；中间含开始画图主按钮与图片库；生成设置抽屉默认收起→点入口展开（15 预设/人物空态）→打开参考章节多选（搜索框+列表）截图 desktop-exe-art-drawer.png→关抽屉截 desktop-exe-art.png。
- 关闭提示框：点 × 后等待 2.2s，断言 #closeDialogRoot .cd-box 仍只有 1 个且可见、3 按钮可用；读取 <userData>/desktop-startup.log 新片段含 `renderer ack received; fallback timer canceled` 且无 `native fallback` / `renderer ack timeout`；随后取消/最小化/关闭应用/exit 0/端口释放流程保持。
- 仍使用隔离副本 exe（tests/.tmp/desktop-exe-vXXX）与随机端口，DEEPFIN_SAVE_DIR 钩子不变。


### v0.5.0 最终实测（2027-01-01）
- 10/10 步通过（62.7s）；隔离副本 `tests/.tmp/desktop-exe-v050`，测完已删除；launchEnv 新增 `PORT=<freePort>`（本次 49550）并断言 `found.port !== 8787`，不再占用用户 8787；cleanup 仍只清理本次新建的 data/.deepfin-runtime/save-out。
- 关闭框日志断言改为读取整个 `<userData>/desktop-startup.log`：含 `renderer ack received; fallback timer canceled`，不含 `native fallback`/`renderer ack timeout`（首次断言误把 logBefore 取在 ack 之后，已修）；等待 2.2s 单框断言通过。
- 空作品画图步骤：无人物/无章节时参考章节入口按 sceneDisabled 为 disabled（只断言入口存在+禁用），多选面板展开由浏览器 E2E 覆盖；desktop-exe-art-drawer.png 截抽屉（人物空态/预设/参考章节入口）。
- 刷新 9 张 desktop-exe 截图（新增 book-info、art-drawer）；docs/screenshots 共 121 张（105 浏览器/工作流 + 7 开发窗口 + 9 最终 exe）。

