/**
 * 关键词找情节：确定性本地检索与章节相关度排序（不调用任何模型/网络）。
 *
 * 算法直接移植自文心的研究笔记：
 *   research/notes/05-关键词检索与章节相关度排序.md
 *   research/notes/keyword-ranking.demo.js
 *
 * 打分（与笔记一致）：
 *   raw(d) = termScore(d) × (1 + α·coverage) + titleBonus + γ·proximityGain
 *   termScore = Σ w_t · idf(t) · BM25饱和(f, len; k1=1.2, b=0.3)
 *   idf(t) = ln(1 + (N - df(t) + 0.5) / (df(t) + 0.5))
 *   score = round(100 × raw / max_raw)（相对最高章，不是概率）
 *
 * 匹配规则：全角→半角（1:1 长度保持）+ 默认小写；中文不分词子串精确匹配；
 * 英文/数字边界；同一关键词非重叠计数；同词去重取最大权重（1–3）。
 * 排除词仅作过滤（正文或标题含排除词的章节不进入结果），不参与打分。
 */
import { performance } from 'node:perf_hooks';
import { AppError, ErrorCodes } from '../core/errors.js';
import { extractPlainText } from '../creation/contentMarkdown.js';

/** 默认打分参数（与笔记 §3.4 一致）。 */
export const KEYWORD_RANKING_PARAMS = Object.freeze({ k1: 1.2, b: 0.3, alpha: 0.3, beta: 1.0, gamma: 0.25 });
/** 关键词权重范围。 */
export const KEYWORD_WEIGHT_MIN = 1;
export const KEYWORD_WEIGHT_MAX = 3;
/** 单次检索的关键词上限（去重前）、单词长度上限、排除词上限。 */
export const MAX_KEYWORDS = 30;
export const MAX_EXCLUDE_TERMS = 20;
export const MAX_TERM_LENGTH = 40;
/** 结果分页上限与默认值。 */
export const DEFAULT_SEARCH_LIMIT = 100;
export const MAX_SEARCH_LIMIT = 1000;
/** df / N 达到该比例视为低区分度（笔记 §5 建议 0.8）。 */
export const LOW_DISCRIMINATION_RATIO = 0.8;

const SEARCH_KEYS = new Set(['keywords', 'terms', 'excludeTerms', 'minDistinct', 'caseSensitive', 'limit']);

function bad(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}

function toHalfWidth(ch) {
  const code = ch.codePointAt(0);
  if (code === 0x3000) return ' ';
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCodePoint(code - 0xfee0);
  return ch;
}

/**
 * 检索归一化：全角→半角（保持 UTF-16 长度 1:1，命中位置可回映射原文），默认小写。
 * @param {string} text
 * @param {{caseSensitive?: boolean}} [opts]
 * @returns {string}
 */
export function normalizeKeywordText(text, { caseSensitive = false } = {}) {
  let out = '';
  for (const ch of String(text ?? '')) out += toHalfWidth(ch);
  return caseSensitive ? out : out.toLowerCase();
}

function isAsciiAlnum(c) {
  return (c >= '0' && c <= '9') || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');
}

function boundaryOkAt(textNorm, i, term) {
  const leftAscii = isAsciiAlnum(term[0]);
  const rightAscii = isAsciiAlnum(term[term.length - 1]);
  const prev = i > 0 ? textNorm[i - 1] : '';
  const next = i + term.length < textNorm.length ? textNorm[i + term.length] : '';
  return (!leftAscii || !isAsciiAlnum(prev)) && (!rightAscii || !isAsciiAlnum(next));
}

/**
 * 非重叠命中位置：左→右扫描，命中后跳过整个词长；英文/数字词要求前后不是 ASCII 字母数字。
 * @param {string} textNorm 已归一的章节正文或标题
 * @param {string} term 已归一的关键词
 * @returns {number[]} 命中起始 UTF-16 下标
 */
export function findKeywordHits(textNorm, term) {
  const hits = [];
  const L = term.length;
  if (!textNorm || L === 0 || textNorm.length < L) return hits;
  let from = 0;
  while (from <= textNorm.length - L) {
    const idx = textNorm.indexOf(term, from);
    if (idx < 0) break;
    if (boundaryOkAt(textNorm, idx, term)) {
      hits.push(idx);
      from = idx + L; // 非重叠：重叠命中不重复计数
    } else {
      from = idx + 1;
    }
  }
  return hits;
}

