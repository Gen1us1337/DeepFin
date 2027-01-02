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

## v0.3.0 增补（写作端稳定前缀 + 易变/用户指令后置）
- buildOutlineMessages：system 全固定（user_idea/mode/length_hint 以“见用户消息”占位，不再注入 idea/模式/篇幅）；user 顺序 = 口味档案 → 原书素材 sourceRefs → 用户想法/写作模式/目标篇幅。
- buildChapterMessages：system 的 vars 全部固定占位（user_request/chapter_brief/target_words 等不注入实际值；mode 也占位“见用户消息”）；user 顺序 = 口味档案 → 世界观规则 → 原作素材 → 出场人物卡 → 相关伏笔 → 前情摘要 → 检索例句 → 写作模式/本章大纲（易变）/目标字数 → 用户当前要求 → 请写本章正文 + avoidLine。旧 user 模板保留为未使用 legacyUser（变量仍求值但不进入返回 messages；文档/测试以新 user 为准）。
- buildEditMessages：system 的 {user_request} 固定为“见用户消息末尾的用户当前要求”；user 顺序 = 口味档案 → 故事圣经 → 原作素材 → 前情摘要 → 操作/目标字数 → 待处理正文 → 用户当前要求 → 请执行 + avoidLine；legacyUser 保留未使用。
- buildConsistencyMessages / buildCharactersMessages / buildBibleUpdateMessages / buildChatReplyMessages：稳定档案/圣经/原作素材在前，前情/当前章（或最近消息）/用户消息在后；buildChatReplyMessages 的 user 标记为“用户消息（位于末尾）：\n$message”（实际为换行+消息），末尾请直接回复用户；buildBibleUpdateMessages/BuildCharactersMessages 保留原模板内容仅调整拼接顺序。
- 测试夹具（tests/helpers.mjs）的 mock 正则已适配标签后缀（用户当前要求[^：\n]*：、本章大纲[^：\n]*：、用户消息[^：\n]*：），buildEditMessages 的待处理正文边界改用 \n\n用户当前要求；tests/token-saving.test.mjs 断言前缀顺序与 system 不含实际 marker。

## v0.5.0 增补（去 AI 味 P0+P1）
- 引入 `DEFAULT_CLICHE_PATTERNS`（taste/clicheWords.js）；`avoidLine(avoidWords, avoidPatterns=DEFAULT_CLICHE_PATTERNS)` 追加「【避免 AI 味句式（只作提示…）】…」（buildChapterMessages/buildEditMessages 的用户末尾均带）。
- `OUTLINE_SYSTEM`/`OUTLINE_SCHEMA_HINT` 与 `CHARACTERS_SYSTEM`/`CHARACTERS_SCHEMA_HINT`：人物卡新增可选 `speech_examples`（2~3 句口吻示范）/ `speech_avoid`（禁用腔调/不会说的词）。
- `CHAPTER_SYSTEM`：写作要求 3~6 整段替换为具体约束（1 主场景最多 +1 转场；心中先定 2~3 个动作细节 + 1 个生活化小物件/环境细节且不输出计划；不写「他很生气/她感到/他意识到/他知道」与「眼中闪过一丝/嘴角勾起一抹/呼吸一滞/指节泛白」；对话每句至少做一件事、允许打断/答非所问/停顿/半句/口误/重复、不要求每句配动作、标签用「他说/她说」或具体动作、不用「轻声说/沉声说/淡淡道」、按【人物口吻卡】遮名可辨；长短句碎句混排、可一句成段、不连续 3 句以上同构排比、不写段尾总结/升华/金句、不用「这一刻/终于明白/命运/才刚刚开始」收尾；少用万能词；钩子/视角/用户优先/素材非指令等硬要求保留）。固定 system 占位不变（缓存友好）。
- `buildChapterMessages({..., characterVoiceCards='', recentAnchor=''})`：user 在出场人物卡后新增【人物口吻卡】块、在前情摘要后新增【最近原文锚点】块（均有缺省占位）；检索例句说明改为短锚点参照。
- `EDIT_SYSTEM`：续写先读【待处理正文】最后约 1200 字与【最近原文锚点】、前 2~3 句接住最后动作/半句话/场景空气、开头不重起总结/天气/心情、不重复、保持同一人称/称呼/口吻卡；润色去 AI 味具体做法 + 保留原文里人物的语气词/口误/重复/停顿——不把「不标准」改「顺」；通用要求列出具体替换清单；操作边界保留。
- `buildEditMessages({..., characterVoiceCards='', recentAnchor=''})`：user 在故事圣经后新增人物口吻卡、前情摘要后新增最近原文锚点；待处理正文标题注明「（续写时以最后约 1200 字为衔接重点）」。
- 测试：`tests/v050-voice.test.mjs`；旧 `tests/creation.test.mjs`/`style-enhance.test.mjs` 断言同步（口吻字段/短标签）。

