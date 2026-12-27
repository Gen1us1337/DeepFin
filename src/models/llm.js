import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { parseJsonLoose } from '../core/jsonUtil.js';
import { fetchText, joinUrl, withRetry, sleep, sanitizeUpstreamText, parseUpstreamJson, isRetryableError, classifyHttpStatus } from './upstream.js';

function notConfigured(cfg) {
  return new AppError(
    ErrorCodes.MODEL_NOT_CONFIGURED,
    '尚未配置文本模型：请在 设置 → 文本模型 填写官方 DeepSeek API Key（并确认 Base URL 与模型名），保存后再试',
    { status: 400, details: { setting: 'textModel.apiKey', provider: cfg?.provider || 'deepseek' } },
  );
}

/**
 * 文本推理适配器（OpenAI 兼容 /chat/completions），默认指向官方 DeepSeek。
 *
 * 用法：
 *   const llm = new LLMAdapter({ settings, logger });
 *   const { content } = await llm.chat({ messages: [{ role: 'user', content: '你好' }] });
 *   const { data } = await llm.chatJson({ messages, temperature: 0.2 });
 *   await llm.chatStream({ messages, onDelta: (t) => process.stdout.write(t) });
 *   await llm.testConnection(); await llm.listModels();
 *
 * 错误码：MODEL_NOT_CONFIGURED / MODEL_AUTH_FAILED / MODEL_RATE_LIMITED / MODEL_TIMEOUT /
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

  /** 文本模型是否已配置（baseUrl + apiKey + model）。 */
  isConfigured() {
    const c = this._cfg();
    return Boolean(c.baseUrl && c.apiKey && c.model && /^https?:\/\//i.test(c.baseUrl));
  }

  _requireConfigured() {
    const c = this._cfg();
    if (!c.baseUrl || !c.apiKey || !c.model || !/^https?:\/\//i.test(c.baseUrl)) throw notConfigured(c);
    return c;
  }

  /** 配置校验的公开版本：已配置返回配置，否则抛 MODEL_NOT_CONFIGURED。 */
  ensureConfigured() {
    return this._requireConfigured();
  }

  _headers(cfg, extra = {}) {
    return { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json', ...extra };
  }

  _buildBody(messages, { model, temperature, maxTokens, responseFormat, stream, thinking }) {
    if (!Array.isArray(messages) || messages.length === 0) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'messages 不能为空', { status: 400, details: { field: 'messages' } });
    }
    const body = { model, messages, stream: Boolean(stream) };
    if (temperature !== undefined) body.temperature = temperature;
    if (maxTokens !== undefined) body.max_tokens = maxTokens;
    if (responseFormat) body.response_format = { type: responseFormat };
    // 思考型模型（deepseek-flash）可用 thinking:{type:'disabled'} 关闭思考：用于 06 自检/07 提取/圣经更新/短回复/口吻等工具型调用，
    // 避免 reasoning 占满 max_tokens 导致 content 为空，同时显著降低延迟与成本。默认（undefined）保持上游默认行为。
    if (thinking === false) body.thinking = { type: 'disabled' };
    return body;
  }

  async _chatOnce(cfg, { messages, model, temperature, maxTokens, responseFormat, timeoutMs, signal, label, thinking }) {
    const body = this._buildBody(messages, { model, temperature, maxTokens, responseFormat, stream: false, thinking });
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
    if (typeof content !== 'string' || content.length === 0) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}返回内容为空或结构异常`, {
        status: 502,
        details: { finishReason: choice?.finish_reason ?? null, preview: sanitizeUpstreamText(res.text, { apiKey: cfg.apiKey, max: 200 }) },
      });
    }
    const usage = data.usage || {};
    return {
      content,
      reasoningContent: typeof choice.message.reasoning_content === 'string' ? choice.message.reasoning_content : '',
      model: data.model || model,
      finishReason: choice.finish_reason ?? null,
      usage: { promptTokens: usage.prompt_tokens ?? null, completionTokens: usage.completion_tokens ?? null, totalTokens: usage.total_tokens ?? null },
      raw: { id: data.id ?? null, created: data.created ?? null },
      latencyMs: res.latencyMs,
    };
  }

  /**
   * 非流式对话。
   * @param {object} opts
   * @param {Array<{role:string, content:string}>} opts.messages
   * @param {string} [opts.model] 省略用设置里的 textModel.model（flash）
   * @param {number} [opts.temperature=0.2]
   * @param {number} [opts.maxTokens]
   * @param {'json_object'} [opts.responseFormat]
   * @param {number} [opts.timeoutMs=120000]
   * @param {number} [opts.retries=1] 仅对超时/网络/429/5xx 重试
   * @param {AbortSignal} [opts.signal]
   * @param {boolean} [opts.thinking] 传 false 时请求体带 thinking:{type:'disabled'}（关闭思考型模型的 reasoning；仅对支持该参数的上游生效，400 时自动回退不带该参数重试一次）；默认不传
   * @returns {Promise<{content:string, reasoningContent:string, model:string, finishReason:string|null, usage:object, latencyMs:number, raw:object}>}
   */
  async chat({ messages, model, temperature = 0.2, maxTokens, responseFormat, timeoutMs = 120000, retries = 1, signal, label = '文本模型', thinking } = {}) {
    const cfg = this._requireConfigured();
    const useModel = String(model || cfg.model);
    const invoke = (format, useThinking = thinking) => {
      const attempt = () => this._chatOnce(cfg, { messages, model: useModel, temperature, maxTokens, responseFormat: format, timeoutMs, signal, label, thinking: useThinking });
      return withRetry(attempt, { retries, baseDelayMs: 400, onRetry: (err, n) => this.logger?.warn?.('文本模型请求重试', { attempt: n, code: err?.code }) });
    };
    try {
      return await invoke(responseFormat, thinking);
    } catch (err) {
      // 少数 OpenAI 兼容端点不支持 response_format：若上游明确因此 400，去掉后重试一次
      if (responseFormat && isAppError(err) && err.code === ErrorCodes.MODEL_BAD_REQUEST && /response_format|json_object/i.test(err.details?.upstreamMessage || '')) {
        this.logger?.warn?.('上游不支持 response_format，改为普通输出后重试');
        return invoke(undefined, thinking);
      }
      // 不支持 thinking 参数的端点：去掉 thinking 后再试一次（保持原有行为）
      if (thinking === false && isAppError(err) && err.code === ErrorCodes.MODEL_BAD_REQUEST && /thinking/i.test(err.details?.upstreamMessage || '')) {
        this.logger?.warn?.('上游不支持 thinking 参数，按默认思考模式重试');
        return invoke(responseFormat, undefined);
      }
      throw err;
    }
  }

  /**
   * JSON 输出：以 response_format=json_object 发起对话，并容错解析返回内容。
   * @returns {Promise<{data:any, raw:string, model:string, finishReason:string|null, usage:object, latencyMs:number}>}
   */
  async chatJson(opts = {}) {
    const res = await this.chat({ temperature: 0.2, ...opts, responseFormat: 'json_object' });
    let data;
    try {
      data = parseJsonLoose(res.content);
    } catch (err) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `模型返回的 JSON 无法解析：${err?.message || err}`, {
        status: 502,
        details: { preview: String(res.content || '').slice(0, 200) },
      });
    }
    if (data === null || typeof data !== 'object') {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型返回的 JSON 必须是对象或数组', { status: 502 });
    }
    return { data, raw: res.content, model: res.model, finishReason: res.finishReason, usage: res.usage, latencyMs: res.latencyMs };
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

  async _streamOnce({ messages, model, temperature = 0.2, maxTokens, responseFormat, timeoutMs = 180000, signal, onDelta, label = '文本模型', onFirstDelta }) {
    const cfg = this._requireConfigured();
    const useModel = String(model || cfg.model);
    const body = this._buildBody(messages, { model: useModel, temperature, maxTokens, responseFormat, stream: true });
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

  /** 连通性测试：发一条极短对话。未配置抛 MODEL_NOT_CONFIGURED；失败抛归一化错误。 */
  async testConnection({ model } = {}) {
    const cfg = this._requireConfigured();
    const useModel = String(model || cfg.model);
    const started = Date.now();
    const res = await this.chat({
      messages: [{ role: 'user', content: '请只回复两个字符：OK' }],
      model: useModel,
      temperature: 0,
      maxTokens: 16,
      timeoutMs: 20000,
      retries: 0,
      label: '文本模型连通测试',
    });
    return {
      ok: true,
      provider: cfg.provider,
      model: res.model || useModel,
      latencyMs: res.latencyMs ?? (Date.now() - started),
      reply: res.content.trim().slice(0, 80),
      usage: res.usage,
    };
  }

  /** 列出可用模型（GET /models）。 */
  async listModels() {
    const cfg = this._requireConfigured();
    const url = joinUrl(cfg.baseUrl, 'models');
    const res = await fetchText(this.fetchImpl, url, { method: 'GET', headers: this._headers(cfg), timeoutMs: 15000, apiKey: cfg.apiKey, label: '文本模型' });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label: '文本模型' });
    const rawList = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : null);
    if (!rawList) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型列表响应结构异常', { status: 502 });
    return {
      models: rawList.map((m) => ({ id: String(m?.id ?? m?.name ?? ''), ownedBy: m?.owned_by ?? m?.ownedBy ?? null })).filter((m) => m.id),
      latencyMs: res.latencyMs,
    };
  }
}
