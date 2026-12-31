import test from 'node:test';
import assert from 'node:assert/strict';

import {
  startTestApp, startMockUpstream, createTasteMockHandler, modelEnv, waitForTask, waitUntil, sleep, SAMPLE_TXT, silentLogger,
} from './helpers.mjs';
import { applyManualProfileEdit } from '../src/taste/profileEditor.js';
import { TaskManager } from '../src/core/tasks.js';
import { KeyedLock } from '../src/core/lock.js';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

async function importSample(api) {
  const r = await api('/api/v1/books/import?format=txt&filename=' + encodeURIComponent('样本.txt') + '&title=' + encodeURIComponent('口味样本'), {
    method: 'POST', body: SAMPLE_TXT, raw: true, headers: { 'Content-Type': 'application/octet-stream' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
}

async function analyze(api, bookId, { updateGlobal = false, mode = 'whole' } = {}) {
  const r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal, mode } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  return task;
}

test('手动编辑单书口味档案：PUT /books/:id/profile 修改各层/继承引文/标记手动修改/重建报告/meta 同步', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const mock = await startMockUpstream(taste.handler, { state: taste.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  const { api } = ctx;
  try {
    const bookId = await importSample(api);
    // 未分析时无档案 → 404 PROFILE_NOT_FOUND
    let r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { overall: '手写总体' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'PROFILE_NOT_FOUND');
    r = await api(`/api/v1/books/${bookId}/profile`);
    assert.equal(r.status, 404);

    await analyze(api, bookId);
    const before = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.ok(before.style.length >= 2 && before.structure.length >= 1 && before.content.length >= 1);
    assert.ok(before.avoids.length >= 1 && before.plot_type_profiles.length >= 1);
    assert.equal(before.manualEdited, undefined);
    const beforeStats = JSON.stringify(before.stats);
    const style0 = before.style[0];
    const avoid0 = before.avoids[0];
    const plot0 = before.plot_type_profiles[0];

    // 只有空格/空对象/未知字段/非法类型 → 400
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { unknown: 1 } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'unknown');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { overall: '   ' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'overall');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { overall: '长'.repeat(301) } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'overall');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: 'not-array' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'style');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: [{ dimension: '句法', conclusion: '' }] } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'style[0].conclusion');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: [{ conclusion: 'x' }] } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'style[0].dimension');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: Array.from({ length: 13 }, (_, i) => ({ dimension: `d${i}`, conclusion: 'c' })) } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'style');
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: [{ dimension: '句法', conclusion: 'x', quotes: 'bad' }] } });
    assert.equal(r.status, 400);
    // 正式手动编辑
    const patch = {
      overall: '  这是手写的总体画像：偏爱冷色意象与克制的告别。  ',
      style: [
        { dimension: style0.dimension, conclusion: '手动改写：句子收得干净，不解释情绪。' }, // 不传 quotes → 按同名/n 继承旧引文
        { dimension: '手动新增维度', conclusion: '新要点，没有引文也可以。' },
      ],
      structure: [{ aspect: before.structure[0].aspect, conclusion: '手动改写结构要点。' }],
      content: [{ aspect: before.content[0].aspect, conclusion: '手动改写内容要点。' }],
      avoids: [{ type: avoid0.type, conclusion: '手动改写雷点说明。', strength: '强' }],
      plot_type_profiles: [{ type: plot0.type, how_it_is_written: '手动改写：用信物和停顿承担情绪。' }],
      userSupplement: '请保持克制，不要直白抒情。',
    };
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: patch });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const prof = r.body.data.profile;
    assert.equal(prof.overall, '这是手写的总体画像：偏爱冷色意象与克制的告别。');
    assert.equal(prof.manualEdited, true);
    assert.ok(prof.manualEditedAt && !Number.isNaN(Date.parse(prof.manualEditedAt)));
    assert.equal(prof.manualEditCount, 1);
    assert.equal(prof.style.length, 2);
    assert.equal(prof.style[0].conclusion, '手动改写：句子收得干净，不解释情绪。');
    assert.deepEqual(prof.style[0].quotes, style0.quotes, '未传 quotes 时按原索引/同名继承旧引文');
    assert.equal(prof.style[0].frequency, style0.frequency);
    assert.equal(prof.style[1].dimension, '手动新增维度');
    assert.deepEqual(prof.style[1].quotes, []);
    assert.equal(prof.avoids[0].strength, '强');
    assert.equal(prof.avoids[0].conclusion, '手动改写雷点说明。');
    assert.deepEqual(prof.avoids[0].quotes, avoid0.quotes);
    assert.equal(prof.plot_type_profiles[0].how_it_is_written, '手动改写：用信物和停顿承担情绪。');
    assert.deepEqual(prof.plot_type_profiles[0].quotes, plot0.quotes);
    assert.equal(prof.userSupplement, '请保持克制，不要直白抒情。');
    assert.equal(prof.user_supplement_applied, true);
    assert.equal(JSON.stringify(prof.stats), beforeStats, '统计信息保持不变');
    assert.equal(prof.analyzedAt, before.analyzedAt);
    assert.ok(Array.isArray(r.body.data.changes) && r.body.data.changes.length >= 5);
    assert.equal(r.body.data.summary.overall, prof.overall);
    assert.equal(r.body.data.summary.updatedAt, before.analyzedAt);

    // 持久化 + 报告已重建 + meta 同步（列表一句话摘要 & 补充说明）
    const again = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(again.overall, prof.overall);
    assert.equal(again.manualEdited, true);
    const rep = await api(`/api/v1/books/${bookId}/report`);
    assert.equal(rep.status, 200);
    assert.ok(rep.text.includes('这是手写的总体画像：偏爱冷色意象与克制的告别。'));
    assert.ok(rep.text.includes('手动改写：句子收得干净，不解释情绪。'));
    const book = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert.equal(book.analysis.overall, prof.overall);
    assert.equal(book.analysis.supplement, '请保持克制，不要直白抒情。');
    assert.ok(book.analysis.manualEditedAt);

    // 显式 quotes：接受手动引文（不要求原文子串）；指定 [] 清空引文
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { style: [{ dimension: '手动新增维度', conclusion: '新要点', quotes: [{ text: '手写引文（可不在原文中）', source: '第 1 章' }] }, { dimension: '手动新增维度2', conclusion: '换成空引文', quotes: [] }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p2 = r.body.data.profile;
    assert.equal(p2.style[0].quotes[0].text, '手写引文（可不在原文中）');
    assert.equal(p2.style[0].quotes[0].source, '第 1 章');
    assert.deepEqual(p2.style[1].quotes, []);
    assert.equal(p2.manualEditCount, 2);

    // 无实际变化：changes 为空，manualEditCount 不增加
    r = await api(`/api/v1/books/${bookId}/profile`, { method: 'PUT', body: { overall: prof.overall } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data.changes, []);
    assert.equal(r.body.data.profile.manualEditCount, 2);

    // 重新分析后 manualEdited 被新档案覆盖（新档案无 manualEdited 字段）
    await analyze(api, bookId);
    const fresh = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(fresh.manualEdited, undefined);
    assert.equal(fresh.overall.includes('手写'), false);
    assert.equal(fresh.style.length, before.style.length);
  } finally {
    await ctx.close();
    await mock.close();
  }
});

