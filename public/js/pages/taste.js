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
  analysisStepIndex, emit, copyWithToast, fmtWords,
} from '../ui.js';
import { openQuestionnaireModal } from '../questionnaire.js';

const REBUILD_STEPS = ['读取单书报告', '聚合口味偏好', '生成全局画像', '保存'];

function prefChips(list, key) {
  return (list || []).map((e) => `<span class="tag ${key === 'avoids' ? 'danger-soft' : 'accent'}">${esc(e[key] || '')}${e.confidence ? ` <span class="chip-mini">${esc(e.confidence)}</span>` : ''}${e.books ? `<span class="chip-mini">${esc(e.books)} 本</span>` : ''}</span>`).join('');
}

export async function renderTaste(container, ctx) {
  let state = {
    loading: true, error: '', view: null, examples: {}, task: null, cancelling: false, startError: '', lastOutcome: null,
    showOriginal: false, supplementDraft: '', supplementDirty: false, supplementSaving: false, supplementMsg: '',
    // v0.4.0：多书对比/时间线、导出卡片风格
    compare: { ids: [], data: null, loading: false, error: '', picked: new Set() },
    exportTheme: 'light',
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

  const clipS = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; };
  const starStr = (n) => (Number.isInteger(n) && n >= 1 && n <= 5 ? '★'.repeat(n) + '☆'.repeat(5 - n) : '');
  const ratingTag = (n) => (Number.isInteger(n) && n >= 1 && n <= 5 ? `<span class="book-rating taste-rating" title="我的评分 ${n}/5" aria-label="评分 ${n} 星">${starStr(n)}</span>` : '');

  const loadCompare = async (idsOverride = null) => {
    const ids = idsOverride || [...state.compare.picked];
    if (ids.length < 2 || ids.length > 4) { toast('多书对比请选择 2–4 本书', 'warn'); return; }
    state.compare.loading = true; state.compare.error = ''; paint();
    try {
      const data = await api.get(`/taste/compare?ids=${encodeURIComponent(ids.join(','))}`);
      if (ctx.isActive()) { state.compare.data = data; state.compare.ids = ids; }
    } catch (err) { if (ctx.isActive()) state.compare.error = errorText(err); }
    state.compare.loading = false;
    if (ctx.isActive()) paint();
  };

  const openQuestionnaire = async () => {
    let q = state.view?.questionnaire;
    if (!q || !Array.isArray(q.questions) || q.questions.length === 0) {
      try { q = await api.get('/taste/questionnaire'); } catch (err) { toast(errorText(err), 'error'); return; }
    }
    const res = await openQuestionnaireModal({
      questions: q.questions || [], initialAnswers: q.answers || null,
      title: q.questionnaire?.title || '冷启动口味问卷', intro: q.questionnaire?.intro || '',
      onSubmit: async (answers) => {
        const data = await api.post('/taste/questionnaire', { answers });
        await loadView(false);
        toast(data?.fallback ? '已用本地模板生成临时口味画像（未配置可用模型）' : '已根据问卷生成临时口味画像', 'success');
      },
    });
    if (res?.submitted && ctx.isActive()) await loadView(false);
  };

  const downloadText = (filename, content, mime) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { try { a.remove(); } catch { /* ignore */ } URL.revokeObjectURL(url); }, 1500);
  };

  const buildCardData = () => {
    const v = state.view || {};
    const g = v.global;
    const q = v.questionnaire || null;
    const qp = q?.profile || null;
    const realG = Boolean(g && !g.sample);
    const src = realG ? g : qp;
    if (!src) return null;
    const fromQuestionnaire = !realG && Boolean(qp);
    const books = (v.analyzedBooks || []).filter((b) => !b.sample);
    const agg = {};
    for (const b of books) {
      for (const s of (b.styleScores || [])) {
        if (!s || !s.dimension) continue;
        const cur = agg[s.dimension] || { sum: 0, n: 0 };
        cur.sum += Number(s.score) || 0; cur.n += 1; agg[s.dimension] = cur;
      }
    }
    const styleScores = Object.entries(agg).map(([dimension, x]) => ({ dimension, score: Math.round((x.sum / Math.max(1, x.n)) * 10) / 10, n: x.n })).sort((a, b) => b.score - a.score);
    return {
      fromQuestionnaire, provisional: Boolean(fromQuestionnaire && qp?.provisional),
      source: fromQuestionnaire ? 'questionnaire' : 'books', questionnaireUsed: Boolean(qp),
      summary: src.summary || '', stylePrefs: src.style_prefs || [], plotTypePrefs: src.plot_type_prefs || [],
      contentPrefs: src.content_prefs || [], avoids: src.avoids || [],
      books: books.map((b) => ({ title: b.title, rating: b.rating ?? null, note: b.note || '', analyzedAt: b.analyzedAt || null })),
      styleScores, generatedAt: realG ? g.generatedAt : (q?.updatedAt || new Date().toISOString()),
    };
  };

  const cardMarkdown = (d) => {
    const L = [];
    L.push('# 我的口味卡片'); L.push('');
    L.push(`> 生成日期：${fmtDateTime(new Date().toISOString())}`);
    L.push(`> 来源：${d.fromQuestionnaire ? '冷启动口味问卷（临时画像，建议导入书籍校准）' : '已分析书籍'}${d.questionnaireUsed && !d.fromQuestionnaire ? ' + 问卷参考' : ''}${d.provisional ? ' · provisional' : ''}`);
    L.push(''); L.push('## 总体画像'); L.push(''); L.push(`> ${d.summary}`); L.push('');
    const pref = (title, arr, key) => {
      if (!arr.length) return;
      L.push(`## ${title}`); L.push('');
      for (const e of arr) L.push(`- ${e[key] || e.pref || ''}${e.confidence ? `（置信度 ${e.confidence}）` : ''}`);
      L.push('');
    };
    pref('喜欢的文风', d.stylePrefs, 'pref');
    pref('偏好的情节类型', d.plotTypePrefs, 'type');
    pref('内容偏好', d.contentPrefs, 'pref');
    pref('雷点 / 回避', d.avoids, 'type');
    if (d.styleScores.length) {
      L.push('## 文风评分（来源书籍平均）'); L.push('');
      for (const s of d.styleScores) L.push(`- ${s.dimension}：${s.score}/10（${s.n} 本）`);
      L.push('');
    }
    L.push('## 来源书籍与评分'); L.push('');
    if (d.books.length) {
      for (const b of d.books) L.push(`- 《${b.title}》${b.rating ? starStr(b.rating) : '（未评分）'}${b.analyzedAt ? ` · 分析于 ${String(b.analyzedAt).slice(0, 10)}` : ''}${b.note ? ` · 我的说明：${b.note}` : ''}`);
    } else L.push('- （暂无已分析书籍；本卡片来自问卷）');
    L.push(''); L.push('---'); L.push(''); L.push('以上是默认偏好，不是硬性限制。');
    return L.join('\n');
  };

  const cardHtml = (d, theme) => {
    const e = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const dark = theme === 'dark';
    const c = dark
      ? { bg: '#12161d', card: '#1a2029', ink: '#edf1f7', ink2: '#a7b1c2', line: '#2e3746', accent: '#7fb3ff', accentBg: '#1f2f4a', danger: '#ff9a92', dangerBg: '#3a2222' }
      : { bg: '#f1f5fb', card: '#ffffff', ink: '#172033', ink2: '#5b677a', line: '#dfe6f0', accent: '#2f6fed', accentBg: '#eaf1ff', danger: '#c9403a', dangerBg: '#fdeceb' };
    const tags = (arr, key, danger = false) => (arr || []).map((x) => `<span class="tag${danger ? ' danger' : ''}">${e(x[key] || x.pref || '')}</span>`).join('');
    const scores = (d.styleScores || []).map((s) => `<div class="score"><span>${e(s.dimension)}</span><b>${s.score}/10</b></div>`).join('');
    const books = (d.books || []).map((b) => `<li>《${e(b.title)}》 ${b.rating ? starStr(b.rating) : '（未评分）'}${b.note ? ` · ${e(b.note)}` : ''}</li>`).join('');
    const sourceText = d.fromQuestionnaire ? '冷启动口味问卷（临时画像，建议导入书籍校准）' : '已分析书籍';
    return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>我的口味卡片 · 知鱼 DeepFin</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:${c.bg};color:${c.ink};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Microsoft YaHei',sans-serif;padding:32px 16px;line-height:1.65}
.card{max-width:780px;margin:0 auto;background:${c.card};border:1px solid ${c.line};border-radius:20px;padding:36px 38px 28px}
.brand{display:flex;align-items:center;gap:8px;color:${c.accent};font-weight:700;font-size:13px;letter-spacing:.05em}
h1{font-size:28px;margin:10px 0 6px}
.meta{color:${c.ink2};font-size:12.5px}
.overall{margin:22px 0;padding:18px 20px;border-radius:14px;background:${c.accentBg};font-size:18px;line-height:1.7;border-left:4px solid ${c.accent}}
h2{font-size:13px;margin:22px 0 8px;color:${c.ink2};letter-spacing:.08em}
.tags{display:flex;flex-wrap:wrap;gap:6px}
.tag{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12.5px;background:${c.accentBg};border:1px solid ${c.line}}
.tag.danger{background:${c.dangerBg};color:${c.danger}}
ul{margin:6px 0;padding-left:18px;font-size:13.5px}
ul li{margin:3px 0}
.scores{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 22px;font-size:13px}
.score{display:flex;justify-content:space-between;border-bottom:1px dashed ${c.line};padding:4px 0}
.foot{margin-top:26px;padding-top:14px;border-top:1px solid ${c.line};color:${c.ink2};font-size:12px}
.badge{display:inline-block;padding:1px 8px;border-radius:999px;font-size:11.5px;border:1px solid ${c.line};color:${c.accent};margin-left:6px}
@media print{body{background:#fff;padding:0}.card{border:none;box-shadow:none}}
</style></head>
<body><main class="card">
  <div class="brand">知鱼 DeepFin · TASTE CARD</div>
  <h1>我的口味卡片${d.provisional ? '<span class="badge">来自问卷 · 临时</span>' : ''}</h1>
  <div class="meta">生成日期：${e(fmtDateTime(new Date().toISOString()))} · 来源：${e(sourceText)}${d.questionnaireUsed && !d.fromQuestionnaire ? ' + 问卷参考' : ''}</div>
  <div class="overall">“${e(d.summary)}”</div>
  ${(d.stylePrefs || []).length ? `<h2>喜欢的文风</h2><div class="tags">${tags(d.stylePrefs, 'pref')}</div>` : ''}
  ${(d.plotTypePrefs || []).length ? `<h2>偏好的情节类型</h2><div class="tags">${tags(d.plotTypePrefs, 'type')}</div>` : ''}
  ${(d.contentPrefs || []).length ? `<h2>内容偏好</h2><div class="tags">${tags(d.contentPrefs, 'pref')}</div>` : ''}
  ${(d.avoids || []).length ? `<h2>雷点 / 回避</h2><div class="tags">${tags(d.avoids, 'type', true)}</div>` : ''}
  ${scores ? `<h2>文风评分（来源书籍平均）</h2><div class="scores">${scores}</div>` : ''}
  <h2>来源书籍与评分</h2>
  ${books ? `<ul>${books}</ul>` : '<div class="meta">（暂无已分析书籍；本卡片来自问卷）</div>'}
  <div class="foot">以上是默认偏好，不是硬性限制。 · 本卡片由知鱼 DeepFin 在本机生成，不含任何密钥或外部数据。</div>
</main></body></html>`;
  };

  const exportCard = (kind) => {
    const d = buildCardData();
    if (!d) { toast('还没有可导出的口味画像：先做口味问卷，或分析至少一本书', 'warn'); return; }
    if (kind === 'html') {
      downloadText('我的口味卡片.html', cardHtml(d, state.exportTheme === 'dark' ? 'dark' : 'light'), 'text/html;charset=utf-8');
      toast('已导出口味卡片（HTML，可打印/另存为 PDF 或图片）', 'success');
    } else {
      downloadText('我的口味卡片.md', cardMarkdown(d), 'text/markdown;charset=utf-8');
      toast('已导出口味卡片（Markdown）', 'success');
    }
  };

  const timelineHtml = (items) => {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return '<div class="note-empty">还没有已分析的真实书籍；分析后会在这里按时间排列。</div>';
    return `<div class="timeline" data-taste-timeline>${list.map((t) => `<div class="tl-item"><span class="tl-dot"></span><div class="tl-body"><div class="row wrap gap-6"><b class="tl-time">${esc(t.analyzedAt ? fmtDateTime(t.analyzedAt) : '—')}</b><a href="#/book/${encodeURIComponent(t.bookId)}">《${esc(t.title)}》</a>${ratingTag(t.rating)}</div><div class="tl-overall small">“${esc(clipS(t.overall, 120))}”</div><div class="kw-row">${(t.topPlotTypes || []).map((x) => `<span class="tag accent">${esc(x)}</span>`).join('')}${(t.avoids || []).slice(0, 2).map((x) => `<span class="tag danger-soft">${esc(x)}</span>`).join('')}</div></div></div>`).join('')}</div>`;
  };

  const compareSectionHtml = () => {
    const all = (state.view?.analyzedBooks || []).filter((b) => !b.sample);
    const cmp = state.compare;
    const picked = [...cmp.picked];
    const fallbackTimeline = all.slice().sort((a, b) => String(a.analyzedAt || '').localeCompare(String(b.analyzedAt || ''))).map((b) => ({ bookId: b.bookId, title: b.title, rating: b.rating, analyzedAt: b.analyzedAt, overall: b.overall || '', topPlotTypes: b.topPlotTypes || [] }));
    const picker = all.length >= 2
      ? `<div class="cmp-picker"><span class="tiny muted">选择 2–4 本已分析书籍：</span>${all.map((b) => `<label class="cmp-pick ${cmp.picked.has(b.bookId) ? 'on' : ''}"><input type="checkbox" data-taste-cmp-book="${esc(b.bookId)}" ${cmp.picked.has(b.bookId) ? 'checked' : ''}><span>《${esc(b.title)}》</span>${ratingTag(b.rating)}</label>`).join('')}<button type="button" class="btn primary sm" data-taste-action="compare" ${cmp.loading || picked.length < 2 || picked.length > 4 ? 'disabled' : ''}>${cmp.loading ? '<span class="spinner sm"></span> 对比中…' : `${icon('check')} 对比所选（${picked.length}/4）`}</button></div>`
      : '<div class="note-empty">至少需要 2 本已分析的真实书籍才能做多书对比。</div>';
    let result = '';
    const data = cmp.data;
    if (data && Array.isArray(data.books) && data.books.length) {
      const books = data.books; const c = data.comparison || {};
      const booksHtml = books.map((b) => `<article class="cmp-book"><div class="row wrap gap-6"><a href="#/book/${encodeURIComponent(b.bookId)}"><b>《${esc(b.title)}》</b></a>${ratingTag(b.rating)}<span class="tiny muted">${fmtWords(b.wordCount)} · ${b.chapterCount} 章</span></div><div class="cmp-overall">“${esc(b.overall)}”</div><div class="tiny muted">${esc(b.author || '佚名')} · 分析于 ${esc(b.analyzedAt ? fmtDateTime(b.analyzedAt) : '—')}${b.note ? ` · 我的说明：${esc(b.note)}` : ''}</div></article>`).join('');
      const dims = c.styleDimensions || [];
      const scoreTable = dims.length
        ? `<div class="cmp-table-wrap"><table class="cmp-table"><thead><tr><th>文风维度</th>${books.map((b) => `<th>${esc(clipS(b.title, 16))}</th>`).join('')}<th>差异</th></tr></thead><tbody>${dims.map((d) => `<tr><td>${esc(d.dimension)}</td>${books.map((b) => { const row = (d.rows || []).find((r) => r.bookId === b.bookId); return `<td>${row ? `<b>${row.score}</b>/10${row.weight !== 1 ? ` <span class="tiny muted">×${row.weight}</span>` : ''}` : '—'}</td>`; }).join('')}<td>${d.spread != null ? `<span class="tag ${d.spread >= 1.5 ? 'accent' : ''}">差 ${d.spread}</span>` : '—'}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="tiny muted">所选书籍没有文风评分（score）数据；重新总评后会生成。</div>';
      const setBlock = (title, s) => {
        const shared = (s?.shared || []); const partial = (s?.partial || []);
        return `<div class="cmp-set"><div class="cmp-set-title">${esc(title)}</div><div class="cmp-set-row"><span class="kw-label">共同点</span>${shared.length ? shared.map((x) => `<span class="tag accent">${esc(x)}</span>`).join('') : '<span class="tiny muted">无共同项</span>'}</div><div class="cmp-set-row"><span class="kw-label">差异</span>${partial.length ? partial.map((x) => `<span class="tag" title="${esc((x.books || []).map((id) => books.find((b) => b.bookId === id)?.title || id).join('、'))}">${esc(x.value)} <span class="chip-mini">${x.count}/${books.length} 本</span></span>`).join('') : '<span class="tiny muted">无明显差异</span>'}</div></div>`;
      };
      result = `<div class="cmp-books" data-taste-compare-result>${booksHtml}</div>
        ${scoreTable}
        ${setBlock('偏好情节类型', c.plotTypes)}
        ${setBlock('雷点 / 回避', c.avoids)}
        ${setBlock('文风偏好', c.stylePrefs)}`;
    }
    return `<section class="section" data-taste-compare>
      <div class="section-head"><h2 class="section-title">${icon('list')} 多书对比</h2><span class="section-sub">并排对比总体画像、评分、文风评分、偏好情节类型与雷点（纯本地算法，不调用模型）</span></div>
      ${picker}
      ${cmp.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>对比失败</b><div>${esc(cmp.error)}</div></div></div>` : ''}
      ${result}
    </section>
    <section class="section" data-taste-timeline-section>
      <div class="section-head"><h2 class="section-title">${icon('clock')} 口味时间线</h2><span class="section-sub">按分析时间排列已分析书籍的评分、总体画像与偏好变化</span></div>
      ${timelineHtml(data?.timeline || fallbackTimeline)}
    </section>`;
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
    const sourceChips = allSources.map((b) => `<a class="source-chip" href="#/book/${encodeURIComponent(b.bookId)}">${coverHtml(b.title, b.author, b.bookId, 'xs')}${esc(b.title)}${ratingTag(b.rating)}${b.sample ? ' <span class="chip-mini">示例</span>' : ''}</a>`).join('');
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
    const emptyGuide = !g ? `<section class="card">${emptyState('sparkles', '还没有全局「我的口味」', realSources.length === 0 ? '可以先做一份冷启动口味问卷生成临时画像；或分析至少一本真实（非示例）的参考书，知鱼才能从多本书里归纳你的偏好。' : '已检测到真实参考书，点击「重新归纳」生成全局口味画像。', `<div class="row wrap justify-center"><a class="btn primary" href="#/library">${icon('book-open')} 去参考书库分析书籍</a><button type="button" class="btn secondary" data-taste-action="open-questionnaire">${icon('sparkles')} 做口味问卷</button>${realSources.length ? `<button type="button" class="btn secondary" data-taste-action="rebuild">${icon('sparkles')} 重新归纳</button>` : ''}</div>`)}</section>` : '';
    const q = v.questionnaire || null;
    const qp = q?.profile || null;
    const qCard = qp
      ? `<section class="card q-card" data-questionnaire-profile><div class="row between wrap gap-8"><div class="row wrap gap-6"><span class="tag accent">${icon('sparkles')} 来自问卷的临时口味画像</span><span class="tag warn">建议导入书籍校准</span></div><button type="button" class="btn secondary sm" data-taste-action="open-questionnaire">${icon('refresh')} 重新做问卷</button></div><div class="taste-quote small">“${esc(qp.summary || '')}”</div><div class="kw-row">${(qp.style_prefs || []).slice(0, 3).map((p) => `<span class="tag">${esc(p.pref || '')}</span>`).join('')}${(qp.plot_type_prefs || []).slice(0, 4).map((p) => `<span class="tag accent">${esc(p.type || '')}</span>`).join('')}${(qp.avoids || []).slice(0, 3).map((p) => `<span class="tag danger-soft">${esc(p.type || '')}</span>`).join('')}</div><div class="note-meta">${q.updatedAt ? `生成于 ${esc(fmtDateTime(q.updatedAt))} · ` : ''}${q.fallback ? '本地模板兜底（未调用模型）' : '由问卷 + taste.global 生成'}${qp.provisional ? ' · 临时画像 provisional' : ''} · 已重做 ${q.historyCount || 1} 次。之后分析书籍时以书籍为主、问卷仅作补充参考；用户补充说明优先级最高。</div></section>`
      : `<section class="card q-card" data-questionnaire-entry><div class="row between wrap gap-8"><div class="grow"><b>${icon('sparkles')} 还没有分析书籍？先做一份冷启动口味问卷</b><div class="tiny muted">用几分钟告诉我们你喜欢读什么、受不了什么；完成后生成一份临时口味画像，之后导入并分析书籍会自动校准、以书籍为主。</div></div><button type="button" class="btn primary sm" data-taste-action="open-questionnaire">${icon('sparkles')} 做口味问卷</button></div></section>`;
    const hasImg = Boolean(g || qp);
    const exportCardHtml = `<section class="card export-card" aria-label="导出口味卡片" data-taste-export><div class="row between wrap gap-8"><div class="grow"><b>${icon('download')} 导出口味卡片</b><div class="tiny muted">一页卡片：总体画像、喜欢的文风、偏好情节类型、雷点、来源书与评分、生成日期与来源（问卷 / 书籍）。可下载 Markdown，或自包含可打印 HTML（E 亮色 / F 暗色）。</div></div><div class="row wrap gap-6"><select class="input sm" data-taste-export-theme aria-label="HTML 卡片风格"><option value="light" ${state.exportTheme !== 'dark' ? 'selected' : ''}>E 亮色</option><option value="dark" ${state.exportTheme === 'dark' ? 'selected' : ''}>F 暗色</option></select><button type="button" class="btn secondary sm" data-taste-action="export-md" ${hasImg ? '' : 'disabled'}>${icon('download')} 导出 Markdown</button><button type="button" class="btn primary sm" data-taste-action="export-html" ${hasImg ? '' : 'disabled'}>${icon('download')} 导出 HTML 卡片</button></div></div>${hasImg ? '' : '<div class="tiny muted u-mt8">先做口味问卷，或分析至少一本书，就可以导出口味卡片。</div>'}</section>`;
    return `<div class="page taste-page">
      <header class="page-head">
        <div><h1 class="page-title">我的口味</h1><p class="page-sub">知鱼从你导入并分析过的参考书里，持续归纳出的全局阅读口味。它不是固定死的——每分析一本新书都会自动参考并据此校准。</p></div>
        <div class="page-actions"><button type="button" class="btn secondary" data-taste-action="rebuild" ${isRunning || realSources.length === 0 ? 'disabled' : ''} title="${realSources.length === 0 ? '至少需要一本已分析的真实书籍' : '按已分析的真实书籍重新归纳全局口味'}">${icon('refresh')} ${isRunning ? '正在重新归纳…' : '重新归纳'}</button></div>
      </header>
      ${taskPanelHtml()}
      ${qCard}
      ${exportCardHtml}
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
          ${compareSectionHtml()}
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
            <div class="source-list">${allSources.map((b) => `<a class="source-row" href="#/book/${encodeURIComponent(b.bookId)}">${coverHtml(b.title, b.author, b.bookId, 'xs')}<span class="grow"><div class="sr-name">《${esc(b.title)}》${ratingTag(b.rating)}${b.sample ? ' <span class="tag accent">示例</span>' : ''}</div><div class="sr-meta">${esc(b.author || '佚名')} · ${b.analyzedAt ? esc(timeAgo(b.analyzedAt)) : '仅示例数据'}</div></span>${icon('chevron-right')}</a>`).join('') || '<div class="note-empty">还没有来源书籍。</div>'}</div>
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
    const real = (state.view?.analyzedBooks || []).filter((b) => !b.sample);
    if (real.length >= 2 && !state.compare.data && !state.compare.loading && state.compare.picked.size === 0) {
      state.compare.picked = new Set(real.slice(0, 2).map((b) => b.bookId));
      loadCompare([...state.compare.picked]);
    }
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
    else if (action === 'open-questionnaire') openQuestionnaire();
    else if (action === 'compare') loadCompare();
    else if (action === 'export-md') exportCard('md');
    else if (action === 'export-html') exportCard('html');
  };
  const onChange = (ev) => {
    const cmp = ev.target.closest('[data-taste-cmp-book]');
    if (cmp) {
      const bid = cmp.dataset.tasteCmpBook;
      if (cmp.checked) {
        if (state.compare.picked.size >= 4 && !state.compare.picked.has(bid)) { cmp.checked = false; toast('多书对比最多选择 4 本书', 'warn'); return; }
        state.compare.picked.add(bid);
      } else state.compare.picked.delete(bid);
      paint();
      return;
    }
    const themeSel = ev.target.closest('[data-taste-export-theme]');
    if (themeSel) { state.exportTheme = themeSel.value === 'dark' ? 'dark' : 'light'; return; }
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
  container.addEventListener('change', onChange);
  ctx.onCleanup(() => { container.removeEventListener('click', onClick); container.removeEventListener('input', onInput); container.removeEventListener('change', onChange); closeSub(); });

  container.innerHTML = `<div class="page taste-page"><div class="loading-block"><span class="spinner"></span> 正在读取「我的口味」…</div></div>`;
  await loadView(true);
}
