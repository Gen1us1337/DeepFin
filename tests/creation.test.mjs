import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { detectIntent } from '../src/creation/chatService.js';
import {
  sanitizeOutline, sanitizeConsistency, sanitizeCharacterExtract, sanitizeBibleUpdate,
  normalizeChapterContent, countWords, stripChapterPrefix, stripWhitespace, toStrArray,
} from '../src/creation/validate.js';
import {
  CREATIVE_PROMPT_SOURCES, buildOutlineMessages, buildChapterMessages, buildEditMessages,
  buildConsistencyMessages, buildCharactersMessages, buildBibleUpdateMessages, buildChatReplyMessages,
  buildPersonaMessages, personaRulesText, buildCharacterImagePrompt, OPERATION_LABELS, MODE_LABELS,
} from '../src/creation/prompts.js';
import {
  buildTasteProfileText, buildRecap, formatStoryBibleText, buildOnstageCharactersText,
  buildRelevantForeshadowingText, buildWorldRulesText, formatExamplesForPrompt, buildFanficChapterSourceRefs,
  projectUsesSampleTaste,
} from '../src/creation/context.js';
import { parseLengthHint } from '../src/creation/chapterService.js';
import { computeProjectStats } from '../src/creation/projectService.js';
import {
  normalizeCharacter, buildBibleFromOutline, mergeBibleUpdate, upsertChapterSummary, localSummaryFromChapter,
} from '../src/creation/bibleService.js';
import { BUILTIN_PERSONA, PersonaStore } from '../src/creation/personaStore.js';
import { PersonaService, cleanPersonaOutput } from '../src/creation/personaService.js';
import { ProjectStore, emptyStoryBible, emptySummary } from '../src/storage/projectStore.js';
import { KeyedLock } from '../src/core/lock.js';
import {
  compareVersions, normalizeVersion, UpdateChecker, DEFAULT_RELEASES_URL, UPDATE_CHECK_INTERVAL_MS,
} from '../src/update/updateChecker.js';
import { silentLogger } from './helpers.mjs';

async function tempDir(prefix = 'creation-') {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}
function fakeSettings(overrides = {}) {
  const eff = {
    autoUpdateCheck: true,
    personaReport: { enabled: false, personaId: 'default' },
    personaChat: { enabled: false, personaId: 'default' },
    ...overrides,
  };
  return {
    _eff: eff, updates: [],
    getEffective() { return eff; },
    async update(patch) { this.updates.push(patch); for (const [k, v] of Object.entries(patch)) eff[k] = { ...(eff[k] || {}), ...v }; return eff; },
  };
}

// ---------------------------------------------------------------------------
// 1. 意图识别与纯函数
// ---------------------------------------------------------------------------

test('detectIntent：写下一章/续写/重写/扩写/润色/自定义编辑/纯回复', () => {
  assert.equal(detectIntent('根据大纲写下一章'), 'write_chapter');
  assert.equal(detectIntent('写第 3 章'), 'write_chapter');
  assert.equal(detectIntent('续写一段'), 'continue');
  assert.equal(detectIntent('把这段重写一下'), 'rewrite');
  assert.equal(detectIntent('扩写到 800 字'), 'expand');
  assert.equal(detectIntent('润色一下'), 'polish');
  assert.equal(detectIntent('让周叙白更克制'), 'edit_custom');
  assert.equal(detectIntent('加一个雨夜反转'), 'edit_custom');
  assert.equal(detectIntent('改成第一人称'), 'edit_custom');
  // 问句 / 问候 / 评价 → 只回复，不改正文
  assert.equal(detectIntent('你好'), 'reply');
  assert.equal(detectIntent('下一章怎么写比较好？'), 'reply');
  assert.equal(detectIntent('这个设定你觉得怎么样'), 'reply');
  assert.equal(detectIntent('周叙白这个人物我喜欢'), 'reply');
  assert.equal(detectIntent('帮我写一段雨夜的对话'), 'edit_custom');
  assert.equal(detectIntent(''), 'reply');
});

test('正文/标题清洗与字数、长度提示', () => {
  const raw = '```markdown\n## 第 3 章 雾起\n\n雾从港口漫上来。\n\n她停住脚。\n\n（本章完）\n```';
  const cleaned = normalizeChapterContent(raw, { title: '雾起' });
  assert.equal(cleaned, '雾从港口漫上来。\n\n她停住脚。');
  assert.equal(countWords(' 一 二\n三\t四 '), 4);
  assert.equal(stripWhitespace('a b\nc'), 'abc');
  assert.equal(stripChapterPrefix('第 12 章 旧钟'), '旧钟');
  assert.equal(stripChapterPrefix('Chapter 3: The Fog'), 'The Fog');
  assert.equal(stripChapterPrefix('旧钟'), '旧钟');
  assert.equal(parseLengthHint('扩写到 800 字'), 800);
  assert.equal(parseLengthHint('续写 600 字'), 600);
  assert.equal(parseLengthHint('润色一下'), null);
  assert.equal(parseLengthHint('扩写到 20 字'), null);
  assert.deepEqual(toStrArray(['a', 'a', ' b ', 3, ''], { maxItems: 5, maxLen: 10 }), ['a', 'b']);
  // 只去掉首行标题，不动正文中出现的「第 N 章」
  assert.equal(normalizeChapterContent('雾很大。\n\n第 2 章的事她已经忘了。', { title: '雾起' }), '雾很大。\n\n第 2 章的事她已经忘了。');
});

