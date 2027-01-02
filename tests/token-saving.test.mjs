import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BookStore } from '../src/storage/bookStore.js';
import { KeyedLock } from '../src/core/lock.js';
import { chapterFileName, chapterFileTitle, safeChapterBasename, buildChapterFileManifest } from '../src/books/chapterFiles.js';
import { buildChapterUnits } from '../src/taste/analyzer.js';
import { buildChapterAnalysisMessages, buildChapterSystemPrompt, CHAPTER_PROMPT_VERSION } from '../src/taste/prompts.js';
import { sanitizeChapterAnalysisResult, makeChapterValidator } from '../src/taste/validate.js';
import { prepareSession, computePrefixFingerprint, buildRollingSummary, publicSession } from '../src/taste/session.js';
import { pricePeriod, pricingInfo, estimateUsageCost, estimateTokensCost, pricingCatalog } from '../src/models/pricing.js';
import { normalizeUsage } from '../src/models/llm.js';
import { buildDefaultTaskModels, TASKS } from '../src/models/taskCatalog.js';
import { SettingsStore } from '../src/config/settings.js';
import { buildChapterMessages, buildOutlineMessages, buildEditMessages, buildChatReplyMessages } from '../src/creation/prompts.js';
import { extractPlainText } from '../src/creation/contentMarkdown.js';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, startTestApp, waitForTask, makeTempDir, silentLogger,
} from './helpers.mjs';

