# src/books/epubParser.js

## 职责
EPUB 解析器（内置格式 `epub`）：用 `core/zip.js` 解包 EPUB，读取 `META-INF/container.xml` → OPF（元数据、manifest、spine）→ nav 或 NCX 目录 → 按 spine 顺序把 XHTML 转为章节文本。不解析加密/DRM、ZIP64、非 UTF-8 的 XML；不提取图片/样式。

## 导出与签名
- `export function normalizeZipPath(p) -> string | null` — 反斜杠转 `/`、折叠 `.`/空段；遇到 `..` 时弹栈，越出根返回 `null`；返回归一化相对路径（空路径返回 `''`）。
- `export function parseEpub(buffer, ctx = {}) -> { title, author, chapters: Array<{title, content}>, encoding:'utf-8', warnings: string[] }`
  - ZIP 解析失败（ZipError）→ `AppError(EPUB_INVALID, 'EPUB 文件无效：…', 400)`。
  - 建 `files`（归一化路径）与 `filesLower`（大小写不敏感回退）Map。
  - container：`META-INF/container.xml` 的第一个 `rootfile@full-path` → OPF 路径；缺失时回退扫描任意 `.opf` 并 warning；OPF 缺失 → `EPUB_INVALID`。
  - 元数据：第一个 `dc:title`（`findElements(opf,'title')`）、全部 `dc:creator`（用「、」连接）。
  - manifest：`item` 的 `id/href/media-type/properties`；spine：`spine@toc`（ncx id）+ 所有 `itemref@idref`；空 → `EPUB_INVALID`。
  - 目录标题映射 `tocTitles: Map<归一化文件路径, 标题>`：优先 manifest 中 `properties` 含 `nav` 的 XHTML 的 `nav`（`epub:type=toc` 优先，否则第一个 nav）中的 `a`（按 `posixDir(navPath)` 解析相对 href，去 `#fragment`/query，decodeURIComponent）；否则用 NCX（`tocId` 指向或任意 `application/x-dtbncx+xml`）：扫描所有 `<navPoint>` 开始标签，每个取其后的第一个 `<text>` 与 `<content src>`（因此嵌套 navPoint 不漏），后出现的无 `#fragment` 条目可覆盖父级标题；两者都没有 → warning。
  - 读正文：按 spine 顺序（跳过 `linear="no"`、非 html/xml 媒体类型、缺失文件——缺失计数进 warning），`htmlToText` 得正文；空正文跳过；章节标题 = 目录标题 > `extractHtmlTitle(html)` > `第 N 章`。
  - `chapters.length===0` → `EPUB_INVALID`；`title` 空时回退 `ctx.filename` 去扩展名；`author` 可空；`warnings` 汇总。
  - 内部辅助：`posixDir(path)`、`resolveHref(baseDir, href)`（解码、去 #/?、绝对路径从根算、相对路径拼 baseDir 后 `normalizeZipPath`）、`decodeXmlBuffer(buf)`（UTF-8 去 BOM）、`cleanMetaTitle(raw)`。

## 调用方式 / 参数 / 返回
```js
import { parseEpub } from './epubParser.js';
const parsed = parseEpub(epubBuffer, { filename: 'book.epub' });
// { title:'雾港来信', author:'某作者', chapters:[{title:'第一章 渡口', content:'第一章 渡口\n雾从港口…'}], encoding:'utf-8', warnings:[] }
```
作为内置格式注册：`formats.register({ id:'epub', name:'EPUB 电子书', extensions:['epub'], parse: parseEpub, source:'builtin' })`。

## 依赖
`../core/zip.js`（`readZipEntries`、`ZipError`）、`../core/errors.js`、`./xml.js`（`findElements/parseAttrs/textContent`）、`./html.js`（`htmlToText/extractHtmlTitle`）、Node `path`。被 `app.js`、`ImportService`（经格式表）与 `tests/books.test.mjs` 使用。

## 数据流
EPUB 字节 → ZIP 条目表 → container.xml → OPF → manifest/spine/目录标题 → 按 spine 读取 XHTML → `htmlToText` → 章节数组 → `ImportService` → `BookStore`（原始 EPUB 保存为 `source.epub`，章节存 `chapters.json`）。

## 示例
```js
try { parseEpub(buf); } catch (e) { if (e.code === 'EPUB_INVALID') { /* 返回 400 */ } }
```

## 限制 / 备注
- 章节 `content` 含章节内 `<h1>` 标题行（`htmlToText` 保留标题文本），并非错误；标题字段来自目录/HTML 标题/自动编号。
- 目录 href 的 `#fragment` 被忽略：同一文件多个锚点条目只映射到第一个/无 fragment 的标题；带 fragment 的条目不会覆盖已有标题。
- 非 UTF-8 的 OPF/NCX/XHTML 不做编码检测（按 UTF-8 解码并去 BOM），可能乱码；极少数 EPUB2 中文 GBK 内容需转换后导入。
- 不做 DRM/加密、字体混淆（CID）处理；不读 EPUB3 的 `nav` 以外的 landmarks；不会从 `spine` 之外的 XHTML 中补内容。
- ZIP 限制来自 `readZipEntries` 默认（2000 条目 / 单条 64MB / 总计 256MB）；路径安全由 `normalizeZipPath` + Map 查找保证（不写磁盘，不落 ZIP 路径）。

---

## 里程碑 4 增补
- import `sniffImageMime`、`sanitizeImageCaption`、`formatImageMarker`；常量 `MAX_ASSETS=200`、`MAX_ASSET_BYTES=5*1024*1024`、`MAX_ASSET_TOTAL=30MB`、`ASSET_MIME_EXT`。
- 新增 `registerAsset(...)`：对 XHTML 内 `<img src|data-src>` 与 `<svg><image xlink:href|href>` 的图片按包内路径解析；同 zipPath 复用同一 `aNNNN`；魔数仅 PNG/JPG/GIF/WEBP（SVG 文件、远程 http(s)/data/mailto/javascript 跳过并 warning）；超单张/总大小/数量上限跳过并 warning。
- 新增 `htmlToTextWithAssets(html, ...)`：把图片/整块 SVG 替换为占位 token，经既有 HTML→文本转换后还原为独占行 `![图注](asset:aNNNN){width=medium}`（图注取 alt/title，无则空）。
- 解析结果 `assets` 数组：`{ id:'a0001', file:'a0001.png', ext, mime, data:Buffer, originalName, caption }`；章节 `content` 内含 `asset:` 标记。`parseEpub` 返回 `{chapters, assets, warnings}`；TXT 解析无 assets。`readAsset` 等由 bookStore 负责。
