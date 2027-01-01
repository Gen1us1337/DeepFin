import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { parseJsonLoose } from '../core/jsonUtil.js';
import { fetchText, joinUrl, withRetry, sleep, sanitizeUpstreamText, parseUpstreamJson, isRetryableError, classifyHttpStatus } from './upstream.js';
import { resolveTaskModel } from './modelResolver.js';
import { thinkingRequestParams, THINKING_BODY_KEYS, THINKING_LEVELS } from './taskCatalog.js';

function providerFromBase(baseUrl, fallback = 'custom') {
  const u = String(baseUrl || '').toLowerCase();
  if (u.includes('deepseek.com')) return 'deepseek';
  if (u.includes('siliconflow.cn')) return 'siliconflow';
  if (u.includes('openrouter.ai')) return 'openrouter';
  if (u.includes('api.openai.com')) return 'openai';
  return fallback;
}

function notConfigured(cfg, taskId = null) {
  const label = taskId ? `（任务：${taskId}）` : '';
  return new AppError(
    ErrorCodes.MODEL_NOT_CONFIGURED,
    `尚未配置文本模型${label}：请在 设置 → 模型与思考 为提供商通道填写 API Key，并确认「按任务分配」中的模型可用`,
    // setting 保留旧字段名兼容已有调用方/测试；新设置位置为 channels + taskModels
    { status: 400, details: { setting: 'textModel.apiKey', channelsSetting: 'channels', taskId, provider: cfg?.provider || 'deepseek' } },
  );
}

/** 归一化上游 usage：保留 reasoning tokens，并采集缓存命中/未命中（DeepSeek 顶层字段与 OpenAI 风格 cached_tokens 兼容）。 */
export function normalizeUsage(usage) {
  const u = usage || {};
  const out = {
    promptTokens: u.prompt_tokens ?? null,
    completionTokens: u.completion_tokens ?? null,
    totalTokens: u.total_tokens ?? null,
  };
  const rt = u.completion_tokens_details?.reasoning_tokens;
  if (rt !== undefined && rt !== null) out.reasoningTokens = rt;
  // v0.3.0：缓存命中/未命中。DeepSeek: prompt_cache_hit_tokens/prompt_cache_miss_tokens；
  // OpenAI 风格: prompt_tokens_details.cached_tokens（未命中用 prompt_tokens - cached 推导）。
  let hit = u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens;
  let miss = u.prompt_cache_miss_tokens;
  if (hit === undefined || hit === null) {
    if (typeof out.promptTokens === 'number' && typeof miss === 'number') hit = Math.max(0, out.promptTokens - miss);
  }
  if (miss === undefined || miss === null) {
    if (typeof out.promptTokens === 'number' && typeof hit === 'number') miss = Math.max(0, out.promptTokens - hit);
  }
  if (hit !== undefined && hit !== null) out.cacheHitTokens = Number(hit) || 0;
  if (miss !== undefined && miss !== null) out.cacheMissTokens = Number(miss) || 0;
  return out;
}

// v0.4.3：官方 DeepSeek 文档（2027-01 核对）：max_tokens 取值范围 1–384K（393216）。
// 未设置时默认非思考 8K / 思考 64K / 思考强度 max 时 128K；所有思考档位允许的上限都是 384K。
// 规则：生成类文本请求走官方 DeepSeek（provider==='deepseek' 或 baseUrl 主机为 api.deepseek.com / *.deepseek.com）时，
// 自动把 max_tokens 调到 393216（384K），不再受调用方传入的 8192/700/900/6000 或未设置影响；
// 其它供应商上限未知，保持调用方原值不变。testConnection 连通测试例外（显式 autoMaxTokens:false，保持 64）。
export const DEEPSEEK_MAX_OUTPUT_TOKENS = 393216;

/** 是否走官方 DeepSeek（provider 标记或 baseUrl 主机匹配 deepseek.com 域名）。 */
export function isOfficialDeepSeekConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') return false;
  if (cfg.provider === 'deepseek') return true;
  try {
    const host = new URL(String(cfg.baseUrl || '')).hostname.toLowerCase();
    return host === 'api.deepseek.com' || host.endsWith('.deepseek.com');
  } catch { return false; }
}

