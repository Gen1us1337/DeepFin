import { AppError, ErrorCodes } from '../core/errors.js';

/** 模型能力标签（顺序即 UI 展示顺序）。 */
export const MODEL_CAPABILITIES = Object.freeze(['text', 'image', 'embedding']);

/** 思考强度档位（auto = 不传参数，跟随模型/服务端默认）。 */
export const THINKING_LEVELS = Object.freeze(['auto', 'off', 'low', 'high', 'max']);

/** 提供商预设（仅用于 UI 建议与迁移命名；通道始终允许自定义 baseUrl）。 */
export const PROVIDER_PRESETS = Object.freeze([
  {
    id: 'deepseek', name: 'DeepSeek 官方', baseUrl: 'https://api.deepseek.com/v1', supportsThinking: true,
    defaultModels: [
      { id: 'deepseek-flash', capabilities: ['text'], thinking: true },
      { id: 'deepseek-v4-pro', capabilities: ['text'], thinking: true },
    ],
  },
  {
    id: 'siliconflow', name: '硅基流动', baseUrl: 'https://api.siliconflow.cn/v1', supportsThinking: false,
    defaultModels: [
      { id: 'Tongyi-MAI/Z-Image-Turbo', capabilities: ['image'], thinking: false },
      { id: 'Kwai-Kolors/Kolors', capabilities: ['image'], thinking: false },
      { id: 'BAAI/bge-m3', capabilities: ['embedding'], thinking: false },
    ],
  },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', supportsThinking: true, defaultModels: [] },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', supportsThinking: true, defaultModels: [] },
  { id: 'custom', name: '自定义（OpenAI 兼容）', baseUrl: '', supportsThinking: true, defaultModels: [] },
]);
export const PROVIDER_IDS = Object.freeze(PROVIDER_PRESETS.map((p) => p.id));

/**
 * 任务列表与分组（docs/MODELS.md 为唯一说明来源）。
 * capability 决定该任务只能选择哪种能力的模型；allowFallback 仅 image.generate 为 true。
 */
export const TASK_GROUPS = Object.freeze([
  { id: 'taste', label: '口味分析' },
  { id: 'writing', label: '创作写作' },
  { id: 'assist', label: '辅助处理' },
  { id: 'media', label: '画图与向量' },
]);

export const TASKS = Object.freeze([
  { id: 'taste.map', label: '口味分析·章节/分块抽取', capability: 'text', group: 'taste', description: '单书分析 01：逐章/分块抽取风格/结构/内容/雷点/情节类型与引文（默认关思考省 token）。' },
  { id: 'taste.reduce', label: '口味分析·汇总/总评', capability: 'text', group: 'taste', description: '单书分析 02：把分块观察汇总成单本口味报告与总评。' },
  { id: 'taste.global', label: '我的口味·全局画像/重新归纳', capability: 'text', group: 'taste', description: '03：由已分析书籍归纳全局口味画像。' },
  { id: 'keywords.suggest', label: 'AI 关键词建议', capability: 'text', group: 'taste', description: '关键词找情节：把想看的情节/场景/情绪描述转为 8–12 个字面关键词候选（可选辅助；检索本身为本地确定性算法）。' },
  { id: 'style.fit', label: '文风贴合度评估（S5）', capability: 'text', group: 'taste', description: 'S5：逐章生成/改写后自动评估或手动重评，对比本书文风目标给出 0–100 分与理由（默认关闭）。' },
  { id: 'outline', label: '故事设定与分章大纲', capability: 'text', group: 'writing', description: '04：生成故事核心、人物、世界、主线、伏笔与分章大纲。' },
  { id: 'chapter.write', label: '逐章正文生成', capability: 'text', group: 'writing', description: '05：按大纲与上下文生成整章正文（含全自动连写）。' },
  { id: 'chapter.revise', label: '续写 / 重写 / 扩写 / 润色 / 对话改写', capability: 'text', group: 'writing', description: '08：编辑已有章节正文。' },
  { id: 'chat.reply', label: '对话纯回复 / 意图识别', capability: 'text', group: 'writing', description: '对话式创作台的纯咨询回复。' },
  { id: 'consistency', label: '一致性自检', capability: 'text', group: 'assist', description: '06：正文 ↔ 故事圣经 ↔ 大纲一致性检查。' },
  { id: 'bible.update', label: '故事圣经更新（含滚动摘要）', capability: 'text', group: 'assist', description: '章节写完后抽取人物状态、时间线、伏笔与滚动摘要。' },
  { id: 'characters.extract', label: '人物图鉴提取', capability: 'text', group: 'assist', description: '07：从大纲与已写章节提取/刷新人物图鉴。' },
  { id: 'art.scene', label: '画面情节描述（画图工坊 / 人物生图）', capability: 'text', group: 'assist', description: '为画图工坊或人物形象图生成可编辑的画面情节描述。' },
  { id: 'persona.wrap', label: '人设口吻包装', capability: 'text', group: 'assist', description: '09：只重写说明性文字的口吻，不改结构化数据与正文。' },
  { id: 'image.generate', label: '画图（画图工坊 / 人物形象图）', capability: 'image', group: 'media', allowFallback: true, description: '只能选择 image 能力模型；可另配备用生图模型。' },
  { id: 'embedding', label: '向量检索（Embedding）', capability: 'embedding', group: 'media', description: '例句向量生成与查询向量；只能选择 embedding 能力模型。' },
]);
export const TASK_BY_ID = Object.freeze(Object.fromEntries(TASKS.map((t) => [t.id, t])));

