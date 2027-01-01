/**
 * 知鱼 DeepFin · 前端入口与外壳（正式单页应用，原生 ES 模块，无构建步骤）
 * - 初始化主题（?theme= / localStorage；默认亮色）；hash 路由；左侧边栏（导航、板块列表、主题切换、本地声明）；
 * - 页面渲染（#/library、#/book/<id>、#/taste、#/works、#/work/<id>、#/settings、#/plugins），切换时清理页面监听/SSE；
 * - 全局错误边界、事件总线（books/works/plugins changed）、API Token 401 鉴权弹窗（保存后重试当前页面）；
 * - 不写任何 mock 数据：所有列表/详情都来自 /api/v1。
 */
import { initTheme, applyTheme, currentTheme, currentThemePreference, toggleTheme, hydrateThemeFromServer } from './theme.js';
import * as api from './api.js';
import * as store from './store.js';
import { startRouter, navigate, setPendingScroll, takePendingScroll, parseHash } from './router.js';
import { icon, esc, openModal, closeModal, toast, errorText, emit, fmtNum } from './ui.js';
import { openImportModal } from './importModal.js';
import { openWorkModal } from './workModal.js';
import { deleteBookFlow, deleteProjectFlow } from './deleteFlow.js';
import { initCloseDialog } from './closeDialog.js';
import { renderLibrary } from './pages/library.js';
import { renderBook } from './pages/book.js';
import { renderTaste } from './pages/taste.js';
import { renderWorks } from './pages/works.js';
import { renderWork } from './pages/work.js';
import { renderArt } from './pages/art.js';
import { renderSettings } from './pages/settings.js';
import { renderPlugins } from './pages/plugins.js';

const PAGES = { library: renderLibrary, book: renderBook, taste: renderTaste, works: renderWorks, work: renderWork, art: renderArt, settings: renderSettings, plugins: renderPlugins };
const NAV = [
  ['library', '参考书库', 'book-open', '#/library'],
  ['works', '我的作品', 'pen', '#/works'],
  ['art', '画图工坊', 'image', '#/art'],
  ['taste', '我的口味', 'sparkles', '#/taste'],
  ['settings', '设置', 'sliders', '#/settings'],
  ['plugins', '插件市场', 'globe', '#/plugins'],
];

const view = document.getElementById('view');
const sidebarEl = document.getElementById('sidebar');
let cleanups = [];
let routeToken = 0;
let currentRoute = parseHash();
let authModalOpen = false;

// 主题尽量早应用（模块在 DOM 解析后执行；减少闪烁）；随后由服务端 settings.theme 校准
initTheme();

