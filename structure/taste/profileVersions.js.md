# src/taste/profileVersions.js

## 职责
单书口味档案的历史版本快照 / 列表 / 预览 / 回滚（v0.4.0 S3），目录 `data/books/<bookId>/profile-versions/<vid>.json`，保留最近 10 版。

## 导出与签名
- `summarizeProfileForVersion(profile) -> {overall, mode, analyzedAt, manualEdited, manualEditedAt, manualEditCount, basedOn, totalChapters, counts:{style,structure,content,avoids,plotTypes,styleScores,povStyles,feedback}, feedbackCount}`。
- `class ProfileVersionStore`（`constructor({booksDir, now, maxVersions=10, logger})`）：
  - `snapshot(bookId, {reason, profile, meta}) -> {id, createdAt, reason, manualEdited, basedOn, totalChapters, summary} | null`：无 overall 返回 null；写入快照（完整 profile + summary + 原因 + 时间）并 `_trim` 只留最近 maxVersions；`vid` 形如 `v_<base36 时间>_<hex>`。
  - `list(bookId) -> VersionMeta[]`（从新到旧，不含完整 profile）。
  - `get(bookId, vid) -> Version`（含 profile；vid 须匹配 `^v_[a-z0-9_]{4,60}$`；不存在 404 `PROFILE_VERSION_NOT_FOUND`）。
- `restoreProfileVersion({bookStore, versionStore, bookId, vid, now}) -> {profile, meta, restoredFrom, backupId}`：恢复前先快照当前档案（原因「恢复前自动备份」），再写回旧档案、重建 `report.md`、同步 `meta.analysis.overall/manualEditedAt/supplement`；返回备份 id。

## 快照时机（原因）
- `_finalizeProfile` 覆盖前：`整本重新分析前` / `自动总评前` / `总评前`（由 runInfo.mode/auto 决定）。
- `saveManualBookProfile` 手动编辑保存前：`手动修改前`（仅 feedback 的保存不快照、不计手动编辑）。
- `restoreProfileVersion`：`恢复前自动备份`。

## 调用方式 / 接口
`GET /api/v1/books/:id/profile/versions`（列表，需书存在）；
`GET /api/v1/books/:id/profile/versions/:vid`（预览，含 profile）；
`POST /api/v1/books/:id/profile/versions/:vid/restore`（恢复；分析任务进行中 409）。前端「历史版本」弹窗使用内联二次确认（不替换弹窗）。

## 依赖 / 数据流
`fs/promises`、`path`、`crypto`、`core/atomic.js`（atomicWriteFile/ensureDir/readJson）、`core/errors.js`、动态导入 `taste/report.js`。app.js 创建 `profileVersions` 并注入 `BookAnalyzer` 与 routes。

## 示例
```js
await profileVersions.snapshot(bookId, { reason: '手动修改前', profile: current, meta });
const v = await profileVersions.get(bookId, id);
await restoreProfileVersion({ bookStore, versionStore: profileVersions, bookId, vid: v.id });
```

## 限制 / 备注
- 最多 10 版，超出按 `createdAt` 删除最旧；快照失败在分析/手动保存中仅记日志不阻塞主流程（恢复前备份失败则返回 500）。
- 恢复不做深合并，直接用旧版本 profile 覆盖（保留 `restoredAt/restoredFrom` 标记）。
