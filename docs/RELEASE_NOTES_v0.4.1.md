# 知鱼 DeepFin v0.4.1 发布说明

发布日期：2027-01-01 · 版本号：0.4.1 · 主题：**把「冷启动口味问卷」放进「导入参考书」弹窗，随「完成并保存」一并保存**

> 用户预期：口味问卷加在导入参考书界面中一并保存（不是在侧栏/我的口味页另开入口）。本版本按此定案实现；**不改侧栏导航、不改「我的口味」页现有入口与问卷弹窗行为**（此前 W28 侧栏/页面入口方案作废未实施）。不推 GitHub、不建 Release（由 Chief 负责）；真实模型 API 调用 0（测试/E2E 全部 mock）；不改用户 `dist\data`；不打印密钥。

## 1. 实现摘要

### 1.1 复用层（`public/js/questionnaire.js`）
- 把问卷渲染/归一化/收集/校验/交互同步/草稿抽成可复用导出（导入弹窗与我的口味页弹窗共用同一套，不复制两份）：
  - `questionnaireItemsHtml(questions, answers, {startIndex})`：题目 HTML（`section.q-item[data-q-item]`、`[data-q-opt]`、`[data-q-scale]`、`[data-q-text]`、`[data-q-count]`；选项 `hint` 小字；`exclusive` 互斥项禁用逻辑）。
  - `normalizeAnswers(questions, rawAnswers)`：过滤未知题/无效选项；multi 去重、按选项顺序排序、截断 `maxSelect`、`exclusive` 独占；single/scale/text 校验与截断；空答案省略。
  - `collectAnswers(questions, answers)`：按题目顺序收集已作答 payload（空答案省略）。
  - `validateAnswers(questions, answers)`：通用必答校验（`required` 为真且未答 → `{id,message}`；文心 10 题全部可选，仍保留通用能力）。
  - `applyQuestionnaireInput` / `applyQuestionnaireChange` / `syncQuestionnaireDom`：range/text 输入、选项勾选（超 `maxSelect` 回退并给提示、`exclusive` 清空其它、按选项顺序）、DOM 选中/禁用/计数同步。
  - `loadQuestionnaireDraft / saveQuestionnaireDraft / clearQuestionnaireDraft`：沿用既有 localStorage 键 `deepfin.questionnaireDraft.v1`；无 `localStorage` 环境静默降级。
- `openQuestionnaireModal` 改为调用上述导出，行为与 v0.4.0 一致（我的口味页现有入口不变）。后端接口与题目数据（文心核心 10 题，`wenxin-2027-01-01`）无改动。

### 1.2 导入参考书弹窗内嵌问卷（`public/js/importModal.js`）
- **位置**：idle（选文件）状态在 dropzone 下方；done（导入成功）状态在评分/说明 `.import-rating` 之后、操作按钮之前；两个状态渲染同一个 `qSectionHtml()`，共享同一 `state.q`；`needPlugin` 状态不显示问卷区。
- **默认折叠**：一行标题「口味问卷（选填）」+ 说明（10 题约 2 分钟，可跳过；会随「完成并保存」一起保存，用来生成临时口味画像）+ 按钮 `data-import-action="q-toggle"`（未答过「填写口味问卷」；已有已保存答案「修改问卷答案」；展开后「收起问卷」）。展开后原地渲染 10 题（`.import-q-panel` / `.import-q-body`；弹窗 body 自身滚动，无嵌套滚动弹窗），并 `scrollIntoView` 到问卷区；可收起；已保存答案预填并标「已填写，可修改」。
- **加载**：打开弹窗时并行 `GET /api/v1/taste/questionnaire`（失败不阻塞导入：问卷区显示错误 + 「重试」）。成功时保存 `normalizeAnswers(answers)` 为 `saved`，初始答案 = 已保存答案（非空）否则本地草稿；`touched` = 无已保存答案且草稿非空。加载/重试只刷新 `[data-import-q-slot]`（不重绘 dropzone，避免打断文件选择）。
- **重绘不丢答案**：答案存 `state.q.answers`；`setResultBook` 保留同一 `state.q`；点星 / 切换状态 / 导入成功触发 `paint()` 后按 state 重新渲染，答案与展开状态保留。
- **保存语义（done 状态 `save-rating`，按钮文案仍「完成并保存」）**：
  1) 先 `validateAnswers`（必答缺失 → 展开问卷、提示并滚动定位、不提交）；
  2) `collected = collectAnswers(...)`；`dirty = q.loaded && !q.error && q.touched && JSON.stringify(collected) !== JSON.stringify(q.saved)`（没碰问卷/改回原样 → 不发问卷请求）；
  3) 并行发起：`PATCH /books/:id {userRating, userNote}`；`dirty` 时：答案非空 → `POST /api/v1/taste/questionnaire {answers: collected}`；原本已保存答案被全部清空 → `DELETE /api/v1/taste/questionnaire`；未改动问卷 → 不发；
  4) 保存中按钮禁用 + spinner：问卷提交时显示「正在生成临时口味画像…」（服务端最长约 180s，用户可见在忙），仅评分/说明时「保存中…」；问卷区显示 `[data-import-q-status]`（清空时「正在清空口味问卷…」）；防重复点击；
  5) 部分失败：保留弹窗、显示错误（`state.error`），写回已成功一侧的本地状态（PATCH 成功 → result/rating/note；问卷成功 → `q.answers/q.saved/q.touched=false` 并清草稿）→ 重试只重发失败的一侧（避免重复调用模型）；
  6) 全部成功：`emit('books:changed')` + `emit('taste:changed', {questionnaire, fallback})`、关闭弹窗、toast：保存了问卷 → 「已保存评分、说明和口味问卷」（服务端 fallback 时追加「（未配置模型，已用本地模板生成临时画像）」）；否则「已保存评分与说明」。问卷保存成功时清草稿。
