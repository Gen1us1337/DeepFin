# 知鱼 DeepFin v0.4.2 发布说明

发布日期：2027-01-01 · 版本号：0.4.2 · 主题：**关闭提示框 + 默认窗口 1100×720 + 1100×720 自适应修复**

> 边界：用户当时正在用知鱼分析书——本轮测试/E2E/桌面自测全部使用隔离数据副本与独立端口，不杀任何用户进程、不用 8787 端口跑测试、不动 `dist/data` 与 `dist/.deepfin-runtime`；构建先输出到 `tests/.tmp/build-v042/dist`，桌面自测通过后再复制到 `dist/`。未推送 GitHub、未创建 Release（由 Chief 负责）；真实模型 API 调用 0。**未联网查资料**（容器查询等按标准 CSS 实现并在真实 Edge/Electron 中实测）。

## 1. 实现摘要

### 1.1 关闭提示框（Electron，应用内样式化弹窗）
- **纯逻辑** `electron/closeFlow.cjs`：`collectActiveTasks`（只保留 queued/running，覆盖 book_analysis / chapter_analysis / taste_rebuild / outline_generate / auto_write 等全部任务类型）、`buildClosePrompt`（无任务/有任务 prompt 与 confirm 二次确认的标题、说明、按钮、默认项；任务最多列 6 项 + hiddenCount）、`nextCloseAction`（minimize / cancel / confirm / close 分支）、`fitWindowBounds`（1100×720 工作区夹取居中）。
- **主进程** `electron/main.cjs`：`mainWindow.on('close')` 拦截标题栏 × / Alt+F4 / 系统关闭 / 渲染层 `window.close()`（`event.preventDefault()`）；`requestClose` 通过 `backend.services.tasks.list({limit:200})` 汇总活跃任务，经 IPC `close:request` 把提示内容发给渲染层；`close:respond` 接收选择：最小化 → `win.minimize()`（保留窗口与后台任务）；取消 → 留在应用；关闭应用（有活跃任务且首次提示）→ 再发 confirm 二次确认；「仍要关闭」或无任务时 → `allowClose=true` 后 `win.close()`，走既有 window-all-closed → app.quit → before-quit 优雅关闭后端并释放端口。弹窗打开期间重复点 × 不叠加；窗口最小化时先恢复显示再提示。**双保险**：渲染层 1.5s 未应答或不可用 → 回退 `dialog.showMessageBox` 原生两段确认，完成后发 `close:dismiss` 收起渲染层残留弹窗。`before-quit` 放行关闭避免递归；启动失败路径的 app.quit 不受影响。
- **preload** `electron/preload.cjs`：仅新增受控 `onCloseRequest(cb)`、`respondClose({choice})`（choice 白名单 minimize|close|cancel）、`onCloseDismiss(cb)`；仍保持 contextIsolation+sandbox，不暴露 Node/任意 ipc。
- **渲染层** `public/js/closeDialog.js`（由 `app.js initDesktopShell()` 初始化）：独立 `#closeDialogRoot`，不占用 `ui.js` 单模态栈（不打断用户当前打开的导入/编辑弹窗）。首次提示标题「关闭知鱼 DeepFin？」+ 有无进行中任务说明；有任务时显示「还有 N 个任务正在进行：」与任务列表（类型/书名/进度）；按钮「最小化到任务栏」（默认聚焦）/「关闭应用」/「取消」。二次确认标题「还有 N 个任务正在进行」，说明会中断任务、已完成进度保留；按钮「仍要关闭」（危险色）/「最小化到任务栏」/「取消」。Esc、点遮罩、取消均留在应用；Tab 焦点圈定；字号 13–19px 正常清晰。
- **样式** `public/styles.app.css` `.cd-*`：与现有 modal 一致的圆角/主题变量/阴影，z-index 400；CSP 合规（无内联样式）。

