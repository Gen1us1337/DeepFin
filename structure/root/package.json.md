# package.json

## 职责
Node 包清单与脚本入口（name `deepfin`、version `0.1.0`、`"type":"module"`、`private:true`、PolyForm 非商业许可证标识）。**零第三方依赖**（无 `dependencies`/`devDependencies` 字段）；要求 Node ≥ 20。

## 导出与签名
非代码文件。脚本：

| script | 命令 | 说明 |
|---|---|---|
| `npm start` | `node server.js` | 启动本地服务（127.0.0.1:8787，可由设置/端口 env 改） |
| `npm test` | `node --test --test-concurrency=1` | 全量自动化测试（串行，隔离临时目录） |
| `npm run smoke:real` | `node tests/smoke/real-api.mjs` | 真实 API 小成本冒烟（读 `.env.local`，写 `tests/smoke/last-smoke-result.json`） |
| `npm run build:market` | `node scripts/build-market.mjs` | 打包示例插件、生成 `examples/market/registry.json` |

## 调用方式 / 参数 / 返回
`npm start` / `npm test` / 两个 `npm run …`；无自定义 CLI 参数。`engines.node = ">=20.0.0"`（开发环境 v26.15.1；生产依赖 `AbortSignal.any`、`fetch`、`node:test` 等 Node 18+ 能力，声明 ≥20 更稳妥）。

## 依赖
无 npm 依赖；仅 Node 标准库。`description` 字段写明项目定位与当前里程碑；`license` 字段为 `PolyForm-Noncommercial-1.0.0`，全文见 `LICENSE`。

## 数据流
不参与运行时数据流；测试/CI 通过脚本调用 `server.js`、`tests/`、`scripts/`、`tests/smoke/`。

## 示例
```powershell
npm test
npm start
npm run smoke:real
```

## 里程碑 2 增补
- `description` 更新为里程碑 2 范围；新增脚本 `"smoke:creative": "node tests/smoke/real-creative.mjs"`（真实创作引擎冒烟，不进 `npm test`）。
- `scripts` 现有：`start`、`test`（`node --test --test-concurrency=1`）、`smoke:real`、`smoke:creative`、`build:market`；仍为零依赖、`type:module`、Node ≥20、版本 0.1.0。

## 里程碑 3 增补（正式前端 + Electron 桌面应用）
- `description` 更新为里程碑 3 范围；新增 `"main": "electron/main.cjs"`（Electron 入口；`node server.js`/`npm test` 不读取它）；新增 `author`、`homepage`。
- `devDependencies`：`electron`（`^33.4.11`，选用在 Windows 10 1809/Server 2019 可运行且仍受支持的版本）与 `electron-builder`（`^26.18.0`）。仅开发/打包依赖；`npm test`、`node server.js` 不依赖 Electron。
- 新增脚本：
  - `"desktop": "node scripts/run-desktop.mjs"`（开发模式启动 Electron 壳；清除 `ELECTRON_RUN_AS_NODE`）
  - `"pack": "electron-builder --win --x64 --dir"`（仅生成 `dist/win-unpacked/`）
  - `"build:win": "node scripts/make-icon.mjs && electron-builder --win nsis portable --x64 && node scripts/build-launcher.mjs"`（图标 → 安装包/便携版 → 启动器；产物在 `dist/`）
  - `"launcher": "node scripts/build-launcher.mjs"`
  - `"smoke:ui": "node tests/ui/real-ui.mjs"`（真实浏览器 E2E + 截图）
  - `"smoke:desktop": "node tests/ui/desktop-smoke.mjs"`（打包后 .exe 真实启动自测）
- `build`（electron-builder 配置）：
  - `appId: com.gen1us.deepfin`、`productName: 知鱼 DeepFin`、`directories.output: dist`、`buildResources: build`；
  - `files`: `electron/**/*`、`src/**/*`、`public/**/*`、`examples/market/**/*`、`package.json`（**.env.local、data、tests、design、research、structure、docs 全部不打包**；无生产 node_modules 依赖）；
  - `asar: true`；`asarUnpack`: `src/**`、`public/**`、`examples/market/**`、`package.json`（解到 `app.asar.unpacked`，供 ESM 动态 import 与可写静态目录）；
  - `win.icon: build/icon.ico`、`win.target`: nsis x64 + portable x64；`npmRebuild:false`、`nodeGypRebuild:false`；
  - `nsis`: 非一键、可选安装目录、当前用户安装、桌面/开始菜单快捷方式「知鱼 DeepFin」、`artifactName: DeepFin-Setup-${version}.${ext}`、卸载不删数据；
  - `portable`: `requestExecutionLevel: user`、`artifactName: DeepFin-${version}-portable.${ext}`。
- `package-lock.json` 由 npm 生成并入库（锁定 devDependencies 版本，无密钥）；`node_modules/`、`dist/`、`.deepfin-userdata/`、`.deepfin-runtime/` 不入库。

---

