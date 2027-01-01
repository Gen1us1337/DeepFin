import fsp from 'node:fs/promises';
import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { EXPORT_FORMATS, buildBookTxt, buildBookMarkdown, buildMarkdownZip, buildEpub, writtenChapters } from './exporter.js';
import { extractImageRefs } from './contentMarkdown.js';

const WRITING_MODES = ['original', 'fanfic'];
const PACINGS = ['collab', 'auto'];
const PROJECT_STATUSES = ['planning', 'writing', 'paused', 'completed'];

function vErr(field, message, extra = {}) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field, ...extra } });
}

/** 章节统计（列表/详情共用）。 */
export function computeProjectStats(chapters = []) {
  let written = 0;
  let done = 0;
  let wordCount = 0;
  for (const c of chapters) {
    const hasContent = typeof c.content === 'string' && c.content.trim().length > 0;
    if (hasContent) written++;
    if (c.status === 'done') done++;
    wordCount += c.wordCount || 0;
  }
  const total = chapters.length;
  return { totalChapters: total, writtenChapters: written, doneChapters: done, wordCount, progressPercent: total > 0 ? Math.round((written / total) * 100) : 0 };
}

function normalizeTitle(v) {
  if (typeof v !== 'string') throw vErr('title', '作品名必须是字符串');
  const t = v.trim();
  if (!t) throw vErr('title', '作品名不能为空');
  if (t.length > 80) throw vErr('title', '作品名不能超过 80 字');
  return t;
}

function normalizeInspiration(v) {
  if (typeof v !== 'string') throw vErr('inspiration', '一句话灵感必须是字符串');
  const t = v.trim();
  if (!t) throw vErr('inspiration', '一句话灵感不能为空');
  if (t.length > 500) throw vErr('inspiration', '一句话灵感不能超过 500 字');
  return t;
}

