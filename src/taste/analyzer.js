import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { throwIfCancelled } from '../core/tasks.js';
import { buildBlocks } from './chunker.js';
import { extractPlainText } from '../creation/contentMarkdown.js';
import {
  buildMapMessages, buildReduceMessages, buildChapterAnalysisMessages, buildChapterReduceMessages,
  PROMPT_SOURCES, formatExistingProfile, formatExistingProfileSlim, buildChapterSystemPrompt, CHAPTER_PROMPT_VERSION, formatCalibrationFeedback,
} from './prompts.js';
import { prepareSession, computePrefixFingerprint, buildRollingSummary } from './session.js';
import { resolveTaskModel } from '../models/modelResolver.js';
import { pricingInfo, estimateUsageCost } from '../models/pricing.js';
import {
  makeQuoteValidator, makeChapterValidator, sanitizeMapExtraction, sanitizeBookProfile, sanitizeChapterAnalysisResult,
} from './validate.js';
import { buildReportMarkdown } from './report.js';
import { extractExamplesFromProfile } from './exampleExtract.js';
import { computeStyleMetrics, aggregateStyleMetrics, styleMetricsDigest } from './styleMetrics.js';
import { scanClicheWords } from './clicheWords.js';
import { chapterRef } from './chunker.js';

/** 整本（分块）汇总阶段最多送入 02 的分块数（更多时均匀抽样，控制 token）。 */
export const MAX_REDUCE_BLOCKS = 24;
/** 逐章总评最多送入 reduce 的章节数（更多时均匀抽样，控制 token）。 */
export const MAX_REDUCE_CHAPTERS = 60;
/**
 * 逐章总评默认/兜底输出预算（v0.2.1）：
 * - 思考型模型（如 DeepSeek flash thinking=high）的 reasoning tokens 计入 max_tokens；旧值 8192 会被思考耗尽导致 content 为空/finish_reason=length。
 * - 首次尝试用 32768；若仍因预算/截断/空内容失败，重试改用 65536 并关闭思考（thinking:'off'）保证输出完整 JSON。
 */
export const REDUCE_MAX_TOKENS = 32768;
export const REDUCE_RETRY_MAX_TOKENS = 65536;
/** 逐章总评送入 reduce 的章节记录 JSON 字符预算（按体量自适应抽样；默认 60 章，记录过大时减少抽样章数）。 */
export const MAX_REDUCE_RECORD_CHARS = 80000;
/** 整本模式：判定为“继续也无意义”的致命错误码（直接终止整个分析任务）。 */
const FATAL_CODES = new Set([ErrorCodes.MODEL_NOT_CONFIGURED, ErrorCodes.MODEL_AUTH_FAILED, ErrorCodes.MODEL_RATE_LIMITED]);
/** 逐章模式：鉴权/未配置为致命错误；限流与上游错误仅影响该批并退避重试（LLMAdapter 内置重试）。 */
const CHAPTER_FATAL_CODES = new Set([ErrorCodes.MODEL_NOT_CONFIGURED, ErrorCodes.MODEL_AUTH_FAILED]);

/** 读取 meta.analysis.ignoredChapters（升序整数数组）为 Set。 */
function ignoredSetOf(meta) {
  const list = meta?.analysis?.ignoredChapters;
  return new Set(Array.isArray(list) ? list.filter((n) => Number.isInteger(n) && n >= 0) : []);
}

function selectEvenly(list, max) {
  if (list.length <= max) return list;
  if (max <= 1) return [list[0]];
  const out = [];
  for (let i = 0; i < max; i++) out.push(list[Math.round((i * (list.length - 1)) / (max - 1))]);
  return out;
}

/** 把章节分析记录裁剪为逐章 reduce 提示词所需的字段（去掉 cliche/stats/attempts 等无关负载）。 */
function toReduceChapterRecord(r) {
  return {
    index: r.index, title: r.title || '', sceneType: r.result.sceneType, summary: r.result.summary,
    plotPoints: r.result.plotPoints, characters: r.result.characters, plotTypes: r.result.plotTypes,
    style: r.result.style, structure: r.result.structure, cautions: r.result.cautions, quotes: r.result.quotes, anchor: r.result.anchor,
  };
}

/**
 * 逐章总评的自适应抽样：最多 maxChapters 章，且章节记录 JSON 不超过 maxChars 字符（按体量减少采样，避免超出上下文/输出预算）。
 * @returns {{selected:object[], chapterResults:object[], inputChars:number, cappedByBudget:boolean}}
 */
export function buildReduceChapterPayload(doneList, { maxChapters = MAX_REDUCE_CHAPTERS, maxChars = MAX_REDUCE_RECORD_CHARS } = {}) {
  const list = Array.isArray(doneList) ? doneList : [];
  const total = list.length;
  if (total === 0) return { selected: [], chapterResults: [], inputChars: 0, cappedByBudget: false };
  const normalCount = Math.min(maxChapters, total);
  let count = normalCount;
  let selected = [];
  let chapterResults = [];
  let inputChars = 0;
  for (;;) {
    selected = selectEvenly(list, count);
    chapterResults = selected.map(toReduceChapterRecord);
    inputChars = JSON.stringify(chapterResults).length;
    if (inputChars <= maxChars || count <= 1) break;
    const next = Math.max(1, Math.min(count - 1, Math.floor(count * maxChars / inputChars)));
    count = next;
  }
  return { selected, chapterResults, inputChars, cappedByBudget: selected.length < normalCount };
}

/** 判断错误是否可能与输出预算/思考 token 耗尽/截断有关（用于决定重试时关闭思考并提高预算）。 */
function isBudgetRelatedError(err) {
  const d = err?.details || {};
  if (d.finishReason === 'length' || d.truncated === true) return true;
  return isAppError(err) && err.code === ErrorCodes.MODEL_BAD_RESPONSE && /内容为空|JSON|截断|结构异常/.test(String(err?.message || ''));
}

function compareCandidate(a, b) {
  // a 比 b 好：有效引文更多 → 保留条目更多 → 降级更少
  if (!b) return true;
  if (a.stats.quotesKept !== b.stats.quotesKept) return a.stats.quotesKept > b.stats.quotesKept;
  if (a.stats.entriesKept !== b.stats.entriesKept) return a.stats.entriesKept > b.stats.entriesKept;
  return !a.degraded && b.degraded;
}

function newUsage() {
  return {
    calls: 0, promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cacheHitTokens: 0, cacheMissTokens: 0,
    retries: 0, embeddingCalls: 0, embeddingTokens: 0, pricing: null,
  };
}
/** 对外用量快照：保留原字段 + v0.3.0 推理/缓存命中未命中 + 可选官方 DeepSeek flash 估算费用。 */
function usageSnapshot(u) {
  const x = u || {};
  const out = {
    calls: Number(x.calls) || 0, promptTokens: Number(x.promptTokens) || 0, completionTokens: Number(x.completionTokens) || 0,
    reasoningTokens: Number(x.reasoningTokens) || 0, cacheHitTokens: Number(x.cacheHitTokens) || 0, cacheMissTokens: Number(x.cacheMissTokens) || 0,
    retries: Number(x.retries) || 0, embeddingCalls: Number(x.embeddingCalls) || 0, embeddingTokens: Number(x.embeddingTokens) || 0,
  };
  if (x.pricing && x.pricing.eligible) {
    const at = x.pricing.at ? new Date(x.pricing.at) : new Date();
    const cost = estimateUsageCost(out, x.pricing, { at });
    if (cost) out.costEstimate = cost;
  }
  return out;
}
function addLlmUsage(usage, res) {
  if (!usage) return;
  usage.calls++;
  const u = res?.usage || {};
  usage.promptTokens += Number(u.promptTokens) || 0;
  usage.completionTokens += Number(u.completionTokens) || 0;
  usage.reasoningTokens += Number(u.reasoningTokens) || 0;
  usage.cacheHitTokens += Number(u.cacheHitTokens) || 0;
  usage.cacheMissTokens += Number(u.cacheMissTokens) || 0;
}

/** 对外可返回的档案摘要（不含长文本引文）。 */
export function summarizeProfile(profile) {
  if (!profile) return null;
  return {
    overall: profile.overall || '',
    updatedAt: profile.analyzedAt || null,
    styleCount: profile.style?.length || 0,
    structureCount: profile.structure?.length || 0,
    contentCount: profile.content?.length || 0,
    avoidCount: profile.avoids?.length || 0,
    plotTypes: (profile.plot_type_profiles || []).map((p) => p.type),
    degraded: Boolean(profile.degraded && (profile.degraded.map || profile.degraded.reduce || profile.degraded.blocksFailed > 0)),
    sample: Boolean(profile.sample),
    warningsCount: profile.warnings?.length || 0,
    mode: profile.mode || (profile.stats?.mode === 'chapter' ? 'chapter' : 'whole'),
    basedOnChapters: profile.stats?.basedOnChapters ?? null,
    totalChapters: profile.stats?.totalChapters ?? null,
    styleScoreCount: profile.styleScores?.length || 0,
    povStyleCount: profile.povStyles?.length || 0,
    hasStyleMetrics: Boolean(profile.styleMetrics),
  };
}

/**
 * 逐章分析进度（按章节记录与原文计算；空正文章节记为 skipped，不计入分母）。
 * @returns {{done:number, failed:number, analyzing:number, pending:number, skipped:number, total:number, need:number, percent:number, allDone:boolean, anyDone:boolean}}
 */
export function chapterProgress(chapters = [], analyses = { chapters: {} } = {}, ignored = null) {
  const recs = analyses?.chapters || {};
  const ignoredSet = ignored instanceof Set ? ignored : new Set(Array.isArray(ignored) ? ignored.filter((n) => Number.isInteger(n) && n >= 0) : []);
  let done = 0, failed = 0, analyzing = 0, pending = 0, skipped = 0, ignoredN = 0;
  for (const ch of Array.isArray(chapters) ? chapters : []) {
    if (ignoredSet.has(ch.index)) { skipped++; ignoredN++; continue; } // 被忽略章节视作 skipped，不计入 need/pending/done
    const rec = recs[String(ch.index)];
    if (rec?.status === 'done') done++;
    else if (rec?.status === 'failed') failed++;
    else if (rec?.status === 'analyzing') analyzing++;
    else if (!String(ch.content || '').replace(/\s+/g, '')) skipped++;
    else pending++;
  }
  const total = Array.isArray(chapters) ? chapters.length : 0;
  const need = total - skipped;
  const percent = need > 0 ? Math.round((done / need) * 100) : 0;
  return { done, failed, analyzing, pending, skipped, ignored: ignoredN, total, need, percent, allDone: need > 0 && done === need, anyDone: done > 0 };
}

/**
 * 逐章分析「分批发送」组批（v0.3.0，取代旧短章合并）：
 * - 按待分析章节顺序，相邻章节累计达 maxChapters（1–10，默认 4）或再加入会超 maxChars（默认 9000）就封批；
 * - 单章超过 maxChars 则独立成批（不切章）；enabled=false 或 maxChapters=1 等价逐章发送；
 * - onlyIndexes 给定时只在该集合内按同一规则组批；空正文章节不参与。
 * @param {Array<{index:number,title?:string,content?:string,charCount?:number}>} chapters
 * @param {{batch?:{enabled?:boolean,maxChapters?:number,maxChars?:number}, onlyIndexes?:number[]|null}} [opts]
 * @returns {Array<{indexes:number[], chapters:Array<{index:number,title:string,charCount:number}>, charCount:number}>}
 */
export function buildChapterUnits(chapters, { batch = {}, onlyIndexes = null, shortMerge = null } = {}) {
  // 兼容旧调用/旧测试：显式传入 shortMerge（v0.2.x 字段）时按旧的“短章合并且长章独立”语义组批；新代码请用 batch。
  if (shortMerge && typeof shortMerge === 'object') {
    const smEnabled = shortMerge.enabled !== false;
    const threshold = Number(shortMerge.threshold) > 0 ? Number(shortMerge.threshold) : 1500;
    const maxBatch = Math.max(threshold, Number(shortMerge.maxBatchChars) > 0 ? Number(shortMerge.maxBatchChars) : 6000);
    const onlySm = onlyIndexes ? new Set(onlyIndexes) : null;
    const listSm = (Array.isArray(chapters) ? chapters : [])
      .filter((c) => (!onlySm || onlySm.has(c.index)) && String(c.content ?? '').replace(/\s+/g, '').length > 0)
      .map((c) => ({ index: c.index, title: c.title || '', charCount: Number(c.charCount) || String(c.content || '').replace(/\s+/g, '').length })).sort((a, b) => a.index - b.index);
    const outSm = []; let curSm = null;
    const flushSm = () => { if (curSm) { outSm.push(curSm); curSm = null; } };
    for (const c of listSm) {
      const short = smEnabled && c.charCount <= threshold;
      if (!short) { flushSm(); outSm.push({ indexes: [c.index], chapters: [{ ...c }], charCount: c.charCount }); continue; }
      if (curSm && curSm.charCount + c.charCount > maxBatch) flushSm();
      if (!curSm) curSm = { indexes: [], chapters: [], charCount: 0 };
      curSm.indexes.push(c.index); curSm.chapters.push({ ...c }); curSm.charCount += c.charCount;
    }
    flushSm(); return outSm;
  }
  const cfg = batch && typeof batch === 'object' ? batch : {};
  const enabled = cfg.enabled !== false;
  const maxChapters = enabled ? Math.max(1, Math.min(10, Number.isFinite(Number(cfg.maxChapters)) && Number(cfg.maxChapters) > 0 ? Math.round(Number(cfg.maxChapters)) : 4)) : 1;
  const maxChars = Math.max(3000, Math.min(20000, Number.isFinite(Number(cfg.maxChars)) && Number(cfg.maxChars) > 0 ? Math.round(Number(cfg.maxChars)) : 9000));
  const only = onlyIndexes ? new Set(onlyIndexes) : null;
  const list = (Array.isArray(chapters) ? chapters : [])
    .filter((c) => c && (!only || only.has(c.index)) && String(c.content ?? '').replace(/\s+/g, '').length > 0)
    .map((c) => ({ index: c.index, title: c.title || '', charCount: Number(c.charCount) || String(c.content || '').replace(/\s+/g, '').length }))
    .sort((a, b) => a.index - b.index);
  const units = [];
  let cur = null;
  const flush = () => { if (cur) { units.push(cur); cur = null; } };
  for (const c of list) {
    if (cur && (cur.indexes.length >= maxChapters || cur.charCount + c.charCount > maxChars)) flush();
    if (!cur) cur = { indexes: [], chapters: [], charCount: 0 };
    cur.indexes.push(c.index);
    cur.chapters.push({ ...c });
    cur.charCount += c.charCount;
  }
  flush();
  return units;
}

