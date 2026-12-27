# src/core/atomic.js

## 职责
原子文件写入（临时文件 → fsync → rename）、JSON 读写、目录确保、路径删除与存在性检查；为所有本地数据持久化提供防半写/损坏的基础。`readJson` 对损坏内容抛 `DATA_CORRUPT`，文件不存在返回 fallback。

## 导出与签名
- `export function setFsyncEnabled(enabled: boolean)` / `export function isFsyncEnabled() -> boolean` — 全局 fsync 开关（默认 true；测试 helpers 关闭以避免慢磁盘拖慢测试；临时文件 + rename 仍保留）。
- `export function ensureDirSync(dir) -> dir` / `export async function ensureDir(dir) -> dir` — 递归创建目录。
- `export async function atomicWriteFile(file, data: string|Buffer, { encoding = 'utf8' } = {}) -> Promise<void>` — 同目录 `<file>.<pid>.<ts36>.<rand>.tmp` → 写入 → `handle.sync()`（若启用）→ close → `rename`（Windows 遇 `EPERM/EBUSY/EACCES` 退避重试最多 5 次，20ms×(n+1)）；失败清理临时文件并抛出。
- `export function atomicWriteFileSync(file, data, { encoding = 'utf8' }) -> void` — 同步版本（基本未使用）。
- `export async function readJson(file, fallback = null) -> Promise<any>` — 不存在返回 fallback；去除 BOM 后 `JSON.parse`；解析失败抛 `AppError(DATA_CORRUPT, status 500, details:{file: basename})`。
- `export async function writeJson(file, value, { pretty = true } = {}) -> Promise<void>` — 序列化（2 空格缩进或紧凑）+ 换行后原子写。
- `export async function removePath(target) -> Promise<void>` — `fs.rm(recursive, force)`。
- `export async function exists(target) -> Promise<boolean>` — `fs.access` 包装。

## 调用方式 / 参数 / 返回
```js
import { writeJson, readJson, atomicWriteFile } from '../core/atomic.js';
await writeJson('data/x.json', { a: 1 });
const data = await readJson('data/x.json', {});    // 缺失 → {}
await atomicWriteFile('data/raw.bin', buffer);
```
所有函数会在写入前自动 `mkdir -p` 目标目录；返回 Promise（除 sync 版本）。

## 依赖
Node 内置 `node:fs`、`node:fs/promises`、`node:path`、`node:crypto`；`./errors.js`（`AppError`、`ErrorCodes`）。被 `bookStore`、`tasks`、`settings`、`examplesStore`、`globalTaste`、`plugins/loader`、`models/image` 等使用；测试 helpers 调用 `setFsyncEnabled(false)`。

## 数据流
输入数据 → 同目录临时文件 → 写 + fsync（可选）→ rename 覆盖目标 → 完成。读路径：读取文本 → 去 BOM → JSON.parse → 返回/抛错。

## 示例
```js
try { await readJson('data/books/b_x/meta.json', null); }
catch (err) { if (err.code === 'DATA_CORRUPT') { /* 备份后重建 */ } }
```

## 限制 / 备注
fsync 为全局进程级开关；仅测试 helpers 关闭，生产代码不得调用 `setFsyncEnabled(false)`。临时文件与目标同目录，确保 rename 原子性（跨卷不行）。`atomicWriteFileSync` 未做 Windows rename 重试与临时文件清理（少见使用）。
