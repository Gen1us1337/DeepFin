# 开发规范（docs/DEVELOPMENT.md）

本文件约束知鱼 DeepFin 仓库内的所有代码、测试、示例与文档改动。里程碑 1 的基线资料为：已确认方案确认单、`design/ui-prototype.html`（E 亮色 / F 暗色双主题）、`research/prompts/01~09*.md` 提示词草案。`design/` 与 `research/` 是只读资料，除资料作者外不要修改其内容。

## 1. 五条硬性规则

1. **改代码就同步改 structure 文档**：每个新建或修改的代码/配置/测试/脚本/示例文件，都要在 `structure/` 下所属类别目录新建或更新同名 `.md` 说明（见 [STRUCTURE_GUIDE.md](STRUCTURE_GUIDE.md)）；收尾时维护根目录 `structures.md` 总索引。文档要写清：职责、导出/类/函数/方法签名、调用方式、参数与返回、依赖、数据流、示例。
2. **密钥与用户数据不入库**：`.env.local`、`data/`、`tests/.tmp/`、`tests/smoke/last-smoke-result.json` 已被 `.gitignore` 忽略，**绝不** `git add -f`。密钥原文不得出现在任何代码、测试、日志、文档、提交信息、接口响应里；接口只回显“已配置/掩码”。用户数据只存本地 `data/`。
3. **模型通道固定**：文本推理只走官方 DeepSeek（OpenAI 兼容 `/chat/completions`，读取 `.env.local` 的 `LLM_*`，默认 `deepseek-flash`，增强模型 `deepseek-v4-pro` 仅预留）；画图只走硅基流动（`IMAGE_*`，`/images/generations`，`image_size`、`X-Enable-Watermark: 0`）；embedding 可配置（`EMBEDDING_*`，默认硅基流动 `BAAI/bge-m3`，用户可选 `custom` 或 `local` 本地关键词）。不要擅自增加或切换供应商；新增供应商属于产品决策，需先向 Chief / 用户确认。
4. **只在本机**：服务只监听 `127.0.0.1`；静态页与 API 做 Host/Origin 校验；不做遥测、外部分发、自动上传。
5. **交付前实际运行并自测**：自动化测试（`npm test`）+ 真实接口冒烟（`npm run smoke:real`，小成本）+ 启动冒烟；回报写清已验证项、未完成项、已知限制，不夸大。

## 2. 基线与产品决策

- 产品取舍、与已确认确认单冲突、需要用户决策的事项，先向 Chief 提问（`ask_back`），不要自行改需求。
- 口味分析提示词直接采用 `research/prompts/01`（分块抽取）、`02`（单书汇总）、`03`（全局画像），文本逐字保留在 `src/taste/prompts.js`；改动提示词需同步说明原因并更新测试。
- `design/README.md` 的 E 清透冷白（亮色）与 F 现代深色（暗色）设计 token 是前端基线；本里程碑占位页 `public/styles.css` 已按该 token 实现亮/暗与“跟随系统”。

## 3. 技术栈与代码约定

- **纯 Node.js 标准库后端 + 原生前端（无构建步骤）**。不引入 npm 依赖；`package.json` 不增加 `dependencies`。ESM（`"type": "module"`），Node ≥ 20（开发环境 v26.15.1）。
- 目录职责：`src/core`（通用基础）、`src/config`、`src/books`、`src/storage`、`src/plugins`、`src/models`、`src/retrieval`、`src/taste`、`src/api`、`src/app.js`；入口 `server.js`。
- 命名：文件名小驼峰或语义短名；类 `PascalCase`；函数/变量 `camelCase`；常量 `UPPER_SNAKE`。注释与面向用户的错误消息用简体中文，注释解释“为什么”而不是复述代码。
- 每个模块顶部有文件级 JSDoc；公开函数/方法写 `@param`/`@returns`（便于生成 structure 文档）。
- **统一错误**：业务代码只抛 `AppError(code, message, { status, details?, cause? })`（`src/core/errors.js`）；HTTP 层用 `sendError` 归一化为 `{ok:false,error:{code,message,details?}}`。新增/改名错误码必须同步 `ErrorCodes`、`docs/API.md` 错误码表与相关测试。
- **响应格式**：成功 `{ ok:true, data }`；失败 `{ ok:false, error }`。SSE 使用 `event:` + `data:`（JSON，含 `type/channel/ts` 与任务字段）。
- 外部输入一律校验（类型、长度、范围、枚举、路径）；不信任文件名与 ZIP 条目路径；不把上游错误原文直接透传（脱敏、截断后放 `details`）。
- 不要用 shell 的 `cat/head/tail/grep` 读项目文件，用编辑器的 read/grep/glob 工具；不要打印 `.env.local`。

## 4. 配置与密钥

- 三层合并：`src/config/defaults.js` ← `src/config/env.js` 的 `buildEnvLayer(env)` ← `data/settings.json`（API `PUT /api/v1/settings` 保存优先）。
- `SettingsStore.getPublic()` 是唯一面向客户端的视图：密钥字段置 `''`，附 `apiKeyConfigured/apiKeyMasked`（`apiToken` 为 `tokenConfigured/tokenMasked`）。**禁止**把 `getEffective()` 直接返回给客户端或写入日志。
- 更新密钥语义：省略字段或传 `"__KEEP__"` → 保留原值；`""` → 清空并在 saved 层显式覆盖 env；非空字符串 → 设置新值。
- `SettingsStore` 会调用 `logger.addSecret(...)` 把生效密钥登记到日志脱敏表；`createLogger` 输出前替换成 `***`。新模块打印上游信息时不要拼接请求头/密钥；复用 `sanitizeUpstreamText(text, { apiKey })`。
- `server.js` 用 `loadEnvFile()` 加载 `.env.local` 到 `process.env`（不覆盖已存在变量）；测试通过 `createApp({ env })` 注入假环境，不读真实 `.env.local`。

## 5. 模型通道细节

| 通道 | 适配器 | 默认配置 | 说明 |
|---|---|---|---|
| 文本 | `src/models/llm.js` `LLMAdapter` | `LLM_*` → `https://api.deepseek.com/v1`、`deepseek-flash`、`deepseek-v4-pro` | 非流式 `chat`、JSON `chatJson/json`、SSE 流式 `chatStream`、`testConnection`、`listModels`；`response_format=json_object`；对端不支持时自动去参数重试一次 |
| Embedding | `src/models/embedding.js` `EmbeddingAdapter` | `EMBEDDING_*` → 硅基流动 `BAAI/bge-m3` | `/embeddings` 批量（默认每批 32、单条最多 2000 字）、超时重试；`provider='local'` 时 `embed()` 抛 `EMBEDDING_NOT_CONFIGURED`（上层回退 BM25） |
| 画图 | `src/models/image.js` `ImageAdapter` | `IMAGE_*` → 硅基流动 `Tongyi-MAI/Z-Image-Turbo`，备用 `Kwai-Kolors/Kolors` | `/images/generations`，body `image_size`，请求头 `X-Enable-Watermark: 0`；url 下载或 b64_json 解码后保存 `data/images/`；主模型失败按条件用备用模型重试一次；`testConnection` 只列模型不发图（零成本） |

- 超时/重试/错误归一化集中在 `src/models/upstream.js`：`fetchText`、`withRetry`、`classifyHttpStatus`、`sanitizeUpstreamText`。可重试错误：`MODEL_RATE_LIMITED / MODEL_TIMEOUT / MODEL_NETWORK_ERROR / MODEL_UPSTREAM_ERROR`。
- 访问外网一律用 Node 全局 `fetch`（可注入 `fetchImpl` 供测试 mock）。**不要**用 `curl` / `Invoke-RestMethod` 访问外网（本机可能因 TLS/schannel 失败）；本地 API 调试可在 PowerShell 用 Node 脚本或浏览器。
- 真实 API 冒烟只通过 `npm run smoke:real`（小成本：约 3 次文本 + 3 次 embedding）；不要在单元测试里连真实外网。

## 6. 数据与持久化

- 所有用户数据在 `data/`（或 `DEEPFIN_DATA_DIR`）；布局见 [ARCHITECTURE.md](ARCHITECTURE.md) §5。`data/projects/` 当前只建目录。
- 写 JSON/文本一律用 `atomicWriteFile` / `writeJson`（同目录临时文件 → fsync → rename；Windows rename 重试）。测试环境可在加载 helpers 后关闭 fsync（`setFsyncEnabled(false)`），生产默认开启。
- 并发保护用 `KeyedLock`：`book:<id>`（书元数据/章节写）、`analyze:<bookId>`（发起分析）、`taste:rebuild`（全局重建任务创建）、`taste:examples`（例句库写）、`taste:global`（全局画像写）。新增写路径时先想清楚用哪个 key，避免嵌套死锁。
- ID：`newId(prefix)`（如 `b_…`、`t_…`、`ex_…`）；`BookStore._dir()` 校验 `^[a-zA-Z0-9_-]{3,80}$`，防路径注入。
- 损坏数据：`readJson` 抛 `DATA_CORRUPT`（HTTP 500）；设置文件、例句库、全局画像遇到损坏会备份为 `*.corrupt-<时间戳>` 后按空数据重建并打 warn；书籍目录损坏则跳过或报错。
- `sample:true` 是重要的隔离标记：示例书/示例档案/示例例句/示例全局画像不参与真实分析注入、03 聚合与默认例句检索；修改相关逻辑时保持该隔离。
- 任务状态在 `data/tasks/<taskId>.json`；服务重启时运行中的任务会被标记 `interrupted`。

## 7. 测试规范

- 使用 `node:test` + `node:assert/strict`；文件 `tests/*.test.mjs`；`npm test` 等价于 `node --test --test-concurrency=1`。
- 测试必须隔离：用 `tests/helpers.mjs` 的 `startTestApp()` 在 `tests/.tmp/` 下建临时数据目录，端口 `0`；结束 `await ctx.close()` 删除临时目录并关闭 mock 上游；不留僵尸进程。
- 上游调用全部用 `startMockUpstream(handler)`（本机 `127.0.0.1` 随机端口，OpenAI 兼容）；`createTasteMockHandler` 按提示词类型返回带真实引文的 01/02/03 JSON；`mockEmbeddingVector` 生成确定性向量。
- 新增/修改行为必须补测试，至少覆盖成功、边界与错误路径；安全相关（路径穿越、Host/Origin、Token、大小上限、ZIP 路径穿越）改动必须保留测试。
- 测试夹具（`makeEpubBuffer`、`SAMPLE_TXT`、`buildMultipart` 等）放在 helpers 或测试文件内；不要用真实密钥、真实用户数据或外网。
- 真实冒烟：`npm run smoke:real` 会写 `tests/smoke/last-smoke-result.json`（已忽略）；失败时退出码非 0，并在输出中给出脱敏后的错误码与信息。不要把它并入 `npm test`。
- 性能：测试磁盘较慢时不要依赖睡眠竞态；用轮询/`waitForTask`/`waitUntil`；EventSource 用 `readSse` 并在断言后关闭连接。

## 8. structure 文档同步流程

1. 新建文件 → 立即在 `structure/<类别>/<源文件名>.md` 写说明（dotfile 去掉前导点，如 `.gitignore` → `structure/root/gitignore.md`；代码文件保留扩展名，如 `src/core/http.js` → `structure/core/http.js.md`）。
2. 修改文件的导出、签名、行为、依赖、数据流 → 同步更新对应 md；删除/重命名/迁移文件 → 更新 md 与 `structures.md` 索引（不要留失效链接）。
3. 收尾：更新根目录 `structures.md`（类别、文件数、入口、本轮变更摘要、维护规则）。
4. 文档禁止写入：密钥、真实用户数据、个人绝对路径（如 `C:\Users\...`）、本机用户名；用仓库相对路径与 `data/…` 描述。
5. 三类文档分工：`README.md`（入门）、`docs/`（规范/架构/API/插件）、`structure/`（逐文件实现说明）。不要互相复制大段内容，用链接关联。

## 9. 安全清单

- 仅监听 `127.0.0.1`；`Host` 头只允许 `127.0.0.1 / localhost / [::1]`（可带端口），写请求 `Origin` 必须与 `Host` 同源。
- 可选 API Token：`apiToken.enabled` 后，除 `GET /api/v1/health` 外均需 `Authorization: Bearer <token>`；仅 GET 的 SSE 路径（`/events`、`/tasks/:id/events`）允许 `?token=`；比较用 `crypto.timingSafeEqual`。
- 静态文件：`resolveStaticPath` 拒绝 `..`、编码穿越、盘符、NUL；CSP 禁止内联脚本与样式（`script-src 'self'; style-src 'self'`），HTML 页面只能外链 JS/CSS，不要加内联 `onclick`/`style`。
- 请求体上限：JSON 由各路由显式传 `limit`；导入/上传按 `security.maxImportBytes` 与插件包上限限制；multipart 为内存解析（有总量上限）。
- 插件：`manifest.entry` 与 ZIP 条目路径必须相对、不得含 `..`/盘符/冒号；v1 插件为同进程 ESM 加载，**不是沙箱**，只安装可信插件；`permissions` 仅声明展示。
- 日志：不记录请求头、完整 prompt 或原文；上游错误经 `sanitizeUpstreamText` 截断并替换密钥。

## 10. Git 与许可证

- 只做本地仓库；**不要**添加远端、不要推送到 GitHub（除非用户或 Chief 明确指令）。最终开源仓库为 `github.com/Gen1us1337/DeepFin`。
- 提交前检查：`git status` 不含 `.env.local`、`data/`、`tests/.tmp/`、`tests/smoke/last-smoke-result.json`；`git diff --cached` 不含密钥样式字符串（如 `sk-…` 真实值）。
- `design/` 与 `research/` 为已有资料：只作为基线提交，不修改内容。
- 许可证：PolyForm Noncommercial 1.0.0（`LICENSE` 全文）；新文件头部无需重复许可证声明，但不得引入与许可证冲突的第三方代码/依赖。

## 11. 提交前检查清单

- [ ] `npm test` 全绿（55 个测试），无跳过/挂起。
- [ ] 需要时更新 `tests/` 与 `structure/`、`structures.md`、`docs/API.md`。
- [ ] 实际启动 `node server.js`（或 `npm start`），访问 `/` 与 `/api/v1/health`，确认监听地址为 `127.0.0.1` 并已关闭进程。
- [ ] 不打印、不提交任何密钥；`git status --ignored` 确认敏感路径被忽略。
- [ ] 回报中如实写明：已验证项与证据、真实 API 冒烟结果、未完成项、已知限制、需决策问题（如有）。

## 12. 里程碑 2 开发补充

### 12.1 新增模块与依赖顺序

- `src/creation/`：prompts → validate → context → personaStore/personaService → projectService → bibleService → outlineService → chapterService → consistencyService → chatService → characterService → autoWriteService（装配顺序见 app.js）。`src/update/updateChecker.js`、`src/storage/projectStore.js`、`src/api/routes.projects.js`、`src/api/routes.creation.js`。
- 提示词基线：`prompts.js` 逐字采用 `research/prompts/04~09` 的模板；JSON 类提示词必须带 `*_SCHEMA_HINT`（真实接口验证必需，照 M1 经验）；修改提示词时同步 `structure/creation/prompts.js.md` 与相关测试（`tests/creation.test.mjs` 的提示词用例）。
- 思考型模型 token 预算（重要）：`deepseek-flash` 的 `max_tokens` 同时覆盖 reasoning 与正文。JSON 任务（04/06/07/圣经更新）给 8192；05 用 `clamp(targetWords×3+2000, 4096, 8192)`；08 用 `×3+1500`（保底 4096）；回复/口吻 4096 起。调低前先跑真实冒烟（`npm.cmd run smoke:creative`），否则会出现 content 为空（`MODEL_BAD_RESPONSE`）或正文只写一半。
- **关闭工具型调用的思考**：仅靠加大预算不够（06 自检 8192 仍可能被长 reasoning 耗尽：约 60s 后 content 为空）。官方 `deepseek-flash` 接受请求体 `thinking: {type:'disabled'}`（探测确认 reasoning_tokens=0、延迟明显下降；`enable_thinking:false`/`reasoning_effort` 无效）。因此 `LLMAdapter.chat/chatJson` 新增可选 `thinking` 参数（默认不传=原行为；传 `false` 时附加该字段；上游 400 含 thinking 时自动去掉重试）。约定：**06 一致性自检、07 人物提取、故事圣经增量更新、对话纯回复、口吻包装等工具型/结构化调用传 `thinking: false`**（max_tokens 仍保留 4096~8192 余量）；**04 大纲、05 章节正文、08 续写/重写/扩写/润色保持思考**以保留创作质量。新增类似工具调用时照此选择；mock 上游忽略多出的 `thinking` 字段，既有测试不受影响。

### 12.2 锁 key 与并发约定（`KeyedLock` 不可重入）