/**
 * 单书口味分析管线（v0.2.0 阶段 2）。
 *  - 逐章分析（默认）：逐章 / 短章合并批次抽取 → 章节检查点 chapter-analyses.json →（全部章节完成时）逐章总评；
 *    支持并发（analysis.concurrency）、取消保留进度、断点续跑、单章/批量重分析（不自动总评）、立即总评（≥1 章）。
 *  - 整本分析：原 01 分块抽取 → 02 汇总（分块）流程保留，兼容旧档案与旧测试。
 * 两种模式都会写 profile.json / report.md / 例句库 / 向量清单，并可选更新全局画像。
 *
 * 任务类型：book_analysis（整本 / 逐章全量 / 逐章总评）、chapter_analysis（指定章节）。
 * 引文校验失败会按 analysis.maxMapRetries 重试；仍失败则丢弃该引文并标注 degraded。
 */
export class BookAnalyzer {
  /**
   * @param {object} deps
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {import('../core/tasks.js').TaskManager} deps.tasks
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../models/embedding.js').EmbeddingAdapter} deps.embedding
   * @param {import('./examplesStore.js').ExamplesStore} deps.examplesStore
   * @param {import('./globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ bookStore, tasks, settings, llm, embedding, examplesStore, globalTaste, personaService = null, profileVersions = null, lock, logger, now = () => new Date() }) {
    this.bookStore = bookStore;
    this.tasks = tasks;
    this.settings = settings;
    this.llm = llm;
    this.embedding = embedding;
    this.examplesStore = examplesStore;
    this.globalTaste = globalTaste;
    this.personaService = personaService;
    this.profileVersions = profileVersions;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
  }

  // ------------------------------------------------------------------ 校验辅助
  _validateOverride(override) {
    if (override === undefined || override === null) return { map: null, reduce: null };
    if (typeof override !== 'object' || Array.isArray(override)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override 必须是对象（可含 map / reduce 两个本次临时覆盖）', { status: 400, details: { field: 'override' } });
    }
    for (const key of Object.keys(override)) {
      if (!['map', 'reduce'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${key}（仅支持 map / reduce）`, { status: 400, details: { field: `override.${key}` } });
      const v = override[key];
      if (v !== null && v !== undefined && (typeof v !== 'object' || Array.isArray(v))) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, `override.${key} 必须是对象`, { status: 400, details: { field: `override.${key}` } });
      }
    }
    return { map: override.map || null, reduce: override.reduce || null };
  }

  _validateSupplement(supplement) {
    if (supplement === undefined) return;
    if (typeof supplement !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'supplement 必须是字符串', { status: 400, details: { field: 'supplement' } });
    if (supplement.trim().length > 4000) throw new AppError(ErrorCodes.VALIDATION_ERROR, '补充说明不能超过 4000 字', { status: 400, details: { field: 'supplement', max: 4000 } });
  }

  _validateUpdateGlobal(updateGlobal) {
    if (updateGlobal !== undefined && typeof updateGlobal !== 'boolean') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'updateGlobal 必须是布尔值', { status: 400, details: { field: 'updateGlobal' } });
    }
  }

  async _plainChapters(bookId) {
    // v0.3.0：旧书首次分析/加载前自动机械补拆分；分批发送读取 chapters/ 下的独立 txt（失败回退 chapters.json 纯文本）。
    // v0.3.2：只读一次 chapters.json；通过 BookStore.readChapterTextFiles（manifest 快路径 + 受限并发 16）批量读取 txt，
    // 不再逐章调用 readChapterTextFile（旧实现每章重读并解析 4.75MB chapters.json，536 章会让事件循环卡死数十秒）。
    try { await this.bookStore.ensureChapterSplitFiles(bookId); } catch (err) { this.logger?.warn?.('机械拆章补拆分失败（回退 chapters.json）', { bookId, message: err?.message }); }
    const list = await this.bookStore.getChapters(bookId);
    let textMap = null;
    if (typeof this.bookStore.readChapterTextFiles === 'function') {
      try { textMap = await this.bookStore.readChapterTextFiles(bookId); } catch (err) {
        this.logger?.warn?.('批量读取章节 txt 失败（回退 chapters.json 纯文本）', { bookId, message: err?.message });
        textMap = null;
      }
    } else if (typeof this.bookStore.readChapterTextFile === 'function') {
      // 兼容旧/自定义 bookStore（v0.3.0 行为；大书应实现 readChapterTextFiles）
      textMap = new Map();
      for (const c of list) {
        try { textMap.set(c.index, await this.bookStore.readChapterTextFile(bookId, c.index)); } catch { textMap.set(c.index, null); }
      }
    }
    const out = [];
    for (const c of list) {
      let plain = textMap ? textMap.get(c.index) : null;
      if (plain === null || plain === undefined) plain = extractPlainText(c.content || '');
      plain = String(plain).replace(/\r\n?/g, '\n');
      out.push({ ...c, content: plain, charCount: plain.replace(/\s+/g, '').length });
    }
    return out;
  }

  /**
   * v0.3.2：发起任务前的轻量章节列表（只取 index/title/charCount，不读 536 个 txt / 不在预检解析大 JSON）。
   * 返回对象带 content 占位仅供 chapterProgress 判断空章（charCount>0 → 'x'；空章 → ''）。
   */
  async _preflightChapters(bookId) {
    let list = null;
    if (typeof this.bookStore.getChapterMetaList === 'function') {
      try { list = await this.bookStore.getChapterMetaList(bookId); } catch (err) {
        this.logger?.warn?.('读取轻量章节元数据失败（回退完整章节）', { bookId, message: err?.message });
        list = null;
      }
    }
    if (!Array.isArray(list)) {
      const full = await this._plainChapters(bookId);
      return full.map((c) => ({ index: c.index, title: c.title, charCount: Number(c.charCount) || 0, content: (Number(c.charCount) || 0) > 0 ? 'x' : '' }));
    }
    return list.map((c) => ({ index: c.index, title: c.title, charCount: Number(c.charCount) || 0, content: (Number(c.charCount) || 0) > 0 ? 'x' : '' }));
  }

  /** v0.3.0：当前任务模型是否官方 DeepSeek flash（用于费用估算；其它通道仅 tokens）。 */
  _pricingFor(taskId, override = null) {
    try {
      const r = resolveTaskModel(this.settings, taskId, override || null);
      return { ...pricingInfo({ provider: r.channel?.provider, baseUrl: r.channel?.baseUrl, model: r.model }), at: this.now().toISOString() };
    } catch {
      return { eligible: false, provider: null, model: null, pricingModel: null, at: this.now().toISOString() };
    }
  }

