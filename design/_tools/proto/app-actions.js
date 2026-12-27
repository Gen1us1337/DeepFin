/* ============================================================
   DeepFin 交互原型 · 行为层（全部为本地 mock）
   ============================================================ */

/* ---------------- 轻提示 ---------------- */
function toast(msg, kind = 'info') {
  const root = document.getElementById('toastRoot');
  if (!root) return;
  const el = document.createElement('div');
  el.className = 'toast';
  const ic = kind === 'ok' ? 'check' : kind === 'warn' ? 'info' : 'sparkles';
  el.innerHTML = `${icon(ic)}<span>${esc(msg)}</span>`;
  root.appendChild(el);
  while (root.children.length > 3) root.firstElementChild.remove();
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 260); }, 2600);
}

/* ---------------- 视图渲染 ---------------- */
function scrollChat() {
  const el = document.getElementById('chatScroll');
  if (el) el.scrollTop = el.scrollHeight;
}
function renderView() {
  const view = document.getElementById('view');
  const main = document.getElementById('main');
  if (!view) return;
  const isDesk = state.route.indexOf('/work/') === 0;
  if (main) main.classList.toggle('desk-mode', isDesk);
  if (isDesk) {
    const work = currentWork();
    if (!work) { view.innerHTML = notFoundHTML('作品'); return; }
    ensureAuto(work);
    view.innerHTML = deskHTML(work);
    scrollChat();
    if (state.auto && state.auto.workId === work.id && state.auto.active && !state.auto.paused && !state.auto.done && !state.auto.timer) startAutoTimer();
    return;
  }
  if (state.route === '/library') view.innerHTML = libraryHTML();
  else if (state.route.indexOf('/book/') === 0) {
    const book = currentBook();
    view.innerHTML = book ? reportHTML(book) : notFoundHTML('参考书');
  } else if (state.route === '/taste') view.innerHTML = tasteHTML();
  else if (state.route === '/works') view.innerHTML = worksHTML();
  else if (state.route === '/settings') view.innerHTML = settingsHTML();
  else view.innerHTML = libraryHTML();
}
function renderAllKeepScroll() {
  renderSidebar();
  renderViewKeepScroll();
}

/* ---------------- 口味分析（本地模拟） ---------------- */
function makeImportReport(book) {
  const title = book.title;
  return {
    portrait: `你被《${title}》里克制的叙事和细水长流的人物关系打动，喜欢在平常日子里看见命运的分量。`,
    keywords: ['克制', '生活流', '人物关系', '成长'],
    dims: [
      { key: 'style', title: '文风', icon: 'pen', desc: '平实细腻，句子像生活本身一样自然。', tags: ['平实', '细腻', '生活流'], points: ['少用修辞，靠具体的动作和物件落地情绪。', '对白有生活气，不喊口号。'] },
      { key: 'structure', title: '结构', icon: 'list', desc: '时间跨度长，前后呼应，不急着给答案。', tags: ['时间跨度', '前后呼应', '慢热'], points: ['用季节和地点变化标记人物成长。', '前面埋下的小物件，会在后半程回来。'] },
      { key: 'content', title: '内容', icon: 'sparkles', desc: '普通人的选择与关系，胜过戏剧化的冲突。', tags: ['成长', '关系', '群像'], points: ['喜欢看普通人如何做选择，而不是看爽点。', '配角各有各的难处，不脸谱化。'] },
      { key: 'taboo', title: '雷点', icon: 'shield', desc: '不喜欢悬浮和说教。', tags: ['忌狗血', '忌说教', '忌悬浮'], points: ['不要为了冲突强行制造误会。', '不要在结尾总结人生道理。'] }
    ],
    quotes: [
      { text: '「故事真正开始的地方，往往只是一个寻常的清晨。」', src: `《${title}》· 第 1 章` },
      { text: '「有些答案要等到很久以后，才听得懂当时的问题。」', src: `《${title}》· 第 2 章` }
    ]
  };
}
function attachReport(book) {
  if (book.report) { book.summary = book.report.portrait; return; }
  if (book.id === 4 && REPORTS[4]) book.report = clone(REPORTS[4]);
  else book.report = makeImportReport(book);
  book.summary = book.report.portrait;
  if (!book.sampled) book.sampled = book.id === 4 ? 12 : 6;
}
function analysisProgressStep(p) { return analysisStage(p).step; }
function updateAnalysisDom() {
  const a = state.analysis;
  if (!a) return;
  const p = Math.round(a.progress);
  const st = analysisStage(p);
  const fill = document.getElementById('anFill'); if (fill) fill.style.width = p + '%';
  const pct = document.getElementById('anPct'); if (pct) pct.textContent = p + '%';
  const stage = document.getElementById('anStage'); if (stage) stage.textContent = st.stage;
  const sub = document.getElementById('anSub'); if (sub) sub.textContent = st.sub;
  $$('.an-step').forEach(el => {
    const i = Number(el.dataset.step);
    el.classList.toggle('done', i < st.step || p >= 100);
    el.classList.toggle('active', i === st.step && p < 100);
  });
}
function startAnalysis(bookId) {
  const book = state.books.find(b => b.id === Number(bookId));
  if (!book) return;
  if (state.analysis) { toast('正在分析中，请稍等片刻'); return; }
  state.analysis = { bookId: book.id, progress: 0, timer: null };
  renderView();
  const main = document.getElementById('main');
  if (main && !main.classList.contains('desk-mode')) main.scrollTop = 0;
  updateAnalysisDom();
  state.analysis.timer = setInterval(() => {
    const a = state.analysis;
    if (!a) return;
    a.progress = Math.min(100, a.progress + 1.7 + Math.random() * 2.2);
    updateAnalysisDom();
    if (a.progress >= 100) finishAnalysis();
  }, 120);
  toast(`开始分析《${book.title}》…`, 'info');
}
function finishAnalysis() {
  const a = state.analysis;
  if (!a) return;
  clearInterval(a.timer);
  const bookId = a.bookId;
  state.analysis = null;
  const book = state.books.find(b => b.id === bookId);
  if (!book) return;
  attachReport(book);
  book.status = 'done';
  book.lastAnalyzed = '刚刚';
  book.analysisCount = (book.analysisCount || 0) + 1;
  if (!book.sampled) book.sampled = book.id === 4 ? 12 : 6;
  if (state.route === '/book/' + book.id) {
    renderSidebar();
    renderView();
    toast(`《${book.title}》分析完成，口味报告已更新`, 'ok');
  }
}

