# public/js/content.js

## 职责
前端正文内容模块（里程碑 4）：扩展 Markdown 的解析/序列化（章节编辑器 blocks）、纯文本/字数计算、TXT 导出正文、以及作品章节（`img:` 走项目图片库）与参考书章节（`asset:` 走原书插图）的 HTML 渲染。纯函数、无 DOM 依赖（转义与 URL 由参数注入），可被页面与测试复用。

## 导出与签名
- `cleanCaption(text, max=120) -> string`：图注清洗（去方括号/换行、截断）。
- `parseImageLine(line) -> { caption, scheme, id, width } | null`：解析独占行图片标记（`img:`/`asset:`，宽度缺省 `medium`）。
- `formatMarker({ caption, scheme='img', id, width='medium' }) -> string`：生成 `![图注](img:<id>){width=…}`。
- `parseBlocks(content) -> blocks[]`：把章节正文解析为编辑器块序列：`{ type:'text', text }`（连续非标记行合并，段落间保留换行）与 `{ type:'image', scheme, id, caption, width }`；空内容返回 `[]`。
- `serializeBlocks(blocks) -> string`：块序列 → 正文文本（文字块 trim 后保留内部换行；图片块输出 `formatMarker` 独占行，块之间空行分隔；去掉全空文字块）。
- `plainTextOf(content) -> string`：去标记/常见 Markdown 符号后的纯文本（字数/试读截断用）。
- `countWordsOf(content) -> number`：纯文本去空白后的字符数（插图/图注不计）。
- `toTxtContent(content) -> string`：TXT 导出正文（图片标记替换为 `[插图：图注]`/`[插图]`，去 Markdown 强调）。
- `renderProjectContentHtml(content, { esc, imgUrl }) -> string`：渲染作品章节 HTML——文字段落 `<p class="ce-p">`；有效 `img:` 图片渲染 `<figure class="ce-figure width-…"><img src=imgUrl('img', id) alt=图注 loading="lazy"><figcaption>…</figcaption></figure>`；`imgUrl` 返回空/图片不可用时输出 `<p class="ce-figure-missing">［插图缺失：图注］</p>`；`esc` 为转义函数（通常传 `ui.esc`）。
- `renderBookChapterHtml(content, { esc, assetUrl, maxChars=900 }) -> { html, truncated, textChars }`：渲染参考书章节预览 HTML——`asset:` 标记渲染 `<figure class="ce-figure width-…"><img src=assetUrl(assetId) alt=…><figcaption>…</figcaption></figure>`（`assetUrl(id)` 返回带 Token 的 `/api/v1/books/<id>/assets/<assetId>`）；按**纯文本字符数** `maxChars` 截断（不切断段落；插图是否保留取决于其前文是否超限），返回 `truncated` 与 `textChars`；`img:` 标记在原书预览中被忽略为纯文本以外的内容。

## 调用方式
- `pages/work.js`：`parseBlocks`/`serializeBlocks` 驱动章节编辑器；`renderProjectContentHtml` 渲染章节阅读与版本对比；`countWordsOf` 备用。
- `pages/book.js`：`renderBookChapterHtml` 渲染原书章节试读（含 `asset:` 插图）。
- `tests/ui/real-ui.mjs` 间接覆盖渲染与编辑往返。

## 依赖
无外部依赖（浏览器原生 ES 模块）；纯函数。服务端对应实现为 `src/creation/contentMarkdown.js`，两者格式规则保持一致（标记格式、宽度、图注清洗、字数口径）。

## 数据流
`GET /chapters/:cid` 的 `content` → `parseBlocks`（编辑）/`renderProjectContentHtml`（阅读）→ 保存时 `serializeBlocks` → `PUT /chapters/:cid`；`GET /books/:id/chapters/:index` 的 `content`（含 `asset:` 标记）→ `renderBookChapterHtml(..., assetUrl)` → 预览 DOM。

## 示例
```js
const blocks = parseBlocks('雾从港口漫上来。\n\n![码头](img:img_a){width=large}');
const html = renderProjectContentHtml(serializeBlocks(blocks), { esc, imgUrl: (s, id) => urls[id] || '' });
```
