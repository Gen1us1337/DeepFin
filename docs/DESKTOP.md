# 知鱼 DeepFin · Windows 桌面版（Electron）

> 交付形态：双击即可运行的 Windows 桌面程序。独立窗口（无浏览器标签栏/地址栏），**所有界面仍由 `public/` 的 HTML/CSS/JS 代码渲染**（与浏览器模式同一套前端）；后端继续是纯 Node 标准库实现（`src/`），在 Electron 主进程内启动，只监听 `127.0.0.1`。
> 相关：`electron/main.cjs`、`electron/preload.cjs`、`structure/electron/*.md`、`docs/FRONTEND.md`、`docs/API.md`、`docs/DEVELOPMENT.md`。

## 1. 产物（`npm run build:win` 生成到 `dist/`，gitignore）

| 文件 | 作用 | 大小（0.1.0 构建） |
|---|---|---|
| `dist/知鱼 DeepFin.exe` | **推荐双击入口：启动器**（.NET WinExe，14 KB = 14,336 字节）。现代 Windows 原样转启便携版；旧内核（build < 19041）自动为子进程关闭 Chromium 沙箱并追加 `--no-sandbox` | 14 KB |
| `dist/DeepFin-0.1.0-portable.exe` | electron-builder **免安装便携版**（单文件 exe，运行时自解压到临时目录） | 76.47 MB（80,181,789 字节） |
| `dist/DeepFin-Setup-0.1.0.exe` | electron-builder **NSIS 安装包**（非一键、可选安装目录、当前用户安装、桌面/开始菜单快捷方式「知鱼 DeepFin」、卸载不删数据） | 83.55 MB |
| `dist/win-unpacked/` | 解包目录（`知鱼 DeepFin.exe`、`resources/app.asar` + `app.asar.unpacked/{src,public,examples,package.json}`、Electron 运行时）；可单独用于冒烟 | — |
| `dist/DeepFin-Setup-0.1.0.exe.blockmap` / `builder-debug.yml` | 构建附带文件 | — |

- 以上产物在本机 Windows 10.0.17763（Server 2019）构建成功；`electron-builder 26.18.0`、`electron 33.4.11`、`appId com.gen1us.deepfin`、`productName 知鱼 DeepFin`。
- **未做代码签名**（无证书）：首次运行 SmartScreen 可能提示未知发布者，选择「更多信息 → 仍要运行」即可；这不影响功能。
- **构建配置**在 `package.json` 的 `build` 字段（`files` 仅含 `electron/src/public/examples/market/package.json`；`.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/` 均不打包；`asar: true`；`asarUnpack` 解包 `src/public/examples/market/package.json` 到 `app.asar.unpacked`；`win.target: nsis + portable x64`）。

## 2. 构建 / 运行命令

```powershell
# 首次安装开发依赖（devDependencies：electron ^33.4.11 + electron-builder ^26.18.0）
npm.cmd install

# 开发模式（Electron 窗口 + 项目根 data/，热改前端后重新加载窗口即可）
npm.cmd run desktop

# 构建 Windows 成品：图标 → electron-builder（nsis + portable）→ 启动器
npm.cmd run build:win

# 只生成 dist/win-unpacked（不打包安装器，较快）
npm.cmd run pack

# 只重新生成图标 / 启动器
node scripts/make-icon.mjs      # 重新生成 build/icon.ico、build/icon.png
npm.cmd run launcher            # 只重新编译 dist/知鱼 DeepFin.exe
```

构建镜像/网络（本机实测）：如 npm registry 慢或卡住，可清掉 `HTTP_PROXY/HTTPS_PROXY` 并设置：

```powershell
Remove-Item Env:HTTP_PROXY,Env:HTTPS_PROXY,Env:http_proxy,Env:https_proxy -ErrorAction SilentlyContinue
$env:ELECTRON_MIRROR='https://npmmirror.com/mirrors/electron/'
$env:ELECTRON_BUILDER_BINARIES_MIRROR='https://npmmirror.com/mirrors/electron-builder-binaries/'
$env:CSC_IDENTITY_AUTO_DISCOVERY='false'
npm.cmd install --registry=https://registry.npmmirror.com --no-audit --no-fund
npm.cmd run build:win
```

**Electron 二进制安装排障（本机实际遇到）**：npm 11 的 install-scripts 策略可能跳过 Electron 的 postinstall（`node_modules/electron/dist/electron.exe` 缺失）；`electron-builder` 打包时会自行下载 Electron 压缩包，所以只打包不受影响，但 `npm run desktop` 需要本地二进制。可手动执行：`node node_modules/electron/install.js`。若脚本退出 0 但 `dist/` 只有 `LICENSES.chromium.html`（Node 26 下旧版 `extract-zip` 的异常），可手动解压缓存中的 `electron-v33.4.11-win32-x64.zip` 到 `node_modules/electron/dist/` 并写入 `node_modules/electron/path.txt`（内容 `electron.exe`）。本机已按此修复并验证。

## 3. 目录与数据（重要）

