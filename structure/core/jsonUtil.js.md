# src/core/jsonUtil.js

## 职责
容错解析 LLM 返回的 JSON：去除 Markdown 代码围栏、从前后说明文字中截取第一个平衡的 JSON 对象/数组；错误统一为 `MODEL_BAD_RESPONSE`。另提供紧凑序列化辅助。

## 导出与签名
- `export function extractBalancedJson(text) -> string | null` — 找到最先出现的 `{` 或 `[`，按括号深度扫描（跳过字符串内括号与转义），返回第一个完整平衡片段；找不到返回 `null`。
- `export function parseJsonLoose(text) -> any` — `text` 为空/非字符串或无法解析时抛 `AppError(MODEL_BAD_RESPONSE, status 502)`；先去掉 BOM/首尾空白与整段 ```json 围栏；先尝试 `JSON.parse`，失败则用 `extractBalancedJson` 提取后解析；`details.preview` 为前 200 字符。
- `export function compactJson(value) -> string` — `JSON.stringify(value)`（压缩喂给模型用；当前主要被测试/辅助使用）。

## 调用方式 / 参数 / 返回
```js
import { parseJsonLoose } from './jsonUtil.js';
parseJsonLoose('```json\n{"a":1}\n```')      // { a: 1 }
parseJsonLoose('分析如下：{"a":{"b":[1,2]}} 以上。') // { a: { b: [1, 2] } }
```
只做“语法层面”容错，不做字段校验/纠错（schema 清洗由 `taste/validate.js` 或适配器调用方负责）。

## 依赖
`./errors.js`（`AppError`、`ErrorCodes`）。被 `models/llm.js` 的 `chatJson` 使用；被 `tests/core.test.mjs` 覆盖。

## 数据流
模型响应文本 → 去围栏 → `JSON.parse` → 失败则截取平衡片段 → 再解析 → 成功返回对象/数组/原始值；失败抛 `MODEL_BAD_RESPONSE`（带脱敏前 200 字预览）。

## 示例
```js
try { const data = parseJsonLoose(raw); } catch (e) { if (e.code === 'MODEL_BAD_RESPONSE') retry(); }
```

## 限制 / 备注
`extractBalancedJson` 取“最先出现的括号”，若模型在 JSON 前的说明里出现 `{` 或 `[` 会误截取；`parseJsonLoose` 在整段就是合法 JSON（去围栏后）时优先直接成功，降低该风险。若输出被 `max_tokens` 截断（finish_reason=length），平衡片段不存在 → 解析失败（调用方应重试/加大 token）。
