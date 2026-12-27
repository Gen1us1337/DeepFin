# src/taste/chunker.js

## 职责
把书籍章节聚合成口味分析用的文本块：约 `chunkTargetChars`（默认 7000）字/块、上限 `chunkMaxChars`（默认 10000）；按章节边界断块，单章过长时按段落/句末切分；除首块外每块开头加“上一块末尾 `chunkOverlapChars`（默认 350）字 + `\n……\n`”的上下文重叠；生成块编号与章节标签。纯函数。

## 导出与签名
- `export function chapterRef(index, title) -> string` — `第 ${index+1} 章`，若标题存在、不是以 `第 N 章/节/回/卷` 开头、不是「正文/卷首」，追加 ` · 标题`（>24 字截断加 `…`）。用于单章块/长章的 `chapterId` 展示。
- `export function buildBlocks(chapters, { targetChars = 7000, maxChars = 10000, overlapChars = 350 } = {}) -> Array<{ blockId, chapterId, chapterStart, chapterEnd, text, charCount }>`
  - 参数夹取：`target = max(500, targetChars)`、`max = max(target, maxChars)`、`overlap = clamp(overlapChars, 0, floor(target/2))`。
  - 遍历章节（用 `ch.index`；缺省用数组下标）：跳过空内容；单章内容长度 > max → `splitLongText(content, target)`（段落聚合，超长段落按句末标点 `。！？!?；;…」”"` 在 55%~100% target 内找切点，否则硬切）后每片一块（chapterStart=chapterEnd=该章 index，chapterId=`chapterRef`）；否则聚合连续章节直到累计 ≥target 或再加入会超过 max（遇到超长章节则 break 留给下轮）。
  - 块标签：单章 `chapterRef(first)`；跨章 `第 ${first+1}–${end+1} 章`。
  - 块输出：`blockId = block_${序号}`（从 1 开始）、`text = prefix + body`（非首块且 overlap>0 时 prefix=`prevTail + '\n……\n'`；`prevTail = body.slice(-overlap)` —— 注意是上一块 body 的末尾，不含前缀）、`charCount = text.length`。因此非首块长度最多约 `max + overlap + 4`。
- 内部 `splitLongText(text, targetChars)`。

## 调用方式 / 参数 / 返回
```js
const blocks = buildBlocks(chapters, { targetChars: 7000, maxChars: 10000, overlapChars: 350 });
// [{ blockId:'block_1', chapterId:'第 1–3 章', chapterStart:0, chapterEnd:2, text:'…', charCount: 9022 }, …]
```
由 `BookAnalyzer._run` 传入 `settings.retrieval` 的三个参数；`blockId/chapterId/chapterStart/chapterEnd` 写入 `extractions.json` 记录与日志。

## 依赖
无内部/外部依赖；不读写文件。被 `taste/analyzer.js` 使用；`tests/pipeline.test.mjs` 覆盖聚合、`maxChars` 上限、重叠前缀、超长章切分、空章节跳过。

## 数据流
`chapters.json` 数组 → 聚合成块 → 每块生成 01 提示词 user 消息中的 `{chapter_id}`、`{block_id}`、`{block_text}` → 模型抽取 → 引文校验对照整本书原文（不依赖块边界/重叠文本）。

## 示例
```js
buildBlocks([{index:0,title:'第1章',content:'字'.repeat(3000)+'标记0。'}, …5 章], { targetChars:7000, maxChars:10000, overlapChars:300 });
// 2 块：block_1（第 1–3 章，≤10000 字），block_2（第 4–5 章，含 block_1 末尾 300 字重叠前缀）
```

## 限制 / 备注
按字符长度（`String.length`，UTF-16 码元，含标点）而非 token 估算；块大小近似 6–10k 字；重叠为固定字数硬切，可能从句子中间开始（作为上下文提示，不影响引文校验）；`chapters` 为空/全空 → `[]`；跨章块文本以 `\n\n` 连接章节（保持段落）；长章 `splitLongText` 优先段落边界，效果取决于 TXT 是否分行。