const importTxt = async (api, text, filename = '雾港来信.txt') => {
  const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(filename), {
    method: 'POST', body: Buffer.from(text, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
};
const putAnalysis = (api, analysis) => api('/api/v1/settings', { method: 'PUT', body: { analysis } });

// ---------------------------------------------------------------------------
// A. 机械拆章文件：命名安全 / 导入生成 / 重命名同步 / 正文更新 / 幂等补拆分
// ---------------------------------------------------------------------------
test('v0.3.0 机械拆章：章节 txt 命名安全、导入即生成、重命名/正文更新同步、旧书幂等补拆分', async () => {
  assert.equal(chapterFileTitle('第一章 雾港的旧钟', 0), '雾港的旧钟');
  assert.equal(chapterFileName(0, '第一章 雾港的旧钟'), '第001章-雾港的旧钟.txt');
  assert.equal(chapterFileName(9, 'a/b:c*?"<>|d'), '第010章-a_b_c______d.txt');
  assert.equal(chapterFileTitle('   ', 4), '第5章');
  assert.equal(chapterFileTitle('x'.repeat(100), 0).length, 60);
  assert.equal(safeChapterBasename('../evil.txt'), null);
  assert.equal(safeChapterBasename('sub/evil.txt'), null);
  assert.equal(safeChapterBasename('第001章-ok.txt'), '第001章-ok.txt');
  const manifest = buildChapterFileManifest([{ index: 1, title: '同名' }, { index: 0, title: '同名' }]);
  assert.deepEqual(manifest.map((f) => f.file), ['第001章-同名.txt', '第002章-同名.txt']);

  const dir = await makeTempDir('chapter-files');
  try {
    const lock = new KeyedLock();
    const bookStore = new BookStore({ booksDir: path.join(dir, 'books'), lock, logger: silentLogger });
    await bookStore.init();
    const meta = await bookStore.create({
      title: '拆章测试', author: '测试', format: 'txt', formatName: 'TXT', extension: 'txt', originalFilename: 'a.txt', buffer: Buffer.from('x'),
      chapters: [
        { title: '第一章 雾起', content: '第一段正文。\n\n[插图：雾港]\n\n第二段正文。' },
        { title: '第二章 回信', content: '回信正文。' },
        { title: '第三章 旧钟', content: '旧钟正文。' },
      ],
    });
    const dirBook = path.join(dir, 'books', meta.id);
    const chDir = path.join(dirBook, 'chapters');
    const idx = JSON.parse(await fsp.readFile(path.join(chDir, 'index.json'), 'utf8'));
    assert.equal(idx.files.length, 3);
    assert.equal(idx.files[0].file, '第001章-雾起.txt');
    assert.equal(idx.files[1].file, '第002章-回信.txt');
    assert.equal(await fsp.readFile(path.join(chDir, '第001章-雾起.txt'), 'utf8'), '第一段正文。\n\n第二段正文。');
    assert.equal(await bookStore.readChapterTextFile(meta.id, 1), '回信正文。');
    await fsp.access(path.join(dirBook, 'analysis-session.json'));
    assert.equal(JSON.parse(await fsp.readFile(path.join(dirBook, 'analysis-session.json'), 'utf8')).schemaVersion, 1, '新书导入即建立独立分析会话');
    assert.equal(JSON.parse(await fsp.readFile(path.join(dirBook, 'analysis-session.json'), 'utf8')).rollingSummary, '');

    // 标题改动 → 旧文件删除、新文件出现、index 映射更新；正文更新也同步
    await bookStore.renameChapter(meta.id, 0, '第一章 雾港新名');
    const idx2 = JSON.parse(await fsp.readFile(path.join(chDir, 'index.json'), 'utf8'));
    assert.equal(idx2.files.find((f) => f.index === 0).file, '第001章-雾港新名.txt');
    assert.equal(await fsp.readFile(path.join(chDir, '第001章-雾港新名.txt'), 'utf8'), '第一段正文。\n\n第二段正文。');
    let names = await fsp.readdir(chDir);
    assert.ok(!names.includes('第001章-雾起.txt'));
    await bookStore.updateChapter(meta.id, 1, { title: '第二章 新回信', content: '更新后的回信正文。' });
    assert.equal(await bookStore.readChapterTextFile(meta.id, 1), '更新后的回信正文。');
    names = await fsp.readdir(chDir);
    assert.ok(names.includes('第002章-新回信.txt') && !names.includes('第002章-回信.txt'));

    // 删除 chapters/ 模拟旧书 → 幂等补拆分（不调模型），重复调用不改变内容
    await fsp.rm(chDir, { recursive: true, force: true });
    await bookStore.ensureChapterSplitFiles(meta.id);
    const idx3 = JSON.parse(await fsp.readFile(path.join(chDir, 'index.json'), 'utf8'));
    assert.equal(idx3.files.length, 3);
    assert.equal(await bookStore.readChapterTextFile(meta.id, 0), '第一段正文。\n\n第二段正文。');
    assert.equal(idx3.files[0].file, '第001章-雾港新名.txt');
    const again = await bookStore.ensureChapterSplitFiles(meta.id);
    assert.deepEqual(again.files, idx3.files);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// B. 分批发送组批
// ---------------------------------------------------------------------------
test('v0.3.0 buildChapterUnits：默认 4 章 / 9000 字；相邻累计到 maxChapters 或 maxChars 封批；单章超限独立；可关闭/1 章；onlyIndexes 同规则', () => {
  const mk = (index, charCount) => ({ index, title: `第${index + 1}章`, charCount, content: '字'.repeat(charCount) });
  const list = [mk(0, 800), mk(1, 800), mk(2, 5000), mk(3, 1000), mk(4, 1000), mk(5, 9000), mk(6, 700), mk(7, 700), mk(8, 700)];
  const d = buildChapterUnits(list, {});
  // 0+1+2? 800+800+5000=6600<=9000 且 3 章；+3=7600（4 章）封批；5 单章9000 可再+6? 9000+700>9000 → [5]；6,7,8 一批
  assert.deepEqual(d.map((u) => u.indexes), [[0, 1, 2, 3], [4], [5], [6, 7, 8]]);
  assert.deepEqual(buildChapterUnits(list, { batch: { maxChapters: 2, maxChars: 9000 } }).map((u) => u.indexes), [[0, 1], [2, 3], [4], [5], [6, 7], [8]]);
  assert.deepEqual(buildChapterUnits(list, { batch: { maxChapters: 10, maxChars: 3000 } }).map((u) => u.indexes), [[0, 1], [2], [3, 4], [5], [6, 7, 8]]);
  assert.deepEqual(buildChapterUnits(list, { batch: { enabled: false } }).map((u) => u.indexes).length, list.length);
  assert.deepEqual(buildChapterUnits(list, { batch: { maxChapters: 1 } }).map((u) => u.indexes).length, list.length);
  // 单章超过 maxChars 独立成批，不切章
  assert.deepEqual(buildChapterUnits([mk(0, 12000), mk(1, 100)], { batch: { maxChars: 3000, maxChapters: 4 } }).map((u) => u.indexes), [[0], [1]]);
  assert.deepEqual(buildChapterUnits(list, { batch: { maxChapters: 2, maxChars: 9000 }, onlyIndexes: [1, 3, 4, 6] }).map((u) => u.indexes), [[1, 3], [4, 6]]);
  assert.deepEqual(buildChapterUnits([{ index: 0, content: '正文', charCount: 2 }, { index: 1, content: '   ', charCount: 0 }], {}).map((u) => u.indexes), [[0]]);
});

// ---------------------------------------------------------------------------
// C/D. 会话前缀 / 提示词固定前缀 / 精简上下文 / 紧凑 schema
// ---------------------------------------------------------------------------
test('v0.3.0 会话与提示词：固定前缀逐字稳定、指纹变化、滚动摘要/章节/metricsDigest 全在后部；slimContext 压缩固定信息；schema 上限收紧', () => {
  const longProfile = JSON.stringify({ summary: '你偏爱克制留白的叙事。'.repeat(30), style_prefs: [{ pref: '白描' }], plot_type_prefs: [{ type: '克制留白' }] });
  const supplement = '请特别留意对白潜台词。'.repeat(50);
  const ch1 = { index: 0, label: '第1章', title: '雾起', text: '雾从港口漫上来，林晚把退信塞进帆布包。' };
  const ch2 = { index: 1, label: '第2章', title: '回信', text: '周叙白回来那天，港口没有下雨。' };
  const base = { bookTitle: '雾港来信', author: '林晚', tags: ['悬疑', '年代'], existingProfile: longProfile, userSupplement: supplement, slimContext: true };
  const a = buildChapterAnalysisMessages({ ...base, chapters: [ch1], metricsDigest: '【文笔硬指标】METRICS-A', rollingSummary: '' });
  const b = buildChapterAnalysisMessages({ ...base, chapters: [ch2], metricsDigest: '【文笔硬指标】METRICS-B', rollingSummary: '已分析至第 1 章。' });
  assert.equal(a[0].content, b[0].content, '同一书同一会话固定前缀必须逐字相同');
  assert.ok(a[0].content.includes('【提示词版本】' + CHAPTER_PROMPT_VERSION));
  assert.ok(a[0].content.includes('书名：雾港来信') && a[0].content.includes('题材/标签：悬疑、年代'));
  assert.ok(!a[0].content.includes('METRICS-A'), 'metricsDigest 不得拼进 system（否则缓存失效）');
  assert.ok(a[1].content.includes('METRICS-A') && b[1].content.includes('METRICS-B'));
  assert.ok(a[1].content.indexOf('=== 章节 index=0') > a[1].content.indexOf('会话滚动摘要'), '滚动摘要位于前缀后、章节前');
  assert.ok(a[1].content.lastIndexOf('本批文笔硬指标') > a[1].content.indexOf('=== 章节结束 index=0'), '文笔硬指标后置在章节之后');
  assert.ok(b[1].content.includes('已分析至第 1 章。'));
  const full = buildChapterAnalysisMessages({ ...base, chapters: [ch1], metricsDigest: '【文笔硬指标】METRICS-A', slimContext: false });
  assert.ok(a[0].content.length < full[0].content.length, 'slimContext 开启时固定 system 应明显更短');
  assert.ok(full[0].content.includes(longProfile), '关闭 slim 时保留较详细画像');
  assert.ok(full[0].content.includes(supplement));
  const fpBase = buildChapterSystemPrompt({ ...base });
  const fp1 = computePrefixFingerprint(fpBase, { promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  const fpSame = computePrefixFingerprint(buildChapterSystemPrompt({ ...base }), { promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  assert.equal(fp1, fpSame);
  const fpSup = computePrefixFingerprint(buildChapterSystemPrompt({ ...base, userSupplement: '新增。' + supplement }), { promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  const fpTitle = computePrefixFingerprint(buildChapterSystemPrompt({ ...base, bookTitle: '新书名' }), { promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  const fpSlim = computePrefixFingerprint(buildChapterSystemPrompt({ ...base, slimContext: false }), { promptVersion: CHAPTER_PROMPT_VERSION, slimContext: false });
  assert.notEqual(fp1, fpSup); assert.notEqual(fp1, fpTitle); assert.notEqual(fp1, fpSlim);

  const s0 = { ...prepareSession({ existing: null, bookId: 'b_x', prefixFingerprint: fp1, promptVersion: CHAPTER_PROMPT_VERSION, prefixChars: 100, slimContext: true }).session, rollingSummary: '旧摘要', batchesCount: 2 };
  const same = prepareSession({ existing: s0, bookId: 'b_x', prefixFingerprint: fp1, promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  assert.equal(same.session.rollingSummary, '旧摘要'); assert.equal(same.session.batchesCount, 2); assert.equal(same.session.revision, 1);
  const changed = prepareSession({ existing: s0, bookId: 'b_x', prefixFingerprint: fpSup, promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true });
  assert.equal(changed.session.rollingSummary, ''); assert.equal(changed.session.batchesCount, 0); assert.equal(changed.session.revision, 2);
  const reset = prepareSession({ existing: s0, bookId: 'b_x', prefixFingerprint: fp1, promptVersion: CHAPTER_PROMPT_VERSION, slimContext: true, reset: true });
  assert.equal(reset.session.rollingSummary, ''); assert.equal(reset.session.batchesCount, 0); assert.equal(reset.session.revision, 2);
  const rs = buildRollingSummary({ chapterResults: [{ index: 4, title: '第五章', summary: '主角在港口等回信。' }], progress: { done: 5, need: 10 } });
  assert.ok(rs.length <= 320 && rs.includes('第 5 章') && rs.includes('主角在港口等回信'));
  assert.equal(publicSession(s0).rollingSummary, '旧摘要');

  // 紧凑逐章 schema 收口（超限输入被截断/丢弃）
  const text = '雾从港口漫上来的时候，林晚把最后一封退信塞进帆布包。周叙白回来那天，港口没有下雨。旧钟的指针停在七点一刻。';
  const validator = makeChapterValidator(text);
  const raw = {
    summary: '很'.repeat(80), sceneType: '氛围',
    plotPoints: Array.from({ length: 6 }, (_, i) => `要点${i}` + '很'.repeat(40)),
    characters: ['甲', '乙', '丙', '丁', '戊', '己'], plotTypes: ['一二三四五六七八九十十一十二十三', 'b', 'c', 'd'],
    style: Array.from({ length: 4 }, () => ({ aspect: '句法', observation: '观'.repeat(60) })),
    structure: Array.from({ length: 4 }, () => ({ aspect: '钩子', observation: '结'.repeat(60) })),
    cautions: ['a'.repeat(40), 'b'.repeat(40), 'c'.repeat(40)],
    quotes: [{ text: '雾从港口漫上来的时候，林晚把最后一封退信塞进帆布包。', tag: '文笔' }, { text: '周叙白回来那天，港口没有下雨。', tag: '情节' }, { text: '旧钟的指针停在七点一刻。', tag: '情节' }],
    anchor: { text: '旧钟的指针停在七点一刻。' },
  };
  const cleaned = sanitizeChapterAnalysisResult(raw, { validator, chapterIndex: 0, chapterTitle: '雾起' });
  assert.ok(cleaned.result.summary.length <= 50);
  assert.equal(cleaned.result.plotPoints.length, 3); assert.ok(cleaned.result.plotPoints.every((x) => x.length <= 25));
  assert.equal(cleaned.result.characters.length, 4); assert.equal(cleaned.result.plotTypes.length, 3); assert.ok(cleaned.result.plotTypes.every((x) => x.length <= 12));
  assert.equal(cleaned.result.style.length, 2); assert.ok(cleaned.result.style.every((x) => x.observation.length <= 30));
  assert.equal(cleaned.result.structure.length, 2); assert.ok(cleaned.result.structure.every((x) => x.observation.length <= 30));
  assert.equal(cleaned.result.cautions.length, 2); assert.ok(cleaned.result.cautions.every((x) => x.length <= 25));
  assert.equal(cleaned.result.quotes.length, 2); assert.ok(cleaned.result.quotes.every((x) => x.text.length <= 30));
  assert.ok(cleaned.result.anchor && cleaned.result.anchor.text.length <= 30);
});

// ---------------------------------------------------------------------------
// E. usage 缓存/推理字段 + 价目/费用估算（高峰/空闲）
// ---------------------------------------------------------------------------
test('v0.3.0 usage/费用：normalizeUsage 采集缓存命中/未命中/推理；官方 DeepSeek flash 高峰/空闲价估算；其它通道不估算', () => {
  const u1 = normalizeUsage({ prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, prompt_cache_hit_tokens: 800, prompt_cache_miss_tokens: 200, completion_tokens_details: { reasoning_tokens: 50 } });
  assert.deepEqual(u1, { promptTokens: 1000, completionTokens: 200, totalTokens: 1200, reasoningTokens: 50, cacheHitTokens: 800, cacheMissTokens: 200 });
  const u2 = normalizeUsage({ prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, prompt_tokens_details: { cached_tokens: 600 }, completion_tokens_details: { reasoning_tokens: 0 } });
  assert.equal(u2.cacheHitTokens, 600); assert.equal(u2.cacheMissTokens, 400); assert.equal(u2.reasoningTokens, 0);

  // 北京时间：周五 10:00 / 12:00 / 14:00 / 18:00；周末空闲
  assert.equal(pricePeriod(new Date('2027-01-01T02:00:00Z')), 'peak'); // 周五 10:00
  assert.equal(pricePeriod(new Date('2027-01-01T04:00:00Z')), 'offpeak'); // 周五 12:00
  assert.equal(pricePeriod(new Date('2027-01-01T06:00:00Z')), 'peak'); // 周五 14:00
  assert.equal(pricePeriod(new Date('2027-01-01T10:00:00Z')), 'offpeak'); // 周五 18:00
  assert.equal(pricePeriod(new Date('2027-01-02T02:00:00Z')), 'offpeak'); // 周六 10:00
  assert.equal(pricePeriod(new Date('2027-01-01T02:00:00Z'), { holidays: ['2027-01-01'] }), 'offpeak');
  const official = pricingInfo({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' });
  assert.equal(official.eligible, true);
  assert.equal(pricingInfo({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-v4-pro' }).eligible, false);
  assert.equal(pricingInfo({ provider: 'custom', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' }).eligible, false);
  assert.equal(pricingInfo({ provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'deepseek-flash' }).eligible, false);
  const usage = { promptTokens: 1000000, cacheHitTokens: 600000, cacheMissTokens: 400000, completionTokens: 100000 };
  const peak = estimateUsageCost(usage, official, { at: new Date('2027-01-01T02:00:00Z') });
  assert.ok(Math.abs(peak.amount - 1.624) < 1e-9, `peak=${peak.amount}`);
  assert.equal(peak.period, 'peak'); assert.equal(peak.currency, 'CNY'); assert.ok(peak.amountText.startsWith('¥'));
  const off = estimateUsageCost(usage, official, { at: new Date('2027-01-02T02:00:00Z') });
  assert.ok(Math.abs(off.amount - 0.812) < 1e-9, `off=${off.amount}`);
  assert.equal(off.period, 'offpeak');
  assert.equal(estimateUsageCost(usage, { eligible: false }), null);
  const pre = estimateTokensCost({ inputTokens: 1000000, outputTokens: 100000 }, official, { at: new Date('2027-01-01T02:00:00Z') });
  assert.ok(Math.abs(pre.amount - (2 + 0.8)) < 1e-9);
  const cat = pricingCatalog(new Date('2027-01-01T02:00:00Z'), { map: official });
  assert.equal(cat.period, 'peak'); assert.equal(cat.prices.peak.cacheMiss, 2); assert.equal(cat.prices.offpeak.output, 4); assert.equal(cat.analysis.map.eligible, true);
});

// ---------------------------------------------------------------------------
// D. 默认 taste.map=off + 设置迁移（shortMerge→batch；旧保存 taste.map→off；之后尊重用户修改）
// ---------------------------------------------------------------------------
test('v0.3.0 设置迁移：taste.map 默认/旧配置迁移为 off；shortMerge 自动迁移为 batch；slimContext/lenientQuoteDegrade 默认开；之后尊重用户修改', async () => {
  const defs = buildDefaultTaskModels();
  assert.equal(TASKS.every((t) => defs[t.id].thinking === (t.id === 'taste.map' ? 'off' : 'auto')), true);
  assert.equal(defs['taste.map'].thinking, 'off');
  const dir = await makeTempDir('settings-v030');
  try {
    const file = path.join(dir, 'settings.json');
    await fsp.writeFile(file, JSON.stringify({
      analysis: { shortMerge: { enabled: false, threshold: 2000, maxBatchChars: 12000 } },
      taskModels: { 'taste.map': { thinking: 'high' }, 'taste.reduce': { thinking: 'high' }, outline: { thinking: 'low' } },
    }));
    const store = new SettingsStore({ filePath: file, env: {}, logger: silentLogger });
    await store.ready();
    const eff = store.getEffective();
    assert.equal(eff.analysis.batch.enabled, false);
    assert.equal(eff.analysis.batch.maxChapters, 4);
    assert.equal(eff.analysis.batch.maxChars, 12000);
    assert.equal(eff.analysis.shortMerge, undefined);
    assert.equal(eff.analysis.slimContext, true);
    assert.equal(eff.analysis.lenientQuoteDegrade, true);
    assert.equal(eff.taskModels['taste.map'].thinking, 'off', '旧保存的 taste.map.thinking 首次迁移为 off');
    assert.equal(eff.taskModels['taste.reduce'].thinking, 'high');
    assert.equal(eff.taskModels.outline.thinking, 'low');

    // 首次保存写入迁移标记并保留 off
    await store.update({ analysis: { slimContext: false } });
    const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
    assert.equal(saved.migrations.v030, true);
    assert.equal(store.getEffective().analysis.slimContext, false);
    assert.equal(store.getEffective().taskModels['taste.map'].thinking, 'off');
    // 迁移后用户显式改为 high → 尊重用户
    await store.update({ taskModels: { 'taste.map': { thinking: 'high' } } });
    assert.equal(store.getEffective().taskModels['taste.map'].thinking, 'high');
    const store2 = new SettingsStore({ filePath: file, env: {}, logger: silentLogger });
    await store2.ready();
    assert.equal(store2.getEffective().taskModels['taste.map'].thinking, 'high');

    // 新 store 默认值与合法性校验
    const fresh = new SettingsStore({ filePath: path.join(dir, 'fresh.json'), env: {}, logger: silentLogger });
    await fresh.ready();
    assert.equal(fresh.getEffective().analysis.batch.enabled, true);
    assert.equal(fresh.getEffective().analysis.batch.maxChapters, 4);
    assert.equal(fresh.getEffective().analysis.batch.maxChars, 9000);
    await assert.rejects(() => fresh.update({ analysis: { batch: { maxChapters: 11 } } }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => fresh.update({ analysis: { batch: { maxChars: 100 } } }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => fresh.update({ analysis: { batch: { maxChars: 20001 } } }), (e) => e.code === 'VALIDATION_ERROR');
    await fresh.update({ analysis: { batch: { maxChapters: 2, maxChars: 6000 } } });
    assert.equal(fresh.getEffective().analysis.batch.maxChapters, 2);
    await fresh.update({ analysis: { batch: { enabled: false } } });
    assert.equal(fresh.getEffective().analysis.batch.enabled, false);
    assert.equal(fresh.getEffective().analysis.batch.maxChapters, 2, '切换 enabled 不应重置自定义分批上限');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// B/C. E2E：分批发送 + 固定 JSON 回填 + 会话（前缀稳定/滚动摘要/batchesCount/reset）+ 默认 taste.map off + usage 缓存字段
// ---------------------------------------------------------------------------
test('v0.3.0 E2E：默认 taste.map off + 分批发送按章回填 + 会话前缀稳定/滚动摘要/批次数/reset + usage 缓存命中字段 + pricing/analysis-session API', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const upstream = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  const { api } = ctx;
  try {
    const bookId = await importTxt(api, SAMPLE_TXT);
    const st = (await api('/api/v1/settings')).body.data.settings;
    assert.equal(st.taskModels['taste.map'].thinking, 'off');
    assert.equal(st.analysis.batch.enabled, true); assert.equal(st.analysis.batch.maxChapters, 4); assert.equal(st.analysis.batch.maxChars, 9000);
    assert.equal(st.analysis.slimContext, true); assert.equal(st.analysis.lenientQuoteDegrade, true);
    const pricing = await api('/api/v1/pricing');
    assert.equal(pricing.status, 200); assert.equal(pricing.body.data.model, 'deepseek-flash'); assert.ok(['peak', 'offpeak'].includes(pricing.body.data.period));
    assert.equal(typeof pricing.body.data.analysis['taste.map'].eligible, 'boolean');

    let r = await api('/api/v1/settings', { method: 'PUT', body: { analysis: { concurrency: 1, styleMetrics: false, styleFit: false } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    let task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(taste.state.chapterCalls, 1, '3 章默认合为 1 批');
    assert.equal(taste.state.chapterReduceCalls, 1);
    // 默认 taste.map=off → 请求体 reasoning_effort:'none'；reduce 默认 auto → 不传思考参数
    assert.equal(taste.state.lastChapterPrompts[0].sys.includes('你是一位严谨的小说逐章分析师'), true);
    const mapPromptSys = taste.state.lastChapterPrompts[0].sys;
    assert.ok(!mapPromptSys.includes('文笔硬指标'), 'chapter system 不包含 metricsDigest');
    assert.ok(taste.state.lastChapterPrompts[0].user.includes('index=0、index=1、index=2'));
    const chatReqs = upstream.requests.filter((x) => x.path === '/v1/chat/completions');
    const mapReq = chatReqs.find((x) => String(x.body?.messages?.[0]?.content || '').includes('你是一位严谨的小说逐章分析师'));
    assert.equal(mapReq.body.reasoning_effort, 'none', '默认 taste.map=off（DeepSeek off→none）');
    // usage：缓存命中/未命中/推理字段进入 task.result 与 lastRun
    assert.equal(task.result.usage.cacheHitTokens, 700); assert.equal(task.result.usage.cacheMissTokens, 500); assert.equal(task.result.usage.reasoningTokens, 0);
    assert.equal(task.result.usage.promptTokens, 1212); assert.equal(task.result.usage.completionTokens, 324);
    let a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert.equal(a.lastRun.usage.cacheHitTokens, 700); assert.equal(a.lastRun.usage.cacheMissTokens, 500); assert.equal(a.lastRun.usage.reasoningTokens, 0);
    assert.equal(a.lastRun.usage.costEstimate, undefined, '非官方 DeepSeek 通道（mock baseUrl）不估算费用');
    // 会话：前缀指纹稳定 + 滚动摘要/批次数 + API
    let sess = (await api(`/api/v1/books/${bookId}/analysis-session`)).body.data.session;
    assert.match(sess.prefixFingerprint, /^[0-9a-f]{32}$/);
    assert.equal(sess.batchesCount, 1); assert.equal(sess.slimContext, true); assert.ok(sess.rollingSummary.length > 0);
    const fp0 = sess.prefixFingerprint; const rev0 = sess.revision; const roll0 = sess.rollingSummary;
    // 单章重分析：复用同一会话（指纹稳定、batchesCount+1、滚动摘要更新、不自动总评）
    r = await api(`/api/v1/books/${bookId}/chapters/0/analyze`, { method: 'POST', body: {} });
    let t2 = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(t2.status, 'completed', JSON.stringify(t2.error));
    assert.equal(taste.state.chapterReduceCalls, 1, '单章重分析不自动总评');
    assert.equal(taste.state.lastChapterPrompts[1].sys, mapPromptSys, '同一会话内 system 固定前缀逐字不变');
    sess = (await api(`/api/v1/books/${bookId}/analysis-session`)).body.data.session;
    assert.equal(sess.prefixFingerprint, fp0); assert.equal(sess.revision, rev0); assert.equal(sess.batchesCount, 2); assert.notEqual(sess.rollingSummary, roll0);
    // reset：清空并新建会话记忆（指纹仍同前缀，但 revision+1、滚动摘要重建/批次数重新计数）
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { mode: 'chapter', reset: true } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    sess = (await api(`/api/v1/books/${bookId}/analysis-session`)).body.data.session;
    assert.equal(sess.prefixFingerprint, fp0); assert.equal(sess.revision, rev0 + 1); assert.equal(sess.batchesCount, 1);
    assert.equal(taste.state.chapterCalls, 3, 'reset 后 3 章 1 批 + 自动总评');
  } finally {
    await ctx.close();
    await upstream.close();
  }
});

// ---------------------------------------------------------------------------
// B/D. 缺章只单独重试缺的章；lenientQuoteDegrade 开/关；content_filter 不盲目重试
// ---------------------------------------------------------------------------
test('v0.3.0 分批回填：缺章只单独重试缺的章（不整批重发）；lenient 开=坏引文本地降级不重试；lenient 关=只重试降级章；content_filter 不重试', async () => {
  // 1) 缺章：首轮返回 index 0、2，缺 1 → 第二轮只发 index=1
  {
    const taste = createTasteMockHandler({ state: { chapterOmitCounts: { 1: 1 } } });
    const upstream = await startMockUpstream(taste.handler, { state: taste.state });
    const ctx = await startTestApp({ env: modelEnv(upstream) });
    try {
      assert.equal((await putAnalysis(ctx.api, { concurrency: 1, lenientQuoteDegrade: true, styleMetrics: false })).status, 200);
      const bookId = await importTxt(ctx.api, SAMPLE_TXT);
      let r = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
      const task = await waitForTask(ctx.api, r.body.data.taskId, { timeoutMs: 30000 });
      assert.equal(task.status, 'completed', JSON.stringify(task.error));
      assert.equal(taste.state.chapterCalls, 2, '整批 1 次 + 缺失章单独重试 1 次（不整批重发）');
      const second = taste.state.lastChapterPrompts[1];
      assert.ok(second.user.includes('index=1') && !second.user.includes('index=0') && !second.user.includes('index=2'), '重试请求只包含缺失章');
      assert.equal(second.sys, taste.state.lastChapterPrompts[0].sys, '单章重试仍共享同一固定前缀');
      const list = (await ctx.api(`/api/v1/books/${bookId}/chapter-analyses?limit=10`)).body.data.items;
      const by = Object.fromEntries(list.map((it) => [it.index, it]));
      assert.equal(by[0].status, 'done'); assert.equal(by[1].status, 'done'); assert.equal(by[2].status, 'done');
      const d1 = (await ctx.api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data.record;
      const d0 = (await ctx.api(`/api/v1/books/${bookId}/chapters/0/analysis`)).body.data.record;
      assert.equal(d1.attempts, 2); assert.equal(d0.attempts, 1);
      assert.equal(task.result.usage.calls, 3, '2 次 map + 1 次 reduce');
      assert.equal(task.result.usage.retries, 1);
    } finally { await ctx.close(); await upstream.close(); }
  }
  // 2) lenient 开：坏引文只本地丢弃，首次即接受（不重试该章）
  let lenientBook = null;
  {
    const taste = createTasteMockHandler({ state: { chapterInvalidCounts: { 1: 99 } } });
    const upstream = await startMockUpstream(taste.handler, { state: taste.state });
    const ctx = await startTestApp({ env: modelEnv(upstream) });
    try {
      assert.equal((await putAnalysis(ctx.api, { concurrency: 1, lenientQuoteDegrade: true, styleMetrics: false })).status, 200);
      const bookId = await importTxt(ctx.api, SAMPLE_TXT);
      lenientBook = bookId;
      const r = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
      const task = await waitForTask(ctx.api, r.body.data.taskId, { timeoutMs: 30000 });
      assert.equal(task.status, 'completed', JSON.stringify(task.error));
      assert.equal(taste.state.chapterCalls, 1, 'lenient 开：引文坏不触发整章重试');
      const d1 = (await ctx.api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data.record;
      assert.equal(d1.status, 'done'); assert.equal(d1.degraded, true); assert.equal(d1.attempts, 1);
      assert.equal(d1.stats.quotesDropped, 1); assert.equal(d1.result.quotes.length, 1, '第 1 章有效引文保留');
      assert.ok((task.result.warnings || []).some((w) => w.includes('第 2 章') && w.includes('降级')));
      assert.equal(task.result.usage.retries, 0);
    } finally { await ctx.close(); await upstream.close(); }
  }
  // 3) lenient 关：降级章按 maxMapRetries 单独重试（不重发成功章）；仅 1 章坏引文
  {
    const taste = createTasteMockHandler({ state: { chapterInvalidCounts: { 1: 99 } } });
    const upstream = await startMockUpstream(taste.handler, { state: taste.state });
    const ctx = await startTestApp({ env: modelEnv(upstream) });
    try {
      assert.equal((await putAnalysis(ctx.api, { concurrency: 1, lenientQuoteDegrade: false, maxMapRetries: 1, styleMetrics: false })).status, 200);
      const bookId = await importTxt(ctx.api, SAMPLE_TXT);
      const r = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
      const task = await waitForTask(ctx.api, r.body.data.taskId, { timeoutMs: 30000 });
      assert.equal(task.status, 'completed', JSON.stringify(task.error));
      assert.equal(taste.state.chapterCalls, 2, '首批 3 章 + 只重试降级章 1 次');
      const second = taste.state.lastChapterPrompts[1];
      assert.ok(second.user.includes('index=1') && !second.user.includes('index=0') && !second.user.includes('index=2'));
      const d1 = (await ctx.api(`/api/v1/books/${bookId}/chapters/1/analysis`)).body.data.record;
      const d0 = (await ctx.api(`/api/v1/books/${bookId}/chapters/0/analysis`)).body.data.record;
      assert.equal(d1.attempts, 2); assert.equal(d1.degraded, true); assert.equal(d0.attempts, 1);
    } finally { await ctx.close(); await upstream.close(); }
  }
  // 4) content_filter：不盲目重试（仅 1 次请求），整批章节 failed
  {
    const taste = createTasteMockHandler({ state: { chapterContentFilterCount: 5 } });
    const upstream = await startMockUpstream(taste.handler, { state: taste.state });
    const ctx = await startTestApp({ env: modelEnv(upstream) });
    try {
      assert.equal((await putAnalysis(ctx.api, { concurrency: 1, lenientQuoteDegrade: true, styleMetrics: false })).status, 200);
      const bookId = await importTxt(ctx.api, SAMPLE_TXT);
      const r = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
      assert.equal(r.status, 202, JSON.stringify(r.body));
      const task = await waitForTask(ctx.api, r.body.data.taskId, { timeoutMs: 30000 });
      assert.equal(task.status, 'failed');
      assert.equal(taste.state.chapterCalls, 1, 'content_filter 不重试（不盲重试）');
      assert.equal(task.result, null);
      const list = (await ctx.api(`/api/v1/books/${bookId}/chapter-analyses?status=failed&limit=10`)).body.data.items;
      assert.equal(list.length, 3);
      assert.equal(list[0].error?.finishReason, 'content_filter');
    } finally { await ctx.close(); await upstream.close(); }
  }
  assert.ok(lenientBook);
});

// ---------------------------------------------------------------------------
// F. 写作端上下文布局：稳定前缀在前、易变内容/用户指令在后（缓存友好）
// ---------------------------------------------------------------------------
test('v0.3.0 写作端上下文：稳定前缀（口味档案/圣经/世界观/原作素材）在前；本章大纲、前情、例句、用户当前要求在后；system 保持固定模板', () => {
  const profile = 'PROFILE_MARKER：克制白描，留白收束。';
  const bible = 'BIBLE_MARKER：林晚是邮差；周叙白是船长。';
  const world = 'WORLD_MARKER：雾港终年有雾。';
  const source = 'SOURCE_MARKER：原作素材段落。';
  const chars = 'CHAR_MARKER：林晚。';
  const fore = 'FORE_MARKER：半枚船票。';
  const recap = 'RECAP_MARKER：上一章结尾。';
  const examples = 'EXAMPLE_MARKER：例句一。';
  const brief = 'BRIEF_MARKER：本章大纲。';
  const req = 'REQUEST_MARKER：用户当前要求。';
  const m = buildChapterMessages({ userRequest: req, modeLabel: '原创参照', tasteProfile: profile, chapterBrief: brief, onstageCharacters: chars, relevantForeshadowing: fore, worldRules: world, recap, retrievedExamples: examples, targetWords: 2000, sourceRefs: source, avoidWords: ['瞳孔骤缩'] });
  const user = m[1].content;
  const idx = (s) => { const i = user.indexOf(s); assert.ok(i >= 0, `缺少 ${s}`); return i; };
  // v0.5.3 缓存前缀布局：稳定前缀（全文大纲/故事圣经/口味/口吻卡）在前；动态区（世界观/原作/人物/伏笔/例句/前情/上一章/当前章/用户要求）在后
  assert.ok(idx('【全书大纲') < idx(profile));
  assert.ok(idx(profile) < idx(world)); assert.ok(idx(world) < idx(source)); assert.ok(idx(source) < idx(chars));
  assert.ok(idx(chars) < idx(fore)); assert.ok(idx(fore) < idx(examples)); assert.ok(idx(examples) < idx(recap));
  assert.ok(idx(recap) < idx(brief)); assert.ok(idx(brief) < idx(req));
  assert.ok(user.includes('—— 以下为易变内容'), '应有缓存边界标记');
  assert.ok(idx(req) > idx(brief) && user.slice(idx(req)).includes('请写本章正文'), '用户当前要求应位于最后一段附近（优先级 + recency）');
  // system 不拼接档案/圣经等易变素材（保持固定模板）
  assert.ok(!m[0].content.includes('PROFILE_MARKER') && !m[0].content.includes('BIBLE_MARKER') && !m[0].content.includes('REQUEST_MARKER'));
  const o = buildOutlineMessages({ userIdea: 'IDEA_MARKER 写一个港口故事', modeLabel: '原创参照', tasteProfile: profile, sourceRefs: source, lengthHint: '5 章' });
  assert.ok(o[1].content.indexOf('PROFILE_MARKER') < o[1].content.indexOf('IDEA_MARKER'));
  const e = buildEditMessages({ operationKey: 'polish', userRequest: req, targetText: 'TARGET_MARKER 正文', storyBible: bible, recap, tasteProfile: profile, lengthHint: '保持', sourceRefs: source });
  assert.ok(e[1].content.indexOf('全书大纲') < e[1].content.indexOf('BIBLE_MARKER'));
  assert.ok(e[1].content.indexOf('BIBLE_MARKER') < e[1].content.indexOf('PROFILE_MARKER'));
  assert.ok(e[1].content.indexOf('PROFILE_MARKER') < e[1].content.indexOf('RECAP_MARKER'));
  assert.ok(e[1].content.indexOf('TARGET_MARKER') < e[1].content.indexOf('REQUEST_MARKER'));
  const c = buildChatReplyMessages({ projectTitle: '雾港', modeLabel: '原创参照', chapterTitle: '第 3 章', chapterBrief: brief, storyBible: bible, recap, tasteProfile: profile, recentMessages: [{ role: 'user', content: 'RECENT_MARKER 最近消息' }], message: 'MESSAGE_MARKER 用户消息' });
  assert.ok(c[1].content.indexOf('PROFILE_MARKER') < c[1].content.indexOf('BIBLE_MARKER'));
  assert.ok(c[1].content.indexOf('BIBLE_MARKER') < c[1].content.indexOf('RECENT_MARKER'));
  assert.ok(c[1].content.indexOf('RECENT_MARKER') < c[1].content.indexOf('MESSAGE_MARKER'));
});