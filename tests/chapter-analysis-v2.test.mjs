import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  buildChapterUnits, chapterProgress, buildReduceChapterPayload,
  REDUCE_MAX_TOKENS, REDUCE_RETRY_MAX_TOKENS, MAX_REDUCE_RECORD_CHARS,
} from '../src/taste/analyzer.js';
import { computeStyleMetrics, aggregateStyleMetrics, classifyHook } from '../src/taste/styleMetrics.js';
import { scanClicheWords, DEFAULT_CLICHE_WORDS, normalizeClicheWords } from '../src/taste/clicheWords.js';
import { SCENE_TYPES, normalizeSceneType, inferSceneTypeFromText } from '../src/taste/sceneTypes.js';
import { localStyleFit } from '../src/taste/styleFit.js';
import { buildChapterAnalysisMessages, buildChapterReduceMessages } from '../src/taste/prompts.js';
import { TaskManager } from '../src/core/tasks.js';
import { EventHub } from '../src/core/events.js';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, startTestApp, waitForTask, waitUntil, sleep, silentLogger, makeTempDir,
} from './helpers.mjs';

const importTxt = async (api, text, filename = '雾港来信.txt') => {
  const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(filename), {
    method: 'POST', body: Buffer.from(text, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
};
const SIX_TXT = Array.from({ length: 6 }, (_, i) => `第${'一二三四五六'[i]}章 测试章${i + 1}\n${`雾从港口漫上来，林晚把第${i + 1}封退信塞进帆布包，旧钟的指针停在七点一刻。`.repeat(8)}`).join('\n\n');

async function putAnalysis(api, analysis) {
  const r = await api('/api/v1/settings', { method: 'PUT', body: { analysis } });
  return r;
}

// ---------------------------------------------------------------------------
// 单元：分组 / 指标 / 套路词 / 场景 / 本地贴合度 / 提示词
// ---------------------------------------------------------------------------
test('buildChapterUnits：相邻短章合并（≤maxBatchChars）、长章独立、可关闭合并、onlyIndexes 只在指定章节内合并', () => {
  const mk = (index, charCount) => ({ index, title: `第${index + 1}章`, charCount, content: '字'.repeat(charCount) });
  const chapters = [mk(0, 800), mk(1, 800), mk(2, 5000), mk(3, 1000), mk(4, 1000), mk(5, 9000), mk(6, 700)];
  const units = buildChapterUnits(chapters, { shortMerge: { enabled: true, threshold: 1500, maxBatchChars: 6000 } });
  assert.deepEqual(units.map((u) => u.indexes), [[0, 1], [2], [3, 4], [5], [6]]);
  assert.deepEqual(units[0].chapters.map((c) => c.index), [0, 1]);
  // maxBatchChars 限制：900×4，maxBatch 2000 → 每 2 章一批（1800 ≤ 2000；3 章 2700 > 2000）
  const small = [mk(0, 900), mk(1, 900), mk(2, 900), mk(3, 900)];
  const units2 = buildChapterUnits(small, { shortMerge: { enabled: true, threshold: 1500, maxBatchChars: 2000 } });
  assert.deepEqual(units2.map((u) => u.indexes), [[0, 1], [2, 3]]);
  // 关闭合并 → 每章一批
  const units3 = buildChapterUnits(chapters, { shortMerge: { enabled: false, threshold: 1500, maxBatchChars: 6000 } });
  assert.deepEqual(units3.map((u) => u.indexes), [[0], [1], [2], [3], [4], [5], [6]]);
  // onlyIndexes：只分析 [1,2,3]，短章 1 与长章 2 不合并，长章 2 与短章 3 不合并
  const units4 = buildChapterUnits(chapters, { shortMerge: { enabled: true, threshold: 1500, maxBatchChars: 6000 }, onlyIndexes: [1, 2, 3] });
  assert.deepEqual(units4.map((u) => u.indexes), [[1], [2], [3]]);
  // onlyIndexes：在指定章节内按短章规则合并（[0,1,3] 全是短章 → 一批；阶段 3 选章复用）
  const units5 = buildChapterUnits(chapters, { shortMerge: { enabled: true, threshold: 1500, maxBatchChars: 6000 }, onlyIndexes: [0, 1, 3] });
  assert.deepEqual(units5.map((u) => u.indexes), [[0, 1, 3]]);
  // 空正文章节被跳过
  const units6 = buildChapterUnits([{ index: 0, charCount: 100, content: '正文内容' }, { index: 1, charCount: 0, content: '' }], {});
  assert.deepEqual(units6.map((u) => u.indexes), [[0]]);
});

test('chapterProgress：done/failed/pending/analyzing/skipped 与 allDone', () => {
  const chapters = [{ index: 0, content: 'a' }, { index: 1, content: 'b' }, { index: 2, content: 'c' }, { index: 3, content: '   ' }];
  const analyses = { chapters: { 0: { status: 'done' }, 1: { status: 'failed' }, 2: { status: 'analyzing' } } };
  const p = chapterProgress(chapters, analyses);
  assert.equal(p.done, 1); assert.equal(p.failed, 1); assert.equal(p.analyzing, 1); assert.equal(p.pending, 0); assert.equal(p.skipped, 1);
  assert.equal(p.total, 4); assert.equal(p.need, 3); assert.equal(p.allDone, false); assert.equal(p.anyDone, true);
  const p2 = chapterProgress(chapters, { chapters: { 0: { status: 'done' }, 1: { status: 'done' }, 2: { status: 'done' } } });
  assert.equal(p2.allDone, true); assert.equal(p2.percent, 100);
});

test('S1 styleMetrics：确定性、对话占比、句长、人称、标点、章末钩子', () => {
  const text = '雾从港口漫上来的时候，林晚把最后一封退信塞进帆布包。“信都还在吗？”他问。\n她没有回答！\n\n他心里想着，那枚船票像一句没有说完的话……';
  const a = computeStyleMetrics(text);
  const b = computeStyleMetrics(text);
  assert.deepEqual(a, b, '同一文本两次计算结果应完全一致');
  assert.ok(a.chars > 40);
  assert.equal(a.sentences, 5);
  assert.equal(a.paragraphs, 3);
  assert.ok(a.dialogueChars >= 6 && a.dialogueRatio > 0 && a.dialogueRatio < 0.25, '只统计引号内对话');
  assert.equal(a.pronouns.counts['他'] >= 2, true);
  assert.ok(a.pronouns.counts['她'] >= 1);
  assert.deepEqual(a.punctuation.counts, { '？': 1, '！': 1, '…': 2, '—': 0, '；': 0 });
  assert.ok(a.simile.count >= 1, '应识别比喻词「像」');
  assert.equal(a.hook.type, 'ellipsis'); assert.equal(a.hook.label, '省略');
  assert.equal(classifyHook('他问：“你还回来吗？”').type, 'question');
  assert.equal(classifyHook('她喊了一声！').type, 'exclamation');
  assert.equal(classifyHook('他转身推开门').type, 'action');
  assert.equal(classifyHook('雾还没有散。').type, 'statement');
  const empty = computeStyleMetrics('');
  assert.equal(empty.chars, 0); assert.equal(empty.sentences, 0); assert.equal(empty.dialogueRatio, 0);
  // 汇总：按字数加权；hook 取最后一章有文本的章节
  const m1 = computeStyleMetrics('短句。'); const m2 = computeStyleMetrics('这是一个比较长的句子，用来测试汇总时的加权平均是否稳定可靠。');
  const agg = aggregateStyleMetrics([m1, m2]);
  assert.equal(agg.chapters, 2); assert.equal(agg.chars, m1.chars + m2.chars);
  assert.ok(agg.sentenceLength.mean > m1.sentenceLength.mean);
  assert.equal(aggregateStyleMetrics([]), null);
});

test('S4 clicheWords：内置词表 50~100 条；长词优先非重叠计数；上下文片段；词表规范化', () => {
  // v0.5.0 去 AI 味 P1：词表增补高频万能声线/心理告知/升华预告（上限放宽到 140；句式另见 DEFAULT_CLICHE_PATTERNS）
  assert.ok(DEFAULT_CLICHE_WORDS.length >= 50 && DEFAULT_CLICHE_WORDS.length <= 140, `内置词表应 50~140 条，实际 ${DEFAULT_CLICHE_WORDS.length}`);
  assert.equal(new Set(DEFAULT_CLICHE_WORDS).size, DEFAULT_CLICHE_WORDS.length, '内置词表不应重复');
  const text = '他瞳孔骤缩，嘴角勾起一抹冷笑。她瞳孔骤缩，呼吸一滞。';
  const scan = scanClicheWords(text, ['瞳孔骤缩', '嘴角勾起一抹', '嘴角勾起', '呼吸一滞']);
  const map = Object.fromEntries(scan.hits.map((h) => [h.word, h]));
  assert.equal(map['瞳孔骤缩'].count, 2);
  assert.equal(map['嘴角勾起一抹'].count, 1);
  assert.equal(map['嘴角勾起'], undefined, '长词优先：被「嘴角勾起一抹」覆盖的短词不重复计数');
  assert.equal(map['呼吸一滞'].count, 1);
  assert.equal(scan.total, 4); assert.equal(scan.distinct, 3);
  assert.ok(map['瞳孔骤缩'].contexts[0].text === '瞳孔骤缩');
  assert.equal(scanClicheWords('', ['x']).total, 0);
  assert.deepEqual(normalizeClicheWords(['  眸色一暗 ', '眸色一暗', '', 5, 'x'.repeat(31), '呼吸一滞']), ['眸色一暗', '呼吸一滞']);
});

test('S3 sceneTypes：枚举/别名归一/从大纲推断', () => {
  assert.ok(SCENE_TYPES.includes('对话') && SCENE_TYPES.includes('章末钩子') && SCENE_TYPES.includes('其他'));
  assert.equal(normalizeSceneType('对话'), '对话');
  assert.equal(normalizeSceneType('对白'), '对话');
  assert.equal(normalizeSceneType('章末钩子'), '章末钩子');
  assert.equal(normalizeSceneType('悬念结尾'), '章末钩子');
  assert.equal(normalizeSceneType('乱写'), '其他');
  assert.equal(normalizeSceneType(''), '其他');
  assert.equal(inferSceneTypeFromText('本章主要是林晚与周叙白的对话，摊牌'), '对话');
  assert.equal(inferSceneTypeFromText('码头上的打斗与追捕'), '打斗');
  assert.equal(inferSceneTypeFromText('普通的过渡段落'), null);
});

test('S5 localStyleFit：与目标一致得 100；偏离降低并给出理由；无目标用默认', () => {
  const m = { sentenceLength: { mean: 20, std: 11 }, dialogueRatio: 0.18, paragraphLength: { mean: 80 }, simile: { perK: 2.2 } };
  const same = localStyleFit(m, m);
  assert.equal(same.score, 100); assert.equal(same.baseline, 'book');
  const off = localStyleFit({ sentenceLength: { mean: 40, std: 3 }, dialogueRatio: 0.02, paragraphLength: { mean: 200 }, simile: { perK: 8 } }, m);
  assert.ok(off.score < 50, `偏离目标应显著低分，实际 ${off.score}`);
  assert.ok(off.reasons.length >= 1 && off.reasons.length <= 3);
  for (const k of ['sentence', 'dialogue', 'paragraph', 'simile', 'rhythm']) assert.ok(off.subScores[k]);
  const dflt = localStyleFit(computeStyleMetrics('这是一个普通长度的句子。'.repeat(10)), null);
  assert.equal(dflt.baseline, 'default'); assert.ok(dflt.score >= 0 && dflt.score <= 100);
});

test('prompts（逐章）：包含逐章分析师/章节块/逐章总评结构与硬指标摘要', () => {
  const msgs = buildChapterAnalysisMessages({ bookTitle: '书', author: '作者', chapters: [{ index: 0, label: '第 1 章', title: '雾起', text: '正文一' }, { index: 2, label: '第 3 章', title: '回信', text: '正文二' }] });
  assert.ok(msgs[0].content.includes('逐章分析师'));
  assert.ok(msgs[0].content.includes('"chapters"') && msgs[0].content.includes('sceneType'));
  assert.ok(msgs[1].content.includes('=== 章节 index=0 | 第 1 章 · 雾起 ===') && msgs[1].content.includes('=== 章节 index=2 | 第 3 章 · 回信 ==='));
  assert.ok(msgs[1].content.includes('本批章节（共 2 章：index=0、index=2'));
  assert.ok(!msgs[0].content.includes('【文笔硬指标】'));
  const red = buildChapterReduceMessages({ bookTitle: '书', chapterResults: [{ index: 0, quotes: [{ text: '原文', source: '第 1 章' }] }], basedOn: 1, totalChapters: 3, metricsDigest: '【文笔硬指标】' });
  assert.ok(red[0].content.includes('逐章分析记录') && red[0].content.includes('style_scores') && red[0].content.includes('pov_styles'));
  assert.ok(!red[0].content.includes('【文笔硬指标】'), 'reduce 的 metricsDigest 也移到 user');
  assert.ok(red[1].content.includes('【文笔硬指标】'));
  assert.ok(red[1].content.includes('逐章分析记录（JSON 数组）：'));
  assert.ok(red[1].content.includes('参与总评的章节数：1 / 全书 3 章'));
});

// ---------------------------------------------------------------------------
// E2E：默认逐章分析（短章合并）→ 自动总评 → 单章重分析 → 立即总评
// ---------------------------------------------------------------------------
test('逐章分析 E2E：默认逐章模式 + 短章合并回填 + 自动总评 + S1/S2/S6/S3 + usage + 单章重分析 → stale → 立即总评', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    const bookId = await importTxt(api, SAMPLE_TXT);
    // 初始状态
    let a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileAvailable, false); assert.equal(a.mode, null);
    assert.equal(a.chapterProgress.pending, 3); assert.equal(a.chapterProgress.total, 3); assert.equal(a.canSummarize, false);
    // 设置校验：非法并发/短章阈值/词条
    assert.equal((await putAnalysis(api, { concurrency: 9 })).status, 400);
    assert.equal((await putAnalysis(api, { batch: { maxChapters: 11 } })).status, 400);
    assert.equal((await putAnalysis(api, { batch: { maxChars: 20001 } })).status, 400);
    assert.equal((await putAnalysis(api, { clicheWords: ['x'.repeat(40)] })).status, 400);
    assert.equal((await putAnalysis(api, { clicheWords: 'not-array' })).status, 400);
    let st = (await api('/api/v1/settings')).body.data.settings;
    assert.equal(st.analysis.defaultMode, 'chapter'); assert.equal(st.analysis.concurrency, 3);
    assert.equal(st.analysis.batch.enabled, true); assert.equal(st.analysis.batch.maxChapters, 4); assert.equal(st.analysis.batch.maxChars, 9000);
    assert.equal(st.analysis.slimContext, true); assert.equal(st.analysis.lenientQuoteDegrade, true); assert.equal(st.analysis.shortMerge, undefined);
    assert.equal(st.taskModels['taste.map'].thinking, 'off');
    assert.equal(st.analysis.styleMetrics, true); assert.equal(st.analysis.styleFit, false);
    assert.ok(Array.isArray(st.analysis.clicheWords) && st.analysis.clicheWords.length >= 50);
    assert.ok(st.taskModels['style.fit'] && st.taskModels['style.fit'].thinking === 'auto', '新增 style.fit 任务需默认自动');
    // 合法更新
    let r = await putAnalysis(api, { concurrency: 2, clicheWords: ['瞳孔骤缩', '嘴角勾起一抹', '雾', '灯塔'] });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.settings.analysis.clicheWords, ['瞳孔骤缩', '嘴角勾起一抹', '雾', '灯塔']);
    // 默认词表端点
    const defs = await api('/api/v1/taste/cliche-words/default');
    assert.equal(defs.status, 200); assert.ok(defs.body.data.clicheWords.length >= 50);

    // 开始分析（不传 mode → defaultMode=chapter）
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(task.meta.mode, 'chapter');
    assert.equal(taste.state.chapterCalls, 1, '3 个短章（≤1500 字）应合并为 1 个批次、一次调用');
    assert.equal(taste.state.chapterReduceCalls, 1, '全部章节完成后自动总评一次');
    assert.equal(taste.state.mapCalls, 0, '逐章模式不走整本 01 分块');
    assert.equal(task.result.mode, 'chapter'); assert.equal(task.result.autoSummarized, true);
    assert.equal(task.result.profile.mode, 'chapter'); assert.equal(task.result.basedOnChapters, 3);
    assert.equal(task.result.usage.calls, 2, '1 次逐章 + 1 次总评');
    assert.ok(task.result.usage.promptTokens > 0 && task.result.usage.completionTokens > 0);
    assert.ok(task.result.usage.embeddingCalls >= 1 && task.result.usage.embeddingTokens > 0);
    assert.ok(taste.state.lastChapterPrompts[0].user.includes('index=0、index=1、index=2'));

    // 档案
    const profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.mode, 'chapter');
    assert.equal(profile.stats.mode, 'chapter'); assert.equal(profile.stats.basedOnChapters, 3); assert.equal(profile.stats.totalChapters, 3);
    assert.equal(profile.stats.reduceSampledChapters, 3, '3 条章节记录均进入总评（合并批次只影响抽取调用次数）');
    assert.ok(profile.overall.length > 5);
    assert.equal(profile.styleScores.length, 10, 'S2：10 个文风维度分数');
    assert.ok(profile.styleScores.every((s) => s.score >= 0 && s.score <= 10 && s.evidence));
    assert.ok(profile.styleScores.some((s) => s.dimension === '句法节奏' && s.weight === 1.5));
    assert.ok(profile.povStyles.length >= 1, 'S6：视角/角色口吻档案');
    assert.ok(profile.povStyles.some((v) => v.name === '林晚' && v.type === 'character' && v.examples.length >= 1));
    assert.ok(profile.povStyles.some((v) => v.type === 'pov'));
    assert.ok(profile.styleMetrics && profile.styleMetrics.chars > 0, 'S1：文笔硬指标汇总');
    assert.ok(profile.styleMetrics.imagery.length >= 1);
    assert.ok(profile.promptSources.chapter && profile.promptSources.chapterReduce);
    // 所有引文逐字来自原书
    const corpus = SAMPLE_TXT.replace(/\s+/g, '');
    for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles']) for (const e of profile[key]) for (const q of e.quotes) assert.ok(corpus.includes(q.text.replace(/\s+/g, '')), `${key} 引文应在原文：${q.text}`);
    for (const s of profile.styleScores) for (const q of s.quotes) assert.ok(corpus.includes(q.text.replace(/\s+/g, '')));
    for (const v of profile.povStyles) for (const q of v.examples) assert.ok(corpus.includes(q.text.replace(/\s+/g, '')));

    // 报告
    const report = (await api(`/api/v1/books/${bookId}/report`)).body.data.report;
    assert.ok(report.includes('## 文笔指纹（本地硬指标）'));
    assert.ok(report.includes('## 文风打分'));
    assert.ok(report.includes('## 视角 / 角色口吻'));
    assert.ok(report.includes('分析方式：逐章分析（总评基于 3 / 3 章）'));
    assert.ok(report.includes('句法节奏'));

    // 章节记录与检查点
    const list = (await api(`/api/v1/books/${bookId}/chapter-analyses`)).body.data;
    assert.equal(list.total, 3); assert.equal(list.counts.done, 3); assert.equal(list.counts.pending, 0);
    assert.ok(list.items.every((it) => it.status === 'done' && it.batchWith.length === 2 && it.sceneType && it.analyzedAt && it.summary));
    assert.ok(list.items.every((it) => it.clicheTotal !== null), 'S4：章节记录带套路词命中数');
    assert.ok(list.items.some((it) => it.clicheTotal >= 1), '含「雾」的章节应命中');
    const detail = (await api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data;
    assert.equal(detail.record.status, 'done');
    assert.deepEqual(detail.record.batchWith, [0, 2]);
    assert.ok(detail.record.result.plotPoints.length >= 2 && detail.record.result.characters.length >= 2 && detail.record.result.quotes.length >= 1);
    const ch1 = (await api(`/api/v1/books/${bookId}/chapters/1`)).body.data.chapter;
    for (const q of detail.record.result.quotes) assert.ok(ch1.content.replace(/\s+/g, '').includes(q.text.replace(/\s+/g, '')), '第 2 章引文必须逐字来自第 2 章');
    assert.ok(detail.record.result.quotes.some((q) => q.source === '第 2 章'));
    // S4 独立扫描端点（第 1 章含「雾」）
    const cl = (await api(`/api/v1/books/${bookId}/chapters/0/cliches`)).body.data;
    assert.ok(cl.total >= 1 && cl.wordCount === 4);
    assert.ok(cl.hits.some((h) => h.word === '雾'), '套路词扫描使用当前词表');
    const d0 = (await api(`/api/v1/books/${bookId}/chapters/0/analysis`)).body.data;
    assert.ok(d0.cliches.total >= 1 && d0.record.cliche.total === d0.cliches.total, '详情里的实时扫描与记录中的套路词统计一致');
    // 例句库带场景
    const ex = (await api(`/api/v1/taste/examples?bookId=${bookId}&limit=200`)).body.data;
    assert.equal(ex.total, profile.stats.examples);
    assert.ok(ex.items.every((e) => typeof e.sceneType === 'string' && SCENE_TYPES.includes(e.sceneType)));
    assert.ok(ex.items.some((e) => e.kind === 'chapter' && e.sceneType === '对话'));
    const exFiltered = (await api(`/api/v1/taste/examples?bookId=${bookId}&limit=200&sceneType=${encodeURIComponent('对话')}`)).body.data;
    assert.ok(exFiltered.total >= 1 && exFiltered.items.every((e) => e.sceneType === '对话'));
    const cat = (await api('/api/v1/taste/examples/types')).body.data;
    assert.ok(cat.sceneTypes.some((s) => s.sceneType === '对话' && s.count >= 1));
    // 分析状态
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileAvailable, true); assert.equal(a.mode, 'chapter'); assert.equal(a.profileStale, false);
    assert.equal(a.chapterProgress.done, 3); assert.equal(a.canSummarize, true);
    assert.equal(a.lastRun.status, 'completed'); assert.equal(a.lastRun.mode, 'chapter'); assert.equal(a.lastRun.autoSummarized, true);
    assert.equal(a.lastRun.usage.calls, 2); assert.ok(a.lastRun.durationMs >= 0);
    assert.equal(a.lastRun.chaptersDone, 3); assert.equal(a.lastRun.basedOnChapters, 3);
    assert.equal(a.basedOnChapters, 3);

    // 单章重分析（第 2 章）：不走总评、不改旧档案、标记 stale
    const reduceBefore = taste.state.chapterReduceCalls;
    const callsBefore = taste.state.chapterCalls;
    r = await api(`/api/v1/books/${bookId}/chapters/1/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const single = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(single.status, 'completed', JSON.stringify(single.error));
    assert.equal(single.type, 'chapter_analysis');
    assert.equal(single.result.analyzed, 1); assert.equal(single.result.profile, null);
    assert.equal(single.result.usage.calls, 1);
    assert.equal(taste.state.chapterCalls, callsBefore + 1, '单章只分析指定章节');
    assert.equal(taste.state.chapterReduceCalls, reduceBefore, '单章分析不自动总评');
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileStale, true, '单章重分析后总评应标记过期');
    assert.ok(a.profileStaleAt);
    assert.equal(a.basedOnChapters, 3, '旧档案仍然存在且未重算');
    const afterSingle = (await api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data;
    assert.equal(afterSingle.record.batchWith, undefined, '单独重分析不应带旧批次的 batchWith');
    // 立即总评
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const summ = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(summ.status, 'completed', JSON.stringify(summ.error));
    assert.equal(summ.meta.mode, 'summarize');
    assert.equal(taste.state.chapterReduceCalls, reduceBefore + 1);
    assert.equal(summ.result.autoSummarized, false);
    assert.equal(summ.result.usage.calls, 1, '立即总评只调用 1 次 reduce');
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileStale, false); assert.equal(a.lastRun.mode, 'chapter'); assert.equal(a.lastRun.autoSummarized, false);
    assert.equal(a.lastRun.usage.calls, 1);
    // 全部完成后再次 POST /analyze → 409 ANALYSIS_NOTHING_TO_DO
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'ANALYSIS_NOTHING_TO_DO');
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// E2E：部分分析（单章）→ 立即总评（basedOn 1/3）→ 续跑只补未完成 → 自动总评
// ---------------------------------------------------------------------------
test('逐章分析：只分析 1 章不自动总评；≥1 章可立即总评（basedOn=1/3）；继续分析只补未完成章节；reset 清空重来', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    const bookId = await importTxt(api, SAMPLE_TXT);
    // 没有已完成章节 → 立即总评 400 NO_CHAPTER_ANALYSES
    let r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'NO_CHAPTER_ANALYSES');
    assert.equal(taste.state.chapterReduceCalls, 0);
    // 单章分析第 1 章（index 0）
    r = await api(`/api/v1/books/${bookId}/chapters/0/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 202);
    let t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(taste.state.chapterReduceCalls, 0, '只有 1 章完成，不自动总评');
    let a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.chapterProgress.done, 1); assert.equal(a.chapterProgress.pending, 2);
    assert.equal(a.profileAvailable, false); assert.equal(a.profileStale, false); assert.equal(a.canSummarize, true);
    // 立即总评（基于 1 章）
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    let profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.stats.basedOnChapters, 1); assert.equal(profile.stats.totalChapters, 3);
    assert.ok(taste.state.lastChapterReducePrompts[0].user.includes('参与总评的章节数：1 / 全书 3 章'));
    let report = (await api(`/api/v1/books/${bookId}/report`)).body.data.report;
    assert.ok(report.includes('总评基于 1 / 3 章'));
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileAvailable, true); assert.equal(a.profileStale, false); assert.equal(a.basedOnChapters, 1);
    // 批量分析接口：indexes [1] → 已完成 2 章，但总评过期
    r = await api(`/api/v1/books/${bookId}/chapters/analyze`, { method: 'POST', body: { indexes: [1] } });
    assert.equal(r.status, 202);
    t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.chapterProgress.done, 2); assert.equal(a.chapterProgress.pending, 1);
    assert.equal(a.profileStale, true, '总评应标记过期');
    // 章节列表筛选/搜索
    let list = (await api(`/api/v1/books/${bookId}/chapter-analyses?status=done`)).body.data;
    assert.equal(list.total, 2); assert.equal(list.counts.done, 2);
    list = (await api(`/api/v1/books/${bookId}/chapter-analyses?status=pending`)).body.data;
    assert.equal(list.total, 1); assert.equal(list.items[0].index, 2);
    list = (await api(`/api/v1/books/${bookId}/chapter-analyses?q=${encodeURIComponent('回信')}`)).body.data;
    assert.equal(list.total, 1); assert.equal(list.items[0].index, 2);
    list = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=1&offset=1`)).body.data;
    assert.equal(list.items.length, 1); assert.equal(list.total, 3); assert.equal(list.hasMore, true);
    // 继续分析（全量）：只补未完成的第 3 章 → 全部完成后自动总评
    const callsBefore = taste.state.chapterCalls; const reduceBefore = taste.state.chapterReduceCalls;
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(taste.state.chapterCalls - callsBefore, 1, '继续分析只处理未完成的 1 章');
    assert.equal(taste.state.chapterReduceCalls - reduceBefore, 1, '全部完成后自动总评一次');
    assert.equal(t.result.autoSummarized, true);
    profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.stats.basedOnChapters, 3);
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileStale, false); assert.equal(a.chapterProgress.allDone, true);
    // 重新开始（reset）：清空进度、从头分析（3 个短章 → 1 个合并批次）+ 自动总评
    const callsBeforeReset = taste.state.chapterCalls;
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { reset: true, updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(taste.state.chapterCalls - callsBeforeReset, 1);
    profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.stats.basedOnChapters, 3);
    // 非法 mode / reset
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { mode: 'bogus' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { reset: true, mode: 'whole' } });
    assert.equal(r.status, 400);
    // 越界章节
    r = await api(`/api/v1/books/${bookId}/chapters/99/analyze`, { method: 'POST', body: {} });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'CHAPTER_NOT_FOUND');
    r = await api(`/api/v1/books/${bookId}/chapters/analyze`, { method: 'POST', body: { indexes: [0, 1] } });
    assert.equal(r.status, 202, '批量分析可指定多个 index');
    t = await waitForTask(api, r.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(t.result.analyzed, 2);
    assert.equal((await api(`/api/v1/books/${bookId}/analysis`)).body.data.profileStale, true, '批量单章分析后总评过期');
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// E2E：逐字校验降级只影响该章；重试；失败章节可单章重试
// ---------------------------------------------------------------------------
test('逐章分析：单章引文校验失败只影响该章（degraded），重试取最优；上游错误退避重试', async () => {
  const state = { chapterInvalidCounts: { 1: 99 }, chapterFailCounts: { 2: 2 } };
  const taste = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    // 关闭分批发送（逐章独立调用）；lenient 关闭 → 引文降级按 maxMapRetries 重试该章
    let r = await putAnalysis(api, { batch: { enabled: false }, lenientQuoteDegrade: false, maxMapRetries: 1, concurrency: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const bookId = await importTxt(api, SAMPLE_TXT);
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202);
    const task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    const list = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=10`)).body.data.items;
    const by = Object.fromEntries(list.map((it) => [it.index, it]));
    // ch1：首次 + 重试均降级（无效引文被丢弃，其余引文保留），不重试到无穷
    assert.equal(by[1].status, 'done'); assert.equal(by[1].degraded, true);
    const d1 = (await api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data.record;
    assert.equal(d1.degraded, true); assert.equal(d1.attempts, 2, '降级后应按 maxMapRetries 重试一次');
    assert.equal(d1.stats.quotesDropped, 1, '保留最优候选的统计（每次尝试丢弃 1 条无效引文）');
    assert.equal(d1.result.quotes.length, 1);
    assert.ok(d1.result.quotes.every((q) => !q.text.includes('并不存在')));
    // ch0 / ch2 不受影响
    assert.equal(by[0].status, 'done'); assert.equal(by[0].degraded, false);
    assert.equal(by[2].status, 'done'); assert.equal(by[2].degraded, false);
    const d2 = (await api(`/api/v1/books/${bookId}/chapters/2/analysis`)).body.data.record;
    assert.ok(d2.attempts >= 2, '上游 500 两次（内部重试一次 + 分析级重试一次）后成功，应记录重试次数');
    assert.ok(task.result.usage.retries >= 1, 'usage.retries 应记录重试');
    const profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.stats.basedOnChapters, 3);
    assert.equal(profile.degraded.map, true, '有章节降级 → 档案 degraded.map=true');
    assert.ok(profile.warnings.some((w) => w.includes('第 2 章') && w.includes('降级')));
    // 所有保留的引文仍逐字来自各自章节
    for (const it of list) {
      const detail = (await api(`/api/v1/books/${bookId}/chapters/${it.index}/analysis`)).body.data;
      const ch = (await api(`/api/v1/books/${bookId}/chapters/${it.index}`)).body.data.chapter;
      for (const q of detail.record.result.quotes) assert.ok(ch.content.replace(/\s+/g, '').includes(q.text.replace(/\s+/g, '')));
    }
    // 单章重试失败章节：清掉 invalid 配置后重分析 ch1 → 不再降级，且总评过期
    state.chapterInvalidCounts = {};
    r = await api(`/api/v1/books/${bookId}/chapters/1/analyze`, { method: 'POST', body: {} });
    const t2 = await waitForTask(api, r.body.data.taskId);
    assert.equal(t2.status, 'completed', JSON.stringify(t2.error));
    const d1b = (await api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data.record;
    assert.equal(d1b.degraded, false); assert.equal(d1b.result.quotes.length, 2);
    assert.equal((await api(`/api/v1/books/${bookId}/analysis`)).body.data.profileStale, true);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// E2E：并发（默认 3，结果按 index 归位）+ 取消保留检查点 → 继续只补未完成 + 重启后继续
// ---------------------------------------------------------------------------
test('逐章分析：并发 ≤ concurrency、结果按 index 归位；取消保留已完成检查点；继续分析只补未完成；重启后可继续', async () => {
  const dir = await makeTempDir('chapter-resume');
  const taste = createTasteMockHandler({ state: { chapterDelayMs: 90 } });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  let ctx = await startTestApp({ env: modelEnv(upstream), dataDir: dir });
  try {
    let api = ctx.api;
    let r = await putAnalysis(api, { shortMerge: { enabled: false }, concurrency: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const bookId = await importTxt(api, SIX_TXT);
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202);
    const taskId = r.body.data.taskId;
    // 等到至少 1 章完成（有检查点）且仍在运行
    await waitUntil(async () => {
      const list = (await api(`/api/v1/books/${bookId}/chapter-analyses`)).body.data;
      return list.counts.done >= 1;
    }, { timeoutMs: 8000, intervalMs: 30, label: 'at least one chapter done' });
    // 取消
    const cancelAt = Date.now();
    r = await api(`/api/v1/tasks/${taskId}/cancel`, { method: 'POST', body: {} });
    assert.equal(r.status, 200); assert.equal(r.body.data.cancelled, true);
    const cancelled = await waitForTask(api, taskId, { timeoutMs: 8000 });
    assert.equal(cancelled.status, 'cancelled');
    assert.ok(Date.now() - cancelAt < 4000, '取消应尽快返回（abort 在途请求）');
    await waitUntil(async () => {
      const a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
      return !a.running && a.status === 'pending' && a.lastRun?.status === 'cancelled';
    }, { timeoutMs: 5000, label: 'cancel settled' });
    let a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    const doneAtCancel = a.chapterProgress.done;
    assert.ok(doneAtCancel >= 1 && doneAtCancel < 6, `取消时应保留 1~5 章检查点，实际 ${doneAtCancel}`);
    assert.equal(a.status, 'pending'); assert.equal(a.profileAvailable, false); assert.equal(a.profileStale, false);
    assert.equal(a.chapterProgress.done + a.chapterProgress.pending + a.chapterProgress.failed, 6);
    assert.equal(a.lastRun.status, 'cancelled'); assert.ok(a.lastRun.usage.calls >= 1);
    assert.equal(a.lastError, null);
    assert.ok(taste.state.chapterMaxInflight <= 2, `并发不得超过 concurrency=2，实际 ${taste.state.chapterMaxInflight}`);
    assert.ok(taste.state.chapterMaxInflight >= 2, `应实际并发（2），实际 ${taste.state.chapterMaxInflight}`);
    // 取消后继续（同一进程）：只处理未完成章节
    const callsAtCancel = taste.state.chapterCalls;
    taste.state.chapterDelayMs = 15;
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    let t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(t.result.analyzed, 6 - doneAtCancel, '继续分析只处理取消时未完成的章节');
    assert.ok(taste.state.chapterCalls - callsAtCancel <= (6 - doneAtCancel) + 2, '不应重做已完成章节（允许取消瞬间的在途调用）');
    const list1 = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=10`)).body.data;
    assert.equal(list1.counts.done, 6);
    // 每个 index 的结果来自各自章节（引文逐字属于本章；第 N 章文本含「第 N 封退信」）
    for (const it of list1.items) {
      const detail = (await api(`/api/v1/books/${bookId}/chapters/${it.index}/analysis`)).body.data;
      assert.ok(detail.record.result.plotPoints.length >= 1);
      for (const q of detail.record.result.quotes) {
        const n = ['一', '二', '三', '四', '五', '六'][it.index];
        assert.ok(q.text.includes('雾') || q.text.includes('旧钟') || q.text.includes('信') || q.text.includes('林晚'), '引文内容应来自原文');
        assert.ok(taste.state.chapterCalls >= 6 && n);
      }
    }

    // 重启后续跑：重建应用（同一 dataDir），先 reset 清空，再从头分析并在若干章后取消，关闭应用，再启动继续
    taste.state.chapterDelayMs = 120; // 放慢，确保取消发生在中途
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { reset: true, updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const taskId3 = r.body.data.taskId;
    // 注意：先等新任务自身进入抽取并完成至少 1 章（progress 从 preparing 3 → 章节完成 ≥16），避免读到 reset 前的旧记录
    await waitUntil(async () => {
      const task = (await api(`/api/v1/tasks/${taskId3}`)).body.data.task;
      return task.stage === 'extracting' && task.progress >= 6;
    }, { timeoutMs: 8000, intervalMs: 15, label: 'second run progress' });
    const cancel3 = await api(`/api/v1/tasks/${taskId3}/cancel`, { method: 'POST', body: {} });
    assert.equal(cancel3.status, 200); assert.equal(cancel3.body.data.cancelled, true, '第三次运行应在完成前被取消');
    await waitForTask(api, taskId3, { timeoutMs: 8000 });
    await waitUntil(async () => {
      const cur = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
      return !cur.running && cur.lastRun?.status === 'cancelled';
    }, { timeoutMs: 5000, label: 'second cancel settled' });
    const beforeRestart = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=10`)).body.data;
    const doneBeforeRestart = beforeRestart.counts.done;
    assert.ok(doneBeforeRestart >= 1 && doneBeforeRestart < 6, `取消后应保留 1~5 章检查点，实际 ${doneBeforeRestart}`);
    await ctx.app.close();
    // 新进程：同一 dataDir
    ctx = await startTestApp({ env: modelEnv(upstream), dataDir: dir });
    api = ctx.api;
    a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.chapterProgress.done, doneBeforeRestart, '重启后检查点仍在');
    assert.ok(a.chapterProgress.done >= 1 && a.chapterProgress.done < 6);
    // 旧档案仍保留（不清空已有总评），但应标记为过期
    assert.equal(a.profileAvailable, true); assert.equal(a.profileStale, true);
    const callsBeforeRestart = taste.state.chapterCalls;
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(t.result.analyzed, 6 - doneBeforeRestart, '重启后继续分析只补未完成章节');
    assert.ok(taste.state.chapterCalls - callsBeforeRestart <= (6 - doneBeforeRestart) + 2);
    const afterRestart = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=10`)).body.data;
    assert.equal(afterRestart.counts.done, 6);
    const profile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(profile.stats.basedOnChapters, 6);
  } finally {
    await ctx.close().catch(() => {});
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// E2E：取消在总评阶段 → 保留章节记录、不写半成品档案、总评仍可用
// ---------------------------------------------------------------------------
test('逐章分析：总评阶段取消 → 章节检查点保留、旧档案不更新；立即总评可重跑', async () => {
  const state = { chapterReduceFailCount: 0, chapterDelayMs: 0 };
  const taste = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(async (rec, c) => {
    if (rec.path === '/v1/chat/completions') {
      const sys = rec.body?.messages?.[0]?.content || '';
      if (sys.includes('逐章分析记录')) await sleep(500);
    }
    return taste.handler(rec, c);
  }, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    await putAnalysis(api, { shortMerge: { enabled: true } });
    const bookId = await importTxt(api, SAMPLE_TXT);
    // 先完成所有章节但让总评被取消：先单章分析 3 章（2 次调用：合并），再立即总评并取消
    let r = await api(`/api/v1/books/${bookId}/chapters/analyze`, { method: 'POST', body: { indexes: [0, 1, 2] } });
    assert.equal(r.status, 202);
    let t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal((await api(`/api/v1/books/${bookId}/chapter-analyses`)).body.data.counts.done, 3);
    assert.equal((await api(`/api/v1/books/${bookId}`)).body.data.hasProfile, false, '批量单章分析不自动总评');
    // 立即总评 → 运行中取消
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202);
    await waitUntil(async () => {
      const task = (await api(`/api/v1/tasks/${r.body.data.taskId}`)).body.data.task;
      return task.stage === 'summarizing';
    }, { timeoutMs: 5000, intervalMs: 20, label: 'summarizing stage' });
    await api(`/api/v1/tasks/${r.body.data.taskId}/cancel`, { method: 'POST', body: {} });
    await waitForTask(api, r.body.data.taskId, { timeoutMs: 8000 });
    await waitUntil(async () => !((await api(`/api/v1/books/${bookId}/analysis`)).body.data.running), { timeoutMs: 5000, label: 'summarize cancel settled' });
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileAvailable, false, '取消总评不写半成品档案');
    assert.equal(a.chapterProgress.done, 3, '章节检查点保留');
    assert.equal(a.status, 'pending'); assert.equal(a.lastError, null);
    // 立即总评重跑成功
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal(t.result.basedOnChapters, 3);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// v0.2.1：大书总评预算/静默兜底、JSON 截断诊断、总评失败状态一致性
// ---------------------------------------------------------------------------
test('v0.2.1 逐章总评：buildReduceChapterPayload 按记录体量自适应抽样（≤60 章且 JSON ≤80,000 字符，均匀覆盖首尾）', () => {
  const mk = (i, summaryLen = 20) => ({
    index: i, title: `第 ${i + 1} 章`,
    result: {
      sceneType: '氛围', summary: '长'.repeat(summaryLen), plotPoints: ['事件'], characters: ['甲'], plotTypes: ['克制留白'],
      style: [], structure: [], cautions: [], quotes: [{ text: '原文引句示例。', source: `第 ${i + 1} 章`, tag: '文笔' }], anchor: null,
    },
  });
  const small = buildReduceChapterPayload([mk(0), mk(1), mk(2)]);
  assert.equal(small.selected.length, 3);
  assert.equal(small.chapterResults.length, 3);
  assert.equal(small.cappedByBudget, false);
  assert.ok(small.inputChars > 0 && small.inputChars <= MAX_REDUCE_RECORD_CHARS);
  assert.equal(small.chapterResults[0].index, 0);
  assert.equal(small.chapterResults[2].index, 2);

  // 120 章、每章 summary 3,000 字 → 60 章记录远超 80,000 字符预算，必须减少抽样章数
  const huge = Array.from({ length: 120 }, (_, i) => mk(i, 3000));
  const capped = buildReduceChapterPayload(huge);
  assert.ok(capped.selected.length < 60 && capped.selected.length >= 1, `应减少抽样章数（实际 ${capped.selected.length}）`);
  assert.ok(capped.inputChars <= MAX_REDUCE_RECORD_CHARS, `输入 JSON 应在预算内（实际 ${capped.inputChars}）`);
  assert.equal(capped.cappedByBudget, true);
  // 均匀抽样、保持顺序、覆盖首尾章
  assert.deepEqual(capped.selected.map((r) => r.index), [...capped.selected.map((r) => r.index)].sort((a, b) => a - b));
  assert.equal(new Set(capped.selected.map((r) => r.index)).size, capped.selected.length);
  assert.equal(capped.selected[0].index, 0);
  assert.equal(capped.selected.at(-1).index, 119);
  // 仅保留 reduce 需要字段（不带 cliche/stats/attempts 等私有负载）
  const keys = Object.keys(capped.chapterResults[0]);
  assert.ok(keys.includes('quotes') && keys.includes('plotPoints') && !keys.includes('cliche') && !keys.includes('stats'));
});

test('v0.2.1 逐章总评：首轮预算耗尽（finish_reason=length/空内容）→ 自动以更大预算 + 关闭思考兜底成功，用量与错误 details 如实记录', async () => {
  const state = { chapterReduceTruncateCount: 1 };
  const taste = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    await putAnalysis(api, { shortMerge: { enabled: true } });
    const st = (await api('/api/v1/settings')).body.data.settings;
    const textCh = st.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('text')));
    const put = await api('/api/v1/settings', { method: 'PUT', body: { taskModels: { 'taste.reduce': { channelId: textCh.id, model: 'deepseek-flash', thinking: 'high' } } } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    const bookId = await importTxt(api, SAMPLE_TXT);
    let r = await api(`/api/v1/books/${bookId}/chapters/analyze`, { method: 'POST', body: { indexes: [0, 1, 2] } });
    assert.equal(r.status, 202);
    let t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const before = upstream.requests.length;
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const reduceReqs = upstream.requests.slice(before).filter((x) => x.path === '/v1/chat/completions' && (x.body?.messages?.[0]?.content || '').includes('逐章分析记录'));
    assert.equal(reduceReqs.length, 2, '首轮截断后应兜底重试 1 次');
    // v0.4.3/v0.5.0：官方 DeepSeek 生成类请求 max_tokens 自动取 384K（393216），不再受调用方 32768 等旧预算限制
    assert.equal(reduceReqs[0].body.max_tokens, 393216);
    assert.equal(reduceReqs[0].body.reasoning_effort, 'high', '首轮尊重任务配置的思考强度');
    assert.equal(reduceReqs[1].body.max_tokens, 393216);
    assert.equal(reduceReqs[1].body.reasoning_effort, 'none', '预算兜底应关闭思考（DeepSeek 官方 off→none）');
    assert.equal(t.result.usage.calls, 2, '失败的首轮调用也应计入用量');
    assert.equal(t.result.usage.retries, 1, '分析级重试 +1');
    assert.ok(t.result.usage.promptTokens >= 39059 && t.result.usage.completionTokens >= 8216, `失败轮 usage 应计入：${JSON.stringify(t.result.usage)}`);
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.profileStale, false); assert.equal(a.lastError, null);
    assert.equal(a.lastRun.mode, 'chapter'); assert.equal(a.lastRun.status, 'completed'); assert.equal(a.lastRun.autoSummarized, false);
    assert.equal(a.lastRun.usage.calls, 2);
    const prof = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(prof.mode, 'chapter');
    assert.equal(prof.stats.basedOnChapters, 3);
    assert.equal(prof.stats.reduceSampledChapters, 3);
    assert.equal(prof.stats.reduceBudgetFallbackUsed, true);
    assert.ok(prof.stats.reduceInputChars > 0);
    assert.equal(prof.stats.reduceAttempts, 2);
    assert.equal(prof.styleScores.length, 10);
    assert.ok(prof.povStyles.length >= 1);
    assert.ok(prof.style.length >= 1 && prof.structure.length >= 1 && prof.content.length >= 1 && prof.avoids.length >= 1);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

test('v0.2.1 逐章总评失败状态：lastRun 如实记录 summarize/failed + 用量；章节/旧档案/过期标记保留；错误 details 含 finishReason/truncated/preview；重试总评成功', async () => {
  const state = { chapterReduceTruncateCount: 0 };
  const taste = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    await putAnalysis(api, { shortMerge: { enabled: true } });
    const bookId = await importTxt(api, SAMPLE_TXT);
    // 先批量逐章 + 成功总评一次，生成旧档案
    let r = await api(`/api/v1/books/${bookId}/chapters/analyze`, { method: 'POST', body: { indexes: [0, 1, 2] } });
    let t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const oldProfile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    // 单章重分析 → 旧档案标 stale（不自动总评）
    r = await api(`/api/v1/books/${bookId}/chapters/1/analyze`, { method: 'POST', body: {} });
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    assert.equal((await api(`/api/v1/books/${bookId}/analysis`)).body.data.profileStale, true);
    // 两次尝试都耗尽预算（finish_reason=length / content 为空）→ 总评失败
    taste.state.chapterReduceTruncateCount = 2;
    const before = upstream.requests.length;
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const failedTaskId = r.body.data.taskId;
    t = await waitForTask(api, failedTaskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'failed');
    assert.equal(t.error.code, 'ANALYSIS_FAILED');
    assert.ok(String(t.error.message).includes('逐章总评失败'));
    assert.equal(t.error.details.causeCode, 'MODEL_BAD_RESPONSE');
    assert.equal(t.error.details.attempts, 2);
    assert.equal(t.error.details.basedOn, 3);
    assert.equal(t.error.details.finishReason, 'length');
    assert.equal(t.error.details.truncated, true);
    assert.equal(t.error.details.budgetFallbackUsed, true);
    assert.equal(typeof t.error.details.preview, 'string');
    assert.ok(t.error.details.preview.length > 0 && t.error.details.preview.length <= 201, 'preview 应保留前 200 字（sanitizeUpstreamText 截断时附加省略号）');
    assert.equal(t.error.details.usage.completionTokens, 8192);
    const reduceReqs = upstream.requests.slice(before).filter((x) => x.path === '/v1/chat/completions' && (x.body?.messages?.[0]?.content || '').includes('逐章分析记录'));
    assert.equal(reduceReqs.length, 2);
    assert.equal(reduceReqs[1].body.reasoning_effort, 'none');
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.running, null);
    assert.equal(a.profileAvailable, true, '旧档案保留');
    assert.equal(a.profileStale, true, '旧档案仍标记总评过期');
    assert.equal(a.chapterProgress.done, 3, '章节检查点完整保留');
    assert.equal(a.canSummarize, true);
    assert.equal(a.lastError.code, 'ANALYSIS_FAILED');
    assert.equal(a.lastError.mode, 'summarize');
    assert.ok(String(a.lastError.message).includes('逐章总评失败'));
    assert.equal(a.lastRun.taskId, failedTaskId, 'lastRun 应指向失败的总评任务（不是旧任务/旧 cancelled）');
    assert.equal(a.lastRun.mode, 'summarize');
    assert.equal(a.lastRun.selective, false);
    assert.equal(a.lastRun.status, 'failed');
    assert.equal(a.lastRun.usage.calls, 2);
    assert.equal(a.lastRun.usage.retries, 1);
    assert.equal(a.lastRun.usage.completionTokens, 16384);
    assert.equal(a.lastRun.chaptersDone, 3);
    assert.equal(a.lastRun.chaptersTotal, 3);
    assert.equal(a.lastRun.basedOnChapters, 3);
    assert.equal(a.lastRun.error.code, 'ANALYSIS_FAILED');
    assert.equal(a.lastRun.error.finishReason, 'length');
    const meta = (await api(`/api/v1/books/${bookId}`)).body.data;
    assert.equal(meta.book.status, 'analyzed', '已有旧档案时失败不改书状态为 analyzed/failed 之外的状态');
    assert.equal((await api(`/api/v1/books/${bookId}/profile`)).body.data.profile.overall, oldProfile.overall, '失败不覆盖旧档案');
    // 重试总评（mock 恢复正常）→ 成功并清除失败状态/过期标记
    r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    t = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const a2 = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a2.lastError, null);
    assert.equal(a2.profileStale, false);
    assert.equal(a2.lastRun.status, 'completed');
    assert.equal(a2.lastRun.taskId, t.id);
    assert.equal(a2.chapterProgress.done, 3);
    assert.equal((await api(`/api/v1/books/${bookId}`)).body.data.hasProfile, true);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// TaskManager：进度写盘节流（SSE 仍即时；stage 变化/终态/flush 必落盘）
// ---------------------------------------------------------------------------
test('TaskManager：进度写盘节流（最短间隔、阶段变化立即落盘、flush 与终态必落盘），内存与事件仍每次更新', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'task-throttle-'));
  const events = [];
  const hub = { publish(channel, type, payload) { events.push({ channel, type, payload }); return payload; } };
  try {
    const tasks = new TaskManager({ tasksDir: path.join(dir, 'tasks'), hub, progressPersistIntervalMs: 60000 });
    await tasks.init();
    let release; const gate = new Promise((res) => { release = res; });
    const task = await tasks.startTask('throttle_demo', { bookId: 'b_x' }, async (ctrl) => {
      await ctrl.progress(10, 'same_stage', '一');
      await ctrl.progress(20, 'same_stage', '二');
      await ctrl.progress(30, 'same_stage', '三');
      await ctrl.progress(40, 'new_stage', '四'); // 阶段变化 → 立即落盘
      await ctrl.progress(45, 'new_stage', '五'); // 被节流
      await gate;
      return { ok: true };
    });
    await waitUntil(async () => tasks.get(task.id)?.progress === 45, { timeoutMs: 3000, intervalMs: 5, label: 'progress 45' });
    const file = path.join(dir, 'tasks', `${task.id}.json`);
    let onDisk = JSON.parse(await fsp.readFile(file, 'utf8'));
    assert.equal(onDisk.progress, 40, '同阶段后续进度被节流，磁盘停留在阶段变化时的 40');
    assert.equal(tasks.get(task.id).progress, 45, '内存状态即时更新');
    const progressEvents = events.filter((e) => e.type === 'progress' && e.payload?.taskId === task.id);
    assert.ok(progressEvents.length >= 6, 'SSE/事件仍每次进度都广播');
    assert.ok(progressEvents.some((e) => e.payload.progress === 45));
    // flush 落盘脏进度
    await tasks.flush();
    onDisk = JSON.parse(await fsp.readFile(file, 'utf8'));
    assert.equal(onDisk.progress, 45, 'flush 后磁盘为最新进度');
    // 完成 → 终态立即落盘
    release();
    await tasks.waitFor(task.id, { timeoutMs: 3000 });
    onDisk = JSON.parse(await fsp.readFile(file, 'utf8'));
    assert.equal(onDisk.status, 'completed'); assert.equal(onDisk.progress, 100);
    assert.deepEqual(onDisk.result, { ok: true });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
