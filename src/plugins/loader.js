import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { AppError, ErrorCodes, isAppError } from '../core/errors.js';
import { atomicWriteFile, ensureDir, readJson, removePath } from '../core/atomic.js';
import { randomToken } from '../core/ids.js';
import { readZipEntries, ZipError } from '../core/zip.js';
import { validateManifest, PLUGIN_ID_RE, HOST_API_VERSION } from './manifest.js';
import { createPluginContext } from './context.js';

const STATE_FILE = 'plugins-state.json';

/** 把 ZIP 内路径归一化为安全的相对路径；越界/非法返回 null。 */
function safeZipPath(name) {
  const raw = String(name || '').replace(/\\/g, '/');
  if (!raw || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) return null;
  const parts = [];
  for (const seg of raw.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' || seg.includes(':') || seg.includes('\0')) return null;
    parts.push(seg);
  }
  return parts.length ? parts.join('/') : null;
}

function pluginError(code, message, details, status = 422) {
  return new AppError(code, message, { status, details });
}

/**
 * 插件管理器：安装（zip）/ 启用 / 禁用 / 卸载 / 启动后自动加载。
 *
 * 目录：data/plugins/<pluginId>/（解压后的插件文件）
 * 状态：data/plugins/plugins-state.json（{version:1, plugins:{<id>:{enabled,installedAt,source,version}}}）
 * 加载：同进程 ESM 动态 import（带 cache-bust 查询串），调用模块导出的 activate(context)。
 * 失败隔离：单个插件加载失败只记录在该插件状态中（status:'error'），不影响宿主与其他插件；
 *           已注册的格式在失败时回滚注销。
 */
export class PluginManager {
  /**
   * @param {object} deps
   * @param {string} deps.pluginsDir data/plugins 绝对路径
   * @param {import('../books/formatRegistry.js').FormatRegistry} deps.formats
   * @param {object} [deps.logger]
   * @param {string} [deps.hostApiVersion]
   * @param {number} [deps.maxZipBytes] 插件 zip 体积上限（默认 20MB）
   */
  constructor({ pluginsDir, formats, logger, hostApiVersion = HOST_API_VERSION, maxZipBytes = 20 * 1024 * 1024 }) {
    this.pluginsDir = pluginsDir;
    this.formats = formats;
    this.logger = logger;
    this.hostApiVersion = hostApiVersion;
    this.maxZipBytes = maxZipBytes;
    this.stateFile = path.join(pluginsDir, STATE_FILE);
    this._state = { version: 1, plugins: {} };
    /** @type {Map<string, {status:'loaded'|'disabled'|'error', error:object|null, manifest:object|null, formats:string[]}>} */
    this._runtime = new Map();
    /** @type {Map<string, object|null>} */
    this._manifests = new Map();
    this._initPromise = null;
    this._queue = Promise.resolve();
    this._loadSeq = 0;
  }

  /** 串行化所有写操作。 */
  _exclusive(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.then(() => {}, () => {});
    return run;
  }

  /** 读取状态文件 + 发现目录 + 加载所有启用插件。幂等。 */
  init() {
    if (!this._initPromise) this._initPromise = this._init();
    return this._initPromise;
  }

  async _init() {
    await ensureDir(this.pluginsDir);
    let state = null;
    try {
      state = await readJson(this.stateFile, null);
    } catch (err) {
      this.logger?.warn?.('插件状态文件损坏，已按空状态处理', { message: err?.message });
    }
    if (!state || typeof state !== 'object' || !state.plugins || typeof state.plugins !== 'object') {
      state = { version: 1, plugins: {} };
    }
    this._state = { version: 1, plugins: { ...state.plugins } };
    let dirty = false;
    let entries = [];
    try { entries = await fsp.readdir(this.pluginsDir, { withFileTypes: true }); } catch { entries = []; }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.')) continue;
      if (!this._state.plugins[ent.name]) {
        let version = null;
        let installedAt = new Date().toISOString();
        try {
          const raw = await readJson(path.join(this.pluginsDir, ent.name, 'manifest.json'), null);
          version = typeof raw?.version === 'string' ? raw.version : null;
          installedAt = (await fsp.stat(path.join(this.pluginsDir, ent.name))).mtime.toISOString();
        } catch { /* 目录没有合法 manifest 时也记录，列表里标 error */ }
        this._state.plugins[ent.name] = { enabled: false, installedAt, source: 'local', version };
        dirty = true;
      }
    }
    for (const id of Object.keys(this._state.plugins)) {
      if (!PLUGIN_ID_RE.test(id)) {
        delete this._state.plugins[id];
        dirty = true;
      }
    }
    if (dirty) await this._persistState();

