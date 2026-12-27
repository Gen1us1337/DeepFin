import { AppError, ErrorCodes } from '../core/errors.js';

/** 本里程碑不内置、计划由插件市场提供的格式（用于提示与市场占位）。 */
export const PLUGIN_REQUIRED_FORMATS = Object.freeze([
  {
    extension: 'pdf',
    name: 'PDF',
    pluginId: 'deepfin.pdf',
    message: '需安装插件：PDF 原生解析不在 DeepFin 内置范围，请到插件市场安装 PDF 解析插件（当前为占位条目，解析实现将在后续插件中提供）。',
  },
  {
    extension: 'docx',
    name: 'DOCX',
    pluginId: 'deepfin.docx',
    message: '需安装插件：DOCX 原生解析不在 DeepFin 内置范围，请到插件市场安装 DOCX 解析插件（当前为占位条目，解析实现将在后续插件中提供）。',
  },
]);

function normalizeExt(ext) {
  return String(ext || '').trim().toLowerCase().replace(/^\./, '');
}

/**
 * 书籍格式注册表：内置 TXT/EPUB 与插件注册的新格式统一路由。
 * 插件注册的格式在插件禁用/卸载时按 pluginId 批量注销。
 */
export class FormatRegistry {
  constructor() {
    /** @type {Map<string, any>} */
    this._formats = new Map();
  }

  /**
   * 注册格式。
   * @param {object} spec
   * @param {string} spec.id 唯一格式 ID（如 txt / epub / markdown）
   * @param {string} spec.name 显示名称
   * @param {string[]} spec.extensions 支持的扩展名（不含点，大小写不敏感）
   * @param {(buffer: Buffer, ctx: object) => Promise<any>|any} spec.parse 解析函数，返回 {title?, author?, chapters:[{title,content}], warnings?}
   * @param {'builtin'|'plugin'} [spec.source]
   * @param {string|null} [spec.pluginId]
   */
  register(spec) {
    if (!spec || typeof spec !== 'object') throw new AppError('FORMAT_INVALID', '格式注册参数必须是对象', { status: 400 });
    if (typeof spec.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(spec.id)) {
      throw new AppError('FORMAT_INVALID', '格式 id 非法（小写字母/数字/._-，2~64 位）', { status: 400, details: { id: spec.id } });
    }
    if (typeof spec.name !== 'string' || !spec.name.trim()) {
      throw new AppError('FORMAT_INVALID', '格式缺少 name', { status: 400, details: { id: spec.id } });
    }
    const extensions = [...new Set((Array.isArray(spec.extensions) ? spec.extensions : []).map(normalizeExt).filter((e) => /^[a-z0-9][a-z0-9+_-]{0,15}$/.test(e)))];
    if (extensions.length === 0) {
      throw new AppError('FORMAT_INVALID', '格式至少需要声明一个合法扩展名', { status: 400, details: { id: spec.id } });
    }
    if (typeof spec.parse !== 'function') {
      throw new AppError('FORMAT_INVALID', '格式缺少 parse(buffer, ctx) 函数', { status: 400, details: { id: spec.id } });
    }
    if (this._formats.has(spec.id)) {
      throw new AppError('FORMAT_CONFLICT', `格式 id 已存在：${spec.id}`, { status: 409, details: { id: spec.id, existingSource: this._formats.get(spec.id).source } });
    }
    for (const ext of extensions) {
      const existing = this.getByExtension(ext);
      if (existing) {
        throw new AppError('FORMAT_CONFLICT', `扩展名 .${ext} 已被格式 ${existing.id} 占用`, { status: 409, details: { extension: ext, existingId: existing.id } });
      }
    }
    const descriptor = {
      id: spec.id,
      name: spec.name.trim(),
      extensions,
      parse: spec.parse,
      source: spec.source === 'plugin' ? 'plugin' : 'builtin',
      pluginId: spec.pluginId ?? null,
      registeredAt: new Date().toISOString(),
    };
    this._formats.set(descriptor.id, descriptor);
    return this.publicView(descriptor);
  }

  /** 注销指定格式；不存在返回 false。 */
  unregister(id) {
    return this._formats.delete(id);
  }

  /** 注销某插件的全部格式，返回注销数量。 */
  unregisterByPlugin(pluginId) {
    let n = 0;
    for (const [id, fmt] of this._formats) {
      if (fmt.pluginId === pluginId) { this._formats.delete(id); n++; }
    }
    return n;
  }

  getById(id) {
    return this._formats.get(String(id || '').toLowerCase()) ?? null;
  }

  getByExtension(ext) {
    const e = normalizeExt(ext);
    if (!e) return null;
    for (const fmt of this._formats.values()) {
      if (fmt.extensions.includes(e)) return fmt;
    }
    return null;
  }

  /** 对外公开描述（不含 parse 函数）。 */
  publicView(fmt) {
    return { id: fmt.id, name: fmt.name, extensions: [...fmt.extensions], source: fmt.source, pluginId: fmt.pluginId };
  }

  list() {
    return [...this._formats.values()].map((f) => this.publicView(f));
  }
}