test('sanitizeOutline：字段归一化、章名去前缀、伏笔/人物清洗、缺失章节报错', () => {
  const raw = {
    story_core: { logline: '一个等信的人', theme: '等待', hook: '旧钟重新走动' },
    main_plot: { inciting: 'a', turn1: 'b', midpoint: 'c', turn2: 'd', climax: 'e', ending: 'f' },
    characters: [
      { name: '林晚', role: '女主', identity: '职员', appearance: ['围裙', '围裙'], traits: ['克制'], motivation: '等信', flaw: '嘴硬', speech_tics: '随你', arc: '等待→主动' },
      { name: '林晚', role: '配角' },
      { name: '  ', role: '主角' },
    ],
    world: { era: '港口', rules: ['r1'], power_system: '', locations: ['邮局'], taboos: ['不说破'] },
    foreshadowing: [{ setup: 1, reveal: 3, content: '旧钟指针' }, { content: '' }],
    outline: [{ volume: '第一卷', chapters: [{ title: '第 1 章 雾起', goal: 'g', key_event: 'k', end_hook: 'h' }, { title: 'Chapter 2: 船票', goal: 'g2' }] }, { volume: '空卷', chapters: [] }],
  };
  const { outline, warnings } = sanitizeOutline(raw, { chapterLength: 1200 });
  assert.equal(outline.storyCore.logline, '一个等信的人');
  assert.equal(outline.characters.length, 1);
  assert.equal(outline.characters[0].role, '主角');
  assert.equal(outline.characters[0].speechTics, '随你');
  assert.deepEqual(outline.world.rules, ['r1']);
  assert.equal(outline.foreshadowing.length, 1);
  assert.equal(outline.foreshadowing[0].setup, '第 1 章');
  assert.equal(outline.foreshadowing[0].reveal, '第 3 章');
  assert.equal(outline.foreshadowing[0].status, 'planned');
  assert.equal(outline.volumes.length, 1);
  assert.deepEqual(outline.volumes[0].chapters.map((c) => c.title), ['雾起', '船票']);
  assert.equal(outline.chapterCount, 2);
  assert.equal(outline.volumes[0].chapters[0].targetWords, 1200);
  assert.ok(warnings.some((w) => w.includes('伏笔')));
  assert.throws(() => sanitizeOutline({ story_core: {}, outline: [] }), (e) => e.code === 'MODEL_BAD_RESPONSE');
  assert.throws(() => sanitizeOutline(null), (e) => e.code === 'MODEL_BAD_RESPONSE');
  const { outline: fallback } = sanitizeOutline({ outline: [{ chapters: [{ title: '无核心' }] }] });
  assert.ok(fallback.storyCore.logline.length > 0);
});

test('sanitizeConsistency：严重度决定 ok、type/typeLabel、引文逐字校验但保留', () => {
  const text = '雾从港口漫上来。旧钟停在七点一刻，从未被修好。\n林晚把信压在钟下。';
  const raw = {
    summary: '发现 2 个问题',
    issues: [
      { severity: '阻断', category: 'A', conflict: '旧钟忽然响了', location: '第 1 段', reference: '规则：旧钟停摆', suggestion: '改成停摆', quote: '旧钟停在七点一刻，从未被修好。' },
      { severity: '建议', category: 'E', conflict: '她很伤心', quote: '不存在的引文' },
      { severity: '未知级别', category: 'Z', conflict: 'x' },
    ],
  };
  const res = sanitizeConsistency(raw, { chapterText: text });
  assert.equal(res.ok, false);
  assert.equal(res.issues.length, 3);
  assert.equal(res.issues[0].type, 'A');
  assert.equal(res.issues[0].typeLabel, '设定一致性');
  assert.equal(res.issues[0].quoteVerified, true);
  assert.equal(res.issues[1].quoteVerified, false);
  assert.equal(res.issues[1].type, 'E');
  assert.equal(res.issues[2].severity, '建议');
  assert.equal(res.issues[2].type, 'C');
  assert.deepEqual(res.counts, { blocking: 1, needsFix: 0, suggest: 2 });
  assert.equal(res.summary, '发现 2 个问题');

  // 只有建议 → ok:true
  const soft = sanitizeConsistency({ issues: [{ severity: '建议', category: 'E', conflict: '措辞可更克制', quote: '' }] }, { chapterText: text });
  assert.equal(soft.ok, true);
  assert.equal(soft.counts.suggest, 1);
  // 需改 → ok:false
  const need = sanitizeConsistency({ issues: [{ severity: '需改', category: 'B', conflict: '时间线冲突' }] }, { chapterText: text });
  assert.equal(need.ok, false);
  // 空白不敏感匹配
  const spaced = sanitizeConsistency({ issues: [{ severity: '建议', category: 'E', conflict: 'x', quote: '旧钟停在 七点一刻，\n从未被修好' }] }, { chapterText: text });
  assert.equal(spaced.issues[0].quoteVerified, true);
  // 缺少 issues 数组（且无 summary）→ 视为坏响应；仅带 summary 的对象视为无问题
  assert.throws(() => sanitizeConsistency({ not: 'array' }, { chapterText: '' }), (e) => e.code === 'MODEL_BAD_RESPONSE');
  const emptyIssues = sanitizeConsistency({ summary: '没有发现问题' }, { chapterText: 'x' });
  assert.equal(emptyIssues.ok, true);
  assert.equal(emptyIssues.issues.length, 0);
  assert.throws(() => sanitizeConsistency({}, { chapterText: 'x' }), (e) => e.code === 'MODEL_BAD_RESPONSE');
});

