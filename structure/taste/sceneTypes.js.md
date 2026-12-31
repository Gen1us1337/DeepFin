# src/taste/sceneTypes.js

## 职责
S3 场景化例句库的枚举与工具：定义 11 个场景标签，提供别名归一（提示词 / 存储 / 检索 / 测试共用同一套值），以及从章节大纲/标题/用户要求文本粗推断场景（用于写作时优先检索同场景例句）。

## 导出与签名
- `export const SCENE_TYPES = Object.freeze(['开篇','对话','心理','打斗','环境','氛围','转折','冲突','章末钩子','爽点','其他'])`
- `export const DEFAULT_SCENE_TYPE = '其他'`
- `export function normalizeSceneType(value) -> string` — 合法枚举原样返回；空/未识别→「其他」；常见别名映射：钩子/悬念/结尾/章末→章末钩子；对白/对话/交谈/谈判→对话；内心/心理/独白/情绪→心理；战斗/打斗/交手/厮杀/对决→打斗；环境/景物/场景描写/风景→环境；氛围/渲染/意境→氛围；转折/反转/变故→转折；冲突/对抗/争执/危机→冲突；爽点/打脸/高光/爆发→爽点；开篇/开篇钩子/开场→开篇。
- `export function inferSceneTypeFromText(text) -> string|null` — 按 `SCENE_HINTS` 顺序匹配关键词（对话、打斗、心理、环境、氛围、章末钩子、爽点、转折、冲突、开篇），命中返回场景枚举，否则 `null`（不返回「其他」，以便调用方决定是否回退通用检索）。

## 调用方式
```js
normalizeSceneType('对白');            // '对话'
inferSceneTypeFromText('写林晚与周叙白的对话'); // '对话'
inferSceneTypeFromText('普通的过渡段落');        // null
```

## 依赖
无内部 / 外部依赖。被 `taste/validate.js`（章节引文 tag 归一）、`taste/examplesStore.js`（存储与过滤）、`taste/exampleExtract.js`（例句赋 sceneType）、`creation/chapterService.js`（推断当前章场景）、`tests/chapter-analysis-v2.test.mjs` 使用。

## 数据流
章节提示词要求模型输出 `sceneType`（枚举）与 `quotes[].tag`（角色 tag 或场景枚举）→ `sanitizeChapterAnalysisResult` 归一 → 章节记录 → `extractExamplesFromProfile` 为每条例句赋 `sceneType` → `examplesStore.replaceForBook` 存储 → `exampleSearch.search({sceneType})` / `retrieveExamples({sceneType})` 过滤与优先检索；`chapterService._buildContexts` 用 `inferSceneTypeFromText(标题+目标+关键事件+用户要求)` 决定当前章场景。

## 示例
```js
const scene = inferSceneTypeFromText(`${chapter.title} ${chapter.goal} ${userRequest}`);
const ex = await retrieveExamples({ exampleSearch, query, limit: 4, sceneType: scene });
```

## 限制 / 备注
- 推断为关键词启发式，可能误判；`inferSceneTypeFromText` 无命中返回 `null` 时调用方走通用检索。
- 枚举值同时用于存储、过滤与提示词；新增/修改必须同步 `CHAPTER_SCHEMA_HINT`、`validate.normalizeQuoteTag` 的 tag 规则与测试（sceneTypes 测试断言枚举包含关键项）。
- 旧例句（无 `sceneType`）在过滤与统计中按「其他」处理；`povStyles` 例句以「氛围」入库。
