# electron/main.cjs

## 职责
Electron 桌面外壳主进程（CommonJS）：单实例锁、在同一进程内启动既有后端（动态 `import()` `src/app.js`，只监听 `127.0.0.1`，优先 8787/设置端口，被占用时改用空闲端口）、创建 1440×900 独立桌面窗口加载本机 URL、限制外部导航/新窗口（仅 http/https 交给系统浏览器）、最小 preload、优雅退出并释放端口、可写数据/userData 目录解析、启动诊断日志与错误处理。

## 可写目录策略（重要）
| 运行形态 | userData（Chromium 锁/缓存） | 数据目录 `dataDir` |
|---|---|---|
| 便携版（`PORTABLE_EXECUTABLE_DIR` 由 electron-builder 注入） | `<exe 所在目录>\.deepfin-runtime` | `<exe 所在目录>\data` |
| 安装版（NSIS） | `%APPDATA%\DeepFin` | `%APPDATA%\DeepFin\data` |
| 开发模式 `npm run desktop` | `<项目根>\.deepfin-userdata` | `<项目根>\data` |
| 环境变量 `DEEPFIN_DATA_DIR=<dir>` | `<dir 的父目录>\.deepfin-userdata`（可由 `DEEPFIN_USER_DATA_DIR` 另指定） | `<dir>` |

启动时先 `fs.mkdirSync(userDataDir)` 再 `app.setPath('userData', …)`；`portableMode`、`dataDir`、`userDataDir` 等写入 `<userData>/desktop-runtime.json`（不含密钥）。打包版**不读取** `.env.local`（文件也不打包）；开发模式读取项目根 `.env.local`（简单 KEY=VALUE 解析），并把 `DEEPFIN_DISABLE_UPDATE_CHECK`、`DEEPFIN_UPDATE_RELEASES_URL`、`DEEPFIN_LOG_LEVEL`、`PORT` 透传给后端 env 层。

## 导出与签名
无导出（Electron `main` 入口：`package.json` 的 `"main": "electron/main.cjs"`）。内部函数：
- `logStartup(message)`：追加写入 `<userData>/desktop-startup.log`（开发模式同时输出 stderr）。
- `readDevEnv(projectRoot)` / `resolveBackendRoots()`：开发读 `.env.local`；打包版优先使用 `app.asar.unpacked`（若存在 `src/app.js`）作为 rootDir（`asarUnpack` 已解包 src/public/examples/package.json），否则用 appRoot。
- `startBackend()`：`createApp({rootDir, dataDir, publicDir, env})` → `backend.start({host:'127.0.0.1'})`；`EADDRINUSE` → `backend.start({port:0, host:'127.0.0.1'})`；写 `desktop-runtime.json`。
- `isLocalUrl(raw)`：仅 `http://127.0.0.1` / `localhost` 且端口等于后端端口视为应用内 URL。
- `openExternalSafe(raw)`：仅 http/https → `shell.openExternal`。
- `createWindow()`：`BrowserWindow({width:1440,height:900,minWidth:1100,minHeight:720,show:false,autoHideMenuBar:true,backgroundColor:'#F6F8FB',title:'知鱼 DeepFin',icon:build/icon.ico, webPreferences:{contextIsolation:true,nodeIntegration:false,sandbox:true,spellcheck:false,webSecurity:true,preload:electron/preload.cjs}})`；`Menu.setApplicationMenu(null)`；`ready-to-show` 显示；`setWindowOpenHandler` 拒绝新窗口并仅把外部 http/https 交给系统浏览器；`will-navigate`/`will-redirect` 拦截非本机 URL；`did-fail-load` 记录错误（忽略 -3）。加载 `backendInfo.url`。
- `app.whenReady()`：设置权限处理（仅允许 `clipboard-sanitized-write`，其余拒绝）→ 启动后端 → 创建窗口；失败时写日志/`desktop-error.log`、弹 `dialog.showErrorBox`（`DEEPFIN_NO_ERROR_DIALOG=1` 可跳过）并退出。
- 退出：`window-all-closed → app.quit()`；`before-quit` 只拦截一次，`Promise.race([backend.close(), 2.5s])` 后再次 `app.quit()`，确保 HTTP 监听与 SSE 连接关闭、端口释放。
- 沙箱兼容：`app.commandLine.appendSwitch('no-sandbox')` 仅作为辅助（真正需要时由启动器在 OS 命令行/环境层处理，见 `scripts/build-launcher.mjs.md`）；`uncaughtException`/`unhandledRejection` 写入 `desktop-error.log`。

