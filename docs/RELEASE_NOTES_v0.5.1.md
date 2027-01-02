# 知鱼 DeepFin v0.5.1 发布说明

> 发布日：2027-01-02 · 版本 **0.5.1** · 本地 commit（不推 GitHub、不建 Release；待用户验收）
> 主题：只做**创作台输入区收紧**（快捷指令 + 本次模型/思考不再挤占对话高度）+ 清理旧打包产物并重新打包 0.5.1

## A. 改了什么

- **范围**：只改创作台（#/work/:id）对话输入区 `.chat-composer`。输入框、发送按钮位置、其它页面与后端接口/数据格式均未动。
- **默认状态**：输入区自上而下变为两行——① 一行工具行：左「快捷指令 ▾」胶囊按钮 + 右「本次模型：默认 · 思考：Auto　仅本次有效」胶囊按钮；② 原输入框 + 「发送」按钮；再加原底部提示行。原来常驻换行的 7 个快捷指令 chip（`.chat-chips`）与独占一行的 override 按钮不再常驻。
- **快捷指令浮层菜单**：点「快捷指令 ▾」→ 向上浮层菜单（`#chatQuickMenu[role="menu"]`）列出全部 7 条：根据大纲写下一章 / 续写一段 / 让{首个角色名}更克制 / 加一个雨夜反转 / 扩写到 800 字 / 改成第一人称 / 润色这一章；点一条仍直接 `sendChat(message)` 自动发送。入口按钮 `aria-expanded / aria-haspopup="true" / aria-controls="chatQuickMenu"`；生成中或无大纲时入口禁用；打开后焦点到首条指令。
- **本次模型 / 思考**：保留原按钮与面板内 `#chatOverrideModel`、`#chatOverrideThink`、`#chatOverrideThinkVal`、`reset-chat-override`；面板 `#chatOverridePanel` 改为向上绝对定位浮层（宽 `min(460px, calc(100vw - 96px))`、最高 `min(320px, 46vh)` 内滚），不占消息区高度。仍仅本次消息有效、发送成功后自动恢复默认、失败保留以便重试；「默认」复位与说明保留；按钮补 `aria-controls`。
- **互斥与关闭**：快捷指令菜单与模型/思考面板互斥；Esc 在无抽屉时关闭已展开浮层并把焦点还给入口（原抽屉 Esc 优先）；再次点入口按钮收起。
- **未做（明确不顺手做）**：模型/思考没有挪到「发送」按钮旁；整体内容宽度收敛未做；其它页面/字号/间距未动。

## B. 改动文件

- 代码：`public/js/pages/work.js`（`st.chatQuickOpen`、`quickMenuHtml()`、`renderChat()` 的 `.chat-tools-row`、`toggle-quick-menu`、Esc 处理、`chatOverrideHtml()` 的 aria/id）、`public/styles.app.css`（文末 v0.5.1 段）。
- 版本/静态测试同步：`package.json`、`package-lock.json`（0.5.1）；`scripts/launcher/DeepFinLauncher.cs`（0.5.1.0）；`public/js/pages/settings.js`（兜底 0.5.1）；`tests/api.test.mjs`（/health）、`tests/projects-api.test.mjs`（currentVersion ×2）→ 0.5.1；`tests/ui/real-ui.mjs` 写章步骤改为先展开快捷菜单再点 quick-chip。
- 文档：`CHANGELOG.md`、`README.md`、`README-user.md`（v0.5.1，锚点不变）、`docs/FRONTEND.md` §22、`docs/DEVELOPMENT.md` §28、`docs/DESKTOP.md` §21、`structure/` 8 份增补 + `structures.md`、`design/UI-整体描述与设计稿提示词.md`（同步 v0.5.1 输入区现状，并首次纳入 git）。

## C. 验证（按用户要求最小化）

