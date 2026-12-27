# src/books/formatRegistry.js

## 职责
书籍格式注册表：内置 TXT/EPUB 与插件注册的新格式统一路由；校验格式描述、拒绝 id/扩展名冲突、按插件批量注销；同时导出“需插件”的 `.pdf`/`.docx` 提示清单。

## 导出与签名
- `export const PLUGIN_REQUIRED_FORMATS`（冻结数组）：
  - `{ extension:'pdf', name:'PDF', pluginId:'deepfin.pdf', message:'需安装插件：PDF 原生解析不在 DeepFin 内置范围，请到插件市场安装 PDF 解析插件（当前为占位条目，解析实现将在后续插件中提供）。' }`
  - `{ extension:'docx', name:'DOCX', pluginId:'deepfin.docx', message:'需安装插件：DOCX 原生解析不在 DeepFin 内置范围，请到插件市场安装 DOCX 解析插件（当前为占位条目，解析实现将在后续插件中提供）。' }`
- `export class FormatRegistry`
  - `register(spec) -> publicView` — `spec: { id, name, extensions[], parse(buffer,ctx), source?:'builtin'|'plugin', pluginId? }`。
    - 校验：id 匹配 `^[a-z0-9][a-z0-9._-]{1,63}$`；`name` 非空；`extensions` 至少 1 个合法项（去点、小写、去重，`^[a-z0-9][a-z0-9+_-]{0,15}$`）；`parse` 必须为函数；否则 `FORMAT_INVALID`(400)。
    - id 已存在或任一扩展名被占用 → `FORMAT_CONFLICT`(409)（`details.existingSource` / `existingId`）。
    - 保存描述 `{id, name, extensions, parse, source, pluginId, registeredAt}`；返回公开视图（不含 `parse`）：`{id, name, extensions, source, pluginId}`。
  - `unregister(id) -> boolean`；`unregisterByPlugin(pluginId) -> number`（删除该插件全部格式）；`getById(id) -> descriptor|null`（id 小写化）；`getByExtension(ext) -> descriptor|null`（去点小写）；`publicView(fmt) -> publicView`；`list() -> publicView[]`（注册顺序）。
  - 内部 `normalizeExt(ext)`。

## 调用方式 / 参数 / 返回
```js
const formats = new FormatRegistry();
formats.register({ id:'txt', name:'TXT 文本', extensions:['txt'], parse: parseTxt, source:'builtin' });
formats.getByExtension('.TXT').id;      // 'txt'
formats.getById('txt').parse(buffer, {filename:'a.txt'}); // 直接调用解析函数
```
插件注册由 `plugins/context.js` 的 `registerBookFormat` 调用 `formats.register({..., source:'plugin', pluginId})`；禁用/卸载/加载失败时调用 `unregisterByPlugin(pluginId)`。

## 依赖
`../core/errors.js`（`AppError`、`ErrorCodes`）。被 `app.js` 创建并传入 `ImportService`、`PluginManager`；被 `api/routes.js`（`GET /formats`）与 `plugins/context.js`、`plugins/loader.js` 使用。测试 `tests/books.test.mjs`、`tests/plugins.test.mjs`。

## 数据流
启动注册内置 `txt`/`epub` → 插件启用时追加 → 导入时 `getByExtension(ext)` 命中 `parse` → 插件禁用/卸载/加载失败 → 按 `pluginId` 移除 → 后续导入不再命中（`.pdf/.docx` 回落为 `FORMAT_PLUGIN_REQUIRED`，未知扩展名 `FORMAT_UNSUPPORTED`）。

## 示例
```js
formats.list(); // [{id:'txt',…},{id:'epub',…}]（已安装并启用示例插件后 + markdown）
```

## 限制 / 备注
同一扩展名只由最先注册的格式占用（内置优先）；插件不能声明 `txt`/`epub`（冲突导致启用失败并回滚）。格式 id 与扩展名全局唯一；`registeredAt` 仅内部保留，不出现在公开视图。`parse` 抛出的错误由 `ImportService` 包装/分类（`ZipError` → `EPUB_INVALID`，`AppError` 原样，其他 → `IMPORT_FAILED`）。
