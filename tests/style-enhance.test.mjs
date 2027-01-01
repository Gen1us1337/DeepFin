import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SAMPLE_TXT, modelEnv, startMockUpstream, createCreativeMockHandler, startTestApp, waitForTask, silentLogger,
} from './helpers.mjs';
import { retrieveExamples, formatExamplesForPrompt, buildPovStylesContext } from '../src/creation/context.js';
import { computeStyleMetrics } from '../src/taste/styleMetrics.js';

async function setup() {
  const creative = createCreativeMockHandler({ state: {} });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) }, logger: silentLogger });
  return { ...ctx, mock, state: creative.state, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

async function seedAnalyzedBook(ctx) {
  const { api } = ctx;
  const imp = await api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信.txt'), {
    method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
  assert.equal(imp.status, 201, JSON.stringify(imp.body));
  const bookId = imp.body.data.book.id;
  const r = await api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  const task = await waitForTask(api, r.body.data.taskId, { timeoutMs: 30000 });
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  return bookId;
}

async function newProject(ctx, { profileIds, instructions = {} } = {}) {
  const { api } = ctx;
  const r = await api('/api/v1/projects', {
    method: 'POST',
    body: { title: '文风测试作品', inspiration: '测试 S3/S4/S5/S6。', genre: '悬疑', tags: ['港口'], writingMode: 'original', pacing: 'collab', profileIds, plannedChapters: 2, chapterLength: 600, ...instructions },
  });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pid = r.body.data.project.id;
  const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
  const gt = await waitForTask(api, g.body.data.taskId);
  assert.equal(gt.status, 'completed', JSON.stringify(gt.error));
  const outline = (await api(`/api/v1/projects/${pid}/outline`)).body.data.outline;
  const cids = outline.volumes.flatMap((v) => v.chapters.map((c) => c.id));
  const c = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
  assert.equal(c.status, 200);
  return { pid, cids };
}

// ---------------------------------------------------------------------------
// 单元：S3 同场景优先检索 + 格式 + S6 口吻上下文匹配
// ---------------------------------------------------------------------------
test('S3 retrieveExamples：同场景优先（≥2 条即止）、不足时通用补齐不重复；formatExamplesForPrompt 带场景前缀', async () => {
  const calls = [];
  const fake = {
    async search(args) {
      calls.push(args);
      if (args.sceneType === '对话') {
        return { items: [{ id: 'a', text: '同场景一', sceneType: '对话', kind: 'chapter', type: '对话' }, { id: 'b', text: '同场景二', sceneType: '对话', kind: 'chapter', type: '对话' }], mode: 'local' };
      }
      return { items: [{ id: 'a', text: '同场景一', sceneType: '对话' }, { id: 'c', text: '通用一', sceneType: '其他' }, { id: 'd', text: '通用二', sceneType: '氛围' }], mode: 'local' };
    },
  };
  let r = await retrieveExamples({ exampleSearch: fake, query: '对话 场景', limit: 4, sceneType: '对话' });
  assert.equal(calls.length, 1, '同场景已够 2 条时不再做通用检索');
  assert.equal(calls[0].sceneType, '对话');
  assert.equal(r.items.length, 2); assert.equal(r.sceneTypeMatched, 2); assert.equal(r.sceneTypeApplied, '对话');
  assert.ok(r.items.every((i) => i.sceneType === '对话'));
  // v0.5.0：例句格式改为短标签锚点 [对话]/[叙述]（去掉场景·文风鉴赏格式）
  assert.ok(formatExamplesForPrompt(r.items).includes('[对话]'));

  // 同场景不足 2 条 → 通用补齐（不重复同一 id）
  calls.length = 0;
  const fake2 = {
    async search(args) {
      calls.push(args);
      if (args.sceneType === '打斗') return { items: [{ id: 'x', text: '打斗一', sceneType: '打斗' }], mode: 'local' };
      return { items: [{ id: 'x', text: '打斗一', sceneType: '打斗' }, { id: 'y', text: '通用一', sceneType: '其他' }, { id: 'z', text: '通用二', sceneType: '氛围' }, { id: 'w', text: '通用三', sceneType: '其他' }], mode: 'local' };
    },
  };
  r = await retrieveExamples({ exampleSearch: fake2, query: '打斗', limit: 4, sceneType: '打斗' });
  assert.equal(calls.length, 2); assert.equal(calls[1].sceneType, undefined);
  assert.deepEqual(r.items.map((i) => i.id), ['x', 'y', 'z', 'w']);
  assert.equal(r.sceneTypeMatched, 1);
  // 无 sceneType：只做一次通用检索
  calls.length = 0;
  r = await retrieveExamples({ exampleSearch: fake, query: 'q', limit: 4 });
  assert.equal(calls.length, 1); assert.equal(calls[0].sceneType, undefined);
  // 空查询不调用
  calls.length = 0;
  r = await retrieveExamples({ exampleSearch: fake, query: '   ', limit: 4, sceneType: '对话' });
  assert.equal(calls.length, 0); assert.deepEqual(r.items, []);
});

test('S6 buildPovStylesContext：仅当当前章/大纲/要求提到档案里的视角或角色名才注入', async () => {
  const bookStore = {
    async getProfile() {
      return {
        povStyles: [
          { name: '林晚', type: 'character', description: '克制、简短、嘴硬。', examples: [{ text: '退信都在，别的我忘了。', source: '第 2 章' }] },
          { name: '周叙白', type: 'character', description: '迟疑、话少。', examples: [{ text: '那就从退信开始看。', source: '第 2 章' }] },
          { name: '第一人称', type: 'pov', description: '以「我」叙述。', examples: [{ text: '我至今记得那天的雾。', source: '第 1 章' }] },
        ],
      };
    },
  };
  const project = { profileIds: ['book_1'] };
  let text = await buildPovStylesContext({ project, chapter: { title: '雾起', goal: '让周叙白面对被搁置的旧事', keyEvent: '' }, userRequest: '', bookStore });
  assert.ok(text.includes('【视角 / 角色口吻参照'));
  assert.ok(text.includes('角色口吻·周叙白') && text.includes('迟疑、话少。') && text.includes('那就从退信开始看。'));
  assert.ok(!text.includes('林晚') && !text.includes('第一人称'), '未提到的口吻不应注入');
  // 用户要求里提到 → 注入
  const t2 = await buildPovStylesContext({ project, chapter: { title: '归航', goal: '过渡', keyEvent: '' }, userRequest: '用第一人称写这一章', bookStore });
  assert.ok(t2.includes('叙述视角·第一人称'));
  // 都没提到 → ''
  const t3 = await buildPovStylesContext({ project, chapter: { title: '归航', goal: '过渡', keyEvent: '海面平静' }, userRequest: '', bookStore });
  assert.equal(t3, '');
  // 未引用任何单书档案 → ''
  const t4 = await buildPovStylesContext({ project: { profileIds: ['global'] }, chapter: { title: '林晚', goal: '林晚' }, userRequest: '林晚', bookStore });
  assert.equal(t4, '');
  // 只有 global 或空 → ''
  assert.equal(await buildPovStylesContext({ project: { profileIds: [] }, chapter: {}, userRequest: 'x', bookStore }), '');
});

// ---------------------------------------------------------------------------
// E2E：S5 贴合度（自动评估开关、手动重评、LLM 失败降级、不影响正文）+ S4 套路词约束
// ---------------------------------------------------------------------------
test('S5/S4：styleFit 开关默认关；开启后生成/改写自动评估（style.fit 任务、只写 chapter.styleFit）；关闭后不调用；手动重评与 LLM 失败降级；润色提示附带套路词约束', async () => {
  const ctx = await setup();
  const { api, state } = ctx;
  try {
    let st = (await api('/api/v1/settings')).body.data.settings;
    assert.equal(st.analysis.styleFit, false, 'S5 默认关闭');
    assert.ok(st.taskModels['style.fit'], 'style.fit 任务已注册');
    const bookId = await seedAnalyzedBook(ctx);
    const { pid, cids } = await newProject(ctx, { profileIds: [bookId] });
    const cid = cids[0];
    // 默认关闭：生成章节 → 不调用 style.fit，无 styleFit 字段
    let r = await api(`/api/v1/projects/${pid}/chapters/${cid}/generate`, { method: 'POST', body: { action: 'generate', instructions: '写林晚在邮局整理退信' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(state.tasteState.styleFitCalls || 0, 0, '关闭时不应调用 style.fit');
    assert.equal(r.body.data.chapter.styleFit ?? null, null);
    assert.equal(r.body.data.styleFit, undefined);
    let ch = (await api(`/api/v1/projects/${pid}/chapters/${cid}`)).body.data.chapter;
    const originalContent = ch.content;
    assert.ok(originalContent.includes('雾'), '正文已生成');
    // S4：套路词扫描（当前词表）
    r = await api('/api/v1/settings', { method: 'PUT', body: { analysis: { styleFit: true, clicheWords: ['瞳孔骤缩', '嘴角勾起一抹', '雾', '旧钟'] } } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const cl = (await api(`/api/v1/projects/${pid}/chapters/${cid}/cliches`)).body.data;
    assert.ok(cl.total >= 2); assert.ok(cl.hits.some((h) => h.word === '雾') && cl.hits.some((h) => h.word === '旧钟'));
    assert.equal(cl.hits.find((h) => h.word === '瞳孔骤缩'), undefined);
    // 开启 S5：重写（润色）→ 自动评估
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/generate`, { method: 'POST', body: { action: 'polish', instructions: '去 AI 腔，保持原意' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(state.tasteState.styleFitCalls, 1, '开启后改写自动触发一次 style.fit');
    const fit = r.body.data.styleFit;
    assert.ok(fit && Number.isFinite(fit.score) && fit.score >= 0 && fit.score <= 100);
    assert.ok(Number.isFinite(fit.localScore)); assert.equal(fit.llmScore, 76, 'LLM 评审分数来自 style.fit 请求');
    assert.ok(fit.score === Math.round((fit.localScore + fit.llmScore) / 2), '综合分 = 本地与 LLM 各 50%');
    assert.ok(Array.isArray(fit.reasons) && fit.reasons.length >= 1 && fit.reasons.length <= 3);
    assert.equal(fit.baseline, 'book', '引用了带 styleMetrics 的口味档案 → 以它为文风目标');
    assert.ok(fit.model && fit.at); assert.ok(fit.subScores && fit.subScores.sentence);
    // style.fit 提示词：走 styl.fit 任务，包含文风目标/硬指标/本章正文
    assert.ok(state.tasteState.lastStyleFitPrompts[0].user.includes('【本书文风目标】'));
    assert.ok(state.tasteState.lastStyleFitPrompts[0].user.includes('【本章正文】'));
    assert.ok(state.tasteState.lastStyleFitPrompts[0].user.includes('雾从港口漫上来'));
    // 持久化：GET 章节带 styleFit；正文与版本不受影响（仅新增版本，内容为润色结果）
    ch = (await api(`/api/v1/projects/${pid}/chapters/${cid}`)).body.data.chapter;
    assert.equal(ch.styleFit.score, fit.score);
    assert.equal(ch.styleFit.llmScore, 76);
    // S4：润色提示词自动附带「避免套路词」约束（命中词 + 词表项）
    const polishPrompt = state.lastEditPrompts[state.lastEditPrompts.length - 1].user;
    assert.ok(polishPrompt.includes('【避免套路词 / AI 腔】'), '润色提示应附带套路词约束');
    assert.ok(polishPrompt.includes('雾') && polishPrompt.includes('旧钟') && polishPrompt.includes('瞳孔骤缩'));
    // 关闭 S5 后再润色：不调用 style.fit，旧评分被清除
    r = await api('/api/v1/settings', { method: 'PUT', body: { analysis: { styleFit: false } } });
    assert.equal(r.status, 200);
    const callsBefore = state.tasteState.styleFitCalls;
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/generate`, { method: 'POST', body: { action: 'polish', instructions: '再润色一次' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(state.tasteState.styleFitCalls, callsBefore, '关闭后不再自动评估');
    ch = (await api(`/api/v1/projects/${pid}/chapters/${cid}`)).body.data.chapter;
    assert.equal(ch.styleFit ?? null, null, '正文改写后旧评分失效');
    // 手动重评（关闭时也可手动触发）：LLM + 本地
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/style-fit`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(state.tasteState.styleFitCalls, callsBefore + 1);
    assert.equal(r.body.data.styleFit.llmScore, 76);
    ch = (await api(`/api/v1/projects/${pid}/chapters/${cid}`)).body.data.chapter;
    assert.equal(ch.styleFit.score, r.body.data.styleFit.score);
    // 手动重评 + LLM 失败 → 仍返回本地评分并记录 llmError
    state.tasteState.styleFitFail = true;
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/style-fit`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.styleFit.llmScore, null);
    assert.ok(r.body.data.styleFit.llmError && r.body.data.styleFit.llmError.code);
    assert.equal(r.body.data.styleFit.score, r.body.data.styleFit.localScore);
    state.tasteState.styleFitFail = false;
    // 无正文章节 → 手动评估 400
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[1]}/style-fit`, { method: 'POST', body: {} });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    // 未知字段拒绝
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/style-fit`, { method: 'POST', body: { bogus: 1 } });
    assert.equal(r.status, 400);
  } finally {
    await ctx.closeAll();
  }
});

// ---------------------------------------------------------------------------
// E2E：S3 同场景例句进入写作提示词；S6 口吻档案按本章人物注入；无档案时不注入
// ---------------------------------------------------------------------------
test('S3/S6：写作上下文按本章大纲/要求推断场景并优先检索同场景例句；口吻档案按大纲人物注入；未引用口味档案时不注入', async () => {
  const ctx = await setup();
  const { api, state } = ctx;
  try {
    const bookId = await seedAnalyzedBook(ctx);
    // 参考书例句库：至少 2 条「对话」场景（来自逐章记录 tag / sceneType）
    const ex = (await api(`/api/v1/taste/examples?bookId=${bookId}&sceneType=${encodeURIComponent('对话')}&limit=50`)).body.data;
    assert.ok(ex.total >= 2, `应有 ≥2 条对话场景例句，实际 ${ex.total}`);
    // 例句检索接口按 sceneType 过滤
    const found = (await api(`/api/v1/taste/examples/search?q=${encodeURIComponent('信 退信')}&sceneType=${encodeURIComponent('对话')}&limit=20`)).body.data;
    assert.equal(found.status ?? 200, 200);
    assert.ok(found.total >= 1 && found.items.every((i) => i.sceneType === '对话'));

    const { pid, cids } = await newProject(ctx, { profileIds: [bookId] });
    const cid = cids[0];
    // 要求含「对话」→ 推断场景=对话 → 优先同场景例句；大纲含「林晚」→ 注入林晚口吻
    let r = await api(`/api/v1/projects/${pid}/chapters/${cid}/generate`, { method: 'POST', body: { action: 'generate', instructions: '写林晚与周叙白在邮局的对话' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let prompt = state.lastChapterPrompts[state.lastChapterPrompts.length - 1].user;
    assert.ok(prompt.includes('检索到的口味例句'), '应包含例句段');
    assert.ok(prompt.includes('[对话]'), '应优先注入对话场景例句（短标签锚点 [对话]）');
    assert.ok(prompt.includes('【视角 / 角色口吻参照') && prompt.includes('角色口吻·林晚'), 'S6：大纲含林晚应注入其口吻');
    assert.ok(prompt.includes('克制、简短、嘴硬') && prompt.includes('例句：') && prompt.includes('—— 第 1 章'), 'S6：口吻描述与逐字例句应进入提示词');
    assert.equal(r.body.data.meta.sceneType, '对话');
    assert.ok(r.body.data.meta.examplesSceneTypeMatched >= 2, `同场景命中应 ≥2，实际 ${r.body.data.meta.examplesSceneTypeMatched}`);
    assert.equal(r.body.data.meta.povStylesInjected, true);

    // 只引用全局画像的项目（没有视角/角色口吻档案）：不注入口吻、不报错
    const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
    assert.equal(seed.status, 201, JSON.stringify(seed.body));
    const p2 = await newProject(ctx, { profileIds: ['global'] });
    r = await api(`/api/v1/projects/${p2.pid}/chapters/${p2.cids[0]}/generate`, { method: 'POST', body: { action: 'generate', instructions: '写林晚整理退信' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    prompt = state.lastChapterPrompts[state.lastChapterPrompts.length - 1].user;
    assert.ok(!prompt.includes('【视角 / 角色口吻参照'), '未引用口味档案时不应注入口吻');
    assert.equal(r.body.data.meta.povStylesInjected, false);
    // 要求含「打斗」但例句库没有打斗场景 → 回退通用检索（仍能注入例句，且不全是打斗场景）
    const r3 = await api(`/api/v1/projects/${pid}/chapters/${cid}/generate`, { method: 'POST', body: { action: 'generate', instructions: '写码头上的打斗' } });
    assert.equal(r3.status, 200, JSON.stringify(r3.body));
    assert.equal(r3.body.data.meta.sceneType, '打斗');
    assert.equal(r3.body.data.meta.examplesSceneTypeMatched, 0, '没有打斗场景例句时回退通用');
    assert.ok(r3.body.data.meta.examplesUsed >= 1, '回退后仍应有例句');
  } finally {
    await ctx.closeAll();
  }
});
