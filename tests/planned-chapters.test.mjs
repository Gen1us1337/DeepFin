/**
 * v0.4.2 计划章数无上限 & 大纲上限放宽 测试：
 * - plannedChapters 必须是 ≥2 的整数（0/1/2.5/字符串/null 等 400）；2/12/250/100000 可创建/回读；PATCH 1 → 400、PATCH 300 → 成功；
 * - 旧数据（plannedChapters=1）读取正常，更新其它字段不因旧值报错并保留原值，一旦提交 plannedChapters 必须 ≥2；
 * - sanitizeOutline 可接受 >100 章 / >20 卷（120 章 / 25 卷），显式 maxChapters/maxVolumes 仍可按需截断；
 * - PUT /projects/:id/outline 接受 120 章 / 25 卷并回读一致；默认上限随 plannedChapters 放宽。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask } from './helpers.mjs';
import { sanitizeOutline } from '../src/creation/validate.js';

async function setup() {
  const creative = createCreativeMockHandler({ state: {} });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  return { ...ctx, mock, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

function projectBody(overrides = {}) {
  return {
    title: '计划章数测试作品', inspiration: '验证计划章数不设上限与大纲上限放宽。',
    genre: '悬疑', tags: ['测试'], writingMode: 'original', pacing: 'collab',
    profileIds: ['global'], chapterLength: 800, plannedChapters: 12, ...overrides,
  };
}

async function seed(api) {
  const r = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(r.status, 201, JSON.stringify(r.body));
}

function makeRawOutline(volumes = 25, chaptersTotal = 120) {
  const out = [];
  let made = 0;
  for (let v = 0; v < volumes && made < chaptersTotal; v += 1) {
    const remainVols = volumes - v;
    const take = Math.ceil((chaptersTotal - made) / remainVols);
    const chapters = [];
    for (let i = 0; i < take && made < chaptersTotal; i += 1) {
      made += 1;
      chapters.push({ title: `第${made}章 测试章节`, goal: '推进剧情', key_event: '事件', end_hook: '钩子' });
    }
    out.push({ title: `第${v + 1}卷`, chapters });
  }
  return { story_core: { logline: '测试核心', theme: '主题', hook: '钩子' }, main_plot: {}, outline: out };
}

test('v0.4.2 plannedChapters：校验 ≥2 整数（无上限），2/12/250/100000 可创建回读，PATCH 1 拒绝 / 300 成功', async () => {
  const env = await setup();
  const { api } = env;
  try {
    await seed(api);
    for (const bad of [0, 1, -3, 2.5, 2.0001, '12', '', null, true, [], {}]) {
      const r = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: bad, title: 'bad-' + String(bad) }) });
      assert.equal(r.status, 400, `plannedChapters=${JSON.stringify(bad)} 应 400，实际 ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
      assert.equal(r.body.error.details.field, 'plannedChapters');
      assert.match(r.body.error.message, /计划章数必须是大于 1 的整数/);
    }
    // 默认 12
    const def = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: undefined, title: '默认章数' }) });
    assert.equal(def.status, 201, JSON.stringify(def.body)); assert.equal(def.body.data.project.plannedChapters, 12);
    const made = [];
    for (const n of [2, 12, 250, 100000]) {
      const r = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: n, title: '计划' + n }) });
      assert.equal(r.status, 201, `plannedChapters=${n} 应创建成功：${JSON.stringify(r.body).slice(0, 200)}`);
      assert.equal(r.body.data.project.plannedChapters, n);
      const pid = r.body.data.project.id; made.push([pid, n]);
      const g = await api(`/api/v1/projects/${pid}`);
      assert.equal(g.status, 200); assert.equal(g.body.data.project.plannedChapters, n);
      const list = await api('/api/v1/projects?limit=200');
      assert.equal(list.body.data.items.find((x) => x.id === pid)?.plannedChapters, n);
    }
    const pid = made.find(([, n]) => n === 250)[0];
    let r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { plannedChapters: 1 } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'plannedChapters'); assert.match(r.body.error.message, /大于 1 的整数/);
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { plannedChapters: 2.5 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { plannedChapters: 300 } });
    assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(r.body.data.project.plannedChapters, 300);
    r = await api(`/api/v1/projects/${pid}`, { method: 'GET' });
    assert.equal(r.body.data.project.plannedChapters, 300);
  } finally { await env.closeAll(); }
});

test('v0.4.2 plannedChapters：旧数据 plannedChapters=1 可读取，更新其它字段不报错并保留旧值；一旦提交必须 ≥2', async () => {
  const env = await setup();
  const { api, dataDir } = env;
  try {
    await seed(api);
    const r = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: 2, title: '旧数据作品' }) });
    assert.equal(r.status, 201);
    const pid = r.body.data.project.id;
    const file = path.join(dataDir, 'projects', pid, 'project.json');
    const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
    raw.plannedChapters = 1;
    await fsp.writeFile(file, JSON.stringify(raw, null, 2));
    // 读取正常
    let g = await api(`/api/v1/projects/${pid}`);
    assert.equal(g.status, 200); assert.equal(g.body.data.project.plannedChapters, 1);
    assert.equal((await api('/api/v1/projects')).status, 200);
    // 更新其它字段不因旧值报错，并保留旧值
    let u = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { title: '旧数据作品（改）', chapterLength: 900 } });
    assert.equal(u.status, 200, JSON.stringify(u.body));
    assert.equal(u.body.data.project.title, '旧数据作品（改）'); assert.equal(u.body.data.project.chapterLength, 900);
    assert.equal(u.body.data.project.plannedChapters, 1);
    // 一旦提交 plannedChapters 必须是 ≥2 的整数
    u = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { plannedChapters: 1 } });
    assert.equal(u.status, 400);
    u = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { plannedChapters: 2 } });
    assert.equal(u.status, 200); assert.equal(u.body.data.project.plannedChapters, 2);
  } finally { await env.closeAll(); }
});

test('v0.4.2 sanitizeOutline：默认接受 >100 章 / >20 卷（120 章/25 卷），显式上限仍可按需截断', () => {
  const raw = makeRawOutline(25, 120);
  const { outline } = sanitizeOutline(raw, { chapterLength: 900 });
  assert.equal(outline.volumes.length, 25);
  assert.equal(outline.chapterCount, 120);
  assert.equal(outline.volumes.reduce((n, v) => n + v.chapters.length, 0), 120);
  assert.equal(outline.volumes[24].chapters.at(-1).title, '测试章节'); // sanitizeOutline 去除「第 N 章」前缀
  const capped = sanitizeOutline(raw, { chapterLength: 900, maxChapters: 50, maxVolumes: 10 });
  assert.ok(capped.outline.volumes.length <= 10);
  assert.equal(capped.outline.chapterCount, 50);
  const cappedVol = sanitizeOutline(raw, { chapterLength: 900, maxVolumes: 3 });
  assert.equal(cappedVol.outline.volumes.length, 3);
  assert.ok(cappedVol.outline.chapterCount > 0 && cappedVol.outline.chapterCount < 120);
});

test('v0.4.2 PUT outline：计划 250 章的作品可保存并回读 25 卷/120 章；超过动态上限（>100 且 >计划章数）才拒绝', async () => {
  const env = await setup();
  const { api } = env;
  try {
    await seed(api);
    const p = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: 250, title: '大纲上限作品' }) });
    assert.equal(p.status, 201);
    const pid = p.body.data.project.id;
    const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
    assert.equal(g.status, 202, JSON.stringify(g.body));
    const task = await waitForTask(api, g.body.data.taskId);
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    // 生成后（mock 仅 3 章）手工 PUT 25 卷/120 章
    const vols = [];
    let n = 0;
    for (let v = 0; v < 25; v += 1) {
      const cnt = v < 20 ? 5 : 4; // 20*5 + 5*4 = 120
      const chapters = [];
      for (let i = 0; i < cnt; i += 1) { n += 1; chapters.push({ title: `第${n}章 新大纲章节`, goal: '目标', keyEvent: '事件', endHook: '钩子', targetWords: 1000 }); }
      vols.push({ title: `第${v + 1}卷`, chapters });
    }
    assert.equal(n, 120);
    let r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: vols } });
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    let outline = r.body.data.outline;
    assert.equal(outline.volumes.length, 25);
    assert.equal(outline.chapterCount, 120);
    assert.equal(outline.volumes[24].chapters.length, 4);
    r = await api(`/api/v1/projects/${pid}/outline`);
    assert.equal(r.status, 200);
    outline = r.body.data.outline;
    assert.equal(outline.volumes.length, 25);
    assert.equal(outline.volumes.reduce((x, v) => x + v.chapters.length, 0), 120);
    assert.equal(outline.volumes[0].chapters[0].title, '第1章 新大纲章节');
    const chs = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(chs.status, 200); assert.equal(chs.body.data.total, 120);
    // 26 卷超过动态上限 250? maxVolumes = max(20,250)=250 → 26 卷仍允许；改为 260 卷拒绝
    const tooMany = Array.from({ length: 260 }, (_, i) => ({ title: `卷${i + 1}`, chapters: [{ title: `章${i + 1}` }] }));
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: tooMany } });
    assert.equal(r.status, 400); assert.match(r.body.error.message, /最多 250 卷/);
    // 默认 12 章作品：120 章超过 max(100,12)=100 → 拒绝 100 上限；101 也拒绝
    const p2 = await api('/api/v1/projects', { method: 'POST', body: projectBody({ plannedChapters: 12, title: '默认上限作品' }) });
    const pid2 = p2.body.data.project.id;
    const g2 = await api(`/api/v1/projects/${pid2}/outline/generate`, { method: 'POST', body: {} });
    await waitForTask(api, g2.body.data.taskId);
    const small = Array.from({ length: 101 }, (_, i) => ({ title: `卷${i + 1}`, chapters: [{ title: `章${i + 1}` }] }));
    r = await api(`/api/v1/projects/${pid2}/outline`, { method: 'PUT', body: { volumes: small } });
    assert.equal(r.status, 400); assert.match(r.body.error.message, /最多 100 卷/);
  } finally { await env.closeAll(); }
});
