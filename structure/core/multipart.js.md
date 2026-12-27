# src/core/multipart.js

## 职责
在内存中解析 `multipart/form-data` 请求体（字段 + 文件），用于书籍导入与插件 zip 上传。调用方须先用 `readRawBody(req, {limit})` 限制总大小再调用本模块。

## 导出与签名
- `export function parseMultipart(buffer: Buffer, contentType: string) -> { fields: Record<string,string>, files: Array<{ field:string, filename:string, contentType:string, data:Buffer }> }`
  - 从 `contentType` 中提取 `boundary=...`（支持引号）；缺失 → `AppError(BAD_REQUEST, 'multipart 请求缺少 boundary', 400)`。
  - 按 `--boundary` 分帧；解析头部（`content-disposition` 的 `name`、`filename` / `filename*`，`content-type`）；带 filename 的段进入 `files`（`data` 为 Buffer 副本），否则按 UTF-8 文本放入 `fields[fieldName]`。
  - 结束标记 `--boundary--`；找不到第一个 boundary → `BAD_REQUEST`。头部缺少 `\r\n\r\n` 或 boundary 截断时停止解析（返回已解析部分）。

## 调用方式 / 参数 / 返回
```js
import { readRawBody } from '../core/http.js';
import { parseMultipart } from '../core/multipart.js';
const raw = await readRawBody(req, { limit: 21 * 1024 * 1024 });
const { fields, files } = parseMultipart(raw, req.headers['content-type']);
```
`files[].field` 为表单字段名（如 `file`）；`files[].filename` 已尝试 `decodeURIComponent`（非编码文件名保持原样）；`fields` 值总是字符串。

## 依赖
`./errors.js`。被 `api/routes.js` 的导入与插件上传处理器使用；`tests/core.test.mjs` 覆盖字段+二进制文件解析与缺失 boundary 错误。

## 数据流
HTTP 请求体字节（已受上限约束）→ 扫描 boundary/头部 → 字段或文件 Buffer → 交回路由（`readImportPayload` / `/plugins/upload`）→ 传给 `ImportService` 或 `PluginManager.installZip`。

## 示例
```js
const { fields, files } = parseMultipart(body, `multipart/form-data; boundary=${boundary}`);
fields.title;          // '测试书'
files[0].filename;     // 'a.zip'
files[0].data;         // Buffer
```

## 限制 / 备注
仅内存解析（大文件上限受调用方控制）；按 byte 搜索 boundary（若二进制文件内容恰好包含 boundary 序列可能误切，标准 multipart 客户端会选用随机 boundary）；不支持 `Content-Transfer-Encoding` 解码；不解析嵌套 multipart。文件名仅用于展示/扩展名，不作为写入路径（导入由扩展名路由，书籍目录用生成 ID）。
