import { decodeEntities } from './xml.js';

const BLOCK_TAGS = 'p|div|section|article|h[1-6]|li|ul|ol|tr|table|blockquote|pre|hr|header|footer|aside|figure|figcaption|body';

/**
 * XHTML/HTML 片段转纯文本：保留段落/标题换行，去掉脚本、样式与标签。
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
  let s = String(html ?? '');
  // 移除注释、脚本、样式、head、svg
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<(script|style|head|svg|noscript)\b[\s\S]*?<\/\1\s*>/gi, '');
  s = s.replace(/<\?xml[\s\S]*?\?>/gi, '');
  s = s.replace(/<!DOCTYPE[^>]*>/gi, '');
  // <br> 与块级标签转换为换行
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(new RegExp(`</?(?:${BLOCK_TAGS})(?:\\s[^>]*)?>`, 'gi'), '\n');
  // 其余标签去掉
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');
  s = s.replace(/[ \t\f\v]+/g, ' ');
  s = s.replace(/ *\n */g, '\n');
  s = s.replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

/** 从 HTML 中提取第一个 h1/h2/h3 或 <title> 的文本作为标题。 */
export function extractHtmlTitle(html) {
  const s = String(html ?? '');
  for (const tag of ['h1', 'h2', 'h3', 'title']) {
    const m = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i').exec(s);
    if (m) {
      const text = decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (text) return text.slice(0, 120);
    }
  }
  return '';
}
