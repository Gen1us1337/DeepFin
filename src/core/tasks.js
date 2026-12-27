import fsp from 'node:fs/promises';
import path from 'node:path';
import { newId } from './ids.js';
import { atomicWriteFile, ensureDir } from './atomic.js';

const TERMINAL = new Set(['completed', 'failed', 'interrupted']);

/**
 * 后台任务管理器（口味分析、全局归纳等长任务）。
 * - 任务状态持久化到 data/tasks/<taskId>.json，重启后把未完成任务标记为 interrupted。
 * - 每次状态变化通过 EventHub 发布：task:<id>（必发）、book:<bookId>（若关联书）、global。
 * - 提供 startTask(type, meta, runner) 便捷方法：runner(ctrl) 内调用 ctrl.progress(...)。
 */
export class TaskManager {
  constructor({ tasksDir, hub, logger, now = () => new Date() }) {
    this.tasksDir = tasksDir;
    this.hub = hub;
    this.logger = logger;
    this.now = now;
    /** @type {Map<string, any>} */
    this._tasks = new Map();
    this._writes = new Map();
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
    if (typeof percent === 'number') task.progress = Math.max(0, Math.min(100, Math.round(percent)));
    if (stage !== undefined) task.stage = stage;
    if (message !== undefined) task.message = message;
    task.status = 'running';
    if (!task.startedAt) task.startedAt = this.now().toISOString();
    task.updatedAt = this.now().toISOString();
    await this._persist(task);
    this._emit(task, 'progress', extra);
    return task;
  }

  async complete(id, result) {
    const task = this._tasks.get(id);
    if (!task) return null;
    task.status = 'completed';
    task.progress = 100;
    task.result = result ?? null;
    task.finishedAt = this.now().toISOString();
    task.updatedAt = task.finishedAt;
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
    const ctrl = {
      taskId: task.id,
      progress: (percent, stage, message, extra = {}) => this.progress(task.id, { percent, stage, message, ...extra }),
      update: (patch, eventType, extra) => this.update(task.id, patch, eventType, extra),
    };
    // 异步执行，避免阻塞请求响应
    Promise.resolve().then(async () => {
      try {
        await this.progress(task.id, { percent: 1, stage: 'starting', message: '任务开始' });
        const result = await runner(ctrl);
        const latest = this._tasks.get(task.id);
        if (latest && latest.status !== 'failed') await this.complete(task.id, result);
      } catch (err) {
        this.logger?.error?.('任务执行失败', { taskId: task.id, type, message: err?.message, stack: err?.stack });
        await this.fail(task.id, err);
      }
    });
    return task;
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

  /** 刷新所有挂起的持久化写（测试清理前调用）。 */
  async flush() {
    await Promise.allSettled([...this._writes.values()]);
  }
}
