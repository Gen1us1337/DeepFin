/* ============================================================
   DeepFin 交互原型 · 渲染层
   ============================================================ */

/* ---------------- 主题 / 路由 ---------------- */
function applyTheme(t, persist) {
  if (t !== 'light' && t !== 'dark') t = 'light';
  state.theme = t;
  document.documentElement.dataset.theme = t;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t === 'dark' ? '#0F1113' : '#F6F8FB');
  if (persist) { try { localStorage.setItem('deepfin.theme', t); } catch (e) {} }
  syncThemeUI();
}
function syncThemeUI() {
  $$('.theme-opt').forEach(b => b.classList.toggle('active', b.dataset.theme === state.theme));
  $$('.theme-card').forEach(b => b.classList.toggle('active', b.dataset.theme === state.theme));
}
function setTheme(t) {
  if (t !== 'light' && t !== 'dark') return;
  if (state.theme === t) return;
  applyTheme(t, true);
}

function parseRoute() {
  const raw = (location.hash || '#/library').replace(/^#/, '');
  const parts = raw.split('/').filter(Boolean);
  if (!parts.length) return { path: '/library', params: {} };
  const head = parts[0];
  const num = Number(parts[1]);
  if (head === 'library') return { path: '/library', params: {} };
  if (head === 'taste') return { path: '/taste', params: {} };
  if (head === 'works') return { path: '/works', params: {} };
  if (head === 'settings') return { path: '/settings', params: {} };
  if (head === 'book' && parts[1]) return { path: '/book/' + num, params: { id: num } };
  if (head === 'work' && parts[1]) return { path: '/work/' + num, params: { id: num } };
  return { path: '/library', params: {} };
}
function currentBook() { return state.books.find(b => b.id === Number(state.params.id)); }
function currentWork() { return state.works.find(w => w.id === Number(state.params.id)); }
function bookTitleById(id) { const b = state.books.find(x => x.id === Number(id)); return b ? b.title : ''; }
function navigate(path) {
  const target = '#' + path;
  if (location.hash === target) { onRoute(); } else { location.hash = path; }
}
function onRoute() {
  const r = parseRoute();
  const prev = state.route;
  state.route = r.path;
  state.params = r.params || {};
  if (prev !== r.path) {
    if (state.auto && state.auto.timer) { clearInterval(state.auto.timer); state.auto.timer = null; }
    if (state.analysis && state.route !== '/book/' + state.analysis.bookId) { clearInterval(state.analysis.timer); state.analysis = null; }
    state.modal = null;
    state.ui.drawerChar = null;
    state.ui.genBusy = null;
    renderOverlay();
  }
  const main = document.getElementById('main');
  const isDesk = state.route.indexOf('/work/') === 0;
  if (main) main.classList.toggle('desk-mode', isDesk);
  renderSidebar();
  renderView();
  if (!isDesk && main) main.scrollTop = 0;
  document.title = docTitle() + ' · 知鱼 DeepFin';
}
function docTitle() {
  const r = state.route;
  if (r === '/library') return '参考书库';
  if (r.indexOf('/book/') === 0) { const b = currentBook(); return b ? b.title + ' · 口味报告' : '口味报告'; }
  if (r === '/taste') return '我的口味';
  if (r === '/works') return '我的作品';
  if (r.indexOf('/work/') === 0) { const w = currentWork(); return w ? w.title + ' · 创作台' : '创作台'; }
  if (r === '/settings') return '设置';
  return '参考书库';
}
function renderViewKeepScroll() {
  const main = document.getElementById('main');
  const y = main ? main.scrollTop : 0;
  renderView();
  if (main) main.scrollTop = y;
}

/* ---------------- 侧栏 ---------------- */
function renderSidebar() {
  const el = document.getElementById('sidebar');
  if (!el) return;
  const r = state.route;
  const section = (r === '/library' || r.indexOf('/book/') === 0) ? 'library'
    : r === '/taste' ? 'taste'
    : (r === '/works' || r.indexOf('/work/') === 0) ? 'works' : 'settings';
  const activeBookId = r.indexOf('/book/') === 0 ? Number(state.params.id) : null;
  const activeWorkId = r.indexOf('/work/') === 0 ? Number(state.params.id) : null;
  const navItems = [
    ['library', '参考书库', 'book-open', '#/library'],
    ['works', '我的作品', 'pen', '#/works'],
    ['taste', '我的口味', 'sparkles', '#/taste'],
    ['settings', '设置', 'sliders', '#/settings']
  ];
  let side = '';
  if (section === 'library') {
    const doneN = state.books.filter(b => b.status === 'done').length;
    side = `<div class="side-title"><span>我的参考书</span><span class="count">${state.books.length} 本 · ${doneN} 已分析</span></div>
      <div class="side-list">${state.books.map(b => `<a class="side-item ${b.id === activeBookId ? 'active' : ''}" href="#/book/${b.id}" title="${esc(b.title)}"><span class="mini-cover cv-${b.cover}"></span><span class="si-name">${esc(b.title)}</span><span class="side-dot ${b.status === 'done' ? 'on' : ''}"></span></a>`).join('')}</div>
      <button type="button" class="side-add" data-action="open-import">${icon('plus')} 导入书籍</button>`;
  } else if (section === 'works') {
    side = `<div class="side-title"><span>作品目录</span><span class="count">${state.works.length} 部</span></div>
      <div class="side-list">${state.works.map(w => `<a class="side-item ${w.id === activeWorkId ? 'active' : ''}" href="#/work/${w.id}" title="${esc(w.title)}">${icon('pen')}<span class="si-name">${esc(w.title)}</span></a>`).join('')}</div>
      <button type="button" class="side-add" data-action="open-work-modal">${icon('plus')} 新建作品</button>`;
  } else if (section === 'taste') {
    const doneBooks = state.books.filter(b => b.status === 'done');
    side = `<div class="side-title"><span>画像来源</span><span class="count">${doneBooks.length} 本已分析</span></div>
      <div class="side-list">${doneBooks.map(b => `<a class="side-item" href="#/book/${b.id}" title="${esc(b.title)}"><span class="mini-cover cv-${b.cover}"></span><span class="si-name">${esc(b.title)}</span><span class="side-dot on"></span></a>`).join('') || '<div class="note-empty" style="padding:6px 8px">还没有已分析的参考书。</div>'}</div>
      <a class="side-add" href="#/library">${icon('book-open')} 管理参考书</a>`;
  } else {
    side = `<div class="side-title"><span>设置分区</span><span class="count">本机</span></div>
      <div class="side-list">
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-api">${icon('sliders')}<span class="si-name">模型 API</span></button>
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-people">${icon('users')}<span class="si-name">人设与口吻</span></button>
        <button type="button" class="side-item" data-action="scroll-to" data-target="sec-look">${icon('sun')}<span class="si-name">外观与关于</span></button>
      </div>`;
  }
  el.innerHTML = `
    <a class="brand" href="#/library" aria-label="知鱼 DeepFin 首页">
      <span class="brand-mark">${icon('fish')}</span>
      <span class="brand-text"><span class="brand-name">知鱼</span><span class="brand-sub">DeepFin</span></span>
    </a>
    <nav class="nav" aria-label="主导航">
      ${navItems.map(([key, label, ic, href]) => `<a class="nav-item ${section === key ? 'active' : ''}" href="${href}" ${section === key ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}
    </nav>
    <div class="side-section">${side}</div>
    <div class="sidebar-foot">
      <div class="theme-switch" role="group" aria-label="主题切换">
        <button type="button" class="theme-opt ${state.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" title="亮色主题 · 清透冷白">${icon('sun')} 亮色</button>
        <button type="button" class="theme-opt ${state.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" title="暗色主题 · 现代深色">${icon('moon')} 暗色</button>
      </div>
      <div class="local-badge"><span class="live-dot"></span><span>本地运行 · 数据仅存本机</span></div>
    </div>`;
}

/* ---------------- 公共片段 ---------------- */
function coverHTML(title, author, cover, cls = '') {
  return `<span class="cover ${cls} cv-${cover || 1}"><span class="cover-title">${esc(title)}</span><span class="cover-author">${esc(author)}</span></span>`;
}
function chaptersLabel(b) { return b.chapters ? `${b.chapters} 章` : '章节待解析'; }
function emptyStateHTML(iconName, title, text, actionHTML = '') {
  return `<div class="empty"><div class="empty-ic">${icon(iconName)}</div><h3>${title}</h3><p>${text}</p>${actionHTML}</div>`;
}
function notFoundHTML(what) {
  return `<div class="page"><div class="card" style="margin-top:40px">${emptyStateHTML('info', `没有找到这个${what || '页面'}`, '它可能已经被移除，或者链接写错了。', `<a class="btn primary" href="#/library">${icon('arrow-left')} 回到参考书库</a>`)}</div></div>`;
}

/* ---------------- 参考书库 ---------------- */
function libraryHTML() {
  const books = state.books;
  const doneN = books.filter(b => b.status === 'done').length;
  const pendingN = books.length - doneN;
  const sampled = books.filter(b => b.status === 'done').reduce((s, b) => s + (b.sampled || 0), 0);
  const filter = state.libraryFilter || 'all';
  const list = books.filter(b => filter === 'all' ? true : filter === 'done' ? b.status === 'done' : b.status !== 'done');
  const filters = [['all', '全部', books.length], ['done', '已分析', doneN], ['pending', '待分析', pendingN]];
  let content;
  if (list.length) {
    content = `<div class="book-grid">${list.map(bookCardHTML).join('')}</div>`;
  } else {
    let title = '这个分类下还没有参考书', text = '导入一本喜欢的小说，开始积累你的口味档案。', action = `<button type="button" class="btn primary" data-action="open-import">${icon('plus')} 导入书籍</button>`;
    if (filter === 'pending' && books.length) {
      title = '待分析的参考书已经清空';
      text = '所有参考书都完成了口味分析。可以去「我的口味」看看全局画像，或继续导入新书。';
      action = `<div class="row wrap" style="justify-content:center"><a class="btn soft" href="#/taste">${icon('sparkles')} 查看我的口味</a><button type="button" class="btn secondary" data-action="open-import">${icon('plus')} 导入新书</button></div>`;
    } else if (filter === 'done' && books.length) {
      title = '还没有完成分析的参考书';
      text = '进入任意一本参考书，点击「开始分析」，约 20 秒即可生成口味报告。';
      action = `<button type="button" class="btn primary" data-action="set-library-filter" data-filter="all">${icon('book-open')} 查看全部参考书</button>`;
    }
    content = `<div class="card">${emptyStateHTML(filter === 'pending' ? 'check' : 'book-open', title, text, action)}</div>`;
  }
  return `<div class="page library-page">
    <header class="page-head">
      <div><h1 class="page-title">参考书库</h1><p class="page-sub">导入你喜欢的小说，让 DeepFin 读懂你的口味。参考书只用于学习文风与偏好，与作品分开收录。</p></div>
      <div class="page-actions"><button type="button" class="btn primary lg" data-action="open-import">${icon('plus')} 导入书籍</button></div>
    </header>
    <div class="stat-row">
      <div class="stat-card"><span class="stat-ic">${icon('book-open')}</span><div><div class="stat-num">${books.length} 本</div><div class="stat-label">参考书藏书</div></div></div>
      <div class="stat-card"><span class="stat-ic">${icon('sparkles')}</span><div><div class="stat-num">${doneN} 本</div><div class="stat-label">已完成口味分析</div></div></div>
      <div class="stat-card"><span class="stat-ic">${icon('list')}</span><div><div class="stat-num">${sampled} 章</div><div class="stat-label">累计抽样阅读</div></div></div>
    </div>
    <div class="lib-toolbar">
      <div class="seg" role="tablist" aria-label="筛选参考书">
        ${filters.map(([k, label, n]) => `<button type="button" role="tab" aria-selected="${filter === k}" class="${filter === k ? 'active' : ''}" data-action="set-library-filter" data-filter="${k}">${label} <span class="muted" style="font-weight:500">${n}</span></button>`).join('')}
      </div>
      <div class="lib-hint">${icon('info')} 点击任意一本书，查看它的口味报告</div>
    </div>
    ${content}
  </div>`;
}

function bookCardHTML(b) {
  const done = b.status === 'done';
  const tagText = (b.tags || []).join(' · ');
  const summary = done ? (b.summary ? `“${b.summary}”` : '口味报告已生成。') : '还没有口味报告。进入这本书，点击「开始分析」即可生成。';
  return `<a class="book-card" href="#/book/${b.id}">
    ${coverHTML(b.title, b.author, b.cover)}
    <div class="book-info">
      <div class="book-top"><span class="tag ${done ? 'ok' : 'warn'}">${icon(done ? 'check' : 'clock')} ${done ? '已分析' : '待分析'}</span><span class="muted tiny">${esc(tagText)}</span></div>
      <h2 class="book-name">${esc(b.title)}</h2>
      <div class="book-author">${esc(b.author)}</div>
      <div class="book-meta"><span>${esc(b.words || '待统计')}</span><span class="sep">·</span><span>${chaptersLabel(b)}</span><span class="sep">·</span><span>${esc(b.genre || '')}</span></div>
      <p class="book-summary">${esc(summary)}</p>
      <div class="book-foot">
        <span class="time">${icon('clock')} ${done ? '上次分析：' + esc(b.lastAnalyzed || '刚刚') : '尚未分析'}</span>
        <span class="book-link">${done ? '查看报告' : '去分析'} ${icon('arrow-right')}</span>
      </div>
    </div>
  </a>`;
}

/* ---------------- 单书口味报告 ---------------- */
const AN_STAGES = [
  { limit: 24, stage: '拆解章节与场景', sub: '抽样章节 · 切分场景、人物与对白', step: 0 },
  { limit: 50, stage: '提取文风与叙事特征', sub: '句式、意象、对白密度与叙述视角', step: 1 },
  { limit: 74, stage: '归因情节偏好与雷点', sub: '对照全局口味，识别偏好与雷点', step: 2 },
  { limit: 96, stage: '生成口味报告', sub: '整理总体画像、四维卡片与原文例句', step: 3 },
  { limit: 101, stage: '整理原文例句', sub: '摘录最能代表口味特征的句子', step: 3 }
];
function analysisStage(p) { return AN_STAGES.find(s => p < s.limit) || AN_STAGES[AN_STAGES.length - 1]; }

function reportHTML(book) {
  const done = book.status === 'done' && !!book.report;
  const analyzing = state.analysis && state.analysis.bookId === book.id;
  return `<div class="page report-page">
    <a class="back-link" href="#/library">${icon('arrow-left')} 返回参考书库</a>
    <section class="card book-head">
      ${coverHTML(book.title, book.author, book.cover)}
      <div class="bh-main">
        <div class="bh-tags">${(book.tags || []).map(t => `<span class="tag">${esc(t)}</span>`).join('')}<span class="tag ${done ? 'ok' : 'warn'}">${icon(done ? 'check' : 'clock')} ${done ? '已分析' : '待分析'}</span></div>
        <h1 class="bh-title">${esc(book.title)}</h1>
        <div class="bh-meta"><span>${esc(book.author)}</span><span class="sep">·</span><span>${esc(book.words || '待统计')}</span><span class="sep">·</span><span>${chaptersLabel(book)}</span><span class="sep">·</span><span>${esc(book.genre || '')}</span></div>
        <div class="bh-time">${icon('clock')} ${done ? `上次分析：${esc(book.lastAnalyzed || '刚刚')} · 抽样 ${book.sampled || 14} 章` : '还没有分析过 · 点击右侧按钮，约 20 秒生成口味报告'}</div>
      </div>
      <div class="bh-actions">
        <button type="button" class="btn primary lg" data-action="analyze" data-id="${book.id}" ${analyzing ? 'disabled' : ''}>${icon('sparkles')} ${analyzing ? '分析中…' : (done ? '重新分析' : '开始分析')}</button>
        <button type="button" class="btn secondary lg" data-action="edit-note" data-id="${book.id}">${icon('edit')} 补充说明</button>
      </div>
    </section>
    ${analyzing ? analysisHTML(book) : ''}
    <div class="report-grid">
      <div class="report-main">${done ? reportMainHTML(book) : reportEmptyHTML(book)}</div>
      <aside class="report-side">${noteCardHTML(book)}${book.report ? keywordsCardHTML(book) : ''}${chaptersCardHTML(book)}</aside>
    </div>
  </div>`;
}

function analysisHTML(book) {
  const a = state.analysis;
  const p = Math.round(a ? a.progress : 0);
  const st = analysisStage(p);
  const steps = ['拆解章节', '提取文风', '归因口味', '生成报告'];
  return `<section class="analysis-card" aria-live="polite">
    <div class="analysis-top"><span class="spinner" aria-hidden="true"></span><div><div class="analysis-stage" id="anStage">${st.stage}</div><div class="analysis-sub" id="anSub">${st.sub}</div></div><span class="analysis-pct" id="anPct">${p}%</span></div>
    <div class="progress"><i id="anFill" style="width:${p}%"></i></div>
    <div class="an-steps">${steps.map((s, i) => `<span class="an-step ${i < st.step ? 'done' : ''} ${i === st.step && p < 100 ? 'active' : ''}" data-step="${i}">${s}</span>`).join('')}</div>
  </section>`;
}

function reportMainHTML(book) {
  const r = book.report;
  return `<section class="portrait-card">
      <div class="row between wrap"><span class="tag accent lg">${icon('sparkles')} 总体画像</span><span class="tiny muted">基于抽样 ${book.sampled || 14} 章 · DeepFin 归纳</span></div>
      <blockquote class="portrait-quote">“${esc(r.portrait)}”</blockquote>
      <div class="kw-row"><span class="kw-label">关键词</span>${r.keywords.map(k => `<span class="tag">${esc(k)}</span>`).join('')}</div>
    </section>
    <div class="dims-grid">${r.dims.map(dimCardHTML).join('')}</div>
    <section>
      <div class="section-head"><h2 class="section-title">原文例句</h2><span class="section-sub">最能代表这本书口味特征的句子</span></div>
      <div class="quote-grid">${r.quotes.map(quoteCardHTML).join('')}</div>
    </section>
    <section class="cta-band">
      <div><div class="cta-title">用这份口味档案，开一本新书</div><div class="cta-sub">会带上这本书的口味偏好；创建后进入创作台，随时可以调整。</div></div>
      <button type="button" class="btn primary lg" data-action="write-from-book" data-id="${book.id}">按这个口味开始写 →</button>
    </section>`;
}
function dimCardHTML(d) {
  const danger = d.key === 'taboo';
  return `<article class="dim-card ${danger ? 'danger' : ''}">
    <div class="dim-head"><span class="dim-ic">${icon(d.icon)}</span><div><div class="dim-title">${esc(d.title)}</div><div class="dim-desc">${esc(d.desc)}</div></div></div>
    <div class="dim-tags">${d.tags.map(t => `<span class="tag ${danger ? 'danger' : 'accent'}">${esc(t)}</span>`).join('')}</div>
    <ul class="dim-points">${d.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
  </article>`;
}
function quoteCardHTML(q) {
  return `<article class="quote-card">
    <span class="qmark">${icon('quote')}</span>
    <p class="quote-text">${esc(q.text)}</p>
    <div class="quote-src"><span>${esc(q.src)}</span><button type="button" class="icon-btn sm" data-action="copy" data-text="${esc(q.text + ' —— ' + q.src)}" title="复制例句" aria-label="复制例句">${icon('copy')}</button></div>
  </article>`;
}
function reportEmptyHTML(book) {
  return `<section class="card">${emptyStateHTML('sparkles', '这本书还没有口味报告', '点击「开始分析」，DeepFin 会抽样阅读全书，归纳文风、结构、内容与雷点，并摘录原文例句。', `<button type="button" class="btn primary" data-action="analyze" data-id="${book.id}">${icon('sparkles')} 开始分析</button>`)}
    <div class="row wrap" style="justify-content:center;gap:8px;padding:0 10px 6px">
      <span class="tag">${icon('pen')} 文风</span><span class="tag">${icon('list')} 结构</span><span class="tag">${icon('sparkles')} 内容</span><span class="tag danger">${icon('shield')} 雷点</span><span class="tag">${icon('quote')} 原文例句</span>
    </div>
  </section>`;
}
function noteCardHTML(book) {
  const note = (book.note || '').trim();
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充说明</h3><button type="button" class="btn ghost sm" data-action="edit-note" data-id="${book.id}">${icon('edit')} 编辑</button></div>
    ${note ? `<div class="note-body">${esc(note)}</div><div class="note-meta">${book.noteUpdated ? '更新于 ' + esc(book.noteUpdated) + ' · ' : ''}下次分析会优先参考</div>` : `<div class="note-empty">还没有补充说明。告诉 AI 分析这本书时需要额外注意什么，例如“多关注对白里的潜台词”。</div>`}
  </section>`;
}
function keywordsCardHTML(book) {
  const r = book.report;
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('sparkles')} 口味关键词</h3><span class="tiny muted">来自这本书</span></div>
    <div class="kw-row">${r.keywords.map(k => `<span class="tag accent">${esc(k)}</span>`).join('')}</div>
    <div class="note-meta">基于抽样 ${book.sampled || 14} 章 · 已分析 ${book.analysisCount || 1} 次</div>
  </section>`;
}
function chaptersCardHTML(book) {
  return `<section class="card side-card">
    <div class="side-head"><h3 class="side-title">${icon('book-open')} 原书章节预览</h3><span class="tiny muted">点击展开试读</span></div>
    <div class="chapter-list">${(book.chapterPreviews || []).map((ch, i) => {
      const key = `${book.id}-${i}`;
      const open = !!state.ui.openChapters[key];
      return `<div class="chapter-item">
        <button type="button" class="chapter-toggle" data-action="toggle-chapter" data-key="${key}" aria-expanded="${open}">${icon('chevron-right')}<span class="ch-title">${esc(ch.title)}</span><span class="ch-tag" data-ch-tag="${key}">${open ? '收起' : '试读'}</span></button>
        <div class="chapter-text" data-ch-text="${key}" ${open ? '' : 'hidden'}>${esc(ch.text)}</div>
      </div>`;
    }).join('')}</div>
  </section>`;
}

/* ---------------- 我的口味 ---------------- */
function tasteHTML() {
  const doneBooks = state.books.filter(b => b.status === 'done');
  const sampled = doneBooks.reduce((s, b) => s + (b.sampled || 0), 0);
  const saved = state.tasteNote || '';
  const draft = state.tasteNoteDraft != null ? state.tasteNoteDraft : saved;
  const sourceText = doneBooks.length ? doneBooks.map(b => `《${b.title}》`).join('') : '还没有已分析的参考书';
  const stateText = saved ? (state.tasteSavedAt ? '已保存 · ' + state.tasteSavedAt : '已生效') : '暂无补充';
  return `<div class="page taste-page">
    <header class="page-head">
      <div><h1 class="page-title">我的口味</h1><p class="page-sub">DeepFin 从你导入的参考书里，持续归纳出的全局阅读口味。它不会被固定死，每分析一本新书都会重新校准。</p></div>
      <div class="page-actions"><button type="button" class="btn secondary" id="tasteRefreshBtn" data-action="taste-refresh">${icon('refresh')} 重新归纳</button></div>
    </header>
    <section class="taste-hero">
      <div>
        <span class="tag accent lg">${icon('sparkles')} 全局口味画像</span>
        <div class="taste-quote">“你是一个喜欢西幻、修罗场、强强拉扯剧情的读者，偏爱冷峻克制的文风，也享受人物之间没说出口的张力。”</div>
        <div class="kw-row"><span class="kw-label">偏好关键词</span>${['西幻', '修罗场', '强强拉扯', '冷峻克制', '群像权谋', '克制留白'].map(k => `<span class="tag">${esc(k)}</span>`).join('')}</div>
        <div class="taste-sources"><span class="taste-src-label">来源书籍</span>${doneBooks.map(b => `<a class="source-chip" href="#/book/${b.id}">${coverHTML(b.title, b.author, b.cover, 'xs')}${esc(b.title)}</a>`).join('') || '<span class="note-empty">导入并分析一本参考书后，这里会出现来源。</span>'}</div>
      </div>
      <div class="taste-side">
        <div class="taste-metric"><div class="num">${doneBooks.length} 本</div><div class="lbl">已分析来源书</div></div>
        <div class="taste-metric"><div class="num">${sampled} 章</div><div class="lbl">累计抽样阅读</div></div>
        <div class="taste-metric"><div class="num">${TASTE_PREFS.length} 个</div><div class="lbl">稳定偏好情节</div></div>
        <div class="tiny muted">最近归纳：<span id="tasteRefreshedAt">${esc(state.tasteRefreshedAt)}</span></div>
      </div>
    </section>
    <div class="taste-grid">
      <div class="taste-main">
        <div class="callout"><span>${icon('info')}</span><div><b>之后分析新书时，会自动优先看这些偏好，除非你写了补充。</b><div class="sub">优先级：单书补充说明 ＞ 全局「我的口味」＞ 新书原文；如果一本新书和现有口味冲突，报告里会单独标注。</div></div></div>
        <section class="section">
          <div class="section-head"><h2 class="section-title">偏好情节</h2><span class="section-sub">从已分析的书里反复出现的喜好，点开书籍可回看原书报告</span></div>
          <div class="pref-grid">${TASTE_PREFS.map(p => `<article class="pref-card">
            <div class="pref-head"><h3 class="pref-title">${esc(p.title)}</h3><span class="row gap-6" style="flex-wrap:wrap;justify-content:flex-end">${p.tags.map(t => `<span class="tag accent">${esc(t)}</span>`).join('')}</span></div>
            <p class="pref-desc">${esc(p.desc)}</p>
            <blockquote class="pref-quote">${esc(p.quote)}<span class="src">${esc(p.src)}</span></blockquote>
          </article>`).join('')}</div>
        </section>
      </div>
      <aside class="taste-aside">
        <section class="card side-card">
          <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充</h3><span class="tiny muted">可随时修改</span></div>
          <div class="note-current">${saved ? esc(saved) : '<span class="note-empty">还没有全局补充。写下你想让 AI 长期记住的偏好。</span>'}</div>
          <label class="f-label" for="tasteNoteInput">编辑全局补充</label>
          <textarea id="tasteNoteInput" class="input note-editor" data-bind="tasteNoteDraft" placeholder="例如：最近更想看群像戏份多一点的小说，少一点感情线拉扯；遇到修罗场请重点分析人物立场。">${esc(draft)}</textarea>
          <div class="note-actions">
            <button type="button" class="btn primary sm" data-action="taste-save">${icon('check')} 保存补充</button>
            <button type="button" class="btn ghost sm" data-action="taste-clear">清空</button>
            <span class="note-state" id="tasteNoteState">${stateText}</span>
          </div>
        </section>
        <section class="card side-card">
          <div class="side-head"><h3 class="side-title">${icon('book-open')} 来源书籍</h3><span class="tiny muted">${doneBooks.length} 本</span></div>
          <div class="source-list">${doneBooks.map(b => `<a class="source-row" href="#/book/${b.id}">${coverHTML(b.title, b.author, b.cover, 'xs')}<span class="grow"><div class="sr-name">《${esc(b.title)}》</div><div class="sr-meta">${esc(b.author)} · 抽样 ${b.sampled || 14} 章 · ${esc(b.lastAnalyzed || '刚刚')}</div></span>${icon('chevron-right')}</a>`).join('') || '<div class="note-empty">还没有来源书籍。</div>'}</div>
          <div class="note-meta">全局画像会随来源书籍的变化而更新；单本书的报告与补充仍各自独立保存。</div>
        </section>
      </aside>
    </div>
  </div>`;
}

/* ---------------- 我的作品 ---------------- */
function worksHTML() {
  const f = state.worksFilter || 'all';
  const works = state.works;
  const count = { all: works.length, original: works.filter(w => w.mode === 'original').length, fanfic: works.filter(w => w.mode === 'fanfic').length, done: works.filter(w => w.chaptersDone >= w.chaptersTotal).length };
  const filters = [['all', '全部'], ['original', '原创参照'], ['fanfic', '同人续写·改写'], ['done', '已完结']];
  const list = works.filter(w => f === 'all' ? true : f === 'done' ? w.chaptersDone >= w.chaptersTotal : w.mode === f);
  let content;
  if (list.length) {
    content = `<div class="works-grid">${list.map(workCardHTML).join('')}</div>`;
  } else if (!works.length) {
    content = `<div class="card">${emptyStateHTML('pen', '还没有作品', '参考书是“读”的，作品是“写”的。新建一部作品，把喜欢的口味变成自己的故事。', `<button type="button" class="btn primary" data-action="open-work-modal">${icon('plus')} 新建作品</button>`)}</div>`;
  } else {
    const labels = { done: ['还没有已完结的作品', '现在的作品都还在连载中。等它们写完，会自动出现在这里。'], original: ['还没有「原创参照」的作品', '原创参照适合借文风与描写方式，写一个全新的故事。'], fanfic: ['还没有「同人续写·改写」的作品', '同人续写·改写会沿用原书人物设定与世界观，续写或改写故事。'] };
    const [t, s] = labels[f] || ['这个分类下还没有作品', '换一个筛选条件，或新建一部作品。'];
    content = `<div class="card">${emptyStateHTML('folder', t, s, `<div class="row wrap" style="justify-content:center"><button type="button" class="btn soft" data-action="set-works-filter" data-filter="all">${icon('list')} 查看全部作品</button><button type="button" class="btn primary" data-action="open-work-modal">${icon('plus')} 新建作品</button></div>`)}</div>`;
  }
  return `<div class="page works-page">
    <header class="page-head">
      <div><h1 class="page-title">我的作品</h1><p class="page-sub">这里收录你正在写的故事，与参考书库分开管理。每部作品可以选多个口味档案，写作模式与创作节奏都能随时切换。</p></div>
      <div class="page-actions"><button type="button" class="btn primary lg" data-action="open-work-modal">${icon('plus')} 新建作品</button></div>
    </header>
    <div class="lib-toolbar">
      <div class="seg" role="tablist" aria-label="筛选作品">${filters.map(([k, label]) => `<button type="button" role="tab" aria-selected="${f === k}" class="${f === k ? 'active' : ''}" data-action="set-works-filter" data-filter="${k}">${label} <span class="muted" style="font-weight:500">${count[k]}</span></button>`).join('')}</div>
      <div class="lib-hint">${icon('info')} 作品只保存在本机，不会上传</div>
    </div>
    ${content}
  </div>`;
}
function workCardHTML(w) {
  const pct = Math.min(100, Math.round((w.chaptersDone / (w.chaptersTotal || 1)) * 100));
  const modeLabel = w.mode === 'original' ? '原创参照' : '同人续写·改写';
  const rhythmLabel = w.rhythm === 'auto' ? '全自动连写' : '人机协作';
  const finished = w.chaptersDone >= w.chaptersTotal;
  const tasteNames = (w.tasteIds || []).map(id => id === 'global' ? '全局画像' : bookTitleById(id) ? `《${bookTitleById(id)}》` : '').filter(Boolean);
  return `<a class="work-card" href="#/work/${w.id}">
    <div class="work-top">
      ${coverHTML(w.title, '我的作品', w.cover)}
      <div class="grow">
        <div class="row between" style="align-items:flex-start"><h2 class="work-title">${esc(w.title)}</h2><span class="tag ${finished ? 'ok' : (w.rhythm === 'auto' ? 'accent' : '')}">${icon(finished ? 'check' : (w.rhythm === 'auto' ? 'zap' : 'pen'))} ${finished ? '已完结' : '写作中'}</span></div>
        <p class="work-insp">${esc(w.inspiration || '还没有写一句话灵感，进入创作台直接开写吧。')}</p>
      </div>
    </div>
    <div class="work-tags">
      <span class="tag">${icon(w.mode === 'fanfic' ? 'book-open' : 'pen')} ${modeLabel}</span>
      <span class="tag ${w.rhythm === 'auto' ? 'accent' : ''}">${icon('zap')} ${rhythmLabel}</span>
      <span class="tag">每章约 ${w.wordsPerChapter} 字</span>
      ${tasteNames.length ? `<span class="tag outline">${icon('sparkles')} ${esc(clampText(tasteNames.join(' '), 18))}</span>` : ''}
    </div>
    <div class="work-progress">
      <div class="work-prog-row"><span>已写 ${w.chaptersDone} / ${w.chaptersTotal} 章</span><span>约 ${fmtWords(w.chaptersDone * w.wordsPerChapter)}</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
    </div>
    <div class="work-foot"><span>最近编辑：${esc(w.updated || '刚刚')}</span><span class="book-link">继续创作 ${icon('arrow-right')}</span></div>
  </a>`;
}

/* ---------------- 对话式创作台 ---------------- */
function modeHintHTML(work) {
  const mode = work.mode === 'fanfic'
    ? `<span class="mh-item">${icon('book-open')}<span><b>同人续写·改写</b>：沿用原书人物设定与世界观，续写或改写故事。</span></span>`
    : `<span class="mh-item">${icon('pen')}<span><b>原创参照</b>：借参考书的文风与情节描写方式，写一个全新的故事。</span></span>`;
  const rhythm = work.rhythm === 'auto'
    ? `<span class="mh-item">${icon('zap')}<span><b>全自动连写</b>：按大纲连续写作，可随时暂停。</span></span>`
    : `<span class="mh-item">${icon('circle')}<span><b>人机协作</b>：每一步先给方案，等你确认再写。</span></span>`;
  return mode + rhythm;
}
function draftHTML(d) {
  return `<div class="draft">
    <div class="draft-head"><span class="draft-title">${esc(d.title)}</span><span class="draft-status">已写入草稿 · 约 ${Number(d.words) || 0} 字</span></div>
    <p class="draft-excerpt">${esc(d.excerpt)}</p>
    <div class="draft-foot"><span>已同步到「作品目录」</span><span>·</span><span>可在右侧大纲查看进度</span></div>
  </div>`;
}
function messagesHTML(work) {
  let html = work.chat.map(m => {
    if (m.role === 'user') return `<div class="msg user"><div class="msg-body"><div class="bubble user">${esc(m.text)}</div></div></div>`;
    return `<div class="msg ai"><div class="msg-avatar" aria-hidden="true">笔</div><div class="msg-body"><div class="bubble ai">${esc(m.text)}</div>${m.draft ? draftHTML(m.draft) : ''}</div></div>`;
  }).join('');
  if (state.writing && state.writing.workId === work.id) {
    html += `<div class="msg ai" id="typingMsg"><div class="msg-avatar" aria-hidden="true">笔</div><div class="msg-body"><div class="bubble ai"><span class="typing-text">书写中…<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span></span></div></div></div>`;
  }
  return html;
}
function autoBarHTML(work) {
  if (work.rhythm !== 'auto' || !state.auto || state.auto.workId !== work.id) return '';
  const a = state.auto;
  const target = a.target || autoTarget(work);
  const pct = Math.round(a.progress || 0);
  const done = !!a.done;
  const paused = !!a.paused && !done;
  const title = done ? `全自动连写已完成 · 第 ${target.no} 章 ${target.title} 已写入草稿` : paused ? `已暂停 · 第 ${target.no} 章 ${target.title}` : `全自动连写中 · 第 ${target.no} 章 ${target.title}`;
  const sub = done ? '进度 100% · 可点「再演示一次」重新观看，或切回人机协作继续打磨' : paused ? `进度 ${pct}% · 点击「继续连写」接着写` : `进度 ${pct}% · 完成后自动写入草稿`;
  const ic = done ? 'check' : paused ? 'play' : 'pause';
  const btn = done ? `${icon('refresh')} 再演示一次` : paused ? `${icon('play')} 继续连写` : `${icon('pause')} 暂停`;
  return `<div class="auto-bar ${paused ? 'paused' : ''} ${done ? 'done' : ''}" id="autoBar" aria-live="polite">
    <div class="auto-top"><span class="auto-ic" id="autoIc">${icon(ic)}</span><div class="grow"><div class="auto-title" id="autoTitle">${title}</div><div class="auto-sub" id="autoSub">${sub}</div></div><span class="auto-pct" id="autoPct">${pct}%</span><button type="button" class="btn secondary sm" id="autoBtn" data-action="auto-main">${btn}</button></div>
    <div class="progress"><i id="autoFill" style="width:${pct}%"></i></div>
  </div>`;
}
function deskHTML(work) {
  const writing = state.writing && state.writing.workId === work.id;
  return `<div class="desk">
    <section class="panel chat-panel" aria-label="对话式创作台">
      <header class="chat-head">
        <div class="chat-title-row">
          <div><div class="desk-eyebrow">对话式创作台</div><h1 class="chat-title">${esc(work.title)}</h1></div>
          <span class="saved-pill">${icon('check')} 已自动保存</span>
        </div>
        <div class="control-row">
          <div class="ctrl-group">
            <div class="ctrl-label"><span>写作模式</span><span class="hint-ic" title="原创参照：借参考书的文风与情节描写方式，写一个全新的故事。&#10;同人续写·改写：沿用原书人物设定与世界观，续写或改写故事。">${icon('info')}</span></div>
            <div class="seg accent" role="group" aria-label="写作模式">
              <button type="button" class="${work.mode === 'original' ? 'active' : ''}" data-action="switch-mode" data-value="original" aria-pressed="${work.mode === 'original'}">原创参照</button>
              <button type="button" class="${work.mode === 'fanfic' ? 'active' : ''}" data-action="switch-mode" data-value="fanfic" aria-pressed="${work.mode === 'fanfic'}">同人续写·改写</button>
            </div>
          </div>
          <div class="ctrl-group">
            <div class="ctrl-label"><span>创作节奏</span><span class="hint-ic" title="人机协作：每一步先给方案，等你确认再写。&#10;全自动连写：按大纲连续写作，可随时暂停。">${icon('info')}</span></div>
            <div class="seg accent" role="group" aria-label="创作节奏">
              <button type="button" class="${work.rhythm === 'collab' ? 'active' : ''}" data-action="switch-rhythm" data-value="collab" aria-pressed="${work.rhythm === 'collab'}">人机协作</button>
              <button type="button" class="${work.rhythm === 'auto' ? 'active' : ''}" data-action="switch-rhythm" data-value="auto" aria-pressed="${work.rhythm === 'auto'}">全自动连写</button>
            </div>
          </div>
          ${work.mode === 'fanfic' ? `<span class="ref-chip">${icon('book-open')} 参照《${esc(bookTitleById(work.fanbookId) || '长夜将明')}》</span>` : ''}
        </div>
        <div class="mode-hint" id="modeHint">${modeHintHTML(work)}</div>
      </header>
      <div class="chat-scroll" id="chatScroll" tabindex="0" aria-label="对话记录">${messagesHTML(work)}</div>
      <footer class="chat-foot">
        ${autoBarHTML(work)}
        <div class="chips" aria-label="快捷指令">${CHIPS.map(c => `<button type="button" class="chip" data-action="chip" data-text="${esc(c)}" ${writing ? 'disabled' : ''}>${esc(c)}</button>`).join('')}</div>
        <form class="composer" id="composerForm" autocomplete="off">
          <input class="input" id="chatInput" placeholder="${work.mode === 'fanfic' ? '告诉 AI 想续写或改写哪一段…' : '告诉 AI 你想怎么写…'}" aria-label="输入创作指令" ${writing ? 'disabled' : ''} maxlength="300">
          <button class="send-btn" type="submit" aria-label="发送" ${writing ? 'disabled' : ''}>${icon('arrow-up')}</button>
        </form>
      </footer>
    </section>
    <aside class="panel side-panel" aria-label="作品侧栏">${rightPanelHTML(work)}</aside>
  </div>`;
}
function rightPanelHTML(work) {
  const tab = ['characters', 'outline', 'bible'].includes(state.ui.rightTab) ? state.ui.rightTab : 'characters';
  const tabs = [['characters', '人物图鉴', 'users'], ['outline', '大纲', 'list'], ['bible', '故事圣经', 'book-open']];
  const body = tab === 'characters' ? charactersTabHTML(work) : tab === 'outline' ? outlineTabHTML(work) : bibleTabHTML(work);
  return `<div class="side-tabs"><div class="seg plain full" role="tablist" aria-label="作品侧栏">
      ${tabs.map(([k, label, ic]) => `<button type="button" role="tab" aria-selected="${tab === k}" class="${tab === k ? 'active' : ''}" data-action="right-tab" data-tab="${k}">${icon(ic)} ${label}</button>`).join('')}
    </div></div>
    <div class="side-scroll" id="sideScroll">${body}</div>`;
}
function seedEmptyHTML(iconName, title, text) {
  return `<div class="rp-empty"><div class="empty-ic">${icon(iconName)}</div><h4>${title}</h4><p>${text}</p><button type="button" class="btn soft sm" data-action="seed-work">${icon('sparkles')} 生成示例人物与大纲</button></div>`;
}
function charactersTabHTML(work) {
  if (!work.cast || !work.cast.length) return `<div class="rp-head"><div><h3 class="rp-title">人物图鉴</h3><p class="rp-sub">点击人物卡片查看小传、出场情节与形象图</p></div></div>` + seedEmptyHTML('users', '还没有人物设定', '可以先让我生成一组示例人物、大纲与故事圣经，也可以直接在对话里描述你想到的角色。');
  const list = work.cast.map(id => CAST_LIBRARY[id]).filter(Boolean);
  return `<div class="rp-head"><div><h3 class="rp-title">人物图鉴</h3><p class="rp-sub">点击人物卡片查看小传、出场情节与形象图</p></div><span class="tag">${list.length} 位</span></div>
    <div class="char-list">${list.map(c => `<button type="button" class="char-card" data-action="open-char" data-id="${esc(c.id)}">
      ${avatarSvg(c.id, 46)}
      <span class="char-body">
        <span class="char-name-row"><span class="char-name">${esc(c.name)}</span><span class="char-role">${esc(c.role)}</span></span>
        <span class="char-tags">${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</span>
        <span class="char-plot">${esc(c.plot)}</span>
      </span>
      <span class="char-arrow">${icon('chevron-right')}</span>
    </button>`).join('')}</div>`;
}
function outlineTabHTML(work) {
  if (!work.outline || !work.outline.length) return `<div class="rp-head"><div><h3 class="rp-title">大纲</h3><p class="rp-sub">按卷与章节推进故事，写作中的章节会高亮</p></div></div>` + seedEmptyHTML('list', '还没有大纲', '生成一份示例卷纲后，全自动连写会按它往下写；每一章都会标出已写、写作中或待写。');
  const statusMap = { done: { label: '已写', cls: 'ok', ic: 'check' }, writing: { label: '写作中', cls: 'accent', ic: 'pen' }, todo: { label: '待写', cls: 'outline', ic: 'circle' } };
  let total = 0, done = 0;
  work.outline.forEach(v => v.chapters.forEach(c => { total++; if (c.status === 'done') done++; }));
  return `<div class="rp-head"><div><h3 class="rp-title">大纲</h3><p class="rp-sub">按卷列出章节进度 · 已写 ${done} / ${total} 章</p></div><span class="tag accent">${icon('list')} ${work.outline.length} 卷</span></div>
    ${work.outline.map(vol => `<div class="vol-block"><div class="vol-title"><span>${esc(vol.volume)}</span><span>${vol.chapters.length} 章</span></div>${vol.chapters.map(c => {
      const st = statusMap[c.status] || statusMap.todo;
      return `<button type="button" class="out-card ${esc(c.status)}" data-action="outline-click" data-msg="第 ${c.no} 章 ${esc(c.title)} · ${st.label}${c.summary ? ' · ' + esc(c.summary) : ''}">
        <span class="out-top"><span class="out-no">第 ${c.no} 章</span><span class="out-title">${esc(c.title)}</span><span class="tag ${st.cls}">${icon(st.ic)} ${st.label}</span></span>
        <span class="out-sum">${esc(c.summary || '')}</span>
      </button>`;
    }).join('')}</div>`).join('')}`;
}
function bibleTabHTML(work) {
  if (!work.bible) return `<div class="rp-head"><div><h3 class="rp-title">故事圣经</h3><p class="rp-sub">人物、世界、伏笔与时间线，随写随更新</p></div></div>` + seedEmptyHTML('book-open', '故事圣经还是空的', '生成示例设定后，这里会整理人物关系、世界规则、未回收伏笔与故事时间线。');
  const sub = ['people', 'world', 'threads', 'timeline'].includes(state.ui.bibleSub) ? state.ui.bibleSub : 'people';
  const tabs = [['people', '人物'], ['world', '世界'], ['threads', '伏笔'], ['timeline', '时间线']];
  let body = '';
  if (sub === 'people') body = `<div class="bible-list">${work.bible.people.map(p => `<div class="bible-item"><h4>${esc(p.name)}<span class="tag">${esc(p.role)}</span></h4><p>${esc(p.text)}</p></div>`).join('')}</div>`;
  else if (sub === 'world') body = `<div class="bible-list">${work.bible.world.map(w => `<div class="bible-item"><h4>${icon('globe')} ${esc(w.title)}</h4><p>${esc(w.text)}</p></div>`).join('')}</div>`;
  else if (sub === 'threads') body = `<div class="bible-list">${work.bible.threads.map(t => `<div class="bible-item"><h4>${icon('flag')} ${esc(t.title)}</h4><p>${esc(t.text)}</p><span class="meta">${esc(t.meta)}</span></div>`).join('')}</div>`;
  else body = `<div class="bible-list">${work.bible.timeline.map(t => `<div class="tl-item"><span class="tl-dot"></span><div><div class="tl-when">${esc(t.when)}</div><div class="tl-text">${esc(t.text)}</div></div></div>`).join('')}</div>`;
  return `<div class="rp-head"><div><h3 class="rp-title">故事圣经</h3><p class="rp-sub">人物、世界、伏笔与时间线，随写随更新</p></div></div>
    <div class="subtabs" role="tablist" aria-label="故事圣经子标签">${tabs.map(([k, label]) => `<button type="button" role="tab" aria-selected="${sub === k}" class="${sub === k ? 'active' : ''}" data-action="bible-sub" data-sub="${k}">${label}</button>`).join('')}</div>
    ${body}`;
}

/* ---------------- 设置页 ---------------- */
function apiStatusHTML(a) {
  if (a.status === 'ok') return `<span class="status-dot ok"></span>已连接 · ${a.latency} ms`;
  if (a.status === 'busy') return `<span class="status-dot busy"></span>连接中…`;
  return `<span class="status-dot"></span>未测试`;
}
function apiModelsHTML(group) {
  const a = state.settings.api[group];
  if (!a.models || !a.models.length) return '';
  return `<span class="f-label" style="font-size:11px">可用模型</span>${a.models.map(m => `<button type="button" class="model-chip" data-action="pick-model" data-group="${group}" data-model="${esc(m)}">${esc(m)}</button>`).join('')}`;
}
function apiCardHTML(group) {
  const a = state.settings.api[group];
  const presets = API_PRESETS[group];
  const isText = group === 'text';
  const opts = Object.keys(presets).map(k => `<option value="${k}" ${a.preset === k ? 'selected' : ''}>${esc(presets[k].name)}</option>`).join('') + `<option value="custom" ${a.preset === 'custom' ? 'selected' : ''}>自定义</option>`;
  return `<div class="card api-card" id="apiCard-${group}">
    <div class="api-head">
      <span class="api-ic">${icon(isText ? 'pen' : 'image')}</span>
      <div><div class="api-title">${isText ? '文本模型' : '画图模型'}</div><div class="api-desc">${isText ? '用于口味分析、创作对话与正文写作' : '用于人物图鉴里的形象图生成'}</div></div>
      <span class="api-status" id="apiStatus-${group}">${apiStatusHTML(a)}</span>
    </div>
    <div class="api-fields">
      <div class="api-row">
        <div class="field"><label class="f-label" for="apiPreset-${group}">提供商预设</label><select class="input" id="apiPreset-${group}" data-change="api-provider" data-group="${group}">${opts}</select></div>
        <div class="field"><label class="f-label" for="apiModel-${group}">模型</label><input class="input" id="apiModel-${group}" data-bind="settings.api.${group}.model" value="${esc(a.model)}" placeholder="模型名称" spellcheck="false" autocomplete="off"></div>
      </div>
      <div class="field"><label class="f-label" for="apiBase-${group}">Base URL <span class="opt">OpenAI 兼容接口</span></label><input class="input" id="apiBase-${group}" data-bind="settings.api.${group}.base" value="${esc(a.base)}" placeholder="https://…/v1" spellcheck="false" autocomplete="off"></div>
      <div class="field"><label class="f-label" for="apiKey-${group}">API Key <span class="opt">仅保存在本机</span></label><div class="input-wrap"><input class="input" id="apiKey-${group}" type="password" data-bind="settings.api.${group}.key" value="${esc(a.key)}" placeholder="输入 API Key（本地演示，不会联网）" spellcheck="false" autocomplete="off"><button type="button" class="icon-btn sm" data-action="toggle-key" data-target="apiKey-${group}" aria-label="显示或隐藏 API Key" title="显示 / 隐藏">${icon('eye')}</button></div></div>
    </div>
    <div class="api-actions">
      <button type="button" class="btn secondary sm" data-action="test-api" data-group="${group}">${icon('zap')} 测试连接</button>
      <button type="button" class="btn ghost sm" data-action="fetch-models" data-group="${group}">${icon('refresh')} 拉取模型</button>
    </div>
    <div class="api-models" id="apiModels-${group}">${apiModelsHTML(group)}</div>
  </div>`;
}
function personaRowHTML(p) {
  return `<div class="persona-row">
    <span class="persona-av">${esc((p.name || '人').slice(0, 1))}</span>
    <div class="persona-info"><div class="persona-name">${esc(p.name)}${p.builtin ? '<span class="tag" style="height:18px;padding:0 6px;font-size:10px">内置</span>' : ''}</div><div class="persona-desc">${esc(p.desc || '还没有口吻描述')}</div></div>
    ${p.builtin ? '' : `<button type="button" class="icon-btn sm" data-action="persona-edit" data-id="${esc(p.id)}" aria-label="编辑 ${esc(p.name)}" title="编辑人设">${icon('edit')}</button><button type="button" class="icon-btn sm" data-action="persona-delete" data-id="${esc(p.id)}" aria-label="删除 ${esc(p.name)}" title="删除人设">${icon('trash')}</button>`}
  </div>`;
}
function tonePreviewHTML(key) {
  const t = state.settings.tones[key];
  const p = state.personas.find(x => x.id === t.personaId) || state.personas[0] || { name: '编辑', example: '' };
  const av = esc((p.name || '编').slice(0, 1));
  if (!t.enabled) return `<span class="tone-av" style="background:var(--surface-3);color:var(--ink-3)">${av}</span><div class="mini-bubble off">已关闭 · 使用默认编辑口吻</div>`;
  return `<span class="tone-av">${av}</span><div class="mini-bubble">${esc(p.example)}</div>`;
}
function toneRowHTML(key) {
  const t = state.settings.tones[key];
  const label = key === 'report' ? '口味分析报告口吻' : '创作对话口吻';
  const desc = key === 'report' ? '开启后，口味报告的总体画像会模仿所选人设的语气。' : '开启后，创作台里 AI 的回复会使用所选人设的语气。';
  return `<div class="tone-row" id="tone-${key}" data-tone="${key}">
    <div class="tone-top">
      <span class="tone-label" title="${desc}">${label}</span>
      <button type="button" class="switch ${t.enabled ? 'on' : ''}" role="switch" aria-checked="${t.enabled}" aria-label="${label}" data-action="toggle-tone" data-tone="${key}"></button>
      <select class="input" data-change="tone-persona" data-tone="${key}" aria-label="${label}的人设" ${t.enabled ? '' : 'disabled'}>${state.personas.map(p => `<option value="${esc(p.id)}" ${p.id === t.personaId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    </div>
    <div class="tone-preview">${tonePreviewHTML(key)}</div>
  </div>`;
}
function settingsHTML() {
  const settings = state.settings;
  return `<div class="page settings-page" style="padding-top:22px;padding-bottom:24px">
    <header class="page-head" style="margin-bottom:14px">
      <div><h1 class="page-title">设置</h1><p class="page-sub">模型、人设与外观都保存在这台电脑上；本页仅为前端演示，不会发出真实请求，也不保存真实密钥。</p></div>
      <div class="page-actions"><span class="tag ok lg">${icon('shield')} 本地运行</span></div>
    </header>
    <div class="settings-stack">
      <section id="sec-api" style="scroll-margin-top:16px">
        <div class="section-head" style="margin-bottom:9px"><h2 class="section-title">模型 API</h2><span class="section-sub">两组独立配置 · 测试连接与拉取模型均为本地模拟</span></div>
        <div class="api-grid">${apiCardHTML('text')}${apiCardHTML('image')}</div>
      </section>
      <div class="settings-row2" id="sec-people" style="scroll-margin-top:16px">
        <section class="card set-card" id="sec-persona">
          <div class="set-head"><div><h3 class="set-title">${icon('users')} 人设</h3><p class="set-sub">自定义 AI 的说话方式，可被下方两个口吻开关选用。</p></div><button type="button" class="btn soft sm" data-action="persona-new">${icon('plus')} 新增人设</button></div>
          <div class="persona-list">${state.personas.map(personaRowHTML).join('')}</div>
        </section>
        <section class="card set-card" id="sec-tone">
          <div class="set-head"><div><h3 class="set-title">${icon('sparkles')} 口吻开关</h3><p class="set-sub">两个开关彼此独立，关闭时回到默认编辑口吻。</p></div></div>
          <div class="tone-list">${toneRowHTML('report')}${toneRowHTML('chat')}</div>
          <div class="set-hint">示例语气会即时预览成气泡；切换到「娇羞女仆大肥鱼」看看效果。</div>
        </section>
      </div>
      <div class="settings-row3" id="sec-look" style="scroll-margin-top:16px">
        <section class="card set-card" id="sec-appearance">
          <div class="set-head"><div><h3 class="set-title">${icon('sun')} 外观</h3><p class="set-sub">同一份界面，一键切换亮色与暗色。</p></div></div>
          <div class="appearance-grid">
            <button type="button" class="theme-card ${state.theme === 'light' ? 'active' : ''}" data-action="set-theme" data-theme="light" aria-pressed="${state.theme === 'light'}"><span class="theme-swatch"><i></i><b></b><i></i></span><span><span class="theme-name">亮色 · 清透冷白</span><span class="theme-sub">E 方案 · 青蓝点睛</span></span></button>
            <button type="button" class="theme-card ${state.theme === 'dark' ? 'active' : ''}" data-action="set-theme" data-theme="dark" aria-pressed="${state.theme === 'dark'}"><span class="theme-swatch dark"><i></i><b></b><i></i></span><span><span class="theme-name">暗色 · 现代深色</span><span class="theme-sub">F 方案 · 亮绿点睛</span></span></button>
          </div>
          <div class="set-hint">主题会立即应用到整个界面，并记在这台电脑上；也可以随时用左下角的开关切换。</div>
        </section>
        <section class="card set-card" id="sec-about">
          <div class="set-head"><div><h3 class="set-title">${icon('info')} 关于</h3><p class="set-sub">知鱼 DeepFin · 本地优先的开源 AI 小说创作工作台</p></div><span class="tag">v0.1.0</span></div>
          <div class="about-list">
            <div class="about-row">${icon('folder')}<span class="k">本地数据</span><span class="v"><code>~/DeepFin/data</code></span><button type="button" class="icon-btn sm" data-action="copy" data-text="~/DeepFin/data" title="复制路径" aria-label="复制本地数据路径">${icon('copy')}</button></div>
            <div class="about-row">${icon('link')}<span class="k">GitHub</span><span class="v"><a href="https://github.com/DeepFin/DeepFin" target="_blank" rel="noopener noreferrer">DeepFin ${icon('link')}</a></span></div>
            <div class="about-row">${icon('shield')}<span class="k">许可证</span><span class="v">PolyForm Noncommercial 1.0.0</span></div>
          </div>
        </section>
      </div>
    </div>
  </div>`;
}

/* ---------------- 弹窗 / 抽屉 ---------------- */
function overlayRootEl() { return document.getElementById('overlayRoot'); }
function modalHTML(m) {
  if (m.type === 'import') return importModalHTML(m);
  if (m.type === 'work') return workModalHTML(m);
  if (m.type === 'persona') return personaModalHTML(m);
  if (m.type === 'supplement') return supplementModalHTML(m);
  return '';
}
function renderOverlay(animate = true) {
  const root = overlayRootEl();
  if (!root) return;
  let html = '';
  if (state.modal) html = modalHTML(state.modal);
  else if (state.ui.drawerChar) html = drawerHTML(state.ui.drawerChar);
  if (html && !animate) html = html.replace('class="overlay', 'class="overlay no-anim');
  root.innerHTML = html;
  if (state.modal && state.modal.type === 'import') wireDropzone();
}
function closeModal() { state.modal = null; renderOverlay(); }
function closeOverlay() {
  state.modal = null; state.ui.drawerChar = null; state.ui.genBusy = null; renderOverlay();
}

function importModalHTML(m) {
  return `<div class="overlay" data-action="overlay-click">
    <div class="modal" role="dialog" aria-modal="true" aria-label="导入参考书">
      <div class="modal-head"><div><h2 class="modal-title">导入参考书</h2><p class="modal-sub">导入你喜欢的小说，DeepFin 会读懂它的文风与情节偏好。</p></div><button type="button" class="icon-btn" data-action="close-overlay" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body">
        <label class="dropzone" id="dropzone" for="importFile">
          <span class="drop-ic">${icon('upload')}</span>
          <span class="drop-title">把文件拖到这里，或点击选择文件</span>
          <span class="drop-sub">支持 TXT / EPUB / DOCX / PDF；选择后会自动解析并导入（演示）</span>
          <span class="format-row"><span class="tag">TXT</span><span class="tag">EPUB</span><span class="tag">DOCX</span><span class="tag">PDF</span></span>
          <input type="file" id="importFile" accept=".txt,.epub,.docx,.pdf,text/plain,application/pdf" hidden data-change="import-file">
        </label>
        ${m.file ? `<div class="file-picked">${icon('file')}<span class="grow">${esc(m.file)}</span><span class="tiny muted">${m.parsing ? '正在解析并生成章节预览…' : '已选择'}</span></div>${m.parsing ? `<div class="progress"><i style="width:100%;transition:width .9s linear;animation:pulseDot 1s infinite"></i></div>` : ''}` : ''}
        <div class="modal-note" style="text-align:center">文件只在本机解析，不会上传到任何服务器；导入后先显示为“待分析”，分析完成才会生成口味报告。</div>
      </div>
      <div class="modal-foot" style="justify-content:space-between"><button type="button" class="btn ghost" data-action="close-overlay">取消</button><button type="button" class="btn secondary" data-action="import-demo">${icon('sparkles')} 用示例文件演示</button></div>
    </div>
  </div>`;
}

function workModalHTML(m) {
  const d = m.draft;
  const doneBooks = state.books.filter(b => b.status === 'done');
  const tasteOpts = [{ id: 'global', label: '全局画像 · 我的口味' }].concat(doneBooks.map(b => ({ id: String(b.id), label: `《${b.title}》的口味` })));
  const words = [2000, 2500, 2800, 3200, 4000];
  return `<form id="modalForm" data-form="work" class="modal wide" role="dialog" aria-modal="true" aria-label="新建作品" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">新建作品</h2><p class="modal-sub">先定下名字、口味与写法，进入创作台后都可以随时调整。参考书和作品分开收录。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="form-row">
        <div class="field"><label class="f-label" for="wmTitle">作品名 <span class="opt">必填</span></label><input id="wmTitle" class="input" data-bind="modal.draft.title" value="${esc(d.title)}" placeholder="例如：雾港来信" maxlength="30"></div>
        <div class="field"><label class="f-label">每章字数</label><div class="seg accent" role="group" aria-label="每章字数" style="height:38px;padding:3px;display:flex">${words.map(n => `<button type="button" class="${Number(d.wordsPerChapter) === n ? 'active' : ''}" data-action="wm-words" data-value="${n}" style="flex:1;padding:0 4px">${n}</button>`).join('')}</div></div>
      </div>
      <div class="field"><label class="f-label" for="wmInsp">一句话灵感 <span class="opt">选填，之后可改</span></label><textarea id="wmInsp" class="input" rows="2" data-bind="modal.draft.inspiration" placeholder="例如：一封寄不到的信，让两个多年未见的人在雾港重逢。">${esc(d.inspiration)}</textarea></div>
      <div class="field">
        <label class="f-label">口味档案 <span class="opt">可多选 · 已选 ${d.tasteIds.length} 项</span></label>
        <div class="taste-pick">${tasteOpts.map(o => { const sel = d.tasteIds.includes(o.id) || d.tasteIds.includes(Number(o.id)); return `<button type="button" class="pick-chip ${sel ? 'selected' : ''}" data-action="wm-taste" data-id="${o.id}">${sel ? icon('check') : icon('plus')} ${esc(o.label)}</button>`; }).join('')}</div>
        <div class="modal-note">AI 写的时候会同时参考选中的口味档案；选「全局画像」会带上你在「我的口味」里的整体偏好。之后也可以修改。</div>
      </div>
      <div class="field"><label class="f-label">写作模式 <span class="opt">二选一，之后可在创作台切换</span></label>
        <div class="choice-grid">
          <button type="button" class="choice-card ${d.mode === 'original' ? 'selected' : ''}" data-action="wm-mode" data-value="original" aria-pressed="${d.mode === 'original'}"><span class="choice-title">原创参照</span><span class="choice-desc">借参考书的文风与情节描写方式，写一个全新的故事。</span></button>
          <button type="button" class="choice-card ${d.mode === 'fanfic' ? 'selected' : ''}" data-action="wm-mode" data-value="fanfic" aria-pressed="${d.mode === 'fanfic'}"><span class="choice-title">同人续写 · 改写</span><span class="choice-desc">沿用原书人物设定与世界观，续写或改写故事。</span></button>
        </div>
      </div>
      <div class="field"><label class="f-label">创作节奏 <span class="opt">二选一，之后可在创作台切换</span></label>
        <div class="choice-grid">
          <button type="button" class="choice-card ${d.rhythm === 'collab' ? 'selected' : ''}" data-action="wm-rhythm" data-value="collab" aria-pressed="${d.rhythm === 'collab'}"><span class="choice-title">人机协作</span><span class="choice-desc">AI 每一步先给方案，等你确认再往下写。</span></button>
          <button type="button" class="choice-card ${d.rhythm === 'auto' ? 'selected' : ''}" data-action="wm-rhythm" data-value="auto" aria-pressed="${d.rhythm === 'auto'}"><span class="choice-title">全自动连写</span><span class="choice-desc">按大纲连续写作，你只在关键处把关，可随时暂停。</span></button>
        </div>
      </div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('arrow-right')} 开始创作</button></div>
  </form>`;
}

function personaPreviewInner(d) {
  const nm = String(d.name || '').trim() || '鱼';
  const ex = String(d.example || '').trim();
  return `<span class="tone-av">${esc(nm.slice(0, 1))}</span><div class="mini-bubble">${esc(ex || '（在这里输入示例语气，会即时预览成气泡）')}</div>`;
}
function personaModalHTML(m) {
  const d = m.draft; const editing = !!d.id;
  return `<form id="modalForm" data-form="persona" class="modal" role="dialog" aria-modal="true" aria-label="${editing ? '编辑人设' : '新增人设'}" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">${editing ? '编辑人设' : '新增人设'}</h2><p class="modal-sub">人设只影响 AI 的说话口吻，不会改变分析结果和写作内容。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label class="f-label" for="pmName">人设名 <span class="opt">必填</span></label><input id="pmName" class="input" data-bind="modal.draft.name" value="${esc(d.name)}" placeholder="例如：娇羞女仆大肥鱼" maxlength="20"></div>
      <div class="field"><label class="f-label" for="pmDesc">口吻描述</label><textarea id="pmDesc" class="input" rows="2" data-bind="modal.draft.desc" placeholder="用一两句话描述说话方式、称呼和习惯。">${esc(d.desc)}</textarea></div>
      <div class="field"><label class="f-label" for="pmExample">示例语气</label><textarea id="pmExample" class="input" rows="3" data-bind="modal.draft.example" data-preview="persona" placeholder="写一句最能代表这个口吻的话，会即时预览成气泡。">${esc(d.example)}</textarea></div>
      <div class="field"><label class="f-label">示例语气预览</label><div class="persona-preview" id="personaPreview">${personaPreviewInner(d)}</div></div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('check')} 保存人设</button></div>
  </form>`;
}

function supplementModalHTML(m) {
  const book = state.books.find(b => b.id === m.bookId) || { title: '' };
  return `<form id="modalForm" data-form="supplement" class="modal" role="dialog" aria-modal="true" aria-label="补充说明" autocomplete="off">
    <div class="modal-head"><div><h2 class="modal-title">补充说明</h2><p class="modal-sub">《${esc(book.title)}》· 告诉 AI 分析这本书时要额外注意什么。</p></div><button type="button" class="icon-btn" data-action="close-modal" aria-label="关闭">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><label class="f-label" for="noteInput">我的补充说明 <span class="opt">可留空</span></label><textarea id="noteInput" class="input" rows="5" data-bind="modal.draft" placeholder="例如：分析时请特别留意对白里的潜台词，不需要参考感情线。">${esc(m.draft || '')}</textarea></div>
      <div class="modal-note">补充说明的优先级高于「我的口味」全局画像；保存后，下次分析这本书时会优先参考它。</div>
    </div>
    <div class="modal-foot"><button type="button" class="btn ghost" data-action="close-modal">取消</button><button type="submit" class="btn primary">${icon('check')} 保存补充</button></div>
  </form>`;
}

function drawerHTML(charId) {
  const c = CAST_LIBRARY[charId];
  if (!c) return '';
  const busy = state.ui.genBusy === charId;
  const portrait = c.customImage
    ? `<img src="${c.customImage}" alt="${esc(c.name)} 的本地形象图">`
    : c.generated
      ? avatarSvg(charId, 138)
      : `<div class="portrait-empty">${icon('image')}<span>还没有形象图<br>可以生成一张，或上传本地图片</span></div>`;
  const caption = c.customImage ? `本地图片 · ${esc(c.customImageName || '')}` : c.generated ? 'AI 形象图 · 演示' : '形象图待生成';
  return `<div class="overlay drawer-overlay" data-action="overlay-click">
    <aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(c.name)} 人物详情">
      <div class="drawer-head">
        <div class="row top gap-12">
          ${avatarSvg(charId, 56)}
          <div class="col">
            <div class="row wrap gap-6"><h3 style="font-size:18px;font-weight:700;line-height:1.3">${esc(c.name)}</h3><span class="tag accent">${esc(c.role)}</span></div>
            <div class="row wrap gap-6" style="margin-top:6px">${c.tags.map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
          </div>
        </div>
        <button type="button" class="icon-btn" data-action="close-overlay" aria-label="关闭人物详情">${icon('x')}</button>
      </div>
      <div class="drawer-body">
        <section class="drawer-section"><h4>人物小传</h4><p>${esc(c.desc)}</p></section>
        <section class="drawer-section"><h4>出场情节</h4><ul class="scene-list">${c.scenes.map(s => `<li>${esc(s)}</li>`).join('')}</ul></section>
        <section class="drawer-section">
          <h4>形象图</h4>
          <div class="portrait-box ${c.customImage ? '' : (c.generated ? 'generated' : '')}">
            ${portrait}
            <span class="portrait-caption">${caption}</span>
          </div>
          <div class="portrait-actions">
            <button type="button" class="btn soft sm" data-action="gen-portrait" data-id="${esc(charId)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> 正在生成…' : `${icon('sparkles')} ${c.generated ? '重新生成形象图' : '生成形象图'}`}</button>
            <label class="btn secondary sm" style="cursor:pointer">${icon('upload')} 上传本地图片<input type="file" accept="image/*" hidden data-change="char-upload" data-id="${esc(charId)}"></label>
          </div>
          <div class="set-hint" style="margin-top:7px;padding-top:0">演示：生成与上传都只在本机模拟，不会发起网络请求；上传的图片只会显示在当前浏览器里。</div>
        </section>
        <section class="drawer-section"><div class="drawer-meta"><div class="row top"><span class="tag accent" style="flex:none">隐藏设定</span><span class="small muted" style="line-height:1.65">${esc(c.secret)}</span></div></div></section>
      </div>
    </aside>
  </div>`;
}
