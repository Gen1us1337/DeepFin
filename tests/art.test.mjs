import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask,
} from './helpers.mjs';
import { readImageDimensions } from '../src/creation/projectImages.js';

const ICON_PATH = new URL('../build/icon.png', import.meta.url);
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');
const PNG_1X1_NO_BRACE = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');

function multipart(fields = {}, file = null, boundary = '----deepfinArtBoundary') {
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  if (file) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field || 'file'}"; filename="${file.filename || 'file.bin'}"\r\nContent-Type: ${file.contentType || 'application/octet-stream'}\r\n\r\n`));
    parts.push(file.data);
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

async function setup(envOverride) {
  const creative = createCreativeMockHandler({ state: {} });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const env = envOverride !== undefined ? envOverride : { ...modelEnv(mock) };
  const ctx = await startTestApp({ env });
  return { ...ctx, mock, state: creative.state, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

async function newProject(api, overrides = {}, { withOutline = true } = {}) {
  const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(seed.status, 201);
  const r = await api('/api/v1/projects', { method: 'POST', body: { title: '画图工坊测试作品', inspiration: '在雾港码头上，把人物的瞬间画下来。', genre: '悬疑', tags: ['港口'], writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 600, ...overrides } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pid = r.body.data.project.id;
  if (!withOutline) return { pid, cids: [], outline: null, characters: [] };
  const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
  assert.equal(g.status, 202, JSON.stringify(g.body));
  const task = await waitForTask(api, g.body.data.taskId);
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  const outline = (await api(`/api/v1/projects/${pid}/outline`)).body.data.outline;
  const cids = outline.volumes.flatMap((v) => v.chapters.map((c) => c.id));
  const conf = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
  assert.equal(conf.status, 200);
  const chars = (await api(`/api/v1/projects/${pid}/characters`)).body.data.characters;
  return { pid, cids, outline, characters: chars };
}

test('画图工坊 · 画风预设与作品默认画风：预设含二次元/常见风格；默认画风设置、持久化、校验与清除', async () => {
  const t = await setup();
  try {
    const { api } = t;
    const presets = await api('/api/v1/art/style-presets');
    assert.equal(presets.status, 200);
    const data = presets.body.data;
    assert.deepEqual(data.groups.map((g) => g.id), ['anime', 'common']);
    const animeNames = data.groups[0].presets.map((p) => p.name);
    for (const n of ['国风二次元', '日系二次元', '赛璐璐', '厚涂二次元', '韩系半厚涂', '二次元立绘']) assert.ok(animeNames.includes(n), `缺少二次元预设 ${n}`);
    const commonNames = data.groups[1].presets.map((p) => p.name);
    for (const n of ['水墨', '国风工笔', '写实摄影', '水彩', '油画', '像素', '赛博朋克', '暗黑幻想', '绘本']) assert.ok(commonNames.includes(n), `缺少常见预设 ${n}`);
    assert.ok(data.presets.every((p) => p.id && p.name && typeof p.prompt === 'string' && p.prompt.length > 20 && p.groupLabel));
    assert.deepEqual(data.aspects.map((a) => a.id), ['portrait', 'square', 'landscape']);
    assert.equal(data.aspects[0].size, '1024x1536');

    const { pid } = await newProject(api, {}, { withOutline: false });
    const before = (await api(`/api/v1/projects/${pid}`)).body.data.project;
    assert.equal(before.artStyle, null, '新作品默认画风应为 null');

    const set = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body: { stylePreset: 'anime-jp', stylePrompt: '柔和的青蓝色调，保留胶片颗粒' } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const style = set.body.data.artStyle;
    assert.equal(style.presetId, 'anime-jp'); assert.equal(style.presetName, '日系二次元');
    assert.ok(style.presetPrompt.includes('日系二次元'));
    assert.equal(style.stylePrompt, '柔和的青蓝色调，保留胶片颗粒');
    assert.ok(style.style.includes('日系二次元') && style.style.includes('自定义'));
    assert.equal(set.body.data.project.artStyle.presetId, 'anime-jp');
    const persisted = (await api(`/api/v1/projects/${pid}`)).body.data.project;
    assert.equal(persisted.artStyle.presetId, 'anime-jp', '默认画风应持久化在 project.json');
    assert.ok(persisted.artStyle.updatedAt);

    // 仅提示词（无预设）也是合法默认画风；按名称亦可解析
    const set2 = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body: { stylePrompt: '只用淡彩，留白很多' } });
    assert.equal(set2.status, 200);
    assert.equal(set2.body.data.artStyle.presetId, null);
    assert.equal(set2.body.data.artStyle.style, '自定义：只用淡彩，留白很多');
    const set3 = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body: { stylePreset: '水墨' } });
    assert.equal(set3.status, 200); assert.equal(set3.body.data.artStyle.presetId, 'ink');

    for (const [body, label] of [
      [{ stylePreset: 'no-such-style' }, '未知预设'],
      [{ stylePrompt: 'x'.repeat(501) }, '提示词过长'],
      [{ foo: 1 }, '未知字段'],
      [{}, '空 patch'],
      [{ stylePreset: 123 }, '类型错误'],
    ]) {
      const r = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body });
      assert.equal(r.status, 400, `${label} 应 400：${JSON.stringify(r.body).slice(0, 120)}`);
      assert.equal(r.body.error.code, 'VALIDATION_ERROR');
    }
    const cleared = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body: { stylePreset: null, stylePrompt: '' } });
    assert.equal(cleared.status, 200); assert.equal(cleared.body.data.artStyle, null);
    assert.equal((await api(`/api/v1/projects/${pid}`)).body.data.project.artStyle, null);
    assert.equal((await api('/api/v1/projects/p_missing/art-style', { method: 'PUT', body: { stylePreset: 'ink' } })).status, 404);
  } finally { await t.closeAll(); }
});

