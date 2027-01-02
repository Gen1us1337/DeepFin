# src/creation/chatService.js

## 职责
对话式创作（`POST /projects/:id/chat`）：把用户消息作为最高优先级，结合 action 与 `detectIntent` 自动识别「写下一章/续写/重写/扩写/润色/自定义修改/纯咨询」；写/改章节调用 `ChapterService` 产出 reply + draft；纯咨询只回复不改正文；成功对话追加 user+assistant 两条消息；`personaChat` 只包装 reply，草稿正文永不经过口吻包装。

## 导出与签名
- `detectIntent(message) -> 'write_chapter'|'continue'|'rewrite'|'expand'|'polish'|'edit_custom'|'reply'`：
  - 问候/感谢 → reply；问句（？/? 结尾或含怎么/如何/为什么/建议/你觉得… 等）且不以操作动词开头 → reply；
  - 「写下一章/根据大纲写/写第 N 章」→ write_chapter；「续写」→ continue；「重写/改写」→ rewrite；「扩写/写长一点」→ expand；「润色/去 AI 腔」→ polish；
  - 其余非问句仅当含明确编辑动词（改成/改为/让…更/加一个/删掉/去掉/写一段/调整…）才 → edit_custom（有正文→rewrite，无正文→write_chapter），否则 reply。
- `class ChatService`
  - `constructor({store, llm, settings, globalTaste, bookStore, chapterService, personaService, outlineService, lock, logger?, now?})`。
  - `chat(projectId, {message, action='auto', chapterId?}) -> {requestedAction, action, reply, draft:null|{chapterId, chapterIndex, chapterTitle, versionId, content, wordCount, action}, chapterId, chapter, warnings, persona:{applied, personaId, personaName, fallbackToDefault}, messages:{user, assistant}}`。
    - action 合法值：`auto|write_chapter|continue|rewrite|expand|polish|custom`；message 去空白 1..2000，否则 400 `VALIDATION_ERROR`；未知 action/未知 chapterId → 400/404。
    - 默认选章：`write_chapter` → 第一个无正文/未 done/最后一章；编辑/回复 → 第一个有正文的 draft → 最后有正文 → 第一个无正文 → 最后一章。
    - `auto`：`detectIntent` 决定；`edit_custom` 视所选章有无正文转 rewrite/write_chapter；`custom` 强制按自定义要求（有正文 rewrite、无正文 write_chapter）。
    - 写/改：`chapterService.assertNoAutoWrite` → `chapterService.generate`（write_chapter 用 action generate；continue 遇空章由 ChapterService 转 generate，响应 action 以实际为准）；确认消息由本地模板生成（`已按大纲写好第 N 章… / 已续写… / 已重写… / 已扩写… / 已润色…`，含 warnings 提示）；`personaChat` 包装 reply；user 消息 `{action:requestedAction, chapterId}`，assistant `{action:actualAction, requestedAction, chapterId, versionId, hasDraft:true}`。
    - 纯回复：`buildChatReplyMessages`（含最近对话与上下文）→ `llm.chat(temp 0.7, maxTokens 900, timeout 120s, retries 1)` → `personaChat` 包装 → assistant `{action:'reply', hasDraft:false}`；自动连写期间仍允许（只读）。
  - `listMessages(projectId, {limit=100, offset=0}) -> {total, offset, limit, items}`（正序切片）。

## 调用方式 / 参数 / 返回
路由 `POST /projects/:id/chat`、`GET /projects/:id/messages`（limit 1..500）。典型消息与结果：
`「根据大纲写下一章」→ action:'generate'`；`「续写一段」→ 'continue'`；`「让周叙白更克制」「加一个雨夜反转」「改成第一人称」→ edit_custom→'rewrite'`；`「扩写到 800 字」→ 'expand'`；`「润色一下」→ 'polish'`；`「这一章怎么样？」→ 'reply'`。

## 依赖
`../core/errors.js`、`../core/ids.js`、`./prompts.js`、`./context.js`、`../storage/projectStore.js`、`chapterService`、`personaService`、`outlineService`、`llm`、`settings`、`globalTaste`、`bookStore`、`lock`。

## 数据流
用户消息 → 选章/动作判定 →（写/改）ChapterService → 新版本 → 本地确认模板 → 口吻包装 reply → messages.json；或（纯回复）上下文 → LLM → 口吻包装 → messages.json。

