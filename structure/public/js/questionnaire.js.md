# public/js/questionnaire.js

## 职责
冷启动口味问卷的通用前端渲染器（v0.4.0 S5）：按后端返回的题目定义渲染一页表单（multi/single/scale/text），支持最多选择数、跳过、清空、草稿 localStorage、提交回调；不写死题目。

## 导出与签名
- `openQuestionnaireModal({questions, initialAnswers?, title?, intro?, onSubmit?}) -> Promise<{submitted:boolean, answers?:object}>`：
  - 草稿键 `localStorage 'deepfin.questionnaireDraft.v1'`（打开时若 `initialAnswers` 有值则优先已保存答案，否则回退草稿；输入/勾选即保存草稿；成功提交或清空时清除草稿）。
  - multi：`maxSelect` 上限（达到上限后未选项禁用；客户端再兜底提示）；single：radio；scale：range + output；text：textarea（`maxLength`）。
  - 按钮：`清空答案` / `跳过`（关闭并 resolve `submitted:false`，保留草稿）/ `提交并生成临时画像`（校验必答 → `await onSubmit(collect())`；成功后清草稿关闭；失败在弹窗内显示错误并恢复可点）。
  - 弹窗 DOM 类名 `.modal-questionnaire`、题目 `[data-q-item="<id>"]`、选项 `[data-q-opt="<id>"]`、动作 `[data-q-action="skip|reset|submit"]`。

## 调用方式
`public/js/pages/taste.js` 的 `openQuestionnaire()`：读取 `view.questionnaire`（或 GET `/taste/questionnaire`）→ `openQuestionnaireModal({questions, initialAnswers, onSubmit: async (answers) => { await api.post('/taste/questionnaire', { answers }); await loadView(false); } })`。

## 依赖 / 数据流
`ui.js`（openModal/closeModal/icon/esc/toast/errorText）。数据流：后端题目定义 → 渲染 → 答案草稿 → 提交 POST → 服务生成临时画像 → 父页面重新加载显示「来自问卷的临时口味画像」。

## 替换题目时的注意
- 只依赖 `id/type/title/hint/options/maxSelect/min/max/maxLength/required/section`；新增题型时在此文件补一个分支即可；当前文心版 10 题使用 multi 与 single（选项可带 hint 小字；"其他"按普通选项记录）。

## 限制 / 备注
- 单页显示全部题目（无分步/条件跳题）；草稿存浏览器 localStorage（换浏览器/清除缓存丢失）。
- 缩放题（scale）默认值会显示但不自动写入答案，需用户拖动后才记录（占位题未使用 scale）。

---

## v0.4.1 增补（可复用导出，供导入弹窗内嵌问卷复用）
- 新增导出（纯函数/可复用，不依赖弹窗实例）：
  - `loadQuestionnaireDraft() / saveQuestionnaireDraft(answers) / clearQuestionnaireDraft()`：localStorage 键 `deepfin.questionnaireDraft.v1`（{at, answers}）。
  - `normalizeAnswers(questions, rawAnswers) -> answers`：过滤未知题目/无效选项；multi 去重、按选项顺序排序、截断到 maxSelect、exclusive 互斥项独占；single 校验选项；scale 校验 min–max 整数；text 截断 maxLength；空答案省略。
  - `collectAnswers(questions, answers) -> payload`：按题目顺序收集已作答题目（multi 非空数组；single/scale/text 非空值；空省略）。
  - `validateAnswers(questions, answers) -> [{id,message}]`：只对 `required` 为真的题校验缺失（文心 10 题全部可选，通用校验保留）。
  - `questionnaireItemsHtml(questions, answers, {startIndex}) -> string`：题目 HTML（`section.q-item[data-q-item]`、`[data-q-opt]`、`[data-q-scale]`、`[data-q-text]`、计数 `[data-q-count]`；选项 hint 小字；exclusive 选项在已选互斥项/达上限时禁用）。
  - `syncQuestionnaireDom(root, questions, answers)`：按当前 answers 同步选中态 `.q-option.on`、多选禁用态/计数（不重建节点）。
  - `applyQuestionnaireInput(ev, questions, answers) -> boolean`：处理 `[data-q-scale]` 与 `[data-q-text]`，更新 answers 与滑块 output。
  - `applyQuestionnaireChange(ev, questions, answers) -> {changed, message?}`：处理 `[data-q-opt]` 的 multi（maxSelect 回退并给 message、exclusive 清空其它、按选项顺序排序）与 single；返回是否改动。
- `openQuestionnaireModal` 改为使用上述导出（行为与 v0.4.0 一致：同一弹窗、跳过/清空/提交/草稿/必答校验、提交成功清草稿）；我的口味页的调用不变。导入参考书弹窗内嵌问卷（`public/js/importModal.js`）复用同一套渲染/交互/校验，不复制逻辑。