/** 计算本次请求实际发送的 max_tokens：官方 DeepSeek 且 autoMax 为真 → 384K；否则原样返回 requestedMaxTokens。 */
export function resolveRequestMaxTokens(cfg, requestedMaxTokens, { autoMax = true } = {}) {
  if (autoMax && isOfficialDeepSeekConfig(cfg)) return DEEPSEEK_MAX_OUTPUT_TOKENS;
  return requestedMaxTokens;
}

/** 兼容旧 thinking:false（等价 off）与字符串档位。 */
export function normalizeThinkingValue(v) {
  if (v === false) return 'off';
  if (v === true) return 'auto';
  if (typeof v === 'string' && THINKING_LEVELS.includes(v)) return v;
  return 'auto';
}

function cfgFromChannel(channel, modelOverride = null) {
  const baseUrl = String(channel?.baseUrl || '').trim();
  const provider = channel?.provider || providerFromBase(baseUrl, 'custom');
  const modelEntry = (channel?.models || []).find((m) => m.id === modelOverride) || null;
  const firstText = (channel?.models || []).find((m) => Array.isArray(m.capabilities) && m.capabilities.includes('text'));
  const model = String(modelOverride || channel?.model || firstText?.id || channel?.models?.[0]?.id || '').trim();
  return {
    provider, baseUrl, model,
    proModel: '', apiKey: String(channel?.apiKey || ''),
    channelId: channel?.id || null, channelName: channel?.name || null, modelEntry,
  };
}

/**
 * 文本推理适配器（OpenAI 兼容 /chat/completions），默认指向官方 DeepSeek。
 * v0.2.0：支持按任务解析通道/模型/思考强度（taskId）、本次临时 override（不落盘）与
 * 旧调用方式兼容（无 taskId 时按 chapter.write 任务解析；直接传 thinking:false 等价 off）。
 *
 * 错误码：MODEL_NOT_CONFIGURED / MODEL_TASK_NOT_FOUND / MODEL_CHANNEL_NOT_FOUND / MODEL_NOT_FOUND /
 *         MODEL_CAPABILITY_MISMATCH / MODEL_AUTH_FAILED / MODEL_RATE_LIMITED / MODEL_TIMEOUT /
 *         MODEL_NETWORK_ERROR / MODEL_BAD_REQUEST / MODEL_UPSTREAM_ERROR / MODEL_BAD_RESPONSE
 */
export class LLMAdapter {
  /**
   * @param {object} deps
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {object} [deps.logger]
   * @param {typeof fetch} [deps.fetchImpl]
   * @param {(ms:number)=>Promise<void>} [deps.sleepImpl]
   */
  constructor({ settings, logger, fetchImpl = globalThis.fetch, sleepImpl = sleep }) {
    this.settings = settings;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.sleepImpl = sleepImpl;
  }

  /** 兼容旧调用：读取旧 textModel 字段（仅供外部诊断/旧测试，不参与任务路由）。 */
  _cfg() {
    const t = this.settings.getEffective()?.textModel || {};
    return {
      provider: t.provider || 'deepseek',
      baseUrl: String(t.baseUrl || '').trim(),
      model: String(t.model || '').trim(),
      proModel: String(t.proModel || '').trim(),
      apiKey: String(t.apiKey || ''),
    };
  }