| key | 保护范围 |
|---|---|
| `project:<projectId>` | ProjectStore 所有写文件（project/outline/story-bible/chapters/summary/messages/autowrite/versions/images） |
| `outline:<projectId>` | 大纲生成任务创建/活动任务检查 |
| `chapter:<projectId>:<chapterId>` | 单章生成/编辑/保存/恢复 |
| `characters:<projectId>` | 人物图鉴提取 |
| `bible:<projectId>` | 故事圣经 LLM 增量更新 |
| `autowrite:<projectId>` | 自动连写 start/pause/resume/cancel/getState 状态转换 |
| `personas` | 人设文件读写 |
| （沿用 M1）`taste:rebuild`、`analysis:<bookId>`、`books` 等 | 口味/书籍 |

规则：**不要在持有某 key 锁时再次调用会取同一 key 的方法**。`ChapterService._commit` 先 `mutateChapters` 再 `appendVersion`（顺序取锁）；`AutoWriteService` 持有 `autowrite:<id>` 锁时只用 `_buildState`（不调用 `getState`）；ProjectStore 的 mutator 内不要调用 `appendVersion`/`mutateProject` 等同样取 `project:<id>` 的方法。新增写路径时按此检查。

### 12.3 新增设置

- `imageModel.characterSize`（默认 `'1024x1536'`，正则 `^\d{2,5}x\d{2,5}$`）；`security.maxImageBytes`（默认 8MB，可配 1KB~50MB）。
- `creation.autoStoryBible` / `creation.autoConsistency`（默认 true；只控制**自动连写**中每章写后的自动步骤；手动章节生成不自动跑自检/圣经更新；手动 `POST story-bible/update` 不受此开关限制）。
- `personaReport {enabled:false, personaId:'default'}` / `personaChat {enabled:false, personaId:'default'}`（局部校验：enabled 布尔、personaId 1..64 非空字符串；与 `autoUpdateCheck` 一样属于常开设置节，不放进秘密字段）。
- 环境变量：`DEEPFIN_UPDATE_RELEASES_URL`（覆盖更新检查地址）、`DEEPFIN_DISABLE_UPDATE_CHECK=1`（关闭启动/定时调度；端点仍可用）。`tests/helpers.mjs` 的 `startTestApp` 默认注入 `DEEPFIN_DISABLE_UPDATE_CHECK:'1'`，避免测试访问外网；需要测启动自动检查的用例显式传 `'0'`。

### 12.4 测试与冒烟

- `npm.cmd test` 全量：**55（M1）+ 13（tests/creation.test.mjs）+ 11（tests/projects-api.test.mjs）= 79 个用例**（node:test，单并发）。`tests/helpers.mjs` 新增 `createCreativeMockHandler({state})`（同时处理创作 04~09/圣经更新/对话/口吻/画图 与口味 01~03 兜底；state 计数：outlineCalls/chapterCalls/editCalls/editOps/consistencyCalls/consistencyMode/personaCalls/characterExtractCalls/bibleUpdateCalls/chatReplyCalls/imageCalls/imageSizes/imageRejectSizes/imageFail 及 lastChapterPrompts/lastEditPrompts/lastPersonaPrompts）与 `countChatCalls`。
  - 注意：mock 的创作提示词识别依赖 system 特征串（如「你是一位小说策划」「你是一位小说写手」「你是一位小说审校」「你负责把一段 AI 回复」「创作对话助手」等）；改系统提示词首句时要同步 mock。
  - 慢速自动连写用例：在测试里给 mock 上游包一层，对「写手」提示词 `sleep(220)`，以稳定触发 pause / cancel（详见 `tests/projects-api.test.mjs`）。
- `node tests/creation.test.mjs` / `node tests/projects-api.test.mjs` 可单独跑；新增用例后更新 `structure/tests/*.md` 与 `structures.md` 计数。
- 真实冒烟：`npm.cmd run smoke:creative`（`node tests/smoke/real-creative.mjs`，不进 `npm test`）。固定约 7 次 DeepSeek（04/05/续写/润色/06/圣经更新/07 可选项）+ 1 张 Z-Image-Turbo（约 ¥0.1）+ 可选 embedding（免费）；结果写 `tests/smoke/last-creative-result.json`（gitignore）与 `tests/smoke/last-creative-image.<ext>`（gitignore）。失败时看结果文件 `steps[].error {code,message}`；`MODEL_BAD_RESPONSE` 空内容优先检查 max_tokens 是否被思考耗尽。
- 回归提示：M1 的旧用例与 mock 保持兼容（persona 开关默认关闭 → 不新增 LLM 调用；旧 pipeline mock 未覆盖口吻提示词时 wrap 捕获 400 降级为原文）。

### 12.5 structure 文档同步

- 新增 20 份：`structure/creation/*.js.md`（13）、`structure/update/updateChecker.js.md`、`structure/storage/projectStore.js.md`、`structure/api/routes.projects.js.md`、`structure/api/routes.creation.js.md`、`structure/tests/creation.test.mjs.md`、`structure/tests/projects-api.test.mjs.md`、`structure/tests/smoke-real-creative.md`；修改文件同步更新：`config/defaults.js.md`、`config/settings.js.md`、`core/errors.js.md`、`core/tasks.js.md`、`taste/analyzer.js.md`、`taste/globalTaste.js.md`、`app/app.js.md`、`api/routes.js.md`、`tests/helpers.mjs.md`、`root/gitignore.md`、`root/package.json.md`。`structures.md` 共 91 份索引。
- 映射：`src/creation/*.js` → `structure/creation/`；`src/update/*.js` → `structure/update/`（已写入 docs/STRUCTURE_GUIDE.md）。

### 12.6 提交前检查（里程碑 2 增补）

- [ ] `npm.cmd test` 全绿（79 个用例）。
- [ ] `node tests/smoke/real-creative.mjs` 通过（或如实记录失败原因与影响）；`last-creative-*` 仍在 gitignore。
- [ ] 真实启动 `node server.js`：`/api/v1/personas`、`/api/v1/projects`、`/api/v1/update/check` 可达；确认只监听 127.0.0.1，退出后无残留 node 进程。
- [ ] `git status` 不包含 `.env.local`、`data/`、`tests/.tmp/`、`tests/smoke/last-*`；不在任何文件里出现密钥原文（文档中只出现 <token> / <id> 占位）。
- [ ] `structure/` 新文件与 `structures.md` 索引已更新；不添加 git 远端、不推送。

---

## 13. 里程碑 3 开发补充（正式前端 + Electron 桌面）

### 13.1 前端约定

- `public/js` 为 **原生 ES Modules**，无构建、无框架、无第三方运行时依赖；不要引入 CDN/外链字体/外部图片/内联脚本/内联事件属性/`style="…"`（CSP 保持 `script-src 'self'; style-src 'self'`；动态宽度可用 `el.style.width`）。
- 新增/修改 UI 时**必须同步**：对应 `structure/public/js/...md`、`structure/public/styles.app.css.md`（如改样式）、`docs/FRONTEND.md`、`structures.md`，以及依赖 `data-*-action` 的 `tests/ui/real-ui.mjs`。
- 页面模块统一签名 `export async function renderX(container, ctx)`；离开页面用 `ctx.onCleanup(fn)` 清理 `EventSource`/定时器/监听；异步回调写 DOM 前用 `ctx.isActive()`；数据加载失败用 `errorText(err)` + 重试；所有来自 API 的文本拼进模板前 `esc()`。
- 写操作后：`store.invalidate(...)` + `ui.emit('books:changed'|'works:changed'|'plugins:changed')`（在 `document` 派发）；`app.js` 负责刷侧栏/相关列表。路由切换会关闭模态框；数据刷新重渲染保留模态框（`keepModal:true`）。
- 颜色只用 `styles.css` 的 E/F CSS 变量（`--bg/--surface/--line/--ink/--accent*` 等），不要写死亮/暗色值；新样式加到 `styles.app.css`（不要把页面样式塞回 `styles.css` 基线，基线可随时重新从原型抽取）。
- 统一 API 客户端 `api.js`：不要直接 `fetch('/api/v1/...')`（会漏 Token/401 事件/错误归一/SSE 回退）；用 `api.get/post/put/patch/del/upload`、`api.subscribeTask`、`api.cancelTask`、`api.withToken`（SSE/媒体 URL）、`api.mediaUrl`。
- API Token：存 `localStorage['deepfin.apiToken']`；设置页生成/重置成功后必须立刻 `api.setToken(newToken)`；「启用」需本机已保存令牌；公开设置不回显明文。**禁止**把 Token 写进日志/文档/截图内容。

### 13.2 Electron 约定

- 主进程 `electron/main.cjs`（CommonJS）；`package.json` `"main": "electron/main.cjs"`；`"type": "module"` 时 `.cjs` 仍为 CJS。
- 只允许在 `app ready` 前 `mkdirSync` + `app.setPath('userData', …)`；所有默认目录必须可写（便携版 exe 同目录、安装版 `%APPDATA%\DeepFin`、开发模式项目内 `.deepfin-userdata`）。新增目录逻辑时同步更新 `docs/DESKTOP.md` 表格、`structure/electron/main.cjs.md`、设置页关于文案。
- 打包白名单在 `package.json.build.files`：`electron/**`、`src/**`、`public/**`、`examples/market/**`、`package.json`；`asarUnpack` 解包 `src/**`、`public/**`、`examples/market/**`、`package.json`。**绝不要**加入 `.env.local`、`data/`、`tests/`、`design/`、`research/`、`structure/`、`docs/`。
- 安全边界不可放松：`contextIsolation:true`、`nodeIntegration:false`、`sandbox:true`、`webSecurity:true`；preload 只暴露只读标志；禁止 `window.open` 与外部导航（外链仅 http/https 交 `shell.openExternal`）；会话权限仅 `clipboard-sanitized-write`。
- 启动器/沙箱：旧内核（build<19041）由 `dist/知鱼 DeepFin.exe` 子进程设置 `ELECTRON_DISABLE_SANDBOX=1` + `--no-sandbox`；**不要**在应用代码里默认加 `--no-sandbox`（现代 Windows 保持沙箱）。宿主 `ELECTRON_RUN_AS_NODE=1` 需在 `start.bat`/`run-desktop.mjs`/`desktop-smoke.mjs` 清除。
- 修改 `electron/main.cjs` 或前端后必须重新 `npm.cmd run build:win`（或 `pack`/`launcher`）再跑 `npm.cmd run smoke:desktop`；打包产物和启动器在 `dist/`（gitignore）。
- 构建环境（本机）：首次 `npm install` 可能被代理卡住；清代理并设 `ELECTRON_MIRROR` / `ELECTRON_BUILDER_BINARIES_MIRROR`、`--registry=https://registry.npmmirror.com`。如 `node_modules/electron/dist` 不完整，按 `docs/DESKTOP.md §2` 排障。Electron 版本保持 `^33.4.11`（已验证可在本机 Windows Server 2019 启动；升级前先验证窗口/沙箱行为）。

### 13.3 测试与验证清单（里程碑 3 起）

```powershell
npm.cmd test               # 必须全绿（83 个用例；不进真实外网）
node tests/ui/real-ui.mjs  # 22 步真实浏览器 E2E + 16 张亮暗截图（~50s；不花真钱）
npm.cmd run build:win      # 仅在改了前端/electron/图标后需要
node tests/ui/desktop-smoke.mjs  # 6 步打包 exe 自测（~40s）
```

- 改了后端端点/任务取消/手动编辑逻辑 → 跑 `npm test`，并同步更新 `docs/API.md`、`structure/api/routes.js.md`、`structure/core/tasks.js.md` 等。
- 改了 UI 文案/结构/选择器 → 更新 `tests/ui/real-ui.mjs` 与截图；截图前等待 toast 消失（`#toastRoot .toast` 为空）避免遮挡。
- `docs/screenshots/` 入库（亮/暗 × 6 页 + 新建弹窗 + 作品占位 + 2 张 exe 实测）；`_fail.png`、`_desktop-fail.png`、`tests/smoke/last-ui-result.json`、`last-desktop-result.json` 不入库。
- 真实 API 冒烟（`smoke:real` / `smoke:creative`）会花钱：仅按需运行并如实记录调用次数/成本；UI/桌面自测全部走本机 mock 上游，禁止把 `.env.local` 密钥带入测试进程输出。
- 提交前：`git status` 不得出现 `.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`.deepfin-userdata/`、`.deepfin-runtime/`；不添加远端、不推送。
- 本轮（里程碑 3）结果：`npm test` 83/83，`smoke:ui` 22/22（50.0s，16 张截图），`smoke:desktop` 6/6（32.4s，2 张截图）；真实 API 调用 0 次。

---

## 14. 里程碑 4 开发补充（创作台 / 章节插图 / 导出增强 / EPUB 插图导入）

### 14.1 新增约定（改代码前先看）
- **插图标记**：`![图注](img:<imageId>){width=small|medium|large}` 独占行；图注 ≤120 字、去方括号/换行；`width` 仅 small/medium/large。参考书原图用 `asset:<assetId>`。服务端唯一清理入口 `normalizeContentWithImages`（白名单 `validImageIds` + `keepSchemes:['img']`）；**不要在别处手写正则处理标记**，统一 import `src/creation/contentMarkdown.js`。
- **字数口径**：`countContentWords`/`extractPlainText`（纯文本去空白字符数，插图与图注不计，中文按字）；新增任何统计/摘要/提示词必须用 `extractPlainText`，不得把 `img:`/`asset:` 标记或图注发给模型（`tests/studio.test.mjs` 有静态断言）。
- **图片库**：项目图片统一进 `images.json` + `images/`（`ProjectImageService`）；人物形象图通过 `registerCharacterImage` 登记；上传校验只接受 PNG/JPG/WEBP 魔数、≤ `security.maxImageBytes`；不要绕过服务直接写 `images.json`。章节保存/读取/版本/导出均应通过 `validIds` 校验。
- **导出不调 AI**：`exporter.js` 只做确定性字符串/ZIP 组装；`ProjectService.exportProject` 只读数据与图片 Buffer；新增导出格式时写成纯函数并补结构断言测试（mimetype 首条未压缩、XML 转义、缺失图退化、无图/无章节边界）。单章导出目前只允许 `format=txt`。
- **EPUB 导入图片**：只导光栅图；SVG、外链、data: 跳过并 warning；资产文件名由服务端生成（`aNNNN.ext`），读取必须走 `bookStore.readAsset` 白名单；前端渲染用 `renderBookChapterHtml`，不要直接 innerHTML 拼接后端正文。
- **数据文件**：新增 `data/projects/<id>/images.json`、`images/`；新增 `data/books/<id>/assets.json`、`assets/`；书籍 `meta` 增量字段 `imageCount/assetCount`。旧数据兼容由懒登记完成（不改写旧人物 JSON）。

### 14.2 测试与 mock
- `tests/studio.test.mjs`（4 用例，`npm test` 总 87）：纯函数、图片库+章节、导出四格式、含图 EPUB 导入。
- `tests/ui/real-ui.mjs`（29 步，约 80s，25 张截图）：mock 上游新增 `slowAuto`（对 05 系统提示「你是一位小说写手」延迟 650ms，用于在 UI 上真实点击暂停/继续/取消全自动连写）；`state.consistencyMode='needs'` 触发「需改」自检面板；图文编辑用 `build/icon.png` 作为上传图（避免 1×1 透明图看不见）。E2E 断言：插图不计字数、版本恢复、并行对比、导出响应头 `X-Export-Chapters=5`、EPUB 条目、书页原书插图 `naturalWidth>0`。
- 注意 `openModal` 返回 state 对象（不是 Promise）：带结果关闭用 `closeModal(result)`，并在 `onClose(result)` 中读取（章节生成弹窗即此模式）。E2E 里修改输入框用原生 value setter + `input` 事件（页面用事件委托读取 `dataset` + 值）。
- 章节目录接口不返回正文：UI 判断待写/已写完必须用摘要字段 `hasContent`（`work.js` 的 `autoBannerHtml` 已修正；此前用 `content` 导致「还有 5 章未写」误报）。
- 故事圣经草稿字段映射：`data-bible-kind="character"` → `draft.characters`（复数）；timeline/foreshadowing 同名。`save-bible`/`update-bible` 必须同时在 onClick 分派里接线。

### 14.3 交付/重新打包检查清单（里程碑 4 已执行）
1. `npm.cmd test` → 87/87 通过。
2. `node tests/ui/real-ui.mjs` → 29/29、约 80s、25 张截图；`tests/smoke/last-ui-result.json`；检查 `light/dark-studio-{chat,read,edit,character,export}.png`。
3. 清理代理与 `ELECTRON_RUN_AS_NODE`，带镜像变量 `npm.cmd run build:win`；记录 `dist/` 三个 exe 的路径/字节/时间。
4. `node tests/ui/desktop-smoke.mjs` → 7 步（新增桌面窗口内通过 UI 新建作品进入创作台；`docs/screenshots/desktop-exe-studio.png`）。
5. 文档：`docs/API.md §14`、`docs/ARCHITECTURE.md §18`、`docs/FRONTEND.md §9`、`docs/DESKTOP.md §8`、README（含使用须知）；`structure/` 新增 7 份 + 「里程碑 4 增补」20 份 + `structures.md` 更新。
6. 截图仅保留 25 张浏览器截图 + 3 张桌面截图（删除 `dark-work-placeholder.png` 等旧产物）；`git status` 核对 `.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`.deepfin-*`、`tests/smoke/last-*` 未入库；密钥扫描；本地 commit（不推远端）。

