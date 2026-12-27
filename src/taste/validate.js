import { AppError, ErrorCodes } from '../core/errors.js';

/**
 * 引文校验与 01/02/03 输出清洗。
 * 规则：
 *  - 引文「逐字引用原文」：去除所有空白后，必须是原文某一章的子串（最短 4 字）。
 *  - 校验失败：重试由 pipeline 负责；仍失败则丢弃该引文；没有有效引文的条目整条丢弃，并标注 degraded。
 *  - 每条例句的 source 覆盖为实际所在章（「第 N 章」），避免模型标错出处。
 */

/** 去除全部空白字符（比较引文用）。 */
export function stripWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, '');
}

/** 归一化引文展示文本：去除首尾空白、压缩换行。 */
function cleanQuoteText(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function cleanStr(value, max = 300) {
  if (typeof value !== 'string') return '';
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

/**
 * 基于整本书章节构建引文校验器。
 * @param {Array<{title?:string, content:string}>} chapters
 * @returns {(text:string)=>{ok:true, chapterIndex:number, chapterNumber:number, source:string}|{ok:false, reason:string}}
 */
export function makeQuoteValidator(chapters) {
  const normChapters = (Array.isArray(chapters) ? chapters : []).map((c) => stripWhitespace(c?.content));
  const cache = new Map();
  return function validateQuote(text) {
    if (typeof text !== 'string') return { ok: false, reason: 'not_string' };
    const norm = stripWhitespace(text);
    if (norm.length < 4) return { ok: false, reason: 'too_short' };
    if (norm.length > 1200) return { ok: false, reason: 'too_long' };
    if (cache.has(norm)) return cache.get(norm);
    let result = { ok: false, reason: 'not_found' };
    for (let i = 0; i < normChapters.length; i++) {
      if (normChapters[i].includes(norm)) {
        result = { ok: true, chapterIndex: i, chapterNumber: i + 1, source: `第 ${i + 1} 章` };
        break;
      }
    }
    cache.set(norm, result);
    return result;
  };
}

/**
 * 清洗一组引文：逐条校验、去重、最多保留 max 条。
 * @returns {{quotes: Array<{text:string, source:string}>, dropped: Array<{text:string, reason:string}>, total:number}}
 */
export function sanitizeQuotes(quotes, validator, { max = 3 } = {}) {
  const list = Array.isArray(quotes) ? quotes : [];
  const kept = [];
  const dropped = [];
  const seen = new Set();
  let total = 0;
  for (const q of list) {
    const rawText = typeof q === 'string' ? q : q?.text;
    if (typeof rawText !== 'string') { dropped.push({ text: '', reason: 'invalid_shape' }); total++; continue; }
    total++;
    const text = cleanQuoteText(rawText);
    const v = validator(text);
    if (!v.ok) {
      dropped.push({ text: text.slice(0, 80), reason: v.reason });
      continue;
    }
    const key = stripWhitespace(text);
    if (seen.has(key)) continue;
    seen.add(key);
    if (kept.length < max) kept.push({ text, source: v.source });
  }
  return { quotes: kept, dropped, total };
}

/**
 * 清洗 01 分块抽取结果。
 * 保留条件：style/structure/content/plot_types 需要有 observation/description 且有 ≥1 条有效引文；
 *           avoids 需要有 observation 或 evidence，且有 ≥1 条有效引文。
 * @returns {{extraction:object, stats:object, degraded:boolean}}
 */
export function sanitizeMapExtraction(raw, { bookTitle = '', chapterId = '', blockId = '', validator, maxEntries = 12 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '分块抽取结果不是 JSON 对象', { status: 502 });
  }
  const stats = { quotesTotal: 0, quotesKept: 0, quotesDropped: 0, entriesTotal: 0, entriesKept: 0, entriesDropped: 0 };
  const droppedQuotes = [];
  const clean = { book: cleanStr(raw.book, 120) || bookTitle, chapter: chapterId, block_id: blockId, style: [], structure: [], content: [], avoids: [], plot_types: [] };

  function takeQuotes(entry) {
    const res = sanitizeQuotes(entry?.quotes, validator, { max: 3 });
    stats.quotesTotal += res.total;
    stats.quotesKept += res.quotes.length;
    stats.quotesDropped += res.dropped.length;
    for (const d of res.dropped) if (droppedQuotes.length < 20) droppedQuotes.push(d);
    return res.quotes;
  }
  function addEntry(target, entry, { labelKey, textKey, avoid = false }) {
    if (target.length >= maxEntries) { stats.entriesTotal++; stats.entriesDropped++; return; }
    stats.entriesTotal++;
    const label = cleanStr(entry?.[labelKey], 60) || '未分类';
    const text = cleanStr(entry?.[textKey], 400);
    const quotes = takeQuotes(entry);
    if (avoid) {
      // avoids 条目需要有 observation 或 evidence，且必须有 ≥1 条通过校验的引文
      const evidence = cleanStr(entry?.evidence, 400);
      if ((!text && !evidence) || quotes.length === 0) { stats.entriesDropped++; return; }
      target.push({ type: label, observation: cleanStr(entry?.observation, 400), evidence, quotes });
    } else if (!text || quotes.length === 0) {
      stats.entriesDropped++;
      return;
    } else {
      target.push({ [labelKey]: label, [textKey]: text, quotes });
    }
    stats.entriesKept++;
  }

  for (const e of Array.isArray(raw.style) ? raw.style : []) addEntry(clean.style, e, { labelKey: 'dimension', textKey: 'observation' });
  for (const e of Array.isArray(raw.structure) ? raw.structure : []) addEntry(clean.structure, e, { labelKey: 'aspect', textKey: 'observation' });
  for (const e of Array.isArray(raw.content) ? raw.content : []) addEntry(clean.content, e, { labelKey: 'aspect', textKey: 'observation' });
  for (const e of Array.isArray(raw.avoids) ? raw.avoids : []) addEntry(clean.avoids, e, { labelKey: 'type', textKey: 'observation', avoid: true });
  for (const e of Array.isArray(raw.plot_types) ? raw.plot_types : []) addEntry(clean.plot_types, e, { labelKey: 'type', textKey: 'description' });

  const degraded = stats.quotesDropped > 0 || stats.entriesDropped > 0;
  return { extraction: clean, stats, degraded, droppedQuotes };
}

function normalizeFrequency(v, maxFrequency) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  const i = Math.round(n);
  return Math.max(1, Math.min(Math.max(1, maxFrequency || 1), i));
}

