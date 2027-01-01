import { AppError, ErrorCodes } from '../core/errors.js';
import { buildReportMarkdown } from './report.js';

/**
 * 单书口味档案的手动编辑（里程碑 3 前端「编辑档案」）。
 * - 只允许修改展示层字段：overall / style / structure / content / avoids / plot_type_profiles / userSupplement；
 *   stats、degraded、warnings、analyzedAt、model、personaReport 等分析元数据保持不变（personaReport 的 applied 会被
 *   置为 false 并标 manualOverride，因为 overall 已是用户手写文本）。
 * - 标签/要点必填并限制长度；条目数有上限；quotes 可省略（按索引或同名标签继承旧引文）；
 *   手动引文不做「必须是原文子串」校验（那是 AI 归纳时的约束）。
 * - 手动编辑会同时重建 report.md、更新 meta.analysis.overall 与 manualEditedAt，并返回 changes 摘要。
 */

const LIMITS = {
  overall: 300,
  label: 60,
  conclusion: 400,
  evidence: 300,
  how: 500,
  quoteText: 400,
  quoteSource: 80,
  supplement: 4000,
};
const MAX_LAYER = 12;
const MAX_AVOIDS = 8;
const MAX_PLOTS = 16;

function fail(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}
function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function cleanLine(value) { return String(value ?? '').replace(/\s+/g, ' ').trim(); }
function cleanMultiline(value) { return String(value ?? '').replace(/\r\n?/g, '\n').trim(); }
function cloneJson(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); }

function sanitizeQuotes(rawQuotes, fallbackQuotes, field) {
  if (rawQuotes === undefined) return cloneJson(fallbackQuotes) || [];
  if (!Array.isArray(rawQuotes)) throw fail(`${field}.quotes`, 'quotes 必须是数组');
  const out = [];
  for (let i = 0; i < rawQuotes.length && out.length < 3; i++) {
    const q = rawQuotes[i];
    if (!isPlainObject(q)) continue;
    const text = cleanLine(q.text).slice(0, LIMITS.quoteText);
    if (!text) continue;
    out.push({ text, ...(cleanLine(q.source) ? { source: cleanLine(q.source).slice(0, LIMITS.quoteSource) } : {}) });
  }
  return out;
}

/**
 * 纯函数：对现有档案应用手动编辑，返回新档案（不修改入参）。
 * @param {object} profile 现有 profile.json 内容
 * @param {object} patch 允许字段见文件头；未知字段 → 400
 * @param {{nowIso?: string}} [opts]
 * @returns {{profile: object, changes: Array<{section:string, detail:string}>}}
 */
