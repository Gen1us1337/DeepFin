#!/usr/bin/env node
/**
 * Windows 桌面版（Electron 打包后的 .exe）真实启动自测（手动运行，不进 npm test）：
 *   node tests/ui/desktop-smoke.mjs [exePath]
 *
 * 默认优先选择双击入口 dist/知鱼 DeepFin.exe（启动器，旧内核兼容），其次 dist/DeepFin-*-portable.exe（便携免安装版），
 * 否则 dist/win-unpacked/*.exe。也可以把任意 .exe 路径作为第一个参数传入。
 * 做法：用可执行文件参数 --remote-debugging-port=<port> 启动真实 exe（不修改程序），通过 CDP 驱动其独立窗口：
 *  1) 默认用户数据目录：不设 DEEPFIN_DATA_DIR，读取 %APPDATA%\DeepFin\desktop-runtime.json 校验数据目录为可写的 %APPDATA%\DeepFin\data；
 *  2) 窗口加载 http://127.0.0.1:<port>/ → 页面正常渲染、标题为「知鱼 DeepFin」、无 JS 报错；
 *  3) 圆角无边框桌面壳：自绘标题栏品牌 + 最小化/最大化/关闭、根容器圆角、桌面标志；
 *  4) 在桌面窗口里真实导入 TXT 书籍（文件从 tests/smoke/sample-book.txt）→ 书库出现书卡 → 数据文件写入约定数据目录；
 *  5) 进入单书页：三 tab →「关键词找情节」本地检索（不加模型 Key 也能用）→ 勾选结果，截图 desktop-exe-book-keywords.png；
 *  6) 打开设置页（读取真实后端设置）→ 新布局分区（模型与思考通道/16 任务滑条 + 分析与文笔 + 人设 + 外观/更新 + 应用间通信 + 关于）；
 *  7) 截图 docs/screenshots/desktop-exe-library.png、desktop-exe-book-keywords.png、desktop-exe-settings.png；
 *  6) 关闭窗口 → 应用进程退出 → 后端端口释放（连接被拒绝）；清理本次创建的测试数据目录（仅当运行前不存在）。
 * 结果写 tests/smoke/last-desktop-result.json（gitignore）。
 */
import { spawn, execFileSync } from 'node:child_process';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { CdpPage, waitFor, freePort, sleep } from './cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..');
const SHOT_DIR = path.join(ROOT, 'docs', 'screenshots');
const RESULT_FILE = path.join(ROOT, 'tests', 'smoke', 'last-desktop-result.json');
const SAMPLE_FILE = path.join(ROOT, 'tests', 'smoke', 'sample-book.txt');
const startedAt = new Date();
const steps = [];
const log = (s) => process.stdout.write(`${s}\n`);
function assert(c, m) { if (!c) throw new Error(`断言失败：${m}`); }

async function findExe(arg) {
  if (arg) { await fsp.access(arg); return path.resolve(arg); }
  const dist = path.join(ROOT, 'dist');
  let names = [];
  try { names = await fsp.readdir(dist); } catch { names = []; }
  // 优先用户双击入口：启动器 dist/知鱼 DeepFin.exe（现代 Windows 原样转启 portable 包；旧内核自动加沙箱兼容开关）
  if (names.includes('知鱼 DeepFin.exe')) return path.join(dist, '知鱼 DeepFin.exe');
  const portable = names.filter((n) => /^DeepFin-.*portable\.exe$/i.test(n)).sort();
  if (portable.length) return path.join(dist, portable[portable.length - 1]);
  const unpackedDir = path.join(dist, 'win-unpacked');
  try {
    const files = await fsp.readdir(unpackedDir);
    const exe = files.find((n) => n.endsWith('.exe'));
    if (exe) return path.join(unpackedDir, exe);
  } catch { /* none */ }
  throw new Error('未找到已构建的桌面 .exe：请先运行 npm.cmd run build:win（或 npm.cmd run pack）');
}

async function httpStatus(url, headers = {}) {
  try { const r = await fetch(url, { headers, signal: AbortSignal.timeout(2500) }); return r.status; } catch { return 0; }
}

