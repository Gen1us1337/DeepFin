import { AppError, ErrorCodes } from '../core/errors.js';
import { normalizeSceneType, SCENE_TYPES } from './sceneTypes.js';
import { STYLE_DIMENSIONS } from './prompts.js';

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
export function sanitizeQuotes(quotes, validator, { max = 3, maxLen = 0 } = {}) {
  const list = Array.isArray(quotes) ? quotes : [];
  const kept = [];
  const dropped = [];
  const seen = new Set();
  let total = 0;
  for (const q of list) {
    const rawText = typeof q === 'string' ? q : q?.text;
    if (typeof rawText !== 'string') { dropped.push({ text: '', reason: 'invalid_shape' }); total++; continue; }
    total++;
    let text = cleanQuoteText(rawText);
    // v0.3.0：精简 schema 的引文长度上限（截取逐字前缀仍是原文子串；校验仍按截断后的文本逐字检查）
    if (maxLen > 0 && text.length > maxLen) text = text.slice(0, maxLen);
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

function addStats(target, src) {
  for (const k of Object.keys(src || {})) target[k] = (target[k] || 0) + (Number(src[k]) || 0);
}

/** 单章引文校验器：只允许本章正文的逐字子串（去空白后比较，4~1200 字）。 */
export function makeChapterValidator(chapterText) {
  const norm = stripWhitespace(chapterText);
  return function validateChapterQuote(text) {
    if (typeof text !== 'string') return { ok: false, reason: 'not_string' };
    const n = stripWhitespace(text);
    if (n.length < 4) return { ok: false, reason: 'too_short' };
    if (n.length > 1200) return { ok: false, reason: 'too_long' };
    return norm.includes(n) ? { ok: true } : { ok: false, reason: 'not_found' };
  };
}

/**
 * 清洗 S2 文风打分（0~10 分 + 证据 + 可选权重/引文）。
 * @returns {{list:Array<{dimension:string, score:number, weight:number, evidence:string, quotes:Array}>, stats:object}}
 */
export function cleanStyleScores(raw, validator, { max = 12 } = {}) {
  const stats = { quotesTotal: 0, quotesKept: 0, quotesDropped: 0, entriesTotal: 0, entriesKept: 0, entriesDropped: 0 };
  const list = [];
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!e || typeof e !== 'object') { stats.entriesTotal++; stats.entriesDropped++; continue; }
    stats.entriesTotal++;
    if (list.length >= max) { stats.entriesDropped++; continue; }
    const dimension = cleanStr(e.dimension, 40);
    const scoreNum = Number(e.score);
    if (!dimension || !Number.isFinite(scoreNum)) { stats.entriesDropped++; continue; }
    const score = Math.max(0, Math.min(10, Math.round(scoreNum * 10) / 10));
    const wNum = Number(e.weight);
    const weight = Number.isFinite(wNum) && wNum > 0 ? Math.max(0.2, Math.min(3, Math.round(wNum * 100) / 100)) : 1;
    const evidence = cleanStr(e.evidence, 160);
    const q = sanitizeQuotes(e.quotes, validator, { max: 2 });
    stats.quotesTotal += q.total; stats.quotesKept += q.quotes.length; stats.quotesDropped += q.dropped.length;
    if (!evidence && q.quotes.length === 0) { stats.entriesDropped++; continue; }
    // 同名维度只保留第一条
    if (list.some((x) => x.dimension === dimension)) { stats.entriesDropped++; continue; }
    list.push({ dimension, score, weight, evidence, quotes: q.quotes });
    stats.entriesKept++;
  }
  // 已知维度按标准顺序排前；自定义维度排后
  const order = new Map(STYLE_DIMENSIONS.map((d, i) => [d, i]));
  list.sort((a, b) => (order.has(a.dimension) ? order.get(a.dimension) : 99) - (order.has(b.dimension) ? order.get(b.dimension) : 99));
  return { list, stats };
}

/**
 * 清洗 S6 视角/角色口吻档案：{name, type:'pov'|'character', description, examples(逐字引文)}。
 * @returns {{list:Array<object>, stats:object}}
 */
export function cleanPovStyles(raw, validator, { max = 8 } = {}) {
  const stats = { quotesTotal: 0, quotesKept: 0, quotesDropped: 0, entriesTotal: 0, entriesKept: 0, entriesDropped: 0 };
  const list = [];
  for (const e of Array.isArray(raw) ? raw : []) {
    if (!e || typeof e !== 'object') { stats.entriesTotal++; stats.entriesDropped++; continue; }
    stats.entriesTotal++;
    if (list.length >= max) { stats.entriesDropped++; continue; }
    const name = cleanStr(e.name, 40);
    const description = cleanStr(e.description, 200);
    const type = e.type === 'pov' ? 'pov' : 'character';
    const q = sanitizeQuotes(e.examples, validator, { max: 2 });
    stats.quotesTotal += q.total; stats.quotesKept += q.quotes.length; stats.quotesDropped += q.dropped.length;
    if (!name || !description || q.quotes.length === 0) { stats.entriesDropped++; continue; }
    if (list.some((x) => x.name === name && x.type === type)) { stats.entriesDropped++; continue; }
    list.push({ name, type, description, examples: q.quotes });
    stats.entriesKept++;
  }
  return { list, stats };
}