/* ---------------- 口味报告：补充说明 / 章节展开 / 复制 ---------------- */
function openNoteModal(bookId) {
  const book = state.books.find(b => b.id === Number(bookId));
  if (!book) return;
  state.modal = { type: 'supplement', bookId: book.id, draft: book.note || '' };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('noteInput'); if (el) el.focus(); }, 60);
}
function saveNote() {
  if (!state.modal || state.modal.type !== 'supplement') return;
  const book = state.books.find(b => b.id === state.modal.bookId);
  if (!book) return;
  const val = String(state.modal.draft || '').trim();
  book.note = val;
  book.noteUpdated = val ? '刚刚' : '';
  state.modal = null;
  renderOverlay();
  renderViewKeepScroll();
  toast(val ? '补充说明已保存，下次分析会优先参考' : '补充说明已清空', 'ok');
}
function toggleChapter(key) {
  const open = !state.ui.openChapters[key];
  state.ui.openChapters[key] = open;
  const btn = document.querySelector(`[data-action="toggle-chapter"][data-key="${key}"]`);
  if (btn) btn.setAttribute('aria-expanded', String(open));
  const txt = document.querySelector(`[data-ch-text="${key}"]`);
  if (txt) txt.hidden = !open;
  const tag = document.querySelector(`[data-ch-tag="${key}"]`);
  if (tag) tag.textContent = open ? '收起' : '试读';
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.left = '-9999px'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.focus(); ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
}
function copyText(text) {
  const done = () => toast('已复制到剪贴板', 'ok');
  try {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => { fallbackCopy(text); done(); });
    } else { fallbackCopy(text); done(); }
  } catch (e) { fallbackCopy(text); done(); }
}

/* ---------------- 我的口味 ---------------- */
function saveTasteNote() {
  const val = String(state.tasteNoteDraft != null ? state.tasteNoteDraft : '').trim();
  state.tasteNote = val;
  state.tasteNoteDraft = val;
  state.tasteSavedAt = val ? '刚刚' : '';
  renderViewKeepScroll();
  toast(val ? '已保存你的补充，之后分析新书会优先参考' : '已清空补充说明', 'ok');
}
function clearTasteNote() {
  state.tasteNote = ''; state.tasteNoteDraft = ''; state.tasteSavedAt = '';
  renderViewKeepScroll();
  toast('已清空补充说明');
}
function refreshTaste(btn) {
  if (state.ui.tasteBusy) return;
  state.ui.tasteBusy = true;
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner" style="width:14px;height:14px;border-width:2px"></span> 归纳中…`; }
  setTimeout(() => {
    state.ui.tasteBusy = false;
    state.tasteRefreshedAt = '刚刚';
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = `${icon('refresh')} 重新归纳`; }
    const el = document.getElementById('tasteRefreshedAt'); if (el) el.textContent = '刚刚';
    const n = state.books.filter(b => b.status === 'done').length;
    toast(`已根据 ${n} 本已分析的参考书更新全局画像（演示）`, 'ok');
  }, 1000);
}

/* ---------------- 参考书导入（本地模拟） ---------------- */
function openImportModal() {
  state.modal = { type: 'import', file: null, parsing: false };
  renderOverlay();
}
function wireDropzone() {
  const dz = document.getElementById('dropzone');
  if (!dz) return;
  ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add('drag'); }));
  ['dragleave', 'dragend'].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove('drag'); }));
  dz.addEventListener('drop', e => {
    e.preventDefault(); dz.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) startImport(f.name); else toast('没有识别到文件，请再试一次', 'warn');
  });
}
function titleFromFile(name) {
  let s = String(name || '').replace(/^.*[\\\/]/, '').replace(/\.[^.]+$/, '').trim();
  if (!s) s = '未命名参考书';
  return s.slice(0, 24);
}
function makeImportedBook(title) {
  const id = state.books.reduce((m, b) => Math.max(m, b.id), 0) + 1;
  const covers = [2, 5, 6, 7, 4, 1];
  const cover = covers[state.books.length % covers.length];
  return {
    id, title, author: '待识别', words: '待统计', chapters: 0, genre: '导入文件', tags: ['待分析'],
    status: 'pending', lastAnalyzed: null, sampled: 0, cover, summary: '', note: '', noteUpdated: '', analysisCount: 0, report: null,
    chapterPreviews: [
      { title: '第一章', text: `《${title}》的开篇从一个寻常的清晨写起，人物尚不知道，命运已经悄悄改了方向。` },
      { title: '第二章', text: '第二章里，一个看似无关的细节再次出现，把故事推向下一段选择。' }
    ]
  };
}
function startImport(name) {
  if (!state.modal || state.modal.type !== 'import') return;
  state.modal.file = name;
  state.modal.parsing = true;
  state._importToken = (state._importToken || 0) + 1;
  const token = state._importToken;
  renderOverlay(false);
  setTimeout(() => {
    if (!state.modal || state.modal.type !== 'import' || state._importToken !== token || !state.modal.parsing) return;
    finishImport(name);
  }, 900);
}
function finishImport(name) {
  const title = titleFromFile(name);
  const nb = makeImportedBook(title);
  state.books.push(nb);
  state.modal = null;
  state._importToken = (state._importToken || 0) + 1;
  renderOverlay();
  state.libraryFilter = 'all';
  if (state.route === '/library') { renderAllKeepScroll(); const main = document.getElementById('main'); if (main) main.scrollTop = 0; }
  else { navigate('/library'); }
  toast(`已导入《${title}》，共 2 章示例内容，可点击「开始分析」`, 'ok');
}

