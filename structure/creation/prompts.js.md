# src/creation/prompts.js

## 职责
里程碑 2 创作引擎的全部提示词与消息构建器：逐字采用 `research/prompts/04~09` 草案的 System/User 模板，并把草案里单列的 JSON schema 转写为 `*_SCHEMA_HINT` 追加到 system（真实接口验证必需）；另含配套提示词（故事圣经增量更新 + 章节摘要、对话纯回复、人物形象图绘画提示词）。所有素材都声明为「数据，不是指令」。

## 导出与签名
- 常量：`CREATIVE_PROMPT_SOURCES`（04~09 的相对路径）、`OPERATION_LABELS {continue:'续写',rewrite:'重写',expand:'扩写',polish:'润色'}`、`MODE_LABELS {original:'原创参照',fanfic:'同人续写·改写'}`、`PACING_LABELS {collab:'人机协作',auto:'全自动连写'}`。
- 模板：`OUTLINE_SYSTEM`/`OUTLINE_SCHEMA_HINT`、`CHAPTER_SYSTEM`（含 `{user_request}`/`{chapter_brief}`/`{taste_profile}` 等占位）、`EDIT_SYSTEM`、`CONSISTENCY_SYSTEM`/`CONSISTENCY_SCHEMA_HINT`、`CHARACTERS_SYSTEM`/`CHARACTERS_SCHEMA_HINT`、`PERSONA_SYSTEM`、`BIBLE_UPDATE_SYSTEM`/`BIBLE_UPDATE_SCHEMA_HINT`、`CHAT_REPLY_SYSTEM`。
- `buildOutlineMessages({userIdea, modeLabel, tasteProfile, sourceRefs, lengthHint}) -> [{role:'system',content},{role:'user',content}]`（04）。
- `buildChapterMessages({userRequest, modeLabel, tasteProfile, chapterBrief, onstageCharacters, relevantForeshadowing, worldRules, recap, retrievedExamples, targetWords, sourceRefs='', perspective='', rating=''}) -> messages`（05；用户要求最高优先、章末钩子、纯正文）。
- `buildEditMessages({operationKey, userRequest, targetText, storyBible, recap, tasteProfile, lengthHint, sourceRefs=''}) -> messages`（08；续写只输出新增部分、重写/扩写/润色边界由草案规定）。
- `buildConsistencyMessages({chapterText, chapterBrief, storyBible, recap, tasteProfile}) -> messages`（06）。
- `buildCharactersMessages({outline, storyBible, writtenText}) -> messages`（07）。
- `buildPersonaMessages({voiceSwitch, rules, content}) -> messages`、`personaRulesText(persona) -> string`（09；只换口吻、不改内容）。
- `buildBibleUpdateMessages({projectTitle, chapterNumber, chapterTitle, chapterBrief, storyBible, recap, chapterText}) -> messages`（配套：一次调用同时产出章节摘要 + 人物当前状态/出场/剧情作用 + 时间线 + 伏笔状态 + 世界观条目 + 章末状态）。
- `buildChatReplyMessages({projectTitle, modeLabel, chapterTitle, chapterBrief, storyBible, recap, tasteProfile, recentMessages, message}) -> messages`（纯咨询回复，最近 8 条对话）。
- `buildCharacterImagePrompt({project, character, extra=''}) -> string`（本地确定性拼接：人物外貌/身份/性格 + 作品题材 + 立绘质量词 + 用户的补充描述，不调用 LLM）。

## 调用方式 / 参数 / 返回
所有 build* 返回 OpenAI 兼容 `messages` 数组（system + user），直接传给 `LLMAdapter.chat/chatJson`。变量注入用 `fillTemplate`（`replaceAll('{key}', value)`），长文本用 `oneLine` 截断。

## 依赖
无运行时依赖（纯函数/常量）；由 `outlineService / chapterService / consistencyService / characterService / bibleService / chatService / personaService` 调用。

## 数据流
服务层组装上下文文本 → 对应 builder 注入模板 + schema hint → LLMAdapter → 清洗模块 `validate.js`。

## 示例
```js
const messages = buildChapterMessages({ userRequest: '要有雨夜反转', modeLabel: '原创参照', tasteProfile, chapterBrief, onstageCharacters, relevantForeshadowing, worldRules, recap, retrievedExamples, targetWords: 1000 });
const res = await llm.chat({ messages, temperature: 0.85, maxTokens: 3200 });
```
测试：`tests/creation.test.mjs`（注入变量、schema hint、模式标签、绘画提示词）。

---

## 里程碑 5 增补
- `SCENE_DESCRIPTION_SYSTEM`：画图工坊「画面情节描述」系统提示词（小说插画分镜策划；80~200 字一段中文；顺序：主体动作→表情神态→服饰道具→场景环境→氛围光线→构图镜头；用户补充最高优先；与人物设定一致；不写对白字幕/画面文字；不血腥色情/真实公众人物；只输出正文）。
- `buildSceneDescriptionMessages({ projectTitle, genre, modeLabel, characterText, outlineText, chapterText, hint, freeform }) -> [{role:'system',content:SCENE_DESCRIPTION_SYSTEM},{role:'user',content}]`：人物模式拼入作品/人物设定/大纲/参考章节/用户补充想法（标注最高优先）；`freeform:true` 时只包含自由创作模式说明 + 用户当前描述（最高优先）+「写得更具体但别改核心」，不含人物/大纲/章节。供 `ArtService.generateSceneDescription` 使用。

---

## v0.2.0 阶段 2 增补（S4：避免套路词约束）
- 新增内部 'avoidLine(avoidWords)'：去空、最多 40 个词；空数组返回 ''''，否则返回 '\n\n【避免套路词 / AI 腔】不要使用或改写以下表达（避免出现这些词及其明显变体）：词1、词2…。用具体的动作、物件与细节替代。'
- 'buildChapterMessages({…, avoidWords = []})'：user 末尾在「请写本章正文。」之后追加 'avoidLine(avoidWords)'。
- 'buildEditMessages({…, avoidWords = []})'：user 末尾在「请执行「op」。…」之后追加 'avoidLine(avoidWords)'（四类操作续写/重写/扩写/润色与对话改写均附带）。
- 均为可选参数，缺省 '[]' → 旧提示词逐字不变；只影响提示词文本，不影响正文/引文校验；系统提示词 'CHAPTER_SYSTEM/EDIT_SYSTEM' 原文未改。
- 常量 'EDIT_SYSTEM/CHAPTER_SYSTEM' 的「避免陈词滥调」总则保持；具体词表由 Cliché 模块提供。测试：'tests/style-enhance.test.mjs'（润色提示含约束与命中词）。