### 1.2 默认窗口 1100×720
- `createWindow()` 默认 `width:1100, height:720, minWidth:1100, minHeight:720`（原 1440×900）；`screen.getPrimaryDisplay().workArea` + `fitWindowBounds` 夹取并居中（小屏时 min 尺寸同步收敛）；**无窗口 bounds 持久化/恢复**（`desktop-runtime.json` 不含窗口位置大小）。main.cjs 顶部注释、`structure/electron/main.cjs.md`、`docs/DESKTOP.md §19` 同步。

### 1.3 1100×720 比例/自适应修复（不缩放、不降字号）
- **禁止**：`zoom`、`transform:scale()`、`-webkit-text-size-adjust`、整体 rem/em 缩放；**未降低任何既有字号**（只在新增关闭弹窗里定义正常字号）。
- **单书页头部**（`.report-page` 容器查询）：宽屏保持「封面 72×96 + 信息 + 右侧操作」三栏；封面 `flex:none; aspect-ratio:3/4` 不再被压缩；`.bh-actions` 最大 360px 右对齐。当 `.report-page` 内容宽度 ≤900px（1100 视口下约 796px，侧栏 252px）自动两列：操作区（分析方式 select + 4 个按钮 + 分析选项面板）跨整行移到信息下方、横向 wrap、左对齐、顶部虚线分隔；`.bh-title` 占满信息列宽（实测 672px、1 行），绝不竖排；评分星/我的说明/提示（`bh-rating`/`bh-note`/`bh-run`/`bh-meta`/`bh-time`）均可换行；报告双栏在该宽度变单列。
- **全局走查**：`.page-head/.page-actions/.book-foot/.book-card .book-top/.studio-tabs` 允许换行；书卡/作品标题 `overflow-wrap:anywhere`；对比书卡 auto-fit minmax(200px,1fr)；设置页「关于」`.about-row .v` 与内部 `.tiny` 允许换行（修复原 `white-space:nowrap` 导致数据目录长文本撑出容器）；`.report-tools/.ch-toolbar/.art-gallery-tools` 子项 `min-width:0`。
- **字号对比（1440 → 1100 computed）**：body 14→14、`.bh-title` 23→23、主按钮 `.btn.lg` 13.5→13.5、`.book-tab` 14→14、侧栏导航 14→14、`.bh-meta` 12.5→12.5、导入问卷 `.q-option` 13；1440 回归三栏布局不劣化（标题宽 622px，差异 ≤8px）。

### 1.4 修复「保存没权限」：桌面原生保存管线
- **根因**：用户当前运行的实例以 Low 完整性（受限权限）运行（数据/便携解压目录带 Low mandatory label），Windows no-write-up 阻止其写入 Desktop/Documents 等 Medium 目录，Chromium 的 Blob「另存为」因此报「你没有权限在此位置中保存文件」。
- **统一管线**：新增 `electron/saveFlow.cjs`（纯逻辑：`sanitizeFileName / sanitizeFilters / toBuffer / isWritableDir / pickDefaultDir / uniqueFileName / writeExportFile / friendlyWriteError`）；`electron/main.cjs` 新增 `ipcMain.handle('file:save')`（仅主窗口、校验 payload、ArrayBuffer/TypedArray ≤200MB、filters 白名单）；`electron/preload.cjs` 仅新增受控 `saveFile({suggestedName,filters,data})`（`ipcRenderer.invoke('file:save')`）。
- **保存行为**：默认目录按「桌面 → 下载 → 文档」**真实探针**（创建并删除临时文件）选第一个可写；都不可写用 `<dataDir>/exports`；`dialog.showSaveDialog` 原生保存（取消静默）；写入遇 EACCES/EPERM/EROFS/EBUSY/EISDIR → 自动改存 `<dataDir>/exports<name>`（重名 ` (2)` 等），返回 `{saved:true,path,fallback:true,originalPath}`；其它错误中文返回。日志记路径/字节数，不含内容/密钥。测试钩子 `DEEPFIN_SAVE_DIR`（仅自动化：跳过原生对话框直接存到该目录并走同一写入/回退逻辑；渲染层无任意路径 IPC）。
- **渲染层**：`public/js/download.js` 新增 `saveBlob(blobOrArrayBuffer, filename, {filters})`（桌面走 `saveFile`；浏览器仍 `<a download>` + `URL.createObjectURL`，E2E/浏览器版不变）；`downloadWithAuth` 改为 fetch 后调 `saveBlob`（保留 Authorization、Content-Disposition 中文名、错误处理）；`pages/taste.js` 的 `downloadText`（我的口味卡片 .md/.html）改走同一 helper；`pages/work.js` 全部作品/单章导出与 `pages/art.js` 图片下载自动生效，桌面端不再重复 toast。全项目仅 `download.js` 保留 `createObjectURL`。
- **UI 反馈**：桌面正常保存 → toast「已保存：<文件名>」；取消 → 不提示；失败 → 中文错误 toast；`fallback` → 应用内模态 `.modal-save-fallback` 说明「所选位置没有写入权限（应用当前以受限权限运行，可能由自动化/受限方式启动），文件已改存到：<完整路径>」，完整路径可选中/一键「复制路径」（toast），「知道了」关闭；E/F 主题、CSP 合规、路径 13px/说明 13.5px。

