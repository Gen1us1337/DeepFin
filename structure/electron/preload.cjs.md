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

