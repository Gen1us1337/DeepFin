/**
 * 我的作品页（#/works）
 * 真实数据：GET /api/v1/projects；筛选 全部 / 原创参照 / 同人续写·改写 / 已完结；
 * 作品卡（书名、模式、节奏、进度、字数、更新时间）；空状态区分「还没有作品」与筛选为空；
 * 「新建作品」→ workModal（真实创建后进入 #/work/<id>）。
 */
import * as store from '../store.js';
import { icon, esc, fmtWords, timeAgo, coverHtml, emptyState, errorText, toast } from '../ui.js';
import { openWorkModal } from '../workModal.js';
import { deleteProjectFlow } from '../deleteFlow.js';

const FILTERS = [['all', '全部'], ['original', '原创参照'], ['fanfic', '同人续写·改写'], ['done', '已完结']];
const STATUS_LABEL = { planning: '筹备中', writing: '写作中', paused: '已暂停', completed: '已完结' };

function matches(w, f) {
  if (f === 'all') return true;
  if (f === 'done') return w.status === 'completed';
  return w.writingMode === f;
}

function workCard(w) {
  const pct = Math.max(0, Math.min(100, Number(w.progressPercent) || 0));
  const modeLabel = w.writingMode === 'original' ? '原创参照' : '同人续写·改写';
  const rhythmLabel = w.pacing === 'auto' ? '全自动连写' : '人机协作';
  const finished = w.status === 'completed';
  const modeIcon = w.writingMode === 'fanfic' ? 'book-open' : 'pen';
  const safeTitle = esc(w.title || '未命名');
  return `<article class="work-card" data-work-card="${esc(w.id)}">
    <a class="work-card-main" href="#/work/${encodeURIComponent(w.id)}" aria-label="打开作品《${safeTitle}》">
      <div class="work-top">
        ${coverHtml(w.title, '我的作品', w.id)}
        <div class="grow">
          <div class="row between top">
            <h2 class="work-title">${safeTitle}</h2>
            <span class="tag ${finished ? 'ok' : (w.pacing === 'auto' ? 'accent' : '')}">${icon(finished ? 'check' : (w.pacing === 'auto' ? 'zap' : 'pen'))} ${esc(STATUS_LABEL[w.status] || '写作中')}</span>
          </div>
          <p class="work-insp">${esc(w.inspiration || '（未填写一句话灵感）')}</p>
        </div>
      </div>
      <div class="work-tags">
        <span class="tag">${icon(modeIcon)} ${modeLabel}</span>
        <span class="tag ${w.pacing === 'auto' ? 'accent' : ''}">${icon(w.pacing === 'auto' ? 'zap' : 'circle')} ${rhythmLabel}</span>
        <span class="tag">每章约 ${esc(w.chapterLength || 2500)} 字</span>
        ${w.genre ? `<span class="tag outline">${esc(w.genre)}</span>` : ''}
        ${w.hasOutline ? `<span class="tag">${w.outlineConfirmed ? '大纲已确认' : '大纲待确认'}</span>` : ''}
      </div>
      <div class="work-progress">
        <div class="work-prog-row"><span>已写 ${w.writtenChapters || 0} / ${w.totalChapters || w.plannedChapters || 0} 章</span><span>${fmtWords(w.wordCount || 0)}</span></div>
        <div class="progress" role="progressbar" aria-label="写作进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i data-progress="${pct}"></i></div>
      </div>
    </a>
    <div class="work-foot">
      <span>最近更新：${esc(timeAgo(w.updatedAt))}</span>
      <span class="work-foot-actions"><a class="book-link" href="#/work/${encodeURIComponent(w.id)}" aria-label="打开作品《${safeTitle}》">打开作品 ${icon('arrow-right')}</a><button type="button" class="card-delete" data-works-action="delete-project" data-id="${esc(w.id)}" data-delete-project="${esc(w.id)}" title="删除作品《${safeTitle}》" aria-label="删除作品《${safeTitle}》">${icon('trash')}<span>删除</span></button></span>
    </div>
  </article>`;
}