  /**
   * 解析一次请求实际使用的通道/模型/思考强度。
   * @param {{taskId?:string, override?:object, model?:string, thinking?:any, channel?:object}} opts
   */
  _resolveRequest({ taskId, override, model, thinking, channel } = {}) {
    if (channel) {
      const cfg = cfgFromChannel(channel, model || null);
      return { cfg, thinking: normalizeThinkingValue(thinking), taskId: taskId || null, source: 'channel', channelId: cfg.channelId };
    }
    const useTask = taskId || 'chapter.write';
    const ov = override && typeof override === 'object' && !Array.isArray(override) ? { ...override } : override;
    if (ov && typeof ov === 'object' && !Array.isArray(ov) && model && !ov.model && !taskId) ov.model = model;
    const hasOverride = ov && typeof ov === 'object' && !Array.isArray(ov) && Object.keys(ov).length > 0;
    const resolved = resolveTaskModel(this.settings, useTask, hasOverride ? ov : null);
    const cfg = {
      provider: resolved.channel.provider, baseUrl: String(resolved.channel.baseUrl || '').trim(),
      model: resolved.model, proModel: '', apiKey: String(resolved.channel.apiKey || ''),
      channelId: resolved.channelId, channelName: resolved.channel.name || null,
    };
    const level = thinking !== undefined ? normalizeThinkingValue(thinking) : resolved.thinking;
    return { cfg, thinking: level, taskId: useTask, source: resolved.source, channelId: resolved.channelId };
  }

  _requireResolved(req) {
    const c = req?.cfg || {};
    if (!c.baseUrl || !c.apiKey || !c.model || !/^https?:\/\//i.test(c.baseUrl)) throw notConfigured(c, req?.taskId);
    return c;
  }

  /** 文本模型是否已配置（默认检查 chapter.write 任务；可传 taskId/override）。 */
  isConfigured(taskId = 'chapter.write', override = null) {
    try {
      const req = this._resolveRequest({ taskId, override });
      const c = req.cfg;
      return Boolean(c.baseUrl && c.apiKey && c.model && /^https?:\/\//i.test(c.baseUrl));
    } catch { return false; }
  }

  /** 配置校验的公开版本：已配置返回配置，否则抛 MODEL_NOT_CONFIGURED。 */
  ensureConfigured(taskId = 'chapter.write', override = null) {
    const req = this._resolveRequest({ taskId, override });
    return this._requireResolved(req);
  }

  _headers(cfg, extra = {}) {
    return { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json', ...extra };
  }

  _buildBody(messages, { model, temperature, maxTokens, responseFormat, stream, thinkingParams }) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'messages 不能为空', { status: 400, details: { field: 'messages' } });
    }
    const body = { model, messages, stream: Boolean(stream) };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    if (responseFormat) body.response_format = { type: responseFormat };
    // 思考强度映射：auto 不传参数；DeepSeek 官方 → reasoning_effort: none/low/high/max（实测，见 docs/MODELS.md）。
    if (thinkingParams && typeof thinkingParams === 'object') Object.assign(body, thinkingParams);
    return body;
  }

