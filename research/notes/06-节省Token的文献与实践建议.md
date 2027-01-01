# 笔记 06 · 节省 Token 的文献与实践建议（DeepSeek 官方 API · 小说分析 / 写作）

> 主题：在「知鱼 DeepFin」的两个主场景——导入小说后的**逐章分析 / 总评**与**大纲 / 逐章正文 / 改写**——如何用公开文献、官方文档与工程实践把 token 账单降下来。
> 核验日期：**2027-01-01（北京时间）**。价格与规则以当天官方页面为准，官方可能调整；落地前请复查 §6 的链接。
> 约定：**【事实】** = 官方文档 / 论文 / 工程文章原文可查；**【估算】** = 本文给出的公式 + 假设，不是账单；**【建议】** = 对 DeepFin 的取舍，需按自己的数据验证。
> 方法：只用 web_search / web_fetch 查公开来源，未调用任何付费 API；读过的项目现状只来自 `structure\` 下的说明文档（taskCatalog / llm / taste.analyzer / taste.prompts / creation.context / creation.prompts / smoke-real-summarize-book）。
> 关联：`research\notes\01–05`；新增来源编号接 `research\sources.md` 的 #35（#36–#58）。

---

## 0. 结论速览（给 Chief）

1. **分析账单的大头在输出，不在输入**：按样本外推，输入 1.61M / 输出 0.82M tokens；按 deepseek-flash 高峰价，输入占约 33%、输出占约 67%。**思考 token 计入输出**，所以「关思考 / 降思考」是单笔最大的杠杆。
2. **抽取类任务默认关思考**：按思考占当前输出 25%–50% 估算，可省 **17%–34%**（中位约 27%）。项目自己的真实冒烟里，`taste.reduce` 用 `thinking=high` 两次把 8,192 预算全烧在 reasoning 上、content 为空；关思考后 4,563 completion tokens 产出 10,438 字符 JSON，引文逐字校验通过。**这是最有把握的一条**，先 A/B 5–10 章再改默认。
3. **固定前缀缓存能省，但只占分析账单的 6%–18%**：每本书的 system/schema/稳定补充约 1–3k tokens，按命中率 90% 估算；若按样本校准前缀约 2.5k，节省约 15%（高峰 ¥9.7 → ¥8.3）。DeepSeek 缓存命中价只有未命中的 **1/50**（Flash），但**只匹配从第 0 个 token 开始的前缀**，且是 best-effort、数小时到数天不用会被清理。
4. **合批 4 章在「没有缓存」时省约 12%；一旦前缀稳定命中，再合批只多省约 3%**——因为省下的固定前缀本来就是 ¥0.04/M 的命中 token。合批的真正收益是减少调用次数、摊薄每调用的固定思考开销，以及降低每书前两次未命中的损失；风险是截断和串章被放大 4 倍。
5. **重试是隐藏大头**：13 次调用 / 11 章 → 约 +18% 调用，全去掉约省 **15%**。建议「引文校验失败 → 本地降级；只对 JSON 解析失败 / 缺章 / 空内容重试，且最多 1 次」。
6. **Schema 精简 20%–30% 可再省 8%–12%**。现有 schema 已限制每层 1–5 条、单条 ≤50 字、引文 1–2 条；应先**本地**统计各字段真实 token 占比，再决定砍哪几个，不要拍脑袋。
7. **空闲时段半价是最干净的一刀**：北京时间工作日 9:00–12:00、14:00–18:00 之外（含周末与法定节假日）全为空闲时段，空闲价 = 高峰价一半。把整章批量分析放到空闲时段 = **直接 50% 折扣**，对效果零影响（只需调度/提示）。
8. **组合估算（缓存 + 思考 off + schema −30% + 去重试 + 合批 4 章）**：高峰 **¥9.7 → ¥3.7（−62%）**，空闲 **¥4.9 → ¥1.85**。只做纯工程组合（缓存 + 合批 + 去重试，思考与 schema 不动）约 **−29%**。
9. **写作场景缓存更值钱**：写作端主要上下文块（口味档案、故事圣经、出场人物、世界规则、口吻参照、例句）上限合计约 1.8 万字符，其中稳定部分约 8–12k tokens。假设稳定前缀 8–12k、可变 3k、输出 2k tokens/章、命中 90%，逐章生成总成本可降 **37%–46%**。前提是这些稳定块**逐字不变、永远排在消息最前**；可变内容（前情、例句、章节简报、用户要求）一律放末尾。
10. **与 Chief 说的「272 章全量约 ¥3」有差距**：按 13 次样本外推的账单是 **¥9.7（高峰）/ ¥4.9（空闲）**。差额可能来自实际输出/思考更低、缓存命中、样本章节偏长、或调用时点不同。下文所有绝对金额都按样本外推口径给出；百分比结论相对稳健。**建议用项目自己记录的 `lastRun.usage.reasoningTokens / completionTokens` 校准一次**（§4.3）。

---

## 1. 官方计费与缓存机制（事实）

### 1.1 DeepSeek 现行价目（2027-01-01 核验）

单位：人民币元 / 百万 tokens。来源：[DeepSeek 模型 & 价格](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)（中文页；英文页 $0.003/0.006 等与中文页一一对应）。

| 项目 | deepseek-flash | deepseek-v4-pro |
|---|---|---|
| 模型版本 | DeepSeek-V4.1-Flash-1214 | DeepSeek-V4-Pro-0813 |
| 上下文 / 最大输出 | 1M / 384K | 1M / 384K |
| 输入 · 缓存命中（高峰 / 空闲） | **0.04 / 0.02** | 0.30 / 0.15 |
| 输入 · 缓存未命中（高峰 / 空闲） | **2 / 1** | 9 / 4.5 |
| 输出（高峰 / 空闲） | **8 / 4** | 27 / 13.5 |
| 命中价 ÷ 未命中价 | 2%（1/50） | 3.3%（1/30） |

- **高峰时段**＝北京时间周一至周五（不含中国法定节假日）9:00–12:00、14:00–18:00；**其余时段（含周末及中国法定节假日全天）为空闲时段**，空闲价 = 高峰价的一半。换算：每周高峰 7h×5＝35h，其余 133h（约 79%）为空闲；英文页对应 01:00–04:00、06:00–10:00 UTC。
- `deepseek-flash` 现由 DeepSeek-V4.1-Flash-1214 提供服务；思考模式**默认打开**，effort 默认 `high`；JSON 输出、工具调用、对话前缀续写（Beta）均支持。
- 计费口径：「根据模型输入和输出的总 token 数进行计量计费」，「模型调用费用 = token 消耗量 × 模型单价」。**同一 token 只会按 未命中 / 命中 / 写入 之一计费**（DeepSeek 无单独写入费；OpenAI、Anthropic 的写入费见 §1.5）。
- **没有找到官方 Batch API**：本次检索的 DeepSeek 官方价目页、指南目录与 Chat Completions / Messages API 参考里都没有异步批量接口或批量折扣；能拿到「半价」的官方途径就是空闲时段（§1.1）。第三方对比文也称 DeepSeek「无 batch endpoint，靠 off-peak 半价」——此句仅作佐证，不当官方事实。

### 1.2 思考 token 怎么计费

- **思考模式的开关与强度**（[思考模式](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)）：`thinking: {type: enabled|disabled}` 或 `reasoning_effort: none|low|high|max`；`none` 关闭，**默认开启且默认 `high`**。`minimal`→`low`，`medium`/`xhigh`→`high`，`ultra`→`max`。DeepFin 的「自动」= 不传参数 = 官方默认 = **思考开启、effort=high**；「off」= `reasoning_effort:'none'`。
- **思考 token 算在输出里**：Chat Completions 的 `usage.completion_tokens_details.reasoning_tokens` 是「推理模型所产生的思维链 token 数量」，是 `completion_tokens` 的明细；Messages API 写得更直白——`output_tokens`「开启思考时包含思考 token」，`thinking_tokens`「已包含在 output_tokens 中」。**因此思考 token 按输出价（Flash 高峰 ¥8/M）计费**，不是按输入价。
- **`max_tokens` 也把思考算进去**：未设置时，非思考模式默认 8K、思考模式默认 64K（`max` 时 128K）；`finish_reason: length` 表示达到 `max_tokens` 或被上下文截断（[API 参考](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)）。项目实测同样证实 reasoning 会耗尽 `max_tokens`：`smoke-real-summarize-book.md` 记录 `max_tokens=8192 / high` 时 `reasoning_tokens=8192`、`contentLen=0`。
- **思考模式下的参数坑**：`temperature`、`presence_penalty`、`frequency_penalty` 设置不报错但**不生效**；`top_p` 在 Flash 思考模式下只接受 0.95–1.0，非思考模式恒为 1.0。
- **多轮**：不带 `tools` 时，上一轮的 `reasoning_content` 无需回传、也不会拼进上下文（对多轮对话是好事：不重复计费）；带 `tools` 时必须回传并会拼接。
- 结论（事实层面的推论）：一条请求的费用 ＝ `prompt_cache_hit_tokens × 命中价 + prompt_cache_miss_tokens × 未命中价 + completion_tokens × 输出价`，其中 `completion_tokens` 含 `reasoning_tokens`（与 `safety_tokens`）；`prompt_tokens = hit + miss`。

### 1.3 上下文硬盘缓存（DeepSeek）如何命中

来源：[上下文硬盘缓存](https://api-docs.deepseek.com/zh-cn/guides/kv_cache/)。要点原文转述：

- **默认开启**，所有用户无需改代码；每个请求都会触发缓存构建；后续请求与之前请求**前缀重叠**的部分从缓存拉取，算「缓存命中」。
- **只认前缀，而且要求「完整匹配缓存前缀单元」**：受 Sliding Window Attention 机制影响，每条缓存前缀是独立完整单元；后续请求只有**完整匹配**某个已落盘的缓存前缀单元才算命中。不是「任意长度前缀匹配」。
- **缓存前缀单元的落盘时机有三类**：
  1. **请求边界**：每次请求的**用户输入结束位置**与**模型输出结束位置**各产生一个单元；
  2. **公共前缀检测**：系统检测到多次请求之间存在公共前缀时，把该公共前缀作为独立单元落盘；
  3. **固定 token 间隔**：长输入/长输出中按一定 token 间隔切出单元，避免长前缀迟迟等不到结束位置而完全无法缓存。
- **官方例子**（直接决定缓存预热次数）：
  - 第 1 轮 `A+B`、第 2 轮 `A+B+C` → 第 2 轮完整匹配 `A+B`，命中 `A+B`。
  - 第 1 轮 `A+B`、第 2 轮 `A+C` → 第 2 轮不命中；但系统识别公共前缀 `A` 并落盘；第 3 轮 `A+D` 才命中 `A`。**也就是说，每本书的前 1–2 次调用大概率不命中。**
- **缓存字段**（`usage`，[API 参考](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)）：`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens`，以及等价的 `prompt_tokens_details.cached_tokens`；`prompt_tokens = hit + miss`。
- **有效期与保证**：缓存是 **best-effort，不保证 100% 命中**；缓存构建需要几秒；「不再使用的缓存会自动清理，**通常数小时到数天**」。硬盘缓存只匹配输入前缀，不影响输出随机性。
- DeepSeek **没有** OpenAI/Anthropic 那种显式 `cache_control` 断点或 TTL 参数；也没有公开命中率、TTL 的 SLA。
- 对 DeepFin 的直接含义：
  - 同一本书连续跑 272 章：理想情况只有每书前 2 次（以及并发池第一批）未命中；其余命中整段稳定前缀。**前缀必须是「从第 0 个 token 起逐字相同」**。
  - 跨书：如果 system 里的全局口味画像、schema、规则完全相同，它们是跨书共享的公共前缀；**共享且不变的内容放最前，每书稳定的内容放其后，每批/每章变化的内容放最后**。
  - 中途改了 system（哪怕改一个字、加个时间戳、换键序）→ 从改动处往后全部失效。
  - 跨天/隔很久再点「重新分析」：缓存可能已被清理，按未命中计；别把命中当保证。

### 1.4 JSON 模式与结构化输出（事实）

- DeepSeek 的 [JSON Output](https://api-docs.deepseek.com/zh-cn/guides/json_mode/)：设 `response_format={'type':'json_object'}`；**system/user 里必须含 `json` 字样并给出格式样例**；**必须合理设置 `max_tokens` 防截断**。官方明确警告：若模型输出无法识别为 JSON，API 会把非 JSON 内容替换成空格（`U+0020`），返回的 `content` **可能只有空格（看起来为空，`finish_reason` 仍可能是 `stop`）**，代码要对空 `content` 兜底。`finish_reason=length` 时内容可能被部分截断（[API 参考](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)）。
- 可选 `response_format.type` 只有 `text` 与 `json_object`（没有 `json_schema` 严格模式）→ **DeepSeek 只保证「是合法 JSON」，不保证「符合你的 schema」**；字段是否齐全、类型是否正确、引文是否逐字，仍须本地校验（项目已有 validator + sanitize）。
- 对照 [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs)：`json_schema` + `strict: true` 可约束输出**遵守 schema**（JSON mode 只保证合法 JSON）；即便如此仍要处理 refusal、截断、以及「输入与 schema 完全无关时模型可能幻觉填字段」。DeepFin 当前用 DeepSeek，不能指望 schema 强约束，**本地校验是必需项而不是可选项**。

### 1.5 其他主流 API 的 prompt caching（简述对照）

| | DeepSeek | OpenAI | Anthropic |
|---|---|---|---|
| 触发方式 | 全自动，无断点参数 | 自动；GPT-5.6+ 另支持显式断点 / `prompt_cache_key` 路由 | **显式** `cache_control` 断点，最多 4 个 |
| 最小可缓存长度 | 未见公开的固定门槛（按「前缀单元」匹配） | GPT-5.6+：1024 tokens；更早模型 1024 tokens、按 128 token 递增 | **512–4,096 tokens，按模型不同** |
| 写入费 | 无单独写入费 | GPT-5.6+：默认 30 分钟 1.25×，12 小时 2.5×（按未缓存输入价） | 5 分钟 **1.25×**；1 小时 **2×** |
| 读取（命中）价 | Flash 0.04 / Pro 0.30（高峰，元/M）＝未命中价的 2% / 3.3% | 「最高可省 95%」，按模型不同 | **0.1×**（多数）；Opus 5.6/5.5、Sonnet 5.6/5.5 为 **0.05×**；Fable 5.2 / Mythos 5.2 为 **0.025×** |
| 有效期 | best-effort，不用后数小时到数天清理 | 更早模型 in-memory 约 5–10 分钟不活动（最长 1h）；24h 保留（非 ZDR 默认） | 5 分钟或 1 小时；**每次读取免费刷新**生命周期；回溯窗口 20 个块 |
| usage 字段 | `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` | `usage.input_tokens_details.cached_tokens`（GPT-5.6+ 另有 `cache_write_tokens`） | `cache_creation_input_tokens` / `cache_read_input_tokens` |
| 批量折扣 | 未查到 Batch API；空闲时段半价 | Batch API **50% off**，24h 内 | Batch API **50% off**，可与缓存叠加 |

来源：OpenAI [Prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)、[Prompt Caching 201](https://developers.openai.com/cookbook/examples/prompt_caching_201)、[Batch API FAQ](https://help.openai.com/en/articles/9197833-batch-api-faq)；Anthropic [定价](https://platform.claude.com/docs/zh-CN/about-claude/pricing)、[提示缓存](https://platform.claude.com/docs/zh-CN/build-with-claude/prompt-caching)、[优化成本与智能](https://platform.claude.com/docs/zh-CN/about-claude/models/optimizing-for-cost-and-intelligence)。

Anthropic 官方还给了几组**实测参考**（事实，但为厂商自家流量/基准，不可直接迁移到中文小说分析）：
- 智能体循环的真实流量里，输入中位数 **84%** 从缓存读取，前 10% 的循环 ≥94%；「构建良好的循环在任务深处只有 <1% 输入付全价」；**低于约 80% 就应排查破坏缓存的因素**。
- 无缓存 vs 有缓存的每个任务成本：SWE-bench Pro 差 3.1–3.3 倍，短会话差 1.7 倍，一个小型分诊智能体差 7.3 倍——**可复用轮次越多，缓存越值钱**。
- 一个 **40 轮**的任务会把第一轮内容重发 40 次，**任务成本大致随轮次数平方增长**；缓存不停止重发，但把重发部分降到 1/10 或更低。

### 1.6 没查到 / 需标注的点

- DeepSeek 官方**未公开**缓存命中率的保证、缓存容量的具体数值、按分钟计的 TTL；只写「best-effort」「数小时到数天」。
- DeepSeek **未查到** Batch API、结构化输出 `json_schema` 严格模式、缓存写入/过期参数。
- 现行价目表未提「缓存存储费」；本文不假设存在或不存在，只按命中/未命中/输出三项计费。
- OpenAI/Anthropic 的具体单价与模型能力变化很快，本笔记只引用其**机制与乘数**作对照，不把具体美元价用于 DeepFin 估算。

---

## 2. 分析场景：省 token 的做法与证据

### 2.1 prompt caching 的前缀设计

**事实/实践**
- OpenAI Cookbook（[Prompt Caching 201](https://developers.openai.com/cookbook/examples/prompt_caching_201)）的最优先建议：**把稳定内容放前面**——指令、工具定义、schema；把易变内容（用户输入、动态值、会话数据）放**最后**；「哪怕早期 token 的微小变化也会让精确前缀匹配失效」。常见事故：把时间戳/日期放在 system 开头（可挪到 metadata）。工具定义、schema 及其顺序都算在前缀里，改名、改顺序、改指令都会让缓存失效。Codex CLI 的做法是：system 指令、工具定义、沙箱配置、环境上下文保持相同且顺序固定；运行中变更通过**追加新消息**而不是改旧消息。
- Manus（[Context Engineering for AI Agents](https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus)）：如果只选一个指标，就是 **KV-cache 命中率**；做法是（1）前缀稳定，单 token 差异会让其后全部失效；（2）**append-only**，不改之前的动作/观察，**序列化要确定**（很多语言/库的 JSON 键序不保证稳定）；（3）需要时显式设断点。Manus 还观察到 agent 的输入:输出 token 约 **100:1**。
- Anthropic 提示缓存文档：缓存覆盖完整前缀 `tools → system → messages`，**逐字节精确匹配**；缓存按顺序匹配，任何位置改动都会让其后全部失效；「将每个请求特有的文本（状态行、时间戳等）放在最新一轮的末尾、最后一个断点之后」。

**DeepFin 现状（据 `structure\`）**
- `buildChapterAnalysisMessages`：`system = CHAPTER_SYSTEM + schema + 可选 metricsDigest + injection(existingProfile, userSupplement)`；`user = 书名/作者 + 本次章节块`。这已经是「system 在前、章节正文在后」的形状，方向是对的。
- **需要核对的破坏点**：`metricsDigest` 被拼在 **system 里**，且在 `injection` 之前。如果它是**逐批/逐章变化**的硬指标摘要，每批的 system 都会变 → 缓存整段失效；若它是**逐书稳定**的，则没问题（但应放在逐书稳定段之后、且不要因补算章节而变化）。**建议**：核对后若会变，把它移到 user 消息末尾（章节正文之后），或只在整本汇总用、逐章抽取不用。
- `existingProfile` / `userSupplement` 若在分析中途被用户修改，同样会让该书的 system 变化 → 之后的调用全部未命中；建议运行期间冻结它们，修改后提示「将重新预热缓存」。

**建议（按收益/成本排序）**
1. 稳定度递减排序：`CHAPTER_SYSTEM + schema + 全局画像（跨书共享）` → `本书稳定补充（userSupplement）` → `每书稳定但不跨书的字段（书名/作者，可放 system 末尾或 user 开头固定位置）` → `章节正文（每章变化）`。
2. **不要**在 system 里放时间戳、随机 ID、运行序号、`Date.now()` 生成的诊断信息；也不要把 JSON 用不同键序多次 `JSON.stringify`（DeepFin 的 prompt 主要是字符串拼接，风险较小，但新增动态块时要留意）。
3. 同一批分析里不要切换模型/思考档位（至少不要在书内切换）；换模型后缓存自然不命中。
4. 并发 worker 的第一批请按「可能未命中」做预算；理论上 272 章的缓存命中率可以很高，但官方不保证，规划时按 80%–90% 估（本文取 90%）。
5. 估一下「值不值得为缓存改 prompt」：以 272 章、每调用固定前缀 S、命中率 90% 计，节省 = `272×1.18×S×0.9×(2−0.04)/1e6` 元（高峰），S=1k/2k/3k 分别约 **¥0.57 / ¥1.13 / ¥1.70**（占基线 ¥9.73 的 5.8% / 11.7% / 17.5%）；空闲时段绝对额减半、比例不变。**结论：低风险、免费收益，值得做；但别指望它省一半。**

### 2.2 多章合批 + 写死 JSON + 本地按章回填

**事实/证据**
- **Batch Prompting**（Cheng, Kasai, Yu；EMNLP 2023 Industry Track，[ACL Anthology](https://aclanthology.org/2023.emnlp-industry.74/)）：把多样本放进一个 prompt 批量推理，成本几乎随批量倒数下降；在 10 个数据集上，**6 样本一批时 Codex 的 token 与时间成本最多降约 5 倍**，效果更好或相当；GPT-3.5/GPT-4 也成立。**但**效果受「批量大小 + 任务复杂度」影响；后续分析显示**输入上下文越长，批量带来的性能下降越明显**（该文 §4.3）。→ 对 4,000 字/章的小说抽取，不能直接外推「5 倍」。
- **Batch Prompting Suppresses Overthinking**（arXiv:2511.04108，2025-11 预印本）：在 13 个基准、DeepSeek-R1 与 o1 上，批量最多 15 条/批把**平均 reasoning tokens 从 2,950 降到 710（约 4.5×）**、输出从 851 降到 127，准确率从 75.0% 升到 78.2%；包含结构化抽取类任务。**局限**：同数据集同质问题批量、问答式任务、R1/o1 而非 V4.1-Flash，**未经同行评审**；只能作为「合批可能顺带抑制过度思考」的方向性证据。
- **DeepSeek JSON 模式的限制**（§1.4）：只保证合法 JSON；可能返回空 content；截断会毁掉整批的 JSON。
- **项目现状**：已有 `buildChapterUnits`（相邻短章合并且每批 ≤maxBatchChars，长章独立）、逐章 schema（`chapters:[{index,title,...,quotes:[{text,tag}],anchor?}]`）、按 index 归位、逐章 validator + sanitize、降级/缺章按 `1 + maxMapRetries` 重试并保留最优候选。也就是说「多章一批 + 本地按章回填」的骨架**已经存在**。

**建议**
- 把「每批 1 章」当作基线，**可选** 2–4 章/批；把「每批字符上限」作为硬约束（用离线 tokenizer 或字符数估算，保证**输入 + 输出预算**都够）。若章节平均 4.1k 字，4 章 ≈ 1.6 万字文本 ≈ 1 万 tokens 输入；输出要留 4 章 JSON + 思考的预算，否则一截断整批作废。
- 输出要求逐章独立：`必须逐章分别输出，index 必须与输入一致，引文不得跨章`（项目提示词已有此句，保持）。解析后**逐章校验**；缺哪章/哪章引文坏，**只重发那几章**（单章请求），不要整批重跑。
- 合批的账要算清楚（**与缓存的交互**）：
  - **无缓存**时（或前缀命中率低）：合批 4 章把固定前缀摊薄到 1/4——每 4 章一组少花 3×2.5k≈7.6k 固定 tokens，整本约省 **12%**（思考开、无重试口径：¥8.24 → ¥7.21）。
  - **缓存已稳定命中**时：省下的是本来 ¥0.04/M 的命中 token，输入侧只再省 **~3%**（¥3.82 → ¥3.70，在思考 off + schema −30% + 去重试的组合里）；若思考 token 有「每次调用的固定部分」（先假设 schema 复述、题意理解），合批还能再省一块，但**目前没有数据**，别计入预算。
  - 若重试率随批量上升（一批里任一章坏就重跑整批），收益会被迅速吃掉：**批量 4 章时，只要整批重试率从 0% 涨到 ~11%，无缓存下的 12% 收益就归零**（1/4 的失败率放大 4 倍成本）。
- **结论**：合批是「没有缓存时的省法」和「减少调用次数」的手段，不是和缓存叠加的双倍收益；建议做成**用户可选项（1/2/4 章每批，默认 2 或 4 由实测决定）**，并把「单章重试」能力做扎实。

### 2.3 输出长度控制、思考强度与 schema 精简

**事实**
- `completion_tokens` 含思考；`max_tokens` 含思考（§1.2）。DeepSeek 未设置时非思考默认 8K、思考默认 64K；v4-pro 与 flash 同价目结构（Pro 是 Flash 的 4.5× 未命中输入 / 3.375× 输出）。
- Anthropic 的 [Effort](https://platform.claude.com/docs/zh-CN/build-with-claude/effort) 文档（对照，不是 DeepSeek 的参数）：effort 影响**所有输出 token**（文本、工具调用、思考）；`low` 用于「需要最佳速度和最低成本的较简单任务，例如子智能体」；`max`「在大多数工作负载上以显著成本换相对较小提升；在某些结构化输出或对智能不太敏感的任务上可能导致过度思考」；并建议「显式设置、按任务匹配、在部署前评测」。这与 DeepSeek 的 `low/high/max` 语义方向一致。
- 项目真实证据（`structure\tests\smoke-real-summarize-book.md`）：60 章 reduce 记录 JSON 约 74,936 字符 → 39,059 prompt tokens；`max_tokens=8192 + effort=high` 两次 `reasoning_tokens=8192`、content 为空；`32768 + high` 遇到 `content_filter` 空内容；**`65536 + effort=none` 一次成功**：`completion_tokens=4563（reasoning_tokens=0）`、`contentLen=10438`、`endsWithBrace=true`、引文逐字校验通过。→ 对「汇总成 JSON」这类任务，关思考是**可用的**，不是纸上推演。
- 项目已经对 06 一致性自检、07 人物、圣经更新、对话纯回复、口吻包装等工具型调用传 `thinking:false`；但任务级默认仍可在设置里被覆盖，逐章分析（`taste.map`）与 `taste.reduce` 的默认仍是 `auto`（= 思考 high）。

**建议**
- **抽取 / 汇总 / 自检 / 关键词 / 文风评分**默认 `off`（或至少 `low`）；**大纲 / 逐章正文 / 续写 / 重写**先保留默认思考，再 A/B `low`。逐章分析的 A/B 不必只看「像不像」，看三个硬指标：**引文校验通过率、字段缺失/降级率、条目数是否稳定**；若 off 与 high 无显著差异，off 即默认。
- **输出优先级**：先关思考（省最多）→ 再限制输出（schema 上限）→ 再谈输入缓存。原因：输出价是未命中输入价的 4 倍（Flash：¥8 vs ¥2），且思考在输出里。
- **Schema 精简**：先**本地**统计现有 `chapter-analyses` 里每个字段的 token 占比（离线 tokenizer，不调 API；或按字符数近似），再定上限。可优先考虑：`summary` ≤80 字、`plotPoints` ≤5 条×≤30 字、`characters` ≤5、`plotTypes` ≤3、`style/structure/cautions` 各 ≤3 条×≤50 字、`quotes` ≤2 条×≤40 字、去掉能由正文/其他字段推导的 `title` 或 `anchor`。**别让模型输出解释性文字或 Markdown**（「只输出 JSON、不要 markdown 代码块」）——但注意这属于**建议**；DeepSeek JSON 模式下写死的 schema 文案本身也要花 prompt token，需要两相权衡（schema 说明通常只有几百 token）。
- **量化**：非思考输出砍 30% → 高峰基线省 **12.1%**（砍 20% → 8.0%）；这部分与「思考 off」叠加时，因为基数变小，绝对额稍降（见 §4.3 情景 D）。**注意**：字段上限可能降低信息密度，先看「口味总评 / 例句库 / 大纲」的下游质量有没有掉。
- **不要**把 `max_tokens` 卡到刚好；截断后重跑一次的输出费用通常大于留余量。预算相关失败（`finish_reason=length` / 空 content）时应**关思考 + 提高预算**再试（项目在 reduce 已经这样兜底，建议把同一逻辑推广到 map 的预算错误）。

### 2.4 重试与降级

**事实**
- 样本：**13 次调用 / 11 章**（Chief 提供）→ 1.18 次/章，约 **+18% 调用**（如果这 2 次都是重试）。
- 项目 `analyzer`：逐章「降级/缺章按 1+maxMapRetries 重试并保留最优候选（引文多 > 非降级）」；预算相关错误自动 `thinking:'off'` 兜底；失败调用只要有 usage 也计入用量。
- DeepSeek：JSON 模式可能返回空 content（`finish_reason` 甚至可能是 `stop`）；`finish_reason` 还可能是 `content_filter` / `insufficient_system_resource` / `aborted`（[API 参考](https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/)）。**`content_filter` 空内容重试很可能再被过滤，且每次都要付输入费**（项目 reduce 的 32768/high 轮就是 content_filter、contentLen=0、completion_tokens 13,279）。
- 缓存 best-effort：重试同一请求通常能命中缓存（前缀相同），但输出费照付。

**建议（按失败类型分流）**
| 失败类型 | 建议处置 | 理由 |
|---|---|---|
| JSON 解析失败 / 空 content / 截断 | 重试 **1 次**；预算类错误改为 **thinking off + 更大 max_tokens**；仍失败则记 failed | 这些是格式/预算问题，换预算/关思考比原样重试有效 |
| 逐字引文校验失败（模型给了近义改写） | **不重试整章**：本地丢弃不匹配的引文、保留其余字段，标 `degraded`/`quotesDropped` | 引文校验失败通常是「引文写错/改写」，再抽一次成本高且不一定更好；保留最优候选即可 |
| 多章一批里缺某章 / 某章坏 | **只重发缺失的那几章**（单章） | 避免 4 倍放大 |
| `content_filter` 空内容 | 不盲目重试；记录并提示用户（或降级）；确需再试就关思考 | 过滤是输入/输出内容触发，原样重试大概率再触发 |
| 429 / 5xx / 超时 | 保持现有可重试策略（退避） | 已有 `withRetry` |
- **估算**：把 1.18 次/章压到 1.00，等于去掉 15.3% 的调用费用（如果超出的调用都是重试）；样本 ¥9.73 → ¥8.24（不动其他）。
- **观察指标**：`usage.retries`、`stats.mapRetries`、`degraded`、`quotesDropped`；若降级率上升，说明 off / schema 精简 / 合批伤到了质量。

### 2.5 层次化汇总 vs 单次大汇总

**事实**
- Anthropic [Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)：**compaction**（把接近上限的上下文摘要后重开窗口）要保留关键决策、未决问题、实现细节，丢弃冗余；**过度压缩会丢掉「之后才显得关键」的细节**。**sub-agent** 用独立上下文窗口深挖，只把 1,000–2,000 token 的浓缩结果带回主上下文。
- [Lost in the Middle](https://arxiv.org/abs/2307.03172)（TACL 2023）：多文档 QA / 键值检索中，相关信息位于**开头或结尾**时表现最好，位于中间时显著下降（U 形）；长上下文模型也一样。
- 项目现状：逐章总评从已完成章节里**均匀抽样 ≤60 章**，payload 有 80,000 字符预算（272 章时 JSON 74,936 字符、39,059 prompt tokens）。**reduce 的账很小**：39k×2 + 4.6k×8 ≈ ¥0.11（高峰，thinking off）；就算旧路径失败两次也就 ¥0.3–0.4，约占基线 ¥9.73 的 **1%–4%**。

**建议**
- **现阶段不要做分层 reduce**：reduce 费用占比 <5%，加一层会多调用、多输入、还可能丢信息；先把它默认 thinking off（§2.3），避免「两次 8,192 预算全被 reasoning 吃掉」的浪费。
- 只有在两种情况下再考虑分层：① reduce 的输入逼近上下文/预算上限（当前 39k 远未到）；② 抽样 60 章后「中间信息丢失」在总评质量上可观测（可对照 Lost-in-the-Middle：把最关键的章节/整体统计放开头或结尾）。
- 272 章场景下，较省的做法是：**把统计型信息（字数、章均对话占比、sceneType 分布等本地可算的硬指标）放前面作为摘要**，把抽样章节记录放后面；硬指标不花模型 token 就能产出。

### 2.6 上下文裁剪与压缩

**事实**
- [LLMLingua](https://aclanthology.org/2023.emnlp-main.825/)（EMNLP 2023）：用小型语言模型做粗到细的 prompt 压缩（预算控制器 + token 级迭代），在 GSM8K/BBH/ShareGPT/Arxiv 等上「**最多 20× 压缩且性能损失很小**」。它是**有损、不可逆**的 token 删除，面向通用推理/ICL 提示。
- Anthropic [Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)：给每个 chunk 前加 50–100 token 的上下文说明，配合 prompt caching，**每百万文档 token 的一次性成本约 $1.02**（其假设：800 token chunk、8k 文档、50 token 指令、100 token 上下文）；检索失败率降低 35%（contextual embeddings）、49%（+BM25）、67%（+rerank）。同时提醒「更多 chunk 会增加干扰，数量要实验」。
- Anthropic context engineering：**context rot**——上下文越长，模型准确召回其中信息的能力越弱；上下文要当有限资源管理。
- 项目现状：写作上下文已按块设上限（见 §3.1）；分析侧 `extractPlainText` 已去掉插图标记；reduce 只保留部分字段（`toReduceChapterRecord`）。

**建议**
- **优先确定性裁剪**（免费、可解释）：去重、按 tokenizer 截断、删除插图和空章、限制例句条数/长度、把不相关人物/伏笔挡在上下文外（项目已有 `buildOnstageCharactersText`、`buildRelevantForeshadowingText`）。这些比「学出来的压缩」安全。
- **不要**对需要逐字校验的引文、需要逐字对齐的原文做 LLMLingua 式压缩——删 token 会让「逐字引文」「原文节选」失去意义；对分析提示词里的大段系统规则可尝试（但规则本身才 ~2k token，收益小、风险中）。
- **位置**：关键规则放开头与结尾（system 头 + user 尾），最容易丢的是中间——这与「稳定前缀在前、可变内容在后」的缓存贪心不冲突：把最关键的「用户要求最高 / 必须逐章输出 / 引文逐字」同时放在 system 开头（稳定）与 user 末尾（recency）两处。

### 2.7 中文 tokenizer 与字数→token 估算

**事实**
- 官方 [Token 用量计算](https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/)：一般 **1 个中文字符 ≈ 0.6 token；1 个英文字符 ≈ 0.3 token**；不同模型有差异，**实际以返回的 `usage` 为准**。官方提供**离线 tokenizer** 压缩包（页面链接：`https://cdn.deepseek.com/api-docs/deepseek_v4_tokenizer.zip`），可本地精确计数，不必调 API。
- 项目真实比例：60 章 reduce 记录 JSON **74,936 字符 → 39,059 prompt tokens ≈ 1.92 字符/token**（因为含大量 JSON 键名、英文枚举、数字）；纯中文正文更接近 0.6 token/字（≈ 1.67 字/token）。
- 样本校准：11 章 × 4,100 字 × 0.6 ≈ 2.46k tokens/章正文；13 次调用平均 5,000 输入 → **固定前缀 ≈ 2.5k tokens/次**（假设样本章节接近全书均值 4,100 字）。

