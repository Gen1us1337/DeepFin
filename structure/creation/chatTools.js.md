# src/creation/chatTools.js

## 职责
对话 AI 的作品编辑工具箱（v0.5.2）：白名单工具，只作用于传入的当前 `projectId`；所有写操作经 `OutlineService.updateOutline` / `BibleService.updateManual`（不绕过现有校验，保留章节正文/版本、人物图片与 `bible.history`）。`outline_patch` / `bible_patch` 接收局部补丁，由服务端基于当前数据合并为合法全量再调用 Service，避免模型吐整本大纲（230 章）浪费 token 或损坏结构。工具失败一律返回 `{ok:false,error}` 供模型修正/如实告知，不抛 HTTP 错误；Tool 循环在 `ChatService._chatWithTools`。

## 导出与签名
- `export const CHAT_TOOLS = ['outline_read','outline_patch','outline_confirm','bible_read','bible_patch','chapters_list','chapter_read','characters_list']`（白名单，未知工具返回 error）。
- `export function createChatToolRunner({ store, outlineService, bibleService, chapterService, lock }) -> { run, tools }`。
  - `run(projectId, tool, rawArgs, ctx={}) -> Promise<{ok:true, tool, summary, changes?:string[], ...}|{ok:false, tool, error, code?}>`：参数校验（args 必须是对象、拒绝 projectId、未知工具）；`outline_patch/outline_confirm/bible_patch` 在自动连写 active 时直接拒绝；内部异常（AppError 等）捕获为 `{ok:false,error=err.message}`。
  - `ctx.message`：本次用户原话，仅用于 `outline_confirm` 的明确确认守卫。

## 工具清单（参数 / 返回 / 语义）
### outline_read `{ volumeIndex? }`
读当前大纲（无大纲返回错误）。返回：`confirmed / confirmedAt / pacing / requiresConfirm / chapterCount / storyCore{logline,theme,hook} / mainPlot{inciting,turn1,midpoint,turn2,climax,ending} / foreshadowing[{index,content,setup,reveal,status}] / volumes[{volumeIndex,volumeId,title,chapters[{id,index,title,goal,keyEvent,endHook,targetWords,status,wordCount,hasContent}]}]`。goal/keyEvent/endHook 做短截断；`volumeIndex` 可选只读一卷（其它卷 chapters 为空数组）。

### outline_patch `{ storyCore?, mainPlot?, volumeUpdates?, chapterUpdates?, insertChapters?, deleteChapters?, foreshadowingUpdates?, foreshadowingAdd?, foreshadowingRemove? }`
- `storyCore` 仅 logline/theme/hook；`mainPlot` 仅 inciting/turn1/midpoint/turn2/climax/ending（只给要改字段，与当前值合并）；`volumeUpdates:[{volumeIndex|volumeId,title}]`；`chapterUpdates:[{id,title?,goal?,keyEvent?,endHook?,targetWords?}]`（id 必须存在；targetWords 100~10000 整数；title 非空）；`insertChapters:[{afterChapterId|volumeIndex,title,goal?,keyEvent?,endHook?,targetWords?}]`（插在某章后或追加到卷末）；`deleteChapters:[id]`（删后空卷自动移除，至少保留 1 章）；`foreshadowingUpdates:[{index,content?,setup?,reveal?,status?}]`、`foreshadowingAdd:[{content,setup?,reveal?,status?}]`、`foreshadowingRemove:[index]`（status ∈ planned/planted/advanced/resolved）。
- 合并后调用 `outlineService.updateOutline(projectId, body)`（锁 `outline:<projectId>`）：collab 改后 confirmedAt=null（待确认），auto 自动确认；返回 `{ok:true, changes:['大纲：…'], summary, outline:{confirmed,requiresConfirm,volumeCount,chapterCount}}`。
- 校验：所有 id/index 来自当前大纲，找不到即返回错误（提示先 outline_read）；插入/删除等非法参数不落盘。

### outline_confirm `{}`
仅当 `ctx.message` 匹配 /确认|定稿|通过|就这样/ 时调用 `outlineService.confirm`（锁 outline）；否则返回 error。AI 修改大纲后不会自动确认。

### bible_read `{}`
读故事圣经（`store.getBible`）：`revision / storyCore / mainPlot / characters[{id,name,role,identity,traits,appearance,speechTics,speechExamples,speechAvoid,motivation,flaw,arc,relations,appearIn,short,detailed,currentState,plotFunction,hasImage}] / world / timeline[{index,id,time,event,chapter}] / foreshadowing[{index,id,content,setupChapter,revealChapter,status}]`（长文本截断）。

