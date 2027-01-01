import fsp from 'node:fs/promises';
import { AppError, ErrorCodes } from '../core/errors.js';
import { newId, randomToken } from '../core/ids.js';
import { buildCharactersMessages, buildCharacterImagePrompt } from './prompts.js';
import { sanitizeCharacterExtract, toText, stripWhitespace } from './validate.js';
import { formatStoryBibleText } from './context.js';
import { normalizeCharacter } from './bibleService.js';
import { sniffImageMime } from '../models/image.js';
import { readImageDimensions } from './projectImages.js';

const ALLOWED_UPLOAD_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const EXT_MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const DEFAULT_SIZES = ['1024x1536', '1024x1024', '768x1024', '512x512'];

/** 项目图片的受控访问 URL（不带 token，避免把凭据写进数据）。 */
export function mediaUrl(projectId, fileName) {
  if (!fileName) return null;
  return `/api/v1/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(fileName)}`;
}

function imageView(projectId, image) {
  if (!image) return null;
  const { fileName, ...rest } = image;
  return { ...rest, fileName, url: mediaUrl(projectId, fileName) };
}

function cardOf(projectId, c) {
  return {
    id: c.id, name: c.name, role: c.role, identity: c.identity, traits: c.traits || [],
    short: c.short || '', plotFunction: c.plotFunction || '', appearIn: c.appearIn || [],
    hasImage: Boolean(c.image && c.image.fileName), imageUrl: c.image ? mediaUrl(projectId, c.image.fileName) : null,
    image: c.image ? { source: c.image.source, model: c.image.model || null, createdAt: c.image.createdAt || null } : null,
  };
}

/**
 * 人物图鉴与形象图服务：
 * - 07 提取/刷新人物卡（合并进 story-bible.characters，保留图片与已有当前状态）；
 * - 人物卡列表/详情（出场情节由正文中名字出现位置生成）；
 * - 形象图生成（本地确定性绘画提示词 → ImageAdapter → 保存到 data/projects/<id>/images/，尺寸 400 自适应）；
 * - 上传本地图片（PNG/JPG/WEBP、魔数校验、大小上限、保留历史）；
 * - 受控媒体读取（只读 images/ 下白名单图片）。
 */
