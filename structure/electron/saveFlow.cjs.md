# electron/saveFlow.cjs

## 职责
桌面导出/下载保存的纯逻辑（v0.4.2，CommonJS，可在 node:test 中直接 require）：文件名与 filters 清洗、导出数据（ArrayBuffer/TypedArray）转 Buffer 与 200MB 上限校验、默认目录真实可写探针（桌面 → 下载 → 文档 → 应用数据 exports）、重名自动编号、写入失败时（EACCES/EPERM/EROFS/EBUSY/EISDIR）自动改存到 `<dataDir>/exports`。不依赖 electron，fs 可注入；供 `electron/main.cjs` 的 `file:save` IPC 使用。

## 导出与签名
- 常量：`MAX_EXPORT_BYTES = 200*1024*1024`；`FALLBACK_CODES = ['EACCES','EPERM','EROFS','EBUSY','EISDIR']`。
- `sanitizeFileName(input, fallback='export.bin') -> string`：取 basename（兼容 `\\` 与 `/`）、控制/非法字符 `<>:"|?*` 替换为 `_`、压缩空白、去首尾点与空格、限长 180（保留扩展名 ≤16 字符）、规避 Windows 保留名（CON/PRN/AUX/NUL/COM1-9/LPT1-9，含带扩展名）、空则回退 fallback。
- `sanitizeFilters(filters) -> Array<{name,extensions}>`：最多 8 组；name 去空白 ≤60（空回退「文件」）；extensions 去前导点、小写、仅 `[a-z0-9]{1,12}`、去重、每组 ≤8；无合法扩展名的组丢弃。
- `toBuffer(data) -> Buffer`：接受 ArrayBuffer、TypedArray/Buffer；其它抛「文件内容无效：需要 ArrayBuffer 或 TypedArray」；超 200MB 抛「文件太大：桌面保存最多支持 200MB」。
- `isWritableDir(dir, {fsImpl, probePrefix='.deepfin-write-test-'}) -> Promise<boolean>`：在目录写入临时探针文件再删除（真实探测，Low IL no-write-up 下 Desktop 会失败），任何异常返回 false 并尝试清理。
- `pickDefaultDir({candidates, exportsDir, fsImpl}) -> Promise<string>`：按 candidates 顺序取第一个真实可写目录；都不可写则 `mkdir -p exportsDir` 并返回它（exports 也失败时抛错）。
- `uniqueFileName(dir, fileName, {fsImpl, maxTries=9999}) -> Promise<string>`：目标不存在则原名；否则依次 `base (2).ext`、`base (3).ext` …。
- `friendlyWriteError(err) -> string`：中文错误映射（ENOSPC 磁盘空间不足 / EACCES|EPERM 没有写入权限 / ENOENT 保存位置不存在 / EROFS 只读 / EISDIR 目标是文件夹 / 其它「保存文件失败：…」）。
- `writeExportFile(targetPath, buffer, {exportsDir, fsImpl, logger}) -> Promise<{saved:true,path,fallback:boolean,originalPath?}>`：直接写目标；若错误码 ∈ FALLBACK_CODES 且提供 exportsDir → mkdir exportsDir、在 exportsDir 取不重名文件名写入，返回 `{saved:true, path:回退路径, fallback:true, originalPath:原目标}`；回退也失败抛中文错误；非回退错误（磁盘满等）直接抛中文错误。

## 调用方式
```js
const { sanitizeFileName, sanitizeFilters, toBuffer, pickDefaultDir, writeExportFile } = require('./saveFlow.cjs');
const name = sanitizeFileName(payload.suggestedName);
const buf = toBuffer(payload.data);
// 无 DEEPFIN_SAVE_DIR 时：dir = await pickDefaultDir({ candidates:[desktop, downloads, documents], exportsDir })
const result = await writeExportFile(targetPath, buf, { exportsDir });
```

## 依赖
Node `path`、`fs/promises`（可注入 `fsImpl` 便于单测）。

## 数据流
渲染层 Blob/ArrayBuffer → preload `saveFile` → IPC `file:save` → `toBuffer` 校验 →（无 DEEPFIN_SAVE_DIR 时原生保存对话框；有则直接目标）→ `writeExportFile` → 成功回传 `{saved:true,path}`；权限失败自动写 exports 并回传 `{fallback:true,path,originalPath}`；错误回传 `{saved:false,error}`。

## 示例
```js
sanitizeFileName('..\\evil/report.md') // 'report.md'
sanitizeFileName('CON.txt')             // '_CON.txt'
uniqueFileName('C:/out', 'a.txt')        // 'a.txt'（不存在）/'a (2).txt'（已存在）
writeExportFile('C:/Desktop/a.md', buf, { exportsDir: 'C:/data/exports' }) // 无权限 → {fallback:true, path:'C:/data/exports/a.md', originalPath}
```

## 限制 / 备注
无 electron 依赖；`DEEPFIN_SAVE_DIR` 测试钩子在 `main.cjs`（仅自动化，渲染层不可指定任意路径）。单测 `tests/save-flow.test.mjs`。
