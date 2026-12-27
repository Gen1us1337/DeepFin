/**
 * 我的口味页（#/taste）
 * 真实数据：GET /taste/global（全局一句话 / 结构化偏好 / 来源书 / 是否示例）、GET /taste/examples/search（按情节类型取参考例句）、
 * GET /tasks?type=taste_rebuild&limit=1（进行中的重新归纳任务）。
 * 交互：全局补充编辑保存/清空（PUT /taste/supplement）；重新归纳（POST /taste/rebuild，任务进度 SSE、可取消）；
 *       personaReport 开启时显示口吻包装文字并可切换看原文；未生成/无真实来源书/无模型 Key 时给出引导。
 */
import * as api from '../api.js';
import { subscribeTask, isTerminalStatus } from '../api.js';
import {
  icon, esc, timeAgo, fmtDateTime, coverHtml, emptyState, toast, errorText, isModelConfigError, stageLabel,
  analysisStepIndex, emit, copyWithToast,
} from '../ui.js';

const REBUILD_STEPS = ['读取单书报告', '聚合口味偏好', '生成全局画像', '保存'];

function prefChips(list, key) {
  return (list || []).map((e) => `<span class="tag ${key === 'avoids' ? 'danger-soft' : 'accent'}">${esc(e[key] || '')}${e.confidence ? ` <span class="chip-mini">${esc(e.confidence)}</span>` : ''}${e.books ? `<span class="chip-mini">${esc(e.books)} 本</span>` : ''}</span>`).join('');
}