## 里程碑 5 增补
- `scripts` 新增 `"smoke:art": "node tests/smoke/real-art.mjs"`（真实画图工坊冒烟：1 次 deepseek-flash 画面情节描述 + 1 张硅基流动真实生图；不进 `npm test`）。`electron-builder` 的 `build.files` 已包含 `public/**` 与 `src/**`，新前端模块与 `src/creation/artService.js` 自动入包，无需改打包配置；devDependencies/版本不变。

---

## 里程碑 6 增补
- `scripts` 新增 `"smoke:release": "node tests/smoke/real-release.mjs"`（发布前组合真实链路冒烟：真实分析/大纲/写章/场景描述 + 1 张真实生图 + 导出，非必要不跑；不进 `npm test`）。其余依赖/打包配置不变。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `version: "0.2.0"`（其余脚本/依赖/build 配置不变；未新增依赖；`package-lock.json` 根版本同步为 0.2.0）。本轮未重新打包 exe/dist。

---

## v0.2.0 阶段 2 增补
- 'scripts' 新增 '"smoke:chapter": "node tests/smoke/real-chapter-analysis.mjs"'；版本仍为 '0.2.0'（阶段 2 不升版本、不重新打包 exe）；'npm test' 脚本不变（113 用例）。

---

## v0.2.0 阶段 3 增补
- `scripts` 新增 `"smoke:keywords": "node tests/smoke/real-keywords-suggest.mjs"`（关键词找情节真实冒烟：本地关键词检索 0 模型调用 + 1 次 deepseek-flash AI 关键词建议；不计入 `npm test`）。
- `version` 仍为 `0.2.0`；本轮执行 `npm.cmd run build:win` 生成 v0.2.0 的便携版 `DeepFin-0.2.0-portable.exe`、安装包 `DeepFin-Setup-0.2.0.exe` 与启动器 `dist/知鱼 DeepFin.exe`（`dist/` 不入库）。`npm test` 脚本不变（现有 123 个用例）。`build`/devDependencies 未改。

---

## v0.2.1 增补
- `version: "0.2.1"`；`package-lock.json` 顶层与根包版本同步为 `0.2.1`；`scripts.launcher/DeepFinLauncher.cs` 程序集/文件版本更新为 `0.2.1.0`；`public/js/pages/settings.js` 版本兜底常量同步为 `'0.2.1'`。
- 自动化用例由 123 增至 **127**（`tests/chapter-analysis-v2.test.mjs` 13→16、`tests/models.test.mjs` 6→7；`tests/api.test.mjs`/`tests/projects-api.test.mjs` 版本断言改为 0.2.1）；`scripts` 无新增 npm 脚本（真实总评诊断脚本直接 `node tests/smoke/real-summarize-book.mjs --data <副本目录> --book <id> [--update-global] [--max-calls N]` 运行，不进 `npm test`）。
- 本轮按 `DESKTOP.md §12.2` 流程（本地 Electron 分发 + `scripts/build-launcher.mjs`）重新打包 v0.2.1，产物与 SHA256 见 `docs/RELEASE_NOTES_v0.2.1.md`；不推 GitHub、不建 Release。

## v0.3.0 增补
- version 升为 0.3.0（package-lock.json 根版本同步 0.3.0）；依赖/脚本不变（smoke 脚本仍由 node tests/smoke/real-token-saving.mjs 直接运行，未新增 npm script）。

## v0.3.1 增补
- version 升为 0.3.1（package-lock.json 根版本同步 0.3.1）；依赖/脚本不变。

## v0.3.2 增补
- version 升为 0.3.2（package-lock.json 根版本同步 0.3.2）；依赖/脚本不变。

---

## v0.4.0 增补
- `version` 由 0.3.2 升至 0.4.0（package.json / package-lock.json 根与 packages[""]）；无依赖/脚本变化。


---

### v0.4.1
- `version` 由 0.4.0 升至 0.4.1（package.json / package-lock.json 根与 packages[""]）；无依赖/脚本变化。



## v0.4.2 增补
- `version` 0.4.1 → **0.4.2**（`package-lock.json` 根/包两处同步）；scripts/build 配置不变。

## v0.5.0 增补
- version 0.5.0（package-lock 顶层与 packages[""].version 同步 0.5.0）；启动器 0.5.0.0、settings 兜底 0.5.0；依赖/脚本未变。

## v0.5.1 增补
- version 0.5.1（package-lock 顶层与 packages[""].version 同步 0.5.1）；启动器 0.5.1.0、settings 兜底 0.5.1、tests 版本断言 0.5.1；依赖/脚本未变。

## v0.5.2 增补
- version 0.5.2（package-lock 顶层与 packages[""].version 同步 0.5.2）；启动器 0.5.2.0；settings 兜底 0.5.2；tests 版本断言（api health、projects-api currentVersion/User-Agent）0.5.2；依赖/脚本未变。

## v0.5.3 增补
- `version` 0.5.2 → **0.5.3**（package-lock 同步）。scripts 未变（smoke:ui / smoke:desktop 等沿用；真实冒烟 `node tests/smoke/real-v053.mjs` 手动运行，不加 npm script）。

