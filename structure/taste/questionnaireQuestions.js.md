# src/taste/questionnaireQuestions.js

## 职责
S5 冷启动口味问卷的可替换数据定义 + 答案校验 + 中文种子摘要（v0.4.0 E）。**正式题目（文心版）到达后只替换本文件的 `QUESTIONNAIRE` 与 `QUESTIONNAIRE_VERSION`，无需改渲染/校验/API/服务。**

## 数据字段
`QUESTIONNAIRE = {id, version, title, intro, questions:[{id, type:'single'|'multi'|'scale'|'text', section?, title, hint?, required?, options?:[{id,label,value?}], maxSelect?, min?, max?, maxLength?, mapsTo?:'style_prefs'|'plot_type_prefs'|'content_prefs'|'avoids'}]}`。当前已替换为文心版核心 10 题（来源 `research/notes/07-冷启动口味问卷设计.md` §5：q1_genre / q2_relation / q3_tropes / q4_avoids / q5_pov / q6_style / q7_pace / q8_tone / q9_hook / q10_maturity；multi maxSelect 3/2/3/4，single 单选含 q7 强制二选一；全部可选跳过，版本 `wenxin-2027-01-01`）。选项含 `hint`（界面说明）；「其他」按普通选项记录（不收集自由文本）。

## 导出与签名
- `QUESTIONNAIRE_VERSION`、`QUESTIONNAIRE_ID`、`getQuestionnaire() -> 深拷贝定义`。
- `validateQuestionnaireDefinition(def) -> true`：id 唯一合法、type 枚举、options 非空且 id 唯一、multi maxSelect 正整数，否则抛普通 Error（供单测/启动自检）。
- `validateQuestionnaireAnswers(def, rawAnswers) -> cleanAnswers`：未知题目 400；未答且 required → 400；multi 选项白名单 + 去重 + ≤maxSelect；single 白名单；scale 整数 min–max；text trim ≤maxLength；空答案省略。
- `summarizeQuestionnaireAnswers(def, answers) -> string`：生成「冷启动口味问卷 · 种子摘要」中文多行文本，按 `mapsTo` 分组（文风偏好/情节类型偏好/内容偏好/雷点），附版本与「书籍为主、问卷补充、用户补充优先」说明。

## 依赖
仅 `../core/errors.js`。被 `questionnaire.js` 与前端通过 API 使用。

## 替换步骤
1) 把文心版题目整理为上述字段写入 `QUESTIONNAIRE.questions`；2) 更新 `QUESTIONNAIRE_VERSION`（如 `wenxin-v1`）；3) 若新增题型，在 `validateQuestionnaireAnswers` 与 `public/js/questionnaire.js` 的渲染分支补充；4) 更新 `tests/v040-taste-enhance.test.mjs` 中占位题断言（只依赖字段不依赖具体题面）并跑测试。

## 限制 / 备注
- 不支持条件跳题/分页逻辑（一页渲染；`type` 保持 `single/multi/scale/text` 通用；如题目需要复杂逻辑再扩展）。
- 选项值 `value` 用于摘要与本地模板画像；缺省用 `label`。

## v0.4.0 最终题目替换记录
- 2027-01-01：文心调研笔记 `research/notes/07-冷启动口味问卷设计.md` 到位后，占位 3 题已替换为核心版 10 题；渲染器（`public/js/questionnaire.js`）增加选项 `hint` 小字显示；后端校验/摘要/服务/API/测试无需改逻辑（测试只依赖字段结构）。E2E 通过 API 获取题目并逐题选择第一个选项提交。
