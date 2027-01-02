import test from 'node:test';
import assert from 'node:assert/strict';
import {
  startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask,
} from './helpers.mjs';
import { detectIntent, looksLikeWorkspaceEdit, parseToolResponse } from '../src/creation/chatService.js';

async function setup(preset = {}) {
  const creative = createCreativeMockHandler({ state: { ...preset } });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) } });
  return { ...ctx, mock, state: creative.state, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

function baseProject(overrides = {}) {
  return {
    title: '雾港来信', inspiration: '雾港邮局的女职员等一封迟到三年的信', genre: '悬疑', tags: ['港口', '旧物'],
    writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 800, ...overrides,
  };
}

async function makeProject(api, overrides = {}) {
  const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(seed.status, 201, JSON.stringify(seed.body));
  const r = await api('/api/v1/projects', { method: 'POST', body: baseProject(overrides) });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.data.project;
}

async function makeOutline(api, pid, { confirm = true } = {}) {
  const g = await api('/api/v1/projects/' + pid + '/outline/generate', { method: 'POST', body: {} });
  assert.equal(g.status, 202, JSON.stringify(g.body));
  const task = await waitForTask(api, g.body.data.taskId);
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  let r = await api('/api/v1/projects/' + pid + '/outline');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  let outline = r.body.data.outline;
  if (confirm) {
    r = await api('/api/v1/projects/' + pid + '/outline/confirm', { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    outline = r.body.data.outline;
  }
  return { outline, cids: outline.volumes.flatMap((v) => v.chapters.map((c) => c.id)) };
}

test('v0.5.2 单元：作品结构编辑消息路由到工具对话；工具协议解析容错', () => {
  // 改大纲/设定/人物/世界观 → tools（不再误判成写章节）
  assert.equal(detectIntent('把大纲改成一个新的结局'), 'tools');
  assert.equal(detectIntent('让男主在大纲里加一段身世伏笔'), 'tools');
  assert.equal(detectIntent('把第2章标题改成半枚船票'), 'tools');
  assert.equal(detectIntent('修改人物性格，让林晚更怕黑'), 'tools');
  assert.equal(detectIntent('改一下世界观设定，把时代换成民国'), 'tools');
  assert.equal(looksLikeWorkspaceEdit('在大纲的第 1 章后插入一章'), true);
  assert.equal(looksLikeWorkspaceEdit('把大纲里第3章删了'), true);
  // 既有正文意图保持不变
  assert.equal(detectIntent('根据大纲写下一章'), 'write_chapter');
  assert.equal(detectIntent('写第 3 章'), 'write_chapter');
  assert.equal(detectIntent('续写一段'), 'continue');
  assert.equal(detectIntent('润色一下'), 'polish');
  assert.equal(detectIntent('让周叙白更克制'), 'edit_custom');
  assert.equal(detectIntent('加一个雨夜反转'), 'edit_custom');
  assert.equal(detectIntent('改成第一人称'), 'edit_custom');
  assert.equal(detectIntent('这个设定你觉得怎么样'), 'reply');
  assert.equal(detectIntent('周叙白这个人物我喜欢'), 'reply');
  assert.equal(looksLikeWorkspaceEdit('这个设定你觉得怎么样'), false);
  assert.equal(looksLikeWorkspaceEdit('让周叙白更克制'), false);

  // 协议解析
  const p1 = parseToolResponse('{"tool":"outline_patch","args":{"chapterUpdates":[]}}');
  assert.equal(p1.kind, 'tool'); assert.equal(p1.tool, 'outline_patch'); assert.deepEqual(p1.args, { chapterUpdates: [] });
  const p2 = parseToolResponse('{"tool":"finish","args":{"reply":"已完成"}}');
  assert.equal(p2.kind, 'finish'); assert.equal(p2.reply, '已完成');
  const bt3 = String.fromCharCode(96).repeat(3);
  const p3 = parseToolResponse(bt3 + 'json\n{"tool":"outline_read","args":{}}\n' + bt3);
  assert.equal(p3.kind, 'tool'); assert.equal(p3.tool, 'outline_read');
  const p4 = parseToolResponse('这是普通的咨询回复，不是 JSON。');
  assert.equal(p4.kind, 'finish'); assert.ok(p4.reply.includes('咨询回复'));
  const p5 = parseToolResponse('{"tool":"outline_read"');
  assert.equal(p5.kind, 'invalid');
});

test('v0.5.2 API：collab 待确认大纲时，对话 AI 用工具改大纲成功且不自动确认；写下一章仍被拦', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await makeProject(api, { pacing: 'collab' });
    const pid = project.id;
    const { outline, cids } = await makeOutline(api, pid, { confirm: false });
    assert.ok(!outline.confirmedAt, '前置：大纲应处于待确认');
    const oldTitle = outline.volumes[0].chapters[1].title;

    state.chatToolScript = [
      { tool: 'outline_read', args: {} },
      { tool: 'outline_patch', args: { chapterUpdates: [{ id: cids[1], title: '半枚船票·改', goal: '拿到船票' }] } },
      { tool: 'finish', args: { reply: '已把第 2 章标题改为「半枚船票·改」，目标改为「拿到船票」。' } },
    ];
    let r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '把大纲第2章标题改成半枚船票·改，目标改成拿到船票' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const chat = r.body.data;
    assert.equal(chat.action, 'reply');
    assert.equal(chat.draft, null);
    assert.ok(!r.body.error, '不应再返回 OUTLINE_NOT_CONFIRMED');
    assert.equal(chat.tools.length, 2, '应执行 outline_read + outline_patch');
    assert.ok(chat.tools.every((t) => t.ok === true));
    assert.equal(chat.meta.requiresConfirm, true);
    assert.equal(chat.meta.confirmed, false);
    assert.equal(chat.meta.outlineChanged, true);
    assert.ok(chat.meta.changes.some((c) => c.includes('大纲：') && c.includes('半枚船票·改') && c.includes('第 2 章')), JSON.stringify(chat.meta.changes));
    assert.ok(chat.reply.includes('大纲已修改，请确认后再写正文'), chat.reply);
    assert.equal(chat.messages.assistant.meta.changes.length > 0, true);
    assert.equal(state.chapterCalls, 0, '改大纲不应调用章节生成');
    assert.equal(state.chatToolRounds, 3);
    assert.notEqual(oldTitle, '半枚船票·改');

    // 落盘：大纲已改、确认状态被清空（待确认）
    r = await api('/api/v1/projects/' + pid + '/outline');
    assert.equal(r.status, 200);
    const after = r.body.data.outline;
    assert.equal(after.volumes[0].chapters[1].id, cids[1]);
    assert.equal(after.volumes[0].chapters[1].title, '半枚船票·改');
    assert.equal(after.volumes[0].chapters[1].goal, '拿到船票');
    assert.equal(after.confirmedAt, null);

    // 消息 meta 持久化
    r = await api('/api/v1/projects/' + pid + '/messages?limit=50');
    const last = r.body.data.items.at(-1);
    assert.equal(last.role, 'assistant');
    assert.ok(Array.isArray(last.meta.changes) && last.meta.changes.some((c) => c.includes('半枚船票·改')));
    assert.equal(last.meta.toolCalls.length, 2);
    assert.equal(last.meta.requiresConfirm, true);

    // ② 待确认时明确要求写下一章 → 仍按原规则 409 OUTLINE_NOT_CONFIRMED，且不走工具
    const roundsBefore = state.chatToolRounds;
    r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '写下一章' } });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'OUTLINE_NOT_CONFIRMED');
    assert.equal(state.chapterCalls, 0);
    assert.equal(state.chatToolRounds, roundsBefore, '写章请求不应进入工具循环');
  } finally {
    await env.closeAll();
  }
});

