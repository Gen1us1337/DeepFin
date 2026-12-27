# tests/core.test.mjs

## 职责 / 覆盖范围
`src/core/` 基础模块的单元测试（12 个用例）：`errors`、`atomic`、`lock`、`zip`、`multipart`、`jsonUtil`、`router`、`http`（`resolveStaticPath`/`parseBool`/`parseIntParam`）、`logger`、`ids`、`events`、`tasks`。

## 用例与断言
- AppError → `toJSON` / `toErrorResponse`（未知异常隐藏为 `INTERNAL_ERROR`）。
- atomic：写/读 JSON 往返、缺失 fallback、损坏抛 `DATA_CORRUPT`、无 `.tmp` 残留、删除/存在。
- KeyedLock：同 key 串行（a2-start 必在 a1-end 之后）、不同 key 并行、异常后锁可复用。
- zip：`createZip`/`readZipEntries` 往返、UTF-8 文件名、CRC、坏数据/过小 → `ZipError`。
- multipart：字段 + 二进制文件解析、缺 boundary → `BAD_REQUEST`。
- jsonUtil：围栏/前后说明文字解析、平衡片段提取、空/非 JSON → `MODEL_BAD_RESPONSE`。
- Router：参数解码、通配、405 allowed 列表、404 null。
- resolveStaticPath：`..`、编码穿越、反斜杠穿越、盘符、NUL、坏编码均拒绝；`parseIntParam` 越界。
- logger：`maskSecret`、`redactSecrets`、`createLogger` 脱敏输出、`newId`/`randomToken`。
- EventHub：无订阅者 `publish` 返回信封；TaskManager：任务执行/进度/完成、失败错误归一化、`data/tasks` 持久化、重启后运行中任务变 `interrupted`。

## 调用方式 / 依赖
`node --test tests/core.test.mjs`（或 `npm test`）；依赖 `node:test`、`node:assert/strict`、`node:fs/promises`、`node:path` 及 `./helpers.mjs`（`makeTempDir`；加载即关闭 fsync）。部分模块直接 import 自 `../src/core/`。

## 数据流 / 断言依据
每个用例在 `tests/.tmp/` 下建临时目录/临时文件，结束 `fsp.rm` 清理；TaskManager 用例用临时 `tasksDir` 与 `EventHub({heartbeatMs:60000})` 并在 finally 关闭 hub。关键断言：任务终态/错误码、事件信封字段、路径穿越拒绝。

## 示例
```powershell
node --test --test-concurrency=1 tests/core.test.mjs
```

## 限制 / 备注
EventHub 的真实 SSE 连接在 `tests/api.test.mjs` 中测试；本文件仅测试无订阅者的信封；不连外网。
