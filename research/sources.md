# sources.md · 来源清单

> 全部来源经 web_search（DeepSeek Search）检索、关键项经 web_fetch 核对。类型标注为：论文 / 开源项目 / 官方文档 / 文章 / 综述。
> 可信度与局限按实际情况标注，不夸大。**事实与建议分开**：本清单是「资料事实」，我们的借鉴与取舍在 notes/ 与 prompts/ 里另写。

## A. 文风分析 / 文体学 / 用户偏好

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 1 | Authorship analysis of three Jordanian columnists: is there a linguistic fingerprint?（Cogent Arts & Humanities, 2024） | 论文 | https://www.tandfonline.com/doi/pdf/10.1080/23311983.2024.2434345 | 文体（定性）+ 计量（定量）双轨识别作者指纹；作者标志含独特词袋、语序、词汇与句法模式 | 高（同行评审期刊）；案例为阿拉伯语专栏，维度可借鉴、结论不可直接迁移中文小说 |
| 2 | 心理语言学画像 / 文体计量模块（Zenodo, hal.science 作者特征综述相关） | 论文/综述 | https://hal.science/hal-03866868v1/file/FREE%20TO%20USE%20AND%20CITE.pdf | 给出「四类文体计量特征」（词汇/句法/结构/语用等）的分类框架，可用于设计抽取维度清单 | 中高（学术综述）；英文/多语言语境，作为「维度清单」来源而非中文结论 |
| 3 | AI Writing Without the Slop — VAST 框架（Cozora, Nick Quick & Daniel Nest, 2026-04） | 文章 | https://cozora.substack.com/p/ai-writing-without-the-slop | 声音四维 Vocabulary / Architecture / Stance / Tempo；在动笔前先把声音编码 | 中（Substack 从业者文章，非同行评审）；实操性强，适合直接做「文风维度」骨架 |
| 4 | LoGo: From Personal to Collective — Local & Global Knowledge in LLM Personalization（ACL Findings 2026） | 论文 | https://aclanthology.org/2026.findings-acl.1478.pdf | 纯用户隔离建模对稀疏历史泛化差、对偏斜行为过拟合；需本地+全局知识结合 | 高（ACL Findings）；对象是 LLM 个性化，与我们「全局口味画像」同构 |
| 5 | Personalization Is a Loop, Not a Model（CACM blog, 2026） | 文章 | https://cacm.acm.org/blogcacm/personalization-is-a-loop-not-a-model/ | 个性化是闭环：信号→表征→预测→展示→反馈；闭环的病态（窄化、过滤气泡） | 中高（CACM 官方博客）；观点性，用于理解「画像要防窄化」的坑 |

## B. 情节 / 结构 / 节奏

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 6 | Save the Cat Writes a Novel（Jessica Brody）节拍表全文 | 官方文档（OCR 全文） | https://archive.org/stream/save-the-cat-writes-a-novel/Save%20the%20Cat%20Writes%20a%20Novel_djvu.txt | 15 节拍；Catalyst / Midpoint / All Is Lost / Finale 等锚点 | 中（archive.org OCR 文本，有识别噪声）；节拍理论是写作教材经典，适合做大纲锚点 |
| 7 | Scene and sequel（Wikipedia） | 官方文档 | https://en.wikipedia.org/?curid=52831478 | Scene(Goal→Conflict→Disaster) 与 Sequel(Reaction→Dilemma→Decision) 定义与来源 | 中（百科，二手综述）；概念准确，可作为术语依据 |
| 8 | Techniques of the Selling Writer（Dwight V. Swain, 1965） | 文章/图书 | https://en.wikipedia.org/?curid=52831478（经百科） | Scene/Sequel、MRU（动机—反应单元）的原始出处 | 中（经百科转述）；经典写作教材，理论稳 |
| 9 | yamlgraph plot-modeller：Scene Typing（主动/反应与 Swain 对照） | 开源项目 | https://github.com/sheikkinen/yamlgraph/blob/66620f0ce4388d00d48af3c46403df326f2b642b/examples/plot_modeller/docs/plan-scene-typing.md | 把场景按「主动/反应 + 情绪预算 + 闭合方式」类型化，喂给 LLM | 中（个人开源项目文档）；概念对照清晰，实现成熟度未知 |
| 10 | 网络文学，套路为王？（RUC 新闻坊） | 文章 | http://mp.weixin.qq.com/s?__biz=MzIwMDM5NzYyMQ==&mid=2652505465&idx=1&sn=4856e068a1dbd6f2c5d2c0ee50b9177b | 网文类型标签演化、简介的「设定/核心情节/阅读提示」与「反差冲突」；爽文情绪 | 中（高校数据新闻）；偏宏观，用于理解网文类型与爽点语境 |
| 11 | oh-story-claudecode（zenstory-ai） | 开源项目 | https://github.com/zenstory-ai/oh-story-claudecode | 感情流人设核心法、修罗场收场策略、配角攻略缓冲区、反套路；中文网文视角 | 中（开源 skill 库）；实操性强、中文语境，未正式发表、需自行判断 |

