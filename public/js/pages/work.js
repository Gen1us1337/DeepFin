/**
 * 作品占位页（#/work/<id>）— 里程碑 3 先显示「作品已创建」+ 作品信息 + 可删除/返回列表 + 创作台即将上线。
 * 真实数据：GET /api/v1/projects/:id、GET /api/v1/books（解析口味档案名称）；DELETE /api/v1/projects/:id（二次确认）。
 * 创作台（大纲/逐章写作/对话式创作/人物图鉴）留待里程碑 4。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import { icon, esc, fmtWords, fmtDateTime, timeAgo, coverHtml, emptyState, toast, errorText, confirmDialog, emit, clipText } from '../ui.js';
import { navigate } from '../router.js';

const MODE_LABEL = { original: '原创参照', fanfic: '同人续写·改写' };
const PACING_LABEL = { collab: '人机协作', auto: '全自动连写' };
const STATUS_LABEL = { planning: '筹备中', writing: '写作中', paused: '已暂停', completed: '已完结' };

export async function renderWork(container, ctx) {
  const id = ctx.route.id;
  let state = { loading: true, error: '', notFound: false, detail: null, books: [], justCreated: false, deleting: false };
  try { if (sessionStorage.getItem('deepfin.justCreated') === id) { state.justCreated = true; sessionStorage.removeItem('deepfin.justCreated'); } } catch { /* ignore */ }

  const html = () => {
    if (state.loading) return `<div class="page"><div class="loading-block"><span class="spinner"></span> 正在读取作品…</div></div>`;
    if (state.notFound) return `<div class="page"><div class="card">${emptyState('info', '没有找到这部作品', '它可能已经被删除，或者链接写错了。', `<a class="btn primary" href="#/works">${icon('arrow-left')} 回到我的作品</a>`)}</div></div>`;
    if (state.error) return `<div class="page"><div class="card">${emptyState('info', '作品读取失败', state.error, `<div class="row wrap justify-center"><button type="button" class="btn primary" data-work-action="retry">${icon('refresh')} 重试</button><a class="btn ghost" href="#/works">返回作品列表</a></div>`)}</div></div>`;
    const { project: p, stats, outline } = state.detail;
    const profileNames = (p.profileIds || []).map((pid) => {
      if (pid === 'global') return '我的口味 · 全局画像';
      const b = state.books.find((x) => x.id === pid);
      return b ? `《${b.title}》` : `档案 ${pid}`;
    });
    const progress = Number(stats?.progressPercent) || 0;
    return `<div class="page work-page">
      <a class="back-link" href="#/works">${icon('arrow-left')} 返回我的作品</a>
      ${state.justCreated ? `<div class="created-banner" role="status"><span class="created-ic">${icon('check')}</span><div><b>作品已创建</b><span>已保存到本机；创作台将在下个里程碑上线，届时可以生成大纲、逐章写作与维护故事圣经。</span></div></div>` : ''}
      <section class="card work-head-card">
        ${coverHtml(p.title, '我的作品', p.id)}
        <div class="wh-main">
          <div class="bh-tags">
            <span class="tag ${p.status === 'completed' ? 'ok' : 'accent'}">${icon('pen')} ${esc(STATUS_LABEL[p.status] || p.status)}</span>
            <span class="tag">${icon(p.writingMode === 'fanfic' ? 'book-open' : 'pen')} ${esc(MODE_LABEL[p.writingMode] || p.writingMode)}</span>
            <span class="tag">${icon('zap')} ${esc(PACING_LABEL[p.pacing] || p.pacing)}</span>
            ${(p.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
          </div>
          <h1 class="bh-title">${esc(p.title)}</h1>
          <p class="work-inspiration">${esc(p.inspiration)}</p>
          <div class="bh-meta"><span>创建于 ${esc(fmtDateTime(p.createdAt))}</span><span class="sep">·</span><span>更新于 ${esc(timeAgo(p.updatedAt))}</span>${p.genre ? `<span class="sep">·</span><span>题材：${esc(p.genre)}</span>` : ''}</div>
        </div>
        <div class="bh-actions">
          <button type="button" class="btn danger-outline lg" data-work-action="delete" ${state.deleting ? 'disabled' : ''}>${icon('trash')} 删除作品</button>
        </div>
      </section>

      <div class="work-info-grid">
        <section class="card set-card">
          <div class="set-head"><div><h3 class="set-title">${icon('sliders')} 作品设定</h3><p class="set-sub">创建时的设定已保存，本里程碑暂不提供编辑（后续可在创作台调整）。</p></div></div>
          <div class="kv-list">
            <div class="kv-row"><span class="k">写作模式</span><span class="v">${esc(MODE_LABEL[p.writingMode] || p.writingMode)}${p.writingMode === 'fanfic' ? '（沿用原书人物与世界观）' : '（借文风与描写方式，写全新故事）'}</span></div>
            <div class="kv-row"><span class="k">创作节奏</span><span class="v">${esc(PACING_LABEL[p.pacing] || p.pacing)}</span></div>
            <div class="kv-row"><span class="k">每章字数</span><span class="v">约 ${esc(p.chapterLength)} 字</span></div>
            <div class="kv-row"><span class="k">计划章数</span><span class="v">${esc(p.plannedChapters)} 章</span></div>
            <div class="kv-row"><span class="k">叙事视角</span><span class="v">${esc(p.perspective || '—')}</span></div>
            <div class="kv-row"><span class="k">尺度</span><span class="v">${esc(p.rating || '—')}</span></div>
            <div class="kv-row"><span class="k">口味档案</span><span class="v">${esc(profileNames.join('、') || '—')}${Object.keys(p.profileWeights || {}).length ? `（权重：${esc(Object.entries(p.profileWeights).map(([k, v]) => `${k === 'global' ? '我的口味' : (state.books.find((b) => b.id === k)?.title || k)} ×${v}`).join('，'))}）` : ''}</span></div>
            ${p.writingMode === 'fanfic' ? `<div class="kv-row"><span class="k">同人来源书</span><span class="v">${esc(state.books.find((b) => b.id === p.fanficSourceBookId)?.title || p.fanficSourceBookId || '—')}</span></div>` : ''}
          </div>
        </section>
        <section class="card set-card">
          <div class="set-head"><div><h3 class="set-title">${icon('timeline')} 写作进度</h3><p class="set-sub">作品正文保存在本机 data/projects 目录。</p></div><span class="tag">${outline?.exists ? (outline.confirmed ? '大纲已确认' : '大纲待确认') : '尚无大纲'}</span></div>
          <div class="work-progress">
            <div class="work-prog-row"><span>已写 ${stats?.writtenChapters || 0} / ${stats?.totalChapters || 0} 章（完成 ${stats?.doneChapters || 0} 章）</span><span>${fmtWords(stats?.wordCount || 0)}</span></div>
            <div class="progress" role="progressbar" aria-label="写作进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}"><i data-progress="${progress}"></i></div>
          </div>
          <div class="kv-list u-mt12">
            <div class="kv-row"><span class="k">大纲</span><span class="v">${outline?.exists ? `${outline.chapterCount || 0} 章${outline.confirmedAt ? ` · 已确认 ${esc(timeAgo(outline.confirmedAt))}` : ' · 待确认'}` : '尚未生成大纲'}</span></div>
            <div class="kv-row"><span class="k">当前阶段</span><span class="v">作品已创建，等待进入创作台</span></div>
          </div>
        </section>
      </div>

      <section class="card coming-soon">
        <div class="coming-ic">${icon('sparkles')}</div>
        <div class="grow">
          <h2 class="section-title">创作台即将上线</h2>
          <p class="page-sub">下个里程碑将在这里提供：大纲生成与编辑、逐章正文生成、对话式续写/重写/扩写/润色、一致性自检、故事圣经、人物图鉴与形象图，以及全自动连写。</p>
          <div class="coming-tags"><span class="tag">04 故事设定与分章大纲</span><span class="tag">05 逐章正文</span><span class="tag">06 一致性自检</span><span class="tag">07 人物图鉴</span><span class="tag">08 续写·重写·扩写·润色</span><span class="tag">09 人设口吻</span></div>
          <div class="row wrap u-mt12"><a class="btn soft" href="#/works">${icon('arrow-left')} 返回作品列表</a><a class="btn ghost" href="#/library">编辑参考书库</a></div>
        </div>
      </section>
    </div>`;
  };

  const paint = () => {
    if (!ctx.isActive()) return;
    container.innerHTML = html();
    for (const el of container.querySelectorAll('[data-progress]')) el.style.width = `${Number(el.dataset.progress) || 0}%`;
  };

  const load = async () => {
    state.loading = true; state.error = ''; state.notFound = false; paint();
    try {
      const [detail, books] = await Promise.all([api.get(`/projects/${encodeURIComponent(id)}`), store.loadBooks(true).catch(() => [])]);
      state.detail = detail;
      state.books = books;
    } catch (err) {
      if (err?.code === 'PROJECT_NOT_FOUND' || err?.status === 404) state.notFound = true;
      else state.error = errorText(err);
    }
    state.loading = false; paint();
  };

  const removeWork = async () => {
    if (state.deleting) return;
    const ok = await confirmDialog({
      title: '删除这部作品？', confirmText: '确认删除', danger: true,
      text: `将永久删除《${state.detail?.project?.title || ''}》及其大纲、章节、故事圣经与人物图片，无法恢复。`,
    });
    if (!ok) return;
    state.deleting = true; paint();
    try {
      await api.del(`/projects/${encodeURIComponent(id)}`);
      store.invalidate('works');
      emit('works:changed');
      toast('作品已删除', 'success');
      navigate('/works');
    } catch (err) {
      state.deleting = false; paint();
      toast(errorText(err), 'error');
    }
  };

  const onClick = (ev) => {
    const btn = ev.target.closest('[data-work-action]');
    if (!btn) return;
    if (btn.dataset.workAction === 'retry') load();
    else if (btn.dataset.workAction === 'delete') removeWork();
  };
  container.addEventListener('click', onClick);
  ctx.onCleanup(() => container.removeEventListener('click', onClick));
  await load();
}
