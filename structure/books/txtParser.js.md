# src/books/txtParser.js

## 职责
TXT 书籍解析器（内置格式 `txt`）：解码 → 章节切分 → 元信息嗅探，返回统一的解析结果给 `ImportService`。

## 导出与签名
- `export function sniffMetadata(text) -> { title?, author? }` — 在文本前 1500 字中用多行正则找 `书名|作品名|标题：…` 与 `作者|著者：…`（冒号全/半角均可，值 trim，分别限 60/40 字）。
- `export function titleFromFilename(filename) -> string` — 取文件名去扩展名，去掉尾部 `_全本/完整版/精校版/txt/epub` 等常见后缀；空则 `未命名`。
- `export function parseTxt(buffer, ctx = {}) -> { title, author, chapters: Array<{title, content}>, encoding, warnings: string[] }`
  - 空 Buffer → `IMPORT_FAILED`(400)。
  - `decodeTextBuffer(buffer)` → 空文本 → `IMPORT_FAILED`（编码不受支持或内容为空）。
  - `splitChapters(text)` → 无章节 → `IMPORT_FAILED`。
  - 标题优先级：嗅探到的书名 > `titleFromFilename(ctx.filename)`；作者：嗅探值或空。
  - warnings：`confidence==='fallback'` 时提示编码回退可能乱码；`usedHeadings===false` 时提示已按长度回退切分。
  - 返回的 `chapters` 来自 `splitChapters`（含「卷首」/细分标题）；`ctx` 可含 `{filename, logger}`（logger 当前未使用）。

## 调用方式 / 参数 / 返回
```js
import { parseTxt } from './txtParser.js';
const parsed = parseTxt(buffer, { filename: '雾港来信.txt' });
// { title:'雾港来信', author:'', chapters:[{title:'第一章 雾起', content:'…'}], encoding:'utf-8', warnings:[] }
```
作为内置格式注册：`formats.register({ id:'txt', name:'TXT 文本', extensions:['txt'], parse: parseTxt, source:'builtin' })`（在 `app.js` 中）。

## 依赖
`./encoding.js`（`decodeTextBuffer`）、`./chapterSplitter.js`（`splitChapters`）、`../core/errors.js`、Node `path`。被 `app.js`、`books/importService.js`（经 FormatRegistry）与 `tests/books.test.mjs` 使用。

## 数据流
上传原始字节 → `decodeTextBuffer` → `splitChapters` 得章节 → `sniffMetadata` 得书名/作者 → `ImportService` 合并显式 title/author 参数 → `BookStore.create` 落盘。

## 示例
```js
parseTxt(Buffer.from('第一章 开始\n正文。', 'utf8'), { filename: '书.txt' });
// title:'书'，chapters:[{title:'第一章 开始', content:'正文。'}]，warnings 为空
```

## 限制 / 备注
元信息只识别独立成行的“书名：/作者：”样式，不读取文件属性；章节识别依赖 `chapterSplitter` 的启发式；空章节被 `splitChapters` 丢弃；不会保留 TXT 开头的“书名/作者”行作为正文——它们位于卷首或第一章内容中（取决于出现位置），不会自动删除。
