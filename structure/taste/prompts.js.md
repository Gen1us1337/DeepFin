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

---

## v0.2.0 阶段 2 增补（逐章分析 / 逐章总评提示词 + S2 字段）
- 'STYLE_DIMENSIONS'（10 个）：叙事人称与视角 / 叙述速度 / 句法节奏 / 词汇层 / 修辞偏好 / 描写配比 / 对话风格 / 情绪基调 / 留白程度 / 感官偏好。
- 'REDUCE_SCHEMA_HINT' 末尾追加可选 'style_scores'（dimension/score/weight/evidence/quotes）与 'pov_styles'（name/type/evidence/examples）字段说明及「加分项（可选）」要求；旧 mock/旧输出不含这两字段时 'sanitizeBookProfile' 返回空数组，旧测试不受影响。
- 'buildReduceMessages({…, metricsDigest = ''})'：'metricsDigest' 追加在「请汇总成单书口味报告，输出 JSON。」之后（不破坏 mock 对 JSON 起止标记的解析）；整本 map 无变化。
- 新增 'CHAPTER_SYSTEM'（逐章分析师；逐章输出、不得跨章引文、逐字照抄、sceneType/tag 枚举、anchor 可选）与 'CHAPTER_SCHEMA_HINT'（'{chapters:[{index,title,summary,sceneType,plotPoints,characters,plotTypes,style,structure,cautions,quotes:[{text,tag}],anchor?}]}'）。
- 'buildChapterAnalysisMessages({bookTitle, author, chapters:[{index,label,title,text}], existingProfile, userSupplement, metricsDigest})'：system = CHAPTER_SYSTEM + schema + 可选 digest + 'injection(...)'；user 含书名/作者/本次章节数（多章时「短章合并批次：index=…；必须逐章分别输出，引文不得跨章」）与 '=== 章节 index=N | 第 N 章 · 标题 === … === 章节结束 index=N ===' 块，结尾「请按 system 的要求，逐章输出 JSON。」。
- 新增 'CHAPTER_REDUCE_SYSTEM'（10 条规则：合并同类项/逐字引文/全局特征/雷点/overall≤60 字/用户补充优先/style_scores 10 维/pov_styles/严格 JSON）与 'CHAPTER_REDUCE_SCHEMA_HINT'（style/structure/content/avoids/plot_type_profiles/style_scores/pov_styles/user_supplement_applied）。
- 'buildChapterReduceMessages({bookTitle, chapterResults, basedOn, totalChapters, existingProfile, userSupplement, metricsDigest})'：user 含「参与总评的章节数：N / 全书 M 章」、'逐章分析记录（JSON 数组）：\n…'、结尾「请汇总成单书口味报告（逐章总评），输出 JSON。」。
- mock 识别标记：逐章 system 含「你是一位严谨的小说逐章分析师」；逐章总评 system 含「逐章分析记录」+「小说口味分析师」（不含整本 02 的「分块抽取结果」原句）。
- 测试：'tests/chapter-analysis-v2.test.mjs'（prompts 用例、提示词内容断言）、'tests/style-enhance.test.mjs'（S2/S6 经 mock 走此结构）。

## v0.3.0 增补（固定前缀 / 紧凑 schema / slin 上下文 / digest 后置）
- 新增 CHAPTER_PROMPT_VERSION='v0.3.0-chapter-batch-v2-slim-schema' 与 formatExistingProfileSlim(globalProfile,{maxChars=420})：只取总体风格/内容偏好/雷点/结构偏好/情节类型偏好/避免写法等短字段压缩成文本，超长截断。
- CHAPTER_SYSTEM / CHAPTER_SCHEMA_HINT 改为紧凑逐章 schema：{chapters:[{index,summary≤50,sceneType,plotPoints[1–3]≤25,characters≤4,plotTypes[1–3]≤12,style[1–2]≤30,structure[1–2]≤30,cautions[0–2]≤25,quotes[1–2]≤30,anchor?≤30}]}；要求必须且只能返回该 JSON 对象、chapters 恰好包含本批每个 index 一次、不得遗漏/多出/跨章引文、引文逐字照抄。
- buildChapterSystemPrompt({bookTitle,author,tags,existingProfile,userSupplement,slimContext})：固定 system（规则+schema+版本+本书固定信息书名/作者/标签+注入画像/补充）；slim 时画像截 420、补充截 300；不含章节/滚动摘要/统计/时间戳（缓存友好）。新增导出 buildChapterAnalysisMessages({...,chapters,existingProfile,userSupplement,metricsDigest,rollingSummary,slimContext})：messages[0]=固定 system，messages[1]=滚动摘要 → 本批章节块（=== 章节 index=N | 第 N 章 · 标题 === … === 章节结束 index=N ===）→ 本批文笔硬指标 formatMetricsDigest(...,{maxChars: slim?360:...}) → 输出指令。
- buildChapterReduceMessages：metricsDigest 从 system 移到 user 最末（JSON 记录 + 请汇总指令之后），system 固定；新增 rollingSummary 放在 user 前部；user 仍含“逐章分析记录（JSON 数组）：”与参与章节数。
- formatMetricsDigest(metrics,{maxChars})：可截断的硬指标摘要；仍输出文笔硬指标段；调用方负责放在 user（system 不拼）。
- 注意：mock 测试的 reduce JSON 解析边界依赖“JSON 后紧跟 \n\n请汇总成单书口味报告”，digest 放在该指令之后；改动顺序需同步 mock。

---

## v0.4.0 增补（评分加权规则 / 校准注入 / 问卷提示词）
- `GLOBAL_SYSTEM` 新增规则 9（评分加权：4–5 星权重更大 ≈1.5–2 倍，1–2 星作为雷点/反例，未评分中性 1.0，note 优先于模型推断）与规则 10（问卷参考优先级：书籍为主、问卷补充、用户补充最高）。
- `formatExistingProfile(global)` 保留 `questionnaire_summary / provisional / source`；`formatExistingProfileSlim` 追加 `问卷补充（仅供参考）：…`（仍受 maxChars 420 截断）。
- 新增 `formatCalibrationFeedback(feedback) -> string`：把 verdict='down' 的旧结论格式化为「用户校准反馈」文本（target 中文名，最多 30 条；无 down 返回 ''）。
- `buildMapMessages / buildReduceMessages / buildChapterAnalysisMessages / buildChapterReduceMessages` 新增可选 `calibration` 参数：追加在 user 消息末尾（不进入 system，保持逐章会话固定前缀）。
- `buildGlobalMessages({bookReports, userSupplementGlobal, questionnaire})`：新增 `questionnaire` 种子摘要段（【问卷参考（书籍为主、问卷补充、用户补充优先）】）；保留「已有单书口味报告（JSON 数组）：」标记以兼容 mock/测试。
- 新增 `QUESTIONNAIRE_SYSTEM`（以「你是一位用户偏好分析师」开头，复用 03 输出 schema 与 `taste.global` 任务）与 `buildQuestionnaireMessages({summary, answers, questionnaire})`。
- 相关测试：`tests/v040-taste-enhance.test.mjs`（校准注入位置、全局评分规则、问卷提示词）。

