# scripts/build-market.mjs

## 职责
示例插件市场构建脚本：把 `examples/plugins/*` 下的插件目录逐个校验 manifest、打包为 stored ZIP 写入 `examples/market/packages/<id>-<version>.zip`，并生成 `examples/market/registry.json`（含 `example-markdown-format` 与 `deepfin.pdf`/`deepfin.docx` 占位条目）。可命令行运行（`npm run build:market`）或作为模块被测试调用。

## 导出与签名
- `export async function buildPluginZip(pluginDir) -> { manifest, buffer, files: string[] }` — 读取并 `validateManifest`（`manifest.json`），递归列出目录下所有文件（相对路径 posix 风格、按名称排序，跳过空目录），用 `createZip(files)` 打包；`files` 为 zip 内文件名列表。目录缺少 `manifest.json` 时抛 `ENOENT`（供 `buildMarket` 跳过）。
- `export async function buildMarket({ marketDir = 'examples/market', pluginsSrcDir = 'examples/plugins', updatedAt } = {}) -> { registry, built: [{id, zipName, bytes}], registryPath }` — `mkdir <marketDir>/packages`；遍历源插件目录直接子目录，逐个 `buildPluginZip`（无 manifest 的目录跳过）；写 zip；构造 `plugins` 条目（`id,name,version,description,author,homepage?,apiVersion,permissions,category:'示例插件',available:true,downloadUrl:'packages/<zipName>'`）；追加两个占位条目（`deepfin.pdf`/`deepfin.docx`：`version:'0.0.0'`、`available:false`、`message` 说明占位）；写 `registry.json`（2 空格缩进 + 换行，`schemaVersion:1`、`name:'DeepFin 示例插件市场'`、`updatedAt` 默认当前时间，可传 `string|Date` 固定）；返回结果。测试可传临时 `marketDir` 避免改动仓库生成物。
- 脚本入口：`if (isMain)` 时执行 `buildMarket()` 并打印 `[build-market]` 日志（插件数量/字节数/注册表路径）。
- 内部：`listFilesRecursive(dir, base)`（Dirent 递归、文件按字典序）；`rootDir = path.resolve(dirname(fileURLToPath(import.meta.url)), '..')`；常量路径 `pluginsSrcDir`、`marketDir`、`packagesDir`。

## 调用方式 / 参数 / 返回
```powershell
npm run build:market          # = node scripts/build-market.mjs
```
```js
import { buildPluginZip, buildMarket } from '../scripts/build-market.mjs';
const { buffer } = await buildPluginZip('examples/plugins/example-markdown-format'); // 测试安装用
const { built } = await buildMarket();   // 幂等重建 zip/registry
```
无 CLI 参数；输出目录固定为仓库内 `examples/market/`。

## 依赖
Node `fs/promises`、`path`、`url`；`../src/core/zip.js`（`createZip`，stored ZIP，UTF-8 文件名）；`../src/plugins/manifest.js`（`validateManifest`）。被 `package.json` 的 `build:market` 脚本、`tests/plugins.test.mjs`、`tests/api.test.mjs`（间接经市场）使用。

## 数据流
`examples/plugins/<dir>/manifest.json` + 所有文件 → `validateManifest` → 读字节 → `createZip` → 写 `examples/market/packages/<id>-<version>.zip` + 条目 → 合并占位条目 → 写 `examples/market/registry.json` → 默认市场立即可用（服务无需重启，`MarketManager` 每次读取文件）。

## 示例
```text
[build-market] 已生成 1 个插件包：example-markdown-format（4750 字节）
[build-market] 注册表：…\examples\market\registry.json
```

## 限制 / 备注
- zip 为 stored（无压缩，体积略大但简单可审计）；不支持嵌套插件目录/子路径安装（插件文件打在 zip 根）；占位条目硬编码在脚本中（未来发布真实 PDF/DOCX 插件时可改为自动从新插件生成或手工更新注册表）。
- `buildPluginZip` 会把插件目录里的所有文件（含 README、测试）一起打包；示例插件目录当前只含 `manifest.json` 与 `index.mjs`，新增文件前想清楚是否要进包。
- 命令行每次运行会更新仓库内 `registry.json` 的 `updatedAt` 并重写 zip（zip 头含构建时间）；测试改用临时 `marketDir`，不会改动仓库文件。