function normalizeTags(v) {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw vErr('tags', 'tags 必须是字符串数组');
  if (v.length > 10) throw vErr('tags', 'tags 最多 10 个');
  const out = [];
  for (const t of v) {
    if (typeof t !== 'string') throw vErr('tags', 'tags 只能包含字符串');
    const s = t.trim();
    if (!s) continue;
    if (s.length > 20) throw vErr('tags', '每个标签不超过 20 字');
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

function normalizeOptionString(v, field, fallback, max) {
  if (v === undefined) return fallback;
  if (typeof v !== 'string') throw vErr(field, `${field} 必须是字符串`);
  const s = v.trim();
  if (!s) return fallback;
  if (s.length > max) throw vErr(field, `${field} 不能超过 ${max} 字`);
  return s;
}

/**
 * 作品服务：新建/更新校验、列表摘要、详情、删除、导出 TXT/Markdown。
 * 作品数据读写委托给 ProjectStore；调用方（路由）负责在自动连写/大纲任务进行中阻止修改类操作。
 */
export class ProjectService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../taste/globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, globalTaste, bookStore, logger, imageLibrary = null, now = () => new Date() }) {
    this.store = store;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.logger = logger;
    this.imageLibrary = imageLibrary;
    this.now = now;
  }

  /** 校验并归一化 profileIds / profileWeights（要求所选档案存在）。 */
  async validateProfiles(profileIds, profileWeights, { requireNonEmpty = true } = {}) {
    if (!Array.isArray(profileIds)) throw vErr('profileIds', 'profileIds 必须是数组（如 ["global"] 或书 id）');
    if (requireNonEmpty && profileIds.length === 0) throw vErr('profileIds', '至少选择一个口味档案（全局「我的口味」或已分析书籍的档案）');
    if (profileIds.length > 6) throw vErr('profileIds', '最多选择 6 个口味档案');
    const ids = [];
    for (const raw of profileIds) {
      if (typeof raw !== 'string' || !raw.trim()) throw vErr('profileIds', 'profileIds 每项必须是非空字符串');
      const id = raw.trim();
      if (ids.includes(id)) continue;
      if (id === 'global') {
        const g = await this.globalTaste.getView();
        if (!g.generatedAt) throw vErr('profileIds', '全局「我的口味」尚未生成：请先分析书籍或生成示例数据，或改选单书档案');
      } else {
        let meta;
        try { meta = await this.bookStore.getMeta(id); } catch { throw vErr('profileIds', `口味档案对应的书籍不存在：${id}`); }
        let profile = null;
        try { profile = await this.bookStore.getProfile(id); } catch { profile = null; }
        if (!profile) throw vErr('profileIds', `书籍《${meta.title}》还没有口味档案，无法作为写作参考`);
      }
      ids.push(id);
    }
    let weights = {};
    if (profileWeights !== undefined && profileWeights !== null) {
      if (typeof profileWeights !== 'object' || Array.isArray(profileWeights)) throw vErr('profileWeights', 'profileWeights 必须是对象（id → 权重）');
      for (const [k, v] of Object.entries(profileWeights)) {
        if (!ids.includes(k)) throw vErr('profileWeights', `权重键 ${k} 不在 profileIds 中`);
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0.1 || v > 5) throw vErr('profileWeights', '权重必须是 0.1~5 的数字');
        weights[k] = Math.round(v * 100) / 100;
      }
    }
    return { profileIds: ids, profileWeights: weights };
  }

  async _validateFanficSource(writingMode, bookId) {
    if (writingMode !== 'fanfic') return null;
    if (typeof bookId !== 'string' || !bookId.trim()) throw vErr('fanficSourceBookId', '同人续写·改写模式必须指定原书（fanficSourceBookId）');
    try {
      await this.bookStore.getMeta(bookId.trim());
    } catch {
      throw vErr('fanficSourceBookId', '同人原书不存在：请先到书库导入原书，再选择它作为来源');
    }
    return bookId.trim();
  }

  async _validateFields(fields, { validatePlanned = true } = {}) {
    const title = normalizeTitle(fields.title);
    const inspiration = normalizeInspiration(fields.inspiration);
    const writingMode = fields.writingMode === undefined ? 'original' : fields.writingMode;
    if (!WRITING_MODES.includes(writingMode)) throw vErr('writingMode', '写作模式只能是 original（原创参照）或 fanfic（同人续写·改写）');
    const pacing = fields.pacing === undefined ? 'collab' : fields.pacing;
    if (!PACINGS.includes(pacing)) throw vErr('pacing', '创作节奏只能是 collab（人机协作）或 auto（全自动连写）');
    const genre = normalizeOptionString(fields.genre, 'genre', '', 40);
    const tags = normalizeTags(fields.tags);
    let chapterLength = fields.chapterLength === undefined ? 2500 : fields.chapterLength;
    if (!Number.isInteger(chapterLength) || chapterLength < 300 || chapterLength > 8000) throw vErr('chapterLength', '每章字数必须是 300~8000 的整数');
    // v0.4.2：计划章数默认 12，必须是大于 1 的整数，不设上限；旧数据（1 或 >100）在更新其它字段时保留原值不报错。
    let plannedChapters = fields.plannedChapters === undefined ? 12 : fields.plannedChapters;
    if (validatePlanned && (!Number.isInteger(plannedChapters) || plannedChapters < 2)) throw vErr('plannedChapters', '计划章数必须是大于 1 的整数');
    const perspective = normalizeOptionString(fields.perspective, 'perspective', '第三人称限知', 60);
    const rating = normalizeOptionString(fields.rating, 'rating', '全年龄', 30);
    const { profileIds, profileWeights } = await this.validateProfiles(fields.profileIds ?? [], fields.profileWeights);
    const fanficSourceBookId = await this._validateFanficSource(writingMode, fields.fanficSourceBookId);
    return { title, inspiration, genre, tags, writingMode, pacing, profileIds, profileWeights, fanficSourceBookId, chapterLength, plannedChapters, perspective, rating };
  }

  /**
   * 新建作品。
   * @param {object} input {title, inspiration, genre?, tags?, writingMode?, pacing?, profileIds, profileWeights?, fanficSourceBookId?, chapterLength?, plannedChapters?, perspective?, rating?}
   * @returns {Promise<object>} project（含 status:'planning'、id、createdAt/updatedAt）
   */
  async create(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw vErr('body', '请求体必须是对象');
    const allowed = new Set(['title', 'inspiration', 'genre', 'tags', 'writingMode', 'pacing', 'profileIds', 'profileWeights', 'fanficSourceBookId', 'chapterLength', 'plannedChapters', 'perspective', 'rating']);
    for (const key of Object.keys(input)) {
      if (!allowed.has(key)) throw vErr(key, `未知字段：${key}`);
    }
    const fields = await this._validateFields(input);
    const ts = this.now().toISOString();
    const project = {
      schemaVersion: 1,
      id: newId('p', 5),
      ...fields,
      artStyle: null, // 画图工坊：作品默认画风（{presetId,presetName,presetPrompt,stylePrompt,style,updatedAt} 或 null；由 ArtService.setDefaultStyle 维护）
      status: 'planning',
      createdAt: ts,
      updatedAt: ts,
    };
    await this.store.createProject(project);
    this.logger?.info?.('作品已创建', { id: project.id, title: project.title, writingMode: project.writingMode, pacing: project.pacing });
    return project;
  }

  /**
   * 更新作品字段（标题/灵感/模式/节奏/口味档案/每章字数/计划章数/视角/尺度/状态等）。
   * @returns {Promise<object>} project
   */
  async update(id, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw vErr('body', '请求体必须是对象');
    const allowed = new Set(['title', 'inspiration', 'genre', 'tags', 'writingMode', 'pacing', 'profileIds', 'profileWeights', 'fanficSourceBookId', 'chapterLength', 'plannedChapters', 'perspective', 'rating', 'status']);
    for (const key of Object.keys(patch)) {
      if (!allowed.has(key)) throw vErr(key, `未知或不支持修改的字段：${key}`);
    }
    if (Object.keys(patch).length === 0) throw vErr('body', '没有可更新的字段');
    if (patch.status !== undefined && !PROJECT_STATUSES.includes(patch.status)) throw vErr('status', `status 只能是 ${PROJECT_STATUSES.join(' / ')}`);
    const cur = await this.store.getProject(id);
    const merged = { ...cur, ...patch };
    // 请求未携带 plannedChapters 时不做新规则校验（兼容旧数据里已有的 1 或 >100）；一旦提交就必须 ≥2 的整数
    const fields = await this._validateFields(merged, { validatePlanned: patch.plannedChapters !== undefined });
    const next = { ...fields, status: patch.status !== undefined ? patch.status : cur.status };
    return this.store.mutateProject(id, (project) => {
      Object.assign(project, next);
      return project;
    });
  }

  async get(id) {
    return this.store.getProject(id);
  }

  /** 详情：project + 统计 + outline 状态 + summary 概要。 */
  async detail(id) {
    const project = await this.store.getProject(id);
    const chapters = await this.store.getChapters(id);
    const outline = await this.store.getOutline(id).catch(() => null);
    const stats = computeProjectStats(chapters);
    return {
      project,
      stats,
      outline: { exists: Boolean(outline), confirmed: Boolean(outline?.confirmedAt), confirmedAt: outline?.confirmedAt || null, chapterCount: outline?.chapterCount ?? chapters.length },
    };
  }

  /** 列表摘要：cover 用前端派生（不存图片）；进度/状态/模式齐全。 */
  async list({ status, q, limit = 100, offset = 0 } = {}) {
    const all = await this.store.listProjects();
    const needle = q ? String(q).toLowerCase() : '';
    const items = [];
    for (const p of all) {
      if (status && p.status !== status) continue;
      if (needle && !`${p.title} ${p.inspiration} ${(p.tags || []).join(' ')} ${p.genre || ''}`.toLowerCase().includes(needle)) continue;
      const chapters = await this.store.getChapters(p.id).catch(() => []);
      const stats = computeProjectStats(chapters);
      const outline = await this.store.getOutline(p.id).catch(() => null);
      items.push({
        id: p.id, title: p.title, inspiration: p.inspiration, genre: p.genre, tags: p.tags,
        writingMode: p.writingMode, pacing: p.pacing, status: p.status,
        chapterLength: p.chapterLength, plannedChapters: p.plannedChapters,
        profileIds: p.profileIds, fanficSourceBookId: p.fanficSourceBookId,
        createdAt: p.createdAt, updatedAt: p.updatedAt,
        hasOutline: Boolean(outline), outlineConfirmed: Boolean(outline?.confirmedAt),
        totalChapters: stats.totalChapters, writtenChapters: stats.writtenChapters, doneChapters: stats.doneChapters,
        wordCount: stats.wordCount, progressPercent: stats.progressPercent,
      });
    }
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }

  async remove(id) {
    await this.store.deleteProject(id);
    return { deleted: true, id };
  }

  /**
   * 导出整部作品（仅导出已写章节；含书名、卷/章标题、正文）。
   * @param {string} id
   * @param {'txt'|'md'} format
   * @returns {Promise<{filename:string, content:string, contentType:string, chapters:number, wordCount:number}>}
   */
  /**
   * 导出全书（确定性代码，不调用 AI）：txt / md / mdzip（.md + images/ 的 ZIP）/ epub（EPUB 3）。
   * 只导出已写章节；TXT 中插图位置输出「[插图：图注]」占位；MD/EPUB 按项目图片库解析图片。
   * 返回 { filename, content? | buffer?, contentType, chapters, wordCount, imageCount }。
   */
  async exportProject(id, format = 'txt') {
    format = String(format || 'txt').toLowerCase();
    if (!EXPORT_FORMATS.includes(format)) throw vErr('format', 'format 只能是 txt / md / mdzip / epub');
    const project = await this.store.getProject(id);
    const chapters = await this.store.getChapters(id);
    const outline = await this.store.getOutline(id).catch(() => null);
    if (format === 'txt') return buildBookTxt({ project, outline, chapters });

    // 解析图片库（md / mdzip / epub 需要）
    const imagesById = new Map();
    if (this.imageLibrary) {
      try { for (const img of (await this.imageLibrary.list(id)).items) imagesById.set(img.id, img); } catch { /* 图片库读取失败时按无图处理 */ }
    }
    if (format === 'md') return buildBookMarkdown({ project, outline, chapters, imagesById });

    const imageBuffers = new Map();
    const written = writtenChapters(chapters);
    if (written.length === 0) throw vErr('format', '还没有已写章节，无法导出该格式（请先生成或保存至少一章正文）');
    const wantedFiles = new Set();
    for (const ch of written) {
      for (const m of extractImageRefs(ch.content || '')) {
        const img = m.scheme === 'img' ? imagesById.get(m.id) : null;
        if (img && img.file) wantedFiles.add(img.file);
      }
    }
    for (const file of wantedFiles) {
      const resolved = this.store.resolveImagePath(id, file);
      if (!resolved) continue;
      try { imageBuffers.set(file, await fsp.readFile(resolved)); } catch { /* 文件缺失：导出时跳过该图（MD 指向不存在文件/EPUB 退化为占位文本） */ }
    }
    if (format === 'mdzip') return buildMarkdownZip({ project, outline, chapters, imagesById, imageBuffers });
    return buildEpub({ project, outline, chapters, imagesById, imageBuffers, now: this.now() });
  }
}
