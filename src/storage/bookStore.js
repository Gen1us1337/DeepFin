import fsp from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../core/ids.js';
import { atomicWriteFile, readJson, writeJson, ensureDir, removePath, exists } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';

const BOOK_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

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
    const chapters = (input.chapters || []).map((ch, index) => ({
      id: `c${String(index + 1).padStart(4, '0')}`,
      index,
      title: String(ch.title || `第 ${index + 1} 章`).trim() || `第 ${index + 1} 章`,
      content: String(ch.content ?? '').replace(/\r\n?/g, '\n').trim(),
      charCount: String(ch.content ?? '').replace(/\s+/g, '').length,
    }));
    const charCount = chapters.reduce((sum, ch) => sum + ch.charCount, 0);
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
    await writeJson(path.join(dir, 'meta.json'), meta);
    return meta;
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
