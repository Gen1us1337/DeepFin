/**
 * S4 多书口味对比 + 口味时间线（v0.4.0 D · 不调用 LLM，纯本地聚合）。
 * - timeline：所有已分析真实书按 analyzedAt 升序：评分、总体画像、偏好情节类型、字数、导入/分析时间。
 * - compare(ids)：选 2–4 本已分析书，并排给出总体画像、评分、文风评分、偏好情节类型、雷点、字数；
 *   简单集合算法突出共同点（所有书都有）与差异（部分书有 / 各书独有）。
 */
import { AppError, ErrorCodes } from '../core/errors.js';

function uniq(list) { return [...new Set(list.map((x) => String(x || '').trim()).filter(Boolean))]; }

function styleScoreMap(profile) {
  const out = {};
  for (const s of Array.isArray(profile?.styleScores) ? profile.styleScores : []) {
    if (!s || !s.dimension) continue;
    out[String(s.dimension)] = { score: Number(s.score) || 0, weight: Number(s.weight) || 1, evidence: String(s.evidence || '') };
  }
  return out;
}

function gameBrief(meta, profile) {
  const plotTypes = uniq((profile?.plot_type_profiles || []).map((p) => p.type));
  const avoids = uniq((profile?.avoids || []).map((a) => a.type));
  return {
    bookId: meta.id,
    title: meta.title || '未命名',
    author: meta.author || '',
    rating: Number.isInteger(meta.userRating) ? meta.userRating : null,
    note: String(meta.userNote || ''),
    wordCount: Number(meta.charCount) || 0,
    chapterCount: Number(meta.chapterCount) || 0,
    analyzedAt: meta.analysis?.lastAnalyzedAt || profile?.analyzedAt || null,
    importedAt: meta.importedAt || null,
    overall: String(profile?.overall || meta.analysis?.overall || ''),
    plotTypes,
    avoids,
    styleScores: Array.isArray(profile?.styleScores) ? profile.styleScores.map((s) => ({ dimension: s.dimension, score: Number(s.score) || 0, weight: Number(s.weight) || 1, evidence: s.evidence || '' })) : [],
    stylePrefs: uniq((profile?.style || []).map((s) => s.dimension)),
  };
}

/**
 * 读取所有已分析真实书的画像摘要（读失败的书跳过），并按 analyzedAt 升序生成时间线。
 * @param {{bookStore:object, maxBooks?:number}} p
 */
export async function buildTimeline({ bookStore, maxBooks = 50 } = {}) {
  const metas = await bookStore.list();
  const analyzed = metas.filter((m) => !m.sample && m.analysis?.lastAnalyzedAt);
  const entries = [];
  for (const meta of analyzed) {
    let profile = null;
    try { profile = await bookStore.getProfile(meta.id); } catch { profile = null; }
    if (!profile || !profile.overall) continue;
    const b = gameBrief(meta, profile);
    entries.push({
      bookId: b.bookId, title: b.title, author: b.author, rating: b.rating, note: b.note,
      analyzedAt: b.analyzedAt, importedAt: b.importedAt, wordCount: b.wordCount, chapterCount: b.chapterCount,
      overall: b.overall, topPlotTypes: b.plotTypes.slice(0, 4), avoids: b.avoids.slice(0, 4),
    });
  }
  entries.sort((a, b) => String(a.analyzedAt || '').localeCompare(String(b.analyzedAt || '')));
  return entries.slice(-maxBooks);
}

/**
 * 多书对比（2–4 本）。
 * @param {{bookStore:object, ids:string[]}} p
 */
export async function compareBooks({ bookStore, ids } = {}) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 4) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, '多书对比需要选择 2–4 本已分析书籍（ids=a,b）', { status: 400, details: { field: 'ids' } });
  }
  const uniqIds = [];
  for (const id of ids) { const s = String(id || '').trim(); if (s && !uniqIds.includes(s)) uniqIds.push(s); }
  if (uniqIds.length < 2 || uniqIds.length > 4) {
    throw new AppError(ErrorCodes.VALIDATION_ERROR, '多书对比需要 2–4 本不同的书籍', { status: 400, details: { field: 'ids' } });
  }
  const metas = await bookStore.list();
  const byId = new Map(metas.map((m) => [m.id, m]));
  const books = [];
  for (const id of uniqIds) {
    const meta = byId.get(id);
    if (!meta) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, `书籍不存在：${id}`, { status: 404, details: { id } });
    let profile = null;
    try { profile = await bookStore.getProfile(id); } catch { profile = null; }
    if (!profile || !profile.overall) {
      throw new AppError(ErrorCodes.PROFILE_NOT_FOUND, `《${meta.title || '未命名'}》还没有口味档案，无法参与对比`, { status: 400, details: { id } });
    }
    books.push(gameBrief(meta, profile));
  }
  const setsOf = (key) => books.map((b) => new Set(b[key]));
  const summarizeSets = (key) => {
    const sets = setsOf(key);
    const all = uniq(books.flatMap((b) => b[key]));
    const shared = all.filter((x) => sets.every((s) => s.has(x)));
    const partial = all.filter((x) => !sets.every((s) => s.has(x))).map((x) => ({
      value: x, count: sets.filter((s) => s.has(x)).length, books: books.filter((b, i) => sets[i].has(x)).map((b) => b.bookId),
    }));
    const unique = Object.fromEntries(books.map((b, i) => [b.bookId, b[key].filter((x) => sets.filter((s) => s.has(x)).length === 1)]));
    return { shared, partial, unique };
  };

  const dims = uniq(books.flatMap((b) => Object.keys(styleScoreMap({ styleScores: b.styleScores }))));
  const styleDimensions = dims.map((dim) => {
    const rows = books.map((b) => {
      const hit = styleScoreMap({ styleScores: b.styleScores })[dim];
      return hit ? { bookId: b.bookId, score: hit.score, weight: hit.weight } : null;
    }).filter(Boolean);
    const scores = rows.map((r) => r.score);
    const avg = scores.length ? Math.round((scores.reduce((a, x) => a + x, 0) / scores.length) * 10) / 10 : null;
    const min = scores.length ? Math.min(...scores) : null;
    const max = scores.length ? Math.max(...scores) : null;
    return { dimension: dim, rows, avg, min, max, spread: scores.length ? Math.round((max - min) * 10) / 10 : null, shared: rows.length === books.length };
  }).sort((a, b) => (b.spread ?? -1) - (a.spread ?? -1) || a.dimension.localeCompare(b.dimension));

  const timeline = await buildTimeline({ bookStore });
  return {
    books,
    comparison: {
      ids: uniqIds,
      plotTypes: summarizeSets('plotTypes'),
      avoids: summarizeSets('avoids'),
      styleDimensions,
      stylePrefs: summarizeSets('stylePrefs'),
    },
    timeline,
  };
}