export class CharacterService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../models/image.js').ImageAdapter} deps.image
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, settings, image, lock, logger, imageLibrary = null, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.image = image;
    this.lock = lock;
    this.logger = logger;
    this.imageLibrary = imageLibrary;
    this.now = now;
  }

  cardsFromBible(projectId, bible) {
    return (bible?.characters || []).map((c) => cardOf(projectId, c));
  }

  /** 人物卡列表（主要人物卡片）。 */
  async listCards(projectId) {
    const bible = await this.store.getBible(projectId);
    return this.cardsFromBible(projectId, bible);
  }

  /** 人物详情 + 出场情节（正文中名字出现的章节与片段）。 */
  async getDetail(projectId, characterId) {
    const bible = await this.store.getBible(projectId);
    const c = (bible.characters || []).find((x) => x.id === characterId);
    if (!c) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId } });
    const chapters = await this.store.getChapters(projectId);
    const appearances = [];
    for (const ch of chapters) {
      const text = String(ch.content || '');
      if (!text.trim()) continue;
      const idx = c.name ? text.indexOf(c.name) : -1;
      if (idx < 0) continue;
      const start = Math.max(0, idx - 40);
      const excerpt = text.slice(start, start + 140).replace(/\s+/g, ' ').trim();
      appearances.push({ chapterId: ch.id, index: ch.index, title: ch.title, excerpt });
      if (appearances.length >= 12) break;
    }
    return {
      character: { ...c, imageUrl: c.image ? mediaUrl(projectId, c.image.fileName) : null, imageHistory: (c.imageHistory || []).map((img) => imageView(projectId, img)) },
      appearances,
    };
  }

  /**
   * 07 提取/刷新人物图鉴（合并进故事圣经；保留图片/当前状态等已有字段）。
   */
  async extractCharacters(projectId, { signal, override = null } = {}) {
    return this.lock.run(`characters:${projectId}`, async () => {
      const project = await this.store.getProject(projectId);
      const outline = await this.store.getOutline(projectId);
      const bible = await this.store.getBible(projectId);
      const chapters = await this.store.getChapters(projectId);
      const written = chapters.filter((c) => c.content && c.content.trim()).sort((a, b) => a.index - b.index).slice(-2);
      const writtenText = written.map((c) => `【第 ${c.index + 1} 章 ${c.title}】\n${String(c.content).slice(0, 2600)}`).join('\n\n');
      const outlineText = outline
        ? JSON.stringify({ storyCore: outline.storyCore, mainPlot: outline.mainPlot, chapters: (outline.volumes || []).flatMap((v) => v.chapters.map((c) => ({ index: c.index + 1, title: c.title, goal: c.goal, key_event: c.keyEvent, end_hook: c.endHook }))) })
        : '';
      this.llm.ensureConfigured('characters.extract', override);
      const messages = buildCharactersMessages({
        outline: outlineText.slice(0, 4500),
        storyBible: formatStoryBibleText(bible, { maxChars: 4500 }),
        writtenText: writtenText.slice(0, 6000),
      });
      const res = await this.llm.chatJson({ messages, taskId: 'characters.extract', override: override || null, temperature: 0.25, maxTokens: 8192, timeoutMs: 180000, retries: 1, signal });
      const cleaned = sanitizeCharacterExtract(res.data);
      const nowIso = this.now().toISOString();
      const added = [];
      const updated = [];
      const merged = await this.store.mutateBible(projectId, (b) => {
        if (!Array.isArray(b.characters)) b.characters = [];
        for (const ext of cleaned.characters) {
          const existing = b.characters.find((c) => c.name === ext.name);
          if (!existing) {
            const rec = normalizeCharacter({
              name: ext.name, role: ext.role, identity: ext.identity, appearance: ext.appearance, traits: ext.traits,
              motivation: ext.motivation, flaw: ext.flaw, speechTics: ext.speechTics, speechExamples: ext.speechExamples, speechAvoid: ext.speechAvoid, arc: ext.arc,
              relations: ext.relations, appearIn: ext.appearIn, source: ext.source || 'bible',
            }, null, nowIso);
            b.characters.push(rec);
            added.push(rec.name);
          } else {
            const before = JSON.stringify(existing);
            const setIf = (key, val) => { if (val !== undefined && val !== null && val !== '' && !(Array.isArray(val) && val.length === 0)) existing[key] = val; };
            setIf('role', ext.role);
            setIf('identity', ext.identity);
            setIf('motivation', ext.motivation);
            setIf('flaw', ext.flaw);
            setIf('speechTics', ext.speechTics);
            setIf('speechExamples', ext.speechExamples);
            setIf('speechAvoid', ext.speechAvoid);
            setIf('arc', ext.arc);
            setIf('appearIn', [...new Set([...(existing.appearIn || []), ...(ext.appearIn || [])])]);
            setIf('appearance', [...new Set([...(existing.appearance || []), ...(ext.appearance || [])])].slice(0, 8));
            setIf('traits', [...new Set([...(existing.traits || []), ...(ext.traits || [])])].slice(0, 10));
            if (ext.relations?.length) {
              const rels = Array.isArray(existing.relations) ? existing.relations : (existing.relations = []);
              for (const r of ext.relations) {
                const ex = rels.find((x) => x.with === r.with);
                if (ex) ex.relation = r.relation || ex.relation; else rels.push(r);
              }
            }
            if (ext.source && ext.source !== 'bible') existing.source = ext.source;
            if (!existing.short) existing.short = [existing.identity, existing.motivation].filter(Boolean).join('；').slice(0, 160) || existing.name;
            if (!existing.detailed) {
              existing.detailed = [existing.identity && `身份：${existing.identity}`, existing.appearance?.length && `外貌：${existing.appearance.join('；')}`, existing.traits?.length && `性格：${existing.traits.join('、')}`, existing.motivation && `动机：${existing.motivation}`, existing.flaw && `弱点：${existing.flaw}`, existing.arc && `成长弧线：${existing.arc}`].filter(Boolean).join('；').slice(0, 1600);
            }
            if (!existing.plotFunction) existing.plotFunction = `${existing.role || '角色'}${existing.motivation ? `：${existing.motivation}` : ''}`;
            existing.updatedAt = nowIso;
            if (JSON.stringify(existing) !== before) updated.push(existing.name);
          }
        }
        b.updatedAt = nowIso;
        b.revision = (Number(b.revision) || 1) + 1;
        if (!Array.isArray(b.history)) b.history = [];
        b.history.push({
          id: newId('bh', 3), at: nowIso, source: 'characters_extract',
          summary: `07 人物图鉴提取：新增 ${added.length} 人，更新 ${updated.length} 人`,
          changes: [...added.map((n) => ({ type: 'character_added', target: n, detail: '人物图鉴提取新增' })), ...updated.map((n) => ({ type: 'character_updated', target: n, detail: '人物图鉴提取更新' }))],
        });
        if (b.history.length > 50) b.history.splice(0, b.history.length - 50);
        return b;
      });
      this.logger?.info?.('人物图鉴提取完成', { projectId, added: added.length, updated: updated.length });
      return {
        characters: this.cardsFromBible(projectId, merged),
        added, updated, suggestions: cleaned.suggestions, model: res.model || null,
      };
    });
  }

  _notConfiguredError() {
    return new AppError(ErrorCodes.IMAGE_MODEL_NOT_CONFIGURED, '画图模型未配置：请在 设置 → 模型与思考 为提供商通道填写 API Key，并确认「画图」任务分配了 image 能力模型', {
      status: 400, details: { setting: 'imageModel.apiKey', channelsSetting: 'channels', taskId: 'image.generate' },
    });
  }

  async _appendImage(projectId, characterId, image, { skipLibrary = false } = {}) {
    const nowIso = this.now().toISOString();
    const bible = await this.store.mutateBible(projectId, (b) => {
      const c = (b.characters || []).find((x) => x.id === characterId);
      if (!c) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId } });
      // 重新校验文件登记（防止并发覆盖别的字段）
      c.image = image;
      c.imageHistory = [...(Array.isArray(c.imageHistory) ? c.imageHistory : []), image].slice(-20);
      c.updatedAt = nowIso;
      b.updatedAt = nowIso;
      b.revision = (Number(b.revision) || 1) + 1;
      if (!Array.isArray(b.history)) b.history = [];
      b.history.push({
        id: newId('bh', 3), at: nowIso, source: image.source === 'generated' ? 'image_generate' : 'image_upload',
        summary: `更新人物「${c.name}」形象图（${image.source === 'generated' ? '生成' : '上传'}）`,
        changes: [{ type: 'image', target: c.name, detail: image.fileName }],
      });
      if (b.history.length > 50) b.history.splice(0, b.history.length - 50);
      return b;
    });
    const c = bible.characters.find((x) => x.id === characterId);
    const outImage = imageView(projectId, image);
    // 同一张人物形象图登记进项目图片库（章节插图/画图工坊与人物图鉴共用；同 file 去重）
    let libraryImage = null;
    if (this.imageLibrary && !skipLibrary) {
      try { libraryImage = await this.imageLibrary.registerCharacterImage(projectId, characterId, c?.name || '', image); } catch (err) { this.logger?.warn?.('人物形象图登记图片库失败（不影响人物图鉴）', { projectId, message: err?.message }); }
    }
    return {
      character: { ...c, imageUrl: mediaUrl(projectId, c.image?.fileName), imageHistory: (c.imageHistory || []).map((img) => imageView(projectId, img)) },
      image: outImage,
      imageUrl: outImage.url,
      libraryImage,
    };
  }

  /**
   * 生成人物形象图：本地组装绘画提示词 → ImageAdapter（Z-Image-Turbo，备用 Kolors；竖版 1024x1536，遇 400 自动尝试其它尺寸）
   * → 保存到 data/projects/<id>/images/ 并记录到角色 image/imageHistory。
   * @param {string} projectId
   * @param {string} characterId
   * @param {{prompt?:string, size?:string, seed?:number, signal?:AbortSignal}} [opts]
   */
  async generateImage(projectId, characterId, { prompt, size, seed, signal, override = null } = {}) {
    const project = await this.store.getProject(projectId);
    const bible = await this.store.getBible(projectId);
    const character = (bible.characters || []).find((x) => x.id === characterId);
    if (!character) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId } });
    try {
      this.image.ensureConfigured({ taskId: 'image.generate', override });
    } catch (err) {
      if (err?.code === ErrorCodes.MODEL_NOT_CONFIGURED) throw this._notConfiguredError();
      throw err;
    }
    const extra = typeof prompt === 'string' ? prompt.trim().slice(0, 500) : '';
    const fullPrompt = buildCharacterImagePrompt({ project, character, extra });
    const cfg = this.settings.getEffective().imageModel || {};
    const preferred = (typeof size === 'string' && /^\d{2,5}x\d{2,5}$/.test(size)) ? size : (cfg.characterSize || '1024x1536');
    const chain = [...new Set([preferred, ...DEFAULT_SIZES])].filter((s) => /^\d{2,5}x\d{2,5}$/.test(s));
    let result = null;
    let usedSize = null;
    const sizesTried = [];
    let lastErr = null;
    for (const trySize of chain) {
      sizesTried.push(trySize);
      try {
        result = await this.image.generate({
          prompt: fullPrompt,
          negativePrompt: '文字, 水印, logo, 低清晰度, 变形的手指, 多人, 多余肢体',
          size: trySize,
          seed: Number.isInteger(seed) ? seed : undefined,
          timeoutMs: 150000,
          signal,
          taskId: 'image.generate',
          override,
          n: 1, // v0.5.0：每次只生成/保存 1 张（上游 batch_size=1），不提供多张候选
        });
        usedSize = trySize;
        break;
      } catch (err) {
        lastErr = err;
        if (err?.code === ErrorCodes.MODEL_BAD_REQUEST) {
          this.logger?.warn?.('画图尺寸被上游拒绝，尝试下一个尺寸', { size: trySize, message: err?.message });
          continue;
        }
        break;
      }
    }
    if (!result) {
      if (lastErr?.code === ErrorCodes.MODEL_BAD_REQUEST) {
        throw new AppError(ErrorCodes.MODEL_BAD_REQUEST, `画图请求被上游拒绝（已尝试尺寸：${sizesTried.join('、')}）：${lastErr.message}`, {
          status: 400, details: { sizesTried, cause: lastErr.details || null },
        });
      }
      throw lastErr || new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, '画图失败', { status: 502 });
    }
    const img = result.images[0];
    const ext = img.mime === 'image/jpeg' ? 'jpg' : (img.mime === 'image/webp' ? 'webp' : 'png');
    const fileName = `char_${characterId}_${Date.now().toString(36)}_${randomToken(3)}.${ext}`;
    const buffer = await fsp.readFile(img.absolutePath);
    await this.store.writeImage(projectId, fileName, buffer);
    await fsp.rm(img.absolutePath, { force: true }).catch(() => {});
    const dims = readImageDimensions(buffer, img.mime);
    const image = {
      fileName, path: `images/${fileName}`, source: 'generated', prompt: fullPrompt,
      model: result.model || null, requestedModel: result.requestedModel || null, fallbackUsed: Boolean(result.fallbackUsed),
      size: usedSize, seed: img.seed ?? null, mime: img.mime, bytes: buffer.length,
      width: dims.width, height: dims.height, createdAt: this.now().toISOString(),
    };
    const out = await this._appendImage(projectId, characterId, image);
    this.logger?.info?.('人物形象图已生成', { projectId, characterId, fileName, model: image.model, size: usedSize, fallbackUsed: image.fallbackUsed });
    return { ...out, sizesTried };
  }

  /**
   * 上传本地图片作为人物形象图：PNG/JPG/WEBP，按魔数校验，大小上限 security.maxImageBytes。
   * @param {{buffer:Buffer, filename?:string, contentType?:string}} file
   */
  async uploadImage(projectId, characterId, file) {
    if (!file || !Buffer.isBuffer(file.buffer) || file.buffer.length === 0) {
      throw new AppError(ErrorCodes.IMAGE_INVALID, '上传的图片为空或缺少文件（multipart 字段 file）', { status: 400 });
    }
    const eff = this.settings.getEffective();
    const limit = eff.security?.maxImageBytes || 8 * 1024 * 1024;
    if (file.buffer.length > limit) {
      throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `图片过大（${file.buffer.length} 字节），上限 ${limit} 字节`, { status: 413, details: { limit } });
    }
    const mime = sniffImageMime(file.buffer);
    if (!mime || !ALLOWED_UPLOAD_MIME[mime]) {
      throw new AppError(ErrorCodes.IMAGE_INVALID, '仅支持 PNG / JPG / WEBP 图片（按文件头魔数校验；不接受 GIF/SVG/伪装扩展名的文件）', { status: 400, details: { allowed: ['png', 'jpg', 'jpeg', 'webp'] } });
    }
    const bible = await this.store.getBible(projectId);
    const character = (bible.characters || []).find((x) => x.id === characterId);
    if (!character) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId } });
    const ext = ALLOWED_UPLOAD_MIME[mime];
    const fileName = `char_${characterId}_${Date.now().toString(36)}_${randomToken(3)}.${ext}`;
    await this.store.writeImage(projectId, fileName, file.buffer);
    const originalFilename = String(file.filename || '').replace(/[\\/]/g, '_').slice(0, 120);
    const dims = readImageDimensions(file.buffer, mime);
    const image = {
      fileName, path: `images/${fileName}`, source: 'uploaded', prompt: null, model: null,
      originalFilename, mime, bytes: file.buffer.length, width: dims.width, height: dims.height, createdAt: this.now().toISOString(),
    };
    const out = await this._appendImage(projectId, characterId, image);
    this.logger?.info?.('人物形象图已上传', { projectId, characterId, fileName, bytes: image.bytes });
    return out;
  }

  /** 读取受控媒体（只允许 images/ 下的 png/jpg/jpeg/webp 白名单文件）。不存在/非法文件名返回 null。 */
  async readMedia(projectId, fileName) {
    const resolved = this.store.resolveImagePath(projectId, fileName);
    if (!resolved) return null;
    let buffer;
    try {
      const st = await fsp.stat(resolved);
      if (!st.isFile()) return null;
      buffer = await fsp.readFile(resolved);
    } catch {
      return null;
    }
    const ext = (fileName.split('.').pop() || '').toLowerCase();
    const mime = EXT_MIME[ext] || 'application/octet-stream';
    return { buffer, mime, fileName };
  }
}

export { stripWhitespace, toText };