async function connectToApp(debugPort, { timeoutMs = 60000 } = {}) {
  const target = await waitFor(async () => {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`, { signal: AbortSignal.timeout(2000) });
      const list = await res.json();
      return list.find((t) => t.type === 'page' && /^http:\/\/127\.0\.0\.1:\d+\//.test(t.url) && t.webSocketDebuggerUrl) || null;
    } catch { return null; }
  }, { timeoutMs, label: 'Electron 窗口远程调试目标' });
  const page = await new CdpPage(target.webSocketDebuggerUrl).connect();
  // v0.4.2：不再强制 1440×900，保留真实默认窗口 1100×720 供布局/截图验证
  return { page, target };
}

function killTree(pid) {
  try { execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch { /* ignore */ }
}

let exePath = null; let exeDir = ''; let child = null; let page = null; let backendPort = 0; let dataDir = null; let userDataDir = null; let cleanupTargets = []; let fatal = null;
const screenshots = [];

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

try {
  log('知鱼 DeepFin · Windows 桌面版（.exe）启动自测');
  exePath = await findExe(process.argv[2]);
  log(`  可执行文件：${exePath}（${((await fsp.stat(exePath)).size / 1024 / 1024).toFixed(1)} MB）`);
  exeDir = path.dirname(exePath);
  const debugPort = await freePort();
  const preferredBackendPort = await freePort(); // v0.5.0：测试专用非 8787 端口（经 PORT 环境变量透传给主进程后端）
  const startedAtMs = Date.now();
  // 记录运行前是否存在相关用户数据目录：不存在的才在结束后清理（不误删真实用户数据）
  // 便携版：<exe 所在目录>\\data + .deepfin-runtime；安装版：%APPDATA%\\DeepFin
  const cleanupCandidates = [
    path.join(exeDir, 'data'), path.join(exeDir, '.deepfin-runtime'), path.join(exeDir, 'save-out'),
    path.join(process.env.APPDATA || '', 'DeepFin'), path.join(os.homedir(), 'AppData', 'Roaming', 'DeepFin'),
  ];
  const preExisting = new Map(cleanupCandidates.filter(Boolean).map((p) => [p, fs.existsSync(p)]));

  // 真实启动（默认数据目录；不设 DEEPFIN_DATA_DIR）。为测试关闭启动自动更新检查（避免外网依赖）。
  // 注意：若宿主环境设置了 ELECTRON_RUN_AS_NODE=1，Electron 会退化成普通 Node 进程；启动桌面版前必须移除该变量
  const saveOutDir = path.join(exeDir, 'save-out');
  try { fs.mkdirSync(saveOutDir, { recursive: true }); } catch { /* ignore */ }
  // v0.4.2：DEEPFIN_SAVE_DIR 仅测试钩子——跳过原生保存对话框，直接存到隔离副本目录（走同一写入/回退逻辑）
  const launchEnv = { ...process.env, DEEPFIN_DISABLE_UPDATE_CHECK: '1', DEEPFIN_LOG_LEVEL: 'warn', DEEPFIN_NO_ERROR_DIALOG: '1', DEEPFIN_SAVE_DIR: saveOutDir, PORT: String(preferredBackendPort) };
  delete launchEnv.ELECTRON_RUN_AS_NODE;
  child = spawn(exePath, [`--remote-debugging-port=${debugPort}`], {
    cwd: exeDir,
    env: launchEnv,
    stdio: 'ignore', windowsHide: false,
  });
  let exitedEarly = null; let exitInfo = null;
  child.on('exit', (code, signal) => { exitInfo = { code, signal }; if (!steps.length) exitedEarly = { code, signal }; });

  const conn = await step('启动 .exe 并发现独立桌面窗口（CDP）', async () => {
    const c = await connectToApp(debugPort, { timeoutMs: 90000 });
    page = c.page;
    return { summary: `窗口目标：${c.target.title || '(加载中)'} · ${c.target.url}` };
  }).catch((e) => { throw e; });
  // 等待页面就绪
  await step('窗口页面加载完成：品牌/书库首屏、无 JS/CSP 报错', async () => {
    await page.waitForExpression(`document.querySelector('.library-page .stat-row') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 20000, label: '桌面窗口书库页' });
    const title = await page.evaluate('document.title');
    assert(title.includes('知鱼 DeepFin'), `窗口标题异常：${title}`);
    const side = await page.evaluate(`document.querySelector('#sidebar')?.innerText || ''`);
    for (const s of ['知鱼', 'DeepFin', '参考书库', '我的作品', '我的口味', '设置', '插件市场', '本地运行 · 数据仅存本机']) assert(side.includes(s), `侧栏缺少「${s}」`);
    const isDesktop = await page.evaluate(`Boolean(window.deepfinDesktop && window.deepfinDesktop.isDesktop)`);
    const nodeLeak = await page.evaluate(`typeof window.require + '|' + typeof window.process`);
    assert(isDesktop === true, 'preload 未注入 window.deepfinDesktop');
    assert(nodeLeak === 'undefined|undefined', `渲染进程不应暴露 Node：${nodeLeak}`);
    await page.waitForExpression(`!document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 8000, label: '书库加载' });
    // v0.2.0：无边框圆角窗口 + 自绘标题栏（品牌/窗口控制/根容器圆角）
    const shell = await page.evaluate(`(() => { const app = document.querySelector('.app'); const bar = document.querySelector('#titlebar'); return { radiusBottom: app ? getComputedStyle(app).borderBottomLeftRadius : '', radiusTop: bar ? getComputedStyle(bar).borderTopLeftRadius : '', barDisplay: bar ? getComputedStyle(bar).display : '', brand: bar?.innerText || '', controls: document.querySelectorAll('#titlebar [data-win]').length, desktopClass: document.body.classList.contains('desktop-shell').toString(), bodyBg: getComputedStyle(document.body).backgroundColor }; })()`);
    // 圆角由两段组成：标题栏顶部 12px + 根容器底部 12px（最大化时由 body.is-maximized 置 0）
    assert(parseFloat(shell.radiusBottom) > 0 && parseFloat(shell.radiusTop) > 0, `圆角窗口样式不完整（标题栏顶部 ${shell.radiusTop} / 根容器底部 ${shell.radiusBottom}）`);
    assert(shell.barDisplay !== 'none' && shell.brand.includes('知鱼 DeepFin') && shell.controls === 3, `自绘标题栏不完整：${JSON.stringify(shell)}`);
    assert(shell.desktopClass === 'true', '桌面壳未添加 desktop-shell 类');
    assert(page.jsErrors.length === 0, `JS 异常：${page.jsErrors.join(' | ')}`);
    assert(page.cspViolations.length === 0, `CSP 违规：${page.cspViolations.join(' | ')}`);
    // v0.4.2：默认窗口 1100×720；书库页在 1100 宽下无横向溢出
    const winInfo = await page.evaluate(`(() => ({ outerW: window.outerWidth, outerH: window.outerHeight, innerW: window.innerWidth, innerH: window.innerHeight, docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth, mainOverflow: (document.getElementById('main')?.scrollWidth || 0) - (document.getElementById('main')?.clientWidth || 0), screenW: screen.width, screenH: screen.height, availW: screen.availWidth, availH: screen.availHeight }))()`);
    let cdpBounds = null;
    try {
      const w = await page.send('Browser.getWindowForTarget');
      if (w?.windowId) { const b = await page.send('Browser.getWindowBounds', { windowId: w.windowId }); cdpBounds = b?.bounds || null; }
    } catch { /* Electron 可能不支持 Browser.getWindowBounds；以 window.outerWidth/outerHeight 为准 */ }
    const winW = cdpBounds?.width || winInfo.outerW;
    const winH = cdpBounds?.height || winInfo.outerH;
    assert(winW === 1100 && winH === 720, `默认窗口应为 1100×720（实际 ${winW}×${winH}；outer ${winInfo.outerW}×${winInfo.outerH}；cdp ${JSON.stringify(cdpBounds)}）`);
    assert(winInfo.docOverflow <= 1 && winInfo.mainOverflow <= 1, `桌面 1100×720 书库页出现横向溢出：doc ${winInfo.docOverflow} / main ${winInfo.mainOverflow}`);
    return { summary: `document.title="${title}"；preload 只读标志存在；window.require/process 未暴露；圆角（顶 ${shell.radiusTop} / 底 ${shell.radiusBottom}）+ 自绘标题栏（3 个窗口按钮）；默认窗口 ${winW}×${winH}；书库页无横向溢出；JS/CSP 错误 0` };
  });

  const runtime = await step('读取运行信息：打包模式、后端端口、默认数据目录', async () => {
    // 便携版运行信息在 <exe 目录>\.deepfin-runtime；安装版在 %APPDATA%\DeepFin
    const candidateRoots = [path.join(exeDir, '.deepfin-runtime'), path.join(process.env.APPDATA || '', 'DeepFin'), path.join(os.homedir(), 'AppData', 'Roaming', 'DeepFin')];
    let found = null; let runtimeFile = null;
    for (const root of candidateRoots) {
      const f = path.join(root, 'desktop-runtime.json');
      try { const j = JSON.parse(await fsp.readFile(f, 'utf8')); if (j && j.port) { found = j; runtimeFile = f; break; } } catch { /* next */ }
    }
    assert(found, '未找到 desktop-runtime.json（用户数据目录）');
    userDataDir = path.dirname(runtimeFile);
    dataDir = found.dataDir; backendPort = found.port;
    assert(found.packaged === true, '应运行在打包模式（app.isPackaged=true）');
    if (found.portableMode) {
      // 便携版：exe 同目录 data\\ + userData=<exe 目录>\\.deepfin-runtime（绿色便携，数据随 exe 走）
      assert(userDataDir === path.join(exeDir, '.deepfin-runtime'), `便携版 userData 应在 exe 目录下：${userDataDir}`);
      assert(dataDir === path.join(exeDir, 'data'), `便携版数据目录应为 exe 同目录 data\\：${dataDir}`);
    } else {
      // 安装版：%APPDATA%\\DeepFin\\data
      assert(dataDir === path.join(userDataDir, 'data'), `安装版默认数据目录应为 userData/data：${dataDir}（userData=${userDataDir}）`);
    }
    assert(found.port !== 8787, `桌面冒烟不应使用用户的 8787 端口（实际 ${found.port}；PORT 环境透传应生效）`);
    assert(path.isAbsolute(dataDir), '数据目录应为绝对路径（可写位置，不在只读 asar 内）');
    assert(!/app\.asar/i.test(dataDir), '数据目录不能位于只读 asar 内');
    cleanupTargets = [...new Set([dataDir, userDataDir, ...cleanupCandidates].filter(Boolean))].filter((p) => preExisting.has(p) && !preExisting.get(p));
    // 用后端健康检查确认只监听回环端口
    const health = await (await fetch(`http://127.0.0.1:${backendPort}/api/v1/health`)).json();
    assert(health.ok && health.data.status === 'ok', '后端健康检查失败');
    return { runtimeFile, summary: `packaged=${found.packaged} portableMode=${Boolean(found.portableMode)}；后端 ${found.url}（仅 127.0.0.1:${backendPort}）；数据目录 ${dataDir}` };
  });

  await step('桌面窗口内真实导入 TXT：书库出现书卡，数据写入默认数据目录', async () => {
    await page.evaluate(`(() => { document.querySelector('[data-side-action="open-import"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('#overlayRoot .modal #importFile')`, { timeoutMs: 8000, label: '导入弹窗' });
    await page.setFileInput('#importFile', [SAMPLE_FILE]);
    await page.evaluate(`document.querySelector('#importFile')?.dispatchEvent(new Event('change', { bubbles: true }))`);
    await page.waitForExpression(`document.querySelector('.import-result-title')?.innerText.includes('导入成功')`, { timeoutMs: 15000, label: '桌面窗口导入成功' });
    await page.evaluate(`(() => { document.querySelector('[data-import-action="finish"]')?.click(); return true; })()`);
    await page.waitForExpression(`!document.querySelector('#overlayRoot .overlay') && document.querySelectorAll('.book-card').length >= 1`, { timeoutMs: 8000, label: '书库书卡' });
    // 校验数据写入默认数据目录（不是 asar/安装目录）
    const booksDir = path.join(dataDir, 'books');
    const ids = (await fsp.readdir(booksDir, { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    assert(ids.length >= 1, `数据目录 books/ 为空：${booksDir}`);
    const meta = JSON.parse(await fsp.readFile(path.join(booksDir, ids[0], 'meta.json'), 'utf8'));
    const chapters = JSON.parse(await fsp.readFile(path.join(booksDir, ids[0], 'chapters.json'), 'utf8'));
    assert(meta.title && chapters.length === 3, '写入的数据不完整');
    const delUi = await page.evaluate(`(() => ({ card: !!document.querySelector('.book-card [data-lib-action="delete-book"]'), side: !!document.querySelector('#sidebar [data-side-action="delete-book"]'), label: document.querySelector('.book-card [data-lib-action="delete-book"]')?.getAttribute('aria-label') || '' }))()`);
    assert(delUi.card && delUi.side && delUi.label.includes('删除'), `v0.3.1 书卡/侧栏删除入口缺失：${JSON.stringify(delUi)}`);
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, '导入过程中出现 JS/CSP 报错');
    await fsp.mkdir(SHOT_DIR, { recursive: true });
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
    await sleep(200);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-library.png')); screenshots.push('docs/screenshots/desktop-exe-library.png');
    return { summary: `导入《${meta.title}》${meta.chapterCount} 章；数据落盘 ${booksDir.replace(/\\/g, '/')}/<bookId>/meta.json` };
  });

  await step('桌面窗口内进入单书页：三 tab → 关键词找情节本地检索 → 勾选结果（无需模型 Key）', async () => {
    await page.evaluate(`(() => { document.querySelector('.book-card .book-card-main')?.click(); return true; })()`);
    await page.waitForExpression(`location.hash.startsWith('#/book/') && document.querySelector('.book-head') && document.querySelectorAll('.book-tab').length === 3`, { timeoutMs: 12000, label: '桌面窗口单书页' });
    const tabs = await page.evaluate(`document.querySelector('.book-tabs')?.innerText || ''`);
    for (const t of ['口味报告', '章节分析', '关键词找情节']) assert(tabs.includes(t), `单书页缺少 tab「${t}」`);
    // v0.5.0：书籍信息入口 → 右侧浮层抽屉（书页级信息统一收进此处；默认收起）
    const headCompact = await page.evaluate(`(() => ({ title: document.querySelector('.book-head .bh-title')?.innerText || '', hasCoverInHead: Boolean(document.querySelector('.book-head .cover')), hasInfoBtn: Boolean(document.querySelector('.book-head .book-info-toggle')), hasAnalyze: Boolean(document.querySelector('.book-head [data-book-action="analyze"]')) }))()`);
    assert(headCompact.title && !headCompact.hasCoverInHead && headCompact.hasInfoBtn && headCompact.hasAnalyze, `单书页顶部应只留书名/状态/主按钮/书籍信息入口：${JSON.stringify(headCompact)}`);
    assert(!(await page.evaluate(`Boolean(document.querySelector('#bookInfoDrawer'))`)), '书籍信息抽屉应默认收起');
    await page.evaluate(`(() => { document.querySelector('.book-info-toggle')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('#bookInfoDrawer') && document.querySelector('#bookInfoDrawer [data-book-mode]') && document.querySelector('#bookInfoDrawer [data-book-action="toggle-analysis-options"]')`, { timeoutMs: 6000, label: '桌面单书页书籍信息抽屉' });
    const infoText = await page.evaluate(`document.querySelector('#bookInfoDrawer')?.innerText || ''`);
    for (const s of ['书籍信息', '分析方式', '分析选项', '补充说明', '历史版本', '费用估算', '我的评分', '我的说明']) assert(infoText.includes(s), `书籍信息抽屉缺少「${s}」`);
    await sleep(240);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-book-info.png')); screenshots.push('docs/screenshots/desktop-exe-book-info.png');
    await page.evaluate(`(() => { document.querySelector('#bookInfoDrawer .app-drawer-close')?.click(); return true; })()`);
    await page.waitForExpression(`!document.querySelector('#bookInfoDrawer')`, { timeoutMs: 4000, label: '书籍信息抽屉关闭' });
    await page.evaluate(`(() => { document.querySelector('[data-book-tab="keywords"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.kw-query-card') && document.querySelector('.kw-intro-card') && document.querySelector('#keywordRankingMount')`, { timeoutMs: 6000, label: '桌面窗口关键词 tab' });
    // 填关键词「林晚」（示例书三章都出现），点添加 → 开始检索（纯本地，不调用模型）
    await page.evaluate(`(() => { const el = document.querySelector('[data-kw-input]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '林晚'); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await page.evaluate(`(() => { document.querySelector('.kw-query-card [data-book-action="kw-add"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelectorAll('.kw-chip').length === 1 && document.querySelector('.kw-chip-term')?.innerText === '林晚'`, { timeoutMs: 4000, label: '桌面窗口关键词添加' });
    await page.evaluate(`(() => { document.querySelector('.kw-query-card [data-book-action="kw-search"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelectorAll('.kw-row').length >= 1 && document.querySelector('.kw-summary')?.innerText.includes('章命中')`, { timeoutMs: 10000, label: '桌面窗口关键词检索结果' });
    const kwText = await page.evaluate(`document.querySelector('.kw-result-card')?.innerText || ''`);
    assert(kwText.includes('相对分非概率') && kwText.includes('命中') && kwText.includes('密度'), '关键词结果应显示相对分说明/命中/密度');
    assert(await page.evaluate(`document.querySelectorAll('.kw-row mark').length > 0`), '关键词结果应有高亮片段');
    // 勾选第一条结果 → 分析栏显示已选与分析按钮（未配置模型时不实际发起分析）
    await page.evaluate(`(() => { document.querySelector('.kw-row [data-kw-select]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.kw-analyze-bar')?.innerText.includes('已选 1 章') && document.querySelector('.kw-analyze-bar [data-book-action="kw-analyze-selected"]')`, { timeoutMs: 4000, label: '桌面窗口关键词勾选' });
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 5000 }).catch(() => {});
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
    await sleep(240);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-book-keywords.png')); screenshots.push('docs/screenshots/desktop-exe-book-keywords.png');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `关键词 tab 出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: `单书页三 tab；关键词「林晚」本地检索命中 ${await page.evaluate(`document.querySelectorAll('.kw-row').length`)} 章、高亮片段、勾选后已选 1 章；未调用模型；JS/CSP 错误 0` };
  });

  await step('桌面窗口内打开设置页：读取真实后端设置、新布局（通道/16 任务/分析与文笔等）渲染、无报错', async () => {
    await page.evaluate(`location.hash = '/settings'`);
    await page.waitForExpression(`document.querySelector('#tasksCard') && document.querySelectorAll('#tasksCard .task-row').length === 16 && document.querySelector('#analysisCard') && document.querySelector('#connectBox .connect-grid') && document.querySelector('#aboutBox .about-list') && document.querySelector('#personasBox') && document.querySelector('#appearBox') && document.querySelector('#updateBox')`, { timeoutMs: 15000, label: '桌面窗口设置页' });
    const text = await page.evaluate(`document.querySelector('.settings-page')?.innerText || ''`);
    for (const s of ['模型与思考', '分析与文笔', '人设与口吻', '外观', '自动更新', '应用间通信', '关于']) assert(text.includes(s), `设置页缺少「${s}」`);
    const baseUrl = await page.evaluate(`document.querySelector('#apiBaseUrl')?.innerText || ''`);
    assert(baseUrl === `http://127.0.0.1:${backendPort}/api/v1`, `设置页 API 基地址应与后端一致：${baseUrl}`);
    const layout = await page.evaluate(`(() => ({ taskRows: document.querySelectorAll('#tasksCard .task-row').length, tasksText: document.querySelector('#tasksCard')?.innerText || '', channelCards: document.querySelectorAll('#channelsCard .channel-card').length, channelEmpty: Boolean(document.querySelector('#channelsCard .note-empty')), sliders: document.querySelectorAll('#tasksCard .think-ctl input[type="range"]').length, cliche: Boolean(document.querySelector('#analysisCard #clicheWordsInput')), analysisText: document.querySelector('#analysisCard')?.innerText || '', legacyKeys: Array.from(document.querySelectorAll('#apiBox input[type="password"]')).map(i => i.value), mainKeyInputs: Array.from(document.querySelectorAll('.settings-page > .settings-stack > * input[type="password"]')).map(i => i.value) }))()`);
    assert(layout.taskRows === 16 && layout.sliders >= 14, `任务分配应渲染 16 个任务与文本思考滑条（实际 ${layout.taskRows} 行 / ${layout.sliders} 滑条）`);
    assert(layout.tasksText.includes('AI 关键词建议') && !layout.tasksText.includes('预留'), '任务列表应显示「AI 关键词建议」（不再是预留）');
    assert(layout.channelCards > 0 || layout.channelEmpty, '提供商通道卡片或空状态应渲染');
    assert(layout.cliche && layout.analysisText.includes('默认分析方式') && layout.analysisText.includes('分批发送') && layout.analysisText.includes('精简固定上下文') && layout.analysisText.includes('AI 腔 / 套路词表'), '分析与文笔分区不完整');
    assert(layout.legacyKeys.every((v) => v === '') && layout.mainKeyInputs.every((v) => v === ''), '页面不应回显任何明文密钥');
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
    await sleep(250);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-settings.png')); screenshots.push('docs/screenshots/desktop-exe-settings.png');
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `设置页出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: `新布局齐全（${layout.channelCards} 个通道/空态、16 任务行、${layout.sliders} 个思考滑条、分析与文笔词表）；API 基地址 ${baseUrl} 与动态端口一致；密钥框为空不回显` };
  });

  await step('桌面窗口内进入创作台：示例数据 → 新建作品 → 对话式创作台渲染正常、作品写入数据目录', async () => {
    const seedRes = await fetch(`http://127.0.0.1:${backendPort}/api/v1/demo/seed`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert(seedRes.status === 201, `示例数据创建失败：${seedRes.status}`);
    await page.evaluate(`location.hash = '/works'`);
    await page.waitForExpression(`document.querySelector('.works-page .page-head [data-works-action="new"]')`, { timeoutMs: 10000, label: '作品页（桌面）' });
    await page.evaluate(`(() => { document.querySelector('.works-page .page-head [data-works-action="new"]').click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.modal-work #wmTitle')`, { timeoutMs: 10000, label: '新建作品弹窗（桌面）' });
    await page.evaluate(`(() => { const set = (sel, val) => { const el = document.querySelector(sel); const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, val); el.dispatchEvent(new Event('input', { bubbles: true })); }; set('#wmTitle', '桌面端创作台验证'); set('#wmInsp', '在桌面窗口里验证进入创作台与读取数据。'); return true; })()`);
    await page.evaluate(`(() => { document.querySelector('.modal-work [data-wm-action="submit"]').click(); return true; })()`);
    await page.waitForExpression(`location.hash.startsWith('#/work/') && document.querySelector('.studio-page #studioCenter .studio-center-inner') && !document.querySelector('#view > .page > .loading-block')`, { timeoutMs: 15000, label: '桌面窗口创作台' });
    const text = await page.evaluate(`document.querySelector('.studio-page')?.innerText || ''`);
    for (const s of ['桌面端创作台验证', '对话式创作', '生成大纲', '章节', '人物', '大纲', '故事圣经', '作品设置', '导出']) assert(text.includes(s), `创作台缺少「${s}」`);
    // v0.5.0：入口化抽屉默认全部收起；点击入口展开章节抽屉、再点同一入口收起
    assert(!(await page.evaluate(`Boolean(document.querySelector('#studioDrawerPanel'))`)), '创作台抽屉默认应全部收起');
    await page.evaluate(`(() => { document.querySelector('#studioDrawerBar [data-drawer="chapters"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('#studioDrawerPanel')?.getAttribute('aria-label') === '章节目录' && document.querySelector('#studioDrawerBar [data-drawer="chapters"]')?.getAttribute('aria-expanded') === 'true'`, { timeoutMs: 5000, label: '桌面创作台章节抽屉展开' });
    await page.evaluate(`(() => { document.querySelector('#studioDrawerBar [data-drawer="chapters"]')?.click(); return true; })()`);
    await page.waitForExpression(`!document.querySelector('#studioDrawerPanel')`, { timeoutMs: 4000, label: '桌面创作台章节抽屉收起' });
    const projDirs = (await fsp.readdir(path.join(dataDir, 'projects'), { withFileTypes: true })).filter((e) => e.isDirectory()).map((e) => e.name);
    assert(projDirs.length >= 1, '新建作品应写入可写数据目录 projects/');
    await page.waitForExpression(`document.querySelector('.studio-page') && document.querySelector('#studioTop .studio-title')`, { timeoutMs: 6000 });
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `进入创作台出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
    await sleep(280);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-studio.png')); screenshots.push('docs/screenshots/desktop-exe-studio.png');
    return { summary: `示例数据 + 新建作品后进入 #/work/<id> 创作台：标题/对话区/导出 + 5 个入口（章节·人物·大纲·故事圣经·作品设置）齐全；章节抽屉默认收起、入口展开后同入口收起；数据目录 projects/ 已落盘；JS/CSP 错误 0` };
  });

  await step('桌面窗口进入画图工坊：侧栏第 6 项、作品/预设读取、自由创作输入与未配置画图模型引导', async () => {
    await page.evaluate(`(() => { location.hash = '/art'; return true; })()`);
    await page.waitForExpression(`location.hash === '#/art' && document.querySelector('.art-page .art-summary-bar')`, { timeoutMs: 12000, label: '桌面窗口画图工坊' });
    // v0.5.0：生成设置收进右侧浮层抽屉（默认收起）；中间为生成结果 + 图片库
    assert(!(await page.evaluate(`Boolean(document.querySelector('#artDrawerPanel'))`)), '画图工坊生成设置抽屉默认应收起');
    assert(await page.evaluate(`Boolean(document.querySelector('#artResultPanel [data-art-action="generate"]') && document.querySelector('#artGallery'))`), '画图工坊中间应有开始画图主按钮与图片库');
    await page.evaluate(`(() => { document.querySelector('.art-drawer-toggle')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('#artDrawerPanel') && document.querySelectorAll('.style-chip').length === 15 && document.querySelector('.art-char-empty')`, { timeoutMs: 8000, label: '画图工坊生成设置抽屉就绪' });
    const artText = await page.evaluate(`document.querySelector('.art-page')?.innerText || ''`);
    for (const s of ['画图工坊', '人物画图', '自由创作', '画面情节描述', '国风二次元', '日系二次元', '赛璐璐', '水墨', '赛博朋克', '开始画图']) assert(artText.includes(s), `画图工坊缺少「${s}」`);
    // 未配置画图模型（桌面版无 .env.local）：应有明确引导「去设置配置画图模型」
    assert(artText.includes('画图模型未配置') && artText.includes('去设置配置画图模型'), '未配置画图模型时应有引导');
    assert(await page.evaluate(`Boolean(document.querySelector('.art-model-warn a[href="#/settings"]'))`), '应有去设置链接');
    assert(await page.evaluate(`document.querySelector('[data-art-action="generate"]')?.disabled === true`), '未配置画图模型时开始画图应禁用');
    // 自由创作：可手写描述，按钮随输入可用；无画图键时仍保持禁用
    await page.evaluate(`(() => { document.querySelector('[data-art-action="set-mode"][data-value="freeform"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('#artScene') && document.querySelector('.art-char') === null`, { timeoutMs: 4000, label: '自由创作模式' });
    await page.evaluate(`(() => { const el = document.querySelector('#artScene'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(el, '雨夜霓虹下的少女撑着透明的伞'); el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    assert(await page.evaluate(`document.querySelector('#artScene').value.includes('透明') && document.querySelector('[data-art-action="generate"]').disabled === true`), '自由创作可输入；未配置画图模型时仍不可生成');
    // 回到人物画图模式用于截图（显示人物空态引导 + 预设）；先截抽屉（含参考章节多选入口），再关抽屉截中间主区
    await page.evaluate(`(() => { document.querySelector('[data-art-action="set-mode"][data-value="character"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.art-char-empty') && document.querySelectorAll('.art-char').length === 0`, { timeoutMs: 4000, label: '人物画图模式' });
    // 该桌面样例作品是空项目（无人物/无章节）：参考章节入口存在但按 sceneDisabled 规则禁用（有章节/人物后在 E2E 中展开验证多选面板）
    const refBtn = await page.evaluate(`(() => { const b = document.querySelector('[data-art-action="toggle-chapter-picker"]'); return b ? { exists: true, text: b.innerText || '', disabled: b.disabled } : { exists: false }; })()`);
    assert(refBtn.exists && refBtn.text.includes('选择参考章节'), `生成设置抽屉应包含「选择参考章节（可多选）」入口：${JSON.stringify(refBtn)}`);
    assert(refBtn.disabled === true, '无人物/无章节的空作品里参考章节入口应为禁用态（sceneDisabled）');
    await sleep(240);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-art-drawer.png')); screenshots.push('docs/screenshots/desktop-exe-art-drawer.png');
    await page.evaluate(`(() => { document.querySelector('#artDrawerPanel .app-drawer-close')?.click(); return true; })()`);
    await page.waitForExpression(`!document.querySelector('#artDrawerPanel')`, { timeoutMs: 4000, label: '画图工坊抽屉收起' });
    const navCount = await page.evaluate(`document.querySelectorAll('.sidebar .nav .nav-item').length`);
    assert(navCount === 6, '侧栏应有 6 个主导航（含画图工坊）');
    await page.evaluate(`(() => { const m = document.getElementById('main'); if (m) m.scrollTop = 0; window.scrollTo(0, 0); return true; })()`);
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `画图工坊出现 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    await sleep(280);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-art.png')); screenshots.push('docs/screenshots/desktop-exe-art.png');
    return { summary: '桌面窗口 #/art 画图工坊：中间为开始画图主按钮+图片库、生成设置右侧浮层抽屉（默认收起；含「选择参考章节（可多选）」入口，空作品无人物/无章节时禁用）；15 个画风预设加载、人物空态与提取引导、自由创作可输入；无画图模型时明确引导去设置且按钮禁用；JS/CSP 错误 0' };
  });

  await step('桌面原生保存（v0.4.2）：导出我的口味卡片 Markdown 真实落盘；只读目标写入失败自动改存 <dataDir>/exports 并弹改存提示（完整路径/复制路径/知道了）', async () => {
    const saveOut = path.join(exeDir, 'save-out');
    const qRes = await fetch(`http://127.0.0.1:${backendPort}/api/v1/taste/questionnaire`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: { q1_genre: ['xifang_fantasy'], q5_pov: 'first' } }) });
    assert(qRes.status === 200 || qRes.status === 201, `创建临时口味画像失败：HTTP ${qRes.status} ${(await qRes.text()).slice(0, 160)}`);
    await page.evaluate(`location.hash = '/taste'`);
    await page.waitForExpression(`location.hash === '#/taste' && document.querySelector('[data-taste-action="export-md"]:not([disabled])') && document.querySelector('[data-taste-action="export-html"]:not([disabled])')`, { timeoutMs: 12000, label: '我的口味导出按钮' });
    // 1) 正常保存：DEEPFIN_SAVE_DIR 直接落盘 + toast「已保存：<文件名>」
    await page.evaluate(`(() => { document.querySelector('[data-taste-action="export-md"]')?.click(); return true; })()`);
    await page.waitForExpression(`[...document.querySelectorAll('#toastRoot .toast')].some((t) => (t.innerText || '').includes('已保存：我的口味卡片.md'))`, { timeoutMs: 8000, label: '保存成功 toast' });
    const mdPath = path.join(saveOut, '我的口味卡片.md');
    const mdText = await fsp.readFile(mdPath, 'utf8');
    assert(mdText.startsWith('# 我的口味卡片') && Buffer.byteLength(mdText) > 100, `Markdown 导出内容异常：${mdText.slice(0, 60)}`);
    // 2) 只读目标（模拟所选位置不可写，EPERM）→ 自动改存 <dataDir>/exports + 应用内提示
    const htmlName = '我的口味卡片.html';
    const htmlTarget = path.join(saveOut, htmlName);
    await fsp.writeFile(htmlTarget, 'readonly-placeholder');
    await fsp.chmod(htmlTarget, 0o444);
    await page.waitForExpression(`!document.querySelector('#toastRoot .toast')`, { timeoutMs: 7000 }).catch(() => {});
    await page.evaluate(`(() => { document.querySelector('[data-taste-action="export-html"]')?.click(); return true; })()`);
    await page.waitForExpression(`document.querySelector('.modal-save-fallback .save-fallback-path')`, { timeoutMs: 10000, label: '改存提示弹窗' });
    const fb = await page.evaluate(`(() => { const m = document.querySelector('.modal-save-fallback'); const p = m?.querySelector('.save-fallback-path'); return { text: m?.innerText || '', path: p?.innerText || '', buttons: [...m.querySelectorAll('button')].map((b) => (b.innerText || '').trim()), pathFont: p ? parseFloat(getComputedStyle(p).fontSize) : 0 }; })()`);
    const fbPath = path.join(dataDir, 'exports', htmlName);
    assert(fb.path === fbPath, `改存路径不符：${fb.path} != ${fbPath}`);
    assert(fb.text.includes('所选位置没有写入权限') && fb.buttons.includes('复制路径') && fb.buttons.includes('知道了'), `改存提示内容不完整：${fb.text.slice(0, 180)}`);
    const htmlText = await fsp.readFile(fbPath, 'utf8');
    assert(/<html/i.test(htmlText) && htmlText.length > 500 && htmlText.includes('我的口味卡片'), `HTML 卡片改存内容异常（${htmlText.length} 字符）`);
    await sleep(260);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-save-fallback.png')); screenshots.push('docs/screenshots/desktop-exe-save-fallback.png');
    await page.evaluate(`(() => { document.querySelector('.modal-save-fallback [data-save-action="copy-path"]')?.click(); return true; })()`);
    await page.waitForExpression(`[...document.querySelectorAll('#toastRoot .toast')].some((t) => (t.innerText || '').includes('复制'))`, { timeoutMs: 4000, label: '复制路径提示' }).catch(() => {});
    await page.evaluate(`(() => { document.querySelector('.modal-save-fallback .modal-foot [data-modal-close]')?.click(); return true; })()`);
    await page.waitForExpression(`!document.querySelector('.modal-save-fallback')`, { timeoutMs: 4000, label: '改存提示关闭' });
    await fsp.chmod(htmlTarget, 0o666).catch(() => {});
    assert(page.jsErrors.length === 0 && page.cspViolations.length === 0, `原生保存步骤 JS/CSP 报错：${page.jsErrors.concat(page.cspViolations).join(' | ')}`);
    return { summary: `Markdown 落盘 ${mdPath}（${Buffer.byteLength(mdText)} 字节，开头「# 我的口味卡片」），toast「已保存：我的口味卡片.md」；只读目标 EPERM → 自动改存 ${fb.path}（HTML ${htmlText.length} 字符），弹窗展示完整路径 + 复制路径/知道了（路径字体 ${fb.pathFont}px）；JS/CSP 错误 0` };
  });

  await step('关闭提示框（v0.5.0）：标题栏 × → 应用内弹窗 → 等 >2s 仍单框不双弹（ack 取消原生回退）→ 取消留下 → 最小化到任务栏（进程/后端仍在）→ 再关闭选「关闭应用」→ 退出码 0、端口释放', async () => {
    const healthOk = async () => (await httpStatus(`http://127.0.0.1:${backendPort}/api/v1/health`)) === 200;
    const startupLogPath = path.join(userDataDir, 'desktop-startup.log');
    const readLog = async () => { try { return await fsp.readFile(startupLogPath, 'utf8'); } catch { return ''; } };
    const openCloseDialog = async () => {
      await page.evaluate(`(() => { document.querySelector('#titlebar [data-win="close"]')?.click(); return true; })()`);
      await page.waitForExpression(`document.querySelector('#closeDialogRoot .cd-box') && document.querySelectorAll('#closeDialogRoot [data-close-choice]').length >= 3`, { timeoutMs: 5000, label: '关闭提示框' });
      await sleep(180);
    };
    const dialogGone = async () => page.waitForExpression(`!document.querySelector('#closeDialogRoot .cd-box')`, { timeoutMs: 5000, label: '关闭提示框消失' });
    // 1) 第一次：取消 → 留在应用
    await openCloseDialog();
    const dlg = await page.evaluate(`(() => { const box = document.querySelector('#closeDialogRoot .cd-box'); return { text: box?.innerText || '', buttons: [...document.querySelectorAll('#closeDialogRoot [data-close-choice]')].map((b) => ({ id: b.dataset.closeChoice, label: (b.innerText || '').trim(), disabled: b.disabled, focused: b === document.activeElement })), modal: box?.getAttribute('role'), ariaModal: box?.getAttribute('aria-modal') }; })()`);
    for (const s of ['关闭知鱼 DeepFin？', '最小化到任务栏', '关闭应用', '取消', '当前没有正在进行的后台任务']) assert(dlg.text.includes(s), `关闭提示框缺少「${s}」：${dlg.text.slice(0, 200)}`);
    assert(dlg.buttons.length === 3 && dlg.buttons.map((b) => b.id).join(',') === 'minimize,close,cancel', `关闭提示框按钮异常：${JSON.stringify(dlg.buttons)}`);
    assert(dlg.buttons.find((b) => b.id === 'minimize')?.focused === true, '关闭提示框默认应聚焦「最小化到任务栏」');
    assert(dlg.modal === 'alertdialog' && dlg.ariaModal === 'true', '关闭提示框应带 alertdialog/aria-modal');
    await sleep(150);
    await page.screenshot(path.join(SHOT_DIR, 'desktop-exe-close-dialog.png')); screenshots.push('docs/screenshots/desktop-exe-close-dialog.png');
    // v0.5.0：应用内弹窗显示后立即 ack；等待超过原 1.5s 回退阈值 2.2s，确认仍只有应用内一个提示框且未触发原生回退
    await sleep(2200);
    assert(await page.evaluate(`document.querySelectorAll('#closeDialogRoot .cd-box').length === 1 && document.querySelector('#closeDialogRoot .cd-box')?.offsetParent !== null`), '等待 >2s 后应用内关闭提示框应仍在且只有一个');
    assert(await page.evaluate(`document.querySelectorAll('#closeDialogRoot [data-close-choice]').length === 3 && !document.querySelector('#closeDialogRoot [data-close-choice="cancel"]')?.disabled`), '等待 >2s 后关闭提示框按钮应仍可用（无双弹/卡死）');
    const newLog = await readLog();
    assert(newLog.includes('renderer ack received; fallback timer canceled'), `主进程日志应确认 ack 已取消 1.5s 回退定时器；实际：${newLog.slice(-300)}`);
    assert(!newLog.includes('native fallback') && !newLog.includes('renderer ack timeout'), `不应触发原生回退（否则会出现双弹）：${newLog.slice(-300)}`);
    await page.evaluate(`(() => { document.querySelector('#closeDialogRoot [data-close-choice="cancel"]')?.click(); return true; })()`);
    await dialogGone();
    await sleep(350);
    assert(await page.evaluate('2 + 2') === 4 && !exitInfo && await healthOk(), '点「取消」后应用应留在运行中且后端可访问');
    // 2) 第二次：最小化到任务栏 → 弹窗消失，进程/后端继续运行
    await openCloseDialog();
    await page.evaluate(`(() => { document.querySelector('#closeDialogRoot [data-close-choice="minimize"]')?.click(); return true; })()`);
    await dialogGone();
    await sleep(700);
    assert(!exitInfo && await healthOk(), '选择「最小化到任务栏」后应用/后端应继续运行');
    let minBounds = null;
    try {
      const w = await page.send('Browser.getWindowForTarget');
      if (w?.windowId) { const b = await page.send('Browser.getWindowBounds', { windowId: w.windowId }); minBounds = b?.bounds || null; }
    } catch { /* 不支持时以下面的进程/后端存活为证据 */ }
    const stillAlive = await page.evaluate('document.readyState');
    assert(Boolean(stillAlive), '最小化后页面应仍可访问');
    // 3) 第三次：关闭应用（当前无进行中任务，主进程直接放行）→ 正常退出、端口释放
    await openCloseDialog();
    await page.evaluate(`(() => { document.querySelector('#closeDialogRoot [data-close-choice="close"]')?.click(); return true; })()`);
    await waitFor(() => Boolean(exitInfo), { timeoutMs: 12000, label: '桌面进程退出' }).catch(async () => {
      // 仅在测试自己启动的子进程仍未退出时兜底结束（不触碰任何用户进程）
      if (page) { try { await page.send('Browser.close'); } catch { /* ignore */ } }
      await sleep(1500);
      if (!exitInfo) killTree(child.pid);
      await sleep(500);
    });
    assert(exitInfo, '选择「关闭应用」后进程应退出');
    assert(exitInfo.code === 0, `退出码应为 0（实际 ${JSON.stringify(exitInfo)}）`);
    const released = await waitFor(async () => !(await healthOk()), { timeoutMs: 8000, label: '端口释放' }).then(() => true).catch(() => false);
    assert(released, `后端端口 ${backendPort} 在退出后仍可访问`);
    return { summary: `关闭提示框文案/3 按钮/默认聚焦最小化；显示后立即 ack（等 2.2s 仍只有应用内一个框、日志无 native fallback）；取消后仍运行；最小化后后端仍健康（windowState=${minBounds?.windowState || '未知'}）；选「关闭应用」→ exit=${JSON.stringify(exitInfo)}；端口 ${backendPort} 已释放` };
  });
} catch (err) {
  fatal = err;
  log(`\n桌面自测中止：${String(err?.message || err).slice(0, 600)}`);
  try { if (page) await page.screenshot(path.join(SHOT_DIR, '_desktop-fail.png')); } catch { /* ignore */ }
} finally {
  // 保险：清理可能残留的进程
  try { if (child && child.exitCode === null) killTree(child.pid); } catch { /* ignore */ }
  if (child) { try { child.kill(); } catch { /* ignore */ } }
  // 清理本次测试创建的测试数据目录（仅限运行前不存在、名称/位置明确匹配的目录）
  try {
    for (const target of cleanupTargets) {
      if (!fs.existsSync(target)) continue;
      const abs = path.resolve(target);
      const base = path.basename(abs);
      const allowed = ((base === 'data' || base === '.deepfin-runtime' || base === 'save-out') && exeDir && path.dirname(abs) === path.resolve(exeDir))
        || (base === 'DeepFin' && /[\\/]AppData[\\/]Roaming[\\/]DeepFin$/i.test(abs));
      if (allowed) await fsp.rm(abs, { recursive: true, force: true }).catch(() => {});
    }
  } catch { /* ignore */ }
  const summary = {
    ranAt: startedAt.toISOString(), durationMs: Date.now() - startedAt.getTime(), ok: !fatal, fatal: fatal ? String(fatal.message || fatal).slice(0, 800) : null,
    exePath, exeSizeMB: exePath ? Number(((await fsp.stat(exePath).catch(() => ({ size: 0 }))).size / 1024 / 1024).toFixed(1)) : null,
    backendPort, dataDir, steps, screenshots,
    pageErrors: page ? { jsErrors: page.jsErrors, consoleErrors: page.consoleErrors, cspViolations: page.cspViolations } : null,
    note: '桌面版启动自测：真实 .exe + 独立桌面窗口 + 本机 mock 关闭更新检查；仅含脱敏摘要。',
  };
  await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
  await fsp.writeFile(RESULT_FILE, JSON.stringify(summary, null, 2) + '\n');
  log(`\n结果：${summary.ok ? '通过' : '未通过'}（${steps.filter((s) => s.ok).length} 步通过，${steps.filter((s) => !s.ok).length} 失败；耗时 ${(summary.durationMs / 1000).toFixed(1)}s）`);
  log('结果文件：tests/smoke/last-desktop-result.json');
  process.exit(summary.ok ? 0 : 1);
}
