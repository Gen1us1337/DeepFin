import path from 'node:path';
import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { atomicWriteFile, ensureDir } from '../core/atomic.js';
import { randomToken } from '../core/ids.js';
import { fetchText, joinUrl, withRetry, parseUpstreamJson, classifyHttpStatus, sanitizeUpstreamText } from './upstream.js';
import { resolveTaskModel } from './modelResolver.js';

const SIZE_RE = /^\d{2,5}x\d{2,5}$/;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

function notConfigured(cfg, taskId = 'image.generate') {
  return new AppError(
    ErrorCodes.MODEL_NOT_CONFIGURED,
    '尚未配置画图模型：请在 设置 → 模型与思考 为提供商通道填写 API Key，并确认任务「画图（画图工坊 / 人物形象图）」分配了 image 能力模型',
    // setting 字段保留旧值以兼容既有调用方/测试；语义已迁移为 channels + taskModels
    { status: 400, details: { setting: 'imageModel.apiKey', provider: cfg?.provider || 'siliconflow', taskId } },
  );
}

function cfgFromChannel(channel, modelOverride = null) {
  const baseUrl = String(channel?.baseUrl || '').trim();
  const firstImage = (channel?.models || []).find((m) => Array.isArray(m.capabilities) && m.capabilities.includes('image'));
  const model = String(modelOverride || channel?.model || firstImage?.id || channel?.models?.[0]?.id || '').trim();
  return {
    provider: channel?.provider || 'custom', baseUrl,
    model, fallbackModel: '', apiKey: String(channel?.apiKey || ''), channelId: channel?.id || null,
  };
}

/** 根据文件头识别图片 MIME；无法识别返回 null。 */
export function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  if (buf.subarray(0, 6).toString('latin1').startsWith('GIF8')) return 'image/gif';
  return null;
}

const EXT_BY_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };

/**
 * 画图适配器（OpenAI 兼容 /images/generations，默认硅基流动）。
 * 参数：image_size（默认 1024x1024）、请求头 X-Enable-Watermark: 0。
 * 返回 url → 下载保存；返回 b64_json → 解码保存。主模型失败用 fallbackModel 重试一次。
 * 本里程碑只交付适配器与测试，不接创作台。
 */
export class ImageAdapter {
  /**
   * @param {object} deps
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {string} deps.imagesDir 保存图片的目录（data/images）
   * @param {object} [deps.logger]
   * @param {typeof fetch} [deps.fetchImpl]
   * @param {number} [deps.maxBytes]
   */
  constructor({ settings, imagesDir, logger, fetchImpl = globalThis.fetch, maxBytes = MAX_IMAGE_BYTES }) {
    this.settings = settings;
    this.imagesDir = imagesDir;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.maxBytes = maxBytes;
  }

  /** 解析本次画图请求的通道/模型/备用模型（channel 仅用于设置页草稿测试）。 */
  _resolve({ taskId = 'image.generate', override, channel, model } = {}) {
    if (channel) {
      const cfg = cfgFromChannel(channel, model || null);
      return { cfg, fallbackModel: null, taskId: null };
    }
    const resolved = resolveTaskModel(this.settings, taskId, override || null);
    const cfg = {
      provider: resolved.channel.provider, baseUrl: String(resolved.channel.baseUrl || '').trim(),
      model: resolved.model, fallbackModel: resolved.fallbackModel || '', apiKey: String(resolved.channel.apiKey || ''),
      channelId: resolved.channelId, channelName: resolved.channel.name || null,
    };
    return { cfg, fallbackModel: resolved.fallbackModel || null, taskId };
  }

  /** 兼容旧调用：读取旧 imageModel 字段（仅供诊断/旧测试，不参与任务路由）。 */
  _cfg() {
    const m = this.settings.getEffective()?.imageModel || {};
    return {
      provider: m.provider || 'siliconflow', baseUrl: String(m.baseUrl || '').trim(),
      model: String(m.model || '').trim(), fallbackModel: String(m.fallbackModel || '').trim(), apiKey: String(m.apiKey || ''),
    };
  }