/** 任务级默认思考强度（v0.3.0：仅抽取类任务 taste.map 默认 off 省 token；其余默认 auto）。 */
export const DEFAULT_TASK_THINKING = Object.freeze({ 'taste.map': 'off' });

/** 任务未显式分配时的默认值：模型自动（按能力选择首个可用通道/模型）；taste.map 默认关思考，其余 auto。 */
export function buildDefaultTaskModels() {
  const out = {};
  for (const t of TASKS) out[t.id] = { channelId: null, model: null, thinking: DEFAULT_TASK_THINKING[t.id] || 'auto', fallbackModel: null };
  return out;
}

const IMAGE_MODEL_RE = /(seedream|z-image|zimage|kolors|flux|dall-?e|gpt-image|imagen|stable[-_ ]?diffusion|sdxl|wanx|hunyuan[-_ ]?image|qwen[-_ ]?image|jimeng|recraft|ideogram|midjourney|(^|[\/_-])image([\/_-]|$)|(^|[\/_-])img([\/_-]|$))/i;
const EMBEDDING_MODEL_RE = /(embed|bge|(^|[\/_-])m3($|[\/_-])|text-embedding|gte([\/_-]|$)|(^|[\/_-])e5($|[\/_-])|(^|[\/_-])emb([\/_-]|$)|jina|voyage|nomic)/i;

/** 按模型名自动推断能力（默认 text；生图/embedding 关键词优先）。 */
export function inferModelCapabilities(modelId) {
  const s = String(modelId || '').trim();
  if (!s) return ['text'];
  if (IMAGE_MODEL_RE.test(s)) return ['image'];
  if (EMBEDDING_MODEL_RE.test(s)) return ['embedding'];
  return ['text'];
}

/** 规范化能力数组：缺省/空 → 按模型名推断；否则保持用户选择（去重、固定顺序）。 */
export function normalizeModelCapabilities(modelId, raw) {
  if (!Array.isArray(raw)) return inferModelCapabilities(modelId);
  const set = new Set(raw.filter((c) => MODEL_CAPABILITIES.includes(c)));
  if (set.size === 0) return inferModelCapabilities(modelId);
  return MODEL_CAPABILITIES.filter((c) => set.has(c));
}

function providerFromBase(baseUrl, fallback = 'custom') {
  const u = String(baseUrl || '').toLowerCase();
  if (u.includes('deepseek.com')) return 'deepseek';
  if (u.includes('siliconflow.cn')) return 'siliconflow';
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('api.openai.com')) return 'openai';
  return fallback;
}