/* ---------------- 新建作品 / 口味档案 / 进入创作 ---------------- */
function openWorkModal(opts = {}) {
  const pre = opts.prefill || {};
  state.modal = {
    type: 'work',
    draft: {
      title: pre.title || '', inspiration: pre.inspiration || '',
      tasteIds: pre.tasteIds && pre.tasteIds.length ? pre.tasteIds.slice() : ['global'],
      mode: pre.mode || 'original', rhythm: pre.rhythm || 'collab', wordsPerChapter: pre.wordsPerChapter || 2800
    }
  };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('wmTitle'); if (el) el.focus(); }, 60);
}
function toggleWorkTaste(id) {
  if (!state.modal || state.modal.type !== 'work') return;
  const d = state.modal.draft;
  const key = String(id);
  const at = d.tasteIds.findIndex(x => String(x) === key);
  if (at >= 0) d.tasteIds.splice(at, 1); else d.tasteIds.push(key);
  renderOverlay(false);
}
function setWorkDraft(field, value) {
  if (!state.modal || state.modal.type !== 'work') return;
  state.modal.draft[field] = value;
  renderOverlay(false);
}
function saveNewWork() {
  if (!state.modal || state.modal.type !== 'work') return;
  const d = state.modal.draft;
  const title = String(d.title || '').trim();
  if (!title) {
    toast('先给作品起个名字吧', 'warn');
    const el = document.getElementById('wmTitle'); if (el) el.focus();
    return;
  }
  const id = state.works.reduce((m, w) => Math.max(m, w.id), 0) + 1;
  const covers = [5, 6, 7, 2, 3, 4];
  const tasteIds = d.tasteIds.map(x => String(x) === 'global' ? 'global' : Number(x));
  const work = {
    id, title,
    inspiration: String(d.inspiration || '').trim(),
    mode: d.mode === 'fanfic' ? 'fanfic' : 'original',
    rhythm: d.rhythm === 'auto' ? 'auto' : 'collab',
    wordsPerChapter: Number(d.wordsPerChapter) || 2800,
    chaptersDone: 0, chaptersTotal: 8, updated: '刚刚',
    cover: covers[state.works.length % covers.length],
    tasteIds, cast: [], outline: [], bible: null, fanbookId: null,
    chat: [{ role: 'ai', text: `《${title}》已经建好啦。先告诉我你想写一个怎样的开场？也可以点下面的快捷指令，让我先写一版草稿。` }]
  };
  if (work.mode === 'fanfic') { const fb = tasteIds.find(x => typeof x === 'number'); work.fanbookId = fb || null; }
  state.works.push(work);
  state.modal = null;
  renderOverlay();
  navigate('/work/' + id);
  toast(`已创建《${title}》，开始创作吧`, 'ok');
}
function seedWork(work) {
  if (!work) return;
  work.cast = ['linwan', 'zhouxubai', 'guchaosheng'].slice();
  work.outline = [
    { volume: '第一卷 启程', chapters: [
      { no: 1, title: '开场', summary: '用一个具体的场景介绍主角与处境。', status: 'todo' },
      { no: 2, title: '相遇', summary: '第二个关键人物登场，抛出一个问题。', status: 'todo' }
    ] },
    { volume: '第二卷 回声', chapters: [
      { no: 3, title: '转折', summary: '原有信息被推翻，主角不得不做出选择。', status: 'todo' },
      { no: 4, title: '回声', summary: '前面的伏笔回响，给这一卷一个收束。', status: 'todo' }
    ] }
  ];
  work.bible = clone(WORK1_BIBLE);
  renderView();
  scrollChat();
  toast('已生成示例人物、大纲与故事圣经（演示）', 'ok');
}