test('v0.5.2 API：工具循环 读→改大纲→改故事圣经→最终回复 正确落盘、meta 记录、历史保留', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await makeProject(api, { pacing: 'collab' });
    const pid = project.id;
    const { outline, cids } = await makeOutline(api, pid, { confirm: false });
    const volTitle = outline.volumes[0].title;
    const ch1 = outline.volumes[0].chapters[0];
    let r = await api('/api/v1/projects/' + pid + '/story-bible');
    const bibleBefore = r.body.data.storyBible;
    const linBefore = bibleBefore.characters.find((c) => c.name === '林晚');
    assert.ok(linBefore, '前置：应有人物林晚');
    const historyBefore = (bibleBefore.history || []).length;
    const revBefore = Number(bibleBefore.revision) || 1;

    state.chatToolScript = [
      { tool: 'outline_read', args: {} },
      { tool: 'outline_patch', args: {
        volumeUpdates: [{ volumeIndex: 0, title: volTitle + '·改' }],
        insertChapters: [{ afterChapterId: cids[0], title: '旧钟停摆', goal: '发现旧钟停摆', keyEvent: '钟针自己走动', targetWords: 900 }],
        foreshadowingAdd: [{ content: '旧钟再次停摆', setup: '第 1 章', reveal: '第 3 章', status: 'planned' }],
        storyCore: { logline: '新的核心卖点' },
      } },
      { tool: 'bible_patch', args: {
        characterUpdates: [{ name: '林晚', identity: '邮局夜班职员' }],
        characterAdd: [{ name: '老邮差', role: '配角', identity: '退休邮差' }],
        worldPatch: { era: '民国' },
        timelineAdd: [{ time: '第1章 夜', event: '旧钟重新走动', chapter: 1 }],
        foreshadowingAdd: [{ content: '半枚船票' }],
        storyCore: { theme: '等待与归来' },
      } },
      { tool: 'finish', args: { reply: '已修改大纲并补充了故事圣经。' } },
    ];
    r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '先读大纲，把第一卷改名，在第1章后插入一章《旧钟停摆》，把林晚身份改成邮局夜班职员，加一个老邮差，世界观时代改成民国，并入故事圣经' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const chat = r.body.data;
    assert.equal(chat.action, 'reply');
    assert.equal(chat.tools.length, 3);
    assert.deepEqual(chat.tools.map((t) => t.tool), ['outline_read', 'outline_patch', 'bible_patch']);
    assert.ok(chat.tools.every((t) => t.ok === true), JSON.stringify(chat.tools));
    assert.equal(chat.meta.outlineChanged, true);
    assert.equal(chat.meta.bibleChanged, true);
    assert.equal(chat.meta.requiresConfirm, true);
    assert.ok(chat.meta.changes.some((c) => c.startsWith('大纲：') && c.includes('旧钟停摆')));
    assert.ok(chat.meta.changes.some((c) => c.startsWith('大纲：') && c.includes('旧钟再次停摆')));
    assert.ok(chat.meta.changes.some((c) => c.startsWith('故事圣经：') && c.includes('林晚')));
    assert.ok(chat.meta.changes.some((c) => c.startsWith('故事圣经：') && c.includes('老邮差')));
    assert.ok(chat.reply.includes('大纲已修改，请确认后再写正文'), chat.reply);
    assert.equal(state.chatToolRounds, 4);
    // 第二次模型调用已收到 outline_read 的工具结果；第四次已收到 bible_patch 结果
    const call2 = state.lastChatToolMessages[1];
    assert.ok(call2.some((m) => m.role === 'user' && m.content.startsWith('工具结果（outline_read）')), '工具结果应回灌给模型');
    assert.ok(call2.some((m) => m.role === 'user' && m.content.includes(cids[1])), '读大纲结果应含真实章节 id');
    const call4 = state.lastChatToolMessages[3];
    assert.ok(call4.some((m) => m.role === 'user' && m.content.startsWith('工具结果（bible_patch）')));

    // 大纲落盘
    r = await api('/api/v1/projects/' + pid + '/outline');
    const o2 = r.body.data.outline;
    assert.equal(o2.volumes[0].title, volTitle + '·改');
    assert.equal(o2.volumes[0].chapters.length, outline.volumes[0].chapters.length + 1);
    assert.equal(o2.volumes[0].chapters[0].id, cids[0]);
    assert.equal(o2.volumes[0].chapters[1].title, '旧钟停摆');
    assert.equal(o2.volumes[0].chapters[1].goal, '发现旧钟停摆');
    assert.equal(o2.volumes[0].chapters[1].keyEvent, '钟针自己走动');
    assert.equal(o2.volumes[0].chapters[1].targetWords, 900);
    assert.equal(o2.volumes[0].chapters[2].id, cids[1], '选中章节之后的原有章节 id 应保留');
    assert.equal(o2.storyCore.logline, '新的核心卖点');
    assert.ok(o2.foreshadowing.some((f) => f.content === '旧钟再次停摆'));
    assert.equal(o2.confirmedAt, null);

    // 故事圣经落盘（人物 id/历史保留）
    r = await api('/api/v1/projects/' + pid + '/story-bible');
    const bible2 = r.body.data.storyBible;
    assert.equal(bible2.storyCore.theme, '等待与归来');
    const lin2 = bible2.characters.find((c) => c.name === '林晚');
    assert.ok(lin2); assert.equal(lin2.id, linBefore.id); assert.equal(lin2.identity, '邮局夜班职员');
    assert.ok(bible2.characters.some((c) => c.name === '老邮差'));
    assert.equal(bible2.world.era, '民国');
    assert.ok((bible2.timeline || []).some((t) => t.event === '旧钟重新走动'));
    assert.ok((bible2.foreshadowing || []).some((f) => f.content === '半枚船票'));
    assert.ok((bible2.history || []).length > historyBefore, '应追加手动编辑历史');
    assert.ok((bible2.revision || 0) > revBefore);

    // 消息 meta 落盘
    r = await api('/api/v1/projects/' + pid + '/messages?limit=50');
    const last = r.body.data.items.at(-1);
    assert.equal(last.role, 'assistant');
    assert.deepEqual(last.meta.toolCalls.map((t) => t.tool), ['outline_read', 'outline_patch', 'bible_patch']);
    assert.ok(last.meta.changes.some((c) => c.includes('旧钟停摆')) && last.meta.changes.some((c) => c.includes('故事圣经：')));
    assert.equal(last.meta.changes.every((c) => typeof c === 'string'), true);
  } finally {
    await env.closeAll();
  }
});

