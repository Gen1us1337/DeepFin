#!/usr/bin/env node
/**
 * v0.5.3 真实模型冒烟（手动运行，不属于 npm test）：
 *   node tests/smoke/real-v053.mjs
 * 使用 .env.local 的官方 DeepSeek 文本配置（LLM_*），不打印任何密钥；隔离临时数据目录 + 随机端口。
 * 覆盖：真实交接卡生成/切分/绑定版本；autoWrite 后台自检不阻塞 + 关闭不跑；handoff/full 上一章上下文进真实请求；
 *      手动全量「更新故事圣经与摘要」固定格式解析落盘 + 重复调用去重。
 * 结果写入 tests/.tmp/v053-real-smoke-result.json（不入库）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(ROOT, 'tests', '.tmp', 'v053-real-smoke-result.json');
const steps = [];
const calls = [];
const live = new Set();
const startedAt = new Date();
let app = null;
let dataDir = null;

const log = (line) => process.stdout.write(line + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function safeHost(url) { try { return new URL(url).host; } catch { return null; } }
function nowMs() { return Date.now(); }

async function step(name, fn) {
  const t0 = nowMs();
  try {
    const info = await fn();
    const ms = nowMs() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null });
    log('  ✔ ' + name + '（' + ms + 'ms）' + (info && info.summary ? ' — ' + info.summary : ''));
    return { ok: true, value: info };
  } catch (err) {
    const ms = nowMs() - t0;
    const message = String(err && err.message ? err.message : err).slice(0, 600);
    const code = err && err.code ? err.code : null;
    const details = err && err.details ? String(typeof err.details === 'string' ? err.details : JSON.stringify(err.details)).slice(0, 1200) : null;
    steps.push({ name, ok: false, ms, error: { code, message, details } });
    log('  ✖ ' + name + '（' + ms + 'ms）— ' + (code ? code + '：' : '') + message);
    return { ok: false, error: { code, message, details } };
  }
}
function must(r) { if (!r.ok) throw new Error(r.error ? (r.error.code || '') + ' ' + r.error.message : 'step failed'); return r.value; }
function expectOk(r, what) {
  if (r.status >= 400 || !r.json || !r.json.ok) {
    const e = r.json && r.json.error ? r.json.error : {};
    const err = new Error(what + '失败：HTTP ' + r.status + ' ' + (e.code || '') + ' ' + (e.message || ''));
    err.code = e.code || null; err.details = e.details || null; throw err;
  }
  return r.json.data;
}
function apiFactory(base, origFetch) {
  return async function api(pathname, opts) {
    const o = opts || {};
    const headers = {};
    let payload;
    if (o.body !== undefined) { payload = JSON.stringify(o.body); headers['Content-Type'] = 'application/json'; }
    const res = await origFetch(base + pathname, { method: o.method || 'GET', headers, body: payload });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    return { status: res.status, json, text };
  };
}
function sumUsage() {
  let prompt = 0, completion = 0, hit = 0, miss = 0;
  for (const c of calls) { const u = c.usage || {}; prompt += Number(u.prompt_tokens) || 0; completion += Number(u.completion_tokens) || 0; hit += Number(u.prompt_cache_hit_tokens) || 0; miss += Number(u.prompt_cache_miss_tokens) || 0; }
  return { prompt, completion, hit, miss };
}

async function main() {
  log('知鱼 DeepFin · v0.5.3 真实模型冒烟（临时数据目录/随机端口）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log('无法读取 .env.local：' + (err && err.code ? err.code : 'error')); }
  const missing = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL'].filter(function (k) { return !env[k] || (k === 'LLM_API_KEY' && env[k].length < 8); });
  log('  配置：文本=' + (env.LLM_API_KEY ? env.LLM_MODEL : '未配置') + '（' + (safeHost(env.LLM_BASE_URL) || '—') + '）；embedding=不启用（本次不做例句检索的远程 embedding）');
  if (missing.length) throw new Error('.env.local 缺少必要配置键：' + missing.join(', '));

  const tmpRoot = path.join(ROOT, 'tests', '.tmp');
  await fsp.mkdir(tmpRoot, { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(tmpRoot, 'smoke-v053-'));
  const logger = createLogger({ level: 'error', name: 'smoke-v053' });
  const smokeEnv = Object.assign({}, env, { DEEPFIN_DISABLE_UPDATE_CHECK: '1' });
  delete smokeEnv.EMBEDDING_API_KEY; delete smokeEnv.EMBEDDING_BASE_URL;
  app = await createApp({ rootDir: ROOT, dataDir, env: smokeEnv, logger });
  const info = await app.start({ port: 0 });
  const base = info.url;
  log('  临时服务已启动：' + base + '；dataDir=' + dataDir);

  const origFetch = globalThis.fetch;
  app.services.llm.fetchImpl = async function (url, init) {
    const t0 = nowMs();
    const rec = { kind: 'unknown', at: new Date().toISOString(), user: '', sysHead: '', usage: null, ms: 0 };
    try {
      const body = JSON.parse(init && init.body ? init.body : '{}');
      const msgs = Array.isArray(body.messages) ? body.messages : [];
      const sys = msgs.find(function (m) { return m.role === 'system'; });
      const users = msgs.filter(function (m) { return m.role === 'user'; });
      rec.sysHead = sys ? String(sys.content || '').slice(0, 120) : '';
      rec.user = users.length ? String(users[users.length - 1].content || '') : '';
      const s = sys ? String(sys.content || '') : '';
      if (s.indexOf('你是一位小说策划') >= 0) rec.kind = 'outline';
      else if (s.indexOf('你是一位小说写手') >= 0) rec.kind = 'chapter_write';
      else if (s.indexOf('你是一位小说编辑') >= 0) rec.kind = 'chapter_edit';
      else if (s.indexOf('你是一位小说审校') >= 0) rec.kind = 'consistency';
      else if (s.indexOf('<<<BIBLE_FULL_UPDATE>>>') >= 0) rec.kind = 'bible_full_update';
    } catch (e) { /* ignore parse */ }
    calls.push(rec);
    try {
      const res = await origFetch(url, init);
      rec.ms = nowMs() - t0;
      try {
        const j = await res.clone().json();
        if (j && j.usage) rec.usage = j.usage;
        const ch = j && j.choices && j.choices[0];
        const txt = ch && (ch.message ? ch.message.content : ch.text);
        if (txt) rec.responseLength = String(txt).length;
        if (ch && ch.finish_reason) rec.finishReason = ch.finish_reason;
      } catch (e) { /* ignore body parse */ }
      return res;
    } catch (err) { rec.ms = nowMs() - t0; rec.fetchError = String(err && err.message ? err.message : err).slice(0, 200); throw err; }
  };
  app.services.embedding.fetchImpl = async function () { throw new Error('embedding disabled in smoke'); };

  const api = apiFactory(base, origFetch);
  async function waitTask(taskId, timeoutMs) {
    const limit = timeoutMs || 420000; const t0 = nowMs();
    for (;;) {
      const r = await api('/api/v1/tasks/' + taskId);
      const task = r.json && r.json.data ? r.json.data.task : null;
      if (task && ['completed', 'failed', 'interrupted'].indexOf(task.status) >= 0) return task;
      if (nowMs() - t0 > limit) throw new Error('任务 ' + taskId + ' 超时（最后状态 ' + (task ? task.status + ' / ' + (task.stage || '') : '未知') + '）');
      await sleep(1200);
    }
  }
  async function waitUntil(fn, timeoutMs, label) {
    const t0 = nowMs();
    for (;;) {
      const v = await fn();
      if (v) return v;
      if (nowMs() - t0 > timeoutMs) throw new Error('等待超时：' + label);
      await sleep(300);
    }
  }
  let pid = null;

  await step('健康检查 + demo seed + 新建 3 章自动节奏作品（0 次模型）', async function () {
    const h = expectOk(await api('/api/v1/health'), '健康检查');
    if (h.version !== '0.5.3') throw new Error('版本应为 0.5.3，实际 ' + h.version);
    const seed = expectOk(await api('/api/v1/demo/seed', { method: 'POST', body: {} }), 'demo seed');
    const r = await api('/api/v1/projects', { method: 'POST', body: {
      title: '雾港来信·v0.5.3 冒烟', inspiration: '雾港邮局女职员林晚在停摆的旧钟下等一封迟到三年的信。周叙白带着半枚船票回到邮局，旧钟重新走动，两人发现退信背后藏着老邮差的秘密。',
      genre: '悬疑 / 情感', tags: ['港口', '旧邮局'], writingMode: 'original', pacing: 'auto', profileIds: ['global'], plannedChapters: 3, chapterLength: 500,
    }});
    const d = expectOk(r, '新建作品');
    pid = d.project.id;
    return { pid: pid, seed: !!seed, summary: '版本 ' + h.version + '，作品 ' + pid };
  });

  let outline = null;
  let cids = [];
  await step('04 真实生成大纲（1 次模型；自动确认）', async function () {
    const r = await api('/api/v1/projects/' + pid + '/outline/generate', { method: 'POST', body: {} });
    const d = expectOk(r, '生成大纲');
    const task = await waitTask(d.taskId, 300000);
    if (task.status !== 'completed') throw new Error('大纲任务失败：' + JSON.stringify(task.error || {}).slice(0, 300));
    let o = expectOk(await api('/api/v1/projects/' + pid + '/outline'), '读取大纲').outline;
    if (!o.confirmedAt) o = expectOk(await api('/api/v1/projects/' + pid + '/outline/confirm', { method: 'POST', body: {} }), '确认大纲').outline;
    outline = o;
    cids = o.volumes.flatMap(function (v) { return v.chapters.map(function (c) { return c.id; }); });
    if (cids.length < 3) throw new Error('大纲章节数不足 3：' + cids.length);
    return { chapters: cids.length, outlineChars: JSON.stringify(o).length, calls: calls.length, summary: '章节 ' + cids.slice(0, 3).join(', ') };
  });

  let ch1 = null; let ch2 = null; let ch3 = null;
  await step('全自动连写 limit=1：写第 1 章 → 暂停；后台自检不挡写作并完成写回', async function () {
    const s0 = calls.filter(function (c) { return c.kind === 'consistency'; }).length;
    const r = await api('/api/v1/projects/' + pid + '/auto-write', { method: 'POST', body: { limit: 1, after: 'pause' } });
    const d = expectOk(r, '开始自动连写');
    const taskId = d.taskId;
    const pausedAt = await waitUntil(async function () {
      const s = expectOk(await api('/api/v1/projects/' + pid + '/auto-write'), '连写状态');
      return s.active && s.paused && s.batchWritten === 1 && s.writtenChapterIds.length === 1 ? nowMs() : 0;
    }, 180000, '第 1 章写完并暂停');
    // 轮询后台自检队列直到空闲（应不阻塞第 1 章完成/暂停）
    await waitUntil(async function () {
      const q = expectOk(await api('/api/v1/projects/' + pid + '/consistency-queue'), '自检队列');
      return !q.running && (!q.pending || q.pending.length === 0) && q.lastResult ? q : false;
    }, 180000, '第 1 章后台自检完成');
    const checkDoneAt = nowMs();
    const c = expectOk(await api('/api/v1/projects/' + pid + '/chapters/' + cids[0]), '读取第 1 章').chapter;
    ch1 = c;
    const consCalls = calls.filter(function (x) { return x.kind === 'consistency'; }).length - s0;
    const raw = calls.filter(function (x) { return x.kind === 'chapter_write'; }).pop();
    if (!ch1.handoff) throw new Error('第 1 章无交接卡（模型返回长度 ' + (raw ? raw.responseLength : '?') + '）');
    if (ch1.content.indexOf('<<<HANDOFF_CARD>>>') >= 0 || ch1.content.indexOf('<<<END_HANDOFF_CARD>>>') >= 0) throw new Error('正文仍含交接卡标记（切分失败）');
    if (ch1.handoff.versionId !== ch1.currentVersionId) throw new Error('交接卡未绑定当前版本');
    if (!c.consistency || c.consistency.versionId !== c.currentVersionId) throw new Error('后台自检未写回/版本不符：' + JSON.stringify(c.consistency));
    if (consCalls !== 1) throw new Error('自检调用次数应为 1，实际 ' + consCalls);
    const rawCardText = raw && raw.user ? '' : '';
    return { handoffValid: true, handoffVersionBound: true, handoffFields: { timePlace: !!ch1.handoff.timePlace, characters: (ch1.handoff.characters || []).length, nextStart: !!ch1.handoff.nextStart, debts: (ch1.handoff.debts || []).length, threads: (ch1.handoff.threads || []).length }, consistencyOk: c.consistency.ok, consCalls: consCalls, pausedAt: pausedAt, checkDoneAt: checkDoneAt, taskId: taskId, summary: '真实卡绑定版本；正文无标记；后台自检 1 次完成（' + (c.consistency.ok ? '一致' : '有提示 ' + (c.consistency.issues || []).length + ' 条') + '）' };
  });

  await step('handoff 模式 + 关闭自动自检：继续写第 2 章；真实请求带上一章交接卡、不跑自检', async function () {
    const beforeCons = calls.filter(function (c) { return c.kind === 'consistency'; }).length;
    expectOk(await api('/api/v1/settings', { method: 'PUT', body: { creation: { prevChapterContext: 'handoff', autoConsistency: false } } }), '保存设置');
    const r = await api('/api/v1/projects/' + pid + '/auto-write/resume', { method: 'POST', body: {} });
    expectOk(r, '继续自动连写');
    await waitUntil(async function () {
      const s = expectOk(await api('/api/v1/projects/' + pid + '/auto-write'), '连写状态');
      return s.active && s.paused && s.batchWritten === 1 && s.writtenChapterIds.length === 2;
    }, 180000, '第 2 章写完并暂停');
    await sleep(500);
    const afterCons = calls.filter(function (c) { return c.kind === 'consistency'; }).length;
    const q = expectOk(await api('/api/v1/projects/' + pid + '/consistency-queue'), '自检队列');
    const c2 = expectOk(await api('/api/v1/projects/' + pid + '/chapters/' + cids[1]), '读取第 2 章').chapter;
    ch2 = c2;
    const raw = calls.filter(function (c) { return c.kind === 'chapter_write'; }).pop();
    if (!raw || raw.user.indexOf('【上一章续写交接卡') < 0) throw new Error('handoff 模式请求未包含【上一章续写交接卡');
    if (raw.user.indexOf('【上一章全文') >= 0) throw new Error('handoff 模式请求不应包含【上一章全文');
    if (raw.user.indexOf('【全书大纲（完整、无损') < 0) throw new Error('请求未包含完整大纲');
    if (afterCons !== beforeCons) throw new Error('关闭自动自检后仍调用了一致性自检：' + (afterCons - beforeCons));
    if (c2.consistency) throw new Error('关闭自动自检后第 2 章不应有自检结果');
    if (!c2.handoff || c2.handoff.versionId !== c2.currentVersionId) throw new Error('第 2 章新交接卡缺失/未绑定版本');
    return { handoffInPrompt: true, fullTextAbsent: true, outlineInPrompt: true, consistencyCallsDelta: afterCons - beforeCons, queueIdle: !q.running && (!q.pending || q.pending.length === 0), handoff2Valid: true, summary: '真实请求带上一章交接卡+完整大纲；自检未增加（关闭生效）；第 2 章新卡有效' };
  });

  await step('full 模式：继续写第 3 章并完成；真实请求带上一章全文（不截断、无 recentAnchor）', async function () {
    expectOk(await api('/api/v1/settings', { method: 'PUT', body: { creation: { prevChapterContext: 'full', autoConsistency: false } } }), '保存设置');
    const r = await api('/api/v1/projects/' + pid + '/auto-write/resume', { method: 'POST', body: {} });
    expectOk(r, '继续自动连写');
    await waitUntil(async function () {
      const s = expectOk(await api('/api/v1/projects/' + pid + '/auto-write'), '连写状态');
      return !s.active && s.state && s.state.phase === 'done' || (!s.active && (s.writtenChapterIds || []).length === 3) ? true : false;
    }, 180000, '第 3 章写完且连写结束');
    const s = expectOk(await api('/api/v1/projects/' + pid + '/auto-write'), '连写状态');
    const task = await waitTask(s.taskId || (r.json && r.json.data && r.json.data.taskId), 30000).catch(function () { return null; });
    const c3 = expectOk(await api('/api/v1/projects/' + pid + '/chapters/' + cids[2]), '读取第 3 章').chapter;
    ch3 = c3;
    const raw = calls.filter(function (c) { return c.kind === 'chapter_write'; }).pop();
    if (!raw || raw.user.indexOf('【上一章全文') < 0) throw new Error('full 模式请求未包含【上一章全文');
    if (raw.user.indexOf('【上一章续写交接卡') >= 0) throw new Error('full 模式请求不应包含交接卡');
    if (raw.user.indexOf('【最近原文锚点（只学节奏') >= 0) throw new Error('full 模式不应再放 recentAnchor');
    const c2raw = calls.filter(function (c) { return c.kind === 'chapter_write'; })[1];
    const ch2Body = expectOk(await api('/api/v1/projects/' + pid + '/chapters/' + cids[1]), '读取第 2 章').chapter.content;
    const plain2 = ch2Body.replace(/^#{1,6} .*$/gm, '').trim();
    const tail = plain2.slice(-30);
    if (tail && raw.user.indexOf(tail) < 0) throw new Error('full 模式请求未包含第 2 章全文结尾：' + tail.slice(-12));
    if (!c3.handoff || c3.handoff.versionId !== c3.currentVersionId) throw new Error('第 3 章新交接卡缺失/未绑定版本');
    if (c3.consistency) throw new Error('关闭自动自检后第 3 章不应有自检结果');
    return { fullTextInPrompt: true, tailIncluded: true, handoffAbsent: true, recentAnchorAbsent: true, taskStatus: task ? task.status : null, writtenCount: (s.writtenChapterIds || []).length, summary: '真实请求带上一章全文（尾段命中）且无 recentAnchor；第 3 章新卡有效；自检关闭' };
  });

  let fullUpdateFirst = null;
  await step('手动全量「更新故事圣经与摘要」：真实固定格式解析落盘（1 次模型）', async function () {
    const r = await api('/api/v1/projects/' + pid + '/story-bible/full-update', { method: 'POST', body: {} });
    const d = expectOk(r, '开始全量更新');
    const task = await waitTask(d.taskId, 420000);
    if (task.status !== 'completed') {
      let raw = calls.filter(function (c) { return c.kind === 'bible_full_update'; }).pop();
      throw new Error('全量更新任务失败：' + JSON.stringify(task.error || {}).slice(0, 600) + (raw ? '（模型返回长度 ' + (raw.responseLength || 0) + '）' : ''));
    }
    const summary = expectOk(await api('/api/v1/projects/' + pid + '/summary'), '读取摘要').summary;
    const bible = expectOk(await api('/api/v1/projects/' + pid + '/story-bible'), '读取圣经').storyBible;
    if (!summary.chapterSummaries || summary.chapterSummaries.length !== 3) throw new Error('摘要章数应为 3，实际 ' + (summary.chapterSummaries ? summary.chapterSummaries.length : '无'));
    for (const s of summary.chapterSummaries) { if (!s.summary || !s.endingState) throw new Error('章节摘要或章末状态为空：第 ' + (s.index + 1) + ' 章'); }
    if (!summary.bookSummary) throw new Error('全书摘要为空');
    if (!bible.history || !bible.history.some(function (h) { return h.source === 'full_update'; })) throw new Error('bible.history 缺少 full_update');
    const raw = calls.filter(function (c) { return c.kind === 'bible_full_update'; }).pop();
    if (!raw || raw.user.indexOf('【已写章节正文全文') < 0 || raw.user.indexOf('【全书大纲（完整、无损') < 0) throw new Error('全量更新请求未包含完整大纲或全量正文');
    fullUpdateFirst = { counts: { timeline: bible.timeline.length, world: bible.world.entries.length, foreshadowing: bible.foreshadowing.length, characters: bible.characters.length, history: bible.history.length }, summary: summary, bible: bible, raw: raw };
    return { chapterSummaries: summary.chapterSummaries.length, bookSummaryChars: summary.bookSummary.length, timeline: bible.timeline.length, world: bible.world.entries.length, foreshadowing: bible.foreshadowing.length, characters: bible.characters.length, warnings: (task.result && task.result.warnings ? task.result.warnings.length : 0), model: task.result ? task.result.model : null, responseLength: raw ? raw.responseLength : 0, promptChars: raw ? raw.user.length : 0, summary: '真实模型按固定格式返回并解析成功；摘要 3 章 + 圣经落盘（时间线 ' + bible.timeline.length + '、世界观 ' + bible.world.entries.length + '、伏笔 ' + bible.foreshadowing.length + '、人物 ' + bible.characters.length + '）' };
  });

  await step('再次全量更新：真实模型重复调用去重（不堆积）', async function () {
    if (!fullUpdateFirst) throw new Error('前一步未成功，跳过重复验证');
    const r = await api('/api/v1/projects/' + pid + '/story-bible/full-update', { method: 'POST', body: {} });
    const d = expectOk(r, '再次全量更新');
    const task = await waitTask(d.taskId, 420000);
    if (task.status !== 'completed') throw new Error('第二次全量更新失败：' + JSON.stringify(task.error || {}).slice(0, 500));
    const summary = expectOk(await api('/api/v1/projects/' + pid + '/summary'), '读取摘要').summary;
    const bible = expectOk(await api('/api/v1/projects/' + pid + '/story-bible'), '读取圣经').storyBible;
    if (!summary.chapterSummaries || summary.chapterSummaries.length !== 3) throw new Error('重复更新后摘要章数应为 3，实际 ' + (summary.chapterSummaries ? summary.chapterSummaries.length : '无'));
    const tlKeys = bible.timeline.map(function (t) { return String(t.event || '') + '|' + String(t.chapter == null ? '' : t.chapter); });
    const worldTitles = bible.world.entries.map(function (e) { return String(e.title || ''); });
    const fsContents = bible.foreshadowing.map(function (f) { return String(f.content || ''); });
    const charNames = bible.characters.map(function (c) { return String(c.name || ''); });
    const dup = function (arr) { return arr.length - new Set(arr).size; };
    const dups = { timeline: dup(tlKeys), world: dup(worldTitles), foreshadowing: dup(fsContents), characters: dup(charNames) };
    if (dups.timeline + dups.world + dups.foreshadowing + dups.characters > 0) throw new Error('重复全量更新出现重复条目：' + JSON.stringify(dups));
    return { counts: { timeline: bible.timeline.length, world: bible.world.entries.length, foreshadowing: bible.foreshadowing.length, characters: bible.characters.length, history: bible.history.length }, duplicates: dups, summary: '重复调用后摘要仍 3 章；各集合严格去重（重复键 0）；数量 ' + JSON.stringify({ tl: bible.timeline.length, world: bible.world.entries.length, fs: bible.foreshadowing.length, chars: bible.characters.length }) };
  });

  const u = sumUsage();
  const result = {
    version: '0.5.3', startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), durationMs: nowMs() - startedAt.getTime(),
    model: env.LLM_MODEL || null, baseHost: safeHost(env.LLM_BASE_URL), dataDir, steps,
    llm: { calls: calls.length, byKind: calls.reduce(function (acc, c) { acc[c.kind] = (acc[c.kind] || 0) + 1; return acc; }, {}), usage: u, estimatedCny: Number(((u.miss || u.prompt) / 1e6 * 2 + (u.completion || 0) / 1e6 * 8).toFixed(4)) },
    callLog: calls.map(function (c) { return { kind: c.kind, ms: c.ms, promptChars: c.user ? c.user.length : 0, responseLength: c.responseLength || 0, finishReason: c.finishReason || null, usage: c.usage || null, markers: { handoffCard: c.user ? c.user.indexOf('【上一章续写交接卡') >= 0 : false, prevFull: c.user ? c.user.indexOf('【上一章全文') >= 0 : false, fullOutline: c.user ? c.user.indexOf('【全书大纲（完整、无损') >= 0 : false } }; }),
    passed: steps.every(function (s) { return s.ok; }),
  };
  await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2), 'utf8');
  log('  调用次数：' + calls.length + '，分类 ' + JSON.stringify(result.llm.byKind) + '；tokens 输入 ' + u.prompt + ' / 输出 ' + u.completion + '（缓存命中 ' + u.hit + '）；估算约 ¥' + result.llm.estimatedCny + '；总耗时 ' + (result.durationMs / 1000).toFixed(1) + 's');
  log('  结果已写入：' + RESULT_FILE);
  if (!result.passed) process.exitCode = 1;
}

try { await main(); }
catch (err) {
  log('冒烟异常中止：' + String(err && err.message ? err.message : err).slice(0, 500));
  const result = { version: '0.5.3', startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString(), durationMs: nowMs() - startedAt.getTime(), steps, calls: calls.length, fatal: String(err && err.message ? err.message : err).slice(0, 500), passed: false };
  try { await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true }); await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2), 'utf8'); } catch (e) { /* ignore */ }
  process.exitCode = 1;
} finally {
  try { if (app) await app.close(); } catch (e) { /* ignore */ }
  try { if (dataDir) await fsp.rm(dataDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}
