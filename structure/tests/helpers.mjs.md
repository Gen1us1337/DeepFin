# tests/helpers.mjs

## 职责
测试公共设施：临时数据目录启动完整 app（端口 0）、HTTP 调用辅助、任务轮询、SSE 读取、书籍夹具（TXT/EPUB 构造）、本地 mock 上游（OpenAI 兼容 LLM/Embedding/Image、SSE 流式）与口味分析 mock 处理器、确定性 embedding 向量。模块加载时调用 `setFsyncEnabled(false)`（仅测试环境，关闭 fsync 保留原子 rename）以适配慢磁盘。

## 导出与签名
- 常量：`ROOT`（项目根）、`TMP_ROOT = tests/.tmp`、`silentLogger`（无输出 logger，接口与 `createLogger` 一致）、`SAMPLE_TXT`（约 1100 字 3 章中文示例文本，供管线/API 测试导入）。
- `sleep(ms) -> Promise<void>`；`makeTempDir(prefix='case') -> Promise<string>`（在 `tests/.tmp/` 下 `mkdtemp`）。
- `async startTestApp({ env = {}, dataDir, fetchImpl, rootDir = ROOT, publicDir } = {}) -> { app, base, api, dataDir, close, info }`
  - `createApp({rootDir, dataDir, publicDir, env, fetchImpl, logger: silentLogger})` + `app.start({port:0})`。
  - `api(pathname, { method='GET', body, headers={}, token, raw=false } = {}) -> Promise<{res, status, body, text}>` — 自动 JSON 序列化（非 raw 且非 Buffer/string），`token` 加 `Authorization: Bearer`；解析 JSON 响应（`body`）与原始文本（`text`）。
  - `close({rm=true})` — `app.close()` 并在 `rm` 时删除临时目录。
- `async waitForTask(api, taskId, { timeoutMs=20000, intervalMs=20 }) -> task` — 轮询 `GET /tasks/:id` 直到 `completed|failed|interrupted`；超时抛错（带最后状态/阶段）。
- `async waitUntil(fn, { timeoutMs=5000, intervalMs=15, label='condition' })` — 轮询条件。
- `async readSse(url, { token, timeoutMs=8000, until, headers={} } = {}) -> { status, events, contentType, text?, aborted? }` — 用 fetch 读 SSE 流（AbortController 超时），解析 `event:`/`data:` 帧为 `{event, data}` 数组；`until(events)` 为真即停止；`token` 放 `?token=`；非 2xx/无 body 返回 `{status, events, text, contentType}`。
- `makeEpubBuffer({ title='测试之书', author='某作者', chapters=[{title, paragraphs|content}], useNcx=false, withNav=true, nestedNcx=false }) -> Buffer` — 构造最小合法 EPUB ZIP：`mimetype`、`META-INF/container.xml`、`OEBPS/content.opf`（metadata/manifest/spine）、可选 `nav.xhtml`、`toc.ncx`（可嵌套 navPoint）、`ch1.xhtml…`（XHTML 章节，h1 + p 段落）。
- `escapeXml(s) -> string`。
- `async startMockUpstream(handler, { state = {} } = {}) -> { port, origin, baseUrl, requests, setHandler(fn), close() }` — 本地 `127.0.0.1:0` HTTP 服务；读取请求体（JSON 解析到 `body`，原始 `raw`），记录 `{method, path:req.url, url, headers, body, raw}`；`handler(rec, {requests, res, state})` 返回 `{status?, headers?, body?|raw?|contentType?|sse?: string[], delayMs?}` 或 `undefined`（自行写 `res`）；`sse` 自动按 SSE 帧输出并以 `data: [DONE]` 结束；异常返回 500 JSON。`setHandler` 可切换 handler（用于多阶段测试）；`close()` 关闭连接与服务。
- `chatBody(content, { model='mock-model', finish='stop', usage } = {}) -> object` — chat.completion 响应信封。
- `mockEmbeddingVector(text) -> number[]` — 12 维确定性向量（词表 `['修罗场','船票','雾','克制','对白','等待','悬疑','打斗','甜宠','回信','灯塔','海鸟']` 出现次数 + 0.05，L2 归一化）。
- `modelEnv(upstream) -> object` — 生成测试 env：`LLM_BASE_URL/API_KEY('test-llm-key-123456')/MODEL('deepseek-flash')/MODEL_PRO`、`IMAGE_*`（`image-main`/`image-fallback`）、`EMBEDDING_*`（`bge-m3-mock`），均指向 `upstream.baseUrl`。
- `createTasteMockHandler({ state = {} } = {}) -> { handler, state }` — 按提示词类型（`SYSTEM_WORD_ANALYST` / `SYSTEM_REDUCER` / `SYSTEM_GLOBAL` 等特征串）返回含真实引文的 01/02/03 JSON；embedding 用 `mockEmbeddingVector`；`state` 计数 `mapCalls/reduceCalls/globalCalls/embedCalls`、`lastMapPrompts`、开关 `invalidFirstMap`（首次 map 返回不存在引文）、`invalidAlwaysMap`、`failEmbedding`。

