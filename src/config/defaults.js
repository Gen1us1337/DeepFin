import { buildDefaultTaskModels } from '../models/taskCatalog.js';
import { DEFAULT_CLICHE_WORDS } from '../taste/clicheWords.js';

/**
 * DeepFin 默认设置（最低优先级）。合并顺序：
 *   defaults.js ← .env.local 映射 ← data/settings.json（UI 保存优先）
 */
export const DEFAULT_SETTINGS = Object.freeze({
  server: { port: 8787 },
  // v0.2.0：多提供商通道 + 按任务模型分配。旧 textModel/imageModel/embedding 保留兼容；
  // 首次加载 channels 为空且 saved 未显式提供 channels 时，由旧字段自动迁移（见 models/taskCatalog.js）。
  channels: [],
  taskModels: buildDefaultTaskModels(),
  textModel: {
    provider: 'deepseek',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
    proModel: 'deepseek-v4-pro',
    apiKey: '',
  },
  imageModel: {
    provider: 'siliconflow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Tongyi-MAI/Z-Image-Turbo',
    fallbackModel: 'Kwai-Kolors/Kolors',
    characterSize: '1024x1536', // 人物立绘默认尺寸（被上游拒绝时自动降级尝试其它尺寸）
    apiKey: '',
  },
  embedding: {
    provider: 'siliconflow', // siliconflow | custom | local
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'BAAI/bge-m3',
    apiKey: '',
  },
  retrieval: {
    mode: 'auto', // auto | local | vector
    chunkTargetChars: 7000,
    chunkMaxChars: 10000,
    chunkOverlapChars: 350,
    exampleLimit: 8,
  },
  apiToken: { enabled: false, token: '' },
  autoUpdateCheck: true,
  theme: 'light',
  // 口吻开关：只影响 AI 说话口吻，不改分析数据/结论/小说正文
  personaReport: { enabled: false, personaId: 'default' },
  personaChat: { enabled: false, personaId: 'default' },
  market: { registryUrl: 'examples/market/registry.json' },
  analysis: {
    temperature: 0.2,
    maxMapRetries: 1,
    updateGlobalByDefault: true,
    // v0.3.0：逐章分析（默认）/ 整本分析；分批发送（替代旧短章合并）；并发；S1/S5 开关；S4 套路词表
    defaultMode: 'chapter', // chapter | whole
    batch: { enabled: true, maxChapters: 4, maxChars: 9000 }, // 分批发送：每批最多 4 章 / 9000 字（maxChapters=1 等价逐章）
    concurrency: 3, // 1~4
    styleMetrics: true, // S1 文笔硬指标（纯本地）
    styleFit: false, // S5 文风贴合度自评（style.fit 任务）
    clicheWords: [...DEFAULT_CLICHE_WORDS],
    slimContext: true, // v0.3.0：精简固定上下文（减少每章重复发送；省 token）
    lenientQuoteDegrade: true, // v0.3.0：引文校验失败本地降级（不因引文坏而重试整章；默认开）
  },
  // 创作引擎：章节写完后是否自动跑一致性自检 / 更新故事圣经与滚动摘要
  creation: {
    autoStoryBible: false, // v0.5.3：自动写后更新圣经已取消（旧设置 true 也不再自动跑）；改为故事圣经抽屉手动全量更新
    autoConsistency: true,
    prevChapterContext: 'full', // v0.5.3：'full' = 上一章全文（默认）；'handoff' = 续写交接卡（省 token，无效回退全文）
  },
  security: {
    maxImportBytes: 50 * 1024 * 1024,
    maxJsonBytes: 2 * 1024 * 1024,
    maxImageBytes: 8 * 1024 * 1024,
  },
});

export const ENUMS = Object.freeze({
  theme: ['light', 'dark', 'system'],
  'analysis.defaultMode': ['chapter', 'whole'],
  'retrieval.mode': ['auto', 'local', 'vector'],
  'embedding.provider': ['siliconflow', 'custom', 'local'],
  'channels.provider': ['deepseek', 'siliconflow', 'openrouter', 'openai', 'custom'],
});

/** 深拷贝（设置对象仅含 JSON 数据）。 */
export function cloneSettings(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 递归合并普通对象；数组与标量直接替换。 */
export function deepMerge(base, override) {
  if (override === undefined) return cloneSettings(base);
  if (override === null || typeof override !== 'object' || Array.isArray(override)) return cloneSettings(override);
  if (base === null || typeof base !== 'object' || Array.isArray(base)) return cloneSettings(override);
  const out = cloneSettings(base);
  for (const [key, value] of Object.entries(override)) {
    out[key] = key in out ? deepMerge(out[key], value) : cloneSettings(value);
  }
  return out;
}