- **跳过/再次导入**：「跳过」（`finish`）与关闭不写评分/说明/问卷；「再次导入」（`again`）重置 `state`（含新 `q`，`touched=false`）并重新 `loadQuestionnaire()`（按服务端已保存答案/草稿预填）；关闭再打开以服务端已保存答案预填。
- **样式（`public/styles.app.css` v0.4.1 段）**：题目条目选择器扩展为 `.modal-questionnaire .q-item, .import-q-body .q-item`；新增 `.import-q`、`.import-q-head/.import-q-title`、`.import-q-panel`、`.import-q-msg/.import-q-status`，≤640px 折叠头纵排；全部使用 E/F 主题变量，CSP 合规（无内联样式/脚本），避免在 modal 内套第二层滚动条。

### 1.3 版本与文档
- 版本 0.4.1：package.json / package-lock.json、启动器程序集/文件版本 0.4.1.0、settings 关于页兜底 0.4.1。
- 文档：新增本说明；`docs/FRONTEND.md §19`、`docs/DEVELOPMENT.md §25`、`docs/DESKTOP.md §18`、README、CHANGELOG；`structure/public/js/importModal.js.md`、`structure/public/js/questionnaire.js.md`、`structure/public/styles.app.css.md`、`structure/tests/v040-taste-enhance.test.mjs.md`、`structure/tests/ui/real-ui.mjs.md`、`structure/tests/api.test.mjs.md`、`structure/tests/projects-api.test.mjs.md`、`structure/root/package.json.md`、`structure/scripts/build-launcher.mjs.md`、`structure/public/js/pages/settings.js.md` 与 `structures.md`（共 162 份，无新增/删除文件）。

## 2. 验证结果（2027-01-01 实际运行）

