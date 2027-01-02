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

---

## 12. 里程碑 2 · 作品、大纲、章节与创作引擎 API

> 所有端点前缀 `/api/v1`，响应包裹同 §1（`{ok:true,data}` / `{ok:false,error}`）；需要 Token 时（`apiToken.enabled=true`）除 `/health` 外都要鉴权：普通请求用 `Authorization: Bearer <token>`；**仅 GET 的 SSE（`/events`、`/tasks/:id/events`）与受控媒体（`/projects/:id/media/:file`）** 额外允许 `?token=<token>`（因为 EventSource 与 `<img>` 不能设置请求头）。其它路径带 `?token=` 不放行。

### 12.1 新增错误码

| code | HTTP | 触发场景 |
|---|---|---|
| `PROJECT_NOT_FOUND` | 404 | 作品 id 不存在或 id 非法 |
| `OUTLINE_NOT_FOUND` | 404 | 作品还没有大纲（读/改/确认/生成章节前） |
| `OUTLINE_NOT_CONFIRMED` | 409 | 人机协作（pacing=collab）下未确认大纲就生成章节/自动连写 |
| `VERSION_NOT_FOUND` | 404 | 章节版本 id 不存在 |
| `CHARACTER_NOT_FOUND` | 404 | 人物 id 不存在 |
| `PERSONA_NOT_FOUND` | 404 | 人设 id 不存在 |
| `PERSONA_BUILTIN` | 400 | 试图修改/删除内置「默认编辑」人设 |
| `AUTO_WRITE_IN_PROGRESS` | 409 | 自动连写进行中重复 start，或进行中手动改正文/大纲/故事圣经/作品设置 |
| `AUTO_WRITE_NOT_ACTIVE` | 409 | 无进行中的自动连写时 pause/resume/cancel |
| `PROJECT_BUSY` | 409 | 作品有其它运行中任务（如大纲生成）时又发起冲突任务/修改 |
| `IMAGE_MODEL_NOT_CONFIGURED` | 400 | 人物形象图接口未配置画图模型（`details.setting='imageModel.apiKey'`；`/models/test {kind:'image'}` 仍返回 `MODEL_NOT_CONFIGURED`） |
| `IMAGE_INVALID` | 400 | 上传图片为空/非 PNG/JPG/WEBP（按魔数）/伪扩展名/不合规 |
| `MODEL_BAD_RESPONSE` | 502 | 模型输出为空/JSON 无法解析/结构不符合 schema（提示词各 JSON 字段缺失） |
| `MODEL_BAD_REQUEST` | 400 | 上游拒绝请求（如全部画图尺寸均被 400 拒绝，details.sizesTried） |
| `UNSUPPORTED_MEDIA_TYPE` | 415 | 上传形象图用 JSON 而非 multipart/图片原始字节 |
| `PAYLOAD_TOO_LARGE` | 413 | 上传图片超过 `security.maxImageBytes`（默认 8MB） |
| `VALIDATION_ERROR` | 400 | 字段缺失/未知字段/超长/枚举非法（`details.field` 指明字段） |
| `CHAPTER_NOT_FOUND` | 404 | 章节不存在（`details.chapterId`） |

### 12.2 数据模型（data/projects/<projectId>/）

- `project.json`：`{schemaVersion,id,title,inspiration,genre,tags[],writingMode:'original'|'fanfic',pacing:'collab'|'auto',profileIds[],profileWeights{},fanficSourceBookId:string|null,chapterLength,plannedChapters,perspective,rating,status:'planning'|'writing'|'paused'|'completed',createdAt,updatedAt}`
- `outline.json`：`{schemaVersion,projectId,generatedAt,updatedAt,model,confirmedAt:string|null,storyCore:{logline,theme,hook},mainPlot:{inciting,turn1,midpoint,turn2,climax,ending},characters[],world:{era,rules[],powerSystem,locations[],taboos[]},foreshadowing:[{content,setup,reveal,status}],volumes:[{id,title,chapters:[{id,index,title,goal,keyEvent,endHook,targetWords}]}],chapterCount,warnings[]}`；`GET outline` 时每章叠加 `status,wordCount,hasContent`。
- `chapters.json`：每章 `{id:'c_…',index,volumeTitle,title,goal,keyEvent,endHook,targetWords,status:'pending'|'draft'|'done',content,wordCount,currentVersionId,consistency:null|{ok,issues,summary,counts,checkedAt,model,chapterId,versionId},createdAt,updatedAt,generatedAt}`；`wordCount` 为去空白字符数。
- `versions/<chapterId>.json`：数组（最多保留最近 200 版），版本 `{versionId:'v_…',chapterId,createdAt,action:'generate'|'continue'|'rewrite'|'expand'|'polish'|'save'|'restore',instructions,content,wordCount,model,parentVersionId,restoredFrom?,meta?}`；`continue` 的 content 是合并后整章全文，`restore` 会新建版本。
- `story-bible.json`：`{schemaVersion,projectId,revision,updatedAt,storyCore,mainPlot,characters:[{id,name,role,identity,appearance[],traits[],motivation,flaw,speechTics,arc,relations:[{with,relation}],appearIn[],source:'outline'|'written'|'bible',short,detailed,currentState,plotFunction,image:null|{fileName,path,source,model,size,bytes,mime,prompt?,createdAt},imageHistory[](≤20),createdAt,updatedAt}],world:{era,rules[],powerSystem,locations[],taboos[],entries:[{title,content,chapter?}]},timeline:[{id,time,event,chapter}],foreshadowing:[{id,content,setupChapter,revealChapter,status:'planned'|'planted'|'advanced'|'resolved'}],history:[{id,at,source,summary,changes[],chapterId?,chapterNumber?}](≤50)}`
- `summary.json`：`{schemaVersion,projectId,bookSummary,chapterSummaries:[{chapterId,index,title,summary,endingState}],updatedAt}`
- `messages.json`：`[{id,role:'user'|'assistant',content,action,requestedAction?,chapterId?,versionId?,hasDraft?,createdAt}]`
- `autowrite.json`：`{active,paused,cancelling,taskId,fromChapterId,currentChapterId,pendingChapterIds[],writtenChapterIds[],skippedChapterIds[],startedAt,updatedAt,pausedAt,completedAt,lastError,interrupted,result,warnings}`
- `images/<fileName>`：人物形象图（只服务 png/jpg/jpeg/webp）。媒体 URL `/api/v1/projects/:id/media/:file`。
- 人物人设全局文件：`data/personas.json`（`{version,updatedAt,personas:[{id,name,voiceDescription,exampleTone,builtin,createdAt,updatedAt}]}`）；更新检查缓存 `data/update-state.json`。

### 12.3 作品 `/api/v1/projects`

| 方法与路径 | 说明 |
|---|---|
| `GET /projects?status&q&limit(1..200,默认100)&offset` | 列表摘要 `{total,items}`；items 含 `writtenChapters/progressPercent/wordCount/status/writingMode/pacing/hasOutline/outlineConfirmed` 等 |
| `POST /projects` | 201 `{project}`。body：`title(1..80,必填), inspiration(1..500,必填), genre(≤40), tags(≤10×20), writingMode:'original'|'fanfic', pacing:'collab'|'auto', profileIds(1..6,必填; 'global' 需全局画像已生成, 否则需该书已有档案), profileWeights?(键∈profileIds, 值 0.1..5), fanficSourceBookId(fanfic 必填且书存在; original 忽略置 null), chapterLength(300..8000,默认2500), plannedChapters(大于 1 的整数,不设上限,默认12), perspective(≤60,默认'第三人称限知'), rating(≤30,默认'全年龄')`；未知字段 400。初始 `status:'planning'` |
| `GET /projects/:id` | `{project, stats:{totalChapters,writtenChapters,doneChapters,wordCount,progressPercent}, outline:{exists,confirmed,confirmedAt,chapterCount}}` |
| `PATCH /projects/:id` | 可改上述字段 + `status∈planning|writing|paused|completed`；`plannedChapters` 提交时必须是大于 1 的整数（≥2，无上限），请求未携带时保留旧值（兼容旧数据里已有的 1 或 >100，不因旧值报错）；有活动任务 → 409（auto_write→`AUTO_WRITE_IN_PROGRESS`，其它→`PROJECT_BUSY`）→ `{project}` |
| `DELETE /projects/:id` | 有活动任务 409；成功 `{deleted:true,id}`（递归删除作品目录） |
| `GET /projects/:id/export?format=txt|md` | 默认 txt；附件响应（非 JSON）：含书名、卷标题、`第 N 章 标题`、已写正文（仅导出有正文章节）；头：`Content-Disposition: attachment; filename="project-<id>.<fmt>"; filename*=UTF-8''<encoded>`、`X-Export-Chapters`、`X-Export-WordCount`、`Cache-Control:no-store`；格式非法 400 |
| `GET /projects/:id/media/:file` | 图片字节（仅 images/ 白名单 png/jpg/jpeg/webp）；404 JSON；Token 开启时允许 `?token=` |
| `GET /projects/:id/summary` | `{summary}` |

示例（创建）：
```json
POST /api/v1/projects
{"title":"雾港来信","inspiration":"雾港邮局的女职员等一封迟到三年的回信","genre":"悬疑","tags":["港口","旧物"],"writingMode":"original","pacing":"collab","profileIds":["global"],"profileWeights":{"global":1.5},"plannedChapters":3,"chapterLength":800}
→ 201 {"ok":true,"data":{"project":{"id":"p_……","status":"planning","fanficSourceBookId":null,"createdAt":"…","updatedAt":"…"}}}
```

### 12.4 大纲

| 方法与路径 | 说明 |
|---|---|
| `POST /projects/:id/outline/generate` | body 可 `{instructions?≤2000}`（未知字段 400）；返回 202 `{taskId,status,task}`（任务 type `outline_generate`，meta.projectId；进度经 `GET /tasks/:id`、SSE `/tasks/:id/events` 或 `/events?channel=project:<id>`）。已有活动任务 → 409 `PROJECT_BUSY`；未配置文本模型 → 400 `MODEL_NOT_CONFIGURED`。任务 result：`{projectId,chapterCount,volumeCount,confirmedAt,requiresConfirm,warnings,model}`。失败（04 输出无效重试一次仍失败）→ 任务 failed（`MODEL_BAD_RESPONSE`） |
| `GET /projects/:id/outline` | `{outline}`（叠加章节状态）；无大纲 404 `OUTLINE_NOT_FOUND` |
| `PUT /projects/:id/outline` | body 仅允许 `volumes,storyCore,mainPlot,foreshadowing`；volumes ≥1 卷、每卷 ≥1 章、title 必填 ≤120、targetWords 100..10000；**卷数/章节总数上限随作品 `plannedChapters` 放宽**：`maxChapters = max(100, plannedChapters, 现有大纲章节数)`、`maxVolumes = max(20, maxChapters, 现有卷数)`（例如计划 250 章可保存 25 卷/120 章；超过上限返回 400 并提示最多多少卷/章）；带已有章节 id 保留正文/版本，重复 id 400；**collab 编辑后 confirmedAt=null（需重新确认），auto 自动确认**；storyCore/mainPlot/foreshadowing 同步进故事圣经并记 history `outline_edit`；返回 `{outline}`；有活动任务 409 |
| `POST /projects/:id/outline/confirm` | 标记已确认（已有 confirmedAt 保留）；`{outline}`；无大纲 404 |

- 04 输入：作品信息 + 口味档案 +（同人）原书简介/前文节选/口味档案或（原创）风格参照 + `预计 N 章 / 每章 M 字`；输出 JSON 经清洗为 storyCore/mainPlot/characters/world/foreshadowing/volumes。生成/编辑同时重写 `chapters.json`（新章节 status=pending）并初始化 story-bible（保留旧 history/图片）；生成时删除被移除章节的版本文件并重置滚动摘要；作品 status → writing。auto pacing 生成后大纲自动确认。

### 12.5 章节、版本与一致性自检

| 方法与路径 | 说明 |
|---|---|
| `GET /projects/:id/chapters` | `{total,items}`（摘要：id,index,volumeTitle,title,goal,status,wordCount,targetWords,hasContent,currentVersionId,consistencyOk,updatedAt；不含正文） |
| `GET /projects/:id/chapters/:cid` | `{chapter}`（含正文与 consistency） |
| `PUT /projects/:id/chapters/:cid` | 手动保存：body 仅 `content?,title?,status?:pending|draft|done`（JSON ≤512KB）；正文变化才新建版本（`action:'save'`）并清空旧 consistency；有正文不能改回 pending；标题变化同步 outline；无实际变化 `version:null` → `{chapter,version}`；自动连写中 409 |
| `POST /projects/:id/chapters/:cid/generate` | body 仅 `instructions?≤2000, action?='generate'|'continue'|'rewrite'|'expand'|'polish'` → `{chapter,version,action,warnings,meta}`。`generate`：05 整章（目标字数=targetWords）；`continue`：08 续写，只输出新增部分由服务拼成整章（空章节时自动按整章生成，响应 action='generate'）；`rewrite/expand/polish`：08 编辑（空章节 400 `VALIDATION_ERROR`；扩写目标取 instructions 中的「N 字」否则约 1.5×；润色超原文 1.35× / 重写低于 0.4× 会出现在 `warnings`）；每次落新版本并清空旧 consistency；collab 未确认大纲 409、自动连写中 409、未配置模型 400 |
| `GET /projects/:id/chapters/:cid/versions` | `{chapterId,currentVersionId,total,items}`（items 为元数据 + `preview(≤80)` + `isCurrent`，旧→新） |
| `GET /projects/:id/chapters/:cid/versions/:vid` | `{version}`（含全文与 isCurrent）；不存在 404 `VERSION_NOT_FOUND` |
| `POST /projects/:id/chapters/:cid/versions/:vid/restore` | 把该版本内容作为新版本写入（`action:'restore', restoredFrom:vid`）→ `{chapter,version}`；不删除任何历史；自动连写中 409 |
| `POST /projects/:id/chapters/:cid/check` | 06 一致性自检 → HTTP 200 `{ok,issues,summary,counts:{blocking,needsFix,suggest},checkedAt,model,chapterId,versionId}`。**`data.ok` 是业务布尔**：无「阻断」「需改」即 true（仅有「建议」仍 true）；issues 项 `{type:'A'..'F',typeLabel,category,severity:'阻断'|'需改'|'建议',description,evidence,quote,location,suggestion,quoteVerified}`；引文 `quote` 按去空白子串校验并写 `quoteVerified`（不丢弃）；只保存到 `chapter.consistency`，不改正文；无正文 400 |

示例（章节生成响应片段）：
```json
{"ok":true,"data":{"chapter":{"id":"c_…","index":0,"title":"雾起旧钟","status":"draft","wordCount":581,"currentVersionId":"v_…","consistency":null,"content":"…"},"version":{"versionId":"v_…","action":"generate","instructions":"","wordCount":581,"content":"…","model":"deepseek-flash"},"action":"generate","warnings":[],"meta":{"examplesMode":"local","examplesUsed":2,"tasteWarnings":[]}}}
```

### 12.6 对话式创作 `/api/v1/projects/:id/chat` 与 messages

`POST /projects/:id/chat`，body `{message(1..2000,必填), action?:'auto'|'write_chapter'|'continue'|'rewrite'|'expand'|'polish'|'custom', chapterId?}`（未知字段 400）：

- `action='auto'`（默认）：`detectIntent(message)` 自动识别——
  - `「根据大纲写下一章」「写第 N 章」→ write_chapter`；`「续写…」→ continue`；`「重写/改写…」→ rewrite`；`「扩写…」→ expand`（目标字数取「N 字」）；`「润色…」→ polish`；
  - 带明确编辑动词的非问句（`「让周叙白更克制」「加一个雨夜反转」「改成第一人称」「写一段…」`）→ 有正文的章节走 rewrite，无正文走 write_chapter；
  - 问句（以 ？/? 结尾或含怎么/如何/为什么/建议/你觉得…）、问候/感谢、评价类无编辑动词消息 → **reply（只回复，不改正文、不建版本）**。
- `action='custom'`：强制按自定义要求写/改：所选章有正文→rewrite，无正文→write_chapter（纯咨询请用 auto 或带问号的 message）。
- 默认选章：write_chapter → 第一个无正文/未 done/最后一章；编辑/回复 → 第一个有正文的 draft → 最后有正文 → 第一个无正文 → 最后一章。可传 `chapterId` 指定。
- 响应：`{requestedAction, action, reply, draft:null|{chapterId,chapterIndex,chapterTitle,versionId,content,wordCount,action}, chapterId, chapter:{id,index,title,status,wordCount,targetWords,currentVersionId,consistencyOk,updatedAt}|null, warnings, persona:{applied,personaId,personaName,fallbackToDefault}, messages:{user,assistant}}`。`action` 为实际动作（`generate|continue|rewrite|expand|polish|reply`）；`reply` 是简短确认（可被 personaChat 口吻包装），**`draft.content` 永不经过口吻包装**；每次成功对话追加 user + assistant 两条消息到 `messages.json`。
- 错误：空 message/未知 action 400；chapterId 不存在 404；write_chapter 无大纲/无章节 404 `OUTLINE_NOT_FOUND`；大纲未确认 409；自动连写进行中写/改类 409（纯回复仍可用）；空章 continue 自动按整章生成；空章 rewrite/expand/polish 400。
- `GET /projects/:id/messages?limit(1..500,默认100)&offset` → `{total,offset,limit,items}`（正序；assistant 消息：草稿含 `versionId,chapterId,hasDraft:true`，纯回复 `hasDraft:false,action:'reply'`）。

### 12.7 全自动连写

| 方法与路径 | 说明 |
|---|---|
| `POST /projects/:id/auto-write` | body 可 `{fromChapterId?}`；202 `{taskId,status,task,pendingChapterIds,state}`。只写「从 fromChapterId（缺省从头）起且当前无正文」的章节（幂等，已写跳过）；无待写章节也会建任务并很快 completed（result.nothingToDo=true）。前置校验：无 LLM 配置 400 `MODEL_NOT_CONFIGURED`；无大纲 404 `OUTLINE_NOT_FOUND`；collab 未确认 409 `OUTLINE_NOT_CONFIRMED`；已在连写 409 `AUTO_WRITE_IN_PROGRESS`；其它任务 409 `PROJECT_BUSY`；fromChapterId 不存在 404 |
| `POST /projects/:id/auto-write/pause` | 在**下一章开始前**生效（当前章及写后步骤会完成）→ `{paused:true,…state}`；无活动任务 409 `AUTO_WRITE_NOT_ACTIVE` |
| `POST /projects/:id/auto-write/resume` | 唤醒暂停 → `{paused:false,…state}` |
| `POST /projects/:id/auto-write/cancel` | 中断当前 LLM 请求并停止；任务以 `completed` + `result.cancelled=true` 结束（**不是 failed**）→ `{cancelling:true,…state}` |
| `GET /projects/:id/auto-write` | 当前状态（`state`，另含 `task` 简要与按当前章节重算的 `pendingChapterIds`）；服务重启/任务丢失时 GET 会把陈旧 active 收敛为 inactive + `interrupted:true` |

