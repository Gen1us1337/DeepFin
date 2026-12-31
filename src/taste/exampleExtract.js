import { stripWhitespace } from './validate.js';
import { normalizeSceneType, SCENE_TYPES } from './sceneTypes.js';

/** 档案各层引文的默认场景（粗粒度；逐章分析的引文使用真实 tag / sceneType）。 */
const KIND_SCENE = { plot_type: '其他', style: '氛围', structure: '转折', content: '其他', avoid: '其他', chapter: '其他' };

/**
 * 从单书口味档案（以及逐章分析记录）中抽取例句库条目（v0.2.0 S3：每条带 sceneType）。
 * 顺序：逐章分析引文（若提供）在前，其后偏好情节类型（plot_type）、文风 / 结构 / 内容 / 雷点。
 * 规则：引文经校验（profile / 章节记录中的引文已通过逐字校验）；按去空白文本去重；过短（<6 字）跳过；每本最多 limit 条。
 *
 * @param {object} profile 单书档案（sanitizeBookProfile 产物 / profile.json）
 * @param {object} [meta] 书籍元数据
 * @param {{limit?: number, chapterAnalyses?: Array<object>}} [opts] chapterAnalyses：status==='done' 的章节记录（含 result）
 * @returns {Array<{kind:string, type:string, text:string, source:string, sceneType:string, bookTitle:string}>}
 */
export function extractExamplesFromProfile(profile, meta = {}, { limit = 150, chapterAnalyses = [] } = {}) {
  const p = profile || {};
  const bookTitle = p.bookTitle || p.book || meta.title || '未命名';
  const out = [];
  const seen = new Set();

  const add = (kind, type, quote, sceneType) => {
    if (!quote || typeof quote.text !== 'string') return;
    const text = quote.text.trim();
    if (stripWhitespace(text).length < 6) return;
    const key = stripWhitespace(text);
    if (seen.has(key)) return;
    if (out.length >= limit) return;
    seen.add(key);
    out.push({
      kind, type: String(type || '未分类').trim() || '未分类', text, source: quote.source || '',
      sceneType: normalizeSceneType(sceneType || KIND_SCENE[kind] || '其他'), bookTitle,
    });
  };

  // 逐章分析引文：tag 为场景枚举时直接用，否则取该章主场景；没有则用「其他」/ 文笔 tag 对应「氛围」
  for (const rec of Array.isArray(chapterAnalyses) ? chapterAnalyses : []) {
    const result = rec?.result;
    if (!result) continue;
    const chScene = normalizeSceneType(result.sceneType);
    const tagMap = { 文笔: '氛围', 结构: '转折', 情节: chScene, 人物: chScene, 雷点: '其他' };
    for (const q of result.quotes || []) {
      const tag = String(q.tag || '').trim();
      const scene = SCENE_TYPES.includes(tag) ? tag : (tagMap[tag] || chScene);
      add('chapter', tag || chScene, q, scene);
    }
    if (result.anchor?.text) add('chapter', '锚点', result.anchor, chScene);
  }

  for (const pt of Array.isArray(p.plot_type_profiles) ? p.plot_type_profiles : []) {
    for (const q of pt.quotes || []) add('plot_type', pt.type, q);
  }
  for (const e of Array.isArray(p.style) ? p.style : []) for (const q of e.quotes || []) add('style', e.dimension, q);
  for (const e of Array.isArray(p.structure) ? p.structure : []) for (const q of e.quotes || []) add('structure', e.aspect, q);
  for (const e of Array.isArray(p.content) ? p.content : []) for (const q of e.quotes || []) add('content', e.aspect, q);
  for (const e of Array.isArray(p.avoids) ? p.avoids : []) for (const q of e.quotes || []) add('avoid', e.type, q);
  // S6 视角/角色口吻例句也进入例句库（按「氛围」场景；旧档案没有 povStyles 自动跳过）
  for (const v of Array.isArray(p.povStyles) ? p.povStyles : []) for (const q of v.examples || []) add('pov', v.name, q, '氛围');
  return out;
}
