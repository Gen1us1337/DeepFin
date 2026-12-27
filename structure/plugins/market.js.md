# src/plugins/market.js

## 职责
插件市场管理器：读取并校验市场注册表（HTTP URL 或本地 JSON 文件）、列出条目并合并已安装状态、下载插件 zip 并交给 `PluginManager.installZip` 安装；把读取/下载失败归一化为 `MARKET_UNAVAILABLE` / `MARKET_INVALID` / `PLUGIN_NOT_AVAILABLE` 等错误码。注册表字段规范见 `docs/PLUGINS.md` §5。

## 导出与签名
- `export class MarketManager`
  - `constructor({ plugins, settings, rootDir, logger, fetchImpl = globalThis.fetch, timeoutMs = 10000, maxDownloadBytes = 20MB })`
  - `async list() -> { registryUrl, registry:{name, updatedAt, schemaVersion}, plugins:Array<entry+状态> }` — 读取注册表 → 校验/归一化条目 → 通过 `plugins._listInstalled()` 建已安装映射 → 每条目附加：`installable`（`available` 且 `_resolveDownload` 不抛错）、`installed`、`installedVersion`、`installedStatus`、`updateAvailable`（版本不同）。
  - `async install(id) -> plugin` — 校验 id 规则（否则 `PLUGIN_NOT_FOUND` 404）；读注册表找条目（无 → 404）；`available:false` → `PLUGIN_NOT_AVAILABLE`(409, message 用条目 `message` 或默认“暂未提供下载（占位条目）”）；下载（本地读文件 / HTTP fetch；缺失/不可读/非 2xx/超时 → `PLUGIN_NOT_AVAILABLE`(404 或 502)；> maxDownloadBytes → `PAYLOAD_TOO_LARGE` 413）；`plugins.installZip(buf, {source:'market', expectedId:id})`；返回已安装插件信息。
  - 内部：`_registryUrl()`（`settings.getEffective().market.registryUrl` 为空 → `MARKET_UNAVAILABLE` 502）、`_loadRegistry()`（http(s) 用 `fetchImpl` + `AbortSignal.timeout(timeoutMs)`，非 2xx/网络错误 → `MARKET_UNAVAILABLE`；否则按 `path.isAbsolute ? : path.resolve(rootDir, url)` 读文件，缺失 → `MARKET_UNAVAILABLE`；JSON 解析失败/无 `plugins` 数组 → `MARKET_INVALID` 502；逐条 `_normalizeEntry(e,i,registryUrl)`）、`_normalizeEntry`（id 规则 + name 必填，否则 `MARKET_INVALID`；缺省 version `0.0.0`，available 需 `available!==false` 且 downloadUrl 非空；保留 message/category/permissions/homepage/apiVersion）、`_resolveDownload(downloadUrl, source)`（绝对 http(s) 直接用；URL 注册表用 `new URL(downloadUrl, source.url)`；本地用 `path.resolve(source.dir, downloadUrl)`，越出目录 → `MARKET_INVALID`）、`_download(entry, source)`。
- `export function validateRegistryEntryBasic(entry) -> boolean` — 基础条目校验（id/name）；当前仅导出供工具/测试复用。
- `export { validateManifest }` — 再导出（便于市场工具使用）。

## 调用方式 / 参数 / 返回
```js
const market = new MarketManager({ plugins, settings, rootDir, logger });
const { plugins: list } = await market.list();     // 占位条目 installable:false
await market.install('example-markdown-format');   // 下载 → 安装 → 启用 → 返回 plugin
```
注册表默认：`examples/market/registry.json`（`npm run build:market` 生成；含 `example-markdown-format` 与 `deepfin.pdf` / `deepfin.docx` 占位）。

## 依赖
Node `fs/promises`、`path`；`../core/errors.js`；`./manifest.js`；注入 `plugins`（`PluginManager`）、`settings`（`SettingsStore`）、`fetchImpl`。被 `app.js` 创建；`api/routes.js` 的 `GET /market`、`POST /market/install`、`POST /plugins/install` 调用；测试 `tests/plugins.test.mjs`、`tests/api.test.mjs`。

## 数据流
`settings.market.registryUrl` →（本地读取或 fetch）→ JSON 注册表 → 条目归一化 + 已安装状态 → `GET /market` 响应。安装：条目 id → 下载 zip 字节（本地或 HTTP）→ `PluginManager.installZip(expectedId)` → 解压/启用/注册格式。错误不写任何状态。

## 示例
```js
await market.install('deepfin.pdf');              // PLUGIN_NOT_AVAILABLE(409)：占位条目
await market.install('example-markdown-format');  // 成功，返回 plugin 描述
```
HTTP 注册表示例：`market.registryUrl = 'http://127.0.0.1:9000/registry.json'`，条目 `downloadUrl: 'packages/x.zip'` → 解析为 `http://127.0.0.1:9000/packages/x.zip`。

## 限制 / 备注
本地 `registryUrl` 相对项目根解析；本地 `downloadUrl` 不得越出注册表所在目录；HTTP 下载仅超时限制，无重试/断点续传/校验和；不强制 HTTPS；条目 `downloadUrl` 指向本地目录外时 `list()` 中标 `installable:false`，`install()` 直接 `MARKET_INVALID`；注册表在每次 `list/install` 时重新读取（无缓存，便于更新）；不实现插件签名/自动更新。
