import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { throwIfCancelled } from '../core/tasks.js';
import { buildBlocks } from './chunker.js';
import { extractPlainText } from '../creation/contentMarkdown.js';
import { buildMapMessages, buildReduceMessages, PROMPT_SOURCES, formatExistingProfile } from './prompts.js';
import { makeQuoteValidator, sanitizeMapExtraction, sanitizeBookProfile } from './validate.js';
import { buildReportMarkdown } from './report.js';
import { extractExamplesFromProfile } from './exampleExtract.js';

/** 汇总阶段最多送入 02 的分块数（更多时均匀抽样，控制 token）。 */
export const MAX_REDUCE_BLOCKS = 24;
/** 判定为“继续也无意义”的致命错误码（直接终止整个分析任务）。 */
const FATAL_CODES = new Set([ErrorCodes.MODEL_NOT_CONFIGURED, ErrorCodes.MODEL_AUTH_FAILED, ErrorCodes.MODEL_RATE_LIMITED]);

function selectEvenly(list, max) {
  if (list.length <= max) return list;
  if (max <= 1) return [list[0]];
  const out = [];
  for (let i = 0; i < max; i++) out.push(list[Math.round((i * (list.length - 1)) / (max - 1))]);
  return out;
}

function compareCandidate(a, b) {
  // a 比 b 好：有效引文更多 → 保留条目更多 → 降级更少
  if (!b) return true;
  if (a.stats.quotesKept !== b.stats.quotesKept) return a.stats.quotesKept > b.stats.quotesKept;
  if (a.stats.entriesKept !== b.stats.entriesKept) return a.stats.entriesKept > b.stats.entriesKept;
  return !a.degraded && b.degraded;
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
  };
}