### 14.4 本轮结果（2026-12-27）
- `npm test` 87/87；`real-ui.mjs` 29/29（94.4s，25 张截图，JS/CSP/console.error 均为 0）；`desktop-smoke.mjs` 7/7（结果与耗时见 `docs/DESKTOP.md`）；真实 DeepSeek/硅基流动调用 **0 次**（本轮预算 0，全部 mock 上游）。
- 已知未完成：画图工坊（下一轮紧接着做；本轮的图片库字段 `style/prompt/model` 已预留）、真实 API 冒烟、NSIS 安装向导自动化安装验证、独立 epubcheck。

---

## 15. 里程碑 5 开发补充（画图工坊）

### 15.1 新增约定（改代码前先看）
- **画风预设只改服务端**：`ART_STYLE_PRESETS`（`src/creation/artService.js`，15 个：二次元 6 + 常见 9）；前端通过 `GET /api/v1/art/style-presets` 动态渲染，不要在 `art.js` 硬编码名称/prompt。新增预设后补 `tests/art.test.mjs` 与 `tests/ui/real-ui.mjs` 的 chips 数量（当前 15）。
- **用户画风提示词优先级**：`buildArtPrompt` 顺序固定为 场景描述 → 用户自定义画风词 → 预设画风 → 人物设定 → 画质/禁文字；不要调换。前端点预设会把预设 prompt 填入同一输入框，服务端 `splitCustomStyle` 会把与预设重复的前缀剔除，只把追加部分记为 `stylePrompt`（记录/展示/默认画风都存自定义部分）；用户整段改写时视为纯自定义词，同时仍附预设 prompt。
- **默认画风语义**：`project.artStyle` 由 `PUT /projects/:id/art-style` 维护（新建初始 `null`；`PATCH /projects/:id` 白名单不含 artStyle）。`ArtService._styleFields`：请求**未带** `stylePreset` 与 `stylePrompt` 两个键才自动套默认；带任一键（含 null/''）按显式值、不回退默认。前端选中作品时把「预设 prompt + 自定义追加」预填到 `#artStylePrompt`，所以用户生成前能看到/改。
- **场景描述**：`SCENE_DESCRIPTION_SYSTEM/buildSceneDescriptionMessages` 在 `prompts.js`；`generateSceneDescription` 先做全部资源/参数校验（404/400）再调用 LLM（`thinking:false`，700 tokens，重试 1），输出经 `sanitizeSceneDescription`（去围栏/前缀/引号、截断 500、<10 字 → 502 `MODEL_BAD_RESPONSE`）；自由创作 `freeform:true` 必填 `hint`（用户当前描述）且不得带 `characterId`；不写盘。
- **出图安全/失败原子性**：先校验（`IMAGE_MODEL_NOT_CONFIGURED` 在参数校验后）→ 调 ImageAdapter → 读临时图 Buffer → `readImageDimensions` → `registerGenerated` 写文件+索引 → 仅 `asPortrait` 时再调 `characterService._appendImage(..., {skipLibrary:true})`。失败不改人物、不加图；图片文件名只用服务端生成 `art_<ts>_<rand>.<ext>`；`registerGenerated` 校验文件名白名单。
- **宽高解析**：`projectImages.readImageDimensions(buffer, mime)` 只读图片头（PNG IHDR / JPEG SOF / WEBP VP8·VP8L·VP8X / GIF）；生成图、上传图、人物图（含旧接口）都写 `width/height`；M4 旧记录/懒登记仍为 null；测试中 mock 图用 `build/icon.png`（256×256，3421 字节），因此生成图宽高固定 256×256。
- **插入章节**：`ArtService.insertIntoChapter` 文末追加 `![说明](img:<id>){width=medium}`（`caption` > 图片 caption > 情节描述，`sanitizeImageCaption` ≤120），调用 `chapterService.saveManual` 生成版本（`action:'save'`，`status` 变 draft，字数不含插图）；路由层 `assertNoActiveTask`。章节编辑/导出/读取继续走 M4 的标记清理与纯文本口径，无需特殊处理。
- **人物图鉴新流程**：`pages/work.js` 的 `openCharacterModal` 使用 `POST scene-description {characterId, hint?}` + `POST images/generate {characterId, asPortrait:true, sceneDescription, stylePreset, stylePrompt, aspect:'portrait'}`；描述为空时点「生成形象图」会先自动写一段；上传本地图仍走旧 `characters/:cid/image/upload`；旧 `characters/:cid/image/generate` 接口保留（M2 测试覆盖）。
- **前端工坊**：`pages/art.js` 每次 `render()` 整页重绘（状态保留在闭包；输入事件只更新状态、不重绘，避免抢焦点）；`shot(name,{keepScroll:true})` 用于图库滚动截图；工坊当前作品存 `localStorage['deepfin.art.project']`，`#/art?project=<id>` 优先。模型是否配置来自 `GET /settings` 的 `textModel.apiKeyConfigured/imageModel.apiKeyConfigured`；后端错误码 `MODEL_NOT_CONFIGURED`/`IMAGE_MODEL_NOT_CONFIGURED` 触发引导链接并把对应 `models` 置 false。
- **mock 测试约定**：`tests/helpers.mjs` 的 `createCreativeMockHandler` 场景描述分支以 `sys.includes('你是一位小说插画分镜策划')` 识别（改提示词首句需同步）；state 新增 `sceneCalls/lastScenePrompts/lastImagePrompts`；`MOCK_PNG_B64` 读 `build/icon.png`（可见图）；为 1 张真实图时 ImageAdapter 可能产生 2 次 fetch（生成 + URL 下载），不要误判为重试。

### 15.2 测试/自测清单（里程碑 5 已执行）
1. `node --test tests/art.test.mjs` → 4/4；`npm.cmd test` → **91/91**（87 + 4；`projects-api.test.mjs` 修正 mock 生图字节断言）。
2. `node tests/ui/real-ui.mjs` → **33/33**（约 120s；33 张截图；JS/CSP/console.error 均 0）；新增 4 步画图工坊 + 8 张 `{light,dark}-art-*` 截图；结果 `tests/smoke/last-ui-result.json`。
3. 真实冒烟 `node tests/smoke/real-art.mjs` → 最终 4/4、exit 0（deepseek-flash 1 次 1501ms/224 字；Z-Image-Turbo 1 张 1024×1536、1,626,231 字节、约 16s；真实消耗因脚本两次断言错误重跑合计 3 文本 + 3 图 ≈ ¥0.3；结果 JSON 的 `image` 字段当时漏写已修复，详见 `structure/tests/smoke-real-art.md`）。
4. `npm.cmd run build:win`（清 `ELECTRON_RUN_AS_NODE` 与代理、带镜像变量）→ 记录 exe 字节/时间（`docs/DESKTOP.md §9`）；`node tests/ui/desktop-smoke.mjs` → **8/8**（新增进入画图工坊；`desktop-exe-art.png`）。
5. 文档：`docs/API.md §15`、`docs/ARCHITECTURE.md §19`、`docs/FRONTEND.md §10`、`docs/DEVELOPMENT.md §15`、`docs/DESKTOP.md §9`、README（画图工坊功能/使用说明与注意事项/真实冒烟如实记录/新测试数字/截图/目录）；structure 新增 4 份 + 15 份既有文档“里程碑 5 增补”（含 smoke-real-creative 备注跳过）+ `structures.md`（128 份）。
6. 截图：浏览器 33 张（25 + 8 art）+ 桌面 4 张（library/settings/studio/art）= **37 张**；仅保留最终截图，清理 `_fail.png`/`_desktop-fail.png`。提交前 `git status` 检查 `.env.local`、`data/`、`dist/`、`node_modules/`、`tests/.tmp/`、`.deepfin-*`、`tests/smoke/last-*`（含 `last-art-image.png`/`last-art-result.json`）未入库；密钥扫描通过；本地 commit（不推远端）。

### 15.3 已知未完成 / 后续注意
- 真实冒烟超出单次预算（3 张图 ≈ ¥0.3，脚本断言错误所致）；后续改 `real-art.mjs` 后先做语法/字段核对再运行。
- 画图工坊仅文生图；没有图生图/参考图/局部重绘/自定义负面词；场景描述长度不硬截断；图库筛选在前端无分页；插入固定章末+medium；旧 M4 图片记录宽高仍 null。
- 桌面冒烟在无模型 Key 的干净环境验证画图工坊入口/预设/人物空态/自由创作输入与未配置引导；真实出图在浏览器 mock E2E 与真实冒烟中验证。

---

## 16. 里程碑 6 / v0.1.0 收尾开发补充

### 16.1 收尾修补
- **旧图片宽高懒回填**：`ProjectImageService._backfillDimensions`（`list()`/`get()` 在 `_syncCharacterImages` 后调用）对 `width/height` 为 null 的旧记录读文件头（`readImageDimensions`）并写回 `images.json`；缺失/损坏文件保持 null 不报错。`tests/art.test.mjs` 第 4 用例新增两条旧记录（有文件/缺文件）断言；`tests/art.test.mjs.md` / `creation/projectImages.js.md` 已追加“里程碑 6 增补”。
- **`tests/smoke/real-art.mjs` 修复后重跑**：补上图片步骤返回 `data: imageInfo`，`source` 断言按 `asPortrait` 期望 `'character'`；Image fetch 计数说明改为“1 张图 = 1 次生成 + 可能 1 次 url 下载”（不是重试）。重跑 4/4、22.4s，`last-art-result.json` 的 `image` 块完整。
- **清理**：删除 `docs/screenshots` 下 `_fail.png`/`_desktop-fail.png` 等失败产物；测试后手动清理 `dist\data`、`dist\.deepfin-runtime` 与 NSIS 临时目录；`tests/.tmp`（含 EPUBCheck、真实冒烟临时文件）保持 gitignore 不入库。

### 16.2 真实冒烟脚本与真实消耗（2026-12-27）
- `tests/smoke/real-release.mjs`（新增，`npm run smoke:release`）：真实链路 12 步（导入 TXT → 分析 → 我的口味 → 新建原创作品 2 章×700 字 → 大纲 → 确认 → 写第 1 章 → 场景描述 → 1 张 Z-Image-Turbo（asPortrait）→ 插章 → 单章/全书 TXT + EPUB → 核对）。**第一次运行即 12/12 通过、82.9s、exit 0**；LLM fetch=6（分析 3 + 大纲 1 + 第 1 章 1 + 场景描述 1）、Embedding fetch=2（批量向量 1 + 查询向量 1；bge-m3 免费）、Image fetch=2（1 次生成 + 1 次 URL 下载；实际 1 张图 1024×1536 PNG 1,637,694 字节，约 9.8s，无备用/无尺寸重试）；EPUB 1,646,118 字节 / 8 条目，sha256 `89a7d12a589a6bfd3856e51b0f5f43f3e0cc012f687e90b737b592abc4739e06`；导出零模型调用。结果 `tests/smoke/last-release-result.json`（含 exports/image/verify）。
- `tests/smoke/real-art.mjs` 重跑：4/4、22.4s；LLM=1、Image fetch=2（1 张图：1024×1536 PNG 1,712,339 字节 / 1672.2KB，约 19.2s）。
- **M6 真实花费合计**：7 次短/中文本（deepseek-flash）+ 2 张 Z-Image-Turbo + 2 次免费 embedding ≈ **¥0.3–0.5（≤ ¥1）**；M5 时的 3 文本 + 3 图约 ¥0.3 另计。`smoke:real` / `smoke:creative` 未重跑（控制成本）；脚本保留，静态兼容检查：`characterService.generateImage` 兼容接口未改语义且 `projects-api.test.mjs` mock 覆盖。

### 16.3 EPUBCheck 5.4.0 独立校验（通过）
- Java 27 可用；官方 GitHub Release zip 下载三次 60s 超时 → 改用 Maven Central 的 `org.w3c:epubcheck:5.4.0` jar + 递归解析 pom 下载依赖到 `tests/.tmp/epubcheck-lib`（icu4j 77.1 14.6MB 首下超时后单独补下；twelvemonkeys imageio-jpeg/core/metadata/common-lang/io/image 3.12.0 以解决 `JPEGImageReaderSpi`/`Validate` 缺失）。说明：这是为本次一次性校验临时拼装的 classpath，未引入项目依赖/运行时依赖，`.gitignore` 的 tests/.tmp 不入库。
- 校验对象：`tests/.tmp/release-export.epub`（真实链路导出，1 章 + 1 图，1,646,118 字节）。
- 命令：`java -cp "tests/.tmp/epubcheck-5.4.0.jar;tests/.tmp/epubcheck-lib/*" com.adobe.epubcheck.tool.Checker tests/.tmp/release-export.epub` → **exit 0**；输出：`Validating using EPUB version 3.3 rules. / No errors or warnings detected. / Messages: 0 fatals / 0 errors / 0 warnings / 0 infos / EPUBCheck completed`（`tests/.tmp/epubcheck-out.txt`）。
- 结论：EPUB 导出纯 Node 标准库打包器对真实样本通过独立校验；不外推为所有边界（复杂 CSS/字体/EPUB2）都通过；项目仍不引入运行时 epubcheck。

### 16.4 NSIS 安装包静默安装/卸载冒烟（尝试 3 次，未验证）
- 最终 `dist/DeepFin-Setup-0.1.0.exe`：`/S /D=E:\DeepFinNsisTest`、`/S /D=E:\DeepFinNsisTest2`、仅 `/S`（默认目录）三次均 **exit 0**（约 16s），但安装目录未创建、`%LOCALAPPDATA%\Programs` 无 DeepFin/知鱼、`%APPDATA%\DeepFin` 仅旧 `write-test.txt`、HKCU Uninstall 无条目、开始菜单/桌面无快捷方式；`E:\DeepFinNsisTest*` 不存在，无残留。判断为当前受限环境/静默安装模式下安装未实际落盘（原因未进一步定位）。**因此安装版未验证**；便携版 + 启动器已实测通过并作为推荐分发方式。详见 `docs/DESKTOP.md §10.3`。

### 16.5 最终验证与打包（2026-12-27）
- `npm test` → **91/91**（约 60s，mock）；`node tests/ui/real-ui.mjs` → **33/33**（109.0s，33 张截图，JS/CSP/console.error 均为 0）；`node tests/ui/desktop-smoke.mjs`（最终 exe）→ **8/8**（37.7s，4 张桌面截图）；`smoke:release` 12/12；`smoke:art` 4/4。
- 最终打包：`npm.cmd run build:win`（安装包 17:12:26、便携版 17:17:51、启动器 17:17:54）。产物与 SHA256 见 `docs/DESKTOP.md §10.1`、`docs/RELEASE_NOTES_v0.1.0.md`、README 快速开始表。
- 全历史密钥/数据检查：`.env.local` 的 5 个 key 值 × 6 个提交 `git grep -F -l` → **0 命中**；`git ls-files` 475 个文件，禁用路径（`.env.local`/`data/`/`dist/`/`node_modules/`/`tests/.tmp/`/`.deepfin-*`/`tests/smoke/last-*`/`docs/screenshots/_*`/`release/`）**0 个**；历史 478 个不同路径中禁用路径 **0 个**；HEAD 跟踪最大文件 `design/_tools/candidates/A_zimage_2048_native.png` 2.41 MB，无 >50MB 文件/历史 blob；`.git` 约 77.5 MB；`design/`、`research/` 自 M4 起无改动。工作区根目录无 `_fail`/`.deepfin*`/`.tmp` 残留。
- 文档：README 终稿（中英简介、v0.1.0 状态、Release 附件与数据目录、功能特性、使用须知 9 节、FAQ 10 问、开发与测试、目录结构、文档/致谢/许可证）；`CHANGELOG.md`；`docs/RELEASE_NOTES_v0.1.0.md`（下载表+SHA256+验证摘要+已知限制）；`docs/API.md §15.9`；`docs/ARCHITECTURE.md §20`（见下）；`docs/FRONTEND.md` M6 备注；`docs/DESKTOP.md §10`；`structures.md` 129 份 + 本轮摘要；本地链接检查（README/CHANGELOG/structures/docs）实际文件链接 0 缺失（5 条代码示例行内标记误报，非文件链接）。

