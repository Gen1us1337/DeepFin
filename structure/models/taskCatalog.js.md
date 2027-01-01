# src/models/taskCatalog.js

## 职责
v0.2.0 模型配置的“纯数据与纯函数”目录：定义模型能力标签、思考强度档位、提供商预设、任务清单与分组；按模型名推断能力；从旧 `textModel/imageModel/embedding` 生成迁移通道；保存/调用前的任务能力校验；把思考强度映射为各提供商请求体参数。无 I/O、不依赖 settings/adapters，避免循环依赖。

## 导出与签名
- 常量：
  - `MODEL_CAPABILITIES = ['text','image','embedding']`
  - `THINKING_LEVELS = ['auto','off','low','high','max']`
  - `PROVIDER_PRESETS`（deepseek/siliconflow/openrouter/openai/custom：`{id,name,baseUrl,supportsThinking,defaultModels}`）；`PROVIDER_IDS`
  - `TASK_GROUPS`（taste 口味分析 / writing 创作写作 / assist 辅助处理 / media 画图与向量）
  - `TASKS`：15 个 `{id,label,capability,group,description,allowFallback?}`；`TASK_BY_ID`
  - `THINKING_BODY_KEYS = ['reasoning_effort','reasoning','thinking','enable_thinking','thinking_budget']`
- `buildDefaultTaskModels() -> Record<TaskId,{channelId:null,model:null,thinking:'auto',fallbackModel:null}>`
- `inferModelCapabilities(modelId) -> string[]` — 生图/向量关键词优先，其余 `['text']`（如 `z-image`/`kolors`/`image-main`/`img-a` → image；`bge-m3`/`embed`/`emb-a` → embedding）。
- `normalizeModelCapabilities(modelId, raw) -> string[]` — 缺省/空按名称推断；否则去重并按 `MODEL_CAPABILITIES` 排序。
- `buildMigratedChannels(effective) -> Channel[]` — 旧设置迁移：`ch_text`（textModel + proModel）；画图与 embedding 若 baseUrl + apiKey 完全相同则合并为 `ch_siliconflow`/`ch_media`，否则 `ch_image` + `ch_embedding`；`embedding.provider==='local'` 跳过；保留 Key/模型，不重复。
- `taskCapability(taskId) -> 'text'|'image'|'embedding'`（未知抛 `MODEL_TASK_NOT_FOUND`）。
- `validateTaskAssignment(effective, taskId, raw, fieldPrefix='taskModels') -> {channelId, model, thinking, fallbackModel}` — 自动（均为空）直接通过；否则校验通道/模型存在、能力包含任务能力、备用模型仅 `image.generate` 且同通道 image、非文本任务 thinking 必须 auto；抛 `MODEL_CHANNEL_NOT_FOUND` / `MODEL_NOT_FOUND` / `MODEL_CAPABILITY_MISMATCH` / `VALIDATION_ERROR`。
- `validateAllTaskAssignments(effective) -> Record<TaskId, normalized>` — 对全部任务执行上述校验。
- `thinkingRequestParams(provider, thinking) -> object` — `auto` → `{}`；deepseek：`{reasoning_effort:'none'|'low'|'high'|'max'}`；openai/custom：`{reasoning_effort:'none'|'low'|'high'|'high'}`；openrouter：`{reasoning:{enabled:false}}` / `{reasoning:{effort:'low'|'high'|'high'}}`；siliconflow：`{enable_thinking:boolean}`。

## 调用方式 / 参数 / 返回
```js
import { buildMigratedChannels, validateTaskAssignment, thinkingRequestParams, TASKS } from './taskCatalog.js';
const channels = buildMigratedChannels(store.getEffective());
const params = thinkingRequestParams('deepseek', 'high'); // { reasoning_effort: 'high' }
```
`defaults.js` 用 `buildDefaultTaskModels()` 构造默认 `taskModels`；`settings.js` 用迁移/校验函数；`modelResolver.js` 用任务元数据与校验；`llm.js` 用 `thinkingRequestParams` 与 `THINKING_BODY_KEYS`；`routes.js` 用任务/预设清单渲染 `/model-catalog`。

