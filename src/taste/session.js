import crypto from 'node:crypto';

/**
 * 每本书独立分析会话（v0.3.0）：
 * - prefixFingerprint：固定前缀（system 文本 + 提示词版本 + slim 开关）的 sha256；前缀变化即视为新会话记忆。
 * - rollingSummary：≤约 300 字的短滚动摘要（只保留最近进度/前一章一两句，不追加完整历史；放在缓存前缀之后）。
 * - batchesCount / revision / updatedAt：会话计数；reset 重建会话时 revision+1、滚动摘要清空。
 */
export const SESSION_SCHEMA_VERSION = 1;
export const ROLLING_SUMMARY_MAX = 320;

export function computePrefixFingerprint(systemText, { promptVersion = '', slimContext = true } = {}) {
  return crypto.createHash('sha256').update(`${promptVersion}\n${slimContext ? 'slim' : 'full'}\n${String(systemText || '')}`).digest('hex').slice(0, 32);
}

export function newSession({ bookId = null, prefixFingerprint = null, promptVersion = null, slimContext = null, now = new Date().toISOString() } = {}) {
  return { schemaVersion: SESSION_SCHEMA_VERSION, bookId, prefixFingerprint, prefixChars: 0, promptVersion, slimContext, rollingSummary: '', batchesCount: 0, revision: 0, createdAt: now, updatedAt: now };
}

/**
 * 准备会话：无会话/重置/指纹变化 → 清空滚动摘要并重建；否则沿用（同一会话内前缀保持稳定）。
 * @returns {{session:object, prefixChanged:boolean, reset:boolean}}
 */
export function prepareSession({ existing = null, bookId = null, prefixFingerprint = null, promptVersion = null, prefixChars = 0, slimContext = true, reset = false, now = new Date().toISOString() } = {}) {
  const base = existing && typeof existing === 'object' ? { ...newSession({ bookId, now }), ...existing } : newSession({ bookId, now });
  const mismatch = !base.prefixFingerprint || !prefixFingerprint || base.prefixFingerprint !== prefixFingerprint || base.promptVersion !== promptVersion || base.slimContext !== slimContext;
  const rebuild = Boolean(reset || mismatch);
  const next = {
    ...base, schemaVersion: SESSION_SCHEMA_VERSION, bookId,
    prefixFingerprint, prefixChars, promptVersion, slimContext: Boolean(slimContext),
    rollingSummary: rebuild ? '' : String(base.rollingSummary || '').slice(0, ROLLING_SUMMARY_MAX),
    batchesCount: rebuild ? 0 : (Number(base.batchesCount) || 0),
    revision: rebuild ? (Number(base.revision) || 0) + 1 : (Number(base.revision) || 0),
    updatedAt: now,
  };
  return { session: next, prefixChanged: mismatch, reset: Boolean(reset) };
}

/** 极短滚动摘要（只写最新进度 + 最近一章一两句；不保存/不重发完整历史）。 */
export function buildRollingSummary({ chapterResults = [], previous = '', progress = null, totalChapters = null } = {}) {
  const list = (Array.isArray(chapterResults) ? chapterResults : []).filter((r) => r && typeof r === 'object').sort((a, b) => Number(a.index) - Number(b.index));
  if (list.length === 0) return String(previous || '').slice(0, ROLLING_SUMMARY_MAX);
  const last = list[list.length - 1];
  const hi = Number(last.index) + 1;
  const title = String(last.title || '').trim();
  const summary = String(last.summary || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const done = progress && Number.isFinite(Number(progress.done)) ? `已分析 ${progress.done}/${progress.need ?? progress.total ?? ''} 章` : '';
  const total = totalChapters ? `（全书 ${totalChapters} 章）` : '';
  const text = `已分析至第 ${hi} 章${title ? `《${title}》` : ''}${summary ? `：${summary}` : ''}。${done}${total}`;
  return text.length > ROLLING_SUMMARY_MAX ? text.slice(0, ROLLING_SUMMARY_MAX) + '…' : text;
}

/** 对外只读会话摘要（API 用；不暴露内部多余字段）。 */
export function publicSession(session) {
  if (!session || typeof session !== 'object') return null;
  return {
    bookId: session.bookId || null, prefixFingerprint: session.prefixFingerprint || null, prefixChars: Number(session.prefixChars) || 0,
    promptVersion: session.promptVersion || null, slimContext: session.slimContext ?? null,
    rollingSummary: String(session.rollingSummary || ''), batchesCount: Number(session.batchesCount) || 0, revision: Number(session.revision) || 0,
    createdAt: session.createdAt || null, updatedAt: session.updatedAt || null,
  };
}
