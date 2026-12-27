import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { tokenize, STOPWORDS, STOP_BIGRAMS } from '../src/retrieval/tokenize.js';
import { BM25Index } from '../src/retrieval/bm25.js';
import { cosineSimilarity, rankByVector, normalizeScores } from '../src/retrieval/vector.js';
import { combineScores } from '../src/retrieval/hybrid.js';
import { ExamplesStore } from '../src/taste/examplesStore.js';
import { ExampleSearch } from '../src/taste/exampleSearch.js';
import { EmbeddingAdapter } from '../src/models/embedding.js';
import { SettingsStore } from '../src/config/settings.js';
import { KeyedLock } from '../src/core/lock.js';
import { makeTempDir, silentLogger, startMockUpstream, mockEmbeddingVector } from './helpers.mjs';

test('tokenize：中文二元组、英文小写整词、停用词与标点', () => {
  const tokens = tokenize('修罗场里，她递出半枚船票。Hello DeepFin 2026！');
  assert.ok(tokens.includes('修罗'));
  assert.ok(tokens.includes('罗场'));
  assert.ok(tokens.includes('船票'));
  assert.ok(tokens.includes('hello'));
  assert.ok(tokens.includes('deepfin'));
  assert.ok(tokens.includes('2026'));
  assert.ok(!tokens.includes('，'));
  assert.ok(!tokens.includes('的'));
  assert.ok(STOPWORDS.has('的'));
  assert.ok(STOP_BIGRAMS.has('我们'));
  assert.ok(!tokenize('我们什么也没有说').includes('我们'));
  assert.ok(!tokenize('我们什么也没有说').includes('什么'));
  assert.deepEqual(tokenize(''), []);
  // 单字保留（非停用词），单字停用词丢弃
  assert.deepEqual(tokenize('鱼 的'), ['鱼']);
});

test('BM25：中文相关性排序、limit、filter、minScore 与空查询', () => {
  const idx = new BM25Index();
  idx.add({ id: 'd1', title: '修罗场', text: '修罗场里她把半枚船票推过去，指尖停了很久。' });
  idx.add({ id: 'd2', title: '打斗', text: '剑气纵横，两个人在屋顶上打了三天三夜。' });
  idx.add({ id: 'd3', title: '甜宠', text: '他给她买了一杯热奶茶，笑着说别怕。' });
  idx.add({ id: 'd4', title: '船票', text: '船票与雾：她站在渡口，等一班迟到的船。' });
  assert.equal(idx.size, 4);
  const r = idx.search('船票', { limit: 5 });
  assert.equal(r.length, 2);
  assert.deepEqual(new Set(r.map((x) => x.id)), new Set(['d1', 'd4']));
  assert.ok(r[0].score > 0);
  const filtered = idx.search('船票', { filter: (doc) => doc.title === '船票' });
  assert.deepEqual(filtered.map((x) => x.id), ['d4']);
  assert.deepEqual(idx.search('船票', { limit: 1 }).length, 1);
  assert.deepEqual(idx.search('', { limit: 5 }), []);
  assert.deepEqual(idx.search('完全无关词xyzabc'), []);
  idx.clear();
  assert.deepEqual(idx.search('船票'), []);
});

test('vector：余弦相似度、rankByVector、normalizeScores', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [-1, 0]), -1);
  assert.equal(cosineSimilarity([0, 0], [1, 0]), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  assert.equal(cosineSimilarity(null, [1]), 0);
  const items = [
    { id: 'a', vector: [1, 0] },
    { id: 'b', vector: [0.8, 0.2] },
    { id: 'c', vector: null },
    { id: 'd', vector: [0, 1] },
  ];
  const ranked = rankByVector([1, 0], items, { limit: 2 });
  assert.deepEqual(ranked.map((x) => x.id), ['a', 'b']);
  const norm = normalizeScores([{ id: 'a', score: 4 }, { id: 'b', score: 2 }]);
  assert.equal(norm.get('a'), 1);
  assert.equal(norm.get('b'), 0.5);
  assert.equal(normalizeScores([]).size, 0);
  const fused = combineScores({ vector: [{ id: 'a', score: 0.9 }, { id: 'b', score: 0.3 }], bm25: [{ id: 'b', score: 5 }, { id: 'c', score: 2.5 }], alpha: 0.7 });
  assert.equal(fused[0].id, 'a');
  const byId = new Map(fused.map((x) => [x.id, x]));
  assert.ok(Math.abs(byId.get('a').score - 0.7) < 1e-9);
  assert.ok(Math.abs(byId.get('b').score - (0.7 * (0.3 / 0.9) + 0.3 * 1)) < 1e-9);
  assert.ok(Math.abs(byId.get('c').score - 0.3 * (2.5 / 5)) < 1e-9);
});

