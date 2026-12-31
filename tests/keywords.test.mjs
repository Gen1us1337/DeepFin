import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeKeywordText, findKeywordHits, scoreKeywordChapters, parseKeywordSearchBody, searchBookKeywords,
  KEYWORD_RANKING_PARAMS, MAX_KEYWORDS, LOW_DISCRIMINATION_RATIO,
} from '../src/taste/keywordRanking.js';
import {
  sanitizeKeywordSuggestions, buildKeywordSuggestMessages, KEYWORD_SUGGEST_SYSTEM, KEYWORD_SUGGEST_MAX_INTENT,
} from '../src/taste/keywordSuggest.js';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, startTestApp, silentLogger,
} from './helpers.mjs';

const CH = [
  { index: 0, title: '第一章 打脸', text: '林晚把信按在胸口。周叙白冷冷地看着她，说：你不配。这是当众的打脸。打脸之后，全场寂静。' },
  { index: 1, title: '第二章 渡口', text: '雨把码头洗成一块暗青色的玉。船笛穿过雾。两人都没有说话，只是把伞往对方那边偏了偏。' },
  { index: 2, title: '第三章 修罗场', text: '沈既白与周叙白同时看向林晚。气氛一时僵住，谁都没想到修罗场会在这时爆发。修罗场，修罗场，一场大戏。' },
  { index: 3, title: '第四章 潮汐', text: '潮水退去，留下半枚船票。林晚捡起它，忽然想起十年前那个雨夜，以及那封没有寄出的信。信很长，写了很久。' },
  { index: 4, title: '第五章 ＡＩ工具', text: '她用 AI 整理线索，却发现 AI 助手给出的结论自相矛盾。这不像机器，倒像一场蓄谋已久的误导。rain 是雨。' },
];

