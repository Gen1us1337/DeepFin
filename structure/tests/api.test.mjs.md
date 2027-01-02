# tests/api.test.mjs

## 职责 / 覆盖范围
HTTP API 端到端测试（8 个用例，真实 `createApp` + `fetch`，端口 0）：
1. **静态页与安全**（里程碑 3 更新为正式前端资源）：`/`（HTML 引用 `/js/app.js` 与 `/styles.app.css`、CSP 含 `script-src 'self'`、无内联脚本/属性、安全头）、`/js/app.js`、`/js/pages/settings.js`、`/styles.css`、`/styles.app.css`、`/favicon.svg`；路径穿越（`/../package.json`、`/..%2f..%2fpackage.json`、`/%2e%2e/...`、反斜杠、`/nope.html`、`/a/b/c/../../../package.json`）全部 404 且不泄露文件内容；Host 校验（evil/畸形 Host → 403；`localhost:<port>` → 200）；Origin 跨源写 → 403、同源 → 201；404/405（`Allow`）/坏 JSON/JSON 导入 415/非法 settings 400/`null` body 400；health 字段与安全头。
2. **设置 API + API Token**：GET 掩码（不含假密钥）；PUT theme/retrieval/model 生效、省略密钥保留、`data/settings.json` 不含 env 密钥、新密钥掩码、空串清空；校验错误（枚举/顶层未知/apiToken 无 token）；开启 token 后 health 豁免、无/错 token 401、Bearer 200、写接口需 token、普通 GET 不接受 `?token=`、SSE `?token=` 与 Authorization 头均 200、订阅者清理；关闭后恢复。
3. **导入与书库 API**：raw TXT（query 标题/作者）、multipart EPUB（字段 file + title 覆盖）；`.pdf`/`.docx` → `FORMAT_PLUGIN_REQUIRED`(415, pluginId)；未知扩展名 415；JSON 导入 415；空文件 400；multipart 缺文件 400；坏 EPUB 400 `EPUB_INVALID`；调小 `security.maxImportBytes=1024` 后 413（details.limit）；>64KB 的 PATCH JSON → 413；列表/搜索/状态过滤/详情/404；章节分页/预览/非法索引 400/越界 404/重命名；PATCH 书（作者/标签去重/补充说明/空 patch 400/tags 类型 400）；formats 清单；删除 200/再删 404。
4. **演示数据 API**：`POST /demo/seed` 201（sample 标记、示例书详情、示例档案 4/3/3/2/2 条、示例报告提示、示例全局 `sample:true`、`hasRealGlobal:false`）；例句默认列表 0、`includeSample=true` 10 条；默认搜索 0、includeSample 命中「船票」、type 过滤、stats；幂等二次 seed（同一 bookId、`createdBook:false`、例句总数不变、书总数 1）；vector 模式未配置 embedding → 400；删除示例书后例句清空。
5. **插件与市场 API**：默认市场列表（示例可安装、pdf/docx 占位不可安装）；安装占位 409 / 不存在 404；`POST /market/install` 示例插件 201（loaded、formats markdown、注册表 installed 状态、formats 端点 source/pluginId）；multipart 导入 `.md`（title/chapterCount=2/章节正文）；重复安装 409；禁用后格式消失且 `.md` 导入 415；启用恢复；`POST /plugins/upload` 上传自造插件 zip（`upload-demo`，注册 `upper` 格式并解析 `.upper` 导入 → 201 `formatName='大写文本'`）；卸载 200（`plugins` 剩 1、格式消失、再禁用 404）；注册表不存在 → `GET /market` 502 `MARKET_UNAVAILABLE` 且 `/plugins` 仍 200。
6. **模型 API**：mock 上游（`withModelsRoute` 加 `/v1/models`）：text 测试（reply OK、model、latency）、embedding 测试（维度 12、模型名）、image 测试（`modelAvailable/fallbackAvailable` true、note 含“未生成图片”、未调用 `/images/generations`）；`GET /models?kind=text|image` 列表、embedding 400、非法 kind 400；未配置 env 时 text/image → `MODEL_NOT_CONFIGURED`、embedding → `EMBEDDING_NOT_CONFIGURED`、models 列表 400。
7. **SSE**：先订阅 `book:<id>` 再分析 → `ready` + 多条 `progress`（extracting/summarizing…）+ `completed`（taskId、status、result、progress 100）；任务完成后连 `/tasks/:id/events` → 立即 `snapshot`（completed 任务）；未知任务 SSE → 404；非法 channel → 400；默认 channel global 的 ready；开启 token 后 SSE 未带 token 401、`?token=` 200、带 token 的未知任务 404。
8. **静态 Host/Origin 等** 已含于用例 1。

