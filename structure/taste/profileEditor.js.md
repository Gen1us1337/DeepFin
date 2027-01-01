# src/taste/profileEditor.js

## 职责
单书口味档案的手动编辑（纯函数 + 存储服务）：校验并应用用户对 `overall`、四维要点（文风/结构/内容/雷点）、情节类型画像、补充说明的修改；保留未提交字段与统计/分析元数据；处理引文继承规则、口吻报告失效与手动修改标记；保存时重写 `profile.json`、重建 `report.md` 并同步书籍 `meta.analysis`。

## 导出与签名
- `applyManualProfileEdit(profile, patch, {nowIso} = {}) -> { profile, changes: string[] }`：
  - 纯函数（不写盘）；`patch` 必须是普通对象且至少含一个允许字段，未知字段/危险 key（`__proto__` 等）/空 patch/非法类型/超限 → 抛 `AppError(VALIDATION_ERROR)`，`details.field` 指明字段路径。
  - 允许字段：
    - `overall`：字符串，trim 后 1~300 必填；
    - `style` / `structure` / `content`：数组 ≤12 项；每项 `{label, conclusion, quotes?, ...}`：`label` trim 后 1~60 必填、`conclusion` trim 后 1~400 必填；
    - `avoids`：数组 ≤8 项；`{type, conclusion, strength:'强'|'弱', evidence?(≤300), quotes?}`：`type` 1~60 必填、`conclusion` 1~400 必填；非法 `strength` 时新类型回落「弱」，已存在类型沿用旧值（同 `type` 查找）；`evidence` 可选；
    - `plot_type_profiles`：数组 ≤16 项；`{type, how_it_is_written}`：`type` 1~60、`how_it_is_written` 1~500 必填；
    - `userSupplement`：字符串 ≤4000（可为空；更新 `user_supplement_applied`）。
  - `quotes` 语义：`undefined` → 按**同名标签**继承旧引文（`style` 按 `dimension`、`structure` 按 `aspect`、`content` 按 `aspect`、`avoids` 按 `type`），新标签不继承（不按索引误继承）；`[]` → 清空；显式数组 ≤3 条 `{text≤400, source≤80}`，非空；手动引文不校验是否为原文子串。
  - 保留 `stats/analyzedAt/model/degraded/warnings/overallOriginal/plot_type_profiles` 等未涉及字段；`frequency` 保留或默认 1。
  - 修改 `overall` 时：`personaReport = {applied:false, manualOverride:true, personaId(旧), personaName(旧)}`；保留 `overallOriginal`。
  - 标记：`manualEdited:true`、`manualEditedAt = nowIso`、`manualEditCount = (旧||0)+1`（仅当有实际变化）。
  - 无实际变化（深比较）→ 返回 `{profile, changes: []}` 且不更新 `manualEdited*`。
- `saveManualBookProfile({bookStore, bookId, patch, now} = {}) -> { profile, changes, meta }`：
  - 读取当前档案（`bookStore.readProfile(bookId)` 或等价方法）；无档案 → 404 `PROFILE_NOT_FOUND`。
  - 调 `applyManualProfileEdit`；`changes` 为空 → 返回 `{profile: current, changes: [], meta}` 不写盘。
  - 否则 `bookStore.writeProfile(bookId, next)`；`buildReportMarkdown(next, metaForReport)` 重建 `report.md`；更新 `meta.analysis.overall`（取新 overall）、`meta.analysis.manualEditedAt`、`meta.analysis.supplement`（同步 userSupplement）并写回；返回 `{profile: next, changes, meta}`。
  - `nowIso` 默认当前时间 ISO；测试可注入固定时间。

## 调用方式 / 参数 / 返回
主要被 `src/api/routes.js` 的 `PUT /api/v1/books/:id/profile` 调用（body ≤128KB）：
```js
const result = await saveManualBookProfile({ bookStore: services.bookStore, bookId, patch: req.body, now: nowFn });
sendOk(res, { profile: result.profile, changes: result.changes, summary: summarize(result.changes) });
```
也可单独使用纯函数做单元测试/离线迁移。错误：`VALIDATION_ERROR`（400，`details.field`）、`PROFILE_NOT_FOUND`（404）。

## 依赖
`src/core/errors.js`（`AppError`、`ErrorCodes`）、`src/taste/report.js`（`buildReportMarkdown`）、`src/taste/validate.js` 的常量/规范化（如复用）；`bookStore` 由调用方注入（不直接 new）。被 `routes.js`、`tests/frontend-api.test.mjs` 使用。