## C. 长篇生成 / 一致性 / 记忆

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 12 | novelist（sabadia/novelist） | 开源项目 | https://pypi.org/project/novelist/ ／ https://github.com/sabadia/novelist | 证据链接的事实库（状态在模型外）；scene loop：plan→context→draft→extract→validate→repair→commit；分支、预算上限、co-write/审批门 | 高（Apache-2.0，已实测三章与 26 章运行，README 自述质量边界）；英文/孟加拉语为主，中文需自行改造 |
| 13 | awesome-story-skills（liangxudongsun） | 开源项目 | https://github.com/liangxudongsun/awesome-story-skills | 汇总 word-compiler / longform-ai / million-word-novel-ai-creator / Plotforge / Story-Creator 等长篇写作项目与方法分类 | 中（精选列表，二手汇总）；用于快速定位可借鉴项目，细节需逐一核实 |
| 14 | Re3: Generating Longer Stories With Recursive Reprompting and Revision（arXiv 2210.06774） | 论文 | http://export.arxiv.org/pdf/2210.06774 | Plan→Draft→Rewrite→Edit 三阶段；消融显示抽掉任一模块质量下降 | 高（arXiv 论文）；英文短故事评估，思路可迁移 |
| 15 | Remember Me: Enhancing Long-term Character Persistence in LLM-Generated Stories using Knowledge Graphs（arXiv 2612.02922） | 论文 | https://browse-export.arxiv.org/pdf/2612.02922 | 用知识图谱作长期上下文，多智能体逐章生成，改善人物与关系一致性 | 中高（arXiv 预印本，2026-12）；未确认是否已同行评审 |
| 16 | Controlling Long-Form Large Language Model Outputs（UC Berkeley EECS-2024-8） | 论文/技术报告 | https://www2.eecs.berkeley.edu/Pubs/TechRpts/2024/Archive/EECS-2024-8.pdf | Plan 模块：premise→setting→characters→outline；长文生成控制 | 高（校方技术报告）；英文，方法论可借鉴 |
| 17 | AI 写长篇小说，为什么写到 40 章就崩？8 环节状态机 260 章实测（腾讯云开发者社区） | 文章 | https://cloud.tencent.com.cn/developer/article/2774225 | 失败三类：进度丢失/风格漂移/事实冲突；8 环节状态机 + 四本台账 + 分层注入，system prompt 体积降 60% | 中（从业者实测文，非学术）；中文网文语境、极贴合本项目，细节未第三方复核 |
| 18 | 360 SkillHub：Novel Writer / One Novel Skill | 官方文档 | https://skillhub.360.com/skills/9438190/novel-writer-biling | 七阶段推进、三对照、六条连续性法则、每 500 字钩子、角色状态机与伏笔台账 | 中（第三方 skill 描述）；实操强、中文，但属特定 skill 的实现约定 |

