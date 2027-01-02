# src/app.js

## 职责
应用装配与 HTTP 总入口：按顺序创建/初始化全部服务（设置、锁、事件中心、任务、格式、插件、市场、书库、模型适配、口味/例句、演示数据），注册 `/api/v1` 路由；处理每个请求的安全头、Host/Origin/Token 校验、API/静态文件分流、统一错误；提供 `start()` / `close()` 生命周期。测试可通过 `options` 注入临时数据目录、假 env、mock fetch、logger、时钟。

## 导出与签名
- `export const DEFAULT_ROOT_DIR` — `src/..`（项目根绝对路径）。
- `export async function createApp(options = {}) -> Promise<App>`
  - `options`: `{ rootDir?, dataDir?, publicDir?, env?, fetchImpl?, logger?, now?, version? }`。`env` 缺省 `{}`（不读 `.env.local`；`server.js` 负责传入 `process.env`）；`dataDir` 缺省 `<rootDir>/data`；`publicDir` 缺省 `<rootDir>/public`；`version` 缺省读 `package.json`。
  - 返回 `app`：
    - `app.services`：`{ config, logger, settings, lock, hub, tasks, formats, plugins, market, bookStore, importService, llm, embedding, image, examplesStore, exampleSearch, globalTaste, analyzer, demo }`
    - `app.config`：`{ rootDir, dataDir, publicDir, dirs:{data,books,taste,tasks,plugins,images,projects}, version }`
    - `app.handle(req, res)` — HTTP 处理函数（不依赖 `this`）
    - `app.start({ port?, host='127.0.0.1' }) -> Promise<{server, port, host, url}>`（`port` 省略用 `settings.getEffective().server.port || 8787`；测试传 `0`）
    - `app.close() -> Promise<void>`（`hub.close()` → `server.close` + `closeIdleConnections`/0.15s 后 `closeAllConnections` → `tasks.flush()`）
    - `app.server`、`app.port`（启动后）
- 内部函数：`readVersion(rootDir)`、`timingSafeEqualStr(a,b)`、`bearerToken(req)`、`isSsePath(pathname)`、`handle(req,res)`。

## 调用方式 / 参数 / 返回
```js
import { createApp } from './src/app.js';
const app = await createApp({ env: process.env });          // server.js 用法
const { url } = await app.start({ host: '127.0.0.1' });     // 默认端口 8787（或设置值）
// 测试用法：
const testApp = await createApp({ dataDir: tmpDir, env: { LLM_API_KEY: 'test', LLM_BASE_URL: 'http://127.0.0.1:1/v1', LLM_MODEL: 'm' }, fetchImpl: mockFetch, logger: silentLogger });
const info = await testApp.start({ port: 0 });
await testApp.close();
```

## 依赖
内部：`core/{logger,errors,http,router,lock,events,tasks,atomic}`、`config/settings`、`books/{formatRegistry,txtParser,epubParser,importService}`、`storage/bookStore`、`plugins/{loader,market}`、`models/{llm,embedding,image}`、`taste/{examplesStore,exampleSearch,globalTaste,analyzer,demo}`、`api/routes`。外部：Node 内置 `http/fs/path/crypto/url`；启动时创建 `data` 子目录。

## 数据流
- **初始化**：ensureDir 数据子目录 → SettingsStore（读 `settings.json`，密钥注册到 logger）→ KeyedLock/EventHub/TaskManager → FormatRegistry 注册 txt/epub → PluginManager.init()（启用插件加载）→ MarketManager → BookStore/ImportService → LLM/Embedding/ImageAdapter → ExamplesStore/GlobalTasteService/ExampleSearch/BookAnalyzer/DemoSeeder → Router 注册路由。
- **请求**：`applySecurityHeaders` → Host 白名单（`127.0.0.1|localhost|[::1]` + 可选端口）→ URL 解析；`/api` 路径：非 GET/HEAD 且有 `Origin` 时必须与 Host 同源；`apiToken.enabled` 且非 `/api/v1/health` 时校验 Bearer（仅 GET SSE 路径允许 `?token=`，`crypto.timingSafeEqual`）→ `router.match` → 404/405 → `await handler({req,res,params,query,url,services,app})`；异常经 `sendError`（`AppError` 原样，其他记日志后 `INTERNAL_ERROR`）。非 `/api`：`serveStatic(publicDir, pathname)`，未命中 JSON 404。
- **关闭**：`hub.close()` 结束所有 SSE；`server.close` + 空闲/剩余连接关闭；`tasks.flush()`。

