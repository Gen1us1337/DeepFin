# src/core/zip.js

## 职责
纯标准库 ZIP 读写：读（stored/deflate，中央目录解析、ZIP 炸弹限制）用于 EPUB 与插件包；写（仅 stored，供测试夹具与示例插件市场打包）。不支持加密、ZIP64、数据描述符（flags bit 3 的条目实际读取按中央目录的压缩大小，通常仍可用）。

## 导出与签名
- `export class ZipError extends Error { constructor(code, message) }` — `code`: `ZIP_INVALID` | `ZIP_UNSUPPORTED` | `ZIP_LIMIT`。
- `export function readZipEntries(input, { maxEntries = 2000, maxEntrySize = 64MB, maxTotalSize = 256MB } = {}) -> Array<{name, isDirectory, size, compressedSize, method, data}>`
  - 查找 EOCD（末尾最多 65557 字节扫描）；拒绝 ZIP64 标记；条目数/中央目录越界/本地头损坏/数据越界/压缩方法非 0/8/加密（flags bit0）→ 对应 `ZipError`。
  - 条目名按 UTF-8 标志解码，否则先试 UTF-8（无替换符则用），失败回退 latin1；`isDirectory = name.endsWith('/')`；`size` 为解压后字节数；`data` 为解压后的 Buffer（`zlib.inflateRawSync(raw, {maxOutputLength: maxEntrySize})`）。
- `export function crc32(buffer) -> number`（无符号 32 位）
- `export function createZip(files: Array<{name:string, data:Buffer|string}>) -> Buffer` — stored 压缩，UTF-8 名称标志 `0x0800`，本地头 + 中央目录 + EOCD；不创建目录条目。

## 调用方式 / 参数 / 返回
```js
import { createZip, readZipEntries, ZipError } from './zip.js';
const zip = createZip([{ name: 'manifest.json', data: '{}' }]);
const entries = readZipEntries(zip);   // [{name:'manifest.json', data:Buffer, ...}]
```
错误由调用方转换：`epubParser` 捕获 `ZipError` → `EPUB_INVALID`；`plugins/loader.installZip` 捕获 → `PLUGIN_INSTALL_FAILED`。

## 依赖
Node 内置 `node:zlib`、`Buffer`。被 `epubParser.js`、`plugins/loader.js`、`scripts/build-market.mjs`、`tests/helpers.mjs` 及测试使用；`tests/core.test.mjs` 覆盖往返/UTF-8 名称/CRC/坏数据。

## 数据流
读取：整包 Buffer → EOCD/中央目录 → 每项本地头定位 → 解压 → 条目数组（由上层按需建 Map、校验路径）。写入：文件数组 → 局部头+数据 → 中央目录 → EOCD → 单个 Buffer。

## 示例
```js
readZipEntries(createZip([{ name: '目录/章节一.txt', data: '第一章 你好' }]))[0].name; // '目录/章节一.txt'
crc32(Buffer.from('abc')); // 891568578
```

## 限制 / 备注
不支持 ZIP64（EPUB 通常远小于限值）；不支持加密条目；不支持多卷；deflate 解压用 `maxOutputLength` 防炸弹（`maxEntrySize` 为上限，条目解压后还会再校验一次）；`createZip` 仅 stored（不压缩，包体略大）。路径安全（`..`/绝对路径）不在此模块处理，而由 `safeZipPath`/`normalizeZipPath` 上层负责。