/* ---------------- 聊天 / 快捷指令 / 模式切换 ---------------- */
function switchWorkMode(value) {
  const work = currentWork();
  if (!work || work.mode === value) return;
  work.mode = value === 'fanfic' ? 'fanfic' : 'original';
  if (work.mode === 'fanfic' && !work.fanbookId) {
    const fromTaste = (work.tasteIds || []).find(x => typeof x === 'number');
    const fb = state.books.find(b => b.id === fromTaste) || state.books.find(b => b.status === 'done') || state.books[0];
    work.fanbookId = fb ? fb.id : null;
  }
  renderView();
  scrollChat();
  toast(work.mode === 'fanfic' ? '已切到同人续写·改写：沿用原书人物设定与世界观，续写或改写故事' : '已切到原创参照：借参考书的文风与情节描写方式，写一个全新的故事', 'info');
}
function nextTodo(work) {
  if (!work.outline) return null;
  for (const vol of work.outline) {
    for (const c of vol.chapters) {
      if (c.status === 'todo') return { no: c.no, title: c.title, chapter: c };
    }
  }
  return null;
}
function nextChapterNo(work) {
  let max = 0;
  (work.outline || []).forEach(v => v.chapters.forEach(c => { if (c.no > max) max = c.no; }));
  return max + 1;
}
function autoTarget(work) {
  const t = nextTodo(work);
  return t || { no: nextChapterNo(work), title: '新的一章', chapter: null };
}
function ensureAuto(work) {
  if (work.rhythm !== 'auto') { if (state.auto && state.auto.workId === work.id) state.auto = null; return; }
  if (!state.auto || state.auto.workId !== work.id) {
    state.auto = { workId: work.id, active: false, paused: true, done: false, progress: 34, target: autoTarget(work), timer: null };
  } else if (!state.auto.target) {
    state.auto.target = autoTarget(work);
  }
}
function startAutoTimer() {
  const a = state.auto;
  if (!a || a.done || a.paused || a.timer) return;
  a.active = true;
  a.timer = setInterval(() => {
    const cur = state.auto;
    if (!cur || !cur.active || cur.paused || cur.done) return;
    cur.progress = Math.min(100, cur.progress + 1.8);
    updateAutoDom();
    if (cur.progress >= 100) finishAuto();
  }, 300);
}
function updateAutoDom() {
  const a = state.auto;
  if (!a) return;
  const bar = document.getElementById('autoBar');
  if (!bar) return;
  const target = a.target || { no: 1, title: '新的一章' };
  const pct = Math.round(a.progress || 0);
  const done = !!a.done;
  const paused = !!a.paused && !done;
  bar.classList.toggle('paused', paused);
  bar.classList.toggle('done', done);
  const ic = document.getElementById('autoIc'); if (ic) ic.innerHTML = icon(done ? 'check' : paused ? 'play' : 'pause');
  const title = document.getElementById('autoTitle');
  if (title) title.textContent = done ? `全自动连写已完成 · 第 ${target.no} 章 ${target.title} 已写入草稿` : paused ? `已暂停 · 第 ${target.no} 章 ${target.title}` : `全自动连写中 · 第 ${target.no} 章 ${target.title}`;
  const sub = document.getElementById('autoSub');
  if (sub) sub.textContent = done ? '进度 100% · 可点「再演示一次」重新观看，或切回人机协作继续打磨' : paused ? `进度 ${pct}% · 点击「继续连写」接着写` : `进度 ${pct}% · 完成后自动写入草稿`;
  const pctEl = document.getElementById('autoPct'); if (pctEl) pctEl.textContent = pct + '%';
  const fill = document.getElementById('autoFill'); if (fill) fill.style.width = pct + '%';
  const btn = document.getElementById('autoBtn');
  if (btn) btn.innerHTML = done ? `${icon('refresh')} 再演示一次` : paused ? `${icon('play')} 继续连写` : `${icon('pause')} 暂停`;
}
function finishAuto() {
  const a = state.auto;
  if (!a) return;
  if (a.timer) { clearInterval(a.timer); a.timer = null; }
  a.active = false; a.paused = false; a.progress = 100; a.done = true;
  const work = state.works.find(w => w.id === a.workId);
  let displayTitle = '新的一章';
  if (work) {
    const target = a.target || autoTarget(work);
    displayTitle = `第 ${target.no} 章 ${target.title}`;
    const isFantasy = work.id === 2 || (work.cast || []).includes('aidelian');
    const excerpt = isFantasy
      ? '北境的雪落在王城的钟楼上。瑟琳娜拆开信，只看了一眼落款，就把火漆按灭在烛台里。'
      : '潮水退去以后，那枚磁带还留在石阶上。林晚把它捡起来，听见里面传来第二个人敲击桌面的声音。';
    work.chat.push({
      role: 'ai',
      text: `全自动连写完成：我按大纲写完并校对了这一章，已经把草稿写入「${displayTitle}」。你可以点开右侧大纲查看进度，或切回人机协作继续打磨。`,
      draft: { title: `新章节草稿 · ${displayTitle}`, excerpt, words: Math.max(1200, (work.wordsPerChapter || 2800) - 140) }
    });
    if (target.chapter) target.chapter.status = 'done';
    work.chaptersDone = Math.min(work.chaptersTotal || 12, (work.chaptersDone || 0) + 1);
    work.updated = '刚刚';
  }
  if (state.route === '/work/' + a.workId) {
    renderView(); scrollChat();
    toast(`全自动连写完成：${displayTitle} 已写入草稿`, 'ok');
  } else {
    toast('全自动连写完成（演示）', 'ok');
  }
}
function autoMain() {
  const a = state.auto;
  const work = currentWork();
  if (!a || !work) return;
  if (a.done) {
    a.done = false; a.paused = false; a.active = true; a.progress = 6; a.target = autoTarget(work);
    renderView(); scrollChat();
    toast('开始新一轮全自动连写演示');
    return;
  }
  if (a.paused) {
    a.paused = false; a.active = true;
    updateAutoDom(); startAutoTimer();
    toast('继续全自动连写');
  } else {
    a.paused = true;
    updateAutoDom();
    toast('已暂停全自动连写，可以随时继续');
  }
}
function switchRhythm(value) {
  const work = currentWork();
  if (!work) return;
  const next = value === 'auto' ? 'auto' : 'collab';
  if (work.rhythm === next) {
    if (next === 'auto' && state.auto && state.auto.done) toast('全自动连写已完成，可点「再演示一次」');
    return;
  }
  if (state.auto && state.auto.timer) { clearInterval(state.auto.timer); state.auto.timer = null; }
  work.rhythm = next;
  if (next === 'auto') {
    state.auto = { workId: work.id, active: true, paused: false, done: false, progress: 6, target: autoTarget(work), timer: null };
    renderView(); scrollChat();
    toast('已切到全自动连写：按大纲连续写作，可随时暂停（已开始演示）');
  } else {
    state.auto = null;
    renderView(); scrollChat();
    toast('已切回人机协作：每一步先给方案，等你确认再写');
  }
}

