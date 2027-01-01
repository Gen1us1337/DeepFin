# tests/creation.test.mjs

## 职责
里程碑 2 的单元/模块测试（`node --test --test-concurrency=1 tests/creation.test.mjs`，约 13 个用例，全部走本地逻辑或注入 fake，不访问外网）：
- 意图识别：`detectIntent` 的写下一章/续写/重写/扩写/润色/自定义编辑/问句/问候/评价矩阵；
- 纯函数：`normalizeChapterContent`、`countWords`、`stripChapterPrefix`、`parseLengthHint`、`toStrArray`；
- 清洗：`sanitizeOutline`、`sanitizeConsistency`（严重度→ok、引文逐字校验、坏响应）、`sanitizeCharacterExtract`、`sanitizeBibleUpdate`（摘要兜底、章节回落、状态映射）；
- 提示词：`prompts.js` 全部 builder 注入变量/schema hint/模式标签；`context.js` 口味档案、前情、人物、伏笔、世界观、例句、同人原书素材；故事圣经/摘要合并与统计辅助；
- `PersonaStore` CRUD/内置保护/校验/持久化；`PersonaService` 关闭不调 LLM/开启包装/失败回退/删除回退/清洗输出；
- `ProjectStore` 媒体文件名白名单/穿越防护/版本上限 200/初始化；
- `UpdateChecker` 版本比较与归一化；有新版本/同版本/404/离线/超时/500/坏 JSON/坏版本/禁用/缓存/force/持久化（注入 `fetchImpl`）。

## 调用方式
```powershell
node --test --test-concurrency=1 tests/creation.test.mjs
npm.cmd test   # 全量
```

## 依赖
`node:test`、`node:assert/strict`、`node:fs/promises`、`node:os`、`node:path`；`../src/creation/*`、`../src/storage/projectStore.js`、`../src/update/updateChecker.js`、`../src/core/lock.js`、`./helpers.mjs`（`silentLogger`）。

## 数据流
临时目录（`os.tmpdir()`，finally 清理）→ 被测模块；无 HTTP 服务。

## 示例 / 备注
```js
const checker = new UpdateChecker({ settings: fakeSettings(), filePath, version:'0.1.0', fetchImpl });
const r = await checker.check(); // status 'ok' | 'no_release' | 'offline' | 'error' | 'disabled'
```
用 `fakeSettings()` 注入 `autoUpdateCheck/personaReport/personaChat`，便于单测开关分支。

## v0.5.0 增补
- `buildOnstageCharactersText` 断言改为「口吻」字段（speechTics 优先，缺省 traits/detailed）；例句断言改为短锚点（含原文、无书名/鉴赏格式）。其它上下文/合并断言保留。

