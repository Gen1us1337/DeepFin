# 对外本地 API 文档（docs/API.md）

知鱼 DeepFin 的全部功能都通过本机 HTTP API 暴露，供未来前端与其它本机应用（Node、Python、桌面脚本等）直接对接。

- **Base URL**：`http://127.0.0.1:8787/api/v1`（端口可在 `data/settings.json` 的 `server.port` 或 `.env.local` 的 `PORT` 修改；默认 8787）
- **服务范围**：只监听 `127.0.0.1`（IPv4 回环）；没有 CORS 头（同源使用，跨源写请求会被 `Origin` 校验拒绝）。
- **格式**：除导入/上传使用原始字节或 `multipart/form-data` 外，其余均为 JSON（UTF-8）。
- **接口变更**：本文件随代码同步维护；所有错误码以 `src/core/errors.js` 的 `ErrorCodes` 为准。

---

## 1. 通用约定

### 1.1 响应包裹

```json
// 成功
{ "ok": true, "data": { "...": "..." } }

// 失败（HTTP 状态码非 2xx，或个别“测试类”端点在 data 内返回 ok:false，见各端点）
{ "ok": false, "error": { "code": "BOOK_NOT_FOUND", "message": "书籍不存在", "details": { "id": "b_xxx" } } }
```

- `error.message` 为面向用户的中文说明；`error.details` 可选，结构随错误码而定（**绝不包含密钥原文**）。
- 所有 API 响应带 `Cache-Control: no-store` 与安全头（`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: no-referrer`、`Cross-Origin-Resource-Policy: same-origin`、`Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`）。

### 1.2 主机、来源与鉴权

1. **Host 校验**：`Host` 头必须是 `127.0.0.1`、`localhost` 或 `[::1]`（可带端口），否则 `403 FORBIDDEN_HOST`。防止 DNS rebinding。静态页同样校验。
2. **同源校验**：非 GET/HEAD 的 API 请求若带 `Origin` 头，`Origin` 的 host 必须等于请求 `Host`，否则 `403 FORBIDDEN_HOST`。
3. **API Token（默认关闭）**：
   - 开启方式：`PUT /api/v1/settings`，body `{ "apiToken": { "enabled": true, "token": "至少8位且不含空白" } }`。
   - 开启后除 `GET /api/v1/health` 外的全部 `/api/v1/*` 都需要 `Authorization: Bearer <token>`；否则 `401 UNAUTHORIZED`。
   - 仅对 **GET 的 SSE 路径**（`/api/v1/events`、`/api/v1/tasks/:id/events`）额外允许 `?token=<token>`（EventSource 不能自定义请求头）。
   - Token 只可写不可读：`GET /settings` 只返回 `apiToken.tokenConfigured` 与 `tokenMasked`，`token` 字段恒为 `""`。关闭 token 保护时 token 仍保留在本地设置中，`tokenConfigured` 仍为 true。
4. 本里程碑不启用 CORS；如从浏览器其它 origin 调用会被浏览器拦截（本机应用/脚本不受影响）。

### 1.3 请求体上限

| 场景 | 上限 |
|---|---|
| 设置 PUT | 256 KB |
| 大多数 JSON body（books PATCH、analyze、taste supplement/rebuild/embed、models test、market install 等） | 64 KB |
| 导入书籍（raw 或 multipart） | `security.maxImportBytes`（默认 50 MB；multipart 额外允许 1 MB 开销） |
| 上传插件 zip（`/plugins/upload`） | 20 MB（multipart 允许 21 MB） |

超出返回 `413 PAYLOAD_TOO_LARGE`（`details.limit`）。

### 1.4 分页与查询

- `limit`/`offset` 若提供必须为非负整数；各端点的 `limit` 上限见说明。不合法 → `400 VALIDATION_ERROR`。
- 布尔查询参数：`1/true/yes/on` 为真，其余为假（`includeSample`）。
- 字符串 ID 在路由中 URL 解码；HTML 页面/客户端渲染文本时请使用转义（占位页全部使用 `textContent`）。

### 1.5 时间与 ID

- 时间均为 ISO 8601 UTC 字符串（如 `2026-12-27T05:35:15.620Z`）。
- ID 形如：书籍 `b_<ts36>_<hex>`、任务 `t_<ts36>_<hex>`、例句 `ex_…`。任务 ID 与书 ID 在各自作用域唯一。

### 1.6 错误码表

