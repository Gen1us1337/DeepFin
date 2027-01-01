# tests/planned-chapters.test.mjs

## 职责
v0.4.2 新规则测试（4 个用例）：计划章数（`plannedChapters`）必须是大于 1 的整数且不设上限；旧数据（1 或 >100）读取/更新其它字段兼容；`sanitizeOutline` 与 `PUT /projects/:id/outline` 不再写死 20 卷 / 100 章截断，按作品计划章数动态放宽。

## 用例
1. `plannedChapters` 校验与读写：0/1/-3/2.5/2.0001/'12'/''/null/true/[]/{} → 400（field=plannedChapters，消息含「计划章数必须是大于 1 的整数」）；缺省默认 12；2/12/250/100000 → 201 且详情/列表回读一致；PATCH 1、2.5 → 400；PATCH 300 → 200 且回读 300。
2. 旧数据兼容：直接把项目 `project.json` 的 `plannedChapters` 改为 1 → GET 详情/列表 200；PATCH 其它字段（title/chapterLength）200 且保留 1；PATCH `plannedChapters:1` → 400；PATCH 2 → 200。
3. `sanitizeOutline`：120 章/25 卷样本默认不截断（25 卷、chapterCount 120、末章标题去「第 N 章」前缀）；传 `maxChapters:50,maxVolumes:10` 截到 50 章且 ≤10 卷；`maxVolumes:3` 截到 3 卷。
4. `PUT outline`：计划 250 章的作品手工 PUT 25 卷/120 章 → 200，GET outline 25 卷/120 章，GET chapters total 120；260 卷 → 400「最多 250 卷」；计划 12 章的作品 101 卷 → 400「最多 100 卷」。

## 调用方式
`npm test`（或 `node --test tests/planned-chapters.test.mjs`）；使用 `tests/helpers.mjs` 的 `startTestApp/startMockUpstream/createCreativeMockHandler/modelEnv/waitForTask`（mock LLM，零真实费用）。

## 依赖
`node:test`、`node:assert/strict`、`fs/promises`、`path`、`tests/helpers.mjs`、`src/creation/validate.js` 的 `sanitizeOutline`。

## 限制 / 备注
不测试超大（>1000 章）大纲编辑器的浏览器渲染性能；`workModal.js` 前端校验由 `tests/ui/real-ui.mjs` 的新建作品步骤断言（min=2、无 max、标签文案、填 1 报错）。
