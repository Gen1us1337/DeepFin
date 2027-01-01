/**
 * 章节级分析记录的手动编辑 + 章节忽略/恢复（v0.4.0 B 2A / S2）。
 * - 只允许改已完成章节 record.result 的白名单字段（summary/sceneType/plotPoints/characters/plotTypes/style/structure/cautions/quotes/anchor）；
 *   不能改 index/status/analyzedAt/model/degraded/stats/cliche 等元数据。
 * - 手动引文不校验是否为原文子串（界面注明）；单条/整组可清空。
 * - 保存后 record.manualEdited=true / manualEditedAt（保留 analyzedAt）；若已有总评则 meta.analysis.profileStale=true（不改 profile 本身）。
 * - 忽略章节存 meta.analysis.ignoredChapters（升序去重）；改动后已有总评标 profileStale。
 */
import { AppError, ErrorCodes } from '../core/errors.js';
import { normalizeSceneType } from './sceneTypes.js';

const RESULT_FIELDS = Object.freeze(['summary', 'sceneType', 'plotPoints', 'characters', 'plotTypes', 'style', 'structure', 'cautions', 'quotes', 'anchor']);

function bad(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function cleanLine(v) { return String(v ?? '').replace(/\s+/g, ' ').trim(); }

function strList(raw, field, { maxItems = 20, maxLen = 100 } = {}) {
  if (!Array.isArray(raw)) throw bad(field, `${field} 必须是字符串数组`);
  if (raw.length > maxItems) throw bad(field, `${field} 最多 ${maxItems} 条`);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i];
    if (typeof x !== 'string') throw bad(`${field}[${i}]`, '必须是字符串');
    const s = cleanLine(x).slice(0, maxLen);
    if (s) out.push(s);
  }
  return out;
}

function obsList(raw, field, { maxItems = 12, maxLen = 200 } = {}) {
  if (!Array.isArray(raw)) throw bad(field, `${field} 必须是数组`);
  if (raw.length > maxItems) throw bad(field, `${field} 最多 ${maxItems} 条`);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isPlainObject(item)) throw bad(`${field}[${i}]`, '条目必须是对象');
    const aspect = cleanLine(item.aspect || item.dimension || '观察').slice(0, 30) || '观察';
    const observation = cleanLine(item.observation).slice(0, maxLen);
    if (!observation) continue;
    out.push({ aspect, observation });
  }
  return out;
}

/**
 * 纯函数：把 patch 应用到章节记录（不修改入参）。
 * @param {object} record 章节分析记录（{index,title,status,analyzedAt,result,...}）
 * @param {object} patch 允许字段见 RESULT_FIELDS；至少一个字段
 * @param {{nowIso?:string, source?:string}} [opts]
 * @returns {{record:object, changes:string[]}}
 */
export function applyChapterAnalysisEdit(record, patch, { nowIso = new Date().toISOString(), source = '' } = {}) {
  if (!isPlainObject(record) || !record.result || record.status !== 'done') {
    throw new AppError('CHAPTER_ANALYSIS_NOT_FOUND', '这一章还没有已完成的章节分析记录，无法编辑', { status: 404, details: { index: record?.index ?? null } });
  }
  if (!isPlainObject(patch)) throw bad('body', '请求体必须是对象');
  const keys = Object.keys(patch);
  if (keys.length === 0) throw bad('body', '没有可更新的字段');
  for (const k of keys) if (!RESULT_FIELDS.includes(k)) throw bad(k, `不支持修改字段：${k}`);
  const next = JSON.parse(JSON.stringify(record));
  const r = next.result || (next.result = {});
  const prev = JSON.stringify(r);
  const chapterSource = source || `第 ${Number(record.index) + 1} 章`;

  if (patch.summary !== undefined) {
    if (typeof patch.summary !== 'string') throw bad('summary', 'summary 必须是字符串');
    const s = cleanLine(patch.summary).slice(0, 200);
    r.summary = s;
  }
  if (patch.sceneType !== undefined) {
    if (typeof patch.sceneType !== 'string') throw bad('sceneType', 'sceneType 必须是字符串');
    r.sceneType = normalizeSceneType(patch.sceneType);
  }
  if (patch.plotPoints !== undefined) r.plotPoints = strList(patch.plotPoints, 'plotPoints', { maxItems: 20, maxLen: 100 });
  if (patch.characters !== undefined) r.characters = strList(patch.characters, 'characters', { maxItems: 20, maxLen: 40 });
  if (patch.plotTypes !== undefined) r.plotTypes = strList(patch.plotTypes, 'plotTypes', { maxItems: 20, maxLen: 30 });
  if (patch.style !== undefined) r.style = obsList(patch.style, 'style');
  if (patch.structure !== undefined) r.structure = obsList(patch.structure, 'structure');
  if (patch.cautions !== undefined) r.cautions = strList(patch.cautions, 'cautions', { maxItems: 20, maxLen: 120 });
  if (patch.quotes !== undefined) {
    if (!Array.isArray(patch.quotes)) throw bad('quotes', 'quotes 必须是数组');
    if (patch.quotes.length > 20) throw bad('quotes', 'quotes 最多 20 条');
    const quotes = [];
    for (let i = 0; i < patch.quotes.length; i++) {
      const q = patch.quotes[i];
      if (!isPlainObject(q)) throw bad(`quotes[${i}]`, '引文必须是对象');
      const text = cleanLine(q.text).slice(0, 400);
      if (!text) continue;
      const tag = cleanLine(q.tag).slice(0, 20);
      quotes.push({ text, source: cleanLine(q.source).slice(0, 40) || chapterSource, ...(tag ? { tag } : {}) });
    }
    r.quotes = quotes;
  }
  if (patch.anchor !== undefined) {
    if (patch.anchor === null) r.anchor = null;
    else if (typeof patch.anchor === 'string') r.anchor = cleanLine(patch.anchor) ? { text: cleanLine(patch.anchor).slice(0, 400), source: chapterSource } : null;
    else if (isPlainObject(patch.anchor)) r.anchor = cleanLine(patch.anchor.text) ? { text: cleanLine(patch.anchor.text).slice(0, 400), source: cleanLine(patch.anchor.source).slice(0, 40) || chapterSource } : null;
    else throw bad('anchor', 'anchor 必须是字符串、{text} 对象或 null');
  }

  next.manualEdited = true;
  next.manualEditedAt = nowIso;
  if (!next.analyzedAt) next.analyzedAt = nowIso;
  const changes = JSON.stringify(r) !== prev ? keys.filter((k) => RESULT_FIELDS.includes(k)) : [];
  return { record: next, changes };
}

