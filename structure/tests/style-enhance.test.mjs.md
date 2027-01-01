# tests/style-enhance.test.mjs

## 职责
v0.2.0 阶段 2 文笔增强 S3（场景例句）/ S4（套路词约束）/ S5（文风贴合度）/ S6（视角口吻）的单元与创作链路 E2E 测试（mock 上游：`createCreativeMockHandler`，其未识别提示词回退到内置 taste mock，逐章 / 逐章总评 / style.fit 计数在 `state.tasteState`）。

## 用例清单（4 个）
1. `S3 retrieveExamples`（单元，stub exampleSearch）：带 `sceneType` 时先请求同场景（`calls[0].sceneType==='对话'`），≥2 条即止不再通用检索；`sceneTypeMatched=2`、`sceneTypeApplied`；`formatExamplesForPrompt` 输出「（对话·…）」前缀；同场景仅 1 条时再请求通用（`calls[1].sceneType===undefined`）并按 id 去重补齐；无 sceneType 只请求一次；空查询不调用。
2. `S6 buildPovStylesContext`（单元，stub bookStore.getProfile）：章节目标含「周叙白」→ 只注入周叙白（含描述与例句），不注入林晚/第一人称；`userRequest` 含「第一人称」→ 注入 `叙述视角·第一人称`；都未提到 → `''`；仅 `profileIds:['global']` → `''`；空 profileIds → `''`。
3. `S5/S4` E2E：默认 `analysis.styleFit=false` 且 `taskModels['style.fit']` 存在；引用逐章分析后的真实感 mock 档案（`styleMetrics` 存在 → `baseline:'book'`）创建作品并生成章节（不调用 style.fit、`chapter.styleFit` 为空/null）；设置 `{styleFit:true, clicheWords:['瞳孔骤缩','嘴角勾起一抹','雾','旧钟']}`；`GET /cliches` 命中雾/旧钟 ≥2、不命中瞳孔骤缩；润色 → 自动评估 1 次：`styleFit {score>=0, localScore, llmScore:76, score===round((local+76)/2), reasons 1–3 条, baseline:'book', model, at, subScores.sentence}`；`style.fit` 提示词含 `【本书文风目标】`/`【本章正文】`/章节句；`GET` 章节带 `styleFit`；润色提示含 `【避免套路词 / AI 腔】` 与命中词+词表项；关闭 `styleFit` 后再润色不调用且 `chapter.styleFit` 为 null；手动 `POST /chapters/:cid/style-fit`（关闭时也可）调用 LLM 并写盘；`state.tasteState.styleFitFail=true` 时手动重评返回 200，`llmScore:null`、`llmError.code` 存在、`score===localScore`；无正文章节 400；未知字段 400。
4. `S3/S6` E2E：逐章分析的参考书例句库「对话」场景 ≥2 条；`/taste/examples/search?sceneType=对话` 结果全部为对话；引用该档案创建作品并生成（要求含「写林晚与周叙白在邮局的对话」）→ 提示词含「（对话·」「【视角 / 角色口吻参照」「角色口吻·林晚」口吻描述与逐字例句、`- 例句：`、`—— 第 1 章`；`meta.sceneType==='对话'`、`examplesSceneTypeMatched>=2`、`povStylesInjected=true`；只引用全局画像的项目（先 `/demo/seed`）不注入口吻（`povStylesInjected=false`、提示词无口吻块）；要求含「打斗」但例句库无打斗场景 → 回退通用（`examplesSceneTypeMatched=0`、`examplesUsed>=1`）。

## 调用方式
```powershell
node --test --test-concurrency=1 tests/style-enhance.test.mjs
```

## 依赖
`src/creation/context.js`（`retrieveExamples`、`formatExamplesForPrompt`、`buildPovStylesContext`）、`src/taste/styleMetrics.js`、`tests/helpers.mjs`（`SAMPLE_TXT`、`createCreativeMockHandler`、`startMockUpstream`、`startTestApp`、`waitForTask`）。辅助函数：`setup()`（creative mock + 临时 app）、`seedAnalyzedBook(ctx)`（导入 SAMPLE_TXT 并以默认逐章模式分析到自动总评，`updateGlobal:false`）、`newProject(ctx,{profileIds})`（创建项目 → 生成/确认大纲 → 返回 pid/cids）。

## 数据流 / 备注
- 创作服务 mock 中 `state.tasteState` 是内嵌 taste mock 的 state（chapterCalls / chapterReduceCalls / styleFitCalls / lastStyleFitPrompts / styleFitFail 等都在这里，而不是外层 `state`）。
- 参考书档案的 `povStyles` 与逐章 `sceneType` 来自 `createTasteMockHandler` 的 chapter / chapter-reduce 分支（林晚、第三人称限知；对话场景来自含引号的章节）。
- 作品创建必须至少一个 profileId（`profileIds: []` 会被 400 拒绝）；「无口吻档案」场景用 `/demo/seed` 后的 `profileIds:['global']`。
- 测试只访问本地 mock 上游并清理临时目录。

## v0.5.0 增补
- 例句格式断言由「（对话·」改为短标签「[对话]」（formatExamplesForPrompt 去鉴赏格式）；其余 S3/S6/S4/S5 断言未变。

