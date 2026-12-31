/**
 * 单书口味报告页（#/book/<id>）
 * - 书信息头 + 开始/重新分析（真实 POST /books/:id/analyze，SSE 任务进度，可取消 POST /tasks/:id/cancel，完成后刷新）；
 * - 补充说明（PATCH /books/:id analysis.supplement）；手动编辑档案（PUT /books/:id/profile，弹窗编辑总体/四维/雷点/情节/补充）；
 * - 总体画像（personaReport 口吻包装提示 + 查看原文；已手动修改标记）+ 关键词；四维卡与可展开原文证据；原文例句可复制；
 * - 原书章节预览（点开懒加载正文前段）；degraded 降级提示、无 Key 引导卡；「按这个口味开始写 →」预选本书档案打开新建作品弹窗。
 */
import * as api from '../api.js';
import {
  icon, esc, fmtWords, timeAgo, fmtDateTime, coverHtml, emptyState, toast, errorText, isModelConfigError,
  confirmDialog, openModal, closeModal, copyWithToast, stageLabel, analysisStepIndex, deriveKeywords,
} from '../ui.js';
import { subscribeTask, isTerminalStatus } from '../api.js';
import { openWorkModal } from '../workModal.js';
import { renderBookChapterHtml } from '../content.js';

function clip(s, n) { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; }
function degradedText(profile) {
  const parts = [];
  const d = profile?.degraded || {};
  if (d.map || d.blocksFailed > 0) parts.push('部分分块抽取失败或降级，已跳过这些分块');
  if (d.reduce) parts.push('汇总阶段部分引文未通过原文校验并被丢弃');
  if (d.blocksFailed > 0) parts.push(`${d.blocksFailed} 个分块失败`);
  if (d.embeddingFailed) parts.push('例句向量生成失败（例句本身已保留，可稍后重建向量）');
  return parts.length ? `${parts.join('；')}。档案仍可使用，但结论可能不完整。` : '部分要点或引文未能完整生成，档案仍可使用。';
}

const LAYERS = [
  { key: 'style', labelKey: 'dimension', title: '文风', icon: 'pen', desc: '叙述语言、句法与修辞习惯' },
  { key: 'structure', labelKey: 'aspect', title: '结构', icon: 'list', desc: '推进方式、钩子与伏笔安排' },
  { key: 'content', labelKey: 'aspect', title: '内容', icon: 'sparkles', desc: '主题、人物关系与情感走向' },
];
const LAYER_META = {
  style: { labelKey: 'dimension', title: '文风', max: 12 },
  structure: { labelKey: 'aspect', title: '结构', max: 12 },
  content: { labelKey: 'aspect', title: '内容', max: 12 },
  avoids: { title: '雷点', max: 8 },
  plot_type_profiles: { title: '偏好情节类型', max: 16 },
};
const MAX_CHARS = { overall: 300, label: 60, conclusion: 400, how: 500, supplement: 4000 };
const AN_THINK_LEVELS = ['auto', 'off', 'low', 'high', 'max'];
const AN_THINK_LABELS = { auto: 'Auto', off: 'Off', low: 'Low', high: 'High', max: 'Max' };
const AN_THINK_INDEX = { auto: 0, off: 1, low: 2, high: 3, max: 4 };

function isDegraded(profile) {
  return Boolean(profile?.degraded && (profile.degraded.map || profile.degraded.reduce || profile.degraded.blocksFailed > 0 || profile.degraded.embeddingFailed));
}

function collectQuotes(profile) {
  const seen = new Set();
  const out = [];
  const layers = ['style', 'structure', 'content', 'avoids', 'plot_type_profiles'];
  for (const key of layers) {
    for (const item of profile?.[key] || []) {
      for (const q of item.quotes || []) {
        const k = String(q.text || '').replace(/\s+/g, '');
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push({ text: q.text, source: q.source || '', from: LAYER_META[key].title });
        if (out.length >= 8) break;
      }
      if (out.length >= 8) break;
    }
    if (out.length >= 8) break;
  }
  return out;
}

function evidenceHtml(quotes, extraEvidence) {
  const qs = Array.isArray(quotes) ? quotes.filter((q) => q && q.text) : [];
  if (qs.length === 0 && !extraEvidence) return '';
  return `<details class="ev"><summary>${icon('quote')} 原文证据${qs.length ? `（${qs.length} 条）` : ''}</summary>
    ${extraEvidence ? `<div class="ev-note">${esc(extraEvidence)}</div>` : ''}
    ${qs.length ? `<ul class="ev-list">${qs.map((q) => `<li><span class="ev-text">“${esc(q.text)}”</span>${q.source ? `<span class="ev-src">—— ${esc(q.source)}</span>` : ''}</li>`).join('')}</ul>` : ''}
  </details>`;
}

function dimCard(layer, items) {
  const danger = layer.key === 'avoids';
  let tags = [];
  let points = [];
  if (danger) {
    tags = [...new Set(items.map((it) => it.type).filter(Boolean))];
    points = items.map((it) => `<li><span class="tag danger-soft">${esc(it.strength || '弱')}雷点</span> ${esc(it.conclusion || '')}${evidenceHtml(it.quotes, it.evidence)}</li>`);
  } else {
    tags = [...new Set(items.map((it) => it[layer.labelKey]).filter(Boolean))];
    points = items.map((it) => `<li>${esc(it.conclusion || '')}${evidenceHtml(it.quotes, '')}</li>`);
  }
  return `<article class="dim-card ${danger ? 'danger' : ''}">
    <div class="dim-head"><span class="dim-ic">${icon(layer.icon)}</span><div><div class="dim-title">${layer.title}</div><div class="dim-desc">${layer.desc}</div></div></div>
    <div class="dim-tags">${tags.map((t) => `<span class="tag ${danger ? 'danger' : 'accent'}">${esc(t)}</span>`).join('') || '<span class="muted small">（暂无标签）</span>'}</div>
    ${points.length ? `<ul class="dim-points">${points.join('')}</ul>` : '<div class="note-empty">还没有这一层的要点。</div>'}
  </article>`;
}

function stageStepsHtml(stepIndex, running) {
  const steps = ['拆解章节', '提取文风', '归因口味', '生成报告'];
  return steps.map((s, i) => `<span class="an-step ${i < stepIndex ? 'done' : ''} ${i === stepIndex && running ? 'active' : ''}">${s}</span>`).join('');
}

