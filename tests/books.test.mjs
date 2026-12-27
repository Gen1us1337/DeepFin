import test from 'node:test';
import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { decodeTextBuffer, normalizeText } from '../src/books/encoding.js';
import { matchChapterHeading, splitByLength, splitChapters } from '../src/books/chapterSplitter.js';
import { parseTxt, sniffMetadata, titleFromFilename } from '../src/books/txtParser.js';
import { parseEpub, normalizeZipPath } from '../src/books/epubParser.js';
import { FormatRegistry, PLUGIN_REQUIRED_FORMATS } from '../src/books/formatRegistry.js';
import { BookStore } from '../src/storage/bookStore.js';
import { ImportService } from '../src/books/importService.js';
import { KeyedLock } from '../src/core/lock.js';
import { createZip } from '../src/core/zip.js';
import { makeTempDir, makeEpubBuffer, silentLogger, SAMPLE_TXT } from './helpers.mjs';

// 手工 GBK 字节：「第一章 开始\n你好世界。」（GBK 编码）
const GBK_BYTES = Buffer.from([
  0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xbf, 0xaa, 0xca, 0xbc, 0x0a,
  0xc4, 0xe3, 0xba, 0xc3, 0xca, 0xc0, 0xbd, 0xe7, 0xa1, 0xa3,
]);

test('encoding：UTF-8 BOM / UTF-16 BOM / GBK / 无 BOM UTF-16 检测', () => {
  const utf8bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一章 你好', 'utf8')]);
  const r1 = decodeTextBuffer(utf8bom);
  assert.equal(r1.encoding, 'utf-8');
  assert.equal(r1.confidence, 'bom');
  assert.equal(r1.text, '第一章 你好');

  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('第一话\r\n测试', 'utf16le')]);
  const r2 = decodeTextBuffer(utf16le);
  assert.equal(r2.encoding, 'utf-16le');
  assert.equal(r2.text, '第一话\n测试');

  const utf16beText = '大结局';
  const le = Buffer.from(utf16beText, 'utf16le');
  const be = Buffer.alloc(le.length);
  for (let i = 0; i < le.length; i += 2) { be[i] = le[i + 1]; be[i + 1] = le[i]; }
  const r3 = decodeTextBuffer(Buffer.concat([Buffer.from([0xfe, 0xff]), be]));
  assert.equal(r3.encoding, 'utf-16be');
  assert.equal(r3.text, utf16beText);

  const r4 = decodeTextBuffer(GBK_BYTES);
  assert.equal(r4.encoding, 'gb18030');
  assert.equal(r4.text, '第一章 开始\n你好世界。');

  const noBomLe = Buffer.from('无BOM的UTF16文本测试', 'utf16le');
  const r5 = decodeTextBuffer(noBomLe);
  assert.equal(r5.encoding, 'utf-16le');
  assert.equal(r5.text, '无BOM的UTF16文本测试');

  assert.equal(normalizeText('\uFEFFa\r\nb\rc\u0000d'), 'a\nb\ncd');
  assert.equal(decodeTextBuffer(Buffer.alloc(0)).text, '');
});

