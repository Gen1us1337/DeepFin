# src/config/settings.js

## 职责
设置的持久化、校验、三层合并与密钥保护：`DEFAULT_SETTINGS` ← `.env.local` 映射（env 层）← `data/settings.json`（保存层，优先）。对外只输出“是否已配置 + 掩码”的公开视图；密钥语义为“省略/`__KEEP__` 保留、空串清空（覆盖 env）、非空设置新值”。

## 导出与签名
- `export const SECRET_FIELDS` — `[['textModel','apiKey'],['imageModel','apiKey'],['embedding','apiKey'],['apiToken','token']]`。
- `export function buildEnvLayer(env = {}) -> object` — 映射：`LLM_BASE_URL || DEEPSEEK_BASE_URL`、`LLM_API_KEY || DEEPSEEK_API_KEY`、`LLM_MODEL`、`LLM_MODEL_PRO` → `textModel{baseUrl,apiKey,model,proModel}`；`IMAGE_BASE_URL/API_KEY/MODEL/MODEL_FALLBACK` → `imageModel`；`EMBEDDING_BASE_URL/API_KEY/MODEL/PROVIDER` → `embedding`；`PORT`（1–65535 整数）→ `server.port`；`MARKET_REGISTRY_URL` → `market.registryUrl`。空字符串不进入层。
- `export function sanitizeSettingsPatch(patch) -> object` — 校验并返回清洗后的补丁（只保留已知节/字段；非法抛 `VALIDATION_ERROR`，`details.field` 为具体字段）：
  - 允许节：`server, textModel, imageModel, embedding, retrieval, apiToken, market, analysis, security`，标量 `autoUpdateCheck, theme`；未知项报错。
  - 校验规则摘要：url 必须 http(s) 或空；字符串上限（provider 40 / model 200 / apiKey 500 / registryUrl 2000 等）；`retrieval` 数值区间；`apiToken.token` 非空时 ≥8 位且无空白；`analysis.temperature 0–1.5`、`maxMapRetries 0–3`；`security` 范围；`theme`/`mode`/`provider` 枚举。
- `export class SettingsStore`
  - `constructor({ filePath, env = {}, defaults = DEFAULT_SETTINGS, logger })` — 计算 env 层；异步加载 `filePath`（损坏时备份为 `filePath.corrupt-<ts>` 并 warn，重置 saved `{}`）；`_ready` Promise。
  - `ready() -> Promise<void>` / `async ready()` — 等待初始化完成。
  - `getEffective() -> object` — 完整生效设置（**含明文密钥，禁止直接返回客户端/打日志**）。
  - `getSecrets() -> string[]` — 生效密钥中长度 ≥6 的值（用于注册日志脱敏）。
  - `getPublic() -> object` — 公开视图：`cloneSettings(effective)` 后把密钥字段替换为 `''` 并附 `apiKeyConfigured/apiKeyMasked`（`apiToken` 为 `tokenConfigured/tokenMasked`）。
  - `update(patch) -> Promise<object>` — 串行锁内：`sanitizeSettingsPatch` → 合并进 saved（密钥：`__KEEP__` 跳过；`''` 写空串覆盖 env；非空写新值；非密钥直接写）→ 计算 effective 并做跨字段校验（`chunkMaxChars ≥ chunkTargetChars`、`chunkOverlapChars < chunkTargetChars`、启用 apiToken 时 token 必须 ≥8 位）→ 原子写 `filePath`（保存层，不含 env 层键）→ 更新内存 → 重新注册密钥脱敏 → 返回公开视图。失败不落盘。
  - `isTextModelConfigured() -> boolean` — `effective.textModel` 的 baseUrl+apiKey+model 均非空。
  - 内部：`_registerSecrets()`（调用 `logger.addSecret`）、`_crossValidate(effective)`。

## 调用方式 / 参数 / 返回
```js
const settings = new SettingsStore({ filePath: 'data/settings.json', env: process.env, logger });
await settings.ready();
const pub = settings.getPublic();        // 可安全响应/记录
const eff = settings.getEffective();     // 仅服务端内部（适配器）使用
await settings.update({ theme: 'dark', textModel: { apiKey: '…' } }); // 返回新的公开视图
```
密钥字段：`textModel.apiKey`、`imageModel.apiKey`、`embedding.apiKey`、`apiToken.token`。