| code | HTTP | 触发场景 / 说明 |
|---|---|---|
| `BAD_REQUEST` | 400 | 请求体不是合法 JSON、缺少 multipart boundary、URL 非法等 |
| `VALIDATION_ERROR` | 400 | 字段类型/范围/枚举/长度校验失败（`details.field` 指出字段） |
| `UNAUTHORIZED` | 401 | 需要或错误的 API Token |
| `FORBIDDEN_HOST` | 403 | Host 不在白名单 / 跨源写请求 / `Host` 缺失或畸形 |
| `NOT_FOUND` | 404 | API 路径不存在或静态资源不存在 |
| `METHOD_NOT_ALLOWED` | 405 | 路径存在但方法不允许；响应带 `Allow` 头 |
| `PAYLOAD_TOO_LARGE` | 413 | 请求体/文件/插件包超过上限（`details.limit`） |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | 导入使用了 `application/json` 等不支持的 Content-Type |
| `INTERNAL_ERROR` | 500 | 未归类的服务器异常（细节只进日志） |
| `DATA_CORRUPT` | 500 | 本地数据文件损坏无法解析（如 `profile.json`） |
| `MODEL_NOT_CONFIGURED` | 400 | 未配置文本模型（或画图模型）API Key/地址/模型；`details.setting` 指向 `textModel.apiKey` / `imageModel.apiKey` |
| `EMBEDDING_NOT_CONFIGURED` | 400 | 未配置 embedding 或 `embedding.provider='local'`，却请求向量能力（vector 检索、`/taste/embed`、embedding 测试） |
| `MODEL_AUTH_FAILED` | 502 | 上游 401/403（密钥错误或无权限） |
| `MODEL_RATE_LIMITED` | 429 | 上游 429（限流/额度） |
| `MODEL_TIMEOUT` | 504 | 上游请求超时/被取消 |
| `MODEL_NETWORK_ERROR` | 502 | 连接上游失败/读取响应失败 |
| `MODEL_BAD_REQUEST` | 400 | 上游 400/404/422（参数被拒绝） |
| `MODEL_UPSTREAM_ERROR` | 502 | 上游 5xx/其它异常状态 |
| `MODEL_BAD_RESPONSE` | 502 | 上游返回结构异常、空内容、JSON 无法解析、向量维度不一致等 |
| `BOOK_NOT_FOUND` | 404 | 书籍不存在或 id 非法 |
| `CHAPTER_NOT_FOUND` | 404 | 章节索引不存在 |
| `IMPORT_FAILED` | 400 | 空文件、无有效章节、TXT 无文本、解析失败等导入失败 |
| `EPUB_INVALID` | 400 | EPUB 不是有效 ZIP、缺 OPF/container、spine 为空等 |
| `FORMAT_UNSUPPORTED` | 415 | 不支持的扩展名/格式（如未安装插件时的 `.md`、未知 `.xyz`） |
| `FORMAT_INVALID` | 400 | 格式注册参数不合法（插件注册时） |
| `FORMAT_CONFLICT` | 409 | 格式 id 或扩展名冲突（插件注册时） |
| `FORMAT_PLUGIN_REQUIRED` | 415 | `.pdf`/`.docx` 需安装插件；`details: {extension, formatName, pluginId, code:'PLUGIN_REQUIRED'}`，`message` 含“需安装插件”提示 |
| `PROFILE_NOT_FOUND` | 404 | 书还没有口味档案/报告（尚未分析成功） |
| `ANALYSIS_IN_PROGRESS` | 409 | 该书已有运行/排队中的分析任务；或该书正在分析时尝试删除；或已有运行中的「我的口味」重建任务；`details.taskId` |
| `ANALYSIS_FAILED` | 502 | 全部分块抽取失败，或 02 汇总多次尝试后仍失败（任务 `error.code` 亦如此） |
| `NO_ANALYZED_BOOKS` | 400 | 还没有已分析完成的真实书籍，无法归纳全局画像 |
| `VECTOR_INDEX_EMPTY` | 400 | `mode=vector`（或补建前）例句库没有与当前 embedding 模型匹配的向量 |
| `PLUGIN_NOT_FOUND` | 404 | 插件未安装 / 市场条目不存在 |
| `PLUGIN_INVALID_MANIFEST` | 400/422 | manifest 缺字段/字段非法；安装时 HTTP 400，加载时 HTTP 422 |
| `PLUGIN_INCOMPATIBLE_API` | 409 | 插件 `apiVersion` 主版本 ≠ 1 |
| `PLUGIN_LOAD_FAILED` | 422 | import/activate 失败、无 `activate`、入口缺失、格式注册冲突等；`details.pluginId`、`details.causeCode` |
| `PLUGIN_NOT_AVAILABLE` | 409/404 | 市场占位条目（`available:false`，409）；本地/远端插件包下载失败（404 或 502） |
| `PLUGIN_INSTALL_FAILED` | 400/409/413/422 | ZIP 非法、缺 manifest/入口、路径穿越、id 不一致/已安装（409）、解压失败、安装后启用失败（回滚） |
| `MARKET_UNAVAILABLE` | 502 | 注册表地址未配置、本地文件不存在、HTTP 非 2xx、网络失败/超时 |
| `MARKET_INVALID` | 502 | 注册表 JSON 非法、缺 `plugins` 数组、条目缺 id/name、`downloadUrl` 越出市场目录 |
| `TASK_NOT_FOUND` | 404 | 任务不存在（GET 或 SSE） |

> 上游错误在 `details` 中附带 `upstreamStatus` 与脱敏截断的 `upstreamMessage`（最多约 300 字符，密钥会替换为 `***`）。

---

## 2. SSE（Server-Sent Events）

### 2.1 事件帧

```
id: 42
event: progress
data: {"id":42,"type":"progress","channel":"book:b_xxx","ts":"2026-12-27T05:35:16.000Z","taskId":"t_xxx","taskType":"book_analysis","status":"running","progress":28,"stage":"extracting","message":"分块抽取 2/3（第 4–6 章）"}

```

- 注释行 `: connected`（订阅成功）与 `: ping <ms>`（每 15 秒心跳）。`retry: 3000`。
- `event` 取值：`ready`（连接就绪，仅 `/events`）、`snapshot`（任务快照，仅 `/tasks/:id/events`）、任务事件 `created` / `update` / `progress` / `completed` / `failed`。
- `data` 为 JSON 信封：公共字段 `id`（事件序号）、`type`、`channel`、`ts`、`taskId`、`taskType`、`status`、`progress`（0–100）、`stage`、`message`；`completed` 额外带 `result`；`failed` 额外带 `error`（`{code,message,details?}`）。
- 任务事件会同时发布到：`task:<taskId>`（必发）、`book:<bookId>`（任务 `meta.bookId`，若有）、`global`（`progress` 事件在任务 `meta.broadcastProgress === false` 时不发；`taste_rebuild` 即如此）。
- 连接断开：服务端在请求 `close` 时清理订阅；重连后不会补发历史事件——请以 `GET /tasks/:id` 轮询作为兜底，或连接 `/tasks/:id/events` 获取 `snapshot`。

### 2.2 端点

#### `GET /api/v1/events?channel=global|book:<id>|task:<id>`

通用频道订阅。`channel` 省略为 `global`；只接受 `global`、`book:<id>`、`task:<id>`（id 为 `[A-Za-z0-9_-]{3,80}`）。连接后立即收到：

```
event: ready
data: {"type":"ready","channel":"global","ts":"..."}
```

之后收到该频道的所有事件（直到断开）。错误：`400 VALIDATION_ERROR`（channel 非法）、`401 UNAUTHORIZED`（Token 开启且缺失/错误）。

#### `GET /api/v1/tasks/:id/events`

先校验任务存在（404 `TASK_NOT_FOUND`），然后订阅 `task:<id>` 并立即写 `event: snapshot`（`data: {type:"snapshot", taskId, task}`——完整任务对象），之后持续推送增量事件。适合“任务已结束才连接”的场景：`snapshot.task.status` 直接是 `completed/failed/interrupted`。

### 2.3 客户端示例

