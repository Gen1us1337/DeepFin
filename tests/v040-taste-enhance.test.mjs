import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, startTestApp, waitForTask, sleep, makeTempDir,
} from './helpers.mjs';
import { buildRatingSupplement, syncRatingSupplement, normalizeUserRating, normalizeUserNote, starText } from '../src/taste/supplement.js';
import { chapterProgress } from '../src/taste/analyzer.js';
import { buildGlobalMessages, formatCalibrationFeedback, buildChapterAnalysisMessages } from '../src/taste/prompts.js';
import { applyChapterAnalysisEdit } from '../src/taste/chapterEditor.js';
import { ProfileVersionStore } from '../src/taste/profileVersions.js';
import { getQuestionnaire, validateQuestionnaireAnswers, summarizeQuestionnaireAnswers, validateQuestionnaireDefinition } from '../src/taste/questionnaireQuestions.js';

const importTxt = async (api, text, filename = '雾港来信.txt') => {
  const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(filename), {
    method: 'POST', body: Buffer.from(text, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
};

async function addAnalyzedBook(app, { title, rating = null, note = '', overall, plotTypes = [], avoids = [], styleScores = [], analyzedAt }) {
  const bookStore = app.services.bookStore;
  const meta = await bookStore.create({
    title, author: '作者', format: 'txt', formatName: 'TXT 文本', extension: 'txt', originalFilename: `${title}.txt`,
    buffer: Buffer.from('第一章\n这是正文内容，用来占位。'.repeat(6), 'utf8'),
    chapters: [{ title: '第一章', content: '这是正文内容，用来占位。'.repeat(8) }],
  });
  const profile = {
    schemaVersion: 1, mode: 'chapter', bookId: meta.id, bookTitle: title, author: '作者', analyzedAt, model: 'mock-model',
    overall, style: [{ dimension: '句法', conclusion: '短句多，收束干净。', frequency: 1, quotes: [] }], structure: [], content: [],
    avoids: avoids.map((type) => ({ type, conclusion: '雷点说明', strength: '强', quotes: [] })),
    plot_type_profiles: plotTypes.map((type) => ({ type, how_it_is_written: '这类情节的写法', quotes: [] })),
    styleScores: styleScores.map((s) => ({ dimension: s.dimension, score: s.score, weight: s.weight ?? 1, evidence: '依据', quotes: [] })),
    povStyles: [], stats: { mode: 'chapter', basedOnChapters: 1, totalChapters: 1 }, degraded: { map: false, reduce: false }, warnings: [],
  };
  await bookStore.saveProfile(meta.id, profile);
  await bookStore.updateMeta(meta.id, { userRating: rating, userNote: note, analysis: { lastAnalyzedAt: analyzedAt, overall, mode: 'chapter', lastMode: 'chapter' } });
  return meta.id;
}

// ---------------------------------------------------------------------------
// 单元：评分/说明补充块同步 + 参数校验
// ---------------------------------------------------------------------------
test('v0.4.0 C：评分/说明系统块生成与同步——保留用户手写、只替换系统块、清空移除、找不到旧块则追加', () => {
  assert.equal(starText(4), '★★★★☆（4/5）');
  assert.equal(starText(null), '未评分');
  assert.match(buildRatingSupplement(4, '喜欢它的克制'), /我的评分：★★★★☆（4\/5）[\s\S]*我的说明：喜欢它的克制/);
  assert.equal(buildRatingSupplement(null, ''), '');
  assert.equal(normalizeUserRating('4'), 4);
  assert.equal(normalizeUserRating(''), null);
  assert.throws(() => normalizeUserRating(0), /1–5/);
  assert.throws(() => normalizeUserRating(6), /1–5/);
  assert.throws(() => normalizeUserNote('字'.repeat(1001)), /1000/);

  // 空 → 追加；修改说明 → 只替换系统块，手写内容保留
  let s = syncRatingSupplement({ supplement: '', prevAuto: '', rating: 4, note: '喜欢克制' });
  assert.equal(s.supplement, buildRatingSupplement(4, '喜欢克制'));
  s = syncRatingSupplement({ supplement: `我的手写补充：多看对白。\n\n${s.supplement}`, prevAuto: s.autoSupplementText, rating: 4, note: '改成喜欢悬疑' });
  assert.ok(s.supplement.startsWith('我的手写补充：多看对白。'));
  assert.ok(s.supplement.includes('我的说明：改成喜欢悬疑'));
  assert.ok(!s.supplement.includes('喜欢克制'));
  assert.equal((s.supplement.match(/【我的评分与说明/g) || []).length, 1);

  // 用户改过系统块（旧块找不到）→ 不覆盖，追加新块
  s = syncRatingSupplement({ supplement: '用户改写了原来的系统块文字', prevAuto: buildRatingSupplement(4, '旧说明'), rating: 5, note: '新说明' });
  assert.ok(s.supplement.startsWith('用户改写了原来的系统块文字'));
  assert.ok(s.supplement.includes('我的评分：★★★★★（5/5）'));
  assert.ok(s.supplement.includes('我的说明：新说明'));

  // 清空评分/说明且旧块仍在 → 移除系统块，只留手写
  s = syncRatingSupplement({ supplement: `只留手写\n\n${buildRatingSupplement(3, 'x')}`, prevAuto: buildRatingSupplement(3, 'x'), rating: null, note: '' });
  assert.equal(s.supplement, '只留手写');
  assert.equal(s.autoSupplementText, '');

  // 超长 → 抛出校验错误
  assert.throws(() => syncRatingSupplement({ supplement: '字'.repeat(3999), prevAuto: '', rating: 5, note: '多一行' }), /4000/);
});

test('v0.4.0 单元：chapterProgress 忽略章节视作 skipped；反馈校准文本与提示词注入', () => {
  const chapters = [{ index: 0, content: 'a' }, { index: 1, content: 'b' }, { index: 2, content: 'c' }];
  const analyses = { chapters: { 0: { status: 'done' }, 2: { status: 'done' } } };
  const p = chapterProgress(chapters, analyses, [2]);
  assert.equal(p.ignored, 1); assert.equal(p.done, 1); assert.equal(p.need, 2); assert.equal(p.skipped, 1); assert.equal(p.allDone, false);
  const p2 = chapterProgress([{ index: 0, content: 'a' }, { index: 1, content: 'b' }], { chapters: { 0: { status: 'done' } } }, [1]);
  assert.equal(p2.allDone, true); assert.equal(p2.need, 1); assert.equal(p2.done, 1);

  const calib = formatCalibrationFeedback([
    { target: 'style', label: '句法：短句多', verdict: 'down', at: '2027-01-01T00:00:00.000Z' },
    { target: 'content', label: '主题：等待', verdict: 'up', at: '2027-01-01T00:00:00.000Z' },
  ]);
  assert.match(calib, /用户校准反馈/);
  assert.match(calib, /句法：短句多/);
  assert.ok(!calib.includes('主题：等待'));
  const msgs = buildChapterAnalysisMessages({ bookTitle: 'B', chapters: [{ index: 0, label: '第 1 章', text: '正文' }], calibration: calib });
  assert.ok(msgs[1].content.includes('用户校准反馈'));
  assert.ok(!msgs[0].content.includes('用户校准反馈'), '校准提示放 user 末尾，保持 system 固定前缀稳定');

  // 单元：章节记录白名单编辑
  const rec = { index: 0, status: 'done', analyzedAt: '2027-01-01T00:00:00.000Z', result: { summary: '旧', sceneType: '对话', plotPoints: ['a'], quotes: [{ text: '旧引文', source: '第 1 章', tag: '文笔' }], anchor: null } };
  const { record } = applyChapterAnalysisEdit(rec, { summary: '新摘要', plotPoints: [], quotes: [{ text: '手写引文', tag: '人物' }], sceneType: '转折' }, { nowIso: '2027-01-02T00:00:00.000Z' });
  assert.equal(record.result.summary, '新摘要'); assert.deepEqual(record.result.plotPoints, []);
  assert.equal(record.result.quotes[0].text, '手写引文'); assert.equal(record.result.quotes[0].source, '第 1 章');
  assert.equal(record.manualEdited, true); assert.equal(record.manualEditedAt, '2027-01-02T00:00:00.000Z');
  assert.equal(record.analyzedAt, '2027-01-01T00:00:00.000Z'); assert.equal(record.status, 'done'); assert.equal(record.index, 0);
  assert.throws(() => applyChapterAnalysisEdit(rec, { index: 3 }), /不支持修改字段/);
  assert.throws(() => applyChapterAnalysisEdit({ index: 0, status: 'pending' }, { summary: 'x' }), /还没有已完成的章节分析记录/);
});

test('v0.4.0 单元：问卷定义可替换校验 + 答案校验与摘要 + 版本快照上限 10', async () => {
  const def = getQuestionnaire();
  assert.ok(def.questions.length >= 2);
  validateQuestionnaireDefinition(def);
  for (const q of def.questions) { assert.ok(q.id && q.type && q.title && q.mapsTo); if (q.type === 'multi') assert.ok(Array.isArray(q.options) && q.maxSelect >= 1); }
  const raw = {};
  for (const q of def.questions) if (q.type === 'multi') raw[q.id] = [q.options[0].id];
  const clean = validateQuestionnaireAnswers(def, raw);
  const summary = summarizeQuestionnaireAnswers(def, clean);
  assert.match(summary, /冷启动口味问卷/);
  assert.match(summary, /内容偏好/);
  assert.match(summary, /情节类型偏好/);
  assert.throws(() => validateQuestionnaireAnswers(def, { nope: ['x'] }), /不支持的题目/);
  const multiQ = def.questions.find((q) => q.type === 'multi');
  assert.throws(() => validateQuestionnaireAnswers(def, { [multiQ.id]: multiQ.options.slice(0, (multiQ.maxSelect || 3) + 1).map((o) => o.id) }), /最多选择/);

  const dir = await makeTempDir('versions');
  try {
    const store = new ProfileVersionStore({ booksDir: dir, now: () => new Date(), logger: null });
    const mk = (i) => ({ overall: `画像 ${i}`, style: [], structure: [], content: [], avoids: [], plot_type_profiles: [], stats: { basedOnChapters: 1, totalChapters: 2 } });
    let last = null;
    for (let i = 0; i < 12; i++) {
      last = await store.snapshot('b_bookdemo', { reason: `第 ${i} 次`, profile: mk(i), meta: { title: '书' } });
      await sleep(2);
    }
    const list = await store.list('b_bookdemo');
    assert.equal(list.length, 10, '只保留最近 10 版');
    assert.ok(list.some((v) => v.id === last.id));
    assert.ok(!list.some((v) => /第 0 次|第 1 次/.test(v.reason)));
    const got = await store.get('b_bookdemo', last.id);
    assert.equal(got.profile.overall, '画像 11');
    await assert.rejects(() => store.get('b_bookdemo', 'v_notexist_1'), /历史版本不存在/);
  } finally { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
});

// ---------------------------------------------------------------------------
// API：评分 / 我的说明 → 补充说明（不覆盖手写）+ 列表返回
// ---------------------------------------------------------------------------
test('v0.4.0 C API：PATCH /books/:id 评分/说明校验、写入补充说明系统块、保留手写并只更新系统块', async () => {
  const ctx = await startTestApp({});
  try {
    const id = await importTxt(ctx.api, SAMPLE_TXT);
    let r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userRating: 4, userNote: '喜欢它的克制留白' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let book = r.body.data.book;
    assert.equal(book.userRating, 4); assert.equal(book.userNote, '喜欢它的克制留白');
    assert.ok(book.userMetaUpdatedAt);
    assert.match(book.analysis.supplement, /我的评分：★★★★☆（4\/5）/);
    assert.match(book.analysis.supplement, /我的说明：喜欢它的克制留白/);
    assert.ok(book.analysis.autoSupplementText.includes('喜欢它的克制留白'));

    // 手写补充：保留手写，同时系统块重新追加
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { analysis: { supplement: '我的手写补充：重点看对白潜台词。' } } });
    assert.equal(r.status, 200);
    book = r.body.data.book;
    assert.ok(book.analysis.supplement.includes('我的手写补充：重点看对白潜台词。'));
    assert.ok(book.analysis.supplement.includes('我的说明：喜欢它的克制留白'));

    // 改说明：只同步系统块，不覆盖手写（系统块仍只有一份）
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userNote: '其实更爱它的结构' } });
    assert.equal(r.status, 200);
    book = r.body.data.book;
    assert.ok(book.analysis.supplement.includes('我的手写补充：重点看对白潜台词。'));
    assert.ok(book.analysis.supplement.includes('我的说明：其实更爱它的结构'));
    assert.ok(!book.analysis.supplement.includes('喜欢它的克制留白'));
    assert.equal((book.analysis.supplement.match(/【我的评分与说明/g) || []).length, 1);

    // 清掉评分保留说明；再清空说明 → 系统块被移除，手写仍保留
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userRating: null } });
    book = r.body.data.book;
    assert.equal(book.userRating, null);
    assert.ok(book.analysis.supplement.includes('我的说明：其实更爱它的结构'));
    assert.ok(!book.analysis.supplement.includes('我的评分：'));
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userNote: '' } });
    book = r.body.data.book;
    assert.equal(book.analysis.supplement, '我的手写补充：重点看对白潜台词。');

    // 校验
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userRating: 6 } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userNote: '字'.repeat(1001) } });
    assert.equal(r.status, 400);
    // 列表返回评分/说明
    r = await ctx.api(`/api/v1/books/${id}`, { method: 'PATCH', body: { userRating: 5, userNote: '五星' } });
    assert.equal(r.status, 200);
    r = await ctx.api('/api/v1/books');
    const item = r.body.data.items.find((b) => b.id === id);
    assert.equal(item.userRating, 5); assert.equal(item.userNote, '五星');
  } finally { await ctx.close(); }
});

