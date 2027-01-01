import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  ROOT, SAMPLE_TXT, modelEnv, startMockUpstream, createTasteMockHandler, startTestApp, waitForTask, readSse, makeEpubBuffer,
} from './helpers.mjs';

function buildMultipart(fields = {}, file = null) {
  const boundary = '----DeepFinApiTest' + Math.random().toString(16).slice(2);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  if (file) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.field || 'file'}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType || 'application/octet-stream'}\r\n\r\n`));
    parts.push(Buffer.isBuffer(file.data) ? file.data : Buffer.from(file.data));
    parts.push(Buffer.from('\r\n'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(parts), contentType: `multipart/form-data; boundary=${boundary}` };
}

function rawRequest({ port, method = 'GET', pathname = '/', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

function withModelsRoute(tasteHandler, state) {
  return async (rec, ctx) => {
    if (rec.path === '/v1/models' && rec.method === 'GET') {
      return { status: 200, body: { object: 'list', data: [{ id: 'deepseek-flash', owned_by: 'deepseek' }, { id: 'deepseek-v4-pro', owned_by: 'deepseek' }, { id: 'image-main' }, { id: 'image-fallback' }] } };
    }
    return tasteHandler(rec, ctx);
  };
}

test('静态页与安全：正式前端入口、CSP、路径穿越防护、Host/Origin 校验、统一 404/405', async () => {
  const ctx = await startTestApp({ env: {} });
  try {
    const home = await ctx.api('/');
    assert.equal(home.status, 200);
    assert.match(home.res.headers.get('content-type'), /text\/html/);
    const csp = home.res.headers.get('content-security-policy');
    assert.ok(csp.includes("script-src 'self'") && csp.includes("object-src 'none'") && csp.includes("frame-ancestors 'none'"));
    assert.ok(!home.text.includes('<script>') && !home.text.includes('onclick='), 'CSP 页面不应含内联脚本');
    assert.ok(home.text.includes('知鱼') && home.text.includes('DeepFin'));
    assert.equal(home.res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(home.res.headers.get('x-frame-options'), 'DENY');
    assert.equal(home.res.headers.get('referrer-policy'), 'no-referrer');
    assert.equal(home.res.headers.get('cross-origin-resource-policy'), 'same-origin');

    assert.ok(home.text.includes('/js/app.js') && home.text.includes('/styles.app.css') && home.text.includes('/styles.css'), '首页应引用正式前端模块与样式');
    const js = await ctx.api('/js/app.js');
    assert.equal(js.status, 200);
    assert.match(js.res.headers.get('content-type'), /javascript/);
    const mod = await ctx.api('/js/pages/settings.js');
    assert.equal(mod.status, 200);
    assert.match(mod.res.headers.get('content-type'), /javascript/);
    const css = await ctx.api('/styles.css');
    assert.equal(css.status, 200);
    assert.match(css.res.headers.get('content-type'), /text\/css/);
    const css2 = await ctx.api('/styles.app.css');
    assert.equal(css2.status, 200);
    assert.match(css2.res.headers.get('content-type'), /text\/css/);
    const fav = await ctx.api('/favicon.svg');
    assert.equal(fav.status, 200);
    assert.ok(fav.text.includes('<svg'));

    // 路径穿越 / 不存在资源：绝不能读到 package.json 或 .env.local
    for (const p of ['/../package.json', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/package.json', '/..%5cpackage.json', '/%2e%2e%5c.env.local', '/nope.html']) {
      const r = await ctx.api(p);
      assert.equal(r.status, 404, `${p} 应返回 404，实际 ${r.status}`);
      assert.ok(!r.text.includes('"name": "deepfin"'));
      assert.ok(!r.text.includes('LLM_API_KEY'));
    }
    const deep = await ctx.api('/a/b/c/../../../package.json');
    assert.equal(deep.status, 404);
    assert.ok(!deep.text.includes('"name": "deepfin"'));

    // Host 头校验（DNS rebinding 防护）
    const info = ctx.info;
    const evil = await rawRequest({ port: info.port, pathname: '/api/v1/health', headers: { Host: 'evil.example.com' } });
    assert.equal(evil.status, 403);
    assert.equal(JSON.parse(evil.body).error.code, 'FORBIDDEN_HOST');
    const goodLocal = await rawRequest({ port: info.port, pathname: '/api/v1/health', headers: { Host: `localhost:${info.port}` } });
    assert.equal(goodLocal.status, 200);
    const weirdHost = await rawRequest({ port: info.port, pathname: '/api/v1/health', headers: { Host: '127.0.0.1.evil.example' } });
    assert.equal(weirdHost.status, 403);

    // 跨源写请求被拒绝（Origin 与 Host 不一致）
    const cross = await ctx.api('/api/v1/demo/seed', { method: 'POST', headers: { Origin: 'http://evil.example.com' } });
    assert.equal(cross.status, 403);
    assert.equal(cross.body.error.code, 'FORBIDDEN_HOST');
    const sameOrigin = await ctx.api('/api/v1/demo/seed', { method: 'POST', headers: { Origin: ctx.base } });
    assert.equal(sameOrigin.status, 201);

    // 统一错误结构：404 / 405 / 坏 JSON
    const notFound = await ctx.api('/api/v1/no-such-endpoint');
    assert.equal(notFound.status, 404);
    assert.deepEqual(Object.keys(notFound.body), ['ok', 'error']);
    assert.equal(notFound.body.ok, false);
    assert.equal(notFound.body.error.code, 'NOT_FOUND');
    const mna = await ctx.api('/api/v1/health', { method: 'PATCH', body: {} });
    assert.equal(mna.status, 405);
    assert.equal(mna.body.error.code, 'METHOD_NOT_ALLOWED');
    assert.match(mna.res.headers.get('allow'), /GET/);
    const badJson = await ctx.api('/api/v1/books/import', { method: 'POST', raw: true, body: '{not json', headers: { 'Content-Type': 'application/json' } });
    assert.equal(badJson.status, 415); // JSON 导入被明确拒绝
    const badSettings = await ctx.api('/api/v1/settings', { method: 'PUT', raw: true, body: '{bad', headers: { 'Content-Type': 'application/json' } });
    assert.equal(badSettings.status, 400);
    assert.equal(badSettings.body.error.code, 'BAD_REQUEST');
    const noBody = await ctx.api('/api/v1/settings', { method: 'PUT', raw: true, body: 'null', headers: { 'Content-Type': 'application/json' } });
    assert.equal(noBody.status, 400);

    // API 响应带安全头与 no-store
    const health = await ctx.api('/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(health.body.data.name, 'DeepFin');
    assert.equal(health.body.data.nameZh, '知鱼');
    assert.equal(health.body.data.version, '0.4.0');
    assert.equal(health.body.data.apiTokenRequired, false);
    assert.equal(health.res.headers.get('cache-control'), 'no-store');
    assert.equal(health.res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.res.headers.get('content-security-policy'), "default-src 'none'; frame-ancestors 'none'");
  } finally {
    await ctx.close();
  }
});

test('设置 API：密钥只回显掩码、保存生效、校验错误；API Token 开启后的鉴权与 SSE', async () => {
  const ctx = await startTestApp({ env: { LLM_BASE_URL: 'https://api.deepseek.com/v1', LLM_API_KEY: 'sk-env-secret-123456', LLM_MODEL: 'deepseek-flash' } });
  try {
    const get1 = await ctx.api('/api/v1/settings');
    assert.equal(get1.status, 200);
    const s1 = get1.body.data.settings;
    assert.equal(s1.textModel.apiKey, '');
    assert.equal(s1.textModel.apiKeyConfigured, true);
    assert.equal(s1.textModel.apiKeyMasked, 'sk-****3456');
    assert.ok(!get1.text.includes('sk-env-secret-123456'));
    assert.equal(get1.body.data.app.name, 'DeepFin');
    assert.equal(s1.retrieval.mode, 'auto');
    assert.equal(s1.apiToken.enabled, false);
    assert.equal(s1.autoUpdateCheck, true);

    // 修改主题 / 检索模式 / 密钥（省略保留、新值替换、空串清空）
    const put1 = await ctx.api('/api/v1/settings', { method: 'PUT', body: { theme: 'dark', retrieval: { mode: 'local', exampleLimit: 6 }, textModel: { model: 'deepseek-flash-x' } } });
    assert.equal(put1.status, 200);
    assert.equal(put1.body.data.settings.theme, 'dark');
    assert.equal(put1.body.data.settings.retrieval.mode, 'local');
    assert.equal(put1.body.data.settings.retrieval.exampleLimit, 6);
    assert.equal(put1.body.data.settings.textModel.model, 'deepseek-flash-x');
    assert.equal(put1.body.data.settings.textModel.apiKeyConfigured, true, '省略 apiKey 应保留原值');
    assert.ok(!put1.text.includes('sk-env-secret-123456'));
    // 落盘：data/settings.json 只保存 saved 层（不含 env 里的密钥）
    const saved = JSON.parse(await fs.promises.readFile(path.join(ctx.dataDir, 'settings.json'), 'utf8'));
    assert.equal(saved.theme, 'dark');
    assert.equal(saved.textModel.apiKey, undefined);
    const put2 = await ctx.api('/api/v1/settings', { method: 'PUT', body: { textModel: { apiKey: 'sk-new-secret-ABCDEF' } } });
    assert.equal(put2.body.data.settings.textModel.apiKeyMasked, 'sk-****CDEF');
    assert.ok(!put2.text.includes('sk-new-secret-ABCDEF'));
    const put3 = await ctx.api('/api/v1/settings', { method: 'PUT', body: { textModel: { apiKey: '' } } });
    assert.equal(put3.body.data.settings.textModel.apiKeyConfigured, false);
    // 校验错误
    const bad = await ctx.api('/api/v1/settings', { method: 'PUT', body: { retrieval: { mode: 'bogus' } } });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    const bad2 = await ctx.api('/api/v1/settings', { method: 'PUT', body: { apiKey: 'top-level' } });
    assert.equal(bad2.status, 400);
    const bad3 = await ctx.api('/api/v1/settings', { method: 'PUT', body: { apiToken: { enabled: true } } });
    assert.equal(bad3.status, 400);
    assert.equal(bad3.body.error.code, 'VALIDATION_ERROR');

    // 开启 API Token（默认关闭）
    const token = 'deepfin-api-token-123456';
    const enable = await ctx.api('/api/v1/settings', { method: 'PUT', body: { apiToken: { enabled: true, token } } });
    assert.equal(enable.status, 200);
    assert.equal(enable.body.data.settings.apiToken.enabled, true);
    assert.equal(enable.body.data.settings.apiToken.tokenConfigured, true);
    assert.equal(enable.body.data.settings.apiToken.token, '');
    assert.ok(!enable.text.includes(token));
    assert.ok(enable.body.data.settings.apiToken.tokenMasked.includes('****'));

    // health 永远豁免；其它 API 需要 Bearer
    const health = await ctx.api('/api/v1/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.data.apiTokenRequired, true);
    const noToken = await ctx.api('/api/v1/books');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body.error.code, 'UNAUTHORIZED');
    const wrong = await ctx.api('/api/v1/books', { token: 'wrong-token-000000' });
    assert.equal(wrong.status, 401);
    const ok = await ctx.api('/api/v1/books', { token });
    assert.equal(ok.status, 200);
    const putNoToken = await ctx.api('/api/v1/settings', { method: 'PUT', body: { theme: 'light' } });
    assert.equal(putNoToken.status, 401);
    // GET 普通接口不接受 ?token=（仅 SSE 接受）
    const queryToken = await ctx.api(`/api/v1/books?token=${encodeURIComponent(token)}`);
    assert.equal(queryToken.status, 401);
    // SSE：EventSource 无法设请求头，允许 ?token=
    const sseNo = await readSse(`${ctx.base}/api/v1/events?channel=global`, { until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(sseNo.status, 401);
    const sseOk = await readSse(`${ctx.base}/api/v1/events?channel=global`, { token, until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(sseOk.status, 200);
    assert.ok(sseOk.events.some((e) => e.event === 'ready' && e.data.channel === 'global'));
    const sseHeader = await readSse(`${ctx.base}/api/v1/events?channel=global`, { headers: { Authorization: `Bearer ${token}` }, until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(sseHeader.status, 200);
    // 事件中心订阅者会在连接关闭后清理
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(ctx.app.services.hub.subscriberCount('global'), 0);

    // 带 token 关闭
    const disable = await ctx.api('/api/v1/settings', { method: 'PUT', token, body: { apiToken: { enabled: false } } });
    assert.equal(disable.status, 200);
    assert.equal(disable.body.data.settings.apiToken.enabled, false);
    // token 仍保存但不再要求（tokenConfigured 保持 true）
    assert.equal(disable.body.data.settings.apiToken.tokenConfigured, true);
    assert.equal((await ctx.api('/api/v1/books')).status, 200);
  } finally {
    await ctx.close();
  }
});

test('导入与书库 API：原始字节 / multipart、EPUB、.pdf/.docx 需插件、大小限制、章节与删除', async () => {
  const ctx = await startTestApp({ env: {} });
  try {
    // 原始字节 + query 标题
    const imp = await ctx.api('/api/v1/books/import?filename=' + encodeURIComponent('雾港来信.txt') + '&title=' + encodeURIComponent('雾港来信') + '&author=' + encodeURIComponent('林晚'), {
      method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    assert.equal(imp.status, 201);
    const book = imp.body.data.book;
    assert.equal(book.title, '雾港来信');
    assert.equal(book.author, '林晚');
    assert.equal(book.chapterCount, 3);
    assert.equal(book.extension, 'txt');
    assert.equal(book.status, 'pending');

    // multipart 上传 EPUB（字段 file + title）
    const epubBuf = makeEpubBuffer({ title: '原 EPUB 书名', author: 'EPUB 作者', chapters: [{ title: '第一章 起点', content: '第一段。\n第二段。' }, { title: '第二章 终点', content: '结束段。' }] });
    const mp = buildMultipart({ title: '覆盖书名' }, { filename: 'story.epub', contentType: 'application/epub+zip', data: epubBuf });
    const imp2 = await ctx.api('/api/v1/books/import', { method: 'POST', body: mp.body, raw: true, headers: { 'Content-Type': mp.contentType } });
    assert.equal(imp2.status, 201, JSON.stringify(imp2.body));
    assert.equal(imp2.body.data.book.format, 'epub');
    assert.equal(imp2.body.data.book.title, '覆盖书名');
    assert.equal(imp2.body.data.book.author, 'EPUB 作者');
    assert.equal(imp2.body.data.book.chapterCount, 2);
    const book2 = imp2.body.data.book;

    // .pdf / .docx → 明确错误码与插件提示
    const pdf = await ctx.api('/api/v1/books/import?filename=book.pdf', { method: 'POST', body: Buffer.from('%PDF-1.7 fake'), raw: true, headers: { 'Content-Type': 'application/pdf' } });
    assert.equal(pdf.status, 415);
    assert.equal(pdf.body.ok, false);
    assert.equal(pdf.body.error.code, 'FORMAT_PLUGIN_REQUIRED');
    assert.match(pdf.body.error.message, /插件/);
    assert.equal(pdf.body.error.details.pluginId, 'deepfin.pdf');
    assert.equal(pdf.body.error.details.extension, 'pdf');
    const docx = await ctx.api('/api/v1/books/import?filename=book.docx', { method: 'POST', body: Buffer.from('fake docx'), raw: true, headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(docx.body.error.code, 'FORMAT_PLUGIN_REQUIRED');
    assert.equal(docx.body.error.details.pluginId, 'deepfin.docx');
    // 不支持格式 / JSON / 空文件 / 缺文件字段
    const unknown = await ctx.api('/api/v1/books/import?filename=a.xyz', { method: 'POST', body: Buffer.from('abc'), raw: true });
    assert.equal(unknown.status, 415);
    assert.equal(unknown.body.error.code, 'FORMAT_UNSUPPORTED');
    const jsonImport = await ctx.api('/api/v1/books/import?filename=a.txt', { method: 'POST', body: { content: 'x' } });
    assert.equal(jsonImport.status, 415);
    assert.equal(jsonImport.body.error.code, 'UNSUPPORTED_MEDIA_TYPE');
    const empty = await ctx.api('/api/v1/books/import?filename=a.txt', { method: 'POST', raw: true, body: '', headers: { 'Content-Type': 'application/octet-stream' } });
    assert.equal(empty.status, 400);
    assert.equal(empty.body.error.code, 'IMPORT_FAILED');
    const noFile = buildMultipart({ title: 'x' });
    const missing = await ctx.api('/api/v1/books/import', { method: 'POST', body: noFile.body, raw: true, headers: { 'Content-Type': noFile.contentType } });
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, 'VALIDATION_ERROR');
    const badEpub = await ctx.api('/api/v1/books/import?filename=bad.epub', { method: 'POST', body: Buffer.from('not epub'), raw: true });
    assert.equal(badEpub.status, 400);
    assert.equal(badEpub.body.error.code, 'EPUB_INVALID');

    // 大小限制：调小 security.maxImportBytes 后上传 413
    const small = await ctx.api('/api/v1/settings', { method: 'PUT', body: { security: { maxImportBytes: 1024 } } });
    assert.equal(small.status, 200);
    const big = await ctx.api('/api/v1/books/import?filename=big.txt', { method: 'POST', body: Buffer.from('字'.repeat(1000)), raw: true });
    assert.equal(big.status, 413);
    assert.equal(big.body.error.code, 'PAYLOAD_TOO_LARGE');
    assert.equal(big.body.error.details.limit, 1024);
    await ctx.api('/api/v1/settings', { method: 'PUT', body: { security: { maxImportBytes: 50 * 1024 * 1024 } } });

    // 大 JSON 体（> 64KB）→ 413（PATCH 限制）
    const hugeBody = JSON.stringify({ title: 'x', author: 'y'.repeat(70 * 1024) });
    const huge = await ctx.api(`/api/v1/books/${book.id}`, { method: 'PATCH', raw: true, body: hugeBody, headers: { 'Content-Type': 'application/json' } });
    assert.equal(huge.status, 413);
    assert.equal(huge.body.error.code, 'PAYLOAD_TOO_LARGE');

    // 列表 / 搜索 / 详情
    const list = await ctx.api('/api/v1/books');
    assert.equal(list.status, 200);
    assert.equal(list.body.data.total, 2);
    const q = await ctx.api('/api/v1/books?q=' + encodeURIComponent('覆盖'));
    assert.equal(q.body.data.total, 1);
    assert.equal(q.body.data.items[0].id, book2.id);
    assert.equal((await ctx.api('/api/v1/books?status=analyzed')).body.data.total, 0);
    const detail = await ctx.api(`/api/v1/books/${book.id}`);
    assert.equal(detail.body.data.book.id, book.id);
    assert.equal(detail.body.data.hasProfile, false);
    assert.equal(detail.body.data.profileSummary, null);
    assert.equal((await ctx.api('/api/v1/books/b_not_exist')).status, 404);
    assert.equal((await ctx.api('/api/v1/books/b_not_exist')).body.error.code, 'BOOK_NOT_FOUND');

    // 章节：列表、预览、重命名、索引错误
    const chs = await ctx.api(`/api/v1/books/${book.id}/chapters?limit=2&offset=1`);
    assert.equal(chs.status, 200);
    assert.equal(chs.body.data.total, 3);
    assert.equal(chs.body.data.items.length, 2);
    assert.equal(chs.body.data.items[0].index, 1);
    assert.equal(chs.body.data.items[0].title, '第二章 半枚船票');
    const ch = await ctx.api(`/api/v1/books/${book.id}/chapters/1`);
    assert.equal(ch.status, 200);
    assert.ok(ch.body.data.chapter.content.includes('周叙白回来那天'));
    const badIdx = await ctx.api(`/api/v1/books/${book.id}/chapters/abc`);
    assert.equal(badIdx.status, 400);
    assert.equal(badIdx.body.error.code, 'VALIDATION_ERROR');
    const missIdx = await ctx.api(`/api/v1/books/${book.id}/chapters/99`);
    assert.equal(missIdx.status, 404);
    assert.equal(missIdx.body.error.code, 'CHAPTER_NOT_FOUND');
    const rename = await ctx.api(`/api/v1/books/${book.id}/chapters/0`, { method: 'PATCH', body: { title: '第一章 雾港' } });
    assert.equal(rename.status, 200);
    assert.equal(rename.body.data.chapter.title, '第一章 雾港');
    const renameBad = await ctx.api(`/api/v1/books/${book.id}/chapters/0`, { method: 'PATCH', body: { title: '' } });
    assert.equal(renameBad.status, 400);

    // PATCH 书：标题、作者、标签、补充说明
    const patch = await ctx.api(`/api/v1/books/${book.id}`, { method: 'PATCH', body: { author: '新作者', tags: ['雾港', '克制', '雾港'], analysis: { supplement: '我喜欢克制的对白' } } });
    assert.equal(patch.status, 200);
    assert.equal(patch.body.data.book.author, '新作者');
    assert.deepEqual(patch.body.data.book.tags, ['雾港', '克制']);
    assert.equal(patch.body.data.book.analysis.supplement, '我喜欢克制的对白');
    assert.equal((await ctx.api(`/api/v1/books/${book.id}`, { method: 'PATCH', body: {} })).status, 400);
    assert.equal((await ctx.api(`/api/v1/books/${book.id}`, { method: 'PATCH', body: { tags: 'x' } })).status, 400);

    // 格式清单
    const formats = await ctx.api('/api/v1/formats');
    assert.equal(formats.status, 200);
    const ids = formats.body.data.formats.map((f) => f.id).sort();
    assert.deepEqual(ids, ['epub', 'txt']);
    assert.equal(formats.body.data.formats[0].parse, undefined);
    assert.ok(formats.body.data.pluginRequired.some((p) => p.extension === 'pdf' && p.pluginId === 'deepfin.pdf'));
    assert.ok(formats.body.data.maxImportBytes > 0);

    // 删除
    const del = await ctx.api(`/api/v1/books/${book.id}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.deepEqual(del.body.data, { deleted: true, id: book.id });
    assert.equal((await ctx.api(`/api/v1/books/${book.id}`)).status, 404);
    assert.equal((await ctx.api(`/api/v1/books/${book.id}`, { method: 'DELETE' })).status, 404);
    assert.equal((await ctx.api('/api/v1/books')).body.data.total, 1);
  } finally {
    await ctx.close();
  }
});

