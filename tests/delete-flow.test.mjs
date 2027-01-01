import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createCreativeMockHandler, startTestApp, waitForTask, sleep,
} from './helpers.mjs';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');

async function importTxt(api, text, filename) {
  const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(filename), {
    method: 'POST', body: Buffer.from(text, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.book.id;
}
async function exists(p) { try { await fsp.access(p); return true; } catch { return false; } }
async function setup({ delayOutline = false } = {}) {
  const creative = createCreativeMockHandler({ state: {} });
  const handler = async (rec, ctx2) => {
    if (delayOutline && rec.path === '/v1/chat/completions') {
      const sys = rec.body?.messages?.[0]?.content || '';
      if (sys.includes('你是一位小说策划')) await sleep(600);
    }
    return creative.handler(rec, ctx2);
  };
  const upstream = await startMockUpstream(handler, { state: creative.state });
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  return { ...ctx, state: creative.state, async closeAll() { await ctx.close().catch(() => {}); await upstream.close().catch(() => {}); } };
}

test('v0.3.1 删除书籍：整目录级联清理（原文件/chapters 独立 txt/档案/章节分析/会话/例句与向量），404 与运行中 409', async () => {
  const ctx = await setup();
  const { api, dataDir } = ctx;
  try {
    // 1) 完整分析后的书：删除后整目录与例句/向量全部消失
    const bookId = await importTxt(api, SAMPLE_TXT, '删除级联书.txt');
    const bookDir = path.join(dataDir, 'books', bookId);
    assert.equal(await exists(path.join(bookDir, 'chapters', 'index.json')), true, '导入即应生成 chapters/ 独立 txt 索引');
    assert.equal(await exists(path.join(bookDir, 'analysis-session.json')), true, '导入即应生成分析会话');
    let r = await api('/api/v1/books/' + bookId + '/analyze', { method: 'POST', body: { updateGlobal: false } });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    let task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
    assert.equal(task.status, 'completed', JSON.stringify(task.error));
    assert.equal(await exists(path.join(bookDir, 'profile.json')), true, '分析后应有口味档案');
    assert.equal(await exists(path.join(bookDir, 'chapter-analyses.json')), true, '分析后应有章节分析记录');
    let ex = await api('/api/v1/taste/examples?bookId=' + bookId + '&limit=200');
    assert.equal(ex.status, 200); assert.ok(ex.body.data.total >= 1, '分析后应有来自本书的例句');
    assert.ok(ex.body.data.items.some((e) => e.bookId === bookId), '例句应带 bookId');
    // 未删除前确认各目录存在
    const txtFiles = (await fsp.readdir(path.join(bookDir, 'chapters'))).filter((n) => n.endsWith('.txt'));
    assert.equal(txtFiles.length, 3, 'chapters/ 应有 3 个章节 txt');
    r = await api('/api/v1/books/' + bookId, { method: 'DELETE' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, { deleted: true, id: bookId });
    assert.equal(await exists(bookDir), false, '删除后书目录（含 chapters/、profile、analyses、session、source）不应残留');
    assert.equal((await api('/api/v1/books/' + bookId)).status, 404);
    ex = await api('/api/v1/taste/examples?bookId=' + bookId + '&limit=200');
    assert.equal(ex.status, 200);
    assert.equal(ex.body.data.total, 0, '删除书后口味例句与向量应一并清理');
    assert.equal((await api('/api/v1/books/' + bookId, { method: 'DELETE' })).status, 404, '再次删除返回 404');

    // 2) 分析进行中删除 → 409 ANALYSIS_IN_PROGRESS；取消后可删
    const busyBookId = await importTxt(api, SAMPLE_TXT, '运行中删除测试.txt');
    const busyDir = path.join(dataDir, 'books', busyBookId);
    ctx.state.tasteState.chapterDelayMs = 700;
    r = await api('/api/v1/books/' + busyBookId + '/analyze', { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const activeTaskId = r.body.data.taskId;
    const del = await api('/api/v1/books/' + busyBookId, { method: 'DELETE' });
    assert.equal(del.status, 409);
    assert.equal(del.body.error.code, 'ANALYSIS_IN_PROGRESS');
    assert.ok(del.body.error.message.includes('正在分析中'), '409 应给出中文可执行提示');
    assert.equal(await exists(busyDir), true, '409 时不应删除任何文件');
    const cancel = await api('/api/v1/tasks/' + activeTaskId + '/cancel', { method: 'POST', body: {} });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    await waitForTask(api, activeTaskId, { timeoutMs: 15000 });
    ctx.state.tasteState.chapterDelayMs = 0;
    const del2 = await api('/api/v1/books/' + busyBookId, { method: 'DELETE' });
    assert.equal(del2.status, 200, JSON.stringify(del2.body));
    assert.equal(await exists(busyDir), false, '取消分析后删除应清理整目录（含 chapters/ 与检查点）');
  } finally {
    await ctx.closeAll();
  }
});

test('v0.3.1 删除作品：整作品目录级联清理（章节/大纲/圣经/图片/版本等），404 与运行中 409', async () => {
  const ctx = await setup({ delayOutline: true });
  const { api, dataDir } = ctx;
  try {
    const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
    assert.equal(seed.status, 201, JSON.stringify(seed.body));
    const create = async (title) => {
      const r = await api('/api/v1/projects', { method: 'POST', body: { title, inspiration: '删除级联测试。', genre: '悬疑', tags: ['测试'], writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 2, chapterLength: 600 } });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      return r.body.data.project.id;
    };
    // 1) 含图片的作品：删除后项目目录（含 images/）不残留
    const pid = await create('删除级联作品');
    const pdir = path.join(dataDir, 'projects', pid);
    const img = await api('/api/v1/projects/' + pid + '/images?filename=cover.png&caption=' + encodeURIComponent('封面'), {
      method: 'POST', body: PNG_1X1, raw: true, headers: { 'Content-Type': 'image/png' },
    });
    assert.equal(img.status, 201, JSON.stringify(img.body));
    assert.equal(await exists(path.join(pdir, 'project.json')), true);
    assert.ok((await fsp.readdir(path.join(pdir, 'images'))).length >= 1, '作品目录 images/ 应有图片文件');
    let r = await api('/api/v1/projects/' + pid, { method: 'DELETE' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, { deleted: true, id: pid });
    assert.equal(await exists(pdir), false, '删除后作品目录（含 images/ 等）不应残留');
    assert.equal((await api('/api/v1/projects/' + pid)).status, 404);
    assert.equal((await api('/api/v1/projects/' + pid, { method: 'DELETE' })).status, 404, '再次删除返回 404');

    // 2) 大纲生成任务进行中删除 → 409；任务完成后可删
    const busyId = await create('运行中删除作品');
    const busyDir = path.join(dataDir, 'projects', busyId);
    r = await api('/api/v1/projects/' + busyId + '/outline/generate', { method: 'POST', body: {} });
    assert.equal(r.status, 202, JSON.stringify(r.body));
    const activeTaskId = r.body.data.taskId;
    const del = await api('/api/v1/projects/' + busyId, { method: 'DELETE' });
    assert.equal(del.status, 409);
    assert.ok(['PROJECT_BUSY', 'AUTO_WRITE_IN_PROGRESS'].includes(del.body.error.code), JSON.stringify(del.body.error));
    assert.ok(del.body.error.message.includes('正在'), '409 应给出中文可执行提示');
    assert.equal(await exists(busyDir), true, '409 时不应删除作品目录');
    await waitForTask(api, activeTaskId, { timeoutMs: 15000 });
    const del2 = await api('/api/v1/projects/' + busyId, { method: 'DELETE' });
    assert.equal(del2.status, 200, JSON.stringify(del2.body));
    assert.equal(await exists(busyDir), false, '任务结束后删除应清理整个作品目录（含大纲等）');
  } finally {
    await ctx.closeAll();
  }
});