## D. 指令遵循 / 提示词技巧 / 去 AI 腔

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 19 | Who is In Charge? Dissecting Role Conflicts in LLM Instruction Following（NeurIPS 2025） | 论文 | https://neurips.cc/virtual/2025/loc/san-diego/133851 | LLM 常不遵守 system>user，反而服从权威/专业/共识等社会线索 | 高（NeurIPS）；用于理解「不能只靠 system 定优先级」 |
| 20 | Reasoning Up the Instruction Ladder for Controllable Language Models（arXiv 2511.04694） | 论文 | https://browse-export.arxiv.org/pdf/2511.04694 | 指令层级(Instruction Hierarchy)作为推理任务；VerIH 数据集 | 中高（arXiv 预印本）；用于「显式声明优先级 + 数据/指令分离」的依据 |
| 21 | always-accompany：提示词进阶与专业技巧（beilusaiying） | 开源项目 | https://github.com/beilusaiying/always-accompany/blob/cf18a0ab81889f471b8d98680a81d630cc67d8a2/site/wiki/prompt-techniques/advanced.md | 把「禁止」改「避免/减少」、把「必须」改「你会/使用」防过拟合；白描、展现而非告知、情绪表达 | 中（开源 wiki）；中文提示词实操，很贴合「去 AI 腔」，未正式发表 |
| 22 | unslop：创意写作研究（MohamedAbdallah-14） | 开源项目 | https://github.com/MohamedAbdallah-14/unslop | AI-isms 分类与「给 5 个样例」的失败分析；VAST、反陈词滥调等条目索引 | 中（研究型 repo，二手汇编）；用于 AI 腔清单，细节需回溯原文 |
| 23 | Stop Your Writing from Sounding Like AI（Rebecca Dugas，经 unslop 索引） | 文章 | https://youraicopyeditor.substack.com/p/stop-your-writing-from-sounding-like（经 unslop 索引，未单独 fetch 核对） | copyeditor 的 AI-isms 分类：过分华丽、陈词滥调、说教等 | 中（Substack，二手引用）；作为 AI 腔清单来源 |
| 24 | How I Overcame Producing AI Slop（Nick Garnett，经 unslop 索引） | 文章 | https://nickgarnett.substack.com/p/how-i-overcame-producing-ai-slop（经 unslop 索引，未单独 fetch 核对） | 五条反 AI 腔策略：显式指定长度/角度/读者/语气 | 中（Substack，二手引用）；作为反 AI 腔策略来源 |

## E. 信息检索 / 关键词排序

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 25 | Azure Search `BM25Similarity` 接口文档 | 官方文档 | https://learn.microsoft.com/javascript/api/@azure/search-documents/bm25similarity | Okapi BM25 官方定义：k1 默认 1.2（词频饱和）、b 默认 0.75（长度归一化） | 高（微软官方）；英文 |
| 26 | pg_fts `pg_fts_rank.c`（PostgreSQL BM25/BM25F 源码） | 开源项目 | https://api.pgxn.org/src/pg_fts/pg_fts-1.18.3/pg_fts_rank.c | 完整 BM25 公式 + Lucene 风格 IDF = ln(1+(N−df+0.5)/(df+0.5)) | 高（可执行源码）；公式可直接照抄 |
| 27 | SMILE NLP `RELEVANCE.md` | 开源项目 | https://raw.githubusercontent.com/haifengl/smile/master/nlp/RELEVANCE.md | TF 饱和、IDF、BM25/BM25+ 家族；「BM25 是词项检索事实标准」 | 中高（知名库文档）；英文 |
| 28 | bm25-vectorizer（BM25 / BM25L / BM25+ / BM25-adpt） | 开源项目 | https://pypi.org/project/bm25-vectorizer/ | BM25 各变体、TF×IDF、长度归一化与词频饱和的实现对比 | 中（PyPI 包）；用于变体取舍 |
| 29 | MPI IRDM 讲义：Query Likelihood / Dirichlet 平滑 | 官方文档 | https://resources.mpi-inf.mpg.de/departments/d5/teaching/ws13_14/irdm/slides/irdm-3-4-5.pdf | QLM 排序、Dirichlet / Jelinek-Mercer / 两阶段平滑（Zhai & Lafferty） | 高（课程讲义）；用于「为何不用 QLM」的依据 |
| 30 | UvA-DARE：基于词项邻近的文档检索 | 论文/专著章节 | https://pure.uva.nl/ws/files/3606801/48920_UBA002001025_10.pdf | 邻近信息显著提升检索；问题—答案多局部表达 | 高（学术专著）；英文 |
| 31 | span size ratio / matching term ratio | 论文 | https://d-nb.info/1052550274/34 | ssr = 覆盖全部查询词的最小窗口跨度；mtr = 覆盖的查询词占比 | 中高（学术文献）；proximity/coverage 度量来源 |
| 32 | Easysearch：中文搜索一定要装分词器吗？ | 官方文档 | https://easysearch.cn/knowledge-base/usage/easysearch-chinese-search-without-tokenizer/ | 中文按字切分 100% 查全、ngram 中缀/容错但膨胀、IK 何时装 | 中（厂商知识库）；中文、贴合本项目 |
| 33 | 中文分词词典大小对 IR 性能的影响（ACM） | 论文 | https://dl.acm.org/doi/pdf/10.1145/355214.355235 | 最长匹配分词下大词典（22 万词）优于小词典（6.5 万） | 高（ACM）；中文 IR 经典 |
| 34 | Microsoft Learn：混合检索与 RRF | 官方文档 | https://learn.microsoft.com/training/modules/design-implement-intelligent-search-with-sql/06-implement-hybrid-search-ranking | RRF = 1/(k+rank)，k 通常 60，融合不同量纲排序 | 高（微软官方）；用于未来向量+关键词融合 |
| 35 | 结构化文档检索与 passage retrieval（Moffat 等） | 论文/博士论文 | https://theses.hal.science/tel-00511981v1/preview/these-popovici-08.pdf | passage retrieval 的目标与做法（划分段落、按段排序） | 中高（博士论文）；英文 |

