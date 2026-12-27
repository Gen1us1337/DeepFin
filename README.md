# 知鱼 DeepFin

> 本地优先的 AI 小说创作工作台。把喜欢的口味，写进下一本书。
>
> 英文名 **DeepFin** · 中文名 **知鱼** · 许可证 [PolyForm Noncommercial 1.0.0](LICENSE)

知鱼 DeepFin 是一个只在本机运行的 AI 小说创作工作台：读你喜欢的书、理解你的口味，再按你的口味陪你写下去。数据只保存在本机 `data/`，服务只监听 `127.0.0.1`，没有遥测，不需要登录。

**当前状态：里程碑 1（基础层 + 数据层 + 书库解析 + 插件框架/市场接口 + 模型适配层 + 口味分析管线 + 对外本地 API + 测试）已完成。**
正式前端工作台在下一个里程碑实现；本里程碑提供后端、完整本地 API，以及一个最小占位页（`public/`，E 清透冷白亮色 / F 现代深色暗色）。

---

## 快速开始

要求：**Node.js ≥ 20**（开发与测试环境为 v26.15.1），无需 `npm install`（零第三方依赖，纯 Node.js 标准库 + 原生前端）。

```powershell
# 1. 在项目根目录准备好 .env.local（已 gitignore；模型密钥放在这里）
#    最少需要：LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
#    Embedding 可选：EMBEDDING_BASE_URL / EMBEDDING_API_KEY / EMBEDDING_MODEL（不填则用本地关键词检索）
#    画图：IMAGE_BASE_URL / IMAGE_API_KEY / IMAGE_MODEL / IMAGE_MODEL_FALLBACK

# 2. 启动（任选其一）
npm start
.\start.bat
node server.js

# 3. 打开占位页 / 健康检查
#    http://127.0.0.1:8787/
#    http://127.0.0.1:8787/api/v1/health
```

首次启动会在 `data/` 下自动创建 `settings.json`、`books/`、`taste/`、`tasks/`、`plugins/`、`images/`、`projects/`。
想看界面效果但不调用模型：`POST /api/v1/demo/seed` 会生成一本带「示例」标记的书、档案、例句与「我的口味」示例画像。

> Windows 提示：若 PowerShell 因执行策略禁止运行 `npm.ps1`（提示“无法加载文件 … npm.ps1”），请改用 `npm.cmd start`、`npm.cmd test`、`npm.cmd run smoke:real`，或直接 `node server.js` / `node --test --test-concurrency=1`；`start.bat` 不受影响。

可选环境变量：`PORT`（默认 8787）、`DEEPFIN_DATA_DIR`（自定义数据目录）、`DEEPFIN_LOG_LEVEL`（`debug|info|warn|error`）。
端口优先级：`data/settings.json` 的 `server.port` > `.env.local` 的 `PORT` > 默认 8787。

---

## 配置

设置合并顺序：**内置默认值 ← `.env.local` 环境层 ← `data/settings.json`（通过 API / 未来的 UI 保存优先）**。
所有密钥只保存在本地 `.env.local` 与 `data/settings.json`，接口只返回“是否已配置 + 掩码”，不返回明文；日志会做密钥脱敏。

