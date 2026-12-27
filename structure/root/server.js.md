# server.js

## 职责
知鱼 DeepFin 的 CLI/HTTP 入口（`npm start` → `node server.js`）。加载 `.env.local`、解析数据目录、调用 `createApp()` 装配服务、只监听 `127.0.0.1`，打印启动信息（不含密钥），处理端口占用与优雅退出。不包含业务逻辑。

## 导出与签名
无导出（脚本入口）。内部函数 `main()`：
- 读 `.env.local`：`loadEnvFile(path.join(ROOT_DIR, '.env.local'))`（不覆盖已存在环境变量；文件缺失/为空不报错）。
- 数据目录：`process.env.DEEPFIN_DATA_DIR ? path.resolve(...) : <root>/data`。
- `createApp({ rootDir: ROOT_DIR, dataDir, env: process.env })` → `app.start({ host: '127.0.0.1' })`（端口由设置 `server.port` 决定，默认 8787）。
- 退出处理：`EADDRINUSE` 打印端口占用提示并 `process.exitCode = 1`；其它启动错误打印并置 1；`SIGINT`/`SIGTERM` 调 `app.close()` 后 `process.exit(0)`（防重复关闭）。

## 调用方式 / 参数 / 返回
```powershell
node server.js          # 或 npm start / start.bat
$env:PORT = 8790; node server.js      # 临时改端口（环境变量优先于 .env.local？—— 见备注）
```
环境变量：`PORT`（端口，若被写入 `.env.local` 则作为 env 层；命令行已存在的 `PORT` 优先）、`DEEPFIN_DATA_DIR`（数据目录）、`DEEPFIN_LOG_LEVEL`（`debug|info|warn|error`，默认 info）。

## 依赖
- `src/config/env.js`（`loadEnvFile`）
- `src/app.js`（`createApp`）
- Node 内置：`node:path`、`node:url`、`node:process`（隐式）

## 数据流
`.env.local` → `process.env` → `createApp({env: process.env})` 的 env 层 → 与 `data/settings.json` 合并（saved 优先）→ 监听端口 → 控制台输出地址、数据目录、模型是否已配置（不打印密钥）→ 请求进入 `app.handle`。关闭时 `app.close()` 结束 SSE、停止监听并刷新任务写盘。

## 示例
启动输出（示意）：
```
============================================
  知鱼 DeepFin v0.1.0  （本地工作台 · 里程碑 1 后端）
  地址：http://127.0.0.1:8787
  数据目录：…\data
  配置：.env.local 已加载；文本模型 已配置；向量检索 已配置
  对外 API：http://127.0.0.1:8787/api/v1/health  ·  API Token：未启用（仅本机）
============================================
```

## 限制 / 备注
端口优先级：`data/settings.json` 的 `server.port` > `.env.local` 的 `PORT` > 默认 8787（因为 saved 层在 env 层之上）；要临时改端口，可在 `.env.local` 删除/改 `PORT` 或修改 `data/settings.json`。本文件只监听 IPv4 `127.0.0.1`。