```js
// Node 18+：用 fetch 读 SSE（任务进度 + 完成）
const res = await fetch(`http://127.0.0.1:8787/api/v1/books/${bookId}/analyze`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
});
const { data } = await res.json();            // { taskId, status, task }
const ctrl = new AbortController();
const sse = await fetch(`http://127.0.0.1:8787/api/v1/events?channel=book:${bookId}`, { signal: ctrl.signal });
const reader = sse.body.getReader();
const decoder = new TextDecoder();
let buf = '';
for (;;) {
  const { value, done } = await reader.read();
  if (done) break;
  buf += decoder.decode(value, { stream: true });
  for (const frame of buf.split('\n\n').slice(0, -1)) {
    const line = frame.split('\n').find((l) => l.startsWith('data:'));
    if (!line) continue;
    const ev = JSON.parse(line.slice(5));
    if (ev.type === 'progress') console.log(ev.progress, ev.stage, ev.message);
    if (ev.type === 'completed' && ev.taskType === 'book_analysis') { ctrl.abort(); /* 读取 /profile */ }
    if (ev.type === 'failed') { ctrl.abort(); console.error(ev.error); }
  }
  buf = buf.slice(buf.lastIndexOf('\n\n') + 2);
}
```

```js
// 浏览器 EventSource（Token 开启时放到查询参数）
const es = new EventSource(`http://127.0.0.1:8787/api/v1/events?channel=book:${bookId}&token=${encodeURIComponent(token)}`);
es.addEventListener('progress', (e) => console.log(JSON.parse(e.data)));
es.addEventListener('completed', (e) => { console.log(JSON.parse(e.data)); es.close(); });
```

> 提示：`npm run smoke:real` 之外的测试都在本机 mock 上游上运行；SSE 实现在 `src/core/events.js` 与 `src/core/tasks.js`。

---

## 3. 系统

### `GET /api/v1/health`

无需 Token（即使 `apiToken.enabled` 也豁免）。响应 200：

```json
{ "ok": true, "data": {
  "status": "ok", "name": "DeepFin", "nameZh": "知鱼", "version": "0.1.0",
  "time": "2026-12-27T05:35:15.000Z", "uptimeSeconds": 123,
  "apiTokenRequired": false
} }
```

### `GET /api/v1/settings`

响应 200：`data: { settings, app: { name:"DeepFin", nameZh:"知鱼", version } }`。

`settings` 为生效设置的**公开视图**（密钥已脱敏）：

```json
{
  "server": { "port": 8787 },
  "textModel": { "provider": "deepseek", "baseUrl": "https://api.deepseek.com/v1", "model": "deepseek-flash", "proModel": "deepseek-v4-pro",
                 "apiKey": "", "apiKeyConfigured": true, "apiKeyMasked": "sk-****3456" },
  "imageModel": { "provider": "siliconflow", "baseUrl": "https://api.siliconflow.cn/v1", "model": "Tongyi-MAI/Z-Image-Turbo", "fallbackModel": "Kwai-Kolors/Kolors",
                  "apiKey": "", "apiKeyConfigured": true, "apiKeyMasked": "sk-****wxyz" },
  "embedding": { "provider": "siliconflow", "baseUrl": "https://api.siliconflow.cn/v1", "model": "BAAI/bge-m3",
                 "apiKey": "", "apiKeyConfigured": true, "apiKeyMasked": "sk-****abcd" },
  "retrieval": { "mode": "auto", "chunkTargetChars": 7000, "chunkMaxChars": 10000, "chunkOverlapChars": 350, "exampleLimit": 8 },
  "apiToken": { "enabled": false, "token": "", "tokenConfigured": false, "tokenMasked": "" },
  "autoUpdateCheck": true,
  "theme": "light",
  "market": { "registryUrl": "examples/market/registry.json" },
  "analysis": { "temperature": 0.2, "maxMapRetries": 1, "updateGlobalByDefault": true },
  "security": { "maxImportBytes": 52428800, "maxJsonBytes": 2097152 }
}
```

### `PUT /api/v1/settings`

请求体：设置补丁（仅需包含要修改的节/字段；可嵌套部分更新）。未知节/字段 → `400 VALIDATION_ERROR`。响应同 `GET /settings`。

```json
{
  "theme": "dark",
  "retrieval": { "mode": "local", "exampleLimit": 6 },
  "textModel": { "model": "deepseek-flash" },
  "apiToken": { "enabled": true, "token": "my-local-token-123" }
}
```

校验规则摘要：
- `server.port`：1–65535 整数（修改后需重启服务生效）。
- `textModel.provider` 非空 ≤40；`baseUrl` 为空或 http(s) URL；`model` 非空 ≤200；`proModel` ≤200；`apiKey` ≤500。
- `imageModel` 同上并多 `fallbackModel`（可空 ≤200）。
- `embedding.provider ∈ siliconflow | custom | local`；`baseUrl` http(s) 或空；`model` ≤200；`apiKey` ≤500。
- `retrieval.mode ∈ auto | local | vector`；`chunkTargetChars 1500–30000`、`chunkMaxChars 2000–40000`、`chunkOverlapChars 0–2000`、`exampleLimit 1–50`；跨字段：`chunkMaxChars ≥ chunkTargetChars`、`chunkOverlapChars < chunkTargetChars`。
- `apiToken.enabled` 布尔；`apiToken.token` 为空/`"__KEEP__"`/≥8 位且无空白；启用时生效 token 必须 ≥8 位。
- `market.registryUrl` 字符串 ≤2000。
- `analysis.temperature 0–1.5`；`maxMapRetries 0–3`；`updateGlobalByDefault` 布尔。
- `security.maxImportBytes 1024–524288000`；`maxJsonBytes 1024–52428800`。
- `theme ∈ light | dark | system`；`autoUpdateCheck` 布尔。

**密钥更新语义**（`textModel.apiKey`、`imageModel.apiKey`、`embedding.apiKey`、`apiToken.token`）：
- 字段**省略**或值为 `"__KEEP__"` → 保持原值（来自 env 或之前保存的值）。
- 值为 `""` → 清空，并在 `data/settings.json` 记录空串（覆盖 `.env.local`）。
- 非空字符串 → 保存新值。
- 响应/GET 永远只返回 `apiKey: ""` + `apiKeyConfigured/apiKeyMasked`（apiToken 为 `tokenConfigured/tokenMasked`，掩码形如 `sk-****3456` 或 `****`）。

错误：`400 VALIDATION_ERROR`、`413 PAYLOAD_TOO_LARGE`、`400 BAD_REQUEST`（非 JSON/非对象）。

### `GET /api/v1/formats`

响应 200：

```json
{ "ok": true, "data": {
  "formats": [
    { "id": "txt", "name": "TXT 文本", "extensions": ["txt"], "source": "builtin", "pluginId": null },
    { "id": "epub", "name": "EPUB 电子书", "extensions": ["epub"], "source": "builtin", "pluginId": null }
  ],
  "pluginRequired": [
    { "extension": "pdf", "name": "PDF", "pluginId": "deepfin.pdf", "message": "需安装插件：PDF 原生解析不在 DeepFin 内置范围，请到插件市场安装 PDF 解析插件（当前为占位条目，解析实现将在后续插件中提供）。" },
    { "extension": "docx", "name": "DOCX", "pluginId": "deepfin.docx", "message": "…" }
  ],
  "maxImportBytes": 52428800,
  "maxJsonBytes": 2097152
} }
```

已启用插件注册的格式会出现在 `formats`（`source:"plugin"`、`pluginId`）。

---

## 4. 书库

书籍 meta（`book`）字段：

```json
{
  "id": "b_my5eplr5_febdd015d6", "title": "雾港来信", "author": "林晚", "format": "txt", "formatName": "TXT 文本",
  "pluginId": null, "extension": "txt", "originalFilename": "雾港来信.txt", "sourceFile": "source.txt",
  "size": 3537, "charCount": 1104, "chapterCount": 3, "encoding": "utf-8", "warnings": [],
  "importedAt": "2026-12-27T05:35:15.000Z", "updatedAt": "2026-12-27T05:35:15.000Z",
  "status": "pending", "sample": false, "tags": [],
  "analysis": { "lastAnalyzedAt": null, "supplement": "", "model": null, "overall": "", "activeTaskId": null, "lastError": null, "degraded": false, "globalUpdate": null }
}
```

`status`：`pending`（未分析/分析失败且无档案）→ `analyzing` → `analyzed`；若已有旧档案而再次分析失败会回到 `analyzed`（保留旧档案，`analysis.lastError` 记录失败原因）。

### `POST /api/v1/books/import`

导入书籍。两种上传方式：

1. **multipart/form-data**：文件字段 `file`（可附带文本字段 `title`、`author`、`format`）；`filename` 取自上传文件名。`Content-Type: multipart/form-data; boundary=…`。
2. **原始字节**：`Content-Type: application/octet-stream`（或 `text/plain` 等非 JSON/非 multipart），body 为文件原始字节；文件名/标题/作者/格式通过查询参数给出：`?filename=书名.txt&title=标题&author=作者&format=txt`（`filename` 至少要有正确扩展名；省略 `filename` 时按 `book.<format||bin>` 处理）。

响应 201：`data: { book }`（解析后的书名/作者：请求显式传入 > 解析结果 > 文件名）。

错误：`415 FORMAT_PLUGIN_REQUIRED`（.pdf/.docx 需安装插件；详见错误码表）、`415 FORMAT_UNSUPPORTED`、`415 UNSUPPORTED_MEDIA_TYPE`（`application/json` 导入）、`413 PAYLOAD_TOO_LARGE`、`400 IMPORT_FAILED` / `EPUB_INVALID` / `VALIDATION_ERROR`（multipart 缺文件字段）、`404` 无。

```js
// Node fetch：原始字节 + query 标题
const buf = fs.readFileSync('雾港来信.txt');
const r = await fetch(`http://127.0.0.1:8787/api/v1/books/import?filename=${encodeURIComponent('雾港来信.txt')}&title=${encodeURIComponent('雾港来信')}`, {
  method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: buf,
});
const { data } = await r.json(); // data.book