### 16.6 遗留 minor 限制（发布说明同步）
- NSIS 安装版未验证（见 16.4）；未签名；便携首次解压 30–40s；旧内核需启动器。
- `smoke:real` / `smoke:creative` 未重跑；EPUBCheck 仅覆盖 1 章 + 1 图真实样本；画图工坊仅文生图；单章导出仅 TXT；MD 单文件不内嵌图片；旧图片宽高在读取时回填（缺失文件保持 null）。
- 真实图片/结果与 EPUBCheck 依赖、导出 EPUB 均在 `tests/.tmp` 或 `tests/smoke/last-*`，均不入库；如需复核 EPUBCheck 需重新下载依赖（Maven Central 路径已记录于 16.3）。


---

## 17. v0.2.0 阶段 1 开发补充（模型通道 / 按任务分配 / 思考强度 / 主题 / 圆角窗口）

### 17.1 本轮范围与不在范围

- 本轮完成 W18 阶段 1：多提供商通道、按任务模型分配（含 `keywords.suggest` 预留）、思考强度（官方 DeepSeek 真实探测）、临时 override（创作台/画图工坊/人物生图/单书分析）、主题自动保存 + 跟随系统、Electron 无边框圆角窗口 + 自绘标题栏、设置页收纳。
- **不在本轮**：关键词检索与逐章分析改造（后续阶段）；**未重新打包 exe**（最终阶段统一打包发布）；未重跑真实 API 冒烟（新增探测共 10 次极小请求，见 17.2；总费用可忽略）。

### 17.2 官方 DeepSeek 思考强度探测（2026-12-27/31，共 10 次极小请求）

- 目的：确认 `deepseek-flash` 官方接口的思考强度参数；使用 `.env.local` 官方配置，全部只输出脱敏摘要（无密钥、无正文全文）。
- 结果：baseline 200（reasoning_tokens 13）；`thinking:{type:"disabled"}` 200（0 reasoning，308ms）；`reasoning_effort` 取 `low/high/max` 均 200 且 reasoning 存在；`none` 200 且 0 reasoning；`off`/`bogus` 422（错误列出合法值 `none, minimal, low, medium, high, xhigh, ultra, max`）；同一算术题 `none` 0 reasoning / `high` 78 reasoning_tokens。
- 落地方案：DeepSeek 官方 `off→reasoning_effort:"none"`、`low/high/max` 原样；`auto` 不传；其他 provider 按 `docs/MODELS.md §3.2` 方言映射；上游不支持时剥离重试一次。探测脚本在 gitignore 的 `tests/.tmp/probe-thinking*.mjs`。
- 详细表格与结论：`docs/MODELS.md §3`。

### 17.3 运行本机 Electron 开发窗口的注意事项

- 本机为 Windows Server 2019 build 17763；直接启动 `node_modules/electron/dist/electron.exe .` 会在创建窗口前崩溃（`0x80000003`），**必须带 CLI 开关 `--no-sandbox --disable-gpu`**（与 main 里旧内核 `no-sandbox` 开关互补）。`tests/ui/desktop-dev.mjs` 已内置这些开关（仅 win32）。
- 需清除宿主环境变量 `ELECTRON_RUN_AS_NODE`；数据目录/端口用 `DEEPFIN_DATA_DIR`、`DEEPFIN_USER_DATA_DIR`、`PORT` 隔离到临时目录/随机端口。
- 开发模式 `main.cjs` 继续读取项目 `.env.local`（仅用于设置页显示掩码；本轮测试不发起任何模型调用）；不打印密钥。旧内核下启动后端到窗口可见约 5–8 秒（首次）。
- 本轮新增脚本：`node tests/ui/desktop-dev.mjs`（建议在 `npm test` 与 `real-ui` 之后运行）。
- 本轮真实 API 调用：仅 10 次极小 DeepSeek 探测请求（含 2 次 422 无效参数、2 次小算术题），未调用画图/embedding 真实接口。

### 17.4 自动化测试

- 新增 `tests/model-channels.test.mjs`（5 个 test）：
  1. 旧字段→通道迁移（合并同 Key 媒体通道、保留文本/画图/embedding 模型与 Key、公开掩码、默认任务自动、image.generate 保留旧备用模型、能力推断）。
  2. 通道 CRUD + Key `__KEEP__`/省略/空串/新值 + 重启持久化 + 任务能力强校验（文本/生图/向量/备用/非文本思考）+ 删除被引用通道拒绝 + 主题系统读写。
  3. LLM 任务路由（15 任务中的代表：outline/chapter.write/chapter.revise/consistency/art.scene/persona.wrap/chat.reply/bible.update/characters.extract）+ 思考映射（DeepSeek/OpenAI/OpenRouter/custom 剥离重试）+ override 生效不落盘 + 错误码 + 旧 `thinking:false` 兼容。
  4. Image/Embedding 任务路由、备用生图、临时 override 通道切换、能力不匹配错误。
  5. API：model-catalog、channels/test、channels/fetch-models、草稿通道 `__KEEP__`/缺 Key、主题读写。
- 既有测试全部回归通过（共 **96** 个 test：原 91 + 新 5）。
- 浏览器 `tests/ui/real-ui.mjs` **33/33**（见 docs/FRONTEND.md §11.5），开发 Electron `tests/ui/desktop-dev.mjs` **7/7**。
- `tests/ui/desktop-smoke.mjs` 依赖最终打包 exe，本轮未重跑（旧 exe 仍是 v0.1.0 构建，不含本轮功能；最终阶段打包后需更新并重跑该脚本，尤其 `#apiBox input[type="password"]` 计数将因新通道弹窗/新 UI 改变）。

### 17.5 构建/版本

- `package.json` `version: 0.2.0`；未重新打包 `dist/`。
- `README.md` / `CHANGELOG.md` 标注 v0.2.0 进行中（最终打包与发布由后续阶段完成）。

---

## 18. v0.2.0 阶段 2 开发补充（逐章分析 / 文笔增强 / S5 / 测试）

### 18.1 常用命令

- `npm.cmd test`：`node --test --test-concurrency=1`（113 个用例；新增 `tests/chapter-analysis-v2.test.mjs` 13 个、`tests/style-enhance.test.mjs` 4 个；旧用例显式传 `mode:'whole'` 以保留整本流程回归）。
- `node tests/ui/real-ui.mjs`（`npm run smoke:ui`）：无头 Edge + mock 上游浏览器 E2E；新增/改写单书页 6 个步骤、设置页「分析与文笔」、创作台章节视图 S4/S5，以及 4 张新截图。
- `npm run smoke:chapter`（`node tests/smoke/real-chapter-analysis.mjs`）：真实 DeepSeek 逐章分析小成本冒烟（≤12 次文本调用硬上限；正常 6 次 + 重试）。2027-01-01 实测 7/7 通过：文本调用 7 次（含 1 次分析级重试）、embedding 2 次，累计输入 15,208 / 输出 24,532 tokens；结果写入 `tests/smoke/last-chapter-analysis-result.json`（gitignore）。
- 旧 `npm run smoke:real` / `smoke:release` 的整本流程保持 `mode:'whole'` 不变。

### 18.2 mock 上游扩展（`tests/helpers.mjs`）

- `createTasteMockHandler`（也被 `createCreativeMockHandler` 兜底复用）新增按系统提示词识别：
  - `你是一位严谨的小说逐章分析师`：解析 `=== 章节 index=N | … ===` 块，按章返回 `{chapters:[{index, summary, sceneType, plotPoints, characters, plotTypes, style, structure, cautions, quotes[{text,tag}], anchor}]}`，引文取该章真实句子。state：`chapterCalls / lastChapterPrompts / chapterInflight / chapterMaxInflight / chapterDelayMs`（延迟，取消与并发测试用）、`chapterFailCounts{index:n}`（前 n 次返回 500）、`chapterInvalidCounts{index:n}`（前 n 次返回 1 条无效引文 → 降级/重试）。
  - `逐章分析记录` + `小说口味分析师`：解析 user 中「逐章分析记录（JSON 数组）：」到「请汇总成单书口味报告」之间 JSON，返回含 `style_scores`（10 维、第 3 维 weight 1.5）与 `pov_styles`（林晚/第三人称限知，引文取记录中有效原句）的完整档案。state：`chapterReduceCalls / lastChapterReducePrompts / chapterReduceFailCount`。
  - `文风审校`（style.fit）：返回 `{score:76, subScores, reasons}`（`state.styleFitScore` 可改；`state.styleFitFail` 返回 500）。state：`styleFitCalls / lastStyleFitPrompts`。
- Embedding mock 响应新增 `usage.prompt_tokens = inputs.length*8`，用于断言 `usage.embeddingTokens`。

### 18.3 测试用例覆盖（`tests/chapter-analysis-v2.test.mjs`）

1. `buildChapterUnits`（合并、maxBatchChars、关闭、onlyIndexes、空章）；`chapterProgress`。
2. S1 指标确定性/对话占比/句长/人称/标点/钩子/汇总；S4 词表 50–100 条 + 长词优先非重叠 + 规范化；S3 枚举归一/推断；S5 `localStyleFit`；逐章提示词（章节块、逐章总评结构、硬指标摘要）。
3. E2E：默认逐章（3 短章合并 1 次调用 + 自动总评）→ profile（S1/S2/S6/S3、逐字引文、报告区块、lastRun/usage/lastActivity）→ 单章重分析（reduce 不增、stale=true、旧档案保留）→ 立即总评（calls=1、stale=false、autoSummarized=false）→ 再次 analyze 409。
4. 只分析 1 章不自动总评 → 立即总评 basedOn=1/3 → 批量 indexes:[1] → stale → 继续分析只补 1 章并自动总评 → reset 清空重做 → 非法参数/越界/批量校验。
5. 逐字校验降级只影响该章（2 次尝试、保留 2/3 引文）→ 上游 500 两次后成功（usage.retries）→ 降级档案 → 单章重试恢复非降级。
6. 并发（maxInflight=2、≤concurrency）、取消保留 1~5 章检查点（status pending、lastRun cancelled、pending+done=6）、继续只补未完成、重启（新 app 同 dataDir）后检查点仍在且只补未完成、最终 basedOn=6。
7. 总评阶段取消：章节检查点保留、无半成品档案、立即总评可重跑。
8. TaskManager 进度写盘节流（内存/事件即时；同阶段 60s 间隔内只落盘一次；阶段变化立即；flush 落盘；完成即写）。

### 18.4 `tests/style-enhance.test.mjs`

- 单元：`retrieveExamples` 同场景优先/补齐不重复/无场景单次/空查询；`formatExamplesForPrompt` 场景前缀；`buildPovStylesContext` 仅匹配 name 时注入。
- E2E S5/S4：默认关闭；开启后润色自动评估（`style.fit` 1 次、score=round((local+76)/2)、baseline=book、写入 `chapter.styleFit`、提示词含目标/正文）；润色提示含「【避免套路词 / AI 腔】」与命中词；关闭后润色不调用且清空旧评分；手动 `POST /style-fit`（LLM 失败仍返回本地分与 `llmError`）；空正文 400；未知字段 400。
- E2E S3/S6：写作上下文按「对话」推断场景 → 提示词含「（对话·」且 `meta.examplesSceneTypeMatched ≥2`；大纲含「林晚」注入其口吻（描述+例句）且 `meta.povStylesInjected=true`；仅引用全局画像的项目不注入；无对应场景例句（打斗）时回退通用（matched=0、仍注入例句）。

### 18.5 调试要点

- 逐章批次/取消/重启相关测试使用 `state.chapterDelayMs` 控制速度；`reset` 后等待任务进度进入 `extracting` 且 `progress >= 6` 再取消（避免读到 reset 前旧列表）。
- 服务重启续跑测试用 `startTestApp({ dataDir })` 共享临时目录，关闭前先等 `lastRun.status === 'cancelled'`。
- 进度节流用 fake hub（`{publish}`）记录事件，不需要真实 SSE。

---

## 19. v0.2.0 阶段 3：关键词找情节测试与验证

### 19.1 自动化（`tests/keywords.test.mjs`，10 个用例）
- 纯函数：归一化/英文词边界/中文子串/非重叠；多关键词权重、标题命中、覆盖度、邻近度、去重；全角/大小写、单字低区分度 warning；排除词/`minDistinct`/`limit`/`hasMore`/全部被排除 warning；`parseKeywordSearchBody` 各类非法输入；272 章 / 111.5 万字 / 4 词性能（实测约 0.4s，断言 <4000ms）；`sanitizeKeywordSuggestions` 清洗与上限。
- API（真实 `startTestApp` + 本地 mock 上游）：**本地检索**在未配置模型/未分析的书上 200、确定性、排除词/简写、404/400、0 次 mock 请求；**AI 关键词建议**在 mock 下验证任务 `keywords.suggest` 的模型/思考强度（PUT `taskModels` 为 `deepseek-v4-pro` + `thinking:'low'` → 请求体 `model`/`reasoning_effort:'low'`/`response_format`）、提示词带书名/意图、usage、候选清洗/警告、全脏 502、未配置模型 400 且本地检索仍可用。
- mock 状态：`state.tasteState.keywordSuggestCalls / lastKeywordSuggestPrompts / keywordSuggestFail / keywordSuggestKeywords / keywordSuggestBadJson`。
- 全量 `npm.cmd test`：**123/123 通过**（新增 10 个）。

### 19.2 浏览器 E2E（`tests/ui/real-ui.mjs`）
- 新增「关键词找情节」步骤（位于单章重建/立即总评之后、原书试读之前）：空关键词提示 → AI 面板（mock 10 个候选、提示词/书名断言）→ 取消全选/只选 1 个并编辑为「林晚」权重 3 → 加入（不覆盖已有）→ 手动回车/按钮添加「信」「旧钟」并改权重 → 高级选项（排除「回信」、至少命中 2）→ 检索 2 行（第 3 章被过滤、高亮、相对分降序）→ 直接删除第 2 章记录模拟部分未分析 → 清空排除词/阈值 1 再检索 3 行且第 2 章 pending → 全选 3 章、默认跳过已分析 → 将分析 1 章 → `slowAnalyze`（900ms）下看到 `.kw-batch-run` 进度/取消 → `.kw-done-callout` 成功 1 章且不自动总评 → `chapterCalls +1`/`chapterReduceCalls` 不变/`profileStale=true` → 点「立即总评」→ `profileStale=false`/reduce +1/`autoSummarized=false` → 章节 tab 总评最新。
- 截图循环新增 `{theme}-book-keywords.png`（关键词「林晚，旧钟」检索后首屏）；每轮 21 张 + 首次导入 1 张 = **43 张浏览器截图**。
- 最终一轮：**38/38 步**、172.9s、截图 43 张、JS 异常 0 / console.error 0 / CSP 违规 0。
- 调试注意：结果列表默认只显示前 50；测试/手工要看到第 2 页需点 `kw-expand-results`；有排除词时可见最高分可能不是 100（`maxRaw` 按全书章），不要断言 100；跳过后目标数量变化需等 `kwStatuses` 刷新（检索完成/任务完成后）。

### 19.3 真实 API 冒烟（`npm run smoke:keywords`）
- 脚本 `tests/smoke/real-keywords-suggest.mjs`：临时目录真实 `createApp`，只读 `.env.local` 不打印密钥；导入示例书（不分析）→ 本地检索（排除词/minDistinct/权重）→ 真实 1 次 `deepseek-flash` `keywords.suggest` → 用候选词本地检索；硬上限 2 次文本调用；结果脱敏写 `tests/smoke/last-keywords-result.json`（gitignore）。
- 结果：**4/4 步**，约 6.0s；文本调用 **1/2 次**（输入 640 / 输出 425 tokens）；本地检索 28.6ms、排除词过滤 1 章、命中 2 章（最高相对分 93）；AI 建议 12 个候选（邮局/重逢/克制/当众/僵住/对峙/沉默/低头/客套/生疏/修罗场/冷场），2.4s；候选本地检索命中 3/3 章、103.7ms、模型调用仍 1 次。
- 命令：`npm.cmd run smoke:keywords`。

### 19.4 性能与安全
- 性能：本地检索 O(全文 × 关键词数)，`indexOf` 原生扫描；大书 272 章 111.5 万字 / 4 词约 0.4s；API 层 `extractPlainText` 逐章提取后再扫描；`limit` 上限 1000 防超大响应。
- 安全：所有关键词/意图输入作为数据，不拼接到文件路径/命令；AI 提示词明确把意图/书名当数据；评测中不发送全书正文；不打印/不落盘任何 Key；结果文件已 gitignore；本地检索不发出任何外网请求。

