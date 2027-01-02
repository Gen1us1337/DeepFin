# tests/smoke/real-v053.mjs

## 职责（v0.5.3 新增）
真实官方 DeepSeek 冒烟脚本（手动运行，不属于 npm test）：读取 `.env.local` 的 `LLM_*`（不打印密钥），用 `createApp({ dataDir: tests/.tmp/smoke-v053-*, env: 去 EMBEDDING_* + DEEPFIN_DISABLE_UPDATE_CHECK=1 })` 在随机端口启动隔离服务，不动 dist/data。结果写 `tests/.tmp/v053-real-smoke-result.json`（不入库）。

## 流程（约 7 次 LLM 调用）
1. health（0.5.3）→ demo seed → 新建 3 章 × 约 500 字、pacing=auto 的原创作品。
2. 04 生成大纲（自动确认）。
3. autoWrite `limit:1, after:'pause'` 写第 1 章并暂停；等 `/consistency-queue` 空闲：确认真实交接卡合法、绑定 `currentVersionId`、正文不含 `<<<HANDOFF_CARD>>>`；后台自检 1 次并写回（versionId 匹配）。
4. 设置 handoff + autoConsistency=false → resume 写第 2 章：拦截记录的真实 05 请求需含「【上一章续写交接卡」「【全书大纲（完整、无损」、不含「【上一章全文」；自检调用次数不增、第 2 章 consistency=null、新卡有效。
5. 设置 full + autoConsistency=false → resume 写完第 3 章：真实请求含「【上一章全文」及第 2 章全文尾段，不含交接卡与 recentAnchor；新卡有效、无自检。
6. 手动 `POST /story-bible/full-update`：等任务 completed；摘要 3 章含章末、bookSummary 非空、bible.history 有 `full_update`；校验请求含完整大纲+全量正文。
7. 再次全量更新：摘要仍 3 章，时间线(event|chapter)/世界观标题/伏笔内容/人物姓名各自严格无重复（重复键 0）。

## 统计与输出
- 包装 `app.services.llm.fetchImpl` 统计每次调用类型/耗时/响应 usage（prompt/completion/cache hit/miss）与关键字标记；按 flash 高峰价（未命中 ¥2/M、输出 ¥8/M）估算费用；关闭 embedding fetch。
- 步骤失败会记录 error 信息（含任务 error 摘要），进程退出码 1；清理临时数据目录并关闭 app。

## 2027-01-02 实测
- 7/7 步通过（192.4s）；8 次 deepseek-flash 调用（outline 2、chapter_write 3、consistency 1、bible_full_update 2）；tokens 输入 64,300 / 输出 39,275（缓存命中 25,088）；按高峰价估算约 ¥0.3926。真实交接卡/handoff 请求/full 全文请求/后台自检写回（6 条提示）/全量圣经固定格式解析（摘要 3 章；时间线 8、世界观 4、伏笔 5、人物 5）均通过；第二次全量更新摘要仍 3 章、相同键重复 0，时间线 8→10、世界观 4→6（模型生成新的不同条目）。
