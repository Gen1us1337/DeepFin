import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { buildChatReplyMessages, MODE_LABELS, OPERATION_LABELS } from './prompts.js';
import { buildTasteProfileText, buildRecap, formatStoryBibleText, chapterBriefText } from './context.js';

const ACTIONS = ['auto', 'write_chapter', 'continue', 'rewrite', 'expand', 'polish', 'custom'];
const EDIT_OPS = ['continue', 'rewrite', 'expand', 'polish'];

/**
 * 从用户消息自动识别意图（仅 action='auto' 时使用）。
 * 返回：write_chapter | continue | rewrite | expand | polish | reply | edit_custom
 * - 问句（以 ？/? 结尾，或含 怎么/如何/为什么/建议/你觉得… 等）且不是以操作动词开头 → reply（纯回复，不改正文）
 * - 含操作动词 → 对应操作；其余非问句 → edit_custom（有正文则重写、无正文则生成）
 */
export function detectIntent(message) {
  const msg = String(message || '').trim();
  if (!msg) return 'reply';
  if (/^(你好|您好|嗨|hi|hello|在吗|谢谢|多谢|早上好|晚上好|早安|晚安)[!！。.~～\s]*$/i.test(msg)) return 'reply';
  const startsWithOp = /^(请|帮我|麻烦|给)?\s*(续写|重写|改写|扩写|润色|根据大纲.*写|写下一章|写第)/.test(msg);
  const questionLike = /[？?]\s*$/.test(msg) || /(怎么|如何|为什么|为何|是否|能不能|可以吗|行吗|好不好|建议|你觉得|你认为|聊聊|评价|分析一下|有什么)/.test(msg);
  if (questionLike && !startsWithOp) return 'reply';
  if (/写下一章|下一章|根据大纲.*写|开始写|生成下一章|写新章|写第\s*[0-9０-９一二三四五六七八九十百]+\s*章/.test(msg)) return 'write_chapter';
  if (/续写/.test(msg)) return 'continue';
  if (/重写|改写/.test(msg)) return 'rewrite';
  if (/扩写|展开写|写长一点|写详细|扩到/.test(msg)) return 'expand';
  if (/润色|去\s*AI\s*腔|去ai腔|改改措辞|精修文字/.test(msg)) return 'polish';
  if (questionLike) return 'reply';
  // 仅当消息里带有明确的编辑意图时，才把自由文本当作“自定义修改要求”（如「让周叙白更克制」「加一个雨夜反转」「改成第一人称」）
  const editVerb = /(改成|改为|换成|换一个|改一下|改得|改一改|把.{1,24}(改|换|删|加|调)|让.{1,16}更|加一个|加一段|加个|加上|加入|增加|删掉|删除|去掉|减少|扩到|写一段|写个|写点|来一段|补一段|调整)/;
  if (!editVerb.test(msg)) return 'reply';
  return 'edit_custom';
}

function chapterSummary(c) {
  if (!c) return null;
  return {
    id: c.id, index: c.index, title: c.title, status: c.status, wordCount: c.wordCount || 0,
    targetWords: c.targetWords, currentVersionId: c.currentVersionId || null, volumeTitle: c.volumeTitle || '',
    consistencyOk: c.consistency ? Boolean(c.consistency.ok) : null, updatedAt: c.updatedAt,
  };
}

function confirmReply(actualAction, chapter, version, warnings = []) {
  const n = (Number(chapter.index) || 0) + 1;
  const base = {
    generate: `已按大纲写好第 ${n} 章《${chapter.title}》，约 ${version.wordCount} 字，已存为草稿（版本 ${version.versionId}）。`,
    continue: `已在第 ${n} 章《${chapter.title}》后继续续写，现约 ${version.wordCount} 字（版本 ${version.versionId}）。`,
    rewrite: `已按你的要求重写第 ${n} 章《${chapter.title}》，现约 ${version.wordCount} 字（版本 ${version.versionId}）。`,
    expand: `已扩写第 ${n} 章《${chapter.title}》，现约 ${version.wordCount} 字（版本 ${version.versionId}）。`,
    polish: `已润色第 ${n} 章《${chapter.title}》，现约 ${version.wordCount} 字（版本 ${version.versionId}）。`,
  }[actualAction] || `第 ${n} 章《${chapter.title}》已更新（版本 ${version.versionId}）。`;
  return warnings.length ? `${base}\n提示：${warnings.join('；')}` : base;
}

/**
 * 对话式创作服务（POST /projects/:id/chat）：
 * - 用户要求作为最高优先级；action='auto' 由 detectIntent 自动识别（写下一章/续写/重写/扩写/润色/自定义改写/纯回复）；
 * - 写/改章节：调用 ChapterService（05/08 提示词）→ 生成新版本；reply 为简短确认（可按 personaChat 口吻包装，正文永不被口吻包装改动）；
 * - 纯咨询：调用对话回复提示词（可带 personaChat 口吻）→ 只回复，不改正文；
 * - 每次成功对话把 user 与 assistant 两条消息写入 messages.json。
 */
