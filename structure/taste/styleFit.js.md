# src/taste/styleFit.js

## 职责
S5「文风贴合度自评」核心：本地硬指标对比（本章 S1 指标 vs 本书文风目标）+ 可选 LLM 评审（`style.fit` 任务，简短 JSON）。输出只写 `chapter.styleFit`，不改正文、不建新版本、不影响一致性自检；开关 `analysis.styleFit` 默认关闭，关闭时无 UI/自动调用，但手动评估仍可用。

## 导出与签名
- `export const STYLE_FIT_SYSTEM` — LLM 评审 System（含「文风审校」标记，供 mock 识别）；要求只评估文风、输出 `{score:0-100, subScores:[{dimension,score,comment}], reasons:[1~3 条]}`。
- `export function buildStyleFitMessages({ projectTitle, chapterTitle, chapterText, targetText, metricsDigest }) -> messages` — user 包含 `【本书文风目标】`、可选的 `metricsDigest`、`【本章正文】`（正文截断前 5000 字，目标摘要 ≤1200 字）；结尾「请评审本章正文与本书文风目标的贴合度，输出 JSON。」。
- `export function sanitizeStyleFitLlm(raw) -> { score, reasons[], subScores[] } | null` — score 取整并夹在 0–100（非有限数返回 null）；reasons 取非空字符串 ≤3 条（每条 ≤140 字）；subScores 取有效项 ≤8（dimension ≤30、score 0–100 整数、comment ≤80）。
- `export function localStyleFit(metrics, target = null) -> { score, baseline, subScores, reasons[] }`
  - 5 项：`sentence` 句长均值、`dialogue` 对话占比、`paragraph` 段落均长、`simile` 比喻密度（次/千字）、`rhythm` 长短句节奏（句长标准差）；`target` 为 `null` 时用内置 `DEFAULT_TARGET`（句长 20、σ11、对话 0.18、段落 80、比喻 2.2/千字）。
  - 每项 `tol = max(下限, 目标值×比例)`，`score = round(100 × max(0, 1 − |cur−tgt| / (tol×2.5)))` 夹在 0–100；总分 = 5 项均值。`subScores[key] = {label, score, current, target, deviation}`。
  - `reasons`：偏差超过 tol 的项（最多 3 条，如「句长 31 字，高于目标 20 字」）；无超差则「各项硬指标均接近本书文风目标」。
  - `baseline`：传入 target → `'book'`，否则 `'default'`。
- `export async function resolveStyleTarget({ project, chapter, chapters, bookStore }) -> { target, baseline, targetText }`
  - 依次尝试：作品 `project.profileIds`（排除 `global`）引用书的 `profile.styleMetrics`（`baseline:'book'`；同时把 overall + styleScores + style 摘要作为 `targetText`）→ 若旧档案只有文字没有 S1 指标，返回 `{target:null, baseline:'default', targetText:文字}` → 本作品其他有正文章节的 `aggregateStyleMetrics`（`baseline:'chapters'`）→ `{target:null, baseline:'default', targetText:''}`。
- `export async function evaluateStyleFit({ llm, bookStore, project, chapter, chapters, override=null, now, useLlm=true }) -> styleFit`
  - 计算本章 `computeStyleMetrics(extractPlainText(chapter.content))` → `resolveStyleTarget` → `localStyleFit`。
  - `useLlm && llm && 正文非空` 时调用 `llm.chatJson({ messages, taskId:'style.fit', override, temperature:0.2, maxTokens:700, timeoutMs:60000, retries:0 })`，`sanitizeStyleFitLlm(res.data)`；异常只记录 `llmError {code,message}`（不抛出）。
  - 返回 `{ score, localScore, llmScore|null, reasons[], subScores, llmSubScores?, baseline, at, model, llmError? }`；`score = llmRes ? round((local+llm)/2) : local`。
  - 注意：`baseline` 返回的是本地对比所用目标来源（`resolveStyleTarget().baseline`），即使 LLM 评审可用也为 `'book'|'chapters'|'default'`。

## 调用方式
```js
import { evaluateStyleFit } from '../taste/styleFit.js';
const fit = await evaluateStyleFit({ llm, bookStore, project, chapter, chapters: allChapters, override: null });
await store.mutateChapters(project.id, (list) => { const ch = list.find(c => c.id === chapter.id); if (ch) ch.styleFit = fit; });
```

## 依赖
`./styleMetrics.js`（`computeStyleMetrics`、`aggregateStyleMetrics`）、`../creation/contentMarkdown.js`（`extractPlainText`）；注入的 `llm`、`bookStore`、`projectStore` 数据由调用方提供。被 `creation/chapterService.js`（`_evaluateAndStoreStyleFit` / `generate` 自动评估 / `evaluateStyleFitForChapter` 手动重评）使用；`tests/style-enhance.test.mjs` 覆盖。

## 数据流
`chapter.content`（纯文本）→ S1 指标；`project.profileIds` → 引用书 `profile.styleMetrics`（或本作品其他章节汇总 / 默认目标）→ `localStyleFit` →（开关开启或手动）`style.fit` LLM 评审 → 合并分数 → `chapter.styleFit`（`projects/<id>/chapters.json`）→ 创作台章节视图 `stylefit-panel` 与 `POST /projects/:id/chapters/:cid/style-fit` 返回；不改版本/正文。

## 示例
```js
const local = localStyleFit({ sentenceLength:{mean:20,std:11}, dialogueRatio:0.18, paragraphLength:{mean:80}, simile:{perK:2.2} }, { sentenceLength:{mean:20,std:11}, dialogueRatio:0.18, paragraphLength:{mean:80}, simile:{perK:2.2} });
// local.score === 100, local.baseline === 'book'
```

## 限制 / 备注
- LLM 评审失败（未配置/能力不匹配/超时/返回非 JSON）不报错，返回本地评分并带 `llmError`；`score` 退化为 `localScore`。
- 自动评估发生在 `chapterService.generate()` 提交新版本之后，同一请求内完成（长耗时由 LLM 决定）；失败不影响正文提交与返回（`styleFitError` 字段）。
- 权重/自定义目标：当前本地对比使用固定 5 项等权；S2 `styleScores` 的权重只用于报告展示与提示词，不参与 S5 计算。
- 引用档案没有 `styleMetrics` 时用默认硬指标目标 + 档案文字做 LLM 评审依据（`baseline:'default'`，`targetText` 非空）；都没有时 `targetText=''`。
- 手动评估无开关限制，永远做本地对比；是否调用 LLM 取决于 LLM 是否可用（配置/能力错误会被捕获为 `llmError`）。
