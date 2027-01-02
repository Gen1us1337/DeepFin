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

---

## 8. 里程碑 4 重新打包与实测（2026-12-27）

### 8.1 构建
- 命令：清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量后执行 `npm.cmd run build:win`（`CSC_IDENTITY_AUTO_DISCOVERY=false`；`ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR` 指向 npmmirror）。流程：`make-icon` → electron-builder（nsis + portable）→ `build-launcher`；无代码签名（跳过）。
- 构建内容：`package.json` 的 `build.files` 白名单仍只包含 `server.js`、`src/**`、`public/**`、`examples/**`、`package.json`、`LICENSE` 等；**`.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/`、`dist/`、`node_modules` 非生产部分不入包**。新增的 `public/js/{content,download,imagePicker}.js` 与重写的 `pages/work.js` 通过 `public/**` 被包含；后端新增 `src/creation/{contentMarkdown,projectImages,exporter}.js` 通过 `src/**` 被包含（本轮桌面实测进入创作台/新作品创建正常，证明前端新模块已打包）。
- 产物（`dist/`，gitignore）：

| 文件 | 字节数 | 大小 | 时间 | 说明 |
|---|---:|---:|---|---|
| `E:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe` | 14,336 | 14 KB | 2026-12-27 15:59:19 | 启动器（旧内核沙箱兼容；现代 Windows 原样启动便携版） |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-0.1.0-portable.exe` | 80,223,807 | 76.51 MB | 2026-12-27 15:59:15 | 免安装便携版（数据 `<exe 目录>\data`） |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-Setup-0.1.0.exe` | 87,654,332 | 83.59 MB | 2026-12-27 15:49:26 | NSIS 安装包（数据 `%APPDATA%\DeepFin\data`） |
| `dist\win-unpacked\知鱼 DeepFin.exe` | — | — | — | 解包版（调试/自测用） |

> 便携版 7z（`-mx=9`）压缩在本机耗时约 9 分钟（系统同时有其它负载），属正常；`DeepFin-Setup` 先于 portable 完成。

### 8.2 打包后实测（`node tests/ui/desktop-smoke.mjs`，7 步，通过）
- 结果：**7/7 步通过，耗时 56.4s**；`tests/smoke/last-desktop-result.json`（gitignore）。使用 `dist\知鱼 DeepFin.exe` → 便携版 → Electron 窗口（CDP，`--remote-debugging-port` 仅回环）；测试后自动清理 `dist\data` 与 `dist\.deepfin-runtime`，无残留 Electron 进程、8787 端口释放。
- 步骤摘要：
  1. 启动 `.exe` 并发现独立桌面窗口（42.1s，含便携版解压）；真实文件选择器导入 `tests/smoke/sample-book.txt`（3 章），数据落盘 `dist\data\books\<id>\meta.json`。
  2. 窗口页面加载完成：`document.title="知鱼 DeepFin"`、品牌/书库首屏、preload 只读标志存在、`window.require/process` 未暴露、JS/CSP 错误 0。
  3. 运行信息：`packaged=true`、`portableMode=true`、后端仅 `http://127.0.0.1:8787`、数据目录 `E:\idea project\dsh\DeepFin\dist\data`。
  4. 桌面窗口内真实导入 TXT（经文件输入）：书库出现书卡、数据写入默认数据目录。
  5. 设置页：六分区渲染、API 基地址与动态端口一致、密钥框为空不回显。
  6. **（本轮新增）进入创作台**：页面内导航 `#/works` → 点「新建作品」→ 填 `#wmTitle='桌面端创作台验证'`、`#wmInsp`（注意 `#wmInsp` 是 textarea，测试用 `HTMLTextAreaElement.prototype` value setter + input 事件）→ 提交 → 等待 `#/work/<id>` + `.studio-page #studioCenter .studio-center-inner` 且无 loading-block；断言创作台文本含：桌面端创作台验证 / 对话式创作 / 生成大纲 / 章节目录 / 人物图鉴 / 大纲 / 故事圣经 / 导出；断言 `dist\data\projects\` 存在作品目录；JS/CSP 错误 0；截图 `docs/screenshots/desktop-exe-studio.png`。示例数据由测试进程对 `http://127.0.0.1:<port>/api/v1/demo/seed` POST 注入（新作品从弹窗选项中选择默认口味档案）。
  7. 关闭窗口：`window.close()` 后进程退出 `code=0`，后端端口 8787 释放（连接失败）。
- 截图（3 张）：`docs/screenshots/desktop-exe-library.png`、`desktop-exe-settings.png`、**`desktop-exe-studio.png`**（本轮新增；由 `desktop-smoke.mjs` 生成）。
- 初次运行第 6 步曾因测试助手对 textarea 使用 `HTMLInputElement.prototype` 的 value setter 报 `Illegal invocation`，已修正为按元素 tagName 选择 `HTMLTextAreaElement`/`HTMLInputElement` 原型后重跑通过；应用本身无此问题。

### 8.3 本轮未覆盖/限制（桌面）
- 打包后实测用真实 `.exe` 验证了「进入创作台并读取/写入数据」，但创作台内依赖模型的操作（生成大纲/写章/生图）在桌面端本轮未接真实 Key 跑（浏览器 mock E2E 已覆盖完整交互）；桌面端无内置模型 Key（打包版不读 `.env.local`）。
- 仍未做：NSIS 安装向导真实安装/卸载自动化、代码签名（SmartScreen 提示）、旧版 Windows 10 1903 以下实际机器验证（逻辑在启动器）、自动下载更新（仅检查并外链 GitHub Release）。
- 便携版首次解压约 30~42s；建议旧内核/受限环境用 `dist\知鱼 DeepFin.exe` 启动。


---

## 9. 里程碑 5 重新打包与实测（画图工坊，2026-12-27）

### 9.1 构建
- 命令：清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量后 `npm.cmd run build:win`（`CSC_IDENTITY_AUTO_DISCOVERY=false`；Electron/electron-builder 镜像指向 npmmirror）。流程：`make-icon` → electron-builder（nsis + portable）→ `build-launcher`；无代码签名（跳过）。打包白名单 `public/**`、`src/**` 自动包含 `public/js/pages/art.js`、`src/creation/artService.js` 与新提示词/路由；`.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/` 不入包。
- 产物（`dist/`，gitignore）：

| 文件 | 字节数 | 大小 | 时间 | 说明 |
|---|---:|---:|---|---|
| `E:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe` | 14,336 | 14 KB | 2026-12-27 16:47:12 | 启动器（旧内核沙箱兼容；现代 Windows 原样启动便携版） |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-0.1.0-portable.exe` | 80,236,972 | 76.52 MB | 2026-12-27 16:47:08 | 免安装便携版（数据 `<exe 目录>\data`） |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-Setup-0.1.0.exe` | 87,681,750 | 83.62 MB | 2026-12-27 16:40:37 | NSIS 安装包（数据 `%APPDATA%\DeepFin\data`） |
| `dist\win-unpacked\知鱼 DeepFin.exe` | — | — | — | 解包版（调试/自测用） |

> 便携版 7z（`-mx=9`）压缩在本机耗时约 6 分钟；与 M4 相同属正常。

### 9.2 打包后实测（`node tests/ui/desktop-smoke.mjs`，8 步，通过）
- 结果：**8/8 步通过，耗时 38.8s**（第二次运行；第一次运行 52.4s 在第 7 步失败，原因是测试脚本等待条件写错——切回人物画图模式后 `#artScene` 文本域仍存在，不能作为「回到人物模式」的判据，改为断言 `.art-char-empty` 存在且 `.art-char` 数量为 0 后通过；应用本身正常）。`tests/smoke/last-desktop-result.json`（gitignore）。
- 使用 `dist\知鱼 DeepFin.exe` → 便携版 → Electron 窗口（CDP）；测试后已手动清理 `dist\data` 与 `dist\.deepfin-runtime`，无残留 Electron 进程、8787 端口释放。
- 步骤摘要：
  1. 启动 `.exe` 并发现独立桌面窗口（28.9s，含便携版解压）。
  2. 页面加载完成：`document.title="知鱼 DeepFin"`、preload 只读且未暴露 `require/process`、JS/CSP 错误 0。
  3. 运行信息：`packaged=true`、`portableMode=true`、后端仅 `http://127.0.0.1:8787`、数据目录 `dist\data`。
  4. 真实导入 TXT 落盘。
  5. 设置页读取（六分区、密钥不回显）。
  6. 进入创作台（示例数据 + 新建作品，数据落盘 `dist\data\projects`）。
  7. **（本轮新增）进入画图工坊**：`#/art` 加载 `.art-page .art-setup`；15 个 `.style-chip` 加载、侧栏 6 个主导航；无人物空态 `.art-char-empty` +「提取人物」；无模型配置（桌面干净数据目录无 Key）显示「画图模型未配置」「去设置配置画图模型」+ 链接 `#/settings`、`[data-art-action="generate"]` disabled；切「自由创作」出现 `#artScene`，写入描述后按钮仍 disabled；切回人物模式（`.art-char-empty` 恢复）；JS/CSP 错误 0；截图 `docs/screenshots/desktop-exe-art.png`（暗色主题，含模型未配置引导、作品下拉、作品画室列表）。
  8. 关闭窗口：进程退出 `code=0`，8787 释放。
- 桌面截图（4 张）：`docs/screenshots/desktop-exe-{library,settings,studio,art}.png`（本轮重新生成，新增 `desktop-exe-art.png`）。

### 9.3 本轮未覆盖/限制（桌面）
- 桌面实测验证了「进入画图工坊、读取作品/预设、人物空态、自由创作输入、未配置画图/文本模型引导」；真实出图/场景描述在浏览器 mock E2E（33 步）与真实 API 冒烟（`tests/smoke/real-art.mjs`）中验证。桌面打包版不读 `.env.local`，需要到设置页填 Key 才能生成。
- 仍未做：NSIS 安装向导真实安装/卸载自动化、代码签名、旧内核真实旧机验证、自动下载更新；`dist\data` 清理由测试后手动执行（脚本未自动删除）。
- 便携版首次解压约 29–42s；旧内核/受限环境请用 `dist\知鱼 DeepFin.exe` 启动。


---

## 10. 里程碑 6 / v0.1.0 最终打包与实测（2026-12-27）

### 10.1 最终构建
- 命令：清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量后 `npm.cmd run build:win`（`CSC_IDENTITY_AUTO_DISCOVERY=false`；Electron/electron-builder 镜像指向 npmmirror）。流程：`make-icon` → electron-builder（nsis + portable）→ `build-launcher`；无代码签名（跳过）。构建内容包含 M6 的旧图片宽高懒回填（`src/creation/projectImages.js`）及所有 M5 前端/后端改动；白名单仍不包含 `.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/`。
- 产物（`dist/`，gitignore）：