### 19.5 桌面与打包（最终阶段）
- 重新打包 v0.2.0 后运行 `npm.cmd run smoke:desktop`（详见 `docs/DESKTOP.md §12` 与 `structure/tests/ui/desktop-smoke.mjs.md`）：在真实 exe 中校验圆角自绘标题栏、单书页关键词 tab 本地检索（无模型 Key 也可用）、设置页新布局（通道/16 任务/分析与文笔）、退出释放端口。
- 构建注意：若环境通过本机代理访问外网，electron-builder 下载/解包可能受代理影响；本机验证时清除 `HTTP(S)_PROXY` 后直连构建正常。若构建被手动中断，`%TEMP%\eb-dl-*.lock.lock` 残留锁会让下一次构建等待约 10 分钟；确认无构建进程后删除该锁再重跑（或等待 stale）。`ELECTRON_RUN_AS_NODE=1` 需清除，避免 Electron 退化为 Node。

---

## 20. v0.2.1：缺陷修复的测试、真实验收与发布核查

### 20.1 自动化测试（mock，不花钱）
```powershell
npm.cmd test                                      # 127 用例（原 123 + chapter-analysis 3 + models 1）
node --test tests/chapter-analysis-v2.test.mjs    # 16 用例（含 v0.2.1 预算兜底/失败状态/自适应抽样）
node --test tests/models.test.mjs tests/model-channels.test.mjs  # 连接测试/路由共用
```
- `tests/helpers.mjs`：`chapterReduceTruncateCount` 模拟上游 `finish_reason=length` + 空 content + `usage.completion_tokens_details.reasoning_tokens=8192`（失败轮也带 usage）。
- `tests/chapter-analysis-v2.test.mjs` 新增 3 用例：① `buildReduceChapterPayload` 体量自适应（120 章大记录减少抽样且 ≤80,000 字符）；② 1 次截断 → 首轮 32768/high、次轮 65536/none 兜底成功、`usage.calls=2/retries=1` 且失败轮 usage 计入、`profile.stats.reduceBudgetFallbackUsed=true`；③ 2 次截断 → 总评失败 `lastRun={mode:'summarize',status:'failed',usage:{calls:2,retries:1,completionTokens:16384},taskId:最新失败任务}`、`lastError.mode='summarize'`、旧档案与 `profileStale=true` 保留、错误 details 含 finishReason/truncated/budgetFallbackUsed/preview/usage、错误 preview ≤201 字；重试总评成功清除失败状态。
- `tests/models.test.mjs` 新增 1 用例：`testConnection` 首轮空内容 finish=length → 300ms 后重试成功且回复非固定 OK；请求体 `max_tokens=64`/`reasoning_effort='none'`；非思考型自定义通道用不含 reasoning 关键词的通用 400 拒绝思考参数 → lenient 剥离后成功；401 仅 1 次请求不重试。`tests/model-channels.test.mjs` 追加 `/api/v1/models/test` 请求使用相同实现（`max_tokens=64`/`reasoning_effort='none'`）。
- 版本断言：`tests/api.test.mjs` 的 health.version、`tests/projects-api.test.mjs` 的 User-Agent/currentVersion 更新为 0.2.1（`tests/creation.test.mjs` 中的 0.1.0/0.2.0 夹具保留）。
- 期望：`127/127` 通过。

### 20.2 真实总评诊断/验收（会调用真实模型、产生费用）
```powershell
# 1) 复制用户数据副本（绝不清/不改原始 data）
Copy-Item -Recurse -Force 'dist\data' 'tests\.tmp\verify-v021\data'
# 2) 运行真实总评（--update-global 同时验证 03 全局更新；--max-calls 为文本调用硬上限）
node tests/smoke/real-summarize-book.mjs --data tests/.tmp/verify-v021/data --book b_mybtm5dr_3006d504ca --update-global --max-calls 5
```
- 脚本安全：拒绝 `--data` 指向 `dist/data` 或 `data/`；包装真实 fetch 仅记录脱敏元数据（模型/max_tokens/思考参数/finishReason/usage/contentLength/head/tail/endsWithBrace），不打印密钥/全文；结果写 gitignored `tests/smoke/last-summarize-result.json`。
- 修复前复现（`tests/.tmp/repro-v021/data`，`--max-calls 2`，无 `--update-global`）：2 次 `finish_reason=length`、`max_tokens=8192`、`prompt_tokens=39059`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`；任务 failed（约 57.6s），错误文案“文本模型返回内容为空或结构异常”，details `{causeCode:'MODEL_BAD_RESPONSE',attempts:2,basedOn:272}`。
- 修复后验收（全新副本 `tests/.tmp/verify-v021/data`，`--update-global --max-calls 5`）：任务 `t_mycclcm4_82991c271a2b` completed，78.7s；首轮 32768/high → 上游 `finish_reason=content_filter`/content 空（prompt 39,059 / completion 13,279 / reasoning 7,995），自动切 65536/none → stop、completion 4,563、contentLen 10,438、endsWithBrace；`task.result.usage={calls:2,promptTokens:78093,completionTokens:17842,retries:1,embeddingCalls:5,embeddingTokens:2983}`；例句 150/150 已嵌入（5 批，2,983 prompt tokens）；全局 updated（books=1）；档案四层 6/4/5/1、plot_type_profiles 5、S2 10 维、S6 4 项、styleMetrics true；`reduceSampledChapters=60/reduceInputChars=74940/reduceBudgetFallbackUsed=true/reduceAttempts=2`；quotesKept 66/76、entriesKept 35/38、chaptersDegraded 8；lastError null、profileStale false。详见 `structure/tests/smoke-real-summarize-book.md`。
- 文本调用总计（本轮，含诊断）：修复前复现 2 次 + max_tokens 探测 3 次（16384/32768/65536，各 11/1 tokens，thinking off）+ 修复后真实总评 5 次（2 次 reduce：39,059/13,279、39,034/4,563；2 次人设口吻/说明类 4k：579/122、581/111；1 次全局 03：2,605/1,090）+ 测试连接真实 3 次（各 11/1）；embedding 5 批共 2,983 prompt tokens。所有真实调用均在用户数据副本或独立小探针上，原始 `dist/data` 未被写入。

### 20.3 真实测试连接（官方 DeepSeek，3 次）
- 使用副本 `tests/.tmp/repro-v021/data` 的已保存通道配置（不打印 Key），启动服务后连续 `POST /api/v1/channels/test {channelId:'ch_text',kind:'text'}` 3 次：HTTP 200、ok=true、reply=OK、model=deepseek-flash、thinking=off、finishReason=stop、usage `{promptTokens:11, completionTokens:1, totalTokens:12, reasoningTokens:0}`；耗时 820/392/433ms；上游请求体均 `max_tokens=64`、`reasoning_effort:'none'`、reasoning_tokens=0。
- 复跑方法：在副本上启动 `createApp({dataDir:副本})`，包装 `app.services.llm.fetchImpl` 仅记录请求体的 `max_tokens` 与 `reasoning_effort`，循环 3 次调用上述 API（不打印 Key/正文）。

### 20.4 浏览器 E2E（mock）
- `node tests/ui/real-ui.mjs`：**39/39 步通过，206.7s**；截图循环 45 张 + 步骤内 `book-summary-failed.png` 1 张 = **46 张浏览器截图**；运行期 JS 异常 0 / console.error 0 / CSP 违规 0。
- 新步骤验证：总评两次失败 → `.summary-failed-card` 文案/「重试总评」按钮（`data-book-action="summarize"`）+ 头部「立即总评 · 失败 · 2 次调用」+ `.ch-summary-card` 显示「上次总评失败/不需要重新分析章节」且不含“总评已是最新”/旧档案与 3 章进度保留/`lastRun.mode='summarize'`、status failed、taskId=latestTask、usage.calls=2、retries=1/`lastError.mode='summarize'`/章节调用不增加 → 关闭残留 toast 后截图 → 点「重试总评」→ reduce +1 成功、lastError null、不重跑章节。
- 设置页截图循环新增 `{light,dark}-settings-channel-test.png`：点击首个通道卡片「测试连接」，等待 `.channel-test-out .test-result.ok`。
- 最终 `docs/screenshots/` 共 57 张 = 46 张浏览器截图 + 5 张最终 exe 桌面实测（同名更新）+ 6 张开发模式 Electron 窗口截图（`desktop-window-*`，历史保留）；`_fail.png` 已清理。

### 20.4b 桌面最终 exe（v0.2.1，副本目录，不写用户 dist\data）
- 复制 `dist\知鱼 DeepFin.exe`（0.2.1.0）与 `dist\DeepFin-0.2.1-portable.exe` 到 `tests\.tmp\desktop-exe-v021\`；执行 `node tests/ui/desktop-smoke.mjs "tests\.tmp\desktop-exe-v021\知鱼 DeepFin.exe"`。
- 结果：**9/9 步通过，45.3s**（启动/解压窗口 26,114ms）；`ok=true`；`pageErrors` JS 0 / console.error 0 / CSP 0；数据目录为副本 `tests\.tmp\desktop-exe-v021\data`（`packaged=true, portableMode=true`），仅监听 127.0.0.1:8787；步骤覆盖圆角标题栏+3 窗口按钮、真实导入 TXT、单书页三 tab + 关键词本地检索（无模型 Key）、设置页新布局（2 通道卡片/16 任务/14 滑条/分析与文笔）、创作台、画图工坊、关闭退出（exit 0）与端口释放。5 张 `desktop-exe-*.png` 已更新；测试自建 data/.deepfin-runtime 清理（Test-Path False）；原 `dist\data` 未写入（无 profile，lastRun=chapter/cancelled，meta mtime 09:48:37 未变）。
- 限制：未重跑 `desktop-dev.mjs`；NSIS 未自动化安装验证；`desktop-smoke` 不连真实模型；`smoke:release`/`smoke:art`/`smoke:chapter`/`smoke:keywords` 未重跑。

### 20.5 发布前检查 / 已知限制
- 版本：`package.json` 0.2.1、`package-lock.json` 根版本 0.2.1、启动器程序集/文件版本 0.2.1.0、`public/js/pages/settings.js` 兜底版本 0.2.1；健康检查与更新检查 User-Agent/currentVersion 断言同步。
- 不推 GitHub、不建 Release；`dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*` 不入库；提交前做 `git status`、staged 路径与全历史密钥扫描（不打印真实值）。
- 已知限制：真实总评首轮可能被上游安全过滤/预算问题返回空内容，需第 2 次兜底（多 1 次模型调用与耗时）；`max_tokens=65536` 依赖通道支持；`maxMapRetries=0` 时仍保留一次预算兜底（与旧“0 重试”语义略有差异）；连接测试固定关闭思考，不能用于测试通道“思考模式输出质量”；NSIS 安装包仍未自动化安装验证；`smoke:release` 等历史真实冒烟未重跑。


## 21. v0.3.0：省 Token 专项的实现自检、真实冒烟与发布核查

### 21.1 自动化测试
- 全量 `npm.cmd test`：135 个用例（旧 127 + 新增 `tests/token-saving.test.mjs` 8），最终结果见贴文/发布说明（以最后一次全量日志为准，要求 0 fail）。
- 新增覆盖（`tests/token-saving.test.mjs`）：机械拆章命名/导入生成/重命名与正文更新同步/幂等补拆分；buildChapterUnits 默认与边界组批；固定 system 前缀稳定/指纹变化/滚动摘要与 metricsDigest 后置/slim 压缩/紧凑 schema 上限；normalizeUsage 两种缓存字段 + DeepSeek 官方 flash 高峰/空闲费用估算；taste.map 默认/迁移 off + shortMerge→batch 迁移 + 首次保存 marker + 之后尊重用户；E2E 分批回填/会话/usage/pricing 端点/单章与 reset 会话；缺章只重试缺章/lenient 开关分流/content_filter 不重试；写作端稳定前缀顺序。
- 旧回归：`chapter-analysis-v2.test.mjs` 的 v0.2.1 大书总评预算/兜底、并发/取消/恢复、状态一致、S1–S6、关键词、画图、桌面通道等全量保留。
- static 自检：`node --input-type=module -e "import(...)"` 导入核心模块通过；新 smoke 脚本 `node --check` 通过。

### 21.2 真实 API 冒烟（`tests/smoke/real-token-saving.mjs`）
环境：Windows Server 2019 build 17763、Node v26.15.1、2027-01-01 11:50–11:53（北京时间工作日高峰）；官方 DeepSeek `deepseek-flash`（api.deepseek.com），embedding 硅基流动 `BAAI/bge-m3`；使用 `dist/data` 的临时副本（`tests/.tmp/verify-token-saving-xxx/data`），**原 dist/data 只读复制、未写入**，副本运行后删除；未打印密钥。

副本设置：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`、`concurrency:1`、`slimContext:true`、`lenientQuoteDegrade:true`、`styleMetrics:true`、`styleFit:false`；`taste.map.thinking='off'`、`taste.reduce.thinking='low'`（保留原通道/模型 ch_text/deepseek-flash）；`GET /pricing` eligible=true、period=peak。

① 4 章一批（用户 272 章书 index 3,4,5,7；合计 8897 字 ≤ 9000；相邻短章）：成功 56.45s（含启动等待/首次请求耗时；实际 API 调用一次）。
- 恰好 1 次 map 文本调用；请求 `model=deepseek-flash`、`max_tokens=8192`、`reasoning_effort='none'`（taste.map=off）、`finish_reason='stop'`、reasoning=0。
- 最终成功那次调用（第二副本运行）：prompt 7,389 tokens（cacheHit 7,168 / cacheMiss 221；DeepSeek 自动前缀缓存命中，费用估算按命中价）、completion 1,134 tokens；`costEstimate`=¥0.009801（高峰价，¥0.0098）。
- 4 章全部 done、degraded=false、attempts=1、各 2 条引文全部逐字来自本章；`batchWith` 为同批其余 3 章（index 3→[4,5,7] 等）；stats.quotesKept=3/3（quotes+anchor）。
- 会话文件写入：prefixFingerprint=081086537f29cd7c32f61b38b1b6a445、batchesCount=1、revision=1、滚动摘要“已分析至第 8 章…已分析 272/272 章（全书 272 章）”≤320 字；新书/旧书补拆分在副本生成 chapters/ 目录。
- 对比旧逐章样本（约 5,035 输入 / 2,546 输出 tokens 每次调用）：本次每章均摊 1,847 输入 / 284 输出 tokens → 输入约 **−63.3%**、输出约 **−88.8%**、总 tokens 约 −71.9%（含 4 章合批、taste.map off、精简 schema/上下文、前缀缓存命中；样本为首轮无缓存时 7,389 输入/1,054 输出 → 每章 1,847/264，输入仍 −63.3%、输出 −89.6%；本次成功运行缓存命中 7,168 进一步降低未命中部分）。
- 说明：为让 4 章恰好落入默认 9000 字一批，选择的是书中 4 个相邻叙述章（各约 2,047–2,393 字）；普通长章可能 2 章一批，仍按同规则。

② 272 章「立即总评」（基于副本已有 272 条章节记录；`POST /summarize {updateGlobal:false}`；taste.reduce=low）：任务 completed，106.27s（含两次 reduce + 例句 embedding）。
- reduce 文本调用 2 次（`reduceAttempts=2`，retries=1）：
  - 第 1 次 `max_tokens=32768`、low、finish=stop：prompt 38,820 / completion 9,665（reasoning 6,002），cacheHit 0 / miss 38,820 → 估算 ¥0.1550；输出进入本地校验后仍有降级/异常，触发既有重试。
  - 第 2 次 `max_tokens=65536`、low（v0.2.1 兜底预算）、finish=stop：prompt 38,820（cacheHit 38,656 / miss 164，固定前缀缓存命中）、completion 13,480（reasoning 9,045）→ 估算 ¥0.1097；成功生成档案。
  - 任务 usage 合计：calls=2、prompt 77,640、completion 23,145、reasoning 15,047、cacheHit 38,656、cacheMiss 38,984、retries=1、embeddingCalls=5、embeddingTokens=2,909；`costEstimate`=¥0.264674（高峰价 ¥0.265）。
