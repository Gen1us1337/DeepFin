# src/storage/bookStore.js

## 职责
书籍数据仓库：`data/books/<bookId>/` 下的元数据、原始文件、章节、单书档案、抽取记录、报告与向量清单的读写；提供创建、列表/过滤、详情、章节读取/重命名、档案/报告/抽取/向量清单保存与删除。用 `KeyedLock`（`book:<id>`）串行化同一本书的写操作；校验 bookId 防路径注入。

## 导出与签名
- `export class BookStore`
  - `constructor({ booksDir, lock, logger })`
  - `async init()` — `ensureDir(booksDir)`。
  - `async create(input) -> meta` — `input`: `{title, author, format, formatName?, pluginId?, extension, originalFilename, buffer, chapters:[{title,content}], encoding?, warnings?}`。生成 `id=newId('b',5)`；目录名 `id`；`sourceFile='source.<ext>'`（扩展名不合法回退 `bin`）；章节规整为 `{id:'c0001', index, title（空则「第 N 章」）, content（换行统一并 trim）, charCount=去空白字数}`；`charCount=总字数`；meta 字段：`id,title,author,format,formatName,pluginId,extension,originalFilename,sourceFile,size,charCount,chapterCount,encoding,warnings,importedAt,updatedAt,status:'pending',sample:false,tags:[],analysis:{lastAnalyzedAt:null,supplement:'',model:null,overall:'',activeTaskId:null,lastError:null}`。写 `source.<ext>`（原始 Buffer）、`chapters.json`（紧凑）、`meta.json`；返回 meta。
  - `async updateMeta(id, patch) -> meta` — 锁 `book:<id>` 内：浅合并顶层字段；`patch.analysis` 与现有 `analysis` 浅合并；更新 `updatedAt`；重写 `meta.json`。
  - `async getMeta(id) -> meta` — 不存在 → `BOOK_NOT_FOUND`(404)；id 非法 → `BOOK_NOT_FOUND`。
  - `async list({ status, q } = {}) -> meta[]` — 扫描 `booksDir` 下目录读取 `meta.json`（损坏目录 warn 跳过）；`status` 精确过滤；`q` 对 `title+author` 小写包含过滤；按 `importedAt` 倒序。
  - `async getChapters(id) -> chapter[]` — 读 `chapters.json`（缺失/非数组 → `BOOK_NOT_FOUND`）。
  - `async listChapters(id, { offset=0, limit=100 } = {}) -> { total, offset, limit, items:[{id,index,title,charCount}] }`
  - `async getChapter(id, index) -> chapter` — 越界 → `CHAPTER_NOT_FOUND`(404, `details:{index, chapterCount}`)。
  - `async renameChapter(id, index, title) -> chapter` — 锁内：标题 trim 后非空且 ≤120 字（否则 `VALIDATION_ERROR`）；更新 `chapters.json` 与 `meta.updatedAt`；返回更新后的章节。
  - `async delete(id) -> meta` — 锁内：要求 meta 存在（否则 404）；`removePath(dir)`；返回被删 meta。
  - `async getProfile(id) -> profile|null`（`profile.json`，缺失 null）
  - `async saveProfile(id, profile) -> profile`（`writeJson`）
  - `async saveExtractions(id, extractions) -> void`；`async getExtractions(id) -> any|null`
  - `async saveReport(id, markdown) -> void`；`async getReport(id) -> string|null`（缺失 null）
  - `async saveVectorsManifest(id, manifest) -> void`
  - `async hasBook(id) -> boolean`；`async snapshot(id) -> {meta, chapters}`（不落盘，调试/测试用）。
  - 内部 `_dir(id)`（`BOOK_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/`，否则 `BOOK_NOT_FOUND` 404）、`_requireMeta(id)`。

## 调用方式 / 参数 / 返回
```js
const store = new BookStore({ booksDir: 'data/books', lock, logger });
await store.init();
const meta = await store.create({ title, author, format:'txt', formatName:'TXT 文本', extension:'txt', originalFilename, buffer, chapters });
const ch = await store.getChapter(meta.id, 0);
await store.saveProfile(meta.id, profile); await store.saveReport(meta.id, markdown);
```
文件布局：`meta.json`、`source.<ext>`、`chapters.json`、`profile.json`、`extractions.json`、`report.md`、`vectors.json`（见 `docs/ARCHITECTURE.md` §5）。