| 设置项 | 说明 | 默认 |
|---|---|---|
| `textModel` | 文本推理（只走官方 DeepSeek，OpenAI 兼容 `/chat/completions`）：`provider/baseUrl/model/proModel/apiKey` | `https://api.deepseek.com/v1`、`deepseek-flash`、`deepseek-v4-pro` |
| `imageModel` | 画图（只走硅基流动，OpenAI 兼容 `/images/generations`）：`provider/baseUrl/model/fallbackModel/apiKey` | `https://api.siliconflow.cn/v1`、`Tongyi-MAI/Z-Image-Turbo`、`Kwai-Kolors/Kolors` |
| `embedding` | 向量：`provider: 'siliconflow' \| 'custom' \| 'local'`、`baseUrl/model/apiKey` | 硅基流动 `BAAI/bge-m3`；设 `local` 即只用本地关键词 |
| `retrieval` | 检索：`mode: 'auto' \| 'local' \| 'vector'`、分块 `chunkTargetChars/chunkMaxChars/chunkOverlapChars`、`exampleLimit` | `auto`、7000 / 10000 / 350、8 |
| `apiToken` | 对外本地 API 的可选 Bearer Token（`enabled` 默认 `false`；token ≥ 8 位） | 关闭 |
| `autoUpdateCheck` | 预留开关（默认开；本里程碑不发起任何检查或外部请求） | 开 |
| `theme` | `light \| dark \| system`（占位页使用） | `light` |
| `market.registryUrl` | 插件市场注册表地址（URL 或项目根相对路径） | `examples/market/registry.json` |
| `analysis` | `temperature`、`maxMapRetries`（0~3，引文校验失败重试次数）、`updateGlobalByDefault` | 0.2、1、true |
| `security` | `maxImportBytes`（默认 50MB）、`maxJsonBytes`（默认 2MB） | — |

`.env.local` 支持的键名（只列名称）：`LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`、`LLM_MODEL_PRO`（回退：`DEEPSEEK_*`）；`IMAGE_BASE_URL`、`IMAGE_API_KEY`、`IMAGE_MODEL`、`IMAGE_MODEL_FALLBACK`；`EMBEDDING_BASE_URL`、`EMBEDDING_API_KEY`、`EMBEDDING_MODEL`、`EMBEDDING_PROVIDER`；`PORT`、`MARKET_REGISTRY_URL`。**不要把真实密钥写进任何文档、测试或提交。**

未配置文本模型时，分析接口返回 `MODEL_NOT_CONFIGURED`（HTTP 400），不会伪造结果。
无 embedding 配置或选择 `local` 时，例句检索自动使用本地 BM25（中文二元组 + 停用词）。

---

## 测试

```powershell
npm test                 # 自动化测试（node:test；临时数据目录；不调用真实外网，全部走本机 mock 上游）
npm run smoke:real       # 真实 API 小成本冒烟（DeepSeek 01→02→03 + 硅基流动 bge-m3 embedding）
npm run build:market     # 重新打包示例插件并生成 examples/market/registry.json
```

- `npm test` 使用 `tests/.tmp/` 临时数据目录与 `tests/helpers.mjs` 内的本地 mock 上游（OpenAI 兼容 LLM/Embedding/Image、Streaming SSE），覆盖解析、存储、设置、插件、模型适配、检索、分析管线、API 端到端、SSE 与安全路径。
- `npm run smoke:real` 读取 `.env.local`，使用**临时数据目录**启动完整服务，导入 `tests/smoke/sample-book.txt`（约 1100 字）跑通真实 `deepseek-flash` 的 01 分块 → 02 汇总 → 03 全局画像，以及 `BAAI/bge-m3` 的例句向量化与查询检索；结果写入 `tests/smoke/last-smoke-result.json`（已 gitignore，仅含脱敏摘要）。预计上游调用：文本 3 次 + embedding 约 3 次。
- 测试会在助手模块加载时关闭 `fsync`（仅测试环境；临时文件 + 原子 rename 保留），避免慢磁盘拖慢整套测试。

---

## 目录结构

