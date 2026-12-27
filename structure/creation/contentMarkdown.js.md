# src/creation/contentMarkdown.js

## 职责
作品章节正文「扩展 Markdown + 插图标记」的纯函数工具集（里程碑 4）：解析/校验/清理插图标记、纯文本提取与字数统计、TXT 占位输出、行内标记提升、AI 编辑后的插图保留。无 IO、无模型调用、无状态；供章节服务、作品导出器、故事圣经/一致性/口味分析等复用。

## 标记格式
- 项目图片库：`![图注](img:<imageId>){width=small|medium|large}`；参考书原图：`![图注](asset:<assetId>){width=medium}`。
- 标记必须独占一行；图注 ≤120 字（去掉 `[` `]` 与换行）；宽度缺省/非法按 `medium`。

## 导出与签名
- 常量：`IMAGE_MARKER_RE`（整行标记正则，含可选 width 与前后空白）、`IMAGE_WIDTHS = ['small','medium','large']`。
- `sanitizeImageCaption(text, max=120) -> string`：清洗图注（去方括号/换行/连续空白，截断）。
- `normalizeImageWidth(v) -> 'small'|'medium'|'large'`（非法 → `medium`）。
- `parseImageLine(line) -> { caption, scheme, id, width } | null`：整行是合法标记才返回；scheme 允许 `img` `asset`（白名单由调用方再校验）。
- `isImageLikeLine(line) -> boolean`：以 `![` 开头且形似图片标记（用于识别非法/失效标记行并清理）。
- `formatImageMarker({ caption, scheme='img', id, width='medium' }) -> string`。
- `normalizeContentWithImages(content, { validImageIds?, validAssetIds?, keepSchemes=['img'], dropInvalidImageLines=true }) -> { content, removed, images }`：
  - 逐行处理；合法且 id 在白名单（或调用方未提供集合）且 scheme ∈ keepSchemes 的标记规范化为标准行；`removed` 为被移除的标记/非法行数；`images` 为 `{scheme,id,caption,width}` 列表；连续空行折叠为最多一个空行并 trim；不做任何 IO。
  - `keepSchemes` 之外（如项目章节里的 `asset:`）标记被移除。
- `extractPlainText(content) -> string`：去掉全部插图标记行，再去除 Markdown 强调/标题/引用/列表等标记与 HTML 标签，保留段落换行（供 LLM 输入、引文校验、口味分析）。
- `countContentWords(content) -> number`：纯文本去掉全部空白后的字符数（中文按字；插图/图注不计）。
- `extractImageRefs(content) -> [{scheme,id,caption,width}]`（不清洗；用于统计/导出时定位）。
- `hasImageMarkers(content) -> boolean`、`hasRenderableContent(content) -> boolean`（有非空文字或存在合法图片标记）。
- `mapImageMarkers(content, fn) -> string`：对每个合法标记回调 `fn(marker)`，返回标记字符串以替换（`null/''` 删除）。
- `imagePlaceholder({caption}) -> string`：`[插图：图注]`，无图注为 `[插图]`。
- `toTxtContent(content, { keepSchemes? } = {}) -> string`：把文本转为 TXT 正文——去除 Markdown 强调符/标题 `#`、保留段落换行，插图标记行替换为 `imagePlaceholder(...)`。
- `explodeInlineImageMarkers(content) -> string`：把夹在文字行中的图片标记提升为独占行并放在该行文字之后（供手动保存前调用）。
- `preserveImagesAfterEdit(newContent, originalContent) -> string`：把原正文中的插图标记（保持原顺序/格式，独占行）追加到 AI 改写/扩写/润色后的新正文末尾；原正文无标记时原样返回新正文。

## 调用方式
```js
import { normalizeContentWithImages, countContentWords, extractPlainText } from './contentMarkdown.js';
const { content, removed, images } = normalizeContentWithImages(raw, { validImageIds: new Set(['img_a','img_b']), keepSchemes: ['img'] });
const words = countContentWords(content);
const plain = extractPlainText(content);
```
被 `chapterService.js`（读取/保存/恢复/改写后/导出发模型前）、`projectService.js`（导出解析图片）、`exporter.js`（TXT/MD/EPUB 渲染）、`bookStore.js`（`charCount`）、`epubParser.js`（导入图注清洗/生成 asset 标记）、`taste/analyzer.js`、`context.js`、`consistencyService.js`、`bibleService.js` 使用。

## 依赖
无（纯 JS）。不依赖文件系统或配置。

## 数据流 / 示例
章节读取 → `normalizeContentWithImages` 清理失效标记 → `countContentWords` 算字数；导出 → `toTxtContent`/导出器正则 → 占位/图片；编辑保存 → `explodeInlineImageMarkers` → 清理 → 落盘；AI 改写 → 模型吃 `extractPlainText` → 输出新正文 → `preserveImagesAfterEdit` 保留原图标记 → 清理后保存。
测试：`tests/studio.test.mjs`（纯函数用例）。
