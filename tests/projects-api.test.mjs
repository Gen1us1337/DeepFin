import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';

import {
  startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask, waitUntil, readSse, sleep,
  SAMPLE_TXT, silentLogger,
} from './helpers.mjs';
import { sanitizeAutoWriteOptions } from '../src/creation/autoWriteService.js';

const PNG_1X1_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
const PNG_1X1 = Buffer.from(PNG_1X1_B64, 'base64');
const GIF_BYTES = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function multipartBody(boundary, filename, contentType, data) {
  return Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`),
    data,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
}

/** 启动 mock 上游 + 测试 app（可选自定义 env）。 */
async function setup(preset = {}, envExtra = {}) {
  const creative = createCreativeMockHandler({ state: { ...preset } });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock), ...envExtra } });
  return { ...ctx, mock, state: creative.state, creative, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

async function seedDemo(api) {
  const r = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.bookId;
}

function baseProject(overrides = {}) {
  return {
    title: '雾港来信', inspiration: '雾港邮局的女职员等一封迟到三年的信', genre: '悬疑', tags: ['港口', '旧物'],
    writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 800, ...overrides,
  };
}

async function newProject(api, overrides = {}) {
  return api('/api/v1/projects', { method: 'POST', body: baseProject(overrides) });
}

async function makeProject(api, overrides = {}) {
  await seedDemo(api);
  const r = await newProject(api, overrides);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.project;
}

async function makeOutline(api, pid, { confirm = true, instructions, expectStatus = 'completed' } = {}) {
  const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: instructions ? { instructions } : {} });
  assert.equal(g.status, 202, JSON.stringify(g.body));
  const task = await waitForTask(api, g.body.data.taskId);
  assert.equal(task.status, expectStatus, JSON.stringify(task.error));
  if (expectStatus !== 'completed') return { task };
  const o = await api(`/api/v1/projects/${pid}/outline`);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  let outline = o.body.data.outline;
  if (confirm) {
    const c = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    outline = c.body.data.outline;
  }
  return { task, outline, cids: outline.volumes.flatMap((v) => v.chapters.map((c) => c.id)) };
}

async function prepare(env, overrides = {}) {
  const project = await makeProject(env.api, overrides);
  const o = await makeOutline(env.api, project.id);
  return { project, pid: project.id, ...o };
}

// ---------------------------------------------------------------------------
// A. 作品 CRUD / 校验 / 导出 / 任务过滤 / SSE 频道
// ---------------------------------------------------------------------------

test('项目 API：校验、CRUD、摘要/详情、导出 TXT/MD、任务过滤与 project 频道', async () => {
  const env = await setup();
  const { api } = env;
  try {
    const bookId = await seedDemo(api);
    // 校验路径
    let r = await api('/api/v1/projects', { method: 'POST', body: { inspiration: 'x', profileIds: ['global'] } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR'); assert.equal(r.body.error.details.field, 'title');
    r = await newProject(api, { inspiration: '  ' });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'inspiration');
    r = await newProject(api, { profileIds: [] });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'profileIds');
    r = await newProject(api, { profileIds: ['b_missing'] });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'profileIds');
    r = await newProject(api, { writingMode: 'fanfic' });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR'); assert.equal(r.body.error.details.field, 'fanficSourceBookId');
    r = await newProject(api, { writingMode: 'fanfic', fanficSourceBookId: 'b_missing' });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'fanficSourceBookId');
    r = await newProject(api, { writingMode: 'bad' });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'writingMode');
    r = await newProject(api, { pacing: 'bad' });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'pacing');
    r = await newProject(api, { chapterLength: 100 });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'chapterLength');
    r = await newProject(api, { plannedChapters: 0 });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'plannedChapters');
    r = await newProject(api, { unknownField: 1 });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'unknownField');
    r = await newProject(api, { profileWeights: { global: 9 } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'profileWeights');
    r = await newProject(api, { tags: Array.from({ length: 11 }, (_, i) => `t${i}`) });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'tags');

    // 新建（原创 + 全局示例口味 + 权重）
    r = await newProject(api, { profileWeights: { global: 1.5 } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const project = r.body.data.project;
    assert.ok(project.id.startsWith('p_'));
    assert.equal(project.status, 'planning');
    assert.equal(project.fanficSourceBookId, null);
    assert.deepEqual(project.profileIds, ['global']);
    assert.deepEqual(project.profileWeights, { global: 1.5 });
    assert.equal(project.chapterLength, 800);
    const pid = project.id;

    // 同人模式：demo 示例书可作为来源书
    r = await newProject(api, { title: '同人之作', writingMode: 'fanfic', fanficSourceBookId: bookId });
    assert.equal(r.status, 201);
    assert.equal(r.body.data.project.fanficSourceBookId, bookId);
    const pid2 = r.body.data.project.id;
    // 原创模式忽略 fanficSourceBookId
    r = await newProject(api, { title: '原创之二', fanficSourceBookId: bookId });
    assert.equal(r.status, 201);
    assert.equal(r.body.data.project.fanficSourceBookId, null);
    const pid3 = r.body.data.project.id;

    // 列表 / 搜索 / 状态过滤
    r = await api('/api/v1/projects');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.total, 3);
    assert.equal(r.body.data.items.length, 3);
    const item = r.body.data.items.find((x) => x.id === pid);
    assert.equal(item.writtenChapters, 0); assert.equal(item.progressPercent, 0); assert.equal(item.hasOutline, false); assert.equal(item.writingMode, 'original');
    r = await api('/api/v1/projects?q=' + encodeURIComponent('同人'));
    assert.equal(r.body.data.total, 1); assert.equal(r.body.data.items[0].id, pid2);
    r = await api('/api/v1/projects?status=planning&limit=1&offset=1');
    assert.equal(r.body.data.items.length, 1); assert.equal(r.body.data.total, 3);

    // 详情 / 更新
    r = await api(`/api/v1/projects/${pid}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.project.title, '雾港来信');
    assert.deepEqual(r.body.data.stats, { totalChapters: 0, writtenChapters: 0, doneChapters: 0, wordCount: 0, progressPercent: 0 });
    assert.equal(r.body.data.outline.exists, false);
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { title: '雾港来信·改', pacing: 'auto', tags: ['港口', '悬疑'], status: 'paused' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.project.title, '雾港来信·改'); assert.equal(r.body.data.project.pacing, 'auto'); assert.equal(r.body.data.project.status, 'paused');
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { unknown: 1 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { status: 'bad' } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/projects/p_missing', { method: 'PATCH', body: { title: 'x' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'PROJECT_NOT_FOUND');

    // 导出（尚无正文时只有书名；格式校验）
    r = await api(`/api/v1/projects/${pid}/export?format=md`);
    assert.equal(r.status, 200);
    assert.ok(r.res.headers.get('content-type').includes('text/markdown'));
    assert.match(r.res.headers.get('content-disposition'), /attachment; filename="project-p_[^"]+\.md"; filename\*=UTF-8''/);
    assert.ok(r.text.includes('# 《雾港来信·改》'));
    assert.equal(r.res.headers.get('x-export-chapters'), '0');
    r = await api(`/api/v1/projects/${pid}/export?format=txt`);
    assert.ok(r.text.startsWith('《雾港来信·改》'));
    r = await api(`/api/v1/projects/${pid}/export?format=pdf`);
    assert.equal(r.status, 400);
    r = await api('/api/v1/projects/p_missing/export?format=txt');
    assert.equal(r.status, 404);

    // 摘要
    r = await api(`/api/v1/projects/${pid}/summary`);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.summary.projectId, pid);
    assert.deepEqual(r.body.data.summary.chapterSummaries, []);

    // 生成大纲后：任务可按 projectId 过滤；大纲任务 completed；project 频道可订阅
    const o = await makeOutline(api, pid, { confirm: false });
    assert.equal(o.cids.length, 3);
    r = await api(`/api/v1/tasks?projectId=${pid}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.total, 1);
    assert.equal(r.body.data.items[0].type, 'outline_generate');
    assert.equal(r.body.data.items[0].status, 'completed');
    const sse = await readSse(`${env.base}/api/v1/events?channel=project:${pid}`, { until: (evs) => evs.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(sse.status, 200);
    assert.ok(sse.events.some((e) => e.event === 'ready'));
    const badChannel = await api('/api/v1/events?channel=project:bad%3Aid');
    assert.equal(badChannel.status, 400);

    // 删除
    r = await api(`/api/v1/projects/${pid3}`, { method: 'DELETE' });
    assert.equal(r.status, 200); assert.equal(r.body.data.deleted, true);
    r = await api(`/api/v1/projects/${pid3}`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'PROJECT_NOT_FOUND');
    r = await api(`/api/v1/projects/${pid3}`, { method: 'DELETE' });
    assert.equal(r.status, 404);
    r = await api('/api/v1/projects');
    assert.equal(r.body.data.total, 2);
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// B. 大纲 / 章节生成 / 版本 / 恢复 / 手动保存
// ---------------------------------------------------------------------------

test('大纲与章节：生成→未确认拦截→编辑→确认→生成→手动保存→版本/恢复→导出', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await makeProject(api);
    const pid = project.id;
    // 无大纲时读取/生成章节
    let r = await api(`/api/v1/projects/${pid}/outline`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'OUTLINE_NOT_FOUND');
    r = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'OUTLINE_NOT_FOUND');
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.status, 200); assert.equal(r.body.data.total, 0);

    // 生成大纲
    r = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: { instructions: '突出旧钟与船票', unknown: 1 } });
    assert.equal(r.status, 400);
    const o = await makeOutline(api, pid, { confirm: false, instructions: '突出旧钟与船票' });
    assert.equal(state.outlineCalls, 1);
    assert.equal(o.task.result.chapterCount, 3);
    assert.equal(o.task.result.requiresConfirm, true);
    let outline = o.outline;
    assert.equal(outline.projectId, pid);
    assert.equal(outline.confirmedAt, null);
    assert.equal(outline.chapterCount, 3);
    assert.equal(outline.volumes.length, 1);
    assert.equal(outline.volumes[0].title, '第一卷 雾港');
    assert.equal(outline.volumes[0].chapters.length, 3);
    assert.ok(outline.storyCore.logline.includes('旧钟'));
    assert.equal(outline.characters.length, 2);
    assert.equal(outline.foreshadowing.length, 3);
    assert.deepEqual(outline.volumes[0].chapters.map((c) => c.title), ['雾起旧钟', '半枚船票', '灯下回信']);
    assert.ok(outline.volumes[0].chapters.every((c) => c.status === 'pending' && c.hasContent === false && c.wordCount === 0));
    assert.ok(outline.volumes[0].chapters.every((c) => c.index >= 0 && c.index < 3 && c.id.startsWith('c_')));
    // 04 提示词注入：想法、口味档案、模式、用户补充、原书材料（原创为风格参照）
    const outlinePrompt = env.mock.requests.find((x) => x.path === '/v1/chat/completions' && (x.body?.messages?.[0]?.content || '').includes('你是一位小说策划'));
    const opUser = outlinePrompt.body.messages[1].content;
    assert.ok(opUser.includes('雾港邮局的女职员等一封迟到三年的信'));
    assert.ok(opUser.includes('突出旧钟与船票'));
    assert.ok(opUser.includes('全局「我的口味」') && opUser.includes('示例'));
    assert.ok(opUser.includes('原创参照'));
    assert.ok(opUser.includes('预计 3 章 / 每章 800 字'));
    assert.ok(opUser.includes('风格参照'));

    // 章节与圣经已初始化
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.body.data.total, 3);
    assert.ok(r.body.data.items.every((c) => c.content === undefined && c.hasContent === false));
    r = await api(`/api/v1/projects/${pid}/story-bible`);
    assert.equal(r.body.data.storyBible.characters.length, 2);
    assert.equal(r.body.data.storyBible.history[0].source, 'outline_generate');
    assert.ok(r.body.data.storyBible.characters[0].appearIn.includes('第 1 章'));
    r = await api(`/api/v1/projects/${pid}`);
    assert.equal(r.body.data.project.status, 'writing');
    assert.equal(r.body.data.outline.exists, true); assert.equal(r.body.data.outline.confirmed, false);

    const cids = o.cids;
    // 人机协作：未确认不能写章
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'OUTLINE_NOT_CONFIRMED');
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '根据大纲写下一章' } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'OUTLINE_NOT_CONFIRMED');
    assert.equal(state.chapterCalls, 0);

    // 编辑大纲：改标题、删一章、加一章、保留 id
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: [{ title: '第一卷 雾港新卷', chapters: [{ id: cids[0], title: '雾起（改）', goal: '新目标', keyEvent: '新事件', endHook: '新钩子', targetWords: 900 }, { id: cids[1], title: '半枚船票' }, { title: '新增章' }] }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    outline = r.body.data.outline;
    assert.equal(outline.confirmedAt, null);
    assert.equal(outline.volumes[0].title, '第一卷 雾港新卷');
    assert.equal(outline.volumes[0].chapters.length, 3);
    const newCids = outline.volumes[0].chapters.map((c) => c.id);
    assert.equal(newCids[0], cids[0]); assert.equal(newCids[1], cids[1]); assert.notEqual(newCids[2], cids[2]);
    assert.equal(outline.volumes[0].chapters[0].title, '雾起（改）');
    assert.equal(outline.volumes[0].chapters[0].targetWords, 900);
    assert.deepEqual(outline.volumes[0].chapters.map((c) => c.index), [0, 1, 2]);
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.body.data.total, 3);
    assert.equal(r.body.data.items[0].title, '雾起（改）');
    assert.equal(r.body.data.items[2].title, '新增章');
    // 非法编辑
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: [] } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: [{ title: 'x', chapters: [] }] } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { volumes: [{ title: 'x', chapters: [{ id: newCids[0], title: 'a' }, { id: newCids[0], title: 'b' }] }] } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { characters: [] } });
    assert.equal(r.status, 400);

    // 确认
    r = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.ok(r.body.data.outline.confirmedAt);
    const confirmedAt = r.body.data.outline.confirmedAt;

    // 生成第 1 章
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/generate`, { method: 'POST', body: { instructions: '这一章要突出旧钟和半枚船票', unknown: 1 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/generate`, { method: 'POST', body: { instructions: '这一章要突出旧钟和半枚船票' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let gen = r.body.data;
    assert.equal(state.chapterCalls, 1);
    assert.equal(gen.action, 'generate');
    assert.ok(gen.chapter.content.includes('旧钟和半枚船票'));
    assert.ok(!gen.chapter.content.startsWith('## 第'));
    assert.equal(gen.chapter.status, 'draft');
    assert.equal(gen.chapter.currentVersionId, gen.version.versionId);
    assert.equal(gen.chapter.wordCount, gen.version.wordCount);
    assert.ok(gen.version.content.length > 100);
    assert.equal(gen.version.action, 'generate');
    assert.equal(gen.version.instructions, '这一章要突出旧钟和半枚船票');
    assert.ok(gen.version.wordCount >= 100);
    assert.ok(Array.isArray(gen.warnings));
    assert.ok(gen.meta && typeof gen.meta === 'object');
    const cp = state.lastChapterPrompts[0].user;
    assert.ok(cp.includes('这一章要突出旧钟和半枚船票'));
    assert.ok(cp.includes('雾起（改）') && cp.includes('新目标'));
    assert.ok(cp.includes('旧钟停摆后从未被修好'));
    assert.ok(cp.includes('全局「我的口味」'));
    assert.ok(cp.includes('第 1 章'));
    assert.ok(cp.includes('示例'));
    const v1 = gen.version.versionId;
    const content1 = gen.chapter.content;

    // 列表/详情
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.body.data.items[0].status, 'draft'); assert.equal(r.body.data.items[0].hasContent, true); assert.equal(r.body.data.items[0].consistencyOk, null);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`);
    assert.equal(r.body.data.chapter.content, content1);
    r = await api(`/api/v1/projects/${pid}/chapters/c_missing`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'CHAPTER_NOT_FOUND');

    // 手动保存（正文 + 标题 + 状态）
    const manualText = content1 + '\n\n（手动补写）她把船票夹进了账本。';
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { content: manualText, title: '雾起·手改', status: 'done' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.chapter.content, manualText);
    assert.equal(r.body.data.chapter.title, '雾起·手改');
    assert.equal(r.body.data.chapter.status, 'done');
    assert.equal(r.body.data.version.action, 'save');
    assert.equal(r.body.data.version.wordCount, manualText.replace(/\s+/g, '').length);
    const vSave = r.body.data.version.versionId;
    r = await api(`/api/v1/projects/${pid}/outline`);
    assert.equal(r.body.data.outline.volumes[0].chapters[0].title, '雾起·手改');
    assert.equal(r.body.data.outline.confirmedAt, confirmedAt);
    // 手动保存校验
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { unknown: 1 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { content: '   ' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { status: 'pending' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { status: 'bad' } });
    assert.equal(r.status, 400);
    // 无实际变化：不生成新版本
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}`, { method: 'PUT', body: { title: '雾起·手改' } });
    assert.equal(r.status, 200); assert.equal(r.body.data.version, null);

    // 版本列表/读取/恢复
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions`);
    assert.equal(r.status, 200);
    assert.equal(r.body.data.total, 2);
    assert.deepEqual(r.body.data.items.map((v) => v.action), ['generate', 'save']);
    assert.equal(r.body.data.items[1].isCurrent, true);
    assert.equal(r.body.data.items[0].isCurrent, false);
    assert.ok(r.body.data.items[0].preview.length > 0 && r.body.data.items[0].preview.length <= 80);
    assert.equal(r.body.data.currentVersionId, vSave);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions/${v1}`);
    assert.equal(r.status, 200); assert.equal(r.body.data.version.content, content1); assert.equal(r.body.data.version.isCurrent, false);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions/v_missing`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'VERSION_NOT_FOUND');
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions/${v1}/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.chapter.content, content1);
    assert.equal(r.body.data.chapter.status, 'draft');
    assert.equal(r.body.data.version.action, 'restore');
    assert.equal(r.body.data.version.restoredFrom, v1);
    assert.notEqual(r.body.data.version.versionId, v1);
    assert.notEqual(r.body.data.version.versionId, vSave);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions`);
    assert.equal(r.body.data.total, 3);
    assert.equal(r.body.data.currentVersionId, r.body.data.items[2].versionId);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/versions/v_missing/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 404);
    assert.equal(state.chapterCalls, 1);

    // 未写正文章节：编辑/检查报错
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[1]}/generate`, { method: 'POST', body: { action: 'polish' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[1]}/generate`, { method: 'POST', body: { action: 'bad' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[1]}/check`, { method: 'POST', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await api(`/api/v1/projects/${pid}/chapters/p_bad/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 404);

    // 重复生成整章也生成新版本
    r = await api(`/api/v1/projects/${pid}/chapters/${newCids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.action, 'generate');
    assert.equal(state.chapterCalls, 2);

    // 导出：含书名、卷/章标题、正文；仅导出已写章节
    r = await api(`/api/v1/projects/${pid}/export?format=md`);
    assert.equal(r.status, 200);
    assert.equal(r.res.headers.get('x-export-chapters'), '1');
    assert.ok(r.text.includes('# 《雾港来信》'));
    assert.ok(r.text.includes('## 第一卷 雾港新卷'));
    assert.ok(r.text.includes('### 第 1 章 雾起·手改'));
    assert.ok(r.text.includes('旧钟'));
    assert.ok(!r.text.includes('第 2 章 半枚船票'));
    r = await api(`/api/v1/projects/${pid}/export?format=txt`);
    assert.ok(r.text.includes('第一卷 雾港新卷'));
    assert.ok(r.text.includes('第 1 章 雾起·手改'));
    assert.equal(r.res.headers.get('x-export-chapters'), '1');

    // 项目摘要统计
    r = await api(`/api/v1/projects/${pid}`);
    assert.equal(r.body.data.stats.totalChapters, 3);
    assert.equal(r.body.data.stats.writtenChapters, 1);
    assert.equal(r.body.data.stats.progressPercent, 33);
    assert.equal(r.body.data.outline.confirmed, true);
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// C. 08 编辑 + 对话式创作
// ---------------------------------------------------------------------------

test('08 编辑与对话式创作：续写/重写/扩写/润色、快捷指令、纯回复不改正文、消息记录', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const { pid, cids } = await prepare(env);
    // 先生成第 1 章
    let r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const original = r.body.data.chapter.content;
    const originalVersion = r.body.data.version.versionId;

    // 续写（版本正文为整章合并后全文）
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: { action: 'continue', instructions: '续写一段她走进雾里的情节' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'continue');
    assert.equal(r.body.data.version.action, 'continue');
    assert.ok(r.body.data.chapter.content.startsWith(original));
    assert.ok(r.body.data.chapter.content.includes('【续写】') && r.body.data.chapter.content.includes('走进雾里'));
    assert.ok(r.body.data.chapter.wordCount > original.replace(/\s+/g, '').length);
    assert.ok(state.editOps.includes('续写'));
    assert.ok(state.lastEditPrompts.at(-1).user.includes('续写'));
    // 扩写
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: { action: 'expand', instructions: '扩写到 1200 字' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'expand');
    assert.ok(r.body.data.chapter.wordCount >= 1200, `wordCount=${r.body.data.chapter.wordCount}`);
    assert.ok(state.editOps.includes('扩写'));
    // 重写
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: { action: 'rewrite', instructions: '改成第一人称' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'rewrite');
    assert.ok(r.body.data.chapter.content.startsWith('【重写】'));
    assert.ok(r.body.data.chapter.content.includes('第一人称'));
    assert.ok(state.editOps.includes('重写'));
    // 润色
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: { action: 'polish', instructions: '润色一下，去掉解释' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'polish');
    assert.equal(r.body.data.version.action, 'polish');
    assert.ok(state.editOps.includes('润色'));
    assert.ok(Array.isArray(r.body.data.warnings));
    // 版本数：generate + continue + expand + rewrite + polish = 5
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/versions`);
    assert.deepEqual(r.body.data.items.map((v) => v.action), ['generate', 'continue', 'expand', 'rewrite', 'polish']);
    assert.equal(state.chapterCalls, 1);

    // 把第 1 章标记 done，后续对话默认选第 2 章
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`, { method: 'PUT', body: { status: 'done' } });
    assert.equal(r.status, 200);

    // 对话：“根据大纲写下一章” (auto → write_chapter，默认选第一个无正文章节)
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '根据大纲写下一章' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let chat = r.body.data;
    assert.equal(chat.requestedAction, 'auto');
    assert.equal(chat.action, 'generate');
    assert.equal(chat.chapterId, cids[1]);
    assert.equal(chat.draft.chapterId, cids[1]);
    assert.equal(chat.draft.chapterIndex, 1);
    assert.equal(chat.draft.chapterTitle, '半枚船票');
    assert.equal(chat.draft.action, 'generate');
    assert.equal(chat.draft.wordCount, chat.draft.content.replace(/\s+/g, '').length);
    assert.ok(chat.reply.includes('第 2 章') && chat.reply.includes('半枚船票'));
    assert.equal(chat.chapter.status, 'draft');
    assert.equal(chat.persona.applied, false);
    assert.equal(chat.messages.user.role, 'user'); assert.equal(chat.messages.assistant.role, 'assistant');
    assert.equal(chat.messages.assistant.hasDraft, true); assert.equal(chat.messages.assistant.versionId, chat.draft.versionId);
    assert.equal(state.chatReplyCalls, 0);
    let contentCh2 = chat.draft.content;
    let versionCh2 = chat.draft.versionId;

    // 续写（显式 chapterId）
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '续写一段', chapterId: cids[1] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    chat = r.body.data;
    assert.equal(chat.action, 'continue'); assert.equal(chat.draft.chapterId, cids[1]);
    assert.ok(chat.draft.content.startsWith(contentCh2));
    contentCh2 = chat.draft.content; versionCh2 = chat.draft.versionId;
    // 润色
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '润色一下', chapterId: cids[1] } });
    chat = r.body.data;
    assert.equal(chat.action, 'polish'); assert.ok(chat.reply.includes('润色'));
    contentCh2 = chat.draft.content; versionCh2 = chat.draft.versionId;
    // 自定义要求：“让周叙白更克制” → 重写
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '让周叙白更克制', chapterId: cids[1] } });
    chat = r.body.data;
    assert.equal(chat.action, 'rewrite'); assert.equal(chat.draft.action, 'rewrite');
    assert.ok(chat.draft.content.includes('周叙白更克制'));
    contentCh2 = chat.draft.content; versionCh2 = chat.draft.versionId;
    // “加一个雨夜反转”
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '加一个雨夜反转', chapterId: cids[1] } });
    chat = r.body.data;
    assert.equal(chat.action, 'rewrite'); assert.ok(chat.draft.content.includes('雨夜反转'));
    // “扩写到 800 字”
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '扩写到 800 字', chapterId: cids[1] } });
    chat = r.body.data;
    assert.equal(chat.action, 'expand'); assert.ok(chat.draft.wordCount >= 800);
    contentCh2 = chat.draft.content; versionCh2 = chat.draft.versionId;
    // “改成第一人称”
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '改成第一人称', chapterId: cids[1] } });
    chat = r.body.data;
    assert.equal(chat.action, 'rewrite'); assert.ok(chat.draft.content.includes('第一人称'));
    contentCh2 = chat.draft.content; versionCh2 = chat.draft.versionId;

    // 纯问句 → 只回复，不改正文/不生成版本
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '这一章的氛围怎么样？', chapterId: cids[1] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    chat = r.body.data;
    assert.equal(chat.action, 'reply'); assert.equal(chat.draft, null);
    assert.equal(chat.messages.assistant.hasDraft, false);
    assert.ok(chat.reply.length > 0);
    assert.equal(chat.chapter.currentVersionId, versionCh2);
    assert.equal(state.chatReplyCalls, 1);
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[1]}`);
    assert.equal(r.body.data.chapter.content, contentCh2);
    assert.equal(r.body.data.chapter.currentVersionId, versionCh2);
    assert.equal(r.body.data.chapter.wordCount, contentCh2.replace(/\s+/g, '').length);
    // 问候 → 回复
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '你好', chapterId: cids[1] } });
    assert.equal(r.body.data.action, 'reply'); assert.equal(r.body.data.draft, null);
    assert.equal(state.chatReplyCalls, 2);

    // action='custom'：按自定义要求修改（有正文 → rewrite）
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '在结尾补一个旧钟再次停摆的细节', action: 'custom', chapterId: cids[1] } });
    assert.equal(r.body.data.action, 'rewrite');
    assert.ok(r.body.data.draft.content.includes('旧钟再次停摆'));
    assert.equal(r.body.data.requestedAction, 'custom');

    // continue 遇空章节 → 按整章生成（action 返回 generate）
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '续写一段', action: 'continue', chapterId: cids[2] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'generate');
    assert.equal(r.body.data.draft.action, 'generate');
    assert.equal(r.body.data.chapterId, cids[2]);

    // 错误路径
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: 'x', action: 'bad' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: 'x', chapterId: 'c_missing' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'CHAPTER_NOT_FOUND');
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '这个设定怎么样？', chapterId: 'c_missing' } });
    assert.equal(r.status, 404);
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '重写一下', action: 'rewrite', chapterId: cids[2] } });
    assert.equal(r.status, 200); // cids[2] 已被上一步写好；改用新项目验证空章报错见下
    // 新建只有 1 章、未写正文的项目验证 rewrite 空章报错
    const p2 = await newProject(api, { title: '空章项目', plannedChapters: 2 });
    const pid2 = p2.body.data.project.id;
    const o2 = await makeOutline(api, pid2);
    r = await api(`/api/v1/projects/${pid2}/chat`, { method: 'POST', body: { message: '重写一下', action: 'rewrite', chapterId: o2.cids[0] } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');

    // 消息记录（每次成功对话追加 user + assistant）
    r = await api(`/api/v1/projects/${pid}/messages?limit=500`);
    assert.equal(r.status, 200);
    const msgs = r.body.data.items;
    assert.ok(r.body.data.total >= 20);
    assert.equal(r.body.data.total % 2, 0);
    for (let i = 0; i < msgs.length; i += 2) {
      assert.equal(msgs[i].role, 'user'); assert.equal(msgs[i + 1].role, 'assistant');
      assert.ok(msgs[i].id && msgs[i + 1].id && msgs[i].createdAt);
    }
    const firstReply = msgs.find((m) => m.role === 'assistant' && m.action === 'reply');
    assert.ok(firstReply && firstReply.hasDraft === false);
    const firstDraft = msgs.find((m) => m.role === 'assistant' && m.hasDraft === true);
    assert.ok(firstDraft.versionId && firstDraft.chapterId);
    r = await api(`/api/v1/projects/${pid}/messages?limit=2&offset=0`);
    assert.equal(r.body.data.items.length, 2);
    assert.equal(r.body.data.offset, 0); assert.equal(r.body.data.limit, 2);
    r = await api(`/api/v1/projects/${pid}/messages?limit=999`);
    assert.equal(r.status, 400);

    // 默认快捷指令“根据大纲写下一章”：所有章节已有内容且无未完成章时回到最后一章
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '根据大纲写下一章' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'generate');
    assert.ok(cids.includes(r.body.data.chapterId));
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// D. 一致性自检 / 故事圣经 / 人物图鉴 / 生图与上传
// ---------------------------------------------------------------------------

test('自检/圣经/人物/生图/上传与媒体安全', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const { pid, cids } = await prepare(env);
    let r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: {} });
    const chapter1 = r.body.data.chapter;
    const content1 = chapter1.content;

    // 一致性：ok
    state.consistencyMode = 'ok';
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/check`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let check = r.body.data;
    assert.equal(check.ok, true); assert.deepEqual(check.issues, []); assert.deepEqual(check.counts, { blocking: 0, needsFix: 0, suggest: 0 });
    assert.equal(check.chapterId, cids[0]); assert.equal(check.versionId, chapter1.currentVersionId); assert.ok(check.checkedAt); assert.equal(check.model, 'deepseek-flash');
    // 仅建议 → 仍 ok:true
    state.consistencyMode = 'suggest';
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/check`, { method: 'POST', body: {} });
    check = r.body.data;
    assert.equal(check.ok, true); assert.equal(check.counts.suggest, 1); assert.equal(check.issues[0].severity, '建议'); assert.equal(check.issues[0].type, 'E'); assert.equal(check.issues[0].typeLabel, '风格质量');
    // 需改 → ok:false
    state.consistencyMode = 'needs';
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/check`, { method: 'POST', body: {} });
    check = r.body.data;
    assert.equal(check.ok, false); assert.equal(check.counts.needsFix, 1); assert.equal(check.issues[0].type, 'B'); assert.equal(check.issues[0].quoteVerified, true);
    // 阻断 → ok:false；正文不变；结果保存到章节；versionId 仍指向同一版本
    state.consistencyMode = 'blocking';
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/check`, { method: 'POST', body: {} });
    check = r.body.data;
    assert.equal(check.ok, false); assert.equal(check.counts.blocking, 1); assert.equal(check.issues[0].type, 'A'); assert.equal(check.issues[0].typeLabel, '设定一致性');
    assert.ok(check.issues[0].suggestion.length > 0 && check.issues[0].quoteVerified === true);
    assert.equal(state.consistencyCalls, 4);
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`);
    assert.equal(r.body.data.chapter.content, content1);
    assert.equal(r.body.data.chapter.consistency.ok, false);
    assert.equal(r.body.data.chapter.consistency.issues[0].severity, '阻断');
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.body.data.items[0].consistencyOk, false);

    // 故事圣经：读取 / 自动更新 / 摘要
    r = await api(`/api/v1/projects/${pid}/story-bible`);
    assert.equal(r.status, 200);
    let bible = r.body.data.storyBible;
    assert.equal(bible.characters.length, 2);
    assert.equal(bible.foreshadowing.length, 3);
    assert.equal(bible.timeline.length, 0);
    r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let upd = r.body.data;
    assert.equal(state.bibleUpdateCalls, 1);
    assert.equal(upd.chapterId, cids[0]); assert.equal(upd.chapterNumber, 1);
    assert.ok(upd.chapterSummary.includes('林晚'));
    assert.ok(upd.endingState.length > 0);
    assert.ok(Array.isArray(upd.changes) && upd.changes.length >= 1);
    bible = upd.storyBible;
    assert.ok(bible.characters.find((c) => c.name === '林晚').currentState.includes('第 1 章后'));
    assert.ok(bible.characters.find((c) => c.name === '林晚').appearIn.includes('第 1 章'));
    assert.ok(bible.characters.find((c) => c.name === '林晚').relations.some((x) => x.with === '周叙白'));
    assert.equal(bible.timeline.length, 1); assert.equal(bible.timeline[0].chapter, 1);
    const fs1 = bible.foreshadowing.find((f) => f.content.includes('旧钟指针'));
    assert.equal(fs1.status, 'planted'); assert.equal(fs1.revealChapter, '第 2 章');
    assert.ok(bible.world.entries.some((e) => e.title === '雾港邮局'));
    assert.equal(bible.history.at(-1).source, 'manual_update');
    assert.equal(upd.summary.chapterSummaries.length, 1);
    assert.equal(upd.summary.chapterSummaries[0].chapterId, cids[0]);
    assert.ok(upd.summary.bookSummary.includes('第 1 章'));
    r = await api(`/api/v1/projects/${pid}/summary`);
    assert.equal(r.body.data.summary.chapterSummaries.length, 1);
    // 再更新一次：LLM 再次调用；时间线去重
    r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: { chapterId: cids[0] } });
    assert.equal(r.status, 200); assert.equal(state.bibleUpdateCalls, 2);
    assert.equal(r.body.data.storyBible.timeline.length, 1);
    assert.equal(r.body.data.summary.chapterSummaries.length, 1);
    // 空章节更新报错
    r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: { chapterId: cids[1] } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: { unknown: 1 } });
    assert.equal(r.status, 400);

    // 人物提取
    r = await api(`/api/v1/projects/${pid}/characters`);
    assert.equal(r.status, 200); assert.equal(r.body.data.characters.length, 2);
    assert.equal(r.body.data.characters[0].hasImage, false); assert.equal(r.body.data.characters[0].imageUrl, null);
    r = await api(`/api/v1/projects/${pid}/characters/extract`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(state.characterExtractCalls, 1);
    assert.deepEqual(r.body.data.added, ['沈青']);
    assert.ok(r.body.data.updated.includes('林晚') && r.body.data.updated.includes('周叙白'));
    assert.equal(r.body.data.characters.length, 3);
    assert.equal(r.body.data.suggestions.length, 1);
    assert.equal(r.body.data.model, 'deepseek-flash');
    r = await api(`/api/v1/projects/${pid}/characters/extract`, { method: 'POST', body: { unexpected: true } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/characters`);
    const cards = r.body.data.characters;
    assert.equal(cards.length, 3);
    const lin = cards.find((c) => c.name === '林晚');
    const shen = cards.find((c) => c.name === '沈青');
    assert.equal(shen.role, '对手'); assert.ok(shen.traits.includes('精明')); assert.equal(shen.short.length > 0, true);
    assert.ok(lin.appearIn.includes('第 1 章'));
    r = await api(`/api/v1/projects/${pid}/characters/${lin.id}`);
    assert.equal(r.status, 200);
    assert.ok(r.body.data.appearances.length >= 1);
    assert.equal(r.body.data.appearances[0].chapterId, cids[0]);
    assert.ok(r.body.data.appearances[0].excerpt.includes('林晚'));
    assert.deepEqual(r.body.data.character.imageHistory, []);
    r = await api(`/api/v1/projects/${pid}/characters/ch_missing`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'CHARACTER_NOT_FOUND');

    // 故事圣经手动 PUT：改核心、新增/更新人物、世界/时间线/伏笔
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: { storyCore: { hook: '手动改写的钩子' }, world: { rules: ['旧钟停摆后从未被修好', '退信必须按邮戳归档', '灯塔每晚亮一次'] }, timeline: [{ time: '傍晚', event: '林晚重新拨钟' }], foreshadowing: [{ content: '旧钟指针', setupChapter: '第 1 章', revealChapter: '第 2 章', status: 'planted' }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    bible = r.body.data.storyBible;
    assert.equal(bible.storyCore.hook, '手动改写的钩子');
    assert.equal(bible.world.rules.length, 3);
    assert.equal(bible.timeline.length, 1);
    assert.equal(bible.timeline[0].id.startsWith('tl_'), true);
    assert.equal(bible.foreshadowing.length, 1);
    assert.equal(bible.history.at(-1).source, 'manual');
    // 更新现有人物（保留 id/图片/历史）并新增
    const existing = bible.characters.find((c) => c.name === '林晚');
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: { characters: [{ ...existing, currentState: '她决定主动回信' }, { name: '新角色甲', role: '其他', identity: '渡口船夫', traits: ['寡言'] }] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    bible = r.body.data.storyBible;
    assert.equal(bible.characters.length, 2);
    assert.equal(bible.characters.find((c) => c.id === existing.id).currentState, '她决定主动回信');
    assert.ok(bible.characters.find((c) => c.name === '新角色甲').id.startsWith('ch_'));
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: { unknown: 1 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: { characters: [{ role: '主角' }] } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: {} });
    assert.equal(r.status, 400);
    // 重新提取，确保有沈青可用
    r = await api(`/api/v1/projects/${pid}/characters/extract`, { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    const linCard = r.body.data.characters.find((c) => c.name === '林晚');

    // 生图：未配置 → IMAGE_MODEL_NOT_CONFIGURED
    r = await api('/api/v1/settings', { method: 'PUT', body: { imageModel: { apiKey: '' } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_MODEL_NOT_CONFIGURED'); assert.equal(r.body.error.details.setting, 'imageModel.apiKey');
    assert.equal(state.imageCalls, 0);
    // 恢复 image key（mock env 里的值；从测试 env 取 —— 测试用假 key）
    r = await api('/api/v1/settings', { method: 'PUT', body: { imageModel: { apiKey: 'test-image-key-123456' } } });
    assert.equal(r.status, 200);

    // 生图：默认 1024x1536 被拒 → 自动换 1024x1024 成功
    state.imageRejectSizes = ['1024x1536'];
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/generate`, { method: 'POST', body: { prompt: '站在邮局柜台后，侧光', seed: 42 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.sizesTried, ['1024x1536', '1024x1024']);
    assert.equal(r.body.data.image.size, '1024x1024');
    assert.equal(r.body.data.image.source, 'generated');
    assert.equal(r.body.data.image.model, 'image-main');
    assert.equal(r.body.data.image.fallbackUsed, false);
    assert.ok(r.body.data.image.bytes > PNG_1X1.length, 'mock 生图返回可见 PNG（build/icon.png，256×256）');
    assert.equal(r.body.data.image.prompt.includes('站在邮局柜台后，侧光'), true);
    assert.ok(r.body.data.imageUrl.startsWith(`/api/v1/projects/${pid}/media/`));
    assert.equal(r.body.data.character.imageUrl, r.body.data.imageUrl);
    assert.equal(r.body.data.character.imageHistory.length, 1);
    assert.equal(r.body.data.character.imageHistory[0].url, r.body.data.imageUrl);
    // 每次尺寸尝试内部：主模型被 400 拒绝后适配器还会用备用模型试同一尺寸一次（共 3 次上游请求），再换下一个尺寸
    assert.equal(state.imageCalls, 3);
    assert.deepEqual(state.imageSizes.slice(-3), ['1024x1536', '1024x1536', '1024x1024']);
    // 提示词走本地组装（包含人物外貌）
    const imgReq = env.mock.requests.filter((x) => x.path === '/v1/images/generations').at(-1);
    assert.ok(imgReq.body.prompt.includes('林晚') && imgReq.body.prompt.includes('站在邮局柜台后，侧光'));
    assert.equal(imgReq.body.image_size, '1024x1024');
    assert.equal(imgReq.body.seed, 42);
    assert.equal(imgReq.body.batch_size, 1, 'v0.5.0：人物形象图每次只生成一张（batch_size=1）');
    assert.equal(imgReq.headers['x-enable-watermark'], '0');
    // 落盘在 data/projects/<id>/images/
    const fileName = decodeURIComponent(r.body.data.imageUrl.split('/').pop());
    const disk = path.join(env.dataDir, 'projects', pid, 'images', fileName);
    // mock 生图返回 build/icon.png（256×256 可见 PNG；1×1 透明图不便于 UI 自测），落盘内容应与之一致
    const mockGeneratedPng = await fsp.readFile(path.join(process.cwd(), 'build', 'icon.png'));
    assert.deepEqual(await fsp.readFile(disk), mockGeneratedPng);
    // 受控媒体访问 + 禁止穿越
    const media = await fetch(env.base + r.body.data.imageUrl);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await media.arrayBuffer()), mockGeneratedPng);
    let bad = await api(`/api/v1/projects/${pid}/media/..%2Fproject.json`);
    assert.equal(bad.status, 404);
    bad = await api(`/api/v1/projects/${pid}/media/project.json`);
    assert.equal(bad.status, 404);
    bad = await api(`/api/v1/projects/${pid}/media/nope.png`);
    assert.equal(bad.status, 404);
    bad = await api(`/api/v1/projects/p_missing/media/x.png`);
    assert.equal(bad.status, 404);

    // 上游 500 → 失败，不写入新图
    state.imageFail = true;
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/generate`, { method: 'POST', body: {} });
    assert.ok(r.status >= 500, `status=${r.status}`);
    assert.equal(r.body.ok, false);
    state.imageFail = false;
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/generate`, { method: 'POST', body: { size: 'bad' } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/characters/ch_missing/image/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 404);

    // 上传：multipart PNG 成功
    const boundary = '----deepfinTestBoundary12345';
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: multipartBody(boundary, 'portrait.png', 'image/png', PNG_1X1), raw: true, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.image.source, 'uploaded');
    assert.equal(r.body.data.image.originalFilename, 'portrait.png');
    assert.equal(r.body.data.image.mime, 'image/png');
    assert.equal(r.body.data.character.imageHistory.length, 2);
    assert.notEqual(r.body.data.imageUrl, r.body.data.character.imageHistory[0].url);
    const uploadedUrl = r.body.data.imageUrl;
    const media2 = await fetch(env.base + uploadedUrl);
    assert.equal(media2.status, 200);
    assert.deepEqual(Buffer.from(await media2.arrayBuffer()), PNG_1X1);
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}`);
    assert.equal(r.body.data.character.imageHistory.length, 2);
    assert.ok(r.body.data.character.imageHistory.every((x) => x.url && x.fileName));

    // 假 PNG（魔数不符）→ IMAGE_INVALID
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: multipartBody(boundary, 'fake.png', 'image/png', Buffer.from('this is not a png')), raw: true, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_INVALID');
    // GIF → IMAGE_INVALID（只允许 PNG/JPG/WEBP）
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: multipartBody(boundary, 'a.gif', 'image/gif', GIF_BYTES), raw: true, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_INVALID');
    // JSON → 415
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: { file: 'x' } });
    assert.equal(r.status, 415); assert.equal(r.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
    // 空文件 → 400
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: multipartBody(boundary, 'empty.png', 'image/png', Buffer.alloc(0)), raw: true, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_INVALID');
    // 过大 → 413（把上限降到 1024 字节；构造带 PNG 魔数的 1500 字节）
    r = await api('/api/v1/settings', { method: 'PUT', body: { security: { maxImageBytes: 1024 } } });
    assert.equal(r.status, 200);
    const bigPng = Buffer.concat([PNG_1X1.subarray(0, 8), Buffer.alloc(1500)]);
    r = await api(`/api/v1/projects/${pid}/characters/${linCard.id}/image/upload`, { method: 'POST', body: multipartBody(boundary, 'big.png', 'image/png', bigPng), raw: true, headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` } });
    assert.equal(r.status, 413); assert.equal(r.body.error.code, 'PAYLOAD_TOO_LARGE');
    r = await api('/api/v1/settings', { method: 'PUT', body: { security: { maxImageBytes: 8388608 } } });
    assert.equal(r.status, 200);
    // 详情中的图片历史与人物卡
    r = await api(`/api/v1/projects/${pid}/characters`);
    assert.equal(r.body.data.characters.find((c) => c.id === linCard.id).hasImage, true);
    assert.ok(r.body.data.characters.find((c) => c.id === linCard.id).imageUrl);
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// E. 人设 API + 口吻开关（chat / report / 删除回退）
// ---------------------------------------------------------------------------

