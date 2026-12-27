import { AppError, ErrorCodes, isAppError } from '../core/errors.js';

/** 拼接 baseUrl 与路径（避免双斜杠）。 */
export function joinUrl(baseUrl, pathname) {
  const base = String(baseUrl || '').replace(/\/+$/, '');
  const rel = String(pathname || '').replace(/^\/+/, '');
  return base ? `${base}/${rel}` : `/${rel}`;
}

/** 清洗上游错误文本：压缩空白、抹掉密钥、截断长度。 */
export function sanitizeUpstreamText(text, { apiKey = '', max = 300 } = {}) {
  let s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (apiKey && apiKey.length >= 4) s = s.split(apiKey).join('***');
  if (s.length > max) s = s.slice(0, max) + '…';
  return s;
}

/**
 * 把上游 HTTP 状态码归一化为 DeepFin 错误（AppError）。
 * 状态码约定：MODEL_AUTH_FAILED=502、MODEL_RATE_LIMITED=429、MODEL_BAD_REQUEST=400、MODEL_UPSTREAM_ERROR=502。
 * @param {number} status
 * @param {string} text 上游响应体文本（只取脱敏后的片段进 details）
 * @param {{apiKey?: string, label?: string}} [opts]
 * @returns {AppError}
 */
export function classifyHttpStatus(status, text, { apiKey = '', label = '模型服务' } = {}) {
  const snippet = sanitizeUpstreamText(text, { apiKey, max: 300 });
  const details = { upstreamStatus: status, upstreamMessage: snippet };
  if (status === 401 || status === 403) {
    return new AppError(ErrorCodes.MODEL_AUTH_FAILED, `${label}认证失败（HTTP ${status}），请检查 API Key 是否正确、是否有该模型权限`, { status: 502, details });
  }
  if (status === 429) {
    return new AppError(ErrorCodes.MODEL_RATE_LIMITED, `${label}请求过于频繁或额度不足（HTTP 429），请稍后重试`, { status: 429, details });
  }
  if (status === 400 || status === 404 || status === 422) {
    return new AppError(ErrorCodes.MODEL_BAD_REQUEST, `${label}拒绝了请求（HTTP ${status}）：${snippet || '参数不合法'}`, { status: 400, details });
  }
  if (status >= 500) {
    return new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, `${label}暂时不可用（HTTP ${status}）：${snippet || '上游服务错误'}`, { status: 502, details });
  }
  return new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, `${label}返回异常状态 HTTP ${status}：${snippet || '未知错误'}`, { status: 502, details });
}

/** 是否为可重试错误（限流/超时/网络/5xx）。 */
export function isRetryableError(err) {
  return isAppError(err) && [
    ErrorCodes.MODEL_RATE_LIMITED,
    ErrorCodes.MODEL_TIMEOUT,
    ErrorCodes.MODEL_NETWORK_ERROR,
    ErrorCodes.MODEL_UPSTREAM_ERROR,
  ].includes(err.code);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 发起 HTTP 请求并在超时内读完文本响应体；失败统一归一化为 AppError（不泄露密钥）。
 * 成功返回 {status, ok, headers, text, latencyMs}；非 2xx 抛 classifyHttpStatus。
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {{method?: string, headers?: Record<string,string>, body?: string|Buffer, timeoutMs?: number, signal?: AbortSignal, apiKey?: string, label?: string}} opts
 */
export async function fetchText(fetchImpl, url, { method = 'GET', headers = {}, body, timeoutMs = 60000, signal, apiKey = '', label = '模型服务' } = {}) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
  timer.unref?.();
  const combined = signal ? AbortSignal.any([controller.signal, signal]) : controller.signal;
  const started = Date.now();
  try {
    let res;
    try {
      res = await fetchImpl(url, { method, headers, body, signal: combined });
    } catch (err) {
      if (timedOut) throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}请求超时（${timeoutMs}ms）`, { status: 504, details: { timeoutMs } });
      if (signal?.aborted || err?.name === 'AbortError') throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}请求已取消`, { status: 504, details: { aborted: true } });
      const cause = err?.cause?.code || err?.code || err?.name || 'fetch failed';
      throw new AppError(ErrorCodes.MODEL_NETWORK_ERROR, `${label}网络连接失败：${cause}`, { status: 502, details: { cause: String(cause) } });
    }
    let text;
    try {
      text = await res.text();
    } catch (err) {
      if (timedOut) throw new AppError(ErrorCodes.MODEL_TIMEOUT, `${label}请求超时（${timeoutMs}ms）`, { status: 504, details: { timeoutMs } });
      throw new AppError(ErrorCodes.MODEL_NETWORK_ERROR, `${label}响应读取失败：${err?.name || 'stream error'}`, { status: 502 });
    }
    const latencyMs = Date.now() - started;
    if (!res.ok) throw classifyHttpStatus(res.status, text, { apiKey, label });
    return { status: res.status, ok: true, headers: res.headers, text, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 重试包装：仅对可重试错误重试；退避 baseDelayMs * (attempt+1)。
 * @template T
 * @param {(attempt:number)=>Promise<T>} fn
 * @param {{retries?: number, baseDelayMs?: number, onRetry?: (err:any, attempt:number)=>void}} [opts]
 * @returns {Promise<T>}
 */
export async function withRetry(fn, { retries = 1, baseDelayMs = 300, onRetry } = {}) {
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= retries || !isRetryableError(err)) throw err;
      attempt++;
      onRetry?.(err, attempt);
      await sleep(baseDelayMs * attempt);
    }
  }
}

/** 解析 JSON 文本，失败抛 MODEL_BAD_RESPONSE（带脱敏预览）。 */
export function parseUpstreamJson(text, { apiKey = '', label = '模型服务' } = {}) {
  try {
    return JSON.parse(text);
  } catch {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `${label}返回了无法解析的响应`, {
      status: 502,
      details: { preview: sanitizeUpstreamText(text, { apiKey, max: 200 }) },
    });
  }
}