### 1.5 计划章数改为无上限（大于 1 的整数）
- `public/js/workModal.js`：`#wmPlanned` `min="2"`、移除 `max`；标签提示「大于 1 的整数，不设上限」；校验 `Number.isInteger && >= 2`（不再限制 ≤100），错误文案「计划章数必须是大于 1 的整数」；默认仍 12；顶部注释同步。
- `src/creation/projectService.js`：新规则 ≥2 的整数、无上限；`_validateFields(fields,{validatePlanned})` 供 update 使用——请求未携带 `plannedChapters` 时不按新规则校验并保留旧值（兼容旧数据里已有的 1 或 >100），一旦提交必须 ≥2。
- **大纲上限同步放宽**：`src/creation/validate.js` `sanitizeOutline(raw,{chapterLength,maxVolumes=Infinity,maxChapters=Infinity})` 默认不再写死 20 卷/100 章；`outlineService.generateOutline` 传 `maxChapters=Math.max(100,plannedChapters)`、`maxVolumes=Math.max(20,maxChapters)`；`updateOutline` 用 `maxChapters=Math.max(100,plannedChapters,既有章节数)`、`maxVolumes=Math.max(20,maxChapters,既有卷数)` 校验并提示对应上限；`public/js/pages/work.js` 大纲编辑弹窗同步动态上限（文案「上限随计划章数放宽（最多 N 卷 / M 章）」、add-volume/add-chapter 防超限、保存校验错误文案同步）。
- `docs/API.md` `POST /projects`、`PATCH /projects/:id`、`PUT /projects/:id/outline` 描述同步；`README-user.md` 更新计划章数说明、保存位置说明与导出保存方式。

### 1.6 版本与文档
- 版本 0.4.2（package.json / package-lock.json、启动器程序集/文件版本 0.4.2.0、settings 兜底 0.4.2、api/projects-api 测试断言含 UA 正则）。
- 新增 `docs/RELEASE_NOTES_v0.4.2.md`；增补 `docs/FRONTEND.md §20`、`docs/DEVELOPMENT.md §26`、`docs/DESKTOP.md §19`、README、CHANGELOG；structure 新增 6 份（`electron/closeFlow.cjs`、`public/js/closeDialog.js`、`tests/close-flow.test.mjs`、`electron/saveFlow.cjs`、`tests/save-flow.test.mjs`、`tests/planned-chapters.test.mjs` 的说明文档）+ 增补既有 19 份，`structures.md` 共 168 份。

## 2. 验证结果（2027-01-01 实际运行）

