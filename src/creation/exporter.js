/**
 * 作品导出器（确定性代码，不调用任何模型）：单章 TXT / 全书 TXT / Markdown / Markdown+图片 ZIP / EPUB 3。
 *
 * 输入为项目、章节数组（正文为扩展 Markdown，插图以独占一行的 `![图注](img:<id>){width=...}` 标记）与图片映射；
 * 输出内存字符串/Buffer，由路由层写响应头。插图：
 *  - TXT：标记行 →「[插图：图注]」/「[插图]」；
 *  - Markdown：`![图注](images/<file>)`（ZIP 时同时打包 images/ 下的图片）；
 *  - EPUB 3：XHTML `<figure><img src="images/<file>"/><figcaption>…</figcaption></figure>`，含 nav.xhtml + toc.ncx + content.opf。
 */
import crypto from 'node:crypto';
import { createZip, crc32 } from '../core/zip.js';
import {
  parseImageLine, toTxtContent, countContentWords, extractImageRefs, hasRenderableContent, extractPlainText, sanitizeImageCaption,
} from './contentMarkdown.js';

export const EXPORT_FORMATS = Object.freeze(['txt', 'md', 'mdzip', 'epub']);

function pad3(n) { return String(n).padStart(3, '0'); }

/** 文件名安全化（去掉路径分隔符/控制字符，限长）。 */
export function safeFileBase(title, fallback = '作品', max = 60) {
  const s = String(title ?? '').replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, max).replace(/[. ]+$/g, '');
  return s || fallback;
}

/** 章标题（用于正文/目录）：`第 N 章 标题`。 */
export function chapterHeading(chapter) {
  return `第 ${Number(chapter.index) + 1} 章 ${chapter.title || ''}`.trim();
}

