import fsp from 'node:fs/promises';
import path from 'node:path';
import { DEFAULT_SETTINGS, ENUMS, cloneSettings, deepMerge } from './defaults.js';
import { readJson, atomicWriteFile, ensureDir } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { maskSecret } from '../core/logger.js';
import { newId } from '../core/ids.js';
import {
  TASK_BY_ID, THINKING_LEVELS, PROVIDER_IDS, MODEL_CAPABILITIES,
  buildMigratedChannels, normalizeModelCapabilities, validateAllTaskAssignments,
} from '../models/taskCatalog.js';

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
  const allowedSections = new Set(['server', 'textModel', 'imageModel', 'embedding', 'retrieval', 'apiToken', 'market', 'analysis', 'security', 'creation', 'personaReport', 'personaChat', 'autoUpdateCheck', 'theme', 'channels', 'taskModels']);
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
    if (section === 'channels') {
      if (!Array.isArray(rawValue)) throw invalid('channels', '必须是数组');
      if (rawValue.length > 20) throw invalid('channels', '最多 20 个提供商通道');
      const seenIds = new Set();
      const channels = [];
      for (let i = 0; i < rawValue.length; i++) {
        const raw = rawValue[i];
        const base = `channels[${i}]`;
        if (!isPlainObject(raw)) throw invalid(base, '必须是对象');
        const ch = {};
        let hasModels = false;
        for (const [k, v] of Object.entries(raw)) {
          if (k === 'id') {
            if (v === undefined || v === null || v === '') continue;
            if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{2,80}$/.test(v)) throw invalid(`${base}.id`, '必须是 2~80 位字母、数字、下划线或短横线');
            if (seenIds.has(v)) throw invalid(`${base}.id`, `通道 id 重复：${v}`);
            seenIds.add(v); ch.id = v;
          } else if (k === 'name') ch.name = checkStr(v, `${base}.name`, { max: 60, allowEmpty: false }).trim();
          else if (k === 'provider') {
            if (!PROVIDER_IDS.includes(v)) throw invalid(`${base}.provider`, `可选值：${PROVIDER_IDS.join(' / ')}`);
            ch.provider = v;
          } else if (k === 'baseUrl') {
            if (typeof v !== 'string' || !v.trim()) throw invalid(`${base}.baseUrl`, '不能为空');
            validateUrl(v.trim(), `${base}.baseUrl`);
            ch.baseUrl = v.trim();
          } else if (k === 'apiKey') ch.apiKey = checkStr(v, `${base}.apiKey`, { max: 500 });
          else if (k === 'models') {
            if (!Array.isArray(v)) throw invalid(`${base}.models`, '必须是数组');
            if (v.length > 100) throw invalid(`${base}.models`, '每个通道最多 100 个模型');
            const seenModels = new Set();
            const models = [];
            for (let j = 0; j < v.length; j++) {
              const rm = v[j]; const mbase = `${base}.models[${j}]`;
              if (!isPlainObject(rm)) throw invalid(mbase, '必须是对象');
              let modelOut = {};
              for (const [mk, mv] of Object.entries(rm)) {
                if (mk === 'id') {
                  const id = checkStr(mv, `${mbase}.id`, { max: 200, allowEmpty: false }).trim();
                  if (seenModels.has(id)) throw invalid(`${mbase}.id`, `模型 id 重复：${id}`);
                  seenModels.add(id); modelOut.id = id;
                } else if (mk === 'capabilities') {
                  if (!Array.isArray(mv) || mv.length === 0 || mv.some((c) => !MODEL_CAPABILITIES.includes(c))) {
                    throw invalid(`${mbase}.capabilities`, `必须是非空数组，可选值：${MODEL_CAPABILITIES.join(' / ')}`);
                  }
                  modelOut.capabilities = MODEL_CAPABILITIES.filter((c) => mv.includes(c));
                } else if (mk === 'thinking') {
                  modelOut.thinking = checkBool(mv, `${mbase}.thinking`);
                } else throw invalid(`${mbase}.${mk}`, '未知设置项');
              }
              if (!modelOut.id) throw invalid(`${mbase}.id`, '不能为空');
              modelOut.capabilities = normalizeModelCapabilities(modelOut.id, modelOut.capabilities);
              if (modelOut.thinking === undefined) modelOut.thinking = modelOut.capabilities.includes('text');
              models.push(modelOut);
            }
            ch.models = models; hasModels = true;
          } else throw invalid(`${base}.${k}`, '未知设置项');
        }
        if (!ch.name) throw invalid(`${base}.name`, '不能为空');
        if (!ch.provider) throw invalid(`${base}.provider`, '不能为空');
        if (!ch.baseUrl) throw invalid(`${base}.baseUrl`, '不能为空');
        if (!hasModels) ch.models = [];
        if (ch.apiKey === undefined) delete ch.apiKey; // 更新时省略/__KEEP__ 保留原 Key；新通道视为空
        channels.push(ch);
      }
      out.channels = channels;
      continue;
    }
    if (section === 'taskModels') {
      if (!isPlainObject(rawValue)) throw invalid('taskModels', '必须是对象');
      const taskOut = {};
      for (const [taskId, entry] of Object.entries(rawValue)) {
        const task = TASK_BY_ID[taskId];
        if (!task) throw invalid(`taskModels.${taskId}`, '未知任务 id');
        if (!isPlainObject(entry)) throw invalid(`taskModels.${taskId}`, '必须是对象');
        const norm = {};
        for (const [k, v] of Object.entries(entry)) {
          if (k === 'channelId' || k === 'model' || k === 'fallbackModel') {
            if (v === null || v === undefined || v === '') norm[k] = null;
            else norm[k] = checkStr(v, `taskModels.${taskId}.${k}`, { max: k === 'model' || k === 'fallbackModel' ? 200 : 80, allowEmpty: false }).trim();
          } else if (k === 'thinking') {
            if (v === null || v === undefined || v === '') norm.thinking = 'auto';
            else if (!THINKING_LEVELS.includes(v)) throw invalid(`taskModels.${taskId}.thinking`, `可选值：${THINKING_LEVELS.join(' / ')}`);
            else norm.thinking = v;
          } else throw invalid(`taskModels.${taskId}.${k}`, '未知设置项');
        }
        taskOut[taskId] = norm;
      }
      out.taskModels = taskOut;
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
          else if (k === 'defaultMode') {
            if (!ENUMS['analysis.defaultMode'].includes(v)) throw invalid('analysis.defaultMode', `可选值：${ENUMS['analysis.defaultMode'].join(' / ')}`);
            secOut.defaultMode = v;
          } else if (k === 'batch') {
            if (!isPlainObject(v)) throw invalid('analysis.batch', '必须是对象');
            const bm = {};
            for (const [bk, bv] of Object.entries(v)) {
              if (bk === 'enabled') bm.enabled = checkBool(bv, 'analysis.batch.enabled');
              else if (bk === 'maxChapters') bm.maxChapters = checkInt(bv, 'analysis.batch.maxChapters', 1, 10);
              else if (bk === 'maxChars') bm.maxChars = checkInt(bv, 'analysis.batch.maxChars', 3000, 20000);
              else throw invalid(`analysis.batch.${bk}`, '未知设置项');
            }
            secOut.batch = bm;
          } else if (k === 'shortMerge') {
            // v0.2.0 旧字段（兼容读取/提交）：在 update / _composeEffective 中迁移为 analysis.batch。
            if (!isPlainObject(v)) throw invalid('analysis.shortMerge', '必须是对象');
            const sm = {};
            for (const [sk, sv] of Object.entries(v)) {
              if (sk === 'enabled') sm.enabled = checkBool(sv, 'analysis.shortMerge.enabled');
              else if (sk === 'threshold') sm.threshold = checkInt(sv, 'analysis.shortMerge.threshold', 200, 10000);
              else if (sk === 'maxBatchChars') sm.maxBatchChars = checkInt(sv, 'analysis.shortMerge.maxBatchChars', 1000, 30000);
              else throw invalid(`analysis.shortMerge.${sk}`, '未知设置项');
            }
            secOut.shortMerge = sm;
          } else if (k === 'slimContext') secOut.slimContext = checkBool(v, 'analysis.slimContext');
          else if (k === 'lenientQuoteDegrade') secOut.lenientQuoteDegrade = checkBool(v, 'analysis.lenientQuoteDegrade');
          else if (k === 'concurrency') secOut.concurrency = checkInt(v, 'analysis.concurrency', 1, 4);
          else if (k === 'styleMetrics') secOut.styleMetrics = checkBool(v, 'analysis.styleMetrics');
          else if (k === 'styleFit') secOut.styleFit = checkBool(v, 'analysis.styleFit');
          else if (k === 'clicheWords') {
            if (!Array.isArray(v)) throw invalid('analysis.clicheWords', '必须是字符串数组');
            if (v.length > 300) throw invalid('analysis.clicheWords', '最多 300 个词');
            const seen = new Set();
            const list = [];
            for (let i = 0; i < v.length; i++) {
              if (typeof v[i] !== 'string') throw invalid(`analysis.clicheWords[${i}]`, '必须是字符串');
              const w = v[i].replace(/\s+/g, ' ').trim();
              if (!w) continue;
              if (w.length > 30) throw invalid(`analysis.clicheWords[${i}]`, '单个词条不能超过 30 字');
              if (seen.has(w)) continue;
              seen.add(w); list.push(w);
            }
            secOut.clicheWords = list;
          } else throw invalid(`analysis.${k}`, '未知设置项');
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
          else if (k === 'prevChapterContext') {
            if (!['full', 'handoff'].includes(v)) throw invalid(`creation.${k}`, '只能是 full 或 handoff');
            secOut.prevChapterContext = v;
          }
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

  /** 组合生效设置并在旧数据上注入迁移后的 channels（不写盘，不泄露）。 */
  _composeEffective(saved) {
    const eff = deepMerge(deepMerge(this.defaults, this.base), saved);
    // v0.3.0：旧 analysis.shortMerge 自动迁移为通用 analysis.batch（无 batch 时由旧字段推导 enabled；maxChars 保留并夹取 3000–20000，maxChapters 默认 4）
    if (eff.analysis) {
      const legacy = saved?.analysis?.shortMerge;
      if (isPlainObject(legacy) && !isPlainObject(saved?.analysis?.batch)) {
        eff.analysis.batch = { enabled: legacy.enabled !== false, maxChapters: 4, maxChars: Math.max(3000, Math.min(20000, Number(legacy.maxBatchChars) || 9000)) };
      }
      delete eff.analysis.shortMerge;
    }
    const hasSavedChannels = Array.isArray(saved?.channels);
    let migrated = false;
    if (!hasSavedChannels && (!Array.isArray(eff.channels) || eff.channels.length === 0)) {
      eff.channels = buildMigratedChannels(eff);
      migrated = true;
    }
    if (!isPlainObject(eff.taskModels)) eff.taskModels = cloneSettings(this.defaults.taskModels || {});
    // 兼容旧/部分 taskModels：补齐缺失任务为默认（自动）
    for (const taskId of Object.keys(this.defaults.taskModels || {})) {
      if (!isPlainObject(eff.taskModels[taskId])) eff.taskModels[taskId] = cloneSettings(this.defaults.taskModels[taskId]);
    }
    // v0.3.0 升级迁移：旧保存配置里的 taste.map.thinking 统一设为 off（用户确认过；仅首次迁移，之后尊重用户修改；其余任务保持已保存值/默认）
    if (saved?.migrations?.v030 !== true && isPlainObject(saved?.taskModels) && eff.taskModels['taste.map']) {
      eff.taskModels['taste.map'].thinking = 'off';
    }
    // 旧 imageModel.fallbackModel 在迁移时保留为 image.generate 的备用生图模型
    if (migrated && !saved?.taskModels && eff.taskModels['image.generate'] && !eff.taskModels['image.generate'].fallbackModel) {
      const legacyFb = String(eff.imageModel?.fallbackModel || '').trim();
      if (legacyFb) eff.taskModels['image.generate'].fallbackModel = legacyFb;
    }
    return eff;
  }

  /** 内部使用：完整生效设置（含明文密钥）。禁止直接返回给客户端。 */
  getEffective() {
    return this._composeEffective(this.saved);
  }

  /** 生效设置中的全部密钥（用于日志脱敏）。 */
  getSecrets() {
    const eff = this.getEffective();
    const list = [];
    for (const [section, field] of SECRET_FIELDS) {
      const v = eff?.[section]?.[field];
      if (typeof v === 'string' && v.length >= 6) list.push(v);
    }
    if (Array.isArray(eff.channels)) {
      for (const ch of eff.channels) {
        if (typeof ch?.apiKey === 'string' && ch.apiKey.length >= 6) list.push(ch.apiKey);
      }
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
    // v0.3.0：analysis.batch 的 maxChapters/maxChars 范围在 sanitize 校验；这里不再限制旧 shortMerge。
    if (effective.apiToken.enabled && !(typeof effective.apiToken.token === 'string' && effective.apiToken.token.length >= 8)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '启用 API Token 前请先设置至少 8 位的 token', { status: 400, details: { field: 'apiToken.token' } });
    }
    // 按任务分配强校验：通道/模型存在 + 能力匹配（保存时即拦截，不等到运行才失败）
    validateAllTaskAssignments(effective);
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
    if (Array.isArray(view.channels) && Array.isArray(eff.channels)) {
      view.channels = view.channels.map((ch, i) => {
        const raw = String(eff.channels[i]?.apiKey || '');
        const { apiKey: _secret, ...rest } = ch;
        return { ...rest, apiKey: '', apiKeyConfigured: raw.length > 0, apiKeyMasked: raw ? maskSecret(raw) : '' };
      });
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
      const existingChannels = this._composeEffective(nextSaved).channels || [];
      for (const [section, secPatch] of Object.entries(clean)) {
        if (section === 'channels') {
          const existingById = new Map(existingChannels.map((c) => [c.id, c]));
          const usedIds = new Set();
          nextSaved.channels = secPatch.map((ch) => {
            let id = ch.id || newId('ch', 4);
            while (usedIds.has(id)) id = newId('ch', 4);
            usedIds.add(id);
            const prev = existingById.get(id);
            let apiKey;
            if (ch.apiKey === undefined || ch.apiKey === KEEP) apiKey = prev ? String(prev.apiKey || '') : '';
            else apiKey = ch.apiKey; // "" 清空；非空新值
            const { apiKey: _drop, ...rest } = ch;
            return { ...rest, id, apiKey };
          });
          continue;
        }
        if (!isPlainObject(secPatch)) { nextSaved[section] = secPatch; continue; }
        nextSaved[section] = isPlainObject(nextSaved[section]) ? nextSaved[section] : {};
        for (const [key, value] of Object.entries(secPatch)) {
          const isSecret = SECRET_FIELDS.some(([s, f]) => s === section && f === key);
          if (isSecret) {
            if (value === KEEP) continue; // 不改 saved，也不清除 env 层
            nextSaved[section][key] = value; // "" 表示显式清空
          } else if (section === 'analysis' && key === 'shortMerge' && isPlainObject(value)) {
            // v0.3.0：旧 shortMerge 提交迁移为 batch（若同时给了 batch 则以 batch 为准；只保留 enabled 与 maxChars 语义）。
            if (!isPlainObject(secPatch.batch)) {
              const prevBatch = isPlainObject(nextSaved[section].batch) ? nextSaved[section].batch : { enabled: true, maxChapters: 4, maxChars: 9000 };
              const nextBatch = { ...prevBatch };
              if (typeof value.enabled === 'boolean') nextBatch.enabled = value.enabled;
              if (Number.isFinite(Number(value.maxBatchChars))) nextBatch.maxChars = Math.max(3000, Math.min(20000, Math.round(Number(value.maxBatchChars))));
              nextSaved[section].batch = nextBatch;
            }
          } else if (section === 'analysis' && key === 'batch' && isPlainObject(value)) {
            // 嵌套对象部分更新：保留未提交的 enabled / maxChapters / maxChars
            nextSaved[section][key] = { ...(isPlainObject(nextSaved[section]?.[key]) ? nextSaved[section][key] : {}), ...value };
          } else {
            nextSaved[section][key] = value;
          }
        }
      }
      // v0.3.0 设置版本迁移标记：首次保存时把旧 saved.taskModels 的 taste.map.thinking 迁移为 off（若本次显式改了它则尊重本次提交）。
      if (nextSaved.migrations?.v030 !== true) {
        if (isPlainObject(nextSaved.taskModels)) {
          const explicitMap = isPlainObject(clean.taskModels) && isPlainObject(clean.taskModels['taste.map']) && clean.taskModels['taste.map'].thinking !== undefined;
          if (!explicitMap) nextSaved.taskModels['taste.map'] = { ...(isPlainObject(nextSaved.taskModels['taste.map']) ? nextSaved.taskModels['taste.map'] : {}), thinking: 'off' };
        }
        nextSaved.migrations = { ...(isPlainObject(nextSaved.migrations) ? nextSaved.migrations : {}), v030: true };
      }
      const effective = this._composeEffective(nextSaved);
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