import fsp from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SETTINGS, ENUMS, cloneSettings, deepMerge } from './defaults.js';
import { readJson, atomicWriteFile, ensureDir } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { maskSecret } from '../core/logger.js';

/** 密钥字段路径：[section, field]。 */
export const SECRET_FIELDS = [
  ['textModel', 'apiKey'],
  ['imageModel', 'apiKey'],
  ['embedding', 'apiKey'],
  ['apiToken', 'token'],
];

const KEEP = '__KEEP__';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function validateUrl(value, field) {
  if (value === '') return;
  if (typeof value !== 'string') throw invalid(field, '必须是字符串');
  let u;
  try { u = new URL(value); } catch { throw invalid(field, '必须是合法的 http(s) URL'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw invalid(field, '只支持 http/https 地址');
}

function invalid(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, `设置项 ${field} 无效：${message}`, { status: 400, details: { field } });
}

/**
 * 把 .env.local 环境变量映射为设置层（仅取存在的键）。
 * @param {Record<string,string|undefined>} env
 */
export function buildEnvLayer(env = {}) {
  const layer = {};
  const set = (obj, key, value) => {
    if (value !== undefined && value !== null && String(value) !== '') obj[key] = String(value);
  };
  const text = {};
  set(text, 'baseUrl', env.LLM_BASE_URL || env.DEEPSEEK_BASE_URL);
  set(text, 'apiKey', env.LLM_API_KEY || env.DEEPSEEK_API_KEY);
  set(text, 'model', env.LLM_MODEL);
  set(text, 'proModel', env.LLM_MODEL_PRO);
  if (Object.keys(text).length) layer.textModel = text;

  const image = {};
  set(image, 'baseUrl', env.IMAGE_BASE_URL);
  set(image, 'apiKey', env.IMAGE_API_KEY);
  set(image, 'model', env.IMAGE_MODEL);
  set(image, 'fallbackModel', env.IMAGE_MODEL_FALLBACK);
  if (Object.keys(image).length) layer.imageModel = image;

  const emb = {};
  set(emb, 'baseUrl', env.EMBEDDING_BASE_URL);
  set(emb, 'apiKey', env.EMBEDDING_API_KEY);
  set(emb, 'model', env.EMBEDDING_MODEL);
  set(emb, 'provider', env.EMBEDDING_PROVIDER);
  if (Object.keys(emb).length) layer.embedding = emb;

  if (env.PORT !== undefined && String(env.PORT) !== '') {
    const port = Number(env.PORT);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) layer.server = { port };
  }
  if (env.MARKET_REGISTRY_URL) layer.market = { registryUrl: String(env.MARKET_REGISTRY_URL) };
  return layer;
}

/**
 * 校验并裁剪设置补丁（只保留已知键，未知键/非法值抛 VALIDATION_ERROR）。
 * @param {any} patch
 * @returns {object} 清洗后的补丁
 */
