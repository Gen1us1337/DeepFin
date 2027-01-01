#!/usr/bin/env node
/**
 * 真实「立即总评」诊断/验收脚本（手动运行，不属于 npm test；会调用真实模型、产生费用）：
 *
 *   node tests/smoke/real-summarize-book.mjs --data tests/.tmp/repro-v021/data --book b_xxx [--update-global] [--max-calls 6]
 *
 * 安全约束：
 *  - --data 必须指向用户数据的**副本**（脚本拒绝直接写项目 dist/data、data/ 等原目录；不修改/不清理用户数据）；
 *  - 只打印模型/用量/finishReason/内容长度等脱敏摘要，不打印密钥、不打印正文/提示词全文；
 *  - 统计每次 /chat/completions 与 /embeddings 调用，超过 --max-calls 立即中止（默认 6 次文本调用）；
 *  - 结果写 tests/smoke/last-summarize-result.json（已 gitignore）。
 *
 * 用途：v0.2.1 复现/验证 272 章大书「逐章总评」；修复前后均可运行，对比 finishReason/tokens/错误 details。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-summarize-result.json');

function argValue(name, fallback = null) {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}
function hasFlag(name) { return process.argv.includes(name); }
function log(s) { process.stdout.write(`${s}\n`); }

const dataArg = argValue('--data');
const bookId = argValue('--book');
const maxCalls = Math.max(1, Number(argValue('--max-calls', '6')) || 6);
const updateGlobal = hasFlag('--update-global');
const what = argValue('--what', 'summarize'); // summarize | suggest | all（供测试连接等扩展时复用）

if (!dataArg || !bookId) {
  log('用法：node tests/smoke/real-summarize-book.mjs --data <用户数据副本目录> --book <bookId> [--update-global] [--max-calls 6]');
  process.exit(2);
}
const dataDir = path.resolve(ROOT, dataArg);
const forbidden = [path.join(ROOT, 'dist', 'data'), path.join(ROOT, 'data')].map((p) => path.resolve(p));
if (forbidden.some((p) => p.toLowerCase() === dataDir.toLowerCase() || dataDir.toLowerCase().startsWith(p.toLowerCase() + path.sep))) {
  log('拒绝运行：--data 不能指向项目原始 data/ 或 dist/data；请先复制到 tests/.tmp 下的副本。');
  process.exit(2);
}
try { await fsp.access(path.join(dataDir, 'settings.json')); } catch { log(`副本缺少 settings.json：${dataDir}`); process.exit(2); }

const startedAt = Date.now();
const calls = [];
let textCalls = 0; let embeddingCalls = 0;
let app = null;
let result = null;

function safeCallSummary(rec, resJson, ms) {
  const choice = resJson?.choices?.[0];
  const content = choice?.message?.content;
  const reasoning = choice?.message?.reasoning_content;
  const text = typeof content === 'string' ? content : '';
  return {
    kind: 'text', ms,
    model: resJson?.model || rec.body?.model || null,
    promptChars: (rec.body?.messages || []).reduce((n, m) => n + String(m.content || '').length, 0),
    messageChars: (rec.body?.messages || []).map((m) => String(m.content || '').length),
    maxTokens: rec.body?.max_tokens ?? null,
    thinkingParams: Object.fromEntries(Object.entries(rec.body || {}).filter(([k]) => ['reasoning_effort', 'reasoning', 'enable_thinking', 'thinking_budget', 'thinking'].includes(k))),
    responseFormat: rec.body?.response_format || null,
    finishReason: choice?.finish_reason ?? null,
    usage: resJson?.usage || null,
    contentLength: text.length,
    reasoningLength: typeof reasoning === 'string' ? reasoning.length : null,
    contentHead: text.slice(0, 80),
    contentTail: text.slice(-80),
    endsWithBrace: /\}\s*$/.test(text),
  };
}

try {
  const logger = createLogger({ level: 'error', name: 'summarize-smoke' });
  app = await createApp({ rootDir: ROOT, dataDir, env: {}, logger });
  const info = await app.start({ port: 0 });
  const base = info.url;
  const origFetch = globalThis.fetch;
  // 只包装 app.services.llm / embedding 的 fetchImpl（不拦截本脚本对本地服务的请求）
  const wrapped = async (url, init) => {
    const u = String(url);
    const isChat = u.includes('/chat/completions');
    const isEmb = u.includes('/embeddings');
    if (!isChat && !isEmb) return origFetch(url, init);
    if (isChat) {
      textCalls++;
      if (textCalls > maxCalls) throw new Error(`已超过文本调用预算 ${maxCalls} 次，中止（请适当提高 --max-calls）`);
    } else embeddingCalls++;
    const rec = { method: init?.method || 'GET', path: new URL(u).pathname, body: init?.body ? JSON.parse(init.body) : null };
    const t0 = performance.now();
    const res = await origFetch(url, init);
    const ms = Math.round(performance.now() - t0);
    let json = null; let totalBytes = null;
    try { const buf = Buffer.from(await res.clone().arrayBuffer()); totalBytes = buf.length; json = JSON.parse(buf.toString('utf8')); } catch { /* ignore */ }
    if (isChat) {
      calls.push({ ...safeCallSummary(rec, json, ms), status: res.status });
    } else {
      calls.push({ kind: 'embedding', ms, status: res.status, inputCount: (rec.body?.input || []).length, usage: json?.usage || null, dimensions: Array.isArray(json?.data?.[0]?.embedding) ? json.data[0].embedding.length : null });
    }
    return res;
  };
  app.services.llm.fetchImpl = wrapped;
  if (app.services.embedding && typeof app.services.embedding === 'object') app.services.embedding.fetchImpl = wrapped;

  async function api(pathname, { method = 'GET', body } = {}) {
    const headers = {}; let payload = body;
    if (body !== undefined) { payload = JSON.stringify(body); headers['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers, body: payload });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }

  const metaBefore = await api(`/api/v1/books/${bookId}`);
  if (metaBefore.status !== 200) throw new Error(`书籍不存在或副本不可读：HTTP ${metaBefore.status}`);
  const book = metaBefore.json.data.book;
  log(`临时服务：${base}；书：《${book.title}》${book.chapterCount} 章（副本数据，未改用户原数据）`);
  const t0 = Date.now();
  const start = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal } });
  if (start.status !== 202) {
    result = { ok: false, stage: 'start', status: start.status, error: start.json?.error || null, calls };
    log(`发起总评失败：HTTP ${start.status} ${JSON.stringify(start.json?.error || {})}`);
  } else {
    const taskId = start.json.data.taskId;
    let task = null;
    for (;;) {
      const r = await api(`/api/v1/tasks/${taskId}`);
      task = r.json?.data?.task;
      if (!task) throw new Error('任务不存在');
      if (['completed', 'failed', 'interrupted', 'cancelled'].includes(task.status)) break;
      await new Promise((rs) => setTimeout(rs, 500));
    }
    const elapsedMs = Date.now() - t0;
    const analysisRes = await api(`/api/v1/books/${bookId}/analysis`);
    const a = analysisRes.json?.data || null;
    let profile = null;
    try { const p = await api(`/api/v1/books/${bookId}/profile`); if (p.status === 200) profile = p.json.data.profile; } catch { /* ignore */ }
    result = {
      ok: task.status === 'completed', stage: 'summarize', elapsedMs, taskId, taskStatus: task.status, taskError: task.error || null,
      taskResult: task.result ? {
        mode: task.result.mode, autoSummarized: task.result.autoSummarized, basedOnChapters: task.result.basedOnChapters, totalChapters: task.result.totalChapters,
        analyzed: task.result.analyzed, failedThisRun: task.result.failedThisRun, usage: task.result.usage, durationMs: task.result.durationMs,
        degraded: task.result.degraded, examples: task.result.examples, global: task.result.global,
      } : null,
      analysis: a ? {
        mode: a.mode, profileStale: a.profileStale, profileAvailable: a.profileAvailable, basedOnChapters: a.basedOnChapters, chapterProgress: a.chapterProgress,
        lastError: a.lastError, lastRun: a.lastRun, lastAnalyzedAt: a.lastAnalyzedAt,
      } : null,
      profile: profile ? {
        mode: profile.mode, overall: profile.overall, style: profile.style?.length || 0, structure: profile.structure?.length || 0, content: profile.content?.length || 0,
        avoids: profile.avoids?.length || 0, plots: profile.plot_type_profiles?.length || 0, styleScores: profile.styleScores?.length || 0, povStyles: profile.povStyles?.length || 0,
        styleMetrics: Boolean(profile.styleMetrics), stats: profile.stats, degraded: profile.degraded, warnings: (profile.warnings || []).slice(0, 8),
      } : null,
      calls,
    };
    log(`任务 ${taskId}：${task.status}（${elapsedMs}ms）${task.error?.code ? ` · ${task.error.code}：${task.error.message}` : ''}`);
    if (task.error?.details) log(`  error.details=${JSON.stringify(task.error.details).slice(0, 700)}`);
    for (const c of calls) {
      if (c.kind === 'text') log(`  call: model=${c.model} status=${c.status} ms=${c.ms} finish=${c.finishReason} max_tokens=${c.maxTokens} promptChars=${c.promptChars} contentLen=${c.contentLength} reasoningLen=${c.reasoningLength} usage=${JSON.stringify(c.usage)} endsWithBrace=${c.endsWithBrace} thinking=${JSON.stringify(c.thinkingParams)}`);
      else log(`  embedding: status=${c.status} ms=${c.ms} count=${c.inputCount} dims=${c.dimensions} usage=${JSON.stringify(c.usage)}`);
    }
    if (result.profile) {
      const p = result.profile;
      log(`  档案：mode=${p.mode} overall=“${String(p.overall || '').slice(0, 50)}…” style=${p.style} structure=${p.structure} content=${p.content} avoids=${p.avoids} plots=${p.plots} S2=${p.styleScores} S6=${p.povStyles} quotesKept=${p.stats?.quotesKept}/${p.stats?.quotesTotal} dropped=${p.stats?.quotesDropped} basedOn=${p.stats?.basedOnChapters}/${p.stats?.totalChapters}`);
    }
  }
} catch (err) {
  result = { ok: false, stage: 'exception', error: { code: err?.code || null, message: String(err?.message || err).slice(0, 500) }, calls };
  log(`中止：${err?.code ? err.code + '：' : ''}${String(err?.message || err).slice(0, 500)}`);
} finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
}

const summary = { ranAt: new Date(startedAt).toISOString(), ok: Boolean(result?.ok), dataDir, bookId, updateGlobal, budget: { maxTextCalls: maxCalls, textCalls, embeddingCalls, totalMs: Date.now() - startedAt }, ...result };
await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
await fsp.writeFile(RESULT_FILE, JSON.stringify(summary, null, 2) + '\n');
log(`\n结果：${summary.ok ? '通过' : '未通过'}（文本调用 ${textCalls}/${maxCalls}，embedding ${embeddingCalls}，总耗时 ${((Date.now() - startedAt) / 1000).toFixed(1)}s）`);
log('结果文件：tests/smoke/last-summarize-result.json（gitignore；脱敏摘要）');
process.exit(summary.ok ? 0 : 1);