```
DeepFin/
├─ server.js                  服务入口（加载 .env.local → createApp → 监听 127.0.0.1）
├─ start.bat                  Windows 启动脚本
├─ package.json / LICENSE / .gitignore / README.md / structures.md
├─ public/                    最小占位页（index.html / styles.css / app.js / favicon.svg）
├─ src/
│  ├─ app.js                  依赖装配、HTTP 处理、鉴权、静态服务、生命周期
│  ├─ core/                   错误、ID、原子写、锁、JSON 工具、日志脱敏、事件中心、任务、multipart、HTTP 工具、路由、ZIP
│  ├─ config/                 默认设置、.env 解析、设置仓库与校验
│  ├─ books/                  编码检测、章节切分、XML/HTML、TXT/EPUB 解析、格式注册表、导入服务
│  ├─ storage/                BookStore（data/books/<id>/…）
│  ├─ plugins/                manifest 校验、插件上下文、加载器、市场
│  ├─ models/                 LLM / Embedding / Image 适配器与上游错误归一化
│  ├─ retrieval/              中文分词、BM25、余弦相似度、混合打分
│  ├─ taste/                  口味分析提示词/分块/校验/报告、例句库与检索、全局画像、分析管线、演示数据
│  └─ api/                    /api/v1 路由（系统、书库、插件/市场、模型、口味、任务、SSE）
├─ examples/
│  ├─ plugins/example-markdown-format/   可运行的示例插件（注册 .md / .markdown 书籍格式）
│  └─ market/                 市场注册表 registry.json + packages/ 示例插件 zip
├─ scripts/build-market.mjs   打包示例插件、生成市场注册表
├─ tests/                     自动化测试、夹具与 helpers、真实冒烟脚本与示例书
├─ docs/                      开发规范、架构、API、插件规范、structure 文档规范
├─ structure/                 每个代码/配置/测试/脚本文件的说明文档（与代码同步维护）
├─ design/                    已审批的设计资料与交互原型（仅基线，未修改）
├─ research/                  口味分析等提示词研究草案（未修改；01/02/03 已落地）
└─ data/                      运行时本地数据（已 gitignore，首次启动自动创建）
```

运行时数据布局（全部本机）：

```
data/
├─ settings.json              保存的设置（含密钥时仅存本机，不入库）
├─ books/<bookId>/            meta.json、source.<ext>、chapters.json、profile.json、extractions.json、report.md、vectors.json
├─ taste/global.json          全局「我的口味」画像 + 全局补充说明
├─ taste/examples.json        例句库（含向量与元数据，全局）
├─ tasks/<taskId>.json        后台任务状态（重启后运行中任务标记 interrupted）
├─ plugins/<pluginId>/        已安装插件 + plugins-state.json
├─ images/                    画图适配器保存的图片（本里程碑仅测试使用）
└─ projects/                  预留给后续里程碑（作品/大纲/正文）
```

---

## 里程碑 1 已实现的能力

- **书库与解析**：原生 TXT（自动识别 UTF-8/UTF-16/GB18030 等编码、章节切分、元信息嗅探、章节重命名/预览）与 EPUB（标准库 zlib 解 ZIP + container.xml/OPF/spine + nav 或 NCX 目录，支持嵌套 NCX）；`.pdf`/`.docx` 不做原生解析，返回 `FORMAT_PLUGIN_REQUIRED` 并引导到插件市场（注册表含占位条目）。
- **插件框架与市场**：`manifest.json` 规范、同进程 ESM 加载（`activate(context)`）、`registerBookFormat`、启动自动加载、启用/禁用/卸载、加载失败隔离与回滚；ZIP 安装含路径穿越/大小/条目校验；市场注册表（本地文件或 HTTP URL）列表、下载、安装、占位条目提示、失败优雅报错；可运行示例插件 `example-markdown-format`。
- **模型适配层**：`LLMAdapter`（非流式、SSE 流式、JSON 输出、超时、重试、错误归一化、`testConnection`、`listModels`）；`EmbeddingAdapter`（OpenAI 兼容 `/embeddings`、批量、超时重试、`testConnection`）；`ImageAdapter`（`/images/generations`、`image_size`、`X-Enable-Watermark: 0`、b64/url 保存本地、主模型失败用备用模型重试一次、零成本 `testConnection` 只列模型不发图）。
- **口味分析管线**（直接采用 `research/prompts/01、02、03`）：按章节聚合 6–10k 字分块（少量重叠）→ 01 分块抽取 → 02 单书汇总 → `profile.json` + 可读 `report.md`；引文逐字校验（去空白后必须是原文某章子串，不通过则重试，再不行丢弃并标注 degraded）；情节类型标签与例句；本书补充说明最高优先；记录 `lastAnalyzedAt`；支持重新分析、任务进度（轮询 + SSE）。全局「我的口味」（03）：由已分析书 + 全局补充生成/更新，新书分析自动注入已有全局画像 + 本书补充（补充优先）；包括 `POST /taste/rebuild`。
- **例句库与检索**：重新分析时整体替换本书例句；有 embedding 配置时在分析后批量生成向量（失败不阻断分析，可 `POST /taste/embed` 补建）；检索支持按情节类型/关键词/相似度，模式 `local`（BM25 中文二元组 + 停用词）、`vector`、`auto`（有向量时混合：向量 0.7 + BM25 0.3；否则回退本地并附 warning）。
- **本地 API**：REST + SSE，统一响应 `{ok:true,data}` / `{ok:false,error:{code,message,details?}}`；可选 API Token（默认关闭；Bearer；SSE 允许 `?token=`）；Host/Origin 校验防 DNS rebinding/跨源；安全响应头；静态文件防路径穿越。
- **测试**：`npm test` 共 55 个测试（node:test），见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 与各 `structure/` 文档。