## 依赖
`../core/ids.js`、`../core/atomic.js`、`../core/errors.js`；Node `fs/promises`、`path`；注入的 `lock`（`KeyedLock`）。被 `ImportService`、`BookAnalyzer`、`GlobalTasteService`、`DemoSeeder`、`api/routes.js` 使用；测试 `tests/books.test.mjs`、`tests/pipeline.test.mjs`、`tests/api.test.mjs`。

## 数据流
写：调用方（导入/分析/路由）→ `lock.run('book:'+id)` 或单写者（`create` 新 id 无需锁）→ 原子写各文件。读：`list()` 扫描所有 meta；`getChapters()` 读整本正文（分析/预览用）；`listChapters()` 只回摘要。删除：`delete()` 删除整个目录（例句清理由路由/分析模块另行处理）。

## 示例
```js
await store.list({ q: '雾港' });                 // 标题/作者包含「雾港」
await store.renameChapter(id, 0, '第一章 雾港');
await store.getProfile(id);                      // null 或档案对象
```

## 限制 / 备注
`create` 不做 id 冲突重试（时间戳+随机段碰撞概率可忽略）；`updateMeta` 是浅合并（嵌套对象只合并一层 `analysis`；不要用它替换整个 `chapters`）；`list()` 逐目录读 JSON（书多时略慢，未做索引/缓存）；`readJson` 遇到损坏的 `meta.json` 抛 `DATA_CORRUPT`，`list()` 会 warn 并跳过该目录；`delete()` 只删书目录，不删 `data/taste/examples.json` 中该书例句（API 删除路由已调用 `ExamplesStore.removeForBook`，分析中删除会被路由拒绝）。

---

## 里程碑 4 增补
- import `extractPlainText`：`create` 章节 `charCount` 改为纯文本去空白字数；支持 `input.assets`（校验 `id/file/ext` → 写 `assets/<file>` 与 `assets.json`，`meta.imageCount`/`assetCount`），无图也写空 `assets.json`。
- 新增 `getAssets(id) -> assets[]`、`readAsset(id, assetId) -> {buffer, mime, fileName}`：`assetId` 白名单 `^[A-Za-z0-9_-]{1,40}$`，只在 `assets/` 下读取 png/jpg/jpeg/gif/webp；不存在 404 `ASSET_NOT_FOUND`。
- `deleteBook` 随目录删除 assets；不改动既有 chapters/meta 字段（新增 `imageCount/assetCount`）。

---

## v0.2.0 阶段 2 增补（逐章检查点 / S1 指标文件）
- 目录布局新增：'chapter-analyses.json'（逐章分析检查点）、'styleMetrics.json'（S1 文笔硬指标）。
- 'getChapterAnalyses(id) -> {schemaVersion:1, bookId, updatedAt, chapters:{}}'（文件不存在/损坏返回空结构；不抛错）；'saveChapterAnalyses(id, data)'（补 schemaVersion/bookId，'writeJson'）——checkpoint 读写。
- 'getStyleMetrics(id) -> object|null'；'saveStyleMetrics(id, data)'（补 'schemaVersion:1, bookId'）。
- 其他方法（create/updateMeta/getProfile/saveExtractions 等）语义不变；并发写由调用方（analyzer 的 persistChain）串行化。

## v0.3.0 增补（机械拆章 chapters/ 与 per-book 会话）
- 常量/字段：CHAPTERS_DIR='chapters'、CHAPTER_INDEX_FILE='index.json'；使用 src/books/chapterFiles.js 的 chapterFileName/buildChapterFileManifest/safeChapterBasename。
- _chapterPlainText(chapter)：extractPlainText(content) 后过滤 TXT 导入的 [插图：…]/[插图]/[图：…] 占位行，折叠空行、trim；批次发送读取的就是这些纯文本 txt。
- create(meta/chapters) 写入 chapters.json 后立即写 chapters/第NNN章-标题.txt（UTF-8）+ chapters/index.json（{schemaVersion,updatedAt,files:[{index,file,title,chars}]}），并写初始 analysis-session.json（newSession, rollingSummary=''、batchesCount=0、revision=0）。失败不阻断导入（记日志）。
- ensureChapterSplitFiles(bookId)（幂等，不调 AI）：若 chapters/ 或 index/文件缺失/不一致，按当前章节重建缺失文件并返回 manifest；旧书首次 GET 书/章节或首次分析前自动补拆分，失败不阻塞；读写走 safeChapterBasename 防路径穿越。getChapterFileManifest(bookId) 返回清单（含补拆分）。
- readChapterTextFile(bookId, index)：优先读对应 txt（校验安全 basename）；失败回退 chapters.json 纯文本；供 analyzer._plainChapters 与测试使用。
- updateChapter(bookId, index, {title?, content?})：更新章节（标题/正文/charCount/updatedAt），重写对应 txt；标题改动时清理旧文件、使用新文件名并更新 index.json；renameChapter 委托 updateChapter；writeChapterFiles 批量同步 manifest（删除不再对应章节的旧 txt）。写入持 book:<id> 锁。
- getAnalysisSession(bookId)/saveAnalysisSession(bookId, patch)：读写 analysis-session.json（合并已有字段并更新 updatedAt）；供 analyzer 会话与 GET /books/:id/analysis-session。删除书时整个目录一起删。
- 相关测试：tests/token-saving.test.mjs（命名/安全/导入生成/重命名/正文更新/删除后幂等补拆分）、tests/books.test.mjs。

