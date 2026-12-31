import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, readJson } from '../core/atomic.js';
import { newId } from '../core/ids.js';
import { normalizeSceneType, DEFAULT_SCENE_TYPE } from './sceneTypes.js';

const EMPTY = () => ({ version: 1, updatedAt: null, examples: [] });

/** 把检索例句转换为对外展示结构（去掉向量本体）。 */
export function publicExample(ex) {
  if (!ex) return null;
  const { vector, ...rest } = ex;
  return { ...rest, hasVector: Array.isArray(vector) && vector.length > 0, vectorDimensions: Array.isArray(vector) ? vector.length : 0 };
}

/**
 * 例句库：data/taste/examples.json（全局）。
 * 记录：{ id, bookId, bookTitle, kind, type, text, source, createdAt, sample, vector?, embeddingModel? }
 *  - kind：plot_type | style | structure | content | avoid
 *  - type：情节类型名，或 dimension/aspect/雷点名
 *  - 重新分析一本书时整体替换该书的例句；示例数据以 sample:true 标记，默认不参与检索。
 */
export class ExamplesStore {
  /**
   * @param {object} deps
   * @param {string} deps.filePath data/taste/examples.json
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ filePath, lock, logger, now = () => new Date() }) {
    this.filePath = filePath;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
    this._data = null;
    this._ready = null;
  }

  init() {
    if (!this._ready) {
      this._ready = (async () => {
        await ensureDir(path.dirname(this.filePath));
        let data = null;
        try {
          data = await readJson(this.filePath, null);
        } catch (err) {
          this.logger?.warn?.('例句库文件损坏，已重建为空库', { message: err?.message });
          try { await fsp.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
        }
        if (!data || typeof data !== 'object' || !Array.isArray(data.examples)) data = EMPTY();
        this._data = { version: 1, updatedAt: data.updatedAt || null, examples: data.examples.filter((e) => e && typeof e.id === 'string' && typeof e.text === 'string') };
      })();
    }
    return this._ready;
  }

  async _persist() {
    this._data.updatedAt = this.now().toISOString();
    await atomicWriteFile(this.filePath, JSON.stringify(this._data, null, 2) + '\n');
  }

  /** 内部只读：全部记录（含向量）。调用方不得修改返回对象。 */
  async all() {
    await this.init();
    return this._data.examples;
  }

  /**
   * 列出例句（默认不含向量；includeSample=false 时不含示例数据）。
   * @param {{bookId?:string, type?:string, kind?:string, sceneType?:string, includeSample?:boolean, limit?:number, offset?:number}} [opts]
   */
  async list({ bookId, type, kind, sceneType, includeSample = false, limit = 50, offset = 0 } = {}) {
    await this.init();
    let items = this._data.examples.slice();
    if (!includeSample) items = items.filter((e) => !e.sample);
    if (bookId) items = items.filter((e) => e.bookId === bookId);
    if (type) items = items.filter((e) => e.type === type);
    if (kind) items = items.filter((e) => e.kind === kind);
    if (sceneType) items = items.filter((e) => (e.sceneType || DEFAULT_SCENE_TYPE) === sceneType);
    items.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || String(a.id).localeCompare(String(b.id)));
    return { total: items.length, items: items.slice(offset, offset + limit).map(publicExample) };
  }

  /**
   * 替换某本书的全部例句（重新分析时调用）。
   * @param {string} bookId
   * @param {Array<{kind:string, type:string, text:string, source?:string}>} docs
   * @param {{sample?:boolean}} [opts]
   * @returns {Promise<Array<object>>} 新增的记录（含 vector:null）
   */
  async replaceForBook(bookId, docs, { sample = false } = {}) {
    return this.lock.run('taste:examples', async () => {
      await this.init();
      const ts = this.now().toISOString();
      const kept = this._data.examples.filter((e) => e.bookId !== bookId);
      const added = [];
      for (const d of docs || []) {
        const rec = {
          id: newId('ex', 4),
          bookId,
          bookTitle: d.bookTitle || '',
          kind: d.kind,
          type: d.type || '未分类',
          text: d.text,
          source: d.source || '',
          sceneType: normalizeSceneType(d.sceneType),
          createdAt: ts,
          sample: Boolean(sample),
          vector: null,
          embeddingModel: null,
        };
        added.push(rec);
      }
      this._data.examples = [...kept, ...added];
      await this._persist();
      return added;
    });
  }

  /** 删除某本书的全部例句，返回删除数量。 */
  async removeForBook(bookId) {
    return this.lock.run('taste:examples', async () => {
      await this.init();
      const before = this._data.examples.length;
      this._data.examples = this._data.examples.filter((e) => e.bookId !== bookId);
      const removed = before - this._data.examples.length;
      if (removed > 0) await this._persist();
      return removed;
    });
  }

  /**
   * 给例句附加向量。
   * @param {Array<{id:string, vector:number[], embeddingModel:string}>} entries
   * @returns {Promise<number>} 实际更新条数
   */
  async attachVectors(entries) {
    return this.lock.run('taste:examples', async () => {
      await this.init();
      const map = new Map((entries || []).map((e) => [e.id, e]));
      let updated = 0;
      for (const ex of this._data.examples) {
        const e = map.get(ex.id);
        if (!e) continue;
        if (!Array.isArray(e.vector) || e.vector.length === 0 || e.vector.some((x) => typeof x !== 'number' || !Number.isFinite(x))) continue;
        ex.vector = e.vector;
        ex.embeddingModel = e.embeddingModel || null;
        updated++;
      }
      if (updated > 0) await this._persist();
      return updated;
    });
  }

  /** 需要生成向量的例句：缺少向量，或 embeddingModel 与当前模型不一致（sample 默认跳过）。 */
  async missingVectors({ bookId, model, includeSample = false } = {}) {
    await this.init();
    return this._data.examples.filter((e) => {
      if (!includeSample && e.sample) return false;
      if (bookId && e.bookId !== bookId) return false;
      return !(Array.isArray(e.vector) && e.vector.length > 0 && (!model || e.embeddingModel === model));
    });
  }

  /** 例句库统计（类型分布、向量覆盖、模型）。 */
  async stats() {
    await this.init();
    const all = this._data.examples;
    const byType = new Map();
    const byKind = new Map();
    const byScene = new Map();
    const models = new Map();
    let withVector = 0;
    let sample = 0;
    for (const e of all) {
      byType.set(e.type, (byType.get(e.type) || 0) + 1);
      byKind.set(e.kind, (byKind.get(e.kind) || 0) + 1);
      const st = e.sceneType || DEFAULT_SCENE_TYPE;
      byScene.set(st, (byScene.get(st) || 0) + 1);
      if (e.sample) sample++;
      if (Array.isArray(e.vector) && e.vector.length > 0) {
        withVector++;
        if (e.embeddingModel) models.set(e.embeddingModel, (models.get(e.embeddingModel) || 0) + 1);
      }
    }
    return {
      total: all.length,
      real: all.length - sample,
      sample,
      withVector,
      types: [...byType.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
      kinds: [...byKind.entries()].map(([kind, count]) => ({ kind, count })),
      sceneTypes: [...byScene.entries()].map(([sceneType, count]) => ({ sceneType, count })).sort((a, b) => b.count - a.count || a.sceneType.localeCompare(b.sceneType)),
      embeddingModels: [...models.entries()].map(([model, count]) => ({ model, count })),
      updatedAt: this._data.updatedAt,
    };
  }

  /** 校验文件名/数据文件位置（供测试与文档使用）。 */
  get file() {
    return this.filePath;
  }
}
