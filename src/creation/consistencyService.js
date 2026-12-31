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
    this.llm.ensureConfigured('consistency', override);
    const bible = await this.store.getBible(projectId);
    const summary = await this.store.getSummary(projectId);
    const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    const recap = buildRecap({ chapters, summary, currentIndex: chapter.index });
    const messages = buildConsistencyMessages({
      chapterText: chapterPlain.slice(0, 12000),
      chapterBrief: chapterBriefText(chapter),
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
      versionId: chapter.currentVersionId || null,
    };
    await this.store.mutateChapters(projectId, (list) => {
      const ch = list.find((c) => c.id === chapterId);
      if (ch) {
        ch.consistency = result;
        ch.updatedAt = ch.updatedAt || checkedAt;
      }
    });
    this.logger?.info?.('一致性自检完成', { projectId, chapterId, ok: result.ok, issues: result.issues.length });
    return result;
  }
}
