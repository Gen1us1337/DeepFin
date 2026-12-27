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
