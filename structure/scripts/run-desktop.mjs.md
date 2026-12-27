# scripts/run-desktop.mjs

## 职责
`npm run desktop` 的跨环境包装：解析 `electron` 包的可执行文件路径，清除 `ELECTRON_RUN_AS_NODE` 环境变量后以 `electron <项目根> [额外参数…]` 启动桌面外壳（开发模式）。

## 导出与签名
CLI 脚本（无导出）。流程：`createRequire(import.meta.url)('electron')` 取二进制路径（失败提示先 `npm install` 并退出 1）→ 复制进程环境并 `delete env.ELECTRON_RUN_AS_NODE` → `spawn(electronPath, [ROOT, ...process.argv.slice(2)], {cwd:ROOT, env, stdio:'inherit'})` → 子进程退出时以同码退出（信号则转 kill 自身）；`error` 事件打印并退出 1。

## 调用方式 / 参数 / 返回
`npm.cmd run desktop`（或 `node scripts/run-desktop.mjs [--remote-debugging-port=9222 ...]`）。额外参数原样传给 Electron（如 Chromium 调试开关）。退出码与 Electron 子进程一致。

## 依赖
Node 内置 `child_process`、`path`、`url`、`module`；开发依赖包 `electron`。被 `package.json` 的 `desktop` 脚本调用。

## 数据流
环境 → 清除 `ELECTRON_RUN_AS_NODE` → 启动 Electron → `electron/main.cjs` 接管（开发数据目录 `<项目根>/data`、userData `<项目根>/.deepfin-userdata`）。

## 示例
```text
$ npm.cmd run desktop
$ node scripts/run-desktop.mjs --remote-debugging-port=9222
```

## 限制 / 备注
- 需要先 `npm install` 下载 Electron（本机 npm 11 可能因 allowScripts 跳过 Electron postinstall 或解压异常；若 `node_modules/electron/dist/electron.exe` 缺失，按 `docs/DESKTOP.md` 的安装排障步骤处理）。
- 宿主的 `ELECTRON_RUN_AS_NODE=1` 会导致 `electron` 以普通 Node 运行（`app` 为 undefined）；本脚本与 `start.bat` 均已清除该变量。
- 本脚本只用于开发模式；最终用户应使用打包后的 exe（`dist/知鱼 DeepFin.exe` / 便携版 / 安装包）。