## F. 成本 / 缓存 / 上下文工程（笔记 06，2027-01-01 核验）

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 36 | DeepSeek 模型 & 价格（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/quick_start/pricing/ | Flash/Pro 现行价目：命中 0.04/0.02、未命中 2/1、输出 8/4（高峰/空闲，元/百万 tokens；Pro 为 0.30/0.15、9/4.5、27/13.5）；高峰＝北京时间工作日 9–12、14–18，其余空闲半价；1M 上下文、384K 输出；思考默认开 | 高（官方）；价格随时调整，落地前复查 |
| 37 | DeepSeek 上下文硬盘缓存（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/kv_cache/ | 默认开启；只匹配「缓存前缀单元」；落盘时机＝请求边界/公共前缀检测/固定 token 间隔；官方 A+B→A+C 例子（第 3 次才命中 A）；`prompt_cache_hit_tokens`/`miss`；best-effort、秒级构建、数小时到数天清理 | 高（官方，英文同源页抓取核对）；无公开命中率保证/TTL 数值 |
| 38 | DeepSeek 思考模式（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/ | 思考默认开、effort 默认 high；`none` 关闭；minimal→low、medium/xhigh→high、ultra→max；思考模式忽略 temperature 等；无 tools 时 reasoning_content 不回传也不拼上下文 | 高（官方） |
| 39 | DeepSeek Chat Completions API 参考（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/api/create-chat-completion/ | usage：`prompt_cache_hit_tokens`、`prompt_cache_miss_tokens`、`prompt_tokens_details.cached_tokens`、`completion_tokens_details.reasoning_tokens`、`safety_tokens`；`prompt_tokens=hit+miss`；`max_tokens` 未设默认 8K（非思考）/64K（思考）/128K（max）；`finish_reason` 枚举；JSON 模式注意事项 | 高（官方） |
| 40 | DeepSeek Messages API 参考（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/api/create-message/ | `output_tokens` 开启思考时包含思考 token；`thinking_tokens` 已包含在 `output_tokens`；`cache_read_input_tokens`；`cache_creation_input_tokens` 固定 0（服务端自动管理缓存） | 高（官方） |
| 41 | DeepSeek Token 用量计算（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/quick_start/token_usage/ | 1 个中文字符≈0.6 token、1 个英文字符≈0.3 token；实际以 usage 为准；官方离线 tokenizer 压缩包（`https://cdn.deepseek.com/api-docs/deepseek_v4_tokenizer.zip`） | 高（官方） |
| 42 | DeepSeek JSON Output（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/json_mode/ | `response_format={'type':'json_object'}`；prompt 必须含 json 字样与格式样例；合理设 max_tokens 防截断；非 JSON 内容会被替换为空格、content 可能为空且 finish_reason 仍可能为 stop | 高（官方） |
| 43 | DeepSeek 对话前缀续写（Beta）（中文） | 官方文档 | https://api-docs.deepseek.com/zh-cn/guides/chat_prefix_completion/ | 最后一条消息 role=assistant 且 `prefix:true`，`base_url` 用 `https://api.deepseek.com/beta`；可接续已生成文本；样例配合 `stop` 避免多余解释 | 高（官方）；Beta 接口 |
| 44 | OpenAI Prompt caching | 官方文档 | https://developers.openai.com/api/docs/guides/prompt-caching | 自动前缀缓存；GPT-5.6+ 最小 1024 tokens；缓存输入最高省 95%；GPT-5.6+ 写入 1.25×（默认 30min）/2.5×（12h）；`usage.input_tokens_details.cached_tokens`；更早模型 in_memory 约 5–10 分钟不活动（最长 1h）/24h 保留 | 高（官方）；价格按模型不同，只作机制对照 |
| 45 | OpenAI Prompt Caching 201 | 官方 Cookbook | https://developers.openai.com/cookbook/examples/prompt_caching_201/ | 稳定前缀是收益最高的优化：指令、工具定义、schema 放前，易变内容放后；时间戳别放 system 前部（移到 metadata）；工具/schema 顺序也计入前缀；Codex 用「只追加不改旧」保前缀；用 cached_tokens 度量 | 高（官方 Cookbook，面向 GPT-5.6 之前模型） |
| 46 | OpenAI Structured Outputs | 官方文档 | https://developers.openai.com/api/docs/guides/structured-outputs/ | `json_schema`+`strict` 约束遵守 schema；JSON mode 只保证合法 JSON；仍要处理 refusal、截断、schema 无关输入下的幻觉；结构化输出≠永远正确 | 高（官方） |
| 47 | OpenAI Batch API FAQ | 官方支持 | https://help.openai.com/en/articles/9197833-batch-api-faq | Batch API 24 小时内处理，价格 50% 折扣；单批最多 5 万请求/200MB | 高（官方支持）；与 DeepSeek 无直接关系，仅作对照 |
| 48 | Anthropic 定价（中文） | 官方文档 | https://platform.claude.com/docs/zh-CN/about-claude/pricing | 提示缓存：5 分钟写入 1.25×、1 小时写入 2×；读取 0.1×（Opus 5.6/5.5、Sonnet 5.6/5.5 为 0.05×，Fable 5.2/Mythos 5.2 为 0.025×）；Batch API 输入输出 50% 折扣；5 分钟缓存一次读取即回本 | 高（官方）；美元计价、模型多，只引用乘数 |
| 49 | Anthropic 提示缓存（中文） | 官方文档 | https://platform.claude.com/docs/zh-CN/build-with-claude/prompt-caching | 显式 `cache_control` 断点（最多 4 个）；前缀按 tools→system→messages 逐字节匹配；最小可缓存长度 512–4,096（按模型）；低于最小值静默不缓存；读取免费刷新 5 分钟；回溯窗口 20 块 | 高（官方） |
| 50 | Anthropic 优化成本与智能（中文） | 官方文档 | https://platform.claude.com/docs/zh-CN/about-claude/models/optimizing-for-cost-and-intelligence | 40 轮任务把第 1 轮重发 40 次→成本近似平方；真实流量中位 84% 输入读缓存、前 10% ≥94%；无缓存成本是有缓存的 1.7–7.3×；低于 ~80% 查破坏缓存因素；批处理 50% | 高（官方）；数据为 Anthropic 自家流量/基准 |
| 51 | Anthropic Effort（中文） | 官方文档 | https://platform.claude.com/docs/zh-CN/build-with-claude/effort | effort 影响所有输出 token（含思考与工具调用）；low 用于简单/高吞吐；medium 推荐多数任务；max 在结构化输出等任务上可能过度思考；要显式设置并评测 | 高（官方）；Anthropic 参数，仅作方向对照 |
| 52 | Anthropic · Effective context engineering for AI agents | 工程博客 | https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents | context rot（上下文越长召回越弱）；compaction 保留决策/未决问题/细节，过度压缩丢细节；structured note-taking；sub-agent 只回传 1–2k tokens 摘要 | 中高（厂商工程博客，2025-09） |
| 53 | Anthropic · Contextual Retrieval | 工程博客 | https://www.anthropic.com/news/contextual-retrieval | 给 chunk 前加 50–100 token 上下文；失败检索降 35%（embeddings）、49%（+BM25）、67%（+rerank）；chunk 数 5/10/20 中 20 最好但更多信息可能干扰；prompt caching 下约 $1.02/百万文档 tokens | 中高（厂商工程博客，2024-09，英文）；成本为示例假设 |
| 54 | Manus · Context Engineering for AI Agents | 工程博客 | https://manus.im/blog/Context-Engineering-for-AI-Agents-Lessons-from-Building-Manus | KV-cache 命中率是生产级 agent 最重要指标（影响成本与延迟）；前缀稳定、append-only、确定性序列化、别在 system 前放时间戳；文件系统作可恢复上下文；todo 复述抗 lost-in-middle | 中高（从业者工程博客，2025-07）；数据为其工作负载 |
| 55 | Batch Prompting: Efficient Inference with Large Language Model APIs（EMNLP 2023 Industry） | 论文 | https://aclanthology.org/2023.emnlp-industry.74/ | 批量推理降低 token/时间；6 样本/批最多约 5×（Codex，10 数据集），效果更好或相当；受批量大小与任务复杂度影响，长输入上下文下退化更明显 | 高（同行评审）；英文问答/推理任务，非长篇小说抽取 |
| 56 | Batch Prompting Suppresses Overthinking（arXiv:2511.04108） | 论文（预印本） | https://arxiv.org/abs/2511.04108 | 13 基准（DeepSeek-R1、o1）：批量（最多 15）平均 reasoning tokens 2,950→710（约 4.5×），输出 851→127，准确率 75.0→78.2%；含结构化抽取任务 | 中（预印本 2025-11，未见同行评审）；同质问答批量、R1/o1，迁移到 V4.1-Flash 长章抽取未验证 |
| 57 | LLMLingua（EMNLP 2023） | 论文 | https://aclanthology.org/2023.emnlp-main.825/ | 粗到细 prompt 压缩（预算控制器+token 级迭代），4 个数据集上最高 20× 压缩且性能损失很小 | 高（同行评审）；有损、面向通用提示，不适合逐字引文/原文 |
| 58 | Lost in the Middle（TACL 2023，arXiv:2307.03172） | 论文 | https://arxiv.org/abs/2307.03172 | 多文档 QA/键值检索：相关信息在开头或结尾最好，位于中间显著退化（U 形）；长上下文模型亦然 | 高（TACL；经 arXiv 摘要与 Stanford 海报）；英文任务 |