// 浏览器：FormData（字段 file）
const fd = new FormData(); fd.append('file', fileInput.files[0]); fd.append('title', '书名');
await fetch('http://127.0.0.1:8787/api/v1/books/import', { method: 'POST', body: fd });
```

### `GET /api/v1/books`

查询：`status`（可选，精确匹配）、`q`（可选，书名/作者包含，大小写不敏感）、`limit`（1–500，默认 100）、`offset`（默认 0，≥0）。
响应 200：`{ total, items: [book…] }`（按 `importedAt` 倒序）。列表项是完整 meta（不含章节正文）。

### `GET /api/v1/books/:id`

响应 200：`{ book, hasProfile, profileSummary }`。`profileSummary` 无档案时为 `null`，否则：

```json
{ "overall": "你偏爱……", "updatedAt": "…", "styleCount": 4, "structureCount": 3, "contentCount": 3, "avoidCount": 2,
  "plotTypes": ["克制留白", "悬疑反转"], "degraded": false, "sample": false, "warningsCount": 0 }
```

错误：`404 BOOK_NOT_FOUND`。

### `PATCH /api/v1/books/:id`

请求体（至少一个字段；未知字段 → 400）：

```json
{ "title": "新书名", "author": "新作者", "tags": ["雾港", "克制"], "analysis": { "supplement": "我特别看重……" } }
```

- `title`：1–200 字符（trim 后非空）；`author`：≤120 字符（可空）；`tags`：≤30 个字符串、每个 ≤30 字符（trim、去重、去空）。
- `analysis.supplement`：≤4000 字符，可空（清除）。`analysis` 下其它字段不允许修改。
- 响应 200：`{ book }`。错误：`400 VALIDATION_ERROR`、`404 BOOK_NOT_FOUND`。

### `DELETE /api/v1/books/:id`

删除书目录（含档案/报告）并删除该书在例句库的全部例句；会保留全局画像中的历史来源记录。
错误：`404 BOOK_NOT_FOUND`；该书有运行/排队中的分析任务时 `409 ANALYSIS_IN_PROGRESS`（`details.taskId`）。
响应 200：`{ deleted: true, id }`。

### `GET /api/v1/books/:id/chapters`

查询：`limit`（1–500，默认 100）、`offset`（≥0，默认 0）。
响应 200：`{ total, offset, limit, items: [{ id:"c0001", index:0, title:"第一章 雾起", charCount: 210 }, …] }`（不含正文）。错误：`404 BOOK_NOT_FOUND`。

### `GET /api/v1/books/:id/chapters/:index`

`index` 为 0 起始的章节序号（非负整数；`abc` → `400 VALIDATION_ERROR`）。
响应 200：`{ chapter: { id, index, title, content, charCount } }`。错误：`404 BOOK_NOT_FOUND` / `CHAPTER_NOT_FOUND`。

### `PATCH /api/v1/books/:id/chapters/:index`

请求体 `{ "title": "新标题" }`（1–120 字符，trim 后非空）。响应 200：`{ chapter }`（新标题）。错误：`400 VALIDATION_ERROR`、`404 BOOK_NOT_FOUND` / `CHAPTER_NOT_FOUND`。

### `GET /api/v1/books/:id/profile`

响应 200：`{ profile, summary }`（`summary` 同 `profileSummary`）。

`profile` 主要字段：

```json
{
  "schemaVersion": 1, "bookId": "b_…", "bookTitle": "雾港来信", "author": "林晚",
  "analyzedAt": "2026-12-27T05:36:00.000Z", "model": "deepseek-flash", "sample": false,
  "overall": "你偏爱克制留白的叙事，把情绪藏在物件与停顿里。",
  "style": [{ "dimension": "句法", "conclusion": "…", "frequency": 1, "quotes": [{ "text": "逐字原文", "source": "第 1 章" }] }],
  "structure": [{ "aspect": "推进方式", "conclusion": "…", "frequency": 1, "quotes": [...] }],
  "content": [{ "aspect": "主题", "conclusion": "…", "frequency": 1, "quotes": [...] }],
  "avoids": [{ "type": "直白抒情", "conclusion": "…", "strength": "强", "quotes": [...] }],
  "plot_type_profiles": [{ "type": "克制留白", "how_it_is_written": "…", "quotes": [...] }],
  "user_supplement_applied": false, "userSupplement": "",
  "stats": { "blocks": 1, "blocksOk": 1, "blocksFailed": 0, "blocksDegraded": 0, "quotesTotal": 10, "quotesKept": 10, "quotesDropped": 0,
             "entriesTotal": 6, "entriesKept": 6, "entriesDropped": 0, "mapRetries": 0, "reduceAttempts": 1,
             "reduceQuotesDropped": 0, "reduceEntriesDropped": 0, "examples": 3, "embedded": 3 },
  "degraded": { "map": false, "reduce": false, "blocksFailed": 0, "quotesDropped": 0, "entriesDropped": 0, "embeddingFailed": false },
  "warnings": [], "globalUpdate": { "status": "updated", "updatedAt": "…", "summary": "…", "books": 1 },
  "promptSources": { "map": "research/prompts/01-单书口味分析-分块抽取.md", "reduce": "…02…", "global": "…03…" }
}
```

- 所有 `quotes[].text` 均通过“去空白后为原文某章子串”的校验；`quotes[].source` 为实际所在章（`第 N 章`）。
- `degraded.*` 为 true 表示发生了引文/条目丢弃（对应 `warnings` 有说明）。`sample:true` 表示演示数据。
- 错误：`404 BOOK_NOT_FOUND`、`404 PROFILE_NOT_FOUND`、`500 DATA_CORRUPT`（档案文件损坏）。

### `GET /api/v1/books/:id/report`

默认返回 JSON：`{ report: "# 《书名》口味报告\n…", format: "markdown", analyzedAt }`。
若 `?raw=1`（或 `?raw=true`）或请求头 `Accept: text/markdown`：返回 `Content-Type: text/markdown; charset=utf-8` 的原始 Markdown。错误：`404 BOOK_NOT_FOUND`、`404 PROFILE_NOT_FOUND`。

### `POST /api/v1/books/:id/analyze`

发起（或重新发起）单书口味分析任务。若正在运行则会拒绝。

请求体（可为 `{}`）：

```json
{ "supplement": "可选：本次分析使用的本书补充说明（保存到 meta.analysis.supplement；≤4000 字）", "updateGlobal": true }
```

- `updateGlobal` 省略时取 `settings.analysis.updateGlobalByDefault`（默认 true）；为 true 时任务结束前自动执行 03 全局画像更新（失败只记 warning，不影响本书分析成功）。
- 响应 **202**：`{ taskId, status: "queued" | "running", task }`（任务执行很快时可能已是 `running`）。
- 错误：`400 MODEL_NOT_CONFIGURED`（未配置文本模型；不创建任务）、`400 VALIDATION_ERROR`、`404 BOOK_NOT_FOUND`、`409 ANALYSIS_IN_PROGRESS`（`details.taskId`）。
- 可随时重复调用（重新分析）：成功后整体替换档案、报告与该书例句（旧向量随例句一起被替换）。

### `GET /api/v1/books/:id/analysis`

响应 200：

```json
{ "bookId": "b_…", "status": "analyzed", "running": null, "latestTask": { "id": "t_…", "status": "completed", "...": "…" },
  "lastAnalyzedAt": "2026-12-27T05:36:00.000Z", "profileAvailable": true, "lastError": null, "degraded": false }
