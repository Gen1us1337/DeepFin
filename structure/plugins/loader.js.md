# src/plugins/loader.js

## 职责
插件管理器：ZIP 安装（校验、解压、回滚）、启用/禁用/卸载、启动自动加载、状态持久化（`data/plugins/plugins-state.json`）、加载失败隔离与错误归一化。插件入口通过 ESM 动态 `import`（cache-bust）加载并调用 `activate(context)`。

## 导出与签名
- `export class PluginManager`
  - `constructor({ pluginsDir, formats, logger, hostApiVersion = HOST_API_VERSION, maxZipBytes = 20MB })` — 初始化状态 `{version:1, plugins:{}}`、runtime Map、manifest 缓存、`_initPromise`、串行队列 `_queue`。
  - `init() -> Promise<void>`（幂等）：`ensureDir(pluginsDir)`；读 `plugins-state.json`（缺失/损坏按空）；发现未登记目录（默认 `enabled:false`，尽可能读取 manifest 的 version 与 mtime 作 installedAt）；清理非法 id；有变化即写状态；对所有 `enabled:true` 插件执行 `_loadPlugin`，失败记 runtime `{status:'error', error:{code,message}, formats:[]}` 并打日志（不影响其它插件与宿主）。
  - `list() -> Promise<plugin[]>` — 已安装插件（`_listInstalled`：清理不存在目录、懒读 manifest、损坏/非法 manifest 标 error）按名称排序；字段见 `docs/API.md` §5。
  - `get(id) -> Promise<plugin>` — 未安装 → `PLUGIN_NOT_FOUND`(404)；懒读 manifest。
  - `installZip(buffer, { source = 'upload', expectedId } = {}) -> Promise<plugin>` — 串行队列内：
    1. 空/非 Buffer → `PLUGIN_INSTALL_FAILED`(400)；> maxZipBytes → `PAYLOAD_TOO_LARGE`(413)；
    2. `readZipEntries(buffer,{maxEntries:500,maxEntrySize:10MB,maxTotalSize:30MB})`；ZipError → `PLUGIN_INSTALL_FAILED`(400, `causeCode`)；
    3. 逐条 `safeZipPath(name)` 归一化（拒绝绝对路径、盘符、`..`、`:`、NUL；非法 → `PLUGIN_INSTALL_FAILED` 400）；跳过目录；重复路径 → 失败；
    4. 根 `manifest.json` 缺失/非法 JSON → `PLUGIN_INVALID_MANIFEST`(400)；`validateManifest`；`expectedId` 不一致 → `PLUGIN_INSTALL_FAILED`(400)；`entry` 文件必须存在（否则 `PLUGIN_INSTALL_FAILED` 400）；
    5. 同 id 已有状态或目录 → `PLUGIN_INSTALL_FAILED`(409)；
    6. 写文件到 `.staging-<random>`（逐文件 `path.resolve` 越界检查）→ rename 到 `data/plugins/<id>`；
    7. 状态记 `{enabled:true, installedAt, source, version}` → 写状态 → `_loadPlugin(id)` → 再写状态 → 返回 `_describe`；
    8. 任一步失败：清理 staging；启用失败时注销格式、删目录/manifest 缓存/状态并回滚，抛 `PLUGIN_LOAD_FAILED` 或 `PLUGIN_INSTALL_FAILED`。
  - `enable(id) -> Promise<plugin>` — 串行队列内：未安装 404；置 `enabled=true` 写状态；清 runtime → `_loadPlugin`；失败时注销格式、记 runtime error，抛归一化 `PLUGIN_LOAD_FAILED`。
  - `disable(id) -> Promise<plugin>` — 串行队列内：未安装 404；`formats.unregisterByPlugin(id)`；`enabled=false`；runtime → `disabled`；写状态；返回描述。
  - `uninstall(id) -> Promise<{id, deleted:true}>` — 串行队列内：未安装 404；注销格式、删状态/runtime/manifest 缓存、`removePath(dir)`、写状态。
  - `loadAll() -> Promise<plugin[]>` — `init()` 后返回已安装列表（兼容别名）。
  - 内部：`_exclusive(fn)`（队列串行化所有写）、`_init()`、`_persistState()`、`_dir(id)`、`_readManifest(id)`（校验 manifest；损坏 → `PLUGIN_INVALID_MANIFEST`；不存在 → `PLUGIN_NOT_FOUND`）、`_loadPlugin(id)`（路径越界/入口缺失 → `PLUGIN_LOAD_FAILED`；注销旧格式 → `createPluginContext` → `import(url+'?v=…')` → `activate`（或 default）→ 记录 runtime loaded 与注册的格式列表；失败注销格式并包装 `PLUGIN_LOAD_FAILED` 保留 `causeCode`/`cause`）、`_describe(id)`、`_listInstalled()`。
  - 模块内 `safeZipPath(name)`、`pluginError(code, message, details, status=422)`。

## 调用方式 / 参数 / 返回
```js
const plugins = new PluginManager({ pluginsDir: 'data/plugins', formats, logger });
await plugins.init();
const info = await plugins.installZip(zipBuffer, { source: 'upload' });
await plugins.disable(info.id); await plugins.enable(info.id); await plugins.uninstall(info.id);
```
`plugin` 字段：`id,name,version,description,author,homepage,apiVersion,permissions,contributes,installed,enabled,status('loaded'|'disabled'|'error'),error,formats,installedAt,source,entry`。

## 依赖
Node `fs/promises`、`path`、`url`（`pathToFileURL`）；`../core/{errors,atomic,ids,zip}.js`；`./manifest.js`、`./context.js`；注入 `formats`（`FormatRegistry`）、`logger`。被 `app.js` 创建、`market.js` 调用 `installZip`、`api/routes.js` 调用各方法；测试 `tests/plugins.test.mjs`、`tests/api.test.mjs`。

## 数据流
ZIP Buffer → 条目表/manifest → staging 文件 → `data/plugins/<id>/` → 状态 JSON → 动态 import → `activate` → 格式注册 → `FormatRegistry` 可路由；禁用/卸载 → 注销格式 → 导入不再命中。启动：状态文件 + 目录 → 加载启用插件。`_emit` 无（不广播事件）。

## 示例
```js
const { buffer } = await buildPluginZip('examples/plugins/example-markdown-format');
await plugins.installZip(buffer);       // 安装并启用，formats.getById('markdown') 可解析
await plugins.uninstall('example-markdown-format');
```

## 限制 / 备注
安全：同进程 ESM，无沙箱/权限执行（见 `docs/PLUGINS.md`）；ZIP 路径校验 + 体积上限只是基础防护；`activate`/`parse` 没有超时；重装同 id 会因“已安装”被拒（需先卸载）；升级不会清理旧版本遗留文件（卸载会整目录删除）；`_loadPlugin` 用 cache-bust 查询串绕过 ESM 缓存，长期运行会积累旧模块缓存（本机工具可接受）；插件失败时状态里 `enabled` 可能保持 `true` 且 `status:'error'`。