test('chapterSplitter：标题识别与切分', () => {
  assert.deepEqual(matchChapterHeading('第一章 雾起'), { title: '第一章 雾起' });
  assert.deepEqual(matchChapterHeading('第 12 卷 风起'), { title: '第 12 卷 风起' });
  assert.deepEqual(matchChapterHeading('Chapter 3: The Sea'), { title: 'Chapter 3: The Sea' });
  assert.deepEqual(matchChapterHeading('序章'), { title: '序章' });
  assert.deepEqual(matchChapterHeading('## 番外 一'), { title: '番外 一' });
  assert.equal(matchChapterHeading('第一章的内容从这里开始。'), null); // 带句号的是正文
  assert.equal(matchChapterHeading('他走进房间，看见了她。'), null);
  assert.equal(matchChapterHeading(''), null);

  const text = '这是一段卷首的话。\n\n第一章 开始\n第一章正文。\n\n第二章 继续\n第二章正文。\n\n第二章 继续\n重复标题正文。\n\n第三章 空章\n';
  const res = splitChapters(text);
  assert.equal(res.usedHeadings, true);
  assert.equal(res.chapters[0].title, '卷首');
  assert.equal(res.chapters[0].content, '这是一段卷首的话。');
  // 重名标题（两章都叫「第二章 继续」）且都有正文时保留为两章；空标题章节被丢弃
  assert.deepEqual(res.chapters.slice(1).map((c) => c.title), ['第一章 开始', '第二章 继续', '第二章 继续']);
  assert.equal(res.chapters[1].content, '第一章正文。');
  assert.equal(res.chapters[2].content, '第二章正文。');
  assert.equal(res.chapters[3]?.content ?? '重复标题正文。', '重复标题正文。');
  assert.ok(res.chapters.every((c) => c.content.trim().length > 0));

  // 无标题 → 回退按长度
  const plain = '甲'.repeat(50) + '\n' + '乙'.repeat(50) + '\n';
  const short = splitChapters(plain);
  assert.equal(short.usedHeadings, false);
  assert.equal(short.chapters.length, 1);
  assert.equal(short.chapters[0].title, '正文');
  const long = Array.from({ length: 30 }, (_, i) => `第${i}段。` + '字'.repeat(300)).join('\n');
  const fallback = splitChapters(long);
  assert.equal(fallback.usedHeadings, false);
  assert.ok(fallback.chapters.length >= 2);
  assert.match(fallback.chapters[0].title, /^第 1 部分$/);
  const parts = splitByLength('字'.repeat(7000), 3000, '正文');
  assert.ok(parts.length >= 3);
  assert.match(parts[1].title, /（2）/);
});

test('txtParser：元信息嗅探、GBK 文本与回退警告', () => {
  assert.deepEqual(sniffMetadata('书名：长夜将明\n作者：林晚\n正文'), { title: '长夜将明', author: '林晚' });
  assert.equal(titleFromFilename('雾港来信_全本.txt'), '雾港来信');
  const parsed = parseTxt(GBK_BYTES, { filename: '书.txt' });
  assert.equal(parsed.title, '书');
  assert.equal(parsed.encoding, 'gb18030');
  assert.equal(parsed.chapters.length, 1);
  assert.equal(parsed.chapters[0].title, '第一章 开始');
  assert.equal(parsed.chapters[0].content, '你好世界。');
  assert.equal(parsed.warnings.length, 0);

  const noHeadings = parseTxt(Buffer.from('只有一段正文，没有任何章节标题。'.repeat(10), 'utf8'), { filename: 'x.txt' });
  assert.equal(noHeadings.chapters.length, 1);
  assert.ok(noHeadings.warnings.some((w) => w.includes('按长度回退')));
  assert.throws(() => parseTxt(Buffer.alloc(0)), (e) => e.code === 'IMPORT_FAILED');
});

test('epubParser：nav 目录、NCX 回退、嵌套 NCX 与错误 EPUB', () => {
  const chapters = [
    { title: '第一章 渡口', content: '雾从港口漫上来。\n林晚把退信塞进帆布包。' },
    { title: '第二章 船票', content: '周叙白回来了。\n他手里握着半枚船票。' },
  ];
  const navBook = parseEpub(makeEpubBuffer({ title: '雾港来信', author: '测试作者', chapters }));
  assert.equal(navBook.title, '雾港来信');
  assert.equal(navBook.author, '测试作者');
  assert.equal(navBook.chapters.length, 2);
  assert.equal(navBook.chapters[0].title, '第一章 渡口');
  assert.ok(navBook.chapters[0].content.includes('雾从港口漫上来。'));
  assert.ok(navBook.chapters[0].content.includes('林晚把退信塞进帆布包。'));
  assert.ok(!navBook.chapters[0].content.includes('<p>'));

  const ncxBook = parseEpub(makeEpubBuffer({ title: '无 Nav 之书', author: '甲', chapters, withNav: false }));
  assert.equal(ncxBook.chapters[0].title, '第一章 渡口');
  assert.equal(ncxBook.chapters[1].title, '第二章 船票');
  assert.ok(ncxBook.warnings.length === 0);

  const nested = parseEpub(makeEpubBuffer({ title: '嵌套目录', author: '乙', chapters, withNav: false, nestedNcx: true }));
  assert.equal(nested.chapters[0].title, '第一章 渡口');
  assert.equal(nested.chapters[1].title, '第二章 船票');

  assert.throws(() => parseEpub(Buffer.from('not an epub at all')), (e) => e.code === 'EPUB_INVALID');
  const noOpf = createZip([{ name: 'mimetype', data: 'application/epub+zip' }]);
  assert.throws(() => parseEpub(noOpf), (e) => e.code === 'EPUB_INVALID');
  assert.equal(normalizeZipPath('./OEBPS/../OEBPS/ch1.xhtml'), 'OEBPS/ch1.xhtml');
  assert.equal(normalizeZipPath('../evil'), null);
});