## 调用方式 / 参数 / 返回
```js
import { startMockUpstream, createTasteMockHandler, startTestApp, modelEnv, waitForTask } from './helpers.mjs';
const state = {};
const upstream = await startMockUpstream(createTasteMockHandler({ state }).handler);
const ctx = await startTestApp({ env: modelEnv(upstream) });
const r = await ctx.api('/api/v1/books/import?filename=a.txt', { method:'POST', body: Buffer.from(SAMPLE_TXT,'utf8'), raw:true, headers:{'Content-Type':'text/plain'} });
const started = await ctx.api(`/api/v1/books/${r.body.data.book.id}/analyze`, { method:'POST', body:{} });
const task = await waitForTask(ctx.api, started.body.data.taskId);
await ctx.close(); await upstream.close();
```
各测试文件均从此模块导入；不参与 `node --test` 发现（非 `*.test.mjs`）。

## 依赖
`../src/app.js`（`createApp`）、`../src/core/zip.js`（`createZip`）、`../src/core/atomic.js`（`setFsyncEnabled`）；Node 内置 `http`、`fs/promises`、`path`、`url`。被 `tests/core.test.mjs`、`books.test.mjs`、`settings.test.mjs`、`plugins.test.mjs`、`models.test.mjs`、`retrieval.test.mjs`、`pipeline.test.mjs`、`api.test.mjs` 使用（`real-api.mjs` 不使用本模块，避免关闭真实运行的 fsync）。

## 数据流
测试准备 → `makeTempDir` 建立 `tests/.tmp/<case>-xxx` → `createApp` 在该目录写入/读取数据 → `startMockUpstream` 截获适配器 HTTP 调用并返回脚本化响应 → 断言 → `close()` 关闭服务/连接/删除临时目录。`createTasteMockHandler` 的 01 响应引文从提示词里的块原文动态截取（`firstSentences`），因此可通过真实校验；02 从 01 抽取 JSON 中取引文；03 返回固定结构（含 books 计数、用户补充标记）。

## 示例
```js
const { handler, state } = createTasteMockHandler({ state: { invalidFirstMap: true } });
const up = await startMockUpstream(handler);
// 首次 map 故意返回无效引文 → 校验丢弃 → analyzer 重试 → 第二次合法 → state.mapCalls === 2
```

## 限制 / 备注
- mock 处理器用系统提示词的独特中文句子识别 01/02/03；若改动 `src/taste/prompts.js` 的 base 常量开头，需要同步 mock 的识别串（schema 提示追加不影响）。
- `startMockUpstream` 的 handler 异常返回 500 JSON（`{error:{message}}`）便于测重试/降级；`slow` 响应可用 `await sleep()` 在 handler 内实现。
- 测试 helpers 关闭全局 fsync：只影响测试进程；`tests/smoke/real-api.mjs` 直接使用 `createApp`，不加载本模块。
- `readSse` 的 `until` 回调若抛错，异常会从 `readSse` 抛出（实际使用中 `until` 只做判断）；超时返回 `{status:200, events, aborted:true}` 不抛错。