- 档案质量：四层 6/5/5/4、plot_type_profiles 6、S2 10 维、S6 6 项、S1 指标存在；`basedOnChapters=272/272`、`reduceSampledChapters=60`、`reduceInputChars=74,399`、`examples=150` 且 150 条已嵌入；`profileStale=false`；`chaptersDegraded=8`（多为旧版已有记录；本次 4 章仍全部非降级）；reduce 引文保留 73/74（丢弃 1 条坏引文并记 warnings）；session 总评后 rollingSummary 更新为“已基于 272 章完成总评…”，批次/revision 保持。日志/结果未包含密钥或正文大片内容。
- 另：总评任务结束后有一次辅助 `other` 文本调用（prompt 570 / completion 80，推理 56，估算约 ¥0.0010，未计入任务 usage）；脚本捕获的文本调用合计 4 次（map 1 + reduce 2 + other 1）、embedding 5 次。
- 预算与失败重试如实说明：脚本首次运行在断言处中止（断言误以为 batchWith 含自身；已修正为同批其它章节）但已成功产生 1 次真实 map 调用（7,389 输入/1,054 输出，估算 ¥0.0232）；随后重跑完成全流程。整个验证（含该次）真实文本调用共 5 次，估算费用约 ¥0.299（不含 embedding 费用，embedding 2,909 tokens 费用很低；以官方账单为准），< ¥0.5 预算；修正后脚本全流程 3/3 步通过（setup+①+②+③），结果 `tests/smoke/last-token-saving-result.json`（gitignore）。未触碰原 dist/data，未打印密钥。
- 与 v0.2.1 基线（任务 2 次 reduce、prompt 78,093/completion 17,842，前两轮 39k 输入）相比：本次 reduce 输入 77,640（几乎相同，60 章抽样）+ 第二次调用前缀缓存命中 38,656 tokens（未命中仅 164），总估算高峰 ¥0.265；仍保留 32768→65536 兜底；taste.reduce=low 是省钱预设推荐值，不是默认迁移（旧保存 reduce 仍为 high，除非用户／预设修改）。

### 21.3 发布后收尾
- 浏览器 E2E（real-ui mock）、最终 v0.3.0 exe 的 electron-builder 打包/desktop-smoke、文档/README/RELEASE_NOTES/结构文档与提交记录见 `docs/RELEASE_NOTES_v0.3.0.md`、`docs/DESKTOP.md §14` 与本轮最终回报。


## 22. v0.3.1：删除入口补齐的实现自检、验证与发布核查

### 22.1 自动化测试
- 新增 `tests/delete-flow.test.mjs`（2 用例）覆盖：书籍/作品整目录删除（含 chapters/ 独立 txt、profile、chapter-analyses、session、source；作品 images/ 等）不残留；口味例句与向量随书清理；404；运行中书籍分析/作品大纲任务返回 409 且不删除，取消分析/任务结束后可删除。
- 全量 `npm.cmd test`：**137/137 通过**（67.5s；旧 135 用例回归 + 新 2 用例）。
- 静态自检：`node --check` 通过新增/修改前端与后端 JS（deleteFlow/library/works/work/app/bookStore/projectStore/routes/测试/E2E），`import('./src/app.js')` 通过。

### 22.2 浏览器 E2E（mock，`tests/ui/real-ui.mjs`）
- 新增步骤「删除入口（v0.3.1）」：
  - API 导入《待删书A》《待删书B》、创建《待删作品卡》《待删作品侧栏》，派发 books/works:changed 使外壳缓存失效；
  - 书卡删除：断言卡片按钮可见（非 hover-only）/aria-label/title、确认框含标题/书名/原文件/章节正文/chapters/口味档案/章节分析/例句与向量/分析会话/不可恢复；取消后书仍在；慢分析任务（4s mock 延迟）中确认删除 → 409 toast「正在分析中…请先取消分析再删除」且书未删；取消分析任务后确认 → 卡片与侧栏移除、toast「已删除《待删书A》」、统计条与筛选「全部」计数同步、API 404；侧栏书小删除《待删书B》→ 确认 → 侧栏/卡片移除 404。
  - 作品卡删除：慢大纲任务（4s mock 延迟）中确认 → 409 toast（正在运行的任务）且作品未删；任务结束后取消→确认→卡片/侧栏移除、toast「已删除作品《待删作品卡》」、作品筛选计数同步、API 404；侧栏作品目录小删除《待删作品侧栏》→ 确认 → 移除 404。
  - 既有创作台删除步骤：确认文案统一为「不可恢复」并验证成功 toast「已删除作品《待删除的原创作品》」。
- 截图：循环新增 `{light,dark}-delete-confirm-book.png`、`{light,dark}-delete-confirm-work.png`；刷新 `{light,dark}-library.png`、`{light,dark}-works.png`（显示删除按钮）与其他页面截图。
- 偶发修复：`tests/ui/cdp.mjs` `setFileInput` 对弹窗异步重绘导致 nodeId 失效重试 4 次/160ms（第一次重跑在“章节在线编辑”步骤曾遇“Could not find node with given id”）。
- 最终：**40/40 步通过，164.2s，50 张浏览器截图**（docs/screenshots 共 61 张 = 50 浏览器 + 5 最终 exe + 6 开发 Electron；无失败图）；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条为测试主动触发的 401 鉴权与 409 删除探测网络日志，按既有 401 过滤机制列为预期内）；结果 `tests/smoke/last-ui-result.json`（gitignore）。

### 22.3 最终 exe 与桌面自测
- 构建：electron-builder 26.18.0 / Electron 33.4.11 / `--config.electronDist=node_modules/electron/dist`，清 ELECTRON_RUN_AS_NODE/代理、CSC_IDENTITY_AUTO_DISCOVERY=false；`make-icon` → nsis+portable → `build-launcher`。旧 0.3.0 exe 清理，保留 `dist\data` 与 `.deepfin-runtime`。
- 产物：`DeepFin-0.3.1-portable.exe` 80,498,340 B / `d150bd30a5aa28b21048b60363af6fdb7b1a14aca6398c798a22bb2cac606cb4`；`DeepFin-Setup-0.3.1.exe` 87,890,205 B / `79533e0cd90510e22a4e601000d1319fe60ebb6ce1c570118abae5a28d4667f0`；`知鱼 DeepFin.exe` 14,336 B / `f66dea1cd1219d7c79d1106a53d9b17ae44aec1884391172eae2687ddf18013b`（FileVersion 0.3.1.0）；构建时间 12:50:19 / 12:55:17 / 12:55:44。
- `desktop-smoke`（副本 `tests\.tmp\desktop-exe-v031\`，测试后删除）：**9/9 步通过，48.7s**（启动 29.7s），pageErrors 0；书卡/侧栏删除入口断言通过；5 张 desktop-exe 截图更新为 v0.3.1；原 dist/data 未被测试写入（meta.json mtime 09:48:37）；无失败截图。
- 本轮未重跑真实模型冒烟（删除功能纯本地 UI + 后端文件操作，不涉及模型）；未做 NSIS 安装/卸载自动化、未重跑 desktop-dev。

### 22.4 提交
- 本地 commit（不推 GitHub、不建 Release）；不提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；密钥/数据扫描与工作区干净检查见回报。


## 23. v0.3.2：大书 536 章性能回归的验证、真实复现与发布核查

### 23.1 自动化测试
- 新增 `tests/chapter-read-perf.test.mjs` 3 用例（全量 `npm.cmd test` **140/140 通过**，69.6s；旧 137 回归）：
  - 320 章书 `_plainChapters`：spy 证明 `getChapters` 调用=1、`readChapterTextFile`=0、`readChapterTextFiles`=1；内容/charCount/空章=0/插图占位行剥离正确；`_preflightChapters` getChapters=0、不读 txt、空章 skipped=1；耗时宽松上限内（测试总耗时约 1.35s，含创建 320 章书与 320 个 txt 写入）。
  - 快路径：3 章书 ensure 后故意破坏 `chapters.json`，`getChapterFileManifest`/`readChapterTextFile`/`readChapterTextFiles`/`ensureChapterSplitFiles`/`getChapterMetaList` 仍成功；缺失 txt 批量返回 null、单章触发 ensure 修复；越界/负数 404；chars=12/5 正确。
  - 改名/正文更新同步 manifest/txt/chars；回退 `extractPlainText`、空章 charCount=0 规则保持。
- 静态自检：新增/修改的 bookStore.js、analyzer.js、book.js、测试/E2E/脚本全部 `node --check` 通过；`import('./src/app.js')` 通过。

### 23.2 真实复现（`tests/smoke/real-bigbook.mjs`）
- 环境：Windows Server 2019 build 17763、Node v26.15.1、官方 DeepSeek `deepseek-flash`（api.deepseek.com）、embedding `BAAI/bge-m3`；`dist/data` 只读复制到 `tests/.tmp/verify-bigbook-xxx/data`，服务指向副本（随机端口 127.0.0.1），原 dist/data 未写入；未打印密钥。
- 启动后历史残留任务 `t_myck54yp_a59185e99153`：status=`interrupted`（stage starting，progress 1）→ 无需清数据，后续可重新创建任务。副本里任务文件被标 interrupted（验证 TaskManager.init 行为）。
- 副本设置：`analysis.batch={enabled:true,maxChapters:4,maxChars:9000}`、`concurrency:1`、`slimContext/lenientQuoteDegrade=true`、`styleMetrics=true`、`styleFit=false`；`taste.map.thinking='off'`、`taste.reduce.thinking='low'`（保留原通道/模型配置）。
- 书 `b_mycjzd6z_090fb06482`（536 章，chapters.json 4,753,940 字节，chapters/ 536 个 txt）：
  - `GET /api/v1/books/:id` 首次加载（含 ensureChapterSplitFiles 校验 536 txt）**218ms**。
  - `POST /api/v1/books/:id/analyze {mode:'chapter'}`：**返回 38ms**（此前预检会卡数十秒）；任务 **1170ms** 首次离开 progress=1 → progress **3%** stage **preparing**（消息“共 536 章，本次分析 536 章（134 个批次，并发 1）”）；
  - 首批按默认 9000 字实际装入 3 章（每章约 2860 字，合计约 8610 字；`taste.map=off`，1 次 map 文本调用，max_tokens 8192，reasoning 0）：首批完成于 **5746ms**（从 POST 起），chapterProgress.done=3、task progress=5%、stage extracting；随即 `POST /tasks/:id/cancel` → 任务 **cancelled**，未继续分析其余章节。
  - `POST /api/v1/books/:id/summarize {updateGlobal:false}`（基于已完成 3 章）：**返回 20ms**；**469ms** 首次进展 progress **68%** stage **summarizing**；任务继续完成 → **completed 100%**，`/analysis` lastRun.status=completed、autoSummarized=false、档案可用（四层等结构随 3 章生成）。
  - 真实文本调用：map(输入 6716 / 输出 833)、reduce(2388 / 5574)、other(553 / 34)，embedding 1 次；按官方 DeepSeek flash 高峰价估算合计 **¥0.0335**（<¥0.1；不含 embedding；以官方账单为准）。结果脱敏写入 `tests/smoke/last-bigbook-result.json`（gitignore）；临时副本脚本结束已删除。
- 根因确认方式：旧实现代码路径（每章 readChapterTextFile→getChapters 解析 4.75MB + getChapterFileManifest 再读 chapters.json）与新增 320 章测试对照（旧需 N 次 getChapters/大 JSON，新 1 次）+ 536 章真实现场任务进度/耗时；修复后真实副本如上。

### 23.3 浏览器 E2E（mock）
- 新增步骤「大书（500 章）点击开始分析/立即总评反馈」：API 导入 500 章 TXT；MutationObserver 捕获「准备中…」按钮 disabled + `.prepare-callout`；开始分析点击到进度卡出现耗时、2 秒慢提示（人为延迟 summarize POST 2.2s 后 callout 追加“大书首次读取需要一点时间”）、立即总评进度卡出现耗时（含 2.2s 延迟）与完成状态；取消分析/收起进度卡/恢复 fetch 均验证。
- 最终：**41/41 步通过**（181.6s，50 张浏览器截图；docs/screenshots 共 61 张），JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）。大书步骤结果：开始分析点击→准备中禁用+spinner+callout→**527ms** 出现进度卡；立即总评点击→准备中→2 秒慢提示（人为延迟 POST 2.2s）→**2733ms** 出现进度卡（含 2.2s 延迟）→完成 lastRun.status=completed/autoSummarized=false/档案可用；取消大书分析收敛、恢复 fetch/观察者正常。

### 23.4 最终 exe 与桌面自测
- 打包与 desktop-smoke 结果见 docs/DESKTOP.md §16 与本轮回报（产物 dist/：DeepFin-0.3.2-portable.exe / DeepFin-Setup-0.3.2.exe / 知鱼 DeepFin.exe 0.3.2.0；旧 0.3.1 exe 清理，保留 dist/data 与 runtime）。
- 数据安全：真实复现只用 dist/data 临时副本（脚本结束删除），原 dist/data 只读；E2E/单测只用 tests/.tmp；未打印或提交任何密钥。


- 最终产物与桌面自测：DeepFin-0.3.2-portable.exe 80,525,359 B / 4940ac9208ee340ea6ed0452e7e6c97732f94a30fd221f8abd3c69bfda202023；DeepFin-Setup-0.3.2.exe 87,892,431 B / eb4bdca70207392257775e213f4f9fee864d858aa9fbc54066abed2144640e37；知鱼 DeepFin.exe 14,336 B / e2eb0dba7c29f179ff14de24495ce3c7e9437e5e8a6405bcbe8ff00825ea4fb3（0.3.2.0）；desktop-smoke 9/9（50.0s），原 dist/data 未写入；详见 docs/DESKTOP.md §16。

---

## 24. v0.4.0：口味分析增强的验证与发布核查

### 24.1 统一验证（阶段最后一步一次性执行）
- `npm test`（`node --test --test-concurrency=1`）：**147/147 通过**（94.8s；旧 140 + 新增 `tests/v040-taste-enhance.test.mjs` 7 用例；首次全量发现 update-check 夹具 URL 仍 v0.4.0 → 修正为 v0.5.0 后通过）。测试覆盖：评分/说明同步与校验、章节编辑/404/400/manualEdited/analyzedAt 保留/stale、反馈仅保存不改 manualEdited + 重新总评校准提示与保留、忽略章节全环节（进度/列表/拒绝分析/关键词 ignored/总评排除/stats/例句过滤/恢复 stale）、版本自动备份/上限 10/恢复/恢复前备份/404、对比交集差异/时间线/参数校验、全局提示词评分加权与 rebuild、问卷（校验/本地模板兜底/重做历史/清空/模型生成/注入）、提示词校准位置与工具函数。
- 浏览器 E2E（`tests/ui/real-ui.mjs`）：**44/44 步通过**（233.4s；本轮保存 67 张截图；`docs/screenshots/` 共 **78 张** PNG）：新增 3 步——书页（导入评分弹窗/头部评分说明/报告原地编辑保留引文/反馈/雷点 ×/删除条目/历史版本预览与内联确认恢复+恢复前备份）、章节分析（编辑弹窗/忽略与恢复/总评过期）、我的口味（第二本书 API 分析→自动对比/时间线→Blob 校验 Markdown 与暗色自包含 HTML→问卷 10 题选择提交→临时画像显示）。JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）。第一次运行因 `.dim-card` 现在固定 5 张（新增偏好情节类型卡）导致旧断言 `length===4` 超时，更新为 5 后通过；失败截图 `_fail.png` 已清理。
- 桌面 exe：见 `docs/DESKTOP.md §17`（v0.4.0 构建与 desktop-smoke）。
- 真实 API 调用：**0**（全部用 mock 上游或直接写入 bookStore/profile 夹具；未使用 `.env.local` 密钥，未动用户 `dist\data`）。
- 安全/数据：密钥扫描与暂存区检查见复查记录；不提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；`research/notes/07-冷启动口味问卷设计.md` 与 `research/README.md`/`sources.md`（文心/算盘）一并提交。

### 24.2 问卷题目
- 占位题已被 `research/notes/07-冷启动口味问卷设计.md` §5 的文心核心 10 题替换（版本 `wenxin-2027-01-01`）；替换仅改 `src/taste/questionnaireQuestions.js` 数据 + 版本号，渲染/校验/摘要/服务/API/测试未改逻辑；通用渲染器补充了选项 `hint` 小字显示。后续再换题目步骤见 `structure/taste/questionnaireQuestions.js.md`。

### 24.3 未做/限制
- 未推 GitHub、未建 Release（按边界由 Chief 负责）；未运行真实模型冒烟（评分加权/问卷/校准只在 mock 与提示词层面验证，不验证模型输出质量）。
- 未做 NSIS 自动化安装/卸载；exe 未签名；问卷未收集「其他」自由文本（按普通选项记录）；未实现分步/条件跳题；未做历史版本逐字 diff（仅总体画像 + 各层条目数对比）。
- 多书对比的标签匹配为精确字符串（不做同义词合并）；归档仅保留最近 10 版；章节记录不支持删除整条（只能清空字段）。


---

## 25. v0.4.1：导入弹窗内嵌口味问卷的验证与发布核查（2027-01-01）

### 25.1 需求与边界
- 用户原话：「我对这个功能的预期是加在导入参考书这个界面中一并保存」。定案：问卷区嵌入「导入参考书」弹窗（idle 与 done 两个状态同一区），随「完成并保存」一并保存评分/说明/问卷；不新增侧栏/我的口味页入口（此前 W28 方案作废、未实施；侧栏导航与我的口味页现有入口/弹窗保持不变）。
- 后端接口、问卷题目数据（文心核心 10 题）、数据格式均无改动；仅前端（`questionnaire.js` 抽出可复用导出、`importModal.js` 内嵌问卷与保存语义、`styles.app.css`）与版本/文档/测试变更。

### 25.2 统一验证（阶段最后一步一次性执行）
- `npm test`：**148/148 通过**（100.8s；新增「v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限」，`tests/v040-taste-enhance.test.mjs` 7→8 用例；旧 140 用例全部回归通过）。首次全量 147/148 失败为新用例期望值笔误（text maxLength=5 应截断为 `12345`，误写 `1234`），修正后复跑通过。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**45/45 步通过**（305.7s；本轮 74 次截图 / 72 个浏览器 PNG；`docs/screenshots/` 共 **83 张** PNG = 72 浏览器 + 5 最终 exe + 6 开发 Electron）。新增步骤「v0.4.1 导入弹窗内嵌口味问卷」覆盖：清空问卷 → 打开导入弹窗断言折叠态文案/「填写口味问卷」/默认不渲染题目 → 亮/暗折叠截图 → 展开 10 题（亮/暗截图）→ 答 Q1/Q2/Q3/Q5（断言草稿写入 `deepfin.questionnaireDraft.v1`）→ 上传 TXT 进入 done（问卷仍展开、答案保留）→ 点 4 星触发 paint 后答案仍保留 → 填说明 → 「完成并保存」→ toast「已保存评分、说明和口味问卷」→ 断言书 `userRating/userNotes/补充说明系统块`、`GET /taste/questionnaire` 的 answers 与所答一致、`profile.source='questionnaire'/provisional=true/summary` 存在（mock 模型 `fallback=false`，`historyCount≥2`）、草稿清除 → 我的口味页显示临时画像并重拍亮/暗 `taste-questionnaire` → 再次打开导入弹窗折叠区显示「修改问卷答案」+「已填写，可修改」，展开后已保存答案预填 → 取消关闭。JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）。
- 桌面 exe `desktop-smoke`（副本 `tests\.tmp\desktop-exe-v041\`，运行后清理；不写用户 `dist\data`）：**9/9 步通过，60.9s**（启动桌面窗口 37.6s；5 张 `desktop-exe-*` 截图更新为 v0.4.1；见 `docs/DESKTOP.md §18`）；原 `dist\data` 未被写入（books mtime 16:06，早于本轮开始 16:13）。
- 真实 API 调用：**0**（全部 mock 上游或本地夹具；无模型时本地模板兜底已有 v0.4.0 API 测试覆盖）；未使用 `.env.local` 密钥，未动用户 `dist\data`。
- 安全/数据：暂存区无 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；密钥值扫描见收尾核查；本地 git commit，不推 GitHub、不建 Release。

### 25.3 未做 / 限制
- 未实现 W28 的侧栏「口味问卷」导航与我的口味/书库新增入口（按 W29 定案作废，保持现状）。
- 问卷区随导入弹窗 body 滚动（不套第二层滚动弹窗）；展开 10 题后弹窗较长（展开时自动滚动到问卷区）。
- 草稿仍使用 `deepfin.questionnaireDraft.v1`（定案不要求新键）；服务端已保存答案优先于草稿；问卷保存成功后清草稿。
- 问卷区加载失败只显示错误+重试，不阻塞导入；此时保存只写评分/说明。
- 问卷 POST 同步（服务端最长约 180s，按钮显示「正在生成临时口味画像…」）；部分失败保留弹窗并只重试失败侧；「跳过」不写任何内容；仅当全部清空原已保存答案并保存时 DELETE 问卷。
- 不支持「其他」自由文本；三个 exe 未签名；NSIS 未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测；本轮真实模型调用 0。


---

## 26. v0.4.2：关闭提示框 / 默认窗口 1100×720 / 1100×720 自适应修复（2027-01-01）

### 26.1 需求与边界
- 三件事：① Electron 关闭拦截 + 应用内提示框（最小化到任务栏 / 关闭应用 / 取消；有进行中任务时列任务名并二次确认「仍要关闭」）；② 默认窗口 1100×720（原 1440×900），小屏按工作区夹取居中，无 bounds 持久化；③ 1100×720 下全局比例/自适应修复（禁止 zoom/transform:scale/字号缩小；单书页头部改用容器查询在内容不足时把操作区移到信息下方全宽）。
- 安全边界：用户正在使用知鱼分析书——测试/E2E/桌面自测一律用隔离数据副本与独立端口（startTestApp 随机端口；exe 副本 tests/.tmp/desktop-exe-v042），绝不用 8787 跑测试、不 taskkill/Stop-Process 任何用户 electron/node/知鱼 DeepFin.exe、不动 dist/data 与 dist/.deepfin-runtime；构建输出先到 tests/.tmp/build-v042/dist，桌面自测通过后再复制三个最终 exe 到 dist 目录（若被占用保留原文件并如实报告）。
- 未联网查资料（未调用 web_search / web_fetch）；容器查询等按标准 CSS 实现，并在真实 Edge（无头）+ 最终 Electron 33 中实测。

### 26.2 实现摘要
- 新增 `electron/closeFlow.cjs`（纯逻辑，可在 node:test 直接 require）：`collectActiveTasks`（queued/running；全任务类型）、`buildClosePrompt`（prompt 无任务/有任务、confirm 二次确认；列前 6 个任务 + hiddenCount；默认聚焦/默认按钮 minimize，取消 cancel）、`nextCloseAction`（close 且首次提示且有活跃任务 → confirm；confirm close → close；其余 cancel）、`fitWindowBounds`（1100×720 在工作区夹取居中；小屏收敛 min）。
- `electron/main.cjs`：默认窗口 `DEFAULT_WINDOW=1100×720`，`screen.getPrimaryDisplay().workArea` → `fitWindowBounds` → BrowserWindow x/y/width/height/min*；`mainWindow.on('close')` 拦截 + `allowClose` 防递归；`requestClose` 汇总 `backend.services.tasks.list({limit:200})` 活跃任务 → `close:request`；`close:respond` 分支 minimize/cancel/confirm/close；`approveAndClose` 后走现有 window-all-closed → app.quit → before-quit 优雅关闭后端与端口；1.5s 未应答/渲染层不可用回退 `dialog.showMessageBox`（原生两段确认）；原生完成后 `close:dismiss` 收起渲染层弹窗；`before-quit` 首次进入设 `allowClose=true`。
- `electron/preload.cjs`：新增受控 `onCloseRequest(cb)`、`respondClose({choice})`（白名单 minimize|close|cancel）、`onCloseDismiss(cb)`；保持 contextIsolation+sandbox。
- `public/js/closeDialog.js`（新）+ `app.js initDesktopShell()` 调用：独立 `#closeDialogRoot`（不占用 ui.js 单模态栈，不打断用户当前打开的导入/编辑弹窗）；`.cd-overlay/.cd-box[role=alertdialog][aria-modal=true]`；任务列表、二次确认、Esc/遮罩取消、默认聚焦最小化、Tab 焦点圈定、防连点。
- `public/styles.app.css` v0.4.2 段：`.report-page` 容器（`container-type:inline-size; container-name:bookpage`）；`.report-page .book-head` 宽屏 3 列 grid、封面 72×96 + `aspect-ratio:3/4` + `flex:none`、`.bh-actions` 最大 360px；`@container bookpage (max-width:900px)` 头部两列 + 操作区跨整行横排左对齐 + 报告单列；`@container (max-width:560px)` 进一步单列；`.bh-note` 允许换行；页面通用 flex-wrap；`.about-row .v` 允许换行；`.cd-*` 关闭弹窗样式（主题变量、无内联样式）。未引入 zoom/scale/字号缩小。
- 版本/文档/测试：package.json/lock、启动器程序集 0.4.2.0、settings 兜底 0.4.2；新增 `tests/close-flow.test.mjs`（5 用例）；`tests/api.test.mjs`、`tests/projects-api.test.mjs`（含 UA 正则）更新；`tests/ui/real-ui.mjs` 新增 v0.4.2 步骤（46 步）；`tests/ui/desktop-smoke.mjs` 不再覆盖 1440×900 视口，第 2 步断言 1100×720 + 书库无溢出，末步改为关闭提示框全流程（9 步）；文档新增 `docs/RELEASE_NOTES_v0.4.2.md`，增补 `docs/FRONTEND.md §20`、`docs/DESKTOP.md §19`、`docs/DEVELOPMENT.md §26`、README、CHANGELOG；structure 新增 3 份（`electron/closeFlow.cjs.md`、`public/js/closeDialog.js.md`、`tests/close-flow.test.mjs.md`）+ 增补既有 11 份，`structures.md` 共 165 份。

