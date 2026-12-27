# structure 文档规范（docs/STRUCTURE_GUIDE.md）

知鱼 DeepFin 要求**代码与结构文档同步**：每个代码、配置、脚本、测试、示例与静态资源文件，都在 `structure/` 下有一份对应的 Markdown 说明；项目根目录 `structures.md` 是总索引与总说明。

## 1. 目录映射与文件命名

| 源文件位置 | structure 文档位置 | 示例 |
|---|---|---|
| `src/core/*.js` | `structure/core/<文件名>.md` | `src/core/http.js` → `structure/core/http.js.md` |
| `src/config/*.js` | `structure/config/<文件名>.md` | `structure/config/settings.js.md` |
| `src/books/*.js` | `structure/books/<文件名>.md` | — |
| `src/storage/*.js` | `structure/storage/<文件名>.md` | — |
| `src/plugins/*.js` | `structure/plugins/<文件名>.md` | — |
| `src/models/*.js` | `structure/models/<文件名>.md` | — |
| `src/retrieval/*.js` | `structure/retrieval/<文件名>.md` | — |
| `src/taste/*.js` | `structure/taste/<文件名>.md` | — |
| `src/creation/*.js` | `structure/creation/<文件名>.md` | 里程碑 2：创作引擎 |
| `src/update/*.js` | `structure/update/<文件名>.md` | 里程碑 2：更新检查 |
| `src/api/*.js` | `structure/api/<文件名>.md` | `structure/api/routes.js.md` |
| `src/app.js` | `structure/app/app.js.md` | — |
| `server.js`、`package.json`、`.gitignore`、`LICENSE`、`start.bat` | `structure/root/<名>.md`；dotfile 去掉前导点 | `.gitignore` → `structure/root/gitignore.md`；`server.js` → `structure/root/server.js.md` |
| `public/*`（根静态资源） | `structure/public/<文件名>.md` | `structure/public/index.html.md`、`styles.app.css.md`、`favicon.svg.md` |
| `public/js/*.js` | `structure/public/js/<文件名>.md` | `structure/public/js/api.js.md`、`app.js.md` |
| `public/js/pages/*.js` | `structure/public/js/pages/<文件名>.md` | `structure/public/js/pages/settings.js.md` |
| `electron/*.cjs` | `structure/electron/<文件名>.md` | `structure/electron/main.cjs.md`、`preload.cjs.md` |
| `examples/plugins/<id>/`（manifest + 入口 + 打包 zip） | `structure/examples/<插件 id>.md`（一份覆盖该插件全部文件与 zip） | `structure/examples/example-markdown-format.md` |
| `examples/market/registry.json` + `packages/*.zip` | `structure/examples/market.md` | — |
| `scripts/*.mjs` | `structure/scripts/<文件名>.md` | `structure/scripts/build-market.mjs.md`、`make-icon.mjs.md`、`run-desktop.mjs.md`、`build-launcher.mjs.md` |
| `scripts/launcher/*.cs`（启动器源码） | 归并在 `structure/scripts/build-launcher.mjs.md`（同一小节说明 C# 入口、参数与退出码） | — |
| `tests/**`（helpers、测试、冒烟脚本、示例文本） | `structure/tests/<文件名>.md` | `structure/tests/helpers.mjs.md`、`smoke-real-api.md`、`frontend-api.test.mjs.md` |
| `tests/ui/*.mjs`（CDP 驱动、浏览器 E2E、桌面 exe 自测） | `structure/tests/ui/<文件名>.md` | `structure/tests/ui/real-ui.mjs.md`、`desktop-smoke.mjs.md` |

**豁免范围**（不单文件建 structure 说明）：`docs/*.md`、`README.md`、`structures.md`（本索引自身）、`structure/**/*.md`、`design/**`、`research/**`（只读基线资料，在 `structures.md` 中说明）、`data/**`（本地运行时数据，不入库）、`node_modules/**`、`tests/.tmp/**`、`dist/**`（桌面构建产物，gitignore）。由脚本生成的 `examples/market/packages/*.zip` 归并在 `structure/examples/market.md` 与对应插件文档里；`examples/market/registry.json` 同样归并在 `market.md`；`build/icon.ico` 与 `build/icon.png` 为 `scripts/make-icon.mjs` 的生成物，归并在 `structure/scripts/make-icon.mjs.md`；`docs/screenshots/*.png` 为自测截图（随 docs 豁免）；`package-lock.json` 在 `structure/root/package.json.md` 中说明（npm 生成物）；`tests/smoke/last-*` 为 gitignore 的自测结果，不建 structure 文档。

