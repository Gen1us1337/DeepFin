# tests/frontend-api.test.mjs

## 职责
里程碑 3 新增后端端点与任务取消的自动化测试（`node --test`，4 个用例，计入 `npm test`）：手动编辑单书档案 API、`applyManualProfileEdit` 纯函数、可取消分析任务、`TaskManager` 取消语义。

## 导出与签名
Node 测试文件（无导出；`import { test } from 'node:test'` + `assert/strict`）。使用 `tests/helpers.mjs`：`startTestApp`、`startMockUpstream`、`createTasteMockHandler`/`createCreativeMockHandler`、`modelEnv`、`waitForTask`、`waitUntil`、`SAMPLE_TXT`。

用例：
1. **手动编辑档案 API**（`PUT /api/v1/books/:id/profile`）：
   - 校验：空 patch / 未知字段 / 非法类型 / 超限（overall>300、条目 label/conclusion 超限、avoids>8 等）→ 400 `VALIDATION_ERROR`；无档案 → 404 `PROFILE_NOT_FOUND`。
   - 引文继承：仅改名/改结论且省略 quotes → 同名标签继承旧引文；新标签不继承；`quotes:[]` 清空；显式引文（≤3）覆盖。
   - 改 `overall` → `personaReport={applied:false,manualOverride:true,…}`、`overallOriginal` 保留、`manualEdited/manualEditedAt/manualEditCount` 更新；`avoids` 非法 `strength` 对新/旧类型回落规则。
   - 无变化提交 → `changes=[]` 且不写盘（`manualEditCount` 不变）。
   - 保存后 `report.md` 重建、`meta.analysis.overall/manualEditedAt/supplement` 同步；重新分析会覆盖手动修改。
2. **`applyManualProfileEdit` 纯函数**：personaReport 手动覆盖（含 `overallOriginal` 保留/旧 persona 信息）、雷点 `strength` 回落、字段校验（`details.field`）、保留 stats/analyzedAt 等元数据。
3. **分析任务取消**（真实 `POST /books/:id/analyze` + `POST /tasks/:id/cancel`，mock 上游 map 阶段阻塞）：
   - 取消后快速进入 `cancelled`；`GET /books/:id/analysis` 恢复（无档案 pending / 有档案 analyzed），`activeTaskId/lastError` 清空；无半成品档案/报告；再次取消幂等 `cancelled:false`；取消后迟到的上游结果不复活任务；可重新发起并完成。
   - `taste_rebuild` 取消：任务 `cancelled`、旧 `global.json` 保留、可重跑。
4. **`TaskManager` 取消**：非可取消类型（如 `auto_write`/其他）→ 400 `VALIDATION_ERROR`；取消后 runner 迟到的 `complete()` 不覆盖终态；终态幂等。

## 调用方式 / 参数 / 返回
`npm test` 自动发现并运行（`node --test --test-concurrency=1`），也可 `node --test tests/frontend-api.test.mjs`。全部使用临时数据目录与本机 mock 上游，无真实外网/费用。

## 依赖
`tests/helpers.mjs`、`src/app.js`、`src/taste/profileEditor.js`（通过路由/服务间接）、`src/core/tasks.js`、`src/core/errors.js`。不依赖 Electron/浏览器。

## 数据流
测试 → `startTestApp`（临时目录 + mock 上游）→ `api()` 发真实 HTTP 请求/读文件 → 断言响应与落盘内容（profile.json/report.md/meta.json/global.json）→ `close()` 清理。取消用例用长耗时 mock 工具处理器制造可取消窗口。

## 示例
```js
const res = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { overall: '新画像' } });
assert.equal(res.status, 200);
assert.deepEqual(res.body.data.changes, ['overall']);
```
```text
# npm test 中显示
✔ 手动编辑档案 API：校验 / 引文继承 / 标记 / 重建报告 / 重新分析覆盖
✔ applyManualProfileEdit：personaReport 手动覆盖与雷点 strength 回落
✔ 取消单书分析：快速返回、状态恢复、幂等、不复活、可重跑
✔ TaskManager 取消：不可取消类型 400、迟到 complete 不覆盖
```

## 限制 / 备注
- 依赖 mock 上游的延迟协调取消窗口，非真实 DeepSeek；真实取消的端到端耗时尚无专门真实冒烟（可在 UI 浏览器自测中用慢 mock 验证按钮/状态）。
- 不对 UI 做断言（UI 由 `tests/ui/real-ui.mjs` 覆盖）；不访问外网。

---

## v0.2.0 阶段 2 增补
- 'analyze(api, bookId, {updateGlobal=false, mode='whole'})' 辅助与取消用例中的直接 POST 均带 'mode:'whole''（取消整本分析语义不变：未完成任何分块时不写半成品、书籍回到 pending）。
- 逐章取消保留检查点/续跑/立即总评等新语义由 'tests/chapter-analysis-v2.test.mjs' 覆盖；手动编辑档案用例回归通过（新字段缺省不改动）。