`electron/main.cjs` 在 `app ready` 之前确定目录并 `app.setPath('userData', …)`；启动后写 `<userData>/desktop-runtime.json`（`url/port/dataDir/packaged/portableMode/userDataDir/pid/startedAt`，**无密钥**）与 `desktop-startup.log`（诊断）、`desktop-error.log`（异常）。

| 运行形态 | 判定依据 | 数据目录（`data/`：settings、books、taste、projects、plugins…） | Chromium userData（锁/缓存） |
|---|---|---|---|
| **免安装便携版**（推荐直接分发） | electron-builder 注入的 `PORTABLE_EXECUTABLE_DIR`（= 真实 exe 所在目录） | **`<exe 所在目录>\data`**（绿色便携：数据随 exe 走，移动/备份 exe 所在文件夹即可） | `<exe 所在目录>\.deepfin-runtime` |
| **安装版（NSIS）** | 无 portable 变量且 `app.isPackaged` | **`%APPDATA%\DeepFin\data`**（卸载不删除） | `%APPDATA%\DeepFin` |
| 开发模式（`npm run desktop`） | `!app.isPackaged` 且无覆盖 | `<项目根>\data`（已 gitignore） | `<项目根>\.deepfin-userdata` |
| 环境变量覆盖 | `DEEPFIN_DATA_DIR=<dir>`（可另设 `DEEPFIN_USER_DATA_DIR`） | `<dir>` | `<dir 父目录>\.deepfin-userdata` 或 `DEEPFIN_USER_DATA_DIR` |

- `.env.local` **不打包、不读取**（打包版）。打包版模型配置来自数据目录的 `settings.json`（用户在设置页填写后保存）或数据目录预置文件；开发模式仍读项目根 `.env.local`（简单 KEY=VALUE 解析），`.env.local` 里的密钥不会进入 exe/asar。
- 设置页「关于」与数据说明文案：便携版写 `<exe 目录>\data`（文档/关于区同时说明 `%APPDATA%\DeepFin\data` 与开发模式 `data/`）。
- 单实例：`app.requestSingleInstanceLock()`；第二次启动会聚焦已有窗口（锁文件在 userData 目录）。
- 应用内后端只绑定 `127.0.0.1`，端口优先 `settings.server.port`（默认 8787），被占用自动改用系统空闲端口；窗口加载 `http://127.0.0.1:<port>/`。设置页「应用间通信」的基地址来自 `location.origin`，自动显示实际端口。

## 4. 安全设置

- `BrowserWindow`: `contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`（现代 Windows 下生效）、`webSecurity:true`、`spellcheck:false`；preload 仅通过 `contextBridge` 暴露只读 `window.deepfinDesktop = {isDesktop, platform, electron}`，不暴露 `ipcRenderer/require/process`。
- `Menu.setApplicationMenu(null)` + `autoHideMenuBar`；`setWindowOpenHandler` 一律 `deny`，仅 `http/https` 外链交由 `shell.openExternal`；`will-navigate`/`will-redirect` 拦截非本机地址；`did-fail-load` 记录。
- 会话权限：仅允许 `clipboard-sanitized-write`（复制例句/令牌），其余请求拒绝。
- `window-all-closed → app.quit()`；`before-quit` 只拦截一次，`backend.close()`（SSE 结束、HTTP 关闭、任务持久化）与 2.5s 超时后退出，释放端口。
- 不打开外部浏览器、无遥测、无自动更新下载（更新检查仅访问 GitHub Release API，可在设置关闭）。
- **Chromium 沙箱兼容（重要取舍）**：部分旧版 Windows 内核/受限宿主（如本机 Windows Server 2019 build 17763）上 Chromium 渲染进程沙箱在创建窗口时崩溃（进程在 main 执行前退出）。因此 `dist/知鱼 DeepFin.exe` 启动器在**OS build < 19041** 时只为子进程设置 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`；**Windows 10 2004+ / Windows 11 不加任何开关，沙箱保持开启**。`DEEPFIN_FORCE_SANDBOX=1` 可强制不改沙箱；`DEEPFIN_NO_SANDBOX=1` 可强制关闭。上述旧内核场景下应用仍保持 `contextIsolation` + 禁用 Node 集成 + 仅加载本机内容，沙箱关闭属兼容性权衡，已在交付回报中说明。
- 宿主环境可能设置 `ELECTRON_RUN_AS_NODE=1`（会让 Electron 退化成普通 Node）：`start.bat`、`scripts/run-desktop.mjs`、`tests/ui/desktop-smoke.mjs` 均清除该变量；手动启动时如遇 `app` undefined 请先 `set ELECTRON_RUN_AS_NODE=`。

## 5. 打包后实测记录（`npm run smoke:desktop` → `node tests/ui/desktop-smoke.mjs`）

测试脚本见 `tests/ui/desktop-smoke.mjs` 与 `structure/tests/ui/desktop-smoke.mjs.md`。它用 `--remote-debugging-port` 启动默认双击入口 `dist/知鱼 DeepFin.exe`（→ 便携版 → Electron 窗口），通过 CDP 驱动真实桌面窗口。

**最近一次运行：6/6 步通过，32.4s；结果 `tests/smoke/last-desktop-result.json`（gitignored）。**

1. 启动 `dist\知鱼 DeepFin.exe`（14 KB 启动器）→ 31.1s 后出现窗口页面目标 `http://127.0.0.1:8787/`（含便携版首次解压）——独立桌面窗口加载成功。
2. 页面就绪：`document.title = 知鱼 DeepFin`；侧栏 5 项导航 + 本地声明；`window.deepfinDesktop.isDesktop === true`；`typeof window.require/process === undefined`；JS/CSP 错误 0。
3. `desktop-runtime.json`：`packaged=true`、`portableMode=true`；后端 `http://127.0.0.1:8787`（仅 127.0.0.1）；`dataDir = E:\idea project\dsh\DeepFin\dist\data`、`userDataDir = …\dist\.deepfin-runtime`（均不在 asar 内）；`GET /api/v1/health` 正常。
4. 窗口内真实导入 `tests/smoke/sample-book.txt`（CDP 文件输入）→ 书卡出现「待分析」→ `dist\data\books\<id>\meta.json`、`chapters.json`（3 章）落盘；截图 `docs/screenshots/desktop-exe-library.png`。
5. 窗口内切到 `#/settings`：六分区渲染；`#apiBaseUrl === http://127.0.0.1:8787/api/v1`；3 个密钥输入框为空（不回显）；截图 `docs/screenshots/desktop-exe-settings.png`。
6. `window.close()` → 启动器/应用退出（exit code 0）→ 后端 8787 端口连接失败（已释放）；测试数据目录已清理（运行前不存在的 `dist\data`、`dist\.deepfin-runtime` 删除）；无残留 electron 进程。