/**
 * 单书口味分析管线（01 分块抽取 → 02 汇总 → profile.json / report.md / 例句库 → 03 更新全局画像）。
 *
 * 任务类型 'book_analysis'，meta: { bookId, title, updateGlobal }。
 * 引文校验失败会按 analysis.maxMapRetries 重试分块（或汇总）；仍失败则丢弃该引文/条目并标注 degraded。
 * 任一分块因上游错误失败不终止整本书；全部分块失败才失败。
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
  constructor({ bookStore, tasks, settings, llm, embedding, examplesStore, globalTaste, personaService = null, lock, logger, now = () => new Date() }) {
    this.bookStore = bookStore;
    this.tasks = tasks;
    this.settings = settings;
    this.llm = llm;
    this.embedding = embedding;
    this.examplesStore = examplesStore;
    this.globalTaste = globalTaste;
    this.personaService = personaService;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
  }

  /**
   * 发起单书分析任务（异步执行，立即返回排队中的任务）。
   * @param {string} bookId
   * @param {{supplement?: string, updateGlobal?: boolean}} [opts]
   * @returns {Promise<object>} task（含 id）
   */
  async startAnalysis(bookId, { supplement, updateGlobal, override } = {}) {
    const meta = await this.bookStore.getMeta(bookId); // 不存在 → BOOK_NOT_FOUND
    if (override !== undefined && override !== null) {
      if (typeof override !== 'object' || Array.isArray(override)) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, 'override 必须是对象（可含 map / reduce 两个本次临时覆盖）', { status: 400, details: { field: 'override' } });
      }
      for (const key of Object.keys(override)) {
        if (!['map', 'reduce'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `override 不支持字段：${key}（仅支持 map / reduce）`, { status: 400, details: { field: `override.${key}` } });
      }
    }
    const mapOverride = override?.map || null;
    const reduceOverride = override?.reduce || null;
    this.llm.ensureConfigured('taste.map', mapOverride); // 未配置/能力不匹配 → 不创建任务
    this.llm.ensureConfigured('taste.reduce', reduceOverride);
    if (supplement !== undefined) {
      if (typeof supplement !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'supplement 必须是字符串', { status: 400, details: { field: 'supplement' } });
      if (supplement.trim().length > 4000) throw new AppError(ErrorCodes.VALIDATION_ERROR, '补充说明不能超过 4000 字', { status: 400, details: { field: 'supplement', max: 4000 } });
    }
    if (updateGlobal !== undefined && typeof updateGlobal !== 'boolean') {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'updateGlobal 必须是布尔值', { status: 400, details: { field: 'updateGlobal' } });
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
      const task = await this.tasks.startTask('book_analysis', { bookId, title: meta.title, updateGlobal: doGlobal }, async (ctrl) => {
        try {
          return await this._run(bookId, { ctrl, updateGlobal: doGlobal, signal: ctrl.signal, override: { map: mapOverride, reduce: reduceOverride } });
        } catch (err) {
          if (ctrl.signal?.aborted || err?.code === ErrorCodes.TASK_CANCELLED) {
            // 用户取消：不写 lastError，不把书标成 failed；恢复为分析前可用状态
            await this._markCancelled(bookId, ctrl.taskId).catch((e) => this.logger?.warn?.('记录分析取消状态出错', { message: e?.message }));
            throw new AppError(ErrorCodes.TASK_CANCELLED, '分析已取消', { status: 499 });
          }
          await this._markFailure(bookId, ctrl.taskId, err).catch((e) => this.logger?.warn?.('记录分析失败状态出错', { message: e?.message }));
          throw err;
        }
      });
      return task;
    });
  }

  /** 取消后的收尾：有旧档案则回到 analyzed，否则回到 pending；清空 activeTaskId，不保留错误。 */
  async _markCancelled(bookId, taskId) {
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    await this.bookStore.updateMeta(bookId, {
      status: hasProfile ? 'analyzed' : 'pending',
      analysis: { activeTaskId: null, lastError: null },
    });
  }

  async _markFailure(bookId, taskId, err) {
    let hasProfile = false;
    try { hasProfile = Boolean(await this.bookStore.getProfile(bookId)); } catch { hasProfile = false; }
    const code = isAppError(err) ? err.code : ErrorCodes.ANALYSIS_FAILED;
    const message = String(err?.message || err || '分析失败');
    await this.bookStore.updateMeta(bookId, {
      status: hasProfile ? 'analyzed' : 'failed',
      analysis: { activeTaskId: null, lastError: { code, message, at: this.now().toISOString() } },
    });
  }

  async _chatForStage(messages, { maxTokens, taskId, override, temperature, label, signal }) {
    return this.llm.chatJson({ messages, taskId, override: override || null, temperature, maxTokens, timeoutMs: 180000, retries: 1, signal });
  }

  async _run(bookId, { ctrl, updateGlobal, signal, override = {} }) {
    const checkAborted = () => throwIfCancelled(signal);
    checkAborted();
    const cfg = this.settings.getEffective();
    let lastMapModel = null;
    const retr = cfg.retrieval;
    const retries = Math.max(0, Math.min(3, Number(cfg.analysis.maxMapRetries ?? 1)));
    const maxAttempts = 1 + retries;
    const temperature = Number.isFinite(cfg.analysis.temperature) ? cfg.analysis.temperature : 0.2;
    const warnings = [];
    const nowIso = () => this.now().toISOString();

    const meta = await this.bookStore.getMeta(bookId);
    // 口味分析只用纯文字（导入 EPUB 的原书插图以 asset: 标记行存在，不参与分块/引文/字数）
    const chapters = (await this.bookStore.getChapters(bookId)).map((c) => {
      const plain = extractPlainText(c.content || '');
      return { ...c, content: plain, charCount: plain.replace(/\s+/g, '').length };
    });
    const validator = makeQuoteValidator(chapters);
    const blocks = buildBlocks(chapters, { targetChars: retr.chunkTargetChars, maxChars: retr.chunkMaxChars, overlapChars: retr.chunkOverlapChars });
    if (blocks.length === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, '这本书没有可分析的正文内容', { status: 400 });
    }
    await ctrl.progress(3, 'preparing', `共 ${blocks.length} 个分块，准备分析`);
    await this.bookStore.updateMeta(bookId, { status: 'analyzing', analysis: { activeTaskId: ctrl.taskId, lastError: null } });

    const existingGlobal = await this.globalTaste.injectionProfile();
    const existingProfileText = formatExistingProfile(existingGlobal);
    const supplement = String(meta.analysis?.supplement || '').trim();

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
        bookTitle: meta.title,
        author: meta.author,
        chapterId: block.chapterId,
        blockId: block.blockId,
        blockText: block.text,
        existingProfile: existingProfileText,
        userSupplement: supplement,
      });
      let best = null;
      let attempts = 0;
      let lastErr = null;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        attempts++;
        if (attempt > 0) totals.mapRetries++;
        try {
          const res = await this._chatForStage(messages, { maxTokens: 8192, taskId: 'taste.map', override: override.map || null, temperature, signal });
          lastMapModel = res.model || lastMapModel;
          const cleaned = sanitizeMapExtraction(res.data, { bookTitle: meta.title, chapterId: block.chapterId, blockId: block.blockId, validator });
          cleaned.model = res.model || null;
          if (compareCandidate(cleaned, best)) best = cleaned;
          if (!cleaned.degraded) break; // 全部引文通过校验，无需重试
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
        totals.quotesTotal += st.quotesTotal;
        totals.quotesKept += st.quotesKept;
        totals.quotesDropped += st.quotesDropped;
        totals.entriesTotal += st.entriesTotal;
        totals.entriesKept += st.entriesKept;
        totals.entriesDropped += st.entriesDropped;
        totals.blocksOk++;
        if (best.degraded) totals.blocksDegraded++;
        const record = {
          blockId: block.blockId,
          chapterId: block.chapterId,
          chapterStart: block.chapterStart,
          chapterEnd: block.chapterEnd,
          charCount: block.charCount,
          status: best.degraded ? 'degraded' : 'ok',
          attempts,
          stats: st,
          droppedQuotes: best.droppedQuotes || [],
          extraction: best.extraction,
        };
        extractionRecords.push(record);
        successes.push(record);
        if (best.degraded) {
          warnings.push(`${block.blockId}（${block.chapterId}）有 ${st.quotesDropped} 条引文未通过原文校验、${st.entriesDropped} 个条目被丢弃（已尝试 ${attempts} 次）`);
        }
      } else {
        totals.blocksFailed++;
        const errInfo = lastErr ? { code: lastErr.code || ErrorCodes.MODEL_BAD_RESPONSE, message: String(lastErr.message || lastErr).slice(0, 300) } : { code: ErrorCodes.MODEL_BAD_RESPONSE, message: '模型未返回有效抽取结果' };
        extractionRecords.push({
          blockId: block.blockId,
          chapterId: block.chapterId,
          chapterStart: block.chapterStart,
          chapterEnd: block.chapterEnd,
          charCount: block.charCount,
          status: 'failed',
          attempts,
          error: errInfo,
        });
        warnings.push(`${block.blockId}（${block.chapterId}）抽取失败：${errInfo.message}`);
        this.logger?.warn?.('分块抽取最终失败，已跳过', { bookId, blockId: block.blockId, code: errInfo.code });
      }
      await this.bookStore.saveExtractions(bookId, { savedAt: nowIso(), model: lastMapModel, blocks: extractionRecords, totals: { ...totals } });
    }

    if (successes.length === 0) {
      throw new AppError(ErrorCodes.ANALYSIS_FAILED, `全部分块抽取失败（${blocks.length} 块），无法生成口味档案；请检查模型服务后重试`, {
        status: 502,
        details: { blocks: blocks.length, failed: totals.blocksFailed, lastError: warnings[warnings.length - 1] || null },
      });
    }

    checkAborted();
    // ---------- 02 汇总（reduce） ----------
    await ctrl.progress(68, 'summarizing', '正在把分块观察汇总为单书口味报告…');
    const selected = selectEvenly(successes, MAX_REDUCE_BLOCKS);
    if (successes.length > selected.length) {
      warnings.push(`分块较多（${successes.length} 块），汇总时均匀抽取了 ${selected.length} 块送入 02 提示词`);
    }
    const reduceMessages = buildReduceMessages({
      bookTitle: meta.title,
      extractions: selected.map((s) => s.extraction),
      existingProfile: existingProfileText,
      userSupplement: supplement,
    });
    let reduceBest = null;
    let reduceLastErr = null;
    let reduceAttempts = 0;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      reduceAttempts++;
      if (attempt > 0) totals.reduceAttempts++;
      try {
        const res = await this._chatForStage(reduceMessages, { maxTokens: 8192, taskId: 'taste.reduce', override: override.reduce || null, temperature, signal });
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
      reduce: Boolean(reduceBest.degraded),
      blocksFailed: totals.blocksFailed,
      quotesDropped: totals.quotesDropped + (reduceBest.stats.quotesDropped || 0),
      entriesDropped: totals.entriesDropped + (reduceBest.stats.entriesDropped || 0),
    };
    const profile = {
      schemaVersion: 1,
      bookId,
      bookTitle: meta.title,
      author: meta.author || '',
      analyzedAt,
      model: reduceBest.model || null,
      sample: false,
      overall: reduceBest.profile.overall,
      style: reduceBest.profile.style,
      structure: reduceBest.profile.structure,
      content: reduceBest.profile.content,
      avoids: reduceBest.profile.avoids,
      plot_type_profiles: reduceBest.profile.plot_type_profiles,
      user_supplement_applied: Boolean(reduceBest.profile.user_supplement_applied),
      userSupplement: supplement,
      stats: {
        blocks: totals.blocks,
        blocksOk: totals.blocksOk,
        blocksFailed: totals.blocksFailed,
        blocksDegraded: totals.blocksDegraded,
        quotesTotal: totals.quotesTotal,
        quotesKept: totals.quotesKept,
        quotesDropped: totals.quotesDropped,
        entriesTotal: totals.entriesTotal,
        entriesKept: totals.entriesKept,
        entriesDropped: totals.entriesDropped,
        mapRetries: totals.mapRetries,
        reduceAttempts: totals.reduceAttempts + 1,
        reduceQuotesDropped: reduceBest.stats.quotesDropped || 0,
        reduceEntriesDropped: reduceBest.stats.entriesDropped || 0,
        reduceQuotesKept: reduceBest.stats.quotesKept || 0,
        examples: 0,
        embedded: 0,
      },
      degraded: degradedFlags,
      warnings: warningsAll,
      promptSources: PROMPT_SOURCES,
    };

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
    await this.bookStore.saveProfile(bookId, profile);
    await this.bookStore.saveReport(bookId, buildReportMarkdown(profile, metaForReport));
    // 提前写入 lastAnalyzedAt：这样自动更新全局画像时能把本书计入 03 的输入（任务仍在运行，activeTaskId 保持）
    await this.bookStore.updateMeta(bookId, {
      status: 'analyzed',
      analysis: { lastAnalyzedAt: analyzedAt, model: profile.model, overall: profile.overall, activeTaskId: ctrl.taskId, lastError: null, globalUpdate: 'pending' },
    });

    // ---------- 例句库 + 可选 embedding ----------
    checkAborted();
    await ctrl.progress(84, 'examples', '更新例句库…');
    const docs = extractExamplesFromProfile(profile, meta, { limit: 150 });
    const savedExamples = await this.examplesStore.replaceForBook(bookId, docs, { sample: false });
    let embeddedCount = 0;
    let embeddingInfo = { attempted: false, model: null, dimensions: 0, error: null, skipped: null };
    const wantEmbed = cfg.embedding.provider !== 'local' && retr.mode !== 'local' && this.embedding.isConfigured();
    if (savedExamples.length === 0) {
      embeddingInfo.skipped = 'no_examples';
    } else if (!wantEmbed) {
      embeddingInfo.skipped = cfg.embedding.provider === 'local' ? 'provider_local' : (retr.mode === 'local' ? 'mode_local' : 'not_configured');
    } else {
      embeddingInfo.attempted = true;
      await ctrl.progress(87, 'embedding', `为 ${savedExamples.length} 条例句生成向量…`);
      try {
        throwIfCancelled(signal);
        const emb = await this.embedding.embed(savedExamples.map((e) => e.text), { timeoutMs: 60000, retries: 1, signal });
        throwIfCancelled(signal);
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
      bookId,
      embeddingModel: embeddingInfo.model,
      dimensions: embeddingInfo.dimensions,
      count: embeddedCount,
      exampleIds: savedExamples.map((e) => e.id),
      attempted: embeddingInfo.attempted,
      skipped: embeddingInfo.skipped,
      error: embeddingInfo.error,
      updatedAt: nowIso(),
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
    await this.bookStore.updateMeta(bookId, {
      status: 'analyzed',
      analysis: {
        lastAnalyzedAt: analyzedAt,
        model: profile.model,
        overall: profile.overall,
        activeTaskId: null,
        lastError: null,
        degraded: overallDegraded,
        globalUpdate: globalResult.status,
      },
    });
    await ctrl.progress(99, 'finalizing', '分析完成，正在收尾…');

    return {
      bookId,
      analyzedAt,
      profile: summarizeProfile(profile),
      stats: profile.stats,
      warnings: warningsAll,
      degraded: overallDegraded,
      examples: { count: savedExamples.length, embedded: embeddedCount, embeddingModel: embeddingInfo.model, embeddingError: embeddingInfo.error, skipped: embeddingInfo.skipped },
      global: globalResult,
    };
  }
}
