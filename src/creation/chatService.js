import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { buildChatReplyMessages, buildChatToolsMessages, MODE_LABELS, OPERATION_LABELS } from './prompts.js';
import { createChatToolRunner } from './chatTools.js';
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
  if (looksLikeWorkspaceEdit(msg)) return 'tools';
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

/**
 * 判断消息是否在要求修改「作品结构设定」（大纲/故事圣经/人物/世界观/伏笔/时间线/卷名章名等）。
 * 这类消息从 auto 路由到带工具的对话；明确写/改章节正文的消息仍走 ChapterService。
 */
export function looksLikeWorkspaceEdit(message) {
  const msg = String(message || '').trim();
  if (!msg) return false;
  const proseWords = /(这一章|这一回|这章|本章|这段|这一节|这段文字|正文|文笔|措辞|行文|描写|对白|开头|结尾)/;
  const strongStruct = /(大纲|故事圣经|圣经|故事核心|主线节拍|主线|伏笔|时间线|世界观|卷名|章名|章节标题|章节名|章节目标|关键事件|章末钩子|钩子|目标字数|logline|人物卡|角色卡|人物设定|角色设定|人设|标题)/i;
  const genericStruct = /(设定|人物|角色|男主|女主|主角|配角)/;
  const structVerb = /(改成|改为|换成|改一下|改一改|改改|修改|调整|更新|修正|重写|改写|重命名|加上|加入|加一段|加个|加一|增加|新增|添加|插入|补上|补一段|补一个|删|去掉|移除|合并|拆分|换掉|重排|调换|把|将)/;
  const charVerb = /(修改|调整|更新|重命名|改名为|名字改|姓名改|性格改|加一个|加个|新增|添加|加入|删掉|删除|去掉|移除|人物卡|角色卡|把.{0,12}(名字|姓名|性格|身份|背景|外貌|动机|设定|人设).{0,8}(改|换|调|删|加)|让.{1,12}(成为|变成)|(人物|角色|人设|男主|女主|主角|配角).{0,8}(改|换|删|加))/;
  if (strongStruct.test(msg) && structVerb.test(msg)) return true;
  if (genericStruct.test(msg) && charVerb.test(msg) && !proseWords.test(msg)) return true;
  if (/((加|新增|插入|添加)一?章|(删掉?|删除|去掉|移除)第?\s*[0-9一二三四五六七八九十百]+\s*章)/.test(msg) && !proseWords.test(msg)) return true;
  return false;
}

