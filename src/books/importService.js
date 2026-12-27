import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { ZipError } from '../core/zip.js';
import { PLUGIN_REQUIRED_FORMATS } from './formatRegistry.js';
import { titleFromFilename } from './txtParser.js';

/**
 * 导入服务：把上传的原始字节按“格式注册表”路由到内置 TXT/EPUB 或插件格式，解析后写入书库。
 */
export class ImportService {
  /**
   * @param {object} deps
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {import('./formatRegistry.js').FormatRegistry} deps.formats
   * @param {object} [deps.logger]
   * @param {() => number} [deps.maxBytes] 返回当前大小上限（字节）
   */
  constructor({ bookStore, formats, logger, maxBytes = () => 50 * 1024 * 1024 }) {
    this.bookStore = bookStore;
    this.formats = formats;
    this.logger = logger;
    this.maxBytes = maxBytes;
  }

  /**
   * 导入一本书。
   * @param {object} input
   * @param {Buffer} input.buffer 原始文件字节
   * @param {string} input.filename 原始文件名（用于扩展名与默认书名）
   * @param {string} [input.format] 强制指定格式 id（省略则按扩展名）
   * @param {string} [input.title] 覆盖书名
   * @param {string} [input.author] 覆盖作者
   * @returns {Promise<object>} 新建的 meta
   */
  async importBook({ buffer, filename, format, title, author }) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError(ErrorCodes.IMPORT_FAILED, '上传的文件为空', { status: 400 });
    }
    const limit = this.maxBytes();
    if (buffer.length > limit) {
      throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `文件过大（${buffer.length} 字节），上限 ${limit} 字节`, { status: 413, details: { limit, size: buffer.length } });
    }
    const originalFilename = path.basename(String(filename || '未命名').replace(/[\\/]/g, '_')).slice(0, 255) || '未命名';
    const ext = path.extname(originalFilename).slice(1).toLowerCase();
    let fmt = null;
    if (format) {
      fmt = this.formats.getById(format) || this.formats.getByExtension(format);
      if (!fmt) throw new AppError(ErrorCodes.FORMAT_UNSUPPORTED, `未知格式：${format}`, { status: 415, details: { format } });
    } else {
      fmt = this.formats.getByExtension(ext);
    }
    if (!fmt) {
      const required = PLUGIN_REQUIRED_FORMATS.find((f) => f.extension === ext);
      if (required) {
        throw new AppError(ErrorCodes.FORMAT_PLUGIN_REQUIRED, required.message, {
          status: 415,
          details: { extension: ext, formatName: required.name, pluginId: required.pluginId, code: 'PLUGIN_REQUIRED' },
        });
      }
      throw new AppError(ErrorCodes.FORMAT_UNSUPPORTED, ext ? `不支持的书籍格式：.${ext}` : '无法识别文件格式（缺少扩展名）', {
        status: 415,
        details: { extension: ext, supported: this.formats.list().flatMap((f) => f.extensions) },
      });
    }

    let parsed;
    try {
      parsed = await fmt.parse(buffer, { filename: originalFilename, logger: this.logger });
    } catch (err) {
      if (isAppError(err)) throw err;
      if (err instanceof ZipError) {
        throw new AppError(ErrorCodes.EPUB_INVALID, `EPUB 解析失败：${err.message}`, { status: 400, cause: err });
      }
      throw new AppError(ErrorCodes.IMPORT_FAILED, `解析失败（${fmt.name}）：${err?.message || err}`, { status: 400, cause: err });
    }
    if (!parsed || !Array.isArray(parsed.chapters)) {
      throw new AppError(ErrorCodes.IMPORT_FAILED, `格式插件 ${fmt.id} 未返回 chapters 数组`, { status: 400 });
    }
    const chapters = parsed.chapters
      .filter((ch) => ch && typeof ch.content === 'string' && ch.content.trim().length > 0)
      .map((ch) => ({ title: String(ch.title || '').trim(), content: ch.content.replace(/\r\n?/g, '\n').trim() }));
    if (chapters.length === 0) {
      throw new AppError(ErrorCodes.IMPORT_FAILED, '未解析出任何有效章节内容', { status: 400 });
    }
    if (chapters.length > 10000) {
      throw new AppError(ErrorCodes.IMPORT_FAILED, '章节数量超过上限（10000）', { status: 400 });
    }

    const finalTitle = String(title ?? parsed.title ?? '').trim() || titleFromFilename(originalFilename);
    const finalAuthor = String(author ?? parsed.author ?? '').trim();
    const sourceExt = /^[a-z0-9]{1,12}$/.test(ext) ? ext : fmt.extensions[0];

    const meta = await this.bookStore.create({
      title: finalTitle,
      author: finalAuthor,
      format: fmt.id,
      formatName: fmt.name,
      pluginId: fmt.pluginId,
      extension: sourceExt,
      originalFilename,
      buffer,
      chapters,
      assets: Array.isArray(parsed.assets) ? parsed.assets : [],
      encoding: parsed.encoding || null,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : [],
    });
    this.logger?.info?.('书籍导入完成', { id: meta.id, format: fmt.id, chapters: meta.chapterCount, chars: meta.charCount });
    return meta;
  }

  /** 从本地文件导入（供演示数据/脚本使用）。 */
  async importFile(filePath, opts = {}) {
    const buffer = await fsp.readFile(filePath);
    return this.importBook({ buffer, filename: path.basename(filePath), ...opts });
  }
}
