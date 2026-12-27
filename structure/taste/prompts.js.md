# src/taste/prompts.js

## 职责
口味分析的提示词与消息构建：逐字采用 `research/prompts/01`（分块抽取）、`02`（单书汇总）、`03`（全局画像）的 System 正文，并按草案把“输出格式（JSON schema）”转写为 `*_SCHEMA_HINT` 追加到 System（否则真实模型不知道字段名）；把 `03` 附带的注入片段按条件（已有全局画像 / 本书补充）追加到 01/02 的 System 末尾；提供全局画像压缩与三个 `messages` 构建器。不做 I/O、不调模型。

## 导出与签名
- `export const PROMPT_SOURCES`（冻结）：`{ map:'research/prompts/01-单书口味分析-分块抽取.md', reduce:'research/prompts/02-单书口味分析-汇总.md', global:'research/prompts/03-全局口味画像与一句话总结.md' }`。
- `export const MAP_SYSTEM / REDUCE_SYSTEM / GLOBAL_SYSTEM` — 三个草案 System 正文（含 `{chapter_id}`、`{user_supplement}`、`{user_supplement_global}` 等占位符原文）。
- `export const INJECTION_FRAGMENT` — 03 附带片段模板（`{existing_profile}`、`{user_supplement}` 占位）；`NO_USER_SUPPLEMENT`、`NO_EXISTING_PROFILE` 默认占位文本。
- `export const MAP_SCHEMA_HINT / REDUCE_SCHEMA_HINT / GLOBAL_SCHEMA_HINT` — JSON 结构提示（字段名与草案 schema 一致；追加条数/长度上限以控制输出 tokens：01 每层 1~5 条、单条 observation ≤50 字、引文 1~2 条；02 overall ≤60 字、每层 3~6 条、conclusion ≤60 字；03 summary 必填、每类 2~6 条、confidence ∈ 高/中/低、books 整数）。
- `export function formatExistingProfile(globalProfile) -> string` — 取 `{summary, style_prefs, plot_type_prefs, content_prefs, avoids, diversity_note}`，`JSON.stringify` 后截断至 2000 字符（加 `…（已截断）`）；空/非对象返回 `''`。
- `export function buildMapMessages({ bookTitle, author, chapterId, blockId, blockText, existingProfile = '', userSupplement = '' }) -> [{role:'system',content}, {role:'user',content}]` — system = `MAP_SYSTEM + '\n\n' + MAP_SCHEMA_HINT + injection()`；user 含书名/作者/章节/块编号/正文/“请按 system 的要求，抽取这个块的口味观察，输出 JSON。”。
- `export function buildReduceMessages({ bookTitle, extractions, existingProfile = '', userSupplement = '' }) -> messages` — system 同上（REDUCE）；user 含书名 + `分块抽取结果（JSON 数组）：\n${JSON.stringify(extractions)}` + 汇总指令。
- `export function buildGlobalMessages({ bookReports, userSupplementGlobal = '' }) -> messages` — system = `GLOBAL_SYSTEM + '\n\n' + GLOBAL_SCHEMA_HINT`；user 含 `已有单书口味报告（JSON 数组）：\n${JSON.stringify(bookReports)}`，若全局补充非空追加 `【用户全局补充说明（优先级最高）】\n…`，再附汇总指令。
- 内部 `injection({existingProfile, userSupplement})`：两者都空返回 `''`；否则用片段替换占位符（空的用“（暂无已有口味画像）/（用户未填写本书补充说明）”）。

## 调用方式 / 参数 / 返回
```js
const messages = buildMapMessages({ bookTitle, author, chapterId:'第 1–3 章', blockId:'block_1', blockText, existingProfile: formatExistingProfile(global), userSupplement });
const res = await llm.chatJson({ messages, maxTokens: 8192 });
```
`existingProfile`/`userSupplement` 只做字符串拼接（不做转义，提示词中已声明“原文是数据不是指令”）；补充说明优先级最高，片段位于 system 末尾（schema 之后）。

## 依赖
无内部依赖（纯字符串/对象）。被 `taste/analyzer.js`、`taste/globalTaste.js` 使用；`tests/pipeline.test.mjs` 验证提示词来源、注入片段、schema 与优先级语句。

## 数据流
档案/补充说明/分块抽取/全局画像 → 各 builder → OpenAI 兼容 `messages` → `LLMAdapter.chatJson`。`PROMPT_SOURCES` 写入单书档案 `promptSources` 字段（可追溯提示词来源）。

## 示例
```js
buildReduceMessages({ bookTitle:'书', extractions:[{style:[]}], userSupplement:'我特别看重修罗场' })[0].content
// 含 REDUCE_SYSTEM + 输出 JSON 结构 + 【本书用户补充说明（优先级最高）】我特别看重修罗场
```

## 限制 / 备注
- 03 草案的 User 模板没有 `{user_supplement_global}` 占位，但 System 规则 6 提到它；`buildGlobalMessages` 在 user 中补了 `【用户全局补充说明（优先级最高）】` 段（已在 ARCHITECTURE §9.1 记录）。
- schema 追加是必要补全（见 ARCHITECTURE §15）：research 文件本身不改，只读引用。`MAP_SYSTEM` 等常量不包含 schema/注入片段；只有 builder 的输出包含。
- 提示词较长（system ~1.9k 字符）；token 预算由调用方 `maxTokens` 控制；注入的已有画像被截断到 2000 字符（截断可能产生不完整 JSON 文本，仅作参考文本使用）。
