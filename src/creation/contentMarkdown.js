/**
 * 章节正文的“扩展 Markdown 图片标记”工具（纯函数，无 IO、无 AI）。
 *
 * 存储格式：正文仍是 Markdown 文本，插图以独占一行的标记表示：
 *   ![图注](img:<projectImageId>){width=small|medium|large}   ← 作品图片库（项目 images.json）里的图片
 *   ![图注](asset:<bookAssetId>){width=small|medium|large}   ← 导入 EPUB 时解析出的原书插图（仅参考书章节使用）
 * 说明：
 *  - 标记必须独占一行（前后空白可有）；图片不计入正文字数（countContentWords 先抽取纯文本再去空白计数）；
 *  - 发往 LLM 的正文、口味分析、一致性自检、摘要全部使用纯文本（extractPlainText 去掉标记行）；
 *  - 导出 TXT 时标记行输出「[插图：图注]」（无图注则「[插图]」）；Markdown/EPUB 导出由导出模块按图片库解析成真实图片。
 */

export const IMAGE_MARKER_RE = /^\s*!\[([^\]\r\n]*)\]\((img|asset):([A-Za-z0-9_-]{1,80})\)(?:\s*\{width=(small|medium|large)\})?\s*$/;
const IMAGE_LIKE_RE = /^\s*!\[[^\]]*\]\((?:img|asset):[^)]*\)/;
export const IMAGE_WIDTHS = Object.freeze(['small', 'medium', 'large']);
export const MAX_CAPTION_LENGTH = 120;