## 里程碑 2 增补
- `startTestApp`：默认把 `DEEPFIN_DISABLE_UPDATE_CHECK:'1'` 合并进 env（避免测试访问 GitHub）；调用方可用 `env` 覆盖为 `'0'`（更新检查测试）或显式传 `fetchImpl`。
- 新增 `createCreativeMockHandler({state})`：创作引擎 mock 上游（与 `startMockUpstream` 配合，接口同 `createTasteMockHandler`）。按 system 特征识别并响应：04 大纲（按「预计 N 章」生成 N≤6 章，人物 林晚/周叙白，伏笔 3，世界观）、05 章节（含首行 `## 第 N 章 标题` 与用户要求回声）、08 编辑（续写/重写/扩写按目标字数补足/润色）、06 自检（`state.consistencyMode ∈ ok|suggest|needs|blocking`，quote 取正文首行前 16 字）、07 人物（林晚/周叙白 + 新人物沈青 + 1 条建议）、09 口吻（`【报告|对话·<人设名>】<原内容>`）、故事圣经增量（含 relations/时间线/伏笔/世界条目/摘要）、对话回复；`OK` 回复；其余 chat 提示词交给内部 taste mock 兜底（`state.tasteState`）；处理 `/v1/embeddings`、`/v1/images/generations`（`state.imageRejectSizes` 返回 400、`state.imageFail` 返回 500、否则返回 1×1 PNG b64 固定 base64）与 `/v1/models`。
- 计数：`outlineCalls, chapterCalls, editCalls, editOps[], consistencyCalls, personaCalls, characterExtractCalls, bibleUpdateCalls, chatReplyCalls, imageCalls, imageSizes[], imageRejectSizes[], imageFail`；记录 `lastChapterPrompts / lastEditPrompts / lastPersonaPrompts`（shape `{sys,user}`）。
- 新增 `countChatCalls(requests, systemPart)`：按 system 片段统计 mock 收到的 chat 请求数。
- 既有 `createTasteMockHandler`、`startMockUpstream`、`modelEnv`、`waitForTask`、`waitUntil`、`readSse`、`sleep`、`SAMPLE_TXT`、EPUB 夹具等保持不变。

## 里程碑 3 增补
- `waitForTask(client, base, id, { timeoutMs })` 的终态判断新增 `'cancelled'`（`completed/failed/cancelled` 均返回 task），供 `tests/frontend-api.test.mjs` 等待取消任务。
- `startTestApp` 默认环境继续 `DEEPFIN_DISABLE_UPDATE_CHECK:'1'`；支持传入 `fetchImpl`（转发到全局 fetch，用于 UI 自测 mock 更新检查）。
- 供浏览器/桌面自测复用：`createCreativeMockHandler({state})`（含口味分析 mock 回退、embedding、模型列表、状态计数）、`modelEnv(base)`、`startMockUpstream(handler,{state})`、`startTestApp({env, fetchImpl})` 返回 `{app, base, api, dataDir, close, info}`、`ROOT`、`sleep`。

---

## 里程碑 5 增补
- import `node:fs`；`MOCK_PNG_B64` 改为读取 `build/icon.png`（256×256 可见 PNG，3421 字节；缺失回退 1×1）→ mock 画图返回可见图片，E2E 生成图/截图可见，且 `width/height=256`、`bytes=3421`。
- `createCreativeMockHandler` state 新增：`sceneCalls`（画面情节描述调用次数）、`lastScenePrompts`（`{sys,user}` 列表）、`lastImagePrompts`（`{prompt,negative,model,size}` 列表；在 `/v1/images/generations` 分支记录）。
- 新增场景描述 mock 分支（在 OK 探活之后、04 大纲之前）：`sys.includes('你是一位小说插画分镜策划')` → `sceneCalls++`；根据 user 中 `【用户当前的画面描述（最高优先）】`（自由创作）或 `姓名/定位：` + `【用户补充想法…】`（人物模式）拼出 100~160 字中文画面描述（保留用户想法/描述核心、含人物名或动作/服饰/环境/光线/构图），以纯文本 `chatBody(text)` 返回（不是 JSON）。
- 既有分支/计数（outlineCalls/chapterCalls/editCalls/editOps/consistencyCalls/characterExtractCalls/bibleUpdateCalls/chatReplyCalls/imageCalls/imageSizes/imageRejectSizes/imageFail）不变；`tests/projects-api.test.mjs` 中对 mock 生图字节数的断言改为 `> PNG_1X1.length`。

---

