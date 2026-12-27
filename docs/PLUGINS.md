# 插件规范与插件市场（docs/PLUGINS.md）

知鱼 DeepFin 通过插件扩展**书籍格式**（例如未来由插件提供 PDF / DOCX 解析）。本文件是插件作者、市场维护者与宿主开发者的共同约定，对应实现位于 `src/plugins/`、`examples/plugins/`、`examples/market/`、`scripts/build-market.mjs`。

> **安全边界（务必先读）**：v1 插件与宿主在**同一 Node.js 进程**内动态 `import()` 运行。`permissions` 只是声明与展示，**不是安全沙箱，也不会在运行时强制限制**。插件可以访问宿主拥有的全部能力（包括读取本地数据与密钥的环境）。请只安装你信任来源的插件；本里程碑的 ZIP 校验（路径穿越、大小、manifest、入口、格式注册冲突）只能防止误装/畸形包，不能防止恶意代码。批量分发插件前请人工审查代码。更严格的隔离（worker/子进程 + 权限执行）留待后续里程碑，届时尽量保持本文件中的 `activate(context)` 与 `registerBookFormat` 接口不变。

---

## 1. 目录、状态与生命周期

```
data/plugins/
├─ plugins-state.json         { "version": 1, "plugins": { "<id>": { "enabled": true, "installedAt": "…", "source": "market|upload|local", "version": "1.0.0" } } }
├─ example-markdown-format/   插件目录（安装 zip 解压后的内容；manifest.json 在根）
│  ├─ manifest.json
│  └─ index.mjs
└─ .staging-*                 安装中的临时目录（失败会清理）
```

| 操作 | API | 行为 |
|---|---|---|
| 安装（市场） | `POST /api/v1/market/install {id}` 或 `POST /api/v1/plugins/install {id}` | 读取注册表 → 下载 zip → `PluginManager.installZip(buffer,{source:'market', expectedId:id})` |
| 上传安装 | `POST /api/v1/plugins/upload`（zip 原始字节或 multipart 字段 `file`） | `installZip(buffer,{source:'upload'})` |
| 安装实现 | — | 解包校验 → 解压到 `.staging-*` → rename 到 `data/plugins/<id>/` → 状态写 `enabled:true` → `_loadPlugin(id)` → 成功返回插件信息；**失败回滚**（删目录/状态/格式注册）。同 id 已安装返回 `PLUGIN_INSTALL_FAILED`(409)，本里程碑不做就地升级（先卸载再装） |
| 启动加载 | `PluginManager.init()`（`createApp` 时） | 读状态文件，发现未登记目录（默认禁用），对每个 `enabled:true` 的插件逐个 `_loadPlugin`；单个失败记录 `status:"error"` 与 `error`，不影响宿主与其它插件 |
| 启用 | `POST /api/v1/plugins/:id/enable` | 注销旧注册 → 重新 import/activate → 更新状态；失败则 `status:"error"` 并抛 `PLUGIN_LOAD_FAILED` |
| 禁用 | `POST /api/v1/plugins/:id/disable` | `FormatRegistry.unregisterByPlugin(id)`；`enabled:false`；`status:"disabled"` |
| 卸载 | `DELETE /api/v1/plugins/:id` | 注销格式 → 删目录 → 删状态 → 返回 `{id, deleted:true}` |
| 列表 | `GET /api/v1/plugins` | 已安装插件 + 状态/错误/贡献的格式 |

- **加载方式**：`import(pathToFileURL(entryPath).href + '?v=<时间戳>_<序号>')`（cache-bust 以支持禁用后重新启用/重装）；取模块导出的 `activate`（若没有则取 `default`，须为函数），`await activate(context)`。
- **失败回滚**：`_loadPlugin` 抛错时会 `formats.unregisterByPlugin(id)`，避免“半注册”污染格式表；安装阶段启用失败还会删除目录与状态。
- **插件自包含**：安装后插件被复制到 `data/plugins/<id>/`，其相对 import 只能引用插件目录内的文件；**不要**用相对路径 `import` 宿主 `src/`（位置会变）。需要第三方库时须把可运行的 JS 一并打包进插件 zip（本里程碑建议只写纯标准库/自包含代码）。
- **清单缓存**：禁用插件在列表时会懒读取 `manifest.json` 以展示名称/版本；损坏 manifest 的已装插件会在列表中显示 `status:"error"`，不影响其它插件。

