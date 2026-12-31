#!/usr/bin/env node
/**
 * 真实 API 小成本冒烟 · v0.2.0 阶段 2 逐章分析（手动运行，不属于 npm test）：
 *
 *   npm run smoke:chapter
 *
 * 流程（使用项目根 .env.local 的真实配置，临时数据目录，绝不打印任何密钥）：
 *   1. 导入 tests/smoke/sample-book.txt（3 章，约 1100 字）；关闭短章合并（每章独立一次调用）、并发 2
 *   2. POST /books/:id/analyze（默认逐章分析）：3 章逐章抽取 → 全部完成后自动总评（1 次 reduce）→ 报告/例句/向量
 *   3. 校验：各章引文逐字来自本章、总评引文逐字来自原书、S1/S2/S3/S4/S6 字段、usage / lastRun、report.md
 *   4. POST /books/:id/chapters/1/analyze：单章重分析（1 次调用；不自动总评；profileStale=true）
 *   5. POST /books/:id/summarize：立即总评（1 次 reduce；清除 stale；basedOn=3）
 *   6. 结果写入 tests/smoke/last-chapter-analysis-result.json（已 gitignore），仅含脱敏摘要与用量
 *
 * 预算：文本调用约 6 次（3 章抽取 + 1 次自动总评 + 1 次单章重分析 + 1 次立即总评，deepseek-flash）；
 * embedding 1 次（例句向量，BAAI/bge-m3，若已配置）。脚本内置硬上限 12 次文本调用（超过即中止后续步骤并报错）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';
import { extractPlainText } from '../../src/creation/contentMarkdown.js';
import { stripWhitespace } from '../../src/taste/validate.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-chapter-analysis-result.json');
const MAX_TEXT_CALLS = 12;
const steps = [];
let app = null;
let dataDir = null;
let base = '';
let origFetch = null;
let textCalls = 0;
let embeddingCalls = 0;
const totals = { promptTokens: 0, completionTokens: 0 };

function log(line) { process.stdout.write(`${line}\n`); }
function safeHost(u) { try { return new URL(u).host; } catch { return null; } }
async function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null });
    log(`  ✔ ${name}（${ms}ms）${info && typeof info === 'object' && info.summary ? ` — ${info.summary}` : ''}`);
    return { ok: true, value: info };
  } catch (err) {
    const ms = Date.now() - t0;
    const message = String(err?.message || err).slice(0, 500);
    steps.push({ name, ok: false, ms, error: { code: err?.code || null, message } });
    log(`  ✖ ${name}（${ms}ms）— ${err?.code ? err.code + '：' : ''}${message}`);
    return { ok: false, error: err };
  }
}

async function main() {
  log('知鱼 DeepFin · 真实 API 冒烟 · 逐章分析 v2（临时数据目录，不写入 data/）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log(`无法读取 .env.local：${err?.code || err?.message}`); }
  const missing = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL'].filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  const cfgPublic = {
    text: { configured: missing.length === 0, host: safeHost(env.LLM_BASE_URL), model: env.LLM_MODEL || null },
    embedding: { configured: Boolean(env.EMBEDDING_API_KEY && env.EMBEDDING_BASE_URL && env.EMBEDDING_MODEL), host: safeHost(env.EMBEDDING_BASE_URL), model: env.EMBEDDING_MODEL || null },
  };
  log(`  配置：文本=${cfgPublic.text.configured ? cfgPublic.text.model : '未配置'}（${cfgPublic.text.host || '—'}）；embedding=${cfgPublic.embedding.configured ? cfgPublic.embedding.model : '未配置'}（${cfgPublic.embedding.host || '—'}）`);
  if (missing.length > 0) throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);

  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-chapter-'));
  const logger = createLogger({ level: 'error', name: 'smoke-chapter' });
  app = await createApp({ rootDir: ROOT, dataDir, env, logger });
  const info = await app.start({ port: 0 });
  base = info.url;
  log(`  临时服务已启动：${base}`);

  origFetch = globalThis.fetch;
  const countedFetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/chat/completions')) {
      textCalls++;
      if (textCalls > MAX_TEXT_CALLS) throw new Error(`已超过文本调用预算 ${MAX_TEXT_CALLS} 次，中止`);
      const res = await origFetch(url, init);
      try { const clone = await res.clone().json(); const us = clone?.usage || {}; totals.promptTokens += Number(us.prompt_tokens) || 0; totals.completionTokens += Number(us.completion_tokens) || 0; } catch { /* ignore */ }
      return res;
    }
    if (u.includes('/embeddings')) embeddingCalls++;
    return origFetch(url, init);
  };
  app.services.llm.fetchImpl = countedFetch;
  app.services.embedding.fetchImpl = countedFetch;

  async function api(pathname, { method = 'GET', body, rawBody, headers = {} } = {}) {
    const h = { ...headers };
    let payload = body;
    if (rawBody !== undefined) payload = rawBody;
    else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  }
  const waitTask = async (taskId, timeoutMs = 180000) => {
    const t0 = Date.now();
    for (;;) {
      const r = await api(`/api/v1/tasks/${taskId}`);
      if (r.status !== 200) throw new Error(`GET task 失败：HTTP ${r.status}`);
      const task = r.json.data.task;
      if (['completed', 'failed', 'interrupted', 'cancelled'].includes(task.status)) return task;
      if (Date.now() - t0 > timeoutMs) throw new Error(`等待任务 ${taskId} 超时（${task.status} ${task.stage} ${task.message || ''}）`);
      await sleep(300);
    }
  };
  const collectQuotes = (profile) => {
    const out = [];
    for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles']) for (const e of profile?.[key] || []) for (const q of e.quotes || []) out.push({ where: key, ...q });
    for (const s of profile?.styleScores || []) for (const q of s.quotes || []) out.push({ where: `styleScores.${s.dimension}`, ...q });
    for (const v of profile?.povStyles || []) for (const q of v.examples || []) out.push({ where: `povStyles.${v.name}`, ...q });
    return out;
  };

  const sampleText = await fsp.readFile(path.join(HERE, 'sample-book.txt'), 'utf8');
  let bookId = null; let chapters = []; let profile = null;

  await step('健康检查 GET /api/v1/health', async () => {
    const r = await api('/api/v1/health');
    if (r.status !== 200 || !r.json?.ok) throw new Error(`health HTTP ${r.status}`);
    return { summary: `v${r.json.data.version}` };
  });

  const imp = await step('导入示例书（tests/smoke/sample-book.txt）', async () => {
    const r = await api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信·逐章冒烟.txt') + '&title=' + encodeURIComponent('雾港来信（逐章冒烟）') + '&author=' + encodeURIComponent('DeepFin 冒烟'),
      { method: 'POST', rawBody: Buffer.from(sampleText, 'utf8'), headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (r.status !== 201) throw new Error(`导入失败：HTTP ${r.status} ${r.json?.error?.code || ''}`);
    bookId = r.json.data.book.id;
    return { summary: `bookId=${bookId}，${r.json.data.book.chapterCount} 章，${r.json.data.book.charCount} 字` };
  });
  if (!imp.ok) throw new Error('导入失败，后续步骤无法继续');

  await step('分析选项：默认逐章模式；关闭短章合并（每章独立调用）+ 并发 2 + 开启 S1', async () => {
    const st = (await api('/api/v1/settings')).json.data.settings;
    if (st.analysis.defaultMode !== 'chapter') throw new Error(`默认分析方式应为 chapter，实际 ${st.analysis.defaultMode}`);
    const r = await api('/api/v1/settings', { method: 'PUT', body: { analysis: { shortMerge: { enabled: false }, concurrency: 2, styleMetrics: true, styleFit: false } } });
    if (r.status !== 200) throw new Error(`更新设置失败：HTTP ${r.status} ${r.json?.error?.message || ''}`);
    return { summary: `shortMerge.enabled=false，concurrency=2，styleMetrics=true；defaultMode=${r.json.data.settings.analysis.defaultMode}；style.fit 任务默认 thinking=${r.json.data.settings.taskModels['style.fit'].thinking}` };
  });

  await step('逐章分析（3 章）→ 全部完成后自动总评：POST /books/:id/analyze', async () => {
    const r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    if (r.status !== 202) throw new Error(`发起失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const task = await waitTask(r.json.data.taskId, 240000);
    if (task.status !== 'completed') throw new Error(`任务未完成：${task.status} ${task.error?.code || ''} ${task.error?.message || ''}`);
    if (task.result?.mode !== 'chapter' || !task.result?.autoSummarized) throw new Error(`应自动总评：mode=${task.result?.mode} autoSummarized=${task.result?.autoSummarized}`);
    if (task.result?.basedOnChapters !== 3) throw new Error(`basedOnChapters 应为 3，实际 ${task.result?.basedOnChapters}`);
    const usage = task.result?.usage || {};
    if (usage.calls !== 4) throw new Error(`usage.calls 应为 4（3 章抽取 + 1 总评），实际 ${usage.calls}`);
    if (!(usage.promptTokens > 0 && usage.completionTokens > 0)) throw new Error('usage token 统计缺失');
    log(`      任务用量：${JSON.stringify(usage)}；用时 ${(task.result.durationMs / 1000).toFixed(1)}s`);
    return { summary: `已完成 3 章并自动总评；usage.calls=${usage.calls}（抽取 3 + 总评 1）；输入 ${usage.promptTokens} / 输出 ${usage.completionTokens} tokens；用时 ${(task.result.durationMs / 1000).toFixed(1)} 秒` };
  });

  await step('校验档案（S1/S2/S3/S6）、引文逐字、章节记录与报告', async () => {
    profile = (await api(`/api/v1/books/${bookId}/profile`)).json.data.profile;
    chapters = (await api(`/api/v1/books/${bookId}/chapters?limit=50`)).json.data.items;
    if (profile.mode !== 'chapter' || profile.stats?.basedOnChapters !== 3 || profile.stats?.totalChapters !== 3) throw new Error('档案的逐章元数据不符');
    if (!profile.overall || profile.overall.length < 4) throw new Error('overall 为空');
    if (!(profile.style?.length && profile.structure?.length && profile.content?.length)) throw new Error('文风/结构/内容层为空');
    // 章节列表是元数据（不含正文）；逐字校验需读取每章正文
    const fullChapters = [];
    for (const c of chapters) fullChapters.push((await api(`/api/v1/books/${bookId}/chapters/${c.index}`)).json.data.chapter);
    chapters = fullChapters;
    const corpus = chapters.map((c) => stripWhitespace(extractPlainText(c.content || ''))).join('\n');
    const quotes = collectQuotes(profile);
    if (quotes.length === 0) throw new Error('档案没有任何通过校验的引文');
    const bad = quotes.filter((q) => !corpus.includes(stripWhitespace(q.text)));
    if (bad.length > 0) throw new Error(`${bad.length} 条档案引文不是原文逐字子串（例：${bad[0].where}）`);
    if (!profile.styleMetrics || !(profile.styleMetrics.chars > 0)) throw new Error('S1 profile.styleMetrics 缺失');
    const scores = profile.styleScores || [];
    if (scores.length === 0) throw new Error('S2 styleScores 为空（真实模型未返回 0–10 分维度）');
    for (const s of scores) if (!(Number.isFinite(Number(s.score)) && s.score >= 0 && s.score <= 10)) throw new Error(`S2 分值越界：${s.dimension}=${s.score}`);
    const povs = profile.povStyles || [];
    const list = (await api(`/api/v1/books/${bookId}/chapter-analyses?limit=50`)).json.data;
    if (list.counts.done !== 3 || list.items.length !== 3) throw new Error('章节记录应 3 章 done');
    let chQuotes = 0;
    for (const it of list.items) {
      const d = (await api(`/api/v1/books/${bookId}/chapters/${it.index}/analysis`)).json.data;
      const rec = d.record;
      if (!rec || rec.status !== 'done' || !rec.result) throw new Error(`第 ${it.index + 1} 章记录缺失`);
      const chPlain = stripWhitespace(extractPlainText((await api(`/api/v1/books/${bookId}/chapters/${it.index}`)).json.data.chapter.content || ''));
      for (const q of rec.result.quotes || []) { chQuotes++; if (!chPlain.includes(stripWhitespace(q.text))) throw new Error(`第 ${it.index + 1} 章引文不是本章逐字子串：${q.tag || ''}`); }
      if (rec.result.anchor?.text && !chPlain.includes(stripWhitespace(rec.result.anchor.text))) throw new Error(`第 ${it.index + 1} 章风格锚点不是本章逐字子串`);
      if (!(rec.result.plotPoints?.length >= 1)) throw new Error(`第 ${it.index + 1} 章缺少情节要点`);
      if (!Array.isArray(rec.cliche?.hits)) throw new Error(`第 ${it.index + 1} 章缺少 S4 套路词统计`);
      if (it.degraded) log(`      提示：第 ${it.index + 1} 章为降级（部分引文未通过逐字校验已丢弃）`);
    }
    const report = (await api(`/api/v1/books/${bookId}/report`)).text;
    if (!report.includes('# 《') || !report.includes('## 总体画像') || !report.includes('分析方式：逐章分析（总评基于 3 / 3 章）')) throw new Error('report.md 缺少逐章总评说明');
    if (!report.includes('## 文笔指纹（本地硬指标）')) throw new Error('report.md 缺少文笔指纹');
    if (scores.length && !report.includes('## 文风打分')) throw new Error('report.md 缺少文风打分');
    if (povs.length && !report.includes('## 视角 / 角色口吻')) throw new Error('report.md 缺少视角/角色口吻');
    const ex = (await api(`/api/v1/taste/examples?bookId=${bookId}&limit=200`)).json.data;
    if (!(ex.total > 0) || !ex.items.every((e) => typeof e.sceneType === 'string')) throw new Error('S3 例句库缺失或 sceneType 不完整');
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).json.data;
    if (a.profileStale !== false || a.lastRun?.status !== 'completed' || a.lastRun?.autoSummarized !== true) throw new Error('analysis 状态的 lastRun/stale 不符');
    if (a.basedOnChapters !== 3) throw new Error('analysis.basedOnChapters 应为 3');
    return { summary: `引文逐字：总评 ${quotes.length} 条 + 逐章 ${chQuotes} 条全部通过；S1 指标 ${profile.styleMetrics.chars} 字；S2 维度 ${scores.length} 个；S6 视角/口吻 ${povs.length} 项；S4 套路词与 S3 例句（${ex.total} 条，sceneType 齐全）；报告含逐章说明/文笔指纹/文风打分` };
  });

  await step('单章重分析（第 2 章）：POST /books/:id/chapters/1/analyze（1 次调用，不自动总评，标记 stale）', async () => {
    const w0 = textCalls;
    const r = await api(`/api/v1/books/${bookId}/chapters/1/analyze`, { method: 'POST', body: {} });
    if (r.status !== 202) throw new Error(`发起失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const task = await waitTask(r.json.data.taskId, 120000);
    if (task.status !== 'completed') throw new Error(`任务未完成：${task.status} ${task.error?.code || ''} ${task.error?.message || ''}`);
    if (task.result?.mode !== 'chapter' || task.result?.profile !== null || task.result?.analyzed !== 1) throw new Error('单章分析应只分析 1 章且不返回新总评');
    if (task.result?.usage?.calls !== 1) throw new Error(`单章分析 usage.calls 应为 1，实际 ${task.result?.usage?.calls}`);
    if (textCalls - w0 !== 1) throw new Error(`单章分析应只调用 1 次文本模型，实际 ${textCalls - w0}`);
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).json.data;
    if (a.profileStale !== true || !a.profileStaleAt) throw new Error('单章重分析后 profileStale 应为 true');
    const p2 = (await api(`/api/v1/books/${bookId}/profile`)).json.data.profile;
    if (p2.analyzedAt !== profile.analyzedAt) throw new Error('单章重分析不应改写旧总评档案');
    const d = (await api(`/api/v1/books/${bookId}/chapters/1/analysis`)).json.data;
    if (d.record.status !== 'done' || !(d.record.result.quotes?.length >= 1)) throw new Error('第 2 章重分析结果缺失');
    return { summary: `analyzed=1；usage.calls=1；旧档案未变（analyzedAt 保持）且 profileStale=true；第 2 章新引文 ${d.record.result.quotes.length} 条` };
  });

  await step('立即总评：POST /books/:id/summarize（1 次 reduce，清除 stale，basedOn=3）', async () => {
    const w0 = textCalls;
    const r = await api(`/api/v1/books/${bookId}/summarize`, { method: 'POST', body: { updateGlobal: false } });
    if (r.status !== 202) throw new Error(`发起失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const task = await waitTask(r.json.data.taskId, 120000);
    if (task.status !== 'completed') throw new Error(`任务未完成：${task.status} ${task.error?.code || ''} ${task.error?.message || ''}`);
    if (task.result?.autoSummarized !== false || task.result?.basedOnChapters !== 3) throw new Error('立即总评结果元数据不符');
    if (task.result?.usage?.calls !== 1 || textCalls - w0 !== 1) throw new Error(`立即总评应只调用 1 次文本模型（usage=${task.result?.usage?.calls}, 实际增量=${textCalls - w0}）`);
    const a = (await api(`/api/v1/books/${bookId}/analysis`)).json.data;
    if (a.profileStale !== false) throw new Error('立即总评后 profileStale 应为 false');
    if (a.lastRun?.autoSummarized !== false || a.lastRun?.mode !== 'chapter' || a.lastRun?.usage?.calls !== 1) throw new Error('lastRun 未记录立即总评');
    profile = (await api(`/api/v1/books/${bookId}/profile`)).json.data.profile;
    const corpus = chapters.map((c) => stripWhitespace(extractPlainText(c.content || ''))).join('\n');
    const bad = collectQuotes(profile).filter((q) => !corpus.includes(stripWhitespace(q.text)));
    if (bad.length > 0) throw new Error(`立即总评后有 ${bad.length} 条引文不是原文逐字子串`);
    if (profile.stats?.basedOnChapters !== 3) throw new Error('新档案 basedOnChapters 应为 3');
    log(`      任务用量：${JSON.stringify(task.result.usage)}；用时 ${(task.result.durationMs / 1000).toFixed(1)}s`);
    return { summary: `usage.calls=1；profileStale=false；lastRun={mode:chapter, autoSummarized:false, calls:1}；新档案 basedOn=3、引文全部逐字通过` };
  });

  const okCount = steps.filter((s) => s.ok).length;
  const result = {
    kind: 'real-chapter-analysis-smoke', at: new Date().toISOString(), ok: okCount === steps.length,
    steps, budget: { maxTextCalls: MAX_TEXT_CALLS, textCalls, embeddingCalls, tokens: { ...totals } },
    config: cfgPublic,
    profile: profile ? { mode: profile.mode, overall: profile.overall, basedOnChapters: profile.stats?.basedOnChapters, totalChapters: profile.stats?.totalChapters, styleScoreCount: profile.styleScores?.length || 0, povStyleCount: profile.povStyles?.length || 0, hasStyleMetrics: Boolean(profile.styleMetrics), examples: profile.stats?.examples, embedded: profile.stats?.embedded } : null,
  };
  await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2) + '\n', 'utf8');
  log(`\n结果：${okCount}/${steps.length} 步通过；文本调用 ${textCalls} 次（预算 ≤${MAX_TEXT_CALLS}），embedding 调用 ${embeddingCalls} 次；累计 tokens 输入 ${totals.promptTokens} / 输出 ${totals.completionTokens}`);
  log(`脱敏结果已写入 tests/smoke/last-chapter-analysis-result.json`);
}

try {
  await main();
} catch (err) {
  log(`\n✖ 冒烟中止：${err?.message || err}`);
  try {
    const okCount = steps.filter((s) => s.ok).length;
    await fsp.writeFile(RESULT_FILE, JSON.stringify({ kind: 'real-chapter-analysis-smoke', at: new Date().toISOString(), ok: false, steps, budget: { textCalls, embeddingCalls, tokens: { ...totals } }, error: String(err?.message || err) }, null, 2) + '\n', 'utf8');
  } catch { /* ignore */ }
  process.exitCode = 1;
} finally {
  try { await app?.close(); } catch { /* ignore */ }
  if (dataDir) await fsp.rm(dataDir, { recursive: true, force: true }).catch(() => {});
  const ok = steps.length > 0 && steps.every((s) => s.ok);
  if (process.exitCode !== 1 && !ok) process.exitCode = 1;
}
