# public/js/closeDialog.js

## 职责
桌面壳关闭提示框渲染层（v0.4.2，仅 Electron）：订阅主进程 `close:request`，用与现有 modal 一致的样式在应用内展示「关闭 / 最小化到任务栏 / 取消」；有进行中任务时列出任务名/书名/进度；用户选择「关闭应用」后由主进程再发 `confirm` 阶段，显示「仍要关闭 / 最小化到任务栏 / 取消」二次确认。独立于 `ui.js` 的单模态栈（不替换用户已打开的导入/编辑弹窗）。

## 导出与签名
- `initCloseDialog() -> void`：仅当 `window.deepfinDesktop.onCloseRequest` 存在时订阅；幂等（`window.__deepfinCloseDialogInit`）。
- 内部：`ensureRoot()`（`#closeDialogRoot`）、`teardown()`、`setBusy(on)`、`respond(choice)`（调用 `window.deepfinDesktop.respondClose({choice})`；minimize/cancel 立即关闭 UI；close 短暂禁用防连点，等待主进程关窗或下发 confirm）、`tasksHtml(payload)`、`render(payload)`。

## 调用方式 / 参数 / 返回
由 `public/js/app.js` 的 `initDesktopShell()` 调用；主进程 payload 来自 `buildClosePrompt`：`{stage,count,tasks,hiddenCount,title,message,description,buttons:[{id,label,tone}],defaultChoice,cancelChoice}`。按钮带 `data-close-choice="minimize|close|cancel"`；弹窗根为 `.cd-overlay > .cd-box[role=alertdialog][aria-modal=true]`。

## 依赖
`./ui.js` 的 `esc`；`window.deepfinDesktop.onCloseRequest / respondClose`（preload 白名单 IPC）。浏览器模式无 `deepfinDesktop` 时不初始化。

## 数据流
主进程拦截窗口关闭 → `close:request` → `render` 生成弹窗 → 点击/Esc/遮罩 → `respond` → `respondClose` → 主进程 `nextCloseAction` → minimize / 关窗 / 再发 confirm。Esc 与遮罩点击等同「取消」；默认聚焦「最小化到任务栏」；Tab 焦点限制在按钮内。

## 示例
```js
import { initCloseDialog } from './closeDialog.js';
if (window.deepfinDesktop?.isDesktop) initCloseDialog();
```

## 限制 / 备注
仅桌面壳可用；`#closeDialogRoot` 样式在 `public/styles.app.css` v0.4.2 段（`.cd-*`），z-index 400 高于普通 modal。主进程 1.5s 未收到应答会回退原生 `dialog.showMessageBox`，本模块不处理回退。

## v0.5.0 增补（显示后立即 ack、按 requestId 收起）
- `render(payload)` 保存 `data.requestId`；在插入 `#closeDialogRoot`、绑定按钮/Esc/聚焦默认「最小化到任务栏」之后立即调用 `window.deepfinDesktop?.ackCloseRequest?.({ requestId: data.requestId })`（主进程据此取消 1.5s 原生回退，避免双弹）。
- `onCloseDismiss(payload)`：仅当 `!payload.requestId || !current.requestId || payload.requestId === current.requestId` 时 `teardown()`，避免上一轮迟到 dismiss 误关新提示框。
- 按钮/活跃任务列表/二次确认/焦点圈定逻辑不变。

