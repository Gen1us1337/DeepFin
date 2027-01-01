# src/taste/clicheWords.js

## 职责
S4「AI 腔 / 套路词检测」：内置一份常见中文网文 / AI 陈词滥调默认词表（实际 99 条，可由设置 `analysis.clicheWords` 增删改、一键恢复默认）；提供确定性全文扫描（长词优先、非重叠计数、上下文片段）与「避免使用这些套路词」提示词约束文本。纯本地，不调用任何模型。

## 导出与签名
- `export const DEFAULT_CLICHE_WORDS` — 冻结数组，实际 99 个词（≤100，无重复，每条 ≤30 字；早期文档写 96 词，以源码为准）；也是 `config/defaults.js` 的 `analysis.clicheWords` 默认值来源。
- `export function normalizeClicheWords(words) -> string[]` — 去空白、去重、丢弃非字符串 / 空串 / 超过 30 字的词，最多 300 条；非数组时回退默认词表。
- `export function scanClicheWords(text, words = DEFAULT_CLICHE_WORDS, { maxContextsPerWord = 3 } = {}) -> { total, distinct, hits }`
  - `total`：命中总次数（非重叠）；`distinct`：命中词数；`hits` 按次数降序、词长降序、字典序：`[{ word, count, contexts:[{before,text,after}] }]`（上下文 before 12 字 / after 16 字，最多 3 条）。
- `export function avoidWordsForText(text, words = DEFAULT_CLICHE_WORDS, { max = 28 } = {}) -> string[]` — 本次文本命中的词（按命中次数）在前，再用词表顺序补足到 `max` 个；用于编辑/生成提示词约束。
- `export function clicheConstraintText(wordList = []) -> string` — 最多 40 个词拼成「【避免套路词 / AI 腔】不要使用或改写以下表达…」；空数组返回 `''`。（creation 层提示词内联同类文案，不直接依赖本函数。）

## 调用方式
```js
import { scanClicheWords, avoidWordsForText } from '../taste/clicheWords.js';
const scan = scanClicheWords('他瞳孔骤缩，嘴角勾起一抹冷笑。', ['瞳孔骤缩', '嘴角勾起一抹', '嘴角勾起']);
// { total: 2, distinct: 2, hits:[{word:'瞳孔骤缩',count:1,contexts:[{before:'他',text:'瞳孔骤缩',after:'，嘴角勾起一抹冷笑。'}]}, …] }
const words = avoidWordsForText(plainText, settings.analysis.clicheWords, { max: 28 });
```

## 依赖
无内部 / 外部依赖（仅 `node:fs` 等均未使用）。被 `config/defaults.js`（默认词表）、`taste/analyzer.js`（逐章记录写 `cliche`）、`creation/chapterService.js`（生成/改写约束 + 章节扫描 API）、`api/routes.js`（默认词表端点、参考书章节扫描）使用。

## 数据流
`settings.analysis.clicheWords`（默认内置）→ `scanClicheWords(章节纯文本)` → 逐章记录 `record.cliche {total, distinct, hits}`（分析时）或 API 实时扫描（`GET /books/:id/chapters/:index/cliches`、`GET /projects/:id/chapters/:cid/cliches`）→ 书页章节行/详情与创作台章节视图展示；`avoidWordsForText` → `buildEditMessages/buildChapterMessages({avoidWords})` 的 user 消息约束段。

## 示例
```js
scanClicheWords('瞳孔骤缩，嘴角勾起一抹笑，瞳孔骤缩', ['瞳孔骤缩', '嘴角勾起一抹', '嘴角勾起']);
// total=3（瞳孔骤缩×2 + 嘴角勾起一抹×1）；「嘴角勾起」被更长的「嘴角勾起一抹」覆盖，不重复计数
```

## 限制 / 备注
- 逐字子串匹配，不做分词 / 变体 / 语义识别；因此词表里的短词（如「雾」「旧钟」）会命中所有子串出现处（E2E 用它们验证命中，默认词表不含这些普通词）。
- 重叠处理：按词长降序扫描，已被更长词覆盖的字符不再计入更短词；相同词不重叠。
- 词表保存在 `settings.analysis.clicheWords`（用户设置层）；上限 300 条 / 每条 30 字（settings 校验），空数组合法但 UI 保存时要求非空、恢复默认走 `GET /taste/cliche-words/default`。
- 扫描只影响提示与展示，不影响正文校验 / 引文逐字校验。

## v0.5.0 增补（去 AI 味 P1）
- `DEFAULT_CLICHE_WORDS` 增补：轻声说/沉声说/缓缓道/轻声/沉声/缓缓地、终于明白/命运的齿轮/命运的棋局/才刚刚开始/心中涌起/心头一震、他不知道的是/声音不大/带着一丝/却带着/似乎明白了什么、空气中弥漫着/仿佛时间停止/嘴角微扬/眉梢一挑/神色复杂/目光落寞（去重后共 123 条，见 chapter-analysis-v2 测试上限 140）。
- 新增 `DEFAULT_CLICHE_PATTERNS`（Object.freeze，17 类高频 AI 味句式/模板说明：不是…而是… / ，带着… / 声音不大，却带着… / 仿佛…一般 / 他感到/他意识到/他知道 / 眼中闪过/嘴角勾起/呼吸一滞/指节泛白 / 心中涌起/心头一震 / 这一刻/终于明白 / 命运齿轮/才刚刚开始 / 他不知道的是… / 空气仿佛凝固 / 连续 3 句以上同构排比 / 段尾总结升华金句 / 每句对话配动作+万能声线）；只作避免提示，不参与正文校验。
- `clicheConstraintText(wordList, {patterns=DEFAULT_CLICHE_PATTERNS})`：词表约束后追加 `【避免 AI 味句式（只作提示，不必机械照删；…）】…`；新增 `clichePatternText(patterns)` 纯函数返回句式串。
- `avoidWordsForText` 逻辑不变（命中词优先进入避免词）。

