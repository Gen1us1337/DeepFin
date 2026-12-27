import path from 'node:path';
import { decodeTextBuffer } from './encoding.js';
import { splitChapters } from './chapterSplitter.js';
import { AppError, ErrorCodes } from '../core/errors.js';

/**
 * 从文本开头尝试识别「书名：xxx」「作者：xxx」元信息。
 */
export function sniffMetadata(text) {
  const head = String(text).slice(0, 1500);
  const meta = {};
  const title = /^\s*(?:书名|作品名|标题)\s*[:：]\s*(.{1,60})$/m.exec(head);
  if (title) meta.title = title[1].trim();
  const author = /^\s*(?:作者|著者)\s*[:：]\s*(.{1,40})$/m.exec(head);
  if (author) meta.author = author[1].trim();
  return meta;
}

/** 从文件名推导书名（去扩展名与常见后缀）。 */
export function titleFromFilename(filename) {
  const base = path.basename(String(filename || '未命名'), path.extname(String(filename || '')));
  return base.replace(/[_\s-]*(全本|完整版|精校版|txt|epub)$/i, '').trim() || '未命名';
}

/**
 * 解析 TXT 书籍。
 * @param {Buffer} buffer
 * @param {{filename?: string, options?: object}} [ctx]
 * @returns {{title?: string, author?: string, chapters: Array<{title:string, content:string}>, encoding: string, warnings: string[]}}
 */
export function parseTxt(buffer, ctx = {}) {
  if (!buffer || buffer.length === 0) {
    throw new AppError(ErrorCodes.IMPORT_FAILED, 'TXT 文件为空', { status: 400 });
  }
  const { text, encoding, confidence } = decodeTextBuffer(buffer);
  if (!text.trim()) {
    throw new AppError(ErrorCodes.IMPORT_FAILED, 'TXT 文件没有可读文本（可能编码不受支持或内容为空）', { status: 400 });
  }
  const { chapters, usedHeadings } = splitChapters(text);
  if (chapters.length === 0) {
    throw new AppError(ErrorCodes.IMPORT_FAILED, 'TXT 未能解析出任何章节', { status: 400 });
  }
  const meta = sniffMetadata(text);
  const warnings = [];
  if (confidence === 'fallback') warnings.push(`编码识别为回退方案（${encoding}），部分字符可能乱码`);
  if (!usedHeadings) warnings.push('未识别到章节标题，已按长度回退切分');
  return {
    title: meta.title || titleFromFilename(ctx.filename),
    author: meta.author || '',
    chapters,
    encoding,
    warnings,
  };
}