| 文件 | 字节数 | 大小 | 构建时间 | SHA256 |
|---|---:|---:|---|---|
| `E:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe` | 14,336 | 14 KB | 2026-12-27 17:17:54 | `f5ec4f76460c1b059337f7bce30bcbfd4102280b626612818530f7eb4b14f447` |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-0.1.0-portable.exe` | 80,254,346 | 76.54 MB | 2026-12-27 17:17:51 | `9e1236f4b8d2a064adbd083cf916ec09ac4deffeb0a8e4a9600b7b97a5039942` |
| `E:\idea project\dsh\DeepFin\dist\DeepFin-Setup-0.1.0.exe` | 87,682,124 | 83.62 MB | 2026-12-27 17:12:26 | `a817e68eb75a4a4f7e04f1cd29aef823c8bcf920cb64e39b8f9377732543bec2` |
| `dist\DeepFin-Setup-0.1.0.exe.blockmap` | 91,910 | 0.09 MB | 2026-12-27 17:12:43 | `978d8f2213ac77ff320abd804d0245147b5350808f7cefdbb6e60f3417947dd7` |
| `dist\win-unpacked\知鱼 DeepFin.exe` | — | — | — | 解包版（调试/自测用，不随 Release 分发） |

SHA256 命令：`Get-FileHash -Algorithm SHA256 -LiteralPath <文件>`（值转为小写）。便携版 7z（`-mx=9`）压缩耗时约 5 分钟（17:12→17:17）。

### 10.2 最终 exe 桌面自测（`node tests/ui/desktop-smoke.mjs`，8 步，通过）
- **8/8 步通过，耗时 37.7s**（最终 exe；首次启动/便携解压 25.9s）。结果 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤：启动器→便携版→Electron 窗口（标题/品牌/preload 只读/未暴露 require·process/JS·CSP 错误 0）→运行信息（`packaged=true`、`portableMode=true`、仅 `127.0.0.1:8787`、数据目录 `dist\data`）→真实导入 TXT 落盘→设置页读取且密钥不回显→桌面窗口内载入示例数据+新建作品进入创作台并落盘→**进入画图工坊**（侧栏 6 项、作品自动选中、15 个预设、人物空态与提取引导、自由创作可输入、无画图模型时显示「画图模型未配置」「去设置配置画图模型」且生成按钮禁用、JS/CSP 错误 0）→关闭窗口（进程退出 code=0、8787 释放）。
- 截图（4 张，已重新生成）：`docs/screenshots/desktop-exe-{library,settings,studio,art}.png`。
- 测试后已手动清理 `dist\data` 与 `dist\.deepfin-runtime`，无残留 Electron 进程、8787 端口空闲。

### 10.3 NSIS 安装包静默安装/卸载冒烟（已尝试，未通过/未验证——如实记录）
- 尝试 3 次（均针对最终 `DeepFin-Setup-0.1.0.exe`）：
  1. `Start-Process -ArgumentList '/S', '/D=E:\DeepFinNsisTest' -Wait` → exit 0，约 16s；目录未创建、HKCU Uninstall 无 DeepFin 条目、无开始菜单/桌面快捷方式。
  2. 单个参数字符串 `"/S /D=E:\DeepFinNsisTest2"` → exit 0，16.2s；同样无任何安装结果。
  3. 仅 `/S`（默认目录）→ exit 0，16.3s；`%LOCALAPPDATA%\Programs` 下无 DeepFin/知鱼目录、`%APPDATA%\DeepFin` 仅有旧的 `write-test.txt`、HKCU Uninstall 无条目、无快捷方式；`E:\DeepFinNsisTest*` 均不存在。
- 检查过 `%LOCALAPPDATA%`、`%APPDATA%`、`E:\` 最近修改目录、桌面与开始菜单快捷方式、HKCU Uninstall 注册表项（安装前后均为 0 条 DeepFin/知鱼相关）；未发现残留，已清理测试目录。**结论：在当前受限环境中 NSIS 静默安装会以 exit 0 结束但不产生安装文件/注册表/快捷方式（环境/权限或 electron-builder 静默模式限制，原因未进一步定位），因此「安装后程序可用 + 卸载清理」未得到验证；GUI 交互安装向导也未人工走查。** 便携版 + 启动器链路已实测通过，作为当前推荐分发方式；有正常桌面权限的用户可手动运行 `DeepFin-Setup-0.1.0.exe` 走安装向导（未自动化验证）。
- 局限：`%APPDATA%`/用户安装目录在此环境受限（M3 已记录 Chromium 沙箱/受限 %APPDATA% 问题）；建议后续在普通 Windows 10/11 桌面环境补一次真实安装/卸载验收。

### 10.4 其它发布前校验（与桌面相关）
- 便携版/安装包/启动器未代码签名（SmartScreen 预期提示）；旧内核仍需启动器；打包版不读 `.env.local`，首次使用到设置页填 Key。
- 真实 EPUBCheck 5.4.0 校验在真实链路（`tests/smoke/real-release.mjs`）导出的 EPUB 上通过（见 README / CHANGELOG / RELEASE_NOTES）。


---

## 11. v0.2.0 阶段 1：无边框圆角窗口 + 自绘标题栏 + 主题同步（开发模式实测；未重新打包 exe）

> 本轮按要求**暂不重新打包 exe**；以下为 `npm run desktop` 等价的开发模式 Electron 实测（`tests/ui/desktop-dev.mjs`，Electron 33.4.x，Windows Server 2019 build 17763）。最终阶段统一打包后需再对 `dist` 成品复测并更新本节。

### 11.1 实现

- `electron/main.cjs`：
  - `BrowserWindow`：`frame:false, transparent:true, backgroundColor:'#00000000', roundedCorners:true, thickFrame:true, hasShadow:true, resizable:true, maximizable:true, minimizable:true`；窗口尺寸 1440×900 / 最小 1100×720 不变。
  - 启动后端时读取生效 `settings.theme` 写入 `backendInfo.themePreference`（同时写入 `desktop-runtime.json`）；创建窗口前设置 `nativeTheme.themeSource`（light/dark/system）。
  - IPC：`window:minimize`（最小化）、`window:toggle-maximize`（最大化/还原）、`window:close`（关闭窗口，走正常 `before-quit` 优雅关闭后端）、`theme:changed`（仅同步 `nativeTheme.themeSource` 与 `backendInfo.themePreference`）；窗口 `maximize`/`unmaximize`/`restore` 与 `did-finish-load` 时向渲染进程发送 `window:state {maximized}`。
  - 其余行为保持：单实例锁、端口避让、退出释放端口、外链系统浏览器、禁止新窗口/外部导航、权限仅剪贴板写入。
- `electron/preload.cjs`：最小暴露 `isDesktop/platform/electron` + `minimize/toggleMaximize/close/onWindowState/notifyTheme`；preload 首帧给 `<html>` 加 `has-desktop-shell` 使透明背景尽早生效。
- 渲染层：自绘标题栏（品牌鱼图标+「知鱼 DeepFin」+ 拖拽区 + 最小化/最大化↔还原/关闭三按钮，`aria-label`/`title`、悬停态、关闭红色悬停）；双击标题栏最大化/还原；`body.is-maximized` 时标题栏与 `.app` 去圆角（0px），还原时为 12px；透明背景无白边；样式随主题变量（E 亮/F 暗）。
- 主题：服务端 `settings.theme` 为权威；切主题立即 PUT + `notifyTheme` 同步 `nativeTheme`；窗口背景实际由渲染层根容器绘制（透明窗口 + CSS 变量），因此 `backgroundColor` 保持透明以保留圆角。

### 11.2 开发模式实测结果（2026-12-31，`node tests/ui/desktop-dev.mjs`）

- 启动：`node_modules/electron/dist/electron.exe --no-sandbox --disable-gpu <root> --remote-debugging-port=<p>`（本机必须带 CLI `--no-sandbox --disable-gpu`；仅加 main 内 `app.commandLine.appendSwitch` 仍会在窗口前崩溃 `0x80000003`，已写入脚本与 §11.4）；临时 `DEEPFIN_DATA_DIR`/`DEEPFIN_USER_DATA_DIR`/`PORT`，不触碰真实用户数据。
- 7/7 步通过（最终一轮 29.9s）：
  1. 窗口尺寸 1440×860（本机工作区高度限制）；`#titlebar` 固定显示、三按钮齐全、`body` 背景 `rgba(0,0,0,0)` 透明、还原状态底部圆角 12px/12px、默认亮色。
  2. 点击最大化按钮 → `body.is-maximized`、底部圆角 0px、按钮 `aria-label=还原`；还原 → 12px/最大化；单击标题栏（品牌区）双击事件两次 → 最大化/还原切换通过。
  3. 亮色截图 3 张：`docs/screenshots/desktop-window-light-{library,studio,settings}.png`（1440×860，透明角；页面自动重载后书库含示例书）。
  4. 设置页点「暗色」→ `dataset.theme=dark`、localStorage=dark、服务端 `settings.theme=dark`；暗色截图 3 张：`desktop-window-dark-{library,studio,settings}.png`；无 JS/CSP 报错。
  5. 点击自绘关闭按钮 → 进程 exit 0、端口释放。
  6. 第二次启动：全新 `userData`（无 localStorage 缓存）、不同端口，仍从服务端 `settings.theme=dark` 恢复 `dataset.theme=dark` 并写回 localStorage 缓存；标题栏/圆角正常。
  7. 第二次关闭 → 进程 exit 0、新端口释放。
- 截图像素检查：PNG 四角 alpha=0（透明圆角）；标题栏可见。截图已入库 `docs/screenshots/`；结果写 gitignored `tests/smoke/last-desktop-dev-result.json`。
- 限制：CDP 截图为透明背景（脱离真实桌面壁纸查看时圆角外可能显示为白/黑底，属查看器合成）；`Page.captureScreenshot` 不包含 Windows 桌面合成阴影/系统绘制的窗口边缘；真实桌面观感以本机窗口为准。

### 11.3 待最终阶段（v0.2.0 打包时）

- 重新 `npm.cmd run build:win`（含 `electron/main.cjs`、`preload.cjs` 与前端新资源）并生成新 exe/SHA256。
- 打包版 exe 在本机同样需要 CLI `--no-sandbox --disable-gpu` 才能启动（旧内核/无 GPU 会话），启动器 `dist/知鱼 DeepFin.exe` 目前只处理沙箱兼容参数，最终阶段需检查并补充 `--disable-gpu` 等开关（如需要）。
- 更新 `tests/ui/desktop-smoke.mjs`（旧断言 `#apiBox input[type=password].length===3` 已不适用于新设置页；新 UI 密钥输入仅在通道弹窗中）并在新 exe 上重跑；对便携版/安装包做 `desktop-smoke` 复测。
- 验证新 exe 中设置页「模型与思考」通道/任务分配、主题持久化、圆角标题栏与最大化/还原。

---

## 12. v0.2.0 最终打包（2027-01-01）与桌面 exe 实测

