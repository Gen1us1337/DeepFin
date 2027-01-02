# src/config/defaults.js

## 职责
定义 DeepFin 的默认设置（三层合并中的最低优先级）与枚举白名单、深合并/深拷贝工具。所有默认值集中于此，避免散落魔法值。

## 导出与签名
- `export const DEFAULT_SETTINGS`（冻结对象）：
  - `server:{ port: 8787 }`
  - `textModel:{ provider:'deepseek', baseUrl:'https://api.deepseek.com/v1', model:'deepseek-flash', proModel:'deepseek-v4-pro', apiKey:'' }`
  - `imageModel:{ provider:'siliconflow', baseUrl:'https://api.siliconflow.cn/v1', model:'Tongyi-MAI/Z-Image-Turbo', fallbackModel:'Kwai-Kolors/Kolors', apiKey:'' }`
  - `embedding:{ provider:'siliconflow', baseUrl:'https://api.siliconflow.cn/v1', model:'BAAI/bge-m3', apiKey:'' }`
  - `retrieval:{ mode:'auto', chunkTargetChars:7000, chunkMaxChars:10000, chunkOverlapChars:350, exampleLimit:8 }`
  - `apiToken:{ enabled:false, token:'' }`、`autoUpdateCheck:true`、`theme:'light'`
  - `market:{ registryUrl:'examples/market/registry.json' }`
  - `analysis:{ temperature:0.2, maxMapRetries:1, updateGlobalByDefault:true }`
  - `security:{ maxImportBytes: 50*1024*1024, maxJsonBytes: 2*1024*1024 }`
- `export const ENUMS`（冻结）：`theme:['light','dark','system']`、`'retrieval.mode':['auto','local','vector']`、`'embedding.provider':['siliconflow','custom','local']`。
- `export function cloneSettings(value) -> any` — JSON 深拷贝（仅用于纯 JSON 数据）。
- `export function deepMerge(base, override) -> any` — 普通对象递归合并；数组/标量/`null` 直接替换（拷贝）；`override===undefined` 返回 base 拷贝。
- 注意：默认 `DEFAULT_SETTINGS` 是冻结对象，`deepMerge` 不会修改入参。

## 调用方式 / 参数 / 返回
```js
import { DEFAULT_SETTINGS, deepMerge } from './defaults.js';
const merged = deepMerge(DEFAULT_SETTINGS, { textModel: { model: 'x' } }); // 深合并，不改 DEFAULT_SETTINGS
```
`SettingsStore.getEffective()` = `deepMerge(deepMerge(DEFAULT_SETTINGS, envLayer), saved)`。

## 依赖
无内部/外部依赖。被 `config/settings.js` 与 `tests/settings.test.mjs` 使用；新增设置项时必须同时更新 `sanitizeSettingsPatch`、`docs/API.md` 与 `docs/ARCHITECTURE.md`、可能还有 `docs/DEVELOPMENT.md`。

## 数据流
纯数据定义；无 I/O。

## 示例
```js
deepMerge({ a: { b: 1, c: [1] } }, { a: { c: [2] } }) // { a: { b: 1, c: [2] } }
cloneSettings(DEFAULT_SETTINGS).theme // 'light'
```

## 限制 / 备注
`autoUpdateCheck` 只有默认值与设置校验，不触发任何网络行为（刻意为之，避免遥测/意外外联）。默认模型名来自 `.env.local` 的既有配置约定；改动默认值属于产品决策。

## 里程碑 2 增补
- 新增 `imageModel.characterSize: '1024x1536'`（人物立绘默认尺寸，被上游 400 拒绝时自动尝试其它尺寸）。
- 新增 `personaReport: { enabled: false, personaId: 'default' }` 与 `personaChat: { enabled: false, personaId: 'default' }` 两个独立口吻开关（报告口吻 / 对话口吻）。
- 新增 `creation: { autoStoryBible: true, autoConsistency: true }`（仅控制全自动连写每章写后的自动步骤）。
- `security.maxImageBytes: 8 * 1024 * 1024`（形象图上传/生成落盘上限）。
- 其余默认项不变；设置合并顺序仍为 defaults ← env ← data/settings.json。

## v0.2.0 阶段 1 增补
### 增补（v0.2.0）
- 导入 `buildDefaultTaskModels`；`DEFAULT_SETTINGS` 新增：
  - `channels: []`（旧无 channels 时由迁移函数在 effective 中生成，默认不落盘）
  - `taskModels: buildDefaultTaskModels()`（15 个任务，全部 `{channelId:null, model:null, thinking:'auto', fallbackModel:null}`）
- `ENUMS` 新增 `'channels.provider': ['deepseek','siliconflow','openrouter','openai','custom']`；`theme` 仍 `['light','dark','system']`。
- 旧字段 `textModel/imageModel/embedding` 全部保留（迁移来源 + 兼容）。

---

## v0.2.0 阶段 2 增补（analysis 默认值 + ENUMS）
- 导入 'DEFAULT_CLICHE_WORDS'（'taste/clicheWords.js'，实际 99 词；早期文档写 96 词为口径差异，以源码为准）。
- 'analysis' 新增：'defaultMode:'chapter''、'shortMerge:{enabled:true, threshold:1500, maxBatchChars:6000}'、'concurrency:3'、'styleMetrics:true'、'styleFit:false'、'clicheWords:[...DEFAULT_CLICHE_WORDS]'；保留 'temperature:0.2'、'maxMapRetries:1'、'updateGlobalByDefault:true'。
- 'ENUMS' 新增 ''analysis.defaultMode': ['chapter','whole']'。
- 'taskModels' 默认由 'buildDefaultTaskModels()' 生成（现 16 个任务，含 'style.fit'）。

## v0.3.0 增补（分批发送 / 精简上下文 / 引文降级）
- analysis 默认新增：batch: { enabled: true, maxChapters: 4, maxChars: 9000 }（取代旧 shortChapterMerge）；slimContext: true（逐章/总评固定前缀只注入精简画像与补充 ≤420/300 字）；lenientQuoteDegrade: true（逐章引文/字段校验失败本地降级，不整章重试）。
- 默认不再包含 shortMerge；旧 saved shortMerge 由 SettingsStore._composeEffective/update 迁移为 batch。
- 逐章默认抽取仍为 defaultMode:'chapter'、concurrency:3、styleMetrics:true、styleFit:false；S4 clicheWords 默认词表不变。

## v0.5.3 增补
- `creation: { autoStoryBible: false, autoConsistency: true, prevChapterContext: 'full' }`：
  - `autoStoryBible` 默认改为 false（历史设置若为 true 也不再自动跑；自动连写不再自动更新圣经/摘要，改故事圣经抽屉手动全量更新）。
  - `autoConsistency` 默认保持 true（自动连写在后台队列自检）。
  - `prevChapterContext` 新增：`'full'`（默认，上一章全文）/ `'handoff'`（续写交接卡，省 token，无效回退全文）。