## 依赖
`../core/errors.js`（AppError/ErrorCodes）。无 Node/网络/文件依赖；被 defaults/settings/modelResolver/llm/routes 导入。

## 数据流
纯函数：输入 effective/settings 对象 → 返回通道数组/规范化任务配置/请求体参数；不修改入参。

## 示例
```js
validateTaskAssignment({ channels: [{ id: 'c1', models: [{ id: 'img-1', capabilities: ['image'] }] }] }, 'outline', { channelId: 'c1', model: 'img-1', thinking: 'auto' });
// throws AppError code MODEL_CAPABILITY_MISMATCH (required: 'text')
```

## 限制 / 备注
- 能力识别是启发式（大小写不敏感），可能误判自定义模型名；设置页可手动改 `capabilities`。
- 迁移只发生在 `settings.json` 尚无 `channels` 时；保存过 channels（含 `[]`）后不再迁移。
- `thinkingRequestParams` 对非 DeepSeek 通道是尽力映射；真正兼容由 LLMAdapter 在 400/422 时剥离重试。
- 任务 `keywords.suggest` 已预留（text 能力），当前业务未调用；任务列表若新增必须同步迁移默认、设置页、测试与 docs/MODELS.md。

---

## v0.2.0 阶段 2 增补（第 16 个任务 style.fit）
- 'TASKS' 在 'keywords.suggest' 之后新增 '{ id:'style.fit', label:'文风贴合度评估（S5）', capability:'text', group:'taste', description:'S5：逐章生成/改写后自动评估或手动重评，对比本书文风目标给出 0–100 分与理由（默认关闭）。' }'。
- 'buildDefaultTaskModels()' 现生成 16 个任务默认项；'/api/v1/model-catalog' 的 'tasks' 为 16 项；'validateAllTaskAssignments' 自动覆盖 'style.fit'（文本任务，能力 text，思考档位 auto/off/low/high/max）。
- 文档同步 'docs/MODELS.md §2、§9'；测试 'tests/model-channels.test.mjs'（tasks.length=16 且含 style.fit）；'tests/chapter-analysis-v2.test.mjs'（settings.taskModels['style.fit'] 默认 auto）。

---

## v0.2.0 阶段 3 增补（AI 关键词建议正式启用）
- `TASKS` 中 `keywords.suggest` 的 `label` 由「AI 关键词建议（预留）」改为「**AI 关键词建议**」，`description` 改为：把想看的情节/场景/情绪描述转为 8–12 个字面关键词候选（可选辅助；检索本身为本地确定性算法）；仍为 `capability:'text'`、`group:'taste'`。
- 任务总数仍为 **16**（`/api/v1/model-catalog` 的 `tasks` 16 项、设置页 16 行/4 组）；业务调用点在 `src/taste/keywordSuggest.js` 的 `suggestKeywords()`，通过 `llm.ensureConfigured('keywords.suggest')` 与 `llm.chatJson({taskId:'keywords.suggest', …})` 使用该任务的通道/模型/思考强度。
- 测试：`tests/keywords.test.mjs`「API keywords/suggest」验证 PUT `taskModels['keywords.suggest']` 后 mock 收到的模型/`reasoning_effort`/提示词；`tests/model-channels.test.mjs` 等旧 16 任务断言不变。`docs/MODELS.md §2/§9` 同步。

## v0.3.0 增补（taste.map 默认关思考）
- 新增 DEFAULT_TASK_THINKING = { 'taste.map': 'off' }；buildDefaultTaskModels() 仅对 taste.map 默认 thinking:'off'，其余任务（含 taste.reduce/taste.global/keywords.suggest/characters.extract/bible.update/consistency/persona.wrap/style.fit/chat.reply 等）默认仍 'auto'。
- taste.map 任务描述注明“默认关思考（省 token）”；用户仍可在设置页改为 auto/low/high 等。
- 旧保存配置的 taste.map.thinking 由 SettingsStore 首次迁移为 off（见 settings.js v0.3.0）；settings 公开默认值随之变化，tests/model-channels.test.mjs、tests/token-saving.test.mjs 覆盖。
