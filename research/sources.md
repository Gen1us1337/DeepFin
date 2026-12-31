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

---

## 核对说明

- **已 web_fetch 核对**：#12 novelist（PyPI 页，获取了完整功能/架构/质量边界描述）。
- **E 节（#25–35，信息检索）**：均来自 web_search 返回的可访问链接，未逐一全文 fetch；引用只取「公式/参数/通识性结论」层面（如 BM25 公式、k1/b 默认值、RRF 公式），这些是教科书级事实，可交叉印证。
- **其余为 web_search 返回的可访问链接**，未逐一全文 fetch；引用时只取其「要点」层面的通识性结论，未整段复制原文。
- **标注「经 unslop 索引，未单独核对」的条目**（#23、#24）：其链接来自 #22 的引用目录，未单独打开原文，请在落地时按需回溯原始 Substack。
- **可信度分层**：论文 > 官方文档 > 开源项目 > 从业者文章。网文类来源（#10、#11、#17、#18）偏实战经验，结论需结合本项目验证。
- 无任何来源被编造；每条都有真实 URL。
