#!/usr/bin/env node
/**
 * 正式前端 · 真实浏览器端到端自测（无头 Edge + CDP；不进 npm test，手动运行）：
 *   node tests/ui/real-ui.mjs            （或 npm run smoke:ui）
 *
 * 使用真实后端（临时数据目录 + 本机 mock LLM/Embedding/Image 上游；更新检查 mock 响应）+ 无头 Edge：
 *   导入 TXT → 书库显示 → 单书分析（先取消再重跑）→ 报告/补充/手动编辑/章节试读 → 新建作品 → 作品占位页
 *   → 我的口味（补充保存/重新归纳）→ 设置（保存/测试连接/拉取模型/人设新增+口吻开关+删除回退/外观/更新检查/API Token 生成·重置·停用）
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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const RESULT_FILE = path.join(ROOT, 'tests', 'smoke', 'last-ui-result.json');
const SAMPLE_FILE = path.join(ROOT, 'tests', 'smoke', 'sample-book.txt');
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
const timing = { mapDelayMs: 0, globalDelayMs: 0 };
const slowHandler = async (rec, ctx2) => {
  if (rec.path === '/v1/chat/completions') {
    const sys = rec.body?.messages?.[0]?.content || '';
    if (slowAnalyze && sys.includes('你是一位严谨的小说口味分析师')) await sleep(timing.mapDelayMs || 900);
    if (slowGlobal && sys.includes('你是一位用户偏好分析师')) await sleep(timing.globalDelayMs || 700);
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
async function shot(name) {
  await ev(`(() => { window.scrollTo(0, 0); const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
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

  // ============================================================ 2. 单书分析（取消 → 重跑）
  await step('单书页：开始分析 → 进度卡 → 取消（不落半成品）→ 重新分析完成 → 报告展示', async () => {
    slowAnalyze = true; timing.mapDelayMs = 1100;
    await go(`/book/${bookId}`, '.report-page .book-head');
    const head = await textOf('.book-head');
    assert(head.includes('待分析') && head.includes('开始分析'), '书信息头/分析按钮缺失');
    assert((await textOf('#view')).includes('这本书还没有口味报告'), '未分析空状态缺失');
    await click('[data-book-action="analyze"]');
    await page.waitForExpression(`document.querySelector('.analysis-card') && document.querySelector('[data-book-action="cancel-analysis"]')`, { timeoutMs: 6000, label: '分析进度卡与取消按钮' });
    const progText = await textOf('.analysis-card');
    assert(/%/.test(progText) && progText.includes('取消分析'), '进度卡缺少百分比或取消按钮');
    await click('[data-book-action="cancel-analysis"]');
    await page.waitForExpression(`document.querySelector('.outcome-card') && document.querySelector('.outcome-card')?.innerText.includes('分析已取消')`, { timeoutMs: 9000, label: '取消结果' });
    await sleep(300);
    assert(!(await exists('.portrait-card')), '取消后不应出现口味报告');
    const analysis1 = (await api(`/api/v1/books/${bookId}/analysis`)).body.data;
    assert(analysis1.status === 'pending' && !analysis1.running && !analysis1.profileAvailable, '取消后书籍状态应回到待分析且无档案');
    // 重跑并等待完成
    slowAnalyze = false;
    await click('[data-book-action="analyze"]');
    await page.waitForExpression(`document.querySelector('.portrait-card') && document.querySelectorAll('.dim-card').length === 4`, { timeoutMs: 20000, label: '分析完成 / 报告展示' });
    const rep = await textOf('.report-main');
    assert(rep.includes('总体画像') && rep.includes('文风') && rep.includes('结构') && rep.includes('内容') && rep.includes('雷点'), '四维卡/总体画像缺失');
    assert(rep.includes('原文例句') && rep.includes('按这个口味开始写'), '原文例句或 CTA 缺失');
    assert((await textOf('.book-head')).includes('重新分析') && (await textOf('.book-head')).includes('已分析'), '完成后按钮应变为「重新分析」并显示已分析');
    const cards = await ev(`Array.from(document.querySelectorAll('.dim-card')).map(c => c.innerText)`);
    assert(cards.join('|').includes('克制留白') || rep.includes('对白') || rep.includes('句法'), '报告要点未渲染');
    // 展开原文证据
    const evCount = await ev(`document.querySelectorAll('.ev').length`);
    assert(evCount >= 1, '要点缺少可展开的原文证据');
    await ev(`document.querySelector('.ev summary')?.click()`);
    await page.waitForExpression(`document.querySelector('.ev[open] .ev-list li')`, { timeoutMs: 3000, label: '展开原文证据' });
    const evTxt = await textOf('.ev[open]');
    assert(evTxt.includes('—— 第'), '展开的证据缺少章节出处');
    return { summary: `取消后状态=${analysis1.status}；重跑完成：四维卡 4 张、证据 ${evCount} 组可展开、总体画像与例句齐全` };
  });

  await step('单书页：原书章节试读（懒加载正文前段）', async () => {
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
    await click('.book-head [data-book-action="edit-supplement"]');
    await waitModalReady();
    await fill('#noteInput', '请多关注对白里的潜台词，情绪尽量藏在动作里。');
    await click('[data-supplement-save]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('.side-card .note-body')?.innerText.includes('请多关注对白里的潜台词')`, { timeoutMs: 5000, label: '补充说明展示' });
    const book = (await api(`/api/v1/books/${bookId}`)).body.data.book;
    assert(book.analysis.supplement.includes('潜台词'), '后端未保存补充说明');
    return { summary: '补充说明保存成功并显示在侧栏' };
  });

  await step('单书页：手动编辑档案（总体画像）→ 保存 → 显示「已手动修改」，结构化字段与引文保留', async () => {
    const before = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    await click('.book-head [data-book-action="edit-profile"]');
    await modalLoaded();
    assert(await exists('#pfOverall'), '编辑档案弹窗未打开');
    const overall = '【手动编辑】偏爱冷色意象、旧物与克制的告别；句子收得干净，不解释情绪。';
    await fill('#pfOverall', overall);
    await click('[data-pf-action="save"]');
    await waitModalGone();
    await page.waitForExpression(`document.querySelector('.portrait-quote')?.innerText.includes('【手动编辑】')`, { timeoutMs: 8000, label: '手动编辑后的总体画像' });
    await page.waitForExpression(`document.querySelector('.tone-note.manual')?.innerText.includes('已手动修改')`, { timeoutMs: 4000, label: '已手动修改标记' });
    const after = (await api(`/api/v1/books/${bookId}/profile`)).body.data.profile;
    assert(after.manualEdited === true && after.overall === overall, '后端档案未标记手动修改或 overall 未更新');
    assert(JSON.stringify(after.style) === JSON.stringify(before.style), '未编辑的层应保持不变（含引文）');
    assert(JSON.stringify(after.avoids) === JSON.stringify(before.avoids), '雷点层应保持不变');
    return { summary: `manualEdited=true；manualEditCount=${after.manualEditCount}；其余层与引文原样保留` };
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
  await step('我的作品：空状态 → 新建作品弹窗校验 → 真实创建（同人/全自动/权重/来源书）→ 进入作品占位页', async () => {
    await go('/works', '.works-page .stat-row, .works-page .works-grid, .works-page .empty');
    await page.waitForExpression(`document.querySelector('.works-page') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 8000, label: '作品页加载' });
    assert((await textOf('.works-page')).includes('还没有作品'), '初始作品空状态缺失');
    await click('.works-page .page-head [data-works-action="new"]');
    await waitModalReady();
    await page.waitForExpression(`document.querySelector('.modal-work .pick-chip')`, { timeoutMs: 8000, label: '新建作品弹窗选项' });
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
    await fill('#wmPlanned', '5');
    await fill('#wmPerspective', '第三人称限知');
    await fill('#wmRating', '全年龄');
    await click('[data-wm-action="submit"]');
    await page.waitForExpression(`location.hash.startsWith('#/work/')`, { timeoutMs: 8000, label: '跳转到作品页' });
    await waitPage('.work-page .created-banner');
    const pageText = await textOf('.work-page');
    assert(pageText.includes('作品已创建') && pageText.includes('创作台即将上线') && pageText.includes('UI 测试作品·雾港来信'), '作品占位页内容不完整');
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
    await go(`/work/${extraId}`, '.work-page .work-head-card');
    await click('[data-work-action="delete"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '删除确认弹窗' });
    const dlg = await textOf('.overlay .modal');
    assert(dlg.includes('删除这部作品') && dlg.includes('无法恢复'), '删除确认文案缺失');
    await click('[data-confirm="no"]');
    await page.waitForExpression(`!document.querySelector('.overlay .modal')`, { timeoutMs: 3000, label: '取消删除' });
    assert((await api(`/api/v1/projects/${extraId}`)).status === 200, '取消删除后作品应仍存在');
    await click('[data-work-action="delete"]');
    await page.waitForExpression(`document.querySelector('[data-confirm="yes"]')`, { timeoutMs: 4000, label: '再次打开删除确认' });
    await click('[data-confirm="yes"]');
    await page.waitForExpression(`location.hash === '#/works'`, { timeoutMs: 8000, label: '删除后回到作品列表' });
    await waitPage('.works-page .works-grid');
    assert((await api(`/api/v1/projects/${extraId}`)).status === 404, '确认删除后作品应不存在');
    assert((await ev(`document.querySelectorAll('.work-card').length`)) === 1, '删除后列表应只剩 1 部作品');
    return { summary: '原创/同人筛选、删除取消与确认流程通过；作品列表仅保留 UI 创建的作品' };
  });

  // ============================================================ 5. 设置
  await step('设置页：加载六分区；密钥不回显（密码框为空 + 掩码/已配置标记）', async () => {
    await go('/settings', '#apiBox .api-card');
    for (const id of ['sec-api', 'sec-people', 'sec-look', 'sec-connect', 'sec-about', 'sec-appearance', 'sec-update']) assert(await exists('#' + id), `缺少设置分区 #${id}`);
    const apiText = await textOf('#apiBox');
    assert(apiText.includes('文本模型') && apiText.includes('画图模型') && apiText.includes('Embedding 与检索'), '模型 API 卡片不完整');
    assert(apiText.includes('已配置 Key') && (apiText.match(/已配置 Key/g) || []).length >= 2, '已配置的密钥未显示掩码状态');
    assert(apiText.includes('sk-') || apiText.includes('…') || /已配置（/.test(apiText), '缺少已配置掩码提示');
    const keyVals = await ev(`Array.from(document.querySelectorAll('#apiBox input[type="password"]')).map(i => ({ v: i.value, t: i.type, ph: i.placeholder }))`);
    assert(keyVals.length === 3 && keyVals.every((k) => k.v === '' && k.t === 'password' && k.ph.includes('已配置')), '密钥输入框应保持为空且仅显示占位提示');
    const secText = await textOf('#sec-people');
    assert(secText.includes('口味分析报告口吻') && secText.includes('创作对话口吻') && secText.includes('只换口吻，不改数据与正文'), '口吻开关说明缺失');
    return { summary: '六分区齐全；3 个密钥框均为空密码框，仅显示「已配置（掩码）」' };
  });

  await step('设置页：保存（不传 Key → 保持原 Key）、测试三个连接、拉取模型并填入', async () => {
    const before = (await api('/api/v1/settings')).body.data.settings;
    await click('[data-set-action="save-api"]');
    await page.waitForExpression(`!document.querySelector('[data-set-action="save-api"]').disabled && document.querySelector('#apiBox .test-result.ok') === null`, { timeoutMs: 5000, label: '保存完成' }).catch(() => {});
    await sleep(250);
    const after = (await api('/api/v1/settings')).body.data.settings;
    assert(after.textModel.apiKeyConfigured && after.imageModel.apiKeyConfigured && after.embedding.apiKeyConfigured, '保存后密钥不应丢失');
    assert(after.textModel.baseUrl === before.textModel.baseUrl && after.textModel.model === before.textModel.model, '未改动的模型设置应保持不变');
    // 测试三个连接（会先保存表单再测）
    await click('[data-set-action="test-api"][data-kind="text"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('#apiBox .test-result')).some(e => e.innerText.includes('文本模型连接成功'))`, { timeoutMs: 10000, label: '文本模型测试' });
    await click('[data-set-action="test-api"][data-kind="image"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('#apiBox .test-result')).some(e => e.innerText.includes('画图模型连接成功'))`, { timeoutMs: 10000, label: '画图模型测试' });
    await click('[data-set-action="test-api"][data-kind="embedding"]');
    await page.waitForExpression(`Array.from(document.querySelectorAll('#apiBox .test-result')).some(e => e.innerText.includes('Embedding连接成功'))`, { timeoutMs: 10000, label: 'Embedding 测试' });
    const results = await ev(`Array.from(document.querySelectorAll('#apiBox .test-result.ok')).map(e => e.innerText)`);
    assert(results.length >= 1 && results.some((x) => x.includes('Embedding连接成功')), '测试结果面板应显示最新的成功结果');
    // 拉取模型列表
    await click('[data-set-action="list-models"][data-kind="text"]');
    await page.waitForExpression(`document.querySelector('#apiBox .model-chips .pick-chip')`, { timeoutMs: 8000, label: '拉取文本模型列表' });
    const chipCount = await ev(`document.querySelectorAll('#apiBox .model-chips .pick-chip').length`);
    assert(chipCount >= 2, '模型列表应至少有 2 个 mock 模型');
    await click('#apiBox [data-set-action="pick-model"][data-model="deepseek-flash"]');
    const modelVal = await ev(`document.querySelector('#apiBox [data-api="text.model"]').value`);
    assert(modelVal === 'deepseek-flash', '点击模型 chip 应回填模型输入框');
    return { summary: `文本/画图/Embedding 三组连接均成功（逐项断言）；拉取 ${chipCount} 个模型并回填` };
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

  await step('设置页：外观切换（亮→暗→亮）并写入 localStorage', async () => {
    await click('#appearBox [data-set-action="set-theme"][data-value="dark"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 3000, label: '切到暗色' });
    assert((await ev(`localStorage.getItem('deepfin.theme')`)) === 'dark', '主题未写入 localStorage');
    assert((await ev(`document.querySelector('#appearBox [data-set-action="set-theme"][data-value="dark"]').classList.contains('active')`)), '暗色卡片未高亮');
    await sleep(200);
    await click('#appearBox [data-set-action="set-theme"][data-value="light"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'light'`, { timeoutMs: 3000, label: '切回亮色' });
    assert((await ev(`localStorage.getItem('deepfin.theme')`)) === 'light', '切回亮色未写入');
    return { summary: '外观卡片与侧栏主题按钮共用同一主题状态，localStorage=light/dark' };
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
    }
    // 暗色作品占位页截图（无「已创建」横幅）
    await setTheme('dark');
    await go(`/work/${uiProjectId}`, '.work-page .work-head-card');
    await sleep(200);
    await shot('dark-work-placeholder.png');
    await setTheme('light');
    return { summary: `已保存 ${screenshots.length} 张截图（${['light', 'dark'].map((t) => `${t}×6 页+新建弹窗`).join(' / ')} 等）` };
  });

  // ============================================================ 8. 路由直链 / 刷新 / ?theme= / 键盘 Esc / 无报错汇总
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
    // Esc 关闭弹窗
    await click('.book-head [data-book-action="edit-profile"]');
    await modalLoaded();
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await waitModalGone();
    // 重置回亮色（截图/后续默认）
    await click('#sidebar [data-side-action="theme"][data-value="light"]');
    await page.waitForExpression(`document.documentElement.dataset.theme === 'light'`, { timeoutMs: 3000, label: '恢复亮色' });
    return { summary: '深链直达 + 刷新恢复 + ?theme=dark 记入本机 + Esc 关闭模态框均通过' };
  });

  await step('运行期无 JS 异常 / 无 console.error / 无 CSP 违规', async () => {
    await sleep(250);
    assert(page.jsErrors.length === 0, `JS 异常：${page.jsErrors.join(' || ')}`);
    assert(page.cspViolations.length === 0, `CSP 违规：${page.cspViolations.join(' || ')}`);
    const realConsoleErrors = page.consoleErrors.filter((t) => !/favicon|net::ERR_ABORTED|Failed to load resource: the server responded with a status of 401/i.test(t));
    assert(realConsoleErrors.length === 0, `console.error：${realConsoleErrors.join(' || ')}`);
    return { summary: `JS 异常 0 / CSP 违规 0 / console.error ${page.consoleErrors.length} 条（均为预期内）` };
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
