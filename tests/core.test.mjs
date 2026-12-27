import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { AppError, ErrorCodes, toErrorResponse } from '../src/core/errors.js';
import { atomicWriteFile, readJson, writeJson, ensureDir, removePath, exists } from '../src/core/atomic.js';
import { KeyedLock } from '../src/core/lock.js';
import { createZip, readZipEntries, ZipError, crc32 } from '../src/core/zip.js';
import { parseMultipart } from '../src/core/multipart.js';
import { parseJsonLoose, extractBalancedJson } from '../src/core/jsonUtil.js';
import { Router } from '../src/core/router.js';
import { resolveStaticPath, parseBool, parseIntParam } from '../src/core/http.js';
import { maskSecret, redactSecrets, createLogger } from '../src/core/logger.js';
import { newId, randomToken } from '../src/core/ids.js';
import { EventHub } from '../src/core/events.js';
import { TaskManager } from '../src/core/tasks.js';
import { makeTempDir } from './helpers.mjs';

test('AppError：统一错误结构与 toErrorResponse', () => {
  const err = new AppError(ErrorCodes.BOOK_NOT_FOUND, '书籍不存在', { status: 404, details: { id: 'b_x' } });
  assert.deepEqual(err.toJSON(), { ok: false, error: { code: 'BOOK_NOT_FOUND', message: '书籍不存在', details: { id: 'b_x' } } });
  assert.equal(err.status, 404);
  const hidden = toErrorResponse(new Error('内部细节不应外泄'));
  assert.deepEqual(hidden, { ok: false, error: { code: 'INTERNAL_ERROR', message: '服务器内部错误' } });
  assert.equal(toErrorResponse(err).error.code, 'BOOK_NOT_FOUND');
});

test('atomic：原子写 / readJson 损坏与缺失 / removePath', async () => {
  const dir = await makeTempDir('atomic');
  try {
    const file = path.join(dir, 'nested', 'a.json');
    await writeJson(file, { a: 1, 中文: '值' });
    assert.deepEqual(await readJson(file), { a: 1, 中文: '值' });
    assert.deepEqual(await readJson(path.join(dir, 'missing.json'), 'fallback'), 'fallback');
    await atomicWriteFile(file, 'plain text');
    assert.equal(await fsp.readFile(file, 'utf8'), 'plain text');
    await fsp.writeFile(file, '{ broken json');
    await assert.rejects(() => readJson(file), (e) => e.code === 'DATA_CORRUPT' && e.status === 500);
    // 原子写不应留下 .tmp 文件
    await atomicWriteFile(path.join(dir, 'b.txt'), 'x');
    const names = await fsp.readdir(dir);
    assert.equal(names.filter((n) => n.endsWith('.tmp')).length, 0);
    assert.equal(await exists(file), true);
    await removePath(path.join(dir, 'nested'));
    assert.equal(await exists(path.join(dir, 'nested')), false);
    await removePath(path.join(dir, 'not-there')); // 不报错
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('KeyedLock：同 key 串行、不同 key 并行', async () => {
  const lock = new KeyedLock();
  const order = [];
  const p1 = lock.run('a', async () => { order.push('a1-start'); await new Promise((r) => setTimeout(r, 30)); order.push('a1-end'); });
  const p2 = lock.run('a', async () => { order.push('a2-start'); });
  const p3 = lock.run('b', async () => { order.push('b-start'); });
  await Promise.all([p1, p2, p3]);
  assert.deepEqual(order.slice(0, 2), ['a1-start', 'b-start']);
  assert.ok(order.indexOf('a1-end') < order.indexOf('a2-start'));
  let ran = false;
  await assert.rejects(() => lock.run('c', async () => { ran = true; throw new Error('boom'); }), /boom/);
  assert.equal(ran, true);
  await lock.run('c', () => 'after-error'); // 锁在异常后仍可用
});

test('zip：createZip/readZipEntries 往返、UTF-8 文件名、损坏数据报 ZipError', () => {
  const buf = createZip([
    { name: 'mimetype', data: 'application/epub+zip' },
    { name: '目录/章节一.txt', data: Buffer.from('第一章 你好', 'utf8') },
  ]);
  const entries = readZipEntries(buf);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].data.toString('utf8'), 'application/epub+zip');
  assert.equal(entries[1].name, '目录/章节一.txt');
  assert.equal(entries[1].data.toString('utf8'), '第一章 你好');
  assert.equal(crc32(Buffer.from('abc')), 891568578);
  assert.throws(() => readZipEntries(Buffer.from('not a zip')), (e) => e instanceof ZipError && e.code === 'ZIP_INVALID');
  assert.throws(() => readZipEntries(Buffer.alloc(10)), ZipError);
});

test('multipart：解析字段与二进制文件', () => {
  const boundary = '----DeepFinTestBoundary';
  const fileBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0x0d, 0x0a]);
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="title"\r\n\r\n测试书\r\n`),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.zip"\r\nContent-Type: application/zip\r\n\r\n`),
    fileBytes,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const parsed = parseMultipart(body, `multipart/form-data; boundary=${boundary}`);
  assert.equal(parsed.fields.title, '测试书');
  assert.equal(parsed.files.length, 1);
  assert.equal(parsed.files[0].field, 'file');
  assert.equal(parsed.files[0].filename, 'a.zip');
  assert.deepEqual(parsed.files[0].data, fileBytes);
  assert.throws(() => parseMultipart(body, 'multipart/form-data'), (e) => e.code === 'BAD_REQUEST');
});