function uniqModels(list) {
  const seen = new Set();
  const out = [];
  for (const m of list) {
    if (!m || !m.id || seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({ id: m.id, capabilities: normalizeModelCapabilities(m.id, m.capabilities), thinking: Boolean(m.thinking) });
  }
  return out;
}

/**
 * 旧设置迁移：把 textModel / imageModel / embedding（含 env 层）合并为 channels。
 * - 文本 → ch_text；画图与 embedding 若 baseUrl + apiKey 相同则合并为一个通道（不重复保存同一 Key）。
 * - 模型能力按名称自动识别；保留 Key 与模型。
 */
export function buildMigratedChannels(effective = {}) {
  const out = [];
  const t = effective.textModel || {};
  const textModels = uniqModels([
    t.model ? { id: String(t.model).trim(), capabilities: ['text'], thinking: true } : null,
    t.proModel && t.proModel !== t.model ? { id: String(t.proModel).trim(), capabilities: ['text'], thinking: true } : null,
  ].filter(Boolean));
  if (t.baseUrl || t.apiKey || textModels.length) {
    const provider = PROVIDER_IDS.includes(t.provider) ? t.provider : providerFromBase(t.baseUrl, 'deepseek');
    const preset = PROVIDER_PRESETS.find((p) => p.id === provider);
    out.push({
      id: 'ch_text', name: preset?.name || 'DeepSeek 官方', provider,
      baseUrl: String(t.baseUrl || '').trim(), apiKey: String(t.apiKey || ''), models: textModels,
    });
  }

  const im = effective.imageModel || {};
  const imageModels = uniqModels([
    im.model ? { id: String(im.model).trim(), capabilities: ['image'], thinking: false } : null,
    im.fallbackModel && im.fallbackModel !== im.model ? { id: String(im.fallbackModel).trim(), capabilities: ['image'], thinking: false } : null,
  ].filter(Boolean));
  let media = null;
  if (im.baseUrl || im.apiKey || imageModels.length) {
    const provider = PROVIDER_IDS.includes(im.provider) ? im.provider : providerFromBase(im.baseUrl, 'siliconflow');
    const preset = PROVIDER_PRESETS.find((p) => p.id === provider);
    media = {
      id: provider === 'siliconflow' ? 'ch_siliconflow' : 'ch_image', name: preset?.name || '画图通道', provider,
      baseUrl: String(im.baseUrl || '').trim(), apiKey: String(im.apiKey || ''), models: imageModels,
    };
    out.push(media);
  }

  const em = effective.embedding || {};
  if (em.provider !== 'local') {
    const embedModels = uniqModels(em.model ? [{ id: String(em.model).trim(), capabilities: ['embedding'], thinking: false }] : []);
    if (em.baseUrl || em.apiKey || embedModels.length) {
      const sameAsMedia = media && media.baseUrl === String(em.baseUrl || '').trim() && media.apiKey === String(em.apiKey || '');
      if (sameAsMedia) {
        media.models = uniqModels([...media.models, ...embedModels]);
      } else {
        const provider = PROVIDER_IDS.includes(em.provider) ? em.provider : providerFromBase(em.baseUrl, 'siliconflow');
        const preset = PROVIDER_PRESETS.find((p) => p.id === provider);
        out.push({
          id: provider === 'siliconflow' ? 'ch_embedding' : 'ch_embedding', name: preset?.name || 'Embedding 通道', provider,
          baseUrl: String(em.baseUrl || '').trim(), apiKey: String(em.apiKey || ''), models: embedModels,
        });
      }
    }
  }
  return out;
}

/** 取得某任务的能力要求。 */
export function taskCapability(taskId) {
  const task = TASK_BY_ID[taskId];
  if (!task) throw new AppError(ErrorCodes.MODEL_TASK_NOT_FOUND, `未知的模型任务：${taskId}`, { status: 400, details: { taskId } });
  return task.capability;
}

/**
 * 保存/调用前校验任务分配的模型能力（抛出清晰错误码）。
 * 自动（channelId/model 均为空）总是允许；其余必须通道/模型存在且能力匹配。
 */
export function validateTaskAssignment(effective, taskId, raw, fieldPrefix = 'taskModels') {
  const task = TASK_BY_ID[taskId];
  if (!task) throw new AppError(ErrorCodes.MODEL_TASK_NOT_FOUND, `未知的模型任务：${taskId}`, { status: 400, details: { taskId } });
  const entry = raw || {};
  const field = `${fieldPrefix}.${taskId}`;
  const channelId = entry.channelId === null || entry.channelId === undefined || entry.channelId === '' ? null : String(entry.channelId);
  const model = entry.model === null || entry.model === undefined || entry.model === '' ? null : String(entry.model);
  if ((channelId && !model) || (!channelId && model)) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 的 channelId 与 model 必须同时填写，或同时留空表示自动`, { status: 400, details: { field } });
  }
  const thinking = entry.thinking === undefined || entry.thinking === null || entry.thinking === '' ? 'auto' : String(entry.thinking);
  if (!THINKING_LEVELS.includes(thinking)) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field}.thinking 只能是 ${THINKING_LEVELS.join(' / ')}`, { status: 400, details: { field: `${field}.thinking` } });
  }
  if (task.capability !== 'text' && thinking !== 'auto') {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `${task.label} 不是文本任务，不能设置思考强度`, { status: 400, details: { field: `${field}.thinking` } });
  }
  if (!task.allowFallback && entry.fallbackModel !== undefined && entry.fallbackModel !== null && entry.fallbackModel !== '') {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `${task.label} 不支持备用模型`, { status: 400, details: { field: `${field}.fallbackModel` } });
  }
  if (!channelId) return { channelId: null, model: null, thinking, fallbackModel: null };
  const channels = Array.isArray(effective.channels) ? effective.channels : [];
  const channel = channels.find((c) => c.id === channelId);
  if (!channel) {
    throw new AppError(ErrorCodes.MODEL_CHANNEL_NOT_FOUND, `任务「${task.label}」引用的提供商通道不存在（${channelId}），请到 设置 → 模型与思考 重新分配`, {
      status: 400, details: { taskId, channelId, field: `${field}.channelId` },
    });
  }
  const m = (channel.models || []).find((x) => x.id === model);
  if (!m) {
    throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `任务「${task.label}」引用的模型不存在（${model}），请到 设置 → 模型与思考 重新分配`, {
      status: 400, details: { taskId, channelId, model, field: `${field}.model` },
    });
  }
  if (!Array.isArray(m.capabilities) || !m.capabilities.includes(task.capability)) {
    throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `任务「${task.label}」需要 ${task.capability} 能力模型，但所选模型「${model}」不具备该能力，请重新选择`, {
      status: 400, details: { taskId, channelId, model, required: task.capability, actual: m.capabilities || [] },
    });
  }
  let fallbackModel = null;
  if (task.allowFallback && entry.fallbackModel !== undefined && entry.fallbackModel !== null && entry.fallbackModel !== '') {
    fallbackModel = String(entry.fallbackModel);
    const fb = (channel.models || []).find((x) => x.id === fallbackModel);
    if (!fb) {
      throw new AppError(ErrorCodes.MODEL_NOT_FOUND, `任务「${task.label}」的备用模型不存在（${fallbackModel}），请重新选择或留空`, {
        status: 400, details: { taskId, channelId, fallbackModel, field: `${field}.fallbackModel` },
      });
    }
    if (!Array.isArray(fb.capabilities) || !fb.capabilities.includes('image')) {
      throw new AppError(ErrorCodes.MODEL_CAPABILITY_MISMATCH, `备用模型「${fallbackModel}」需要 image 能力，请重新选择`, {
        status: 400, details: { taskId, channelId, model: fallbackModel, required: 'image', actual: fb.capabilities || [], field: `${field}.fallbackModel` },
      });
    }
  }
  return { channelId, model, thinking, fallbackModel };
}

