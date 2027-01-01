import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { BookStore } from '../src/storage/bookStore.js';
import { KeyedLock } from '../src/core/lock.js';
import { BookAnalyzer } from '../src/taste/analyzer.js';
import { extractPlainText } from '../src/creation/contentMarkdown.js';
import { makeTempDir, silentLogger } from './helpers.mjs';

async function makeBook(chapters, title = '性能测试书') {
  const dir = await makeTempDir('chapter-perf');
  const lock = new KeyedLock();
  const bookStore = new BookStore({ booksDir: path.join(dir, 'books'), lock, logger: silentLogger });
  await bookStore.init();
  const meta = await bookStore.create({
    title, author: '测试', format: 'txt', formatName: 'TXT', extension: 'txt', originalFilename: 'a.txt',
    buffer: Buffer.from('x'), chapters,
  });
  return { dir, bookStore, meta, cleanup: () => fsp.rm(dir, { recursive: true, force: true }) };
}

test('v0.3.2 大书 _plainChapters：320 章只解析一次 chapters.json、批量读 txt（不逐章单读）、不触发 N 次大 JSON 解析', async () => {
  const N = 320;
  const chapters = Array.from({ length: N }, (_, i) => ({
    title: `第${i + 1}章 标题${i}`,
    content: i === 10 ? '   \n\t  ' : `第${i + 1}章正文。雾从港口漫上来，林晚把第${i + 1}封退信塞进帆布包。${i === 5 ? '\n\n[插图：雾港]\n\n第二段。' : ''}`,
  }));
  const { bookStore, meta, cleanup } = await makeBook(chapters);
  try {
    // 预热：导入时已写 chapters/ 与 manifest
    const manifest0 = await bookStore.getChapterFileManifest(meta.id);
    assert.equal(manifest0.files.length, N);
    assert.equal(manifest0.files[5].chars > 0, true);

    let getChaptersCalls = 0;
    const origGetChapters = bookStore.getChapters.bind(bookStore);
    bookStore.getChapters = async (id) => { getChaptersCalls++; return origGetChapters(id); };
    let singleReadCalls = 0;
    const origSingle = bookStore.readChapterTextFile.bind(bookStore);
    bookStore.readChapterTextFile = async (...args) => { singleReadCalls++; return origSingle(...args); };
    let batchReadCalls = 0;
    const origBatch = bookStore.readChapterTextFiles.bind(bookStore);
    bookStore.readChapterTextFiles = async (...args) => { batchReadCalls++; return origBatch(...args); };

    const t0 = Date.now();
    const out = await BookAnalyzer.prototype._plainChapters.call({ bookStore, logger: silentLogger }, meta.id);
    const elapsed = Date.now() - t0;
    assert.equal(out.length, N);
    assert.equal(out[0].content, chapters[0].content);
    assert.equal(out[0].charCount, chapters[0].content.replace(/\s+/g, '').length);
    // 插图占位行已从独立 txt 中移除（与 _chapterPlainText 口径一致）
    assert.equal(out[5].content.includes('[插图'), false);
    assert.ok(out[5].content.includes('第二段。'));
    assert.equal(out[10].charCount, 0, '空章（仅空白）charCount 应为 0');
    assert.equal(typeof out[1].index, 'number'); assert.equal(typeof out[1].title, 'string'); assert.equal(typeof out[1].content, 'string');
    assert.equal(getChaptersCalls, 1, 'chapters.json 只应通过 getChapters 读取/解析一次（旧实现每章一次→320 次）');
    assert.equal(singleReadCalls, 0, '不应逐章调用 readChapterTextFile（其内部还会重读大 JSON）');
    assert.equal(batchReadCalls, 1, '应通过批量 readChapterTextFiles 一次读取全部 txt');
    assert.ok(elapsed < 5000, `320 章 _plainChapters 耗时过长：${elapsed}ms`);

    // 预检使用轻量 getChapterMetaList：不再读 chapters.json / 不读 txt
    getChaptersCalls = 0;
    const pre = await BookAnalyzer.prototype._preflightChapters.call({ bookStore, logger: silentLogger }, meta.id);
    assert.equal(pre.length, N);
    assert.equal(getChaptersCalls, 0, '轻量预检不应读取 chapters.json');
    assert.equal(batchReadCalls, 1, '轻量预检不应读取 txt');
    assert.equal(pre[10].charCount, 0); assert.equal(pre[10].content, '');
    assert.equal(pre[0].charCount > 0, true); assert.equal(pre[0].content, 'x');
    // 预检仍能正确识别空章 skipped（chapterProgress 依赖 content 占位）
    const prog = (await import('../src/taste/analyzer.js')).chapterProgress(pre, { chapters: {} });
    assert.equal(prog.skipped, 1); assert.equal(prog.pending, N - 1); assert.equal(prog.total, N);
  } finally { await cleanup(); }
});