test('sanitizeCharacterExtract / sanitizeBibleUpdate：来源归一、建议、章节摘要兜底与状态映射', () => {
  const ext = sanitizeCharacterExtract({
    characters: [{ name: '沈青', role: '反派', identity: '稽查员', traits: ['精明'], relations: [{ with: '林晚', relation: '同事' }], appear_in: ['第1章'], source: '正文' }, { name: '沈青' }],
    bible_updates_suggested: [{ character: '林晚', field: 'appearance', new_value: '手腕有疤', quote: '旧钟', source: '第1章' }],
  });
  assert.equal(ext.characters.length, 1);
  assert.equal(ext.characters[0].source, 'written');
  assert.equal(ext.characters[0].role, '对手');
  assert.equal(ext.characters[0].relations[0].with, '林晚');
  assert.equal(ext.suggestions.length, 1);
  const upd = sanitizeBibleUpdate({
    chapterSummary: '',
    characters: [{ name: '林晚', current_state: '她决定回信', appear_in: ['第 2 章'] }],
    timeline: [{ time: '傍晚', event: '旧钟重新走动', chapter: 2 }, { event: '无章节事件', chapter: 1000 }, { event: '' }],
    foreshadowing: [{ content: '旧钟指针', status: '已埋设', revealChapter: '第 3 章' }, { content: '新伏笔', status: '已回收' }],
    world_entries: [{ title: '雾港邮局', content: '港口边的旧邮局' }],
  }, { chapterNumber: 2, chapterText: '林晚拆开退信，决定明天回信。' });
  assert.ok(upd.chapterSummary.length > 0);
  assert.ok(upd.warnings.length >= 1);
  assert.equal(upd.characters[0].currentState, '她决定回信');
  assert.equal(upd.timeline.length, 2);
  assert.equal(upd.timeline[0].chapter, 2);
  assert.equal(upd.timeline[1].chapter, 2); // 越界/非法 → 当前章
  assert.equal(upd.foreshadowing[0].status, 'planted');
  assert.equal(upd.foreshadowing[1].status, 'resolved');
  assert.equal(upd.worldEntries[0].title, '雾港邮局');
  assert.throws(() => sanitizeBibleUpdate('x', { chapterNumber: 1 }), (e) => e.code === 'MODEL_BAD_RESPONSE');
});

// ---------------------------------------------------------------------------
// 2. 上下文装配 & 提示词
// ---------------------------------------------------------------------------

test('prompts：04~09 与配套提示词注入变量、schema hint 与模式标签', () => {
  assert.ok(CREATIVE_PROMPT_SOURCES.outline.startsWith('research/prompts/04-'));
  assert.ok(CREATIVE_PROMPT_SOURCES.chapter.startsWith('research/prompts/05-'));
  assert.ok(CREATIVE_PROMPT_SOURCES.edit.startsWith('research/prompts/08-'));
  assert.ok(CREATIVE_PROMPT_SOURCES.persona.startsWith('research/prompts/09-'));
  assert.equal(MODE_LABELS.original, '原创参照');
  assert.equal(OPERATION_LABELS.expand, '扩写');
  const outlineMsgs = buildOutlineMessages({ userIdea: '雾港等信', modeLabel: '原创参照', tasteProfile: '【全局口味】克制留白', sourceRefs: '风格参照', lengthHint: '预计 3 章' });
  assert.equal(outlineMsgs.length, 2);
  assert.ok(outlineMsgs[0].content.includes('你是一位小说策划'));
  assert.ok(outlineMsgs[0].content.includes('story_core'));
  assert.ok(outlineMsgs[1].content.includes('雾港等信'));
  assert.ok(outlineMsgs[1].content.includes('克制留白'));
  assert.ok(outlineMsgs[1].content.includes('预计 3 章'));
  assert.ok(!outlineMsgs[0].content.includes('{user_idea}'));

  const chapterMsgs = buildChapterMessages({
    userRequest: '要有雨夜反转', modeLabel: '同人续写·改写', tasteProfile: '口味T', chapterBrief: '第 1 章《雾起》：目标G',
    onstageCharacters: '人物卡C', relevantForeshadowing: '伏笔F', worldRules: '规则W', recap: '前情R', retrievedExamples: '例句E',
    targetWords: 1500, sourceRefs: '原书节选S', perspective: '第一人称', rating: '全年龄',
  });
  assert.ok(chapterMsgs[0].content.includes('你是一位小说写手'));
  const cu = chapterMsgs[1].content;
  for (const piece of ['要有雨夜反转', '同人续写·改写', '口味T', '目标G', '人物卡C', '伏笔F', '规则W', '前情R', '例句E', '原书节选S', '第一人称']) {
    assert.ok(cu.includes(piece), `章节提示词缺少：${piece}`);
  }
  for (const key of ['continue', 'rewrite', 'expand', 'polish']) {
    const msgs = buildEditMessages({ operationKey: key, userRequest: '用户要求U', targetText: '待处理正文T', storyBible: '圣经B', recap: '前情R', tasteProfile: '口味P', lengthHint: '字数L' });
    assert.ok(msgs[0].content.includes('你是一位小说编辑'));
    assert.ok(msgs[0].content.includes(OPERATION_LABELS[key]));
    assert.ok(msgs[1].content.includes('用户要求U') && msgs[1].content.includes('待处理正文T') && msgs[1].content.includes('字数L'));
  }
  const cons = buildConsistencyMessages({ chapterText: '正文X', chapterBrief: '大纲Q', storyBible: '圣经B', recap: '前情R', tasteProfile: '口味P' });
  assert.ok(cons[0].content.includes('你是一位小说审校') && cons[0].content.includes('reference'));
  assert.ok(cons[1].content.includes('正文X') && cons[1].content.includes('大纲Q'));
  const chars = buildCharactersMessages({ outline: '大纲O', storyBible: '圣经B', writtenText: '正文W' });
  assert.ok(chars[0].content.includes('你是一位人物图鉴整理师') && chars[0].content.includes('bible_updates_suggested'));
  const pers = buildPersonaMessages({ voiceSwitch: '对话口吻', rules: personaRulesText({ name: '毒舌书评人', voiceDescription: '先挑刺', exampleTone: '删。' }), content: '原文C' });
  assert.ok(pers[0].content.includes('口吻') && pers[1].content.includes('原文C') && pers[1].content.includes('毒舌书评人') && pers[1].content.includes('删。'));
  const bible = buildBibleUpdateMessages({ projectTitle: '书', chapterNumber: 2, chapterTitle: '标题', chapterBrief: '大纲B', storyBible: '圣经B', recap: '前情R', chapterText: '正文W' });
  assert.ok(bible[0].content.includes('故事圣经') && bible[0].content.includes('chapterSummary') && bible[1].content.includes('正文W'));
  const chat = buildChatReplyMessages({ projectTitle: '书', modeLabel: '原创参照', chapterTitle: '第 1 章', chapterBrief: '大纲', storyBible: '圣经', recap: '前情', tasteProfile: '口味', recentMessages: [{ role: 'user', content: '旧问题' }, { role: 'assistant', content: '旧回答' }], message: '新问题？' });
  assert.ok(chat[0].content.includes('创作对话助手'));
  assert.ok(chat.some((m) => m.content.includes('新问题？')) && chat.some((m) => m.content.includes('旧回答')));
  const imgPrompt = buildCharacterImagePrompt({ project: { title: '书', genre: '古风' }, character: { name: '林晚', role: '主角', identity: '邮局职员', appearance: ['蓝布围裙'], traits: ['克制'] }, extra: '站在柜台后' });
  assert.ok(imgPrompt.includes('林晚') && imgPrompt.includes('蓝布围裙') && imgPrompt.includes('站在柜台后'));
});

