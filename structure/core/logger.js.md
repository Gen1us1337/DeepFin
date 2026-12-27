# src/core/logger.js

## 职责
轻量结构化日志（默认输出到 stderr，不写入 `data/`）与密钥脱敏：日志中出现已注册密钥时替换为 `***`；提供密钥掩码展示（`maskSecret`）与独立脱敏函数（`redactSecrets`）。

## 导出与签名
- `export function createLogger({ level = 'info', name = 'deepfin', stream = process.stderr, secrets = [] } = {}) -> Logger`
  - 级别：`debug(10) info(20) warn(30) error(40) silent(100)`，阈值默认 info。
  - Logger 方法：`debug/info/warn/error(message, meta?)`（输出 `[ISO] LEVEL name message meta`，全部经 `redact`）；`child(scope) -> Logger`（name 追加 `:scope`，共享脱敏集合的快照/扩展）；`addSecret(value)`（长度 ≥6 的值加入脱敏集合）；`redact(input) -> string`（字符串原样、对象 JSON.stringify）；属性 `level`。
- `export function redactSecrets(text, secrets = []) -> string` — 把 `text` 中出现的（长度≥6 的）密钥替换为 `***`。
- `export function maskSecret(value) -> string` — 空 → `''`；长度 ≤8 → `'****'`；否则 `${前3}****${后4}`（如 `sk-****3456`）。

## 调用方式 / 参数 / 返回
```js
const logger = createLogger({ level: 'info', name: 'deepfin' });
logger.addSecret('sk-…');                // 不要打印或记录密钥本身
logger.info('调用模型', { model: 'deepseek-flash' });  // 输出中的密钥会被替换为 ***
```
`stream` 可注入 `{ write(line) }` 用于测试。`logger.child(scope)` 给插件/子系统用（`plugins/context.js` 用 `logger.child('plugin:<id>')`）。

## 依赖
无内部/外部依赖（只用 `process.stderr`、`Date`）。被 `app.js` 创建；`SettingsStore` 在初始化/更新时把生效密钥通过 `addSecret` 注册；`plugins/context.js`、`taste/analyzer.js`、`tasks.js` 等打日志。

## 数据流
日志调用 → 级别过滤 → 拼接行（message + meta 序列化）→ `redact` 替换密码样式密钥 → `stream.write`。脱敏集合只进不出，不持久化。

## 示例
```js
let out = '';
const log = createLogger({ stream: { write: (s) => { out += s; } }, secrets: ['super-secret-value'] });
log.info('key super-secret-value');   // out 中只含 '***'，不含原值
maskSecret('sk-abcdefghijklmnop');    // 'sk-****mnop'
```

## 限制 / 备注
密钥长度 <6 不纳入（避免误伤）；脱敏按字面量匹配，不能防编码/拼接后的密钥泄漏——所以业务代码仍不得把请求头、环境对象直接打日志。`silent` 级别可通过 `level:'silent'` 使用（测试里使用自定义 silent logger 而非本函数）。
