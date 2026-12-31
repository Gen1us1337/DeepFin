# tests/studio.test.mjs

## 职责
里程碑 4 的后端自动化测试（`node:test`，随 `npm test` 运行）：覆盖插图标记纯函数、项目图片库与章节插图、导出（单章 TXT / 全书 TXT / MD / MD-ZIP / EPUB 3）以及含图 EPUB 的导入与文本隔离。全部使用本地临时目录与 mock（无真实网络/无真实模型调用）。

## 用例（4 个，通常 0.1~0.6s/个）
1. **contentMarkdown 纯函数**：`parseImageLine`/`formatImageMarker`（宽度、图注清洗、非法 scheme）、`normalizeContentWithImages`（白名单、移除失效/非法标记、移除 `asset:`、行内标记、连续空行）、`extractPlainText`、`countContentWords`（插图/图注不计字数）、`toTxtContent`（`[插图：图注]`/`[插图]`）、`explodeInlineImageMarkers`、`preserveImagesAfterEdit`（AI 改写后保留原图标记）、`hasRenderableContent`。
2. **项目图片库 + 章节插图**：`ProjectImageService` 上传校验（真实 PNG 魔数 vs GIF/伪装 PNG → 400、超限 413、JSON 415、缺文件 400、caption 校验/更新）、`validIds/get/list`、章节读取清理失效图标记（不改盘）、手动保存（行内标记提升、`asset:`/未知 id 被清、生成版本、字数 26 不计图）、媒体文件存在与删除后清理、版本恢复后清理失效图、人物上传/生成图进入同一图库且删除图片解除人物 `image/imageHistory` 引用、旧人物图懒登记。
3. **导出**：单章 TXT（文件名 `第003章-…`、标题行、插图占位、`wordCount`/`imageCount`）；全书 TXT/MD/MD-ZIP/EPUB 结构与内容（书名/卷章标题、MD 图片引用 `images/<file>`、ZIP 条目与图片字节、EPUB 首条 `mimetype` 未压缩、`META-INF/container.xml`、`OEBPS/content.opf`（3.0/nav/ncx）、章节 XHTML 转义与 `<figure>/<figcaption>`、图片条目）；无已写章节时 EPUB/MD-ZIP 返回 400；**导出前后 LLM mock 调用次数不变**（不调用 AI）；删除图片后 EPUB 不再包含该图（其他位置退化为缺失占位）；单章导出仅支持 txt。
4. **含图 EPUB 导入**：`createZip` 构造含 2 张 PNG、1 张 SVG、1 个远程图片引用的 EPUB → 导入成功；`meta.imageCount=2`；`assets.json` 与 `assets/a0001.png…` 落盘；`GET /books/:id/assets/:assetId` 200（魔数/缓存头）与非法/不存在 404 `ASSET_NOT_FOUND`；章节正文保留 `![图注](asset:a0001){width=medium}`；SVG/远程跳过并产生 warnings；`charCount` 只计纯文本；口味分析 map 阶段提示词不含插图标记/图注。

## 运行
```powershell
node --test tests/studio.test.mjs          # 单文件
npm.cmd test                               # 全量（87 用例）
```
结果：上述 87 用例中本文件 4 个，全绿（2026-12-27 验证，`npm test` pass 87 / fail 0，约 41s）。

## 依赖 / 测试辅助
`node:test`、`node:assert/strict`、`tests/helpers.mjs` 的 `startTestApp/startMockUpstream/createCreativeMockHandler/modelEnv/waitForTask/sleep`（mock 上游 LLM/Embedding/Image）；`src/core/zip.js`（`createZip`、`readZipEntries`）；`build/icon.png` 或内联 PNG 字节作为上传测试图。

## 覆盖的 API / 模块
- 模块：`src/creation/contentMarkdown.js`、`src/creation/projectImages.js`、`src/creation/exporter.js`、`src/creation/chapterService.js`、`src/creation/projectService.js`、`src/creation/characterService.js`、`src/storage/bookStore.js`、`src/books/epubParser.js`、`src/taste/analyzer.js`。
- 端点：`GET/POST/PATCH/DELETE /projects/:id/images`、`/projects/:id/media/:file`、`/projects/:id/chapters/:cid`、`/projects/:id/chapters/:cid/export`、`/projects/:id/export?format=…`、`/books/import`（multipart EPUB）、`/books/:id/assets/:assetId`、`/books/:id/chapters/:index`、`/books/:id/analysis`（含图书）。

---

## v0.2.0 阶段 2 增补
- 「口味分析只用纯文字」用例的 analyze 请求加 'mode:'whole''（其断言读取 taste mock 的 'lastMapPrompts'，即整本 01 分块提示词）；其余不变并通过。