---

## 2. manifest.json 规范

位于插件 zip 根目录（安装后位于 `data/plugins/<id>/manifest.json`）。校验函数：`src/plugins/manifest.js` 的 `validateManifest(raw, {hostApiVersion:'1'})`，失败抛 `PLUGIN_INVALID_MANIFEST`（HTTP 400/422）或 `PLUGIN_INCOMPATIBLE_API`（409）。

| 字段 | 必填 | 类型/规则 | 说明 |
|---|---|---|---|
| `id` | ✔ | 字符串，`^[a-z0-9][a-z0-9._-]{1,63}$` | 全局唯一插件 ID（也是目录名；市场条目 id 必须与之一致）。惯例：`作者或组织.功能`，如 `deepfin.pdf` |
| `name` | ✔ | 1–80 字字符串 | 展示名称 |
| `version` | ✔ | 语义化版本 `^\d+\.\d+\.\d+([-+]…)?$` | 如 `1.0.0` |
| `apiVersion` | ✔ | `"1"` 或 `"1.x[.x]"` | 主版本必须与宿主 `HOST_API_VERSION`（当前 `"1"`）相同 |
| `entry` | ✔ | 相对路径，`.js` 或 `.mjs`，≤200 字符，不得以 `/` 开头、不得含 `..` 或 `:` | 插件入口（如 `index.mjs` 或 `lib/main.mjs`）；必须在 zip 中存在 |
| `description` | 否 | 字符串（保存时 trim 至 ≤500） | 市场/设置里展示 |
| `author` | 否 | 字符串（≤120） | 作者/组织 |
| `homepage` | 否 | 字符串（≤300） | 主页（不做校验/不自动打开） |
| `permissions` | 否 | 最多 20 个字符串，`^[A-Za-z][A-Za-z0-9._-]{1,39}$` | 声明用途，仅展示。约定：`bookFormat`、`network`、`llm`、`storage`、`ui`（也可自定义合法标识）；**不产生运行时限制** |
| `contributes` | 否 | 对象；支持 `bookFormats: [{id,name,extensions[]}]` | 供市场/UI 预览的贡献声明；真正注册以 `activate` 中调用 `registerBookFormat` 为准 |

示例（`examples/plugins/example-markdown-format/manifest.json`）：

```json
{
  "id": "example-markdown-format",
  "name": "Markdown 书籍格式（示例插件）",
  "version": "1.0.0",
  "description": "DeepFin 官方示例插件：注册 .md / .markdown 书籍格式……",
  "author": "DeepFin",
  "homepage": "https://github.com/Gen1us1337/DeepFin",
  "apiVersion": "1",
  "entry": "index.mjs",
  "permissions": ["bookFormat"],
  "contributes": { "bookFormats": [{ "id": "markdown", "name": "Markdown 文本", "extensions": ["md", "markdown"] }] }
}
```

---

## 3. 入口模块与宿主上下文

入口导出：

```js
export async function activate(context) {
  context.registerBookFormat({
    id: 'markdown',                        // 格式 id：^[a-z0-9][a-z0-9._-]{1,63}$，不能与已有格式/扩展名冲突
    name: 'Markdown 文本',                  // 展示名
    extensions: ['md', 'markdown'],         // 不含点，小写；不能与内置 txt/epub 或其它插件冲突
    parse(buffer, ctx) {                    // buffer: Buffer 原始文件字节；可同步或 async
      // ctx: { filename?: string, logger?: Logger }
      return { title: '书名', author: '作者', chapters: [{ title: '第一章 …', content: '正文…' }], warnings: [] };
    },
  });
}
```

`context` 对象：

