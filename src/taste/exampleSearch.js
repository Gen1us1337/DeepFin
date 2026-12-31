import { AppError, ErrorCodes } from '../core/errors.js';
import { BM25Index } from '../retrieval/bm25.js';
import { rankByVector } from '../retrieval/vector.js';
import { combineScores } from '../retrieval/hybrid.js';
import { publicExample } from './examplesStore.js';

const VALID_MODES = ['auto', 'local', 'vector'];

/**
 * 例句检索服务：按情节类型 / 关键词 / 相似度检索例句。
 *
 * 模式（mode 省略时取设置 retrieval.mode）：
 *  - local  ：本地 BM25（中文二元组 + 停用词）
 *  - vector ：Embedding 查询向量 vs 例句向量（余弦）；未配置 embedding 抛 EMBEDDING_NOT_CONFIGURED；
 *             没有可用向量（未生成或模型已更换）抛 VECTOR_INDEX_EMPTY
 *  - auto   ：已配置 embedding 且有当前模型的例句向量 → 混合（向量 0.7 + BM25 0.3）；
 *             未配置 embedding → 本地 BM25；embedding 调用失败 → 回退本地并附 warning
 */
export class ExampleSearch {
  /**
   * @param {object} deps
   * @param {import('./examplesStore.js').ExamplesStore} deps.examplesStore
   * @param {import('../models/embedding.js').EmbeddingAdapter} deps.embedding
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {object} [deps.logger]
   */
  constructor({ examplesStore, embedding, settings, logger }) {
    this.examplesStore = examplesStore;
    this.embedding = embedding;
    this.settings = settings;
    this.logger = logger;
  }

  async _embedQuery(q) {
    const res = await this.embedding.embed([q], { timeoutMs: 20000, retries: 1 });
    return { vector: res.vectors[0], model: res.model, dimensions: res.dimensions };
  }

