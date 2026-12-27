import path from 'node:path';
import { readZipEntries, ZipError } from '../core/zip.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { findElements, parseAttrs, textContent } from './xml.js';
import { htmlToText, extractHtmlTitle } from './html.js';
import { sniffImageMime } from '../models/image.js';
import { sanitizeImageCaption, formatImageMarker } from '../creation/contentMarkdown.js';

const MAX_ASSETS = 200;
const MAX_ASSET_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_TOTAL = 30 * 1024 * 1024;
const ASSET_MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };

function posixDir(p) {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(0, idx) : '';
}

/** 归一化 ZIP 内路径（去掉前导 ./ 与 /，折叠 ..）。越界返回 null。 */
export function normalizeZipPath(p) {
  const raw = String(p || '').replace(/\\/g, '/');
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (parts.length === 0) return null;
      parts.pop();
    } else {
      parts.push(seg);
    }
  }
  return parts.join('/');
}

function resolveHref(baseDir, href) {
  let clean = String(href || '').split('#')[0].split('?')[0];
  try { clean = decodeURIComponent(clean); } catch { /* keep */ }
  if (!clean) return null;
  if (clean.startsWith('/')) return normalizeZipPath(clean);
  return normalizeZipPath(baseDir ? `${baseDir}/${clean}` : clean);
}