export class ChatService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../taste/globalTaste.js').GlobalTasteService} deps.globalTaste
   * @param {import('../storage/bookStore.js').BookStore} deps.bookStore
   * @param {import('./chapterService.js').ChapterService} deps.chapterService
   * @param {import('./personaService.js').PersonaService} deps.personaService
   * @param {import('./outlineService.js').OutlineService} deps.outlineService
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, settings, globalTaste, bookStore, chapterService, personaService, outlineService, lock, logger, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.chapterService = chapterService;
    this.personaService = personaService;
    this.outlineService = outlineService;
    this.lock = lock;
    this.logger = logger;
    this.now = now;
  }

  _pickChapter(chapters, { action, chapterId }) {
    if (chapters.length === 0) return null;
    if (chapterId) {
      const found = chapters.find((c) => c.id === chapterId);
      if (!found) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
      return found;
    }
    const sorted = [...chapters].sort((a, b) => a.index - b.index);
    const hasContent = (c) => Boolean(c.content && c.content.trim());
    if (action === 'write_chapter') {
      return sorted.find((c) => !hasContent(c)) || sorted.find((c) => c.status !== 'done') || sorted[sorted.length - 1];
    }
    return sorted.find((c) => hasContent(c) && c.status === 'draft')
      || [...sorted].reverse().find((c) => hasContent(c))
      || sorted.find((c) => !hasContent(c))
      || sorted[sorted.length - 1];
  }

  /** 解析最终动作（不含 reply/edit_custom）。 */
  _resolveAction(requestedAction, message, targetChapter) {
    const hasContent = Boolean(targetChapter?.content && targetChapter.content.trim());
    if (requestedAction === 'auto') {
      const intent = detectIntent(message);
      if (intent === 'reply') return { action: 'reply', intent };
      if (intent === 'edit_custom') return { action: hasContent ? 'rewrite' : 'write_chapter', intent };
      return { action: intent, intent };
    }
    if (requestedAction === 'custom') return { action: hasContent ? 'rewrite' : 'write_chapter', intent: 'custom' };
    return { action: requestedAction, intent: requestedAction };
  }

  /**
   * 处理一次对话式创作请求。
   * @param {string} projectId
   * @param {{message:string, action?:string, chapterId?:string}} body
   * @returns {Promise<object>} { requestedAction, action, reply, draft, chapterId, chapter, messages:{user, assistant}, persona, warnings }
   */
  async chat(projectId, { message, action = 'auto', chapterId, override = null } = {}) {
    if (typeof message !== 'string') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'message 必须是字符串', { status: 400, details: { field: 'message' } });
    const msg = message.trim();
    if (!msg) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'message 不能为空', { status: 400, details: { field: 'message' } });
    if (msg.length > 2000) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'message 不能超过 2000 字', { status: 400, details: { field: 'message' } });
    const requestedAction = action === undefined || action === null || action === '' ? 'auto' : String(action);
    if (!ACTIONS.includes(requestedAction)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `action 只能是 ${ACTIONS.join(' / ')}`, { status: 400, details: { field: 'action' } });
    const project = await this.store.getProject(projectId);
    const chapters = await this.store.getChapters(projectId);
    const chapter = this._pickChapter(chapters, { action: requestedAction === 'auto' ? 'write_chapter' : requestedAction, chapterId });

    // 先做一次“无正文时”的意图解析（auto 问句不需要章节）
    let resolved = null;
    if (requestedAction === 'auto') {
      const intent = detectIntent(msg);
      if (intent === 'reply') resolved = { action: 'reply', intent };
      else if (intent === 'edit_custom') {
        const editTarget = this._pickChapter(chapters, { action: 'rewrite', chapterId });
        resolved = { action: editTarget?.content?.trim() ? 'rewrite' : 'write_chapter', intent, chapter: editTarget };
      } else {
        const picked = this._pickChapter(chapters, { action: intent === 'write_chapter' ? 'write_chapter' : 'rewrite', chapterId });
        resolved = { action: intent, intent, chapter: picked };
      }
    } else {
      const picked = this._pickChapter(chapters, { action: requestedAction, chapterId });
      resolved = { ...this._resolveAction(requestedAction, msg, picked), chapter: picked };
    }
    const finalAction = resolved.action;
    const targetChapter = resolved.chapter || chapter;
    const nowIso = () => this.now().toISOString();
    const createdAt = nowIso();

    // 纯回复（咨询）——不修改正文，自动连写期间也允许
    if (finalAction === 'reply') {
      this.llm.ensureConfigured('chat.reply', override);
      const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
      const bible = await this.store.getBible(projectId);
      const summary = await this.store.getSummary(projectId);
      const existingMessages = await this.store.getMessages(projectId);
      const recap = buildRecap({ chapters, summary, currentIndex: targetChapter?.index ?? chapters.length });
      const messages = buildChatReplyMessages({
        projectTitle: project.title,
        modeLabel: MODE_LABELS[project.writingMode] || '原创参照',
        chapterTitle: targetChapter ? `第 ${targetChapter.index + 1} 章 ${targetChapter.title}` : '',
        chapterBrief: targetChapter ? chapterBriefText(targetChapter) : '',
        storyBible: formatStoryBibleText(bible, { maxChars: 3200 }),
        recap,
        tasteProfile: taste.text,
        recentMessages: existingMessages,
        message: msg,
      });
      const res = await this.llm.chat({ messages, taskId: 'chat.reply', override: override || null, temperature: 0.7, maxTokens: 4096, timeoutMs: 150000, retries: 1, label: '创作对话回复' });
      const rawReply = String(res.content || '').trim();
      if (!rawReply) throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型未返回对话回复', { status: 502 });
      const persona = await this.personaService.wrap({ switchKey: 'chat', content: rawReply, taskLabel: '创作对话回复', maxTokens: 4096, override: override || null });
      const reply = persona.content;
      const userMsg = { id: newId('m', 4), role: 'user', content: msg, action: requestedAction, chapterId: resolved.chapter?.id || null, createdAt };
      const assistantMsg = { id: newId('m', 4), role: 'assistant', content: reply, action: 'reply', requestedAction, chapterId: targetChapter?.id || null, hasDraft: false, createdAt: nowIso() };
      await this.store.appendMessage(projectId, userMsg);
      await this.store.appendMessage(projectId, assistantMsg);
      return {
        requestedAction, action: 'reply', reply, draft: null,
        chapterId: targetChapter?.id || null, chapter: chapterSummary(targetChapter), warnings: [],
        persona: { applied: persona.applied, personaId: persona.personaId, personaName: persona.personaName, fallbackToDefault: Boolean(persona.fallbackToDefault) },
        messages: { user: userMsg, assistant: assistantMsg },
      };
    }

    // 写/改章节
    const editTarget = resolved.chapter || this._pickChapter(chapters, { action: finalAction === 'write_chapter' ? 'write_chapter' : 'rewrite', chapterId });
    if (!editTarget) {
      throw new AppError(ErrorCodes.OUTLINE_NOT_FOUND, '还没有大纲和章节，请先生成大纲（POST /projects/:id/outline/generate）', { status: 404, details: { projectId } });
    }
    await this.chapterService.assertNoAutoWrite(projectId);
    this.llm.ensureConfigured(finalAction === 'write_chapter' ? 'chapter.write' : 'chapter.revise', override);
    let result;
    if (finalAction === 'write_chapter') {
      result = await this.chapterService.generate({ projectId, chapterId: editTarget.id, instructions: msg, action: 'generate', override });
    } else {
      result = await this.chapterService.generate({ projectId, chapterId: editTarget.id, instructions: msg, action: finalAction, override });
    }
    const actualAction = result.action; // 可能是 generate（如 continue 遇到空章节时按整章生成）
    const rawReply = confirmReply(actualAction, result.chapter, result.version, result.warnings || []);
    const persona = await this.personaService.wrap({ switchKey: 'chat', content: rawReply, taskLabel: '创作对话回复', maxTokens: 4096, override: override || null });
    const reply = persona.content;
    const userMsg = { id: newId('m', 4), role: 'user', content: msg, action: requestedAction, chapterId: editTarget.id, createdAt };
    const assistantMsg = {
      id: newId('m', 4), role: 'assistant', content: reply, action: actualAction, requestedAction,
      chapterId: editTarget.id, versionId: result.version.versionId, hasDraft: true, createdAt: nowIso(),
    };
    await this.store.appendMessage(projectId, userMsg);
    await this.store.appendMessage(projectId, assistantMsg);
    return {
      requestedAction, action: actualAction, reply,
      draft: {
        chapterId: result.chapter.id, chapterIndex: result.chapter.index, chapterTitle: result.chapter.title,
        versionId: result.version.versionId, content: result.version.content, wordCount: result.version.wordCount, action: actualAction,
      },
      chapterId: result.chapter.id, chapter: chapterSummary(result.chapter), warnings: result.warnings || [],
      persona: { applied: persona.applied, personaId: persona.personaId, personaName: persona.personaName, fallbackToDefault: Boolean(persona.fallbackToDefault) },
      messages: { user: userMsg, assistant: assistantMsg },
    };
  }

  /** 消息列表（按时间正序；可按 limit/offset 分页取尾部）。 */
  async listMessages(projectId, { limit = 100, offset = 0 } = {}) {
    const all = await this.store.getMessages(projectId);
    const total = all.length;
    // offset 默认从最新一段开始更符合聊天习惯？这里保持简单：正序 + offset 从 0 开始；另提供 tail 由调用方用 offset = max(0, total-limit)
    const items = all.slice(offset, offset + limit);
    return { total, offset, limit, items };
  }
}
