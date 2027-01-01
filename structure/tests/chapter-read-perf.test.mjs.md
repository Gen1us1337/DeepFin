# tests/chapter-read-perf.test.mjs

## 职责
v0.3.2 新增：大书性能回归（3 个 test，`npm test` 自动发现）：验证 320 章书的 `_plainChapters` 只解析一次 `chapters.json`、一次批量读取 txt（不逐章调用旧 `readChapterTextFile`）；`BookStore` 快路径在 manifest 有效且与 `meta.chapterCount` 一致时不再读 `chapters.json`；标题/正文改动同步与回退/空章规则保持。

## 用例
1. `v0.3.2 大书 _plainChapters：320 章只解析一次 chapters.json…`：
   - 用 `BookStore.create` 生成 320 章（每章短正文；index 5 含 `[插图：雾港]` 占位行；index 10 仅空白）；预热 manifest 长度 320；spy `getChapters` / `readChapterTextFile` / `readChapterTextFiles` 调用次数；以 `BookAnalyzer.prototype._plainChapters.call({bookStore,logger}, id)` 调真实实现。
   - 断言输出 320 条、内容/charCount 正确（空白章 charCount=0；插图行被移除；返回保留 index/title/content）；`getChapters` 次数=1、`readChapterTextFile`=0、`readChapterTextFiles`=1；耗时 <5000ms（宽松上限，避免脆弱时间断言；本地约百毫秒级，创建书占主要时间）。
   - 重置计数后调 `_preflightChapters`：不读 `chapters.json`（getChapters=0）、不读 txt；空章 charCount=0/content=''，非空 content='x'；`chapterProgress` 跳过空章=1、pending=319、total=320。
2. `v0.3.2 BookStore 快路径…`：
   - 3 章书 ensure 后备份并故意破坏 `chapters.json`（非法 JSON）；`getChapterFileManifest`、`readChapterTextFile`、`readChapterTextFiles`（全量与 indexes）、`ensureChapterSplitFiles`、`getChapterMetaList` 仍成功（只依赖 meta.json + chapters/index.json + txt）；验证 manifest 第 1 章文件名、txt 文本、批量 Map、选中索引读取、chars（12/5）、越界/负数 404。
   - 恢复 chapters.json，删除第 2 章 txt：`readChapterTextFiles` 对该 index 返回 null、第 1 章正常；`readChapterTextFile` 遇缺失触发 ensure 重建后读回正确文本。
3. `v0.3.2 标题/正文改动后仍同步；无 txt/读取失败回退…`：
   - `renameChapter` 后 manifest 文件名改为 `第001章-雾港新名.txt` 且 txt 内容不变；`updateChapter` 更新正文后 `readChapterTextFile` 与 `getChapterMetaList` chars 同步；`_plainChapters` 读到最新 txt。
   - 假 bookStore（ensure 抛错、`readChapterTextFiles` 返回章节 1 为 null）→ `_plainChapters` 回退 `extractPlainText(c.content)`（含插图占位行原样保留在该函数口径内）、空白章 charCount=0；验证空章规则未变。

## 夹具 / 依赖
- `makeBook(chapters,title)`：临时目录 `makeTempDir('chapter-perf')` + `KeyedLock` + `BookStore` + `create`；finally 删除临时目录。
- 导入 `BookAnalyzer`（`src/taste/analyzer.js`）、`extractPlainText`、`chapterProgress`（动态 import）、`makeTempDir/silentLogger`。
- 运行：`node --test --test-concurrency=1 tests/chapter-read-perf.test.mjs`（随 `npm.cmd test` 全量执行；v0.3.2 用例总数 140）。
