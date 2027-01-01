# src/creation/validate.js

## 职责
创作引擎的模型输出清洗：04 大纲、06 一致性、07 人物图鉴、故事圣经增量、章节正文规范化与字数统计。不信任模型字段名（snake/camel 兼容），截断超长文本、补默认值；致命结构缺失（非对象、无可用章节）抛 `MODEL_BAD_RESPONSE`(502)，由服务层重试或失败。

## 导出与签名
- `toText(v,max=500)` / `toMultilineText(v,max=4000)` / `toStrArray(v,{maxItems,maxLen})` / `stripWhitespace(text)`。
- `countWords(text)`：去空白后的字符数（全书字数口径）。
- `stripChapterPrefix(title)`：去掉「第 N 章 / Chapter N」前缀。
- `normalizeChapterContent(text,{title=''})`：去整体代码围栏、去首行 Markdown 标题/「第 N 章」独立标题行/与标题同名的首行、去末尾「（本章完）」「未完待续」与分隔线；不动正文中段。
- `sanitizeOutline(raw,{chapterLength=2500}) -> {outline:{storyCore,mainPlot,characters,world,foreshadowing,volumes:[{title,chapters:[{title,goal,keyEvent,endHook,targetWords}]}],chapterCount},warnings}`；人物 role 归一（主角/核心配角/对手），伏笔 `setup/reveal` 数字转「第 N 章」，章名去前缀；总章节 0 → 抛 `MODEL_BAD_RESPONSE`。`chapterCount` 上限 100、卷上限 20、人物上限 20。
- `CONSISTENCY_TYPES {A:'设定一致性',B:'时间线一致性',C:'情节逻辑',D:'伏笔',E:'风格质量',F:'大纲吻合'}`。
- `sanitizeConsistency(raw,{chapterText}) -> {ok,issues:[{type,typeLabel,category,severity,description,evidence,quote,location,suggestion,quoteVerified}],summary,counts:{blocking,needsFix,suggest}}`；severity 仅 `阻断|需改|建议`；`ok = blocking===0 && needsFix===0`；引文按去空白子串校验写 `quoteVerified` 但保留问题；容忍「无 issues 只有 summary」。
- `sanitizeCharacterExtract(raw) -> {characters:[{name,role,identity,appearance,traits,motivation,flaw,speechTics,relations,arc,appearIn,source}],suggestions:[{character,field,newValue,quote,source}]}`；source 归一 `bible|outline|written`（「正文」→ written）；characters 缺失 → 抛 `MODEL_BAD_RESPONSE`。
- `sanitizeBibleUpdate(raw,{chapterNumber,chapterText}) -> {chapterSummary,endingState,characters,timeline,foreshadowing,worldEntries,warnings}`：摘要为空用正文开头兜底；timeline chapter 非法/越界回落当前章；伏笔状态中文映射为 `planned|planted|advanced|resolved`；容忍 `world_entries` 等蛇形字段。

## 调用方式 / 参数 / 返回
详见上面签名；仅在服务层（OutlineService、ConsistencyService、CharacterService、BibleService、ChapterService）调用，不直接暴露 HTTP。

## 依赖
`../core/errors.js`（`AppError`、`ErrorCodes.MODEL_BAD_RESPONSE`、`VALIDATION_ERROR`）。

## 数据流
LLM JSON/文本 → `LLMAdapter.chatJson/chat` → 本模块清洗 → 服务层落盘（outline/chapter.consistency/story-bible）。

## 示例
```js
const { outline } = sanitizeOutline(res.data, { chapterLength: 800 });
const c = sanitizeConsistency(res.data, { chapterText: chapter.content });
if (!c.ok) warnings.push(c.summary);
```
测试：`tests/creation.test.mjs`。


## v0.4.2 合并收尾增补（sanitizeOutline 不再写死 20 卷/100 章）
- 签名扩展为 sanitizeOutline(raw, { chapterLength = 2500, maxVolumes = Infinity, maxChapters = Infinity } = {})；循环条件 volumes.length < maxVolumes、章节 total >= maxChapters 截断（默认 Infinity 不截断）。
- outlineService.generate 调用时传入 maxChapters = Math.max(100, plannedChapters) 与 maxVolumes = Math.max(20, maxChapters)；其他调用方（测试）默认无上限。

## v0.5.0 增补（人物口吻字段清洗）
- `sanitizeOutline` 人物卡新增 `speechExamples: toStrArray(c.speech_examples ?? c.speechExamples, {maxItems:3,maxLen:120})`、`speechAvoid: toText(c.speech_avoid ?? c.speechAvoid, 120)`；旧数据/缺省为空数组/空串。
- `sanitizeCharacterExtract` 人物同样新增两字段（同样的 snake/camel 兼容、上限）；其余清洗逻辑不变。