## v0.3.1 增补（删除失败明确报错 + 残留校验）
- `delete(id)` 仍在 `book:<id>` 锁内校验 meta（不存在 404 BOOK_NOT_FOUND）后 `removePath(书目录)`（整目录含 source.*、chapters.json、chapters/、profile、chapter-analyses、analysis-session 等）；新增 try/catch：文件被占用/权限失败 → AppError `INTERNAL_ERROR`(500)「删除书籍目录失败：文件可能被占用或权限不足，请关闭占用后重试」（details 含 id/cause）；删除后 `exists(dir)` 仍为真 → 500「…目录仍有残留文件…」。不再静默成功。

## v0.3.2 增补（大书读取性能：manifest 快路径 / 批量读 / 轻量元数据）
- `_manifestValid(manifest, expectedCount=null)`（新增内部）：校验 files 数组、长度=expectedCount（若给定）、index 严格递增整数、安全唯一文件名；纯小对象校验，不读 chapters.json。
- `ensureChapterSplitFiles(id)`：manifest 有效且长度=meta.chapterCount 时不再读/解析 chapters.json（旧实现每次读 4.75MB）；用 Map 校验映射并确认 txt 存在（替代 O(n²) files.find）；缺 meta.chapterCount 的极旧数据才回退读一次 chapters.json（Map 校验），否则失败/缺失时读 chapters.json 重建；仍持 book:<id> 锁、幂等、异常向上。
- `getChapterFileManifest(id)`：并行读 meta.json + chapters/index.json；manifest 有效且长度=meta.chapterCount → 直接返回（不读 chapters.json）；否则 ensure 补拆分。
- `readChapterTextFile(id,index)`：去除为校验存在的 `getChapters(id)` 大 JSON 读取；只读 meta（404/越界 404）→ manifest → 读 txt；ent 缺失/读取失败时 ensure 重建后再读；仍防路径穿越/抛 CHAPTER_NOT_FOUND。
- 新增 `readChapterTextFiles(id, indexes=null) -> Map<number,string|null>`：meta + manifest 后按索引以受限并发 16 读 chapters/*.txt；缺失/读取失败对应 null（调用方回退 chapters.json）；indexes 可指定子集；不解析 chapters.json（manifest 有效时）。
- 新增 `getChapterMetaList(id) -> [{index,title,charCount}]`：优先来自 manifest（files[].chars；不读 chapters.json，格式错误回退 ensure）；无有效 manifest/无 meta.chapterCount 时回退 getChapters 一次；供分析预检/轻量进度使用。
- 相关测试：tests/chapter-read-perf.test.mjs（320 章只读一次 chapters.json、快路径损坏 chapters.json 仍可用、缺失 txt/回退/改名更新）；旧 token-saving/books 测试回归。

---

## v0.4.0 增补（评分/说明与忽略章节初始字段）
- `create` 生成的 meta 新增顶层 `userRating:null`、`userNote:''`、`userMetaUpdatedAt:null`；`analysis` 新增 `autoSupplementText:''`、`ignoredChapters:[]`。
- 旧书缺这些字段时由 routes/analyzer 以默认值兼容（`Number.isInteger(meta.userRating)`、`meta.analysis.ignoredChapters || []`）。
- v0.4.0 不新增/修改 bookStore 方法；版本快照独立为 `src/taste/profileVersions.js`（目录仍在书目录内，删除书时随目录级联删除）。

