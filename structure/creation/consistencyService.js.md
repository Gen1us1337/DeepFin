# src/creation/consistencyService.js

## 职责
一致性自检（06）：正文 ↔ 故事圣经 ↔ 大纲三对照，按 A~F 六类报告问题（阻断/需改/建议 + 引文 + 依据 + 修法）；只报告不自动改正文；结果保存到 `chapter.consistency`（正文变更后由 ChapterService 清空）；返回 `ok` 为业务布尔（无阻断且无需改 → true，仅建议仍为 true）。

## 导出与签名
- `class ConsistencyService`
  - `constructor({store, llm, globalTaste, bookStore, logger?, now?})`。
  - `checkChapter(projectId, chapterId, {signal?}) -> {ok, issues, summary, counts:{blocking,needsFix,suggest}, checkedAt, model, chapterId, versionId}`：
    - 章节不存在 → 404 `CHAPTER_NOT_FOUND`；无正文 → 400 `VALIDATION_ERROR`（details.field='chapterId'）；`llm.ensureConfigured`。
    - 组装：正文（≤12000 字）、本章大纲简表、故事圣经紧凑文本（≤5200 字）、前情（buildRecap）、口味档案（buildTasteProfileText）→ `buildConsistencyMessages` → `chatJson(temperature 0.1, maxTokens 3200, timeoutMs 150000, retries 1, signal)` → `sanitizeConsistency`。
    - 写回：`store.mutateChapters` 设置该章 `consistency = result`（不修改正文与 updatedAt 语义上的正文版本；versionId 记录检测时的 currentVersionId）。

## 调用方式 / 参数 / 返回
路由 `POST /projects/:id/chapters/:cid/check`（HTTP 200，`data.ok` 为业务判断；HTTP 错误仅用于无正文/无章节/模型失败）；自动连写每章写完后按 `creation.autoConsistency` 自动调用（失败只记 warning，不中止任务）。

## 依赖
`../core/errors.js`、`./prompts.js`、`./validate.js`、`./context.js`、`../storage/projectStore.js`、`llm`、`globalTaste`、`bookStore`。

## 数据流
chapters.json 正文 → 06 提示词 → JSON → sanitize（quoteVerified 校验）→ chapter.consistency → chapters.json。

## 示例
```js
const r = await consistencyService.checkChapter(pid, cid);
if (!r.ok) console.log(r.issues.filter(i => i.severity !== '建议'));
```
测试：`tests/projects-api.test.mjs`（ok/suggest/needs/blocking 四模式、正文不变、空章 400、自动连写触发）。

## 里程碑 2 真实冒烟修复
- `chatJson` 传 `thinking: false`（关闭思考型模型的 reasoning）并保留 maxTokens 8192：避免 06 自检的 reasoning 耗尽预算导致 content 为空（曾真实复现 502；关闭后稳定返回 JSON、耗时大幅下降）。

---

## 里程碑 4 增补
- 自检提示词、字数统计、引文校验统一使用 `extractPlainText(chapter.content)`（去插图标记/图注）生成 `chapterPlain`，避免把 `![...](img:...)` 标记发给模型或作为引文证据；章节正文落盘内容不被修改。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `checkChapter(projectId, chapterId, {signal, override=null}) -> 原结果结构`：`ensureConfigured('consistency', override)`；`chatJson({messages, taskId:'consistency', override, temperature:0.1,maxTokens:8192,timeoutMs:180000,retries:1,signal})`（移除硬编码 thinking:false；默认由任务分配决定）。

## v0.5.3 增补（自检瘦身 + 后台结果版本守卫）
- `checkChapter` 记录 `versionAtStart = chapter.currentVersionId || null`。
- 从 `store.getOutline` 拍平章节，按 `chapter.index ± 1` 取前后章大纲要点（`chapterBriefText`），传给 `buildConsistencyMessages({ chapterText: chapterPlain 全文, chapterBrief, prevChapterBrief, nextChapterBrief, storyBible, recap, tasteProfile })`——不再放完整大纲、不再 slice(0,12000) 截断本章正文。
- 写回时在 `mutateChapters` 内比对 `(ch.currentVersionId||null) === versionAtStart`；不等（重写/手动编辑/回滚/删除）→ 不覆盖 `ch.consistency`，返回 `{...result, applied:false, stale:true}` 并 log warn；否则写回 `consistency=result` 返回 `{...result, applied:true, stale:false}`。
- 供 `ConsistencyQueue` 串行调用（background:true 仅透传，不改变行为）。