| 属性/方法 | 说明 |
|---|---|
| `context.plugin` | 冻结对象 `{id, name, version, dir}`（`dir` 为安装后的绝对目录，仅供插件定位自身资源） |
| `context.host` | 冻结对象 `{name:'DeepFin', apiVersion:'1'}` |
| `context.logger` | `{debug, info, warn, error}`；内部是宿主 logger 的 `plugin:<id>` 子记录器（已带密钥脱敏） |
| `context.registerBookFormat(spec)` | 注册书籍格式；返回公开视图 `{id,name,extensions,source:'plugin',pluginId}`。参数非法抛 `FORMAT_INVALID`；id/扩展名冲突抛 `FORMAT_CONFLICT`（两者在启用时都会被包装为 `PLUGIN_LOAD_FAILED` 并回滚）。每次调用都会被记录，禁用/卸载时按 `pluginId` 整体注销 |

**`parse(buffer, ctx)` 返回约定**（与内置解析器一致，`ImportService.importBook` 会消费）：

```ts
{
  title?: string;          // 书名（导入时显式 title 参数 > 这里的 title > 文件名）
  author?: string;         // 作者
  chapters: Array<{ title?: string; content: string }>;  // 至少 1 章；content 非空的章节才会保留
  warnings?: string[];     // 用户可见提示（例如“缺少目录，使用正文标题”）
  encoding?: string;       // 可选，记录到 meta.encoding
}
```

- 返回的章节数上限 10000；`content` 中的 `\r\n` 会被统一为 `\n` 并 trim；空内容章节被过滤；若最终没有任何有效章节，导入失败（`IMPORT_FAILED`）。
- `parse` 抛出的非 `AppError` 异常会被 `ImportService` 包装为 `IMPORT_FAILED`（400，消息带格式名）。
- 若插件抛 `AppError`（可自行 import 宿主错误类）会被原样传递；一般插件无需这样做。
- 解析必须幂等、无副作用；不要访问网络或写 `data/`（宿主不强制限制，但这是约定，且不利于离线/可预测性）。

**格式路由规则**：导入时 `ImportService` 用扩展名在 `FormatRegistry` 里找第一个注册的格式（内置 txt/epub 在启动时最先注册；插件格式随后）。所以插件不能占用 `txt`/`epub` 扩展名；新格式（如 `md`、未来的 `pdf`）在启用前会得到 `FORMAT_UNSUPPORTED` 或 `FORMAT_PLUGIN_REQUIRED`，启用后即可导入。

---

## 4. 插件 ZIP 规范

上传/市场下载的插件包是标准 ZIP（支持 stored 与 deflate 压缩；不支持加密 ZIP、ZIP64）：

- 根目录必须有 `manifest.json`，且 `entry` 指向的文件必须存在（`lib/main.mjs` 这类子目录入口允许）。
- 文件路径必须相对、不得以 `/` 开头、不得含盘符/冒号、`..`、NUL；重复归一化路径会被拒绝；空路径段与 `.` 会被折叠。
- 限制：包体 ≤ **20 MB**；条目数 ≤ **500**；单条解压后 ≤ **10 MB**；解压后总计 ≤ **30 MB**（`ZipError` / 安装器上限）。
- 安装过程先写入 `data/plugins/.staging-<随机>/`，完成后再 `rename` 为 `data/plugins/<id>/`；任何一步失败都会清理临时目录并回滚。
- 市场安装时 `expectedId` 必须等于 zip 内 `manifest.id`，否则 `PLUGIN_INSTALL_FAILED`（防止注册表条目与实际包不符）。
- 同 id 已安装（目录或状态存在）时拒绝；本里程碑无原地升级，请卸载后安装新版（市场列表会提示 `updateAvailable`）。

打包脚本：`scripts/build-market.mjs` 的 `buildPluginZip(pluginDir)` 会把插件目录内所有文件按相对路径打到 zip 根目录（使用内置 `createZip`，stored 模式，UTF-8 文件名）。

---

## 5. 市场注册表规范

`settings.market.registryUrl` 默认 `examples/market/registry.json`（项目根相对路径，由 `npm run build:market` 生成）。支持：

- `http(s)://…`：宿主用 `fetch` 读取（10s 超时），`downloadUrl` 相对注册表 URL 解析；
- 本地路径（默认）：相对项目根（或绝对路径）读取；`downloadUrl` 相对**注册表所在目录**解析，解析结果不得越出该目录（`..` 越界 → `MARKET_INVALID`）。

注册表 JSON：

