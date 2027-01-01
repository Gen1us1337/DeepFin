import fsp from 'node:fs/promises';
import path from 'node:path';
import { newId } from '../core/ids.js';
import { atomicWriteFile, readJson, writeJson, ensureDir, removePath, exists } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { extractPlainText } from '../creation/contentMarkdown.js';
import { CHAPTERS_DIR, CHAPTER_INDEX_FILE, buildChapterFileManifest, chapterFileName, safeChapterBasename } from '../books/chapterFiles.js';

const BOOK_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const ASSET_EXT_RE = /^(png|jpg|jpeg|gif|webp)$/i;

/**
 * 书籍数据仓库。
 * 目录布局：data/books/<id>/
 *   meta.json       元数据与状态
 *   source.<ext>    原始文件（原样保存）
 *   chapters.json   章节数组 [{id,index,title,content,charCount}]
 *   chapters/       机械拆章：chapters/第001章-标题.txt（纯文本，不含插图标记）+ chapters/index.json（index→文件映射，稳定）
 *   analysis-session.json 每本书分析会话（缓存友好固定前缀指纹 + 短滚动摘要 + batchesCount/revision；v0.3.0）
 *   profile.json    单书口味档案（分析生成）
 *   extractions.json 分块抽取中间结果（调试/复用）
 *   report.md       可读报告
 *   vectors.json    该书例句向量清单（向量本体存 data/taste/examples.json）
 *   assets/<file>   导入 EPUB 时解析出的原书插图（PNG/JPG/GIF/WEBP，按魔数校验、大小/数量限额）
 *   assets.json     原书插图索引 {schemaVersion, assets:[{id,file,mime,size,originalName,caption}]}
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

  // ------------------------------------------------------------------ 机械拆章文件（v0.3.0）
  _newAnalysisSession(id, ts = new Date().toISOString()) {
    return { schemaVersion: 1, bookId: id, prefixFingerprint: null, prefixChars: 0, promptVersion: null, slimContext: null, rollingSummary: '', batchesCount: 0, revision: 0, createdAt: ts, updatedAt: ts };
  }

  _chapterPlainText(chapter) {
    // 纯文本原文：去掉 Markdown 图片标记行（extractPlainText）以及 TXT 导入的 [插图：图注]/[插图]/[图：…] 占位行。
    const base = extractPlainText(chapter?.content || '').replace(/\r\n?/g, '\n');
    return base.split('\n').filter((line) => !/^\s*\[(?:插图|图片|图)(?:\s*[:：][^\]]*)?\]\s*$/.test(line)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  async _writeChapterFilesUnlocked(dir, chapters) {
    const chaptersDir = path.join(dir, CHAPTERS_DIR);
    await ensureDir(chaptersDir);
    const files = buildChapterFileManifest(chapters);
    const byIndex = new Map((chapters || []).map((c, i) => [Number.isInteger(c.index) ? c.index : i, c]));
    const keep = new Set();
    const entries = [];
    for (const item of files) {
      const name = safeChapterBasename(item.file);
      if (!name) continue;
      const ch = byIndex.get(item.index);
      const text = this._chapterPlainText(ch);
      await atomicWriteFile(path.join(chaptersDir, name), text);
      keep.add(name);
      entries.push({ index: item.index, file: name, title: item.title, chars: text.replace(/\s+/g, '').length });
    }
    // 清理不再属于当前章节清单的旧 txt（仅安全 basename，且只限 chapters/ 目录内）
    try {
      for (const ent of await fsp.readdir(chaptersDir, { withFileTypes: true })) {
        if (!ent.isFile() || ent.name === CHAPTER_INDEX_FILE) continue;
        if (!keep.has(ent.name) && safeChapterBasename(ent.name)) await fsp.rm(path.join(chaptersDir, ent.name), { force: true });
      }
    } catch { /* ignore cleanup errors */ }
    const manifest = { schemaVersion: 1, updatedAt: new Date().toISOString(), files: entries };
    await writeJson(path.join(chaptersDir, CHAPTER_INDEX_FILE), manifest, { pretty: true });
    return manifest;
  }

  /** v0.3.2：manifest 结构与长度校验（纯本地小对象，不读 chapters.json）。 */
  _manifestValid(manifest, expectedCount = null) {
    if (!manifest || !Array.isArray(manifest.files)) return false;
    if (expectedCount !== null && manifest.files.length !== expectedCount) return false;
    const seenFiles = new Set();
    let prevIndex = -Infinity;
    for (const ent of manifest.files) {
      if (!ent || !Number.isInteger(ent.index) || ent.index <= prevIndex) return false;
      if (!safeChapterBasename(ent.file) || seenFiles.has(ent.file)) return false;
      seenFiles.add(ent.file); prevIndex = ent.index;
    }
    return true;
  }

  /** 机械拆章：幂等补拆分（旧书首次加载/分析前）；失败不抛（调用方可忽略）。 */
  async ensureChapterSplitFiles(id) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      const meta = await this._requireMeta(id);
      const chaptersDir = path.join(dir, CHAPTERS_DIR);
      const manifest = await readJson(path.join(chaptersDir, CHAPTER_INDEX_FILE), null);
      const files = manifest && Array.isArray(manifest.files) ? manifest.files : null;
      const expected = Number.isInteger(meta.chapterCount) ? meta.chapterCount : null;
      // v0.3.2：manifest 有效且与 meta.chapterCount 一致时不再解析巨大的 chapters.json；用 Map 校验映射（替代 O(n²) find），再确认 txt 存在。
      let ok = this._manifestValid(manifest, expected);
      if (ok) {
        const byIndex = new Map(files.map((f) => [f.index, f]));
        for (const ent of files) {
          const hit = byIndex.get(ent.index);
          if (!hit || !safeChapterBasename(hit.file)) { ok = false; break; }
          try { await fsp.access(path.join(chaptersDir, hit.file)); } catch { ok = false; break; }
        }
      }
      if (!ok && expected === null) {
        // 兼容缺少 meta.chapterCount 的极旧数据：读一次 chapters.json，Map 校验后决定是否补拆分。
        const chapters = await readJson(path.join(dir, 'chapters.json'), null);
        if (!Array.isArray(chapters)) return null;
        if (files && files.length === chapters.length) {
          const byIndex = new Map(files.filter(Boolean).map((f) => [f.index, f]));
          let legacyOk = true;
          for (const ch of chapters) {
            const ent = byIndex.get(ch.index);
            if (!ent || !safeChapterBasename(ent.file)) { legacyOk = false; break; }
            try { await fsp.access(path.join(chaptersDir, ent.file)); } catch { legacyOk = false; break; }
          }
          if (legacyOk) return manifest;
        }
        this.logger?.info?.('机械拆章补拆分（旧书一次）', { id: meta.id, chapters: chapters.length });
        return this._writeChapterFilesUnlocked(dir, chapters);
      }
      if (ok) return manifest;
      const chapters = await readJson(path.join(dir, 'chapters.json'), null);
      if (!Array.isArray(chapters)) return null;
      this.logger?.info?.('机械拆章补拆分（旧书一次）', { id: meta.id, chapters: chapters.length });
      return this._writeChapterFilesUnlocked(dir, chapters);
    });
  }

  /** 读取 chapters/ 映射（如未拆分先补拆分）；v0.3.2：manifest 有效且长度=meta.chapterCount 时不读 chapters.json。 */
  async getChapterFileManifest(id) {
    const dir = this._dir(id);
    const [meta, manifest] = await Promise.all([
      this.getMeta(id),
      readJson(path.join(dir, CHAPTERS_DIR, CHAPTER_INDEX_FILE), null),
    ]);
    const expected = Number.isInteger(meta?.chapterCount) ? meta.chapterCount : null;
    if (expected !== null && this._manifestValid(manifest, expected)) return manifest;
    return this.ensureChapterSplitFiles(id);
  }

  /** 读取单章独立 txt 文本（纯文本，不含插图标记）；index 越界 → CHAPTER_NOT_FOUND。v0.3.2：不再为校验存在而读取整个 chapters.json。 */
  async readChapterTextFile(id, index) {
    if (!Number.isInteger(index) || index < 0) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index } });
    const meta = await this.getMeta(id);
    if (Number.isInteger(meta?.chapterCount) && index >= meta.chapterCount) {
      throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index, chapterCount: meta.chapterCount } });
    }
    const chaptersDir = path.join(this._dir(id), CHAPTERS_DIR);
    let manifest = await this.getChapterFileManifest(id);
    let ent = manifest?.files?.find((f) => f.index === index);
    if (!ent || !safeChapterBasename(ent.file)) {
      manifest = await this.ensureChapterSplitFiles(id);
      ent = manifest?.files?.find((f) => f.index === index);
    }
    if (!ent || !safeChapterBasename(ent.file)) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节文本文件不存在：${index}`, { status: 404, details: { index } });
    try { return await fsp.readFile(path.join(chaptersDir, ent.file), 'utf8'); } catch {
      manifest = await this.ensureChapterSplitFiles(id);
      ent = manifest?.files?.find((f) => f.index === index);
      if (!ent || !safeChapterBasename(ent.file)) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节文本文件不存在：${index}`, { status: 404, details: { index } });
      return fsp.readFile(path.join(chaptersDir, ent.file), 'utf8');
    }
  }

  /** v0.3.2：批量读取章节独立 txt（受限并发 16；缺失/读取失败对应值为 null，由调用方回退 chapters.json）。 */
  async readChapterTextFiles(id, indexes = null) {
    const meta = await this.getMeta(id);
    const manifest = await this.getChapterFileManifest(id);
    const files = Array.isArray(manifest?.files) ? manifest.files : [];
    const byIndex = new Map(files.map((f) => [f.index, f]));
    const wanted = Array.isArray(indexes)
      ? [...new Set(indexes.filter((i) => Number.isInteger(i) && i >= 0 && (!Number.isInteger(meta?.chapterCount) || i < meta.chapterCount)))]
      : files.map((f) => f.index);
    const chaptersDir = path.join(this._dir(id), CHAPTERS_DIR);
    const out = new Map();
    let cursor = 0;
    const workers = Math.max(1, Math.min(16, wanted.length || 1));
    const run = async () => {
      while (cursor < wanted.length) {
        const idx = wanted[cursor++];
        const ent = byIndex.get(idx);
        if (!ent || !safeChapterBasename(ent.file)) { out.set(idx, null); continue; }
        try { out.set(idx, await fsp.readFile(path.join(chaptersDir, ent.file), 'utf8')); } catch { out.set(idx, null); }
      }
    };
    await Promise.all(Array.from({ length: workers }, () => run()));
    return out;
  }

  /** v0.3.2：轻量章节元数据（index/title/charCount）——来自 manifest（不读 chapters.json）；manifest 不可用时回退 chapters.json。 */
  async getChapterMetaList(id) {
    const meta = await this.getMeta(id);
    const expected = Number.isInteger(meta?.chapterCount) ? meta.chapterCount : null;
    let manifest = null;
    if (expected !== null) {
      try { manifest = await this.getChapterFileManifest(id); } catch { manifest = null; }
    }
    if (expected !== null && this._manifestValid(manifest, expected)) {
      return manifest.files.map((f) => ({ index: f.index, title: f.title || `第${f.index + 1}章`, charCount: Number(f.chars) || 0 }));
    }
    const list = await this.getChapters(id);
    return list.map((c, i) => ({
      index: Number.isInteger(c.index) ? c.index : i,
      title: c.title || '',
      charCount: Number.isFinite(Number(c.charCount)) ? Number(c.charCount) : String(c.content || '').replace(/\s+/g, '').length,
    }));
  }

  /** 单章标题/正文更新（正文可选）并同步 chapters/ 下对应 txt 文件；防路径穿越只使用安全 basename。 */
  async updateChapter(id, index, { title, content } = {}) {
    if (!Number.isInteger(index) || index < 0) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index } });
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      const chapters = await this.getChapters(id);
      if (!chapters[index]) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, `章节不存在：${index}`, { status: 404, details: { index } });
      const cur = chapters[index];
      let nextTitle = cur.title;
      let nextContent = cur.content;
      if (title !== undefined) {
        const clean = String(title ?? '').trim();
        if (!clean || clean.length > 120) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节标题不能为空且不超过 120 字', { status: 400, details: { field: 'title' } });
        nextTitle = clean;
      }
      if (content !== undefined) {
        if (typeof content !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节正文必须是字符串', { status: 400, details: { field: 'content' } });
        nextContent = content.replace(/\r\n?/g, '\n').trim();
      }
      const next = { ...cur, title: nextTitle, content: nextContent, charCount: extractPlainText(nextContent).replace(/\s+/g, '').length };
      chapters[index] = next;
      await writeJson(path.join(dir, 'chapters.json'), chapters, { pretty: false });
      await this._rewriteChapterFileUnlocked(dir, chapters, index);
      const meta = await this._requireMeta(id);
      meta.updatedAt = new Date().toISOString();
      await writeJson(path.join(dir, 'meta.json'), meta);
      return next;
    });
  }

  async _rewriteChapterFileUnlocked(dir, chapters, index) {
    const chaptersDir = path.join(dir, CHAPTERS_DIR);
    await ensureDir(chaptersDir);
    let manifest = await readJson(path.join(chaptersDir, CHAPTER_INDEX_FILE), null);
    if (!manifest || !Array.isArray(manifest.files)) manifest = buildChapterFileManifest(chapters).map((f) => ({ ...f, chars: 0 }));
    const cur = chapters[index];
    const oldEnt = manifest.files.find((f) => f && f.index === index);
    const newFile = chapterFileName(index, cur.title);
    const safeNew = safeChapterBasename(newFile);
    const safeOld = oldEnt ? safeChapterBasename(oldEnt.file) : null;
    if (!safeNew) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节文件名不合法', { status: 400 });
    const text = this._chapterPlainText(cur);
    await atomicWriteFile(path.join(chaptersDir, safeNew), text);
    const usedElsewhere = manifest.files.some((f) => f && f.index !== index && f.file === safeNew);
    if (usedElsewhere) {
      // 理论上不同 index 前缀已避免重名；若历史映射异常，保留原映射文件名，避免误删其它章文件。
    } else {
      if (safeOld && safeOld !== safeNew) {
        const stillUsed = manifest.files.some((f) => f && f.index !== index && f.file === safeOld);
        if (!stillUsed) await fsp.rm(path.join(chaptersDir, safeOld), { force: true });
      }
      manifest.files = manifest.files.filter((f) => f && f.index !== index);
      manifest.files.push({ index, file: safeNew, title: cur.title, chars: text.replace(/\s+/g, '').length });
    }
    manifest.files.sort((a, b) => a.index - b.index);
    manifest.updatedAt = new Date().toISOString();
    await writeJson(path.join(chaptersDir, CHAPTER_INDEX_FILE), manifest, { pretty: true });
  }

  /** 机械拆章：手动/测试用全量重写（幂等；不改 chapters.json）。 */
  async writeChapterFiles(id, chapters = null) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      await this._requireMeta(id);
      const list = Array.isArray(chapters) ? chapters : await this.getChapters(id);
      return this._writeChapterFilesUnlocked(dir, list);
    });
  }

  // ------------------------------------------------------------------ 本书独立分析会话（v0.3.0）
  async getAnalysisSession(id) {
    const dir = this._dir(id);
    await this._requireMeta(id);
    const s = await readJson(path.join(dir, 'analysis-session.json'), null);
    if (s && typeof s === 'object') return s;
    const fresh = this._newAnalysisSession(id);
    await writeJson(path.join(dir, 'analysis-session.json'), fresh, { pretty: true });
    return fresh;
  }

  async saveAnalysisSession(id, session) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      await this._requireMeta(id);
      const prev = await readJson(path.join(dir, 'analysis-session.json'), null);
      const next = { ...this._newAnalysisSession(id), ...(prev && typeof prev === 'object' ? prev : {}), ...(session && typeof session === 'object' ? session : {}), bookId: id, updatedAt: new Date().toISOString() };
      await writeJson(path.join(dir, 'analysis-session.json'), next, { pretty: true });
      return next;
    });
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
    const chapters = (input.chapters || []).map((ch, index) => {
      const content = String(ch.content ?? '').replace(/\r\n?/g, '\n').trim();
      return {
        id: `c${String(index + 1).padStart(4, '0')}`,
        index,
        title: String(ch.title || `第 ${index + 1} 章`).trim() || `第 ${index + 1} 章`,
        content,
        // 字数不含插图标记/图注（extractPlainText 去掉图片标记行）
        charCount: extractPlainText(content).replace(/\s+/g, '').length,
      };
    });
    const charCount = chapters.reduce((sum, ch) => sum + ch.charCount, 0);
    // 原书插图（EPUB 内置图片解析结果）：{id, file, data, mime, ext, originalName, caption}
    const assetsIn = Array.isArray(input.assets) ? input.assets : [];
    const assets = [];
    for (const a of assetsIn) {
      if (!a || !Buffer.isBuffer(a.data) || a.data.length === 0) continue;
      const assetId = String(a.id || '').trim();
      const ext = String(a.ext || '').toLowerCase();
      const file = String(a.file || '').trim();
      if (!ASSET_ID_RE.test(assetId) || !ASSET_EXT_RE.test(ext)) continue;
      if (!/^[A-Za-z0-9_.-]{3,90}$/.test(file) || file.includes('..') || file.includes('/') || file.includes('\\')) continue;
      if (assets.some((x) => x.id === assetId)) continue;
      assets.push({ id: assetId, file, mime: a.mime || null, ext: ext.toLowerCase(), size: a.data.length, originalName: String(a.originalName || '').slice(0, 120), caption: String(a.caption || '').slice(0, 120), data: a.data });
    }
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
      imageCount: assets.length,
      encoding: input.encoding || null,
      warnings: Array.isArray(input.warnings) ? input.warnings : [],
      importedAt: ts,
      updatedAt: ts,
      status: 'pending',
      sample: false,
      tags: [],
      // v0.4.0 C：用户评分（1–5 或 null）、我的说明（≤1000 字）与更新时间
      userRating: null,
      userNote: '',
      userMetaUpdatedAt: null,
      analysis: { lastAnalyzedAt: null, supplement: '', autoSupplementText: '', model: null, overall: '', activeTaskId: null, lastError: null, ignoredChapters: [] },
    };
    await ensureDir(dir);
    await atomicWriteFile(path.join(dir, sourceFile), input.buffer);
    await writeJson(path.join(dir, 'chapters.json'), chapters, { pretty: false });
    // v0.3.0：导入即机械拆章（独立 txt 文件 + index 映射）；新书同时建立独立分析会话。
    try {
      await this._writeChapterFilesUnlocked(dir, chapters);
      await writeJson(path.join(dir, 'analysis-session.json'), this._newAnalysisSession(id, ts));
    } catch (err) {
      this.logger?.warn?.('机械拆章/会话初始化失败（不阻塞导入，可稍后补拆分）', { id, message: err?.message });
    }
    if (assets.length > 0) {
      const assetsDir = path.join(dir, 'assets');
      await ensureDir(assetsDir);
      for (const a of assets) {
        await atomicWriteFile(path.join(assetsDir, a.file), a.data);
        delete a.data;
      }
    }
    await writeJson(path.join(dir, 'assets.json'), { schemaVersion: 1, assets: assets.map(({ ext, ...rest }) => ({ ...rest, mime: rest.mime || null })) });
    await writeJson(path.join(dir, 'meta.json'), meta);
    return meta;
  }

  /** 原书插图索引（无插图返回空数组）。 */
  async getAssets(id) {
    const idx = await readJson(path.join(this._dir(id), 'assets.json'), null);
    return idx && Array.isArray(idx.assets) ? idx.assets : [];
  }

  /**
   * 读取受控原书插图：只允许 assets.json 白名单内的 assetId 对应文件（assets/<file>，扩展名白名单）。
   * @returns {Promise<null|{buffer:Buffer, mime:string, asset:object, fileName:string}>}
   */
  async readAsset(id, assetId) {
    if (typeof assetId !== 'string' || !ASSET_ID_RE.test(assetId)) return null;
    const assets = await this.getAssets(id);
    const asset = assets.find((a) => a && a.id === assetId);
    if (!asset || typeof asset.file !== 'string') return null;
    const base = path.basename(asset.file);
    if (base !== asset.file || !ASSET_EXT_RE.test(path.extname(base).slice(1))) return null;
    const root = path.resolve(this._dir(id), 'assets');
    const resolved = path.resolve(root, base);
    if (!resolved.startsWith(root + path.sep)) return null;
    try {
      const st = await fsp.stat(resolved);
      if (!st.isFile()) return null;
      const buffer = await fsp.readFile(resolved);
      const ext = path.extname(base).slice(1).toLowerCase();
      const mime = asset.mime || (ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg');
      return { buffer, mime, asset, fileName: base };
    } catch {
      return null;
    }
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

  /** 重命名单章标题，并同步 chapters/ 下对应 txt 文件名（v0.3.0）。 */
  async renameChapter(id, index, title) {
    const clean = String(title ?? '').trim();
    if (!clean || clean.length > 120) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节标题不能为空且不超过 120 字', { status: 400, details: { field: 'title' } });
    }
    return this.updateChapter(id, index, { title: clean });
  }

  async delete(id) {
    return this.lock.run(`book:${id}`, async () => {
      const dir = this._dir(id);
      const meta = await readJson(path.join(dir, 'meta.json'), null);
      if (!meta) throw new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id } });
      // v0.3.1：整目录级联删除（source.* / chapters.json / chapters/ 独立 txt / 档案 / 章节分析 / 会话 / 任务引用等都在书目录内）；
      // 删除失败或仍有残留时给出明确错误，不静默成功。
      try { await removePath(dir); } catch (err) {
        throw new AppError(ErrorCodes.INTERNAL_ERROR, '删除书籍目录失败：文件可能被占用或权限不足，请关闭占用后重试', { status: 500, details: { id, cause: err?.code || null } });
      }
      if (await exists(dir)) {
        throw new AppError(ErrorCodes.INTERNAL_ERROR, '删除书籍目录失败：目录仍有残留文件，请检查文件权限后重试', { status: 500, details: { id } });
      }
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

  /**
   * 逐章分析检查点：data/books/<id>/chapter-analyses.json
   * 结构：{schemaVersion:1, bookId, updatedAt, chapters:{ "<index>": {index, status, analyzedAt, model, batchWith?, result?, error?, cliche?} }}
   * 文件不存在返回空结构；损坏时抛错由调用方处理（不静默覆盖）。
   */
  async getChapterAnalyses(id) {
    const empty = { schemaVersion: 1, bookId: id, updatedAt: null, chapters: {} };
    const data = await readJson(path.join(this._dir(id), 'chapter-analyses.json'), null);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return empty;
    return { ...empty, ...data, chapters: data.chapters && typeof data.chapters === 'object' && !Array.isArray(data.chapters) ? data.chapters : {} };
  }

  async saveChapterAnalyses(id, data) {
    const payload = { schemaVersion: 1, ...(data || {}), bookId: id, chapters: data?.chapters || {} };
    await writeJson(path.join(this._dir(id), 'chapter-analyses.json'), payload);
    return payload;
  }

  /** S1 文笔硬指标：data/books/<id>/styleMetrics.json（{schemaVersion, updatedAt, mode, overall, chapters:{index:metrics}}）。 */
  async getStyleMetrics(id) {
    return readJson(path.join(this._dir(id), 'styleMetrics.json'), null);
  }

  async saveStyleMetrics(id, data) {
    await writeJson(path.join(this._dir(id), 'styleMetrics.json'), { schemaVersion: 1, ...(data || {}), bookId: id });
    return data;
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
