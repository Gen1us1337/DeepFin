import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, readJson } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { throwIfCancelled } from '../core/tasks.js';
import { buildGlobalMessages } from './prompts.js';
import { sanitizeGlobalProfile } from './validate.js';

const DEFAULT_NOTE = '以上是默认偏好，不是硬性限制';

/** 默认空全局画像结构。 */
export function emptyGlobal() {
  return {
    schemaVersion: 1,
    generatedAt: null,
    updatedAt: null,
    summary: '',
    style_prefs: [],
    plot_type_prefs: [],
    content_prefs: [],
    avoids: [],
    diversity_note: DEFAULT_NOTE,
    sample_size_note: '',
    sourceBookIds: [],
    books: [],
    userSupplement: '',
    supplementUpdatedAt: null,
    user_supplement_applied: false,
    model: null,
    sample: false,
    warnings: [],
    degraded: { categoriesMissing: 0 },
  };
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 从书籍报告中挑出 03 需要的精简字段。 */
function trimReportForGlobal(profile, meta = null) {
  return {
    book: profile.bookTitle || profile.book || '',
    rating: Number.isInteger(meta?.userRating) ? meta.userRating : (Number.isInteger(profile.userRating) ? profile.userRating : null),
    note: String(meta?.userNote ?? profile.userNote ?? '').slice(0, 1000),
    profileSummary: String(profile.overall || '').slice(0, 300),
    overall: profile.overall || '',
    style: profile.style || [],
    structure: profile.structure || [],
    content: profile.content || [],
    avoids: profile.avoids || [],
    plot_type_profiles: profile.plot_type_profiles || [],
    user_supplement_applied: Boolean(profile.user_supplement_applied),
  };
}

function selectEvenly(list, max) {
  if (list.length <= max) return list;
  const out = [];
  for (let i = 0; i < max; i++) {
    const idx = Math.round((i * (list.length - 1)) / (max - 1));
    out.push(list[idx]);
  }
  return out;
}

/**
 * 全局口味画像「我的口味」服务。
 * 文件：data/taste/global.json（含用户全局补充说明 userSupplement）。
 *
 *  - update()：聚合所有已分析的非示例书籍 + 全局补充 → 03 提示词 → 新全局画像；
 *              只统计非 sample 书籍；供 BookAnalyzer 自动调用或 POST /taste/rebuild 调用。
 *  - setSupplement()：保存全局补充说明（优先级最高），不触发重新归纳。
 *  - seedSample()：写入示例全局画像（仅当当前没有真实画像时）。
 */
export class GlobalTasteService {
  /**
   * @param {object} deps
   * @param {string} deps.filePath data/taste/global.json
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ filePath, lock, settings, llm, bookStore, personaService = null, questionnaire = null, logger, now = () => new Date() }) {
    this.filePath = filePath;
    this.lock = lock;
    this.settings = settings;
    this.llm = llm;
    this.bookStore = bookStore;
    this.personaService = personaService;
    this.questionnaire = questionnaire;
    this.logger = logger;
    this.now = now;
    this._data = null;
    this._ready = null;
    this.maxBooks = 30;
    this.maxSupplementChars = 4000;
  }

  init() {
    if (!this._ready) {
      this._ready = (async () => {
        await ensureDir(path.dirname(this.filePath));
        let data = null;
        try {
          data = await readJson(this.filePath, null);
        } catch (err) {
          this.logger?.warn?.('全局口味文件损坏，已备份并重建', { message: err?.message });
          try { await fsp.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        }
        const base = emptyGlobal();
        this._data = data && typeof data === 'object' && !Array.isArray(data)
          ? { ...base, ...data, userSupplement: typeof data.userSupplement === 'string' ? data.userSupplement : '' }
          : base;
      })();
    }
    return this._ready;
  }

  async _persist() {
    await ensureDir(path.dirname(this.filePath));
    this._data.updatedAt = this.now().toISOString();
    await atomicWriteFile(this.filePath, JSON.stringify(this._data, null, 2) + '\n');
  }

  _validateSupplement(text) {
    if (typeof text !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, '补充说明必须是字符串', { status: 400, details: { field: 'supplement' } });
    const clean = text.replace(/\r\n?/g, '\n').trim();
    if (clean.length > this.maxSupplementChars) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `补充说明不能超过 ${this.maxSupplementChars} 字`, { status: 400, details: { field: 'supplement', max: this.maxSupplementChars } });
    }
    return clean;
  }

  /** 读取完整全局数据（含 userSupplement；无画像时 generatedAt 为 null）。 */
  async getView() {
    await this.init();
    return clone(this._data);
  }

  async getSupplement() {
    await this.init();
    return this._data.userSupplement || '';
  }

  /** 保存全局补充说明（不自动重新归纳，需调用 POST /taste/rebuild）。 */
  async setSupplement(text) {
    await this.init();
    const clean = this._validateSupplement(text);
    return this.lock.run('taste:global', async () => {
      this._data.userSupplement = clean;
      this._data.supplementUpdatedAt = this.now().toISOString();
      await this._persist();
      return { userSupplement: clean, supplementUpdatedAt: this._data.supplementUpdatedAt };
    });
  }

  /** 是否存在真实（非示例）全局画像。 */
  async hasRealGlobal() {
    await this.init();
    return Boolean(this._data.generatedAt) && !this._data.sample;
  }

  /**
   * 供 01/02 注入的已有画像（仅真实的、非示例的全局画像；否则 null，避免示例数据污染真实分析）。
   */
  async injectionProfile() {
    await this.init();
    let q = null;
    if (this.questionnaire) {
      try { q = await this.questionnaire.injectionProfile(); } catch { q = null; }
    }
    if (!this._data.generatedAt || this._data.sample) return q || null; // 无真实全局画像时退回问卷临时画像（provisional:true）
    return {
      summary: this._data.summary,
      style_prefs: this._data.style_prefs,
      plot_type_prefs: this._data.plot_type_prefs,
      content_prefs: this._data.content_prefs,
      avoids: this._data.avoids,
      diversity_note: this._data.diversity_note,
      ...(q ? { questionnaire_summary: q.summary } : {}),
    };
  }

  /** 有分析记录的书籍清单（含示例书，带 sample 标记）。 */
  async listAnalyzedBooks() {
    const metas = await this.bookStore.list();
    const out = [];
    for (const m of metas) {
      if (!(m.sample || m.analysis?.lastAnalyzedAt)) continue;
      let profile = null;
      try { profile = await this.bookStore.getProfile(m.id); } catch { profile = null; }
      const hasProfile = Boolean(profile && profile.overall);
      out.push({
        bookId: m.id, title: m.title, author: m.author || '', analyzedAt: m.analysis?.lastAnalyzedAt || null,
        importedAt: m.importedAt || null, sample: Boolean(m.sample),
        rating: Number.isInteger(m.userRating) ? m.userRating : null, note: String(m.userNote || ''),
        overall: hasProfile ? String(profile.overall) : '',
        topPlotTypes: hasProfile && Array.isArray(profile.plot_type_profiles) ? profile.plot_type_profiles.slice(0, 4).map((p) => p.type).filter(Boolean) : [],
        styleScores: hasProfile && Array.isArray(profile.styleScores) ? profile.styleScores.map((s) => ({ dimension: s.dimension, score: Number(s.score) || 0, weight: Number(s.weight) || 1 })) : [],
      });
    }
    return out;
  }

  /**
   * 由已分析书籍 + 全局补充重新生成全局画像（03 提示词）。
   * 串行执行（锁 taste:global）；无已分析书抛 NO_ANALYZED_BOOKS；未配置 LLM 抛 MODEL_NOT_CONFIGURED。
   * @param {{supplement?: string, onProgress?: (p:{percent:number, stage?:string, message?:string})=>void}} [opts]
   * @returns {Promise<object>} 新的全局画像（完整视图）
   */
  async update({ supplement, onProgress, signal, override = null } = {}) {
    await this.init();
    throwIfCancelled(signal);
    if (supplement !== undefined) await this.setSupplement(supplement);
    return this.lock.run('taste:global', async () => {
      throwIfCancelled(signal);
      const metas = await this.bookStore.list();
      const analyzed = metas.filter((m) => !m.sample && m.analysis?.lastAnalyzedAt);
      const reports = [];
      for (const meta of analyzed) {
        let profile = null;
        try { profile = await this.bookStore.getProfile(meta.id); } catch { profile = null; }
        if (profile && profile.overall) reports.push({ meta, report: trimReportForGlobal(profile, meta) });
      }
      if (reports.length === 0) {
        throw new AppError(ErrorCodes.NO_ANALYZED_BOOKS, '还没有已分析完成的书籍，无法归纳「我的口味」；请先分析至少一本书', { status: 400 });
      }
      this.llm.ensureConfigured('taste.global', override);
      const selected = selectEvenly(reports, this.maxBooks);
      const supplementText = this._data.userSupplement || '';
      onProgress?.({ percent: 15, stage: 'global_aggregating', message: `正在聚合 ${reports.length} 本书的口味报告…` });
      let qSummary = '';
      if (this.questionnaire) { try { qSummary = await this.questionnaire.seedSummary(); } catch { qSummary = ''; } }
      const messages = buildGlobalMessages({ bookReports: selected.map((r) => r.report), userSupplementGlobal: supplementText, questionnaire: qSummary });
      const res = await this.llm.chatJson({
        messages,
        taskId: 'taste.global',
        override: override || null,
        temperature: 0.2,
        maxTokens: 6000,
        timeoutMs: 180000,
        retries: 1,
        signal,
      });
      throwIfCancelled(signal);
      if (signal?.aborted) throw new AppError(ErrorCodes.TASK_CANCELLED, '任务已取消', { status: 499 });
      onProgress?.({ percent: 90, stage: 'global_saving', message: '保存「我的口味」画像…' });
      const { global: clean, warnings, degraded } = sanitizeGlobalProfile(res.data, { bookCount: reports.length });
      // 报告口吻：只包装 summary（说明性文字），结构化偏好数组/置信度/来源书保持不变
      let personaReport = null;
      if (this.personaService) {
        try {
          const wrapped = await this.personaService.wrap({ switchKey: 'report', content: clean.summary, maxTokens: 600, taskLabel: '我的口味报告', signal, override: override || null });
          throwIfCancelled(signal);
          if (wrapped.applied) {
            clean.summaryOriginal = clean.summary;
            clean.summary = String(wrapped.content).replace(/\s+/g, ' ').trim().slice(0, 300) || clean.summary;
          }
          personaReport = {
            applied: Boolean(wrapped.applied), personaId: wrapped.personaId || null, personaName: wrapped.personaName || null,
            ...(wrapped.fallbackToDefault ? { fallbackToDefault: true } : {}), ...(wrapped.error ? { error: wrapped.error } : {}),
          };
        } catch (err) {
          this.logger?.warn?.('我的口味报告口吻包装异常，保持原文', { message: err?.message });
          personaReport = { applied: false, error: { code: err?.code || 'PERSONA_FAILED', message: String(err?.message || err) } };
        }
      }
      throwIfCancelled(signal);
      if (signal?.aborted) throw new AppError(ErrorCodes.TASK_CANCELLED, '任务已取消', { status: 499 });
      const ts = this.now().toISOString();
      const next = {
        ...emptyGlobal(),
        ...clean,
        generatedAt: ts,
        updatedAt: ts,
        sourceBookIds: reports.map((r) => r.meta.id),
        books: reports.map((r) => ({
          bookId: r.meta.id,
          title: r.meta.title,
          author: r.meta.author || '',
          analyzedAt: r.meta.analysis?.lastAnalyzedAt || null,
          rating: Number.isInteger(r.meta.userRating) ? r.meta.userRating : null,
          note: String(r.meta.userNote || ''),
          sample: false,
        })),
        userSupplement: supplementText,
        supplementUpdatedAt: this._data.supplementUpdatedAt || null,
        user_supplement_applied: Boolean(supplementText.trim()),
        personaReport,
        model: res.model || null,
        sample: false,
        warnings: [
          ...warnings,
          ...(reports.length > selected.length ? [`已分析书籍共 ${reports.length} 本，本次取其中 ${selected.length} 本均匀抽样参与归纳`] : []),
        ],
        degraded: { categoriesMissing: degraded ? 1 : 0 },
      };
      this._data = next;
      await this._persist();
      this.logger?.info?.('全局口味画像已更新', { books: reports.length, model: next.model, warnings: warnings.length });
      return clone(next);
    });
  }

  /**
   * 写入示例全局画像（POST /demo/seed）：若已有真实（非示例）画像则保留并返回 false。
   * @param {object} sampleProfile 符合全局画像结构的对象（会强制 sample:true）
   * @param {{books?: Array<object>, warnings?: string[]}} [extra]
   * @returns {Promise<boolean>} 是否写入
   */
  async seedSample(sampleProfile, { books = [], warnings = [] } = {}) {
    await this.init();
    return this.lock.run('taste:global', async () => {
      if (this._data.generatedAt && !this._data.sample) return false;
      const ts = this.now().toISOString();
      const prevSupplement = this._data.userSupplement || '';
      const prevSuppAt = this._data.supplementUpdatedAt || null;
      this._data = {
        ...emptyGlobal(),
        ...clone(sampleProfile),
        generatedAt: ts,
        updatedAt: ts,
        books: clone(books),
        sourceBookIds: books.map((b) => b.bookId).filter(Boolean),
        userSupplement: prevSupplement,
        supplementUpdatedAt: prevSuppAt,
        model: 'sample（示例数据，未调用模型）',
        sample: true,
        warnings: clone(warnings),
        degraded: { categoriesMissing: 0 },
      };
      await this._persist();
      return true;
    });
  }
}
