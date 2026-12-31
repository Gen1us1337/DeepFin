# src/creation/personaService.js

## 职责
人设口吻包装（09）：两个独立开关 `personaReport`（口味分析报告）/ `personaChat`（创作对话）。只重写 AI 的说明性文字（`profile.overall`、`global.summary`、对话 `reply`）；结构化数据与小说正文永不经过口吻；开关关闭不调用 LLM；包装失败/为空不阻断主流程（返回原文 + applied:false + error）。

## 导出与签名
- `cleanPersonaOutput(text) -> string`：去代码围栏、去整体包裹引号。
- `class PersonaService`
  - `constructor({personaStore, settings, llm, logger})`。
  - `resolve(switchKey:'report'|'chat') -> Promise<{enabled, persona, personaId, fallbackToDefault}>`：读 `settings.getEffective().personaReport/personaChat`；所配人设不存在时回落「默认编辑」并标 `fallbackToDefault:true`。
  - `wrap({switchKey, content, signal?, maxTokens=1024, taskLabel?}) -> Promise<{content, applied, personaId, personaName, fallbackToDefault?, error?:{code,message}}>`：关闭 → 原样返回且 0 次 LLM 调用；开启 → `buildPersonaMessages` + `llm.chat(temperature 0.4, maxTokens clamp 256..4096, retries 1)`；空输出/异常 → 原文。
  - `fallbackAfterDelete(personaId) -> Promise<string[]>`：把仍指向已删除人设的 `personaReport`/`personaChat.personaId` 重置为 `'default'`，返回被回退的开关名数组（通过 `settings.update` 持久化）。
- 仅使用 `settings.getEffective()`；不直接读写 data 文件。

## 调用方式 / 参数 / 返回
- `BookAnalyzer` 保存档案前调用 `wrap({switchKey:'report', content: profile.overall})`，写入 `profile.overallOriginal`、`profile.overall`（≤300 字）与 `profile.personaReport`。
- `GlobalTasteService.update` 同理包装 `clean.summary` → `summaryOriginal`、`summary`、`personaReport`。
- `ChatService` 只包装 `reply`（`switchKey:'chat'`），`draft.content` 不受影响；自动连写不调用口吻包装。
- `routes.creation.js` 删除人设后调用 `fallbackAfterDelete`。

## 依赖
`./prompts.js`（`buildPersonaMessages/personaRulesText`）、`./personaStore.js`、`../config/settings.js`、`../models/llm.js`。

## 数据流
设置开关 + personas.json + 待包装文字 →（仅开启时）09 提示词 → LLM → 清洗 → 返回；异常捕获降级为原文。

## 示例
```js
const wrapped = await personaService.wrap({ switchKey:'chat', content: rawReply, maxTokens: 900, taskLabel:'创作对话回复' });
const reply = wrapped.content; // 草稿正文不经过这里
```
测试：`tests/creation.test.mjs`（开关/失败/删除回退）、`tests/projects-api.test.mjs`（chat/report/global 开/关对比、结构化字段一致、正文一致、删除回退）。

## 里程碑 2 真实冒烟修复
- `wrap` 的 `llm.chat` 传 `thinking: false`、maxTokens 保底 4096、timeout 90s：口吻改写是工具型任务，关闭思考避免 reasoning 占预算/拖慢对话。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `wrap({switchKey, content, signal, maxTokens=1024, taskLabel='口吻包装', override=null}) -> 原返回结构`：`llm.chat({taskId:'persona.wrap', override, temperature:0.4, maxTokens:max(4096,min(8192,maxTokens)), timeoutMs:90000, retries:1, signal, label})`（移除 thinking:false）；失败回退原文语义不变。