export function sanitizeSettingsPatch(patch) {
  if (!isPlainObject(patch)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '设置补丁必须是 JSON 对象', { status: 400 });
  const out = {};
  const allowedSections = new Set(['server', 'textModel', 'imageModel', 'embedding', 'retrieval', 'apiToken', 'market', 'analysis', 'security', 'creation', 'personaReport', 'personaChat', 'autoUpdateCheck', 'theme']);
  const checkImageSize = (val, field) => {
    if (typeof val !== 'string' || !/^\d{2,5}x\d{2,5}$/.test(val)) throw invalid(field, '必须形如 1024x1536');
    return val;
  };
  const checkPersonaSwitch = (section, rawValue) => {
    const outSec = {};
    for (const [k, v] of Object.entries(rawValue)) {
      if (k === 'enabled') outSec.enabled = checkBool(v, `${section}.${k}`);
      else if (k === 'personaId') outSec.personaId = checkStr(v, `${section}.${k}`, { max: 64, allowEmpty: false });
      else throw invalid(`${section}.${k}`, '未知设置项');
    }
    return outSec;
  };
  const checkStr = (val, field, { max = 500, allowEmpty = true } = {}) => {
    if (typeof val !== 'string') throw invalid(field, '必须是字符串');
    if (val.length > max) throw invalid(field, `长度不能超过 ${max}`);
    if (!allowEmpty && val.trim() === '') throw invalid(field, '不能为空');
    return val;
  };
  const checkInt = (val, field, min, max) => {
    if (!Number.isInteger(val) || val < min || val > max) throw invalid(field, `必须是 ${min}~${max} 的整数`);
    return val;
  };
  const checkBool = (val, field) => {
    if (typeof val !== 'boolean') throw invalid(field, '必须是布尔值');
    return val;
  };

  for (const [section, rawValue] of Object.entries(patch)) {
    if (!allowedSections.has(section)) throw invalid(section, '未知设置项');
    if (section === 'autoUpdateCheck') { out.autoUpdateCheck = checkBool(rawValue, 'autoUpdateCheck'); continue; }
    if (section === 'theme') {
      if (!ENUMS.theme.includes(rawValue)) throw invalid('theme', `可选值：${ENUMS.theme.join(' / ')}`);
      out.theme = rawValue;
      continue;
    }
    if (!isPlainObject(rawValue)) throw invalid(section, '必须是对象');
    const secOut = {};
    switch (section) {
      case 'server': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k !== 'port') throw invalid(`server.${k}`, '未知设置项');
          secOut.port = checkInt(v, 'server.port', 1, 65535);
        }
        break;
      }
      case 'textModel': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'provider') secOut.provider = checkStr(v, `textModel.${k}`, { max: 40, allowEmpty: false });
          else if (k === 'baseUrl') { validateUrl(v, `textModel.${k}`); secOut.baseUrl = v; }
          else if (k === 'model') secOut.model = checkStr(v, `textModel.${k}`, { max: 200, allowEmpty: false });
          else if (k === 'proModel') secOut.proModel = checkStr(v, `textModel.${k}`, { max: 200 });
          else if (k === 'apiKey') secOut.apiKey = checkStr(v, `textModel.${k}`, { max: 500 });
          else throw invalid(`textModel.${k}`, '未知设置项');
        }
        break;
      }
      case 'imageModel': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'provider') secOut.provider = checkStr(v, `imageModel.${k}`, { max: 40, allowEmpty: false });
          else if (k === 'baseUrl') { validateUrl(v, `imageModel.${k}`); secOut.baseUrl = v; }
          else if (k === 'model') secOut.model = checkStr(v, `imageModel.${k}`, { max: 200, allowEmpty: false });
          else if (k === 'fallbackModel') secOut.fallbackModel = checkStr(v, `imageModel.${k}`, { max: 200 });
          else if (k === 'characterSize') secOut.characterSize = checkImageSize(v, `imageModel.${k}`);
          else if (k === 'apiKey') secOut.apiKey = checkStr(v, `imageModel.${k}`, { max: 500 });
          else throw invalid(`imageModel.${k}`, '未知设置项');
        }
        break;
      }
      case 'embedding': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'provider') {
            if (!ENUMS['embedding.provider'].includes(v)) throw invalid('embedding.provider', `可选值：${ENUMS['embedding.provider'].join(' / ')}`);
            secOut.provider = v;
          } else if (k === 'baseUrl') { validateUrl(v, `embedding.${k}`); secOut.baseUrl = v; }
          else if (k === 'model') secOut.model = checkStr(v, `embedding.${k}`, { max: 200 });
          else if (k === 'apiKey') secOut.apiKey = checkStr(v, `embedding.${k}`, { max: 500 });
          else throw invalid(`embedding.${k}`, '未知设置项');
        }
        break;
      }
      case 'retrieval': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'mode') {
            if (!ENUMS['retrieval.mode'].includes(v)) throw invalid('retrieval.mode', `可选值：${ENUMS['retrieval.mode'].join(' / ')}`);
            secOut.mode = v;
          } else if (k === 'chunkTargetChars') secOut.chunkTargetChars = checkInt(v, `retrieval.${k}`, 1500, 30000);
          else if (k === 'chunkMaxChars') secOut.chunkMaxChars = checkInt(v, `retrieval.${k}`, 2000, 40000);
          else if (k === 'chunkOverlapChars') secOut.chunkOverlapChars = checkInt(v, `retrieval.${k}`, 0, 2000);
          else if (k === 'exampleLimit') secOut.exampleLimit = checkInt(v, `retrieval.${k}`, 1, 50);
          else throw invalid(`retrieval.${k}`, '未知设置项');
        }
        break;
      }
      case 'apiToken': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'enabled') secOut.enabled = checkBool(v, `apiToken.${k}`);
          else if (k === 'token') {
            checkStr(v, `apiToken.${k}`, { max: 256 });
            if (v !== '' && v !== KEEP && (v.length < 8 || /\s/.test(v))) throw invalid('apiToken.token', '长度至少 8 位且不能包含空白字符');
            secOut.token = v;
          } else throw invalid(`apiToken.${k}`, '未知设置项');
        }
        break;
      }
      case 'market': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'registryUrl') secOut.registryUrl = checkStr(v, `market.${k}`, { max: 2000 });
          else throw invalid(`market.${k}`, '未知设置项');
        }
        break;
      }
      case 'analysis': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'temperature') {
            if (typeof v !== 'number' || Number.isNaN(v) || v < 0 || v > 1.5) throw invalid(`analysis.${k}`, '必须是 0~1.5 的数字');
            secOut.temperature = v;
          } else if (k === 'maxMapRetries') secOut.maxMapRetries = checkInt(v, `analysis.${k}`, 0, 3);
          else if (k === 'updateGlobalByDefault') secOut.updateGlobalByDefault = checkBool(v, `analysis.${k}`);
          else throw invalid(`analysis.${k}`, '未知设置项');
        }
        break;
      }
      case 'security': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'maxImportBytes') secOut.maxImportBytes = checkInt(v, `security.${k}`, 1024, 500 * 1024 * 1024);
          else if (k === 'maxJsonBytes') secOut.maxJsonBytes = checkInt(v, `security.${k}`, 1024, 50 * 1024 * 1024);
          else if (k === 'maxImageBytes') secOut.maxImageBytes = checkInt(v, `security.${k}`, 1024, 50 * 1024 * 1024);
          else throw invalid(`security.${k}`, '未知设置项');
        }
        break;
      }
      case 'creation': {
        for (const [k, v] of Object.entries(rawValue)) {
          if (k === 'autoStoryBible') secOut.autoStoryBible = checkBool(v, `creation.${k}`);
          else if (k === 'autoConsistency') secOut.autoConsistency = checkBool(v, `creation.${k}`);
          else throw invalid(`creation.${k}`, '未知设置项');
        }
        break;
      }
      case 'personaReport':
      case 'personaChat': {
        Object.assign(secOut, checkPersonaSwitch(section, rawValue));
        break;
      }
      default: break;
    }
    out[section] = secOut;
  }
  return out;
}

