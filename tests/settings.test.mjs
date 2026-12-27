import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { buildEnvLayer, sanitizeSettingsPatch, SettingsStore } from '../src/config/settings.js';
import { DEFAULT_SETTINGS } from '../src/config/defaults.js';
import { parseEnvText } from '../src/config/env.js';
import { createLogger } from '../src/core/logger.js';
import { makeTempDir, silentLogger } from './helpers.mjs';

test('env：parseEnvText 与 buildEnvLayer 映射', () => {
  const env = parseEnvText('# comment\nexport A=1\nB="x y"\nC=hello # tail\n');
  assert.deepEqual(env, { A: '1', B: 'x y', C: 'hello' });
  const layer = buildEnvLayer({
    LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_API_KEY: 'k-llm', LLM_MODEL: 'deepseek-flash', LLM_MODEL_PRO: 'deepseek-v4-pro',
    IMAGE_BASE_URL: 'https://api.siliconflow.cn/v1', IMAGE_API_KEY: 'k-img', IMAGE_MODEL: 'img', IMAGE_MODEL_FALLBACK: 'img2',
    EMBEDDING_BASE_URL: 'https://api.siliconflow.cn/v1', EMBEDDING_API_KEY: 'k-emb', EMBEDDING_MODEL: 'bge-m3',
    PORT: '9001', MARKET_REGISTRY_URL: 'https://example.com/registry.json',
  });
  assert.equal(layer.textModel.model, 'deepseek-flash');
  assert.equal(layer.imageModel.fallbackModel, 'img2');
  assert.equal(layer.embedding.model, 'bge-m3');
  assert.equal(layer.server.port, 9001);
  assert.equal(layer.market.registryUrl, 'https://example.com/registry.json');
  assert.equal(layer.textModel.provider, undefined); // 默认值由 DEFAULT_SETTINGS 提供
  assert.equal(buildEnvLayer({ PORT: 'not-a-port' }).server, undefined);
});

