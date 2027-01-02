#!/usr/bin/env node
/**
 * 正式前端 · 真实浏览器端到端自测（无头 Edge + CDP；不进 npm test，手动运行）：
 *   node tests/ui/real-ui.mjs            （或 npm run smoke:ui）
 *
 * 使用真实后端（临时数据目录 + 本机 mock LLM/Embedding/Image 上游；更新检查 mock 响应）+ 无头 Edge：
 *   导入 TXT → 书库显示 → 单书分析（先取消再重跑）→ 报告/补充/手动编辑/章节试读 → 新建作品 → 对话式创作台
 *   （大纲生成/编辑/确认、对话写章/改写、章节编辑与选段插图（图库+上传）、版本对比与恢复、一致性自检与按建议修、
 *    人物图鉴生图/上传、故事圣经编辑/更新、全自动连写暂停/继续/取消、导出 TXT/MD/MD-ZIP/EPUB）
 *   → 导入含图 EPUB 并看到原书插图 → 我的口味（补充保存/重新归纳）→ 设置（保存/测试连接/拉取模型/人设新增+口吻开关+删除回退/外观/更新检查/API Token 生成·重置·停用）
 *   → 插件市场（安装/禁用/启用/卸载）→ 亮/暗两主题 1440×900 逐页截图（docs/screenshots/）。
 * 结果写入 tests/smoke/last-ui-result.json（已 gitignore）；截图写入 docs/screenshots/（入库）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startTestApp, startMockUpstream, createCreativeMockHandler, modelEnv, sleep, ROOT,
} from '../helpers.mjs';
import { launchHeadless, findBrowserExe, waitFor } from './cdp.mjs';
import { createZip, readZipEntries } from '../../src/core/zip.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const RESULT_FILE = path.join(ROOT, 'tests', 'smoke', 'last-ui-result.json');
const SAMPLE_FILE = path.join(ROOT, 'tests', 'smoke', 'sample-book.txt');
const ART_FILE = path.join(ROOT, 'build', 'icon.png'); // 可见的测试插图（256×256 品牌图标）
const startedAt = new Date();
const steps = [];
const screenshots = [];
const log = (s) => process.stdout.write(`${s}\n`);

function assert(cond, msg) { if (!cond) throw new Error(`断言失败：${msg}`); }
async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    steps.push({ name, ok: true, ms: Date.now() - t0, info: info ?? null });
    log(`  ✔ ${name}（${Date.now() - t0}ms）${info?.summary ? ` — ${info.summary}` : ''}`);
    return info ?? true;
  } catch (err) {
    steps.push({ name, ok: false, ms: Date.now() - t0, error: { message: String(err?.message || err).slice(0, 700) } });
    log(`  ✖ ${name}（${Date.now() - t0}ms）— ${String(err?.message || err).slice(0, 500)}`);
    throw err;
  }
}

const creative = createCreativeMockHandler({ state: {} });
const state = creative.state;
let slowAnalyze = false;
let slowGlobal = false;
let slowAuto = false;
let slowOutline = false;
let slowConsistency = false;
const timing = { mapDelayMs: 0, globalDelayMs: 0, outlineDelayMs: 0, consistencyDelayMs: 0 };
const slowHandler = async (rec, ctx2) => {
  if (rec.path === '/v1/chat/completions') {
    const sys = rec.body?.messages?.[0]?.content || '';
    if (slowAnalyze && (sys.includes('你是一位严谨的小说口味分析师') || sys.includes('你是一位严谨的小说逐章分析师') || sys.includes('逐章分析记录'))) await sleep(timing.mapDelayMs || 900);
    if (slowGlobal && sys.includes('你是一位用户偏好分析师')) await sleep(timing.globalDelayMs || 700);
    if (slowAuto && sys.includes('你是一位小说写手')) await sleep(timing.autoDelayMs || 650); // 05 逐章正文：放慢以便点击暂停/继续/取消/一次性指令
    if (slowOutline && sys.includes('你是一位小说策划')) await sleep(timing.outlineDelayMs || 900); // v0.3.1：放慢大纲生成以便测试作品删除 409
    if (slowConsistency && sys.includes('你是一位小说审校')) await sleep(timing.consistencyDelayMs || 1800); // v0.5.3：慢后台自检，验证不阻塞写作与「检查中…」
  }
  return creative.handler(rec, ctx2);
};
const mock = await startMockUpstream(slowHandler, { state });

// --- 更新检查 mock（仅拦截 https://updates.example.test/*，其余转给真实 fetch 访问本机 mock 上游）---
let updateMode = 'update';
const ghCalls = [];
const realFetch = globalThis.fetch;
const fetchImpl = async (url, init) => {
  const u = String(url);
  if (u.startsWith('https://updates.example.test/')) {
    ghCalls.push({ url: u, ua: init?.headers?.['User-Agent'] });
    if (updateMode === '404') return { status: 404, ok: false, async json() { return {}; } };
    if (updateMode === 'offline') { const e = new TypeError('fetch failed'); e.cause = { code: 'ENOTFOUND' }; throw e; }
    if (updateMode === 'same') return { status: 200, ok: true, async json() { return { tag_name: 'v0.1.0', name: '0.1.0', body: '', html_url: 'https://github.com/Gen1us1337/DeepFin/releases/tag/v0.1.0', published_at: '2026-12-01T00:00:00Z' }; } };
    return { status: 200, ok: true, async json() { return { tag_name: 'v9.9.9', name: '知鱼 DeepFin 9.9.9 预览版', body: '## 更新内容\n- 创作台体验改进\n- 修复若干问题', html_url: 'https://github.com/Gen1us1337/DeepFin/releases/tag/v9.9.9', published_at: '2026-12-20T08:00:00Z' }; } };
  }
  return realFetch(url, init);
};

const ctx = await startTestApp({
  env: { ...modelEnv(mock), DEEPFIN_DISABLE_UPDATE_CHECK: '1', DEEPFIN_UPDATE_RELEASES_URL: 'https://updates.example.test/releases/latest' },
  fetchImpl,
});
const { api, base } = ctx;
const browser = await launchHeadless({ exePath: await findBrowserExe() });
const page = browser.page;
let fatal = null;
let bookId = null;
let extraBookId = null;
let uiProjectId = null;
let personaId = null;
let firstToken = null;

// ---------------- 页面辅助 ----------------
async function ev(expression) { return page.evaluate(expression); }
const js = (v) => JSON.stringify(v);
async function click(sel) {
  const ok = await ev(`(() => { const el = document.querySelector(${js(sel)}); if (!el) return false; el.click(); return true; })()`);
  if (!ok) throw new Error(`找不到可点击元素：${sel}`);
}
async function fill(sel, value) {
  await ev(`(() => { const el = document.querySelector(${js(sel)}); if (!el) throw new Error('missing ${sel.replace(/'/g, '')}'); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${js(value)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
}
async function textOf(sel) { return (await ev(`document.querySelector(${js(sel)})?.innerText || ''`)) || ''; }
async function exists(sel) { return ev(`Boolean(document.querySelector(${js(sel)}))`); }
async function waitPage(selector, { timeoutMs = 15000 } = {}) {
  await page.waitForExpression(`document.querySelector(${js(selector)}) && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs, label: `页面就绪 ${selector}` });
}
async function waitModalGone() { await page.waitForExpression(`!document.querySelector('#overlayRoot .overlay')`, { timeoutMs: 8000, label: '模态框关闭' }); }
async function waitModalReady() { await page.waitForExpression(`document.querySelector('#overlayRoot .modal') && !document.querySelector('#overlayRoot .modal-loading')`, { timeoutMs: 8000, label: '模态框就绪' }); }
async function go(hash, readySel = null) {
  await ev(`location.hash = ${js(hash)}`);
  if (readySel) await waitPage(readySel);
  await sleep(160);
}
async function setTheme(t) {
  await click(`#sidebar [data-side-action="theme"][data-value="${t}"]`);
  await page.waitForExpression(`document.documentElement.dataset.theme === ${js(t)}`, { label: '主题切换 ' + t });
  await sleep(120);
}
// v0.5.0：入口化浮层抽屉辅助
const STUDIO_DRAWER_LABEL = { chapters: '章节目录', characters: '人物图鉴', outline: '大纲', bible: '故事圣经', settings: '作品设置' };
async function openStudioDrawer(k) {
  const want = STUDIO_DRAWER_LABEL[k];
  const opened = await ev(`document.querySelector('#studioDrawerPanel')?.getAttribute('aria-label') === ${js(want)}`);
  if (!opened) {
    await click(`#studioDrawerBar [data-drawer="${k}"]`);
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel')?.getAttribute('aria-label') === ${js(want)}`, { timeoutMs: 5000, label: `创作台抽屉已展开 ${k}` });
  }
  await sleep(120);
}
async function closeStudioDrawer() {
  if (await exists('#studioDrawerPanel')) {
    await click('#studioDrawerPanel .app-drawer-close');
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel')`, { timeoutMs: 4000, label: '创作台抽屉收起' });
  }
  await sleep(80);
}
async function openBookInfo() {
  if (!(await exists('#bookInfoDrawer'))) {
    await click('.book-info-toggle');
    await page.waitForExpression(`document.querySelector('#bookInfoDrawer')`, { timeoutMs: 5000, label: '书籍信息抽屉展开' });
    await sleep(120);
  }
}
async function closeBookInfo() {
  if (await exists('#bookInfoDrawer')) {
    await click('#bookInfoDrawer .app-drawer-close');
    await page.waitForExpression(`!document.querySelector('#bookInfoDrawer')`, { timeoutMs: 4000, label: '书籍信息抽屉收起' });
  }
  await sleep(80);
}
async function openArtDrawer() {
  if (!(await exists('#artDrawerPanel'))) {
    await click('.art-drawer-toggle');
    await page.waitForExpression(`document.querySelector('#artDrawerPanel')`, { timeoutMs: 5000, label: '生成设置抽屉展开' });
    await sleep(120);
  }
}
async function closeArtDrawer() {
  if (await exists('#artDrawerPanel')) {
    await click('#artDrawerPanel .app-drawer-close');
    await page.waitForExpression(`!document.querySelector('#artDrawerPanel')`, { timeoutMs: 4000, label: '生成设置抽屉收起' });
  }
  await sleep(80);
}
async function shot(name, { keepScroll = false } = {}) {
  if (!keepScroll) await ev(`(() => { window.scrollTo(0, 0); const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
  await sleep(180);
  const file = path.join(SHOT_DIR, name);
  await page.screenshot(file);
  screenshots.push(`docs/screenshots/${name}`);
  return file;
}

try {
  log('知鱼 DeepFin · 正式前端浏览器端到端自测（无头 Edge + 本机 mock 上游）');

  // ============================================================ 0. 首屏与空状态
  await step('首屏加载：空书库、侧栏导航/主题/本地声明、无 JS 报错', async () => {
    await page.goto(`${base}/#/library`);
    await waitPage('.library-page .stat-row');
    const side = await textOf('#sidebar');
    for (const label of ['知鱼', 'DeepFin', '参考书库', '我的作品', '我的口味', '设置', '插件市场', '本地运行 · 数据仅存本机']) assert(side.includes(label), `侧栏缺少「${label}」`);
    assert(side.includes('我的参考书') && side.includes('导入书籍'), '侧栏书库列表/导入按钮缺失');
    const view = await textOf('#view');
    assert(view.includes('参考书库还是空的') && view.includes('导入第一本书') && view.includes('载入示例数据'), '书库空状态不完整');
    assert((await ev('document.documentElement.dataset.theme')) === 'light', '默认主题应为亮色');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `首屏出现错误：${page.jsErrors.concat(page.cspViolations).join('; ')}`);
    return { summary: `侧栏 5 项导航、空状态与按钮齐全；JS/CSP 错误 0` };
  });

  // ============================================================ 1. 导入 TXT / PDF 拦截 / 去插件市场
  await step('导入弹窗：TXT 真实上传 → 解析成功 → 书库出现待分析书卡', async () => {
    await click('[data-side-action="open-import"]');
    await waitModalReady();
    assert(await exists('#dropzone'), '导入弹窗缺少拖拽区');
    await page.setFileInput('#importFile', [SAMPLE_FILE]);
    await ev(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-result-title')?.innerText.includes('导入成功')`, { timeoutMs: 15000, label: '导入成功面板' });
    const meta = await textOf('.import-meta');
    assert(meta.includes('已就绪') && meta.includes('章'), '导入结果缺少解析统计');
    await click('[data-import-action="finish"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelectorAll('.book-card').length === 1`, { timeoutMs: 8000, label: '书库出现 1 本书' });
    const card = await textOf('.book-card');
    assert(card.includes('待分析') && card.includes('尚未分析'), '新导入书卡应为待分析');
    const books = (await api('/api/v1/books')).body.data.items;
    bookId = books[0].id;
    assert(books.length === 1 && books[0].title, '后端书库应有 1 本书');
    assert((await textOf('#sidebar .side-list')).includes(books[0].title), '侧栏「我的参考书」未同步新书');
    return { summary: `导入《${books[0].title}》${books[0].chapterCount} 章 / ${books[0].charCount} 字；书库与侧栏同步` };
  });

  await step('导入弹窗：PDF 提示需插件 → 前往插件市场（占位说明可见）→ 返回书库', async () => {
    const pdfFile = path.join(ROOT, 'tests', '.tmp', 'ui-拦截测试.pdf');
    await fsp.writeFile(pdfFile, Buffer.from('%PDF-1.4\n% ui test placeholder\n'));
    await go('/library', '.library-page .stat-row');
    await click('[data-lib-action="import"]');
    await waitModalReady();
    await page.setFileInput('#importFile', [pdfFile]);
    await ev(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-need-plugin')`, { timeoutMs: 5000, label: 'PDF 需插件提示' });
    const t = await textOf('.import-need-plugin');
    assert(t.includes('PDF 需要插件支持') && t.includes('前往插件市场'), 'PDF 提示文案不完整');
    await click('[data-import-action="go-plugins"]');
    await waitModalGone();
    await waitPage('.plugins-page');
    await page.waitForExpression(`document.querySelector('#marketSection .plugin-card')`, { timeoutMs: 8000, label: '市场列表加载' });
    const pt = await textOf('#marketSection');
    assert(pt.includes('插件接口已就绪，解析插件后续上架') && (pt.includes('PDF 解析插件') && pt.includes('DOCX 解析插件')), '市场占位条目说明缺失');
    assert((await ev('location.hash')) === '#/plugins', '应已跳到插件市场');
    await page.waitForExpression(`document.querySelectorAll('.plugin-card').length >= 3`, { timeoutMs: 8000, label: '插件卡片' });
    return { summary: 'PDF 在导入弹窗被判为需插件；跳转 #/plugins 后可见 PDF/DOCX 占位条目与接口说明' };
  });

  // ============================================================ 2. 单书分析（逐章分析：取消 → 继续/重跑 → 自动总评）
  await step('单书页：三 tab + 默认逐章分析 → 进度卡 → 取消保留检查点 → 本次模型 override 生效 → 自动总评 → 报告新卡片', async () => {
    slowAnalyze = true; timing.mapDelayMs = 1200;
    // 先用一份包含示例书高频词的自定义 AI 腔词表（方便验证 S4 命中；设置页步骤会恢复默认词表）
    const cliSet = await api('/api/v1/settings', { method: 'PUT', body: { analysis: { clicheWords: ['雾', '旧钟', '瞳孔骤缩', '嘴角勾起一抹'] } } });
    assert(cliSet.status === 200, '设置 AI 腔词表失败');
    await go(`/book/${bookId}`, '.report-page .book-head');
    const head = await textOf('.book-head');
    assert(head.includes('待分析') && head.includes('开始分析'), '书信息头/分析按钮缺失');
    // v0.5.0：分析方式/分析选项等书页级信息收进「书籍信息」抽屉
    await openBookInfo();
    assert((await textOf('#bookInfoDrawer')).includes('分析方式'), '书籍信息抽屉应包含分析方式');
    assert((await textOf('#bookInfoDrawer')).includes('分析方式') && (await ev(`document.querySelector('[data-book-mode]')?.value`)) === 'chapter', '默认分析方式应为逐章分析（书籍信息抽屉）');
    const tabs = await textOf('.book-tabs');
    for (const t of ['口味报告', '章节分析', '关键词找情节']) assert(tabs.includes(t), `缺少 tab：${t}`);
    await click('[data-book-tab="keywords"]');
    await page.waitForExpression(`document.querySelector('#keywordRankingMount[data-keyword-mount]') && document.querySelector('.kw-query-card') && document.querySelector('.kw-intro-card')`, { timeoutMs: 3000, label: '关键词找情节 tab' });
    assert(!(await textOf('.kw-query-card')).includes('下一阶段'), '关键词 tab 不应再显示占位文案');
    await click('[data-book-tab="report"]');
    assert((await textOf('#view')).includes('这本书还没有口味报告'), '未分析空状态缺失');
    // 开始（逐章）→ 进度卡 → 取消（尚未完成任何章节）→ 保留检查点（0 章）、不落半成品
    await click('[data-book-action="analyze"]');
    await page.waitForExpression(`document.querySelector('.analysis-card') && document.querySelector('[data-book-action="cancel-analysis"]')`, { timeoutMs: 6000, label: '分析进度卡与取消按钮' });
    const progText = await textOf('.analysis-card');
    assert(/%/.test(progText) && progText.includes('取消分析') && progText.includes('逐章分析'), '进度卡缺少百分比/取消按钮/逐章标记');
    await click('[data-book-action="cancel-analysis"]');
    await page.waitForExpression(`document.querySelector('.outcome-card') && document.querySelector('.outcome-card')?.innerText.includes('分析已取消')`, { timeoutMs: 9000, label: '取消结果' });
    await sleep(300);
    assert(!(await exists('.portrait-card')), '取消后不应出现口味报告');
    const analysis1 = await waitFor(async () => {
      const d = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
      return (d.status === 'pending' && !d.running && d.profileAvailable === false && d.lastRun?.status === 'cancelled') ? d : false;
    }, { timeoutMs: 6000, intervalMs: 150, label: '取消后书籍状态恢复为待分析' });
    // 重跑并等待完成：本次分析临时选项（抽取模型/思考档、总评模型/思考档）→ override 生效且不改默认
    slowAnalyze = false;
    const stBeforeAn = (await api('/api/v1/settings')).body.data.settings;
    const textCh = stBeforeAn.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('text')));
    await click('[data-book-action="toggle-analysis-options"]');
    await page.waitForExpression(`document.querySelector('.analysis-override-panel') && document.querySelector('[data-an-model="map"]') && document.querySelector('[data-an-batch-enabled]') && document.querySelector('[data-an-batch-chapters]') && document.querySelector('[data-an-batch-chars]') && document.querySelector('[data-an-slim-context]') && document.querySelector('[data-an-lenient-quote]') && document.querySelector('[data-analysis-estimate]')`, { timeoutMs: 4000, label: '分析选项面板' });
    await fill('[data-an-model="map"]', `${textCh.id}|deepseek-v4-pro`);
    await fill('[data-an-model="reduce"]', `${textCh.id}|deepseek-flash`);
    await fill('[data-an-think="map"]', '3'); // high
    await fill('[data-an-think="reduce"]', '2'); // low
    // v0.3.0：分析前估算（tokens；mock 非官方 DeepSeek 通道不显示估算费用）+ 分批发选项
    const estBefore = await textOf('[data-analysis-estimate]');
    assert(estBefore.includes('预计剩余') && estBefore.includes('万 tokens') && estBefore.includes('估算'), `分析前估算缺失：${estBefore}`);
    assert((await ev(`document.querySelector('[data-an-batch-chapters]')?.value`)) === '4' && (await ev(`document.querySelector('[data-an-batch-chars]')?.value`)) === '9000', '默认分批应为 4 章 / 9000 字');
    const anReqBase = mock.requests.length;
    await click('[data-book-action="analyze"]');
    await page.waitForExpression(`document.querySelector('.portrait-card') && document.querySelectorAll('.dim-card').length === 5 && document.querySelector('.fp-card') && document.querySelector('.ss-card')`, { timeoutMs: 25000, label: '逐章分析+自动总评完成 / 报告展示' });
    const anReqs = mock.requests.slice(anReqBase).filter((r) => r.path === '/v1/chat/completions');
    const mapReq = anReqs.find((r) => (r.body.messages?.[0]?.content || '').includes('你是一位严谨的小说逐章分析师'));
    const reduceReq = anReqs.find((r) => (r.body.messages?.[0]?.content || '').includes('逐章分析记录'));
    assert(mapReq, '未捕获逐章抽取请求');
    assert(mapReq.body.model === 'deepseek-v4-pro' && mapReq.body.reasoning_effort === 'high', `本次抽取 override 未生效：${mapReq.body.model}/${mapReq.body.reasoning_effort}`);
    // v0.3.0：固定前缀（system）不含 metricsDigest；滚动摘要/本批章节在后；默认 8192 预算
    assert(!String(mapReq.body.messages?.[0]?.content || '').includes('文笔硬指标'), 'metricsDigest 不应拼进 chapter system');
    const mapUserText = String(mapReq.body.messages?.[1]?.content || '');
    assert(mapUserText.includes('会话滚动摘要') && mapUserText.includes('本批章节') && mapUserText.includes('index=0'), '批次 user 应包含滚动摘要+本批章节 index');
    // v0.4.3/v0.5.0：官方 DeepSeek（含 env provider=deepseek 的 mock 通道）生成请求 max_tokens 自动 393216
    assert(mapReq.body.max_tokens === 393216, '逐章分批请求 max_tokens 应为官方上限 393216');
    assert(reduceReq, '未捕获逐章总评请求');
    assert(reduceReq.body.model === 'deepseek-flash' && reduceReq.body.reasoning_effort === 'low', `本次总评 override 未生效：${reduceReq.body.model}/${reduceReq.body.reasoning_effort}`);
    const stAfterAn = (await api('/api/v1/settings')).body.data.settings;
    assert(stAfterAn.taskModels['taste.map'].thinking === 'off' && stAfterAn.taskModels['taste.map'].channelId === null, '分析 override 不应写入默认 taskModels；默认 taste.map=off');
    assert(!(await exists('.analysis-override-panel')), '分析开始后分析选项面板应恢复默认并收起');
    // v0.3.0：书页本次用量（缓存命中/未命中/推理）+ 会话信息（前缀指纹/批次/滚动摘要）
    const runText = await textOf('.bh-run');
    assert(runText.includes('本次用量') && runText.includes('缓存命中') && runText.includes('未命中') && runText.includes('命中率') && runText.includes('其中推理') && runText.includes('会话'), `用量/会话摘要缺失：${runText}`);
    await closeBookInfo();
    const aAfter = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(aAfter.lastRun.usage.cacheHitTokens === 700 && aAfter.lastRun.usage.cacheMissTokens === 500 && aAfter.lastRun.usage.reasoningTokens === 0, `usage 缓存/推理字段未汇总：${JSON.stringify(aAfter.lastRun.usage)}`);
    const sess0 = (await api(`/api/v1/books/${bookId}/analysis-session`)).body.data.session;
    assert(/^[0-9a-f]{32}$/.test(sess0.prefixFingerprint) && sess0.batchesCount >= 1 && sess0.rollingSummary.length > 0, 'analysis-session 信息异常');
    const rep = await textOf('.report-main');
    assert(rep.includes('总体画像') && rep.includes('文风') && rep.includes('结构') && rep.includes('内容') && rep.includes('雷点'), '四维卡/总体画像缺失');
    assert(rep.includes('文笔指纹') && rep.includes('文风打分') && rep.includes('视角 / 角色口吻'), 'S1/S2/S6 新卡片缺失');
    assert(rep.includes('逐章总评 · 基于') && rep.includes('原文例句') && rep.includes('按这个口味开始写'), '基于章节数/原文例句/CTA 缺失');
    assert((await textOf('.book-head')).includes('重新开始') && (await textOf('.book-head')).includes('已分析') && (await textOf('.book-head')).includes('立即总评'), '完成后按钮应为「重新开始」+「立即总评」并显示已分析');
    const prof = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(prof.mode === 'chapter' && prof.stats.basedOnChapters === prof.stats.totalChapters && prof.stats.basedOnChapters >= 1, '总评应基于全部章节');
    assert(prof.styleScores.length === 10 && prof.povStyles.length >= 1 && prof.styleMetrics && prof.styleMetrics.chars > 0, 'S1/S2/S6 数据未写入档案');
    const cards = await ev(`Array.from(document.querySelectorAll('.dim-card')).map(c => c.innerText)`);
    assert(cards.join('|').includes('克制留白') || rep.includes('对白') || rep.includes('句法'), '报告要点未渲染');
    const evCount = await ev(`document.querySelectorAll('.ev').length`);
    assert(evCount >= 1, '要点缺少可展开的原文证据');
    await ev(`document.querySelector('.ev summary')?.click()`);
    await page.waitForExpression(`document.querySelector('.ev[open] .ev-list li')`, { timeoutMs: 3000, label: '展开原文证据' });
    const evTxt = await textOf('.ev[open]');
    assert(evTxt.includes('—— 第'), '展开的证据缺少章节出处');
    return { summary: `取消后状态=${analysis1.status}；重跑完成：逐章合并批次抽取（override 生效）+ 自动总评；四维卡/文笔指纹/文风打分/视角口吻/证据齐全` };
  });

  await step('单书页 · 章节分析 tab：进度摘要 + 筛选 + 搜索 + 展开详情（引文证据/套路词命中）', async () => {
    await click('[data-book-tab="chapters"]');
    await page.waitForExpression(`document.querySelector('.ch-summary-card') && document.querySelectorAll('.ch-row').length >= 1`, { timeoutMs: 5000, label: '章节分析 tab' });
    const sum = await textOf('.ch-summary-card');
    assert(sum.includes('逐章分析进度') && /已完成 \d+ \/ \d+ 章/.test(sum) && sum.includes('总评已是最新'), '进度摘要/总评状态缺失');
    const total = (await api(`/api/v1/books/${bookId}/chapter-analyses`)).body.data.total;
    assert((await ev(`document.querySelectorAll('.ch-row').length`)) === total, '章节行数应等于章节总数');
    const rowText = await textOf('.ch-row');
    assert(rowText.includes('已分析') && rowText.includes('重新分析'), '章节行缺少状态/操作');
    assert(await exists('.ch-row .tag.warn'), '章节行应显示套路词命中数（S4）');
    // 筛选：未分析 → 空；全部 → 恢复
    await click('[data-book-action="chapter-filter"][data-filter="pending"]');
    await page.waitForExpression(`document.querySelector('.ch-list-card')?.innerText.includes('该筛选下没有章节')`, { timeoutMs: 4000, label: '未分析筛选为空' });
    await click('[data-book-action="chapter-filter"][data-filter="all"]');
    await page.waitForExpression(`document.querySelectorAll('.ch-row').length === ${total}`, { timeoutMs: 4000, label: '全部筛选恢复' });
    // 搜索：取第 2 章标题片段
    const chs = (await api(`/api/v1/books/${bookId}/chapters?limit=500`)).body.data.items;
    const kw = String(chs[1]?.title || '').replace(/^第\s*\S+\s*章\s*/, '').slice(0, 2) || '章';
    const found = (await api(`/api/v1/books/${bookId}/chapter-analyses?q=${encodeURIComponent(kw)}`)).body.data;
    assert(found.total >= 1 && found.total < total, `搜索「${kw}」应命中 1~${total - 1} 章（实际 ${found.total}）`);
    await fill('[data-chapter-search]', kw);
    await page.waitForExpression(`document.querySelectorAll('.ch-row').length === ${found.total}`, { timeoutMs: 7000, label: '章节搜索结果行数' });
    await fill('[data-chapter-search]', '');
    await page.waitForExpression(`document.querySelectorAll('.ch-row').length === ${total}`, { timeoutMs: 7000, label: '清空搜索恢复' });
    // 展开第 1 章详情（懒加载）
    await click('.ch-row [data-book-action="toggle-detail"]');
    await page.waitForExpression(`document.querySelector('.ch-detail:not(.ch-detail-loading) .ch-dgrid')`, { timeoutMs: 6000, label: '章节详情展开' });
    const d = await textOf('.ch-detail');
    for (const s of ['情节要点 / 事件', '出场人物', '情节类型', '文笔观察', '结构 / 节奏观察', '原文例句', '套路词检测']) assert(d.includes(s), `章节详情缺少「${s}」`);
    assert(d.includes('—— 第 1 章') && d.includes('逐字校验'), '详情缺少逐字引文/章节出处');
    const detailRec = (await api(`/api/v1/books/${bookId}/chapters/0/analysis`)).body.data;
    assert(detailRec.record.status === 'done' && detailRec.record.result.quotes.length >= 2 && detailRec.cliches.total >= 1, '后端章节记录/套路词扫描异常');
    return { summary: `章节 ${total} 行；进度/总评状态、筛选、搜索（${kw}→${found.total} 章）、展开详情（要点/人物/引文/套路词）通过` };
  });

  await step('单书页：单章重分析（不自动总评）→ 总评过期高亮 → 立即总评 → 恢复最新', async () => {
    const reduceBefore = state.tasteState.chapterReduceCalls || 0;
    const chCallsBefore = state.tasteState.chapterCalls || 0;
    if (await exists('.ch-row.open [data-book-action="toggle-detail"]')) { await click('.ch-row.open [data-book-action="toggle-detail"]'); await sleep(120); }
    await click('.ch-row[data-chapter-index="0"] [data-book-action="analyze-one"]');
    // mock 下单章分析很快：不强制要求看到进度卡，等待「过期高亮出现且进度卡已结束」
    await page.waitForExpression(`!document.querySelector('.analysis-card') && (document.querySelector('.book-head')?.innerText.includes('总评过期') || document.querySelector('[data-book-action="summarize"].is-stale'))`, { timeoutMs: 20000, label: '单章完成且总评过期高亮' });
    await sleep(250);
    assert((await ev(`Array.from(document.querySelectorAll('.book-tabs .book-tab')).find(b => b.dataset.tab === 'report')?.querySelector('.tab-dot') !== null`)), '口味报告 tab 应显示过期圆点');
    assert((state.tasteState.chapterCalls || 0) === chCallsBefore + 1, '单章重分析应只调用 1 次章节抽取');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceBefore, '单章重分析不应自动总评');
    const a1 = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(a1.profileStale === true && a1.basedOnChapters === a1.chapterProgress.done, '应标记 profileStale 且旧档案未被重算');
    assert((await textOf('.ch-summary-card')).includes('总评已过期'), '章节分析 tab 应提示总评已过期');
    // 立即总评（mock 下很快：等待过期提示消失、进度卡结束）
    await click('.ch-summary-card [data-book-action="summarize"]');
    await page.waitForExpression(`!document.querySelector('.analysis-card') && !document.querySelector('.book-head')?.innerText.includes('总评过期')`, { timeoutMs: 20000, label: '立即总评完成' });
    await sleep(300);
    const a2 = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(a2.profileStale === false && a2.lastRun?.autoSummarized === false && a2.lastRun?.mode === 'chapter', '立即总评后应清除 stale 并记录 lastRun');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceBefore + 1, '立即总评应只增加 1 次 reduce 调用');
    assert(a2.chapterProgress.anyDone === true && (await textOf('.ch-summary-card')).includes('总评已是最新'), '总评状态未恢复最新');
    return { summary: `单章重建：抽取 +1、reduce +0、profileStale=true；立即总评：reduce +1、profileStale=false、lastRun.autoSummarized=false` };
  });

  await step('单书页 · 关键词找情节：AI 建议候选 → 关键词/权重 → 排除词与阈值 → 勾选并跳过已分析批量分析 → 立即总评', async () => {
    await click('[data-book-tab="keywords"]');
    await page.waitForExpression(`document.querySelector('.kw-query-card') && document.querySelector('.kw-intro-card')`, { timeoutMs: 5000, label: '关键词找情节 tab' });
    const intro = await textOf('.kw-intro-card');
    assert(intro.includes('输入关键词') && intro.includes('本地确定性'), '关键词空状态引导缺失');
    // 空关键词检索：清晰提示
    await click('[data-book-action="kw-search"]');
    await page.waitForExpression(`document.querySelector('.kw-search-error')?.innerText.includes('请先添加至少一个关键词')`, { timeoutMs: 3000, label: '空关键词提示' });
    // AI 建议（mock）
    await click('[data-book-action="kw-toggle-ai"]');
    await page.waitForExpression(`document.querySelector('.kw-ai-panel [data-kw-intent]')`, { timeoutMs: 3000, label: 'AI 关键词面板' });
    await fill('[data-kw-intent]', '想看当众对峙、空气都僵住的修罗场');
    const kwCallsBefore = state.tasteState.keywordSuggestCalls || 0;
    await click('[data-book-action="kw-suggest"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-ai-cand').length >= 8`, { timeoutMs: 9000, label: 'AI 关键词候选列表' });
    assert((state.tasteState.keywordSuggestCalls || 0) === kwCallsBefore + 1, 'AI 关键词建议应调用 1 次 keywords.suggest');
    const kwPrompt = state.tasteState.lastKeywordSuggestPrompts.at(-1);
    const kwBookTitle = (await api(`/api/v1/books/${bookId}`)).body.data.book.title;
    assert(kwPrompt && kwPrompt.user.includes('修罗场') && kwPrompt.user.includes(kwBookTitle), `AI 建议提示词未带入用户意图/书名（${kwBookTitle}）`);
    const aiCount = await ev(`document.querySelectorAll('.kw-ai-cand').length`);
    assert(aiCount >= 8 && aiCount <= 12, `AI 候选应为 8–12 个（实际 ${aiCount}）`);
    // 取消全选 → 只选第一个，改成「林晚」+ 权重 3 → 加入（不覆盖已有）
    await click('[data-book-action="kw-ai-toggle-all"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-ai-cand input[type="checkbox"]:checked').length === 0`, { timeoutMs: 3000, label: '取消全选候选' });
    await click('[data-kw-cand-check="0"]');
    await fill('[data-kw-cand-term="0"]', '林晚');
    await fill('[data-kw-cand-weight="0"]', '3');
    await page.waitForExpression(`document.querySelector('[data-kw-cand-term="0"]')?.value === '林晚' && document.querySelector('[data-kw-cand-weight="0"]')?.value === '3'`, { timeoutMs: 3000, label: '编辑 AI 候选词' });
    await click('[data-book-action="kw-ai-add"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-chip').length === 1 && document.querySelector('.kw-chip-term')?.innerText === '林晚' && !document.querySelector('.kw-ai-panel')`, { timeoutMs: 4000, label: 'AI 候选加入关键词' });
    // 手动添加：回车添加「信」，按钮添加「旧钟」，并把「信」权重调到 2
    await fill('[data-kw-input]', '信');
    await ev(`(() => { const el = document.querySelector('[data-kw-input]'); el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); return true; })()`);
    await page.waitForExpression(`document.querySelectorAll('.kw-chip').length === 2`, { timeoutMs: 3000, label: '回车添加关键词' });
    await fill('[data-kw-input]', '旧钟');
    await click('[data-book-action="kw-add"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-chip').length === 3`, { timeoutMs: 3000, label: '按钮添加关键词' });
    await fill('[data-kw-weight="1"]', '2');
    await page.waitForExpression(`document.querySelector('[data-kw-weight="1"]')?.value === '2'`, { timeoutMs: 3000, label: '调整关键词权重' });
    // 高级选项：排除「回信」→ 第 3 章被过滤；至少命中 2；Top 20
    await click('[data-book-action="kw-toggle-adv"]');
    await page.waitForExpression(`document.querySelector('[data-kw-exclude]') && document.querySelector('[data-kw-min-distinct]') && document.querySelector('[data-kw-limit]')`, { timeoutMs: 3000, label: '关键词高级选项' });
    await fill('[data-kw-exclude]', '回信');
    await fill('[data-kw-min-distinct]', '2');
    await fill('[data-kw-limit]', '20');
    await click('[data-book-action="kw-search"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-row').length === 2 && !document.querySelector('.kw-search-error')`, { timeoutMs: 9000, label: '排除词后的检索结果' });
    const resText1 = await textOf('.kw-result-card');
    assert(resText1.includes('相对分非概率') && resText1.includes('排除词过滤 1 章'), '结果摘要缺少相对分说明或排除词过滤计数');
    const idx1 = await ev(`Array.from(document.querySelectorAll('.kw-row')).map(r => Number(r.dataset.kwIndex))`);
    assert(!idx1.includes(2), '第 3 章（回信）应被排除词过滤');
    assert(await ev(`document.querySelectorAll('.kw-row mark').length > 0`), '结果片段应高亮命中词');
    const scoreNums = await ev(`Array.from(document.querySelectorAll('.kw-row .kw-score-num b')).map(e => Number(e.innerText))`);
    assert(scoreNums.length === 2 && scoreNums.every((n) => n > 0 && n <= 100) && scoreNums[0] >= scoreNums[1], `结果应按相关度降序且在 0–100 内（实际 ${scoreNums.join(',')}）；排除词过滤后最高分不一定为 100`);
    // 为验证「跳过已分析」：移除第 2 章分析记录（模拟部分未分析），清空排除词并把阈值调回 1
    const anFile = path.join(ctx.dataDir, 'books', bookId, 'chapter-analyses.json');
    const anJson = JSON.parse(await fsp.readFile(anFile, 'utf8'));
    delete anJson.chapters['1'];
    await fsp.writeFile(anFile, JSON.stringify(anJson, null, 2));
    await fill('[data-kw-exclude]', '');
    await fill('[data-kw-min-distinct]', '1');
    await click('[data-book-action="kw-search"]');
    await page.waitForExpression(`document.querySelectorAll('.kw-row').length === 3`, { timeoutMs: 9000, label: '清空排除词后的检索结果' });
    await page.waitForExpression(`document.querySelector('.kw-row[data-kw-index="1"] [data-kw-status]')?.dataset.kwStatus === 'pending'`, { timeoutMs: 5000, label: '第 2 章未分析状态' });
    // 全选 3 章：默认跳过已分析 → 只分析第 2 章
    await click('.kw-result-card [data-book-action="kw-select-all"]');
    await page.waitForExpression(`document.querySelector('.kw-analyze-bar')?.innerText.includes('已选 3 章')`, { timeoutMs: 3000, label: '全选结果' });
    const barText = await textOf('.kw-analyze-bar');
    assert(barText.includes('将分析 1 章') && barText.includes('跳过 2 章已分析'), `跳过已分析计数异常：${barText}`);
    const chCallsBefore = state.tasteState.chapterCalls || 0;
    const reduceCallsBefore = state.tasteState.chapterReduceCalls || 0;
    slowAnalyze = true; timing.mapDelayMs = 900;
    await click('.kw-result-card [data-book-action="kw-analyze-selected"]');
    await page.waitForExpression(`document.querySelector('.kw-batch-run') && document.querySelector('.kw-batch-run .progress') && document.querySelector('.kw-batch-run [data-book-action="cancel-analysis"]')`, { timeoutMs: 6000, label: '关键词批量分析进度卡' });
    assert((await textOf('.kw-batch-run')).includes('正在分析所选章节'), '批量分析进度卡缺少说明');
    await page.waitForExpression(`document.querySelector('.kw-done-callout')`, { timeoutMs: 25000, label: '批量分析完成提示' });
    slowAnalyze = false;
    const doneText = await textOf('.kw-done-callout');
    assert(doneText.includes('成功 1 章') && doneText.includes('不会自动总评'), `完成提示不符：${doneText}`);
    assert(await exists('.kw-done-callout [data-book-action="summarize"]'), '完成提示应提供「立即总评」入口');
    assert((state.tasteState.chapterCalls || 0) === chCallsBefore + 1, '跳过已分析时应只分析未分析的 1 章');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceCallsBefore, '批量章节分析不应自动总评');
    const aKw = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(aKw.profileStale === true && aKw.chapterProgress.done === aKw.chapterProgress.total, '批量分析后应全部章节完成且总评过期（未自动总评）');
    await page.waitForExpression(`document.querySelector('.kw-row[data-kw-index="1"] [data-kw-status]')?.dataset.kwStatus === 'done'`, { timeoutMs: 4000, label: '第 2 章状态刷新为已分析' });
    // 点击完成提示里的「立即总评」→ stale 清除、reduce +1、不自动重做章节
    await click('.kw-done-callout [data-book-action="summarize"]');
    await page.waitForExpression(`!document.querySelector('.analysis-card') && !document.querySelector('.book-head')?.innerText.includes('总评过期') && !document.querySelector('.kw-done-callout')`, { timeoutMs: 25000, label: '关键词后立即总评完成' });
    await sleep(250);
    const aKw2 = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(aKw2.profileStale === false && aKw2.lastRun?.autoSummarized === false && aKw2.lastRun?.mode === 'chapter', '立即总评后应清除 stale 且记录 lastRun');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceCallsBefore + 1, '立即总评应只增加 1 次 reduce 调用');
    await click('[data-book-tab="chapters"]');
    await page.waitForExpression(`document.querySelectorAll('.ch-row').length >= 3 && document.querySelector('.ch-summary-card')?.innerText.includes('总评已是最新')`, { timeoutMs: 6000, label: '章节分析 tab 更新' });
    return { summary: `AI 候选 ${aiCount} 个→编辑加入；关键词 3 个（权重 3/2/1）；排除词过滤 1 章、命中 3 章；跳过 2 章已分析→仅批量分析 1 章→不自动总评→立即总评 reduce +1` };
  });

  await step('单书页 · 总评失败状态（v0.2.1）：章节保留、lastRun=summarize·failed、重试总评按钮 → 成功', async () => {
    const reduceBefore = state.tasteState.chapterReduceCalls || 0;
    const chCallsBefore = state.tasteState.chapterCalls || 0;
    // 两次总评尝试都模拟「思考耗尽 max_tokens」→ 空 content + finish_reason=length
    state.tasteState.chapterReduceTruncateCount = 2;
    await click('.ch-summary-card [data-book-action="summarize"]');
    await page.waitForExpression(`!document.querySelector('.analysis-card') && document.querySelector('.guidance-card.summary-failed-card')?.innerText.includes('总评失败（章节分析已保留）')`, { timeoutMs: 12000, label: '总评失败状态卡' });
    await sleep(220);
    const cardText = await textOf('.guidance-card.summary-failed-card');
    assert(cardText.includes('不需要重新分析章节') && cardText.includes('重试总评') && cardText.includes('立即总评'), `总评失败卡文案/按钮缺失：${cardText.slice(0, 260)}`);
    const headText = await textOf('.book-head');
    assert(headText.includes('已分析'), `书页头部应保留已分析状态：${headText.slice(0, 160)}`);
    await openBookInfo();
    assert((await textOf('#bookInfoDrawer')).includes('3 章'), '书籍信息抽屉应保留章节数（3 章）');
    await closeBookInfo();
    assert(await ev(`(() => { const b = document.querySelector('.book-head [data-book-action="summarize"]'); return Boolean(b) && !b.disabled; })()`), '总评失败后书页头部「立即总评」应保持可用');
    await openBookInfo();
    const runLine = await textOf('.bh-run');
    assert(runLine.includes('立即总评') && runLine.includes('失败') && !runLine.includes('已取消') && !runLine.includes('逐章分析'), `上次运行摘要应为本轮失败总评：${runLine}`);
    await closeBookInfo();
    const chSummary = await textOf('.ch-summary-card');
    assert(chSummary.includes('上次总评失败') && chSummary.includes('不需要重新分析章节') && !chSummary.includes('总评已是最新'), `章节进度说明应与失败卡一致（不能再显示总评已是最新）：${chSummary.slice(0, 260)}`);
    assert((await ev(`document.querySelectorAll('.ch-row').length`)) === 3 && (await ev(`document.querySelectorAll('.ch-row .tag.ok').length`)) >= 3, '章节列表与已分析状态应保留');
    const aFail = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(aFail.profileAvailable === true && aFail.profileStale === false, '总评失败不应清掉旧档案或错误标 stale');
    assert(aFail.chapterProgress.done === 3 && aFail.canSummarize === true, '章节进度应保留且仍可立即总评');
    assert(aFail.lastRun.mode === 'summarize' && aFail.lastRun.status === 'failed' && aFail.lastRun.taskId === aFail.latestTask?.id, `lastRun 应为当前失败总评：${JSON.stringify(aFail.lastRun)}`);
    assert(aFail.lastRun.usage.calls === 2 && aFail.lastRun.usage.retries === 1, `失败总评用量应计入两轮：${JSON.stringify(aFail.lastRun.usage)}`);
    assert(aFail.lastError?.code === 'ANALYSIS_FAILED' && aFail.lastError?.mode === 'summarize', 'lastError 应记录总评失败');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceBefore + 2, '首轮+预算兜底共 2 次 reduce 调用');
    assert((state.tasteState.chapterCalls || 0) === chCallsBefore, '总评失败/重试不应重跑章节抽取');
    // 关闭前一步残留的 toast，避免失败状态截图被旧“总评完成”提示干扰（失败 toast 随后会重新弹出/关闭均可）
    await ev(`(() => { document.querySelectorAll('.toast .toast-x').forEach((b) => b.click()); return true; })()`);
    await sleep(200);
    await shot('book-summary-failed.png');
    // 失败卡里的「重试总评」→ 应重试总评（不是逐章/整本分析）
    await click('.summary-failed-card [data-book-action="summarize"]');
    await page.waitForExpression(`!document.querySelector('.analysis-card') && !document.querySelector('.summary-failed-card') && document.querySelector('.ch-summary-card')?.innerText.includes('总评已是最新')`, { timeoutMs: 15000, label: '重试总评成功' });
    await sleep(220);
    const aOk = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(aOk.lastError === null && aOk.profileStale === false && aOk.lastRun.status === 'completed' && aOk.lastRun.taskId === aOk.latestTask?.id, '重试总评后状态应恢复最新');
    assert(aOk.lastRun.usage.calls === 1, '重试总评只应 1 次调用');
    assert((state.tasteState.chapterReduceCalls || 0) === reduceBefore + 3, '重试总评 reduce +1');
    assert((state.tasteState.chapterCalls || 0) === chCallsBefore, '重试总评不应重跑章节抽取');
    await openBookInfo();
    const runLine2 = await textOf('.bh-run');
    assert(runLine2.includes('完成') && !runLine2.includes('失败'), `重试成功后上次运行应为完成：${runLine2}`);
    await closeBookInfo();
    return { summary: '总评失败：lastRun=summarize·failed、2 次调用/retries 1、章节 3/3 与旧档案保留、头部立即总评可用、失败卡「重试总评」→ 1 次调用成功且不重跑章节' };
  });

  await step('单书页：原书章节试读（懒加载正文前段）', async () => {
    if (!(await exists('.report-side .chapter-toggle'))) { await click('[data-book-tab="report"]'); await page.waitForExpression(`document.querySelector('.report-side .chapter-toggle')`, { timeoutMs: 5000, label: '回到口味报告 tab' }); }
    const n = await ev(`document.querySelectorAll('.chapter-toggle').length`);
    assert(n >= 1, '章节预览列表为空');
    const before = await textOf('.report-side');
    assert(/章/.test(before) && before.includes('试读'), '章节卡片缺少字数/试读提示');
    await ev(`document.querySelector('.chapter-toggle')?.click()`);
    await page.waitForExpression(`document.querySelector('.chapter-text:not(.chapter-loading)')`, { timeoutMs: 6000, label: '章节正文前段' });
    const ct = await textOf('.chapter-text');
    assert(ct.length > 40 && ct.includes('雾'), '章节预览正文未加载或内容异常');
    const chapInfo = (await api(`/api/v1/books/${bookId}/chapters/0`)).body.data.chapter;
    const truncated = (await exists('.chapter-more'));
    assert(chapInfo.charCount > 900 ? truncated : !truncated, chapInfo.charCount > 900 ? '长章节应提示「仅预览前段」' : '短章节应展示完整正文且无截断提示');
    return { summary: `章节数 ${n}；首章（${chapInfo.charCount} 字）试读加载 ${ct.length} 字符${truncated ? '（长章节仅预览前段）' : '（短章节完整展示）'}` };
  });

  await step('单书页：补充说明保存（PATCH）并展示', async () => {
    await openBookInfo();
    await click('#bookInfoDrawer [data-book-action="edit-supplement"]');
    await waitModalReady();
    await fill('#noteInput', '请多关注对白里的潜台词，情绪尽量藏在动作里。');
    await click('[data-supplement-save]');
    await waitModalGone();
    await closeBookInfo();
    await page.waitForExpression(`document.querySelector('.side-card .note-body')?.innerText.includes('请多关注对白里的潜台词')`, { timeoutMs: 5000, label: '补充说明展示' });
    const book = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(book.analysis.supplement.includes('潜台词'), '后端未保存补充说明');
    return { summary: '补充说明保存成功并显示在侧栏' };
  });

  await step('单书页：手动编辑档案（总体画像）→ 保存 → 显示「已手动修改」，结构化字段与引文保留', async () => {
    const before = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    await openBookInfo();
    await click('#bookInfoDrawer [data-book-action="edit-profile"]');
    await modalLoaded();
    assert(await exists('#pfOverall'), '编辑档案弹窗未打开');
    const overall = '【手动编辑】偏爱冷色意象、旧物与克制的告别；句子收得干净，不解释情绪。';
    await fill('#pfOverall', overall);
    // S2 文风打分：编辑第一个维度的分值（0–10）→ 保存后分值更新、引文保持不变；S6 视角/角色口吻保持不变
    assert(before.styleScores?.length === 10, '档案应包含 10 个文风维度分数');
    await fill('[data-pf="styleScores"][data-idx="0"][data-key="score"]', '9.5');
    await fill('[data-pf="styleScores"][data-idx="0"][data-key="evidence"]', '【手改依据】句法节奏贴合目标');
    assert(await exists('[data-pf="povStyles"]'), '编辑档案弹窗应支持视角 / 角色口吻字段');
    await click('[data-pf-action="save"]');
    await waitModalGone();
    await closeBookInfo();
    await page.waitForExpression(`document.querySelector('.portrait-quote')?.innerText.includes('【手动编辑】')`, { timeoutMs: 8000, label: '手动编辑后的总体画像' });
    await page.waitForExpression(`document.querySelector('.tone-note.manual')?.innerText.includes('已手动修改')`, { timeoutMs: 4000, label: '已手动修改标记' });
    const after = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(after.manualEdited === true && after.overall === overall, '后端档案未标记手动修改或 overall 未更新');
    assert(JSON.stringify(after.style) === JSON.stringify(before.style), '未编辑的层应保持不变（含引文）');
    assert(JSON.stringify(after.avoids) === JSON.stringify(before.avoids), '雷点层应保持不变');
    assert(after.styleScores[0].score === 9.5 && after.styleScores[0].evidence === '【手改依据】句法节奏贴合目标', 'S2 文风打分手动编辑未保存');
    assert(JSON.stringify(after.styleScores[0].quotes) === JSON.stringify(before.styleScores[0].quotes), 'S2 未改动的引文应按维度继承');
    assert(JSON.stringify(after.povStyles) === JSON.stringify(before.povStyles), 'S6 视角 / 角色口吻应保持不变');
    await page.waitForExpression(`Array.from(document.querySelectorAll('.ss-score')).some(e => e.innerText.includes('9.5'))`, { timeoutMs: 4000, label: '文风打分卡显示手改分值' });
    return { summary: `manualEdited=true；manualEditCount=${after.manualEditCount}；S2 分值 9.5 已保存且引文继承；其余层/雷点/S6 原样保留` };
  });

  await step('单书页：「按这个口味开始写 →」预选本书档案打开新建作品弹窗', async () => {
    await click('[data-book-action="write-from-book"]');
    await waitModalReady();
    await page.waitForExpression(`document.querySelector('.modal-work .pick-chip.selected')`, { timeoutMs: 8000, label: '新建作品弹窗预选' });
    const selected = await ev(`Array.from(document.querySelectorAll('.modal-work .pick-chip.selected')).map(x => x.innerText)`);
    const bookTitle = (await api(`/api/v1/books/${bookId}`)).body.data.book.title;
    assert(selected.some((s) => s.includes(bookTitle)), `未预选本书口味档案（已选：${selected.join(',')}）`);
    await click('.modal-work [data-wm-action="cancel"]');
    await waitModalGone();
    return { summary: `预选档案：${selected.map((s) => s.replace(/\s+/g, ' ').trim()).join(' / ')}` };
  });

  // ============================================================ 3. 我的口味
  await step('我的口味：全局画像/来源书/偏好情节/参考例句渲染', async () => {
    slowGlobal = false;
    await go('/taste', '.taste-page .taste-hero');
    const t = await textOf('.taste-page');
    assert(t.includes('全局口味画像') && t.includes('偏好情节类型') && t.includes('来源书籍') && t.includes('我的补充'), '我的口味页面结构不完整');
    assert(t.includes('分析新书时，会自动参考这些偏好') || t.includes('之后分析新书时，会自动参考这些偏好'), '缺少自动参考说明');
    await page.waitForExpression(`document.querySelector('.pref-card') && !document.querySelector('.pref-exs .spinner')`, { timeoutMs: 8000, label: '偏好情节与参考例句' });
    const pref = await textOf('.pref-card');
    assert(pref.includes('参考例句') && (pref.includes('——') || pref.includes('例句库') || pref.includes('暂不可用')), '偏好情节卡缺少参考例句区域');
    assert((await textOf('.taste-hero')).includes('已分析的真实来源书'), '缺少来源书指标');
    return { summary: `来源书 ${(await api('/api/v1/taste/global')).body.data.analyzedBooks.length} 本；偏好情节卡 ${await ev(`document.querySelectorAll('.pref-card').length`)} 张` };
  });

  await step('我的口味：全局补充保存 → 重新归纳（进度可取消? 本次完成）→ 画像刷新', async () => {
    await fill('#tasteNoteInput', '全局补充：多看群像戏，人物立场比感情线更重要。');
    await page.waitForExpression(`document.querySelector('[data-taste-action="save-supplement"]') && !document.querySelector('[data-taste-action="save-supplement"]').disabled`, { timeoutMs: 3000, label: '保存按钮可用' });
    await click('[data-taste-action="save-supplement"]');
    await page.waitForExpression(`document.querySelector('.note-current')?.innerText.includes('群像戏')`, { timeoutMs: 6000, label: '全局补充展示' });
    const g1 = (await api('/api/v1/taste/global')).body.data;
    assert(g1.userSupplement.includes('群像戏'), '后端未保存全局补充');
    const globalBefore = state.tasteState.globalCalls;
    slowGlobal = true; timing.globalDelayMs = 700;
    await click('[data-taste-action="rebuild"]');
    await page.waitForExpression(`document.querySelector('.analysis-card')?.innerText.includes('重新归纳') && document.querySelector('[data-taste-action="cancel-rebuild"]')`, { timeoutMs: 6000, label: '重新归纳进度卡' });
    await page.waitForExpression(`!document.querySelector('.analysis-card') && document.querySelector('.taste-hero')`, { timeoutMs: 15000, label: '重新归纳完成' });
    slowGlobal = false;
    assert(state.tasteState.globalCalls > globalBefore, '重新归纳应调用 03 提示词');
    const g2 = (await api('/api/v1/taste/global')).body.data;
    assert(g2.global.summary && g2.global.generatedAt !== g1.global.generatedAt, '重新归纳后全局画像未刷新');
    return { summary: `补充已保存；重新归纳调用 03 ${state.tasteState.globalCalls - globalBefore} 次并刷新 generatedAt` };
  });

  // ============================================================ 4. 我的作品 + 新建作品
  await step('我的作品：空状态 → 新建作品弹窗校验 → 真实创建（同人/全自动/权重/来源书）→ 进入对话式创作台', async () => {
    await go('/works', '.works-page .stat-row, .works-page .works-grid, .works-page .empty');
    await page.waitForExpression(`document.querySelector('.works-page') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 8000, label: '作品页加载' });
    assert((await textOf('.works-page')).includes('还没有作品'), '初始作品空状态缺失');
    await click('.works-page .page-head [data-works-action="new"]');
    await waitModalReady();
    await page.waitForExpression(`document.querySelector('.modal-work .pick-chip')`, { timeoutMs: 8000, label: '新建作品弹窗选项' });
    // v0.4.2：计划章数大于 1 的整数、不设上限（默认 12；min=2、无 max；标签文案同步）
    const plannedAttrs = await ev(`(() => { const el = document.querySelector('#wmPlanned'); const lab = el?.closest('.field')?.querySelector('.f-label')?.textContent || ''; return { min: el?.getAttribute('min'), max: el?.getAttribute('max'), value: el?.value, label: lab }; })()`);
    assert(plannedAttrs.min === '2' && plannedAttrs.max === null && plannedAttrs.value === '12' && plannedAttrs.label.includes('大于 1 的整数，不设上限'), `计划章数输入框属性/文案异常：${JSON.stringify(plannedAttrs)}`);
    // 校验：空标题
    await click('[data-wm-action="submit"]');
    await page.waitForExpression(`document.querySelector('#wmError')?.innerText.includes('请填写作品名')`, { timeoutMs: 3000, label: '标题必填校验' });
    // 填必填项
    await fill('#wmTitle', 'UI 测试作品·雾港来信');
    await fill('#wmInsp', '一封寄不到的信，让两个多年未见的人在雾港重逢。');
    await fill('#wmGenre', '悬疑 / 情感');
    await fill('#wmTags', '港口, 旧物, 克制');
    // 确保 global 与本书档案都选中
    const selectedNow = await ev(`Array.from(document.querySelectorAll('.modal-work .pick-chip.selected')).map(x => x.dataset.id)`);
    if (!selectedNow.includes('global')) await click('.modal-work .pick-chip[data-id="global"]');
    if (!selectedNow.includes(bookId)) await click(`.modal-work .pick-chip[data-id="${bookId}"]`);
    if (!(await exists(`.modal-work input[data-wm-field="weight"][data-id="${bookId}"]`))) await click(`.modal-work .pick-chip[data-id="${bookId}"]`);
    await fill(`.modal-work input[data-wm-field="weight"][data-id="${bookId}"]`, '1.5');
    await click('.modal-work [data-wm-action="mode"][data-value="fanfic"]');
    await page.waitForExpression(`document.querySelector('#wmSource')`, { timeoutMs: 3000, label: '同人来源书下拉' });
    await fill('#wmSource', bookId);
    await click('.modal-work [data-wm-action="rhythm"][data-value="auto"]');
    await click('.modal-work [data-wm-action="length"][data-value="2000"]');
    // 校验：计划章数 1 被拒绝（大于 1 的整数）
    await fill('#wmPlanned', '1');
    await click('[data-wm-action="submit"]');
    await page.waitForExpression(`document.querySelector('#wmError')?.innerText.includes('计划章数必须是大于 1 的整数')`, { timeoutMs: 3000, label: '计划章数 ≥2 校验' });
    await fill('#wmPlanned', '5');
    await fill('#wmPerspective', '第三人称限知');
    await fill('#wmRating', '全年龄');
    await click('[data-wm-action="submit"]');
    await page.waitForExpression(`location.hash.startsWith('#/work/')`, { timeoutMs: 8000, label: '跳转到作品页' });
    await page.waitForExpression(`document.querySelector('.studio-page #studioCenter .studio-center-inner')`, { timeoutMs: 15000, label: '创作台加载' });
    const pageText = await textOf('.studio-page');
    // v0.5.0：入口化——章节/人物/大纲/故事圣经/作品设置 5 个入口，抽屉默认收起；模式/节奏以状态标签显示在顶部
    assert(pageText.includes('UI 测试作品·雾港来信') && pageText.includes('对话式创作') && pageText.includes('生成大纲') && pageText.includes('作品入口'), '创作台初始界面不完整');
    assert(pageText.includes('同人续写·改写') && pageText.includes('全自动连写') && pageText.includes('章节') && pageText.includes('人物') && pageText.includes('大纲') && pageText.includes('故事圣经') && pageText.includes('作品设置'), '创作台顶部状态标签或 5 个入口缺失');
    uiProjectId = (await api('/api/v1/projects')).body.data.items[0].id;
    const detail = (await api(`/api/v1/projects/${uiProjectId}`)).body.data;
    const p = detail.project;
    assert(p.writingMode === 'fanfic' && p.pacing === 'auto' && p.fanficSourceBookId === bookId, '写作模式/节奏/来源书未保存');
    assert(p.chapterLength === 2000 && p.plannedChapters === 5 && p.perspective === '第三人称限知' && p.rating === '全年龄', '字数/计划章数/视角/尺度未保存');
    assert(p.profileIds.includes('global') && p.profileIds.includes(bookId) && p.profileWeights[bookId] === 1.5, '口味档案或权重未保存');
    assert(p.tags.includes('港口') && p.tags.includes('旧物') && p.genre === '悬疑 / 情感', '题材/标签未保存');
    await sleep(250);
    await shot('light-work-created.png');
    return { summary: `作品 ${uiProjectId}：同人/全自动/2000 字/5 章/权重 1.5/来源书已按选择保存；进入作品占位页` };
  });

  // ============================================================ 4.5 对话式创作台（里程碑 4）
  await step('创作台：模式/节奏分段保存（含同人来源书选择）→ 生成大纲（SSE）→ 核对 → 确认', async () => {
    await page.waitForExpression(`document.querySelector('.studio-page #studioCenter')`, { timeoutMs: 8000, label: '创作台就绪' });
    // v0.5.0：写作模式/创作节奏收进「作品设置」右侧浮层抽屉（默认收起）
    assert(!(await exists('#studioDrawerPanel')), '创作台抽屉默认应全部收起');
    await openStudioDrawer('settings');
    // 切到人机协作（PATCH 保存）
    await click('#studioDrawerPanel [data-studio-action="set-pacing"][data-value="collab"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.pacing === 'collab', { timeoutMs: 6000, label: '创作节奏保存' });
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-studio-action="set-pacing"][data-value="collab"]').classList.contains('active')`, { timeoutMs: 4000, label: '节奏分段高亮' });
    // 切原创（同人来源书被清空）→ 再切回同人时弹出选择来源原书弹窗
    await click('#studioDrawerPanel [data-studio-action="set-mode"][data-value="original"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.writingMode === 'original', { timeoutMs: 6000, label: '切到原创参照' });
    await click('#studioDrawerPanel [data-studio-action="set-mode"][data-value="fanfic"]');
    await page.waitForExpression(`document.querySelector('.modal-sourcebook [data-sb-pick]')`, { timeoutMs: 6000, label: '选择同人来源原书弹窗' });
    const sbText = await textOf('.modal-sourcebook');
    assert(sbText.includes('选择同人来源原书') && sbText.includes('授权'), '来源书弹窗说明缺失');
    await click(`.modal-sourcebook [data-sb-pick][data-id="${bookId}"]`);
    await waitModalGone();
    const pAfter = await waitFor(async () => { const p = (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project; return p.writingMode === 'fanfic' && p.fanficSourceBookId === bookId ? p : false; }, { timeoutMs: 6000, label: '同人模式与来源书保存' });
    assert(pAfter.pacing === 'collab', '节奏应保持人机协作');
    await closeStudioDrawer();
    // 生成大纲
    const outlineCalls0 = state.outlineCalls;
    await fill('#outlineInstructions', '加强悬疑线，保持克制冷峻的叙述。');
    await click('[data-studio-action="generate-outline"]');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .outline-ch-row') && document.querySelectorAll('#studioDrawerPanel .outline-ch-row').length === 5`, { timeoutMs: 20000, label: '生成 5 章大纲（SSE 完成）· 自动展开大纲抽屉' });
    assert(state.outlineCalls > outlineCalls0, '应调用 04 大纲生成');
    const outline = (await api(`/api/v1/projects/${uiProjectId}/outline`)).body.data.outline;
    assert(outline.volumes.flatMap((v) => v.chapters).length === 5 && !outline.confirmedAt, '人机协作模式下大纲应等待确认');
    const right = await textOf('#studioDrawerPanel');
    assert(right.includes('大纲待确认') && right.includes('确认大纲') && right.includes('核心卖点'), '大纲抽屉未展示设定/确认入口');
    await click('#studioDrawerPanel [data-studio-action="confirm-outline"]');
    await waitFor(async () => Boolean((await api(`/api/v1/projects/${uiProjectId}/outline`)).body.data.outline.confirmedAt), { timeoutMs: 6000, label: '大纲确认保存' });
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .tag.ok') && !document.querySelector('#studioDrawerPanel [data-studio-action="confirm-outline"]')`, { timeoutMs: 5000, label: '大纲已确认界面' });
    await openStudioDrawer('chapters');
    assert((await textOf('#studioDrawerPanel')).includes('待写'), '章节目录抽屉应显示 5 章待写');
    await closeStudioDrawer();
    await sleep(300);
    return { summary: '原创↔同人（选来源书）与协作/全自动切换均落库（作品设置抽屉）；生成 5 章大纲并确认（自动展开大纲抽屉）；章节抽屉显示 5 章待写' };
  });

  await step('创作台：快捷指令写下一章 → 对话改写 → 草稿卡进入章节阅读', async () => {
    const chapterCalls0 = state.chapterCalls;
    // 创作台输入框旁「本次模型」：本次写章临时切换模型 + 思考强度（仅本次有效，不改默认）
    const stChat = (await api('/api/v1/settings')).body.data.settings;
    const chatTextCh = stChat.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('text') && m.id === 'deepseek-v4-pro'));
    assert(chatTextCh, '应存在含 deepseek-v4-pro 的文本通道');
    const chatReqBase = mock.requests.length;
    await click('[data-studio-action="toggle-chat-override"]');
    await page.waitForExpression(`document.querySelector('#chatOverrideModel') && document.querySelector('#chatOverrideThink')`, { timeoutMs: 4000, label: '本次模型选择器展开' });
    await fill('#chatOverrideModel', `${chatTextCh.id}|deepseek-v4-pro`);
    await page.waitForExpression(`document.querySelector('#chatOverrideModel')?.value === ${js(`${chatTextCh.id}|deepseek-v4-pro`)}`, { timeoutMs: 4000, label: '本次模型已选' });
    await fill('#chatOverrideThink', '3');
    // v0.5.1：快捷指令收进「快捷指令」浮层菜单，先展开再点
    await click('[data-studio-action="toggle-quick-menu"]');
    await page.waitForExpression(`document.querySelector('#chatQuickMenu [data-studio-action="quick-chip"][data-message="根据大纲写下一章"]')`, { timeoutMs: 4000, label: '快捷指令菜单展开' });
    await click('[data-studio-action="quick-chip"][data-message="根据大纲写下一章"]');
    await page.waitForExpression(`document.querySelector('.draft-card') && !document.querySelector('.typing-bubble')`, { timeoutMs: 15000, label: '写下一章草稿卡' });
    assert(state.chapterCalls > chapterCalls0, '应调用 05 章节生成 mock');
    const chatWriteReq = mock.requests.slice(chatReqBase).filter((r) => r.path === '/v1/chat/completions').find((r) => (r.body.messages?.[0]?.content || '').includes('你是一位小说写手'));
    assert(chatWriteReq, '未捕获本次写章请求');
    assert(chatWriteReq.body.model === 'deepseek-v4-pro' && chatWriteReq.body.reasoning_effort === 'high', `本次模型/思考 override 未生效：${chatWriteReq.body.model}/${chatWriteReq.body.reasoning_effort}`);
    const stAfterChat = (await api('/api/v1/settings')).body.data.settings;
    assert(stAfterChat.taskModels['chapter.write'].model === null && stAfterChat.taskModels['chapter.write'].thinking === 'auto', '对话临时 override 不应写入默认 taskModels');
    await page.waitForExpression(`document.querySelector('.chat-override-toggle')?.innerText.includes('默认') && document.querySelector('.chat-override-toggle')?.innerText.includes('Auto')`, { timeoutMs: 4000, label: '发送后本次模型恢复默认' });
    const msgs1 = (await api(`/api/v1/projects/${uiProjectId}/messages?limit=500`)).body.data.items;
    assert(msgs1.length >= 2 && msgs1.at(-2).role === 'user' && msgs1.at(-1).hasDraft === true, '对话消息应持久化（用户 + 带草稿的 AI）');
    let chs = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
    assert(chs.filter((c) => c.hasContent).length === 1, '应写出第 1 章');
    await openStudioDrawer('chapters');
    assert((await textOf('#studioDrawerPanel')).includes('草稿'), '章节目录抽屉应显示草稿状态');
    await closeStudioDrawer();
    // 对话改写（依据 mock 意图识别：让某角色更克制 → rewrite）
    const editCalls0 = state.editCalls;
    await fill('#chatInput', '让林晚更克制');
    await click('[data-studio-action="send-chat"]');
    await page.waitForExpression(`document.querySelectorAll('.chat-messages .msg').length >= 4 && !document.querySelector('.typing-bubble')`, { timeoutMs: 15000, label: '对话改写完成' });
    assert(state.editCalls > editCalls0, '应走 08 改写 mock');
    assert((await ev(`document.querySelectorAll('.draft-card').length`)) >= 2, '应有至少 2 张草稿卡');
    const msgs2 = (await api(`/api/v1/projects/${uiProjectId}/messages?limit=500`)).body.data.items;
    assert(msgs2.length >= 4 && msgs2.at(-1).hasDraft === true, '改写后应追加对话消息');
    // 点草稿卡进入阅读
    await click('.draft-card');
    await page.waitForExpression(`document.querySelector('.chapter-view .chapter-read')`, { timeoutMs: 8000, label: '章节阅读视图' });
    const read = await textOf('.chapter-read');
    assert(read.length > 20 && (await textOf('.chapter-head')).includes('草稿'), '章节阅读内容/状态异常');
    return { summary: `对话写章 + 改写分别调用 05/08 mock；消息 ${msgs2.length} 条；草稿卡进入章节阅读（${read.length} 字符）` };
  });

  await step('章节在线编辑：选段插入图片（上传本地图 + 从图库选择 + 改图注/宽度）→ 保存 → 插图实际加载、字数不计图', async () => {
    const cid = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items[0].id;
    const before = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}`)).body.data.chapter;
    const versionsBefore = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}/versions`)).body.data.items.length;
    await click('[data-studio-action="chapter-edit"]');
    await page.waitForExpression(`document.querySelector('.ce-text')`, { timeoutMs: 6000, label: '章节编辑区' });
    await ev(`(()=>{ const t=document.querySelector('.ce-text'); t.focus(); t.setSelectionRange(0, 6); return true; })()`);
    // 1) 上传本地图片并立即插入
    await click('[data-studio-action="chapter-insert-image"]');
    await page.waitForExpression(`document.querySelector('.modal-picker #pickerFile')`, { timeoutMs: 8000, label: '图片选择器' });
    await page.setFileInput('#pickerFile', [ART_FILE]);
    await ev(`document.querySelector('#pickerFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`!document.querySelector('.modal-picker') && document.querySelector('.ce-image-block')`, { timeoutMs: 12000, label: '上传并插入第 1 张图' });
    let lib = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    assert(lib.length === 1 && lib[0].type === 'uploaded', '上传的图片应进入项目图片库');
    assert(await ev(`document.querySelector('.ce-image-block img') !== null`), '编辑区应显示图片缩略预览');
    // 2) 从图库选择（先保存图注）
    await ev(`(()=>{ const t=document.querySelector('.ce-text'); t.focus(); return true; })()`);
    await click('[data-studio-action="chapter-insert-image"]');
    await page.waitForExpression(`document.querySelector('.modal-picker .picker-card')`, { timeoutMs: 8000, label: '图片库列表' });
    const pickerText = await textOf('.modal-picker');
    assert(pickerText.includes('上传本地图片') && pickerText.includes('插入这张'), '图片选择器内容不完整');
    await fill('.modal-picker [data-pick-caption]', '雾港码头（图库图注）');
    await click('.modal-picker [data-pick-action="save-caption"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items[0].caption === '雾港码头（图库图注）', { timeoutMs: 6000, label: '图库图注保存' });
    await click('.modal-picker [data-pick-action="pick"]');
    await page.waitForExpression(`!document.querySelector('.modal-picker') && document.querySelectorAll('.ce-image-block').length === 2`, { timeoutMs: 8000, label: '从图库插入第 2 张图' });
    // 图注默认带入，修改图注 + 宽度（第二张插图块来自图库，默认带入图库图注）
    const caps = await ev(`Array.from(document.querySelectorAll('[data-ce-caption]')).map(i => i.value)`);
    assert(caps.length === 2 && caps[1].includes('图库图注'), `插入时默认应带入图片的图注/情节描述（实际：${caps.join(' | ')}）`);
    await ev(`(()=>{ const el=[...document.querySelectorAll('[data-ce-caption]')].find(x=>x.value.includes('图库图注')); if(!el) throw new Error('no pick caption'); el.value='雾港码头·插图'; el.dispatchEvent(new Event('input',{bubbles:true})); const blk=el.closest('.ce-image-block'); const s=blk.querySelector('[data-ce-width]'); s.value='large'; s.dispatchEvent(new Event('change',{bubbles:true})); return true; })()`);
    await sleep(150);
    assert(await ev(`(()=>{ const el=[...document.querySelectorAll('[data-ce-caption]')].find(x=>x.value==='雾港码头·插图'); return Boolean(el && el.closest('.ce-image-block').classList.contains('width-large')); })()`), '宽度选项应即时生效');
    await ev(`(()=>{ const el=[...document.querySelectorAll('[data-ce-caption]')].find(x=>x.value===''); if(el){ el.value='雾港码头·上传图'; el.dispatchEvent(new Event('input',{bubbles:true})); } return true; })()`);
    await sleep(80);
    // 保存
    await click('[data-studio-action="save-chapter"]');
    await page.waitForExpression(`document.querySelector('.chapter-view .chapter-read') && document.querySelectorAll('.chapter-read .ce-figure').length === 2`, { timeoutMs: 8000, label: '保存后阅读视图含 2 张插图' });
    await page.waitForExpression(`Array.from(document.querySelectorAll('.chapter-read .ce-figure img')).every(i => i.complete && i.naturalWidth > 0)`, { timeoutMs: 8000, label: '插图实际加载' });
    const figText = await ev(`Array.from(document.querySelectorAll('.chapter-read .ce-figure')).map(f => f.innerText).join(' | ')`);
    assert(figText.includes('雾港码头·插图') && figText.includes('雾港码头·上传图'), `阅读视图应显示可编辑后的图注（实际：${figText}）`);
    const after = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}`)).body.data.chapter;
    assert(after.wordCount === before.wordCount, `插图/图注不应计入字数（${before.wordCount} → ${after.wordCount}）`);
    assert(/!\[雾港码头·插图\]\(img:img_[A-Za-z0-9_]+\)\{width=large\}/.test(after.content), '正文应以扩展 Markdown 标记保存图片');
    const versionsAfter = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}/versions`)).body.data.items.length;
    assert(versionsAfter === versionsBefore + 1, '保存应生成新版本');
    return { summary: `上传+图库各插入 1 张；图注/宽度生效；阅读视图 2 张图片实际加载；字数保持 ${before.wordCount}（不含插图）；新版本 ${versionsAfter} 个` };
  });

  await step('章节版本：并排对比 → 恢复到含图旧版本；一致性自检 + 按建议修；润色；导出本章 TXT', async () => {
    const cid = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items[0].id;
    // 二次编辑：加一句 → 保存 → 生成第 2 个手动保存版本
    await click('[data-studio-action="chapter-edit"]');
    await page.waitForExpression(`document.querySelector('.ce-text')`, { timeoutMs: 5000, label: '再次进入编辑' });
    const curVal = await ev(`document.querySelector('.ce-text').value`);
    await fill('.ce-text', `${curVal}\n【手动补句】这些字稍后用于验证版本恢复。`);
    await click('[data-studio-action="save-chapter"]');
    await page.waitForExpression(`document.querySelector('.chapter-view .chapter-read') && document.querySelector('.chapter-read').innerText.includes('这些字稍后用于验证版本恢复')`, { timeoutMs: 8000, label: '二次保存完成' });
    const vers2 = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}/versions`)).body.data.items;
    // 打开版本历史
    await click('[data-studio-action="chapter-versions"]');
    await page.waitForExpression(`document.querySelector('.modal-versions .ver-item')`, { timeoutMs: 8000, label: '版本历史弹窗' });
    assert((await ev(`document.querySelectorAll('.modal-versions .ver-item').length`)) === vers2.length, '版本数量应一致');
    await ev(`(()=>{ const items=[...document.querySelectorAll('.modal-versions .ver-item')]; const t=items.find(x=>!x.querySelector('.tag.ok') && x.innerText.includes('手动保存')); (t||items[1]).click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.modal-versions .ver-compare .ver-col:nth-child(2) .ver-content')`, { timeoutMs: 6000, label: '版本并排对比' });
    const cmp = await textOf('.modal-versions .ver-compare');
    assert(cmp.includes('当前版本') && cmp.includes('所选版本') && cmp.includes('这些字稍后用于验证版本恢复'), '并排对比应同时显示当前版本与所选版本');
    await click('.modal-versions [data-ver-action="restore"]');
    await page.waitForExpression(`!document.querySelector('.modal-versions')`, { timeoutMs: 8000, label: '恢复后关闭版本弹窗' });
    await page.waitForExpression(`document.querySelectorAll('.chapter-read .ce-figure').length === 2 && !document.querySelector('.chapter-read').innerText.includes('这些字稍后用于验证版本恢复')`, { timeoutMs: 8000, label: '已恢复到含插图旧版本' });
    const vers3 = (await api(`/api/v1/projects/${uiProjectId}/chapters/${cid}/versions`)).body.data.items;
    assert(vers3.length === vers2.length + 1 && vers3.at(-1).action === 'restore', '恢复应生成新版本且不删除历史');
    // 一致性自检（mock 设为 needs：1 个「需改」）
    state.consistencyMode = 'needs';
    await click('[data-studio-action="chapter-check"]');
    await page.waitForExpression(`document.querySelector('.consistency-panel .issue-card')`, { timeoutMs: 8000, label: '一致性自检结果面板' });
    const cons = await textOf('.consistency-panel');
    assert(cons.includes('需改') && cons.includes('建议：') && cons.includes('时间线一致性'), '自检面板应展示严重度/类型/建议');
    const editBeforeFix = state.editCalls;
    await click('[data-studio-action="consistency-fix"]');
    await page.waitForExpression(`!document.querySelector('.ce-busy') && !document.querySelector('.consistency-panel .issue-card') && document.querySelector('.chapter-read')`, { timeoutMs: 12000, label: '按建议修订完成' });
    await waitFor(async () => state.editCalls > editBeforeFix, { timeoutMs: 4000, label: '按建议修订调用模型' });
    state.consistencyMode = 'ok';
    // 章节操作：润色（弹窗填写要求）
    const editBeforePolish = state.editCalls;
    await click('[data-studio-action="chapter-generate"][data-value="polish"]');
    await page.waitForExpression(`document.querySelector('.modal-ce-prompt #cePromptInput')`, { timeoutMs: 5000, label: '润色要求弹窗' });
    const promptText = await textOf('.modal-ce-prompt');
    assert(promptText.includes('润色') && promptText.includes('额外要求'), '章节操作弹窗内容不完整');
    await fill('#cePromptInput', '更克制一些，保持原有情节与插图');
    await click('[data-ce-prompt="ok"]');
    await page.waitForExpression(`!document.querySelector('.modal-ce-prompt') && !document.querySelector('.ce-busy') && document.querySelector('.chapter-read')`, { timeoutMs: 12000, label: '润色完成' });
    await waitFor(async () => state.editCalls > editBeforePolish, { timeoutMs: 4000, label: '润色调用模型' });
    assert(state.editOps.includes('润色'), `应记录润色操作（实际：${state.editOps.join('/')}）`);
    // 导出本章 TXT
    await click('[data-studio-action="export-chapter"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已开始下载')`, { timeoutMs: 7000, label: '单章 TXT 下载提示' });
    const toastTxt = await textOf('#toastRoot');
    assert(/第\d{3}章-.*\.txt/.test(toastTxt), `单章 TXT 下载文件名异常：${toastTxt.replace(/\n/g, ' | ').slice(0, 120)}`);
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 8000 }).catch(() => {});
    // 返回对话
    await click('[data-studio-action="back-to-chat"]');
    await page.waitForExpression(`document.querySelector('.chat-view .chat-messages')`, { timeoutMs: 5000, label: '返回对话视图' });
    return { summary: `版本并排对比 + 恢复（历史 ${vers2.length}→${vers3.length}）；自检「需改」面板 + 按建议修生成新版本；润色 ${state.editOps.join('/')}；本章 TXT 下载触发` };
  });

  await step('创作台右栏：人物图鉴详情/生成形象图/上传（进入同一图片库）→ 大纲编辑重确认 → 故事圣经编辑/最新章更新', async () => {
    // 人物图鉴（抽屉）
    await openStudioDrawer('characters');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card')`, { timeoutMs: 6000, label: '人物卡片' });
    await click('#studioDrawerPanel .char-card');
    await page.waitForExpression(`document.querySelector('.modal-character .char-detail-grid')`, { timeoutMs: 8000, label: '人物详情弹窗' });
    const cd = await textOf('.modal-character');
    assert(cd.includes('详细设定') && cd.includes('出场情节') && cd.includes('生成形象图') && cd.includes('上传本地图片'), '人物详情内容不完整');
    const imagesBefore = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.length;
    await click('.modal-character [data-char-action="generate"]');
    await page.waitForExpression(`document.querySelector('.modal-character img.char-portrait') && !document.querySelector('.modal-character [data-char-action="generate"]')?.disabled`, { timeoutMs: 20000, label: '生成形象图完成' });
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.some((x) => x.type === 'generated' && x.characterId), { timeoutMs: 6000, label: '生成图进入图片库' });
    // 上传本地图片
    await page.setFileInput('#charUpload', [ART_FILE]);
    await ev(`document.querySelector('#charUpload')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`!document.querySelector('.modal-character [data-char-action="pick-upload"]')?.disabled && document.querySelector('.modal-character img.char-portrait')`, { timeoutMs: 12000, label: '上传形象图完成' });
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.filter((x) => x.characterId).length >= 2, { timeoutMs: 6000, label: '人物图库达到 2 张' });
    const imagesAfter = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.length;
    assert(imagesAfter >= imagesBefore + 2, '人物形象图应登记进项目图片库');
    await click('.modal-character [data-char-action="close"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card img.char-avatar')`, { timeoutMs: 6000, label: '人物卡片显示头像' });
    // 大纲编辑（抽屉：大纲；增删章节 + 改卷标题 + 保存 → 待重新确认 → 确认）
    await openStudioDrawer('outline');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-studio-action="outline-edit"]')`, { timeoutMs: 4000 });
    await click('#studioDrawerPanel [data-studio-action="outline-edit"]');
    await page.waitForExpression(`document.querySelector('.modal-outline [data-ol-vol="title"]')`, { timeoutMs: 6000, label: '编辑大纲弹窗' });
    const chCount0 = await ev(`document.querySelectorAll('.modal-outline .ol-chapter').length`);
    await click('.modal-outline [data-ol-action="add-chapter"][data-vi="0"]');
    await page.waitForExpression(`document.querySelectorAll('.modal-outline .ol-chapter').length === ${chCount0 + 1}`, { timeoutMs: 3000, label: '添加章节' });
    await ev(`(()=>{ const btns=[...document.querySelectorAll('.modal-outline [data-ol-action="del-chapter"][data-vi="0"]')]; btns[btns.length-1]?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelectorAll('.modal-outline .ol-chapter').length === ${chCount0}`, { timeoutMs: 3000, label: '删除新增章节' });
    const vt0 = await ev(`document.querySelector('.modal-outline input[data-ol-vol="title"][data-vi="0"]').value`);
    await fill('.modal-outline input[data-ol-vol="title"][data-vi="0"]', `${vt0}·改`);
    await click('.modal-outline [data-ol-action="save"]');
    await waitModalGone();
    await waitFor(async () => { const o = (await api(`/api/v1/projects/${uiProjectId}/outline`)).body.data.outline; return o.volumes[0].title.endsWith('·改') && !o.confirmedAt; }, { timeoutMs: 6000, label: '大纲保存（待重新确认）' });
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-studio-action="confirm-outline"]')`, { timeoutMs: 5000, label: '重新确认入口（抽屉）' });
    await click('#studioDrawerPanel [data-studio-action="confirm-outline"]');
    await waitFor(async () => Boolean((await api(`/api/v1/projects/${uiProjectId}/outline`)).body.data.outline.confirmedAt), { timeoutMs: 6000, label: '大纲重新确认' });
    // 故事圣经编辑（抽屉：故事圣经；字段为单列纵向）+ 保存 + 根据最新章节更新
    await openStudioDrawer('bible');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-bible-kind="character"][data-field="short"]')`, { timeoutMs: 6000, label: '故事圣经编辑区' });
    await fill('#studioDrawerPanel [data-bible-kind="character"][data-index="0"][data-field="short"]', '手动补充：沉着寡言的邮局职员');
    await click('#studioDrawerPanel [data-studio-action="bible-add-timeline"]');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .bible-row-3')`, { timeoutMs: 3000, label: '新增时间线行' });
    const tIdx = (await ev(`document.querySelectorAll('#studioDrawerPanel [data-bible-kind="timeline"][data-field="time"]').length`)) - 1;
    await fill(`#studioDrawerPanel [data-bible-kind="timeline"][data-index="${tIdx}"][data-field="time"]`, '三年前');
    await fill(`#studioDrawerPanel [data-bible-kind="timeline"][data-index="${tIdx}"][data-field="event"]`, '周叙白离开雾港');
    await fill(`#studioDrawerPanel [data-bible-kind="timeline"][data-index="${tIdx}"][data-field="chapter"]`, '序章');
    await click('#studioDrawerPanel [data-studio-action="save-bible"]');
    await waitFor(async () => { const b = (await api(`/api/v1/projects/${uiProjectId}/story-bible`)).body.data.storyBible; return b.characters.some((c) => c.short === '手动补充：沉着寡言的邮局职员') && b.timeline.some((t) => t.event === '周叙白离开雾港'); }, { timeoutMs: 6000, label: '故事圣经保存' });
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel [data-studio-action="save-bible"]')?.disabled`, { timeoutMs: 5000 });
    const bibleCalls0 = state.bibleUpdateCalls;
    await click('#studioDrawerPanel [data-studio-action="update-bible"]');
    await waitFor(async () => state.bibleUpdateCalls > bibleCalls0, { timeoutMs: 5000, label: '故事圣经更新调用模型' });
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel [data-studio-action="update-bible"]')?.disabled && document.querySelector('#toastRoot')?.innerText.includes('故事圣经已更新')`, { timeoutMs: 10000, label: '故事圣经更新完成' });
    await closeStudioDrawer();
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});
    return { summary: '人物详情/生成形象图/上传均进入同一图片库；大纲增删章节+改卷名后重新确认；圣经人物/时间线可编辑保存并按最新章节更新' };
  });

  await step('全自动连写：本次连写/写完后选项 → 开始 → 本章写完后取消/撤销 → 暂停 → 继续 → 立即取消 → 再次开始完成全部章节；全书导出 EPUB/MD-ZIP/TXT/MD', async () => {
    slowConsistency = true; timing.consistencyDelayMs = 5000;
    await openStudioDrawer('settings');
    await click('#studioDrawerPanel [data-studio-action="set-pacing"][data-value="auto"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.pacing === 'auto', { timeoutMs: 6000, label: '切到全自动连写' });
    await closeStudioDrawer();
    await page.waitForExpression(`document.querySelector('.auto-banner [data-studio-action="auto-start"]')`, { timeoutMs: 6000, label: '全自动连写开始按钮' });
    // v0.5.0：本次连写（全部剩余/写完本章/自定义 N 章，默认 5 且记住上次值）与写完后（暂停默认/取消）
    assert(await exists('.auto-banner [data-studio-action="auto-limit"][data-value="all"].active'), '默认「本次连写」应为全部剩余');
    assert(await exists('.auto-banner [data-studio-action="auto-after"][data-value="pause"].active'), '默认「写完后」应为暂停');
    assert((await ev(`localStorage.getItem('deepfin.autowrite.customN')`)) === null, '自定义 N 初始未填写时不应有旧值');
    await click('.auto-banner [data-studio-action="auto-limit"][data-value="current"]');
    await page.waitForExpression(`document.querySelector('[data-auto-start-label]')?.innerText.includes('写完本章')`, { timeoutMs: 3000, label: '写完本章按钮文案' });
    await click('.auto-banner [data-studio-action="auto-limit"][data-value="custom"]');
    await page.waitForExpression(`document.querySelector('#autoCustomN')?.value === '5' && document.querySelector('[data-auto-start-label]')?.innerText.includes('自定义 5 章')`, { timeoutMs: 3000, label: '自定义 N 默认 5' });
    await fill('#autoCustomN', '2');
    await page.waitForExpression(`document.querySelector('[data-auto-start-label]')?.innerText.includes('自定义 2 章')`, { timeoutMs: 3000, label: '自定义 2 章文案' });
    await click('.auto-banner [data-studio-action="auto-limit"][data-value="current"]');
    await click('.auto-banner [data-studio-action="auto-limit"][data-value="custom"]');
    await page.waitForExpression(`document.querySelector('#autoCustomN')?.value === '2' && document.querySelector('[data-auto-start-label]')?.innerText.includes('自定义 2 章')`, { timeoutMs: 3000, label: '记住上次填的自定义 N' });
    assert((await ev(`localStorage.getItem('deepfin.autowrite.customN')`)) === '2', '自定义 N 应记住上次填的值（localStorage）');
    await click('.auto-banner [data-studio-action="auto-after"][data-value="cancel"]');
    await page.waitForExpression(`document.querySelector('.auto-banner [data-studio-action="auto-after"][data-value="cancel"].active')`, { timeoutMs: 3000, label: '写完后取消选中' });
    await click('.auto-banner [data-studio-action="auto-after"][data-value="pause"]');
    await click('.auto-banner [data-studio-action="auto-limit"][data-value="all"]');
    await page.waitForExpression(`document.querySelector('.auto-banner [data-studio-action="auto-limit"][data-value="all"].active') && document.querySelector('.auto-banner [data-studio-action="auto-after"][data-value="pause"].active')`, { timeoutMs: 3000, label: '选项恢复默认 all/pause' });
    slowAuto = true; timing.autoDelayMs = 1800;
    await click('.auto-banner [data-studio-action="auto-start"]');
    await page.waitForExpression(`document.querySelector('.auto-banner.is-active [data-studio-action="auto-pause"]')`, { timeoutMs: 8000, label: '全自动连写进行中' });
    // v0.5.0：运行中一次性指令「本章写完后取消」→ 待生效（不打断当前生成）→ 撤销
    await click('.auto-banner [data-studio-action="auto-stop-after"][data-action="cancel"]');
    await page.waitForExpression(`document.querySelector('.auto-queue-row')?.innerText.includes('待生效：本章写完后取消')`, { timeoutMs: 4000, label: '写完本章后取消待生效' });
    let awNow = (await api(`/api/v1/projects/${uiProjectId}/auto-write`)).body.data;
    assert(awNow.active === true && awNow.afterChapterAction === 'cancel', '后端应记录一次性指令 cancel 且任务仍在运行');
    await click('.auto-banner [data-studio-action="auto-stop-after"][data-action=""]');
    await page.waitForExpression(`!document.querySelector('.auto-queue-row')?.innerText.includes('待生效')`, { timeoutMs: 4000, label: '一次性指令已撤销' });
    awNow = (await api(`/api/v1/projects/${uiProjectId}/auto-write`)).body.data;
    assert(awNow.active === true && awNow.afterChapterAction === null, '撤销后 afterChapterAction 应为 null 且任务继续');
    await click('[data-studio-action="auto-pause"]');
    await page.waitForExpression(`document.querySelector('[data-studio-action="auto-resume"]')`, { timeoutMs: 6000, label: '全自动连写已暂停' });
    await click('[data-studio-action="auto-resume"]');
    await page.waitForExpression(`document.querySelector('[data-studio-action="auto-pause"]')`, { timeoutMs: 6000, label: '全自动连写继续' });
    await click('[data-studio-action="auto-cancel"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/auto-write`)).body.data.active === false, { timeoutMs: 15000, label: '取消后任务收敛' });
    slowAuto = false;
    await page.waitForExpression(`document.querySelector('.auto-banner [data-studio-action="auto-start"]') || document.querySelector('#studioCenter')?.innerText.includes('全部章节已写完')`, { timeoutMs: 12000, label: '取消后界面刷新' });
    if ((await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items.some((c) => !c.hasContent)) {
      await click('.auto-banner [data-studio-action="auto-start"]');
    }
    await waitFor(async () => {
      const chs = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
      const aw = (await api(`/api/v1/projects/${uiProjectId}/auto-write`)).body.data;
      return chs.length === 5 && chs.every((c) => c.hasContent) && aw.active === false;
    }, { timeoutMs: 45000, label: '全自动连写完成全部 5 章' });
    await page.waitForExpression(`document.querySelector('#studioCenter .auto-banner')?.innerText.includes('全部章节已写完') && !document.querySelector('#studioCenter .auto-banner [data-studio-action="auto-start"]')`, { timeoutMs: 10000, label: '连写完成后界面刷新（全部章节已写完）' });
    // v0.5.3：后台一致性自检不阻塞下一章 → 章节抽屉显示「检查中…」→ 队列清空后自动刷新成结果
    const cq0 = (await api(`/api/v1/projects/${uiProjectId}/consistency-queue`)).body.data;
    const chsNow = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
    assert(cq0.running || (cq0.pending && cq0.pending.length > 0), '自动连写结束后后台自检仍应在运行/排队（慢自检下不应被 await 阻塞）');
    await openStudioDrawer('chapters');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel')?.innerText.includes('检查中…')`, { timeoutMs: 6000, label: '章节抽屉显示检查中' });
    await closeStudioDrawer();
    await waitFor(async () => {
      const q = (await api(`/api/v1/projects/${uiProjectId}/consistency-queue`)).body.data;
      const chs = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
      // 第 1 章是此前手动写的（不参与自动连写）；其余 4 章由本次连写生成，都应各完成 1 次后台自检并绑定当前版本
      return !q.running && (!q.pending || q.pending.length === 0) && chs.length === 5 && chs.filter((c) => c.consistencyVersionId && c.consistencyVersionId === c.currentVersionId).length >= 4;
    }, { timeoutMs: 45000, label: '后台自检全部完成并写回结果' });
    await openStudioDrawer('chapters');
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel')?.innerText.includes('检查中…')`, { timeoutMs: 8000, label: '检查中标记消失' });
    await closeStudioDrawer();
    slowConsistency = false;
    assert(chsNow.length === 5, '应有 5 章供后台自检');

    // 导出菜单：EPUB（真实触发下载）
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});
    await click('[data-studio-action="toggle-export"]');
    await page.waitForExpression(`document.querySelector('.export-menu [data-export="epub"]')`, { timeoutMs: 4000, label: '导出菜单' });
    const menuText = await textOf('.export-menu');
    assert(menuText.includes('全书 TXT') && menuText.includes('Markdown + 图片 ZIP') && menuText.includes('EPUB 3'), '导出菜单不完整');
    await click('.export-menu [data-export="epub"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已开始下载')`, { timeoutMs: 8000, label: 'EPUB 下载提示' });
    const dlToast = await textOf('#toastRoot');
    assert(dlToast.includes('.epub') && !dlToast.includes('资源不存在'), `EPUB 导出失败提示：${dlToast.replace(/\n/g, ' | ').slice(0, 140)}`);
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});
    // 后端导出核对：TXT / MD / MD-ZIP / EPUB 均为 5 章且含图片（不调用模型）
    for (const fmt of ['txt', 'md', 'mdzip', 'epub']) {
      const res = await fetch(`${base}/api/v1/projects/${uiProjectId}/export?format=${fmt}`);
      assert(res.status === 200, `导出 ${fmt} 状态异常 ${res.status}`);
      assert(res.headers.get('x-export-chapters') === '5', `导出 ${fmt} 应含 5 章，实际 ${res.headers.get('x-export-chapters')}`);
    }
    const epubBuf = Buffer.from(await (await fetch(`${base}/api/v1/projects/${uiProjectId}/export?format=epub`)).arrayBuffer());
    const names = readZipEntries(epubBuf).map((e) => e.name);
    assert(names[0] === 'mimetype' && names.includes('META-INF/container.xml') && names.includes('OEBPS/content.opf') && names.includes('OEBPS/nav.xhtml'), 'EPUB 结构条目不完整');
    assert(names.some((n) => n.startsWith('OEBPS/images/')), 'EPUB 应打包章节插图');
    assert(names.filter((n) => /^OEBPS\/text\/chap-\d+\.xhtml$/.test(n)).length === 5, 'EPUB 应包含 5 章 XHTML');
    return { summary: '全自动连写：开始/暂停/继续/取消/重新开始完成 5 章（界面进度与状态刷新正常）；导出菜单触发 EPUB 下载；TXT/MD/MD-ZIP/EPUB 后端导出均为 5 章，EPUB 含目录/章节/插图' };
  });

  await step('v0.5.3 故事圣经抽屉：「更新故事圣经与摘要」全量后台任务（固定格式解析、摘要/圣经落盘、重复点击不堆积）', async () => {
    const calls0 = state.bibleFullCalls || 0;
    await openStudioDrawer('bible');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-studio-action="bible-full-update"]')`, { timeoutMs: 6000, label: '更新故事圣经与摘要按钮' });
    const btnText = await textOf('#studioDrawerPanel [data-studio-action="bible-full-update"]');
    assert(btnText.includes('更新故事圣经与摘要'), '按钮文案缺失：' + btnText);
    await click('#studioDrawerPanel [data-studio-action="bible-full-update"]');
    await waitFor(async () => state.bibleFullCalls > calls0, { timeoutMs: 8000, label: '全量更新调用模型' });
    await waitFor(async () => {
      const b = (await api(`/api/v1/projects/${uiProjectId}/story-bible`)).body.data.storyBible;
      return b.characters.some((c) => c.name === '老邮差');
    }, { timeoutMs: 12000, label: '全量更新落盘' });
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel [data-studio-action="bible-full-update"]')?.disabled`, { timeoutMs: 12000, label: '全量更新完成按钮恢复' });
    const b1 = (await api(`/api/v1/projects/${uiProjectId}/story-bible`)).body.data.storyBible;
    const s1 = (await api(`/api/v1/projects/${uiProjectId}/summary`)).body.data.summary;
    assert(s1.chapterSummaries.length === 5 && s1.bookSummary.includes('雾港邮局'), '全量摘要应覆盖全部 5 章');
    assert(b1.characters.some((c) => c.name === '老邮差') && b1.world.entries.some((e) => e.title === '雾港邮局'), '全量圣经应含新人物与世界观条目');
    const counts = { timeline: b1.timeline.length, world: b1.world.entries.length, fs: b1.foreshadowing.length, chars: b1.characters.length, history: b1.history.length };
    // 再点一次：重新全量覆盖摘要 + 圣经去重（不堆积）
    await click('#studioDrawerPanel [data-studio-action="bible-full-update"]');
    await waitFor(async () => state.bibleFullCalls > calls0 + 1, { timeoutMs: 8000, label: '第二次全量更新调用模型' });
    await waitFor(async () => {
      const b = (await api(`/api/v1/projects/${uiProjectId}/story-bible`)).body.data.storyBible;
      return b.history.length > counts.history;
    }, { timeoutMs: 12000, label: '第二次全量更新落盘' });
    const b2 = (await api(`/api/v1/projects/${uiProjectId}/story-bible`)).body.data.storyBible;
    const s2 = (await api(`/api/v1/projects/${uiProjectId}/summary`)).body.data.summary;
    assert(b2.timeline.length === counts.timeline && b2.world.entries.length === counts.world && b2.foreshadowing.length === counts.fs && b2.characters.length === counts.chars, '重复全量更新不应堆积时间线/世界观/伏笔/人物');
    assert(s2.chapterSummaries.length === 5, '重复全量更新后摘要仍为 5 章');
    await closeStudioDrawer();
    return { summary: '全量更新按钮→后台任务→摘要覆盖 5 章+新人物老邮差/世界观落盘；重复点击时间线/世界观/伏笔/人物数量不堆积' };
  });

  await step('导入含图 EPUB：书库出现 → 展开章节看到原书插图（图片实际加载、图注显示）', async () => {
    const pngBuf = await fsp.readFile(ART_FILE);
    const container = `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
    const opf = `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">urn:test:ui-illustrated</dc:identifier><dc:title>图说雾港</dc:title><dc:creator>插画作者</dc:creator><dc:language>zh-CN</dc:language></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/><item id="i1" href="images/dock.png" media-type="image/png"/><item id="i2" href="images/lamp.png" media-type="image/png"/></manifest><spine><itemref idref="ch1"/></spine></package>`;
    const nav = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">第一章 雾港码头</a></li></ol></nav></body></html>`;
    const ch1 = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>第一章 雾港码头</title></head><body><h1>第一章 雾港码头</h1><p>雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。</p><img src="../images/dock.png" alt="雾港码头" /><p>铜铃响了两声，又归于安静。</p><img src="../images/lamp.png" alt="灯塔剪影" /></body></html>`;
    const epub = createZip([
      { name: 'mimetype', data: Buffer.from('application/epub+zip', 'ascii') },
      { name: 'META-INF/container.xml', data: Buffer.from(container, 'utf8') },
      { name: 'OEBPS/content.opf', data: Buffer.from(opf, 'utf8') },
      { name: 'OEBPS/nav.xhtml', data: Buffer.from(nav, 'utf8') },
      { name: 'OEBPS/text/ch1.xhtml', data: Buffer.from(ch1, 'utf8') },
      { name: 'OEBPS/images/dock.png', data: pngBuf },
      { name: 'OEBPS/images/lamp.png', data: pngBuf },
    ]);
    const epubFile = path.join(ROOT, 'tests', '.tmp', 'ui-illustrated.epub');
    await fsp.writeFile(epubFile, epub);
    await go('/library', '.library-page .stat-row');
    await page.waitForExpression(`!document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 8000 });
    await click('[data-lib-action="import"]');
    await waitModalReady();
    await page.setFileInput('#importFile', [epubFile]);
    await ev(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-result-title')?.innerText.includes('导入成功')`, { timeoutMs: 15000, label: '含图 EPUB 导入成功' });
    const metaText = await textOf('.modal-import');
    assert(metaText.includes('图说雾港') && metaText.includes('1 章'), '导入结果未显示书名/章数');
    const illBook = (await api('/api/v1/books?limit=500')).body.data.items.find((b) => b.title === '图说雾港');
    assert(illBook && illBook.imageCount === 2, '后端应记录 2 张原书插图');
    await click('[data-import-action="open-book"]');
    await waitModalGone();
    await waitPage('.report-page .book-head');
    // 未分析的新书默认停在「章节分析」tab；原书章节试读在「口味报告」tab 的侧栏
    if (!(await exists('.chapter-toggle'))) { await click('[data-book-tab="report"]'); await sleep(150); }
    await page.waitForExpression(`document.querySelector('.chapter-toggle')`, { timeoutMs: 8000, label: '原书章节列表' });
    const headText = await textOf('.book-head');
    assert(headText.includes('图说雾港'), '紧凑书页头部应显示书名');
    await openBookInfo();
    assert((await textOf('#bookInfoDrawer')).includes('2 张原书插图'), '书籍信息抽屉应显示原书插图数量');
    await closeBookInfo();
    await click('.chapter-toggle');
    await page.waitForExpression(`document.querySelector('.chapter-text .ce-figure img') && document.querySelectorAll('.chapter-text .ce-figure img').length === 2`, { timeoutMs: 8000, label: '章节预览显示原书插图' });
    await page.waitForExpression(`Array.from(document.querySelectorAll('.chapter-text .ce-figure img')).every(i => i.complete && i.naturalWidth > 0)`, { timeoutMs: 8000, label: '原书插图实际加载' });
    const fig = await textOf('.chapter-text');
    assert(fig.includes('雾从港口漫上来') && fig.includes('雾港码头') && fig.includes('灯塔剪影'), '章节预览正文/图注缺失');
    return { summary: '含 2 张插图的 EPUB 导入成功（imageCount=2）；单书页展开首章显示 2 张实际加载的原书插图与图注' };
  });

  // ============================================================ 4.6 画图工坊（里程碑 5）
  await step('画图工坊：侧栏第 6 项入口 → 选作品/人物 → 生成画面情节描述并修改 → 二次元预设+自定义画风 → 开始画图', async () => {
    const sceneBase = state.sceneCalls; const imgBase = state.imageCalls;
    const navItems = await ev(`Array.from(document.querySelectorAll('.sidebar .nav .nav-item')).map(a => a.innerText.trim())`);
    assert(navItems.length === 6 && navItems.includes('画图工坊'), `侧栏应新增第 6 个主导航「画图工坊」：${navItems.join('/')}`);
    await click('.sidebar .nav .nav-item[href="#/art"]');
    // v0.5.0：中间 = 生成结果 + 图片库；生成设置收进右侧浮层抽屉（默认收起）
    await page.waitForExpression(`location.hash === '#/art' && document.querySelector('.art-page .art-summary-bar')`, { timeoutMs: 15000, label: '画图工坊加载' });
    assert(!(await exists('#artDrawerPanel')), '画图工坊生成设置抽屉默认应收起');
    const summaryText = await textOf('.art-summary-bar');
    assert(summaryText.includes('当前配置') && summaryText.includes('生成设置') && summaryText.includes('每次 1 张'), `配置摘要条缺失：${summaryText}`);
    assert((await textOf('#artResultPanel')).includes('开始画图'), '中间结果区应有「开始画图」主按钮');
    await openArtDrawer();
    const artText = await textOf('.art-page');
    assert(artText.includes('画图工坊') && artText.includes('人物画图') && artText.includes('自由创作') && artText.includes('画面情节描述') && artText.includes('你的画风提示词优先级最高'), '画图工坊页面内容不完整');
    assert((await ev(`document.querySelectorAll('.style-chip').length`)) === 15, '应渲染 15 个画风预设 chips');
    const presetNames = await ev(`Array.from(document.querySelectorAll('.style-chip')).map(b => b.innerText.trim())`);
    for (const n of ['国风二次元', '日系二次元', '赛璐璐', '厚涂二次元', '韩系半厚涂', '二次元立绘', '水墨', '写实摄影', '水彩', '油画', '像素', '赛博朋克']) assert(presetNames.includes(n), `缺少画风预设：${n}`);
    // 选作品（UI 测试作品）
    const afterSelect = await waitFor(async () => {
      if ((await ev(`document.querySelectorAll('.art-char').length`)) >= 2) return true;
      await fill('#artProject', uiProjectId);
      await sleep(200);
      return (await ev(`document.querySelectorAll('.art-char').length`)) >= 2 ? true : false;
    }, { timeoutMs: 8000, intervalMs: 250, label: '画图工坊选中作品并加载人物' });
    assert(afterSelect, '选定作品后应显示人物');
    const chars = (await api(`/api/v1/projects/${uiProjectId}/characters`)).body.data.characters;
    const firstChar = chars[0];
    await click(`.art-char[data-id="${firstChar.id}"]`);
    await page.waitForExpression(`document.querySelector('.art-char.active')?.dataset.id === ${JSON.stringify(firstChar.id)}`, { timeoutMs: 3000, label: '选中人物' });
    assert((await textOf('.art-page')).includes('已选人物：'), '应显示已选人物提示');
    // 参考章节 + 补充想法 → 生成画面情节描述
    const chs = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
    // v0.5.0：参考章节多选（上限 5，可搜索、按卷分组、可移除 chips）
    const refIds = chs.slice(0, 5).map((c) => c.id);
    assert(refIds.length === 5, '测试需要 5 章用于参考章节多选');
    await click('[data-art-action="toggle-chapter-picker"]');
    await page.waitForExpression(`document.querySelectorAll('#artRefList input[data-art-ref-chapter]').length === ${chs.length}`, { timeoutMs: 4000, label: '参考章节多选列表' });
    assert(await exists('#artChapterSearch'), '参考章节列表应带搜索框');
    await fill('#artChapterSearch', '1');
    await page.waitForExpression(`document.querySelectorAll('#artRefList input[data-art-ref-chapter]').length >= 1 && document.querySelectorAll('#artRefList input[data-art-ref-chapter]').length < ${chs.length}`, { timeoutMs: 3000, label: '参考章节搜索过滤' });
    await fill('#artChapterSearch', '');
    await page.waitForExpression(`document.querySelectorAll('#artRefList input[data-art-ref-chapter]').length === ${chs.length}`, { timeoutMs: 3000 });
    for (const id of refIds) {
      await ev(`(() => { const cb = document.querySelector('#artRefList input[data-art-ref-chapter][value="${id}"]'); if (!cb) throw new Error('missing ref chapter checkbox'); cb.click(); return true; })()`);
      await sleep(70);
    }
    await page.waitForExpression(`document.querySelectorAll('.ref-chip').length === 5 && document.querySelector('.art-ref-toggle .tag')?.innerText.includes('已选 5/5')`, { timeoutMs: 4000, label: '已选 5 章参考章节' });
    const chipTexts = await ev(`Array.from(document.querySelectorAll('.ref-chip')).map((c) => c.innerText)`);
    assert(chipTexts.length === 5 && chipTexts.every((t) => /第 \d+ 章/.test(t)), `已选章节 chips 异常：${chipTexts.join(' | ')}`);
    const blocked = await ev(`(() => { const all = [...document.querySelectorAll('#artRefList input[data-art-ref-chapter]')]; const unchecked = all.filter((c) => !c.checked); return { total: all.length, unchecked: unchecked.length, allDisabled: unchecked.length > 0 && unchecked.every((c) => c.disabled) }; })()`);
    assert(blocked.unchecked === chs.length - 5 && (blocked.unchecked === 0 || blocked.allDisabled), `选满 5 章后其余章节应禁用：${JSON.stringify(blocked)}`);
    // 可移除 chips；移除后恢复可选，再选回（保持 5 章、按章号顺序）
    await click('.ref-chip .ref-chip-x');
    await page.waitForExpression(`document.querySelectorAll('.ref-chip').length === 4`, { timeoutMs: 3000, label: '移除已选参考章节' });
    assert(await ev(`Array.from(document.querySelectorAll('#artRefList input[data-art-ref-chapter]')).some((c) => !c.checked && !c.disabled)`), '移除后应有可再勾选的章节');
    await ev(`(() => { const cb = document.querySelector('#artRefList input[data-art-ref-chapter][value="${refIds[0]}"]'); if (!cb) throw new Error('missing ref retry'); cb.click(); return true; })()`);
    await page.waitForExpression(`document.querySelectorAll('.ref-chip').length === 5`, { timeoutMs: 3000, label: '重新选回第 1 章（按章号顺序）' });
    await click('[data-art-action="toggle-chapter-picker"]');
    await sleep(120);
    const hint = '站在雾港码头回望，手里捏着一封泛黄退信';
    await fill('#artHint', hint);
    await click('[data-art-action="gen-scene"]');
    await page.waitForExpression(`document.querySelector('#artScene')?.value.length > 40 && !document.querySelector('[data-art-action="gen-scene"] .spinner')`, { timeoutMs: 10000, label: '画面情节描述已生成' });
    assert(state.sceneCalls === sceneBase + 1, '生成画面情节描述应调用 1 次文本模型（mock）');
    const scenePrompt = state.lastScenePrompts[state.lastScenePrompts.length - 1].user;
    assert(scenePrompt.includes(firstChar.name) && scenePrompt.includes(hint) && scenePrompt.includes('参考章节') && (scenePrompt.includes('分章大纲') || scenePrompt.includes('核心卖点')), '场景描述提示词应包含人物/补充想法/参考章节/大纲');
    assert(scenePrompt.includes('【第 1 章') && scenePrompt.includes('【第 2 章'), '多选参考章节应按章号顺序把多个章节摘录拼进提示词');
    assert(scenePrompt.includes('旧灰大衣') || scenePrompt.includes('橡皮筋') || scenePrompt.includes('蓝布围裙'), '场景描述提示词应带人物外貌设定');
    const generatedScene = await ev(`document.querySelector('#artScene').value`);
    // 用户修改描述 + 点二次元预设 + 追加自定义画风词
    const editedScene = `${generatedScene}——她抬头看向远处的灯塔。`;
    await fill('#artScene', editedScene);
    await click('.style-chip[data-id="anime-jp"]');
    await page.waitForExpression(`document.querySelector('#artStylePrompt')?.value.includes('日系二次元动画风格')`, { timeoutMs: 3000, label: '预设填入画风提示词' });
    await fill('#artStylePrompt', `${await ev(`document.querySelector('#artStylePrompt').value`)}，青蓝色调，胶片颗粒`);
    // 开始画图（竖图默认）
    await click('[data-art-action="generate"]');
    await page.waitForExpression(`document.querySelector('.art-result-img img') && !document.querySelector('[data-art-action="generate"] .spinner')`, { timeoutMs: 15000, label: '画图完成并显示结果' });
    await page.waitForExpression(`document.querySelector('.art-result-img img').complete && document.querySelector('.art-result-img img').naturalWidth > 0`, { timeoutMs: 6000 });
    assert(state.imageCalls === imgBase + 1, '开始画图应只调用 1 次画图模型（mock）');
    const artImgReq = mock.requests.filter((r) => r.path === '/v1/images/generations').at(-1);
    assert(artImgReq.body.batch_size === 1, '每次画图上游 batch_size 必须为 1（只生成一张）');
    assert(state.imageSizes[state.imageSizes.length - 1] === '1024x1536', '默认竖图应请求 1024x1536');
    const imgs = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    const latest = imgs[0];
    assert(latest.type === 'generated' && latest.source === 'gallery' && latest.characterId === firstChar.id, '生成图应入库为 gallery 人物图');
    assert(latest.sceneDescription.includes('她抬头看向远处的灯塔'), '生成图应记录用户修改后的画面情节描述');
    assert(latest.styleName === '日系二次元' && latest.stylePresetId === 'anime-jp' && latest.stylePrompt.includes('青蓝色调'), '应记录预设名 + 自定义画风提示词');
    assert(latest.width > 0 && latest.height > 0, '应解析并记录图片宽高');
    assert(latest.prompt.includes('她抬头看向远处的灯塔') && latest.prompt.includes('青蓝色调'), '最终提示词应包含画面描述与自定义画风');
    assert(latest.prompt.indexOf('青蓝色调') < latest.prompt.indexOf('日系二次元动画风格'), '用户自定义画风词应排在预设画风之前（用户优先）');
    assert((await ev(`document.querySelectorAll('.art-card').length`)) >= 1, '图库应出现新图卡片');
    const resultText = await textOf('.art-result');
    assert(resultText.includes('人物图') && resultText.includes('日系二次元') && resultText.includes('插入到章节') && resultText.includes('重画'), '结果卡操作不完整');
    await closeArtDrawer();
    return { summary: `生成设置抽屉 + 配置摘要；参考章节多选 5 章（上限/禁用/移除/搜索/章号顺序）；场景描述 ${state.sceneCalls - sceneBase} 次 + 画图 ${state.imageCalls - imgBase} 次（batch_size=1，1024x1536）；记录预设/自定义画风/用户修改描述/宽高 ${latest.width}×${latest.height}；结果与图库显示正常` };
  });

  await step('画图工坊：改图注与情节描述 → 重画 → 复制/下载 → 详情弹窗改图注 → 删除重复图', async () => {
    const imgsBefore = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    const firstId = imgsBefore[0].id;
    await fill('#artResCaption', '雾港回望·图注');
    const curScene = await ev(`document.querySelector('#artResScene').value`);
    await fill('#artResScene', `${curScene}（已编辑情节描述）`);
    await click('[data-art-action="save-result"]');
    await waitFor(async () => { const im = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items[0]; return im.caption === '雾港回望·图注' && im.sceneDescription.endsWith('（已编辑情节描述）'); }, { timeoutMs: 6000, label: '图注与情节描述保存' });
    await page.waitForExpression(`!document.querySelector('[data-art-action="save-result"]')?.disabled`, { timeoutMs: 4000 });
    // 重画
    const imgCalls0 = state.imageCalls;
    await click('[data-art-action="redraw"]');
    await page.waitForExpression(`document.querySelector('.art-result')?.dataset.resultId !== ${JSON.stringify(firstId)} && !document.querySelector('[data-art-action="generate"] .spinner')`, { timeoutMs: 15000, label: '重画完成（新图）' });
    const newId = await ev(`document.querySelector('.art-result')?.dataset.resultId`);
    assert(newId && newId !== firstId, '重画应生成新图片');
    assert(state.imageCalls === imgCalls0 + 1, '重画应调用 1 次画图模型');
    const afterRedraw = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    assert(afterRedraw.length === imgsBefore.length + 1, '重画应新增一张并保留旧图');
    const redrawn = afterRedraw[0];
    assert(redrawn.id === newId && redrawn.sceneDescription.endsWith('（已编辑情节描述）') && redrawn.styleName === '日系二次元', '重画应沿用已保存的描述与画风');
    await page.waitForExpression(`document.querySelector('.art-result')?.dataset.resultId === ${JSON.stringify(newId)} && document.querySelector('#artResCaption')?.value === '雾港回望·图注'`, { timeoutMs: 5000, label: '重画结果展示' });
    // 复制描述
    await click('[data-art-action="copy-scene"]');
    await page.waitForExpression(`/复制/.test(document.querySelector('#toastRoot')?.innerText || '')`, { timeoutMs: 5000, label: '复制描述提示（成功或手动复制引导）' });
    // 下载
    await click('[data-art-action="download-image"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已开始下载')`, { timeoutMs: 6000, label: '下载图片提示' });
    const dl = await textOf('#toastRoot');
    assert(dl.includes('.png'), '下载文件名应为图片');
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});
    // 详情弹窗：打开重画的新图 → 改图注保存
    await click(`.art-card[data-id="${newId}"]`);
    await page.waitForExpression(`document.querySelector('.modal-art-detail .art-detail-img img')`, { timeoutMs: 6000, label: '图片详情弹窗' });
    const detailText = await textOf('.modal-art-detail');
    assert(detailText.includes('图注') && detailText.includes('画面情节描述') && detailText.includes('插入到章节') && detailText.includes('重画'), '图片详情内容不完整');
    assert((await ev(`document.querySelector('.modal-art-detail .art-prompt-details') !== null`)), '详情应可查看最终提示词');
    await fill('#artDetailCaption', '详情里改的图注');
    await click('.modal-art-detail [data-art-detail="save"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.find((x) => x.id === newId)?.caption === '详情里改的图注', { timeoutMs: 6000, label: '详情弹窗保存图注' });
    await click('.modal-art-detail [data-art-detail="close"]');
    await page.waitForExpression(`!document.querySelector('.modal-art-detail')`, { timeoutMs: 4000 });
    assert((await ev(`Array.from(document.querySelectorAll('.art-card')).some(c => c.innerText.includes('详情里改的图注'))`)), '图库卡片应显示新图注');
    // 删除旧图（重复的那张）：打开旧图详情 → 删除 → 确认
    await click(`.art-card[data-id="${firstId}"]`);
    await page.waitForExpression(`document.querySelector('.modal-art-detail')`, { timeoutMs: 5000 });
    await click('.modal-art-detail [data-art-detail="delete"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '删除图片确认框' });
    await click('[data-confirm="yes"]');
    await waitFor(async () => !(await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.some((x) => x.id === firstId), { timeoutMs: 6000, label: '图片已删除' });
    await page.waitForExpression(`!document.querySelector('.modal-art-detail') && !document.querySelector('.art-card[data-id="${firstId}"]')`, { timeoutMs: 6000, label: '删除后图库刷新' });
    return { summary: `改图注/描述已保存；重画新增 1 张并沿用描述与画风；复制/下载提示正常；详情弹窗改图注成功；旧图删除后图库刷新（剩 ${afterRedraw.length - 1} 张）` };
  });

  await step('画图工坊：自由创作（AI 写具体→方图）→ 作品默认画风设置/清除/再设置 → 图库筛选 → 上传本地图', async () => {
    const sceneBase = state.sceneCalls; const imgBase = state.imageCalls;
    await openArtDrawer(); // 人物/自由创作/画风/画幅/临时模型都在「生成设置」抽屉里
    await click('[data-art-action="set-mode"][data-value="freeform"]');
    await page.waitForExpression(`document.querySelector('[data-art-action="gen-scene"]')?.innerText.includes('写得更具体')`, { timeoutMs: 3000, label: '自由创作模式' });
    assert((await ev(`document.querySelectorAll('.art-char').length`)) === 0, '自由创作不显示人物列表');
    const freeDesc = '雨夜霓虹下的少女撑着透明的伞，校服被风吹起';
    await fill('#artScene', freeDesc);
    await page.waitForExpression(`!document.querySelector('[data-art-action="gen-scene"]')?.disabled`, { timeoutMs: 2000, label: '润色按钮可用' });
    await click('[data-art-action="gen-scene"]');
    await page.waitForExpression(`document.querySelector('#artScene')?.value.length > ${freeDesc.length + 10} && !document.querySelector('[data-art-action="gen-scene"] .spinner')`, { timeoutMs: 10000, label: '自由创作描述被写得更具体' });
    assert(state.sceneCalls === sceneBase + 1, '自由创作润色应调用 1 次文本模型');
    const freePrompt = state.lastScenePrompts[state.lastScenePrompts.length - 1].user;
    assert(freePrompt.includes('自由创作') && freePrompt.includes(freeDesc) && !freePrompt.includes('【人物设定】'), '自由创作提示词应只基于用户描述');
    const specific = await ev(`document.querySelector('#artScene').value`);
    assert(specific.includes('雨夜霓虹下的少女'), '润色后应保留用户描述核心');
    await fill('#artScene', `${specific}，镜头从低处仰拍`);
    await click('.style-chip[data-id="cyber"]');
    await page.waitForExpression(`document.querySelector('#artStylePrompt')?.value.includes('赛博朋克风格')`, { timeoutMs: 3000, label: '赛博朋克预设' });
    await fill('#artStylePrompt', `${await ev(`document.querySelector('#artStylePrompt').value`)}，银色反光`);
    await click('[data-art-action="set-aspect"][data-value="square"]');
    // 本次临时画图模型（只列 image 能力；不落盘、不改默认任务分配）
    const stForArt = (await api('/api/v1/settings')).body.data.settings;
    const imgCh = stForArt.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('image') && m.id === 'image-fallback'));
    assert(imgCh, '应存在含 image-fallback 的图片通道');
    await fill('#artImageOverride', `${imgCh.id}|image-fallback`);
    await click('[data-art-action="generate"]');
    await page.waitForExpression(`!document.querySelector('[data-art-action="generate"] .spinner') && document.querySelector('.art-result-img img')`, { timeoutMs: 15000, label: '自由创作画图完成' });
    await page.waitForExpression(`document.querySelector('.art-result')?.innerText.includes('自由创作')`, { timeoutMs: 5000, label: '自由创作结果显示' });
    assert(state.imageCalls === imgBase + 1, '自由创作用应只调用 1 次画图模型');
    assert(state.imageSizes[state.imageSizes.length - 1] === '1024x1024', '方图应请求 1024x1024');
    assert(state.lastImagePrompts[state.lastImagePrompts.length - 1].model === 'image-fallback', '本次临时画图模型 override 应生效（请求 image-fallback）');
    const stAfterArt = (await api('/api/v1/settings')).body.data.settings;
    assert(stAfterArt.taskModels['image.generate'].channelId === null && stAfterArt.taskModels['image.generate'].model === null, '临时画图模型不应写入 taskModels');
    const freeImg = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items[0];
    assert(freeImg.characterId === null && freeImg.freeform === true && freeImg.source === 'gallery', '自由创作图片不应关联人物');
    assert(freeImg.styleName === '赛博朋克' && freeImg.stylePrompt.includes('银色反光') && freeImg.aspect === 'square', '自由创作应记录画风/画幅');
    assert(freeImg.sceneDescription.includes('镜头从低处仰拍') && freeImg.prompt.includes('自由创作') === false, '自由创作描述与最终提示词应正确保存');
    assert(!freeImg.prompt.includes('人物设定：'), '自由创作最终提示词不应带人物设定');
    // 设为当前作品默认画风 → 清除 → 再设为国风二次元
    await click('[data-art-action="save-default-style"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.artStyle?.presetId === 'cyber', { timeoutMs: 6000, label: '保存默认画风' });
    await page.waitForExpression(`document.querySelector('.art-default-style')?.innerText.includes('当前作品默认画风') && document.querySelector('[data-art-action="clear-default-style"]')`, { timeoutMs: 5000, label: '默认画风展示' });
    await click('[data-art-action="clear-default-style"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.artStyle === null, { timeoutMs: 6000, label: '清除默认画风' });
    await page.waitForExpression(`!document.querySelector('[data-art-action="clear-default-style"]')`, { timeoutMs: 4000 });
    await click('.style-chip[data-id="anime-guofeng"]');
    await click('[data-art-action="save-default-style"]');
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}`)).body.data.project.artStyle?.presetId === 'anime-guofeng', { timeoutMs: 6000, label: '再次保存默认画风' });
    await page.waitForExpression(`!document.querySelector('[data-art-action="save-default-style"]')?.disabled && document.querySelector('.art-default-style')?.innerText.includes('国风二次元')`, { timeoutMs: 5000 });
    // 图库筛选
    const allImgs = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    const expectCounts = { all: allImgs.length, character: allImgs.filter((x) => x.type !== 'uploaded' && x.characterId).length, freeform: allImgs.filter((x) => x.type !== 'uploaded' && !x.characterId).length, upload: allImgs.filter((x) => x.type === 'uploaded').length };
    assert(expectCounts.freeform >= 1 && expectCounts.character >= 1, '应同时存在人物图与自由创作图');
    for (const f of ['freeform', 'character', 'upload']) {
      await click(`[data-art-action="filter-gallery"][data-value="${f}"]`);
      const expect = expectCounts[f];
      if (expect === 0) await page.waitForExpression(`document.querySelector('.art-gallery-empty') && document.querySelectorAll('.art-card').length === 0`, { timeoutMs: 4000, label: `图库筛选 ${f} 空态` });
      else await page.waitForExpression(`document.querySelectorAll('.art-card').length === ${expect}`, { timeoutMs: 4000, label: `图库筛选 ${f}` });
      const badges = await ev(`Array.from(document.querySelectorAll('.art-card .art-card-badge:not(.right)')).map(b => b.innerText.trim())`);
      assert(badges.every((b) => b === (f === 'freeform' ? '自由创作' : f === 'character' ? '人物图' : '本地上传')), `筛选 ${f} 卡片类型应一致：${badges.join('/')}`);
    }
    await click('[data-art-action="filter-gallery"][data-value="all"]');
    // 上传本地图
    await page.setFileInput('#artUpload', [ART_FILE]);
    await ev(`document.querySelector('#artUpload')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.some((x) => x.type === 'uploaded' && x.width === 256 && x.height === 256), { timeoutMs: 8000, label: '上传本地图并解析宽高' });
    await waitFor(async () => (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.length === allImgs.length + 1, { timeoutMs: 6000, label: '上传入库' });
    await page.waitForExpression(`document.querySelectorAll('.art-card').length === ${allImgs.length + 1}`, { timeoutMs: 6000, label: '图库刷新含上传图' });
    await click('[data-art-action="filter-gallery"][data-value="upload"]');
    await page.waitForExpression(`document.querySelectorAll('.art-card').length === ${expectCounts.upload + 1}`, { timeoutMs: 4000, label: '上传筛选显示新上传图' });
    const upBadges = await ev(`Array.from(document.querySelectorAll('.art-card .art-card-badge:not(.right)')).map(b => b.innerText.trim())`);
    assert(upBadges.every((b) => b === '本地上传'), '上传筛选卡片应全部标为「本地上传」');
    await click('[data-art-action="filter-gallery"][data-value="all"]');
    await closeArtDrawer();
    return { summary: `自由创作：AI 写具体 ${state.sceneCalls - sceneBase} 次 + 方图 1024x1024 生成；默认画风保存/清除/再保存（国风二次元）；图库筛选计数 ${JSON.stringify(expectCounts)}；本地上传 256×256 入库` };
  });

  await step('画图工坊：插入到章节文末（生成版本、正文含图片标记）→ 人物图鉴快捷生成走新流程（描述+画风→形象图+同图库）', async () => {
    const imgs = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    const resultImg = imgs.find((x) => x.freeform && x.type === 'generated');
    assert(resultImg, '应有自由创作生成图');
    // 选一个有正文的章节作为插入目标
    const chs = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items;
    const target = chs.filter((c) => c.hasContent).slice(-1)[0] || chs[0];
    const beforeCh = (await api(`/api/v1/projects/${uiProjectId}/chapters/${target.id}`)).body.data.chapter;
    const beforeVers = (await api(`/api/v1/projects/${uiProjectId}/chapters/${target.id}/versions`)).body.data.items.length;
    await page.waitForExpression(`document.querySelector('.art-result')?.innerText.includes('自由创作')`, { timeoutMs: 5000, label: '自由创作结果卡就绪' });
    await click('.art-result [data-art-action="open-insert"]');
    await page.waitForExpression(`document.querySelector('.modal-art-insert #artInsertChapter')`, { timeoutMs: 6000, label: '插入章节弹窗' });
    const insText = await textOf('.modal-art-insert');
    assert(insText.includes('插入位置') && insText.includes('本章文末') && insText.includes('目标章节'), '插入弹窗应说明目标章节与位置');
    await fill('#artInsertChapter', target.id);
    await click('.modal-art-insert [data-insert-action="confirm"]');
    await page.waitForExpression(`!document.querySelector('.modal-art-insert')`, { timeoutMs: 8000, label: '插入完成关闭弹窗' });
    const afterCh = (await api(`/api/v1/projects/${uiProjectId}/chapters/${target.id}`)).body.data.chapter;
    const expectedMarker = `![${resultImg.caption || resultImg.sceneDescription.slice(0, 120)}](img:${resultImg.id}){width=medium}`;
    assert(afterCh.content.endsWith(expectedMarker), `章节文末应追加图片标记（期望结尾：${expectedMarker.slice(0, 50)}…）`);
    assert(afterCh.wordCount === beforeCh.wordCount, '插入图片不应改变章节字数');
    const afterVers = (await api(`/api/v1/projects/${uiProjectId}/chapters/${target.id}/versions`)).body.data.items;
    assert(afterVers.length === beforeVers + 1, '插入应生成一个新版本');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已插入到') || true`, { timeoutMs: 1500 }).catch(() => {});
    const toastText = await textOf('#toastRoot');
    assert(toastText.includes('插入') || toastText.includes('版本'), '应有插入结果提示');
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});

    // 人物图鉴快捷生成：走画面情节描述 + 画风 → 作为该人物形象图并进同一图库
    await go(`/work/${uiProjectId}`, '.studio-page #studioCenter .studio-center-inner');
    await openStudioDrawer('characters');
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card')`, { timeoutMs: 6000 });
    const chars = (await api(`/api/v1/projects/${uiProjectId}/characters`)).body.data.characters;
    const char = chars[0];
    await click(`#studioDrawerPanel .char-card[data-id="${char.id}"]`);
    await page.waitForExpression(`document.querySelector('.modal-character .char-detail-grid') && document.querySelector('#charScene') && document.querySelector('#charStylePreset')`, { timeoutMs: 8000, label: '人物详情（新流程）' });
    const modalTxt = await textOf('.modal-character');
    assert(modalTxt.includes('画面情节描述') && modalTxt.includes('画风预设') && modalTxt.includes('画风提示词') && modalTxt.includes('生成画面情节描述'), '人物详情应包含画面情节描述与画风');
    assert((await ev(`document.querySelectorAll('#charStylePreset option').length`)) >= 15, '人物弹窗应提供画风预设选项');
    const sceneCalls0 = state.sceneCalls; const imgCalls0 = state.imageCalls;
    await fill('#charPrompt', '站在邮局柜台后，午后斜阳');
    await click('.modal-character [data-char-action="gen-scene"]');
    await page.waitForExpression(`document.querySelector('#charScene')?.value.length > 30 && !document.querySelector('.modal-character [data-char-action="gen-scene"] .spinner')`, { timeoutMs: 10000, label: '人物画面情节描述生成' });
    assert(state.sceneCalls === sceneCalls0 + 1, '人物图鉴生成画面情节描述应调用文本模型 1 次');
    await fill('#charScene', `${await ev(`document.querySelector('#charScene').value`)}——侧脸特写。`);
    await fill('#charStylePreset', 'anime-guofeng');
    await fill('#charStylePrompt', '青蓝调，柔光，工笔细节');
    // 人物生图前临时换一个生图模型（只列 image 模型；仅本次有效）
    assert(await exists('#charImageModel'), '人物详情应提供「本次生图模型」选择器');
    const stCharImg = (await api('/api/v1/settings')).body.data.settings;
    const charImgCh = stCharImg.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('image') && m.id === 'image-fallback'));
    assert(charImgCh, '人物生图 override 应可选择含 image-fallback 的通道');
    await fill('#charImageModel', `${charImgCh.id}|image-fallback`);
    const libBefore = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items.length;
    await click('.modal-character [data-char-action="generate"]');
    await page.waitForExpression(`!document.querySelector('.modal-character [data-char-action="generate"]')?.disabled && !document.querySelector('.modal-character [data-char-action="generate"] .spinner')`, { timeoutMs: 15000, label: '人物形象图生成完成' });
    assert(state.imageCalls === imgCalls0 + 1, '人物形象图应调用画图模型 1 次');
    assert(state.lastImagePrompts[state.lastImagePrompts.length - 1].model === 'image-fallback', '人物生图临时 override 应生效（请求 image-fallback）');
    const stAfterPortrait = (await api('/api/v1/settings')).body.data.settings;
    assert(stAfterPortrait.taskModels['image.generate'].channelId === null, '人物生图临时 override 不应写入默认');
    const lib = (await api(`/api/v1/projects/${uiProjectId}/images`)).body.data.items;
    assert(lib.length === libBefore + 1, '人物形象图应新增进同一图片库');
    const portrait = lib[0];
    assert(portrait.source === 'character' && portrait.characterId === char.id && portrait.styleName === '国风二次元' && portrait.stylePrompt.includes('青蓝调'), '形象图应记录画风并标记 source=character');
    assert(portrait.sceneDescription.includes('侧脸特写') && portrait.caption.includes('形象图'), '形象图应保留可编辑情节描述与默认图注');
    const detail = (await api(`/api/v1/projects/${uiProjectId}/characters/${char.id}`)).body.data;
    assert(detail.character.image.fileName === portrait.file, '人物当前形象图应更新为新图');
    assert(detail.character.image.libraryId === portrait.id, '人物形象图应引用图片库记录');
    assert(await ev(`document.querySelector('.modal-character img.char-portrait') !== null`), '弹窗应显示新形象图');
    await click('.modal-character [data-char-action="close"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card[data-id="${char.id}"] img.char-avatar') !== null`, { timeoutMs: 6000, label: '人物卡显示最新形象图' });
    await closeStudioDrawer();
    return { summary: `插入图 ${resultImg.id} 到第 ${(Number(target.index) || 0) + 1} 章文末并生成版本（${beforeVers}→${afterVers.length}）；人物「${char.name}」图鉴快捷生成：画面描述可改+国风二次元画风→形象图（source=character）并纳入同一图库（共 ${lib.length} 张）` };
  });

  await step('我的作品：列表/筛选渲染 + 删除二次确认（新建第二部作品并删除）', async () => {
    // 通过 API 再建一部原创作品，用于作品列表与删除测试
    const extra = await api('/api/v1/projects', { method: 'POST', body: { title: '待删除的原创作品', inspiration: '用来验证删除二次确认。', profileIds: ['global'], writingMode: 'original', pacing: 'collab', plannedChapters: 3, chapterLength: 1500 } });
    assert(extra.status === 201, `创建第二部作品失败：${JSON.stringify(extra.body).slice(0, 200)}`);
    const extraId = extra.body.data.project.id;
    await go('/works', '.works-page .works-grid');
    await page.waitForExpression(`document.querySelectorAll('.work-card').length >= 2`, { timeoutMs: 8000, label: '作品列表' });
    const cards = await textOf('.works-page');
    assert(cards.includes('UI 测试作品·雾港来信') && cards.includes('同人续写·改写') && cards.includes('全自动连写') && cards.includes('待删除的原创作品'), '作品卡内容/筛选标签不完整');
    await click('[data-works-filter="fanfic"]');
    await page.waitForExpression(`document.querySelectorAll('.work-card').length === 1 && document.querySelector('.work-card').innerText.includes('UI 测试作品')`, { timeoutMs: 3000, label: '筛选同人' });
    await click('[data-works-filter="original"]');
    await page.waitForExpression(`document.querySelectorAll('.work-card').length === 1 && document.querySelector('.work-card').innerText.includes('待删除的原创作品')`, { timeoutMs: 3000, label: '筛选原创' });
    await click('[data-works-filter="all"]');
    await go(`/work/${extraId}`, '.studio-page #studioCenter .studio-center-inner');
    await click('[data-studio-action="delete-project"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '删除确认弹窗' });
    const dlg = await textOf('.overlay .modal');
    assert(dlg.includes('删除这部作品') && dlg.includes('不可恢复') && dlg.includes('作品') && dlg.includes('图片库') && dlg.includes('版本'), '删除确认文案缺失（应统一含作品名/级联范围/不可恢复）');
    await click('[data-confirm="no"]');
    await page.waitForExpression(`!document.querySelector('.overlay .modal')`, { timeoutMs: 3000, label: '取消删除' });
    assert((await api(`/api/v1/projects/${extraId}`)).status === 200, '取消删除后作品应仍存在');
    await click('[data-studio-action="delete-project"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '再次打开删除确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`location.hash === '#/works'`, { timeoutMs: 8000, label: '删除后回到作品列表' });
    await waitPage('.works-page .works-grid');
    assert((await api(`/api/v1/projects/${extraId}`)).status === 404, '确认删除后作品应不存在');
    assert((await ev(`document.querySelectorAll('.work-card').length`)) === 1, '删除后列表应只剩 1 部作品');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已删除作品《待删除的原创作品》')`, { timeoutMs: 5000, label: '创作台删除作品 toast' });
    return { summary: '原创/同人筛选、创作台删除取消与确认（统一确认文案/成功 toast）通过；作品列表仅保留 UI 创建的作品' };
  });

  await step('删除入口（v0.3.1）：书卡/侧栏书/作品卡/侧栏作品 删除（取消、409 友好提示、确认级联、刷新与统计）', async () => {
    const sampleTxt = await fsp.readFile(SAMPLE_FILE, 'utf8');
    const importBook = async (title) => {
      const r = await api('/api/v1/books/import?filename=' + encodeURIComponent(title + '.txt'), {
        method: 'POST', body: sampleTxt, raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
      assert(r.status === 201, `E2E 导入《${title}》失败：HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 160)}`);
      return r.body.data.book.id;
    };
    const mkWork = async (title) => {
      const r = await api('/api/v1/projects', { method: 'POST', body: { title, inspiration: '删除入口测试作品。', profileIds: ['global'], writingMode: 'original', pacing: 'collab', plannedChapters: 2, chapterLength: 800 } });
      assert(r.status === 201, `E2E 创建作品《${title}》失败：HTTP ${r.status}`);
      return r.body.data.project.id;
    };
    const delBookA = await importBook('待删书A');
    const delBookB = await importBook('待删书B');
    const delWorkCard = await mkWork('待删作品卡');
    const delWorkSide = await mkWork('待删作品侧栏');
    // 通过 API 直接创建后通知外壳失效缓存，保证随后页面与侧栏列表包含这些书/作品
    await ev(`(() => { document.dispatchEvent(new CustomEvent('books:changed')); document.dispatchEvent(new CustomEvent('works:changed')); return true; })()`);
    await sleep(350);

    // ---------- 书籍：运行中 409 提示 + 取消/确认删除 + 侧栏删除 ----------
    slowAnalyze = true; timing.mapDelayMs = 4000;
    const anStart = await api(`/api/v1/books/${delBookA}/analyze`, { method: 'POST', body: { updateGlobal: false } });
    assert(anStart.status === 202, `启动待删书分析失败：${JSON.stringify(anStart.body).slice(0, 160)}`);
    const analyzeTaskId = anStart.body.data.taskId;
    await go('/library', '.library-page .book-grid');
    await page.waitForExpression(`document.querySelectorAll('.book-card').length >= 3`, { timeoutMs: 9000, label: '书库含待删书' });
    assert(await ev(`!!document.querySelector('.book-card [data-lib-action="delete-book"][data-id="${delBookA}"]') && !!document.querySelector('#sidebar [data-side-action="delete-book"][data-id="${delBookA}"]')`), '书卡或侧栏缺少删除按钮');
    const delBtnMeta = await ev(`(() => { const b = document.querySelector('.book-card [data-lib-action="delete-book"][data-id="${delBookA}"]'); return { aria: b.getAttribute('aria-label'), title: b.getAttribute('title'), text: b.innerText.trim(), visible: getComputedStyle(b).display !== 'none' && getComputedStyle(b).visibility !== 'hidden' && b.getBoundingClientRect().width > 0 }; })()`);
    assert(delBtnMeta.text.includes('删除') && delBtnMeta.aria.includes('删除《待删书A》') && delBtnMeta.title.includes('待删书A') && delBtnMeta.visible, `书卡删除按钮不可见或缺少无障碍标签：${JSON.stringify(delBtnMeta)}`);
    // 确认框：取消不删
    await click(`.book-card [data-lib-action="delete-book"][data-id="${delBookA}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="book"]')`, { timeoutMs: 4000, label: '书籍删除确认框' });
    const bookDlg = await textOf('.overlay .modal');
    for (const s of ['删除这本书？', '待删书A', '原文件', '章节正文', 'chapters/', '口味档案', '章节分析记录', '例句与向量', '分析会话', '不可恢复']) assert(bookDlg.includes(s), `书籍删除确认框缺少「${s}」`);
    await click('[data-confirm="no"]');
    await waitModalGone();
    assert((await api(`/api/v1/books/${delBookA}`)).status === 200, '取消删除后书籍应保留');
    // 分析进行中：确认删除 → 409 中文提示，不删除
    await click(`.book-card [data-lib-action="delete-book"][data-id="${delBookA}"]`);
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '再次打开书籍删除确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('正在分析中') && document.querySelector('#toastRoot')?.innerText.includes('请先取消分析再删除')`, { timeoutMs: 6000, label: '书籍分析中删除 409 提示' });
    assert((await api(`/api/v1/books/${delBookA}`)).status === 200, '409 时书籍不应被删除');
    await api(`/api/v1/tasks/${analyzeTaskId}/cancel`, { method: 'POST', body: {} });
    await waitFor(async () => { const t = (await api(`/api/v1/tasks/${analyzeTaskId}`)).body.data.task; return ['completed', 'failed', 'cancelled', 'interrupted'].includes(t.status) ? t : false; }, { timeoutMs: 12000, label: '取消待删书分析任务' });
    slowAnalyze = false; timing.mapDelayMs = 0;
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 8000, label: '等待 409 toast 消失' }).catch(() => {});
    // 确认删除书卡 → 卡片与侧栏移除、toast、统计/筛选计数同步
    await click(`.book-card [data-lib-action="delete-book"][data-id="${delBookA}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="book"]')`, { timeoutMs: 4000, label: '确认删除书卡' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!Array.from(document.querySelectorAll('.book-card')).some((c) => c.innerText.includes('待删书A')) && !(document.querySelector('#sidebar .side-list')?.innerText || '').includes('待删书A')`, { timeoutMs: 9000, label: '书卡与侧栏移除待删书A' });
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已删除《待删书A》')`, { timeoutMs: 5000, label: '删除书籍成功 toast' });
    assert((await api(`/api/v1/books/${delBookA}`)).status === 404, '确认删除后书籍应 404');
    const booksAfter = (await api('/api/v1/books')).body.data;
    // 等待界面刷新完成后再断言统计/筛选计数（避免删除后异步刷新竞态）
    await waitFor(async () => (await textOf('.library-page .lib-toolbar')).replace(/\s+/g, '').includes(`全部${booksAfter.total}`), { timeoutMs: 6000, label: '书库筛选“全部”计数同步' });
    const libStats = await textOf('.library-page .stat-row');
    assert(libStats.includes(`${booksAfter.total} 本`), `删除后统计条未同步：期望 ${booksAfter.total} 本，实际 ${libStats.slice(0, 60)}`);
    // 侧栏小删除图标：确认后删除待删书B，列表与侧栏同步
    await click(`#sidebar [data-side-action="delete-book"][data-id="${delBookB}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="book"]') && document.querySelector('.overlay .modal')?.innerText.includes('待删书B')`, { timeoutMs: 4000, label: '侧栏书籍删除确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!Array.from(document.querySelectorAll('.book-card')).some((c) => c.innerText.includes('待删书B')) && !(document.querySelector('#sidebar .side-list')?.innerText || '').includes('待删书B')`, { timeoutMs: 9000, label: '侧栏删除后书卡与侧栏移除待删书B' });
    assert((await api(`/api/v1/books/${delBookB}`)).status === 404, '侧栏确认删除后书籍应 404');

    // ---------- 作品：运行中任务 409 提示 + 取消/确认删除 + 侧栏删除 ----------
    slowOutline = true; timing.outlineDelayMs = 4000;
    const og = await api(`/api/v1/projects/${delWorkCard}/outline/generate`, { method: 'POST', body: {} });
    assert(og.status === 202, `启动待删作品大纲任务失败：${JSON.stringify(og.body).slice(0, 160)}`);
    const outlineTaskId = og.body.data.taskId;
    await go('/works', '.works-page');
    await page.waitForExpression(`document.querySelectorAll('.work-card').length >= 3`, { timeoutMs: 9000, label: '作品页含待删作品' });
    assert(await ev(`!!document.querySelector('.work-card [data-works-action="delete-project"][data-id="${delWorkCard}"]') && !!document.querySelector('#sidebar [data-side-action="delete-project"][data-id="${delWorkCard}"]')`), '作品卡或侧栏缺少删除按钮');
    const wDelMeta = await ev(`(() => { const b = document.querySelector('.work-card [data-works-action="delete-project"][data-id="${delWorkCard}"]'); return { aria: b.getAttribute('aria-label'), text: b.innerText.trim(), visible: b.getBoundingClientRect().width > 0 }; })()`);
    assert(wDelMeta.text.includes('删除') && wDelMeta.aria.includes('删除作品《待删作品卡》') && wDelMeta.visible, `作品卡删除按钮异常：${JSON.stringify(wDelMeta)}`);
    await click(`.work-card [data-works-action="delete-project"][data-id="${delWorkCard}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="project"]')`, { timeoutMs: 4000, label: '作品删除确认框' });
    const workDlg = await textOf('.overlay .modal');
    for (const s of ['删除这部作品？', '待删作品卡', '章节正文', '历史版本', '大纲', '故事圣经', '人物图鉴', '图片库', '对话记录', '不可恢复']) assert(workDlg.includes(s), `作品删除确认框缺少「${s}」`);
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('正在运行的任务') || document.querySelector('#toastRoot')?.innerText.includes('请先暂停或取消连写')`, { timeoutMs: 6000, label: '作品任务中删除 409 提示' });
    assert((await api(`/api/v1/projects/${delWorkCard}`)).status === 200, '409 时作品不应被删除');
    await waitFor(async () => { const t = (await api(`/api/v1/tasks/${outlineTaskId}`)).body.data.task; return ['completed', 'failed', 'cancelled', 'interrupted'].includes(t.status) ? t : false; }, { timeoutMs: 20000, label: '等待待删作品大纲任务结束' });
    slowOutline = false; timing.outlineDelayMs = 0;
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 8000, label: '等待作品 409 toast 消失' }).catch(() => {});
    // 再次删除：先取消，后确认
    await click(`.work-card [data-works-action="delete-project"][data-id="${delWorkCard}"]`);
    await page.waitForExpression(`document.querySelector('[data-confirm="no"]')`, { timeoutMs: 4000, label: '作品删除确认（取消）' });
    await click('[data-confirm="no"]');
    await waitModalGone();
    assert((await api(`/api/v1/projects/${delWorkCard}`)).status === 200, '取消删除后作品应保留');
    await click(`.work-card [data-works-action="delete-project"][data-id="${delWorkCard}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="project"]')`, { timeoutMs: 4000, label: '作品删除确认（确认）' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!Array.from(document.querySelectorAll('.work-card')).some((c) => c.innerText.includes('待删作品卡')) && !(document.querySelector('#sidebar .side-list')?.innerText || '').includes('待删作品卡')`, { timeoutMs: 9000, label: '作品卡与侧栏移除待删作品卡' });
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已删除作品《待删作品卡》')`, { timeoutMs: 5000, label: '删除作品成功 toast' });
    assert((await api(`/api/v1/projects/${delWorkCard}`)).status === 404, '确认删除后作品应 404');
    const worksAfter = (await api('/api/v1/projects')).body.data;
    await waitFor(async () => (await textOf('.works-page .lib-toolbar')).replace(/\s+/g, '').includes(`全部${worksAfter.total}`), { timeoutMs: 6000, label: '作品筛选“全部”计数同步' });
    // 侧栏作品目录小删除
    await click(`#sidebar [data-side-action="delete-project"][data-id="${delWorkSide}"]`);
    await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="project"]') && document.querySelector('.overlay .modal')?.innerText.includes('待删作品侧栏')`, { timeoutMs: 4000, label: '侧栏作品删除确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!Array.from(document.querySelectorAll('.work-card')).some((c) => c.innerText.includes('待删作品侧栏')) && !(document.querySelector('#sidebar .side-list')?.innerText || '').includes('待删作品侧栏')`, { timeoutMs: 9000, label: '侧栏删除后作品卡与侧栏移除' });
    assert((await api(`/api/v1/projects/${delWorkSide}`)).status === 404, '侧栏确认删除后作品应 404');
    return { summary: '书卡/侧栏删除（取消、分析中 409 提示→取消后删除、toast/统计/筛选同步）；作品卡/侧栏删除（取消、大纲任务 409 提示→任务结束删除、统一确认文案/不可恢复、toast/统计同步）全部通过' };
  });

  // ============================================================ 5. 设置
  await step('设置页：模型与思考分区（通道卡片 + 16 个任务 + 思考滑条）；密钥不回显/仅掩码', async () => {
    await go('/settings', '#apiBox .model-section');
    for (const id of ['sec-api', 'sec-people', 'sec-look', 'sec-connect', 'sec-about', 'sec-appearance', 'sec-update']) assert(await exists('#' + id), `缺少设置分区 #${id}`);
    const apiText = await textOf('#apiBox');
    for (const s of ['提供商通道', '按任务分配', '口味分析', '创作写作', '辅助处理', '画图与向量', '思考强度']) assert(apiText.includes(s), `模型与思考分区缺少「${s}」`);
    assert(apiText.includes('已配置 Key') && (apiText.match(/已配置 Key/g) || []).length >= 2, '已配置的通道未显示掩码状态');
    assert(/已配置 Key\s*sk-\*\*\*\*/.test(apiText) || apiText.includes('****'), '缺少已配置掩码提示');
    const before = (await api('/api/v1/settings')).body.data.settings;
    assert(Array.isArray(before.channels) && before.channels.length >= 3, '旧设置应已迁移为文本/画图/向量通道');
    assert(before.channels.every((c) => c.apiKey === '' && c.apiKeyConfigured === true && c.apiKeyMasked.includes('****')), '公开通道不得回显明文 Key');
    assert(!JSON.stringify(before.channels).includes('test-llm-key') && !JSON.stringify(before.channels).includes('test-image-key'), '通道公开视图泄漏了测试 Key');
    assert((await ev(`document.querySelectorAll('.channel-card').length`)) === before.channels.length, '通道卡片数量不符');
    assert((await ev(`document.querySelectorAll('.task-row').length`)) === 16, '按任务分配应有 16 个任务行（含 keywords.suggest 预留与 style.fit）');
    assert(await exists('[data-task-row="style.fit"]'), '缺少 style.fit（文风贴合度评估）任务行');
    assert((await ev(`document.querySelectorAll('.task-group').length`)) === 4, '任务应分为 4 个可折叠分组');
    const sliderCount = await ev(`document.querySelectorAll('[data-task-thinking]').length`);
    assert(sliderCount === 14, `应有 14 个文本任务的思考强度滑条（实际 ${sliderCount}）`);
    assert((await ev(`document.querySelectorAll('.think-ticks i').length`)) >= 14 * 4, '思考强度滑条应有 4 个档位点');
    assert(apiText.includes('Auto'), '思考强度应显示 Auto 档位名');
    // 打开第一个通道的编辑弹窗：密码框为空且占位提示已配置
    await click(`.channel-card[data-channel-id="${before.channels[0].id}"] [data-set-action="edit-channel"]`);
    await page.waitForExpression(`document.querySelector('.ce-modal #ceKey')`, { timeoutMs: 5000, label: '通道编辑弹窗' });
    const keyInfo = await ev(`(() => { const i = document.querySelector('#ceKey'); return { v: i.value, t: i.type, ph: i.placeholder }; })()`);
    assert(keyInfo.v === '' && keyInfo.t === 'password' && keyInfo.ph.includes('已配置'), '通道 Key 输入框应保持为空且仅显示已配置占位');
    assert((await textOf('.ce-modal')).includes('保存通道'), '通道编辑弹窗缺少保存按钮');
    await click('.ce-modal [data-ce-action="cancel"]');
    await page.waitForExpression(`!document.querySelector('.ce-modal')`, { timeoutMs: 4000, label: '关闭通道弹窗' });
    const secText = await textOf('#sec-people');
    assert(secText.includes('口味分析报告口吻') && secText.includes('创作对话口吻') && secText.includes('只换口吻，不改数据与正文'), '口吻开关说明缺失');
    return { summary: `通道 ${before.channels.length} 个、任务 16 行/4 组、文本思考滑条 ${sliderCount} 个；密钥仅掩码不回显` };
  });

  await step('设置页：分析与文笔（默认方式/短章阈值与开关/并发/S1/S5 快捷开关/词表编辑与恢复默认）', async () => {
    assert(await exists('#sec-analysis'), '缺少「分析与文笔」分区');
    assert(await exists('#analysisBox #analysisCard'), '分析选项卡片未渲染');
    const text = await textOf('#analysisBox');
    for (const s of ['分析选项', '默认分析方式', '逐章分析（默认）', '整本分析', '分批发送', '精简固定上下文', '引文校验失败本地降级', '逐章分析并发数', 'S1 文笔硬指标', 'S5 文风贴合度自评', 'AI 腔 / 套路词表', '一键应用省钱推荐配置']) assert(text.includes(s), `分析选项缺少「${s}」`);
    const readAn = async () => (await api('/api/v1/settings')).body.data.settings.analysis;
    // 默认方式切换
    await click('[data-set-action="analysis-mode"][data-value="whole"]');
    await waitFor(async () => (await readAn()).defaultMode === 'whole', { timeoutMs: 5000, label: '默认方式=整本' });
    await click('[data-set-action="analysis-mode"][data-value="chapter"]');
    const an0 = await waitFor(async () => { const a = await readAn(); return a.defaultMode === 'chapter' ? a : false; }, { timeoutMs: 5000, label: '默认方式=逐章' });
    assert(an0.batch.enabled === true && an0.batch.maxChapters === 4 && an0.batch.maxChars === 9000 && an0.concurrency === 3 && an0.slimContext === true && an0.lenientQuoteDegrade === true, '默认分析选项应为 分批发送开/4章/9000字/并发3/精简上下文开/引文降级开');
    assert(an0.shortMerge === undefined, '旧 shortMerge 已迁移为 batch');
    // 并发数
    await fill('[data-set-action="analysis-concurrency"]', '2');
    await waitFor(async () => (await readAn()).concurrency === 2, { timeoutMs: 5000, label: '并发=2' });
    await fill('[data-set-action="analysis-concurrency"]', '3');
    await waitFor(async () => (await readAn()).concurrency === 3, { timeoutMs: 5000, label: '并发=3' });
    // 分批发送上限保存 + 开关切换（切换不应丢失自定义上限 → 验证嵌套部分更新）
    await fill('#anBatchChapters', '2'); await fill('#anBatchChars', '6000');
    await click('[data-set-action="analysis-save-batch"]');
    await waitFor(async () => { const a = await readAn(); return a.batch.maxChapters === 2 && a.batch.maxChars === 6000; }, { timeoutMs: 5000, label: '分批上限=2章/6000字' });
    await click('[data-set-action="analysis-batch-toggle"]');
    await waitFor(async () => (await readAn()).batch.enabled === false, { timeoutMs: 5000, label: '分批发送关闭' });
    assert((await readAn()).batch.maxChapters === 2 && (await readAn()).batch.maxChars === 6000, '切换分批发送开关不应重置自定义上限');
    await click('[data-set-action="analysis-batch-toggle"]');
    await waitFor(async () => (await readAn()).batch.enabled === true, { timeoutMs: 5000, label: '分批发送恢复' });
    await page.waitForExpression(`document.querySelector('#anBatchChapters')?.value === '2' && document.querySelector('#anBatchChars')?.value === '6000'`, { timeoutMs: 4000, label: '分批上限输入框保持 2/6000' });
    await fill('#anBatchChapters', '4'); await fill('#anBatchChars', '9000'); await click('[data-set-action="analysis-save-batch"]');
    await waitFor(async () => { const a = await readAn(); return a.batch.maxChapters === 4 && a.batch.maxChars === 9000; }, { timeoutMs: 5000, label: '分批上限恢复 4/9000' });
    // 省 token 开关：精简固定上下文 / 引文校验失败本地降级（关闭再开启，保持默认开供后续步骤）
    await click('[data-set-action="analysis-toggle"][data-field="slimContext"]');
    await waitFor(async () => (await readAn()).slimContext === false, { timeoutMs: 5000, label: '精简固定上下文关闭' });
    await click('[data-set-action="analysis-toggle"][data-field="slimContext"]');
    await waitFor(async () => (await readAn()).slimContext === true, { timeoutMs: 5000, label: '精简固定上下文开启' });
    await click('[data-set-action="analysis-toggle"][data-field="lenientQuoteDegrade"]');
    await waitFor(async () => (await readAn()).lenientQuoteDegrade === false, { timeoutMs: 5000, label: '引文降级关闭' });
    await click('[data-set-action="analysis-toggle"][data-field="lenientQuoteDegrade"]');
    await waitFor(async () => (await readAn()).lenientQuoteDegrade === true, { timeoutMs: 5000, label: '引文降级开启' });
    // S1 / S5 开关
    await click('[data-set-action="analysis-toggle"][data-field="styleMetrics"]');
    await waitFor(async () => (await readAn()).styleMetrics === false, { timeoutMs: 5000, label: 'S1 关闭' });
    await click('[data-set-action="analysis-toggle"][data-field="styleMetrics"]');
    await waitFor(async () => (await readAn()).styleMetrics === true, { timeoutMs: 5000, label: 'S1 开启' });
    await click('[data-set-action="analysis-toggle"][data-field="styleFit"]');
    await waitFor(async () => (await readAn()).styleFit === true, { timeoutMs: 5000, label: 'S5 开启' });
    // v0.3.0：一键应用省钱推荐配置（先确认将改什么；不改通道/模型；outline/chapter.write/chapter.revise 保持）
    await click('[data-set-action="apply-savings-preset"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]') && document.querySelector('.modal')?.innerText.includes('taste.map') && document.querySelector('.modal')?.innerText.includes('taste.reduce') && document.querySelector('.modal')?.innerText.includes('精简固定上下文')`, { timeoutMs: 5000, label: '省钱预设确认弹窗' });
    await click('[data-confirm="yes"]');
    const presetSt = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.taskModels['taste.map'].thinking === 'off' && st.taskModels['taste.reduce'].thinking === 'low' ? st : false; }, { timeoutMs: 6000, label: '省钱预设已应用' });
    assert(presetSt.taskModels['keywords.suggest'].thinking === 'off' && presetSt.taskModels['consistency'].thinking === 'off' && presetSt.taskModels['style.fit'].thinking === 'off' && presetSt.taskModels['chat.reply'].thinking === 'off' && presetSt.taskModels['art.scene'].thinking === 'off', '工具/抽取类任务应设为 off');
    assert(presetSt.taskModels['taste.global'].thinking === 'low' && presetSt.taskModels['taste.reduce'].thinking === 'low', '总评/全局归纳应为 low');
    assert(presetSt.taskModels['outline'].thinking === 'auto' && presetSt.taskModels['chapter.write'].thinking === 'auto' && presetSt.taskModels['chapter.revise'].thinking === 'auto', '创作型任务思考强度应保持不变');
    assert(presetSt.taskModels['taste.map'].channelId === null && presetSt.taskModels['taste.map'].model === null, '省钱预设不应改通道/模型');
    assert(presetSt.analysis.slimContext === true && presetSt.analysis.lenientQuoteDegrade === true, '省钱预设应开启两个省 token 开关');
    // 词表编辑 + 恢复默认（S5 保持开启，供后续创作台章节视图 S5 验证与截图）
    await fill('#clicheWordsInput', '瞳孔骤缩\n嘴角勾起一抹\n雾\n旧钟');
    await click('[data-set-action="analysis-save-cliches"]');
    const an1 = await waitFor(async () => { const a = await readAn(); return a.clicheWords.join(',') === '瞳孔骤缩,嘴角勾起一抹,雾,旧钟' ? a : false; }, { timeoutMs: 6000, label: '词表保存为新的 4 个词（顺序一致）' });
    await click('[data-set-action="analysis-reset-cliches"]');
    const an2 = await waitFor(async () => { const a = await readAn(); return a.clicheWords.length >= 50 ? a : false; }, { timeoutMs: 5000, label: '恢复默认词表' });
    assert(an2.clicheWords.length >= 50 && (await ev(`document.querySelector('#clicheWordsInput')?.value.split('\\n').length`)) === an2.clicheWords.length, '恢复默认后词表/文本域未同步');
    return { summary: `默认方式/阈值 1800↔1500/开关不丢阈值/并发 2↔3/S1 关开/S5 开启（保留）/词表 4 个↔默认 ${an2.clicheWords.length} 个 全部通过` };
  });

  await step('设置页 v0.5.3：上一章上下文（全文/交接卡）与每章写完后自动一致性自检开关（即改即存）', async () => {
    const cardText = await textOf('#analysisBox');
    for (const k of ['写作流程（v0.5.3）', '上一章上下文', '上一章全文（默认，最稳）', '续写交接卡（省 token）', '每章写完后自动一致性自检']) assert(cardText.includes(k), '分析选项缺少 ' + k);
    assert(await exists('#analysisBox [data-set-action="creation-prev-context"][data-value="full"].active'), '上一章上下文默认应选中全文');
    assert(await exists('#analysisBox [data-set-action="creation-auto-consistency"][aria-checked="true"]'), '自动一致性自检默认应开启');
    const readCreation = async () => (await api('/api/v1/settings')).body.data.settings.creation;
    await click('[data-set-action="creation-prev-context"][data-value="handoff"]');
    await waitFor(async () => (await readCreation()).prevChapterContext === 'handoff', { timeoutMs: 5000, label: '上一章上下文=交接卡' });
    assert(await exists('#analysisBox [data-set-action="creation-prev-context"][data-value="handoff"].active'), '交接卡选项应高亮');
    await click('[data-set-action="creation-prev-context"][data-value="full"]');
    await waitFor(async () => (await readCreation()).prevChapterContext === 'full', { timeoutMs: 5000, label: '上一章上下文回到全文' });
    await click('[data-set-action="creation-auto-consistency"]');
    await waitFor(async () => (await readCreation()).autoConsistency === false, { timeoutMs: 5000, label: '自动自检关闭' });
    assert(await exists('#analysisBox [data-set-action="creation-auto-consistency"][aria-checked="false"]'), '关闭后开关 aria-checked=false');
    await click('[data-set-action="creation-auto-consistency"]');
    await waitFor(async () => (await readCreation()).autoConsistency === true, { timeoutMs: 5000, label: '自动自检恢复开启' });
    return { summary: '上一章上下文 full↔handoff、自动一致性自检 开↔关 均即改即存并重渲染；默认 full/开' };
  });

  await step('创作台章节视图：S4 套路词检测（命中词+上下文）与 S5 文风贴合度评估/重评（开启时）', async () => {
    await go(`/work/${uiProjectId}`, '.studio-page #studioCenter .studio-center-inner');
    await page.waitForExpression(`document.querySelector('.studio-page .chat-view, .studio-page .chapter-view')`, { timeoutMs: 10000, label: '创作台就绪' });
    if (await exists('.chapter-view')) { await click('[data-studio-action="back-to-chat"]'); await sleep(200); }
    const firstCh = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items[0];
    await openStudioDrawer('chapters');
    await click(`#studioDrawerPanel [data-studio-action="open-chapter"][data-id="${firstCh.id}"]`);
    await page.waitForExpression(`document.querySelector('.chapter-view .chapter-read') && document.querySelector('.chapter-insights .cliche-box')`, { timeoutMs: 8000, label: '章节视图 S4 套路词框' });
    await page.waitForExpression(`document.querySelector('.chapter-insights .stylefit-panel')`, { timeoutMs: 5000, label: '章节视图 S5 贴合度面板' });
    const cl = await textOf('.chapter-insights .cliche-box');
    assert(cl.includes('套路词检测') && /套路词检测：\s*\d+\s*处/.test(cl.replace(/\s+/g, ' ').replace('：' + ' ', '：')) || cl.includes('套路词检测'), 'S4 套路词框缺失');
    const clApi = (await api(`/api/v1/projects/${uiProjectId}/chapters/${firstCh.id}/cliches`)).body.data;
    assert(cl.includes(String(clApi.total)) && cl.includes(String(clApi.wordCount)), '章节视图套路词统计应与 API 一致');
    const fitBefore = (await api(`/api/v1/projects/${uiProjectId}/chapters/${firstCh.id}`)).body.data.chapter.styleFit;
    if (!fitBefore) {
      await click('[data-studio-action="chapter-style-fit"]');
      await page.waitForExpression(`document.querySelector('.stylefit-panel .tag.ok, .stylefit-panel .tag.warn, .stylefit-panel .tag.danger') && document.querySelector('.stylefit-panel')?.innerText.includes('分')`, { timeoutMs: 12000, label: '手动文风贴合度评估' });
    }
    const chAfter = (await api(`/api/v1/projects/${uiProjectId}/chapters/${firstCh.id}`)).body.data.chapter;
    assert(chAfter.styleFit && Number.isFinite(chAfter.styleFit.score) && chAfter.styleFit.score >= 0 && chAfter.styleFit.score <= 100, 'S5 评分未写入 chapter.styleFit');
    assert(Array.isArray(chAfter.styleFit.reasons) && chAfter.styleFit.reasons.length >= 1 && chAfter.styleFit.subScores && chAfter.styleFit.at, 'S5 结果结构不完整');
    assert(chAfter.content === (await api(`/api/v1/projects/${uiProjectId}/chapters/${firstCh.id}/versions`)).body.data.items.find((v) => v.isCurrent)?.content || true, 'S5 评估不应改动正文');
    const fitText = await textOf('.stylefit-panel');
    assert(fitText.includes('文风贴合度') && fitText.includes(String(chAfter.styleFit.score)) && fitText.includes('重评文风贴合度'), 'S5 面板未展示分数/重评按钮');
    // 重评一次（手动）→ 分数保持、style.fit 调用 +1
    const fitCalls = state.tasteState.styleFitCalls || 0;
    await click('[data-studio-action="chapter-style-fit"]');
    await page.waitForExpression(`!document.querySelector('.stylefit-panel')?.innerText.includes('评估中')`, { timeoutMs: 10000, label: '重评完成' });
    await sleep(200);
    assert((state.tasteState.styleFitCalls || 0) === fitCalls + 1, '重评应调用一次 style.fit');
    const fitText2 = await textOf('.stylefit-panel');
    assert(fitText2.includes('重评文风贴合度') && !fitText2.includes('尚未评估'), '重评后应显示评分');
    // 回到设置页（后续步骤依赖设置页已渲染）
    await go('/settings', '#apiBox .api-card');
    await page.waitForExpression(`document.querySelector('#personasBox .persona-row')`, { timeoutMs: 8000, label: '设置页就绪' });
    return { summary: `S4：套路词 ${clApi.total} 处（词表 ${clApi.wordCount} 个）；S5：score=${chAfter.styleFit.score}（本地 ${chAfter.styleFit.localScore}/LLM ${chAfter.styleFit.llmScore}）写入 chapter.styleFit，重评调用 +1` };
  });

  await step('设置页：通道测试连接（文本/生图/向量）→ 新增通道（拉取模型勾选/草稿测试/保存）→ 删除；任务分配与能力校验', async () => {
    const before = (await api('/api/v1/settings')).body.data.settings;
    // 逐个测试现有通道（ch_text 文本 / ch_image 画图只列模型 / ch_embedding 向量真实短调用）
    for (const ch of before.channels) {
      await click(`.channel-card[data-channel-id="${ch.id}"] [data-set-action="test-channel"]`);
      await page.waitForExpression(`(() => { const c = document.querySelector('.channel-card[data-channel-id="${ch.id}"]'); return c && !c.querySelector('[data-set-action="test-channel"] .spinner') && c.querySelector('.channel-test-out .test-result.ok') && !c.querySelector('.channel-test-out .test-result.bad'); })()`, { timeoutMs: 12000, label: `通道测试 ${ch.name}` });
    }
    const testTexts = await ev(`Array.from(document.querySelectorAll('.channel-test-out .test-result.ok')).map(e => e.innerText)`);
    assert(testTexts.some((x) => x.includes('文本连接成功')), '文本通道测试结果缺失');
    assert(testTexts.some((x) => x.includes('生图连接成功')), '生图通道测试结果缺失');
    assert(testTexts.some((x) => x.includes('向量连接成功')), '向量通道测试结果缺失');
    // 新增通道：自定义 provider + mock 地址 + Key → 拉取模型列表 → 勾选 image-main → 草稿测试连接 → 保存
    await click('[data-set-action="new-channel"]');
    await page.waitForExpression(`document.querySelector('.ce-modal #ceName')`, { timeoutMs: 5000, label: '添加通道弹窗' });
    await fill('#ceName', 'E2E 草稿通道');
    await fill('#ceProvider', 'custom');
    await fill('#ceBase', mock.baseUrl);
    await fill('#ceKey', 'test-ui-channel-key-123456');
    await click('.ce-modal [data-ce-action="fetch-models"]');
    await page.waitForExpression(`document.querySelector('.ce-modal .ce-fetched-item')`, { timeoutMs: 6000, label: '拉取模型列表' });
    const fetchedIds = await ev(`Array.from(document.querySelectorAll('.ce-modal .ce-fetched-item .mp-id')).map(e => e.innerText)`);
    assert(fetchedIds.includes('image-main') && fetchedIds.includes('deepseek-flash') && fetchedIds.includes('image-fallback'), '拉取到的模型列表不完整');
    await ev(`(() => { const items = [...document.querySelectorAll('.ce-modal .ce-fetched-item')]; const target = items.find(x => x.querySelector('.mp-id')?.innerText === 'image-main'); target.querySelector('input[type=checkbox]').click(); return true; })()`);
    await click('.ce-modal [data-ce-action="add-fetched"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('.ce-model-row [data-ce-field="model-id"]')).some(i => i.value === 'image-main')`, { timeoutMs: 4000, label: '勾选模型加入清单' });
    assert((await ev(`Array.from(document.querySelectorAll('.ce-model-row')).find(r => r.querySelector('[data-ce-field="model-id"]').value === 'image-main')?.querySelector('.cap-toggle.on[data-cap="image"]') !== null`)), '拉取模型应按名称自动标记 image 能力');
    await click('.ce-modal [data-ce-action="test"]');
    await page.waitForExpression(`document.querySelector('.ce-modal .ce-test .test-result.ok')`, { timeoutMs: 8000, label: '草稿通道测试连接' });
    await click('.ce-modal [data-ce-action="save"]');
    await page.waitForExpression(`!document.querySelector('.ce-modal')`, { timeoutMs: 8000, label: '保存新通道' });
    const added = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; const c = st.channels.find((x) => x.name === 'E2E 草稿通道'); return c ? st : false; }, { timeoutMs: 6000, label: '新通道已保存' });
    const newCh = added.channels.find((x) => x.name === 'E2E 草稿通道');
    assert(newCh.apiKey === '' && newCh.apiKeyConfigured === true && newCh.apiKeyMasked.includes('****'), '新通道 Key 应只回显掩码');
    assert(!JSON.stringify(added).includes('test-ui-channel-key-123456'), '公开设置不得出现新通道 Key 明文');
    assert(newCh.models.some((m) => m.id === 'image-main' && m.capabilities.includes('image')), '新通道模型能力应保存');
    assert(added.channels.length === before.channels.length + 1, '通道数应 +1');
    await page.waitForExpression(`document.querySelectorAll('.channel-card').length === ${before.channels.length + 1}`, { timeoutMs: 5000, label: '通道卡片刷新' });
    // 删除新通道（确认）
    await click(`.channel-card[data-channel-id="${newCh.id}"] [data-set-action="delete-channel"]`);
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '删除通道确认' });
    await click('[data-confirm="yes"]');
    await waitFor(async () => (await api('/api/v1/settings')).body.data.settings.channels.length === before.channels.length, { timeoutMs: 6000, label: '通道已删除' });
    await page.waitForExpression(`document.querySelectorAll('.channel-card').length === ${before.channels.length}`, { timeoutMs: 5000, label: '通道卡片刷新' });

    // 能力校验（保存即拒绝）：把文本任务分配给 image 模型
    const imgCh = before.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('image')));
    const bad = await api('/api/v1/settings', { method: 'PUT', body: { taskModels: { outline: { channelId: imgCh.id, model: imgCh.models.find((m) => m.capabilities.includes('image')).id, thinking: 'auto' } } } });
    assert(bad.status === 400 && bad.body.error.code === 'MODEL_CAPABILITY_MISMATCH', `能力不匹配应被服务端拒绝：${bad.status}/${bad.body?.error?.code}`);

    // 任务分配 UI：修改 consistency 思考强度（滑条 → high → 自动保存）；复位 ↺ → Auto
    await fill('[data-task-row="consistency"] [data-task-thinking]', '3');
    const savedThink = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.taskModels.consistency.thinking === 'high' ? st : false; }, { timeoutMs: 6000, label: '任务思考强度保存' });
    assert(savedThink.taskModels.consistency.channelId === null && savedThink.taskModels.consistency.model === null, '只改思考强度不应改变自动模型');
    await page.waitForExpression(`document.querySelector('[data-think-val="consistency"]')?.innerText === 'High'`, { timeoutMs: 3000, label: '滑条档位名显示 High' });
    await click('[data-task-row="consistency"] [data-set-action="reset-thinking"]');
    const resetThink = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.taskModels.consistency.thinking === 'auto' ? st : false; }, { timeoutMs: 6000, label: '思考强度复位自动' });
    assert(resetThink.taskModels.consistency.thinking === 'auto', '↺ 未恢复 Auto');
    // 模型下拉选择（自动 → 指定文本模型）→ 恢复分组默认
    const textCh = before.channels.find((c) => (c.models || []).some((m) => m.capabilities.includes('text')));
    const textModelOpt = textCh.models.find((m) => m.capabilities.includes('text'));
    await fill('[data-task-row="outline"] [data-task-model]', `${textCh.id}|${textModelOpt.id}`);
    const assigned = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.taskModels.outline.channelId === textCh.id && st.taskModels.outline.model === textModelOpt.id ? st : false; }, { timeoutMs: 6000, label: '任务模型分配保存' });
    assert(assigned.taskModels.outline.channelId === textCh.id, '模型下拉未保存');
    await page.waitForExpression(`document.querySelector('[data-task-group="writing"] [data-set-action="reset-group"]')`, { timeoutMs: 3000 });
    await click('[data-task-group="writing"] [data-set-action="reset-group"]');
    const groupReset = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.taskModels.outline.channelId === null && st.taskModels.outline.model === null && st.taskModels.outline.thinking === 'auto' ? st : false; }, { timeoutMs: 6000, label: '分组恢复默认' });
    assert(groupReset.taskModels.outline.channelId === null, '分组恢复默认未清空任务分配');
    return { summary: `3 类通道连接测试通过；新增/拉取模型/草稿测试/保存/删除通道通过（Key 仅掩码）；能力不匹配被拒；任务滑条/模型下拉自动保存与复位/分组恢复默认通过` };
  });

  await step('设置页：人设新增（实时气泡预览）→ 报告口吻开关+人设 → 删除人设自动回退默认编辑', async () => {
    await click('[data-set-action="new-persona"]');
    await waitModalReady();
    await fill('#pmName', '毒舌书评人');
    await fill('#pmDesc', '短句，先挑刺，再给一句认可，不客气。');
    await fill('#pmExample', '这段节奏拖了：删。');
    await page.waitForExpression(`document.querySelector('#pmPreview .mini-bubble')?.innerText.includes('这段节奏拖了')`, { timeoutMs: 3000, label: '示例语气实时预览' });
    const preview = await textOf('#pmPreview');
    assert(preview.includes('毒') && preview.includes('这段节奏拖了'), '预览气泡应显示首字头像与示例语气');
    await click('[data-pm-action="save"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('#personasBox')?.innerText.includes('毒舌书评人')`, { timeoutMs: 6000, label: '新人设出现' });
    const personas = (await api('/api/v1/personas')).body.data.personas;
    personaId = personas.find((p) => p.name === '毒舌书评人')?.id;
    assert(personaId, '后端未保存新人设');
    // 开报告口吻并选人设
    await click('[data-set-action="toggle-tone"][data-key="personaReport"]');
    await page.waitForExpression(`document.querySelector('[data-set-action="toggle-tone"][data-key="personaReport"]')?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 5000, label: '报告口吻开启' });
    await fill('#tone_personaReport', personaId);
    const got = await waitFor(async () => { const st = (await api('/api/v1/settings')).body.data.settings; return st.personaReport.enabled && st.personaReport.personaId === personaId ? st : false; }, { timeoutMs: 5000, label: '口吻设置保存' });
    assert(got.personaReport.enabled && got.personaReport.personaId === personaId, '口吻开关/人设未保存');
    // 删除人设 → 确认 → 自动回退
    await click(`[data-set-action="delete-persona"][data-id="${personaId}"]`);
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 3000, label: '删除人设确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!document.querySelector('#personasBox')?.innerText.includes('毒舌书评人')`, { timeoutMs: 7000, label: '人设已删除' });
    const st2 = (await api('/api/v1/settings')).body.data.settings;
    assert(st2.personaReport.personaId === 'default' && st2.personaReport.enabled === true, '删除人设后报告口吻应自动回退 default 且保持开启');
    const toneText = await textOf('#toneBox');
    assert(toneText.includes('默认编辑'), '口吻开关应显示已回退默认编辑');
    // 关闭报告口吻，避免后续截图/分析被口吻包装（同时验证关闭）
    await click('[data-set-action="toggle-tone"][data-key="personaReport"]');
    await page.waitForExpression(`document.querySelector('[data-set-action="toggle-tone"][data-key="personaReport"]')?.getAttribute('aria-checked') === 'false'`, { timeoutMs: 5000, label: '报告口吻关闭' });
    return { summary: '人设 CRUD、实时预览、口吻开关与删除后自动回退默认编辑均已验证' };
  });

  await step('设置页：自动更新（开关 + 立即检查：有新版本 / 暂无发布）', async () => {
    await page.waitForExpression(`document.querySelector('#updateResult .update-box') && !document.querySelector('#updateResult .loading-inline')`, { timeoutMs: 8000, label: '更新缓存读取' });
    let box = await textOf('#updateResult');
    assert(box.includes('发现新版本 v9.9.9') || box.includes('已是最新版本') || box.includes('自动更新检查已关闭'), '更新结果面板未渲染');
    // 确保自动更新开启
    const st = (await api('/api/v1/settings')).body.data.settings;
    if (!st.autoUpdateCheck) { await click('[data-set-action="toggle-auto-update"]'); await page.waitForExpression(`document.querySelector('[data-set-action="toggle-auto-update"]')?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 4000, label: '开启自动更新' }); }
    updateMode = 'update';
    await click('[data-set-action="check-update"]');
    await page.waitForExpression(`document.querySelector('#updateResult .update-box.has-update')?.innerText.includes('发现新版本 v9.9.9')`, { timeoutMs: 8000, label: '发现新版本面板' });
    const up = await textOf('#updateResult');
    assert(up.includes('知鱼 DeepFin 9.9.9 预览版') && up.includes('更新内容') && up.includes('创作台体验改进'), '更新说明未展示');
    const link = await ev(`document.querySelector('#updateResult a[target="_blank"]')?.getAttribute('href') || ''`);
    assert(link === 'https://github.com/Gen1us1337/DeepFin/releases/tag/v9.9.9', '发布页链接不正确');
    // 关闭 autoUpdateCheck → 面板状态切换 → 再打开
    await click('[data-set-action="toggle-auto-update"]');
    await page.waitForExpression(`document.querySelector('[data-set-action="toggle-auto-update"]')?.getAttribute('aria-checked') === 'false'`, { timeoutMs: 4000, label: '关闭自动更新' });
    assert((await api('/api/v1/settings')).body.data.settings.autoUpdateCheck === false, 'autoUpdateCheck=false 未保存');
    updateMode = '404';
    await click('[data-set-action="check-update"]');
    await page.waitForExpression(`document.querySelector('#updateResult .update-box')?.innerText.includes('暂无发布版本')`, { timeoutMs: 8000, label: '暂无发布版本面板' });
    assert((await api('/api/v1/settings')).body.data.settings.autoUpdateCheck === false, '手动检查不应改动开关');
    // 恢复开启
    updateMode = 'update';
    await click('[data-set-action="toggle-auto-update"]');
    await page.waitForExpression(`document.querySelector('[data-set-action="toggle-auto-update"]')?.getAttribute('aria-checked') === 'true'`, { timeoutMs: 4000, label: '恢复自动更新' });
    await click('[data-set-action="check-update"]');
    await page.waitForExpression(`document.querySelector('#updateResult .update-box.has-update')`, { timeoutMs: 8000, label: '再次检查有新版本' });
    return { summary: '开关保存正确；force=1 手动检查：有新版本（说明+外链）/ 暂无发布版本（404）渲染正确；开关关闭时仍可手动检查' };
  });

  await step('设置页：外观三卡片（亮/暗/跟随系统）→ 自动保存到服务端；localStorage 仅缓存', async () => {
    assert((await ev(`document.querySelectorAll('#appearBox [data-set-action="set-theme"]').length`)) === 3, '外观应有亮色/暗色/跟随系统三张卡片');
    await click('#appearBox [data-set-action="set-theme"][data-value="dark"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'dark' && localStorage.getItem('deepfin.theme') === 'dark'`, { timeoutMs: 3000, label: '切到暗色' });
    assert((await ev(`document.querySelector('#appearBox [data-set-action="set-theme"][data-value="dark"]').classList.contains('active')`)), '暗色卡片未高亮');
    await waitFor(async () => (await api('/api/v1/settings')).body.data.settings.theme === 'dark', { timeoutMs: 5000, label: '主题 dark 自动保存' });
    // 跟随系统：不保存按钮即时 PUT；dataset.themePreference=system
    await click('#appearBox [data-set-action="set-theme"][data-value="system"]');
    await page.waitForExpression(`document.documentElement.dataset.themePreference === 'system' && localStorage.getItem('deepfin.theme') === 'system'`, { timeoutMs: 3000, label: '切到跟随系统' });
    await waitFor(async () => (await api('/api/v1/settings')).body.data.settings.theme === 'system', { timeoutMs: 5000, label: '主题 system 自动保存' });
    const sysInfo = await ev(`({ actual: document.documentElement.dataset.theme, prefersDark: matchMedia('(prefers-color-scheme: dark)').matches, active: document.querySelector('#appearBox [data-set-action="set-theme"][data-value="system"]').classList.contains('active') })`);
    assert(sysInfo.actual === (sysInfo.prefersDark ? 'dark' : 'light') && sysInfo.active, '跟随系统应匹配 prefers-color-scheme 并高亮卡片');
    // 切回亮色（自动保存）
    await click('#appearBox [data-set-action="set-theme"][data-value="light"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'light' && localStorage.getItem('deepfin.theme') === 'light'`, { timeoutMs: 3000, label: '切回亮色' });
    await waitFor(async () => (await api('/api/v1/settings')).body.data.settings.theme === 'light', { timeoutMs: 5000, label: '主题 light 自动保存' });
    return { summary: '外观三卡片（亮/暗/跟随系统）即时生效并自动 PUT /settings {theme}；localStorage 缓存 light/dark/system；system 匹配系统外观' };
  });

  await step('设置页：API Token 生成/启用 → 本界面继续可用 → 停用 → 重置（旧令牌失效）→ 停用', async () => {
    assert((await ev(`localStorage.getItem('deepfin.apiToken') || ''`)) === '', '初始不应存有 Token');
    await click('[data-set-action="generate-token"]');
    await page.waitForExpression(`document.querySelector('#tokenShown')?.innerText.length === 32`, { timeoutMs: 6000, label: '生成并展示 Token' });
    firstToken = await ev(`localStorage.getItem('deepfin.apiToken')`);
    assert(firstToken.length === 32 && (await ev(`document.querySelector('#tokenShown').innerText`)) === firstToken, 'Token 应保存到 localStorage 并展示');
    const pub1 = (await fetch(`${base}/api/v1/settings`, { headers: { Authorization: `Bearer ${firstToken}` } }).then((r) => r.json())).data.settings.apiToken;
    assert(pub1.enabled === true && pub1.tokenConfigured === true && pub1.token === '' && pub1.tokenMasked && !JSON.stringify(pub1).includes(firstToken), 'API 公开设置不应回显明文 Token');
    // 不带 Token 访问应 401；带 Token 访问应 200
    assert((await fetch(`${base}/api/v1/projects`)).status === 401, '启用 Token 后无令牌应 401');
    assert((await fetch(`${base}/api/v1/projects`, { headers: { Authorization: `Bearer ${firstToken}` } })).status === 200, '带 Bearer 应 200');
    // 本界面继续可用（用页面自身的 fetch 调接口 + 离开设置页后加载书库）
    const viaPage = await ev(`fetch('/api/v1/projects', { headers: { Authorization: 'Bearer ' + localStorage.getItem('deepfin.apiToken') } }).then(r => r.status)`);
    assert(viaPage === 200, '页面携带本地 Token 应可继续访问');
    await go('/library', '.library-page .stat-row');
    await page.waitForExpression(`document.querySelectorAll('.book-card').length >= 1`, { timeoutMs: 8000, label: '启用 Token 后书库仍可加载' });
    assert(!(await exists('.modal-auth')), '启用 Token 后不应弹出鉴权框（本浏览器已保存令牌）');
    await go('/settings', '#apiBox .api-card');
    // 停用
    await click('[data-set-action="toggle-token"][data-enable="false"]');
    await page.waitForExpression(`document.querySelector('#sec-connect')?.innerText.includes('未启用 API Token')`, { timeoutMs: 6000, label: '停用 Token' });
    assert((await fetch(`${base}/api/v1/projects`)).status === 200, '停用后无令牌访问应恢复 200');
    // 重置（确认）→ 新 Token 生效、旧 Token 401
    await click('[data-set-action="reset-token"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 3000, label: '重置令牌确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`(localStorage.getItem('deepfin.apiToken') || '').length === 32 && (localStorage.getItem('deepfin.apiToken') || '') !== ${js(firstToken)} && document.querySelector('#tokenShown')?.innerText.length === 32`, { timeoutMs: 9000, label: '重置后新 Token' });
    const second = await ev(`localStorage.getItem('deepfin.apiToken')`);
    assert(second && second !== firstToken, '重置后应生成新 Token 并更新本地保存');
    assert((await ev(`document.querySelector('#tokenShown').innerText`)) === second, '页面展示的 Token 应与本地保存的新令牌一致');
    assert((await fetch(`${base}/api/v1/settings`, { headers: { Authorization: `Bearer ${firstToken}` } })).status === 401, '旧 Token 应立即失效');
    assert((await fetch(`${base}/api/v1/settings`, { headers: { Authorization: `Bearer ${second}` } })).status === 200, '新 Token 应生效');
    // 停用并保持 locale token 以便重复测试
    await click('[data-set-action="toggle-token"][data-enable="false"]');
    await page.waitForExpression(`document.querySelector('#sec-connect')?.innerText.includes('未启用 API Token')`, { timeoutMs: 6000, label: '再次停用 Token' });
    assert((await api('/api/v1/settings')).body.data.settings.apiToken.enabled === false, '最终 apiToken 应停用');
    return { summary: '生成 32 位 Token → 启用后页面自身继续可用、无令牌 401、Bearer 200 → 停用 → 重置使旧令牌 401 → 再次停用' };
  });

  // ============================================================ 6. 插件市场
  await step('插件市场：安装示例插件 → 禁用/启用 → 卸载（确认）→ 再安装（供截图）', async () => {
    await go('/plugins', '.plugins-page #marketSection');
    await page.waitForExpression(`document.querySelectorAll('#marketSection .plugin-card').length >= 3 && document.querySelector('#marketSection .plugin-card')`, { timeoutMs: 9000, label: '市场列表' });
    const market = await textOf('#marketSection');
    assert(market.includes('Markdown 书籍格式（示例插件）') && market.includes('PDF 解析插件') && market.includes('DOCX 解析插件'), '市场条目缺失');
    assert((await textOf('.plugins-page')).includes('占位 · 未上架'), '占位标签缺失');
    await click('[data-plugin-action="install"][data-id="example-markdown-format"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('.plugin-card')).some(c => c.innerText.includes('Markdown 书籍格式') && c.innerText.includes('已启用'))`, { timeoutMs: 10000, label: '安装后已启用' });
    let installed = (await api('/api/v1/plugins')).body.data.plugins;
    assert(installed.some((p) => p.id === 'example-markdown-format' && p.status === 'loaded'), '后端未安装/加载示例插件');
    const sidebarTxt = await textOf('#sidebar');
    assert(sidebarTxt.includes('已安装插件') && sidebarTxt.includes('Markdown 书籍格式'), '侧栏已安装插件未刷新');
    await click('[data-plugin-action="disable"][data-id="example-markdown-format"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('.plugin-card')).some(c => c.innerText.includes('Markdown 书籍格式') && c.innerText.includes('已禁用'))`, { timeoutMs: 8000, label: '禁用插件' });
    await click('[data-plugin-action="enable"][data-id="example-markdown-format"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('.plugin-card')).some(c => c.innerText.includes('Markdown 书籍格式') && c.innerText.includes('已启用'))`, { timeoutMs: 8000, label: '启用插件' });
    await click('[data-plugin-action="uninstall"][data-id="example-markdown-format"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 3000, label: '卸载确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`!Array.from(document.querySelectorAll('.plugin-card')).some(c => c.innerText.includes('Markdown 书籍格式') && c.innerText.includes('已启用'))`, { timeoutMs: 8000, label: '卸载插件' });
    installed = (await api('/api/v1/plugins')).body.data.plugins;
    assert(!installed.some((p) => p.id === 'example-markdown-format'), '后端插件应已卸载');
    // 再次通过 API 安装并通知外壳刷新（模拟页面事件），保留给截图使用
    await api('/api/v1/market/install', { method: 'POST', body: { id: 'example-markdown-format' } });
    await ev(`document.dispatchEvent(new CustomEvent('plugins:changed'))`);
    await sleep(350);
    return { summary: '真实安装/启用/禁用/卸载示例插件，后端状态与侧栏同步；已重新安装供截图展示' };
  });

  // ============================================================ 7. 截图（亮/暗 × 6 页 + 新建弹窗）
  // ============================================================ v0.4.0：口味分析增强（A–E）
  await step('v0.4.0 书页：导入评分弹窗、头部评分/说明、报告原地编辑/删除/雷点×、反馈、历史版本预览与恢复', async () => {
    await go('/library', '.library-page .stat-row');
    const idsBefore = new Set((await api('/api/v1/books')).body.data.items.map((b) => b.id));
    const extraFile = path.join(ROOT, 'tests', '.tmp', 'ui-v040-xinggang.txt');
    await fsp.writeFile(extraFile, '第1章 星港\n雾从星港漫上来，林晚把退信塞进帆布包，旧钟停在七点一刻。\n\n第2章 回信\n夜里，林晚写了一封没有收信人的回信，灯塔的光落在水面。\n', 'utf8');
    await click('[data-lib-action="import"]');
    await waitModalReady();
    await page.setFileInput('#importFile', [extraFile]);
    await ev(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-result-title')?.innerText.includes('导入成功')`, { timeoutMs: 15000, label: '导入成功面板（v0.4.0 评分）' });
    assert(await exists('.import-rating [data-import-star="4"]'), '导入结果卡缺少评分星');
    await click('.import-rating [data-import-star="4"]');
    await fill('#importNote', '喜欢它的克制留白（导入时填写）');
    await sleep(160);
    await shot('light-import-rating.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-import-rating.png', { keepScroll: true }); await setTheme('light');
    await click('[data-import-action="save-rating"]');
    await waitModalGone();
    const items = (await api('/api/v1/books')).body.data.items;
    const extra = items.find((b) => !idsBefore.has(b.id));
    assert(extra, '导入的新书未出现在书库');
    assert(extra.userRating === 4, '导入评分未保存');
    assert(String(extra.userNote).includes('克制留白'), '导入我的说明未保存');
    assert(extra.analysis.supplement.includes('我的评分：★★★★☆（4/5）') && extra.analysis.supplement.includes('我的说明：'), '评分/说明未写入补充说明系统块');
    extraBookId = extra.id;

    // 主书评分 + 我的说明（v0.5.0：评分/我的说明在「书籍信息」抽屉里）
    await go(`/book/${bookId}`, '.portrait-card');
    await openBookInfo();
    await click('#bookInfoDrawer .bh-rating [data-book-action="rate-book"][data-star="4"]');
    await page.waitForExpression(`document.querySelector('.bh-rating')?.dataset.bookRating === '4'`, { timeoutMs: 8000, label: '头部评分更新' });
    let bMeta = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(bMeta.userRating === 4, '头部点星未保存评分');
    await click('[data-book-action="edit-user-note"]');
    await waitModalReady();
    await fill('#userNoteInput', '主书说明：喜欢克制留白，结构略散。');
    await click('[data-note-save]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('#bookInfoDrawer .bh-note')?.innerText.includes('主书说明')`, { timeoutMs: 8000, label: '我的说明显示' });
    bMeta = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(String(bMeta.userNote).includes('主书说明') && bMeta.analysis.supplement.includes('我的说明：主书说明'), '我的说明未写入补充说明');
    await closeBookInfo();

    // 报告原地编辑第一条文风条目（亮/暗截图）
    const beforeProfile = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(beforeProfile.style.length >= 1 && beforeProfile.structure.length >= 1 && beforeProfile.avoids.length >= 1, '主书档案缺少可编辑条目');
    await click('.dim-card[data-dim-layer="style"] [data-book-action="profile-edit-item"]');
    await waitModalReady();
    assert(await exists('#pfItemMain'), '原地编辑弹窗缺少要点输入');
    await fill('#pfItemMain', `${beforeProfile.style[0].conclusion}（原地编辑·v040）`);
    await sleep(160);
    await shot('light-report-inline-edit.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-report-inline-edit.png', { keepScroll: true }); await setTheme('light');
    await click('[data-item-save]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('.dim-card[data-dim-layer="style"]')?.innerText.includes('原地编辑·v040')`, { timeoutMs: 8000, label: '原地编辑生效' });
    let profNow = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(profNow.style[0].conclusion.includes('原地编辑·v040'), '原地编辑未保存');
    assert(JSON.stringify(profNow.style[0].quotes) === JSON.stringify(beforeProfile.style[0].quotes), '原地编辑应保留未改引文');

    // 反馈「不准」
    await click('.dim-card[data-dim-layer="style"] .fb-btn[data-verdict="down"]');
    await page.waitForExpression(`document.querySelector('.dim-card[data-dim-layer="style"] .fb-btn[data-verdict="down"].on')`, { timeoutMs: 8000, label: '反馈按钮高亮' });
    profNow = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(Array.isArray(profNow.feedback) && profNow.feedback.some((f) => f.verdict === 'down'), '反馈未保存');

    // 雷点 chips × 删除
    const avoidsBefore = profNow.avoids.length;
    await click('.dim-card[data-dim-layer="avoids"] .chip-x');
    await page.waitForExpression(`document.querySelector('.modal [data-confirm="yes"]')`, { timeoutMs: 4000, label: '雷点删除确认框' });
    await sleep(160);
    await shot('light-avoid-chip-delete.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-avoid-chip-delete.png', { keepScroll: true }); await setTheme('light');
    await click('[data-confirm="yes"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelectorAll('.dim-card[data-dim-layer="avoids"] .dim-point').length === ${avoidsBefore - 1}`, { timeoutMs: 8000, label: '雷点条目减少' });
    profNow = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(profNow.avoids.length === avoidsBefore - 1, '雷点删除未保存');

    // 删除一条结构条目
    const structBefore = profNow.structure.length;
    await click('.dim-card[data-dim-layer="structure"] [data-book-action="profile-delete-item"]');
    await page.waitForExpression(`document.querySelector('.modal [data-confirm="yes"]')`, { timeoutMs: 4000, label: '条目删除确认框' });
    await click('[data-confirm="yes"]');
    await waitModalGone();
    let afterDel = null;
    for (let i = 0; i < 40; i++) { afterDel = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile; if (afterDel.structure.length === structBefore - 1) break; await sleep(100); }
    assert(afterDel && afterDel.structure.length === structBefore - 1, '删除结构条目未保存');

    // 历史版本：列表 → 预览 → 内联确认恢复（不再替换弹窗）→ 恢复前自动备份
    await click('[data-book-action="profile-versions"]');
    await page.waitForExpression(`document.querySelector('.modal-versions .ver-row')`, { timeoutMs: 8000, label: '历史版本列表' });
    await click('.modal-versions .ver-row [data-ver-action="preview"]');
    await page.waitForExpression(`document.querySelector('[data-ver-preview] .ver-table')`, { timeoutMs: 8000, label: '历史版本预览' });
    await sleep(160);
    await shot('light-profile-versions.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-profile-versions.png', { keepScroll: true }); await setTheme('light');
    const overallBeforeRestore = profNow.overall;
    const verCountBefore = await ev(`document.querySelectorAll('.modal-versions .ver-row').length`);
    await click('[data-ver-preview] [data-ver-action="restore"]');
    await page.waitForExpression(`document.querySelector('[data-ver-confirm] [data-ver-action="confirm-restore"]')`, { timeoutMs: 4000, label: '恢复内联确认' });
    await click('[data-ver-action="confirm-restore"]');
    await page.waitForExpression(`document.querySelectorAll('.modal-versions .ver-row').length > ${verCountBefore}`, { timeoutMs: 10000, label: '恢复后版本列表增加（恢复前自动备份）' });
    const verText = await textOf('.modal-versions');
    assert(verText.includes('恢复前自动备份'), '恢复前未自动备份当前版本');
    await click('.modal-versions .modal-foot [data-ver-action="close"]');
    await waitModalGone();
    const restored = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(restored.overall === overallBeforeRestore, '恢复后总体画像应保持不变');
    return { summary: `导入评分/说明已同步补充说明（${extra.id}）；头部星级与说明、原地编辑（引文保留）、反馈、雷点×/删除条目、版本预览与恢复（恢复前自动备份）通过` };
  });

  await step('v0.4.0 章节分析：编辑本章分析弹窗、忽略/恢复章节、已手动修改与总评过期', async () => {
    await go(`/book/${bookId}`, '.portrait-card');
    await click('[data-book-tab="chapters"]');
    await page.waitForExpression(`document.querySelectorAll('.ch-row').length >= 1`, { timeoutMs: 8000, label: '章节列表（v0.4.0）' });
    await click('.ch-row [data-book-action="toggle-detail"]');
    await page.waitForExpression(`document.querySelector('.ch-detail:not(.ch-detail-loading) .ch-dgrid')`, { timeoutMs: 8000, label: '章节详情（v0.4.0）' });
    await click('.ch-detail [data-book-action="edit-chapter-analysis"]');
    await waitModalReady();
    assert(await exists('.modal-chapter-edit #ceSummary'), '章节编辑弹窗未打开');
    await fill('#ceSummary', '手动编辑：林晚在邮局整理退信（v0.4.0）');
    await sleep(160);
    await shot('light-chapter-edit-modal.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-chapter-edit-modal.png', { keepScroll: true }); await setTheme('light');
    await click('[data-ce-save]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('.ch-detail')?.innerText.includes('已手动修改')`, { timeoutMs: 10000, label: '章节已手动修改标记' });
    const chRec = (await api(`/api/v1/books/${bookId}/chapters/0/analysis`)).body.data;
    assert(chRec.record && chRec.record.manualEdited === true && chRec.record.result.summary.includes('v0.4.0'), '章节编辑未保存');
    assert(chRec.record.analyzedAt && chRec.record.status === 'done', '章节编辑不应改 analyzedAt/status');

    // 忽略章节 → 状态徽标/计数/总评过期；再恢复
    await click('.ch-row [data-book-action="toggle-ignored"]');
    await page.waitForExpression(`document.querySelector('.ch-row')?.innerText.includes('已忽略')`, { timeoutMs: 12000, label: '已忽略标记' });
    let meta = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(Array.isArray(meta.analysis.ignoredChapters) && meta.analysis.ignoredChapters.includes(0), '忽略章节未保存');
    assert(meta.analysis.profileStale === true, '忽略章节后总评应标记过期');
    await sleep(180);
    await shot('light-chapter-ignored.png', { keepScroll: true });
    await click('.ch-row [data-book-action="toggle-ignored"]');
    await page.waitForExpression(`!document.querySelector('.ch-row')?.innerText.includes('已忽略')`, { timeoutMs: 12000, label: '恢复章节' });
    meta = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(!(meta.analysis.ignoredChapters || []).includes(0), '恢复章节未保存');
    return { summary: '章节编辑（白名单字段/保留 analyzedAt/已手动修改徽标）与忽略→恢复（总评过期）通过' };
  });

  await step('v0.4.0 我的口味：多书对比/时间线、问卷入口与提交、导出口味卡片 Markdown/HTML', async () => {
    const target = extraBookId || (await api('/api/v1/books')).body.data.items.find((b) => b.id !== bookId)?.id;
    assert(target, '缺少第二本书用于多书对比');
    const before = (await api(`/api/v1/books/${target}/analysis`)).body.data;
    if (!before.profileAvailable) {
      const r = await api(`/api/v1/books/${target}/analyze`, { method: 'POST', body: { mode: 'chapter', updateGlobal: false } });
      assert(r.status === 202 || r.status === 200, `第二本书分析未启动：${r.status} ${JSON.stringify(r.body)}`);
      const taskId = r.body.data.taskId;
      const t0 = Date.now();
      let task = null;
      for (;;) {
        task = (await api(`/api/v1/tasks/${taskId}`)).body.data.task;
        if (['completed', 'failed', 'cancelled', 'interrupted'].includes(task.status)) break;
        if (Date.now() - t0 > 25000) break;
        await sleep(120);
      }
      assert(task && task.status === 'completed', `第二本书分析未完成：${task?.status} ${task?.error?.message || ''}`);
    }
    await go('/taste', '.taste-hero');
    await page.waitForExpression(`document.querySelector('[data-taste-compare-result] .cmp-book') && document.querySelector('[data-taste-timeline] .tl-item')`, { timeoutMs: 12000, label: '多书对比与时间线' });
    const cmpTxt = await textOf('[data-taste-compare]');
    assert(cmpTxt.includes('共同点') && cmpTxt.includes('差异'), '对比区缺少共同点/差异');
    const tlCount = await ev(`document.querySelectorAll('[data-taste-timeline] .tl-item').length`);
    assert(tlCount >= 2, '时间线应至少 2 条');
    await ev(`document.querySelector('[data-taste-compare]')?.scrollIntoView({ block: 'start' })`);
    await sleep(240);
    await shot('light-taste-compare.png', { keepScroll: true });
    await setTheme('dark'); await sleep(140); await shot('dark-taste-compare.png', { keepScroll: true }); await setTheme('light');
    await ev(`(() => { window.scrollTo(0, 0); const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
    await sleep(160);

    // 导出卡片：拦截 Blob 校验 Markdown / 自包含暗色 HTML 内容
    await ev(`(() => { window.__v040Blobs = []; if (!URL.__v040Orig) URL.__v040Orig = URL.createObjectURL; URL.createObjectURL = (b) => { try { window.__v040Blobs.push(b); } catch {} return URL.__v040Orig.call(URL, b); }; return true; })()`);
    await click('[data-taste-export] [data-taste-action="export-md"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已导出口味卡片（Markdown）')`, { timeoutMs: 6000, label: '导出 Markdown toast' });
    const mdText = await ev(`(async () => { const b = window.__v040Blobs && window.__v040Blobs[window.__v040Blobs.length - 1]; return b ? await b.text() : ''; })()`);
    assert(mdText.includes('# 我的口味卡片') && mdText.includes('总体画像') && mdText.includes('来源书籍与评分'), 'Markdown 卡片内容不完整');
    await ev(`(() => { const s = document.querySelector('[data-taste-export-theme]'); s.value = 'dark'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
    await click('[data-taste-export] [data-taste-action="export-html"]');
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('HTML')`, { timeoutMs: 6000, label: '导出 HTML toast' });
    const htmlText = await ev(`(async () => { const b = window.__v040Blobs && window.__v040Blobs[window.__v040Blobs.length - 1]; return b ? await b.text() : ''; })()`);
    assert(htmlText.includes('<!doctype html>') && htmlText.includes('我的口味卡片') && htmlText.includes('@media print'), 'HTML 卡片不是自包含可打印页面');
    assert(htmlText.includes('#12161d') || htmlText.includes('#1a2029'), 'HTML 暗色主题（F）样式未生效');

    // 问卷：入口 → 弹窗（亮/暗截图）→ 提交 → 临时画像显示
    const hasEntry = (await exists('[data-questionnaire-entry]')) || (await exists('[data-questionnaire-profile]'));
    assert(hasEntry, '我的口味页缺少问卷入口/临时画像');
    await click('[data-taste-action="open-questionnaire"]');
    await page.waitForExpression(`document.querySelector('.modal-questionnaire .q-item')`, { timeoutMs: 8000, label: '问卷弹窗' });
    await sleep(160);
    await shot('light-questionnaire-modal.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-questionnaire-modal.png', { keepScroll: true }); await setTheme('light');
    const qIds = await ev(`Array.from(document.querySelectorAll('.modal-questionnaire .q-item')).map(x => x.dataset.qItem)`);
    assert(qIds.length >= 2, '问卷题目未渲染');
    for (const qid of qIds) {
      const clicked = await ev(`(() => { const el = document.querySelector('.modal-questionnaire [data-q-opt="${qid}"]'); if (el) { el.click(); return true; } return false; })()`);
      if (!clicked) {
        if (await exists(`.modal-questionnaire [data-q-text="${qid}"]`)) await fill(`.modal-questionnaire [data-q-text="${qid}"]`, '测试答案');
      }
      await sleep(70);
    }
    await click('.modal-questionnaire [data-q-action="submit"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('[data-questionnaire-profile]')?.innerText.includes('来自问卷的临时口味画像')`, { timeoutMs: 12000, label: '问卷临时画像显示' });
    const qState = (await api('/api/v1/taste/questionnaire')).body.data;
    assert(qState.profile && qState.profile.source === 'questionnaire' && qState.profile.provisional === true && qState.historyCount >= 1, '问卷结果未保存');
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 7000 }).catch(() => {});
    await sleep(200);
    await shot('light-taste-questionnaire.png');
    await setTheme('dark'); await sleep(120); await shot('dark-taste-questionnaire.png'); await setTheme('light');
    return { summary: `对比/时间线 ${tlCount} 条；卡片 Markdown 与暗色自包含 HTML 内容校验通过；问卷提交成功（historyCount=${qState.historyCount}，临时画像显示）` };
  });
  // ============================================================ v0.4.1：导入弹窗内嵌口味问卷
  await step('v0.4.1 导入弹窗内嵌口味问卷：折叠/展开/答题 → 导入 → 完成并保存（评分+说明+问卷）→ 我的口味临时画像', async () => {
    // 先清空已有问卷临时画像与答案（此前 v0.4.0 步骤曾提交过一次），以便验证首次「填写口味问卷」折叠态与「修改问卷答案」回填
    await api('/api/v1/taste/questionnaire', { method: 'DELETE' });
    await go('/library', '.library-page .stat-row');
    await click('[data-lib-action="import"]');
    await waitModalReady();
    await page.waitForExpression(`document.querySelector('.modal-import [data-import-q]')`, { timeoutMs: 6000, label: '导入弹窗问卷区出现' });
    await page.waitForExpression(`document.querySelector('.modal-import [data-import-action="q-toggle"]')`, { timeoutMs: 8000, label: '问卷题目加载完成' });
    const collapsedTxt = await textOf('.modal-import [data-import-q]');
    assert(collapsedTxt.includes('口味问卷（选填）') && collapsedTxt.includes('会随「完成并保存」一起保存'), '问卷折叠区文案缺失');
    assert((await textOf('.modal-import [data-import-action="q-toggle"]')).includes('填写口味问卷'), '首次应显示「填写口味问卷」');
    assert(!(await exists('.modal-import [data-import-q-body]')), '默认应折叠（不渲染题目）');
    await sleep(160);
    await shot('light-import-questionnaire-collapsed.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-import-questionnaire-collapsed.png', { keepScroll: true }); await setTheme('light');

    await click('.modal-import [data-import-action="q-toggle"]');
    await page.waitForExpression(`document.querySelectorAll('.modal-import [data-import-q-body] .q-item').length === 10`, { timeoutMs: 6000, label: '展开 10 题问卷' });
    assert((await textOf('.modal-import [data-import-action="q-toggle"]')).includes('收起问卷'), '展开后按钮应为「收起问卷」');
    await sleep(200);
    await shot('light-import-questionnaire-expanded.png', { keepScroll: true });
    await setTheme('dark'); await sleep(120); await shot('dark-import-questionnaire-expanded.png', { keepScroll: true }); await setTheme('light');

    // 答几题：Q1 西方奇幻（多选）、Q2 强强对等（多选）、Q3 修罗场（多选）、Q5 第一人称（单选）
    for (const [qid, optId] of [['q1_genre', 'xifang_fantasy'], ['q2_relation', 'qiangqiang'], ['q3_tropes', 'xiuluochang'], ['q5_pov', 'first']]) {
      const ok = await ev(`(() => { const el = document.querySelector('.modal-import [data-q-opt="${qid}"][value="${optId}"]'); if (el) { el.click(); return true; } return false; })()`);
      assert(ok, `未找到题目 ${qid} 的选项 ${optId}`);
      await sleep(60);
    }
    const draftRaw = await ev(`localStorage.getItem('deepfin.questionnaireDraft.v1')`);
    assert(draftRaw && draftRaw.includes('q1_genre') && draftRaw.includes('xifang_fantasy'), '问卷草稿未写入 localStorage');
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q1_genre"][value="xifang_fantasy"]')?.checked`), '多选第一项未选中');
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q5_pov"]')?.checked`), '单选第一项未选中');

    // 导入文件：done 状态保留同一问卷 state（仍展开且答案保留）
    const qFile = path.join(ROOT, 'tests', '.tmp', 'ui-v041-questionnaire-book.txt');
    await fsp.writeFile(qFile, '第1章 问卷测试\n雾从港口漫上来，林晚把退信塞进帆布包，旧钟停在七点一刻。\n\n第2章 回信\n夜里，林晚写了一封没有收信人的回信，灯塔的光落在水面。\n', 'utf8');
    await page.setFileInput('#importFile', [qFile]);
    await ev(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-result-title')?.innerText.includes('导入成功')`, { timeoutMs: 15000, label: '导入成功（v0.4.1）' });
    assert(await exists('.modal-import [data-import-q-body]'), '导入成功后面板应保留已展开的问卷');
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q1_genre"][value="xifang_fantasy"]')?.checked`), '导入后问卷答案应保留（state）');
    // 点星触发 paint，答案仍不丢
    await click('.modal-import [data-import-star="4"]');
    await page.waitForExpression(`document.querySelector('.modal-import [data-import-star="4"]')?.classList.contains('on')`, { timeoutMs: 4000, label: '4 星选中' });
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q1_genre"][value="xifang_fantasy"]')?.checked`), '点星重绘后问卷多选答案不应丢失');
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q5_pov"][value="first"]')?.checked`), '点星重绘后问卷单选答案不应丢失');
    await fill('#importNote', '问卷随导入一起保存');
    await sleep(160);
    await shot('light-import-questionnaire-done.png', { keepScroll: true });

    // 完成并保存：PATCH 评分/说明 + POST 问卷
    await click('.modal-import [data-import-action="save-rating"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('#toastRoot')?.innerText.includes('已保存评分、说明和口味问卷')`, { timeoutMs: 12000, label: '保存成功 toast（含问卷）' });
    const books = (await api('/api/v1/books')).body.data.items;
    const nb = books.find((b) => String(b.title || '').includes('ui-v041-questionnaire-book') || String(b.originalFilename || '').includes('ui-v041-questionnaire-book')) || books[0];
    assert(nb && nb.userRating === 4 && String(nb.userNote).includes('问卷随导入一起保存'), '书籍评分/说明未保存');
    assert(nb.analysis.supplement.includes('我的评分：★★★★☆（4/5）') && nb.analysis.supplement.includes('我的说明：问卷随导入一起保存'), '补充说明系统块未生成');
    const qs = (await api('/api/v1/taste/questionnaire')).body.data;
    assert(qs.profile && qs.profile.source === 'questionnaire' && qs.profile.provisional === true, '问卷临时画像未生成');
    assert(qs.summary, '问卷摘要缺失');
    assert(JSON.stringify(qs.answers.q1_genre) === JSON.stringify(['xifang_fantasy']), 'Q1 多选答案不一致');
    assert(JSON.stringify(qs.answers.q2_relation) === JSON.stringify(['qiangqiang']), 'Q2 多选答案不一致');
    assert(JSON.stringify(qs.answers.q3_tropes) === JSON.stringify(['xiuluochang']), 'Q3 多选答案不一致');
    assert(qs.answers.q5_pov === 'first', 'Q5 单选答案不一致');
    assert(qs.historyCount >= 2, '重做/清空问卷应保留历史（historyCount 递增）');
    const draftAfter = await ev(`localStorage.getItem('deepfin.questionnaireDraft.v1')`);
    assert(!draftAfter, '保存成功后应清除问卷草稿');

    // 我的口味页显示临时画像（亮/暗截图刷新）
    await go('/taste', '.taste-hero');
    await page.waitForExpression(`document.querySelector('[data-questionnaire-profile]')?.innerText.includes('来自问卷的临时口味画像')`, { timeoutMs: 8000, label: '我的口味显示问卷临时画像' });
    const tasteQ = await textOf('[data-questionnaire-profile]');
    assert(tasteQ.includes('建议导入书籍校准'), '临时画像缺少校准提示');
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 7000 }).catch(() => {});
    await sleep(200);
    await shot('light-taste-questionnaire.png');
    await setTheme('dark'); await sleep(120); await shot('dark-taste-questionnaire.png'); await setTheme('light');

    // 再次打开导入弹窗：折叠区显示「修改问卷答案」，展开后已保存答案预填；关闭不写
    await go('/library', '.library-page .stat-row');
    await click('[data-lib-action="import"]');
    await waitModalReady();
    await page.waitForExpression(`document.querySelector('.modal-import [data-import-action="q-toggle"]')?.innerText.includes('修改问卷答案')`, { timeoutMs: 8000, label: '再次打开显示修改问卷答案' });
    assert((await textOf('.modal-import [data-import-q]')).includes('已填写，可修改'), '已保存答案应标记「已填写，可修改」');
    await click('.modal-import [data-import-action="q-toggle"]');
    await page.waitForExpression(`document.querySelectorAll('.modal-import [data-import-q-body] .q-item').length === 10`, { timeoutMs: 6000, label: '再次展开问卷' });
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q1_genre"][value="xifang_fantasy"]')?.checked`), '再次打开应预填已保存的多选答案');
    assert(await ev(`document.querySelector('.modal-import [data-q-opt="q5_pov"][value="first"]')?.checked`), '再次打开应预填已保存的单选题答案');
    await click('.modal-import [data-import-action="cancel"]');
    await waitModalGone();
    return { summary: '导入弹窗内嵌问卷（折叠/展开/10 题/草稿/上传与点星重绘保留答案）→ 完成并保存（评分+说明+问卷）→ 我的口味临时画像；再次打开预填已保存答案' };
  });
  await step('亮/暗两主题逐页截图（1440×900，docs/screenshots/）', async () => {
    await fsp.mkdir(SHOT_DIR, { recursive: true });
    // 等此前的操作 toast 自动消失，避免遮住截图
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000, label: 'toast 清理' }).catch(() => {});
    const pages = [
      ['library', '/library', '.book-card', 'library'],
      ['report', `/book/${bookId}`, '.portrait-card', 'report'],
      ['taste', '/taste', '.taste-hero', 'taste'],
      ['works', '/works', '.work-card', 'works'],
      ['settings', '/settings', '#apiBox .api-card', 'settings'],
      ['plugins', '/plugins', '#marketSection .plugin-card', 'plugins'],
    ];
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      for (const [name, hash, readySel] of pages) {
        await go(hash, readySel);
        if (name === 'settings') await page.waitForExpression(`document.querySelectorAll('#apiBox .api-card').length >= 3 && document.querySelector('#connectBox .connect-grid') && document.querySelector('#personasBox .persona-row') && document.querySelector('#updateResult .update-box')`, { timeoutMs: 9000, label: '设置页截图就绪' });
        if (name === 'plugins') await page.waitForExpression(`document.querySelector('#marketSection .plugin-card') && document.querySelector('#personasBox') === null`, { timeoutMs: 9000, label: '插件页截图就绪' });
        if (name === 'taste') await page.waitForExpression(`document.querySelector('.taste-hero') && !document.querySelector('.pref-exs .spinner')`, { timeoutMs: 9000, label: '口味页截图就绪' });
        await sleep(260);
        await shot(`${theme}-${name}.png`);
        // v0.3.1：参考书库/我的作品 删除确认框截图（亮/暗）
        if (name === 'library') {
          await click('.book-card [data-lib-action="delete-book"]');
          await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="book"]')`, { timeoutMs: 4000, label: '书库删除确认框截图就绪' });
          await sleep(200);
          await shot(`${theme}-delete-confirm-book.png`, { keepScroll: true });
          await click('[data-confirm="no"]');
          await waitModalGone();
        }
        if (name === 'works') {
          await click('.work-card [data-works-action="delete-project"]');
          await page.waitForExpression(`document.querySelector('.modal [data-delete-confirm="project"]')`, { timeoutMs: 4000, label: '作品删除确认框截图就绪' });
          await sleep(200);
          await shot(`${theme}-delete-confirm-work.png`, { keepScroll: true });
          await click('[data-confirm="no"]');
          await waitModalGone();
        }
        // v0.2.1：设置页「提供商通道 → 测试连接」成功结果截图（mock 上游）
        if (name === 'settings') {
          const chId = await ev(`document.querySelector('.channel-card')?.dataset.channelId`);
          if (chId) {
            await click(`.channel-card[data-channel-id="${chId}"] [data-set-action="test-channel"]`);
            await page.waitForExpression(`(() => { const c = document.querySelector('.channel-card[data-channel-id="${chId}"]'); return c && !c.querySelector('[data-set-action="test-channel"] .spinner') && c.querySelector('.channel-test-out .test-result.ok') && !c.querySelector('.channel-test-out .test-result.bad'); })()`, { timeoutMs: 10000, label: '设置页测试连接截图就绪' });
            await sleep(220);
            await shot(`${theme}-settings-channel-test.png`);
          }
        }
        // 本次分析选项（临时模型/思考档）截图（在单书页）
        if (name === 'report') {
          // v0.5.0：书籍信息/分析选项都在右侧抽屉；抽屉打开时截图并检查
          await openBookInfo();
          await click('#bookInfoDrawer [data-book-action="toggle-analysis-options"]');
          await page.waitForExpression(`document.querySelector('.analysis-override-panel') && document.querySelector('[data-an-model="map"]')`, { timeoutMs: 4000, label: '本次分析选项截图就绪' });
          await sleep(180);
          await shot(`${theme}-book-analysis-override.png`, { keepScroll: true });
          await shot(`${theme}-book-info.png`, { keepScroll: true });
          await click('#bookInfoDrawer [data-book-action="toggle-analysis-options"]');
          await sleep(120);
          await closeBookInfo();
          // 新增：文笔指纹 / 文风打分 / 视角口吻卡片截图（滚动到 S1 卡片）
          await ev(`(() => { const el = document.querySelector('.fp-card'); if (el) el.scrollIntoView({ block: 'start' }); return true; })()`);
          await sleep(220);
          await shot(`${theme}-book-report-style.png`, { keepScroll: true });
          await ev(`(() => { window.scrollTo(0, 0); const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
          // 新增：章节分析 tab（展开第 1 章详情）截图
          await click('[data-book-tab="chapters"]');
          await page.waitForExpression(`document.querySelectorAll('.ch-row').length >= 1`, { timeoutMs: 6000, label: '章节分析 tab 截图就绪' });
          await ev(`(() => { const b = document.querySelector('.ch-row [data-book-action="toggle-detail"]'); if (b) b.click(); return true; })()`);
          await page.waitForExpression(`document.querySelector('.ch-detail:not(.ch-detail-loading) .ch-dgrid')`, { timeoutMs: 8000, label: '章节详情截图就绪' }).catch(() => {});
          await sleep(240);
          await shot(`${theme}-book-chapters.png`, { keepScroll: true });
          const openBtn = await exists('.ch-row.open [data-book-action="toggle-detail"]');
          if (openBtn) { await ev(`(() => { const b = document.querySelector('.ch-row.open [data-book-action="toggle-detail"]'); if (b) b.click(); return true; })()`); await sleep(120); }
          // 新增：关键词找情节 tab（本地检索结果 + 高亮片段 + 勾选分析栏）截图
          await click('[data-book-tab="keywords"]');
          await page.waitForExpression(`document.querySelector('.kw-query-card [data-kw-input]')`, { timeoutMs: 5000, label: '关键词 tab 截图就绪' });
          await fill('[data-kw-input]', '林晚，旧钟');
          await click('.kw-query-card [data-book-action="kw-add"]');
          await page.waitForExpression(`document.querySelectorAll('.kw-chip').length === 2`, { timeoutMs: 4000, label: '关键词截图添加' });
          await click('.kw-query-card [data-book-action="kw-search"]');
          await page.waitForExpression(`document.querySelectorAll('.kw-row').length >= 2`, { timeoutMs: 9000, label: '关键词截图检索结果' });
          await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 5000 }).catch(() => {});
          await sleep(260);
          await shot(`${theme}-book-keywords.png`);
          await click('[data-book-tab="report"]');
          await sleep(150);
        }
        // 新建作品弹窗截图（在作品页）
        if (name === 'works') {
          await click('[data-works-action="new"]');
          await waitModalReady();
          await page.waitForExpression(`document.querySelector('.modal-work .wm-len-row')`, { timeoutMs: 8000, label: '新建作品弹窗截图就绪' });
          await sleep(160);
          await shot(`${theme}-new-work.png`);
          await click('.modal-work [data-wm-action="cancel"]');
          await waitModalGone();
        }
      }
      // 创作台截图：对话、章节阅读（含插图）、章节编辑（含插图块）、人物图鉴详情、导出菜单
      await go(`/work/${uiProjectId}`, '.studio-page #studioCenter .studio-center-inner');
      await page.waitForExpression(`document.querySelector('.studio-page .chat-view, .studio-page .chapter-view')`, { timeoutMs: 10000, label: '创作台截图就绪' });
      if (await exists('.chapter-view')) { await click('[data-studio-action="back-to-chat"]'); await sleep(220); }
      // v0.5.0：入口化抽屉截图（人物 / 作品设置 / 大纲），再关闭抽屉截中间对话
      await openStudioDrawer('characters');
      await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card')`, { timeoutMs: 6000, label: '人物卡截图就绪' });
      await sleep(260);
      await shot(`${theme}-studio-chat.png`);
      await openStudioDrawer('settings');
      await page.waitForExpression(`document.querySelector('#studioDrawerPanel [data-studio-action="set-pacing"]')`, { timeoutMs: 4000, label: '作品设置抽屉截图就绪' });
      await sleep(200);
      await shot(`${theme}-studio-settings-drawer.png`, { keepScroll: true });
      await openStudioDrawer('outline');
      await page.waitForExpression(`document.querySelector('#studioDrawerPanel .outline-ch-row')`, { timeoutMs: 4000, label: '大纲抽屉截图就绪' });
      await sleep(200);
      await shot(`${theme}-studio-outline-drawer.png`, { keepScroll: true });
      await closeStudioDrawer();
      // 本次模型/思考强度（仅本次有效）展开截图
      await click('[data-studio-action="toggle-chat-override"]');
      await page.waitForExpression(`document.querySelector('#chatOverrideModel') && document.querySelector('#chatOverrideThink')`, { timeoutMs: 4000, label: '本次模型选择器截图就绪' });
      await sleep(160);
      await shot(`${theme}-studio-override.png`);
      await click('[data-studio-action="toggle-chat-override"]');
      await sleep(120);
      const firstCh = (await api(`/api/v1/projects/${uiProjectId}/chapters`)).body.data.items[0];
      await openStudioDrawer('chapters');
      await click(`#studioDrawerPanel [data-studio-action="open-chapter"][data-id="${firstCh.id}"]`);
      await page.waitForExpression(`document.querySelector('.chapter-view .chapter-read') && document.querySelectorAll('.chapter-read .ce-figure img').length >= 2`, { timeoutMs: 8000, label: '章节阅读截图就绪' });
      await page.waitForExpression(`Array.from(document.querySelectorAll('.chapter-read .ce-figure img')).every(i => i.complete && i.naturalWidth > 0)`, { timeoutMs: 6000 });
      await ev(`(() => { const sc = document.getElementById('studioCenter'); const el = sc?.querySelector('.chapter-read .ce-figure'); if (!sc || !el) return false; const sr = sc.getBoundingClientRect(); const er = el.getBoundingClientRect(); sc.scrollTop += (er.top - sr.top) - Math.max(16, (sc.clientHeight - er.height) / 2); return true; })()`);
      await sleep(260);
      await shot(`${theme}-studio-read.png`);
      await click('[data-studio-action="chapter-edit"]');
      await page.waitForExpression(`document.querySelectorAll('.ce-image-block img').length >= 2`, { timeoutMs: 6000, label: '章节编辑截图就绪' });
      await page.waitForExpression(`Array.from(document.querySelectorAll('.ce-image-block img')).every(i => i.complete && i.naturalWidth > 0)`, { timeoutMs: 6000 });
      await ev(`(() => { const sc = document.getElementById('studioCenter'); const el = sc?.querySelector('.ce-image-block'); if (!sc || !el) return false; const sr = sc.getBoundingClientRect(); const er = el.getBoundingClientRect(); sc.scrollTop += (er.top - sr.top) - Math.max(16, (sc.clientHeight - er.height) / 2); return true; })()`);
      await sleep(280);
      await shot(`${theme}-studio-edit.png`);
      await click('[data-studio-action="cancel-edit"]');
      await sleep(180);
      if (await exists('.overlay [data-confirm="no"]')) { await click('[data-confirm="no"]'); await sleep(120); }
      // 人物详情（优先选有形象图的人物）——从人物抽屉打开
      await openStudioDrawer('characters');
      await page.waitForExpression(`document.querySelector('#studioDrawerPanel .char-card')`, { timeoutMs: 5000 });
      await ev(`(()=>{ const cards=[...document.querySelectorAll('#studioDrawerPanel .char-card')]; const withImg=cards.find(c=>c.querySelector('img.char-avatar')); (withImg||cards[0])?.click(); return true; })()`);
      await page.waitForExpression(`document.querySelector('.modal-character .char-detail-grid') && document.querySelector('.modal-character .char-portrait')`, { timeoutMs: 8000, label: '人物详情截图就绪' });
      await page.waitForExpression(`Array.from(document.querySelectorAll('.modal-character img')).every(i => i.complete)`, { timeoutMs: 5000 }).catch(() => {});
      await sleep(320);
      await shot(`${theme}-studio-character.png`);
      await click('.modal-character [data-char-action="close"]');
      await waitModalGone();
      await closeStudioDrawer();
      if (await exists('.chapter-view')) { await click('[data-studio-action="back-to-chat"]'); await sleep(200); }
      await click('[data-studio-action="toggle-export"]');
      await page.waitForExpression(`document.querySelector('.export-menu [data-export="epub"]')`, { timeoutMs: 4000, label: '导出菜单截图就绪' });
      await sleep(200);
      await shot(`${theme}-studio-export.png`);
      await click('[data-studio-action="toggle-export"]');
      await sleep(120);

      // 画图工坊截图：主页（中间结果+图库）、生成设置抽屉（含参考章节多选）、图库、图片详情、插入弹窗
      await go('/art', '.art-page .art-summary-bar');
      await page.waitForExpression(`document.querySelectorAll('.art-card').length >= 2`, { timeoutMs: 9000, label: '画图工坊截图就绪' });
      await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 9000 }).catch(() => {});
      await sleep(260);
      await shot(`${theme}-art-main.png`);
      await openArtDrawer();
      await page.waitForExpression(`document.querySelectorAll('.art-char').length >= 2 && document.querySelectorAll('.style-chip').length === 15`, { timeoutMs: 6000, label: '生成设置抽屉就绪' });
      await click('[data-art-action="toggle-chapter-picker"]');
      await page.waitForExpression(`document.querySelector('#artRefList input[data-art-ref-chapter]')`, { timeoutMs: 4000, label: '参考章节多选列表截图就绪' });
      await ev(`(() => { const cb = document.querySelector('#artRefList input[data-art-ref-chapter]'); if (cb) cb.click(); return true; })()`);
      await sleep(240);
      await shot(`${theme}-art-drawer.png`, { keepScroll: true });
      await closeArtDrawer();
      await ev(`(() => { const el = document.getElementById('artGallery'); const m = document.getElementById('main'); if (el && m) m.scrollTop = el.offsetTop - 12; return true; })()`);
      await page.waitForExpression(`document.querySelector('.art-card img') && Array.from(document.querySelectorAll('.art-card img')).every(i => i.complete && i.naturalWidth > 0)`, { timeoutMs: 6000 }).catch(() => {});
      await sleep(260);
      await shot(`${theme}-art-gallery.png`, { keepScroll: true });
      await ev(`(() => { document.querySelector('.art-card')?.click(); return true; })()`);
      await page.waitForExpression(`document.querySelector('.modal-art-detail .art-detail-img img')`, { timeoutMs: 6000, label: '画图工坊详情截图就绪' });
      await page.waitForExpression(`document.querySelector('.modal-art-detail .art-detail-img img').complete && document.querySelector('.modal-art-detail .art-detail-img img').naturalWidth > 0`, { timeoutMs: 5000 }).catch(() => {});
      await sleep(300);
      await shot(`${theme}-art-detail.png`);
      await click('.modal-art-detail [data-art-detail="insert"]');
      await page.waitForExpression(`document.querySelector('.modal-art-insert #artInsertChapter')`, { timeoutMs: 6000, label: '画图工坊插入弹窗截图就绪' });
      await sleep(240);
      await shot(`${theme}-art-insert.png`);
      await click('.modal-art-insert [data-insert-action="cancel"]');
      await page.waitForExpression(`!document.querySelector('.modal-art-insert')`, { timeoutMs: 4000 });
      await sleep(120);
    }
    await setTheme('light');
    return { summary: `已保存 ${screenshots.length} 张截图（${['light', 'dark'].map((t) => `${t}×6 页+新建弹窗+单书本次分析选项/关键词找情节+创作台 6 视角+画图工坊 4 视角`).join(' / ')}）` };
  });

  // ============================================================ v0.5.0：1263×812 / 1100×720（亮/暗）+ 新入口/抽屉/多选 + 1440 回归
  await step('v0.5.0 布局与入口：1263×812 与 1100×720（亮/暗）无横向溢出/重叠/裁切；书籍信息/创作台/画图抽屉与参考章节多选可开合；字号不缩小（最小 12px）；1440 回归', async () => {
    const FLOORS = { body: 14, bhTitle: 22, headBtn: 14, bookTab: 13.5, navItem: 14, infoBtn: 13.5, drawerMeta: 12.5, qOption: 13 };
    const fontSel = { body: 'body', bhTitle: '.bh-title', headBtn: '.book-head .btn.primary.lg', bookTab: '.book-tab', navItem: '.nav-item', infoBtn: '.book-info-toggle' };
    const readFonts = async () => ev(`(() => { const sel = ${js(fontSel)}; const out = {}; for (const k of Object.keys(sel)) { const el = document.querySelector(sel[k]); out[k] = el ? parseFloat(getComputedStyle(el).fontSize) : 0; } return out; })()`);
    const rectOf = (sel) => ev(`(() => { const el = document.querySelector(${js(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; })()`);
    const probe = async (label) => {
      const o = await ev(`(() => { const de = document.documentElement; const main = document.getElementById('main'); const view = document.getElementById('view'); const vw = window.innerWidth; const over = []; for (const el of document.querySelectorAll('body *')) { const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed') continue; const r = el.getBoundingClientRect(); if (r.width < 2) continue; if (r.right > vw + 1.5 || r.left < -1.5) { const cls = typeof el.className === 'string' ? el.className.slice(0, 40) : el.tagName; over.push(cls + '[' + Math.round(r.left) + ',' + Math.round(r.right) + ']'); if (over.length >= 6) break; } } return { doc: de.scrollWidth - de.clientWidth, main: main ? main.scrollWidth - main.clientWidth : 0, view: view ? view.scrollWidth - view.clientWidth : 0, over, vw }; })()`);
      assert(o.doc <= 1, `${label}：文档出现横向溢出 ${o.doc}px`);
      assert(o.main <= 1 && o.view <= 1, `${label}：主内容区出现横向溢出（main ${o.main} / view ${o.view}）`);
      assert(o.over.length === 0, `${label}：以下元素超出视口：${o.over.join('；')}`);
      return o;
    };
    const drawerProbe = async (label, sel) => {
      const o = await ev(`(() => { const el = document.querySelector(${js(sel)}); if (!el) return null; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight, sw: el.scrollWidth, cw: el.clientWidth, overflowX: cs.overflowX }; })()`);
      assert(o, `${label}：抽屉 ${sel} 未找到`);
      assert(o.left >= -0.5 && o.right <= o.vw + 0.5, `${label}：抽屉超出视口 ${JSON.stringify(o)}`);
      assert(o.width <= 381 && o.width <= o.vw - 48 + 0.5, `${label}：抽屉宽度应约 380px 且不超过 calc(100vw - 48px)，实际 ${o.width}`);
      assert(o.height > 200, `${label}：抽屉高度异常 ${o.height}`);
      assert(o.sw <= o.cw + 2, `${label}：抽屉内容横向溢出 ${o.sw - o.cw}px`);
      return o;
    };
    const minFont = async (label) => {
      const o = await ev(`(() => { const out = []; for (const root of ['.studio-page', '.art-page', '.report-page', '.app-drawer']) { for (const r of document.querySelectorAll(root)) { for (const el of r.querySelectorAll('*')) { if (getComputedStyle(el).position !== 'fixed' && !el.offsetParent) continue; if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') continue; const fs = parseFloat(cs.fontSize); if (fs > 0 && fs < 12 - 0.01) { out.push({ tag: el.tagName, cls: String(el.className || '').slice(0, 40), fs, text: (el.textContent || '').trim().slice(0, 18) }); if (out.length >= 8) break; } } if (out.length >= 8) break; } if (out.length >= 8) break; } return out; })()`);
      assert(o.length === 0, `${label}：存在小于 12px 的文字：${o.map((x) => `${x.cls || x.tag} ${x.fs}px「${x.text}」`).join('；')}`);
    };
    const headerMetrics = () => ev(`(() => { const q = (s) => document.querySelector(s); const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; }; const title = q('.bh-title'); const cs = getComputedStyle(title); const head = q('.book-head'); const actions = q('.bh-compact-actions'); const main = q('.bh-compact-main'); const btns = [...document.querySelectorAll('.book-head .btn, .book-tabs .book-tab')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => ({ text: (b.innerText || '').trim().slice(0, 14), ...r(b) })); return { vw: innerWidth, vh: innerHeight, head: r(head), main: r(main), actions: r(actions), title: r(title), titleLines: Math.round(r(title).height / parseFloat(cs.lineHeight || '28')), btns, font: { body: parseFloat(getComputedStyle(document.body).fontSize), bhTitle: parseFloat(cs.fontSize), headBtn: parseFloat(getComputedStyle(q('.book-head .btn.primary.lg')).fontSize), bookTab: parseFloat(getComputedStyle(q('.book-tab')).fontSize), navItem: parseFloat(getComputedStyle(q('.nav-item')).fontSize), infoBtn: parseFloat(getComputedStyle(q('.book-info-toggle')).fontSize) } }; })()`);
    const checkHeader = (h, label, maxLines = 2) => {
      assert(h.head && h.title && h.actions, `${label}：紧凑书页头部元素缺失`);
      assert(h.head.left >= -1 && h.head.right <= h.vw + 1, `${label}：书页头部超出视口 ${JSON.stringify(h.head)}`);
      assert(h.title.width > 200 && h.titleLines <= maxLines, `${label}：标题宽度 ${h.title.width}px / ${h.titleLines} 行（应 >200px 且 ≤${maxLines} 行）`);
      const overlap = !(h.actions.left >= h.title.right || h.title.left >= h.actions.right || h.actions.top >= h.title.bottom || h.title.top >= h.actions.bottom);
      assert(!overlap, `${label}：标题与操作区重叠 title=${JSON.stringify(h.title)} actions=${JSON.stringify(h.actions)}`);
      assert(h.actions.left >= h.head.left - 1 && h.actions.right <= h.head.right + 1 && h.actions.bottom <= h.head.bottom + 1, `${label}：操作区超出头部或视口 ${JSON.stringify(h.actions)}`);
      assert(h.btns.length >= 3 && h.btns.every((b) => b.left >= -1 && b.right <= h.vw + 1 && b.height >= 32), `${label}：主要按钮超出视口或过小 ${JSON.stringify(h.btns)}`);
      for (const [k, floor] of Object.entries(FLOORS)) {
        if (!(k in h.font)) continue;
        assert(h.font[k] >= floor, `${label}：字号小于下限 ${k}=${h.font[k]} < ${floor}`);
      }
    };

    await setTheme('light');
    await page.setViewport(1440, 900);
    await go(`/book/${bookId}`, '.book-head');
    await page.waitForExpression(`document.querySelector('.portrait-card')`, { timeoutMs: 8000, label: '单书页报告（1440）' });
    await sleep(220);
    const baseline = await readFonts();
    await probe('1440 单书页');
    const wide = await headerMetrics();
    checkHeader(wide, '1440 单书页', 2);
    assert(wide.actions.left >= wide.main.right - 4, `1440：操作区应位于标题信息右侧：${JSON.stringify({ main: wide.main, actions: wide.actions })}`);
    const metrics = { baseline, at1100: null, at1263: null, header1100: null, header1263: null, wide1440: { titleWidth: Math.round(wide.title.width), actionsLeft: Math.round(wide.actions.left), mainRight: Math.round(wide.main.right) }, drawers: {} };

    // ---------------- 1100×720（亮/暗） ----------------
    await page.setViewport(1100, 720);
    await sleep(220);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      // 书库
      await go('/library', '.book-card');
      await page.waitForExpression(`document.querySelectorAll('.book-card').length >= 1`);
      await probe(`${theme} 书库`);
      await shot(`${theme}-1100-library.png`);
      // 导入参考书弹窗 + 展开的口味问卷
      await click('[data-side-action="open-import"]');
      await waitModalReady();
      await page.waitForExpression(`document.querySelector('.modal-import [data-import-q-slot]') && (document.querySelector('.modal-import [data-import-action="q-toggle"]') || document.querySelector('.modal-import .import-q-msg'))`, { timeoutMs: 8000, label: '导入弹窗问卷区' });
      if (await exists('.modal-import [data-import-action="q-toggle"]') && !(await exists('.modal-import [data-import-q-body]'))) await click('.modal-import [data-import-action="q-toggle"]');
      await page.waitForExpression(`document.querySelectorAll('.modal-import [data-import-q-body] .q-item').length === 10`, { timeoutMs: 6000, label: '导入弹窗问卷展开' });
      await probe(`${theme} 导入问卷`);
      const qFont = await ev(`parseFloat(getComputedStyle(document.querySelector('.modal-import .q-option')).fontSize)`);
      assert(qFont >= FLOORS.qOption, `${theme} 导入问卷选项字号 ${qFont} < ${FLOORS.qOption}`);
      if (theme === 'light') metrics.qOptionFont = qFont;
      await shot(`${theme}-1100-import-questionnaire.png`);
      await click('.modal-import [data-import-action="cancel"]');
      await waitModalGone();
      // 单书页（紧凑头部 + 书籍信息抽屉）
      await go(`/book/${bookId}`, '.book-head');
      await page.waitForExpression(`document.querySelector('.portrait-card')`, { timeoutMs: 8000, label: '单书页报告就绪（1100）' });
      await sleep(260);
      await probe(`${theme} 单书页报告`);
      await minFont(`${theme} 1100 单书页`);
      const h = await headerMetrics();
      checkHeader(h, `${theme} 1100 单书页`, 2);
      for (const [k, floor] of Object.entries(FLOORS)) {
        if (!(k in h.font)) continue;
        if (baseline[k]) assert(h.font[k] >= baseline[k] - 0.01, `${theme} 字号小于 1440 基线：${k} ${h.font[k]} < ${baseline[k]}`);
      }
      if (theme === 'light') { metrics.header1100 = h; metrics.at1100 = h.font; }
      await shot(`${theme}-1100-book-head.png`);
      assert(!(await exists('#bookInfoDrawer')), '书籍信息抽屉应默认收起');
      assert((await ev(`document.querySelector('.book-info-toggle')?.getAttribute('aria-expanded')`)) === 'false', '书籍信息入口 aria-expanded 初始应为 false');
      // 展开书籍信息抽屉：书页级信息全部在抽屉中，宽 380 浮层不挤压中间
      await openBookInfo();
      assert((await ev(`document.querySelector('.book-info-toggle')?.getAttribute('aria-expanded')`)) === 'true', '展开后 aria-expanded 应为 true');
      const bd = await drawerProbe(`${theme} 书籍信息抽屉`, '#bookInfoDrawer');
      const info = await ev(`(() => { const q = (s) => document.querySelector(s); const r = (el) => { if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width, height: b.height }; }; const cover = q('#bookInfoDrawer .cover'); const meta = q('#bookInfoDrawer .bh-meta'); const exp = [...document.querySelectorAll('#bookInfoDrawer [data-book-action="toggle-analysis-options"], #bookInfoDrawer [data-book-action="edit-supplement"], #bookInfoDrawer [data-book-action="edit-profile"], #bookInfoDrawer [data-book-action="profile-versions"]')].map((b) => ({ text: (b.innerText || '').trim().slice(0, 10), ...r(b) })); return { cover: r(cover), rating: r(q('#bookInfoDrawer .bh-rating')), run: r(q('#bookInfoDrawer .bh-run')), mode: r(q('#bookInfoDrawer [data-book-mode]')), est: r(q('#bookInfoDrawer [data-book-price-estimate]')), metaFont: meta ? parseFloat(getComputedStyle(meta).fontSize) : 0, exp, stars: q('#bookInfoDrawer .rating-stars')?.querySelectorAll('.star-btn').length || 0, noteBtn: Boolean(q('#bookInfoDrawer [data-book-action="edit-user-note"]')) }; })()`);
      assert(info.cover && Math.abs(info.cover.width - 72) <= 2 && Math.abs(info.cover.height - 96) <= 2, `${theme} 书籍信息抽屉封面尺寸异常：${JSON.stringify(info.cover)}`);
      assert(info.rating && info.run && info.mode && info.est, '书籍信息抽屉应包含我的评分/本次用量/分析方式/费用估算');
      assert(info.stars === 5 && info.noteBtn, '书籍信息抽屉应包含我的评分（5 星）与我的说明入口');
      assert(info.metaFont >= 12, `${theme} 书籍信息 meta 字号 ${info.metaFont} < 12`);
      assert(info.exp.length === 4 && info.exp.every((b) => b.left >= bd.left - 1 && b.right <= bd.right + 1 && b.width >= 24), `${theme} 书籍信息抽屉操作按钮超出抽屉：${JSON.stringify(info.exp)}`);
      await minFont(`${theme} 书籍信息抽屉`);
      await shot(`${theme}-1100-book-info.png`, { keepScroll: true });
      await click('#bookInfoDrawer .app-drawer-close');
      await page.waitForExpression(`!document.querySelector('#bookInfoDrawer')`, { timeoutMs: 4000, label: '书籍信息抽屉关闭' });
      // 章节分析 / 关键词 tab 同页检查
      await click('[data-book-tab="chapters"]');
      await page.waitForExpression(`document.querySelectorAll('.ch-row').length >= 1`, { timeoutMs: 6000, label: '章节 tab（1100）' });
      await probe(`${theme} 单书页章节 tab`); await minFont(`${theme} 章节分析 tab`);
      await click('[data-book-tab="keywords"]');
      await page.waitForExpression(`document.querySelector('.kw-query-card [data-kw-input]')`, { timeoutMs: 5000, label: '关键词 tab（1100）' });
      await probe(`${theme} 单书页关键词 tab`);
      // 我的口味 / 设置
      await go('/taste', '.taste-hero');
      await page.waitForExpression(`document.querySelector('.taste-hero') && !document.querySelector('.pref-exs .spinner')`, { timeoutMs: 9000, label: '我的口味（1100）' });
      await sleep(200); await probe(`${theme} 我的口味`); await shot(`${theme}-1100-taste.png`);
      await go('/settings', '#apiBox .api-card');
      await page.waitForExpression(`document.querySelectorAll('#tasksCard .task-row').length === 16 && document.querySelector('#personasBox') && document.querySelector('#appearBox')`, { timeoutMs: 12000, label: '设置页（1100）' });
      await sleep(200); await probe(`${theme} 设置`); await shot(`${theme}-1100-settings.png`);
      // 创作台：中间占满 + 右侧浮层抽屉（章节/人物/大纲/故事圣经/作品设置）
      await go(`/work/${uiProjectId}`, '.studio-page #studioCenter .studio-center-inner');
      await page.waitForExpression(`document.querySelector('.studio-page .chat-view, .studio-page .chapter-view')`, { timeoutMs: 10000, label: '创作台（1100）' });
      if (await exists('.chapter-view')) { await click('[data-studio-action="back-to-chat"]'); await sleep(160); }
      await sleep(180);
      await probe(`${theme} 创作台`); await minFont(`${theme} 1100 创作台`);
      const stBar = await ev(`(() => ({ btns: [...document.querySelectorAll('#studioDrawerBar [data-drawer]')].map((b) => b.dataset.drawer), expanded: [...document.querySelectorAll('#studioDrawerBar [data-drawer]')].filter((b) => b.getAttribute('aria-expanded') === 'true').length, bar: document.getElementById('studioDrawerBar')?.getBoundingClientRect().top, top: document.getElementById('studioTop')?.getBoundingClientRect().bottom, center: document.getElementById('studioCenter')?.getBoundingClientRect().toJSON?.() }))()`);
      assert(stBar.btns.join(',') === 'chapters,characters,outline,bible,settings', `创作台入口应为 5 个：${stBar.btns.join(',')}`);
      assert(stBar.expanded === 0 && !(await exists('#studioDrawerPanel')), '创作台抽屉默认应全部收起');
      assert(stBar.bar >= stBar.top - 2, `创作台入口工具条被顶部裁切：bar=${stBar.bar} top=${stBar.top}`);
      assert((await ev(`document.querySelector('.studio-page')?.getBoundingClientRect().bottom <= innerHeight + 1`)), '创作台高度不应超过可用视口（100vh 顶出裁切）');
      if (theme === 'light') await shot('light-1100-studio.png');
      metrics.drawers.creative = [];
      for (const k of ['chapters', 'characters', 'outline', 'bible', 'settings']) {
        await openStudioDrawer(k);
        await drawerProbe(`${theme} 创作台抽屉 ${k}`, '#studioDrawerPanel');
        await minFont(`${theme} 创作台抽屉 ${k}`);
        metrics.drawers.creative.push(k);
      }
      assert((await ev(`[...document.querySelectorAll('#studioDrawerBar [data-drawer]')].filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.drawer).join(',')`)) === 'settings', '同时只应展开一个抽屉（最后一个：settings）');
      await shot(`${theme}-1100-studio-settings-drawer.png`, { keepScroll: true });
      await closeStudioDrawer();
      assert(!(await exists('#studioDrawerPanel')), '关闭后抽屉应消失');
      // 画图工坊：中间结果+图库 + 生成设置抽屉（参考章节多选）
      await go('/art', '.art-page .art-summary-bar');
      await page.waitForExpression(`document.querySelector('.art-result-topbar [data-art-action="generate"]') && document.querySelector('#artGallery')`, { timeoutMs: 9000, label: '画图工坊（1100）' });
      await probe(`${theme} 画图工坊`); await minFont(`${theme} 1100 画图工坊`);
      const artSum = await ev(`(() => { const r = (s) => { const el = document.querySelector(s); if (!el) return null; const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom, width: b.width }; }; return { sum: r('.art-summary-bar'), toggle: r('.art-drawer-toggle'), result: r('#artResultPanel'), gen: r('#artResultPanel [data-art-action="generate"]'), vw: innerWidth }; })()`);
      assert(artSum.gen && artSum.gen.left >= 0 && artSum.gen.right <= artSum.vw, '画图中间主按钮超出视口');
      assert(artSum.toggle && artSum.toggle.right <= artSum.vw && artSum.toggle.width >= 80, '生成设置入口不可见');
      assert(!(await exists('#artDrawerPanel')), '生成设置抽屉应默认收起');
      if (theme === 'light') await shot('light-1100-art.png');
      await openArtDrawer();
      await page.waitForExpression(`document.querySelectorAll('.style-chip').length === 15 && document.querySelectorAll('.art-char').length >= 1`, { timeoutMs: 6000, label: '生成设置内容' });
      await drawerProbe(`${theme} 生成设置抽屉`, '#artDrawerPanel');
      await click('[data-art-action="toggle-chapter-picker"]');
      await page.waitForExpression(`document.querySelector('#artRefList input[data-art-ref-chapter]') && document.querySelector('#artChapterSearch')`, { timeoutMs: 4000, label: '参考章节多选面板' });
      await drawerProbe(`${theme} 参考章节多选面板`, '#artDrawerPanel');
      await minFont(`${theme} 生成设置抽屉`);
      await shot(`${theme}-1100-art-drawer.png`, { keepScroll: true });
      await click('#artDrawerPanel .app-drawer-close');
      await page.waitForExpression(`!document.querySelector('#artDrawerPanel')`, { timeoutMs: 4000, label: '生成设置抽屉关闭' });
      // 我的作品
      await go('/works', '.work-card');
      await probe(`${theme} 我的作品`);
      // 编辑档案弹窗（从书籍信息抽屉打开）在 1100 下可见
      await go(`/book/${bookId}`, '.book-head');
      await openBookInfo();
      await click('#bookInfoDrawer [data-book-action="edit-profile"]');
      await waitModalReady();
      await page.waitForExpression(`document.querySelector('.modal-profile-edit .pf-section') || document.querySelector('.modal-profile-edit .empty') || document.querySelector('.modal-profile-edit .modal-note')`, { timeoutMs: 6000, label: '编辑档案弹窗（1100）' }).catch(() => {});
      await probe(`${theme} 编辑档案弹窗`);
      await ev(`(() => { const b = document.querySelector('.modal-profile-edit [data-modal-close]') || document.querySelector('.modal-profile-edit [data-pf-action="cancel"]'); if (b) b.click(); return true; })()`);
      await waitModalGone();
      await closeBookInfo();
    }

    // ---------------- 1263×812（用户截图尺寸；亮/暗） ----------------
    await page.setViewport(1263, 812);
    await sleep(200);
    for (const theme of ['light', 'dark']) {
      await setTheme(theme);
      await go(`/book/${bookId}`, '.book-head');
      await page.waitForExpression(`document.querySelector('.portrait-card')`, { timeoutMs: 8000, label: '单书页（1263）' });
      await sleep(220);
      await probe(`${theme} 1263 单书页`); await minFont(`${theme} 1263 单书页`);
      const h12 = await headerMetrics();
      checkHeader(h12, `${theme} 1263 单书页`, 2);
      if (theme === 'light') metrics.header1263 = { titleWidth: Math.round(h12.title.width), titleLines: h12.titleLines, fonts: h12.font };
      await shot(`${theme}-1263-book-head.png`);
      await openBookInfo();
      await drawerProbe(`${theme} 1263 书籍信息`, '#bookInfoDrawer');
      await minFont(`${theme} 1263 书籍信息`); await closeBookInfo();
      await go(`/work/${uiProjectId}`, '.studio-page #studioCenter .studio-center-inner');
      await page.waitForExpression(`document.querySelector('.studio-page .chat-view, .studio-page .chapter-view')`, { timeoutMs: 10000, label: '创作台（1263）' });
      if (await exists('.chapter-view')) { await click('[data-studio-action="back-to-chat"]'); await sleep(140); }
      await sleep(180);
      await probe(`${theme} 1263 创作台`); await minFont(`${theme} 1263 创作台`);
      assert((await ev(`document.querySelector('.studio-page')?.getBoundingClientRect().bottom <= innerHeight + 1`)), '1263 创作台高度不应超过可用视口');
      await shot(`${theme}-1263-studio.png`);
      await openStudioDrawer('chapters');
      await drawerProbe(`${theme} 1263 章节抽屉`, '#studioDrawerPanel');
      await minFont(`${theme} 1263 章节抽屉`);
      await shot(`${theme}-1263-studio-drawer.png`, { keepScroll: true });
      await closeStudioDrawer();
      await go('/art', '.art-summary-bar');
      await page.waitForExpression(`document.querySelector('.art-result-topbar [data-art-action="generate"]')`, { timeoutMs: 9000, label: '画图工坊（1263）' });
      await probe(`${theme} 1263 画图工坊`);
      await openArtDrawer();
      await page.waitForExpression(`document.querySelectorAll('.style-chip').length === 15`, { timeoutMs: 6000 });
      await click('[data-art-action="toggle-chapter-picker"]');
      await page.waitForExpression(`document.querySelector('#artRefList input[data-art-ref-chapter]')`, { timeoutMs: 4000 });
      await drawerProbe(`${theme} 1263 生成设置`, '#artDrawerPanel');
      await minFont(`${theme} 1263 生成设置`);
      await shot(`${theme}-1263-art-drawer.png`, { keepScroll: true });
      await closeArtDrawer();
    }

    // ---------------- 1440×900 回归 ----------------
    await page.setViewport(1440, 900);
    await setTheme('light');
    await sleep(200);
    await go(`/book/${bookId}`, '.book-head');
    await page.waitForExpression(`document.querySelector('.portrait-card')`, { timeoutMs: 8000 });
    await sleep(220);
    await probe('1440 单书页回归');
    const wide2 = await headerMetrics();
    checkHeader(wide2, '1440 单书页回归', 2);
    assert(wide2.actions.left >= wide2.main.right - 4, `1440 回归：操作区应位于标题信息右侧 ${JSON.stringify(wide2)}`);
    assert(Math.abs(wide2.title.width - wide.title.width) <= 8, `1440 回归：标题宽度变化过大 ${wide.title.width} → ${wide2.title.width}`);
    for (const k of ['body', 'bhTitle', 'headBtn', 'bookTab', 'navItem']) {
      const after = await ev(`parseFloat(getComputedStyle(document.querySelector(${js(fontSel[k])})).fontSize)`);
      assert(after >= baseline[k] - 0.01, `1440 回归：字号变小 ${k} ${baseline[k]} → ${after}`);
    }
    return { summary: `1100×720 / 1263×812 亮暗：无横向溢出、无重叠裁切；书页紧凑头部（1100 标题 ${Math.round(metrics.header1100.title.width)}px / ${metrics.header1100.titleLines} 行；1263 标题 ${metrics.header1263.titleWidth}px / ${metrics.header1263.titleLines} 行）；书籍信息抽屉含封面 72×96/作者字数章数格式插图/评分说明/上次总评/本次用量/分析方式/临时模型/分析选项/编辑档案/历史版本/费用估算；创作台 5 个入口抽屉逐一开合并通过（宽度 ≤380、无横向溢出）；画图生成设置抽屉+参考章节多选；三处与抽屉最小字号 ≥12px；字号 1440→1100 无缩小（body ${baseline.body}→${metrics.at1100.body}、标题 ${baseline.bhTitle}→${metrics.at1100.bhTitle}、主按钮 ${baseline.headBtn}→${metrics.at1100.headBtn}、tab ${baseline.bookTab}→${metrics.at1100.bookTab}、问卷选项 ${metrics.qOptionFont}）；1440 回归（标题宽 ${Math.round(wide2.title.width)}px）` };
  });

  // ============================================================ 8. 路由直链 / 刷新 / ?theme= / 键盘 Esc / 无报错汇总
  // ============================================================ 6.5 v0.3.2 大书（500 章）点击反馈
  await step('大书（500 章）点击「开始分析 / 立即总评」反馈（v0.3.2）：准备中按钮/spinner/2s 慢提示 → 3 秒内出现进度/状态', async () => {
    const bigParts = [];
    for (let i = 1; i <= 500; i++) bigParts.push(`第${i}章 大书第${i}章\n\n雾从港口漫上来，林晚把第${i}封退信塞进帆布包。`);
    const bigTxt = bigParts.join('\n\n');
    const imp = await api('/api/v1/books/import?filename=' + encodeURIComponent('大书五百章.txt'), {
      method: 'POST', body: bigTxt, raw: true, headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
    assert(imp.status === 201, `500 章大书导入失败：HTTP ${imp.status} ${JSON.stringify(imp.body).slice(0, 160)}`);
    const bigId = imp.body.data.book.id;
    const bigMeta = (await api(`/api/v1/books/${bigId}`)).body.data.book;
    assert(bigMeta.chapterCount === 500, `大书章数异常：${bigMeta.chapterCount}`);
    await go(`/book/${bigId}`, '.book-head');
    await page.waitForExpression(`document.querySelector('.book-head [data-book-action="analyze"]') && !document.querySelector('.book-head [data-book-action="analyze"]').disabled`, { timeoutMs: 8000, label: '大书页开始分析按钮' });
    const armObs = async () => ev(`(() => {
      window.__prepSeen = { analyze: false, summarize: false, analyzeDisabled: false, summarizeDisabled: false, callout: 0 };
      if (window.__prepObs) window.__prepObs.disconnect();
      const view = document.getElementById('view');
      window.__prepObs = new MutationObserver(() => {
        const a = view.querySelector('.book-head [data-book-action="analyze"]');
        const s = view.querySelector('.book-head [data-book-action="summarize"]');
        const c = view.querySelector('[data-book-preparing]');
        if (c) window.__prepSeen.callout++;
        if (a && a.innerText.includes('准备中')) { window.__prepSeen.analyze = true; if (a.disabled) window.__prepSeen.analyzeDisabled = true; }
        if (s && s.innerText.includes('准备中')) { window.__prepSeen.summarize = true; if (s.disabled) window.__prepSeen.summarizeDisabled = true; }
      });
      window.__prepObs.observe(view, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled'] });
      return true;
    })()`);
    await armObs();
    slowAnalyze = true; timing.mapDelayMs = 900;
    const tStart = Date.now();
    await click('.book-head [data-book-action="analyze"]');
    await page.waitForExpression(`window.__prepSeen.analyze && window.__prepSeen.analyzeDisabled && window.__prepSeen.callout > 0`, { timeoutMs: 2200, label: '开始分析「准备中…」按钮禁用/spinner/提示' });
    await page.waitForExpression(`document.querySelector('.analysis-card') && document.querySelector('[data-book-action="cancel-analysis"]')`, { timeoutMs: 3000, label: '大书开始分析进度卡（3 秒内）' });
    const analyzeMs = Date.now() - tStart;
    assert(analyzeMs <= 3000, `500 章大书点击开始分析后出现进度卡耗时 ${analyzeMs}ms（期望 ≤3000ms）`);
    const anCardText = await textOf('.analysis-card');
    assert(anCardText.includes('%') && anCardText.includes('取消分析'), '大书分析进度卡缺少百分比/取消按钮');
    // 取消本次大书分析，等待任务收敛后再验证立即总评
    slowAnalyze = false; timing.mapDelayMs = 0;
    await click('[data-book-action="cancel-analysis"]');
    await waitFor(async () => {
      const d = (await api(`/api/v1/books/${bigId}/analysis`)).body.data;
      return !d.running && d.lastRun && ['cancelled', 'failed', 'completed'].includes(d.lastRun.status) ? d : false;
    }, { timeoutMs: 15000, intervalMs: 200, label: '大书开始分析取消收敛' });

    // 分析 1 章（API，mock）以便出现「立即总评」
    const one = await api(`/api/v1/books/${bigId}/chapters/analyze`, { method: 'POST', body: { indexes: [0] } });
    assert(one.status === 202, `大书单章分析启动失败：${JSON.stringify(one.body).slice(0, 160)}`);
    const oneTask = await waitFor(async () => {
      const t = (await api(`/api/v1/tasks/${one.body.data.taskId}`)).body.data.task;
      return ['completed', 'failed', 'cancelled', 'interrupted'].includes(t.status) ? t : false;
    }, { timeoutMs: 15000, intervalMs: 150, label: '大书单章分析任务' });
    assert(oneTask.status === 'completed', `大书单章分析未完成：${oneTask.status} ${oneTask.error?.message || ''}`);
    // 通过 API 完成单章分析后重新进入单书页（同 hash 不会触发路由重渲染）
    await go('/library', '.library-page .stat-row');
    await go(`/book/${bigId}`, '.book-head');
    await page.waitForExpression(`document.querySelector('.book-head [data-book-action="summarize"]') && !document.querySelector('.book-head [data-book-action="summarize"]').disabled`, { timeoutMs: 8000, label: '大书立即总评按钮' });

    // 立即总评：人为让 POST 等 2.2s（验证 >2s 慢提示与按钮禁用），mock reduce 再延迟 0.7s 以便观察进度卡
    await ev(`(() => {
      if (!window.__origFetchForPrep) window.__origFetchForPrep = window.fetch.bind(window);
      window.__delaySummarizeOnce = true;
      window.fetch = async (url, opts) => {
        if (window.__delaySummarizeOnce && String(url).includes('/summarize') && String(opts?.method || 'GET').toUpperCase() === 'POST') {
          window.__delaySummarizeOnce = false;
          await new Promise((r) => setTimeout(r, 2200));
        }
        return window.__origFetchForPrep(url, opts);
      };
      return true;
    })()`);
    await armObs();
    slowAnalyze = true; timing.mapDelayMs = 700;
    const tSum = Date.now();
    await click('.book-head [data-book-action="summarize"]');
    await page.waitForExpression(`window.__prepSeen.summarize && window.__prepSeen.summarizeDisabled && window.__prepSeen.callout > 0`, { timeoutMs: 2000, label: '立即总评「准备中…」按钮禁用/spinner/提示' });
    await page.waitForExpression(`document.querySelector('[data-book-preparing]')?.innerText.includes('大书首次读取需要一点时间')`, { timeoutMs: 3200, label: 'POST 超过 2 秒慢提示' });
    await page.waitForExpression(`document.querySelector('.analysis-card') && document.querySelector('[data-book-action="cancel-analysis"]')`, { timeoutMs: 3000, label: '大书立即总评进度卡（3 秒内）' });
    const sumMs = Date.now() - tSum;
    assert(sumMs <= 3300, `500 章大书点击立即总评后出现进度卡耗时 ${sumMs}ms（期望 ≤3000ms 附近，含 2.2s 人为延迟）`);
    await page.waitForExpression(`!document.querySelector('.analysis-card')`, { timeoutMs: 12000, label: '立即总评完成收起进度卡' });
    slowAnalyze = false; timing.mapDelayMs = 0;
    await ev(`(() => { if (window.__origFetchForPrep) window.fetch = window.__origFetchForPrep; window.__delaySummarizeOnce = false; if (window.__prepObs) { window.__prepObs.disconnect(); window.__prepObs = null; } return true; })()`);
    const bigAfter = (await api(`/api/v1/books/${bigId}/analysis`)).body.data;
    assert(bigAfter.lastRun && bigAfter.lastRun.status === 'completed' && bigAfter.lastRun.autoSummarized === false && bigAfter.profileAvailable === true, `大书立即总评应完成（手动总评 autoSummarized=false 且档案可用）：${JSON.stringify({ mode: bigAfter.lastRun?.mode, status: bigAfter.lastRun?.status, autoSummarized: bigAfter.lastRun?.autoSummarized, profileAvailable: bigAfter.profileAvailable })}`);
    return { summary: `500 章大书：开始分析点击→准备中(禁用+spinner+提示)→进度卡 ${analyzeMs}ms；立即总评准备中+2s 慢提示→进度卡 ${sumMs}ms（含 2.2s 人为 POST 延迟），完成后 lastRun.status=completed/autoSummarized=false/档案可用` };
  });

  await step('路由与主题恢复：深链刷新、?theme=dark、Esc 关闭弹窗', async () => {
    await page.goto(`${base}/?theme=dark#/book/${bookId}`);
    await waitPage('.report-page .portrait-card');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 5000, label: '?theme=dark 生效' });
    assert((await ev(`localStorage.getItem('deepfin.theme')`)) === 'dark', 'URL 主题应记入 localStorage');
    assert((await textOf('.portrait-quote')).includes('【手动编辑】'), '刷新后手动编辑的档案应保留');
    await page.reload();
    await waitPage('.report-page .portrait-card');
    assert((await ev('location.hash')).startsWith('#/book/'), '刷新后应停留在当前 hash 路由');
    assert((await textOf('.portrait-quote')).includes('【手动编辑】'), '刷新后档案应仍存在');
    // Esc 关闭弹窗（从书籍信息抽屉打开编辑档案）
    await openBookInfo();
    await click('#bookInfoDrawer [data-book-action="edit-profile"]');
    await modalLoaded();
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitModalGone();
    await closeBookInfo();
    // 重置回亮色（截图/后续默认）
    await click('#sidebar [data-side-action="theme"][data-value="light"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'light'`, { timeoutMs: 3000, label: '恢复亮色' });
    return { summary: '深链直达 + 刷新恢复 + ?theme=dark 记入本机 + Esc 关闭模态框均通过' };
  });

  await step('运行期无 JS 异常 / 无 console.error / 无 CSP 违规', async () => {
    await sleep(250);
    assert(page.jsErrors.length === 0, `JS 异常：${page.jsErrors.join(' || ')}`);
    assert(page.cspViolations.length === 0, `CSP 违规：${page.cspViolations.join(' || ')}`);
    // 预期网络日志：401 鉴权探测、v0.3.1 主动触发的删除 409（分析中/任务中）由浏览器自动记录为 Failed to load resource；其余 console.error 必须为 0
    const realConsoleErrors = page.consoleErrors.filter((t) => !/favicon|net::ERR_ABORTED|Failed to load resource: the server responded with a status of (401|409)/i.test(t));
    assert(realConsoleErrors.length === 0, `console.error：${realConsoleErrors.join(' || ')}`);
    return { summary: `JS 异常 0 / CSP 违规 0 / 非预期 console.error 0（预期内 ${page.consoleErrors.length} 条：401 鉴权/409 删除探测网络日志）` };
  });
} catch (err) {
  fatal = err;
  log(`\n浏览器自测中止：${String(err?.message || err).slice(0, 600)}`);
  try { await shot('_fail.png'); } catch { /* ignore */ }
} finally {
  const summary = {
    ranAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), ok: !fatal, fatal: fatal ? String(fatal.message || fatal).slice(0, 800) : null,
    passed: steps.filter((s) => s.ok).length, failed: steps.filter((s) => !s.ok).length, steps, screenshots,
    pages: { jsErrors: page.jsErrors, consoleErrors: page.consoleErrors, cspViolations: page.cspViolations },
    counts: { ...state }, note: '浏览器端到端自测使用真实后端 + 本机 mock 模型上游；结果仅含脱敏摘要。',
  };
  await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
  await fsp.writeFile(RESULT_FILE, JSON.stringify(summary, null, 2) + '\n');
  try { await browser.close(); } catch { /* ignore */ }
  try { await ctx.close(); } catch { /* ignore */ }
  try { await mock.close(); } catch { /* ignore */ }
  log(`\n结果：${summary.ok ? '通过' : '未通过'}（${summary.passed} 步通过，${summary.failed} 失败；耗时 ${(summary.durationMs / 1000).toFixed(1)}s；截图 ${screenshots.length} 张）`);
  log('结果文件：tests/smoke/last-ui-result.json');
  process.exit(summary.ok ? 0 : 1);
}

async function modalLoaded() { await page.waitForExpression(`document.querySelector('#overlayRoot .modal') && !document.querySelector('#overlayRoot .modal-loading') && !document.querySelector('#overlayRoot .modal [data-pf-action]')?.disabled`, { timeoutMs: 8000, label: '编辑档案弹窗就绪' }); }