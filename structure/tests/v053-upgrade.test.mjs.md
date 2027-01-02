# tests/v053-upgrade.test.mjs

## 职责（v0.5.3 新增）
v0.5.3 新功能的单元 + API 测试（6 个顶层用例），运行：`node --test tests/v053-upgrade.test.mjs`。

1. 单元：`formatOutlineComplete` 对 230 章大纲全部章节/卷/核心/主线/伏笔字段无损输出（>3 万字符、无易变时间戳）；写章/编辑 prompt 含完整大纲；相邻两章动态边界前前缀逐字相同；稳定块顺序；当前章指针/recap 从简；自检 prompt 不含完整大纲。
2. 单元：交接卡解析（正常/坏行/未知段/warnings）、`splitChapterResponse`（最后一个独立标记/缺卡/坏卡）、`isValidHandoff`、`buildPrevChapterContext`（full 5200 字不截断、第一章 none、往前找最近有正文章、handoff 有效用卡、缺失/版本不符回退全文+warning）。
3. 单元：`parseBibleFullUpdateText` 正常/坏行/未知段/人物匹配/非法状态/缺章失败/缺起始标记(JSON)失败/空段/超长截断/缺全书摘要；`buildBibleFullUpdateMessages` 含完整大纲与全量正文。
4. API：设置默认值（prevChapterContext full、autoConsistency true、autoStoryBible false）与切换/非法 400；生成第 1 章交接卡绑定版本且正文无标记；默认 full 模式第 2 章 prompt 含上一章全文、无 recentAnchor；切 handoff 后第 3 章 prompt 含上一章交接卡；相邻章实际 prompt 固定前缀逐字相同；手动编辑第 2 章后 handoff=null；第 3 章重写回退全文+warning 并产生新卡绑定新版本；回滚版本后卡清空。
5. API/单元：慢自检（350ms）下 autoWrite 3 章任务 <1000ms 完成且队列仍 active；队列清空后 3 章自检写回且 versionId 匹配；自检 prompt 含前后章要点、无完整大纲；慢自检期间手动 PUT 新版本 → 结果 stale/applied:false 不覆盖；ConsistencyQueue 串行/去重单元。
6. API：手动全量圣经更新任务：202 taskId/type bible_full_update；prompt 含完整大纲、所有已写章全文、现有圣经/摘要；摘要覆盖 2 章、新人物老邮差、世界观、林晚状态、history full_update；重复点击各集合数量不增；badFormat 任务 failed 且报「格式不合规」，摘要/圣经不变。

## 依赖/辅助
- `tests/helpers.mjs` 的 setup 模式：`createCreativeMockHandler` + `startMockUpstream` + `startTestApp`、`waitForTask/waitUntil/sleep`；临时数据目录与随机端口，不触碰 dist/data。