- `node --check`：`public/js/pages/work.js`、`public/js/pages/settings.js`、`tests/ui/real-ui.mjs`、`tests/api.test.mjs`、`tests/projects-api.test.mjs` 全部 exit 0。
- 构建：`node scripts/make-icon.mjs` exit 0；`electron-builder 26.18.0 --win nsis portable --x64` exit 0；`csc` 启动器 exit 0。
- **未运行**：`npm test`、E2E、desktop-smoke、截图、真实模型冒烟（用户明确要求本轮不跑）。因此「测试全绿」未在本轮验证；版本断言与 E2E 快捷指令步骤仅做了静态更新。
- 未做新输入区的截图目检；浮层位置/宽度按 CSS 静态检查（1100×720 下宽 460px 浮层可容纳）。

## D. 打包产物（`dist/`）

| 文件 | 字节 | SHA256 | 版本 |
|---|---:|---|---|
| `DeepFin-0.5.1-portable.exe` | 80,583,134 | `5619abd8df48e2ba5966802fb14a992736e23d746fbfed70c06c9e42c21c390a` | File/Product 0.5.1 |
| `DeepFin-Setup-0.5.1.exe` | 87,975,462 | `2aaecae0df3e979e5acd69e68ca9e673f4f614717a9dd957b8a3b2e88268bb0f` | File/Product 0.5.1 |
| `知鱼 DeepFin.exe`（启动器） | 14,336 | `35f9d170d7491a1732f45d0091d51d715bb82677d79d62b26e7fa260b76aff37` | 0.5.1.0 |

- 另生成：`DeepFin-Setup-0.5.1.exe.blockmap`、`latest.yml`、`builder-debug.yml`、`win-unpacked/`（`win-unpacked/知鱼 DeepFin.exe` 188,784,640 B，FileVersion 0.5.1 / ProductVersion 0.5.1.0）。三个 exe 的 dist 副本 SHA256 与构建目录源文件一致。
- 构建命令（本轮实测）：`node node_modules/electron-builder/cli.js --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v051/dist`；启动器 `csc.exe /target:winexe /platform:x64 /optimize+ /win32icon:build\icon.ico /out:...\知鱼 DeepFin.exe scripts\launcher\DeepFinLauncher.cs`；日志 `tests/.tmp/build-v051.log`。

## E. 清理记录

- `dist` 删除成功：`DeepFin-0.4.2-portable.exe`、`DeepFin-0.4.3-portable.exe`、`DeepFin-0.5.0-portable.exe`、`DeepFin-Setup-0.4.2.exe`、`DeepFin-Setup-0.4.3.exe`、`DeepFin-Setup-0.5.0.exe`、旧 `win-unpacked`、旧 `latest.yml`、旧 `builder-debug.yml`；`dist/knowledge` 不存在（无需删除）。
- 保留未动：`dist/data`（1546 个条目）、`dist/.deepfin-runtime`（105 个条目）。
- 新版 `latest.yml`、`builder-debug.yml`、`DeepFin-Setup-0.5.1.exe.blockmap`、`win-unpacked` 由新构建重新生成并复制到 `dist/`。
- `tests/.tmp` 删除成功：`build-v042`、`build-v043`、`build-v050`、`desktop-exe-v021`；其它测试缓存目录未动。清理后 G: 剩余约 6.29 GB。
- 删除/复制前进程检查：无 DeepFin/知鱼/electron 进程；未强杀任何进程，未遇占用失败。

## F. 已知限制

- 本轮未运行单测/E2E/desktop-smoke；测试是否全绿以待后续验收运行结果为准。E2E 中本次只改了快捷指令点击步骤，其它断言未重新验证。
- 未做布局截图目检；极窄窗口下浮层宽度受 `calc(100vw - 96px)` 约束，未做 1100×720 以下的专门适配。
- 便携版 (portable) 与安装包 (Setup) 本轮按任务要求生成；后续迭代若遵循新打包约定（默认只出 win-unpacked 验收），请以用户/Chief 指示为准。
