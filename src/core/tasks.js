import fsp from 'node:fs/promises';
import path from 'node:path';
import { newId } from './ids.js';
import { AppError, ErrorCodes } from './errors.js';
import { atomicWriteFile, ensureDir } from './atomic.js';

const TERMINAL = new Set(['completed', 'failed', 'interrupted', 'cancelled']);
/** 支持取消的任务类型（runner 会收到 ctrl.signal 并在安全点退出）。 */
export const CANCELLABLE_TASK_TYPES = Object.freeze(['book_analysis', 'chapter_analysis', 'taste_rebuild']);

/** 若取消信号已触发，抛出 TASK_CANCELLED（status 499 仅内部语义，TaskManager 已把任务标为 cancelled）。 */
export function throwIfCancelled(signal) {
  if (signal?.aborted) {
    throw new AppError(ErrorCodes.TASK_CANCELLED, '任务已取消', { status: 499 });
  }
}

/**
 * 后台任务管理器（口味分析、全局归纳等长任务）。
 * - 任务状态持久化到 data/tasks/<taskId>.json，重启后把未完成任务标记为 interrupted。
 * - 每次状态变化通过 EventHub 发布：task:<id>（必发）、book:<bookId>（若关联书）、global。
 * - 提供 startTask(type, meta, runner) 便捷方法：runner(ctrl) 内调用 ctrl.progress(...)。
 */
export class TaskManager {
  /**
   * @param {object} opts
   * @param {string} opts.tasksDir
   * @param {object} [opts.hub]
   * @param {object} [opts.logger]
   * @param {() => Date} [opts.now]
   * @param {number} [opts.progressPersistIntervalMs=1000] 进度写盘节流间隔（毫秒；0=每次都写）。SSE 仍每次即时广播。
   */
  constructor({ tasksDir, hub, logger, now = () => new Date(), progressPersistIntervalMs = 1000 }) {
    this.tasksDir = tasksDir;
    this.hub = hub;
    this.logger = logger;
    this.now = now;
    this.progressPersistIntervalMs = Number.isFinite(progressPersistIntervalMs) ? Math.max(0, progressPersistIntervalMs) : 1000;
    /** @type {Map<string, any>} */
    this._tasks = new Map();
    this._writes = new Map();
    /** @type {Map<string, number>} 每个任务上次进度写盘时间（ms） */
    this._progressPersistAt = new Map();
    /** @type {Set<string>} 有未落盘进度更新的任务 id */
    this._dirty = new Set();
    /** @type {Map<string, AbortController>} 运行中任务的取消控制器 */
    this._controllers = new Map();
    this._ready = null;
  }

  /** 启动时加载持久化任务，把非终态任务标为 interrupted。 */
  init() {
    if (!this._ready) {
      this._ready = (async () => {
        await ensureDir(this.tasksDir);
        let names = [];
        try { names = await fsp.readdir(this.tasksDir); } catch { names = []; }
        for (const name of names) {
          if (!name.endsWith('.json')) continue;
          try {
            const task = JSON.parse(await fsp.readFile(path.join(this.tasksDir, name), 'utf8'));
            if (!task?.id) continue;
            if (!TERMINAL.has(task.status)) {
              task.status = 'interrupted';
              task.error = { code: 'TASK_INTERRUPTED', message: '服务重启，任务已中断，请重新发起' };
              task.finishedAt = this.now().toISOString();
              task.updatedAt = task.finishedAt;
            }
            this._tasks.set(task.id, task);
          } catch (err) {
            this.logger?.warn?.('跳过损坏的任务文件', { file: name, message: err?.message });
          }
        }
        // 按创建时间升序，便于列表稳定
        this._order = [...this._tasks.values()].map((t) => t.id);
      })();
    }
    return this._ready;
  }

  async _persist(task) {
    const prev = this._writes.get(task.id) ?? Promise.resolve();
    const next = prev
      .catch(() => {})
      .then(() => atomicWriteFile(path.join(this.tasksDir, `${task.id}.json`), JSON.stringify(task, null, 2) + '\n'))
      .catch((err) => this.logger?.warn?.('任务持久化失败', { id: task.id, message: err?.message }));
    this._writes.set(task.id, next);
    await next;
  }