### 12.1 最终构建产物（`dist/`，gitignore）
| 文件 | 字节 | 显示大小 | SHA256（小写） | 说明 |
|---|---:|---:|---|---|
| `dist\知鱼 DeepFin.exe` | 14,336 | 14 KB | `086d8807ca6c166420c55d209334287a42f3fcb53035ebcea10c0432a58b7711` | 启动器（.NET WinExe，程序集/文件版本 0.2.0.0）；旧内核自动追加 `--no-sandbox` |
| `dist\DeepFin-0.2.0-portable.exe` | 80,494,043 | 76.77 MB | `f8a394cf0778bc30eb4311bed088c90c034928b484ada2b62ccb05f0458ec346` | 便携版（NSIS portable）；数据在 `<exe目录>\data` |
| `dist\DeepFin-Setup-0.2.0.exe` | 87,864,731 | 83.79 MB | `da84779ccf65d565458dc21725ca56193fd89242aab05f0878220585b47d9830` | NSIS 安装包；数据 `%APPDATA%\DeepFin\data`（未签名） |

- 同目录还有 `DeepFin-Setup-0.2.0.exe.blockmap`、`latest.yml`、`win-unpacked\`（electron-builder 生成的更新元数据/解包目录；均不入库）。
- 旧 v0.1.0 产物（`DeepFin-0.1.0-portable.exe`、`DeepFin-Setup-0.1.0.exe`、旧 blockmap）已删除，避免混淆；`dist\data`、`dist\.deepfin-runtime` 测试运行目录已清理。源码旧历史与 v0.1.0 Release Notes 保留不动。
- 构建时间：安装包 00:43:58、便携版 00:52:47、启动器 00:52:54（2027-01-01）。
- 代码签名：未配置证书，electron-builder 记录 `no code signing certificate configured, signing is skipped`（三个 exe 均未签名，SmartScreen 提示属预期）。

### 12.2 本机构建网络问题与处理（实际记录）
- 本机（Windows Server 2019 17763）环境中 HTTP(S)_PROXY 指向本机代理且 `ELECTRON_RUN_AS_NODE=1` 在宿主环境里设置；electron-builder 默认会从 GitHub 下载/解包 Electron 33.4.11。首次运行 `npm.cmd run build:win` 在 `downloaded label=electron progress=100%` 后长时间无进展；检查发现它在 `downloadArtifactToFile` 的 lock 后卡在网络获取。
- 手动中断构建后，`%TEMP%\eb-dl-df287302cf5b7f3828c4.lock.lock`（proper-lockfile 锁目录）残留，下一次构建会等待该锁（stale 10 分钟）；确认无构建进程后删除该锁目录再重试。
- 清除代理变量并直连 GitHub 仍卡在 Electron 下载；改用本机已安装的 Electron 33.4.11 分发，跳过网络下载：
  ```powershell
  $env:ELECTRON_RUN_AS_NODE=$null
  $env:HTTP_PROXY=$null; $env:HTTPS_PROXY=$null; $env:http_proxy=$null; $env:https_proxy=$null; $env:ALL_PROXY=$null
  node scripts/make-icon.mjs
  node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist
  node scripts/build-launcher.mjs
  ```
  其中 `--config.electronDist=node_modules/electron/dist` 让 electron-builder 使用“已解包的 Electron 分发”并直接复制到 `dist\win-unpacked`；随后 `build-launcher.mjs` 重新编译启动器（0.2.0.0）。`--config.electronDist=...` 必须用 `--config.` 前缀（`-c.electronDist=...` 会被当作配置文件路径而报 ENOENT）。
- 打包耗时长主要在 NSIS/portable 的 7z 最高压缩（本机每个约数分钟）；不是卡死。构建成功后临时 `deepfin-0.2.0-x64*.nsis.7z` 已自动清理。
- `npm.cmd run build:win` 脚本本身仍按默认路径下载 Electron；如果未来网络正常可直接使用；受限网络按上面的分步方式。发布说明/README 已如实标注。

### 12.3 最终 exe 桌面自测 `npm.cmd run smoke:desktop`（9/9 步通过）
- 运行：`node tests/ui/desktop-smoke.mjs`（未传参数，自动选择 `dist\知鱼 DeepFin.exe` → 启动器 → `DeepFin-0.2.0-portable.exe` → Electron 窗口；启动器/主进程按旧内核策略加 `--no-sandbox`）。**总耗时 47.1s**（首次解压/窗口出现约 30.5s）。
- 结果文件：`tests/smoke/last-desktop-result.json`（gitignore）；`ok=true`、9 步全通过、`pageErrors {jsErrors:[], consoleErrors:[], cspViolations:[]}`。
- 步骤与结果：
  1. 启动 .exe 并发现独立桌面窗口（CDP，30.5s；目标 `http://127.0.0.1:8787/`）✔
  2. 页面加载：标题「知鱼 DeepFin」、preload 只读标志存在、`window.require/process` 未暴露；**圆角（标题栏顶部 12px / 根容器底部 12px）+ 自绘标题栏 3 个窗口按钮**；JS/CSP 0 ✔
  3. 运行信息：`packaged=true`、`portableMode=true`、后端仅 `127.0.0.1:8787`、数据目录 `dist\data`、userData `dist\.deepfin-runtime`；健康检查正常 ✔
  4. 真实导入 `sample-book.txt`（3 章）→ 书库书卡 + `dist\data\books\<id>\meta.json`/`chapters.json` 落盘；截图 `desktop-exe-library.png` ✔
  5. **单书页三 tab →「关键词找情节」本地检索**：输入「林晚」→ 添加 → 开始检索（无模型 Key）→ 命中 3 章、高亮片段、勾选第 1 条 → 分析栏「已选 1 章」；未调用模型；截图 `desktop-exe-book-keywords.png`（新增）✔
  6. 设置页新布局：通道卡片（未配置 Key 的 DeepSeek 官方/硅基流动）、**16 个任务行/14 个文本思考滑条**（含「AI 关键词建议」不再预留、`style.fit`）、分析与文笔（默认分析方式/短章合并/词表）、人设/外观/更新/应用间通信/关于；`#apiBaseUrl` 与动态端口一致；密码框均为空；截图 `desktop-exe-settings.png`（更新）✔
  7. 示例数据 → 新建作品 → 创作台渲染（标题/对话/大纲/章节目录/人物/圣经/导出）且 `projects/` 落盘；截图 `desktop-exe-studio.png`（更新）✔
  8. 画图工坊：侧栏 6 项、15 预设、人物空态/自由创作可输入、无画图模型引导且按钮禁用；截图 `desktop-exe-art.png`（更新）✔
  9. `window.close()` → 启动器/便携版/Electron 退出（exit 0）→ 端口释放（连接失败）；测试数据清理 ✔
- 首次运行时桌面自测在“页面加载”步骤失败：断言 `.app` 的 `borderTopLeftRadius` 应 >0，但实际 CSS 是标题栏顶部 12px + `.app` 底部 12px（`.app` 顶部为 0）；属测试断言错误，已改为分别检查标题栏顶部与根容器底部圆角并复跑 9/9。失败截图 `_desktop-fail.png` 已删除；首次失败遗留的测试数据（`dist\data`、`dist\.deepfin-runtime`）已手动清理。
- 截图（`docs/screenshots/` 共 **54 张**）：桌面 exe 5 张 `desktop-exe-{library,book-keywords,settings,studio,art}.png` 均为最终 v0.2.0 exe 实测且已更新；浏览器截图 43 张（v0.2.0 最终 `real-ui.mjs` 生成）；开发模式 Electron 窗口截图 6 张（`desktop-window-*`，阶段 1，v0.2.0 窗口代码未变）。
- 未做：NSIS 安装包的静默安装/卸载自动化验证（沿用 v0.1.0 未验证记录）；`desktop-dev.mjs` 本轮未重跑；真实 `smoke:release`/`smoke:art`/`smoke:chapter` 本轮未重跑。

---

## 13. v0.2.1 缺陷修复版最终打包与桌面 exe 实测（2027-01-01）

### 13.1 构建
- 版本：`package.json`/`package-lock.json` 0.2.1；启动器源码 `DeepFinLauncher.cs` 程序集/文件版本 0.2.1.0；`settings.js` 版本兜底 '0.2.1'。Electron 33.4.11、Node v26.15.1、本机 Windows Server 2019 build 17763。
- 构建前停止上一次被取消的构建（失败状态文案修正：章节进度说明不再显示“总评已是最新”），清理残留 `%TEMP%\eb-dl-*.lock.lock` 与不完整的 0.2.1 nsis 中间产物；清理代理与 `ELECTRON_RUN_AS_NODE` 后执行：
  1. `node scripts/make-icon.mjs`
  2. `node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist`
  3. `node scripts/build-launcher.mjs`
- 构建产物时间：安装包 10:20:26、便携版 10:26:34、启动器 10:26:37；`latest.yml` 更新为 `version: 0.2.1`、`path: DeepFin-Setup-0.2.1.exe`、size 87,868,485。旧 `DeepFin-0.2.0-portable.exe`、`DeepFin-Setup-0.2.0.exe`、其 `.blockmap` 已清理；`dist\data`（用户真实数据）与 `dist\.deepfin-runtime` 未删除/未覆盖。
- 最终产物：

| 文件（`dist\`） | 字节数 | SHA256（小写） | 版本/说明 |
|---|---|---|---|
| `DeepFin-0.2.1-portable.exe` | 80,480,096 | `0919b8c1b4c5859f7e4f3f9740846406cc7d1569e5db5867e8f5ef52874ea0ff` | 免安装便携版（单文件，数据在 exe 同目录 `data\`） |
| `DeepFin-Setup-0.2.1.exe` | 87,868,485 | `16c9da49aacf31983b219b49f6c1165e7b1ee9384bad4db999ec5fb19e596216` | NSIS 安装包（非一键、当前用户/可选目录；数据 `%APPDATA%\DeepFin\data`） |
| `知鱼 DeepFin.exe` | 14,336 | `94ba49642bff6fb3ff0452d1aa853c1692c470147c9f0999aed122d3e971c96f` | 启动器，FileVersion/ProductVersion 0.2.1.0，说明“知鱼 DeepFin”；旧内核自动关沙箱 |

- 三个 exe 均未签名；`dist\` 不入库；本地只做 commit，未推 GitHub、未建 Release。

### 13.2 桌面 exe 自测（最终 v0.2.1 exe，副本目录，**不写用户 `dist\data`**）
- 安全做法：新建 `tests\.tmp\desktop-exe-v021\`，把 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.2.1-portable.exe` 复制进去；运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"`。启动器在该副本目录启动、数据目录为 `tests\.tmp\desktop-exe-v021\data`（不是 `dist\data`）。
- 结果：**9/9 步通过，45.3s**（启动 .exe 并发现独立桌面窗口 26,114ms）；`ok=true`、`pageErrors={jsErrors:[],consoleErrors:[],cspViolations:[]}`；结果文件 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤明细：
  1. 启动 `知鱼 DeepFin.exe`（0.2.1.0）→ 启动器/便携版 → Electron 独立桌面窗口（CDP，26.1s）✔
  2. 页面加载：`document.title="知鱼 DeepFin"`、preload 只读标志存在、未暴露 `window.require/process`；圆角（`#titlebar` 顶部 12px / `.app` 底部 12px）+ 自绘标题栏 3 个窗口按钮；JS/CSP 错误 0 ✔
  3. 运行信息：`packaged=true`、`portableMode=true`、后端 `http://127.0.0.1:8787`（仅 127.0.0.1）、数据目录 `tests\.tmp\desktop-exe-v021\data`、userData 副本目录内 `.deepfin-runtime` ✔
  4. 真实导入 TXT `sample-book`（3 章）→ 书库书卡 + 副本 `data/books/<id>/meta.json` 落盘；截图 `desktop-exe-library.png` 更新 ✔
  5. 单书页三 tab →「关键词找情节」本地检索「林晚」→ 3 章命中、高亮片段、勾选 1 条 → 已选 1 章；未调用模型（无 Key 也可用）；截图 `desktop-exe-book-keywords.png` 更新 ✔
  6. 设置页：通道卡片（DeepSeek 官方 / 硅基流动，未配置 Key 状态）、16 任务行/14 个思考滑条、分析与文笔/词表、人设/外观/更新/应用间通信/关于；`#apiBaseUrl` 与动态端口一致、密码框为空；截图 `desktop-exe-settings.png` 更新 ✔
  7. 示例数据 → 新建作品 → 创作台（标题/模式/章节目录/对话/右栏 tabs/导出）；`projects/` 落盘；截图 `desktop-exe-studio.png` 更新 ✔
  8. 画图工坊：侧栏 6 项、15 预设、作品自动选中、人物空态/自由创作可输入、无画图模型引导且按钮禁用；截图 `desktop-exe-art.png` 更新 ✔
  9. 关闭窗口 → 应用进程 exit 0 → 端口 8787 释放（连接失败）；测试自建的副本 `data`/`.deepfin-runtime` 已清理（`Test-Path` 均 False）✔
