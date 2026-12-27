/**
 * 向量相似度工具（余弦相似度）。
 */

/**
 * 余弦相似度；任一向量非法/维度不一致/零向量时返回 0。
 * @param {number[]} a
 * @param {number[]} b
 * @returns {number} [-1, 1]
 */
export function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/**
 * 按向量相似度排序。
 * @param {number[]} queryVector
 * @param {Array<{id:string, vector?:number[]|null, [key:string]:any}>} items
 * @param {{limit?: number, filter?: (item:any)=>boolean, getVector?: (item:any)=>number[]|null|undefined, minScore?: number}} [opts]
 * @returns {Array<{id:string, score:number}>}
 */
export function rankByVector(queryVector, items, { limit = 10, filter, getVector = (it) => it.vector, minScore = 0 } = {}) {
  const out = [];
  for (const item of items) {
    if (filter && !filter(item)) continue;
    const vec = getVector(item);
    if (!Array.isArray(vec) || vec.length !== queryVector.length) continue;
    const score = cosineSimilarity(queryVector, vec);
    if (score > minScore) out.push({ id: item.id, score });
  }
  out.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return out.slice(0, Math.max(0, limit));
}

/**
 * 把分数列表按最大正值归一化到 [0,1]；空列表/最大值<=0 返回空 Map。
 * @param {Array<{id:string, score:number}>} list
 * @returns {Map<string, number>}
 */
export function normalizeScores(list) {
  const map = new Map();
  if (!Array.isArray(list) || list.length === 0) return map;
  let max = 0;
  for (const item of list) if (Number.isFinite(item.score) && item.score > max) max = item.score;
  if (max <= 0) return map;
  for (const item of list) map.set(item.id, Math.max(0, item.score) / max);
  return map;
}