## 调用方式 / 参数 / 返回
由 Electron 启动：`electron .`（开发，`npm run desktop` 包装清除 `ELECTRON_RUN_AS_NODE`）或打包后的 `dist/知鱼 DeepFin.exe` / `dist/DeepFin-0.1.0-portable.exe` / 安装后的 `知鱼 DeepFin.exe`。支持 Chromium 参数（如 `--remote-debugging-port=9222` 供自测）。环境变量：`DEEPFIN_DATA_DIR`、`DEEPFIN_USER_DATA_DIR`、`DEEPFIN_NO_ERROR_DIALOG=1`、`DEEPFIN_DISABLE_UPDATE_CHECK=1`、`DEEPFIN_NO_SANDBOX=1`（强制关闭沙箱）、`DEEPFIN_FORCE_SANDBOX=1`。

## 依赖
`electron`（app/BrowserWindow/shell/Menu/dialog/session）、Node `path/fs/fs/promises/os/url`、后端 `src/app.js` 的 `createApp`（ESM 动态 import）。不依赖 Electron 以外的 npm 生产依赖；不打包 `node_modules` 运行时依赖。

## 数据流
启动 → 解析目录并设 userData → 单实例锁 → `whenReady` → `createApp`（读 settings/初始化存储/调度更新检查）→ `start` 选端口 → 写 `desktop-runtime.json` → `createWindow` 加载 `http://127.0.0.1:<port>/` → 页面与浏览器模式完全一致（同源 `/api/v1`、SSE、Token）→ 关闭窗口 → `before-quit` 关闭后端（SSE、HTTP、任务持久化）→ 退出释放端口。窗口内所有界面由 `public/` 的 HTML/CSS/JS 代码渲染，不使用设计稿图片。

## 示例
```text
# 开发（等价 npm run desktop）
node scripts/run-desktop.mjs --remote-debugging-port=9222
# 打包后真实启动自测（默认取 dist/知鱼 DeepFin.exe 启动器）
node tests/ui/desktop-smoke.mjs
```
`desktop-runtime.json` 示例：
```json
{"url":"http://127.0.0.1:8787","port":8787,"dataDir":"E:\\idea project\\dsh\\DeepFin\\dist\\data","packaged":true,"portableMode":true,"portableDir":"E:\\idea project\\dsh\\DeepFin\\dist","userDataDir":"E:\\idea project\\dsh\\DeepFin\\dist\\.deepfin-runtime","pid":1234,"startedAt":"…"}
```

## 限制 / 备注
- 本里程碑 `#/work/<id>` 仍为占位页（创作台里程碑 4）；窗口不做系统托盘/自动更新下载（更新只检查）。
- 开发模式与便携版路径解析规则不同（见上表）；`docs/DESKTOP.md` 为准。
- 旧版 Windows 内核（build < 19041，如本机 Windows Server 2019 17763）Chromium 沙箱在部分宿主上启动即崩溃：由启动器 `dist/知鱼 DeepFin.exe` 对旧内核子进程设置 `ELECTRON_DISABLE_SANDBOX=1` 并追加 `--no-sandbox`（现代 Windows 保持沙箱开启）；`start.bat` 优先调用该启动器。直接双击 `DeepFin-*-portable.exe` 在这些旧内核上可能失败（见 `docs/DESKTOP.md` 已知限制）。
- 单实例锁：第二次启动会聚焦已有窗口；`userData` 位于只读目录会导致锁失败，因此所有默认路径都指向可写位置。
- 打包版不读取 `.env.local`；模型密钥在打包版中由用户在设置页填写并保存到数据目录 `settings.json`（或由 `DEEPFIN_DATA_DIR` 等环境透传的配置决定）。