test('formatRegistry：注册、冲突、按插件注销', () => {
  const reg = new FormatRegistry();
  reg.register({ id: 'txt', name: 'TXT', extensions: ['txt'], parse: () => ({}), source: 'builtin' });
  assert.equal(reg.getByExtension('.TXT').id, 'txt');
  assert.equal(reg.getById('txt').id, 'txt');
  assert.throws(() => reg.register({ id: 'txt', name: 'dup', extensions: ['tt'], parse: () => ({}) }), (e) => e.code === 'FORMAT_CONFLICT');
  assert.throws(() => reg.register({ id: 'other', name: 'other', extensions: ['txt'], parse: () => ({}) }), (e) => e.code === 'FORMAT_CONFLICT');
  assert.throws(() => reg.register({ id: 'BAD ID', name: 'x', extensions: ['x'], parse: () => ({}) }), (e) => e.code === 'FORMAT_INVALID');
  assert.throws(() => reg.register({ id: 'nofn', name: 'x', extensions: ['x'] }), (e) => e.code === 'FORMAT_INVALID');
  const view = reg.register({ id: 'plugin_fmt', name: '插件格式', extensions: ['zz'], parse: () => ({}), source: 'plugin', pluginId: 'p.example' });
  assert.equal(view.source, 'plugin');
  assert.equal(reg.list().length, 2);
  assert.equal(reg.unregisterByPlugin('p.example'), 1);
  assert.equal(reg.getById('plugin_fmt'), null);
  assert.equal(reg.getByExtension('zz'), null);
  assert.ok(PLUGIN_REQUIRED_FORMATS.some((f) => f.extension === 'pdf' && f.pluginId === 'deepfin.pdf'));
  assert.equal(PLUGIN_REQUIRED_FORMATS.find((f) => f.extension === 'docx').pluginId, 'deepfin.docx');
});