```json
{
  "schemaVersion": 1,
  "name": "DeepFin 示例插件市场",
  "updatedAt": "2026-12-27T05:30:00.000Z",
  "plugins": [
    {
      "id": "example-markdown-format",
      "name": "Markdown 书籍格式（示例插件）",
      "version": "1.0.0",
      "description": "……",
      "author": "DeepFin",
      "homepage": "https://github.com/Gen1us1337/DeepFin",
      "apiVersion": "1",
      "permissions": ["bookFormat"],
      "category": "示例插件",
      "available": true,
      "downloadUrl": "packages/example-markdown-format-1.0.0.zip"
    },
    {
      "id": "deepfin.pdf",
      "name": "PDF 解析插件",
      "version": "0.0.0",
      "description": "……占位……",
      "author": "DeepFin",
      "apiVersion": "1",
      "permissions": ["bookFormat"],
      "category": "格式解析",
      "available": false,
      "message": "PDF 解析插件尚未发布，当前仅占位；DeepFin 暂不支持直接导入 PDF。"
    }
  ]
}
```

| 字段 | 必填 | 说明 |
|---|---|---|
| `plugins`（顶层） | ✔ | 数组；缺失/非数组 → `MARKET_INVALID` |
| `schemaVersion` / `name` / `updatedAt` | 否 | 展示用；默认 `1` / `"插件市场"` / `null` |
| `plugins[].id` | ✔ | 匹配插件 id 规则；与条目对应插件包 manifest.id 一致 |
| `plugins[].name` | ✔ | 非空字符串 |
| `plugins[].version` | 否 | 字符串（默认 `0.0.0`） |
| `plugins[].description` / `author` / `homepage` / `category` / `apiVersion` / `permissions` | 否 | 展示；`permissions` 取字符串数组 |
| `plugins[].available` | 否 | 默认 `true`；`false` 表示占位/暂不可下载，`install` 返回 `PLUGIN_NOT_AVAILABLE`(409)，`message` 作为提示 |
| `plugins[].downloadUrl` | `available:true` 时必需 | `http(s)` 绝对地址，或相对注册表位置（URL 相对 / 本地目录相对）；空或非法 → `installable:false` |
| `plugins[].message` | 否 | 占位/不可用的提示文案 |

`GET /api/v1/market` 在条目的基础上附加：`installable`（是否可安装：可用且 downloadUrl 合法）、`installed`、`installedVersion`、`installedStatus`、`updateAvailable`（已安装版本 ≠ 市场版本）。列表失败优雅报错：`MARKET_UNAVAILABLE`(502) / `MARKET_INVALID`(502)，不影响 `GET /plugins` 等本地功能。

市场安装：`POST /api/v1/market/install { "id": "<条目 id>" }` → 下载（≤20MB，HTTP 失败/超时 → `PLUGIN_NOT_AVAILABLE`；文件缺失 → `PLUGIN_NOT_AVAILABLE` 404）→ `installZip`（`expectedId` 校验）→ 启用。重复安装 → `PLUGIN_INSTALL_FAILED`(409)。

---

## 6. 示例插件：`example-markdown-format`

位置：`examples/plugins/example-markdown-format/`（`manifest.json` + `index.mjs`），构建后 zip 位于 `examples/market/packages/example-markdown-format-1.0.0.zip`，市场条目 `example-markdown-format`。

- 激活：`activate(context)` 记录日志并 `registerBookFormat({ id:'markdown', name:'Markdown 文本', extensions:['md','markdown'], parse })`。
- 解析（`parseMarkdown`，插件自包含导出，便于单测）：
  - 可选 YAML 风格头（`---` 包围，读取 `title:` / `author:`）后跳过；
  - 第一个 `# 标题` 作为书名；`## 小节` 切分章节；书内再出现 `# 标题` 也作为新分章起点；
  - 首个章节标题之前的内容放入「卷首」并给出 warning；
  - 没有章节标题时整篇作为「正文」；内容原样保留（不做 Markdown 渲染）；空文档返回空章节并给 warning（导入时会被 `IMPORT_FAILED` 拒绝）。
