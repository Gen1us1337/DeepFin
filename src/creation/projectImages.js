import fsp from 'node:fs/promises';
import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { sniffImageMime } from '../models/image.js';

const ALLOWED_UPLOAD_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_CAPTION = 300;
const MAX_SCENE_DESCRIPTION = 1200;

/**
 * 从图片文件头解析像素尺寸（PNG / JPEG / WEBP / GIF）；失败返回 { width:null, height:null }，不抛错。
 * 仅解析头部，不依赖第三方库，不做完整解码。
 */
export function readImageDimensions(buffer, mime = '') {
  const none = { width: null, height: null };
  if (!Buffer.isBuffer(buffer) || buffer.length < 10) return none;
  try {
    // PNG：8 字节签名 + IHDR（长度 4 + 'IHDR' 4 + width 4 + height 4）
    if (buffer.length >= 24 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
      const width = buffer.readUInt32BE(16); const height = buffer.readUInt32BE(20);
      if (width > 0 && height > 0 && width <= 100000 && height <= 100000) return { width, height };
      return none;
    }
    // GIF：宽高各 2 字节小端
    if (buffer.length >= 10 && buffer.subarray(0, 3).toString('ascii') === 'GIF') {
      const width = buffer.readUInt16LE(6); const height = buffer.readUInt16LE(8);
      return width > 0 && height > 0 ? { width, height } : none;
    }
    // WEBP：RIFF....WEBP + VP8 / VP8L / VP8X
    if (buffer.length >= 30 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
      const chunk = buffer.subarray(12, 16).toString('ascii');
      if (chunk === 'VP8X') {
        const width = 1 + (buffer[24] | (buffer[25] << 8) | (buffer[26] << 16));
        const height = 1 + (buffer[27] | (buffer[28] << 8) | (buffer[29] << 16));
        return width > 0 && height > 0 ? { width, height } : none;
      }
      if (chunk === 'VP8 ') {
        if (buffer[23] !== 0x9d || buffer[24] !== 0x01 || buffer[25] !== 0x2a) return none;
        const width = buffer.readUInt16LE(26) & 0x3fff; const height = buffer.readUInt16LE(28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : none;
      }
      if (chunk === 'VP8L') {
        if (buffer[20] !== 0x2f) return none;
        const bits = buffer.readUInt32LE(21);
        const width = 1 + (bits & 0x3fff); const height = 1 + ((bits >> 14) & 0x3fff);
        return width > 0 && height > 0 ? { width, height } : none;
      }
      return none;
    }
    // JPEG：扫描段标记，找到 SOF0..SOF3 / SOF5..SOF7 / SOF9..SOF11 / SOF13..SOF15
    if (buffer[0] === 0xff && buffer[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buffer.length) {
        if (buffer[i] !== 0xff) { i++; continue; }
        let marker = buffer[i + 1];
        while (marker === 0xff) { i++; marker = buffer[i + 1]; }
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        if (marker === 0xd9 || marker === 0xda) break;
        if (i + 4 > buffer.length) break;
        const segLen = buffer.readUInt16BE(i + 2);
        if (segLen < 2) break;
        const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7) || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf);
        if (isSof) {
          const height = buffer.readUInt16BE(i + 5); const width = buffer.readUInt16BE(i + 7);
          return width > 0 && height > 0 ? { width, height } : none;
        }
        i += 2 + segLen;
      }
      return none;
    }
  } catch { /* 截断/损坏文件不抛错 */ }
  return none;
}

function trimSceneDescription(value) {
  if (typeof value !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'sceneDescription 必须是字符串', { status: 400, details: { field: 'sceneDescription' } });
  const s = value.replace(/\r\n?/g, '\n').trim();
  if (s.length > MAX_SCENE_DESCRIPTION) throw new AppError(ErrorCodes.VALIDATION_ERROR, `sceneDescription 长度不能超过 ${MAX_SCENE_DESCRIPTION}`, { status: 400, details: { field: 'sceneDescription' } });
  return s;
}

function trimCaption(value, { max = MAX_CAPTION, field = 'caption', required = false } = {}) {
  if (typeof value !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 必须是字符串`, { status: 400, details: { field } });
  const s = value.replace(/\r\n?/g, '\n').trim();
  if (required && !s) throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 不能为空`, { status: 400, details: { field } });
  if (s.length > max) throw new AppError(ErrorCodes.VALIDATION_ERROR, `${field} 长度不能超过 ${max}`, { status: 400, details: { field } });
  return s;
}