test('jsonUtil：宽松解析代码围栏与前后说明文字', () => {
  assert.deepEqual(parseJsonLoose('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(parseJsonLoose('结果如下：\n{"a":{"b":[1,2]}} 以上。'), { a: { b: [1, 2] } });
  assert.deepEqual(extractBalancedJson('x [1, {"y": "}"}] z'), '[1, {"y": "}"}]');
  assert.throws(() => parseJsonLoose('no json here'), (e) => e.code === 'MODEL_BAD_RESPONSE');
  assert.throws(() => parseJsonLoose(''), (e) => e.code === 'MODEL_BAD_RESPONSE');
});

test('Router：参数、通配、405 允许方法', () => {
  const r = new Router();
  r.get('/api/v1/books/:id', () => 'get');
  r.patch('/api/v1/books/:id', () => 'patch');
  r.get('/api/v1/files/*', () => 'files');
  const m = r.match('GET', '/api/v1/books/b_123');
  assert.deepEqual(m.params, { id: 'b_123' });
  assert.equal(m.handler(), 'get');
  const enc = r.match('GET', '/api/v1/books/%E4%B9%A6');
  assert.equal(enc.params.id, '书');
  const denied = r.match('DELETE', '/api/v1/books/b_123');
  assert.equal(denied.methodNotAllowed, true);
  assert.deepEqual(denied.allowed, ['GET', 'PATCH']);
  assert.equal(r.match('POST', '/api/v1/nope'), null);
  const wild = r.match('GET', '/api/v1/files/a/b/c');
  assert.equal(wild.handler(), 'files');
});

test('resolveStaticPath：路径穿越、编码穿越、盘符与 NUL 均被拒绝', () => {
  const pub = path.resolve('public');
  assert.equal(resolveStaticPath(pub, '/index.html'), path.join(pub, 'index.html'));
  assert.equal(resolveStaticPath(pub, '/'), pub);
  assert.equal(resolveStaticPath(pub, '/a/../index.html'), null);
  assert.equal(resolveStaticPath(pub, '/..%2fpackage.json'), null);
  assert.equal(resolveStaticPath(pub, '/%2e%2e/%2e%2e/package.json'), null);
  assert.equal(resolveStaticPath(pub, '/..%5c..%5cpackage.json'), null);
  assert.equal(resolveStaticPath(pub, '/C:/Windows/win.ini'), null);
  assert.equal(resolveStaticPath(pub, '/a%00b'), null);
  assert.equal(resolveStaticPath(pub, '/%E0%A4%A'), null); // 非法编码
  assert.equal(parseBool('yes'), true);
  assert.equal(parseBool('0'), false);
  assert.equal(parseBool(undefined, true), true);
  assert.equal(parseIntParam('5', 1, { min: 0, max: 10 }), 5);
  assert.throws(() => parseIntParam('abc', 1), (e) => e.code === 'VALIDATION_ERROR');
});

test('logger：密钥掩码与日志脱敏', () => {
  assert.equal(maskSecret(''), '');
  assert.equal(maskSecret('12345678'), '****');
  assert.equal(maskSecret('sk-abcdefghijklmnop'), 'sk-****mnop');
  assert.equal(redactSecrets('key=sk-abcdefghijklmnop!', ['sk-abcdefghijklmnop']), 'key=***!');
  let out = '';
  const logger = createLogger({ stream: { write: (s) => { out += s; } }, secrets: ['super-secret-value'], level: 'debug' });
  logger.info('使用密钥 super-secret-value 调用', { nested: 'super-secret-value' });
  assert.ok(out.includes('***'));
  assert.ok(!out.includes('super-secret-value'));
  assert.ok(!newId('b').includes(' ') && newId('b').startsWith('b_'));
  assert.equal(randomToken(8).length, 16);
});

test('EventHub：发布信封与订阅者计数', () => {
  const hub = new EventHub({ heartbeatMs: 60000 });
  try {
    assert.equal(hub.subscriberCount('global'), 0);
    const env = hub.publish('global', 'progress', { taskId: 't1', progress: 50 });
    assert.equal(env.type, 'progress');
    assert.equal(env.channel, 'global');
    assert.equal(env.taskId, 't1');
    assert.ok(env.id >= 1 && env.ts);
  } finally {
    hub.close();
  }
});

test('TaskManager：任务执行/持久化/重启标记 interrupted', async () => {
  const dir = await makeTempDir('tasks');
  const hub = new EventHub({ heartbeatMs: 60000 });
  try {
    const tasks = new TaskManager({ tasksDir: path.join(dir, 'tasks'), hub });
    await tasks.init();
    const task = await tasks.startTask('demo_task', { bookId: 'b_1' }, async (ctrl) => {
      await ctrl.progress(40, 'half', '进行到一半');
      return { done: true };
    });
    assert.equal(tasks.activeForBook('b_1').id, task.id);
    const finished = await tasks.waitFor(task.id, { timeoutMs: 5000 });
    assert.equal(finished.status, 'completed');
    assert.equal(finished.progress, 100);
    assert.deepEqual(finished.result, { done: true });
    assert.equal(tasks.activeForBook('b_1'), null);

    const failed = await tasks.startTask('demo_task', {}, async () => { throw new AppError('MY_CODE', '出错了', { status: 400 }); });
    const f = await tasks.waitFor(failed.id, { timeoutMs: 5000 });
    assert.equal(f.status, 'failed');
    assert.equal(f.error.code, 'MY_CODE');

    // 模拟重启：写入一个 running 状态的任务文件
    await writeJson(path.join(dir, 'tasks', 't_restart.json'), { id: 't_restart', type: 'x', status: 'running', progress: 30, stage: 'x', meta: {}, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() });
    await tasks.flush();
    const tasks2 = new TaskManager({ tasksDir: path.join(dir, 'tasks'), hub });
    await tasks2.init();
    const restarted = tasks2.get('t_restart');
    assert.equal(restarted.status, 'interrupted');
    assert.equal(restarted.error.code, 'TASK_INTERRUPTED');
    assert.equal(tasks2.list().total >= 3, true);
  } finally {
    hub.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
