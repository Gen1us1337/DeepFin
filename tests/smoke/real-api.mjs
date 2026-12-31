#!/usr/bin/env node
/**
 * 真实 API 小成本冒烟（手动运行，不属于 npm test）：
 *
 *   npm run smoke:real
 *
 * 流程（使用项目根 .env.local 的真实配置，绝不打印任何密钥）：
 *   1. 临时数据目录启动完整 app（不污染 data/）
 *   2. 导入 tests/smoke/sample-book.txt（约 1000–1600 字中文示例）
 *   3. POST analyze：真实 DeepSeek deepseek-flash 跑 01 分块抽取 → 02 单书汇总 → 03 全局「我的口味」
 *   4. 校验档案引文逐字来自原文；读取报告、全局画像、例句库
 *   5. 硅基流动 BAAI/bge-m3：校验分析阶段的例句 embedding + 检索查询 embedding + /models/test embedding
 *   6. 结果写入 tests/smoke/last-smoke-result.json（已 gitignore），仅含脱敏后的摘要
 *
 * 调用成本估算：文本模型 3 次（1 map + 1 reduce + 1 global；每本约 1100 字，1 个分块）；
 * embedding 约 2~3 次请求（例句批次 + 查询 + 连通测试）。失败会查明原因并体现在输出中。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-smoke-result.json');
const startedAt = new Date();
const steps = [];
let app = null;
let dataDir = null;
let upstreamCalls = 0;
let profile = null;
let task = null;
let bookId = null;

function log(line) {
  process.stdout.write(`${line}\n`);
}

function stripWs(s) {
  return String(s || '').replace(/\s+/g, '');
}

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
    const message = String(err?.message || err).slice(0, 400);
    const code = err?.code || null;
    steps.push({ name, ok: false, ms, error: { code, message } });
    log(`  ✖ ${name}（${ms}ms）— ${code ? code + '：' : ''}${message}`);
    return { ok: false, error: err };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log('知鱼 DeepFin · 真实 API 冒烟（临时数据目录，不写入 data/）');

  // 1) 读取 .env.local（只解析，不打印内容）
  let env = {};
  try {
    const text = await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8');
    env = parseEnvText(text);
  } catch (err) {
    log(`无法读取 .env.local：${err?.code || err?.message}`);
  }
  const required = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'EMBEDDING_API_KEY', 'EMBEDDING_BASE_URL', 'EMBEDDING_MODEL'];
  const missing = required.filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  const config = {
    textModel: { configured: Boolean(env.LLM_API_KEY && env.LLM_BASE_URL && env.LLM_MODEL), baseUrlHost: safeHost(env.LLM_BASE_URL), model: env.LLM_MODEL || null },
    embedding: { configured: Boolean(env.EMBEDDING_API_KEY && env.EMBEDDING_BASE_URL && env.EMBEDDING_MODEL), baseUrlHost: safeHost(env.EMBEDDING_BASE_URL), model: env.EMBEDDING_MODEL || null },
    image: { configured: Boolean(env.IMAGE_API_KEY && env.IMAGE_BASE_URL), baseUrlHost: safeHost(env.IMAGE_BASE_URL), model: env.IMAGE_MODEL || null },
    missingKeys: missing,
  };
  log(`  配置检查：文本=${config.textModel.configured ? config.textModel.model : '未配置'}（${config.textModel.baseUrlHost || '—'}），embedding=${config.embedding.configured ? config.embedding.model : '未配置'}（${config.embedding.baseUrlHost || '—'}）`);
  if (missing.length > 0) {
    throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);
  }

  // 2) 临时数据目录 + 启动 app
  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-real-'));
  const logger = createLogger({ level: 'error', name: 'smoke' });
  app = await createApp({ rootDir: ROOT, dataDir, env, logger });
  const info = await app.start({ port: 0 });
  const base = info.url;
  log(`  临时服务已启动：${base}`);

  // 统计上游调用次数（只计数，不记录内容与密钥）
  const origFetch = globalThis.fetch;
  app.services.llm.fetchImpl = async (...args) => { upstreamCalls++; return origFetch(...args); };
  app.services.embedding.fetchImpl = async (...args) => { upstreamCalls++; return origFetch(...args); };

  async function api(pathname, { method = 'GET', body, rawBody, headers = {} } = {}) {
    const h = { ...headers };
    let payload = body;
    if (rawBody !== undefined) { payload = rawBody; }
    else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method, headers: h, body: payload });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text, headers: res.headers };
  }

  const sampleText = await fsp.readFile(path.join(HERE, 'sample-book.txt'), 'utf8');
  const sampleChars = stripWs(sampleText).length;
  log(`  示例文本：tests/smoke/sample-book.txt（约 ${sampleChars} 字）`);

  // 3) 健康检查
  await step('健康检查 GET /api/v1/health', async () => {
    const r = await api('/api/v1/health');
    if (r.status !== 200 || !r.json?.ok) throw new Error(`health 返回 HTTP ${r.status}`);
    return { summary: `v${r.json.data.version}，apiTokenRequired=${r.json.data.apiTokenRequired}` };
  });

  // 4) 导入示例书
  const imp = await step('导入示例书（TXT，原始字节）', async () => {
    const r = await api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信·真实冒烟.txt') + '&title=' + encodeURIComponent('雾港来信（真实冒烟）') + '&author=' + encodeURIComponent('DeepFin 冒烟'),
      { method: 'POST', rawBody: Buffer.from(sampleText, 'utf8'), headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    if (r.status !== 201) throw new Error(`导入失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    bookId = r.json.data.book.id;
    return { summary: `bookId=${bookId}，${r.json.data.book.chapterCount} 章，${r.json.data.book.charCount} 字` };
  });
  if (!imp.ok) throw new Error('导入示例书失败，后续步骤无法继续');

  // 5) 发起分析并轮询任务
  await step('发起单书分析 POST /api/v1/books/:id/analyze（默认自动更新全局画像）', async () => {
    const r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    if (r.status !== 202) throw new Error(`analyze 失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const taskId = r.json.data.taskId;
    const deadline = Date.now() + 420000;
    let lastStage = '';
    let lastPrint = 0;
    for (;;) {
      const q = await api(`/api/v1/tasks/${taskId}`);
      if (q.status !== 200) throw new Error(`查询任务失败：HTTP ${q.status}`);
      task = q.json.data.task;
      if (task.stage !== lastStage || Date.now() - lastPrint > 15000) {
        log(`     任务 ${taskId}：${task.status} ${task.progress}% [${task.stage}] ${(task.message || '').slice(0, 60)}`);
        lastStage = task.stage;
        lastPrint = Date.now();
      }
      if (['completed', 'failed', 'interrupted'].includes(task.status)) break;
      if (Date.now() > deadline) throw new Error(`等待任务超时（${task.status} ${task.progress}% ${task.stage}）`);
      await sleep(600);
    }
    if (task.status !== 'completed') {
      const e = task.error || {};
      const details = e.details ? ` ｜ details=${JSON.stringify(e.details).slice(0, 300)}` : '';
      throw new Error(`任务${task.status}：${e.code || ''} ${String(e.message || '').slice(0, 300)}${details}`);
    }
    const res = task.result || {};
    return { summary: `完成：全局=${res.global?.status || '—'}，例句 ${res.examples?.count ?? '?'} 条（已向量化 ${res.examples?.embedded ?? '?'}），降级=${res.degraded}` };
  });
  if (!task || task.status !== 'completed') throw new Error('分析任务未成功完成');

  // 6) 读取档案并校验引文
  await step('读取档案并校验全部引文逐字来自原文', async () => {
    const r = await api(`/api/v1/books/${bookId}/profile`);
    if (r.status !== 200) throw new Error(`profile 返回 HTTP ${r.status}`);
    profile = r.json.data.profile;
    const corpus = stripWs(sampleText);
    const allQuotes = [];
    for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles']) {
      for (const entry of profile[key] || []) for (const q of entry.quotes || []) allQuotes.push(q.text);
    }
    const bad = allQuotes.filter((t) => !corpus.includes(stripWs(t)));
    if (allQuotes.length === 0) throw new Error('档案中没有任何通过校验的引文');
    if (bad.length > 0) throw new Error(`有 ${bad.length} 条引文未能逐字匹配原文（应为 0）`);
    return {
      summary: `总体画像「${profile.overall}」；文风 ${profile.style.length} / 结构 ${profile.structure.length} / 内容 ${profile.content.length} / 雷点 ${profile.avoids.length} / 情节类型 ${profile.plot_type_profiles.map((p) => p.type).join('、') || '无'}；引文 ${allQuotes.length} 条全部通过`,
      infoData: { overall: profile.overall, quotes: allQuotes.length },
    };
  });

  // 7) 报告
  await step('读取可读报告（JSON + raw Markdown）', async () => {
    const r1 = await api(`/api/v1/books/${bookId}/report`);
    if (r1.status !== 200 || !r1.json?.ok) throw new Error(`report 返回 HTTP ${r1.status}`);
    const r2 = await api(`/api/v1/books/${bookId}/report?raw=1`);
    if (r2.status !== 200 || !r2.text.startsWith('# ')) throw new Error(`report raw 返回 HTTP ${r2.status}`);
    return { summary: `报告 ${r1.json.data.report.length} 字符` };
  });

  // 8) 全局画像
  await step('读取「我的口味」全局画像（03 输出）', async () => {
    const r = await api('/api/v1/taste/global');
    if (r.status !== 200 || !r.json?.ok) throw new Error(`taste/global 返回 HTTP ${r.status}`);
    const g = r.json.data.global;
    if (!g || g.sample) throw new Error('未生成真实的全局画像（global 为空或仍是示例数据）');
    if (!Array.isArray(g.books) || !g.books.some((b) => b.bookId === bookId)) throw new Error('全局画像的来源书未包含本次分析的书');
    return { summary: `「${g.summary}」；预置偏好：文风 ${g.style_prefs.length} / 情节 ${g.plot_type_prefs.length} / 内容 ${g.content_prefs.length} / 雷点 ${g.avoids.length}` };
  });

  // 9) 例句库与向量
  await step('读取例句库并确认向量已生成（BAAI/bge-m3）', async () => {
    const r = await api(`/api/v1/taste/examples?bookId=${bookId}&limit=200`);
    if (r.status !== 200 || !r.json?.ok) throw new Error(`taste/examples 返回 HTTP ${r.status}`);
    const d = r.json.data;
    if (d.total === 0) throw new Error('例句库为空');
    if (d.items.some((e) => !e.hasVector)) throw new Error('存在未生成向量的例句');
    const t = await api('/api/v1/taste/examples/types');
    const model = t.json?.data?.embeddingModels?.[0]?.model || null;
    return { summary: `${d.total} 条例句，全部带向量（${model}，${d.items[0].vectorDimensions} 维）` };
  });

  // 10) 检索（查询 embedding + 混合排序）
  await step('例句相似度检索 GET /api/v1/taste/examples/search?mode=auto', async () => {
    const r = await api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制留白 旧钟 船票') + '&mode=auto&limit=5');
    if (r.status !== 200 || !r.json?.ok) throw new Error(`检索失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    const d = r.json.data;
    if (!['hybrid', 'vector', 'local'].includes(d.mode)) throw new Error(`异常的检索模式：${d.mode}`);
    if (d.items.length === 0) throw new Error('检索没有返回结果');
    return { summary: `mode=${d.mode}，返回 ${d.items.length} 条；Top1 类型「${d.items[0].type}」` };
  });

  // 11) Embedding 连通测试
  await step('Embedding 连通测试 POST /api/v1/models/test {kind:"embedding"}', async () => {
    const r = await api('/api/v1/models/test', { method: 'POST', body: { kind: 'embedding' } });
    if (r.status !== 200 || !r.json?.data?.ok) throw new Error(`embedding 测试失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`);
    return { summary: `模型 ${r.json.data.model}，${r.json.data.dimensions} 维，${r.json.data.latencyMs}ms` };
  });

  // 12) 任务结果摘要
  await step('汇总任务结果（统计与降级标记）', async () => {
    const res = task.result || {};
    const st = res.stats || {};
    return {
      summary: `分块 ${st.blocks}（成功 ${st.blocksOk}，失败 ${st.blocksFailed}），引文保留 ${st.quotesKept} / 丢弃 ${st.quotesDropped}，例句 ${st.examples}（向量 ${st.embedded}）`,
    };
  });
}

function safeHost(url) {
  try { return new URL(url).host; } catch { return null; }
}

let fatal = null;
try {
  await main();
} catch (err) {
  fatal = err;
  log(`\n冒烟中止：${err?.code || ''} ${String(err?.message || err).slice(0, 500)}`);
} finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
  if (dataDir) { try { await fsp.rm(dataDir, { recursive: true, force: true }); } catch { /* ignore */ } }
}

