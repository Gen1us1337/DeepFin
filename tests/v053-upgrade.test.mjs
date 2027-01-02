import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask, waitUntil, sleep } from './helpers.mjs';
import { formatOutlineComplete, buildRecap, formatCurrentChapterPointer } from '../src/creation/context.js';
import { buildChapterMessages, buildEditMessages, buildConsistencyMessages, buildBibleFullUpdateMessages } from '../src/creation/prompts.js';
import {
  parseHandoffFields, splitChapterResponse, formatHandoffForPrompt, isValidHandoff, buildPrevChapterContext,
  HANDOFF_START, HANDOFF_END,
} from '../src/creation/handoff.js';
import { parseBibleFullUpdateText, BIBLE_FULL_START, BIBLE_FULL_END } from '../src/creation/bibleUpdateFormat.js';
import { ConsistencyQueue } from '../src/creation/consistencyQueue.js';

async function setup(wrap) {
  const creative = createCreativeMockHandler({ state: {} });
  const handler = wrap ? wrap(creative) : creative.handler;
  const mock = await startMockUpstream(handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  return { ...ctx, mock, state: creative.state, creative, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}
function baseProject(overrides = {}) {
  return { title: '雾港来信', inspiration: '雾港邮局的女职员等一封迟到三年的信', genre: '悬疑', tags: ['港口'], writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 800, ...overrides };
}
async function newProject(api, overrides = {}) {
  const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(seed.status, 201, JSON.stringify(seed.body));
  const r = await api('/api/v1/projects', { method: 'POST', body: baseProject(overrides) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.project;
}
async function makeOutline(api, pid, { confirm = true } = {}) {
  const g = await api('/api/v1/projects/' + pid + '/outline/generate', { method: 'POST', body: {} });
  assert.equal(g.status, 202, JSON.stringify(g.body));
  const task = await waitForTask(api, g.body.data.taskId);
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  let r = await api('/api/v1/projects/' + pid + '/outline');
  let outline = r.body.data.outline;
  if (confirm) { r = await api('/api/v1/projects/' + pid + '/outline/confirm', { method: 'POST', body: {} }); outline = r.body.data.outline; }
  return { outline, cids: outline.volumes.flatMap((v) => v.chapters.map((c) => c.id)) };
}

function fakeOutline230() {
  const volumes = [];
  let idx = 0;
  for (let v = 0; v < 12; v++) {
    const chapters = [];
    const count = v < 11 ? 19 : 21; // 230 章
    for (let i = 0; i < count; i++) {
      chapters.push({ id: 'c_' + idx + '_MARK', index: idx, title: 'TITLE' + idx + '_MARK', goal: 'GOAL' + idx + '_MARK_' + '目'.repeat(60), keyEvent: 'KEY' + idx + '_MARK_' + '事'.repeat(80), endHook: 'HOOK' + idx + '_MARK', targetWords: 2500 + (idx % 7) });
      idx++;
    }
    volumes.push({ id: 'v_' + v + '_VOLMARK', title: 'VOLTITLE' + v + '_MARK', chapters });
  }
  return { storyCore: { logline: 'LOGLINE_MARK', theme: 'THEME_MARK', hook: 'HOOKTOP_MARK', extra: 'EXTRA_CORE_MARK' }, mainPlot: { inciting: 'INC_MARK', turn1: 'TURN1_MARK', midpoint: 'MID_MARK', turn2: 'TURN2_MARK', climax: 'CLIMAX_MARK', ending: 'END_MARK' }, foreshadowing: [{ content: 'FS_CONTENT_MARK', setup: '第 1 章', reveal: '第 220 章', status: 'planned' }], volumes, chapterCount: 230, confirmedAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' };
}

test('v0.5.3 单元：完整大纲无损（230 章全部字段）+ 前缀稳定 + 简单章节指针/recap 从简', () => {
  const outline = fakeOutline230();
  const full = formatOutlineComplete(outline);
  assert.ok(full.length > 30000, '完整大纲应有 3 万字符以上：' + full.length);
  for (let i = 0; i < 230; i++) {
    assert.ok(full.includes('TITLE' + i + '_MARK'), '缺章节标题 ' + i);
    assert.ok(full.includes('GOAL' + i + '_MARK'), '缺章节目标 ' + i);
    assert.ok(full.includes('KEY' + i + '_MARK'), '缺关键事件 ' + i);
    assert.ok(full.includes('HOOK' + i + '_MARK'), '缺结尾钩子 ' + i);
    assert.ok(full.includes('c_' + i + '_MARK'), '缺章节 id ' + i);
  }
  for (let v = 0; v < 12; v++) { assert.ok(full.includes('VOLTITLE' + v + '_MARK')); assert.ok(full.includes('v_' + v + '_VOLMARK')); }
  assert.ok(full.includes('LOGLINE_MARK') && full.includes('THEME_MARK') && full.includes('HOOKTOP_MARK') && full.includes('EXTRA_CORE_MARK'));
  assert.ok(full.includes('INC_MARK') && full.includes('CLIMAX_MARK') && full.includes('FS_CONTENT_MARK'));
  assert.ok(!full.includes('confirmedAt') && !full.includes('updatedAt'), '稳定前缀不应含易变时间戳字段');
  // 构建 messages：完整大纲原文进入 write/edit prompt，不被 oneLine 截断
  const chapter3 = { index: 2, title: 'TITLE2_MARK', goal: 'GOAL2_MARK', keyEvent: 'KEY2_MARK', endHook: 'HOOK2_MARK', targetWords: 2500 };
  const chapter4 = { index: 3, title: 'TITLE3_MARK', goal: 'GOAL3_MARK', keyEvent: 'KEY3_MARK', endHook: 'HOOK3_MARK', targetWords: 2500 };
  const common = { modeLabel: '原创参照', tasteProfile: 'TASTE_STABLE', storyBible: 'BIBLE_STABLE', characterVoiceCards: 'VOICE_STABLE', fullOutline: full, targetWords: 2000, sourceRefs: 'SOURCE_DYN', worldRules: 'WORLD_DYN' };
  const m3 = buildChapterMessages({ ...common, chapterBrief: '第 3 章 BRIEF3', currentChapterPointer: formatCurrentChapterPointer(chapter3, 2000), prevChapterContext: 'PREV3_CONTEXT', recap: 'RECAP3', retrievedExamples: 'EX3', onstageCharacters: 'CHAR3', relevantForeshadowing: 'FORE3', userRequest: 'REQ3' });
  const m4 = buildChapterMessages({ ...common, chapterBrief: '第 4 章 BRIEF4', currentChapterPointer: formatCurrentChapterPointer(chapter4, 2000), prevChapterContext: 'PREV4_CONTEXT', recap: 'RECAP4', retrievedExamples: 'EX4', onstageCharacters: 'CHAR4', relevantForeshadowing: 'FORE4', userRequest: 'REQ4' });
  const u3 = m3[1].content; const u4 = m4[1].content;
  assert.ok(u3.includes(full), '完整大纲应原样进入 user prompt');
  assert.ok(u3.includes('TITLE229_MARK') && u3.includes('HOOK229_MARK'));
  const boundary = '—— 以下为易变内容';
  const p3 = u3.slice(0, u3.indexOf(boundary)); const p4 = u4.slice(0, u4.indexOf(boundary));
  assert.ok(p3.length > 30000);
  assert.equal(p3, p4, '相邻两章在动态区之前的固定前缀应逐字相同');
  assert.ok(p3.includes('TASTE_STABLE') && p3.includes('BIBLE_STABLE') && p3.includes('VOICE_STABLE'));
  assert.ok(u3.indexOf('【全书大纲') < u3.indexOf('BIBLE_STABLE') && u3.indexOf('BIBLE_STABLE') < u3.indexOf('TASTE_STABLE'));
  assert.ok(u3.indexOf('TASTE_STABLE') < u3.indexOf(boundary) && u3.indexOf(boundary) < u3.indexOf('RECAP3'));
  assert.ok(u3.indexOf('RECAP3') < u3.indexOf('PREV3_CONTEXT') && u3.indexOf('PREV3_CONTEXT') < u3.indexOf('当前章：第 3 章'));
  assert.ok(u3.indexOf('当前章：第 3 章') < u3.indexOf('REQ3') && u3.slice(u3.indexOf('REQ3')).includes('请写本章正文'));
  assert.ok(u3.includes('只写当前这一章，不要跳写后面的章节或提前剧透') && u3.includes('不得自行改名、改数字'));
  // 编辑 prompt 同样含完整大纲，且稳定前缀相同
  const e3 = buildEditMessages({ operationKey: 'continue', userRequest: 'REQ3', targetText: 'TARGET3', storyBible: 'BIBLE_STABLE', recap: 'RECAP3', tasteProfile: 'TASTE_STABLE', lengthHint: '保持', characterVoiceCards: 'VOICE_STABLE', fullOutline: full, prevChapterContext: 'PREV3_CONTEXT', currentChapterPointer: formatCurrentChapterPointer(chapter3, 2000), sourceRefs: 'SOURCE_DYN' });
  const e4 = buildEditMessages({ operationKey: 'continue', userRequest: 'REQ4', targetText: 'TARGET4', storyBible: 'BIBLE_STABLE', recap: 'RECAP4', tasteProfile: 'TASTE_STABLE', lengthHint: '保持', characterVoiceCards: 'VOICE_STABLE', fullOutline: full, prevChapterContext: 'PREV4_CONTEXT', currentChapterPointer: formatCurrentChapterPointer(chapter4, 2000), sourceRefs: 'SOURCE_DYN' });
  assert.ok(e3[1].content.includes(full) && e3[1].content.includes('TITLE229_MARK'));
  assert.equal(e3[1].content.slice(0, e3[1].content.indexOf(boundary)), e4[1].content.slice(0, e4[1].content.indexOf(boundary)));
  // recap 从简（omitPreviousText）
  const chapters = [{ index: 0, title: 'A', content: '上一章正文结尾_UNIQUE' }, { index: 1, title: 'B', content: '' }];
  const recapFull = buildRecap({ chapters, summary: { bookSummary: 'BOOK_SUM', chapterSummaries: [{ index: 0, title: 'A', summary: 'SUM1', endingState: 'END1' }] }, currentIndex: 1 });
  const recapShort = buildRecap({ chapters, summary: { bookSummary: 'BOOK_SUM', chapterSummaries: [{ index: 0, title: 'A', summary: 'SUM1', endingState: 'END1' }] }, currentIndex: 1, omitPreviousText: true });
  assert.ok(recapFull.includes('上一章正文结尾_UNIQUE'));
  assert.ok(!recapShort.includes('上一章正文结尾_UNIQUE') && recapShort.includes('SUM1'));
  // consistency prompt 不用完整大纲
  const con = buildConsistencyMessages({ chapterText: 'CUR_TEXT', chapterBrief: 'CUR_BRIEF', prevChapterBrief: 'PREV_BRIEF', nextChapterBrief: 'NEXT_BRIEF', storyBible: 'BIBLE', recap: 'RECAP', tasteProfile: 'TASTE' });
  assert.ok(con[1].content.includes('PREV_BRIEF') && con[1].content.includes('NEXT_BRIEF') && con[1].content.includes('CUR_TEXT'));
  assert.ok(!con[1].content.includes('【全书大纲'));
});

test('v0.5.3 单元：交接卡固定格式解析/切分/回退；上一章上下文 full 不截断与 handoff 回退', () => {
  const card = [HANDOFF_START, '[章末时间地点] 傍晚｜雾港邮局柜台', '[人物状态]', '林晚|柜台后|左腕擦伤|半枚船票×1、钥匙×1', '周叙白|门外|疲惫|另外半枚船票×1', '[欠账承诺]', '周叙白承诺三天内送信', '[未结悬念]', '旧钟为何停在七点一刻', '[下一章承接点] 门外脚步声靠近，林晚抬头', '[注意事项] 称呼周为「周先生」；船票共 2 枚', HANDOFF_END].join('\n');
  const parsed = parseHandoffFields(card);
  assert.equal(parsed.ok, true, JSON.stringify(parsed.warnings));
  assert.equal(parsed.fields.timePlace, '傍晚｜雾港邮局柜台');
  assert.equal(parsed.fields.characters.length, 2);
  assert.deepEqual(parsed.fields.characters[0], { name: '林晚', location: '柜台后', state: '左腕擦伤', items: '半枚船票×1、钥匙×1' });
  assert.equal(parsed.fields.debts[0], '周叙白承诺三天内送信');
  assert.ok(parsed.fields.nextStart.includes('脚步声'));
  // 坏行/未知段/非法列数忽略 + warnings，不破坏其它行
  const bad = [HANDOFF_START, '[章末时间地点] 黄昏', '[人物状态]', '坏行只有两列|xx', '林晚|柜台后|正常|旧钟×1', '[未知段]', '任意内容', '[下一章承接点] 承接', '[注意事项] 无', HANDOFF_END].join('\n');
  const pb = parseHandoffFields(bad);
  assert.equal(pb.ok, true);
  assert.equal(pb.fields.characters.length, 1);
  assert.ok(pb.warnings.some((w) => w.includes('4 列')) && pb.warnings.some((w) => w.includes('未知段')));
  // 切分：用最后一个独立标记；正文不含标记与卡
  const bodyText = '第一段正文。\n第二段正文。';
  const split = splitChapterResponse(bodyText + '\n' + card);
  assert.equal(split.body, bodyText);
  assert.ok(split.handoff && isValidHandoff({ ...split.handoff, versionId: 'v1' }, 'v1'));
  assert.ok(!split.warning);
  const noCard = splitChapterResponse(bodyText);
  assert.equal(noCard.body, bodyText); assert.equal(noCard.handoff, null); assert.ok(noCard.warning.includes('未输出'));
  const badCard = splitChapterResponse(bodyText + '\n' + HANDOFF_START + '\n[章末时间地点] 只有一段\n' + HANDOFF_END);
  assert.equal(badCard.body, bodyText); assert.equal(badCard.handoff, null); assert.ok(badCard.warning.includes('格式无效'));
  // full：最近有正文的上一章全文（>2400 字也不截断），第一章无
  const longText = '长'.repeat(5200) + 'TAIL_MARK';
  const chapters = [
    { id: 'c0', index: 0, title: '第一章', content: longText, currentVersionId: 'v0', handoff: null },
    { id: 'c1', index: 1, title: '第二章', content: '', currentVersionId: null, handoff: null },
    { id: 'c2', index: 2, title: '第三章', content: '', currentVersionId: null, handoff: null },
  ];
  const pv = buildPrevChapterContext({ chapters, currentIndex: 2, mode: 'full' });
  assert.equal(pv.used, 'full'); assert.ok(pv.text.includes(longText), '上一章全文不能截断');
  assert.ok(pv.text.includes('第 1 章《第一章》'));
  const first = buildPrevChapterContext({ chapters, currentIndex: 0, mode: 'full' });
  assert.equal(first.used, 'none');
  // handoff 有效：用卡文本；缺失/版本不符/stale/坏格式 → 回退全文 + warning
  const handoffStored = { ...parsed.fields, versionId: 'v0', valid: true, createdAt: '2027-01-01T00:00:00Z', stale: false };
  chapters[0].handoff = handoffStored;
  const hv = buildPrevChapterContext({ chapters, currentIndex: 2, mode: 'handoff' });
  assert.equal(hv.used, 'handoff'); assert.ok(hv.text.includes('【上一章续写交接卡')); assert.ok(hv.text.includes('林晚|柜台后|左腕擦伤|半枚船票×1、钥匙×1'));
  assert.ok(!hv.fallback && !hv.warning);
  assert.ok(formatHandoffForPrompt(handoffStored).includes('[下一章承接点]'));
  assert.equal(isValidHandoff(handoffStored, 'v_other'), false);
  assert.equal(isValidHandoff({ ...handoffStored, stale: true }, 'v0'), false);
  chapters[0].handoff = null;
  const hf = buildPrevChapterContext({ chapters, currentIndex: 2, mode: 'handoff' });
  assert.equal(hf.used, 'full'); assert.equal(hf.fallback, true); assert.ok(hf.warning.includes('缺少交接卡')); assert.ok(hf.text.includes(longText));
  chapters[0].handoff = { ...handoffStored, versionId: 'old' };
  const hf2 = buildPrevChapterContext({ chapters, currentIndex: 2, mode: 'handoff' });
  assert.equal(hf2.used, 'full'); assert.ok(hf2.warning.includes('版本不匹配'));
});

test('v0.5.3 单元：圣经全量更新固定文本解析器（正常/坏行/缺段/缺章/超长/JSON拒绝）', () => {
  const text = [BIBLE_FULL_START, '[章节摘要]', '1|第一章摘要内容|林晚在邮局。', '2|第二章摘要内容|周叙白进门。', '[人物更新]', '林晚|开始追查|第 1 章、第 2 章|推动线索|克制念旧|周叙白：旧识；老邮差：前辈', '[人物更新]', '不存在的人|状态|x|y|z|无', '[新人物]', '老邮差|核心配角|退休邮差|守着旧钟|第 1 章|提供线索|知道旧钟秘密|花白胡茬、旧制服|林晚：前辈', '[时间线]', '傍晚|旧钟走动|1', '坏时间线|x', '[伏笔]', '旧钟指针|第 1 章|第 3 章|planned', '非法状态伏笔|第 1 章||bogus', '[世界观]', '雾港邮局|海边的旧邮局', '[全书摘要]', '林晚等待迟到的信，周叙白归来。', '[自造段]', '应被忽略', BIBLE_FULL_END].join('\n');
  const r = parseBibleFullUpdateText(text, { chapterNumbers: [1, 2], existingNames: ['林晚', '周叙白'] });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(r.data.chapters.length, 2);
  assert.equal(r.data.chapters[0].summary, '第一章摘要内容'); assert.equal(r.data.chapters[0].endingState, '林晚在邮局。');
  assert.equal(r.data.update.characters.length, 2, '不存在的[人物更新]应忽略，新人物保留');
  const lin = r.data.update.characters.find((c) => c.name === '林晚');
  assert.deepEqual(lin.appearIn, ['第 1 章', '第 2 章']); assert.equal(lin.relations.length, 2);
  assert.ok(r.data.update.characters.some((c) => c.name === '老邮差' && c.role === '核心配角'));
  assert.equal(r.data.update.timeline.length, 1); assert.equal(r.data.update.foreshadowing.length, 1); assert.equal(r.data.update.worldEntries.length, 1);
  assert.ok(r.warnings.some((w) => w.includes('不在现有故事圣经')) && r.warnings.some((w) => w.includes('未知段')) && r.warnings.some((w) => w.includes('状态非法')));
  assert.equal(r.data.bookSummary, '林晚等待迟到的信，周叙白归来。');
  // 缺章节摘要 → 失败
  const miss = parseBibleFullUpdateText([BIBLE_FULL_START, '[章节摘要]', '1|有|有', BIBLE_FULL_END].join('\n'), { chapterNumbers: [1, 2], existingNames: [] });
  assert.equal(miss.ok, false); assert.ok(miss.errors.some((e) => e.includes('第 2 章')));
  // 缺起始标记（JSON/散文）→ 失败
  const json = parseBibleFullUpdateText('{"chapterSummary":"坏"}', { chapterNumbers: [1] });
  assert.equal(json.ok, false); assert.ok(json.errors.some((e) => e.includes('起始标记')));
  // 空段落可接受、超长值截断、缺[全书摘要]可接受
  const minimal = parseBibleFullUpdateText([BIBLE_FULL_START, '[章节摘要]', '1|' + '摘'.repeat(500) + '|' + '尾'.repeat(300), '[人物更新]', '[时间线]', '[伏笔]', '[世界观]', BIBLE_FULL_END].join('\n'), { chapterNumbers: [1], existingNames: [] });
  assert.equal(minimal.ok, true);
  assert.equal(minimal.data.chapters[0].summary.length, 400);
  assert.equal(minimal.data.chapters[0].endingState.length, 240);
  assert.equal(minimal.data.bookSummary, '');
  // buildBibleFullUpdateMessages 含完整大纲与全量正文
  const outline = fakeOutline230();
  const full = formatOutlineComplete(outline);
  const msgs = buildBibleFullUpdateMessages({ projectTitle: '书', outlineText: full, storyBible: 'BIBLE_OLD', existingSummary: 'SUM_OLD', chapters: [{ index: 0, title: 'A', content: '全文A_MARK' }, { index: 1, title: 'B', content: '全文B_MARK' }] });
  assert.ok(msgs[0].content.includes(BIBLE_FULL_START) && msgs[0].content.includes('[章节摘要]'));
  assert.ok(msgs[1].content.includes('TITLE229_MARK') && msgs[1].content.includes('HOOK229_MARK'));
  assert.ok(msgs[1].content.includes('全文A_MARK') && msgs[1].content.includes('全文B_MARK'));
});

test('v0.5.3 API：设置默认值与切换；交接卡生成-切分-绑定版本；手动编辑/重写/回滚后失效', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await newProject(api, { pacing: 'collab' });
    const pid = project.id;
    const { cids } = await makeOutline(api, pid, { confirm: true });
    let r = await api('/api/v1/settings');
    assert.equal(r.body.data.settings.creation.prevChapterContext, 'full');
    assert.equal(r.body.data.settings.creation.autoConsistency, true);
    assert.equal(r.body.data.settings.creation.autoStoryBible, false);
    // 生成第 1 章：正文不含标记/卡；卡绑定新版本；prompt 无上一章
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0] + '/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let ch1 = r.body.data.chapter;
    assert.ok(!ch1.content.includes(HANDOFF_START) && !ch1.content.includes(HANDOFF_END), '正文不得含交接卡标记');
    assert.ok(ch1.handoff && ch1.handoff.valid === true && ch1.handoff.versionId === ch1.currentVersionId, '交接卡应绑定当前版本');
    assert.equal(ch1.handoff.timePlace.includes('雾港邮局'), true);
    assert.ok(ch1.handoff.characters.some((c) => c.name === '林晚'));
    const prompt1 = state.lastChapterPrompts.at(-1).user;
    assert.ok(!prompt1.includes('【上一章全文') && !prompt1.includes('【上一章续写交接卡'), '第一章不应有上一章上下文');
    // 生成第 2 章：默认 full → prompt 含【上一章全文】+ 第 1 章全文（含末尾标记），不含最近原文锚点
    const tailOfCh1 = ch1.content.trim().slice(-24);
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[1] + '/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let prompt2 = state.lastChapterPrompts.at(-1).user;
    assert.ok(prompt2.includes('【上一章全文') && prompt2.includes(tailOfCh1), 'full 模式应带上一章全文');
    assert.ok(!prompt2.includes('【最近原文锚点（只学节奏'), '使用上一章全文时应去掉 recentAnchor');
    // 切 handoff：第 3 章 prompt 含上一章交接卡（来自第 2 章新卡）
    r = await api('/api/v1/settings', { method: 'PUT', body: { creation: { prevChapterContext: 'handoff' } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.settings.creation.prevChapterContext, 'handoff');
    r = await api('/api/v1/settings', { method: 'PUT', body: { creation: { prevChapterContext: 'bogus' } } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[2] + '/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const prompt3 = state.lastChapterPrompts.at(-1).user;
    assert.ok(prompt3.includes('【上一章续写交接卡') && prompt3.includes('[下一章承接点]') && prompt3.includes('半枚船票'), 'handoff 模式应带上一章交接卡');
    assert.ok(!prompt3.includes('【上一章全文'), 'handoff 模式下不应再带全文');
    assert.ok(!prompt3.includes('【最近原文锚点（只学节奏'), 'handoff 模式不放 recentAnchor');
    const cut = '—— 以下为易变内容';
    assert.equal(prompt2.slice(0, prompt2.indexOf(cut)), prompt3.slice(0, prompt3.indexOf(cut)), '相邻章节在动态区之前的固定前缀应逐字相同（实际 prompt）');
    // 手动编辑第 2 章正文 → 旧卡立即作废；其后第 3 章 handoff 模式回退全文并给 warning
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[1], { method: 'PUT', body: { content: (await api('/api/v1/projects/' + pid + '/chapters/' + cids[1])).body.data.chapter.content + '\n\n手动改动的结尾_MANUAL_EDIT_MARK' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.chapter.handoff, null, '手动编辑正文后旧交接卡必须作废');
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[2] + '/generate', { method: 'POST', body: { action: 'rewrite', instructions: '重写这一章' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const prompt3b = (state.lastEditPrompts.at(-1) || state.lastChapterPrompts.at(-1)).user;
    assert.ok(prompt3b.includes('【上一章全文') && prompt3b.includes('手动改动的结尾_MANUAL_EDIT_MARK'), '无效交接卡应回退为上一章全文');
    assert.ok(r.body.data.warnings.some((w) => w.includes('交接卡') && w.includes('回退')), JSON.stringify(r.body.data.warnings));
    // 重写后的第 3 章产生新卡绑定新版本
    const rewritten = r.body.data.chapter;
    assert.ok(rewritten.handoff && rewritten.handoff.versionId === rewritten.currentVersionId);
    // 手动编辑第 1 章（另一章）不影响第 3 章新卡；回滚第 3 章到上一版本 → 卡必须清空
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[2] + '/versions');
    const versions = r.body.data.items;
    assert.ok(versions.length >= 2, '第 3 章应有生成 + 重写至少 2 个版本');
    const prevVersion = versions[versions.length - 2];
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[2] + '/versions/' + prevVersion.versionId + '/restore', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.chapter.handoff, null, '回滚版本后旧交接卡必须失效');
    // auto 模式回到 full 避免影响后续
    await api('/api/v1/settings', { method: 'PUT', body: { creation: { prevChapterContext: 'full' } } });
  } finally { await env.closeAll(); }
});

test('v0.5.3 API：后台自检不阻塞下一章（慢自检）；队列完成写回；旧版本结果丢弃；自检 prompt 不含完整大纲', async () => {
  const seenConsistency = [];
  const env = await setup((creative) => async (rec, ctx) => {
    const sys = rec.path === '/v1/chat/completions' ? (rec.body?.messages?.[0]?.content || '') : '';
    if (sys.includes('你是一位小说审校')) {
      seenConsistency.push(rec.body?.messages?.find((m) => m.role === 'user')?.content || '');
      await sleep(350);
    }
    return creative.handler(rec, ctx);
  });
  const { api, state } = env;
  try {
    const project = await newProject(api, { pacing: 'auto' });
    const pid = project.id;
    const { cids, outline } = await makeOutline(api, pid);
    const t0 = Date.now();
    let r = await api('/api/v1/projects/' + pid + '/auto-write', { method: 'POST', body: {} });
    const task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const elapsed = Date.now() - t0;
    assert.equal(task.result.writtenChapterIds.length, 3);
    // 3 章生成远小于 3×350ms 串行自检；任务完成时后台自检仍在进行/排队
    assert.ok(elapsed < 1000, '自检不应阻塞自动连写：elapsed=' + elapsed);
    r = await api('/api/v1/projects/' + pid + '/consistency-queue');
    assert.equal(r.status, 200);
    const st = r.body.data;
    assert.ok(st.running || (st.pending && st.pending.length), '自动连写结束时后台自检应仍在跑/排队：' + JSON.stringify(st));
    await waitUntil(async () => { const q = await api('/api/v1/projects/' + pid + '/consistency-queue'); const d = q.body.data; return !d.running && (!d.pending || d.pending.length === 0) && state.consistencyCalls >= 3; }, { timeoutMs: 8000, label: '后台自检完成' });
    assert.equal(state.consistencyCalls, 3);
    assert.equal(state.bibleUpdateCalls, 0);
    r = await api('/api/v1/projects/' + pid + '/chapters');
    assert.ok(r.body.data.items.every((c) => c.consistencyOk === true));
    assert.ok(r.body.data.items.every((c) => c.consistencyVersionId === c.currentVersionId), '自检结果应绑定 versionId');
    // 自检 prompt：仅本章全文 + 本章大纲 + 前后各一章要点；不含完整大纲/远章正文
    assert.equal(seenConsistency.length, 3);
    const u = seenConsistency[0];
    assert.ok(u.includes('前后章大纲要点') && u.includes('上一章：') && u.includes('下一章：'));
    assert.ok(!u.includes('【全书大纲'), '自检不应使用完整大纲');
    assert.ok(u.includes('待检正文：') && u.includes('雾从港口漫上来'));
    // 旧版本结果丢弃：慢自检查开始后手动保存新版本 → 结果 stale 不覆盖
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0] + '/generate', { method: 'POST', body: { action: 'polish', instructions: '润色一下' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const checkPromise = api('/api/v1/projects/' + pid + '/chapters/' + cids[0] + '/check', { method: 'POST', body: {} });
    await sleep(80);
    const cur = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0]);
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0], { method: 'PUT', body: { content: cur.body.data.chapter.content + '\n\n并发保存_STALE_MARK' } });
    assert.equal(r.status, 200);
    const checkRes = await checkPromise;
    assert.equal(checkRes.status, 200, JSON.stringify(checkRes.body));
    assert.equal(checkRes.body.data.stale, true, '版本已变化时自检结果应标 stale');
    assert.equal(checkRes.body.data.applied, false);
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0]);
    assert.equal(r.body.data.chapter.consistency, null, '旧版本自检结果不得覆盖新版本状态');
    // 队列服务单元：同项目串行、同章去重
    const calls = [];
    const q = new ConsistencyQueue({ consistencyService: { checkChapter: async (pid2, cid) => { calls.push(cid); await sleep(15); return { ok: true, applied: true, stale: false }; } }, logger: { warn() {} } });
    assert.equal(q.enqueue('p', 'c1').queued, true);
    assert.equal(q.enqueue('p', 'c1').queued, false);
    assert.equal(q.enqueue('p', 'c2').queued, true);
    const end = await q.waitForIdle('p');
    assert.deepEqual(calls, ['c1', 'c2']);
    assert.equal(end.running, null); assert.equal(end.pending.length, 0);
  } finally { await env.closeAll(); }
});

test('v0.5.3 API：手动全量「更新故事圣经与摘要」任务——全量输入/固定格式落盘/去重/坏格式不落盘', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await newProject(api, { pacing: 'collab', plannedChapters: 2 });
    const pid = project.id;
    const { cids, outline } = await makeOutline(api, pid);
    let r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[0] + '/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await api('/api/v1/projects/' + pid + '/chapters/' + cids[1] + '/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ch1Content = (await api('/api/v1/projects/' + pid + '/chapters/' + cids[0])).body.data.chapter.content;
    const ch2Content = (await api('/api/v1/projects/' + pid + '/chapters/' + cids[1])).body.data.chapter.content;
    r = await api('/api/v1/projects/' + pid + '/story-bible/full-update', { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.ok(r.body.data.taskId.startsWith('t_'));
    let task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 15000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(task.type, 'bible_full_update');
    assert.equal(state.bibleFullCalls, 1);
    // 全量输入：完整大纲 + 所有已写章节正文全文 + 现有圣经/摘要
    const pu = state.lastBibleFullPrompt.user;
    assert.ok(pu.includes('【全书大纲（完整、无损'));
    for (const v of outline.volumes) for (const c of v.chapters) assert.ok(pu.includes(c.title), '完整大纲应含章节标题 ' + c.title);
    assert.ok(pu.includes('【已写章节正文全文') && pu.includes(ch1Content.trim()) && pu.includes(ch2Content.trim()), '应含所有已写章节正文全文');
    assert.ok(pu.includes('【现有故事圣经') && pu.includes('【现有摘要'));
    // 落盘：摘要覆盖 2 章；圣经字段写入；history 记录 full_update
    r = await api('/api/v1/projects/' + pid + '/summary');
    let summary = r.body.data.summary;
    assert.equal(summary.chapterSummaries.length, 2);
    assert.ok(summary.chapterSummaries[0].summary.includes('第 1 章') && summary.chapterSummaries[0].endingState.includes('章末'));
    assert.ok(summary.chapterSummaries[1].summary.includes('第 2 章'));
    assert.ok(summary.bookSummary.includes('雾港邮局'));
    r = await api('/api/v1/projects/' + pid + '/story-bible');
    let bible = r.body.data.storyBible;
    assert.ok(bible.characters.some((c) => c.name === '老邮差'), '新人物应写入');
    assert.equal(bible.characters.find((c) => c.name === '林晚').currentState.includes('半枚船票'), true);
    assert.ok(bible.world.entries.some((e) => e.title === '雾港邮局'));
    assert.ok(bible.timeline.some((t) => t.event === '旧钟重新走动，周叙白回到邮局'));
    assert.ok(bible.foreshadowing.some((f) => String(f.content).includes('停摆在七点一刻')));
    assert.ok(bible.history.some((h) => h.source === 'full_update'));
    const timelineBefore = bible.timeline.length; const worldBefore = bible.world.entries.length; const charsBefore = bible.characters.length; const fsBefore = bible.foreshadowing.length;
    // 重复点击：重新全量覆盖摘要 + 圣经去重（时间线/世界观/伏笔/人物不堆积）
    r = await api('/api/v1/projects/' + pid + '/story-bible/full-update', { method: 'POST', body: {} });
    task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 15000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    r = await api('/api/v1/projects/' + pid + '/story-bible');
    bible = r.body.data.storyBible;
    assert.equal(bible.timeline.length, timelineBefore); assert.equal(bible.world.entries.length, worldBefore);
    assert.equal(bible.characters.length, charsBefore); assert.equal(bible.foreshadowing.length, fsBefore);
    r = await api('/api/v1/projects/' + pid + '/summary');
    assert.equal(r.body.data.summary.chapterSummaries.length, 2);
    // 坏格式：任务失败、不落盘、旧数据不变
    const summaryBefore = JSON.stringify(r.body.data.summary);
    const bibleBefore = JSON.stringify(bible);
    state.bibleFullBadFormat = true;
    r = await api('/api/v1/projects/' + pid + '/story-bible/full-update', { method: 'POST', body: {} });
    assert.equal(r.status, 202);
    task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 15000 });
    assert.equal(task.status, 'failed');
    assert.ok(String(task.error?.message || '').includes('格式不合规'));
    r = await api('/api/v1/projects/' + pid + '/summary');
    assert.equal(JSON.stringify(r.body.data.summary), summaryBefore);
    r = await api('/api/v1/projects/' + pid + '/story-bible');
    assert.equal(JSON.stringify(r.body.data.storyBible), bibleBefore);
    // 与自动连写任务互斥：自动连写进行中发起 → 409（用短延迟慢写手检查）
  } finally { await env.closeAll(); }
});