- **`npm test`：163/163 通过**（100.3s；148 旧用例 + 5 close-flow + 6 save-flow + 4 planned-chapters）。新增：`tests/save-flow.test.mjs`（文件名/filters/数据校验、可写目录真实探针顺序、重名编号、直接写入与真实只读文件 EPERM 回退 exports、ENOSPC 中文错误、接线静态断言）、`tests/planned-chapters.test.mjs`（0/1/2.5/字符串/null 等 400；2/12/250/100000 创建回读；PATCH 1 400 / 300 成功；旧数据 plannedChapters=1 可读取且更新其它字段保留旧值；sanitizeOutline 接受 120 章/25 卷、显式上限可截断；PUT outline 25 卷/120 章回读一致，超动态上限 400）。
- **浏览器 E2E `tests/ui/real-ui.mjs`：46/46 步通过**（305.6s；84 次截图；唯一浏览器 PNG 82 张；JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（2 条预期内 401/409））。
  - 新建作品步骤新增计划章数断言：`#wmPlanned` min=2、无 max、默认 12、标签含「大于 1 的整数，不设上限」；填 1 提交出现「计划章数必须是大于 1 的整数」；随后改 5 创建成功。原有「我的口味卡片 Markdown/HTML 导出」步骤继续通过（浏览器仍走 a[download] + createObjectURL，未回归）。
  - 1100×720 步骤（v0.4.2 首轮）继续通过：无横向溢出、标题宽 672px/1 行、封面 72×96、操作区下移宽 758px、字号不缩小、1440 三栏回归。
- **最终 exe `desktop-smoke`**（副本 `tests/.tmp/desktop-exe-v042`，运行后清理；测试用隔离数据/端口，不写用户 `dist/data`）：**10/10 步通过，65.2s**（启动窗口 35.2s）。
  - 默认窗口 1100×720、书库无横向溢出、导入/单书/设置/创作台/画图工坊步骤通过。
  - **新增原生保存步骤**：`DEEPFIN_SAVE_DIR=<副本>/save-out`；导出我的口味卡片 Markdown → toast「已保存：我的口味卡片.md」且落盘 565 字节、开头「# 我的口味卡片」；把 `save-out/我的口味卡片.html` 设为只读 → 写入 EPERM → 自动改存 `data/exports/我的口味卡片.html`（2306 字符 HTML）→ 弹窗 `.modal-save-fallback` 显示「所选位置没有写入权限」、完整路径与「复制路径 / 知道了」（路径字号 13px）→ 点复制路径、点知道了关闭；新增截图 `desktop-exe-save-fallback.png`（7 张 desktop-exe 截图均为 1100×720）。
  - 关闭提示框步骤：× → 应用内弹窗（3 按钮/默认聚焦最小化）→ 取消仍运行 → 最小化到任务栏后进程/后端仍在 → 选「关闭应用」→ exit code 0、端口释放。
  - 首次自测 8/9 失败于改存弹窗「知道了」未绑定 closeModal（`download.js` 已补 `[data-modal-close]` → `closeModal()`），修复后重打包并 10/10 通过。
- **截图/文档**：`docs/screenshots/` 共 **95 张** = 82 浏览器 + 7 最终 exe（含新增 `desktop-exe-save-fallback.png` 与 `desktop-exe-close-dialog.png`）+ 6 开发 Electron；失败截图已清理。
- **真实模型调用：0**；未打印密钥；未提交 dist/node_modules/.env.local/data/tests/.tmp/tests/smoke/last-*。

## 3. 数据与升级说明

- 从 v0.4.1 升级：替换 exe（或安装包覆盖）即可；数据格式/接口无变化，旧数据兼容（旧作品 `plannedChapters` 为 1 时仍可读取，更新其它字段不会报错，但再次提交计划章数必须 ≥2）。窗口默认尺寸变为 1100×720（无持久化 bounds），关闭窗口会先弹提示框；导出改为系统保存对话框，权限不足自动存到应用数据目录 `exports`。
- 本轮未写用户 `dist/data` 与 `dist/.deepfin-runtime`（mtime 17:00:21 前后未变）；未杀用户运行中的进程。

