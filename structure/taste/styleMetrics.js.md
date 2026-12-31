# src/taste/styleMetrics.js

## 职责
S1 文笔硬指标（纯本地、确定性、不调用 AI）：`computeStyleMetrics(text)` 从纯文本计算「文笔指纹」——句长（均值/中位/标准差/短句占比/长句占比）、对话占比（引号内）、段落均长、人称频率、标点密度（？！…—；）、比喻词频、成语/文言比例、高频意象词 top8、章末钩子粗分类；`aggregateStyleMetrics` 按字数加权汇总多章；`styleMetricsDigest` 生成给 reduce 提示词的纯文本摘要。

## 导出与签名
- `export const SIMILE_WORDS / CLASSICAL_WORDS / IDIOM_WORDS` — 比喻词表（像/仿佛/宛如/犹如/好似/宛若/好像/如同/似乎/好比/恰似/似的/像是）、文言词表、常见四字成语表（约 150 个）。
- `export function classifyHook(text) -> { type:'question'|'exclamation'|'ellipsis'|'action'|'statement', label:'疑问'|'感叹'|'省略'|'动作'|'陈述', text }` — 取最后非空段落的结尾：？→疑问，！→感叹，…/...→省略，末尾 24 字含动作动词→动作，否则陈述；`text` 为最后一句末 60 字。
- `export function computeStyleMetrics(rawText) -> metrics`：
  ```
  { chars, sentences, paragraphs, dialogueChars, dialogueRatio,
    sentenceLength:{mean,median,std,shortRatio,longRatio},          // short ≤10 字；long ≥30 字
    paragraphLength:{mean}, pronouns:{counts:{我,你,他,她,它,我们,你们,他们,她们,咱们,自己}, total, perK},
    punctuation:{counts:{'？','！','…','—','；'}, perK:{…}, total, densityPerK},
    simile:{count, perK, top:[{word,count}]},
    idiom:{count, classicalCount, ratio, words:[{word,count}]},      // ratio=(成语命中×4+文言词命中)/chars
    imagery:[{word,count}],                                          // 2 字汉字串，去停用词/停用二元组，count≥2，top8
    hook:{type,label,text} }
  ```
  空文本全部为 0 / 空数组；句长标准差为总体标准差（除以 n）；`perK` 为每千非空白字符。
- `export function aggregateStyleMetrics(list) -> metrics | null` — 过滤 `chars>0` 的指标数组，按字数加权平均句长/占比/对话率，求和标点/人称/成语计数并重算 perK；`imagery` 合并后取 top8；`hook` 取最后一个有文本的章节；`chapters` 为参与章节数；空数组返回 `null`。
- `export function styleMetricsDigest(metrics) -> string` — ≤约 600 字摘要（句长/短长句占比/对话占比/段落均长/比喻密度/成语文言比例/标点密度/高频意象/章末钩子），供总评提示词参考。

## 调用方式
```js
import { computeStyleMetrics, aggregateStyleMetrics, styleMetricsDigest } from './styleMetrics.js';
const m = computeStyleMetrics('“信都还在吗？”他问。\n雾……');
const overall = aggregateStyleMetrics(chapterMetricsList);
const digest = styleMetricsDigest(overall);
```

## 依赖
无内部 / 外部依赖。被 `taste/analyzer.js`（逐章/整本统计并写 `styleMetrics.json`、`profile.styleMetrics`、reduce 摘要）、`taste/styleFit.js`（本章指标 + `aggregateStyleMetrics` 作目标）、`tests/chapter-analysis-v2.test.mjs`、`tests/style-enhance.test.mjs` 使用。

## 数据流
章节纯文本（`extractPlainText` 去插图标记）→ `computeStyleMetrics` → `styleMetrics.json { chapters:{index:metrics} }` → `aggregateStyleMetrics(已分析章节)` → `profile.styleMetrics` + `report.md 「文笔指纹」` + `styleMetricsDigest` → 逐章总评/整本 reduce user 末尾。S5 用同函数计算本章指标与目标对比。

## 示例
```js
const m = computeStyleMetrics('雾从港口漫上来。“信都还在吗？”他问！');
m.dialogueRatio // 0.2 左右；m.punctuation.counts['？']===1；m.punctuation.counts['！']===1；m.hook.type==='exclamation'
```

## 限制 / 备注
- 全部为确定性启发式（无分词库）：对话只统计成对引号 `“…”`/`「…」`/`『…』`/`"…"` 内的非空白字符；英文引号不跨行；不配对引号不统计。
- 比喻词表含单字「像」，与「好像/像是」等存在包含关系，按各词独立计数，仅作粗略频次参考（`simile.count` 不保证等于去重后的出现次数）。
- 高频意象是 2 字汉字串（去常见停用字/二元组），不是语义主题；仅当出现 ≥2 次才列出。
- 章末钩子只按最后一句结尾标点/末尾动词粗分，不调用模型。
- 指标对象只含 JSON 可序列化数据（无时间戳），同一文本两次计算完全相等。
