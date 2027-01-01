#!/usr/bin/env node
/**
 * 真实复现/验收 · v0.3.2 大书（536 章）点击分析/总评响应与进度（手动运行，不属于 npm test）：
 *   node tests/smoke/real-bigbook.mjs
 *
 * 安全：把 dist/data 复制到 tests/.tmp/verify-bigbook-xxx/data 后启动独立服务；绝不写原 dist/data，不打印密钥。
 * 流程：
 *   1. 启动服务（TaskManager.init 应把残留 running 的旧任务 t_myck54yp_a59185e99153 标为 interrupted）。
 *   2. 副本设置：analysis.batch={enabled:true,maxChapters:4,maxChars:9000}、concurrency=1、slim/lenient 开、
 *      taste.map=off、taste.reduce=low（保留原通道/模型）。
 *   3. 测 GET /books/:id 首次加载 + POST /books/:id/analyze {mode:'chapter'} 响应耗时；轮询任务进度 1→3(preparing)
 *      与首批章节完成耗时；记录 map 调用 usage；首批完成即取消分析，避免整本 536 章花费。
 *   4. 基于已完成章节 POST /books/:id/summarize {updateGlobal:false} 测响应耗时与进度（1→…→completed，超时则取消）。
 *   5. 结果写 tests/smoke/last-bigbook-result.json（gitignore，仅脱敏耗时/进度/usage），临时副本删除。
 * 硬上限：文本调用 ≤ 8 次；首批完成即取消 analyze（并发 1 避免多批在途）；真实费用以官方账单为准。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';
import { pricingInfo, estimateUsageCost } from '../../src/models/pricing.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-bigbook-result.json');
const DIST_DATA = path.join(ROOT, 'dist', 'data');
const BOOK_ID = 'b_mycjzd6z_090fb06482';
const STALE_TASK_ID = 't_myck54yp_a59185e99153';
const MAX_TEXT_CALLS = 8;
const log = (s) => process.stdout.write(s + '\n');
let app = null; let tempRoot = null; let dataDir = null; let base = ''; let origFetch = null;
let embeddingCalls = 0; const textCalls = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log('知鱼 DeepFin · v0.3.2 大书真实复现（536 章；dist/data 副本，原数据只读）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log('无法读取 .env.local：' + (err?.code || err?.message)); }
  const missing = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL'].filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  let host = null; try { host = new URL(env.LLM_BASE_URL).host; } catch { /* ignore */ }
  log('  配置：文本=' + (missing.length ? '未配置' : env.LLM_MODEL) + '（' + host + '）；embedding=' + (env.EMBEDDING_MODEL || '未配置'));
  if (missing.length > 0) throw new Error('.env.local 缺少必要配置键：' + missing.join(', '));
  await fsp.access(path.join(DIST_DATA, 'books', BOOK_ID, 'chapters.json'));
  const tmpBase = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpBase, { recursive: true });
  tempRoot = await fsp.mkdtemp(path.join(tmpBase, 'verify-bigbook-'));
  dataDir = path.join(tempRoot, 'data');
  await fsp.cp(DIST_DATA, dataDir, { recursive: true });
  log('  副本数据目录：tests/.tmp/' + path.basename(tempRoot) + '/data（原 dist/data 不变）');
  app = await createApp({ rootDir: ROOT, dataDir, env, logger: createLogger({ level: 'error', name: 'smoke-bigbook' }) });
  base = (await app.start({ port: 0 })).url;
  log('  临时服务：' + base);
  origFetch = globalThis.fetch;
  const countedFetch = async (url, init) => {
    const u = String(url);
    const isChat = u.includes('/chat/completions');
    if (isChat && textCalls.length >= MAX_TEXT_CALLS) throw new Error('已超过文本调用预算 ' + MAX_TEXT_CALLS + ' 次');
    if (u.includes('/embeddings')) embeddingCalls++;
    const res = await origFetch(url, init);
    if (isChat) {
      let reqBody = null; try { reqBody = init?.body ? JSON.parse(String(init.body)) : null; } catch { /* ignore */ }
      let resp = null; try { resp = await res.clone().json(); } catch { /* ignore */ }
      const sys = String(reqBody?.messages?.[0]?.content || '');
      const kind = sys.includes('你是一位严谨的小说逐章分析师') ? 'map' : ((sys.includes('逐章分析记录') && sys.includes('小说口味分析师')) ? 'reduce' : 'other');
      const us = resp?.usage || {};
      const hit = Number(us.prompt_cache_hit_tokens ?? us.prompt_tokens_details?.cached_tokens) || 0;
      const prompt = Number(us.prompt_tokens) || 0;
      const call = { kind, model: reqBody?.model || null, max_tokens: reqBody?.max_tokens ?? null, reasoning_effort: reqBody?.reasoning_effort ?? null,
        finish: resp?.choices?.[0]?.finish_reason ?? null, promptTokens: prompt, completionTokens: Number(us.completion_tokens) || 0,
        cacheHitTokens: hit, cacheMissTokens: Number(us.prompt_cache_miss_tokens ?? (prompt - hit)) || 0,
        reasoningTokens: Number(us.completion_tokens_details?.reasoning_tokens) || 0, at: new Date().toISOString() };
      const pInfo = pricingInfo({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', model: call.model });
      const cost = estimateUsageCost({ promptTokens: call.promptTokens, cacheHitTokens: call.cacheHitTokens, cacheMissTokens: call.cacheMissTokens, completionTokens: call.completionTokens }, pInfo, { at: new Date(call.at) });
      if (cost) call.costEstimate = cost;
      textCalls.push(call);
    }
    return res;
  };
  app.services.llm.fetchImpl = countedFetch;
  app.services.embedding.fetchImpl = countedFetch;

  async function api(pathname, { method = 'GET', body } = {}) {
    const h = {}; let payload;
    if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers: h, body: payload });
    const text = await res.text(); let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }
  const getTask = async (id) => (await api('/api/v1/tasks/' + id)).json?.data?.task || null;
  const waitTask = async (id, timeoutMs = 120000) => {
    const t0 = Date.now();
    for (;;) {
      const t = await getTask(id);
      if (t && ['completed', 'failed', 'interrupted', 'cancelled'].includes(t.status)) return t;
      if (Date.now() - t0 > timeoutMs) throw new Error('等待任务超时：' + (t?.status || '') + ' ' + (t?.stage || '') + ' ' + (t?.progress || ''));
      await sleep(120);
    }
  };

  try {
    const stale = await getTask(STALE_TASK_ID);
    if (!stale) throw new Error('副本中未找到历史残留任务 ' + STALE_TASK_ID);
    log('  历史残留任务启动后状态：' + stale.status + '（' + stale.stage + '，progress ' + stale.progress + '）');
    const before = await api('/api/v1/settings');
    if (before.status !== 200) throw new Error('GET settings HTTP ' + before.status);
    const s = before.json.data.settings;
    const mp = s.taskModels['taste.map']; const rd = s.taskModels['taste.reduce'];
    const put = await api('/api/v1/settings', { method: 'PUT', body: {
      analysis: { batch: { enabled: true, maxChapters: 4, maxChars: 9000 }, concurrency: 1, slimContext: true, lenientQuoteDegrade: true, styleMetrics: true, styleFit: false },
      taskModels: {
        'taste.map': { channelId: mp.channelId ?? null, model: mp.model ?? null, fallbackModel: mp.fallbackModel ?? null, thinking: 'off' },
        'taste.reduce': { channelId: rd.channelId ?? null, model: rd.model ?? null, fallbackModel: rd.fallbackModel ?? null, thinking: 'low' },
      },
    } });
    if (put.status !== 200) throw new Error('PUT settings HTTP ' + put.status + '：' + (put.json?.error?.message || ''));
    log('  副本设置：batch=4 章/9000 字，并发 1，taste.map=off，taste.reduce=low；channel/model 保留原配置');

    // 首次读取书详情（会走 ensureChapterSplitFiles；优化后应很快）
    const tBook = Date.now();
    const bookRes = await api('/api/v1/books/' + BOOK_ID);
    const bookMs = Date.now() - tBook;
    if (bookRes.status !== 200) throw new Error('GET book HTTP ' + bookRes.status);
    const bm = bookRes.json.data.book;
    log('  书详情首次加载（536 章 ensureChapterSplitFiles）：' + bookMs + 'ms；chapterCount=' + bm.chapterCount);

    // ① POST analyze 响应 + 进度 1→3 + 首批完成（默认 9000 字 → 约 3 章）
    const tAnalyze = Date.now();
    const ar = await api('/api/v1/books/' + BOOK_ID + '/analyze', { method: 'POST', body: { mode: 'chapter' } });
    const analyzePostMs = Date.now() - tAnalyze;
    if (ar.status !== 202) throw new Error('POST analyze HTTP ' + ar.status + '：' + (ar.json?.error?.message || ''));
    const analyzeTaskId = ar.json.data.taskId;
    let firstAdvance = null; let firstBatch = null; let lastSeen = null;
    const pollStart = Date.now();
    for (;;) {
      const t = await getTask(analyzeTaskId);
      lastSeen = t;
      if (t && t.progress > 1 && !firstAdvance) firstAdvance = { atMs: Date.now() - tAnalyze, progress: t.progress, stage: t.stage, message: String(t.message || '').slice(0, 120) };
      const a = (await api('/api/v1/books/' + BOOK_ID + '/analysis')).json?.data;
      const done = a?.chapterProgress?.done || 0;
      if (done >= 1 && t?.progress >= 2) {
        firstBatch = { atMs: Date.now() - tAnalyze, done, progress: t.progress, stage: t.stage, message: String(t.message || '').slice(0, 140) };
        break;
      }
      if (t && ['completed', 'failed', 'cancelled', 'interrupted'].includes(t.status)) { firstBatch = { atMs: Date.now() - tAnalyze, done, progress: t.progress, stage: t.stage, status: t.status }; break; }
      if (Date.now() - pollStart > 150000) throw new Error('等待首批章节完成超时：' + JSON.stringify({ progress: t?.progress, stage: t?.stage, message: t?.message }));
      await sleep(120);
    }
    // 首批完成即取消，避免继续分析 536 章
    const cancel = await api('/api/v1/tasks/' + analyzeTaskId + '/cancel', { method: 'POST', body: {} });
    if (cancel.status !== 200) log('  （取消分析返回 HTTP ' + cancel.status + '：' + (cancel.json?.error?.message || '') + '）');
    const analyzeFinal = await waitTask(analyzeTaskId, 30000);
    const analysisInfo = (await api('/api/v1/books/' + BOOK_ID + '/analysis')).json?.data || null;
    log('  ① POST /analyze 返回 ' + analyzePostMs + 'ms；进度首次>1：' + (firstAdvance ? firstAdvance.atMs + 'ms → ' + firstAdvance.progress + '% ' + firstAdvance.stage : '未捕获') + '；首批完成：' + (firstBatch ? firstBatch.atMs + 'ms done=' + firstBatch.done + ' progress=' + firstBatch.progress + '%' : '未捕获') + '；随后取消 → ' + analyzeFinal.status);

    // ② POST summarize（基于已完成章节）+ 进度
    const doneChapters = analysisInfo?.chapterProgress?.done || firstBatch?.done || 0;
    if (doneChapters < 1) throw new Error('没有已完成章节，无法测试立即总评');
    const tSum = Date.now();
    const sr = await api('/api/v1/books/' + BOOK_ID + '/summarize', { method: 'POST', body: { updateGlobal: false } });
    const summarizePostMs = Date.now() - tSum;
    if (sr.status !== 202) throw new Error('POST summarize HTTP ' + sr.status + '：' + (sr.json?.error?.message || ''));
    const sumTaskId = sr.json.data.taskId;
    let sumFirstAdvance = null; let sumTask = null;
    const sumStart = Date.now();
    for (;;) {
      const t = await getTask(sumTaskId);
      sumTask = t;
      if (t && t.progress > 1 && !sumFirstAdvance) sumFirstAdvance = { atMs: Date.now() - tSum, progress: t.progress, stage: t.stage, message: String(t.message || '').slice(0, 140) };
      if (t && ['completed', 'failed', 'interrupted', 'cancelled'].includes(t.status)) break;
      if (Date.now() - sumStart > 90000) {
        log('  ② 立即总评 90s 内未完成（progress=' + t?.progress + ' stage=' + t?.stage + '），取消以控制成本');
        await api('/api/v1/tasks/' + sumTaskId + '/cancel', { method: 'POST', body: {} });
        sumTask = await waitTask(sumTaskId, 20000); break;
      }
      await sleep(120);
    }
    const sumInfo = (await api('/api/v1/books/' + BOOK_ID + '/analysis')).json?.data || null;
    log('  ② POST /summarize 返回 ' + summarizePostMs + 'ms；进度首次>1：' + (sumFirstAdvance ? sumFirstAdvance.atMs + 'ms → ' + sumFirstAdvance.progress + '% ' + sumFirstAdvance.stage : '未捕获') + '；任务终态=' + sumTask?.status + ' progress=' + sumTask?.progress + '%');

    const costs = textCalls.map((c) => Number(c.costEstimate?.amount) || 0);
    const totalCost = costs.reduce((a, b) => a + b, 0);
    const result = {
      ok: true, version: '0.3.2', finishedAt: new Date().toISOString(), bookId: BOOK_ID,
      staleTaskAfterInit: { id: STALE_TASK_ID, status: stale.status, progress: stale.progress, stage: stale.stage },
      bookFirstLoadMs: bookMs,
      analyze: { postMs: analyzePostMs, firstAdvance, firstBatch, finalStatus: analyzeFinal.status, progress: analysisInfo?.chapterProgress || null, taskProgress: lastSeen?.progress, taskStage: lastSeen?.stage },
      summarize: { postMs: summarizePostMs, firstAdvance: sumFirstAdvance, finalStatus: sumTask?.status, progress: sumTask?.progress, stage: sumTask?.stage, error: sumTask?.error ? { code: sumTask.error.code, message: String(sumTask.error.message || '').slice(0, 200) } : null, analysisLastRun: sumInfo?.lastRun ? { mode: sumInfo.lastRun.mode, status: sumInfo.lastRun.status } : null, chapterProgress: sumInfo?.chapterProgress || null },
      textCalls, embeddingCalls, totalTextCostYuan: Number(totalCost.toFixed(6)),
    };
    await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2));
    log('  文本调用 ' + textCalls.map((c) => c.kind + '(' + c.promptTokens + '/' + c.completionTokens + ')').join(', ') + '；embedding ' + embeddingCalls + ' 次；费用估算 ¥' + totalCost.toFixed(4));
    log('  结果已写入 tests/smoke/last-bigbook-result.json（gitignore）');
  } finally {
    try { if (app) await app.close(); } catch { /* ignore */ }
    try { if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}
main().catch(async (err) => {
  log('真实复现失败：' + (err?.code ? err.code + ' ' : '') + (err?.message || err));
  try { await fsp.writeFile(RESULT_FILE, JSON.stringify({ ok: false, version: '0.3.2', error: { code: err?.code || null, message: String(err?.message || err).slice(0, 500) }, textCalls, embeddingCalls }, null, 2)); } catch { /* ignore */ }
  try { if (app) await app.close(); } catch { /* ignore */ }
  try { if (tempRoot) await fsp.rm(tempRoot, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exitCode = 1;
});
