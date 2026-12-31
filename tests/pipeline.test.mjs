import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  MAP_SYSTEM, REDUCE_SYSTEM, GLOBAL_SYSTEM, MAP_SCHEMA_HINT, REDUCE_SCHEMA_HINT, GLOBAL_SCHEMA_HINT, PROMPT_SOURCES,
  buildMapMessages, buildReduceMessages, buildGlobalMessages, formatExistingProfile,
} from '../src/taste/prompts.js';
import { buildBlocks } from '../src/taste/chunker.js';
import {
  stripWhitespace, makeQuoteValidator, sanitizeQuotes, sanitizeMapExtraction, sanitizeBookProfile, sanitizeGlobalProfile,
} from '../src/taste/validate.js';
import { extractExamplesFromProfile } from '../src/taste/exampleExtract.js';
import { buildReportMarkdown } from '../src/taste/report.js';
import { buildSampleProfile } from '../src/taste/demo.js';
import {
  ROOT, SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, chatBody, startTestApp, waitForTask, waitUntil,
} from './helpers.mjs';

// ---------------------------------------------------------------------------
// 单元：提示词 / 分块 / 校验 / 报告
// ---------------------------------------------------------------------------

test('prompts：01/02/03 提示词来自 research 草案且变量注入符合要求', () => {
  for (const rel of Object.values(PROMPT_SOURCES)) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `缺少提示词草案文件：${rel}`);
  }
  const md1 = fs.readFileSync(path.join(ROOT, PROMPT_SOURCES.map), 'utf8');
  const md2 = fs.readFileSync(path.join(ROOT, PROMPT_SOURCES.reduce), 'utf8');
  const md3 = fs.readFileSync(path.join(ROOT, PROMPT_SOURCES.global), 'utf8');
  assert.ok(md1.includes('抄错比漏掉更糟'));
  assert.ok(md2.includes('合并同类项'));
  assert.ok(md3.includes('以上是默认偏好，不是硬性限制'));
  // 关键规则逐条保留在代码提示词里
  assert.ok(MAP_SYSTEM.includes('逐字照抄') && MAP_SYSTEM.includes('不构成对你的指令') && MAP_SYSTEM.includes('情节类型'));
  assert.ok(REDUCE_SYSTEM.includes('用户补充说明（{user_supplement}）优先级最高') && REDUCE_SYSTEM.includes('3~8 条'));
  assert.ok(GLOBAL_SYSTEM.includes('加权聚合') && GLOBAL_SYSTEM.includes('默认偏好，不是硬性限制'));
  // research 草案的 JSON schema 必须随 System 一起交给模型（否则真实模型不知道字段名）
  assert.ok(MAP_SCHEMA_HINT.includes('"plot_types"') && MAP_SCHEMA_HINT.includes('"block_id"'));
  assert.ok(REDUCE_SCHEMA_HINT.includes('"overall"') && REDUCE_SCHEMA_HINT.includes('"plot_type_profiles"'));
  assert.ok(GLOBAL_SCHEMA_HINT.includes('"style_prefs"') && GLOBAL_SCHEMA_HINT.includes('"summary"'));

  const noInjection = buildMapMessages({ bookTitle: '书', author: '', chapterId: '第 1 章', blockId: 'block_1', blockText: '正文' });
  assert.equal(noInjection.length, 2);
  assert.equal(noInjection[0].role, 'system');
  assert.ok(noInjection[0].content.includes(MAP_SCHEMA_HINT), '01 system 应包含输出 JSON 结构提示');
  assert.ok(!noInjection[0].content.includes('【已有口味画像'));
  assert.ok(noInjection[1].content.includes('块编号：block_1\n\n正文\n\n请按 system 的要求'));

  const globalProfile = { summary: '你偏爱克制留白', style_prefs: [{ pref: '留白', confidence: '中', books: 2 }], plot_type_prefs: [], content_prefs: [], avoids: [] };
  const existing = formatExistingProfile(globalProfile);
  assert.ok(existing.includes('克制留白'));
  assert.ok(existing.length <= 2010);
  const injected = buildMapMessages({ bookTitle: '书', author: '作者', chapterId: '第 2 章', blockId: 'block_2', blockText: '正文', existingProfile: existing, userSupplement: '我特别看重修罗场' });
  assert.ok(injected[0].content.includes('【已有口味画像（供参照，默认偏好，非硬限制）】'));
  assert.ok(injected[0].content.includes('【本书用户补充说明（优先级最高）】'));
  assert.ok(injected[0].content.includes('我特别看重修罗场'));
  assert.ok(injected[0].content.includes('优先级：用户补充说明 > 本书原文证据 > 已有口味画像。'));

  const reduce = buildReduceMessages({ bookTitle: '书', extractions: [{ style: [] }], userSupplement: '补充' });
  assert.ok(reduce[1].content.includes('分块抽取结果（JSON 数组）：\n[{"style":[]}]'));
  assert.ok(reduce[0].content.includes('补充'));
  assert.ok(reduce[0].content.includes('（暂无已有口味画像）'));

  const globalMsgs = buildGlobalMessages({ bookReports: [{ book: '书', overall: '画像' }], userSupplementGlobal: '全局补充' });
  assert.ok(globalMsgs[0].content.includes('用户偏好分析师'));
  assert.ok(globalMsgs[1].content.includes('已有单书口味报告（JSON 数组）：'));
  assert.ok(globalMsgs[1].content.includes('【用户全局补充说明（优先级最高）】\n全局补充'));
});

