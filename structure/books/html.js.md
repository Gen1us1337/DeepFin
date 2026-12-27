# src/books/html.js

## 职责
把 EPUB 章节 XHTML/HTML 片段转成可读纯文本（保留块级换行、去脚本/样式/head/标签、解码实体）以及提取 HTML 标题（h1/h2/h3/title）。无第三方依赖。

## 导出与签名
- `export function htmlToText(html) -> string`
  - 移除注释、`<script>/<style>/<head>/<svg>/<noscript>` 整块、XML 声明、DOCTYPE；
  - `<br>` 与块级标签（`p|div|section|article|h1-6|li|ul|ol|tr|table|blockquote|pre|hr|header|footer|aside|figure|figcaption|body` 的开/闭标签）替换为 `\n`；
  - 其余标签去掉；`decodeEntities` 解码；`\u00a0` → 空格；统一换行；行内多空白压缩为单空格；行首尾空白去除；3 个以上连续换行压成 2 个；最后 trim。
  - 注意：保留章节内的 `<h1>标题</h1>` 文本（`epubParser` 生成的章节 `content` 会包含标题行 + 正文段落，测试以此为准）。
- `export function extractHtmlTitle(html) -> string` — 依次尝试 `h1`、`h2`、`h3`、`title` 标签内容（去标签、解实体、压缩空白），截取 ≤120 字符；找不到返回 `''`。

## 调用方式 / 参数 / 返回
```js
import { htmlToText, extractHtmlTitle } from './html.js';
htmlToText('<html><body><h1>第一章</h1><p>雾从港口漫上来。</p></body></html>');
// '第一章\n雾从港口漫上来。'
extractHtmlTitle('<h1>第一章 渡口</h1>'); // '第一章 渡口'
```

## 依赖
`./xml.js`（`decodeEntities`）。被 `books/epubParser.js` 使用；`tests/books.test.mjs` 经 EPUB 夹具覆盖段落文本与无 `<p>` 标签残留。

## 数据流
EPUB spine 的 XHTML 字符串 → `htmlToText` → 章节正文；`extractHtmlTitle` 在目录（nav/NCX）没有该文件标题时作回退。

## 示例
```js
htmlToText('<p>A&nbsp;B</p><script>x()</script><p>C<br>D</p>') // 'A B\nC\nD'
```

## 限制 / 备注
正则式解析：畸形 HTML（未闭合标签、大段内嵌 SVG/CSS）可能残留少量文本或误删；不处理表格排版（单元格只按换行分）；不提取图片 alt/脚注；不保留强调/斜体等语义。对 EPUB 正文提取足够。
