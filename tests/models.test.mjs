import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { SettingsStore } from '../src/config/settings.js';
import { LLMAdapter, DEEPSEEK_MAX_OUTPUT_TOKENS, isOfficialDeepSeekConfig, resolveRequestMaxTokens } from '../src/models/llm.js';
import { EmbeddingAdapter } from '../src/models/embedding.js';
import { ImageAdapter, sniffImageMime } from '../src/models/image.js';
import { makeTempDir, silentLogger, startMockUpstream, modelEnv, chatBody, mockEmbeddingVector, sleep } from './helpers.mjs';

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=', 'base64');

async function makeSettings(dir, env = {}) {
  const store = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env, logger: silentLogger });
  await store.ready();
  return store;
}

test('LLMAdapter：未配置返回 MODEL_NOT_CONFIGURED；已配置判定', async () => {
  const dir = await makeTempDir('llm0');
  try {
    const settings = await makeSettings(dir, {});
    const llm = new LLMAdapter({ settings, logger: silentLogger });
    assert.equal(llm.isConfigured(), false);
    await assert.rejects(() => llm.chat({ messages: [{ role: 'user', content: 'hi' }] }), (e) => e.code === 'MODEL_NOT_CONFIGURED' && e.status === 400 && /设置/.test(e.message));
    await assert.rejects(() => llm.testConnection(), (e) => e.code === 'MODEL_NOT_CONFIGURED');
    await assert.rejects(() => llm.listModels(), (e) => e.code === 'MODEL_NOT_CONFIGURED');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('LLMAdapter：chat / chatJson 请求格式、响应解析与 JSON 容错', async () => {
  const dir = await makeTempDir('llm1');
  let upstream;
  try {
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/v1/chat/completions') {
        const rf = rec.body.response_format?.type === 'json_object';
        const user = rec.body.messages?.[1]?.content || '';
        if (rf) return { status: 200, body: chatBody('```json\n{"answer": 42, "ok": true}\n```', { model: rec.body.model }) };
        return { status: 200, body: chatBody(`你好，${user.slice(-4)}`, { model: rec.body.model, usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 } }) };
      }
      return { status: 404, body: { error: { message: 'nf' } } };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const llm = new LLMAdapter({ settings, logger: silentLogger });
    assert.equal(llm.isConfigured(), true);
    const res = await llm.chat({ messages: [{ role: 'system', content: 's' }, { role: 'user', content: '请回复你好' }], maxTokens: 50 });
    assert.ok(res.content.startsWith('你好'));
    assert.equal(res.model, 'deepseek-flash');
    assert.equal(res.usage.totalTokens, 12);
    assert.equal(res.usage.promptTokens, 5);
    const req = upstream.requests[0];
    assert.equal(req.headers.authorization, 'Bearer test-llm-key-123456');
    assert.equal(req.body.model, 'deepseek-flash');
    // v0.5.0：测试 env 默认 provider=deepseek（官方规则），生成请求 max_tokens 自动 393216
    assert.equal(req.body.max_tokens, 393216);
    assert.equal(req.body.temperature, 0.2);
    assert.equal(req.body.stream, false);
    assert.equal(req.body.response_format, undefined);

    const jsonRes = await llm.chatJson({ messages: [{ role: 'user', content: '输出 JSON' }], temperature: 0.1 });
    assert.deepEqual(jsonRes.data, { answer: 42, ok: true });
    const req2 = upstream.requests[1];
    assert.deepEqual(req2.body.response_format, { type: 'json_object' });
    assert.equal(req2.body.temperature, 0.1);
    const alias = await llm.json({ messages: [{ role: 'user', content: 'JSON' }] });
    assert.equal(alias.data.ok, true);
    assert.equal(upstream.requests.length, 3);
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('LLMAdapter：上游不支持 response_format 时自动去掉重试；响应不是 JSON 报 MODEL_BAD_RESPONSE', async () => {
  const dir = await makeTempDir('llm2');
  let upstream;
  try {
    upstream = await startMockUpstream(async (rec) => {
      if (rec.body.response_format) {
        return { status: 400, body: { error: { message: 'response_format is not supported by this model' } } };
      }
      return { status: 200, body: chatBody(rec.body.messages[0].content.includes('JSON') ? '{"ok":true}' : 'plain', { model: rec.body.model }) };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const llm = new LLMAdapter({ settings, logger: silentLogger });
    const out = await llm.chatJson({ messages: [{ role: 'user', content: '请输出 JSON' }], retries: 0 });
    assert.deepEqual(out.data, { ok: true });
    assert.equal(upstream.requests.length, 2);
    assert.ok(upstream.requests[0].body.response_format);
    assert.equal(upstream.requests[1].body.response_format, undefined);

    upstream.setHandler(async () => ({ status: 200, body: chatBody('这不是 JSON 哦') }));
    await assert.rejects(() => llm.chatJson({ messages: [{ role: 'user', content: 'JSON' }], retries: 0 }), (e) => e.code === 'MODEL_BAD_RESPONSE');
    upstream.setHandler(async () => ({ status: 200, body: chatBody('') }));
    await assert.rejects(() => llm.chat({ messages: [{ role: 'user', content: 'x' }], retries: 0 }), (e) => e.code === 'MODEL_BAD_RESPONSE');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('LLMAdapter：错误归一化（401/429/400/500）、429 重试、超时与网络错误', async () => {
  const dir = await makeTempDir('llm3');
  let upstream;
  try {
    let mode = '401';
    upstream = await startMockUpstream(async (rec) => {
      if (mode === '401') return { status: 401, body: { error: { message: 'invalid api key test-llm-key-123456' } } };
      if (mode === '429') return { status: 429, body: { error: { message: 'rate limited' } } };
      if (mode === '400') return { status: 400, body: { error: { message: 'bad model' } } };
      if (mode === '500') return { status: 500, body: { error: { message: 'server exploded' } } };
      if (mode === '500-then-ok') { mode = 'ok'; return { status: 200, body: chatBody('OK') }; }
      if (mode === 'slow') { await sleep(250); return { status: 200, body: chatBody('late') }; }
      return { status: 200, body: chatBody('OK-2') };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const llm = new LLMAdapter({ settings, logger: silentLogger });
    const messages = [{ role: 'user', content: 'hello' }];

    mode = '401';
    await assert.rejects(() => llm.chat({ messages, retries: 0 }), (e) => e.code === 'MODEL_AUTH_FAILED' && e.status === 502 && !e.message.includes('test-llm-key') && !JSON.stringify(e.details).includes('test-llm-key'));
    assert.equal(upstream.requests.length, 1);

    mode = '429';
    await assert.rejects(() => llm.chat({ messages, retries: 0 }), (e) => e.code === 'MODEL_RATE_LIMITED' && e.status === 429);

    mode = '400';
    await assert.rejects(() => llm.chat({ messages, retries: 0 }), (e) => e.code === 'MODEL_BAD_REQUEST' && e.details.upstreamStatus === 400);

    mode = '500';
    const before = upstream.requests.length;
    await assert.rejects(() => llm.chat({ messages, retries: 1 }), (e) => e.code === 'MODEL_UPSTREAM_ERROR');
    assert.equal(upstream.requests.length - before, 2, '5xx 应重试 1 次');

    mode = '500-then-ok';
    const recovered = await llm.chat({ messages, retries: 1 });
    assert.equal(recovered.content, 'OK');

    mode = 'slow';
    const t0 = Date.now();
    await assert.rejects(() => llm.chat({ messages, retries: 0, timeoutMs: 60 }), (e) => e.code === 'MODEL_TIMEOUT' && e.status === 504);
    assert.ok(Date.now() - t0 < 2000);

    // 网络错误：指向未监听端口
    const deadSettings = await makeSettings(await makeTempDir('llm3b'), { ...modelEnv(upstream), LLM_BASE_URL: 'http://127.0.0.1:1/v1' });
    const deadLlm = new LLMAdapter({ settings: deadSettings, logger: silentLogger });
    await assert.rejects(() => deadLlm.chat({ messages, retries: 0, timeoutMs: 2000 }), (e) => e.code === 'MODEL_NETWORK_ERROR' && e.status === 502);
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('LLMAdapter：chatStream SSE 增量、[DONE]、错误与回退 JSON 响应；listModels / testConnection', async () => {
  const dir = await makeTempDir('llm4');
  let upstream;
  try {
    let streamMode = 'ok';
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/v1/models') {
        if (streamMode === 'models-fail') return { status: 401, body: { error: { message: 'nope' } } };
        return { status: 200, body: { object: 'list', data: [{ id: 'deepseek-flash', owned_by: 'deepseek' }, { id: 'deepseek-v4-pro', owned_by: 'deepseek' }] } };
      }
      if (rec.path === '/v1/chat/completions') {
        if (!rec.body.stream) return { status: 200, body: chatBody('OK', { model: rec.body.model }) };
        if (streamMode === '401') return { status: 401, body: { error: { message: 'bad key' } } };
        if (streamMode === 'error-event') return { sse: [{ choices: [{ delta: { content: '半' } }] }, { error: { message: 'stream blew up' } }] };
        if (streamMode === 'json-fallback') return { status: 200, body: chatBody('直接返回的 JSON 内容', { model: rec.body.model }) };
        return {
          sse: [
            { id: 'c1', model: rec.body.model, choices: [{ index: 0, delta: { role: 'assistant', content: '你' } }] },
            { id: 'c1', model: rec.body.model, choices: [{ index: 0, delta: { content: '好' } }] },
            { id: 'c1', model: rec.body.model, choices: [{ index: 0, delta: { content: '呀' } }] },
            { id: 'c1', model: rec.body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 3, total_tokens: 6 } },
          ],
        };
      }
      return { status: 404, body: {} };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const llm = new LLMAdapter({ settings, logger: silentLogger });
    const messages = [{ role: 'user', content: '写一句' }];

    const deltas = [];
    const streamed = await llm.chatStream({ messages, onDelta: (d) => deltas.push(d), temperature: 0.7 });
    assert.deepEqual(deltas, ['你', '好', '呀']);
    assert.equal(streamed.content, '你好呀');
    assert.equal(streamed.finishReason, 'stop');
    assert.equal(streamed.model, 'deepseek-flash');
    assert.equal(streamed.usage.total_tokens, 6);
    const sreq = upstream.requests.find((r) => r.body?.stream === true);
    assert.ok(sreq, '应以 stream:true 请求');
    assert.match(sreq.headers.accept, /text\/event-stream/);

    streamMode = 'json-fallback';
    const fallback = await llm.chatStream({ messages, onDelta: () => {} });
    assert.equal(fallback.content, '直接返回的 JSON 内容');

    streamMode = '401';
    await assert.rejects(() => llm.chatStream({ messages }), (e) => e.code === 'MODEL_AUTH_FAILED');

    streamMode = 'error-event';
    const seen = [];
    await assert.rejects(() => llm.chatStream({ messages, onDelta: (d) => seen.push(d) }), (e) => e.code === 'MODEL_UPSTREAM_ERROR' && /blew up/.test(e.message));
    assert.deepEqual(seen, ['半']);

    streamMode = 'ok';
    const models = await llm.listModels();
    assert.deepEqual(models.models.map((m) => m.id), ['deepseek-flash', 'deepseek-v4-pro']);
    const tc = await llm.testConnection();
    assert.equal(tc.ok, true);
    assert.equal(tc.model, 'deepseek-flash');
    assert.equal(tc.thinking, 'off');
    // v0.2.1：连通测试明确关闭思考（DeepSeek 官方 → reasoning_effort:none）并提高 max_tokens，避免思考耗尽输出导致偶发空内容。
    assert.equal(upstream.requests.at(-1).body.max_tokens, 64);
    assert.equal(upstream.requests.at(-1).body.reasoning_effort, 'none');

    streamMode = 'models-fail';
    await assert.rejects(() => llm.listModels(), (e) => e.code === 'MODEL_AUTH_FAILED');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.2.1 LLMAdapter.testConnection：关闭思考 + max_tokens 64；空内容/长度截断自动重试一次；非固定回复；非思考型通道剥离思考参数后成功；鉴权错误不重试', async () => {
  const dir = await makeTempDir('llm-connect');
  let upstream;
  try {
    let phase = 'deepseek';
    let call = 0;
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path !== '/v1/chat/completions') return { status: 404, body: {} };
      call++;
      if (phase === 'deepseek') {
        if (call === 1) return { status: 200, body: chatBody('', { model: rec.body.model, finish: 'length', usage: { prompt_tokens: 11, completion_tokens: 64, total_tokens: 75, completion_tokens_details: { reasoning_tokens: 64 } } }) };
        return { status: 200, body: chatBody('可以连通（非 OK 固定串）', { model: rec.body.model, finish: 'stop' }) };
      }
      if (phase === 'legacy-strip') {
        if (rec.body.reasoning_effort !== undefined || rec.body.enable_thinking !== undefined) {
          // 只返回通用 400（不含 reasoning 关键词）：依赖 lenientThinkingStrip 剥离思考参数重试
          return { status: 400, body: { error: { message: 'invalid request body: unexpected field' } } };
        }
        return { status: 200, body: chatBody('连上了', { model: rec.body.model, finish: 'stop' }) };
      }
      return { status: 401, body: { error: { message: 'bad key' } } };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const llm = new LLMAdapter({ settings, logger: silentLogger });

    // 1) DeepSeek 官方：显式 thinking off → reasoning_effort:'none'；max_tokens:64；首次空内容 finish=length → 自动重试成功；不依赖固定 'OK'
    const tc = await llm.testConnection();
    assert.equal(tc.ok, true);
    assert.equal(tc.thinking, 'off');
    assert.equal(tc.reply, '可以连通（非 OK 固定串）');
    assert.equal(tc.finishReason, 'stop');
    assert.equal(call, 2, '空内容响应应自动重试 1 次');
    const reqs = upstream.requests.filter((r) => r.path === '/v1/chat/completions');
    assert.equal(reqs.length, 2);
    for (const r of reqs) {
      assert.equal(r.body.max_tokens, 64);
      assert.equal(r.body.reasoning_effort, 'none');
      assert.equal(r.body.messages[0].content, '请只回复两个字符：OK');
    }

    // 2) 非思考型自定义通道拒绝思考参数（通用 400）→ 剥离参数后重试一次成功；仍不带固定回复判定
    phase = 'legacy-strip';
    await sleep(350);
    const before2 = upstream.requests.length;
    const tc2 = await llm.testConnection({
      channel: { id: 'ch_plain', name: '非思考通道', provider: 'custom', baseUrl: upstream.baseUrl, apiKey: 'test-connect-key-123456', models: [{ id: 'plain-model', capabilities: ['text'], thinking: false }] },
      model: 'plain-model',
    });
    assert.equal(tc2.ok, true);
    assert.equal(tc2.reply, '连上了');
    assert.equal(tc2.thinking, 'off');
    const reqs2 = upstream.requests.slice(before2).filter((r) => r.path === '/v1/chat/completions');
    assert.equal(reqs2.length, 2, '被拒后应剥离思考参数重试一次');
    assert.equal(reqs2[0].body.reasoning_effort, 'none');
    assert.equal(reqs2[0].body.max_tokens, 64);
    assert.equal(reqs2[1].body.reasoning_effort, undefined);
    assert.equal(reqs2[1].body.enable_thinking, undefined);
    assert.equal(reqs2[1].body.max_tokens, 64);

    // 3) 鉴权失败不重试（只 1 次请求）
    phase = 'auth';
    await sleep(350);
    const before3 = upstream.requests.length;
    await assert.rejects(() => llm.testConnection({ channel: { id: 'ch_auth', name: '鉴权失败', provider: 'deepseek', baseUrl: upstream.baseUrl, apiKey: 'test-connect-key-123456', models: [{ id: 'deepseek-flash', capabilities: ['text'] }] }, model: 'deepseek-flash' }), (e) => e.code === 'MODEL_AUTH_FAILED');
    assert.equal(upstream.requests.slice(before3).filter((r) => r.path === '/v1/chat/completions').length, 1, '鉴权错误不应重试');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('EmbeddingAdapter：批量请求、乱序 index 排序、维度校验、未配置与错误', async () => {
  const dir = await makeTempDir('emb');
  let upstream;
  try {
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path !== '/v1/embeddings') return { status: 404, body: {} };
      if (rec.body.model === 'bad-model') return { status: 401, body: { error: { message: 'no permission test-embed-key-123456' } } };
      if (rec.body.model === 'dim-model') return { status: 200, body: { model: rec.body.model, data: rec.body.input.map((t, i) => ({ index: i, embedding: i === 0 ? [1, 2] : [1, 2, 3] })) } };
      const inputs = rec.body.input;
      return {
        status: 200,
        body: {
          object: 'list', model: rec.body.model,
          // 故意打乱顺序：验证按 index 排序
          data: inputs.map((t, i) => ({ object: 'embedding', index: i, embedding: mockEmbeddingVector(t) })).reverse(),
        },
      };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const emb = new EmbeddingAdapter({ settings, logger: silentLogger });
    assert.equal(emb.isConfigured(), true);
    assert.equal(emb.getConfig().model, 'bge-m3-mock');
    const res = await emb.embed(['船票与雾', '修罗场', '灯塔的回信'], { batchSize: 2 });
    assert.equal(res.vectors.length, 3);
    assert.equal(res.dimensions, 12);
    assert.equal(res.batches, 2);
    assert.equal(upstream.requests.length, 2);
    assert.deepEqual(upstream.requests[0].body.input, ['船票与雾', '修罗场']);
    assert.deepEqual(upstream.requests[1].body.input, ['灯塔的回信']);
    assert.equal(upstream.requests[0].body.model, 'bge-m3-mock');
    assert.equal(upstream.requests[0].headers.authorization, 'Bearer test-embed-key-123456');
    // index=0 的向量应来自第一句文本
    assert.deepEqual(res.vectors[0], mockEmbeddingVector('船票与雾'));

    const empty = await emb.embed([]);
    assert.deepEqual(empty.vectors, []);
    assert.equal(empty.dimensions, 0);
    await assert.rejects(() => emb.embed(['']), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => emb.embed('not-array'), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => emb.embed(['x'], { model: 'bad-model', retries: 0 }), (e) => e.code === 'MODEL_AUTH_FAILED' && !JSON.stringify(e.details || {}).includes('test-embed-key'));
    await assert.rejects(() => emb.embed(['a', 'b'], { model: 'dim-model' }), (e) => e.code === 'MODEL_BAD_RESPONSE' && /维度/.test(e.message));

    const tc = await emb.testConnection();
    assert.equal(tc.ok, true);
    assert.equal(tc.dimensions, 12);

    // local provider / 未配置
    await settings.update({ embedding: { provider: 'local' } });
    assert.equal(emb.isConfigured(), false);
    await assert.rejects(() => emb.embed(['x']), (e) => e.code === 'EMBEDDING_NOT_CONFIGURED' && e.status === 400);
    await settings.update({ embedding: { provider: 'siliconflow', apiKey: '' } });
    assert.equal(emb.isConfigured(), false);
    await assert.rejects(() => emb.testConnection(), (e) => e.code === 'EMBEDDING_NOT_CONFIGURED');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('ImageAdapter：b64_json / url 保存本地、参数与请求头、fallback、错误与 listModels', async () => {
  const dir = await makeTempDir('img');
  let upstream;
  try {
    let imgMode = 'b64';
    upstream = await startMockUpstream(async (rec) => {
      if (rec.path === '/v1/models') {
        return { status: 200, body: { data: [{ id: 'image-main' }, { id: 'image-fallback' }, { id: 'other' }] } };
      }
      if (rec.path === '/files/pic.png') return { status: 200, raw: PNG_1X1, contentType: 'image/png' };
      if (rec.path === '/v1/images/generations') {
        if (rec.body.model === 'image-fallback' && imgMode === 'fallback') return { status: 200, body: { model: 'image-fallback', data: [{ b64_json: PNG_1X1.toString('base64'), seed: 7 }] } };
        if (rec.body.model === 'image-fallback' && imgMode === 'bad') return { status: 400, body: { error: { message: 'fallback rejected too' } } };
        if (rec.body.model === 'image-main') {
          if (imgMode === 'b64') return { status: 200, body: { model: 'image-main', data: [{ b64_json: PNG_1X1.toString('base64'), seed: 11 }] } };
          if (imgMode === 'url') return { status: 200, body: { model: 'image-main', data: [{ url: `${upstream.origin}/files/pic.png` }] } };
          if (imgMode === 'bad') return { status: 400, body: { error: { message: 'prompt rejected' } } };
          if (imgMode === 'garbage') return { status: 200, body: { model: 'image-main', data: [{ b64_json: Buffer.from('not an image at all').toString('base64') }] } };
        }
        if (imgMode === 'fallback') return { status: 400, body: { error: { message: 'primary failed' } } };
        return { status: 500, body: { error: { message: 'down' } } };
      }
      return { status: 404, body: {} };
    });
    const settings = await makeSettings(dir, modelEnv(upstream));
    const imagesDir = path.join(dir, 'images');
    const image = new ImageAdapter({ settings, imagesDir, logger: silentLogger });
    assert.equal(image.isConfigured(), true);

    assert.equal(sniffImageMime(PNG_1X1), 'image/png');
    assert.equal(sniffImageMime(Buffer.from('nope')), null);

    imgMode = 'b64';
    const r1 = await image.generate({ prompt: '一只在雾港写信的猫', size: '1024x1536', seed: 99 });
    assert.equal(r1.fallbackUsed, false);
    assert.equal(r1.model, 'image-main');
    assert.equal(r1.images.length, 1);
    assert.equal(r1.images[0].mime, 'image/png');
    assert.equal(r1.images[0].seed, 11);
    assert.ok(r1.images[0].fileName.endsWith('.png'));
    assert.deepEqual(await fsp.readFile(r1.images[0].absolutePath), PNG_1X1);
    const req1 = upstream.requests.find((r) => r.path === '/v1/images/generations');
    assert.equal(req1.headers['x-enable-watermark'], '0');
    assert.equal(req1.headers.authorization, 'Bearer test-image-key-123456');
    assert.equal(req1.body.image_size, '1024x1536');
    assert.equal(req1.body.batch_size, 1);
    assert.equal(req1.body.seed, 99);
    assert.equal(req1.body.prompt, '一只在雾港写信的猫');
    assert.equal(req1.body.model, 'image-main');

    imgMode = 'url';
    const r2 = await image.generate({ prompt: 'url 模式', negativePrompt: '低清晰度' });
    assert.equal(r2.images[0].fileName.endsWith('.png'), true);
    assert.deepEqual(await fsp.readFile(r2.images[0].absolutePath), PNG_1X1);
    const req2 = upstream.requests.filter((r) => r.path === '/v1/images/generations').at(-1);
    assert.equal(req2.body.image_size, '1024x1024');
    assert.equal(req2.body.negative_prompt, '低清晰度');
    assert.ok(upstream.requests.some((r) => r.path === '/files/pic.png'));

    // fallback：主模型 400 → 备用模型成功
    imgMode = 'fallback';
    const r3 = await image.generate({ prompt: '需要备用模型' });
    assert.equal(r3.fallbackUsed, true);
    assert.equal(r3.requestedModel, 'image-main');
    assert.equal(r3.model, 'image-fallback');
    assert.ok(r3.images[0].bytes > 0);

    // 非图片内容 → MODEL_BAD_RESPONSE（并尝试 fallback 后仍未成功）
    imgMode = 'garbage';
    await assert.rejects(() => image.generate({ prompt: '坏数据' }), (e) => e.code === 'MODEL_BAD_RESPONSE' || e.code === 'MODEL_UPSTREAM_ERROR');
    imgMode = 'bad';
    await assert.rejects(() => image.generate({ prompt: 'x' }), (e) => e.code === 'MODEL_BAD_REQUEST' && Array.isArray(e.details.modelsTried));

    await assert.rejects(() => image.generate({ prompt: '   ' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => image.generate({ prompt: 'ok', size: 'big' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => image.generate({ prompt: 'ok', n: 9 }), (e) => e.code === 'VALIDATION_ERROR');

    imgMode = 'b64';
    const tc = await image.testConnection();
    assert.equal(tc.ok, true);
    assert.equal(tc.modelAvailable, true);
    assert.equal(tc.fallbackAvailable, true);
    assert.match(tc.note, /未生成图片/);
    const models = await image.listModels();
    assert.equal(models.models.length, 3);

    await settings.update({ imageModel: { apiKey: '' } });
    assert.equal(image.isConfigured(), false);
    await assert.rejects(() => image.generate({ prompt: 'x' }), (e) => e.code === 'MODEL_NOT_CONFIGURED' && e.details.setting === 'imageModel.apiKey');
  } finally {
    if (upstream) await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('v0.4.3/v0.5.0 LLMAdapter：官方 DeepSeek 生成请求 max_tokens 自动 393216（chat/chatJson/chatStream），testConnection 仍 64；其它供应商保持原值', async () => {
  const dir = await makeTempDir('llm-max');
  try {
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
      const body = init.body ? JSON.parse(String(init.body)) : null;
      seen.push({ url: String(url), body });
      if (body && body.stream) {
        const sse = 'data: {"choices":[{"delta":{"content":"好"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":1,"total_tokens":4}}\n\ndata: [DONE]\n\n';
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }
      const content = body?.response_format ? '{"ok":true}' : '好';
      return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 }, model: body?.model }), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const settings = await makeSettings(dir, { LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_API_KEY: 'sk-unit-test-123456', LLM_MODEL: 'deepseek-flash', LLM_MODEL_PRO: 'deepseek-v4-pro' });
    const llm = new LLMAdapter({ settings, logger: silentLogger, fetchImpl, sleepImpl: async () => {} });
    assert.equal(DEEPSEEK_MAX_OUTPUT_TOKENS, 393216);
    assert.equal(isOfficialDeepSeekConfig({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' }), true);
    assert.equal(isOfficialDeepSeekConfig({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com' }), true);
    assert.equal(isOfficialDeepSeekConfig({ provider: 'custom', baseUrl: 'https://api.deepseek.com/v1' }), true);
    // provider 标记为 deepseek 即视为官方通道（v0.4.3 规则）；其它 provider 且非 deepseek.com 主机才保持原值
    assert.equal(isOfficialDeepSeekConfig({ provider: 'deepseek', baseUrl: 'http://127.0.0.1:9999/v1' }), true);
    assert.equal(isOfficialDeepSeekConfig({ provider: 'custom', baseUrl: 'http://127.0.0.1:9999/v1' }), false);
    const customCfg = { provider: 'custom', baseUrl: 'http://127.0.0.1:9/v1' };
    assert.equal(resolveRequestMaxTokens(customCfg, 700), 700);
    assert.equal(resolveRequestMaxTokens({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' }, 700), 393216);
    assert.equal(resolveRequestMaxTokens({ provider: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' }, 64, { autoMax: false }), 64);
    const messages = [{ role: 'user', content: 'hi' }];
    await llm.chat({ messages, maxTokens: 50 });
    await llm.chatJson({ messages, maxTokens: 700 });
    await llm.chatStream({ messages, maxTokens: 900, onDelta: () => {} });
    const calls = seen.filter((x) => x.body && x.body.messages);
    assert.equal(calls.length, 3, 'chat / chatJson / chatStream 各一次请求');
    for (const req of calls) {
      assert.equal(req.body.max_tokens, 393216, '官方 DeepSeek 生成类请求一律 393216');
      assert.equal('autoMaxTokens' in req.body, false, '内部开关不得进入请求体');
    }
    assert.ok(calls[0].url.includes('api.deepseek.com'));
    // testConnection：保留 max_tokens 64（不受自动上限影响），并关闭思考
    await llm.testConnection();
    const tc = seen.filter((x) => x.body && x.body.messages).at(-1);
    assert.equal(tc.body.max_tokens, 64);
    assert.equal(tc.body.reasoning_effort, 'none');
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