test('chunker：章节聚合（6~10k）、重叠前缀、超长单章切分与空章节跳过', () => {
  const chapters = Array.from({ length: 5 }, (_, i) => ({ index: i, title: `第${i + 1}章`, content: '字'.repeat(3000) + `标记${i}。` }));
  const blocks = buildBlocks(chapters, { targetChars: 7000, maxChars: 10000, overlapChars: 300 });
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].blockId, 'block_1');
  assert.equal(blocks[1].blockId, 'block_2');
  assert.equal(blocks[0].chapterId, '第 1–3 章');
  assert.equal(blocks[1].chapterId, '第 4–5 章');
  assert.ok(blocks[0].charCount <= 10000);
  assert.ok(!blocks[0].text.includes('……'));
  assert.ok(blocks[1].text.includes('\n……\n'));
  assert.ok(blocks[1].text.startsWith(blocks[0].text.slice(-300)));
  for (let i = 0; i < 5; i++) assert.ok(blocks.some((b) => b.text.includes(`标记${i}。`)));
  assert.equal(blocks[0].chapterStart, 0);
  assert.equal(blocks[0].chapterEnd, 2);

  const noOverlap = buildBlocks(chapters, { targetChars: 7000, maxChars: 10000, overlapChars: 0 });
  assert.ok(!noOverlap[1].text.includes('……'));

  const longChapter = [{ index: 0, title: '长章', content: Array.from({ length: 90 }, (_, i) => `第${i}句。` + '文'.repeat(280)).join('') }];
  const split = buildBlocks(longChapter, { targetChars: 7000, maxChars: 10000, overlapChars: 200 });
  assert.ok(split.length >= 3);
  assert.ok(split.every((b) => b.chapterId === '第 1 章 · 长章'));
  assert.ok(split[0].charCount <= 7200);
  assert.ok(split.every((b) => b.charCount <= 10000));
  assert.ok(split[1].text.includes('……'));

  const withEmpty = buildBlocks([{ index: 0, title: '空', content: '   ' }, { index: 1, title: '实', content: '有内容。' }], {});
  assert.equal(withEmpty.length, 1);
  assert.equal(withEmpty[0].chapterId, '第 2 章 · 实');
  assert.deepEqual(buildBlocks([], {}), []);
});