test('画图工坊 · 画面情节描述：人物+章节+补充想法、自由创作具体化、校验与未配置引导', async () => {
  const t = await setup();
  try {
    const { api, state } = t;
    const { pid, cids, characters } = await newProject(api);
    assert.equal(characters.length, 2);
    const char = characters[0];
    // 写一点章节正文，作为「参考章节」
    const put = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`, { method: 'PUT', body: { content: '雾从港口漫上来，林晚把退信码齐，压在旧钟下面。\n\n铜铃响了两声。' } });
    assert.equal(put.status, 200, JSON.stringify(put.body));

    const hint = '站在雾港码头回望，手里捏着一封退信';
    const r = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { characterId: char.id, chapterId: cids[0], hint } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const d = r.body.data;
    assert.ok(d.sceneDescription.length >= 40 && d.sceneDescription.length <= 300, `描述长度应适中：${d.sceneDescription.length}`);
    assert.ok(d.sceneDescription.includes('林晚'), '描述应围绕所选人物');
    assert.equal(d.freeform, false); assert.equal(d.characterId, char.id); assert.equal(d.chapterId, cids[0]);
    assert.ok(d.model, '应返回模型名');
    assert.equal(state.sceneCalls, 1);
    const prompt = state.lastScenePrompts[0].user;
    assert.ok(prompt.includes('人物设定') && prompt.includes('林晚'), '场景描述提示词应包含人物设定');
    assert.ok(prompt.includes('外貌特征') && prompt.includes('橡皮筋'), '提示词应包含人物外貌');
    assert.ok(prompt.includes('分章大纲') || prompt.includes('核心卖点'), '提示词应包含作品大纲');
    assert.ok(prompt.includes('参考章节') && prompt.includes('雾从港口漫上来'), '提示词应包含参考章节正文');
    assert.ok(prompt.includes('用户补充想法') && prompt.includes(hint), '提示词应包含用户补充想法');
    assert.ok(state.lastScenePrompts[0].sys.includes('80~200 字'));

    // 不带章节与补充想法（按人物+大纲发挥）
    const r2 = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { characterId: char.id } });
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.ok(r2.body.data.sceneDescription.length >= 40);
    assert.ok(state.lastScenePrompts[1].user.includes('（无，请结合人物设定与大纲'));

    // 自由创作：只把用户描述写得更具体（不需要人物）
    const freeText = '雨夜霓虹下的少女撑着透明的伞，校服外套被风吹起';
    const rf = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { freeform: true, hint: freeText } });
    assert.equal(rf.status, 200, JSON.stringify(rf.body));
    assert.equal(rf.body.data.freeform, true); assert.equal(rf.body.data.characterId, null);
    assert.ok(rf.body.data.sceneDescription.includes('雨夜霓虹下的少女'), '自由创作应保留用户描述的核心内容');
    assert.ok(rf.body.data.sceneDescription.length > freeText.length + 10, '应把描述写得更具体');
    const freePrompt = state.lastScenePrompts[2].user;
    assert.ok(freePrompt.includes('自由创作') && freePrompt.includes(freeText));
    assert.ok(!freePrompt.includes('【人物设定】'), '自由创作不应带人物设定');
    assert.equal(state.sceneCalls, 3);

    // 校验错误
    for (const [body, status, code, label] of [
      [{ freeform: true }, 400, 'VALIDATION_ERROR', '自由创作缺少描述'],
      [{ freeform: true, hint: '   ' }, 400, 'VALIDATION_ERROR', '自由创作空白描述'],
      [{ freeform: true, characterId: char.id, hint: 'x' }, 400, 'VALIDATION_ERROR', '自由创作带人物'],
      [{ hint: 'x'.repeat(901) }, 400, 'VALIDATION_ERROR', 'hint 超长'],
      [{ characterId: 'ch_missing' }, 404, 'CHARACTER_NOT_FOUND', '人物不存在'],
      [{ chapterId: 'ch_missing' }, 404, 'CHAPTER_NOT_FOUND', '章节不存在'],
      [{ bogus: 1 }, 400, 'VALIDATION_ERROR', '未知字段'],
      [{ hint: 123 }, 400, 'VALIDATION_ERROR', 'hint 类型错误'],
    ]) {
      const e = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body });
      assert.equal(e.status, status, `${label} 状态码：${JSON.stringify(e.body).slice(0, 120)}`);
      assert.equal(e.body.error.code, code, label);
    }
    const before = state.sceneCalls;
    const noPid = await api('/api/v1/projects/p_missing/scene-description', { method: 'POST', body: { freeform: true, hint: 'x' } });
    assert.equal(noPid.status, 404); assert.equal(state.sceneCalls, before, '参数/资源错误不应调用模型');
  } finally { await t.closeAll(); }

  // 文本模型未配置：明确引导（MODEL_NOT_CONFIGURED），不伪造描述
  const t2 = await setup({});
  try {
    const { pid } = await newProject(t2.api, {}, { withOutline: false });
    const r = await t2.api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { freeform: true, hint: '雨夜里的港口' } });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'MODEL_NOT_CONFIGURED');
  } finally { await t2.closeAll(); }
});

test('画图工坊 · 生成图片：人物/自由创作、画风（用户提示词优先+预设）、默认画风、宽高解析、人物形象图联动、错误路径', async () => {
  const t = await setup();
  try {
    const { api, state } = t;
    const { pid, characters } = await newProject(api);
    const char = characters[0];
    const scene = '林晚站在雾港码头的旧钟下回望，手里捏着一封泛黄退信，海雾漫过脚边';

    // 1) 人物画图 + 二次元预设 + 自定义画风词 + 竖图
    const r = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { characterId: char.id, sceneDescription: scene, stylePreset: 'anime-jp', stylePrompt: '柔和的青蓝色调，胶片颗粒', caption: '雾港回望', aspect: 'portrait' } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const out = r.body.data; const img = out.image;
    assert.equal(img.type, 'generated'); assert.equal(img.source, 'gallery'); assert.equal(img.characterId, char.id);
    assert.equal(img.caption, '雾港回望'); assert.equal(img.sceneDescription, scene);
    assert.equal(img.stylePresetId, 'anime-jp'); assert.equal(img.styleName, '日系二次元');
    assert.equal(img.stylePrompt, '柔和的青蓝色调，胶片颗粒');
    assert.ok(img.style.includes('日系二次元') && img.style.includes('自定义：柔和的青蓝色调'));
    assert.equal(img.width, 256, '应解析生成图片宽度'); assert.equal(img.height, 256, '应解析生成图片高度');
    assert.equal(img.aspect, 'portrait'); assert.equal(img.freeform, false);
    assert.equal(img.model, 'image-main'); assert.ok(img.prompt && img.prompt.length > 60);
    assert.ok(img.url.startsWith(`/api/v1/projects/${encodeURIComponent(pid)}/media/`));
    assert.equal(out.meta.size, '1024x1536'); assert.equal(out.meta.fallbackUsed, false);
    assert.equal(state.imageCalls, 1); assert.equal(state.imageSizes[0], '1024x1536');
    const sent = state.lastImagePrompts[0].prompt;
    assert.ok(sent.includes(scene), '最终提示词应包含画面情节描述');
    const idxScene = sent.indexOf(scene);
    const idxUserStyle = sent.indexOf('柔和的青蓝色调，胶片颗粒');
    const idxPreset = sent.indexOf('日系二次元动画风格');
    assert.ok(idxScene >= 0 && idxUserStyle > idxScene, '用户自定义画风应在场景描述之后');
    assert.ok(idxPreset > idxUserStyle, '用户自定义画风提示词应排在预设画风之前（用户优先）');
    assert.ok(sent.includes('橡皮筋') || sent.includes('旧灰大衣'), '最终提示词应带人物外貌设定（按所选人物）');
    assert.ok(sent.includes('画面中不要出现任何文字'), '应带禁文字约束');
    assert.ok(state.lastImagePrompts[0].negative.includes('水印'));
    // 图片真实落盘可读
    const media = await fetch(`${t.base}${img.url}`);
    assert.equal(media.status, 200);
    assert.equal(media.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await media.arrayBuffer());
    assert.equal(bytes.length, img.bytes);

    // 2) 自由创作 + 横图 + 赛博朋克
    const rf = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '雨夜霓虹下的少女撑着透明的伞', stylePreset: 'cyber', freeform: true, aspect: 'landscape' } });
    assert.equal(rf.status, 201, JSON.stringify(rf.body));
    const fi = rf.body.data.image;
    assert.equal(fi.characterId, null); assert.equal(fi.freeform, true); assert.equal(fi.source, 'gallery');
    assert.equal(fi.styleName, '赛博朋克'); assert.equal(fi.caption, '自由创作·插画');
    assert.equal(state.imageSizes[1], '1536x1024');
    assert.ok(state.lastImagePrompts[1].prompt.includes('雨夜霓虹下的少女') && state.lastImagePrompts[1].prompt.includes('霓虹灯光'));
    assert.ok(!state.lastImagePrompts[1].prompt.includes('人物设定：'), '自由创作的提示词不应带人物设定');

    // 3) 未显式指定画风 → 自动带出作品默认画风；显式空画风则本次不带
    const setDef = await api(`/api/v1/projects/${pid}/art-style`, { method: 'PUT', body: { stylePreset: 'ink', stylePrompt: '宣纸暖黄' } });
    assert.equal(setDef.status, 200);
    const rd = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '旧邮局窗边的侧影，窗外有雾' } });
    assert.equal(rd.status, 201, JSON.stringify(rd.body));
    const di = rd.body.data.image;
    assert.equal(di.stylePresetId, 'ink'); assert.equal(di.styleName, '水墨'); assert.equal(di.stylePrompt, '宣纸暖黄');
    assert.ok(state.lastImagePrompts[2].prompt.includes('中国水墨画风格') && state.lastImagePrompts[2].prompt.includes('宣纸暖黄'));
    const rn = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '旧邮局窗边的侧影，窗外有雾', stylePreset: null, stylePrompt: '' } });
    assert.equal(rn.status, 201);
    assert.equal(rn.body.data.image.styleName, null); assert.equal(rn.body.data.image.style, null);
    assert.ok(!state.lastImagePrompts[3].prompt.includes('中国水墨画风格') && !state.lastImagePrompts[3].prompt.includes('宣纸暖黄'));

    // 4) 人物图鉴联动：asPortrait=true 设为该人物当前形象图并进同一图库
    const beforeImages = (await api(`/api/v1/projects/${pid}/images`)).body.data.items.length;
    const rp = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { characterId: char.id, asPortrait: true, sceneDescription: '林晚穿着蓝布围裙站在邮局柜台后，午后斜阳', stylePreset: 'anime-stand' } });
    assert.equal(rp.status, 201, JSON.stringify(rp.body));
    const pi = rp.body.data.image;
    assert.equal(pi.source, 'character'); assert.equal(pi.characterId, char.id);
    assert.ok(pi.caption.includes('形象图')); assert.equal(pi.styleName, '二次元立绘');
    assert.ok(state.lastImagePrompts[4].prompt.includes('二次元角色立绘'));
    assert.equal(state.lastImagePrompts[4].size, '1024x1536');
    const lib = (await api(`/api/v1/projects/${pid}/images`)).body.data;
    assert.equal(lib.items.length, beforeImages + 1);
    assert.equal(lib.items[0].id, pi.id, '新图应排在图片库最前');
    const detail = (await api(`/api/v1/projects/${pid}/characters/${char.id}`)).body.data;
    assert.equal(detail.character.image.fileName, pi.file, '人物当前形象图应更新为新图');
    assert.ok(detail.character.image.libraryId === pi.id);
    assert.ok(detail.character.imageHistory.length >= 1 && detail.character.imageHistory.at(-1).fileName === pi.file);
    const cards = (await api(`/api/v1/projects/${pid}/characters`)).body.data.characters;
    assert.ok(cards.find((c) => c.id === char.id).hasImage);

    // 5) 错误路径
    for (const [body, status, code, label] of [
      [{}, 400, 'VALIDATION_ERROR', '缺少 sceneDescription'],
      [{ sceneDescription: '   ' }, 400, 'VALIDATION_ERROR', '空白 sceneDescription'],
      [{ sceneDescription: 'x'.repeat(1201) }, 400, 'VALIDATION_ERROR', 'sceneDescription 超长'],
      [{ sceneDescription: '画面', stylePreset: 'nope' }, 400, 'VALIDATION_ERROR', '未知预设'],
      [{ sceneDescription: '画面', aspect: 'tall' }, 400, 'VALIDATION_ERROR', '未知画幅'],
      [{ sceneDescription: '画面', stylePrompt: 'x'.repeat(501) }, 400, 'VALIDATION_ERROR', 'stylePrompt 超长'],
      [{ sceneDescription: '画面', characterId: 'ch_missing' }, 404, 'CHARACTER_NOT_FOUND', '人物不存在'],
      [{ sceneDescription: '画面', characterId: char.id, freeform: true }, 400, 'VALIDATION_ERROR', '自由创作带人物'],
      [{ sceneDescription: '画面', asPortrait: true }, 400, 'VALIDATION_ERROR', '形象图缺少人物'],
      [{ sceneDescription: '画面', asPortrait: 'yes' }, 400, 'VALIDATION_ERROR', 'asPortrait 类型错误'],
      [{ sceneDescription: '画面', bogus: 1 }, 400, 'VALIDATION_ERROR', '未知字段'],
    ]) {
      const e = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body });
      assert.equal(e.status, status, `${label}：${JSON.stringify(e.body).slice(0, 140)}`);
      assert.equal(e.body.error.code, code, label);
    }
    assert.equal((await api('/api/v1/projects/p_missing/images/generate', { method: 'POST', body: { sceneDescription: '画面' } })).status, 404);

    // 6) 上游 400 尺寸不支持：按尺寸链自动重试；上游失败：中文错误且不新增图片
    const beforeCalls = state.imageCalls;
    state.imageRejectSizes.push('1024x1024');
    const rsq = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '雨后的码头倒影', aspect: 'square' } });
    assert.equal(rsq.status, 201, JSON.stringify(rsq.body));
    assert.equal(rsq.body.data.meta.size !== '1024x1024', true, '应换用其它尺寸');
    assert.ok(state.imageCalls > beforeCalls + 1, '被拒尺寸后应重试下一个尺寸');
    assert.ok(state.imageSizes.slice(beforeCalls).includes('1024x1024'), '应首先尝试请求的画幅尺寸');
    const countBeforeFail = (await api(`/api/v1/projects/${pid}/images`)).body.data.items.length;
    state.imageFail = true;
    const rfail = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '注定失败的尝试' } });
    state.imageFail = false;
    assert.ok(rfail.status >= 500 || rfail.status === 502, `上游失败应返回错误：${rfail.status} ${JSON.stringify(rfail.body).slice(0, 160)}`);
    assert.ok(rfail.body.error?.message && /画图|图片|模型|上游/.test(rfail.body.error.message), '应有清晰中文错误');
    assert.equal((await api(`/api/v1/projects/${pid}/images`)).body.data.items.length, countBeforeFail, '失败生成不应入库');
  } finally { await t.closeAll(); }

  // 画图模型未配置：明确引导 IMAGE_MODEL_NOT_CONFIGURED（文本/embedding 配置了也不影响）
  const t2 = await setup({ LLM_BASE_URL: 'http://127.0.0.1:9/v1', LLM_API_KEY: 'k', LLM_MODEL: 'm' });
  try {
    const { pid, characters } = await newProject(t2.api, {}, { withOutline: false });
    const r = await t2.api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: '未配置画图模型的尝试' } });
    assert.equal(r.status, 400, JSON.stringify(r.body));
    assert.equal(r.body.error.code, 'IMAGE_MODEL_NOT_CONFIGURED');
    assert.ok(r.body.error.message.includes('设置') && r.body.error.message.includes('画图模型'));
  } finally { await t2.closeAll(); }
});

test('画图工坊 · 图库编辑/插入章节/删除与宽高解析：图注与情节描述持久化；插入生成版本；默认图注回退；跨作品校验', async () => {
  const t = await setup();
  try {
    const { api, state } = t;
    const { pid, cids, characters } = await newProject(api);
    const char = characters[0];
    // 生成两张图：A 有图注，B 无图注（插入时回退到情节描述）
    const a = (await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { characterId: char.id, sceneDescription: '林晚在码头回望', caption: '雾港回望', stylePreset: 'watercolor' } })).body.data.image;
    const sceneB = '雨夜霓虹下的少女撑着透明伞，校服外套被风吹起';
    const b = (await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { sceneDescription: sceneB, stylePreset: 'cyber', freeform: true, caption: '' } })).body.data.image;
    assert.equal(b.caption, '自由创作·插画');

    // PATCH：可改图注与情节描述；只传一项不影响另一项
    const p1 = await api(`/api/v1/projects/${pid}/images/${a.id}`, { method: 'PATCH', body: { caption: '雾港回望·新图注', sceneDescription: '林晚在雾港码头回望，手捏退信，海雾漫过脚边（已改）' } });
    assert.equal(p1.status, 200, JSON.stringify(p1.body));
    assert.equal(p1.body.data.image.caption, '雾港回望·新图注');
    assert.ok(p1.body.data.image.sceneDescription.includes('已改'));
    const p2 = await api(`/api/v1/projects/${pid}/images/${a.id}`, { method: 'PATCH', body: { caption: '只改图注' } });
    assert.equal(p2.status, 200); assert.equal(p2.body.data.image.caption, '只改图注'); assert.ok(p2.body.data.image.sceneDescription.includes('已改'));
    const p3 = await api(`/api/v1/projects/${pid}/images/${b.id}`, { method: 'PATCH', body: { caption: '', sceneDescription: '只改情节描述：雨夜里的透明伞' } });
    assert.equal(p3.status, 200); assert.equal(p3.body.data.image.caption, ''); assert.equal(p3.body.data.image.sceneDescription, '只改情节描述：雨夜里的透明伞');
    for (const [body, status, code, label] of [
      [{}, 400, 'VALIDATION_ERROR', '空 patch'],
      [{ sceneDescription: 'x'.repeat(1201) }, 400, 'VALIDATION_ERROR', '情节描述超长'],
      [{ caption: 'x'.repeat(301) }, 400, 'VALIDATION_ERROR', '图注超长'],
      [{ caption: 123 }, 400, 'VALIDATION_ERROR', '图注类型'],
      [{ prompt: '不能改' }, 400, 'VALIDATION_ERROR', '不允许的字段'],
      [{ foo: 1 }, 400, 'VALIDATION_ERROR', '未知字段'],
    ]) {
      const e = await api(`/api/v1/projects/${pid}/images/${a.id}`, { method: 'PATCH', body });
      assert.equal(e.status, status, `${label}：${JSON.stringify(e.body).slice(0, 120)}`); assert.equal(e.body.error.code, code, label);
    }
    assert.equal((await api(`/api/v1/projects/${pid}/images/img_missing`, { method: 'PATCH', body: { caption: 'x' } })).status, 404);

    // 插入章节：章节已有内容 → 文末追加独占行标记；默认图注回退；生成新版本；字数不变
    const c1 = cids[1];
    const put = await api(`/api/v1/projects/${pid}/chapters/${c1}`, { method: 'PUT', body: { content: '第二章开头，雾还没散。' } });
    assert.equal(put.status, 200);
    const wcBefore = (await api(`/api/v1/projects/${pid}/chapters/${c1}`)).body.data.chapter.wordCount;
    const versBefore = (await api(`/api/v1/projects/${pid}/chapters/${c1}/versions`)).body.data.items.length;
    const ins1 = await api(`/api/v1/projects/${pid}/images/${a.id}/insert`, { method: 'POST', body: { chapterId: c1 } });
    assert.equal(ins1.status, 200, JSON.stringify(ins1.body));
    assert.ok(ins1.body.data.marker === `![只改图注](img:${a.id}){width=medium}`);
    assert.ok(ins1.body.data.chapter.content.endsWith(`\n\n![只改图注](img:${a.id}){width=medium}`));
    assert.equal(ins1.body.data.position, 'end');
    assert.equal(ins1.body.data.chapter.wordCount, wcBefore, '插图与图注不计字数');
    assert.equal(ins1.body.data.version.action, 'save');
    const ch1 = (await api(`/api/v1/projects/${pid}/chapters/${c1}`)).body.data.chapter;
    assert.ok(ch1.content.includes('![只改图注](img:'));
    assert.equal((await api(`/api/v1/projects/${pid}/chapters/${c1}/versions`)).body.data.items.length, versBefore + 1, '插入应生成新版本');
    // 没有正文的章节：只插入标记也可保存（可渲染内容）
    const c2 = cids[2];
    const ins2 = await api(`/api/v1/projects/${pid}/images/${b.id}/insert`, { method: 'POST', body: { chapterId: c2, caption: '雨夜透明伞' } });
    assert.equal(ins2.status, 200, JSON.stringify(ins2.body));
    assert.equal(ins2.body.data.chapter.content, `![雨夜透明伞](img:${b.id}){width=medium}`);
    assert.equal(ins2.body.data.chapter.status, 'draft');
    // B 无图注时默认用情节描述（PATCH 后为短文本）；超长/含方括号的情节描述会被清洗并截断 ≤120
    const longScene = '长'.repeat(130);
    const pB = await api(`/api/v1/projects/${pid}/images/${b.id}`, { method: 'PATCH', body: { caption: '', sceneDescription: longScene } });
    assert.equal(pB.status, 200);
    const ins3 = await api(`/api/v1/projects/${pid}/images/${b.id}/insert`, { method: 'POST', body: { chapterId: cids[0] } });
    assert.equal(ins3.status, 200, JSON.stringify(ins3.body));
    const m3 = /!\[([^\]]*)\]\(img:([^)]+)\)\{width=medium\}/.exec(ins3.body.data.chapter.content);
    assert.ok(m3 && m3[1].length <= 120 && m3[1].length > 20, '无图注时应回退情节描述并截断');
    assert.equal(m3[1], '长'.repeat(120));
    // 显式 caption 覆盖 & 方括号清洗
    const ins4 = await api(`/api/v1/projects/${pid}/images/${a.id}/insert`, { method: 'POST', body: { chapterId: cids[0], caption: '自定义[图注]带\n换行' } });
    assert.equal(ins4.status, 200);
    assert.ok(ins4.body.data.chapter.content.endsWith('![自定义图注带 换行](img:' + a.id + '){width=medium}') || !ins4.body.data.chapter.content.includes('[图注]'), '显式图注应清洗方括号');

    // 跨作品校验与错误路径
    const other = await newProject(api, { title: '另一部作品' });
    const crossImg = await api(`/api/v1/projects/${other.pid}/images/${a.id}/insert`, { method: 'POST', body: { chapterId: other.cids[0] } });
    assert.equal(crossImg.status, 404); assert.equal(crossImg.body.error.code, 'IMAGE_NOT_FOUND');
    const crossCh = await api(`/api/v1/projects/${pid}/images/${a.id}/insert`, { method: 'POST', body: { chapterId: other.cids[0] } });
    assert.equal(crossCh.status, 404); assert.equal(crossCh.body.error.code, 'CHAPTER_NOT_FOUND');
    for (const [body, status, code, label] of [
      [{}, 400, 'VALIDATION_ERROR', '缺少 chapterId'],
      [{ chapterId: 123 }, 400, 'VALIDATION_ERROR', 'chapterId 类型'],
      [{ chapterId: c1, caption: 5 }, 400, 'VALIDATION_ERROR', 'caption 类型'],
      [{ chapterId: c1, foo: 1 }, 400, 'VALIDATION_ERROR', '未知字段'],
    ]) {
      const e = await api(`/api/v1/projects/${pid}/images/${a.id}/insert`, { method: 'POST', body });
      assert.equal(e.status, status, `${label}：${JSON.stringify(e.body).slice(0, 120)}`); assert.equal(e.body.error.code, code, label);
    }

    // 删除图片：索引/文件移除；章节读取清理失效标记；媒体 404
    const del = await api(`/api/v1/projects/${pid}/images/${a.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await api(`/api/v1/projects/${pid}/images`)).body.data.items.some((x) => x.id === a.id), false);
    const cleaned = (await api(`/api/v1/projects/${pid}/chapters/${c1}`)).body.data.chapter;
    assert.ok(!cleaned.content.includes(a.id), '删除图片后章节读取应清理失效标记');
    const mediaGone = await fetch(`${t.base}${a.url}`);
    assert.equal(mediaGone.status, 404);

    // 本地图片上传：解析宽高（build/icon.png = 256×256），sceneDescription 默认空，可 PATCH
    const icon = await fsp.readFile(ICON_PATH);
    const mp = multipart({ caption: '本地图标' }, { data: icon, filename: 'icon.png', contentType: 'image/png' });
    const up = await fetch(`${t.base}/api/v1/projects/${pid}/images`, { method: 'POST', headers: { 'Content-Type': mp.contentType }, body: mp.body });
    assert.equal(up.status, 201);
    const uj = (await up.json()).data.image;
    assert.equal(uj.type, 'uploaded'); assert.equal(uj.width, 256); assert.equal(uj.height, 256); assert.equal(uj.caption, '本地图标');
    assert.equal(uj.sceneDescription, '');
    const upPatch = await api(`/api/v1/projects/${pid}/images/${uj.id}`, { method: 'PATCH', body: { sceneDescription: '给上传图补一段情节描述' } });
    assert.equal(upPatch.status, 200); assert.equal(upPatch.body.data.image.sceneDescription, '给上传图补一段情节描述');

    // 里程碑 6：旧记录（width/height 为 null）读取时按文件头懒回填并写回 images.json；缺失文件的旧记录保持 null 不报错
    const legacyFile = 'img_legacy_old.png';
    await fsp.writeFile(path.join(t.dataDir, 'projects', pid, 'images', legacyFile), icon);
    await t.app.services.projectStore.mutateImageIndex(pid, (idx) => {
      idx.images.push({ id: 'img_legacy_old', type: 'uploaded', file: legacyFile, mime: 'image/png', bytes: icon.length, characterId: null, caption: '旧记录', width: null, height: null, createdAt: '2025-01-01T00:00:00.000Z', source: 'library-upload' });
      idx.images.push({ id: 'img_legacy_missing', type: 'uploaded', file: 'img_missing_file.png', mime: 'image/png', bytes: 0, characterId: null, caption: '缺失文件旧记录', width: null, height: null, createdAt: '2025-01-02T00:00:00.000Z', source: 'library-upload' });
    });
    const legacyList = (await api(`/api/v1/projects/${pid}/images`)).body.data.items;
    const filled = legacyList.find((x) => x.id === 'img_legacy_old');
    assert.equal(filled.width, 256, '旧图片记录读取时应回填宽度'); assert.equal(filled.height, 256, '旧图片记录读取时应回填高度');
    const missingLegacy = legacyList.find((x) => x.id === 'img_legacy_missing');
    assert.equal(missingLegacy.width, null); assert.equal(missingLegacy.height, null);
    const storedIdx = JSON.parse(await fsp.readFile(path.join(t.dataDir, 'projects', pid, 'images.json'), 'utf8'));
    assert.equal(storedIdx.images.find((x) => x.id === 'img_legacy_old').width, 256, '回填的宽高应写回 images.json');
    assert.equal(storedIdx.images.find((x) => x.id === 'img_legacy_old').height, 256);
    // 再次读取图片库：已回填的记录保持宽高，缺失文件记录仍为 null，不抛错
    const legacyList2 = (await api(`/api/v1/projects/${pid}/images`)).body.data.items;
    assert.equal(legacyList2.find((x) => x.id === 'img_legacy_old').width, 256);
    assert.equal(legacyList2.find((x) => x.id === 'img_legacy_missing').width, null);

    // 头解析纯函数
    assert.deepEqual(readImageDimensions(icon, 'image/png'), { width: 256, height: 256 });
    assert.deepEqual(readImageDimensions(PNG_1X1, 'image/png'), { width: 1, height: 1 });
    assert.deepEqual(readImageDimensions(Buffer.from('not an image'), 'image/png'), { width: null, height: null });
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x01, 0x11, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
    assert.deepEqual(readImageDimensions(jpeg, 'image/jpeg'), { width: 800, height: 600 });
    assert.ok(PNG_1X1_NO_BRACE.length > 0 && state.imageCalls >= 2);
  } finally { await t.closeAll(); }
});

