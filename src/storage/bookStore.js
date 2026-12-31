import fsp from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../core/ids.js';
import { atomicWriteFile, readJson, writeJson, ensureDir, removePath, exists } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { extractPlainText } from '../creation/contentMarkdown.js';

const BOOK_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ASSET_EXT_RE = /^(png|jpg|jpeg|gif|webp)$/i;

/**
 * 书籍数据仓库。
 * 目录布局：data/books/<id>/
 *   meta.json       元数据与状态
 *   source.<ext>    原始文件（原样保存）
 *   chapters.json   章节数组 [{id,index,title,content,charCount}]
 *   profile.json    单书口味档案（分析生成）
 *   extractions.json 分块抽取中间结果（调试/复用）
 *   report.md       可读报告
 *   vectors.json    该书例句向量清单（向量本体存 data/taste/examples.json）
 *   assets/<file>   导入 EPUB 时解析出的原书插图（PNG/JPG/GIF/WEBP，按魔数校验、大小/数量限额）
 *   assets.json     原书插图索引 {schemaVersion, assets:[{id,file,mime,size,originalName,caption}]}
 */
export class BookStore {
  constructor({ booksDir, lock, logger }) {
    this.booksDir = booksDir;
    this.lock = lock;
    this.logger = logger;
  }

  async init() {
    await ensureDir(this.booksDir);
  }

  _dir(id) {
    if (typeof id !== 'string' || !BOOK_ID_RE.test(id)) {
      throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
    }
    return path.join(this.booksDir, id);
  }

  async _requireMeta(id) {
    const meta = await readJson(path.join(this._dir(id), 'meta.json'), null);
    if (!meta) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
    return meta;
  }

  /**
   * 新建书籍记录（原始字节 + 章节 + meta 全部落盘）。
   * @param {object} input
   * @param {string} input.title
   * @param {string} input.author
   * @param {string} input.format 格式 id（txt/epub/插件格式 id）
   * @param {string} input.extension 小写扩展名
   * @param {string} input.originalFilename
   * @param {Buffer} input.buffer 原始文件字节
   * @param {Array<{title:string, content:string}>} input.chapters
   * @param {string} [input.encoding]
   * @param {string[]} [input.warnings]
   * @param {string|null} [input.pluginId]
   */
  async create(input) {
    const id = newId('b', 5);
    const dir = path.join(this.booksDir, id);
    const ts = new Date().toISOString();
    const safeExt = /^[a-z0-9]{1,12}$/.test(input.extension || '') ? input.extension : 'bin';
    const sourceFile = `source.${safeExt}`;
    const chapters = (input.chapters || []).map((ch, index) => {
      const content = String(ch.content ?? '').replace(/\r\n?/g, '\n').trim();
      return {
        id: `c${String(index + 1).padStart(4, '0')}`,
        index,
        title: String(ch.title || `第 ${index + 1} 章`).trim() || `第 ${index + 1} 章`,
        content,
        // 字数不含插图标记/图注（extractPlainText 去掉图片标记行）
        charCount: extractPlainText(content).replace(/\s+/g, '').length,
      };
    });
    const charCount = chapters.reduce((sum, ch) => sum + ch.charCount, 0);
    // 原书插图（EPUB 内置图片解析结果）：{id, file, data, mime, ext, originalName, caption}
    const assetsIn = Array.isArray(input.assets) ? input.assets : [];
    const assets = [];
    for (const a of assetsIn) {
      if (!a || !Buffer.isBuffer(a.data) || a.data.length === 0) continue;
      const assetId = String(a.id || '').trim();
      const ext = String(a.ext || '').toLowerCase();
      const file = String(a.file || '').trim();
      if (!ASSET_ID_RE.test(assetId) || !ASSET_EXT_RE.test(ext)) continue;
      if (!/^[A-Za-z0-9_.-]{3,90}$/.test(file) || file.includes('..') || file.includes('/') || file.includes('\\')) continue;
      if (assets.some((x) => x.id === assetId)) continue;
      assets.push({ id: assetId, file, mime: a.mime || null, ext: ext.toLowerCase(), size: a.data.length, originalName: String(a.originalName || '').slice(0, 120), caption: String(a.caption || '').slice(0, 120), data: a.data });
    }
    const meta = {
      id,
      title: String(input.title || '未命名').trim() || '未命名',
      author: String(input.author || '').trim(),
      format: input.format,
      formatName: input.formatName || input.format,
      pluginId: input.pluginId ?? null,
      extension: safeExt,
      originalFilename: input.originalFilename || `book.${safeExt}`,
      sourceFile,
      size: input.buffer.length,
      charCount,
      chapterCount: chapters.length,
      imageCount: assets.length,
      encoding: input.encoding || null,
      warnings: Array.isArray(input.warnings) ? input.warnings : [],
      importedAt: ts,
      updatedAt: ts,
      status: 'pending',
      sample: false,
      tags: [],
      analysis: { lastAnalyzedAt: null, supplement: '', model: null, overall: '', activeTaskId: null, lastError: null },
    };
    await ensureDir(dir);
    await atomicWriteFile(path.join(dir, sourceFile), input.buffer);
    await writeJson(path.join(dir, 'chapters.json'), chapters, { pretty: false });
    if (assets.length > 0) {
      const assetsDir = path.join(dir, 'assets');
      await ensureDir(assetsDir);
      for (const a of assets) {
        await atomicWriteFile(path.join(assetsDir, a.file), a.data);
        delete a.data;
      }
    }
    await writeJson(path.join(dir, 'assets.json'), { schemaVersion: 1, assets: assets.map(({ ext, ...rest }) => ({ ...rest, mime: rest.mime || null })) });
    await writeJson(path.join(dir, 'meta.json'), meta);
    return meta;
  }

