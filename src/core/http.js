import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, ErrorCodes, isAppError } from './errors.js';

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

/** 给所有响应加基础安全头。HTML 页面使用独立 CSP（禁止内联脚本）。 */
export function applySecurityHeaders(res, { isHtml = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (isHtml) {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
  } else {
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  }
}

/** 发送 JSON 响应。 */
export function sendJson(res, status, payload, extraHeaders = {}) {
  if (res.headersSent) {
    try { res.end(); } catch { /* ignore */ }
    return;
  }
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export function sendOk(res, data, status = 200, extraHeaders = {}) {
  sendJson(res, status, { ok: true, data }, extraHeaders);
}

/** 统一错误响应（错误码 + 中文说明 + 可选 details）。 */
export function sendError(res, err, { logger } = {}) {
  if (res.headersSent) {
    try { res.end(); } catch { /* ignore */ }
    return;
  }
  if (isAppError(err)) {
    sendJson(res, err.status, err.toJSON());
    return;
  }
  logger?.error?.('unhandled request error', { message: err?.message, stack: err?.stack });
  sendJson(res, 500, { ok: false, error: { code: ErrorCodes.INTERNAL_ERROR, message: '服务器内部错误' } });
}

/**
 * 读取原始请求体（带大小上限）。超过上限抛 PAYLOAD_TOO_LARGE(413)。
 * @param {import('node:http').IncomingMessage} req
 * @param {{limit?: number}} [opts]
 * @returns {Promise<Buffer>}
 */
export function readRawBody(req, { limit = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) {
      reject(new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `请求体过大，上限 ${limit} 字节`, { status: 413, details: { limit } }));
      req.resume();
      return;
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > limit) {
        fail(new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `请求体过大，上限 ${limit} 字节`, { status: 413, details: { limit } }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', fail);
    req.on('aborted', () => fail(new AppError(ErrorCodes.BAD_REQUEST, '请求被中断', { status: 400 })));
  });
}

/** 读取并解析 JSON 请求体（空体返回 {}）。 */
export async function readJsonBody(req, { limit = 1024 * 1024 } = {}) {
  const buf = await readRawBody(req, { limit });
  if (buf.length === 0) return {};
  let parsed;
  try {
    parsed = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new AppError(ErrorCodes.BAD_REQUEST, '请求体不是合法 JSON', { status: 400 });
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError(ErrorCodes.BAD_REQUEST, '请求体必须是一个 JSON 对象', { status: 400 });
  }
  return parsed;
}

/** 解析查询参数（单值优先；无值空串）。 */
export function queryObject(searchParams) {
  const out = {};
  for (const [k, v] of searchParams.entries()) out[k] = v;
  return out;
}

/**
 * 把 URL 路径安全地解析为 publicDir 下的绝对路径。
 * 任何 .. 段、NUL、编码后越界、绝对路径注入都会被拒绝（返回 null）。
 * @param {string} publicDir
 * @param {string} pathname 已由 URL 解码前的原始 pathname
 * @returns {string|null}
 */
export function resolveStaticPath(publicDir, pathname) {
  if (typeof pathname !== 'string') return null;
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  if (decoded.includes('\0')) return null;
  if (/[a-zA-Z]:/.test(decoded)) return null;
  const normalized = decoded.replace(/\\/g, '/');
  const segments = normalized.split('/');
  // 任何 .. 段（含编码后的）一律拒绝；空段与 . 允许
  if (segments.some((s) => s === '..')) return null;
  const rel = segments.filter((s) => s && s !== '.').join(path.sep);
  const root = path.resolve(publicDir);
  const resolved = path.resolve(root, rel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

/**
 * 静态文件服务（仅 GET/HEAD）。未命中返回 false，由调用方发送 404。
 */
export async function serveStatic(req, res, { publicDir, pathname }) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  if (pathname === '/api' || pathname.startsWith('/api/')) return false;
  let target = resolveStaticPath(publicDir, pathname);
  if (!target) return false;
  let stat;
  try { stat = await fsp.stat(target); } catch { stat = null; }
  if (stat?.isDirectory()) {
    target = path.join(target, 'index.html');
    try { stat = await fsp.stat(target); } catch { stat = null; }
  }
  if (!stat?.isFile()) return false;
  const ext = path.extname(target).toLowerCase();
  const isHtml = ext === '.html' || ext === '.htm';
  const data = await fsp.readFile(target);
  applySecurityHeaders(res, { isHtml });
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': data.length,
    'Cache-Control': isHtml ? 'no-cache' : 'public, max-age=60',
  });
  if (req.method === 'HEAD') res.end();
  else res.end(data);
  return true;
}

/** 布尔查询参数解析：'1'/'true'/'yes'/'on' → true。 */
export function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

/** 解析非负整数查询参数。 */
export function parseIntParam(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, `参数必须为 ${min}~${max} 的整数`, { status: 400 });
  }
  return n;
}
