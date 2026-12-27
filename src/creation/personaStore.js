import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWriteFile, ensureDir, readJson } from '../core/atomic.js';
import { AppError, ErrorCodes } from '../core/errors.js';
import { KeyedLock } from '../core/lock.js';
import { newId } from '../core/ids.js';

/** 内置「默认编辑」人设：中性、不可编辑/删除、始终存在。 */
export const BUILTIN_PERSONA = Object.freeze({
  id: 'default',
  name: '默认编辑',
  voiceDescription: '克制、专业、简洁的编辑口吻，不抢戏。短句为主，先给判断再给理由。',
  exampleTone: '这一段节奏可以再收一收：删掉解释，只留下动作。',
  builtin: true,
});

const NAME_MAX = 40;
const DESC_MAX = 500;
const EXAMPLE_MAX = 300;

function validationError(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, `人设字段 ${field} 无效：${message}`, { status: 400, details: { field } });
}

function normalizeFields(input, { partial = false, base = {} } = {}) {
  const out = {};
  const pick = (key, max, label) => {
    if (partial && input[key] === undefined) return base[key] ?? '';
    const raw = input[key];
    if (typeof raw !== 'string') throw validationError(key, '必须是字符串');
    const s = raw.trim();
    if (!s) throw validationError(key, `${label}不能为空`);
    if (s.length > max) throw validationError(key, `${label}不能超过 ${max} 字`);
    return s;
  };
  out.name = pick('name', NAME_MAX, '人设名');
  out.voiceDescription = pick('voiceDescription', DESC_MAX, '口吻描述');
  out.exampleTone = pick('exampleTone', EXAMPLE_MAX, '示例语气');
  return out;
}

/**
 * 人设存储：data/personas.json（全局）。
 * 结构：{version:1, updatedAt, personas:[{id,name,voiceDescription,exampleTone,builtin,createdAt,updatedAt}]}
 * 内置「默认编辑」始终存在且不可编辑/删除；自定义人设校验非空与长度；写操作按锁串行。
 */
export class PersonaStore {
  /**
   * @param {{filePath:string, lock?:import('../core/lock.js').KeyedLock, logger?:object, now?:()=>Date}} deps
   */
  constructor({ filePath, lock, logger, now = () => new Date() }) {
    this.filePath = filePath;
    this.lock = lock || new KeyedLock();
    this.logger = logger;
    this.now = now;
    this._data = null;
    this._ready = null;
  }

  init() {
    if (!this._ready) this._ready = this._load();
    return this._ready;
  }

  async _load() {
    await ensureDir(path.dirname(this.filePath));
    let data = null;
    try {
      data = await readJson(this.filePath, null);
    } catch (err) {
      this.logger?.warn?.('人设文件损坏，已备份并重建', { message: err?.message });
      try { await fsp.rename(this.filePath, `${this.filePath}.corrupt-${Date.now()}`); } catch { /* ignore */ }
    }
    const list = Array.isArray(data?.personas) ? data.personas.filter((p) => p && typeof p.id === 'string' && p.id !== 'default' && typeof p.name === 'string') : [];
    const custom = list.map((p) => ({
      id: p.id,
      name: String(p.name).slice(0, NAME_MAX),
      voiceDescription: String(p.voiceDescription || '').slice(0, DESC_MAX),
      exampleTone: String(p.exampleTone || '').slice(0, EXAMPLE_MAX),
      builtin: false,
      createdAt: p.createdAt || this.now().toISOString(),
      updatedAt: p.updatedAt || p.createdAt || this.now().toISOString(),
    }));
    this._data = {
      version: 1,
      updatedAt: data?.updatedAt || null,
      personas: [{ ...BUILTIN_PERSONA }, ...custom],
    };
    if (!data || data.personas?.length !== this._data.personas.length || !data.personas?.some((p) => p.id === 'default')) {
      await this._persist();
    }
  }

  async _persist() {
    this._data.updatedAt = this.now().toISOString();
    await atomicWriteFile(this.filePath, JSON.stringify(this._data, null, 2) + '\n');
  }

  _run(fn) {
    return this.lock.run('personas', fn);
  }

  /** 全部人设（默认编辑在前，自定义在后）。 */
  async list() {
    await this.init();
    return this._data.personas.map((p) => ({ ...p }));
  }

  async get(id) {
    await this.init();
    const p = this._data.personas.find((x) => x.id === id);
    return p ? { ...p } : null;
  }

  async create(input = {}) {
    await this.init();
    const fields = normalizeFields(input);
    return this._run(async () => {
      const ts = this.now().toISOString();
      const persona = {
        id: newId('p', 4),
        ...fields,
        builtin: false,
        createdAt: ts,
        updatedAt: ts,
      };
      this._data.personas.push(persona);
      await this._persist();
      return { ...persona };
    });
  }

  async update(id, patch = {}) {
    await this.init();
    if (id === 'default') throw new AppError(ErrorCodes.PERSONA_BUILTIN, '内置「默认编辑」人设不可编辑，可以新增一个自己的人设', { status: 400, details: { id } });
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400 });
    for (const key of Object.keys(patch)) {
      if (!['name', 'voiceDescription', 'exampleTone'].includes(key)) throw validationError(key, '字段不允许修改');
    }
    return this._run(async () => {
      const idx = this._data.personas.findIndex((p) => p.id === id);
      if (idx < 0) throw new AppError(ErrorCodes.PERSONA_NOT_FOUND, '人设不存在', { status: 404, details: { id } });
      const cur = this._data.personas[idx];
      const fields = normalizeFields(patch, { partial: true, base: cur });
      const next = { ...cur, ...fields, updatedAt: this.now().toISOString() };
      this._data.personas[idx] = next;
      await this._persist();
      return { ...next };
    });
  }

  async delete(id) {
    await this.init();
    if (id === 'default') throw new AppError(ErrorCodes.PERSONA_BUILTIN, '内置「默认编辑」人设不可删除', { status: 400, details: { id } });
    return this._run(async () => {
      const idx = this._data.personas.findIndex((p) => p.id === id);
      if (idx < 0) throw new AppError(ErrorCodes.PERSONA_NOT_FOUND, '人设不存在', { status: 404, details: { id } });
      this._data.personas.splice(idx, 1);
      await this._persist();
      return { id, deleted: true };
    });
  }
}