## 4. 附件与 SHA256（v0.4.2 本地构建）

| 类型 | 文件名 | 字节数 | SHA256 | 状态 |
|---|---|---|---|---|
| 便携版 | `DeepFin-0.4.2-portable.exe` | 80,579,592 | `d16f9273d924612b150a3c86af7b06e500a2cb25d8514a1b1ef9d40df5c9ce04` | 已复制到 `dist/`（合并收尾后重新构建；原 80,554,941 的初版同名文件已被覆盖） |
| NSIS 安装包 | `DeepFin-Setup-0.4.2.exe` | 87,955,741 | `9886839e7121e1bb1090948f80e1240716e0e8924162dd244991ba5b2c098488` | 已复制到 `dist/`（合并收尾后重新构建） |
| 启动器（0.4.2.0） | `知鱼 DeepFin.exe`（GitHub 附件名 `DeepFin.exe`） | 14,336 | `67f3ca03f9c528340d4dc25c505f5787f4d993b08cb42eb5e52b32f2d796e55d` | 已复制到 `dist/`（本次用户运行中的旧启动器已释放文件锁，覆盖成功；首次尝试曾因被占用失败，未杀进程） |

- 说明：本轮共构建 3 次到隔离目录 `tests/.tmp/build-v042/dist`（首版 0.4.2 → 合并收尾首轮 → 修复改存弹窗「知道了」关闭后的终版）；最终 `dist/` 三个 exe 均为上表终版，启动器为 0.4.2.0，便携版/安装包 FileVersion 0.4.2。
- 旧 `dist/DeepFin-0.4.1-portable.exe`、`dist/DeepFin-Setup-0.4.1.exe`（及 blockmap）未清理（用户可能正在使用，按边界保留）；`dist/win-unpacked` 仍为旧内容未同步（仅调试/自测用）。

## 5. 已知限制

- 有活跃任务时的「关闭应用 → 二次确认」由 `tests/close-flow.test.mjs` 单测覆盖核心逻辑；桌面冒烟因无模型 Key 未安全造长任务，未做真实二次确认弹窗截图。
- 原生 `dialog.showMessageBox` 1.5s 回退未做自动化触发验证（代码路径 + 单测静态接线断言覆盖）。
- CDP 在 Electron 33 中不支持 `Browser.getWindowBounds`，最小化验证以「弹窗消失、进程未退出、后端 /health 200、页面可访问」为证（windowState=未知）。
- 桌面原生保存：desktop-smoke 通过环境变量 `DEEPFIN_SAVE_DIR` 测试钩子跳过原生 `dialog.showSaveDialog`（该钩子仅自动化用，文档已写明，渲染层无任意路径 IPC）；原生保存对话框与「桌面→下载→文档」目录选择由 `saveFlow` 单测（真实探针/只读回退）与代码路径覆盖，未在无人值守测试中点击真实系统对话框。
- 计划章数：>100 章的大纲编辑弹窗会一次渲染全部章节行，未专门做超大纲编辑器性能优化（120 章/25 卷实测正常；数千章可能卡顿）；`sanitizeOutline` 生成上限为 `Math.max(100, plannedChapters)`，`updateOutline` 为 `Math.max(100, plannedChapters, 既有章/卷数)`。
- 旧 `dist/DeepFin-0.4.1-portable.exe`、`dist/DeepFin-Setup-0.4.1.exe` 保留在 dist（未清理）；`dist/win-unpacked` 为旧内容。
- 三个 exe 未签名；NSIS 未做自动化安装/卸载验证；desktop-smoke 为无 Key mock 自测；未重跑历史真实模型 smoke；未推送 GitHub、未建 Release。