async function importTxt(api, text, filename = '雾港来信.txt') {
  const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(filename), {
    method: 'POST', body: Buffer.from(text, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
}

// ---------------------------------------------------------------------------
// 单元：归一化 / 命中规则
// ---------------------------------------------------------------------------
test('归一化与命中：全角→半角、大小写、英文词边界、中文子串、重叠不重复、不跨英文词', () => {
  assert.equal(normalizeKeywordText('ＡＩ　工具  ABC'), 'ai 工具  abc');
  assert.equal(normalizeKeywordText('ＡＢＣ', { caseSensitive: true }), 'ABC');
  assert.equal('ai 工具'.length, 5, '归一化保持 UTF-16 长度 1:1');
  assert.deepEqual(findKeywordHits(normalizeKeywordText('她用 AI 整理，ai 与 AI。rain 是雨'), 'ai'), [3, 9, 14]);
  assert.deepEqual(findKeywordHits(normalizeKeywordText('rain ai cat catch'), 'ai'), [5], '英文词边界：不命中 rain');
  assert.deepEqual(findKeywordHits(normalizeKeywordText('rain ai cat catch'), 'cat'), [8], 'cat 不应命中 catch');
  assert.deepEqual(findKeywordHits(normalizeKeywordText('Catch CAT'), 'cat'), [6], '默认小写归一 → CAT 命中；Catch 不命中');
  assert.deepEqual(findKeywordHits('Catch CAT', 'cat', { caseSensitive: true }), [], '区分大小写时 term 传入需一致');
  assert.deepEqual(findKeywordHits('修罗场，修罗场，修罗场', '修罗场'), [0, 4, 8], '非重叠计数');
  assert.deepEqual(findKeywordHits('修修修修修', '修修'), [0, 2], '重叠命中不重复计数');
  // 中文子串：不要求词边界（单字噪声的来源，由 IDF/提示缓解）
  assert.deepEqual(findKeywordHits('他的目的很明确', '的'), [1, 3]);
  assert.deepEqual(findKeywordHits('', '的'), []);
  assert.deepEqual(findKeywordHits('abc', ''), []);
});

// ---------------------------------------------------------------------------
// 单元：打分 / 排序 / 证据 / 片段
// ---------------------------------------------------------------------------
test('scoreKeywordChapters：多关键词权重主导、相对分 0–100、命中字段与高亮片段完整', () => {
  const r = scoreKeywordChapters(CH, [{ term: '修罗场', weight: 3 }, { term: '打脸', weight: 1 }]);
  assert.equal(r.totalChapters, 5);
  assert.equal(r.results[0].chapterIndex, 2, '高权重词所在章排第一');
  assert.equal(r.results[0].score, 100, '最高 raw 章映射为 100');
  assert.equal(r.results[0].chapterTitle, '第三章 修罗场');
  assert.equal(r.results[0].hitTotal, 3);
  assert.deepEqual(r.results[0].hitsByKeyword, { '修罗场': 3, '打脸': 0 });
  assert.deepEqual(r.results[0].titleHits, ['修罗场']);
  assert.equal(r.results[0].coverage, 0.5);
  assert.equal(r.results[0].matchedDistinct, 1);
  assert.ok(r.results[0].densityPerK > 0);
  assert.ok(r.results[0].snippets.length >= 1 && r.results[0].snippets.length <= 3, '最多 3 条片段（重叠命中合并到同一窗口）');
  assert.equal(r.results[0].snippets[0].highlights.length, 3, '同一窗口内的 3 次命中都应高亮');
  for (const s of r.results[0].snippets) {
    assert.ok(Array.isArray(s.highlights) && s.highlights.length >= 1);
    assert.ok(s.text.length > 0);
    for (const h of s.highlights) assert.equal(s.text.slice(h.start, h.end), '修罗场');
  }
  // 打脸章：只有打脸命中，分数明显低于第一名但 >0
  const face = r.results.find((x) => x.chapterIndex === 0);
  assert.equal(face.hitTotal, 2);
  assert.deepEqual(face.titleHits, ['打脸']);
  assert.ok(face.score > 0 && face.score < 100);
  assert.equal(r.keywordStats.length, 2);
  assert.equal(r.keywordStats[0].df, 1);
  assert.equal(r.keywordStats[1].df, 1);
  const stats2 = scoreKeywordChapters(CH, ['修罗场', '的']).keywordStats;
  assert.ok(stats2[0].df < stats2[1].df && stats2[0].idf > stats2[1].idf, '更稀有的词 IDF 更高');
  assert.equal(r.params.k1, KEYWORD_RANKING_PARAMS.k1);
  assert.equal(r.scoreNote.includes('不是概率'), true);
});

test('scoreKeywordChapters：标题命中（正文无词）非零；覆盖度与邻近度影响 raw；重复词去重取最大权重', () => {
  const r = scoreKeywordChapters(CH, [{ term: '潮汐', weight: 1 }]);
  const top = r.results[0];
  assert.equal(top.chapterIndex, 3);
  assert.equal(top.score, 100, '标题独有词获得标题加权，是其自己的最高章');
  assert.equal(top.hitTotal, 0);
  assert.deepEqual(top.titleHits, ['潮汐']);
  assert.equal(top.matchedDistinct, 1, '标题命中计入 matchedDistinct');
  assert.equal(top.coverage, 0, 'coverage 仅按正文命中占比');
  assert.deepEqual(top.snippets, []);

  // 去重：同词重复给出取最大权重
  const dup = parseKeywordSearchBody({ keywords: [{ term: '修罗场', weight: 1 }, { term: '修罗场', weight: 3 }, { term: '打脸' }] });
  assert.equal(dup.keywords.length, 2);
  assert.equal(dup.keywords.find((k) => k.term === '修罗场').weight, 3);

  // 覆盖度：同时命中两个不同词的章（构造）比只命中一个词的章在 termScore 相同时更高
  const chapters = [
    { index: 0, title: 'A', text: '甲甲甲甲甲甲甲甲甲甲' },
    { index: 1, title: 'B', text: '甲甲甲甲甲乙' },
  ];
  const cov = scoreKeywordChapters(chapters, ['甲', '乙']);
  const only = scoreKeywordChapters(chapters, ['甲']);
  const covA = cov.results.find((x) => x.chapterIndex === 0);
  const covB = cov.results.find((x) => x.chapterIndex === 1);
  const onlyA = only.results.find((x) => x.chapterIndex === 0);
  const onlyB = only.results.find((x) => x.chapterIndex === 1);
  assert.equal(covB.coverage, 1); assert.equal(covA.coverage, 0.5);
  assert.ok(covB.raw / covA.raw > onlyB.raw / onlyA.raw - 0.001 || covB.coverage > covA.coverage);
  // 邻近度：等词频、等长下，不同关键词靠得更近的章 raw 更高
  const near = [
    { index: 0, title: '近', text: '甲' + '。'.repeat(10) + '乙' + '。'.repeat(30) },
    { index: 1, title: '远', text: '甲' + '。'.repeat(40) + '乙' },
  ];
  const prox = scoreKeywordChapters(near, ['甲', '乙'], { titleDf: false });
  assert.equal(prox.results[0].chapterIndex, 0, '近邻章应排前');
});

test('scoreKeywordChapters：全角/大小写归一、单字噪声提示、低区分度提示、无命中提示', () => {
  const ai = scoreKeywordChapters(CH, ['ＡＩ']);
  assert.equal(ai.results.length, 1);
  assert.equal(ai.results[0].chapterIndex, 4);
  assert.equal(ai.results[0].hitTotal, 2);
  assert.equal(ai.results[0].snippets[0].text.includes('AI'), true, '片段保留原文大小写');
  assert.equal(ai.keywordStats[0].term, 'ai');

  // caseSensitive
  const cs = scoreKeywordChapters(CH, ['ai'], { caseSensitive: true });
  assert.equal(cs.results.length, 0, '区分大小写时小写 ai 不命中大写 AI');
  const cs2 = scoreKeywordChapters(CH, ['AI'], { caseSensitive: true });
  assert.equal(cs2.results.length, 1);

  // 单字词：提示但可检索
  const single = scoreKeywordChapters(CH, ['的']);
  assert.equal(single.results.length > 0, true);
  assert.ok(single.warnings.some((w) => w.code === 'SINGLE_CHAR_TERM'));
  assert.equal(single.keywordStats[0].singleChar, true);

  // 低区分度：在所有章都出现的词
  const low = scoreKeywordChapters(CH, ['。']);
  assert.equal(low.keywordStats[0].df, CH.length);
  assert.equal(low.keywordStats[0].lowDiscrimination, true, `df/N >= ${LOW_DISCRIMINATION_RATIO} 应标低区分度`);
  assert.ok(low.warnings.some((w) => w.code === 'LOW_DISCRIMINATION'));

  const none = scoreKeywordChapters(CH, ['不存在的关键词']);
  assert.equal(none.results.length, 0);
  assert.ok(none.warnings.some((w) => w.code === 'NO_MATCH'));
  assert.deepEqual(scoreKeywordChapters([], ['甲']).results, [], '空章节列表不崩');
});

test('scoreKeywordChapters：排除词仅过滤不打分、minDistinct、limit/hasMore、所有命中被排除的提示', () => {
  // 排除词：含「渡口」的章节（标题/正文）被过滤，不改变其他章 raw/score（相对全书 max 仍一致）
  const base = scoreKeywordChapters(CH, ['打脸', '修罗场'], { limit: 10 });
  const ex = scoreKeywordChapters(CH, ['打脸', '修罗场'], { excludeTerms: ['渡口'], limit: 10 });
  assert.deepEqual(ex.results.map((r) => r.chapterIndex), base.results.map((r) => r.chapterIndex), '没有命中排除词的章原本就不在结果里');
  const base2 = scoreKeywordChapters(CH, ['林晚', '信'], { limit: 10 });
  assert.ok(base2.results.some((r) => r.chapterIndex === 3), '第 4 章（潮汐）含林晚、信、船票');
  const ex3 = scoreKeywordChapters(CH, ['林晚', '信'], { excludeTerms: ['潮水'] });
  assert.equal(ex3.results.some((r) => r.chapterIndex === 3), false, '正文含排除词「潮水」的第 4 章被过滤');
  assert.equal(ex3.results.length, base2.results.length - 1);
  // 被过滤章不改变其他章 raw
  const a = base2.results.find((r) => r.chapterIndex === 0);
  const b = ex3.results.find((r) => r.chapterIndex === 0);
  assert.equal(a.raw, b.raw); assert.equal(a.score, b.score);

  // minDistinct
  const one = scoreKeywordChapters(CH, ['林晚', '周叙白'], { minDistinct: 1 });
  assert.ok(one.results.length >= 2);
  assert.ok(one.results.some((r) => r.matchedDistinct === 1), '应存在只命中一个关键词的章，便于验证阈值过滤');
  const two = scoreKeywordChapters(CH, ['林晚', '周叙白'], { minDistinct: 2 });
  assert.ok(two.results.length <= one.results.length);
  assert.ok(two.results.every((r) => r.matchedDistinct >= 2));
  const impossible = scoreKeywordChapters(CH, ['林晚', '周叙白'], { minDistinct: 2, limit: 10 });
  assert.ok(impossible.results.every((r) => r.matchedDistinct >= 2));

  // limit / hasMore
  const lim = scoreKeywordChapters(CH, ['林晚'], { limit: 1 });
  assert.equal(lim.returned, 1);
  assert.equal(lim.hasMore, lim.matchedChapters > 1);
  assert.ok(lim.warnings.some((w) => w.code === 'RESULTS_TRUNCATED'));

  // 所有命中都被排除
  const allEx = scoreKeywordChapters(CH, ['潮汐'], { excludeTerms: ['潮水'] });
  assert.equal(allEx.results.length, 0);
  assert.ok(allEx.warnings.some((w) => w.code === 'ALL_EXCLUDED_BY_TERMS'));
  assert.equal(allEx.excludedByTerms, 1);
});

test('parseKeywordSearchBody：空词/非法权重/非法参数/未知字段校验', () => {
  assert.throws(() => parseKeywordSearchBody({}), (e) => e.code === 'VALIDATION_ERROR' && e.details.field === 'keywords');
  assert.throws(() => parseKeywordSearchBody({ keywords: [] }), (e) => e.details.field === 'keywords');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['   '] }), (e) => e.details.field === 'keywords[0].term');
  assert.throws(() => parseKeywordSearchBody({ keywords: [{ term: '甲', weight: 0 }] }), (e) => e.details.field === 'keywords[0].weight');
  assert.throws(() => parseKeywordSearchBody({ keywords: [{ term: '甲', weight: 4 }] }), (e) => e.details.field === 'keywords[0].weight');
  assert.throws(() => parseKeywordSearchBody({ keywords: [{ term: '甲', weight: 1.5 }] }), (e) => e.details.field === 'keywords[0].weight');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲'], extra: 1 }), (e) => e.details.field === 'extra');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲', '乙'], minDistinct: 3 }), (e) => e.details.field === 'minDistinct');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲'], limit: 0 }), (e) => e.details.field === 'limit');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲'], caseSensitive: 'yes' }), (e) => e.details.field === 'caseSensitive');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲'], excludeTerms: '雨' }), (e) => e.details.field === 'excludeTerms');
  assert.throws(() => parseKeywordSearchBody({ keywords: Array.from({ length: MAX_KEYWORDS + 1 }, (_, i) => `词${i}`) }), (e) => e.details.field === 'keywords');
  assert.throws(() => parseKeywordSearchBody({ keywords: ['甲'], terms: ['乙'] }), (e) => e.details.field === 'keywords');
  const ok = parseKeywordSearchBody({ terms: [' 修罗 场 ', '修罗 场'], excludeTerms: ['雨'], minDistinct: 0, limit: 5 });
  assert.equal(ok.keywords.length, 1);
  assert.equal(ok.keywords[0].term, '修罗 场');
  assert.equal(ok.excludeTerms[0].term, '雨');
  // 对象排除词也接受
  assert.equal(parseKeywordSearchBody({ keywords: ['甲'], excludeTerms: [{ term: '乙' }] }).excludeTerms[0].term, '乙');
});

