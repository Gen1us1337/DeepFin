import { stripWhitespace } from './validate.js';

/**
 * 从单书口味档案中抽取例句库条目。
 * 顺序：偏好情节类型（plot_type）在前，其后文风 / 结构 / 内容 / 雷点。
 * 规则：引文经校验（profile 中已通过）；按去空白文本去重；过短（<6 字）跳过；每本最多 limit 条。
 *
 * @param {object} profile 单书档案（sanitizeBookProfile 产物 / profile.json）
 * @param {object} [meta] 书籍元数据
 * @param {{limit?: number}} [opts]
 * @returns {Array<{kind:string, type:string, text:string, source:string, bookTitle:string}>}
 */
export function extractExamplesFromProfile(profile, meta = {}, { limit = 150 } = {}) {
  const p = profile || {};
  const bookTitle = p.bookTitle || p.book || meta.title || '未命名';
  const out = [];
  const seen = new Set();

  const add = (kind, type, quote) => {
    if (!quote || typeof quote.text !== 'string') return;
    const text = quote.text.trim();
    if (stripWhitespace(text).length < 6) return;
    const key = stripWhitespace(text);
    if (seen.has(key)) return;
    if (out.length >= limit) return;
    seen.add(key);
    out.push({ kind, type: String(type || '未分类').trim() || '未分类', text, source: quote.source || '', bookTitle });
  };

  for (const pt of Array.isArray(p.plot_type_profiles) ? p.plot_type_profiles : []) {
    for (const q of pt.quotes || []) add('plot_type', pt.type, q);
  }
  for (const e of Array.isArray(p.style) ? p.style : []) for (const q of e.quotes || []) add('style', e.dimension, q);
  for (const e of Array.isArray(p.structure) ? p.structure : []) for (const q of e.quotes || []) add('structure', e.aspect, q);
  for (const e of Array.isArray(p.content) ? p.content : []) for (const q of e.quotes || []) add('content', e.aspect, q);
  for (const e of Array.isArray(p.avoids) ? p.avoids : []) for (const q of e.quotes || []) add('avoid', e.type, q);
  return out;
}