## 示例
```js
// 启动后：
const res = await fetch('http://127.0.0.1:8787/api/v1/health');
console.log(await res.json());
// 关闭：await app.close();
```

## 限制 / 备注
- 本里程碑没有 CORS；Host 校验拒绝无 Host 或非回环 Host；`HEAD /api/...` 未单独实现（走路由匹配会得到 404/405）。
- `createApp` 不读 `.env.local`（由 `server.js` 或测试显式传 env）；`createApp` 默认会创建 `dataDir` 及其子目录。
- 关闭时若任务仍在运行，任务不会被取消（会继续到宿主进程退出；测试应先等任务终态）。

## 里程碑 2 增补
- 新 import：`ProjectStore`、`PersonaStore/PersonaService`、`ProjectService/BibleService/OutlineService/ChapterService/ConsistencyService/ChatService/CharacterService/AutoWriteService`、`UpdateChecker/DEFAULT_RELEASES_URL`。
- 装配顺序：personaStore（data/personas.json）→ personaService → globalTaste/analyzer 注入 personaService → projectStore（dirs.projects）→ projectService → bibleService → outlineService → chapterService → consistencyService → chatService → characterService → autoWriteService → updateChecker（filePath data/update-state.json；releasesUrl=env.DEEPFIN_UPDATE_RELEASES_URL||默认；fetchImpl 共用）→ init；`env.DEEPFIN_DISABLE_UPDATE_CHECK !== '1'` 时 `updateChecker.startScheduler()`（非阻塞，立即检查一次 + 24h 定时）。
- `services` 新增：`personaStore, personaService, projectStore, projectService, bibleService, outlineService, chapterService, consistencyService, chatService, characterService, autoWriteService, updateChecker`。
- 鉴权：`isSsePath` 改为 `allowsQueryToken(pathname)` —— GET 的 `/api/v1/events`、`/api/v1/tasks/:id/events`、`/api/v1/projects/:id/media/:file` 允许 `?token=`；其余路径 token 开启时仍需 Bearer。
- `close()` 先 `updateChecker.stop()`，其余关闭逻辑（hub、server、tasks、plugins）不变。
- 测试：`tests/projects-api.test.mjs`（启动自动检查、媒体 ?token、全部新路由）、`tests/creation.test.mjs`。

---

## 里程碑 4 增补
- import `ProjectImageService`：在 projects 装配中创建 `imageLibrary = new ProjectImageService({ store: projectStore, settings, logger })`，注入 `projectService/chapterService/characterService` 的 `imageLibrary`，并在 `services.imageLibrary` 暴露；`allowsQueryToken` 增加 `GET /api/v1/books/:id/assets/:assetId`（与既有 media、export、chapters 导出等一致支持 `?token=`）。

---

## 里程碑 5 增补
- import `ArtService`；在 `characterService` 之后创建 `artService = new ArtService({ store: projectStore, llm, settings, image, logger, imageLibrary, chapterService, characterService, now })`，并加入 `services.artService`（路由用它提供画风预设/场景描述/出图/默认画风/插入章节）。其余装配顺序不变。

---

## v0.4.0 增补（服务装配）
- 新增 `QuestionnaireService`（`data/taste/questionnaire.json`，await init）与 `ProfileVersionStore({booksDir: dirs.books, now, logger})`；`GlobalTasteService` 构造新增注入 `questionnaire`；`BookAnalyzer` 构造新增注入 `profileVersions`；`services` 暴露 `questionnaire`、`profileVersions`。其余启动/安全/监听逻辑不变。

## v0.5.2 增补
- `ChatService` 构造参数新增 `bibleService`（与 outlineService 等并列传入），供对话作品编辑工具 `bible_read/bible_patch` 走 `BibleService.updateManual`；其它装配/路由/生命周期不变。

## v0.5.3 增补
- 新增导入 `ConsistencyQueue`；`BibleService` 构造注入 `tasks`（用于手动全量更新任务 `bible_full_update`）。
- 创建 `const consistencyQueue = new ConsistencyQueue({ consistencyService, logger, now })`；`AutoWriteService` 注入 `consistencyQueue`；`services` 暴露 `consistencyQueue` 供 `GET /projects/:id/consistency-queue` 使用。