  _emit(task, type, extra = {}) {
    const payload = { taskId: task.id, taskType: task.type, status: task.status, progress: task.progress, stage: task.stage, message: task.message, ...extra };
    this.hub?.publish(`task:${task.id}`, type, payload);
    if (task.meta?.bookId) this.hub?.publish(`book:${task.meta.bookId}`, type, payload);
    if (task.meta?.projectId) this.hub?.publish(`project:${task.meta.projectId}`, type, payload);
    if (type !== 'progress' || task.meta?.broadcastProgress !== false) this.hub?.publish('global', type, payload);
  }

  /** 创建任务（不执行）。 */
  create(type, meta = {}) {
    const ts = this.now().toISOString();
    const task = {
      id: newId('t', 6),
      type,
      status: 'queued',
      progress: 0,
      stage: 'queued',
      message: '',
      meta,
      result: null,
      error: null,
      createdAt: ts,
      updatedAt: ts,
      startedAt: null,
      finishedAt: null,
    };
    this._tasks.set(task.id, task);
    this._order?.push(task.id);
    this._persist(task);
    this._emit(task, 'created');
    return task;
  }

  /** 更新字段并持久化/广播。 */
  async update(id, patch, eventType = 'update', extra = {}) {
    const task = this._tasks.get(id);
    if (!task) return null;
    Object.assign(task, patch, { updatedAt: this.now().toISOString() });
    await this._persist(task);
    this._emit(task, eventType, extra);
    return task;
  }

  async progress(id, { percent, stage, message, ...extra } = {}) {
    const task = this._tasks.get(id);
    if (!task) return null;
    // 任务已进入终态（取消/失败/完成）后，runner 的迟到进度不再改写状态
    if (TERMINAL.has(task.status)) return task;
    const prevStage = task.stage;
    if (typeof percent === 'number') task.progress = Math.max(0, Math.min(100, Math.round(percent)));
    if (stage !== undefined) task.stage = stage;
    if (message !== undefined) task.message = message;
    task.status = 'running';
    if (!task.startedAt) task.startedAt = this.now().toISOString();
    task.updatedAt = this.now().toISOString();
    // 进度写盘节流：内存状态与 SSE 每次更新；磁盘最多每 progressPersistIntervalMs 写一次，
    // 阶段变化、首次进度、extra.forcePersist 或间隔已到时立即落盘（终态由 complete/fail/cancel 落盘）。
    const { forcePersist = false, ...publicExtra } = extra || {};
    const nowMs = Date.now();
    const lastAt = this._progressPersistAt.get(id) || 0;
    const stageChanged = stage !== undefined && stage !== prevStage;
    const shouldPersist = forcePersist || stageChanged || !lastAt || this.progressPersistIntervalMs <= 0 || nowMs - lastAt >= this.progressPersistIntervalMs;
    if (shouldPersist) {
      this._progressPersistAt.set(id, nowMs);
      this._dirty.delete(id);
      await this._persist(task);
    } else {
      this._dirty.add(id);
    }
    this._emit(task, 'progress', publicExtra);
    return task;
  }

  async complete(id, result) {
    const task = this._tasks.get(id);
    if (!task) return null;
    if (TERMINAL.has(task.status)) return task; // 已取消/失败的任务不被完成覆盖
    task.status = 'completed';
    task.progress = 100;
    task.result = result ?? null;
    task.finishedAt = this.now().toISOString();
    task.updatedAt = task.finishedAt;
    this._dirty.delete(id); this._progressPersistAt.delete(id);
    await this._persist(task);
    this._emit(task, 'completed', { result: task.result });
    return task;
  }

  async fail(id, error) {
    const task = this._tasks.get(id);
    if (!task) return null;
    const normalized = error && typeof error === 'object' && error.code
      ? { code: error.code, message: error.message ?? String(error), ...(error.details !== undefined ? { details: error.details } : {}) }
      : { code: 'TASK_FAILED', message: String(error?.message ?? error ?? '任务失败') };
    task.status = 'failed';
    task.error = normalized;
    task.finishedAt = this.now().toISOString();
    task.updatedAt = task.finishedAt;
    this._dirty.delete(id); this._progressPersistAt.delete(id);
    await this._persist(task);
    this._emit(task, 'failed', { error: normalized });
    return task;
  }