/**
 * 服务级：读取章节检查点 → 应用编辑 → 保存 → 有档案则标总评过期。
 * @returns {Promise<{record:object, changes:string[], profileStale:boolean}>}
 */
export async function saveManualChapterAnalysis({ bookStore, bookId, index, patch, now = () => new Date() }) {
  const meta = await bookStore.getMeta(bookId);
  const analyses = await bookStore.getChapterAnalyses(bookId);
  const rec = analyses.chapters?.[String(index)] || null;
  if (!rec || !rec.result || rec.status !== 'done') {
    throw new AppError('CHAPTER_ANALYSIS_NOT_FOUND', `第 ${index + 1} 章还没有已完成的章节分析记录，无法编辑`, { status: 404, details: { index } });
  }
  const nowIso = now().toISOString();
  const { record, changes } = applyChapterAnalysisEdit(rec, patch, { nowIso });
  analyses.chapters[String(index)] = record;
  analyses.updatedAt = nowIso;
  await bookStore.saveChapterAnalyses(bookId, analyses);
  let profileStale = Boolean(meta.analysis?.profileStale);
  if (changes.length > 0) {
    let hasProfile = false;
    try { hasProfile = Boolean(await bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    if (hasProfile) {
      profileStale = true;
      await bookStore.updateMeta(bookId, { analysis: { profileStale: true, profileStaleAt: meta.analysis?.profileStale && meta.analysis?.profileStaleAt ? meta.analysis.profileStaleAt : nowIso } });
    }
  }
  return { record, changes, profileStale };
}

/** 规范化忽略章节列表（升序去重整数数组）。 */
export function normalizeIgnoredChapters(list, chapterCount = null) {
  if (list === null || list === undefined) return [];
  if (!Array.isArray(list)) throw bad('ignoredChapters', 'ignoredChapters 必须是整数数组');
  const out = [];
  for (const raw of list) {
    if (!Number.isInteger(raw) || raw < 0) throw bad('ignoredChapters', 'ignoredChapters 只能包含非负整数');
    if (chapterCount !== null && raw >= chapterCount) throw bad('ignoredChapters', `章节不存在：${raw}`);
    if (!out.includes(raw)) out.push(raw);
  }
  out.sort((a, b) => a - b);
  if (out.length > 100000) throw bad('ignoredChapters', 'ignoredChapters 过大');
  return out;
}

/**
 * 服务级：忽略/恢复单章。改动后已有总评标 profileStale。
 * @param {{bookStore:object, bookId:string, index:number, ignored:boolean, now?:()=>Date}} p
 */
export async function setChapterIgnored({ bookStore, bookId, index, ignored, now = () => new Date() }) {
  if (!Number.isInteger(index) || index < 0) throw bad('index', 'index 必须是非负整数');
  if (typeof ignored !== 'boolean') throw bad('ignored', 'ignored 必须是布尔值');
  const meta = await bookStore.getMeta(bookId);
  const count = Number(meta.chapterCount) || 0;
  if (index >= count) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index, chapterCount: count } });
  const prev = normalizeIgnoredChapters(meta.analysis?.ignoredChapters || [], count);
  const next = ignored ? (prev.includes(index) ? prev : [...prev, index].sort((a, b) => a - b)) : prev.filter((i) => i !== index);
  const nowIso = now().toISOString();
  const changed = JSON.stringify(prev) !== JSON.stringify(next);
  const analysis = { ignoredChapters: next };
  if (changed) {
    let hasProfile = false;
    try { hasProfile = Boolean(await bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    if (hasProfile) {
      analysis.profileStale = true;
      analysis.profileStaleAt = meta.analysis?.profileStale && meta.analysis?.profileStaleAt ? meta.analysis.profileStaleAt : nowIso;
    }
  }
  const nextMeta = await bookStore.updateMeta(bookId, { analysis });
  return { ignoredChapters: next, ignored: next.includes(index), changed, profileStale: Boolean(nextMeta.analysis?.profileStale) };
}