## 依赖
`./defaults.js`、`../core/atomic.js`（`readJson/atomicWriteFile/ensureDir`）、`../core/errors.js`、`../core/logger.js`（`maskSecret`）；Node `fs/promises`、`path`。被 `app.js`（单例）与模型适配器、`market.js`、`analyzer.js`、`globalTaste.js`、路由使用；测试 `tests/settings.test.mjs`。

## 数据流
启动：读 `data/settings.json` → `saved`；写入：`PUT /settings` → 路由 `readJsonBody` → `SettingsStore.update` → 清洗/跨字段校验 → 原子写 saved 层 → 适配器下次 `getEffective()` 读到新值（即时生效；`server.port` 需重启）。env 层的密钥不会写入 `settings.json`（除非通过 update 显式设置新值/空串）。

## 示例
```js
await settings.update({ textModel: { apiKey: '__KEEP__' } }); // 保持原值
await settings.update({ textModel: { apiKey: '' } });         // 清空（覆盖 env）
settings.getPublic().textModel.apiKey;                        // 恒为 ''
settings.getPublic().textModel.apiKeyMasked;                  // 如 'sk-****3456'
```

## 限制 / 备注
`getPublic()` 的 `apiKeyMasked` 对长度 ≤8 的密钥返回 `****`。`update` 只保存补丁涉及的节到 `data/settings.json`（其余仍来自 env/默认值）。`getEffective()` 的明文密钥在内存中；任何调试打印请使用 `getPublic()`。文件被外部手工改坏时，启动会备份并重置（会丢设置，需重新填写密钥）。

## 里程碑 2 增补
- 允许新设置节：`creation`、`personaReport`、`personaChat`；`imageModel` 增加 `characterSize` 校验（`^\d{2,5}x\d{2,5}$`）；`security` 增加 `maxImageBytes`（1024..50MB）。
- 局部校验函数 `checkImageSize`、`checkPersonaSwitch(section, rawValue)`：`enabled` 必须布尔；`personaId` 为 1..64 非空字符串（`'default'` 或 `p_…`；存在性由 PersonaService 运行时解析，不存在回落默认并标 fallbackToDefault）；未知键报 `VALIDATION_ERROR`。
- 设置更新语义（密钥省略/__KEEP__/空串清空）与公开视图（密钥掩码）不变；`personaReport/personaChat/creation` 非密钥，原样回显。
- `autoUpdateCheck` 现在真正控制更新检查（见 `structure/update/updateChecker.js.md`）。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- `sanitizeSettingsPatch` 允许节新增 `channels`（数组 ≤20；字段 id/name/provider/baseUrl/apiKey/models；模型 id 唯一、能力非空/自动推断、thinking 布尔；apiKey 可省略保留）、`taskModels`（键必须为 15 个任务 id；字段 channelId/model/thinking/fallbackModel；值校验枚举/长度）。
- `SettingsStore._composeEffective(saved) -> effective`：defaults ← env ← saved；若 `saved` 无数组 `channels` 且生效通道为空 → `buildMigratedChannels(eff)` 注入迁移通道；补全缺失 taskModels；迁移时把旧 `imageModel.fallbackModel` 写入 `taskModels["image.generate"].fallbackModel`（仅当 saved 无 taskModels）。
- `getEffective()` 调 `_composeEffective(this.saved)`；`getSecrets()` 额外收集 `channels[].apiKey`（长度≥6）用于日志脱敏；`getPublic()` 对每个通道：`apiKey:''` + `apiKeyConfigured/apiKeyMasked`。
- `_crossValidate(effective)` 末尾调用 `validateAllTaskAssignments(effective)` → 保存时即可抛出 `MODEL_CAPABILITY_MISMATCH` / `MODEL_CHANNEL_NOT_FOUND` / `MODEL_NOT_FOUND`。
- `update(patch)`：处理 `channels` 整表替换——按 id 保留旧 Key（省略/`'__KEEP__'`），空串清空，新值覆盖；无 id 用 `newId('ch',4)` 生成并去重；其余节合并逻辑不变；校验使用 `_composeEffective(nextSaved)`。
- 旧 `isTextModelConfigured()` 保留（仅旧字段判断，供旧测试/兼容）；新代码应以模型解析器为准。
### 示例
```js
await settings.update({ channels: [{ id:'ch_a', name:'DeepSeek', provider:'deepseek', baseUrl:'https://api.deepseek.com/v1', apiKey:'__KEEP__', models:[{id:'deepseek-flash',capabilities:['text']}] }] });
// 公开视图 channels[0].apiKey === ''，apiKeyMasked 形如 sk-****xxxx
```