test('演示数据 API：示例书/档案/例句/我的口味（sample 标记、幂等、不覆盖真实画像、默认不参与检索）', async () => {
  const ctx = await startTestApp({ env: {} });
  try {
    const seed = await ctx.api('/api/v1/demo/seed', { method: 'POST' });
    assert.equal(seed.status, 201);
    const d = seed.body.data;
    assert.equal(d.sample, true);
    assert.equal(d.createdBook, true);
    assert.equal(d.globalSeeded, true);
    assert.ok(d.examples >= 8);
    assert.equal(d.profile.sample, true);
    assert.ok(d.profile.plotTypes.includes('克制留白'));
    const bookId = d.bookId;

    const detail = (await ctx.api(`/api/v1/books/${bookId}`)).body.data;
    assert.equal(detail.book.sample, true);
    assert.equal(detail.book.status, 'analyzed');
    assert.equal(detail.book.title, '雾港来信（示例）');
    assert.equal(detail.hasProfile, true);
    assert.equal(detail.book.analysis.lastAnalyzedAt, d.profile.updatedAt);

    const profileRes = await ctx.api(`/api/v1/books/${bookId}/profile`);
    assert.equal(profileRes.status, 200);
    assert.equal(profileRes.body.data.profile.sample, true);
    assert.equal(profileRes.body.data.profile.style.length, 4);
    assert.equal(profileRes.body.data.profile.structure.length, 3);
    assert.equal(profileRes.body.data.profile.content.length, 3);
    assert.equal(profileRes.body.data.profile.avoids.length, 2);
    assert.equal(profileRes.body.data.profile.plot_type_profiles.length, 2);
    assert.ok(profileRes.body.data.profile.overall.length <= 60);
    const report = (await ctx.api(`/api/v1/books/${bookId}/report`)).body.data.report;
    assert.ok(report.includes('示例数据'));
    assert.ok(report.includes('## 偏好情节类型'));

    const g = (await ctx.api('/api/v1/taste/global')).body.data;
    assert.equal(g.sample, true);
    assert.equal(g.hasRealGlobal, false);
    assert.equal(g.global.sample, true);
    assert.equal(g.global.books.length, 1);
    assert.equal(g.global.books[0].sample, true);
    assert.ok(g.global.summary.length > 0);
    assert.ok(g.global.diversity_note.includes('默认偏好'));
    assert.ok(g.global.sample_size_note.includes('样本较少'));

    // 例句默认不含示例数据；includeSample=true 才可见、可搜
    const exDefault = await ctx.api('/api/v1/taste/examples');
    assert.equal(exDefault.body.data.total, 0);
    const exSample = await ctx.api('/api/v1/taste/examples?includeSample=true&limit=200');
    assert.equal(exSample.body.data.total, d.examples);
    assert.ok(exSample.body.data.items.every((e) => e.sample === true && e.hasVector === false));
    const searchDefault = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('船票') + '&mode=local');
    assert.equal(searchDefault.body.data.total, 0);
    const searchSample = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('船票') + '&mode=local&includeSample=true');
    assert.equal(searchSample.status, 200);
    assert.equal(searchSample.body.data.mode, 'local');
    assert.ok(searchSample.body.data.total >= 1);
    assert.ok(searchSample.body.data.items.every((i) => i.sample === true));
    const typed = await ctx.api('/api/v1/taste/examples/search?q=' + encodeURIComponent('克制') + '&mode=local&includeSample=true&type=' + encodeURIComponent('克制留白'));
    assert.ok(typed.body.data.items.every((i) => i.type === '克制留白'));
    const stats = (await ctx.api('/api/v1/taste/examples/types')).body.data;
    assert.equal(stats.sample, d.examples);
    assert.equal(stats.real, 0);
    assert.equal(stats.withVector, 0);

    // 幂等：再次 seed 不新增书，不重复例句
    const seed2 = await ctx.api('/api/v1/demo/seed', { method: 'POST' });
    assert.equal(seed2.status, 201);
    assert.equal(seed2.body.data.createdBook, false);
    assert.equal(seed2.body.data.bookId, bookId);
    assert.equal(seed2.body.data.globalSeeded, true);
    assert.equal((await ctx.api('/api/v1/taste/examples?includeSample=true&limit=200')).body.data.total, d.examples);
    const all = (await ctx.api('/api/v1/books')).body.data;
    assert.equal(all.total, 1);

    // 示例数据不参与向量检索 (EMBEDDING 未配置 → 本地)
    const modes = await ctx.api('/api/v1/taste/examples/search?q=x&mode=vector&includeSample=true');
    assert.equal(modes.status, 400);
    assert.equal(modes.body.error.code, 'EMBEDDING_NOT_CONFIGURED');

    // 删除示例书 → 例句一并删除
    const del = await ctx.api(`/api/v1/books/${bookId}`, { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.equal((await ctx.api('/api/v1/taste/examples?includeSample=true')).body.data.total, 0);
  } finally {
    await ctx.close();
  }
});

