# 知鱼 DeepFin v0.3.1 发布说明

发布日期：2027-01-01 · 版本号：0.3.1 · 主题：**参考书库书籍 + 我的作品删除入口补齐与统一确认流程**

> 本轮只在本地提交，**未推送 GitHub、未创建 Release**（由 Chief 统筹发布）。发布时 GitHub 会把启动器附件名规范化为 `DeepFin.exe`（本地构建文件名是 `知鱼 DeepFin.exe`）。

## 1. 修复 / 改动内容

### 1.1 参考书库书籍删除（用户反馈“书卡只有去分析没有删除入口”）
- `#/library` 每张书卡右上新增始终可见的「删除」按钮（trash SVG + “删除”文字 + `title`/`aria-label="删除《书名》"`；不是 hover 才出现，键盘可聚焦，危险色 hover/focus，不抢主操作「去分析 →」）。按钮为卡片链接的兄弟节点，不再嵌套在 `<a>` 内。
- 点击弹出确认框「删除这本书？」：正文含书名 + 明确提示将同时删除原文件备份与章节正文、`chapters/` 独立章节 txt 与索引、口味档案、章节分析记录/检查点、口味例句与向量、分析会话；红字强调「删除后不可恢复」；确认按钮「删除书籍」/取消「取消」。
- 确认后调用既有 `DELETE /api/v1/books/:id`；请求期间所有同名删除按钮禁用（`disabled/aria-busy`）防重复；成功 toast「已删除《书名》」，并刷新书库卡片、统计条（藏书/已分析/章节/字数）、筛选计数与侧栏「我的参考书」；404 刷新列表；失败中文提示。
- 分析进行中返回 409 `ANALYSIS_IN_PROGRESS` → 提示「这本书正在分析中，请先取消分析再删除。」（不删除任何文件）。
- 侧栏「我的参考书」每项新增低调小删除图标（trash，带 title/aria-label；不触发导航），确认/删除/刷新逻辑与书卡一致；若删除的是当前打开的书，成功后会回到书库列表。

### 1.2 我的作品删除
- `#/works` 每张作品卡底部新增「删除」按钮；确认框「删除这部作品？」含作品名 + 明确提示将删除该作品的章节正文与历史版本、大纲、故事圣经、人物图鉴、图片库与已插入图片、对话记录与全自动连写状态等整个作品目录，红字「删除后不可恢复；参考书库不受影响」；确认「删除作品」/取消。
- 调用既有 `DELETE /api/v1/projects/:id`；请求期间按钮禁用；成功 toast「已删除作品《书名》」，刷新作品列表、筛选计数与侧栏「作品目录」；404 刷新列表。
- 运行中任务 409：`AUTO_WRITE_IN_PROGRESS` → 提示先暂停/取消全自动连写；`PROJECT_BUSY` → 提示有正在运行的任务（如大纲生成），请等待完成或取消后再删除。
- 侧栏「作品目录」每项新增小删除图标（确认/删除/刷新同作品卡；删除当前打开的作品成功后回作品列表）。
- 创作台（`#/work/:id`）原有顶部「删除作品」按钮保留，但删除逻辑改走同一 `deleteFlow.js`：确认标题/级联范围/「不可恢复」提示、请求禁用、409 提示、成功 toast 与作品卡/侧栏完全一致；成功后停止轮询并回到作品列表。

### 1.3 后端级联清理与明确错误（未新增接口）
- 书删除：`BookStore.delete` 整目录删除 `data/books/<id>/`（`source.*`、`chapters.json`、`chapters/` 独立 txt 与 index、`profile.json`、`chapter-analyses.json`、`analysis-session.json`、`styleMetrics.json`、`extractions.json` 等），随后 `examplesStore.removeForBook(id)` 移除该书的口味例句及其内嵌向量。
- 作品删除：`ProjectStore.deleteProject` 整目录删除 `data/projects/<id>/`（`project.json`、大纲、故事圣经、章节/版本、`images/`、对话与连写状态等）。
- 两个删除方法在 `removePath` 抛错或删除后目录仍存在时返回 500 `INTERNAL_ERROR` 明确中文错误（「删除书籍/作品目录失败：文件可能被占用或权限不足…」/「目录仍有残留文件…」），不再静默成功或只返回通用 500。
- `DELETE /api/v1/books/:id` 若书目录已删但例句库清理失败，返回 500 明确提示（书籍目录已删除，但清理口味例句库中的本书例句失败；请检查数据文件权限后重试）。
- 既有无活动任务校验保留：409 时不会删除任何文件；404 书/作品不存在。

### 1.4 测试 / 兼容
- 新增 `tests/delete-flow.test.mjs` 2 个用例覆盖上述级联/例句向量清理/404/运行中 409 与取消/任务完成后删除。
- E2E 新增「删除入口（v0.3.1）」步骤与 4 张确认框截图；`tests/ui/cdp.mjs` `setFileInput` 对弹窗异步重绘导致的 nodeId 失效短暂重试（修复偶发“Could not find node with given id”）。
- 无新增数据格式/接口；`chapter-analyses.json`、设置、会话等与 v0.3.0 兼容；版本升至 0.3.1（package/lock、启动器 0.3.1.0、settings 兜底）。