test('bookStore + importService：导入、章节、重命名、档案、删除与错误路径', async () => {
  const dir = await makeTempDir('books');
  try {
    const lock = new KeyedLock();
    const formats = new FormatRegistry();
    const bookStore = new BookStore({ booksDir: path.join(dir, 'books'), lock, logger: silentLogger });
    await bookStore.init();
    formats.register({ id: 'txt', name: 'TXT 文本', extensions: ['txt'], parse: parseTxt, source: 'builtin' });
    formats.register({ id: 'epub', name: 'EPUB 电子书', extensions: ['epub'], parse: parseEpub, source: 'builtin' });
    const importer = new ImportService({ bookStore, formats, logger: silentLogger, maxBytes: () => 1024 * 1024 });

    const meta = await importer.importBook({ buffer: Buffer.from(SAMPLE_TXT, 'utf8'), filename: '雾港来信.txt' });
    assert.equal(meta.title, '雾港来信');
    assert.equal(meta.format, 'txt');
    assert.equal(meta.extension, 'txt');
    assert.equal(meta.chapterCount, 3);
    assert.ok(meta.charCount > 400);
    assert.equal(meta.status, 'pending');
    assert.equal(meta.sample, false);
    const booksDir = path.join(dir, 'books', meta.id);
    assert.ok((await fsp.stat(path.join(booksDir, 'source.txt'))).isFile());
    assert.ok((await fsp.stat(path.join(booksDir, 'chapters.json'))).isFile());

    const list = await bookStore.list();
    assert.equal(list.length, 1);
    assert.equal((await bookStore.list({ q: '雾港' })).length, 1);
    assert.equal((await bookStore.list({ q: '不存在' })).length, 0);
    const chList = await bookStore.listChapters(meta.id);
    assert.equal(chList.total, 3);
    assert.equal(chList.items[0].title, '第一章 雾起');
    assert.equal(chList.items[0].content, undefined);
    const ch = await bookStore.getChapter(meta.id, 1);
    assert.ok(ch.content.includes('周叙白回来那天'));
    assert.equal(ch.charCount, ch.content.replace(/\s+/g, '').length);
    await assert.rejects(() => bookStore.getChapter(meta.id, 99), (e) => e.code === 'CHAPTER_NOT_FOUND');
    const renamed = await bookStore.renameChapter(meta.id, 0, '第一章 雾港');
    assert.equal(renamed.title, '第一章 雾港');
    assert.equal((await bookStore.getChapter(meta.id, 0)).title, '第一章 雾港');
    await assert.rejects(() => bookStore.renameChapter(meta.id, 0, '   '), (e) => e.code === 'VALIDATION_ERROR');

    await bookStore.saveProfile(meta.id, { overall: '测试' });
    assert.deepEqual(await bookStore.getProfile(meta.id), { overall: '测试' });
    await bookStore.saveReport(meta.id, '# 报告');
    assert.equal(await bookStore.getReport(meta.id), '# 报告');

    // EPUB 导入
    const epubMeta = await importer.importBook({
      buffer: makeEpubBuffer({ title: 'EPUB 测试书', author: 'EPUB 作者', chapters: [{ title: '第一章 起', content: '第一段。\n第二段。' }] }),
      filename: 'epub-test.epub',
    });
    assert.equal(epubMeta.format, 'epub');
    assert.equal(epubMeta.title, 'EPUB 测试书');
    assert.equal(epubMeta.author, 'EPUB 作者');
    assert.equal(epubMeta.chapterCount, 1);
    assert.equal(epubMeta.extension, 'epub');

    // .pdf / .docx：明确错误码 + 需安装插件提示
    await assert.rejects(
      () => importer.importBook({ buffer: Buffer.from('%PDF-1.4 fake'), filename: 'a.pdf' }),
      (e) => e.code === 'FORMAT_PLUGIN_REQUIRED' && e.status === 415 && /需?安装|插件/.test(e.message) && e.details.pluginId === 'deepfin.pdf',
    );
    await assert.rejects(
      () => importer.importBook({ buffer: Buffer.from('fake docx'), filename: 'a.docx' }),
      (e) => e.code === 'FORMAT_PLUGIN_REQUIRED' && e.details.pluginId === 'deepfin.docx',
    );
    await assert.rejects(() => importer.importBook({ buffer: Buffer.from('x'), filename: 'a.xyz' }), (e) => e.code === 'FORMAT_UNSUPPORTED' && e.status === 415);
    await assert.rejects(() => importer.importBook({ buffer: Buffer.alloc(0), filename: 'a.txt' }), (e) => e.code === 'IMPORT_FAILED');
    await assert.rejects(() => importer.importBook({ buffer: Buffer.from('x'.repeat(2 * 1024 * 1024)), filename: 'big.txt' }), (e) => e.code === 'PAYLOAD_TOO_LARGE' && e.status === 413);
    await assert.rejects(() => importer.importBook({ buffer: Buffer.from('not-an-epub'), filename: 'bad.epub' }), (e) => e.code === 'EPUB_INVALID');
    await assert.rejects(() => importer.importBook({ buffer: Buffer.from('   '), filename: 'empty.txt' }), (e) => e.code === 'IMPORT_FAILED');

    // 指定 title / author 覆盖
    const titled = await importer.importBook({ buffer: Buffer.from('第一章 甲\n内容内容内容。'), filename: 'x.txt', title: '自定书名', author: '自定作者' });
    assert.equal(titled.title, '自定书名');
    assert.equal(titled.author, '自定作者');

    // 删除
    await bookStore.delete(meta.id);
    assert.equal(await bookStore.hasBook(meta.id), false);
    await assert.rejects(() => bookStore.getMeta(meta.id), (e) => e.code === 'BOOK_NOT_FOUND');
    await assert.rejects(() => bookStore.getMeta('../etc'), (e) => e.code === 'BOOK_NOT_FOUND' && e.status === 404);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