/**
 * 设置仓库：默认值 ← 环境变量层 ← data/settings.json。
 * 密钥字段只写不读明文：对外 getPublic() 仅返回“是否已配置 + 掩码”。
 */
export class SettingsStore {
  /**
   * @param {object} opts
   * @param {string} opts.filePath data/settings.json 绝对路径
   * @param {Record<string,string|undefined>} [opts.env] 环境变量来源
   * @param {object} [opts.defaults] 默认设置
   * @param {object} [opts.logger]
   */
  constructor({ filePath, env = {}, defaults = DEFAULT_SETTINGS, logger }) {
    this.filePath = filePath;
    this.env = env;
    this.defaults = defaults;
    this.base = buildEnvLayer(env);
    this.logger = logger;
    this.saved = {};
    this._lock = Promise.resolve();
    this._ready = this._init();
  }

  async _init() {
    try {
      const data = await readJson(this.filePath, {});
      this.saved = isPlainObject(data) ? data : {};
    } catch (err) {
      this.logger?.warn?.('settings.json 无法解析，已备份并重置', { message: err?.message });
      this.saved = {};
      try {
        await fsp.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`);
      } catch { /* ignore */ }
    }
    this._registerSecrets();
  }

  async ready() {
    await this._ready;
  }

  _registerSecrets() {
    if (!this.logger?.addSecret) return;
    for (const secret of this.getSecrets()) this.logger.addSecret(secret);
  }

  /** 内部使用：完整生效设置（含明文密钥）。禁止直接返回给客户端。 */
  getEffective() {
    return deepMerge(deepMerge(this.defaults, this.base), this.saved);
  }

  /** 生效设置中的全部密钥（用于日志脱敏）。 */
  getSecrets() {
    const eff = this.getEffective();
    const list = [];
    for (const [section, field] of SECRET_FIELDS) {
      const v = eff?.[section]?.[field];
      if (typeof v === 'string' && v.length >= 6) list.push(v);
    }
    return list;
  }

  _crossValidate(effective) {
    const r = effective.retrieval;
    if (r.chunkMaxChars < r.chunkTargetChars) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'retrieval.chunkMaxChars 不能小于 chunkTargetChars', { status: 400 });
    }
    if (r.chunkOverlapChars >= r.chunkTargetChars) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'retrieval.chunkOverlapChars 必须小于 chunkTargetChars', { status: 400 });
    }
    if (effective.apiToken.enabled && !(typeof effective.apiToken.token === 'string' && effective.apiToken.token.length >= 8)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '启用 API Token 前请先设置至少 8 位的 token', { status: 400, details: { field: 'apiToken.token' } });
    }
  }

  /**
   * 对外安全视图：密钥明文被移除，仅保留 '' + apiKeyConfigured/apiKeyMasked（apiToken 为 tokenConfigured/tokenMasked）。
   */
  getPublic() {
    const eff = this.getEffective();
    const view = cloneSettings(eff);
    for (const [section, field] of SECRET_FIELDS) {
      if (!view[section]) continue;
      const raw = eff[section][field] || '';
      const prefix = field === 'token' ? 'token' : 'apiKey';
      delete view[section][field];
      view[section][field] = '';
      view[section][`${prefix}Configured`] = raw.length > 0;
      view[section][`${prefix}Masked`] = raw ? maskSecret(raw) : '';
    }
    return view;
  }

  /**
   * 更新设置：合并进 data/settings.json（UI 保存优先）。
   * 密钥字段语义：省略或 "__KEEP__" = 保持原值；"" = 清空（覆盖 env）；其他非空字符串 = 设置新值。
   * @param {object} patch
   * @returns {Promise<object>} 公开视图
   */
  async update(patch) {
    await this.ready();
    const run = async () => {
      const clean = sanitizeSettingsPatch(patch);
      const nextSaved = cloneSettings(this.saved);
      for (const [section, secPatch] of Object.entries(clean)) {
        if (!isPlainObject(secPatch)) { nextSaved[section] = secPatch; continue; }
        nextSaved[section] = isPlainObject(nextSaved[section]) ? nextSaved[section] : {};
        for (const [key, value] of Object.entries(secPatch)) {
          const isSecret = SECRET_FIELDS.some(([s, f]) => s === section && f === key);
          if (isSecret) {
            if (value === KEEP) continue; // 不改 saved，也不清除 env 层
            nextSaved[section][key] = value; // "" 表示显式清空
          } else {
            nextSaved[section][key] = value;
          }
        }
      }
      const effective = deepMerge(deepMerge(this.defaults, this.base), nextSaved);
      this._crossValidate(effective);
      await ensureDir(path.dirname(this.filePath));
      await atomicWriteFile(this.filePath, JSON.stringify(nextSaved, null, 2) + '\n');
      this.saved = nextSaved;
      this._registerSecrets();
      return this.getPublic();
    };
    const p = this._lock.then(run, run);
    this._lock = p.catch(() => {});
    return p;
  }

  /** 检查配置是否满足文本模型调用要求（不抛错）。 */
  isTextModelConfigured() {
    const t = this.getEffective().textModel;
    return Boolean(t && t.baseUrl && t.apiKey && t.model);
  }
}
