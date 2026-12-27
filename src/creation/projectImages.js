import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { sniffImageMime } from '../models/image.js';

const ALLOWED_UPLOAD_MIME = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
const MAX_CAPTION = 300;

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
      characterId: img.characterId ?? null, caption: img.caption || '', style: img.style ?? null, prompt: img.prompt ?? null, model: img.model ?? null,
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
          caption: `${characterName || '人物'}·形象图`, style: null, prompt: image.prompt || null, model: image.model || null,
          width: null, height: null, createdAt: image.createdAt || this.now().toISOString(), source: 'character-portrait',
        };
        idx.images.push(rec);
        existingFiles.add(image.fileName);
      }
    });
  }

  /** 图片库列表（按创建时间倒序；含旧人物形象图懒登记）。 */
  async list(projectId) {
    await this._syncCharacterImages(projectId);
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
          caption: `${characterName || '人物'}·形象图`, style: null, prompt: image.prompt || null, model: image.model || null,
          width: null, height: null, createdAt: image.createdAt || nowIso, source: 'character-portrait',
        };
        idx.images.push(found);
      }
      rec = found;
    });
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
    const rec = {
      id, type: 'uploaded', file: fileName, mime, bytes: buffer.length, characterId: null, caption: cap, style: null, prompt: null, model: null,
      width: null, height: null, createdAt: this.now().toISOString(), source: 'library-upload',
      originalFilename: String(filename || '').replace(/[\\/]/g, '_').slice(0, 120),
    };
    await this.store.mutateImageIndex(projectId, (idx) => { idx.images.push(rec); });
    this.logger?.info?.('项目图片库已上传图片', { projectId, imageId: id, bytes: buffer.length, mime });
    return { image: this._view(projectId, rec) };
  }

  /** 更新图注/情节描述（body 仅 caption）。 */
  async update(projectId, imageId, patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400 });
    for (const key of Object.keys(patch)) {
      if (key !== 'caption') throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持的字段：${key}`, { status: 400, details: { field: key } });
    }
    if (!Object.prototype.hasOwnProperty.call(patch, 'caption')) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段（caption）', { status: 400, details: { field: 'caption' } });
    const caption = trimCaption(patch.caption);
    await this._syncCharacterImages(projectId);
    const updated = await this.store.mutateImageIndex(projectId, (idx) => {
      const rec = idx.images.find((x) => x.id === imageId);
      if (!rec) throw new AppError(ErrorCodes.IMAGE_NOT_FOUND, '图片不存在', { status: 404, details: { imageId } });
      rec.caption = caption;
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