**建议**
- UI 预估用「中文字符×0.6 + ASCII 字符×0.3 + JSON/结构开销系数」；对「输出 JSON」用 1.9 字/token 左右估；**正式预估直接调离线 tokenizer**（本地、免费、精确）。
- 记住 `usage` 是唯一真实账单口径：把 `promptTokens / completionTokens / reasoningTokens` 按任务、按书聚合，用实际均值替换本文假设（§4.3）。

### 2.8 embedding 缓存

- 项目：`embedding` 任务记录 `usage.embeddingCalls / embeddingTokens`；例句库最多 150 条（`extractExamplesFromProfile ... limit:150`）。若每次重分析都重新 embed 全部例句，会重复付费；**按「文本内容哈希 → 向量」缓存**，未变不重算；换模型/维度时失效。金额小（150 条约几万 tokens 量级），列为 P2。

---

## 3. 写作场景（大纲 / 逐章正文 / 续写 / 改写 / 润色）：做法与证据

### 3.1 固定前缀 + 缓存友好（写作端更值钱）

**事实/现状**
- 写作上下文的块与上限（`structure\creation\context.js.md`、`creation.prompts.js.md`）：
  - 口味档案 ≤6,000 字符；故事圣经 ≤5,600 字符（紧凑 JSON）；出场人物 ≤1,800 字符（≤5 人）；相关伏笔 ≤6 条；世界规则 ≤1,200 字符（≤6 条）；口吻参照 ≤900 字符；例句 4 条×≤700 字符；前情 = 全书摘要 + 最近 3 章摘要 + 上一章结尾 800 字；同人原书参照最多 2,600 / 1,500 / 1,700 字符。
  - 合计上限约 1.8 万字符（≈ 8–12k tokens，实际按注入条件浮动）。这些内容在**逐章生成时大部分不变**。