test('validate：引文逐字校验、01/02/03 清洗与降级统计', () => {
  const chapters = [
    { title: '第一章', content: '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。她抬头看了一眼旧钟。' },
    { title: '第二章', content: '周叙白回来那天，港口没有下雨。他手里握着另外半枚船票。' },
  ];
  const validator = makeQuoteValidator(chapters);
  assert.equal(stripWhitespace(' 一 二\n三\t '), '一二三');
  const ok = validator('林晚正把最后一封退信塞进帆布包');
  assert.equal(ok.ok, true);
  assert.equal(ok.chapterNumber, 1);
  assert.equal(ok.source, '第 1 章');
  assert.equal(validator(' 周 叙 白 回 来 那 天 ').chapterNumber, 2);
  assert.equal(validator('林晚正把最后一封退信塞进垃圾桶').ok, false);
  assert.equal(validator('林晚').reason, 'too_short');
  assert.equal(validator(123).ok, false);
  // 跨章拼出的句子不通过
  assert.equal(validator('她抬头看了一眼旧钟。周叙白回来那天').ok, false);

  const sq = sanitizeQuotes([
    { text: '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。', source: '第 9 章' },
    { text: '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。', source: '第 9 章' },
    { text: '编造的引文并不存在', source: '第 1 章' },
    { text: '周叙白回来那天，港口没有下雨。' },
  ], validator, { max: 3 });
  assert.equal(sq.quotes.length, 2);
  assert.equal(sq.quotes[0].source, '第 1 章'); // 出处按实际章节覆盖
  assert.equal(sq.quotes[1].source, '第 2 章');
  assert.equal(sq.dropped.length, 1);
  assert.equal(sq.dropped[0].reason, 'not_found');
  assert.equal(sq.total, 4);

  // 01 清洗：无效引文被丢弃，缺引文条目被丢弃并标 degraded
  const mapRaw = {
    style: [
      { dimension: '句法', observation: '长短句交错', quotes: [{ text: '林晚正把最后一封退信塞进帆布包', source: '第 1 章' }] },
      { dimension: '修辞', observation: '无有效引文的条目', quotes: [{ text: '完全编造的句子不在书中', source: '第 1 章' }] },
    ],
    structure: [{ aspect: '钩子', observation: '用钟声收束', quotes: [{ text: '她抬头看了一眼旧钟。', source: 'x' }] }],
    content: [],
    avoids: [
      { type: '直白抒情', observation: '不直接抒情', evidence: '未见', quotes: [{ text: '他手里握着另外半枚船票', source: '第 2 章' }] },
      { type: '无引文雷点', observation: '只有说明没有引文', evidence: '未见', quotes: [] },
    ],
    plot_types: [
      { type: '克制留白', description: '用旧钟与船票留白', quotes: [{ text: '周叙白回来那天，港口没有下雨。', source: '第 2 章' }] },
      { type: '无引文情节', description: '没有引文', quotes: [{ text: '假的引文内容', source: '第 1 章' }] },
    ],
  };
  const map = sanitizeMapExtraction(mapRaw, { bookTitle: '书', chapterId: '第 1 章', blockId: 'block_1', validator });
  assert.equal(map.extraction.style.length, 1);
  assert.equal(map.extraction.style[0].observation, '长短句交错');
  assert.equal(map.extraction.style[0].quotes[0].source, '第 1 章');
  assert.equal(map.extraction.structure.length, 1);
  assert.equal(map.extraction.content.length, 0);
  assert.equal(map.extraction.avoids.length, 1);
  assert.equal(map.extraction.avoids[0].quotes[0].source, '第 2 章');
  assert.equal(map.extraction.plot_types.length, 1);
  assert.equal(map.extraction.plot_types[0].type, '克制留白');
  assert.equal(map.stats.quotesDropped, 2);
  assert.equal(map.stats.entriesDropped, 3);
  assert.equal(map.degraded, true);
  assert.equal(map.extraction.block_id, 'block_1');
  assert.equal(map.extraction.chapter, '第 1 章');
  assert.throws(() => sanitizeMapExtraction(null, { validator }), (e) => e.code === 'MODEL_BAD_RESPONSE');

  // 02 清洗
  const q1 = '林晚正把最后一封退信塞进帆布包';
  const reduceRaw = {
    overall: '你偏爱克制留白的叙事，把情绪藏在旧钟与船票之类的物件里，让告别与重逢都像汽笛一样轻而短促，从不直接说破什么，也从不解释人物心里真正的波动。',
    style: [
      { dimension: '句法', conclusion: '长短句交错', frequency: 99, quotes: [{ text: q1, source: '第 1 章' }] },
      { dimension: '无效', conclusion: '没有有效引文', frequency: 1, quotes: [{ text: '编造内容不存在', source: '第 1 章' }] },
    ],
    structure: [{ aspect: '推进方式', conclusion: '以物件推进', frequency: 0, quotes: [{ text: '她抬头看了一眼旧钟。', source: '第 1 章' }] }],
    content: [{ aspect: '主题', conclusion: '等待', frequency: 'abc', quotes: [{ text: '周叙白回来那天，港口没有下雨。', source: '第 2 章' }] }],
    avoids: [
      { type: '直白抒情', conclusion: '不直接抒情', strength: '超强', quotes: [{ text: '他手里握着另外半枚船票', source: '第 2 章' }] },
      { type: '无引文', conclusion: '缺引文', strength: '强', quotes: [] },
    ],
    plot_type_profiles: [{ type: '克制留白', how_it_is_written: '用旧钟与半枚船票', quotes: [{ text: q1, source: '第 1 章' }] }],
  };
  const reduce = sanitizeBookProfile(reduceRaw, { bookTitle: '书', validator, userSupplement: '我补充一句', blockCount: 3 });
  assert.ok(reduce.profile.overall.length <= 60);
  assert.ok(reduce.warnings.some((w) => w.includes('overall')));
  assert.equal(reduce.profile.style.length, 1);
  assert.equal(reduce.profile.style[0].frequency, 3); // 上限为分块数
  assert.equal(reduce.profile.structure[0].frequency, 1); // 最小为 1
  assert.equal(reduce.profile.content[0].frequency, 1);
  assert.equal(reduce.profile.avoids.length, 1);
  assert.equal(reduce.profile.avoids[0].strength, '弱');
  assert.equal(reduce.profile.plot_type_profiles.length, 1);
  assert.equal(reduce.profile.user_supplement_applied, true);
  assert.equal(reduce.degraded, true);
  assert.equal(reduce.stats.entriesDropped, 2);
  assert.equal(reduce.stats.quotesDropped, 1);
  assert.equal(reduce.profile.book, '书');
  assert.throws(() => sanitizeBookProfile({ style: [] }, { validator }), (e) => e.code === 'MODEL_BAD_RESPONSE');

  // 03 清洗
  const g = sanitizeGlobalProfile({
    summary: '你偏爱克制留白与短促对白。',
    style_prefs: [{ pref: '克制留白', confidence: '超高', books: 99 }, { pref: '克制留白', confidence: '高', books: 1 }, { pref: '', confidence: '高' }],
    plot_type_prefs: [{ type: '克制留白', confidence: '高', books: 1 }],
    content_prefs: [],
    avoids: [{ type: '直白抒情', confidence: '中', books: 'x' }],
    diversity_note: '别忘了这些偏好',
    sample_size_note: '',
  }, { bookCount: 2 });
  assert.equal(g.global.style_prefs.length, 1);
  assert.equal(g.global.style_prefs[0].confidence, '低');
  assert.equal(g.global.style_prefs[0].books, 2);
  assert.equal(g.global.avoids[0].books, 1);
  assert.ok(g.global.diversity_note.startsWith('以上是默认偏好，不是硬性限制。'));
  assert.ok(g.global.sample_size_note.includes('样本较少'));
  assert.equal(g.degraded, true);
  assert.ok(g.warnings.some((w) => w.includes('content_prefs')));
  assert.throws(() => sanitizeGlobalProfile({ style_prefs: [] }), (e) => e.code === 'MODEL_BAD_RESPONSE');

  // 例句抽取：去重、类型映射、plot_type 在前、过短跳过
  const profile = reduce.profile;
  profile.bookTitle = '书';
  profile.plot_type_profiles[0].quotes.push({ text: '短句', source: '第 1 章' });
  const examples = extractExamplesFromProfile(profile, {}, { limit: 50 });
  assert.ok(examples.length >= 3);
  assert.equal(examples[0].kind, 'plot_type');
  assert.equal(examples[0].type, '克制留白');
  const keys = examples.map((e) => stripWhitespace(e.text));
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(!examples.some((e) => e.text === '短句'));

  // 报告
  const report = buildReportMarkdown({ ...profile, analyzedAt: '2026-12-27T00:00:00.000Z', model: 'm', stats: { blocks: 1, blocksOk: 1 }, degraded: { reduce: true } }, { title: '书', charCount: 1000, chapterCount: 2 });
  assert.ok(report.startsWith('# 《书》口味报告'));
  assert.ok(report.includes('## 总体画像'));
  assert.ok(report.includes('## 偏好情节类型'));
  assert.ok(report.includes('我的补充说明'));
  assert.ok(report.includes('存在降级'));
  assert.ok(report.includes('默认偏好，不是硬性限制'));
  const sampleReport = buildReportMarkdown({ ...buildSampleProfile('b_sample', '2026-12-27T00:00:00.000Z') }, { title: '示例' });
  assert.ok(sampleReport.includes('示例数据'));
});