### bible_patch `{ storyCore?, mainPlot?, characterUpdates?, characterAdd?, characterRemove?, worldPatch?, timelineAdd?, timelineRemove?, foreshadowingUpdates?, foreshadowingAdd?, foreshadowingRemove? }`
- `characterUpdates:[{id|name, …字段}]`：按 id 或姓名找到旧人物并合并（保留 id/image/imageHistory/createdAt）；可改字段见 CHAR_FIELDS（name/role/identity/appearance/traits/motivation/flaw/speechTics/speechExamples/speechAvoid/arc/relations/appearIn/source/short/detailed/currentState/plotFunction）。`characterAdd:[{name,…}]` 新增；`characterRemove:[id|name]` 删除（至少保留 1 人，仅在用户明确要求时由提示词约束）。
- `worldPatch` 允许 era/rules/powerSystem/locations/taboos/entries，与旧 world 合并；`timelineAdd:[{time,event,chapter?}]` / `timelineRemove:[id]`；`foreshadowingUpdates/Add/Remove` 同大纲但字段为 setupChapter/revealChapter（兼容 setup/reveal）。
- 合并成完整数组/对象后调用 `bibleService.updateManual(projectId, patch)`（锁 `bible:<projectId>`；追加 manual history、revision+1）；返回 `{ok:true, changes:['故事圣经：…'], summary, bible:{revision,characterCount}}`。

### chapters_list `{}`
`store.getChapters` → `{total, items:[{id,index,volumeTitle,title,status,wordCount,hasContent,targetWords}]}`（只读摘要，不含正文）。

### chapter_read `{ chapterId? | index?, maxChars? }`
按 chapterId（优先）或全局 index 找章；`extractPlainText` 取纯文本（插图不参与），`maxChars` 默认 2000、夹取 200–4000；返回 `{ok:true, chapter:{id,index,title,volumeTitle,status,wordCount,hasContent}, totalChars, truncated, text}`。找不到返回 error。

### characters_list `{}`
`{total, items:[{id,name,role,identity,short,currentState,traits,speechTics,hasImage}]}`（简表，适合先定位 id/姓名）。

## 调用方式
```js
const runner = createChatToolRunner({ store: projectStore, outlineService, bibleService, chapterService, lock });
const result = await runner.run(projectId, 'outline_patch', { chapterUpdates: [{ id: 'c_xxx', title: '半枚船票' }] }, { message: '把第2章标题改成半枚船票' });
// -> { ok:true, tool:'outline_patch', changes:['大纲：第 2 章《半枚船票》…'], summary:'已修改大纲：…', outline:{confirmed:false,requiresConfirm:true,...} }
```
由 `ChatService._chatWithTools` 按模型 JSON 动作（`{tool,args}`）调用；`ChatService` 负责轮次/超时预算、结果回灌、回复与 meta 落盘。

## 依赖
`./contentMarkdown.js`（`extractPlainText`）；运行时依赖注入的 `store / outlineService / bibleService / lock`（`chapterService` 目前仅保留注入位，读章直接走 store）。不依赖 LLM；不直接读写文件。

## 数据流
模型动作 → ChatService 白名单（本模块 run）→ 读工具走 store；写工具：读当前 outline/bible → 局部补丁合并 → (outline:|bible:) 锁内调用 OutlineService.updateOutline / BibleService.updateManual（更新 outline.json/chapters.json/story-bible.json；collab 清 confirmedAt）→ 返回 summary/changes/结构摘要 → ChatService 写入 assistant 消息 meta 并触发前端 reloadOutlineBundle 刷新。

## 限制 / 备注
- 仅当前 projectId；不接受 projectId 参数；不能改设置/API Key/删除作品/章节正文（写章节仍走 ChapterService.assertCanWrite，待确认大纲时 409）。
- `outline_read` 全量目录按每章 id/标题/字段短截断输出（约每章 100~200 字符），不是 92KB 原始 JSON；整本大纲仍可能较大，模型可传 `volumeIndex` 只读一卷。
- 自动连写 active 时拒绝修改类工具（提示先暂停/取消）；读工具仍可用。
- 工具层不校验「用户是否明确要求删除」——该约束写在 `CHAT_TOOLS_SYSTEM` 提示词；`outline_confirm` 有服务端消息守卫。