- 缓存机制见 §1.3：DeepSeek 只认前缀单元。把不变的块排在消息最前、逐字一致，命中时按 ¥0.04/M（高峰）计。
- Anthropic：缓存是「不损质量地省钱」的首选杠杆；缓存按字节匹配，顺序是 `tools → system → messages`；任何位置的改动都会让其后失效。Manus：前缀稳定、append-only、确定性序列化。

**建议**
1. **分层**：`system` = 写作规则（`CHAPTER_SYSTEM` 的稳定部分）+ 口味档案 + 故事圣经/世界规则/人物卡；`user` = 章节简报 → 口吻参照 → 例句 → 前情（全书摘要、最近 3 章、上章结尾）→ 用户本次要求（放最后，兼顾 recency 与「用户最高」）。**当前 `creation` 具体拼接顺序以源码为准（本研究只读 structure 文档，未逐字核对）；若现在把前情/例句排在圣经前面，建议调整。**
2. 凡逐章变化的内容（当前第几章、卷名、章节简报、检索到的例句、口吻命中的角色、用户要求）**一律不要进 system**；也不要在 system 里放「今天是 X 月 X 日」。
3. 同一本书连续生成时保持同一模型、同一思考档位、同一 system；`temperature` 等在思考模式下本就不生效（§1.2），不要把它当缓存键。
4. **估算（假设：稳定前缀 P 永远在最前且逐字一致，可变 V=3k，输出 O=2k tokens/章，命中率 h=90%，Flash 高峰价，272 章）**：