test('v0.3.2 BookStore 快路径：manifest 有效时 getChapterFileManifest/readChapterTextFile/readChapterTextFiles/ensure 不读 chapters.json（损坏 chapters.json 也能工作）', async () => {
  const { dir, bookStore, meta, cleanup } = await makeBook([
    { title: '第一章 雾起', content: '第一段正文。\n\n[插图：雾港]\n\n第二段正文。' },
    { title: '第二章 回信', content: '回信正文。' },
    { title: '第三章 旧钟', content: '旧钟正文。' },
  ]);
  try {
    await bookStore.ensureChapterSplitFiles(meta.id);
    const bookDir = path.join(dir, 'books', meta.id);
    const chaptersJsonBackup = await fsp.readFile(path.join(bookDir, 'chapters.json'), 'utf8');
    // 破坏 chapters.json：上述快路径都应只依赖 meta.json + chapters/index.json + txt，不受影响
    await fsp.writeFile(path.join(bookDir, 'chapters.json'), '{ this is not valid json', 'utf8');
    const manifest = await bookStore.getChapterFileManifest(meta.id);
    assert.equal(manifest.files.length, 3);
    assert.equal(manifest.files[0].file, '第001章-雾起.txt');
    assert.equal(await bookStore.readChapterTextFile(meta.id, 0), '第一段正文。\n\n第二段正文。');
    assert.equal(await bookStore.readChapterTextFile(meta.id, 1), '回信正文。');
    const batch = await bookStore.readChapterTextFiles(meta.id);
    assert.equal(batch.size, 3);
    assert.equal(batch.get(0), '第一段正文。\n\n第二段正文。');
    const picked = await bookStore.readChapterTextFiles(meta.id, [2, 0]);
    assert.equal(picked.size, 2); assert.equal(picked.get(2), '旧钟正文。'); assert.equal(picked.get(0).includes('第一段'), true);
    const ensured = await bookStore.ensureChapterSplitFiles(meta.id);
    assert.equal(ensured.files.length, 3, 'manifest 与 meta.chapterCount 一致且文件存在时 ensure 幂等，不读 chapters.json');
    const metas = await bookStore.getChapterMetaList(meta.id);
    assert.equal(metas.length, 3); assert.equal(metas[0].index, 0); assert.equal(metas[0].title, '第一章 雾起'); assert.equal(metas[0].charCount, 12);
    assert.equal(metas[1].charCount, 5);
    // index 越界/负数仍 404
    await assert.rejects(() => bookStore.readChapterTextFile(meta.id, 3), (e) => e.code === 'CHAPTER_NOT_FOUND' && e.status === 404);
    await assert.rejects(() => bookStore.readChapterTextFile(meta.id, -1), (e) => e.code === 'CHAPTER_NOT_FOUND');
    // 恢复合法 chapters.json 后测试缺失 txt：批量读取该章为 null；单章读取会触发补拆分修复后成功
    await fsp.writeFile(path.join(bookDir, 'chapters.json'), chaptersJsonBackup, 'utf8');
    await fsp.rm(path.join(bookDir, 'chapters', manifest.files[1].file), { force: true });
    const withMissing = await bookStore.readChapterTextFiles(meta.id);
    assert.equal(withMissing.get(1), null, 'txt 缺失时批量结果该章为 null（调用方回退 chapters.json）');
    assert.equal(withMissing.get(0), '第一段正文。\n\n第二段正文。');
    assert.equal(await bookStore.readChapterTextFile(meta.id, 1), '回信正文。', '单章读取遇缺失会 ensure 重建后读回');
  } finally { await cleanup(); }
});

test('v0.3.2 标题/正文改动后仍同步；无 txt/读取失败回退 extractPlainText；旧 hash 空章规则不变', async () => {
  const { bookStore, meta, cleanup } = await makeBook([
    { title: '第一章 雾起', content: '旧正文。' },
    { title: '第二章 回信', content: '回信正文。' },
  ]);
  try {
    let m = await bookStore.getChapterFileManifest(meta.id);
    assert.equal(m.files[0].file, '第001章-雾起.txt');
    await bookStore.renameChapter(meta.id, 0, '第一章 雾港新名');
    m = await bookStore.getChapterFileManifest(meta.id);
    assert.equal(m.files.find((f) => f.index === 0).file, '第001章-雾港新名.txt');
    assert.match(await bookStore.readChapterTextFile(meta.id, 0), /旧正文/);
    await bookStore.updateChapter(meta.id, 1, { content: '更新后的回信正文。' });
    assert.equal(await bookStore.readChapterTextFile(meta.id, 1), '更新后的回信正文。');
    assert.equal((await bookStore.getChapterMetaList(meta.id)).find((x) => x.index === 1).charCount, '更新后的回信正文。'.replace(/\s+/g, '').length);
    // 重新生成 _plainChapters 时仍读最新 txt
    const out = await BookAnalyzer.prototype._plainChapters.call({ bookStore, logger: silentLogger }, meta.id);
    assert.equal(out[0].content, '旧正文。'); assert.equal(out[1].content, '更新后的回信正文。');

    // 回退：自定义/旧 bookStore 的 readChapterTextFiles 抛错或返回 null → 使用 extractPlainText(c.content)
    const raw = '第一段。\n\n[插图：占位]\n\n第二段。';
    const fake = {
      ensureChapterSplitFiles: async () => { throw new Error('split failed'); },
      getChapters: async () => [
        { index: 0, title: '空', content: '  \n ' },
        { index: 1, title: '有图', content: raw },
      ],
      readChapterTextFiles: async () => new Map([[1, null]]),
    };
    const fb = await BookAnalyzer.prototype._plainChapters.call({ bookStore: fake, logger: silentLogger }, 'b_fake');
    assert.equal(fb.length, 2);
    assert.equal(fb[0].charCount, 0); assert.equal(fb[0].content, '');
    assert.equal(fb[1].content, extractPlainText(raw), '读取失败/无 txt 时回退 extractPlainText(c.content)');
    assert.equal(fb[1].charCount, extractPlainText(raw).replace(/\s+/g, '').length);
  } finally { await cleanup(); }
});