  _valid(c) {
    return Boolean(c && c.baseUrl && c.apiKey && c.model && /^https?:\/\//i.test(c.baseUrl));
  }

  isConfigured(taskId = 'image.generate', override = null) {
    try { return this._valid(this._resolve({ taskId, override }).cfg); } catch { return false; }
  }

  _requireConfigured(opts = {}) {
    let req;
    try { req = this._resolve(opts); } catch (err) {
      if (err?.code === ErrorCodes.MODEL_NOT_CONFIGURED || err?.code === ErrorCodes.IMAGE_MODEL_NOT_CONFIGURED) throw err;
      throw err;
    }
    const c = req.cfg;
    if (!this._valid(c)) throw notConfigured(c, opts.taskId || 'image.generate');
    return req;
  }

  /** 配置校验公开版本：返回解析后的 {cfg,fallbackModel}，否则抛 MODEL_*（能力/通道错误原样抛出）。 */
  ensureConfigured(opts = {}) {
    return this._requireConfigured(opts);
  }

  async _downloadImage(url, cfg, { timeoutMs, signal }) {
    if (!/^https?:\/\//i.test(url)) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '画图服务返回的图片地址不是合法 URL', { status: 502 });
    }
    const run = async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      timer.unref?.();
      const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
      try {
        let res;
        try {
          res = await this.fetchImpl(url, { method: 'GET', signal: combined });
        } catch (err) {
          if (timedOut || err?.name === 'AbortError') throw new AppError(ErrorCodes.MODEL_TIMEOUT, '下载生成的图片超时', { status: 504, details: { timeoutMs } });
          throw new AppError(ErrorCodes.MODEL_NETWORK_ERROR, `下载生成的图片失败：${err?.cause?.code || err?.name || 'fetch failed'}`, { status: 502 });
        }
        if (!res.ok) throw classifyHttpStatus(res.status, `图片下载返回 HTTP ${res.status}`, { label: '画图服务图片下载' });
        const len = Number(res.headers.get('content-length'));
        if (Number.isFinite(len) && len > this.maxBytes) {
          throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '生成的图片超过大小上限', { status: 502, details: { limit: this.maxBytes } });
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.length === 0 || buf.length > this.maxBytes) {
          throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, buf.length === 0 ? '下载的图片为空' : '生成的图片超过大小上限', { status: 502, details: { limit: this.maxBytes } });
        }
        return { buffer: buf, contentType: res.headers.get('content-type') || '' };
      } finally {
        clearTimeout(timer);
      }
    };
    return withRetry(run, { retries: 1, baseDelayMs: 400 });
  }

  async _generateOnce(cfg, model, { prompt, negativePrompt, size, seed, n, timeoutMs, signal, label }) {
    const body = { model, prompt, image_size: size, batch_size: n };
    if (negativePrompt) body.negative_prompt = negativePrompt;
    if (Number.isInteger(seed)) body.seed = seed;
    const url = joinUrl(cfg.baseUrl, 'images/generations');
    const res = await fetchText(this.fetchImpl, url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-Enable-Watermark': '0',
      },
      body: JSON.stringify(body),
      timeoutMs,
      signal,
      apiKey: cfg.apiKey,
      label,
    });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label });
    const list = Array.isArray(data?.data) ? data.data : [];
    if (list.length === 0) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}没有返回图片`, { status: 502, details: { preview: sanitizeUpstreamText(res.text, { apiKey: cfg.apiKey, max: 200 }) } });
    }
    const images = [];
    for (const item of list) {
      let buffer;
      let mime = null;
      if (typeof item?.b64_json === 'string' && item.b64_json.length > 0) {
        buffer = Buffer.from(item.b64_json, 'base64');
        if (buffer.length === 0) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '画图服务返回的 b64_json 无法解码', { status: 502 });
        if (buffer.length > this.maxBytes) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '生成的图片超过大小上限', { status: 502 });
        mime = sniffImageMime(buffer);
      } else if (typeof item?.url === 'string' && item.url.length > 0) {
        const downloaded = await this._downloadImage(item.url, cfg, { timeoutMs: Math.min(timeoutMs, 60000), signal });
        buffer = downloaded.buffer;
        mime = sniffImageMime(buffer) || (downloaded.contentType.startsWith('image/') ? downloaded.contentType.split(';')[0] : null);
      } else {
        throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '画图服务返回条目缺少 url / b64_json', { status: 502 });
      }
      if (!mime) {
        throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '画图服务返回的内容不是可识别的图片（PNG/JPEG/WEBP/GIF）', { status: 502 });
      }
      const fileName = `img_${Date.now().toString(36)}_${randomToken(4)}.${EXT_BY_MIME[mime] || 'png'}`;
      const absolutePath = path.join(this.imagesDir, fileName);
      await ensureDir(this.imagesDir);
      await atomicWriteFile(absolutePath, buffer);
      images.push({ fileName, absolutePath, bytes: buffer.length, mime, size, model, seed: Number.isInteger(item?.seed) ? item.seed : (Number.isInteger(seed) ? seed : null) });
    }
    return { images, model: data.model || model, usage: data.usage || null, latencyMs: res.latencyMs };
  }

  _shouldFallback(err) {
    return isAppError(err) && [
      ErrorCodes.MODEL_BAD_REQUEST,
      ErrorCodes.MODEL_TIMEOUT,
      ErrorCodes.MODEL_NETWORK_ERROR,
      ErrorCodes.MODEL_UPSTREAM_ERROR,
      ErrorCodes.MODEL_RATE_LIMITED,
      ErrorCodes.MODEL_BAD_RESPONSE,
    ].includes(err.code);
  }

  /**
   * 生成图片并保存到 data/images/。
   * @param {object} opts
   * @param {string} opts.prompt 正向提示词
   * @param {string} [opts.negativePrompt]
   * @param {string} [opts.size='1024x1024'] 形如 1024x1024（作为 image_size 发送）
   * @param {number} [opts.seed]
   * @param {string} [opts.model] 覆盖主模型
   * @param {number} [opts.n=1] 张数（1~4）
   * @param {number} [opts.timeoutMs=120000]
   * @param {AbortSignal} [opts.signal]
   * @returns {Promise<{images:Array<{fileName:string, absolutePath:string, bytes:number, mime:string, size:string, model:string, seed:number|null}>, requestedModel:string, model:string, fallbackUsed:boolean, latencyMs:number}>}
   */
  async generate({ prompt, negativePrompt, size = '1024x1024', seed, model, n = 1, timeoutMs = 120000, signal, taskId = 'image.generate', override, channel } = {}) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'prompt 不能为空', { status: 400, details: { field: 'prompt' } });
    if (prompt.length > 4000) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'prompt 过长（上限 4000 字符）', { status: 400 });
    if (!SIZE_RE.test(String(size))) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'size 必须形如 1024x1024', { status: 400, details: { field: 'size' } });
    if (!Number.isInteger(n) || n < 1 || n > 4) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'n 必须是 1~4 的整数', { status: 400 });
    if (seed !== undefined && !Number.isInteger(seed)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'seed 必须是整数', { status: 400 });
    const req = this._requireConfigured({ taskId, override, channel });
    const cfg = req.cfg;
    const requestedModel = String(model || cfg.model);
    const models = [requestedModel];
    const fallbackModel = channel ? '' : (req.fallbackModel || '');
    if (fallbackModel && fallbackModel !== requestedModel) models.push(fallbackModel);
    const started = Date.now();
    let lastErr = null;
    for (let i = 0; i < models.length; i++) {
      const useModel = models[i];
      try {
        const result = await this._generateOnce(cfg, useModel, {
          prompt: prompt.trim(),
          negativePrompt,
          size,
          seed,
          n,
          timeoutMs,
          signal,
          label: i === 0 ? '画图模型' : `画图备用模型（${useModel}）`,
        });
        if (i > 0) this.logger?.warn?.('画图主模型失败，已使用备用模型', { requestedModel, fallbackModel: useModel, cause: lastErr?.code });
        return { images: result.images, requestedModel, model: result.model, fallbackUsed: i > 0, latencyMs: Date.now() - started };
      } catch (err) {
        lastErr = err;
        const canTryNext = i < models.length - 1 && this._shouldFallback(err);
        if (!canTryNext) {
          if (isAppError(err)) {
            err.details = { ...(err.details || {}), model: useModel, modelsTried: models.slice(0, i + 1) };
          }
          throw err;
        }
        this.logger?.warn?.('画图主模型失败，尝试备用模型', { model: useModel, code: err?.code, message: err?.message });
      }
    }
    throw lastErr || new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, '画图失败', { status: 502 });
  }

  _headers(cfg) {
    return { Authorization: `Bearer ${cfg.apiKey}`, Accept: 'application/json' };
  }

  /** 列出模型（GET /models），供零成本连通性检查；可传未保存 channel（草稿拉取）。 */
  async listModels({ channel, override, taskId = 'image.generate' } = {}) {
    const req = this._requireConfigured({ channel, override, taskId });
    const cfg = req.cfg;
    const url = joinUrl(cfg.baseUrl, 'models');
    const res = await fetchText(this.fetchImpl, url, { method: 'GET', headers: this._headers(cfg), timeoutMs: 15000, apiKey: cfg.apiKey, label: '画图模型' });
    const data = parseUpstreamJson(res.text, { apiKey: cfg.apiKey, label: '画图模型' });
    const rawList = Array.isArray(data?.data) ? data.data : (Array.isArray(data?.models) ? data.models : null);
    if (!rawList) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '画图模型列表响应结构异常', { status: 502 });
    return { models: rawList.map((m) => ({ id: String(m?.id ?? m?.name ?? ''), ownedBy: m?.owned_by ?? null })).filter((m) => m.id), latencyMs: res.latencyMs };
  }

  /** 连通性测试：只拉模型列表验证地址与密钥，不生成图片（避免产生费用）；可传草稿 channel/model。 */
  async testConnection({ model, channel, override } = {}) {
    const req = this._requireConfigured({ channel, override });
    const cfg = req.cfg;
    const started = Date.now();
    let list;
    try {
      list = await this.listModels({ channel, override });
    } catch (err) {
      if (isAppError(err) && (err.code === ErrorCodes.MODEL_BAD_REQUEST || err.code === ErrorCodes.MODEL_BAD_RESPONSE)) {
        return { ok: false, provider: cfg.provider, model: model || cfg.model, latencyMs: Date.now() - started, checked: 'models', message: '接口已连通但未能读取模型列表（端点可能不支持 GET /models），请通过实际生成验证' };
      }
      throw err;
    }
    const ids = list.models.map((m) => m.id);
    const target = String(model || cfg.model);
    const fallback = channel ? '' : (req.fallbackModel || '');
    return {
      ok: true,
      provider: cfg.provider,
      model: target,
      modelAvailable: ids.includes(target),
      fallbackModel: fallback || null,
      fallbackAvailable: fallback ? ids.includes(fallback) : null,
      latencyMs: Date.now() - started,
      checked: 'models',
      note: '仅验证接口连通、密钥与模型列表（未生成图片，不产生画图费用）',
    };
  }
}