    // 启动时加载所有标记为启用的插件
    for (const [id, entry] of Object.entries(this._state.plugins)) {
      if (!entry.enabled) continue;
      try {
        await this._loadPlugin(id);
      } catch (err) {
        const rt = this._runtime.get(id) || {};
        this._runtime.set(id, {
          ...rt,
          status: 'error',
          error: { code: err?.code || ErrorCodes.PLUGIN_LOAD_FAILED, message: err?.message || String(err) },
          formats: [],
        });
        this.logger?.error?.('插件启动加载失败', { pluginId: id, code: err?.code, message: err?.message });
      }
    }
  }

  async _persistState() {
    await ensureDir(this.pluginsDir);
    await atomicWriteFile(this.stateFile, JSON.stringify(this._state, null, 2) + '\n');
  }

  _dir(id) {
    if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) {
      throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, '插件不存在', { status: 404, details: { id } });
    }
    return path.join(this.pluginsDir, id);
  }

  async _readManifest(id) {
    let raw;
    try {
      raw = await readJson(path.join(this._dir(id), 'manifest.json'), null);
    } catch (err) {
      if (err?.code === ErrorCodes.DATA_CORRUPT) {
        throw new AppError(ErrorCodes.PLUGIN_INVALID_MANIFEST, `插件 ${id} 的 manifest.json 无法解析`, { status: 422, details: { id } });
      }
      throw err;
    }
    if (!raw) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `插件未安装：${id}`, { status: 404, details: { id } });
    return validateManifest(raw, { hostApiVersion: this.hostApiVersion });
  }

  /** 读取 manifest + import + activate。失败时回滚格式注册并抛出归一化 AppError。 */
  async _loadPlugin(id) {
    const manifest = await this._readManifest(id);
    const dir = this._dir(id);
    const entryPath = path.resolve(dir, ...manifest.entry.split('/'));
    if (!entryPath.startsWith(path.resolve(dir) + path.sep)) {
      throw pluginError(ErrorCodes.PLUGIN_INVALID_MANIFEST, '插件 entry 越界', { pluginId: id });
    }
    try {
      await fsp.access(entryPath);
    } catch {
      throw pluginError(ErrorCodes.PLUGIN_LOAD_FAILED, `插件入口文件不存在：${manifest.entry}`, { pluginId: id });
    }
    // 清理旧注册，避免重复启用时冲突
    this.formats.unregisterByPlugin(id);
    const { context } = createPluginContext({ manifest, pluginDir: dir, formats: this.formats, logger: this.logger });
    try {
      const url = `${pathToFileURL(entryPath).href}?v=${Date.now()}_${++this._loadSeq}`;
      const mod = await import(url);
      const activate = typeof mod.activate === 'function' ? mod.activate : (typeof mod.default === 'function' ? mod.default : null);
      if (!activate) throw pluginError(ErrorCodes.PLUGIN_LOAD_FAILED, '插件入口必须导出 activate(context) 函数', { pluginId: id });
      await activate(context);
    } catch (err) {
      this.formats.unregisterByPlugin(id);
      if (isAppError(err) && err.code === ErrorCodes.PLUGIN_LOAD_FAILED) throw err;
      const wrapped = pluginError(
        ErrorCodes.PLUGIN_LOAD_FAILED,
        `插件 ${id} 加载失败：${err?.message || String(err)}`,
        { pluginId: id, causeCode: err?.code || null },
      );
      wrapped.cause = err;
      throw wrapped;
    }
    const regs = this.formats.list().filter((f) => f.pluginId === id).map((f) => f.id);
    this._runtime.set(id, { status: 'loaded', error: null, manifest, formats: regs });
    this._manifests.set(id, manifest);
    this.logger?.info?.('插件已加载', { pluginId: id, version: manifest.version, formats: regs });
    return this._describe(id);
  }

  _describe(id) {
    const st = this._state.plugins[id] || null;
    const rt = this._runtime.get(id) || null;
    const manifest = rt?.manifest || this._manifests.get(id) || null;
    const installed = Boolean(st);
    let status = 'disabled';
    if (!installed) status = 'missing';
    else if (rt?.status === 'error') status = 'error';
    else if (rt?.status === 'loaded') status = 'loaded';
    return {
      id,
      name: manifest?.name || id,
      version: manifest?.version || st?.version || null,
      description: manifest?.description || '',
      author: manifest?.author || '',
      homepage: manifest?.homepage || '',
      apiVersion: manifest?.apiVersion || null,
      permissions: manifest?.permissions || [],
      contributes: manifest?.contributes || {},
      installed,
      enabled: Boolean(st?.enabled),
      status,
      error: rt?.error || null,
      formats: rt?.status === 'loaded' ? [...rt.formats] : [],
      installedAt: st?.installedAt || null,
      source: st?.source || null,
      entry: manifest?.entry || null,
    };
  }

  /** 已安装插件列表（含状态、错误与贡献的格式）。 */
  async list() {
    await this.init();
    return this._listInstalled();
  }

  async _listInstalled() {
    const ids = new Set([...Object.keys(this._state.plugins)]);
    const out = [];
    for (const id of ids) {
      let exists = false;
      try { await fsp.access(path.join(this.pluginsDir, id, 'manifest.json')); exists = true; } catch { exists = false; }
      if (!exists) continue;
      if (!this._runtime.has(id)) {
        try { this._manifests.set(id, await this._readManifest(id)); } catch (err) {
          this._manifests.set(id, null);
          this._runtime.set(id, { status: 'error', error: { code: err?.code || ErrorCodes.PLUGIN_INVALID_MANIFEST, message: err?.message || String(err) }, manifest: null, formats: [] });
        }
      }
      out.push(this._describe(id));
    }
    out.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-CN'));
    return out;
  }

  /** 单个插件公开信息；未安装抛 PLUGIN_NOT_FOUND。 */
  async get(id) {
    await this.init();
    this._dir(id);
    if (!this._state.plugins[id]) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `插件未安装：${id}`, { status: 404, details: { id } });
    if (!this._manifests.has(id) && this._runtime.get(id)?.status !== 'loaded' && this._runtime.get(id)?.status !== 'error') {
      try { this._manifests.set(id, await this._readManifest(id)); } catch { this._manifests.set(id, null); }
    }
    return this._describe(id);
  }

  /**
   * 从 ZIP 安装插件（写入 data/plugins/<id>/、校验 manifest、启用）。
   * 已安装同 id 时抛 PLUGIN_INSTALL_FAILED(409)；启用失败会回滚本次安装。
   * @param {Buffer} buffer
   * @param {{source?: string, expectedId?: string}} [opts]
   */
  async installZip(buffer, { source = 'upload', expectedId } = {}) {
    await this.init();
    return this._exclusive(async () => {
      if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, '插件包为空', undefined, 400);
      }
      if (buffer.length > this.maxZipBytes) {
        throw new AppError(ErrorCodes.PAYLOAD_TOO_LARGE, `插件包过大（上限 ${this.maxZipBytes} 字节）`, { status: 413, details: { limit: this.maxZipBytes } });
      }
      let entries;
      try {
        entries = readZipEntries(buffer, { maxEntries: 500, maxEntrySize: 10 * 1024 * 1024, maxTotalSize: 30 * 1024 * 1024 });
      } catch (err) {
        if (err instanceof ZipError) throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件包不是有效 ZIP：${err.message}`, { causeCode: err.code }, 400);
        throw err;
      }
      /** @type {Map<string, {data:Buffer, isDirectory:boolean}>} */
      const files = new Map();
      for (const ent of entries) {
        const rel = safeZipPath(ent.name);
        if (!rel) {
          throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件包包含非法路径：${String(ent.name).slice(0, 80)}`, undefined, 400);
        }
        if (ent.isDirectory) continue;
        if (files.has(rel)) throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件包含重复文件：${rel}`, undefined, 400);
        files.set(rel, ent);
      }
      const manifestEntry = files.get('manifest.json');
      if (!manifestEntry) throw pluginError(ErrorCodes.PLUGIN_INVALID_MANIFEST, '插件包根目录缺少 manifest.json', undefined, 400);
      let rawManifest;
      try { rawManifest = JSON.parse(manifestEntry.data.toString('utf8').replace(/^\uFEFF/, '')); } catch {
        throw pluginError(ErrorCodes.PLUGIN_INVALID_MANIFEST, '插件 manifest.json 不是合法 JSON', undefined, 400);
      }
      const manifest = validateManifest(rawManifest, { hostApiVersion: this.hostApiVersion });
      if (expectedId && manifest.id !== expectedId) {
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件包 id（${manifest.id}）与市场条目（${expectedId}）不一致`, { expectedId, actualId: manifest.id }, 400);
      }
      const entryRel = manifest.entry;
      if (!files.has(entryRel)) {
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件包缺少入口文件：${entryRel}`, { pluginId: manifest.id }, 400);
      }
      const finalDir = path.join(this.pluginsDir, manifest.id);
      if (this._state.plugins[manifest.id]) {
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件已安装：${manifest.id}，请先卸载旧版本`, { id: manifest.id }, 409);
      }
      try { await fsp.access(finalDir); throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件目录已存在：${manifest.id}`, { id: manifest.id }, 409); } catch (err) { if (isAppError(err)) throw err; }

      const staging = path.join(this.pluginsDir, `.staging-${randomToken(4)}`);
      try {
        for (const [rel, ent] of files) {
          const target = path.resolve(staging, ...rel.split('/'));
          if (!target.startsWith(path.resolve(staging) + path.sep)) throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, '插件包路径越界', undefined, 400);
          await ensureDir(path.dirname(target));
          await fsp.writeFile(target, ent.data);
        }
        await fsp.rename(staging, finalDir);
      } catch (err) {
        await removePath(staging).catch(() => {});
        if (isAppError(err)) throw err;
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `解压插件失败：${err?.message || err}`, { id: manifest.id });
      }

      this._state.plugins[manifest.id] = {
        enabled: true,
        installedAt: new Date().toISOString(),
        source: String(source || 'upload'),
        version: manifest.version,
      };
      this._manifests.set(manifest.id, manifest);
      this._runtime.delete(manifest.id);
      try {
        await this._persistState();
        const info = await this._loadPlugin(manifest.id);
        await this._persistState();
        return info;
      } catch (err) {
        // 回滚：删除文件与状态，避免留下半安装插件
        this.formats.unregisterByPlugin(manifest.id);
        this._runtime.delete(manifest.id);
        this._manifests.delete(manifest.id);
        delete this._state.plugins[manifest.id];
        await removePath(finalDir).catch(() => {});
        await this._persistState().catch(() => {});
        if (isAppError(err) && err.code === ErrorCodes.PLUGIN_LOAD_FAILED) throw err;
        throw pluginError(ErrorCodes.PLUGIN_INSTALL_FAILED, `插件安装后启用失败：${err?.message || err}`, { id: manifest.id, causeCode: err?.code || null });
      }
    });
  }

  /** 启用插件（重新加载并注册其格式）。失败时状态记为 error 并抛 PLUGIN_LOAD_FAILED。 */
  async enable(id) {
    await this.init();
    return this._exclusive(async () => {
      this._dir(id);
      if (!this._state.plugins[id]) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `插件未安装：${id}`, { status: 404, details: { id } });
      this._state.plugins[id].enabled = true;
      this._runtime.delete(id);
      await this._persistState();
      try {
        return await this._loadPlugin(id);
      } catch (err) {
        this.formats.unregisterByPlugin(id);
        this._runtime.set(id, {
          status: 'error',
          error: { code: err?.code || ErrorCodes.PLUGIN_LOAD_FAILED, message: err?.message || String(err) },
          manifest: this._manifests.get(id) || null,
          formats: [],
        });
        this.logger?.error?.('启用插件失败', { pluginId: id, code: err?.code, message: err?.message });
        if (isAppError(err) && err.code === ErrorCodes.PLUGIN_LOAD_FAILED) throw err;
        const wrapped = pluginError(ErrorCodes.PLUGIN_LOAD_FAILED, `插件 ${id} 启用失败：${err?.message || String(err)}`, { pluginId: id, causeCode: err?.code || null });
        wrapped.cause = err;
        throw wrapped;
      }
    });
  }

  /** 禁用插件：注销其全部格式并持久化状态。 */
  async disable(id) {
    await this.init();
    return this._exclusive(async () => {
      this._dir(id);
      if (!this._state.plugins[id]) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `插件未安装：${id}`, { status: 404, details: { id } });
      this.formats.unregisterByPlugin(id);
      this._state.plugins[id].enabled = false;
      const manifest = this._runtime.get(id)?.manifest || this._manifests.get(id) || null;
      this._runtime.set(id, { status: 'disabled', error: null, manifest, formats: [] });
      await this._persistState();
      this.logger?.info?.('插件已禁用', { pluginId: id });
      return this._describe(id);
    });
  }

  /** 卸载插件：先注销格式并禁用，再删除目录与状态。 */
  async uninstall(id) {
    await this.init();
    return this._exclusive(async () => {
      const dir = this._dir(id);
      if (!this._state.plugins[id]) throw new AppError(ErrorCodes.PLUGIN_NOT_FOUND, `插件未安装：${id}`, { status: 404, details: { id } });
      this.formats.unregisterByPlugin(id);
      delete this._state.plugins[id];
      this._runtime.delete(id);
      this._manifests.delete(id);
      await removePath(dir);
      await this._persistState();
      this.logger?.info?.('插件已卸载', { pluginId: id });
      return { id, deleted: true };
    });
  }
}

// 兼容对外命名（部分调用方/文档可能使用 loadAll）
PluginManager.prototype.loadAll = async function loadAll() {
  await this.init();
  return this._listInstalled();
};