const QUOTE_TAG_ROLES = ['情节', '人物', '文笔', '结构', '雷点'];
function normalizeQuoteTag(tag) {
  const s = String(tag ?? '').trim();
  if (QUOTE_TAG_ROLES.includes(s)) return s;
  if (SCENE_TYPES.includes(s)) return s;
  const mapped = normalizeSceneType(s);
  return mapped === '其他' && s ? '其他' : (s ? mapped : '情节');
}

/**
 * 清洗「逐章分析」单章结果（逐字引文只允许来自本章正文）。
 * @param {any} raw 模型输出的该章对象
 * @param {{validator:Function, chapterIndex:number, chapterTitle?:string}} opts
 * @returns {{result:object, stats:object, degraded:boolean, droppedQuotes:Array}}
 */
export function sanitizeChapterAnalysisResult(raw, { validator, chapterIndex = 0, chapterTitle = '' } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '逐章分析结果不是 JSON 对象', { status: 502 });
  }
  const stats = { quotesTotal: 0, quotesKept: 0, quotesDropped: 0 };
  const droppedQuotes = [];
  const source = `第 ${chapterIndex + 1} 章`;
  const takeQuotes = (list, max, maxLen = 0) => {
    const q = sanitizeQuotes(list, validator, { max, maxLen });
    stats.quotesTotal += q.total; stats.quotesKept += q.quotes.length; stats.quotesDropped += q.dropped.length;
    for (const d of q.dropped) if (droppedQuotes.length < 20) droppedQuotes.push(d);
    return q.quotes;
  };
  const strList = (v, { maxItems = 8, maxLen = 100 } = {}) => (Array.isArray(v) ? v : []).map((x) => (typeof x === 'string' ? cleanStr(x, maxLen) : '')).filter(Boolean).slice(0, maxItems);
  const pairs = (v, labelKey, { maxItems = 6, maxLen = 100 } = {}) => (Array.isArray(v) ? v : []).map((x) => {
    if (typeof x === 'string') return { [labelKey]: '观察', observation: cleanStr(x, maxLen) };
    if (!x || typeof x !== 'object') return null;
    const observation = cleanStr(x.observation ?? x.conclusion ?? x.description, maxLen);
    if (!observation) return null;
    return { [labelKey]: cleanStr(x[labelKey] ?? x.aspect ?? x.dimension, 30) || '观察', observation };
  }).filter(Boolean).slice(0, maxItems);

  const sceneType = normalizeSceneType(raw.sceneType);
  const quotes = takeQuotes(raw.quotes, 2, 30).map((q, i) => {
    const src = Array.isArray(raw.quotes) ? raw.quotes.find((x) => x && typeof x === 'object' && stripWhitespace(x.text) === stripWhitespace(q.text)) : null;
    return { text: q.text, source, tag: normalizeQuoteTag(src?.tag), ...(i === 0 ? {} : {}) };
  });
  let anchor = null;
  const anchorText = typeof raw.anchor === 'string' ? raw.anchor : raw.anchor?.text;
  if (typeof anchorText === 'string' && anchorText.trim()) {
    const a = sanitizeQuotes([{ text: anchorText }], validator, { max: 1, maxLen: 30 });
    stats.quotesTotal += a.total; stats.quotesKept += a.quotes.length; stats.quotesDropped += a.dropped.length;
    for (const d of a.dropped) if (droppedQuotes.length < 20) droppedQuotes.push(d);
    if (a.quotes.length) anchor = { text: a.quotes[0].text, source };
  }
  // v0.3.0：精简逐章 schema（summary ≤50；plotPoints ≤3×25；characters ≤4；plotTypes ≤3×12；style/structure ≤2×30；cautions ≤2×25；quotes ≤2×30；anchor 可选 ≤30）
  const result = {
    summary: cleanStr(raw.summary, 50),
    sceneType,
    plotPoints: strList(raw.plotPoints ?? raw.plot_points, { maxItems: 3, maxLen: 25 }),
    characters: strList(raw.characters, { maxItems: 4, maxLen: 20 }),
    plotTypes: strList(raw.plotTypes ?? raw.plot_types, { maxItems: 3, maxLen: 12 }),
    style: pairs(raw.style, 'aspect', { maxItems: 2, maxLen: 30 }),
    structure: pairs(raw.structure, 'aspect', { maxItems: 2, maxLen: 30 }),
    cautions: strList(raw.cautions, { maxItems: 2, maxLen: 25 }),
    quotes,
    anchor,
  };
  const degraded = stats.quotesDropped > 0;
  return { result, stats, degraded, droppedQuotes };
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

  // S2 结构化文风打分（可选；旧输出没有则空数组）+ S6 视角/角色口吻档案（可选）
  const ss = cleanStyleScores(raw.style_scores, validator, { max: 12 });
  addStats(stats, ss.stats);
  const pv = cleanPovStyles(raw.pov_styles, validator, { max: 8 });
  addStats(stats, pv.stats);

  const profile = {
    book: cleanStr(raw.book, 120) || bookTitle,
    overall,
    style,
    structure,
    content,
    avoids,
    plot_type_profiles,
    styleScores: ss.list,
    povStyles: pv.list,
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