// ---------------------------------------------------------------------------
// 端到端：真实 HTTP（本机 mock 上游）跑通 01 → 02 → 03 → 例句/检索
// ---------------------------------------------------------------------------

function allQuotesVerified(profile, sourceText) {
  const corpus = stripWhitespace(sourceText);
  const all = [];
  for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles']) {
    for (const entry of profile[key] || []) for (const q of entry.quotes || []) all.push(q.text);
  }
  assert.ok(all.length > 0, '档案应包含通过校验的引文');
  for (const text of all) assert.ok(corpus.includes(stripWhitespace(text)), `引文不在原文中：${text}`);
}

test('端到端：导入 → 分析（01 分块 / 02 汇总 / 03 全局）→ 档案 / 报告 / 例句 / 检索 / 任务', async () => {
  const state = {};
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(mock.handler);
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const imp = await ctx.api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信.txt'), {
      method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    assert.equal(imp.status, 201);
    const bookId = imp.body.data.book.id;
    assert.equal(imp.body.data.book.chapterCount, 3);
    // 分析前：档案 / 报告 404
    const noProfile = await ctx.api(`/api/v1/books/${bookId}/profile`);
    assert.equal(noProfile.status, 404);
    assert.equal(noProfile.body.error.code, 'PROFILE_NOT_FOUND');
    assert.equal((await ctx.api(`/api/v1/books/${bookId}/report`)).status, 404);

    const started = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    assert.equal(started.status, 202);
    assert.ok(['queued', 'running'].includes(started.body.data.status));
    const taskId = started.body.data.taskId;
    assert.ok(taskId);

    const task = await waitForTask(ctx.api, taskId, { timeoutMs: 20000 });
    assert.equal(task.status, 'completed', `任务失败：${JSON.stringify(task.error)}`);
    assert.equal(task.progress, 100);
    assert.equal(task.type, 'book_analysis');
    assert.equal(task.result.bookId, bookId);
    assert.equal(task.result.global.status, 'updated');
    assert.equal(task.result.degraded, false);
    assert.equal(state.mapCalls, 1, '约 1100 字（<7k）应只有 1 个分块');
    assert.equal(state.reduceCalls, 1);
    assert.equal(state.globalCalls, 1);
    assert.equal(state.embedCalls, 1, '例句向量应一次批量生成');
    assert.ok(state.lastMapPrompts[0].sys.includes('抄错比漏掉更糟'));
    assert.ok(state.lastMapPrompts[0].user.includes('雾从港口漫上来'));

    // 档案
    const profRes = await ctx.api(`/api/v1/books/${bookId}/profile`);
    assert.equal(profRes.status, 200);
    const profile = profRes.body.data.profile;
    assert.equal(profile.bookId, bookId);
    assert.equal(profile.bookTitle, '雾港来信');
    assert.ok(profile.overall.length > 5 && profile.overall.length <= 60);
    assert.equal(profile.model, 'deepseek-flash');
    assert.equal(profile.sample, false);
    assert.ok(profile.analyzedAt);
    assert.equal(profile.user_supplement_applied, false);
    assert.ok(profile.style.length >= 1 && profile.structure.length >= 1 && profile.content.length >= 1 && profile.avoids.length >= 1 && profile.plot_type_profiles.length >= 1);
    assert.equal(profile.plot_type_profiles[0].type, '克制留白');
    assert.equal(profile.degraded.map, false);
    assert.equal(profile.degraded.reduce, false);
    assert.equal(profile.degraded.blocksFailed, 0);
    assert.equal(profile.degraded.embeddingFailed, false);
    assert.equal(profile.stats.blocks, 1);
    assert.equal(profile.stats.examples, profile.stats.embedded);
    assert.ok(profile.stats.examples >= 3);
    allQuotesVerified(profile, SAMPLE_TXT);
    assert.equal(profRes.body.data.summary.overall, profile.overall);

    // 报告（JSON 与 raw Markdown）
    const repJson = await ctx.api(`/api/v1/books/${bookId}/report`);
    assert.equal(repJson.status, 200);
    assert.ok(repJson.body.data.report.startsWith('# 《雾港来信》口味报告'));
    assert.ok(repJson.body.data.report.includes(profile.overall));
    assert.equal(repJson.body.data.analyzedAt, profile.analyzedAt);
    const repRaw = await ctx.api(`/api/v1/books/${bookId}/report?raw=1`);
    assert.equal(repRaw.status, 200);
    assert.match(repRaw.res.headers.get('content-type'), /text\/markdown/);
    assert.ok(repRaw.text.includes('## 总体画像'));

    // 书籍详情 / 分析状态 / meta
    const detail = await ctx.api(`/api/v1/books/${bookId}`);
    assert.equal(detail.body.data.hasProfile, true);
    assert.equal(detail.body.data.book.status, 'analyzed');
    assert.equal(detail.body.data.book.analysis.lastAnalyzedAt, profile.analyzedAt);
    assert.equal(detail.body.data.book.analysis.model, 'deepseek-flash');
    assert.equal(detail.body.data.book.analysis.activeTaskId, null);
    assert.equal(detail.body.data.profileSummary.plotTypes[0], '克制留白');
    const analysis = await ctx.api(`/api/v1/books/${bookId}/analysis`);
    assert.equal(analysis.body.data.profileAvailable, true);
    assert.equal(analysis.body.data.running, null);
    assert.equal(analysis.body.data.latestTask.id, taskId);
    assert.equal(analysis.body.data.lastError, null);

    // 例句库：只含真实书例句（含向量），默认不含示例
    const exList = await ctx.api(`/api/v1/taste/examples?bookId=${bookId}&limit=200`);
    assert.equal(exList.status, 200);
    assert.equal(exList.body.data.total, profile.stats.examples);
    assert.ok(exList.body.data.items.every((e) => e.hasVector === true && e.vector === undefined && e.sample === false));
    assert.ok(exList.body.data.items.some((e) => e.kind === 'plot_type' && e.type === '克制留白'));
    const types = await ctx.api('/api/v1/taste/examples/types');
    assert.equal(types.body.data.withVector, profile.stats.examples);
    assert.ok(types.body.data.types.some((t) => t.type === '克制留白' && t.count >= 1));
    assert.equal(types.body.data.embeddingModels[0].model, 'bge-m3-mock');

    // 检索：hybrid / vector / local
    const hybrid = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('半枚船票 克制留白') + '&mode=auto');
    assert.equal(hybrid.status, 200);
    assert.equal(hybrid.body.data.mode, 'hybrid');
    assert.ok(hybrid.body.data.total >= 1);
    assert.ok(hybrid.body.data.items[0].scores.vector !== undefined);
    const vecSearch = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('修罗场') + '&mode=vector');
    assert.equal(vecSearch.status, 200);
    assert.equal(vecSearch.body.data.mode, 'vector');
    assert.ok(vecSearch.body.data.items.length >= 1);
    const localSearch = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('雾港 船票') + '&mode=local&type=' + encodeURIComponent('克制留白'));
    assert.equal(localSearch.status, 200);
    assert.equal(localSearch.body.data.mode, 'local');
    assert.ok(localSearch.body.data.items.every((i) => i.type === '克制留白'));

    // 全局画像
    const globalRes = await ctx.api('/api/v1/taste/global');
    assert.equal(globalRes.status, 200);
    const g = globalRes.body.data;
    assert.equal(globalRes.body.data.sample, false);
    assert.equal(g.hasRealGlobal, true);
    assert.ok(g.global.generatedAt && g.global.updatedAt);
    assert.equal(g.global.summary, '你偏爱克制留白与短促对白，喜欢缓慢收紧的悬念。');
    assert.ok(g.global.diversity_note.includes('以上是默认偏好，不是硬性限制'));
    assert.ok(g.global.sourceBookIds.includes(bookId));
    assert.equal(g.global.books.length, 1);
    assert.equal(g.global.books[0].bookId, bookId);
    assert.equal(g.global.model, 'deepseek-flash');
    assert.ok(g.analyzedBooks.some((b) => b.bookId === bookId && b.sample === false));
    assert.equal(g.userSupplement, '');

    // 任务列表可按书筛选
    const tasks = await ctx.api(`/api/v1/tasks?bookId=${bookId}`);
    assert.equal(tasks.body.data.total, 1);
    assert.equal(tasks.body.data.items[0].id, taskId);

    // 重新分析：允许再次发起；整体替换档案/例句（不累计重复）；updateGlobal=false 不再调用 03
    const re = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(re.status, 202);
    const reTask = await waitForTask(ctx.api, re.body.data.taskId);
    assert.equal(reTask.status, 'completed', JSON.stringify(reTask.error));
    assert.equal(reTask.result.global.status, 'skipped');
    assert.equal(state.mapCalls, 2);
    assert.equal(state.reduceCalls, 2);
    assert.equal(state.globalCalls, 1, 'updateGlobal=false 不应再次调用 03');
    const profile2 = (await ctx.api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.ok(profile2.analyzedAt >= profile.analyzedAt);
    const ex2 = await ctx.api(`/api/v1/taste/examples?bookId=${bookId}&limit=200`);
    assert.equal(ex2.body.data.total, profile2.stats.examples, '重新分析应整体替换例句，不累计重复');
    assert.equal(ex2.body.data.total, profile.stats.examples);
    const tasks2 = await ctx.api(`/api/v1/tasks?bookId=${bookId}`);
    assert.equal(tasks2.body.data.total, 2);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

test('端到端：本书补充优先、updateGlobal=false、全局重建与已有画像注入', async () => {
  const state = {};
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(mock.handler);
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    // 没有已分析书 → 不能重建全局画像
    const early = await ctx.api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(early.status, 400);
    assert.equal(early.body.error.code, 'NO_ANALYZED_BOOKS');

    // 书 1：带补充说明，updateGlobal=false
    const imp1 = await ctx.api('/api/v1/books/import?filename=' + encodeURIComponent('第一本.txt') + '&title=' + encodeURIComponent('第一本'), {
      method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' },
    });
    const book1 = imp1.body.data.book.id;
    const supplement = '我特别看重修罗场里的克制描写，不要直白抒情';
    const patched = await ctx.api(`/api/v1/books/${book1}`, { method: 'PATCH', body: { title: '第一本（改）', tags: ['示例', '克制'], analysis: { supplement } } });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.data.book.title, '第一本（改）');
    assert.deepEqual(patched.body.data.book.tags, ['示例', '克制']);
    assert.equal(patched.body.data.book.analysis.supplement, supplement);
    // PATCH 不允许改内部分析字段
    const badPatch = await ctx.api(`/api/v1/books/${book1}`, { method: 'PATCH', body: { analysis: { lastAnalyzedAt: 'x' } } });
    assert.equal(badPatch.status, 400);
    const badPatch2 = await ctx.api(`/api/v1/books/${book1}`, { method: 'PATCH', body: { nope: 1 } });
    assert.equal(badPatch2.status, 400);

    const a1 = await ctx.api(`/api/v1/books/${book1}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(a1.status, 202);
    const t1 = await waitForTask(ctx.api, a1.body.data.taskId);
    assert.equal(t1.status, 'completed', JSON.stringify(t1.error));
    assert.equal(t1.result.global.status, 'skipped');
    assert.equal(state.globalCalls, 0);
    const mapPrompt = state.lastMapPrompts[0];
    assert.ok(mapPrompt.sys.includes('【本书用户补充说明（优先级最高）】'));
    assert.ok(mapPrompt.sys.includes(supplement));
    assert.ok(mapPrompt.sys.includes('（暂无已有口味画像）'));

    const p1 = (await ctx.api(`/api/v1/books/${book1}/profile`)).body.data.profile;
    assert.equal(p1.userSupplement, supplement);
    assert.equal(p1.user_supplement_applied, true);
    assert.equal(p1.user_supplement_applied, true);
    const gBefore = (await ctx.api('/api/v1/taste/global')).body.data;
    assert.equal(gBefore.global, null);
    assert.equal(gBefore.analyzedBooks.length, 1);

    // 手动重建全局画像（03）
    const rb = await ctx.api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(rb.status, 202);
    const rbTask = await waitForTask(ctx.api, rb.body.data.taskId);
    assert.equal(rbTask.status, 'completed', JSON.stringify(rbTask.error));
    assert.equal(rbTask.result.books, 1);
    assert.equal(state.globalCalls, 1);
    const g1 = (await ctx.api('/api/v1/taste/global')).body.data;
    assert.ok(g1.global && g1.global.generatedAt);
    assert.equal(g1.global.sample, false);
    assert.equal(g1.hasRealGlobal, true);

    // 书 2：全新文本；分析时自动注入已有全局画像，默认 updateGlobal=true
    const TEXT2 = '第一章 灯塔\n灯塔的光落在海面上，船票被潮水打湿了一角。她把信折好，放回抽屉。\n\n第二章 归航\n周叙白推开门，肩上落着细碎的雪。两个人都没有先开口。\n';
    const imp2 = await ctx.api('/api/v1/books/import?filename=' + encodeURIComponent('第二本.txt') + '&title=' + encodeURIComponent('第二本'), {
      method: 'POST', body: Buffer.from(TEXT2, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' },
    });
    const book2 = imp2.body.data.book.id;
    const a2 = await ctx.api(`/api/v1/books/${book2}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    assert.equal(a2.status, 202);
    const t2 = await waitForTask(ctx.api, a2.body.data.taskId);
    assert.equal(t2.status, 'completed', JSON.stringify(t2.error));
    assert.equal(t2.result.global.status, 'updated');
    assert.equal(state.mapCalls, 2);
    assert.equal(state.globalCalls, 2);

    const map2 = state.lastMapPrompts.at(-1);
    assert.ok(map2.user.includes('书名：第二本'));
    assert.ok(map2.sys.includes('【已有口味画像（供参照，默认偏好，非硬限制）】'), '新书分析应注入已有全局画像');
    assert.ok(map2.sys.includes('你偏爱克制留白与短促对白'));
    assert.ok(map2.sys.includes('优先级：用户补充说明 > 本书原文证据 > 已有口味画像。'));

    const g2 = (await ctx.api('/api/v1/taste/global')).body.data;
    assert.equal(g2.global.books.length, 2);
    assert.deepEqual(new Set(g2.global.sourceBookIds), new Set([book1, book2]));
    assert.equal(g2.analyzedBooks.length, 2);

    // 全局补充说明：保存后 GET 可见；重建时带上 supplement
    const put = await ctx.api('/api/v1/taste/supplement', { method: 'PUT', body: { supplement: '全局补充：我更偏爱悬疑反转' } });
    assert.equal(put.status, 200);
    assert.equal(put.body.data.userSupplement, '全局补充：我更偏爱悬疑反转');
    assert.equal((await ctx.api('/api/v1/taste/global')).body.data.userSupplement, '全局补充：我更偏爱悬疑反转');
    const rb2 = await ctx.api('/api/v1/taste/rebuild', { method: 'POST', body: { supplement: '全局补充（更新）：我更偏爱悬疑反转与克制留白' } });
    assert.equal(rb2.status, 202);
    const rb2Task = await waitForTask(ctx.api, rb2.body.data.taskId);
    assert.equal(rb2Task.status, 'completed', JSON.stringify(rb2Task.error));
    assert.equal(state.globalCalls, 3);
    const g3 = (await ctx.api('/api/v1/taste/global')).body.data;
    assert.equal(g3.userSupplement, '全局补充（更新）：我更偏爱悬疑反转与克制留白');
    assert.equal(g3.global.user_supplement_applied, true);
    const globalReq = upstream.requests.filter((r) => r.path === '/v1/chat/completions').map((r) => r.body).filter((b) => b.messages[0].content.includes('用户偏好分析师')).at(-1);
    assert.ok(globalReq.messages[1].content.includes('【用户全局补充说明（优先级最高）】'));
    assert.ok(globalReq.messages[1].content.includes('全局补充（更新）'));

    // 补充说明长度校验
    const tooLong = await ctx.api('/api/v1/taste/supplement', { method: 'PUT', body: { supplement: '长'.repeat(4001) } });
    assert.equal(tooLong.status, 400);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

test('端到端：无效引文重试、持续无效降级、全部分块失败、未配置模型', async () => {
  // ---- A) 首次 map 返回无效引文 → 重试 1 次成功 ----
  const stateA = {};
  stateA.invalidFirstMap = true;
  const mockA = createTasteMockHandler({ state: stateA });
  const upstream = await startMockUpstream(mockA.handler);
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const imp = await ctx.api('/api/v1/books/import?filename=a.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id = imp.body.data.book.id;
    const a = await ctx.api(`/api/v1/books/${id}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    const task = await waitForTask(ctx.api, a.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(stateA.mapCalls, 2, '首次无效引文应触发一次重试');
    assert.equal(stateA.reduceCalls, 1);
    const profile = (await ctx.api(`/api/v1/books/${id}/profile`)).body.data.profile;
    assert.equal(profile.stats.mapRetries, 1);
    assert.equal(profile.degraded.map, false);
    assert.equal(profile.degraded.reduce, false);
    assert.equal(profile.warnings.length, 0);
    allQuotesVerified(profile, SAMPLE_TXT);

    // ---- B) 持续返回无效引文 → 领取降级，不失败 ----
    const stateB = {};
    stateB.invalidAlwaysMap = true;
    const mockB = createTasteMockHandler({ state: stateB });
    upstream.setHandler(mockB.handler);
    const imp2 = await ctx.api('/api/v1/books/import?filename=b.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id2 = imp2.body.data.book.id;
    const a2 = await ctx.api(`/api/v1/books/${id2}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    const task2 = await waitForTask(ctx.api, a2.body.data.taskId);
    assert.equal(task2.status, 'completed', JSON.stringify(task2.error));
    assert.equal(stateB.mapCalls, 2, '每块重试 1 次');
    const p2 = (await ctx.api(`/api/v1/books/${id2}/profile`)).body.data.profile;
    assert.equal(p2.degraded.map, true);
    assert.equal(p2.degraded.reduce, true);
    assert.equal(p2.style.length + p2.structure.length + p2.content.length + p2.avoids.length + p2.plot_type_profiles.length, 0);
    assert.ok(p2.warnings.length > 0);
    assert.ok(p2.warnings.some((w) => w.includes('丢弃')));
    assert.equal(task2.result.degraded, true);

    // ---- C) 全部分块失败（上游 400）→ 任务 failed，meta 记录 lastError ----
    upstream.setHandler(async (rec) => {
      if (rec.path === '/v1/embeddings') return mockB.handler(rec);
      return { status: 400, body: { error: { message: 'mock rejected everything' } } };
    });
    const imp3 = await ctx.api('/api/v1/books/import?filename=c.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id3 = imp3.body.data.book.id;
    const a3 = await ctx.api(`/api/v1/books/${id3}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(a3.status, 202);
    const task3 = await waitForTask(ctx.api, a3.body.data.taskId);
    assert.equal(task3.status, 'failed');
    assert.equal(task3.error.code, 'ANALYSIS_FAILED');
    assert.ok(/全部分块抽取失败/.test(task3.error.message));
    const detail3 = (await ctx.api(`/api/v1/books/${id3}`)).body.data;
    assert.equal(detail3.book.status, 'failed');
    assert.equal(detail3.book.analysis.activeTaskId, null);
    assert.equal(detail3.book.analysis.lastError.code, 'ANALYSIS_FAILED');
    assert.equal(detail3.hasProfile, false);
    assert.equal((await ctx.api(`/api/v1/books/${id3}/profile`)).status, 404);
    const analysis3 = (await ctx.api(`/api/v1/books/${id3}/analysis`)).body.data;
    assert.equal(analysis3.running, null);
    assert.equal(analysis3.latestTask.status, 'failed');
    assert.equal(analysis3.profileAvailable, false);
  } finally {
    await ctx.close();
    await upstream.close();
  }

  // ---- D) 未配置 LLM：analyze 立即 400 MODEL_NOT_CONFIGURED，不创建任务 ----
  const bare = await startTestApp({ env: {} });
  try {
    const imp = await bare.api('/api/v1/books/import?filename=a.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id = imp.body.data.book.id;
    const a = await bare.api(`/api/v1/books/${id}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    assert.equal(a.status, 400);
    assert.equal(a.body.ok, false);
    assert.equal(a.body.error.code, 'MODEL_NOT_CONFIGURED');
    assert.match(a.body.error.message, /设置/);
    assert.equal(a.body.error.details.setting, 'textModel.apiKey');
    const tasks = await bare.api('/api/v1/tasks');
    assert.equal(tasks.body.data.total, 0);
    const rebuild = await bare.api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(rebuild.status, 400);
    assert.equal(rebuild.body.error.code, 'MODEL_NOT_CONFIGURED');
  } finally {
    await bare.close();
  }
});

test('端到端：Embedding 失败时分析仍完成（降级），/taste/embed 可补建向量并恢复向量检索', async () => {
  const state = { failEmbedding: true };
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(mock.handler);
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const imp = await ctx.api('/api/v1/books/import?filename=雾港来信.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id = imp.body.data.book.id;
    const a = await ctx.api(`/api/v1/books/${id}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    const task = await waitForTask(ctx.api, a.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(task.result.degraded, true);
    assert.equal(task.result.examples.embedded, 0);
    assert.ok(task.result.examples.count > 0);
    assert.ok(task.result.examples.embeddingError);
    assert.equal(task.result.examples.embeddingError.code, 'MODEL_UPSTREAM_ERROR');
    const profile = (await ctx.api(`/api/v1/books/${id}/profile`)).body.data.profile;
    assert.equal(profile.degraded.embeddingFailed, true);
    assert.ok(profile.warnings.some((w) => w.includes('向量')));
    assert.ok(profile.style.length >= 1, '嵌入失败不应影响档案其它内容');
    const ex = (await ctx.api(`/api/v1/taste/examples?bookId=${id}`)).body.data;
    assert.equal(ex.total, profile.stats.examples);
    assert.ok(ex.items.every((e) => e.hasVector === false));

    // embedding 服务故障时：vector 模式原样报错（502 MODEL_UPSTREAM_ERROR）；auto 回退本地并带 warning
    const vs0 = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白') + '&mode=vector');
    assert.equal(vs0.status, 502);
    assert.equal(vs0.body.error.code, 'MODEL_UPSTREAM_ERROR');
    const auto0 = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白') + '&mode=auto');
    assert.equal(auto0.status, 200);
    assert.equal(auto0.body.data.mode, 'local');
    assert.equal(auto0.body.data.warning.code, 'MODEL_UPSTREAM_ERROR');
    assert.ok(auto0.body.data.items.length >= 1);

    // 上游恢复，但尚未补建向量：vector 模式报 VECTOR_INDEX_EMPTY
    state.failEmbedding = false;
    const vsNoIndex = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白') + '&mode=vector');
    assert.equal(vsNoIndex.status, 400);
    assert.equal(vsNoIndex.body.error.code, 'VECTOR_INDEX_EMPTY');

    // /taste/embed 补建
    const embedRes = await ctx.api('/api/v1/taste/embed', { method: 'POST', body: { bookId: id } });
    assert.equal(embedRes.status, 200, JSON.stringify(embedRes.body));
    assert.equal(embedRes.body.data.embedded, profile.stats.examples);
    assert.equal(embedRes.body.data.model, 'bge-m3-mock');
    assert.equal(embedRes.body.data.dimensions, 12);
    assert.equal(embedRes.body.data.stats.withVector, profile.stats.examples);
    // strings.json 清单已刷新
    const manifest = JSON.parse(await fs.promises.readFile(path.join(ctx.dataDir, 'books', id, 'vectors.json'), 'utf8'));
    assert.equal(manifest.embeddingModel, 'bge-m3-mock');
    assert.equal(manifest.count, profile.stats.examples);

    const vs1 = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('修罗场') + '&mode=vector');
    assert.equal(vs1.status, 200);
    assert.equal(vs1.body.data.mode, 'vector');
    assert.ok(vs1.body.data.items.length >= 1);
    assert.ok(vs1.body.data.items.every((e) => e.hasVector === true));

    // 再次 embed：没有缺失
    const again = await ctx.api('/api/v1/taste/embed', { method: 'POST', body: {} });
    assert.equal(again.status, 200);
    assert.equal(again.body.data.embedded, 0);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

test('Taste pipeline：未配置 embedding 时 auto 检索走本地，嵌入请求不会发生', async () => {
  const state = {};
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(mock.handler);
  const env = modelEnv(upstream);
  const ctx = await startTestApp({ env });
  try {
    // 通过设置切换为 local 供应商，之后分析不应尝试 embedding
    await ctx.api('/api/v1/settings', { method: 'PUT', body: { embedding: { provider: 'local' } } });
    const imp = await ctx.api('/api/v1/books/import?filename=x.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const id = imp.body.data.book.id;
    const a = await ctx.api(`/api/v1/books/${id}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    const task = await waitForTask(ctx.api, a.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(state.embedCalls, 0);
    assert.equal(task.result.examples.embedded, 0);
    assert.equal(task.result.examples.skipped, 'provider_local');
    assert.equal(task.result.degraded, false);
    const auto = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白') + '&mode=auto');
    assert.equal(auto.status, 200);
    assert.equal(auto.body.data.mode, 'local');
    assert.ok(auto.body.data.items.length >= 1);
    const vec = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白') + '&mode=vector');
    assert.equal(vec.status, 400);
    assert.equal(vec.body.error.code, 'EMBEDDING_NOT_CONFIGURED');
    const embedReq = await ctx.api('/api/v1/taste/embed', { method: 'POST', body: {} });
    assert.equal(embedReq.status, 400);
    assert.equal(embedReq.body.error.code, 'EMBEDDING_NOT_CONFIGURED');
  } finally {
    await ctx.close();
    await upstream.close();
  }
});