```

`running` 为当前运行/排队中的任务（无则 `null`）；`latestTask` 为最近一次任务（无则 `null`）；`lastError` 为 `{code,message,at}` 或 `null`。

---

## 5. 插件与市场

插件对象（`plugin`）字段：

```json
{
  "id": "example-markdown-format", "name": "Markdown 书籍格式（示例插件）", "version": "1.0.0", "description": "…", "author": "DeepFin",
  "homepage": "…", "apiVersion": "1", "permissions": ["bookFormat"], "contributes": { "bookFormats": [ … ] },
  "installed": true, "enabled": true, "status": "loaded", "error": null, "formats": ["markdown"],
  "installedAt": "2026-12-27T05:35:15.000Z", "source": "market", "entry": "index.mjs"
}
```

`status`：`loaded`（已加载并注册格式）/ `disabled`（已安装未启用）/ `error`（启用或加载失败，`error:{code,message}`）/ `missing`（仅内部列表态，正常不会出现）。`enabled` 表示意图开关；加载失败时可能 `enabled:true, status:"error"`。`source`：`market` / `upload` / `local`。

### `GET /api/v1/plugins`

响应 200：`{ plugins: [plugin…] }`（已安装插件，按名称排序）。

### `POST /api/v1/plugins/install`

按市场条目 id 安装（等价于 `POST /market/install`）。请求体 `{ "id": "example-markdown-format" }`。响应 201：`{ plugin }`。错误：`404 PLUGIN_NOT_FOUND`、`409 PLUGIN_NOT_AVAILABLE`（占位条目）、`409 PLUGIN_INSTALL_FAILED`（已安装）、`400/409 MARKET_*`、`413 PAYLOAD_TOO_LARGE`、`400 PLUGIN_INVALID_MANIFEST`、`409 PLUGIN_INCOMPATIBLE_API`、`422 PLUGIN_LOAD_FAILED`（失败已回滚）。

### `POST /api/v1/plugins/upload`

上传本地插件 zip 安装。`multipart/form-data` 文件字段 `file`（或任意第一个文件），或直接发送 zip 原始字节（`Content-Type: application/zip` / `application/octet-stream`）。
ZIP 要求：根目录含 `manifest.json` 与 `entry` 指向的入口文件；不得包含绝对路径、`..`、盘符/冒号、NUL 或重复条目；≤20MB、≤500 条目、单条 ≤10MB、解压总计 ≤30MB。
响应 201：`{ plugin }`。错误同安装，另加 `413 PAYLOAD_TOO_LARGE`、`400 PLUGIN_INVALID_MANIFEST`、`400 PLUGIN_INSTALL_FAILED`。

### `POST /api/v1/plugins/:id/enable`

启用并加载插件（重新注册其格式）。响应 200：`{ plugin }`。错误：`404 PLUGIN_NOT_FOUND`、`422 PLUGIN_LOAD_FAILED`（状态记为 `error`，其格式不会残留注册）、`409 PLUGIN_INCOMPATIBLE_API`。

### `POST /api/v1/plugins/:id/disable`

禁用插件并注销其全部格式。响应 200：`{ plugin }`。错误：`404 PLUGIN_NOT_FOUND`。

### `DELETE /api/v1/plugins/:id`

卸载插件：注销格式、删除 `data/plugins/<id>/` 与状态。响应 200：`{ "id": "…", "deleted": true }`。错误：`404 PLUGIN_NOT_FOUND`。

### `GET /api/v1/market`

读取当前配置的市场注册表（`settings.market.registryUrl`）并合并已安装状态。响应 200：

```json
{ "ok": true, "data": {
  "registryUrl": "examples/market/registry.json",
  "registry": { "name": "DeepFin 示例插件市场", "updatedAt": "2026-12-27T…Z", "schemaVersion": 1 },
  "plugins": [
    { "id": "example-markdown-format", "name": "Markdown 书籍格式（示例插件）", "version": "1.0.0", "description": "…", "author": "DeepFin",
      "apiVersion": "1", "permissions": ["bookFormat"], "homepage": "…", "available": true,
      "downloadUrl": "packages/example-markdown-format-1.0.0.zip", "message": "", "category": "示例插件",
      "installable": true, "installed": false, "installedVersion": null, "installedStatus": null, "updateAvailable": false },
    { "id": "deepfin.pdf", "name": "PDF 解析插件", "version": "0.0.0", "available": false, "downloadUrl": "", "message": "PDF 解析插件尚未发布，当前仅占位；DeepFin 暂不支持直接导入 PDF。",
      "installable": false, "installed": false, "installedVersion": null, "installedStatus": null, "updateAvailable": false }
  ]
} }
```

错误：`502 MARKET_UNAVAILABLE`（地址未配置/文件不存在/HTTP 错误/网络失败）、`502 MARKET_INVALID`（JSON 非法、缺 `plugins`、条目非法、downloadUrl 越界）。

### `POST /api/v1/market/install`

请求体 `{ "id": "<市场条目 id>" }`；下载 zip → 校验 manifest → 解压到 `data/plugins/<id>/` → 启用。响应 201：`{ plugin }`。
错误：`404 PLUGIN_NOT_FOUND`（条目不存在）、`502 MARKET_*`、`409 PLUGIN_NOT_AVAILABLE`（占位/下载失败）、`409 PLUGIN_INSTALL_FAILED`（已安装）、`400/413/422`（包/manifest/加载失败，失败回滚）。

---

## 6. 模型

### `POST /api/v1/models/test`

请求体：`{ "kind": "text" | "embedding" | "image", "model": "可选，覆盖模型" }`（`kind` 省略为 `text`）。

- `kind:"text"`：对配置的文本模型发一条极短对话（`max_tokens=16`，不重试，20s 超时）。响应 200：

  ```json
  { "ok": true, "data": { "kind": "text", "ok": true, "provider": "deepseek", "model": "deepseek-flash", "latencyMs": 812, "reply": "OK",
                          "usage": { "promptTokens": 12, "completionTokens": 2, "totalTokens": 14 } } }
  ```

- `kind:"embedding"`：生成一条测试向量。响应 200：

  ```json
  { "ok": true, "data": { "kind": "embedding", "ok": true, "provider": "siliconflow", "model": "BAAI/bge-m3", "dimensions": 1024, "latencyMs": 640 } }
  ```

- `kind:"image"`：**不生成图片**（不产生画图费用），仅 `GET /models` 检查地址/密钥/模型列表。响应 200：

  ```json
  { "ok": true, "data": { "kind": "image", "ok": true, "provider": "siliconflow", "model": "Tongyi-MAI/Z-Image-Turbo",
                          "modelAvailable": true, "fallbackModel": "Kwai-Kolors/Kolors", "fallbackAvailable": true,
                          "latencyMs": 210, "checked": "models",
                          "note": "仅验证接口连通、密钥与模型列表（未生成图片，不产生画图费用）" } }
  ```

  个别兼容端点不支持 `GET /models`：此时返回 HTTP 200 但 `data.ok:false`、`checked:"models"`、`message` 说明“接口已连通但未能读取模型列表”。

错误：`400 MODEL_NOT_CONFIGURED` / `EMBEDDING_NOT_CONFIGURED`（未配置）、上游认证/限流/超时/网络等归一化错误（`MODEL_*`）、`400 VALIDATION_ERROR`（kind 非法）。

### `GET /api/v1/models?kind=text|image`

列出上游模型。响应 200：`{ kind, models: [{ id, ownedBy }], latencyMs }`。`kind=embedding` → `400 VALIDATION_ERROR`（请用 `/models/test`）。错误：未配置模型 → `400 MODEL_*_NOT_CONFIGURED`，上游错误归一化。

---

## 7. 任务

任务对象（`task`）字段：

```json
{
  "id": "t_my5f1u87_47c46d9ead3e", "type": "book_analysis", "status": "running",
  "progress": 28, "stage": "extracting", "message": "分块抽取 2/3（第 4–6 章）",
  "meta": { "bookId": "b_…", "title": "雾港来信", "updateGlobal": true },
  "result": null, "error": null,
  "createdAt": "…", "updatedAt": "…", "startedAt": "…", "finishedAt": null
}
```

- `type`：`book_analysis` | `taste_rebuild`。`status`：`queued` → `running` → `completed` | `failed` | `interrupted`（服务重启时把未完成任务标记为 interrupted，`error.code="TASK_INTERRUPTED"`）。
- `progress` 0–100；`stage` 取值（book_analysis）：`queued`、`starting`、`preparing`、`extracting`、`summarizing`、`saving`、`examples`、`embedding`、`updating_global`、`finalizing`、`completed`/`failed`；`taste_rebuild`：`queued`、`starting`、`global_aggregating`、`global_saving`、`completed`/`failed`。
- `book_analysis` 任务完成时 `result`：`{ bookId, analyzedAt, profile: {overall, updatedAt, styleCount, structureCount, contentCount, avoidCount, plotTypes, degraded, sample, warningsCount}, stats, warnings, degraded, examples: {count, embedded, embeddingModel, embeddingError, skipped}, global: {status:"updated"|"skipped"|"failed", …} }`。
- `taste_rebuild` 任务完成时 `result`：`{ updatedAt, summary, books }`。
- 失败时 `error`：`{ code, message, details? }`。

### `GET /api/v1/tasks`

查询：`type`、`status`、`bookId`、`limit`（1–200，默认 50）、`offset`。响应 200：`{ total, items: [task…] }`（按 `createdAt` 倒序）。当前版本只保留最近任务在内存/文件，全部保留，不自动清理。

### `GET /api/v1/tasks/:id`

响应 200：`{ task }`。错误：`404 TASK_NOT_FOUND`。

### `GET /api/v1/tasks/:id/events`、`GET /api/v1/events`

见 §2。`/tasks/:id/events` 错误：`404 TASK_NOT_FOUND`；`/events` 错误：`400 VALIDATION_ERROR`（channel 非法）、`401 UNAUTHORIZED`。

---

## 8. 口味与例句

### `GET /api/v1/taste/global`

响应 200：

```json
{ "ok": true, "data": {
  "global": {
    "schemaVersion": 1, "generatedAt": "…", "updatedAt": "…",
    "summary": "你偏爱克制留白与短促对白，喜欢缓慢收紧的悬念。",
    "style_prefs": [{ "pref": "克制留白，把情绪藏在景物与动作里", "confidence": "中", "books": 1 }],
    "plot_type_prefs": [{ "type": "克制留白", "confidence": "中", "books": 1 }],
    "content_prefs": [{ "pref": "等待、迟到的回信与告别", "confidence": "低", "books": 1 }],
    "avoids": [{ "type": "直白抒情", "confidence": "高", "books": 1 }],
    "diversity_note": "以上是默认偏好，不是硬性限制", "sample_size_note": "已聚合 1 本书（样本较少，结论待更多书确认）",
    "sourceBookIds": ["b_…"], "books": [{ "bookId": "b_…", "title": "雾港来信", "author": "林晚", "analyzedAt": "…", "sample": false }],
    "userSupplement": "", "supplementUpdatedAt": null, "user_supplement_applied": false,
    "model": "deepseek-flash", "sample": false, "warnings": [], "degraded": { "categoriesMissing": 0 }
  },
  "userSupplement": "", "supplementUpdatedAt": null,
  "analyzedBooks": [{ "bookId": "b_…", "title": "雾港来信", "author": "林晚", "analyzedAt": "…", "sample": false }],
  "hasRealGlobal": true, "sample": false
} }
```

- 尚无全局画像时 `global: null`，但 `userSupplement` 与 `analyzedBooks` 仍返回。
- `sample:true` 表示当前是演示画像（`hasRealGlobal:false`）；真实分析产生的全局画像 `sample:false`。
- `analyzedBooks` 包含示例书（带 `sample:true` 标记）。

### `PUT /api/v1/taste/supplement`

请求体：`{ "supplement": "全局补充说明（≤4000 字，可为空串清除）" }`。保存到 `data/taste/global.json` 的 `userSupplement`，**不会**自动重新归纳（需要 `POST /taste/rebuild` 或下次单书分析自动更新）。
响应 200：`{ userSupplement, supplementUpdatedAt }`。错误：`400 VALIDATION_ERROR`（非字符串/超长）。

### `POST /api/v1/taste/rebuild`

由已分析的真实书籍（非 sample）+ 全局补充重新生成「我的口味」（03 提示词）。

请求体（可为 `{}`）：`{ "supplement": "可选：同时更新全局补充说明（≤4000 字）" }`。

- 响应 **202**：`{ taskId, status, task }`（任务类型 `taste_rebuild`；进度见 §7/SSE `global` 或 `task:<id>` 频道）。
- 错误：`400 MODEL_NOT_CONFIGURED`（未配置文本模型）、`400 NO_ANALYZED_BOOKS`（没有已分析完成的真实书籍）、`400 VALIDATION_ERROR`、`409 ANALYSIS_IN_PROGRESS`（已有排队/运行中的重建任务，`details.taskId`）。
- 任务执行中若 03 调用失败 → 任务 `failed`，`error.code` 为归一化错误（旧全局画像保持不变）。

### `GET /api/v1/taste/examples`

查询：`bookId`、`type`（精确匹配情节/维度类型）、`kind ∈ plot_type | style | structure | content | avoid`、`includeSample`（默认 false，示例例句不返回）、`limit`（1–200，默认 50）、`offset`（默认 0）。
响应 200：`{ total, items: [example…] }`（按 `createdAt` 倒序）。例句对外视图（不含向量本体）：

```json
{ "id": "ex_…", "bookId": "b_…", "bookTitle": "雾港来信", "kind": "plot_type", "type": "克制留白",
  "text": "逐字原文例句", "source": "第 2 章", "createdAt": "…", "sample": false,
  "hasVector": true, "vectorDimensions": 1024, "embeddingModel": "BAAI/bge-m3" }