### 26.3 统一验证（阶段最后一步；隔离环境）
- `npm test`：**153/153 通过**（101.7s；148 旧用例 + 5 个 v0.4.2 用例）。首次全量 151/153：① `tests/projects-api.test.mjs` 更新检查 UA 正则仍写死 `DeepFin/0.4.1`（已改 0.4.2）；② 既有 272 章百万字关键词性能用例在全量并发负载下耗时 5354ms 超过 4000ms 预算（单独复跑 850.8ms 通过），第二次全量 153/153 通过。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**46/46 步通过**（336.1s；84 次截图 = 74 旧 + 10 新，唯一浏览器 PNG 82 张；`docs/screenshots/` 共 **94 张** = 82 浏览器 + 6 最终 exe（含新 `desktop-exe-close-dialog.png`）+ 6 开发 Electron；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409））。
  - 首轮失败：追加 v0.4.2 CSS 时经 shell 追加导致换行被写成字面量（反斜杠 n），容器查询整体失效（单书页 1100 下仍双栏、main 溢出 6px）→ 还原为真实换行并清除该段（已修复）。
  - 二次检查又发现设置页「关于」`.about-row .v` 继承 `white-space:nowrap` 导致长数据目录文本超出容器（被 overflow:hidden 截断但子 span 越界）→ v0.4.2 段允许换行后无溢出。
  - 新步骤 v0.4.2 结果：1100×720 全程无横向溢出（documentElement/#main/#view scrollWidth-clientWidth ≤1 且无元素越出视口；覆盖书库、导入问卷折叠/展开、单书页报告/章节/关键词、编辑档案弹窗、我的口味、设置、创作台、画图工坊、我的作品）；单书页标题宽 672px/1 行、封面 72×96、操作区下移（top 219 ≥ main bottom 209）宽 758px、主要按钮全部可见且高 ≥28px；字号 1440→1100 无缩小（body 14→14、标题 23→23、主按钮 13.5→13.5、tab 14→14、导航 14→14、meta 12.5→12.5、问卷选项 13）；1440 回归三栏（标题宽 622px，差异 ≤8px）。
  - 新截图 10 张：`{light,dark}-1100-{library,book-head,taste,settings,import-questionnaire}.png`。
