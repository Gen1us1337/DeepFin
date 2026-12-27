# src/books/importService.js

## 职责
书籍导入服务：把上传的原始字节按“格式注册表”路由到内置 TXT/EPUB 或插件格式，解析并校验章节，统一错误分类（需插件/不支持/EPUB 无效/导入失败/过大），最后通过 `BookStore.create` 落盘。

## 导出与签名
- `export class ImportService`
  - `constructor({ bookStore, formats, logger, maxBytes = () => 50*1024*1024 })` — `maxBytes` 为返回当前上限（字节）的函数（接 `settings.security.maxImportBytes`）。
  - `async importBook({ buffer, filename, format, title, author }) -> Promise<meta>`
    - 空/非 Buffer → `IMPORT_FAILED`(400, '上传的文件为空')；`buffer.length > limit` → `PAYLOAD_TOO_LARGE`(413, `details:{limit,size}`)。
    - `originalFilename`：`path.basename` + 反斜杠替换 + 截 255 字符。
    - 扩展名 = 文件名扩展名小写。格式解析：`format` 指定 → `getById(format) || getByExtension(format)`，无则 `FORMAT_UNSUPPORTED`(415)；否则 `getByExtension(ext)`。
    - 未命中：若扩展名在 `PLUGIN_REQUIRED_FORMATS`（pdf/docx）→ `FORMAT_PLUGIN_REQUIRED`(415, `details:{extension, formatName, pluginId, code:'PLUGIN_REQUIRED'}`, message 引导安装插件)；否则 `FORMAT_UNSUPPORTED`(415, `details:{extension, supported:[…]}`)。
    - 调用 `fmt.parse(buffer, { filename: originalFilename, logger })`：`AppError` 原样抛；`ZipError` → `EPUB_INVALID`(400, `EPUB 解析失败：…`)；其他 → `IMPORT_FAILED`(400, `解析失败（${fmt.name}）：…`)。
    - 校验 `parsed.chapters` 为数组；过滤出 `content.trim()` 非空的章节并规范化换行/trim；无章节 → `IMPORT_FAILED`；>10000 章 → `IMPORT_FAILED`。
    - 书名 = 显式 `title` > `parsed.title` > `titleFromFilename(originalFilename)`（trim 后非空）；作者 = 显式 `author` > `parsed.author` > `''`。
    - `sourceExt`：原扩展名合法（`^[a-z0-9]{1,12}$`）用之，否则 `fmt.extensions[0]`。
    - 调 `bookStore.create({ title, author, format: fmt.id, formatName: fmt.name, pluginId: fmt.pluginId, extension: sourceExt, originalFilename, buffer, chapters, encoding: parsed.encoding||null, warnings: parsed.warnings||[] })` → 返回 meta；记录导入日志（id/format/chapters/chars）。
  - `async importFile(filePath, opts = {}) -> Promise<meta>` — 读取本地文件字节后 `importBook({buffer, filename: basename, ...opts})`（供脚本/演示数据）。
- 格式化 `formatName`：`BookStore.create` 使用传入的 `input.formatName || input.format`（`meta.formatName`）。

## 调用方式 / 参数 / 返回
```js
const meta = await importService.importBook({ buffer, filename: '雾港来信.txt', title: '雾港来信', author: '林晚' });
// → meta（含 id/format/formatName/chapterCount/charCount/status:'pending'…）
```
由 `api/routes.js` 的 `POST /api/v1/books/import` 调用（原始字节或 multipart 已经由 `readImportPayload` 整理为 `{buffer, filename, format, title, author}`）。

## 依赖
`../core/errors.js`、`../core/zip.js`（`ZipError`）、`./formatRegistry.js`（`PLUGIN_REQUIRED_FORMATS`）、`./txtParser.js`（`titleFromFilename`）、Node `fs/promises`、`path`。被 `routes.js`、`taste/demo.js`（示例书导入）使用；`tests/books.test.mjs` 覆盖成功/各错误路径，`tests/api.test.mjs` 覆盖 HTTP 导入。

## 数据流
请求体字节 → 格式选择 → `parse` → 章节规范化 → 显式/解析/文件名合并标题作者 → `BookStore.create`（生成 id、写 `source.<ext>`、`chapters.json`、`meta.json`）→ meta 返回（HTTP 201）。

## 示例
```js
await importService.importBook({ buffer: Buffer.from('%PDF-1.4 fake'), filename: 'a.pdf' });
// throws AppError: code FORMAT_PLUGIN_REQUIRED, status 415, details.pluginId 'deepfin.pdf'
```

## 限制 / 备注
解析与落盘非事务（解析成功后才写书目录；写盘失败由原子写保证不产生半文件，但可能留下部分文件，极端 I/O 错误下需手工清理 `data/books/<id>/`）。同一文件重复导入会创建新书（无去重）。`originalFilename` 只用于展示与扩展名判断，不参与文件路径。

---

## 里程碑 4 增补
- EPUB 解析的 `assets` 透传给 `bookStore.create`（`assets: parsed.assets || []`），由 bookStore 落盘 `assets/` + `assets.json` 并设置 `meta.imageCount`；导入结果/书详情返回 `imageCount`。TXT/其他格式路径不变。