  // ------------------------------------------------------------------ 发起任务
  /**
   * 发起单书分析任务（异步执行，立即返回排队中的任务）。
   * @param {string} bookId
   * @param {{supplement?: string, updateGlobal?: boolean, override?: object, mode?: 'chapter'|'whole', reset?: boolean}} [opts]
   * @returns {Promise<object>} task（含 id）
   */
  async startAnalysis(bookId, { supplement, updateGlobal, override, mode, reset } = {}) {
    const meta = await this.bookStore.getMeta(bookId); // 不存在 → BOOK_NOT_FOUND
    const { map: mapOverride, reduce: reduceOverride } = this._validateOverride(override);
    const cfg = this.settings.getEffective();
    const useMode = mode === undefined || mode === null || mode === '' ? (cfg.analysis?.defaultMode === 'whole' ? 'whole' : 'chapter') : String(mode);
    if (!['chapter', 'whole'].includes(useMode)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'mode 只能是 chapter（逐章分析）或 whole（整本分析）', { status: 400, details: { field: 'mode' } });
    if (reset !== undefined && typeof reset !== 'boolean') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'reset 必须是布尔值', { status: 400, details: { field: 'reset' } });
    if (useMode === 'whole' && reset) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'reset 仅用于逐章分析（整本分析不需要清空进度）', { status: 400, details: { field: 'reset' } });
    this.llm.ensureConfigured('taste.map', mapOverride); // 未配置/能力不匹配 → 不创建任务
    this.llm.ensureConfigured('taste.reduce', reduceOverride);
    this._validateSupplement(supplement);
    this._validateUpdateGlobal(updateGlobal);
    await this.tasks.init();
    return this.lock.run(`analyze:${bookId}`, async () => {
      const active = this.tasks.activeForBook(bookId);
      if (active) {
        throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，请等待当前任务完成或稍后查看结果', { status: 409, details: { taskId: active.id, status: active.status } });
      }
      if (useMode === 'chapter' && !reset) {
        const chapters = await this._preflightChapters(bookId);
        if (chapters.length === 0) throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的章节', { status: 400 });
        const analyses = await this.bookStore.getChapterAnalyses(bookId);
        const ignoredSet = ignoredSetOf(meta);
        const pending = chapters.filter((c) => !ignoredSet.has(c.index) && c.charCount > 0 && analyses.chapters[String(c.index)]?.status !== 'done');
        if (pending.length === 0) {
          const anyDone = chapters.some((c) => !ignoredSet.has(c.index) && analyses.chapters[String(c.index)]?.status === 'done');
          throw new AppError(ErrorCodes.ANALYSIS_NOTHING_TO_DO, anyDone ? '所有章节都已分析完成。如需重新分析，请使用「重新开始」清空进度，或在「章节分析」里对单章重新分析。' : '这本书没有可分析的正文内容', { status: 409, details: { pending: 0, total: chapters.length } });
        }
      }
      if (supplement !== undefined) {
        await this.bookStore.updateMeta(bookId, { analysis: { supplement: supplement.replace(/\r\n?/g, '\n').trim() } });
      }
      const doGlobal = updateGlobal === undefined ? Boolean(cfg.analysis.updateGlobalByDefault) : updateGlobal;
      const task = await this.tasks.startTask('book_analysis', { bookId, title: meta.title, updateGlobal: doGlobal, mode: useMode }, async (ctrl) => {
        const usage = newUsage();
        const startedAt = Date.now();
        try {
          if (useMode === 'chapter') {
            return await this._runChapter(bookId, { ctrl, updateGlobal: doGlobal, signal: ctrl.signal, override: { map: mapOverride, reduce: reduceOverride }, usage, startedAt, reset: Boolean(reset) });
          }
          return await this._runWhole(bookId, { ctrl, updateGlobal: doGlobal, signal: ctrl.signal, override: { map: mapOverride, reduce: reduceOverride }, usage, startedAt });
        } catch (err) {
          if (ctrl.signal?.aborted || err?.code === ErrorCodes.TASK_CANCELLED) {
            // 用户取消：保留已完成章节检查点；不写 lastError，不把书标成 failed；恢复为分析前可用状态
            await this._markCancelled(bookId, ctrl.taskId, { usage, startedAt, mode: useMode }).catch((e) => this.logger?.warn?.('记录分析取消状态出错', { message: e?.message }));
            throw new AppError(ErrorCodes.TASK_CANCELLED, '分析已取消', { status: 499 });
          }
          await this._markFailure(bookId, ctrl.taskId, err, { usage, startedAt, mode: useMode, selective: false }).catch((e) => this.logger?.warn?.('记录分析失败状态出错', { message: e?.message }));
          throw err;
        }
      });
      return task;
    });
  }

  /**
   * 单章分析 / 重新分析（一次 1~N 个 index；只分析指定章节、不自动总评）。供单章重试与阶段 3 关键词选章复用。
   * @param {string} bookId
   * @param {number[]} indexes
   * @param {{override?: {map?:object|null, reduce?:object|null}}} [opts]
   */
  async startChapterAnalysis(bookId, indexes, { override } = {}) {
    const meta = await this.bookStore.getMeta(bookId);
    if (!Array.isArray(indexes) || indexes.length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'indexes 必须是非空数组', { status: 400, details: { field: 'indexes' } });
    if (indexes.length > 500) throw new AppError(ErrorCodes.VALIDATION_ERROR, '一次最多分析 500 章', { status: 400, details: { field: 'indexes' } });
    const chapters = await this._preflightChapters(bookId);
    const uniq = [];
    for (const raw of indexes) {
      if (!Number.isInteger(raw) || raw < 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'indexes 只能包含非负整数', { status: 400, details: { field: 'indexes' } });
      if (raw >= chapters.length || !chapters[raw]) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${raw}`, { status: 404, details: { index: raw, chapterCount: chapters.length } });
      if (!uniq.includes(raw)) uniq.push(raw);
    }
    uniq.sort((a, b) => a - b);
    const ignoredSet = ignoredSetOf(meta);
    const ignoredOnes = uniq.filter((i) => ignoredSet.has(i));
    if (ignoredOnes.length > 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, `第 ${ignoredOnes.map((i) => i + 1).join('、')} 章已标记为忽略，不能分析；请先恢复后再分析`, { status: 400, details: { field: 'indexes', indexes: ignoredOnes } });
    const emptyOnes = uniq.filter((i) => chapters[i].charCount === 0);
    if (emptyOnes.length > 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, `第 ${emptyOnes.map((i) => i + 1).join('、')} 章没有正文，无法分析`, { status: 400, details: { field: 'indexes', indexes: emptyOnes } });
    const { map: mapOverride } = this._validateOverride(override);
    this.llm.ensureConfigured('taste.map', mapOverride);
    await this.tasks.init();
    return this.lock.run(`analyze:${bookId}`, async () => {
      const active = this.tasks.activeForBook(bookId);
      if (active) {
        throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，请等待当前任务完成或稍后查看结果', { status: 409, details: { taskId: active.id, status: active.status } });
      }
      return this.tasks.startTask('chapter_analysis', { bookId, title: meta.title, mode: 'chapter', selective: true, indexes: uniq }, async (ctrl) => {
        const usage = newUsage();
        const startedAt = Date.now();
        try {
          return await this._runChapter(bookId, { ctrl, updateGlobal: false, signal: ctrl.signal, override: { map: mapOverride, reduce: null }, usage, startedAt, indexes: uniq, selective: true });
        } catch (err) {
          if (ctrl.signal?.aborted || err?.code === ErrorCodes.TASK_CANCELLED) {
            await this._markCancelled(bookId, ctrl.taskId, { usage, startedAt, mode: 'chapter', selective: true }).catch((e) => this.logger?.warn?.('记录章节分析取消状态出错', { message: e?.message }));
            throw new AppError(ErrorCodes.TASK_CANCELLED, '分析已取消', { status: 499 });
          }
          await this._markFailure(bookId, ctrl.taskId, err, { usage, startedAt, mode: 'chapter', selective: true }).catch((e) => this.logger?.warn?.('记录章节分析失败状态出错', { message: e?.message }));
          throw err;
        }
      });
    });
  }

  /**
   * 立即总评：只要有 ≥1 章已完成逐章分析即可调用；不重新分析章节。
   * @param {string} bookId
   * @param {{updateGlobal?: boolean, override?: object, supplement?: string}} [opts]
   */
  async startSummarize(bookId, { updateGlobal, override, supplement } = {}) {
    const meta = await this.bookStore.getMeta(bookId);
    const { map: mapOverride, reduce: reduceOverride } = this._validateOverride(override);
    this._validateSupplement(supplement);
    this._validateUpdateGlobal(updateGlobal);
    this.llm.ensureConfigured('taste.reduce', reduceOverride);
    const chapters = await this._preflightChapters(bookId);
    const analyses = await this.bookStore.getChapterAnalyses(bookId);
    const prog = chapterProgress(chapters, analyses, meta.analysis?.ignoredChapters || []);
    if (!prog.anyDone) {
      throw new AppError(ErrorCodes.NO_CHAPTER_ANALYSES, '还没有已完成的章节分析，无法总评：请先在「章节分析」里分析至少一章（或「开始分析」做逐章分析），再点「立即总评」', { status: 400, details: { done: 0, total: prog.total } });
    }
    await this.tasks.init();
    return this.lock.run(`analyze:${bookId}`, async () => {
      const active = this.tasks.activeForBook(bookId);
      if (active) {
        throw new AppError(ErrorCodes.ANALYSIS_IN_PROGRESS, '这本书正在分析中，请等待当前任务完成或稍后查看结果', { status: 409, details: { taskId: active.id, status: active.status } });
      }
      if (supplement !== undefined) {
        await this.bookStore.updateMeta(bookId, { analysis: { supplement: supplement.replace(/\r\n?/g, '\n').trim() } });
      }
      const cfg = this.settings.getEffective();
      const doGlobal = updateGlobal === undefined ? Boolean(cfg.analysis.updateGlobalByDefault) : updateGlobal;
      return this.tasks.startTask('book_analysis', { bookId, title: meta.title, updateGlobal: doGlobal, mode: 'summarize' }, async (ctrl) => {
        const usage = newUsage();
        const startedAt = Date.now();
        try {
          return await this._summarize(bookId, { ctrl, updateGlobal: doGlobal, signal: ctrl.signal, override: { map: mapOverride, reduce: reduceOverride }, usage, startedAt, auto: false });
        } catch (err) {
          if (ctrl.signal?.aborted || err?.code === ErrorCodes.TASK_CANCELLED) {
            await this._markCancelled(bookId, ctrl.taskId, { usage, startedAt, mode: 'summarize' }).catch((e) => this.logger?.warn?.('记录总评取消状态出错', { message: e?.message }));
            throw new AppError(ErrorCodes.TASK_CANCELLED, '分析已取消', { status: 499 });
          }
          await this._markFailure(bookId, ctrl.taskId, err, { usage, startedAt, mode: 'summarize', selective: false }).catch((e) => this.logger?.warn?.('记录总评失败状态出错', { message: e?.message }));
          throw err;
        }
      });
    });
  }

  // ------------------------------------------------------------------ 终止/取消状态
  /** 取消后的收尾：有旧档案则回到 analyzed，否则回到 pending；清空 activeTaskId；逐章模式保留检查点并标记总评过期。 */
  async _markCancelled(bookId, taskId, info = {}) {
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    let meta = null;
    try { meta = await this.bookStore.getMeta(bookId); } catch { meta = null; }
    const prev = meta?.analysis || {};
    let progress = null;
    if (info.mode === 'chapter' || info.mode === 'summarize' || prev.lastMode === 'chapter' || prev.mode === 'chapter') {
      try {
        const chapters = await this._plainChapters(bookId);
        const analyses = await this.bookStore.getChapterAnalyses(bookId);
        progress = chapterProgress(chapters, analyses, prev.ignoredChapters || []);
      } catch { progress = null; }
    }
    const chapterTouched = Boolean(progress && (progress.done > 0 || info.mode === 'chapter'));
    const stale = hasProfile && ((chapterTouched && info.mode !== 'summarize') || prev.profileStale === true);
    const nowIso = this.now().toISOString();
    const analysis = { activeTaskId: null, lastError: null };
    if (stale && !prev.profileStale) { analysis.profileStale = true; analysis.profileStaleAt = nowIso; }
    if (info.mode === 'chapter' || info.mode === 'summarize') analysis.lastMode = prev.lastMode || 'chapter';
    if (progress) analysis.progress = { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent };
    if (info.usage) {
      analysis.lastRun = {
        taskId, mode: info.mode || prev.lastMode || 'whole', selective: Boolean(info.selective), status: 'cancelled',
        startedAt: Number.isFinite(info.startedAt) ? new Date(info.startedAt).toISOString() : null,
        finishedAt: nowIso, durationMs: Number.isFinite(info.startedAt) ? Math.max(0, Date.now() - info.startedAt) : null,
        usage: usageSnapshot(info.usage),
        ...(progress ? { chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total } : {}),
      };
    }
    await this.bookStore.updateMeta(bookId, { status: hasProfile ? 'analyzed' : 'pending', analysis });
  }

  /**
   * 任务失败收尾（v0.2.1）：如实写 lastError、lastRun（mode/status:'failed'/用量/耗时/失败原因）与章节进度；
   * 不清理章节检查点、不改写旧档案（profileStale 保持之前逻辑）；旧 code 顶层的错误信息仍保留。
   * @param {string} bookId
   * @param {string} taskId
   * @param {any} err
   * @param {{usage?:object, startedAt?:number, mode?:string, selective?:boolean}} [info]
   */
  async _markFailure(bookId, taskId, err, info = {}) {
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    let meta = null;
    try { meta = await this.bookStore.getMeta(bookId); } catch { meta = null; }
    const prev = meta?.analysis || {};
    const mode = info.mode || prev.lastMode || prev.mode || 'whole';
    let progress = null;
    let doneCount = null;
    if (info.mode === 'chapter' || info.mode === 'summarize' || prev.lastMode === 'chapter' || prev.mode === 'chapter') {
      try {
        const chapters = await this._plainChapters(bookId);
        const analyses = await this.bookStore.getChapterAnalyses(bookId);
        progress = chapterProgress(chapters, analyses, prev.ignoredChapters || []);
        doneCount = progress.done;
      } catch { progress = null; }
    }
    const nowIso = this.now().toISOString();
    const code = isAppError(err) ? err.code : ErrorCodes.ANALYSIS_FAILED;
    const message = String(err?.message || err || '分析失败');
    const causeCode = err?.details?.causeCode || null;
    const finishReason = err?.details?.finishReason ?? null;
    const analysis = {
      activeTaskId: null,
      lastError: {
        code, message, at: nowIso,
        ...(info.mode ? { mode: info.mode } : {}),
        ...(causeCode ? { causeCode } : {}),
        ...(finishReason ? { finishReason } : {}),
      },
    };
    if (progress && (info.mode === 'chapter' || info.mode === 'summarize')) {
      analysis.progress = { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent };
    }
    if (info.usage) {
      analysis.lastRun = {
        taskId, mode, selective: Boolean(info.selective), status: 'failed',
        startedAt: Number.isFinite(info.startedAt) ? new Date(info.startedAt).toISOString() : null,
        finishedAt: nowIso,
        durationMs: Number.isFinite(info.startedAt) ? Math.max(0, Date.now() - info.startedAt) : null,
        usage: usageSnapshot(info.usage),
        ...(progress ? { chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total } : {}),
        ...(mode === 'summarize' && doneCount != null ? { basedOnChapters: doneCount } : {}),
        error: { code, message, ...(causeCode ? { causeCode } : {}), ...(finishReason ? { finishReason } : {}) },
      };
    }
    await this.bookStore.updateMeta(bookId, { status: hasProfile ? 'analyzed' : 'failed', analysis });
  }

  async _chatForStage(messages, { maxTokens, taskId, override, temperature, label, signal, usage }) {
    try {
      const res = await this.llm.chatJson({ messages, taskId, override: override || null, temperature, maxTokens, timeoutMs: 180000, retries: 1, signal });
      addLlmUsage(usage, res);
      return res;
    } catch (err) {
      // v0.2.1：模型已返回 usage 但内容为空/JSON 无法解析时，也把这次调用计入用量（否则失败任务的 lastRun 少计调用与 tokens）。
      const u = err?.details?.usage;
      if (u && (u.promptTokens !== undefined || u.completionTokens !== undefined)) addLlmUsage(usage, { usage: u });
      throw err;
    }
  }

  /** S1：计算并保存逐章文笔指标（仅开启时）；返回 {overall, digest}（无指标返回 {overall:null,digest:''}）。 */
  async _refreshStyleMetrics(bookId, chapters, { mode = 'chapter', analyzedIndexes = null } = {}) {
    const cfg = this.settings.getEffective();
    if (!cfg.analysis.styleMetrics) return { overall: null, digest: '' };
    let data = null;
    try { data = await this.bookStore.getStyleMetrics(bookId); } catch { data = null; }
    data = data && typeof data === 'object' && data.chapters && typeof data.chapters === 'object' ? data : { chapters: {} };
    const all = [];
    for (const ch of chapters) {
      const key = String(ch.index);
      if (!data.chapters[key] && String(ch.content || '').replace(/\s+/g, '')) data.chapters[key] = computeStyleMetrics(ch.content);
      if (data.chapters[key]) all.push(data.chapters[key]);
    }
    const use = analyzedIndexes ? analyzedIndexes.map((i) => data.chapters[String(i)]).filter(Boolean) : all;
    const overall = aggregateStyleMetrics(use);
    data.overall = overall;
    data.mode = mode;
    data.updatedAt = this.now().toISOString();
    try { await this.bookStore.saveStyleMetrics(bookId, data); } catch (err) { this.logger?.warn?.('保存文笔指标失败', { message: err?.message }); }
    return { overall, digest: styleMetricsDigest(overall) };
  }

  // ================================================================== 整本分析（原分块流程）
  async _runWhole(bookId, { ctrl, updateGlobal, signal, override = {}, usage = newUsage(), startedAt = Date.now() }) {
    const checkAborted = () => throwIfCancelled(signal);
    checkAborted();
    const cfg = this.settings.getEffective();
    const reducePricing = this._pricingFor('taste.reduce', override.reduce || null);
    usage.pricing = reducePricing.eligible ? reducePricing : this._pricingFor('taste.map', override.map || null);
    const wholeSlim = cfg.analysis.slimContext !== false;
    let lastMapModel = null;
    const retr = cfg.retrieval;
    const retries = Math.max(0, Math.min(3, Number(cfg.analysis.maxMapRetries ?? 1)));
    const maxAttempts = 1 + retries;
    const temperature = Number.isFinite(cfg.analysis.temperature) ? cfg.analysis.temperature : 0.2;
    const warnings = [];
    const nowIso = () => this.now().toISOString();

    const meta = await this.bookStore.getMeta(bookId);
    const ignoredSet = ignoredSetOf(meta);
    // 口味分析只用纯文字（导入 EPUB 的原书插图以 asset: 标记行存在，不参与分块/引文/字数）
    const allChapters = await this._plainChapters(bookId);
    const chapters = allChapters.filter((c) => !ignoredSet.has(c.index)); // S2：整本分析排除忽略章节
    if (chapters.length === 0) throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的正文内容（所有章节可能已被忽略）', { status: 400 });
    let prevProfile = null;
    try { prevProfile = await this.bookStore.getProfile(bookId); } catch { prevProfile = null; }
    const calibration = formatCalibrationFeedback(prevProfile?.feedback);
    const validator = makeQuoteValidator(chapters);
    const blocks = buildBlocks(chapters, { targetChars: retr.chunkTargetChars, maxChars: retr.chunkMaxChars, overlapChars: retr.chunkOverlapChars });
    if (blocks.length === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的正文内容', { status: 400 });
    }
    await ctrl.progress(3, 'preparing', `共 ${blocks.length} 个分块，准备分析`);
    await this.bookStore.updateMeta(bookId, { status: 'analyzing', analysis: { activeTaskId: ctrl.taskId, lastError: null, lastMode: 'whole', mode: 'whole', profileStale: false } });

    // S1 文笔硬指标（开启时；用于报告与总评参考）
    const metricsInfo = await this._refreshStyleMetrics(bookId, chapters, { mode: 'whole' });

    const existingGlobal = await this.globalTaste.injectionProfile();
    const existingProfileText = wholeSlim ? formatExistingProfileSlim(existingGlobal) : formatExistingProfile(existingGlobal);
    const wholeSupFull = String(meta.analysis?.supplement || '').trim();
    const supplement = wholeSlim ? wholeSupFull.slice(0, 300) : wholeSupFull;

    // ---------- 01 分块抽取（map） ----------
    const extractionRecords = [];
    const successes = [];
    const totals = { blocks: blocks.length, blocksOk: 0, blocksFailed: 0, blocksDegraded: 0, quotesTotal: 0, quotesKept: 0, quotesDropped: 0, entriesTotal: 0, entriesKept: 0, entriesDropped: 0, mapRetries: 0, reduceAttempts: 0 };
    let lastFatal = null;

    for (let i = 0; i < blocks.length; i++) {
      checkAborted();
      const block = blocks[i];
      const percent = 5 + Math.round((60 * i) / blocks.length);
      await ctrl.progress(percent, 'extracting', `分块抽取 ${i + 1}/${blocks.length}（${block.chapterId}）`);
      const messages = buildMapMessages({
        bookTitle: meta.title, author: meta.author, chapterId: block.chapterId, blockId: block.blockId, blockText: block.text,
        existingProfile: existingProfileText, userSupplement: supplement, calibration,
      });
      let best = null; let attempts = 0; let lastErr = null;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        attempts++;
        if (attempt > 0) { totals.mapRetries++; usage.retries++; }
        try {
          const res = await this._chatForStage(messages, { maxTokens: 8192, taskId: 'taste.map', override: override.map || null, temperature, signal, usage });
          lastMapModel = res.model || lastMapModel;
          const cleaned = sanitizeMapExtraction(res.data, { bookTitle: meta.title, chapterId: block.chapterId, blockId: block.blockId, validator });
          cleaned.model = res.model || null;
          if (compareCandidate(cleaned, best)) best = cleaned;
          if (!cleaned.degraded) break;
        } catch (err) {
          checkAborted();
          lastErr = err;
          if (isAppError(err) && FATAL_CODES.has(err.code)) { lastFatal = err; break; }
          this.logger?.warn?.('分块抽取失败/无效，准备重试或跳过', { blockId: block.blockId, attempt: attempt + 1, code: err?.code, message: err?.message });
        }
      }
      if (lastFatal) throw lastFatal;
      if (best) {
        const st = best.stats;
        totals.quotesTotal += st.quotesTotal; totals.quotesKept += st.quotesKept; totals.quotesDropped += st.quotesDropped;
        totals.entriesTotal += st.entriesTotal; totals.entriesKept += st.entriesKept; totals.entriesDropped += st.entriesDropped;
        totals.blocksOk++;
        if (best.degraded) totals.blocksDegraded++;
        const record = {
          blockId: block.blockId, chapterId: block.chapterId, chapterStart: block.chapterStart, chapterEnd: block.chapterEnd, charCount: block.charCount,
          status: best.degraded ? 'degraded' : 'ok', attempts, stats: st, droppedQuotes: best.droppedQuotes || [], extraction: best.extraction,
        };
        extractionRecords.push(record); successes.push(record);
        if (best.degraded) warnings.push(`${block.blockId}（${block.chapterId}）有 ${st.quotesDropped} 条引文未通过原文校验、${st.entriesDropped} 个条目被丢弃（已尝试 ${attempts} 次）`);
      } else {
        totals.blocksFailed++;
        const errInfo = lastErr ? { code: lastErr.code || ErrorCodes.MODEL_BAD_RESPONSE, message: String(lastErr.message || lastErr).slice(0, 300) } : { code: ErrorCodes.MODEL_BAD_RESPONSE, message: '模型未返回有效抽取结果' };
        extractionRecords.push({ blockId: block.blockId, chapterId: block.chapterId, chapterStart: block.chapterStart, chapterEnd: block.chapterEnd, charCount: block.charCount, status: 'failed', attempts, error: errInfo });
        warnings.push(`${block.blockId}（${block.chapterId}）抽取失败：${errInfo.message}`);
        this.logger?.warn?.('分块抽取最终失败，已跳过', { bookId, blockId: block.blockId, code: errInfo.code });
      }
      await this.bookStore.saveExtractions(bookId, { savedAt: nowIso(), model: lastMapModel, blocks: extractionRecords, totals: { ...totals } });
    }

    if (successes.length === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `全部分块抽取失败（${blocks.length} 块），无法生成口味档案；请检查模型服务后重试`, {
        status: 502, details: { blocks: blocks.length, failed: totals.blocksFailed, lastError: warnings[warnings.length - 1] || null },
      });
    }

    checkAborted();
    // ---------- 02 汇总（reduce） ----------
    await ctrl.progress(68, 'summarizing', '正在把分块观察汇总为单书口味报告…');
    const selected = selectEvenly(successes, MAX_REDUCE_BLOCKS);
    if (successes.length > selected.length) warnings.push(`分块较多（${successes.length} 块），汇总时均匀抽取了 ${selected.length} 块送入 02 提示词`);
    const reduceMessages = buildReduceMessages({
      bookTitle: meta.title, extractions: selected.map((s) => s.extraction), existingProfile: existingProfileText, userSupplement: supplement, metricsDigest: metricsInfo.digest, calibration,
    });
    let reduceBest = null; let reduceLastErr = null; let reduceAttempts = 0;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      reduceAttempts++;
      if (attempt > 0) { totals.reduceAttempts++; usage.retries++; }
      try {
        const res = await this._chatForStage(reduceMessages, { maxTokens: REDUCE_MAX_TOKENS, taskId: 'taste.reduce', override: override.reduce || null, temperature, signal, usage });
        const cleaned = sanitizeBookProfile(res.data, { bookTitle: meta.title, validator, userSupplement: supplement, model: res.model || null, blockCount: successes.length });
        cleaned.model = res.model || null;
        if (compareCandidate(cleaned, reduceBest)) reduceBest = cleaned;
        if (!cleaned.degraded) break;
      } catch (err) {
        checkAborted();
        reduceLastErr = err;
        if (isAppError(err) && FATAL_CODES.has(err.code)) throw err;
        this.logger?.warn?.('单书汇总失败/无效，准备重试', { bookId, attempt: attempt + 1, code: err?.code, message: err?.message });
      }
    }
    if (!reduceBest) {
      const code = reduceLastErr?.code || ErrorCodes.MODEL_BAD_RESPONSE;
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `单书汇总失败：${reduceLastErr?.message || '模型未返回有效结果'}`, { status: 502, details: { causeCode: code, attempts: reduceAttempts } });
    }
    checkAborted();

    const analyzedAt = nowIso();
    const warningsAll = [...warnings, ...(reduceBest.warnings || [])];
    const degradedFlags = {
      map: totals.blocksFailed > 0 || totals.blocksDegraded > 0 || totals.quotesDropped > 0 || totals.entriesDropped > 0,
      reduce: Boolean(reduceBest.degraded), blocksFailed: totals.blocksFailed,
      quotesDropped: totals.quotesDropped + (reduceBest.stats.quotesDropped || 0),
      entriesDropped: totals.entriesDropped + (reduceBest.stats.entriesDropped || 0),
    };
    const profile = {
      schemaVersion: 1, mode: 'whole', bookId, bookTitle: meta.title, author: meta.author || '', analyzedAt, model: reduceBest.model || null, sample: false,
      overall: reduceBest.profile.overall, style: reduceBest.profile.style, structure: reduceBest.profile.structure, content: reduceBest.profile.content,
      avoids: reduceBest.profile.avoids, plot_type_profiles: reduceBest.profile.plot_type_profiles,
      styleScores: reduceBest.profile.styleScores || [], povStyles: reduceBest.profile.povStyles || [],
      ...(metricsInfo.overall ? { styleMetrics: metricsInfo.overall } : {}),
      user_supplement_applied: Boolean(reduceBest.profile.user_supplement_applied), userSupplement: supplement,
      stats: {
        mode: 'whole', totalChapters: chapters.length,
        blocks: totals.blocks, blocksOk: totals.blocksOk, blocksFailed: totals.blocksFailed, blocksDegraded: totals.blocksDegraded,
        quotesTotal: totals.quotesTotal, quotesKept: totals.quotesKept, quotesDropped: totals.quotesDropped,
        entriesTotal: totals.entriesTotal, entriesKept: totals.entriesKept, entriesDropped: totals.entriesDropped,
        mapRetries: totals.mapRetries, reduceAttempts: totals.reduceAttempts + 1,
        reduceQuotesDropped: reduceBest.stats.quotesDropped || 0, reduceEntriesDropped: reduceBest.stats.entriesDropped || 0, reduceQuotesKept: reduceBest.stats.quotesKept || 0,
        examples: 0, embedded: 0,
      },
      feedback: Array.isArray(prevProfile?.feedback) ? prevProfile.feedback : [],
      degraded: degradedFlags, warnings: warningsAll, promptSources: PROMPT_SOURCES,
    };

    return this._finalizeProfile({
      bookId, meta, chapters, profile, validator, ctrl, updateGlobal, signal, override, usage, startedAt, cfg,
      warningsAll, degradedFlags, personaTask: 'taste.reduce', promptOverride: override.reduce || null,
      runInfo: { mode: 'whole', chaptersDone: null, chaptersFailed: null, chaptersTotal: chapters.length, basedOnChapters: null },
    });
  }

  // ================================================================== 逐章分析（全量续跑 / 单章批量）
  /**
   * v0.3.0 逐章/分批分析主流程：
   * - 机械拆章文件为正文来源；通用分批发送（batch.maxChapters/maxChars，默认 4 章/9000 字）；
   * - 固定 JSON 输出 + 本地按 index 回填；缺章/章结果非法只对缺失章单独重试；整批 JSON/空内容/网络/5xx 重试 1 次；content_filter 不盲目重试；
   * - lenientQuoteDegrade 开：引文校验失败本地降级、不因此重试；关：旧行为（降级章按 maxMapRetries 重试）；
   * - 每本书独立会话：固定前缀指纹 + 短滚动摘要；slimContext 控制精简上下文；
   * - 预算相关失败：以更大 maxTokens + 关闭思考兜底一次。
   */
  async _runChapterV3(bookId, { ctrl, updateGlobal, signal, override = {}, usage = newUsage(), startedAt = Date.now(), indexes = null, selective = false, reset = false }) {
    const checkAborted = () => throwIfCancelled(signal);
    checkAborted();
    const cfg = this.settings.getEffective();
    const an = cfg.analysis;
    const lenientQuoteDegrade = an.lenientQuoteDegrade !== false;
    const slimContext = an.slimContext !== false;
    const configuredRetries = Math.max(0, Math.min(3, Number(an.maxMapRetries ?? 1)));
    // lenient 开：请求级仅重试 1 次；关：沿用旧 maxMapRetries。
    const retryLimit = lenientQuoteDegrade ? 1 : configuredRetries;
    const temperature = Number.isFinite(an.temperature) ? an.temperature : 0.2;
    const nowIso = () => this.now().toISOString();
    const warnings = [];
    if (!usage.pricing) usage.pricing = this._pricingFor('taste.map', override.map || null);

    const meta = await this.bookStore.getMeta(bookId);
    const ignoredSet = ignoredSetOf(meta);
    const chapters = await this._plainChapters(bookId);
    if (chapters.length === 0) throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的章节', { status: 400 });
    let prevProfile = null;
    try { prevProfile = await this.bookStore.getProfile(bookId); } catch { prevProfile = null; }
    const calibration = formatCalibrationFeedback(prevProfile?.feedback);
    const byIndex = new Map(chapters.map((c) => [c.index, c]));
    const analyses = await this.bookStore.getChapterAnalyses(bookId);
    if (reset) { analyses.chapters = {}; analyses.updatedAt = nowIso(); await this.bookStore.saveChapterAnalyses(bookId, analyses); }
    const explicitIndexes = selective && Array.isArray(indexes) ? [...new Set(indexes)].sort((a, b) => a - b) : null;
    if (explicitIndexes) {
      for (const i of explicitIndexes) delete analyses.chapters[String(i)];
      analyses.updatedAt = nowIso();
      await this.bookStore.saveChapterAnalyses(bookId, analyses);
    }
    const targetIndexes = explicitIndexes
      ? explicitIndexes.filter((i) => !ignoredSet.has(i))
      : chapters.filter((c) => !ignoredSet.has(c.index) && c.charCount > 0 && analyses.chapters[String(c.index)]?.status !== 'done').map((c) => c.index);
    const units = buildChapterUnits(chapters, { batch: an.batch, onlyIndexes: targetIndexes });
    if (units.length === 0) {
      const p = chapterProgress(chapters, analyses, ignoredSet);
      throw new AppError(p.anyDone ? ErrorCodes.ANALYSIS_NOTHING_TO_DO : ErrorCodes.ANALYSIS_FAILED, p.anyDone ? '所有章节都已分析完成，无需继续分析' : '这本书没有可分析的正文内容（或全部章节已被忽略）', { status: p.anyDone ? 409 : 400 });
    }
    const doneBefore = Object.values(analyses.chapters).filter((r) => r && r.status === 'done' && !ignoredSet.has(r.index)).length;
    const pendingChapters = units.reduce((n, u) => n + u.chapters.length, 0);
    const totalForProgress = doneBefore + pendingChapters;
    let finishedForProgress = doneBefore;

    await ctrl.progress(3, 'preparing', `${explicitIndexes ? `准备重分析 ${pendingChapters} 章` : `共 ${totalForProgress} 章，本次分析 ${pendingChapters} 章`}（${units.length} 个批次，并发 ${Math.max(1, Math.min(4, Number(an.concurrency) || 3))}）`);
    await this.bookStore.updateMeta(bookId, { status: 'analyzing', analysis: { activeTaskId: ctrl.taskId, lastError: null, lastMode: 'chapter', mode: 'chapter' } });

    const existingGlobal = await this.globalTaste.injectionProfile();
    const existingProfileForPrompt = slimContext ? formatExistingProfileSlim(existingGlobal) : formatExistingProfile(existingGlobal);
    const supplementRaw = String(meta.analysis?.supplement || '').trim();
    const supplementForPrompt = slimContext ? supplementRaw.slice(0, 300) : supplementRaw;
    const clicheWords = Array.isArray(an.clicheWords) ? an.clicheWords : undefined;

    // 每本书独立会话：固定前缀指纹只由 system 固定内容 + 提示词版本 + slim 开关决定；rollingSummary 放在前缀之后。
    const fixedSystem = buildChapterSystemPrompt({ bookTitle: meta.title, author: meta.author || '', tags: meta.tags || [], existingProfile: existingProfileForPrompt, userSupplement: supplementForPrompt, slimContext });
    const prefixFingerprint = computePrefixFingerprint(fixedSystem, { promptVersion: CHAPTER_PROMPT_VERSION, slimContext });
    let session = null;
    try { session = await this.bookStore.getAnalysisSession(bookId); } catch { session = null; }
    const prepared = prepareSession({ existing: session, bookId, prefixFingerprint, promptVersion: CHAPTER_PROMPT_VERSION, prefixChars: fixedSystem.length, slimContext, reset, now: nowIso() });
    session = prepared.session;
    try { await this.bookStore.saveAnalysisSession(bookId, session); } catch (err) { this.logger?.warn?.('保存分析会话失败', { message: err?.message }); }
    let latestSession = { ...session };
    let sessionChain = Promise.resolve();
    let batchesDone = 0;
    const recordSession = (successfulResults) => {
      sessionChain = sessionChain.catch(() => {}).then(async () => {
        const p = chapterProgress(chapters, analyses, ignoredSet);
        latestSession = {
          ...latestSession,
          rollingSummary: buildRollingSummary({ chapterResults: successfulResults, previous: latestSession.rollingSummary, progress: p, totalChapters: chapters.length }),
          batchesCount: (Number(latestSession.batchesCount) || 0) + 1,
          updatedAt: nowIso(),
        };
        latestSession.revision = Number(latestSession.revision) || 0;
        try { await this.bookStore.saveAnalysisSession(bookId, latestSession); } catch { /* 会话写失败不阻塞分析 */ }
      });
      return sessionChain;
    };

    let persistChain = Promise.resolve();
    const persist = () => {
      analyses.updatedAt = nowIso();
      persistChain = persistChain.catch(() => {}).then(() => this.bookStore.saveChapterAnalyses(bookId, analyses));
      return persistChain;
    };
    let metricsChain = Promise.resolve();
    let styleData = null;
    if (an.styleMetrics) {
      try { styleData = await this.bookStore.getStyleMetrics(bookId); } catch { styleData = null; }
      if (!styleData || typeof styleData !== 'object' || !styleData.chapters || typeof styleData.chapters !== 'object') styleData = { chapters: {} };
    }
    const persistMetrics = () => {
      if (!styleData) return Promise.resolve();
      styleData.updatedAt = nowIso();
      metricsChain = metricsChain.catch(() => {}).then(() => this.bookStore.saveStyleMetrics(bookId, styleData));
      return metricsChain;
    };

    // 可重试判定：JSON/空内容/缺章/网络/超时/429/5xx；content_filter 与鉴权/参数错误不重试。
    const isContentFilterError = (err) => String(err?.details?.finishReason || '') === 'content_filter' || /content_filter/i.test(String(err?.message || ''));
    const isRetryableStageError = (err) => {
      if (!isAppError(err)) return true;
      return [ErrorCodes.MODEL_BAD_RESPONSE, ErrorCodes.MODEL_RATE_LIMITED, ErrorCodes.MODEL_TIMEOUT, ErrorCodes.MODEL_NETWORK_ERROR, ErrorCodes.MODEL_UPSTREAM_ERROR].includes(err.code);
    };
    const chunkForPrompt = (chs) => chs.map((ch) => ({ index: ch.index, label: chapterRef(ch.index, ch.title), title: ch.title, text: ch.content }));
    const batchMessages = (chs, rolling, digest) => buildChapterAnalysisMessages({
      bookTitle: meta.title, author: meta.author || '', tags: meta.tags || [], chapters: chunkForPrompt(chs),
      existingProfile: existingProfileForPrompt, userSupplement: supplementForPrompt, metricsDigest: digest, rollingSummary: rolling, slimContext, calibration,
    });
    const parseCandidate = (raw, ch) => {
      try {
        const validator = makeChapterValidator(ch.content);
        const cleaned = sanitizeChapterAnalysisResult(raw, { validator, chapterIndex: ch.index, chapterTitle: ch.title });
        const meaningful = cleaned.result.quotes.length + cleaned.result.plotPoints.length + cleaned.result.characters.length + cleaned.result.style.length + cleaned.result.structure.length;
        if (meaningful === 0) return { cand: null, err: new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '逐章分析结果缺少有效字段', { status: 502 }) };
        return { cand: { result: cleaned.result, stats: cleaned.stats, degraded: cleaned.degraded || cleaned.result.quotes.length === 0 }, err: null };
      } catch (err) {
        return { cand: null, err };
      }
    };
    const extractRawFor = (list, ch, single) => {
      const matches = list.filter((e) => e && Number(e.index) === ch.index);
      if (matches.length === 1) return matches[0];
      if (matches.length > 1) return null; // 同一 index 重复：按非法/缺章处理
      if (single && list.length === 1 && list[0] && typeof list[0] === 'object' && (list[0].index === undefined || Number(list[0].index) === ch.index)) return list[0];
      return null;
    };

    const concurrency = Math.max(1, Math.min(4, Number.isInteger(Number(an.concurrency)) ? Number(an.concurrency) : 3));
    let cursor = 0;
    let fatalError = null;
    let lastFailure = null;
    let completedThisRun = 0;
    let failedThisRun = 0;
    const runWorker = async () => {
      for (;;) {
        checkAborted();
        if (fatalError) return;
        const ui = cursor++;
        if (ui >= units.length) return;
        const unit = units[ui];
        checkAborted();
        const unitChapters = unit.indexes.map((i) => byIndex.get(i)).filter(Boolean);
        if (unitChapters.length === 0) continue;
        if (styleData) {
          for (const ch of unitChapters) if (!styleData.chapters[String(ch.index)] && ch.charCount > 0) styleData.chapters[String(ch.index)] = computeStyleMetrics(ch.content);
          await persistMetrics();
        }
        const batchDigest = styleData ? styleMetricsDigest(aggregateStyleMetrics(unitChapters.map((c) => styleData.chapters[String(c.index)]).filter(Boolean))) : '';
        const messages = batchMessages(unitChapters, latestSession.rollingSummary || '', batchDigest);
        const best = new Map();
        const perAttempts = new Map(unitChapters.map((ch) => [ch.index, 0]));
        const lastErr = new Map();
        let unitModel = null;

        const callOnce = async ({ chs, msgs, useFallback, single }) => {
          for (const ch of chs) perAttempts.set(ch.index, (perAttempts.get(ch.index) || 0) + 1);
          const maxTokens = useFallback ? 32768 : 8192;
          let ov = override.map || null;
          if (useFallback) ov = { ...(ov || {}), thinking: 'off' };
          const res = await this._chatForStage(msgs, { maxTokens, taskId: 'taste.map', override: ov, temperature, signal, usage });
          unitModel = res.model || unitModel;
          const list = Array.isArray(res.data?.chapters) ? res.data.chapters : (Array.isArray(res.data) ? res.data : null);
          if (!list) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '逐章分析结果缺少 chapters 数组', { status: 502 });
          for (const ch of chs) {
            const raw = extractRawFor(list, ch, single);
            if (!raw) continue;
            const parsed = parseCandidate(raw, ch);
            if (parsed.err) {
              if (isAppError(parsed.err) && FATAL_CODES.has(parsed.err.code)) throw parsed.err;
              lastErr.set(ch.index, parsed.err);
              continue;
            }
            const prev = best.get(ch.index);
            if (!prev || compareCandidate(parsed.cand, prev)) best.set(ch.index, parsed.cand);
          }
          return list;
        };

        // 1) 整批发送：JSON 解析失败/空内容/网络/5xx 等只重试 1 次（lenient 开）；content_filter 不重试。预算类错误用更大预算+关闭思考兜底。
        let batchErr = null;
        let batchBudgetFallback = false;
        let batchCalls = 0;
        for (let a = 0; a <= retryLimit; a++) {
          if (a > 0) usage.retries++;
          batchCalls++;
          try {
            await callOnce({ chs: unitChapters, msgs: messages, useFallback: batchBudgetFallback, single: unitChapters.length === 1 });
            batchErr = null;
            break;
          } catch (err) {
            checkAborted();
            batchErr = err;
            if (isAppError(err) && CHAPTER_FATAL_CODES.has(err.code)) throw err;
            if (isContentFilterError(err)) break; // 不盲目重试 content_filter
            if (!isRetryableStageError(err) || a >= retryLimit) break;
            if (isBudgetRelatedError(err)) batchBudgetFallback = true;
            this.logger?.warn?.('逐章批次请求失败，准备重试', { bookId, indexes: unit.indexes, attempt: a + 1, code: err?.code, finishReason: err?.details?.finishReason ?? null, budgetFallback: batchBudgetFallback });
          }
        }
        if (batchErr) {
          for (const ch of unitChapters) if (!lastErr.has(ch.index)) lastErr.set(ch.index, batchErr);
          if (unitChapters.every((ch) => perAttempts.get(ch.index) === 0)) for (const ch of unitChapters) perAttempts.set(ch.index, Math.max(1, batchCalls));
        }

        // 2) 只对缺失/非法章（以及 lenient 关闭时的引文降级章）单独重试；不整批重发。
        //    整批请求连一次有效 chapters 数组都没拿到时（batchErr 仍在、best 为空），不再逐章扩大重试，直接记失败。
        const canRetryMissing = !(batchErr && best.size === 0);
        for (const ch of unitChapters) {
          checkAborted();
          let cand = best.get(ch.index) || null;
          const needRetryNow = () => !cand || (!lenientQuoteDegrade && cand.degraded);
          let extraTries = 0;
          while (canRetryMissing && needRetryNow() && extraTries < retryLimit) {
            extraTries++;
            usage.retries++;
            checkAborted();
            const prevErr = lastErr.get(ch.index) || batchErr || null;
            if (prevErr && isContentFilterError(prevErr)) break;
            const useFallback = Boolean(prevErr && isBudgetRelatedError(prevErr));
            try {
              await callOnce({ chs: [ch], msgs: batchMessages([ch], latestSession.rollingSummary || '', batchDigest), useFallback, single: true });
            } catch (err) {
              checkAborted();
              if (isAppError(err) && CHAPTER_FATAL_CODES.has(err.code)) throw err;
              lastErr.set(ch.index, err);
              if (isContentFilterError(err)) break;
            }
            cand = best.get(ch.index) || null;
          }
        }

        // 3) 按章回填（其余成功章照常落盘；仍失败的章记 failed/degraded）
        const ts = nowIso();
        const successfulResults = [];
        for (const ch of unitChapters) {
          const cand = best.get(ch.index) || null;
          const batchWith = unit.indexes.filter((i) => i !== ch.index);
          const attempts = Math.max(1, Number(perAttempts.get(ch.index)) || 0);
          if (cand) {
            const rec = {
              index: ch.index, title: ch.title, status: 'done', analyzedAt: ts, model: unitModel || null,
              ...(batchWith.length ? { batchWith } : {}), result: cand.result, degraded: Boolean(cand.degraded), stats: cand.stats, attempts,
            };
            if (clicheWords) rec.cliche = scanClicheWords(ch.content, clicheWords);
            analyses.chapters[String(ch.index)] = rec;
            completedThisRun++;
            successfulResults.push({ index: ch.index, title: ch.title, summary: cand.result.summary });
            if (cand.degraded) warnings.push(`第 ${ch.index + 1} 章（${ch.title || '未命名'}）分析降级：${cand.stats.quotesDropped} 条引文未通过逐字校验` + (cand.result.quotes.length === 0 ? '，未保留有效引文' : ''));
          } else {
            const e = lastErr.get(ch.index) || batchErr || null;
            const errInfo = e
              ? { code: e.code || ErrorCodes.MODEL_BAD_RESPONSE, message: String(e.message || e).slice(0, 300), ...(e.details?.finishReason ? { finishReason: e.details.finishReason } : {}) }
              : { code: ErrorCodes.MODEL_BAD_RESPONSE, message: '模型未返回该章的有效分析结果' };
            analyses.chapters[String(ch.index)] = { index: ch.index, title: ch.title, status: 'failed', analyzedAt: ts, model: unitModel || null, attempts, error: { ...errInfo, at: ts } };
            failedThisRun++;
            warnings.push(`第 ${ch.index + 1} 章（${ch.title || '未命名'}）分析失败：${errInfo.message}`);
            lastFailure = errInfo;
          }
          finishedForProgress++;
          const pct = 5 + Math.round((64 * finishedForProgress) / Math.max(1, totalForProgress));
          await ctrl.progress(pct, 'extracting', `逐章分析：已完成 ${finishedForProgress}/${totalForProgress} 章（第 ${ch.index + 1} 章${cand ? (cand.degraded ? ' · 降级' : '') : ' · 失败'}）`);
        }
        await persist();
        await recordSession(successfulResults);
        batchesDone++;
      }
    };

    const settled = await Promise.allSettled(Array.from({ length: Math.min(concurrency, units.length) }, () => runWorker()));
    await persistChain.catch(() => {});
    await metricsChain.catch(() => {});
    await sessionChain.catch(() => {});
    const rejected = settled.find((r) => r.status === 'rejected');
    if (rejected) throw rejected.reason;
    if (fatalError) throw fatalError;
    checkAborted();

    const progress = chapterProgress(chapters, analyses, ignoredSet);
    if (progress.done === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `逐章分析未完成任何章节（失败 ${progress.failed} 章）：${lastFailure?.message || '模型未返回有效结果'}`, {
        status: 502, details: { failed: progress.failed, total: progress.total, lastError: lastFailure },
      });
    }
    if (!selective && !explicitIndexes && progress.allDone) {
      return this._summarize(bookId, {
        ctrl, updateGlobal, signal, override, usage, startedAt, analyses, chapters, auto: true, warnings,
        analyzedThisRun: completedThisRun, failedThisRun,
      });
    }
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    const ts = nowIso();
    const latest = await this.bookStore.getMeta(bookId);
    const prevStale = Boolean(latest.analysis?.profileStale);
    const stale = hasProfile;
    const lastRun = {
      taskId: ctrl.taskId, mode: 'chapter', selective: Boolean(selective), autoSummarized: false, status: progress.allDone ? 'completed' : 'partial',
      startedAt: new Date(startedAt).toISOString(), finishedAt: ts, durationMs: Math.max(0, Date.now() - startedAt), usage: usageSnapshot(usage),
      chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total, basedOnChapters: null,
    };
    await this.bookStore.updateMeta(bookId, {
      status: hasProfile ? 'analyzed' : 'pending',
      analysis: {
        activeTaskId: null, lastError: null, lastMode: 'chapter', mode: 'chapter',
        profileStale: stale, profileStaleAt: stale ? (prevStale ? latest.analysis?.profileStaleAt || ts : ts) : null,
        lastRun,
        progress: { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent },
      },
    });
    return {
      bookId, mode: 'chapter', selective: Boolean(selective), analyzedAt: ts, analyzed: completedThisRun, failedThisRun,
      chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total, incomplete: !progress.allDone,
      profile: null, profileStale: stale, warnings: warnings.slice(0, 100), usage: usageSnapshot(usage), durationMs: lastRun.durationMs,
      batches: units.length, batchMerged: units.filter((u) => u.indexes.length > 1).length,
      session: { prefixFingerprint: latestSession.prefixFingerprint, rollingSummary: latestSession.rollingSummary, batchesCount: latestSession.batchesCount, revision: latestSession.revision },
    };
  }

  async _runChapter(bookId, opts = {}) {
    return this._runChapterV3(bookId, opts);
  }

  /** v0.2.x 旧版逐章实现（保留供参考/对照；v0.3.0 起实际入口为 _runChapterV3）。 */
  async _runChapterLegacy(bookId, { ctrl, updateGlobal, signal, override = {}, usage = newUsage(), startedAt = Date.now(), indexes = null, selective = false, reset = false }) {
    const checkAborted = () => throwIfCancelled(signal);
    checkAborted();
    const cfg = this.settings.getEffective();
    const an = cfg.analysis;
    const retries = Math.max(0, Math.min(3, Number(an.maxMapRetries ?? 1)));
    const maxAttempts = 1 + retries;
    const temperature = Number.isFinite(an.temperature) ? an.temperature : 0.2;
    const nowIso = () => this.now().toISOString();
    const warnings = [];

    const meta = await this.bookStore.getMeta(bookId);
    const chapters = await this._plainChapters(bookId);
    if (chapters.length === 0) throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的章节', { status: 400 });
    const byIndex = new Map(chapters.map((c) => [c.index, c]));
    const analyses = await this.bookStore.getChapterAnalyses(bookId);
    if (reset) { analyses.chapters = {}; analyses.updatedAt = nowIso(); await this.bookStore.saveChapterAnalyses(bookId, analyses); }
    // 选中章节（单章 / 批量重分析）：先清空其旧记录，重跑失败/取消时不会留下过期结果
    const explicitIndexes = selective && Array.isArray(indexes) ? [...new Set(indexes)].sort((a, b) => a - b) : null;
    if (explicitIndexes) {
      for (const i of explicitIndexes) delete analyses.chapters[String(i)];
      analyses.updatedAt = nowIso();
      await this.bookStore.saveChapterAnalyses(bookId, analyses);
    }
    const targetIndexes = explicitIndexes || chapters.filter((c) => c.charCount > 0 && analyses.chapters[String(c.index)]?.status !== 'done').map((c) => c.index);
    const units = buildChapterUnits(chapters, { shortMerge: an.shortMerge, onlyIndexes: targetIndexes });
    if (units.length === 0) {
      const p = chapterProgress(chapters, analyses);
      throw new AppError(p.anyDone ? ErrorCodes.ANALYSIS_NOTHING_TO_DO : ErrorCodes.ANALYSIS_FAILED, p.anyDone ? '所有章节都已分析完成，无需继续分析' : '这本书没有可分析的正文内容', { status: p.anyDone ? 409 : 400 });
    }
    const doneBefore = Object.values(analyses.chapters).filter((r) => r && r.status === 'done').length;
    const pendingChapters = units.reduce((n, u) => n + u.chapters.length, 0);
    const totalForProgress = doneBefore + pendingChapters;
    let finishedForProgress = doneBefore;

    await ctrl.progress(3, 'preparing', `${explicitIndexes ? `准备重分析 ${pendingChapters} 章` : `共 ${totalForProgress} 章，本次分析 ${pendingChapters} 章`}（${units.length} 个批次，并发 ${Math.max(1, Math.min(4, Number(an.concurrency) || 3))}）`);
    await this.bookStore.updateMeta(bookId, { status: 'analyzing', analysis: { activeTaskId: ctrl.taskId, lastError: null, lastMode: 'chapter', mode: 'chapter' } });

    const existingGlobal = await this.globalTaste.injectionProfile();
    const existingProfileText = formatExistingProfile(existingGlobal);
    const supplement = String(meta.analysis?.supplement || '').trim();
    const clicheWords = Array.isArray(an.clicheWords) ? an.clicheWords : undefined;

    // 串行写盘队列（并发 worker 共享同一个 analyses 对象）
    let persistChain = Promise.resolve();
    const persist = () => {
      analyses.updatedAt = nowIso();
      persistChain = persistChain.catch(() => {}).then(() => this.bookStore.saveChapterAnalyses(bookId, analyses));
      return persistChain;
    };
    let metricsChain = Promise.resolve();
    let styleData = null;
    if (an.styleMetrics) {
      try { styleData = await this.bookStore.getStyleMetrics(bookId); } catch { styleData = null; }
      if (!styleData || typeof styleData !== 'object' || !styleData.chapters || typeof styleData.chapters !== 'object') styleData = { chapters: {} };
    }
    const persistMetrics = () => {
      if (!styleData) return Promise.resolve();
      styleData.updatedAt = nowIso();
      metricsChain = metricsChain.catch(() => {}).then(() => this.bookStore.saveStyleMetrics(bookId, styleData));
      return metricsChain;
    };

    const concurrency = Math.max(1, Math.min(4, Number.isInteger(Number(an.concurrency)) ? Number(an.concurrency) : 3));
    let cursor = 0;
    let fatalError = null;
    let lastFailure = null;
    let completedThisRun = 0;
    let failedThisRun = 0;
    const runWorker = async () => {
      for (;;) {
        checkAborted();
        if (fatalError) return;
        const ui = cursor++;
        if (ui >= units.length) return;
        const unit = units[ui];
        checkAborted();
        const unitChapters = unit.indexes.map((i) => byIndex.get(i)).filter(Boolean);
        if (unitChapters.length === 0) continue;
        // S1：先算出本批章节的硬指标并落盘（不参与模型调用失败判定）
        if (styleData) {
          for (const ch of unitChapters) if (!styleData.chapters[String(ch.index)] && ch.charCount > 0) styleData.chapters[String(ch.index)] = computeStyleMetrics(ch.content);
          await persistMetrics();
        }
        const messages = buildChapterAnalysisMessages({
          bookTitle: meta.title, author: meta.author,
          chapters: unitChapters.map((ch) => ({ index: ch.index, label: chapterRef(ch.index, ch.title), title: ch.title, text: ch.content })),
          existingProfile: existingProfileText, userSupplement: supplement,
        });
        const best = new Map();
        let lastErr = null; let unitModel = null; let attempts = 0;
        for (let attempt = 0; attempt < maxAttempts; attempt++) {
          attempts++;
          checkAborted();
          if (attempt > 0) usage.retries++;
          try {
            const res = await this._chatForStage(messages, { maxTokens: 8192, taskId: 'taste.map', override: override.map || null, temperature, signal, usage });
            unitModel = res.model || unitModel;
            const list = Array.isArray(res.data?.chapters) ? res.data.chapters : (Array.isArray(res.data) ? res.data : null);
            if (!list) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '逐章分析结果缺少 chapters 数组', { status: 502 });
            for (const ch of unitChapters) {
              let raw = list.find((e) => e && Number(e.index) === ch.index);
              if (!raw && list.length === 1 && unitChapters.length === 1) raw = list[0];
              if (!raw) continue;
              try {
                const validator = makeChapterValidator(ch.content);
                const cleaned = sanitizeChapterAnalysisResult(raw, { validator, chapterIndex: ch.index, chapterTitle: ch.title });
                const meaningful = cleaned.result.quotes.length + cleaned.result.plotPoints.length + cleaned.result.characters.length + cleaned.result.style.length + cleaned.result.structure.length;
                if (meaningful === 0) continue;
                const cand = { result: cleaned.result, stats: cleaned.stats, degraded: cleaned.degraded || cleaned.result.quotes.length === 0 };
                const prev = best.get(ch.index);
                if (!prev || compareCandidate(cand, prev)) best.set(ch.index, cand);
              } catch (err) {
                if (isAppError(err) && FATAL_CODES.has(err.code)) throw err;
                lastErr = err;
              }
            }
            if (unitChapters.every((ch) => best.get(ch.index) && !best.get(ch.index).degraded)) break;
          } catch (err) {
            checkAborted();
            lastErr = err;
            if (isAppError(err) && CHAPTER_FATAL_CODES.has(err.code)) throw err;
            this.logger?.warn?.('逐章分析失败/降级，准备重试', { bookId, indexes: unit.indexes, attempt: attempt + 1, code: err?.code, message: err?.message });
          }
        }
        // 回填结果（按 index 归位）
        const ts = nowIso();
        for (const ch of unitChapters) {
          const cand = best.get(ch.index);
          const batchWith = unit.indexes.filter((i) => i !== ch.index);
          if (cand) {
            const rec = {
              index: ch.index, title: ch.title, status: 'done', analyzedAt: ts, model: cand.result ? (unitModel || null) : null,
              ...(batchWith.length ? { batchWith } : {}),
              result: cand.result, degraded: Boolean(cand.degraded), stats: cand.stats, attempts,
            };
            if (clicheWords) rec.cliche = scanClicheWords(ch.content, clicheWords);
            analyses.chapters[String(ch.index)] = rec;
            completedThisRun++;
            if (cand.degraded) warnings.push(`第 ${ch.index + 1} 章（${ch.title || '未命名'}）分析降级：${cand.stats.quotesDropped} 条引文未通过逐字校验` + (cand.result.quotes.length === 0 ? '，未保留有效引文' : ''));
          } else {
            const errInfo = lastErr
              ? { code: lastErr.code || ErrorCodes.MODEL_BAD_RESPONSE, message: String(lastErr.message || lastErr).slice(0, 300) }
              : { code: ErrorCodes.MODEL_BAD_RESPONSE, message: '模型未返回该章的有效分析结果' };
            analyses.chapters[String(ch.index)] = { index: ch.index, title: ch.title, status: 'failed', analyzedAt: ts, model: unitModel || null, attempts, error: { ...errInfo, at: ts } };
            failedThisRun++;
            warnings.push(`第 ${ch.index + 1} 章（${ch.title || '未命名'}）分析失败：${errInfo.message}`);
            lastFailure = errInfo;
          }
          finishedForProgress++;
          const percent = 5 + Math.round((64 * finishedForProgress) / Math.max(1, totalForProgress));
          await ctrl.progress(percent, 'extracting', `逐章分析：已完成 ${finishedForProgress}/${totalForProgress} 章（第 ${ch.index + 1} 章${cand ? (cand.degraded ? ' · 降级' : '') : ' · 失败'}）`);
        }
        await persist();
      }
    };

    const settled = await Promise.allSettled(Array.from({ length: Math.min(concurrency, units.length) }, () => runWorker()));
    await persistChain.catch(() => {});
    await metricsChain.catch(() => {});
    const rejected = settled.find((r) => r.status === 'rejected');
    if (rejected) throw rejected.reason;
    if (fatalError) throw fatalError;
    checkAborted();

    const progress = chapterProgress(chapters, analyses);
    if (progress.done === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `逐章分析未完成任何章节（失败 ${progress.failed} 章）：${lastFailure?.message || '模型未返回有效结果'}`, {
        status: 502, details: { failed: progress.failed, total: progress.total, lastError: lastFailure },
      });
    }

    // 全部章节完成（全量模式，非指定章节）→ 自动总评一次；只有部分完成不自动总评
    if (!selective && !explicitIndexes && progress.allDone) {
      return this._summarize(bookId, {
        ctrl, updateGlobal, signal, override, usage, startedAt, analyses, chapters, auto: true, warnings,
        analyzedThisRun: completedThisRun, failedThisRun,
      });
    }

    // 校验点收尾：保留进度，不写总评；已有档案时标记总评过期
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    const ts = nowIso();
    const latest = await this.bookStore.getMeta(bookId);
    const prevStale = Boolean(latest.analysis?.profileStale);
    const stale = hasProfile; // 章节记录发生变化 → 已有总评过期（交由用户点「立即总评」）
    const lastRun = {
      taskId: ctrl.taskId, mode: 'chapter', selective: Boolean(selective), autoSummarized: false, status: progress.allDone ? 'completed' : 'partial',
      startedAt: new Date(startedAt).toISOString(), finishedAt: ts, durationMs: Math.max(0, Date.now() - startedAt), usage: usageSnapshot(usage),
      chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total, basedOnChapters: null,
    };
    await this.bookStore.updateMeta(bookId, {
      status: hasProfile ? 'analyzed' : 'pending',
      analysis: {
        activeTaskId: null, lastError: null, lastMode: 'chapter', mode: 'chapter',
        profileStale: stale, profileStaleAt: stale ? (prevStale ? latest.analysis?.profileStaleAt || ts : ts) : null,
        lastRun,
        progress: { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent },
      },
    });
    return {
      bookId, mode: 'chapter', selective: Boolean(selective), analyzedAt: ts, analyzed: completedThisRun, failedThisRun,
      chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total, incomplete: !progress.allDone,
      profile: null, profileStale: stale, warnings: warnings.slice(0, 100), usage: usageSnapshot(usage), durationMs: lastRun.durationMs,
      batches: units.length, batchMerged: units.filter((u) => u.indexes.length > 1).length,
    };
  }

  // ================================================================== 逐章总评（立即总评 / 全量完成后自动）
  async _summarize(bookId, { ctrl, updateGlobal, signal, override = {}, usage = newUsage(), startedAt = Date.now(), analyses = null, chapters = null, auto = false, warnings = [], analyzedThisRun = 0, failedThisRun = 0 }) {
    const checkAborted = () => throwIfCancelled(signal);
    checkAborted();
    const cfg = this.settings.getEffective();
    const an = cfg.analysis;
    const slimContext = an.slimContext !== false;
    // v0.3.0：总评费用按 taste.reduce 的通道/模型判定（官方 DeepSeek flash 才估算）。
    usage.pricing = this._pricingFor('taste.reduce', override.reduce || null);
    const retries = Math.max(0, Math.min(3, Number(an.maxMapRetries ?? 1)));
    // v0.2.1：逐章总评至少保留 1 次“预算/关闭思考”兜底尝试（即使 maxMapRetries=0），避免思考型模型耗尽 max_tokens 后直接失败。
    const maxAttempts = Math.max(2, 1 + retries);
    const temperature = Number.isFinite(an.temperature) ? an.temperature : 0.2;
    const nowIso = () => this.now().toISOString();

    const meta = await this.bookStore.getMeta(bookId);
    const ignoredSet = ignoredSetOf(meta);
    const allChapters = chapters || await this._plainChapters(bookId);
    const totalActiveChapters = allChapters.filter((c) => !ignoredSet.has(c.index)).length;
    const data = analyses || await this.bookStore.getChapterAnalyses(bookId);
    let prevProfile = null;
    try { prevProfile = await this.bookStore.getProfile(bookId); } catch { prevProfile = null; }
    const calibration = formatCalibrationFeedback(prevProfile?.feedback);
    const doneList = allChapters.map((c) => data.chapters[String(c.index)]).filter((r) => r && r.status === 'done' && r.result && !ignoredSet.has(r.index)).sort((a, b) => a.index - b.index);
    if (doneList.length === 0) {
      throw new AppError(ErrorCodes.NO_CHAPTER_ANALYSES, '还没有已完成的章节分析，无法总评：请先分析至少一章（被忽略的章节不参与总评）', { status: 400 });
    }
    const progress = chapterProgress(allChapters, data, ignoredSet);
    const validator = makeQuoteValidator(allChapters);
    const warningsAll = [...warnings];

    await ctrl.progress(68, 'summarizing', `正在把 ${doneList.length} 章的逐章分析汇总为单书口味报告…`);
    // S1 文笔指标（开启时补齐并汇总已分析章节；不参与模型调用判定）
    let metricsInfo = { overall: null, digest: '' };
    if (an.styleMetrics) {
      try { metricsInfo = await this._refreshStyleMetrics(bookId, allChapters, { mode: 'chapter', analyzedIndexes: doneList.map((r) => r.index) }); } catch (err) { this.logger?.warn?.('汇总文笔指标失败', { message: err?.message }); }
    }
    checkAborted();

    const existingGlobal = await this.globalTaste.injectionProfile();
    const existingProfileText = slimContext ? formatExistingProfileSlim(existingGlobal) : formatExistingProfile(existingGlobal);
    const supplementFull = String(meta.analysis?.supplement || '').trim();
    const supplement = slimContext ? supplementFull.slice(0, 300) : supplementFull;
    let session = null;
    try { session = await this.bookStore.getAnalysisSession(bookId); } catch { session = null; }
    const rollingSummary = session?.rollingSummary || '';
    // v0.2.1：按章节记录体量自适应抽样（最多 60 章 / JSON ≤80,000 字符），避免一次性把超大记录塞给 reduce。
    const reducePayload = buildReduceChapterPayload(doneList, { maxChapters: MAX_REDUCE_CHAPTERS, maxChars: MAX_REDUCE_RECORD_CHARS });
    const selected = reducePayload.selected;
    if (doneList.length > selected.length) {
      warningsAll.push(reducePayload.cappedByBudget
        ? `已分析章节较多（${doneList.length} 章，章节记录体量较大），总评按字符预算（≤${MAX_REDUCE_RECORD_CHARS} 字符）均匀抽取了 ${selected.length} 章送入 reduce 提示词`
        : `已分析章节较多（${doneList.length} 章），总评时均匀抽取了 ${selected.length} 章送入 reduce 提示词`);
    }
    const chapterResults = reducePayload.chapterResults;
    const reduceMessages = buildChapterReduceMessages({
      bookTitle: meta.title, chapterResults, basedOn: doneList.length, totalChapters: totalActiveChapters,
      existingProfile: existingProfileText, userSupplement: supplement, metricsDigest: metricsInfo.digest, rollingSummary, calibration,
    });
    let reduceBest = null; let reduceLastErr = null; let reduceAttempts = 0; let reduceBudgetFallbackUsed = false;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      reduceAttempts++;
      if (attempt > 0) usage.retries++;
      checkAborted();
      // 首次：按任务思考强度 + 32k 输出预算（DeepSeek flash high 的 reasoning 计入 max_tokens，8k 会被全部耗尽）。
      // 若上一次失败与预算/截断/空内容/JSON 解析相关：重试关闭思考（thinking:'off'）+ 64k 预算，保证能输出完整 JSON。
      const budgetRelated = attempt > 0 && isBudgetRelatedError(reduceLastErr);
      const attemptMaxTokens = attempt === 0 ? REDUCE_MAX_TOKENS : REDUCE_RETRY_MAX_TOKENS;
      let attemptOverride = override.reduce || null;
      if (budgetRelated) {
        attemptOverride = { ...(attemptOverride || {}), thinking: 'off' };
        reduceBudgetFallbackUsed = true;
      }
      try {
        const res = await this._chatForStage(reduceMessages, { maxTokens: attemptMaxTokens, taskId: 'taste.reduce', override: attemptOverride, temperature, signal, usage });
        const cleaned = sanitizeBookProfile(res.data, { bookTitle: meta.title, validator, userSupplement: supplement, model: res.model || null, blockCount: doneList.length });
        cleaned.model = res.model || null;
        if (compareCandidate(cleaned, reduceBest)) reduceBest = cleaned;
        if (!cleaned.degraded) break;
      } catch (err) {
        checkAborted();
        reduceLastErr = err;
        if (isAppError(err) && FATAL_CODES.has(err.code)) throw err;
        this.logger?.warn?.('逐章总评失败/无效，准备重试', {
          bookId, attempt: attempt + 1, code: err?.code, message: err?.message,
          finishReason: err?.details?.finishReason ?? null, maxTokens: attemptMaxTokens, thinkingOffFallback: budgetRelated,
        });
      }
    }
    if (!reduceBest) {
      const code = reduceLastErr?.code || ErrorCodes.MODEL_BAD_RESPONSE;
      const lastDetails = reduceLastErr?.details || {};
      const causeDetails = {};
      // 保留可排查细节（finishReason、是否截断、前 200 字/尾部、长度、usage）到 errors.details；模型原文预览已由 LLMAdapter 脱敏。
      for (const k of ['finishReason', 'truncated', 'contentLength', 'preview', 'tail', 'usage']) {
        if (lastDetails[k] !== undefined) causeDetails[k] = lastDetails[k];
      }
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `逐章总评失败：${reduceLastErr?.message || '模型未返回有效结果'}`, {
        status: 502,
        details: {
          causeCode: code, attempts: reduceAttempts, basedOn: doneList.length,
          reduceMaxTokens: reduceBudgetFallbackUsed ? REDUCE_RETRY_MAX_TOKENS : REDUCE_MAX_TOKENS,
          budgetFallbackUsed: reduceBudgetFallbackUsed, ...causeDetails,
        },
      });
    }
    checkAborted();

    // 立即总评复用同一本书的会话：只更新短滚动摘要/时间（不保存完整多轮历史）。
    try {
      if (session) {
        const sumText = `已基于 ${doneList.length} 章完成总评：${String(reduceBest.profile.overall || '').replace(/\s+/g, ' ').trim().slice(0, 160)}`;
        await this.bookStore.saveAnalysisSession(bookId, { ...session, rollingSummary: sumText.slice(0, 320), updatedAt: nowIso() });
      }
    } catch { /* 会话写失败不影响总评 */ }

    const analyzedAt = nowIso();
    warningsAll.push(...(reduceBest.warnings || []));
    const chapterQuotesKept = doneList.reduce((n, r) => n + (r.stats?.quotesKept || 0), 0);
    const chapterQuotesDropped = doneList.reduce((n, r) => n + (r.stats?.quotesDropped || 0), 0);
    const degradedChapters = doneList.filter((r) => r.degraded).length;
    const degradedFlags = {
      map: progress.failed > 0 || degradedChapters > 0,
      reduce: Boolean(reduceBest.degraded),
      blocksFailed: progress.failed,
      chaptersFailed: progress.failed, chaptersDegraded: degradedChapters,
      quotesDropped: chapterQuotesDropped + (reduceBest.stats.quotesDropped || 0),
      entriesDropped: reduceBest.stats.entriesDropped || 0,
    };
    const profile = {
      schemaVersion: 1, mode: 'chapter', bookId, bookTitle: meta.title, author: meta.author || '', analyzedAt, model: reduceBest.model || null, sample: false,
      overall: reduceBest.profile.overall, style: reduceBest.profile.style, structure: reduceBest.profile.structure, content: reduceBest.profile.content,
      avoids: reduceBest.profile.avoids, plot_type_profiles: reduceBest.profile.plot_type_profiles,
      styleScores: reduceBest.profile.styleScores || [], povStyles: reduceBest.profile.povStyles || [],
      ...(metricsInfo.overall ? { styleMetrics: metricsInfo.overall } : {}),
      user_supplement_applied: Boolean(reduceBest.profile.user_supplement_applied), userSupplement: supplement,
      stats: {
        mode: 'chapter', basedOnChapters: doneList.length, totalChapters: totalActiveChapters, ignoredChapters: ignoredSet.size, reduceSampledChapters: selected.length,
        reduceInputChars: reducePayload.inputChars, reduceBudgetFallbackUsed,
        chaptersFailed: progress.failed, chaptersDegraded: degradedChapters, chapterQuotesKept, chapterQuotesDropped,
        quotesTotal: reduceBest.stats.quotesTotal || 0, quotesKept: reduceBest.stats.quotesKept || 0, quotesDropped: reduceBest.stats.quotesDropped || 0,
        entriesTotal: reduceBest.stats.entriesTotal || 0, entriesKept: reduceBest.stats.entriesKept || 0, entriesDropped: reduceBest.stats.entriesDropped || 0,
        reduceAttempts, reduceQuotesDropped: reduceBest.stats.quotesDropped || 0, reduceEntriesDropped: reduceBest.stats.entriesDropped || 0, reduceQuotesKept: reduceBest.stats.quotesKept || 0,
        mapRetries: usage.retries, examples: 0, embedded: 0,
      },
      feedback: Array.isArray(prevProfile?.feedback) ? prevProfile.feedback : [],
      degraded: degradedFlags, warnings: warningsAll,
      promptSources: { ...PROMPT_SOURCES, chapter: 'builtin:chapter-analysis-v2', chapterReduce: 'builtin:chapter-reduce-v2' },
    };

    return this._finalizeProfile({
      bookId, meta, chapters: allChapters, profile, validator, ctrl, updateGlobal, signal, override, usage, startedAt, cfg,
      warningsAll, degradedFlags, personaTask: 'taste.reduce', promptOverride: override.reduce || null,
      runInfo: { mode: 'chapter', auto, chaptersDone: progress.done, chaptersFailed: progress.failed, chaptersTotal: progress.total, basedOnChapters: doneList.length, analyzedThisRun, failedThisRun },
      analysesData: data, progress,
    });
  }

  // ================================================================== 收尾（口吻包装 / 保存 / 例句 / 向量 / 全局 / meta）
  async _finalizeProfile({ bookId, meta, chapters, profile, validator, ctrl, updateGlobal, signal, override, usage, startedAt, cfg, warningsAll, degradedFlags, personaTask, promptOverride, runInfo, analysesData = null, progress = null }) {
    const checkAborted = () => throwIfCancelled(signal);
    const nowIso = () => this.now().toISOString();
    const analyzedAt = profile.analyzedAt;

    // ---------- 报告口吻包装（personaReport 开关；只包装说明性文字 overall，结构化数据保持不变） ----------
    checkAborted();
    if (this.personaService) {
      try {
        const wrapped = await this.personaService.wrap({ switchKey: 'report', content: profile.overall, maxTokens: 600, taskLabel: '口味分析报告', signal, override: override.reduce || null });
        checkAborted();
        if (wrapped.applied) {
          profile.overallOriginal = profile.overall;
          profile.overall = String(wrapped.content).replace(/\s+/g, ' ').trim().slice(0, 300) || profile.overall;
        }
        profile.personaReport = {
          applied: Boolean(wrapped.applied), personaId: wrapped.personaId || null, personaName: wrapped.personaName || null,
          ...(wrapped.fallbackToDefault ? { fallbackToDefault: true } : {}), ...(wrapped.error ? { error: wrapped.error } : {}),
        };
      } catch (err) {
        this.logger?.warn?.('报告口吻包装异常，保持原文', { message: err?.message });
        profile.personaReport = { applied: false, error: { code: err?.code || 'PERSONA_FAILED', message: String(err?.message || err) } };
      }
    }

    // ---------- 保存档案与报告 ----------
    checkAborted();
    await ctrl.progress(80, 'saving', '保存口味档案与可读报告…');
    const metaForReport = { ...meta, chapterCount: chapters.length, charCount: chapters.reduce((n, c) => n + (c.charCount || 0), 0) };
    // v0.4.0 S3：覆盖旧档案前自动快照（保留最近 10 版；快照失败不阻塞分析）
    if (this.profileVersions) {
      try {
        const prev = await this.bookStore.getProfile(bookId);
        if (prev && prev.overall) {
          const reason = runInfo.mode === 'whole' ? '整本重新分析前' : (runInfo.auto ? '自动总评前' : '总评前');
          await this.profileVersions.snapshot(bookId, { reason, profile: prev, meta });
        }
      } catch (err) { this.logger?.warn?.('备份旧档案版本失败', { bookId, message: err?.message }); }
    }
    await this.bookStore.saveProfile(bookId, profile);
    await this.bookStore.saveReport(bookId, buildReportMarkdown(profile, metaForReport));
    // 提前写入 lastAnalyzedAt：这样自动更新全局画像时能把本书计入 03 的输入（任务仍在运行，activeTaskId 保持）
    const earlyAnalysis = {
      lastAnalyzedAt: analyzedAt, model: profile.model, overall: profile.overall, activeTaskId: ctrl.taskId, lastError: null, globalUpdate: 'pending',
      mode: profile.mode, lastMode: profile.mode, profileStale: false, profileStaleAt: null,
      basedOnChapters: profile.stats?.basedOnChapters ?? null, totalChapters: chapters.length,
    };
    if (progress) earlyAnalysis.progress = { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent };
    await this.bookStore.updateMeta(bookId, { status: 'analyzed', analysis: earlyAnalysis });

    // ---------- 例句库 + 可选 embedding ----------
    checkAborted();
    await ctrl.progress(84, 'examples', '更新例句库…');
    const ignoredForExamples = ignoredSetOf(meta);
    const doneRecsForExamples = analysesData ? Object.values(analysesData.chapters).filter((r) => r && r.status === 'done' && r.result && !ignoredForExamples.has(r.index)) : [];
    let docs = extractExamplesFromProfile(profile, meta, { limit: 150, chapterAnalyses: doneRecsForExamples });
    if (ignoredForExamples.size > 0) {
      // S2：例句抽取不取忽略章节（profile 引文 source 形如「第 N 章」）
      docs = docs.filter((d) => {
        const m = /第\s*(\d+)\s*章/.exec(String(d.source || ''));
        return !m || !ignoredForExamples.has(Number(m[1]) - 1);
      });
    }
    const savedExamples = await this.examplesStore.replaceForBook(bookId, docs, { sample: false });
    let embeddedCount = 0;
    let embeddingInfo = { attempted: false, model: null, dimensions: 0, error: null, skipped: null };
    const wantEmbed = cfg.embedding.provider !== 'local' && cfg.retrieval.mode !== 'local' && this.embedding.isConfigured();
    if (savedExamples.length === 0) {
      embeddingInfo.skipped = 'no_examples';
    } else if (!wantEmbed) {
      embeddingInfo.skipped = cfg.embedding.provider === 'local' ? 'provider_local' : (cfg.retrieval.mode === 'local' ? 'mode_local' : 'not_configured');
    } else {
      embeddingInfo.attempted = true;
      await ctrl.progress(87, 'embedding', `为 ${savedExamples.length} 条例句生成向量…`);
      try {
        throwIfCancelled(signal);
        const emb = await this.embedding.embed(savedExamples.map((e) => e.text), { timeoutMs: 60000, retries: 1, signal });
        throwIfCancelled(signal);
        usage.embeddingCalls += Number(emb.batches) || 1;
        usage.embeddingTokens += Number(emb.usage?.promptTokens) || 0;
        embeddedCount = await this.examplesStore.attachVectors(savedExamples.map((e, i) => ({ id: e.id, vector: emb.vectors[i], embeddingModel: emb.model })));
        embeddingInfo.model = emb.model;
        embeddingInfo.dimensions = emb.dimensions;
      } catch (err) {
        checkAborted();
        embeddingInfo.error = { code: err?.code || 'EMBEDDING_FAILED', message: String(err?.message || err) };
        warningsAll.push(`例句向量生成失败（已保留例句，可稍后调用 POST /api/v1/taste/embed 重建）：${err?.message || err}`);
        this.logger?.warn?.('例句向量生成失败', { bookId, code: err?.code, message: err?.message });
      }
    }
    const manifest = {
      bookId, embeddingModel: embeddingInfo.model, dimensions: embeddingInfo.dimensions, count: embeddedCount,
      exampleIds: savedExamples.map((e) => e.id), attempted: embeddingInfo.attempted, skipped: embeddingInfo.skipped, error: embeddingInfo.error, updatedAt: nowIso(),
    };
    await this.bookStore.saveVectorsManifest(bookId, manifest);

    // ---------- 03 更新全局画像（可选；失败不影响本书分析） ----------
    let globalResult = { status: 'skipped' };
    if (updateGlobal) {
      await ctrl.progress(90, 'updating_global', '更新「我的口味」全局画像…');
      try {
        const g = await this.globalTaste.update({
          signal,
          onProgress: (p) => {
            const pct = 90 + Math.round(((Number(p?.percent) || 0) / 100) * 8);
            ctrl.progress(pct, 'updating_global', p?.message || '正在更新「我的口味」…').catch(() => {});
          },
        });
        globalResult = { status: 'updated', updatedAt: g.updatedAt, summary: g.summary, books: g.sourceBookIds?.length || 0 };
      } catch (err) {
        checkAborted();
        globalResult = { status: 'failed', error: { code: err?.code || 'GLOBAL_UPDATE_FAILED', message: String(err?.message || err) } };
        warningsAll.push(`「我的口味」全局画像更新失败（不影响本书分析）：${err?.message || err}。可在分析更多书后执行「重新归纳」。`);
        this.logger?.warn?.('全局口味画像自动更新失败', { bookId, code: err?.code, message: err?.message });
      }
    }

    // ---------- 收尾：写入最终 warnings / 统计 / meta ----------
    checkAborted();
    profile.warnings = warningsAll;
    profile.degraded.embeddingFailed = Boolean(embeddingInfo.error);
    profile.stats.examples = savedExamples.length;
    profile.stats.embedded = embeddedCount;
    profile.globalUpdate = globalResult;
    await this.bookStore.saveProfile(bookId, profile);
    await this.bookStore.saveReport(bookId, buildReportMarkdown(profile, metaForReport));

    const overallDegraded = Boolean(degradedFlags.map || degradedFlags.reduce || embeddingInfo.error);
    const finishedAt = nowIso();
    const lastRun = {
      taskId: ctrl.taskId, mode: runInfo.mode, selective: false, autoSummarized: Boolean(runInfo.auto), status: 'completed',
      startedAt: new Date(startedAt).toISOString(), finishedAt, durationMs: Math.max(0, Date.now() - startedAt), usage: usageSnapshot(usage),
      chaptersDone: runInfo.chaptersDone, chaptersFailed: runInfo.chaptersFailed, chaptersTotal: runInfo.chaptersTotal, basedOnChapters: runInfo.basedOnChapters,
      examples: savedExamples.length, embedded: embeddedCount,
    };
    const finalAnalysis = {
      lastAnalyzedAt: analyzedAt, model: profile.model, overall: profile.overall, activeTaskId: null, lastError: null,
      degraded: overallDegraded, globalUpdate: globalResult.status,
      mode: runInfo.mode, lastMode: runInfo.mode, profileStale: false, profileStaleAt: null, lastRun,
      basedOnChapters: profile.stats?.basedOnChapters ?? null, totalChapters: chapters.length,
    };
    if (progress) finalAnalysis.progress = { done: progress.done, failed: progress.failed, pending: progress.pending, total: progress.total, need: progress.need, percent: progress.percent };
    await this.bookStore.updateMeta(bookId, { status: 'analyzed', analysis: finalAnalysis });
    await ctrl.progress(99, 'finalizing', '分析完成，正在收尾…');

    return {
      bookId, analyzedAt, mode: runInfo.mode, autoSummarized: Boolean(runInfo.auto),
      analyzed: runInfo.analyzedThisRun ?? 0, failedThisRun: runInfo.failedThisRun ?? 0,
      profile: summarizeProfile(profile), stats: profile.stats, warnings: warningsAll, degraded: overallDegraded,
      basedOnChapters: profile.stats?.basedOnChapters ?? null, totalChapters: chapters.length,
      examples: { count: savedExamples.length, embedded: embeddedCount, embeddingModel: embeddingInfo.model, embeddingError: embeddingInfo.error, skipped: embeddingInfo.skipped },
      global: globalResult, usage: usageSnapshot(usage), durationMs: lastRun.durationMs,
    };
  }
}
