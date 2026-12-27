/**
 * 知鱼 DeepFin · 统一 API 客户端（原生 fetch + EventSource，无依赖）
 *
 * - 所有请求走同源 /api/v1，统一解包 {ok:true,data} / {ok:false,error}，错误抛 ApiError（含中文友好 message）。
 * - API Token：启用后，普通请求带 Authorization: Bearer <token>；SSE 与受控媒体 URL 通过 withToken() 追加 ?token=。
 *   Token 只保存在本机浏览器 localStorage（deepfin.apiToken），绝不写入 DOM 之外的日志或外部请求。
 * - 401 时派发 window 事件 'deepfin:auth-required'，由 app.js 弹出令牌输入框；用户填入后重试当前页面。
 * - subscribeTask：订阅任务 SSE（/tasks/:id/events?token=…）；EventSource 失败（含鉴权失败/网络）时自动回退为轮询 GET /tasks/:id。
 */

const BASE = '/api/v1';
const TOKEN_KEY = 'deepfin.apiToken';

/** 统一 API 错误：code 为后端稳定错误码（或 NETWORK_ERROR / HTTP_xxx）。 */
export class ApiError extends Error {
  constructor(error, status = 0) {
    super(error?.message || '请求失败');
    this.name = 'ApiError';
    this.code = error?.code || (status ? `HTTP_${status}` : 'UNKNOWN');
    this.status = status;
    this.details = error?.details;
  }
}

function storageGet(key) {
  try { return localStorage.getItem(key) || ''; } catch { return ''; }
}
function storageSet(key, value) {
  try {
    if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
  } catch { /* localStorage 不可用时仅本次会话内存保存 */ }
}

let token = storageGet(TOKEN_KEY);

/** 当前浏览器是否保存了 API Token（不暴露给非本机）。 */
export function hasToken() { return Boolean(token); }

/** 供设置页展示/复制本浏览器保存的 Token；无则返回 ''。 */
export function getToken() { return token; }

/** 保存 Token 到本机浏览器（空字符串 = 清除）。 */
export function setToken(value) {
  token = String(value || '').trim();
  storageSet(TOKEN_KEY, token);
}