// ---------------------------------------------------------------------------
// 桌面壳：无边框圆角窗口的自绘标题栏（仅 Electron 环境；浏览器中保持隐藏）
// ---------------------------------------------------------------------------
function initDesktopShell() {
  const desk = window.deepfinDesktop;
  if (!desk || !desk.isDesktop) return;
  document.body.classList.add('desktop-shell');
  try { initCloseDialog(); } catch { /* ignore */ }
  const bar = document.getElementById('titlebar');
  if (!bar) return;
  const icMin = '<svg class="tb-ic" viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" stroke="currentColor" stroke-width="1.1" stroke-linecap="round" fill="none"/></svg>';
  const icMax = '<svg class="tb-ic" viewBox="0 0 12 12" aria-hidden="true"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
  const icRestore = '<svg class="tb-ic" viewBox="0 0 12 12" aria-hidden="true"><rect x="1.8" y="3.4" width="6.8" height="6.8" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/><path d="M4 3.2V2.4c0-.6.4-1 1-1h4.2c.6 0 1 .4 1 1V7c0 .6-.4 1-1 1h-.8" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';
  const icClose = '<svg class="tb-ic" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.4 2.4l7.2 7.2M9.6 2.4L2.4 9.6" stroke="currentColor" stroke-width="1.15" stroke-linecap="round" fill="none"/></svg>';
  bar.innerHTML = `<div class="tb-brand">${icon('fish')}<span class="tb-title">知鱼 DeepFin</span></div>
    <div class="titlebar-actions" role="group" aria-label="窗口控制">
      <button type="button" class="tb-btn" data-win="minimize" aria-label="最小化" title="最小化">${icMin}</button>
      <button type="button" class="tb-btn" data-win="maximize" aria-label="最大化" title="最大化">${icMax}</button>
      <button type="button" class="tb-btn tb-close" data-win="close" aria-label="关闭" title="关闭">${icClose}</button>
    </div>`;
  const maxBtn = bar.querySelector('[data-win="maximize"]');
  const setMaxState = (maximized) => {
    const on = Boolean(maximized);
    document.body.classList.toggle('is-maximized', on);
    if (maxBtn) {
      maxBtn.innerHTML = on ? icRestore : icMax;
      const label = on ? '还原' : '最大化';
      maxBtn.setAttribute('aria-label', label);
      maxBtn.setAttribute('title', label);
    }
  };
  bar.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-win]');
    if (!btn) return;
    const act = btn.dataset.win;
    if (act === 'minimize') desk.minimize?.();
    else if (act === 'maximize') desk.toggleMaximize?.();
    else if (act === 'close') desk.close?.();
  });
  bar.addEventListener('dblclick', (ev) => {
    if (!ev.target.closest('.titlebar-actions')) desk.toggleMaximize?.();
  });
  try { desk.onWindowState?.((state) => setMaxState(state && state.maximized)); } catch { /* ignore */ }
  try { desk.onThemeState?.((state) => { if (state && state.theme) { /* 主进程已同步；首帧视觉由渲染层负责 */ } }); } catch { /* ignore */ }
}

function sectionOf(route) {
  if (route.name === 'book') return 'library';
  if (route.name === 'work') return 'works';
  return route.name;
}

function sidebarFootHtml() {
  const cur = currentTheme();
  return `<div class="sidebar-foot">
    <div class="theme-switch" role="group" aria-label="主题切换">
      <button type="button" class="theme-opt ${cur === 'light' ? 'active' : ''}" data-side-action="theme" data-value="light" aria-pressed="${cur === 'light'}" title="亮色主题 · 清透冷白">${icon('sun')} 亮色</button>
      <button type="button" class="theme-opt ${cur === 'dark' ? 'active' : ''}" data-side-action="theme" data-value="dark" aria-pressed="${cur === 'dark'}" title="暗色主题 · 现代深色">${icon('moon')} 暗色</button>
    </div>
    <div class="local-badge"><span class="live-dot"></span><span>本地运行 · 数据仅存本机</span></div>
  </div>`;
}

function syncThemeButtons() {
  const cur = currentTheme();
  for (const btn of document.querySelectorAll('#sidebar [data-side-action="theme"]')) {
    const on = btn.dataset.value === cur;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
  }
}

