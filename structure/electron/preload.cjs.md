# electron/preload.cjs

## 职责
最小 preload 脚本（`contextIsolation: true` + `sandbox: true`）：仅通过 `contextBridge` 向页面暴露只读的 `window.deepfinDesktop` 运行标志，不暴露 `ipcRenderer`、`require`、`process` 或任何 Node API。

## 导出与签名
无导出；执行 `contextBridge.exposeInMainWorld('deepfinDesktop', Object.freeze({ isDesktop: true, platform: process.platform, electron: process.versions.electron }))`。

## 调用方式 / 参数 / 返回
由 `electron/main.cjs` 的 `BrowserWindow.webPreferences.preload` 在页面加载前执行。页面可读取 `window.deepfinDesktop?.isDesktop === true`（桌面自测用来确认 preload 生效）；浏览器模式下该对象为 `undefined`，前端不依赖它运行。自测还验证 `typeof window.require === 'undefined'` 且 `typeof window.process === 'undefined'`。

## 依赖
`electron` 的 `contextBridge`；无其它依赖。

## 数据流
主进程 → preload 沙箱 → `window.deepfinDesktop` 只读对象。无 IPC 通道、无数据回传。

## 示例
```js
if (window.deepfinDesktop?.isDesktop) console.log('运行在知鱼 DeepFin 桌面版');
```

## 限制 / 备注
- 不提供文件系统/系统 API；页面所有数据仍走本机 HTTP API，保持与浏览器版一致的安全边界。
- 若后续需要原生能力（保存对话框等）应新增白名单 IPC 并同步更新本文件与文档；本里程碑无此需求。

## v0.2.0 阶段 1 增补
### 职责/签名增补
- 仍仅暴露 `window.deepfinDesktop`（contextIsolation+sandbox），新增最小窗口控制与主题通知：
  - `minimize()` → ipcRenderer.send('window:minimize')
  - `toggleMaximize()` → 'window:toggle-maximize'
  - `close()` → 'window:close'
  - `onWindowState(cb) -> unsubscribe`：订阅 'window:state'，回调 `{maximized:boolean}`
  - `notifyTheme({preference,theme})` → 'theme:changed'（仅同步主进程 nativeTheme）
- preload 首帧/ DOMContentLoaded 给 `document.documentElement` 加 `has-desktop-shell`（透明背景尽早生效），不依赖页面脚本。
### 调用/返回
- 前端 `public/js/app.js` 的 `initDesktopShell()` 调用；返回类型均为 void 或取消订阅函数；不暴露 Node/任意 ipcRenderer。
### 限制
- 仅接受受控频道；payload 只保留 preference/theme 字段；主题/窗口控制仅作用于发起请求的窗口。



## v0.4.2 增补（关闭提示框受控频道）
- `deepfinDesktop` 新增两个受控方法（仍 contextIsolation+sandbox，不暴露 ipcRenderer）：
  - `onCloseRequest(cb) -> unsubscribe`：订阅主进程 `close:request`，回调收到关闭提示 payload；非函数返回空函数。
  - `respondClose(payload)`：仅接受 `choice ∈ ['minimize','close','cancel']`（其他忽略），以 `ipcRenderer.send('close:respond', { choice, confirm: payload?.confirm === true })` 回传。
  - `onCloseDismiss(cb) -> unsubscribe`：订阅主进程 `close:dismiss`（原生回退对话框完成最小化/取消后，通知渲染层收起残留的关闭提示框）。
- 调用方：`public/js/closeDialog.js`（由 `app.js` 的 `initDesktopShell()` 初始化）。


## v0.4.2 合并收尾增补（保存桥 saveFile）
- deepfinDesktop.saveFile(payload) -> Promise：仅接受 data 为 ArrayBuffer 或 TypedArray（否则返回 {saved:false,error:'文件内容无效'}）；filters 仅保留 {name, extensions[]}；以 ipcRenderer.invoke('file:save', {suggestedName, filters, data}) 交给主进程。仍不暴露 ipcRenderer/fs；渲染层无法指定任意保存路径（DEEPFIN_SAVE_DIR 仅来自主进程环境变量）。

## v0.5.0 增补（关闭提示框 ack 白名单）
- 新增 `deepfinDesktop.ackCloseRequest(payload)`：仅取 `requestId` 字符串（截断 120 字）→ `ipcRenderer.send('close:ack', { requestId })`。
- `onCloseDismiss(cb)` 回调改为传入主进程 payload（`{requestId}`）；其余白名单 IPC 不变。