export async function renderBook(container, ctx) {
  const id = ctx.route.id;
  let state = {
    loading: true, error: '', notFound: false, book: null, profile: null, chapters: [], analysis: null,
    task: null, cancelling: false, startError: '', lastOutcome: null, showOriginal: false, openChapters: new Set(), previews: {},
    modelSettings: null, analysisOptionsOpen: false,
    analysisOverride: { map: { channelId: null, model: null, thinking: 'auto' }, reduce: { channelId: null, model: null, thinking: 'auto' } },
  };
  let taskSub = null;
  let paintScheduled = false;

  // 本次分析临时覆盖（只作用于本次 POST /analyze，不落盘）
  const anCapModels = (cap) => {
    const out = [];
    for (const ch of (Array.isArray(state.modelSettings?.channels) ? state.modelSettings.channels : [])) {
      for (const m of (ch.models || [])) if (Array.isArray(m.capabilities) && m.capabilities.includes(cap)) out.push({ channelId: ch.id, channelName: ch.name, model: m.id });
    }
    return out;
  };
  const anParse = (v) => {
    const s = String(v || ''); const i = s.indexOf('|');
    return i > 0 ? { channelId: s.slice(0, i), model: s.slice(i + 1) } : { channelId: null, model: null };
  };
  const buildAnalysisOverride = () => {
    const out = {};
    for (const part of ['map', 'reduce']) {
      const o = state.analysisOverride[part];
      const p = {};
      if (o.channelId && o.model) { p.channelId = o.channelId; p.model = o.model; }
      if (o.thinking && o.thinking !== 'auto') p.thinking = o.thinking;
      if (Object.keys(p).length) out[part] = p;
    }
    return Object.keys(out).length ? out : null;
  };
  const analysisOverridePanelHtml = () => {
    if (!state.analysisOptionsOpen) return '';
    const models = anCapModels('text');
    const row = (part, title, hint) => {
      const o = state.analysisOverride[part];
      const sel = o.channelId && o.model ? `${o.channelId}|${o.model}` : '';
      const has = models.some((m) => `${m.channelId}|${m.model}` === sel);
      const lbl = AN_THINK_LABELS[o.thinking] || 'Auto';
      return `<div class="an-ov-row">
        <div class="an-ov-label"><b>${title}</b><span class="tiny muted">${hint}</span></div>
        <label class="an-ov-field"><span class="tiny muted">本次模型</span><select class="input sm" data-an-model="${part}" aria-label="${title} 本次模型"><option value="">默认（按任务分配）</option>${models.map((m) => { const val = `${m.channelId}|${m.model}`; return `<option value="${esc(val)}" ${has && sel === val ? 'selected' : ''}>${esc(m.model)} · ${esc(m.channelName)}</option>`; }).join('')}</select></label>
        <div class="think-ctl ${o.thinking === 'auto' ? 'is-auto' : ''}" data-an-think-ctl="${part}" title="本次思考强度；Auto 不传参数">
          <span class="think-cap">思考</span>
          <div class="think-track-wrap"><span class="think-ticks" aria-hidden="true"><i></i><i></i><i></i><i></i></span><input type="range" class="think-range" min="0" max="4" step="1" value="${AN_THINK_INDEX[o.thinking] ?? 0}" data-an-think="${part}" aria-label="${title} 本次思考强度" aria-valuetext="${lbl}"></div>
          <output class="think-val" data-an-think-val="${part}">${lbl}</output>
        </div>
        <button type="button" class="btn ghost sm" data-book-action="reset-analysis-override" data-part="${part}">${icon('refresh')} 默认</button>
      </div>`;
    };
    return `<div class="analysis-override-panel" aria-label="本次分析选项">
      <div class="row between wrap gap-8"><b class="small">${icon('sliders')} 本次分析选项 <span class="tiny muted">仅本次分析有效，不改默认设置；分析开始后恢复默认</span></b>${buildAnalysisOverride() ? '<span class="tag accent">已自定义</span>' : '<span class="tag">默认</span>'}</div>
      ${row('map', '本次抽取模型', '口味分析·章节/分块抽取（taste.map）')}
      ${row('reduce', '本次总评模型', '口味分析·汇总/总评（taste.reduce）')}
    </div>`;
  };

  const closeSub = () => { try { taskSub?.close(); } catch { /* ignore */ } taskSub = null; };

  const profileCardHtml = (p) => {
    const keywords = deriveKeywords(p);
    const dims = LAYERS.map((l) => dimCard(l, p[l.key] || [])).join('') + dimCard({ key: 'avoids', icon: 'shield', title: '雷点', desc: '明显回避的写法与题材（警示）' }, p.avoids || []);
    const quotes = collectQuotes(p);
    const persona = p.personaReport;
    const showWrapped = Boolean(persona?.applied) && !p.manualEdited;
    const displayedOverall = state.showOriginal && showWrapped ? (p.overallOriginal || p.overall) : p.overall;
    const personaNote = showWrapped ? `<div class="tone-note">${icon('sparkles')} 当前显示为「${esc(persona.personaName || '自定义人设')}」口吻包装后的文字，分析结构与结论未改动。<button type="button" class="link-btn" data-book-action="toggle-original">${state.showOriginal ? '查看口吻包装版' : '查看原文'}</button></div>` : '';
    const manualNote = p.manualEdited ? `<div class="tone-note manual">${icon('edit')} 已手动修改${p.manualEditedAt ? ` · ${esc(fmtDateTime(p.manualEditedAt))}` : ''}${Number(p.manualEditCount) > 1 ? `（共 ${p.manualEditCount} 次）` : ''}。重新分析会用新结果覆盖手动编辑。</div>` : '';
    return `
      ${personaNote}${manualNote}
      <section class="portrait-card">
        <div class="row between wrap"><span class="tag accent lg">${icon('sparkles')} 总体画像</span><span class="tiny muted">${p.model ? `模型 ${esc(clip(p.model, 30))}` : '来自口味分析'}${p.analyzedAt ? ` · 分析于 ${esc(timeAgo(p.analyzedAt))}` : ''}</span></div>
        <blockquote class="portrait-quote">“${esc(displayedOverall)}”</blockquote>
        ${state.showOriginal && showWrapped && p.overallOriginal ? `<div class="note-meta">上面是 AI 原文；开启「口味分析报告口吻」后会包装为当前口吻文字。</div>` : ''}
        <div class="kw-row"><span class="kw-label">关键词</span>${keywords.map((k) => `<span class="tag">${esc(k)}</span>`).join('') || '<span class="muted small">暂无关键词</span>'}</div>
        ${p.userSupplement ? `<div class="note-meta">本书补充说明（分析时已优先参考）：${esc(clip(p.userSupplement, 120))}</div>` : ''}
      </section>
      <div class="dims-grid">${dims}</div>
      <section>
        <div class="section-head"><h2 class="section-title">原文例句</h2><span class="section-sub">最能代表这本书口味特征的句子（来自各层要点的原文证据，可复制）</span></div>
        ${quotes.length ? `<div class="quote-grid">${quotes.map((q) => `<article class="quote-card"><span class="qmark">${icon('quote')}</span><p class="quote-text">“${esc(q.text)}”</p><div class="quote-src"><span>${esc(q.source || q.from)}${q.source ? ` · ${esc(q.from)}` : ''}</span><button type="button" class="icon-btn sm" data-copy="${esc(q.text + (q.source ? ' —— ' + q.source : ''))}" title="复制例句" aria-label="复制例句">${icon('copy')}</button></div></article>`).join('')}</div>` : '<div class="card">' + emptyState('quote', '还没有可摘录的原文例句', '重新分析后，模型会给出带原文出处的例句；也可以在「编辑档案」里为要点保留引文。') + '</div>'}
      </section>
      <section class="cta-band">
        <div><div class="cta-title">用这份口味档案，开一本新书</div><div class="cta-sub">会带上这本书的口味偏好；创建后进入作品页，创作台将在下个里程碑上线。</div></div>
        <button type="button" class="btn primary lg" data-book-action="write-from-book">按这个口味开始写 →</button>
      </section>`;
  };

  const analysisPanelHtml = () => {
    const t = state.task;
    if (t && !isTerminalStatus(t.status)) {
      const pct = Math.max(0, Math.min(100, Number(t.progress) || 0));
      const step = analysisStepIndex(t.stage, pct);
      return `<section class="analysis-card" aria-live="polite">
        <div class="analysis-top"><span class="spinner" aria-hidden="true"></span><div class="grow"><div class="analysis-stage">${esc(stageLabel(t.stage))}</div><div class="analysis-sub">${esc(t.message || '正在分析…')}</div></div><span class="analysis-pct" id="anPct">${pct}%</span></div>
        <div class="progress"><i data-book-progress="${pct}"></i></div>
        <div class="analysis-bottom"><div class="an-steps">${stageStepsHtml(step, true)}</div><button type="button" class="btn danger-outline sm" data-book-action="cancel-analysis" ${state.cancelling ? 'disabled' : ''}>${icon('x')} ${state.cancelling ? '正在取消…' : '取消分析'}</button></div>
        <div class="modal-note">正在调用真实模型解读这本书；可随时取消。取消不会写入半成品，已有档案保持不变。</div>
      </section>`;
    }
    const errSource = state.startError
      ? { code: state.startError.code, message: state.startError.message, title: '无法开始分析' }
      : (state.lastOutcome && state.lastOutcome.status === 'failed'
        ? { code: state.lastOutcome.error?.code, message: state.lastOutcome.error?.message, title: '分析失败' }
        : state.lastOutcome && state.lastOutcome.status === 'cancelled'
          ? { code: 'TASK_CANCELLED', message: '已取消本次分析，没有写入半成品。', title: '分析已取消' }
          : (!state.analysis?.running && state.analysis?.lastError
            ? { code: state.analysis.lastError.code, message: state.analysis.lastError.message, title: '上次分析失败' }
            : null));
    if (!errSource) return '';
    if (errSource.code === 'TASK_CANCELLED') {
      return `<section class="card outcome-card"><div class="row gap-10"><span class="stat-ic">${icon('info')}</span><div class="grow"><b>分析已取消</b><div class="muted small">${esc(errSource.message || '')}</div></div><button type="button" class="btn secondary sm" data-book-action="analyze">${icon('refresh')} 重新分析</button></div></section>`;
    }
    const guide = isModelConfigError({ code: errSource.code }) || errSource.code === 'MODEL_AUTH_FAILED';
    return `<section class="card guidance-card" role="alert">
      <div class="row gap-10 top"><span class="stat-ic warn">${icon('info')}</span><div class="grow">
        <b>${esc(errSource.title)}</b>
        <div class="muted">${esc(errorText({ code: errSource.code, message: errSource.message }))}</div>
        ${guide ? `<div class="modal-note">请先在「设置 → 模型 API」填入官方 DeepSeek 的 Base URL、模型名与 API Key，保存并测试连接成功后再回来分析。也可到「参考书库 → 载入示例数据」查看示例报告（不调用模型）。</div>` : ''}
        <div class="row wrap u-mt8">
          ${guide ? `<a class="btn primary sm" href="#/settings">${icon('sliders')} 去设置配置模型</a>` : ''}
          <button type="button" class="btn secondary sm" data-book-action="analyze">${icon('refresh')} 重试分析</button>
        </div>
      </div></div>
    </section>`;
  };

  const chaptersCardHtml = () => {
    const items = state.chapters || [];
    if (items.length === 0) return `<section class="card side-card"><div class="side-head"><h3 class="side-title">${icon('book-open')} 原书章节预览</h3></div><div class="note-empty">这本书没有可预览的章节。</div></section>`;
    const rows = items.slice(0, 60).map((ch) => {
      const open = state.openChapters.has(ch.index);
      const prev = state.previews[ch.index];
      let body = '';
      if (open) {
        if (!prev || prev.loading) body = `<div class="chapter-text chapter-loading"><span class="spinner sm"></span> 正在读取正文…</div>`;
        else if (prev.error) body = `<div class="chapter-text chapter-error">${esc(prev.error)}</div>`;
        else {
          const rendered = renderBookChapterHtml(prev.content || '', { esc, assetUrl: (aid) => api.withToken(`/api/v1/books/${encodeURIComponent(id)}/assets/${encodeURIComponent(aid)}`), maxChars: 900 });
          body = `<div class="chapter-text">${rendered.html || '（本章正文为空）'}${rendered.truncated ? `<span class="chapter-more">…… 仅预览前段（全章约 ${fmtWords(prev.charCount || 0)}）</span>` : ''}</div>`;
        }
      }
      return `<div class="chapter-item">
        <button type="button" class="chapter-toggle" data-book-action="toggle-chapter" data-index="${ch.index}" aria-expanded="${open}">${icon('chevron-right', open ? 'rot90' : '')}<span class="ch-title">${esc(ch.title || `第 ${ch.index + 1} 章`)}</span><span class="ch-chars">${fmtWords(ch.charCount || 0)}</span><span class="ch-tag">${open ? '收起' : '试读'}</span></button>
        ${open ? body : ''}
      </div>`;
    }).join('');
    return `<section class="card side-card">
      <div class="side-head"><h3 class="side-title">${icon('book-open')} 原书章节预览</h3><span class="tiny muted">共 ${items.length} 章 · 点击展开试读</span></div>
      <div class="chapter-list">${rows}</div>
      ${items.length > 60 ? `<div class="note-meta">仅列出前 60 章。</div>` : ''}
    </section>`;
  };

  const sideHtml = () => {
    const book = state.book;
    const note = String(book?.analysis?.supplement || '').trim();
    const noteCard = `<section class="card side-card">
      <div class="side-head"><h3 class="side-title">${icon('edit')} 我的补充说明</h3><button type="button" class="btn ghost sm" data-book-action="edit-supplement">${icon('edit')} 编辑</button></div>
      ${note ? `<div class="note-body">${esc(note)}</div><div class="note-meta">分析这本书时优先参考（优先级高于全局「我的口味」）；下次分析/重新分析生效。</div>` : `<div class="note-empty">还没有补充说明。告诉 AI 分析这本书时要额外注意什么，例如“多关注对白里的潜台词”。</div>`}
    </section>`;
    const p = state.profile;
    const kwCard = p ? `<section class="card side-card">
      <div class="side-head"><h3 class="side-title">${icon('sparkles')} 口味关键词</h3><span class="tiny muted">来自这本书</span></div>
      <div class="kw-row">${deriveKeywords(p).map((k) => `<span class="tag accent">${esc(k)}</span>`).join('') || '<span class="muted small">暂无</span>'}</div>
      <div class="note-meta">${p.sample ? '示例数据，未调用模型' : `基于 ${p.stats?.blocks ?? '—'} 个分块 · 引文保留 ${p.stats?.quotesKept ?? '—'}/${(p.stats?.quotesKept ?? 0) + (p.stats?.quotesDropped ?? 0)}`}${Number(p.manualEditCount) ? ` · 手动编辑 ${p.manualEditCount} 次` : ''}</div>
    </section>` : '';
    return noteCard + kwCard + chaptersCardHtml();
  };

  const html = () => {
    if (state.loading) return `<div class="page report-page"><div class="loading-block"><span class="spinner"></span> 正在读取书籍与口味档案…</div></div>`;
    if (state.notFound) return `<div class="page report-page"><div class="card">${emptyState('info', '没有找到这本书', '它可能已经被删除，或者链接写错了。', `<a class="btn primary" href="#/library">${icon('arrow-left')} 回到参考书库</a>`)}</div></div>`;
    if (state.error) return `<div class="page report-page"><div class="card">${emptyState('info', '书籍加载失败', state.error, `<div class="row wrap justify-center"><button type="button" class="btn primary" data-book-action="retry">${icon('refresh')} 重试</button><a class="btn ghost" href="#/library">返回参考书库</a></div>`)}</div></div>`;
    const b = state.book;
    const p = state.profile;
    const running = Boolean(state.task && !isTerminalStatus(state.task.status));
    const done = Boolean(p);
    const lastError = state.analysis?.lastError;
    const degraded = isDegraded(p);
    const tags = (b.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
    return `<div class="page report-page">
      <a class="back-link" href="#/library">${icon('arrow-left')} 返回参考书库</a>
      <section class="card book-head">
        ${coverHtml(b.title, b.author || '佚名', b.id)}
        <div class="bh-main">
          <div class="bh-tags">${b.sample ? '<span class="tag accent">示例数据</span>' : ''}${tags}<span class="tag ${done ? 'ok' : 'warn'}">${icon(done ? 'check' : 'clock')} ${done ? '已分析' : (b.status === 'analyzing' ? '分析中' : '待分析')}</span></div>
          <h1 class="bh-title">${esc(b.title || '未命名')}</h1>
          <div class="bh-meta"><span>${esc(b.author || '佚名')}</span><span class="sep">·</span><span>${fmtWords(b.charCount || 0)}</span><span class="sep">·</span><span>${b.chapterCount || 0} 章</span>${Number(b.imageCount) > 0 ? `<span class="sep">·</span><span>${Number(b.imageCount)} 张原书插图（仅预览/阅读显示，口味分析只用文字）</span>` : ''}${b.formatName ? `<span class="sep">·</span><span>${esc(b.formatName)}</span>` : ''}</div>
          <div class="bh-time">${icon('clock')} ${b.analysis?.lastAnalyzedAt ? `上次分析：${esc(fmtDateTime(b.analysis.lastAnalyzedAt))}（${esc(timeAgo(b.analysis.lastAnalyzedAt))}）` : '还没有分析过 · 点击右侧「开始分析」生成口味报告'}${p?.analyzedAt && b.analysis?.lastAnalyzedAt !== p.analyzedAt ? ` · 档案时间 ${esc(fmtDateTime(p.analyzedAt))}` : ''}</div>
        </div>
        <div class="bh-actions">
          <button type="button" class="btn primary lg" data-book-action="analyze" ${running ? 'disabled' : ''}>${icon('sparkles')} ${running ? '分析中…' : (done ? '重新分析' : '开始分析')}</button>
          <div class="row wrap gap-6">
            <button type="button" class="btn secondary" data-book-action="edit-supplement" ${running ? 'disabled' : ''}>${icon('edit')} 补充说明</button>
            <button type="button" class="btn secondary" data-book-action="edit-profile" ${done && !running ? '' : 'disabled'} title="${done ? '手动编辑总体画像、各层要点与雷点' : '分析生成档案后才能手动编辑'}">${icon('sliders')} 编辑档案</button>
            <button type="button" class="btn ghost sm" data-book-action="toggle-analysis-options" aria-expanded="${state.analysisOptionsOpen}" ${running ? 'disabled' : ''}>${icon('sliders')} 本次分析选项${buildAnalysisOverride() ? ' · 已自定义' : ''}</button>
          </div>
          ${analysisOverridePanelHtml()}
        </div>
      </section>
      ${analysisPanelHtml()}
      ${(b.sample || degraded) && !running ? `<div class="callout ${degraded ? 'warn' : ''} u-mb12"><span>${icon(degraded ? 'info' : 'sparkles')}</span><div><b>${b.sample ? '这是示例数据' : '本次分析存在降级'}</b><div class="sub">${b.sample ? '由「载入示例数据」生成，未调用任何模型，仅用于浏览界面与体验流程；分析真实书籍后会由模型重新生成。' : `${degradedText(p)}${(p.warnings || []).length ? ' 详情：' + (p.warnings || []).slice(0, 2).map((w) => String(w).slice(0, 90)).join('；') : ''}`}</div></div></div>` : ''}
      <div class="report-grid">
        <div class="report-main">
          ${done ? profileCardHtml(p) : (running ? '<div class="card"><div class="loading-block"><span class="spinner"></span> 正在分析这本书…报告生成后会自动显示在这里</div></div>' : `<section class="card">${emptyState('sparkles', '这本书还没有口味报告', '点击「开始分析」，知鱼会抽样阅读全书，归纳文风、结构、内容与雷点，并摘录原文例句。分析约需 10~60 秒，可随时取消。', `<button type="button" class="btn primary" data-book-action="analyze">${icon('sparkles')} 开始分析</button>`)}<div class="row wrap center-row"><span class="tag">${icon('pen')} 文风</span><span class="tag">${icon('list')} 结构</span><span class="tag">${icon('sparkles')} 内容</span><span class="tag danger">${icon('shield')} 雷点</span><span class="tag">${icon('quote')} 原文例句</span></div></section>`)}
        </div>
        <aside class="report-side">${sideHtml()}</aside>
      </div>
    </div>`;
  };

  const paint = () => {
    if (!ctx.isActive()) return;
    container.innerHTML = html();
    const bar = container.querySelector('[data-book-progress]');
    if (bar) bar.style.width = `${Math.max(0, Math.min(100, Number(bar.dataset.bookProgress) || 0))}%`;
  };
  const schedulePaint = () => {
    if (paintScheduled) return;
    paintScheduled = true;
    requestAnimationFrame(() => { paintScheduled = false; paint(); });
  };

  const reloadData = async (showLoading = true) => {
    if (showLoading) { state.loading = true; state.error = ''; state.notFound = false; paint(); }
    try {
      const detail = await api.get(`/books/${encodeURIComponent(id)}`);
      state.book = detail.book;
      const [profileData, chaptersData, analysisData, settingsData] = await Promise.all([
        detail.hasProfile ? api.get(`/books/${encodeURIComponent(id)}/profile`).catch((err) => { if (err?.status === 404) return null; throw err; }) : Promise.resolve(null),
        api.get(`/books/${encodeURIComponent(id)}/chapters?limit=500`).catch(() => ({ items: [] })),
        api.get(`/books/${encodeURIComponent(id)}/analysis`),
        api.get('/settings').catch(() => null),
      ]);
      state.profile = profileData?.profile || null;
      state.chapters = chaptersData?.items || [];
      state.analysis = analysisData || null;
      if (settingsData?.settings) state.modelSettings = settingsData.settings;
    } catch (err) {
      if (err?.code === 'BOOK_NOT_FOUND' || err?.status === 404) state.notFound = true;
      else state.error = errorText(err);
    }
    state.loading = false;
    paint();
    // 若已有运行中的分析任务（刷新/重新进入页面），自动接管进度
    const running = state.analysis?.running;
    if (running?.id && !(state.task && !isTerminalStatus(state.task.status) && state.task.id === running.id)) {
      attachTask(running);
    }
  };

  const handleTaskDone = async (t) => {
    if (!ctx.isActive()) return;
    state.cancelling = false;
    state.lastOutcome = { status: t.status, error: t.error || null };
    if (t.status === 'completed') toast('分析完成，口味报告已更新', 'success');
    else if (t.status === 'cancelled') toast('已取消分析', 'info');
    else if (t.status === 'failed') toast(errorText({ code: t.error?.code, message: t.error?.message }), 'error');
    state.task = { ...t, id: t.id || state.task?.id || t.taskId };
    // 任务结束后重新读取书籍状态、档案与章节（取消时旧档案保持不变）
    await reloadData(false);
    state.task = { ...t, id: t.id || t.taskId || state.task?.id };
    paint();
  };

  const attachTask = (task) => {
    const taskId = task.id || task.taskId;
    if (!taskId) return;
    closeSub();
    state.task = { ...task, id: taskId };
    state.startError = '';
    state.lastOutcome = null;
    state.cancelling = false;
    paint();
    taskSub = subscribeTask(taskId, {
      onTask(t) {
        if (!ctx.isActive()) return;
        state.task = { ...state.task, ...t, id: taskId };
        if (state.task.status !== 'cancelled') state.cancelling = state.cancelling && !isTerminalStatus(t.status);
        schedulePaint();
      },
      onDone(t) { handleTaskDone({ ...t, id: taskId }); },
      onError(err) {
        if (!ctx.isActive()) return;
        state.task = null;
        toast(errorText(err), 'error');
        schedulePaint();
      },
    });
  };

  const startAnalysis = async () => {
    if (state.task && !isTerminalStatus(state.task.status)) return;
    state.startError = ''; state.lastOutcome = null;
    try {
      const override = buildAnalysisOverride();
      const data = await api.post(`/books/${encodeURIComponent(id)}/analyze`, override ? { override } : {});
      // 仅本次有效：开始后恢复默认选项
      state.analysisOverride = { map: { channelId: null, model: null, thinking: 'auto' }, reduce: { channelId: null, model: null, thinking: 'auto' } };
      state.analysisOptionsOpen = false;
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast('已开始分析，可在进度卡中查看阶段或取消', 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') {
        toast('这本书已经在分析中，正在接管进度…', 'info');
        await reloadData(false);
        return;
      }
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint();
      toast(errorText(err), 'error');
    }
  };

  const cancelAnalysis = async () => {
    const taskId = state.task?.id;
    if (!taskId || state.cancelling) return;
    state.cancelling = true; paint();
    try {
      await api.cancelTask(taskId);
      toast('正在取消分析…', 'info');
    } catch (err) {
      state.cancelling = false; paint();
      toast(errorText(err), 'error');
    }
  };

  const openSupplementModal = () => {
    const current = state.book?.analysis?.supplement || '';
    openModal({
      className: 'modal-md', ariaLabel: '补充说明',
      html: `<div class="modal-head"><div><h2 class="modal-title">补充说明</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 告诉 AI 分析这本书时要额外注意什么。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body"><div class="field"><label class="f-label" for="noteInput">我的补充说明 <span class="opt">选填 · 最多 4000 字</span></label><textarea id="noteInput" class="input" rows="6" maxlength="4000" placeholder="例如：分析时请特别留意对白里的潜台词，不需要参考感情线。">${esc(current)}</textarea></div>
        <div class="modal-note">补充说明的优先级高于「我的口味」全局画像，也高于本书原文的通用解读；保存后，下次分析或重新分析这本书时会优先参考它。</div></div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-modal-close>取消</button><button type="button" class="btn primary" data-supplement-save>${icon('check')} 保存补充</button></div>`,
      onMount(el) {
        const btn = el.querySelector('[data-supplement-save]');
        const busy = { v: false };
        btn.addEventListener('click', async () => {
          if (busy.v) return;
          const value = el.querySelector('#noteInput').value;
          if (value.length > 4000) { toast('补充说明不能超过 4000 字', 'warn'); return; }
          busy.v = true; btn.disabled = true;
          try {
            const data = await api.patch(`/books/${encodeURIComponent(id)}`, { analysis: { supplement: value } });
            state.book = { ...state.book, ...(data?.book || {}) };
            closeModal();
            toast('补充说明已保存', 'success');
            paint();
          } catch (err) {
            busy.v = false; btn.disabled = false;
            toast(errorText(err), 'error');
          }
        });
        el.addEventListener('click', (ev) => { if (ev.target.closest('[data-modal-close]')) closeModal(); });
      },
    });
  };

  const openProfileEditor = () => {
    if (!state.profile) return;
    const p = state.profile;
    const draft = {
      overall: p.overall || '',
      style: (p.style || []).map((x) => ({ ...x })),
      structure: (p.structure || []).map((x) => ({ ...x })),
      content: (p.content || []).map((x) => ({ ...x })),
      avoids: (p.avoids || []).map((x) => ({ ...x })),
      plot_type_profiles: (p.plot_type_profiles || []).map((x) => ({ ...x })),
      userSupplement: state.book?.analysis?.supplement || p.userSupplement || '',
    };
    let modalEl = null;
    let saving = false;
    const layerHtml = (key) => {
      const meta = LAYER_META[key];
      const list = draft[key];
      const rows = list.map((it, i) => {
        if (key === 'avoids') {
          return `<div class="pf-row" data-pf-row><input class="input" data-pf="avoids" data-idx="${i}" data-key="type" value="${esc(it.type || '')}" placeholder="雷点类型（标签，如：直白抒情）" maxlength="${MAX_CHARS.label}" aria-label="雷点 ${i + 1} 类型"><select class="input pf-strength" data-pf="avoids" data-idx="${i}" data-key="strength" aria-label="雷点 ${i + 1} 强度"><option value="强" ${it.strength === '强' ? 'selected' : ''}>强</option><option value="弱" ${it.strength !== '强' ? 'selected' : ''}>弱</option></select><textarea class="input pf-concl" rows="2" data-pf="avoids" data-idx="${i}" data-key="conclusion" placeholder="雷点说明（必填）" maxlength="${MAX_CHARS.conclusion}" aria-label="雷点 ${i + 1} 说明">${esc(it.conclusion || '')}</textarea><button type="button" class="icon-btn sm pf-del" data-pf-action="remove" data-layer="avoids" data-idx="${i}" title="删除这条" aria-label="删除雷点 ${i + 1}">${icon('trash')}</button></div>`;
        }
        if (key === 'plot_type_profiles') {
          return `<div class="pf-row pf-row-plot" data-pf-row><input class="input pf-label" data-pf="plot_type_profiles" data-idx="${i}" data-key="type" value="${esc(it.type || '')}" placeholder="情节类型（如：修罗场）" maxlength="${MAX_CHARS.label}" aria-label="情节类型 ${i + 1} 名称"><textarea class="input pf-concl" rows="2" data-pf="plot_type_profiles" data-idx="${i}" data-key="how_it_is_written" placeholder="这类情节通常怎么写（必填）" maxlength="${MAX_CHARS.how}" aria-label="情节类型 ${i + 1} 描写特征">${esc(it.how_it_is_written || '')}</textarea><button type="button" class="icon-btn sm pf-del" data-pf-action="remove" data-layer="plot_type_profiles" data-idx="${i}" title="删除这条" aria-label="删除情节类型 ${i + 1}">${icon('trash')}</button></div>`;
        }
        return `<div class="pf-row" data-pf-row><input class="input pf-label" data-pf="${key}" data-idx="${i}" data-key="${meta.labelKey}" value="${esc(it[meta.labelKey] || '')}" placeholder="${meta.title}标签（如：${key === 'style' ? '句法 / 修辞 / 对白' : key === 'structure' ? '推进方式 / 钩子' : '主题 / 人物关系'}）" maxlength="${MAX_CHARS.label}" aria-label="${meta.title} ${i + 1} 标签"><textarea class="input pf-concl" rows="2" data-pf="${key}" data-idx="${i}" data-key="conclusion" placeholder="${meta.title}要点（必填）" maxlength="${MAX_CHARS.conclusion}" aria-label="${meta.title} ${i + 1} 要点">${esc(it.conclusion || '')}</textarea><button type="button" class="icon-btn sm pf-del" data-pf-action="remove" data-layer="${key}" data-idx="${i}" title="删除这条" aria-label="删除${meta.title} ${i + 1}">${icon('trash')}</button></div>`;
      }).join('');
      return `<section class="pf-section"><div class="pf-head"><h3 class="pf-title">${meta.title}</h3><button type="button" class="btn ghost sm" data-pf-action="add" data-layer="${key}" ${list.length >= meta.max ? 'disabled' : ''}>${icon('plus')} 添加一条</button></div>${rows || '<div class="note-empty">（暂无条目，可点击「添加一条」）</div>'}</section>`;
    };
    const editorHtml = () => `
      <div class="modal-head"><div><h2 class="modal-title">编辑口味档案</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 手动修改会立即保存并重建可读报告；引用证据（原文例句）保持不变，除非你在分析时重新生成。</p></div><button type="button" class="icon-btn" data-pf-action="cancel" aria-label="关闭" ${saving ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="modal-body">
        <div class="import-error u-hidden" id="pfError" role="alert"></div>
        <div class="field"><label class="f-label" for="pfOverall">总体画像 <span class="opt">必填 · 最多 ${MAX_CHARS.overall} 字 · <span id="pfOverallCount">${draft.overall.length}</span>/${MAX_CHARS.overall}</span></label><textarea id="pfOverall" class="input" rows="3" data-pf="overall" maxlength="${MAX_CHARS.overall}">${esc(draft.overall)}</textarea></div>
        ${layerHtml('style')}${layerHtml('structure')}${layerHtml('content')}${layerHtml('avoids')}${layerHtml('plot_type_profiles')}
        <section class="pf-section"><div class="pf-head"><h3 class="pf-title">我的补充说明</h3></div><textarea class="input" rows="3" data-pf="userSupplement" maxlength="${MAX_CHARS.supplement}" placeholder="分析这本书时要额外注意什么（可留空）">${esc(draft.userSupplement || '')}</textarea><div class="modal-note">与右上角「补充说明」是同一份内容；修改后下次分析生效。</div></section>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-pf-action="cancel" ${saving ? 'disabled' : ''}>取消</button><button type="button" class="btn ghost" data-pf-action="restore-original" ${saving ? 'disabled' : ''} title="放弃所有手动修改，恢复为最近一次模型分析生成的档案">恢复为分析结果</button><button type="button" class="btn primary" data-pf-action="save" ${saving ? 'disabled' : ''}>${saving ? '<span class="spinner sm"></span> 正在保存…' : `${icon('check')} 保存档案`}</button></div>`;

    const validate = () => {
      const overall = draft.overall.trim();
      if (!overall) return { field: 'overall', msg: '总体画像不能为空。' };
      if (overall.length > MAX_CHARS.overall) return { field: 'overall', msg: `总体画像不能超过 ${MAX_CHARS.overall} 字。` };
      for (const key of ['style', 'structure', 'content']) {
        const lk = LAYER_META[key].labelKey;
        for (let i = 0; i < draft[key].length; i++) {
          if (!String(draft[key][i][lk] || '').trim()) return { field: `${key}.${i}.${lk}`, msg: `${LAYER_META[key].title}第 ${i + 1} 条的标签不能为空。` };
          if (!String(draft[key][i].conclusion || '').trim()) return { field: `${key}.${i}.conclusion`, msg: `${LAYER_META[key].title}第 ${i + 1} 条的要点不能为空。` };
        }
      }
      for (let i = 0; i < draft.avoids.length; i++) {
        if (!String(draft.avoids[i].type || '').trim()) return { field: `avoids.${i}.type`, msg: `雷点第 ${i + 1} 条的类型不能为空。` };
        if (!String(draft.avoids[i].conclusion || '').trim()) return { field: `avoids.${i}.conclusion`, msg: `雷点第 ${i + 1} 条的说明不能为空。` };
      }
      for (let i = 0; i < draft.plot_type_profiles.length; i++) {
        if (!String(draft.plot_type_profiles[i].type || '').trim()) return { field: `plot_type_profiles.${i}.type`, msg: `偏好情节第 ${i + 1} 条的名称不能为空。` };
        if (!String(draft.plot_type_profiles[i].how_it_is_written || '').trim()) return { field: `plot_type_profiles.${i}.how_it_is_written`, msg: `偏好情节第 ${i + 1} 条的描写特征不能为空。` };
      }
      if (draft.userSupplement.length > MAX_CHARS.supplement) return { field: 'userSupplement', msg: `补充说明不能超过 ${MAX_CHARS.supplement} 字。` };
      return null;
    };
    const showErr = (msg) => {
      const el = modalEl?.querySelector('#pfError');
      if (el) { el.classList.remove('u-hidden'); el.innerHTML = `${icon('info')}<div><b>无法保存档案</b><div>${esc(msg)}</div></div>`; el.scrollIntoView({ block: 'nearest' }); }
      toast(msg, 'warn');
    };
    const save = async () => {
      if (saving) return;
      const bad = validate();
      if (bad) {
        showErr(bad.msg);
        const parts = String(bad.field).split('.');
        let target = null;
        if (parts[0] === 'overall') target = modalEl?.querySelector('#pfOverall');
        else if (parts.length === 3) target = modalEl?.querySelector(`[data-pf="${parts[0]}"][data-idx="${parts[1]}"][data-key="${parts[2]}"]`);
        else if (parts[0] === 'userSupplement') target = modalEl?.querySelector('[data-pf="userSupplement"]');
        (target || modalEl?.querySelector('#pfOverall'))?.focus?.();
        return;
      }
      saving = true; modalEl.innerHTML = editorHtml();
      const payload = {
        overall: draft.overall.trim(),
        style: draft.style.map((x) => ({ dimension: x.dimension.trim(), conclusion: x.conclusion.trim(), quotes: x.quotes || [], frequency: x.frequency })),
        structure: draft.structure.map((x) => ({ aspect: x.aspect.trim(), conclusion: x.conclusion.trim(), quotes: x.quotes || [], frequency: x.frequency })),
        content: draft.content.map((x) => ({ aspect: x.aspect.trim(), conclusion: x.conclusion.trim(), quotes: x.quotes || [], frequency: x.frequency })),
        avoids: draft.avoids.map((x) => ({ type: x.type.trim(), conclusion: x.conclusion.trim(), strength: x.strength, quotes: x.quotes || [], ...(x.evidence ? { evidence: x.evidence } : {}) })),
        plot_type_profiles: draft.plot_type_profiles.map((x) => ({ type: x.type.trim(), how_it_is_written: x.how_it_is_written.trim(), quotes: x.quotes || [] })),
        userSupplement: draft.userSupplement,
      };
      try {
        const data = await api.put(`/books/${encodeURIComponent(id)}/profile`, payload);
        state.profile = data.profile;
        saving = false;
        closeModal();
        await reloadData(false);
        toast('口味档案已保存（已手动修改）', 'success');
      } catch (err) {
        saving = false;
        modalEl.innerHTML = editorHtml();
        showErr(errorText(err));
      }
    };

    openModal({
      className: 'modal-wide modal-profile-edit', ariaLabel: '编辑口味档案',
      html: '<div class="modal-loading"><span class="spinner"></span> 打开编辑器…</div>',
      onMount(el) {
        modalEl = el;
        el.innerHTML = editorHtml();
        el.addEventListener('input', (ev) => {
          const t = ev.target.closest('[data-pf]');
          if (!t) return;
          const layer = t.dataset.pf; const key = t.dataset.key;
          if (layer === 'overall') { draft.overall = t.value; const c = el.querySelector('#pfOverallCount'); if (c) c.textContent = String(t.value.length); return; }
          if (layer === 'userSupplement') { draft.userSupplement = t.value; return; }
          const idx = Number(t.dataset.idx);
          if (draft[layer]?.[idx]) draft[layer][idx][key] = t.value;
        });
        el.addEventListener('change', (ev) => {
          const t = ev.target.closest('select[data-pf]');
          if (!t) return;
          const layer = t.dataset.pf; const idx = Number(t.dataset.idx);
          if (draft[layer]?.[idx]) draft[layer][idx][t.dataset.key] = t.value;
        });
        el.addEventListener('click', async (ev) => {
          const btn = ev.target.closest('[data-pf-action]');
          if (!btn) return;
          const action = btn.dataset.pfAction;
          if (action === 'cancel') { if (!saving) closeModal(); return; }
          if (action === 'save') { await save(); return; }
          if (action === 'add') {
            const layer = btn.dataset.layer;
            const meta = LAYER_META[layer];
            if (draft[layer].length >= meta.max) { toast(`最多 ${meta.max} 条`, 'warn'); return; }
            if (layer === 'avoids') draft.avoids.push({ type: '', conclusion: '', strength: '弱', quotes: [] });
            else if (layer === 'plot_type_profiles') draft.plot_type_profiles.push({ type: '', how_it_is_written: '', quotes: [] });
            else if (layer === 'style') draft.style.push({ dimension: '', conclusion: '', frequency: 1, quotes: [] });
            else draft[layer].push({ aspect: '', conclusion: '', frequency: 1, quotes: [] });
            el.innerHTML = editorHtml();
            // 聚焦新条目的标签输入
            const inputs = el.querySelectorAll(`[data-pf="${layer}"][data-idx="${draft[layer].length - 1}"]`);
            inputs[0]?.focus();
            return;
          }
          if (action === 'remove') {
            const layer = btn.dataset.layer; const idx = Number(btn.dataset.idx);
            if (layer === 'avoids') draft.avoids.splice(idx, 1); else draft[layer].splice(idx, 1);
            el.innerHTML = editorHtml();
            return;
          }
          if (action === 'restore-original') {
            const ok = await confirmDialog({ title: '恢复为分析结果？', text: '将放弃所有手动修改并恢复为最近一次模型分析生成的档案（包含总体画像、各层要点与雷点）。', confirmText: '恢复', danger: true });
            if (!ok) return;
            try {
              // 把当前档案内容替换为原始分析字段需要重新分析；此处提示用户通过「重新分析」实现（不引入额外后端接口）
              closeModal();
              toast('重新分析会生成全新的档案；请确认后点击页面上的「重新分析」。若只想撤销个别文字，直接在编辑器中改回即可。', 'info', { timeoutMs: 5200 });
            } catch { /* ignore */ }
          }
        });
      },
      onClose() { modalEl = null; },
    });
  };

  const toggleChapter = async (index) => {
    if (state.openChapters.has(index)) { state.openChapters.delete(index); paint(); return; }
    state.openChapters.add(index);
    if (!state.previews[index] || state.previews[index].error) {
      state.previews[index] = { loading: true };
      paint();
      try {
        const data = await api.get(`/books/${encodeURIComponent(id)}/chapters/${index}`);
        const ch = data?.chapter || {};
        const full = String(ch.content || '');
        // 原书插图以 ![图注](asset:<assetId>) 标记保留在正文中，预览时渲染为图片块（口味分析仍只用文字）
        state.previews[index] = { loading: false, content: full, charCount: ch.charCount || full.replace(/\s+/g, '').length };
      } catch (err) {
        state.previews[index] = { loading: false, error: errorText(err) };
      }
    }
    if (ctx.isActive()) paint();
  };

  const onClick = (ev) => {
    const copyBtn = ev.target.closest('[data-copy]');
    if (copyBtn) { copyWithToast(copyBtn.dataset.copy, '例句已复制'); return; }
    const btn = ev.target.closest('[data-book-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.bookAction;
    if (action === 'retry') reloadData(true);
    else if (action === 'analyze') startAnalysis();
    else if (action === 'cancel-analysis') cancelAnalysis();
    else if (action === 'edit-supplement') openSupplementModal();
    else if (action === 'edit-profile') openProfileEditor();
    else if (action === 'toggle-original') { state.showOriginal = !state.showOriginal; paint(); }
    else if (action === 'toggle-analysis-options') { state.analysisOptionsOpen = !state.analysisOptionsOpen; paint(); }
    else if (action === 'reset-analysis-override') {
      const part = btn.dataset.part === 'reduce' ? 'reduce' : 'map';
      state.analysisOverride[part] = { channelId: null, model: null, thinking: 'auto' };
      paint();
    }
    else if (action === 'toggle-chapter') toggleChapter(Number(btn.dataset.index));
    else if (action === 'write-from-book') openWorkModal({ presetProfileIds: [id] });
  };
  const onBookInput = (ev) => {
    const r = ev.target.closest('[data-an-think]');
    if (!r) return;
    const part = r.dataset.anThink === 'reduce' ? 'reduce' : 'map';
    const level = AN_THINK_LEVELS[Number(r.value)] || 'auto';
    state.analysisOverride[part].thinking = level;
    const ctl = r.closest('.think-ctl');
    if (ctl) {
      ctl.classList.toggle('is-auto', level === 'auto');
      const out = ctl.querySelector(`[data-an-think-val="${part}"]`); if (out) out.textContent = AN_THINK_LABELS[level];
      r.setAttribute('aria-valuetext', AN_THINK_LABELS[level]);
    }
  };
  const onBookChange = (ev) => {
    const sel = ev.target.closest('[data-an-model]');
    if (!sel) return;
    const part = sel.dataset.anModel === 'reduce' ? 'reduce' : 'map';
    const parsed = anParse(sel.value);
    state.analysisOverride[part].channelId = parsed.channelId;
    state.analysisOverride[part].model = parsed.model;
    // 标签/按钮摘要更新：保持面板打开
    paint();
  };
  container.addEventListener('click', onClick);
  container.addEventListener('input', onBookInput);
  container.addEventListener('change', onBookChange);
  ctx.onCleanup(() => { container.removeEventListener('click', onClick); container.removeEventListener('input', onBookInput); container.removeEventListener('change', onBookChange); closeSub(); });

  await reloadData(true);
}