另：开发模式 Electron 窗口（`electron . --no-sandbox` 或经启动器/便携包）也做过启动验证（标题、库页、preload 标志、退出）；`node server.js` 浏览器模式不受影响（`npm test` + `tests/ui/real-ui.mjs` 22 步通过）。

## 6. 已知限制 / 未验证项

- **NSIS 安装包**：已成功构建（`dist/DeepFin-Setup-0.1.0.exe`，83.55 MB），但自动化只对启动器→便携版链路做了真实启动自测；未在本机执行真实安装/卸载流程（不静默安装用户机器）。安装后的默认数据目录为 `%APPDATA%\DeepFin\data`，按代码路径与便携版共用同一 `main.cjs`；如安装版在本机受限环境（`%APPDATA%` 不可写）无法启动，可改用便携版（数据在 exe 同目录）或设置 `DEEPFIN_DATA_DIR`。
- **旧内核沙箱**：见 §4；在 Windows 10 2004+/11 上直接双击 `DeepFin-0.1.0-portable.exe` 也可运行（沙箱开启）；在本机 build 17763 上请用 `dist\知鱼 DeepFin.exe` 启动器或 `start.bat`。
- **首次启动耗时**：便携版单文件每次启动需解压（本机约 30s，SSD 较快；安装版/win-unpacked 无需解压会快很多）。
- 无代码签名 → SmartScreen 提示；无自动下载更新（设置页只展示新版本信息并给出 Release 链接）；窗口尺寸最小 1100×720（本里程碑按桌面 ~1100 宽设计）。
- 未做多显示器/高 DPI 专项测试（Chromium 默认 DPI 感知）；未做 macOS/Linux 打包（目标为 Windows）。
- 创作台仍为占位页（里程碑 4），桌面版与浏览器版一致。
- `desktop-smoke.mjs` 在 CDP 中额外使用调试端口；这是仅本机回环的测试手段，不改变普通双击启动行为。
- 本机试验残留：`%APPDATA%\DeepFin` 目前不存在（测试清理）；若在普通 Windows 上用安装版，数据会写到 `%APPDATA%\DeepFin\data`。

## 7. 图标与启动器

- 图标：`node scripts/make-icon.mjs` 纯 Node 生成 `build/icon.ico`（16/24/32/48/64/128/256 px，7210 字节）与 `build/icon.png`（256 px）；青蓝圆角底 + 白鱼（与 `public/favicon.svg` 同意象）。`build/` 入库。
- 启动器：`scripts/launcher/DeepFinLauncher.cs`（C# / .NET Framework 4.x，WinExe）+ `scripts/build-launcher.mjs`（用系统自带 `csc.exe` 编译为 `dist/知鱼 DeepFin.exe`，14 KB，`/win32icon:build\icon.ico`、`/platform:x64`、`/codepage:65001`）。它只做「判定 OS build → （旧内核）设置环境变量/参数 → 启动并透传参数与退出码」，不含业务逻辑；`DEEPFIN_APP_EXE` 可指定要启动的主程序，`DEEPFIN_FORCE_SANDBOX=1` 强制不改沙箱。无 csc 的构建机上脚本会跳过启动器（不使构建失败）。
