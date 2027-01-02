# tests/projects-api.test.mjs

## 职责
里程碑 2 的 API 端到端测试（11 个用例，每个用 `startMockUpstream(createCreativeMockHandler())` + `startTestApp` 起真实 HTTP 服务，`fetch` 调用；全部本地 mock，不访问外网）：
1. 项目 API：校验（必填/模式/来源书/口味档案/权重/标签/字数…）、CRUD、列表搜索/过滤、详情统计、导出 TXT/MD（附件头/仅已写章节）、任务按 `projectId` 过滤、`project:<id>` SSE 频道、删除；
2. 大纲与章节：04 任务生成→未确认拦截（409 `OUTLINE_NOT_CONFIRMED`）→PUT 改标题/删章/加章/保留 id/非法编辑→确认→05 生成→手动保存（title/status/content/版本/同步大纲）→版本列表/读取/恢复→导出；提示词注入断言；
3. 08 编辑 + 对话式创作：续写（整章合并）/扩写（≥1200 字）/重写/润色；「根据大纲写下一章」「续写一段」「润色一下」「让周叙白更克制」「加一个雨夜反转」「扩写到 800 字」「改成第一人称」；问句/问候只回复不改正文；`action='custom'`；`continue` 空章转 generate；空章 rewrite 400；messages 追加/分页；未知字段 400；
4. 自检/圣经/人物/生图上传：一致性的 ok/suggest/needs/blocking 四模式与正文不变、章节保存；故事圣经自动更新/摘要/时间线去重/手动 PUT/人物保留 id；人物提取（新增沈青、更新林晚/周叙白、建议）；生图未配置 400 `IMAGE_MODEL_NOT_CONFIGURED`（清空 image key 验证）、尺寸 1024x1536 被拒→1024x1024、上游 500、提示词含外貌与补充、落盘/受控媒体/路径穿越 404；multipart PNG 上传、假 PNG/GIF/空文件 400、JSON 415、超限 413；
5. 人设与口吻：人设 CRUD/内置保护/404/400；设置校验；chat 口吻只包 reply 不改正文、草稿不变；报告口吻：书籍口味分析开/关结构化字段深比较一致、overall 被包装且保留 overallOriginal、personaReport 标记；全局「我的口味」开/关 summary 对比；删除人设后设置引用自动回退 default 且默认编辑口吻生效；
6. 全自动连写（完成/幂等）：先手写第 1 章→仅写 2/3 章→自动自检+圣经更新（3 章摘要 2 条自动+章节检查）→再次发起 nothingToDo、fromChapterId 无待写、非法 fromChapterId 404；关闭 `creation.autoStoryBible/autoConsistency` 时只写正文+本地摘要兜底；
7. 全自动连写（慢速 mock）：pause 在下一章前生效（阶段 paused、不开始新章、可重复 pause、活动期间 generate/PUT/chat 改写/outline/story-bible/PATCH/DELETE/提取 409 `AUTO_WRITE_IN_PROGRESS`、只读查询与纯回复可用）、resume 完成剩余、非活动状态 pause/resume/cancel 409 `AUTO_WRITE_NOT_ACTIVE`；cancel 中断当前请求→任务 completed+`result.cancelled=true`→重新发起只写剩余章节；
8. 错误路径：无 LLM 配置时 outline/generate 与 auto-write 400 `MODEL_NOT_CONFIGURED`、无任务创建；collab 未确认自动连写 409 `OUTLINE_NOT_CONFIRMED`；重新生成大纲替换章节并清理旧版本；
9. 更新检查 API：启动自动检查（User-Agent/Accept）、`force=0` 用缓存、`force=1` 刷新、同版本 hasUpdate:false、404→no_release、离线→offline、500→error、关闭 autoUpdateCheck→disabled（force 仍可刷新）、缓存文件落盘；
10. 同人续写：04/05 提示词包含原书《雾港来信（示例）》/模式「同人续写·改写」/用户要求；原创参照不注入原书；
11. API Token：启用后无 token 401、health 公开、query token 普通接口不放行、Bearer 放行、SSE `?token=` 放行、媒体 `?token=` 放行/无 token 401/非法文件名 404。

## 调用方式
```powershell
node --test --test-concurrency=1 tests/projects-api.test.mjs
npm.cmd test
```

## 依赖
`../tests/helpers.mjs`（`createCreativeMockHandler/startMockUpstream/startTestApp/modelEnv/waitForTask/waitUntil/readSse/sleep/SAMPLE_TXT`）、`node:fs/promises`、`node:path`。

## 数据流
`createCreativeMockHandler` 生成的 mock 上游（同时处理创作 04~09/圣经/对话/画图 与 口味 01~03 兜底）→ `modelEnv` 指向 mock → app；断言通过 HTTP 响应 + `state` 计数 + mock 请求记录。

## 示例 / 备注
文件头提供 `setup(preset, envExtra)`（创建 mock+app，`closeAll()` 清理）、`makeProject`、`makeOutline`、`prepare`、`newProject` 等夹具；慢速场景通过给 mock 上游包一层 handler 延迟「写手」提示词 220ms，以稳定验证 pause/cancel。

---

