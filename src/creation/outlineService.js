import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { buildOutlineMessages, MODE_LABELS, CREATIVE_PROMPT_SOURCES } from './prompts.js';
import { sanitizeOutline } from './validate.js';
import { buildTasteProfileText, buildSourceRefsForOutline, loadSourceBook } from './context.js';

/** 新建空章节记录（outline 的每个章节在 chapters.json 中都有对应记录）。 */
export function makeChapterRecord(input, nowIso = new Date().toISOString()) {
  const targetWords = Number.isInteger(input.targetWords) && input.targetWords > 0 ? input.targetWords : 2500;
  return {
    id: input.id || newId('c', 4),
    index: input.index ?? 0,
    volumeTitle: input.volumeTitle || '',
    title: String(input.title || '').trim() || '未命名章节',
    goal: String(input.goal || ''),
    keyEvent: String(input.keyEvent || ''),
    endHook: String(input.endHook || ''),
    targetWords,
    status: 'pending', // pending | draft | done
    content: '',
    wordCount: 0,
    currentVersionId: null,
    consistency: null,
    createdAt: nowIso,
    updatedAt: nowIso,
    generatedAt: null,
  };
}

function validationError(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}

function cleanChapterInput(c, index, project) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw validationError('volumes', '章节必须是对象');
  const title = typeof c.title === 'string' ? c.title.trim() : '';
  if (!title) throw validationError('volumes', `第 ${index + 1} 个章节缺少标题`);
  if (title.length > 120) throw validationError('volumes', '章节标题不能超过 120 字');
  const txt = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
  const tw = c.targetWords === undefined ? project.chapterLength : c.targetWords;
  if (!Number.isInteger(tw) || tw < 100 || tw > 10000) throw validationError('volumes', '章节预计字数必须是 100~10000 的整数');
  return {
    id: typeof c.id === 'string' && /^[A-Za-z0-9_-]{2,80}$/.test(c.id) ? c.id : null,
    title,
    goal: txt(c.goal, 500),
    keyEvent: txt(c.keyEvent ?? c.key_event, 600),
    endHook: txt(c.endHook ?? c.end_hook, 500),
    targetWords: tw,
  };
}

/**
 * 大纲服务：04 生成（后台任务）、读取（叠加章节状态）、用户 PUT 编辑（标题/增删章节）、确认。
 * 生成/编辑会同步 chapters.json（保留已有正文/版本的章节 id），并在确认节奏上：auto 模式自动确认、collab 模式需手动确认。
 */
