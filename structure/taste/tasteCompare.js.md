# src/taste/tasteCompare.js

## 职责
S4 多书口味对比 + 口味时间线（v0.4.0 D；纯本地聚合，不调用模型）。

## 导出与签名
- `buildTimeline({bookStore, maxBooks=50}) -> TimelineItem[]`：扫描所有 `!sample && analysis.lastAnalyzedAt` 的书，读 profile（无 overall 跳过），按 `analyzedAt` 升序返回 `{bookId,title,author,rating,note,analyzedAt,importedAt,wordCount,chapterCount,overall,topPlotTypes(≤4),avoids(≤4)}`（保留最近 maxBooks 条）。
- `compareBooks({bookStore, ids}) -> {books, comparison, timeline}`：
  - `ids` 必须 2–4 本不同书（否则 400 VALIDATION_ERROR）；书籍不存在 404 BOOK_NOT_FOUND；无档案 400 PROFILE_NOT_FOUND。
  - `books[]`：`{bookId,title,author,rating,note,wordCount,chapterCount,analyzedAt,importedAt,overall,plotTypes,avoids,styleScores,stylePrefs}`。
  - `comparison.plotTypes / avoids / stylePrefs`：`{shared:[所有书都有], partial:[{value,count,books}], unique:{bookId:[仅该书]}}`。
  - `comparison.styleDimensions`：按维度聚合 `{dimension, rows:[{bookId,score,weight}], avg, min, max, spread, shared}`，按 spread 降序。
  - `timeline`：同 `buildTimeline`。

## 调用方式 / 接口
`GET /api/v1/taste/compare?ids=a,b`（2–4 本，返回 compareBooks 结果）；不带 ids 时只返回 `{books:[], comparison:null, timeline}`。前端「我的口味 → 多书对比/口味时间线」使用；≥2 本已分析真实书时自动选前两本加载。

## 依赖 / 数据流
仅依赖 `../core/errors.js`；通过注入的 `bookStore` 读取 meta 与 profile.json。数据流：metas → 每本 profile → brief → 集合交集/并集/风格分差；不写盘、不调用 LLM。

## 限制 / 备注
- 对比的「交集/并集」是标签字符串精确匹配（plot_type_profiles.type、avoids.type、style dimension、style 维度名），不做同义词归并；文风评分差异仅按 score 计算，不含权重加权。
- 读取每本 profile 逐本进行（≤50 本时间线），书很多时接口耗时线性增长。
