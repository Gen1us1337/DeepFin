import { normalizeScores } from './vector.js';

/**
 * 混合检索打分：向量相似度（默认权重 0.7）与 BM25（0.3）各自归一化后加权求和。
 * 只出现在一个列表里的条目按另一路 0 分计算。
 * @param {{vector?: Array<{id:string, score:number}>, bm25?: Array<{id:string, score:number}>, alpha?: number}} input
 * @returns {Array<{id:string, score:number, vectorScore:number, bm25Score:number}>} 按 score 降序
 */
export function combineScores({ vector = [], bm25 = [], alpha = 0.7 } = {}) {
  const a = Math.max(0, Math.min(1, alpha));
  const vNorm = normalizeScores(vector);
  const bNorm = normalizeScores(bm25);
  const ids = new Set([...vNorm.keys(), ...bNorm.keys()]);
  const out = [];
  for (const id of ids) {
    const vs = vNorm.get(id) || 0;
    const bs = bNorm.get(id) || 0;
    const score = a * vs + (1 - a) * bs;
    if (score > 0) out.push({ id, score, vectorScore: vs, bm25Score: bs });
  }
  out.sort((x, y) => y.score - x.score || x.id.localeCompare(y.id));
  return out;
}