test('context：口味档案/前情/人物/伏笔/例句/同人原书素材', async () => {
  const globalView = {
    generatedAt: '2026-12-27T00:00:00.000Z', sample: true, summary: '你偏爱克制留白', style_prefs: [{ pref: '白描', confidence: '强' }],
    plot_type_prefs: [{ type: '克制留白', confidence: '中' }], content_prefs: [{ pref: '旧物意象' }], avoids: [{ type: '直白抒情' }], diversity_note: '默认偏好', userSupplement: '别写太甜',
  };
  const bookStore = {
    async getMeta(id) { if (id === 'b1') return { title: '参考书' }; throw new Error('404'); },
    async getProfile(id) { if (id === 'b1') return { bookTitle: '参考书', overall: '单书总体', style: [{ dimension: '句法', conclusion: '短句' }], structure: [{ aspect: '推进', conclusion: '物件推进' }], content: [{ aspect: '主题', conclusion: '等待' }], avoids: [{ type: '说教', strength: '强' }], plot_type_profiles: [{ type: '克制留白', how_it_is_written: '用信物' }], sample: true }; return null; },
  };
  const globalTaste = { async getView() { return globalView; } };
  const project = { profileIds: ['global', 'b1'], profileWeights: { global: 2 } };
  const taste = await buildTasteProfileText({ project, globalTaste, bookStore });
  assert.equal(taste.sample, true);
  assert.deepEqual(taste.used, ['global', 'b1']);
  assert.ok(taste.text.includes('全局「我的口味」') && taste.text.includes('权重 ×2') && taste.text.includes('白描') && taste.text.includes('参考书') && taste.text.includes('短句'));
  assert.equal(await projectUsesSampleTaste({ project, globalTaste, bookStore }), true);
  const missing = await buildTasteProfileText({ project: { profileIds: ['nope'] }, globalTaste, bookStore });
  assert.ok(missing.warnings.length >= 1 && missing.text === '');

  const chapters = [
    { id: 'c1', index: 0, title: '雾起', content: '第一章正文。结尾她关上门。' },
    { id: 'c2', index: 1, title: '船票', content: '第二章正文。结尾他站在雾里。' },
    { id: 'c3', index: 2, title: '回信', content: '' },
  ];
  const summary = { bookSummary: '全书摘要', chapterSummaries: [{ chapterId: 'c1', index: 0, title: '雾起', summary: '她整理退信', endingState: '关上门' }] };
  const recap = buildRecap({ chapters, summary, currentIndex: 2 });
  assert.ok(recap.includes('全书摘要') && recap.includes('她整理退信') && recap.includes('结尾他站在雾里'));
  assert.ok(buildRecap({ chapters, summary: { bookSummary: '', chapterSummaries: [] }, currentIndex: 0 }).includes('第一章'));

  const bible = {
    storyCore: { logline: 'L', theme: 'T', hook: 'H' }, mainPlot: { inciting: 'I' },
    characters: [
      { id: 'ch1', name: '林晚', role: '主角', identity: '职员', appearance: ['蓝围裙'], traits: ['克制'], motivation: '等信', flaw: '嘴硬', speechTics: '随你', currentState: '等', relations: [{ with: '周叙白', relation: '旧识' }], arc: '等待→主动' },
      { id: 'ch2', name: '周叙白', role: '核心配角', identity: '旧友', traits: ['迟疑'] },
      { id: 'ch3', name: '沈青', role: '对手', identity: '稽查员', traits: ['精明'] },
    ],
    world: { era: '港口', rules: ['旧钟停摆'], powerSystem: '', locations: ['邮局'], taboos: ['不说破'], entries: [{ title: '邮局', content: '代存信' }] },
    timeline: [], foreshadowing: [{ content: '旧钟指针', setupChapter: '第 1 章', revealChapter: '第 3 章', status: 'planned' }, { content: '船票', setupChapter: '第 2 章', revealChapter: '', status: 'planned' }],
  };
  const bibleText = formatStoryBibleText(bible, { maxChars: 5000 });
  assert.ok(bibleText.includes('林晚') && bibleText.includes('旧钟停摆'));
  const chapter = { index: 0, title: '雾起', goal: '目标', keyEvent: '发现旧钟', endHook: '钩子' };
  const onstage = buildOnstageCharactersText(bible, chapter, '让周叙白更克制');
  // v0.5.0：出场人物卡改为「口吻」字段（speechTics 优先，缺省用 traits/detailed 组合）
  assert.ok(onstage.includes('林晚') && onstage.includes('周叙白') && onstage.includes('口吻') && !onstage.includes('沈青'));
  const fore = buildRelevantForeshadowingText(bible, { index: 0 });
  assert.ok(fore.includes('旧钟指针'));
  const world = buildWorldRulesText(bible);
  assert.ok(world.includes('港口') && world.includes('旧钟停摆') && world.includes('代存信'));
  const ex = formatExamplesForPrompt([{ kind: 'style', type: '句法', text: '短句留白。', bookTitle: '参考书' }, { kind: 'plot_type', type: '克制留白', text: '用信物承担情绪。', bookTitle: '参考书' }]);
  // v0.5.0：检索例句改为短锚点（[叙述/对话/情节] + 原文），不再带「（场景·文风…）」鉴赏格式与书名
  assert.ok(ex.includes('短句留白') && ex.includes('用信物承担情绪') && ex.includes('[') && !ex.includes('参考书') && !ex.includes('（'));

  // 同人原书素材（BM25 段落检索 + 开头节选）
  const sourceBook = {
    meta: { title: '原书', author: '作者' },
    chapters: [
      { index: 0, title: '雾起', content: '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。\n\n邮局的铜铃响了两声，旧钟指针停在七点一刻。\n\n周叙白从雾里走来，手里握着半枚船票。' },
      { index: 1, title: '回信', content: '夜里，林晚在灯下写了一封回信，把半枚船票压在信纸上。' },
    ],
    profile: { overall: '克制留白', plot_type_profiles: [{ type: '克制留白' }] },
  };
  const outlineRefs = buildFanficChapterSourceRefs({ sourceBook, query: '半枚船票 回信' });
  assert.ok(outlineRefs.includes('原书《原书》') && outlineRefs.includes('半枚船票'));
  assert.ok(buildFanficChapterSourceRefs({ sourceBook, query: '毫不相关的词语' }).length > 0);
});