| 稳定前缀 P | 不缓存（272 章） | 缓存命中 90% | 降幅 |
|---|---|---|---|
| 8k tokens | ¥10.34 | ¥6.50 | **−37%** |
| 10k tokens | ¥11.42 | ¥6.63 | **−42%** |
| 12k tokens | ¥12.51 | ¥6.75 | **−46%** |

  算法：不缓存 `(P+V)×2 + O×8`；缓存 `((P−hP+V)×2 + hP×0.04 + O×8)`，再 ×272/1e6。空闲时段全部减半，降幅比例相同。**这是写作端最值得做的一项**；前提是**真的逐字一致**（顺序、空白、标点都不能变）。若思考开、输出更大，缓存占比会略降；若思考 off，缓存占比更高。
5. 如果正文经常需要「改一章再重生成」，重生成请求仍应以同一稳定前缀开头、把改动后的正文/差异放末尾；不要因为改了一个词就让整本书的 system 跟着变。

### 3.2 上下文按需注入（RAG 2–4 条例句、只注入相关人物/伏笔）vs 全塞

**事实/证据**
- Anthropic Contextual Retrieval：他们测试了 5/10/20 个 chunk，**20 个最好**，但明确说「更多信息可能干扰模型，有上限，要在自己的用例上实验」；加 rerank 后失败率从 5.7% 降到 1.9%。
- Lost in the Middle：相关信息在长上下文中间时显著变差；放开头/结尾更好。
- 项目现状：已做按需注入——例句 4 条×700 字符（同场景优先）、出场人物 ≤5、伏笔 ≤6、世界规则 ≤6，且检索失败会降级为空而不是失败。
- **算账**：多注入 1,000 tokens/章 × 272 章 = 0.27M tokens；高峰未命中价 = **¥0.55**，若稳定前缀命中价 = **¥0.011**；相比 272 章分析账单 ¥9.7 或写作输出账单（2k tokens/章 ≈ ¥4.35），**输入侧的「多塞一点」远没有输出和思考贵**。因此**不要为了省几毛钱牺牲质量**；真正该砍的是**完全无关**的块（不相关人物、未出场伏笔、过期例句），以及重复信息（口味档案里已经有的例句不要在两处再塞）。

