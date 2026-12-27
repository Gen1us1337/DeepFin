import { AppError, ErrorCodes } from '../core/errors.js';

/** 当前宿主插件 API 主版本。插件 apiVersion 的主版本必须与之相同。 */
export const HOST_API_VERSION = '1';

/** 插件 id 规则：小写字母/数字开头，2~64 位，可含 . _ -。 */
export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;

/** 插件入口文件相对路径规则：仅允许相对路径、js/mjs，且不得包含 .. 或盘符。 */
const ENTRY_RE = /^(?!\/)(?!.*\.\.)(?!.*:)(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:mjs|js)$/;

const PERMISSION_RE = /^[A-Za-z][A-Za-z0-9._-]{1,39}$/;

/** 已知权限（仅作文档/展示规范，v1 同进程加载并不做沙箱隔离）。 */
export const KNOWN_PERMISSIONS = Object.freeze(['bookFormat', 'network', 'llm', 'storage', 'ui']);

function fail(message, details) {
  return new AppError(ErrorCodes.PLUGIN_INVALID_MANIFEST, `插件 manifest 无效：${message}`, { status: 400, details });
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 解析 apiVersion 主版本号，例如 "1" / "1.0" / "1.2.3" → 1；非法返回 null。
 * @param {any} apiVersion
 * @returns {number|null}
 */
export function parseApiMajor(apiVersion) {
  const m = /^(\d+)(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(apiVersion ?? '').trim());
  return m ? Number(m[1]) : null;
}

/** apiVersion 是否与宿主主版本兼容。 */
export function isApiCompatible(apiVersion, hostApiVersion = HOST_API_VERSION) {
  const major = parseApiMajor(apiVersion);
  return major !== null && major === parseApiMajor(hostApiVersion);
}

/**
 * 校验并归一化插件 manifest。
 * 必填：id、name、version、apiVersion、entry；可选：description、author、homepage、permissions、contributes。
 * 抛 PLUGIN_INVALID_MANIFEST / PLUGIN_INCOMPATIBLE_API。
 * @param {any} raw
 * @param {{hostApiVersion?: string}} [opts]
 * @returns {{id:string,name:string,version:string,apiVersion:string,entry:string,description:string,author:string,homepage:string,permissions:string[],contributes:object}}
 */
export function validateManifest(raw, { hostApiVersion = HOST_API_VERSION } = {}) {
  if (!isPlainObject(raw)) throw fail('manifest 必须是 JSON 对象');
  const { id, name, version, apiVersion, entry } = raw;
  if (typeof id !== 'string' || !PLUGIN_ID_RE.test(id)) {
    throw fail('id 必须匹配 ^[a-z0-9][a-z0-9._-]{1,63}$', { field: 'id' });
  }
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw fail('name 必须为 1~80 字字符串', { field: 'name' });
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(version)) {
    throw fail('version 必须是语义化版本号（如 1.0.0）', { field: 'version' });
  }
  if (parseApiMajor(apiVersion) === null) throw fail('apiVersion 必须是 "1" 或 "1.x" 形式', { field: 'apiVersion' });
  if (!isApiCompatible(apiVersion, hostApiVersion)) {
    throw new AppError(ErrorCodes.PLUGIN_INCOMPATIBLE_API, `插件 ${id} 需要宿主插件 API ${apiVersion}，当前宿主为 ${hostApiVersion}`, {
      status: 409,
      details: { pluginId: id, apiVersion: String(apiVersion), hostApiVersion },
    });
  }
  if (typeof entry !== 'string' || !ENTRY_RE.test(entry) || entry.length > 200) {
    throw fail('entry 必须是插件目录内的相对 .js/.mjs 路径（不得含 .. 或盘符）', { field: 'entry' });
  }
  if (raw.description !== undefined && typeof raw.description !== 'string') throw fail('description 必须是字符串', { field: 'description' });
  if (raw.author !== undefined && typeof raw.author !== 'string') throw fail('author 必须是字符串', { field: 'author' });
  if (raw.homepage !== undefined && typeof raw.homepage !== 'string') throw fail('homepage 必须是字符串', { field: 'homepage' });

  let permissions = [];
  if (raw.permissions !== undefined) {
    if (!Array.isArray(raw.permissions) || raw.permissions.length > 20) throw fail('permissions 必须是最多 20 项的字符串数组', { field: 'permissions' });
    for (const p of raw.permissions) {
      if (typeof p !== 'string' || !PERMISSION_RE.test(p)) throw fail(`permissions 含非法项：${String(p).slice(0, 40)}`, { field: 'permissions' });
    }
    permissions = [...new Set(raw.permissions)];
  }

  let contributes = {};
  if (raw.contributes !== undefined) {
    if (!isPlainObject(raw.contributes)) throw fail('contributes 必须是对象', { field: 'contributes' });
    contributes = JSON.parse(JSON.stringify(raw.contributes));
    if (contributes.bookFormats !== undefined) {
      if (!Array.isArray(contributes.bookFormats)) throw fail('contributes.bookFormats 必须是数组', { field: 'contributes.bookFormats' });
      for (const f of contributes.bookFormats) {
        if (!isPlainObject(f) || typeof f.id !== 'string' || typeof f.name !== 'string' || !Array.isArray(f.extensions)) {
          throw fail('contributes.bookFormats 每项需含 id、name、extensions[]', { field: 'contributes.bookFormats' });
        }
      }
    }
  }

  return {
    id,
    name: name.trim(),
    version,
    apiVersion: String(apiVersion).trim(),
    entry,
    description: typeof raw.description === 'string' ? raw.description.trim().slice(0, 500) : '',
    author: typeof raw.author === 'string' ? raw.author.trim().slice(0, 120) : '',
    homepage: typeof raw.homepage === 'string' ? raw.homepage.trim().slice(0, 300) : '',
    permissions,
    contributes,
  };
}
