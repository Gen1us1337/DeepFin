# tests/ui/cdp.mjs

## 职责
零依赖 Chrome DevTools Protocol（CDP）驱动库，供 `tests/ui/real-ui.mjs`（无头 Edge）与 `tests/ui/desktop-smoke.mjs`（Electron 窗口）共用：启动/连接浏览器页面、等待条件、执行页面表达式、文件上传、截图、事件/错误采集；并暴露 `waitFor`、`freePort`、`sleep`、`findBrowserExe` 等工具。

## 导出与签名
- `sleep(ms): Promise<void>`。
- `freePort(): Promise<number>`：`net.createServer().listen(0,'127.0.0.1')` 取空闲端口后关闭。
- `waitFor(fn, {timeoutMs=10000, intervalMs=120, label='condition'}): Promise<any>`：轮询 `fn()` 直到真值，超时抛带 label 与最后错误的 Error。
- `class CdpPage`：构造 `new CdpPage(wsUrl)`；
  - `connect(): Promise<this>`：WebSocket 连接（Node ≥22 全局 WebSocket）→ `Page/Runtime/Log/DOM.enable`；监听 `Runtime.exceptionThrown` → `jsErrors[]`、`Runtime.consoleAPICalled(type=error)` 与 `Log.entryAdded(level=error)` → `consoleErrors[]`、安全/CSP 日志 → `cspViolations[]`。
  - `send(method, params={}): Promise<any>`：CDP 命令（id 配对，错误转 reject）。
  - `waitEvent(method, {timeoutMs=10000, predicate}): Promise<params>`。
  - `evaluate(expression, {awaitPromise=true}): Promise<any>`：`Runtime.evaluate`（returnByValue，userGesture）；页面异常抛出 `页面脚本异常：…`。
  - `waitForExpression(expression, {timeoutMs=12000, label}): Promise<true>`：轮询 `Boolean(expression)`。
  - `goto(url, {waitUntil='load', settleMs=120})`、`reload()`。
  - `setViewport(width=1440, height=900)`：`Emulation.setDeviceMetricsOverride`（DPR=1，mobile=false）。
  - `screenshot(filePath): Promise<filePath>`：`Page.captureScreenshot {format:'png', fromSurface:true, captureBeyondViewport:false}` → 写文件。
  - `setFileInput(selector, files)`：`DOM.getDocument` → `DOM.querySelector` → `DOM.setFileInputFiles`（真实文件路径数组）。
  - `close()`：关闭 WebSocket。
- `launchHeadless({exePath, width=1440, height=900, userDataDir, extraArgs=[]})`：`spawn(exePath, ['--headless=new','--disable-gpu','--hide-scrollbars','--mute-audio','--remote-debugging-port=<port>','--user-data-dir=<profile>','--window-size=…','--force-device-scale-factor=1','--no-first-run','--no-default-browser-check','--disable-extensions', …extraArgs,'about:blank'])`；轮询 `/json/list` 找 `type==='page'` 的 `webSocketDebuggerUrl` → `CdpPage.connect()` → `setViewport`；返回 `{page, port, process, profileDir, close({removeProfile=true})}`（`close` 关闭 WS、kill 进程、等退出、清理临时 profile）。
- `findBrowserExe(): Promise<string>`：依次检查 `DEEPFIN_BROWSER_EXE`、`C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`、`C:/Program Files/Microsoft/Edge/Application/msedge.exe`、Chrome 常见路径（`fs.access`）。

## 调用方式 / 参数 / 返回
```js
import { launchHeadless, findBrowserExe, waitFor } from './cdp.mjs';
const browser = await launchHeadless({ exePath: await findBrowserExe() });
await browser.page.goto('http://127.0.0.1:8787/#/library');
await browser.page.setFileInput('#importFile', ['E:/…/file.txt']);
await browser.page.screenshot('docs/screenshots/x.png');
await browser.close();
```

## 依赖
Node 内置 `child_process`、`fs/promises`、`path`、`net`；全局 `fetch`/`WebSocket`（Node ≥22；本机 Node 26 验证）。不依赖 Playwright/Puppeteer；不访问外网（仅本机回环调试端口）。

## 数据流
启动浏览器/连接调试端口 → 下发 CDP 命令 → 收集页面异常/控制台/CSP 日志 → 测试断言与截图落盘。`Console`/`Log` 错误不包含网络 4xx 资源失败的过滤由调用方处理（如 favicon）。

## 示例
```js
const ok = await page.evaluate(`document.querySelector('.library-page .stat-row') !== null`);
await page.waitForExpression(`!document.querySelector('#overlayRoot .overlay')`, { label: '模态框关闭' });
```

## 限制 / 备注
- 只支持页面级命令（不封装浏览器级 Target/下载）；无网络拦截（更新检查通过后端 `fetchImpl` 在 Node 侧 mock）。
- `evaluate` 的表达式共享同一全局词法作用域：多次执行含顶层 `const/let` 的脚本会报重复声明，需用 IIFE 包裹（`tests/ui/real-ui.mjs` 已这样处理）。
- 截图固定 1440×900 视口、DPR 1；`setFileInput` 后在 Chromium 中基本会自动触发 `change`，自测脚本另外补发一次 `change` 以兼容不同版本（重复触发被前端 busy 状态/input 清空忽略）。

## v0.3.1 增补
- `setFileInput(selector, files)` 在 `DOM.getDocument`/`DOM.querySelector`/`DOM.setFileInputFiles` 因弹窗异步重绘导致 nodeId 失效时自动短暂重试（最多 4 次，间隔 160ms），解决“Could not find node with given id”偶发；行为不变。