## G. 问卷设计 / 偏好获取 / 短量表（笔记 07，2027-01-01）

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 59 | Conjointly：Survey Scripting Practices in Market Research（2025-07） | 官方指南 | https://conjointly.com/assets/202507-best-survey-scripting-practices-in-market-research.pdf | 理想最长约 10 分钟；短问卷（5–7 分钟）单主题 15–20 题封顶；漏斗顺序；避免疲劳 | 中高（调研方法论指南）；英文、商业调研语境 |
| 60 | SmartSurvey：How Long Should a Survey Be?（2026-10） | 文章 | https://www.smartsurvey.co.uk/surveys/survey-questions/how-long-should-a-survey-be | 完成时间控制在 10 分钟内；10–15 题；题型越重题数越少 | 中（厂商知识库）；实践建议 |
| 61 | In Defense of N（Zenodo） | 论文 | https://zenodo.org/records/22259845/files/InDefenseOfN.pdf | 强制二选一二值题快、简单、可靠；5/7 点量表并非好默认；作答风格问题 | 中（预印本/论文） |
| 62 | Not Liking the Likert? A Rasch Analysis of Forced-choice Format（Sage Open 2024） | 论文 | https://sage.cnpereading.com/paragraph/download/?doi=10.1177/21582440241295501 | 1088 名工科生；强制选择格式可作 Likert 的替代 | 高（同行评审）；教育测量语境 |
| 63 | My Questionnaire is Too Long!（ScienceDirect 2014） | 论文 | https://www.sciencedirect.com/science/article/abs/pii/S0361476X14000204 | 短式量表；单题/三题可接受；单题解释性好但信度略低 | 高（同行评审）；英文、组织行为语境 |
| 64 | SCAI Manual of Standard Operating Procedures for Scientific Surveys（PMC） | 方法手册 | https://pmc.ncbi.nlm.nih.gov/articles/PMC11308673/ | 回忆偏差、社会期许偏差、引导性措辞抬高同意率 | 高（方法学手册）；医学调研语境 |
| 65 | GSS Methodological Report 114（NORC） | 方法报告 | https://gss.norc.org/content/dam/gss/get-documentation/pdf/reports/methodological-reports/GSSmeth114.pdf | 选项顺序影响分布；先呈现选项更易被选 | 高（NORC 方法报告） |
| 66 | Choice-Based Preference Elicitation to Reduce the Cold Start Problem（TU Wien 2025） | 论文 | https://repositum.tuwien.at/bitstream/20.500.12708/216555/1/Fink%20Andreas%20-%202025%20-%20Choice-based%20Preference%20Elicitation%20to%20Reduce%20the%20Cold...pdf | 4 种选择型偏好获取（Swipe/Rating/二选一/四选二）比较，382 人 | 中高（学位论文）；休闲活动推荐场景 |
| 67 | Cognitive Load & Progressive Disclosure（ai-web-design-codex） | 开源文档 | https://github.com/Eneryleen/ai-web-design-codex/blob/d8ca421a4ab02746e892670bcf95bf5f85149f32/01-ux-fundamentals/cognitive-load-progressive-disclosure.md | 分块、延后、每屏少决策、识别优于回忆 | 中（开源 UX 文档汇编）；二手整理 |
| 68 | GOV.UK Design System：Question pages | 官方文档 | https://design-system.service.gov.uk/patterns/question-pages/ | 一页一题；说明为什么问；允许「不知道」；可选字段不标必填 | 高（政府设计系统官方） |
| 69 | Fanfiction tags are integral to readers' decision of whether to read a story or not（Taylor & Francis 2025） | 论文 | https://www.tandfonline.com/doi/pdf/10.1080/13614568.2024.2369508 | tags 既是预警也是种草；trope/genre 是读者决策关键 | 高（同行评审）；同人语境 |
| 70 | Understanding Australian Readers（2025） | 报告 | https://australiareads.org.au/wp-content/uploads/2025/02/Understanding-Australian-Readers-Full-Report.pdf | 阅读动机（放松/愉悦/动脑/逃离）与题材偏好的性别差异 | 中（行业调查）；澳大利亚、样本代表性有限 |