test('故事圣经/摘要合并与项目统计辅助函数', () => {
  const outline = {
    storyCore: { logline: 'L', theme: 'T', hook: 'H' }, mainPlot: { inciting: 'I' },
    characters: [{ name: '林晚', role: '主角', identity: '职员', traits: ['克制'], motivation: '等信', appearance: ['围裙'] }],
    world: { era: '港口', rules: ['旧钟停摆'], powerSystem: '', locations: ['邮局'], taboos: [] },
    foreshadowing: [{ content: '旧钟指针', setup: '第 1 章', reveal: '第 3 章' }],
  };
  const bible = buildBibleFromOutline({ projectId: 'p1', outline });
  assert.equal(bible.characters.length, 1);
  assert.ok(bible.characters[0].id.startsWith('ch_'));
  assert.equal(bible.characters[0].source, 'outline');
  assert.equal(bible.characters[0].short.length > 0, true);
  assert.equal(bible.foreshadowing[0].status, 'planned');
  assert.equal(bible.history[0].source, 'outline_generate');
  const withImage = { ...bible, characters: bible.characters.map((c) => ({ ...c, image: { fileName: 'x.png' }, imageHistory: [{ fileName: 'x.png' }] })) };
  const rebuilt = buildBibleFromOutline({ projectId: 'p1', outline: { ...outline, characters: [{ ...outline.characters[0], motivation: '新动机' }] }, existingBible: withImage });
  assert.equal(rebuilt.characters[0].image.fileName, 'x.png');
  assert.equal(rebuilt.characters[0].imageHistory.length, 1);
  assert.equal(rebuilt.characters[0].id, bible.characters[0].id);

  const chapter = { id: 'c1', index: 0, title: '雾起', content: '雾很大。林晚关上了门。' };
  const upd = {
    characters: [{ name: '林晚', currentState: '决定回信', appearIn: ['第 1 章'], plotFunction: '推动线索', detailed: '新详述', appearance: ['腕上有疤'], traits: ['坚定'], relations: [{ with: '周叙白', relation: '旧识' }], identity: '', role: '', source: 'written' }],
    timeline: [{ time: '傍晚', event: '旧钟重新走动', chapter: 1 }], foreshadowing: [{ content: '旧钟指针', setupChapter: '', revealChapter: '第 2 章', status: 'planted' }], worldEntries: [{ title: '雾港邮局', content: '旧邮局' }],
  };
  const { bible: merged, changes } = mergeBibleUpdate(rebuilt, upd, { chapter, source: 'auto_update' });
  assert.ok(changes.some((c) => c.type === 'character_updated'));
  assert.equal(merged.characters[0].currentState, '决定回信');
  assert.ok(merged.characters[0].appearance.includes('腕上有疤'));
  assert.equal(merged.foreshadowing[0].status, 'planted');
  assert.equal(merged.foreshadowing[0].revealChapter, '第 2 章');
  assert.equal(merged.world.entries.length, 1);
  assert.equal(merged.history.at(-1).source, 'auto_update');
  const twice = mergeBibleUpdate(merged, upd, { chapter, source: 'auto_update' });
  assert.equal(twice.bible.timeline.length, 1); // 同一章同一事件去重
  assert.equal(twice.bible.world.entries.length, 1);
  const newChar = mergeBibleUpdate(merged, { characters: [{ name: '沈青', role: '对手', currentState: '登场', appearIn: [], plotFunction: '', detailed: '', appearance: [], traits: [], relations: [], identity: '', source: 'written' }] }, { chapter });
  assert.ok(newChar.bible.characters.some((c) => c.name === '沈青' && c.source === 'written'));

  const summary = emptySummary('p1');
  upsertChapterSummary(summary, { chapter, chapterSummary: '她整理退信', endingState: '关上门' });
  assert.equal(summary.chapterSummaries.length, 1);
  assert.ok(summary.bookSummary.includes('她整理退信'));
  upsertChapterSummary(summary, { chapter: { ...chapter, content: '第二章。' , index: 1, id: 'c2', title: '船票' }, chapterSummary: '他回来了', endingState: '站在雾里' });
  assert.equal(summary.chapterSummaries.length, 2);
  const local = localSummaryFromChapter({ content: '一二三四五六七八九十。' });
  assert.ok(local.chapterSummary.length > 0 && local.endingState.length > 0);

  const stats = computeProjectStats([{ content: '正文', wordCount: 2, status: 'done' }, { content: '', wordCount: 0, status: 'pending' }, { content: '另一章', wordCount: 3, status: 'draft' }]);
  assert.deepEqual(stats, { totalChapters: 3, writtenChapters: 2, doneChapters: 1, wordCount: 5, progressPercent: 67 });
  const norm = normalizeCharacter({ name: '林晚', role: '女主', traits: ['克制'] }, null);
  assert.equal(norm.role, '主角');
  assert.ok(norm.short && norm.detailed && norm.plotFunction);
});