/** 解析模型在工具协议里的输出：{tool,args} / {tool:'finish',args:{reply}}；纯文本按最终回复兜底。 */
export function parseToolResponse(content) {
  const raw = String(content || '').trim();
  if (!raw) return { kind: 'finish', reply: '' };
  let s = raw;
  const bt3 = String.fromCharCode(96).repeat(3);
  if (s.startsWith(bt3)) { s = s.slice(3).trim(); if (/^json/i.test(s)) s = s.slice(4).trim(); if (s.endsWith(bt3)) s = s.slice(0, -3).trim(); }
  let obj = null;
  try { obj = JSON.parse(s); } catch (e) {
    const i = s.indexOf('{'); const j = s.lastIndexOf('}');
    if (i >= 0 && j > i) { try { obj = JSON.parse(s.slice(i, j + 1)); } catch (e2) { obj = null; } }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    if (/^\s*[{[]/.test(s) || /"tool"\s*:/.test(s)) return { kind: 'invalid', error: '不是合法 JSON 对象' };
    return { kind: 'finish', reply: raw, plain: true };
  }
  const toolName = typeof obj.tool === 'string' ? obj.tool.trim() : (typeof obj.name === 'string' ? obj.name.trim() : '');
  if (toolName === 'finish' || toolName === 'final' || toolName === 'reply') {
    const args = (obj.args && typeof obj.args === 'object' && !Array.isArray(obj.args)) ? obj.args : obj;
    const reply = String(args.reply ?? args.content ?? obj.reply ?? obj.content ?? '').trim();
    return { kind: 'finish', reply };
  }
  if (toolName) return { kind: 'tool', tool: toolName, args: obj.args !== undefined ? obj.args : (obj.arguments !== undefined ? obj.arguments : {}) };
  if (typeof obj.reply === 'string' || typeof obj.content === 'string') return { kind: 'finish', reply: String(obj.reply ?? obj.content).trim() };
  return { kind: 'invalid', error: '缺少 tool 字段' };
}

function clipForTool(s, n) {
  const t = String(s === undefined || s === null ? '' : s);
  return t.length > n ? t.slice(0, n) + '…(已截断)' : t;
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
  constructor({ store, llm, settings, globalTaste, bookStore, chapterService, personaService, outlineService, bibleService, lock, logger, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.globalTaste = globalTaste;
    this.bookStore = bookStore;
    this.chapterService = chapterService;
    this.personaService = personaService;
    this.outlineService = outlineService;
    this.bibleService = bibleService || null;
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

  /**
   * v0.5.2：带工具的对话循环（模型输出 JSON 动作，服务端白名单执行后把结果回灌；最多 6 轮、180s 预算）。
   * 只处理大纲/故事圣经/人物/设定等作品内容修改，不写章节正文；修改仍走 OutlineService.updateOutline / BibleService.updateManual。
   */
  async _chatWithTools({ projectId, project, message, requestedAction, override, chapters, targetChapter }) {
    const nowIso = () => this.now().toISOString();
    const createdAt = nowIso();
    this.llm.ensureConfigured('chat.reply', override);
    const taste = await buildTasteProfileText({ project, globalTaste: this.globalTaste, bookStore: this.bookStore });
    const bible = await this.store.getBible(projectId);
    const summary = await this.store.getSummary(projectId);
    const outlineBefore = await this.store.getOutline(projectId);
    const existingMessages = await this.store.getMessages(projectId);
    const recap = buildRecap({ chapters, summary, currentIndex: targetChapter?.index ?? chapters.length });
    let outlineSummary = '（暂无大纲）';
    if (outlineBefore) {
      const vols = Array.isArray(outlineBefore.volumes) ? outlineBefore.volumes : [];
      const cc = vols.reduce((n, v) => n + (Array.isArray(v.chapters) ? v.chapters.length : 0), 0);
      const needConfirm = project.pacing === 'collab' && !outlineBefore.confirmedAt;
      outlineSummary = '《' + project.title + '》' + vols.length + ' 卷 / ' + cc + ' 章；confirmed=' + Boolean(outlineBefore.confirmedAt) + '；requiresConfirm=' + needConfirm + '；章节目录与完整字段请调用 outline_read';
    }
    const messages = buildChatToolsMessages({
      projectTitle: project.title,
      modeLabel: MODE_LABELS[project.writingMode] || '原创参照',
      pacingLabel: project.pacing === 'auto' ? '全自动连写' : '人机协作',
      outlineSummary,
      storyBible: formatStoryBibleText(bible, { maxChars: 1600 }),
      recap,
      tasteProfile: taste.text,
      recentMessages: existingMessages,
      message,
    });
    const runner = createChatToolRunner({ store: this.store, outlineService: this.outlineService, bibleService: this.bibleService, chapterService: this.chapterService, lock: this.lock });
    const MAX_ROUNDS = 6;
    const BUDGET_MS = 180000;
    const startedAt = Date.now();
    const executed = [];
    const changes = [];
    let finalReply = '';
    let finished = false;
    let lastError = '';
    let outlineChanged = false;
    let bibleChanged = false;
    for (let round = 0; round < MAX_ROUNDS; round++) {
      if (Date.now() - startedAt > BUDGET_MS) { lastError = lastError || '工具调用超时'; break; }
      const remaining = Math.max(15000, BUDGET_MS - (Date.now() - startedAt));
      let res;
      try {
        res = await this.llm.chat({ messages, taskId: 'chat.reply', override: override || null, temperature: 0.3, maxTokens: 4096, timeoutMs: Math.min(120000, remaining), retries: 1, label: '创作对话（作品编辑工具）' });
      } catch (err) {
        if (executed.some((e) => e.ok)) { lastError = err?.message || '模型调用失败'; break; }
        throw err;
      }
      const raw = String(res?.content || '').trim();
      if (!raw) { lastError = lastError || '模型未返回内容'; break; }
      const parsed = parseToolResponse(raw);
      if (parsed.kind === 'finish') { finalReply = parsed.reply || ''; finished = true; break; }
      if (parsed.kind === 'invalid') {
        lastError = '模型输出格式不合法';
        messages.push({ role: 'assistant', content: raw });
        messages.push({ role: 'user', content: '上一轮输出不是合法 JSON 或缺少 tool 字段。请严格只输出一个 JSON 对象：调用工具用 {"tool":"工具名","args":{...}}，完成用 {"tool":"finish","args":{"reply":"最终中文回复"}}。不要输出 Markdown 代码围栏或额外解释。' });
        continue;
      }
      const result = await runner.run(projectId, parsed.tool, parsed.args, { message });
      const ok = Boolean(result.ok);
      if (ok && (parsed.tool === 'outline_patch' || parsed.tool === 'outline_confirm')) outlineChanged = true;
      if (ok && parsed.tool === 'bible_patch') bibleChanged = true;
      for (const c of (result.changes || [])) { const s = String(c || ''); if (s && !changes.includes(s)) changes.push(s); }
      const summaryText = ok ? (result.summary || '已完成') : (result.error || '工具执行失败');
      if (ok) lastError = ''; else lastError = summaryText;
      executed.push({ tool: parsed.tool, ok, summary: summaryText });
      if (executed.length >= 40) break;
      messages.push({ role: 'assistant', content: raw });
      messages.push({ role: 'user', content: '工具结果（' + parsed.tool + '）：\n' + clipForTool(JSON.stringify(result), 16000) + '\n\n' + (ok ? '如还需修改，继续调用下一个工具；完成后用 {"tool":"finish","args":{"reply":"最终中文回复"}} 回复用户。' : '工具执行失败：请根据 error 修正参数或先 read 确认真实 id 后重试；若无法完成请如实告诉用户，并用 finish 回复。') });
    }
    const outlineAfter = await this.store.getOutline(projectId);
    const requiresConfirm = project.pacing === 'collab' && Boolean(outlineAfter) && !outlineAfter.confirmedAt;
    if (!finished || !finalReply) {
      const okCalls = executed.filter((e) => e.ok);
      if (changes.length) {
        finalReply = '已处理：' + changes.join('；') + '。';
        if (lastError) finalReply += '\n另有一步未完成：' + lastError;
      } else if (executed.length) {
        finalReply = okCalls.length ? ('已执行：' + okCalls.map((e) => e.summary).join('；') + '。') : ('这次操作没有成功：' + (lastError || executed[executed.length - 1].summary || '工具执行失败') + '。');
      } else {
        finalReply = lastError ? ('我暂时没能完成这次操作：' + lastError + '。请稍后再试或换个说法。') : '我暂时没能完成这次操作，请稍后再试或换个说法。';
      }
    }
    let wrapped = finalReply;
    let persona = { applied: false, personaId: null, personaName: '', fallbackToDefault: false };
    try {
      const pr = await this.personaService.wrap({ switchKey: 'chat', content: finalReply, taskLabel: '创作对话回复', maxTokens: 4096, override: override || null });
      persona = { applied: pr.applied, personaId: pr.personaId, personaName: pr.personaName, fallbackToDefault: Boolean(pr.fallbackToDefault) };
      wrapped = pr.content || finalReply;
    } catch (err) {
      if (!executed.some((e) => e.ok)) throw err;
    }
    if (outlineChanged && requiresConfirm && !/确认/.test(wrapped)) wrapped += '\n\n大纲已修改，请确认后再写正文。';
    const meta = { toolCalls: executed, changes, rounds: executed.length, outlineChanged, bibleChanged, confirmed: outlineAfter ? Boolean(outlineAfter.confirmedAt) : null, requiresConfirm };
    const userMsg = { id: newId('m', 4), role: 'user', content: message, action: requestedAction, chapterId: targetChapter?.id || null, createdAt };
    const assistantMsg = { id: newId('m', 4), role: 'assistant', content: wrapped, action: 'reply', requestedAction, chapterId: targetChapter?.id || null, hasDraft: false, meta, createdAt: nowIso() };
    await this.store.appendMessage(projectId, userMsg);
    await this.store.appendMessage(projectId, assistantMsg);
    return {
      requestedAction, action: 'reply', reply: wrapped, draft: null,
      chapterId: targetChapter?.id || null, chapter: chapterSummary(targetChapter), warnings: [],
      tools: executed, meta,
      persona, messages: { user: userMsg, assistant: assistantMsg },
    };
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
      else if (intent === 'tools') {
        const picked = this._pickChapter(chapters, { action: 'rewrite', chapterId });
        resolved = { action: 'tools', intent, chapter: picked };
      } else if (intent === 'edit_custom') {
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

    // 带工具的作品编辑对话（v0.5.2）：修改大纲/故事圣经/设定等，不碰章节正文
    if (finalAction === 'tools') {
      return this._chatWithTools({ projectId, project, message: msg, requestedAction, override, chapters, targetChapter: resolved.chapter || chapter });
    }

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