export function applyManualProfileEdit(profile, patch, { nowIso = new Date().toISOString() } = {}) {
  if (!isPlainObject(profile)) throw new AppError(ErrorCodes.DATA_CORRUPT, '口味档案数据异常，无法编辑', { status: 500 });
  if (!isPlainObject(patch)) throw fail('body', '请求体必须是对象');
  const allowed = ['overall', 'style', 'structure', 'content', 'avoids', 'plot_type_profiles', 'styleScores', 'povStyles', 'userSupplement', 'feedback'];
  for (const key of Object.keys(patch)) {
    if (!allowed.includes(key)) throw fail(key, `不支持修改字段：${key}`);
  }
  if (Object.keys(patch).length === 0) throw fail('body', '没有可更新的字段');
  const next = cloneJson(profile);
  const changes = [];

  if (patch.overall !== undefined) {
    const overall = cleanLine(patch.overall);
    if (!overall) throw fail('overall', '总体画像不能为空');
    if (overall.length > LIMITS.overall) throw fail('overall', `总体画像不能超过 ${LIMITS.overall} 字`);
    if (overall !== profile.overall) changes.push({ section: 'overall', detail: '修改总体画像' });
    next.overall = overall;
  }

  const layer = (key, labelKey, labelTitle, { max = MAX_LAYER } = {}) => {
    if (patch[key] === undefined) return;
    if (!Array.isArray(patch[key])) throw fail(key, `${key} 必须是数组`);
    if (patch[key].length > max) throw fail(key, `最多 ${max} 条`);
    const oldList = Array.isArray(profile[key]) ? profile[key] : [];
    const oldByLabel = new Map(oldList.map((it) => [it?.[labelKey], it]));
    const out = [];
    patch[key].forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`${key}[${i}]`, '条目必须是对象');
      const label = cleanLine(item[labelKey]).slice(0, LIMITS.label);
      if (!label) throw fail(`${key}[${i}].${labelKey}`, `${labelTitle}标签不能为空`);
      const conclusion = cleanLine(item.conclusion).slice(0, LIMITS.conclusion);
      if (!conclusion) throw fail(`${key}[${i}].conclusion`, `${labelTitle}要点不能为空`);
      // 仅在标签匹配时继承旧引文/频次（新标签不按索引误继承旧条目的引文；客户端编辑时可显式回传 quotes）
      const old = oldList[i]?.[labelKey] === label ? oldList[i] : (oldByLabel.get(label) || null);
      const freqRaw = item.frequency !== undefined ? Number(item.frequency) : old?.frequency;
      const frequency = Number.isFinite(freqRaw) && freqRaw >= 0 && freqRaw <= 100 ? Math.round(freqRaw) : 1;
      out.push({ [labelKey]: label, conclusion, frequency, quotes: sanitizeQuotes(item.quotes, old?.quotes, `${key}[${i}]`) });
    });
    next[key] = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: key, detail: `${labelTitle}：${out.length} 条` });
  };
  layer('style', 'dimension', '文风');
  layer('structure', 'aspect', '结构');
  layer('content', 'aspect', '内容');

  if (patch.avoids !== undefined) {
    if (!Array.isArray(patch.avoids)) throw fail('avoids', 'avoids 必须是数组');
    if (patch.avoids.length > MAX_AVOIDS) throw fail('avoids', `雷点最多 ${MAX_AVOIDS} 条`);
    const oldList = Array.isArray(profile.avoids) ? profile.avoids : [];
    const oldByType = new Map(oldList.map((it) => [it?.type, it]));
    const out = [];
    patch.avoids.forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`avoids[${i}]`, '条目必须是对象');
      const type = cleanLine(item.type).slice(0, LIMITS.label);
      if (!type) throw fail(`avoids[${i}].type`, '雷点类型不能为空');
      const conclusion = cleanLine(item.conclusion).slice(0, LIMITS.conclusion);
      if (!conclusion) throw fail(`avoids[${i}].conclusion`, '雷点说明不能为空');
      const old = oldByType.get(type) || null;
      const entry = {
        type, conclusion,
        strength: item.strength === '强' || item.strength === '弱' ? item.strength : (old?.strength || '弱'),
        quotes: sanitizeQuotes(item.quotes, old?.quotes, `avoids[${i}]`),
      };
      const evidence = item.evidence !== undefined ? cleanLine(item.evidence).slice(0, LIMITS.evidence) : (old?.evidence || '');
      if (evidence) entry.evidence = evidence;
      out.push(entry);
    });
    next.avoids = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: 'avoids', detail: `雷点：${out.length} 条` });
  }

  if (patch.plot_type_profiles !== undefined) {
    if (!Array.isArray(patch.plot_type_profiles)) throw fail('plot_type_profiles', 'plot_type_profiles 必须是数组');
    if (patch.plot_type_profiles.length > MAX_PLOTS) throw fail('plot_type_profiles', `偏好情节类型最多 ${MAX_PLOTS} 条`);
    const oldList = Array.isArray(profile.plot_type_profiles) ? profile.plot_type_profiles : [];
    const oldByType = new Map(oldList.map((it) => [it?.type, it]));
    const out = [];
    patch.plot_type_profiles.forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`plot_type_profiles[${i}]`, '条目必须是对象');
      const type = cleanLine(item.type).slice(0, LIMITS.label);
      if (!type) throw fail(`plot_type_profiles[${i}].type`, '情节类型不能为空');
      const how = cleanLine(item.how_it_is_written).slice(0, LIMITS.how);
      if (!how) throw fail(`plot_type_profiles[${i}].how_it_is_written`, '情节类型描写特征不能为空');
      const old = oldByType.get(type) || null;
      out.push({ type, how_it_is_written: how, quotes: sanitizeQuotes(item.quotes, old?.quotes, `plot_type_profiles[${i}]`) });
    });
    next.plot_type_profiles = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: 'plot_type_profiles', detail: `偏好情节：${out.length} 条` });
  }

  // S2：文风打分卡（维度 0~10 分 + 权重 0.2~3 + 依据；引文缺省时按同维度继承旧引文）
  if (patch.styleScores !== undefined) {
    if (!Array.isArray(patch.styleScores)) throw fail('styleScores', 'styleScores 必须是数组');
    if (patch.styleScores.length > 12) throw fail('styleScores', '文风打分最多 12 个维度');
    const oldList = Array.isArray(profile.styleScores) ? profile.styleScores : [];
    const oldByDim = new Map(oldList.map((it) => [it?.dimension, it]));
    const out = [];
    patch.styleScores.forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`styleScores[${i}]`, '条目必须是对象');
      const dimension = cleanLine(item.dimension).slice(0, LIMITS.label);
      if (!dimension) throw fail(`styleScores[${i}].dimension`, '维度名不能为空');
      const scoreNum = Number(item.score);
      if (!Number.isFinite(scoreNum) || scoreNum < 0 || scoreNum > 10) throw fail(`styleScores[${i}].score`, '分数必须在 0~10 之间');
      const old = oldByDim.get(dimension) || null;
      const wNum = item.weight !== undefined && item.weight !== null && item.weight !== '' ? Number(item.weight) : (old?.weight ?? 1);
      if (!Number.isFinite(wNum) || wNum < 0.2 || wNum > 3) throw fail(`styleScores[${i}].weight`, '权重必须在 0.2~3 之间');
      if (out.some((x) => x.dimension === dimension)) throw fail(`styleScores[${i}].dimension`, `维度重复：${dimension}`);
      out.push({
        dimension, score: Math.round(scoreNum * 10) / 10, weight: Math.round(wNum * 100) / 100,
        evidence: item.evidence !== undefined ? cleanLine(item.evidence).slice(0, 160) : (old?.evidence || ''),
        quotes: sanitizeQuotes(item.quotes, old?.quotes, `styleScores[${i}]`),
      });
    });
    next.styleScores = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: 'styleScores', detail: `文风打分：${out.length} 个维度` });
  }

  // S6：视角 / 角色口吻（name/type/description；例句缺省时按同名同类型继承旧例句）
  if (patch.povStyles !== undefined) {
    if (!Array.isArray(patch.povStyles)) throw fail('povStyles', 'povStyles 必须是数组');
    if (patch.povStyles.length > 8) throw fail('povStyles', '视角 / 角色口吻最多 8 项');
    const oldList = Array.isArray(profile.povStyles) ? profile.povStyles : [];
    const oldKey = (it) => `${it?.name}::${it?.type === 'pov' ? 'pov' : 'character'}`;
    const oldByKey = new Map(oldList.map((it) => [oldKey(it), it]));
    const out = [];
    patch.povStyles.forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`povStyles[${i}]`, '条目必须是对象');
      const name = cleanLine(item.name).slice(0, 40);
      if (!name) throw fail(`povStyles[${i}].name`, '名称不能为空');
      const type = item.type === 'pov' ? 'pov' : 'character';
      const description = cleanLine(item.description).slice(0, LIMITS.conclusion);
      if (!description) throw fail(`povStyles[${i}].description`, '口吻特征说明不能为空');
      const old = oldByKey.get(`${name}::${type}`) || null;
      if (out.some((x) => x.name === name && x.type === type)) throw fail(`povStyles[${i}].name`, `名称重复：${name}`);
      out.push({ name, type, description, examples: sanitizeQuotes(item.examples, old?.examples || [], `povStyles[${i}]`) });
    });
    next.povStyles = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: 'povStyles', detail: `视角 / 角色口吻：${out.length} 项` });
  }

  // v0.4.0 S1：结论级反馈（准 up / 不准 down）。按 target+label 去重；at 缺失时取本次保存时间。
  if (patch.feedback !== undefined) {
    if (!Array.isArray(patch.feedback)) throw fail('feedback', 'feedback 必须是数组');
    if (patch.feedback.length > 100) throw fail('feedback', '反馈最多 100 条');
    const targets = ['overall', 'style', 'structure', 'content', 'avoids', 'plot_type'];
    const oldList = Array.isArray(profile.feedback) ? profile.feedback : [];
    const out = [];
    patch.feedback.forEach((item, i) => {
      if (!isPlainObject(item)) throw fail(`feedback[${i}]`, '反馈条目必须是对象');
      const target = String(item.target || '');
      if (!targets.includes(target)) throw fail(`feedback[${i}].target`, `反馈 target 只能是 ${targets.join(' / ')}`);
      const label = cleanLine(item.label).slice(0, 80);
      if (!label) throw fail(`feedback[${i}].label`, '反馈 label 不能为空');
      if (item.verdict !== 'up' && item.verdict !== 'down') throw fail(`feedback[${i}].verdict`, '反馈 verdict 只能是 up（准）或 down（不准）');
      const at = typeof item.at === 'string' && item.at.trim() ? item.at.trim().slice(0, 40) : nowIso;
      const dup = out.findIndex((x) => x.target === target && x.label === label);
      const entry = { target, label, verdict: item.verdict, at };
      if (dup >= 0) out[dup] = entry; else out.push(entry);
    });
    next.feedback = out;
    if (JSON.stringify(out) !== JSON.stringify(oldList)) changes.push({ section: 'feedback', detail: `结论反馈：${out.length} 条（不准 ${out.filter((x) => x.verdict === 'down').length} 条）` });
  }

  if (patch.userSupplement !== undefined) {
    if (typeof patch.userSupplement !== 'string') throw fail('userSupplement', 'userSupplement 必须是字符串');
    const text = cleanMultiline(patch.userSupplement);
    if (text.length > LIMITS.supplement) throw fail('userSupplement', `补充说明不能超过 ${LIMITS.supplement} 字`);
    if (text !== String(profile.userSupplement || '').trim()) changes.push({ section: 'userSupplement', detail: text ? '更新本书补充说明' : '清空本书补充说明' });
    next.userSupplement = text;
    next.user_supplement_applied = Boolean(text);
  }

  const prevPersona = isPlainObject(profile.personaReport) ? profile.personaReport : null;
  if (patch.overall !== undefined) {
    next.personaReport = {
      applied: false, manualOverride: true,
      personaId: prevPersona?.personaId ?? null, personaName: prevPersona?.personaName ?? null,
    };
  }
  // 仅保存「准/不准」反馈不算手动编辑档案（不增加 manualEdited / 编辑次数）。
  const feedbackOnly = patch.feedback !== undefined && Object.keys(patch).length === 1;
  if (!feedbackOnly) {
    next.manualEdited = true;
    next.manualEditedAt = nowIso;
    next.manualEditCount = (Number(profile.manualEditCount) || 0) + 1;
  }
  if (changes.length === 0) changes.push({ section: 'noop', detail: '内容没有变化' });
  return { profile: next, changes };
}