## 数据流
UI 编辑弹窗 → `PUT /books/:id/profile` → 校验 patch → 读旧 profile → 合并/继承引文/标记手动修改/失效口吻报告 → 写 `profile.json` → 重建 `report.md` → 更新 `meta.json.analysis` → 返回 `{profile, changes, summary}` → 前端刷新报告与「已手动修改」标记。重新分析会整体覆盖（前端有提示）。

## 示例
```js
const { profile, changes } = applyManualProfileEdit(oldProfile, {
  overall: '偏爱冷色意象与克制告别。',
  style: [{ label: '句法', conclusion: '短句多，收束干净。', quotes: [{ text: '雾从港口漫上来的时候……', source: '第1章' }] }],
}, { nowIso: '2026-12-27T00:00:00.000Z' });
// changes: ['overall','style']; profile.manualEdited === true; profile.personaReport.manualOverride === true
```
```js
await saveManualBookProfile({ bookStore, bookId, patch: { overall: '新的一句话' } });
// → { profile, changes: ['overall'], meta }；无变化时 changes=[] 且不写盘
```

## 限制 / 备注
- 手动编辑不做「引文必须在原文中」的校验（与自动分析不同，用户可自行填写引文/来源）；显式引文仍限制条数与长度。
- 改 `overall` 会使口吻包装报告失效（`manualOverride`），原文保留在 `overallOriginal`（若之前存在）；未改 overall 时保留原 `personaReport` 状态。
- `plot_type_profiles` 不参与引文继承；`avoids` 同名类型沿用旧 `strength`（旧类型非法值同样回落规则）。
- 无 archive/历史版本（重新分析或再次手动编辑直接覆盖）；`manualEditCount` 累计。
- 测试：`tests/frontend-api.test.mjs`（字段校验、引文按标签继承、`[]` 清空、`personaReport` 手动覆盖、雷点 strength 回落、无变化不写盘、重建报告/meta 同步、重新分析覆盖手动修改）。

---

## v0.2.0 阶段 2 增补（编辑 S2 文风打分 / S6 视角口吻）
- 'applyManualProfileEdit' 允许字段新增 'styleScores'、'povStyles'。
- 'styleScores'：数组 ≤12；每项 '{dimension(必填 ≤60), score(数字 0–10，四舍五入 1 位), weight(0.2–3，缺省/空取旧值或 1), evidence(≤160，缺省取旧值), quotes}'；同名维度重复 → 400；'quotes' 省略时按同维度继承旧引文（'sanitizeQuotes(item.quotes, old?.quotes, …)'，最多 3 条）；变化记入 'changes {section:'styleScores'}'。
- 'povStyles'：数组 ≤8；每项 '{name(必填 ≤40), type:'pov'|'character'(默认 character), description(必填 ≤400), examples}'；'examples' 省略时按「同名同类型」继承旧例句（最多 3 条，可为空数组）；重复 name+type → 400；变化记入 'changes {section:'povStyles'}'。
- 其余字段/未知字段校验与旧行为一致；'saveManualBookProfile' 保存后重建 'report.md'（包含新报告区块），'meta.analysis.overall' 同步不变。
- 测试：'tests/style-enhance.test.mjs' 经由浏览器 E2E 验证分值 9.5 保存与引文继承；'tests/frontend-api.test.mjs' 既有编辑用例保持通过（未提供新字段时不改动现有 styleScores/povStyles）。

---

## v0.4.0 增补（反馈字段 / 版本快照）
- `applyManualProfileEdit` 允许字段新增 `feedback`：数组 ≤100，条目 `{target:'overall'|'style'|'structure'|'content'|'avoids'|'plot_type', label(≤80 非空), verdict:'up'|'down', at?}`，按 `target+label` 去重（后者覆盖），非法 400；变化记入 changes（section:'feedback'）。
- 仅提交 `feedback`（patch 只有 feedback）时：**不算手动编辑**——不修改 `manualEdited/manualEditedAt/manualEditCount`；`saveManualBookProfile` 也不做快照、不增加版本。
- `saveManualBookProfile({bookStore, bookId, patch, now, versionStore})` 新增可选 `versionStore`：有实际改动且非仅反馈时，保存前先 `snapshot(bookId, {reason:'手动修改前', profile: current, meta})`（失败不阻塞保存）。
- 反馈随重新分析/总评由 analyzer 保留；删除/清空 `feedback` 可提交空数组。
- 测试：`tests/v040-taste-enhance.test.mjs`。