function embedHandler(state) {
  return async (rec) => {
    if (rec.path !== '/v1/embeddings') return { status: 404, body: {} };
    if (state.fail) return { status: 500, body: { error: { message: 'mock embed down' } } };
    const inputs = Array.isArray(rec.body.input) ? rec.body.input : [rec.body.input];
    return { status: 200, body: { model: rec.body.model, data: inputs.map((t, i) => ({ index: i, embedding: mockEmbeddingVector(t) })) } };
  };
}

async function setupSearchEnv(dir, upstream, envOverrides = {}) {
  const lock = new KeyedLock();
  const store = new ExamplesStore({ filePath: path.join(dir, 'examples.json'), lock, logger: silentLogger });
  await store.init();
  const env = {
    EMBEDDING_BASE_URL: upstream.baseUrl, EMBEDDING_API_KEY: 'test-embed-key-123456', EMBEDDING_MODEL: 'bge-m3-mock',
    ...envOverrides,
  };
  const settings = new SettingsStore({ filePath: path.join(dir, 'settings.json'), env, logger: silentLogger });
  await settings.ready();
  const embedding = new EmbeddingAdapter({ settings, logger: silentLogger });
  const search = new ExampleSearch({ examplesStore: store, embedding, settings, logger: silentLogger });
  return { lock, store, settings, embedding, search };
}

const DOCS = [
  { kind: 'plot_type', type: '修罗场', text: '修罗场里她把半枚船票推过去，指尖在信封边缘停了很久。', source: '第 2 章', bookTitle: '书甲' },
  { kind: 'plot_type', type: '克制留白', text: '雾还没有散，灯塔的光落在水面，像一枚迟到了三年的回信。', source: '第 3 章', bookTitle: '书甲' },
  { kind: 'style', type: '句法', text: '他穿着旧灰大衣，站在邮局门口，手里握着另外半枚船票。', source: '第 2 章', bookTitle: '书甲' },
  { kind: 'style', type: '对白', text: '两个人谁也没有先开口，只有铜铃替他们响了一声。', source: '第 2 章', bookTitle: '书甲' },
  { kind: 'content', type: '主题', text: '她站在台阶上，第一次觉得等待也可以有一个句号。', source: '第 3 章', bookTitle: '书甲' },
];

