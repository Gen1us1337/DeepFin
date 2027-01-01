# 知鱼 DeepFin v0.4.0 发布说明

发布日期：2027-01-01 · 版本号：0.4.0 · 主题：**口味分析增强：报告页原地编辑/删除 + 章节级结果可改/删 + 导入评分与说明进补充说明 + 全局口味按评分加权 + S1 结论反馈 / S2 章节忽略 / S3 档案版本备份回滚 / S4 多书对比与时间线 / S6 导出口味卡片 + S5 冷启动口味问卷**

> 本轮**不推 GitHub、不建 Release**（由 Chief 发布）；真实模型 API 调用 **0**（测试与 E2E 全部 mock / 本地夹具）；不改用户 `dist\data`；不打印密钥。

## 1. 实现摘要

### A. 报告页原地编辑与删除
- 「口味报告」tab 各卡片新增原地小编辑/删除按钮（不先进大弹窗）：总体画像（编辑）、文风/结构/内容条目（编辑标签、要点、出现次数与引文；删除确认）、雷点（每条可编辑/删除；**标签 chips 带 × 可直接删除对应雷点**）、偏好情节类型（新增卡片；可编辑/删除）、文风评分（改分/权重/依据/引文或删除）、视角/角色口吻（改/删）。
- 引文以「引文文本 | 出处」多行文本编辑（手动引文不校验原文）；保存只 `PUT` 发生变化的层完整数组，未改条目原样回传以保留引文；删除/空数组后该层显示合理空态；请求中禁用防重复；成功 toast + 局部刷新 +「已手动修改」；原「编辑档案」大弹窗保留可用。
- 复用 `PUT /api/v1/books/:id/profile`（未改字段不传；引文继承规则不变）。

### B. 章节级分析结果可手动改/删（2A）
- 新增 `PUT /api/v1/books/:id/chapters/:index/analysis`：白名单字段（summary、sceneType、plotPoints、characters、plotTypes、style、structure、cautions、quotes、anchor）校验；可清空数组/删单条；不能改 index/status/analyzedAt/model；记录不存在 404、非法 400、任务运行中 409；保存后 `manualEdited:true`、`manualEditedAt`（保留 `analyzedAt`）；已有总评 → `meta.analysis.profileStale=true`（不改 profile）。
- 章节分析 tab 展开详情新增「编辑本章分析」弹窗（逐字段表单；引文注明手动文本不校验原文）；保存刷新详情/列表 +「已手动修改」徽标；总评过期提示自然出现；总评以修改后的记录为准。

### C. 导入评分 + 我的说明 → 补充说明 + 全局权重（3A/4A/5A）
- 书籍 meta 新增 `userRating`（1–5 整数或 null）、`userNote`（≤1000 字）、`userMetaUpdatedAt`；`PATCH /books/:id` 支持并校验；`GET /books` 与详情返回。
- 导入某块：解析成功结果卡出现「给这本书打个分（1–5 星可点选，可跳过）」+「我的说明（可留空）」+「完成并保存」/「跳过」；保存 PATCH 并生成补充说明，跳过不写。
- 书页头部/侧栏之后可改：点星即改（可清除）、「编辑我的说明」弹窗；书库书卡显示星级（★★★★☆）与说明前 80 字。
- 补充说明合成（`src/taste/supplement.js`）：`【我的评分与说明（系统生成，随评分/说明自动更新）】` 块写入 `analysis.supplement`；原为空直接写；已手写内容保留；之后改评分/说明只同步旧系统块（记录 `autoSupplementText`，找不到旧块则追加新块，不覆盖手写）；都清空则移除系统块；含系统块超过 4000 字返回 400。
- 全局「我的口味」加权：每本书输入 `{title, book, rating, note, profileSummary, overall, …}`；`GLOBAL_SYSTEM` 新增评分加权规则（4–5 星权重更大 ≈1.5–2 倍、1–2 星主要作为雷点/反例来源、未评分中性 1.0、note 优先于模型推断）；`global.books` 记录 `rating/note`；`GET /taste/global` 的 analyzedBooks 带 `rating/note/overall/topPlotTypes/styleScores/importedAt`。