test('v0.5.2 API：非法工具名/坏参数/不存在 id/未明确要求确认 都优雅失败（不 500、不改数据）', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await makeProject(api, { pacing: 'collab' });
    const pid = project.id;
    const { outline } = await makeOutline(api, pid, { confirm: false });
    let r = await api('/api/v1/projects/' + pid + '/story-bible');
    const bibleBefore = JSON.stringify(r.body.data.storyBible);

    state.chatToolScript = [
      { tool: 'outline_confirm', args: {} },
      { tool: 'delete_project', args: { projectId: pid } },
      { tool: 'outline_patch', args: { chapterUpdates: [{ id: 'c_not_exist', title: '不存在的章节' }] } },
      { tool: 'bible_patch', args: { characterUpdates: [{ id: 'ch_not_exist', identity: 'x' }] } },
      { tool: 'finish', args: { reply: '这次没有改成：工具提示参数或 id 无效，请确认后重试。' } },
    ];
    r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '调整一下大纲' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const chat = r.body.data;
    assert.equal(chat.action, 'reply');
    assert.equal(chat.tools.length, 4);
    assert.ok(chat.tools.every((t) => t.ok === false), JSON.stringify(chat.tools));
    assert.ok(chat.tools[0].summary.includes('仅当用户明确要求确认大纲'));
    assert.ok(chat.tools[1].summary.includes('未知工具'));
    assert.ok(chat.tools[2].summary.includes('找不到章节 id'));
    assert.ok(chat.tools[3].summary.includes('找不到人物'));
    assert.deepEqual(chat.meta.changes, []);
    assert.equal(chat.meta.outlineChanged, false);
    assert.equal(chat.meta.bibleChanged, false);
    assert.ok(chat.messages.assistant.meta.toolCalls.every((t) => t.ok === false && typeof t.summary === 'string'));

    // 数据未变
    r = await api('/api/v1/projects/' + pid + '/outline');
    assert.deepEqual(r.body.data.outline.volumes, outline.volumes);
    assert.equal(r.body.data.outline.confirmedAt, null);
    r = await api('/api/v1/projects/' + pid + '/story-bible');
    assert.equal(JSON.stringify(r.body.data.storyBible), bibleBefore);
    assert.equal(state.chatToolRounds, 5);

    // 坏参数（args 不是对象）也不 500
    state.chatToolScript = [
      { tool: 'outline_patch', args: ['not-an-object'] },
      { tool: 'finish', args: { reply: '参数格式不对，未做修改。' } },
    ];
    r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '修改大纲的章节标题' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.tools[0].ok, false);
    assert.ok(r.body.data.tools[0].summary.includes('args 必须是 JSON 对象'));
  } finally {
    await env.closeAll();
  }
});