function buildReply(work, text) {
  const isFantasy = work.id === 2 || (work.cast || []).includes('aidelian');
  const target = nextTodo(work);
  const no = target ? target.no : nextChapterNo(work);
  const title = target ? target.title : '新的一章';
  if (/大纲|下一章|继续写|接着写/.test(text)) {
    const draft = isFantasy
      ? { title: `新章节草稿 · 第 ${no} 章 ${title}`, excerpt: '北境的信使在黎明前抵达。信封上没有任何纹章，只有一枚被火燎过的指印。', words: 560 }
      : { title: `新章节草稿 · 第 ${no} 章 ${title}`, excerpt: '雨停以后，码头空得像一张没写完的信纸。林晚在灯塔下的石阶上，捡到一枚还在发烫的磁带。', words: 520 };
    return { text: `我按大纲把第 ${no} 章《${title}》拆成了三拍：先给一个安静的场面，再放一个不对劲的细节，最后把钩子留在章末。先写第一拍，你看看节奏。`, draft };
  }
  if (/克制|含蓄|别解释|留白/.test(text)) {
    const draft = isFantasy
      ? { title: '修订稿 · 第 6 章 加冕之后', excerpt: '瑟琳娜把徽章递出去，又在半空停了一瞬。「殿下，」她说，「您确定要现在看吗？」', words: 610 }
      : { title: '修订稿 · 第二章 旧灯塔', excerpt: '他把伞往她那边偏了偏，自己半边肩膀湿透了，也没说。', words: 180 };
    return { text: '收到。我把解释删掉了，换成一个动作：他把伞往她那边偏了偏，自己半边肩膀湿透，也没有开口。情绪留在动作里，不点破。', draft };
  }
  if (/反转|意外|转折/.test(text)) {
    const draft = isFantasy
      ? { title: '新章节草稿 · 第 7 章 北境来信', excerpt: '信末的落款不是北境公爵，而是三年前本该死在加冕礼上的那个人。', words: 480 }
      : { title: '新章节草稿 · 第四章 回声', excerpt: '磁带转到最后，多出了一个不属于任何人的声音——它在念林晚的名字。', words: 480 };
    return { text: '好，我在章末放一个小反转：最可信的人其实早就知道真相。把它写成一个动作，不解释，让读者自己回头翻前文。', draft };
  }
  if (/第一人称|视角/.test(text)) {
    const draft = isFantasy
      ? { title: '改写稿 · 第 6 章 加冕之后', excerpt: '我站在书房门外，听见新王把王冠轻轻放在桌上。那一刻我忽然明白，他从未想要那把椅子。', words: 420 }
      : { title: '改写稿 · 第三章 无名信', excerpt: '我站在邮局后门的雨里，把信按在胸口。信很薄，却像压着一整座雾港。', words: 420 };
    return { text: '已把这一段改成第一人称：保留原来的冷色叙述，只把视角收进「我」的感知里。你看这个距离感合不合适？', draft };
  }
  if (/扩写|长一点|800|细节/.test(text)) {
    const draft = isFantasy
      ? { title: '扩写稿 · 第 6 章 加冕之后', excerpt: '宫殿的钟敲过三遍，走廊尽头的窗还亮着。瑟琳娜数着自己的脚步，把每一步都踩得听不见回声。', words: 840 }
      : { title: '扩写稿 · 第三章 无名信', excerpt: '雨把码头洗成一块暗青色的玉。远处的灯塔每十二秒扫过一次，把雨丝照成一根一根落下。', words: 840 };
    return { text: '我把这一段的动作和场景细节展开到约 840 字：保留原句的骨架，只补了两处感官细节和环境声。', draft };
  }
  const clean = String(text).replace(/\s+/g, ' ').slice(0, 28);
  const excerpt = isFantasy
    ? '王冠上的灰烬还没冷透，宫殿的钟已经敲过三遍。瑟琳娜把那枚旧徽章压在掌心，直到它硌出红痕。'
    : '雨把码头洗成一块暗青色的玉。林晚把信按在胸口，听见迟来的船笛穿过雾。';
  return { text: `明白了，我把你的要求记进了这一章：「${clean}」。先给出一版约 480 字的草稿，你可以在右侧大纲里查看进度。`, draft: { title: `新章节草稿 · 第 ${no} 章`, excerpt, words: 480 } };
}
function sendMessage(raw, opts = {}) {
  const work = currentWork();
  if (!work) return;
  const text = String(raw || '').trim();
  if (!text) return;
  if (state.writing) { toast('AI 正在书写中，稍等一下'); return; }
  work.chat.push({ role: 'user', text });
  work.updated = '刚刚';
  state.writing = { workId: work.id, timer: null };
  renderView();
  scrollChat();
  if (opts.fromComposer) { const inp = document.getElementById('chatInput'); if (inp) inp.focus({ preventScroll: true }); }
  state.writing.timer = setTimeout(() => {
    const target = state.works.find(w => w.id === work.id);
    state.writing = null;
    if (!target) return;
    const reply = buildReply(target, text);
    target.chat.push({ role: 'ai', text: reply.text, draft: reply.draft });
    target.updated = '刚刚';
    if (state.route === '/work/' + target.id) {
      renderView(); scrollChat();
      if (opts.fromComposer) { const inp = document.getElementById('chatInput'); if (inp && !inp.disabled) inp.focus({ preventScroll: true }); }
      if (reply.draft) toast('草稿已写入：' + reply.draft.title, 'ok');
    }
  }, 950);
}