/**
 * 服务级：读取 -> 应用手动编辑 -> 保存档案 -> 重建 report.md -> 同步 meta（overall / manualEditedAt）。
 * @param {{bookStore:object, bookId:string, patch:object, now?:()=>Date}} deps
 * @returns {Promise<{profile:object, changes:Array, meta:object}>}
 */
export async function saveManualBookProfile({ bookStore, bookId, patch, now = () => new Date(), versionStore = null }) {
  const meta = await bookStore.getMeta(bookId);
  let current;
  try {
    current = await bookStore.getProfile(bookId);
  } catch {
    current = null;
  }
  if (!current) throw new AppError(ErrorCodes.PROFILE_NOT_FOUND, '这本书还没有口味档案，请先分析后再手动编辑', { status: 404, details: { bookId } });
  const nowIso = now().toISOString();
  const { profile, changes } = applyManualProfileEdit(current, patch, { nowIso });
  if (changes.some((c) => c.section === 'noop') && changes.length === 1) {
    // 无实际变化：仍返回当前档案，不重复写盘/不增加编辑次数（apply 已+1，这里回退到 current）
    return { profile: current, changes: [], meta };
  }
  // v0.4.0 S3：手动修改保存前先自动快照旧版（保留最近 10 版；快照失败不阻塞保存）。
  const feedbackOnly = patch.feedback !== undefined && Object.keys(patch).length === 1;
  if (versionStore && !feedbackOnly) {
    try { await versionStore.snapshot(bookId, { reason: '手动修改前', profile: current, meta }); } catch { /* 快照失败不阻塞手动保存 */ }
  }
  let chapters = [];
  try { chapters = await bookStore.getChapters(bookId); } catch { chapters = []; }
  const metaForReport = { ...meta, chapterCount: chapters.length, charCount: chapters.reduce((n, c) => n + (c.charCount || String(c.content || '').replace(/\s+/g, '').length), 0) };
  await bookStore.saveProfile(bookId, profile);
  await bookStore.saveReport(bookId, buildReportMarkdown(profile, metaForReport));
  const nextMeta = await bookStore.updateMeta(bookId, {
    analysis: {
      overall: profile.overall,
      manualEditedAt: profile.manualEditedAt,
      ...(patch.userSupplement !== undefined ? { supplement: profile.userSupplement } : {}),
    },
  });
  return { profile, changes, meta: nextMeta };
}
