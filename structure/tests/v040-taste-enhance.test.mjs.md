# tests/v040-taste-enhance.test.mjs

## 职责
v0.4.0 口味分析增强的自动化测试（Node test runner；mock LLM 上游或直接读写 bookStore 夹具）。

## 覆盖范围（7 个测试）
1. **单元 C**：评分/说明系统块生成与同步（保留手写、只替换系统块、旧块找不到则追加、清空移除、超 4000 字 400、normalize 校验）。
2. **单元**：`chapterProgress` 忽略章节视作 skipped；`formatCalibrationFeedback`/提示词注入（校准在 user 末尾、system 前缀稳定）；`applyChapterAnalysisEdit` 白名单/清空/保留元数据。
3. **单元**：问卷定义校验、答案校验与种子摘要、`ProfileVersionStore` 保留最近 10 版/读取/不存在 404。
4. **API C**：`PATCH /books/:id` 评分/说明校验、写入 supplement 系统块、保留手写并只更新系统块、清空移除、列表返回。
5. **API + mock LLM (B/S1/S2/S3)**：章节分析 → 手动编辑接口（404/400/白名单/保留 analyzedAt）→ 总评使用修改后的记录 → 编辑后 profileStale；反馈保存不改 manualEdited → 重新总评提示含校准文本且保留反馈；版本自动备份/列表/预览/恢复/恢复前备份/404；忽略章节（列表状态/计数/拒绝分析/关键词 ignored/总评排除/stats/例句不含忽略章节/恢复后 stale）。
6. **API + mock LLM (S4/全局)**：直接写入 3 本已分析书 → `/taste/compare` 交集/差异/文风分差/时间线/参数校验；`/taste/global` analyzedBooks 带评分/说明/摘要；`buildGlobalMessages` 含评分加权规则与 rating/note；`POST /taste/rebuild` 上游提示词含评分说明且 global.books 记录评分。
7. **API S5 问卷（无模型 + 有模型）**：题目定义、非法答案 400、本地模板兜底、state/historyCount、`/taste/global` 附带问卷、`injectionProfile` 退回问卷临时画像、重做保留历史、清空；另一 app 配置 mock 模型后 mock 上游收到 `taste.global` 问卷提示词，profile.source=questionnaire、provisional=true。

## 运行
`npm test`（`node --test --test-concurrency=1`）自动包含；单文件 `node --test tests/v040-taste-enhance.test.mjs`。

## 依赖
`tests/helpers.mjs`（startTestApp/startMockUpstream/createTasteMockHandler/modelEnv/waitForTask/SAMPLE_TXT）、`src/taste/{supplement,chapterEditor,profileVersions,questionnaireQuestions,prompts,analyzer}.js`。

## 限制 / 备注
- S6 导出口味卡片是纯前端（`taste.js` + Blob），由浏览器 E2E `tests/ui/real-ui.mjs` 的 v0.4.0 步骤校验 Markdown/暗色 HTML 内容；真实 LLM 调用为 0（全部 mock 或本地夹具）。
- 全局评分加权只验证提示词与数据结构，不验证模型输出质量。

---

## v0.4.1 增补
- 用例数 7 → **8**：新增「v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限」——导入 `public/js/questionnaire.js`，验证 `normalizeAnswers`（去重/非法丢弃/maxSelect 截断/exclusive 独占/text 截断/single/scale/未知题）、`collectAnswers`（空答案省略）、`validateAnswers`（required）、`applyQuestionnaireChange`（multi 上限回退提示、exclusive、single）、`applyQuestionnaireInput`（text 截断）、`questionnaireItemsHtml`、草稿函数在无 localStorage 环境静默降级。