## 2. 附件与 SHA256（v0.3.1 本地构建）

| 附件 | 本地文件名 | 大小（字节） | SHA256 |
| --- | --- | ---: | --- |
| 便携版 | `DeepFin-0.3.1-portable.exe` | 80,498,340 | `d150bd30a5aa28b21048b60363af6fdb7b1a14aca6398c798a22bb2cac606cb4` |
| NSIS 安装包 | `DeepFin-Setup-0.3.1.exe` | 87,890,205 | `79533e0cd90510e22a4e601000d1319fe60ebb6ce1c570118abae5a28d4667f0` |
| 启动器 | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`，FileVersion 0.3.1.0） | 14,336 | `f66dea1cd1219d7c79d1106a53d9b17ae44aec1884391172eae2687ddf18013b` |

- 三个 exe 均未做代码签名；旧 0.3.0 exe 已从 `dist/` 清理；便携版数据在 exe 同目录 `data\`，安装版默认 `%APPDATA%\DeepFin\data`；升级不会清理数据。

## 3. 安装与升级
- 推荐下载启动器（GitHub 附件名 `DeepFin.exe`，本地 `知鱼 DeepFin.exe`）与便携版放在同一目录后双击启动器；或下载安装包。旧内核（Windows Server 2019 等）由启动器自动加兼容参数。
- 从 v0.3.0 / v0.2.x 升级：保留 `data\` 目录替换 exe 即可；本版本不改变数据格式，仅新增删除入口与后端错误明确化。

## 4. 验证摘要（2027-01-01 实际运行）
- `npm test`：**137/137 通过**（67.5s；旧 135 + 新增 delete-flow 2 用例）。
- 浏览器 E2E `tests/ui/real-ui.mjs`：**40/40 步通过，164.2s，50 张浏览器截图**（docs/screenshots 共 61 张 = 50 浏览器 + 5 最终 exe + 6 开发 Electron）；新增 `{light,dark}-delete-confirm-{book,work}.png` 4 张删除确认框截图，亮/暗书库与作品页截图刷新；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内为测试主动触发的 401/409 网络日志，按既有 401 过滤机制放行）；新步骤覆盖书卡取消/确认删除、侧栏书删除、书名/级联/不可恢复确认文案、分析中 409 中文提示且不删、取消分析后删除、toast/统计/筛选/侧栏同步、API 404；作品卡/侧栏作品删除、大纲任务 409 提示、取消/确认、统一文案、toast/统计同步；创作台删除作品统一文案并验证成功 toast。另修复 `tests/ui/cdp.mjs` `setFileInput` 偶发 nodeId 失效（最多重试 4 次/160ms）。
- 桌面 exe `desktop-smoke`（最终 v0.3.1 启动器 FileVersion 0.3.1.0 + 便携版，复制到 `tests\.tmp\desktop-exe-v031\` 运行，数据在副本目录、测试后清理）：**9/9 步通过，48.7s**（启动窗口 29.7s；打包/便携模式、仅 127.0.0.1:8787、圆角+自绘标题栏、JS/CSP/console.error 0、书卡与侧栏删除入口存在且 aria-label 含「删除」、导入/关键词本地检索/设置页新布局/创作台/画图工坊、关闭 exit 0 并释放端口）；5 张 `desktop-exe-*` 截图已更新为 v0.3.1（docs/screenshots 共 61 张）；原 `dist\data` 未被测试写入（meta.json mtime 仍 09:48:37）；详见 docs/DESKTOP.md §15。
- 后端级联/409：`tests/delete-flow.test.mjs` 2/2 通过（书籍与作品目录含 chapters/、images/ 不残留；例句与向量清理；运行中 409 且不删除；取消/任务结束后可删）。
- 未完成项：仅未推送 GitHub / 未创建 Release（按本轮边界）；无其他未完成功能。

## 5. 已知限制
- 删除不可恢复（无回收站/撤销/批量删除）；确认框必须确认后才执行。若文件被其它程序占用或权限不足，Windows 会给出 500 明确错误，需关闭占用/检查权限后重试。
- 书卡/作品卡 DOM 由整卡 `<a>` 改为 `article` + 主体链接 + 同级删除按钮；整卡 padding 空白处点击不再导航（标题/封面/「去分析」「打开作品」链接仍可用，键盘可操作；桌面自测同步适配）。
- 侧栏删除当前打开的书/作品成功后会回到列表（#/library、#/works）；其他页面不特殊处理；侧栏作品画室列表未加删除入口（「作品目录」已加）。
- 三个 exe 未签名；NSIS 安装包未做自动化安装/卸载验证；历史 smoke（release/art/chapter/keywords/real-token-saving）本轮未重跑（控制成本）；真实模型调用不在桌面 exe 内测试。