  /**
   * 检索例句。
   * @param {object} p
   * @param {string} p.q 查询文本（必填）
   * @param {string} [p.type] 精确匹配情节/维度类型
   * @param {string} [p.kind] plot_type | style | structure | content | avoid
   * @param {'auto'|'local'|'vector'} [p.mode] 默认取设置 retrieval.mode
   * @param {number} [p.limit=10] 1~50
   * @param {string} [p.bookId] 限定某本书
   * @param {string} [p.sceneType] 按场景过滤（S3：开篇/对话/心理/…；旧例句无 sceneType 视为「其他」）
   * @param {boolean} [p.includeSample=false] 是否包含示例数据
   * @returns {Promise<{query:string, requestedMode:string, mode:string, total:number, items:Array<object>, warning?:object, embeddingModel?:string}>}
   */
  async search({ q, type, kind, mode, limit = 10, bookId, includeSample = false, sceneType } = {}) {
    const query = String(q ?? '').trim();
    if (!query) throw new AppError(ErrorCodes.VALIDATION_ERROR, '查询参数 q 不能为空', { status: 400, details: { field: 'q' } });
    if (query.length > 500) throw new AppError(ErrorCodes.VALIDATION_ERROR, '查询参数 q 不能超过 500 字', { status: 400, details: { field: 'q' } });
    const lim = Number(limit);
    if (!Number.isInteger(lim) || lim < 1 || lim > 50) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'limit 必须是 1~50 的整数', { status: 400, details: { field: 'limit' } });
    const settingMode = this.settings.getEffective()?.retrieval?.mode || 'auto';
    const requestedMode = mode === undefined || mode === null || mode === '' ? settingMode : String(mode);
    if (!VALID_MODES.includes(requestedMode)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `mode 只能是 ${VALID_MODES.join(' / ')}`, { status: 400, details: { field: 'mode' } });
    }

    const all = await this.examplesStore.all();
    const candidates = all.filter((e) => {
      if (!includeSample && e.sample) return false;
      if (bookId && e.bookId !== bookId) return false;
      if (type && e.type !== type) return false;
      if (kind && e.kind !== kind) return false;
      if (sceneType && (e.sceneType || '其他') !== sceneType) return false;
      return true;
    });

    const base = { query, requestedMode, total: 0, items: [] };
    if (candidates.length === 0) {
      return { ...base, mode: requestedMode === 'vector' ? 'vector' : (requestedMode === 'auto' ? (this.embedding.isConfigured() ? 'hybrid' : 'local') : 'local') };
    }

    const configured = this.embedding.isConfigured();
    if (requestedMode === 'vector' && !configured) {
      throw new AppError(ErrorCodes.EMBEDDING_NOT_CONFIGURED, '当前为向量检索模式，但尚未配置 Embedding 服务：请在设置中填写 Embedding API（或改用本地关键词 / auto 模式）', {
        status: 400,
        details: { setting: 'embedding.apiKey', mode: 'vector' },
      });
    }

    const byId = new Map(candidates.map((e) => [e.id, e]));
    const runBm25 = () => {
      const index = new BM25Index();
      for (const ex of candidates) index.add({ id: ex.id, text: `${ex.type || ''} ${ex.text || ''}` });
      return index.search(query, { limit: candidates.length });
    };

    // ---- local ----
    if (requestedMode === 'local' || (requestedMode === 'auto' && !configured)) {
      const scores = runBm25().slice(0, lim);
      return {
        ...base,
        mode: 'local',
        total: scores.length,
        items: scores.map((s) => ({ ...publicExample(byId.get(s.id)), score: round4(s.score), scores: { bm25: round4(s.score) } })),
      };
    }

    // ---- vector / auto(hybrid) ----
    let embeddingResult;
    let embedError = null;
    try {
      embeddingResult = await this._embedQuery(query);
    } catch (err) {
      embedError = err;
    }

    if (embedError) {
      if (requestedMode === 'vector') throw embedError;
      // auto 模式：embedding 失败回退本地
      this.logger?.warn?.('例句检索 embedding 失败，回退本地 BM25', { code: embedError?.code, message: embedError?.message });
      const scores = runBm25().slice(0, lim);
      return {
        ...base,
        mode: 'local',
        total: scores.length,
        items: scores.map((s) => ({ ...publicExample(byId.get(s.id)), score: round4(s.score), scores: { bm25: round4(s.score) } })),
        warning: { code: embedError?.code || 'EMBEDDING_FAILED', message: `向量检索不可用，已回退本地关键词检索：${embedError?.message || 'Embedding 调用失败'}` },
      };
    }

    const currentModel = embeddingResult.model;
    const withVectors = candidates.filter((e) => Array.isArray(e.vector) && e.vector.length === embeddingResult.vector.length && e.embeddingModel === currentModel);
    if (withVectors.length === 0) {
      if (requestedMode === 'vector') {
        throw new AppError(ErrorCodes.VECTOR_INDEX_EMPTY, `例句库还没有与当前 Embedding 模型（${currentModel}）匹配的向量：请先调用 POST /api/v1/taste/embed 生成，或改用本地关键词检索`, {
          status: 400,
          details: { embeddingModel: currentModel, candidates: candidates.length },
        });
      }
      // auto：没有可用向量 → 回退本地
      const scores = runBm25().slice(0, lim);
      return {
        ...base,
        mode: 'local',
        total: scores.length,
        items: scores.map((s) => ({ ...publicExample(byId.get(s.id)), score: round4(s.score), scores: { bm25: round4(s.score) } })),
        warning: { code: ErrorCodes.VECTOR_INDEX_EMPTY, message: '例句库尚无当前模型的向量索引，已回退本地关键词检索' },
      };
    }

    const vectorScores = rankByVector(embeddingResult.vector, withVectors, { limit: withVectors.length });
    if (requestedMode === 'vector') {
      const top = vectorScores.slice(0, lim);
      return {
        ...base,
        mode: 'vector',
        embeddingModel: currentModel,
        total: top.length,
        items: top.map((s) => {
          const ex = byId.get(s.id);
          return { ...publicExample(ex), score: round4(s.score), scores: { vector: round4(s.score) } };
        }),
        skippedWithoutVector: candidates.length - withVectors.length,
      };
    }

    // auto + 有向量：混合
    const bm25All = runBm25();
    const fused = combineScores({ vector: vectorScores, bm25: bm25All, alpha: 0.7 }).slice(0, lim);
    const bm25Map = new Map(bm25All.map((s) => [s.id, s.score]));
    return {
      ...base,
      mode: 'hybrid',
      embeddingModel: currentModel,
      total: fused.length,
      items: fused.map((s) => {
        const ex = byId.get(s.id);
        return {
          ...publicExample(ex),
          score: round4(s.score),
          scores: { vector: round4(s.vectorScore), bm25: round4(s.bm25Score), bm25Raw: round4(bm25Map.get(s.id) || 0) },
        };
      }),
      skippedWithoutVector: candidates.length - withVectors.length,
    };
  }
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}
