import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import {
  buildChapterMessages, buildEditMessages, MODE_LABELS, OPERATION_LABELS,
} from './prompts.js';
import {
  normalizeChapterContent, countWords, toText,
} from './validate.js';
import {
  extractPlainText, normalizeContentWithImages, countContentWords, explodeInlineImageMarkers, preserveImagesAfterEdit, hasRenderableContent,
} from './contentMarkdown.js';
import { buildChapterTxt } from './exporter.js';
import {
  buildTasteProfileText, projectUsesSampleTaste, buildRecap, formatStoryBibleText, buildOnstageCharactersText,
  buildRelevantForeshadowingText, buildWorldRulesText, retrieveExamples, formatExamplesForPrompt,
  loadSourceBook, buildFanficChapterSourceRefs, chapterBriefText, buildPovStylesContext,
  buildCharacterVoiceCards, buildRecentAnchor, formatOutlineComplete, buildStableVoiceCards, formatCurrentChapterPointer,
} from './context.js';
import { buildPrevChapterContext, splitChapterResponse } from './handoff.js';
import { inferSceneTypeFromText } from '../taste/sceneTypes.js';
import { scanClicheWords, avoidWordsForText } from '../taste/clicheWords.js';
import { evaluateStyleFit } from '../taste/styleFit.js';

const EDIT_ACTIONS = ['generate', 'continue', 'rewrite', 'expand', 'polish'];

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

/** 从用户要求/指令里解析目标字数（如「扩写到 800 字」「续写 600 字」）；没有返回 null。 */
export function parseLengthHint(text) {
  const m = /(\d{2,5})\s*字/.exec(String(text || ''));
  const m2 = /(?:扩写|续写|写|到|至)\s*(\d{2,5})(?!\d)/.exec(String(text || ''));
  const n = Number((m || m2 || [])[1]);
  if (Number.isFinite(n) && n >= 50 && n <= 20000) return n;
  return null;
}

function stripHeadingOnly(text, title) {
  return normalizeChapterContent(text, { title });
}

/**
 * 章节服务：05 逐章生成、08 续写/重写/扩写/润色（通过 generate action 或对话式创作）、
 * 手动保存、版本列表/读取/恢复、正文版本管理。
 * 所有改正文的操作经锁 `chapter:<projectId>:<chapterId>` 串行；自动连写进行中拒绝手动修改（internal 除外）。
 */