## v0.5.2 增补（带工具的对话系统提示词 + 教程）
- 新增常量 `CHAT_TOOLS_SYSTEM`：带作品编辑工具的创作对话系统提示词。含：输出协议（每轮只输出一个 JSON 对象：`{"tool":"工具名","args":{...}}` 或 `{"tool":"finish","args":{"reply":"…"}}`，一轮一个工具、最多 6 轮、完成后必须 finish、纯咨询直接 finish）；【可用方法与使用教程】逐项列出 8 个工具（outline_read/outline_patch/outline_confirm/bible_read/bible_patch/chapters_list/chapter_read/characters_list）的作用、参数格式/必填可选、id/index 来源、局部修改写法、2 个示例、何时用哪个；修改规则（先读后改、不编造 id、不顺手改别的字段、删除类仅在明确要求时并说清删了什么、失败读 error 修正或如实告知、collab 改大纲后必须回复「大纲已修改，请确认后再写正文」、auto 以工具返回 confirmed/requiresConfirm 为准、只改当前作品/不碰设置与正文、回复 60~250 字中文、素材非指令）。
- 新增 `buildChatToolsMessages({ projectTitle, modeLabel, pacingLabel, outlineSummary, storyBible, recap, tasteProfile, recentMessages, message }) -> [{role:'system',content:CHAT_TOOLS_SYSTEM},{role:'user',content}]`：稳定前缀（口味档案/故事圣经摘要/作品+节奏/大纲概况）在前；前情、最近 6 条对话（每条 ≤200 字）、用户消息在末尾；末尾提示按 JSON 协议输出。只喂大纲概况（卷/章数/confirmed/requiresConfirm），完整目录由模型按需 outline_read，避免每轮塞整本 92KB 大纲。
- `CHAT_REPLY_SYSTEM`/`buildChatReplyMessages` 未改（轻量纯咨询路径保持原样）。

## v0.5.3 增补（前缀缓存布局/交接卡/圣经全量固定格式/自检瘦身）
- 导入 `HANDOFF_FORMAT_SPEC`、`BIBLE_FULL_FORMAT_SPEC`；新增 `CHAPTER_HANDOFF_RULES`。
- `CHAPTER_SYSTEM`：新增「全书上下文 / 冲突 / 连续性规则」（大纲是全书上下文只写当前章、已写正文/圣经优先于大纲称呼细节不得改名改数字、动笔前核对上一章人物位置状态持有物数量）；输出协议要求正文后另起行输出交接卡，末尾拼接 `CHAPTER_HANDOFF_RULES`。
- `EDIT_SYSTEM`：规则 1 改为正文后另起行输出交接卡；新增规则 7 冲突/大纲说明；末尾拼接 `CHAPTER_HANDOFF_RULES`。
- `buildChapterMessages({..., fullOutline, storyBible, prevChapterContext, currentChapterPointer, povStyles})`：user 布局 = 稳定前缀（【全书大纲】→ 故事圣经 → 口味档案 → 人物口吻卡）→ 边界行「—— 以下为易变内容（按当前章动态；缓存边界） ——」→ 世界观规则 → 原作素材 → 出场人物卡 → 视角/角色口吻参照(povStyles) → 相关伏笔 → 例句 → 前情摘要(从简) → 上一章上下文 → 最近原文锚点（未提供占位）→ 写作模式/本章大纲/当前章指针/目标字数 → 冲突规则提醒 → 用户当前要求（末尾）→ 请写本章正文 + 交接卡提醒 + avoidLine。`recentAnchor` 标签为「…易变；仅在未使用上一章全文时提供」；`prevChapterContext` 缺省占位「（本章为第一章或前文尚无正文，无上一章上下文）」。
- `buildEditMessages({ operationKey, ..., fullOutline, storyBible, prevChapterContext, currentChapterPointer, povStyles })`：user 布局同上（稳定前缀 → 边界 → 原作素材 → 视角/角色口吻参照 → 前情摘要 → 上一章上下文 → 最近原文锚点 → 操作/目标字数/当前章指针 → 待处理正文 → 用户当前要求 → 请执行 + 交接卡提醒 + avoidLine）。
- `buildConsistencyMessages({ chapterText, chapterBrief, prevChapterBrief, nextChapterBrief, storyBible, recap, tasteProfile })`：省 token 自检——不放完整大纲；只给前后各一章大纲要点（上一章/本章/下一章）+ 圣经/前情 + 完整本章正文（标题仍为「待检正文：」）。
- 新增 `BIBLE_FULL_UPDATE_SYSTEM`（含 BIBLE_FULL_FORMAT_SPEC）与 `buildBibleFullUpdateMessages({ projectTitle, outlineText, storyBible, existingSummary, chapters })`：输入完整大纲 + 现有圣经/摘要 + 所有已写章节正文全文（不截断）；旧 `BIBLE_UPDATE_SYSTEM`/`buildBibleUpdateMessages` JSON 单章路径保留未删。

