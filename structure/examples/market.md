# examples/market/（registry.json 与 packages/）

## 职责
项目自带的示例插件市场：`registry.json` 为市场注册表（默认 `settings.market.registryUrl = 'examples/market/registry.json'`），`packages/` 存放可由市场安装的插件 zip。当前含 1 个可安装示例插件（`example-markdown-format`）与 2 个占位条目（`deepfin.pdf`、`deepfin.docx`，`available:false`）。由 `scripts/build-market.mjs` 生成/更新。

## 文件与字段
- `registry.json`：
  - `schemaVersion: 1`、`name: "DeepFin 示例插件市场"`、`updatedAt`（构建时间 ISO）。
  - `plugins[0] example-markdown-format`：`name/version/description/author/homepage/apiVersion:'1'/permissions:['bookFormat']/category:'示例插件'/available:true/downloadUrl:'packages/example-markdown-format-1.0.0.zip'`。
  - `plugins[1] deepfin.pdf`：`version:'0.0.0'`, `apiVersion:'1'`, `permissions:['bookFormat']`, `category:'格式解析'`, `available:false`, `message:'PDF 解析插件尚未发布，当前仅占位；DeepFin 暂不支持直接导入 PDF。'`（无 downloadUrl）。
  - `plugins[2] deepfin.docx`：同上（DOCX 占位）。
- `packages/example-markdown-format-1.0.0.zip`：stored ZIP（`createZip`），含 `manifest.json` 与 `index.mjs`（见 `structure/examples/example-markdown-format.md`）；字节数约 4.7KB；名称规则 `<id>-<version>.zip`。

## 调用方式 / 参数 / 返回
```powershell
npm run build:market     # 重新生成 zip 与 registry.json（updatedAt 更新）
```
服务运行后：`GET /api/v1/market`（列表，含 `installable/installed/...`）；`POST /api/v1/market/install { "id": "example-markdown-format" }` → 201；`{ "id": "deepfin.pdf" }` → 409 `PLUGIN_NOT_AVAILABLE`。修改 `market.registryUrl` 可指向其它本地/HTTP 注册表（规范见 `docs/PLUGINS.md` §5）。

## 依赖
`scripts/build-market.mjs`（`buildMarket()` / `buildPluginZip()`）、`src/core/zip.js`（`createZip`）、`examples/plugins/example-markdown-format/`。被 `MarketManager`（`src/plugins/market.js`）读取；`tests/plugins.test.mjs` 校验构建产物并断言示例市场默认注册表可用；`tests/api.test.mjs` 经 API 走通安装/导入/禁用/卸载。

## 数据流
`examples/plugins/*` → `build-market` 打包 → zip 写入 `packages/` → `registry.json` 写入 → `MarketManager._loadRegistry()` 读取本地文件 → 条目归一化/解析 `downloadUrl`（相对注册表目录）→ 下载 zip → `PluginManager.installZip(buffer, {source:'market', expectedId})` → 解压到 `data/plugins/<id>/` 并启用。

## 示例
```json
{ "id": "example-markdown-format", "name": "Markdown 书籍格式（示例插件）", "version": "1.0.0", "apiVersion": "1",
  "permissions": ["bookFormat"], "category": "示例插件", "available": true, "downloadUrl": "packages/example-markdown-format-1.0.0.zip" }
```

## 限制 / 备注
- `registry.json` 的 `updatedAt` 每次构建都会变（git 会显示改动）；zip 是 stored 无压缩；`examples/market/packages/*.zip` 与 `registry.json` 是生成物但需提交（让默认市场开箱可用）。
- 占位条目的 `downloadUrl` 为空且 `available:false`：`list()` 中 `installable:false`，`install()` 返回 409；未来发布 PDF/DOCX 插件时替换为 `available:true` + 实际 zip 地址即可（可继续由 `build-market` 脚本或手工维护）。
- 本地 `downloadUrl` 不能越出 `examples/market/` 目录（`MarketManager._resolveDownload` 会拒绝 `../` 路径并报 `MARKET_INVALID`）。
