# src/taste/questionnaire.js

## 职责
S5 冷启动口味问卷服务（v0.4.0 E）：读写 `data/taste/questionnaire.json`，提交答案后通过 `taste.global` 任务生成临时全局画像（`source:'questionnaire'`、`provisional:true`）；未配置模型时用本地模板兜底；重做覆盖 current 并在 history 保留时间线。

## 文件结构
`{schemaVersion:1, updatedAt, current:{at, answers, summary, profile, model, fallback}|null, history:[{at, model, fallback, summary}|{at, cleared:true, summary:''}]}`。

## 导出与签名
- `localQuestionnaireProfile(def, answers, summary) -> profile`：纯本地模板（按 `mapsTo` 聚合选项 → summary/style_prefs/plot_type_prefs/content_prefs/avoids，confidence 低、books 0）。
- `class QuestionnaireService`（`constructor({filePath, lock, settings, llm, now, logger})`）：
  - `init()`（幂等；损坏文件备份 `.corrupt-<ts>` 并重建）；`_persist()`。
  - `getState() -> {questionnaire:{id,version,title,intro}, questions, answers, summary, profile, updatedAt, model, fallback, historyCount, history(最近10条摘要)}`。
  - `provisionalProfile() -> profile|null`；`injectionProfile() -> {summary, style_prefs, plot_type_prefs, content_prefs, avoids, diversity_note, provisional:true, source:'questionnaire', generatedAt}|null`；`seedSummary() -> string`。
  - `submit({answers, override, onProgress}) -> {state, profile, summary, model, fallback, warnings}`：
    1) 校验定义与答案 → 种子摘要；
    2) 锁 `taste:questionnaire` 内 `llm.ensureConfigured('taste.global', override)` → `buildQuestionnaireMessages` → `llm.chatJson({taskId:'taste.global', maxTokens:4000, timeoutMs:180000, retries:1})` → `sanitizeGlobalProfile({bookCount:0})`；
    3) `MODEL_NOT_CONFIGURED` / `MODEL_AUTH_FAILED` → `localQuestionnaireProfile` 兜底（fallback:true, model:'local-template', warnings 明确提示）；其它错误上抛；
    4) 输出强制 `source:'questionnaire', provisional:true, questionnaireVersion, generatedAt, fallback, warnings`；`history` 追加并截断最近 20 条；覆盖 `current` 并持久化。
  - `clear() -> state`：清空 current，history 追加 `{cleared:true}`。

## 调用方式 / 接口
`GET /api/v1/taste/questionnaire` → `getState()`；`POST /api/v1/taste/questionnaire` body `{answers, override?}` → `submit`；`DELETE /api/v1/taste/questionnaire` → `clear`。`GET /api/v1/taste/global` 附带 `questionnaire` 状态。`GlobalTasteService` 通过构造注入的 `questionnaire` 在 `injectionProfile()`（无真实全局画像时退回问卷临时画像；有真实画像时附 `questionnaire_summary`）与 `update()`（`buildGlobalMessages({questionnaire: seedSummary})`）中使用。

## 依赖
`core/atomic.js`、`core/errors.js`、`./prompts.js`（`buildQuestionnaireMessages` / `GLOBAL_SCHEMA_HINT`）、`./validate.js`（`sanitizeGlobalProfile`）、`./questionnaireQuestions.js`。

## 数据流 / 示例
```js
const q = new QuestionnaireService({ filePath: 'data/taste/questionnaire.json', lock, settings, llm, now });
await q.init();
const r = await q.submit({ answers: { q_style: ['restrained'] } });
// r.profile.source === 'questionnaire' && r.profile.provisional === true
```

## 限制 / 备注
- 提交是同步请求（最长受 LLM 超时 180s 约束，不建立后台任务）；重做覆盖 current，仅保留最近 20 条 history（时间/模型/摘要，不含旧完整画像）。
- 问卷临时画像只在没有真实全局画像时作为注入画像；有真实全局画像时仅作「问卷参考」文本注入。