const PERSONA_NAME = '毒舌书评人';

test('人设 CRUD 与口吻开关：chat 包装 reply 不改正文；report 只改说明文字；删除后设置回退', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    // 人设 CRUD
    let r = await api('/api/v1/personas');
    assert.equal(r.status, 200);
    assert.equal(r.body.data.personas.length, 1);
    assert.equal(r.body.data.personas[0].id, 'default');
    assert.equal(r.body.data.personas[0].builtin, true);
    r = await api('/api/v1/personas', { method: 'POST', body: { name: PERSONA_NAME, voiceDescription: '短句，先挑刺，再给一句认可，不客气。', exampleTone: '这段节奏拖了：删。' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const persona = r.body.data.persona;
    assert.ok(persona.id.startsWith('p_') && persona.builtin === false);
    r = await api('/api/v1/personas', { method: 'POST', body: { name: '', voiceDescription: 'x', exampleTone: 'y' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    r = await api('/api/v1/personas', { method: 'POST', body: { name: 'x', voiceDescription: 'x', exampleTone: 'y', extra: 1 } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/personas/default', { method: 'PUT', body: { name: '改默认' } });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'PERSONA_BUILTIN');
    r = await api('/api/v1/personas/default', { method: 'DELETE' });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'PERSONA_BUILTIN');
    r = await api(`/api/v1/personas/${persona.id}`, { method: 'PUT', body: { exampleTone: '先看开头，再看结尾：中间删。' } });
    assert.equal(r.status, 200); assert.equal(r.body.data.persona.exampleTone, '先看开头，再看结尾：中间删。');
    assert.equal(r.body.data.persona.voiceDescription, persona.voiceDescription);
    r = await api('/api/v1/personas/p_missing', { method: 'PUT', body: { name: 'x' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'PERSONA_NOT_FOUND');
    r = await api(`/api/v1/personas/${persona.id}`, { method: 'PUT', body: { voiceDescription: 'x', extra: 1 } });
    assert.equal(r.status, 400);

    // 设置校验：口吻开关
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaChat: { enabled: 'yes' } } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaChat: { enabled: true, personaId: '' } } });
    assert.equal(r.status, 400);
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaChat: { enabled: true, personaId: persona.id } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.settings.personaChat, { enabled: true, personaId: persona.id });
    assert.deepEqual(r.body.data.settings.personaReport, { enabled: false, personaId: 'default' });

    // 创作对话：先关口吻拿基线回复，再开 chat 口吻对比
    const { pid, cids } = await prepare(env);
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: { instructions: '平静叙述' } });
    assert.equal(r.status, 200);
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaChat: { enabled: false, personaId: persona.id } } });
    assert.equal(r.status, 200);
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '这一章的氛围怎么样？', chapterId: cids[0] } });
    assert.equal(r.status, 200);
    const baseReply = r.body.data.reply;
    assert.equal(r.body.data.persona.applied, false);
    assert.ok(!baseReply.startsWith('【对话'));
    const contentBefore = (await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`)).body.data.chapter.content;
    const rawReplyCalls = state.chatReplyCalls;
    const personaCallsBefore = state.personaCalls;

    // 打开 personaChat：reply 被包装；章节正文不变；草稿不被口吻包装
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaChat: { enabled: true, personaId: persona.id } } });
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '这一章的氛围怎么样？', chapterId: cids[0] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'reply');
    assert.equal(r.body.data.persona.applied, true);
    assert.equal(r.body.data.persona.personaId, persona.id);
    assert.equal(r.body.data.persona.personaName, PERSONA_NAME);
    assert.ok(r.body.data.reply.startsWith(`【对话·${PERSONA_NAME}】`));
    assert.ok(r.body.data.reply.includes(baseReply));
    assert.equal(state.chatReplyCalls, rawReplyCalls + 1);
    assert.equal(state.personaCalls, personaCallsBefore + 1);
    assert.ok(state.lastPersonaPrompts.at(-1).user.includes(PERSONA_NAME));
    let ch = (await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`)).body.data.chapter;
    assert.equal(ch.content, contentBefore);
    // 带草稿的对话：reply 被包装，draft/content 保持 08 原文（不含口吻标记）
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '润色一下', chapterId: cids[0] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.reply.startsWith(`【对话·${PERSONA_NAME}】已润色`), r.body.data.reply);
    assert.equal(r.body.data.persona.applied, true);
    assert.ok(r.body.data.draft.content.startsWith(contentBefore.replace(/\s+/g, ' ').slice(0, 12)) || r.body.data.draft.content.startsWith('雾从港口漫上来'));
    assert.ok(!r.body.data.draft.content.includes(`【对话·${PERSONA_NAME}】`));
    assert.ok(!r.body.data.draft.content.includes('【对话·'));
    assert.ok(!r.body.data.reply.includes(r.body.data.draft.content.slice(0, 30))); // 确认消息不夹带草稿正文
    ch = (await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`)).body.data.chapter;
    assert.equal(ch.content, r.body.data.draft.content);
    const personaLlmCallsForEdit = state.personaCalls;

    // 报告口吻：在书籍口味分析上对比开/关（同一 mock 数据，结构化字段应一致）
    const imp = await api('/api/v1/books/import?format=txt&filename=' + encodeURIComponent('品味样本.txt') + '&title=' + encodeURIComponent('品味样本'), { method: 'POST', body: SAMPLE_TXT, raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(imp.status, 201, JSON.stringify(imp.body));
    const bookId = imp.body.data.book.id;
    // 1) personaReport 关
    let a = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(a.status, 202, JSON.stringify(a.body));
    let t = await waitForTask(api, a.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    let profOff = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.ok(profOff.overall.length > 0 && profOff.overall.length <= 60);
    assert.ok(!profOff.overall.includes('【报告'));
    assert.equal(profOff.personaReport.applied, false);
    const personaCallsAfterOff = state.personaCalls;
    // 2) 打开 personaReport 并重新分析
    r = await api('/api/v1/settings', { method: 'PUT', body: { personaReport: { enabled: true, personaId: persona.id } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    a = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false, mode: 'whole' } });
    assert.equal(a.status, 202);
    t = await waitForTask(api, a.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const profOn = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert.equal(state.personaCalls, personaCallsAfterOff + 1);
    assert.equal(profOn.personaReport.applied, true);
    assert.equal(profOn.personaReport.personaId, persona.id);
    assert.equal(profOn.personaReport.personaName, PERSONA_NAME);
    assert.ok(profOn.overall.startsWith(`【报告·${PERSONA_NAME}】`));
    assert.equal(profOn.overallOriginal, profOff.overall);
    assert.ok(profOn.overall.includes(profOff.overall));
    for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles', 'userSupplement']) {
      assert.deepEqual(profOn[key], profOff[key], `结构化字段 ${key} 不应受口吻包装影响`);
    }
    // 报告文字已带口吻，且未写入结构化数据
    const rep = await api(`/api/v1/books/${bookId}/report`);
    assert.equal(rep.status, 200);
    assert.ok(rep.text.includes(`【报告·${PERSONA_NAME}】`));

    // 全局「我的口味」：关闭/开启 report 口吻对比
    await api('/api/v1/settings', { method: 'PUT', body: { personaReport: { enabled: false, personaId: persona.id } } });
    let rb = await api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(rb.status, 202, JSON.stringify(rb.body));
    t = await waitForTask(api, rb.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const gOff = (await api('/api/v1/taste/global')).body.data.global;
    assert.ok(!gOff.summary.startsWith('【报告'));
    await api('/api/v1/settings', { method: 'PUT', body: { personaReport: { enabled: true, personaId: persona.id } } });
    rb = await api('/api/v1/taste/rebuild', { method: 'POST', body: {} });
    assert.equal(rb.status, 202);
    t = await waitForTask(api, rb.body.data.taskId);
    assert.equal(t.status, 'completed', JSON.stringify(t.error));
    const gOn = (await api('/api/v1/taste/global')).body.data.global;
    assert.ok(gOn.summary.startsWith(`【报告·${PERSONA_NAME}】`));
    assert.equal(gOn.summaryOriginal, gOff.summary);
    assert.equal(gOn.personaReport.applied, true);
    for (const key of ['style_prefs', 'plot_type_prefs', 'content_prefs', 'avoids', 'diversity_note', 'sample_size_note']) {
      assert.deepEqual(gOn[key], gOff[key], `全局结构字段 ${key} 不应受口吻包装影响`);
    }

    // 删除被引用的人设 → personaReport / personaChat 自动回退 default
    r = await api(`/api/v1/personas/${persona.id}`, { method: 'DELETE' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.fallbackApplied.sort(), ['personaChat', 'personaReport']);
    r = await api('/api/v1/settings');
    assert.equal(r.body.data.settings.personaChat.personaId, 'default');
    assert.equal(r.body.data.settings.personaChat.enabled, true);
    assert.equal(r.body.data.settings.personaReport.personaId, 'default');
    assert.equal(r.body.data.settings.personaReport.enabled, true);
    r = await api('/api/v1/personas');
    assert.equal(r.body.data.personas.length, 1);
    r = await api(`/api/v1/personas/${persona.id}`, { method: 'DELETE' });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'PERSONA_NOT_FOUND');
    // 回退后默认编辑口吻生效（不会因已删除人设失败）
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '这一章的氛围怎么样？', chapterId: cids[0] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.reply.startsWith('【对话·默认编辑】'));
    assert.equal(r.body.data.persona.personaId, 'default');
    assert.ok(personaLlmCallsForEdit >= 1);
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// F. 自动连写
// ---------------------------------------------------------------------------

test('全自动连写：逐章生成+后台自检不阻塞+不再自动更新圣经/摘要、幂等跳过已写、再次发起 nothingToDo', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const { pid, cids } = await prepare(env, { pacing: 'auto' });
    // 手动先写第 1 章：自动连写应从第 2 章起（跳过已有正文）
    let r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    const ch1Content = r.body.data.chapter.content;
    const callsBefore = state.chapterCalls;
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.data.taskId.startsWith('t_'), true);
    assert.deepEqual(r.body.data.pendingChapterIds, [cids[1], cids[2]]);
    assert.equal(r.body.data.state.active, true);
    let task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.deepEqual(task.result.writtenChapterIds, [cids[1], cids[2]]);
    assert.deepEqual(task.result.skippedChapterIds, []);
    assert.equal(task.result.cancelled, false);
    assert.equal(task.result.nothingToDo, false);
    assert.equal(task.result.totalPending, 2);
    assert.deepEqual(task.result.warnings, []);
    assert.equal(state.chapterCalls, callsBefore + 2);
    // v0.5.3：自检排入后台队列（不 await）；到期后队列清空、每章各 1 次自检
    let qStatus = null;
    for (let qi = 0; qi < 150; qi++) {
      r = await api(`/api/v1/projects/${pid}/consistency-queue`);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      qStatus = r.body.data;
      if (!qStatus.running && (!qStatus.pending || qStatus.pending.length === 0) && qStatus.lastResult) break;
      await sleep(40);
    }
    assert.equal(qStatus.running, null);
    assert.equal(state.consistencyCalls, 2);
    assert.equal(state.bibleUpdateCalls, 0, 'v0.5.3：自动连写不再自动更新故事圣经');
    assert.equal(state.chatReplyCalls, 0);
    assert.equal(state.personaCalls, 0);

    r = await api(`/api/v1/projects/${pid}/chapters`);
    const chapters = r.body.data.items;
    assert.ok(chapters.every((c) => c.hasContent && c.status === 'draft'));
    assert.equal(chapters.find((c) => c.id === cids[0]).consistencyOk, null, '手动生成的章节不自动自检');
    assert.ok(chapters.filter((c) => c.id !== cids[0]).every((c) => c.consistencyOk === true));
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`);
    assert.equal(r.body.data.chapter.content, ch1Content); // 已有章节不被覆盖
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[2]}`);
    assert.ok(r.body.data.chapter.content.includes('第 3 章') || r.body.data.chapter.content.includes('灯下回信'));
    r = await api(`/api/v1/projects/${pid}/story-bible`);
    let bible = r.body.data.storyBible;
    assert.ok(!bible.history.some((h) => h.source === 'auto_write'), 'v0.5.3：自动连写不再写圣经 history');
    r = await api(`/api/v1/projects/${pid}/summary`);
    assert.equal(r.body.data.summary.chapterSummaries.length, 0, 'v0.5.3：自动连写不再自动写摘要（含本地兜底）');
    r = await api(`/api/v1/projects/${pid}/auto-write`);
    assert.equal(r.body.data.active, false); assert.equal(r.body.data.task.status, 'completed');
    assert.deepEqual(r.body.data.pendingChapterIds, []);

    // 再次发起：幂等，无待写章节 → 任务很快 completed, nothingToDo:true
    const countCalls = state.chapterCalls; const countBible = state.bibleUpdateCalls; const countCons = state.consistencyCalls;
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202);
    assert.deepEqual(r.body.data.pendingChapterIds, []);
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed');
    assert.equal(task.result.nothingToDo, true);
    assert.deepEqual(task.result.writtenChapterIds, []);
    assert.equal(state.chapterCalls, countCalls);
    assert.equal(state.bibleUpdateCalls, countBible);
    assert.equal(state.consistencyCalls, countCons);
    // fromChapterId：从第 2 章起（已有正文）→ 同样无待写
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: { fromChapterId: cids[1] } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.pendingChapterIds, []);
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.result.nothingToDo, true);
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: { fromChapterId: 'c_missing' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'CHAPTER_NOT_FOUND');

    // 关闭自动自检：creation.autoConsistency=false → 仅生成正文，不进自检队列，也不自动更新圣经/摘要
    const p2 = await newProject(api, { title: '关闭写后步骤', plannedChapters: 2, pacing: 'auto' });
    const pid2 = p2.body.data.project.id;
    await makeOutline(api, pid2);
    r = await api('/api/v1/settings', { method: 'PUT', body: { creation: { autoConsistency: false } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const bibleBefore = state.bibleUpdateCalls; const consBefore = state.consistencyCalls;
    r = await api(`/api/v1/projects/${pid2}/auto-write`, { method: 'POST', body: {} });
    task = await waitForTask(api, r.body.data.taskId);
    assert.equal(task.status, 'completed'); assert.equal(task.result.writtenChapterIds.length, 2);
    await sleep(120);
    r = await api(`/api/v1/projects/${pid2}/consistency-queue`);
    assert.equal(r.body.data.running, null);
    assert.equal(r.body.data.lastResult, null, '关闭自动自检后不应有后台自检');
    assert.equal(state.bibleUpdateCalls, bibleBefore);
    assert.equal(state.consistencyCalls, consBefore);
    r = await api(`/api/v1/projects/${pid2}/summary`);
    assert.equal(r.body.data.summary.chapterSummaries.length, 0, '不再自动写摘要');
    r = await api(`/api/v1/projects/${pid2}/chapters`);
    assert.ok(r.body.data.items.every((c) => c.consistencyOk === null)); // 没跑自检
    await api('/api/v1/settings', { method: 'PUT', body: { creation: { autoConsistency: true } } });
  } finally {
    await env.closeAll();
  }
});

test('全自动连写：暂停/继续、取消（任务 completed + cancelled）、进行中互斥与状态收敛', async () => {
  // 放慢章节生成（仅「写手」提示词延迟 220ms），其余照常
  const creative = createCreativeMockHandler({ state: {} });
  const mock = await startMockUpstream(async (rec, ctx) => {
    const sys = rec.path === '/v1/chat/completions' ? (rec.body?.messages?.[0]?.content || '') : '';
    if (sys.includes('你是一位小说写手')) await sleep(220);
    return creative.handler(rec, ctx);
  }, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  const { api } = ctx;
  const state = creative.state;
  try {
    const project = await makeProject(api, { pacing: 'auto' });
    const pid = project.id;
    const o = await makeOutline(api, pid, { confirm: false });
    assert.ok(o.outline.confirmedAt, 'auto 模式大纲生成后自动确认');
    const cids = o.cids;

    // --- 暂停 / 继续 ---
    let r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const taskId = r.body.data.taskId;
    // 等第 1 章写出来（已写入 chapters.json）
    await waitUntil(async () => {
      const ch = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`);
      return ch.body.data.chapter.content.length > 0;
    }, { timeoutMs: 8000, label: 'chapter 1 written' });
    r = await api(`/api/v1/projects/${pid}/auto-write/pause`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.paused, true); assert.equal(r.body.data.active, true);
    // 暂停在下一章开始前生效：最多再写完当前正在写的那一章（第 2 章），第 3 章不得开始
    await waitUntil(async () => (await api(`/api/v1/projects/${pid}/auto-write`)).body.data.task?.stage === 'paused', { timeoutMs: 8000, label: 'paused stage' });
    const callsAtPause = state.chapterCalls;
    await sleep(350);
    assert.equal(state.chapterCalls, callsAtPause, '暂停期间不应开始新章节');
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[2]}`);
    assert.equal(r.body.data.chapter.content, '');
    let st = (await api(`/api/v1/projects/${pid}/auto-write`)).body.data;
    assert.equal(st.paused, true); assert.equal(st.active, true);
    assert.ok(Array.isArray(st.pendingChapterIds) && st.pendingChapterIds.includes(cids[2]));
    // 暂停期间重复暂停 OK；进行中不允许重复 start
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    // 手动操作被拒绝
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[2]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[2]}`, { method: 'PUT', body: { content: '手动写入' } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '重写一下', action: 'rewrite', chapterId: cids[0] } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/outline`, { method: 'PUT', body: { storyCore: { hook: 'x' } } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}`, { method: 'PATCH', body: { title: '不能改' } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/story-bible`, { method: 'PUT', body: { storyCore: { hook: 'x' } } });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/story-bible/update`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}/characters/extract`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    r = await api(`/api/v1/projects/${pid}`, { method: 'DELETE' });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_IN_PROGRESS');
    // 只读查询 / 纯回复对话可用
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.equal(r.status, 200);
    r = await api(`/api/v1/projects/${pid}/chat`, { method: 'POST', body: { message: '现在写到哪了？' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.action, 'reply'); assert.equal(r.body.data.draft, null);
    // 继续 → 完成剩余章节
    r = await api(`/api/v1/projects/${pid}/auto-write/resume`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.paused, false);
    const task = await waitForTask(api, taskId, { timeoutMs: 15000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(task.result.cancelled, false);
    assert.equal(task.result.writtenChapterIds.length, 3);
    assert.equal(task.result.nothingToDo, false);
    r = await api(`/api/v1/projects/${pid}/chapters`);
    assert.ok(r.body.data.items.every((c) => c.hasContent));
    assert.equal(r.body.data.items.length, 3);
    // 非活动状态：pause/resume/cancel → 409 AUTO_WRITE_NOT_ACTIVE
    for (const op of ['pause', 'resume', 'cancel']) {
      r = await api(`/api/v1/projects/${pid}/auto-write/${op}`, { method: 'POST', body: {} });
      assert.equal(r.status, 409, op); assert.equal(r.body.error.code, 'AUTO_WRITE_NOT_ACTIVE');
    }

    // --- 取消：中断进行中的请求，任务以 completed + result.cancelled=true 结束 ---
    const p2 = await newProject(api, { title: '取消测试', plannedChapters: 3, pacing: 'auto' });
    const pid2 = p2.body.data.project.id;
    const o2 = await makeOutline(api, pid2, { confirm: false });
    const c2 = o2.cids;
    r = await api(`/api/v1/projects/${pid2}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const taskId2 = r.body.data.taskId;
    await waitUntil(async () => {
      const ch = await api(`/api/v1/projects/${pid2}/chapters/${c2[0]}`);
      return ch.body.data.chapter.content.length > 0;
    }, { timeoutMs: 8000, label: 'cancel-test chapter 1 written' });
    r = await api(`/api/v1/projects/${pid2}/auto-write/cancel`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.cancelling, true);
    const task2 = await waitForTask(api, taskId2, { timeoutMs: 15000 });
    assert.equal(task2.status, 'completed', JSON.stringify(task2.error));
    assert.equal(task2.result.cancelled, true);
    assert.ok(task2.result.writtenChapterIds.length >= 1 && task2.result.writtenChapterIds.length < 3);
    const written = task2.result.writtenChapterIds;
    r = await api(`/api/v1/projects/${pid2}/auto-write`);
    st = r.body.data;
    assert.equal(st.active, false); assert.equal(st.cancelling, false); assert.equal(st.paused, false);
    assert.equal(st.result.cancelled, true);
    const remain = c2.filter((id) => !written.includes(id));
    assert.deepEqual(st.pendingChapterIds, remain);
    // 未被写完的章节无正文/无残留版本
    for (const id of remain) {
      r = await api(`/api/v1/projects/${pid2}/chapters/${id}`);
      assert.equal(r.body.data.chapter.content, '');
      const v = await api(`/api/v1/projects/${pid2}/chapters/${id}/versions`);
      assert.equal(v.body.data.total, 0);
    }
    // 取消后重新发起：跳过已写章节，只写剩余章节
    r = await api(`/api/v1/projects/${pid2}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.pendingChapterIds, remain);
    const task3 = await waitForTask(api, r.body.data.taskId, { timeoutMs: 15000 });
    assert.equal(task3.status, 'completed', JSON.stringify(task3.error));
    assert.equal(task3.result.cancelled, false);
    assert.deepEqual(task3.result.writtenChapterIds, remain);
    r = await api(`/api/v1/projects/${pid2}/chapters`);
    assert.ok(r.body.data.items.every((c) => c.hasContent));
  } finally {
    await ctx.close().catch(() => {});
    await mock.close().catch(() => {});
  }
});

// ---------------------------------------------------------------------------
// G. 错误路径：未配置模型 / 未确认大纲；更新检查 API；Token 与媒体
// ---------------------------------------------------------------------------

test('未配置 LLM：大纲生成/自动连写返回 MODEL_NOT_CONFIGURED；未确认大纲的 collab 作品拒绝自动连写', async () => {
  // 没有 LLM Key 的 app（demo seed 不调用模型）
  const bare = await startTestApp({ env: {} });
  try {
    const { api } = bare;
    let r = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
    assert.equal(r.status, 201);
    r = await newProject(api);
    assert.equal(r.status, 201);
    const pid = r.body.data.project.id;
    r = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'MODEL_NOT_CONFIGURED');
    r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'MODEL_NOT_CONFIGURED');
    r = await api(`/api/v1/tasks?projectId=${pid}`);
    assert.equal(r.body.data.total, 0);
    r = await api(`/api/v1/projects/${pid}/auto-write/pause`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'AUTO_WRITE_NOT_ACTIVE');
    r = await api(`/api/v1/update/check`);
    assert.equal(r.status, 200);
    // 默认关闭启动调度 + autoUpdateCheck 默认 true + 无外网时：请求真实 GitHub；为避免外网依赖，此处只验证响应结构（不存在也应为 ok:true + 已知 status）
    assert.equal(r.body.ok, true);
    assert.ok(typeof r.body.data.currentVersion === 'string');
  } finally {
    await bare.close();
  }

  // collab 模式大纲未确认 → 自动连写 409 OUTLINE_NOT_CONFIRMED
  const env = await setup();
  try {
    const project = await makeProject(env.api); // collab
    await makeOutline(env.api, project.id, { confirm: false });
    let r = await env.api(`/api/v1/projects/${project.id}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 409); assert.equal(r.body.error.code, 'OUTLINE_NOT_CONFIRMED');
    r = await env.api(`/api/v1/tasks?projectId=${project.id}`);
    assert.equal(r.body.data.items.filter((t) => t.type === 'auto_write').length, 0);
    // 有未完成大纲任务时再次 generate → 409 PROJECT_BUSY；完成后再生成 → 替换大纲（旧章节版本清理）
    const g = await env.api(`/api/v1/projects/${project.id}/outline/generate`, { method: 'POST', body: {} });
    assert.equal(g.status, 202);
    await waitForTask(env.api, g.body.data.taskId);
    const o1 = (await env.api(`/api/v1/projects/${project.id}/outline`)).body.data.outline;
    const firstId = o1.volumes[0].chapters[0].id;
    const g2 = await env.api(`/api/v1/projects/${project.id}/outline/generate`, { method: 'POST', body: {} });
    await waitForTask(env.api, g2.body.data.taskId);
    const o2 = (await env.api(`/api/v1/projects/${project.id}/outline`)).body.data.outline;
    assert.notEqual(o2.volumes[0].chapters[0].id, firstId);
    const ch = await env.api(`/api/v1/projects/${project.id}/chapters/${firstId}`);
    assert.equal(ch.status, 404);
  } finally {
    await env.closeAll();
  }
});