## H. 网文去 AI 味 / 人物口吻 / AI 文本特征（笔记 08，2027-01-01 核验）

| # | 标题 | 类型 | URL | 要点 | 可信度 / 局限 |
|---|---|---|---|---|---|
| 71 | Wikipedia: Signs of AI writing | 社区文档 | https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing | 汇总 AI 写作特征（rule of three、em dash 泛滥、elegant variation、significance inflation 等）；自述「描述性、非规定性」，不建议只依赖检测器 | 高（社区维护、样本多）；非学术研究，部分条目有争议 |
| 72 | Wikipedia: WikiProject AI Cleanup | 社区文档 | https://en.wikipedia.org/wiki/Wikipedia:WikiProject_AI_Cleanup | 维护上述清单的维基项目 | 高（同上） |
| 73 | Linguistic and Stylometric Patterns in AI-Generated and Human-Authored Academic Text: A Systematic Review（Zenodo 2026） | 论文 | https://zenodo.org/records/18637857 | AI 文本结构更规整、风格方差更低、句长分布更窄、句法结构更统一 | 高（系统综述）；学术文本语境 |
| 74 | Linguistic Markers of AI-Generated Texts in Uzbek（Zenodo 2026） | 论文 | https://zenodo.org/records/24014866 | 「风格统一、词汇重复、结构仿译、语用中性」等 AI 标记 | 中高（预印本）；乌兹别克语学术文本，可作旁证 |
| 75 | oh-story story-deslop：AI 味禁用词与句式表 | 开源项目 | https://github.com/zenstory-ai/oh-story/blob/6af052974fd86fbdbbafce3e363d643221c6ce27/skills/story-deslop/references/banned-words.md | 中文网文 AI 味最毒句式（「不是A而是B」「，带着…」「眼中闪过/嘴角勾起」等）+ 一级/二级词表 + 替换策略 + 比喻分级（不一律删） | 中（开源项目经验表）；非学术，词表会误伤 |
| 76 | 腾讯云：AI 写的 960 字初稿去 AI 味（story-deslop 实跑） | 文章 | https://cloud.tencent.cn/developer/article/2805975 | 脚本报 10 处只改 6 处，另 5 处靠通读；分「表达/用笔/故事」三层；脚本是提示不是审判 | 中（从业者实测）；单样本 |
| 77 | 豆瓣阅读专栏：第30章 人物对话总像 AI，怎么改？ | 文章 | https://read.douban.com/reader/column/77877638/chapter/783125382/ | AI 对话「太标准/有效沟通」；写「说话方式」+ 对话示范；先砍礼貌再补打断；动作替「说」；「说与不说」的拉扯 | 中（作者专栏）；经验性 |
| 78 | awesome-novel-agent：对话设计操作手册（dialogue-mastery） | 开源项目 | https://github.com/modoojunko/awesome-novel-agent/blob/a7de28de8d02c9e725dbdcc98a6f3c00eb2351ef/knowledge/short/craft/dialogue-mastery.md | 权力与句长、潜台词议程、语气三要素、语言差异化、每句都配动作会机械、梗的场合例外 | 中（社区手册）；体系化但非学术 |
| 79 | Lorn.NovelWriteSkills：对话冲突结构与潜台词规则 | 开源项目 | https://github.com/lornshrimp/Lorn.NovelWriteSkills/blob/f36540bee7525409b52d003c5cf32060b848c6e8/CommonSkills/%E9%80%9A%E7%94%A8-%E6%89%A7%E8%A1%8C%E5%AF%B9%E8%AF%9D%E5%86%B2%E7%AA%81/references/%E5%AF%B9%E8%AF%9D%E5%86%B2%E7%AA%81%E7%BB%93%E6%9E%84%E4%B8%8E%E6%BD%9C%E5%8F%B0%E8%AF%8D%E8%A7%84%E5%88%99.md | 潜台词 L0/L1/L2、试探-碰撞-翻面-余震、四原则、「遮掉人名能否认出谁在说」 | 中（社区知识库）；经验性 |
| 80 | webnovel-handbook：项目风格手册与角色声音规范 | 开源项目 | https://github.com/miserylee/webnovel-handbook/blob/main/docs/core-writing/37-project-style-bible-character-voice.md | 声音卡字段（基调/关注点/句子形状/社交策略/压力漏点）、可保留的粗糙、词汇层与时代错位、对白标签节制 | 中（个人手册）；实操性强 |
| 81 | 知乎：写网文怎样避免「某某说」「某某道」的重复使用？ | 社区问答 | https://www.zhihu.com/question/345921656 | 不要为变而变；「实在不会也别硬描写，老老实实 xxx道 就好」；动作/神态替代 | 中（社区经验）；众说纷纭 |
| 82 | 阿里云：从技术角度解析：网文平台如何判定你的小说有 AI 痕迹？ | 文章 | https://developer.aliyun.com/article/1712792 | 8 个统计维度（词汇多样性、句长波动、3-gram 重复、套话率、标点节奏、对白比例、情绪密度、语义平滑）；「AI 喜欢安全表达，人类喜欢偏差表达」 | 中（从业者文章）；阈值数据未给来源 |
| 83 | petekp/agent-skills：de-slop structural patterns | 开源项目 | https://raw.githubusercontent.com/petekp/agent-skills/refs/heads/main/skills/de-slop/references/structural-patterns.md | 基于 Wikipedia 的结构化 AI 写作特征（rule of three、em dash 等） | 中（开源整理，二手） |
| 84 | uu201/character-arc：novel-polishing（润色与去 AI 味） | 开源项目 | https://github.com/uu201/character-arc/blob/cedb69d7d85cd96ea90210914ac7ebf957c7cd04/resources/skills/Distilled-Novel-Toolbox/novel-polishing/SKILL.md | 五大类 39 条去 AI 腔规则（节奏、过度渲染、否定平行句等） | 中（开源 skill）；二手汇编 |

