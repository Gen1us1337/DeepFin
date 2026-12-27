# tests/ui/real-ui.mjs

## 职责
正式前端的真实浏览器端到端自测（`npm run smoke:ui`；不进默认 `npm test`）：启动**真实后端**（临时数据目录 + 本机 mock LLM/Embedding/Image 上游；更新检查用 `fetchImpl` 拦截 `https://updates.example.test/*` 返回可控的 Release/404）→ 无头 Edge（CDP）走通全部页面交互 → 亮/暗两主题 1440×900 截图写入 `docs/screenshots/` → 结果 JSON 写入 `tests/smoke/last-ui-result.json`（gitignored）。不花真实 API 费用。

## 导出与签名
CLI 脚本（无导出）。关键常/变量：`SAMPLE_FILE = tests/smoke/sample-book.txt`、`SHOT_DIR = docs/screenshots/`、`RESULT_FILE = tests/smoke/last-ui-result.json`；`slowAnalyze`/`slowGlobal` 开关与 `timing` 延迟（1.1s / 0.7s）用于观察进度与取消；`updateMode ∈ update|404|offline|same`；`ghCalls` 记录。辅助：`step(name, fn)` 记录步骤耗时/摘要/错误；`click(sel)`、`fill(sel, value)`（原生 setter + input/change 事件）、`textOf(sel)`、`exists(sel)`、`waitPage(selector)`、`waitModalReady/Gone()`、`go(hash, readySel)`、`setTheme(t)`、`shot(name)`、`modalLoaded()`。`finally` 写结果并在失败时留 `docs/screenshots/_fail.png`；清理浏览器/后端/mock 进程。

## 调用方式 / 参数 / 返回
`node tests/ui/real-ui.mjs`（或 `npm.cmd run smoke:ui`）。无参数；退出码 0=全部通过、1=失败。耗时约 50s（视机器）。前置：`tests/helpers.mjs`、`tests/ui/cdp.mjs`、本机 Edge；`docs/screenshots/` 自动创建。结果 JSON：`{ranAt,durationMs,ok,fatal,passed,failed,steps[],screenshots[],pages{jsErrors,consoleErrors,cspViolations},counts{…mock 计数},note}`。

## 验证步骤（22 步 · 最近一次全通过）
1. 首屏：空书库、侧栏 5 项导航/「本地运行 · 数据仅存本机」、默认亮色、JS/CSP 错误 0。
2. 导入弹窗：真实上传 `sample-book.txt`（CDP `DOM.setFileInputFiles`）→ 解析成功面板 → 书库书卡（待分析）与侧栏同步。
3. 导入弹窗：PDF 提示需插件 → 「前往插件市场」→ `#/plugins` 占位说明与 PDF/DOCX 占位条目可见。
4. 单书：开始分析 → 进度卡（含取消按钮）→ 取消 → 「分析已取消」结果卡、无报告、后端状态回 pending → 重新分析完成 → 总体画像/四维卡/例句/CTA；展开原文证据并核对章节出处。
5. 章节试读：展开首章懒加载正文（≤900 字完整、>900 字截断提示）。
6. 补充说明：弹窗保存 → 侧栏展示 + 后端 `analysis.supplement` 更新。
7. 手动编辑档案：编辑总体画像 → 保存 → 「已手动修改」标记 + 后端 `manualEdited` 与未编辑层保留。
8. 「按这个口味开始写 →」：新建作品弹窗预选本书口味。
9. 我的口味：全局画像/来源书/偏好情节/参考例句（等待检索完成）。
10. 我的口味：保存全局补充 → 重新归纳（进度卡）→ 完成并刷新 `generatedAt`。
11. 新建作品：空标题校验 → 填必填项、选 `global` + 本书档案、权重 1.5、同人模式+来源书、全自动、2000 字、计划 5 章、视角/尺度 → 校验后端字段 → 进入 `#/work/<id>` 占位页（「作品已创建」）+ `light-work-created.png`。
12. 我的作品：列表/筛选（同人/原创）；API 另建一部作品后进入详情 → 删除确认（先取消，再确认）→ 回列表且后端 404。
13. 设置页：加载六分区；3 个密钥密码框为空且显示「已配置（掩码）」。
14. 设置页：保存（不传 Key → 保持）；文本/画图/Embedding 三组「测试连接」成功；拉取模型列表并点击回填。
15. 设置页：人设新增弹窗实时气泡预览 → 保存；开启报告口吻并选人设（后端校验）；删除人设（确认）→ 口吻自动回退 `default` 且保持开启；关闭报告口吻。
16. 设置页：更新检查——开关开/关保存；`force=1` 下有新版本（说明+外链+安全 URL）、404「暂无发布版本」、再次有新版本。
17. 设置页：外观亮→暗→亮 + localStorage。
18. 设置页：API Token 生成（32 hex、存入 localStorage、公开设置不回显）、启用后本界面继续可用/无令牌 401/Bearer 200、停用、重置（旧令牌 401、新令牌 200，页面同步）、再停用。
19. 插件市场：安装示例插件 → 已启用 + 侧栏同步；禁用 → 启用 → 卸载（确认）→ 再次 API 安装 + 派发 `plugins:changed` 供截图。
20. 截图：亮/暗 × 6 页（library/report/taste/works/settings/plugins）+ 新建作品弹窗 + `dark-work-placeholder.png`（共 16 张；截图前等 toast 消失避免遮挡）。
21. 路由/主题：`/?theme=dark#/book/<id>` 全页加载（深色 + 手动编辑档案保留）→ 刷新保留 hash；Esc 关闭弹窗；恢复亮色。
22. 运行期 JS 异常 0 / CSP 违规 0 / console.error 0。

