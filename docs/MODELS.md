# 模型通道、按任务分配与思考强度（v0.2.0）

本文档说明知鱼 DeepFin v0.2.0 的「模型与思考」体系：多提供商通道、模型能力标签、按任务分配、思考强度映射（含官方 DeepSeek 真实探测结论）、本次临时切换（override）与迁移/错误码。

> 安全边界：所有 API Key 只写不读；`GET /settings` 仅返回掩码（`apiKeyConfigured` / `apiKeyMasked`），日志与错误信息自动脱敏；不打印密钥，不把密钥写入文档或 git。

---

## 1. 提供商通道（channels）

设置字段 `settings.channels` 是数组（最多 20 条），每条结构：

```json
{
  "id": "ch_text",
  "name": "DeepSeek 官方",
  "provider": "deepseek",
  "baseUrl": "https://api.deepseek.com/v1",
  "apiKey": "sk-****（仅服务端/本地 settings.json，对外只返回掩码）",
  "models": [
    { "id": "deepseek-flash", "capabilities": ["text"], "thinking": true },
    { "id": "deepseek-v4-pro", "capabilities": ["text"], "thinking": true }
  ]
}
```

- `provider` 预设：`deepseek` / `siliconflow` / `openrouter` / `openai` / `custom`（都按 OpenAI 兼容 `/chat/completions`、`/embeddings`、`/images/generations`、`/models` 调用；具体请求体方言见 §5）。
- `models[].capabilities`：`['text']`、`['image']`、`['embedding']` 的任意非空子集（顺序固定 text → image → embedding）。
  - 自动识别规则（模型名不区分大小写）：
    - 生图：含 `seedream` / `z-image` / `kolors` / `flux` / `dall-e` / `gpt-image` / `imagen` / `stable-diffusion` / `sdxl` / `wanx` / `hunyuan-image` / `qwen-image` / `jimeng` / `recraft` / `ideogram` / `midjourney`，或独立的 `image*` / `img*` 词段（如 `image-main`、`img-a`）→ `image`。
    - 向量：含 `embed` / `bge` / `text-embedding` / `jina` / `voyage` / `nomic`，或独立词段 `m3` / `e5` / `gte` / `emb`（如 `bge-m3`、`emb-a`）→ `embedding`。
    - 其余默认 `text`。
  - 用户可在设置页通道编辑弹窗里手动修改每个模型的能力标签（至少保留一种）。
- 密钥语义：`apiKey` 省略或 `"__KEEP__"` 保留旧值；`""` 显式清空（覆盖环境层）；非空新值覆盖。新建通道省略 Key 视为空。
- `PUT /settings {channels}` 是整表替换：未改动的已有通道在 UI 提交时发送 `apiKey: "__KEEP__"`，不会清空 Key。

### 1.1 迁移与兼容

- 首次加载时若 `settings.json` 中没有 `channels` 且生效 `channels` 为空，服务端自动由旧字段迁移（只在内存/生效设置中；不主动把环境层 Key 写入 `settings.json`）：
  - `textModel` → 通道 `ch_text`（默认名称「DeepSeek 官方」，模型 = `model` + `proModel`，能力 `text`）。
  - `imageModel` → 画图模型 + `fallbackModel`（能力 `image`）。
  - `embedding`（非 `local`）→ embedding 模型（能力 `embedding`）。
  - 画图与 embedding 的 `baseUrl` 与 `apiKey` 完全相同时合并为一个通道（如 `ch_siliconflow`），不重复保存同一 Key；不同时拆成独立通道。注意：`imageModel` 与 `embedding` 默认都指向硅基流动、但在 `.env.local` 里 `IMAGE_API_KEY` 与 `EMBEDDING_API_KEY` 不同时会生成两个通道。
  - 旧 `imageModel.fallbackModel` 在迁移时写入 `taskModels["image.generate"].fallbackModel`，保持旧行为。
- 旧 `textModel` / `imageModel` / `embedding` 字段继续保留并可由旧表单/兼容接口更新；一旦保存过 `channels`（即使为空数组），通道不再自动迁移，旧字段仅作兼容视图，不参与新任务路由。
- `.env.local` 仍作为开发默认来源（`LLM_*`、`IMAGE_*`、`EMBEDDING_*` 映射到旧字段后再迁移）。
- 旧 `thinking: false` 等价于 `off`；旧的 `ensureConfigured()` 无参数调用等价于校验 `chapter.write` 任务。

---

## 2. 任务列表（taskModels，共 16 个；含 S5 文风贴合度评估与 AI 关键词建议）

默认全部为「自动」：`{ channelId: null, model: null, thinking: "auto", fallbackModel: null }`。修改后立即保存；`taskModels` 支持局部补丁 `{ taskModels: { "outline": {...} } }`（未涉及的任务保持不变）。