const passed = steps.filter((s) => s.ok).length;
const failed = steps.filter((s) => !s.ok).length;
const ok = !fatal && failed === 0 && passed > 0;
const result = {
  ranAt: startedAt.toISOString(),
  durationMs: Date.now() - startedAt.getTime(),
  ok,
  fatal: fatal ? { message: String(fatal.message || fatal).slice(0, 700) } : null,
  passed,
  failed,
  upstreamCalls,
  taskError: task?.error || null,
  model: profile?.model || null,
  profile: profile ? {
    overall: profile.overall,
    counts: { style: profile.style?.length || 0, structure: profile.structure?.length || 0, content: profile.content?.length || 0, avoids: profile.avoids?.length || 0, plotTypes: (profile.plot_type_profiles || []).map((p) => p.type) },
    stats: profile.stats || null,
    degraded: profile.degraded || null,
    warnings: profile.warnings || [],
  } : null,
  steps,
  note: '本文件仅含脱敏摘要；不含任何密钥、请求头或原文外的隐私数据。',
};
await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2) + '\n');

log(`\n结果：${ok ? '通过' : '未通过'}（${passed} 步通过，${failed} 步失败${fatal ? '，冒烟中止' : ''}；上游请求约 ${upstreamCalls} 次；耗时 ${(result.durationMs / 1000).toFixed(1)}s）`);
log(`结果文件：tests/smoke/last-smoke-result.json`);
process.exit(ok ? 0 : 1);
