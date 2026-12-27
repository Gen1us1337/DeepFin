/**
 * 口味分析分块：按章节顺序聚合约 6~10k 字/块，少量重叠。
 *  - 优先整章聚合；超过 maxChars 时在章节边界断块
 *  - 单章超过 maxChars 时按段落/句子切成多个小块
 *  - 除首块外，每块开头附加上一块末尾 overlapChars 字的上下文（少量重叠）
 *  - 块 id：block_1、block_2…；chapterId 形如「第 3 章 · 标题」或「第 3–5 章」
 */

/** 章节展示标签（用于 01 提示词里的 {chapter_id} 与块说明）。 */
export function chapterRef(index, title) {
  const t = String(title || '').trim();
  let extra = '';
  if (t && !new RegExp(`^第\\s*${index + 1}\\s*[章节回卷]`).test(t) && t !== '正文' && t !== '卷首') {
    extra = ` · ${t.length > 24 ? t.slice(0, 24) + '…' : t}`;
  }
  return `第 ${index + 1} 章${extra}`;
}

/** 把过长文本切成目标大小的片段（段落优先，其次句末标点，再硬切）。 */
function splitLongText(text, targetChars) {
  const paragraphs = String(text).split(/\n+/).map((p) => p.trim()).filter(Boolean);
  let pieces = [];
  let buf = '';
  const flush = () => { if (buf.trim()) pieces.push(buf.trim()); buf = ''; };
  for (const para of paragraphs) {
    if (para.length > targetChars * 1.2) {
      flush();
      let rest = para;
      while (rest.length > targetChars) {
        let cut = -1;
        for (let i = targetChars; i >= Math.floor(targetChars * 0.55); i--) {
          if (/[。！？!?；;…」”"]/.test(rest[i - 1] || '')) { cut = i; break; }
        }
        if (cut <= 0) cut = targetChars;
        pieces.push(rest.slice(0, cut).trim());
        rest = rest.slice(cut);
      }
      if (rest.trim()) buf = rest.trim();
      continue;
    }
    if (buf && buf.length + para.length + 1 > targetChars) flush();
    buf += (buf ? '\n' : '') + para;
  }
  flush();
  return pieces.length ? pieces : [String(text).trim()];
}

/**
 * 生成分块。
 * @param {Array<{index?:number, title?:string, content:string}>} chapters
 * @param {{targetChars?: number, maxChars?: number, overlapChars?: number}} [opts]
 * @returns {Array<{blockId:string, chapterId:string, chapterStart:number, chapterEnd:number, text:string, charCount:number}>}
 */
export function buildBlocks(chapters, { targetChars = 7000, maxChars = 10000, overlapChars = 350 } = {}) {
  const target = Math.max(500, Number(targetChars) || 7000);
  const max = Math.max(target, Number(maxChars) || 10000);
  const overlap = Math.max(0, Math.min(Number(overlapChars) || 0, Math.floor(target / 2)));
  const list = Array.isArray(chapters) ? chapters : [];
  const blocks = [];
  let prevTail = '';

  const pushBlock = ({ chapterStart, chapterEnd, chapterLabel, body }) => {
    const prefix = blocks.length > 0 && overlap > 0 && prevTail ? prevTail + '\n……\n' : '';
    const text = prefix + body;
    const blockId = `block_${blocks.length + 1}`;
    blocks.push({ blockId, chapterId: chapterLabel, chapterStart, chapterEnd, text, charCount: text.length });
    prevTail = body.slice(-overlap);
  };

  let i = 0;
  while (i < list.length) {
    const ch = list[i];
    const idx = Number.isInteger(ch.index) ? ch.index : i;
    const content = String(ch.content || '').trim();
    if (!content) { i++; continue; }
    const label = chapterRef(idx, ch.title);

    if (content.length > max) {
      // 单章过长：切成多块
      const pieces = splitLongText(content, target);
      for (const piece of pieces) pushBlock({ chapterStart: idx, chapterEnd: idx, chapterLabel: label, body: piece });
      i++;
      continue;
    }

    // 聚合连续章节
    const parts = [];
    let total = 0;
    let endIdx = idx;
    let firstIdx = idx;
    let firstLabel = label;
    while (i < list.length) {
      const c = list[i];
      const cIdx = Number.isInteger(c.index) ? c.index : i;
      const text = String(c.content || '').trim();
      if (!text) { i++; continue; }
      if (text.length > max) break; // 交给外层单章处理
      if (parts.length > 0 && total + text.length > max) break;
      parts.push(text);
      total += text.length;
      endIdx = cIdx;
      i++;
      if (total >= target) break;
    }
    if (parts.length === 0) continue; // 防御：不应发生
    const chapterLabel = firstIdx === endIdx ? firstLabel : `第 ${firstIdx + 1}–${endIdx + 1} 章`;
    pushBlock({ chapterStart: firstIdx, chapterEnd: endIdx, chapterLabel, body: parts.join('\n\n') });
  }
  return blocks;
}