export class OutlineService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../taste/globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {import('./bibleService.js').BibleService} deps.bibleService
   * @param {import('../core/tasks.js').TaskManager} deps.tasks
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, settings, globalTaste, bookStore, bibleService, tasks, lock, logger, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.bibleService = bibleService;
    this.tasks = tasks;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
  }

  /**
   * 发起大纲生成任务（202）。同一作品已有 outline_generate 或 auto_write 任务 → 409 PROJECT_BUSY。
   * @param {string} projectId
   * @param {{instructions?: string}} [opts]
   * @returns {Promise<task>}
   */
  async startGenerate(projectId, { instructions, override = null } = {}) {
    const project = await this.store.getProject(projectId);
    this.llm.ensureConfigured('outline', override);
    if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > 2000)) {
      throw validationError('instructions', 'instructions 必须是不超过 2000 字的字符串');
    }
    await this.tasks.init();
    return this.lock.run(`outline:${projectId}`, async () => {
      const active = this.tasks.activeForProject(projectId);
      if (active) {
        throw new AppError(ErrorCodes.PROJECT_BUSY, '这部作品有正在运行的任务（大纲生成或自动连写），请等待完成或先暂停/取消', { status: 409, details: { taskId: active.id, type: active.type } });
      }
      return this.tasks.startTask('outline_generate', { projectId, title: project.title, broadcastProgress: false }, async (ctrl) => {
        return this._runGenerate(projectId, ctrl, { instructions: typeof instructions === 'string' ? instructions.trim() : '', override });
      });
    });
  }

  async _chatOutline(messages, { signal, override = null } = {}) {
    return this.llm.chatJson({ messages, taskId: 'outline', override: override || null, temperature: 0.5, maxTokens: 8192, timeoutMs: 240000, retries: 1, signal });
  }

  async _runGenerate(projectId, ctrl, { instructions, signal, override = null }) {
    const nowIso = () => this.now().toISOString();
    const project = await this.store.getProject(projectId);
    const modeLabel = MODE_LABELS[project.writingMode] || '原创参照';
    await ctrl.progress(5, 'preparing', '整理口味档案与原作素材…');
    const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    let sourceRefs = '';
    let sourceBook = null;
    if (project.writingMode === 'fanfic') {
      sourceBook = await loadSourceBook({ bookStore: this.bookStore, bookId: project.fanficSourceBookId });
      if (!sourceBook) throw new AppError(ErrorCodes.VALIDATION_ERROR, '同人原书不存在或已被删除，请先检查作品设置', { status: 400, details: { field: 'fanficSourceBookId' } });
      sourceRefs = buildSourceRefsForOutline(sourceBook, { maxChars: 2600 });
    } else {
      // 原创参照：把口味档案里的情节类型例句作为风格参照（若可用）
      const types = [];
      try {
        const g = await this.globalTaste.getView();
        if (project.profileIds?.includes('global')) for (const p of (g.plot_type_prefs || []).slice(0, 4)) types.push(p.type);
      } catch { /* ignore */ }
      sourceRefs = types.length ? `风格参照（原创，不沿用人物与世界观）：偏好情节类型 ${types.join('、')}。` : '';
    }
    const lengthHint = `预计 ${project.plannedChapters} 章 / 每章 ${project.chapterLength} 字`;
    const userIdea = [
      project.inspiration,
      `题材：${project.genre || '不限'}；标签：${(project.tags || []).join('、') || '无'}；叙事视角：${project.perspective || '第三人称限知'}；尺度：${project.rating || '全年龄'}`,
      instructions ? `用户补充要求：${instructions}` : '',
    ].filter(Boolean).join('\n');
    const messages = buildOutlineMessages({ userIdea, modeLabel, tasteProfile: taste.text, sourceRefs, lengthHint });
    await ctrl.progress(15, 'planning', '正在生成故事设定与分章大纲…');

    let cleaned = null;
    let lastErr = null;
    let res = null;
    for (let attempt = 0; attempt < 2 && !cleaned; attempt++) {
      try {
        res = await this._chatOutline(messages, { signal, override });
        const planned = Number(project.plannedChapters);
        const maxChapters = Math.max(100, Number.isInteger(planned) ? planned : 0);
        cleaned = sanitizeOutline(res.data, { chapterLength: project.chapterLength, maxChapters, maxVolumes: Math.max(20, maxChapters) });
      } catch (err) {
        lastErr = err;
        if (err?.code !== ErrorCodes.MODEL_BAD_RESPONSE) throw err;
        this.logger?.warn?.('大纲 JSON 无效，尝试重试一次', { projectId, message: err?.message });
      }
    }
    if (!cleaned) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, `大纲生成失败：模型未返回可用的大纲 JSON${lastErr ? `（${lastErr.message}）` : ''}`, { status: 502 });
    }
    await ctrl.progress(80, 'saving', '保存大纲、章节与故事圣经…');
    const ts = nowIso();
    const volumes = [];
    const chapters = [];
    let globalIndex = 0;
    for (let vi = 0; vi < cleaned.outline.volumes.length; vi++) {
      const v = cleaned.outline.volumes[vi];
      const volChapters = [];
      for (const c of v.chapters) {
        const rec = makeChapterRecord({ ...c, index: globalIndex, volumeTitle: v.title }, ts);
        volChapters.push({
          id: rec.id, index: globalIndex, title: rec.title, goal: rec.goal, keyEvent: rec.keyEvent, endHook: rec.endHook, targetWords: rec.targetWords,
        });
        chapters.push(rec);
        globalIndex++;
      }
      volumes.push({ id: newId('v', 3), title: v.title, chapters: volChapters });
    }
    const outline = {
      schemaVersion: 1,
      projectId,
      generatedAt: ts,
      updatedAt: ts,
      model: res?.model || null,
      promptSources: { outline: CREATIVE_PROMPT_SOURCES.outline },
      confirmedAt: project.pacing === 'auto' ? ts : null,
      storyCore: cleaned.outline.storyCore,
      mainPlot: cleaned.outline.mainPlot,
      characters: cleaned.outline.characters,
      world: cleaned.outline.world,
      foreshadowing: cleaned.outline.foreshadowing,
      volumes,
      chapterCount: chapters.length,
      warnings: cleaned.warnings,
    };

    // 替换章节、清理旧章节版本文件、初始化故事圣经与滚动摘要（保留旧圣经的历史/图片字段）
    const oldChapters = await this.store.getChapters(projectId);
    const oldBible = await this.store.getBible(projectId).catch(() => null);
    const newIds = new Set(chapters.map((c) => c.id));
    await this.store.mutateChapters(projectId, (arr) => {
      arr.length = 0;
      arr.push(...chapters);
    });
    const removed = oldChapters.map((c) => c.id).filter((id) => !newIds.has(id));
    if (removed.length) await this.store.deleteVersions(projectId, removed);
    await this.store.saveOutline(projectId, outline);
    await this.bibleService.buildFromOutline(projectId, { ...cleaned.outline, volumes }, oldBible);
    await this.store.mutateSummary(projectId, (s) => {
      s.chapterSummaries = [];
      s.bookSummary = '';
    });
    await this.store.mutateProject(projectId, (p) => {
      p.status = 'writing';
    });
    await ctrl.progress(97, 'saving', '大纲已保存');
    this.logger?.info?.('大纲生成完成', { projectId, chapters: chapters.length, volumes: volumes.length });
    return {
      projectId,
      chapterCount: chapters.length,
      volumeCount: volumes.length,
      confirmedAt: outline.confirmedAt,
      requiresConfirm: !outline.confirmedAt,
      warnings: cleaned.warnings,
      model: outline.model,
    };
  }

  /** 读取大纲（叠加 chapters.json 的最新 status/wordCount/hasContent）。不存在 → OUTLINE_NOT_FOUND 404。 */
  async getOutlineView(projectId) {
    const outline = await this.store.getOutline(projectId);
    if (!outline) throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '这部作品还没有大纲，请先生成（POST /outline/generate）', { status: 404, details: { projectId } });
    const chapters = await this.store.getChapters(projectId);
    const map = new Map(chapters.map((c) => [c.id, c]));
    return {
      ...outline,
      volumes: (outline.volumes || []).map((v) => ({
        ...v,
        chapters: (v.chapters || []).map((c) => {
          const live = map.get(c.id);
          return { ...c, status: live?.status || 'pending', wordCount: live?.wordCount || 0, hasContent: Boolean(live?.content && live.content.trim()) };
        }),
      })),
    };
  }

  /**
   * 用户编辑大纲：可改章节标题/目标/关键事件/钩子/预计字数、增删章节、改卷名、改故事核心/主线/伏笔。
   * 规范：volumes 至少 1 卷且至少 1 章；上限随计划章数放宽（maxChapters = max(100, plannedChapters, 现有章节数)，卷数上限同章节上限且不少于 20）；给定已有 id 的章节保留正文/版本。
   */
  async updateOutline(projectId, body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw validationError('body', '请求体必须是对象');
    const allowed = ['volumes', 'storyCore', 'mainPlot', 'foreshadowing'];
    for (const key of Object.keys(body)) {
      if (!allowed.includes(key)) throw validationError(key, `不支持修改字段：${key}（人物/世界观请用 story-bible 接口）`);
    }
    if (Object.keys(body).length === 0) throw validationError('body', '没有可更新的字段');
    const project = await this.store.getProject(projectId);
    const outline = await this.store.getOutline(projectId);
    if (!outline) throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '这部作品还没有大纲，请先生成', { status: 404, details: { projectId } });
    const nowIso = this.now().toISOString();
    // v0.4.2：不再写死 20 卷 / 100 章；至少容纳作品计划章数与既有大纲规模
    const plannedCount = Number(project?.plannedChapters);
    const existingChapters = (outline.volumes || []).reduce((n, v) => n + (Array.isArray(v.chapters) ? v.chapters.length : 0), 0);
    const maxChapters = Math.max(100, Number.isInteger(plannedCount) ? plannedCount : 0, existingChapters);
    const maxVolumes = Math.max(20, maxChapters, (outline.volumes || []).length);
    let nextVolumes = outline.volumes;
    if (body.volumes !== undefined) {
      if (!Array.isArray(body.volumes) || body.volumes.length === 0) throw validationError('volumes', 'volumes 必须是非空数组');
      if (body.volumes.length > maxVolumes) throw validationError('volumes', `最多 ${maxVolumes} 卷`);
      const inputIds = new Set();
      let idx = 0;
      nextVolumes = [];
      for (let vi = 0; vi < body.volumes.length; vi++) {
        const v = body.volumes[vi];
        if (!v || typeof v !== 'object' || Array.isArray(v)) throw validationError('volumes', '每卷必须是对象');
        const vtitle = typeof v.title === 'string' && v.title.trim() ? v.title.trim().slice(0, 80) : `第 ${vi + 1} 卷`;
        if (!Array.isArray(v.chapters)) throw validationError('volumes', '每卷必须包含 chapters 数组');
        const chs = [];
        for (const raw of v.chapters) {
          if (idx >= maxChapters) throw validationError('volumes', `总章节数不能超过 ${maxChapters}`);
          const c = cleanChapterInput(raw, idx, project);
          if (c.id) {
            if (inputIds.has(c.id)) throw validationError('volumes', `章节 id 重复：${c.id}`);
            inputIds.add(c.id);
          }
          const id = c.id || newId('c', 4);
          chs.push({ id, index: idx, title: c.title, goal: c.goal, keyEvent: c.keyEvent, endHook: c.endHook, targetWords: c.targetWords });
          idx++;
        }
        if (chs.length === 0) throw validationError('volumes', '每一卷至少要有 1 章');
        nextVolumes.push({ id: typeof v.id === 'string' && /^[A-Za-z0-9_-]{2,80}$/.test(v.id) ? v.id : newId('v', 3), title: vtitle, chapters: chs });
      }
    }
    // 同步 chapters.json
    const oldChapters = await this.store.getChapters(projectId);
    if (body.volumes !== undefined) {
      const keep = new Set(nextVolumes.flatMap((v) => v.chapters.map((c) => c.id)));
      const oldById = new Map(oldChapters.map((c) => [c.id, c]));
      const nextChapters = [];
      for (const v of nextVolumes) {
        for (const c of v.chapters) {
          const old = oldById.get(c.id);
          if (old) {
            nextChapters.push({ ...old, index: c.index, volumeTitle: v.title, title: c.title, goal: c.goal, keyEvent: c.keyEvent, endHook: c.endHook, targetWords: c.targetWords, updatedAt: nowIso });
          } else {
            nextChapters.push(makeChapterRecord({ ...c, volumeTitle: v.title }, nowIso));
          }
        }
      }
      await this.store.mutateChapters(projectId, (arr) => { arr.length = 0; arr.push(...nextChapters); });
      const removed = oldChapters.map((c) => c.id).filter((id) => !keep.has(id));
      if (removed.length) await this.store.deleteVersions(projectId, removed);
    }
    const nextOutline = { ...outline, volumes: nextVolumes, updatedAt: nowIso, chapterCount: nextVolumes.reduce((n, v) => n + v.chapters.length, 0) };
    const changed = [];
    if (body.storyCore !== undefined) {
      if (!body.storyCore || typeof body.storyCore !== 'object') throw validationError('storyCore', 'storyCore 必须是对象');
      const pick = (k) => (typeof body.storyCore[k] === 'string' ? body.storyCore[k].trim().slice(0, 300) : '');
      nextOutline.storyCore = { logline: pick('logline'), theme: pick('theme'), hook: pick('hook') };
      changed.push('storyCore');
    }
    if (body.mainPlot !== undefined) {
      if (!body.mainPlot || typeof body.mainPlot !== 'object') throw validationError('mainPlot', 'mainPlot 必须是对象');
      const pick = (k) => (typeof body.mainPlot[k] === 'string' ? body.mainPlot[k].trim().slice(0, 500) : '');
      nextOutline.mainPlot = { inciting: pick('inciting'), turn1: pick('turn1'), midpoint: pick('midpoint'), turn2: pick('turn2'), climax: pick('climax'), ending: pick('ending') };
      changed.push('mainPlot');
    }
    if (body.foreshadowing !== undefined) {
      if (!Array.isArray(body.foreshadowing)) throw validationError('foreshadowing', 'foreshadowing 必须是数组');
      nextOutline.foreshadowing = body.foreshadowing.filter((f) => f && typeof f === 'object').map((f) => ({
        content: String(f.content ?? '').trim().slice(0, 240),
        setup: String(f.setup ?? f.setupChapter ?? '').trim().slice(0, 30),
        reveal: String(f.reveal ?? f.revealChapter ?? '').trim().slice(0, 30),
        status: ['planned', 'planted', 'advanced', 'resolved'].includes(f.status) ? f.status : 'planned',
      })).filter((f) => f.content).slice(0, 20);
      changed.push('foreshadowing');
    }
    if (body.volumes !== undefined) changed.push('volumes');
    // 确认状态：collab 编辑后需要重新确认；auto 自动确认
    if (project.pacing === 'auto') nextOutline.confirmedAt = nowIso; else nextOutline.confirmedAt = null;
    await this.store.saveOutline(projectId, nextOutline);
    if (changed.some((k) => ['storyCore', 'mainPlot', 'foreshadowing'].includes(k))) {
      await this.store.mutateBible(projectId, (bible) => {
        if (body.storyCore !== undefined) bible.storyCore = { ...(bible.storyCore || {}), ...nextOutline.storyCore };
        if (body.mainPlot !== undefined) bible.mainPlot = { ...(bible.mainPlot || {}), ...nextOutline.mainPlot };
        if (body.foreshadowing !== undefined) {
          const existing = Array.isArray(bible.foreshadowing) ? bible.foreshadowing : [];
          bible.foreshadowing = nextOutline.foreshadowing.map((f) => {
            const ex = existing.find((x) => x.content === f.content);
            return ex ? { ...ex, setupChapter: f.setup, revealChapter: f.reveal, status: f.status } : { id: newId('fs', 3), content: f.content, setupChapter: f.setup, revealChapter: f.reveal, status: f.status };
          });
        }
        bible.updatedAt = nowIso;
        if (!Array.isArray(bible.history)) bible.history = [];
        bible.history.push({ id: newId('bh', 3), at: nowIso, source: 'outline_edit', summary: `大纲编辑同步：${changed.join('、')}`, changes: changed.map((c) => ({ type: 'outline_edit', target: c, detail: '随大纲编辑同步' })) });
        if (bible.history.length > 50) bible.history.splice(0, bible.history.length - 50);
      });
    }
    return this.getOutlineView(projectId);
  }

  /** 标记大纲已确认（人机协作模式下确认后才能逐章写作）。 */
  async confirm(projectId) {
    const outline = await this.store.getOutline(projectId);
    if (!outline) throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '这部作品还没有大纲，请先生成', { status: 404, details: { projectId } });
    const ts = this.now().toISOString();
    const next = { ...outline, confirmedAt: outline.confirmedAt || ts, updatedAt: ts };
    await this.store.saveOutline(projectId, next);
    await this.store.mutateProject(projectId, (p) => {
      if (p.status === 'planning') p.status = 'writing';
    });
    return this.getOutlineView(projectId);
  }

  /** 章节生成前的确认检查：collab 模式要求大纲已确认（auto 模式生成时已自动确认）。 */
  assertCanWrite(project, outline) {
    if (!outline) throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '这部作品还没有大纲，请先生成大纲后再写作', { status: 404, details: { projectId: project.id } });
    if (project.pacing === 'collab' && !outline.confirmedAt) {
      throw new AppError(ErrorCodes.OUTLINE_NOT_CONFIRMED, '大纲尚未确认：请先确认大纲（POST /projects/:id/outline/confirm），再进入逐章写作；也可以把创作节奏切换为全自动连写', { status: 409, details: { projectId: project.id } });
    }
  }
}