```

### `GET /api/v1/taste/examples/types`

响应 200：`{ total, real, sample, withVector, types: [{type, count}], kinds: [{kind, count}], embeddingModels: [{model, count}], updatedAt }`。

### `GET /api/v1/taste/examples/search`

按关键词 / 情节类型 / 相似度检索例句。查询参数：

| 参数 | 必填 | 说明 |
|---|---|---|
| `q` | 是 | 查询文本（trim 后非空，≤500 字） |
| `mode` | 否 | `auto`（默认，取设置 `retrieval.mode`）\| `local` \| `vector` |
| `type` | 否 | 精确匹配情节/维度类型（如 `克制留白`） |
| `kind` | 否 | `plot_type` \| `style` \| `structure` \| `content` \| `avoid` |
| `bookId` | 否 | 限定某本书的例句 |
| `includeSample` | 否 | 默认 false（示例例句不参与检索） |
| `limit` | 否 | 1–50，默认 10 |

行为：
- `local`：本地 BM25（中文二元组 + 停用词；索引文本为 `type + 空格 + text`）。
- `vector`：需要 embedding 已配置且候选例句有与当前模型匹配的向量；否则 `400 EMBEDDING_NOT_CONFIGURED` 或 `400 VECTOR_INDEX_EMPTY`；embedding 调用失败时原样抛归一化错误（如 `502 MODEL_UPSTREAM_ERROR`）。
- `auto`（设置默认）：embedding 未配置 → 本地 BM25；已配置且有匹配向量 → 混合（向量 0.7 + BM25 0.3，各自按最大值归一化）；无向量 → 回退本地并附 `warning.code="VECTOR_INDEX_EMPTY"`；embedding 调用失败 → 回退本地并附 `warning`（原错误码）。

响应 200：

```json
{ "ok": true, "data": {
  "query": "半枚船票 克制留白", "requestedMode": "auto", "mode": "hybrid", "total": 3,
  "embeddingModel": "BAAI/bge-m3", "skippedWithoutVector": 0,
  "items": [
    { "id": "ex_…", "bookId": "b_…", "bookTitle": "雾港来信", "kind": "plot_type", "type": "克制留白", "text": "…", "source": "第 2 章",
      "createdAt": "…", "sample": false, "hasVector": true, "vectorDimensions": 1024, "embeddingModel": "BAAI/bge-m3",
      "score": 0.9123, "scores": { "vector": 0.92, "bm25": 0.89, "bm25Raw": 3.21 } }
  ],
  "warning": { "code": "VECTOR_INDEX_EMPTY", "message": "例句库尚无当前模型的向量索引，已回退本地关键词检索" }
} }
```

`mode` 实际取值：`local` | `vector` | `hybrid`。`items[].score` 为最终分数（hybrid 时为加权和，local/vector 时为归一化前/原始分保留 4 位小数）；`items[].scores` 给出分项。错误：`400 VALIDATION_ERROR`（q 空/过长、limit/mode 非法）、`400 EMBEDDING_NOT_CONFIGURED`、`400 VECTOR_INDEX_EMPTY`、上游 `MODEL_*`。

### `POST /api/v1/taste/embed`

为缺少向量的真实例句（非 sample）批量生成/补建向量；同时刷新受影响书籍的 `vectors.json`。

请求体（可为 `{}`）：`{ "bookId": "可选，只处理某本书", "batchSize": 1–128（默认 32） }`。

响应 200：

```json
{ "ok": true, "data": { "embedded": 6, "processed": 6, "model": "BAAI/bge-m3", "dimensions": 1024, "batches": 1, "books": 1,
                        "stats": { "total": 6, "real": 6, "sample": 0, "withVector": 6, "…": "…" } } }