test('更新检查 API：启动自动检查、缓存、force、404/离线/错误、关闭开关', async () => {
  const UPDATE_URL = 'https://updates.example.test/repos/Gen1us1337/DeepFin/releases/latest';
  const ghCalls = [];
  let mode = 'update';
  const fakeFetch = async (url, init) => {
    if (String(url) !== UPDATE_URL) throw new TypeError(`unexpected fetch ${url}`);
    ghCalls.push({ url: String(url), headers: init?.headers || {} });
    if (mode === 'offline') { const e = new TypeError('fetch failed'); e.cause = { code: 'ENOTFOUND' }; throw e; }
    if (mode === 'timeout') { await new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); }); }
    if (mode === '404') return { status: 404, ok: false, async json() { return {}; } };
    if (mode === '500') return { status: 500, ok: false, async json() { return {}; } };
    if (mode === 'same') return { status: 200, ok: true, async json() { return { tag_name: 'v0.1.0', name: '0.1.0', body: '修复若干问题', html_url: 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.1.0', published_at: '2026-12-01T00:00:00Z' }; } };
    return { status: 200, ok: true, async json() { return { tag_name: 'v0.6.0', name: '知鱼 DeepFin 0.6.0', body: '## 更新内容\n- 创作引擎\n- 人物图鉴', html_url: 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.6.0', published_at: '2026-12-20T08:00:00Z' }; } };
  };
  const ctx = await startTestApp({ env: { DEEPFIN_UPDATE_RELEASES_URL: UPDATE_URL, DEEPFIN_DISABLE_UPDATE_CHECK: '0' }, fetchImpl: fakeFetch });
  const { api } = ctx;
  try {
    // 启动后非阻塞自动检查一次
    await waitUntil(() => ghCalls.length >= 1, { timeoutMs: 4000, label: 'startup update check' });
    assert.match(ghCalls[0].headers['User-Agent'], /^DeepFin\/0\.5\.3/);
    assert.equal(ghCalls[0].headers.Accept, 'application/vnd.github+json');
    let r = await api('/api/v1/update/check?force=0');
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.ok, true);
    let d = r.body.data;
    assert.equal(d.status, 'ok'); assert.equal(d.currentVersion, '0.5.3'); assert.equal(d.latestVersion, '0.6.0'); assert.equal(d.hasUpdate, true);
    assert.equal(d.releaseName, '知鱼 DeepFin 0.6.0'); assert.ok(d.releaseNotes.includes('创作引擎'));
    assert.equal(d.releaseUrl, 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.6.0'); assert.equal(d.publishedAt, '2026-12-20T08:00:00Z');
    assert.ok(d.checkedAt);
    assert.equal(ghCalls.length, 1, '缓存 24h 内 force=0 不再联网');
    // 缓存文件落盘
    const cached = JSON.parse(await fsp.readFile(path.join(ctx.dataDir, 'update-state.json'), 'utf8'));
    assert.equal(cached.latestVersion, '0.6.0');
    // force=1 刷新
    r = await api('/api/v1/update/check?force=1');
    assert.equal(r.status, 200); assert.equal(ghCalls.length, 2);
    assert.equal(r.body.data.hasUpdate, true);
    // 同版本 → hasUpdate:false
    mode = 'same';
    d = (await api('/api/v1/update/check?force=1')).body.data;
    assert.equal(d.status, 'ok'); assert.equal(d.hasUpdate, false); assert.equal(d.latestVersion, '0.1.0');
    // 404 → no_release（HTTP 200 + ok:true）
    mode = '404';
    r = await api('/api/v1/update/check?force=1');
    assert.equal(r.status, 200); assert.equal(r.body.ok, true);
    d = r.body.data;
    assert.equal(d.status, 'no_release'); assert.equal(d.hasUpdate, false); assert.equal(d.latestVersion, null);
    assert.equal(d.currentVersion, '0.5.3'); assert.ok(d.error);
    // 离线 → offline
    mode = 'offline';
    r = await api('/api/v1/update/check?force=1');
    assert.equal(r.status, 200); d = r.body.data;
    assert.equal(d.status, 'offline'); assert.equal(d.hasUpdate, false); assert.ok(d.error);
    // 500 → error
    mode = '500';
    d = (await api('/api/v1/update/check?force=1')).body.data;
    assert.equal(d.status, 'error'); assert.equal(d.hasUpdate, false);
    // 关闭 autoUpdateCheck：force=0 → disabled 不联网；force=1 仍刷新
    r = await api('/api/v1/settings', { method: 'PUT', body: { autoUpdateCheck: false } });
    assert.equal(r.status, 200);
    const n = ghCalls.length;
    d = (await api('/api/v1/update/check')).body.data;
    assert.equal(d.status, 'disabled'); assert.equal(d.hasUpdate, false); assert.equal(ghCalls.length, n);
    mode = 'update';
    d = (await api('/api/v1/update/check?force=1')).body.data;
    assert.equal(ghCalls.length, n + 1);
    assert.equal(d.status, 'ok'); assert.equal(d.hasUpdate, true);
    // 再次 force=0 仍 disabled
    d = (await api('/api/v1/update/check?force=0')).body.data;
    assert.equal(d.status, 'disabled');
    // 未知 force 值按 false 处理（不报错）
    r = await api('/api/v1/update/check?force=abc');
    assert.equal(r.status, 200);
  } finally {
    await ctx.close();
  }
});

test('同人续写·改写：04/05 提示词注入原书素材与模式；原创参照不注入原书', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const bookId = await seedDemo(api);
    const fan = await newProject(api, { title: '同人续写', writingMode: 'fanfic', fanficSourceBookId: bookId, plannedChapters: 2 });
    assert.equal(fan.status, 201, JSON.stringify(fan.body));
    const fpid = fan.body.data.project.id;
    assert.equal(fan.body.data.project.fanficSourceBookId, bookId);
    const fo = await makeOutline(api, fpid);
    const outlineReq = env.mock.requests.filter((x) => x.path === '/v1/chat/completions' && (x.body?.messages?.[0]?.content || '').includes('你是一位小说策划')).at(-1);
    const ou = outlineReq.body.messages[1].content;
    assert.ok(ou.includes('同人续写·改写'));
    assert.ok(ou.includes('原书：《雾港来信（示例）》'));
    assert.ok(ou.includes('原书正文节选'));
    let r = await api(`/api/v1/projects/${fpid}/chapters/${fo.cids[0]}/generate`, { method: 'POST', body: { instructions: '沿用原书文风' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cp = state.lastChapterPrompts.at(-1).user;
    assert.ok(cp.includes('同人续写·改写'));
    assert.ok(cp.includes('原书《雾港来信（示例）》'));
    assert.ok(cp.includes('沿用原书文风'));
    // 原创参照：不注入原书材料
    const orig = await newProject(api, { title: '原创参照' });
    const opid = orig.body.data.project.id;
    const oo = await makeOutline(api, opid);
    r = await api(`/api/v1/projects/${opid}/chapters/${oo.cids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cp2 = state.lastChapterPrompts.at(-1).user;
    assert.ok(cp2.includes('原创参照'));
    assert.ok(!cp2.includes('原书《'));
    assert.ok(!cp2.includes('原书正文节选'));
  } finally {
    await env.closeAll();
  }
});

test('API Token 与媒体访问：Bearer 鉴权、?token= 仅允许 SSE 与媒体、媒体路径不泄露', async () => {
  const env = await setup();
  const { api } = env;
  const TOKEN = 'test-token-deepfin-0123456789';
  try {
    // 启用 token 之前：先准备一个项目与一张落盘的图片
    const project = await makeProject(api);
    const pid = project.id;
    await fsp.writeFile(path.join(env.dataDir, 'projects', pid, 'images', 'manual.png'), PNG_1X1);
    // 设置 token 并启用
    let r = await api('/api/v1/settings', { method: 'PUT', body: { apiToken: { enabled: true, token: TOKEN } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const pub = r.body.data.settings.apiToken;
    assert.equal(pub.enabled, true); assert.equal(pub.token, ''); assert.equal(pub.tokenConfigured, true);
    assert.ok(!JSON.stringify(r.body).includes(TOKEN));
    // 未带 token → 401（health 仍公开）
    r = await api('/api/v1/personas');
    assert.equal(r.status, 401); assert.equal(r.body.error.code, 'UNAUTHORIZED');
    r = await api('/api/v1/health');
    assert.equal(r.status, 200);
    // 普通接口 ?token= 不放行；Bearer 放行
    r = await api(`/api/v1/personas?token=${TOKEN}`);
    assert.equal(r.status, 401);
    r = await api('/api/v1/personas', { token: TOKEN });
    assert.equal(r.status, 200);
    r = await api('/api/v1/projects', { token: TOKEN });
    assert.equal(r.status, 200); assert.equal(r.body.data.total, 1);
    // SSE 允许 ?token=
    const okSse = await readSse(`${env.base}/api/v1/events`, { token: TOKEN, until: (evs) => evs.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(okSse.status, 200);
    assert.ok(okSse.events.some((e) => e.event === 'ready'));
    const badSse = await readSse(`${env.base}/api/v1/events`, { timeoutMs: 3000 });
    assert.equal(badSse.status, 401);
    // 媒体：?token= 放行；无 token 401；非法/不存在文件 404
    const mediaPath = `/api/v1/projects/${pid}/media/manual.png`;
    let res = await fetch(`${env.base}${mediaPath}?token=${TOKEN}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), PNG_1X1);
    res = await fetch(`${env.base}${mediaPath}`);
    assert.equal(res.status, 401);
    res = await fetch(`${env.base}${mediaPath}?token=wrong-token-000000`, { headers: { Authorization: 'Bearer wrong-token-000000' } });
    assert.equal(res.status, 401);
    res = await fetch(`${env.base}${mediaPath}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    assert.equal(res.status, 200);
    res = await fetch(`${env.base}/api/v1/projects/${pid}/media/nope.png?token=${TOKEN}`);
    assert.equal(res.status, 404);
    res = await fetch(`${env.base}/api/v1/projects/${pid}/media/..%2Fproject.json?token=${TOKEN}`);
    assert.equal(res.status, 404);
    res = await fetch(`${env.base}/api/v1/projects/${pid}/media/project.json?token=${TOKEN}`);
    assert.equal(res.status, 404);
    // 关闭 token 后恢复公开
    r = await api('/api/v1/settings', { method: 'PUT', body: { apiToken: { enabled: false } }, token: TOKEN });
    assert.equal(r.status, 200);
    r = await api('/api/v1/personas');
    assert.equal(r.status, 200);
  } finally {
    await env.closeAll();
  }
});

test('v0.5.0 全自动连写：limit/after 校验与默认值；limit=1 写完本章暂停→继续开启新一批（计数清零）；limit 超剩余按剩余', async () => {
  const env = await setup();
  const { api } = env;
  try {
    assert.deepEqual(sanitizeAutoWriteOptions(), { limit: 'all', after: 'pause' });
    assert.deepEqual(sanitizeAutoWriteOptions({ limit: undefined, after: undefined }), { limit: 'all', after: 'pause' });
    assert.deepEqual(sanitizeAutoWriteOptions({ limit: 5, after: 'cancel' }), { limit: 5, after: 'cancel' });
    assert.throws(() => sanitizeAutoWriteOptions({ limit: 0 }), (e) => e.status === 400 && e.details?.field === 'limit');
    assert.throws(() => sanitizeAutoWriteOptions({ after: 'stop' }), (e) => e.status === 400 && e.details?.field === 'after');

    const { pid, cids } = await prepare(env, { pacing: 'auto' });
    // 非法参数 → 400，且不会创建 auto_write 任务、不改变状态
    for (const [body, field] of [
      [{ limit: 0 }, 'limit'], [{ limit: -1 }, 'limit'], [{ limit: 1.5 }, 'limit'], [{ limit: '2' }, 'limit'], [{ limit: true }, 'limit'],
      [{ after: 'stop' }, 'after'], [{ after: 1 }, 'after'], [{ bogus: 1 }, 'bogus'],
    ]) {
      const r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body });
      assert.equal(r.status, 400, `${JSON.stringify(body)} → ${JSON.stringify(r.body).slice(0, 120)}`);
      assert.equal(r.body.error.code, 'VALIDATION_ERROR');
      assert.equal(r.body.error.details.field, field);
    }
    let tasks = await api(`/api/v1/tasks?projectId=${pid}`);
    assert.equal(tasks.body.data.items.filter((t) => t.type === 'auto_write').length, 0, '非法参数不应创建任务');
    assert.equal((await api(`/api/v1/projects/${pid}/auto-write`)).body.data.active, false);

    // limit=1、after=pause：写完第 1 章即暂停（任务仍 active，可继续）
    let r = await api(`/api/v1/projects/${pid}/auto-write`, { method: 'POST', body: { limit: 1, after: 'pause' } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.data.state.limit, 1); assert.equal(r.body.data.state.after, 'pause');
    assert.equal(r.body.data.state.batchWritten, 0); assert.equal(r.body.data.state.writtenThisRun, 0);
    assert.equal(r.body.data.state.limitReached, false); assert.equal(r.body.data.state.afterChapterAction, null);
    const taskId = r.body.data.taskId;
    const getSt = async () => (await api(`/api/v1/projects/${pid}/auto-write`)).body.data;
    await waitUntil(async () => { const s = await getSt(); return s.active && s.paused && s.batchWritten === 1 && s.writtenChapterIds.length === 1; }, { timeoutMs: 15000, label: 'limit=1 写完第 1 章后暂停' });
    let s = await getSt();
    assert.equal(s.active, true, '暂停后任务仍 active，可继续');
    assert.equal(s.paused, true); assert.equal(s.stopReason, 'limit-pause'); assert.equal(s.limitReached, true);
    assert.equal(s.batchWritten, 1); assert.equal(s.writtenThisRun, 1);
    assert.equal(s.result, null); assert.deepEqual(s.writtenChapterIds, [cids[0]]);
    assert.equal(s.pendingChapterIds.length, 2);
    let chs = (await api(`/api/v1/projects/${pid}/chapters`)).body.data.items;
    assert.equal(chs.find((c) => c.id === cids[0]).hasContent, true);
    assert.equal(chs.find((c) => c.id === cids[1]).hasContent, false);

    // 继续 → 开启新一批：本批计数清零，额度仍是同一 limit（1）
    r = await api(`/api/v1/projects/${pid}/auto-write/resume`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.paused, false); assert.equal(r.body.data.batchWritten, 0);
    assert.equal(r.body.data.limitReached, false); assert.equal(r.body.data.stopReason, null);
    await waitUntil(async () => { const x = await getSt(); return x.active && x.paused && x.batchWritten === 1 && x.writtenChapterIds.length === 2; }, { timeoutMs: 15000, label: '继续后写完第 2 章再次暂停' });
    s = await getSt();
    assert.equal(s.stopReason, 'limit-pause'); assert.equal(s.writtenThisRun, 2);
    assert.equal(s.limit, 1, '额度仍是同一 limit');

    // 再继续 → 剩余 1 章（limit 超过剩余按剩余）写完自然结束
    r = await api(`/api/v1/projects/${pid}/auto-write/resume`, { method: 'POST', body: {} });
    assert.equal(r.status, 200);
    const task = await waitForTask(api, taskId, { timeoutMs: 20000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.deepEqual(task.result.writtenChapterIds, cids);
    assert.equal(task.result.stopReason, 'all-done'); assert.equal(task.result.limit, 1); assert.equal(task.result.after, 'pause');
    assert.equal(task.result.batchWritten, 1); assert.equal(task.result.writtenThisRun, 3); assert.equal(task.result.limitReached, true);
    assert.equal(task.result.cancelled, false);
    s = await getSt();
    assert.equal(s.active, false); assert.equal(s.stopReason, 'all-done'); assert.equal(s.limit, 1); assert.equal(s.after, 'pause');
    assert.equal(s.batchWritten, 1); assert.equal(s.writtenThisRun, 3);

    // 新项目：limit=99 远大于剩余 3 章 → 全部写完自然结束（不误判为达到上限停止）
    const b = await prepare(env, { pacing: 'auto' });
    r = await api(`/api/v1/projects/${b.pid}/auto-write`, { method: 'POST', body: { limit: 99, after: 'cancel' } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const task2 = await waitForTask(api, r.body.data.taskId, { timeoutMs: 25000 });
    assert.equal(task2.status, 'completed', JSON.stringify(task2.error));
    assert.deepEqual(task2.result.writtenChapterIds, b.cids);
    assert.equal(task2.result.stopReason, 'all-done'); assert.equal(task2.result.batchWritten, 3);
    assert.equal(task2.result.writtenThisRun, 3); assert.equal(task2.result.limitReached, false);
  } finally { await env.closeAll(); }
});

test('v0.5.0 全自动连写：after=cancel 达到 limit 优雅结束；跳过已有章不计数；一次性写完本章后暂停/取消/撤销；立即取消仍中断', async () => {
  const env = await setup();
  const { api, state } = env;
  const getSt = async (pid) => (await api(`/api/v1/projects/${pid}/auto-write`)).body.data;
  try {
    // A) 跳过已有正文章不计数：先手写第 1 章，fromChapterId=第 1 章，limit=1 + after=cancel → 只写第 2 章即优雅结束
    const a = await prepare(env, { pacing: 'auto' });
    let r = await api(`/api/v1/projects/${a.pid}/chapters/${a.cids[0]}/generate`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await api(`/api/v1/projects/${a.pid}/auto-write`, { method: 'POST', body: { fromChapterId: a.cids[0], limit: 1, after: 'cancel' } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.equal(r.body.data.state.limit, 1); assert.equal(r.body.data.state.after, 'cancel');
    let task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.deepEqual(task.result.writtenChapterIds, [a.cids[1]]);
    // 已有正文的章节在 start 时就不进入 pending（幂等跳过）；不计数体现在：limit=1 时没有因第 1 章已写而立刻停，而是写完第 2 章才停
    assert.deepEqual(task.result.skippedChapterIds, []);
    assert.equal(task.result.stopReason, 'limit-cancel'); assert.equal(task.result.batchWritten, 1);
    assert.equal(task.result.writtenThisRun, 1); assert.equal(task.result.limitReached, true); assert.equal(task.result.cancelled, false);
    let s = await getSt(a.pid);
    assert.equal(s.active, false); assert.equal(s.stopReason, 'limit-cancel'); assert.equal(s.limitReached, true);
    assert.deepEqual(s.writtenChapterIds, [a.cids[1]]);
    let chs = (await api(`/api/v1/projects/${a.pid}/chapters`)).body.data.items;
    assert.equal(chs.find((c) => c.id === a.cids[2]).hasContent, false, '达到 limit 后第 3 章未写');
    // 可再次开始：默认 all/pause，只写剩余的第 3 章，全部写完
    r = await api(`/api/v1/projects/${a.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.pendingChapterIds, [a.cids[2]]);
    assert.equal(r.body.data.state.limit, 'all'); assert.equal(r.body.data.state.after, 'pause');
    task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 20000 });
    assert.deepEqual(task.result.writtenChapterIds, [a.cids[2]]);
    assert.equal(task.result.stopReason, 'all-done');
    assert.equal(task.result.limit, 'all'); assert.equal(task.result.after, 'pause');

    // B) 一次性「写完本章后取消」：不打断当前章，完成后优雅结束（active=false，已写保留，可再次开始）
    const b = await prepare(env, { pacing: 'auto' });
    state.chapterDelayMs = 140;
    let r2 = await api(`/api/v1/projects/${b.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r2.status, 202, JSON.stringify(r2.body));
    let bad = await api(`/api/v1/projects/${b.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: 'stop' } });
    assert.equal(bad.status, 400); assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    bad = await api(`/api/v1/projects/${b.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { bogus: 1 } });
    assert.equal(bad.status, 400);
    const sc = await api(`/api/v1/projects/${b.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: 'cancel' } });
    assert.equal(sc.status, 200, JSON.stringify(sc.body)); assert.equal(sc.body.data.afterChapterAction, 'cancel');
    const t2 = await waitForTask(api, r2.body.data.taskId, { timeoutMs: 25000 });
    assert.equal(t2.status, 'completed', JSON.stringify(t2.error));
    assert.equal(t2.result.stopReason, 'after-chapter-cancel'); assert.equal(t2.result.cancelled, false);
    assert.deepEqual(t2.result.writtenChapterIds, [b.cids[0]], '不打断当前生成：只写完当前章，之后的章不写');
    s = await getSt(b.pid);
    assert.equal(s.active, false); assert.equal(s.stopReason, 'after-chapter-cancel'); assert.equal(s.afterChapterAction, null);
    assert.equal(s.writtenThisRun, 1); assert.equal(s.writtenChapterIds.length, 1);
    // 再次开始：从剩余章节继续，全部写完
    r2 = await api(`/api/v1/projects/${b.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r2.status, 202, JSON.stringify(r2.body));
    assert.deepEqual(r2.body.data.pendingChapterIds, [b.cids[1], b.cids[2]]);
    const t2b = await waitForTask(api, r2.body.data.taskId, { timeoutMs: 25000 });
    assert.equal(t2b.status, 'completed', JSON.stringify(t2b.error));
    assert.deepEqual(t2b.result.writtenChapterIds, [b.cids[1], b.cids[2]]);
    assert.equal(t2b.result.stopReason, 'all-done');
    // 无活动任务时 stop-after-chapter → 409
    bad = await api(`/api/v1/projects/${b.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: 'pause' } });
    assert.equal(bad.status, 409); assert.equal(bad.body.error.code, 'AUTO_WRITE_NOT_ACTIVE');

    // C) 一次性「写完本章后暂停」+ 撤销：撤销后不暂停，全部写完
    const c = await prepare(env, { pacing: 'auto' });
    state.chapterDelayMs = 140;
    let r3 = await api(`/api/v1/projects/${c.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r3.status, 202);
    let sp = await api(`/api/v1/projects/${c.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: 'pause' } });
    assert.equal(sp.status, 200); assert.equal(sp.body.data.afterChapterAction, 'pause');
    const undo = await api(`/api/v1/projects/${c.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: null } });
    assert.equal(undo.status, 200); assert.equal(undo.body.data.afterChapterAction, null);
    const t3 = await waitForTask(api, r3.body.data.taskId, { timeoutMs: 25000 });
    assert.equal(t3.status, 'completed', JSON.stringify(t3.error));
    assert.deepEqual(t3.result.writtenChapterIds, c.cids);
    assert.equal(t3.result.stopReason, 'all-done'); assert.equal(t3.result.cancelled, false);

    // D) 一次性「写完本章后暂停」生效：active/paused，可继续（不清零本批计数）
    const d = await prepare(env, { pacing: 'auto' });
    state.chapterDelayMs = 140;
    let r4 = await api(`/api/v1/projects/${d.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r4.status, 202);
    sp = await api(`/api/v1/projects/${d.pid}/auto-write/stop-after-chapter`, { method: 'POST', body: { action: 'pause' } });
    assert.equal(sp.status, 200);
    await waitUntil(async () => { const x = await getSt(d.pid); return x.active && x.paused && x.stopReason === 'after-chapter-pause' && x.writtenChapterIds.length === 1; }, { timeoutMs: 15000, label: '一次性暂停生效' });
    s = await getSt(d.pid);
    assert.equal(s.afterChapterAction, null); assert.equal(s.batchWritten, 1); assert.equal(s.limitReached, false);
    const rs = await api(`/api/v1/projects/${d.pid}/auto-write/resume`, { method: 'POST', body: {} });
    assert.equal(rs.status, 200); assert.equal(rs.body.data.paused, false); assert.equal(rs.body.data.batchWritten, 1, '一次性暂停继续不清零本批计数');
    const t4 = await waitForTask(api, r4.body.data.taskId, { timeoutMs: 25000 });
    assert.deepEqual(t4.result.writtenChapterIds, d.cids);
    assert.equal(t4.result.stopReason, 'all-done');

    // E) 立即取消连写（中断当前生成）保留：stopReason=user-cancel，任务 completed，已写保留
    const e = await prepare(env, { pacing: 'auto' });
    state.chapterDelayMs = 300;
    let r5 = await api(`/api/v1/projects/${e.pid}/auto-write`, { method: 'POST', body: {} });
    assert.equal(r5.status, 202);
    await sleep(40);
    const cancel = await api(`/api/v1/projects/${e.pid}/auto-write/cancel`, { method: 'POST', body: {} });
    assert.equal(cancel.status, 200); assert.equal(cancel.body.data.cancelling, true);
    const t5 = await waitForTask(api, r5.body.data.taskId, { timeoutMs: 25000 });
    assert.equal(t5.status, 'completed', JSON.stringify(t5.error));
    assert.equal(t5.result.cancelled, true); assert.equal(t5.result.stopReason, 'user-cancel');
    s = await getSt(e.pid);
    assert.equal(s.active, false); assert.equal(s.stopReason, 'user-cancel'); assert.equal(s.cancelling, false);
  } finally { await env.closeAll(); }
});
