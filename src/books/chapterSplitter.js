/**
 * TXT 章节切分：
 *  - 识别「第X章/卷/节/回/部/篇/集」、Chapter N、序章/楔子/番外等标题行
 *  - 没有标题行时按长度回退切分（按段落边界，尽量不切断段落）
 *  - 超长单章可再按长度细分
 */

const CN_NUM = '0-9０-９零〇一二三四五六七八九十百千万两';
const HEADING_PATTERNS = [
  new RegExp(`^第\\s*[${CN_NUM}]+\\s*[章卷节回部篇集](?:[\\s　:：、.．·\\-—]+.{0,32})?$`),
  /^chapter\s*(?:\d+|[ivxlcdm]+)(?:[\s:：.\-—]+.{0,32})?$/i,
  /^(?:序章|序言|楔子|引子|前言|后记|尾声|终章|番外)(?:[\s　:：、.．·\-—]+.{0,30})?$/,
  /^\d{1,3}[、.．]\s*\S.{0,28}$/,
];

/**
 * 判断一行是否为章节标题。
 * @param {string} line
 * @returns {{title:string}|null}
 */
export function matchChapterHeading(line) {
  const trimmed = String(line).trim().replace(/^[#\s]+/, '');
  if (!trimmed || trimmed.length > 40) return null;
  // 标题行一般不含句读标点（避免把正文句子误判为标题）
  if (/[。，；]/.test(trimmed)) return null;
  for (const re of HEADING_PATTERNS) {
    if (re.test(trimmed)) return { title: trimmed };
  }
  return null;
}

/**
 * 按长度切分（段落边界优先）。返回 [{title, content}]。
 * @param {string} text
 * @param {number} chunkChars 每块目标字符数
 * @param {string} baseTitle 基础标题；多块时追加「（1）」等
 */
export function splitByLength(text, chunkChars = 3000, baseTitle = '正文') {
  const normalized = String(text).replace(/\r\n?/g, '\n').trim();
  if (!normalized) return [];
  if (normalized.length <= chunkChars) return [{ title: baseTitle, content: normalized }];

  const paragraphs = normalized.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const pieces = [];
  let buf = '';
  const flush = () => {
    const content = buf.trim();
    if (content) pieces.push(content);
    buf = '';
  };
  for (const para of paragraphs) {
    // 超长段落：在句末标点处尽量断开
    if (para.length > chunkChars * 1.2) {
      flush();
      let rest = para;
      while (rest.length > chunkChars) {
        let cut = -1;
        for (let i = chunkChars; i >= Math.floor(chunkChars * 0.6); i--) {
          if (/[。！？!?；;…」”"]/.test(rest[i - 1] || '')) { cut = i; break; }
        }
        if (cut <= 0) cut = chunkChars;
        pieces.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut);
      }
      buf = rest;
      continue;
    }
    if (buf.length > 0 && buf.length + para.length + 1 > chunkChars) flush();
    buf += (buf ? '\n' : '') + para;
  }
  flush();
  if (pieces.length <= 1) return [{ title: baseTitle, content: pieces[0] || normalized }];
  return pieces.map((content, i) => ({ title: `${baseTitle}（${i + 1}）`, content }));
}

/**
 * 把整本 TXT 文本切分为章节数组。
 * @param {string} text
 * @param {{fallbackChunkChars?: number, fallbackThreshold?: number, subdivideOver?: number}} [opts]
 * @returns {{chapters: Array<{title:string, content:string}>, usedHeadings: boolean, headingCount: number}}
 */
export function splitChapters(text, { fallbackChunkChars = 3000, fallbackThreshold = 6000, subdivideOver = 15000 } = {}) {
  const normalized = String(text).replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '').trim();
  if (!normalized) return { chapters: [], usedHeadings: false, headingCount: 0 };

  const lines = normalized.split('\n');
  /** @type {{title:string, lines:string[], hasHeading:boolean}[]} */
  const groups = [];
  let current = null;
  const preambleLines = [];

  for (const line of lines) {
    const heading = matchChapterHeading(line);
    if (heading) {
      current = { title: heading.title, lines: [], hasHeading: true };
      groups.push(current);
    } else if (current) {
      current.lines.push(line);
    } else {
      preambleLines.push(line);
    }
  }

  if (groups.length === 0) {
    // 完全没有标题行 → 回退按长度
    if (normalized.length <= fallbackThreshold) {
      return { chapters: [{ title: '正文', content: normalized }], usedHeadings: false, headingCount: 0 };
    }
    const parts = splitByLength(normalized, fallbackChunkChars, '正文');
    return {
      chapters: parts.map((p, i) => ({ title: parts.length > 1 ? `第 ${i + 1} 部分` : p.title, content: p.content })),
      usedHeadings: false,
      headingCount: 0,
    };
  }

  const chapters = [];
  const preamble = preambleLines.join('\n').trim();
  if (preamble) chapters.push({ title: '卷首', content: preamble, synthesized: true });

  for (const group of groups) {
    const content = group.lines.join('\n').trim();
    if (!content) continue; // 空标题章节（如目录行）直接丢弃
    if (content.length > subdivideOver) {
      const parts = splitByLength(content, fallbackChunkChars, group.title);
      for (const p of parts) chapters.push({ title: p.title, content: p.content });
    } else {
      chapters.push({ title: group.title, content });
    }
  }

  if (chapters.length === 0) {
    return { chapters: splitByLength(normalized, fallbackChunkChars, '正文'), usedHeadings: false, headingCount: groups.length };
  }
  return { chapters, usedHeadings: true, headingCount: groups.length };
}
