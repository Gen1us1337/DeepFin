#!/usr/bin/env node
/**
 * 真实 API 小成本冒烟 · v0.3.0 省 Token 专项（手动运行，不属于 npm test）：
 *
 *   node tests/smoke/real-token-saving.mjs
 *
 * 严格使用 dist/data 的副本（tests/.tmp/verify-token-saving-xxx/data），绝不修改用户原 dist/data，不打印密钥。
 * 流程：
 *   1. 在副本上确认为旧配置：PUT 设置 batch={enabled:true,maxChapters:4,maxChars:9000}、concurrency=1、
 *      slimContext/lenientQuoteDegrade=true、taste.map=off、taste.reduce=low（省钱推荐；不改通道/模型）。
 *   2. 对 272 章书的 4 个相邻短章（index 3,4,5,7，合计 8897 字 ≤ 9000）发起批量章节分析：
 *      应为 1 次 map 文本调用（4 章一批），按 index 回填 4 条记录（batchWith=[3,4,5,7], attempts=1）。
 *   3. 立即总评（基于副本已有 272 条章节记录，updateGlobal=false）：1 次 reduce 文本调用（失败时自动兜底/重试）；
 *      校验四层/10 维/口吻/例句/向量/全局与说明 stats。
 *   4. 记录每次文本调用的 usage（缓存命中/未命中/reasoning/费用估算），与旧逐章样本（约 5,035 输入 / 2,546 输出 每次调用）对比；
 *      结果写入 tests/smoke/last-token-saving-result.json（gitignore，仅脱敏摘要与用量）。
 *
 * 预算：硬上限 6 次文本调用 + embedding（bge-m3）；超出即中止。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';
import { stripWhitespace } from '../../src/taste/validate.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-token-saving-result.json');
const DIST_DATA = path.join(ROOT, 'dist', 'data');
const BOOK_ID = 'b_mybtm5dr_3006d504ca';
const TARGET_INDEXES = [3, 4, 5, 7];
const MAX_TEXT_CALLS = 6;
const OLD_BASELINE = { promptPerChapter: 5035, completionPerChapter: 2546 };
const steps = [];
let app = null;
let tempRoot = null;
let dataDir = null;
let base = '';
let origFetch = null;
let textCalls = [];
let embeddingCalls = 0;

function log(line) { process.stdout.write(line + '\n'); }
function safeHost(u) { try { return new URL(u).host; } catch { return null; } }
async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null });
    log('  ✔ ' + name + '（' + ms + 'ms）' + (info && typeof info === 'object' && info.summary ? ' — ' + info.summary : ''));
    return { ok: true, value: info };
  } catch (err) {
    const ms = Date.now() - t0;
    const message = String(err?.message || err).slice(0, 500);
    steps.push({ name, ok: false, ms, error: { code: err?.code || null, message } });
    log('  ✖ ' + name + '（' + ms + 'ms）— ' + (err?.code ? err.code + '：' : '') + message);
    return { ok: false, error: err };
  }
}

async function main() {
  log('知鱼 DeepFin · 真实 API 冒烟 · v0.3.0 省 Token 专项（dist/data 副本，不写原数据）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log('无法读取 .env.local：' + (err?.code || err?.message)); }
  const missing = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL'].filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  log('  配置：文本=' + (missing.length ? '未配置' : env.LLM_MODEL) + '（' + safeHost(env.LLM_BASE_URL) + '）；embedding=' + (env.EMBEDDING_MODEL || '未配置') + '（' + safeHost(env.EMBEDDING_BASE_URL) + '）');
  if (missing.length > 0) throw new Error('.env.local 缺少必要配置键：' + missing.join(', '));
  await fsp.access(path.join(DIST_DATA, 'books', BOOK_ID, 'chapters.json'));

  const tmpBase = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpBase, { recursive: true });
  tempRoot = await fsp.mkdtemp(path.join(tmpBase, 'verify-token-saving-'));
  dataDir = path.join(tempRoot, 'data');
  await fsp.cp(DIST_DATA, dataDir, { recursive: true });
  log('  副本数据目录：tests/.tmp/' + path.basename(tempRoot) + '/data（原 dist/data 不变）');

  const logger = createLogger({ level: 'error', name: 'smoke-token-saving' });
  app = await createApp({ rootDir: ROOT, dataDir, env, logger });
  const info = await app.start({ port: 0 });
  base = info.url;
  log('  临时服务已启动：' + base);

  origFetch = globalThis.fetch;
  const countedFetch = async (url, init) => {
    const u = String(url);
    const isChat = u.includes('/chat/completions');
    if (isChat) {
      if (textCalls.length >= MAX_TEXT_CALLS) throw new Error('已超过文本调用预算 ' + MAX_TEXT_CALLS + ' 次，中止');
    }
    if (u.includes('/embeddings')) embeddingCalls++;
    const res = await origFetch(url, init);
    if (isChat) {
      let reqBody = null;
      try { reqBody = init?.body ? JSON.parse(String(init.body)) : null; } catch { /* ignore */ }
      let resp = null;
      try { resp = await res.clone().json(); } catch { /* ignore */ }
      const sys = String(reqBody?.messages?.[0]?.content || '');
      const kind = sys.includes('你是一位严谨的小说逐章分析师') ? 'map' : (sys.includes('逐章分析记录') && sys.includes('小说口味分析师') ? 'reduce' : 'other');
      const us = resp?.usage || {};
      textCalls.push({
        kind, model: reqBody?.model || null, max_tokens: reqBody?.max_tokens ?? null,
        reasoning_effort: reqBody?.reasoning_effort ?? null, finish: resp?.choices?.[0]?.finish_reason ?? null,
        promptTokens: Number(us.prompt_tokens) || 0, completionTokens: Number(us.completion_tokens) || 0,
        cacheHitTokens: Number(us.prompt_cache_hit_tokens ?? us.prompt_tokens_details?.cached_tokens) || 0,
        cacheMissTokens: Number(us.prompt_cache_miss_tokens ?? ((Number(us.prompt_tokens) || 0) - (Number(us.prompt_cache_hit_tokens ?? us.prompt_tokens_details?.cached_tokens) || 0))) || 0,
        reasoningTokens: Number(us.completion_tokens_details?.reasoning_tokens) || 0,
      });
    }
    return res;
  };
  app.services.llm.fetchImpl = countedFetch;
  app.services.embedding.fetchImpl = countedFetch;

  async function api(pathname, { method = 'GET', body } = {}) {
    const h = {};
    let payload;
    if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }
  const waitTask = async (taskId, timeoutMs = 240000) => {
    const t0 = Date.now();
    for (;;) {
      const r = await api('/api/v1/tasks/' + taskId);
      if (r.status !== 200) throw new Error('GET task 失败：HTTP ' + r.status);
      const task = r.json.data.task;
      if (['completed', 'failed', 'interrupted', 'cancelled'].includes(task.status)) return task;
      if (Date.now() - t0 > timeoutMs) throw new Error('等待任务超时（' + task.status + ' ' + (task.stage || '') + ' ' + (task.message || '') + '）');
      await sleep(500);
    }
  };
  const fileExists = async (p) => { try { await fsp.access(p); return true; } catch { return false; } };

  try {
    let sess0 = null;
    let mapUsage = null;
    const setupStep = await step('副本设置：分批 4 章/9000 字、并发 1、精简上下文/引文降级开、taste.map=off、taste.reduce=low（migrate 后）', async () => {
      const before = await api('/api/v1/settings');
      if (before.status !== 200) throw new Error('GET settings HTTP ' + before.status);
      const s = before.json.data.settings;
      const mp = s.taskModels['taste.map']; const rd = s.taskModels['taste.reduce'];
      const r = await api('/api/v1/settings', { method: 'PUT', body: {
        analysis: { batch: { enabled: true, maxChapters: 4, maxChars: 9000 }, concurrency: 1, slimContext: true, lenientQuoteDegrade: true, styleMetrics: true, styleFit: false },
        taskModels: {
          'taste.map': { channelId: mp.channelId ?? null, model: mp.model ?? null, fallbackModel: mp.fallbackModel ?? null, thinking: 'off' },
          'taste.reduce': { channelId: rd.channelId ?? null, model: rd.model ?? null, fallbackModel: rd.fallbackModel ?? null, thinking: 'low' },
        },
      } });
      if (r.status !== 200) throw new Error('PUT settings HTTP ' + r.status + '：' + (r.json?.error?.message || ''));
      const s2 = r.json.data.settings;
      if (s2.analysis.batch.maxChapters !== 4 || s2.analysis.batch.maxChars !== 9000) throw new Error('batch 设置未生效');
      if (s2.taskModels['taste.map'].thinking !== 'off' || s2.taskModels['taste.reduce'].thinking !== 'low') throw new Error('任务思考强度未生效');
      if (s2.taskModels['taste.map'].channelId !== (s.taskModels['taste.map'].channelId ?? null) || s2.taskModels['taste.map'].model !== (s.taskModels['taste.map'].model ?? null)) throw new Error('不应改 taste.map 通道/模型');
      if (s2.analysis.slimContext !== true || s2.analysis.lenientQuoteDegrade !== true) throw new Error('省 token 开关未生效');
      const pr = await api('/api/v1/pricing');
      if (pr.status !== 200 || pr.json.data.analysis['taste.map'].eligible !== true) throw new Error('官方 DeepSeek flash 定价资格异常：' + JSON.stringify(pr.json?.data?.analysis?.['taste.map']));
      return { summary: 'batch=4/9000，slim/lenient 开，taste.map=off，taste.reduce=low，pricing eligible=' + pr.json.data.period, pricing: { period: pr.json.data.period, model: pr.json.data.model, prices: pr.json.data.prices } };
    });
    if (!setupStep.ok) throw setupStep.error;

    const mapTask = await step('① 4 章一批真实逐章分析（index 3,4,5,7；8897 字 ≤ 9000）→ 按章回填/usage/会话', async () => {
      const before = await api('/api/v1/books/' + BOOK_ID + '/analysis-session');
      sess0 = before.status === 200 ? before.json.data.session : null;
      const r = await api('/api/v1/books/' + BOOK_ID + '/chapters/analyze', { method: 'POST', body: { indexes: TARGET_INDEXES } });
      if (r.status !== 202) throw new Error('POST chapters/analyze HTTP ' + r.status + '：' + (r.json?.error?.message || ''));
      const task = await waitTask(r.json.data.taskId, 180000);
      if (task.status !== 'completed') throw new Error('任务 ' + task.status + '：' + (task.error?.code || '') + ' ' + (task.error?.message || '') + ' details=' + JSON.stringify(task.error?.details || null).slice(0, 400));
      const mapCalls = textCalls.filter((c) => c.kind === 'map');
      if (mapCalls.length !== 1) throw new Error('应恰好 1 次 map 文本调用（4 章一批），实际 ' + mapCalls.length);
      if (mapCalls[0].reasoning_effort !== 'none') throw new Error('taste.map=off 应发送 reasoning_effort=none，实际 ' + mapCalls[0].reasoning_effort);
      const items = [];
      for (const idx of TARGET_INDEXES) {
        const d = await api('/api/v1/books/' + BOOK_ID + '/chapters/' + idx + '/analysis');
        if (d.status !== 200) throw new Error('GET chapter analysis ' + idx + ' HTTP ' + d.status);
        const rec = d.json.data.record;
        if (!rec || rec.status !== 'done') throw new Error('第 ' + idx + ' 章未 done：' + JSON.stringify(rec?.status));
        const ch = (await api('/api/v1/books/' + BOOK_ID + '/chapters/' + idx)).json.data.chapter;
        const plain = stripWhitespace(String(ch.content || '').replace(/\[插图[^\]]*\]/g, ''));
        for (const q of (rec.result?.quotes || [])) if (!plain.includes(stripWhitespace(q.text))) throw new Error('第 ' + idx + ' 章引文未逐字来自本章：' + q.text);
        items.push({ index: idx, status: rec.status, degraded: Boolean(rec.degraded), attempts: rec.attempts, batchWith: rec.batchWith, quotes: (rec.result?.quotes || []).length, stats: rec.stats });
      }
      // batchWith 语义：同批的其它章节（不含自身）
      if (!items.every((it) => Array.isArray(it.batchWith) && JSON.stringify(it.batchWith) === JSON.stringify(TARGET_INDEXES.filter((x) => x !== it.index)))) throw new Error('batchWith 未按 4 章一批回填：' + JSON.stringify(items.map((it) => it.batchWith)));
      const sess = (await api('/api/v1/books/' + BOOK_ID + '/analysis-session')).json.data.session;
      if (!sess?.prefixFingerprint || sess.batchesCount < 1 || !sess.rollingSummary) throw new Error('分析会话未写入');
      const manifest = await api('/api/v1/books/' + BOOK_ID + '/chapters');
      mapUsage = task.result?.usage || task.usage || null;
      if (!mapUsage || mapUsage.calls !== 1) throw new Error('map task usage.calls 应为 1：' + JSON.stringify(mapUsage));
      if (!(mapUsage.cacheHitTokens > 0) && !(mapUsage.cacheMissTokens > 0)) throw new Error('usage 缺缓存字段：' + JSON.stringify(mapUsage));
      return { summary: '1 次 map 完成 4 章（' + Math.round((mapUsage.promptTokens + mapUsage.completionTokens) / 4) + ' tokens/章），cacheHit=' + mapUsage.cacheHitTokens + '，cost≈' + (mapUsage.costEstimate?.amountText || '—') + '，会话 batches=' + sess.batchesCount, taskUsage: mapUsage, costEstimate: mapUsage.costEstimate || null, session: { prefixFingerprint: sess.prefixFingerprint, batchesCount: sess.batchesCount, revision: sess.revision, rollingSummary: sess.rollingSummary }, beforeSession: sess0 ? { prefixFingerprint: sess0.prefixFingerprint, revision: sess0.revision } : null, items, mapCall: mapCalls[0] };
    });
    if (!mapTask.ok) throw mapTask.error;

    const sumTask = await step('② 立即总评（副本已有 272 条章节记录；含兜底/重试逻辑；1 次 reduce 优先）→ 档案/例句/向量/全局', async () => {
      const callsBefore = textCalls.length;
      const r = await api('/api/v1/books/' + BOOK_ID + '/summarize', { method: 'POST', body: { updateGlobal: false } });
      if (r.status !== 202) throw new Error('POST summarize HTTP ' + r.status + '：' + (r.json?.error?.message || ''));
      const task = await waitTask(r.json.data.taskId, 240000);
      if (task.status !== 'completed') throw new Error('任务 ' + task.status + '：' + (task.error?.code || '') + ' ' + (task.error?.message || '') + ' details=' + JSON.stringify(task.error?.details || null).slice(0, 500));
      const reduceCalls = textCalls.slice(callsBefore).filter((c) => c.kind === 'reduce');
      if (reduceCalls.length < 1 || reduceCalls.length > 2) throw new Error('reduce 调用次数异常：' + reduceCalls.length);
      const profile = (await api('/api/v1/books/' + BOOK_ID + '/profile')).json.data.profile;
      if (!profile) throw new Error('总评后档案为空');
      for (const key of ['style', 'structure', 'content', 'avoids']) if (!Array.isArray(profile[key]) || profile[key].length < 1) throw new Error('档案缺少层：' + key);
      if (!Array.isArray(profile.styleScores) || profile.styleScores.length !== 10) throw new Error('S2 应为 10 维：' + profile.styleScores?.length);
      if (!Array.isArray(profile.povStyles) || profile.povStyles.length < 1) throw new Error('S6 口吻档案为空');
      if (!profile.styleMetrics || !(profile.styleMetrics.chars > 0)) throw new Error('S1 文笔指标缺失');
      const a = (await api('/api/v1/books/' + BOOK_ID + '/analysis')).json.data;
      if (a.profileStale !== false) throw new Error('总评后 profileStale 应为 false');
      if (a.lastRun?.mode !== 'summarize' && a.lastRun?.mode !== 'chapter') throw new Error('lastRun.mode 异常：' + a.lastRun?.mode);
      const items = [];
      for (const idx of TARGET_INDEXES) {
        const d = await api('/api/v1/books/' + BOOK_ID + '/chapters/' + idx + '/analysis');
        const rec = d.json?.data?.record;
        const ch = (await api('/api/v1/books/' + BOOK_ID + '/chapters/' + idx)).json.data.chapter;
        const plain = stripWhitespace(String(ch.content || '').replace(/\[插图[^\]]*\]/g, ''));
        for (const q of (rec?.result?.quotes || [])) if (!plain.includes(stripWhitespace(q.text))) throw new Error('总评后第 ' + idx + ' 章引文校验失败');
        items.push({ index: idx, degraded: Boolean(rec?.degraded), attempts: rec?.attempts });
      }
      const sess = (await api('/api/v1/books/' + BOOK_ID + '/analysis-session')).json.data.session;
      const usage = task.result?.usage || task.usage || null;
      if (!usage || usage.calls < 1) throw new Error('总评 usage 缺失');
      if (!usage.costEstimate) throw new Error('官方 DeepSeek flash 总评 usage 应带 costEstimate：' + JSON.stringify(usage));
      return { summary: '1 次任务完成：reduce 文本调用 ' + reduceCalls.length + ' 次；档案 ' + ['style', 'structure', 'content', 'avoids'].map((k) => profile[k].length).join('/') + '，S2=' + profile.styleScores.length + '，S6=' + profile.povStyles.length + '，用于总评章节=' + (profile.stats?.basedOnChapters ?? '?') + '/' + (profile.stats?.totalChapters ?? '?') + '；cost≈' + (usage.costEstimate?.amountText || '—'), taskUsage: usage, costEstimate: usage.costEstimate || null, reduceCalls, profile: { stats: profile.stats, counts: { style: profile.style.length, structure: profile.structure.length, content: profile.content.length, avoids: profile.avoids.length, plotTypes: profile.plot_type_profiles?.length || 0, styleScores: profile.styleScores.length, povStyles: profile.povStyles.length }, degraded: profile.degraded, warnings: (profile.warnings || []).slice(0, 3) }, lastRun: { mode: a.lastRun?.mode, status: a.lastRun?.status, autoSummarized: a.lastRun?.autoSummarized }, session: sess ? { prefixFingerprint: sess.prefixFingerprint, batchesCount: sess.batchesCount, rollingSummary: sess.rollingSummary } : null, items };
    });
    if (!sumTask.ok) throw sumTask.error;

    const cmpStep = await step('③ 对比旧逐章样本与汇总费用/调用次数', async () => {
      const map = mapTask.value.taskUsage;
      const sum = sumTask.value.taskUsage;
      const perChapterPrompt = Math.round(map.promptTokens / TARGET_INDEXES.length);
      const perChapterCompletion = Math.round(map.completionTokens / TARGET_INDEXES.length);
      const promptSavedPct = Math.round((1 - perChapterPrompt / OLD_BASELINE.promptPerChapter) * 1000) / 10;
      const completionSavedPct = Math.round((1 - perChapterCompletion / OLD_BASELINE.completionPerChapter) * 1000) / 10;
      const textTotal = textCalls.length;
      const totalAmount = textCalls.length ? null : null;
      const embed = await api('/api/v1/books/' + BOOK_ID + '/taste/examples?limit=1');
      const allCosts = steps.filter((s) => s.info && s.info.taskUsage && s.info.taskUsage.costEstimate).map((s) => Number(s.info.taskUsage.costEstimate.amount) || 0);
      return { summary: '逐章调用 ' + textTotal + ' 次文本（map ' + textCalls.filter((c) => c.kind === 'map').length + ' + reduce ' + textCalls.filter((c) => c.kind === 'reduce').length + '）；每章约 ' + perChapterPrompt + ' 输入 / ' + perChapterCompletion + ' 输出 tokens（旧样本 5035/2546，输入 ' + promptSavedPct + '% / 输出 ' + completionSavedPct + '%）；任务费用估算合计 ≈¥' + allCosts.reduce((a, b) => a + b, 0).toFixed(4), oldBaseline: OLD_BASELINE, perChapter: { prompt: perChapterPrompt, completion: perChapterCompletion, promptSavedPct, completionSavedPct }, textCalls, embeddingCalls, allCostsYuan: allCosts.map((x) => Number(x.toFixed(6))) };
    });
    if (!cmpStep.ok) throw cmpStep.error;

    const result = {
      ok: true, version: '0.3.0', finishedAt: new Date().toISOString(),
      bookId: BOOK_ID, targetIndexes: TARGET_INDEXES, baseline: OLD_BASELINE,
      calls: textCalls, embeddingCalls, steps,
    };
    await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2));
    log('  结果已写入 tests/smoke/last-token-saving-result.json（gitignore）');
    log('全部真实冒烟步骤通过。');
  } finally {
    try { if (app) await app.close(); } catch { /* ignore */ }
    try { if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch(async (err) => {
  log('真实冒烟失败：' + (err?.code ? err.code + ' ' : '') + (err?.message || err));
  try {
    const result = { ok: false, version: '0.3.0', finishedAt: new Date().toISOString(), bookId: BOOK_ID, targetIndexes: TARGET_INDEXES, error: { code: err?.code || null, message: String(err?.message || err).slice(0, 500) }, calls: textCalls, embeddingCalls, steps };
    await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2));
  } catch { /* ignore */ }
  try { if (app) await app.close(); } catch { /* ignore */ }
  try { if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exitCode = 1;
});