function decodeXmlBuffer(buf) {
  let text = buf.toString('utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (text.startsWith('\uFFFD\uFFFD')) { /* 忽略：非 UTF-8 的极少数 EPUB 暂不处理 */ }
  return text;
}

function cleanMetaTitle(raw) {
  return textContent(raw).replace(/\s+/g, ' ').trim();
}

/**
 * 解析 EPUB（ZIP + container.xml + OPF + spine + nav/NCX）。容错：缺 nav 用 NCX，缺 NCX 用正文标题。
 * @param {Buffer} buffer
 * @param {{filename?: string, logger?: object}} [ctx]
 * @returns {{title?: string, author?: string, chapters: Array<{title:string, content:string}>, assets: Array<{id:string,file:string,ext:string,mime:string,data:Buffer,originalName:string,caption:string}>, encoding: string, warnings: string[]}}
 *   chapters[].content 中插图以独占一行的 `![图注](asset:<assetId>){width=medium}` 保留；assets 由 BookStore 保存到书籍 assets/ 目录。
 */
export function parseEpub(buffer, ctx = {}) {
  const warnings = [];
  let entries;
  try {
    entries = readZipEntries(buffer);
  } catch (err) {
    if (err instanceof ZipError) {
      throw new AppError(ErrorCodes.EPUB_INVALID, `EPUB 文件无效：${err.message}`, { status: 400, cause: err });
    }
    throw err;
  }
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  const filesLower = new Map();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const name = normalizeZipPath(entry.name);
    if (!name) continue;
    files.set(name, entry.data);
    filesLower.set(name.toLowerCase(), entry.data);
  }
  const getFile = (name) => {
    if (!name) return null;
    return files.get(name) || filesLower.get(name.toLowerCase()) || null;
  };

  // 1) container.xml → OPF 路径
  let opfPath = null;
  const containerBuf = getFile('META-INF/container.xml');
  if (containerBuf) {
    const containerXml = decodeXmlBuffer(containerBuf);
    const roots = findElements(containerXml, 'rootfile');
    if (roots.length > 0) {
      const raw = roots[0].attrs['full-path'] || roots[0].attrs.fullpath;
      opfPath = normalizeZipPath(raw || '');
    }
  }
  if (!opfPath) {
    // 容错：扫描任意 .opf
    for (const name of files.keys()) {
      if (name.toLowerCase().endsWith('.opf')) { opfPath = name; warnings.push('缺少 META-INF/container.xml，已回退扫描 .opf 文件'); break; }
    }
  }
  const opfBuf = getFile(opfPath);
  if (!opfBuf) {
    throw new AppError(ErrorCodes.EPUB_INVALID, 'EPUB 缺少 OPF 包描述文件（content.opf）', { status: 400 });
  }
  const opf = decodeXmlBuffer(opfBuf);
  const opfDir = posixDir(opfPath);

  // 2) 元数据
  let title = cleanMetaTitle(findElements(opf, 'title')[0]?.content || '');
  const creators = findElements(opf, 'creator').map((el) => cleanMetaTitle(el.content)).filter(Boolean);
  let author = creators.join('、');

  // 3) manifest
  const manifest = new Map();
  for (const item of findElements(opf, 'item')) {
    const id = item.attrs.id;
    if (!id) continue;
    manifest.set(id, {
      id,
      href: item.attrs.href || '',
      mediaType: (item.attrs['media-type'] || '').toLowerCase(),
      properties: item.attrs.properties || '',
    });
  }

  // 4) spine
  const spineEl = findElements(opf, 'spine')[0];
  let itemrefs = [];
  let tocId = spineEl?.attrs.toc || '';
  if (spineEl) {
    itemrefs = findElements(spineEl.content, 'itemref');
  }
  if (itemrefs.length === 0) {
    throw new AppError(ErrorCodes.EPUB_INVALID, 'EPUB 的 spine 为空，没有可读章节', { status: 400 });
  }

  // 5) 目录标题映射：nav.xhtml 或 toc.ncx
  /** @type {Map<string,string>} */
  const tocTitles = new Map();
  const navItem = [...manifest.values()].find((it) => it.properties.split(/\s+/).includes('nav'));
  const ncxItem = (tocId && manifest.get(tocId)) || [...manifest.values()].find((it) => it.mediaType === 'application/x-dtbncx+xml');

  if (navItem) {
    const navPath = resolveHref(opfDir, navItem.href);
    const navBuf = getFile(navPath);
    if (navBuf) {
      const navXml = decodeXmlBuffer(navBuf);
      const navs = findElements(navXml, 'nav');
      const tocNav = navs.find((n) => /(^|\s)toc(\s|$)/.test(n.attrs['epub:type'] || n.attrs.type || '')) || navs[0];
      if (tocNav) {
        for (const a of findElements(tocNav.content, 'a')) {
          const href = a.attrs.href;
          if (!href) continue;
          const target = resolveHref(posixDir(navPath), href);
          const text = textContent(a.content);
          if (target && text) tocTitles.set(target, text);
        }
      }
    }
  }
  if (tocTitles.size === 0 && ncxItem) {
    const ncxPath = resolveHref(opfDir, ncxItem.href);
    const ncxBuf = getFile(ncxPath);
    if (ncxBuf) {
      const ncx = decodeXmlBuffer(ncxBuf);
      // 直接扫描所有 navPoint 开始标签（不依赖 findElements，避免嵌套 navPoint 被跳过）：
      // 每个 navPoint 自己的 navLabel/text 与 content 一定出现在其嵌套子 navPoint 之前。
      const pointRe = /<(?:[A-Za-z_][\w.-]*:)?navPoint\b[^>]*>/gi;
      let pm;
      while ((pm = pointRe.exec(ncx))) {
        const slice = ncx.slice(pm.index, Math.min(ncx.length, pm.index + 4000));
        const textMatch = /<(?:[A-Za-z_][\w.-]*:)?text\b[^>]*>([\s\S]*?)<\/(?:[A-Za-z_][\w.-]*:)?text\s*>/i.exec(slice);
        const contentTag = /<(?:[A-Za-z_][\w.-]*:)?content\b([^>]*?)\/?>/i.exec(slice);
        if (!textMatch || !contentTag) continue;
        const src = parseAttrs(contentTag[1]).src;
        if (!src) continue;
        const target = resolveHref(posixDir(ncxPath), src);
        const text = cleanMetaTitle(textMatch[1]);
        // 后出现的子级 navPoint 对同一文件给出更具体的章标题（如「第一章 渡口」优于父级「第一卷」）；
        // 但带 #fragment 的子节标题不覆盖已有章标题。
        if (target && text && (!tocTitles.has(target) || !String(src).includes('#'))) tocTitles.set(target, text);
      }
    }
  }
  if (tocTitles.size === 0) warnings.push('未找到可用目录（nav/NCX），章节标题取自正文或自动编号');

  // 5.5) 原书插图：在正文中按位置保留 `![图注](asset:<id>){width=medium}`，图片字节进 assets 由 BookStore 落盘
  const assets = [];
  const assetByPath = new Map();
  let assetBytes = 0;
  let assetWarned = false;
  const warnAsset = (msg) => { if (!assetWarned) { warnings.push(msg); assetWarned = true; } };

  function registerAsset(zipPath, alt = '') {
    const caption = sanitizeImageCaption(alt);
    if (assetByPath.has(zipPath)) {
      const existing = assetByPath.get(zipPath);
      if (!existing.caption && caption) existing.caption = caption;
      return existing;
    }
    const data = getFile(zipPath);
    if (!data || data.length === 0) return null;
    if (assets.length >= MAX_ASSETS) { warnAsset(`原书插图数量超过上限（${MAX_ASSETS} 张），多余插图已跳过`); return null; }
    if (data.length > MAX_ASSET_BYTES) { warnAsset(`有原书插图超过单张上限（${Math.round(MAX_ASSET_BYTES / 1024 / 1024)}MB），已跳过`); return null; }
    if (assetBytes + data.length > MAX_ASSET_TOTAL) { warnAsset('原书插图总体积超过上限，多余插图已跳过'); return null; }
    const mime = sniffImageMime(data);
    const ext = mime ? ASSET_MIME_EXT[mime] : null;
    if (!ext) { warnAsset('部分原书插图不是受支持的 PNG/JPG/GIF/WEBP（SVG 出于安全考虑不导入），已跳过'); return null; }
    const id = `a${String(assets.length + 1).padStart(4, '0')}`;
    const asset = { id, file: `${id}.${ext}`, ext, mime, data, originalName: zipPath.slice(0, 160), caption };
    assets.push(asset);
    assetByPath.set(zipPath, asset);
    assetBytes += data.length;
    return asset;
  }

  /**
   * 把章节 XHTML 中的 <img> 与 <svg><image> 替换为占位 token，转为纯文本后再还原为插图标记行。
   * 外链/远程图片与不支持的图片类型会被跳过；同一张图片在多个章节引用时复用同一 assetId。
   */
  function htmlToTextWithAssets(html, chapterPath) {
    const baseDir = posixDir(chapterPath);
    let s = String(html ?? '');
    const tokens = [];
    // svg 包装的图片（<svg><image xlink:href="..."/></svg>）：整个 svg 换为占位 token（避免被 htmlToText 当普通 svg 整段移除）
    s = s.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, (block) => {
      const out = [];
      const re = /<(?:[A-Za-z_][\w.-]*:)?image\b([^>]*?)\/?>/gi;
      let m;
      while ((m = re.exec(block))) {
        const attrs = parseAttrs(m[1]);
        const href = attrs['xlink:href'] || attrs.href || attrs['xl:href'] || '';
        const alt = attrs.alt || attrs['aria-label'] || '';
        const token = `@@EPUBIMG${tokens.length}@@`;
        tokens.push({ href, alt });
        out.push(`\n${token}\n`);
      }
      return out.join('');
    });
    // 普通 <img>
    s = s.replace(/<img\b([^>]*?)\/?>/gi, (_all, attrsRaw) => {
      const attrs = parseAttrs(attrsRaw);
      const src = attrs.src || attrs['data-src'] || '';
      const alt = attrs.alt || attrs.title || '';
      const token = `@@EPUBIMG${tokens.length}@@`;
      tokens.push({ href: src, alt });
      return `\n${token}\n`;
    });
    let text = htmlToText(s);
    if (tokens.length > 0) {
      text = text.split(/(@@EPUBIMG\d+@@)/g).map((part) => {
        const m = /^@@EPUBIMG(\d+)@@$/.exec(part);
        if (!m) return part;
        const t = tokens[Number(m[1])];
        if (!t || !t.href || /^(data:|https?:|mailto:|javascript:)/i.test(String(t.href).trim())) return '';
        let href = String(t.href).trim();
        try { href = decodeURIComponent(href); } catch { /* keep */ }
        const zipPath = resolveHref(baseDir, href);
        if (!zipPath) return '';
        const asset = registerAsset(zipPath, t.alt);
        if (!asset) return '';
        return `\n\n${formatImageMarker({ caption: asset.caption, scheme: 'asset', id: asset.id, width: 'medium' })}\n\n`;
      }).join('');
    }
    return text.replace(/\n{3,}/g, '\n\n').trim();
  }

  // 6) 读取 spine 正文
  const chapters = [];
  let skipped = 0;
  for (const ref of itemrefs) {
    const idref = ref.attrs.idref;
    if (!idref) continue;
    const item = manifest.get(idref);
    if (!item) { skipped++; continue; }
    const linear = ref.attrs.linear;
    if (linear === 'no') continue;
    if (item.mediaType && !/html|xml/.test(item.mediaType)) continue;
    const filePath = resolveHref(opfDir, item.href);
    const buf = getFile(filePath);
    if (!buf) { skipped++; continue; }
    const html = decodeXmlBuffer(buf);
    const content = htmlToTextWithAssets(html, filePath);
    if (!content) continue;
    const chapterTitle = tocTitles.get(filePath) || extractHtmlTitle(html) || `第 ${chapters.length + 1} 章`;
    chapters.push({ title: chapterTitle, content });
  }
  if (skipped > 0) warnings.push(`有 ${skipped} 个 spine 条目缺失或格式不受支持，已跳过`);

  if (chapters.length === 0) {
    throw new AppError(ErrorCodes.EPUB_INVALID, 'EPUB 中没有可读的章节内容', { status: 400 });
  }
  const filenameTitle = ctx.filename ? path.basename(String(ctx.filename), path.extname(String(ctx.filename))) : '未命名';
  return {
    title: title || filenameTitle,
    author: author || '',
    chapters,
    assets,
    encoding: 'utf-8',
    warnings,
  };
}