### D. 口味增强 S1–S4、S6
- **S1 结论级反馈**：`profile.feedback=[{target:'overall'|'style'|'structure'|'content'|'avoids'|'plot_type', label, verdict:'up'|'down', at}]`；报告每条要点/雷点/情节类型及总体画像旁「准 / 不准」按钮（可点/可取消/可改判，保存走 PUT profile）；**仅反馈不算手动编辑**（不改 manualEdited/不快照）；重新分析/总评时把「不准」旧结论作为校准提示注入提示词（`formatCalibrationFeedback` → user 末尾，不破坏 system 固定前缀），并保留反馈。
- **S2 章节可忽略**：`meta.analysis.ignoredChapters`；`PUT /books/:id/chapters/:index/ignored {ignored}`；被忽略章节：`chapterProgress` 记 skipped（不计 need/pending/done）、逐章分析跳过/拒绝、整本分析排除文本、总评 reduce 只取未忽略 done 章节、例句抽取不取忽略章节；关键词检索结果标 `ignored` 且前端默认不勾选/禁用分析；忽略/恢复后已有总评 → profileStale；章节分析 tab 行内「忽略/恢复」按钮 + 状态徽标/筛选「已忽略」。
- **S3 手动修改保护（版本备份/回滚）**：`data/books/<id>/profile-versions/` 快照（完整档案 + 摘要 + 原因 + 时间 + basedOn + manualEdited），保留最近 10 版；覆盖前自动快照：重新分析/总评前、手动编辑保存前、恢复前；接口 `GET /books/:id/profile/versions`、`GET .../versions/:vid`、`POST .../:vid/restore`（恢复前先备份当前）；报告 tab「历史版本」弹窗：列表（时间/原因/手动修改/基于章数/overall 摘要）、预览（总体画像 + 各层条目数与当前对比表）、内联二次确认恢复 → toast/刷新。
- **S4 多书对比 / 时间线**：`GET /api/v1/taste/compare?ids=a,b`（2–4 本，纯本地，不调用 LLM）；我的口味页「多书对比」区：勾选 2–4 本并排显示总体画像/评分/说明/字数/文风评分对比表/偏好情节类型/雷点，按集合交集/并集突出共同点与差异；「口味时间线」按 analyzedAt 排列已分析书（评分、总体画像、偏好类型/雷点标签）；≥2 本已分析书自动选前 2 本加载；窄屏表格横向滚动、E/F 主题。
- **S6 导出「我的口味卡片」**：我的口味页「导出口味卡片」：总体画像、喜欢的文风/偏好情节类型/内容偏好/雷点、来源书与评分（含我的说明）、来源书籍平均文风评分、生成日期、来源标注（问卷/书籍）；下载 `我的口味卡片.md` + 自包含可打印 HTML（内联样式、E 亮色 / F 暗色可选、@media print、适合另存为 PDF/图片）。

### E. S5 冷启动口味问卷（可替换框架 + 文心版题目已替换）
- 题目定义独立在 `src/taste/questionnaireQuestions.js`（`QUESTIONNAIRE` + 版本）；**已用 `research/notes/07-冷启动口味问卷设计.md` §5（文心 · 核心版 10 题）替换占位题**，版本 `wenxin-2027-01-01`：Q1 题材（多选≤3）、Q2 主角/关系（≤2）、Q3 情节爽点（≤3）、Q4 雷点（≤4）、Q5 叙述视角（单选）、Q6 文风质感（单选）、Q7 节奏（强制二选一）、Q8 情绪与结局（单选）、Q9 上瘾点（情境单选）、Q10 内容尺度（单选，可选）；全部可跳过、不预选。
- 前端通用渲染器 `public/js/questionnaire.js`：multi/single/scale/text、maxSelect、选项 hint 小字、草稿 localStorage（`deepfin.questionnaireDraft.v1`）、清空/跳过/提交、提交中与错误提示；不写死题目。
- 后端 `QuestionnaireService` + `GET/POST/DELETE /api/v1/taste/questionnaire`：校验答案 → 中文种子摘要 → `taste.global`（LLM）生成临时全局画像（`source:'questionnaire'`、`provisional:true`、`generatedAt`）；未配置模型/鉴权失败 → 本地模板兜底（`fallback:true`, `model:'local-template'`, warnings 提示）；存 `data/taste/questionnaire.json`；重做覆盖 current 并在 history 保留时间（最近 20 条）；清空 current 保留历史。
- 注入：无真实全局画像时 `globalTaste.injectionProfile()` 返回问卷临时画像（逐章/整本/总评提示词作为参考）；有真实画像时附加 `questionnaire_summary`（精简上下文下「问卷补充（仅供参考）」），03 重新归纳提示词附带问卷种子摘要；优先级：用户补充 > 书籍证据 > 问卷参考。
- UI：我的口味页顶部问卷卡（未做显示入口「做口味问卷」；已做显示「来自问卷的临时口味画像」+「建议导入书籍校准」+「重新做问卷」）+ 空态入口；提交后显示临时画像。

### F. 其他
- 版本升至 0.4.0（package.json / package-lock / 启动器程序集 0.4.0.0 / settings 版本兜底）；`buildReportMarkdown` 在报告 meta 有评分/说明时输出「我的评分与说明」。
- 文档：新增本说明；`docs/API.md §23`、`docs/ARCHITECTURE.md §27`、`docs/FRONTEND.md §18`、`docs/DEVELOPMENT.md §24`、`docs/MODELS.md §13`、`docs/DESKTOP.md §17`、README、CHANGELOG；`structure/` 新增 8 份 + 增补 20 份（共 162 份），`structures.md` 索引同步；一并提交文心研究 `research/notes/07-冷启动口味问卷设计.md` 与更新后的 `research/README.md`/`research/sources.md`。

## 2. 验证结果（2027-01-01 实际运行）