/** 渲染左侧边栏（导航 + 当前板块的列表 + 底部主题/本地声明）。 */
async function renderSidebar() {
  if (!sidebarEl) return;
  const r = currentRoute;
  const section = sectionOf(r);
  const activeBookId = r.name === 'book' ? r.id : null;
  const activeWorkId = r.name === 'work' ? r.id : null;
  let side = '';
  try {
    if (section === 'library') {
      const books = await store.loadBooks(false);
      const doneN = books.filter((b) => b.status === 'analyzed').length;
      side = `<div class="side-title"><span>我的参考书</span><span class="count">${books.length} 本 · ${doneN} 已分析</span></div>
        <div class="side-list">${books.map((b) => `<div class="side-row"><a class="side-item ${b.id === activeBookId ? 'active' : ''}" href="#/book/${encodeURIComponent(b.id)}" title="${esc(b.title)}">${coverMini(b)}<span class="si-name">${esc(b.title)}</span><span class="side-dot ${b.status === 'analyzed' ? 'on' : ''}"></span></a><button type="button" class="icon-btn sm side-del" data-side-action="delete-book" data-id="${esc(b.id)}" data-delete-book="${esc(b.id)}" title="删除《${esc(b.title)}》" aria-label="删除《${esc(b.title)}》">${icon('trash')}</button></div>`).join('') || '<div class="note-empty side-empty">还没有参考书。</div>'}</div>
        <button type="button" class="side-add" data-side-action="open-import">${icon('plus')} 导入书籍</button>`;
    } else if (section === 'works') {
      const works = await store.loadWorks(false);
      side = `<div class="side-title"><span>作品目录</span><span class="count">${works.length} 部</span></div>
        <div class="side-list">${works.map((w) => `<div class="side-row"><a class="side-item ${w.id === activeWorkId ? 'active' : ''}" href="#/work/${encodeURIComponent(w.id)}" title="${esc(w.title)}">${icon('pen')}<span class="si-name">${esc(w.title)}</span></a><button type="button" class="icon-btn sm side-del" data-side-action="delete-project" data-id="${esc(w.id)}" data-delete-project="${esc(w.id)}" title="删除作品《${esc(w.title)}》" aria-label="删除作品《${esc(w.title)}》">${icon('trash')}</button></div>`).join('') || '<div class="note-empty side-empty">还没有作品。</div>'}</div>
        <button type="button" class="side-add" data-side-action="open-work">${icon('plus')} 新建作品</button>`;
    } else if (section === 'art') {
      const works = await store.loadWorks(false);
      let selectedArt = null; try { selectedArt = localStorage.getItem('deepfin.art.project'); } catch { /* ignore */ }
      side = `<div class="side-title"><span>作品画室</span><span class="count">${works.length} 部</span></div>
        <div class="side-list">${works.map((w) => `<a class="side-item ${w.id === selectedArt ? 'active' : ''}" href="#/art" data-art-work="${esc(w.id)}" title="${esc(w.title)}">${icon('image')}<span class="si-name">${esc(w.title)}</span></a>`).join('') || '<div class="note-empty side-empty">还没有作品。</div>'}</div>
        <a class="side-add" href="#/works">${icon('plus')} 新建作品</a>`;
    } else if (section === 'taste') {
      const books = (await store.loadBooks(false)).filter((b) => b.status === 'analyzed' && !b.sample);
      side = `<div class="side-title"><span>画像来源</span><span class="count">${books.length} 本已分析</span></div>
        <div class="side-list">${books.map((b) => `<a class="side-item" href="#/book/${encodeURIComponent(b.id)}" title="${esc(b.title)}">${coverMini(b)}<span class="si-name">${esc(b.title)}</span><span class="side-dot on"></span></a>`).join('') || '<div class="note-empty side-empty">还没有已分析的真实参考书。</div>'}</div>
        <a class="side-add" href="#/library">${icon('book-open')} 管理参考书</a>`;
    } else if (section === 'plugins') {
      const plugins = await store.loadPlugins(false).catch(() => []);
      side = `<div class="side-title"><span>已安装插件</span><span class="count">${plugins.length} 个</span></div>
        <div class="side-list">${plugins.map((p) => `<div class="side-item side-static" title="${esc(p.name)}"><span class="side-pdot ${p.status === 'loaded' ? 'on' : (p.status === 'error' ? 'err' : '')}"></span><span class="si-name">${esc(p.name || p.id)}</span></div>`).join('') || '<div class="note-empty side-empty">还没有安装插件。</div>'}</div>
        <button type="button" class="side-add" data-side-action="scroll-market">${icon('globe')} 查看插件市场</button>`;
    } else {
      side = `<div class="side-title"><span>设置分区</span><span class="count">本机</span></div>
        <div class="side-list">
          <button type="button" class="side-item side-static" data-side-action="scroll-to" data-target="sec-api">${icon('sliders')}<span class="si-name">模型与思考</span></button>
          <button type="button" class="side-item side-static" data-side-action="scroll-to" data-target="sec-people">${icon('users')}<span class="si-name">人设与口吻</span></button>
          <button type="button" class="side-item side-static" data-side-action="scroll-to" data-target="sec-look">${icon('sun')}<span class="si-name">外观与更新</span></button>
          <button type="button" class="side-item side-static" data-side-action="scroll-to" data-target="sec-connect">${icon('link')}<span class="si-name">应用间通信</span></button>
          <button type="button" class="side-item side-static" data-side-action="scroll-to" data-target="sec-about">${icon('info')}<span class="si-name">关于</span></button>
        </div>`;
    }
  } catch (err) {
    side = `<div class="side-title"><span>本机数据</span></div><div class="note-empty side-empty">${esc(errorText(err))}</div>`;
  }
  if (currentRoute !== r && JSON.stringify(currentRoute) !== JSON.stringify(r)) { /* 路由已变化，忽略过期结果 */ }
  sidebarEl.innerHTML = `
    <a class="brand" href="#/library" aria-label="知鱼 DeepFin 首页">
      <span class="brand-mark">${icon('fish')}</span>
      <span class="brand-text"><span class="brand-name">知鱼</span><span class="brand-sub">DeepFin</span></span>
    </a>
    <nav class="nav" aria-label="主导航">
      ${NAV.map(([key, label, ic, href]) => `<a class="nav-item ${section === key ? 'active' : ''}" href="${href}" ${section === key ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}
    </nav>
    <div class="side-section">${side}</div>
    ${sidebarFootHtml()}`;
}

function coverMini(b) {
  let h = 0; const s = String(b.id || b.title || '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `<span class="mini-cover cv-${(h % 7) + 1}"></span>`;
}

function errorView(title, message) {
  return `<div class="page"><div class="card"><div class="empty"><div class="empty-ic">${icon('info')}</div><h3>${esc(title)}</h3><p>${esc(message)}</p><div class="row wrap justify-center"><button type="button" class="btn primary" data-shell-action="retry">${icon('refresh')} 重试</button><a class="btn ghost" href="#/library">回到参考书库</a></div></div></div></div>`;
}

async function renderCurrent({ scrollTop = true, keepModal = false } = {}) {
  const myToken = ++routeToken;
  for (const fn of cleanups.splice(0)) { try { fn(); } catch (err) { console.warn('cleanup failed', err); } }
  // 路由切换 / 手动刷新时关闭遗留弹窗；数据刷新（如导入成功后刷新书库）保留当前弹窗（如导入结果面板）
  if (!keepModal) { try { closeModal(undefined, { silent: true }); } catch { /* ignore */ } }
  currentRoute = parseHash();
  const route = currentRoute;
  const r = route;
  const ctx = {
    route,
    isActive: () => myToken === routeToken,
    onCleanup(fn) { if (typeof fn === 'function') cleanups.push(fn); },
    takePendingScroll: () => takePendingScroll(),
  };
  const main = document.getElementById('main');
  if (scrollTop && main) main.scrollTop = 0;
  if (document.body.dataset.route !== route.name) document.body.dataset.route = route.name;
  view.innerHTML = `<div class="page"><div class="loading-block"><span class="spinner"></span> 正在加载…</div></div>`;
  const sidebarPromise = renderSidebar().catch((err) => console.warn('sidebar failed', err));
  const pageFn = PAGES[route.name] || renderLibrary;
  try {
    await Promise.all([sidebarPromise, pageFn(view, ctx)]);
  } catch (err) {
    if (!ctx.isActive()) return;
    console.error('page render failed', err);
    if (err?.code === 'UNAUTHORIZED') {
      // 401 时由鉴权弹窗接管；这里给出占位提示
      view.innerHTML = errorView('需要 API Token', 'API Token 已启用，请在弹出的窗口中输入令牌后继续。');
    } else {
      view.innerHTML = errorView('页面加载失败', errorText(err));
    }
  }
  // 页面渲染期间路由可能变化：若已过期则由新的 renderCurrent 负责
}

// ---------------------------------------------------------------------------
// 鉴权弹窗（API Token 启用后 401 → 输入令牌 → 保存并重试当前页面）
// ---------------------------------------------------------------------------
function showAuthModal() {
  if (authModalOpen || document.querySelector('[data-auth-modal]')) return;
  authModalOpen = true;
  let busy = false;
  let err = '';
  openModal({
    className: 'modal-sm modal-auth', ariaLabel: '需要 API Token', dismissible: false,
    html: `<div class="modal-head" data-auth-modal><div><h2 class="modal-title">需要 API Token</h2><p class="modal-sub">这台知鱼已启用 API Token 保护本机接口。请输入令牌后继续；令牌只保存在本浏览器，不会写入日志或发往外部。</p></div></div>
      <div class="modal-body">
        <div class="import-error${err ? '' : ' u-hidden'}" id="authError" role="alert">${icon('info')}<div>${esc(err)}</div></div>
        <div class="field"><label class="f-label" for="authTokenInput">API Token <span class="opt">至少 8 位</span></label><input id="authTokenInput" class="input" type="password" autocomplete="off" spellcheck="false" placeholder="粘贴或输入 API Token"><div class="field-note">令牌可在「设置 → 应用间通信」中查看/重置；若已遗失，请在本机 <code>data/settings.json</code> 中清除 apiToken 配置（或重置设置文件）后重启。已在其它浏览器保存过令牌的，可直接粘贴到这里。</div></div>
      </div>
      <div class="modal-foot"><a class="btn ghost" href="#/settings" data-auth-close>先看看设置说明</a><button type="button" class="btn primary" data-auth-submit>${icon('check')} 验证并继续</button></div>`,
    onMount(el) {
      const input = el.querySelector('#authTokenInput'); const btn = el.querySelector('[data-auth-submit]'); const errEl = el.querySelector('#authError');
      const submit = async () => {
        if (busy) return;
        const val = String(input.value || '').trim();
        if (val.length < 8) { err = '请输入至少 8 位的 API Token。'; errEl.classList.remove('u-hidden'); errEl.innerHTML = `${icon('info')}<div>${esc(err)}</div>`; input.focus(); return; }
        busy = true; btn.disabled = true; btn.innerHTML = '<span class="spinner sm"></span> 正在验证…';
        try {
          await api.verifyToken(val);
          api.setToken(val);
          authModalOpen = false;
          closeModal(undefined, { silent: true });
          toast('API Token 已保存到本浏览器，正在重新加载当前页面', 'success');
          await renderCurrent({ scrollTop: false });
        } catch (e) {
          busy = false; btn.disabled = false; btn.innerHTML = `${icon('check')} 验证并继续`;
          err = errorText(e);
          errEl.classList.remove('u-hidden'); errEl.innerHTML = `${icon('info')}<div>${esc(err)}</div>`;
          input.select();
        }
      };
      btn.addEventListener('click', submit);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
      el.querySelector('[data-auth-close]')?.addEventListener('click', () => { authModalOpen = false; closeModal(undefined, { silent: true }); navigate('/settings'); });
    },
    onClose() { authModalOpen = false; },
  });
}

// ---------------------------------------------------------------------------
// v0.3.1：侧栏「我的参考书 / 作品目录」小删除按钮（确认+删除走统一流程；删除当前打开的书/作品后回列表）
// ---------------------------------------------------------------------------
async function sideDelete(kind, id) {
  if (!id) return;
  try {
    if (kind === 'book') {
      const book = (await store.loadBooks(false)).find((b) => b.id === id);
      if (!book) { toast('这本书已不存在，已刷新列表。', 'warn'); emit('books:changed'); return; }
      const res = await deleteBookFlow(book);
      if (res?.deleted && currentRoute.name === 'book' && currentRoute.id === id) navigate('/library');
    } else {
      const work = (await store.loadWorks(false)).find((w) => w.id === id);
      if (!work) { toast('这部作品已不存在，已刷新列表。', 'warn'); emit('works:changed'); return; }
      const res = await deleteProjectFlow(work);
      if (res?.deleted && currentRoute.name === 'work' && currentRoute.id === id) navigate('/works');
    }
  } catch (err) {
    toast(errorText(err), 'error');
  }
}

// ---------------------------------------------------------------------------
// 全局事件
// ---------------------------------------------------------------------------
document.addEventListener('click', (ev) => {
  const artWork = ev.target.closest('[data-art-work]');
  if (artWork) { try { localStorage.setItem('deepfin.art.project', artWork.dataset.artWork); } catch { /* ignore */ } }
  const sideBtn = ev.target.closest('[data-side-action]');
  if (sideBtn) {
    const action = sideBtn.dataset.sideAction;
    if (action === 'theme') {
      // 跟随系统时，侧栏快捷切换按当前实际外观切到另一个（变为显式亮/暗）；否则按所点按钮设置
      if (currentThemePreference() === 'system') toggleTheme();
      else applyTheme(sideBtn.dataset.value, { persist: true, syncServer: true });
      syncThemeButtons();
      return;
    }
    if (action === 'open-import') { openImportModal(); return; }
    if (action === 'open-work') { openWorkModal(); return; }
    if (action === 'delete-book') { void sideDelete('book', sideBtn.dataset.id); return; }
    if (action === 'delete-project') { void sideDelete('project', sideBtn.dataset.id); return; }
    if (action === 'scroll-to') {
      const target = sideBtn.dataset.target;
      if (currentRoute.name === 'settings') { document.getElementById(target)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      else { setPendingScroll(target); navigate('/settings'); }
      return;
    }
    if (action === 'scroll-market') {
      if (currentRoute.name === 'plugins') { document.getElementById('marketSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      else { navigate('/plugins'); setTimeout(() => { document.getElementById('marketSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 350); }
      return;
    }
    return;
  }
  const shellBtn = ev.target.closest('[data-shell-action]');
  if (shellBtn && shellBtn.dataset.shellAction === 'retry') renderCurrent();
});

window.addEventListener('deepfin:auth-required', () => { showAuthModal(); });
document.addEventListener('deepfin:theme', () => { syncThemeButtons(); });

// 事件总线：页面/弹窗完成写操作后通过 ui.emit 在 document 上派发 CustomEvent，通知外壳刷新侧栏与相关页面
(function bindBus() {
  document.addEventListener('books:changed', () => {
    store.invalidate('books', 'globalTaste');
    if (currentRoute.name === 'library') renderCurrent({ scrollTop: false, keepModal: true });
    else renderSidebar().catch(() => {});
  });
  document.addEventListener('works:changed', () => {
    store.invalidate('works');
    renderSidebar().catch(() => {});
    if (currentRoute.name === 'works') renderCurrent({ scrollTop: false, keepModal: true });
  });
  document.addEventListener('plugins:changed', () => {
    store.invalidate('plugins');
    renderSidebar().catch(() => {});
  });
  document.addEventListener('shell:refresh', () => { renderSidebar().catch(() => {}); });
})();

// 启动：先装桌面标题栏、从服务端校准主题，再进入路由（避免首屏主题与设置不一致）
initDesktopShell();
(async () => {
  try { await hydrateThemeFromServer(); } catch { /* ignore */ }
  syncThemeButtons();
  if (!window.location.hash) {
    try { window.history.replaceState(null, '', '#/library'); } catch { window.location.hash = '#/library'; }
  }
  startRouter((route) => { renderCurrent({ scrollTop: true }); });
  renderCurrent({ scrollTop: true });
})();