test('插件与市场 API：列出市场、占位条目提示、安装/禁用/启用/卸载、Markdown 导入、注册表异常', async () => {
  const ctx = await startTestApp({ env: {} });
  try {
    const market = await ctx.api('/api/v1/market');
    assert.equal(market.status, 200);
    const plugins = market.body.data.plugins;
    const md = plugins.find((p) => p.id === 'example-markdown-format');
    const pdf = plugins.find((p) => p.id === 'deepfin.pdf');
    const docx = plugins.find((p) => p.id === 'deepfin.docx');
    assert.ok(md && md.installable === true && md.installed === false);
    assert.ok(pdf && pdf.installable === false && pdf.available === false);
    assert.ok(docx && docx.installable === false);
    assert.equal(market.body.data.registryUrl, 'examples/market/registry.json');

    // 占位插件不可安装
    const notAvail = await ctx.api('/api/v1/market/install', { method: 'POST', body: { id: 'deepfin.pdf' } });
    assert.equal(notAvail.status, 409);
    assert.equal(notAvail.body.error.code, 'PLUGIN_NOT_AVAILABLE');
    assert.match(notAvail.body.error.message, /占位|尚未/);
    const noSuch = await ctx.api('/api/v1/market/install', { method: 'POST', body: { id: 'nope' } });
    assert.equal(noSuch.status, 404);
    assert.equal(noSuch.body.error.code, 'PLUGIN_NOT_FOUND');

    // 安装示例插件
    const inst = await ctx.api('/api/v1/market/install', { method: 'POST', body: { id: 'example-markdown-format' } });
    assert.equal(inst.status, 201, JSON.stringify(inst.body));
    assert.equal(inst.body.data.plugin.status, 'loaded');
    assert.equal(inst.body.data.plugin.enabled, true);
    assert.deepEqual(inst.body.data.plugin.formats, ['markdown']);
    const listed = await ctx.api('/api/v1/plugins');
    assert.equal(listed.body.data.plugins.length, 1);
    assert.equal(listed.body.data.plugins[0].id, 'example-markdown-format');
    const market2 = (await ctx.api('/api/v1/market')).body.data.plugins.find((p) => p.id === 'example-markdown-format');
    assert.equal(market2.installed, true);
    assert.equal(market2.installedStatus, 'loaded');
    const formats = (await ctx.api('/api/v1/formats')).body.data.formats;
    const fmt = formats.find((f) => f.id === 'markdown');
    assert.ok(fmt);
    assert.equal(fmt.source, 'plugin');
    assert.equal(fmt.pluginId, 'example-markdown-format');
    assert.deepEqual(fmt.extensions, ['md', 'markdown']);

    // 用插件格式导入 Markdown（multipart）
    const mdText = '# 海边笔记\n\n## 第一章 潮声\n今晚的潮声很轻。\n\n## 第二章 回信\n她把信折好。\n';
    const mp = buildMultipart({}, { filename: '海边笔记.md', contentType: 'text/markdown', data: Buffer.from(mdText, 'utf8') });
    const imp = await ctx.api('/api/v1/books/import', { method: 'POST', body: mp.body, raw: true, headers: { 'Content-Type': mp.contentType } });
    assert.equal(imp.status, 201, JSON.stringify(imp.body));
    assert.equal(imp.body.data.book.format, 'markdown');
    assert.equal(imp.body.data.book.pluginId, 'example-markdown-format');
    assert.equal(imp.body.data.book.title, '海边笔记');
    assert.equal(imp.body.data.book.chapterCount, 2);
    assert.equal(imp.body.data.book.chapters, undefined);
    const mdBookId = imp.body.data.book.id;
    const ch = await ctx.api(`/api/v1/books/${mdBookId}/chapters/1`);
    assert.equal(ch.body.data.chapter.title, '第二章 回信');
    assert.ok(ch.body.data.chapter.content.includes('她把信折好。'));

    // 重复安装 → 409
    const dup = await ctx.api('/api/v1/market/install', { method: 'POST', body: { id: 'example-markdown-format' } });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'PLUGIN_INSTALL_FAILED');

    // 禁用 → 格式注销，导入 .md 报 FORMAT_UNSUPPORTED
    const dis = await ctx.api('/api/v1/plugins/example-markdown-format/disable', { method: 'POST' });
    assert.equal(dis.status, 200);
    assert.equal(dis.body.data.plugin.enabled, false);
    assert.equal(dis.body.data.plugin.status, 'disabled');
    assert.equal((await ctx.api('/api/v1/formats')).body.data.formats.some((f) => f.id === 'markdown'), false);
    const impDisabled = await ctx.api('/api/v1/books/import?filename=x.md', { method: 'POST', body: Buffer.from(mdText, 'utf8'), raw: true });
    assert.equal(impDisabled.status, 415);
    assert.equal(impDisabled.body.error.code, 'FORMAT_UNSUPPORTED');

    // 启用 → 恢复
    const en = await ctx.api('/api/v1/plugins/example-markdown-format/enable', { method: 'POST' });
    assert.equal(en.status, 200);
    assert.equal(en.body.data.plugin.status, 'loaded');
    assert.ok((await ctx.api('/api/v1/formats')).body.data.formats.some((f) => f.id === 'markdown'));

    // 上传本地 ZIP 安装另一个插件（与市场插件不同 id，验证 /plugins/upload 路径）
    const zip = (await import('../src/core/zip.js')).createZip([
      { name: 'manifest.json', data: JSON.stringify({ id: 'upload-demo', name: '上传示例', version: '1.0.0', apiVersion: '1', entry: 'index.mjs' }) },
      { name: 'index.mjs', data: 'export function activate(context){ context.registerBookFormat({ id: "upper", name: "大写文本", extensions: ["upper"], parse: (buf) => ({ title: "大写书", chapters: [{ title: "第一章", content: buf.toString("utf8").toUpperCase() }] }) }); }' },
    ]);
    const up = buildMultipart({}, { filename: 'upload-demo.zip', contentType: 'application/zip', data: zip });
    const uploaded = await ctx.api('/api/v1/plugins/upload', { method: 'POST', body: up.body, raw: true, headers: { 'Content-Type': up.contentType } });
    assert.equal(uploaded.status, 201, JSON.stringify(uploaded.body));
    assert.equal(uploaded.body.data.plugin.id, 'upload-demo');
    assert.ok((await ctx.api('/api/v1/formats')).body.data.formats.some((f) => f.id === 'upper'));
    const impUpper = await ctx.api('/api/v1/books/import?filename=a.upper', { method: 'POST', body: Buffer.from('hello'), raw: true });
    assert.equal(impUpper.status, 201);
    assert.equal(impUpper.body.data.book.formatName, '大写文本');

    // 卸载 → 目录、格式、列表都移除
    const del = await ctx.api('/api/v1/plugins/example-markdown-format', { method: 'DELETE' });
    assert.equal(del.status, 200);
    assert.deepEqual(del.body.data, { id: 'example-markdown-format', deleted: true });
    assert.equal((await ctx.api('/api/v1/plugins/example-markdown-format/disable', { method: 'POST' })).status, 404);
    assert.equal((await ctx.api('/api/v1/plugins')).body.data.plugins.length, 1);
    assert.equal((await ctx.api('/api/v1/formats')).body.data.formats.some((f) => f.id === 'markdown'), false);
    assert.equal((await ctx.api('/api/v1/plugins/example-markdown-format', { method: 'DELETE' })).status, 404);

    // 注册表不可用 → 502 MARKET_UNAVAILABLE（优雅报错，不影响已装插件列表）
    await ctx.api('/api/v1/settings', { method: 'PUT', body: { market: { registryUrl: 'examples/market/missing-registry.json' } } });
    const down = await ctx.api('/api/v1/market');
    assert.equal(down.status, 502);
    assert.equal(down.body.ok, false);
    assert.equal(down.body.error.code, 'MARKET_UNAVAILABLE');
    assert.match(down.body.error.message, /插件市场暂时不可用/);
    assert.equal((await ctx.api('/api/v1/plugins')).status, 200);
  } finally {
    await ctx.close();
  }
});

