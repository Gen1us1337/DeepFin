import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SettingsStore } from '../src/config/settings.js';
import { LLMAdapter } from '../src/models/llm.js';
import { EmbeddingAdapter } from '../src/models/embedding.js';
import { ImageAdapter } from '../src/models/image.js';
import { resolveTaskModel, listCapabilityModels } from '../src/models/modelResolver.js';
import { thinkingRequestParams, inferModelCapabilities, TASKS } from '../src/models/taskCatalog.js';
import { makeTempDir, silentLogger, startMockUpstream, startTestApp, chatBody, mockEmbeddingVector } from './helpers.mjs';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');

async function makeStore(dir, env = {}) {
  const store = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env, logger: silentLogger });
  await store.ready();
  return store;
}

test('v0.2.0 迁移：旧 textModel/imageModel/embedding（含 env）→ channels，合并同 Key 媒体通道、不丢 Key、不回显明文', async () => {
  const dir = await makeTempDir('chmig');
  try {
    const env = {
      LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_API_KEY: 'sk-mig-text-123456', LLM_MODEL: 'deepseek-flash', LLM_MODEL_PRO: 'deepseek-v4-pro',
      IMAGE_BASE_URL: 'https://api.siliconflow.cn/v1', IMAGE_API_KEY: 'sk-mig-media-123456', IMAGE_MODEL: 'Tongyi-MAI/Z-Image-Turbo', IMAGE_MODEL_FALLBACK: 'Kwai-Kolors/Kolors',
      EMBEDDING_BASE_URL: 'https://api.siliconflow.cn/v1', EMBEDDING_API_KEY: 'sk-mig-media-123456', EMBEDDING_MODEL: 'BAAI/bge-m3',
    };
    const store = await makeStore(dir, env);
    const eff = store.getEffective();
    assert.equal(eff.channels.length, 2, 'DeepSeek 文本 + 合并后的硅基流动媒体通道（不重复）');
    const text = eff.channels.find((c) => c.id === 'ch_text');
    const media = eff.channels.find((c) => c.id === 'ch_siliconflow');
    assert.ok(text && media);
    assert.equal(text.provider, 'deepseek');
    assert.equal(text.apiKey, 'sk-mig-text-123456');
    assert.deepEqual(text.models.map((m) => m.id), ['deepseek-flash', 'deepseek-v4-pro']);
    assert.ok(text.models.every((m) => m.capabilities.includes('text')));
    assert.equal(media.apiKey, 'sk-mig-media-123456');
    assert.deepEqual(media.models.map((m) => m.id).sort(), ['BAAI/bge-m3', 'Kwai-Kolors/Kolors', 'Tongyi-MAI/Z-Image-Turbo'].sort());
    assert.ok(media.models.find((m) => m.id === 'BAAI/bge-m3').capabilities.includes('embedding'));
    assert.ok(media.models.find((m) => m.id === 'Tongyi-MAI/Z-Image-Turbo').capabilities.includes('image'));
    // 任务默认：全部自动；image.generate 保留旧备用模型
    assert.equal(TASKS.every((t) => eff.taskModels[t.id] && eff.taskModels[t.id].channelId === null && eff.taskModels[t.id].thinking === (t.id === 'taste.map' ? 'off' : 'auto')), true);
    assert.equal(eff.taskModels['image.generate'].fallbackModel, 'Kwai-Kolors/Kolors');
    // 公开视图不回显明文；密钥掩码
    const pub = store.getPublic();
    const pubJson = JSON.stringify(pub);
    assert.ok(!pubJson.includes('sk-mig-text-123456') && !pubJson.includes('sk-mig-media-123456'));
    assert.equal(pub.channels.length, 2);
    assert.ok(pub.channels.every((c) => c.apiKey === '' && c.apiKeyConfigured === true && c.apiKeyMasked.includes('****')));
    // 旧字段仍保留兼容
    assert.equal(eff.textModel.model, 'deepseek-flash');
    // 能力识别
    assert.deepEqual(inferModelCapabilities('Tongyi-MAI/Z-Image-Turbo'), ['image']);
    assert.deepEqual(inferModelCapabilities('Kwai-Kolors/Kolors'), ['image']);
    assert.deepEqual(inferModelCapabilities('BAAI/bge-m3'), ['embedding']);
    assert.deepEqual(inferModelCapabilities('deepseek-v4-pro'), ['text']);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.2.0 通道 CRUD / Key 掩码与 KEEP/空串语义 / 任务能力强校验（保存即拒绝） / 主题保存读取', async () => {
  const dir = await makeTempDir('chcrud');
  try {
    const store = await makeStore(dir, {});
    // 默认迁移出两个未配置 Key 的通道
    assert.equal(store.getEffective().channels.length, 2);
    const r1 = await store.update({
      channels: [
        { id: 'ch_main', name: '主文本', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-main-secret-111111', models: [{ id: 'deepseek-flash', capabilities: ['text'] }, { id: 'deepseek-v4-pro', capabilities: ['text'] }] },
        { id: 'ch_alt', name: '备用', provider: 'openai', baseUrl: 'https://openai.example.test/v1', apiKey: 'sk-alt-secret-222222', models: [{ id: 'alt-text', capabilities: ['text'] }, { id: 'img-a', capabilities: ['image'] }, { id: 'img-b', capabilities: ['image'] }, { id: 'emb-a', capabilities: ['embedding'] }] },
      ],
    });
    assert.ok(!JSON.stringify(r1).includes('sk-main-secret-111111') && !JSON.stringify(r1).includes('sk-alt-secret-222222'));
    assert.equal(r1.channels.length, 2);
    assert.ok(r1.channels.every((c) => c.apiKey === '' && c.apiKeyConfigured === true && c.apiKeyMasked.includes('****')));
    assert.equal(store.getEffective().channels[0].apiKey, 'sk-main-secret-111111');
    // 更新：省略/__KEEP__ 保留；空串清空
    const r2 = await store.update({ channels: [
      { id: 'ch_main', name: '主文本改名', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: '__KEEP__', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] },
      { id: 'ch_alt', name: '备用', provider: 'openai', baseUrl: 'https://openai.example.test/v1', models: [{ id: 'alt-text', capabilities: ['text'] }, { id: 'img-a', capabilities: ['image'] }, { id: 'img-b', capabilities: ['image'] }, { id: 'emb-a', capabilities: ['embedding'] }] },
    ] });
    assert.equal(store.getEffective().channels.find((c) => c.id === 'ch_main').name, '主文本改名');
    assert.equal(store.getEffective().channels.find((c) => c.id === 'ch_main').apiKey, 'sk-main-secret-111111');
    assert.equal(store.getEffective().channels.find((c) => c.id === 'ch_alt').apiKey, 'sk-alt-secret-222222', '省略 apiKey 也保留旧 Key');
    const r3 = await store.update({ channels: [
      { id: 'ch_main', name: '主文本改名', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: '', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] },
      { id: 'ch_alt', name: '备用', provider: 'openai', baseUrl: 'https://openai.example.test/v1', apiKey: '__KEEP__', models: [{ id: 'alt-text', capabilities: ['text'] }, { id: 'img-a', capabilities: ['image'] }, { id: 'img-b', capabilities: ['image'] }, { id: 'emb-a', capabilities: ['embedding'] }] },
    ] });
    assert.equal(r3.channels.find((c) => c.id === 'ch_main').apiKeyConfigured, false);
    assert.equal(store.getEffective().channels.find((c) => c.id === 'ch_main').apiKey, '');
    // 能力强校验：文本任务选 image 模型 → MODEL_CAPABILITY_MISMATCH
    await assert.rejects(() => store.update({ taskModels: { outline: { channelId: 'ch_alt', model: 'img-a', thinking: 'auto' } } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'text');
    // 生图任务选 text 模型
    await assert.rejects(() => store.update({ taskModels: { 'image.generate': { channelId: 'ch_alt', model: 'alt-text', thinking: 'auto' } } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'image');
    // 向量任务选 image 模型
    await assert.rejects(() => store.update({ taskModels: { embedding: { channelId: 'ch_alt', model: 'img-b', thinking: 'auto' } } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'embedding');
    // 备用模型必须 image 且同一通道
    await assert.rejects(() => store.update({ taskModels: { 'image.generate': { channelId: 'ch_alt', model: 'img-a', fallbackModel: 'alt-text', thinking: 'auto' } } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'image');
    // 非文本任务不允许思考强度
    await assert.rejects(() => store.update({ taskModels: { 'image.generate': { channelId: 'ch_alt', model: 'img-a', thinking: 'high' } } }), (e) => e.code === 'VALIDATION_ERROR');
    // 有效分配
    const r4 = await store.update({ taskModels: {
      outline: { channelId: 'ch_alt', model: 'alt-text', thinking: 'max' },
      'chapter.write': { channelId: 'ch_alt', model: 'alt-text', thinking: 'high' },
      'image.generate': { channelId: 'ch_alt', model: 'img-a', fallbackModel: 'img-b', thinking: 'auto' },
      embedding: { channelId: 'ch_alt', model: 'emb-a', thinking: 'auto' },
    } });
    assert.equal(r4.taskModels.outline.model, 'alt-text');
    assert.equal(r4.taskModels['image.generate'].fallbackModel, 'img-b');
    // 删除被引用的通道会被拒绝（MODEL_CHANNEL_NOT_FOUND），说明任务需先改回自动
    await assert.rejects(() => store.update({ channels: [{ id: 'ch_main', name: '仅主文本', provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: '__KEEP__', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] }] }), (e) => e.code === 'MODEL_CHANNEL_NOT_FOUND');
    // 主题保存/读取（light/dark/system）
    for (const t of ['dark', 'light', 'system']) {
      const pub = await store.update({ theme: t });
      assert.equal(pub.theme, t);
      assert.equal(store.getEffective().theme, t);
    }
    await assert.rejects(() => store.update({ theme: 'blue' }), (e) => e.code === 'VALIDATION_ERROR');
    // 重新加载后仍保持 theme 与通道（Key 在本地 settings.json 中持久化，不在公开视图）
    const store2 = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env: {}, logger: silentLogger });
    await store2.ready();
    assert.equal(store2.getEffective().theme, 'system');
    assert.equal(store2.getEffective().channels.find((c) => c.id === 'ch_alt').apiKey, 'sk-alt-secret-222222');
    assert.ok(!JSON.stringify(store2.getPublic()).includes('sk-alt-secret-222222'));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.2.0 任务路由 + 思考强度映射 + 本次 override（生效且不落盘） + 能力校验/不支持参数剥离', async () => {
  const dir = await makeTempDir('chroute');
  let upstream;
  try {
    let unknownReject = false;
    const seen = [];
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/v1/chat/completions') {
        seen.push({ model: rec.body.model, auth: rec.headers.authorization, body: rec.body });
        if (unknownReject && rec.body.reasoning_effort) {
          return { status: 400, body: { error: { message: 'unknown parameter: reasoning_effort' } } };
        }
        return { status: 200, body: chatBody('OK', { model: rec.body.model }) };
      }
      return { status: 404, body: { error: { message: 'nf' } } };
    });
    const store = await makeStore(dir, {});
    await store.update({
      channels: [
        { id: 'ch_main', name: 'Main', provider: 'deepseek', baseUrl: upstream.baseUrl, apiKey: 'sk-main-route-111', models: [{ id: 'deepseek-flash', capabilities: ['text'], thinking: true }, { id: 'deepseek-v4-pro', capabilities: ['text'], thinking: true }] },
        { id: 'ch_alt', name: 'Alt', provider: 'deepseek', baseUrl: upstream.baseUrl, apiKey: 'sk-alt-route-222', models: [{ id: 'alt-model', capabilities: ['text'], thinking: true }, { id: 'img-a', capabilities: ['image'] }] },
        { id: 'ch_openai', name: 'OpenAI 兼容', provider: 'openai', baseUrl: upstream.baseUrl, apiKey: 'sk-oai-route-333', models: [{ id: 'gpt-x', capabilities: ['text'] }] },
        { id: 'ch_or', name: 'OpenRouter', provider: 'openrouter', baseUrl: upstream.baseUrl, apiKey: 'sk-or-route-444', models: [{ id: 'or-model', capabilities: ['text'] }] },
        { id: 'ch_custom', name: 'Custom', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: 'sk-custom-route-555', models: [{ id: 'custom-model', capabilities: ['text'] }] },
      ],
      taskModels: {
        outline: { channelId: 'ch_main', model: 'deepseek-v4-pro', thinking: 'high' },
        'chapter.write': { channelId: 'ch_alt', model: 'alt-model', thinking: 'max' },
        'chapter.revise': { channelId: 'ch_alt', model: 'alt-model', thinking: 'low' },
        consistency: { channelId: 'ch_main', model: 'deepseek-flash', thinking: 'off' },
        'art.scene': { channelId: 'ch_main', model: 'deepseek-flash', thinking: 'auto' },
        'persona.wrap': { channelId: 'ch_alt', model: 'alt-model', thinking: 'high' },
        'chat.reply': { channelId: 'ch_openai', model: 'gpt-x', thinking: 'low' },
        'bible.update': { channelId: 'ch_or', model: 'or-model', thinking: 'max' },
        'characters.extract': { channelId: 'ch_custom', model: 'custom-model', thinking: 'low' },
      },
    });
    const eff = store.getEffective();
    const llm = new LLMAdapter({ settings: store, logger: silentLogger });
    const messages = [{ role: 'user', content: 'hi' }];
    const call = async (taskId, extra = {}) => {
      await llm.chat({ messages, taskId, retries: 0, ...extra });
      return seen.at(-1);
    };

    // 代表任务：outline → deepseek-v4-pro / high（DeepSeek 官方映射 reasoning_effort: high）
    let req = await call('outline');
    assert.equal(req.model, 'deepseek-v4-pro'); assert.equal(req.auth, 'Bearer sk-main-route-111'); assert.equal(req.body.reasoning_effort, 'high');
    // chapter.write → alt-model / max
    req = await call('chapter.write');
    assert.equal(req.model, 'alt-model'); assert.equal(req.auth, 'Bearer sk-alt-route-222'); assert.equal(req.body.reasoning_effort, 'max');
    // chapter.revise → alt-model / low
    req = await call('chapter.revise'); assert.equal(req.model, 'alt-model'); assert.equal(req.body.reasoning_effort, 'low');
    // consistency → off 映射 none
    req = await call('consistency'); assert.equal(req.model, 'deepseek-flash'); assert.equal(req.body.reasoning_effort, 'none');
    // art.scene / persona.wrap 路由
    req = await call('art.scene'); assert.equal(req.model, 'deepseek-flash'); assert.equal(req.body.reasoning_effort, undefined, 'auto 不传思考参数');
    req = await call('persona.wrap'); assert.equal(req.model, 'alt-model'); assert.equal(req.body.reasoning_effort, 'high');
    // 非 DeepSeek：OpenAI 低档→low；OpenRouter max→reasoning.effort=max；custom low→reasoning_effort low（不支持时剥离重试）
    req = await call('chat.reply'); assert.equal(req.model, 'gpt-x'); assert.equal(req.body.reasoning_effort, 'low');
    req = await call('bible.update'); assert.equal(req.model, 'or-model'); assert.deepEqual(req.body.reasoning, { effort: 'max' });
    unknownReject = true;
    const before = seen.length;
    req = await call('characters.extract');
    assert.equal(seen.length, before + 2, 'custom 不支持 reasoning_effort 时应剥离后重试一次');
    assert.equal(seen[before].body.reasoning_effort, 'low');
    assert.equal(req.body.reasoning_effort, undefined);
    unknownReject = false;

    // 本次临时 override：覆盖任务分配、能力校验、不落盘
    const savedBefore = JSON.stringify(store.getEffective().taskModels);
    req = await call('outline', { override: { channelId: 'ch_alt', model: 'alt-model', thinking: 'low' } });
    assert.equal(req.model, 'alt-model'); assert.equal(req.auth, 'Bearer sk-alt-route-222'); assert.equal(req.body.reasoning_effort, 'low');
    assert.equal(JSON.stringify(store.getEffective().taskModels), savedBefore, 'override 不应写入设置');
    // override 只给 model（在通道中按能力查找）
    req = await call('outline', { override: { model: 'deepseek-flash', thinking: 'off' } });
    assert.equal(req.model, 'deepseek-flash'); assert.equal(req.auth, 'Bearer sk-main-route-111'); assert.equal(req.body.reasoning_effort, 'none');
    // override 能力不匹配（文本任务选 image 模型）
    await assert.rejects(() => llm.chat({ messages, taskId: 'outline', override: { channelId: 'ch_alt', model: 'img-a', thinking: 'auto' } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'text');
    // override 不存在的通道/模型
    await assert.rejects(() => llm.chat({ messages, taskId: 'outline', override: { channelId: 'nope', model: 'x' } }), (e) => e.code === 'MODEL_CHANNEL_NOT_FOUND');
    await assert.rejects(() => llm.chat({ messages, taskId: 'outline', override: { model: 'nope-model' } }), (e) => e.code === 'MODEL_NOT_FOUND');
    // 未知任务
    await assert.rejects(() => llm.chat({ messages, taskId: 'unknown.task' }), (e) => e.code === 'MODEL_TASK_NOT_FOUND');
    // 兼容旧 thinking:false（等价 off）：无 taskId 时按 chapter.write 的模型 + off
    const legacyReq = await llm.chat({ messages, thinking: false, retries: 0 });
    assert.equal(legacyReq.model, 'alt-model'); assert.equal(seen.at(-1).body.reasoning_effort, 'none');
    // resolveTaskModel / listCapabilityModels
    const r = resolveTaskModel(store, 'outline');
    assert.equal(r.channelId, 'ch_main'); assert.equal(r.model, 'deepseek-v4-pro'); assert.equal(r.thinking, 'high'); assert.equal(r.source, 'task');
    assert.ok(listCapabilityModels(eff, 'image').some((m) => m.model === 'img-a'));
    // 映射纯函数
    assert.deepEqual(thinkingRequestParams('deepseek', 'auto'), {});
    assert.deepEqual(thinkingRequestParams('deepseek', 'off'), { reasoning_effort: 'none' });
    assert.deepEqual(thinkingRequestParams('deepseek', 'high'), { reasoning_effort: 'high' });
    assert.deepEqual(thinkingRequestParams('deepseek', 'max'), { reasoning_effort: 'max' });
    assert.deepEqual(thinkingRequestParams('openai', 'max'), { reasoning_effort: 'high' });
    assert.deepEqual(thinkingRequestParams('openrouter', 'off'), { reasoning: { enabled: false } });
    assert.deepEqual(thinkingRequestParams('siliconflow', 'off'), { enable_thinking: false });
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.2.0 Image/Embedding 按任务路由、备用模型、临时 override、通道测试与拉取模型 API', async () => {
  const dir = await makeTempDir('chimg');
  let upstream;
  try {
    let failPrimary = true;
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/v1/models') {
        return { status: 200, body: { data: [{ id: 'deepseek-flash' }, { id: 'img-a' }, { id: 'img-b' }, { id: 'img-c' }, { id: 'emb-a' }] } };
      }
      if (rec.path === '/v1/embeddings') {
        const inputs = Array.isArray(rec.body.input) ? rec.body.input : [rec.body.input];
        return { status: 200, body: { object: 'list', model: rec.body.model, data: inputs.map((t, i) => ({ index: i, embedding: mockEmbeddingVector(t) })) } };
      }
      if (rec.path === '/v1/images/generations') {
        if (failPrimary && rec.body.model === 'img-a') return { status: 400, body: { error: { message: 'primary image rejected' } } };
        return { status: 200, body: { model: rec.body.model, data: [{ b64_json: PNG_1X1.toString('base64'), seed: 3 }] } };
      }
      if (rec.path === '/v1/chat/completions') {
        if ((rec.body.messages?.[1]?.content || '').includes('请只回复两个字符：OK')) return { status: 200, body: chatBody('OK', { model: rec.body.model }) };
        return { status: 200, body: chatBody('OK', { model: rec.body.model }) };
      }
      return { status: 404, body: { error: { message: 'nf' } } };
    });
    const store = await makeStore(dir, {});
    await store.update({
      channels: [
        { id: 'ch_text', name: 'Text', provider: 'deepseek', baseUrl: upstream.baseUrl, apiKey: 'sk-imgtest-text-111', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] },
        { id: 'ch_img', name: 'Image', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: 'sk-imgtest-img-222', models: [{ id: 'img-a', capabilities: ['image'] }, { id: 'img-b', capabilities: ['image'] }, { id: 'emb-a', capabilities: ['embedding'] }] },
        { id: 'ch_img2', name: 'Image2', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: 'sk-imgtest-img2-333', models: [{ id: 'img-c', capabilities: ['image'] }] },
      ],
      taskModels: {
        'image.generate': { channelId: 'ch_img', model: 'img-a', fallbackModel: 'img-b', thinking: 'auto' },
        embedding: { channelId: 'ch_img', model: 'emb-a', thinking: 'auto' },
      },
    });
    const imagesDir = path.join(dir, 'images');
    const image = new ImageAdapter({ settings: store, imagesDir, logger: silentLogger });
    const emb = new EmbeddingAdapter({ settings: store, logger: silentLogger });
    assert.equal(image.isConfigured(), true);
    assert.equal(emb.isConfigured(), true);

    // 主模型 img-a 失败 → 备用 img-b 成功
    const r = await image.generate({ prompt: 'test fallback', size: '1024x1024' });
    assert.equal(r.fallbackUsed, true);
    assert.equal(r.requestedModel, 'img-a'); assert.equal(r.model, 'img-b');
    const imgReqs = upstream.requests.filter((x) => x.path === '/v1/images/generations');
    assert.deepEqual(imgReqs.map((x) => x.body.model), ['img-a', 'img-b']);
    assert.ok(imgReqs.every((x) => x.headers.authorization === 'Bearer sk-imgtest-img-222'));

    // 临时 override 切到 ch_img2/img-c：直接用 img-c，不沿用旧备用
    failPrimary = false;
    const r2 = await image.generate({ prompt: 'test override', override: { channelId: 'ch_img2', model: 'img-c' } });
    assert.equal(r2.requestedModel, 'img-c'); assert.equal(r2.fallbackUsed, false);
    const lastImg = upstream.requests.filter((x) => x.path === '/v1/images/generations').at(-1);
    assert.equal(lastImg.body.model, 'img-c'); assert.equal(lastImg.headers.authorization, 'Bearer sk-imgtest-img2-333');
    // 新增图片请求设置成功
    assert.ok(r2.images[0].bytes > 0);
    // override 能力不匹配：生图任务选文本模型
    await assert.rejects(() => image.generate({ prompt: 'bad', override: { channelId: 'ch_text', model: 'deepseek-flash' } }), (e) => e.code === 'MODEL_CAPABILITY_MISMATCH' && e.details.required === 'image');
    // 备用模型与主模型相同/选择无备用时可只请求一次
    await store.update({ taskModels: { 'image.generate': { channelId: 'ch_img2', model: 'img-c', fallbackModel: null, thinking: 'auto' } } });
    const r3 = await image.generate({ prompt: 'no fallback' });
    assert.equal(r3.fallbackUsed, false); assert.equal(r3.model, 'img-c');

    // embedding 按任务：ch_img / emb-a
    const e = await emb.embed(['船票与雾']);
    assert.equal(e.model, 'emb-a'); assert.equal(upstream.requests.filter((x) => x.path === '/v1/embeddings').at(-1).headers.authorization, 'Bearer sk-imgtest-img-222');
    // 能力不匹配的 embedding override（选 image 模型）
    await assert.rejects(() => emb.embed(['x'], { override: { channelId: 'ch_img', model: 'img-a' } }), (err) => err.code === 'MODEL_CAPABILITY_MISMATCH');

    // 设置保存仍为任务 ch_img2（override 不落盘）；切回 ch_img 验证
    assert.equal(store.getEffective().taskModels['image.generate'].model, 'img-c');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.2.0 API：通道测试连接/拉取模型（草稿 + 已保存通道）、模型目录、主题读写', async () => {
  const state = {};
  const upstream = await startMockUpstream(async (rec) => {
    if (rec.path === '/v1/models') {
      return { status: 200, body: { data: [{ id: 'deepseek-flash' }, { id: 'img-a' }, { id: 'emb-a' }] } };
    }
    if (rec.path === '/v1/chat/completions') return { status: 200, body: chatBody('OK', { model: rec.body.model }) };
    if (rec.path === '/v1/embeddings') {
      const inputs = Array.isArray(rec.body.input) ? rec.body.input : [rec.body.input];
      return { status: 200, body: { object: 'list', model: rec.body.model, data: inputs.map((t, i) => ({ index: i, embedding: mockEmbeddingVector(t) })) } };
    }
    return { status: 404, body: { error: { message: 'nf' } } };
  });
  const ctx = await startTestApp({ env: {} });
  try {
    const cat = await ctx.api('/api/v1/model-catalog');
    assert.equal(cat.status, 200);
    assert.equal(cat.body.data.tasks.length, 16);
    assert.ok(cat.body.data.tasks.some((t) => t.id === 'style.fit' && t.capability === 'text'));
    assert.deepEqual(cat.body.data.thinkingLevels, ['auto', 'off', 'low', 'high', 'max']);
    assert.ok(cat.body.data.providers.some((p) => p.id === 'deepseek' && p.baseUrl.includes('deepseek.com')));
    // 通过 PUT 保存通道（不落明文回显）
    const put = await ctx.api('/api/v1/settings', { method: 'PUT', body: { channels: [
      { id: 'ch_t', name: '测试通道', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: 'sk-api-channel-secret-999', models: [{ id: 'deepseek-flash', capabilities: ['text'] }, { id: 'img-a', capabilities: ['image'] }, { id: 'emb-a', capabilities: ['embedding'] }] },
    ] } });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.ok(!JSON.stringify(put.body.data.settings).includes('sk-api-channel-secret-999'));
    assert.equal(put.body.data.settings.channels[0].apiKeyMasked.includes('****'), true);
    // 拉取模型列表（已保存通道，使用保存的 Key）
    const fetched = await ctx.api('/api/v1/channels/fetch-models', { method: 'POST', body: { channelId: 'ch_t' } });
    assert.equal(fetched.status, 200, JSON.stringify(fetched.body));
    const ids = fetched.body.data.models.map((m) => m.id);
    assert.ok(ids.includes('deepseek-flash') && ids.includes('img-a') && ids.includes('emb-a'));
    assert.deepEqual(fetched.body.data.models.find((m) => m.id === 'img-a').suggestedCapabilities, ['image']);
    assert.deepEqual(fetched.body.data.models.find((m) => m.id === 'emb-a').suggestedCapabilities, ['embedding']);
    // 测试连接：一次测试通道全部三种能力（文本短对话 + embedding 向量 + 画图只拉模型列表）
    const tested = await ctx.api('/api/v1/channels/test', { method: 'POST', body: { channelId: 'ch_t' } });
    assert.equal(tested.status, 200, JSON.stringify(tested.body));
    assert.equal(tested.body.data.results.length, 3);
    assert.ok(tested.body.data.results.every((r) => r.kind && typeof r.ok === 'boolean'));
    assert.equal(tested.body.data.results.find((r) => r.kind === 'text').ok, true);
    assert.equal(tested.body.data.results.find((r) => r.kind === 'embedding').ok, true);
    assert.equal(tested.body.data.results.find((r) => r.kind === 'image').ok, true);
    assert.equal(tested.body.data.results.find((r) => r.kind === 'embedding').dimensions, 12);
    assert.equal(upstream.requests.some((r) => r.path === '/v1/images/generations'), false, '测试画图通道不应真的生图');
    // 草稿通道测试：__KEEP__ 沿用已保存 Key（用 channelId + channel 草稿）
    const draft = await ctx.api('/api/v1/channels/test', { method: 'POST', body: { channelId: 'ch_t', channel: { id: 'ch_t', name: '测试通道', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: '__KEEP__', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] }, kind: 'text' } });
    assert.equal(draft.status, 200, JSON.stringify(draft.body));
    assert.equal(draft.body.data.ok, true);
    assert.equal(draft.body.data.kind, 'text');
    assert.equal(draft.body.data.results[0].ok, true);
    // 草稿通道漏填 Key（新通道）→ 返回 400 MODEL_NOT_CONFIGURED，不写入设置
    const noKey = await ctx.api('/api/v1/channels/test', { method: 'POST', body: { channel: { name: '草稿', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: '', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] }, kind: 'text' } });
    assert.equal(noKey.status, 400); assert.equal(noKey.body.error.code, 'MODEL_NOT_CONFIGURED');
    // v0.2.1：旧 /models/test 与 /channels/test 共用同一连通测试实现（关闭思考 + max_tokens 64）
    const mtBase = upstream.requests.length;
    const mt = await ctx.api('/api/v1/models/test', { method: 'POST', body: { kind: 'text' } });
    assert.equal(mt.status, 200, JSON.stringify(mt.body));
    assert.equal(mt.body.data.ok, true);
    const mtReq = upstream.requests.slice(mtBase).find((r) => r.path === '/v1/chat/completions');
    assert.ok(mtReq, '旧 /models/test 应发起一次文本对话');
    assert.equal(mtReq.body.max_tokens, 64);
    assert.equal(mtReq.body.reasoning_effort, 'none');
    // 主题保存/读取
    const th = await ctx.api('/api/v1/settings', { method: 'PUT', body: { theme: 'system' } });
    assert.equal(th.status, 200); assert.equal(th.body.data.settings.theme, 'system');
    const gs = await ctx.api('/api/v1/settings');
    assert.equal(gs.body.data.settings.theme, 'system');
    const bad = await ctx.api('/api/v1/settings', { method: 'PUT', body: { theme: 'blue' } });
    assert.equal(bad.status, 400);
  } finally {
    await ctx.close();
    await upstream.close();
  }
});
