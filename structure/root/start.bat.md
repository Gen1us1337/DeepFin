# start.bat

## 职责
Windows 一键启动脚本：切到脚本所在目录（项目根）、设置 UTF-8 代码页、打印标题与默认地址 `http://127.0.0.1:8787`、运行 `node server.js`；若服务异常退出（errorlevel 1）打印提示并 `pause`，避免窗口闪退。

## 导出与签名
非代码文件（批处理）。依赖：Windows cmd、`node` 在 PATH 中；读取同目录 `server.js`、`.env.local`（由 server.js 加载）。

## 调用方式 / 参数 / 返回
双击本文件或在终端运行 `.\start.bat`。无参数；端口由 `data/settings.json` / `.env.local` 的 `PORT` / 默认 8787 决定。按 Ctrl+C 优雅退出（server.js 处理 SIGINT）。

## 依赖
`server.js`、`src/app.js` 等；`chcp 65001` 仅影响控制台输出编码，不修改文件。

## 数据流
`start.bat` → `node server.js` → 读取 `.env.local` → `createApp` → 监听 `127.0.0.1:8787`（或配置端口）→ 控制台打印地址 → 浏览器打开占位页。

## 示例
```bat
cd /d "E:\idea project\dsh\DeepFin"
start.bat
```

## 里程碑 3 增补（改为启动桌面版）
- 脚本改为启动 Windows 桌面应用，不再直接运行 `node server.js`（浏览器开发模式仍可手动 `node server.js`，README 保留说明）：
  1) `set "ELECTRON_RUN_AS_NODE="` 清除宿主的 run-as-node 变量（否则 Electron 退化成普通 Node 进程）；
  2) 优先查找 `dist\DeepFin-*-portable.exe` 并 `start "" "<exe>" %*`（启动 electron-builder 便携版；双击入口也可用 `dist\知鱼 DeepFin.exe` 启动器，它在旧版 Windows 内核额外处理 Chromium 沙箱兼容）；
  3) 否则若存在 `node_modules\electron\dist\electron.exe`，以开发模式 `start "" node_modules\electron\dist\electron.exe "." %*`；
  4) 都没有时打印构建/运行提示并 `pause`（退出码 1）。
- 数据目录：便携版为 `<exe 所在目录>\data`；开发模式为项目根 `data/`（见 `docs/DESKTOP.md`）。
