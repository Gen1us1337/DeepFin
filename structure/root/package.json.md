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