/** 覆盖所有出现过的不同关键词各至少一次的最短窗口跨度（双指针）。 */
function minSpanCoveringAll(positions, distinctHit) {
  positions.sort((a, b) => a.pos - b.pos);
  const win = new Map();
  let distinctSeen = 0;
  let left = 0;
  let best = Infinity;
  for (let right = 0; right < positions.length; right++) {
    const p = positions[right];
    win.set(p.term, (win.get(p.term) || 0) + 1);
    if (win.get(p.term) === 1) distinctSeen++;
    while (distinctSeen === distinctHit) {
      const span = positions[right].pos - positions[left].pos + String(positions[right].term).length;
      if (span < best) best = span;
      const lp = positions[left];
      win.set(lp.term, (win.get(lp.term) || 0) - 1);
      if (win.get(lp.term) === 0) { win.delete(lp.term); distinctSeen--; }
      left++;
    }
  }
  return best;
}

/**
 * 片段提取：命中词前后各 30 字，空白 1:1 压成空格（保留高亮下标），返回原文偏移与高亮位置。
 * 同一窗口已覆盖的后续命中不重复生成片段；最多 maxSnippets 条。
 */
function makeSnippets(origText, positions, { snippetBefore = 30, snippetAfter = 30, maxSnippets = 3 } = {}) {
  const sorted = positions.slice().sort((a, b) => a.pos - b.pos || b.term.length - a.term.length);
  const out = [];
  const windows = [];
  const usedPos = new Set();
  for (const h of sorted) {
    if (out.length >= maxSnippets) break;
    if (usedPos.has(h.pos)) continue;
    const start = Math.max(0, h.pos - snippetBefore);
    const end = Math.min(origText.length, h.pos + h.term.length + snippetAfter);
    if (windows.some((w) => h.pos >= w.start && h.pos + h.term.length <= w.end)) continue;
    const prefix = start > 0 ? '…' : '';
    const suffix = end < origText.length ? '…' : '';
    const body = origText.slice(start, end).replace(/\s/g, ' ');
    const highlights = [];
    for (const p of sorted) {
      if (p.pos < start || p.pos >= end) continue;
      const hs = prefix.length + (p.pos - start);
      const he = Math.min(prefix.length + body.length, hs + p.term.length);
      if (he > hs) highlights.push({ start: hs, end: he, term: p.term });
    }
    out.push({
      term: h.term,
      start,
      end,
      text: prefix + body + suffix,
      highlights,
    });
    windows.push({ start, end });
    usedPos.add(h.pos);
  }
  return out;
}

function normalizeTermString(raw, field) {
  if (typeof raw !== 'string') throw bad(field, `${field} 必须是字符串`);
  const trimmed = raw.trim();
  if (!trimmed) throw bad(field, `${field} 不能为空`);
  if (trimmed.length > MAX_TERM_LENGTH) throw bad(field, `${field} 长度不能超过 ${MAX_TERM_LENGTH} 字`);
  return trimmed;
}

function normalizeWeight(raw, field) {
  if (raw === undefined || raw === null) return 1;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < KEYWORD_WEIGHT_MIN || raw > KEYWORD_WEIGHT_MAX) {
    throw bad(field, `${field} 必须是 ${KEYWORD_WEIGHT_MIN}–${KEYWORD_WEIGHT_MAX} 的整数`);
  }
  return raw;
}

/**
 * 校验并归一关键词输入（API 层使用；兼容 `keywords:[{term,weight?}|string]` 或 `terms:[string]`）。
 * 返回去重后的列表（同词取最大权重，保持首次出现顺序）。
 * @param {object} body
 * @returns {{keywords: {term:string, rawTerm:string, weight:number}[], excludeTerms: {term:string, rawTerm:string}[], minDistinct:number, caseSensitive:boolean, limit:number}}
 */