- 构建（`tests/.tmp/build-v042/dist`）：清 `ELECTRON_RUN_AS_NODE`/代理，`CSC_IDENTITY_AUTO_DISCOVERY=false`、镜像 npmmirror，`node scripts/make-icon.mjs` + `electron-builder --win nsis portable --x64 --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v042/dist`（exit 0，约 10 分钟）；启动器用系统 csc 编译到临时目录（0.4.2.0）。旧 dist 文件未清理（用户可能在用）。
- 最终 exe `desktop-smoke`（副本 `tests/.tmp/desktop-exe-v042`，启动器/portable 均来自临时构建目录；未写用户 `dist/data`）：**9/9 步通过，62.0s**（启动 36.8s）；默认窗口 1100×720（CDP/outer 双读一致）、书库无溢出；关闭弹窗步骤：标题栏 × → `.cd-box`（3 按钮、默认聚焦最小化、含无任务文案）→ 取消后进程/后端仍在 → 最小化到任务栏（弹窗消失、进程未退出、/health 200、页面可访问；CDP `Browser.getWindowBounds` 在 Electron 不可用故 windowState=未知，以进程+后端+页面存活为证）→ 再关闭选「关闭应用」→ exit code 0、端口 54592 释放；新增截图 `desktop-exe-close-dialog.png`，其余 5 张 desktop-exe 截图更新为 1100×720；原 `dist/data` mtime 17:00:21 前后未变。
- 最终 exe 复制到 `dist` 目录：`DeepFin-0.4.2-portable.exe`、`DeepFin-Setup-0.4.2.exe` 复制成功；`知鱼 DeepFin.exe` 因用户正在运行该启动器被占用（文件锁）复制失败 → 按边界未杀进程、保留 `dist/知鱼 DeepFin.exe`（0.4.1.0），新版 0.4.2.0 启动器保留在 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`（可在关闭应用后手动复制替换）。旧 0.4.1 portable/setup 未清理（保留，用户可能在用）；旧 0.4.1 启动器启动时仍会按名称排序选最新的 `DeepFin-0.4.2-portable.exe`。
- 真实模型调用 0；未打印密钥；未提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*。

### 26.4 未做 / 已知限制
- 有活跃任务时的「关闭应用 → 二次确认」只在 `tests/close-flow.test.mjs` 单测覆盖核心逻辑（任务收集、文案、按钮、confirm 分支）；桌面冒烟因无模型 Key 未安全造长任务，未做真实二次确认弹窗截图。
- 原生 `dialog.showMessageBox` 回退（1.5s 无人应答）未做自动化触发验证（代码路径 + 单测静态接线断言覆盖）。
- CDP 在 Electron 33 中不支持 `Browser.getWindowBounds`，最小化状态只能以「弹窗关闭、进程未退出、后端 /health 200、页面可访问」为证。
- `dist/知鱼 DeepFin.exe` 仍为 0.4.1.0（文件被用户运行中的进程锁定，未强杀）；功能与 0.4.2 启动器相同（仅程序集版本不同），且会启动最新 portable。新版启动器位于 `tests/.tmp/build-v042/dist/知鱼 DeepFin.exe`。
- 三个 exe 未签名；NSIS 未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测；未重跑历史真实模型 smoke；未推送 GitHub、未建 Release。


### 26.5 合并收尾（W33，版本保持 0.4.2）：原生保存管線 + 计划章数无上限——最终验证补充
- 实现：新增 `electron/saveFlow.cjs`（文件名/filters/200MB 校验、真实可写探针、重名编号、EACCES/EPERM/EROFS/EBUSY/EISDIR 回退 exports、中文错误）；`main.cjs` `ipcMain.handle('file:save')`（主窗口限定、原生保存对话框、`DEEPFIN_SAVE_DIR` 仅测试钩子）；`preload.cjs` 受控 `saveFile`；`download.js` `saveBlob` + `.modal-save-fallback` 改存提示（完整路径/复制路径/知道了，`copyText`）；`taste/work/art` 导出统一并去掉桌面重复 toast；`workModal/projectService/validate/outlineService/work.js` 放开计划章数（≥2 整数无上限、默认 12、旧数据 1/>100 更新其它字段兼容）与大纲卷/章上限（动态 `Math.max(100, plannedChapters, 既有)`）；`docs/API.md`、README-user.md、README 同步。
- 测试：`npm test` **163/163 通过**（100.3s；148 旧 + 5 close-flow + 6 save-flow + 4 planned-chapters）；新增 `tests/save-flow.test.mjs`（真实只读文件 EPERM → exports 回退与重名 (2)、ENOSPC 中文错误、探针顺序、接线断言）与 `tests/planned-chapters.test.mjs`（非法值 400、2/12/250/100000、PATCH 1→400 / 300→成功、旧数据 1 兼容、sanitizeOutline 与 PUT outline 25 卷/120 章回读、超动态上限 400）；E2E 新建作品步骤新增 min=2/无 max/默认 12/标签文案/填 1 报错断言，我的口味卡片浏览器导出步骤继续通过。
- 浏览器 E2E：**46/46 步通过**（305.6s；84 次截图/82 个浏览器 PNG；JS/CSP/非预期 console.error 0（2 条预期内 401/409））。
- 桌面 exe：重新打包三次到 `tests/.tmp/build-v042/dist`（首版 → 合并收尾首轮 → 修复改存弹窗「知道了」未绑定 closeModal 后的终版）；终版副本 `tests/.tmp/desktop-exe-v042` 运行 `desktop-smoke` **10/10 步通过，65.2s**（启动 35.2s；首次自测 8/9 失败于改存弹窗关闭，修 `download.js` 后通过）：新增原生保存步骤——`DEEPFIN_SAVE_DIR=<副本>/save-out`，导出我的口味卡片 Markdown → toast「已保存：我的口味卡片.md」+ 文件 565 字节开头「# 我的口味卡片」；将 `我的口味卡片.html` 设为只读（chmod 0444）→ 写入 EPERM → 自动改存 `<dataDir>/exports/我的口味卡片.html`（2306 字符）→ 弹窗显示完整路径/复制路径/知道了（路径 13px）→ 复制并关闭；新增截图 `desktop-exe-save-fallback.png`（exe 截图共 7 张，均为 1100×720）；关闭弹窗/最小化/关闭应用 → exit 0、端口释放；用户 `dist/data` mtime 17:00:21 前后未变。
- 终版产物（三个 exe 均已复制到 `dist/`；本次用户旧启动器文件锁已释放，覆盖成功）：portable 80,579,592 B / `d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04`；Setup 87,955,741 B / `9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488`；启动器 0.4.2.0 14,336 B / `67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d`；旧 0.4.1 portable/setup 保留未清理；`dist/win-unpacked` 为旧内容。
- 截图：`docs/screenshots/` 共 **95 张** = 82 浏览器 + 7 最终 exe + 6 开发 Electron；失败截图已清理。
- 已知限制：原生 `dialog.showSaveDialog` 本身未在无人值守测试中点击（通过 `DEEPFIN_SAVE_DIR` 测试钩子与 `saveFlow` 单测覆盖目录选择/探针/只读回退）；>100 章大纲编辑弹窗一次渲染全部章节行，未做超大编辑器性能优化；有活跃任务的二次确认/原生 1.5s 对话框回退仅单测；exe 未签名、NSIS 未自动化安装/卸载、真实模型调用 0；未推送 GitHub、未建 Release。

---

## §27 v0.5.0：测试与验证

### 新增/更新的单测
- 新增 `tests/v050-voice.test.mjs`（去 AI 味 P0+P1：CHAPTER_SYSTEM/EDIT_SYSTEM 具体约束、口吻卡/最近原文锚点/避免句式注入、buildRecap 1300+开头 300、buildRecentAnchor 预算与顺序、buildCharacterVoiceCards、口味档案原文锚点、例句短标签≤3、speechExamples/speechAvoid 清洗与旧数据兼容、词表/句式列表）。
- 新增 `tests/close-flow.test.mjs` CloseGate 用例（ack→不回退；无 ack→回退；迟到 ack→收起；requestId 不匹配忽略；接线断言）。
- `tests/art.test.mjs`：新增参考章节多选（≤5、去重、按章号、每章≤1500 字/合计≤4500 字、旧 chapterId 兼容、校验不调用模型）与每次生成 batch_size=1 / 只新增 1 张。
- `tests/projects-api.test.mjs`：新增连写 limit/after 校验与默认值、limit=1 暂停→继续新一批（计数清零）、超剩余、after=cancel 优雅结束、一次性写完本章后暂停/取消/撤销、立即取消 `stopReason=user-cancel`、旧 autowrite.json 兼容；人物形象图 `batch_size=1`；版本/UA 断言 0.5.0（更新检查 mock 最新版 v0.6.0）。
- `tests/models.test.mjs`：v0.4.3 遗留旧 max_tokens 断言按现行规则更新（官方 DeepSeek/provider=deepseek 的生成请求 393216；testConnection 仍 64）；新增官方/非官方与 chat/chatJson/chatStream/testConnection 测试。
- `tests/chapter-analysis-v2.test.mjs`：总评两轮请求 max_tokens 期望改为 393216；内置词表上限 100→140（v0.5.0 增补）。`tests/creation.test.mjs` / `tests/style-enhance.test.mjs`：适配新「口吻」字段与例句短标签 `[对话]`。
- `tests/helpers.mjs`：mock 08 编辑处理器按「待处理正文（…）：」标题行定位原文（不再依赖固定旧标签）。

### A/B 真实模型脚本
- `tests/smoke/real-ab-voice.mjs`：读取项目根 `.env.local`（不打印密钥）；临时数据目录 + 随机端口启动 app；从 git HEAD（v0.4.3）导出旧 prompts/context/clicheWords 到 `tests/.tmp/ab-old/`；固定样例大纲/前情/口味档案，同模型同温度（0.85）同 thinking=off，旧 vs 新各写 2 章（共 4 次真实调用）；统计套话/千字、微表情、心理告知、升华预告、万能声线、句长 CV、耗时/usage/费用估算；结果写 `tests/smoke/last-ab-voice.json`（gitignore），不碰用户数据与 dist。

### 浏览器 E2E / 桌面冒烟
- `tests/ui/real-ui.mjs`：全部旧步骤适配抽屉入口（书籍信息/创作台 5 个入口/生成设置）；新增参考章节多选（搜索、上限 5 禁用、移除 chips、章号顺序、提示词含多章）、连写选项（全部剩余/写完本章/自定义 N 默认 5 且记住、写完后暂停/取消、运行中一次指令设置/撤销）、每点一次只生成一张（batch_size=1）；截图步骤新增 book-info / studio 设置与大纲抽屉 / art-drawer 亮暗截图；布局步骤改为 v0.5.0：1440 基线 + 1100×720 与 1263×812 亮/暗无横向溢出/重叠/裁切、抽屉宽 ≤380、标题行数/按钮可见、三处与抽屉最小字号 ≥12px、字号不缩小、1440 回归。
- `tests/ui/desktop-smoke.mjs`：创作台入口 5 项 + 章节抽屉开合；画图工坊中间主按钮 + 生成设置抽屉/参考章节多选（截图 desktop-exe-art-drawer.png）；单书页紧凑头部 + 书籍信息抽屉（desktop-exe-book-info.png）；关闭提示框点 × 后等待 2.2s 仍只有应用内一个框、按钮可用，并读启动日志确认 `renderer ack received; fallback timer canceled` 且无 `native fallback/renderer ack timeout`；随后取消/最小化/关闭应用/退出码 0/端口释放。

### 构建与提交
- 打包流程同前：输出 `tests/.tmp/build-v050/dist`（清 ELECTRON_RUN_AS_NODE/代理、npmmirror 镜像、electronDist 本地、NSIS+portable x64），启动器用 csc 编译 0.5.0.0；复制三个 exe 到 `dist/`（被占用则保留旧文件并报告，不杀进程、不动 `dist/data`）；本地 commit（不 push、不建 Release）。


### v0.5.0 验证结果（2027-01-01）
- `npm test`：**176/176 通过**（70.4s；旧 163 + v0.4.x 新增/回补共 13：v050-voice 7、CloseGate、art 多选/单张、projects-api 连写 2 组、models 官方上限）。
- 浏览器 E2E：**46/46 步通过**（350.4s；108 次截图/106 唯一路径；JS 异常 0 / CSP 0 / 非预期 console.error 0（仅 2 条预期内 409 探测日志））；新增 1100×720 与 1263×812 亮/暗布局检查与抽屉/多选/连写选项/单张步骤。
- desktop-smoke：**10/10 步通过**（62.7s；隔离副本 tests/.tmp/desktop-exe-v050，PORT 透传非 8787 端口 49550，测完副本已清理；关闭框等 2.2s 单框 + 启动日志 ack 取消回退/无 native fallback；书籍信息/创作台章节/画图生成设置抽屉）。
- 真实模型 A/B：4 次 deepseek-flash 调用全部成功（`tests/smoke/real-ab-voice.mjs`；输入 old 2903/new 5466，输出 old 1350/new 1720 tokens；估算费用高峰合计 ¥0.0413；自动计数两版 0；新版落地动作/生活细节更具体）。
- 构建：`tests/.tmp/build-v050/dist`（electron-builder nsis+portable x64、CSC 关闭签名、npmmirror 镜像）；三个 exe 复制到 `dist/` 成功（portable 80,580,228 B / c7fa2cf1…；Setup 87,974,843 B / 11f58211…；启动器 14,336 B / 8913e996… 0.5.0.0）；旧 0.4.x 文件保留，`dist/data` 与 `dist/.deepfin-runtime` 未动。截图共 121 张（105 浏览器/工作流 + 7 开发窗口 + 9 最终 exe）。

---

## §28 v0.5.1：输入区收紧 + 旧包清理 + 重打包

- 改动：`public/js/pages/work.js`（`st.chatQuickOpen`、`quickMenuHtml()`、`renderChat()` 的 `.chat-tools-row`、`toggle-quick-menu` / Esc 处理、`chatOverrideHtml()` 的 aria/id）；`public/styles.app.css`（文末 v0.5.1 段）。
- 版本：`package.json` / `package-lock.json` 0.5.1；`scripts/launcher/DeepFinLauncher.cs` 0.5.1.0；`public/js/pages/settings.js` 兜底 0.5.1；`tests/api.test.mjs`（/health）、`tests/projects-api.test.mjs`（currentVersion ×2）→ 0.5.1；`tests/ui/real-ui.mjs` 快捷菜单展开步骤。
- 静态检查：`node --check public/js/pages/work.js`、`node --check public/js/pages/settings.js`、`node --check tests/ui/real-ui.mjs`、`node --check tests/api.test.mjs`、`node --check tests/projects-api.test.mjs` 全部 exit 0。
- 构建（本轮按用户要求未运行 `npm test` / E2E / desktop-smoke / 截图 / 真实模型冒烟）：`electron-builder --win nsis portable --x64`，输出 `tests/.tmp/build-v051/dist`；启动器用 csc 编译 0.5.1.0；产物复制到 `dist/`（详见 `docs/RELEASE_NOTES_v0.5.1.md` 与 `docs/DESKTOP.md` §21）。
- 清理：`dist` 删除旧 `DeepFin-0.4.2/0.4.3/0.5.0 portable` 与 `Setup`、`win-unpacked`、旧 `latest.yml`、`builder-debug.yml`；保留 `dist/data` 与 `dist/.deepfin-runtime`；`tests/.tmp` 删除 `build-v042`、`build-v043`、`build-v050`、`desktop-exe-v021`。
- 文档：`docs/RELEASE_NOTES_v0.5.1.md`、CHANGELOG [0.5.1]、README、README-user（v0.5.1，锚点不变）、docs/FRONTEND.md §22、docs/DESKTOP.md §21、structure 8 份增补 + structures.md、design/UI-整体描述与设计稿提示词.md 同步。

---

## §29 v0.5.2：对话 AI 作品编辑工具 + 未确认大纲改写修复

- 新增 `src/creation/chatTools.js`：白名单 8 工具（outline_read/outline_patch/outline_confirm/bible_read/bible_patch/chapters_list/chapter_read/characters_list）；局部补丁合并后调用既有 `OutlineService.updateOutline` / `BibleService.updateManual`；锁 outline/bible；自动连写 active 时拒绝修改类工具；错误返回 `{ok:false,error}`。
- `src/creation/chatService.js`：`looksLikeWorkspaceEdit` + `detectIntent` 新增 `tools` 路由；`parseToolResponse`；`_chatWithTools`（最多 6 轮 / 180s，单次 maxTokens 4096 / timeout ≤120s，工具结果截断 16000 字回灌，失败回灌模型，不 500；工具已成功但模型失败/未 finish 时用 changes 合成兜底回复；collab 改大纲后未含「确认」则强制追加「大纲已修改，请确认后再写正文。」；assistant 消息 meta）；构造函数新增 `bibleService`。
- `src/creation/prompts.js`：`CHAT_TOOLS_SYSTEM`（JSON 协议 + 8 工具使用教程/示例/修改规则）+ `buildChatToolsMessages`（只喂大纲概况，不塞整本大纲）；`CHAT_REPLY_SYSTEM` 轻量回复未改。
- `src/app.js`：`new ChatService({... bibleService ...})`。
- `public/js/pages/work.js`：`messagesHtml()` 渲染 `meta.changes` 回执标签；`public/styles.app.css` 新增 `.msg-tool-meta/.msg-tool-chip`。
- 版本：package.json/package-lock 0.5.2；`scripts/launcher/DeepFinLauncher.cs` 0.5.2.0；settings 兜底 0.5.2；tests 断言 0.5.2（api health、projects-api currentVersion ×2、GitHub UA 正则）。
- 测试：`node --test tests/chat-tools.test.mjs` 5/5；相关 5 文件 46 项（修 UA 后通过）；`npm test` **181/181 通过**（约 81.4s，最终代码重跑见日志 tests/.tmp/npm-test-v052-final.log）。按用户要求未运行 E2E、desktop-smoke、真实模型冒烟、截图。
- 构建（新约定，仅 `--dir`）：`node node_modules/electron-builder/cli.js --win --x64 --dir --config.electronDist=node_modules/electron/dist --config.directories.output=tests/.tmp/build-v052/dist` → `win-unpacked`（主程序 FileVersion 0.5.2 / ProductVersion 0.5.2.0）；csc 启动器 0.5.2.0。
- 复制/清理：dist 旧 `DeepFin-0.5.1-portable.exe`、`DeepFin-Setup-0.5.1.exe`、`DeepFin-Setup-0.5.1.exe.blockmap`、`latest.yml`、`builder-debug.yml` 已删除；`dist\.deepfin-runtime`（105 项）与 `dist\data` 未动。旧 `dist\win-unpacked` 的 `resources/app.asar` 被未知进程占用，删除/改名/覆盖失败（未强杀进程），因此新包放 `dist\win-unpacked-0.5.2`；启动器 `FindTarget` 改为在所有 `win-unpacked*` 中选 FileVersion 最高的主程序，并把新启动器 0.5.2.0 复制到 `dist\知鱼 DeepFin.exe`。

## §30 v0.5.3：完整大纲无损 + 交接卡 + 后台自检 + 手动全量圣经与摘要

- 代码：新增 `src/creation/handoff.js`、`src/creation/bibleUpdateFormat.js`、`src/creation/consistencyQueue.js`；修改 `src/creation/{context,prompts,chapterService,consistencyService,autoWriteService,bibleService}.js`、`src/app.js`、`src/api/routes.{creation,projects}.js`、`src/config/{defaults,settings}.js`、`public/js/pages/{settings,work}.js`。
- 记忆版数据流：
  - 写章/编辑：`ChapterService._buildContexts` → fullOutline/prevContext/voiceCards/pointer → `buildChapterMessages/buildEditMessages`（稳定前缀 → 边界行 → 动态区，用户要求末尾）→ 模型回复 `splitChapterResponse` → 正文进版本；`_commit` 绑定 version.handoff & chapter.handoff。
  - 自检：`AutoWriteService._run` 每章后 `consistencyQueue.enqueue`（不 await）→ worker 串行 `checkChapter`（只给本章全文+本章/前后章大纲要点+圣经/前情）→ `mutateChapters` 校验 currentVersionId==versionAtStart 才写回；前端轮询 `GET /consistency-queue`。
  - 全量圣经：故事圣经抽屉按钮 → `POST /story-bible/full-update` → `BibleService.startFullUpdate`（tasks active 检查/锁）→ `_runFullUpdate`（完整大纲+全量已写正文全文+现有圣经/摘要 → llm.chat → `parseBibleFullUpdateText` 失败 502 不落盘 → summary 覆盖 + mergeBibleUpdate source=full_update 本地去重）。
- 版本：package.json/package-lock 0.5.3；启动器 `scripts/launcher/DeepFinLauncher.cs` 0.5.3.0（保留 v0.5.2 PORTABLE_EXECUTABLE_DIR/旧内核 --no-sandbox/FindTarget 最高版本逻辑）；settings 兜底 0.5.3；tests 版本断言 0.5.3（api health、projects-api currentVersion ×2、GitHub UA 正则）。
- 测试：新增 `tests/v053-upgrade.test.mjs` 6 用例；`tests/helpers.mjs` 05/08 mock 追加 `mockHandoffCard`、新增全量圣经 mock；更新 projects-api/token-saving/v050-voice 断言。全量 `npm test` **187/187 通过**（`tests/.tmp/npm-test-v053-b.log`，85.1s）。
- E2E：`tests/ui/real-ui.mjs` 新增设置页 v0.5.3 步骤、慢自检（`slowConsistency`/5s）检查中…→写回断言、全量圣经按钮落盘/重复不堆积步骤；浏览器 E2E 结果记录 `tests/.tmp/e2e-v053-*.log`。
- 真实冒烟：新增 `tests/smoke/real-v053.mjs`（仅 LLM_*、去 EMBEDDING_*、隔离 tests/.tmp/smoke-v053-*、port 0、结果 tests/.tmp/v053-real-smoke-result.json），步骤见 `structure/tests/smoke-real-v053.md`。
- 打包：阶段一 `electron-builder --win --x64 --dir` 输出 `tests/.tmp/build-v053/dist` → 复制 `dist/win-unpacked-0.5.3`；`node scripts/build-launcher.mjs` 覆盖 `dist/知鱼 DeepFin.exe`；真机启动验证（隔离副本或确认端口空闲）。阶段二 `--win nsis portable --x64` 产出便携/Setup 复制到 dist。不触碰 `dist/data`、`dist/.deepfin-runtime`；旧 `win-unpacked-0.5.2`/锁住的旧 `win-unpacked` 删不掉跳过并说明。
- 文档：CHANGELOG [0.5.3]、docs/RELEASE_NOTES_v0.5.3.md、README、README-user（v0.5.3，标题锚点不变）、docs/API.md、docs/FRONTEND.md §24、docs/DEVELOPMENT.md §30、docs/DESKTOP.md §23、structure 新增 5 + 增补 21、structures.md（177 份）。