**建议**
- 例句数量（2/4/6）与「全塞圣经 vs 只注入相关人物」做小样本对照，指标用「文风贴合度（项目已有 `style.fit`）+ 人工抽检 + 一致性自检冲突数」，不要只看成本。
- 保持「同场景优先、不足再补通用」的检索策略；把「相关但重复」的块去重（同一例句不在口味档案与例句库各出现一次）。
- 硬规则：任何「全部塞进去」的改动，必须同时报出增加了多少 tokens；用 §2.7 的 0.6 token/字估算。

### 3.3 滚动摘要 / 故事圣经压缩

**事实/实践**
- Anthropic context engineering：**compaction**（接近窗口上限时摘要重开）、**structured note-taking**（写到上下文外的笔记，之后按需拉回）、**sub-agent**（隔离中间探索，只回传 1,000–2,000 tokens 的结论）。上下文越长越要防 context rot。
- Manus：把**文件系统当最终上下文**（可恢复的压缩：页面丢内容但留 URL/路径）；用 `todo.md` 不断复述目标，把全局计划推到近期注意力里，缓解 lost-in-the-middle。
- Re3（本清单既有来源 #14，arXiv 2210.06774）：Plan→Draft→Rewrite→Edit；消融显示抽掉任一模块质量下降——分层是质量手段，也是额外 token 开销，要权衡。
- 项目现状：故事圣经为紧凑 JSON（≤5,600 字符）；前情 = 全书摘要 + 最近 3 章摘要 + 上章结尾 800 字；滚动摘要需要更新时再用模型。

**建议**
- 用「**结构化台账**」而不是「散文式摘要」：人物状态、伏笔 setup/reveal、时间线、已用过的桥段/陈词——每条一行、有上限、可定位。既省 token 又好校验（项目已有圣经/伏笔/人物结构）。
- 滚动摘要只「增量更新」：每章结束只把新章摘要 + 变更字段写回，不要每章重生成整本摘要（重生成 = 重读旧摘要 + 重写全文）。
- 摘要长度设硬上限（如 150–300 字/章），并在 prompt 里要求「只保留后续会用到的事实」；过长摘要本质是把上下文负担换了个地方。

### 3.4 输出长度控制（正文是写作最大的输出项）