/* ---------------- 人物图鉴：抽屉 / 形象图 ---------------- */
function genPortrait(charId) {
  const c = CAST_LIBRARY[charId];
  if (!c) return;
  if (state.ui.genBusy) { toast('正在生成中，请稍等…'); return; }
  state.ui.genBusy = charId;
  if (state.ui.drawerChar === charId) renderOverlay(false);
  setTimeout(() => {
    state.ui.genBusy = null;
    c.generated = true;
    if (state.ui.drawerChar === charId) renderOverlay(false);
    toast(`已为「${c.name}」生成形象图（演示）`, 'ok');
  }, 1000);
}
function handleCharUpload(charId, file) {
  const c = CAST_LIBRARY[charId];
  if (!c || !file) return;
  if (file.type && file.type.indexOf('image/') === 0) {
    const reader = new FileReader();
    reader.onload = () => {
      c.customImage = reader.result;
      c.customImageName = file.name;
      c.generated = false;
      if (state.ui.drawerChar === charId) renderOverlay(false);
      toast(`已载入本地图片「${file.name}」（仅保存在本机，演示）`, 'ok');
    };
    reader.onerror = () => toast('图片读取失败，请换一张试试', 'warn');
    reader.readAsDataURL(file);
  } else {
    c.customImage = null;
    c.customImageName = file.name;
    if (state.ui.drawerChar === charId) renderOverlay(false);
    toast(`已选择文件「${file.name}」（演示：仅记录文件名）`);
  }
}