test('applyManualProfileEdit 纯函数：personaReport 手动覆盖标记与字段保留', () => {
  const profile = {
    bookId: 'b1', overall: 'AI 原评', overallOriginal: 'AI 原文', personaReport: { applied: true, personaId: 'p_x', personaName: '毒舌书评人' },
    style: [{ dimension: '句法', conclusion: 'c', frequency: 2, quotes: [{ text: 'q', source: '第 1 章' }] }],
    structure: [], content: [], avoids: [], plot_type_profiles: [], stats: { a: 1 }, sample: false,
  };
  const { profile: next, changes } = applyManualProfileEdit(profile, { overall: '手写总体' }, { nowIso: '2026-12-27T00:00:00.000Z' });
  assert.equal(next.overall, '手写总体');
  assert.equal(next.overallOriginal, 'AI 原文');
  assert.equal(next.personaReport.applied, false);
  assert.equal(next.personaReport.manualOverride, true);
  assert.equal(next.personaReport.personaName, '毒舌书评人');
  assert.equal(next.manualEditedAt, '2026-12-27T00:00:00.000Z');
  assert.deepEqual(next.stats, { a: 1 });
  assert.ok(changes.some((c) => c.section === 'overall'));
  assert.equal(profile.overall, 'AI 原评', '不修改入参');
  // 不改 overall 时保留 personaReport.applied
  const { profile: next2 } = applyManualProfileEdit(profile, { content: [{ aspect: '主题', conclusion: '新结论' }] });
  assert.equal(next2.personaReport.applied, true);
  assert.equal(next2.overall, 'AI 原评');
  // 雷点：非法 strength 对新类型回落「弱」，已存在类型沿用旧强度；非对象条目报 400
  const { profile: next3 } = applyManualProfileEdit({ ...profile, avoids: [{ type: '既有雷点', conclusion: '旧', strength: '强', quotes: [] }] }, { avoids: [{ type: '既有雷点', conclusion: '改', strength: '超强' }, { type: '新雷点', conclusion: '新', strength: '超强' }] });
  assert.equal(next3.avoids[0].strength, '强');
  assert.equal(next3.avoids[1].strength, '弱');
  assert.throws(() => applyManualProfileEdit(profile, { avoids: [{ type: '新雷点', conclusion: 'x', quotes: 'bad' }] }), (e) => e.code === 'VALIDATION_ERROR');
});