test('模型 API：test / list（文本、embedding、画图验证连通但不生成图片）与未配置错误', async () => {
  const state = {};
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(withModelsRoute(mock.handler, state));
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const tText = await ctx.api('/api/v1/models/test', { method: 'POST', body: { kind: 'text' } });
    assert.equal(tText.status, 200, JSON.stringify(tText.body));
    assert.equal(tText.body.data.ok, true);
    assert.equal(tText.body.data.kind, 'text');
    assert.equal(tText.body.data.reply, 'OK');
    assert.equal(tText.body.data.model, 'deepseek-flash');

    const tEmb = await ctx.api('/api/v1/models/test', { method: 'POST', body: { kind: 'embedding' } });
    assert.equal(tEmb.status, 200);
    assert.equal(tEmb.body.data.ok, true);
    assert.equal(tEmb.body.data.dimensions, 12);
    assert.equal(tEmb.body.data.model, 'bge-m3-mock');

    const tImg = await ctx.api('/api/v1/models/test', { method: 'POST', body: { kind: 'image' } });
    assert.equal(tImg.status, 200);
    assert.equal(tImg.body.data.ok, true);
    assert.equal(tImg.body.data.modelAvailable, true);
    assert.equal(tImg.body.data.fallbackAvailable, true);
    assert.match(tImg.body.data.note, /未生成图片/);
    assert.equal(upstream.requests.some((r) => r.path === '/v1/images/generations'), false, '测试画图不应真的生成图片');

    const listText = await ctx.api('/api/v1/models?kind=text');
    assert.equal(listText.status, 200);
    assert.ok(listText.body.data.models.some((m) => m.id === 'deepseek-flash'));
    assert.equal(listText.body.data.kind, 'text');
    const listImage = await ctx.api('/api/v1/models?kind=image');
    assert.equal(listImage.status, 200);
    assert.ok(listImage.body.data.models.some((m) => m.id === 'image-main'));
    const listEmb = await ctx.api('/api/v1/models?kind=embedding');
    assert.equal(listEmb.status, 400);
    const badKind = await ctx.api('/api/v1/models/test', { method: 'POST', body: { kind: 'video' } });
    assert.equal(badKind.status, 400);
    assert.equal(badKind.body.error.code, 'VALIDATION_ERROR');
  } finally {
    await ctx.close();
    await upstream.close();
  }

  const bare = await startTestApp({ env: {} });
  try {
    const r = await bare.api('/api/v1/models/test', { method: 'POST', body: { kind: 'text' } });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, 'MODEL_NOT_CONFIGURED');
    const e = await bare.api('/api/v1/models/test', { method: 'POST', body: { kind: 'embedding' } });
    assert.equal(e.status, 400);
    assert.equal(e.body.error.code, 'EMBEDDING_NOT_CONFIGURED');
    const i = await bare.api('/api/v1/models/test', { method: 'POST', body: { kind: 'image' } });
    assert.equal(i.status, 400);
    assert.equal(i.body.error.code, 'MODEL_NOT_CONFIGURED');
    assert.equal((await bare.api('/api/v1/models?kind=text')).status, 400);
  } finally {
    await bare.close();
  }
});

