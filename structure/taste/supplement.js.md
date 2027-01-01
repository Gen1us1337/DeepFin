# src/taste/supplement.js

## 职责
把书籍的「我的评分 / 我的说明」（`meta.userRating` / `meta.userNote`）合成为 `analysis.supplement` 末尾的系统生成块，并在之后修改评分/说明时只同步这一段，不覆盖用户手写补充（v0.4.0 C）。

## 导出与签名
- `SUPPLEMENT_MAX_CHARS = 4000`、`NOTE_MAX_CHARS = 1000`、`AUTO_SUPPLEMENT_HEADER`（系统块标题）。
- `normalizeUserRating(raw) -> 1..5|null`：`null/undefined/''` → null；数字字符串可转；其余必须 1–5 整数，否则 `AppError(VALIDATION_ERROR, field:'userRating')`。
- `normalizeUserNote(raw) -> string`：统一换行、trim、≤1000 字。
- `starText(rating) -> '★★★★☆（4/5）' | '未评分'`。
- `buildRatingSupplement(rating, note) -> string`：生成 `【我的评分与说明（系统生成，随评分/说明自动更新）】\n我的评分：…\n我的说明：…`；都为空返回 `''`。
- `syncRatingSupplement({supplement, prevAuto, rating, note}) -> {supplement, autoSupplementText, changed}`：
  - `prevAuto` 非空且仍原样存在于 `supplement` 中 → 原地替换为新块（新块为空则移除）；
  - 找不到旧块（用户改过/删过或首次）→ 新块追加到末尾（`prevAuto` 为空且新块为空则不动）；
  - 整理空行后超过 4000 字 → `VALIDATION_ERROR`（field `analysis.supplement`）。
- `computeMetaSupplementUpdate({meta, rating?, note?, supplementInput?}) -> {userRating, userNote, supplement, autoSupplementText}`：以当前 meta 为基准计算 PATCH 结果；未提供的字段沿用旧值；`supplementInput` 表示本次同时手改补充说明（作为基底再同步系统块）。

## 调用方式
`src/api/routes.js` 的 `PATCH /api/v1/books/:id`：允许 `userRating`、`userNote`，与 `analysis.supplement` 一起调用 `computeMetaSupplementUpdate`，写入 `updateMeta`（`analysis.autoSupplementText`、`supplementUpdatedAt`、`userMetaUpdatedAt`）。旧客户端只传 `analysis.supplement` 时行为兼容（仍会保留/重排已有系统块）。

## 依赖 / 数据流
仅依赖 `../core/errors.js`。流程：UI 星级/说明或导入弹窗 → PATCH → 校验 → 同步 → `meta.json`；supplement 随分析提示词进入逐章/总评/全局（用户补充优先）。

## 示例
```js
syncRatingSupplement({ supplement: '手写补充', prevAuto: '', rating: 4, note: '喜欢克制' });
// -> supplement: '手写补充\n\n【我的评分与说明…】\n我的评分：★★★★☆（4/5）\n我的说明：喜欢克制'
```

## 限制 / 备注
- 系统块是纯文本标记，用户若手动改写块内容，程序无法识别为旧块 → 下次修改评分/说明会追加一个新块（不覆盖手写文字）；测试覆盖。
- 与评分/说明无关的手动补充不会被改动；超过 4000 字时返回 400 并提示精简手写内容。
