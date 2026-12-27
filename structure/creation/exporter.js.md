# src/creation/exporter.js

## 职责
作品导出器的确定性纯函数集合（里程碑 4）：单章 TXT、全书 TXT、单文件 Markdown、Markdown+图片 ZIP、EPUB 3。**全部由代码生成，不调用 AI/网络**；只输出已写章节；图片由调用方（`ProjectService`）解析为 Buffer 后传入。

## 导出与签名
- 常量：`EXPORT_FORMATS = ['txt','md','mdzip','epub']`。
- `safeFileBase(name, fallback='未命名') -> string`：文件名安全化（去 `\/:*?"<>|` 与控制字符、去首尾点/空格、截断 ≤60、空回退）。
- `chapterHeading(project, chapter, volumeTitle?) -> string`：`第N章 标题`（N=chapter.index+1 或顺序传入）。
- `escapeXml(str) -> string`：XML/HTML 转义 `& < > " '`。
- `chapterFileBase(index, title) -> string`：`第003章-标题`（用于单章 TXT 下载名；非法字符去掉）。
- `writtenChapters(project, chapters) -> [chapter]`：已写章节（`status` 为 `draft`/`done` 且 `content` 去空白非空；按 index 排序）。
- `buildChapterTxt(project, chapter, { volumeTitle? }) -> { filename, content, contentType:'text/plain; charset=utf-8', chapters:1, wordCount, imageCount }`：标题行 + `toTxtContent` 正文；文件名 `<chapterFileBase>.txt`；`wordCount=countContentWords`，`imageCount` 为插图标记出现次数。
- `buildBookTxt(project, chapters, outline?) -> { filename:`<书名>.txt`, content, contentType, chapters, wordCount, imageCount }`：书名行、卷标题、各章标题 + TXT 正文（`[插图：图注]`/`[插图]` 占位）。
- `buildBookMarkdown(project, chapters, outline?) -> { filename:`<书名>.md`, content, contentType:'text/markdown; charset=utf-8', chapters, wordCount, imageCount }`：`# 书名`、`## 卷标题`、`### 第N章 标题`；合法图片标记替换为 `![图注](images/<file>){width=…}`；缺失图片输出占位说明文字；`files`/`images` 引用列表由 `buildMarkdownZip` 使用。
- `buildMarkdownZip(project, chapters, outline?, imagesByFile: Map<file, Buffer>) -> { filename:`<书名>-Markdown.zip`, buffer, contentType:'application/zip', chapters, wordCount, imageCount }`：ZIP 条目 `<书名>.md` + `images/<file>`（只打包被引用且存在于 Map 的图片）。
- `buildEpub(project, chapters, outline?, imagesByFile: Map<file, Buffer>) -> { filename:`<书名>.epub`, buffer, contentType:'application/epub+zip', chapters, wordCount, imageCount }`：
  - ZIP（`createZip`，stored）条目顺序：`mimetype`（首条，内容 `application/epub+zip`）→ `META-INF/container.xml` → `OEBPS/content.opf`（EPUB 3.0，`dc:title/creator/language/identifier`（`urn:uuid:` 由 sha1 派生）、`dcterms:modified`、manifest/spine/nav/toc.ncx）→ `OEBPS/nav.xhtml` → `OEBPS/toc.ncx` → `OEBPS/css/style.css` → `OEBPS/text/chap-000N.xhtml`（`<h2>` 章标题、`<p>` 段落、`<figure class="illustration width-*"><img src="../images/<file>" alt=""/><figcaption>图注</figcaption></figure>`；缺失图片 `<p class="figure-missing">［插图缺失：图注］</p>`；XML 转义）→ `OEBPS/images/<file>`（被有效引用且存在的图片）。
  - 打包后自检：第一条本地文件头必须为 `mimetype` 且 stored，内容为 `application/epub+zip`，否则抛错（理论不可达）。
- `assertExportable(format, writtenCount)`：`format` 必须 ∈ `EXPORT_FORMATS`；`mdzip`/`epub` 要求 `writtenCount > 0`（否则 400 `VALIDATION_ERROR`）；`txt/md` 允许 0 章。

## 调用方式
`ProjectService.exportProject(id, format)` 读取 project/chapters/outline 与图片文件 Buffer（经图片库解析 `img:<id>` → 文件）后调用对应 `build*`；`ChapterService.exportChapter(projectId, chapterId)` 调用 `buildChapterTxt`。路由设置 `Content-Disposition` 与 `X-Export-Format/Chapters/WordCount/Images` 响应头。

## 依赖
`./contentMarkdown.js`（`toTxtContent`、`countContentWords`、`parseImageLine`、`imagePlaceholder`、`IMAGE_MARKER_RE` 等）、`../core/zip.js`（`createZip`）、`node:crypto`（sha1）。

## 数据流
project + 已写章节（raw 正文）→ 解析 `img:<id>` 标记得文件 → 按格式拼文本/打包 ZIP → 返回 `{ filename, content|buffer, contentType, chapters, wordCount, imageCount }` → 路由写响应。缺失图片不打包，TXT 占位、MD 文字说明、EPUB `figure-missing`。

## 示例
```js
const out = buildEpub(project, chapters, outline, imagesByFile); // imagesByFile: Map<file, Buffer>
// out.buffer 首条为未压缩的 mimetype；测试用 readZipEntries 校验 OEBPS/text/chap-*.xhtml 与 OEBPS/images/*
```
测试：`tests/studio.test.mjs`（TXT/MD/MD-ZIP/EPUB 结构、转义、首条 mimetype、删图后不打包）。