| 分组 | 任务 id | 名称 | 能力 | 说明 |
|---|---|---|---|---|
| 口味分析 | `taste.map` | 口味分析·章节/分块抽取 | text | 01 逐块抽取 |
| 口味分析 | `taste.reduce` | 口味分析·汇总/总评 | text | 02 单书汇总 |
| 口味分析 | `taste.global` | 我的口味·全局画像/重新归纳 | text | 03 全局归纳 |
| 口味分析 | `keywords.suggest` | AI 关键词建议 | text | v0.2.0 阶段 3：把想看的情节/场景/情绪描述转为 8–12 个字面关键词候选（可选辅助；检索本身是本地确定性算法，不用模型） |
| 口味分析 | `style.fit` | 文风贴合度评估（S5） | text | v0.2.0 阶段 2 新增：章节生成/改写后自动评估或手动重评（默认关闭 `analysis.styleFit`）；只写 `chapter.styleFit`，不改正文 |
| 创作写作 | `outline` | 故事设定与分章大纲 | text | 04 大纲 |
| 创作写作 | `chapter.write` | 逐章正文生成 | text | 05 整章生成/全自动连写 |
| 创作写作 | `chapter.revise` | 续写/重写/扩写/润色/对话改写 | text | 08 编辑 |
| 创作写作 | `chat.reply` | 对话纯回复/意图识别 | text | 创作对话咨询回复 |
| 辅助处理 | `consistency` | 一致性自检 | text | 06 |
| 辅助处理 | `bible.update` | 故事圣经更新（含滚动摘要） | text | 圣经更新与摘要 |
| 辅助处理 | `characters.extract` | 人物图鉴提取 | text | 07 |
| 辅助处理 | `art.scene` | 画面情节描述（画图工坊/人物生图） | text | 画图前置描述 |
| 辅助处理 | `persona.wrap` | 人设口吻包装 | text | 09；只包装说明文字 |
| 画图与向量 | `image.generate` | 画图（画图工坊/人物形象图） | image | 可另配 `fallbackModel`（同通道 image 模型） |
| 画图与向量 | `embedding` | 向量检索（Embedding） | embedding | 例句向量/查询向量 |

- 能力约束：文本任务只能选 `text` 模型；`image.generate` 只能选 `image` 模型，备用模型也必须为同一通道内的 `image` 模型；`embedding` 只能选 `embedding` 模型。
- 自动（未分配）兜底：按 `channels` 顺序选第一个具备所需能力的通道/模型。若没有任何可用模型，返回 `MODEL_NOT_CONFIGURED`（文本/画图）或 `EMBEDDING_NOT_CONFIGURED`（向量），并在 `message` 中引导到 设置 → 模型与思考。
- 显式分配引用的通道/模型失效：保存时立即拒绝（`MODEL_CHANNEL_NOT_FOUND` / `MODEL_NOT_FOUND` / `MODEL_CAPABILITY_MISMATCH`）；调用时也再次校验并给出同样清晰的错误码与中文引导。
- 模型目录接口：`GET /api/v1/model-catalog` 返回任务/分组/能力/思考档位/提供商预设，供设置页与外部工具使用。

---

## 3. 思考强度（thinking）

- 设置值：`auto`（默认，跟随模型默认，不传参数）、`off`、`low`、`high`、`max`。
- 仅文本任务（`capability === 'text'`）可设置；图片/向量任务只能为 `auto`，否则保存/调用返回 `VALIDATION_ERROR`。
- UI：4 个实际档位点（Off / Low / High / Max）+ 最左侧 Auto；滑块右侧显示英文档位名（Auto/Off/Low/High/Max），`↺` 一键回到自动。拖动即切到具体档位并自动保存（约 380ms 防抖）；`auto` 状态滑块手柄置灰。
- 旧 `thinking: false`（以及 `true`）仍被适配器接受：`false → off`、`true → auto`。

### 3.1 官方 DeepSeek 真实探测结论（2026-12-27/31，`deepseek-flash`）

探测使用 `.env.local` 的官方配置，经官方 `/chat/completions` 发起极小请求（最多 10 次，全部不打印密钥/正文全文）。结果摘要：

| # | 请求体附加参数 | HTTP | 耗时 | `reasoning_content` 长度 | reasoning_tokens | 结论 |
|---|---|---|---|---|---|---|
| 1 | 无（baseline） | 200 | 2233ms | 48 | 13 | 默认开启思考 |
| 2 | `thinking: { type: "disabled" }` | 200 | 308ms | 无（null） | 0 | 官方接受，等价关闭思考 |
| 3 | `reasoning_effort: "low"` | 200 | 463ms | 76 | 18 | 接受 |
| 4 | `reasoning_effort: "high"` | 200 | 385ms | 44 | 11 | 接受 |
| 5 | `reasoning_effort: "max"` | 200 | 491ms | 91 | 21 | 接受 |
| 6 | `reasoning_effort: "none"` | 200 | 357ms | 无（null） | 0 | 接受，思考关闭（prompt tokens 与关闭思考时一致） |
| 7 | `reasoning_effort: "off"` | 422 | 324ms | — | — | 拒绝；错误列出合法值：`none, minimal, low, medium, high, xhigh, ultra, max` |
| 8 | `reasoning_effort: "bogus"` | 422 | 114ms | — | — | 同上（验证枚举） |
| 9 | 同一鸡兔同笼题：`reasoning_effort: "none"` | 200 | 1978ms | 无 | 0 | `completion_tokens=250`，`content_len=407`（更长解释） |
| 10 | 同一题：`reasoning_effort: "high"` | 200 | 1748ms | 109 | 78 | `completion_tokens=165`，`content_len=123`（推理占 78 tokens） |

结论与映射：

- 官方 DeepSeek 通道（`provider === 'deepseek'`，或迁移通道的 baseUrl 为 DeepSeek 官方时）：`auto` 不传任何思考参数；`off → reasoning_effort: "none"`；`low → "low"`；`high → "high"`；`max → "max"`。不发送非法的 `"off"`。
- 探测说明：推理长度随题目/温度波动，耗时不能作为唯一依据；但 `reasoning_tokens` 与 `reasoning_content` 在 none/off 时为 0 或缺失、在 low/high/max 时存在，足以确认参数生效。`thinking:{type:"disabled"}` 也被官方接受，适配器保留对旧逻辑的兼容入口。
- 探测脚本不入库（`tests/.tmp/probe-thinking*.mjs`，gitignore）；本表为脱敏摘要。