---

## v0.2.0 阶段 2 增补（analysis 校验 / 嵌套部分更新）
- 'sanitizeSettingsPatch' 的 'analysis' 分支新增：'defaultMode'（ENUMS）、'shortMerge {enabled:boolean, threshold:int 200–10000, maxBatchChars:int 1000–30000}'（未知子键报错）、'concurrency:int 1–4'、'styleMetrics:boolean'、'styleFit:boolean'、'clicheWords: 字符串数组（≤300 条；每条 trim 后非空 ≤30 字；去重保序）'；其余未知键仍报错。
- '_crossValidate'：'analysis.shortMerge.threshold > maxBatchChars' → 'VALIDATION_ERROR'（'details.field' 缺省，message 指明两项）；其余旧校验不变（'chunk*'、apiToken、'validateAllTaskAssignments' 现覆盖 16 个任务）。
- 'update()'：'section==='analysis' && key==='shortMerge'' 且值为普通对象时改为「与已保存 shortMerge 合并」（切换 enabled 不重置已保存阈值/上限）；其他键保持整体替换语义。响应仍为 'getPublic()'（无明文密钥）。
- '_composeEffective' 的 'eff.taskModels' 补齐循环自动为新增的 'style.fit' 注入默认 '{channelId:null,model:null,thinking:'auto',fallbackModel:null}'（旧 settings 无需迁移）。
- 测试：'tests/chapter-analysis-v2.test.mjs'（非法并发/阈值/词条 400，默认值断言）、'tests/settings.test.mjs'、'tests/model-channels.test.mjs'（16 任务）。

## v0.3.0 增补（校验 / 迁移 / 嵌套部分更新）
- sanitizeSettingsPatch 校验 analysis.batch：enabled bool；maxChapters 整数 1–10；maxChars 整数 3000–20000；未知子键报 VALIDATION_ERROR。仍接受旧 analysis.shortMerge 提交（enabled bool、threshold 200–10000、maxBatchChars 1000–30000）以兼容旧客户端。
- _composeEffective：默认值 ← env ← saved 合并；若 saved 存在旧 analysis.shortMerge 且无 batch，推导 batch={enabled:旧 enabled, maxChapters:4, maxChars: clamp(旧 maxBatchChars,3000,20000)}；删除 eff.analysis.shortMerge。若 saved.migrations.v030 !== true 且已有 saved.taskModels，则强制 taste.map.thinking='off'（其它任务不动）。
- update(patch)：旧 shortMerge patch 自动转成 batch patch（保留 enabled 与 maxChars，maxChars 夹取）；batch 支持嵌套部分更新（只改 maxChapters 不丢自定义 maxChars）；首次保存写 migrations.v030=true，并把旧 saved taste.map 设 off；若本次 patch 显式提供 taste.map.thinking 则以用户为准。之后不再强制覆盖 taste.map。
- _crossValidate 移除旧短章阈值与 maxBatchChars 检查；批次范围由 sanitize 校验。tests/settings.test.mjs 沿用，新增断言在 tests/token-saving.test.mjs、tests/ui/real-ui.mjs、tests/chapter-analysis-v2.test.mjs。

## v0.5.3 增补
- settings 校验的 `creation` 分支新增 `prevChapterContext`：只接受 `'full'` 或 `'handoff'`，其余 400（invalid 字段 `creation.prevChapterContext`）；仍接受 `autoStoryBible`、`autoConsistency` 布尔。PUT /settings 部分更新与 getEffective 合并沿用既有逻辑。

