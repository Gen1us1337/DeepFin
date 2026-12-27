# src/plugins/context.js

## 职责
为插件入口 `activate(context)` 构造宿主上下文：暴露插件自身信息、宿主 API 版本、带作用域的 logger 与 `registerBookFormat`；记录注册项（供跟踪）。v1 同进程运行，不做权限隔离（见 `docs/PLUGINS.md` 安全边界）。

## 导出与签名
- `export function createPluginContext({ manifest, pluginDir, formats, logger }) -> { context, registrations }`
  - `context.plugin`：冻结 `{ id, name, version, dir: pluginDir }`。
  - `context.host`：冻结 `{ name:'DeepFin', apiVersion: HOST_API_VERSION('1') }`。
  - `context.logger`：`{ debug, info, warn, error }`，转调 `logger.child('plugin:'+id)`（若 logger 无 `child` 则用原 logger，缺方法则 no-op）。
  - `context.registerBookFormat(spec) -> publicView`：校验 `spec` 为对象（否则 `FORMAT_INVALID` 400）；调用 `formats.register({ id: spec.id, name: spec.name, extensions: spec.extensions, parse: spec.parse, source:'plugin', pluginId: manifest.id })`；成功后把 `{type:'bookFormat', id: view.id}` 推入 `registrations`，并 `log.info('已注册书籍格式', {formatId, extensions})`；返回公开视图。冲突/非法错误来自 `FormatRegistry`（`FORMAT_CONFLICT`/`FORMAT_INVALID`），由加载器包装为 `PLUGIN_LOAD_FAILED` 并回滚。
  - `registrations`：数组（当前仅记录 bookFormat），供调用方跟踪；实际注销由 `formats.unregisterByPlugin(id)` 完成。

## 调用方式 / 参数 / 返回
```js
// 宿主（plugins/loader.js）：
const { context } = createPluginContext({ manifest, pluginDir: dir, formats, logger });
await activate(context);
// 插件内：
export function activate(context) {
  context.registerBookFormat({ id:'markdown', name:'Markdown 文本', extensions:['md'], parse });
}
```

## 依赖
`../core/errors.js`、`./manifest.js`（`HOST_API_VERSION`）；`formats` 为 `FormatRegistry` 实例。被 `plugins/loader.js` 的 `_loadPlugin` 使用；测试经 `tests/plugins.test.mjs`（安装示例插件/冲突回滚）覆盖。

## 数据流
`PluginManager._loadPlugin` → `createPluginContext` → `activate(context)` → 插件调用 `registerBookFormat` → `FormatRegistry.register({source:'plugin', pluginId})` → 格式可被 `ImportService` 路由；失败时 `_loadPlugin` 捕获并 `unregisterByPlugin(id)`。

## 示例
```js
const { context } = createPluginContext({ manifest, pluginDir: 'data/plugins/p', formats, logger });
context.registerBookFormat({ id:'demo', name:'Demo', extensions:['demo'], parse: () => ({ chapters: [] }) });
// → { id:'demo', name:'Demo', extensions:['demo'], source:'plugin', pluginId:'p' }
```

## 限制 / 备注
上下文目前只提供 `registerBookFormat` 与 logger；没有文件/网络/设置 API（插件自带能力自行承担风险，见安全说明）。`permissions` 不经上下文暴露也不做检查。`registerBookFormat` 的 `parse` 校验在 `FormatRegistry.register` 中完成（必须为函数），错误会被加载器统一包装。