- **`npm test`：147/147 通过**（94.8s；旧 140 + 新增 `tests/v040-taste-enhance.test.mjs` 7 用例：评分说明同步、chapterProgress 忽略/校准提示词/章节编辑纯函数、问卷定义校验/版本上限 10、PATCH 评分说明 API、章节编辑+反馈+忽略+版本+例句过滤、对比/时间线/全局评分加权/rebuild、问卷兜底/模型/注入）。首次全量唯一失败为 update-check 夹具 URL 未同步（v0.4.0→v0.5.0），已修正并复跑通过。
- **浏览器 E2E `tests/ui/real-ui.mjs`：44/44 步通过**（233.4s；本轮保存 67 张截图；`docs/screenshots/` 共 **78 张** PNG）：新增 3 步覆盖导入评分弹窗、头部评分/说明、报告原地编辑（保留引文）、反馈、雷点 chips ×、删除条目、历史版本预览/内联确认恢复（恢复前自动备份）、章节编辑弹窗、忽略/恢复、多书对比/时间线、Markdown 与暗色自包含 HTML 导出内容校验、问卷 10 题选择提交与临时画像显示；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409 网络日志）；第一次运行因旧断言 `.dim-card` 数量为 4（现新增偏好情节类型卡共 5）超时，更新为 5 后通过，失败截图 `_fail.png` 已清理。
- **最终 exe desktop-smoke**（副本 `tests\.tmp\desktop-exe-v040\`，运行后清理；不写用户 `dist\data`）：**9/9 步通过，53.8s**（启动桌面窗口 31.9s）；验证打包/便携模式、仅 127.0.0.1:8787、圆角+自绘标题栏、页面无 JS/CSP 报错、桌面窗口内导入 TXT、单书页三 tab+关键词本地检索、设置页新布局、示例数据新建作品进创作台、画图工坊、关闭 exit 0 释放端口；5 张 `desktop-exe-*` 截图已更新为 v0.4.0；详见 `docs\DESKTOP.md §17`。
- **真实 API 调用**：0 次；未使用 `.env.local` 密钥，未写入用户 `dist\data`。
- **安全/数据**：未提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*；密钥值扫描见收尾核查；本地 git commit，不推 GitHub、不建 Release。

## 3. 数据与升级说明

- 从 v0.3.2 升级：替换 exe（或安装包覆盖）即可；旧数据目录向后兼容（旧书缺 `userRating/userNote/autoSupplementText/ignoredChapters/feedback` 时按默认值处理）。首次打开旧书不会自动改写档案；用户手动编辑/评分/忽略后才会写入新字段。
- 旧书没有历史版本：从升级后的首次总评/重新分析/手动编辑/恢复开始产生快照（最多 10 版）。
- `dist\data` 用户原数据未被本轮任何测试/构建写入。

## 4. 附件与 SHA256（v0.4.0 本地构建）

| 类型 | 文件名 | 字节数 | SHA256 |
|---|---|---|---|
| 便携版 | `DeepFin-0.4.0-portable.exe` | 80,539,918 | `19b39194d7362e5d059affcf36f52529a968514294eb4af57b2629dd62f0ed15` |
| NSIS 安装包 | `DeepFin-Setup-0.4.0.exe` | 87,937,505 | `3ecd2e621a669211549397bca98b05a8491d502f3b99e80ac96e6a808903573b` |
| 启动器 | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`，FileVersion 0.4.0.0） | 14,336 | `d6bca013ecdef545aedc9963ef43a4f72148b01ec73abba9f71657a2fe679b65` |

- 旧 0.3.2 exe/blockmap/临时文件已清理；保留 `dist\data` 与 `dist\.deepfin-runtime`。

## 5. 已知限制

- 评分加权/问卷/校准反馈只验证了提示词与数据结构（mock 上游），不验证真实模型输出质量；`rating/note` 变化不会自动触发全局重新归纳（下次分析完成或手动「重新归纳」时生效）。
- 问卷为单页 10 题（无分步/条件跳题/「其他」自由文本）；草稿只存当前浏览器 localStorage；本地模板兜底（未配置模型）只做直译式画像，质量有限；重做只在 history 保留最近 20 条摘要（不保留旧完整画像）。
- 历史版本保留最近 10 版；预览仅有总体画像 + 各层条目数对比，不做逐字 diff；快照/恢复失败时返回明确错误（分析/手动保存中的自动快照失败仅日志不阻塞）。
- 章节记录不支持整条删除（只能清空字段）；手动编辑引文不校验原文（界面已注明）；忽略章节在关键词检索中仍显示但默认不勾选/禁用分析，需到章节分析里恢复。
- 多书对比标签为精确字符串匹配（不做同义词合并），文风评分差异未按权重加权；对比需要 2–4 本已分析真实书。
- 导出的 HTML 卡片使用内联 CSS；导出由浏览器 Blob 下载（当前 E2E 通过拦截 Blob 校验内容与 toast，未校验下载文件落盘）；E 亮色 / F 暗色在 HTML 内固定配色，不跟随客户端主题。
- 三个 exe 仍未签名；NSIS 安装包未做自动化安装/卸载验证；桌面 smoke 为无 Key mock 自测；未重跑历史真实模型 smoke（本轮真实调用 0）。
- 报告卡片各层按钮在窄屏下自动换行，键盘可聚焦（button 元素 + title/aria-label）；未做专门的移动端手势测试。