export function parseKeywordSearchBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw bad('body', '请求体必须是 JSON 对象');
  for (const key of Object.keys(body)) {
    if (!SEARCH_KEYS.has(key)) throw bad(key, `不支持的参数：${key}`);
  }
  if (body.keywords !== undefined && body.terms !== undefined) throw bad('keywords', 'keywords 与 terms 只能提供一个');
  const rawList = body.keywords !== undefined ? body.keywords : body.terms;
  if (!Array.isArray(rawList)) throw bad('keywords', 'keywords 必须是关键词数组（如 [{"term":"修罗场","weight":2}] 或 ["修罗场"]）');
  if (rawList.length === 0) throw bad('keywords', '请至少输入一个关键词');
  if (rawList.length > MAX_KEYWORDS) throw bad('keywords', `一次最多输入 ${MAX_KEYWORDS} 个关键词`);

  const caseSensitive = body.caseSensitive === undefined ? false : body.caseSensitive;
  if (typeof caseSensitive !== 'boolean') throw bad('caseSensitive', 'caseSensitive 必须是布尔值');

  const map = new Map();
  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    let rawTerm; let weight = 1;
    if (typeof item === 'string') rawTerm = item;
    else if (item && typeof item === 'object' && !Array.isArray(item)) {
      for (const k of Object.keys(item)) if (!['term', 'weight'].includes(k)) throw bad(`keywords[${i}].${k}`, `关键词项不支持字段：${k}`);
      rawTerm = item.term;
      weight = normalizeWeight(item.weight, `keywords[${i}].weight`);
    } else throw bad(`keywords[${i}]`, '关键词项必须是字符串或 { term, weight } 对象');
    const trimmed = normalizeTermString(rawTerm, `keywords[${i}].term`);
    const norm = normalizeKeywordText(trimmed, { caseSensitive });
    if (!norm.trim()) throw bad(`keywords[${i}].term`, '关键词不能为空');
    const prev = map.get(norm);
    if (!prev) map.set(norm, { term: norm, rawTerm: trimmed, weight });
    else if (weight > prev.weight) prev.weight = weight; // 同词去重取最大权重
  }
  const keywords = [...map.values()];
  const uniqueCount = keywords.length;

  const excludeRaw = body.excludeTerms === undefined ? [] : body.excludeTerms;
  if (!Array.isArray(excludeRaw)) throw bad('excludeTerms', 'excludeTerms 必须是字符串数组');
  if (excludeRaw.length > MAX_EXCLUDE_TERMS) throw bad('excludeTerms', `排除词最多 ${MAX_EXCLUDE_TERMS} 个`);
  const exMap = new Map();
  for (let i = 0; i < excludeRaw.length; i++) {
    const item = excludeRaw[i];
    let rawTerm;
    if (typeof item === 'string') rawTerm = item;
    else if (item && typeof item === 'object' && !Array.isArray(item) && typeof item.term === 'string') {
      for (const k of Object.keys(item)) if (k !== 'term') throw bad(`excludeTerms[${i}].${k}`, `排除词项不支持字段：${k}`);
      rawTerm = item.term;
    } else throw bad(`excludeTerms[${i}]`, '排除词必须是字符串');
    const trimmed = normalizeTermString(rawTerm, `excludeTerms[${i}]`);
    const norm = normalizeKeywordText(trimmed, { caseSensitive });
    if (!norm.trim()) throw bad(`excludeTerms[${i}]`, '排除词不能为空');
    if (!exMap.has(norm)) exMap.set(norm, { term: norm, rawTerm: trimmed });
  }
  const excludeTerms = [...exMap.values()];

  const minDistinct = body.minDistinct === undefined ? 1 : body.minDistinct;
  if (!Number.isInteger(minDistinct) || minDistinct < 0 || minDistinct > uniqueCount) {
    throw bad('minDistinct', `minDistinct 必须是 0–${uniqueCount} 的整数（不超过去重后的关键词数）`);
  }
  const limit = body.limit === undefined ? DEFAULT_SEARCH_LIMIT : body.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SEARCH_LIMIT) {
    throw bad('limit', `limit 必须是 1–${MAX_SEARCH_LIMIT} 的整数`);
  }
  return { keywords, excludeTerms, minDistinct, caseSensitive, limit };
}