- **`npm test`：148/148 通过**（100.8s；新增「v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限」用例，`tests/v040-taste-enhance.test.mjs` 7→8 用例；旧 140 回归全过）。首次全量 147/148 为新用例期望值笔误（text maxLength=5 应截断为 `12345`），修正后全通过。
- **浏览器 E2E `tests/ui/real-ui.mjs`：45/45 步通过**（305.7s；本轮记录 74 次截图（72 个浏览器 PNG 文件）；`docs/screenshots/` 共 **83 张** PNG = 72 浏览器 + 5 最终 exe + 6 开发 Electron）。新增步骤「v0.4.1 导入弹窗内嵌口味问卷」：清空问卷 → 打开导入弹窗断言折叠态文案与「填写口味问卷」→ 亮/暗折叠截图 → 展开 10 题（亮/暗截图）→ 答 Q1/Q2/Q3/Q5（断言 localStorage 草稿）→ 上传 TXT 进入 done（问卷展开/答案保留）→ 点 4 星触发 paint 后答案仍保留 → 填说明 → 「完成并保存」→ toast「已保存评分、说明和口味问卷」→ 断言书 `userRating/userNote`/补充说明系统块、`GET /taste/questionnaire` answers 一致且 `profile/summary` 存在（mock 模型 `fallback=false`，`historyCount` 递增）、草稿清除 → 我的口味显示临时画像并重拍亮/暗 `taste-questionnaire` → 再次打开导入弹窗显示「修改问卷答案」+「已填写，可修改」且 Q1/Q5 已预填 → 取消关闭。JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）。
- **最终 exe `desktop-smoke`**（副本 `tests\.tmp\desktop-exe-v041\`，运行后清理；不写用户 `dist\data`）：**9/9 步通过，60.9s**（启动桌面窗口 37.6s）；打包/便携模式、仅 127.0.0.1:8787、圆角+自绘标题栏、页面无 JS/CSP 报错、桌面窗口内导入 TXT、单书页三 tab+关键词本地检索、设置页新布局、示例数据新建作品进创作台、画图工坊、关闭 exit 0 释放端口；5 张 `desktop-exe-*` 截图已更新为 v0.4.1；详见 `docs\DESKTOP.md §18`；原 `dist\data` 未被本轮写入（books mtime 16:06，早于本轮开始 16:13）。
- **真实模型调用：0**（E2E/单测均 mock 或本地夹具；未配置模型时服务端本地模板兜底已有 v0.4.0 API 测试覆盖）。
- **安全/数据**：未提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；密钥值扫描见收尾核查；本地 git commit，不推 GitHub、不建 Release。

## 3. 数据与升级说明

- 从 v0.4.0 升级：替换 exe（或安装包覆盖）即可；后端接口、数据格式、问卷题目/答案结构无变化，旧数据完全兼容。已有问卷答案在新版导入弹窗中默认预填（标「已填写，可修改」）；未改动问卷时点击「完成并保存」不会重复调用问卷模型。
- 用户 `dist\data` 未被本轮任何测试/构建写入。

## 4. 附件与 SHA256（v0.4.1 本地构建）

| 类型 | 文件名 | 字节数 | SHA256 |
|---|---|---|---|
| 便携版 | `DeepFin-0.4.1-portable.exe` | 80,539,892 | `a43b2e7a1d506a75d0b70c5a3d7ed6daa69a6148bcc324b536daf172ff41efba` |
| NSIS 安装包 | `DeepFin-Setup-0.4.1.exe` | 87,941,741 | `56f3f7276bb83c6b3b04cd3f4a9940eca75c5fc746ac97e24a93de9d85335c93` |
| 启动器 | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`，FileVersion 0.4.1.0） | 14,336 | `9aed44a23681f95cee856f02c5f91f81f3ac3fd214d01565320d53b30304f4ec` |

- 旧 0.4.0 exe/blockmap 与临时 nsis.7z 已清理；保留 `dist\data` 与 `dist\.deepfin-runtime`。

## 5. 已知限制

- 问卷区嵌在导入弹窗 body 内随 body 滚动（不嵌套独立滚动弹窗）；展开 10 题后弹窗较长，需滚动查看下方按钮（展开时已自动滚动到问卷区）。窄屏（≤640px）折叠头纵排。
- 答案草稿沿用 localStorage 键 `deepfin.questionnaireDraft.v1`（与我的口味页问卷弹窗共用）；服务端已保存答案优先于草稿预填；保存问卷成功后清除草稿（我的口味页弹窗提交成功也会清除）。
- 问卷区加载失败时只显示错误+重试，不阻塞导入；此时「完成并保存」只保存评分/说明（不提交问卷）。
- 问卷请求为同步 `POST /taste/questionnaire`（服务端最长约 180s，按钮显示「正在生成临时口味画像…」）；未配置模型时服务端本地模板兜底，此时 Toast 追加提示。若问卷与评分/说明并行保存时一侧失败，另一侧已成功状态会保留，重试只重发失败侧（避免重复模型调用）。
- 「跳过」/关闭不保存任何内容（评分/说明/问卷）；原已保存的问卷答案被用户全部清空并点击「完成并保存」时才会 DELETE 问卷（我的口味页临时画像随之清除，历史保留）。
- 未提交「其他」选项自由文本（按普通选项记录）；问卷仍为单页/10 题（文心核心版）。
- 三个 exe 仍未签名；NSIS 安装包未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测；本轮真实模型调用 0。