test('SSE：book 频道收到分析进度与完成事件；task 事件连接补发快照；通道校验与鉴权', async () => {
  const state = {};
  const mock = createTasteMockHandler({ state });
  const upstream = await startMockUpstream(mock.handler);
  const ctx = await startTestApp({ env: modelEnv(upstream) });
  try {
    const imp = await ctx.api('/api/v1/books/import?filename=sse.txt', { method: 'POST', body: Buffer.from(SAMPLE_TXT, 'utf8'), raw: true, headers: { 'Content-Type': 'text/plain' } });
    const bookId = imp.body.data.book.id;

    // 先订阅 book 频道，再发起分析
    const ssePromise = readSse(`${ctx.base}/api/v1/events?channel=book:${bookId}`, {
      timeoutMs: 12000,
      until: (events) => events.some((e) => e.event === 'completed') || events.some((e) => e.event === 'failed'),
    });
    await new Promise((r) => setTimeout(r, 120));
    const started = await ctx.api(`/api/v1/books/${bookId}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert.equal(started.status, 202);
    const taskId = started.body.data.taskId;
    const sse = await ssePromise;
    assert.equal(sse.status, 200);
    assert.match(sse.contentType, /text\/event-stream/);
    assert.ok(sse.events.some((e) => e.event === 'ready' && e.data.channel === `book:${bookId}`));
    const progressEvents = sse.events.filter((e) => e.event === 'progress');
    assert.ok(progressEvents.length >= 2, `应收到多条 progress 事件，实际 ${progressEvents.length}`);
    assert.ok(progressEvents.some((e) => e.data.taskId === taskId && e.data.stage === 'extracting'));
    assert.ok(progressEvents.some((e) => e.data.taskId === taskId && e.data.stage === 'summarizing'));
    const completed = sse.events.find((e) => e.event === 'completed');
    assert.ok(completed);
    assert.equal(completed.data.taskId, taskId);
    assert.equal(completed.data.status, 'completed');
    assert.ok(completed.data.result);
    assert.equal(completed.data.progress, 100);

    // 任务已完成后才连接 task 频道：应立刻收到 snapshot（包含 completed 状态）
    const taskSse = await readSse(`${ctx.base}/api/v1/tasks/${taskId}/events`, { until: (ev) => ev.some((e) => e.event === 'snapshot'), timeoutMs: 4000 });
    assert.equal(taskSse.status, 200);
    const snap = taskSse.events.find((e) => e.event === 'snapshot');
    assert.ok(snap);
    assert.equal(snap.data.task.id, taskId);
    assert.equal(snap.data.task.status, 'completed');

    // 未知任务 / 非法 channel
    const missTask = await readSse(`${ctx.base}/api/v1/tasks/t_nope/events`, { until: () => true, timeoutMs: 2000 });
    assert.equal(missTask.status, 404);
    const badChannel = await ctx.api('/api/v1/events?channel=' + encodeURIComponent('evil:channel'));
    assert.equal(badChannel.status, 400);
    assert.equal(badChannel.body.error.code, 'VALIDATION_ERROR');
    const channelDefault = await readSse(`${ctx.base}/api/v1/events`, { until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(channelDefault.events.find((e) => e.event === 'ready').data.channel, 'global');

    // 轮询接口同样可查任务
    const polling = await ctx.api(`/api/v1/tasks/${taskId}`);
    assert.equal(polling.body.data.task.status, 'completed');
    assert.equal(polling.body.data.task.result.bookId, bookId);

    // 开启 token 后 SSE 必须带 token（?token= 或 Authorization）
    await ctx.api('/api/v1/settings', { method: 'PUT', body: { apiToken: { enabled: true, token: 'sse-token-12345678' } } });
    const unauth = await readSse(`${ctx.base}/api/v1/events?channel=global`, { until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 2000 });
    assert.equal(unauth.status, 401);
    const authed = await readSse(`${ctx.base}/api/v1/events?channel=global`, { token: 'sse-token-12345678', until: (ev) => ev.some((e) => e.event === 'ready'), timeoutMs: 3000 });
    assert.equal(authed.status, 200);
    const missed = await readSse(`${ctx.base}/api/v1/tasks/t_nope/events?token=sse-token-12345678`, { until: () => true, timeoutMs: 2000 });
    assert.equal(missed.status, 404); // 鉴权通过后按业务返回 404
  } finally {
    await ctx.close();
    await upstream.close();
  }
});