- 安装后导入 `.md`：`POST /api/v1/books/import`（multipart 字段 `file`），`book.format = "markdown"`、`formatName = "Markdown 文本"`、`pluginId = "example-markdown-format"`。
- 测试覆盖：`tests/plugins.test.mjs`（安装/禁用/启用/卸载/重启自动加载、格式解析、市场安装、非法包与回滚）与 `tests/api.test.mjs`（经 API 安装后导入 Markdown）。

重新打包：

```powershell
npm run build:market      # 读取 examples/plugins/*/manifest.json，生成 zip 与 examples/market/registry.json
```

（脚本同时写入 `deepfin.pdf`、`deepfin.docx` 两个占位条目，`available:false`。）

---

## 7. PDF / DOCX 占位与未来插件

- 本里程碑**不做** PDF / DOCX 原生解析：导入 `.pdf` / `.docx` 返回 `415 FORMAT_PLUGIN_REQUIRED`，`details = { extension, formatName, pluginId: "deepfin.pdf" | "deepfin.docx", code: "PLUGIN_REQUIRED" }`，`message` 说明“需安装插件”，市场注册表有同名占位条目（`available:false`，点安装返回 `PLUGIN_NOT_AVAILABLE`）。
- 后续实现插件时：插件 id 建议沿用 `deepfin.pdf` / `deepfin.docx`，在 `activate` 中注册格式 `id` 可为 `pdf` / `docx`、扩展名 `["pdf"]` / `["docx"]`；同时 `contributes.bookFormats` 声明。启用后 `FormatRegistry` 命中该格式，`ImportService` 会自动走插件 `parse`；未注册时仍保持 `FORMAT_PLUGIN_REQUIRED` 提示。无需改动宿主导入路由。
- 也可发布新的插件条目（更新 `examples/market/registry.json` 或自建市场 URL）。

---

## 8. 编写新插件：步骤清单

1. 新建目录 `examples/plugins/<plugin-id>/`（或独立仓库），写 `manifest.json`（id/name/version/apiVersion/entry/permissions/contributes）。
2. 写入口 `index.mjs`，导出 `activate(context)`；调用 `context.registerBookFormat`；`parse(buffer, ctx)` 返回 `{chapters:[…]}`；代码自包含、离线、确定性、无副作用。
3. 本地开发可直接用 `PluginManager.installZip` 或起服务后通过 `POST /api/v1/plugins/upload` 安装 zip；用 `POST /api/v1/books/import` 导入样例文件验证。
4. 写自动化测试（参考 `tests/plugins.test.mjs`）：manifest 校验、解析样例、启用/禁用/卸载、冲突与失败回滚。
5. `npm run build:market` 生成 zip 与注册表；确认 `GET /api/v1/market` 中 `installable:true`，`POST /api/v1/market/install` 成功。
6. 按 `docs/STRUCTURE_GUIDE.md` 在 `structure/examples/` 等位置补文档；更新本文件（若规范有增补）。
7. 切勿在插件或示例中放入密钥、用户数据或真实书籍内容。

---

## 9. 当前限制与后续方向

- **无沙箱/无权限强制**：同进程 ESM，插件可见并可能操作宿主环境；`permissions` 仅展示。后续可改为 worker/子进程加载，宿主上下文接口保持不变（`registerBookFormat` 需要跨进程代理）。
- **无签名/无校验和/无自动更新**：市场条目信任由用户自担；`updateAvailable` 仅提示，更新需卸载再装；支持 HTTP(S) 注册表但不强制 HTTPS（本机文件也可），请只配置可信市场地址。
- **无插件设置页/自定义贡献点**：v1 只支持 `registerBookFormat`；`contributes` 其它字段会被保留但宿主不解释。
- **失败隔离的边界**：加载失败被隔离；但插件 `activate` 或 `parse` 成功后若在运行期自行抛错/崩溃，宿主只能按普通异常处理，进程级崩溃（如 `process.exit`）无法隔离——这是同进程模型的固有限制。
- **无取消/超时**：`activate` 与 `parse` 无超时保护；插件作者应避免阻塞/死循环。
- 打包/市场注册表构建目前只处理 `examples/plugins/` 下一层的插件目录；zip 使用 stored 压缩（体积略大，但实现简单可审计）。