// ---------------------------------------------------------------------------
// 3. 人设存储/服务
// ---------------------------------------------------------------------------

test('PersonaStore：内置默认编辑不可改删、自定义 CRUD、校验与持久化', async () => {
  const dir = await tempDir('persona-');
  try {
    const file = path.join(dir, 'personas.json');
    const store = new PersonaStore({ filePath: file, lock: new KeyedLock(), logger: silentLogger });
    await store.init();
    let list = await store.list();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'default');
    assert.equal(list[0].name, '默认编辑');
    assert.equal(list[0].builtin, true);
    assert.deepEqual(list[0], BUILTIN_PERSONA);

    await assert.rejects(() => store.update('default', { name: '改名' }), (e) => e.code === 'PERSONA_BUILTIN' && e.status === 400);
    await assert.rejects(() => store.delete('default'), (e) => e.code === 'PERSONA_BUILTIN');
    await assert.rejects(() => store.create({ name: ' ', voiceDescription: 'x', exampleTone: 'y' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.create({ name: 'x', voiceDescription: '', exampleTone: 'y' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.create({ name: 'a'.repeat(41), voiceDescription: 'x', exampleTone: 'y' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.create({ name: 'x', voiceDescription: 'a'.repeat(501), exampleTone: 'y' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.create({ name: 'x', voiceDescription: 'x', exampleTone: 'y'.repeat(301) }), (e) => e.code === 'VALIDATION_ERROR');

    const created = await store.create({ name: '毒舌书评人', voiceDescription: '短句，先挑刺，再给一句认可。', exampleTone: '这段节奏拖了：删。' });
    assert.ok(created.id.startsWith('p_'));
    assert.equal(created.builtin, false);
    await store.create({ name: '娇羞女仆大肥鱼', voiceDescription: '轻声细语，句尾带“主人”。', exampleTone: '主人，这一章……要不要再改改？' });
    list = await store.list();
    assert.equal(list.length, 3);
    assert.equal(list[0].id, 'default');

    const updated = await store.update(created.id, { name: '毒舌书评人·改', exampleTone: '删掉解释。' });
    assert.equal(updated.name, '毒舌书评人·改');
    assert.equal(updated.voiceDescription, '短句，先挑刺，再给一句认可。');
    assert.equal(updated.exampleTone, '删掉解释。');
    await assert.rejects(() => store.update(created.id, { unknown: 1 }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.update('p_nope', { name: 'x' }), (e) => e.code === 'PERSONA_NOT_FOUND' && e.status === 404);

    // 重新加载：自定义人设持久化，内置默认始终规范存在
    const store2 = new PersonaStore({ filePath: file, lock: new KeyedLock(), logger: silentLogger });
    await store2.init();
    const list2 = await store2.list();
    assert.equal(list2.length, 3);
    assert.equal((await store2.get(created.id)).name, '毒舌书评人·改');
    const del = await store2.delete(created.id);
    assert.equal(del.deleted, true);
    await assert.rejects(() => store2.delete(created.id), (e) => e.code === 'PERSONA_NOT_FOUND');
    assert.equal((await store2.list()).length, 2);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('PersonaService：关闭不调 LLM、开启只改口吻、失败回退原文、删除后设置引用回退默认', async () => {
  const dir = await tempDir('persona-svc-');
  try {
    const store = new PersonaStore({ filePath: path.join(dir, 'personas.json'), lock: new KeyedLock(), logger: silentLogger });
    await store.init();
    const p = await store.create({ name: '毒舌书评人', voiceDescription: '先挑刺。', exampleTone: '删。' });
    const settings = fakeSettings();
    let calls = 0;
    let fail = false;
    let reply = '';
    const llm = { async chat() { calls++; if (fail) { const e = new Error('上游挂了'); e.code = 'MODEL_UPSTREAM_ERROR'; throw e; } return { content: reply || JSON.stringify({}) , model: 'mock' }; } };
    const svc = new PersonaService({ personaStore: store, settings, llm, logger: silentLogger });

    // 关闭：不调用 LLM，原文返回
    let r = await svc.wrap({ switchKey: 'report', content: '原始总体评价' });
    assert.equal(r.applied, false);
    assert.equal(r.content, '原始总体评价');
    assert.equal(calls, 0);

    // 开启：LLM 结果只替换文字
    settings._eff.personaReport = { enabled: true, personaId: p.id };
    reply = '【报告·毒舌书评人】原始总体评价';
    r = await svc.wrap({ switchKey: 'report', content: '原始总体评价' });
    assert.equal(calls, 1);
    assert.equal(r.applied, true);
    assert.equal(r.personaId, p.id);
    assert.equal(r.personaName, '毒舌书评人');
    assert.ok(r.content.startsWith('【报告·毒舌书评人】'));
    assert.ok(r.content.includes('原始总体评价'));

    // 失败：保持原文 + applied:false + error
    settings._eff.personaChat = { enabled: true, personaId: p.id };
    fail = true;
    r = await svc.wrap({ switchKey: 'chat', content: '原始回复' });
    assert.equal(r.applied, false);
    assert.equal(r.content, '原始回复');
    assert.equal(r.error.code, 'MODEL_UPSTREAM_ERROR');
    fail = false;

    // 未知人设 → 回退默认编辑
    settings._eff.personaChat = { enabled: true, personaId: 'p_missing' };
    reply = '【对话·默认编辑】原文';
    r = await svc.wrap({ switchKey: 'chat', content: '原文' });
    assert.equal(r.applied, true);
    assert.equal(r.personaId, 'default');
    assert.equal(r.personaName, '默认编辑');
    assert.equal(r.fallbackToDefault, true);

    // 删除人设后：仍引用它的开关自动回退 default
    settings._eff.personaReport = { enabled: true, personaId: p.id };
    settings._eff.personaChat = { enabled: false, personaId: p.id };
    const applied = await svc.fallbackAfterDelete(p.id);
    assert.deepEqual(applied.sort(), ['personaChat', 'personaReport']);
    assert.equal(settings._eff.personaReport.personaId, 'default');
    assert.equal(settings._eff.personaChat.personaId, 'default');
    assert.equal(settings._eff.personaReport.enabled, true);

    assert.equal(cleanPersonaOutput('```\n【对话·X】正文\n```'), '【对话·X】正文');
    assert.equal(cleanPersonaOutput('“只有一句话”'), '只有一句话');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. 项目存储：媒体路径白名单
// ---------------------------------------------------------------------------

test('ProjectStore：媒体文件名白名单/路径穿越防护与原子写图片', async () => {
  const dir = await tempDir('pstore-');
  try {
    const lock = new KeyedLock();
    const store = new ProjectStore({ projectsDir: dir, lock, logger: silentLogger });
    await store.init();
    const project = { id: 'p_test_1', title: '测试', status: 'planning', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    await store.createProject(project);
    assert.deepEqual(await store.getOutline('p_test_1'), null);
    assert.deepEqual(await store.getChapters('p_test_1'), []);
    assert.equal((await store.getBible('p_test_1')).projectId, 'p_test_1');
    assert.equal((await store.getMessages('p_test_1')).length, 0);
    assert.equal((await store.getAutoWrite('p_test_1')).active, false);

    const ok = ['char_ch_abc_1.png', 'a.jpg', 'a.jpeg', 'a.webp', 'A-1_2.PNG'];
    for (const name of ok) assert.ok(store.resolveImagePath('p_test_1', name), `应允许 ${name}`);
    const bad = ['../x.png', '..\\x.png', 'sub/x.png', 'sub\\x.png', 'a..b.png', '.hidden.png', 'x.svg', 'x.gif', 'x.png.txt', 'x.png/../y.png', '/etc/passwd.png', '', 'a b.png', 'x'.repeat(130) + '.png'];
    for (const name of bad) assert.equal(store.resolveImagePath('p_test_1', name), null, `应拒绝 ${name}`);
    assert.equal(store.resolveImagePath('p_test_1', '..'), null);
    const resolved = store.resolveImagePath('p_test_1', 'char_ok.png');
    assert.ok(resolved.startsWith(path.resolve(dir, 'p_test_1', 'images') + path.sep));

    const buf = Buffer.from('fake-png-bytes');
    await store.writeImage('p_test_1', 'char_ok.png', buf);
    assert.equal(await store.imageExists('p_test_1', 'char_ok.png'), true);
    assert.equal((await fsp.readFile(resolved)).toString(), 'fake-png-bytes');
    assert.equal(await store.imageExists('p_test_1', '../project.json'), false);
    await assert.rejects(() => store.writeImage('p_test_1', '../evil.png', buf), (e) => e.code === 'IMAGE_INVALID');
    await assert.rejects(() => store.getProject('p_missing'), (e) => e.code === 'PROJECT_NOT_FOUND' && e.status === 404);
    await assert.rejects(() => store.getProject('../etc'), (e) => e.code === 'PROJECT_NOT_FOUND');

    // 版本追加上限 200
    for (let i = 0; i < 203; i++) await store.appendVersion('p_test_1', 'c_1', { versionId: `v${i}`, content: 'x', action: 'generate' });
    const versions = await store.getVersions('p_test_1', 'c_1');
    assert.equal(versions.length, 200);
    assert.equal(versions[0].versionId, 'v3');
    assert.equal(versions.at(-1).versionId, 'v202');
    await assert.rejects(() => store.getVersion('p_test_1', 'c_1', 'v0'), (e) => e.code === 'VERSION_NOT_FOUND');

    assert.equal(emptyStoryBible('p').schemaVersion, 1);
    await store.deleteProject('p_test_1');
    await assert.rejects(() => store.getProject('p_test_1'), (e) => e.code === 'PROJECT_NOT_FOUND');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. 自动更新检查
// ---------------------------------------------------------------------------

test('UpdateChecker：版本比较与归一化', () => {
  assert.equal(normalizeVersion('v1.2.3'), '1.2.3');
  assert.equal(normalizeVersion(' 0.2.0 '), '0.2.0');
  assert.equal(normalizeVersion('v0.2.0-beta.1'), '0.2.0');
  assert.equal(normalizeVersion('not-a-version'), null);
  assert.equal(normalizeVersion(null), null);
  assert.equal(compareVersions('0.2.0', '0.1.0'), 1);
  assert.equal(compareVersions('0.1.0', '0.1.0'), 0);
  assert.equal(compareVersions('0.1.0', 'v0.10.0'), -1);
  assert.equal(compareVersions('1.0.0', '1.0.0-beta'), 0);
  assert.equal(compareVersions('1.0', '1.0.0'), 0);
});

test('UpdateChecker：有新版本/无新版本/404/离线/超时/500/坏JSON/禁用/缓存/force', async () => {
  const dir = await tempDir('update-');
  try {
    const filePath = path.join(dir, 'update-state.json');
    const settings = fakeSettings();
    const calls = [];
    let next = null;
    const fetchImpl = async (url, init) => {
      calls.push({ url, init });
      if (typeof next === 'function') return next(url, init);
      return next;
    };
    const okRes = (obj) => ({ status: 200, ok: true, async json() { return obj; } });
    const checker = new UpdateChecker({ settings, filePath, version: '0.1.0', fetchImpl, logger: silentLogger, timeoutMs: 40 });
    await checker.init();
    assert.equal((await checker.getCached()).status, 'never');
    assert.equal((await checker.getCached()).hasUpdate, false);

    // 有新版本
    next = okRes({ tag_name: 'v0.2.0', name: '0.2.0 雾港版', body: '## 新功能\n- 创作引擎', html_url: 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.2.0', published_at: '2026-12-20T00:00:00Z' });
    let r = await checker.check();
    assert.equal(r.status, 'ok');
    assert.equal(r.currentVersion, '0.1.0');
    assert.equal(r.latestVersion, '0.2.0');
    assert.equal(r.hasUpdate, true);
    assert.equal(r.releaseName, '0.2.0 雾港版');
    assert.ok(r.releaseNotes.includes('创作引擎'));
    assert.equal(r.releaseUrl, 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.2.0');
    assert.equal(r.publishedAt, '2026-12-20T00:00:00Z');
    assert.ok(r.checkedAt && !Number.isNaN(Date.parse(r.checkedAt)));
    assert.equal(r.error, undefined);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, DEFAULT_RELEASES_URL);
    assert.match(calls[0].init.headers['User-Agent'], /^DeepFin\/0\.1\.0/);
    assert.equal(calls[0].init.headers.Accept, 'application/vnd.github+json');
    assert.equal(UPDATE_CHECK_INTERVAL_MS, 24 * 60 * 60 * 1000);
    const saved = JSON.parse(await fsp.readFile(filePath, 'utf8'));
    assert.equal(saved.latestVersion, '0.2.0');

    // 24h 内非强制 → 直接返回缓存，不再联网
    r = await checker.check();
    assert.equal(calls.length, 1);
    assert.equal(r.hasUpdate, true);

    // force=1 → 强制刷新；同一版本 → hasUpdate:false
    next = okRes({ tag_name: 'v0.1.0', name: '0.1.0', body: '', html_url: 'https://x', published_at: '2026-12-01T00:00:00Z' });
    r = await checker.check({ force: true });
    assert.equal(calls.length, 2);
    assert.equal(r.status, 'ok');
    assert.equal(r.hasUpdate, false);
    assert.equal(r.latestVersion, '0.1.0');

    // 404 → no_release
    next = { status: 404, ok: false, async json() { return {}; } };
    r = await checker.check({ force: true });
    assert.equal(r.status, 'no_release');
    assert.equal(r.hasUpdate, false);
    assert.equal(r.latestVersion, null);
    assert.ok(r.error.includes('404'));

    // 网络异常 → offline
    next = () => { throw new TypeError('fetch failed'); };
    r = await checker.check({ force: true });
    assert.equal(r.status, 'offline');
    assert.equal(r.hasUpdate, false);

    // 超时 → offline
    next = (url, init) => new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
    });
    r = await checker.check({ force: true });
    assert.equal(r.status, 'offline');
    assert.ok(r.error.includes('超时'));

    // 500 → error
    next = { status: 500, ok: false, async json() { return {}; } };
    r = await checker.check({ force: true });
    assert.equal(r.status, 'error');
    assert.ok(r.error.includes('500'));

    // 坏 JSON → error
    next = { status: 200, ok: true, async json() { throw new SyntaxError('bad json'); } };
    r = await checker.check({ force: true });
    assert.equal(r.status, 'error');

    // 坏版本号 → error
    next = okRes({ tag_name: 'nightly', name: 'nightly' });
    r = await checker.check({ force: true });
    assert.equal(r.status, 'error');

    // 关闭开关：非强制不联网，返回 disabled
    settings._eff.autoUpdateCheck = false;
    const before = calls.length;
    r = await checker.check();
    assert.equal(r.status, 'disabled');
    assert.equal(r.hasUpdate, false);
    assert.equal(calls.length, before);
    // force=1 在关闭时仍强制刷新
    next = okRes({ tag_name: 'v0.3.0', name: '0.3.0' });
    r = await checker.check({ force: true });
    assert.equal(calls.length, before + 1);
    assert.equal(r.status, 'ok');
    assert.equal(r.hasUpdate, true);

    // 新实例读取缓存（持久化）
    settings._eff.autoUpdateCheck = true;
    const checker2 = new UpdateChecker({ settings, filePath, version: '0.1.0', fetchImpl, logger: silentLogger });
    await checker2.init();
    const cached = await checker2.getCached();
    assert.equal(cached.status, 'ok');
    assert.equal(cached.latestVersion, '0.3.0');
    checker.stop();
    checker2.stop();
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