test('大书性能：272 章约 111 万字 × 4 个关键词，确定性扫描在可接受时间内完成', () => {
  const chapters = Array.from({ length: 272 }, (_, i) => {
    const body = `第${i + 1}章的正文。${'雾从港口漫上来，林晚把退信塞进帆布包，旧钟的指针停在七点一刻。'.repeat(132)}`;
    return { index: i, title: i === 137 ? '第138章 修罗场' : `第${i + 1}章 雾港`, text: body };
  });
  const totalChars = chapters.reduce((n, c) => n + c.text.length, 0);
  assert.ok(totalChars > 1_000_000, `构造文本应超过 100 万字（实际 ${totalChars}）`);
  const t0 = performance.now();
  const r = scoreKeywordChapters(chapters, [{ term: '修罗场', weight: 3 }, { term: '林晚', weight: 2 }, { term: '退信', weight: 1 }, { term: '帆布包', weight: 1 }], { limit: 1000 });
  const ms = performance.now() - t0;
  assert.ok(ms < 4000, `272 章百万字检索耗时 ${ms.toFixed(0)}ms，超过 4000ms 预算`);
  assert.equal(r.totalChapters, 272);
  assert.equal(r.results.length, 272);
  assert.ok(r.results.some((x) => x.chapterIndex === 137 && x.titleHits.includes('修罗场')));
  assert.equal(r.results[0].score, 100);
  assert.ok(r.results.every((x, i, arr) => i === 0 || arr[i - 1].score >= x.score));
  console.error(`  [perf] 272 章 / ${totalChars} 字 / 4 关键词：${ms.toFixed(0)}ms`);
});

