# tests/settings.test.mjs

## 职责 / 覆盖范围
配置与密钥保护测试（5 个用例）：`parseEnvText`/`buildEnvLayer` 映射；`SettingsStore` 三层优先级（defaults ← env ← saved）、公开视图掩码（不含明文、`apiKeyMasked`）、`isTextModelConfigured`；密钥更新语义（省略/`__KEEP__` 保留、新值覆盖 env、空串清空并覆盖 env）、持久化文件不含 env 密钥；`apiToken` 校验（≥8 位无空白、启用需 token、公开视图不泄露）；设置校验失败路径（未知节/枚举/URL/端口/未知键/跨字段）；损坏的 `settings.json` 备份重置与 logger 脱敏注册。

## 关键断言
- `pub.textModel.apiKey === ''`、`apiKeyConfigured === true`、`apiKeyMasked === 'sk-****3456'`；整个响应 JSON 不包含 env 密钥明文。
- `saved` 文件（`data/settings.json`）只含显式保存的键：env 密钥不写入；`apiKey: ''` 会写入（用于覆盖 env）。
- `await store.update({ apiToken: { enabled: true } })` 无 token → `VALIDATION_ERROR`；启用后 `tokenConfigured:true`、`tokenMasked`、`token:''`。
- `sanitizeSettingsPatch` 直接抛错的各字段；`store.update` 跨字段（`chunkMaxChars < chunkTargetChars`）失败不落盘。
- 损坏文件被重命名为 `settings.json.corrupt-*`；真实 `createLogger` 输出经 `addSecret` 脱敏（不含密钥原文）。

## 调用方式 / 依赖
`node --test tests/settings.test.mjs`；依赖 `node:test`、`node:assert/strict`、`node:fs/promises`、`./helpers.mjs`（`makeTempDir`、`silentLogger`；加载即关闭 fsync）、`../src/config/*`、`../src/core/{logger,atomic}.js`。临时目录 `tests/.tmp/settings*` 用后删除。

## 数据流
构造 `SettingsStore`（读/写临时 `settings.json`）→ 调用 `getEffective/getPublic/update` → 断言内存与磁盘内容；logger 用例用字符串流捕获输出。

## 示例
```js
const store = new SettingsStore({ filePath, env: { LLM_API_KEY: 'sk-env-secret-123456' }, logger: silentLogger });
await store.ready();
const pub = store.getPublic();   // 不包含明文密钥
```

## 限制 / 备注
测试使用假密钥（`sk-env-secret-…` 等），不是真实凭据；不读取 `.env.local`。`settings.test.mjs` 中 `await fsp.readFile(file)` 断言“明文只在本地 settings.json（预期）”仅针对显式保存的新 token，不是 env 密钥。