/** 清洗图注文本（去掉换行/方括号，压缩空白，≤120 字）。 */
export function sanitizeImageCaption(value, max = MAX_CAPTION_LENGTH) {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** 规范化插图宽度（非法值回落 medium）。 */
export function normalizeImageWidth(width) {
  return IMAGE_WIDTHS.includes(width) ? width : 'medium';
}

/**
 * 尝试把一行解析为图片块。
 * @param {string} line
 * @returns {null | {caption:string, scheme:'img'|'asset', id:string, width:'small'|'medium'|'large'}}
 */
export function parseImageLine(line) {
  const m = IMAGE_MARKER_RE.exec(String(line ?? ''));
  if (!m) return null;
  return { caption: sanitizeImageCaption(m[1]), scheme: m[2], id: m[3], width: normalizeImageWidth(m[4]) };
}

/** 是否“看起来像”图片标记行（用于清理语法损坏/已失效的标记）。 */
export function isImageLikeLine(line) {
  return IMAGE_LIKE_RE.test(String(line ?? ''));
}

/** 把图片块格式化为规范标记行。 */
export function formatImageMarker({ caption = '', scheme = 'img', id, width = 'medium' }) {
  return `![${sanitizeImageCaption(caption)}](${scheme}:${id}){width=${normalizeImageWidth(width)}}`;
}

/**
 * 规范化正文（图片标记校验 + 清理）：
 *  - 行内 CRLF→LF；图片标记必须规范为格式一致的独占一行；
 *  - 非法/失效标记行被清理（img: 需在 validImageIds 中；asset: 需在 validAssetIds 中或未提供校验集合）；
 *  - 不存在/未知 scheme 的图片标记行也清理；连续空行折叠为最多一个空行；首尾空白去除。
 * @param {string} content
 * @param {{validImageIds?:Set<string>|string[]|null, validAssetIds?:Set<string>|string[]|null, keepSchemes?:('img'|'asset')[]}} [opts]
 *   validImageIds=null 表示不校验（只规范化）；Set/数组表示白名单，不在白名单的标记被清理。
 * @returns {{content:string, removed:number, images:Array<{caption:string,scheme:string,id:string,width:string}>}}
 */
export function normalizeContentWithImages(content, { validImageIds = null, validAssetIds = null, keepSchemes = ['img', 'asset'] } = {}) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const imgSet = validImageIds === null || validImageIds === undefined ? null : (validImageIds instanceof Set ? validImageIds : new Set(validImageIds));
  const assetSet = validAssetIds === null || validAssetIds === undefined ? null : (validAssetIds instanceof Set ? validAssetIds : new Set(validAssetIds));
  const lines = [];
  const images = [];
  let removed = 0;
  for (const line of raw.split('\n')) {
    if (isImageLikeLine(line)) {
      const parsed = parseImageLine(line);
      let ok = Boolean(parsed) && keepSchemes.includes(parsed.scheme);
      if (ok && parsed.scheme === 'img' && imgSet && !imgSet.has(parsed.id)) ok = false;
      if (ok && parsed.scheme === 'asset' && assetSet && !assetSet.has(parsed.id)) ok = false;
      if (!ok) { removed++; continue; }
      images.push(parsed);
      lines.push(formatImageMarker(parsed));
      continue;
    }
    lines.push(line.replace(/[ \t]+$/g, ''));
  }
  // 折叠连续空行为最多 1 个空行，去掉首尾空行
  const out = [];
  for (const line of lines) {
    if (line.trim() === '') {
      if (out.length === 0) continue;
      if (out[out.length - 1] === '') continue;
      out.push('');
    } else {
      out.push(line);
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return { content: out.join('\n').trim(), removed, images };
}

/**
 * 抽取纯文本（去掉所有图片标记行）——用于 LLM 提示词、自检、摘要、搜索与字数统计。
 * 文本行内容不改写，只去掉图片标记行并折叠空行。
 */
export function extractPlainText(content) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  for (const line of raw.split('\n')) {
    if (parseImageLine(line) || isImageLikeLine(line)) continue;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** 正文（去空白）字数：不包含图片标记与图注。 */
export function countContentWords(content) {
  return extractPlainText(content).replace(/\s+/g, '').length || 0;
}

/** 提取所有图片标记（按出现顺序）。 */
export function extractImageRefs(content) {
  const out = [];
  for (const line of String(content ?? '').split(/\r?\n/)) {
    const p = parseImageLine(line);
    if (p) out.push(p);
  }
  return out;
}

/** 是否含有图示（任一图片标记）。 */
export function hasImageMarkers(content) {
  return extractImageRefs(content).length > 0;
}

/** 是否有可视为“已写”的内容（纯文本或有效图片标记）。 */
export function hasRenderableContent(content) {
  const s = String(content ?? '');
  return Boolean(s.trim()) && (extractPlainText(s).length > 0 || hasImageMarkers(s));
}

/**
 * 逐行替换图片标记（用于导出/渲染）；fn(parsed) 返回字符串（可含多行）。
 * 文本行原样保留；无法解析的图片样式行原样保留。
 */
export function mapImageMarkers(content, fn) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const out = [];
  for (const line of raw.split('\n')) {
    const p = parseImageLine(line);
    if (p) out.push(String(fn(p, line) ?? ''));
    else out.push(line);
  }
  return out.join('\n');
}

/** 纯文本模式：图片标记行转为「[插图：图注]」或「[插图]」。 */
export function imagePlaceholder(marker) {
  return marker.caption ? `[插图：${marker.caption}]` : '[插图]';
}

/** TXT 导出正文：图片位置用占位符。 */
export function toTxtContent(content) {
  return mapImageMarkers(content, (m) => imagePlaceholder(m))
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * 清理非独立行的“行内图片标记”（模型/用户可能把标记写在段落中）：
 * 把行内 `![...](img:...){width=...}` 提取为独立块（置于该行之后），方便编辑器与导出一致处理。
 */
export function explodeInlineImageMarkers(content) {
  const raw = String(content ?? '').replace(/\r\n?/g, '\n');
  const inlineRe = /!\[([^\]\r\n]*)\]\((img|asset):([A-Za-z0-9_-]{1,80})\)(?:\s*\{width=(small|medium|large)\})?/g;
  const out = [];
  for (const line of raw.split('\n')) {
    if (parseImageLine(line)) { out.push(line); continue; }
    if (!/!\[[^\]\r\n]*\]\((?:img|asset):/.test(line)) { out.push(line); continue; }
    inlineRe.lastIndex = 0;
    const markers = [];
    const text = line.replace(inlineRe, (_all, cap, scheme, id, width) => {
      markers.push(formatImageMarker({ caption: cap, scheme, id, width }));
      return '';
    }).replace(/[ \t]+$/g, '');
    if (text.trim()) out.push(text);
    for (const m of markers) out.push(m);
  }
  return out.join('\n');
}

/**
 * AI 改写/扩写/润色后保留原有插图：把原正文里有效的图片标记重新插入到结果末尾（每行一个），
 * 让用户不丢图；后续可在章节编辑模式里调整位置。
 * @returns {string}
 */
export function preserveImagesAfterEdit(newContent, oldContent) {
  const markers = [];
  for (const line of String(oldContent ?? '').split(/\r?\n/)) {
    const p = parseImageLine(line);
    if (p) markers.push(formatImageMarker(p));
  }
  if (markers.length === 0) return newContent;
  const existing = new Set();
  for (const line of String(newContent ?? '').split(/\r?\n/)) {
    const p = parseImageLine(line);
    if (p) existing.add(formatImageMarker(p));
  }
  const missing = markers.filter((m) => !existing.has(m));
  if (missing.length === 0) return newContent;
  return `${String(newContent ?? '').trim()}\n\n${missing.join('\n')}`.trim();
}