## v0.2.0 阶段 2 增补（mock 上游：逐章 / 逐章总评 / style.fit）
- 'createTasteMockHandler' 初始 state 新增 'chapterCalls, chapterReduceCalls, styleFitCalls, chapterInflight, chapterMaxInflight'（保留外部预设的 chapterDelayMs / chapterFailCounts / chapterInvalidCounts 等）；Embedding mock 响应加 'usage.prompt_tokens = inputs.length*8'。
- 新分支（位于 OK 握手之后）：
  - '文风审校'（style.fit）：可选 'state.styleFitFail'（500）；'lastStyleFitPrompts' 记录；返回 '{score: state.styleFitScore ?? 76, subScores:[{dimension:'句法节奏',score:78,comment},{dimension:'对话风格',score:74,comment}], reasons:[2 条]}'。
  - '你是一位严谨的小说逐章分析师'：'chapterCalls++'、并发计数（'chapterInflight/chapterMaxInflight'）、'chapterDelayMs' 延迟；解析 user 的 '=== 章节 index=N | label ===' 块；'chapterFailCounts[index]' 递减并返回 500；'chapterInvalidCounts[index]' 递减时该章首条引文换成无效文本（触发降级/重试）；每章返回 '{index,title:'<label>',summary,sceneType:/引号/→对话否则氛围,plotPoints 3 条,characters:[林晚,周叙白],plotTypes:[克制留白],style 2 条,structure 1 条,cautions 1 条,quotes 3 条(文笔/情节/场景 tag),anchor}'；'lastChapterPrompts' 记录。
  - '逐章分析记录' + '小说口味分析师'：'chapterReduceCalls++'、'lastChapterReducePrompts'；'chapterReduceFailCount' 可返回 500；解析 user 中 JSON 数组；从所有记录 quotes/anchor 收集有效原句（source 归到对应章），返回完整档案（overall/style×2/structure/content/avoids/plot_type_profiles + 'style_scores' 10 维（第 3 维 weight 1.5、evidence、quotes）+ 'pov_styles' 林晚(character) 与 第三人称限知(pov)，examples 过滤为有中文且非「未找到可用引文」）。
- 'createCreativeMockHandler' 未识别提示词仍回退内部 taste mock（其 state 在 'state.tasteState'），所以创作 E2E 的逐章/style.fit 计数需读 'state.tasteState'。
- 旧整本 mock（01 分块/02 汇总/03 全局）与创作 mock（04–09、圣经、画图、场景描述等）输出未改。

---

## v0.2.0 阶段 3 增补（mock 上游：AI 关键词建议 keywords.suggest）
- `createTasteMockHandler` 初始 state 新增：`keywordSuggestCalls=0`、`lastKeywordSuggestPrompts=[]`（`{sys,user}` 列表）；可外部预设 `keywordSuggestFail`（返回 500）、`keywordSuggestKeywords`（自定义候选数组）、`keywordSuggestBadJson`（返回非 JSON 文本，触发 `MODEL_BAD_RESPONSE`）。
- 新分支（位于 OK 握手之后、style.fit 之前）：`sys.includes('检索策略助手')` → `keywordSuggestCalls++`、记录 prompt；`keywordSuggestFail` → 500；`keywordSuggestBadJson` → 纯文本；否则返回 10 个默认候选：当众(3)/对峙(3)/难堪(2)/醋意(2)/冷笑(2)/沉默(2)/修罗场(3)/打脸(2)/目光(1)/转身(1)（带 `reason`），用 `chatBody(JSON.stringify({keywords}))` 包装。
- `createCreativeMockHandler` 内嵌的 taste mock 仍挂在 `state.tasteState`，其 `keywordSuggestCalls/lastKeywordSuggestPrompts` 供浏览器 E2E 断言。旧分支与计数不变。

---

## v0.2.1 增补（mock 上游：逐章总评输出预算耗尽）
- `createTasteMockHandler({state})` 的逐章总评分支在 `chapterReduceFailCount` 之后新增 `state.chapterReduceTruncateCount`：>0 时递减并返回 HTTP 200 `chatBody('', {model, finish:'length', usage:{prompt_tokens:39059, completion_tokens:8192, total_tokens:47251, completion_tokens_details:{reasoning_tokens:8192}}})`，模拟思考型模型耗尽 `max_tokens` 后 content 为空/截断且 usage 含 reasoning_tokens。
- 用途：`tests/chapter-analysis-v2.test.mjs` v0.2.1 用例（1 次截断→32768/high 失败→65536/none 兜底成功；2 次截断→总评失败 lastRun/错误 details/状态一致，随后重试成功）；`tests/ui/real-ui.mjs` 总评失败状态步骤。
- 其余 mock 行为/字段不变。