test('取消分析任务：POST /tasks/:id/cancel 中断真实分析、恢复书籍状态、可重跑；重新归纳同样可取消', async () => {
  const taste = createTasteMockHandler({ state: {} });
  const timing = { mapDelayMs: 350, globalDelayMs: 500 };
  const handler = async (rec, ctx) => {
    if (rec.path === '/v1/chat/completions') {
      const sys = rec.body?.messages?.[0]?.content || '';
      if (sys.includes('你是一位严谨的小说口味分析师') && timing.mapDelayMs) await sleep(timing.mapDelayMs);
      if (sys.includes('你是一位用户偏好分析师') && timing.globalDelayMs) await sleep(timing.globalDelayMs);
    }
    return taste.handler(rec, ctx);
  };
  const mock = await startMockUpstream(handler, { state: taste.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  const { api } = ctx;
  try {
    const bookId = await importSample(api);
    // 1) 取消不存在的任务 → 404
    let r = await api('/api/v1/tasks/t_missing/cancel', { method: 'POST', body: {} });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'TASK_NOT_FOUND');
    // 2) 发起分析并在 01 分块阶段取消
    r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const taskId = r.body.data.taskId;
    await waitUntil(async () => {
      const t = (await api(`/api/v1/tasks/${taskId}`)).body.data.task;
      return t.status === 'running' && t.stage === 'extracting';
    }, { timeoutMs: 5000, label: 'analysis extracting' });
    const cancelAt = Date.now();
    r = await api(`/api/v1/tasks/${taskId}/cancel`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.cancelled, true);
    assert.equal(r.body.data.task.status, 'cancelled');
    assert.equal(r.body.data.task.error.code, 'TASK_CANCELLED');
    const task = await waitForTask(api, taskId);
    assert.equal(task.status, 'cancelled');
    assert.ok(Date.now() - cancelAt < 3000, '取消应快速返回，不等待慢请求自然结束');
    // 书籍回到 pending、activeTaskId 清空、无 lastError、无档案
    await waitUntil(async () => {
      const a = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
      return a.status === 'pending' && !a.running && !a.lastError && a.profileAvailable === false;
    }, { timeoutMs: 5000, label: 'book reset after cancel' });
    // 再取消（已终态）→ 幂等 cancelled:false
    r = await api(`/api/v1/tasks/${taskId}/cancel`, { method: 'POST', body: {} });
    assert.equal(r.status, 200); assert.equal(r.body.data.cancelled, false); assert.equal(r.body.data.task.status, 'cancelled');
    // 迟到进度不会复活任务（等待一段时间后仍为 cancelled）
    await sleep(500);
    assert.equal((await api(`/api/v1/tasks/${taskId}`)).body.data.task.status, 'cancelled');
    // 可重新发起并成功
    timing.mapDelayMs = 0;
    const t2 = await analyze(api, bookId, { updateGlobal: false });
    assert.equal(t2.status, 'completed');
    assert.equal((await api(`/api/v1/books/${bookId}`)).body.data.hasProfile, true);

    // 3) 全局「重新归纳」可取消：需要至少一本已分析的真实书
    timing.globalDelayMs = 600;
    r = await api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const rebuildId = r.body.data.taskId;
    await waitUntil(async () => {
      const t = (await api(`/api/v1/tasks/${rebuildId}`)).body.data.task;
      return t.status === 'running';
    }, { timeoutMs: 5000, label: 'rebuild running' });
    r = await api(`/api/v1/tasks/${rebuildId}/cancel`, { method: 'POST', body: {} });
    assert.equal(r.status, 200); assert.equal(r.body.data.cancelled, true);
    const rt = await waitForTask(api, rebuildId);
    assert.equal(rt.status, 'cancelled');
    // 取消后全局画像仍为空（没有把半成品写入）
    const g = (await api('/api/v1/taste/global')).body.data;
    assert.equal(g.global, null);
    // 再次重建可成功
    timing.globalDelayMs = 0;
    r = await api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(r.status, 202);
    const rt2 = await waitForTask(api, r.body.data.taskId);
    assert.equal(rt2.status, 'completed', JSON.stringify(rt2.error));
    assert.ok((await api('/api/v1/taste/global')).body.data.global.generatedAt);
  } finally {
    await ctx.close();
    await mock.close();
  }
});

test('TaskManager：不可取消的任务类型拒绝取消；取消后 complete/fail 不覆盖终态', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'task-cancel-'));
  try {
    const tm = new TaskManager({ tasksDir: dir, hub: null, logger: silentLogger });
    await tm.init();
    // 运行中的不可取消类型：拒绝取消（400），任务照常完成
    let releaseDummy;
    const dummyGate = new Promise((res) => { releaseDummy = res; });
    const dummy = await tm.startTask('dummy_type', {}, async () => { await dummyGate; return 'done'; });
    await sleep(10);
    await assert.rejects(() => tm.cancel(dummy.id), (e) => e.code === 'VALIDATION_ERROR' && e.status === 400);
    assert.equal(tm.get(dummy.id).status, 'running');
    releaseDummy();
    await tm.waitFor(dummy.id);
    assert.equal(tm.get(dummy.id).status, 'completed');
    // 运行中的可取消任务：取消 → runner 的迟到 complete/fail 不覆盖
    let release;
    const gate = new Promise((res) => { release = res; });
    const running = await tm.startTask('taste_rebuild', {}, async (ctrl) => {
      await gate;
      ctrl.signal?.throwIfAborted?.();
      return 'late-result';
    });
    await sleep(10);
    const res = await tm.cancel(running.id);
    assert.equal(res.cancelled, true);
    const cur = tm.get(running.id);
    assert.equal(cur.status, 'cancelled');
    await tm.progress(running.id, { percent: 50, stage: 'x', message: 'late' });
    assert.equal(tm.get(running.id).status, 'cancelled');
    await tm.complete(running.id, 'late');
    assert.equal(tm.get(running.id).status, 'cancelled');
    release();
    await sleep(30);
    assert.equal(tm.get(running.id).status, 'cancelled');
    assert.equal((await tm.cancel(running.id)).cancelled, false);
    await tm.flush();
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