## v0.2.0 阶段 1 增补
### 职责增补
- 无边框透明圆角窗口与主题同步：`BrowserWindow({frame:false, transparent:true, backgroundColor:'#00000000', roundedCorners:true, thickFrame:true, hasShadow:true})`；启动后端后读取 `settings.theme` 写入 `backendInfo.themePreference`（并落盘 runtime json），设置 `nativeTheme.themeSource`。
- 最小 IPC：`window:minimize`、`window:toggle-maximize`（最大化/还原）、`window:close`（关闭 → 正常 before-quit 关闭后端）、`theme:changed`（仅同步 nativeTheme 与 themePreference）；`maximize/unmaximize/restore` 与 `did-finish-load` 时向渲染进程发送 `window:state {maximized}`。
### 签名/调用
- `ipcMain.on(channel, (event, payload) => ...)`，窗口通过 `BrowserWindow.fromWebContents(event.sender)` 定位；渲染端调用见 `electron/preload.cjs`。
### 依赖/数据流
- 原有单实例锁、端口避让、退出关闭后端、外链系统浏览器、禁止导航/新窗口不变；主题偏好来自后端 SettingsStore → main → nativeTheme/renderer；渲染层切换主题 → `theme:changed` → nativeTheme。
### 备注
- 开发模式（Electron 33）在本机 Windows Server 2019 启动需 CLI `--no-sandbox --disable-gpu`（见 docs/DESKTOP.md §11）；透明窗口背景由渲染层 CSS 变量绘制，backgroundColor 保持透明以保留圆角。



## v0.4.2 增补（默认窗口 1100×720 + 关闭提示框）
- 依赖新增 `screen` 与 `./closeFlow.cjs`（`collectActiveTasks / buildClosePrompt / nextCloseAction / fitWindowBounds`）。
- 默认窗口：`DEFAULT_WINDOW={width:1100,height:720,minWidth:1100,minHeight:720}`；`createWindow()` 读取 `screen.getPrimaryDisplay().workArea`（回退 workAreaSize），`fitWindowBounds` 夹取并居中后传入 `x/y/width/height/minWidth/minHeight`。**不读取、不持久化窗口 bounds**（`desktop-runtime.json` 仅记录 url/port/dataDir 等运行信息）。
- 关闭拦截：`mainWindow.on('close', e => { if (allowClose) return; e.preventDefault(); requestClose(mainWindow); })`；标题栏 `window:close` 仍调用 `win.close()`，与 Alt+F4/系统关闭/渲染层 `window.close()` 走同一拦截路径。
- 状态：`allowClose`、`closePending={win,stage:'prompt'|'confirm',tasks,mode:'renderer'|'native',timer}`、`CLOSE_RENDERER_TIMEOUT_MS=1500`。`requestClose` 防重复（弹窗打开期间再点 × 不叠加），恢复并聚焦窗口；`activeTasksSnapshot()` 调 `backend?.services?.tasks?.list?.({limit:200})` → `collectActiveTasks`（queued/running 全任务类型）。
- 渲染层：`webContents.send('close:request', buildClosePrompt(...))`；`ipcMain.on('close:respond')` 校验来源窗口与 mode，`nextCloseAction` 分支：minimize → `win.minimize()`；cancel → 清除；confirm → 以 stage='confirm' 重发并重置 1.5s 定时器；close → `approveAndClose(win)`（`allowClose=true` 后 `win.close()`，经 window-all-closed → app.quit → before-quit 优雅关闭后端）。
- 回退：渲染层 1.5s 未应答 / webContents 销毁或崩溃 → `runNativeCloseFlow` 用 `dialog.showMessageBox`（进程内循环 prompt → confirm），按钮/默认项/取消项由 `buildClosePrompt` 生成，文案列出任务名与状态；原生流程最小化/取消后调用 `dismissRendererCloseDialog` 发 `close:dismiss` 让渲染层收起残留弹窗（preload 另有 `onCloseDismiss`）。
- `before-quit` 首次进入时设置 `allowClose=true` 并清除待处理提示，避免递归；启动失败路径的 `app.quit()` 无窗口、不受影响。`closed` 时清理 `closePending` 并置 `mainWindow=null`。
- 单测：`tests/close-flow.test.mjs`（纯逻辑 + 接线静态断言）；桌面实测：`tests/ui/desktop-smoke.mjs`（默认 1100×720、× → 弹窗、取消留下、最小化到任务栏后进程/后端仍在、关闭应用退出码 0 与端口释放）。


