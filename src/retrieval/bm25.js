import { tokenize } from './tokenize.js';

/**
 * 本地 BM25 关键词检索（默认 k1=1.5, b=0.75）。
 * 中文用二元组（见 tokenize.js），适合例句库在无 embedding 配置时的相似度检索。
 */
export class BM25Index {
  /**
   * @param {{k1?: number, b?: number, tokenizer?: (text:string)=>string[]}} [opts]
   */
  constructor({ k1 = 1.5, b = 0.75, tokenizer = tokenize } = {}) {
    this.k1 = k1;
    this.b = b;
    this.tokenizer = tokenizer;
    /** @type {Array<{id:string, doc:any, tokens:string[], tf:Map<string,number>, len:number}>} */
    this._docs = [];
    this._df = new Map();
    this._dirty = false;
    this._avgdl = 0;
    this._N = 0;
  }

  get size() {
    return this._docs.length;
  }

  /**
   * 添加文档（doc 需含 id 与 text；可带任意其他元数据）。
   * @param {{id:string, text:string}} doc
   */
  add(doc) {
    const id = String(doc?.id ?? '');
    const text = String(doc?.text ?? '');
    const tokens = this.tokenizer(text);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    this._docs.push({ id, doc, tokens, tf, len: tokens.length });
    for (const t of tf.keys()) this._df.set(t, (this._df.get(t) || 0) + 1);
    this._dirty = true;
    return this;
  }

  addMany(docs) {
    for (const d of docs) this.add(d);
    return this;
  }

  _ensureStats() {
    if (!this._dirty) return;
    this._N = this._docs.length;
    let total = 0;
    for (const d of this._docs) total += d.len;
    this._avgdl = this._N > 0 ? total / this._N : 0;
    this._dirty = false;
  }

  /** 清空索引。 */
  clear() {
    this._docs = [];
    this._df = new Map();
    this._avgdl = 0;
    this._N = 0;
    this._dirty = false;
  }

  /**
   * 检索。
   * @param {string} query
   * @param {{limit?: number, filter?: (doc:any)=>boolean, minScore?: number}} [opts]
   * @returns {Array<{id:string, score:number}>} 按分数降序（不含 0 分文档）
   */
  search(query, { limit = 10, filter, minScore = 0 } = {}) {
    this._ensureStats();
    if (this._N === 0) return [];
    const qTokens = this.tokenizer(query);
    if (qTokens.length === 0) return [];
    const qtf = new Map();
    for (const t of qTokens) qtf.set(t, (qtf.get(t) || 0) + 1);
    const k1 = this.k1;
    const b = this.b;
    const avgdl = this._avgdl || 1;
    const out = [];
    for (const d of this._docs) {
      if (filter && !filter(d.doc)) continue;
      let score = 0;
      const norm = k1 * (1 - b + b * (d.len / avgdl));
      for (const [term, qCount] of qtf) {
        const f = d.tf.get(term);
        if (!f) continue;
        const df = this._df.get(term) || 0;
        const idf = Math.log(1 + (this._N - df + 0.5) / (df + 0.5));
        score += qCount * idf * ((f * (k1 + 1)) / (f + norm));
      }
      if (score > minScore) out.push({ id: d.id, score });
    }
    out.sort((a, c) => c.score - a.score || a.id.localeCompare(c.id));
    return out.slice(0, Math.max(0, limit));
  }
}