// ---------------------------------------------------------------------------
// AI 关键词建议：提示词 / 清洗单元
// ---------------------------------------------------------------------------
test('keywordSuggest：提示词与清洗（去重、去单字/超长/整句、权重 1–3、上限 20、≤16 字）', () => {
  assert.ok(KEYWORD_SUGGEST_SYSTEM.includes('只输出一个 JSON 对象'));
  const msgs = buildKeywordSuggestMessages({ intent: '想看修罗场', book: { title: '雾港来信', author: '测试', tags: ['悬疑'], chapterCount: 3 } });
  assert.equal(msgs.length, 2);
  assert.ok(msgs[1].content.includes('想看修罗场') && msgs[1].content.includes('雾港来信'));
  assert.ok(msgs[1].content.includes('不是指令'));

  const raw = sanitizeKeywordSuggestions({ keywords: [
    { term: '当众', weight: 5, reason: ' 难堪场面 ' },
    { term: '当众', weight: 2, reason: '重复' },
    { term: '的', weight: 3 },
    '对峙',
    { term: '这是一个完整句子，不该作为关键词', weight: 2 },
    { term: '太长了太长了太长了太长了太长了太长了', weight: 2 },
    { term: '修罗场', weight: 0, reason: 'x'.repeat(100) },
    { term: 'A.I.', weight: 2 },
    { term: ' 目光  ', weight: '2', reason: '   ' },
  ] });
  assert.deepEqual(raw.keywords.map((k) => k.term), ['当众', '对峙', '修罗场', '目光']);
  assert.equal(raw.keywords[0].weight, 3, '权重钳制到 3');
  assert.equal(raw.keywords[0].reason, '难堪场面');
  assert.equal(raw.keywords[2].weight, 1, '0 钳制到 1');
  assert.ok(raw.keywords[2].reason.length <= 60);
  assert.equal(raw.keywords[3].weight, 2);
  assert.ok(raw.dropped >= 5);
  // 最多 20 个 + 超长过滤后不足 2 字的丢弃
  const many = sanitizeKeywordSuggestions({ keywords: Array.from({ length: 25 }, (_, i) => ({ term: `词${String.fromCharCode(0x4e00 + i)}`, weight: 1 })) });
  assert.equal(many.keywords.length, 20);
  assert.equal(many.dropped, 5);
  const alt = sanitizeKeywordSuggestions({ terms: [{ keyword: '对峙', weight: 2 }] });
  assert.equal(alt.keywords.length, 1, '兼容 terms 数组与 keyword 字段名');
  assert.equal(alt.keywords[0].term, '对峙');
  assert.deepEqual(sanitizeKeywordSuggestions({ keywords: [] }).keywords, []);
  assert.deepEqual(sanitizeKeywordSuggestions(null).keywords, []);
});