test('v0.5.0 画图工坊 · 参考章节多选（≤5、去重、按章号顺序、每章≤1500字/合计≤4500字、兼容旧 chapterId）与每次只生成一张（batch_size=1）', async () => {
  const t = await setup();
  try {
    const { api, state } = t;
    const { pid, cids, characters } = await newProject(api);
    const char = characters[0];
    assert.ok(cids.length >= 3, '测试需要至少 3 章大纲');
    for (const [i, text] of [[0, '甲'.repeat(1700)], [1, '乙'.repeat(1700)], [2, '丙'.repeat(1700)]]) {
      const put = await api(`/api/v1/projects/${pid}/chapters/${cids[i]}`, { method: 'PUT', body: { content: text } });
      assert.equal(put.status, 200, JSON.stringify(put.body));
    }
    const before = state.sceneCalls;
    const r = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { characterId: char.id, chapterIds: [cids[2], cids[0], cids[2]] } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.data.chapterIds, [cids[0], cids[2]], '去重并按章号顺序');
    assert.equal(r.body.data.chapterId, cids[0], '旧单值字段兼容为首章');
    assert.equal(state.sceneCalls, before + 1);
    const prompt = state.lastScenePrompts.at(-1).user;
    const i1 = prompt.indexOf('【第 1 章');
    const i3 = prompt.indexOf('【第 3 章');
    assert.ok(i1 >= 0 && i3 > i1, '提示词按章号顺序包含所选章节（带章号/标题）');
    assert.ok(!prompt.includes('【第 2 章'), '未选章节不参与');
    assert.ok(prompt.includes('甲'.repeat(1500)) && !prompt.includes('甲'.repeat(1501)), '单章摘录 ≤1500 字');
    assert.ok(prompt.includes('丙'.repeat(1500)) && !prompt.includes('丙'.repeat(1501)), '后续章节同样按每章上限摘录');
    assert.ok(!prompt.includes('乙'.repeat(100)), '未选章节正文不应进入提示词');

    // 兼容旧 chapterId；chapterId + chapterIds 合并去重
    const legacy = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { characterId: char.id, chapterId: cids[1] } });
    assert.equal(legacy.status, 200, JSON.stringify(legacy.body));
    assert.deepEqual(legacy.body.data.chapterIds, [cids[1]]);
    const merged = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body: { characterId: char.id, chapterId: cids[1], chapterIds: [cids[1], cids[0]] } });
    assert.equal(merged.status, 200, JSON.stringify(merged.body));
    assert.deepEqual(merged.body.data.chapterIds, [cids[0], cids[1]]);

    // 校验：超 5 → 400；非数组/非法元素 → 400；不存在 → 404；均不调用模型
    const calls0 = state.sceneCalls;
    for (const [body, status, code, label] of [
      [{ chapterIds: [cids[0], cids[1], cids[2], 'c4', 'c5', 'c6'] }, 400, 'VALIDATION_ERROR', '超过 5 章'],
      [{ chapterIds: cids[0] }, 400, 'VALIDATION_ERROR', '不是数组'],
      [{ chapterIds: [123] }, 400, 'VALIDATION_ERROR', '非法元素'],
      [{ chapterIds: [''] }, 400, 'VALIDATION_ERROR', '空字符串'],
      [{ chapterIds: [cids[0], 'ch_missing'] }, 404, 'CHAPTER_NOT_FOUND', '章节不存在'],
    ]) {
      const e = await api(`/api/v1/projects/${pid}/scene-description`, { method: 'POST', body });
      assert.equal(e.status, status, `${label}：${JSON.stringify(e.body).slice(0, 120)}`);
      assert.equal(e.body.error.code, code, label);
    }
    assert.equal(state.sceneCalls, calls0, '校验失败不调用模型');

    // E：每次生成只调用一次、只保存一张；上游 batch_size=1
    const genBase = state.imageCalls;
    const imgBefore = (await api(`/api/v1/projects/${pid}/images`)).body.data.items.length;
    const gen = await api(`/api/v1/projects/${pid}/images/generate`, { method: 'POST', body: { characterId: char.id, sceneDescription: '林晚站在旧钟下，手里捏着退信，海雾漫过脚边' } });
    assert.equal(gen.status, 201, JSON.stringify(gen.body));
    assert.equal(state.imageCalls, genBase + 1, '只调用一次图像生成');
    const req = t.mock.requests.filter((x) => x.path === '/v1/images/generations').at(-1);
    assert.equal(req.body.batch_size, 1, '上游 batch_size 必须为 1（每次只生成一张）');
    const lib = (await api(`/api/v1/projects/${pid}/images`)).body.data.items;
    assert.equal(lib.length, imgBefore + 1, '只新增 1 张图片');
  } finally { await t.closeAll(); }
});