## 调用方式 / 依赖
`node --test tests/api.test.mjs`；依赖 `./helpers.mjs`（`startTestApp`、`startMockUpstream`、`createTasteMockHandler`、`modelEnv`、`waitForTask`、`readSse`、`makeEpubBuffer`、`SAMPLE_TXT`、`ROOT`）、`../src/core/zip.js`（上传插件 zip 夹具）；Node `http`（自定义 Host/Origin 请求）、`fs`、`path`。

## 数据流
每个用例 `startTestApp` 在 `tests/.tmp/app-*` 启动全新实例（端口 0、关闭 fsync）；通过 `ctx.api()`/`readSse()`/`rawRequest()` 真实走 HTTP；mock 上游仅用于用例 6/7 的模型调用与口味分析；结束 `ctx.close()` 删除临时目录。

## 示例
```js
const evil = await rawRequest({ port: info.port, pathname: '/api/v1/health', headers: { Host: 'evil.example.com' } });
assert.equal(evil.status, 403); // FORBIDDEN_HOST
const sse = await readSse(`${ctx.base}/api/v1/tasks/${taskId}/events`, { until: (ev) => ev.some((e) => e.event === 'snapshot') });
```

## 限制 / 备注
用例 5 末尾会把临时实例的 `market.registryUrl` 改成不存在的文件并断言 `MARKET_UNAVAILABLE`（不修改仓库文件）；用例 7 的 SSE 断言依赖 mock 分析足够快（已完成任务可快照）。`POST /taste/rebuild` 并发 409 未在 API 测试覆盖（单元/管线测试覆盖 NO_ANALYZED_BOOKS 与正常重建）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 健康检查版本断言更新为 `0.2.0`（package.json 升版）；其余断言不变。新增模型/通道相关 API 测试在 `tests/model-channels.test.mjs`（见对应文档）。

## v0.2.1 增补
- 健康检查 `health.body.data.version` 断言更新为 `0.2.1`（`package.json` 升版）；其余断言不变。


## v0.3.0 增补
- /api/v1/health 版本断言更新为 0.3.0；其余用例不变。新增 /pricing、/analysis-session、batch 迁移等覆盖在 tests/token-saving.test.mjs。

## v0.3.1 增补
- /health 版本断言更新为 0.3.1；其余不变。删除级联/409/404 新用例在 tests/delete-flow.test.mjs。

## v0.3.2 增补
- /health 版本断言更新为 0.3.2；其余不变。

---

## v0.4.0 增补
- `/api/v1/health` 版本断言更新为 `0.4.0`。


---

### v0.4.1
- `/api/v1/health` 版本断言更新为 `0.4.1`。



## v0.4.2 增补
- `/health` 版本断言由 `0.4.1` 更新为 `0.4.2`。

## v0.5.1 增补
- `/health` 版本断言由 `0.5.0` 更新为 `0.5.1`（本轮未运行测试）。

## v0.5.2 增补
- `/health` 版本断言由 0.5.1 更新为 0.5.2（本轮已运行通过）。

## v0.5.3 增补
- health 版本断言由 0.5.2 改为 0.5.3。

