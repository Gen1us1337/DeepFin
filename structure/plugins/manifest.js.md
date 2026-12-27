# src/plugins/manifest.js

## 职责
插件 `manifest.json` 的校验与归一化，以及宿主 API 版本兼容性判断。纯函数、无 I/O。规范说明见 `docs/PLUGINS.md` §2。

## 导出与签名
- `export const HOST_API_VERSION = '1'` — 当前宿主插件 API 主版本。
- `export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/`
- `export const KNOWN_PERMISSIONS`（冻结）：`['bookFormat','network','llm','storage','ui']`（仅约定，供展示；不强制限制）。
- `export function parseApiMajor(apiVersion) -> number | null` — `"1"`/`"1.2"`/`"1.2.3"` → `1`；非法 → null。
- `export function isApiCompatible(apiVersion, hostApiVersion = HOST_API_VERSION) -> boolean` — 主版本相等。
- `export function validateManifest(raw, { hostApiVersion = HOST_API_VERSION } = {}) -> manifest`
  - 校验：`raw` 为普通对象；`id` 符合 `PLUGIN_ID_RE`；`name` 1–80 字；`version` 语义化 `^\d+\.\d+\.\d+([-+][0-9A-Za-z.-]+)?$`；`apiVersion` 可解析且主版本与宿主一致（不一致 → `PLUGIN_INCOMPATIBLE_API` 409，`details:{pluginId,apiVersion,hostApiVersion}`）；`entry` 匹配 `ENTRY_RE`（相对路径、仅 `.js/.mjs`、不含 `..`/`:`、≤200 字）；`description/author/homepage` 可选字符串；`permissions` 可选、≤20 项、每项 `^[A-Za-z][A-Za-z0-9._-]{1,39}$`；`contributes` 可选对象；其 `bookFormats`（若有）须为数组且每项含 `id`、`name`、`extensions[]`。
  - 非法 → `AppError(PLUGIN_INVALID_MANIFEST, '插件 manifest 无效：…', 400, details:{field?})`。
  - 返回归一化对象：`{ id, name(trim), version, apiVersion(String trim), entry, description(trim≤500), author(trim≤120), homepage(trim≤300), permissions(去重), contributes(深拷贝 JSON) }`。
- 内部：`fail(message, details)`、`isPlainObject(v)`。

## 调用方式 / 参数 / 返回
```js
import { validateManifest, isApiCompatible } from './manifest.js';
const manifest = validateManifest(JSON.parse(fs.readFileSync('manifest.json', 'utf8')));
isApiCompatible('1.2.0');  // true
```
由 `plugins/loader.js`（`_readManifest`、`installZip`）、`market.js`（仅为复用导出）、`scripts/build-market.mjs` 使用；`tests/plugins.test.mjs` 覆盖各校验分支。

## 依赖
`../core/errors.js`。被 `plugins/context.js`（`HOST_API_VERSION`）、`plugins/loader.js`、`plugins/market.js`（再导出 `validateManifest`）、`scripts/build-market.mjs` 使用。

## 数据流
JSON 文本解析后的对象 → `validateManifest` → 归一化 manifest（内存/安装流程使用）；不落盘（安装时保留原 manifest.json 内容）。

## 示例
```js
validateManifest({ id:'demo.plugin', name:'演示', version:'1.0.0', apiVersion:'1', entry:'index.mjs' });
// → { id:'demo.plugin', name:'演示', version:'1.0.0', apiVersion:'1', entry:'index.mjs', description:'', author:'', homepage:'', permissions:[], contributes:{} }
validateManifest({ ...base, apiVersion:'2' }); // throws PLUGIN_INCOMPATIBLE_API (409)
```

## 限制 / 备注
`contributes` 只校验 `bookFormats` 的结构，其它字段原样保留不解释；`entry` 不检查文件是否存在（由 `PluginManager` 校验）；`permissions` 为声明性质，运行时无隔离；`KNOWN_PERMISSIONS` 当前未被校验函数强制使用（允许自定义合法标识）。