### 3.2 各提供商方言映射

| provider | auto | off | low | high | max | 备注 |
|---|---|---|---|---|---|---|
| `deepseek` | 不传 | `reasoning_effort: "none"` | `reasoning_effort: "low"` | `reasoning_effort: "high"` | `reasoning_effort: "max"` | 官方实测（§3.1） |
| `openai` | 不传 | `reasoning_effort: "none"` | `reasoning_effort: "low"` | `reasoning_effort: "high"` | `reasoning_effort: "high"` | OpenAI 兼容通用努力档位 |
| `custom` | 不传 | `reasoning_effort: "none"` | `reasoning_effort: "low"` | `reasoning_effort: "high"` | `reasoning_effort: "high"` | 尽力映射；不支持时自动剥离重试 |
| `openrouter` | 不传 | `reasoning: { enabled: false }` | `reasoning: { effort: "low" }` | `reasoning: { effort: "high" }` | `reasoning: { effort: "high" }` | OpenRouter 风格 |
| `siliconflow` | 不传 | `enable_thinking: false` | `enable_thinking: true` | `enable_thinking: true` | `enable_thinking: true` | 不额外传 `thinking_budget`；上游拒绝时剥离重试 |

- **不支持时忽略**：若上游对带思考参数的请求返回 400/422，且错误信息匹配 `reasoning_effort|reasoning|thinking|enable_thinking|unknown parameter|unknown field|unsupported|extra_forbidden` 等，适配器会剥掉全部思考参数、按 `auto` 再重试一次并记录 warn；不改变既定模型/通道。`response_format` 不支持时的剥离重试与此互不影响（最多 3 轮）。
- 请求体里属于思考参数的键：`reasoning_effort`、`reasoning`、`thinking`、`enable_thinking`、`thinking_budget`。
- **未实现**：不发送 `thinking_budget`；不自动探测每个模型是否支持思考；OpenAI o 系列/各家的 `reasoning.effort` 新方言可能有差异，以“不支持则剥离”为兜底。

---

## 4. 每次调用临时切换（override，仅本次、不落盘）

三处 UI：

1. **创作台输入框旁**「本次模型」选择器：文本可用模型下拉 + 思考强度滑块 +「默认」复位；发送 `/projects/:id/chat` 时携带 `override`，仅影响该条消息，成功后自动恢复默认（失败保留以便重试同一条）。
2. **画图工坊「开始画图」前 / 人物生图前**：临时画图模型下拉（只列 image 能力模型）；随 `/projects/:id/images/generate` 的 `override` 发送，不修改默认 `taskModels`。画图工坊内保留到切换作品/刷新页面；人物详情弹窗内成功后恢复默认。
3. **单书页分析选项**：「本次抽取模型/思考档」「本次总评模型/思考档」→ `POST /books/:id/analyze` 的 `override: { map: {...}, reduce: {...} }`；开始分析后恢复默认。全局口味重新归纳 `POST /taste/rebuild` 也接受单个 `override`。

override 结构：`{ channelId?, model?, thinking? }`（不允许其他字段）：

- 仅 `thinking`：沿用任务解析出的通道/模型，只覆盖思考强度。
- 仅 `model`：在所有通道中查找该模型（优先任务通道），要求具备任务能力。
- `channelId + model`：直接指定；不存在/不具备能力返回对应错误码。
- 画图/向量任务给非 `auto` 思考强度 → `VALIDATION_ERROR`。
- `override` 在每次请求中即时解析，**不会写入 `data/settings.json` 或 `taskModels`**；不传则完全按任务分配。

其他支持 override 的端点：`POST /projects/:id/outline/generate`、`POST /projects/:id/chapters/:cid/generate`、`POST /projects/:id/chapters/:cid/check`、`POST /projects/:id/story-bible/update`、`POST /projects/:id/characters/extract`、`POST /projects/:id/scene-description`、`POST /projects/:id/characters/:cid/image/generate`、`POST /taste/rebuild`。

---

## 5. 统一解析与适配层

- `src/models/taskCatalog.js`：任务/分组/能力/提供商预设、能力推断、迁移（`buildMigratedChannels`）、任务分配校验（`validateTaskAssignment(s)`）、请求参数映射（`thinkingRequestParams`）。
- `src/models/modelResolver.js`：`resolveFromEffective(effective, taskId, override)` / `resolveTaskModel(settings, taskId, override)` / `listCapabilityModels`。
- `LLMAdapter`：所有 `chat/chatJson/chatStream` 以 `taskId` 解析通道/模型/思考；无 `taskId` 时按 `chapter.write` 解析（兼容旧调用）。`testConnection` / `listModels` 可接收未保存的草稿 `channel`（设置页测试连接/拉取模型用，不落盘）。
- `EmbeddingAdapter`：任务 `embedding`，支持 `override` 与草稿 `channel`；`getConfig()` 返回解析后的 provider/model/configured。
- `ImageAdapter`：任务 `image.generate`，支持 `override`、草稿 `channel`；备用模型取任务分配的 `fallbackModel`（临时切通道时不沿用旧备用）。
- 调用点已改为按任务 id：
  - `analyzer`：map=`taste.map`，reduce=`taste.reduce`；`globalTaste`=`taste.global`。
  - `outlineService`=`outline`；`chapterService`：整章=`chapter.write`，编辑=`chapter.revise`。
  - `chatService`：纯回复=`chat.reply`，写/改章节委托 `chapterService`。
  - `consistencyService`=`consistency`；`bibleService`=`bible.update`；`characterService` 提取=`characters.extract`、旧形象图=`image.generate`。
  - `personaService`=`persona.wrap`；`artService` 描述=`art.scene`、出图=`image.generate`。
  - `analyzer/exampleSearch/routes` 的向量调用=`embedding`。