- 每章写后（可经设置 `creation.autoConsistency / creation.autoStoryBible` 关闭，默认 true）：自动一致性自检（06；结果存 `chapter.consistency`，不自动改正文）；自动故事圣经增量更新 + 滚动摘要（一次 LLM 调用；失败或关闭时用本地截取摘要兜底并记 `warnings:[{chapterId,step,messages}]\）。自动连写不应用 personaChat。
- 任务 result：`{projectId,writtenChapterIds[],skippedChapterIds[],cancelled,nothingToDo,totalPending,warnings[]}`；`skippedChapterIds` 为 `{chapterId,reason}` 或字符串 id（正常为 []）。SSE：任务在 `project:<id>` 频道也有进度事件（stage：`auto_write|generating|consistency|bible_update|paused|finishing`）。
- 进行中互斥：手动改正文（generate/PUT/chat 写改/restore）、PUT outline、PUT/POST story-bible、characters/extract、PATCH/DELETE 项目均 409 `AUTO_WRITE_IN_PROGRESS`；只读查询与纯回复 chat 可用。

示例：
```js
const r = await call(`/projects/${pid}/auto-write`, { method: 'POST', body: '{}' }); // 202 {taskId, pendingChapterIds, state}
// 订阅或轮询任务 / 状态
const { task } = await call(`/tasks/${r.taskId}`);
// 暂停/继续/取消
await call(`/projects/${pid}/auto-write/pause`, { method: 'POST', body: '{}' });
await call(`/projects/${pid}/auto-write/resume`, { method: 'POST', body: '{}' });
await call(`/projects/${pid}/auto-write/cancel`, { method: 'POST', body: '{}' });
```

### 12.8 故事圣经

| 方法与路径 | 说明 |
|---|---|
| `GET /projects/:id/story-bible` | `{storyBible}`（无则返回空结构并确保文件存在） |
| `PUT /projects/:id/story-bible` | body 允许 `storyCore,mainPlot,characters,world,timeline,foreshadowing` 的任意子集（JSON ≤256KB）；characters 传完整数组（按 id 或 name 保留旧记录的 id/图片/历史/createdAt；name 必填）；追加 history `source:'manual'`；未知键/空对象 400；有活动任务 409 → `{storyBible}` |
| `POST /projects/:id/story-bible/update` | body 可 `{chapterId?}`（缺省取最新有正文章）；用当前正文 + 圣经 + 前情 + 本章大纲一次调用模型更新人物 currentState/appearIn/plotFunction/detailed/relations、timeline、foreshadowing、world.entries 并写章节摘要（`summary.json` 的 chapterSummaries + bookSummary）→ `{storyBible,changes:[{type,target,detail}],summary,chapterId,chapterNumber,chapterSummary,endingState,warnings,model}`；无正文 400；有活动任务 409 |

### 12.9 人物图鉴与形象图

| 方法与路径 | 说明 |
|---|---|
| `GET /projects/:id/characters` | `{characters:[{id,name,role,identity,traits,short,plotFunction,appearIn,hasImage,imageUrl,image:{source,model,createdAt}|null}]}` |
| `POST /projects/:id/characters/extract` | body 必须 `{}`；07 提取/刷新人物卡（保留图片与当前状态）→ `{characters,added:[name],updated:[name],suggestions:[{character,field,newValue,quote,source}],model}`；无大纲时也能基于已写正文提取；有活动任务 409 |
| `GET /projects/:id/characters/:cid` | `{character:{…,imageUrl,imageHistory(带 url)}, appearances:[{chapterId,index,title,excerpt}]}`；404 `CHARACTER_NOT_FOUND` |
| `POST /projects/:id/characters/:cid/image/generate` | body 可 `{prompt?≤500(追加描述), size?(如 1024x1536), seed?(整数)}` → `{character,image,imageUrl,sizesTried}`。未配置画图 400 `IMAGE_MODEL_NOT_CONFIGURED`；默认尺寸 `imageModel.characterSize`(1024x1536)，仅上游 400 时依次尝试 1024x1536/1024x1024/768x1024/512x512（每次主模型被 400 拒绝时适配器还会用 fallbackModel 试同一尺寸一次）；全部失败 400 `MODEL_BAD_REQUEST`（details.sizesTried）；其它上游错误按模型错误原样返回；成功写入 `images/` 并更新 `character.image/imageHistory`（保留 20 张）与 history `image_generate` |
| `POST /projects/:id/characters/:cid/image/upload` | `multipart/form-data` 字段 `file`（或首个文件），或图片原始字节（`Content-Type: image/*`）；JSON → 415；PNG/JPG/WEBP 按魔数校验（GIF/SVG/假 PNG → 400 `IMAGE_INVALID`）；空文件 400；超过 `security.maxImageBytes`（默认 8MB，最小可配 1024）→ 413 `PAYLOAD_TOO_LARGE` → `{character,image,imageUrl}`（`image.source='uploaded'`） |

- `image`：`{fileName,path:'images/<fileName>',source:'generated'|'uploaded',prompt?,originalFilename?,model,requestedModel,fallbackUsed,size,seed,mime,bytes,createdAt,url}`；媒体 URL 仅由服务端拼接（无 token 参数，鉴权开启时前端自行加 `?token=`）。
- 人物图鉴/生图不改变正文；story-bible 的 PUT 与 extract 在自动连写进行中被路由拒绝（409），生图/上传不阻塞。

### 12.10 人设与口吻设置

| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/personas` | `{personas}`（内置 `default` 默认编辑在前，builtin:true；其余 builtin:false） |
| `POST /api/v1/personas` | body 仅 `{name(≤40),voiceDescription(≤500),exampleTone(≤300)}`，三项必填非空 → 201 `{persona}`（id `p_…`）；未知字段/超长 400 |
| `PUT /api/v1/personas/:id` | 三字段任意子集；`default` → 400 `PERSONA_BUILTIN`；不存在 404 `PERSONA_NOT_FOUND` → `{persona}` |
| `DELETE /api/v1/personas/:id` | `default` → 400 `PERSONA_BUILTIN`；不存在 404；成功 `{deleted:true,id,fallbackApplied:['personaReport'|'personaChat'…]}`；仍指向该人设的口吻开关 `personaId` 自动重置 `'default'`（开关状态不变，settings.json 持久化） |

- 两个独立开关在设置中：`personaReport {enabled, personaId}`（口味分析报告口吻：只包装 `profile.overall` 与全局 `summary`，保留 `overallOriginal/summaryOriginal`，写入 `personaReport:{applied,personaId,personaName,fallbackToDefault?,error?}`；style/structure/content/avoids/plot_type_profiles 等结构化字段不变；示例/真实分析均生效）、`personaChat {enabled, personaId}`（创作对话口吻：只包装 chat 的 `reply`，草稿/正文不变；自动连写不调用）。默认均为 `{enabled:false, personaId:'default'}`；`PUT /settings` 校验 enabled 为布尔、personaId 1..64 非空字符串；所配人设不存在时运行时回落默认编辑并标 `fallbackToDefault:true`。
- 口吻包装走 09 提示词（`llm.chat`，`temperature 0.4`，`max_tokens≥4096` 给思考型模型留预算）；开关关闭时 0 次 LLM 调用；调用失败/返回空不阻断主流程（返回原文，`applied:false` + `error` 记录在包装结果/分析档案的 `personaReport` 中）。
- `GET /books/:id/profile`、`GET /taste/global` 返回的结构中新增上述 `personaReport`（存在 personaService 时写入；关闭时 `applied:false`）与开启时的 `overallOriginal`/`summaryOriginal`。

### 12.11 自动更新检查

`GET /api/v1/update/check?force=0|1`（默认 false；其它值按 false 处理）→ HTTP 200 `{ok:true,data:{currentVersion, latestVersion, hasUpdate, releaseName, releaseNotes, releaseUrl, publishedAt, checkedAt, status, error?}}`：

| status | 含义 |
|---|---|
| `ok` | 成功取得 GitHub latest release；`hasUpdate = compareVersions(latestVersion,currentVersion)>0`（版本号去 v 前缀，按数字段比较） |
| `no_release` | GitHub 返回 404（仓库/Release 尚不存在）或版本号无法识别之外的 404；`latestVersion:null, hasUpdate:false` |
| `offline` | 网络错误或超时（默认 8s）；`error` 说明 |
| `error` | 非 2xx（非 404）/坏 JSON/Release 版本号无法识别；`error` 说明 |
| `disabled` | `autoUpdateCheck=false` 且 `force` 不为 1：不联网、直接返回；`hasUpdate:false` |
| `never` | 尚未检查过（仅初始缓存） |

- 缓存 `data/update-state.json`：`force=0` 且缓存 checkedAt 在 24h 内直接返回缓存（不联网）；`force=1` 总是联网（即使开关关闭）；失败结果也缓存 checkedAt/status。
- 定时：启动时非阻塞检查一次，此后每 24h 自动检查（缓存过期且开关开启才联网）；环境变量 `DEEPFIN_UPDATE_RELEASES_URL` 可覆盖请求地址（默认 `https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest`），`DEEPFIN_DISABLE_UPDATE_CHECK=1` 关闭启动调度（接口仍可用）；请求头 `User-Agent: DeepFin/<version>`、`Accept: application/vnd.github+json`。只检查，不自动下载/覆盖。

### 12.12 任务 / SSE 增补

- `GET /api/v1/tasks?type&status&bookId&projectId&limit&offset` 新增 `projectId` 过滤（任务 meta.projectId 等于该值的任务）；`outline_generate`、`auto_write` 任务均带 meta.projectId。
- `GET /api/v1/events?channel=…` 新增 `project:<projectId>` 频道（`channel` 仍支持 `global`、`book:<id>`、`task:<id>`）；带 meta.projectId 的任务事件同时发到 `project:<id>`。任务事件结构同 §2。`TaskManager.activeForProject(projectId, type?)` 供路由/服务做互斥。
- 请求体上限：作品/大纲/chat 等 JSON 上限 128KB（故事圣经 PUT 256KB、章节正文 PUT 512KB、人设 16KB）；图片上传上限见 §12.9。

### 12.13 对接示例（Node fetch / curl）

```js
const base = 'http://127.0.0.1:8787/api/v1';
const call = async (p, { method = 'GET', body, token } = {}) => {
  const res = await fetch(base + p, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = res.headers.get('content-type') || '';
  if (!ct.includes('json')) return { res, text: await res.text() };
  const j = await res.json(); if (!j.ok) throw new Error(`${j.error.code}: ${j.error.message}`); return { res, ...j.data };
};
// 1) 准备口味档案（示例，0 调用）→ 建作品 → 生成大纲（任务）
await call('/demo/seed', { method: 'POST', body: '{}' });
const { project } = await call('/projects', { method: 'POST', body: JSON.stringify({ title: '雾港来信', inspiration: '等一封迟到三年的回信', profileIds: ['global'], writingMode: 'original', pacing: 'collab', plannedChapters: 3, chapterLength: 800 }) });
const { taskId } = await call(`/projects/${project.id}/outline/generate`, { method: 'POST', body: '{}' });
for (;;) { const { task } = await call(`/tasks/${taskId}`); if (['completed', 'failed', 'interrupted'].includes(task.status)) { if (task.status !== 'completed') throw new Error(task.error?.code); break; } await new Promise((r) => setTimeout(r, 500)); }
await call(`/projects/${project.id}/outline/confirm`, { method: 'POST', body: '{}' });
// 2) 读大纲取章 id → 生成第 1 章 → 对话续写/润色 → 自检 → 更新圣经
const { outline } = await call(`/projects/${project.id}/outline`);
const cid = outline.volumes[0].chapters[0].id;
await call(`/projects/${project.id}/chapters/${cid}/generate`, { method: 'POST', body: '{}' });
const chat = await call(`/projects/${project.id}/chat`, { method: 'POST', body: JSON.stringify({ message: '续写一段', chapterId: cid }) });
await call(`/projects/${project.id}/chapters/${cid}/check`, { method: 'POST', body: '{}' });
await call(`/projects/${project.id}/story-bible/update`, { method: 'POST', body: '{}' });
// 3) 一键自动连写剩余章节（POST body '{}'；可 pause/resume/cancel）
await call(`/projects/${project.id}/auto-write`, { method: 'POST', body: '{}' });
```

```bash
# 本地 curl 示例（Windows 本机对外网 curl 可能受 schannel 限制，本地回环不受影响；应用间调用推荐 Node fetch）
curl -s http://127.0.0.1:8787/api/v1/projects
curl -s -X POST http://127.0.0.1:8787/api/v1/projects -H "Content-Type: application/json" -d "{\"title\":\"雾港来信\",\"inspiration\":\"等一封迟到三年的回信\",\"profileIds\":[\"global\"]}"
curl -s "http://127.0.0.1:8787/api/v1/projects/<id>/export?format=md" -o project.md
# Token 开启后：普通请求 Bearer；SSE 与媒体可用 ?token=
curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8787/api/v1/projects
curl -s "http://127.0.0.1:8787/api/v1/projects/<id>/media/<file>.png?token=<token>" -o portrait.png
```

### 12.14 兼容性与行为口径（里程碑 2）

- 章节 `status`：`pending`（无正文）→ 生成/编辑/手动保存/恢复 → `draft`；手动 PUT 可置 `done`；`consistency` 在正文变化的同一操作中清空；手动生成章节不会自动跑自检/圣经更新（用显式接口）；这两步只在自动连写中按 `creation.*` 设置自动执行。
- 自动写后步骤关闭或失败时，自动连写仍会把本地截取摘要写入 `summary.json`（不写 story-bible），并把失败放入 result.warnings。
- 取消与幂等：取消后已写章节保留；再次 `POST auto-write` 只补写剩余无正文章节；进程重启后陈旧 active 状态经 `GET auto-write`/`start` 收敛（`interrupted:true`）。
- `POST /projects` 原创模式若带 `fanficSourceBookId` 会被忽略并置 null；同人模式必须提供存在书籍 id。
- 模型输出质量依赖上游；`deepseek-flash` 为思考型模型，本里程碑已将 04/05/06/07/08/09/圣经更新/对话回复的 `max_tokens` 上调（4096~8192）并用 schema hint 约束 JSON 字段；章节字数/润色幅度由代码做 warnings 提示，不做硬性截断。

---

## 13. 里程碑 3 增补：正式前端与桌面版所需端点

正式前端（`public/`）与 Electron 桌面版不新增其它接口；为支撑「单书档案手动编辑」「任务取消」「可取消的全局口味重算」补充以下行为。通用约定（`/api/v1` 前缀、`{ok:true,data}` / `{ok:false,error}`、鉴权 Bearer 或 SSE/媒体 `?token=`、请求体上限、安全头、统一错误码）不变（见本文 §1~§3）。

### 13.1 `POST /api/v1/tasks/:id/cancel` — 取消任务

- 请求：无 body；不需要 `Content-Type`。
- 成功 200：
```json
{ "ok": true, "data": { "taskId": "t_xxx", "cancelled": true, "task": { "id": "t_xxx", "type": "book_analysis", "status": "cancelled", "progress": 42, "finishedAt": "…", "updatedAt": "…" } } }
```
- 语义：
  - 可取消类型：仅 `book_analysis`、`taste_rebuild`；其它类型（`outline`/`auto_write`/章节生成等）→ **400 `VALIDATION_ERROR`**。
  - 任务不存在 → 404 `TASK_NOT_FOUND`。
  - 已是终态（`completed`/`failed`/`cancelled`/`interrupted`）→ 幂等 200 `{taskId, cancelled:false, task}`，不改变任务。
  - 取消立即生效：任务置 `cancelled`、写持久化、`finishedAt`、SSE/事件 `task` 快照（`status:"cancelled"`）、`AbortController.abort()` 向上游与 runner 发取消；之后迟到的完成结果不会覆盖终态（任务不会「复活」）。
  - 取消 `book_analysis`：不保存半成品档案/报告/例句/向量；书籍 `activeTaskId/lastError` 清空，`status` 恢复（有旧档案 → `analyzed`，无档案 → `pending`），`GET /books/:id/analysis` 返回新状态与 `running:false`；可立即重新调用 `POST /books/:id/analyze`（新任务）。
  - 取消 `taste_rebuild`：不覆盖旧 `global.json`；可重新调用 `POST /taste/rebuild`。
  - 尚未开始（`queued`）的任务也可取消（直接置 `cancelled`，runner 启动时发现已取消即退出）。
- 事件/SSE：任务频道（`/api/v1/tasks/:id/events`、`/api/v1/events?channel=task:<id>`）会收到 `task` 事件（status=cancelled）；前端 `subscribeTask` 收到终态后停止 SSE/轮询。
- 示例：
```bash
curl -s -X POST http://127.0.0.1:8787/api/v1/tasks/t_xxx/cancel -H "Authorization: Bearer <token>"
```
```js
await api.post('/tasks/t_xxx/cancel', {});   // 前端 api.cancelTask(taskId)
```
- 错误码：`TASK_NOT_FOUND`(404)、`VALIDATION_ERROR`(400，类型不可取消)、鉴权 401。

### 13.2 `PUT /api/v1/books/:id/profile` — 手动编辑单书档案

- 请求：`Content-Type: application/json`，body ≤ **128 KB**。patch 至少含一个允许字段；未知字段/非法类型/超限/空 patch → 400 `VALIDATION_ERROR`（`details.field` 指字段路径）；无档案 → 404 `PROFILE_NOT_FOUND`；书不存在 → 404 `BOOK_NOT_FOUND`。
- 允许字段：

| 字段 | 类型/限制 | 说明 |
|---|---|---|
| `overall` | string，trim 后 1~300，必填 | 总体画像一句话；修改后口吻包装失效（`personaReport = {applied:false, manualOverride:true, personaId, personaName}`），保留原 `overallOriginal` |
| `style` | 数组 ≤12；项 `{label:1~60, conclusion:1~400, quotes?}` | 文风层（`label` 对应旧 `dimension`） |
| `structure` | 数组 ≤12；同上 | 结构层（`label` 对应旧 `aspect`） |
| `content` | 数组 ≤12；同上 | 内容层（`label` 对应旧 `aspect`） |
| `avoids` | 数组 ≤8；项 `{type:1~60, conclusion:1~400, strength:'强'\|'弱', evidence?≤300, quotes?}` | 雷点层；非法 `strength`：新类型回落「弱」，已有同名类型沿用旧值 |
| `plot_type_profiles` | 数组 ≤16；项 `{type:1~60, how_it_is_written:1~500}` | 情节类型画像（后端格式校验，不参与引文继承） |
| `userSupplement` | string ≤4000（可为空） | 用户补充说明（同步 `user_supplement_applied` 与 `meta.analysis.supplement`） |

- `quotes` 规则（每条 ≤3 条，`{text:1~400, source:0~80}`；手动引文不校验原文子串）：
  - 字段省略（`undefined`）→ 按**同名标签**继承旧条目的引文（同标签旧条目优先）；新标签不继承（不按索引继承）；
  - `[]` → 清空；显式数组 → 覆盖为该数组。
- 保留字段：`stats/analyzedAt/model/degraded/warnings/overallOriginal/plot_type_profiles` 等未提交字段原样保留；`frequency` 保留或默认 1。
- 手动标记：仅当有实际变化时写 `manualEdited:true`、`manualEditedAt`、`manualEditCount += 1`；内容无变化 → 200 `{profile: 当前档案, changes: [], summary}` 且**不写盘**。
- 保存副作用：重写 `profile.json`；`buildReportMarkdown` 重建 `report.md`；同步 `meta.json.analysis.overall/manualEditedAt/supplement`。再次分析（`POST /books/:id/analyze`）会用新结果整体覆盖手动修改（前端弹窗与提示条已说明）。
- 成功 200：
```json
{ "ok": true, "data": { "profile": { "overall": "…", "style": [ { "label": "句法", "conclusion": "…", "quotes": [ { "text": "原文…", "source": "第1章" } ], "frequency": 1 } ], "manualEdited": true, "manualEditedAt": "2026-12-27T…", "manualEditCount": 1, "personaReport": { "applied": false, "manualOverride": true, "personaId": "default", "personaName": "默认编辑" } }, "changes": ["overall","style"], "summary": "已更新：overall、style" } }
```
- 示例：
```bash
curl -s -X PUT http://127.0.0.1:8787/api/v1/books/b_xxx/profile -H "Authorization: Bearer <token>" -H "Content-Type: application/json" -d "{\"overall\":\"偏爱冷色意象与克制告别。\"}"
```
```js
await api.put(`/books/${bookId}/profile`, { overall: '偏爱冷色意象与克制告别。', avoids: [{ type: '直白抒情', conclusion: '不直接说破情绪。', strength: '强' }] });
```
- 错误码：`VALIDATION_ERROR`(400)、`PROFILE_NOT_FOUND`(404)、`BOOK_NOT_FOUND`(404)、`PAYLOAD_TOO_LARGE`(413)、鉴权 401。
- 测试：`tests/frontend-api.test.mjs`（字段校验/引文继承/无变化不写盘/重建报告/meta 同步/重新分析覆盖）。

### 13.3 `POST /api/v1/taste/rebuild` 可取消（行为增补）

- 端点、请求（body 可 `{}`）、返回（`{task}`）与既有说明不变（§6 / §12）；任务 `type: "taste_rebuild"` 现在可被 `POST /tasks/:id/cancel` 取消：runner 将 `ctrl.signal` 传入 `globalTaste.update({supplement,onProgress,signal})`，在 LLM JSON / 口吻包装 / 安全点处响应取消；取消后不写半成品、旧 `global.json` 与来源书保持原样，可重新 `rebuild`。
- 进度/终态：`GET /tasks/:id` 与 SSE 快照 `status` 可能出现 `cancelled`；前端「我的口味」显示「已取消」并可重试。

### 13.4 API Token 与前端自身调用（口径确认）

- 启用 Token 后：普通 API 请求带 `Authorization: Bearer <token>`；SSE（`/tasks/:id/events`、`/events`）与受控媒体（`/projects/:id/media/:file`、人物图等）可用 `?token=<token>`；`/api/v1/health` 保持公开；其余接口（含 `GET /settings`）需要鉴权，无/错令牌 → 401 `UNAUTHORIZED`。
- 正式前端：生成/重置令牌成功后会立即写入本机浏览器 `localStorage['deepfin.apiToken']`，后续所有请求/SSE/媒体自动携带；重置使旧令牌立刻失效（旧令牌 401、新令牌 200，已由 `tests/ui/real-ui.mjs` 实测）；换浏览器/清站点数据 → 401 时弹出鉴权框，或到「设置 → 应用间通信」粘贴已有 Token / 重置。停用后同机程序可无令牌访问。
- 公开设置（`GET /settings`）只返回 `apiToken: {enabled, tokenConfigured, tokenMasked}`，不返回明文；模型 Key 同理只显示 `apiKeyConfigured/apiKeyMasked`。保存设置时模型 Key 的 `'__KEEP__'` 表示保持、空串表示清除（沿用 §3 语义）。

### 13.5 桌面版（Electron）与 API 的关系

- 桌面窗口加载 `http://127.0.0.1:<端口>/`，与浏览器访问同一套 API；端口优先 8787，被占用自动换空闲端口（设置页「应用间通信」基地址来自 `location.origin`，随实际端口变化）。
- 打包版不读取 `.env.local`；配置来自数据目录 `settings.json` 与设置页。数据目录：便携版 `<exe 所在目录>\data`、安装版 `%APPDATA%\DeepFin\data`、开发模式项目 `data/`、`DEEPFIN_DATA_DIR` 可覆盖。细节见 [DESKTOP.md](DESKTOP.md)。

### 13.6 里程碑 3 新增/变更错误码与终态汇总

| 项 | 值 | 触发 |
|---|---|---|
| `TASK_CANCELLED`（新增，409 语义） | 内部取消信号 | runner 在安全点/上游 abort 时抛出；TaskManager 捕获后不写 failed；不直接返回给取消请求（取消请求返回 200 任务快照） |
| 任务状态 `cancelled`（新增终态） | `queued → running → cancelled` | `POST /tasks/:id/cancel`；SSE/事件 `task`；`waitForTask` 等客户端应把 cancelled 视为终态 |
| `VALIDATION_ERROR`（既有） | 400 | 取消不可取消任务类型；手动编辑档案字段非法/未知字段/空 patch/超限 |
| `PROFILE_NOT_FOUND`（既有） | 404 | `PUT /books/:id/profile` 时该书尚无档案（未分析） |
| `TASK_NOT_FOUND`（既有） | 404 | 取消/查询不存在的任务 |
| 401 `UNAUTHORIZED` | 401 | Token 启用后缺少/错误令牌；公开设置不回显明文 |

---

## 14. 里程碑 4 · 创作台、章节插图与图片库、导出增强、EPUB 插图导入

本章只列里程碑 4 新增/变更的部分；统一响应包 `{ ok: true, data }` / `{ ok: false, error: { code, message, details? } }`、鉴权（`Authorization: Bearer <token>` 或媒体/下载/SSE 的 `?token=`）、`/api/v1` 前缀均沿用第 1~13 章。**导入、导出、图片处理全部是确定性代码，不调用任何大模型**；执行 LLM 的只有既有的 01–09 创作/分析管线。

### 14.1 章节正文的扩展 Markdown 与插图标记

作品章节 `content` 仍是 Markdown 文本，只新增一种独占一行的插图标记：

```
![图注](img:<imageId>){width=small|medium|large}
```

- `img:<imageId>` 必须是**本项目图片库** `images.json` 中存在的图片；`imageId` 形如 `img_xxxxxxxx_xxxxxxxx`。不存在的、已删除的、格式不合法的、以及非 `img:` 协议（如 `asset:`、`http:`、`file:`、`data:`）的标记一律被移除（所在行删除）。
- `width` 仅接受 `small|medium|large`，缺省/非法按 `medium`；前端显示为 40% / 70% / 100%，EPUB 中对应 `width-small|width-medium|width-large` 的 CSS 类。
- 图注最长 120 字，去除方括号与换行；为空时前端/导出显示「插图」。同一条正文里可多次引用同一张图；一个标记必须独占一行（标记前后的空白/多余内容会被清理）。
- 保存（`PUT /chapters/:cid`）时，如果标记被写在一行文字中间，服务端会把它「提升」为独立行并放在该行文字之后（`explodeInlineImageMarkers`），再校验清理。
- **字数口径**：`wordCount` / `charCount` 只统计纯文本（去掉全部空白字符后按字符数计，中文按字）；**插图标记与图注不计字数**。
- **纯文本隔离**：发给模型的正文、前情摘要、一致性自检、故事圣经更新、口味分析、章节试读字数等均使用 `extractPlainText(content)` 的去图正文；AI 改写（重写/扩写/润色）在生成后会通过 `preserveImagesAfterEdit` 把原有插图标记保留并追加到新正文末尾（续写保留原含图正文；手动编辑则完全以你提交的内容为准，仅做校验清理）。
- **读取时清理**：`GET /projects/:id/chapters/:cid` 返回的 `content`/`wordCount` 已按清理后的内容计算（不写盘）；章节列表的 `hasContent` 用「有可渲染内容（文字或有效插图）」判断。版本列表 `preview` 为纯文本，新增 `imageCount`（该版本引用的有效图片数，可重复引用计数）。
- 版本 `GET /versions/:vid` 返回的 `content` 同样经过清理（失效图片标记被移除），`imageCount` 同上；`restore` 恢复的是清理后的内容。
- 手动保存 `PUT /chapters/:cid` body `{ content }`：空内容（清理后既无文字也无有效图片）返回 400 `VALIDATION_ERROR`；保存成功生成新版本，返回 `{ chapter, version }`（既有字段不变）。

示例：手动保存

```http
PUT /api/v1/projects/p_xxx/chapters/ch_xxx HTTP/1.1
Content-Type: application/json

{ "content": "雾从港口漫上来。![雾港码头](img:img_abc_123){width=large}\n\n柜台上的信堆得很高。" }
```

服务端保存为两段文字中间夹一个独占行的图片标记（图注 120 字内、宽度 `large`）；返回的 `chapter.wordCount` 不含图注与标记。

### 14.2 作品图片库（项目图片库）

作品目录下新增 `images.json`（索引，schemaVersion 1）与 `images/`（文件）。`images.json` 记录字段：

| 字段 | 说明 |
|---|---|
| `id` | `img_<时间前缀>_<随机>` |
| `type` | `generated`（AI 生成）或 `uploaded`（上传） |
| `file` / `mime` / `bytes` | 文件名（即 `<id>.<ext>`）、MIME、字节数 |
| `characterId` | 关联人物（人物形象图）；自由图片为 `null` |
| `caption` | 图注 / 情节描述（≤300 字，默认上传时可为空；人物形象图默认「<人物名>·形象图」） |
| `style` / `prompt` / `model` | 画风、提示词、模型（画图工坊后续会写入；现有人物形象图 `prompt`/`model` 由生成接口填入） |
| `width` / `height` | 像素尺寸（当前为 `null`，后续增强） |
| `createdAt` / `source` | ISO 时间；`character-image` / `character-upload` / `upload` / `import` 等来源 |
| `url` | 响应中附加：`/api/v1/projects/<id>/media/<file>`（读取时带 Token 可用 `?token=`） |

| 方法 & 路径 | 说明 | 请求 | 成功响应 | 错误 |
|---|---|---|---|---|
| `GET /api/v1/projects/:id/images` | 列出本项目图片（按创建时间倒序） | — | `200 { items: [image], total }`（每项含 `url`） | 404 `PROJECT_NOT_FOUND` |
| `POST /api/v1/projects/:id/images` | 上传本地图片到图片库 | `multipart/form-data`：`file`（必填，PNG/JPG/WEBP）+ 可选 `caption`；或直接发送原始字节（`Content-Type: image/png|jpeg|webp`，`?caption=...&filename=...`） | `201 { image }` | 400 `IMAGE_INVALID`（缺少文件、空、GIF/SVG/伪装扩展名/魔数不符、caption 超 300 字）；413 `PAYLOAD_TOO_LARGE`（超过 `security.maxImageBytes`，默认 8MB）；415 `UNSUPPORTED_MEDIA_TYPE`（JSON 等非图片请求） |
| `PATCH /api/v1/projects/:id/images/:imageId` | 更新图注/情节描述 | `{ "caption": "..." }`，仅允许 `caption` 字段（0~300 字；空字符串允许） | `200 { image }` | 400 `VALIDATION_ERROR`（未知字段/缺少 caption/超长）；404 `IMAGE_NOT_FOUND` |
| `DELETE /api/v1/projects/:id/images/:imageId` | 删除图片（同时删文件；解除故事圣经人物的 `image`/`imageHistory` 引用；不修改正文，失效标记在读取/保存/导出时被清理） | — | `200 { deleted: true, id }` | 404 `IMAGE_NOT_FOUND` |
| `GET /api/v1/projects/:id/media/:file`（既有） | 读取图片库文件（受控：只服务 `images/` 内 png/jpg/jpeg/gif/webp，防路径穿越；`Cache-Control: private, max-age=300`；支持 `?token=`） | — | `200` 图片字节流 | 404 `MEDIA_NOT_FOUND` |

**校验细节**：只接受 PNG（`89 50 4E 47`）、JPEG（`FF D8 FF`）、WEBP（`RIFF....WEBP`）三种魔数；GIF/SVG 即使扩展名是 `.png` 也拒绝（`IMAGE_INVALID`）。文件名一律由服务端生成，不使用用户文件名落盘。

**人物形象图并入同一图库**：`POST /projects/:id/characters/:cid/image/generate` 与 `POST .../image/upload`（既有接口）成功后，会经 `ProjectImageService.registerCharacterImage` 在图库登记一条 `characterId` 记录（生成图 `type: 'generated'`、上传图 `type: 'uploaded'`；caption 默认「<人物名>·形象图」），响应在旧字段之外新增 `libraryImage`（失败仅记录 warning，不影响人物接口成功）。旧数据（只有 `character.image`、未登记图库）的兼容：首次 `GET /projects/:id/images` 或章节校验调用 `validIds/list` 时，会按 `file` 去重把旧人物形象图懒登记到 `images.json`（不回写旧人物对象）。

**人物上传接口限制**（既有，补充口径）：`POST /projects/:id/characters/:cid/image/upload` 同样要求 PNG/JPG/WEBP 魔数、≤ `security.maxImageBytes`；GIF/SVG 拒绝。

### 14.3 导出增强（确定性代码，不调用 AI）

| 方法 & 路径 | 查询参数 | 说明 | 成功响应 | 错误 |
|---|---|---|---|---|
| `GET /api/v1/projects/:id/chapters/:cid/export` | `format=txt`（默认；当前仅支持 `txt`） | 单章导出 TXT：一章一个 `.txt`，第一行为章节标题 `第N章 标题`，正文纯文本（去掉 Markdown 强调标记），插图位置输出占位行 `[插图：图注]`（无图注 `[插图]`） | `200 text/plain; charset=utf-8`（UTF-8 无 BOM） | 404 `PROJECT_NOT_FOUND`/`CHAPTER_NOT_FOUND`；400 `VALIDATION_ERROR`（format 非 txt、章节无正文） |
| `GET /api/v1/projects/:id/export` | `format=txt|md|mdzip|epub`（默认 `txt`） | 全书导出，只包含**已写章节**（`status` 为 draft/done 且内容非空；pending 跳过） | 见下表 | 404 `PROJECT_NOT_FOUND`；400 `VALIDATION_ERROR`（format 非法；`mdzip`/`epub` 时没有任何已写章节；txt/md 允许无已写章节，只输出书名/标题） |

单章导出的响应头：`Content-Type: text/plain; charset=utf-8`、`Content-Disposition: attachment; filename="chapter-<cid>.txt"; filename*=UTF-8''<第NNN章-标题.txt>`（文件名规则 `第003章-标题`，标题做文件名安全替换），并带：`X-Export-Format: txt`、`X-Export-Chapters: 1`、`X-Export-WordCount: <纯文本字数>`、`X-Export-Images: <正文中插图标记出现次数>`（无图时为 0）。示例文件名：`第003章-雾港来信.txt`。

全书导出各格式：

| format | Content-Type | 文件结构 | 插图处理 |
|---|---|---|---|
| `txt` | `text/plain; charset=utf-8` | 书名行 + 各卷标题 + 各章 `第N章 标题` + 正文；`X-Export-Format: txt` | 独占行占位 `[插图：图注]` / `[插图]`（不打包图片） |
| `md` | `text/markdown; charset=utf-8` | 单个 `.md`：`# 书名`、卷标题、章标题、正文；引用改为 `![图注](images/<file>){width=...}` | **不内嵌图片**；图片链接指向与 `.md` 同级的 `images/` 目录，需自行携带图片；缺失图片退化为占位说明 |
| `mdzip` | `application/zip` | ZIP：`<书名>.md` + `images/<file>`（只打包被正文引用且存在的图片）；下载文件名为 `<书名>-Markdown.zip` | Markdown 内图片引用相对路径 `images/<file>`，解压即可直接用 Markdown 阅读器显示 |
| `epub` | `application/epub+zip` | EPUB 3.x（纯 Node 标准库打包）：首条 `mimetype`（stored，未压缩，内容 `application/epub+zip`）→ `META-INF/container.xml` → `OEBPS/content.opf`（`version="3.0"`，`dc:title`/`dc:language`/`dc:identifier`（`urn:uuid:` 由书名派生）/`dcterms:modified`）→ `OEBPS/nav.xhtml`（EPUB3 导航）→ `OEBPS/toc.ncx`（兼容旧阅读器）→ `OEBPS/css/style.css` → `OEBPS/text/chap-0001.xhtml` …（每章一个 XHTML，含 `<h2>` 标题、段落 `<p>`、`<figure class="illustration width-…"><img src="../images/…" alt=""/><figcaption>图注</figcaption></figure>`，所有文本/属性 XML 转义）→ `OEBPS/images/<file>`（只含被有效引用的图片） | 图注作为 `<figcaption>`；缺失图片输出 `<p class="figure-missing">［插图缺失：图注］</p>`；不打包未引用图片 |

全书导出的公共响应头：`Content-Disposition`（`filename*=UTF-8''<书名>.<ext>`；mdzip 为 `<书名>-Markdown.zip`）、`X-Export-Format: txt|md|mdzip|epub`、`X-Export-Chapters: <已写章节数>`、`X-Export-WordCount: <各章纯文本字数之和>`、`X-Export-Images: <正文中有效插图标记出现次数>`（mdzip/epub 实际打包的图片文件为去重后存在且被引用的图片）。TXT、EPUB、MD 都是确定性转换，不调用任何模型（测试断言导出前后 LLM mock 请求计数不变）。

### 14.4 EPUB 导入解析原书插图

`POST /api/v1/books/import`（既有接口）解析 EPUB 时新增插图处理（TXT 无变化）：

- **识别**：章节 XHTML 中的 `<img src="…">`（及 `data-src` 懒加载属性）、`<svg><image xlink:href|href="…">`；`src` 可为 EPUB 包内相对路径或 `OEBPS/...` 绝对包内路径。SVG 矢量文件本身、远程 `http(s)`、`data:`、`mailto:`、`javascript:` 一律不导入并写入导入 `warnings`。
- **校验与限额**：按文件头魔数只接受 PNG / JPEG / GIF / WEBP；**每本书最多 200 张、单张 ≤ 5MB、合计 ≤ 30MB**；超限/无法识别的图片被跳过并 warning；文件名由服务端生成（`a0001.png` …），原始名只记录在元数据中，不落盘为路径。
- **落盘**：图片写入 `data/books/<bookId>/assets/<assetId>.<ext>`，并写 `assets.json`（`{ schemaVersion:1, assets:[{id,file,mime,bytes,originalName,caption,width?,height?,createdAt}] }`）。`meta.json` 新增 `imageCount`（成功导入的原书插图数）与 `assetCount`。
- **章节正文**：图片在原位置被替换成独占行的 `![图注](asset:<assetId>){width=medium}` 标记（图注取 `alt`/`title`，清洗后 ≤120 字；无 alt 则为空）。`chapters.json` 的 `charCount` 仍只统计纯文本（不包含插图与标记）。原书章节接口 `GET /books/:id/chapters/:index` 返回的 `content` 含有 `asset:` 标记，前端阅读/试读时渲染成图片；**口味分析、故事圣经、摘要等文本处理全部通过 `extractPlainText` 去掉插图标记**。
- **读取路由**：`GET /api/v1/books/:id/assets/:assetId`（新增）返回原书插图字节流；`assetId` 必须匹配 `^[A-Za-z0-9_-]{1,40}$` 且存在于 `assets.json`；只读取 `assets/` 下的 png/jpg/jpeg/gif/webp；响应 `Cache-Control: private, max-age=600`、`X-Content-Type-Options: nosniff`；支持 `?token=`（已加入媒体查询令牌白名单）；不存在返回 404 `ASSET_NOT_FOUND`。书籍列表/详情/导入结果中的 `imageCount` 可用于展示「N 张原书插图（仅预览/阅读显示，口味分析只用文字）」。
- 未导入 SVG 的原文 `<svg>` 内容在纯文本提取时仍按既有 HTML→文本逻辑处理，不会变成可执行脚本；导入的 XHTML/OPF 从不直接提供给浏览器渲染。

### 14.5 里程碑 4 新增错误码与字段/行为变更

| 项 | 值/位置 | 说明 |
|---|---|---|
| `IMAGE_NOT_FOUND`（新增错误码） | 404 | 图片库 PATCH/DELETE 或人物关联引用了不存在的图片 |
| `ASSET_NOT_FOUND`（新增错误码） | 404 | `GET /books/:id/assets/:assetId` 找不到资源（ID 非法或文件不存在） |
| `CHAPTER_NOT_FOUND`（既有） | 404 | 单章导出/章节读取不存在章节 |
| `VALIDATION_ERROR`（既有） | 400 | 手动保存空内容；恢复版本后内容为空或无可渲染内容；导出 format 非法；mdzip/epub 无已写章节；大纲/故事圣经校验 |
| `PAYLOAD_TOO_LARGE`（既有） | 413 | 上传图片超过 `security.maxImageBytes` |
| `character.image/generate` & `image/upload` 响应 | 新增 `libraryImage` | 与图库记录一致（失败时无该字段并写 warning，旧字段不变） |
| `GET /chapters/:cid` | 语义变更 | `content` 为清理后内容（失效图片标记不返回）；`wordCount` 为纯文本字数 |
| `GET /chapters/:cid/versions` & 单版本 | 新增 `imageCount`；`preview` 为纯文本 | `action` 新增 `restore`（恢复版本）、`save` 手动保存（既有） |
| `GET /books/:id`、`GET /books` | 新增 `imageCount` | 原书插图数量；`charCount` 不计插图 |
| `GET /books/:id/assets/:assetId` | 新路由 | 原书插图受控读取（见 §14.4） |
| `GET /projects/:id/export` | 新格式 & 新响应头 | `format=mdzip|epub` 与 `X-Export-*` 头（见 §14.3）；`format=md` 图片链接改为 `images/<file>` |
| `GET /projects/:id/chapters/:cid/export` | 新路由 | 单章 TXT |
| 全自动连写 / 对话 / 大纲 / 人物 / 故事圣经 | 无破坏性变更 | 写后自检/圣经更新/摘要仍只吃纯文本 |
| 演示数据 `POST /demo/seed` | 无变更 | 示例书无插图 |

### 14.6 示例：读取导出与图片库（Node 18+）

```js
const base = 'http://127.0.0.1:8787/api/v1';
const headers = token ? { Authorization: `Bearer ${token}` } : {};

// 读取章节（返回清理后的正文与纯文本字数）
const { data: { chapter } } = await (await fetch(`${base}/projects/${pid}/chapters/${cid}`, { headers })).json();

// 上传图片（multipart）
const fd = new FormData();
fd.append('file', new Blob([pngBytes], { type: 'image/png' }), 'dock.png');
fd.append('caption', '雾港码头');
const up = await (await fetch(`${base}/projects/${pid}/images`, { method: 'POST', headers, body: fd })).json();
const imageId = up.data.image.id;

// 手动保存含图文正文（保存后生成新版本；图片标记须属于本项目图片库）
await fetch(`${base}/projects/${pid}/chapters/${cid}`, {
  method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({ content: `雾从港口漫上来。\n\n![雾港码头](img:${imageId}){width=medium}\n\n柜台上的信堆得很高。` }),
});

// 单章 TXT 与全书 EPUB（确定性，无 AI）
const one = await fetch(`${base}/projects/${pid}/chapters/${cid}/export?format=txt`, { headers });
const file = one.headers.get('content-disposition'); // attachment; filename*=UTF-8''第001章-…
const epub = await fetch(`${base}/projects/${pid}/export?format=epub`, { headers });
const buf = Buffer.from(await epub.arrayBuffer()); // ZIP：mimetype 首条未压缩 + OEBPS/…
```

### 14.7 里程碑 4 已知限制（API 口径）

- 单章导出目前仅支持 `format=txt`；其他 format 返回 400（全书导出支持四种）。
- `format=md` 为单文件 Markdown，不内嵌图片；需要图片自包含时请用 `format=mdzip` 或 `format=epub`。
- 图片库记录 `width/height` 暂为 `null`（未解析像素尺寸）；画图工坊（下一里程碑）将复用本图片库与 `style/prompt/model` 字段。
- EPUB 由自实现打包器生成，未引入独立 `epubcheck`；测试校验了 ZIP 结构、首条 `mimetype(stored)`、`container.xml`/OPF/nav/章节 XHTML/图片条目与转义。
- AI 改写（重写/扩写/润色）保留原插图标记到新正文末尾，不保持图片在原文中的精确位置；需要精确排布时请使用章节编辑器手动移动图片块。

---

## 15. 里程碑 5 · 画图工坊 API（场景描述 / 出图 / 默认画风 / 图库编辑 / 插入章节）

画图工坊复用 M4 的项目图片库（`images.json` + `images/`）与人物图鉴（故事圣经 `characters[]`）。文本画面情节描述走官方 DeepSeek（`textModel`，默认 `deepseek-flash`，`thinking:false` 轻量调用）；出图走 `imageModel`（预设硅基流动，`/images/generations`，Z-Image-Turbo 主模型失败自动备用模型）；**不调用 AI 的只有图库读取/编辑/删除、默认画风、插入章节与宽高解析**。

### 15.1 画风预设与画幅

`GET /api/v1/art/style-presets`（无需作品；启用 Token 时同样需要鉴权）

```json
{ "ok": true, "data": {
  "groups": [
    { "id": "anime", "label": "二次元", "presets": [
      { "id": "anime-guofeng", "name": "国风二次元", "group": "anime", "prompt": "国风二次元插画，工笔线条与赛璐璐上色结合…" },
      { "id": "anime-jp", "name": "日系二次元", "prompt": "…" }, { "id": "anime-cel", "name": "赛璐璐", "prompt": "…" },
      { "id": "anime-painterly", "name": "厚涂二次元", "prompt": "…" }, { "id": "anime-kr", "name": "韩系半厚涂", "prompt": "…" }, { "id": "anime-stand", "name": "二次元立绘", "prompt": "…" }
    ] },
    { "id": "common", "label": "常见风格", "presets": [
      { "id": "ink", "name": "水墨", "prompt": "…" }, { "id": "guofeng", "name": "国风工笔", "prompt": "…" }, { "id": "photo", "name": "写实摄影", "prompt": "…" },
      { "id": "watercolor", "name": "水彩", "prompt": "…" }, { "id": "oil", "name": "油画", "prompt": "…" }, { "id": "pixel", "name": "像素", "prompt": "…" },
      { "id": "cyber", "name": "赛博朋克", "prompt": "…" }, { "id": "dark-fantasy", "name": "暗黑幻想", "prompt": "…" }, { "id": "picturebook", "name": "绘本", "prompt": "…" }
    ] }
  ],
  "presets": [ { "id": "…", "name": "…", "group": "anime|common", "groupLabel": "二次元|常见风格", "prompt": "…" } ],
  "aspects": [ { "id": "portrait", "label": "竖图", "size": "1024x1536" }, { "id": "square", "label": "方图", "size": "1024x1024" }, { "id": "landscape", "label": "横图", "size": "1536x1024" } ]
} }
```

- 预设是服务端唯一事实来源（15 个：二次元 6 + 常见风格 9）；名称/提示词供前端 chips 展示并填入「画风提示词」输入框，用户可自由改写/追加。
- 画幅：`portrait` 竖图默认 `1024x1536`、`square` 方图 `1024x1024`、`landscape` 横图 `1536x1024`；若模型不支持所请求尺寸（上游 400 `MODEL_BAD_REQUEST`），自动按尺寸链重试（最后兜底 1024x1536 / 1024x1024 / 768x1024 / 512x512；竖图会额外包含 `imageModel.characterSize`）；响应 `meta.sizesTried` 记录尝试顺序。

### 15.2 画面情节描述

`POST /api/v1/projects/:id/scene-description`

| 请求字段 | 类型 | 说明 |
|---|---|---|
| `characterId` | string? | 人物（故事圣经角色 id）；自由创作模式不可传；传了则 404 `CHARACTER_NOT_FOUND` |
| `chapterId` | string? | 参考章节 id（只用其纯文本作为气质/情节参考）；不存在 404 `CHAPTER_NOT_FOUND` |
| `hint` | string? ≤900 字 | 用户补充想法（人物模式，最高优先）或自由创作模式下用户当前的画面描述（`freeform:true` 时必填） |
| `freeform` | boolean? | `true`=自由创作「AI 帮我把描述写得更具体」：不需要人物/大纲/章节，只具体化 `hint`，不改变其核心内容 |

成功 `200 { sceneDescription, model, freeform, characterId, chapterId, usage }`：`sceneDescription` 为清洗后的一段 80~200 字中文画面描述（去代码围栏/「画面情节描述：」等前缀/包裹引号，超长截断 500 字；正文 <10 字视为模型异常）。人物模式提示词包含：人物设定（姓名/定位/身份/性格/外貌/动机/弱点/关系/当前状态/简介/详述）、作品大纲摘要（核心卖点/主题/钩子/主线六拍/分章大纲/伏笔）、参考章节节选（纯文本前 1500 字）、用户补充想法（明确标注最高优先）；自由创作提示词只包含用户描述（不含人物设定/大纲/章节）。

错误：400 `MODEL_NOT_CONFIGURED`（未配置文本模型，message 引导去设置；不伪造结果）；400 `VALIDATION_ERROR`（字段类型/超长/自由创作缺描述/自由创作带人物/未知字段）；404 `PROJECT_NOT_FOUND`/`CHARACTER_NOT_FOUND`/`CHAPTER_NOT_FOUND`；502 `MODEL_BAD_RESPONSE`；上游错误归一化为 `MODEL_TIMEOUT`/`MODEL_RATE_LIMITED`/`MODEL_UPSTREAM_ERROR` 等（沿用 §4）。参数/资源校验失败不会调用模型。

```json
// POST /api/v1/projects/p_xxx/scene-description
{ "characterId": "ch_xxx", "chapterId": "c_xxx", "hint": "站在雾港码头回望，手里捏着一封退信" }
// 200
{ "ok": true, "data": { "sceneDescription": "林晚站在雾港码头的旧钟下回望，手里捏着一封泛黄退信……", "model": "deepseek-flash", "freeform": false, "characterId": "ch_xxx", "chapterId": "c_xxx", "usage": { "prompt_tokens": 0, "completion_tokens": 0 } } }
```

### 15.3 画图生成（保存到项目图片库）

`POST /api/v1/projects/:id/images/generate` → `201`

| 请求字段 | 类型 | 说明 |
|---|---|---|
| `sceneDescription` | string 必填，≤1200 字 | 画面情节描述（前端可编辑后的最终文本，用户要求最高优先；也是最终 prompt 的第一段） |
| `characterId` | string? | 人物（故事圣经 id）；不存在 404 `CHARACTER_NOT_FOUND` |
| `freeform` | boolean? | 自由创作（不关联人物）；`freeform:true` 与 `characterId` 互斥（400） |
| `stylePreset` | string? | 画风预设 id（或中文名）；为空/null = 不用预设；未知 → 400 `VALIDATION_ERROR` |
| `stylePrompt` | string? ≤500 字 | 用户的画风提示词（**优先级最高**）。前端点选预设时会把预设文本填入该字段；若内容包含该预设文本，服务端会把「预设提示词之外的剩余部分」识别为用户自定义词（`splitCustomStyle`），避免最终提示词重复；若用户整段改写则整段都算用户自定义词 |
| `caption` | string? ≤300 字 | 图注；为空时默认「<人物名>·插画」/「自由创作·插画」/（`asPortrait`）「<人物名>·形象图」 |
| `aspect` | `portrait|square|landscape`? | 默认 `portrait`（见 §15.1） |
| `size` | string? `\d{2,5}x\d{2,5}` | 显式尺寸，覆盖 `aspect` 默认尺寸（仍会按尺寸链重试） |
| `seed` | integer? | 可选种子（传给 ImageAdapter） |
| `asPortrait` | boolean? | 仅人物图鉴联动使用：必须带 `characterId`（否则 400）。成功后把生成结果设为该人物当前形象图并追加 `imageHistory`（`source: 'character'`，默认图注「<人物名>·形象图」） |

**画风取值语义**：若请求体完全未带 `stylePreset` 与 `stylePrompt` 两个键，则自动使用作品默认画风（`project.artStyle`，见 §15.4）；只要带了任一键（哪怕是 `null`/`""`）就按本次请求显式取值，不回退默认。作品默认画风为空时无画风。前端会在选中作品时把默认画风预填到输入框（预设提示词 + 自定义追加部分），因此用户可在生成前直接看到并修改。

**最终 prompt 拼装（确定性，`buildArtPrompt`；不额外调用模型）**：
1. `画面情节描述（最高优先，用户已确认）：<sceneDescription>`；
2. 若 ①用户自定义画风词 非空：`画风要求（用户自定义，优先级最高）：<自定义词>`（**排在预设之前**）；
3. 若选了预设：`画风预设（<预设名>）：<预设提示词>`；
4. 若选了人物：`人物设定：<姓名，定位，身份；外貌：…；气质：…>`；
5. `构图与画质：<竖/方/横构图与比例>，单人人物立绘/插画，主体清晰，五官与手部结构准确，服饰与设定相符，光影自然，细节丰富，高质量插画。`；
6. `画面中不要出现任何文字、字幕、水印、签名或 logo。`
最终 prompt 最长 2400 字；`negativePrompt` 固定为「文字, 字幕, 水印, 签名, logo, 低清晰度, 变形的手指, 多余肢体, 五官错位」。

**记录字段（图片库 `images.json`，M4 基础字段 + M5 扩展）**：

| 字段 | 说明 |
|---|---|
| `type` | `generated`（画图工坊 / 人物图鉴生成）或 `uploaded` |
| `source` | `'gallery'`（画图工坊人物图/自由创作）· `'character'`（人物图鉴联动新流程）· `'character-portrait'`（旧人物接口/懒登记）· `'character-upload'`（人物上传）· `'library-upload'`（图库上传） |
| `characterId` | 关联人物 id 或 `null`（自由创作 = `null`） |
| `caption` | 图注（≤300；插入章节默认图片说明） |
| `sceneDescription` | 画面情节描述（可编辑并持久化；M4 旧记录为空串） |
| `style` / `styleName` / `stylePrompt` / `stylePresetId` | 组合画风文本 / 预设名（自定义时为「自定义画风」）/ 用户自定义画风词 / 预设 id |
| `prompt` / `model` / `requestedModel` / `fallbackUsed` / `size` | 最终提示词（含用户补充、设定、画质约束）、实际模型、请求主模型、是否使用备用模型、本次尝试的尺寸 |
| `aspect` / `freeform` | 画幅（portrait/square/landscape/null） / 是否自由创作 |
| `width` / `height` | 像素尺寸（M5 新增解析：PNG IHDR / JPEG SOF / WEBP VP8·VP8L·VP8X / GIF；解析失败为 null） |
| `bytes` / `mime` / `file` / `createdAt` / `id` | 同 M4；`url` 仍在响应中附加（`/api/v1/projects/<id>/media/<file>`，支持 `?token=`） |

成功响应：

```json
{ "ok": true, "data": {
  "image": { "id": "img_xxx", "type": "generated", "source": "gallery", "characterId": "ch_xxx", "caption": "雾港回望", "sceneDescription": "…", "styleName": "日系二次元", "stylePrompt": "青蓝色调，胶片颗粒", "style": "日系二次元 + 自定义：青蓝色调，胶片颗粒", "stylePresetId": "anime-jp", "prompt": "画面情节描述（最高优先，用户已确认）：…", "model": "Tongyi-MAI/Z-Image-Turbo", "requestedModel": "Tongyi-MAI/Z-Image-Turbo", "fallbackUsed": false, "size": "1024x1536", "aspect": "portrait", "freeform": false, "width": 1024, "height": 1536, "bytes": 0, "mime": "image/png", "createdAt": "…", "url": "/api/v1/projects/p_xxx/media/img_xxx.png" },
  "libraryImage": { "…": "同 image" },
  "character": null,
  "meta": { "model": "…", "requestedModel": "…", "fallbackUsed": false, "size": "1024x1536", "sizesTried": ["1024x1536"], "width": 1024, "height": 1536, "aspect": "portrait" }
} }
```

- `asPortrait:true` 时 `character` 为更新后的人物详情对象（含最新 `imageUrl`/`imageHistory`），与旧人物接口返回结构一致；生成失败不会新增图片、不会更新人物形象图。
- 上游失败：所有尺寸均被拒（400 `MODEL_BAD_REQUEST`，`details.sizesTried`）；主备模型均失败 → `MODEL_UPSTREAM_ERROR` 502；超时 `MODEL_TIMEOUT`；限流 `MODEL_RATE_LIMITED`；鉴权失败 `MODEL_AUTH_FAILED`；返回中文 message，可直接展示与重试。图片文件/索引写入失败同样不产生半条记录（先写库后更新人物；图片库写文件在索引追加前）。
- 未配置画图模型：400 `IMAGE_MODEL_NOT_CONFIGURED`（message 引导「设置 → 画图模型」）。文本模型未配置不影响本端点（`sceneDescription` 可由用户手写）。
- 旧接口 `POST /projects/:id/characters/:cid/image/generate`（M2）保留兼容（仅 `{prompt,size,seed}`，本地模板提示词）；新前端人物图鉴改用本端点并传 `asPortrait:true`。

### 15.4 作品默认画风

`PUT /api/v1/projects/:id/art-style`（不要求作品无运行任务；写入 `project.artStyle`，不影响正文）

| 请求字段 | 说明 |
|---|---|
| `stylePreset` | 画风预设 id（或中文名）；`null`/`""` 表示不用预设 |
| `stylePrompt` | 画风提示词（≤500 字；可选）；与预设重复的部分会被剔除（见 §15.3 说明），只存用户自定义追加词 |

- `stylePreset` 与 `stylePrompt` 至少提供一项（可同时给）；未知字段/未知预设/超长 → 400 `VALIDATION_ERROR`。
- 两者都为空（`stylePreset:null` 且 `stylePrompt:""`）→ **清除默认画风**，`project.artStyle = null`。
- 成功 `200 { project, artStyle }`：`project` 为完整作品对象（含 `artStyle`）；`artStyle` 结构 `{ presetId, presetName, presetPrompt, stylePrompt, style, updatedAt }` 或 `null`。`style` 形如「日系二次元 + 自定义：青蓝色调」（只选预设无追加时就是预设名）。
- 作品新建时 `artStyle: null`；`GET /projects/:id` 与列表均返回该字段；`PATCH /projects/:id` 不接受 `artStyle`（请用本端点）。生成图片时若请求未带画风字段则自动套用（§15.3）。
- 404 `PROJECT_NOT_FOUND`。

### 15.5 图库查看 / 编辑 / 上传 / 删除（M4 端点扩展）

- `GET /api/v1/projects/:id/images`：返回全部图片（新→旧），每项包含 §15.3 的新字段（`sceneDescription/styleName/stylePrompt/stylePresetId/prompt/model/requestedModel/fallbackUsed/size/aspect/freeform/width/height/source` 等）与 `url`。M4 旧记录缺少的新字段返回 `''`/`null`；首次访问仍会懒登记旧人物形象图。筛选（全部/人物图/自由创作/本地上传）由前端按 `type`/`characterId` 本地完成。
- `PATCH /api/v1/projects/:id/images/:imageId`：body 允许 `caption`（≤300 字）与 `sceneDescription`（≤1200 字），**至少一项**；只传一项时另一项不变；未知字段/类型错误/超长 → 400 `VALIDATION_ERROR`；404 `IMAGE_NOT_FOUND`。成功 `200 { image }`（最新完整记录）。图注与情节描述都持久化在 `images.json`。
- `POST /api/v1/projects/:id/images`（上传本地图片，沿用 M4）：multipart `file`+`caption` 或原始字节；PNG/JPG/WEBP 魔数、≤`security.maxImageBytes`（默认 8MB）；M5 起同时解析并记录 `width/height`，`sceneDescription` 默认空串，`type:'uploaded'`、`source:'library-upload'`，可用 PATCH 补图注/情节描述。
- `DELETE /api/v1/projects/:id/images/:imageId`：删除索引与文件；解除人物当前/历史形象图引用；章节中失效标记在读取/保存/导出处清理（不影响已存版本内容，读取时清理）。成功 `{ deleted:true, id }`。

### 15.6 插入图片到章节

`POST /api/v1/projects/:id/images/:imageId/insert`

| 请求字段 | 说明 |
|---|---|
| `chapterId` | 必填，目标章节 id；必须与图片同属路径中的项目（跨作品章节/图片 → 404 `CHAPTER_NOT_FOUND` / `IMAGE_NOT_FOUND`） |
| `caption` | 可选，覆盖图片说明（≤? 不单独限制长度，经 `sanitizeImageCaption` 清洗：去方括号/换行、截断 120 字）；不传时用图片 `caption`，仍为空则回退 `sceneDescription`（截断 120），再空则为空（渲染为 `[插图]`） |

- 行为：读取章节当前正文（去除末尾空白）→ 文末追加空行 + 独占行图片标记 `![说明](img:<imageId>){width=medium}` → 调用 `chapterService.saveManual` 保存为 `draft` 并**生成一个新版本**（`action:'save'`）；纯文本字数不变（插图不计字数）；`status` 若原本是 `done` 会被保存为 `draft`（与其他手动保存一致，可在章节编辑中继续调整）。
- 自动连写/大纲任务进行中调用返回 409（与修改章节一致：`AUTO_WRITE_IN_PROGRESS` / `PROJECT_BUSY`）。
- 成功 `200 { chapter, version, imageId, marker, position:'end' }`：`chapter` 为保存后的章节（含清理后的 `content`/`wordCount`/`status`/`currentVersionId`），`version` 为新版本记录。
- 错误：400 `VALIDATION_ERROR`（缺少/非法 `chapterId`、非法 `caption`、未知字段）；404 `IMAGE_NOT_FOUND`/`CHAPTER_NOT_FOUND`/`PROJECT_NOT_FOUND`。

```json
// POST /api/v1/projects/p_xxx/images/img_xxx/insert
{ "chapterId": "c_xxx" }
// 200
{ "ok": true, "data": { "chapter": { "id": "c_xxx", "content": "……原文……\n\n![雾港回望](img:img_xxx){width=medium}", "wordCount": 315, "status": "draft", "currentVersionId": "v_xxx" }, "version": { "versionId": "v_xxx", "action": "save", "wordCount": 315, "imageCount": 1 }, "imageId": "img_xxx", "marker": "![雾港回望](img:img_xxx){width=medium}", "position": "end" } }
```

### 15.7 M5 新增/变更字段与错误码汇总

| 项 | 说明 |
|---|---|
| 新增端点 | `GET /api/v1/art/style-presets`、`POST /projects/:id/scene-description`、`POST /projects/:id/images/generate`、`PUT /projects/:id/art-style`、`POST /projects/:id/images/:imageId/insert` |
| 变更端点 | `PATCH /projects/:id/images/:imageId` 新增 `sceneDescription`；`GET /projects/:id/images` 返回新字段；`POST /images` 上传记录填充 `width/height`；人物旧生成/上传接口记录宽高并保留 `libraryImage` |
| 作品对象 | 新增 `artStyle: null | { presetId, presetName, presetPrompt, stylePrompt, style, updatedAt }`；新建默认 `null` |
| 错误码 | 复用既有：`VALIDATION_ERROR`(400)、`PROJECT_NOT_FOUND`/`CHARACTER_NOT_FOUND`/`CHAPTER_NOT_FOUND`/`IMAGE_NOT_FOUND`(404)、`MODEL_NOT_CONFIGURED`(400)、`IMAGE_MODEL_NOT_CONFIGURED`(400)、`MODEL_BAD_REQUEST`(400)、`MODEL_AUTH_FAILED`/`MODEL_RATE_LIMITED`/`MODEL_TIMEOUT`/`MODEL_NETWORK_ERROR`/`MODEL_UPSTREAM_ERROR`/`MODEL_BAD_RESPONSE`(502 等)、`AUTO_WRITE_IN_PROGRESS`/`PROJECT_BUSY`(409)；无新增错误码 |
| 日志 | 仅记录 projectId/imageId/characterId/model/size/耗时/字节数等，不记录 API Key、完整提示词正文 |

### 15.8 M5 已知限制（API 口径）

- 场景描述输出约 80–200 字，但长度依赖模型；服务端只做清围栏/前缀/引号与 500 字截断，不做硬性 200 字截断。
- 画图上游对尺寸/模型支持可能变动；竖图默认 1024x1536，失败会按尺寸链重试（可能增加调用次数）；主模型失败自动切备用模型（响应 `fallbackUsed:true`，`meta.sizesTried` 记录尺寸）。
- 画风重复去除为文本包含匹配（预设提示词原文被用户改写后即视为纯自定义词，同时仍会追加预设原文）。
- 生成图片宽高解析只读图片头，不验证图片可完整解码；旧 M4 记录与懒登记的旧人物图的 `width/height` 仍为 `null`。
- `insert` 固定插入章末、宽度 `medium`；不提供位置偏移参数（可在创作台章节编辑器里移动/改宽度）。
- 画图工坊不提供“参考图/图生图/局部重绘/负面提示词自定义”，仅文生图；生成内容由模型决定，请遵守 [README](../README.md) 的使用须知与注意事项。

### 15.9 里程碑 6 备注（无新增端点）

- **旧图片宽高懒回填**：`GET /api/v1/projects/:id/images` 现在会对 `width/height` 为 `null` 的旧记录（M4 及更早）在读取时按图片文件头解析并写回 `images.json`（PNG/JPEG/WEBP/GIF）；文件缺失/损坏/无法解析时保持 `null` 且不报错。`GET /projects/:id/images/:imageId` 并不存在（只支持列表、PATCH、DELETE；需要单张读取用列表或媒体路由）。生成/上传/人物图接口不受影响。
- **字段/行为**：无新增请求字段或错误码；`registerGenerated`、`update`、`insert` 等同 §15.3–§15.6。
- **导出**：真实链路导出样本（1 章 + 1 图）通过 EPUBCheck 5.4.0（EPUB 3.3 规则：0 fatals / 0 errors / 0 warnings / 0 infos）；结构自检断言仍保留在 `tests/studio.test.mjs` 与 `tests/smoke/real-release.mjs`。
- **版本**：`GET /api/v1/health` 返回 `version: "0.1.0"`（来自 package.json）；本轮未改 API 语义。

---

## 16. v0.2.0 阶段 1：模型通道、按任务分配、思考强度、临时切换与主题

> 详细说明见 [docs/MODELS.md](MODELS.md)。本节列出 API 变化；旧字段/端点保持兼容。

### 16.1 设置字段（`GET/PUT /api/v1/settings`）

- 新增 `channels: Channel[]`（最多 20 条；整表替换）：
  - `id?`（2–80 位字母/数字/下划线/短横线；省略由服务端生成）、`name`、`provider`（`deepseek|siliconflow|openrouter|openai|custom`）、`baseUrl`（http/https 必填）、`apiKey`、`models:[{id, capabilities:['text'|'image'|'embedding'], thinking?:boolean}]`（每通道最多 100 个，模型 id 不重复，能力至少一种）。
  - 对外公开视图：`channels[].apiKey` 恒为 `''`，附 `apiKeyConfigured` 与 `apiKeyMasked`；日志脱敏同样覆盖 channels 的 Key。
  - 密钥语义：省略或 `"__KEEP__"` 保留（按通道 id 匹配旧值）；`""` 清空（覆盖 env 层）；非空新值覆盖。新增通道省略 Key 视为空。
  - 迁移：若 `settings.json` 中无 `channels` 且生效通道为空，由旧 `textModel/imageModel/embedding`（含 env 层）自动生成通道（文本 `ch_text`；画图与 embedding 同 baseUrl+Key 时合并为 `ch_siliconflow`/`ch_media`，否则分别 `ch_image`/`ch_embedding`），不重复、不丢 Key、不主动落盘 env Key；旧 `imageModel.fallbackModel` 迁移为 `taskModels["image.generate"].fallbackModel`。一旦保存过 `channels`（含 `[]`）不再自动迁移。
- 新增 `taskModels: Record<TaskId, {channelId:string|null, model:string|null, thinking:'auto'|'off'|'low'|'high'|'max', fallbackModel:string|null}>`：
  - 15 个任务 id：`taste.map`、`taste.reduce`、`taste.global`、`keywords.suggest`（预留）、`outline`、`chapter.write`、`chapter.revise`、`chat.reply`、`consistency`、`bible.update`、`characters.extract`、`art.scene`、`persona.wrap`、`image.generate`、`embedding`。
  - 支持局部补丁 `{taskModels:{outline:{...}}}`（未涉及任务不变）；默认全部 `{channelId:null, model:null, thinking:'auto', fallbackModel:null}`（自动选首个具备能力的通道/模型，Auto 不传思考参数）。
  - 保存时强校验：能力不匹配 `MODEL_CAPABILITY_MISMATCH`；通道不存在 `MODEL_CHANNEL_NOT_FOUND`；模型/备用模型不存在 `MODEL_NOT_FOUND`；非文本任务设非 auto 思考返回 `VALIDATION_ERROR`；非 `image.generate` 任务带备用模型返回 `VALIDATION_ERROR`。
- `theme`：`light|dark|system`；外观切换立即 `PUT /settings {theme}` 自动保存（无保存按钮），服务端为权威来源，localStorage 仅缓存。

### 16.2 新增端点

| 方法与路径 | 说明 |
|---|---|
| `GET /api/v1/model-catalog` | 返回 `{tasks, groups, capabilities, thinkingLevels, providers, modelIdPlaceholder}`；用于设置页与外部工具；无模型调用。 |
| `POST /api/v1/channels/test` | body `{channelId?, channel?, kind?, model?}`。`channel` 可为未保存草稿（`apiKey:"__KEEP__"` 时沿用该 id 的已保存 Key）；`kind` 为 `text|image|embedding`，省略时测试该通道具备的全部能力。逐项返回 `results:[{kind, ok, model?, latencyMs, error?}]`（HTTP 200，整体 `ok=all(ok)`；单 kind 时同时平铺字段）。文本测试发一条极短对话；embedding 测试发一条短文本；画图测试只调 `GET /models`，不生成图片。缺 Key 草稿返回 400 `MODEL_NOT_CONFIGURED`。 |
| `POST /api/v1/channels/fetch-models` | body `{channelId?, channel?}`；调通道 `GET /models`；返回 `{channelId, latencyMs, models:[{id, ownedBy, suggestedCapabilities}]}`（能力按模型名自动推断）。 |

### 16.3 本次临时 override（不落盘）

- `POST /api/v1/projects/:id/chat`、`/chapters/:cid/generate`、`/chapters/:cid/check`、`/outline/generate`、`/story-bible/update`、`/characters/extract`、`/characters/:cid/image/generate`、`/scene-description`、`/images/generate` 新增可选 `override: {channelId?, model?, thinking?}`（其他字段 400 `VALIDATION_ERROR`）。
- `POST /api/v1/books/:id/analyze` 与 `POST /api/v1/taste/rebuild` 新增 `override`；单书分析支持 `override: {map?: Override, reduce?: Override}`（分别对应 `taste.map` / `taste.reduce`），其他顶层键 400。
- 语义：仅本次请求生效；不写入 `settings.json`/`taskModels`；能力必校验（文本任务不能临时切 image 模型，生图任务不能切 text 模型）；仅给 `model` 时在通道中按能力查找；仅给 `thinking` 时沿用任务模型；画图/向量任务传非 auto 思考返回 400 `VALIDATION_ERROR`。
- 失败错误：未知任务 `MODEL_TASK_NOT_FOUND`、通道不存在 `MODEL_CHANNEL_NOT_FOUND`、模型不存在 `MODEL_NOT_FOUND`、能力不匹配 `MODEL_CAPABILITY_MISMATCH`。

### 16.4 思考强度与请求参数

- 档位 `auto`（不传参数）/`off`/`low`/`high`/`max`，仅文本任务；`auto` 为默认。
- DeepSeek 官方实测映射：`off → reasoning_effort:"none"`、`low → "low"`、`high → "high"`、`max → "max"`；`auto` 不传。详见 `docs/MODELS.md §3`（探测 10 次极小请求，含 `reasoning_tokens` 对比）。
- 其他 provider 方言：OpenAI/custom 通用 `reasoning_effort`（max→high、off→none）；OpenRouter `reasoning.effort`/`{enabled:false}`；SiliconFlow `enable_thinking`。上游 400/422 表示不支持该参数时自动剥离并重试一次。
- 旧调用兼容：无 `taskId` 的 LLM 调用按 `chapter.write` 解析（且 `thinking:false` 等价 `off`）；旧 `imageModel/embedding` 字段仍可读取/更新（在未保存过 channels 时反映到迁移通道）。

### 16.5 新增错误码

| 错误码 | HTTP | 说明 |
|---|---|---|
| `MODEL_TASK_NOT_FOUND` | 400 | 未知任务 id |
| `MODEL_CHANNEL_NOT_FOUND` | 400（`/channels/test` 指定不存在 channelId 时为 404） | 通道不存在 |
| `MODEL_NOT_FOUND` | 400 | 模型不存在（含备用模型） |
| `MODEL_CAPABILITY_MISMATCH` | 400 | 任务/override/备用模型能力不匹配 |

兼容：`MODEL_NOT_CONFIGURED.details.setting` 仍保留旧值 `textModel.apiKey`（并附 `channelsSetting:'channels'`、`taskId`）；画图旧错误保留 `imageModel.apiKey`（附 `channelsSetting`、`taskId`）。

### 16.6 变更端点（请求/响应字段）

- 以下业务错误码由统一解析层产生并在调用时返回：`MODEL_NOT_CONFIGURED`（400）、`EMBEDDING_NOT_CONFIGURED`（400）、`IMAGE_MODEL_NOT_CONFIGURED`（400，画图业务入口的友好包装）。
- `/api/v1/health` 版本 `version` 随 package.json 升至 `0.2.0`。
- 模型调用 `LLMAdapter.chat/chatJson` 返回新增可选 `taskId/channelId/thinking/reasoningContent`；`image` 结果 `requestedModel/fallbackUsed` 语义不变。

---

## 17. v0.2.0 阶段 2：逐章分析 v2、立即总评、断点续跑、文笔增强（S1–S6）与文风贴合度（style.fit）

所有接口仍为同源 `GET/POST/PUT/PATCH/DELETE /api/v1/*`，响应信封 `{ok:true,data}` 或 `{ok:false,error:{code,message,details?}}`。分析类长任务异步执行，返回 `202 { taskId, status, task }`；进度通过 `GET /tasks/:id`、`GET /tasks/:id/events`（SSE）或 `book:<id>` 频道获取。

### 17.1 设置项（ `PUT /settings` 的 `analysis` 补丁，`GET /settings` 可读）

| 字段 | 默认 | 校验 | 说明 |
|---|---|---|---|
| `analysis.defaultMode` | `"chapter"` | `chapter` / `whole` | 单书页「开始分析」未显式传 `mode` 时的默认方式；页面仍可临时切换 |
| `analysis.shortMerge.enabled` | `true` | 布尔 | 短章合并开关：相邻短章（字数 ≤ threshold）合并为一批，一次模型调用后按章回填 |
| `analysis.shortMerge.threshold` | `1500` | 整数 200–10000 | 短章阈值（纯文本字数，去空白） |
| `analysis.shortMerge.maxBatchChars` | `6000` | 整数 1000–30000，且 ≥ threshold | 单批上限；长章独立成批 |
| `analysis.concurrency` | `3` | 整数 1–4 | 逐章分析并发 worker 数（同时进行的批次/章节调用数） |
| `analysis.styleMetrics` | `true` | 布尔 | S1 文笔硬指标（纯本地；关闭时不计算、不写 `styleMetrics.json`、报告不展示「文笔指纹」） |
| `analysis.styleFit` | `false` | 布尔 | S5 文风贴合度自评：开启后每次章节生成/改写自动评估（`style.fit` 任务） |
| `analysis.clicheWords` | 内置 99 词 | 字符串数组（≤300 条、每条 ≤30 字、去空白去重；空数组合法但建议用默认词表） | S4 AI 腔/套路词表 |

- 嵌套的 `shortMerge` 支持部分更新：`PUT {analysis:{shortMerge:{enabled:false}}}` 只改 enabled，保留已保存的 threshold / maxBatchChars。
- 另有 `GET /api/v1/taste/cliche-words/default` → `{clicheWords:[…], count}`（内置默认词表，用于「恢复默认词表」）。
- 校验失败返回 `400 VALIDATION_ERROR`（`details.field` 如 `analysis.concurrency`、`analysis.shortMerge.threshold`）。

### 17.2 发起分析（扩展）`POST /books/:id/analyze`

请求体：`{ mode?: "chapter"|"whole", reset?: boolean, supplement?: string, updateGlobal?: boolean, override?: { map?: {channelId?,model?,thinking?}, reduce?: {…} } }`

- `mode` 省略取 `settings.analysis.defaultMode`（默认 `chapter`）。非法值 400；`whole + reset:true` 400。
- **逐章分析（chapter）**：
  - `reset` 省略或 `false` = **开始 / 继续**：只处理「未完成」章节（无记录或 `status !== 'done'`），已完成章节不重做；全部章节都已完成时返回 `409 ANALYSIS_NOTHING_TO_DO`。
  - `reset:true` = **重新开始**：清空 `chapter-analyses.json` 进度后从头逐章分析（旧 `profile.json` 暂保留，直到新总评完成）。
  - 任务类型 `book_analysis`（`meta.mode='chapter'`）；阶段：`preparing` → `extracting`（逐章/批次并发）→（全部章节完成后）`summarizing` → `saving` → `examples` → `embedding` →（可选）`updating_global` → `finalizing`。
  - 只有**全部章节完成**（done == 非空章节数）时才自动执行一次逐章总评；部分章节失败/取消时任务以 completed/cancelled 结束但不生成总评，可继续分析未完成章节或直接「立即总评」（≥1 章完成即可）。
  - 任务结果：`{ bookId, mode:"chapter", autoSummarized, analyzed, failedThisRun, profile:null|摘要, basedOnChapters, totalChapters, incomplete, chaptersDone, chaptersFailed, chaptersTotal, batches, batchMerged, warnings, profileStale, usage, durationMs }`。
  - 取消：`POST /tasks/:id/cancel`（沿用）；已完成章节检查点保留、在途请求 abort；不写半成品总档案；旧档案保留并把 `profileStale=true`（若已有档案）；`meta.status` 回到 `analyzed`（有档案）或 `pending`（无档案）。
- **整本分析（whole）**：原 01 分块抽取 → 02 汇总流程不变（兼容旧测试/旧档案）；成功后 `profile.mode='whole'`、`profileStale=false`；`reset` 不允许。
- 两种模式都要求对应任务已配置（`llm.ensureConfigured('taste.map' / 'taste.reduce', override)`），未配置/能力不匹配返回 `MODEL_*` 错误且不创建任务。

### 17.3 分析状态 `GET /books/:id/analysis`（扩展字段）

原字段保留：`bookId, status, running, latestTask, lastAnalyzedAt, profileAvailable, lastError, degraded`。新增：

- `mode`：`chapter` / `whole` / `summarize`（`meta.analysis.mode`）；`lastRun`：最近一次运行（含取消/失败/完成）的记录。
- `profileStale`、`profileStaleAt`：已有总评是否因章节记录变化而过期（无档案时恒 `false`）。
- `basedOnChapters`（来自 profile.stats）、`profileTotalChapters`。
- `chapterProgress`：`{done, failed, analyzing, pending, skipped, total, need, percent, allDone, anyDone}`（`need = total - skipped` 为空正文章节；空章不计入分母）。
- `canSummarize = chapterProgress.anyDone`；`canResume = !allDone && (pending+analyzing+failed) > 0`。
- `lastRun = { taskId, mode, selective, autoSummarized, status: 'completed'|'partial'|'cancelled'|'failed', startedAt, finishedAt, durationMs, usage:{calls,promptTokens,completionTokens,retries,embeddingCalls,embeddingTokens}, chaptersDone, chaptersFailed, chaptersTotal, basedOnChapters, examples?, embedded?, error? }`（纯本地持久化，刷新后仍在；v0.2.1 的失败形态与错误 details 见 §19.1）。

### 17.4 章节分析记录

- 文件：`data/books/<id>/chapter-analyses.json`：`{ schemaVersion:1, bookId, updatedAt, chapters: { "<index>": record } }`。
- `record = { index, title, status:'done'|'failed', analyzedAt, model, batchWith?:[index…], degraded?:bool, result?:{ summary, sceneType, plotPoints[], characters[], plotTypes[], style:[{aspect,observation}], structure:[{aspect,observation}], cautions[], quotes:[{text, source, tag}], anchor?:{text, source} }, stats?:{quotesTotal,quotesKept,quotesDropped}, attempts, cliche?:{total,distinct,hits:[{word,count,contexts:[{before,text,after}]}]}, error?:{code,message,at} }`。
- 未落盘 / 状态为 pending 的章节不在文件中；接口列表中状态为 `pending`（或空正文 `skipped`）。`analyzing` 仅用于遗留状态展示。
- 短章合并批次：`batchWith` 为同批其余章节 index；每章引文只能用该章正文逐字校验（去空白后比较，4–1200 字），失败只影响该章（`degraded=true`，按 `analysis.maxMapRetries` 重试，保留最优候选）。
- `sceneType` 取值：`开篇 / 对话 / 心理 / 打斗 / 环境 / 氛围 / 转折 / 冲突 / 章末钩子 / 爽点 / 其他`（未知归一为「其他」）。
- S1：`data/books/<id>/styleMetrics.json`：`{ schemaVersion, bookId, updatedAt, mode, overall: <指标>, chapters: { "<index>": <指标> } }`；`overall` 为已分析章节按字数加权汇总，并写入 `profile.styleMetrics`。
- 单章时间线：每章完成即写盘（并发下通过串行写盘队列）；进度写盘节流不影响检查点。

### 17.5 章节分析接口

| 方法与路径 | 说明 |
|---|---|
| `GET /books/:id/chapter-analyses?status=&q=&limit=&offset=` | 章节分析列表（轻量，不含完整引文/要点）。`status` ∈ `done / failed / pending / skipped`（可省略）；`q` 匹配「序号/标题/摘要/人物/情节类型」；`limit` 1–500（默认 100）。返回 `{ bookId, total, allTotal, offset, limit, items:[{index,title,charCount,status,degraded,analyzedAt,model,batchWith,error,summary,plotTypes,characters,sceneType,clicheTotal}], hasMore, counts: chapterProgress, stale, profileStale }`（`total` 为筛选后总数，`allTotal` 为全书章节数） |
| `GET /books/:id/chapters/:index/analysis` | 单章详情：`{ bookId, index, chapter:{index,title,charCount}, record \| null, status, cliches:{total,distinct,hits}, profileStale }`；`cliches` 为按**当前** `clicheWords` 的实时确定性扫描 |
| `POST /books/:id/chapters/:index/analyze` | 单章分析/重分析：body `{ override?: {channelId?,model?,thinking?} \| {map?:{…}} }`；只分析该章、不自动总评，完成后若已有档案则 `profileStale=true` |
| `POST /books/:id/chapters/analyze` | 批量分析指定章节：body `{ indexes:number[], override? }`（非空、去重、按 index 升序，≤500；越界 `404 CHAPTER_NOT_FOUND`，空正文章节 `400 VALIDATION_ERROR`）。所选章节内相邻短章仍按短章规则合并；不自动总评；任务类型 `chapter_analysis`（可取消），结果同逐章分析（`selective:true`、`profile:null`） |
| `GET /books/:id/chapters/:index/cliches` | 参考书单章套路词扫描（当前词表）：`{ bookId, index, total, distinct, hits, wordCount }` |
| `POST /books/:id/summarize` | **立即总评**：body `{ updateGlobal?, supplement?, override?: {channelId?,model?,thinking?} \| {reduce?:{…}} }`；要求 ≥1 章 `done`（否则 `400 NO_CHAPTER_ANALYSES`）；任务类型 `book_analysis`（`meta.mode='summarize'`）；完成后清除 `profileStale`、更新 `lastAnalyzedAt` 与 `lastRun`（`autoSummarized:false`）。基于**所有已完成章节**（>60 章均匀抽样进入 reduce，统计 `stats.basedOnChapters` 与 `stats.reduceSampledChapters`） |
| `GET /projects/:id/chapters/:cid/cliches` | 创作台章节套路词扫描：`{chapterId,total,distinct,hits,wordCount}` |
| `POST /projects/:id/chapters/:cid/style-fit` | 手动文风贴合度评估/重评（body 仅允许 `override?`）：始终做本地指标对比；LLM 评审走 `style.fit` 任务（失败时 `llmError`，仍返回评分）。返回 `{styleFit, chapter}`；空正文 `400 VALIDATION_ERROR` |
| `GET /taste/examples?sceneType=…`、`GET /taste/examples/search?sceneType=…` | S3 场景过滤（旧例句无 sceneType 视为「其他」）；`/taste/examples/types` 的 `sceneTypes` 给出场景分布 |

### 17.6 档案结构扩展（`GET /books/:id/profile`）

新增顶层字段（旧档案缺省时按空数组/缺省兼容）：
- `mode`: `"chapter" | "whole"`；`stats.mode`、`stats.basedOnChapters`、`stats.totalChapters`、`stats.reduceSampledChapters`、`stats.chaptersFailed`、`stats.chaptersDegraded`、`stats.chapterQuotesKept/chapterQuotesDropped`（逐章模式）；v0.2.1 另加 `stats.reduceInputChars`、`stats.reduceBudgetFallbackUsed`（见 §19.1）。
- `styleScores: [{dimension, score(0–10), weight(0.2–3), evidence, quotes:[{text,source}]}]`（S2；10 个推荐维度：叙事人称与视角 / 叙述速度 / 句法节奏 / 词汇层 / 修辞偏好 / 描写配比 / 对话风格 / 情绪基调 / 留白程度 / 感官偏好）。
- `povStyles: [{name, type:'pov'|'character', description, examples:[{text,source}]}]`（S6；逐字校验，无有效例句的条目不保留）。
- `styleMetrics: <S1 汇总指标>`（仅在 `analysis.styleMetrics=true` 时出现）。
- `promptSources` 增加 `chapter` / `chapterReduce`（`builtin:chapter-analysis-v2`、`builtin:chapter-reduce-v2`，仅逐章模式）。
- `PUT /books/:id/profile` 手动编辑新增允许字段：`styleScores`（维度名必填、score 0–10、weight 0.2–3、evidence ≤160；`quotes` 省略时按同维度继承旧引文）与 `povStyles`（name/type/description 必填；`examples` 省略时按同名同类型继承旧例句）。其余既有字段与行为不变。

### 17.7 错误码（阶段 2 新增）

| 错误码 | HTTP | 触发 |
|---|---|---|
| `ANALYSIS_NOTHING_TO_DO` | 409 | 逐章模式 `POST /analyze`（非 reset）时所有章节均已完成 |
| `NO_CHAPTER_ANALYSES` | 400 | `POST /summarize` 时没有任何 `done` 章节 |
| `CHAPTER_NOT_FOUND` | 404 | 单章/批量分析指定的 index 越界（既有错误码，新接口复用） |

### 17.8 用量与耗时

- 每次任务运行（逐章全量 / 单章批量 / 立即总评 / 整本）都会在任务 `result.usage` 与 `meta.analysis.lastRun.usage` 记录：`{calls, promptTokens, completionTokens, retries, embeddingCalls, embeddingTokens}`，以及 `durationMs`；`retries` 为分析级重试次数（不含 LLMAdapter 内部瞬时重试）。`embeddingCalls` 为 Embedding 批次数；`embeddingTokens` 来自 Embedding 响应 usage（可能为 0）。
- 书页头部显示「上次运行：… · N 次调用 · 输入 X / 输出 Y tokens · 用时 Z 秒」。

---

## 18. v0.2.0 阶段 3：关键词找情节（确定性本地检索）+ AI 关键词建议

关键词找情节由两部分组成：**检索本身 100% 本地确定性算法，不调用任何模型/网络**；**AI 关键词建议**是可选辅助（任务 `keywords.suggest`，走阶段 1 的通道/模型/思考强度分配）。检索对任意已导入书可用（包括尚未分析、未配置模型的书）。算法来源与依据见 `research/notes/05-关键词检索与章节相关度排序.md`；实现见 `src/taste/keywordRanking.js`。

### 18.1 `POST /api/v1/books/:id/keywords/search` — 本地关键词检索

请求体（`application/json`，≤64KB；只允许以下字段，未知字段 400）：

| 字段 | 类型 | 默认 | 说明 / 校验 |
|---|---|---|---|
| `keywords` | `Array<{term:string, weight?:1\|2\|3} \| string>` | 与 `terms` 二选一 | 关键词数组；1–30 项；`term` 去首尾空白、非空、≤40 字；`weight` 必须是 1–3 的**整数**，缺省 1；归一化后同词去重取最大权重 |
| `terms` | `string[]` | 与 `keywords` 二选一 | 简写（等价 `keywords: terms.map(t => ({term:t, weight:1}))`）；不能与 `keywords` 同时提供 |
| `excludeTerms` | `Array<string \| {term:string}>` | `[]` | 排除词；≤20 个、单个 ≤40 字；归一化去重。**语义：只作过滤——正文或标题命中任一排除词的章节不进入结果，不参与打分、不改变其它章分数** |
| `minDistinct` | 整数 | `1` | 至少命中 N 个不同关键词（按 `matchedDistinct`：正文或标题命中的不同关键词数；0–去重后关键词数） |
| `caseSensitive` | 布尔 | `false` | `false`：全角→半角并转小写；`true`：全角→半角但保留大小写（英文关键词需大小写一致） |
| `limit` | 整数 | `100` | 返回结果上限，1–1000；`hasMore=true` 表示匹配章数多于返回 |

匹配与打分（与笔记一致，不可配置项内部常量）：
- 归一化：全角→半角（UTF-16 长度 1:1）→ 默认小写。中文**不分词子串精确匹配**；英文/数字要求词边界（关键词首/尾为 ASCII 字母数字时，前后邻字符不能是 ASCII 字母数字）；同一关键词**非重叠**计数（重叠命中不重复计数）；同一关键词去重取最大权重。
- `k1=1.2`、`b=0.3`、`α=0.3`、`β=1.0`、`γ=0.25`。
- `idf(t) = ln(1 + (N − df(t) + 0.5)/(df(t)+0.5))`，`df(t)` 为**正文**包含 t 的章节数（标题独有词取到 IDF 上限，属有意设计）；`N` 为总章数。
- `termScore(d) = Σ w_t · idf(t) · f·(k1+1)/(f + k1·(1−b + b·len/avgLen))`（`f` 为正文非重叠命中次数，`len` 为归一化正文 UTF-16 长度，`avgLen` 为平均章长）。
- `coverage = 正文命中的不同关键词数 / 关键词总数`（0–1，结果保留 2 位）；`coverageFactor = 1 + α·coverage`。
- `titleBonus = β · Σ_{t 命中标题} w_t·idf(t)`。
- `proximityGain`：仅当正文命中 ≥2 个不同关键词时，`1 − minSpan/len`（`minSpan` 为覆盖所有**正文已命中的不同关键词**各至少一次的最短字符窗跨度，双指针）。
- `raw = termScore × coverageFactor + titleBonus + γ·proximityGain`。
- **`score = round(100 × raw / maxRaw)`，`maxRaw` 为全书章最大 raw（包含被排除词/阈值过滤掉的章）；`score` 是 0–100 相对分，不是概率**；因此过滤后可见最高分可能小于 100（例如排除词过滤掉原本 raw 最高的章）。请同时看 `hitTotal/densityPerK/coverage/命中词分布/片段`。

响应 `data`：

```json
{
  "bookId": "b_…", "bookTitle": "雾港来信", "searchedAt": "2027-01-01T00:30:00.000Z", "elapsedMs": 28.6,
  "totalChapters": 3, "matchedChapters": 2, "returned": 2, "hasMore": false,
  "excludedByTerms": 1, "belowMinDistinct": 0,
  "keywords": [{ "term": "林晚", "rawTerm": "林晚", "weight": 3 }],
  "excludeTerms": [{ "term": "回信", "rawTerm": "回信" }],
  "keywordStats": [{ "term": "林晚", "rawTerm": "林晚", "weight": 3, "df": 3, "chaptersWithHit": 3, "dfRatio": 1, "titleDf": 0, "idf": 0.1335, "singleChar": false, "lowDiscrimination": true }],
  "results": [{
    "chapterIndex": 0, "chapterTitle": "第一章 雾港的旧钟", "score": 93, "raw": 2.31,
    "hitTotal": 10, "hitsByKeyword": { "林晚": 4, "信": 6 }, "titleHits": ["旧钟"],
    "coverage": 0.67, "matchedDistinct": 2, "densityPerK": 24, "charLength": 410,
    "snippets": [{ "term": "林晚", "start": 0, "end": 91, "text": "…原文片段…", "highlights": [{ "start": 17, "end": 19, "term": "林晚" }] }]
  }],
  "warnings": [{ "code": "LOW_DISCRIMINATION", "terms": ["林晚"], "message": "关键词（林晚）在至少 80% 的章节中出现，区分度低；相关度分仍会相对到 100。" }],
  "params": { "k1": 1.2, "b": 0.3, "alpha": 0.3, "beta": 1, "gamma": 0.25, "minDistinct": 1, "caseSensitive": false, "limit": 100, "lowDiscriminationRatio": 0.8 },
  "scoreNote": "相关度分为 0–100 相对分（以本书最高 raw 章为 100），不是概率；请结合命中次数、密度与片段证据判断。"
}
```

- 结果按 `score` 降序、`hitTotal` 降序、`chapterIndex` 升序；只包含 `raw>0` 且 `matchedDistinct ≥ minDistinct` 且未被排除词过滤的章。`matchedChapters` 为过滤后总数，`returned = results.length`。
- 只有标题命中、正文 0 次命中的章也会进入结果（`hitTotal=0`、`titleHits` 非空、`coverage=0`、`matchedDistinct=1`、`snippets=[]`）。
- `snippets`：每个命中取原文前后各 30 字，空白 1:1 压成单空格，前置/后置 `…` 表示截断；同一窗口内命中的多个关键词都列入 `highlights`，最多 3 条片段（重叠命中合并，不重复）。`highlights[].start/end` 相对 `snippet.text`（UTF-16 下标），可直接用于高亮；`snippet.start/end` 为原文偏移。`term` 为触发该片段的关键词（归一化形式）；`hitsByKeyword` 的键为归一化关键词（默认小写）。
- `keywordStats`：每个关键词的 `df`（正文命中章数）、`chaptersWithHit`、`dfRatio`、`titleDf`、`idf`、`singleChar`（Unicode 字符数 ≤1）、`lowDiscrimination`（`df/N ≥ 0.8`）。
- `warnings[].code`：`SINGLE_CHAR_TERM`、`LOW_DISCRIMINATION`、`NO_MATCH`、`ALL_EXCLUDED_BY_TERMS`、`BELOW_MIN_DISTINCT`、`RESULTS_TRUNCATED`。
- 纯文本取章节正文（`extractPlainText`，不含插图/图注标记）；**不读不写持久化文件、不调用任何模型**。书不存在 → 404 `BOOK_NOT_FOUND`；body 非法 → 400 `VALIDATION_ERROR`（`details.field` 指出 `keywords[0].weight` / `minDistinct` / `limit` 等）。

```js
// Node 示例：本地检索（无需模型）
const r = await fetch('http://127.0.0.1:8787/api/v1/books/b_xxx/keywords/search', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ keywords: [{ term: '修罗场', weight: 3 }, { term: '打脸', weight: 1 }], excludeTerms: ['回忆'], minDistinct: 1, limit: 50 }),
});
const { data } = await r.json(); // data.results[0].score 为 0–100 相对分
```

### 18.2 `POST /api/v1/books/:id/keywords/suggest` — AI 关键词建议（可选）

请求体只允许 `{ "intent": string }`：描述想看的情节/场景/情绪；去首尾空白后非空、≤500 字，否则 400 `VALIDATION_ERROR`（`field='intent'`）。未知字段 400；书不存在 404 `BOOK_NOT_FOUND`。

处理：`bookStore.getMeta(bookId)` → `llm.ensureConfigured('keywords.suggest')` → `llm.chatJson({ taskId:'keywords.suggest', temperature:0.4, maxTokens:900, timeoutMs:60000, retries:1, responseFormat:'json_object' })`。任务分配沿用阶段 1（`taskModels['keywords.suggest']` 的通道/模型/思考强度）；未配置/通道不存在/能力不符分别返回既有 `MODEL_NOT_CONFIGURED` / `MODEL_CHANNEL_NOT_FOUND` / `MODEL_CAPABILITY_MISMATCH` 等错误。**不发送书本正文**，只发送书名/作者/标签（最多 8 个）/章节数/格式 + 用户意图；不落盘、不修改书。

响应 `data`：

```json
{
  "bookId": "b_…",
  "intent": "想看两个人在邮局当众重逢、气氛僵住的修罗场",
  "keywords": [
    { "term": "邮局", "rawTerm": "邮局", "weight": 3, "reason": "重逢发生的地点，检索场景核心" },
    { "term": "当众", "rawTerm": "当众", "weight": 2, "reason": "公开场合下的张力" }
  ],
  "dropped": 0,
  "model": "deepseek-flash",
  "taskId": "keywords.suggest",
  "usage": { "promptTokens": 640, "completionTokens": 425, "totalTokens": 1065 },
  "latencyMs": 2376,
  "warnings": []
}
```

- 模型被要求返回 8–12 个候选（JSON `{keywords:[{term,weight,reason}]}`）；服务端清洗：`term` 为字面词，**2–16 个字符**（单字词被丢弃）、不含句读/标点、去空白、归一化去重；`weight` 四舍五入并钳制到 1–3（缺省 1）；`reason` ≤60 字；最多 20 个。返回 `term` 为归一化（默认小写/全角→半角），`rawTerm` 为清洗后的原文。
- 全无可用候选 → 502 `MODEL_BAD_RESPONSE`；少于 8 个 → `warnings` 含 `FEW_KEYWORDS`；有候选被过滤/超出 20 → warning `DROPPED_SUGGESTIONS`。`usage` 字段可能为 null（个别兼容服务不返回）；`latencyMs` 为本次调用耗时。
- 用户仍可手填关键词；AI 失败不影响本地检索（`/keywords/search` 不使用该接口的返回）。
- 限流/5xx/超时由 LLMAdapter 重试（`retries:1`，最多 2 次上游请求）；失败时返回既有模型错误码。该调用不是后台任务，不写入 `data/tasks/`。

### 18.3 与章节分析的衔接（前端/调用方流程）

1. 检索结果 → 前端读取 `GET /books/:id/chapter-analyses?limit=500&offset=` 获取各章 `status`（`done/failed/pending/skipped`），在结果行显示「已分析 / 已分析 · 降级 / 未分析 / 空章」。
2. 勾选章节（默认勾选「跳过已分析章节」）→ 调 `POST /books/:id/chapters/analyze { indexes, override? }`（阶段 2 批量 `chapter_analysis` 任务，可取消）；只分析未完成/选中的章节，**不会自动总评**；完成后既有档案标 `profileStale=true`。
3. 前端展示 SSE/轮询进度，完成后提示「已分析 N 章 → 去立即总评」；用户点「立即总评」再调 `POST /books/:id/summarize`（阶段 2，≥1 章已完成即可）。若全部已分析导致无可分析章节，返回明确提示（不创建任务）。
4. 所有章节状态/检索结果/勾选均为临时 UI 状态，不新增数据文件；检索结果不持久化。

### 18.4 错误码（阶段 3 复用/行为）

本阶段**不新增错误码**；关键复用：
- `400 VALIDATION_ERROR`：关键词为空/超 30 个/单个超 40 字、权重非 1–3 整数、`excludeTerms` 非数组或超 20 个、`minDistinct` 超过去重后关键词数、`limit` 不在 1–1000、未知字段、`intent` 缺失/空白/超 500 字等（`details.field` 指明）。
- `404 BOOK_NOT_FOUND`：书不存在。
- `400 MODEL_NOT_CONFIGURED` / `MODEL_CAPABILITY_MISMATCH` / `MODEL_CHANNEL_NOT_FOUND` / `MODEL_NOT_FOUND`、`401 MODEL_AUTH_FAILED`、`429 MODEL_RATE_LIMITED`、`502 MODEL_UPSTREAM_ERROR` / `MODEL_BAD_RESPONSE`：`/keywords/suggest` 的模型配置/上游/输出错误（`/keywords/search` 永不触发模型错误）。
- `/keywords/search` 对空书（0 章）返回 200：`totalChapters:0, matchedChapters:0, results:[], warnings`（不视为错误）。

### 18.5 验证摘要（阶段 3）

- 自动化：`tests/keywords.test.mjs` 10 个用例（纯函数 + API + mock 建议）；272 章 / 1,115,364 字 / 4 关键词性能用例 < 4000ms（实测约 0.4s）。
- 真实冒烟 `npm run smoke:keywords`：4/4 步；本地检索 2 次 0 模型调用；`deepseek-flash` 1 次真实调用返回 12 个候选；输入 640 / 输出 425 tokens（详见 `structure/tests/smoke-real-keywords-suggest.md`）。
- 浏览器 E2E：关键词 tab 全流程（AI 建议→编辑候选→权重→排除词/阈值→勾选跳过已分析→批量进度→完成→立即总评）通过；桌面 exe 在未配置模型时本地检索可用。

---

## 19. v0.2.1：大书总评预算/兜底、总评失败状态一致与连通测试确定性

v0.2.1 **不新增端点、不新增错误码**；变更集中在既有端点的请求重试/返回字段/错误 details 与前端状态。服务 `GET /api/v1/health` 的 `version` 为 `"0.2.1"`。

### 19.1 逐章总评 `POST /api/v1/books/:id/summarize`（行为增强）

- 请求体不变：`{updateGlobal?, supplement?, override?}`；任务 `book_analysis`，`meta.mode='summarize'`。
- **自适应模型输入**：从全部已完成章节中按 `buildReduceChapterPayload` 均匀抽样，最多 60 章且章节记录 JSON ≤**80,000 字符**（记录过大时按比例减少抽样章数；272 章/74,936 字符的实测书仍抽 60 章）。提示词 `basedOn` 仍为已完成章节总数（`basedOnChapters`），不再把未抽样章节误报为参与抽样记录数。
- **输出预算阶梯**：`taste.reduce` 首次/默认 `max_tokens=32768`（旧 8192；DeepSeek flash 的 reasoning tokens 计入该预算）。若首轮失败且属于“预算/截断/空内容/JSON 解析/结构异常”类（`details.finishReason==='length'`、`details.truncated===true`，或 `MODEL_BAD_RESPONSE` 且消息含 内容为空/JSON/截断/结构异常），自动以 `max_tokens=65536` 且临时 **关闭思考**（`thinking:'off'`；DeepSeek 官方 → `reasoning_effort:'none'`，不写回设置）重试；该兜底至少保留 1 次（`maxAttempts = max(2, 1 + analysis.maxMapRetries)`）。其他原因（网络/鉴权/未配置等）按原规则重试或失败。
- **用量**：模型已返回 usage 但内容为空/JSON 解析失败时，这次失败调用也计入 `usage.calls/promptTokens/completionTokens`；重试计入 `usage.retries`。因此失败任务与 `lastRun.usage` 可能包含失败轮 tokens（例：2 次空内容失败 → calls=2、completionTokens=16384）。
- **任务失败错误**（`GET /tasks/:id` 的 `error`，HTTP 仍为 202 创建成功、任务状态 `failed`）：
  ```json
  {
    "code": "ANALYSIS_FAILED",
    "message": "逐章总评失败：模型返回内容为空或结构异常",
    "details": {
      "causeCode": "MODEL_BAD_RESPONSE",
      "attempts": 2,
      "basedOn": 272,
      "reduceMaxTokens": 65536,
      "budgetFallbackUsed": true,
      "finishReason": "length",
      "truncated": true,
      "contentLength": 0,
      "preview": "（脱敏前 200 字）",
      "tail": "（解析失败时脱敏后 200 字）",
      "usage": {"promptTokens": 39059, "completionTokens": 8192, "totalTokens": 47251, "reasoningTokens": 8192}
    }
  }
  ```
  `causeCode` 为最后一次模型错误码（如 `MODEL_BAD_RESPONSE`）；`finishReason/truncated/usage` 来自最后一次调用；`preview/tail` 最多 200 字（截断时由 `sanitizeUpstreamText` 追加省略号，最长 201 字符），不含 API Key。
- **总评失败后的状态**（`GET /books/:id/analysis`）：章节结果与旧档案保持不变，`profileStale` 按之前值保留（总评失败本身不改它）；`lastError={code:'ANALYSIS_FAILED',message,at,mode:'summarize',causeCode?,finishReason?}`；`lastRun` 覆盖为本次失败运行：
  `{taskId, mode:'summarize', selective:false, status:'failed', startedAt, finishedAt, durationMs, usage, chaptersDone, chaptersFailed, chaptersTotal, basedOnChapters, error:{code,message,causeCode?,finishReason?}}`。不再残留旧的 `chapter/cancelled` 运行摘要。`chapterProgress.done` 与 `canSummarize` 保留；`meta.status` 有旧档案为 `analyzed`、无档案为 `failed`。
- **profile.stats 新增**：`reduceInputChars`（送入 reduce 的章节记录 JSON 字符数）、`reduceBudgetFallbackUsed`（布尔）；保留 `reduceSampledChapters`、`reduceAttempts`（实际 reduce 调用尝试数，含失败轮）。`reduceQuotes*`/`reduceEntries*` 等字段名不变（仍为 reduce 层校验统计）。
- 总评成功路径（四层、逐字引文校验、S2 10 维、S6、S1 styleMetrics、S3 例句/embedding、可选 03 全局更新）语义不变；成功后 `lastError` 清空、`profileStale=false`、`lastRun.status='completed'`。

### 19.2 连通测试 `POST /api/v1/channels/test`（text）与 `POST /api/v1/models/test`

两者共用 `LLMAdapter.testConnection`：

- 请求上游固定带 **关闭思考**参数：`thinking:'off'`（DeepSeek 官方/OpenAI/自定义 → `reasoning_effort:'none'`；OpenRouter → `reasoning:{enabled:false}`；SiliconFlow → `enable_thinking:false`）；`temperature:0`、`max_tokens:64`、`timeoutMs:20000`。
- 成功判定：上游返回**非空 content** 即可（`reply` 去空白后截前 80 字），不再依赖固定 “OK”。
- 自动重试 1 次（间隔 300ms）：仅空内容错误（`MODEL_BAD_RESPONSE` 且 `details.emptyContent===true`，含 `finishReason=length` 耗尽）或网络/超时/429/5xx 等瞬时错误；401/403/400 参数错误等不重试。总尝试上限 2 次（不是 1+重试的加法；`retries` 不适用）。
- 若上游对思考参数返回 400/422，`testConnection` 以 `lenientThinkingStrip:true` 让 `_chatResolved` 先剥离全部思考参数并重试一次（无思考参数后仍可成功，非思考型自定义通道不会因此失败）。
- 响应 `data`（`/channels/test` 单项 `kind:'text'` 时字段同时合并到顶层）新增：`thinking:'off'`、`finishReason`、`usage` 含 `reasoningTokens`（若上游返回）；`provider`、`model`、`latencyMs`、`reply` 保留。错误仍按既有 `MODEL_*` 返回，`details` 保留 `finishReason/truncated/emptyContent/preview/usage`。
- `GET /api/v1/health` 的 `version` 更新为 `0.2.1`。

### 19.3 前端与其对应状态

总评失败后书页显示「总评失败（章节分析已保留）」失败卡（“不需要重新分析章节…可点重试总评/立即总评”）；头部“上次运行”显示中文状态与失败原因；失败卡/取消卡的重试按钮走 `data-book-action="summarize"`，不再误触发逐章/整本分析。详见 `docs/FRONTEND.md` 与 `structure/public/js/pages/book.js.md`。

### 19.4 验证摘要（v0.2.1，详细见 docs/RELEASE_NOTES_v0.2.1.md）

- 自动化：`npm test` 127 用例全绿；真实 272 章书副本「立即总评」成功（首轮 32768/high 被上游返回 `content_filter` 空内容 → 65536/thinking off 兜底成功，10,438 字符完整 JSON；`task.result.usage.calls=2`，输入 78,093 / 输出 17,842 tokens）；官方 DeepSeek 文本通道测试连接连续 3 次成功（每次 11/1 tokens，reasoning 0）。
- 真实复现（修复前）：`max_tokens=8192` 两次均 `finish_reason=length`、`completion_tokens=8192`、`reasoning_tokens=8192`、`contentLen=0`（prompt 39,059 tokens/次）。


## 20. v0.3.0：省 Token 专项（每本书独立会话、机械拆章、分批多章、精简 schema/上下文、引文降级、用量与费用、省钱预设）

### 20.1 设置（analysis 与 taskModels）

`PUT /api/v1/settings` 的 `analysis` 新增/变更字段（GET 返回 effective 值）：

| 字段 | 类型/范围 | 默认 | 说明 |
| --- | --- | --- | --- |
| `analysis.batch.enabled` | boolean | `true` | 分批发送开关（取代旧 `shortMerge`；关=逐章） |
| `analysis.batch.maxChapters` | 整数 1–10 | `4` | 每批最多章节数；设 1 等同逐章 |
| `analysis.batch.maxChars` | 整数 3000–20000 | `9000` | 每批最多正文字数（纯文本字符数） |
| `analysis.slimContext` | boolean | `true` | 固定前缀精简注入画像（≤420 字）/本书补充（≤300 字）；关闭则注入较完整画像/补充 |
| `analysis.lenientQuoteDegrade` | boolean | `true` | 逐章引文/字段校验失败只本地降级记录，不重发整章；关闭则按 `maxMapRetries` 单独重试降级章 |

- `PUT` 支持嵌套部分更新：`{analysis:{batch:{maxChapters:2}}}` 只改章数并保留自定义 maxChars。非法（如 maxChapters=11、maxChars=20001、未知键）返回 `VALIDATION_ERROR` 400。
- 兼容旧字段 `analysis.shortMerge`（旧客户端提交或已保存的 settings.json）：旧保存且无 `batch` 时迁移为 `batch={enabled:旧 enabled, maxChapters:4, maxChars:clamp(旧 maxBatchChars,3000,20000)}`；旧 `shortMerge` 提交迁移为 batch patch（保留 enabled/maxChars）；effective 不再含 `shortMerge`。
- `taskModels['taste.map']` 默认 `thinking:'off'`（仅该任务；其余任务默认不变）。旧保存配置若 `migrations.v030 !== true` 且已有 saved taskModels，首次加载 effective 强制 `taste.map.thinking='off'`；首次保存写 `migrations.v030=true` 并落盘 off；之后用户显式修改被尊重（不再强制）。DeepSeek 官方 off 映射请求体 `reasoning_effort:'none'`，auto 不传。
- 设置页「一键应用省钱推荐配置」只做一次 PUT：`taskModels` 中 off：`taste.map/keywords.suggest/consistency/characters.extract/bible.update/persona.wrap/style.fit/chat.reply/art.scene`；low：`taste.reduce/taste.global`；`outline/chapter.write/chapter.revise` 不动；保留原 channelId/model/fallbackModel；并设 `analysis.slimContext=true, lenientQuoteDegrade=true`。不改通道/密钥。

### 20.2 机械拆章 chapters/（纯本地，不调用模型）

- 导入 TXT/EPUB 成功后，除 `source.*` 原文件备份与 `chapters.json` 外，写入 `data/books/<id>/chapters/第NNN章-标题.txt`（UTF-8；每章正文纯文本原文：`extractPlainText` 去 Markdown 图片标记，并去 `[插图：…]/[插图]/[图：…]` 占位行）以及 `chapters/index.json`：`{schemaVersion:1,updatedAt,files:[{index,file,title,chars}]}`。
- 文件名：标题去换行/去“第 N 章”前缀/替换 Windows 非法字符 `\/:*?"<>|` 为 `_`/压空白/trailing dots/截 60 字；空则 `第N章`；序号至少 3 位（`第001章-…txt`）。读取只接受安全单层 basename，拒绝 `/`、`\`、`..` 等路径穿越。
- 旧书在首次 `GET /api/v1/books/:id`、`GET /api/v1/books/:id/chapters` 或首次分析前自动幂等补拆分（`ensureChapterSplitFiles`，失败不阻塞、不花 token）。章节标题/正文改动（`BookStore.updateChapter`/`renameChapter`）同步重命名/重写 txt 并更新 index.json。
- 文档与测试：`tests/token-saving.test.mjs`。

### 20.3 分批发送与本地按 index 回填（逐章分析）

- 组批（`buildChapterUnits`）：按待分析章节 index 升序，相邻章节累计达到 `maxChapters` 或加入下一章会超过 `maxChars` 时封批；单章本身超过 maxChars 独立成批不切章；`enabled:false`/`maxChapters:1` 逐章；指定 index 集合（单章/批量）时只在该集合内按同规则组批；空白正文章跳过。
- 提示词写死固定 JSON：`{"chapters":[{"index":<章 index>,"summary":…,"sceneType":…,"plotPoints":[…],"characters":[…],"plotTypes":[…],"style":[…],"structure":[…],"cautions":[…],"quotes":[…],"anchor":{…}}]}`；system 要求必须且只能返回该 JSON 对象、chapters 恰好包含本批每个 index 一次、不得遗漏/多出/跨章引文。
- 精简 schema 上限（`sanitizeChapterAnalysisResult`）：summary ≤50 字；plotPoints 1–3 条×≤25；characters ≤4；plotTypes 1–3×≤12；style 1–2 项 observation≤30；structure 1–2×≤30；cautions 0–2×≤25；quotes 1–2 条×≤30（截断为原文逐字前缀后仍需通过 validator）；anchor 可选≤30。超限丢弃/截断，计入 stats/Degraded。
- 本地解析：只接受 `chapters` 数组中 index 恰好匹配本批一次的记录（重复/非法丢弃；单章请求允许唯一无 index 对象）；逐章用该书章节 txt 纯文本校验引文。
- 缺章/非法章：只把缺失章（或 lenient 关闭时的降级章）单独重试，绝不重发整批或已成功章；单章重试仍带同一固定 system 前缀。`lenientQuoteDegrade=true` 时坏引文/坏字段只本地丢弃并标 `degraded=true`（不触发额外调用）；关闭时按 `maxMapRetries` 重试降级章取最优。
- 整批失败（空内容/非法 JSON/网络/超时/429/5xx）重试 1 次（lenient 开）或按 maxMapRetries；预算类失败以 `max_tokens=32768` + thinking off 兜底；`content_filter` 不重试（该批章节记 failed，error.details 含 finishReason；不逐章扩试）。`progress.done===0` 任务 failed（`ANALYSIS_FAILED`）。
- 返回章节记录保留 `batchWith`（同批**其它**章节 index，不含自身）、`attempts`（每次发起请求即计数，失败请求也计入；单章重试也累计）。
- 章节进度（done/failed/pending/analyzing/skipped）统计方式不变；单章/批量章节分析不自动总评，只标记旧档案 stale；全部完成后自动总评一次或手动 `POST /books/:id/summarize`（≥1 章 done 即可）。

### 20.4 每本书独立分析会话与固定前缀

- 文件：`data/books/<id>/analysis-session.json`（新书导入即建；删除书随目录删除）：`{schemaVersion:1,bookId,prefixFingerprint,prefixChars,promptVersion,slimContext,rollingSummary,batchesCount,revision,createdAt,updatedAt}`。
- 固定前缀：`buildChapterSystemPrompt` 生成 system = 规则 + 紧凑 schema + `CHAPTER_PROMPT_VERSION='v0.3.0-chapter-batch-v2-slim-schema'` + 本书固定信息（书名/作者/标签）+ 注入画像/补充；**不包含**本批章节、卷动摘要、文笔硬指标统计、时间戳。指纹 = `sha256(promptVersion + "\n" + slim/full + "\n" + system)` 截 32 hex。
- 会话准备：无会话/指纹变化/提示词版本或 slim 开关变化/重置（`reset:true` 或「重新开始」）→ 清空 rollingSummary、batchesCount=0、revision+1；否则沿用。重置分析会清空章节检查点并重建会话记忆。
- user 顺序：滚动摘要（≤320 字）→ 本批章节块 → 本批文笔硬指标（精简时截 360 字）→ 输出指令。文笔硬指标/滚动摘要/章节都在 system 之后，避免让固定前缀失效（`metricsDigest` 不拼入 chapter/reduce system；reduce 的 digest 在 user 末尾 JSON 与指令之后）。
- 每批完成（含部分失败）串行更新 rollingSummary（最新章摘要 + 已分析 done/need + 全书数）与 batchesCount；并发 batch 可能用稍旧摘要（仅连续性用途）。`_summarize` 读取摘要进入 reduce user，成功后写回总评摘要；`_runWhole` 同样应用 slim。
- 端点 `GET /api/v1/books/:id/analysis-session` → `{session:{bookId,prefixFingerprint,prefixChars,promptVersion,slimContext,rollingSummary,batchesCount,revision,createdAt,updatedAt}|null}`。
- 缓存命中由 DeepSeek 服务端自动 best-effort 匹配固定前缀，应用只保证前缀稳定，不保证命中和折扣。书内容/用户补充/书名等变化会导致指纹变化并重建（旧摘要清空，缓存自然失效）。

### 20.5 usage 新字段与费用估算

- 所有 LLM usage 归一化（`normalizeUsage`）与任务/分析 `usage` 对象新增：`cacheHitTokens`（`prompt_cache_hit_tokens` 或 `prompt_tokens_details.cached_tokens`）、`cacheMissTokens`（`prompt_cache_miss_tokens` 或 prompt−hit）、`reasoningTokens`（`completion_tokens_details.reasoning_tokens`）。`promptTokens = cacheHitTokens + cacheMissTokens` 的口径由上游保证；reasoning 已包含在 completion 内。
- `GET /api/v1/pricing`（无需密钥；不泄露任何 key）：
`{model:'deepseek-flash',currency:'CNY',unit:'CNY_PER_1M_TOKENS',prices:{peak:{cacheHit:0.04,cacheMiss:2,output:8},offpeak:{cacheHit:0.02,cacheMiss:1,output:4}},period:'peak'|'offpeak',periodLabel,current:{at,timezone:'Asia/Shanghai',date,hour,minute,period,label},analysis:{'taste.map':{provider,model,eligible,pricingModel},'taste.reduce':…,'taste.global':…},note}`。
- 高峰 = 北京时间工作日（周一至周五）09:00–12:00、14:00–18:00；其余（含周末）空闲半价。**未内置中国法定节假日日历**（pricing.js 支持可选 holidays 参数，但 HTTP 端点当前不传）；如遇法定节假日请以官方账单为准。
- 仅当任务解析到 `provider:'deepseek'` 且 baseUrl 主机 `api.deepseek.com` 且模型 `deepseek-flash` 时 `eligible:true`，usageSnapshot 才附加 `costEstimate`：`{currency:'CNY',amount,amountText,period,periodLabel,prices,model,pricingAt?}`；估算 = (cacheHitTokens×cacheHit + cacheMissTokens×cacheMiss + completionTokens×output)/1,000,000（completion 含 reasoning）。其他通道/模型返回 `eligible:false`，usage 不带 costEstimate（不会误报费用）。
- 价目为 2027-01-01 核验的常量，官方可能调整；以官方账单为准；估算不含 embedding/画图费用（仅在各自 usage 中记录调用/tokens，不参与 costEstimate）。
- 任务 `result.usage`、`meta.analysis.lastRun.usage`、失败/取消的 `lastError.details.usage`、`error.details.usage` 都带新字段；若用量含定价资格则带 `costEstimate`。任务级累计 calls/retries/promptTokens/completionTokens 口径不变，新增字段为累加。

### 20.6 错误 / 兼容 / 已知限制

- 新增/变化的错误路径：batch 参数非法 → 400 `VALIDATION_ERROR`；整批 `content_filter`/空内容 → 章节 failed 记录含 error.finishReason，任务 `ANALYSIS_FAILED`；缺章重试仍失败仅该章 failed/degraded，其它章保留落盘。旧错误码 `ANALYSIS_NOTHING_TO_DO`/`MODEL_NOT_CONFIGURED` 等不变。
- 旧数据：`chapters.json` 结构不变；`chapter-analyses.json` 兼容旧记录（旧记录 title/legacy 引文仍可用于总评）；旧 `shortMerge` 设置迁移；任务文件/更新检查/关键词/整本分析接口保持兼容。
- 已知限制：DeepSeek 缓存 best-effort、可能因服务端策略/负载无命中；节假日未内置；模型费用估算仅为估算；机械拆章为纯本地文本复制不修正原书错字；旧书首次补拆分可能生成较多小文件（272 章约 272 个 txt）。


## 21. v0.3.1：参考书与作品删除入口（UI 流程 + 级联清理语义澄清）

本轮**不新增后端接口**，沿用既有 `DELETE /api/v1/books/:id` 与 `DELETE /api/v1/projects/:id`；补充前端统一删除流程、失败明确报错与删除后目录残留校验。

### 21.1 接口行为（未变 + 错误补充）
- `DELETE /api/v1/books/:id`
  - 成功 200 `{deleted:true, id}`：整目录删除 `data/books/<id>/`（`source.*` 原文件、`chapters.json`、`chapters/` 独立章节 txt 与 index、`profile.json` 口味档案、`chapter-analyses.json`、`analysis-session.json`、`styleMetrics.json`、`extractions.json`、其余书内数据），随后 `examplesStore.removeForBook(id)` 清理 `data/taste/examples.json` 中来自该书的例句及其内嵌向量。
  - 404 `BOOK_NOT_FOUND`（书不存在）。
  - 409 `ANALYSIS_IN_PROGRESS`：`tasks.activeForBook(id)` 有活动任务；message「这本书正在分析中，暂时不能删除；请等待任务结束后再试」，details.taskId；不删除任何文件。
  - 500 `INTERNAL_ERROR`（v0.3.1 明确化）：书目录删除抛错（被占用/权限）→「删除书籍目录失败：文件可能被占用或权限不足，请关闭占用后重试」；删除后目录仍存在 →「删除书籍目录失败：目录仍有残留文件，请检查文件权限后重试」；书目录已删但例句库清理失败 →「书籍目录已删除，但清理口味例句库中的本书例句失败；请检查数据文件权限后重试」（details 含 id/bookDeleted/cause）。不再静默成功或只给通用 500。
- `DELETE /api/v1/projects/:id`
  - 成功 200 `{deleted:true, id}`：整目录删除 `data/projects/<id>/`（`project.json`、`outline.json`、`story-bible.json`、章节与版本、`images/` 图片库、对话/全自动连写状态等全部作品文件）。
  - 404 `PROJECT_NOT_FOUND`；409 `AUTO_WRITE_IN_PROGRESS`（message 含「全自动连写中，请先暂停/取消…」）或 `PROJECT_BUSY`（有正在运行的任务如大纲生成）；不删除任何文件。
  - 500 `INTERNAL_ERROR`（v0.3.1 明确化）：目录删除抛错 →「删除作品目录失败：文件可能被占用或权限不足，请关闭占用后重试」；删除后目录仍存在 →「删除作品目录失败：目录仍有残留文件，请检查文件权限后重试」。
- 无新增持久化文件/端点；前端删除为纯 UI 流程（见 docs/FRONTEND.md §16）。

### 21.2 前端错误映射（deleteFlow.js）
- 书籍：409/ANALYSIS_IN_PROGRESS →「这本书正在分析中，请先取消分析再删除。」；404/BOOK_NOT_FOUND →「这本书已不存在，已刷新列表。」并触发列表刷新。
- 作品：AUTO_WRITE_IN_PROGRESS → 引导先暂停/取消全自动连写；PROJECT_BUSY/409 →「这部作品有正在运行的任务（如大纲生成），请等任务完成或取消后再删除。」；404/PROJECT_NOT_FOUND →「这部作品已不存在，已刷新列表。」并刷新。
- 其它：500 且带上述明确 message 直接展示；否则 `errorText(err)`；不泄露堆栈。
- 回归：`tests/delete-flow.test.mjs`（2 用例）覆盖整目录/例句向量级联、chapters/images 目录不残留、404、运行中 409 与取消/任务完成后删除；E2E 覆盖书卡/侧栏书/作品卡/侧栏作品删除、取消、409 toast 与统计刷新。


## 22. v0.3.2：大书性能修复（章节读取/预检轻量化与前端准备态）

本轮不新增/更改任何 HTTP 接口路径或请求/响应字段；仅优化内部读取路径与前端 POST 等待期间状态。

### 22.1 读取与预检语义
- `BookStore.getChapterFileManifest(id)`：manifest 有效且 `files.length === meta.chapterCount` 时直接返回，不读取 `chapters.json`；否则 `ensureChapterSplitFiles` 幂等补拆分。`readChapterTextFile(id,index)` 不再先 `getChapters`：用 `meta.chapterCount` 判越界（404 CHAPTER_NOT_FOUND），manifest 定位 txt 直接读，缺失/失败再补拆分重建；不合法指数/负数仍 404。
- `BookStore.ensureChapterSplitFiles(id)`：manifest 有效且与 `meta.chapterCount` 一致且所有 txt 存在时直接返回（不再每次解析 4.75MB `chapters.json`）；校验用 Map 而非 O(n²) find；缺失/损坏/缺少 meta.chapterCount 的极旧数据才读取一次 `chapters.json` 重建（幂等、失败不静默、锁内）。
- 新增内部方法（非 HTTP）：`readChapterTextFiles(id, indexes=null)` → `Map<index,string|null>`（受限并发 16；null 由调用方回退）、`getChapterMetaList(id)` → `[{index,title,charCount}]`（manifest `chars`，不读 chapters.json；不可用时回退 getChapters 一次）。
- 分析预检：`POST /books/:id/analyze`（chapter 非 reset pending 预检）、`POST /books/:id/summarize`（chapterProgress 预检）、`POST /books/:id/chapters/:index/analyze` 与 `POST /books/:id/chapters/analyze`（索引校验）改用轻量章节元数据（index/title/charCount，占位 content 以保持空章 skipped 判定）；响应时间不再随 chapters.json 变大而线性爆炸；错误码/校验语义（ANALYSIS_NOTHING_TO_DO、NO_CHAPTER_ANALYSES、CHAPTER_NOT_FOUND、空章 400 等）保持不变。
- `_plainChapters` 内部读取：ensure 一次 → `getChapters` 一次（chapters.json 仅解析一次）→ `readChapterTextFiles` 批量读 txt（并发 16）→ 统一换行/charCount；缺失/读取失败回退 `extractPlainText(c.content)`；返回 `{...c, content, charCount}` 不变。
- 历史 running 任务：服务启动 `TaskManager.init` 标 `interrupted`（既有行为；v0.3.2 在 536 章真实副本验证 `t_myck54yp_a59185e99153` → interrupted）；之后 `POST /books/:id/analyze` 可正常创建新任务，无需清数据。
- 前端（书页）：POST 返回前无新 API 状态可读时本地显示准备态（`preparing`），POST 返回后恢复并接管任务 SSE/轮询；2 秒慢提示纯前端 UI；不影响 API。

### 22.2 验证口径
- `tests/chapter-read-perf.test.mjs`：320 章 `_plainChapters` getChapters=1、readChapterTextFile=0、readChapterTextFiles=1、预检 getChapters=0；损坏 chapters.json 时 manifest 快路径方法仍成功；缺失 txt/回退/改名同步。
- 真实 536 章副本（`tests/smoke/real-bigbook.mjs`）：`GET /books/:id` 218ms；`POST /books/:id/analyze` 38ms（任务 1170ms 到 3% preparing；首批 3 章 5746ms 到 5%）；`POST /books/:id/summarize` 20ms（469ms 到 68% summarizing，最终 completed 100%）。详见 docs/DEVELOPMENT.md §23 与 docs/RELEASE_NOTES_v0.3.2.md。


---

## 23. v0.4.0：口味分析增强（报告/章节编辑、忽略、版本、对比、问卷、评分说明）

> 所有接口仍为同源 `/api/v1`、仅本机 127.0.0.1；请求/响应沿用 `{ok:true,data}` / `{ok:false,error:{code,message,details?}}`；本版本真实模型调用 0（测试/mock）。

### 23.1 书籍 meta 与 `PATCH /api/v1/books/:id`
- 新增字段（`GET /books`、`GET /books/:id`、`PATCH` 返回的 `book`）：`userRating`（1–5 整数或 `null` 未评分）、`userNote`（≤1000 字，trim）、`userMetaUpdatedAt`（ISO，评分/说明最近更新时间）。`analysis` 新增 `autoSupplementText`（上次生成的系统块文本）与 `ignoredChapters`（升序去重整数数组）。
- `PATCH` 允许字段新增 `userRating`、`userNote`；`userRating` 非 1–5 整数/null → 400（`details.field='userRating'`）；`userNote` 非字符串/超 1000 字 → 400。
- 写入行为：调用 `computeMetaSupplementUpdate`：
  - 未评分且说明为空 → 无系统块；否则在 `analysis.supplement` 末尾维护系统块 `【我的评分与说明（系统生成，随评分/说明自动更新）】\n我的评分：★★★★☆（4/5）\n我的说明：…`；
  - 上次块（`autoSupplementText`）仍在 supplement 中 → 原地替换（新块为空则移除）；找不到（用户改过）→ 追加新块，不覆盖手写；手写补充始终保留；
  - 同步写 `analysis.autoSupplementText`、`analysis.supplementUpdatedAt`、`analysis.userMetaUpdatedAt`；含系统块超过 4000 字 → 400；
  - 仅传 `analysis.supplement` 时按旧语义保存，并重新同步既有系统块。
- 响应示例：`{book:{..., userRating:4, userNote:"…", analysis:{supplement:"手写…\n\n【我的评分与说明…】…", autoSupplementText:"【…】…"}}}`。

### 23.2 报告原地编辑/删除 + 结论反馈 + 历史版本
- 原地编辑/删除复用 `PUT /api/v1/books/:id/profile`（body 只含发生变化的那一层完整数组或 `overall`/`feedback`；未改字段不传；引文按现有 `applyManualProfileEdit` 规则继承/显式回传）。
- `PUT /profile` 新增允许字段 `feedback`：数组 ≤100，条目 `{target:'overall'|'style'|'structure'|'content'|'avoids'|'plot_type', label:1..80, verdict:'up'|'down', at?:ISO}`；按 `target+label` 去重；非法 400。**仅提交 feedback** 不算手动编辑：不改 `manualEdited/manualEditedAt/manualEditCount`、不创建版本；仍重建 `report.md` 并返回 `{profile, changes, summary}`。
- 语义：`verdict:'down'`（不准）会在下一次整本/逐章/总评时作为「用户校准反馈」注入提示词（user 末尾）；新档案保留旧 `feedback`；`up`（准）只记录不注入。
- 新增历史版本接口：
  - `GET /books/:id/profile/versions` → `{bookId, items:[{id, createdAt, reason, title, analyzedAt, manualEdited, manualEditedAt, basedOn, totalChapters, summary:{overall, counts:{style,structure,content,avoids,plotTypes,styleScores,povStyles,feedback}, …}}]}`（从新到旧，不含完整 profile；保留最近 10 版）。
  - `GET /books/:id/profile/versions/:vid` → `{version:{id, createdAt, reason, profile, summary, …}}`；vid 格式非法/不存在/已清理 → 404 `PROFILE_VERSION_NOT_FOUND`。
  - `POST /books/:id/profile/versions/:vid/restore` → `{profile, restoredFrom, backupId, summary}`；恢复前先把当前档案快照（reason `恢复前自动备份`），再写回旧档案并重建 report/meta；分析任务进行中 → 409 `ANALYSIS_IN_PROGRESS`。
- 自动快照点：`_finalizeProfile` 覆盖前（`整本重新分析前` / `自动总评前` / `总评前`）、手动编辑保存前（`手动修改前`，仅 feedback 例外）、恢复前（`恢复前自动备份`）。快照目录 `data/books/<id>/profile-versions/`。

### 23.3 章节级分析结果手动编辑
- `PUT /api/v1/books/:id/chapters/:index/analysis`（body 为 result 字段 patch，≤128KB）：
  - 白名单：`summary`(≤200)、`sceneType`（归一化场景枚举）、`plotPoints/characters/plotTypes/cautions`（字符串数组；清空/删条允许；上限 20×100/40/30/120）、`style/structure`（≤12 条 `{aspect, observation≤200}`）、`quotes`（≤20 条 `{text≤400, tag?, source?}`，手动文本不校验原文；source 缺省 `第 N 章`）、`anchor`（字符串/`{text}`/null）。
  - 不允许改 `index/status/analyzedAt/model/degraded/stats/cliche` 等；未知字段 → 400；记录不存在或未完成 → 404 `CHAPTER_ANALYSIS_NOT_FOUND`；分析任务进行中 → 409。
  - 保存后 `record.manualEdited=true`、`record.manualEditedAt`，保留原 `analyzedAt`；若有改动且已有 profile → `meta.analysis.profileStale=true` + `profileStaleAt`（不改 profile）；响应 `{record, changes, profileStale, meta}`。
- 读取：`GET /chapters/:index/analysis` 与 `GET /chapter-analyses` 的 items 新增 `ignored`、`manualEdited`、`manualEditedAt`；忽略章节 status 为 `ignored`（`GET /chapter-analyses?status=ignored` 可筛选；counts 含 `ignored`）。

### 23.4 章节忽略 / 恢复（S2）
- `PUT /api/v1/books/:id/chapters/:index/ignored`，body `{ignored:boolean}`（其他字段 400；任务进行中 409；index 越界 404）。响应 `{bookId, index, ignoredChapters, ignored, changed, profileStale}`。
- 行为：存 `meta.analysis.ignoredChapters`；被忽略章节在 `chapterProgress` 视作 skipped（`skipped/ignored` 计数，不计 need/pending/done）；`startAnalysis` 预检跳过；`startChapterAnalysis` 拒绝（400）；整本分析排除文本；总评 reduce 只取未忽略的 done 章节（`stats.totalChapters` = 未忽略数、新增 `stats.ignoredChapters`）；例句抽取不取忽略章节；关键词检索结果标 `ignored:true`（响应新增 `ignoredChapters`），前端默认不勾选；忽略/恢复后已有 profile → `profileStale=true`。

### 23.5 多书对比与时间线（S4，纯本地）
- `GET /api/v1/taste/compare?ids=a,b`（2–4 本不同书）→ `{books, comparison:{ids, plotTypes, avoids, stylePrefs, styleDimensions}, timeline}`：
  - `books[i]`：`{bookId,title,author,rating,note,wordCount,chapterCount,analyzedAt,importedAt,overall,plotTypes,avoids,styleScores,stylePrefs}`；
  - `plotTypes/avoids/stylePrefs`：`{shared, partial:[{value,count,books}], unique:{bookId:[…]}}`；
  - `styleDimensions`：`{dimension, rows:[{bookId,score,weight}], avg, min, max, spread, shared}`（按 spread 降序）；
  - `timeline`：已分析真实书按 analyzedAt 升序 `{bookId,title,author,rating,note,analyzedAt,importedAt,wordCount,chapterCount,overall,topPlotTypes,avoids}`。
  - 错误：ids 数量/重复非法 400；书不存在 404 `BOOK_NOT_FOUND`；无 profile 400 `PROFILE_NOT_FOUND`；不带 ids 只返回 `{books:[], comparison:null, timeline}`。

### 23.6 冷启动口味问卷（S5）
- `GET /api/v1/taste/questionnaire` → `{questionnaire:{id,version,title,intro}, questions, answers, summary, profile, updatedAt, model, fallback, historyCount, history}`（当前版本 `wenxin-2027-01-01`，10 题核心版；题目在 `src/taste/questionnaireQuestions.js` 可替换）。
- `POST /api/v1/taste/questionnaire`，body `{answers:{questionId: 选项id数组|选项id|数字|字符串}, override?}`（其他字段 400；未知题目/无效选项/超 maxSelect → 400）：
  - 校验 → 中文种子摘要 → `llm.ensureConfigured('taste.global')` → `buildQuestionnaireMessages` → 生成临时全局画像（`source:'questionnaire'`, `provisional:true`, `questionnaireVersion`, `generatedAt`）；
  - 未配置模型或鉴权失败 → 本地模板兜底（`fallback:true`, `model:'local-template'`, `warnings` 提示）；其他模型错误上抛；
  - 保存到 `data/taste/questionnaire.json`（`current` 覆盖，`history` 追加时间/模型/fallback/摘要并保留最近 20 条）；响应 `{state, profile, summary, model, fallback, warnings}`。
- `DELETE /api/v1/taste/questionnaire` → 清空 current（history 记录 cleared）。
- `GET /api/v1/taste/global` 响应新增 `questionnaire`（同 GET 问卷状态，无则 null）；`analyzedBooks` 新增 `importedAt/rating/note/overall/topPlotTypes/styleScores`；`global.books` 新增 `rating/note`。
- 注入：无真实全局画像时 `globalTaste.injectionProfile()` 返回问卷临时画像（`provisional:true, source:'questionnaire'`）；有真实画像时附 `questionnaire_summary`（逐章/整本/总评提示词以「问卷补充（仅供参考）」使用，受精简上下文长度限制）；`POST /taste/rebuild` 的 03 提示词附带问卷种子摘要（【问卷参考】；书籍为主、问卷补充、用户补充最高）。

### 23.7 全局提示词评分加权（需 `POST /taste/rebuild` 或下次分析自动归纳生效）
- `GLOBAL_SYSTEM` 新增规则 9/10；每本书报告附带 `rating`、`note`、`profileSummary`；规则：4–5 星权重更大（≈1.5–2 倍）、1–2 星主要作为雷点/反例来源、未评分中性 1.0、`note` 优先于模型推断。
- 说明：`rating/note` 变化不会自动触发重新归纳；下一次分析书籍完成或手动「重新归纳」时生效。



---

## v0.5.0 增补（抽屉入口 / 参考章节多选 / 连写限额 / 去 AI 味）

### 画面情节描述（参考章节多选）
- `POST /api/v1/projects/:id/scene-description` 新增可选 `chapterIds: string[]`（≤5 个非空字符串，去重；**原始数组长度 >5 → 400 VALIDATION_ERROR**，空串/非字符串 → 400）。兼容旧 `chapterId`；两者可同时传，合并去重后仍 ≤5（否则 400）。
- 章节不存在 → 404 `CHAPTER_NOT_FOUND`（details.chapterId/chapterIds），不调用模型。按章节 `index` 升序读取正文摘录：每章 ≤1500 字、合计 ≤4500 字，带 `【第 N 章 标题】` 拼进提示词（`prompts.buildSceneDescriptionMessages` 的 chapterText 上限 4600 字符）。
- 返回新增 `chapterIds`（按章号顺序的实际参考章节）；`chapterId` 保留为旧单值兼容（多选时为首章，无则 null）。
- 生成图片 `POST /api/v1/projects/:id/images/generate` 与旧人物接口 `POST /api/v1/projects/:id/characters/:cid/image/generate`：每次请求只调用 1 次图像生成、只保存 1 张（上游 `batch_size: 1`，即 `n:1`；无多张/多候选参数）；失败仍走原有换尺寸/备用模型重试，不产生多张。

### 全自动连写（limit / after / 一次性指令）
- `POST /api/v1/projects/:id/auto-write`：`fromChapterId?` 之外新增可选 `limit`（`'all'` 默认 | 正整数，1=写完本章）与 `after`（`'pause'` 默认 | `'cancel'`）；非法 → 400 `VALIDATION_ERROR`（details.field=limit/after）。limit 超过剩余按剩余算；默认 all/pause 与旧行为一致。
- 语义：只统计本次**新写完**的章（已有正文在 start 时就不进入 pending，不计数）；每写完一章（含自检/圣经更新后）检查：一次性指令 → limit。
  - after=pause：达到 limit 置 `paused`（任务仍 active，可继续）；`POST .../auto-write/resume` 开启新一批（`batchWritten=0`、`limitReached=false`，额度仍同一 limit）。
  - after=cancel：优雅结束（`active=false`，`result.stopReason='limit-cancel'`，任务 completed，已写章节保留，不中断当前已完成章）。
  - 剩余不足时写完自然结束（`stopReason='all-done'`），不误判为达到上限停止。
- `POST /api/v1/projects/:id/auto-write/stop-after-chapter`：body `{ action: 'pause' | 'cancel' | null }`（null/省略=撤销；其它值 400）。仅对运行中任务有效（否则 409 `AUTO_WRITE_NOT_ACTIVE`）；不打断当前生成，在本章写完后生效：pause 置 paused（可继续）；cancel 优雅结束（`result.stopReason='after-chapter-cancel'`，active=false，已写保留，可再次开始）。
- `POST .../auto-write/cancel`（立即取消）保留：abort 当前 LLM 请求，任务 completed + `result.cancelled=true` + `result.stopReason='user-cancel'`。
- `GET/POST` 状态与 `autowrite.json` 新增字段：`limit`、`after`、`batchWritten`、`writtenThisRun`、`limitReached`、`afterChapterAction`、`stopReason`（取值 all-done | limit-pause | limit-cancel | after-chapter-pause | after-chapter-cancel | user-pause | user-cancel | interrupted | error）；旧 autowrite.json 缺字段时按默认值补齐（all/pause/0/false/null）。
- result 新增：`limit`、`after`、`batchWritten`、`writtenThisRun`、`limitReached`、`stopReason`（旧字段 writtenChapterIds/skippedChapterIds/cancelled/nothingToDo/totalPending/warnings 保留）。

### 人物口吻字段（可选，旧数据兼容）
- 大纲人物卡与人物图鉴新增可选 `speechExamples: string[]`（最多 3 句，每句 ≤120 字；提示词取 2 句作口吻示范）与 `speechAvoid: string`（禁用腔调 ≤120 字）。`PUT /projects/:id/story-bible` 的 characters 可读写这两个字段；缺省/旧档案为空数组/空串，不报错。
- 写作/编辑上下文：新增人物口吻卡（speechTics 优先，缺省用 traits/detailed 组合；每人 ≤300 字）与最近原文锚点（上一章结尾 1300 字 + 开头 300 字 + 上上章结尾 500 字，总长 ≤2400 字）；`buildRecap` 的上一章结尾由 800→1300 字并补开头 300 字；口味档案结论后附 2–4 条原文口吻锚点（每条 ≤80 字，跳过升华/金句型）；检索例句改为最多 3 条短锚点（`[叙述/对话/情节] “原文≤110字”`，不含书名/场景鉴赏格式）。上述均在 user 易变尾部，固定 system 前缀保持稳定（缓存友好）。

## v0.5.2 增补（对话 AI 作品编辑工具）

- `POST /api/v1/projects/:id/chat`：请求体不变（仅 `message/action/chapterId/override`）。当消息属于作品结构编辑（大纲/故事圣经/人物/世界观/伏笔/时间线/卷名章名等）时走带工具的对话循环，返回仍为 `action:'reply'`、`draft:null`；新增响应字段 `tools:[{tool,ok,summary}]`、`meta:{toolCalls,changes,rounds,outlineChanged,bibleChanged,confirmed,requiresConfirm}`，且 `messages.assistant.meta` 持久化同一结构（`GET /messages` 可见）。
- 工具不新增 HTTP 端点（仅服务端对话内部白名单）：`outline_read/outline_patch/outline_confirm/bible_read/bible_patch/chapters_list/chapter_read/characters_list`；写操作仍最终调用 `PUT outline` 同款的 `OutlineService.updateOutline` 与 `PUT story-bible` 同款的 `BibleService.updateManual`（校验/历史一致）。
- 确认规则不变：`assertCanWrite` 只拦章节正文写/改（待确认大纲时 `写下一章/续写/重写/扩写/润色` 仍 409 `OUTLINE_NOT_CONFIRMED`）；大纲/故事圣经修改不受此门槛；collab 改大纲后 `confirmedAt=null`、auto 自动确认；`outline_confirm` 仅在用户原话含确认/定稿/通过/就这样时放行。
- 错误处理：未知工具、非法 args、不存在的章节/人物 id、未明确要求确认、自动连写进行中的修改 → 作为工具结果 `{ok:false,error}` 回灌模型，整次对话仍 200（不 500）；工具错误与重试记录在 assistant `meta.toolCalls`。

## v0.5.3 增补（上下文/交接卡/后台自检/全量圣经更新）

### 设置（PUT /api/v1/settings）
- `creation.prevChapterContext`：`'full' | 'handoff'`，默认 `'full'`；其它值 → 400 VALIDATION_ERROR（details.field=`creation.prevChapterContext`）。
- `creation.autoConsistency`：布尔，默认 true；开启时自动连写每章保存后把自检排入后台队列（不阻塞下一章）；关闭则不排队（手动 check 仍可用）。
- `creation.autoStoryBible`：仍接受布尔（默认改为 false），但自动连写不再自动更新故事圣经/摘要（旧 true 不生效）。

### GET /api/v1/projects/:id/consistency-queue
- 200：`{ running: { chapterId, reason, startedAt } | null, pending: [chapterId…], lastResult: { chapterId, ok, applied, stale, versionId, at } | null, lastError: { chapterId, message, at } | null, updatedAt }`；项目不存在 404。队列内存态，进程重启丢失。
- 关联：自动连写入队 reason=`auto_write`；`POST /chapters/:cid/check` 为同步手动自检（响应新增 `applied`/`stale` 字段：写回时若 currentVersionId 已变 → `applied:false, stale:true` 且不覆盖 chapter.consistency，HTTP 仍 200）。

### POST /api/v1/projects/:id/story-bible/full-update
- 请求体：`{}` 或 `{ override? }`（其它键 400）；项目不存在 404；有活跃任务（auto_write/outline/bible 等）→ 409 PROJECT_BUSY / AUTO_WRITE_IN_PROGRESS。
- 202：`{ taskId, status, task }`，任务 type=`bible_full_update`，`broadcastProgress:false`；完成后 task.result = `{ projectId, chapterCount, chapterNumbers, changes, warnings, summary, storyBible, model, usage }`。
- 输入：全部有正文的章节按 index 升序全文（不截断）+ 完整大纲 + 现有故事圣经（≤12000 字） + 现有摘要（≤8000 字）。`taskId:'bible.update'` 经统一任务模型调用 `llm.chat`（temperature 0.2, maxTokens 8192, timeoutMs 300000, retries 1）。
- 固定纯文本协议：标记 `<<<BIBLE_FULL_UPDATE>>>`…`<<<END_BIBLE_FULL_UPDATE>>>`；段 `[章节摘要]`（每行 `章号|章节摘要|章末状态`）、`[人物更新]`（6 列 姓名|当前状态|出场章节|剧情作用|详述|关系）、`[新人物]`（9 列 姓名|定位|身份|当前状态|出场章节|剧情作用|详述|外貌|关系）、`[时间线]`（3 列 时间|事件|章号）、`[伏笔]`（4 列 内容|埋设章|回收章|状态 planned/planted/advanced/resolved）、`[世界观]`（2 列 标题|内容）、`[全书摘要]`（可选一段）。
- 解析失败（缺起始标记/缺[章节摘要]/任一已写章缺摘要或章末为空）→ 任务 failed，error.code=`MODEL_BAD_RESPONSE`，message「故事圣经与摘要更新失败（格式不合规，未写入任何数据）：…」，details.errors/warnings；摘要与圣经均保持原样。
- 成功：summary 覆盖全部已写章节摘要+章末状态（保留未写章节旧条目），bookSummary 取 [全书摘要] 或最近 6 章拼接；bible 经 mergeBibleUpdate（chapter:null, source:'full_update'）保留 id/图片/history 并本地去重（人物按姓名、时间线按事件+章号、伏笔按内容、世界观按标题）。重复调用不堆积。
- 旧 `POST /api/v1/projects/:id/story-bible/update`（单章 JSON 增量）仍保留可用。

### 章节 API 变化
- `POST /chapters/:cid/generate` / `PATCH /chapters/:cid`（chapter-edit）等既有响应：`warnings` 可能包含交接卡缺失/格式无效/上一章上下文回退全文提示；`meta` 新增 `outlineChars, prevContextUsed ('full'|'handoff'|'none'), prevContextFallback, handoffValid`。
- `GET /chapters/:id`：章节对象新增 `handoff`（有效卡含 fields+versionId+createdAt+valid+stale）；`GET /chapters` 列表项新增 `consistencyVersionId`。版本对象 `GET /chapters/:cid/versions` 中生成/编辑产生的版本可能含 `handoff`。
- 上下文体量：写章/编辑 user prompt 稳定前缀包含完整大纲无损文本（230 章约 3.7 万~6.3 万字符）+ 故事圣经 + 口味档案 + 口吻卡；动态区包含上一章全文（full 模式，不截断）或交接卡（handoff）。自检 prompt 不含完整大纲。