  /** 原书插图索引（无插图返回空数组）。 */
  async getAssets(id) {
    const idx = await readJson(path.join(this._dir(id), 'assets.json'), null);
    return idx && Array.isArray(idx.assets) ? idx.assets : [];
  }

  /**
   * 读取受控原书插图：只允许 assets.json 白名单内的 assetId 对应文件（assets/<file>，扩展名白名单）。
   * @returns {Promise<null|{buffer:Buffer, mime:string, asset:object, fileName:string}>}
   */
  async readAsset(id, assetId) {
    if (typeof assetId !== 'string' || !ASSET_ID_RE.test(assetId)) return null;
    const assets = await this.getAssets(id);
    const asset = assets.find((a) => a && a.id === assetId);
    if (!asset || typeof asset.file !== 'string') return null;
    const base = path.basename(asset.file);
    if (base !== asset.file || !ASSET_EXT_RE.test(path.extname(base).slice(1))) return null;
    const root = path.resolve(this._dir(id), 'assets');
    const resolved = path.resolve(root, base);
    if (!resolved.startsWith(root + path.sep)) return null;
    try {
      const st = await fsp.stat(resolved);
      if (!st.isFile()) return null;
      const buffer = await fsp.readFile(resolved);
      const ext = path.extname(base).slice(1).toLowerCase();
      const mime = asset.mime || (ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
      return { buffer, mime, asset, fileName: base };
    } catch {
      return null;
    }
  }

  /** 更新 meta 字段（浅合并 analysis 子对象），返回新 meta。 */
  async updateMeta(id, patch) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      const meta = await this._requireMeta(id);
      const next = { ...meta, ...patch, updatedAt: new Date().toISOString() };
      if (patch.analysis) next.analysis = { ...meta.analysis, ...patch.analysis };
      await writeJson(path.join(dir, 'meta.json'), next);
      return next;
    });
  }

  async getMeta(id) {
    return this._requireMeta(id);
  }

  async list({ status, q } = {}) {
    let names = [];
    try { names = await fsp.readdir(this.booksDir, { withFileTypes: true }); } catch { names = []; }
    const metas = [];
    for (const ent of names) {
      if (!ent.isDirectory()) continue;
      try {
        const meta = await readJson(path.join(this.booksDir, ent.name, 'meta.json'), null);
        if (meta) metas.push(meta);
      } catch (err) {
        this.logger?.warn?.('跳过损坏的书籍目录', { id: ent.name, message: err?.message });
      }
    }
    let items = metas;
    if (status) items = items.filter((m) => m.status === status);
    if (q) {
      const needle = String(q).toLowerCase();
      items = items.filter((m) => `${m.title} ${m.author}`.toLowerCase().includes(needle));
    }
    items.sort((a, b) => String(b.importedAt).localeCompare(String(a.importedAt)));
    return items;
  }

  /** 读取完整章节数组（含正文）。 */
  async getChapters(id) {
    const dir = this._dir(id);
    const chapters = await readJson(path.join(dir, 'chapters.json'), null);
    if (!Array.isArray(chapters)) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
    return chapters;
  }

  /** 章节列表（不含正文，带摘要）。 */
  async listChapters(id, { offset = 0, limit = 100 } = {}) {
    const chapters = await this.getChapters(id);
    const slice = chapters.slice(offset, offset + limit);
    return {
      total: chapters.length,
      offset,
      limit,
      items: slice.map((c) => ({ id: c.id, index: c.index, title: c.title, charCount: c.charCount })),
    };
  }

  async getChapter(id, index) {
    const chapters = await this.getChapters(id);
    const chapter = chapters[index];
    if (!chapter) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index, chapterCount: chapters.length } });
    return chapter;
  }

  /** 重命名单章标题。 */
  async renameChapter(id, index, title) {
    const clean = String(title ?? '').trim();
    if (!clean || clean.length > 120) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节标题不能为空且不超过 120 字', { status: 400, details: { field: 'title' } });
    }
    return this.lock.run(`book:${id}`, async () => {
      const chapters = await this.getChapters(id);
      if (!chapters[index]) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index } });
      chapters[index] = { ...chapters[index], title: clean };
      await writeJson(path.join(this._dir(id), 'chapters.json'), chapters, { pretty: false });
      const meta = await this._requireMeta(id);
      meta.updatedAt = new Date().toISOString();
      await writeJson(path.join(this._dir(id), 'meta.json'), meta);
      return chapters[index];
    });
  }

  async delete(id) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      const meta = await readJson(path.join(dir, 'meta.json'), null);
      if (!meta) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
      await removePath(dir);
      return meta;
    });
  }

  async getProfile(id) {
    return readJson(path.join(this._dir(id), 'profile.json'), null);
  }

  async saveProfile(id, profile) {
    await writeJson(path.join(this._dir(id), 'profile.json'), profile);
    return profile;
  }

  async saveExtractions(id, extractions) {
    await writeJson(path.join(this._dir(id), 'extractions.json'), extractions);
  }

  async getExtractions(id) {
    return readJson(path.join(this._dir(id), 'extractions.json'), null);
  }

  /**
   * 逐章分析检查点：data/books/<id>/chapter-analyses.json
   * 结构：{schemaVersion:1, bookId, updatedAt, chapters:{ "<index>": {index, status, analyzedAt, model, batchWith?, result?, error?, cliche?} }}
   * 文件不存在返回空结构；损坏时抛错由调用方处理（不静默覆盖）。
   */
  async getChapterAnalyses(id) {
    const empty = { schemaVersion: 1, bookId: id, updatedAt: null, chapters: {} };
    const data = await readJson(path.join(this._dir(id), 'chapter-analyses.json'), null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return empty;
    return { ...empty, ...data, chapters: data.chapters && typeof data.chapters === 'object' && !Array.isArray(data.chapters) ? data.chapters : {} };
  }

  async saveChapterAnalyses(id, data) {
    const payload = { schemaVersion: 1, ...(data || {}), bookId: id, chapters: data?.chapters || {} };
    await writeJson(path.join(this._dir(id), 'chapter-analyses.json'), payload);
    return payload;
  }

  /** S1 文笔硬指标：data/books/<id>/styleMetrics.json（{schemaVersion, updatedAt, mode, overall, chapters:{index:metrics}}）。 */
  async getStyleMetrics(id) {
    return readJson(path.join(this._dir(id), 'styleMetrics.json'), null);
  }

  async saveStyleMetrics(id, data) {
    await writeJson(path.join(this._dir(id), 'styleMetrics.json'), { schemaVersion: 1, ...(data || {}), bookId: id });
    return data;
  }

  async saveReport(id, markdown) {
    await atomicWriteFile(path.join(this._dir(id), 'report.md'), markdown);
  }

  async getReport(id) {
    try {
      return await fsp.readFile(path.join(this._dir(id), 'report.md'), 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return null;
      throw err;
    }
  }

  async saveVectorsManifest(id, manifest) {
    await writeJson(path.join(this._dir(id), 'vectors.json'), manifest);
  }

  async hasBook(id) {
    return exists(path.join(this._dir(id), 'meta.json'));
  }

  /** 异步生成一份不落盘的完整快照（仅内部/测试用）。 */
  async snapshot(id) {
    const meta = await this.getMeta(id);
    const chapters = await this.getChapters(id);
    return { meta, chapters };
  }
}
