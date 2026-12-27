import path from 'node:path';
import { atomicWriteFile, readJson, ensureDir } from '../core/atomic.js';

/** 默认更新检查地址（GitHub Release；仓库尚不存在时 GitHub 返回 404 → 优雅返回 no_release）。 */
export const DEFAULT_RELEASES_URL = 'https://api.github.com/repos/Gen1us1337/DeepFin/releases/latest';
export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** 归一化版本号：去空白、去前缀 v。非法返回 null。 */
export function normalizeVersion(v) {
  const m = /^v?(\d+(?:\.\d+){0,3})(?:[-+][0-9A-Za-z.-]+)?$/.exec(String(v ?? '').trim());
  return m ? m[1] : null;
}

/** 比较语义化版本（只比较数字段，预发布标识忽略）：a>b → 1，a<b → -1，相等 → 0。 */
export function compareVersions(a, b) {
  const na = String(a ?? '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const nb = String(b ?? '').replace(/^v/i, '').split(/[-+]/)[0].split('.').map((x) => Number(x) || 0);
  const len = Math.max(na.length, nb.length, 3);
  for (let i = 0; i < len; i++) {
    const x = na[i] || 0;
    const y = nb[i] || 0;
    if (x > y) return 1;
    if (x < y) return -1;
  }
  return 0;
}

function publicView(state, currentVersion) {
  return {
    currentVersion,
    latestVersion: state?.latestVersion ?? null,
    hasUpdate: Boolean(state?.hasUpdate),
    releaseName: state?.releaseName ?? null,
    releaseNotes: state?.releaseNotes ?? null,
    releaseUrl: state?.releaseUrl ?? null,
    publishedAt: state?.publishedAt ?? null,
    checkedAt: state?.checkedAt ?? null,
    status: state?.status ?? 'never',
    ...(state?.error ? { error: state.error } : {}),
  };
}

/**
 * 自动更新检查（只检查、不下载/不覆盖）：
 * - GET /api/v1/update/check?force=0|1 读取缓存/强制刷新；
 * - 启动时非阻塞检查一次，并每 24 小时按 autoUpdateCheck 开关自动检查；
 * - 缓存 data/update-state.json；
 * - GitHub 404 → status:'no_release'；离线/超时 → status:'offline'；其它失败 → status:'error'；均不抛 500。
 */
export class UpdateChecker {
  /**
   * @param {object} deps
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {string} deps.filePath data/update-state.json
   * @param {string} deps.version 当前应用版本（package.json）
   * @param {string} [deps.releasesUrl]
   * @param {typeof fetch} [deps.fetchImpl]
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   * @param {number} [deps.timeoutMs=8000]
   * @param {number} [deps.intervalMs=24h]
   */
  constructor({ settings, filePath, version, releasesUrl = DEFAULT_RELEASES_URL, fetchImpl = globalThis.fetch, logger, now = () => new Date(), timeoutMs = 8000, intervalMs = UPDATE_CHECK_INTERVAL_MS }) {
    this.settings = settings;
    this.filePath = filePath;
    this.version = String(version || '0.0.0');
    this.releasesUrl = releasesUrl || DEFAULT_RELEASES_URL;
    this.fetchImpl = fetchImpl;
    this.logger = logger;
    this.now = now;
    this.timeoutMs = timeoutMs;
    this.intervalMs = intervalMs;
    this._cache = null;
    this._ready = null;
    this._timer = null;
    this._inFlight = null;
  }

  init() {
    if (!this._ready) {
      this._ready = (async () => {
        try {
          await ensureDir(path.dirname(this.filePath));
          const data = await readJson(this.filePath, null);
          this._cache = data && typeof data === 'object' && data.checkedAt ? data : null;
        } catch (err) {
          this.logger?.warn?.('更新检查缓存损坏，已忽略', { message: err?.message });
          this._cache = null;
        }
      })();
    }
    return this._ready;
  }

  _enabled() {
    return Boolean(this.settings.getEffective().autoUpdateCheck);
  }

  _fresh() {
    if (!this._cache?.checkedAt) return false;
    const t = Date.parse(this._cache.checkedAt);
    if (!Number.isFinite(t)) return false;
    return this.now().getTime() - t < this.intervalMs;
  }

  _public(state) {
    return publicView(state, this.version);
  }

  /** 当前缓存视图（不触发网络）。 */
  async getCached() {
    await this.init();
    return this._public(this._cache);
  }

  async _save(state) {
    this._cache = state;
    try {
      await ensureDir(path.dirname(this.filePath));
      await atomicWriteFile(this.filePath, JSON.stringify(state, null, 2) + '\n');
    } catch (err) {
      this.logger?.warn?.('写入更新检查缓存失败', { message: err?.message });
    }
    return this._public(state);
  }

  _failure(status, error, checkedAt) {
    return {
      checkedAt, status, error: error || null, currentVersion: this.version,
      latestVersion: null, hasUpdate: false, releaseName: null, releaseNotes: null, releaseUrl: null, publishedAt: null,
    };
  }

  /**
   * 检查更新。
   * @param {{force?: boolean}} [opts]
   * @returns {Promise<object>} 公开结果（含 status、currentVersion、latestVersion、hasUpdate、releaseName、releaseNotes、releaseUrl、publishedAt、checkedAt、error?）
   */
  async check({ force = false } = {}) {
    await this.init();
    const enabled = this._enabled();
    if (!force && !enabled) {
      return {
        currentVersion: this.version, latestVersion: null, hasUpdate: false, releaseName: null, releaseNotes: null, releaseUrl: null,
        publishedAt: null, checkedAt: this._cache?.checkedAt || null, status: 'disabled',
      };
    }
    if (!force && this._fresh()) return this._public(this._cache);
    if (this._inFlight) return this._inFlight;
    this._inFlight = this._doCheck().finally(() => { this._inFlight = null; });
    return this._inFlight;
  }

  async _doCheck() {
    const startedAt = this.now();
    const checkedAt = startedAt.toISOString();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
    timer.unref?.();
    try {
      let res;
      try {
        res = await this.fetchImpl(this.releasesUrl, {
          method: 'GET',
          headers: { 'User-Agent': `DeepFin/${this.version}`, Accept: 'application/vnd.github+json' },
          signal: controller.signal,
        });
      } catch (err) {
        const offline = timedOut || err?.name === 'AbortError' || err?.name === 'TimeoutError' || err?.code === 'ENOTFOUND' || err?.code === 'ECONNREFUSED' || err?.name === 'TypeError';
        const message = timedOut ? '更新检查超时（网络不可用或响应过慢）' : `无法连接更新服务：${err?.cause?.code || err?.code || err?.name || 'network error'}`;
        return this._save(this._failure(offline ? 'offline' : 'error', message, checkedAt));
      }
      if (res.status === 404) {
        return this._save(this._failure('no_release', '仓库或 Release 尚不存在（GitHub 404）', checkedAt));
      }
      if (!res.ok) {
        return this._save(this._failure('error', `更新服务返回 HTTP ${res.status}`, checkedAt));
      }
      let data;
      try {
        data = await res.json();
      } catch {
        return this._save(this._failure('error', '更新服务返回了无法解析的 JSON', checkedAt));
      }
      const tag = data?.tag_name || data?.name || '';
      const latestVersion = normalizeVersion(tag);
      if (!latestVersion) {
        return this._save(this._failure('error', 'Release 版本号无法识别', checkedAt));
      }
      const hasUpdate = compareVersions(latestVersion, this.version) > 0;
      const state = {
        checkedAt,
        status: 'ok',
        error: null,
        currentVersion: this.version,
        latestVersion,
        hasUpdate,
        releaseName: data?.name || data?.tag_name || latestVersion,
        releaseNotes: typeof data?.body === 'string' ? data.body.slice(0, 12000) : '',
        releaseUrl: typeof data?.html_url === 'string' ? data.html_url : (typeof data?.url === 'string' ? data.url : ''),
        publishedAt: data?.published_at || null,
      };
      this.logger?.debug?.('更新检查完成', { latestVersion, hasUpdate });
      return this._save(state);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 缓存过期（或为空）且在开关开启时检查一次；不抛出异常。 */
  async checkIfStale() {
    await this.init();
    if (!this._enabled()) return this._public(this._cache);
    if (this._fresh()) return this._public(this._cache);
    try {
      return await this.check({ force: false });
    } catch (err) {
      this.logger?.warn?.('更新检查失败（已忽略）', { message: err?.message });
      return this._public(this._cache);
    }
  }

  /** 启动定时检查：立即非阻塞检查一次（缓存过期时），之后每 intervalMs 一次。 */
  startScheduler() {
    if (this._timer) return;
    this._timer = setInterval(() => { this.checkIfStale().catch(() => {}); }, this.intervalMs);
    this._timer.unref?.();
    setImmediate(() => { this.checkIfStale().catch(() => {}); });
  }

  stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  }
}