/* ---------------- 人设 / 口吻 / 模型 API（本地模拟） ---------------- */
function openPersonaModal(id) {
  const p = id ? state.personas.find(x => x.id === id) : null;
  if (p && p.builtin) { toast('内置人设不可编辑，可以新增一个自己的人设', 'warn'); return; }
  state.modal = { type: 'persona', draft: p ? { id: p.id, name: p.name, desc: p.desc, example: p.example } : { id: null, name: '', desc: '', example: '' } };
  renderOverlay();
  setTimeout(() => { const el = document.getElementById('pmName'); if (el) el.focus(); }, 60);
}
function updatePersonaPreview() {
  if (!state.modal || state.modal.type !== 'persona') return;
  const box = document.getElementById('personaPreview');
  if (box) box.innerHTML = personaPreviewInner(state.modal.draft);
}
function savePersona() {
  if (!state.modal || state.modal.type !== 'persona') return;
  const d = state.modal.draft;
  const name = String(d.name || '').trim();
  if (!name) { toast('先给人设起个名字吧', 'warn'); const el = document.getElementById('pmName'); if (el) el.focus(); return; }
  const desc = String(d.desc || '').trim();
  const example = String(d.example || '').trim();
  if (d.id) {
    const p = state.personas.find(x => x.id === d.id);
    if (p) { p.name = name; p.desc = desc; p.example = example; }
    toast(`已更新人设「${name}」`, 'ok');
  } else {
    state.personas.push({ id: 'p' + Date.now(), name, desc, example, builtin: false });
    toast(`已新增人设「${name}」`, 'ok');
  }
  state.modal = null;
  renderOverlay();
  renderViewKeepScroll();
}
function deletePersona(id) {
  const p = state.personas.find(x => x.id === id);
  if (!p) return;
  if (p.builtin) { toast('内置人设不可删除', 'warn'); return; }
  state.personas = state.personas.filter(x => x.id !== id);
  ['report', 'chat'].forEach(k => { if (state.settings.tones[k].personaId === id) state.settings.tones[k].personaId = 'default'; });
  renderViewKeepScroll();
  toast(`已删除人设「${p.name}」，相关口吻已回到默认编辑`, 'ok');
}
function syncToneUI(key) {
  const row = document.getElementById('tone-' + key);
  if (!row) return;
  const t = state.settings.tones[key];
  const sw = row.querySelector('.switch');
  if (sw) { sw.classList.toggle('on', t.enabled); sw.setAttribute('aria-checked', String(t.enabled)); }
  const sel = row.querySelector('select');
  if (sel) { sel.disabled = !t.enabled; sel.value = t.personaId; if (!sel.value) sel.selectedIndex = 0; }
  const prev = row.querySelector('.tone-preview');
  if (prev) prev.innerHTML = tonePreviewHTML(key);
}
function toggleTone(key) {
  const t = state.settings.tones[key];
  if (!t) return;
  t.enabled = !t.enabled;
  if (t.enabled && !state.personas.some(p => p.id === t.personaId)) t.personaId = (state.personas[0] && state.personas[0].id) || 'default';
  syncToneUI(key);
  const p = state.personas.find(x => x.id === t.personaId);
  const label = key === 'report' ? '口味分析报告口吻' : '创作对话口吻';
  toast(t.enabled ? `${label}已开启${p ? ' · ' + p.name : ''}` : `${label}已关闭，使用默认编辑口吻`, t.enabled ? 'ok' : 'info');
}
function onTonePersonaChange(key, value) {
  const t = state.settings.tones[key];
  if (!t) return;
  t.personaId = value;
  if (!state.personas.some(p => p.id === value)) t.personaId = (state.personas[0] && state.personas[0].id) || 'default';
  syncToneUI(key);
  const p = state.personas.find(x => x.id === t.personaId);
  toast(`${key === 'report' ? '口味分析报告' : '创作对话'}口吻已切换为「${p ? p.name : '默认编辑'}」`);
}
function updateApiStatusUI(group) {
  const el = document.getElementById('apiStatus-' + group);
  if (el) el.innerHTML = apiStatusHTML(state.settings.api[group]);
}
function onApiProvider(group, value) {
  const a = state.settings.api[group];
  if (!a) return;
  a.preset = value;
  a.status = 'idle'; a.latency = null; a.models = [];
  if (value !== 'custom') {
    const p = API_PRESETS[group][value];
    if (p) { a.base = p.base; a.model = p.model; }
  } else { a.base = ''; a.model = ''; }
  const b = document.getElementById('apiBase-' + group); if (b) b.value = a.base;
  const m = document.getElementById('apiModel-' + group); if (m) m.value = a.model;
  updateApiStatusUI(group);
  const ml = document.getElementById('apiModels-' + group); if (ml) ml.innerHTML = '';
  toast(value === 'custom' ? '已切换为自定义接口，请填写 Base URL 与模型' : `已应用预设：${API_PRESETS[group][value].name}`);
}
function testApi(group) {
  const a = state.settings.api[group];
  if (!a || a.status === 'busy') return;
  a.status = 'busy';
  updateApiStatusUI(group);
  const btn = document.querySelector(`[data-action="test-api"][data-group="${group}"]`);
  if (btn) { btn.disabled = true; btn.innerHTML = `${icon('refresh')} 测试中…`; }
  setTimeout(() => {
    const cur = state.settings.api[group];
    cur.status = 'ok';
    cur.latency = 150 + Math.floor(Math.random() * 120);
    updateApiStatusUI(group);
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = `${icon('zap')} 测试连接`; }
    toast(`${group === 'text' ? '文本' : '画图'}模型连接成功（演示）· 延迟 ${cur.latency} ms`, 'ok');
  }, 850);
}
function fetchModels(group) {
  const a = state.settings.api[group];
  if (!a) return;
  const btn = document.querySelector(`[data-action="fetch-models"][data-group="${group}"]`);
  if (btn && btn.disabled) return;
  const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = `<span class="spinner" style="width:13px;height:13px;border-width:2px"></span> 拉取中…`; }
  setTimeout(() => {
    const cur = state.settings.api[group];
    const preset = API_PRESETS[group][cur.preset];
    cur.models = preset ? preset.models.slice() : (cur.model ? [cur.model, 'custom-alternate-1', 'custom-alternate-2'] : ['model-a', 'model-b', 'model-c']);
    if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = old; }
    const box = document.getElementById('apiModels-' + group);
    if (box) box.innerHTML = apiModelsHTML(group);
    toast(`已拉取 ${cur.models.length} 个可用模型（演示）`, 'ok');
  }, 650);
}
function pickModel(group, model) {
  const a = state.settings.api[group];
  if (!a) return;
  a.model = model;
  const el = document.getElementById('apiModel-' + group);
  if (el) el.value = model;
  toast(`已选择模型：${model}`);
}