```

若没有缺失项：`embedded:0`、`message:"没有缺少向量的例句（或 embedding 模型未变化）"` 并附 `stats`。
错误：`400 EMBEDDING_NOT_CONFIGURED`、`400 VALIDATION_ERROR`、`404 BOOK_NOT_FOUND`（指定了不存在的 bookId）、上游 `MODEL_*`（失败时本次不写入任何向量）。

---

## 9. 演示数据

### `POST /api/v1/demo/seed`

生成/刷新带「示例」标记的演示数据（**不调用任何模型**）：示例书《雾港来信（示例）》（3 章）、示例口味档案（4 层 + 2 个情节类型）、示例例句（`sample:true`，不生成向量）、示例「我的口味」（仅当没有真实全局画像时写入；已有真实画像则保留）。

响应 **201**：

```json
{ "ok": true, "data": {
  "sample": true, "bookId": "b_…", "createdBook": true, "globalSeeded": true, "examples": 10,
  "profile": { "overall": "…", "updatedAt": "…", "styleCount": 4, "structureCount": 3, "contentCount": 3, "avoidCount": 2,
               "plotTypes": ["克制留白", "悬疑反转"], "degraded": false, "sample": true, "warningsCount": 1 },
  "note": "已生成示例书、示例口味档案、示例例句与示例「我的口味」；均标记 sample:true，未调用任何模型。"
} }
```

幂等：再次调用不重复创建书（`createdBook:false`），例句整体刷新；`globalSeeded` 反映是否写入示例全局画像（已有真实画像时为 `false` 且不覆盖）。

---

## 10. 对接示例（Node 18+）

```js
const BASE = 'http://127.0.0.1:8787/api/v1';
const token = process.env.DEEPFIN_TOKEN; // 若启用了 API Token
const headers = { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
async function call(path, init = {}) {
  const res = await fetch(BASE + path, { ...init, headers: { ...headers, ...(init.headers || {}) } });
  const json = await res.json();
  if (!json.ok) throw Object.assign(new Error(json.error.message), { code: json.error.code, details: json.error.details, status: res.status });
  return json.data;
}

// 1) 导入 TXT（原始字节）
const book = await (await fetch(`${BASE}/books/import?filename=${encodeURIComponent('雾港来信.txt')}`, {
  method: 'POST', headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: fs.readFileSync('雾港来信.txt'),
})).json().then((j) => j.data.book);

// 2) 保存本书补充说明（可选）
await call(`/books/${book.id}`, { method: 'PATCH', body: JSON.stringify({ analysis: { supplement: '我特别看重修罗场里的克制描写' } }) });

// 3) 发起分析（默认同时更新全局画像）
const { taskId } = await call(`/books/${book.id}/analyze`, { method: 'POST', body: '{}' });

// 4) 轮询任务（或订阅 SSE，见 §2）
let task;
for (;;) {
  ({ task } = await call(`/tasks/${taskId}`));
  if (['completed', 'failed', 'interrupted'].includes(task.status)) break;
  await new Promise((r) => setTimeout(r, 500));
}
if (task.status !== 'completed') throw new Error(`${task.error.code}: ${task.error.message}`);

// 5) 读取档案 / 报告 / 全局口味 / 例句检索
const { profile } = await call(`/books/${book.id}/profile`);
const { report } = await call(`/books/${book.id}/report`);
const taste = await call('/taste/global');
const found = await call(`/taste/examples/search?q=${encodeURIComponent('克制留白 船票')}&mode=auto&limit=5`);

// 6) 列出插件市场并安装示例插件
const market = await call('/market');
await call('/market/install', { method: 'POST', body: JSON.stringify({ id: 'example-markdown-format' }) });
```

---

## 11. 版本与兼容

- 当前 API 未加版本前缀以外的兼容承诺；`/api/v1` 内新增可选字段/端点视为兼容变更，破坏性变更会提升路径版本并在本文件记录。
- 领域枚举：书籍 `status ∈ pending|analyzing|analyzed|failed`；任务 `status ∈ queued|running|completed|failed|interrupted`；检索 `mode` 请求 `auto|local|vector`、响应 `local|vector|hybrid`；`kind ∈ plot_type|style|structure|content|avoid`；插件 `status ∈ loaded|disabled|error`；`confidence` 与雷点 `strength` 见各 schema。