/**
 * 清洗 02 汇总结果（单书档案）。
 * @param {any} raw
 * @param {{bookTitle:string, validator:Function, userSupplement?:string, model?:string|null, blockCount?:number}} opts
 * @returns {{profile:object, stats:object, degraded:boolean, warnings:string[]}}
 */
export function sanitizeBookProfile(raw, { bookTitle, validator, userSupplement = '', model = null, blockCount = 1 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '单书汇总结果不是 JSON 对象', { status: 502 });
  }
  const warnings = [];
  const droppedQuotes = [];
  const stats = { quotesTotal: 0, quotesKept: 0, quotesDropped: 0, entriesTotal: 0, entriesKept: 0, entriesDropped: 0 };
  let overall = cleanStr(raw.overall, 200);
  if (!overall) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '单书汇总结果缺少 overall（总体画像）', { status: 502 });
  if (overall.length > 60) {
    overall = overall.slice(0, 60);
    warnings.push('overall 超过 60 字，已截断');
  }

  function takeQuotes(entry) {
    const res = sanitizeQuotes(entry?.quotes, validator, { max: 3 });
    stats.quotesTotal += res.total;
    stats.quotesKept += res.quotes.length;
    stats.quotesDropped += res.dropped.length;
    for (const d of res.dropped) if (droppedQuotes.length < 20) droppedQuotes.push(d);
    return res.quotes;
  }
  function layer(key, labelKey, { avoid = false, max = 12 } = {}) {
    const out = [];
    const list = Array.isArray(raw[key]) ? raw[key] : [];
    for (const e of list) {
      if (!e || typeof e !== 'object') { stats.entriesTotal++; stats.entriesDropped++; continue; }
      if (out.length >= max) { stats.entriesTotal++; stats.entriesDropped++; continue; }
      stats.entriesTotal++;
      if (avoid) {
        const type = cleanStr(e.type, 60);
        const conclusion = cleanStr(e.conclusion, 400);
        const quotes = takeQuotes(e);
        if (!type || !conclusion || quotes.length === 0) { stats.entriesDropped++; continue; }
        const strength = e.strength === '强' ? '强' : '弱';
        out.push({ type, conclusion, strength, quotes });
      } else {
        const label = cleanStr(e?.[labelKey], 60) || '未分类';
        const conclusion = cleanStr(e?.conclusion, 400);
        const quotes = takeQuotes(e);
        if (!conclusion || quotes.length === 0) { stats.entriesDropped++; continue; }
        out.push({ [labelKey]: label, conclusion, frequency: normalizeFrequency(e.frequency, blockCount), quotes });
      }
      stats.entriesKept++;
    }
    out.sort((a, b) => (b.frequency || 0) - (a.frequency || 0));
    return out;
  }

  const style = layer('style', 'dimension');
  const structure = layer('structure', 'aspect');
  const content = layer('content', 'aspect');
  const avoids = layer('avoids', null, { avoid: true });
  const plot_type_profiles = [];
  for (const e of Array.isArray(raw.plot_type_profiles) ? raw.plot_type_profiles : []) {
    if (plot_type_profiles.length >= 16) { stats.entriesTotal++; stats.entriesDropped++; continue; }
    stats.entriesTotal++;
    const type = cleanStr(e?.type, 60);
    const how = cleanStr(e?.how_it_is_written, 500);
    const quotes = takeQuotes(e);
    if (!type || !how || quotes.length === 0) { stats.entriesDropped++; continue; }
    plot_type_profiles.push({ type, how_it_is_written: how, quotes });
    stats.entriesKept++;
  }

  const profile = {
    book: cleanStr(raw.book, 120) || bookTitle,
    overall,
    style,
    structure,
    content,
    avoids,
    plot_type_profiles,
    user_supplement_applied: Boolean(raw.user_supplement_applied) || Boolean(String(userSupplement || '').trim()),
    userSupplement: String(userSupplement || '').trim(),
  };
  const degraded = stats.quotesDropped > 0 || stats.entriesDropped > 0;
  if (degraded) {
    warnings.push(`汇总结果中有 ${stats.quotesDropped} 条引文未通过原文校验、${stats.entriesDropped} 个条目因缺少有效引文被丢弃`);
  }
  return { profile, stats, degraded, warnings, droppedQuotes, model };
}

