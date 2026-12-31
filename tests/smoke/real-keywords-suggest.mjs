#!/usr/bin/env node
/**
 * 真实 API 小成本冒烟 · v0.2.0 阶段 3 关键词找情节（手动运行，不属于 npm test）：
 *
 *   npm run smoke:keywords
 *
 * 流程（使用项目根 .env.local 的真实配置；临时数据目录；绝不打印任何密钥）：
 *   1. 导入 tests/smoke/sample-book.txt（3 章，约 1100 字，不分析、不产生 embedding）
 *   2. POST /keywords/search：确定性本地检索（权重/排除词/minDistinct/limit），验证 0 次模型调用
 *   3. POST /keywords/suggest：真实调用 deepseek-flash 1 次（任务 keywords.suggest）生成候选关键词
 *   4. 用 AI 候选词做一次本地检索（不增加模型调用），校验命中/排序/高亮片段
 *   5. 结果写入 tests/smoke/last-keywords-result.json（已 gitignore），仅含脱敏摘要与用量
 *
 * 预算：文本调用 1 次（最多 2 次，含 LLMAdapter 瞬时重试/分析级重试；硬上限 2）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-keywords-result.json');
const MAX_TEXT_CALLS = 2;
const startedAt = Date.now();
const steps = [];
let app = null;
let dataDir = null;
let base = '';
let textCalls = 0;
const totals = { promptTokens: 0, completionTokens: 0 };
let suggestSummary = null;
let searchSummary = null;
let aiSearchSummary = null;

function log(line) { process.stdout.write(`${line}\n`); }
function safeHost(u) { try { return new URL(u).host; } catch { return null; } }
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function charLen(s) { return Array.from(String(s || '')).length; }

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null });
    log(`  ✔ ${name}（${ms}ms）${info && info.summary ? ` — ${info.summary}` : ''}`);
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
  log('知鱼 DeepFin · 真实 API 冒烟 · 关键词找情节 + AI 关键词建议（临时数据目录，不写入 data/）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log(`无法读取 .env.local：${err?.code || err?.message}`); }
  const missing = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL'].filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  const cfgPublic = { text: { configured: missing.length === 0, host: safeHost(env.LLM_BASE_URL), model: env.LLM_MODEL || null } };
  log(`  配置：文本=${cfgPublic.text.configured ? cfgPublic.text.model : '未配置'}（${cfgPublic.text.host || '—'}）；检索=纯本地（不调用模型）`);
  if (missing.length > 0) throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);

  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-keywords-'));
  const logger = createLogger({ level: 'error', name: 'smoke-keywords' });
  app = await createApp({ rootDir: ROOT, dataDir, env, logger });
  const info = await app.start({ port: 0 });
  base = info.url;
  log(`  临时服务已启动：${base}`);

  const origFetch = globalThis.fetch;
  const countedFetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/chat/completions')) {
      textCalls++;
      if (textCalls > MAX_TEXT_CALLS) throw new Error(`已超过文本调用预算 ${MAX_TEXT_CALLS} 次，中止`);
      const res = await origFetch(url, init);
      try {
        const clone = await res.clone().json();
        const us = clone?.usage || {};
        totals.promptTokens += Number(us.prompt_tokens) || 0;
        totals.completionTokens += Number(us.completion_tokens) || 0;
      } catch { /* ignore */ }
      return res;
    }
    return origFetch(url, init);
  };
  app.services.llm.fetchImpl = countedFetch;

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

  const sampleText = await fsp.readFile(path.join(HERE, 'sample-book.txt'), 'utf8');
  let bookId = null;
  let suggested = [];

  await step('导入示例书（不触发分析 / embedding）', async () => {
    const r = await api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信-关键词冒烟.txt'), {
      method: 'POST', rawBody: Buffer.from(sampleText, 'utf8'), headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    assert(r.status === 201, `导入失败：HTTP ${r.status} ${r.text.slice(0, 200)}`);
    bookId = r.json.data.book.id;
    assert(r.json.data.book.chapterCount === 3, `应为 3 章，实际 ${r.json.data.book.chapterCount}`);
    return { summary: `导入《${r.json.data.book.title}》${r.json.data.book.chapterCount} 章 / ${r.json.data.book.charCount} 字` };
  });

  const imported = steps.at(-1)?.ok;
  if (imported) {
    await step('本地关键词检索（权重 + 排除词 + minDistinct + limit）：不调用任何模型', async () => {
      assert(textCalls === 0, '导入不应调用模型');
      const r = await api(`/api/v1/books/${bookId}/keywords/search`, {
        method: 'POST',
        body: {
          keywords: [{ term: '林晚', weight: 3 }, { term: '信', weight: 2 }, { term: '旧钟', weight: 1 }],
          excludeTerms: ['回信'], minDistinct: 1, limit: 20,
        },
      });
      assert(r.status === 200, `检索失败：HTTP ${r.status} ${r.text.slice(0, 200)}`);
      const d = r.json.data;
      assert(d.totalChapters === 3 && d.results.length === 2, `排除「回信」后应命中 2 章，实际 ${d.results.length}/${d.totalChapters}`);
      assert(d.excludedByTerms === 1, `排除词应过滤 1 章，实际 ${d.excludedByTerms}`);
      assert(!d.results.some((x) => x.chapterIndex === 2), '第 3 章标题/正文含「回信」，应被排除词过滤');
      assert(d.results.every((x, i, arr) => i === 0 || arr[i - 1].score >= x.score), '结果应按相关度降序');
      assert(d.results[0].snippets.length >= 1 && d.results[0].snippets[0].highlights.length >= 1, '应有高亮片段');
      assert(d.params.k1 === 1.2 && d.params.b === 0.3 && d.params.alpha === 0.3, '打分参数应与研究笔记一致');
      assert(d.keywordStats.length === 3 && d.keywordStats.every((k) => typeof k.df === 'number' && typeof k.idf === 'number'), 'keywordStats 缺失');
      assert(textCalls === 0, `本地检索不应调用模型（实际 ${textCalls} 次）`);
      searchSummary = {
        totalChapters: d.totalChapters, matchedChapters: d.matchedChapters, returned: d.returned, excludedByTerms: d.excludedByTerms,
        elapsedMs: d.elapsedMs, top: d.results.map((x) => ({ index: x.chapterIndex, score: x.score, hitTotal: x.hitTotal, densityPerK: x.densityPerK, coverage: x.coverage })).slice(0, 3),
        keywordStats: d.keywordStats.map((k) => ({ term: k.term, df: k.df, idf: k.idf, lowDiscrimination: k.lowDiscrimination })),
      };
      const t = d.elapsedMs;
      return { summary: `命中 ${d.matchedChapters} 章（排除词过滤 ${d.excludedByTerms} 章）；最高分 ${d.results[0].score}（相对分，非概率）；本地扫描 ${t} ms；模型调用 0 次` };
    });

    await step('AI 关键词建议（真实 DeepSeek · keywords.suggest）：1 次调用返回可用候选', async () => {
      assert(textCalls === 0, '此前不应有模型调用');
      const r = await api(`/api/v1/books/${bookId}/keywords/suggest`, {
        method: 'POST', body: { intent: '想看两个人在邮局当众重逢、嘴上克制但气氛僵住、谁也不肯先低头的修罗场' },
      });
      assert(r.status === 200, `AI 关键词建议失败：HTTP ${r.status} ${r.text.slice(0, 300)}`);
      const d = r.json.data;
      assert(Array.isArray(d.keywords) && d.keywords.length >= 1 && d.keywords.length <= 20, `候选数量应在 1–20（实际 ${d.keywords?.length}）`);
      assert(d.taskId === 'keywords.suggest', '应走 keywords.suggest 任务');
      assert(d.keywords.every((k) => typeof k.term === 'string' && charLen(k.term) >= 2 && charLen(k.term) <= 16), '候选词应为 2–16 字的字面词');
      assert(d.keywords.every((k) => Number.isInteger(k.weight) && k.weight >= 1 && k.weight <= 3), '权重应为 1–3 的整数');
      const terms = d.keywords.map((k) => k.term.toLowerCase());
      assert(new Set(terms).size === terms.length, '候选词不应重复');
      assert(textCalls >= 1 && textCalls <= MAX_TEXT_CALLS, `文本调用应在 1–${MAX_TEXT_CALLS} 次（实际 ${textCalls}）`);
      assert(d.usage && Number(d.usage.promptTokens) > 0, '应返回 usage');
      suggested = d.keywords;
      suggestSummary = {
        model: d.model, taskId: d.taskId, keywordCount: d.keywords.length,
        keywords: d.keywords.map((k) => ({ term: k.term, weight: k.weight, reason: k.reason || '' })),
        usage: d.usage, latencyMs: d.latencyMs, warnings: d.warnings || [],
      };
      return { summary: `模型 ${d.model} · ${d.keywords.length} 个候选（${d.keywords.slice(0, 5).map((k) => k.term).join('、')}${d.keywords.length > 5 ? '…' : ''}）· 输入 ${d.usage.promptTokens} / 输出 ${d.usage.completionTokens} tokens · ${d.latencyMs} ms` };
    });

    if (steps.every((s) => s.ok)) {
      await step('用 AI 候选词做一次本地检索（不增加模型调用）：校验命中/排序/高亮', async () => {
        const before = textCalls;
        const terms = suggested.slice(0, 4).map((k) => ({ term: k.term, weight: k.weight }));
        const r = await api(`/api/v1/books/${bookId}/keywords/search`, { method: 'POST', body: { keywords: terms, limit: 20 } });
        assert(r.status === 200, `候选词检索失败：HTTP ${r.status} ${r.text.slice(0, 200)}`);
        const d = r.json.data;
        assert(textCalls === before, '候选词检索不应调用模型');
        assert(d.results.every((x, i, arr) => i === 0 || arr[i - 1].score >= x.score), '结果应按相关度降序');
        for (const x of d.results) {
          for (const s of x.snippets) for (const h of s.highlights) {
            assert(s.text.slice(h.start, h.end).length > 0, '高亮区间应落在片段文本内');
          }
        }
        aiSearchSummary = {
          terms: terms.map((x) => x.term), matchedChapters: d.matchedChapters, returned: d.returned, totalChapters: d.totalChapters,
          warnings: d.warnings.map((w) => w.code), elapsedMs: d.elapsedMs,
          top: d.results.slice(0, 3).map((x) => ({ index: x.chapterIndex, score: x.score, hitTotal: x.hitTotal, titleHits: x.titleHits })),
        };
        return { summary: `候选词 ${terms.map((x) => x.term).join('、')} → 命中 ${d.matchedChapters}/${d.totalChapters} 章；${d.elapsedMs} ms；模型调用仍为 ${textCalls} 次${d.warnings.length ? `；提示 ${d.warnings.map((w) => w.code).join(',')}` : ''}` };
      });
    }
  }

  const ok = steps.length > 0 && steps.every((s) => s.ok);
  const summary = {
    ranAt: new Date(startedAt).toISOString(), ok, durationMs: Date.now() - startedAt,
    steps, config: cfgPublic,
    budget: { textCalls, maxTextCalls: MAX_TEXT_CALLS, promptTokens: totals.promptTokens, completionTokens: totals.completionTokens },
    localSearch: searchSummary, aiSuggest: suggestSummary, aiCandidateLocalSearch: aiSearchSummary,
    note: '真实 API 冒烟（脱敏）：仅本地关键词检索 2 次 + deepseek-flash 关键词建议 1 次；不分析书籍、不生成 embedding；结果文件已 gitignore。',
  };
  await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
  await fsp.writeFile(RESULT_FILE, JSON.stringify(summary, null, 2) + '\n');
  log(`\n结果：${ok ? '通过' : '未通过'}（${steps.filter((s) => s.ok).length} 步通过，${steps.filter((s) => !s.ok).length} 失败；模型调用 ${textCalls}/${MAX_TEXT_CALLS} 次；输入 ${totals.promptTokens} / 输出 ${totals.completionTokens} tokens）`);
  log('结果文件：tests/smoke/last-keywords-result.json');
  return ok ? 0 : 1;
}

let code = 1;
try {
  code = await main();
} catch (err) {
  log(`\n冒烟中止：${String(err?.message || err).slice(0, 500)}`);
  try {
    await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
    await fsp.writeFile(RESULT_FILE, JSON.stringify({ ranAt: new Date().toISOString(), ok: false, steps, budget: { textCalls, promptTokens: totals.promptTokens, completionTokens: totals.completionTokens }, error: String(err?.message || err).slice(0, 500), note: '脱敏摘要' }, null, 2) + '\n');
  } catch { /* ignore */ }
} finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
  try { if (dataDir) await fsp.rm(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
process.exit(code);
