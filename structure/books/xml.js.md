# src/books/xml.js

## 职责
EPUB 解析所需的轻量 XML/HTML 工具（无第三方依赖、容错优先）：实体解码、属性解析、按本地名查找元素（返回内容与位置）、去标签取文本、去命名空间前缀。不实现完整 XML DOM/命名空间/DTD。

## 导出与签名
- `export function decodeEntities(text) -> string` — 解码数字实体（`&#123;`、`&#x1F;`）与命名实体（`amp, lt, gt, quot, apos, nbsp, ldquo, rdquo, lsquo, rsquo, hellip, mdash, ndash, middot, copy, reg, trade`）；未知实体保持原样。
- `export function parseAttrs(attrText) -> Record<string,string>` — 解析 `name="v" | 'v' | name=v`；属性名转小写；值解码实体；返回对象。
- `export function findElements(xml, localName) -> Array<{attrs, content, selfClosing, start, end}>` — 忽略命名空间前缀匹配 `<x:name ...>`；对非自闭合元素，从开始标签后查找**第一个**同名闭合标签作为内容（嵌套同名元素会被外层提前截断——NCX 嵌套 navPoint 在 `epubParser` 中改用专门扫描，不依赖本函数）；未找到闭合标签时 `content` 为空、`end=xml.length`；全局扫描所有开始标签。
- `export function textContent(fragment) -> string` — 去 CDATA 包装、去标签（替换为空格）、解码实体、压缩空白并 trim。
- `export function localName(name) -> string` — 去掉 `prefix:` 前缀。

## 调用方式 / 参数 / 返回
```js
import { findElements, parseAttrs, textContent } from './xml.js';
const items = findElements(opfXml, 'item');        // [{attrs:{id,href,'media-type',...}, content:'', ...}]
const title = textContent('<dc:title>雾港来信</dc:title>'); // '雾港来信'
```
`findElements` 是全局正则式扫描（大小写敏感的 localName，按 EPUB 文档常见写法：`item`、`itemref`、`title`、`creator`、`nav`、`a`、`content`、`rootfile` 等）。

## 依赖
无内部/外部依赖。被 `books/html.js`（`decodeEntities`）与 `books/epubParser.js` 使用；`tests/books.test.mjs` 经 EPUB 夹具间接覆盖。

## 数据流
ZIP 内 XML/XHTML 字符串 → `findElements/parseAttrs/textContent` → OPF 元数据/manifest/spine、导航标题、章节正文。

## 示例
```js
parseAttrs(' id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"');
// { id:'ch1', href:'ch1.xhtml', 'media-type':'application/xhtml+xml' }
```

## 限制 / 备注
非通用 XML 解析器：不处理 CDATA 之外的注释嵌套、DTD 实体定义、命名空间语义、单引号嵌套等极端情况；闭合标签匹配“第一个”同名标签限制了嵌套同名元素（目前只影响 NCX navPoint，已绕开）。属性名中的 `epub:type` 会被 `parseAttrs` 保留为 `epub:type`，`epubParser` 通过读取 `attrs['epub:type'] || attrs.type` 处理。