## v0.4.2 合并收尾增补（原生保存 IPC file:save）
- 引入 ./saveFlow.cjs（sanitizeFileName / sanitizeFilters / toBuffer / pickDefaultDir / writeExportFile）；新增 ipcMain.handle('file:save', ...)：仅接受主窗口 webContents 的请求；payload 仅取 suggestedName/filters/data；toBuffer 校验 ArrayBuffer/TypedArray 与 200MB 上限。
- 目标路径：若环境变量 DEEPFIN_SAVE_DIR 非空（仅自动化/自测钩子，跳过原生对话框）→ path.resolve(testDir)/suggestedName；否则 pickDefaultDir({candidates:[app.getPath('desktop'), downloads, documents], exportsDir: path.join(dataDir,'exports')}) 选真实可写默认目录 → dialog.showSaveDialog(win,{title:'保存文件',defaultPath,filters})；取消返回 {saved:false,canceled:true}。
- 写入：writeExportFile(targetPath, buffer, {exportsDir})；权限/只读/同名文件夹错误自动回退 <dataDir>/exports（重名加 (2) 等），返回 {saved:true,path,fallback,originalPath}；其它 IO 错误/回退仍失败返回 {saved:false,error:中文}；异常不吞，logStartup 记录 [save] saved|fallback|error（仅路径/字节数，不含内容/密钥）。
- 单测 tests/save-flow.test.mjs；桌面冒烟用 DEEPFIN_SAVE_DIR 验证正常落盘与只读目标回退。

## v0.5.0 增补（关闭提示框 ack 与单框保证）
- `closePending` 新增 `requestId`（`close_<ts>_<seq>`）与 `acked`；`closeGate = new CloseGate({timeoutMs:1500, onFallback})`：超时回调置 mode=native、写启动日志 `[close] renderer ack timeout; native fallback requestId=…` 后调用 `runNativeCloseFlow`。
- `sendCloseRequestToRenderer(pending)`：payload 追加 `requestId`；`closeGate.begin(pending.requestId)`；webContents 异常时立刻走 native 回退；不再用裸 setTimeout/pending.timer。
- 新增 `ipcMain.on('close:ack', (event, payload))`（仅主窗口，requestId 截断）：`cancel-timer` → 标 acked 并记日志 `[close] renderer ack received; fallback timer canceled requestId=…`；`dismiss-renderer` → `dismissRendererCloseDialog(win, requestId)` 并记 `[close] late ack requestId=…; renderer close dialog dismissed`。
- `dismissRendererCloseDialog(win, requestId)` 发 `close:dismiss {requestId}`；`runNativeCloseFlow` 的 minimize/cancel 分支带 requestId；`clearClosePending()` 调 `closeGate.finish()`；`requestClose` 在已有 closePending 时直接 return（不叠框/不重开计时）；confirm 阶段重发会 `closeGate.begin` 重置回退。
- 其余窗口/保存/后端逻辑不变；日志只记 requestId/阶段，不含文件内容或密钥。