## 里程碑 5 增补
- 仅一处适配：mock 画图返回图由 1×1（68 字节）改为 `build/icon.png`（256×256，3421 字节）后，旧人物生图步骤的 `img.bytes === PNG_1X1.length` 改为 `img.bytes > PNG_1X1.length`（仍验证 media 路由与字节落盘）；其余 M2 用例不变。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 更新检查 User-Agent 正则更新为 `/^DeepFin\/0\.2\.0/`；其余生图/自检/圣经等断言保持不变（旧 imageModel 字段兼容通过迁移通道继续有效；新通道/任务测试见 tests/model-channels.test.mjs）。

---

## v0.2.0 阶段 2 增补
- 两处 '/books/:id/analyze' 调用加 'mode:'whole''（保留人设口吻开关等旧断言）；其余不变并通过。

## v0.2.1 增补
- 更新检查 User-Agent 正则更新为 `/^DeepFin\/0\.2\.1/`；`currentVersion` 断言（正常/404 两处）改为 `'0.2.1'`；其余断言不变。

## v0.3.0 增补
- 更新检查用例：User-Agent 断言 DeepFin/0.3.0；fake GitHub release 改为 v0.4.0（currentVersion 0.3.0 → hasUpdate true）；同版本模式仍 latest 0.1.0。
- 创作链用例随新提示词布局调整 mock 正则（见 tests/helpers.mjs）；08 编辑用例不改断言，依赖 mock 正确提取用户当前要求/待处理正文；全自动连写/大纲章节/同人续写等用例沿用并通过。

## v0.3.1 增补
- 更新检查用例 User-Agent 断言 DeepFin/0.3.1、currentVersion 0.3.1（fake release v0.4.0 仍 hasUpdate true；same 模式仍 0.1.0）；其余不变。

## v0.3.2 增补
- 更新检查用例 User-Agent 断言 DeepFin/0.3.2、currentVersion 0.3.2（fake release v0.4.0 仍 hasUpdate true）；其余不变。

---

## v0.4.0 增补
- 更新检查相关断言：User-Agent `DeepFin/0.4.0`、currentVersion `0.4.0`；fake release 最新版本改为 `v0.4.0 → v0.5.0`（tag/name/url/cached.latestVersion），以继续覆盖 hasUpdate=true 与「同版本」分支。


---

### v0.4.1
- User-Agent 断言 `DeepFin/0.4.1`、currentVersion `0.4.1`（fake release latest 仍为 `0.5.0`，hasUpdate=true）。



## v0.4.2 增补
- 更新检查断言 `currentVersion` 由 `0.4.1` 更新为 `0.4.2`（fake latest 0.5.0 不变）。


## v0.4.2 合并收尾增补
- 原「新建只有 1 章」用例 plannedChapters: 1 改为 2（新规则要求 ≥2）；其余断言不变。更完整的计划章数校验/旧数据兼容在 tests/planned-chapters.test.mjs（v0.4.2 合并收尾增补）。

## v0.5.0 增补
- 版本/UA 断言 0.5.0；更新检查 mock 最新版 v0.6.0（currentVersion 0.5.0 / latest 0.6.0 / hasUpdate true 等）。
- 人物形象图旧接口断言 `batch_size=1`（每次单张）。
- 新增「全自动连写 limit/after 校验与默认值；limit=1 写完本章暂停→继续开启新一批（计数清零）；limit 超剩余按剩余」与「after=cancel 达到 limit 优雅结束；跳过已有章不计数；一次性写完本章后暂停/取消/撤销；立即取消仍中断（stopReason=user-cancel）」；断言 state/result 字段 limit/after/batchWritten/writtenThisRun/limitReached/afterChapterAction/stopReason；旧 autowrite.json 兼容。

## v0.5.1 增补
- 更新检查相关断言 `currentVersion` 由 `0.5.0` 更新为 `0.5.1`（两处；fake latest 仍为 `0.6.0`，hasUpdate=true 与错误回退分支不变）；本轮未运行测试。

## v0.5.2 增补
- 更新检查相关断言：`currentVersion` 0.5.1→0.5.2（两处）；GitHub 请求 User-Agent 正则 `/^DeepFin\/0\.5\.2/`；fake latest 仍 0.6.0。本轮运行通过。

## v0.5.3 增补
- 版本/UA 断言更新：currentVersion=0.5.3、User-Agent 正则 `/^DeepFin\/0\.5\.3/`。
- 「全自动连写」用例改名并更新语义：任务完成后轮询 `/consistency-queue` 至空闲（lastResult 存在）→ `state.consistencyCalls===2`、`state.bibleUpdateCalls===0`；不再断言自动写 bible/summary（summary.chapterSummaries 为 0、bible 无 auto_write history）；章节 consistencyOk 仍 true。
- 关闭写后步骤用例：只关闭 `autoConsistency:false`（不再设 autoStoryBible），连写完成后等待 120ms，断言队列 lastResult=null、consistency/bible 调用未增、summary.chapterSummaries 为 0（无本地摘要兜底）、章节 consistencyOk 全 null；最后恢复 autoConsistency:true。
- 新增覆盖位于 `tests/v053-upgrade.test.mjs`（见该文档）。