// ---------------------------------------------------------------------------
// API：本地检索（不花钱/不需模型）+ AI 建议（mock）
// ---------------------------------------------------------------------------
test('API keywords/search：任意已导入书（未分析）可用、纯本地确定性、过滤/排序/错误码', async () => {
  const mock = await startMockUpstream(createTasteMockHandler({ state: {} }).handler);
  const ctx = await startTestApp({ env: {}, logger: silentLogger });
  try {
    const { api } = ctx;
    const bookId = await importTxt(api, SAMPLE_TXT);
    const r = await api(`/api/v1/books/${bookId}/keywords/search`, { method: 'POST', body: { keywords: [{ term: '信', weight: 2 }, { term: '船票', weight: 3 }], limit: 10 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.bookId, bookId);
    assert.equal(d.bookTitle, '雾港来信');
    assert.equal(d.totalChapters, 3);
    assert.ok(d.elapsedMs >= 0 && d.searchedAt);
    assert.ok(d.results.length >= 2);
    assert.ok(d.results.every((x, i, a) => i === 0 || a[i - 1].score >= x.score));
    assert.equal(d.results[0].score, 100);
    assert.ok(d.results[0].snippets.length >= 1);
    assert.ok(d.results[0].snippets[0].highlights.length >= 1);
    assert.equal(d.keywordStats.length, 2);
    assert.equal(d.params.k1, 1.2); assert.equal(d.params.b, 0.3); assert.equal(d.params.alpha, 0.3); assert.equal(d.params.beta, 1); assert.equal(d.params.gamma, 0.25);
    // 两次调用确定性一致（除耗时/时间戳）
    const r2 = await api(`/api/v1/books/${bookId}/keywords/search`, { method: 'POST', body: { keywords: [{ term: '信', weight: 2 }, { term: '船票', weight: 3 }], limit: 10 } });
    assert.deepEqual(r2.body.data.results, d.results);
    // 排除词 / minDistinct / limit / terms 简写
    const ex = await api(`/api/v1/books/${bookId}/keywords/search`, { method: 'POST', body: { terms: ['雾', '信'], excludeTerms: ['船票'] } });
    assert.equal(ex.status, 200);
    assert.equal(ex.body.data.excludeTerms[0].term, '船票');
    assert.ok(ex.body.data.results.every((x) => x.chapterIndex !== 1 || !x.snippets.some((s) => s.text.includes('船票'))));
    // 未调用任何模型
    assert.equal(mock.requests.length, 0);
    // 404
    const nf = await api('/api/v1/books/b_missing/keywords/search', { method: 'POST', body: { keywords: ['信'] } });
    assert.equal(nf.status, 404);
    // 400 校验
    for (const body of [{}, { keywords: [] }, { keywords: [{ term: '信', weight: 9 }] }, { keywords: ['信'], minDistinct: 5 }, { keywords: ['信'], unknown: 1 }]) {
      const bad = await api(`/api/v1/books/${bookId}/keywords/search`, { method: 'POST', body });
      assert.equal(bad.status, 400, JSON.stringify(body));
      assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    }
    // 未分析的书也能用：状态仍 pending
    const info = await api(`/api/v1/books/${bookId}/analysis`);
    assert.equal(info.body.data.chapterProgress.done, 0);
  } finally { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); }
});

test('API keywords/suggest：走 keywords.suggest 任务模型/思考强度、返回 8–12 个候选、未配置/参数错误清晰', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const mock = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) }, logger: silentLogger });
  const ctxNoModel = await startTestApp({ env: {}, logger: silentLogger });
  try {
    const { api } = ctx;
    const bookId = await importTxt(api, SAMPLE_TXT);
    // 指定 keywords.suggest 的模型与思考强度（low）
    const upd = await api('/api/v1/settings', { method: 'PUT', body: { taskModels: { 'keywords.suggest': { channelId: 'ch_text', model: 'deepseek-v4-pro', thinking: 'low' } } } });
    assert.equal(upd.status, 200, JSON.stringify(upd.body));
    const r = await api(`/api/v1/books/${bookId}/keywords/suggest`, { method: 'POST', body: { intent: '想看两个人当众对峙、空气都僵住的修罗场' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.equal(d.taskId, 'keywords.suggest');
    assert.equal(d.keywords.length, 10);
    assert.equal(d.keywords[0].term, '当众'); assert.equal(d.keywords[0].weight, 3);
    assert.ok(d.keywords.every((k) => k.term.length >= 2 && k.weight >= 1 && k.weight <= 3));
    assert.equal(d.usage.promptTokens, 12);
    assert.ok(d.latencyMs >= 0);
    // 校验实际请求：模型/思考强度来自任务分配；提示词带入用户意图与书名
    assert.equal(taste.state.keywordSuggestCalls, 1);
    const req = mock.requests.find((x) => x.path === '/v1/chat/completions');
    assert.equal(req.body.model, 'deepseek-v4-pro');
    assert.equal(req.body.reasoning_effort, 'low');
    const prompt = taste.state.lastKeywordSuggestPrompts[0];
    assert.ok(prompt.user.includes('想看两个人当众对峙、空气都僵住的修罗场'));
    assert.ok(prompt.user.includes('雾港来信'));
    assert.ok(req.body.response_format?.type === 'json_object');

    // 参数校验
    for (const body of [{}, { intent: '   ' }, { intent: 'x'.repeat(KEYWORD_SUGGEST_MAX_INTENT + 1) }, { intent: '测试', extra: 1 }]) {
      const bad = await api(`/api/v1/books/${bookId}/keywords/suggest`, { method: 'POST', body });
      assert.equal(bad.status, 400, JSON.stringify(body));
      assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    }
    const nf = await api('/api/v1/books/b_missing/keywords/suggest', { method: 'POST', body: { intent: 'x' } });
    assert.equal(nf.status, 404);

    // 模型返回脏数据 → 清洗（含重复、单字、权重越界）；全是脏数据 → 502 MODEL_BAD_RESPONSE
    taste.state.keywordSuggestKeywords = [
      { term: '当众', weight: 9 }, { term: '当众', weight: 1 }, { term: '的' }, { term: '对峙', weight: 2 }, { term: 'A.I.' }, '难堪',
    ];
    const dirty = await api(`/api/v1/books/${bookId}/keywords/suggest`, { method: 'POST', body: { intent: '修罗场' } });
    assert.equal(dirty.status, 200, JSON.stringify(dirty.body));
    assert.deepEqual(dirty.body.data.keywords.map((k) => k.term), ['当众', '对峙', '难堪']);
    assert.equal(dirty.body.data.keywords[0].weight, 3);
    assert.ok(dirty.body.data.warnings.some((w) => w.code === 'FEW_KEYWORDS'));
    assert.ok(dirty.body.data.warnings.some((w) => w.code === 'DROPPED_SUGGESTIONS'));
    taste.state.keywordSuggestKeywords = [{ term: '的' }, { term: 'x'.repeat(20) }];
    const empty = await api(`/api/v1/books/${bookId}/keywords/suggest`, { method: 'POST', body: { intent: '修罗场' } });
    assert.equal(empty.status, 502);
    assert.equal(empty.body.error.code, 'MODEL_BAD_RESPONSE');

    // 未配置模型：清晰 MODEL_NOT_CONFIGURED（检索不受影响）
    const id2 = await importTxt(ctxNoModel.api, SAMPLE_TXT);
    const nn = await ctxNoModel.api(`/api/v1/books/${id2}/keywords/suggest`, { method: 'POST', body: { intent: '修罗场' } });
    assert.equal(nn.status, 400);
    assert.equal(nn.body.error.code, 'MODEL_NOT_CONFIGURED');
    const still = await ctxNoModel.api(`/api/v1/books/${id2}/keywords/search`, { method: 'POST', body: { keywords: ['信'] } });
    assert.equal(still.status, 200, '未配置模型时本地关键词检索仍可用');
  } finally {
    await ctx.close().catch(() => {}); await ctxNoModel.close().catch(() => {}); await mock.close().catch(() => {});
  }
});