/**
 * 纯函数：对章节列表按关键词打分排序（不读盘/不联网）。
 * @param {Array<{index:number,title:string,text:string}>} chapters 纯文本章节（不含插图标记）
 * @param {Array<{term:string, weight?:number}|string>} keywords
 * @param {object} [options] { excludeTerms, minDistinct, caseSensitive, limit, k1, b, alpha, beta, gamma, snippetBefore, snippetAfter, maxSnippets }
 * @returns {{totalChapters:number, matchedChapters:number, returned:number, hasMore:boolean, excludedByTerms:number, belowMinDistinct:number, keywords:{term:string,rawTerm:string,weight:number}[], excludeTerms:{term:string,rawTerm:string}[], keywordStats:object[], results:object[], warnings:object[], params:object}}
 */
export function scoreKeywordChapters(chapters, keywords, options = {}) {
  const list = Array.isArray(chapters) ? chapters : [];
  const N = list.length;
  const caseSensitive = Boolean(options.caseSensitive);
  const params = {
    ...KEYWORD_RANKING_PARAMS,
    k1: options.k1 ?? KEYWORD_RANKING_PARAMS.k1,
    b: options.b ?? KEYWORD_RANKING_PARAMS.b,
    alpha: options.alpha ?? KEYWORD_RANKING_PARAMS.alpha,
    beta: options.beta ?? KEYWORD_RANKING_PARAMS.beta,
    gamma: options.gamma ?? KEYWORD_RANKING_PARAMS.gamma,
  };

  // 关键词去重（同词取最大权重；直接调用纯函数时也兜底钳制到 1–3）
  const termMap = new Map();
  for (const item of Array.isArray(keywords) ? keywords : []) {
    const rawTerm = typeof item === 'string' ? item : item?.term;
    if (typeof rawTerm !== 'string' || !rawTerm.trim()) continue;
    const term = normalizeKeywordText(rawTerm.trim(), { caseSensitive });
    if (!term.trim()) continue;
    const rawW = typeof item === 'object' && item ? Number(item.weight) : 1;
    const weight = Number.isFinite(rawW) ? Math.min(KEYWORD_WEIGHT_MAX, Math.max(KEYWORD_WEIGHT_MIN, Math.round(rawW))) : 1;
    const prev = termMap.get(term);
    if (!prev) termMap.set(term, { term, rawTerm: rawTerm.trim(), weight });
    else if (weight > prev.weight) prev.weight = weight;
  }
  const terms = [...termMap.values()];

  const exMap = new Map();
  for (const item of Array.isArray(options.excludeTerms) ? options.excludeTerms : []) {
    const rawTerm = typeof item === 'string' ? item : item?.term;
    if (typeof rawTerm !== 'string' || !rawTerm.trim()) continue;
    const term = normalizeKeywordText(rawTerm.trim(), { caseSensitive });
    if (term.trim() && !exMap.has(term)) exMap.set(term, { term, rawTerm: rawTerm.trim() });
  }
  const excludeTerms = [...exMap.values()];

  const minDistinctRaw = options.minDistinct === undefined || options.minDistinct === null ? 1 : Number(options.minDistinct);
  const minDistinct = Number.isFinite(minDistinctRaw) ? Math.max(0, Math.min(terms.length, Math.floor(minDistinctRaw))) : 1;
  const limitRaw = options.limit === undefined || options.limit === null ? DEFAULT_SEARCH_LIMIT : Number(options.limit);
  const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(MAX_SEARCH_LIMIT, Math.floor(limitRaw))) : DEFAULT_SEARCH_LIMIT;

  const normTexts = list.map((c) => normalizeKeywordText(c?.text ?? '', { caseSensitive }));
  const normTitles = list.map((c) => normalizeKeywordText(c?.title ?? '', { caseSensitive }));
  const lengths = normTexts.map((t) => t.length);
  const avgLen = N > 0 ? lengths.reduce((a, x) => a + x, 0) / N : 0;

  // 文档频率 df（仅正文）与 Lucene 风格 IDF
  const df = new Map();
  const titleDf = new Map();
  for (const t of terms) {
    let c = 0; let tc = 0;
    for (let i = 0; i < N; i++) {
      if (findKeywordHits(normTexts[i], t.term).length > 0) c++;
      if (findKeywordHits(normTitles[i], t.term).length > 0) tc++;
    }
    df.set(t.term, c); titleDf.set(t.term, tc);
  }
  const idfOf = (term) => (N === 0 ? 0 : Math.log(1 + (N - (df.get(term) || 0) + 0.5) / ((df.get(term) || 0) + 0.5)));

  const keywordStats = terms.map((t) => {
    const d = df.get(t.term) || 0;
    const ratio = N > 0 ? d / N : 0;
    const len = Array.from(t.term).length;
    return {
      term: t.term, rawTerm: t.rawTerm, weight: t.weight,
      df: d, chaptersWithHit: d, dfRatio: Math.round(ratio * 1000) / 1000, titleDf: titleDf.get(t.term) || 0,
      idf: Math.round(idfOf(t.term) * 10000) / 10000,
      singleChar: len <= 1,
      lowDiscrimination: N > 0 && ratio >= LOW_DISCRIMINATION_RATIO,
    };
  });

  let excludedByTerms = 0;
  const scored = list.map((ch, idx) => {
    const nt = normTexts[idx]; const title = normTitles[idx]; const len = lengths[idx];
    const hitsByKeyword = {};
    const positions = [];
    const titleHits = [];
    const matchedSet = new Set();
    let termScore = 0; let distinctHit = 0; let titleBonus = 0;

    for (const t of terms) {
      const hs = findKeywordHits(nt, t.term);
      hitsByKeyword[t.term] = hs.length;
      if (hs.length > 0) {
        distinctHit++; matchedSet.add(t.term);
        const denom = hs.length + params.k1 * (1 - params.b + params.b * len / Math.max(1, avgLen));
        const sat = denom > 0 ? hs.length * (params.k1 + 1) / denom : 0;
        termScore += t.weight * idfOf(t.term) * sat;
        for (const p of hs) positions.push({ pos: p, term: t.term, weight: t.weight });
      }
      if (findKeywordHits(title, t.term).length > 0) {
        titleHits.push(t.term); matchedSet.add(t.term);
        titleBonus += params.beta * t.weight * idfOf(t.term);
      }
    }
    const coverage = terms.length > 0 ? distinctHit / terms.length : 0;
    const coverageFactor = 1 + params.alpha * coverage;

    let proxGain = 0;
    if (distinctHit >= 2) {
      const span = minSpanCoveringAll(positions.slice(), distinctHit);
      if (span !== Infinity && span < len) proxGain = 1 - span / len;
    }
    const raw = termScore * coverageFactor + titleBonus + params.gamma * proxGain;

    // 排除词：正文或标题命中任一排除词即过滤该章（不参与打分）
    let excluded = false;
    if (excludeTerms.length > 0) {
      excluded = excludeTerms.some((ex) => findKeywordHits(nt, ex.term).length > 0 || findKeywordHits(title, ex.term).length > 0);
      if (excluded) excludedByTerms++;
    }

    return {
      chapterIndex: ch?.index ?? idx,
      _idx: idx,
      chapterTitle: ch?.title ?? '',
      raw,
      hitTotal: positions.length,
      hitsByKeyword,
      titleHits,
      coverage: Math.round(coverage * 100) / 100,
      matchedDistinct: matchedSet.size,
      densityPerK: len > 0 ? Math.round(positions.length * 1000 / len) : 0,
      charLength: len,
      excluded,
      positions,
    };
  });

  const rawTop = Math.max(...scored.map((r) => r.raw), 1e-9);
  // 以全书章最大 raw 做相对映射（包括被排除/阈值过滤的章），与笔记一致；阈值只过滤展示。
  let belowMinDistinct = 0;
  const kept = [];
  for (const r of scored) {
    if (r.excluded) continue;
    if (r.raw <= 0) continue;
    if (r.matchedDistinct < minDistinct) { belowMinDistinct++; continue; }
    const { _idx, positions, excluded, ...rest } = r;
    kept.push({
      ...rest,
      score: r.raw <= 0 ? 0 : Math.round(100 * r.raw / rawTop),
      snippets: makeSnippets(list[_idx]?.text ?? '', positions, {
        snippetBefore: options.snippetBefore ?? 30,
        snippetAfter: options.snippetAfter ?? 30,
        maxSnippets: options.maxSnippets ?? 3,
      }),
    });
  }
  kept.sort((a, b) => b.score - a.score || b.hitTotal - a.hitTotal || a.chapterIndex - b.chapterIndex);
  const matchedChapters = kept.length;
  const results = kept.slice(0, limit);

  const warnings = [];
  const single = keywordStats.filter((k) => k.singleChar).map((k) => k.term);
  const low = keywordStats.filter((k) => k.lowDiscrimination).map((k) => k.term);
  if (single.length) warnings.push({ code: 'SINGLE_CHAR_TERM', terms: single, message: `单字关键词（${single.join('、')}）会命中所有包含该字的词，噪声较大；建议换成 2 字以上的具体词。` });
  if (low.length) warnings.push({ code: 'LOW_DISCRIMINATION', terms: low, message: `关键词（${low.join('、')}）在至少 ${Math.round(LOW_DISCRIMINATION_RATIO * 100)}% 的章节中出现，区分度低；相关度分仍会相对到 100。` });
  if (matchedChapters === 0) {
    if (excludedByTerms > 0 && scored.some((r) => r.raw > 0 && r.excluded)) {
      warnings.push({ code: 'ALL_EXCLUDED_BY_TERMS', message: '命中的章节都被排除词过滤掉了；请去掉排除词或换关键词。' });
    } else if (belowMinDistinct > 0) {
      warnings.push({ code: 'BELOW_MIN_DISTINCT', message: `没有同时命中至少 ${minDistinct} 个不同关键词的章节；请降低「至少命中 N 个关键词」阈值。` });
    } else {
      warnings.push({ code: 'NO_MATCH', message: '没有任何章节命中这些关键词；关键词是字面匹配，不会自动找同义词，可换更具体的词或试试 AI 关键词建议。' });
    }
  }
  if (matchedChapters > results.length) warnings.push({ code: 'RESULTS_TRUNCATED', message: `共命中 ${matchedChapters} 章，本次只返回前 ${results.length} 章（可增大 limit）。` });

  return {
    totalChapters: N, matchedChapters, returned: results.length, hasMore: matchedChapters > results.length,
    excludedByTerms, belowMinDistinct,
    keywords: terms, excludeTerms,
    keywordStats, results, warnings,
    params: { ...params, minDistinct, caseSensitive, limit, lowDiscriminationRatio: LOW_DISCRIMINATION_RATIO },
    scoreNote: '相关度分为 0–100 相对分（以本书最高 raw 章为 100），不是概率；请结合命中次数、密度与片段证据判断。',
  };
}