export async function renderTaste(container, ctx) {
  let state = {
    loading: true, error: '', view: null, examples: {}, task: null, cancelling: false, startError: '', lastOutcome: null,
    showOriginal: false, supplementDraft: '', supplementDirty: false, supplementSaving: false, supplementMsg: '',
  };
  let taskSub = null;
  let paintScheduled = false;

  const closeSub = () => { try { taskSub?.close(); } catch { /* ignore */ } taskSub = null; };
  const schedulePaint = () => {
    if (paintScheduled) return;
    paintScheduled = true;
    requestAnimationFrame(() => { paintScheduled = false; paint(); });
  };

  const running = () => Boolean(state.task && !isTerminalStatus(state.task.status));

  const taskPanelHtml = () => {
    const t = state.task;
    if (t && !isTerminalStatus(t.status)) {
      const pct = Math.max(0, Math.min(100, Number(t.progress) || 0));
      const step = analysisStepIndex(t.stage, pct);
      return `<section class="analysis-card" aria-live="polite">
        <div class="analysis-top"><span class="spinner" aria-hidden="true"></span><div class="grow"><div class="analysis-stage">重新归纳 · ${esc(stageLabel(t.stage))}</div><div class="analysis-sub">${esc(t.message || '正在重新归纳「我的口味」…')}</div></div><span class="analysis-pct">${pct}%</span></div>
        <div class="progress"><i data-taste-progress="${pct}"></i></div>
        <div class="analysis-bottom"><div class="an-steps">${REBUILD_STEPS.map((s, i) => `<span class="an-step ${i < step ? 'done' : ''} ${i === step ? 'active' : ''}">${s}</span>`).join('')}</div><button type="button" class="btn danger-outline sm" data-taste-action="cancel-rebuild" ${state.cancelling ? 'disabled' : ''}>${icon('x')} ${state.cancelling ? '正在取消…' : '取消'}</button></div>
        <div class="modal-note">重新归纳只读取已分析的真实书籍（示例书不参与），完成后会整体替换全局画像；取消不会写入半成品。</div>
      </section>`;
    }
    const err = state.startError
      ? { title: '无法重新归纳', code: state.startError.code, message: state.startError.message }
      : state.lastOutcome?.status === 'failed' ? { title: '重新归纳失败', code: state.lastOutcome.error?.code, message: state.lastOutcome.error?.message }
        : state.lastOutcome?.status === 'cancelled' ? { title: '已取消重新归纳', code: 'TASK_CANCELLED', message: '没有写入半成品，原全局画像保持不变。' }
          : null;
    if (!err) return '';
    if (err.code === 'TASK_CANCELLED') return `<div class="callout u-mb12"><span>${icon('info')}</span><div><b>${esc(err.title)}</b><div class="sub">${esc(err.message || '')}</div></div></div>`;
    const guide = isModelConfigError({ code: err.code }) || err.code === 'MODEL_AUTH_FAILED';
    return `<div class="card guidance-card u-mb12" role="alert"><div class="row gap-10 top"><span class="stat-ic warn">${icon('info')}</span><div class="grow"><b>${esc(err.title)}</b><div class="muted">${esc(errorText({ code: err.code, message: err.message }))}</div>${guide ? '<div class="modal-note">请先在「设置 → 模型 API」配置并测试官方 DeepSeek 文本模型，再回来重新归纳。</div>' : ''}<div class="row wrap u-mt8">${guide ? `<a class="btn primary sm" href="#/settings">${icon('sliders')} 去设置配置模型</a>` : ''}<button type="button" class="btn secondary sm" data-taste-action="rebuild">${icon('refresh')} 重试</button></div></div></div></div>`;
  };

  const html = () => {
    if (state.loading) return `<div class="page taste-page"><div class="loading-block"><span class="spinner"></span> 正在读取「我的口味」…</div></div>`;
    if (state.error) return `<div class="page taste-page"><div class="card">${emptyState('info', '「我的口味」加载失败', state.error, `<button type="button" class="btn primary" data-taste-action="retry">${icon('refresh')} 重试</button>`)}</div></div>`;
    const v = state.view || {};
    const g = v.global;
    const realSources = (v.analyzedBooks || []).filter((b) => !b.sample);
    const allSources = v.analyzedBooks || [];
    const sample = Boolean(g?.sample || v.sample);
    const hasReal = Boolean(g && !g.sample);
    const isRunning = running();
    const supplementSaved = v.userSupplement || '';
    const draft = state.supplementDraft;
    const dirty = draft.trim() !== supplementSaved.trim();
    const draftDefault = state.supplementDirty ? draft : supplementSaved;
    const persona = g?.personaReport;
    const showWrapped = Boolean(g && persona?.applied);
    const displayed = state.showOriginal && showWrapped ? (g.summaryOriginal || g.summary) : (g?.summary || '');
    const sourceChips = allSources.map((b) => `<a class="source-chip" href="#/book/${encodeURIComponent(b.bookId)}">${coverHtml(b.title, b.author, b.bookId, 'xs')}${esc(b.title)}${b.sample ? ' <span class="chip-mini">示例</span>' : ''}</a>`).join('');
    const prefCards = (g?.plot_type_prefs || []).map((p) => {
      const exs = state.examples[p.type];
      const exHtml = exs === undefined
        ? `<div class="tiny muted"><span class="spinner sm"></span> 正在读取参考例句…</div>`
        : exs === null ? `<div class="tiny muted">例句检索暂不可用（可检查 embedding 配置，或改用本地检索）。</div>`
          : exs.length === 0 ? `<div class="tiny muted">例句库里暂时没有这个情节类型的参考例句；重新分析书籍后会自动摘录。</div>`
            : exs.map((ex) => `<blockquote class="pref-quote"><span class="pref-ex-text">“${esc(ex.text)}”</span><span class="src">—— ${esc(ex.bookTitle || '')}${ex.source ? ` · ${esc(ex.source)}` : ''}</span><button type="button" class="icon-btn sm" data-copy="${esc(ex.text + (ex.bookTitle ? ` ——《${ex.bookTitle}》` : ''))}" title="复制例句" aria-label="复制例句">${icon('copy')}</button></blockquote>`).join('');
      return `<article class="pref-card">
        <div class="pref-head"><h3 class="pref-title">${esc(p.type)}</h3><span class="row gap-6 wrap-end">${p.confidence ? `<span class="tag accent">置信度 ${esc(p.confidence)}</span>` : ''}${p.books ? `<span class="tag">${esc(p.books)} 本书</span>` : ''}</span></div>
        <p class="pref-desc">${esc(p.how_it_is_written || `反复出现在你的参考书里的情节偏好：${p.type}。`)}</p>
        <div class="pref-exs"><div class="pref-ex-title">${icon('quote')} 参考例句</div>${exHtml}</div>
      </article>`;
    }).join('');
    const emptyGuide = !g ? `<section class="card">${emptyState('sparkles', '还没有全局「我的口味」', realSources.length === 0 ? '需要先分析至少一本真实（非示例）的参考书，知鱼才能从多本书里归纳你的偏好。也可以先到参考书库载入示例数据看看界面效果。' : '已检测到真实参考书，点击「重新归纳」生成全局口味画像。', `<div class="row wrap justify-center"><a class="btn primary" href="#/library">${icon('book-open')} 去参考书库分析书籍</a>${realSources.length ? `<button type="button" class="btn secondary" data-taste-action="rebuild">${icon('sparkles')} 重新归纳</button>` : ''}</div>`)}</section>` : '';
    return `<div class="page taste-page">
      <header class="page-head">
        <div><h1 class="page-title">我的口味</h1><p class="page-sub">知鱼从你导入并分析过的参考书里，持续归纳出的全局阅读口味。它不是固定死的——每分析一本新书都会自动参考并据此校准。</p></div>
        <div class="page-actions"><button type="button" class="btn secondary" data-taste-action="rebuild" ${isRunning || realSources.length === 0 ? 'disabled' : ''} title="${realSources.length === 0 ? '至少需要一本已分析的真实书籍' : '按已分析的真实书籍重新归纳全局口味'}">${icon('refresh')} ${isRunning ? '正在重新归纳…' : '重新归纳'}</button></div>
      </header>
      ${taskPanelHtml()}
      ${g ? `<section class="taste-hero">
        <div class="grow">
          <div class="row wrap gap-6"><span class="tag accent lg">${icon('sparkles')} 全局口味画像</span>${sample ? `<span class="tag warn">${icon('info')} 示例数据 · 未调用模型</span>` : ''}${showWrapped && !state.showOriginal ? `<span class="tag">口吻 · ${esc(persona.personaName || '自定义人设')}</span>` : ''}</div>
          <div class="taste-quote">“${esc(displayed)}”</div>
          ${showWrapped ? `<div class="tone-note">${icon('sparkles')} ${state.showOriginal ? '当前显示的是 AI 归纳的原文；启用口吻开关后展示包装文字，结构化偏好不变。' : `当前显示为「${esc(persona.personaName || '自定义人设')}」口吻包装后的文字，结构化偏好与来源不变。`}<button type="button" class="link-btn" data-taste-action="toggle-original">${state.showOriginal ? '查看口吻包装版' : '查看原文'}</button></div>` : ''}
          ${(g.plot_type_prefs || []).length || (g.style_prefs || []).length ? `<div class="kw-row"><span class="kw-label">偏好关键词</span>${(g.plot_type_prefs || []).slice(0, 4).map((p) => `<span class="tag accent">${esc(p.type)}</span>`).join('')}${(g.style_prefs || []).slice(0, 2).map((p) => `<span class="tag">${esc(String(p.pref || '').slice(0, 18))}</span>`).join('')}</div>` : ''}
          <div class="taste-sources"><span class="taste-src-label">来源书籍</span>${sourceChips || '<span class="note-empty">还没有来源书籍。</span>'}</div>
          <div class="note-meta">${g.generatedAt ? `最近归纳：${esc(fmtDateTime(g.generatedAt))}（${esc(timeAgo(g.generatedAt))}）` : ''}${g.sample_size_note ? ` · ${esc(g.sample_size_note)}` : ''}${g.degraded ? ' · 归纳时有降级' : ''}</div>
        </div>
        <div class="taste-side">
          <div class="taste-metric"><div class="num">${realSources.length} 本</div><div class="lbl">已分析的真实来源书</div></div>
          <div class="taste-metric"><div class="num">${(g.plot_type_prefs || []).length} 个</div><div class="lbl">偏好情节类型</div></div>
          <div class="taste-metric"><div class="num">${(g.style_prefs || []).length + (g.content_prefs || []).length} 条</div><div class="lbl">文风 / 内容偏好</div></div>
        </div>
      </section>` : ''}
      ${(!g && sample) ? '' : ''}
      <div class="taste-grid">
        <div class="taste-main">
          <div class="callout"><span>${icon('info')}</span><div><b>之后分析新书时，会自动参考这些偏好，除非你写了补充。</b><div class="sub">优先级：单书补充说明 ＞ 全局「我的口味」＞ 新书原文；如果一本新书和现有口味冲突，报告里会单独标注。示例书不参与真实全局画像的归纳。</div></div></div>
          ${emptyGuide}
          ${g ? `
          ${(g.style_prefs?.length || g.content_prefs?.length || g.avoids?.length) ? `<section class="section">
            <div class="section-head"><h2 class="section-title">结构化偏好</h2><span class="section-sub">${esc(g.diversity_note || '这些是默认偏好，不是硬性限制')}</span></div>
            <div class="pref-groups">
              ${g.style_prefs?.length ? `<div class="pref-group"><div class="pref-group-title">${icon('pen')} 文风偏好</div><div class="kw-row">${prefChips(g.style_prefs, 'pref')}</div></div>` : ''}
              ${g.content_prefs?.length ? `<div class="pref-group"><div class="pref-group-title">${icon('sparkles')} 内容偏好</div><div class="kw-row">${prefChips(g.content_prefs, 'pref')}</div></div>` : ''}
              ${g.avoids?.length ? `<div class="pref-group"><div class="pref-group-title">${icon('shield')} 回避与雷点</div><div class="kw-row">${prefChips(g.avoids, 'type')}</div></div>` : ''}
            </div>
          </section>` : ''}
          <section class="section">
            <div class="section-head"><h2 class="section-title">偏好情节类型</h2><span class="section-sub">从已分析的书里反复出现的喜好，附参考例句（可复制）；点开来源书籍可回看单书报告</span></div>
            ${prefCards ? `<div class="pref-grid">${prefCards}</div>` : '<div class="card">' + emptyState('sparkles', '还没有归纳出明显的偏好情节类型', '换一本参考书，或在全局补充里写下你想看的类型（例如“修罗场”），再重新归纳。') + '</div>'}
          </section>` : ''}
        </div>
        <aside class="taste-aside">
          <section class="card side-card">
            <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充</h3><span class="tiny muted">全局补充 · 可随时修改</span></div>
            <div class="note-current">${supplementSaved ? esc(supplementSaved) : '<span class="note-empty">还没有全局补充。写下你想让 AI 长期记住的偏好。</span>'}</div>
            <label class="f-label" for="tasteNoteInput">编辑全局补充 <span class="opt">最多 4000 字</span></label>
            <textarea id="tasteNoteInput" class="input note-editor" data-taste-supplement maxlength="4000" placeholder="例如：最近更想看群像戏份多一点的小说，少一点感情线拉扯；遇到修罗场请重点分析人物立场。">${esc(draftDefault)}</textarea>
            <div class="note-actions">
              <button type="button" class="btn primary sm" data-taste-action="save-supplement" ${state.supplementSaving || !dirty ? 'disabled' : ''}>${icon('check')} ${state.supplementSaving ? '保存中…' : '保存补充'}</button>
              <button type="button" class="btn ghost sm" data-taste-action="clear-supplement" ${state.supplementSaving || (!supplementSaved && !draft) ? 'disabled' : ''}>清空</button>
              <span class="note-state">${dirty ? '有未保存的修改' : (state.supplementMsg || (supplementSaved ? '已保存并生效' : '暂无补充'))}</span>
            </div>
            <div class="modal-note">补充说明优先级最高：下次分析新书或重新归纳时，都会优先参考它。${v.supplementUpdatedAt ? ` 上次保存：${esc(timeAgo(v.supplementUpdatedAt))}。` : ''}</div>
          </section>
          <section class="card side-card">
            <div class="side-head"><h3 class="side-title">${icon('book-open')} 来源书籍</h3><span class="tiny muted">${allSources.length} 本已分析${realSources.length !== allSources.length ? `（真实 ${realSources.length}）` : ''}</span></div>
            <div class="source-list">${allSources.map((b) => `<a class="source-row" href="#/book/${encodeURIComponent(b.bookId)}">${coverHtml(b.title, b.author, b.bookId, 'xs')}<span class="grow"><div class="sr-name">《${esc(b.title)}》${b.sample ? ' <span class="tag accent">示例</span>' : ''}</div><div class="sr-meta">${esc(b.author || '佚名')} · ${b.analyzedAt ? esc(timeAgo(b.analyzedAt)) : '仅示例数据'}</div></span>${icon('chevron-right')}</a>`).join('') || '<div class="note-empty">还没有来源书籍。</div>'}</div>
            <div class="note-meta">全局画像只由真实已分析书籍 + 全局补充归纳；示例书只用于界面演示，不参与真实归纳。</div>
          </section>
        </aside>
      </div>
    </div>`;
  };

  const paint = () => {
    if (!ctx.isActive()) return;
    container.innerHTML = html();
    const bar = container.querySelector('[data-taste-progress]');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(bar.dataset.tasteProgress) || 0))}%`;
  };

  const loadExamples = async (view) => {
    const g = view?.global;
    if (!g) return;
    const includeSample = Boolean(g.sample || view.sample);
    const prefs = (g.plot_type_prefs || []).slice(0, 6);
    for (const p of prefs) {
      if (state.examples[p.type] !== undefined) continue;
      try {
        const data = await api.get(`/taste/examples/search?q=${encodeURIComponent(p.type)}&kind=plot_type&type=${encodeURIComponent(p.type)}&limit=2&includeSample=${includeSample ? 'true' : 'false'}`);
        state.examples[p.type] = Array.isArray(data?.items) ? data.items : [];
      } catch {
        state.examples[p.type] = null;
      }
      if (ctx.isActive()) paint();
    }
  };

  const handleDone = async (t) => {
    if (!ctx.isActive()) return;
    state.cancelling = false;
    state.lastOutcome = { status: t.status, error: t.error || null };
    if (t.status === 'completed') toast('「我的口味」已重新归纳', 'success');
    else if (t.status === 'cancelled') toast('已取消重新归纳', 'info');
    else if (t.status === 'failed') toast(errorText({ code: t.error?.code, message: t.error?.message }), 'error');
    state.task = { ...t };
    await loadView(false);
    state.task = { ...t };
    state.lastOutcome = { status: t.status, error: t.error || null };
    paint();
  };

  const attachTask = (task) => {
    const taskId = task.id || task.taskId;
    if (!taskId) return;
    closeSub();
    state.task = { ...task, id: taskId };
    state.startError = ''; state.lastOutcome = null; state.cancelling = false;
    paint();
    taskSub = subscribeTask(taskId, {
      onTask(t) {
        if (!ctx.isActive()) return;
        state.task = { ...state.task, ...t, id: taskId };
        schedulePaint();
      },
      onDone(t) { handleDone({ ...t, id: taskId }); },
      onError(err) { if (!ctx.isActive()) return; state.task = null; toast(errorText(err), 'error'); schedulePaint(); },
    });
  };

  const loadView = async (showLoading = true) => {
    if (showLoading) { state.loading = true; state.error = ''; paint(); }
    try {
      const view = await api.get('/taste/global');
      state.view = view;
      state.supplementDraft = view.userSupplement || '';
      state.supplementDirty = false;
      if (!state.task || isTerminalStatus(state.task.status)) {
        // 检查是否有正在进行的「重新归纳」任务（跨刷新接管）
        try {
          const tasks = await api.get('/tasks?type=taste_rebuild&limit=1');
          const latest = tasks?.items?.[0];
          if (latest && ['queued', 'running'].includes(latest.status)) {
            state.loading = false;
            attachTask(latest);
            loadExamples(view);
            return;
          }
        } catch { /* ignore */ }
      }
    } catch (err) {
      state.error = errorText(err);
    }
    state.loading = false;
    paint();
    loadExamples(state.view);
  };

  const saveSupplement = async (value) => {
    if (state.supplementSaving) return;
    state.supplementSaving = true; paint();
    try {
      const data = await api.put('/taste/supplement', { supplement: value });
      state.view = { ...state.view, userSupplement: data.userSupplement ?? value, supplementUpdatedAt: data.supplementUpdatedAt || state.view?.supplementUpdatedAt };
      state.supplementDraft = data.userSupplement ?? value;
      state.supplementDirty = false;
      state.supplementMsg = '已保存并生效';
      toast(value.trim() ? '全局补充已保存' : '全局补充已清空', 'success');
    } catch (err) {
      toast(errorText(err), 'error');
    } finally {
      state.supplementSaving = false; paint();
    }
  };

  const rebuild = async () => {
    if (running()) return;
    state.startError = ''; state.lastOutcome = null;
    try {
      const data = await api.post('/taste/rebuild', {});
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast('已开始重新归纳「我的口味」', 'info');
    } catch (err) {
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint();
      toast(errorText(err), 'error');
    }
  };

  const cancelRebuild = async () => {
    const taskId = state.task?.id;
    if (!taskId || state.cancelling) return;
    state.cancelling = true; paint();
    try { await api.cancelTask(taskId); toast('正在取消重新归纳…', 'info'); }
    catch (err) { state.cancelling = false; paint(); toast(errorText(err), 'error'); }
  };

  const onClick = (ev) => {
    const copyBtn = ev.target.closest('[data-copy]');
    if (copyBtn) { copyWithToast(copyBtn.dataset.copy, '例句已复制'); return; }
    const btn = ev.target.closest('[data-taste-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.tasteAction;
    if (action === 'retry') loadView(true);
    else if (action === 'rebuild') rebuild();
    else if (action === 'cancel-rebuild') cancelRebuild();
    else if (action === 'toggle-original') { state.showOriginal = !state.showOriginal; paint(); }
    else if (action === 'save-supplement') saveSupplement(state.supplementDraft);
    else if (action === 'clear-supplement') { state.supplementDraft = ''; state.supplementDirty = true; state.supplementMsg = ''; paint(); saveSupplement(''); }
  };
  const onInput = (ev) => {
    const t = ev.target.closest('[data-taste-supplement]');
    if (!t) return;
    state.supplementDraft = t.value;
    state.supplementDirty = t.value.trim() !== String(state.view?.userSupplement || '').trim();
    state.supplementMsg = '';
    const hint = container.querySelector('.note-state');
    const btnSave = container.querySelector('[data-taste-action="save-supplement"]');
    if (hint) hint.textContent = state.supplementDirty ? '有未保存的修改' : (String(state.view?.userSupplement || '') ? '已保存并生效' : '暂无补充');
    if (btnSave) btnSave.disabled = state.supplementSaving || !state.supplementDirty;
  };
  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);
  ctx.onCleanup(() => { container.removeEventListener('click', onClick); container.removeEventListener('input', onInput); closeSub(); });

  container.innerHTML = `<div class="page taste-page"><div class="loading-block"><span class="spinner"></span> 正在读取「我的口味」…</div></div>`;
  await loadView(true);
}