- 测试后核对：原 `dist\data` 仍无 `profile.json`，`meta.analysis.lastRun=mode:'chapter', status:'cancelled'`，`meta.json` mtime 仍为 09:48:37（与修复前一致）；原 `dist\data` 未被写入。`docs/screenshots/` 共 57 张（46 浏览器 + 5 最终 exe 截图已更新 + 6 开发 Electron 窗口）；无 `_fail.png`/`_desktop-fail.png` 残留。

### 13.3 限制
- 本轮未重跑 `desktop-dev.mjs`（窗口壳代码未变）；NSIS 安装包未做自动化安装/卸载验证（沿用 v0.1.0 记录）；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords` 未重跑；便携版首次解压约 26s；exe 未签名；旧内核（<19041）必须经启动器启动。真实 272 章总评/连接测试在副本验证，桌面 exe 本身未连接真实模型（保持无 Key 安全自测）。

## 14. v0.3.0 最终打包与桌面 exe 实测（2027-01-01）

### 14.1 构建记录
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.3.0（package.json/lock、启动器程序集/文件版本 0.3.0.0）。
- 清理旧 0.2.1 产物（`DeepFin-0.2.1-portable.exe`、`DeepFin-Setup-0.2.1.exe`、其 blockmap、旧 latest.yml/builder-debug.yml、旧启动器）；**保留 `dist\data`（用户真实数据）与 `dist\.deepfin-runtime`，未删除/未覆盖**。
- 构建命令（按 §12.2 的本地 Electron 分发流程）：清除宿主 `ELECTRON_RUN_AS_NODE`、代理环境变量并设 `CSC_IDENTITY_AUTO_DISCOVERY=false` → `node scripts/make-icon.mjs` → `node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist` → `node scripts/build-launcher.mjs`。
- 构建时间：安装包 11:59:49、便携版 12:04:47、启动器 12:05:02；便携版 7za 压缩耗时较长（约 4 分钟）。未签名（no code signing certificate configured, signing skipped）；已生成 latest.yml / builder-debug.yml（dist 不入库）。
- 最终产物（`dist\`）：

| 文件 | 字节数 | SHA256（小写） | 版本/说明 |
|---|---:|---|---|
| `DeepFin-0.3.0-portable.exe` | 80,502,060 | `1be0aee63dd03235ad9461c4af7f556f16ee8738eab05d03e3ff4d9334f8d675` | 便携版（单文件；数据在 exe 同目录 data\） |
| `DeepFin-Setup-0.3.0.exe` | 87,886,054 | `056e34cfe36933f18976b4e61b52bdf25801c1226f68daf0b64125c7b3cb3247` | NSIS 安装包（非一键、当前用户/可选目录；数据 %APPDATA%\DeepFin\data） |
| `知鱼 DeepFin.exe` | 14,336 | `3c8da47f8faad1e99fbc7f47966ac23395e1f7548dc2366dd740a1040adc96f1` | 启动器 FileVersion/ProductVersion 0.3.0.0，说明“知鱼 DeepFin”；旧内核自动关沙箱/禁用 GPU；GitHub 附件名规范化为 DeepFin.exe |

### 14.2 桌面 exe 自测（最终 v0.3.0 exe，副本目录，**不写用户 dist\data**）
- 安全做法：新建 `tests\.tmp\desktop-exe-v030\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.3.0-portable.exe`；运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v030\知鱼 DeepFin.exe"`（宿主 `ELECTRON_RUN_AS_NODE` 由测试启动器移除）；测试后副本目录已删除。
- 结果：**9/9 步通过，47.8s**（启动窗口 30.3s = 启动器→便携版解压→Electron CDP）；`ok=true`、`pageErrors={jsErrors:[],consoleErrors:[],cspViolations:[]}`；结果文件 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤明细：
  1. 启动 `知鱼 DeepFin.exe`（0.3.0.0）→ 便携版 → Electron 独立桌面窗口（30.3s）✔
  2. 页面加载：title=知鱼 DeepFin、preload 只读、未暴露 require/process；圆角（顶 12px/底 12px）+ 自绘标题栏 3 按钮；JS/CSP 错误 0 ✔
  3. 运行信息：packaged=true、portableMode=true、后端仅 127.0.0.1:8787、数据目录为副本 `tests\.tmp\desktop-exe-v030\data` ✔
  4. 真实导入 TXT sample-book（3 章）→ 书库卡片 + 副本 data/books/<id>/meta.json 落盘；截图 `desktop-exe-library.png` 更新 ✔
  5. 单书页三 tab → 关键词找情节本地检索「林晚」3 章命中/高亮/勾选 1 条；未调用模型；截图 `desktop-exe-book-keywords.png` 更新 ✔
  6. 设置页：通道空态（2 个）、16 任务行/14 个思考滑条、分析与文笔新布局（分批发送/精简固定上下文/引文降级/一键省钱预设/词表）、人设/外观/更新/关于；API 地址与动态端口一致、密钥框为空；截图 `desktop-exe-settings.png` 更新 ✔
  7. 示例数据 → 新建作品 → 创作台（标题/模式/章节目录/对话/右栏 tabs/导出）；projects/ 落盘；截图 `desktop-exe-studio.png` 更新 ✔
  8. 画图工坊：侧栏 6 项、15 预设、作品自动选中、自由创作可输入、无画图模型引导且按钮禁用；截图 `desktop-exe-art.png` 更新 ✔
  9. 关闭窗口 → 进程 exit 0 → 端口 8787 释放（连接失败）；副本 data/runtime 清理（目录已删）✔
- 测试后核对：原 `dist\data` 未写入（书目录 meta.json mtime 仍 09:48:37、chapter-analyses 09:38:17、styleMetrics 09:47:45 等旧时间；无 profile 新增）；`docs/screenshots/` 共 57 张（46 浏览器 + 5 最终 exe 已更新 + 6 开发 Electron 窗口）；无 `_fail.png`/`_desktop-fail.png` 残留。

### 14.3 限制
- 本轮未重跑 `desktop-dev.mjs`（窗口壳代码未变）；NSIS 安装包未做自动化安装/卸载验证（沿用 v0.1.0 记录）；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords` 未重跑（控制成本）；真实模型调用在副本的 `real-token-saving.mjs` 与 npm test/E2E 中验证，桌面 exe 本身保持无 Key 安全自测（未在桌面窗口内连接真实模型）。
- 便携版首次解压约 30s；旧内核（<19041）必须经启动器启动（启动器自动加 --no-sandbox --disable-gpu）；三个 exe 未签名；真实费用以官方账单为准；DeepSeek 缓存为 best-effort；未内置法定节假日日历。
- 本地只做 commit，未推 GitHub、未建 Release（由 Chief 负责推送/上传）；附件名规范化为 DeepFin.exe 见发布说明。


## 15. v0.3.1 最终打包与桌面 exe 实测（2027-01-01）

### 15.1 构建记录
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.3.1（package/lock、启动器程序集/文件版本 0.3.1.0、settings 兜底）。
- 清理旧 0.3.0 产物（portable/setup/blockmap/latest.yml/builder-debug.yml/旧启动器）；保留 `dist\data` 与 `dist\.deepfin-runtime`。构建流程同 §12.2：清除 ELECTRON_RUN_AS_NODE/代理 + CSC_IDENTITY_AUTO_DISCOVERY=false → make-icon → electron-builder（nsis portable x64，--config.electronDist=node_modules/electron/dist）→ build-launcher。
- 构建时间：安装包 12:50:19、便携版 12:55:17、启动器 12:55:44；未签名。产物：

| 文件（dist\） | 字节数 | SHA256（小写） | 版本/说明 |
|---|---:|---|---|
| `DeepFin-0.3.1-portable.exe` | 80,498,340 | `d150bd30a5aa28b21048b60363af6fdb7b1a14aca6398c798a22bb2cac606cb4` | 便携版（单文件；数据在 exe 同目录 data\） |
| `DeepFin-Setup-0.3.1.exe` | 87,890,205 | `79533e0cd90510e22a4e601000d1319fe60ebb6ce1c570118abae5a28d4667f0` | NSIS 安装包（非一键、当前用户/可选目录；数据 %APPDATA%\DeepFin\data） |
| `知鱼 DeepFin.exe` | 14,336 | `f66dea1cd1219d7c79d1106a53d9b17ae44aec1884391172eae2687ddf18013b` | 启动器 FileVersion/ProductVersion 0.3.1.0，说明“知鱼 DeepFin”；旧内核兼容；GitHub 附件名规范化为 DeepFin.exe |

### 15.2 桌面 exe 自测（最终 v0.3.1 exe，副本目录，不写用户 dist\data）
- 做法：新建 `tests\.tmp\desktop-exe-v031\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.3.1-portable.exe`，运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v031\知鱼 DeepFin.exe"`；测试后副本目录已删除。
- 结果：**9/9 步通过，48.7s**（启动窗口 29.7s）；`pageErrors={jsErrors:[],consoleErrors:[],cspViolations:[]}`；结果 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤明细：
  1. 启动启动器 0.3.1.0 → 便携版 → Electron 独立桌面窗口（29.7s）✔
  2. 页面加载：title=知鱼 DeepFin、preload 只读、圆角（顶 12/底 12px）+ 自绘标题栏 3 按钮、JS/CSP 0 ✔
  3. 运行信息：packaged=true/portableMode=true、仅 127.0.0.1:8787、数据目录为副本 `tests\.tmp\desktop-exe-v031\data` ✔
  4. 真实导入 TXT 3 章 → 书卡出现；断言书卡 `[data-lib-action="delete-book"]` 与侧栏 `#sidebar [data-side-action="delete-book"]` 存在且 aria-label 含「删除」；截图 `desktop-exe-library.png` 更新（含删除按钮与侧栏小图标）✔
  5. 点击 `.book-card .book-card-main` 进入单书页三 tab → 关键词找情节本地检索「林晚」3 章命中/高亮/勾选（无模型 Key）；截图 `desktop-exe-book-keywords.png` 更新 ✔
  6. 设置页：2 个通道空态、16 任务行/14 滑条、分析与文笔/词表、密钥框为空；截图 `desktop-exe-settings.png` 更新 ✔
  7. 示例数据 → 新建作品 → 创作台；projects/ 落盘；截图 `desktop-exe-studio.png` 更新 ✔
  8. 画图工坊：侧栏 6 项、15 预设、自由创作输入、未配置引导；截图 `desktop-exe-art.png` 更新 ✔
  9. 关闭窗口 → 进程 exit 0 → 端口 8787 释放 → 副本清理（目录已删）✔
