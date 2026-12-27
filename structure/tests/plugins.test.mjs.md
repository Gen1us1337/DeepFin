# tests/plugins.test.mjs

## 职责 / 覆盖范围
插件框架与市场测试（7 个用例）：`validateManifest` 各校验分支（id/版本/entry 越界与扩展名/apiVersion 主版本/权限/contributes）；`PluginManager` 安装示例插件（`buildPluginZip`）→ 格式注册与解析 → 禁用/启用 → 重启自动加载 → 禁用后不加载 → 卸载；非法 ZIP/缺 manifest/缺入口/路径穿越/id 不一致/activate 抛错回滚/与内置格式冲突/无 activate 导出；损坏已装插件的失败隔离（状态 `error`）；`MarketManager` 本地注册表（列表/安装/占位 `deepfin.pdf` 不可用/越界 downloadUrl/缺失文件/重复安装/默认示例市场/异常注册表）；HTTP 注册表（fetch 列表+安装+500 失败）；`examples/market/registry.json` 与 `buildMarket()` 一致性。

## 关键断言
- 示例插件解析：`# 海边笔记` 为书名、`## 第一章 潮声`/`## 第二章 回信` 两章，内容含「今晚的潮声很轻。」。
- 安装失败（activate 抛 `boom`）后：`list()` 为空、`formats.getById('half')===null`、目录 `data/plugins/broken-plugin` 不存在（回滚）。
- 市场占位/未知/本地文件缺失/越界分别 → `PLUGIN_NOT_AVAILABLE`(409)、`PLUGIN_NOT_FOUND`(404)、`PLUGIN_NOT_AVAILABLE`(404)、`MARKET_INVALID`。
- 缺失/坏 JSON/缺 plugins 注册表 → `MARKET_UNAVAILABLE` / `MARKET_INVALID`(502)。
- HTTP 注册表：`downloadUrl:'packages/md.zip'` 解析为 `origin/packages/md.zip`，安装成功；上游 500 → `MARKET_UNAVAILABLE`。

## 调用方式 / 依赖
`node --test tests/plugins.test.mjs`；依赖 `./helpers.mjs`（`makeTempDir`、`silentLogger`、`startMockUpstream`、`ROOT`）、`../src/plugins/*`、`../src/books/formatRegistry.js`、`../src/config/settings.js`、`../src/core/zip.js`、`../scripts/build-market.mjs`。临时目录 `tests/.tmp/plugins*`/`market*` 用后删除；最后一个用例调用 `buildMarket({ marketDir: <临时目录>, updatedAt: … })` 验证构建结果，**不会改动仓库内** `examples/market/` 的生成物。

## 数据流
插件/市场 zip 与注册表写入临时目录 → `PluginManager`/`MarketManager` 真实 import 动态加载临时目录里的插件入口（ESM）→ 断言 `FormatRegistry` 状态与错误码。

## 示例
```js
const { buffer } = await buildPluginZip(EXAMPLE_DIR);
const info = await mgr.installZip(buffer);  // { id:'example-markdown-format', status:'loaded', formats:['markdown'] }
await assert.rejects(() => mgr.installZip(broken), (e) => e.code === 'PLUGIN_LOAD_FAILED');
```

## 限制 / 备注
同进程动态 import 的模块缓存会积累（cache-bust），测试可接受；`tests/helpers.mjs` 关闭 fsync 仅影响本进程。示例市场测试读取真实的 `examples/market/registry.json` 与 `examples/plugins/`。