/** 给同源 URL 追加 ?token=（仅 SSE 与受控媒体使用；Token 未设置时原样返回）。 */
export function withToken(path) {
  if (!token) return path;
  return `${path}${path.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
}

/** 把服务端返回的受控媒体路径（/api/v1/... 或相对路径）转成可直接用于 img src 的带鉴权 URL。 */
export function mediaUrl(url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url) || url.startsWith('data:') || url.startsWith('blob:')) return url;
  return withToken(url.startsWith('/') ? url : `/api/v1/${url.replace(/^\/+/, '')}`);
}

function isApiEnvelope(json) {
  return json && typeof json === 'object' && typeof json.ok === 'boolean';
}

/**
 * 发起 API 请求。
 * @param {string} path 以 / 开头、相对 /api/v1 的路径（可带 query）
 * @param {object} [opts] {method, body, rawBody, headers, signal}
 *   - body：对象 → JSON；FormData → multipart（不手动设 Content-Type）
 *   - rawBody：字符串/Blob 原样发送
 * @returns {Promise<any>} data 字段（部分端点返回完整 json 时由调用方用 requestEnvelope）
 */
export async function request(path, { method = 'GET', body, rawBody, headers = {}, signal } = {}) {
  const h = { Accept: 'application/json', ...headers };
  let payload;
  if (rawBody !== undefined) {
    payload = rawBody;
  } else if (body instanceof FormData) {
    payload = body;
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    if (!h['Content-Type']) h['Content-Type'] = 'application/json';
  }
  if (token) h.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(BASE + path, { method, headers: h, body: payload, signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw new ApiError({ code: 'ABORTED', message: '请求已取消' }, 0);
    throw new ApiError({ code: 'NETWORK_ERROR', message: '无法连接本地服务（127.0.0.1），请确认知鱼 DeepFin 正在运行' }, 0);
  }
  const ct = res.headers.get('content-type') || '';
  let json = null;
  if (ct.includes('application/json')) {
    try { json = await res.json(); } catch { json = null; }
  } else {
    const text = await res.text().catch(() => '');
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  }
  if (!res.ok || !isApiEnvelope(json) || json.ok === false) {
    const error = isApiEnvelope(json) && json.error ? json.error : { code: `HTTP_${res.status}`, message: `请求失败（HTTP ${res.status}）` };
    if (res.status === 401) window.dispatchEvent(new CustomEvent('deepfin:auth-required', { detail: { path } }));
    throw new ApiError(error, res.status);
  }
  return json.data;
}

/** 上传 multipart 文件/表单（供导入书籍等使用）。 */
export async function upload(path, formData, { signal } = {}) {
  return request(path, { method: 'POST', body: formData, signal });
}

/** 验证给定 Token 是否可用（不改变当前保存的 Token）：成功后由调用方 setToken。 */
export async function verifyToken(candidate) {
  let res;
  try {
    res = await fetch(`${BASE}/settings`, { headers: { Accept: 'application/json', Authorization: `Bearer ${candidate}` }, cache: 'no-store' });
  } catch {
    throw new ApiError({ code: 'NETWORK_ERROR', message: '无法连接本地服务，请确认知鱼 DeepFin 正在运行' }, 0);
  }
  if (res.status === 401) throw new ApiError({ code: 'UNAUTHORIZED', message: 'Token 不正确，或 API Token 尚未启用' }, 401);
  let json = null;
  try { json = await res.json(); } catch { json = null; }
  if (!res.ok || !json?.ok) {
    throw new ApiError(json?.error || { code: `HTTP_${res.status}`, message: `验证失败（HTTP ${res.status}）` }, res.status);
  }
  return json.data;
}

export const get = (path, opts = {}) => request(path, { ...opts, method: 'GET' });
export const post = (path, body = {}, opts = {}) => request(path, { ...opts, method: 'POST', body });
export const put = (path, body = {}, opts = {}) => request(path, { ...opts, method: 'PUT', body });
export const patch = (path, body = {}, opts = {}) => request(path, { ...opts, method: 'PATCH', body });
export const del = (path, opts = {}) => request(path, { ...opts, method: 'DELETE' });

/** 任务状态是否终态（与后端 TaskManager 一致）。 */
export function isTerminalStatus(status) {
  return ['completed', 'failed', 'interrupted', 'cancelled'].includes(status);
}

/**
 * 订阅任务进度：SSE 优先，失败自动回退轮询。
 *
 * @param {string} taskId
 * @param {object} handlers
 * @param {(task:object)=>void} [handlers.onTask] 每次状态/进度变化（含快照/轮询结果）；task 至少含 {status, progress, stage, message, error?, result?}
 * @param {(task:object)=>void} [handlers.onDone] 进入终态时调用一次
 * @param {(err:Error)=>void} [handlers.onError] SSE 与轮询都失败时
 * @returns {{close: () => void}}
 */
export function subscribeTask(taskId, handlers = {}) {
  let closed = false;
  let done = false;
  let es = null;
  let pollTimer = null;
  let source = 'sse';

  const finish = (task) => {
    if (closed || done) return;
    done = true;
    try { es?.close(); } catch { /* ignore */ }
    if (pollTimer) clearInterval(pollTimer);
    try { handlers.onTask?.(task); } catch (err) { console.error(err); }
    try { handlers.onDone?.(task); } catch (err) { console.error(err); }
  };
  const handle = (task) => {
    if (closed || done || !task) return;
    try { handlers.onTask?.(task); } catch (err) { console.error(err); }
    if (isTerminalStatus(task.status)) finish(task);
  };

  const startPolling = () => {
    if (closed || done) return;
    source = 'poll';
    try { es?.close(); } catch { /* ignore */ }
    es = null;
    const poll = async () => {
      try {
        const data = await get(`/tasks/${encodeURIComponent(taskId)}`, { signal: undefined });
        if (closed || done) return;
        handle(data?.task || null);
      } catch (err) {
        if (err?.code === 'UNAUTHORIZED' || err?.code === 'TASK_NOT_FOUND' || err?.code === 'HTTP_404') {
          if (closed) return;
          done = true;
          if (pollTimer) clearInterval(pollTimer);
          handlers.onError?.(err);
        }
      }
    };
    poll();
    pollTimer = setInterval(poll, 800);
  };

  // 先用一次 GET 拿到当前快照（EventSource 只推送新事件；也用于判定是否已终态）
  (async () => {
    let snapshot = null;
    try {
      const data = await get(`/tasks/${encodeURIComponent(taskId)}`);
      snapshot = data?.task || null;
    } catch (err) {
      if (closed) return;
      if (err?.code === 'TASK_NOT_FOUND' || err?.code === 'HTTP_404') { done = true; handlers.onError?.(err); return; }
      if (err?.code === 'UNAUTHORIZED') { /* 交给 app 的鉴权弹窗；仍尝试轮询等待 */ }
    }
    if (closed || done) return;
    if (snapshot) {
      handle(snapshot);
      if (done) return;
    }
    try {
      es = new EventSource(withToken(`/api/v1/tasks/${encodeURIComponent(taskId)}/events`));
    } catch {
      startPolling();
      return;
    }
    const onEvent = (type) => (ev) => {
      if (closed || done) return;
      let payload = null;
      try { payload = JSON.parse(ev.data); } catch { payload = null; }
      if (!payload) return;
      if (type === 'snapshot' && payload.task) { handle(payload.task); return; }
      const task = { ...(snapshot || {}), taskId, status: payload.status || type, progress: payload.progress ?? snapshot?.progress ?? 0, stage: payload.stage ?? snapshot?.stage, message: payload.message ?? snapshot?.message, error: payload.error ?? null, result: payload.result ?? null };
      snapshot = task;
      handle(task);
    };
    for (const type of ['snapshot', 'created', 'progress', 'update', 'completed', 'failed', 'cancelled', 'interrupted']) {
      es.addEventListener(type, onEvent(type));
    }
    es.onerror = () => {
      if (closed || done) return;
      if (source === 'sse') startPolling();
    };
  })();

  return {
    close() {
      closed = true;
      if (pollTimer) clearInterval(pollTimer);
      try { es?.close(); } catch { /* ignore */ }
    },
  };
}

/** 取消任务（仅 book_analysis / taste_rebuild 支持）。 */
export function cancelTask(taskId) {
  return post(`/tasks/${encodeURIComponent(taskId)}/cancel`, {});
}