/**
 * 服务入口：读取一本书的纯文本章节，运行确定性关键词检索。
 * @param {{bookStore:object, bookId:string, body:object, now?:()=>Date}} args
 */
export async function searchBookKeywords({ bookStore, bookId, body, now = () => new Date() }) {
  const parsed = parseKeywordSearchBody(body);
  const t0 = performance.now();
  const meta = await bookStore.getMeta(bookId);
  const rawChapters = await bookStore.getChapters(bookId);
  const chapters = rawChapters.map((c, i) => {
    const text = extractPlainText(c.content || '');
    return { index: Number.isInteger(c.index) ? c.index : i, title: c.title || `第 ${(Number.isInteger(c.index) ? c.index : i) + 1} 章`, text };
  });
  const scored = scoreKeywordChapters(chapters, parsed.keywords, {
    excludeTerms: parsed.excludeTerms, minDistinct: parsed.minDistinct,
    caseSensitive: parsed.caseSensitive, limit: parsed.limit,
  });
  // v0.4.0 S2：被忽略章节照常参与检索展示，但结果标 ignored（前端默认不勾选参与分析）
  const ignoredList = Array.isArray(meta?.analysis?.ignoredChapters) ? meta.analysis.ignoredChapters.filter((n) => Number.isInteger(n) && n >= 0) : [];
  const ignoredSet = new Set(ignoredList);
  const results = scored.results.map((x) => ({ ...x, ignored: ignoredSet.has(x.chapterIndex) }));
  return {
    bookId,
    bookTitle: meta.title || '',
    searchedAt: now().toISOString(),
    elapsedMs: Math.max(0, Math.round((performance.now() - t0) * 10) / 10),
    ...scored,
    results,
    ignoredChapters: ignoredList,
  };
}