test('settings：默认值 ← env ← data/settings.json 优先级；密钥只回显掩码', async () => {
  const dir = await makeTempDir('settings');
  try {
    const file = path.join(dir, 'data', 'settings.json');
    await fsp.mkdir(path.dirname(file), { recursive: true });
    await fsp.writeFile(file, JSON.stringify({ textModel: { model: 'saved-model' }, theme: 'dark' }));
    const env = { LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_API_KEY: 'sk-env-secret-123456', LLM_MODEL: 'env-model', PORT: '9999' };
    const store = new SettingsStore({ filePath: file, env, logger: silentLogger });
    await store.ready();
    const eff = store.getEffective();
    assert.equal(eff.textModel.model, 'saved-model'); // settings.json 优先于 env
    assert.equal(eff.textModel.apiKey, 'sk-env-secret-123456');
    assert.equal(eff.theme, 'dark');
    assert.equal(eff.server.port, 9999);
    assert.equal(eff.imageModel.provider, 'siliconflow'); // 默认值
    assert.equal(eff.retrieval.mode, 'auto');

    const pub = store.getPublic();
    const text = JSON.stringify(pub);
    assert.ok(!text.includes('sk-env-secret-123456'));
    assert.equal(pub.textModel.apiKey, '');
    assert.equal(pub.textModel.apiKeyConfigured, true);
    assert.equal(pub.textModel.apiKeyMasked, 'sk-****3456');
    assert.equal(pub.imageModel.apiKeyConfigured, false);
    assert.equal(pub.apiToken.tokenConfigured, false);
    assert.equal(pub.apiToken.token, '');
    assert.equal(store.isTextModelConfigured(), true);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('settings：密钥更新语义（省略/__KEEP__/空串清空/新值）、apiToken 校验与持久化', async () => {
  const dir = await makeTempDir('settings2');
  try {
    const file = path.join(dir, 'settings.json');
    const env = { LLM_API_KEY: 'sk-env-secret-123456' };
    const store = new SettingsStore({ filePath: file, env, logger: silentLogger });
    await store.ready();
    // 省略 apiKey：保持 env 值不变
    await store.update({ theme: 'dark', textModel: { model: 'deepseek-flash-2' } });
    assert.equal(store.getEffective().textModel.apiKey, 'sk-env-secret-123456');
    assert.equal(store.getEffective().theme, 'dark');
    // __KEEP__ 同省略
    await store.update({ textModel: { apiKey: '__KEEP__' } });
    assert.equal(store.getEffective().textModel.apiKey, 'sk-env-secret-123456');
    // 新值覆盖 env
    await store.update({ textModel: { apiKey: 'sk-new-secret-987654' } });
    assert.equal(store.getEffective().textModel.apiKey, 'sk-new-secret-987654');
    assert.equal(store.getPublic().textModel.apiKeyMasked, 'sk-****7654');
    // 空串清空（覆盖 env）：apiKeyConfigured → false
    await store.update({ textModel: { apiKey: '' } });
    assert.equal(store.getEffective().textModel.apiKey, '');
    assert.equal(store.getPublic().textModel.apiKeyConfigured, false);
    assert.equal(store.isTextModelConfigured(), false);
    // 持久化文件只保存 saved 层，不写入 env 密钥
    const savedText = await fsp.readFile(file, 'utf8');
    assert.ok(!savedText.includes('sk-env-secret-123456'));
    assert.ok(savedText.includes('"apiKey": ""'));
    assert.ok(savedText.includes('deepseek-flash-2'));

    // apiToken：至少 8 位、无空白；启用前必须有 token
    await assert.rejects(() => store.update({ apiToken: { enabled: true } }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.update({ apiToken: { token: 'short' } }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.update({ apiToken: { token: 'has space 12345' } }), (e) => e.code === 'VALIDATION_ERROR');
    const pub = await store.update({ apiToken: { enabled: true, token: 'token-abcdef-123456' } });
    assert.equal(pub.apiToken.enabled, true);
    assert.equal(pub.apiToken.tokenConfigured, true);
    assert.equal(pub.apiToken.token, '');
    assert.ok(!JSON.stringify(pub).includes('token-abcdef-123456'));
    assert.ok(pub.apiToken.tokenMasked.includes('****'));
    assert.ok(!(await fsp.readFile(file, 'utf8')).includes('token-abcdef-123456') === false); // 明文只在本地 settings.json（预期）

    // 重新加载：saved 优先
    const store2 = new SettingsStore({ filePath: file, env, logger: silentLogger });
    await store2.ready();
    assert.equal(store2.getEffective().apiToken.enabled, true);
    assert.equal(store2.getEffective().apiToken.token, 'token-abcdef-123456');
    assert.equal(store2.getEffective().theme, 'dark');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('settings：校验失败路径', async () => {
  assert.throws(() => sanitizeSettingsPatch({ unknown: 1 }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ theme: 'blue' }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ retrieval: { mode: 'magic' } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ embedding: { provider: 'openai' } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ textModel: { baseUrl: 'ftp://x' } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ textModel: { baseUrl: 'not a url' } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ server: { port: 70000 } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ server: { port: 8787, host: '0.0.0.0' } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ textModel: { unknownKey: 1 } }), (e) => e.code === 'VALIDATION_ERROR');
  assert.throws(() => sanitizeSettingsPatch({ autoUpdateCheck: 'yes' }), (e) => e.code === 'VALIDATION_ERROR');
  assert.deepEqual(sanitizeSettingsPatch({ theme: 'dark', retrieval: { mode: 'local', exampleLimit: 5 } }), { theme: 'dark', retrieval: { mode: 'local', exampleLimit: 5 } });

  const dir = await makeTempDir('settings3');
  try {
    const store = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env: {}, logger: silentLogger });
    await store.ready();
    // 跨字段校验：chunkMaxChars < chunkTargetChars
    await assert.rejects(() => store.update({ retrieval: { chunkTargetChars: 9000, chunkMaxChars: 8000 } }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => store.update({ retrieval: { chunkOverlapChars: 9000 } }), (e) => e.code === 'VALIDATION_ERROR');
    assert.equal(store.getEffective().retrieval.chunkTargetChars, DEFAULT_SETTINGS.retrieval.chunkTargetChars); // 失败不落盘
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('settings：损坏的 settings.json 会被备份重置并注册密钥脱敏', async () => {
  const dir = await makeTempDir('settings4');
  try {
    const file = path.join(dir, 'settings.json');
    await fsp.writeFile(file, '{ not json');
    let out = '';
    const logger = createLogger({ stream: { write: (s) => { out += s; } }, level: 'debug' });
    const store = new SettingsStore({ filePath: file, env: { LLM_API_KEY: 'sk-env-secret-123456' }, logger });
    await store.ready();
    assert.equal(store.getEffective().theme, 'light');
    const names = await fsp.readdir(dir);
    assert.ok(names.some((n) => n.startsWith('settings.json.corrupt-')));
    logger.info('调用模型，key=sk-env-secret-123456');
    assert.ok(!out.includes('sk-env-secret-123456'));
    assert.ok(out.includes('***'));
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
