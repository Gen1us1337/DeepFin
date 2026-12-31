import { AppError, ErrorCodes } from '../core/errors.js';
import { emptyAutoWrite } from '../storage/projectStore.js';
import { localSummaryFromChapter, upsertChapterSummary } from './bibleService.js';

/**
 * 全自动连写服务：
 *  - 后台任务 `auto_write` 逐章生成（05）；每章写完后按设置 creation.autoConsistency / creation.autoStoryBible
 *    自动跑一致性自检（06）与故事圣经/滚动摘要更新（配套 JSON 提示词）。
 *  - 幂等：只处理「从 fromChapterId 起（缺省从头）没有正文」的章节；已写章节跳过，因此中断/取消后重新发起不会重复生成同一章。
 *  - 暂停：在下一章开始前生效（当前章会完成并保存）；继续：唤醒等待；取消：中断正在进行的 LLM 请求并停止（任务以 completed + result.cancelled=true 结束）。
 *  - 状态持久化在 autowrite.json；任务进度经 TaskManager（task:<id>、project:<id> SSE 频道）。
 */
export class AutoWriteService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../core/tasks.js').TaskManager} deps.tasks
   * @param {import('./chapterService.js').ChapterService} deps.chapterService
   * @param {import('./consistencyService.js').ConsistencyService} deps.consistencyService
   * @param {import('./bibleService.js').BibleService} deps.bibleService
   * @param {import('./outlineService.js').OutlineService} deps.outlineService
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, tasks, chapterService, consistencyService, bibleService, outlineService, settings, llm, lock, logger, now = () => new Date() }) {
    this.store = store;
    this.tasks = tasks;
    this.chapterService = chapterService;
    this.consistencyService = consistencyService;
    this.bibleService = bibleService;
    this.outlineService = outlineService;
    this.settings = settings;
    this.llm = llm;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
    /** @type {Map<string, {paused:boolean, cancelled:boolean, wake:Function|null, abort:AbortController|null, taskId:string|null}>} */
    this._controls = new Map();
  }

  _assertConfigured() {
    try {
      this.llm.ensureConfigured('chapter.write');
    } catch (err) {
      throw err;
    }
  }

  async _reconcileLocked(projectId) {
    const state = await this.store.getAutoWrite(projectId);
    if (!state.active) return state;
    if (this._controls.has(projectId)) return state;
    const task = state.taskId ? this.tasks.get(state.taskId) : null;
    if (task && ['queued', 'running'].includes(task.status)) return state;
    // 状态显示 active，但任务已终止/丢失（服务重启、异常退出等）→ 收敛为未激活，保留已写章节（start 时会跳过）
    const nowIso = this.now().toISOString();
    const base = task?.status === 'completed' && task.result ? task.result : null;
    const next = await this.store.mutateAutoWrite(projectId, (s) => {
      s.active = false;
      s.paused = false;
      s.cancelling = false;
      s.currentChapterId = null;
      s.completedAt = s.completedAt || nowIso;
      s.interrupted = !task || task.status === 'interrupted';
      if (base) {
        s.result = base;
        s.writtenChapterIds = [...new Set([...(s.writtenChapterIds || []), ...(base.writtenChapterIds || [])])];
      }
      if (task && task.status === 'failed') s.lastError = task.error || s.lastError;
      else if (!base) s.lastError = s.lastError || { code: 'TASK_INTERRUPTED', message: '自动连写任务已中断；重新发起会自动跳过已写章节，从下一章继续' };
    });
    return next;
  }

  _taskBrief(task) {
    if (!task) return null;
    return { id: task.id, status: task.status, progress: task.progress, stage: task.stage, message: task.message, error: task.error || null, result: task.result || null, createdAt: task.createdAt, startedAt: task.startedAt, finishedAt: task.finishedAt };
  }

  /** 组装状态视图（不取锁；调用方须已持有 autowrite:<id> 锁或为只读场景）。 */
  async _buildState(projectId, state) {
    const chapters = await this.store.getChapters(projectId);
    const sorted = [...chapters].sort((a, b) => a.index - b.index);
    const fromIdx = state.fromChapterId ? sorted.findIndex((c) => c.id === state.fromChapterId) : 0;
    const start = fromIdx >= 0 ? fromIdx : 0;
    const pendingNow = sorted.slice(start).filter((c) => !(c.content && c.content.trim())).map((c) => c.id);
    const task = state.taskId ? this.tasks.get(state.taskId) : null;
    return {
      ...state,
      pendingChapterIds: pendingNow,
      task: this._taskBrief(task),
    };
  }

  /**
   * 自动连写状态（含按当前章节计算的剩余待写章节、任务简要）。
   */
  async getState(projectId) {
    await this.store.getProject(projectId);
    return this.lock.run(`autowrite:${projectId}`, async () => {
      const state = await this._reconcileLocked(projectId);
      return this._buildState(projectId, state);
    });
  }

  /**
   * 发起全自动连写（202 任务）。同一作品已有运行中的自动连写 → 409 AUTO_WRITE_IN_PROGRESS；有其它任务（大纲生成）→ 409 PROJECT_BUSY。
   * @param {string} projectId
   * @param {{fromChapterId?: string}} [opts]
   * @returns {Promise<{task: object, pendingChapterIds: string[], state: object}>}
   */
  async start(projectId, { fromChapterId } = {}) {
    const project = await this.store.getProject(projectId);
    this._assertConfigured();
    await this.tasks.init();
    return this.lock.run(`autowrite:${projectId}`, async () => {
      await this._reconcileLocked(projectId);
      const outline = await this.store.getOutline(projectId);
      this.outlineService.assertCanWrite(project, outline);
      const activeAuto = this.tasks.activeForProject(projectId, 'auto_write');
      if (activeAuto) throw new AppError(ErrorCodes.AUTO_WRITE_IN_PROGRESS, '这部作品正在全自动连写中；可先暂停、继续或取消当前任务', { status: 409, details: { taskId: activeAuto.id, status: activeAuto.status } });
      const activeOther = this.tasks.activeForProject(projectId);
      if (activeOther) throw new AppError(ErrorCodes.PROJECT_BUSY, '这部作品有正在运行的任务（如大纲生成），请等待完成后再开始自动连写', { status: 409, details: { taskId: activeOther.id, type: activeOther.type } });
      let chapters = await this.store.getChapters(projectId);
      if (chapters.length === 0) throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '这部作品还没有章节，请先生成大纲', { status: 404, details: { projectId } });
      chapters = [...chapters].sort((a, b) => a.index - b.index);
      if (fromChapterId !== undefined && fromChapterId !== null) {
        if (typeof fromChapterId !== 'string' || !chapters.some((c) => c.id === fromChapterId)) {
          throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, 'fromChapterId 指定的章节不存在', { status: 404, details: { fromChapterId } });
        }
      }
      const fromIdx = fromChapterId ? chapters.findIndex((c) => c.id === fromChapterId) : 0;
      const pendingIds = chapters.slice(fromIdx).filter((c) => !(c.content && c.content.trim())).map((c) => c.id);
      const control = { paused: false, cancelled: false, wake: null, abort: null, taskId: null };
      this._controls.set(projectId, control);
      const nowIso = this.now().toISOString();
      // 先写状态（active），再创建任务；期间持有 autowrite 锁，getState 不会误判为陈旧
      await this.store.mutateAutoWrite(projectId, (s) => {
        Object.assign(s, emptyAutoWrite());
        s.active = true;
        s.paused = false;
        s.cancelling = false;
        s.fromChapterId = fromChapterId || null;
        s.pendingChapterIds = pendingIds;
        s.startedAt = nowIso;
        s.interrupted = false;
        s.warnings = [];
      });
      let task;
      try {
        task = await this.tasks.startTask('auto_write', {
          projectId, title: project.title, fromChapterId: fromChapterId || null, broadcastProgress: false,
        }, async (ctrl) => this._run(projectId, ctrl, control, pendingIds));
      } catch (err) {
        this._controls.delete(projectId);
        await this.store.mutateAutoWrite(projectId, (s) => { s.active = false; s.lastError = { code: err?.code || 'AUTO_WRITE_START_FAILED', message: String(err?.message || err) }; });
        throw err;
      }
      control.taskId = task.id;
      await this.store.mutateAutoWrite(projectId, (s) => { s.taskId = task.id; });
      const state = await this._buildState(projectId, await this.store.getAutoWrite(projectId));
      return { task, pendingChapterIds: pendingIds, state };
    });
  }

  /** 暂停：在下一章开始前生效（当前章完成后会停在 paused 阶段）。 */
  async pause(projectId) {
    await this.store.getProject(projectId);
    return this.lock.run(`autowrite:${projectId}`, async () => {
      await this._reconcileLocked(projectId);
      const control = this._controls.get(projectId);
      const task = this.tasks.activeForProject(projectId, 'auto_write');
      if (!control || !task) throw new AppError(ErrorCodes.AUTO_WRITE_NOT_ACTIVE, '当前没有正在运行的全自动连写任务', { status: 409 });
      control.paused = true;
      await this.store.mutateAutoWrite(projectId, (s) => { s.paused = true; s.pausedAt = this.now().toISOString(); });
      return this._buildState(projectId, await this.store.getAutoWrite(projectId));
    });
  }

  /** 继续被暂停的自动连写。 */
  async resume(projectId) {
    await this.store.getProject(projectId);
    return this.lock.run(`autowrite:${projectId}`, async () => {
      await this._reconcileLocked(projectId);
      const control = this._controls.get(projectId);
      const task = this.tasks.activeForProject(projectId, 'auto_write');
      if (!control || !task) throw new AppError(ErrorCodes.AUTO_WRITE_NOT_ACTIVE, '当前没有可继续的全自动连写任务（服务重启后请重新发起，已写章节会自动跳过）', { status: 409 });
      control.paused = false;
      const wake = control.wake;
      control.wake = null;
      await this.store.mutateAutoWrite(projectId, (s) => { s.paused = false; s.pausedAt = null; });
      if (wake) wake();
      return this._buildState(projectId, await this.store.getAutoWrite(projectId));
    });
  }

  /** 取消正在运行的自动连写：中断当前 LLM 请求，任务以 completed + result.cancelled=true 收尾。 */
  async cancel(projectId) {
    await this.store.getProject(projectId);
    return this.lock.run(`autowrite:${projectId}`, async () => {
      await this._reconcileLocked(projectId);
      const control = this._controls.get(projectId);
      const task = this.tasks.activeForProject(projectId, 'auto_write');
      if (!control || !task) throw new AppError(ErrorCodes.AUTO_WRITE_NOT_ACTIVE, '当前没有正在运行的全自动连写任务', { status: 409 });
      control.cancelled = true;
      control.paused = false;
      const wake = control.wake;
      control.wake = null;
      const abort = control.abort;
      await this.store.mutateAutoWrite(projectId, (s) => { s.cancelling = true; s.paused = false; s.pausedAt = null; });
      if (abort) { try { abort.abort(); } catch { /* ignore */ } }
      if (wake) wake();
      return { ...(await this._buildState(projectId, await this.store.getAutoWrite(projectId))), cancelling: true };
    });
  }

  async _waitIfPaused(ctrl, projectId, control, controlPercent) {
    if (!control.paused || control.cancelled) return;
    await ctrl.progress(controlPercent, 'paused', '自动连写已暂停：点击继续恢复，或取消任务');
    while (control.paused && !control.cancelled) {
      await new Promise((resolve) => { control.wake = resolve; });
    }
    control.wake = null;
  }

  async _run(projectId, ctrl, control, pendingIds) {
    const settings = this.settings.getEffective();
    const creation = settings.creation || {};
    const doConsistency = creation.autoConsistency !== false;
    const doBible = creation.autoStoryBible !== false;
    const written = [];
    const skipped = [];
    const warnings = [];
    let chapterPos = 0;
    const total = pendingIds.length;
    const pctFor = (i, frac = 0) => Math.min(98, 3 + Math.round((92 * (i + frac)) / Math.max(1, total)));
    await ctrl.progress(2, 'auto_write', total === 0 ? '没有待写章节，自动连写无需生成' : `自动连写开始：待写 ${total} 章`);
    try {
      for (let i = 0; i < pendingIds.length; i++) {
        if (control.cancelled) break;
        await this._waitIfPaused(ctrl, projectId, control, pctFor(i));
        if (control.cancelled) break;
        const chapterId = pendingIds[i];
        // 重新读取：可能已被其它请求写好（幂等：跳过）
        let chaptersNow = await this.store.getChapters(projectId);
        let chapter = chaptersNow.find((c) => c.id === chapterId);
        if (!chapter) { skipped.push({ chapterId, reason: 'not_found' }); continue; }
        if (chapter.content && chapter.content.trim()) {
          skipped.push({ chapterId, reason: 'already_written' });
          continue;
        }
        chapterPos = i;
        const n = chapter.index + 1;
        await this.store.mutateAutoWrite(projectId, (s) => { s.currentChapterId = chapterId; s.pendingChapterIds = pendingIds.slice(i); });
        await ctrl.progress(pctFor(i), 'generating', `自动连写：正在写第 ${n} 章《${chapter.title}》…`);
        const abort = new AbortController();
        control.abort = abort;
        let result;
        try {
          result = await this.chapterService.generate({
            projectId, chapterId,
            instructions: '全自动连写：按本章大纲与故事圣经完成本章正文；承接上一章结尾，章末落在本章的钩子/悬念上。',
            action: 'generate', internal: true, signal: abort.signal,
          });
        } catch (err) {
          if (control.cancelled || abort.signal.aborted) break;
          throw err;
        } finally {
          control.abort = null;
        }
        if (result.warnings?.length) warnings.push({ chapterId, step: 'generate', messages: result.warnings });
        written.push(chapterId);
        await this.store.mutateAutoWrite(projectId, (s) => {
          s.writtenChapterIds = [...new Set([...(s.writtenChapterIds || []), chapterId])];
          s.currentChapterId = null;
        });
        if (control.cancelled) break; // 生成期间收到取消：本章已保存，停止后续步骤并退出

        // 章节写后：一致性自检（自动）
        if (doConsistency) {
          try {
            await ctrl.progress(Math.min(98, pctFor(i, 0.55)), 'consistency', `一致性自检：第 ${n} 章《${chapter.title}》…`);
            const ctrlCheck = new AbortController();
            control.abort = ctrlCheck;
            try {
              const check = await this.consistencyService.checkChapter(projectId, chapterId, { signal: ctrlCheck.signal });
              if (!check.ok) warnings.push({ chapterId, step: 'consistency', messages: [`发现 ${check.issues.filter((it) => it.severity !== '建议').length} 个需处理的一致性问题（已保存自检结果，未自动改正文）`] });
            } finally { control.abort = null; }
          } catch (err) {
            if (control.cancelled) break;
            warnings.push({ chapterId, step: 'consistency', messages: [String(err?.message || err)] });
            this.logger?.warn?.('自动连写：一致性自检失败（继续）', { projectId, chapterId, code: err?.code, message: err?.message });
          }
          if (control.cancelled) break;
        }

        // 章节写后：故事圣经 + 滚动摘要（自动；关闭或失败时用本地摘要兜底）
        if (doBible) {
          try {
            await ctrl.progress(Math.min(98, pctFor(i, 0.8)), 'bible_update', `更新故事圣经与摘要：第 ${n} 章…`);
            const bctrl = new AbortController();
            control.abort = bctrl;
            try {
              await this.bibleService.updateFromChapter(projectId, { chapterId, source: 'auto_write', signal: bctrl.signal });
            } finally { control.abort = null; }
          } catch (err) {
            if (control.cancelled) break;
            warnings.push({ chapterId, step: 'story_bible', messages: [String(err?.message || err)] });
            this.logger?.warn?.('自动连写：故事圣经更新失败，使用本地摘要兜底', { projectId, chapterId, code: err?.code, message: err?.message });
            await this._localSummaryFallback(projectId, chapterId);
          }
        } else {
          await this._localSummaryFallback(projectId, chapterId);
        }
        if (control.cancelled) break;
        await ctrl.progress(pctFor(i + 1), 'auto_write', `第 ${n} 章完成（${written.length}/${total}）`);
      }
      const cancelled = Boolean(control.cancelled);
      const result = {
        projectId, writtenChapterIds: written, skippedChapterIds: skipped, cancelled,
        nothingToDo: written.length === 0 && skipped.length === 0 && !cancelled,
        totalPending: total, warnings,
      };
      const ts = this.now().toISOString();
      await this.store.mutateAutoWrite(projectId, (s) => {
        s.active = false; s.paused = false; s.cancelling = false; s.currentChapterId = null; s.pausedAt = null;
        s.completedAt = ts;
        s.pendingChapterIds = [];
        s.result = result;
        s.warnings = warnings;
        s.writtenChapterIds = [...new Set([...(s.writtenChapterIds || []), ...written])];
        s.skippedChapterIds = skipped.map((x) => x.chapterId);
        if (cancelled) s.cancelledAt = ts;
        s.lastError = null;
      });
      await ctrl.progress(99, 'finishing', cancelled ? `自动连写已取消（已写 ${written.length} 章）` : `自动连写完成（写 ${written.length} 章，跳过 ${skipped.length} 章）`);
      return result;
    } catch (err) {
      const errInfo = { code: err?.code || 'AUTO_WRITE_FAILED', message: String(err?.message || err) };
      await this.store.mutateAutoWrite(projectId, (s) => {
        s.active = false; s.paused = false; s.cancelling = false; s.currentChapterId = null; s.pausedAt = null;
        s.completedAt = this.now().toISOString(); s.lastError = errInfo; s.warnings = warnings;
        s.partialResult = { writtenChapterIds: written, skippedChapterIds: skipped, warnings };
      }).catch(() => {});
      throw err;
    } finally {
      const map = this._controls;
      if (map.get(projectId) === control) map.delete(projectId);
    }
  }

  async _localSummaryFallback(projectId, chapterId) {
    try {
      const chapters = await this.store.getChapters(projectId);
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) return;
      const { chapterSummary, endingState } = localSummaryFromChapter(chapter);
      await this.store.mutateSummary(projectId, (s) => upsertChapterSummary(s, { chapter, chapterSummary, endingState }));
    } catch (err) {
      this.logger?.warn?.('本地摘要兜底失败', { projectId, chapterId, message: err?.message });
    }
  }
}
