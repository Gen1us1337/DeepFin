# src/taste/chapterEditor.js

## 职责
章节级分析记录的手动编辑（白名单字段）与章节「忽略 / 恢复」（v0.4.0 B 2A / S2）。

## 导出与签名
- `applyChapterAnalysisEdit(record, patch, {nowIso, source}) -> {record, changes}`（纯函数）：
  - 记录必须 `status:'done'` 且有 `result`，否则 404 `CHAPTER_ANALYSIS_NOT_FOUND`。
  - 允许字段：`summary(≤200)`、`sceneType`（normalizeSceneType）、`plotPoints(≤20×100)`、`characters(≤20×40)`、`plotTypes(≤20×30)`、`style/structure([{aspect, observation≤200}], ≤12)`、`cautions(≤20×120)`、`quotes([{text≤400, tag?, source?}], ≤20)`、`anchor(string|{text}|null≤400)`；未知字段 400；空数组允许（清空）。
  - 手动引文不校验原文子串，默认 `source = 第 index+1 章`；保留 `analyzedAt/index/status/model/stats/cliche` 等；写入 `manualEdited:true`、`manualEditedAt`。
- `saveManualChapterAnalysis({bookStore, bookId, index, patch, now}) -> {record, changes, profileStale}`：
  - 读 meta / `chapter-analyses.json`；记录不存在或未完成 → 404；保存检查点；有改动且已有 profile → `meta.analysis.profileStale=true` + `profileStaleAt`（不改 profile 本身）。
- `normalizeIgnoredChapters(list, chapterCount) -> number[]`（升序去重，越界/非整数 400）。
- `setChapterIgnored({bookStore, bookId, index, ignored, now}) -> {ignoredChapters, ignored, changed, profileStale}`：校验 index < `meta.chapterCount`（否则 404）；更新 `meta.analysis.ignoredChapters`；有改动且已有 profile → profileStale。

## 调用方式 / 接口
- `PUT /api/v1/books/:id/chapters/:index/analysis`（body 为 result 字段 patch；分析任务运行中 409）。
- `PUT /api/v1/books/:id/chapters/:index/ignored`（body `{ignored:boolean}`；任务运行中 409）。
- 被 `src/taste/analyzer.js`（`chapterProgress(..., ignored)` / 目标章节过滤 / 总评 doneList 过滤）、`src/api/routes.js` 使用。

## 数据流
章节分析 tab 展开 → 编辑弹窗 → PUT → `chapter-analyses.json` 更新 + `meta.analysis.profileStale` → 前端刷新详情/列表与「总评过期」提示；重新总评后以修改后的记录为准。忽略 → 后续逐章/整本/总评/例句跳过该章，关键词结果标 `ignored` 默认不勾选。

## 示例
```js
await saveManualChapterAnalysis({ bookStore, bookId, index: 0, patch: { summary: '手动摘要', plotPoints: [], quotes: [{ text: '手写引文', tag: '人物' }] } });
```

## 限制 / 备注
- 不提供删除整条章节记录（只能清空字段）；总评过期仅做标记，需用户重新总评。
- 忽略章节仍可在章节分析列表展开查看旧记录；恢复后若尚未分析需重新分析。