- 测试后核对：原 `dist\data` 未被本轮测试写入（书目录 meta.json mtime 仍 09:48:37、chapter-analyses.json 09:38:17 等未变；未以 dist 启动器运行）；`docs/screenshots/` 共 61 张（50 浏览器含新增 4 张删除确认框 + 5 最终 exe + 6 开发 Electron）；无失败图。

### 15.3 限制
- exe 未签名；NSIS 安装包未做自动化安装/卸载验证；历史真实模型 smoke 本轮未重跑（删除功能不涉及模型）；`desktop-dev`/窗口壳未变更未重跑；便携版首次解压约 30s；旧内核需经启动器；删除失败时依赖 Windows 文件占用/权限错误，桌面自测未模拟权限失败（后端单测覆盖级联正常路径与 409/404，错误包装由代码/静态检查保证）。
- 本地只做 commit，未推 GitHub、未建 Release；发布时启动器附件名规范为 DeepFin.exe。


## 16. v0.3.2 最终打包与桌面 exe 实测（2027-01-01）

### 16.1 构建记录
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.3.2（package/lock、启动器程序集/文件版本 0.3.2.0、settings 兜底）。
- 清理旧 0.3.1 产物，保留 `dist\data` 与 `dist\.deepfin-runtime`。流程同 §12.2：清 ELECTRON_RUN_AS_NODE/代理 + CSC_IDENTITY_AUTO_DISCOVERY=false → make-icon → electron-builder（nsis portable x64，--config.electronDist=node_modules/electron/dist）→ build-launcher。
- 构建时间：安装包 14:01:11、便携版 14:07:38、启动器 14:07:49；未签名。产物：

| 文件（dist\） | 字节数 | SHA256（小写） | 版本/说明 |
|---|---:|---|---|
| `DeepFin-0.3.2-portable.exe` | 80,525,359 | `4940ac9208ee340ea6ed0452e7e6c97732f94a30fd221f8abd3c69bfda202023` | 便携版（单文件；数据在 exe 同目录 data\） |
| `DeepFin-Setup-0.3.2.exe` | 87,892,431 | `eb4bdca70207392257775e213f4f9fee864d858aa9fbc54066abed2144640e37` | NSIS 安装包（非一键、当前用户/可选目录；数据 %APPDATA%\DeepFin\data） |
| `知鱼 DeepFin.exe` | 14,336 | `e2eb0dba7c29f179ff14de24495ce3c7e9437e5e8a6405bcbe8ff00825ea4fb3` | 启动器 FileVersion/ProductVersion 0.3.2.0，说明“知鱼 DeepFin”；GitHub 附件名规范化为 DeepFin.exe |

### 16.2 桌面 exe 自测（最终 v0.3.2 exe，副本目录，不写用户 dist\data）
- 做法：新建 `tests\.tmp\desktop-exe-v032\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.3.2-portable.exe`，运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v032\知鱼 DeepFin.exe"`；测试后副本目录已删除。
- 结果：**9/9 步通过，50.0s**（启动窗口 33.1s）；`pageErrors={jsErrors:[],consoleErrors:[],cspViolations:[]}`；结果 `tests/smoke/last-desktop-result.json`（gitignore）。
- 步骤明细：
  1. 启动启动器 0.3.2.0 → 便携版 → Electron 独立桌面窗口（33.1s）✔
  2. 页面加载：title=知鱼 DeepFin、preload 只读、圆角+自绘标题栏 3 按钮、JS/CSP 0 ✔
  3. 运行信息：packaged/portableMode、仅 127.0.0.1:8787、数据目录为副本 `tests\.tmp\desktop-exe-v032\data` ✔
  4. 真实导入 TXT 3 章 → 书卡出现 + 书卡/侧栏删除入口断言通过；截图 `desktop-exe-library.png` 更新 ✔
  5. 点击 `.book-card .book-card-main` 进入单书页三 tab → 关键词找情节本地检索「林晚」3 章命中/高亮/勾选（无模型 Key）；截图 `desktop-exe-book-keywords.png` 更新 ✔
  6. 设置页新布局（2 通道空态/16 任务/14 滑条/分析与文笔词表/密钥框为空）；截图 `desktop-exe-settings.png` 更新 ✔
  7. 示例数据 → 新建作品 → 创作台；projects/ 落盘；截图 `desktop-exe-studio.png` 更新 ✔
  8. 画图工坊（侧栏 6 项/15 预设/自由创作/未配置引导）；截图 `desktop-exe-art.png` 更新 ✔
  9. 关闭窗口 → 进程 exit 0 → 端口 8787 释放 → 副本清理（目录已删）✔
- 测试后核对：原 `dist\data` 未被本轮测试写入（536 章书目录时间戳仍为 13:29–13:30，早于 W25 开始；未以 dist 启动器运行）；`docs/screenshots/` 共 61 张（50 浏览器 + 5 最终 exe 更新为 v0.3.2 + 6 开发 Electron）；无失败图。

### 16.3 限制
- exe 未签名；NSIS 安装包未做自动化安装/卸载验证；桌面 smoke 为无 Key mock 安全自测（未在桌面窗口内连接真实模型）；真实 536 章复现在独立副本服务（`real-bigbook.mjs`）完成；历史真实模型 smoke 本轮未重跑。
- 便携版首次解压约 30s；旧内核需经启动器；`desktop-dev`/窗口壳未变更未重跑。
- 本地只做 commit，未推 GitHub、未建 Release；启动器附件名规范化为 DeepFin.exe。


---

## 17. v0.4.0 最终打包与桌面 exe 实测（2027-01-01）

### 17.1 构建记录
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.4.0（package/lock、启动器程序集/文件版本 0.4.0.0、settings 兜底 0.4.0）。
- 命令（§12.2 本地 Electron 分发；清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量、`CSC_IDENTITY_AUTO_DISCOVERY=false`）：`node scripts/make-icon.mjs` → `node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist` → `node scripts/build-launcher.mjs`。
- 构建备注：首次尝试在 480s 超时被截断（NSIS 安装包已完成、portable 未完成且遗留 node 进程），清理半成品并以 DSH 后台任务重跑成功（builder=0, launcher=0；本机 7za 压缩 portable 约 6 分钟）；旧 0.3.2 exe/blockmap 与临时 nsis.7z 已清理；保留 `dist\data`（books mtime 13:29，未被本轮写入）与 `dist\.deepfin-runtime`。

### 17.2 产物（dist/）

| 文件 | 字节数 | SHA256 | 说明 |
|---|---|---|---|
| `DeepFin-0.4.0-portable.exe` | 80,539,918 | `19b39194d7362e5d059affcf36f52529a968514294eb4af57b2629dd62f0ed15` | 便携版（单文件；数据在 exe 同目录 data\），构建 15:36:58 |
| `DeepFin-Setup-0.4.0.exe` | 87,937,505 | `3ecd2e621a669211549397bca98b05a8491d502f3b99e80ac96e6a808903573b` | NSIS 安装包（非一键、当前用户/可选目录；数据 %APPDATA%\DeepFin\data），构建 15:30:14 |
| `知鱼 DeepFin.exe` | 14,336 | `d6bca013ecdef545aedc9963ef43a4f72148b01ec73abba9f71657a2fe679b65` | 启动器 FileVersion/ProductVersion 0.4.0.0，构建 15:37:02；GitHub 附件名规范化为 DeepFin.exe |

### 17.3 桌面 exe 自测（最终 v0.4.0 exe，副本目录，不写用户 dist\data）
- 做法：新建 `tests\.tmp\desktop-exe-v040\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.4.0-portable.exe`，运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v040\知鱼 DeepFin.exe"`；测试后副本目录已删除。
- 结果：**9/9 步通过，53.8s**（启动桌面窗口 31.9s）；JS/CSP/console.error 0；5 张 `desktop-exe-*` 截图（library / book-keywords / settings / studio / art）已更新为 v0.4.0。
  1. 启动启动器 0.4.0.0 → 便携版 → Electron 独立桌面窗口（31.9s）✔
  2. 页面加载：品牌/书库首屏、preload 只读、圆角+自绘标题栏、JS/CSP 0 ✔
  3. packaged=true portableMode=true；仅 127.0.0.1:8787；数据目录在副本 ✔
  4. 桌面窗口内真实导入 TXT（《sample-book》3 章）→ 书卡/侧栏/落盘 ✔
  5. 单书页：三 tab → 关键词「林晚」本地检索 3 章/高亮/勾选，无模型调用 ✔
  6. 设置页新布局（通道/16 任务/分析与文笔词表）✔
  7. 示例数据 + 新建作品 → 对话式创作台（标题/分段/目录/对话/右侧 tabs/导出）✔
  8. 画图工坊（侧栏第 6 项、预设、自由创作、无画图模型引导）✔
  9. 关闭窗口 → 进程 exit 0 → 端口 8787 释放 ✔
- 结果文件 `tests/smoke/last-desktop-result.json`（gitignore）。
- 测试后核对：原 `dist\data` 未被本轮写入（books mtime 13:29，tasks/taste mtime 14:33，早于本轮 14:49 开始）；`tests\.tmp\desktop-exe-v040` 已清理；docs/screenshots 共 78 张（无失败图）。

### 17.4 已知限制
- 三个 exe 未做代码签名（SmartScreen 可能提示未知发布者）；NSIS 安装包未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测（未连接真实模型）；本轮真实模型 API 调用 0。
---

## 18. v0.4.1 最终打包与桌面 exe 实测（2027-01-01）

### 18.1 构建记录
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.4.1（package/lock、启动器程序集/文件版本 0.4.1.0、settings 兜底 0.4.1）。
- 命令（§12.2 本地 Electron 分发；清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量、`CSC_IDENTITY_AUTO_DISCOVERY=false`）：`node scripts/make-icon.mjs` → `node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist` → `node scripts/build-launcher.mjs`（DSH 后台任务 `pwsh-323ae69e54904d2a`，builder=0 / launcher=0）。
- 旧 0.4.0 exe/blockmap 与临时 nsis.7z 已清理；保留 `dist\data`（books mtime 16:06，早于本轮 16:13 开始，未被写入）与 `dist\.deepfin-runtime`。