/** XHTML/XML 文本转义（含引号）。 */
export function escapeXml(value) {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** 章节在目录中的序号/标题（用于文件名）。 */
export function chapterFileBase(chapter) {
  return `第${pad3(Number(chapter.index) + 1)}章-${safeFileBase(chapter.title || '未命名', '未命名', 60)}`;
}

function countMarkers(content) { return extractImageRefs(content).length; }

/** 有可导出内容的章节（含纯正文或有效图片标记）。 */
export function writtenChapters(chapters = []) {
  return (chapters || []).filter((c) => hasRenderableContent(c?.content || ''));
}

/**
 * 单章 TXT 导出。
 * @returns {{filename:string, content:string, contentType:string, wordCount:number, imageCount:number, chapters:number}}
 */
export function buildChapterTxt({ project, chapter }) {
  const body = toTxtContent(chapter.content || '');
  const heading = chapterHeading(chapter);
  const content = `${heading}\n\n${body}${body ? '\n' : ''}`.replace(/\n{3,}/g, '\n\n');
  return {
    filename: `${chapterFileBase(chapter)}.txt`,
    content,
    contentType: 'text/plain; charset=utf-8',
    wordCount: countContentWords(chapter.content || ''),
    imageCount: countMarkers(chapter.content || ''),
    chapters: 1,
  };
}

/** 按卷分组（无大纲时每章单独一组，组标题为空）。返回 [{title, chapters}]。 */
function groupByVolumes(outline, chapters) {
  const written = writtenChapters(chapters);
  const byId = new Map(written.map((c) => [c.id, c]));
  const groups = [];
  if (outline && Array.isArray(outline.volumes) && outline.volumes.length) {
    const used = new Set();
    for (const vol of outline.volumes) {
      const chs = [];
      for (const oc of vol.chapters || []) {
        const full = byId.get(oc.id);
        if (full) { chs.push(full); used.add(full.id); }
      }
      if (chs.length) groups.push({ title: String(vol.title || '正文').trim() || '正文', chapters: chs });
    }
    const rest = written.filter((c) => !used.has(c.id));
    if (rest.length) groups.push({ title: '', chapters: rest });
  } else {
    for (const c of written) groups.push({ title: '', chapters: [c] });
  }
  return groups;
}

function bookStats(chapters, written) {
  return {
    chapters: written.length,
    wordCount: written.reduce((n, c) => n + countContentWords(c.content || ''), 0),
    imageCount: written.reduce((n, c) => n + countMarkers(c.content || ''), 0),
  };
}

/** 全书 TXT（含书名、卷/章标题；只导出已写章节；插图位置输出占位）。 */
export function buildBookTxt({ project, outline, chapters }) {
  const written = writtenChapters(chapters);
  const groups = groupByVolumes(outline, chapters);
  const lines = [`《${project.title}》`, ''];
  for (const g of groups) {
    if (g.title) lines.push(g.title, '');
    for (const ch of g.chapters) {
      lines.push(chapterHeading(ch), '', toTxtContent(ch.content || ''), '');
    }
  }
  const content = lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
  const stats = bookStats(chapters, written);
  return { filename: `${safeFileBase(project.title)}.txt`, content, contentType: 'text/plain; charset=utf-8', ...stats };
}

/** 图片解析器：marker → 图片记录（来自图片库映射 Map<imageId,{file,mime,id}>） */
function resolveImageMarker(marker, imagesById) {
  if (marker.scheme !== 'img' || !imagesById) return null;
  const img = imagesById.get(marker.id);
  return img && img.file ? img : null;
}

/** 全书 Markdown（单文件；图片指向 `images/<file>`，需与图片文件同目录使用）。 */
export function buildBookMarkdown({ project, outline, chapters, imagesById = new Map() }) {
  const groups = groupByVolumes(outline, chapters);
  const lines = [`# 《${project.title}》`, ''];
  for (const g of groups) {
    if (g.title) lines.push(`## ${g.title}`, '');
    for (const ch of g.chapters) {
      const body = String(ch.content || '').split(/\r?\n/).map((line) => {
        const marker = parseImageLine(line);
        if (!marker) return line;
        const img = resolveImageMarker(marker, imagesById);
        if (!img) return marker.caption ? `[插图：${marker.caption}]` : '[插图]';
        const alt = marker.caption.replace(/\[/g, '（').replace(/\]/g, '）');
        return `![${alt}](images/${encodeURIComponent(img.file)})`;
      }).join('\n').replace(/\n{3,}/g, '\n\n').trim();
      lines.push(`### ${chapterHeading(ch)}`, '', body, '');
    }
  }
  const written = writtenChapters(chapters);
  const stats = bookStats(chapters, written);
  return { filename: `${safeFileBase(project.title)}.md`, content: lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n', contentType: 'text/markdown; charset=utf-8', ...stats };
}

/**
 * 全书 Markdown + 图片 ZIP：`<书名>.md` + `images/<file>`（只包含正文引用到且存在的图片）。
 * @returns {{buffer:Buffer, filename:string, contentType:string, chapters:number, wordCount:number, imageCount:number}}
 */
export function buildMarkdownZip({ project, outline, chapters, imagesById = new Map(), imageBuffers = new Map() }) {
  const md = buildBookMarkdown({ project, outline, chapters, imagesById });
  const files = [{ name: `${safeFileBase(project.title)}.md`, data: Buffer.from(md.content, 'utf8') }];
  const added = new Set();
  for (const ch of writtenChapters(chapters)) {
    for (const m of extractImageRefs(ch.content || '')) {
      const img = resolveImageMarker(m, imagesById);
      if (!img || added.has(img.file)) continue;
      const buf = imageBuffers.get(img.file);
      if (!buf) continue;
      added.add(img.file);
      files.push({ name: `images/${img.file}`, data: buf });
    }
  }
  const buffer = createZip(files);
  return {
    buffer, filename: `${safeFileBase(project.title)}-Markdown.zip`, contentType: 'application/zip',
    chapters: md.chapters, wordCount: md.wordCount, imageCount: md.imageCount,
  };
}

const EPUB_CSS = `body{font-family:"Noto Serif CJK SC","Source Han Serif SC","Songti SC","SimSun",serif;line-height:1.8;margin:0 5%;color:#1f2937;}
h1{font-size:1.35em;margin:1.2em 0 0.8em;line-height:1.4;}
p{margin:0 0 0.85em;text-indent:2em;text-align:justify;}
figure.illustration{margin:1.2em 0;text-align:center;page-break-inside:avoid;}
figure.illustration img{max-width:100%;height:auto;}
figure.width-small img{max-width:40%;}
figure.width-medium img{max-width:70%;}
figure.width-large img{max-width:100%;}
figcaption{font-size:0.85em;color:#6b7280;margin-top:0.4em;text-indent:0;}
p.figure-missing{text-align:center;color:#6b7280;font-size:0.9em;text-indent:0;}
nav ol{list-style:none;padding-left:1em;}nav>ol{padding-left:0;}nav a{text-decoration:none;color:#1f2937;}
`;

function epubUuid(projectId) {
  const h = crypto.createHash('sha1').update(`deepfin:${projectId}`).digest('hex');
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function mimeForFile(file, fallback = 'image/jpeg') {
  const ext = String(file || '').split('.').pop().toLowerCase();
  return ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : fallback;
}

function chapterXhtml(chapter, imagesById) {
  const blocks = [];
  const raw = String(chapter.content || '').replace(/\r\n?/g, '\n');
  let para = [];
  const flush = () => {
    if (para.length === 0) return;
    const lines = para.map((l) => l.trim()).filter(Boolean);
    para = [];
    if (lines.length === 0) return;
    const html = lines.map((l) => escapeXml(l)).join('<br/>');
    blocks.push(`<p>${html}</p>`);
  };
  for (const line of raw.split('\n')) {
    const marker = parseImageLine(line);
    if (marker) {
      flush();
      const img = resolveImageMarker(marker, imagesById);
      if (img && img.file) {
        const alt = escapeXml(marker.caption || '插图');
        const cap = marker.caption ? `<figcaption>${escapeXml(marker.caption)}</figcaption>` : '';
        blocks.push(`<figure class="illustration width-${marker.width}"><img src="../images/${escapeXml(encodeURIComponent(img.file))}" alt="${alt}"/>${cap}</figure>`);
      } else {
        const txt = marker.caption ? `[插图：${marker.caption}]` : '[插图]';
        blocks.push(`<p class="figure-missing">${escapeXml(txt)}</p>`);
      }
      continue;
    }
    if (line.trim() === '') flush(); else para.push(line);
  }
  flush();
  if (blocks.length === 0) blocks.push('<p>（本章暂无正文）</p>');
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head>
<meta charset="utf-8"/>
<title>${escapeXml(chapterHeading(chapter))}</title>
<link rel="stylesheet" type="text/css" href="../css/style.css"/>
</head>
<body>
<section epub:type="chapter">
<h1>${escapeXml(chapterHeading(chapter))}</h1>
${blocks.join('\n')}
</section>
</body>
</html>
`;
}

/**
 * EPUB 3 导出（纯 Node 标准库；createZip stored 条目，mimetype 首条且未压缩）。
 * @returns {{buffer:Buffer, filename:string, contentType:string, chapters:number, wordCount:number, imageCount:number}}
 */
export function buildEpub({ project, outline, chapters, imagesById = new Map(), imageBuffers = new Map(), now = new Date() }) {
  const groups = groupByVolumes(outline, chapters);
  const written = writtenChapters(chapters);
  const stats = bookStats(chapters, written);
  const idMap = new Map();
  const usedImages = new Map(); // file -> buffer
  const chapterDefs = [];
  let n = 0;
  for (const g of groups) {
    for (const ch of g.chapters) {
      n++;
      const chapId = `chap-${String(n).padStart(4, '0')}`;
      const href = `text/${chapId}.xhtml`;
      idMap.set(ch.id, { id: chapId, href, chapter: ch });
      chapterDefs.push({ ...idMap.get(ch.id), volumeTitle: g.title });
      // 收集有效图片（不存在的图片标记不打包文件）
      for (const m of extractImageRefs(ch.content || '')) {
        const img = resolveImageMarker(m, imagesById);
        if (!img || !img.file || usedImages.has(img.file)) continue;
        const buf = imageBuffers.get(img.file);
        if (buf) usedImages.set(img.file, { buffer: buf, mime: mimeForFile(img.file) });
      }
    }
  }
  // nav.xhtml（按卷分组；无卷标题时平铺）
  const navGroups = [];
  for (const def of chapterDefs) {
    const key = def.volumeTitle || '';
    let g = navGroups.find((x) => x.title === key);
    if (!g) { g = { title: key, items: [] }; navGroups.push(g); }
    g.items.push(def);
  }
  const navList = navGroups.map((g) => {
    const items = g.items.map((d) => `<li><a href="${escapeXml(d.href)}">${escapeXml(chapterHeading(d.chapter))}</a></li>`).join('\n');
    return g.title ? `<li><span>${escapeXml(g.title)}</span><ol>\n${items}\n</ol></li>` : items;
  }).join('\n');
  const navXhtml = `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="zh-CN" lang="zh-CN">
<head><meta charset="utf-8"/><title>目录</title><link rel="stylesheet" type="text/css" href="css/style.css"/></head>
<body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>
${navList}
</ol></nav>
<nav epub:type="landmarks" id="landmarks" hidden="hidden"><ol><li><a epub:type="bodymatter" href="${escapeXml(chapterDefs[0]?.href || 'nav.xhtml')}">正文</a></li></ol></nav>
</body>
</html>
`;
  // toc.ncx（兼容较旧阅读器）
  let playOrder = 0;
  const navPoints = chapterDefs.map((d) => {
    playOrder++;
    return `<navPoint id="np-${playOrder}" playOrder="${playOrder}"><navLabel><text>${escapeXml(chapterHeading(d.chapter))}</text></navLabel><content src="${escapeXml(d.href)}"/></navPoint>`;
  }).join('\n');
  const uid = epubUuid(project.id);
  const titleEsc = escapeXml(project.title || '未命名');
  const ncx = `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1" xml:lang="zh-CN">
<head><meta name="dtb:uid" content="${escapeXml(uid)}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${titleEsc}</text></docTitle>
<navMap>
${navPoints}
</navMap>
</ncx>
`;
  // content.opf
  const manifest = [];
  manifest.push('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
  manifest.push('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
  manifest.push('<item id="css" href="css/style.css" media-type="text/css"/>');
  for (const d of chapterDefs) manifest.push(`<item id="${d.id}" href="${escapeXml(d.href)}" media-type="application/xhtml+xml"/>`);
  let imgIdx = 0;
  const imgIds = new Map();
  for (const [file, { mime }] of usedImages) {
    imgIdx++;
    const iid = `img-${String(imgIdx).padStart(4, '0')}`;
    imgIds.set(file, iid);
    manifest.push(`<item id="${iid}" href="images/${escapeXml(encodeURIComponent(file))}" media-type="${escapeXml(mime)}"/>`);
  }
  const spine = chapterDefs.map((d) => `<itemref idref="${d.id}"/>`).join('\n');
  const modified = (now instanceof Date && !Number.isNaN(now.getTime()) ? now.toISOString() : new Date().toISOString()).replace(/\.\d{3}Z$/, 'Z');
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="zh-CN">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">${escapeXml(uid)}</dc:identifier>
<dc:title>${titleEsc}</dc:title>
<dc:language>zh-CN</dc:language>
<dc:creator>${escapeXml(project.authorName || 'DeepFin')}</dc:creator>
<meta property="dcterms:modified">${modified}</meta>
</metadata>
<manifest>
${manifest.join('\n')}
</manifest>
<spine toc="ncx">
${spine}
</spine>
</package>
`;
  const container = `<?xml version="1.0" encoding="utf-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>
`;
  const files = [
    { name: 'mimetype', data: Buffer.from('application/epub+zip', 'ascii') },
    { name: 'META-INF/container.xml', data: Buffer.from(container, 'utf8') },
    { name: 'OEBPS/content.opf', data: Buffer.from(opf, 'utf8') },
    { name: 'OEBPS/nav.xhtml', data: Buffer.from(navXhtml, 'utf8') },
    { name: 'OEBPS/toc.ncx', data: Buffer.from(ncx, 'utf8') },
    { name: 'OEBPS/css/style.css', data: Buffer.from(EPUB_CSS, 'utf8') },
  ];
  for (const d of chapterDefs) files.push({ name: `OEBPS/${d.href}`, data: Buffer.from(chapterXhtml(d.chapter, imagesById), 'utf8') });
  for (const [file, { buffer }] of usedImages) files.push({ name: `OEBPS/images/${file}`, data: buffer });
  const zip = createZip(files);
  // 自检：mimetype 必须是第一条 ZIP 本地文件头且 stored，内容为 application/epub+zip
  if (zip.readUInt32LE(0) !== 0x04034b50 || zip.readUInt16LE(8) !== 0) throw new Error('EPUB mimetype 条目未按规范放置');
  void crc32;
  return {
    buffer: zip, filename: `${safeFileBase(project.title)}.epub`, contentType: 'application/epub+zip',
    chapters: stats.chapters, wordCount: stats.wordCount, imageCount: stats.imageCount,
  };
}

/** 检查 EPUB 业务规则所需：导出必须至少有 1 章已写内容（否则由调用方抛 400）。 */
export function assertExportable(written) {
  return written.length > 0;
}

export { extractPlainText, sanitizeImageCaption };