test('ExampleSearch：local BM25、类型过滤、未配置向量模式、auto 回退与向量/混合检索', async () => {
  const dir = await makeTempDir('search');
  const state = { fail: false };
  const upstream = await startMockUpstream(embedHandler(state));
  try {
    const { store, settings, embedding, search } = await setupSearchEnv(dir, upstream);
    await store.replaceForBook('b1', DOCS.map((d) => ({ ...d, bookTitle: '书甲' })));
    await store.replaceForBook('bsample', [{ kind: 'plot_type', type: '克制留白', text: '示例数据里的船票与雾。', source: '第 1 章', bookTitle: '示例书' }], { sample: true });

    // local：BM25 命中「船票」
    const local = await search.search({ q: '船票', mode: 'local', limit: 10 });
    assert.equal(local.mode, 'local');
    assert.ok(local.total >= 2);
    assert.ok(local.items[0].text.includes('船票'));
    assert.equal(local.items[0].vector, undefined);
    assert.equal(local.items[0].hasVector, false);
    assert.ok(local.items[0].scores.bm25 > 0);
    assert.ok(local.items.every((it) => !it.sample), '默认不包含示例数据');
    assert.ok(local.items.every((it) => it.bookId === 'b1'));

    // 类型过滤 + limit
    const typed = await search.search({ q: '船票 信件 邮局', type: '修罗场', mode: 'local' });
    assert.equal(typed.total, 1);
    assert.equal(typed.items[0].type, '修罗场');
    const limited = await search.search({ q: '船票 雾 邮局', mode: 'local', limit: 1 });
    assert.equal(limited.items.length, 1);

    // includeSample 可搜到示例数据
    const withSample = await search.search({ q: '示例 船票', mode: 'local', includeSample: true });
    assert.ok(withSample.items.some((it) => it.sample === true));

    // auto：已配置 embedding 但还没有向量 → 回退本地并附 warning
    await settings.update({ retrieval: { mode: 'auto' } });
    const noVecAuto = await search.search({ q: '船票' });
    assert.equal(noVecAuto.mode, 'local');
    assert.equal(noVecAuto.warning.code, 'VECTOR_INDEX_EMPTY');

    // vector 模式下没有向量 → VECTOR_INDEX_EMPTY
    await assert.rejects(() => search.search({ q: '船票', mode: 'vector' }), (e) => e.code === 'VECTOR_INDEX_EMPTY' && e.status === 400);

    // 生成向量
    const cfg = embedding.getConfig();
    const missing = await store.missingVectors({ model: cfg.model });
    assert.equal(missing.length, 5);
    const emb = await embedding.embed(missing.map((e) => e.text));
    const attached = await store.attachVectors(missing.map((e, i) => ({ id: e.id, vector: emb.vectors[i], embeddingModel: emb.model })));
    assert.equal(attached, 5);
    assert.equal((await store.missingVectors({ model: cfg.model })).length, 0);

    // vector：查询「修罗场」应命中包含修罗场的那条
    const vec = await search.search({ q: '修罗场', mode: 'vector', limit: 5 });
    assert.equal(vec.mode, 'vector');
    assert.equal(vec.items[0].type, '修罗场');
    assert.equal(vec.embeddingModel, 'bge-m3-mock');
    assert.ok(vec.items[0].scores.vector > 0.5);
    assert.equal(vec.skippedWithoutVector, 0);

    // auto → hybrid（向量 0.7 + BM25 0.3），带 warning 无
    const hybrid = await search.search({ q: '船票 灯塔', mode: 'auto', limit: 10 });
    assert.equal(hybrid.mode, 'hybrid');
    assert.equal(hybrid.warning, undefined);
    assert.ok(hybrid.items[0].scores.vector !== undefined && hybrid.items[0].scores.bm25 !== undefined);
    assert.ok(hybrid.items.every((it) => typeof it.score === 'number'));

    // 设置 retrieval.mode=vector 时省略 mode 参数即向量模式
    await settings.update({ retrieval: { mode: 'vector' } });
    const viaSetting = await search.search({ q: '回信' });
    assert.equal(viaSetting.mode, 'vector');
    assert.equal(viaSetting.items[0].text.includes('回信'), true);

    // auto 下 embedding 调用失败 → 回退本地 + warning
    await settings.update({ retrieval: { mode: 'auto' } });
    state.fail = true;
    const fallback = await search.search({ q: '船票' });
    assert.equal(fallback.mode, 'local');
    assert.ok(fallback.items.length > 0);
    assert.ok(fallback.warning && /回退/.test(fallback.warning.message));

    // vector 下 embedding 失败 → 抛出归一化错误
    await assert.rejects(() => search.search({ q: '船票', mode: 'vector' }), (e) => e.code === 'MODEL_UPSTREAM_ERROR');
    state.fail = false;

    // 未配置 embedding：auto/local 回退本地；vector 报 EMBEDDING_NOT_CONFIGURED
    await settings.update({ embedding: { provider: 'local' } });
    const localAuto = await search.search({ q: '船票', mode: 'auto' });
    assert.equal(localAuto.mode, 'local');
    await assert.rejects(() => search.search({ q: '船票', mode: 'vector' }), (e) => e.code === 'EMBEDDING_NOT_CONFIGURED' && e.status === 400);

    // 参数校验
    await assert.rejects(() => search.search({ q: '   ', mode: 'local' }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => search.search({ q: '船票', mode: 'local', limit: 0 }), (e) => e.code === 'VALIDATION_ERROR');
    await assert.rejects(() => search.search({ q: '船票', mode: 'fuzzy' }), (e) => e.code === 'VALIDATION_ERROR');

    // 例句库统计
    const stats = await store.stats();
    assert.equal(stats.total, 6);
    assert.equal(stats.sample, 1);
    assert.equal(stats.withVector, 5);
    assert.ok(stats.types.some((t) => t.type === '修罗场'));
    assert.ok(stats.kinds.some((k) => k.kind === 'plot_type'));

    // 替换某书例句（重新分析）与删除
    const added = await store.replaceForBook('b1', [{ kind: 'style', type: '节奏', text: '新的例句文本，用来测试替换。', source: '第 1 章' }]);
    assert.equal(added.length, 1);
    assert.equal((await store.list({ bookId: 'b1' })).total, 1);
    assert.equal(await store.removeForBook('b1'), 1);
    assert.equal((await store.list({ bookId: 'b1' })).total, 0);
    // public 视图不含向量
    assert.equal((await store.list({ includeSample: true })).items.every((e) => e.vector === undefined), true);
  } finally {
    await upstream.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