### 18.2 产物（dist/）

| 文件 | 字节数 | SHA256 | 说明 |
|---|---|---|---|
| `DeepFin-0.4.1-portable.exe` | 80,539,892 | `a43b2e7a1d506a75d0b70c5a3d7ed6daa69a6148bcc324b536daf172ff41efba` | 便携版（单文件；数据在 exe 同目录 data\），构建 16:41:51 |
| `DeepFin-Setup-0.4.1.exe` | 87,941,741 | `56f3f7276bb83c6b3b04cd3f4a9940eca75c5fc746ac97e24a93de9d85335c93` | NSIS 安装包（非一键、当前用户/可选目录；数据 %APPDATA%\DeepFin\data），构建 16:34:30 |
| `知鱼 DeepFin.exe` | 14,336 | `9aed44a23681f95cee856f02c5f91f81f3ac3fd214d01565320d53b30304f4ec` | 启动器 FileVersion/ProductVersion 0.4.1.0，构建 16:41:55；GitHub 附件名规范化为 DeepFin.exe |

### 18.3 桌面 exe 自测（最终 v0.4.1 exe，副本目录，不写用户 dist\data）
- 做法：新建 `tests\.tmp\desktop-exe-v041\`，复制 `dist\知鱼 DeepFin.exe` 与 `dist\DeepFin-0.4.1-portable.exe`，运行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v041\知鱼 DeepFin.exe"`；测试后副本目录已删除。
- 结果：**9/9 步通过，60.9s**（启动桌面窗口 37.6s）；JS/CSP/console.error 0；5 张 `desktop-exe-*` 截图已更新为 v0.4.1。
  1. 启动启动器 0.4.1.0 → 便携版 → Electron 独立桌面窗口（37.6s）✔
  2. 页面加载：品牌/书库首屏、preload 只读、圆角+自绘标题栏、JS/CSP 0 ✔
  3. packaged=true portableMode=true；仅 127.0.0.1:8787；数据目录在副本 ✔
  4. 桌面窗口内真实导入 TXT（《sample-book》3 章；导入弹窗内嵌问卷区存在且不阻塞导入）→ 书卡/侧栏/落盘 ✔
  5. 单书页：三 tab → 关键词「林晚」本地检索 3 章/高亮/勾选，无模型调用 ✔
  6. 设置页新布局（通道/16 任务/分析与文笔词表）✔
  7. 示例数据 + 新建作品 → 对话式创作台（标题/分段/目录/对话/右侧 tabs/导出）✔
  8. 画图工坊（侧栏第 6 项、预设、自由创作、无画图模型引导）✔
  9. 关闭窗口 → 进程 exit 0 → 端口 8787 释放 ✔
- 结果文件 `tests/smoke/last-desktop-result.json`（gitignore）。
- 测试后核对：原 `dist\data` 未被本轮写入（books mtime 16:06，早于 W29 开始 16:13）；`tests\.tmp\desktop-exe-v041` 已清理；docs/screenshots 共 83 张 PNG（72 浏览器 + 5 最终 exe + 6 开发 Electron；无失败图）。

### 18.4 已知限制
- 三个 exe 未做代码签名（SmartScreen 可能提示未知发布者）；NSIS 安装包未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测（未连接真实模型）；本轮真实模型 API 调用 0。


---

## 19. v0.4.2 最终打包与桌面 exe 实测（2027-01-01）

### 19.1 窗口与关闭流程（本轮变化）
- 默认窗口 1100×720（最小 1100×720）；`createWindow()` 以 `screen.getPrimaryDisplay().workArea` + `fitWindowBounds` 夹取并居中；不持久化/不恢复窗口 bounds。
- 关闭提示框：`main.cjs` 拦截 `close`，通过受控 IPC `close:request / close:respond` 交给渲染层 `public/js/closeDialog.js`（`.cd-box` 应用内弹窗）；有进行中任务（queued/running，`backend.services.tasks.list`）时列出任务并二次确认；1.5s 未应答回退 `dialog.showMessageBox`。标题栏最小化仍直接最小化。

### 19.2 构建记录（输出先到隔离目录）
- 环境：Windows Server 2019 build 17763、Node v26.15.1、electron-builder 26.18.0、Electron 33.4.11；版本 0.4.2（package/lock、启动器程序集/文件版本 0.4.2.0、settings 兜底 0.4.2）。
- 命令（§12.2 本地 Electron 分发；清除 `ELECTRON_RUN_AS_NODE` 与代理环境变量、`CSC_IDENTITY_AUTO_DISCOVERY=false`、`ELECTRON_MIRROR`/`ELECTRON_BUILDER_BINARIES_MIRROR` 指 npmmirror）：`node scripts/make-icon.mjs` → `node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v042/dist`（exit 0，约 10 分钟；日志 `tests/.tmp/build-v042.log`）→ 用系统 `csc.exe` 将 `scripts/launcher/DeepFinLauncher.cs` 编译到 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`（0.4.2.0）。
- 未在构建阶段写入用户 `dist/data`、`dist/.deepfin-runtime`；未杀任何用户进程。

### 19.3 产物（临时构建目录与 dist/）

| 文件 | 字节数 | SHA256 | 说明 |
|---|---|---|---|
| `tests/.tmp/build-v042/dist/DeepFin-0.4.2-portable.exe` → `dist/DeepFin-0.4.2-portable.exe` | 80,554,941 | `c7d62ba7dc05c786eb56bfffb1ca613c6ae7bca3c7fa63683c0eb377d847d705` | 便携版（单文件；数据在 exe 同目录 data/），已复制到 dist |
| `tests/.tmp/build-v042/dist/DeepFin-Setup-0.4.2.exe` → `dist/DeepFin-Setup-0.4.2.exe` | 87,949,792 | `e9efa0d393e3ce2b5ad1992f030d5dafb9aae893e5d30d323c31763e7e305e9b` | NSIS 安装包（当前用户/可选目录；数据 %APPDATA%\DeepFin\data），已复制到 dist |
| `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`（新版启动器 0.4.2.0） | 14,336 | `50462a524dbc0e2f4d8c70cce9f10b91cf02816ac08eaf371a254a087578f455` | **复制到 dist 失败**：`dist/知鱼 DeepFin.exe` 正被用户运行中的进程占用（文件锁）；按边界未杀进程，保留旧 0.4.1.0 启动器（14,336 B / `9aed44a23681f95cee856f02c5f91f81f3ac3fd214d01565320d53b30304f4ec`） |

- 说明：旧启动器逻辑与新版相同——在 dist 目录按文件名排序取最后一个 `DeepFin-*-portable.exe`，因此现有 0.4.1.0 启动器会直接启动最新的 `DeepFin-0.4.2-portable.exe`；用户关闭应用后可把 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe` 复制覆盖 `dist/知鱼 DeepFin.exe` 获得 0.4.2.0 版本信息。
- 旧 `dist/DeepFin-0.4.1-portable.exe`、`dist/DeepFin-Setup-0.4.1.exe`（及 blockmap）按「不清理用户可能在用的旧 exe」保留，未删除；`dist/data`、`dist/.deepfin-runtime` 未改动。

### 19.4 桌面 exe 自测（v0.4.2 临时构建副本，不写用户 dist/data）
- 做法：新建 `tests/.tmp/desktop-exe-v042/`，复制临时构建的 `知鱼 DeepFin.exe`（0.4.2.0）与 `DeepFin-0.4.2-portable.exe`，运行 `node tests/ui/desktop-smoke.mjs "tests/.tmp/desktop-exe-v042/知鱼 DeepFin.exe"`；测试后副本目录（含 data/.deepfin-runtime）已清理。测试使用自身随机空闲端口 54592（非 8787），未触碰用户进程与数据。
- 结果：**9/9 步通过，62.0s**（启动桌面窗口 36.8s）；JS/CSP/console.error 0；6 张 desktop-exe 截图（5 张旧图更新为 1100×720 + 新增 `desktop-exe-close-dialog.png`）。
  1. 启动启动器 0.4.2.0 → 便携版 → Electron 独立桌面窗口（36.8s）✔
  2. 页面加载：品牌/书库首屏、preload 只读、圆角+自绘标题栏、**默认窗口 1100×720（CDP/outer 一致）**、书库无横向溢出、JS/CSP 0 ✔
  3. packaged=true portableMode=true；仅 127.0.0.1:54592；数据目录在副本 ✔
  4. 桌面窗口内真实导入 TXT（《sample-book》3 章）→ 书卡/侧栏/落盘 ✔
  5. 单书页：三 tab → 关键词「林晚」本地检索 3 章/高亮/勾选，无模型调用 ✔
  6. 设置页新布局（通道/16 任务/分析与文笔词表）✔
  7. 示例数据 + 新建作品 → 对话式创作台 ✔
  8. 画图工坊（侧栏第 6 项、预设、自由创作、无画图模型引导）✔
  9. **关闭提示框（v0.4.2）**：标题栏 × → `.cd-box` 应用内弹窗（3 按钮、默认聚焦最小化、含无任务文案、alertdialog/aria-modal）→ 截图 → 取消后页面/后端仍在 → 再开选「最小化到任务栏」（弹窗消失、进程未退出、/health 200、页面可访问）→ 再开选「关闭应用」→ exit code 0、端口 54592 释放 ✔
- 结果文件 `tests/smoke/last-desktop-result.json`（gitignore）。
- 测试后核对：用户 `dist/data` mtime 17:00:21 前后未变；`tests/.tmp/desktop-exe-v042` 已清理；`docs/screenshots/` 共 94 张 PNG（82 浏览器 + 6 最终 exe + 6 开发 Electron）。