---

## 文档

- [docs/API.md](docs/API.md) — 对外本地 API 完整文档（端点、参数、响应、错误码、SSE、鉴权、示例）
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、模块职责、数据流、存储布局、并发与安全边界
- [docs/PLUGINS.md](docs/PLUGINS.md) — 插件规范、宿主上下文、manifest、市场注册表格式、示例插件
- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) — 开发规范（structure 文档同步、密钥与数据边界、模型通道、测试约定）
- [docs/STRUCTURE_GUIDE.md](docs/STRUCTURE_GUIDE.md) — `structure/` 文档规范
- [structures.md](structures.md) — `structure/` 总索引与总说明
- [design/README.md](design/README.md)、[research/README.md](research/README.md) — 设计与提示词研究基线（只读资料）

---

## 本里程碑未包含 / 留待后续

- 正式前端工作台（书库、口味报告、我的口味、创作台、设置等页面；沿用 `design/ui-prototype.html` 的 E/F 双主题设计 token）。
- 作品与创作：故事圣经、大纲、逐章生成、一致性自检（提示词 04–09）、人物图鉴与画图接入、多版本、对话式改写。
- PDF / DOCX 解析插件实现（当前只有占位条目）；插件沙箱与权限隔离（v1 为同进程加载，见 docs/PLUGINS.md）。
- 任务取消/暂停、并发分析队列限流；定时自动更新检查（仅保留开关，不发起网络请求）。
- `data/projects/` 仅建目录，未实现业务。

## 已知限制（如实说明）

- 插件与宿主同进程运行，`permissions` 仅作声明展示，**不是安全沙箱**；请只安装可信来源的插件。
- EPUB 解析面向常见 EPUB2/3：不支持加密/DRM EPUB、ZIP64、非 UTF-8 的 OPF/正文（极少数中文 GBK EPUB 可能乱码），不解析内嵌图片/样式；章节取 spine，按 nav/NCX 或正文标题命名。
- ZIP 读取仅支持 stored/deflate，无 ZIP64；单文件上限 64MB、总计 256MB（EPUB）与 30MB（插件包）。
- 分析分块重叠为上一块末尾的固定字数（可能从句子中间开始），引文校验始终对照整本书原文，不受重叠影响。汇总阶段分块超过 24 个时均匀抽样送入 02（提示词 token 控制）。
- 全局画像自动更新在每次单书分析结束前串行执行；并发分析多本书时，最后一次更新包含当时已写入 `lastAnalyzedAt` 的全部书。未做重试队列。
- 示例数据（`POST /api/v1/demo/seed`）标记 `sample:true`：不参与真实分析注入、不参与 03 聚合、默认不参与例句检索（`includeSample=true` 才包含）。
- `autoUpdateCheck` 只有设置项与默认值，没有任何更新检查行为。
- 示例插件把 `.md` 的第一个 `#` 当作书名、`##` 当作章节；不渲染 Markdown 语法。
- 模型输出质量依赖上游；代码层只保证结构清洗、引文逐字校验与降级标注，不保证每次模型都会给出理想分析。

## 许可证

[PolyForm Noncommercial License 1.0.0](LICENSE)（非商业用途）。最终开源仓库：`github.com/Gen1us1337/DeepFin`（本里程碑只做本地 `git init` 与首个 commit，未添加远端、未推送）。
