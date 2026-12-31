#!/usr/bin/env node
/**
 * 开发模式 Electron 桌面外壳实测（v0.2.0：无边框圆角窗口 + 自绘标题栏 + 主题跟随/持久化）：
 *   node tests/ui/desktop-dev.mjs
 *
 * 使用项目 node_modules 的 Electron（不重新打包 exe；最终阶段再统一打包）：
 *  - 独立 data / userData 临时目录 + 随机端口，不触碰真实用户数据；
 *  - 验证 preload 最小暴露、自绘标题栏三按钮/拖拽区/双击最大化、最大化去圆角 / 还原恢复圆角、无白边背景透明；
 *  - 最大化/还原按钮与双击标题栏；
 *  - 外观三卡片：亮/暗自动保存到服务端；关闭后以全新 userData（localStorage 丢失）重启、换端口，仍从服务端恢复暗色；
 *  - 截图（透明角，亮/暗 × library/studio/settings 共 6 张）写入 docs/screenshots/desktop-window-*.png；
 *  - 点击自绘关闭按钮退出并释放端口；结果写 tests/smoke/last-desktop-dev-result.json（gitignored）。
 */
import { spawn, execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { CdpPage, waitFor, freePort, sleep } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const RESULT_FILE = path.join(ROOT, 'tests', 'smoke', 'last-desktop-dev-result.json');
const require = createRequire(import.meta.url);
const startedAt = new Date();
const steps = [];
const screenshots = [];
const log = (s) => process.stdout.write(`${s}\n`);
function assert(c, m) { if (!c) throw new Error(`断言失败：${m}`); }

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const info = await fn();
    steps.push({ name, ok: true, ms: Date.now() - t0, info: info ?? null });
    log(`  ✔ ${name}（${Date.now() - t0}ms）${info?.summary ? ` — ${info.summary}` : ''}`);
    return info;
  } catch (err) {
    steps.push({ name, ok: false, ms: Date.now() - t0, error: { message: String(err?.message || err).slice(0, 700) } });
    log(`  ✖ ${name}（${Date.now() - t0}ms）— ${String(err?.message || err).slice(0, 500)}`);
    throw err;
  }
}

function killTree(pid) {
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

async function connectToApp(debugPort, { timeoutMs = 90000 } = {}) {
  const target = await waitFor(async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(2000) });
      const list = await res.json();
      return list.find((t) => t.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url) && t.webSocketDebuggerUrl) || null;
    } catch { return null; }
  }, { timeoutMs, label: 'Electron 页面调试目标' });
  return new CdpPage(target.webSocketDebuggerUrl).connect();
}

