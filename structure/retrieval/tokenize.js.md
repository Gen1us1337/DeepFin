# src/retrieval/tokenize.js

## 职责
本地关键词检索用的中英文分词：连续汉字串切为二元组（bigram），单字保留（非停用词），英文/数字转小写整词；过滤中文停用词与常见停用二元组。无第三方词典依赖。

## 导出与签名
- `export const STOPWORDS`（冻结 Set）— 中文单字停用词（虚词/代词/量词/动词等，如 `的 了 和 是 在 我 你 他 她 它 们 这 那 … 说 道`）。
- `export const STOP_BIGRAMS`（冻结 Set）— 常见停用二元组（`我们 你们 他们 这个 那个 什么 因为 所以 但是 然后 如果 已经 一个 一些 起来 出来 之中 之后 …`）。
- `export function tokenize(text) -> string[]` — 小写化后按正则 `[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+|[A-Za-z0-9]+` 提取 run：
  - 非汉字 run：长度 ≥2 或非纯单个数字 → push 小写整词（单个字母忽略）；
  - 单汉字：非 `STOPWORDS` 才保留；
  - 多汉字：对相邻两字生成 bigram；跳过 `STOP_BIGRAMS` 以及“两字都是 STOPWORDS”的组合（例如 `的船` 保留、`我们` 跳过）。
- `export function tokenizeQuery(query) -> string[]` — 同 `tokenize`（独立导出便于将来扩展同义词/查询改写）。

## 调用方式 / 参数 / 返回
```js
import { tokenize } from './tokenize.js';
tokenize('修罗场里，她递出半枚船票。Hello 2026');
// ['修罗','罗场','船票','hello','2026', …]（还含 '场里','里她','她递','递出','出半','半枚' 等二元组）
```

## 依赖
无内部/外部依赖。被 `retrieval/bm25.js` 作为默认 `tokenizer` 使用；`tests/retrieval.test.mjs` 覆盖停用词、二元组、标点、英文小写。

## 数据流
查询/文档文本 → 小写化 → 正则 run 切分 → bigram/整词 → 过滤停用词 → 词项数组（BM25 建索引、打分使用）。

## 示例
```js
tokenize('我们什么也没有说').includes('我们'); // false
tokenize('Hello DeepFin').includes('deepfin'); // true
```

## 限制 / 备注
无词干化/同义词/拼音；中文二元组会产生一定噪声（如跨词的 `场里`），BM25 的 IDF 会压低常见组合；单字停用词仅过滤独立成 run 的单字，不剔除 bigram 中的一侧；英文仅整词匹配（不拆 CamelCase）；不处理全角/半角归一化（全角字母/数字不被 `[A-Za-z0-9]` 匹配——会按非 run 丢弃）。
