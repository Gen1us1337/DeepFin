# src/core/ids.js

## 职责
生成短小、趋势可读、并发下低碰撞的 ID 与随机令牌。用于书籍（`b_`）、任务（`t_`）、例句（`ex_`）ID 与临时目录/文件名随机段。

## 导出与签名
- `export function newId(prefix = '', bytes = 4) -> string` — 形如 `${prefix}_${ms.toString(36)}_${randomBytes(bytes).hex}`；`prefix` 为空时无前缀段。例：`newId('b', 5)` → `b_my5eplr5_febdd015d6`。
- `export function randomToken(bytes = 32) -> string` — `crypto.randomBytes(bytes).toString('hex')`，默认 64 个十六进制字符；用于随机 token/临时名。

## 调用方式 / 参数 / 返回
```js
import { newId, randomToken } from '../core/ids.js';
const bookId = newId('b', 5);       // 前缀 b + 36 进制时间戳 + 10 位随机十六进制
const staging = `.staging-${randomToken(4)}`;
```
- `prefix`：仅传字母/下划线（会直接拼入 ID 与目录名；`BookStore._dir()` 另有正则白名单 `^[a-zA-Z0-9_-]{3,80}$` 校验 bookId）。
- `bytes`：随机字节数（`newId` 默认 4 → 8 hex；`randomToken` 默认 32）。
- 返回字符串；无异常（极端参数由 `crypto.randomBytes` 抛错）。

## 依赖
Node 内置 `node:crypto`。被 `tasks.js`、`bookStore.js`、`examplesStore.js`、`plugins/loader.js`、`models/image.js` 使用。

## 数据流
无状态纯函数；不读写文件、不访问网络。

## 示例
```js
newId('t', 6);        // t_my5f1u87_47c46d9ead3e
randomToken(8).length // 16
```

## 限制 / 备注
ID 含时间戳，非密码学不可预测（不需要）；token 场景（API Token 由用户设定，不由此生成）需足够随机时用 `randomToken(32)`。
