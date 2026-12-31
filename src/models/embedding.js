import { AppError, ErrorCodes } from '../core/errors.js';
import { fetchText, joinUrl, withRetry, parseUpstreamJson } from './upstream.js';
import { resolveTaskModel } from './modelResolver.js';

/** 送入 embedding 接口的单条文本最大字符数（超出截断，避免超出模型上下文）。 */
export const EMBEDDING_MAX_INPUT_CHARS = 2000;

function notConfigured(cfg) {
  return new AppError(
    ErrorCodes.EMBEDDING_NOT_CONFIGURED,
    '尚未配置 Embedding 模型：请到 设置 → 模型与思考 添加带 embedding 能力的模型，并确认「向量检索」任务已分配；也可在 设置 → 高级选项 将检索方式改为「本地关键词（BM25）」',
    { status: 400, details: { setting: 'channels', taskId: 'embedding', provider: cfg?.provider || 'siliconflow' } },
  );
}

function sanitizeInput(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > EMBEDDING_MAX_INPUT_CHARS ? s.slice(0, EMBEDDING_MAX_INPUT_CHARS) : s;
}

function cfgFromChannel(channel, modelOverride = null) {
  const baseUrl = String(channel?.baseUrl || '').trim();
  const provider = channel?.provider || 'custom';
  const firstEmbed = (channel?.models || []).find((m) => Array.isArray(m.capabilities) && m.capabilities.includes('embedding'));
  const model = String(modelOverride || channel?.model || firstEmbed?.id || channel?.models?.[0]?.id || '').trim();
  return { provider, baseUrl, model, apiKey: String(channel?.apiKey || ''), channelId: channel?.id || null, channelName: channel?.name || null };
}

/**
 * Embedding 适配器（OpenAI 兼容 /embeddings）。
 * v0.2.0：按任务 embedding 解析通道/模型（可在本次 override）；可传未保存 channel 做测试。
 * 未配置（没有 embedding 模型或缺少密钥）时抛 EMBEDDING_NOT_CONFIGURED，检索层自动回退本地 BM25。
 */
export class EmbeddingAdapter {
  /**
   * @param {object} deps
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {object} [deps.logger]
   * @param {typeof fetch} [deps.fetchImpl]
   */
  constructor({ settings, logger, fetchImpl = globalThis.fetch }) {
    this.settings = settings;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
  }

  /** 解析本次请求的 embedding 配置（channel/override 仅本次；否则按 embedding 任务）。 */
  _resolve({ channel, override, model, taskId = 'embedding' } = {}) {
    if (channel) {
      const cfg = cfgFromChannel(channel, model || null);
      return { provider: cfg.provider, baseUrl: cfg.baseUrl, model: cfg.model, apiKey: cfg.apiKey, channelId: cfg.channelId };
    }
    const ov = override && typeof override === 'object' && !Array.isArray(override) ? { ...override } : null;
    const resolved = resolveTaskModel(this.settings, taskId, ov);
    return {
      provider: resolved.channel.provider, baseUrl: String(resolved.channel.baseUrl || '').trim(),
      model: resolved.model, apiKey: String(resolved.channel.apiKey || ''), channelId: resolved.channelId,
    };
  }

  /** 兼容旧调用：当前生效的 embedding 配置（无则返回 configured:false；含明文 apiKey 仅内部用）。 */
  _cfg() {
    try { return this._resolve({}); } catch { return { provider: 'custom', baseUrl: '', model: '', apiKey: '', channelId: null }; }
  }

  getConfig(taskId = 'embedding', override = null) {
    try {
      const c = this._resolve({ taskId, override });
      return { provider: c.provider, baseUrl: c.baseUrl, model: c.model, configured: this._valid(c), channelId: c.channelId };
    } catch {
      return { provider: 'custom', baseUrl: '', model: '', configured: false, channelId: null };
    }
  }