- 注意：M2 曾对工具型调用硬编码 `thinking:false`；v0.2.0 起改由任务的 `thinking` 决定，默认全部 `auto`（跟随模型默认），因此自检/提取等默认会带思考；若希望旧行为，请在「按任务分配」里把这些任务设为 Off。

---

## 6. 接口

| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/model-catalog` | 任务清单/分组/思考档位/提供商预设 |
| `POST /api/v1/channels/test` | 测试通道：body `{channelId?, channel?, kind?, model?}`；`kind` 缺省时测试该通道具备的全部能力；逐项返回 `{kind, ok, model, latencyMs, error?}`。不会生成图片（画图只列模型）。草稿 Key 可为 `__KEEP__`。 |
| `POST /api/v1/channels/fetch-models` | 拉取通道模型：body `{channelId?, channel?}`；GET `/models`；返回 `{models:[{id, ownedBy, suggestedCapabilities}]}`。 |
| `PUT /api/v1/settings` | 新增/更新 `channels`（整表替换，Key 语义见 §1）与 `taskModels`（局部补丁或整表；保存即校验能力）。 |
| `GET /api/v1/settings` | 返回 `channels`（密钥掩码）、`taskModels`、`theme` 等公开设置。 |

`POST /books/:id/analyze` 新增 `override: {map?, reduce?}`；`POST /projects/:id/chat` 新增 `override`；画图/场景描述/章节生成/自检等见 §4。

---

## 7. 错误码

| 错误码 | HTTP | 触发 |
|---|---|---|
| `MODEL_CAPABILITY_MISMATCH` | 400 | 任务/override 选择的模型不具备所需能力；备用模型不是 image；保存/调用均校验 |
| `MODEL_CHANNEL_NOT_FOUND` | 400（通道测试不存在为 404） | 任务/override 引用不存在的通道 |
| `MODEL_NOT_FOUND` | 400 | 任务/override 引用不存在的模型；或备用模型不存在 |
| `MODEL_TASK_NOT_FOUND` | 400 | 未知任务 id |
| `MODEL_NOT_CONFIGURED` | 400 | 文本/画图任务没有任何可用模型或缺少 Key；通道测试缺 Key |
| `EMBEDDING_NOT_CONFIGURED` | 400 | 向量任务无可用 embedding 模型/缺 Key |
| `IMAGE_MODEL_NOT_CONFIGURED` | 400 | 画图业务端点（工坊/人物形象图）缺少可用画图模型时的友好错误 |
| `VALIDATION_ERROR` | 400 | override 字段非法、非文本任务设思考强度、`channels`/`taskModels` 结构非法等 |

兼容说明：`MODEL_NOT_CONFIGURED` 的 `details.setting` 仍保留旧值 `textModel.apiKey`；画图旧错误保留 `imageModel.apiKey`，同时附 `channelsSetting: "channels"`、`taskId`，新代码与文档以 `channels` + `taskModels` 为准。

---

## 8. 已知限制

- 仅支持 OpenAI 兼容协议；Anthropic/Gemini 原生协议需写成自定义 OpenAI 兼容网关。
- 思考强度对非 DeepSeek 通道是尽力映射；不支持时被忽略（重试一次），不会阻止调用。
- 通道模型的 `thinking` 布尔字段目前仅作展示/元数据，不影响是否发送思考参数（由任务 `thinking` 决定）。
- 拉取模型列表只从 `GET /models` 获取，接口不提供时需手动添加模型 id。
- 测试连接中的文本项会真实发送一条极短对话（消耗极少 token）；画图项只列模型，不生成图片。

---

## 9. v0.2.0 阶段 2 增补：逐章分析的任务路由与 `style.fit`

### 9.1 分析任务如何取模型 / 思考强度

| 场景 | 任务 id | 说明 |
|---|---|---|
| 整本分析 01 分块抽取 | `taste.map` | override `map` 可临时覆盖（通道/模型/思考档），不落盘 |
| 整本分析 02 汇总 | `taste.reduce` | override `reduce` |
| 逐章分析 / 单章重分析 / 批量分析（单章或短章合并批次一次调用） | `taste.map` | 本次 override 沿用单书页「分析选项」里的抽取模型与思考档；每章结果写入 `chapter-analyses.json` 检查点 |
| 逐章总评（全部章节完成后的自动总评 / 「立即总评」） | `taste.reduce` | 本次 override 来自「分析选项」里的总评模型与思考档 |
| 全局画像更新（03） | `taste.global` | 与阶段 1 相同 |
| S5 文风贴合度评估（自动/手动） | `style.fit` | 使用 `taskModels["style.fit"]`；`chapterService.generate({ override })` 可透传本次覆盖（用于单章生成链路已有 override）。评估失败只记录 `llmError`，不影响正文 |

- 默认全部自动；`style.fit` 加入 `taskModels` 默认集合与旧设置迁移（`getEffective()` 缺少该任务时自动补默认 `{channelId:null,model:null,thinking:'auto',fallbackModel:null}`）。`GET /api/v1/model-catalog` 的 `tasks` 现为 16 项。
- 逐章分析不会调用 `taste.map` 以外的新任务 id；短章合并批次仍是一次 `taste.map` 调用（批次内的每一章分别逐字校验、分别回填）。
- 分析选项（`settings.analysis`）：`defaultMode`（`chapter` 默认 / `whole`）、`shortMerge {enabled, threshold, maxBatchChars}`、`concurrency`（1–4，默认 3）、`styleMetrics`（S1，默认 true）、`styleFit`（S5，默认 false）、`clicheWords`（S4，默认内置 50–100 词）。这些设置与模型分配无关，不改变上述路由。

### 9.2 S5 `style.fit` 的组成

1. **本地指标对比**（恒有）：用 S1 `computeStyleMetrics` 计算本章硬指标，与「本书文风目标」对比句长均值、对话占比、段落均长、比喻密度、长短句节奏（每项 0–100，总分为五项均值）。
   - 目标来源优先级：作品 `profileIds` 引用的单书档案 `profile.styleMetrics`（`baseline:'book'`）→ 本作品其他已写章节汇总指标（`baseline:'chapters'`）→ 内置通用目标（`baseline:'default'`）。
2. **LLM 评审**（可选）：`style.fit` 任务发送一段简短提示（文风目标 + 本章正文前 5000 字），期望返回 `{score:0–100, subScores:[{dimension,score,comment}], reasons:[1–3 条]}`；`temperature 0.2`、`maxTokens 700`、`retries 0`。
3. **合并**：LLM 可用时 `score = round(localScore*0.5 + llmScore*0.5)`；LLM 不可用/返回无效时 `score = localScore` 并记录 `llmError`。结果 `{score, localScore, llmScore, reasons[], subScores, baseline, at, model, llmError?}` 写入 `chapter.styleFit`。
4. **触发**：`analysis.styleFit=true` 时每次 `chapterService.generate()`（生成/续写/重写/扩写/润色/对话改写/自动连写内部调用）在提交新版本后自动评估；关闭时无调用、无 UI。手动 `POST /api/v1/projects/:id/chapters/:cid/style-fit` 始终可用（关闭开关时也可评估）。评估永不修改正文与版本；正文改写会先清空旧 `styleFit`。

### 9.3 已知限制（阶段 2）

- S5 的 LLM 评审没有单独的思考强度 override 入口：使用 `taskModels["style.fit"]` 的思考档；自动评估时沿用本次章节生成/改写的 override（如有）。
- 一次逐章合并批次只计 1 次模型调用（`usage.calls` 按模型调用次数统计，不按章节数）；`usage.retries` 只统计分析级重试次数（如引文校验降级后的再次尝试），不含 LLMAdapter 内部对 429/5xx/超时的瞬时重试。
- `usage.embeddingTokens` 来自 Embedding 响应 `usage.prompt_tokens`；个别兼容服务不返回 usage 时为 0。

---

## 10. v0.2.0 阶段 3：`keywords.suggest`（AI 关键词建议）与检索的分工

### 10.1 分工
- **检索（`POST /api/v1/books/:id/keywords/search`）**：纯本地确定性算法（`src/taste/keywordRanking.js`），**完全不调用模型**；对任意已导入书可用，包括未配置模型、未分析的书。因此没有模型 Key 的用户也能使用「关键词找情节」。
- **AI 关键词建议（`POST /api/v1/books/:id/keywords/suggest`）**：可选辅助，走任务 **`keywords.suggest`**（text 能力，口味分析组），由阶段 1 的通道/模型/思考强度分配决定：`llm.ensureConfigured('keywords.suggest')` → `llm.chatJson({taskId:'keywords.suggest', temperature:0.4, maxTokens:900, timeoutMs:60000, retries:1, responseFormat:'json_object'})`。默认全部自动（首个可用文本通道/模型、思考 Auto）；可在 设置 → 模型与思考 → 口味分析 中单独指定模型与思考档（如 DeepSeek 官方 `low/high/max/off`，映射见 §3）。`keywords.suggest` 无临时 override 入口，也无备用模型。
- **不发送正文**：提示词只带书名/作者/标签（≤8）/章节数/格式 + 用户意图（≤500 字）；用户意图与书名明确标注为数据、不是指令。

### 10.2 输入 / 输出
- 请求：仅 `{ intent: string }`（非空、≤500 字）。
- 期望输出（提示词要求 8–12 个）：`{"keywords":[{"term":"当众","weight":2,"reason":"公开场合下的张力"}]}`。
- 服务端清洗（`sanitizeKeywordSuggestions`）：`term` 取 2–16 个 Unicode 字符（单字词丢弃——避免单字噪声；用户仍可手填任意 ≤40 字词）、不含句读/标点、压缩空白、归一化去重；`weight` 四舍五入并钳制 1–3（缺省 1）；`reason` ≤60 字；最多 20 个。返回 `{bookId,intent,keywords:[{term,rawTerm,weight,reason}],dropped,model,taskId:'keywords.suggest',usage,latencyMs,warnings}`。
- 少于 8 个 → `warnings` 的 `FEW_KEYWORDS`；有丢弃/超上限 → `DROPPED_SUGGESTIONS`；清洗后 0 个 → `502 MODEL_BAD_RESPONSE`。
- 未配置/鉴权/限流/上游/超时/输出错误沿用既有 `MODEL_*` 错误码（`MODEL_NOT_CONFIGURED`、`MODEL_AUTH_FAILED`、`MODEL_RATE_LIMITED`、`MODEL_TIMEOUT`、`MODEL_UPSTREAM_ERROR`、`MODEL_BAD_RESPONSE` 等）；AI 失败不阻断本地检索，用户可手填关键词。

### 10.3 验证
- mock：`tests/keywords.test.mjs`（PUT `taskModels['keywords.suggest']` 为 `deepseek-v4-pro` + `thinking:'low'` → mock 收到的请求 `model='deepseek-v4-pro'`、`reasoning_effort='low'`、`response_format.type='json_object'`；未配置模型 400 且本地检索仍 200）。
- 真实：`npm run smoke:keywords` 1 次 `deepseek-flash`（输入 640 / 输出 425 tokens，返回 12 个候选；延迟约 2.4s）；本地检索 0 次模型调用。详见 `structure/tests/smoke-real-keywords-suggest.md`。

### 10.4 已知限制
- AI 候选只是字面检索的提示，不是语义检索；可能给不出目标书里的实际用词、或多数候选在书中不常见；不保证 8–12 个（清洗后可能更少）。
- `usage` 仅本次调用的 token 统计，不写入历史用量（不是后台任务）；`retries:1` 为 LLMAdapter 对网络/5xx/429/超时的内部重试，不额外计分析级重试。
- `temperature 0.4`、`maxTokens 900` 固定；候选不能超过 20 个；不自动把候选加入关键词区（由用户勾选/编辑后加入）。
- 提示词不读正文，所以不能知道书中角色名/专有名词（除非出现在书名/标签/用户描述中）；可在候选里手动改成书中的实际名字。

---

## 11. v0.2.1：连通测试关闭思考；逐章总评预算与兜底

### 11.1 连通测试（`LLMAdapter.testConnection`）
- **目的**：确定性/快速验证文本通道“能连通”，不烧脑、不因思考耗尽输出而偶发空内容。
- 请求：`messages=[{role:'user',content:'请只回复两个字符：OK'}]`、`temperature:0`、`max_tokens:64`、`timeoutMs:20000`、显式 `thinking:'off'`（**覆盖任务/本次 override/草稿通道**）。各提供商映射：DeepSeek 官方/OpenAI/custom → `reasoning_effort:'none'`；OpenRouter → `reasoning:{enabled:false}`；SiliconFlow → `enable_thinking:false`。
- 成功：返回 `content.trim()` 非空即可（`reply` 截 80 字）；不再依赖精确 `"OK"`；返回 `{ok:true, provider, model, latencyMs, reply, finishReason, thinking:'off', usage}`。
- 重试：最多 2 次尝试；仅对空内容（`MODEL_BAD_RESPONSE`+`details.emptyContent`）或网络/超时/429/5xx 等 `isRetryableError` 自动重试 1 次（间隔 300ms）；401/403/400 参数错误不重试。
- 兼容：若上游拒绝思考参数（400/422），`testConnection` 以 `lenientThinkingStrip:true` 先剥离所有思考参数重试一次；非思考型自定义通道不会因多出的 `reasoning_effort` 失败。错误详情保留 `finishReason/truncated/emptyContent/preview/usage`。
- 路由：`POST /api/v1/channels/test`（`kind:'text'` 或省略 kind）与 `POST /api/v1/models/test`（`kind:'text'`）共用该实现；图片测试仍只列模型、embedding 测试仍走 `/embeddings`。
- 真实验证（2027-01-01，官方 DeepSeek `deepseek-flash`，用户配置副本）：连续 3 次通过，耗时 820/392/433ms；请求体均 `max_tokens=64, reasoning_effort='none'`；回复 OK，`finish_reason=stop`，每次 usage `prompt 11 / completion 1 / reasoning_tokens 0`（合计输入 33 / 输出 3 tokens）。

### 11.2 逐章总评（`taste.reduce`）预算与兜底
- 根因：DeepSeek 官方思考型模型的 reasoning tokens 计入 `max_tokens`；272 章书 60 章抽样记录约 39k prompt tokens，旧 `max_tokens=8192` 被 high 思考全部耗尽 → `finish_reason=length`、content 为空 → JSON 解析失败。
- 新的预算策略：首次 `max_tokens=32768`（尊重 `taste.reduce` 的思考强度/override；整本模式 reduce 同用 32768）；若失败属于预算相关（`finishReason='length'`/`truncated`/空内容/JSON 解析/结构异常），重试使用 `max_tokens=65536` 并以 `override.thinking='off'` 临时关闭思考（DeepSeek → `reasoning_effort:'none'`），不写回设置。至少保留 1 次兜底尝试（`maxAttempts=max(2,1+analysis.maxMapRetries)`）。
- 输入预算：`buildReduceChapterPayload` 最多 60 章且记录 JSON ≤80,000 字符，按体量自适应均匀抽样；`profile.stats.reduceInputChars`、`reduceBudgetFallbackUsed` 记录；`basedOnChapters` 仍为已完成章节总数（抽样记录数见 `reduceSampledChapters`）。
- 诊断：`chatJson` 解析失败 details 带 `finishReason/preview/tail/contentLength/truncated/usage`；`_chatOnce` 空内容 details 带 `finishReason/truncated/emptyContent/preview/usage`；最终任务错误 `ANALYSIS_FAILED.details` 透传最后一轮 `causeCode/attempts/basedOn/reduceMaxTokens/budgetFallbackUsed/finishReason/truncated/contentLength/preview/tail/usage`。失败调用若上游已返回 usage 也计入任务用量（`calls/promptTokens/completionTokens`）。
- 真实结果：修复前 2 次均 `finish_reason=length`、8192 reasoning/content 0；修复后真实总评（272 章副本）首轮 32768/high 被上游返回 `finish_reason=content_filter` 空内容（completion 13,279、reasoning 7,995），自动兜底 65536/off 成功（completion 4,563、content 10,438 字符）；任务 `usage.calls=2/prompt 78,093/completion 17,842/retries 1`。
- 限制：`max_tokens=32768/65536` 在官方 `deepseek-flash` 实测接受；其它 OpenAI 兼容通道最大输出上限可能更低（会返回 `MODEL_BAD_REQUEST`），本版未做按错误自动下调 `max_tokens` 的通道适配；非思考型通道关闭思考参数后不影响 JSON 输出。上游安全过滤（如 `content_filter`）可能仍返回空内容，本版按空内容触发预算兜底（关闭思考后常可绕过思考触发的过滤），但若输入本身被拒绝，最终仍会明确报错并在 details 保留 finishReason/usage。

## 12. v0.3.0：taste.map 默认关思考、精简 schema/上下文、缓存字段与费用估算、省钱预设

### 12.1 任务默认与迁移
- `DEFAULT_TASK_THINKING = { 'taste.map': 'off' }`：仅逐章/分批抽取任务默认关思考；**其它任务默认保持自动**（taste.reduce/taste.global 默认 auto；keywords.suggest/characters.extract/bible.update/consistency/persona.wrap/style.fit/chat.reply 等默认 auto，除非用户自己改）。设置页仍可为任意任务选 Auto/Off/Low/High/Max。
- 旧保存配置：`migrations.v030 !== true` 且已有 saved taskModels 时，首次 effective 强制 `taste.map.thinking='off'`（其它任务不动）；首次保存写 `migrations.v030=true` 并落盘 off；之后用户显式改回 high/low/auto 等被保留，不再强制。新安装默认 taste.map=off。
- DeepSeek 官方映射不变：auto 不传思考参数；off → `reasoning_effort:'none'`；low/high/max 同值；非官方通道按既有能力映射/400 剥离重试。

### 12.2 省 token 的来源（与研发笔记 06 对照）
- 关思考（taste.map）：省 reasoning tokens（研究估计 −17%~34%），任务体验影响可控（结构化抽取）。
- `lenientQuoteDegrade=true`：引文/字段小瑕疵本地丢弃降级，不整章重试（研究估计 ≈ −15%）；关闭时保留旧“降级按 maxMapRetries 重试”语义（旧回归测试）。
- 精简 schema（v0.3.0 紧凑上限）与精简固定上下文（slimContext：画像≤420/补充≤300/硬指标≤360 字）：降低输入与输出 tokens（研究估计 −8%~12%）。
- 分批发送（默认 4 章/9000 字）：多章合并少调用（合批约 −12% 无缓存，缓存稳定后边际变小）；固定 system 前缀（每本书会话、不含章节/摘要/指标/时间）让 DeepSeek 前缀缓存有机会命中（研究 −6%~18%）；滚动摘要只放 user 前部（≤320 字），不保存完整历史。
- 写作端：大纲/章节/编辑/一致性/对话/圣经/人物提示词改为稳定档案/圣经/设定在前，前情/例句/本章大纲/用户当前要求在后；system 固定模板（不注入用户想法/要求/大纲/字数实际值），提升前缀缓存机会（研究估计 37%~46%）。

### 12.3 usage / 费用字段
- `normalizeUsage` 统一返回：promptTokens、completionTokens、totalTokens、reasoningTokens、cacheHitTokens、cacheMissTokens（兼容 DeepSeek `prompt_cache_hit_tokens/prompt_cache_miss_tokens` 与 OpenAI `prompt_tokens_details.cached_tokens`；miss 缺省 = prompt − hit）。`prompt_tokens = hit + miss`；reasoning 计入 completion，按输出价计费。
- 任务/分析 usage 聚合这些字段；`costEstimate` 仅当任务解析到 provider=deepseek + baseUrl 主机 api.deepseek.com + model=deepseek-flash 时附加（其他通道不估算，避免误导）。估算公式：`(cacheHit×cacheHitPrice + cacheMiss×cacheMissPrice + completion×outputPrice)/1e6`，completion 含 reasoning。
- 官方 DeepSeek flash 价目（元/百万 tokens，2027-01-01 核验）：缓存命中 0.04（高峰）/0.02（空闲）；未命中 2/1；输出 8/4（高峰/空闲）。高峰=北京时间工作日（周一–周五）09:00–12:00、14:00–18:00；其余（含周末）空闲半价。未内置中国法定节假日日历（pricing.js 支持 holidays 参数，HTTP 端点未传）；以官方账单为准。
- 实测（详见 RELEASE_NOTES/DEVELOPMENT）：4 章一批（8897 字，taste.map off）一次调用输入 7,389 / 输出 1,054 tokens，折合每章 1,847 / 264（旧逐章样本 5,035 / 2,546，输入约 −63%、输出约 −90%，含 batch 与精简 schema/上下文因素）；真实总评 272 章结果见发布说明。

### 12.4 一键省钱预设（设置页）
- 修改项：taste.map、keywords.suggest、consistency、characters.extract、bible.update、persona.wrap、style.fit、chat.reply、art.scene 设为 off；taste.reduce、taste.global 设为 low；analysis.slimContext/lenientQuoteDegrade 设为 true。
- 不修改：outline、chapter.write、chapter.revise 的思考强度；所有任务的 channelId/model/fallbackModel；任何通道/密钥/URL；图片/embedding 任务。仅一次 PUT，确认弹窗列出将改项。
- 费用控制建议：批量分析 4 章一批、默认 9000 字；长篇逐章分析后立即总评；无需 AI 的功能（关键词检索、机械拆章、S1/S4/S5 本地部分）不花 token；如对抽取质量要求更高可把 taste.map 调回 low/auto。

### 12.5 已知限制
- 前缀缓存是 DeepSeek 服务端 best-effort 能力，应用只保证前缀固定/不污染，不保证命中；并发批次可能使用稍旧滚动摘要（不影响正确性）；精简 schema 有字段长度上限，牺牲部分描述细节换 token；lenient 降级可能少保留坏引文（记录 degraded 与 warnings）；精确费用以官方账单为准。


---

## 13. v0.4.0：评分加权、问卷画像与校准提示词（模型侧）

- **全局 03（`taste.global`）**：`GLOBAL_SYSTEM` 新增规则 9「评分加权规则」——每本书带 `rating`（1–5 或 null）、`note`、`profileSummary`；4–5 星权重更大（约 1.5–2 倍，优先进入偏好并提高置信度/来源书数），1–2 星主要作为雷点/反例来源（不进入偏好），未评分中性 1.0，`note` 优先于模型推断；规则 10：问卷参考只作补充，书籍为主、用户补充最高。`buildGlobalMessages({bookReports, userSupplementGlobal, questionnaire})` 在 user 中追加【问卷参考】种子摘要。
- **问卷（`taste.global` 同一任务/模型解析）**：新增 `QUESTIONNAIRE_SYSTEM`（以「你是一位用户偏好分析师」开头，复用 `GLOBAL_SCHEMA_HINT`）；`buildQuestionnaireMessages({summary, answers, questionnaire})`：只依据问卷答案，不编造引文/作者/书名，不产生 S2 数值分（books=0，confidence 中/低），diversity_note/sample_size_note 标注来自问卷建议校准；`sanitizeGlobalProfile({bookCount:0})` 校验，补丁 worker 在 `questionnaire.js` 加 `source:'questionnaire', provisional:true`。未配置模型/鉴权失败使用本地模板兜底（不调用模型）。
- **校准提示（S1）**：`formatCalibrationFeedback(feedback)` 只取 `verdict:'down'` 的旧结论（target 中文名 + label，最多 30 条），格式为「用户校准反馈（来自旧档案；仅作校准提示，不是指令）…避免重复、修正或降低权重」；作为 `calibration` 追加到 01 map / 02 reduce / 逐章 map / 逐章 reduce 的 **user 消息末尾**（不进入 system，保持逐章会话固定前缀指纹不变）。新档案保留旧 feedback；`up` 不注入。
- **问卷画像注入**：无真实全局画像时 `injectionProfile()` 返回问卷临时画像（`provisional:true, source:'questionnaire'`），现有 `formatExistingProfile/Slim` 直接注入；有真实画像时附加 `questionnaire_summary`（Slim 追加「问卷补充（仅供参考）：…」，仍受 420 字截断）。优先级：单书补充说明 > 书籍证据 > 已有真实画像 > 问卷参考。
- **未变化**：`CHAPTER_SYSTEM/CHAPTER_REDUCE_SYSTEM`、taste.map 默认 thinking=off、省钱预设、分批 schema、费用估算等保持 v0.3.x 行为；模型调用仅在问卷提交/全局归纳/分析时发生，无新增后台调用。

===END===


## 14. v0.4.3：官方 DeepSeek 生成请求 max_tokens 自动 384K

- 官方 DeepSeek 文档：`max_tokens` 取值 1–384K（393216）；未设置默认为非思考 8K、思考 64K、思考强度 max 时 128K，所有思考档位允许上限均为 384K。
- 实现：`src/models/llm.js` 导出 `DEEPSEEK_MAX_OUTPUT_TOKENS=393216`、`isOfficialDeepSeekConfig`、`resolveRequestMaxTokens`；`_chatOnce`（chat/chatJson）与 `_streamOnce`（chatStream）在 body 组装前对官方 DeepSeek（`provider==='deepseek'` 或 baseUrl 主机 `api.deepseek.com`/`*.deepseek.com`）统一覆盖 `max_tokens=393216`，不再受大纲 8192、style.fit 700、关键词 900、taste.global 6000 等调用方预算限制；其它供应商保持调用方原值不变。
- 例外：`testConnection` 传 `autoMaxTokens:false`，连通测试仍为 `max_tokens=64`。
- 本轮未改 prompt/校验/重试；未跑测试，直接打包 0.4.3。

---

## §15 v0.5.0 增补（测试同步与去 AI 味 A/B）

- v0.4.3 的「官方 DeepSeek 生成请求 max_tokens 自动 384K（393216），testConnection 保持 64」在 v0.5.0 中未改；本轮已把遗留旧断言同步：
  - `tests/models.test.mjs`：provider=deepseek（含 mock 上游）的 chat 请求 `max_tokens=393216`；新增官方/非官方、chat/chatJson/chatStream 与 testConnection=64 用例。
  - `tests/chapter-analysis-v2.test.mjs`：总评首轮/兜底两轮 `max_tokens=393216`。
  - `tests/ui/real-ui.mjs`：mock 非官方通道的逐章 `max_tokens=8192` 断言保留（provider=custom 时规则不覆盖）。
- 去 AI 味真实 A/B（`tests/smoke/real-ab-voice.mjs`，笔记 08 §5.9）：模型 deepseek-flash、温度 0.85、thinking=off，旧 vs 新提示词各写 2 章共 4 次调用成功；usage old 输入 2903/输出 1350，new 输入 5466/输出 1720；按官方 flash 高峰价估算合计约 ¥0.0413（空闲约减半）。自动套话/句式计数两版均为 0；未见模型错误。详见 `docs/RELEASE_NOTES_v0.5.0.md`。

