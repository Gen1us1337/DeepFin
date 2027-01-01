/**
 * 参考书库页（#/library）
 * 真实数据：GET /api/v1/books；统计条（藏书 / 已分析 / 章节 / 字数）；筛选 全部/已分析/待分析；
 * 书卡（CSS 封面、书名、作者、字数、章数、分析状态、上次分析时间、一句话摘要）；空状态可载入示例数据或导入第一本书。
 * 「导入书籍」→ importModal（真实上传 / 示例数据）；点书卡进入 #/book/<id>。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import { icon, esc, fmtWords, fmtNum, timeAgo, coverHtml, emptyState, toast, errorText, emit } from '../ui.js';
import { openImportModal } from '../importModal.js';
import { deleteBookFlow } from '../deleteFlow.js';

const FILTERS = [['all', '全部'], ['done', '已分析'], ['pending', '待分析']];

function summaryOf(b) {
  const a = b.analysis || {};
  if (b.status === 'analyzed' || a.lastAnalyzedAt) {
    if (a.overall) return `“${a.overall}”`;
    return '口味报告已生成，点击查看档案与要点。';
  }
  if (b.status === 'analyzing') return '正在分析中… 完成后会生成口味报告。';
  if (b.status === 'failed' && a.lastError) return `上次分析失败：${String(a.lastError.message || '').slice(0, 60)}。可以重新发起分析。`;
  return '还没有口味报告。进入这本书，点击「开始分析」即可生成。';
}

function bookCard(b) {
  const done = b.status === 'analyzed';
  const analyzing = b.status === 'analyzing';
  const statusTag = done
    ? `<span class="tag ok">${icon('check')} 已分析</span>`
    : analyzing ? `<span class="tag accent">${icon('sparkles')} 分析中</span>`
      : `<span class="tag warn">${icon('clock')} 待分析</span>`;
  const meta = [fmtWords(b.charCount || 0), `${b.chapterCount || 0} 章`, b.formatName || b.format || ''].filter(Boolean);
  const summary = summaryOf(b);
  const lastAt = b.analysis?.lastAnalyzedAt;
  const sampleTag = b.sample ? '<span class="tag accent">示例</span>' : '';
  const safeTitle = esc(b.title || '未命名');
  const ur = Number.isInteger(b.userRating) && b.userRating >= 1 && b.userRating <= 5 ? b.userRating : null;
  const stars = ur ? '★'.repeat(ur) + '☆'.repeat(5 - ur) : '';
  const ratingTag = ur ? `<span class="book-rating" data-book-rating="${ur}" title="我的评分 ${ur}/5" aria-label="我的评分 ${ur} 星">${stars}</span>` : '';
  const noteLine = b.userNote ? `<p class="book-note tiny muted" title="${esc(b.userNote)}">${icon('edit')} ${esc(String(b.userNote).slice(0, 80))}</p>` : '';
  return `<article class="book-card" data-book-card="${esc(b.id)}">
    <a class="book-card-main" href="#/book/${encodeURIComponent(b.id)}" aria-label="打开《${safeTitle}》">
      ${coverHtml(b.title, b.author || '佚名', b.id)}
      <div class="book-info">
        <div class="book-top">${statusTag}${sampleTag}${ratingTag}<span class="muted tiny book-tags-inline">${esc((b.tags || []).slice(0, 3).join(' · '))}</span></div>
        <h2 class="book-name">${safeTitle}</h2>
        <div class="book-author">${esc(b.author || '佚名')}</div>
        <div class="book-meta">${meta.map((m, i) => `${i ? '<span class="sep">·</span>' : ''}<span>${esc(m)}</span>`).join('')}</div>
        <p class="book-summary">${esc(summary)}</p>
        ${noteLine}
        <div class="book-foot">
          <span class="time">${icon('clock')} ${lastAt ? `上次分析：${esc(timeAgo(lastAt))}` : '尚未分析'}</span>
          <span class="book-link">${done ? '查看报告' : '去分析'} ${icon('arrow-right')}</span>
        </div>
      </div>
    </a>
    <button type="button" class="card-delete" data-lib-action="delete-book" data-id="${esc(b.id)}" data-delete-book="${esc(b.id)}" title="删除《${safeTitle}》" aria-label="删除《${safeTitle}》">${icon('trash')}<span>删除</span></button>
  </article>`;
}

export async function renderLibrary(container, ctx) {
  let state = { loading: true, error: '', books: [], filter: 'all', demoBusy: false };

  const html = () => {
    if (state.loading) return `<div class="page library-page"><div class="loading-block"><span class="spinner"></span> 正在读取参考书库…</div></div>`;
    if (state.error) return `<div class="page library-page"><div class="card">${emptyState('info', '参考书库加载失败', state.error, `<button type="button" class="btn primary" data-lib-action="retry">${icon('refresh')} 重试</button>`)}</div></div>`;
    const books = state.books;
    const doneN = books.filter((b) => b.status === 'analyzed').length;
    const pendingN = books.length - doneN;
    const chapters = books.reduce((n, b) => n + (Number(b.chapterCount) || 0), 0);
    const words = books.reduce((n, b) => n + (Number(b.charCount) || 0), 0);
    const counts = { all: books.length, done: doneN, pending: pendingN };
    const list = books.filter((b) => state.filter === 'all' ? true : state.filter === 'done' ? b.status === 'analyzed' : b.status !== 'analyzed');
    let content = '';
    if (books.length === 0) {
      content = `<div class="card">${emptyState('book-open', '参考书库还是空的', '导入一本你喜欢的小说，知鱼会读懂它的文风、结构与偏好，生成属于你的口味报告。也可以先载入示例数据看看效果。', `<div class="row wrap justify-center"><button type="button" class="btn primary" data-lib-action="import">${icon('upload')} 导入第一本书</button><button type="button" class="btn secondary" data-lib-action="demo" ${state.demoBusy ? 'disabled' : ''}>${icon('sparkles')} ${state.demoBusy ? '正在载入…' : '载入示例数据'}</button></div><div class="tiny muted u-mt8">支持 TXT / EPUB；示例数据标注「示例」，不调用模型</div>`)}</div>`;
    } else if (list.length === 0) {
      const empty = state.filter === 'pending'
        ? { t: '待分析的参考书已经清空', s: '所有参考书都完成了口味分析。可以去「我的口味」看看全局画像，或继续导入新书。', a: `<div class="row wrap justify-center"><button type="button" class="btn soft" data-lib-action="go-taste">${icon('sparkles')} 查看我的口味</button><button type="button" class="btn secondary" data-lib-action="import">${icon('plus')} 导入新书</button></div>` }
        : { t: '还没有完成分析的参考书', s: '进入任意一本参考书，点击「开始分析」，DeepFin 会抽样阅读全书并生成口味报告。', a: `<button type="button" class="btn primary" data-lib-action="filter-all">${icon('book-open')} 查看全部参考书</button>` };
      content = `<div class="card">${emptyState(state.filter === 'pending' ? 'check' : 'book-open', empty.t, empty.s, empty.a)}</div>`;
    } else {
      content = `<div class="book-grid">${list.map(bookCard).join('')}</div>`;
    }
    return `<div class="page library-page">
      <header class="page-head">
        <div><h1 class="page-title">参考书库</h1><p class="page-sub">导入你喜欢的小说，让知鱼读懂你的口味。参考书只用于学习文风与偏好，与作品分开收录，全部保存在本机。</p></div>
        <div class="page-actions"><button type="button" class="btn primary lg" data-lib-action="import">${icon('plus')} 导入书籍</button></div>
      </header>
      <div class="stat-row four">
        <div class="stat-card"><span class="stat-ic">${icon('book-open')}</span><div><div class="stat-num">${books.length} 本</div><div class="stat-label">参考书藏书</div></div></div>
        <div class="stat-card"><span class="stat-ic">${icon('sparkles')}</span><div><div class="stat-num">${doneN} 本</div><div class="stat-label">已完成口味分析</div></div></div>
        <div class="stat-card"><span class="stat-ic">${icon('list')}</span><div><div class="stat-num">${fmtNum(chapters)} 章</div><div class="stat-label">累计章节</div></div></div>
        <div class="stat-card"><span class="stat-ic">${icon('pen')}</span><div><div class="stat-num">${fmtWords(words)}</div><div class="stat-label">累计字数</div></div></div>
      </div>
      <div class="lib-toolbar">
        <div class="seg" role="tablist" aria-label="筛选参考书">
          ${FILTERS.map(([k, label]) => `<button type="button" role="tab" aria-selected="${state.filter === k}" class="${state.filter === k ? 'active' : ''}" data-lib-filter="${k}">${label} <span class="muted seg-count">${counts[k]}</span></button>`).join('')}
        </div>
        <div class="lib-hint">${icon('info')} 点击任意一本书，查看它的口味报告</div>
      </div>
      ${content}
    </div>`;
  };

  const paint = () => { if (ctx.isActive()) container.innerHTML = html(); };

  const load = async (force = true) => {
    state.error = '';
    if (force) state.loading = true;
    paint();
    try {
      state.books = await store.loadBooks(force);
    } catch (err) {
      state.error = errorText(err);
    }
    state.loading = false;
    paint();
  };

  const runDemo = async () => {
    if (state.demoBusy) return;
    state.demoBusy = true; paint();
    try {
      const r = await api.post('/demo/seed', {});
      store.invalidate('books', 'globalTaste');
      toast('已载入示例数据（示例书 + 示例口味，不调用模型）', 'success');
      emit('books:changed');
      await load(true);
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      state.demoBusy = false; paint();
    }
  };

  const onClick = async (ev) => {
    const filterBtn = ev.target.closest('[data-lib-filter]');
    if (filterBtn) { state.filter = filterBtn.dataset.libFilter; paint(); return; }
    const btn = ev.target.closest('[data-lib-action]');
    if (!btn) return;
    const action = btn.dataset.libAction;
    if (action === 'retry') load(true);
    else if (action === 'import') openImportModal();
    else if (action === 'demo') runDemo();
    else if (action === 'filter-all') { state.filter = 'all'; paint(); }
    else if (action === 'go-taste') window.location.hash = '#/taste';
    else if (action === 'delete-book') {
      const book = state.books.find((b) => b.id === btn.dataset.id);
      if (!book) { toast('这本书已不存在，请刷新列表。', 'warn'); return; }
      await deleteBookFlow(book);
    }
  };
  container.addEventListener('click', onClick);
  ctx.onCleanup(() => container.removeEventListener('click', onClick));

  container.innerHTML = `<div class="page library-page"><div class="loading-block"><span class="spinner"></span> 正在读取参考书库…</div></div>`;
  await load(true);
}