  _valid(c) {
    return Boolean(c && c.provider !== 'local' && c.baseUrl && c.apiKey && c.model && /^https?:\/\//i.test(c.baseUrl));
  }

  /** 是否可用（有 embedding 模型且 baseUrl/apiKey/model 齐全）。 */
  isConfigured(taskId = 'embedding', override = null) {
    try { return this._valid(this._resolve({ taskId, override })); } catch { return false; }
  }

  _requireConfigured(opts = {}) {
    let c;
    try { c = this._resolve(opts); } catch (err) {
      if ([ErrorCodes.EMBEDDING_NOT_CONFIGURED, ErrorCodes.MODEL_CAPABILITY_MISMATCH, ErrorCodes.MODEL_CHANNEL_NOT_FOUND, ErrorCodes.MODEL_NOT_FOUND, ErrorCodes.VALIDATION_ERROR, ErrorCodes.MODEL_TASK_NOT_FOUND].includes(err?.code)) throw err;
      throw notConfigured({ provider: 'custom' });
    }
    if (!this._valid(c)) throw notConfigured(c);
    return c;
  }

  /** 配置校验的公开版本：已配置返回配置，否则抛 EMBEDDING_NOT_CONFIGURED。 */
  ensureConfigured(opts = {}) {
    return this._requireConfigured(opts);
  }

  async _embedBatch(cfg, inputs, model, { timeoutMs, signal }) {
    const url = joinUrl(cfg.baseUrl, 'embeddings');
    const res = await fetchText(this.fetchImpl, url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model, input: inputs }),
      timeoutMs,
      signal,
      apiKey: cfg.apiKey,
      label: 'Embedding 服务',
    });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label: 'Embedding 服务' });
    if (!Array.isArray(data?.data) || data.data.length !== inputs.length) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `Embedding 服务返回条数异常（期望 ${inputs.length}）`, { status: 502, details: { got: data?.data?.length ?? null } });
    }
    const sorted = [...data.data].sort((a, b) => (a?.index ?? 0) - (b?.index ?? 0));
    const vectors = sorted.map((item) => {
      const vec = item?.embedding;
      if (!Array.isArray(vec) || vec.length === 0 || vec.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, 'Embedding 服务返回的向量格式无效', { status: 502 });
      }
      return vec;
    });
    return { vectors, model: data.model || model, latencyMs: res.latencyMs, usage: data.usage || null };
  }

  /**
   * 批量生成向量（每批 batchSize 条，按批重试）。
   * @param {string[]} texts
   * @param {{model?:string, channel?:object, override?:object, taskId?:string, timeoutMs?:number, retries?:number, batchSize?:number, signal?:AbortSignal}} [opts]
   * @returns {Promise<{vectors:number[][], model:string, dimensions:number, provider:string, channelId:string|null, batches:number}>}
   */
  async embed(texts, { model, channel, override, taskId = 'embedding', timeoutMs = 60000, retries = 1, batchSize = 32, signal } = {}) {
    if (!Array.isArray(texts)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'texts 必须是字符串数组', { status: 400 });
    if (texts.some((t) => typeof t !== 'string')) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'texts 只能包含字符串', { status: 400 });
    const cfg = this._requireConfigured({ channel, override, taskId });
    const useModel = String(model || cfg.model);
    if (!useModel) throw notConfigured(cfg);
    const inputs = texts.map((t) => sanitizeInput(t));
    if (inputs.length === 0) return { vectors: [], model: useModel, dimensions: 0, provider: cfg.provider, channelId: cfg.channelId || null, batches: 0 };
    if (inputs.some((s) => s.length === 0)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'embed 的文本不能为空', { status: 400 });

    const size = Math.max(1, Math.min(256, Number.isInteger(batchSize) ? batchSize : 32));
    const vectors = [];
    let dimensions = 0;
    let batches = 0;
    let lastModel = useModel;
    let promptTokens = 0;
    let totalTokens = 0;
    for (let i = 0; i < inputs.length; i += size) {
      const batch = inputs.slice(i, i + size);
      const run = () => this._embedBatch(cfg, batch, useModel, { timeoutMs, signal });
      const result = await withRetry(run, { retries, baseDelayMs: 400, onRetry: (err, n) => this.logger?.warn?.('Embedding 请求重试', { attempt: n, code: err?.code }) });
      batches++;
      lastModel = result.model || lastModel;
      promptTokens += Number(result.usage?.prompt_tokens ?? result.usage?.promptTokens ?? 0) || 0;
      totalTokens += Number(result.usage?.total_tokens ?? result.usage?.totalTokens ?? 0) || 0;
      for (const vec of result.vectors) {
        if (dimensions === 0) dimensions = vec.length;
        if (vec.length !== dimensions) {
          throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, 'Embedding 服务返回了维度不一致的向量', { status: 502, details: { expected: dimensions, got: vec.length } });
        }
        vectors.push(vec);
      }
    }
    return { vectors, model: lastModel, dimensions, provider: cfg.provider, channelId: cfg.channelId || null, batches, usage: { promptTokens, totalTokens } };
  }

  /** 连通性测试：对一句短文本生成向量，返回模型与维度；可传未保存 channel/model 测草稿。 */
  async testConnection({ timeoutMs = 20000, channel, model, override } = {}) {
    const cfg = this._requireConfigured({ channel, model, override });
    const started = Date.now();
    const result = await this.embed(['DeepFin 连接测试'], { channel, model: model || cfg.model, override, retries: 0, timeoutMs });
    return {
      ok: true,
      provider: result.provider,
      model: result.model,
      dimensions: result.dimensions,
      latencyMs: Date.now() - started,
    };
  }
}