// ---------------------------------------------------------------------------
// API + Mock LLM：章节编辑 / 总评过期 / S1 反馈 / S2 忽略 / S3 版本 / 例句过滤
// ---------------------------------------------------------------------------
test('v0.4.0 B/S1/S2/S3：章节编辑与过期、反馈校准与保留、忽略章节全环节、例句过滤、版本备份与恢复', async () => {
  const upstream = await startMockUpstream(createTasteMockHandler({ state: {} }).handler);
  let ctx = null;
  try {
    ctx = await startTestApp({ env: modelEnv(upstream) });
    const { api } = ctx;
    const state = upstream;
    const mockState = ctx.app.services.analyzer ? null : null;
    const id = await importTxt(api, SAMPLE_TXT);

    // 先分析 0、1 两章（不自动总评）
    let r = await api(`/api/v1/books/${id}/chapters/analyze`, { method: 'POST', body: { indexes: [0, 1] } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    let task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));

    // 没有记录的章节编辑 → 404；非法字段 → 400
    r = await api(`/api/v1/books/${id}/chapters/2/analysis`, { method: 'PUT', body: { summary: 'x' } });
    assert.equal(r.status, 404);
    r = await api(`/api/v1/books/${id}/chapters/0/analysis`, { method: 'PUT', body: { index: 5 } });
    assert.equal(r.status, 400);

    const before = await api(`/api/v1/books/${id}/chapters/0/analysis`);
    const orig = before.body.data.record;
    r = await api(`/api/v1/books/${id}/chapters/0/analysis`, { method: 'PUT', body: {
      summary: '手动摘要：林晚在邮局整理退信。', plotPoints: [], characters: ['林晚'], plotTypes: ['克制留白'],
      sceneType: '转折', quotes: [{ text: '这是一条不存在的引文（手动文本不校验）', tag: '人物' }], anchor: null,
    } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let rec = r.body.data.record;
    assert.equal(rec.result.summary, '手动摘要：林晚在邮局整理退信。');
    assert.deepEqual(rec.result.plotPoints, []);
    assert.equal(rec.result.quotes[0].text, '这是一条不存在的引文（手动文本不校验）');
    assert.equal(rec.result.quotes[0].source, '第 1 章');
    assert.equal(rec.manualEdited, true); assert.ok(rec.manualEditedAt);
    assert.equal(rec.analyzedAt, orig.analyzedAt); assert.equal(rec.status, 'done'); assert.equal(rec.model, orig.model);
    const detail = await api(`/api/v1/books/${id}/chapters/0/analysis`);
    assert.equal(detail.body.data.manualEdited, true);
    let list = await api(`/api/v1/books/${id}/chapter-analyses?limit=10`);
    assert.equal(list.body.data.items.find((x) => x.index === 0).manualEdited, true);

    // 立即总评（使用修改后的记录）
    r = await api(`/api/v1/books/${id}/summarize`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const reducePrompt = (ctx.app.services.llm ? '' : '');
    const reduceReqs = upstream.requests.filter((q) => q.path === '/v1/chat/completions' && (q.body?.messages?.[0]?.content || '').includes('逐章分析记录'));
    assert.ok(reduceReqs.length >= 1);
    assert.ok(reduceReqs[reduceReqs.length - 1].body.messages[1].content.includes('手动摘要：林晚在邮局整理退信。'), '总评以修改后的章节记录为准');
    let prof = (await api(`/api/v1/books/${id}/profile`)).body.data.profile;
    assert.ok(prof.manualEdited !== true, '反馈/总评本身不算手动编辑档案');

    // 已有总评后编辑章节 → profileStale true（不改 profile）
    r = await api(`/api/v1/books/${id}/chapters/1/analysis`, { method: 'PUT', body: { summary: '第 2 章手动改' } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.profileStale, true);
    let analysis = (await api(`/api/v1/books/${id}/analysis`)).body.data;
    assert.equal(analysis.profileStale, true);
    assert.equal((await api(`/api/v1/books/${id}/profile`)).body.data.profile.overall, prof.overall);

    // S1 反馈：保存不改 manualEdited / 不增加编辑次数；重新总评注入校准提示并保留反馈
    r = await api(`/api/v1/books/${id}/profile`, { method: 'PUT', body: { feedback: [{ target: 'style', label: '句法：短句多', verdict: 'down' }, { target: 'overall', label: '总体', verdict: 'up' }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    prof = r.body.data.profile;
    assert.equal(prof.feedback.length, 2);
    assert.ok(!prof.manualEdited, '仅反馈不算手动修改档案');
    r = await api(`/api/v1/books/${id}/profile`, { method: 'PUT', body: { feedback: [{ target: 'bad', label: 'x', verdict: 'down' }] } });
    assert.equal(r.status, 400);

    r = await api(`/api/v1/books/${id}/summarize`, { method: 'POST', body: {} });
    assert.equal(r.status, 202);
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const reduceReqs2 = upstream.requests.filter((q) => q.path === '/v1/chat/completions' && (q.body?.messages?.[0]?.content || '').includes('逐章分析记录'));
    const lastReduceUser = reduceReqs2[reduceReqs2.length - 1].body.messages[1].content;
    assert.ok(lastReduceUser.includes('用户校准反馈'), '降低权重/修正不准结论的校准提示进入总评提示词');
    assert.ok(lastReduceUser.includes('句法：短句多'));
    prof = (await api(`/api/v1/books/${id}/profile`)).body.data.profile;
    assert.equal(prof.feedback.length, 2, '重新总评后保留反馈');

    // S3 版本：最近一次总评覆盖前应已自动快照；手动编辑前再快照；列表 / 预览 / 恢复
    let versions = (await api(`/api/v1/books/${id}/profile/versions`)).body.data.items;
    assert.ok(versions.length >= 1, '总评覆盖前自动备份');
    assert.ok(versions.some((v) => /总评前/.test(v.reason)));
    const prevOverall = prof.overall;
    r = await api(`/api/v1/books/${id}/profile`, { method: 'PUT', body: { overall: '手动改写的总体画像' } });
    assert.equal(r.status, 200);
    versions = (await api(`/api/v1/books/${id}/profile/versions`)).body.data.items;
    assert.ok(versions[0].reason === '手动修改前');
    assert.ok(versions[0].manualEdited === false || versions[0].manualEdited === true);
    const ver = await api(`/api/v1/books/${id}/profile/versions/${versions[0].id}`);
    assert.equal(ver.body.data.version.profile.overall, prevOverall);
    assert.ok(ver.body.data.version.summary);
    r = await api(`/api/v1/books/${id}/profile/versions/${versions[0].id}/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.profile.overall, prevOverall);
    assert.equal(r.body.data.restoredFrom, versions[0].id);
    assert.ok(r.body.data.backupId);
    versions = (await api(`/api/v1/books/${id}/profile/versions`)).body.data.items;
    assert.ok(versions.some((v) => v.reason === '恢复前自动备份'));
    assert.ok(versions.length <= 10);
    r = await api(`/api/v1/books/${id}/profile/versions/v_missing_1/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 404);

    // S2 忽略：第 3 章（index 2）忽略；进度/列表/分析拒绝/关键词标记/总评排除/例句不含忽略章节/恢复后过期
    r = await api(`/api/v1/books/${id}/chapters/2/ignored`, { method: 'PUT', body: { ignored: true } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.ignoredChapters, [2]);
    assert.equal(r.body.data.profileStale, true);
    r = await api(`/api/v1/books/${id}/chapter-analyses?limit=10`);
    const ch2 = r.body.data.items.find((x) => x.index === 2);
    assert.equal(ch2.status, 'ignored'); assert.equal(ch2.ignored, true);
    assert.equal(r.body.data.counts.ignored, 1);
    assert.equal(r.body.data.counts.skipped, 1);
    assert.equal(r.body.data.counts.need, 2);
    r = await api(`/api/v1/books/${id}/chapters/2/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    r = await api(`/api/v1/books/${id}/chapters/2/analysis`);
    assert.equal(r.body.data.ignored, true);
    // 关键词检索标 ignored
    r = await api(`/api/v1/books/${id}/keywords/search`, { method: 'POST', body: { keywords: ['雾'] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const kwRow = r.body.data.results.find((x) => x.chapterIndex === 2);
    assert.ok(kwRow && kwRow.ignored === true, '关键词结果标已忽略');
    // 忽略后总评：不包含 index 2，stats 记录 ignored
    r = await api(`/api/v1/books/${id}/summarize`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const rr = upstream.requests.filter((q) => q.path === '/v1/chat/completions' && (q.body?.messages?.[0]?.content || '').includes('逐章分析记录'));
    const lastUser = rr[rr.length - 1].body.messages[1].content;
    const startIdx = lastUser.indexOf('逐章分析记录（JSON 数组）：\n');
    const endIdx = lastUser.indexOf('\n\n请汇总成单书口味报告');
    const recordsJson = JSON.parse(lastUser.slice(startIdx + '逐章分析记录（JSON 数组）：\n'.length, endIdx));
    assert.ok(recordsJson.every((x) => x.index !== 2), '总评只取未忽略的 done 章节');
    assert.equal(recordsJson.length, 2);
    prof = (await api(`/api/v1/books/${id}/profile`)).body.data.profile;
    assert.equal(prof.stats.ignoredChapters, 1);
    assert.equal(prof.stats.totalChapters, 2);
    assert.equal(prof.stats.basedOnChapters, 2);
    // 例句库不含忽略章节（第 3 章）
    const exRaw = await fsp.readFile(path.join(ctx.dataDir, 'taste', 'examples.json'), 'utf8');
    assert.ok(!exRaw.includes('第 3 章'), '例句抽取不取忽略章节');
    // 恢复忽略 → profileStale true，可重新分析
    r = await api(`/api/v1/books/${id}/chapters/2/ignored`, { method: 'PUT', body: { ignored: false } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.ignoredChapters, []);
    assert.equal(r.body.data.profileStale, true);
    r = await api(`/api/v1/books/${id}/chapters/2/ignored`, { method: 'PUT', body: { ignored: 'yes' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/books/${id}/chapters/2/analysis`, { method: 'PUT', body: { summary: 'x' } });
    assert.equal(r.status, 404, '恢复后第 3 章仍未分析，记录不存在');
  } finally {
    if (ctx) await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// API：S4 对比 / 时间线；全局提示词评分加权与评分来源
// ---------------------------------------------------------------------------
test('v0.4.0 S4/全局：多书对比交集差异、时间线、对比参数校验；全局提示词含评分加权规则与说明', async () => {
  const upstream = await startMockUpstream(createTasteMockHandler({ state: {} }).handler);
  let ctx = null;
  try {
    ctx = await startTestApp({ env: modelEnv(upstream) });
    const { app, api } = ctx;
    const A = await addAnalyzedBook(app, {
      title: '书甲', rating: 5, note: '超爱它的修罗场', overall: '你偏爱克制的修罗场拉扯。', plotTypes: ['修罗场', '打脸'], avoids: ['说教'],
      styleScores: [{ dimension: '句法节奏', score: 8 }, { dimension: '留白程度', score: 6 }], analyzedAt: '2027-01-01T02:00:00.000Z',
    });
    await sleep(5);
    const B = await addAnalyzedBook(app, {
      title: '书乙', rating: 2, note: '不喜欢说教和误会', overall: '悬疑反转多，但说教明显。', plotTypes: ['修罗场', '悬疑反转'], avoids: ['说教', '金手指'],
      styleScores: [{ dimension: '句法节奏', score: 5 }, { dimension: '留白程度', score: 9 }], analyzedAt: '2027-01-01T03:00:00.000Z',
    });
    await sleep(5);
    const C = await addAnalyzedBook(app, { title: '书丙', rating: null, overall: '日常治愈。', plotTypes: ['日常治愈'], avoids: [], analyzedAt: '2027-01-01T04:00:00.000Z' });

    let r = await api(`/api/v1/taste/compare?ids=${A},${B}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.books.length, 2);
    assert.equal(d.books[0].rating, 5); assert.equal(d.books[0].note, '超爱它的修罗场');
    assert.deepEqual(d.comparison.plotTypes.shared, ['修罗场']);
    assert.deepEqual(d.comparison.plotTypes.partial.map((x) => x.value).sort(), ['悬疑反转', '打脸'].sort());
    assert.equal(d.comparison.plotTypes.partial.find((x) => x.value === '打脸').count, 1);
    assert.deepEqual(d.comparison.avoids.shared, ['说教']);
    assert.deepEqual(d.comparison.avoids.partial.map((x) => x.value), ['金手指']);
    const dim = d.comparison.styleDimensions.find((x) => x.dimension === '句法节奏');
    assert.equal(dim.avg, 6.5); assert.equal(dim.spread, 3); assert.equal(dim.shared, true);
    assert.equal(d.timeline.length, 3);
    assert.deepEqual(d.timeline.map((x) => x.bookId), [A, B, C]);
    assert.equal(d.timeline[0].rating, 5);

    // 参数校验
    r = await api(`/api/v1/taste/compare?ids=${A}`);
    assert.equal(r.status, 400);
    r = await api(`/api/v1/taste/compare?ids=${A},${B},${C},${'b_missing_1'}`);
    assert.equal(r.status, 404);
    r = await api('/api/v1/taste/compare');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.comparison, null);
    assert.equal(r.body.data.timeline.length, 3);

    // 全局视图的 analyzedBooks 带评分/说明/画像摘要
    r = await api('/api/v1/taste/global');
    assert.equal(r.status, 200);
    const ab = r.body.data.analyzedBooks;
    assert.equal(ab.find((b) => b.bookId === A).rating, 5);
    assert.ok(ab.find((b) => b.bookId === A).overall.includes('修罗场'));
    assert.ok(Array.isArray(ab.find((b) => b.bookId === A).styleScores));

    // 全局提示词包含评分加权规则与每本书的 rating/note
    const msgs = buildGlobalMessages({ bookReports: [{ book: '书甲', rating: 5, note: '超爱它的修罗场', profileSummary: '克制', overall: '克制' }], userSupplementGlobal: '' });
    assert.match(msgs[0].content, /评分加权规则/);
    assert.match(msgs[0].content, /4–5 星.*权重更大/);
    assert.match(msgs[0].content, /1–2 星.*雷点 \/ 反例/);
    assert.ok(msgs[1].content.includes('"rating":5'));
    assert.ok(msgs[1].content.includes('超爱它的修罗场'));

    // 重新归纳：mock 上游收到的 user 含评分与说明；全局 books 记录评分
    r = await api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const chatReqs = upstream.requests.filter((q) => q.path === '/v1/chat/completions');
    const globalReq = chatReqs.find((q) => (q.body?.messages?.[0]?.content || '').includes('评分加权规则'));
    assert.ok(globalReq, '03 全局提示词带评分加权规则');
    const user = globalReq.body.messages[1].content;
    assert.ok(user.includes('"rating": 5') || user.includes('"rating":5'));
    assert.ok(user.includes('超爱它的修罗场'));
    assert.ok(user.includes('不喜欢说教和误会'));
    const g = (await api('/api/v1/taste/global')).body.data.global;
    const gb = g.books.find((b) => b.bookId === A);
    assert.equal(gb.rating, 5); assert.equal(gb.note, '超爱它的修罗场');
  } finally {
    if (ctx) await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// API：S5 问卷（本地模板兜底 / 校验 / 重做 / 清空 / 模型生成 / 注入全局）
// ---------------------------------------------------------------------------
test('v0.4.0 S5 问卷：接口/校验/本地模板兜底/重做保留历史/清空；配置模型后走 taste.global；问卷画像可注入', async () => {
  let ctx = await startTestApp({});
  try {
    const { api, app } = ctx;
    let r = await api('/api/v1/taste/questionnaire');
    assert.equal(r.status, 200);
    const def = r.body.data;
    assert.ok(Array.isArray(def.questions) && def.questions.length >= 2);
    assert.ok(def.questionnaire.version);
    const multi = def.questions.find((q) => q.type === 'multi');
    assert.ok(multi && multi.maxSelect >= 1 && multi.options.length >= 2);
    assert.equal(r.body.data.profile, null);

    const answers = {};
    for (const q of def.questions) if (q.type === 'multi') answers[q.id] = [q.options[0].id];
    // 非法答案
    r = await api('/api/v1/taste/questionnaire', { method: 'POST', body: { answers: { nope: ['x'] } } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/taste/questionnaire', { method: 'POST', body: { answers: { [multi.id]: multi.options.slice(0, multi.maxSelect + 1).map((o) => o.id) } } });
    assert.equal(r.status, 400);

    // 未配置模型 → 本地模板兜底
    r = await api('/api/v1/taste/questionnaire', { method: 'POST', body: { answers } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let data = r.body.data;
    assert.equal(data.fallback, true);
    assert.equal(data.model, 'local-template');
    assert.equal(data.profile.source, 'questionnaire');
    assert.equal(data.profile.provisional, true);
    assert.ok(data.profile.summary);
    assert.ok(data.profile.warnings.some((w) => /未配置/.test(w)));
    assert.ok(data.state.answers[multi.id].length === 1);
    assert.equal(data.state.historyCount, 1);
    // GET 读取
    r = await api('/api/v1/taste/questionnaire');
    assert.equal(r.body.data.profile.source, 'questionnaire');
    // /taste/global 附带问卷状态；无真实全局时 injectionProfile 返回问卷临时画像
    r = await api('/api/v1/taste/global');
    assert.ok(r.body.data.questionnaire && r.body.data.questionnaire.profile);
    assert.equal(r.body.data.hasRealGlobal, false);
    const inj = await app.services.globalTaste.injectionProfile();
    assert.equal(inj.source, 'questionnaire'); assert.equal(inj.provisional, true);
    assert.ok(inj.summary);

    // 重做：覆盖 current，保留历史时间线（historyCount 增加）
    r = await api('/api/v1/taste/questionnaire', { method: 'POST', body: { answers } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.state.historyCount, 2);
    assert.equal(r.body.data.state.history.length, 2);
    assert.ok(r.body.data.state.history[0].at <= r.body.data.state.history[1].at);

    // 清空
    r = await api('/api/v1/taste/questionnaire', { method: 'DELETE' });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.profile, null);
    assert.ok(r.body.data.historyCount >= 3);
    assert.equal(await app.services.globalTaste.injectionProfile(), null);
  } finally { await ctx.close(); }

  // 配置模型后使用 taste.global 生成
  const upstream = await startMockUpstream(createTasteMockHandler({ state: {} }).handler);
  ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const { api } = ctx;
    const def = (await api('/api/v1/taste/questionnaire')).body.data;
    const answers = {};
    for (const q of def.questions) if (q.type === 'multi') answers[q.id] = [q.options[0].id];
    const r = await api('/api/v1/taste/questionnaire', { method: 'POST', body: { answers } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.fallback, false);
    assert.equal(r.body.data.profile.source, 'questionnaire');
    assert.equal(r.body.data.profile.provisional, true);
    assert.ok(r.body.data.profile.summary);
    const req = upstream.requests.find((q) => q.path === '/v1/chat/completions' && (q.body?.messages?.[0]?.content || '').includes('冷启动口味问卷'));
    assert.ok(req, '问卷通过 taste.global 任务生成（QUESTIONNAIRE_SYSTEM 以用户偏好分析师开头）');
    assert.ok(req.body.messages[1].content.includes('问卷种子摘要'));
    assert.ok(req.body.messages[0].content.includes('你是一位用户偏好分析师'));
  } finally {
    await ctx.close();
    await upstream.close();
  }
});
// ---------------------------------------------------------------------------
// v0.4.1：问卷可复用逻辑（导入弹窗内嵌问卷与「我的口味」弹窗共用）
// ---------------------------------------------------------------------------
test('v0.4.1 单元：问卷可复用渲染/归一化/收集/必答校验/互斥与上限（导入弹窗与弹窗共用）', async () => {
  const mod = await import('../public/js/questionnaire.js');
  const questions = [
    { id: 'm1', type: 'multi', title: '多选', maxSelect: 2, required: false, options: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }, { id: 'none', label: '都不', exclusive: true }] },
    { id: 's1', type: 'single', title: '单选', options: [{ id: 'x', label: 'X' }, { id: 'y', label: 'Y' }] },
    { id: 'r1', type: 'multi', title: '必答', required: true, options: [{ id: 'p', label: 'P' }] },
    { id: 't1', type: 'text', title: '文本', maxLength: 5, required: false },
    { id: 'sc1', type: 'scale', title: '量表', min: 1, max: 5, required: false },
  ];
  const norm = mod.normalizeAnswers(questions, { m1: ['c', 'bad', 'a', 'a', 'b'], s1: 'y', r1: [], t1: '1234567', sc1: 4, unknown: 'x' });
  assert.deepEqual(norm.m1, ['a', 'c']);
  assert.equal(norm.s1, 'y'); assert.equal(norm.t1, '12345'); assert.equal(norm.sc1, 4);
  assert.equal(norm.r1, undefined); assert.equal(norm.unknown, undefined);
  assert.deepEqual(mod.normalizeAnswers(questions, { m1: ['a', 'none'] }).m1, ['none']);
  assert.deepEqual(mod.collectAnswers(questions, { m1: ['a'], s1: 'x', t1: '', r1: [] }), { m1: ['a'], s1: 'x' });
  assert.equal(mod.validateAnswers(questions, { m1: ['a'] }).length, 1);
  assert.equal(mod.validateAnswers(questions, { m1: ['a'], r1: ['p'] }).length, 0);

  const mk = (qid, value, checked = true) => ({ target: { closest: () => ({ checked, value, dataset: { qOpt: qid } }) } });
  const answers = {};
  let res = mod.applyQuestionnaireChange(mk('m1', 'a'), questions, answers);
  assert.equal(res.changed, true); assert.deepEqual(answers.m1, ['a']);
  res = mod.applyQuestionnaireChange(mk('m1', 'b'), questions, answers);
  assert.deepEqual(answers.m1, ['a', 'b']);
  res = mod.applyQuestionnaireChange(mk('m1', 'c'), questions, answers);
  assert.match(res.message, /最多选择 2 项/); assert.deepEqual(answers.m1, ['a', 'b']);
  res = mod.applyQuestionnaireChange(mk('m1', 'none'), questions, answers);
  assert.deepEqual(answers.m1, ['none']);
  res = mod.applyQuestionnaireChange(mk('s1', 'y'), questions, answers);
  assert.equal(answers.s1, 'y');

  const tEv = { target: { closest: () => ({ matches: (sel) => sel.includes('data-q-text'), dataset: { qText: 't1' }, value: 'abcdefg', closest: () => null }) } };
  assert.equal(mod.applyQuestionnaireInput(tEv, questions, answers), true);
  assert.equal(answers.t1, 'abcde');
  const html = mod.questionnaireItemsHtml(questions, answers);
  assert.ok(html.includes('data-q-item="m1"') && html.includes('data-q-opt="m1"') && html.includes('必答'));
  assert.ok(!html.includes('undefined'));
  // 草稿读写（localStorage 不存在时静默降级，不抛错）
  assert.equal(mod.loadQuestionnaireDraft(), null);
  assert.doesNotThrow(() => mod.saveQuestionnaireDraft({ m1: ['a'] }));
  assert.doesNotThrow(() => mod.clearQuestionnaireDraft());
});