function sanitizePrefList(list, typeKey, bookCount, max = 12) {
  const out = [];
  const seen = new Set();
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || typeof e !== 'object') continue;
    const label = cleanStr(e[typeKey], 80);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const confidence = ['高', '中', '低'].includes(e.confidence) ? e.confidence : '低';
    let books = Number(e.books);
    books = Number.isFinite(books) ? Math.max(1, Math.min(Math.max(1, bookCount), Math.round(books))) : 1;
    out.push({ [typeKey]: label, confidence, books });
    if (out.length >= max) break;
  }
  return out;
}

/**
 * 清洗 03 全局画像结果，并保底多样性提示与样本说明。
 * @param {any} raw
 * @param {{bookCount:number}} opts
 * @returns {{global:object, warnings:string[], degraded:boolean}}
 */
export function sanitizeGlobalProfile(raw, { bookCount = 1 } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '全局画像结果不是 JSON 对象', { status: 502 });
  }
  const warnings = [];
  const summary = cleanStr(raw.summary, 160);
  if (!summary) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '全局画像缺少 summary', { status: 502 });
  const style_prefs = sanitizePrefList(raw.style_prefs, 'pref', bookCount);
  const plot_type_prefs = sanitizePrefList(raw.plot_type_prefs, 'type', bookCount);
  const content_prefs = sanitizePrefList(raw.content_prefs, 'pref', bookCount);
  const avoids = sanitizePrefList(raw.avoids, 'type', bookCount);

  let diversity = cleanStr(raw.diversity_note, 200);
  if (!diversity.includes('默认偏好') || !diversity.includes('硬性限制')) {
    diversity = '以上是默认偏好，不是硬性限制。' + (diversity ? ' ' + diversity : '');
  }
  let sampleNote = cleanStr(raw.sample_size_note, 120) || `已聚合 ${bookCount} 本书`;
  if (bookCount <= 2 && !/样本较少/.test(sampleNote + summary)) {
    sampleNote += '（样本较少，结论待更多书确认）';
  }
  const categories = [['style_prefs', style_prefs], ['plot_type_prefs', plot_type_prefs], ['content_prefs', content_prefs], ['avoids', avoids]];
  const badCategories = categories.filter(([, list]) => list.length === 0).map(([name]) => name);
  const countBad = badCategories.length;
  if (countBad > 0) warnings.push(`全局画像以下分类为空或无效（已保留为空数组）：${badCategories.join('、')}`);
  return {
    global: { summary, style_prefs, plot_type_prefs, content_prefs, avoids, diversity_note: diversity, sample_size_note: sampleNote },
    warnings,
    degraded: countBad > 0,
  };
}
