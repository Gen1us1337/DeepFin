# tests/save-flow.test.mjs

## 职责
v0.4.2 单元测试（6 个用例）：验证 `electron/saveFlow.cjs` 的文件名/filters/数据校验、真实可写探测与默认目录顺序、重名编号、直接写入与权限失败回退 exports、中文错误，以及主进程/preload/渲染层保存管线接线。

## 用例
1. `sanitizeFileName`：basename、非法字符、首尾点空格、Windows 保留名（CON.txt / lpt1）、超长截断保留扩展名、空值 fallback。
2. `sanitizeFilters`：只保留合法 name/extensions、去前导点/大写、去重、限 8 组/8 扩展名、非法输入返回空。
3. `toBuffer`：ArrayBuffer、TypedArray 子视图、非法类型抛错、`MAX_EXPORT_BYTES` 常量 200MB。
4. `isWritableDir/pickDefaultDir`：探针文件写入+删除；按 candidates 顺序选第一个可写；全不可写时 mkdir exports 并返回；真实临时目录可写/不存在探测。
5. `uniqueFileName/writeExportFile`：`report (3).md` 编号；直接写入；真实只读文件（chmod 0444 → EPERM）回退 exports 且重名变 `locked (2).md`；ENOSPC 不回退抛中文；exports 也失败抛「没有写入权限」。
6. 接线静态断言：main 含 `ipcMain.handle('file:save')` / `DEEPFIN_SAVE_DIR` / `showSaveDialog` / `pickDefaultDir` / `writeExportFile` / `exports`；preload 含 `ipcRenderer.invoke('file:save')` 与 `saveFile`；download.js 含 `saveBlob` / `.saveFile(` / 改存提示；taste.js 使用 `saveBlob` 且无 createObjectURL；work.js/art.js 无 createObjectURL。

## 调用方式
`npm test`（或 `node --test tests/save-flow.test.mjs`）；零网络/零模型调用；临时目录用 `os.tmpdir()` 的 `mkdtemp`，结束清理。

## 依赖
`node:test`、`node:assert/strict`、`node:module`、`fs/promises`、`os`、`path` → `electron/saveFlow.cjs`；第 6 用例读取源码文件。

## 限制 / 备注
真实原生保存对话框与 Electron IPC 由 `tests/ui/desktop-smoke.mjs` 验证（`DEEPFIN_SAVE_DIR` 测试钩子 + 只读目标回退）。