export class ChapterService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../taste/globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {object} deps.exampleSearch
   * @param {import('./outlineService.js').OutlineService} deps.outlineService
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, settings, globalTaste, bookStore, exampleSearch, outlineService, lock, logger, imageLibrary = null, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.exampleSearch = exampleSearch;
    this.outlineService = outlineService;
    this.lock = lock;
    this.logger = logger;
    this.imageLibrary = imageLibrary;
    this.now = now;
  }

  /**
   * 按当前项目图片库清理正文里的插图标记：img: 必须属于本项目图库（不在的清理掉）；
   * 项目正文不接受 asset:（原书插图仅用于参考书章节）。未注入 imageLibrary 时只做格式规范化。
   * @returns {Promise<{content:string, removed:number}>}
   */
  async _sanitizeContent(projectId, content) {
    let validImageIds = null;
    if (this.imageLibrary) { try { validImageIds = await this.imageLibrary.validIds(projectId); } catch { validImageIds = new Set(); } }
    return normalizeContentWithImages(content, { validImageIds, keepSchemes: ['img'] });
  }

  /** 自动连写进行中时，手动改正文/大纲的操作应被拒绝（409 AUTO_WRITE_IN_PROGRESS）。 */
  async assertNoAutoWrite(projectId, { internal = false } = {}) {
    if (internal) return;
    const aw = await this.store.getAutoWrite(projectId);
    if (aw.active) {
      throw new AppError(ErrorCodes.AUTO_WRITE_IN_PROGRESS, '这部作品正在全自动连写中，请先暂停并等待当前章完成或取消连写，再进行手动操作', { status: 409, details: { taskId: aw.taskId, currentChapterId: aw.currentChapterId } });
    }
  }

  async listChapters(projectId) {
    const chapters = await this.store.getChapters(projectId);
    return {
      total: chapters.length,
      items: chapters.map((c) => ({
        id: c.id, index: c.index, volumeTitle: c.volumeTitle || '', title: c.title,
        goal: c.goal || '', status: c.status, wordCount: c.wordCount || 0, targetWords: c.targetWords,
        hasContent: Boolean(c.content && c.content.trim()), currentVersionId: c.currentVersionId || null,
        consistencyOk: c.consistency ? Boolean(c.consistency.ok) : null, consistencyVersionId: c.consistency?.versionId || null, updatedAt: c.updatedAt,
      })),
    };
  }

  async getChapter(projectId, chapterId) {
    const chapter = await this.store.getChapter(projectId, chapterId);
    // 读取时清理已删除/失效的图片标记（不写盘；下次保存会持久化清理）
    const { content } = await this._sanitizeContent(projectId, chapter.content || '');
    if (content !== (chapter.content || '')) return { ...chapter, content, wordCount: countContentWords(content) };
    return chapter;
  }

  /** 准备 05/08 所需上下文（口味档案、圣经、前情、例句、同人原书素材）。 */
  async _buildContexts(project, chapter, chapters, bible, summary, userRequest, { forEdit = false, outline = null } = {}) {
    // 发往 LLM 的正文一律为纯文本（去掉插图标记行；图注不计字数、不参与写作/检索提示词）
    const plainChapters = (chapters || []).map((c) => ({ ...c, content: extractPlainText(c.content || '') }));
    const plainChapter = { ...chapter, content: extractPlainText(chapter.content || '') };
    const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    const prevMode = this.settings.getEffective().creation?.prevChapterContext === 'handoff' ? 'handoff' : 'full';
    const prevContext = buildPrevChapterContext({ chapters: plainChapters, currentIndex: plainChapter.index, mode: prevMode });
    const recap = buildRecap({ chapters: plainChapters, summary, currentIndex: plainChapter.index, omitPreviousText: prevContext.used !== 'none' });
    // v0.5.3：稳定口吻卡（只依赖故事圣经，可进入缓存前缀）；使用上一章上下文时去掉 recentAnchor 避免重复
    const voiceCards = buildStableVoiceCards(bible);
    const recentAnchor = prevContext.used === 'none' ? buildRecentAnchor({ chapters: plainChapters, currentIndex: plainChapter.index, maxChars: forEdit ? 1800 : 2400 }) : '';
    const bibleText = formatStoryBibleText(bible, { maxChars: 5600 });
    const fullOutline = formatOutlineComplete(outline);
    const currentChapterPointer = formatCurrentChapterPointer(plainChapter, plainChapter.targetWords || project.chapterLength || 2500);
    const query = `${chapter.title} ${chapter.goal || ''} ${chapter.keyEvent || ''} ${userRequest || ''}`.trim();
    const includeSample = await projectUsesSampleTaste({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    const limit = clamp(Number(this.settings.getEffective().retrieval?.exampleLimit) || 4, 2, 4);
    const sceneType = inferSceneTypeFromText(`${chapter.title || ''} ${chapter.goal || ''} ${chapter.keyEvent || ''} ${userRequest || ''}`);
    const ex = await retrieveExamples({ exampleSearch: this.exampleSearch, query, limit, includeSample, sceneType });
    const examplesText = formatExamplesForPrompt(ex.items);
    const povText = await buildPovStylesContext({ project, chapter, userRequest, bookStore: this.bookStore }).catch(() => '');
    let sourceRefs = '';
    if (project.writingMode === 'fanfic' && project.fanficSourceBookId) {
      const sourceBook = await loadSourceBook({ bookStore: this.bookStore, bookId: project.fanficSourceBookId });
      if (sourceBook) sourceRefs = buildFanficChapterSourceRefs({ sourceBook, query, maxChars: forEdit ? 1200 : 1700 });
    }
    return {
      tasteText: taste.text + (taste.warnings.length ? `\n（档案提示：${taste.warnings.join('；')}）` : ''),
      povText, sceneType: sceneType || null,
      tasteWarnings: taste.warnings,
      recap, bibleText, examples: ex, examplesText, sourceRefs,
      onstageCharacters: buildOnstageCharactersText(bible, chapter, userRequest),
      voiceCards, recentAnchor,
      foreshadowingText: buildRelevantForeshadowingText(bible, chapter),
      worldRules: buildWorldRulesText(bible),
      fullOutline, prevContext, currentChapterPointer,
    };
  }

  async _chatText(messages, { maxTokens, temperature, signal, label, taskId, override = null }) {
    return this.llm.chat({ messages, taskId, override: override || null, temperature, maxTokens, timeoutMs: 240000, retries: 1, signal, label });
  }

  /** 05：按大纲生成整章正文（内部方法，不落盘）。 */
  async _generateText({ project, chapter, chapters, bible, summary, outline = null, instructions, signal, override = null }) {
    const ctx = await this._buildContexts(project, chapter, chapters, bible, summary, instructions, { forEdit: false, outline });
    const targetWords = chapter.targetWords || project.chapterLength || 2500;
    const anCfg = this.settings.getEffective().analysis || {};
    const avoidWords = avoidWordsForText([chapter.goal || '', chapter.keyEvent || '', chapter.title || ''].join('\n'), anCfg.clicheWords, { max: 20 });
    const messages = buildChapterMessages({
      userRequest: instructions || '按本章大纲完成本章正文，并自然衔接前情。',
      modeLabel: MODE_LABELS[project.writingMode] || '原创参照',
      tasteProfile: ctx.tasteText,
      chapterBrief: chapterBriefText(chapter),
      onstageCharacters: ctx.onstageCharacters,
      relevantForeshadowing: ctx.foreshadowingText,
      worldRules: ctx.worldRules,
      recap: ctx.recap,
      retrievedExamples: ctx.examplesText,
      targetWords,
      sourceRefs: ctx.sourceRefs,
      perspective: project.perspective || '',
      rating: project.rating || '',
      avoidWords,
      characterVoiceCards: ctx.voiceCards,
      recentAnchor: ctx.recentAnchor,
      fullOutline: ctx.fullOutline, storyBible: ctx.bibleText, prevChapterContext: ctx.prevContext.text, currentChapterPointer: ctx.currentChapterPointer, povStyles: ctx.povText,
    });
    // deepseek-flash 为思考型模型：max_tokens 含 reasoning，按目标字数 ×3 + 2000 估算并保底 4096（实测 3200 只写出约一半字数）
    const res = await this._chatText(messages, {
      maxTokens: clamp(targetWords * 3 + 2000, 4096, 8192),
      temperature: 0.85,
      signal,
      label: '章节正文生成',
      taskId: 'chapter.write',
      override,
    });
    const split = splitChapterResponse(res.content);
    const content = stripHeadingOnly(split.body, chapter.title);
    if (!content) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型未返回章节正文', { status: 502 });
    const warnings = [];
    if (ctx.prevContext?.warning) warnings.push(ctx.prevContext.warning);
    if (split.warning) warnings.push(split.warning);
    return {
      content, actualAction: 'generate', model: res.model, handoff: split.handoff || null, warnings,
      meta: {
        examplesMode: ctx.examples.mode || null, examplesUsed: ctx.examples.items?.length || 0, tasteWarnings: ctx.tasteWarnings,
        sceneType: ctx.sceneType || null, examplesSceneTypeMatched: ctx.examples.sceneTypeMatched ?? 0, povStylesInjected: Boolean(ctx.povText),
        voiceCardsInjected: Boolean(ctx.voiceCards), recentAnchorChars: (ctx.recentAnchor || '').length,
        outlineChars: (ctx.fullOutline || '').length, prevContextUsed: ctx.prevContext?.used || 'none', prevContextFallback: Boolean(ctx.prevContext?.fallback),
        handoffValid: Boolean(split.handoff),
      },
    };
  }

  /** 08：续写 / 重写 / 扩写 / 润色（内部方法，不落盘）。 */
  async _editText({ project, chapter, chapters, bible, summary, outline = null, operation, instructions, signal, override = null }) {
    const operationLabel = OPERATION_LABELS[operation];
    const oldRaw = String(chapter.content || '').trim();
    // 发往模型的是纯文本（不含插图标记）；续写保留原正文（含图），其余操作完成后把原插图标记保留在结果末尾
    const oldContent = extractPlainText(oldRaw);
    if (!oldContent) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `该章节还没有正文，无法「${operationLabel}」；请先生成章节`, { status: 400, details: { field: 'chapterId' } });
    }
    const ctx = await this._buildContexts(project, chapter, chapters, bible, summary, instructions, { forEdit: true, outline });
    const parsedLen = parseLengthHint(instructions);
    let targetText;
    let lengthHint;
    let maxTokens;
    if (operation === 'continue') {
      targetText = oldContent.length > 2000 ? oldContent.slice(-2000) : oldContent;
      lengthHint = `${parsedLen ? `续写约 ${parsedLen} 字` : `续写约 ${Math.min(1200, project.chapterLength || 2500)} 字`}`;
      maxTokens = clamp((parsedLen || Math.min(1200, project.chapterLength || 2500)) * 3 + 1500, 4096, 8192);
    } else if (operation === 'expand') {
      targetText = oldContent.length > 8000 ? oldContent.slice(0, 8000) : oldContent;
      const target = parsedLen || Math.round(countWords(oldContent) * 1.5);
      lengthHint = `扩写到约 ${target} 字（原约 ${countWords(oldContent)} 字）`;
      maxTokens = clamp(target * 3 + 1500, 4096, 8192);
    } else if (operation === 'polish') {
      targetText = oldContent.length > 8000 ? oldContent.slice(0, 8000) : oldContent;
      lengthHint = '保持原字数基本持平（仅改措辞/节奏/去 AI 腔）';
      maxTokens = clamp(countWords(oldContent) * 3 + 1500, 4096, 8192);
    } else {
      targetText = oldContent.length > 8000 ? oldContent.slice(0, 8000) : oldContent;
      lengthHint = parsedLen ? `约 ${parsedLen} 字` : `与原文字数相近（约 ${countWords(oldContent)} 字）`;
      maxTokens = clamp((parsedLen || countWords(oldContent)) * 3 + 1500, 4096, 8192);
    }
    // S4：本次待处理正文命中的套路词 + 词表常用项 → 自动附带「避免使用」约束（仅文本，不影响正文校验）
    const avoidWords = avoidWordsForText(oldContent, this.settings.getEffective().analysis?.clicheWords, { max: 28 });
    const messages = buildEditMessages({
      operationKey: operation,
      userRequest: instructions || `请对正文执行「${operationLabel}」`,
      targetText,
      storyBible: ctx.bibleText,
      recap: ctx.recap,
      tasteProfile: ctx.tasteText,
      lengthHint,
      sourceRefs: ctx.sourceRefs,
      avoidWords,
      characterVoiceCards: ctx.voiceCards,
      recentAnchor: ctx.recentAnchor,
      fullOutline: ctx.fullOutline, prevChapterContext: ctx.prevContext.text, currentChapterPointer: ctx.currentChapterPointer, povStyles: ctx.povText, storyBible: ctx.bibleText,
    });
    const res = await this._chatText(messages, {
      maxTokens, temperature: operation === 'polish' ? 0.5 : 0.75, signal, label: `章节编辑（${operationLabel}）`,
      taskId: 'chapter.revise', override,
    });
    const warnings = [];
    if (ctx.prevContext?.warning) warnings.push(ctx.prevContext.warning);
    const split = splitChapterResponse(res.content);
    if (split.warning) warnings.push(split.warning);
    const handoff = split.handoff || null;
    let content;
    if (operation === 'continue') {
      const part = stripHeadingOnly(split.body, '');
      if (!part) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型未返回续写内容', { status: 502 });
      // 模型偶尔会重复整段前文：去掉与前文末尾完全重合的开头（简单防重）；旧正文（含插图标记）原样保留在前
      content = `${oldRaw}\n\n${extractPlainText(part)}`.trim();
    } else {
      content = stripHeadingOnly(split.body, chapter.title);
      if (!content) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型未返回编辑后的正文', { status: 502 });
      // 保留原章节的插图标记（重新附在结果末尾；可在章节编辑模式里移动位置/删除）
      content = preserveImagesAfterEdit(content, oldRaw);
      const oldCount = countWords(oldContent);
      const newCount = countWords(extractPlainText(content));
      if (operation === 'polish' && oldCount > 0 && newCount > oldCount * 1.35) {
        warnings.push(`润色结果字数（${newCount}）明显高于原文（${oldCount}），模型可能加入了新内容，请查看版本对比`);
      }
      if (operation === 'rewrite' && oldCount > 0 && newCount < oldCount * 0.4) {
        warnings.push(`重写结果字数（${newCount}）明显少于原文（${oldCount}），请确认是否丢失关键情节点`);
      }
    }
    return {
      content, actualAction: operation, model: res.model, warnings, handoff,
      meta: {
        examplesMode: ctx.examples.mode || null, examplesUsed: ctx.examples.items?.length || 0, tasteWarnings: ctx.tasteWarnings,
        sceneType: ctx.sceneType || null, examplesSceneTypeMatched: ctx.examples.sceneTypeMatched ?? 0, povStylesInjected: Boolean(ctx.povText),
        avoidWords: avoidWords.length, voiceCardsInjected: Boolean(ctx.voiceCards), recentAnchorChars: (ctx.recentAnchor || '').length,
        outlineChars: (ctx.fullOutline || '').length, prevContextUsed: ctx.prevContext?.used || 'none', prevContextFallback: Boolean(ctx.prevContext?.fallback),
        handoffValid: Boolean(handoff),
      },
    };
  }

  /**
   * 写入章节 + 新版本（必须在章节锁内调用）。
   */
  async _commit({ project, chapterId, content, action, instructions, model, versionMeta = {}, handoff = null }) {
    const nowIso = this.now().toISOString();
    // 服务端统一清理插图标记：只保留属于本项目图片库的 img: 引用（失效的移除）
    const sanitized = await this._sanitizeContent(project.id, content);
    content = sanitized.content;
    if (!content.trim()) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '章节内容为空（或清理无效插图后为空）', { status: 502 });
    const wordCount = countContentWords(content);
    const versions = await this.store.getVersions(project.id, chapterId);
    const last = versions[versions.length - 1];
    const version = {
      versionId: newId('v', 4),
      chapterId,
      createdAt: nowIso,
      action,
      instructions: String(instructions || '').slice(0, 2000),
      content,
      wordCount,
      model: model || null,
      parentVersionId: last?.versionId || null,
      ...versionMeta,
    };
    if (handoff && handoff.valid !== false) {
      version.handoff = { ...handoff, valid: true, versionId: version.versionId, createdAt: nowIso, stale: false };
      delete version.handoff.warnings;
    }
    let updatedChapter = null;
    await this.store.mutateChapters(project.id, (chapters) => {
      const ch = chapters.find((c) => c.id === chapterId);
      if (!ch) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
      // 注意：appendVersion 自己获取 project 锁，不能在 mutateChapters 的锁内调用（会死锁），所以这里先只改章节
      ch.content = content;
      ch.wordCount = wordCount;
      ch.status = 'draft';
      ch.currentVersionId = version.versionId;
      ch.consistency = null;
      ch.handoff = version.handoff || null; // v0.5.3：交接卡随版本绑定；无卡/解析失败时清空（下一章回退全文）
      ch.styleFit = null; // 正文已变化：旧贴合度评分失效（开启 S5 时生成后会重新评估）
      ch.updatedAt = nowIso;
      ch.generatedAt = ch.generatedAt || nowIso;
      updatedChapter = { ...ch };
    });
    // 先写版本（独立 project 锁），再把版本 id 仍在章节中保持一致（顺序：章节已引用新 id，版本随后落盘）
    await this.store.appendVersion(project.id, chapterId, version);
    // 作品状态：planning → writing
    if (project.status === 'planning') {
      await this.store.mutateProject(project.id, (p) => { if (p.status === 'planning') p.status = 'writing'; });
    }
    return { chapter: updatedChapter, version };
  }

  /**
   * 生成或编辑单章。
   * @param {object} p
   * @param {string} p.projectId
   * @param {string} p.chapterId
   * @param {string} [p.instructions]
   * @param {'generate'|'continue'|'rewrite'|'expand'|'polish'} [p.action='generate']
   * @param {boolean} [p.internal=false] 自动连写内部调用（跳过自动连写互斥检查）
   * @param {AbortSignal} [p.signal]
   */
  async generate({ projectId, chapterId, instructions = '', action = 'generate', internal = false, signal, override = null } = {}) {
    if (!EDIT_ACTIONS.includes(action)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, `action 只能是 ${EDIT_ACTIONS.join(' / ')}`, { status: 400, details: { field: 'action' } });
    }
    if (typeof instructions !== 'string' || instructions.length > 2000) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, 'instructions 必须是不超过 2000 字的字符串', { status: 400, details: { field: 'instructions' } });
    }
    await this.assertNoAutoWrite(projectId, { internal });
    this.llm.ensureConfigured(action === 'generate' ? 'chapter.write' : 'chapter.revise', override);
    return this.lock.run(`chapter:${projectId}:${chapterId}`, async () => {
      const project = await this.store.getProject(projectId);
      const outline = await this.store.getOutline(projectId);
      this.outlineService.assertCanWrite(project, outline);
      const chapters = await this.store.getChapters(projectId);
      const chapter = chapters.find((c) => c.id === chapterId);
      if (!chapter) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
      const bible = await this.store.getBible(projectId);
      const summary = await this.store.getSummary(projectId);
      const hasContent = Boolean(chapter.content && chapter.content.trim());
      let actualAction = action;
      let result;
      if (action === 'generate' || (action !== 'generate' && !hasContent && action === 'continue')) {
        // 生成整章（continue 且无正文时按整章生成处理）
        actualAction = 'generate';
        result = await this._generateText({ project, chapter, chapters, bible, summary, outline, instructions, signal, override });
      } else if (!hasContent) {
        throw new AppError(ErrorCodes.VALIDATION_ERROR, `该章节还没有正文，无法「${OPERATION_LABELS[action]}」；请先生成章节`, { status: 400, details: { field: 'chapterId' } });
      } else {
        result = await this._editText({ project, chapter, chapters, bible, summary, outline, operation: action, instructions, signal, override });
      }
      const committed = await this._commit({
        project, chapterId, content: result.content, action: actualAction, instructions, model: result.model,
        handoff: result.handoff || null, versionMeta: { meta: result.meta },
      });
      // S5：开启 analysis.styleFit 时，每次章节生成/改写后自动评估文风贴合度（只写 chapter.styleFit，不改正文/版本）
      let styleFit = null; let styleFitError = null;
      if (this.settings.getEffective().analysis?.styleFit) {
        try {
          const latestChapters = await this.store.getChapters(projectId);
          styleFit = await this._evaluateAndStoreStyleFit({ project, chapter: committed.chapter, chapters: latestChapters, override });
        } catch (err) {
          styleFitError = { code: err?.code || 'STYLE_FIT_FAILED', message: String(err?.message || err).slice(0, 200) };
          this.logger?.warn?.('文风贴合度自动评估失败（不影响正文生成）', { projectId, chapterId, code: styleFitError.code, message: styleFitError.message });
        }
      }
      this.logger?.info?.('章节已生成新版本', { projectId, chapterId, action: actualAction, wordCount: committed.version.wordCount, versionId: committed.version.versionId });
      return {
        ...committed, action: actualAction, warnings: result.warnings || [], meta: result.meta || {}, model: result.model,
        ...(styleFit ? { styleFit } : {}), ...(styleFitError ? { styleFitError } : {}),
      };
    });
  }

  /** S5（内部）：评估并写入 chapter.styleFit（不修改 updatedAt / 正文 / 版本）。 */
  async _evaluateAndStoreStyleFit({ project, chapter, chapters, override = null }) {
    const fit = await evaluateStyleFit({
      llm: this.llm, bookStore: this.bookStore, project, chapter, chapters, override: override || null, now: this.now,
    });
    await this.store.mutateChapters(project.id, (list) => {
      const ch = list.find((c) => c.id === chapter.id);
      if (ch) ch.styleFit = fit;
    });
    return fit;
  }

  /**
   * S5：手动「文风贴合度评估 / 重评」。始终做本地指标对比；LLM 评审走任务 style.fit（未配置/失败时只保留本地评分并记录 llmError）。
   * @returns {Promise<{styleFit:object, chapter:object}>}
   */
  async evaluateStyleFitForChapter(projectId, chapterId, { override = null } = {}) {
    return this.lock.run(`chapter:${projectId}:${chapterId}`, async () => {
      const project = await this.store.getProject(projectId);
      const chapters = await this.store.getChapters(projectId);
      const chapter = await this.getChapter(projectId, chapterId);
      const plain = extractPlainText(chapter.content || '');
      if (!plain.trim()) throw new AppError(ErrorCodes.VALIDATION_ERROR, '该章节还没有正文，无法评估文风贴合度；请先生成或手动填写正文', { status: 400, details: { field: 'chapterId' } });
      const fit = await this._evaluateAndStoreStyleFit({ project, chapter, chapters, override });
      return { styleFit: fit, chapter: { ...chapter, styleFit: fit } };
    });
  }

  /** S4：确定性扫描本章正文中的套路词 / AI 腔（按当前 settings.analysis.clicheWords）。 */
  async scanChapterCliches(projectId, chapterId) {
    const chapter = await this.getChapter(projectId, chapterId);
    const cfg = this.settings.getEffective();
    const words = cfg.analysis?.clicheWords || [];
    const plain = extractPlainText(chapter.content || '');
    const scan = scanClicheWords(plain, words);
    return { chapterId, total: scan.total, distinct: scan.distinct, hits: scan.hits, wordCount: Array.isArray(words) ? words.length : 0 };
  }

  /**
   * 手动保存正文/元数据（PUT）。正文有变化时生成 action:'save' 新版本；标题变化同步大纲。
   * @param {{content?:string, title?:string, status?:'pending'|'draft'|'done'}} patch
   */
  async saveManual({ projectId, chapterId, patch }) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400, details: { field: 'body' } });
    }
    for (const key of Object.keys(patch)) {
      if (!['content', 'title', 'status'].includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持修改字段：${key}`, { status: 400, details: { field: key } });
    }
    if (Object.keys(patch).length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段', { status: 400 });
    await this.assertNoAutoWrite(projectId);
    return this.lock.run(`chapter:${projectId}:${chapterId}`, async () => {
      const project = await this.store.getProject(projectId);
      const chapter = await this.store.getChapter(projectId, chapterId);
      const nowIso = this.now().toISOString();
      let newContent = null;
      let version = null;
      const next = { ...chapter };
      let titleChanged = false;
      if (patch.title !== undefined) {
        if (typeof patch.title !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'title 必须是字符串', { status: 400, details: { field: 'title' } });
        const t = patch.title.trim();
        if (!t || t.length > 120) throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节标题不能为空且不超过 120 字', { status: 400, details: { field: 'title' } });
        if (t !== chapter.title) { next.title = t; titleChanged = true; }
      }
      // 先算出“清理后的内容”（若本次提交正文）
      let incomingContent = null;
      if (patch.content !== undefined) {
        if (typeof patch.content !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'content 必须是字符串', { status: 400, details: { field: 'content' } });
        const exploded = explodeInlineImageMarkers(patch.content);
        incomingContent = (await this._sanitizeContent(projectId, exploded)).content;
        if (!incomingContent) throw new AppError(ErrorCodes.VALIDATION_ERROR, '保存的正文不能为空（无效的插图标记会被清理）', { status: 400, details: { field: 'content' } });
      }
      if (patch.status !== undefined) {
        if (!['pending', 'draft', 'done'].includes(patch.status)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'status 只能是 pending / draft / done', { status: 400, details: { field: 'status' } });
        const effectiveContent = patch.content !== undefined ? incomingContent : chapter.content;
        if (patch.status === 'pending' && hasRenderableContent(effectiveContent)) {
          throw new AppError(ErrorCodes.VALIDATION_ERROR, '章节已有正文，不能把状态改回 pending', { status: 400, details: { field: 'status' } });
        }
        next.status = patch.status;
      }
      if (patch.content !== undefined) {
        const cleaned = incomingContent;
        if (cleaned !== chapter.content) {
          newContent = cleaned;
          const wordCount = countContentWords(cleaned);
          version = {
            versionId: newId('v', 4), chapterId, createdAt: nowIso, action: 'save', instructions: '手动保存',
            content: cleaned, wordCount, model: null, parentVersionId: chapter.currentVersionId || null,
          };
          next.content = cleaned;
          next.wordCount = wordCount;
          next.currentVersionId = version.versionId;
          next.consistency = null;
          next.handoff = null; // v0.5.3：手动编辑正文后旧交接卡立即作废
          if (patch.status === undefined) next.status = 'draft';
        }
      }
      if (Object.keys(next).every((k) => JSON.stringify(next[k]) === JSON.stringify(chapter[k] ?? null) || next[k] === chapter[k])) {
        // 没有实际变化（例如标题相同、正文相同、只传了相同值）
        return { chapter, version: null };
      }
      next.updatedAt = nowIso;
      await this.store.mutateChapters(projectId, (chapters) => {
        const idx = chapters.findIndex((c) => c.id === chapterId);
        if (idx < 0) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
        chapters[idx] = next;
      });
      if (version) await this.store.appendVersion(projectId, chapterId, version);
      if (titleChanged) {
        const outline = await this.store.getOutline(projectId);
        if (outline) {
          for (const v of outline.volumes || []) for (const c of v.chapters || []) if (c.id === chapterId) c.title = next.title;
          outline.updatedAt = nowIso;
          await this.store.saveOutline(projectId, outline);
        }
      }
      return { chapter: next, version };
    });
  }

  /**
   * 单章 TXT 导出（确定性代码，不调用 AI）：文件名为 `第003章-标题.txt`；插图位置输出「[插图：图注]」占位。
   * 返回 { filename, content, contentType, wordCount, imageCount, chapters:1 }。
   */
  async exportChapter(projectId, chapterId) {
    const project = await this.store.getProject(projectId);
    const chapter = await this.getChapter(projectId, chapterId); // 读取时已清理失效图片标记
    if (!hasRenderableContent(chapter.content || '')) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '该章节尚无正文，无法导出', { status: 400, details: { field: 'chapterId' } });
    }
    return buildChapterTxt({ project, chapter });
  }

  /** 版本列表（元数据 + 80 字预览；标出 isCurrent）。 */
  async listVersions(projectId, chapterId) {
    const chapter = await this.store.getChapter(projectId, chapterId);
    const list = await this.store.getVersions(projectId, chapterId);
    return {
      chapterId,
      currentVersionId: chapter.currentVersionId || null,
      total: list.length,
      items: list.map((v) => ({
        versionId: v.versionId, chapterId: v.chapterId, createdAt: v.createdAt, action: v.action, instructions: v.instructions || '',
        wordCount: v.wordCount, model: v.model || null, parentVersionId: v.parentVersionId || null,
        isCurrent: v.versionId === chapter.currentVersionId,
        preview: extractPlainText(v.content || '').replace(/\s+/g, ' ').slice(0, 80),
        imageCount: (String(v.content || '').match(/^\s*!\[[^\]\r\n]*\]\(img:[A-Za-z0-9_-]+\)/gm) || []).length,
      })),
    };
  }

  async getVersion(projectId, chapterId, versionId) {
    const chapter = await this.store.getChapter(projectId, chapterId);
    const version = await this.store.getVersion(projectId, chapterId, versionId);
    return { ...version, isCurrent: version.versionId === chapter.currentVersionId };
  }

  /** 恢复指定版本：把其内容作为新版本（action:'restore'）写入当前章节，历史不丢。 */
  async restoreVersion({ projectId, chapterId, versionId }) {
    await this.assertNoAutoWrite(projectId);
    return this.lock.run(`chapter:${projectId}:${chapterId}`, async () => {
      const project = await this.store.getProject(projectId);
      const chapter = await this.store.getChapter(projectId, chapterId);
      const target = await this.store.getVersion(projectId, chapterId, versionId);
      const rawTarget = String(target.content || '');
      const base = normalizeChapterContent(rawTarget, { title: chapter.title }) || rawTarget.trim();
      const { content } = await this._sanitizeContent(projectId, base);
      if (!content || !hasRenderableContent(content)) throw new AppError(ErrorCodes.VALIDATION_ERROR, '目标版本内容为空（或只包含已失效的插图），无法恢复', { status: 400, details: { field: 'versionId' } });
      const committed = await this._commit({
        project, chapterId, content, action: 'restore',
        instructions: `恢复自版本 ${versionId}（原操作：${target.action || '未知'}）`,
        model: target.model || null, versionMeta: { restoredFrom: versionId },
      });
      return committed;
    });
  }
}