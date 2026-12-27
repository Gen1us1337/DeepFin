import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { PLUGIN_ID_RE, validateManifest } from './manifest.js';

function marketError(code, message, details, status = 502) {
  return new AppError(code, message, { status, details });
}

/**
 * 插件市场：读取注册表（URL 或本地文件）、列出条目、按条目下载插件 zip 并交给 PluginManager 安装。
 *
 * 注册表 JSON 规范：
 * {
 *   "schemaVersion": 1,
 *   "name": "DeepFin 插件市场",
 *   "updatedAt": "2026-12-27T00:00:00.000Z",
 *   "plugins": [
 *     { "id": "example-markdown-format", "name": "Markdown 书籍格式（示例插件）", "version": "1.0.0",
 *       "description": "...", "author": "DeepFin", "apiVersion": "1", "permissions": ["bookFormat"],
 *       "available": true, "downloadUrl": "packages/example-markdown-format-1.0.0.zip", "homepage": "..." },
 *     { "id": "deepfin.pdf", "name": "PDF 解析插件（占位）", "version": "0.0.0", "apiVersion": "1",
 *       "available": false, "message": "后续里程碑提供" }
 *   ]
 * }
 * downloadUrl 可为相对注册表所在位置（URL 相对路径或本地相对路径）或绝对 http(s) URL。
 */
export class MarketManager {
  /**
   * @param {object} deps
   * @param {import('./loader.js').PluginManager} deps.plugins
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {string} deps.rootDir 项目根（解析本地相对 registryUrl）
   * @param {object} [deps.logger]
   * @param {typeof fetch} [deps.fetchImpl]
   * @param {number} [deps.timeoutMs]
   * @param {number} [deps.maxDownloadBytes]
   */
  constructor({ plugins, settings, rootDir, logger, fetchImpl = globalThis.fetch, timeoutMs = 10000, maxDownloadBytes = 20 * 1024 * 1024 }) {
    this.plugins = plugins;
    this.settings = settings;
    this.rootDir = rootDir;
    this.logger = logger;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.maxDownloadBytes = maxDownloadBytes;
  }

  _registryUrl() {
    const url = String(this.settings.getEffective()?.market?.registryUrl || '').trim();
    if (!url) throw marketError(ErrorCodes.MARKET_UNAVAILABLE, '未配置插件市场注册表地址（设置 → market.registryUrl）');
    return url;
  }