---

## 核对说明

- **已 web_fetch 核对**：#12 novelist（PyPI 页，获取了完整功能/架构/质量边界描述）。
- **E 节（#25–35，信息检索）**：均来自 web_search 返回的可访问链接，未逐一全文 fetch；引用只取「公式/参数/通识性结论」层面（如 BM25 公式、k1/b 默认值、RRF 公式），这些是教科书级事实，可交叉印证。
- **F 节（#36–58，成本/缓存/上下文工程，笔记 06）**：2027-01-01 逐条通过 web_fetch / Exa 抓取官方页面、论文摘要或原文段落核对（#37 抓的是英文同源页、中文 URL 经搜索摘要核对；#50/#51 抓取的是页面相关段落而非全文）；价格与规则以 DeepSeek 官方中文页当日显示为准，官方可能调整，落地前请复查。
- **G 节（#59–70，问卷设计/偏好获取/短量表，笔记 07）**：2027-01-01 来自 web_search 返回的可访问链接；结论只取「长度/题型/偏差/UX 原则」层面的通识性要点，未逐篇全文 fetch。
- **H 节（#71–84，网文去 AI 味/人物口吻，笔记 08，2027-01-01 核验）**：#71/#72/#75/#76/#77/#78/#79/#80/#82 经 Exa 抓取页面正文核对（#71 为 Wikipedia 正文前段；#76 只抓到摘要/概述段；#80 抓到 1–3.9 节；其余抓取到正文相关段落）；#73/#74/#81/#83/#84 来自 web_search 摘要与链接、未逐篇全文 fetch。
- **其余为 web_search 返回的可访问链接**，未逐一全文 fetch；引用时只取其「要点」层面的通识性结论，未整段复制原文。
- **标注「经 unslop 索引，未单独核对」的条目**（#23、#24）：其链接来自 #22 的引用目录，未单独打开原文，请在落地时按需回溯原始 Substack。
- **可信度分层**：论文 > 官方文档 > 开源项目 > 从业者文章。网文类来源（#10、#11、#17、#18）偏实战经验，结论需结合本项目验证。
- 无任何来源被编造；每条都有真实 URL。
