# tests/ui/desktop-dev.mjs

## 职责
开发模式 Electron 窗口实测脚本（v0.2.0 阶段 1；不依赖打包 exe）：真实启动 `node_modules/electron` 加载项目，验证无边框透明圆角窗口、自绘标题栏三按钮/拖拽区/双击最大化、最大化去圆角与还原、主题自动保存与重启持久化（换 userData/端口/清空 localStorage），并输出 6 张透明圆角窗口截图。结果写 `tests/smoke/last-desktop-dev-result.json`（gitignore）。

## 运行方式
```powershell
node tests/ui/desktop-dev.mjs
```
- 需先 `npm install`（Electron 在 devDependencies）；本机 Windows 需清 `ELECTRON_RUN_AS_NODE`（脚本内删除）。
- 脚本用 `createRequire` 解析 Electron 路径，创建临时 `tests/.tmp/dev-electron-*/{data,userdata-1,userdata-2}`，随机空闲端口，`DEEPFIN_DISABLE_UPDATE_CHECK=1`、`DEEPFIN_NO_ERROR_DIALOG=1`、`DEEPFIN_NO_SANDBOX=1`，不触碰真实数据目录。
- 本机 Windows 加 CLI 开关 `--no-sandbox --disable-gpu`（否则 Electron 在窗口前崩溃 0x80000003）。

## 步骤与断言（7 步）
1. 启动窗口 + 页面就绪：`window.deepfinDesktop` 方法齐全且不泄露 require/process；`body.desktop-shell`/`html.has-desktop-shell`；`#titlebar` fixed/flex + 3 个 `.tb-btn`（minimize/maximize/close）；`body` 背景透明；`.app` 底部圆角 12px；主题 light。
2. 准备数据：`POST /demo/seed`（示例书）+ `POST /projects`（测试作品）。
3. 标题栏控制：点击最大化 → `body.is-maximized`、圆角 0、按钮标签「还原」；还原 → 12px/「最大化」；对 `.tb-brand` 派发 dblclick → 最大化/还原切换。
4. 亮色截图：`docs/screenshots/desktop-window-light-{library,studio,settings}.png`（reload 书库含示例书；透明截图使用 `Emulation.setDefaultBackgroundColorOverride` alpha 0）；无 JS/CSP 报错。
5. 设置页点暗色外观卡：dataset/localStorage dark、服务端 `settings.theme=dark`；暗色截图 `desktop-window-dark-*` 3 张；无报错。
6. 自绘关闭按钮 → 进程退出、端口释放。
7. 第二次启动（全新 userData + 新端口 + 同 data 目录）：服务端 theme=dark 恢复 dataset.theme=dark 并写回 localStorage；窗口/标题栏/圆角正常；再次自绘关闭退出释放端口。

## 依赖
`node:child_process`、`node:fs/promises`、`node:fs`、`node:path`、`node:url`、`node:module`、`./cdp.mjs`（`CdpPage`/`waitFor`/`freePort`/`sleep`）、`electron`（devDependency）。截图写入 `docs/screenshots/`；结果写 gitignore 文件。

## 数据流
spawn Electron（root + remote-debugging-port）→ 轮询 CDP `/json/list` 找到 `http://127.0.0.1:<port>/` 页面 → CDP `Runtime.evaluate` 点击/断言/截图 → 通过本机 HTTP 调后端 /settings、/projects、/demo/seed → 关闭窗口后轮询进程 exit 与 `/health` 失败 → finally 清理临时目录与失败截图。

## 限制 / 备注
- 仅验证开发模式 Electron，不等同于最终打包 exe 验收；最终阶段需打包并用 `tests/ui/desktop-smoke.mjs`（更新后）复测。
- 依赖本机有可用桌面会话/窗口；在无显示/最小化服务会话可能失败。
- 截图为页面透明截图（角 alpha=0），不含 Windows 桌面合成阴影。
- 不调用任何模型接口；只读取 `.env.local` 用于设置页掩码显示（开发模式）。
