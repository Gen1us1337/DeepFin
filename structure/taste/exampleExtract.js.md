# src/taste/exampleExtract.js

## 职责
从单书口味档案抽取例句库条目（供 `ExamplesStore.replaceForBook` 写入与后续 embedding/检索）：优先 `plot_type_profiles` 的引文，其后文风/结构/内容/雷点引文；按去空白文本去重、跳过过短引文、限制每本数量。纯函数。

## 导出与签名
- `export function extractExamplesFromProfile(profile, meta = {}, { limit = 150 } = {}) -> Array<{ kind, type, text, source, bookTitle }>`
  - `bookTitle = profile.bookTitle || profile.book || meta.title || '未命名'`。
  - 顺序：`plot_type_profiles`（`kind:'plot_type'`，`type=pt.type`）→ `style`（`kind:'style'`，`type=dimension`）→ `structure`（`aspect`）→ `content`（`aspect`）→ `avoids`（`kind:'avoid'`，`type=type`）。
  - `add(kind, type, quote)`：要求 `quote.text` 为字符串；`stripWhitespace` 后长度 ≥6 才收录；去空白文本作为去重 key（同书同句只收一次，保留首次出现的类型）；达到 `limit` 后不再新增；`type` 缺省「未分类」并 trim；`source` 取 `quote.source || ''`；`text` 仅 trim 两端（保留中间空白）。
- 内部 `seen: Set`、`out`。

## 调用方式 / 参数 / 返回
```js
const docs = extractExamplesFromProfile(profile, meta, { limit: 150 });
const saved = await examplesStore.replaceForBook(bookId, docs, { sample: false });
// saved: [{ id:'ex_…', bookId, bookTitle, kind, type, text, source, createdAt, sample:false, vector:null, embeddingModel:null }]
```
`limit` 默认 150（分析管线固定 150；示例数据生成也使用 150）。`type` 会作为 BM25 索引文本的一部分（`ExampleSearch` 中 `type + ' ' + text`），因此按情节类型关键词也能搜到对应例句。

## 依赖
`./validate.js`（`stripWhitespace`）。被 `taste/analyzer.js`、`taste/demo.js` 使用；`tests/pipeline.test.mjs` 验证顺序、去重、过短跳过。

## 数据流
`profile`（已通过 02 清洗、引文已校验）→ 抽取 `{kind,type,text,source,bookTitle}` 文档 → `ExamplesStore.replaceForBook` 生成带 id 的记录（向量为 null）→ 可选 `embedding.embed` 后 `attachVectors`。示例书的例句 `sample:true` 由 `replaceForBook` 的 `sample` 参数控制，不在这里标记。

## 示例
```js
extractExamplesFromProfile(profile)[0];
// { kind:'plot_type', type:'克制留白', text:'他没有回头，只把船票放在柜台上。', source:'第 2 章', bookTitle:'雾港来信' }
```

## 限制 / 备注
只依赖 `profile` 中已校验的引文（不再跑原文校验器）；`plot_type_profiles` 与其它层重复的同一句只保留一条（更早的 plot_type 类型优先）；过短（去空白 <6 字）的引文不进例句库；`limit` 为硬上限（超出直接忽略）；不保留“来源条目”的其它字段（结论/频次）。

---

## v0.2.0 阶段 2 增补（S3：每条例句带 sceneType + 纳入逐章引文/口吻例句）
- 签名：'extractExamplesFromProfile(profile, meta = {}, {limit = 150, chapterAnalyses = []} = {}) -> Array<{kind,type,text,source,sceneType,bookTitle}>'。
- 顺序：逐章分析引文（'kind:'chapter''，含 'anchor'）→ plot_type → style → structure → content → avoid → pov（'kind:'pov''，type=口吻名，sceneType='氛围'）。去重键为去空白文本，<6 字跳过，每本最多 limit。
- sceneType：逐章引文按 tag（场景枚举直接用；文笔→氛围；结构→转折；情节/人物→该章 'result.sceneType'；雷点→其他；anchor→该章 sceneType）；档案层默认 'plot_type→其他, style→氛围, structure→转折, content/avoid→其他'；统一 'normalizeSceneType'。
- 'chapterAnalyses' 由 analyzer 传入（done 章节记录数组）；整本模式不传 → 行为与原版一致（仅多出 sceneType 字段）。'examplesStore.replaceForBook' 持久化 'sceneType'。
- 测试：'tests/chapter-analysis-v2.test.mjs'（例句带 sceneType、过滤、types.sceneTypes）、真实冒烟（15 条例句 sceneType 齐全）。
