import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createZip, readZipEntries } from '../src/core/zip.js';
import {
  parseImageLine, formatImageMarker, normalizeContentWithImages, extractPlainText, countContentWords, extractImageRefs, toTxtContent,
  explodeInlineImageMarkers, preserveImagesAfterEdit, hasRenderableContent,
} from '../src/creation/contentMarkdown.js';
import {
  startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, waitForTask, silentLogger,
} from './helpers.mjs';

const PNG_1X1_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9ZQmcAAAAASUVORK5CYII=';
const PNG_1X1 = Buffer.from(PNG_1X1_B64, 'base64');
const GIF_BYTES = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

function multipart(fields = {}, file = null, boundary = '----deepfinStudioBoundary') {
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

/** 生成含插图的 EPUB 夹具（createZip stored；mimetype 首条）。 */
function makeIllustratedEpub() {
  const pngA = PNG_1X1;
  const pngB = Buffer.concat([PNG_1X1, Buffer.from('second-image-payload')]);
  const container = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:illustrated</dc:identifier><dc:title>图说雾港</dc:title><dc:creator>测试作者</dc:creator><dc:language>zh-CN</dc:language></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="ch2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/><item id="img1" href="images/dock.png" media-type="image/png"/><item id="img2" href="images/svg-ref.png" media-type="image/png"/><item id="bad" href="images/evil.svg" media-type="image/svg+xml"/></manifest>
<spine><itemref idref="ch1"/><itemref idref="ch2"/></spine></package>`;
  const nav = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一章 雾港码头</a></li><li><a href="text/ch2.xhtml">第二章 灯塔</a></li></ol></nav></body></html>`;
  const ch1 = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 雾港码头</title></head><body><h1>第一章 雾港码头</h1><p>雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。</p><img src="../images/dock.png" alt="雾港码头" /><p>铜铃响了两声，又归于安静。</p><img src="https://example.com/remote.png" alt="远程图不应导入" /><img src="../images/evil.svg" alt="矢量图跳过" /></body></html>`;
  const ch2 = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第二章 灯塔</title></head><body><h1>第二章 灯塔</h1><p>灯塔在雾里一明一灭。</p><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><image xlink:href="../images/svg-ref.png" alt="灯塔剪影" width="10" height="10"/></svg><p>她终于把旧钟的指针拨回七点一刻。</p></body></html>`;
  return createZip([
    { name: 'mimetype', data: Buffer.from('application/epub+zip', 'ascii') },
    { name: 'META-INF/container.xml', data: Buffer.from(container, 'utf8') },
    { name: 'OEBPS/content.opf', data: Buffer.from(opf, 'utf8') },
    { name: 'OEBPS/nav.xhtml', data: Buffer.from(nav, 'utf8') },
    { name: 'OEBPS/text/ch1.xhtml', data: Buffer.from(ch1, 'utf8') },
    { name: 'OEBPS/text/ch2.xhtml', data: Buffer.from(ch2, 'utf8') },
    { name: 'OEBPS/images/dock.png', data: pngA },
    { name: 'OEBPS/images/svg-ref.png', data: pngB },
    { name: 'OEBPS/images/evil.svg', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', 'utf8') },
  ]);
}

async function setup(preset = {}) {
  const creative = createCreativeMockHandler({ state: { ...preset } });
  const mock = await startMockUpstream(creative.handler, { state: creative.state });
  const ctx = await startTestApp({ env: { ...modelEnv(mock) }, logger: silentLogger });
  return { ...ctx, mock, state: creative.state, async closeAll() { await ctx.close().catch(() => {}); await mock.close().catch(() => {}); } };
}

async function newProjectWithOutline(api, overrides = {}) {
  const seed = await api('/api/v1/demo/seed', { method: 'POST', body: {} });
  assert.equal(seed.status, 201);
  const r = await api('/api/v1/projects', { method: 'POST', body: { title: '插图测试作品', inspiration: '测试插图、导出与版本。', genre: '悬疑', tags: ['港口'], writingMode: 'original', pacing: 'collab', profileIds: ['global'], plannedChapters: 3, chapterLength: 600, ...overrides } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const pid = r.body.data.project.id;
  const g = await api(`/api/v1/projects/${pid}/outline/generate`, { method: 'POST', body: {} });
  assert.equal(g.status, 202, JSON.stringify(g.body));
  const task = await waitForTask(api, g.body.data.taskId);
  assert.equal(task.status, 'completed', JSON.stringify(task.error));
  const o = await api(`/api/v1/projects/${pid}/outline`);
  const outline = o.body.data.outline;
  const cids = outline.volumes.flatMap((v) => v.chapters.map((c) => c.id));
  const c = await api(`/api/v1/projects/${pid}/outline/confirm`, { method: 'POST', body: {} });
  assert.equal(c.status, 200);
  return { pid, outline, cids };
}

async function rawGet(base, pathname) {
  const res = await fetch(base + pathname);
  return { status: res.status, headers: res.headers, buffer: Buffer.from(await res.arrayBuffer()) };
}

async function uploadImage(api, pid, { data = PNG_1X1, filename = 'dock.png', caption } = {}) {
  const mp = multipart(caption !== undefined ? { caption } : {}, { filename, contentType: 'image/png', data });
  return api(`/api/v1/projects/${pid}/images`, { method: 'POST', body: mp.body, raw: true, headers: { 'Content-Type': mp.contentType } });
}

// ---------------------------------------------------------------------------
// 1. 扩展 Markdown 图片标记（纯函数）
// ---------------------------------------------------------------------------
test('contentMarkdown：图片标记解析/规范化/清理/纯文本/字数/占位符/保留插图', () => {
  const parsed = parseImageLine('![雾港码头](img:img_abc123){width=large}');
  assert.deepEqual(parsed, { caption: '雾港码头', scheme: 'img', id: 'img_abc123', width: 'large' });
  assert.equal(parsed && parseImageLine('not an image'), null);
  assert.equal(parseImageLine('![x](img:a)').width, 'medium');
  assert.equal(formatImageMarker({ caption: '  图 [注]\n', scheme: 'img', id: 'img_1', width: 'bad' }), '![图 注](img:img_1){width=medium}');

  const raw = '第一段正文。\n\n![港口](img:img_ok){width=small}\n![不存在](img:img_gone){width=large}\n![原书](asset:a0001){width=medium}\n![坏](img:)\n第二段正文。';
  const cleaned = normalizeContentWithImages(raw, { validImageIds: new Set(['img_ok']), keepSchemes: ['img'] });
  assert.equal(cleaned.content, '第一段正文。\n\n![港口](img:img_ok){width:small}'.replace(':small', '=small') + '\n第二段正文。');
  assert.equal(cleaned.removed, 3);
  assert.equal(cleaned.images.length, 1);

  const mixed = '正文一二三。\n![图](img:img_x){width=large}\n更多文字';
  assert.equal(extractPlainText(mixed), '正文一二三。\n更多文字');
  assert.equal(countContentWords('正文 一二三。\n![很长的图注不应计字数](img:img_x){width=large}\n更多文字'), 10); // 去空白后纯文本 10 字符（图注不计）
  assert.deepEqual(extractImageRefs(mixed).map((m) => m.id), ['img_x']);
  assert.equal(toTxtContent(mixed), '正文一二三。\n[插图：图]\n更多文字');
  assert.equal(toTxtContent('a\n![图](img:img_x)\nb'), 'a\n[插图：图]\nb');
  assert.equal(toTxtContent('a\n![](img:img_x)\nb'), 'a\n[插图]\nb');
  assert.equal(hasRenderableContent('![图](img:img_x)'), true);
  assert.equal(hasRenderableContent(' \n '), false);

  const inline = explodeInlineImageMarkers('文字前 ![行内图](img:img_9){width=small} 文字后\n下一行');
  assert.equal(inline, '文字前  文字后\n![行内图](img:img_9){width=small}\n下一行');
  const preserved = preserveImagesAfterEdit('重写后的正文。', mixed);
  assert.ok(preserved.startsWith('重写后的正文。') && preserved.includes('![图](img:img_x){width=large}'));
});

// ---------------------------------------------------------------------------
// 2. 项目图片库 CRUD / 上传校验 / 人物形象图入库 / 章节插图保存与版本
// ---------------------------------------------------------------------------
test('项目图片库与章节插图：上传校验/图注/删除/人物图入库/章节保存清理/版本恢复', async () => {
  const env = await setup();
  const { api, dataDir, base } = env;
  try {
    const { pid, cids } = await newProjectWithOutline(api);
    const cid = cids[0];

    // 初始为空
    let r = await api(`/api/v1/projects/${pid}/images`);
    assert.equal(r.status, 200); assert.deepEqual(r.body.data.items, []);

    // 上传校验：GIF（魔数）拒绝、伪装 PNG（文本）拒绝、缺文件 400、JSON 415
    r = await uploadImage(api, pid, { data: GIF_BYTES, filename: 'x.gif' });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_INVALID');
    r = await uploadImage(api, pid, { data: Buffer.from('not an image'), filename: 'fake.png' });
    assert.equal(r.status, 400); assert.equal(r.body.error.code, 'IMAGE_INVALID');
    r = await api(`/api/v1/projects/${pid}/images`, { method: 'POST', body: Buffer.from('{}'), raw: true, headers: { 'Content-Type': 'application/json' } });
    assert.equal(r.status, 415);
    const emptyMp = multipart({}, null);
    r = await api(`/api/v1/projects/${pid}/images`, { method: 'POST', body: emptyMp.body, raw: true, headers: { 'Content-Type': emptyMp.contentType } });
    assert.equal(r.status, 400);

    // 上传两张 PNG（multipart，可带 caption）
    r = await uploadImage(api, pid, { caption: '雾港码头' });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const img1 = r.body.data.image;
    assert.match(img1.id, /^img_/); assert.equal(img1.type, 'uploaded'); assert.equal(img1.caption, '雾港码头'); assert.equal(img1.url, `/api/v1/projects/${pid}/media/${img1.file}`);
    r = await uploadImage(api, pid, { filename: 'lighthouse.png' });
    assert.equal(r.status, 201);
    const img2 = r.body.data.image;
    assert.equal(img2.caption, '');
    // 媒体受控访问
    let media = await rawGet(base, img1.url);
    assert.equal(media.status, 200); assert.equal(media.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.compare(media.buffer, PNG_1X1), 0);
    // 文件确实在项目 images/ 目录
    const idxFile = path.join(dataDir, 'projects', pid, 'images.json');
    const fs = await import('node:fs/promises');
    const idx = JSON.parse(await fs.readFile(idxFile, 'utf8'));
    assert.equal(idx.images.length, 2);

    // PATCH caption 校验
    r = await api(`/api/v1/projects/${pid}/images/${img1.id}`, { method: 'PATCH', body: { caption: '改：雾港清晨的码头' } });
    assert.equal(r.status, 200); assert.equal(r.body.data.image.caption, '改：雾港清晨的码头');
    r = await api(`/api/v1/projects/${pid}/images/${img1.id}`, { method: 'PATCH', body: { caption: 'x'.repeat(301) } });
    assert.equal(r.status, 400); assert.equal(r.body.error.details.field, 'caption');
    r = await api(`/api/v1/projects/${pid}/images/${img1.id}`, { method: 'PATCH', body: { unknown: 1 } });
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/images/img_missing`, { method: 'PATCH', body: { caption: 'x' } });
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'IMAGE_NOT_FOUND');

    // 章节保存含图片标记：合法 img: 保留；失效 id / asset: / 行内标记被清理/提升；字数不含图注
    const content = `雾从港口漫上来。\n\n![雾港码头图](img:${img1.id}){width=large}\n\n![已删除的图](img:img_deadbeef){width=small}\n![原书图](asset:a0001)\n\n她把退信数了一遍。\n行内插图之后文字。![行内灯塔](img:${img2.id}){width=small}`;
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}`, { method: 'PUT', body: { content } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const saved = r.body.data.chapter;
    assert.ok(saved.content.includes(`![雾港码头图](img:${img1.id}){width=large}`));
    assert.ok(saved.content.includes(`![行内灯塔](img:${img2.id}){width=small}`));
    assert.ok(!saved.content.includes('img_deadbeef') && !saved.content.includes('asset:a0001'));
    assert.ok(saved.content.includes('行内插图之后文字。'));
    assert.ok(saved.content.indexOf(`![行内灯塔](img:${img2.id}){width=small}`) > saved.content.indexOf('行内插图之后文字。'), '行内标记应提升为独立图片块并保留在文字之后');
    assert.ok(!/行内插图之后文字。!\[/.test(saved.content), '行内标记不应残留在段落中');
    // 字数：只算纯文本（雾从港口漫上来。=8；她把退信数了一遍。=9；行内插图之后文字。=9）→ 26
    assert.equal(saved.wordCount, 26);
    assert.ok(r.body.data.version?.versionId);
    const v1 = r.body.data.version.versionId;

    // GET 章节同样干净
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}`);
    assert.equal(r.body.data.chapter.wordCount, 26);
    assert.ok(r.body.data.chapter.content.includes(`img:${img2.id}`));

    // 编辑保存生成第二个版本；恢复第一个版本后仍保留合法插图
    const content2 = `改写的开头。\n\n![雾港码头图](img:${img1.id}){width=small}`;
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}`, { method: 'PUT', body: { content: content2 } });
    assert.equal(r.status, 200); const v2 = r.body.data.version.versionId; assert.notEqual(v2, v1);
    assert.equal(r.body.data.chapter.wordCount, 6);
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/versions`);
    assert.equal(r.status, 200); assert.ok(r.body.data.items.length >= 2);
    assert.ok(r.body.data.items.every((x) => typeof x.preview === 'string' && !x.preview.includes('img:')));
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/versions/${v1}/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.chapter.content.includes(`img:${img1.id}`) && r.body.data.chapter.content.includes(`img:${img2.id}`));
    assert.equal(r.body.data.chapter.wordCount, 26);

    // 删除图片 2：章节读取立即过滤失效标记；版本恢复也会清理失效图
    r = await api(`/api/v1/projects/${pid}/images/${img2.id}`, { method: 'DELETE' });
    assert.equal(r.status, 200); assert.equal(r.body.data.deleted, true);
    r = await api(`/api/v1/projects/${pid}/media/${img2.file}`);
    assert.equal(r.status, 404);
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}`);
    assert.ok(!r.body.data.chapter.content.includes('行内灯塔'), '删除图片后读取章节应清理失效标记');
    assert.ok(r.body.data.chapter.content.includes(`img:${img1.id}`));
    assert.equal(r.body.data.chapter.wordCount, 26);
    // 再次恢复 v1（含已删除的 img2 标记）→ 清理后只保留 img1
    r = await api(`/api/v1/projects/${pid}/chapters/${cid}/versions/${v1}/restore`, { method: 'POST', body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!r.body.data.chapter.content.includes(img2.id) && r.body.data.chapter.content.includes(img1.id));

    // 人物形象图进入同一图片库（上传接口），删除后解除人物引用
    const chars = (await api(`/api/v1/projects/${pid}/characters`)).body.data.characters;
    assert.ok(chars.length >= 1, '大纲应生成人物卡');
    const charId = chars[0].id;
    const up = multipart({}, { filename: 'portrait.png', contentType: 'image/png', data: PNG_1X1 });
    r = await api(`/api/v1/projects/${pid}/characters/${charId}/image/upload`, { method: 'POST', body: up.body, raw: true, headers: { 'Content-Type': up.contentType } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.data.libraryImage && r.body.data.libraryImage.characterId === charId);
    const lib = (await api(`/api/v1/projects/${pid}/images`)).body.data.items;
    const charImg = lib.find((x) => x.characterId === charId);
    assert.ok(charImg, '人物形象图应出现在项目图片库');
    assert.equal(charImg.type, 'uploaded');
    r = await api(`/api/v1/projects/${pid}/images/${charImg.id}`, { method: 'DELETE' });
    assert.equal(r.status, 200);
    const detail = (await api(`/api/v1/projects/${pid}/characters/${charId}`)).body.data;
    assert.equal(detail.character.image, null, '删除图库图片后应解除人物当前形象图引用');
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// 3. 导出：单章 TXT / 全书 TXT / Markdown / MD ZIP / EPUB 3
// ---------------------------------------------------------------------------
test('导出：单章 TXT、全书 TXT/MD/MD-ZIP/EPUB 3（含插图占位、图片与目录；不调用模型）', async () => {
  const env = await setup();
  const { api, state, base } = env;
  try {
    const { pid, cids, outline } = await newProjectWithOutline(api);
    const imgA = (await uploadImage(api, pid, { caption: '雾港码头' })).body.data.image;
    const imgB = (await uploadImage(api, pid, { filename: 'lamp.png' })).body.data.image;
    const mv = (await api(`/api/v1/projects/${pid}/images/${imgB.id}`, { method: 'PATCH', body: { caption: '灯光 <与&剪影' } })).body.data.image;

    // 空章节导出单章 → 400
    let r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/export?format=txt`);
    assert.equal(r.status, 400);
    // 未写任何章节导出 EPUB/MD ZIP → 400；TXT/MD 仍可用（只有书名）
    r = await api(`/api/v1/projects/${pid}/export?format=epub`);
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/export?format=mdzip`);
    assert.equal(r.status, 400);
    r = await api(`/api/v1/projects/${pid}/export?format=pdf`);
    assert.equal(r.status, 400);

    // 写第 1、2 章（第 3 章不写）
    const c1 = `雾从港口漫上来。\n\n![雾港码头](img:${imgA.id}){width=large}\n\n铜铃响了两声。\n\n![无图注上传图](img:${imgB.id}){width=small}`;
    const c2 = `灯塔在雾里一明一灭。\n\n![灯光 <与&剪影](img:${imgB.id}){width=medium}`;
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`, { method: 'PUT', body: { content: c1 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[1]}`, { method: 'PUT', body: { content: c2 } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const ch1 = r.body.data.chapter;
    const ch1Title = (await api(`/api/v1/projects/${pid}/chapters/${cids[0]}`)).body.data.chapter.title;
    const callsBeforeExport = { outline: state.outlineCalls, chapter: state.chapterCalls, chat: state.chatReplyCalls, edit: state.editCalls };

    // --- 单章 TXT ---
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/export?format=txt`);
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 200));
    assert.match(r.res.headers.get('content-type'), /text\/plain/);
    const cd1 = decodeURIComponent(r.res.headers.get('content-disposition'));
    assert.ok(cd1.includes(`第001章-${ch1Title}.txt`), `文件名应带序号+标题：${cd1}`);
    const expectedName = `第001章-${ch1Title.replace(/[\\/:*?"<>|\r\n\t]/g, '_').slice(0, 60)}.txt`;
    assert.ok(r.res.headers.get('content-disposition').includes(encodeURIComponent(expectedName)));
    assert.ok(r.text.startsWith(`第 1 章 ${ch1Title}`), '单章 TXT 应包含章标题');
    assert.ok(r.text.includes('雾从港口漫上来。') && r.text.includes('[插图：雾港码头]') && r.text.includes('[插图：无图注上传图]'));
    assert.ok(!r.text.includes('img:') && !r.text.includes('{width='));
    assert.equal(r.res.headers.get('x-export-chapters'), '1');
    assert.equal(r.res.headers.get('x-export-images'), '2');
    // 格式非法
    r = await api(`/api/v1/projects/${pid}/chapters/${cids[0]}/export?format=md`);
    assert.equal(r.status, 400);
    // 不存在章节 404
    r = await api(`/api/v1/projects/${pid}/chapters/c_missing/export?format=txt`);
    assert.equal(r.status, 404);

    // --- 全书 TXT ---
    r = await api(`/api/v1/projects/${pid}/export?format=txt`);
    assert.equal(r.status, 200);
    assert.ok(r.text.includes('《插图测试作品》') && r.text.startsWith('《插图测试作品》'));
    assert.ok(r.text.includes(outline.volumes[0].title) || /第 1 章/.test(r.text));
    assert.ok(r.text.includes(`第 1 章 ${ch1Title}`) && r.text.includes('第 2 章 '));
    assert.ok(r.text.includes('[插图：雾港码头]') && r.text.includes('[插图：灯光 <与&剪影]'));
    assert.ok(!r.text.includes('第 3 章 '), '未写章节不应导出');
    assert.equal(r.res.headers.get('x-export-chapters'), '2');
    assert.match(r.res.headers.get('content-type'), /text\/plain/);
    assert.ok(decodeURIComponent(r.res.headers.get('content-disposition')).includes('插图测试作品.txt'));

    // --- Markdown（单文件） ---
    r = await api(`/api/v1/projects/${pid}/export?format=md`);
    assert.equal(r.status, 200);
    assert.match(r.res.headers.get('content-type'), /text\/markdown/);
    assert.ok(r.text.startsWith('# 《插图测试作品》'));
    assert.ok(r.text.includes('![雾港码头](images/' + imgA.id + '.png)'));
    assert.ok(r.text.includes('![灯光 <与&剪影](images/' + imgB.id + '.png)'));
    assert.ok(!r.text.includes('img:'));

    // --- Markdown + images ZIP ---
    let rawRes = await rawGet(base, `/api/v1/projects/${pid}/export?format=mdzip`);
    assert.equal(rawRes.status, 200);
    assert.match(rawRes.headers.get('content-type'), /application\/zip/);
    let zipBuf = rawRes.buffer;
    let entries = readZipEntries(zipBuf);
    let names = entries.map((e) => e.name);
    assert.ok(names.includes('插图测试作品.md'), names.join(','));
    assert.ok(names.includes(`images/${imgA.file}`) && names.includes(`images/${imgB.file}`), names.join(','));
    const mdEntry = entries.find((e) => e.name === '插图测试作品.md');
    assert.ok(mdEntry.data.toString('utf8').includes('![雾港码头](images/' + imgA.id + '.png)'));
    const imgEntry = entries.find((e) => e.name === `images/${imgA.file}`);
    assert.equal(Buffer.compare(imgEntry.data, PNG_1X1), 0);

    // --- EPUB 3 ---
    rawRes = await rawGet(base, `/api/v1/projects/${pid}/export?format=epub`);
    assert.equal(rawRes.status, 200);
    assert.match(rawRes.headers.get('content-type'), /application\/epub\+zip/);
    assert.ok(decodeURIComponent(rawRes.headers.get('content-disposition')).includes('插图测试作品.epub'));
    zipBuf = rawRes.buffer;
    assert.equal(zipBuf.readUInt32LE(0), 0x04034b50, 'EPUB 应以本地文件头开始');
    assert.equal(zipBuf.readUInt16LE(8), 0, 'mimetype 必须未压缩（stored）');
    const firstName = zipBuf.subarray(30, 38).toString('ascii');
    assert.equal(firstName, 'mimetype', 'mimetype 必须是第一条 ZIP 条目');
    assert.equal(zipBuf.subarray(38, 38 + 20).toString('ascii'), 'application/epub+zip');
    entries = readZipEntries(zipBuf);
    names = entries.map((e) => e.name);
    for (const need of ['mimetype', 'META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx', 'OEBPS/css/style.css', 'OEBPS/images/' + imgA.file, 'OEBPS/images/' + imgB.file]) assert.ok(names.includes(need), `EPUB 缺少 ${need}（现有：${names.join(',')}）`);
    const container = entries.find((e) => e.name === 'META-INF/container.xml').data.toString('utf8');
    assert.ok(container.includes('full-path="OEBPS/content.opf"') && container.includes('application/oebps-package+xml'));
    const opf = entries.find((e) => e.name === 'OEBPS/content.opf').data.toString('utf8');
    assert.ok(opf.includes('version="3.0"') && opf.includes('<dc:title>插图测试作品</dc:title>') && opf.includes('<dc:language>zh-CN</dc:language>'));
    assert.ok(opf.includes('properties="nav"') && opf.includes('media-type="application/x-dtbncx+xml"'));
    assert.ok(opf.includes('media-type="application/xhtml+xml"') && opf.includes(`href="images/${imgA.file}"`) && opf.includes('media-type="image/png"'));
    assert.ok(/<meta property="dcterms:modified">\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ<\/meta>/.test(opf));
    const nav = entries.find((e) => e.name === 'OEBPS/nav.xhtml').data.toString('utf8');
    assert.ok(nav.includes('epub:type="toc"') && nav.includes('text/chap-0001.xhtml') && nav.includes('text/chap-0002.xhtml') && nav.includes(`第 1 章 ${ch1Title}`.replace(/&/g, '&amp;')));
    assert.ok(!nav.includes('chap-0003'), '未写章节不应进 EPUB 目录');
    const xhtmlNames = names.filter((n) => /^OEBPS\/text\/chap-\d+\.xhtml$/.test(n)).sort();
    assert.equal(xhtmlNames.length, 2, xhtmlNames.join(','));
    const x1 = entries.find((e) => e.name === xhtmlNames[0]).data.toString('utf8');
    assert.ok(x1.startsWith('<?xml version="1.0" encoding="utf-8"?>') && x1.includes('xmlns="http://www.w3.org/1999/xhtml"'));
    assert.ok(x1.includes('<figure class="illustration width-large"><img src="../images/' + imgA.file + '" alt="雾港码头"/><figcaption>雾港码头</figcaption></figure>'));
    assert.ok(x1.includes('雾从港口漫上来。') && x1.includes('铜铃响了两声。'));
    const x2 = entries.find((e) => e.name === xhtmlNames[1]).data.toString('utf8');
    assert.ok(x2.includes('alt="灯光 &lt;与&amp;剪影"') && x2.includes('<figcaption>灯光 &lt;与&amp;剪影</figcaption>'), 'EPUB XHTML 必须转义特殊字符');
    assert.ok(!x1.includes('img:') && !x1.includes('{width='));
    const ncx = entries.find((e) => e.name === 'OEBPS/toc.ncx').data.toString('utf8');
    assert.ok(ncx.includes('<navPoint') && ncx.includes('text/chap-0001.xhtml'));
    // 导出不调用任何模型（与导出前的调用计数一致）
    assert.deepEqual(
      { outline: state.outlineCalls, chapter: state.chapterCalls, chat: state.chatReplyCalls, edit: state.editCalls },
      callsBeforeExport,
      '导出全过程不应新增任何模型调用',
    );

    // 删除图片后：导出仍成功，EPUB 用占位段落而不是坏图（章节 GET 也会清理标记，因此导出用清理后的章节内容）
    await api(`/api/v1/projects/${pid}/images/${imgA.id}`, { method: 'DELETE' });
    rawRes = await rawGet(base, `/api/v1/projects/${pid}/export?format=epub`);
    assert.equal(rawRes.status, 200);
    entries = readZipEntries(rawRes.buffer);
    const names2 = entries.map((e) => e.name);
    assert.ok(!names2.includes('OEBPS/images/' + imgA.file), '已删除的图片不应打包进 EPUB');
    const t1 = entries.find((e) => e.name === 'OEBPS/text/chap-0001.xhtml').data.toString('utf8');
    assert.ok(!t1.includes(imgA.file) && t1.includes('雾从港口漫上来。'), '缺失插图不应产生坏图片引用');
  } finally {
    await env.closeAll();
  }
});

// ---------------------------------------------------------------------------
// 4. EPUB 原书插图导入 + 受控访问 + 口味分析只用文字
// ---------------------------------------------------------------------------
test('EPUB 原书插图导入：正文保留插图标记、assets 落盘与受控访问、SVG/远程跳过、分析只用文字', async () => {
  const env = await setup();
  const { api, dataDir, state, base } = env;
  try {
    const epubBuf = makeIllustratedEpub();
    const mp = multipart({}, { filename: 'illustrated.epub', contentType: 'application/epub+zip', data: epubBuf });
    let r = await api('/api/v1/books/import', { method: 'POST', body: mp.body, raw: true, headers: { 'Content-Type': mp.contentType } });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const book = r.body.data.book;
    assert.equal(book.title, '图说雾港');
    assert.equal(book.chapterCount, 2);
    assert.equal(book.imageCount, 2, '应导入 2 张光栅插图（跳过 SVG 与远程图片）');
    assert.ok(Array.isArray(book.warnings) && book.warnings.length >= 1, '跳过 SVG 应产生 warning');

    // 章节内容保留 asset 标记，字数不计插图/图注
    r = await api(`/api/v1/books/${book.id}/chapters`);
    const list = r.body.data.items;
    assert.equal(list.length, 2);
    r = await api(`/api/v1/books/${book.id}/chapters/0`);
    const ch1 = r.body.data.chapter;
    assert.ok(ch1.content.includes('![雾港码头](asset:a0001){width=medium}'), ch1.content);
    assert.ok(!ch1.content.includes('remote.png') && !ch1.content.includes('evil.svg'));
    assert.equal(ch1.charCount, extractPlainText(ch1.content).replace(/\s+/g, '').length, 'charCount 应只计纯文字（不含插图标记与图注）');
    assert.ok(ch1.charCount >= 30);
    r = await api(`/api/v1/books/${book.id}/chapters/1`);
    const ch2 = r.body.data.chapter;
    assert.ok(ch2.content.includes('![灯塔剪影](asset:a0002){width=medium}'), ch2.content);
    assert.ok(ch2.content.indexOf('灯塔剪影') < ch2.content.indexOf('她终于把旧钟的指针拨回七点一刻。'), 'SVG image 位置应保留在段落之间');

    // 磁盘：assets 文件与 assets.json
    const fs = await import('node:fs/promises');
    const assetsIdx = JSON.parse(await fs.readFile(path.join(dataDir, 'books', book.id, 'assets.json'), 'utf8'));
    assert.equal(assetsIdx.assets.length, 2);
    assert.equal(assetsIdx.assets[0].file, 'a0001.png');
    const assetFile = await fs.readFile(path.join(dataDir, 'books', book.id, 'assets', 'a0001.png'));
    assert.equal(Buffer.compare(assetFile, PNG_1X1), 0);

    // 受控访问（asset route）：成功 / 404
    let raw = await rawGet(base, `/api/v1/books/${book.id}/assets/a0001`);
    assert.equal(raw.status, 200); assert.equal(raw.headers.get('content-type'), 'image/png');
    assert.equal(Buffer.compare(raw.buffer, PNG_1X1), 0);
    r = await api(`/api/v1/books/${book.id}/assets/a9999`);
    assert.equal(r.status, 404); assert.equal(r.body.error.code, 'ASSET_NOT_FOUND');
    r = await api(`/api/v1/books/${book.id}/assets/..%2f..%2fmeta.json`);
    assert.ok([400, 404, 404].includes(r.status));
    raw = await rawGet(base, `/api/v1/books/${book.id}/assets/a0002`);
    assert.equal(raw.status, 200);
    assert.ok(raw.buffer.length > PNG_1X1.length);

    // 口味分析（mock）只用纯文字：成功且 map 提示词不含插图标记/图注
    const analysisTask = await api(`/api/v1/books/${book.id}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    assert.ok([200, 202].includes(analysisTask.status), JSON.stringify(analysisTask.body));
    const taskId = analysisTask.body.data.taskId || analysisTask.body.data.task?.id;
    const done = await waitForTask(api, taskId);
    assert.equal(done.status, 'completed', JSON.stringify(done.error));
    const prompts = (state.tasteState.lastMapPrompts || []).map((p) => `${p.sys || ''}\n${p.user || ''}`).join('\n');
    assert.ok(prompts.includes('雾从港口漫上来'), '分析提示词应包含正文文字');
    assert.ok(!prompts.includes('asset:a0001') && !prompts.includes('{width=') && !prompts.includes('雾港码头](asset'), '分析提示词不应包含插图标记');
    const prof = await api(`/api/v1/books/${book.id}/profile`);
    assert.equal(prof.status, 200);
  } finally {
    await env.closeAll();
  }
});
