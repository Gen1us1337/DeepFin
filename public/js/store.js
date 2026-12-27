/**
 * 知鱼 DeepFin · 前端共享数据缓存（所有数据来自真实 /api/v1 接口，不使用写死 mock）。
 * 负责 books / works / plugins / personas / health / globalTaste 的缓存与失效；
 * 页面可指定 force 强制刷新；写操作后调用 invalidate(...keys) 再由页面/外壳重新拉取。
 */
import * as api from './api.js';

const cache = {
  books: null, works: null, plugins: null, personas: null, health: null, globalTaste: null,
};

/** 使缓存失效；不传参数清空全部。 */
export function invalidate(...keys) {
  for (const k of keys.length ? keys : Object.keys(cache)) {
    if (k in cache) cache[k] = null;
  }
}

export function getCached(key) { return cache[key]; }

/** 健康检查（版本、API Token 是否开启等）。 */
export async function loadHealth(force = false) {
  if (!force && cache.health) return cache.health;
  cache.health = await api.get('/health');
  return cache.health;
}

/** 参考书库列表（最多 500 本，全量用于筛选与统计）。 */
export async function loadBooks(force = false) {
  if (!force && cache.books) return cache.books;
  const data = await api.get('/books?limit=500');
  cache.books = Array.isArray(data?.items) ? data.items : [];
  return cache.books;
}

/** 作品列表。 */
export async function loadWorks(force = false) {
  if (!force && cache.works) return cache.works;
  const data = await api.get('/projects?limit=200');
  cache.works = Array.isArray(data?.items) ? data.items : [];
  return cache.works;
}

/** 已安装插件列表。 */
export async function loadPlugins(force = false) {
  if (!force && cache.plugins) return cache.plugins;
  const data = await api.get('/plugins');
  cache.plugins = Array.isArray(data?.plugins) ? data.plugins : [];
  return cache.plugins;
}

/** 人设列表。 */
export async function loadPersonas(force = false) {
  if (!force && cache.personas) return cache.personas;
  const data = await api.get('/personas');
  cache.personas = Array.isArray(data?.personas) ? data.personas : [];
  return cache.personas;
}

/** 全局「我的口味」视图（global / userSupplement / analyzedBooks / sample / hasRealGlobal）。 */
export async function loadGlobalTaste(force = false) {
  if (!force && cache.globalTaste) return cache.globalTaste;
  cache.globalTaste = await api.get('/taste/global');
  return cache.globalTaste;
}

/** 规范化参考书状态：analyzed → done；其余 → pending（保留原始 status 供展示细节）。 */
export function bookPhase(book) {
  return book?.status === 'analyzed' ? 'done' : 'pending';
}

/** 已分析且带档案的书（样本或真实均可用于创作取用）。 */
export function analyzedBooks(books) {
  return (books || []).filter((b) => b.status === 'analyzed');
}

/** 真实来源书（参与全局口味归纳：已分析且非样本）。 */
export function realAnalyzedBooks(books) {
  return (books || []).filter((b) => b.status === 'analyzed' && !b.sample);
}