**事实/算账**
- 正文输出按 `completion_tokens × 输出价`；2,500 中文字 ≈ 1,500 tokens ≈ **¥0.012/章（高峰 Flash）**；272 章 ≈ **¥3.26**。**输出砍 10% ≈ 省 ¥0.33**（相比输入缓存省 ¥1–2，输出才是大头）。
- `max_tokens` 是硬上限，但截断（`finish_reason=length`）后整章重生成 = 白付一次输出；`stop` 可设终止串，但用不好会提前停。
- DeepSeek 有 **对话前缀续写（Beta）**（[指南](https://api-docs.deepseek.com/zh-cn/guides/chat_prefix_completion/)）：最后一条 `assistant` 消息带 `prefix: true`、需要 `base_url=/beta`，可让模型接着已有前缀补全（官方样例用 `stop` 避免多余解释）。
- Anthropic Effort：低 effort 可用于「更简单、高吞吐」任务；高 effort/max 未必更好。

**建议**
- Prompt 里给**数字区间**（「2,500–3,000 字」）而不是「尽量长/越详细越好」；要求「不写与正文无关的解释/标题/Markdown 标记」；`max_tokens` 按「目标字数×0.6×1.2 + 余量」设，不要给到 8K 让模型自由发挥。
- 长输出被截断时，**优先考虑「前缀续写」接着写**（只付续写部分的输出），而不是整章重来；但这是 Beta 能力、需改 base_url，且对 JSON 输出不适用（只在正文场景用）；续写可能丢衔接质量，需验证。
- 避免「不够长就再扩写一遍」的循环：重写成本 = 再付一次全文输出；改为在首次生成时给足预算/明确字数。

### 3.5 多轮会话 vs 固定前缀（为什么长会话历史会平方增长、何时值得）

**事实**
- Anthropic：40 轮任务把第一轮重发 40 次，**成本大致随轮次数平方增长**；缓存把重发部分降到 1/10 或更低（真实流量中位 84% 缓存读取）。Manus：append-only，别改之前的消息。
- DeepSeek 缓存（§1.3）：多轮对话里 `A+B` → `A+B+C` 第二轮就能命中 `A+B`；所以多轮本身是**缓存友好**的，前提是历史**只追加、不改写**。
- 但「便宜」不等于「好」：context rot + Lost-in-the-Middle 说明长历史会稀释注意力；Anthropic 建议接近阈值就 compaction。

**建议**
- **批量生成（大纲、逐章正文）不要用多轮对话**：每章一个「固定 system + 本章 user」的单轮请求，缓存友好、可重试、无历史漂移。
- **交互式创作对话**：保留最近若干轮原文 + 更早轮次的滚动摘要；不要每轮重写 system；不要修改早先轮次的内容（会破坏缓存）。
- 常见的「让模型改到满意」循环：每轮把整章正文重发一次 + 新要求。缓存命中后输入便宜，但输出和上下文漂移仍在；**改 1–2 轮足够**，更多轮改成「用一次新请求，带原章节 + 全部修改要求」。
- 何时值得长会话：需要连续多轮澄清、且每轮依赖前面的决策——此时缓存让重复输入便宜，但请给对话设 token 预算/轮数上限。

### 3.6 模型分级与思考强度

**事实**
- 价目（§1.1）：`deepseek-v4-pro` 未命中输入 9 元 vs flash 2 元（4.5×），输出 27 vs 8（3.375×），命中输入 0.30 vs 0.04（7.5×）。**把任何任务迁到 Pro 之前，先证明质量提升值得 3–5 倍成本。**
- DeepSeek：`low/high/max` 是思考强度（仍开启思考）；`off` 才是不思考。`high` 是默认，`max` 对普通结构化任务可能只是多烧 reasoning。
- Anthropic Effort 的通用建议：低 effort 用于简单/高吞吐；多数任务显式设置并评测；max 仅用于最前沿问题。
- 项目现状：写作类调用保持默认思考；工具类调用已关思考（里程碑 2 的硬编码）；任务级 thinking 默认 `auto`。

**建议（默认配置，不写死）**
| 任务 | 建议默认 | 理由 |
|---|---|---|
| `taste.map`（逐章抽取） | **off**（先 A/B） | 抽取 + 固定 schema + 引文可在原文校验；省最大一笔 |
| `taste.reduce` / 总评 | **off** | 项目实测 off 产出 4,563 tokens 合法 JSON 且校验通过；避免 reasoning 吃光预算 |
| 一致性自检 / 人物图鉴 / 关键词建议 / 文风贴合度 | **off** | 工具型、结构化、结果可本地校验 |
| `outline`（大纲） | 保留默认（high）或试 `low` | 全局结构质量；若 A/B low 不掉，切 low |
| `chapter.write`（逐章正文） | 保留默认（先不动），A/B `low` | 输出是质量核心，别先动它省小钱 |
| 续写 / 重写 / 扩写 | 保留默认或 `low` | 重写/扩写是约束型任务，可测 low/off |
| 润色 / 去 AI 腔 | 可试 **off 或 low** | 任务边界明确（只改表达），低思考通常够；先用小样本验证 |

### 3.7 草稿 / 大纲批处理

- 大纲/人物卡是**短 JSON 输出**，合批收益比正文大（固定前缀摊薄、调用少）；可把 5–10 章的细纲放一次调用（章节多、每章条目少），再按章校验补齐；但**正文生成不要合批**（输出太长、串章风险大）。
- 一致性自检可以按「每 3–5 章一组」跑，而不是每章一次或全书一次：既省调用，又避免上下文太长；冲突记录按章回填。
- 人物图鉴/关键词建议等本来就低频，维持单次即可。

### 3.8 去 AI 腔 / 润色的成本控制

- **本地先筛**：项目已有 `clicheWords`、`styleMetrics`（本地确定性计算，0 token）。先用词表/规则找出命中陈词滥调的段落，只把命中的段落（带上下文）送模型润色；不要把整章每次都送去润色。
- **单遍完成**：把「改哪类问题、保留什么（情节/事实/字数）、输出只含改后文本」写清，避免「润色→再润色→再扩写」的多遍循环。
- **字数锚定**：要求改写后字数在原文 ±5%；`max_tokens` 按原文 token 数×1.1 设；否则模型倾向越写越长（项目笔记 04 已指出「润色变扩写」的失败模式）。
- **思考档位**：润色是约束型改写，可先 A/B `off/low`；若保留思考，缓存的固定前缀（规则+口味+原文前文）仍然适用。
- 对比之下，**改一个词就整章重写**是最贵的模式；若只是局部问题，传「问题段落 + 修改要求」。

---

## 4. 对 DeepFin 的落地建议清单

### 4.1 排序表（预计节省相对 §4.3 的 272 章样本外推基线：高峰 ¥9.73 / 空闲 ¥4.86）

| 优先级 | 做法 | 预计节省幅度 | 对效果影响 | 实现复杂度 | 依据 / 假设 | 主要风险 |
|---|---|---|---|---|---|---|
| **P0** | **抽取类任务默认 thinking=off**（taste.map / taste.reduce / 一致性 / 人物 / 关键词 / 文风评分；写作类保留） | **17%–34%**（思考占输出 25%–50%，中位 −27%） | 中（需 A/B） | 低 | §1.2 思考计入输出；§2.3 项目实测 off 成功；Anthropic Effort | 细微文风/伏笔召回下降 → 用引文通过率、降级率、字段数对照 |
| **P0** | **批量分析走空闲时段**（提示 + 可预约；空闲价 = 高峰一半） | **−50%**（相对高峰价） | 无 | 低–中 | §1.1 官方时段与价目 | 用户等待；时区/节假日；价格调整 |
| **P0** | **重试分流**：引文校验失败本地降级不重试；仅解析失败/空内容/缺章重试 1 次；预算类错误 → off+更大预算；缺章只补缺章 | **~15%**（1.18→1.00 次/章） | 不降（保留最优候选） | 低–中 | §2.4；样本 13 次/11 章；analyzer 现有 best-candidate | 降级比例上升；需要区分错误类型的字段 |
| **P0** | **usage 增加缓存字段 + 命中率/费用展示** | 0（度量，间接） | 无 | 低 | §1.3 usage 字段；`normalizeUsage` 现未含 hit/miss | 无 |
| **P1** | **固定前缀缓存梳理**（稳定度递减排序；核对 `metricsDigest` 是否逐批变化；不动时间戳/键序） | **6%–18%**（S=1–3k，命中 90%；按样本 S≈2.5k 为 −15%） | 无 | 低 | §1.3、§2.1；DeepSeek 只认前缀单元 | best-effort；跨天/跨书/中途改 system 失效 |
| **P1** | **Schema 精简**（字段上限 + 引文长度 + 去冗余字段；先本地统计各字段 token 占比） | **8%–12%**（非思考输出 −20%–30%） | 中（信息密度） | 低 | §2.3；现有 schema 已有上限 | 下游（总评/例句/大纲）质量下降；先小样本 |
| **P1** | **合批 2–4 章 + 本地按章回填**（仅在无缓存/低命中时收益明显；有缓存后增量约 3%） | 无缓存 **~12%**；有缓存只再 **~3%** | 中（串章/截断） | 中 | §2.2；Batch Prompting 论文；项目已有短章合批骨架 | 整批截断/重试放大；必须先做单章重试 + 输出预算 |
| **P1** | **写作端固定前缀**：stable（规则+口味+圣经+世界/人物）在前，volatile（简报/例句/前情/要求）在后 | 写作端总成本 **−37%~−46%**（P=8–12k、V=3k、O=2k、h=90%） | 无（顺序改变） | 低–中 | §3.1；Anthropic/Manus 前缀实践 | 拼接顺序改动需回归测试；必须逐字稳定 |
| P2 | 模型分级：抽取/自检用 Flash；Pro 仅供有实测收益的创作 | 视情况；Pro 为 Flash 的 3.4–4.5× | 视情况 | 低 | §1.1、§3.6 | 不要默认把 map 迁 Pro |
| P2 | 成本预估 UI + 省钱预设（见 §5） | 0（决策辅助） | 无 | 低–中 | §2.7、§4.3 | 估算偏差要标「估算」 |
| P2 | embedding 按内容哈希缓存 | 很小（150 条例句） | 无 | 低 | §2.8 | 换模型/维度失效 |
| P2 | 长正文截断用「对话前缀续写」续写（Beta，/beta） | 省掉一次整章重生成 | 低–中 | 中 | §3.4；DeepSeek 前缀续写指南 | Beta 接口；只适合正文不适合 JSON |
| P2 | 分层 reduce | 现阶段 <5%，不做 | — | 中 | §2.5；项目 reduce 仅 ¥0.11–0.4/本 | 可能丢信息、加调用 |

### 4.2 逐条评估（Chief 点名的四个问题）

**(a) 每本书固定前缀缓存能省多少（S=1–3k）**

- 272 章 × 1.18 次/章 ≈ 321 次调用；每次把 S 个 token 从未命中（¥2）移到命中（¥0.04），命中率 90%：
  - S=1,000：0.321M×0.9×1.96 ≈ **¥0.57**（−5.8%）
  - S=2,000：≈ **¥1.13**（−11.7%）
  - S=2,540（样本校准）：≈ **¥1.44**（−14.8%，高峰 ¥9.73→¥8.29）
  - S=3,000：≈ **¥1.70**（−17.5%）
- **含义**：值得做（零质量风险、低复杂度），但它是「少花十几%」而不是「腰斩」。**真正腰斩的是思考 off + 空闲时段**。

**(b) 合批 4 章能省多少**

- 无缓存、思考开、去掉重试：`272×5,000×2 + 272×2,538×8` = ¥8.24 → 合批后 `68×(4×2,460+2,540)` = 0.842M 输入 → ¥7.21，**−12.5%**。
- 但**缓存稳定命中后**再合批，输入侧只再省 **~3%**（示例 E→F：¥3.82→¥3.70）——省的是本来已按 ¥0.04/M 计费的命中 token。
- 另有未计入的潜在收益：每次调用的固定思考开销摊薄（如果存在）、调用次数从 272→68（更少超时/限流/重试窗口）。潜在风险：输出变长导致截断、章节串味、校验失败放大 4 倍。
- **建议**：把「每批 2–4 章」做成可选设置（默认 2 或 4 按小样本决定），仅当「单章重试 + 逐章校验」具备后启用；**不要**在没有实测前把 4 章当默认。

**(c) 思考 off 能省多少**

- 输出占基线账单约 67%；若思考占当前输出的 25%/40%/50%，关掉后可省 **16.8% / 26.8% / 33.5%**（高峰与空闲比例相同）。
- 怎么拿到真实的「思考占比」：`usage.completion_tokens_details.reasoning_tokens ÷ usage.completion_tokens`，按任务聚合（项目 `normalizeUsage` 已解析 `reasoningTokens`）。**先看数，再定默认**：如果实测 f<15%，这条降为 P1；如果 f≈40%，它是最大单项。
- 附带收益：减少「reasoning 吃光 `max_tokens` → 空 content → 重试」的失败轮（项目 reduce 已真实遇到两次）。附带风险：抽取质量可能下降；用 `degraded`、引文通过率、条目数、抽取总评对照。

**(d) 精简 schema 能省多少**

- 以非思考输出为基数（1,523 tokens/章 × 272 章 × 1.18 重试 ≈ 0.489M）：砍 20% → 0.098M×8 = **¥0.78（−8.0%）**；砍 30% → 0.147M×8 = **¥1.18（−12.1%）**。
- 现有 MAP schema 上限（每层 1–5 条、单条 ≤50 字、引文 1–2 条）已较克制；下一步更该砍的是**字段个数**与**引文长度**，而不是把每条上限再压到 20 字（会伤信息量）。先做本地字段 token 分布统计（从保存的 `chapter-analyses` 算），再定。
- 若最终把思考 off，schema 精简的**相对**收益不变，但绝对额以新的较小账单为基数。

### 4.3 「272 章」费用估算模型

#### 参数与公式

| 符号 | 含义 | 默认/来源 |
|---|---|---|
| N | 章节数 | 272 |
| c | 每章字数 | 4,100（1.117M ÷ 272） |
| r | 字 → token | 0.6 token/中文字（官方）；由样本校核 |
| S | 每次调用的固定前缀（system+schema+稳定上下文） | 2,540（由 5,000 输入 − 2,460 正文校准；Chief 估 1–3k） |
| b | 每批章数 | 1（基线） |
| q | 重试系数 = 调用数 ÷ 章数 | 1.18（13 次 / 11 章） |
| O | 每章最终输出（不含思考） | 1,523（由样本 33k/13=2,538、思考占比 40% 推得） |
| f | 思考占「含思考输出」的比例 | 0.40（**假设**，需用 reasoningTokens 实测替换） |
| m | schema 精简系数 | 1−cut（cut=0.30） |
| h | 固定前缀命中率 | 0.90（**假设**，官方不保证） |
| p | 单价（高峰：hit 0.04 / miss 2 / out 8；空闲：0.02 / 1 / 4） | §1.1 |

```
calls   = N / b × q
input   = calls × (b × c × r + S)
hit     = calls × S × h
miss    = input − hit
output  = N × q × [ O × (1 − cut) + (思考开 ? O × f/(1−f) : 0) ]
cost    = hit×p_hit + miss×p_miss + output×p_out     （÷1e6 换算成元）
```

**样本校准（基线 A）**：13 次调用 65k 输入 / 33k 输出、11 章 → 每次 5,000 输入 / 2,538 输出；按 1.18 次/章 × 272 章 → **约 321 次调用、1.605M 输入 + 0.815M 输出**；高峰 **¥9.73**（输入 ¥3.21 + 输出 ¥6.52），空闲 **¥4.86**。样本假设：13 次全是逐章分析调用（不含总评），11 章平均长度≈全书平均。

#### 情景表（peak / off-peak，元；百分比相对基线 A）

| 情景 | 调用 | 输入 M | 其中命中 M | 输出 M | 高峰 | 高峰% | 空闲 | 空闲% |
|---|---|---|---|---|---|---|---|---|
| A 现状（样本外推，无缓存，思考开，重试 1.18×） | 321 | 1.605 | 0 | 0.815 | **9.73** | — | **4.86** | — |
| B A + 固定前缀缓存（S=2,540，h=90%） | 321 | 1.605 | 0.734 | 0.815 | 8.29 | −14.8% | 4.14 | −14.8% |
| C B + 抽取类思考 off（f=40%） | 321 | 1.605 | 0.734 | 0.489 | 5.68 | −41.6% | 2.84 | −41.6% |
| D C + schema −30% | 321 | 1.605 | 0.734 | 0.342 | 4.51 | −53.6% | 2.25 | −53.6% |
| E D + 去重试（q=1.0） | 272 | 1.360 | 0.622 | 0.290 | 3.82 | −60.7% | 1.91 | −60.7% |
| F E + 合批 4 章（b=4） | 68 | 0.842 | 0.155 | 0.290 | **3.70** | **−62.0%** | **1.85** | **−62.0%** |
| G 仅工程组合：缓存 + 合批 4 + 去重试（思考开、schema 不动） | 68 | 0.842 | 0.155 | 0.690 | **6.90** | **−29.0%** | **3.45** | **−29.0%** |
| H 无缓存 + 合批 4 + 去重试（思考开） | 68 | 0.842 | 0 | 0.690 | 7.21 | −25.9% | 3.60 | −25.9% |
| I 无缓存 + 思考 off only | 321 | 1.605 | 0 | 0.489 | 7.12 | −26.8% | 3.56 | −26.8% |

> 读表提示：**B→C（思考 off）** 与 **A→B（缓存）** 是两项最大的「单点」；**E→F（合批）在缓存已成立时只再省 3.2%**；**G 是「不动思考/schema」的保守组合（−29%）**；**F 是「全做」的激进组合（−62%）**。所有数字是【估算】，不是账单。

#### 敏感性

- **思考占比 f**（只关思考）：f=25% → −16.8%；f=40% → −26.8%；f=50% → −33.5%。
- **固定前缀 S**（仅缓存、h=90%、总输入不变）：S=1k/−5.8%；2k/−11.7%；2.5k/−14.8%；3k/−17.5%。
- **Schema 精简 cut**：−20% → −8.0%；−30% → −12.1%。
- **缓存命中率 h**：S=2.5k 时，h=100% → ¥8.13（−16.4%）；h=90% → ¥8.29（−14.8%）；h=80% → ¥8.45（−13.1%）；h=0 → ¥9.73。命中率对这份账影响不大，因为固定前缀只占总输入的一半左右（2.54k/5k）；**别为了多几个百分点去折腾缓存**。
- **每章字数 c**（若平均是 3,000 字而非 4,100 字）：正文输入从 0.669M 降到 0.49M（总输入 −约 0.18M），账单约降 3.7%（输出占大头，所以降幅不大）；结论方向不变。
- **空闲时段**：对任何情景都是 ×0.5（所有单价同时减半）。

#### 与「约 ¥3」的差异

- Chief 提供的实际观察：272 章 / 111.7 万字全量分析约 **¥3**；而样本外推是 **¥9.73 高峰 / ¥4.86 空闲**。
- 可能原因（未验证，按可能性排序）：① 那次 13 次调用的样本章节偏长 / 输出偏高；② 全量运行中有相当多的缓存命中（尤其是重复运行、或 system 前缀已经预热）；③ 思考实际占比低于 40%（或运行时用了 off/low）；④ 单价按当时价目或不同时段；⑤ ¥3 是「点券/余额抵扣后」口径。
- **建议**：从 `meta.analysis.lastRun.usage`（calls / promptTokens / completionTokens / reasoningTokens）与 `stats.mapRetries` 直接取一次 272 章全量运行的真实值，代入 §4.3 的公式重算账单；本文所有百分比相对结论仍然成立，绝对金额按「实际账单 ÷ 9.73」缩放即可。

#### 可直接搬进 `src` 的估算函数（JS，纯函数，无依赖）

```js
/**
 * 粗估「逐章分析」一次全量运行的费用（元）。
 * 默认值用 272 章样本校准；price 默认 deepseek-flash 高峰价。
 * 空闲时段请传 { hit: 0.02, miss: 1, out: 4 }（官方：空闲价 = 高峰价一半）。
 */
export function estimateChapterAnalysis({
  chapters = 272,
  charsPerChapter = 4100,
  charsPerToken = 0.6,        // 官方：1 个中文字符 ≈ 0.6 token
  fixedPrefixTokens = 2540,   // 每次调用的固定前缀（system + schema + 稳定上下文）
  batchSize = 1,              // 每批几章
  retryFactor = 1.18,         // 调用数 ÷ 章数（样本 13/11）；无重试 = 1
  outputPerChapter = 1523,    // 每章最终 JSON 输出（不含思考）
  thinkingShare = 0.4,        // 现状：思考 token ÷（输出+思考）；关思考传 0
  schemaCut = 0,              // schema 精简后输出下降比例（0.3 = 少 30%）
  cacheHitRate = 0.9,         // 固定前缀命中率；无缓存传 0
  price = { hit: 0.04, miss: 2, out: 8 },
}) {
  const calls = (chapters / batchSize) * retryFactor;
  const input = calls * (batchSize * charsPerChapter * charsPerToken + fixedPrefixTokens);
  const hit = calls * fixedPrefixTokens * cacheHitRate;
  const miss = input - hit;
  const think = thinkingShare > 0 ? outputPerChapter * thinkingShare / (1 - thinkingShare) : 0;
  const output = chapters * retryFactor * (outputPerChapter * (1 - schemaCut) + think);
  const cost = (hit * price.hit + miss * price.miss + output * price.out) / 1e6;
  return { calls, input, hit, miss, output, cost };
}
```

### 4.4 分阶段路线

- **第 1 步（1–2 天，零风险）**：`normalizeUsage` 记录 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`（→ hit/miss tokens）；`lastRun.usage` 汇总并展示命中率；从现有真实运行里取 `reasoningTokens/completionTokens` 分布。
- **第 2 步（A/B，1 周）**：取 5–10 章（含长章、对话章、动作章）跑 `taste.map`：`high` vs `off`，对照引文通过率、字段缺失率、条目数、人工盲评；同时测 `reduce` 默认 off。通过后把抽取/自检类任务默认改 off。
- **第 3 步（低风险工程）**：重试分流（引文失败本地降级；缺章补缺章）；空 content/`content_filter` 的错误分类；预算错误 off+更大预算推广到 map。
- **第 4 步（缓存）**：核对 `metricsDigest` 等动态块；把 system 改成「稳定度递减」；固定每书运行期间的全局画像/补充；加命中率看板。
- **第 5 步（需实测）**：schema 精简（先本地统计字段 token 占比）；合批默认值（2 vs 4）；写作上下文排序重构；`low` effort 的写作类 A/B。
- **第 6 步（产品）**：成本预估、时段提示、省钱预设（§5）。

---

## 5. 给 UI / 产品的小建议

1. **运行前成本预估卡**（放在「开始分析/开始生成」按钮旁）：
   - 输入：本书字数 → 「约 X 万 tokens 输入（含固定前缀 Y）」；输出：「约 X 万 tokens 输出（思考开/关）」；费用：「按当前时段/模型估算 ¥A–¥B」。
   - 控件：模型（Flash / Pro）、思考（off/low/high）、每批章数（1/2/4）、时段（现在 / 空闲时段）。
   - 必须标注「**估算**，以实际 usage 为准」，不要用「立省 90%」这类营销口径。
2. **时段徽标**：显示「当前为高峰价（9–12 点、14–18 点工作日）」或「空闲时段 · 半价」，并显示「距空闲时段还有 X 小时」；空闲时段开始前给一个「到点提醒我」按钮。批量分析时提示「放到晚上/周末跑可省约一半」。
3. **缓存命中率**：在分析报告/用量面板显示每次运行的 `cache hit / miss / 命中率`；命中率 <80% 时提示「可能有动态内容插在固定前缀里 / 隔太久缓存被清理 / 刚跑前两次属正常」；别把它做成「失败」。
4. **省钱预设**（可一键切换，并说明差异）：
   - **省钱分析**：抽取/总评/自检思考 off；合批 2–4 章；提示空闲时段运行；schema 精简版（若已做）。
   - **质量优先**：思考 high；每章一批；完整 schema。
   - 显示预设的预估差额（例如「预计 ¥9.7 → ¥3.7」），但说明是估算。
5. **用量报告**：按任务（taste.map / reduce / outline / chapter.write / edit …）列 `calls、promptTokens、cacheHit、cacheMiss、completionTokens、reasoningTokens、费用估算`；再给一本书一行总计。把「重试调用」单独标出来（`retries`、`fail→retry` 原因），让用户看到重试花了多少钱。
6. **思考开关说明**：给每个任务的「自动/off/low/high/max」旁写一句人话：自动＝思考 high；抽取类推荐 off；写作类默认保留。不要让用户去猜「auto」是什么。
7. **合批的诚实提示**：选 4 章/批时提示「一次调用更长，截断或串章时该批 4 章都可能要重来；已开启逐章校验/单章补跑」。
8. **预算护栏**：每本书/每次运行可设「费用上限」，接近时提醒或暂停（用实际累计 usage 而不是估算）；这对「全量 272 章」这种长任务很实用。
9. **不要展示**「命中率 100%」「缓存永久有效」之类承诺——官方明确 best-effort、数小时到数天会清理。

---

## 6. 来源清单（笔记 06 新增，编号接 `sources.md` #35）

| # | 标题 | 类型 | URL | 要点 |
|---|---|---|---|---|
| 36 | DeepSeek 模型 & 价格 | 官方文档 | https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ | Flash/Pro 的命中/未命中/输出价；高峰 9–12、14–18 工作日，其余空闲半价；1M 上下文、384K 输出；思考默认开 |
| 37 | DeepSeek 上下文硬盘缓存 | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/kv_cache/ | 默认开启；只匹配前缀单元；三类落盘时机；`prompt_cache_hit_tokens`/`miss`；best-effort；数小时到数天清理 |
| 38 | DeepSeek 思考模式 | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/ | 默认思考开/effort=high；`none` 关闭；effort 映射；思考模式忽略 temperature 等；reasoning_content 回传规则 |
| 39 | DeepSeek Chat Completions API | 官方文档 | https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/ | usage 全字段（hit/miss、reasoning_tokens、safety_tokens）；`prompt_tokens = hit + miss`；`max_tokens` 默认与 `finish_reason`；JSON 模式注意 |
| 40 | DeepSeek Messages API（usage 段） | 官方文档 | https://api-docs.deepseek.com/zh-cn/api/create-message/ | 明确 `output_tokens` 开启思考时包含思考 token；`thinking_tokens` 已包含在 `output_tokens` 中；`cache_read_input_tokens` |
| 41 | DeepSeek Token 用量计算 | 官方文档 | https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/ | 1 中文字符≈0.6 token、1 英文字符≈0.3 token；官方离线 tokenizer 压缩包 |
| 42 | DeepSeek JSON Output | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/json_mode/ | `response_format: json_object`；prompt 须含 json 与样例；设 `max_tokens`；非 JSON 内容被替换为空格、content 可能为空 |
| 43 | DeepSeek 对话前缀续写（Beta） | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/chat_prefix_completion/ | 最后一条 assistant 消息 `prefix: true`、base_url `/beta`；可接续已生成文本；配合 `stop` |
| 44 | OpenAI Prompt caching | 官方文档 | https://developers.openai.com/api/docs/guides/prompt-caching | 自动前缀缓存；GPT-5.6+ 最小 1024 tokens；缓存输入最高省 95%；写入 1.25×（30m）/2.5×（12h）；`cached_tokens` 字段 |
| 45 | OpenAI Prompt Caching 201 | 官方 Cookbook | https://developers.openai.com/cookbook/examples/prompt_caching_201/ | 前缀稳定化；指令/工具/schema 放前、易变内容放后；时间戳不要放前面；用 `cached_tokens` 度量命中 |
| 46 | OpenAI Structured Outputs | 官方文档 | https://developers.openai.com/api/docs/guides/structured-outputs | `json_schema` + strict 保证遵守 schema（JSON mode 只保证合法 JSON）；仍须处理 refusal/截断/幻觉 |
| 47 | OpenAI Batch API FAQ | 官方支持 | https://help.openai.com/en/articles/9197833-batch-api-faq | Batch API 24 小时内处理，价格 50% 折扣 |
| 48 | Anthropic 定价 | 官方文档 | https://platform.claude.com/docs/zh-CN/about-claude/pricing | 提示缓存写入 1.25×（5 分钟）/2×（1 小时）；读取 0.1×（Opus/Sonnet 5.6/5.5 等 0.05×，Fable 5.2 等 0.025×）；Batch 50% 折扣 |
| 49 | Anthropic 提示缓存 | 官方文档 | https://platform.claude.com/docs/zh-CN/build-with-claude/prompt-caching | 显式 `cache_control`（最多 4 个断点）；`tools → system → messages` 逐字节匹配；最小 512–4,096 tokens；读取免费刷新；20 块回溯 |
| 50 | Anthropic 优化成本与智能 | 官方文档 | https://platform.claude.com/docs/zh-CN/about-claude/models/optimizing-for-cost-and-intelligence | 40 轮任务成本平方增长；真实流量中位 84% 缓存读取；缓存 vs 无缓存 1.7–7.3×；批处理 50% |
| 51 | Anthropic Effort | 官方文档 | https://platform.claude.com/docs/zh-CN/build-with-claude/effort | effort 影响所有输出 token 含思考；low 用于简单高吞吐；max 在结构化输出上可能过度思考；需评测 |
| 52 | Anthropic · Effective context engineering for AI agents | 工程博客 | https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents | context rot；compaction、structured note-taking、sub-agent（回传 1–2k tokens 摘要）；上下文是有限资源 |
| 53 | Anthropic · Contextual Retrieval | 工程博客 | https://www.anthropic.com/news/contextual-retrieval | 上下文增强 chunk；失败检索降 49%（+rerank 67%）；prompt caching 下约 $1.02/百万文档 tokens；chunk 数要多试 |
| 54 | Manus · Context Engineering for AI Agents | 工程博客 | https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus | KV-cache 命中率第一指标；前缀稳定/append-only/确定性序列化；文件系统当上下文；todo 复述 |
| 55 | Batch Prompting: Efficient Inference with Large Language Model APIs（EMNLP 2023 Industry） | 论文 | https://aclanthology.org/2023.emnlp-industry.74/ | 6 样本/批最多降 5× token 与时间；效果受批量大小与任务复杂度影响；长输入上下文下退化更明显 |
| 56 | Batch Prompting Suppresses Overthinking（arXiv:2511.04108） | 论文（预印本） | https://arxiv.org/abs/2511.04108 | 13 基准、R1/o1：批量使 reasoning tokens 2,950→710（~4.5×），输出 851→127，准确率 75.0→78.2%（预印本，问答式批量） |
| 57 | LLMLingua（EMNLP 2023） | 论文 | https://aclanthology.org/2023.emnlp-main.825/ | 粗到细 prompt 压缩；最高 20× 压缩且性能损失很小；有损、面向通用提示 |
| 58 | Lost in the Middle（TACL 2023，arXiv:2307.03172） | 论文 | https://arxiv.org/abs/2307.03172 | 相关信息位于开头/结尾最好、中间显著退化（U 形）；长上下文模型同样存在 |

> 核对方式：#36–#43、#44–#47、#48–#54、#55–#58 均于 2027-01-01 通过 web_fetch / Exa 抓取原文或官方页面；#37 以英文同源页抓取、中文 URL 由搜索摘要核对。所有链接真实可访问；价格/规则可能在官方更新后变化。

---

## 7. 局限与验证计划

1. **价格时效**：DeepSeek 价目、时段、模型版本都会变；本文以 2027-01-01 的官方中文页为准，落地前复查。空闲时段半价与高峰时段是当前事实，不是长期承诺。
2. **样本偏差**：基线来自 13 次调用 / 11 章的 Chief 样本与外推，不是 272 章全量的真实 usage；「约 ¥3」的差异需用 `lastRun.usage` 校准。所有绝对金额请按实际账单缩放。
3. **关键假设**：思考占输出 25%–50%（默认 40%）、固定前缀 2,540 tokens（1–3k）、缓存命中率 90%、每章 4,100 字；这些都能用项目已有数据替换。
4. **未验证的收益**：合批对「中文小说长章抽取」的质量影响、思考 off 对文风/伏笔召回的影响、schema 精简对总评/大纲的影响——**都要 A/B**。本文只给了方向与量级。
5. **A/B 建议**：抽 8–12 章（覆盖对话、动作、抒情、长章、短章）分别跑 `high` 与 `off`；盲评 + 程序指标（引文逐字通过率、字段缺失率、降级率、条目数方差、下游「一句话总评 / 大纲」抽检）；再决定默认值。成本侧直接读 `usage`，不用估算。
6. **缓存观测**：上线缓存字段后，看一到两次全量运行的 `hit/(hit+miss)`；低于 80% 先查 system 是否有动态内容、运行间隔是否过长、并发首批是否集中未命中——不要先怀疑模型。
7. **不用的手段**：不为省 token 做有损 prompt 压缩（尤其引文/原文）；不为了凑 100% 缓存命中把关键指令从 system 挪到易变位置；不把 `max_tokens` 压到可能截断。