async function launch({ dataDir, userDataDir, port }) {
  const electronPath = require('electron');
  const debugPort = await freePort();
  const env = {
    ...process.env,
    DEEPFIN_DISABLE_UPDATE_CHECK: '1', DEEPFIN_LOG_LEVEL: 'warn', DEEPFIN_NO_ERROR_DIALOG: '1',
    DEEPFIN_DATA_DIR: dataDir, DEEPFIN_USER_DATA_DIR: userDataDir, PORT: String(port),
    DEEPFIN_NO_SANDBOX: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  // 本机为 Windows Server 2019（build 17763）：Chromium 需要 CLI --no-sandbox 才能启动；--disable-gpu 避免无 GPU 会话渲染问题
  const flags = process.platform === 'win32' ? ['--no-sandbox', '--disable-gpu'] : [];
  const child = spawn(electronPath, [...flags, ROOT, `--remote-debugging-port=${debugPort}`], {
    cwd: ROOT, env, stdio: 'ignore', windowsHide: false,
  });
  const exit = { code: null, signal: null };
  child.on('exit', (code, signal) => { exit.code = code; exit.signal = signal; });
  const page = await connectToApp(debugPort);
  return { child, page, debugPort, exit };
}

async function closeWindow(child, page, port, exit, { viaButton = true } = {}) {
  try {
    if (viaButton) await page.evaluate(`(() => { const b = document.querySelector('#titlebar [data-win="close"]'); if (b) b.click(); return Boolean(b); })()`);
    else await page.evaluate('window.close()');
  } catch { /* page may close */ }
  await waitFor(() => exit.code !== null || exit.signal !== null, { timeoutMs: 15000, label: '桌面进程退出' }).catch(async () => {
    if (page) { try { await page.send('Browser.close'); } catch { /* ignore */ } }
    await sleep(1000);
    if (exit.code === null && exit.signal === null) killTree(child.pid);
  });
  const released = await waitFor(async () => {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/v1/health`, { signal: AbortSignal.timeout(1500) }); return r.status === 0; } catch { return true; }
  }, { timeoutMs: 8000, label: '端口释放' }).then(() => true).catch(() => false);
  return { exit: { ...exit }, portReleased: released };
}

async function shot(page, name) {
  // 透明角：默认截图背景透明（与真实窗口圆角一致）
  await page.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  const res = await page.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  const file = path.join(SHOT_DIR, name);
  await fsp.writeFile(file, Buffer.from(res.data, 'base64'));
  screenshots.push(`docs/screenshots/${name}`);
  return file;
}

let page = null; let child = null; let dataDir = null; let userData1 = null; let userData2 = null; let port1 = 0; let port2 = 0; let launch1 = null; let launch2 = null; let projectId = null; let fatal = null;

try {
  log('知鱼 DeepFin · 开发模式 Electron 窗口（圆角无边框 + 自绘标题栏 + 主题持久化）实测');
  await fsp.mkdir(path.join(ROOT, 'tests', '.tmp'), { recursive: true });
  const baseTmp = await fsp.mkdtemp(path.join(ROOT, 'tests', '.tmp', 'dev-electron-'));
  dataDir = path.join(baseTmp, 'data');
  userData1 = path.join(baseTmp, 'userdata-1');
  userData2 = path.join(baseTmp, 'userdata-2');
  port1 = await freePort(); port2 = await freePort();

  // ---------- 第一次启动：初始亮色 ----------
  launch1 = await launch({ dataDir, userDataDir: userData1, port: port1 });
  child = launch1.child; page = launch1.page;
  globalThis.__deepfinDevCleanup = { baseTmp };

  await step('Electron 开发窗口启动：自绘标题栏/最小 preload/无白边透明背景/圆角', async () => {
    await page.waitForExpression(`document.querySelector('.library-page .stat-row') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 25000, label: '桌面窗口书库页' });
    const info = await page.evaluate(`(() => {
      const bar = document.querySelector('#titlebar'); const app = document.querySelector('.app');
      const cs = getComputedStyle(app); const bs = getComputedStyle(document.body); const bcs = getComputedStyle(bar);
      return {
        isDesktop: Boolean(window.deepfinDesktop && window.deepfinDesktop.isDesktop),
        methods: Object.keys(window.deepfinDesktop || {}).sort(),
        nodeLeak: typeof window.require + '|' + typeof window.process,
        bodyClass: document.body.className, htmlClass: document.documentElement.className,
        titlebarDisplay: bcs.display, titlebarPosition: bcs.position, titlebarRegion: bcs.webkitAppRegion || bcs.getPropertyValue('-webkit-app-region'),
        buttons: Array.from(document.querySelectorAll('#titlebar .tb-btn')).map(b => ({ win: b.dataset.win, label: b.getAttribute('aria-label') })),
        radius: { tl: cs.borderTopLeftRadius, tr: cs.borderTopRightRadius, bl: cs.borderBottomLeftRadius, br: cs.borderBottomRightRadius },
        bodyBg: bs.backgroundColor, inner: [window.innerWidth, window.innerHeight], theme: document.documentElement.dataset.theme, pref: document.documentElement.dataset.themePreference,
      };
    })()`);
    assert(info.isDesktop, 'preload 未注入 deepfinDesktop');
    for (const m of ['close', 'isDesktop', 'minimize', 'notifyTheme', 'onWindowState', 'platform', 'toggleMaximize']) assert(info.methods.includes(m), `preload 缺少 ${m}`);
    assert(info.nodeLeak === 'undefined|undefined', `渲染进程泄露 Node：${info.nodeLeak}`);
    assert(info.bodyClass.includes('desktop-shell') && info.htmlClass.includes('has-desktop-shell'), '桌面壳 class 未设置');
    assert(info.titlebarDisplay === 'flex' && info.titlebarPosition === 'fixed', '自绘标题栏未显示/未固定');
    assert(info.buttons.length === 3 && info.buttons.some((b) => b.win === 'minimize') && info.buttons.some((b) => b.win === 'maximize') && info.buttons.some((b) => b.win === 'close'), '标题栏三按钮不完整');
    assert(info.bodyBg === 'rgba(0, 0, 0, 0)', `窗口根背景应透明（去白边），实际 ${info.bodyBg}`);
    assert(info.radius.bl === '12px' && info.radius.br === '12px', `还原状态底部圆角应为 12px：${JSON.stringify(info.radius)}`);
    assert(info.theme === 'light', `首次启动默认应为亮色，实际 ${info.theme}`);
    return { summary: `窗口 ${info.inner[0]}×${info.inner[1]}；标题栏三按钮；透明背景；底部圆角 ${info.radius.bl}/${info.radius.br}；preload 方法 ${info.methods.length} 个` };
  });

  // 准备数据（示例书 + 作品），便于亮/暗截图
  await fetch(`http://127.0.0.1:${port1}/api/v1/demo/seed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const created = await fetch(`http://127.0.0.1:${port1}/api/v1/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '桌面圆角窗口验证', inspiration: '验证无边框圆角窗口、自绘标题栏与主题持久化。', profileIds: ['global'], writingMode: 'original', pacing: 'collab', plannedChapters: 2, chapterLength: 1000 }),
  });
  assert(created.status === 201, `创建测试作品失败：HTTP ${created.status}`);
  projectId = (await created.json()).data.project.id;

  await step('标题栏按钮：最大化去圆角 → 还原恢复圆角；双击标题栏切换最大化', async () => {
    await page.evaluate(`document.querySelector('#titlebar [data-win="maximize"]').click()`);
    await waitFor(() => page.evaluate(`document.body.classList.contains('is-maximized')`), { timeoutMs: 5000, label: '最大化状态' });
    let st = await page.evaluate(`(() => { const b = document.querySelector('#titlebar [data-win="maximize"]'); const cs = getComputedStyle(document.querySelector('.app')); return { label: b.getAttribute('aria-label'), bl: cs.borderBottomLeftRadius, br: cs.borderBottomRightRadius, barBl: getComputedStyle(document.querySelector('#titlebar')).borderBottomLeftRadius }; })()`);
    assert(st.label === '还原', `最大化后按钮应变为还原：${st.label}`);
    assert(st.bl === '0px' && st.br === '0px' && st.barBl === '0px', `最大化应铺满去圆角：${JSON.stringify(st)}`);
    await page.evaluate(`document.querySelector('#titlebar [data-win="maximize"]').click()`);
    await waitFor(() => page.evaluate(`!document.body.classList.contains('is-maximized')`), { timeoutMs: 5000, label: '还原状态' });
    st = await page.evaluate(`(() => { const b = document.querySelector('#titlebar [data-win="maximize"]'); const cs = getComputedStyle(document.querySelector('.app')); return { label: b.getAttribute('aria-label'), bl: cs.borderBottomLeftRadius }; })()`);
    assert(st.label === '最大化' && st.bl === '12px', `还原后应恢复 12px 圆角与最大化按钮：${JSON.stringify(st)}`);
    // 双击标题栏（空白拖拽区域）→ 最大化；再次双击 → 还原
    await page.evaluate(`document.querySelector('#titlebar .tb-brand').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(() => page.evaluate(`document.body.classList.contains('is-maximized')`), { timeoutMs: 5000, label: '双击最大化' });
    await page.evaluate(`document.querySelector('#titlebar .tb-brand').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
    await waitFor(() => page.evaluate(`!document.body.classList.contains('is-maximized')`), { timeoutMs: 5000, label: '双击还原' });
    return { summary: '最大化按钮 → 去圆角/按钮变「还原」；还原 → 12px 圆角；双击标题栏最大化/还原均通过' };
  });

  await step('亮色实机截图（library / 创作台 / 设置，含圆角与自绘标题栏）', async () => {
    await page.evaluate(`location.hash = '/library'`);
    await page.reload();
    await page.waitForExpression(`document.querySelector('.library-page .stat-row') && document.querySelectorAll('.book-card').length >= 1 && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 15000, label: '亮色书库（含示例书）' });
    await sleep(250);
    await shot(page, 'desktop-window-light-library.png');
    await page.evaluate(`location.hash = ${JSON.stringify('/work/' + projectId)}`);
    await page.waitForExpression(`document.querySelector('.studio-page #studioCenter .studio-center-inner') && document.querySelector('#studioTop .studio-title')`, { timeoutMs: 15000, label: '亮色创作台' });
    await sleep(300);
    await shot(page, 'desktop-window-light-studio.png');
    await page.evaluate(`location.hash = '/settings'`);
    await page.waitForExpression(`document.querySelector('#apiBox .model-section') && document.querySelectorAll('.channel-card').length >= 2 && document.querySelectorAll('.task-row').length === 15`, { timeoutMs: 15000, label: '亮色设置页' });
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
    await sleep(300);
    await shot(page, 'desktop-window-light-settings.png');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `亮色页面出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: '亮色截图 3 张（library/studio/settings），无 JS/CSP 报错' };
  });

  await step('设置页切暗色（外观卡片自动保存到服务端）→ 暗色实机截图', async () => {
    await page.evaluate(`document.querySelector('#appearBox [data-set-action="set-theme"][data-value="dark"]').click()`);
    await waitFor(() => page.evaluate(`document.documentElement.dataset.theme === 'dark' && localStorage.getItem('deepfin.theme') === 'dark'`), { timeoutMs: 4000, label: '主题切换暗色' });
    await waitFor(async () => {
      try { const r = await fetch(`http://127.0.0.1:${port1}/api/v1/settings`); return (await r.json()).data.settings.theme === 'dark'; } catch { return false; }
    }, { timeoutMs: 5000, label: '服务端 theme=dark' });
    // 暗色 library
    await page.evaluate(`location.hash = '/library'`);
    await page.waitForExpression(`document.querySelector('.library-page .stat-row') && document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 10000, label: '暗色书库' });
    await sleep(250); await shot(page, 'desktop-window-dark-library.png');
    // 暗色 studio
    await page.evaluate(`location.hash = ${JSON.stringify('/work/' + projectId)}`);
    await page.waitForExpression(`document.querySelector('.studio-page #studioCenter .studio-center-inner') && document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 12000, label: '暗色创作台' });
    await sleep(300); await shot(page, 'desktop-window-dark-studio.png');
    // 暗色 settings
    await page.evaluate(`location.hash = '/settings'`);
    await page.waitForExpression(`document.querySelector('#apiBox .model-section') && document.querySelectorAll('.channel-card').length >= 2 && document.documentElement.dataset.theme === 'dark'`, { timeoutMs: 12000, label: '暗色设置页' });
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; return true; })()`);
    await sleep(300); await shot(page, 'desktop-window-dark-settings.png');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `暗色页面出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: '暗色自动保存到 settings.theme=dark；暗色截图 3 张；无 JS/CSP 报错' };
  });

  await step('点击自绘关闭按钮：进程退出、后端端口释放', async () => {
    const r = await closeWindow(child, page, port1, launch1.exit, { viaButton: true });
    assert(r.exit.code !== null || r.exit.signal !== null, '点击标题栏关闭后进程未退出');
    assert(r.portReleased, `退出后端口 ${port1} 仍可访问`);
    try { page.close(); } catch { /* ignore */ }
    page = null; launch1.page = null;
    return { summary: `输入/退出 ${JSON.stringify(r.exit)}；端口 ${port1} 已释放` };
  });

  // ---------- 第二次启动：全新 userData（localStorage 丢失）+ 不同端口，服务端主题仍为暗色 ----------
  launch2 = await launch({ dataDir, userDataDir: userData2, port: port2 });
  child = launch2.child; page = launch2.page;
  await step('重启（全新 userData / localStorage 丢失、端口变化）：从服务端 settings.theme 恢复暗色', async () => {
    await page.waitForExpression(`document.querySelector('.library-page .stat-row') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 25000, label: '重启后书库页' });
    await waitFor(() => page.evaluate(`document.documentElement.dataset.theme === 'dark'`), { timeoutMs: 8000, label: '服务端主题恢复暗色' });
    const info = await page.evaluate(`(() => ({ theme: document.documentElement.dataset.theme, pref: document.documentElement.dataset.themePreference, stored: localStorage.getItem('deepfin.theme'), bodyClass: document.body.className, radius: getComputedStyle(document.querySelector('.app')).borderBottomLeftRadius, titlebar: getComputedStyle(document.querySelector('#titlebar')).display }))()`);
    assert(info.theme === 'dark' && info.pref === 'dark', `应恢复暗色偏好：${JSON.stringify(info)}`);
    assert(info.stored === 'dark', `启动校准后应写回 localStorage 缓存：${info.stored}`);
    assert(info.bodyClass.includes('desktop-shell') && info.titlebar === 'flex' && info.radius === '12px', '重启后桌面壳/标题栏/圆角未恢复');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `重启页面出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: `新 userData 初始无缓存、端口 ${port1}→${port2}；服务端 theme=dark 恢复 dataset.theme=dark 并写回 localStorage；标题栏/圆角正常` };
  });

  await step('第二次点击自绘关闭按钮：退出并释放新端口', async () => {
    const r = await closeWindow(child, page, port2, launch2.exit, { viaButton: true });
    assert(r.exit.code !== null || r.exit.signal !== null, '第二次关闭后进程未退出');
    assert(r.portReleased, `退出后端口 ${port2} 仍可访问`);
    try { page.close(); } catch { /* ignore */ }
    page = null; launch2.page = null;
    return { summary: `退出 ${JSON.stringify(r.exit)}；端口 ${port2} 已释放` };
  });
} catch (err) {
  fatal = err;
  log(`\n开发模式桌面实测中止：${String(err?.message || err).slice(0, 600)}`);
  try { if (page) await shot(page, '_desktop-dev-fail.png'); } catch { /* ignore */ }
} finally {
  for (const l of [launch1, launch2]) {
    try { if (l?.child && l.child.exitCode === null) killTree(l.child.pid); } catch { /* ignore */ }
    try { l?.child?.kill(); } catch { /* ignore */ }
    try { l?.page?.close(); } catch { /* ignore */ }
  }
  try {
    const baseTmp = globalThis.__deepfinDevCleanup?.baseTmp;
    if (baseTmp && baseTmp.startsWith(path.join(ROOT, 'tests', '.tmp', 'dev-electron-'))) await fsp.rm(baseTmp, { recursive: true, force: true });
    // 清理失败截图
    try { await fsp.unlink(path.join(SHOT_DIR, '_desktop-dev-fail.png')); } catch { /* ignore */ }
  } catch { /* ignore */ }
  const summary = {
    ranAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), ok: !fatal,
    fatal: fatal ? String(fatal.message || fatal).slice(0, 800) : null,
    steps, screenshots, projectId, ports: [port1, port2],
    electron: (() => { try { return require('electron/package.json').version; } catch { return null; } })(),
    note: '开发模式 Electron（非打包 exe）窗口实测；数据目录为临时目录，最终阶段重新打包后再对 exe 复测。',
  };
  await fsp.writeFile(RESULT_FILE, JSON.stringify(summary, null, 2) + '\n');
  log(`\n结果：${summary.ok ? '通过' : '未通过'}（${steps.filter((s) => s.ok).length} 步通过，${steps.filter((s) => !s.ok).length} 失败；耗时 ${(summary.durationMs / 1000).toFixed(1)}s）`);
  log('结果文件：tests/smoke/last-desktop-dev-result.json');
  process.exit(summary.ok ? 0 : 1);
}
