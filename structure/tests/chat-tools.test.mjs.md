# tests/chat-tools.test.mjs

## 职责
v0.5.2 对话 AI 作品编辑工具的单测 + API 集成测试（mock 上游脚本化返回工具 JSON 动作）。不访问真实模型/网络。

## 用例
1. **单元**：`detectIntent` 把「改大纲/改设定/改人物/改世界观/第N章标题」路由到 `tools`，既有正文/回复意图不回归；`looksLikeWorkspaceEdit` 正反例；`parseToolResponse` 解析 JSON / 代码围栏 JSON / finish / 纯文本兜底 / 截断 JSON→invalid。
2. **API（collab 待确认）**：大纲未确认时用脚本 `outline_read → outline_patch → finish` 修改第 2 章标题/目标 → 200、action=reply、不再 409；outline 落盘且 confirmedAt=null；回复含「大纲已修改，请确认后再写正文」；assistant meta.changes/toolCalls 持久化；随后发「写下一章」仍 409 OUTLINE_NOT_CONFIRMED 且不进入工具循环（state.chapterCalls=0）。
3. **API 工具循环**：脚本 `outline_read → outline_patch（改卷名/插入章节/新增伏笔/storyCore）→ bible_patch（改林晚身份/新增老邮差/世界时代/时间线/伏笔/storyCore）→ finish` → 200；大纲/故事圣经落盘正确（插入章保留原后续章节 id、人物 id 保留、history/revision 增长）；消息 meta 记录 3 个工具与 changes；验证第 2/4 次模型调用收到「工具结果（outline_read/bible_patch）」。
4. **API 失败优雅**：脚本 outline_confirm（用户未明确要求确认）→ 失败；delete_project 未知工具 → 失败；outline_patch 不存在 id → 失败；bible_patch 不存在人物 → 失败；finish → 200，4 个 toolCalls 均 ok:false、changes 为空、大纲/圣经数据未变；args 非对象也返回 error 不 500。
5. **API（auto 模式）**：生成即确认的作品修改大纲后 confirmedAt 仍非空、meta.requiresConfirm=false、回复不追加待确认提醒。

## 依赖 / 数据流
`node:test`、`node:assert/strict`；`tests/helpers.mjs`（startTestApp/startMockUpstream/createCreativeMockHandler/modelEnv/waitForTask）；`src/creation/chatService.js`（detectIntent/looksLikeWorkspaceEdit/parseToolResponse）。mock 上游在 `state.chatToolScript` 队列脚本化返回工具动作（helpers 中新增分支）；测试通过 `POST /api/v1/projects/:id/chat`、`GET /outline`、`GET /story-bible`、`GET /messages` 校验。

## 运行
`node --test tests/chat-tools.test.mjs`（v0.5.2 实测 5/5 通过，约 3s）；全量 `npm test` 181/181 通过（约 79s）。

## 限制
未覆盖真实模型的 JSON 遵从率/多轮自纠错（需真实冒烟）；E2E/desktop-smoke 未在本轮运行；未测试工具修改期间的并发自动连写（active 时工具直接拒绝）。
