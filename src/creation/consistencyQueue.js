/**
 * 自动连写的后台一致性自检队列（v0.5.3）：
 * - 同一项目同一时间只跑一个自检 worker，多个章节按入队顺序串行检查；
 * - enqueue 不等待结果（autoWrite 不阻塞下一章）；结果由 ConsistencyService.checkChapter 写回 chapter.consistency（带 versionId）；
 * - 若完成时章节 currentVersionId 已变，checkChapter 会返回 stale=true 且不覆盖；
 * - 失败只记 logger.warn 与 lastError，不影响写作任务；进程重启后内存队列丢失（章节可手动重新自检）。
 */
export class ConsistencyQueue {
  constructor({ consistencyService, logger, now = () => new Date() }) {
    this.consistencyService = consistencyService;
    this.logger = logger;
    this.now = now;
    this._states = new Map();
  }

  _state(projectId) {
    let s = this._states.get(projectId);
    if (!s) {
      s = { running: null, pending: [], worker: null, lastResult: null, lastError: null, updatedAt: this.now().toISOString() };
      this._states.set(projectId, s);
    }
    return s;
  }

  /** 入队（不 await 执行）。同一章节正在检查/排队时不重复入队。 */
  enqueue(projectId, chapterId, { reason = 'auto_write' } = {}) {
    const st = this._state(projectId);
    if (st.running && st.running.chapterId === chapterId) return { queued: false, reason: 'running' };
    if (st.pending.some((p) => p.chapterId === chapterId)) return { queued: false, reason: 'pending' };
    st.pending.push({ chapterId, reason, queuedAt: this.now().toISOString() });
    st.updatedAt = this.now().toISOString();
    this._kick(projectId);
    return { queued: true, position: st.pending.length };
  }

  _kick(projectId) {
    const st = this._state(projectId);
    if (st.worker) return st.worker;
    st.worker = (async () => {
      while (st.pending.length) {
        const job = st.pending.shift();
        st.running = { chapterId: job.chapterId, reason: job.reason, startedAt: this.now().toISOString() };
        st.updatedAt = this.now().toISOString();
        try {
          const result = await this.consistencyService.checkChapter(projectId, job.chapterId, { background: true });
          st.lastResult = {
            chapterId: job.chapterId, ok: Boolean(result && result.ok), applied: Boolean(result && result.applied),
            stale: Boolean(result && result.stale), versionId: result && result.versionId ? result.versionId : null, at: this.now().toISOString(),
          };
          if (result && result.stale) this.logger?.warn?.('后台一致性自检完成但版本已变化，结果已丢弃', { projectId, chapterId: job.chapterId, versionId: result.versionId });
        } catch (err) {
          st.lastError = { chapterId: job.chapterId, message: String(err?.message || err).slice(0, 300), at: this.now().toISOString() };
          this.logger?.warn?.('后台一致性自检失败（不影响写作）', { projectId, chapterId: job.chapterId, code: err?.code, message: String(err?.message || err).slice(0, 200) });
        } finally {
          st.running = null;
          st.updatedAt = this.now().toISOString();
        }
      }
    })().catch((err) => {
      this.logger?.warn?.('一致性自检队列异常', { projectId, message: String(err?.message || err).slice(0, 200) });
    }).finally(() => { st.worker = null; st.updatedAt = this.now().toISOString(); });
    return st.worker;
  }

  /** 当前队列状态（供 GET /projects/:id/consistency-queue 与前端轮询）。 */
  getStatus(projectId) {
    const st = this._state(projectId);
    return {
      running: st.running ? { chapterId: st.running.chapterId, reason: st.running.reason, startedAt: st.running.startedAt } : null,
      pending: st.pending.map((p) => p.chapterId),
      lastResult: st.lastResult || null,
      lastError: st.lastError || null,
      updatedAt: st.updatedAt,
    };
  }

  /** 等待某项目队列清空（测试/脚本用；生产路径不调用）。 */
  async waitForIdle(projectId) {
    const st = this._state(projectId);
    while (st.worker || st.running || st.pending.length) {
      if (st.worker) { try { await st.worker; } catch { /* ignore */ } }
      else await new Promise((r) => setTimeout(r, 5));
    }
    return this.getStatus(projectId);
  }
}
