# public/js/download.js

## 职责
带鉴权的文件下载工具（里程碑 4）：为导出（TXT/MD/MD-ZIP/EPUB、单章 TXT）等需要 `Authorization` 头的接口发起 fetch，解析 `Content-Disposition` 文件名，用 Blob + 临时 `<a download>` 触发浏览器下载，并在 401 时通知应用刷新鉴权状态。

## 导出与签名
- `filenameFromDisposition(header, fallback='download.bin') -> string`：优先解析 `filename*=UTF-8''<百分号编码>`（`decodeURIComponent`，失败回退原始串），否则 `filename="..."`；都缺失时返回 fallback。
- `async downloadWithAuth(url, { fallbackName='download.bin' } = {}) -> { filename, bytes }`：
  - URL 补全：`url` 以 `/api/` 开头则原样使用；否则自动补 `/api/v1` 前缀（兼容调用方传 `/projects/<id>/export?...`）。
  - 请求头：若 `api.getToken()` 有令牌则带 `Authorization: Bearer <token>`。
  - 非 2xx：尝试解析 JSON 错误体并 `throw new Error(message)`（错误信息中文化由后端 message 决定）；401 时派发 `deepfin:auth-required` 事件（应用据此提示重新输入/停用 Token）。网络失败抛「网络错误：无法连接本地服务，请确认应用仍在运行」。
  - 成功：读取 `blob()`（`bytes = blob.size`）、文件名 = `filenameFromDisposition(content-disposition, fallbackName)`；创建 ObjectURL、临时 `<a download>` 点击后移除并 `URL.revokeObjectURL`；返回 `{ filename, bytes }`。
- 重新导出 `errorText`（来自 `api.js` 的错误文案助手，供调用方复用）。

## 调用方式
- `pages/work.js`：`exportBook(format)` 调 `downloadWithAuth(`${base}/export?format=${format}`, { fallbackName })`；`exportChapter()` 调 `downloadWithAuth(`${base}/chapters/${cid}/export?format=txt`, { fallbackName:'chapter.txt' })`；成功 toast「已开始下载：<文件名>」。
- 其他导出/下载场景可复用。

## 依赖
`./api.js`（`getToken`、`errorText`）；浏览器 `fetch` / `Blob` / `URL.createObjectURL` / DOM。

## 数据流
按钮点击 → fetch `/api/v1/...`（Bearer）→ 响应头文件名 + 二进制 Blob → `<a download>` 触发保存 → toast 文件名。401 → 事件 → 应用鉴权提示；4xx/5xx → Error(message)。

## 示例
```js
import { downloadWithAuth } from '../download.js';
const { filename, bytes } = await downloadWithAuth('/projects/p_xxx/export?format=epub', { fallbackName: '全书.epub' });
toast(`已开始下载：${filename}`, 'success');
```
自测：`tests/ui/real-ui.mjs` 中单章 TXT 与全书 EPUB 下载提示断言；`public/js/content.js`、`work.js` 使用。


## v0.4.2 合并收尾增补（桌面原生保存管线）
- 新增 saveBlob(blobOrArrayBuffer, filename, {filters})：桌面端（window.deepfinDesktop?.saveFile）把 Blob/ArrayBuffer/TypedArray 转为 ArrayBuffer 调 saveFile({suggestedName, filters, data})；取消静默返回 {saved:false,canceled:true,desktop:true}；成功用 toast('已保存：文件名','success') 并返回 {...res, desktop:true, filename}；fallback:true 时用 openModal 弹出 .modal-save-fallback（标题「文件已改存到应用数据目录」、说明「所选位置没有写入权限（应用当前以受限权限运行，可能由自动化/受限方式启动），文件已改存到：」、可选择/复制的完整路径 [data-save-fallback-path]、「复制路径」[data-save-action="copy-path"]（copyText + toast）、「知道了」[data-modal-close]）；失败抛中文 Error 由调用方 toast。浏览器端（无桌面桥）保持 URL.createObjectURL + <a download>，返回 {saved:true,desktop:false,browser:true}，不弹 toast（调用方保留原「已开始下载」提示）。
- 新增 filtersForName(name)（md/html/txt/zip/epub/png/jpg/jpeg/webp/json → 原生对话框 filters）；downloadWithAuth fetch 后调用 saveBlob，保留 Authorization、401 事件、Content-Disposition 中文文件名解析、HTTP 错误，返回结果附带 desktop 与 bytes。
- 覆盖入口：pages/taste.js 的 downloadText（我的口味卡片 .md/.html）、pages/work.js（作品 TXT/MD/MD-ZIP/EPUB3 与单章 TXT）、pages/art.js（图片下载）；全项目仅 download.js 保留 createObjectURL。
