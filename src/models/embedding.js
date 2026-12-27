import { AppError, ErrorCodes } from '../core/errors.js';
import { fetchText, joinUrl, withRetry, parseUpstreamJson } from './upstream.js';

/** 送入 embedding 接口的单条文本最大字符数（超出截断，避免超出模型上下文）。 */
export const EMBEDDING_MAX_INPUT_CHARS = 2000;

function notConfigured(cfg) {
  return new AppError(
    ErrorCodes.EMBEDDING_NOT_CONFIGURED,
    '尚未配置 Embedding 服务：可在 设置 → 向量检索 选择「本地关键词（BM25）」，或填写 Embedding API（如硅基流动 BAAI/bge-m3）',
    { status: 400, details: { setting: 'embedding.apiKey', provider: cfg?.provider || 'siliconflow' } },
  );
}

function sanitizeInput(text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > EMBEDDING_MAX_INPUT_CHARS ? s.slice(0, EMBEDDING_MAX_INPUT_CHARS) : s;
}

/**
 * Embedding 适配器（OpenAI 兼容 /embeddings）。
 * provider 为 'local' 或缺少 baseUrl/apiKey/model 时视为未配置（抛 EMBEDDING_NOT_CONFIGURED），
 * 检索层会自动回退到本地 BM25。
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

  /** 当前 embedding 配置（含明文 apiKey，仅供内部使用）。 */
  _cfg() {
    const e = this.settings.getEffective()?.embedding || {};
    return {
      provider: e.provider || 'siliconflow',
      baseUrl: String(e.baseUrl || '').trim(),
      model: String(e.model || '').trim(),
      apiKey: String(e.apiKey || ''),
    };
  }

  getConfig() {
    const c = this._cfg();
    return { provider: c.provider, baseUrl: c.baseUrl, model: c.model, configured: this.isConfigured() };
  }

  /** 是否可用（非 local 且 baseUrl/apiKey/model 齐全）。 */
  isConfigured() {
    const c = this._cfg();
    return c.provider !== 'local' && Boolean(c.baseUrl && c.apiKey && c.model && /^https?:\/\//i.test(c.baseUrl));
  }

  _requireConfigured() {
    const c = this._cfg();
    if (c.provider === 'local') throw notConfigured(c);
    if (!c.baseUrl || !c.apiKey || !c.model || !/^https?:\/\//i.test(c.baseUrl)) throw notConfigured(c);
    return c;
  }

  /** 配置校验的公开版本：已配置返回配置，否则抛 EMBEDDING_NOT_CONFIGURED。 */
  ensureConfigured() {
    return this._requireConfigured();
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
   * @param {{model?:string, timeoutMs?:number, retries?:number, batchSize?:number, signal?:AbortSignal}} [opts]
   * @returns {Promise<{vectors:number[][], model:string, dimensions:number, provider:string, batches:number}>}
   */
  async embed(texts, { model, timeoutMs = 60000, retries = 1, batchSize = 32, signal } = {}) {
    if (!Array.isArray(texts)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'texts 必须是字符串数组', { status: 400 });
    if (texts.some((t) => typeof t !== 'string')) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'texts 只能包含字符串', { status: 400 });
    const cfg = this._requireConfigured();
    const useModel = String(model || cfg.model);
    if (!useModel) throw notConfigured(cfg);
    const inputs = texts.map((t) => sanitizeInput(t));
    if (inputs.length === 0) return { vectors: [], model: useModel, dimensions: 0, provider: cfg.provider, batches: 0 };
    if (inputs.some((s) => s.length === 0)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'embed 的文本不能为空', { status: 400 });

    const size = Math.max(1, Math.min(256, Number.isInteger(batchSize) ? batchSize : 32));
    const vectors = [];
    let dimensions = 0;
    let batches = 0;
    let lastModel = useModel;
    for (let i = 0; i < inputs.length; i += size) {
      const batch = inputs.slice(i, i + size);
      const run = () => this._embedBatch(cfg, batch, useModel, { timeoutMs, signal });
      const result = await withRetry(run, { retries, baseDelayMs: 400, onRetry: (err, n) => this.logger?.warn?.('Embedding 请求重试', { attempt: n, code: err?.code }) });
      batches++;
      lastModel = result.model || lastModel;
      for (const vec of result.vectors) {
        if (dimensions === 0) dimensions = vec.length;
        if (vec.length !== dimensions) {
          throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, 'Embedding 服务返回了维度不一致的向量', { status: 502, details: { expected: dimensions, got: vec.length } });
        }
        vectors.push(vec);
      }
    }
    return { vectors, model: lastModel, dimensions, provider: cfg.provider, batches };
  }

  /** 连通性测试：对一句短文本生成向量，返回模型与维度。 */
  async testConnection({ timeoutMs = 20000 } = {}) {
    const cfg = this._requireConfigured();
    const started = Date.now();
    const result = await this.embed(['DeepFin 连接测试'], { model: cfg.model, retries: 0, timeoutMs });
    return {
      ok: true,
      provider: result.provider,
      model: result.model,
      dimensions: result.dimensions,
      latencyMs: Date.now() - started,
    };
  }
}