## 示例
```js
const r = await chatService.chat(pid, { message:'扩写到 800 字', chapterId: cid });
// r.action === 'expand'; r.draft.versionId; r.persona.applied
```
测试：`tests/creation.test.mjs`（detectIntent 矩阵）、`tests/projects-api.test.mjs`（全部快捷指令、纯回复不改正文、消息记录、口吻只包 reply）。

## 里程碑 2 真实冒烟修复
- 纯回复 `llm.chat` 传 `thinking: false`（maxTokens 4096）；草稿生成/编辑仍走 ChapterService（保留思考模式）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `chat(projectId, {message, action='auto', chapterId, override=null}) -> 原返回结构`：
  - 纯回复分支：`ensureConfigured('chat.reply', override)`；`llm.chat({taskId:'chat.reply', override, ..., label:'创作对话回复'})`；`personaService.wrap({..., override})`。
  - 写/改章节分支：`ensureConfigured(finalAction==='write_chapter'?'chapter.write':'chapter.revise', override)`；`chapterService.generate({..., override})`；确认回复的口吻包装透传 override。
- file 仍用确定性 detectIntent（不调用 LLM）；消息持久化/返回结构不变。意图识别任务 `chat.reply` 目前用于纯回复分支（无独立 LLM 意图识别调用）。

## v0.5.2 增补（作品编辑工具循环 + 意图路由）
- 新增导出 `looksLikeWorkspaceEdit(message) -> boolean`：结构关键词（大纲/故事圣经/伏笔/时间线/世界观/卷名章名/标题/人设/人物卡等）+ 编辑动词，或人物/角色+人物类编辑动词，或「加/删…章」句式（排除「这一章/这段/正文」等正文编辑语境）→ true。
- `detectIntent(message)` 新增返回 `'tools'`：在问候判断后先调用 `looksLikeWorkspaceEdit`；改大纲/设定/人物/世界观不再落入 edit_custom → 写章节。既有 write_chapter/continue/rewrite/expand/polish/reply/edit_custom 判定顺序与结果不变。
- 新增导出 `parseToolResponse(content) -> {kind:'tool',tool,args}|{kind:'finish',reply}|{kind:'invalid',error}`：支持纯 JSON、```json 围栏、{tool:'finish',args:{reply}} / {reply}/{content} 简化形式；纯文本按 finish 兜底；疑似 JSON 但坏格式 → invalid（回灌格式纠正）。
- `ChatService` 构造函数新增依赖 `bibleService`（传给工具运行器；可空则 bible 工具报服务不可用）。
- `chat()`：auto 路由到 tools 时直接进入 `_chatWithTools({projectId, project, message, requestedAction, override, chapters, targetChapter})`；不调用 ChapterService / assertCanWrite。内部：
  - `llm.ensureConfigured('chat.reply', override)`；上下文用 `buildChatToolsMessages`（口味档案、故事圣经摘要 ≤1600 字、大纲概况 N 卷/M 章/confirmed/requiresConfirm、前情、最近 6 条对话、用户消息；不塞整本大纲）。
  - 循环最多 6 轮 / 180s 预算（单次 `llm.chat` taskId chat.reply、temperature 0.3、maxTokens 4096、timeout ≤120s、retries 1、label「创作对话（作品编辑工具）」）；每轮解析 JSON 动作，经 `createChatToolRunner(...).run(projectId, tool, args, {message})` 执行；工具结果（截断 ≤16000 字符）作为 user 消息回灌，invalid 输出回灌格式纠正提示；模型可先 read 再改再 finish。
  - 跟踪 `executed[{tool,ok,summary}]`、`changes[]`、`outlineChanged/bibleChanged`；已完成工具后若模型调用失败/超预算/未 finish → 不 500，用已执行 changes 合成确定性回复；工具失败信息保留在 meta.toolCalls（ok:false, summary=error）。
  - 最终回复经 `personaService.wrap({switchKey:'chat'})`（工具已成功但口吻包装失败时回退原文）；若 `outlineChanged && requiresConfirm && 回复不含「确认」`，追加「大纲已修改，请确认后再写正文。」；auto 模式不追加。
  - assistant 消息新增 `meta = {toolCalls, changes, rounds, outlineChanged, bibleChanged, confirmed, requiresConfirm}`（随 messages.json 持久化）；返回 `{action:'reply', draft:null, tools:executed, meta, messages, persona, ...}`。
  - 写/改章节分支与纯回复分支未改（纯咨询仍走轻量 `buildChatReplyMessages`，不进工具循环）。
- 测试：`tests/chat-tools.test.mjs`（5 用例）；既有 creation/projects-api/token-saving 回归通过。
