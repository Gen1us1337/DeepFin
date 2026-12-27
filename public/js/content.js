/**
 * 前端章节正文工具（与后端 src/creation/contentMarkdown.js 规则保持一致；纯函数）：
 * 正文是扩展 Markdown，插图独占一行：`![图注](img:<imageId>){width=small|medium|large}`（项目图片库）或
 * `![图注](asset:<assetId>){width=medium}`（导入 EPUB 的原书插图，仅参考书章节使用）。
 * - parseBlocks：拆成 [{type:'text', text}] / [{type:'image', scheme, id, caption, width}]（段落以空行分隔）；
 * - serializeBlocks：把编辑块还原为规范正文；
 * - plainTextOf / countWordsOf：去掉图片标记后的纯文本与字数（图片与图注不计字数）；
 * - toTxtBody：TXT 导出时图片位置用「[插图：图注]」占位。
 */
export const IMG_LINE_RE = /^\s*!\[([^\]\r\n]*)\]\((img|asset):([A-Za-z0-9_-]{1,80})\)(?:\s*\{width=(small|medium|large)\})?\s*$/;

export function parseImageLine(line) {
  const m = IMG_LINE_RE.exec(String(line ?? ''));
  if (!m) return null;
  return { caption: cleanCaption(m[1]), scheme: m[2], id: m[3], width: ['small', 'medium', 'large'].includes(m[4]) ? m[4] : 'medium' };
}

export function cleanCaption(value, max = 120) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function formatMarker({ caption = '', scheme = 'img', id, width = 'medium' }) {
  return `![${cleanCaption(caption)}](${scheme}:${id}){width=${['small', 'medium', 'large'].includes(width) ? width : 'medium'}}`;
}

/** 段落块：图片标记独占一块；其余按空行分隔为文本块（块内换行保留）。 */
export function parseBlocks(content) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const blocks = [];
  let buf = [];
  const flush = () => {
    if (buf.length === 0) return;
    const text = buf.join('\n').replace(/^\n+|\n+$/g, '');
    buf = [];
    if (text.trim()) blocks.push({ type: 'text', text });
  };
  for (const line of raw.split('\n')) {
    const img = parseImageLine(line);
    if (img) { flush(); blocks.push({ type: 'image', ...img }); continue; }
    if (line.trim() === '') { flush(); continue; }
    buf.push(line);
  }
  flush();
  return blocks;
}

export function serializeBlocks(blocks) {
  const parts = [];
  for (const b of blocks || []) {
    if (!b) continue;
    if (b.type === 'image') parts.push(formatMarker(b));
    else if (b.type === 'text') {
      const t = String(b.text || '').replace(/\r\n?/g, '\n').trim();
      if (t) parts.push(t);
    }
  }
  return parts.join('\n\n').trim();
}

export function plainTextOf(content) {
  return String(content ?? '').replace(/\r\n?/g, '\n').split('\n').filter((l) => !parseImageLine(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function countWordsOf(content) {
  return plainTextOf(content).replace(/\s+/g, '').length;
}

/** TXT 正文：图片标记 →「[插图：图注]」/「[插图]」。 */
export function toTxtBody(content) {
  return String(content ?? '').replace(/\r\n?/g, '\n').split('\n').map((line) => {
    const m = parseImageLine(line);
    if (!m) return line;
    return m.caption ? `[插图：${m.caption}]` : '[插图]';
  }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 渲染阅读视图（项目图片）：返回 HTML 字符串；所有文本转义。imgUrl(scheme,id) 返回图片 URL 或空串。 */
export function renderProjectContentHtml(content, { imgUrl, esc }) {
  const blocks = parseBlocks(content);
  if (blocks.length === 0) return '';
  return blocks.map((b) => {
    if (b.type === 'image') {
      const url = imgUrl(b.scheme, b.id);
      const cap = b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : '';
      if (!url) return `<p class="ce-missing">[插图${b.caption ? `：${esc(b.caption)}` : ''}]</p>`;
      return `<figure class="ce-figure width-${b.width}"><img src="${esc(url)}" alt="${esc(b.caption || '插图')}" loading="lazy">${cap}</figure>`;
    }
    return `<p class="ce-p">${esc(b.text).replace(/\n/g, '<br>')}</p>`;
  }).join('\n');
}

/** 参考书章节（asset: 原书插图）：把插图标记渲染为图片块；纯文本转义。 */
export function renderBookChapterHtml(content, { assetUrl, esc, maxChars = 0 }) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  let textCount = 0;
  let truncated = false;
  for (const line of raw.split('\n')) {
    const m = parseImageLine(line);
    if (m) {
      const url = m.scheme === 'asset' ? assetUrl(m.id) : '';
      if (url) {
        const cap = m.caption ? `<figcaption>${esc(m.caption)}</figcaption>` : '';
        out.push(`<figure class="ce-figure width-${m.width}"><img src="${esc(url)}" alt="${esc(m.caption || '原书插图')}" loading="lazy">${cap}</figure>`);
      }
      continue;
    }
    const t = line.trim();
    if (!t) continue;
    if (maxChars > 0) {
      const remain = maxChars - textCount;
      if (remain <= 0) { truncated = true; break; }
      if (t.length > remain) {
        // 超过预览长度的部分仍允许完整显示最后一段？为了预览可读性：当前段落不截断，只停止后续段落
        out.push(`<p class="ce-p">${esc(t).replace(/\n/g, '<br>')}</p>`);
        textCount += t.length;
        truncated = true;
        break;
      }
    }
    out.push(`<p class="ce-p">${esc(t).replace(/\n/g, '<br>')}</p>`);
    textCount += t.length;
  }
  return { html: out.join('\n'), truncated, textChars: textCount };
}