/**
 * 作品图片库（data/projects/<id>/images.json + images/<file>）：
 * - 统一管理 AI 生成图 / 上传图（章节插图、人物形象图、后续画图工坊共用同一图库）；
 * - 兼容旧数据：人物 current.image 尚未登记的，会在首次访问图片库时懒登记（file 去重）；
 * - 文件名只使用受控格式 `<id>.<ext>`，媒体读取仍走 `/projects/:id/media/:file`（白名单 png/jpg/jpeg/webp）。
 * 记录字段：{ id, type:'generated'|'uploaded', file, mime, bytes, characterId: string|null, caption, style, prompt, model, width, height, createdAt, source }
 */
export class ProjectImageService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, settings, logger, now = () => new Date() }) {
    this.store = store;
    this.settings = settings;
    this.logger = logger;
    this.now = now;
  }

  _url(projectId, file) {
    return `/api/v1/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(file)}`;
  }

  _view(projectId, img) {
    return {
      id: img.id, type: img.type, file: img.file, url: this._url(projectId, img.file), mime: img.mime || null, bytes: img.bytes || null,
      characterId: img.characterId ?? null, caption: img.caption || '', sceneDescription: img.sceneDescription || '',
      style: img.style ?? null, styleName: img.styleName ?? null, stylePrompt: img.stylePrompt ?? null, stylePresetId: img.stylePresetId ?? null,
      prompt: img.prompt ?? null, model: img.model ?? null, requestedModel: img.requestedModel ?? null, fallbackUsed: img.fallbackUsed ?? null,
      size: img.size ?? null, aspect: img.aspect ?? null, freeform: img.freeform ?? null,
      width: img.width ?? null, height: img.height ?? null, createdAt: img.createdAt, source: img.source || null,
    };
  }

  /**
   * 把故事圣经 characters[].image（M2 旧数据 / 人物图鉴当前形象图）懒登记进图片库：
   * 同一 file 已登记则跳过；不改写旧字段（用户可见行为与 M2 兼容）。
   */
  async _syncCharacterImages(projectId) {
    const bible = await this.store.getBible(projectId);
    const chars = Array.isArray(bible.characters) ? bible.characters : [];
    const pending = [];
    for (const c of chars) {
      const img = c?.image;
      if (!img || !img.fileName) continue;
      pending.push({ characterId: c.id, characterName: c.name || '', image: img });
    }
    if (pending.length === 0) return;
    await this.store.mutateImageIndex(projectId, (idx) => {
      const existingFiles = new Set(idx.images.map((x) => x.file));
      for (const { characterId, characterName, image } of pending) {
        if (existingFiles.has(image.fileName)) continue;
        const rec = {
          id: newId('img', 4), type: image.source === 'uploaded' ? 'uploaded' : 'generated', file: image.fileName,
          mime: image.mime || null, bytes: image.bytes || null, characterId,
          caption: `${characterName || '人物'}·形象图`, sceneDescription: image.sceneDescription || '', style: image.style || null,
          styleName: image.styleName || null, stylePrompt: image.stylePrompt || null, stylePresetId: image.stylePresetId || null,
          prompt: image.prompt || null, model: image.model || null, width: image.width ?? null, height: image.height ?? null,
          createdAt: image.createdAt || this.now().toISOString(), source: 'character-portrait',
        };
        idx.images.push(rec);
        existingFiles.add(image.fileName);
      }
    });
  }

  /**
   * 里程碑 6：旧记录（M4 及更早）的 width/height 为 null 时，在读取图片库时按文件头懒回填并写回 images.json。
   * 只处理有文件且可解析出宽高的记录；文件缺失/损坏静默跳过（不阻塞列表/详情）。
   */
  async _backfillDimensions(projectId) {
    const idx = await this.store.getImageIndex(projectId);
    const pending = (idx.images || []).filter((x) => x && x.file && (x.width == null || x.height == null));
    if (pending.length === 0) return;
    const updates = [];
    for (const rec of pending) {
      try {
        const abs = this.store.resolveImagePath(projectId, rec.file);
        if (!abs) continue;
        const buf = await fsp.readFile(abs);
        const dims = readImageDimensions(buf, rec.mime || '');
        if (dims.width && dims.height) updates.push([rec.id, dims.width, dims.height]);
      } catch { /* 文件缺失/不可读：保持 null，不阻塞读取 */ }
    }
    if (updates.length === 0) return;
    await this.store.mutateImageIndex(projectId, (ix) => {
      for (const [id, width, height] of updates) {
        const rec = ix.images.find((x) => x.id === id);
        if (rec) { rec.width = width; rec.height = height; }
      }
    });
  }

  /** 图片库列表（按创建时间倒序；含旧人物形象图懒登记与旧记录宽高懒回填）。 */
  async list(projectId) {
    await this._syncCharacterImages(projectId);
    await this._backfillDimensions(projectId);
    const idx = await this.store.getImageIndex(projectId);
    const items = idx.images.slice().sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return { items: items.map((x) => this._view(projectId, x)) };
  }

  /** 有效图片 id 集合（章节保存/读取时用于清理失效引用）。 */
  async validIds(projectId) {
    await this._syncCharacterImages(projectId);
    const idx = await this.store.getImageIndex(projectId);
    return new Set(idx.images.map((x) => x.id));
  }

  async get(projectId, imageId) {
    await this._syncCharacterImages(projectId);
    await this._backfillDimensions(projectId);
    const idx = await this.store.getImageIndex(projectId);
    const found = idx.images.find((x) => x.id === imageId);
    if (!found) throw new AppError(ErrorCodes.IMAGE_NOT_FOUND, '图片不存在', { status: 404, details: { imageId } });
    return this._view(projectId, found);
  }

  /** 人物形象图入库（由 CharacterService 在生成/上传成功后调用；同 file 去重）。 */
  async registerCharacterImage(projectId, characterId, characterName, image) {
    const nowIso = this.now().toISOString();
    let rec = null;
    await this.store.mutateImageIndex(projectId, (idx) => {
      let found = idx.images.find((x) => x.file === image.fileName);
      if (!found) {
        found = {
          id: newId('img', 4), type: image.source === 'uploaded' ? 'uploaded' : 'generated', file: image.fileName,
          mime: image.mime || null, bytes: image.bytes || null, characterId: characterId || null,
          caption: image.caption || `${characterName || '人物'}·形象图`, sceneDescription: image.sceneDescription || '',
          style: image.style || null, styleName: image.styleName || null, stylePrompt: image.stylePrompt || null,
          stylePresetId: image.stylePresetId || null, prompt: image.prompt || null, model: image.model || null,
          requestedModel: image.requestedModel || null, fallbackUsed: image.fallbackUsed ?? null, size: image.size || null,
          width: image.width ?? null, height: image.height ?? null, aspect: image.aspect || null, freeform: false,
          createdAt: image.createdAt || nowIso,
          source: image.source === 'uploaded' ? 'character-upload' : (image.source === 'character' ? 'character' : 'character-portrait'),
        };
        idx.images.push(found);
      }
      rec = found;
    });
    return this._view(projectId, rec);
  }

  /**
   * 登记画图工坊生成的图片（写入 images/<file> 并追加索引）。
   * @param {string} projectId
   * @param {object} input { fileName, buffer, mime, characterId?, caption?, sceneDescription?, style?, styleName?, stylePrompt?, stylePresetId?,
   *   prompt?, model?, requestedModel?, fallbackUsed?, size?, aspect?, freeform?, width?, height?, source?, createdAt? }
   */
  async registerGenerated(projectId, input = {}) {
    if (!Buffer.isBuffer(input.buffer) || input.buffer.length === 0) throw new AppError(ErrorCodes.IMAGE_INVALID, '生成的图片数据为空', { status: 400 });
    if (!input.fileName || !/^[A-Za-z0-9_.-]{1,120}$/.test(input.fileName)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '生成图片文件名非法', { status: 400 });
    const nowIso = this.now().toISOString();
    const rec = {
      id: newId('img', 4), type: 'generated', file: input.fileName, mime: input.mime || null, bytes: input.buffer.length,
      characterId: input.characterId || null, caption: input.caption || '', sceneDescription: input.sceneDescription || '',
      style: input.style || null, styleName: input.styleName || null, stylePrompt: input.stylePrompt || null,
      stylePresetId: input.stylePresetId || null, prompt: input.prompt || null, model: input.model || null,
      requestedModel: input.requestedModel || null, fallbackUsed: input.fallbackUsed ?? null, size: input.size || null,
      aspect: input.aspect || null, freeform: Boolean(input.freeform),
      width: input.width ?? null, height: input.height ?? null,
      createdAt: input.createdAt || nowIso, source: input.source || 'gallery',
    };
    await this.store.writeImage(projectId, rec.file, input.buffer);
    await this.store.mutateImageIndex(projectId, (idx) => { idx.images.push(rec); });
    return this._view(projectId, rec);
  }

  /**
   * 上传本地图片到项目图片库（PNG/JPG/WEBP，按魔数校验；GIF/SVG/伪装格式拒绝；≤ security.maxImageBytes）。
   * @param {{buffer:Buffer, filename?:string, contentType?:string, caption?:string}} input
   */
  async upload(projectId, input = {}) {
    const { buffer, filename = '', caption = '' } = input;
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new AppError(ErrorCodes.IMAGE_INVALID, '上传的图片为空或缺少文件（multipart 字段 file）', { status: 400, details: { field: 'file' } });
    }
    const eff = this.settings.getEffective();
    const limit = eff.security?.maxImageBytes || 8 * 1024 * 1024;
    if (buffer.length > limit) {
      throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `图片过大（${buffer.length} 字节），上限 ${limit} 字节`, { status: 413, details: { limit, size: buffer.length } });
    }
    const mime = sniffImageMime(buffer);
    if (!mime || !ALLOWED_UPLOAD_MIME[mime]) {
      throw new AppError(ErrorCodes.IMAGE_INVALID, '仅支持 PNG / JPG / WEBP 图片（按文件头魔数校验；不接受 GIF/SVG/伪装扩展名的文件）', { status: 400, details: { allowed: ['png', 'jpg', 'jpeg', 'webp'] } });
    }
    const cap = caption === undefined || caption === null ? '' : trimCaption(String(caption));
    const id = newId('img', 4);
    const ext = ALLOWED_UPLOAD_MIME[mime];
    const fileName = `${id}.${ext}`;
    await this.store.writeImage(projectId, fileName, buffer);
    const dims = readImageDimensions(buffer, mime);
    const rec = {
      id, type: 'uploaded', file: fileName, mime, bytes: buffer.length, characterId: null, caption: cap, sceneDescription: '',
      style: null, styleName: null, stylePrompt: null, prompt: null, model: null,
      width: dims.width, height: dims.height, createdAt: this.now().toISOString(), source: 'library-upload',
      originalFilename: String(filename || '').replace(/[\\/]/g, '_').slice(0, 120),
    };
    await this.store.mutateImageIndex(projectId, (idx) => { idx.images.push(rec); });
    this.logger?.info?.('项目图片库已上传图片', { projectId, imageId: id, bytes: buffer.length, mime });
    return { image: this._view(projectId, rec) };
  }

  /** 更新图注 / 画面情节描述（body 仅 caption、sceneDescription；至少一项）。 */
  async update(projectId, imageId, patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400 });
    for (const key of Object.keys(patch)) {
      if (!['caption', 'sceneDescription'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的字段：${key}`, { status: 400, details: { field: key } });
    }
    const hasCaption = Object.prototype.hasOwnProperty.call(patch, 'caption');
    const hasScene = Object.prototype.hasOwnProperty.call(patch, 'sceneDescription');
    if (!hasCaption && !hasScene) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段（caption 或 sceneDescription）', { status: 400, details: { field: 'caption' } });
    const caption = hasCaption ? trimCaption(patch.caption) : undefined;
    const sceneDescription = hasScene ? trimSceneDescription(patch.sceneDescription) : undefined;
    await this._syncCharacterImages(projectId);
    const updated = await this.store.mutateImageIndex(projectId, (idx) => {
      const rec = idx.images.find((x) => x.id === imageId);
      if (!rec) throw new AppError(ErrorCodes.IMAGE_NOT_FOUND, '图片不存在', { status: 404, details: { imageId } });
      if (hasCaption) rec.caption = caption;
      if (hasScene) rec.sceneDescription = sceneDescription;
      return { ...rec };
    });
    return { image: this._view(projectId, updated) };
  }

  /**
   * 删除图片：移出索引并删 images/ 文件；若被人物当前形象图/历史引用，同时解除引用。
   * 章节里残留的图片标记会在读取/保存/导出时被自动清理（不需要逐章改写）。
   */
  async remove(projectId, imageId) {
    await this._syncCharacterImages(projectId);
    const removed = await this.store.mutateImageIndex(projectId, (idx) => {
      const i = idx.images.findIndex((x) => x.id === imageId);
      if (i < 0) throw new AppError(ErrorCodes.IMAGE_NOT_FOUND, '图片不存在', { status: 404, details: { imageId } });
      return idx.images.splice(i, 1)[0];
    });
    // 解除人物形象图引用（保持 story-bible 与图库一致）
    try {
      await this.store.mutateBible(projectId, (b) => {
        let changed = false;
        for (const c of b.characters || []) {
          if (c.image && (c.image.libraryId === imageId || c.image.fileName === removed.file)) { c.image = null; changed = true; }
          if (Array.isArray(c.imageHistory)) {
            const before = c.imageHistory.length;
            c.imageHistory = c.imageHistory.filter((h) => h && h.fileName !== removed.file);
            if (c.imageHistory.length !== before) changed = true;
          }
        }
        return changed;
      });
    } catch { /* 人物清理失败不影响图片删除 */ }
    await this.store.deleteImageFile(projectId, removed.file);
    this.logger?.info?.('项目图片库已删除图片', { projectId, imageId, file: removed.file });
    return { deleted: true, id: imageId };
  }
}
