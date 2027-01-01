/**
 * 评分 / 我的说明 → 补充说明（analysis.supplement）同步（v0.4.0 C 3A/4A/5A）。
 * - 书籍 meta 新增 userRating（1–5 整数或 null）、userNote（≤1000 字）、userMetaUpdatedAt。
 * - 系统生成块（autoSupplementText）固定格式，写在 supplement 末尾；用户手写内容不覆盖。
 * - 评分/说明变更时：若上次生成块仍原样存在于 supplement 中 → 原地替换/移除；找不到（用户改过/删过）→ 把新块追加到末尾。
 * - 生成块为空（未评分且无说明）且上次生成块仍在 → 移除该块；找不到时不动用户文字。
 */
import { AppError, ErrorCodes } from '../core/errors.js';

export const SUPPLEMENT_MAX_CHARS = 4000;
export const NOTE_MAX_CHARS = 1000;
export const AUTO_SUPPLEMENT_HEADER = '【我的评分与说明（系统生成，随评分/说明自动更新）】';

function bad(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}

/** 规范化评分：null/'' 表示未评分；其余必须是 1–5 的整数（也接受 '4' 这类数字字符串）。 */
export function normalizeUserRating(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = typeof raw === 'string' ? Number(raw.trim()) : raw;
  if (!Number.isInteger(n) || n < 1 || n > 5) throw bad('userRating', '评分必须是 1–5 的整数，或 null（未评分）');
  return n;
}

/** 规范化我的说明：字符串 ≤1000 字（换行统一、trim）。 */
export function normalizeUserNote(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw !== 'string') throw bad('userNote', '我的说明必须是字符串');
  const text = raw.replace(/\r\n?/g, '\n').trim();
  if (text.length > NOTE_MAX_CHARS) throw bad('userNote', `我的说明不能超过 ${NOTE_MAX_CHARS} 字`);
  return text;
}

/** 星级文本：4 → '★★★★☆（4/5）'；null/非法 → '未评分'。 */
export function starText(rating) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return '未评分';
  return '★'.repeat(rating) + '☆'.repeat(5 - rating) + `（${rating}/5）`;
}

/** 生成系统块文本（未评分且无说明 → ''）。 */
export function buildRatingSupplement(rating, note) {
  const r = Number.isInteger(rating) && rating >= 1 && rating <= 5 ? rating : null;
  const n = String(note ?? '').replace(/\r\n?/g, '\n').trim();
  const lines = [];
  if (r) lines.push(`我的评分：${starText(r)}`);
  if (n) lines.push(`我的说明：${n}`);
  if (lines.length === 0) return '';
  return `${AUTO_SUPPLEMENT_HEADER}\n${lines.join('\n')}`;
}

/**
 * 同步 supplement 中的系统生成块。
 * @param {{supplement?:string, prevAuto?:string, rating?:number|null, note?:string}} p
 * @returns {{supplement:string, autoSupplementText:string, changed:boolean}}
 */
export function syncRatingSupplement({ supplement = '', prevAuto = '', rating = null, note = '' } = {}) {
  const current = String(supplement ?? '').replace(/\r\n?/g, '\n').trim();
  const prev = String(prevAuto ?? '').trim();
  const next = buildRatingSupplement(rating, note);
  let out;
  if (prev && current.includes(prev)) {
    out = next ? current.replace(prev, next) : current.replace(prev, '');
  } else if (next) {
    out = current ? `${current}\n\n${next}` : next;
  } else {
    out = current;
  }
  out = out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (out.length > SUPPLEMENT_MAX_CHARS) {
    throw bad('analysis.supplement', `补充说明（含评分/说明系统块）不能超过 ${SUPPLEMENT_MAX_CHARS} 字；请精简手写的补充说明后再试`);
  }
  return { supplement: out, autoSupplementText: next, changed: out !== current };
}

/**
 * 从 meta 读取当前评分/说明并计算同步后的 supplement（供 PATCH /books/:id 使用）。
 * @param {{meta:object, rating?:number|null|undefined, note?:string|undefined, supplementInput?:string|undefined}} p
 */
export function computeMetaSupplementUpdate({ meta, rating, note, supplementInput } = {}) {
  const prevRating = Number.isInteger(meta?.userRating) ? meta.userRating : null;
  const prevNote = typeof meta?.userNote === 'string' ? meta.userNote : '';
  const nextRating = rating === undefined ? prevRating : normalizeUserRating(rating);
  const nextNote = note === undefined ? prevNote : normalizeUserNote(note);
  const baseSupplement = supplementInput === undefined ? String(meta?.analysis?.supplement || '') : String(supplementInput ?? '');
  const synced = syncRatingSupplement({
    supplement: baseSupplement,
    prevAuto: meta?.analysis?.autoSupplementText || '',
    rating: nextRating,
    note: nextNote,
  });
  return { userRating: nextRating, userNote: nextNote, supplement: synced.supplement, autoSupplementText: synced.autoSupplementText };
}
