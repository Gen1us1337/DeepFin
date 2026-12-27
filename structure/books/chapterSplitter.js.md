# src/books/chapterSplitter.js

## 职责
TXT 章节切分：识别章节标题行（中文章节/卷/节/回/部/篇/集、`Chapter N`、序章/楔子/番外等），把正文分组为章节；无标题时按长度回退；超长单章再按段落/句末细分；纯函数、无 I/O。

## 导出与签名
- `export function matchChapterHeading(line) -> { title:string } | null` — 去首尾空白并去掉开头 `#`；长度 >40 或含 `。，；` 的句子不算标题。模式（`HEADING_PATTERNS`）：
  1. `^第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章卷节回部篇集](?:[\s　:：、.．·\-—]+.{0,32})?$`
  2. `^chapter\s*(?:\d+|[ivxlcdm]+)(?:[\s:：.\-—]+.{0,32})?$`（忽略大小写）
  3. `^(?:序章|序言|楔子|引子|前言|后记|尾声|终章|番外)(?:[\s　:：、.．·\-—]+.{0,30})?$`
  4. `^\d{1,3}[、.．]\s*\S.{0,28}$`
  （`第[CN_NUM]+[章卷节回部篇集]` 中间允许空白，支持「第 12 卷 风起」。）
- `export function splitByLength(text, chunkChars = 3000, baseTitle = '正文') -> Array<{title, content}>` — 按段落聚合到 `chunkChars`；超长段落在句末标点（`。！？!?；;…」”"`）处切分，否则硬切；多块标题为 `baseTitle（1）`、`baseTitle（2）`…；单块保留 `baseTitle`。
- `export function splitChapters(text, { fallbackChunkChars = 3000, fallbackThreshold = 6000, subdivideOver = 15000 } = {}) -> { chapters: Array<{title, content, synthesized?}>, usedHeadings: boolean, headingCount: number }`
  - 规范化换行/去 BOM；空文本 → `{chapters:[], usedHeadings:false, headingCount:0}`。
  - 按 `matchChapterHeading` 找到的标题行分组：标题前的非空内容成为「卷首」章节（`synthesized:true`）；空内容章节丢弃；有标题章节的正文超过 `subdivideOver` 时用 `splitByLength` 细分；同名标题且有正文时保留为多章。
  - 没有任何标题行：文本 ≤`fallbackThreshold` → 单章「正文」；否则 `splitByLength` 后标题为「第 N 部分」（`usedHeadings:false`）。

## 调用方式 / 参数 / 返回
```js
import { splitChapters } from './chapterSplitter.js';
const { chapters, usedHeadings } = splitChapters(text);  // chapters: [{title, content}]
```
`content` 不含标题行；调用方（`parseTxt`）据此设置 warnings（未识别标题 → 按长度回退）。`chapter.index` 不在此模块设置，由 `BookStore.create` 生成。

## 依赖
无内部/外部依赖。被 `txtParser.js` 使用；`tests/books.test.mjs` 覆盖标题模式（含空格）、卷首、空章、重名章、回退切分与 `splitByLength`。

## 数据流
解码后的整本 TXT 文本 → 逐行扫描标题 → 分组/细分 → 章节数组（顺序保持原书顺序）。

## 示例
```js
splitChapters('卷首语\n\n第一章 开始\n正文。\n\n第二章 继续\n正文二。').chapters
// [{title:'卷首',content:'卷首语',synthesized:true},{title:'第一章 开始',content:'正文。'},{title:'第二章 继续',content:'正文二。'}]
```

## 限制 / 备注
标题识别基于行首文本与长度/标点启发式：标题行若含句读标点或超过 40 字会被当作正文；没有标题的纯文本只能按长度回退；每行一个标题的网文格式效果最佳。`fallbackThreshold` 与切分大小可通过参数调整，但 `txtParser` 使用默认值。