test('v0.5.2 API：auto 模式修改大纲后保持自动确认；不追加待确认提醒', async () => {
  const env = await setup();
  const { api, state } = env;
  try {
    const project = await makeProject(api, { pacing: 'auto' });
    const pid = project.id;
    const { outline, cids } = await makeOutline(api, pid);
    const ch2 = outline.volumes[0].chapters[1];
    state.chatToolScript = [
      { tool: 'outline_read', args: {} },
      { tool: 'outline_patch', args: { chapterUpdates: [{ id: cids[1], goal: '新目标', endHook: '新钩子' }] } },
      { tool: 'finish', args: { reply: '已更新第 2 章的目标与章末钩子。' } },
    ];
    let r = await api('/api/v1/projects/' + pid + '/chat', { method: 'POST', body: { message: '把大纲第2章的目标改成新目标，章末钩子改成新钩子' } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const chat = r.body.data;
    assert.equal(chat.action, 'reply');
    assert.equal(chat.meta.requiresConfirm, false);
    assert.equal(chat.meta.confirmed, true);
    assert.equal(chat.reply.includes('请确认后再写正文'), false, chat.reply);
    r = await api('/api/v1/projects/' + pid + '/outline');
    const o2 = r.body.data.outline;
    assert.ok(o2.confirmedAt, 'auto 模式修改大纲后应保持自动确认');
    assert.equal(o2.volumes[0].chapters[1].goal, '新目标');
    assert.equal(o2.volumes[0].chapters[1].endHook, '新钩子');
    assert.ok(ch2);
  } finally {
    await env.closeAll();
  }
});
