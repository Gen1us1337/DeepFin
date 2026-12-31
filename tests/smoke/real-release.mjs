#!/usr/bin/env node
/**
 * 知鱼 DeepFin · 里程碑 6 发布前「组合真实链路」冒烟（不进 npm test，手动运行；会花钱）：
 *   node tests/smoke/real-release.mjs        （或 npm run smoke:release）
 *
 * 真实上游（.env.local）：官方 DeepSeek deepseek-flash（单书分析 01→02 + 自动 03 全局口味、04 大纲、05 第 1 章、1 次画面情节描述）
 *                         + 硅基流动 BAAI/bge-m3 embedding + 1 张 Z-Image-Turbo（1024x1536）。
 * 链路：导入示例书 TXT → 单书分析（轮询任务）→ 我的口味（全局画像，来源书含本书）→ 新建作品（原创参照，2 章 × 700 字）
 *      → 生成大纲 → 确认 → 写第 1 章 → 画图工坊：真实生成 1 次画面情节描述 → 真实生图 1 张（asPortrait，同一张）
 *      → 插入章节（生成版本）→ 导出 单章 TXT / 全书 TXT / EPUB（校验结构）→ 核对结果。
 * 预算：尽量 ≤ ¥1；上游调用次数逐项记录（LLM/Embedding/Image fetch；1 张图 = 生成 1 次 + 可能 1 次 url 下载）。
 * 结果：tests/smoke/last-release-result.json（脱敏摘要，gitignore）；导出 EPUB 复制到 tests/.tmp/release-export.epub；真实图片 tests/smoke/last-release-image.<ext>。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseEnvText } from '../../src/config/env.js';
import { createApp } from '../../src/app.js';
import { createLogger } from '../../src/core/logger.js';
import { readZipEntries } from '../../src/core/zip.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const RESULT_FILE = path.join(HERE, 'last-release-result.json');
const IMAGE_PREFIX = path.join(HERE, 'last-release-image');
const EPUB_COPY = path.join(ROOT, 'tests', '.tmp', 'release-export.epub');
const startedAt = new Date();
const steps = [];
const counts = { llm: 0, embedding: 0, image: 0 };
const log = (line) => process.stdout.write(`${line}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
function safeHost(url) { try { return new URL(url).host; } catch { return null; } }
function assert2(cond, msg) { if (!cond) throw new Error(msg); }

let app = null; let dataDir = null; let origFetch = null; let base = null;

async function step(name, fn, { optional = false } = {}) {
  const t0 = Date.now();
  try {
    const info = await fn();
    const ms = Date.now() - t0;
    steps.push({ name, ok: true, ms, info: info ?? null, ...(optional ? { optional: true } : {}) });
    log(`  ✔ ${name}（${ms}ms）${info && typeof info === 'object' && info.summary ? ` — ${info.summary}` : ''}`);
    return { ok: true, value: info };
  } catch (err) {
    const ms = Date.now() - t0;
    const message = String(err?.message || err).slice(0, 600);
    const code = err?.code || null;
    steps.push({ name, ok: false, ms, error: { code, message }, ...(optional ? { optional: true } : {}) });
    log(`  ✖ ${name}（${ms}ms）— ${code ? `${code}：` : ''}${message}`);
    return { ok: false, error: err };
  }
}
function must(r) { if (!r.ok) throw r.error || new Error('step failed'); return r.value; }

function api(pathname, { method = 'GET', body, rawBody, headers = {} } = {}) {
  const h = { ...headers }; let payload = body;
  if (rawBody !== undefined) payload = rawBody;
  else if (body !== undefined) { payload = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  return origFetch(base + pathname, { method, headers: h, body: payload });
}
async function apiJson(pathname, opts = {}) {
  const res = await api(pathname, opts);
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}
function expectOk(r, what) {
  if (r.status >= 400 || !r.json?.ok) {
    const e = new Error(`${what}失败：HTTP ${r.status} ${r.json?.error?.code || ''} ${r.json?.error?.message || ''}`.trim());
    e.code = r.json?.error?.code || null; throw e;
  }
  return r.json.data;
}
async function waitTask(taskId, timeoutMs = 420000) {
  const t0 = Date.now(); let task = null; let lastStage = ''; let lastPrint = 0;
  for (;;) {
    const r = await apiJson(`/api/v1/tasks/${taskId}`);
    if (r.status !== 200) throw new Error(`查询任务失败：HTTP ${r.status}`);
    task = r.json.data.task;
    if (task.stage !== lastStage || Date.now() - lastPrint > 20000) { log(`     任务 ${taskId}：${task.status} ${task.progress}% [${task.stage}] ${String(task.message || '').slice(0, 50)}`); lastStage = task.stage; lastPrint = Date.now(); }
    if (['completed', 'failed', 'interrupted', 'cancelled'].includes(task.status)) return task;
    if (Date.now() - t0 > timeoutMs) throw new Error(`任务超时（最后 ${task.status} ${task.progress}% ${task.stage}）`);
    await sleep(1200);
  }
}

async function main() {
  log('知鱼 DeepFin · 发布前组合真实链路冒烟（真实 DeepSeek + 硅基流动 embedding + 1 张 Z-Image-Turbo）');
  let env = {};
  try { env = parseEnvText(await fsp.readFile(path.join(ROOT, '.env.local'), 'utf8')); } catch (err) { log(`无法读取 .env.local：${err?.code || err?.message}`); }
  const need = ['LLM_API_KEY', 'LLM_BASE_URL', 'LLM_MODEL', 'IMAGE_API_KEY', 'IMAGE_BASE_URL', 'EMBEDDING_API_KEY', 'EMBEDDING_BASE_URL', 'EMBEDDING_MODEL'];
  const missing = need.filter((k) => !env[k] || (k.endsWith('_KEY') && env[k].length < 8));
  log(`  配置：文本=${env.LLM_API_KEY ? env.LLM_MODEL : '未配置'}（${safeHost(env.LLM_BASE_URL) || '—'}），画图=${env.IMAGE_API_KEY ? env.IMAGE_MODEL : '未配置'}（${safeHost(env.IMAGE_BASE_URL) || '—'}），embedding=${env.EMBEDDING_API_KEY ? env.EMBEDDING_MODEL : '未配置'}（${safeHost(env.EMBEDDING_BASE_URL) || '—'}）`);
  if (missing.length) throw new Error(`.env.local 缺少必要配置键：${missing.join(', ')}`);

  await fsp.mkdir(path.join(ROOT, 'tests', '.tmp'), { recursive: true });
  dataDir = await fsp.mkdtemp(path.join(ROOT, 'tests', '.tmp', 'smoke-release-'));
  const logger = createLogger({ level: 'error', name: 'smoke-release' });
  app = await createApp({ rootDir: ROOT, dataDir, env: { ...env, DEEPFIN_DISABLE_UPDATE_CHECK: '1' }, logger });
  const info = await app.start({ port: 0 }); base = info.url;
  log(`  临时服务已启动：${base}`);
  origFetch = globalThis.fetch;
  app.services.llm.fetchImpl = async (...args) => { counts.llm++; return origFetch(...args); };
  app.services.embedding.fetchImpl = async (...args) => { counts.embedding++; return origFetch(...args); };
  app.services.image.fetchImpl = async (...args) => { counts.image++; return origFetch(...args); };

  const state = { bookId: null, profile: null, global: null, pid: null, pid2: null, outline: null, chapterId: null, chapterBefore: null, chapterAfter: null, scene: null, image: null, exports: {}, epub: null, charId: null };

  const health = must(await step('健康检查', async () => {
    const d = expectOk(await apiJson('/api/v1/health'), '健康检查');
    assert2(d.status === 'ok' || d.ok || d.version, '健康检查响应异常');
    return { summary: `v${d.version}，apiTokenRequired=${d.apiTokenRequired}` };
  }));

  must(await step('导入示例书 TXT（tests/smoke/sample-book.txt，真实解析，不调用模型）', async () => {
    const sample = await fsp.readFile(path.join(HERE, 'sample-book.txt'), 'utf8');
    const r = await apiJson(`/api/v1/books/import?filename=${encodeURIComponent('雾港来信·发布冒烟.txt')}&title=${encodeURIComponent('雾港来信（发布冒烟）')}&author=${encodeURIComponent('DeepFin 发布冒烟')}`, { method: 'POST', rawBody: Buffer.from(sample, 'utf8'), headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    const d = expectOk(r, '导入示例书');
    state.bookId = d.book.id;
    assert2(d.book.chapterCount >= 2 && d.book.charCount > 500, `解析结果异常：${d.book.chapterCount} 章 ${d.book.charCount} 字`);
    return { summary: `bookId=${state.bookId}，${d.book.chapterCount} 章 / ${d.book.charCount} 字` };
  }));

  must(await step('单书口味分析（01 分块抽取 → 02 汇总；自动 03 更新全局画像）— 真实 DeepSeek + 硅基流动 embedding', async () => {
    const c0 = { ...counts };
    const a = await apiJson(`/api/v1/books/${state.bookId}/analyze`, { method: 'POST', body: { mode: 'whole' } });
    const d = expectOk(a, '发起分析');
    const task = await waitTask(d.taskId);
    if (task.status !== 'completed') throw new Error(`分析任务 ${task.status}：${task.error?.code || ''} ${String(task.error?.message || '').slice(0, 200)}`);
    const prof = expectOk(await apiJson(`/api/v1/books/${state.bookId}/profile`), '读取档案');
    state.profile = prof.profile;
    const p = state.profile;
    const quoteCount = ['style', 'structure', 'content', 'avoids', 'plot_type_profiles'].reduce((n, k) => n + (p[k] || []).reduce((m, e) => m + (e.quotes || []).length, 0), 0);
    assert2(p && !p.sample && p.overall, '单书档案为空或仍为示例');
    assert2(quoteCount > 0, '档案没有通过校验的引文');
    return { summary: `总体画像「${String(p.overall).slice(0, 50)}」；引文 ${quoteCount} 条；降级=${JSON.stringify(p.degraded || {})}；本步 LLM +${counts.llm - c0.llm} / Embedding +${counts.embedding - c0.embedding}` };
  }));

  must(await step('我的口味：读取全局画像（来源书含本次分析的书；如有需要再触发 03 重新归纳）', async () => {
    const c0 = { ...counts };
    let g = expectOk(await apiJson('/api/v1/taste/global'), '读取全局画像').global;
    if (!g || g.sample || !Array.isArray(g.books) || !g.books.some((b) => b.bookId === state.bookId)) {
      const rb = await apiJson('/api/v1/taste/rebuild', { method: 'POST', body: {} });
      const d = expectOk(rb, '重新归纳全局口味');
      const task = await waitTask(d.taskId);
      if (task.status !== 'completed') throw new Error(`全局归纳任务 ${task.status}：${task.error?.code || ''} ${String(task.error?.message || '').slice(0, 200)}`);
      g = expectOk(await apiJson('/api/v1/taste/global'), '再次读取全局画像').global;
    }
    state.global = g;
    assert2(g && !g.sample && g.summary, '全局画像为空或仍是示例');
    assert2(Array.isArray(g.books) && g.books.some((b) => b.bookId === state.bookId), '全局画像来源书未包含本次分析的书籍');
    return { summary: `一句话「${String(g.summary).slice(0, 60)}」；来源书 ${g.books.length} 本；本步额外 LLM +${counts.llm - c0.llm}` };
  }));

  must(await step('新建作品（原创参照，2 章 × 700 字；使用全局+本书口味档案）', async () => {
    const r = await apiJson('/api/v1/projects', { method: 'POST', body: {
      title: '雾港来信·发布冒烟', inspiration: '雾港邮局的女职员在停摆旧钟下，等一封迟到三年的回信；这一次，她想亲手把信寄出去。',
      genre: '悬疑 / 情感', tags: ['港口', '旧物', '克制'], writingMode: 'original', pacing: 'collab',
      profileIds: ['global', state.bookId], profileWeights: { global: 1, [state.bookId]: 1 }, plannedChapters: 2, chapterLength: 700,
    } });
    const d = expectOk(r, '新建作品');
    state.pid = d.project.id;
    assert2(d.project.writingMode === 'original' && d.project.plannedChapters === 2 && d.project.chapterLength === 700, '作品字段保存异常');
    return { summary: `项目 ${state.pid}（原创参照 / 人机协作 / 2 章 × 700 字 / 口味档案 global+本书）` };
  }));

  must(await step('生成大纲（04，真实 DeepSeek，任务轮询）→ 确认', async () => {
    const c0 = counts.llm;
    const g = await apiJson(`/api/v1/projects/${state.pid}/outline/generate`, { method: 'POST', body: {} });
    const d = expectOk(g, '发起大纲生成');
    const task = await waitTask(d.taskId);
    if (task.status !== 'completed') throw new Error(`大纲任务 ${task.status}：${task.error?.code || ''} ${String(task.error?.message || '').slice(0, 200)}`);
    const o = expectOk(await apiJson(`/api/v1/projects/${state.pid}/outline`), '读取大纲').outline;
    state.outline = o;
    const chs = (o.volumes || []).flatMap((v) => v.chapters || []);
    assert2(chs.length >= 1, '大纲未生成章节');
    assert2(o.confirmedAt === null || o.confirmedAt === undefined, 'collab 模式生成后大纲应待确认');
    const conf = expectOk(await apiJson(`/api/v1/projects/${state.pid}/outline/confirm`, { method: 'POST', body: {} }), '确认大纲');
    assert2(conf.outline?.confirmedAt, '确认后应写入 confirmedAt');
    return { summary: `${chs.length} 章 / ${(o.characters || []).length} 人物 / ${(o.foreshadowing || []).length} 伏笔；本步 LLM +${counts.llm - c0}` };
  }));

  must(await step('写第 1 章（05 逐章正文，真实 DeepSeek，存入草稿并生成版本）', async () => {
    const c0 = counts.llm;
    const chs = state.outline.volumes.flatMap((v) => v.chapters || []);
    state.chapterId = chs[0].id;
    const r = await apiJson(`/api/v1/projects/${state.pid}/chapters/${state.chapterId}/generate`, { method: 'POST', body: {} });
    const d = expectOk(r, '生成第 1 章');
    state.chapterBefore = d.chapter;
    assert2(d.chapter.wordCount > 100 && d.chapter.content, `章节字数异常：${d.chapter.wordCount}`);
    assert2(d.chapter.status === 'draft' && d.version?.versionId, '应为草稿并生成版本');
    return { summary: `《${d.chapter.title}》${d.chapter.wordCount} 字（目标约 ${chs[0].targetWords} 字）；版本 ${d.version.versionId}；本步 LLM +${counts.llm - c0}` };
  }));

  must(await step('画图工坊：真实生成 1 次画面情节描述（DeepSeek，人物+补充想法）', async () => {
    const cards = expectOk(await apiJson(`/api/v1/projects/${state.pid}/characters`), '读取人物').characters;
    const char = (state.outline.characters || []).find((c) => c && c.id) || cards[0];
    assert2(char && char.id, '大纲/人物卡里没有可用人物');
    state.charId = char.id;
    const c0 = counts.llm;
    const r = await apiJson(`/api/v1/projects/${state.pid}/scene-description`, { method: 'POST', body: { characterId: char.id, hint: '站在雾港码头的旧钟下回望，手里捏着一封泛黄退信，傍晚起雾' } });
    const d = expectOk(r, '生成画面情节描述');
    state.scene = d.sceneDescription;
    assert2(typeof d.sceneDescription === 'string' && d.sceneDescription.length >= 40, `场景描述过短：${d.sceneDescription?.length}`);
    return { summary: `${char.name || '人物'} · ${d.sceneDescription.length} 字；${d.sceneDescription.slice(0, 56)}…；本步 LLM +${counts.llm - c0}` };
  }));

  must(await step('真实生图 1 张（画图工坊 images/generate，Z-Image-Turbo，竖图 1024x1536；asPortrait 作为人物形象图）', async () => {
    const c0 = counts.image; const cl = counts.llm;
    const r = await apiJson(`/api/v1/projects/${state.pid}/images/generate`, { method: 'POST', body: {
      characterId: state.charId, asPortrait: true, sceneDescription: state.scene, stylePreset: 'anime-guofeng',
      stylePrompt: '青蓝色调，薄雾，电影感柔光', aspect: 'portrait', caption: '雾港回望·发布冒烟',
    } });
    const d = expectOk(r, '画图工坊生成图片');
    const img = d.image;
    assert2(img && img.id && img.type === 'generated' && img.source === 'character', '生成图记录异常');
    assert2(img.width > 0 && img.height > 0 && img.bytes > 1000, `生成图数据异常：${img.width}x${img.height} ${img.bytes}B`);
    assert2(img.styleName === '国风二次元', '预设画风未记录');
    const buf = Buffer.from(await (await api(img.url)).arrayBuffer());
    assert2(buf.length === img.bytes, '图片落盘字节与记录不一致');
    const ext = img.file.split('.').pop();
    const outFile = `${IMAGE_PREFIX}.${ext}`;
    await fsp.writeFile(outFile, buf);
    state.image = { id: img.id, file: img.file, url: img.url, mime: img.mime, bytes: img.bytes, width: img.width, height: img.height, model: img.model, requestedModel: img.requestedModel, fallbackUsed: img.fallbackUsed, size: img.size, styleName: img.styleName, stylePrompt: img.stylePrompt, caption: img.caption, sceneDescription: img.sceneDescription, localFile: path.relative(ROOT, outFile).replace(/\\/g, '/'), promptLength: img.prompt.length };
    assert2(counts.llm === cl, '出图不应调用文本模型');
    state.imageMeta = { ...state.image, meta: d.meta, characterUpdated: Boolean(d.character), imageFetchDelta: counts.image - c0 };
    return { data: state.imageMeta, summary: `${img.model}${img.fallbackUsed ? '（备用）' : ''} · ${img.width}x${img.height} · ${(img.bytes / 1024).toFixed(1)}KB · ${img.mime} · size=${img.size}；本步 Image fetch +${counts.image - c0}（1 生成 + 可能 1 次 url 下载）；已复制 ${state.image.localFile}` };
  }));

  must(await step('把这张图插入第 1 章文末（图片标记 + 生成新版本；字数不变）', async () => {
    const before = state.chapterBefore;
    const r = await apiJson(`/api/v1/projects/${state.pid}/images/${state.image.id}/insert`, { method: 'POST', body: { chapterId: state.chapterId } });
    const d = expectOk(r, '插入章节');
    const expectedMarker = `![雾港回望·发布冒烟](img:${state.image.id}){width=medium}`;
    assert2(d.marker === expectedMarker && d.chapter.content.endsWith(expectedMarker), '章节文末未追加预期图片标记');
    assert2(d.chapter.wordCount === before.wordCount, `插入不应改变字数：${before.wordCount} -> ${d.chapter.wordCount}`);
    assert2(d.version && d.version.versionId, '插入应生成新版本');
    const after = expectOk(await apiJson(`/api/v1/projects/${state.pid}/chapters/${state.chapterId}`), '读取章节').chapter;
    assert2(after.content.endsWith(expectedMarker), '读取章节应保留图片标记');
    state.chapterAfter = after;
    return { summary: `正文末尾追加 ${expectedMarker.slice(0, 40)}…；字数保持 ${after.wordCount}；版本 ${d.version.versionId}（action=${d.version.action || 'save'}）` };
  }));

  must(await step('导出：单章 TXT / 全书 TXT / EPUB（结构校验，全部确定性代码不调用模型）', async () => {
    const c0 = { ...counts };
    const chs = state.outline.volumes.flatMap((v) => v.chapters || []);
    // 单章 TXT
    const one = await api(`/api/v1/projects/${state.pid}/chapters/${state.chapterId}/export?format=txt`);
    assert2(one.status === 200, `单章 TXT HTTP ${one.status}`);
    const oneText = await one.text();
    const cd1 = one.headers.get('content-disposition') || '';
    const fn1 = decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(cd1)?.[1] || '');
    assert2(oneText.includes(`第 1 章 ${state.chapterBefore.title}`) || oneText.includes(state.chapterBefore.title), '单章 TXT 缺少章节标题');
    assert2(oneText.includes('[插图：雾港回望·发布冒烟]'), '单章 TXT 缺插图占位符');
    assert2(/^第001章-.*\.txt$/.test(fn1), `单章 TXT 文件名异常：${fn1}`);
    assert2(one.headers.get('x-export-chapters') === '1', '单章导出应仅 1 章');
    // 全书 TXT
    const all = await api(`/api/v1/projects/${state.pid}/export?format=txt`);
    assert2(all.status === 200, `全书 TXT HTTP ${all.status}`);
    const allText = await all.text();
    assert2(allText.includes('雾港来信·发布冒烟'), '全书 TXT 缺少书名');
    assert2(allText.includes('[插图：雾港回望·发布冒烟]') && allText.includes(state.chapterBefore.title), '全书 TXT 缺少章节/插图占位');
    assert2(all.headers.get('x-export-chapters') === '1', `全书 TXT 章数异常：${all.headers.get('x-export-chapters')}`);
    // EPUB
    const ep = await api(`/api/v1/projects/${state.pid}/export?format=epub`);
    assert2(ep.status === 200 && ep.headers.get('content-type') === 'application/epub+zip', `EPUB HTTP ${ep.status} ${ep.headers.get('content-type')}`);
    const epubBuf = Buffer.from(await ep.arrayBuffer());
    const entries = readZipEntries(epubBuf);
    const names = entries.map((e) => e.name);
    assert2(entries[0].name === 'mimetype' && entries[0].method === 0 && entries[0].data.toString('ascii') === 'application/epub+zip', 'EPUB 首条 mimetype 必须未压缩且内容正确');
    for (const n of ['META-INF/container.xml', 'OEBPS/content.opf', 'OEBPS/nav.xhtml', 'OEBPS/toc.ncx', 'OEBPS/css/style.css']) assert2(names.includes(n), `EPUB 缺少 ${n}`);
    const chapFiles = names.filter((n) => /^OEBPS\/text\/chap-\d+\.xhtml$/.test(n));
    assert2(chapFiles.length === 1, `EPUB 章节数异常：${chapFiles.length}`);
    const chapXhtml = entries.find((e) => e.name === chapFiles[0]).data.toString('utf8');
    assert2(chapXhtml.includes('<figure') && chapXhtml.includes('<figcaption>雾港回望·发布冒烟</figcaption>') && chapXhtml.includes('../images/'), 'EPUB 章节 XHTML 缺少 figure/figcaption 或图片引用');
    const imgEntries = names.filter((n) => n.startsWith('OEBPS/images/'));
    assert2(imgEntries.length === 1, `EPUB 应打包 1 张插图，实际 ${imgEntries.length}`);
    assert2(imgEntries[0].endsWith(state.image.file), 'EPUB 打包的插图应与插入图一致');
    const imgBytes = entries.find((e) => e.name === imgEntries[0]).data.length;
    assert2(imgBytes === state.image.bytes, 'EPUB 图片字节数与图库记录不一致');
    await fsp.writeFile(EPUB_COPY, epubBuf);
    state.exports = {
      chapterTxt: { status: one.status, bytes: Buffer.byteLength(oneText, 'utf8'), filename: fn1, chapters: one.headers.get('x-export-chapters'), placeholder: '[插图：雾港回望·发布冒烟]' },
      bookTxt: { status: all.status, bytes: Buffer.byteLength(allText, 'utf8'), chapters: all.headers.get('x-export-chapters'), hasTitle: allText.includes('雾港来信·发布冒烟') },
      epub: { status: ep.status, bytes: epubBuf.length, sha256: sha256(epubBuf), entries: names.length, firstEntry: entries[0].name, firstMethod: entries[0].method, chapters: chapFiles.length, images: imgEntries.length, localCopy: path.relative(ROOT, EPUB_COPY).replace(/\\/g, '/'), savedTo: 'tests/.tmp/release-export.epub' },
    };
    assert2(counts.llm === c0.llm && counts.embedding === c0.embedding && counts.image === c0.image, '导出不应调用任何模型');
    return { data: state.exports, summary: `单章 TXT ${fn1}（${state.exports.chapterTxt.bytes}B，含占位）；全书 TXT（${state.exports.bookTxt.bytes}B，1 章含书名）；EPUB ${epubBuf.length}B / ${names.length} 条目 / mimetype 首条未压缩 / 1 章 XHTML 含 figure+figcaption / 1 张图；导出零模型调用` };
  }));

  must(await step('核对最终结果（作品统计 / 人物形象图 / 图片库 / 版本）', async () => {
    const detail = expectOk(await apiJson(`/api/v1/projects/${state.pid}`), '读取作品详情');
    assert2(detail.stats.writtenChapters === 1 && detail.stats.totalChapters === 2, `作品统计异常：${JSON.stringify(detail.stats)}`);
    assert2(detail.stats.wordCount === state.chapterAfter.wordCount, '作品字数应等于章节纯文本字数（不含插图）');
    const charDetail = expectOk(await apiJson(`/api/v1/projects/${state.pid}/characters/${state.charId}`), '读取人物详情');
    assert2(charDetail.character.image && charDetail.character.image.fileName === state.image.file, '人物当前形象图应指向本次生成图');
    assert2(charDetail.character.image.libraryId === state.image.id, '人物形象图应引用图片库记录');
    const lib = expectOk(await apiJson(`/api/v1/projects/${state.pid}/images`), '读取图片库');
    assert2(lib.items.length === 1 && lib.items[0].id === state.image.id && lib.items[0].source === 'character', '图片库记录异常');
    assert2(lib.items[0].sceneDescription === state.scene && lib.items[0].styleName === '国风二次元', '图片库应保存情节描述与画风');
    const vers = expectOk(await apiJson(`/api/v1/projects/${state.pid}/chapters/${state.chapterId}/versions`), '读取版本');
    assert2(vers.items.length >= 2, `章节版本应至少 2 个（生成 + 插入）：${vers.items.length}`);
    state.versions = vers.items.map((v) => ({ action: v.action, wordCount: v.wordCount, imageCount: v.imageCount ?? null }));
    state.verify = { stats: detail.stats, versions: state.versions, characterImage: charDetail.character.image.fileName, libraryCount: lib.items.length, librarySource: lib.items[0].source };
    return { data: state.verify, summary: `作品 1/2 章已写 ${detail.stats.wordCount} 字；图片库 1 张（source=character，国风二次元）；人物形象图=本次生成图；章节版本 ${vers.items.length} 个` };
  }));
}

let ok = false; let fatal = null;
try { await main(); ok = steps.length >= 10 && steps.every((s) => s.ok); }
catch (err) { fatal = String(err?.message || err).slice(0, 600); log(`冒烟中止：${fatal}`); ok = false; }
finally {
  try { if (app) await app.close(); } catch { /* ignore */ }
  try { if (dataDir) await fsp.rm(dataDir, { recursive: true, force: true }); } catch { /* ignore */ }
}
// 从步骤 info 中提取关键数据（step 返回 data? 本脚本主要把 state 写进 info.data）
const dataOf = (namePart) => steps.find((s) => s.name.includes(namePart))?.info?.data || null;
const result = {
  ranAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), ok,
  note: '仅脱敏摘要；不含密钥、完整提示词或完整生成文本。真实上游：官方 DeepSeek + 硅基流动 embedding + 1 张 Z-Image-Turbo。',
  counts, steps: steps.map((s) => ({ name: s.name, ok: s.ok, ms: s.ms, summary: s.info?.summary || null, error: s.error || null })),
  exports: dataOf('导出：'),
  image: dataOf('真实生图'),
  verify: dataOf('核对最终结果'),
  fatal,
};
await fsp.mkdir(path.join(ROOT, 'tests', 'smoke'), { recursive: true });
await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2), 'utf8');
const llm = counts.llm, emb = counts.embedding, img = counts.image;
log(`  上游 fetch 计数：LLM=${llm}（单书分析 map/reduce + 自动全局 03 + 大纲 + 第 1 章 + 画面情节描述），Embedding=${emb}，Image=${img}（1 张图 = 1 次生成 + 可能 1 次 url 下载）`);
log(`  结果：${ok ? '通过' : '未通过'}（${result.durationMs}ms）`);
log(`  结果文件：${path.relative(ROOT, RESULT_FILE)}`);
process.exit(ok ? 0 : 1);