/* ---------------- 全局事件委托 ---------------- */
function onOverlayClick(e, t) {
  if (e.target !== t) return;
  closeOverlay();
}
document.addEventListener('click', e => {
  const t = e.target.closest('[data-action]');
  if (!t) return;
  const a = t.dataset.action;
  switch (a) {
    case 'overlay-click': onOverlayClick(e, t); break;
    case 'close-overlay': closeOverlay(); break;
    case 'close-modal': closeModal(); break;
    case 'set-theme': {
      const target = t.dataset.theme;
      if (state.theme !== target) { setTheme(target); toast(`已切换为${target === 'dark' ? '暗色 · 现代深色' : '亮色 · 清透冷白'}主题`, 'ok'); }
      break;
    }
    case 'open-import': openImportModal(); break;
    case 'import-demo': startImport('雾中列岛.txt'); break;
    case 'set-library-filter': state.libraryFilter = t.dataset.filter || 'all'; renderViewKeepScroll(); break;
    case 'analyze': startAnalysis(Number(t.dataset.id)); break;
    case 'edit-note': openNoteModal(Number(t.dataset.id)); break;
    case 'toggle-chapter': toggleChapter(t.dataset.key); break;
    case 'copy': copyText(t.dataset.text || ''); break;
    case 'write-from-book': {
      const id = String(t.dataset.id);
      openWorkModal({ prefill: { tasteIds: ['global', id] } });
      toast('已带入这本书的口味档案，给新作品起个名字吧');
      break;
    }
    case 'taste-save': saveTasteNote(); break;
    case 'taste-clear': clearTasteNote(); break;
    case 'taste-refresh': refreshTaste(t); break;
    case 'open-work-modal': openWorkModal(); break;
    case 'wm-taste': toggleWorkTaste(t.dataset.id); break;
    case 'wm-mode': setWorkDraft('mode', t.dataset.value === 'fanfic' ? 'fanfic' : 'original'); break;
    case 'wm-rhythm': setWorkDraft('rhythm', t.dataset.value === 'auto' ? 'auto' : 'collab'); break;
    case 'wm-words': setWorkDraft('wordsPerChapter', Number(t.dataset.value) || 2800); break;
    case 'set-works-filter': state.worksFilter = t.dataset.filter || 'all'; renderViewKeepScroll(); break;
    case 'switch-mode': switchWorkMode(t.dataset.value); break;
    case 'switch-rhythm': switchRhythm(t.dataset.value); break;
    case 'chip': sendMessage(t.dataset.text || '', { chip: true }); break;
    case 'auto-main': autoMain(); break;
    case 'right-tab': state.ui.rightTab = t.dataset.tab || 'characters'; renderView(); scrollChat(); break;
    case 'bible-sub': state.ui.bibleSub = t.dataset.sub || 'people'; renderView(); scrollChat(); break;
    case 'open-char': state.ui.drawerChar = t.dataset.id || null; renderOverlay(); break;
    case 'gen-portrait': genPortrait(t.dataset.id); break;
    case 'seed-work': seedWork(currentWork()); break;
    case 'outline-click': toast(t.dataset.msg || '章节详情（演示）'); break;
    case 'toggle-key': {
      const inp = document.getElementById(t.dataset.target || '');
      if (inp) {
        inp.type = inp.type === 'password' ? 'text' : 'password';
        t.innerHTML = icon(inp.type === 'password' ? 'eye' : 'eye-off');
        t.setAttribute('aria-label', inp.type === 'password' ? '显示 API Key' : '隐藏 API Key');
      }
      break;
    }
    case 'test-api': testApi(t.dataset.group); break;
    case 'fetch-models': fetchModels(t.dataset.group); break;
    case 'pick-model': pickModel(t.dataset.group, t.dataset.model || ''); break;
    case 'toggle-tone': toggleTone(t.dataset.tone); break;
    case 'persona-new': openPersonaModal(null); break;
    case 'persona-edit': openPersonaModal(t.dataset.id); break;
    case 'persona-delete': deletePersona(t.dataset.id); break;
    case 'scroll-to': {
      const el = document.getElementById(t.dataset.target || '');
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    }
    default: break;
  }
});
document.addEventListener('input', e => {
  const el = e.target.closest ? e.target.closest('[data-bind]') : null;
  if (!el) return;
  const path = el.dataset.bind.split('.');
  let o = state;
  for (let i = 0; i < path.length - 1; i++) {
    if (o[path[i]] == null || typeof o[path[i]] !== 'object') o[path[i]] = {};
    o = o[path[i]];
  }
  o[path[path.length - 1]] = el.value;
  if (el.dataset.preview === 'persona') updatePersonaPreview();
});
document.addEventListener('change', e => {
  const el = e.target.closest ? e.target.closest('[data-change]') : null;
  if (!el) return;
  const type = el.dataset.change;
  if (type === 'api-provider') onApiProvider(el.dataset.group, el.value);
  else if (type === 'tone-persona') onTonePersonaChange(el.dataset.tone, el.value);
  else if (type === 'import-file') { const f = el.files && el.files[0]; if (f) startImport(f.name); }
  else if (type === 'char-upload') { const f = el.files && el.files[0]; if (f) handleCharUpload(el.dataset.id, f); }
});
document.addEventListener('submit', e => {
  if (e.target && e.target.id === 'composerForm') {
    e.preventDefault();
    const input = document.getElementById('chatInput');
    const text = input ? input.value.trim() : '';
    if (!text) { toast('先写点什么，再发给 AI 吧'); if (input) input.focus(); return; }
    sendMessage(text, { fromComposer: true });
    return;
  }
  if (e.target && e.target.id === 'modalForm') {
    e.preventDefault();
    const kind = e.target.dataset.form;
    if (kind === 'work') saveNewWork();
    else if (kind === 'persona') savePersona();
    else if (kind === 'supplement') saveNote();
  }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (state.modal) { closeModal(); return; }
    if (state.ui.drawerChar) { closeOverlay(); return; }
  }
});

/* ---------------- 启动 ---------------- */
function init() {
  let stored = null, q = null;
  try { stored = localStorage.getItem('deepfin.theme'); } catch (e) {}
  try { q = new URLSearchParams(location.search).get('theme'); } catch (e) {}
  const t = (q === 'dark' || q === 'light') ? q : (stored === 'dark' ? 'dark' : 'light');
  applyTheme(t, q === 'dark' || q === 'light');
  state.theme = document.documentElement.dataset.theme;
  // 为已分析的书附上预置报告
  state.books.forEach(b => {
    if (b.status === 'done' && !b.report && REPORTS[b.id]) {
      b.report = clone(REPORTS[b.id]);
      b.summary = b.report.portrait;
    }
  });
  if (!location.hash) {
    try { history.replaceState(null, '', location.pathname + location.search + '#/library'); } catch (e) { location.hash = '#/library'; }
  }
  window.addEventListener('hashchange', onRoute);
  onRoute();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();
