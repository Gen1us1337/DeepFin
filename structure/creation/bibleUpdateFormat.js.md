# src/creation/bibleUpdateFormat.js

## 职责（v0.5.3 新增）
手动全量「更新故事圣经与摘要」的固定纯文本格式规范与本地机械解析器（不解析 JSON、不执行模型给出的键名/指令）。模型只负责按固定段/列填文本，写入结构由本地决定。

## 导出常量
- `BIBLE_FULL_START = '<<<BIBLE_FULL_UPDATE>>>'`、`BIBLE_FULL_END = '<<<END_BIBLE_FULL_UPDATE>>>'`。
- `BIBLE_FULL_SECTIONS = ['章节摘要','人物更新','新人物','时间线','伏笔','世界观','全书摘要']`。
- `BIBLE_FULL_FORMAT_SPEC`：注入 `BIBLE_FULL_UPDATE_SYSTEM` 的格式说明（固定段名/列数/分隔符/枚举/长度与规则）。

## 格式
```
<<<BIBLE_FULL_UPDATE>>>
[章节摘要]               每行 3 列：章号|章节摘要(≤400)|章末状态(≤240)；每个已写章节恰好一行
[人物更新]               每行 6 列：姓名|当前状态|出场章节|剧情作用|详述|关系；姓名须在现有故事圣经（含别名）
[新人物]                 每行 9 列：姓名|定位|身份|当前状态|出场章节|剧情作用|详述|外貌|关系
[时间线]                 每行 3 列：时间|事件|章号（正整数）
[伏笔]                   每行 4 列：内容|埋设章|回收章|状态（planned/planted/advanced/resolved）
[世界观]                 每行 2 列：标题|内容
[全书摘要]               可选一段（不含 |，≤600）
<<<END_BIBLE_FULL_UPDATE>>>
```
- 行内用半角 `|` 分列；值内不得含 `|` 或换行（并列用顿号/分号）；出场章节、外貌按顿号/分号切分；关系格式「对象：关系」多条用分号。

## parseBibleFullUpdateText(text, { chapterNumbers, existingNames })
- 返回 `{ ok, errors:[], warnings:[], data:{ chapters:[{chapterNumber,summary,endingState}], update:{ characters:[], timeline:[], foreshadowing:[], worldEntries:[] }, bookSummary } }`。
- 强制失败（`ok:false`）：缺起始标记 / 缺 `[章节摘要]` 段 / `chapterNumbers` 任一已写章缺摘要或章末状态为空。调用方（BibleService._runFullUpdate）据此抛 502 `MODEL_BAD_RESPONSE`，整次不落盘。
- 坏行（列数不符）、未知段、段外内容、未写章号、重复章号、空摘要行、非法状态/章号 → 忽略该行并入 `warnings`。
- `[人物更新]` 姓名不在 `existingNames` → warning 忽略（新人物只能写 `[新人物]`）；`[新人物]` 已存在 → warning 忽略。
- 长度上限：summary 400、endingState 240、currentState 300、plotFunction 200、detailed 800、relations 120、identity 120、appearance 80、time 80、event 300、content 240、setup/reveal 30、world title 80/content 600、bookSummary 600；trim 后截断。
- 不读取/不解析 JSON；Markdown 围栏/散文无起始标记 → `ok:false`。

## 依赖与数据流
- 被 `prompts.js`（`BIBLE_FULL_UPDATE_SYSTEM`、`BIBLE_FULL_FORMAT_SPEC`）与 `bibleService.js`（`_runFullUpdate`）引用。
- 数据流：全部已写章节正文 + 完整大纲 + 现有圣经/摘要 → 模型纯文本 → `parseBibleFullUpdateText` → `store.mutateSummary`（覆盖已写章节摘要 + bookSummary）+ `store.mutateBible(mergeBibleUpdate(..., {source:'full_update'}))`（保留 id/图片/history、时间线/世界观/伏笔/人物本地去重）。