## v0.3.0 增补（mock 控键 / usage / 正则适配）
- createTasteMockHandler 章节 mock：返回 v0.3.0 紧凑 schema（summary/plotPoints/characters/plotTypes/style/structure/cautions/quotes 2 条/anchor，不返回 title）；usage 默认由 state 控制：chapterPromptTokens=1200、chapterCompletionTokens=300、chapterCacheHitTokens=700、chapterCacheMissTokens=500、chapterReasoningTokens=0，返回 prompt_cache_hit_tokens/prompt_cache_miss_tokens/completion_tokens_details.reasoning_tokens。
- 新增 state 控键：chapterOmitCounts（按 index 的剩余省略次数，用于缺章单独重试测试）、chapterContentFilterCount（首轮返回 finish=content_filter 空内容）、chapterEmptyCount（返回 finish=length 空内容）；保留 chapterInvalidCounts/chapterFailCounts/chapterDelayMs/chapterCalls/chapterReduceCalls 等；移除旧 chapterIncludeExtra 分支。
- createCreativeMockHandler：mockExtract 改为取最后一次匹配 /用户当前要求[^：\n]*：([^\n]*)/；本章大纲正则改为 /本章大纲[^：\n]*：([^\n]+)/；编辑 mock 的待处理正文边界先找 \n\n用户当前要求（新布局中位于正文与请执行之间），找不到再找 \n\n请执行「；对话回复 mock 正则适配“用户消息（位于末尾）：”。
- 新增导出/行为不变：startMockUpstream、startTestApp、modelEnv、makeTempDir、waitForTask、SAMPLE_TXT、silentLogger 等。

## v0.5.0 增补
- mock 创意处理器 08 编辑：待处理正文定位由固定 `待处理正文：\n` 改为按「待处理正文」标题行后的第一个 `：\n` 截取（适配 v0.5.0「待处理正文（续写时以最后约 1200 字为衔接重点）：」标题，继续按 `\n\n用户当前要求` / `\n\n请执行「` 结束）；润色/重写/扩写/续写返回结构不变。

## v0.5.2 增补（创作 mock 支持对话工具脚本）
- `createCreativeMockHandler` 新增 state：`chatToolRounds: 0`、`lastChatToolMessages: []`、`chatToolScript: state.chatToolScript || []`。
- 新增分支：当系统提示词含「【可用方法与使用教程」时（`CHAT_TOOLS_SYSTEM`），每次调用 `chatToolRounds++` 并把当前 messages（role/content 截断 6000 字）记入 `lastChatToolMessages`；从 `state.chatToolScript` 队列 shift 下一条脚本作为响应（对象 → JSON.stringify；字符串原样）；队列空时返回 `{tool:'finish',args:{reply: state.chatToolFinishReply || '已按你的要求处理完成。'}}`。原有「创作对话助手」轻量回复分支保持在它之后，不受影响。
- 用于 `tests/chat-tools.test.mjs` 脚本化模拟「读→改大纲/改圣经→最终回复」与非法工具/坏参数。

## v0.5.3 增补
- 新增 `mockHandoffCard(extra='')`：返回固定交接卡文本（含章节时间地点/人物状态/欠账承诺/未结悬念/下一章承接点/注意事项）；05 小说写手 mock 在正文后追加该卡；08 小说编辑 mock 四种操作（续写/扩写/润色/重写）输出后也追加该卡（正文仍从 split 前取，测试断言内容不变）。
- 新增全量圣经更新 mock 分支（先于旧单章 JSON 分支）：当 system 含 `<<<BIBLE_FULL_UPDATE>>>` 时，state.bibleFullCalls++、state.lastBibleFullPrompt={sys,user}；`state.bibleFullBadFormat` 为真返回非格式文本；否则按 user 中「第 N 章《」生成固定格式文本（章节摘要 1..已写章号、人物更新林晚、新人物老邮差、时间线、伏笔 advanced、世界观雾港邮局、全书摘要，包裹两个标记）。
- 旧故事圣经单章 JSON mock 与 state.bibleUpdateCalls 保留（旧 update 按钮/接口测试使用）。