export async function renderWorks(container, ctx) {
  let state = { loading: true, error: '', works: [], filter: 'all' };

  const html = () => {
    if (state.loading) return `<div class="page works-page"><div class="loading-block"><span class="spinner"></span> 正在读取作品列表…</div></div>`;
    if (state.error) return `<div class="page works-page"><div class="card">${emptyState('info', '作品列表加载失败', state.error, `<button type="button" class="btn primary" data-works-action="retry">${icon('refresh')} 重试</button>`)}</div></div>`;
    const works = state.works;
    const f = state.filter;
    const counts = { all: works.length, original: works.filter((w) => w.writingMode === 'original').length, fanfic: works.filter((w) => w.writingMode === 'fanfic').length, done: works.filter((w) => w.status === 'completed').length };
    const list = works.filter((w) => matches(w, f));
    let content;
    if (list.length) content = `<div class="works-grid">${list.map(workCard).join('')}</div>`;
    else if (works.length === 0) {
      content = `<div class="card">${emptyState('pen', '还没有作品', '参考书是“读”的，作品是“写”的。新建一部作品，把喜欢的口味变成自己的故事。', `<button type="button" class="btn primary" data-works-action="new">${icon('plus')} 新建作品</button>`)}</div>`;
    } else {
      const labels = {
        done: ['还没有已完结的作品', '现在的作品都还没有标记为已完结。等它们写完，会自动出现在这里。'],
        original: ['还没有「原创参照」的作品', '原创参照适合借文风与描写方式，写一个全新的故事。'],
        fanfic: ['还没有「同人续写·改写」的作品', '同人续写·改写会沿用原书人物设定与世界观，续写或改写故事。'],
      };
      const [t, s] = labels[f] || ['这个分类下还没有作品', '换一个筛选条件，或新建一部作品。'];
      content = `<div class="card">${emptyState('folder', t, s, `<div class="row wrap justify-center"><button type="button" class="btn soft" data-works-action="filter-all">${icon('list')} 查看全部作品</button><button type="button" class="btn primary" data-works-action="new">${icon('plus')} 新建作品</button></div>`)}</div>`;
    }
    return `<div class="page works-page">
      <header class="page-head">
        <div><h1 class="page-title">我的作品</h1><p class="page-sub">这里收录你正在写的故事，与参考书库分开管理。每部作品可以选多个口味档案，写作模式与创作节奏创建后仍可在设置里调整。</p></div>
        <div class="page-actions"><button type="button" class="btn primary lg" data-works-action="new">${icon('plus')} 新建作品</button></div>
      </header>
      <div class="lib-toolbar">
        <div class="seg" role="tablist" aria-label="筛选作品">${FILTERS.map(([k, label]) => `<button type="button" role="tab" aria-selected="${f === k}" class="${f === k ? 'active' : ''}" data-works-filter="${k}">${label} <span class="muted seg-count">${counts[k]}</span></button>`).join('')}</div>
        <div class="lib-hint">${icon('info')} 作品只保存在本机，不会上传</div>
      </div>
      ${content}
    </div>`;
  };

  const paint = () => {
    if (!ctx.isActive()) return;
    container.innerHTML = html();
    for (const el of container.querySelectorAll('[data-progress]')) el.style.width = `${Number(el.dataset.progress) || 0}%`;
  };

  const load = async () => {
    state.loading = true; state.error = ''; paint();
    try { state.works = await store.loadWorks(true); } catch (err) { state.error = errorText(err); }
    state.loading = false; paint();
  };

  const onClick = async (ev) => {
    const f = ev.target.closest('[data-works-filter]');
    if (f) { state.filter = f.dataset.worksFilter; paint(); return; }
    const btn = ev.target.closest('[data-works-action]');
    if (!btn) return;
    if (btn.dataset.worksAction === 'new') openWorkModal();
    else if (btn.dataset.worksAction === 'retry') load();
    else if (btn.dataset.worksAction === 'filter-all') { state.filter = 'all'; paint(); }
    else if (btn.dataset.worksAction === 'delete-project') {
      const project = state.works.find((w) => w.id === btn.dataset.id);
      if (!project) { toast('这部作品已不存在，请刷新列表。', 'warn'); return; }
      await deleteProjectFlow(project);
    }
  };
  container.addEventListener('click', onClick);
  ctx.onCleanup(() => container.removeEventListener('click', onClick));
  container.innerHTML = `<div class="page works-page"><div class="loading-block"><span class="spinner"></span> 正在读取作品列表…</div></div>`;
  await load();
}