## 依赖
`tests/helpers.mjs`（`startTestApp`、`startMockUpstream`、`createCreativeMockHandler`、`modelEnv`、`sleep`、`ROOT`）、`tests/ui/cdp.mjs`（`launchHeadless`、`findBrowserExe`、`waitFor`）、本机 Edge（msedge.exe）、`tests/smoke/sample-book.txt`；产物目录 `docs/screenshots/`、`tests/.tmp/`、`tests/smoke/`。不依赖 Electron/npm 安装的运行时依赖（UI 自测可在未安装 Electron 时运行）。

## 数据流
Node 启动 mock 上游（chat/embeddings/models/images 的本地实现 + 状态计数；全局/分块 handler 可加延迟）→ `startTestApp({env: modelEnv+更新地址, fetchImpl})` 起真实后端（随机端口 + 临时 dataDir）→ Edge 无头访问 `http://127.0.0.1:<port>/#/…` → 脚本用 CDP 操作 DOM/文件输入 → 后端真实处理并落盘、mock 上游被真实适配器调用 → 页面通过 SSE/轮询/刷新展示 → 断言页面文本 + 用 `api()`（测试进程直连后端）核对落盘/接口状态 → 截图 → 结果 JSON。

## 示例
```text
$ node tests/ui/real-ui.mjs
知鱼 DeepFin · 正式前端浏览器端到端自测（无头 Edge + 本机 mock 上游）
  ✔ 首屏加载：空书库、侧栏导航/主题/本地声明、无 JS 报错（…ms）— 侧栏 5 项导航、空状态与按钮齐全；JS/CSP 错误 0
  …
结果：通过（22 步通过，0 失败；耗时 50.0s；截图 16 张）
```

## 限制 / 备注
- 自测中更新检查的「有新版本/404」由 Node 侧 `fetchImpl` 模拟，非真实 GitHub 请求；模型上游全部为本机 mock（不花真钱、不验证真实模型效果——真实模型链路见 `tests/smoke/real-api.mjs` 与 `real-creative.mjs`）。
- 截图使用空/示例测试数据（`sample-book`、测试作品等），不含真实用户数据与密钥（掩码为 mock 值）。
- 只跑无头 Edge（Chromium）；未在 Firefox/Safari 测试。
- 依赖具体 DOM 选择器与动作名（`data-*-action`）；重构前端时需同步维护本脚本与 `structure` 文档。
- `counts` 字段包含 mock 状态（含少量提示词片段/正文样例，仅写本地 gitignored 结果文件，不提交）。
- 结果文件与 `_fail.png` 已 gitignore；正式截图 `docs/screenshots/{light,dark}-*.png` 入库。