  /**
   * 创建并异步执行任务。runner 接收 { progress(percent, stage, message, extra?), task }。
   * 失败时自动 fail；不向外抛异常（返回的 task 通过轮询/SSE 查询状态）。
   * @returns {Promise<any>} task 对象（排队中）
   */
  async startTask(type, meta, runner) {
    await this.init();
    const task = this.create(type, meta);
    const controller = new AbortController();
    this._controllers.set(task.id, controller);
    const ctrl = {
      taskId: task.id,
      /** 取消信号：支持取消的任务（见 CANCELLABLE_TASK_TYPES）应透传到 LLM/embedding 并在安全点检查。 */
      signal: controller.signal,
      progress: (percent, stage, message, extra = {}) => this.progress(task.id, { percent, stage, message, ...extra }),
      update: (patch, eventType, extra) => this.update(task.id, patch, eventType, extra),
    };
    // 异步执行，避免阻塞请求响应
    Promise.resolve().then(async () => {
      try {
        await this.progress(task.id, { percent: 1, stage: 'starting', message: '任务开始' });
        const result = await runner(ctrl);
        const latest = this._tasks.get(task.id);
        if (latest && !TERMINAL.has(latest.status)) await this.complete(task.id, result);
      } catch (err) {
        const latest = this._tasks.get(task.id);
        if (latest && latest.status === 'cancelled') {
          this.logger?.info?.('任务已取消（runner 已停止）', { taskId: task.id, type });
        } else {
          this.logger?.error?.('任务执行失败', { taskId: task.id, type, message: err?.message, stack: err?.stack });
          await this.fail(task.id, err);
        }
      } finally {
        this._controllers.delete(task.id);
      }
    });
    return task;
  }

  /**
   * 取消运行中的可取消任务（book_analysis / taste_rebuild）。
   * 标记任务为 cancelled（终态）→ 触发 AbortSignal；runner 随后抛出的取消错误不会把任务改回 failed。
   * @returns {Promise<{task:object, cancelled:boolean}|null>} 任务不存在返回 null；已终态返回 cancelled:false（幂等）
   */
  async cancel(id) {
    const task = this._tasks.get(id);
    if (!task) return null;
    if (TERMINAL.has(task.status)) return { task, cancelled: false };
    if (!CANCELLABLE_TASK_TYPES.includes(task.type)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `该任务类型（${task.type}）不支持取消`, { status: 400, details: { taskId: id, type: task.type } });
    }
    const ts = this.now().toISOString();
    task.status = 'cancelled';
    task.error = { code: ErrorCodes.TASK_CANCELLED, message: '任务已取消' };
    task.finishedAt = ts;
    task.updatedAt = ts;
    this._dirty.delete(id); this._progressPersistAt.delete(id);
    await this._persist(task);
    this._emit(task, 'cancelled', { error: task.error });
    const controller = this._controllers.get(id);
    if (controller) { try { controller.abort(); } catch { /* ignore */ } }
    return { task, cancelled: true };
  }

  get(id) {
    return this._tasks.get(id) ?? null;
  }

  list({ type, status, bookId, projectId, limit = 50, offset = 0 } = {}) {
    let items = [...this._tasks.values()];
    if (type) items = items.filter((t) => t.type === type);
    if (status) items = items.filter((t) => t.status === status);
    if (bookId) items = items.filter((t) => t.meta?.bookId === bookId);
    if (projectId) items = items.filter((t) => t.meta?.projectId === projectId);
    items.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return { total: items.length, items: items.slice(offset, offset + limit) };
  }

  /** 某本书当前正在运行的任务（queued/running）。 */
  activeForBook(bookId) {
    for (const task of this._tasks.values()) {
      if (task.meta?.bookId === bookId && !TERMINAL.has(task.status)) return task;
    }
    return null;
  }

  /** 某个作品当前正在运行的指定类型任务（不传 type 则任意类型）。 */
  activeForProject(projectId, type = null) {
    for (const task of this._tasks.values()) {
      if (task.meta?.projectId === projectId && !TERMINAL.has(task.status) && (!type || task.type === type)) return task;
    }
    return null;
  }

  /** 等待任务进入终态（测试与内部使用）。 */
  async waitFor(id, { timeoutMs = 60000, intervalMs = 25 } = {}) {
    const started = Date.now();
    for (;;) {
      const task = this.get(id);
      if (!task) throw new Error(`task ${id} not found`);
      if (TERMINAL.has(task.status)) return task;
      if (Date.now() - started > timeoutMs) throw new Error(`waitFor(${id}) timeout after ${timeoutMs}ms`);
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  /** 刷新所有挂起的持久化写（含被节流尚未落盘的进度；测试清理/优雅关闭前调用）。 */
  async flush() {
    for (const id of [...this._dirty]) {
      const task = this._tasks.get(id);
      this._dirty.delete(id);
      if (task) await this._persist(task).catch(() => {});
    }
    await Promise.allSettled([...this._writes.values()]);
  }
}