/** 校验 effective.taskModels 中所有已配置任务；未知任务键忽略（sanitize 已拦截）。 */
export function validateAllTaskAssignments(effective) {
  const tm = effective.taskModels || {};
  const out = {};
  for (const task of TASKS) {
    out[task.id] = validateTaskAssignment(effective, task.id, tm[task.id] || {});
  }
  return out;
}

/**
 * 把思考强度映射为请求体参数。
 * - DeepSeek 官方（docs/MODELS.md 实测）：reasoning_effort: none/low/high/max
 * - OpenAI 兼容：reasoning_effort: none/low/medium/high（max→high）
 * - OpenRouter：reasoning: { effort } / off 时 { enabled:false }
 * - SiliconFlow：enable_thinking（off=false，其余=true；low/high/max 额外 thinking_budget 提示由适配器决定是否发送）
 * - auto：不传任何参数。
 */
export function thinkingRequestParams(provider, thinking) {
  const level = thinking === undefined || thinking === null || thinking === '' ? 'auto' : String(thinking);
  if (level === 'auto' || !['off', 'low', 'high', 'max'].includes(level)) return {};
  if (provider === 'deepseek') return { reasoning_effort: level === 'off' ? 'none' : level };
  if (provider === 'openrouter') {
    if (level === 'off') return { reasoning: { enabled: false } };
    return { reasoning: { effort: level } };
  }
  if (provider === 'siliconflow') {
    return { enable_thinking: level !== 'off' };
  }
  // openai / custom：尽力使用通用 reasoning_effort（不支持时由适配器剥离重试）
  return { reasoning_effort: level === 'off' ? 'none' : (level === 'max' ? 'high' : level) };
}

/** 请求体里属于思考强度的字段（用于上游不支持时统一剥离重试）。 */
export const THINKING_BODY_KEYS = Object.freeze(['reasoning_effort', 'reasoning', 'thinking', 'enable_thinking', 'thinking_budget']);
