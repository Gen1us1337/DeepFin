# tests/close-flow.test.mjs

## 职责
v0.4.2 单元测试（`node --test` 自动发现，5 个用例）：验证 `electron/closeFlow.cjs` 的活跃任务收集/文案/按钮/确认分支/窗口夹取居中，以及主进程、preload 的关闭拦截接线。

## 用例
1. 活跃任务收集：只保留 queued/running，排除 completed/cancelled/failed；类型标签、meta.title 回退 bookTitle、进度取整、兼容数组与空值。
2. 关闭提示框：无任务 prompt 文案/按钮/默认项；8 个任务时 `hiddenCount=2`、消息含「还有 8 个任务正在进行」；confirm 阶段标题/按钮（仍要关闭 danger）/说明含「已完成进度会保留」。
3. 选择分支：cancel/minimize/close；无任务 close 直接关闭，有任务 prompt close → confirm，confirm close → close；空/未知 → cancel。
4. 窗口尺寸：1920×1080 工作区居中 (410,180) 1100×720；带偏移工作区居中；1024×700 小屏夹取并收敛 minWidth/minHeight。
5. 接线静态断言：main.cjs 含 close 拦截/preventDefault/requestClose、close:respond/close:request、1500ms 超时、dialog.showMessageBox、allowClose、1100×720 与 fitWindowBounds，不再有 width:1440/height:900；preload.cjs 含受控频道与 choice 白名单；主进程/预加载另有 `close:dismiss` / `onCloseDismiss`（1.5s 原生回退完成最小化/取消后收起残留渲染层弹窗）。

## 调用方式
`npm test`（或 `node --test tests/close-flow.test.mjs`）；零网络/零模型调用。

## 依赖
`node:test`、`node:assert/strict`、`node:module` 的 createRequire → `electron/closeFlow.cjs`；第 5 个用例读取 `electron/main.cjs`、`electron/preload.cjs` 源码。

## 限制 / 备注
只测纯逻辑与源码接线；真实窗口/原生对话框/最小化由 `tests/ui/desktop-smoke.mjs` 的最终 exe 自测覆盖；有活跃任务的二次确认由本单测覆盖（桌面冒烟不造长任务）。

## v0.5.0 增补
- 新增 CloseGate 单元：`begin/ack`（renderer ack→cancel-timer 不再回退；无 ack 到期→native + onFallback；native/无 current 的迟到 ack→dismiss-renderer；requestId 不匹配→ignore；重复 begin 重置计时；finish 清理）；静态接线断言（main 使用 CloseGate/close:ack/dismiss 带 requestId、preload ackCloseRequest、closeDialog 显示后立即 ack 并按 requestId 处理 dismiss）。