### 19.5 已知限制
- 关闭提示框中「有活跃任务时的二次确认」在桌面冒烟中未安全造长任务，由 `tests/close-flow.test.mjs` 单测覆盖核心逻辑；原生 `dialog.showMessageBox` 1.5s 回退未做自动化触发；CDP 在 Electron 33 中不支持 `Browser.getWindowBounds`，最小化以进程/后端/页面存活为证。
- `dist/知鱼 DeepFin.exe` 仍为 0.4.1.0（文件锁，未杀用户进程）；新版启动器在 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`，功能等价且旧启动器会启动最新 0.4.2 portable。
- 三个 exe 未做代码签名；NSIS 安装包未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测（未连接真实模型）；本轮真实模型 API 调用 0。


### 19.6 合并收尾更新（终版，以此为准；19.1–19.5 为首轮记录）
- 版本仍 **0.4.2**（package/lock、启动器程序集 0.4.2.0、settings 兜底不变）；本轮把「原生保存管线（修复保存没权限）」与「计划章数无上限/大纲上限放宽」并入。
- 终版构建（输出 `tests/.tmp/build-v042/dist`，日志 `tests/.tmp/build-v042c.log`，exit 0）：清 ELECTRON_RUN_AS_NODE/代理 + `CSC_IDENTITY_AUTO_DISCOVERY=false` + 镜像 npmmirror → `electron-builder --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v042/dist` → 系统 csc 编译启动器到临时目录（0.4.2.0）。共构建 3 次（首版 → 合并收尾首轮 → 修复改存弹窗关闭后的终版），都以隔离目录为输出。
- 终版产物（**三个 exe 本次均已复制到 `dist/`**；首轮曾因用户运行中的旧启动器文件锁复制失败未杀进程，这次旧进程已释放锁，覆盖成功）：

| 文件 | 字节数 | SHA256 | 说明 |
|---|---|---|---|
| `dist/DeepFin-0.4.2-portable.exe` | 80,579,592 | `d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04` | 便携版（终版） |
| `dist/DeepFin-Setup-0.4.2.exe` | 87,955,741 | `9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488` | NSIS 安装包（终版） |
| `dist/知鱼 DeepFin.exe`（临时目录同文件亦保留） | 14,336 | `67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d` | 启动器 0.4.2.0（终版） |

- 桌面自测（终版副本 `tests/.tmp/desktop-exe-v042`，运行后清理；隔离数据与自动端口，不写用户 data，不杀任何用户进程）：**10/10 步通过，65.2s**（启动 35.2s）。新增第 9 步「桌面原生保存」：启动环境带 `DEEPFIN_SAVE_DIR=<副本>/save-out`；POST /taste/questionnaire（无模型 → 本地模板兜底）→ #/taste 导出 Markdown → toast「已保存：我的口味卡片.md」+ `save-out/我的口味卡片.md`（565 字节，开头「# 我的口味卡片」）→ 把 `save-out/我的口味卡片.html` chmod 0444 → 导出 HTML → 写入 EPERM → 自动回退 `data/exports/我的口味卡片.html`（2306 字符，含 `<html>` 与「我的口味卡片」）→ `.modal-save-fallback` 显示「所选位置没有写入权限」、完整路径、复制路径/知道了（路径 13px）→ 截图 `desktop-exe-save-fallback.png` → 点复制路径、知道了关闭弹窗；第 10 步关闭弹窗取消/最小化/关闭应用 → exit 0、端口释放。首次自测 8/9 失败为改存弹窗「知道了」未绑定 closeModal，修 `download.js` 后重打包通过。
- 其余步骤：默认窗口 1100×720、书库无溢出、导入/单书/设置/创作台/画图工坊通过；7 张 desktop-exe 截图均为 1100×720（含新 `desktop-exe-save-fallback.png` 与 `desktop-exe-close-dialog.png`）。
- 用户 `dist/data` mtime 17:00:21 前后未变；旧 0.4.1 portable/setup 与 blockmap 保留在 dist（未主动清理）；`dist/win-unpacked` 仍为旧内容。
- 已知限制：`dialog.showSaveDialog` 原生对话框本身未在无人值守测试中点击（由 `DEEPFIN_SAVE_DIR` 仅测试钩子 + `saveFlow` 单测覆盖目录探测/重名/只读回退）；有活跃任务二次确认与 1.5s 原生回退仅单测；>100 章大纲编辑弹窗未做超大性能优化；三个 exe 未签名；NSIS 未自动化安装/卸载；desktop-smoke 无 Key mock；真实模型调用 0。

---

## §20 v0.5.0：关闭提示框不再双弹（ack 闸门）与桌面自测

### 关闭提示框应答闸门（`electron/closeFlow.cjs` + `electron/main.cjs` + `preload.cjs` + `public/js/closeDialog.js`）
- 新增 `CloseGate` 类（纯逻辑，可注入 setTimer/clearTimer/onFallback）：`begin(requestId)` 启动/重置 1.5s 回退计时并置 mode=renderer；`ack(requestId)`：匹配且 renderer → 清定时器 `cancel-timer`；mode=native（原生回退已出）或无待处理请求（迟到 ack）→ `dismiss-renderer`；requestId 不匹配 → `ignore`；`finish()` 清计时；`state()` 只读快照。
- main：`closePending` 增加 `requestId/acked`；`sendCloseRequestToRenderer` 在 payload 附 `requestId` 并 `closeGate.begin`；新增 `ipcMain.on('close:ack')`（仅主窗口）→ `cancel-timer` 记日志 `[close] renderer ack received; fallback timer canceled requestId=...`，`dismiss-renderer` 发 `close:dismiss {requestId}` 并记 `late ack`；超时回调置 mode=native 并记 `[close] renderer ack timeout; native fallback requestId=...` 后走 runNativeCloseFlow；`requestClose` 在 closePending 存在时直接 return（不叠框、不重开计时）；`clearClosePending` 调用 `closeGate.finish()`；原生流程 minimize/cancel 的 dismiss 带 requestId。
- preload：新增 `ackCloseRequest({requestId})` → `ipcRenderer.send('close:ack',{requestId})`（截断 120 字）；`onCloseDismiss` 回调收到 payload。
- closeDialog：`render()` 把弹窗插入 DOM、聚焦默认按钮后立即调用 `window.deepfinDesktop?.ackCloseRequest?.({ requestId: data.requestId })`；`onCloseDismiss` 按 `payload.requestId === current.requestId` 才收起（避免旧 dismiss 误关新框）；其余按钮/二次确认/最小化/取消/关闭逻辑不变。

### 桌面冒烟 v0.5.0（`tests/ui/desktop-smoke.mjs`）
- 单书页：紧凑头部（不含封面/信息，只留书名+状态+主按钮+书籍信息入口）；点入口展开 #bookInfoDrawer，校验含 分析方式/分析选项/补充说明/历史版本/费用估算/我的评分/我的说明，截图 desktop-exe-book-info.png，关闭。
- 创作台：标题+对话区+5 个入口；章节抽屉默认收起，点入口展开 `aria-expanded=true`，再点同一入口收起。
- 画图工坊：中间含「开始画图」主按钮 + 图片库；生成设置抽屉默认收起；展开后 15 预设/人物空态，打开参考章节多选面板（搜索框+复选列表）截图 desktop-exe-art-drawer.png，关闭后再截 desktop-exe-art.png。
- 关闭提示框：点 × 截图后**等待 2.2s**（超过 1.5s 回退阈值）：`#closeDialogRoot .cd-box` 仍只有 1 个且可见、3 个按钮可用；读取 `<userData>/desktop-startup.log` 新片段必须含 `renderer ack received; fallback timer canceled`，且不得出现 `native fallback` / `renderer ack timeout`；随后取消 → 最小化 → 关闭应用全流程与端口释放保持。



### v0.5.0 桌面产物与自测（2027-01-01）
- 构建输出 `tests/.tmp/build-v050/dist`；三个 exe 已复制到 `dist/`（旧 0.4.3/0.4.2 文件保留未清理；`dist/data`、`dist/.deepfin-runtime` 未动；无占用失败）：
  - `DeepFin-0.5.0-portable.exe` 80,580,228 B SHA256 `c7fa2cf1609be53d29feb5d55aee84802f0043abf74c6a2f594a16e59aea08a3`
  - `DeepFin-Setup-0.5.0.exe` 87,974,843 B SHA256 `11f5821115f8f895dd77fc40cf1363e20f353dc82576e088a665b850d45a43c1`
  - `知鱼 DeepFin.exe` 14,336 B SHA256 `8913e996f6e5f32aebe7cafed378b2d4ea384e5c20cc98430e37cbd7a9778d00`（FileVersion/ProductVersion 0.5.0.0）
- desktop-smoke：**10/10 步通过**（62.7s；隔离副本 `tests/.tmp/desktop-exe-v050` 运行后已删除；PORT 透传非 8787 端口 49550，未占用 8787；测完数据/运行目录清理）。验证项：默认窗口 1100×720、紧凑单书页 + 书籍信息抽屉（desktop-exe-book-info.png）、创作台 5 入口 + 章节抽屉开合、画图中间主按钮 + 生成设置抽屉（desktop-exe-art-drawer.png）、原生保存导出/只读回退（旧步骤回归，刷新 desktop-exe-save-fallback.png）、关闭提示框点 × 后等 2.2s 仍只有应用内一个提示框且 3 按钮可用、启动日志含 ack 取消回退且无 native fallback/timeout、取消/最小化/关闭应用 exit 0 + 端口释放。
- 刷新桌面截图 9 张（desktop-exe-{library,book-keywords,book-info,settings,studio,art,art-drawer,save-fallback,close-dialog}.png）；docs/screenshots 共 121 张（105 浏览器/工作流 + 7 开发窗口 + 9 最终 exe）。失败截图 `_fail.png/_desktop-fail.png` 已清理。
- 已知限制：desktop-smoke 无真实模型 Key（mock/无 Key）；NSIS 未自动化安装卸载；三个 exe 未签名。

---

## §21 v0.5.1：输入区收紧 + 清理旧打包 + 重新打包（2027-01-02）

- 功能改动只有创作台输入区（见 `docs/FRONTEND.md` §22）；桌面壳、启动器逻辑、后端接口均未变。
- 版本：`package.json` / `package-lock.json` 0.5.1；启动器 `scripts/launcher/DeepFinLauncher.cs` AssemblyVersion/FileVersion 0.5.1.0；设置页兜底 0.5.1。桌面壳主程序由新构建自带（`win-unpacked/知鱼 DeepFin.exe`，FileVersion 0.5.1 / ProductVersion 0.5.1.0）。
- 产物（均已复制到 `dist/`，SHA256 与构建目录源文件一致）：
  - `DeepFin-0.5.1-portable.exe` 80,583,134 B SHA256 `5619abd8df48e2ba5966802fb14a992736e23d746fbfed70c06c9e42c21c390a`（File/Product 0.5.1）
  - `DeepFin-Setup-0.5.1.exe` 87,975,462 B SHA256 `2aaecae0df3e979e5acd69e68ca9e673f4f614717a9dd957b8a3b2e88268bb0f`（File/Product 0.5.1）
  - `知鱼 DeepFin.exe` 14,336 B SHA256 `35f9d170d7491a1732f45d0091d51d715bb82677d79d62b26e7fa260b76aff37`（FileVersion/ProductVersion 0.5.1.0）
  - 另：`DeepFin-Setup-0.5.1.exe.blockmap` 92,150 B、`latest.yml` 342 B、`builder-debug.yml` 6,258 B、`win-unpacked/`（214 个条目）。
- 清理：`dist` 旧 0.4.2/0.4.3/0.5.0 的 portable 与 Setup、旧 `win-unpacked`、旧 `latest.yml`、旧 `builder-debug.yml` 已删除；`dist/knowledge` 不存在；`dist/data`（1546 个条目）与 `dist/.deepfin-runtime`（105 个条目）保留未动。`tests/.tmp` 旧构建/副本目录 `build-v042`、`build-v043`、`build-v050`、`desktop-exe-v021` 已删除。
- 验证：按用户要求本轮只做 `node --check` 语法检查与 electron-builder/csc 出包（均成功），未运行 desktop-smoke、未启动 exe、未截图、未跑真实模型冒烟。
- 已知限制：新版输入区浮层未做真实桌面窗口目检；启动器/安装包/便携版未签名（沿用既有状态）。