  async _chatOnce(cfg, { messages, temperature, maxTokens, responseFormat, timeoutMs, signal, label, thinkingParams, model, autoMaxTokens = true }) {
    const effectiveMaxTokens = resolveRequestMaxTokens(cfg, maxTokens, { autoMax: autoMaxTokens !== false });
    const body = this._buildBody(messages, { model, temperature, maxTokens: effectiveMaxTokens, responseFormat, stream: false, thinkingParams });
    const url = joinUrl(cfg.baseUrl, 'chat/completions');
    const res = await fetchText(this.fetchImpl, url, {
      method: 'POST',
      headers: this._headers(cfg),
      body: JSON.stringify(body),
      timeoutMs,
      signal,
      apiKey: cfg.apiKey,
      label,
    });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label });
    const choice = data?.choices?.[0];
    const content = choice?.message?.content;
    const usage = data.usage || {};
    const normalizedUsage = normalizeUsage(usage);
    if (typeof content !== 'string' || content.trim().length === 0) {
      const finishReason = choice?.finish_reason ?? null;
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}返回内容为空或结构异常`, {
        status: 502,
        details: {
          finishReason,
          truncated: finishReason === 'length',
          emptyContent: true,
          preview: sanitizeUpstreamText(res.text, { apiKey: cfg.apiKey, max: 200 }),
          usage: normalizedUsage,
        },
      });
    }
    return {
      content,
      reasoningContent: typeof choice.message.reasoning_content === 'string' ? choice.message.reasoning_content : '',
      model: data.model || model,
      finishReason: choice.finish_reason ?? null,
      usage: normalizedUsage,
      raw: { id: data.id ?? null, created: data.created ?? null },
      latencyMs: res.latencyMs,
    };
  }

  _looksLikeUnknownThinkingParam(err) {
    if (!isAppError(err) || err.code !== ErrorCodes.MODEL_BAD_REQUEST) return false;
    const msg = String(err.details?.upstreamMessage || err.message || '');
    return /reasoning_effort|reasoning|thinking|enable_thinking|unknown (field|parameter|variant)|unsupported|not supported|extra fields|extra_forbidden/i.test(msg);
  }

  _isBadRequest(err) {
    return isAppError(err) && err.code === ErrorCodes.MODEL_BAD_REQUEST;
  }

  async _chatResolved(req, { messages, temperature = 0.2, maxTokens, responseFormat, timeoutMs = 120000, retries = 1, signal, label = '文本模型', lenientThinkingStrip = false, autoMaxTokens = true } = {}) {
    const cfg = this._requireResolved(req);
    const useModel = req.cfg.model;
    const baseParams = thinkingRequestParams(cfg.provider, req.thinking);
    let useFormat = responseFormat;
    let useParams = { ...baseParams };
    let formatRetried = false;
    let thinkingRetried = false;
    for (let round = 0; round < 3; round++) {
      const currentFormat = useFormat;
      const currentParams = useParams;
      const attempt = () => this._chatOnce(cfg, { messages, model: useModel, temperature, maxTokens, responseFormat: currentFormat, timeoutMs, signal, label, thinkingParams: currentParams, autoMaxTokens });
      try {
        return await withRetry(attempt, { retries, baseDelayMs: 400, onRetry: (err, n) => this.logger?.warn?.('文本模型请求重试', { attempt: n, code: err?.code }) });
      } catch (err) {
        // 上游不支持 response_format：去掉后重试一次（保留思考参数）
        if (!formatRetried && currentFormat && this._isBadRequest(err) && /response_format|json_object/i.test(err.details?.upstreamMessage || '')) {
          formatRetried = true; useFormat = undefined;
          this.logger?.warn?.('上游不支持 response_format，改为普通输出后重试');
          continue;
        }
        // 上游不支持该思考强度参数：剥离后按 auto（不传）重试一次。
        // lenientThinkingStrip（连接测试用）：任何 400/422 都先剥离思考参数重试一次，避免非思考型通道因未知参数被误判为不可用。
        if (!thinkingRetried && Object.keys(currentParams).length > 0 && (this._isBadRequest(err) || err?.details?.upstreamStatus === 422) && (lenientThinkingStrip || this._looksLikeUnknownThinkingParam(err))) {
          thinkingRetried = true; useParams = {};
          this.logger?.warn?.('上游不支持当前思考强度参数，已忽略该参数重试一次', { provider: cfg.provider, level: req.thinking });
          continue;
        }
        throw err;
      }
    }
    throw new AppError(ErrorCodes.MODEL_BAD_REQUEST, '文本模型请求参数被拒绝', { status: 400 });
  }

  /**
   * 非流式对话。
   * @param {object} opts
   * @param {Array<{role:string, content:string}>} opts.messages
   * @param {string} [opts.taskId='chapter.write'] 任务 id（决定通道/模型/思考强度）
   * @param {{channelId?:string, model?:string, thinking?:string}} [opts.override] 仅本次临时切换（不落盘）
   * @param {string} [opts.model] 旧参数：仅无 taskId 时作为临时模型切换
   * @param {number} [opts.temperature=0.2]
   * @param {number} [opts.maxTokens]
   * @param {'json_object'} [opts.responseFormat]
   * @param {number} [opts.timeoutMs=120000]
   * @param {number} [opts.retries=1] 仅对超时/网络/429/5xx 重试
   * @param {AbortSignal} [opts.signal]
   * @param {boolean|string} [opts.thinking] 兼容旧参数：false 等价 off；字符串 auto/off/low/high/max 覆盖本次
   * @returns {Promise<{content:string, reasoningContent:string, model:string, finishReason:string|null, usage:object, latencyMs:number, raw:object, taskId:string|null, channelId:string|null, thinking:string}>}
   */
  async chat(opts = {}) {
    const { messages, temperature = 0.2, maxTokens, responseFormat, timeoutMs = 120000, retries = 1, signal, label = '文本模型', lenientThinkingStrip = false, autoMaxTokens = true } = opts;
    const req = this._resolveRequest(opts);
    // max_tokens 自动上限仅作用于 body 组装（官方 DeepSeek → 384K）；autoMaxTokens 为内部开关，不进入请求体
    const out = await this._chatResolved(req, { messages, temperature, maxTokens, responseFormat, timeoutMs, retries, signal, label, lenientThinkingStrip, autoMaxTokens });
    return { ...out, taskId: req.taskId || null, channelId: req.channelId || null, thinking: req.thinking };
  }

  /**
   * JSON 输出：以 response_format=json_object 发起对话，并容错解析返回内容。
   * @returns {Promise<{data:any, raw:string, model:string, finishReason:string|null, usage:object, latencyMs:number}>}
   */
  async chatJson(opts = {}) {
    const res = await this.chat({ temperature: 0.2, ...opts, responseFormat: 'json_object' });
    const content = String(res.content || '');
    const truncated = res.finishReason === 'length';
    let data;
    try {
      data = parseJsonLoose(content);
    } catch (err) {
      throw new AppError(
        ErrorCodes.MODEL_BAD_RESPONSE,
        truncated
          ? `模型返回的 JSON 被截断（finish_reason=length：输出预算不足或思考过程耗尽了 max_tokens）：${err?.message || err}`
          : `模型返回的 JSON 无法解析：${err?.message || err}`,
        {
          status: 502,
          details: {
            preview: content.slice(0, 200),
            tail: content.slice(-200),
            contentLength: content.length,
            finishReason: res.finishReason ?? null,
            truncated,
            usage: res.usage || null,
          },
        },
      );
    }
    if (data === null || typeof data !== 'object') {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型返回的 JSON 必须是对象或数组', {
        status: 502,
        details: { preview: content.slice(0, 200), tail: content.slice(-200), contentLength: content.length, finishReason: res.finishReason ?? null, truncated, usage: res.usage || null },
      });
    }
    return {
      data, raw: res.content, model: res.model, finishReason: res.finishReason, usage: res.usage, latencyMs: res.latencyMs,
      reasoningContent: res.reasoningContent || '', taskId: res.taskId, channelId: res.channelId, thinking: res.thinking,
    };
  }

  /** chatJson 的别名。 */
  async json(opts = {}) {
    return this.chatJson(opts);
  }

  /**
   * 流式对话（SSE：data: {...}\n\n，遇 [DONE] 结束）。
   * @param {object} opts 与 chat 相同，另加 onDelta(deltaText) 回调；retries 默认 0（仅在尚未输出任何内容前重试）
   * @returns {Promise<{content:string, model:string, finishReason:string|null, usage?:object|null, latencyMs:number}>}
   */
  async chatStream(opts = {}) {
    const { retries = 0 } = opts;
    let emitted = false;
    let attempt = 0;
    for (;;) {
      try {
        return await this._streamOnce({ ...opts, onFirstDelta: () => { emitted = true; } });
      } catch (err) {
        if (attempt < retries && !emitted && isRetryableError(err)) {
          attempt++;
          this.logger?.warn?.('文本模型流式请求重试', { attempt, code: err?.code });
          await this.sleepImpl(400 * attempt);
          continue;
        }
        throw err;
      }
    }
  }

  async _streamOnce(opts) {
    const { messages, temperature = 0.2, maxTokens, responseFormat, timeoutMs = 180000, signal, onDelta, label = '文本模型', onFirstDelta, retries, autoMaxTokens = true, ...rest } = opts;
    const req = this._resolveRequest(rest);
    const cfg = this._requireResolved(req);
    const useModel = req.cfg.model;
    const params = thinkingRequestParams(cfg.provider, req.thinking);
    const effectiveMaxTokens = resolveRequestMaxTokens(cfg, maxTokens, { autoMax: autoMaxTokens !== false });
    const body = this._buildBody(messages, { model: useModel, temperature, maxTokens: effectiveMaxTokens, responseFormat, stream: true, thinkingParams: params });
    const url = joinUrl(cfg.baseUrl, 'chat/completions');
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    timer.unref?.();
    const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
    const started = Date.now();
    try {
      let res;
      try {
        res = await this.fetchImpl(url, { method: 'POST', headers: this._headers(cfg, { Accept: 'text/event-stream' }), body: JSON.stringify(body), signal: combined });
      } catch (err) {
        if (timedOut) throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}流式请求超时（${timeoutMs}ms）`, { status: 504, details: { timeoutMs } });
        if (signal?.aborted || err?.name === 'AbortError') throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}流式请求已取消`, { status: 504 });
        throw new AppError(ErrorCodes.MODEL_NETWORK_ERROR, `${label}网络连接失败：${err?.cause?.code || err?.name || 'fetch failed'}`, { status: 502 });
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw classifyHttpStatus(res.status, text, { apiKey: cfg.apiKey, label });
      }
      const contentType = res.headers.get('content-type') || '';
      // 有些兼容端点在流式失败时直接返回 JSON（非 SSE）
      if (!/text\/event-stream/i.test(contentType) && /application\/json/i.test(contentType)) {
        const text = await res.text();
        const data = parseUpstreamJson(text, { apiKey: cfg.apiKey, label });
        if (data?.error) {
          throw new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, `${label}流式请求失败：${sanitizeUpstreamText(data.error.message || JSON.stringify(data.error), { apiKey: cfg.apiKey })}`, { status: 502 });
        }
        const msg = data?.choices?.[0]?.message?.content;
        if (typeof msg !== 'string') throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}流式响应结构异常`, { status: 502 });
        onFirstDelta?.();
        if (msg) await onDelta?.(msg);
        return { content: msg, model: data.model || useModel, finishReason: data.choices?.[0]?.finish_reason ?? null, latencyMs: Date.now() - started };
      }
      if (!res.body) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}流式响应没有响应体`, { status: 502 });
      const reader = res.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buffer = '';
      let content = '';
      let finishReason = null;
      let returnedModel = useModel;
      let usage = null;
      let done = false;
      const handleLine = async (line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':') || !trimmed.startsWith('data:')) return;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') { done = true; return; }
        let obj;
        try { obj = JSON.parse(payload); } catch { return; }
        if (obj?.error) {
          throw new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, `${label}流式输出错误：${sanitizeUpstreamText(obj.error.message || JSON.stringify(obj.error), { apiKey: cfg.apiKey })}`, { status: 502 });
        }
        if (obj.model) returnedModel = obj.model;
        if (obj.usage) usage = obj.usage;
        const choice = obj.choices?.[0];
        const delta = choice?.delta?.content ?? choice?.message?.content ?? '';
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        if (typeof delta === 'string' && delta.length > 0) {
          onFirstDelta?.();
          content += delta;
          await onDelta?.(delta);
        }
      };
      try {
        while (!done) {
          const { value, done: streamDone } = await reader.read();
          if (streamDone) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, idx).replace(/\r$/, '');
            buffer = buffer.slice(idx + 1);
            await handleLine(line);
            if (done) break;
          }
        }
        if (!done) {
          buffer += decoder.decode();
          if (buffer.trim()) await handleLine(buffer);
        }
      } catch (err) {
        if (isAppError(err)) throw err;
        if (timedOut) throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}流式请求超时（${timeoutMs}ms）`, { status: 504 });
        if (signal?.aborted) throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}流式请求已取消`, { status: 504 });
        throw new AppError(ErrorCodes.MODEL_NETWORK_ERROR, `${label}流式响应读取失败：${err?.name || err?.message || 'stream error'}`, { status: 502 });
      } finally {
        try { await reader.cancel(); } catch { /* ignore */ }
      }
      if (!content) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}流式返回内容为空`, { status: 502, details: { finishReason } });
      return { content, model: returnedModel, finishReason, usage, latencyMs: Date.now() - started };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * 连通性测试：发一条极短对话。channel 可传入未保存通道（设置页测试草稿）。
   * - 显式关闭思考（thinking:'off'，各提供商映射为 reasoning_effort:none / reasoning.enabled:false / enable_thinking:false）；
   *   这是确定性/快速测试，避免思考型模型把 max_tokens 全用在 reasoning 上导致 content 为空。
   * - maxTokens 64（不再用 16）；非空 content 即视为连通（不要求精确回复 OK）。
   * - 允许 1 次自动重试：仅对空内容（MODEL_BAD_RESPONSE + emptyContent）或网络/超时/429/5xx 等瞬时错误；
   *   鉴权/参数错误不重试。lenientThinkingStrip=true：若通道拒绝思考参数（400/422），自动剥离后重试一次（不兼容思考参数的非思考型通道可正常通过）。
   */
  async testConnection({ model, channel, override, taskId } = {}) {
    const req = this._resolveRequest({ channel, model, override, taskId, thinking: 'off' });
    const cfg = this._requireResolved(req);
    const useModel = req.cfg.model;
    const started = Date.now();
    const messages = [{ role: 'user', content: '请只回复两个字符：OK' }];
    let lastErr = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await this._chatResolved(req, {
          messages, temperature: 0, maxTokens: 64, timeoutMs: 20000, retries: 0, label: '文本模型连通测试',
          lenientThinkingStrip: true, autoMaxTokens: false, // v0.4.3：连通测试保留 64，不被官方 DeepSeek 384K 自动上限覆盖
        });
        const text = String(res.content || '').trim();
        if (!text) {
          throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '文本模型连通测试返回内容为空或结构异常', {
            status: 502, details: { finishReason: res.finishReason ?? null, emptyContent: true, usage: res.usage || null },
          });
        }
        return {
          ok: true,
          provider: cfg.provider,
          model: res.model || useModel,
          latencyMs: res.latencyMs ?? (Date.now() - started),
          reply: text.slice(0, 80),
          finishReason: res.finishReason ?? null,
          thinking: 'off',
          usage: res.usage,
        };
      } catch (err) {
        lastErr = err;
        const retryable = isRetryableError(err) || (isAppError(err) && err.code === ErrorCodes.MODEL_BAD_RESPONSE && err.details?.emptyContent === true);
        if (attempt === 0 && retryable) {
          this.logger?.warn?.('文本模型连通测试遇到瞬时/空内容响应，自动重试一次', { code: err?.code, finishReason: err?.details?.finishReason ?? null });
          await sleep(300);
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  /** 列出可用模型（GET /models）。channel 可传入未保存通道/拉取模型列表草稿（草稿可暂无模型）。 */
  async listModels({ channel } = {}) {
    const req = this._resolveRequest(channel ? { channel } : {});
    if (channel && !req.cfg.model) req.cfg.model = '__models__';
    const cfg = this._requireResolved(req);
    const url = joinUrl(cfg.baseUrl, 'models');
    const res = await fetchText(this.fetchImpl, url, { method: 'GET', headers: this._headers(cfg), timeoutMs: 15000, apiKey: cfg.apiKey, label: '模型列表' });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label: '模型列表' });
    const rawList = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : null);
    if (!rawList) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型列表响应结构异常', { status: 502 });
    return {
      models: rawList.map((m) => ({ id: String(m?.id ?? m?.name ?? ''), ownedBy: m?.owned_by ?? m?.ownedBy ?? null })).filter((m) => m.id),
      latencyMs: res.latencyMs,
    };
  }
}
