# tests/books.test.mjs

## 职责 / 覆盖范围
书库相关单元测试（6 个用例）：`encoding`（UTF-8/UTF-16 BOM、无 BOM UTF-16、GBK/GB18030）、`chapterSplitter`（标题匹配含「第 12 卷」空格、卷首、空章、重名章、长度回退、`splitByLength`）、`txtParser`（书名/作者嗅探、文件名标题、GBK 文本、回退 warning）、`epubParser`（nav 目录、NCX 回退、嵌套 NCX、无效 ZIP、缺 OPF）、`formatRegistry`（注册/冲突/按插件注销/PLUGIN_REQUIRED_FORMATS）、`bookStore + importService`（导入 TXT/EPUB、章节列表/正文/重命名、档案/报告、删除、`.pdf/.docx` 需插件、未知格式、空文件、过大、坏 EPUB、显式标题作者覆盖、非法 bookId）。

## 关键断言
- GBK 字节 `B5DA D2BB D5C2 ...` 解码为「第一章 开始\n你好世界。」且 `encoding==='gb18030'`。
- EPUB 章节标题来自 nav/NCX（嵌套时子项「第一章 渡口」覆盖父级「第一卷」）；正文含段落文本、无 `<p>` 残留。
- `.pdf` → `FORMAT_PLUGIN_REQUIRED`(415)，`details.pluginId==='deepfin.pdf'`，消息含安装插件提示；`.docx` 同理 `deepfin.docx`。
- 导入大小上限用 `maxBytes: () => 1MB` 触发 `PAYLOAD_TOO_LARGE`(413)。
- `bookStore.updateMeta`/`renameChapter`/`delete` 的持久化与 404 路径。

## 调用方式 / 依赖
`node --test tests/books.test.mjs`；依赖 `./helpers.mjs`（`makeTempDir`、`makeEpubBuffer`、`silentLogger`、`SAMPLE_TXT`）、`../src/books/*`、`../src/storage/bookStore.js`、`../src/core/lock.js`。每个用例建 `tests/.tmp/books-*` 临时目录并在 finally 删除。

## 数据流
夹具字节 → 解析函数/服务 → 断言 chapters/meta/错误码；BookStore 用例实际在临时目录写入 `data/books/<id>/…` 文件（关闭 fsync）。

## 示例
```js
assert.throws(() => parseEpub(Buffer.from('not an epub')), (e) => e.code === 'EPUB_INVALID');
await assert.rejects(() => importer.importBook({ buffer: Buffer.from('x'), filename: 'a.pdf' }), (e) => e.code === 'FORMAT_PLUGIN_REQUIRED');
```

## 限制 / 备注
EPUB 夹具是自建最小 EPUB（UTF-8、无 DRM、nav/NCX/嵌套 NCX、正常 deflate/stored）；不覆盖真实世界 EPUB 的畸形情况（GBK 编码、加密、ZIP64 等已知限制见 `src/books/epubParser.js` 文档）。