---

## §22 v0.5.2：对话 AI 作品编辑工具 + 只构建 win-unpacked（2027-01-02）

- 功能：对话 AI 作品编辑工具（修复改大纲误报先确认），详见 `docs/FRONTEND.md` §23、`docs/API.md` v0.5.2 增补；桌面壳/主进程后端接口未变。
- 版本：`package.json` / `package-lock.json` 0.5.2；启动器 `scripts/launcher/DeepFinLauncher.cs` AssemblyVersion/FileVersion 0.5.2.0；设置页兜底 0.5.2。
- 启动器逻辑：`FindTarget` 在原 `DeepFin-*-portable.exe` 优先后，遍历 `win-unpacked*` 目录并按主程序 FileVersion 选最高版本（解决旧 win-unpacked 被占用时新目录 `win-unpacked-0.5.2` 仍可被根启动器拉起）。
- 打包（**新约定，仅 `--dir`，不生成 portable/Setup**）：`electron-builder --win --x64 --dir` → `tests/.tmp/build-v052/dist/win-unpacked`；csc 编译启动器到暂存根；未运行 nsis/portable。
- 产物：
  - `dist/win-unpacked-0.5.2/`：主程序 `知鱼 DeepFin.exe` 188,784,640 B，FileVersion **0.5.2** / ProductVersion **0.5.2.0**，SHA256 `1e59f4d6957eef35b4019ccb2e028fe1d365bf21cf497ab1e67d77d4c522ff97`；`resources/app.asar` 79,143 B SHA256 `201b68650a38f4d71adf92c1ec4c3936588c9cce4652ea0360ebffd51f9f8354`；`resources/app.asar.unpacked/src/creation/chatTools.js` 已确认存在。
  - `dist/知鱼 DeepFin.exe`（启动器）14,848 B，SHA256 `37816c3a0debed2eee4b4a248ee9f5e1ac9895ffa953e411b44e34f2dcbef24e`，FileVersion/ProductVersion 0.5.2.0。
- 清理：`dist/DeepFin-0.5.1-portable.exe`、`dist/DeepFin-Setup-0.5.1.exe`、`dist/DeepFin-Setup-0.5.1.exe.blockmap`、`dist/latest.yml`、`dist/builder-debug.yml` 已删除；`dist/data`、`dist/.deepfin-runtime` 未动。
- 锁定遗留：旧 `dist/win-unpacked`（0.5.1）的 `resources/app.asar` 被未知进程占用，删除/改名/覆盖失败（无可见 DeepFin/知鱼/electron 进程，未强杀）；旧目录保留为 0.5.1 残留，新 0.5.2 放 `dist/win-unpacked-0.5.2`，根启动器自动选最高 FileVersion（0.5.2）。锁释放后可删除旧目录并将 `win-unpacked-0.5.2` 改名为 `win-unpacked`。
- 验证：`npm test` 181/181 通过（81.4s）；未运行 desktop-smoke、未启动 exe、未截图、未跑真实模型冒烟。

---

## §23 v0.5.2 启动器修复：补齐 PORTABLE_EXECUTABLE_DIR（win-unpacked 启动失败，2027-01-02）

- 根因：只交付 win-unpacked 时没有 portable 外壳；旧启动器只处理旧内核沙箱参数，未设 `PORTABLE_EXECUTABLE_DIR`，本机（Windows Server 2019 build 17763）主程序缺该变量静默退出；手动加 `--no-sandbox` 但不设该变量也会秒退。
- 修复：`scripts/launcher/DeepFinLauncher.cs` 在 `Process.Start` 前，若外部未设 `PORTABLE_EXECUTABLE_DIR`，用 `Environment.SetEnvironmentVariable("PORTABLE_EXECUTABLE_DIR", <启动器目录>, Process)` 注入（旧 .NET 上 `psi.EnvironmentVariables` 索引赋值未传递）；保留 `ELECTRON_DISABLE_SANDBOX=1`+`--no-sandbox`（build<19041 且未设 DEEPFIN_FORCE_SANDBOX=1）、`FindTarget` 选择 `win-unpacked*` 中 FileVersion 最高主程序、`WorkingDirectory=dir`、参数透传；版本 0.5.2.0。
- 新启动器：`dist\知鱼 DeepFin.exe` 14,848 B SHA256 `ff20759c2f626b998bc3803913e1dd5638da750d9b167b2db374e5a8d496e470`。
- 真机验证（2027-01-02，清空 `ELECTRON_RUN_AS_NODE` 后 `Start-Process 'G:\idea project\dsh\DeepFin\dist\知鱼 DeepFin.exe'`）：约 2.6s `http://127.0.0.1:8787/api/v1/health` 200（version 0.5.2）；进程为启动器 0.5.2.0 + `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`（0.5.2 / Product 0.5.2.0）及 3 个子进程；启动日志新增 `sandbox policy: disableSandbox=true legacyWindows=true winBuild=17763`、`userData=G:\idea project\dsh\DeepFin\dist\.deepfin-runtime`、`dataDir=G:\idea project\dsh\DeepFin\dist\data portable=true`；`%APPDATA%\DeepFin\data` 未产生、无文件被修改；验证后已停止本次实例（dist 进程 0、8787 释放、health 不再响应）。
- 启动方式：**用户从 `dist\知鱼 DeepFin.exe` 启动**；不要直接双击 `dist\win-unpacked-0.5.2\知鱼 DeepFin.exe`（缺环境变量会静默退出）。`tests/ui/desktop-smoke.mjs` 默认优先启动器，透传 `--remote-debugging-port` 与 `PORT`；新行为下以启动器为 exe 时 `portableMode=true`、`dataDir=<exeDir>/data`、`userData=<exeDir>/.deepfin-runtime`，与其便携断言一致（本轮未运行）。

## §23 v0.5.3：两阶段打包（先可运行 win-unpacked，再 portable/Setup）+ 启动器 0.5.3.0

- 桌面壳/启动器逻辑不变：`dist/知鱼 DeepFin.exe`（启动器）设置 `PORTABLE_EXECUTABLE_DIR=启动器所在目录`（外部已设则尊重）、旧内核（build<19041 且未设 DEEPFIN_FORCE_SANDBOX=1）设 `ELECTRON_DISABLE_SANDBOX=1` 并加 `--no-sandbox`、`FindTarget` 在 `win-unpacked*` 中按主程序 FileVersion 选最高版本、WorkingDirectory=启动器目录、参数透传；版本号 0.5.3.0。用户双击 `dist/知鱼 DeepFin.exe` 启动，数据目录 `dist/data`、userData `dist/.deepfin-runtime`。
- 阶段一（先更新可运行 exe）：`node scripts/make-icon.mjs`；用本地 electronDist 执行 `node node_modules/electron-builder/cli.js --win --x64 --dir --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v053/dist`（环境：清 ELECTRON_RUN_AS_NODE/代理、`CSC_IDENTITY_AUTO_DISCOVERY=false`、镜像变量）；将 `tests/.tmp/build-v053/dist/win-unpacked` 复制为 `dist/win-unpacked-0.5.3`；`node scripts/build-launcher.mjs` 覆盖 `dist/知鱼 DeepFin.exe`；确认启动器 FindTarget 选中 `dist/win-unpacked-0.5.3/知鱼 DeepFin.exe` 并真实启动一次（health 200、日志 portable=true/dataDir=dist\\data、不产生 %APPDATA%\\DeepFin\\data，验证后只停本次测试实例）。
- 阶段二：`node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v053-ship/dist` 产出 `DeepFin-0.5.3-portable.exe` 与 `DeepFin-Setup-0.5.3.exe`（及 blockmap/latest.yml/builder-debug.yml 若生成）复制到 `dist/`；保留 `dist/知鱼 DeepFin.exe`（0.5.3.0）。旧 0.5.2 产物/旧目录能删则删，锁住则跳过；绝不触碰 `dist/data`、`dist/.deepfin-runtime`。
- 隔离桌面自测：复制 `dist/知鱼 DeepFin.exe` + `dist/win-unpacked-0.5.3` 到 `tests/.tmp/desktop-exe-v053/`（不直接对 dist 运行 desktop-smoke，避免触碰用户 data），再运行 `node tests/ui/desktop-smoke.mjs "<副本路径>\\知鱼 DeepFin.exe"`，结束后清理副本并确认无遗留测试进程。
- 产物（完成后回填）：win-unpacked-0.5.3 主程序版本/大小/SHA256；三个 exe 大小/SHA256；dist 清理结果；桌面自测步数/结果/耗时见 `docs/RELEASE_NOTES_v0.5.3.md`。

### v0.5.3 最终产物（2027-01-02）
- `dist/win-unpacked-0.5.3/知鱼 DeepFin.exe`：188,784,640 B，FileVersion 0.5.3 / ProductVersion 0.5.3.0，SHA256 `c7b8a405c4281b253eabe7309b5d85fb03593a8b1caa01d7ef17dc1a40ca5397`。
- `dist/知鱼 DeepFin.exe`（启动器）：14,848 B，FileVersion/ProductVersion 0.5.3.0，SHA256 `cc4721857d81669f9db24f7930f6e39e51fb0e31050917269fd46c00d2a2edd3`。
- `dist/DeepFin-0.5.3-portable.exe`：80,622,860 B，FileVersion/ProductVersion 0.5.3，SHA256 `71f06266a15ffee83d555396864c0def17773aacf141ebe68b2f03896ab24230`。
- `dist/DeepFin-Setup-0.5.3.exe`：88,004,991 B，FileVersion/ProductVersion 0.5.3，SHA256 `c3beb91de034f848b8f73ceffe04e19ef83a1a246fb118ab5bbaed268c82bf2e`。
- `dist/DeepFin-Setup-0.5.3.exe.blockmap` 92,231 B `d4318883c7d1a4fca84e3eb103dfdf0ad7053486618c93a81d16d6af7945364f`；`dist/latest.yml` 342 B `d2265fb6b5b5986590bb35166a87fa3104fef471a784449a42d9a51f8dfffe45`；`dist/builder-debug.yml` 6,263 B `fc608691a76c63b43c3a2b65c260b3b9f1c1524fd216e251e61d60dfb65626da`。
- dist 清理：`DeepFin-0.5.1-*` 旧包已不在；`win-unpacked-0.5.2` 与旧 `win-unpacked` 尝试删除时因 `app.asar` 被其它进程占用，各残留约 20 个文件（未强杀；无 DeepFin 进程运行）；`dist/data` 与 `dist/.deepfin-runtime` 保留未主动修改。
- 验证：浏览器 E2E 48/48（299.5s，108 截图）；桌面自测 10/10（隔离副本，32.2s，portableMode=true，数据目录为副本 data）；真实冒烟 7/7（8 次调用，约 ¥0.3926，192.4s）；详见 `docs/RELEASE_NOTES_v0.5.3.md`。