## 2. 每份文档的必填小节

按顺序使用以下二级标题（小文件可合并小节，但内容必须齐全）：

1. **职责** — 该文件解决什么问题、在系统中的位置、明确的“不做什么”。
2. **导出与签名** — 所有导出（函数、类、方法、常量）及签名（参数、默认值、返回、抛出的错误码）。类要列出公开方法；私有辅助函数简述即可。
3. **调用方式与参数/返回** — 典型调用示例（代码块）与关键参数/返回值字段说明（表格或列表）；HTTP 路由要写“方法 + 路径 + 响应包裹”。
4. **依赖** — 依赖的模块（内部相对路径/Node 内置模块）与外部服务（DeepSeek、硅基流动、文件系统、`data/` 目录等）；说明被谁调用（上游调用方）。
5. **数据流** — 输入从哪来、经过哪些步骤、写到哪里、发出哪些事件/响应；涉及任务/并发/锁/错误处理的要写明。
6. **示例** — 最小可运行示例（`node --input-type=module`、`fetch` 调用、或测试中的用法）；可与“调用方式”合并。

写作约定：

- 用简体中文；路径用仓库相对路径（`src/...`、`data/...`）；**禁止**写入密钥、真实用户数据、个人绝对路径（如 `C:\Users\…`）与本机用户名。
- 文档描述“当前实现”，不要写未实现的功能；已知限制写在末尾“限制 / 备注”小节（可选）。
- 引用其他文档用相对链接（如 `../../docs/API.md`）。
- 函数签名必须与代码一致；改了签名/行为/错误码就要改 md；不再存在的文件要删除对应 md 并更新 `structures.md`。

## 3. 模板

```markdown
# src/example/foo.js

## 职责
一句话说明；在系统中的位置；不做什么。

## 导出与签名
- `export function foo(a, b = 1) -> number` — 说明。
- `export class Bar` — `new Bar({ ... })`；方法 `run(x) -> Promise<Result>`。

## 调用方式 / 参数 / 返回
```js
import { foo } from '../src/example/foo.js';
const n = foo(1);
```
| 参数 | 类型 | 说明 |
|---|---|---|

## 依赖
- 内部：`../core/errors.js`（错误码）
- 外部：`data/examples.json` 读写
- 调用方：`src/app.js`

## 数据流
输入 → 校验 → 处理 → 落盘/返回/事件。

## 示例
最小示例或测试引用（`tests/xxx.test.mjs`）。

## 限制 / 备注
已知限制或后续事项（可选）。
```

## 4. 同步流程

1. **新建文件时**：同时创建对应 md（先写职责/签名草案，再补全）。
2. **修改文件时**：检查导出签名、参数/返回、错误码、依赖、数据流是否变化，逐项更新 md。
3. **重命名/移动/删除时**：同步移动/删除 md、更新 `structures.md` 索引与所有引用链接。
4. **收尾时**：维护根 `structures.md` 的总说明、类别统计与本轮变更摘要（见 §5）。
5. 提交前可用一个简单检查确认 `src/`、`public/`、`scripts/`、`examples/`、`tests/`（除豁免）下每个文件都有 md；`structures.md` 链接有效。

## 5. `structures.md` 维护

- 位于项目根目录；内容：项目名与一句话说明、文档约定、目录映射、**按类别分组的全部 structure 文档索引**（每个链接后跟一句话职责）、文档（`docs/` 与基线资料）索引、本轮变更摘要/统计、维护规则。
- 每次里程碑收尾或新增/删除文件类别时更新；链接使用相对路径（`structure/...`）。
- 索引条目与 md 文件一一对应，不列失效链接；生成物 zip/registry 在对应条目中说明。

## 6. 检查清单

- [ ] 每个新增/修改的代码、配置、脚本、测试、示例、静态资源都有对应 md。
- [ ] 每份 md 包含：职责、导出与签名（或测试范围/断言）、调用方式、参数/返回、依赖、数据流、示例。
- [ ] 签名、错误码、路径、锁 key、事件频道与实现一致。
- [ ] 没有密钥、用户数据、个人绝对路径。
- [ ] `structures.md` 索引已更新且链接有效。
- [ ] `docs/API.md`、`docs/PLUGINS.md`、`docs/ARCHITECTURE.md` 中受影响的说明已同步。
