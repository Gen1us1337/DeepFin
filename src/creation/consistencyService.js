import { AppError, ErrorCodes } from '../core/errors.js';
import { buildConsistencyMessages } from './prompts.js';
import { sanitizeConsistency } from './validate.js';
import { extractPlainText } from './contentMarkdown.js';
import {
  buildTasteProfileText, buildRecap, formatStoryBibleText, chapterBriefText,
} from './context.js';

/**
 * 一致性自检服务（06）：正文 ↔ 故事圣经 ↔ 大纲 三对照 + 六类检查。
 * 只报告问题与建议修法，不自动改正文；结果保存到 chapter.consistency（正文变动后 ChapterService 会清空旧结果）。
 */
export class ConsistencyService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../taste/globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, globalTaste, bookStore, logger, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.logger = logger;
    this.now = now;
  }

  /**
   * 对某章做一致性自检并保存结果。
   * @param {string} projectId
   * @param {string} chapterId
   * @param {{signal?: AbortSignal}} [opts]
   * @returns {Promise<{ok:boolean, issues:object[], summary:string, counts:object, checkedAt:string, model:string, chapterId:string, versionId:string|null}>}
   */
  async checkChapter(projectId, chapterId, { signal, override = null } = {}) {
    const project = await this.store.getProject(projectId);
    const chapters = await this.store.getChapters(projectId);
    const chapter = chapters.find((c) => c.id === chapterId);
    if (!chapter) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
    // 自检只看纯文本正文（去掉插图标记行）
    const chapterPlain = extractPlainText(chapter.content || '');
    if (!chapterPlain.trim()) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '该章节还没有正文，无法做一致性自检；请先生成或保存正文', { status: 400, details: { field: 'chapterId' } });
    }
    const versionAtStart = chapter.currentVersionId || null;
    this.llm.ensureConfigured('consistency', override);
    const bible = await this.store.getBible(projectId);
    const summary = await this.store.getSummary(projectId);
    const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    const recap = buildRecap({ chapters, summary, currentIndex: chapter.index });
    // v0.5.3：省 token 自检——只给本章全文 + 本章大纲 + 前后各一章大纲要点 + 圣经/前情；不使用完整 230 章大纲
    const outline = await this.store.getOutline(projectId).catch(() => null);
    const flat = [];
    for (const v of (outline && Array.isArray(outline.volumes) ? outline.volumes : [])) for (const c of (Array.isArray(v.chapters) ? v.chapters : [])) flat.push(c);
    const byIndex = new Map(flat.map((c) => [Number(c.index), c]));
    const prevCh = byIndex.get(Number(chapter.index) - 1) || null;
    const nextCh = byIndex.get(Number(chapter.index) + 1) || null;
    const messages = buildConsistencyMessages({
      chapterText: chapterPlain,
      chapterBrief: chapterBriefText(chapter),
      prevChapterBrief: prevCh ? chapterBriefText(prevCh) : '',
      nextChapterBrief: nextCh ? chapterBriefText(nextCh) : '',
      storyBible: formatStoryBibleText(bible, { maxChars: 5200 }),
      recap,
      tasteProfile: taste.text,
    });
    // deepseek-flash 为思考型模型：max_tokens 同时覆盖 reasoning 与正文，JSON 任务给足 8192（实测 3200 会被思考耗尽导致 content 为空）
    // 思考强度由任务 consistency 的分配决定（默认 auto）；仍保留 8192 预算
    const res = await this.llm.chatJson({ messages, taskId: 'consistency', override: override || null, temperature: 0.1, maxTokens: 8192, timeoutMs: 180000, retries: 1, signal });
    const cleaned = sanitizeConsistency(res.data, { chapterText: chapterPlain });
    const checkedAt = this.now().toISOString();
    const result = {
      ok: cleaned.ok,
      issues: cleaned.issues,
      summary: cleaned.summary,
      counts: cleaned.counts,
      checkedAt,
      model: res.model || null,
      chapterId,
      versionId: versionAtStart,
    };
    // v0.5.3：后台自检完成时若章节 currentVersionId 已变（重写/编辑/回滚），结果丢弃不覆盖新版本状态
    let applied = false;
    let stale = false;
    await this.store.mutateChapters(projectId, (list) => {
      const ch = list.find((c) => c.id === chapterId);
      if (!ch) { stale = true; return; }
      if ((ch.currentVersionId || null) !== versionAtStart) { stale = true; return; }
      ch.consistency = result;
      ch.updatedAt = ch.updatedAt || checkedAt;
      applied = true;
    });
    if (stale) {
      this.logger?.warn?.('一致性自检完成但章节版本已变化，结果已丢弃', { projectId, chapterId, versionId: versionAtStart });
      return { ...result, applied: false, stale: true };
    }
    this.logger?.info?.('一致性自检完成', { projectId, chapterId, ok: result.ok, issues: result.issues.length });
    return { ...result, applied, stale: false };
  }
}