  /** 读取并校验注册表，返回 {registry, source:{kind:'url'|'file', href, dir?, url?}, entries}。 */
  async _loadRegistry() {
    const registryUrl = this._registryUrl();
    let text;
    let source;
    if (/^https?:\/\//i.test(registryUrl)) {
      let res;
      try {
        res = await this.fetchImpl(registryUrl, { signal: AbortSignal.timeout(this.timeoutMs), headers: { accept: 'application/json' } });
      } catch (err) {
        throw marketError(ErrorCodes.MARKET_UNAVAILABLE, `插件市场暂时不可用：无法连接注册表（${err?.name === 'TimeoutError' ? '超时' : '网络错误'}）`, { registryUrl });
      }
      if (!res.ok) {
        throw marketError(ErrorCodes.MARKET_UNAVAILABLE, `插件市场暂时不可用：注册表返回 HTTP ${res.status}`, { registryUrl, status: res.status });
      }
      text = await res.text().catch(() => '');
      source = { kind: 'url', href: registryUrl, url: res.url || registryUrl };
    } else {
      const file = path.isAbsolute(registryUrl) ? registryUrl : path.resolve(this.rootDir, registryUrl);
      try {
        text = await fsp.readFile(file, 'utf8');
      } catch (err) {
        throw marketError(ErrorCodes.MARKET_UNAVAILABLE, `插件市场暂时不可用：无法读取本地注册表（${err?.code === 'ENOENT' ? '文件不存在' : err?.code || '读取失败'}）`, { registryUrl });
      }
      source = { kind: 'file', href: registryUrl, dir: path.dirname(file) };
    }
    let registry;
    try {
      registry = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch {
      throw marketError(ErrorCodes.MARKET_INVALID, '插件市场注册表不是合法 JSON', { registryUrl });
    }
    if (!registry || typeof registry !== 'object' || Array.isArray(registry) || !Array.isArray(registry.plugins)) {
      throw marketError(ErrorCodes.MARKET_INVALID, '插件市场注册表缺少 plugins 数组', { registryUrl });
    }
    const entries = registry.plugins.map((e, i) => this._normalizeEntry(e, i, registryUrl));
    return { registry: { schemaVersion: registry.schemaVersion ?? 1, name: registry.name || '插件市场', updatedAt: registry.updatedAt || null }, source, entries };
  }

  _normalizeEntry(e, index, registryUrl) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) {
      throw marketError(ErrorCodes.MARKET_INVALID, `注册表第 ${index + 1} 个条目不是对象`, { registryUrl, index });
    }
    if (typeof e.id !== 'string' || !PLUGIN_ID_RE.test(e.id)) {
      throw marketError(ErrorCodes.MARKET_INVALID, `注册表条目 id 非法（第 ${index + 1} 项）`, { registryUrl, index });
    }
    if (typeof e.name !== 'string' || !e.name.trim()) {
      throw marketError(ErrorCodes.MARKET_INVALID, `注册表条目 ${e.id} 缺少 name`, { registryUrl, index });
    }
    return {
      id: e.id,
      name: e.name.trim(),
      version: typeof e.version === 'string' ? e.version : '0.0.0',
      description: typeof e.description === 'string' ? e.description : '',
      author: typeof e.author === 'string' ? e.author : '',
      apiVersion: e.apiVersion !== undefined ? String(e.apiVersion) : null,
      permissions: Array.isArray(e.permissions) ? e.permissions.filter((p) => typeof p === 'string') : [],
      homepage: typeof e.homepage === 'string' ? e.homepage : '',
      available: e.available !== false && typeof e.downloadUrl === 'string' && e.downloadUrl.trim().length > 0,
      downloadUrl: typeof e.downloadUrl === 'string' ? e.downloadUrl.trim() : '',
      message: typeof e.message === 'string' ? e.message : '',
      category: typeof e.category === 'string' ? e.category : '',
    };
  }

  /** 市场列表：合并已安装状态；可用但下载地址协议非法时标 installable=false。 */
  async list() {
    await this.plugins.init();
    const { registry, source, entries } = await this._loadRegistry();
    const installed = new Map((await this.plugins._listInstalled()).map((p) => [p.id, p]));
    const items = entries.map((e) => {
      const inst = installed.get(e.id) || null;
      let installable = e.available;
      if (installable) {
        try { this._resolveDownload(e.downloadUrl, source); } catch { installable = false; }
      }
      return {
        ...e,
        installable,
        installed: Boolean(inst),
        installedVersion: inst?.version || null,
        installedStatus: inst?.status || null,
        updateAvailable: Boolean(inst && inst.version && inst.version !== e.version),
      };
    });
    return {
      registryUrl: this._registryUrl(),
      registry: { name: registry.name, updatedAt: registry.updatedAt, schemaVersion: registry.schemaVersion },
      plugins: items,
    };
  }

  _resolveDownload(downloadUrl, source) {
    if (/^https?:\/\//i.test(downloadUrl)) return { kind: 'url', href: downloadUrl };
    if (source.kind === 'url') {
      return { kind: 'url', href: new URL(downloadUrl, source.url).href };
    }
    // 本地：相对注册表所在目录；拒绝越出该目录的 .. 路径
    const baseDir = path.resolve(source.dir);
    const resolved = path.resolve(baseDir, downloadUrl);
    if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
      throw marketError(ErrorCodes.MARKET_INVALID, '注册表 downloadUrl 越出市场目录', { downloadUrl });
    }
    return { kind: 'file', href: resolved };
  }

  /** 解析条目并下载 zip 字节。 */
  async _download(entry, source) {
    const target = this._resolveDownload(entry.downloadUrl, source);
    if (target.kind === 'file') {
      let buf;
      try {
        buf = await fsp.readFile(target.href);
      } catch (err) {
        throw marketError(ErrorCodes.PLUGIN_NOT_AVAILABLE, `插件包下载失败：本地文件不可读（${err?.code || '读取失败'}）`, { id: entry.id }, 404);
      }
      if (buf.length > this.maxDownloadBytes) {
        throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `插件包过大（上限 ${this.maxDownloadBytes} 字节）`, { status: 413, details: { limit: this.maxDownloadBytes } });
      }
      return buf;
    }
    let res;
    try {
      res = await this.fetchImpl(target.href, { signal: AbortSignal.timeout(this.timeoutMs) });
    } catch (err) {
      throw marketError(ErrorCodes.PLUGIN_NOT_AVAILABLE, `插件包下载失败：无法连接下载地址（${err?.name === 'TimeoutError' ? '超时' : '网络错误'}）`, { id: entry.id });
    }
    if (!res.ok) {
      throw marketError(ErrorCodes.PLUGIN_NOT_AVAILABLE, `插件包下载失败：HTTP ${res.status}`, { id: entry.id, status: res.status });
    }
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > this.maxDownloadBytes) {
      throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `插件包过大（上限 ${this.maxDownloadBytes} 字节）`, { status: 413, details: { limit: this.maxDownloadBytes } });
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > this.maxDownloadBytes) {
      throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `插件包过大（上限 ${this.maxDownloadBytes} 字节）`, { status: 413, details: { limit: this.maxDownloadBytes } });
    }
    return buf;
  }

  /**
   * 安装市场条目：下载 zip → PluginManager.installZip（校验 manifest、解压到 data/plugins/<id>、启用）。
   * @param {string} id
   * @returns {Promise<object>} 已安装插件信息
   */
  async install(id) {
    await this.plugins.init();
    if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, '插件不存在', { status: 404, details: { id } });
    const { source, entries } = await this._loadRegistry();
    const entry = entries.find((e) => e.id === id);
    if (!entry) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `市场中没有该插件：${id}`, { status: 404, details: { id } });
    if (!entry.available) {
      throw new AppError(ErrorCodes.PLUGIN_NOT_AVAILABLE, entry.message || `插件「${entry.name}」暂未提供下载（占位条目）`, { status: 409, details: { id, available: false } });
    }
    const buf = await this._download(entry, source);
    try {
      return await this.plugins.installZip(buf, { source: 'market', expectedId: id });
    } catch (err) {
      if (isAppError(err)) throw err;
      throw new AppError(ErrorCodes.PLUGIN_INSTALL_FAILED, `安装插件失败：${err?.message || err}`, { status: 422, details: { id } });
    }
  }
}

// 供测试/工具复用的注册表条目基本校验（不含 hostApiVersion 兼容检查）。
export function validateRegistryEntryBasic(entry) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.id !== 'string' || !PLUGIN_ID_RE.test(entry.id)) return false;
  if (typeof entry.name !== 'string' || !entry.name.trim()) return false;
  return true;
}

export { validateManifest };
