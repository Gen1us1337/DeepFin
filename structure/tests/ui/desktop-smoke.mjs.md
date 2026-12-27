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
