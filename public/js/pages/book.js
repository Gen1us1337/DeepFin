/**
 * 单书页（#/book/<id>）— v0.2.0 阶段 2
 * - 顶部三个 tab：「口味报告」「章节分析」「关键词找情节」（#keywordRankingMount：确定性关键词检索 + AI 关键词建议 + 勾选章节批量分析）；
 * - 头部操作区：主按钮（开始分析 / 继续分析 / 重新开始 按状态切换）+ 分析方式下拉（逐章分析（默认）/ 整本分析）
 *   + 分析选项小弹出（分批发送开关/每批最多章数与字数、精简固定上下文、引文降级、并发数、本次分析模型覆盖 map/reduce、S1/S5 快捷开关、估算）；
 *   进行中显示「取消分析」；≥1 章已完成逐章分析时显示「立即总评」（总评缺失或过期时高亮）；
 * - 章节分析 tab：进度摘要、筛选（全部/已分析/未分析/失败）+ 搜索、章节列表（分批加载，每页 100 章）、
 *   单章分析/重新分析、展开详情（要点/人物/情节类型/文笔/结构/引文证据/套路词命中）；
 * - 口味报告 tab：原口味档案卡 + S1 文笔指纹 + S2 文风打分卡 + S6 视角/角色口吻（折叠）+ 基于章节数与过期提示；
 *   编辑档案弹窗支持编辑 S2 分值/权重/依据 与 S6 描述；
 * - 补充说明、口吻原文切换、原文例句、原书章节预览保留；所有请求走同源 /api/v1。
 */
import * as api from '../api.js';
import {
  icon, esc, fmtWords, fmtNum, timeAgo, fmtDateTime, coverHtml, emptyState, toast, errorText, isModelConfigError,
  confirmDialog, openModal, closeModal, copyWithToast, stageLabel, analysisStepIndex, deriveKeywords,
} from '../ui.js';
import { subscribeTask, isTerminalStatus } from '../api.js';
import { openWorkModal } from '../workModal.js';
import { renderBookChapterHtml } from '../content.js';

function clip(s, n) { const t = String(s || ''); return t.length > n ? `${t.slice(0, n)}…` : t; }
function degradedText(profile) {
  const parts = [];
  const d = profile?.degraded || {};
  if (d.map || d.blocksFailed > 0 || d.chaptersFailed > 0 || d.chaptersDegraded > 0) parts.push('部分章节分析失败或降级（引文未通过逐字校验的已丢弃）');
  if (d.reduce) parts.push('总评阶段部分引文未通过原文校验并被丢弃');
  if (d.blocksFailed > 0) parts.push(`${d.blocksFailed} 个分块失败`);
  if (d.chaptersFailed > 0) parts.push(`${d.chaptersFailed} 章分析失败`);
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
const MAX_CHARS = { overall: 300, label: 60, conclusion: 400, how: 500, supplement: 4000, scoreEvidence: 160, povDesc: 400 };
const AN_THINK_LEVELS = ['auto', 'off', 'low', 'high', 'max'];
const AN_THINK_LABELS = { auto: 'Auto', off: 'Off', low: 'Low', high: 'High', max: 'Max' };
const AN_THINK_INDEX = { auto: 0, off: 1, low: 2, high: 3, max: 4 };
const SCENE_TAG_CLASS = { 对话: 'accent', 打斗: 'danger', 心理: 'accent', 章末钩子: 'warn', 转折: 'warn', 冲突: 'danger', 爽点: 'ok' };
const STATUS_META = { done: ['已分析', 'ok'], failed: ['失败', 'danger'], pending: ['未分析', ''], analyzing: ['分析中', 'warning'], skipped: ['空章', ''], ignored: ['已忽略', ''] };

function isDegraded(profile) {
  return Boolean(profile?.degraded && (profile.degraded.map || profile.degraded.reduce || profile.degraded.blocksFailed > 0 || profile.degraded.embeddingFailed || profile.degraded.chaptersFailed > 0));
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

function evidenceHtml(quotes, extraEvidence, tag) {
  const qs = Array.isArray(quotes) ? quotes.filter((q) => q && q.text) : [];
  if (qs.length === 0 && !extraEvidence) return '';
  return `<details class="ev"${tag ? ` data-ev-tag="${esc(tag)}"` : ''}><summary>${icon('quote')} 原文证据${qs.length ? `（${qs.length} 条）` : ''}</summary>
    ${extraEvidence ? `<div class="ev-note">${esc(extraEvidence)}</div>` : ''}
    ${qs.length ? `<ul class="ev-list">${qs.map((q) => `<li><span class="ev-text">“${esc(q.text)}”</span>${q.source ? `<span class="ev-src">—— ${esc(q.source)}</span>` : ''}</li>`).join('')}</ul>` : ''}
  </details>`;
}

/** v0.4.0：引文编辑文本 ↔ 数组（每行「引文文本 | 出处」；手动引文不校验原文）。 */
function quotesToLines(quotes) {
  return (Array.isArray(quotes) ? quotes : []).map((q) => `${q?.text || ''}${q?.source ? ` | ${q.source}` : ''}`).join('\n');
}
function parseQuoteLines(text, fallbackSource = '') {
  const out = [];
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = raw.trim();
    if (!line) continue;
    let source = fallbackSource;
    const bar = line.indexOf('|');
    if (bar >= 0) { source = line.slice(bar + 1).trim() || fallbackSource; line = line.slice(0, bar).trim(); }
    else {
      const dash = line.lastIndexOf('——');
      if (dash > 0) { source = line.slice(dash + 2).trim() || fallbackSource; line = line.slice(0, dash).trim(); }
    }
    if (!line) continue;
    out.push(source ? { text: line, source } : { text: line });
  }
  return out;
}

function dimCard(layer, items, opts = {}) {
  const danger = layer.key === 'avoids';
  const isPlot = layer.key === 'plot_type_profiles';
  const feedback = Array.isArray(opts.feedback) ? opts.feedback : [];
  const fbTarget = danger ? 'avoids' : (isPlot ? 'plot_type' : layer.key);
  const fbFor = (label) => feedback.find((f) => f && f.target === fbTarget && f.label === label);
  const fbBtns = (label) => {
    if (!label) return '';
    const f = fbFor(label);
    return `<span class="fb-btns"><button type="button" class="fb-btn ${f?.verdict === 'up' ? 'on up' : ''}" data-book-action="feedback" data-target="${fbTarget}" data-label="${esc(label)}" data-verdict="up" aria-pressed="${f?.verdict === 'up'}" title="这条结论准确">${icon('check')} 准</button><button type="button" class="fb-btn ${f?.verdict === 'down' ? 'on down' : ''}" data-book-action="feedback" data-target="${fbTarget}" data-label="${esc(label)}" data-verdict="down" aria-pressed="${f?.verdict === 'down'}" title="这条结论不准确（下次分析/总评会作为校准提示）">${icon('x')} 不准</button></span>`;
  };
  const itemActions = (idx, label) => `<span class="item-actions"><button type="button" class="icon-btn sm" data-book-action="profile-edit-item" data-layer="${layer.key}" data-index="${idx}" title="原地编辑这条" aria-label="编辑${layer.title}第 ${idx + 1} 条">${icon('edit')}</button><button type="button" class="icon-btn sm danger-ic" data-book-action="profile-delete-item" data-layer="${layer.key}" data-index="${idx}" title="删除这条" aria-label="删除${layer.title}第 ${idx + 1} 条">${icon('trash')}</button></span>`;
  let tags = [];
  let points = [];
  if (danger) {
    tags = [...new Set(items.map((it) => it.type).filter(Boolean))];
    points = items.map((it, i) => `<li class="dim-point" data-layer="avoids" data-index="${i}"><div class="dim-point-main"><span class="tag danger-soft">${esc(it.strength || '弱')}雷点</span> <b>${esc(it.type || '')}</b> ${esc(it.conclusion || '')}${evidenceHtml(it.quotes, it.evidence)}${fbBtns(it.type || '')}</div>${itemActions(i, it.type || '')}</li>`);
  } else if (isPlot) {
    tags = [...new Set(items.map((it) => it.type).filter(Boolean))];
    points = items.map((it, i) => `<li class="dim-point" data-layer="plot_type_profiles" data-index="${i}"><div class="dim-point-main"><b>${esc(it.type || '')}</b>：${esc(it.how_it_is_written || '')}${evidenceHtml(it.quotes, '')}${fbBtns(it.type || '')}</div>${itemActions(i, it.type || '')}</li>`);
  } else {
    tags = [...new Set(items.map((it) => it[layer.labelKey]).filter(Boolean))];
    points = items.map((it, i) => `<li class="dim-point" data-layer="${layer.key}" data-index="${i}"><div class="dim-point-main"><b>${esc(it[layer.labelKey] || '')}</b>：${esc(it.conclusion || '')}${evidenceHtml(it.quotes, '')}${fbBtns(it[layer.labelKey] || '')}</div>${itemActions(i, it[layer.labelKey] || '')}</li>`);
  }
  const tagHtml = danger
    ? tags.map((t) => `<span class="tag danger chip-del"><span>${esc(t)}</span><button type="button" class="chip-x" data-book-action="avoid-chip-delete" data-type="${esc(t)}" title="删除雷点：${esc(t)}" aria-label="删除雷点 ${esc(t)}">×</button></span>`).join('')
    : tags.map((t) => `<span class="tag ${isPlot ? 'accent' : 'accent'}">${esc(t)}</span>`).join('');
  return `<article class="dim-card ${danger ? 'danger' : ''}" data-dim-layer="${layer.key}">
    <div class="dim-head"><span class="dim-ic">${icon(layer.icon)}</span><div><div class="dim-title">${layer.title}</div><div class="dim-desc">${layer.desc}</div></div></div>
    <div class="dim-tags">${tagHtml || '<span class="muted small">（暂无标签）</span>'}</div>
    ${points.length ? `<ul class="dim-points">${points.join('')}</ul>` : '<div class="note-empty">还没有这一层的要点。</div>'}
  </article>`;
}

function stageStepsHtml(stepIndex, running) {
  const steps = ['准备章节', '逐章抽取', '总评汇总', '保存报告'];
  return steps.map((s, i) => `<span class="an-step ${i < stepIndex ? 'done' : ''} ${i === stepIndex && running ? 'active' : ''}">${s}</span>`).join('');
}

function pctText(x) { return `${Math.round((Number(x) || 0) * 100)}%`; }

/** S1 文笔指纹卡（纯本地硬指标；未开启/无数据时返回 ''）。 */
function styleFingerprintHtml(sm) {
  if (!sm || typeof sm !== 'object') return '';
  const bars = [
    { label: '句长均值', text: `${sm.sentenceLength?.mean ?? 0} 字`, pct: Math.min(100, Math.round(((Number(sm.sentenceLength?.mean) || 0) / 45) * 100)) },
    { label: '短句占比（≤10字）', text: pctText(sm.sentenceLength?.shortRatio), pct: Math.round((Number(sm.sentenceLength?.shortRatio) || 0) * 100) },
    { label: '长句占比（≥30字）', text: pctText(sm.sentenceLength?.longRatio), pct: Math.round((Number(sm.sentenceLength?.longRatio) || 0) * 100) },
    { label: '对话占比（引号内）', text: pctText(sm.dialogueRatio), pct: Math.min(100, Math.round((Number(sm.dialogueRatio) || 0) * 100)) },
    { label: '比喻词密度', text: `${sm.simile?.perK ?? 0} 次/千字`, pct: Math.min(100, Math.round(((Number(sm.simile?.perK) || 0) / 8) * 100)) },
    { label: '标点密度', text: `${sm.punctuation?.densityPerK ?? 0} 次/千字`, pct: Math.min(100, Math.round(((Number(sm.punctuation?.densityPerK) || 0) / 80) * 100)) },
  ];
  const punct = sm.punctuation?.counts || {};
  return `<section class="fp-card" aria-label="文笔指纹（本地硬指标）">
    <div class="section-head"><h2 class="section-title">${icon('pen')} 文笔指纹</h2><span class="section-sub">纯本地统计（不调用 AI）· ${sm.chapters || 1} 章 / ${fmtWords(sm.chars || 0)} · 句长中位 ${sm.sentenceLength?.median ?? 0} / σ ${sm.sentenceLength?.std ?? 0}</span></div>
    <div class="fp-grid">
      <div class="fp-bars">${bars.map((b) => `<div class="fp-row"><span class="fp-label">${b.label}</span><span class="fp-track"><i data-bar-pct="${Math.max(0, Math.min(100, b.pct))}"></i></span><span class="fp-val">${esc(b.text)}</span></div>`).join('')}</div>
      <div class="fp-side">
        <div class="fp-fact"><b>人称频率</b> ${sm.pronouns?.perK ?? 0} 次/千字<span class="tiny muted">（我 ${sm.pronouns?.counts?.['我'] ?? 0} · 你 ${sm.pronouns?.counts?.['你'] ?? 0} · 他 ${sm.pronouns?.counts?.['他'] ?? 0} · 她 ${sm.pronouns?.counts?.['她'] ?? 0}）</span></div>
        <div class="fp-fact"><b>标点</b> ？${punct['？'] ?? 0} · ！${punct['！'] ?? 0} · ……${punct['…'] ?? 0} · ——${punct['—'] ?? 0}<span class="tiny muted">（成语/文言比例 ${((Number(sm.idiom?.ratio) || 0) * 100).toFixed(2)}%）</span></div>
        <div class="fp-fact"><b>章末钩子</b> <span class="tag accent">${esc(sm.hook?.label || '陈述')}</span>${sm.hook?.text ? `<span class="tiny muted">“${esc(clip(sm.hook.text, 34))}”</span>` : ''}</div>
        <div class="fp-fact"><b>高频意象</b> ${(sm.imagery || []).length ? (sm.imagery || []).map((i) => `<span class="tag">${esc(i.word)}<span class="tiny muted"> ×${i.count}</span></span>`).join('') : '<span class="tiny muted">（无明显高频词）</span>'}</div>
      </div>
    </div>
  </section>`;
}

/** S2 文风打分卡（0–10 分 + 权重 + 依据 + 证据）。 */
function styleScoresHtml(scores) {
  if (!Array.isArray(scores) || scores.length === 0) return '';
  const maxW = Math.max(1, ...scores.map((s) => Number(s.weight) || 1));
  return `<section class="ss-card" aria-label="文风打分">
    <div class="section-head"><h2 class="section-title">${icon('sliders')} 文风打分</h2><span class="section-sub">${scores.length} 个维度 · 0–10 分（含权重与依据；可在「编辑档案」里调整）</span></div>
    <div class="ss-list">${scores.map((s) => {
    const sc = Math.max(0, Math.min(10, Number(s.score) || 0));
    const w = Number(s.weight) || 1;
    return `<div class="ss-row">
        <div class="ss-top"><b class="ss-dim">${esc(s.dimension)}</b><span class="ss-score">${sc}<span class="tiny muted"> /10</span></span>${w !== 1 ? `<span class="tag">权重 ×${w}</span>` : ''}<span class="item-actions"><button type="button" class="icon-btn sm" data-book-action="profile-edit-item" data-layer="styleScores" data-index="${scores.indexOf(s)}" title="编辑这个维度" aria-label="编辑文风维度 ${esc(s.dimension)}">${icon('edit')}</button><button type="button" class="icon-btn sm danger-ic" data-book-action="profile-delete-item" data-layer="styleScores" data-index="${scores.indexOf(s)}" title="删除这个维度" aria-label="删除文风维度 ${esc(s.dimension)}">${icon('trash')}</button></span></div>
        <div class="ss-bar" role="img" aria-label="${esc(s.dimension)} ${sc} 分（满分 10）"><i data-bar-pct="${Math.round((sc / 10) * 100)}" data-bar-op="${(0.55 + 0.45 * (w / maxW)).toFixed(2)}"></i></div>
        ${s.evidence ? `<div class="ss-ev">${esc(s.evidence)}</div>` : ''}
        ${(s.quotes || []).length ? evidenceHtml(s.quotes, '') : ''}
      </div>`;
  }).join('')}</div>
  </section>`;
}

/** S6 视角 / 角色口吻（折叠卡）。 */
function povStylesHtml(pov) {
  if (!Array.isArray(pov) || pov.length === 0) return '';
  return `<details class="pov-card"><summary>${icon('users')} 视角 / 角色口吻 <span class="tag accent">${pov.length}</span><span class="tiny muted">多视角或角色口吻差异（写作时若当前章/大纲提到对应人物会自动注入）</span></summary>
    <div class="pov-list">${pov.map((v, i) => `<article class="pov-item">
      <div class="pov-head"><b>${esc(v.name)}</b><span class="tag ${v.type === 'pov' ? 'accent' : 'ok'}">${v.type === 'pov' ? '叙述视角' : '角色口吻'}</span><span class="item-actions"><button type="button" class="icon-btn sm" data-book-action="profile-edit-item" data-layer="povStyles" data-index="${i}" title="编辑这项" aria-label="编辑视角口吻 ${esc(v.name)}">${icon('edit')}</button><button type="button" class="icon-btn sm danger-ic" data-book-action="profile-delete-item" data-layer="povStyles" data-index="${i}" title="删除这项" aria-label="删除视角口吻 ${esc(v.name)}">${icon('trash')}</button></span></div>
      <div class="pov-desc">${esc(v.description || '')}</div>
      ${(v.examples || []).map((q) => `<blockquote class="pov-quote">“${esc(q.text)}”${q.source ? `<span class="ev-src">—— ${esc(q.source)}</span>` : ''}</blockquote>`).join('')}
    </article>`).join('')}</div>
  </details>`;
}

function clicheHitsHtml(cliches) {
  const c = cliches || { total: 0, hits: [] };
  if (!c.total) return `<div class="tiny muted">套路词检测：0 处（按当前设置里的 AI 腔词表扫描）。</div>`;
  return `<details class="cliche-box"><summary>${icon('info')} 套路词检测：<b>${c.total}</b> 处（${(c.hits || []).length} 个词）</summary>
    <ul class="cliche-list">${(c.hits || []).map((h) => `<li><span class="tag warn">${esc(h.word)} ×${h.count}</span>${(h.contexts || []).map((x) => `<div class="cliche-ctx tiny muted">…${esc(x.before)}<mark>${esc(x.text)}</mark>${esc(x.after)}…</div>`).join('')}</li>`).join('')}</ul>
    <div class="tiny muted">可在 设置 → 分析与文笔 中增删 AI 腔词表；润色/重写/生成提示词会自动附带「避免使用这些套路词」约束。</div>
  </details>`;
}

export async function renderBook(container, ctx) {
  const id = ctx.route.id;
  let state = {
    loading: true, error: '', notFound: false, book: null, profile: null, chapters: [], analysis: null,
    task: null, cancelling: false, startError: '', startErrorAction: '', lastOutcome: null, showOriginal: false, openChapters: new Set(), previews: {},
    modelSettings: null, analysisOptionsOpen: false, pricing: null, analysisSession: null,
    drawerOpen: false, // v0.5.0：右侧「书籍信息」浮层抽屉，默认收起
    analysisOverride: { map: { channelId: null, model: null, thinking: 'auto' }, reduce: { channelId: null, model: null, thinking: 'auto' } },
    // v0.2.0 阶段 2
    tab: 'auto', mode: null, modeTouched: false,
    chapterList: { items: [], total: 0, allTotal: 0, counts: null, filter: 'all', q: '', limit: 100, hasMore: false, loading: false, error: '' },
    expanded: new Set(), details: {}, detailBusy: {},
    optionsBusy: false, lastProgressRefresh: 0,
    // v0.3.2：POST 已发出但任务尚未返回时的「准备中…」状态（防止大书预检期间点击无反馈）
    preparing: null, prepareSlow: false,
    // v0.4.0：原地编辑防重复 / 反馈 / 评分 / 忽略章节
    profileSaving: false, ratingBusy: false, ignoreBusy: false,
    // v0.2.0 阶段 3：关键词找情节
    keyword: {
      terms: [], input: '', excludeInput: '', minDistinct: 1, limit: 100, caseSensitive: false,
      advancedOpen: false, searchBusy: false, searchError: '', result: null, visibleCount: 50,
      selected: new Set(), skipAnalyzed: true,
      statuses: {}, statusesLoaded: false, statusesError: '',
      batch: null, notice: '',
      aiOpen: false, intent: '', aiBusy: false, aiError: '', aiNotice: '', aiCandidates: [],
    },
  };
  let taskSub = null;
  let paintScheduled = false;
  let searchTimer = null;

  // ------------------------------------------------------------------ 分析设置/覆盖
  const anSettings = () => state.modelSettings?.analysis || {};
  const effectiveMode = () => state.mode || (anSettings().defaultMode === 'whole' ? 'whole' : 'chapter');
  const progress = () => state.analysis?.chapterProgress || { done: 0, failed: 0, analyzing: 0, pending: 0, skipped: 0, total: 0, need: 0, percent: 0, allDone: false, anyDone: false };
  const isRunning = () => Boolean(state.task && !isTerminalStatus(state.task.status));
  // v0.3.2：开始分析/立即总评的准备态（POST 返回前立即禁用按钮 + spinner + 状态提示；超过 2 秒提示大书首次读取需要一点时间）。
  let prepareTimer = null;
  const isPreparing = () => Boolean(state.preparing);
  const prepDisabled = (running) => Boolean(running) || Boolean(state.preparing);
  const actionIcon = (kind, iconName) => (state.preparing === kind ? '<span class="spinner sm" aria-hidden="true"></span>' : icon(iconName));
  const actionLabel = (kind, normalLabel) => (state.preparing === kind ? '准备中…' : normalLabel);
  const prepareCalloutHtml = () => {
    if (!state.preparing) return '';
    const kindLabel = state.preparing === 'summarize' ? '总评' : '分析';
    const slow = state.prepareSlow ? ' 大书首次读取需要一点时间，请稍候' : ' 请稍候';
    return `<div class="prepare-callout tiny" role="status" aria-live="polite" data-book-preparing="${state.preparing}"><span class="spinner sm" aria-hidden="true"></span><span>正在准备${kindLabel}…${slow}</span></div>`;
  };
  const anCapModels = (cap) => {
    const out = [];
    for (const ch of (Array.isArray(state.modelSettings?.channels) ? state.modelSettings.channels : [])) {
      for (const m of (ch.models || [])) if (Array.isArray(m.capabilities) && m.capabilities.includes(cap)) out.push({ channelId: ch.id, channelName: ch.name, model: m.id });
    }
    return out;
  };
  const anParse = (v) => { const s = String(v || ''); const i = s.indexOf('|'); return i > 0 ? { channelId: s.slice(0, i), model: s.slice(i + 1) } : { channelId: null, model: null }; };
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
  // v0.3.0：价目/用量/预估（仅官方 DeepSeek deepseek-flash 估算费用；其它通道只显示 tokens）。
  const anPricingEligible = () => Boolean(state.pricing?.analysis?.['taste.map']?.eligible || state.pricing?.analysis?.['taste.reduce']?.eligible);
  const fmtYuanBook = (v) => { const n = Math.max(0, Number(v) || 0); return n >= 1 ? `¥${n.toFixed(2)}` : n >= 0.01 ? `¥${n.toFixed(3)}` : `¥${n.toFixed(4)}`; };
  const pricePeriodHintHtml = () => {
    if (!state.pricing || !anPricingEligible()) return '';
    const p = state.pricing.period === 'peak' ? 'peak' : 'offpeak';
    return `<span class="tiny muted price-hint" data-price-period="${p}">当前北京时间：${p === 'peak' ? '高峰时段（价格较高）' : '空闲时段（约为高峰价一半）'}</span>`;
  };
  const preRunEstimateHtml = () => {
    const prog = progress();
    const pending = Math.max(0, (Number(prog.pending) || 0) + (Number(prog.analyzing) || 0));
    if (pending === 0) return `<span class="tiny muted analysis-estimate" data-analysis-estimate>预计剩余 0 章（已完成全部可分析章节）</span>${pricePeriodHintHtml()}`;
    const totalCh = Math.max(1, Number(state.book?.chapterCount) || Number(prog.total) || 1);
    const avgChars = Math.max(1, (Number(state.book?.charCount) || 0) / totalCh);
    const lr = state.analysis?.lastRun;
    let avgIn; let avgOut;
    if (lr?.usage && lr.mode === 'chapter' && Number(lr.usage.chaptersDone) > 0 && Number(lr.usage.promptTokens) > 0) { avgIn = Number(lr.usage.promptTokens) / Number(lr.usage.chaptersDone); avgOut = Number(lr.usage.completionTokens) / Number(lr.usage.chaptersDone); }
    else { avgIn = avgChars * 0.9 + 450; avgOut = 420; }
    const inputTokens = Math.round(pending * avgIn); const outputTokens = Math.round(pending * avgOut); const totalTokens = inputTokens + outputTokens;
    let cost = '';
    const prices = state.pricing?.prices?.[state.pricing.period === 'peak' ? 'peak' : 'offpeak'];
    if (anPricingEligible() && prices) {
      const amt = (inputTokens * Number(prices.cacheMiss || 0) + outputTokens * Number(prices.output || 0)) / 1e6;
      cost = ` · ≈ ${fmtYuanBook(amt)}（估算，${state.pricing.period === 'peak' ? '高峰价' : '空闲价'}）`;
    }
    return `<span class="tiny muted analysis-estimate" data-analysis-estimate>预计剩余 ${pending} 章：约 ${(totalTokens / 10000).toFixed(1)} 万 tokens${cost}（估算，以实际用量/账单为准）</span>${pricePeriodHintHtml()}`;
  };
  const usageSummaryText = () => {
    const u = state.analysis?.lastRun?.usage; if (!u) return '';
    const prompt = Number(u.promptTokens) || 0; const hit = Number(u.cacheHitTokens) || 0; const miss = Number(u.cacheMissTokens) || prompt;
    const comp = Number(u.completionTokens) || 0; const reasoning = Number(u.reasoningTokens) || 0;
    const hitRate = prompt > 0 ? Math.round((hit / prompt) * 100) : 0;
    const cost = u.costEstimate ? ` · ≈ ${u.costEstimate.amountText || fmtYuanBook(u.costEstimate.amount)}（${u.costEstimate.periodLabel || ''}，估算）` : '';
    return `输入 ${fmtNum(prompt)}（缓存命中 ${fmtNum(hit)} / 未命中 ${fmtNum(miss)}，命中率 ${hitRate}%） · 输出 ${fmtNum(comp)}（其中推理 ${fmtNum(reasoning)}）${cost}`;
  };
  const analysisOverridePanelHtml = () => {
    if (!state.analysisOptionsOpen) return '';
    const models = anCapModels('text');
    const an = anSettings();
    const batch = an.batch || {};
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
      <div class="row between wrap gap-8"><b class="small">${icon('sliders')} 分析选项 <span class="tiny muted">分批发送/精简上下文/引文降级/并发保存为默认设置；模型覆盖仅本次分析有效，开始后恢复默认</span></b>${buildAnalysisOverride() ? '<span class="tag accent">本次模型已自定义</span>' : '<span class="tag">本次模型默认</span>'}</div>
      <div class="an-opt-grid">
        <label class="an-opt-check"><input type="checkbox" data-an-batch-enabled ${batch.enabled !== false ? 'checked' : ''}> <span>分批发送</span><span class="tiny muted">相邻章节按上限合并成一个请求，固定 JSON 按 index 本地回填；关闭或 1 章 = 逐章发送</span></label>
        <label class="an-opt-num"><span class="tiny muted">每批最多章数</span><input class="input sm" type="number" min="1" max="10" step="1" data-an-batch-chapters value="${Number(batch.maxChapters) || 4}" aria-label="每批最多章数"></label>
        <label class="an-opt-num"><span class="tiny muted">每批最多字数</span><input class="input sm" type="number" min="3000" max="20000" step="500" data-an-batch-chars value="${Number(batch.maxChars) || 9000}" aria-label="每批最多字数"></label>
        <label class="an-opt-num"><span class="tiny muted">并发数</span><select class="input sm" data-an-concurrency aria-label="逐章分析并发数">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(an.concurrency) === n ? 'selected' : ''}>${n}${n === 3 ? '（默认）' : ''}</option>`).join('')}</select></label>
        <label class="an-opt-check"><input type="checkbox" data-an-slim-context ${an.slimContext !== false ? 'checked' : ''}> <span>精简固定上下文</span><span class="tiny muted">压缩每章重复发送的画像/补充/硬指标（省 token，默认开）</span></label>
        <label class="an-opt-check"><input type="checkbox" data-an-lenient-quote ${an.lenientQuoteDegrade !== false ? 'checked' : ''}> <span>引文校验失败本地降级</span><span class="tiny muted">坏引文只丢弃并标 degraded，不因引文重试整章（默认开）</span></label>
        <button type="button" class="btn secondary sm" data-book-action="save-analysis-options" ${state.optionsBusy ? 'disabled' : ''}>${state.optionsBusy ? '<span class="spinner sm"></span> 保存中…' : `${icon('check')} 保存为默认选项`}</button>
      </div>
      <div class="an-estimate-row u-mt8" data-analysis-estimate-row>${preRunEstimateHtml()}</div>
      <div class="an-quick-row tiny muted">
        <span>文笔增强快捷开关：</span>
        <button type="button" class="chip-toggle ${an.styleMetrics !== false ? 'on' : ''}" data-book-action="quick-toggle-s1" aria-pressed="${an.styleMetrics !== false}">S1 文笔硬指标：${an.styleMetrics !== false ? '开' : '关'}</button>
        <button type="button" class="chip-toggle ${an.styleFit ? 'on' : ''}" data-book-action="quick-toggle-s5" aria-pressed="${Boolean(an.styleFit)}">S5 文风贴合度自评：${an.styleFit ? '开' : '关'}</button>
        <span>（在 设置 → 分析与文笔 可改 AI 腔词表；三项保存后下次进入生效）</span>
      </div>
      ${row('map', '本次抽取模型', effectiveMode() === 'whole' ? '整本分析·分块抽取（taste.map）' : '逐章分析·章节抽取（taste.map）')}
      ${row('reduce', '本次总评模型', '口味分析·汇总/总评（taste.reduce）')}
    </div>`;
  };

  const closeSub = () => { try { taskSub?.close(); } catch { /* ignore */ } taskSub = null; };

  // ------------------------------------------------------------------ 口味报告 tab
  const profileCardHtml = (p) => {
    const keywords = deriveKeywords(p);
    const fbOpts = { feedback: Array.isArray(p.feedback) ? p.feedback : [] };
    const dims = LAYERS.map((l) => dimCard(l, p[l.key] || [], fbOpts)).join('')
      + dimCard({ key: 'avoids', icon: 'shield', title: '雷点', desc: '明显回避的写法与题材（警示）· 点标签上的 × 可直接删除' }, p.avoids || [], fbOpts)
      + dimCard({ key: 'plot_type_profiles', labelKey: 'type', icon: 'sparkles', title: '偏好情节类型', desc: '反复出现、最能代表这本书的情节桥段类型' }, p.plot_type_profiles || [], fbOpts);
    const quotes = collectQuotes(p);
    const persona = p.personaReport;
    const showWrapped = Boolean(persona?.applied) && !p.manualEdited;
    const displayedOverall = state.showOriginal && showWrapped ? (p.overallOriginal || p.overall) : p.overall;
    const personaNote = showWrapped ? `<div class="tone-note">${icon('sparkles')} 当前显示为「${esc(persona.personaName || '自定义人设')}」口吻包装后的文字，分析结构与结论未改动。<button type="button" class="link-btn" data-book-action="toggle-original">${state.showOriginal ? '查看口吻包装版' : '查看原文'}</button></div>` : '';
    const manualNote = p.manualEdited ? `<div class="tone-note manual">${icon('edit')} 已手动修改${p.manualEditedAt ? ` · ${esc(fmtDateTime(p.manualEditedAt))}` : ''}${Number(p.manualEditCount) > 1 ? `（共 ${p.manualEditCount} 次）` : ''}。重新分析会用新结果覆盖；覆盖前会自动备份到「历史版本」，可回滚。</div>` : '';
    const overallFb = (Array.isArray(p.feedback) ? p.feedback : []).find((f) => f && f.target === 'overall' && f.label === (p.overall || ''));
    const overallFbBtns = `<span class="fb-btns"><button type="button" class="fb-btn ${overallFb?.verdict === 'up' ? 'on up' : ''}" data-book-action="feedback" data-target="overall" data-label="${esc(p.overall || '')}" data-verdict="up" aria-pressed="${overallFb?.verdict === 'up'}" title="总体画像准确">${icon('check')} 准</button><button type="button" class="fb-btn ${overallFb?.verdict === 'down' ? 'on down' : ''}" data-book-action="feedback" data-target="overall" data-label="${esc(p.overall || '')}" data-verdict="down" aria-pressed="${overallFb?.verdict === 'down'}" title="总体画像不准确（下次分析会作为校准提示）">${icon('x')} 不准</button></span>`;
    const st = p.stats || {};
    const basedLine = st.mode === 'chapter' || p.mode === 'chapter'
      ? `逐章总评 · 基于 ${st.basedOnChapters ?? '—'} / ${st.totalChapters ?? '—'} 章${(st.basedOnChapters ?? 0) < (st.totalChapters ?? 0) ? '（仅已完成章节）' : ''}`
      : `整本分析 · ${st.blocks ?? '—'} 个分块`;
    return `
      ${personaNote}${manualNote}
      <section class="portrait-card">
        <div class="row between wrap"><span class="tag accent lg">${icon('sparkles')} 总体画像</span><span class="row gap-6 wrap-end"><span class="tiny muted">${p.model ? `模型 ${esc(clip(p.model, 30))}` : '来自口味分析'}${p.analyzedAt ? ` · 分析于 ${esc(timeAgo(p.analyzedAt))}` : ''}</span><button type="button" class="icon-btn sm" data-book-action="profile-edit-item" data-layer="overall" data-index="0" title="原地编辑总体画像" aria-label="编辑总体画像">${icon('edit')}</button></span></div>
        <blockquote class="portrait-quote">“${esc(displayedOverall)}”</blockquote>
        <div class="portrait-fb"><span class="tiny muted">这条结论准确吗？</span>${overallFbBtns}${(Array.isArray(p.feedback) ? p.feedback : []).some((f) => f?.verdict === 'down') ? `<span class="tiny muted">已记录 ${(p.feedback || []).filter((f) => f?.verdict === 'down').length} 条「不准」反馈，下次逐章分析/总评会作为校准提示（不会删除旧报告）。</span>` : ''}</div>
        ${state.showOriginal && showWrapped && p.overallOriginal ? `<div class="note-meta">上面是 AI 原文；开启「口味分析报告口吻」后会包装为当前口吻文字。</div>` : ''}
        <div class="kw-row"><span class="kw-label">关键词</span>${keywords.map((k) => `<span class="tag">${esc(k)}</span>`).join('') || '<span class="muted small">暂无关键词</span>'}</div>
        <div class="note-meta">${esc(basedLine)}${st.quotesKept !== undefined ? ` · 引文保留 ${st.quotesKept}/${(st.quotesKept || 0) + (st.quotesDropped || 0)}` : ''}</div>
        ${p.userSupplement ? `<div class="note-meta">本书补充说明（分析时已优先参考）：${esc(clip(p.userSupplement, 120))}</div>` : ''}
      </section>
      ${styleFingerprintHtml(p.styleMetrics)}
      ${styleScoresHtml(p.styleScores)}
      ${povStylesHtml(p.povStyles)}
      <div class="dims-grid">${dims}</div>
      <section>
        <div class="section-head"><h2 class="section-title">原文例句</h2><span class="section-sub">最能代表这本书口味特征的句子（来自各层要点的原文证据，可复制）</span></div>
        ${quotes.length ? `<div class="quote-grid">${quotes.map((q) => `<article class="quote-card"><span class="qmark">${icon('quote')}</span><p class="quote-text">“${esc(q.text)}”</p><div class="quote-src"><span>${esc(q.source || q.from)}${q.source ? ` · ${esc(q.from)}` : ''}</span><button type="button" class="icon-btn sm" data-copy="${esc(q.text + (q.source ? ' —— ' + q.source : ''))}" title="复制例句" aria-label="复制例句">${icon('copy')}</button></div></article>`).join('')}</div>` : '<div class="card">' + emptyState('quote', '还没有可摘录的原文例句', '重新分析后，模型会给出带原文出处的例句；也可以在「编辑档案」里为要点保留引文。') + '</div>'}
      </section>
      <section class="cta-band">
        <div><div class="cta-title">用这份口味档案，开一本新书</div><div class="cta-sub">会带上这本书的口味偏好（含文风打分、视角口吻与文笔指标）。</div></div>
        <button type="button" class="btn primary lg" data-book-action="write-from-book">按这个口味开始写 →</button>
      </section>`;
  };

  const reportTabHtml = () => {
    const p = state.profile;
    const running = isRunning();
    const prog = progress();
    const stale = Boolean(state.analysis?.profileStale);
    if (!p) {
      return `<div class="card">${emptyState('sparkles', '这本书还没有口味报告', prog.anyDone
        ? `已完成 ${prog.done}/${prog.need} 章逐章分析；点「立即总评」用已分析章节生成口味报告（不必等全部章节完成）。`
        : '默认「逐章分析」：逐章抽取并保存检查点，全部章节完成后自动总评；也可以只分析几章后点「立即总评」。', `<div class="row wrap justify-center gap-8"><button type="button" class="btn primary" data-book-action="analyze" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('analyze', 'sparkles')} ${running ? '分析中…' : actionLabel('analyze', '开始分析')}</button>${prog.anyDone ? `<button type="button" class="btn secondary" data-book-action="summarize" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${actionLabel('summarize', '立即总评')}</button>` : ''}</div>`)}</div>
        <div class="row wrap center-row u-mt12"><span class="tag">${icon('pen')} 文风 / 文笔指纹</span><span class="tag">${icon('sliders')} 文风打分</span><span class="tag">${icon('list')} 结构</span><span class="tag">${icon('sparkles')} 内容</span><span class="tag danger">${icon('shield')} 雷点</span><span class="tag">${icon('users')} 视角口吻</span><span class="tag">${icon('quote')} 原文例句</span></div>`;
    }
    return `${stale ? `<div class="callout warn stale-callout u-mb12"><span>${icon('info')}</span><div class="grow"><b>总评有更新 / 已过期</b><div class="sub">章节分析记录在上次总评后有变化（当前总评基于 ${state.analysis?.basedOnChapters ?? p.stats?.basedOnChapters ?? '—'} 章）。点「立即总评」重新汇总，不必重做章节分析。</div></div><button type="button" class="btn primary sm" data-book-action="summarize" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${actionLabel('summarize', '立即总评')}</button></div>` : ''}
      ${prepareCalloutHtml()}
      <div class="report-tools"><span class="tiny muted">${icon('info')} 各卡片支持原地编辑/删除与「准 / 不准」反馈；手动修改会立即保存并标记「已手动修改」。</span><button type="button" class="btn ghost sm" data-book-action="profile-versions">${icon('clock')} 历史版本</button></div>
      ${profileCardHtml(p)}`;
  };

  // ------------------------------------------------------------------ 章节分析 tab
  const chapterDetailHtml = (index) => {
    const d = state.details[index];
    if (!d || d.loading) return `<div class="ch-detail ch-detail-loading"><span class="spinner sm"></span> 正在读取第 ${index + 1} 章分析…</div>`;
    if (d.error) return `<div class="ch-detail"><div class="import-error" role="alert">${icon('info')}<div><b>读取失败</b><div>${esc(d.error)}</div></div></div><button type="button" class="btn ghost sm" data-book-action="retry-detail" data-index="${index}">${icon('refresh')} 重试</button></div>`;
    const data = d.data; const rec = data.record; const cl = data.cliches || { total: 0, hits: [] };
    const ignoredCh = Boolean(data.ignored || rec?.ignored);
    if (!rec || rec.status !== 'done' || !rec.result) {
      const err = rec?.error;
      return `<div class="ch-detail">
        ${ignoredCh ? `<div class="callout u-mb8" data-chapter-ignored><span>${icon('eye-off')}</span><div><b>已忽略</b><div class="sub">这一章不参与逐章分析、整本分析、总评与例句抽取；点行内「恢复」可重新参与。</div></div></div>` : (rec?.status === 'failed' ? `<div class="import-error" role="alert">${icon('info')}<div><b>该章分析失败</b><div>${esc(err?.message || '模型未返回有效结果')}${err?.code ? `（${esc(err.code)}）` : ''}</div></div></div>` : '<div class="note-empty">这一章还没有分析记录。</div>')}
        ${clicheHitsHtml(cl)}
      </div>`;
    }
    const r = rec.result || {};
    const list = (arr, cls = '') => (Array.isArray(arr) && arr.length ? `<ul class="ch-points ${cls}">${arr.map((x) => `<li>${esc(typeof x === 'string' ? x : (x.observation || x.point || JSON.stringify(x)))}</li>`).join('')}</ul>` : '<span class="tiny muted">（无）</span>');
    const tags = (arr) => (Array.isArray(arr) && arr.length ? arr.map((x) => `<span class="tag accent">${esc(x)}</span>`).join('') : '<span class="tiny muted">（无）</span>');
    const obs = (arr) => (Array.isArray(arr) && arr.length ? `<ul class="ch-obs">${arr.map((x) => `<li><b>${esc(x.aspect || x.dimension || '观察')}</b>：${esc(x.observation || '')}</li>`).join('')}</ul>` : '<span class="tiny muted">（无）</span>');
    return `<div class="ch-detail">
      ${ignoredCh ? `<div class="callout u-mb8" data-chapter-ignored><span>${icon('eye-off')}</span><div><b>已忽略</b><div class="sub">这一章不参与逐章分析、整本分析、总评与例句抽取；关键词检索里会标「已忽略」且默认不勾选。点上方「恢复」可重新参与分析。</div></div></div>` : ''}
      <div class="ch-dactions"><button type="button" class="btn secondary sm" data-book-action="edit-chapter-analysis" data-index="${index}">${icon('edit')} 编辑本章分析</button><span class="tiny muted">可手动增删改所有字段（引文为手动文本，不校验原文）；保存后标「已手动修改」，已有总评会标为过期。</span></div>
      ${rec.degraded ? `<div class="callout warn u-mb8"><span>${icon('info')}</span><div><b>降级</b><div class="sub">该章有 ${rec.stats?.quotesDropped ?? 0} 条引文未通过逐字校验并被丢弃${r.quotes?.length === 0 ? '，未保留有效引文' : ''}。可点「重新分析」重试。</div></div></div>` : ''}
      <div class="ch-dgrid">
        <div class="ch-dcol">
          <div class="ch-dsec"><div class="ch-dtitle">情节要点 / 事件</div>${list(r.plotPoints)}</div>
          <div class="ch-dsec"><div class="ch-dtitle">出场人物</div><div class="tag-row">${tags(r.characters)}</div></div>
          <div class="ch-dsec"><div class="ch-dtitle">情节类型</div><div class="tag-row">${tags(r.plotTypes)}</div></div>
          <div class="ch-dsec"><div class="ch-dtitle">注意 / 雷点</div>${list(r.cautions)}</div>
        </div>
        <div class="ch-dcol">
          <div class="ch-dsec"><div class="ch-dtitle">文笔观察</div>${obs(r.style)}</div>
          <div class="ch-dsec"><div class="ch-dtitle">结构 / 节奏观察</div>${obs(r.structure)}</div>
          <div class="ch-dsec"><div class="ch-dtitle">原文例句（逐字校验${r.quotes?.length ? ` · ${r.quotes.length} 条` : ''}）</div>
            ${(r.quotes || []).length ? `<ul class="ch-quotes">${r.quotes.map((q) => `<li><span class="tag">${esc(q.tag || '情节')}</span>“${esc(q.text)}”<span class="ev-src">—— ${esc(q.source || `第 ${index + 1} 章`)}</span></li>`).join('')}</ul>` : '<span class="tiny muted">（无通过校验的引文）</span>'}
          </div>
          ${r.anchor?.text ? `<div class="ch-dsec"><div class="ch-dtitle">风格锚点句</div><blockquote class="ch-anchor">“${esc(r.anchor.text)}”</blockquote></div>` : ''}
        </div>
      </div>
      ${clicheHitsHtml(cl)}
      <div class="ch-dmeta tiny muted">${rec.manualEdited ? `<span class="tag accent">已手动修改${rec.manualEditedAt ? ` · ${esc(fmtDateTime(rec.manualEditedAt))}` : ''}</span> · ` : ''}分析于 ${esc(fmtDateTime(rec.analyzedAt))}${rec.model ? ` · 模型 ${esc(clip(rec.model, 30))}` : ''}${rec.attempts ? ` · 尝试 ${rec.attempts} 次` : ''}${(rec.batchWith || []).length ? ` · 与第 ${rec.batchWith.map((x) => x + 1).join('、')} 章合并分析` : ''}</div>
    </div>`;
  };

  const chapterRowHtml = (it, running) => {
    const open = state.expanded.has(it.index);
    const ignored = Boolean(it.ignored || it.status === 'ignored');
    const meta = STATUS_META[it.status] || [it.status, ''];
    const staleDone = it.status === 'done' && it.degraded;
    const actionLabel = it.status === 'done' ? '重新分析' : it.status === 'failed' ? '重试' : '分析';
    return `<div class="ch-row ${open ? 'open' : ''} ${it.status === 'failed' ? 'failed' : ''} ${ignored ? 'ignored' : ''}" data-chapter-index="${it.index}">
      <div class="ch-row-main">
        <span class="ch-no">${String(it.index + 1).padStart(2, '0')}</span>
        <span class="ch-title" title="${esc(it.title || '')}">${esc(it.title || `第 ${it.index + 1} 章`)}</span>
        <span class="ch-chars tiny muted">${fmtWords(it.charCount || 0)}</span>
        <span class="tag ${staleDone ? 'warn' : meta[1]}">${ignored ? '已忽略' : (staleDone ? '已分析 · 降级' : meta[0])}</span>
        ${it.manualEdited ? `<span class="tag accent" title="章节分析记录已被手动修改">${icon('edit')} 已手动修改</span>` : ''}
        ${it.sceneType ? `<span class="tag ${SCENE_TAG_CLASS[it.sceneType] || ''}">${esc(it.sceneType)}</span>` : ''}
        ${it.clicheTotal ? `<span class="tag warn" title="按当前 AI 腔词表扫描">套路词 ${it.clicheTotal}</span>` : ''}
        <span class="ch-summary">${esc(clip(it.summary || (it.error?.message ? `失败：${it.error.message}` : '—'), 70))}</span>
        <span class="ch-actions">
          <button type="button" class="btn ghost sm" data-book-action="toggle-ignored" data-index="${it.index}" ${running ? 'disabled' : ''} title="${ignored ? '恢复这一章：重新参与分析、总评与例句抽取' : '忽略这一章：不参与逐章分析、整本分析、总评与例句抽取'}" aria-pressed="${ignored}">${icon(ignored ? 'refresh' : 'eye-off')} ${ignored ? '恢复' : '忽略'}</button>
          <button type="button" class="btn ${it.status === 'done' ? 'ghost' : 'secondary'} sm" data-book-action="analyze-one" data-index="${it.index}" ${running || it.status === 'skipped' || ignored ? 'disabled' : ''} title="${ignored ? '已忽略章节不能分析，请先恢复' : (it.status === 'pending' ? '只分析这一章（不自动总评）' : '重新分析这一章（不自动总评）')}">${icon(it.status === 'done' ? 'refresh' : 'zap')} ${actionLabel}</button>
          <button type="button" class="btn ghost sm" data-book-action="toggle-detail" data-index="${it.index}" aria-expanded="${open}">${icon('chevron-right', open ? 'rot90' : '')} ${open ? '收起' : '展开'}</button>
        </span>
      </div>
      ${open ? chapterDetailHtml(it.index) : ''}
    </div>`;
  };

  const chaptersTabHtml = () => {
    const running = isRunning();
    const prog = progress();
    const cl = state.chapterList;
    const counts = cl.counts || prog;
    const stale = Boolean(state.analysis?.profileStale);
    const p = state.profile;
    // v0.2.1：总评失败但旧档案仍在时，不能继续显示“总评已是最新”——章节标签页需与失败卡一致地提示上次总评失败。
    const lastSummaryFailed = !running && state.analysis?.lastRun?.mode === 'summarize' && state.analysis.lastRun.status === 'failed';
    const pct = prog.need > 0 ? Math.round((prog.done / prog.need) * 100) : 0;
    const filters = [['all', `全部 ${counts.total ?? prog.total}`], ['done', `已分析 ${counts.done ?? 0}`], ['pending', `未分析 ${(counts.pending ?? 0) + (counts.analyzing ?? 0)}`], ['failed', `失败 ${counts.failed ?? 0}`], ['ignored', `已忽略 ${counts.ignored ?? prog.ignored ?? 0}`]];
    const listBody = cl.loading && cl.items.length === 0
      ? `<div class="loading-block"><span class="spinner"></span> 正在读取章节分析列表…</div>`
      : (cl.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>章节列表读取失败</b><div>${esc(cl.error)}</div></div></div>`
        : (cl.items.length === 0 ? `<div class="note-empty">${cl.q ? '没有匹配的章节。' : (cl.filter !== 'all' ? '该筛选下没有章节。' : '这本书没有章节。')}</div>`
          : `<div class="ch-list">${cl.items.map((it) => chapterRowHtml(it, running)).join('')}</div>
             ${cl.hasMore ? `<div class="ch-more"><button type="button" class="btn secondary sm" data-book-action="load-more-chapters" ${cl.loading ? 'disabled' : ''}>${cl.loading ? '<span class="spinner sm"></span> 加载中…' : `${icon('chevron-down')} 加载更多（已显示 ${cl.items.length} / ${cl.total}）`}</button></div>` : `<div class="ch-more tiny muted">已显示全部 ${cl.items.length} 章</div>`}`));
    return `<section class="card ch-summary-card" aria-label="逐章分析进度">
      <div class="row between wrap gap-10">
        <div class="grow">
          <div class="row gap-8 wrap"><b>逐章分析进度</b><span class="tag ${prog.allDone ? 'ok' : (prog.anyDone ? 'accent' : '')}">已完成 ${prog.done} / ${prog.need} 章</span>${prog.failed ? `<span class="tag danger">失败 ${prog.failed}</span>` : ''}${prog.ignored ? `<span class="tag">已忽略 ${prog.ignored}</span>` : ''}${(prog.skipped - (prog.ignored || 0)) > 0 ? `<span class="tag">空章 ${prog.skipped - (prog.ignored || 0)}</span>` : ''}${prog.pending + prog.analyzing ? `<span class="tag">未完成 ${prog.pending + prog.analyzing}</span>` : ''}</div>
          <div class="progress u-mt8"><i data-book-progress="${pct}"></i></div>
          <div class="note-meta">${lastSummaryFailed ? `上次总评失败：${p ? `当前报告仍是基于 ${state.analysis?.basedOnChapters ?? p.stats?.basedOnChapters ?? '—'} 章的旧版本，` : ''}已完成的 ${prog.done} 章逐章分析检查点完整保留，不需要重新分析章节；点「立即总评」重试总评。` : p ? (stale ? `总评已过期：当前报告基于 ${state.analysis?.basedOnChapters ?? p.stats?.basedOnChapters ?? '—'} 章，章节分析有更新，点「立即总评」重算。` : `总评已是最新（基于 ${p.stats?.basedOnChapters ?? '—'} / ${p.stats?.totalChapters ?? prog.total} 章）。`) : (prog.anyDone ? `尚未总评：已完成 ${prog.done} 章，可点「立即总评」生成口味报告。` : '尚未开始：逐章分析会把每章结果单独保存为检查点；取消或关闭后可从已完成处继续。')}${prog.allDone ? ' 全部章节已完成：可「重新开始」或对单章重新分析。' : ''}</div>
        </div>
        <div class="row wrap gap-6 ch-sum-actions">
          ${prog.anyDone ? `<button type="button" class="btn ${(!p || stale) ? 'primary' : 'secondary'} sm ${(!p || stale) ? 'is-stale' : ''}" data-book-action="summarize" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${state.preparing === 'summarize' ? '准备中…' : (stale ? '立即总评 · 有更新' : '立即总评')}</button>` : ''}
          <button type="button" class="btn secondary sm" data-book-action="analyze" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('analyze', prog.anyDone && !prog.allDone ? 'play' : 'refresh')} ${state.preparing === 'analyze' ? '准备中…' : (prog.allDone ? '重新开始' : prog.anyDone ? '继续分析' : '开始分析')}</button>
        </div>
      </div>
    </section>
    <section class="card ch-list-card">
      <div class="ch-toolbar">
        <div class="seg" role="tablist" aria-label="章节筛选">${filters.map(([k, label]) => `<button type="button" role="tab" aria-selected="${cl.filter === k}" class="${cl.filter === k ? 'active' : ''}" data-book-action="chapter-filter" data-filter="${k}">${label}</button>`).join('')}</div>
        <label class="ch-search"><span class="ic-wrap">${icon('search')}</span><input class="input sm" type="search" placeholder="搜索章节标题 / 摘要 / 人物 / 情节类型" data-chapter-search value="${esc(cl.q)}" aria-label="搜索章节" maxlength="80"></label>
      </div>
      <div class="ch-list-meta tiny muted">共 ${cl.total} 章匹配${cl.q ? `（搜索：${esc(cl.q)}）` : ''} · 每批 ${cl.limit} 章按需加载（272 章也不会卡顿）</div>
      ${listBody}
    </section>`;
  };

  // ------------------------------------------------------------------ 关键词找情节 tab（阶段 3）
  const kw = () => state.keyword;
  const kwSplitTerms = (text) => String(text || '').split(/[,，、\n]+/).map((s) => s.trim()).filter(Boolean);
  const kwNorm = (s) => String(s || '').trim().toLowerCase();
  const kwStatusOf = (index) => {
    const hit = kw().statuses[index];
    if (hit) return hit;
    const inList = (state.chapterList.items || []).find((x) => x.index === index);
    if (inList && state.chapterList.counts) return { status: inList.status, degraded: Boolean(inList.degraded) };
    return { status: 'pending', degraded: false };
  };
  const kwTargets = () => {
    const k = kw();
    const out = [];
    for (const index of [...k.selected].sort((a, b) => a - b)) {
      const st = kwStatusOf(index).status;
      if (st === 'ignored' || kw().result?.results?.find((r) => r.chapterIndex === index)?.ignored) continue;
      if (k.skipAnalyzed && (st === 'done' || st === 'skipped')) continue;
      out.push(index);
    }
    return out;
  };
  const refreshKeywordStatuses = async () => {
    const k = kw();
    const statuses = {};
    try {
      let offset = 0;
      for (let guard = 0; guard < 30; guard++) {
        const data = await api.get(`/books/${encodeURIComponent(id)}/chapter-analyses?limit=500&offset=${offset}`);
        const items = data.items || [];
        for (const it of items) statuses[it.index] = { status: it.status, degraded: Boolean(it.degraded) };
        offset += items.length;
        if (!data.hasMore || items.length === 0) break;
      }
      if (!ctx.isActive()) return;
      k.statuses = statuses; k.statusesLoaded = true; k.statusesError = '';
      if (k.skipAnalyzed) {
        for (const idx of [...k.selected]) {
          const st = statuses[idx]?.status;
          if (st === 'done' || st === 'skipped') k.selected.delete(idx);
        }
      }
    } catch (err) {
      if (ctx.isActive()) { k.statusesLoaded = false; k.statusesError = errorText(err); }
    }
  };
  const addKeywordParts = (text, { weight = 1 } = {}) => {
    const k = kw();
    let added = 0; let duplicate = 0; let invalid = 0; let full = 0;
    for (const part of kwSplitTerms(text)) {
      if (part.length > 40) { invalid++; continue; }
      if (k.terms.some((t) => kwNorm(t.term) === kwNorm(part))) { duplicate++; continue; }
      if (k.terms.length >= 30) { full++; continue; }
      k.terms.push({ term: part, weight: Math.max(1, Math.min(3, Number(weight) || 1)) });
      added++;
    }
    return { added, duplicate, invalid, full };
  };
  const kwScorePct = (score) => Math.max(0, Math.min(100, Number(score) || 0));
  const kwSnippetHtml = (snippet) => {
    const text = String(snippet?.text || '');
    const hs = (Array.isArray(snippet?.highlights) ? snippet.highlights : []).slice().sort((a, b) => a.start - b.start || a.end - b.end);
    let out = ''; let pos = 0;
    for (const h of hs) {
      const hs0 = Math.max(0, Math.min(text.length, Number(h.start) || 0));
      const he0 = Math.max(hs0, Math.min(text.length, Number(h.end) || 0));
      if (hs0 < pos || he0 <= hs0) continue;
      out += esc(text.slice(pos, hs0)) + `<mark>${esc(text.slice(hs0, he0))}</mark>`;
      pos = he0;
    }
    out += esc(text.slice(pos));
    return out;
  };
  const kwAnalyzeBarHtml = (res, running) => {
    const k = kw();
    const sel = k.selected.size;
    const targets = kwTargets();
    const skipped = sel - targets.length;
    return `<div class="kw-analyze-bar">
      <button type="button" class="btn secondary sm" data-book-action="kw-select-all" ${res.results.length && !running ? '' : 'disabled'}>${icon('check')} 全选结果</button>
      <button type="button" class="btn ghost sm" data-book-action="kw-clear-selection" ${sel && !running ? '' : 'disabled'}>清空选择</button>
      <span class="tag ${sel ? 'accent' : ''}">已选 ${sel} 章</span>
      <label class="kw-skip"><input type="checkbox" data-kw-skip-analyzed ${k.skipAnalyzed ? 'checked' : ''} ${running ? 'disabled' : ''}> 跳过已分析章节</label>
      <span class="tiny muted">${sel ? (k.skipAnalyzed ? `将分析 ${targets.length} 章${skipped ? `（跳过 ${skipped} 章已分析/空章）` : ''}` : `将分析 ${targets.length} 章（含已分析章节，会重新分析）`) : '勾选结果行后可批量分析'}</span>
      ${sel > 0 && targets.length === 0 ? '<span class="tag warn kw-all-done-hint">所选章节均已分析</span>' : ''}
      <button type="button" class="btn primary sm" data-book-action="kw-analyze-selected" ${running ? 'disabled' : ''}>${running ? '<span class="spinner sm"></span> 分析进行中…' : `${icon('zap')} 分析所选章节${sel ? `（${targets.length}）` : ''}`}</button>
    </div>`;
  };
  const keywordsTabHtml = () => {
    const k = kw();
    const running = isRunning();
    const terms = k.terms;
    const res = k.result;
    const totalTerms = terms.length;
    const minDistinct = Math.max(1, Math.min(totalTerms || 1, Number(k.minDistinct) || 1));
    const advSet = Boolean(k.excludeInput.trim() || minDistinct !== 1 || Number(k.limit) !== 100 || k.caseSensitive);
    const noChapters = Number(state.book?.chapterCount || 0) === 0;
    const selCount = k.selected.size;
    const targets = res ? kwTargets() : [];
    const targetPct = res && res.totalChapters > 0 ? Math.round((Math.min(res.totalChapters, k.batch?.indexes?.length || 0) / res.totalChapters) * 100) : 0;

    const chipsHtml = terms.length
      ? terms.map((t, i) => `<span class="kw-chip" data-kw-chip="${i}">
          <span class="kw-chip-term">${esc(t.term)}</span>
          <select class="kw-weight" data-kw-weight="${i}" aria-label="「${esc(t.term)}」的权重（1–3）" title="关键词权重：越高越能左右排名"><option value="1" ${t.weight === 1 ? 'selected' : ''}>权重 1</option><option value="2" ${t.weight === 2 ? 'selected' : ''}>权重 2</option><option value="3" ${t.weight === 3 ? 'selected' : ''}>权重 3</option></select>
          <button type="button" class="icon-btn sm kw-chip-x" data-book-action="kw-remove-term" data-idx="${i}" aria-label="移除关键词「${esc(t.term)}」" title="移除">${icon('x')}</button>
        </span>`).join('')
      : '<span class="kw-chips-empty tiny muted">还没有关键词。输入一个词（如「修罗场」「打脸」）按回车添加；每个词可设权重 1–3。</span>';

    const aiCands = k.aiCandidates;
    const aiPicked = aiCands.filter((c) => c.checked).length;
    const aiAllChecked = aiCands.length > 0 && aiPicked === aiCands.length;
    const aiPanelHtml = !k.aiOpen ? '' : `<div class="kw-ai-panel" aria-label="AI 关键词建议">
      <div class="row between wrap gap-8"><b>${icon('sparkles')} AI 帮我生成关键词</b><span class="tiny muted">可选辅助 · 任务 keywords.suggest · 不会覆盖已有关键词</span></div>
      <div class="kw-ai-input-row">
        <input class="input" type="text" data-kw-intent maxlength="500" value="${esc(k.intent)}" placeholder="描述想看的情节 / 场景 / 情绪，例如：当众对峙、空气都僵住的修罗场" aria-label="想看的情节描述">
        <button type="button" class="btn primary sm" data-book-action="kw-suggest" ${k.aiBusy ? 'disabled' : ''}>${k.aiBusy ? '<span class="spinner sm"></span> 生成中…' : `${icon('sparkles')} 生成候选词`}</button>
      </div>
      <div class="tiny muted">AI 只给候选词，检索仍是本地确定性匹配；单字词会被过滤，最多 20 个。未配置文本模型时可直接手填关键词，检索不受影响。</div>
      ${k.aiError ? `<div class="import-error kw-ai-error" role="alert">${icon('info')}<div><b>AI 关键词建议失败</b><div>${esc(k.aiError)}</div></div></div>` : ''}
      ${k.aiNotice ? `<div class="note-meta">${esc(k.aiNotice)}</div>` : ''}
      ${aiCands.length ? `<div class="kw-ai-cands" aria-label="AI 候选词">${aiCands.map((c, i) => `<div class="kw-ai-cand ${c.checked ? 'on' : ''}" data-kw-cand-row="${i}">
          <input type="checkbox" data-kw-cand-check="${i}" ${c.checked ? 'checked' : ''} aria-label="选择候选词「${esc(c.term)}」">
          <input class="input sm kw-cand-term" type="text" data-kw-cand-term="${i}" maxlength="40" value="${esc(c.term)}" aria-label="候选词 ${i + 1}（可编辑）">
          <select class="input sm kw-cand-weight" data-kw-cand-weight="${i}" aria-label="候选词「${esc(c.term)}」权重">${[1, 2, 3].map((n) => `<option value="${n}" ${Number(c.weight) === n ? 'selected' : ''}>权重 ${n}</option>`).join('')}</select>
          <span class="kw-cand-reason tiny muted">${esc(c.reason || '')}</span>
        </div>`).join('')}</div>
        <div class="row wrap gap-8 kw-ai-actions">
          <button type="button" class="btn ghost sm" data-book-action="kw-ai-toggle-all">${icon(aiAllChecked ? 'x' : 'check')} ${aiAllChecked ? '取消全选' : '全选候选'}</button>
          <span class="tiny muted">已勾选 ${aiPicked} / ${aiCands.length}（可编辑候选词与权重）</span>
          <button type="button" class="btn primary sm" data-book-action="kw-ai-add" ${aiPicked ? '' : 'disabled'}>${icon('plus')} 加入关键词（${aiPicked}）</button>
        </div>` : ''}
    </div>`;

    const advPanelHtml = !k.advancedOpen ? '' : `<div class="kw-adv-panel" aria-label="关键词检索高级选项">
      <label class="kw-adv-field"><span class="kw-adv-label">排除词</span><input class="input sm" type="text" data-kw-exclude maxlength="400" value="${esc(k.excludeInput)}" placeholder="用逗号分隔，如：回忆，梦境" aria-label="排除词（含这些词的章节不显示）"><span class="tiny muted">含排除词的章节不显示（不参与打分）</span></label>
      <label class="kw-adv-field kw-adv-num"><span class="kw-adv-label">至少命中</span><input class="input sm" type="number" min="1" max="${Math.max(1, totalTerms)}" step="1" data-kw-min-distinct value="${minDistinct}" aria-label="至少命中几个不同关键词"><span class="tiny muted">个不同关键词（当前最多 ${Math.max(1, totalTerms)} 个）</span></label>
      <label class="kw-adv-field"><span class="kw-adv-label">Top N / 全部</span><select class="input sm" data-kw-limit aria-label="返回章节数量">${[[20, '前 20 章'], [50, '前 50 章'], [100, '前 100 章（默认）'], [500, '前 500 章'], [1000, '全部（最多 1000 章）']].map(([n, label]) => `<option value="${n}" ${Number(k.limit) === n ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <label class="kw-adv-field kw-adv-check"><input type="checkbox" data-kw-case ${k.caseSensitive ? 'checked' : ''}> 英文区分大小写 <span class="tiny muted">（默认不区分；中文不受影响）</span></label>
    </div>`;

    const batch = k.batch;
    const taskActive = Boolean(state.task && !isTerminalStatus(state.task.status));
    const batchRunning = Boolean(batch && taskActive && state.task.id === batch.taskId);
    const batchPct = batch && batch.indexes?.length && state.task?.progress ? Math.max(0, Math.min(100, Number(state.task.progress) || 0)) : 0;
    let batchHtml = '';
    if (batchRunning) {
      batchHtml = `<section class="kw-callout kw-batch-run" aria-live="polite">
        <div class="row between wrap gap-8"><b><span class="spinner sm"></span> 正在分析所选章节：${esc(state.task.message || stageLabel(state.task.stage) || '分析中…')}</b><span class="tag accent">${batchPct}%</span></div>
        <div class="progress u-mt8"><i data-book-progress="${batchPct}"></i></div>
        <div class="row between wrap gap-8 u-mt8"><span class="tiny muted">共 ${batch.indexes.length} 章 · 按你的设置不会自动总评；取消会保留已完成章节的检查点。</span><button type="button" class="btn danger-outline sm" data-book-action="cancel-analysis" ${state.cancelling ? 'disabled' : ''}>${icon('x')} ${state.cancelling ? '正在取消…' : '取消分析'}</button></div>
      </section>`;
    } else if (batch && batch.status === 'done') {
      const anyDone = progress().anyDone && !batchRunning;
      batchHtml = `<section class="kw-callout kw-done-callout" role="status">
        <div class="row between wrap gap-10"><div class="grow"><b>${icon('check')} 所选章节分析完成${batch.analyzed != null ? `：成功 ${batch.analyzed} 章` : ''}${batch.failed ? `，失败 ${batch.failed} 章` : ''}</b>
          <div class="tiny muted">已刷新章节分析状态；按你的设置<strong>不会自动总评</strong>。可以在「章节分析」查看详情，或立即把已完成章节汇总成口味报告。</div></div>
          <div class="row wrap gap-6">
            <button type="button" class="btn ghost sm" data-book-action="tab" data-tab="chapters">${icon('list')} 去章节分析</button>
            ${anyDone ? `<button type="button" class="btn primary sm" data-book-action="summarize" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${actionLabel('summarize', '立即总评')}</button>` : ''}
          </div>
        </div>
      </section>`;
    } else if (batch && batch.status === 'cancelled') {
      batchHtml = `<section class="kw-callout kw-batch-cancelled" role="status"><b>${icon('info')} 已取消批量分析</b><div class="tiny muted">已完成的章节检查点已保留；可重新勾选未完成章节，或到「章节分析」点「继续分析」。</div></section>`;
    } else if (batch && batch.status === 'failed') {
      batchHtml = `<section class="kw-callout kw-batch-failed" role="alert"><b>${icon('info')} 批量分析失败</b><div class="tiny muted">${esc(batch.error?.message || errorText({ code: batch.error?.code, message: batch.error?.message }))}</div></section>`;
    }

    const queryCard = `<section class="card kw-query-card" aria-label="关键词找情节">
      <div class="row between wrap gap-8 kw-query-head">
        <div class="grow"><h2 class="section-title">${icon('search')} 关键词找情节</h2><div class="tiny muted">在全书正文里做本地确定性字面匹配（中文不分词子串、英文词边界、重叠不重复、标题命中加权、权重 1–3）。<b>不调用 AI、不上传任何内容</b>；相关度 0–100 是相对最高章的分数，<b>不是概率</b>。</div></div>
        <span class="tag ok">${icon('check')} 纯本地 · 无需模型</span>
      </div>
      <div class="kw-chips" aria-label="已有关键词">${chipsHtml}</div>
      <div class="kw-input-row">
        <input class="input kw-input" type="text" data-kw-input maxlength="120" value="${esc(k.input)}" placeholder="输入关键词（如：修罗场、打脸；多个词用逗号分隔）按回车添加" aria-label="添加关键词">
        <button type="button" class="btn secondary" data-book-action="kw-add">${icon('plus')} 添加</button>
        <button type="button" class="btn ghost ${k.aiOpen ? 'is-on' : ''}" data-book-action="kw-toggle-ai" aria-expanded="${k.aiOpen}">${icon('sparkles')} AI 帮我生成关键词</button>
      </div>
      <div class="tiny muted kw-input-hint">权重 1–3：数值越高，该词在打分里越重要；同一个词自动去重并取最大权重。关键词匹配只看字面，不会自动找同义词。</div>
      ${aiPanelHtml}${advPanelHtml}
      <div class="kw-query-actions">
        <button type="button" class="btn primary" data-book-action="kw-search" ${k.searchBusy ? 'disabled' : ''}>${k.searchBusy ? '<span class="spinner sm"></span> 正在扫描全书…' : `${icon('search')} 开始检索`}</button>
        <button type="button" class="btn ghost sm" data-book-action="kw-toggle-adv" aria-expanded="${k.advancedOpen}">${icon('sliders')} 高级选项${advSet ? ' · 已设置' : ''}${k.advancedOpen ? '（收起）' : '（排除词 / 至少命中 / Top N）'}</button>
        ${terms.length ? `<button type="button" class="btn ghost sm" data-book-action="kw-clear-terms" ${k.searchBusy ? 'disabled' : ''}>${icon('trash')} 清空关键词</button>` : ''}
        <span class="tiny muted kw-count-note">已添加 ${totalTerms} / 30 个关键词</span>
      </div>
      ${k.searchError ? `<div class="import-error kw-search-error" role="alert">${icon('info')}<div><b>检索失败</b><div>${esc(k.searchError)}</div></div></div>` : ''}
    </section>
    ${batchHtml}
    ${k.notice ? `<div class="callout kw-notice u-mb12"><span>${icon('info')}</span><div>${esc(k.notice)}</div></div>` : ''}`;

    const introCard = !res ? `<section class="card kw-intro-card">
      ${noChapters ? emptyState('book-open', '这本书还没有可检索的章节', '导入包含正文的 TXT / EPUB 后，再来用关键词找情节。')
        : terms.length === 0 ? emptyState('search', '输入关键词，找出最相关的情节章节', '例如输入「修罗场」「打脸」「退信」，或点「AI 帮我生成关键词」描述你想看的情节。检索是本地确定性匹配，不消耗模型额度。')
          : emptyState('search', '关键词已就绪', `已添加 ${totalTerms} 个关键词。点上方「开始检索」，全书按相关度排序后会列出命中次数、密度、覆盖度与原文高亮片段，勾选章节即可加入分析。`, `<button type="button" class="btn primary sm" data-book-action="kw-search" ${k.searchBusy ? 'disabled' : ''}>${icon('search')} 开始检索</button>`)}
    </section>` : '';

    if (!res) return `<div class="kw-wrap"><div id="keywordRankingMount" data-keyword-mount></div>${queryCard}${introCard}</div>`;

    const results = res.results || [];
    const shown = Math.min(results.length, Math.max(0, Number(k.visibleCount) || 50));
    const visible = results.slice(0, shown);
    const warnings = Array.isArray(res.warnings) ? res.warnings : [];
    const listRows = visible.map((r) => {
      const statusInfo = kwStatusOf(r.chapterIndex);
      const st = statusInfo.status;
      const meta = STATUS_META[st] || ['未分析', ''];
      const stText = st === 'done' && statusInfo.degraded ? '已分析 · 降级' : meta[0];
      const stClass = st === 'done' && statusInfo.degraded ? 'warn' : meta[1];
      const ignoredKw = Boolean(r.ignored) || st === 'ignored';
      const checked = k.selected.has(r.chapterIndex) && !ignoredKw;
      const hitTags = Object.entries(r.hitsByKeyword || {}).filter(([, n]) => Number(n) > 0).map(([term, n]) => `<span class="tag">${esc(term)} <b>×${Number(n)}</b></span>`).join('');
      const titleTags = (r.titleHits || []).map((term) => `<span class="tag accent" title="标题命中">标题 · ${esc(term)}</span>`).join('');
      const snippets = Array.isArray(r.snippets) ? r.snippets : [];
      const singleAnalyze = st === 'done' ? '重新分析' : (st === 'failed' ? '重试' : '单独分析');
      return `<article class="kw-row ${checked ? 'checked' : ''}" data-kw-row="${r.chapterIndex}" data-kw-index="${r.chapterIndex}" aria-label="第 ${r.chapterIndex + 1} 章检索结果">
        <div class="kw-row-check">
          <input type="checkbox" data-kw-select="${r.chapterIndex}" ${checked ? 'checked' : ''} ${ignoredKw ? 'disabled' : ''} aria-label="选择第 ${r.chapterIndex + 1} 章：${esc(r.chapterTitle || '')}">
        </div>
        <div class="kw-row-main">
          <div class="kw-row-top">
            <span class="kw-row-no">${String(r.chapterIndex + 1).padStart(2, '0')}</span>
            <span class="kw-row-title" title="${esc(r.chapterTitle || '')}">${esc(r.chapterTitle || `第 ${r.chapterIndex + 1} 章`)}</span>
            <span class="tag ${stClass} kw-row-status" data-kw-status="${esc(st)}">${esc(stText)}</span>${ignoredKw ? '<span class="tag" title="在章节分析里恢复后可参与分析与勾选">已忽略 · 不参与分析</span>' : ''}
            <span class="kw-score-wrap" aria-label="相关度 ${r.score} 分（满分 100，相对最高章）"><span class="kw-score-num"><b>${Number(r.score) || 0}</b><span class="tiny muted"> /100</span></span><span class="kw-score-track" aria-hidden="true"><i data-bar-pct="${kwScorePct(r.score)}"></i></span></span>
          </div>
          <div class="kw-row-metrics">
            <span class="tag">命中 ${Number(r.hitTotal) || 0} 次</span>
            <span class="tiny muted">密度 ${Number(r.densityPerK) || 0} 次/千字</span>
            <span class="tiny muted">正文覆盖 ${Math.round((Number(r.coverage) || 0) * 100)}%</span>
            <span class="tiny muted">命中不同词 ${Number(r.matchedDistinct) || 0}/${res.keywords?.length || 0}</span>
            ${hitTags}${titleTags}
          </div>
          ${snippets.length ? `<ul class="kw-snippets">${snippets.map((s) => `<li class="kw-snippet">${kwSnippetHtml(s)}</li>`).join('')}</ul>` : `<div class="tiny muted kw-no-snippet">${Number(r.hitTotal) === 0 && (r.titleHits || []).length ? '仅标题命中，正文没有出现该关键词。' : '没有可展示的命中片段。'}</div>`}
          <div class="kw-row-foot">
            <button type="button" class="btn ghost sm" data-book-action="kw-analyze-one" data-index="${r.chapterIndex}" ${running || st === 'skipped' || ignoredKw ? 'disabled' : ''}>${icon(st === 'done' ? 'refresh' : 'zap')} ${singleAnalyze}${st === 'done' ? '（不自动总评）' : ''}</button>
            <span class="tiny muted">${ignoredKw ? '已忽略章节不参与分析；可在「章节分析」里恢复' : (st === 'skipped' ? '空章不能分析' : '单章分析不会自动重算总评')}</span>
          </div>
        </div>
      </article>`;
    }).join('');

    const warningsHtml = warnings.length ? `<div class="kw-warnings" aria-label="检索提示">${warnings.map((w) => `<div class="kw-warn kw-warn-${esc(w.code || 'info')}">${icon('info')}<span>${esc(w.message || '')}</span></div>`).join('')}</div>` : '';
    const statusErrHtml = k.statusesError ? `<div class="callout warn u-mb8"><span>${icon('info')}</span><div class="tiny">章节分析状态读取失败：${esc(k.statusesError)}（不影响勾选与分析）</div></div>` : '';
    const shownNote = res.matchedChapters > results.length
      ? `共命中 ${res.matchedChapters} 章；按 Top N 只返回前 ${results.length} 章（可到「高级选项」调大 Top N）`
      : `共命中 ${res.matchedChapters} / ${res.totalChapters} 章 · 当前显示 ${shown} 章`;
    const moreBtn = results.length > 50
      ? (shown < results.length
        ? `<button type="button" class="btn secondary sm kw-expand" data-book-action="kw-expand-results">${icon('chevron-down')} 展开全部（还有 ${results.length - shown} 章）</button>`
        : `<button type="button" class="btn ghost sm kw-expand" data-book-action="kw-expand-results">${icon('chevron-up')} 收起，只看前 50 章</button>`)
      : '';
    const listHtml = results.length === 0
      ? emptyState('search', '没有章节命中', '关键词是字面匹配，不会自动找同义词。可以换更具体的词、降低「至少命中 N 个关键词」阈值，或去掉排除词后再试。')
      : `<div class="kw-list" aria-label="关键词检索结果列表">${listRows}</div>${moreBtn ? `<div class="kw-more">${moreBtn}</div>` : ''}`;

    return `<div class="kw-wrap"><div id="keywordRankingMount" data-keyword-mount></div>
      ${queryCard}
      <section class="card kw-result-card" aria-label="关键词检索结果">
        <div class="section-head kw-result-head"><h2 class="section-title">${icon('list')} 检索结果</h2><span class="section-sub">${icon('clock')} 本地扫描 ${Number(res.elapsedMs) || 0} ms · 未调用任何模型 · 相关度为相对分，不是概率</span></div>
        <div class="kw-summary">
          <span class="tag accent">${Number(res.matchedChapters) || 0} 章命中</span>
          <span class="tag">${esc(shownNote)}</span>
          <span class="tag warn">相对分非概率</span>
          ${res.excludedByTerms ? `<span class="tag">排除词过滤 ${res.excludedByTerms} 章</span>` : ''}
          ${res.belowMinDistinct ? `<span class="tag">未达最少命中 ${res.belowMinDistinct} 章</span>` : ''}
        </div>
        ${warningsHtml}${statusErrHtml}
        ${res.results.length ? kwAnalyzeBarHtml(res, running) : ''}
        ${listHtml}
        ${res.results.length ? `<div class="kw-foot-bar">${kwAnalyzeBarHtml(res, running)}<div class="tiny muted kw-evidence-note">证据优先：每条结果都列出命中次数、密度、命中词分布与原文片段；分数只用于相对排序。</div></div>` : ''}
      </section>
    </div>`;
  };

  // ------------------------------------------------------------------ 头部 / 运行面板 / 侧栏
  const mainButtonInfo = () => {
    const running = isRunning();
    const prog = progress();
    const mode = effectiveMode();
    if (running) return { label: '分析中…', disabled: true };
    if (mode === 'whole') return { label: state.profile ? '重新分析（整本）' : '开始分析（整本）', disabled: false };
    if (prog.allDone) return { label: '重新开始', disabled: false };
    if (prog.anyDone) return { label: '继续分析', disabled: false };
    return { label: '开始分析', disabled: false };
  };

  const analysisPanelHtml = () => {
    const t = state.task;
    if (t && !isTerminalStatus(t.status)) {
      const pct = Math.max(0, Math.min(100, Number(t.progress) || 0));
      const step = analysisStepIndex(t.stage, pct);
      const prog = progress();
      return `<section class="analysis-card" aria-live="polite">
        <div class="analysis-top"><span class="spinner" aria-hidden="true"></span><div class="grow"><div class="analysis-stage">${esc(stageLabel(t.stage))}${t.meta?.mode === 'chapter' || t.type === 'chapter_analysis' ? ' · 逐章分析' : ''}</div><div class="analysis-sub">${esc(t.message || '正在分析…')}</div></div><span class="analysis-pct" id="anPct">${pct}%</span></div>
        <div class="progress"><i data-book-progress="${pct}"></i></div>
        <div class="analysis-bottom"><div class="an-steps">${stageStepsHtml(step, true)}${prog.need ? `<span class="an-step done">已完成 ${prog.done}/${prog.need} 章</span>` : ''}</div><button type="button" class="btn danger-outline sm" data-book-action="cancel-analysis" ${state.cancelling ? 'disabled' : ''}>${icon('x')} ${state.cancelling ? '正在取消…' : '取消分析'}</button></div>
        <div class="modal-note">正在调用真实模型解读这本书；可随时取消。取消会保留已完成章节的检查点（不写半成品总档案），之后可「继续分析」只补未完成章节。</div>
      </section>`;
    }
    // v0.2.1：总评失败/取消的状态与重试语义——章节检查点保留，重试应重试「总评」而不是整本/逐章分析。
    const lastRun = state.analysis?.lastRun || null;
    const outcomeMode = state.lastOutcome?.mode || null;
    const summaryOutcome = Boolean(
      state.startErrorAction === 'summarize'
      || (state.lastOutcome && outcomeMode === 'summarize')
      || (!state.lastOutcome && lastRun?.mode === 'summarize' && (lastRun.status === 'failed' || lastRun.status === 'cancelled')),
    );
    const errSource = state.startError
      ? { code: state.startError.code, message: state.startError.message, title: state.startErrorAction === 'summarize' ? '无法开始总评' : '无法开始分析', action: state.startErrorAction === 'summarize' ? 'summarize' : 'analyze', summarize: state.startErrorAction === 'summarize' }
      : (state.lastOutcome && state.lastOutcome.status === 'failed'
        ? { code: state.lastOutcome.error?.code, message: state.lastOutcome.error?.message, title: summaryOutcome ? '总评失败（章节分析已保留）' : '分析失败', action: summaryOutcome ? 'summarize' : 'analyze', summarize: summaryOutcome }
        : state.lastOutcome && state.lastOutcome.status === 'cancelled'
          ? { code: 'TASK_CANCELLED', message: summaryOutcome ? '已取消本次总评：章节分析检查点已保留，可重新点「立即总评」重试。' : '已取消本次分析：已完成的章节检查点会保留，可点「继续分析」从断点继续。', title: summaryOutcome ? '总评已取消' : '分析已取消', action: summaryOutcome ? 'summarize' : 'analyze', summarize: summaryOutcome }
          : (!state.analysis?.running && !state.lastOutcome && lastRun?.mode === 'summarize' && lastRun.status === 'cancelled'
            ? { code: 'TASK_CANCELLED', message: '上次总评已取消：章节分析检查点已保留，可重新点「立即总评」重试。', title: '总评已取消', action: 'summarize', summarize: true }
            : (!state.analysis?.running && state.analysis?.lastError
              ? { code: state.analysis.lastError.code, message: state.analysis.lastError.message, title: (lastRun?.mode === 'summarize' && lastRun.status === 'failed') ? '总评失败（章节分析已保留）' : '上次分析失败', action: (lastRun?.mode === 'summarize' && lastRun.status === 'failed') ? 'summarize' : 'analyze', summarize: (lastRun?.mode === 'summarize' && lastRun.status === 'failed') }
              : null)));
    if (!errSource) return '';
    const progNow = progress();
    if (errSource.code === 'TASK_CANCELLED') {
      const isSum = errSource.action === 'summarize';
      return `<section class="card outcome-card"><div class="row gap-10"><span class="stat-ic">${icon('info')}</span><div class="grow"><b>${isSum ? '总评已取消' : '分析已取消'}</b><div class="muted small">${esc(errSource.message)}${progNow.done ? ` 目前已完成 ${progNow.done} 章。` : ''}</div></div><button type="button" class="btn secondary sm" data-book-action="${isSum ? 'summarize' : 'analyze'}">${icon(isSum ? 'refresh' : 'play')} ${isSum ? '立即总评' : (progNow.anyDone ? '继续分析' : '重新分析')}</button></div></section>`;
    }
    const guide = isModelConfigError({ code: errSource.code }) || errSource.code === 'MODEL_AUTH_FAILED';
    const isSummary = Boolean(errSource.summarize || errSource.action === 'summarize');
    return `<section class="card guidance-card summary-failed-card" role="alert">
      <div class="row gap-10 top"><span class="stat-ic warn">${icon('info')}</span><div class="grow">
        <b>${esc(errSource.title)}</b>
        <div class="muted">${esc(errorText({ code: errSource.code, message: errSource.message }))}</div>
        ${isSummary ? `<div class="modal-note">${progNow.done ? `已完成的 ${progNow.done} 章逐章分析结果完整保留，<strong>不需要重新分析章节</strong>；失败的只是总评。` : '章节分析结果已保留；失败的只是总评。'}可点「重试总评 / 立即总评」重试；若仍失败，请检查模型配置（设置 → 模型与思考 → 口味分析·汇总/总评）或稍后再试。</div>` : ''}
        ${guide ? `<div class="modal-note">请先在「设置 → 模型与思考」配置通道、Key 并按任务分配模型（默认自动），保存并测试连接成功后再回来${isSummary ? '总评' : '分析'}。也可到「参考书库 → 载入示例数据」查看示例报告（不调用模型）。</div>` : ''}
        <div class="row wrap u-mt8">
          ${guide ? `<a class="btn primary sm" href="#/settings">${icon('sliders')} 去设置配置模型</a>` : ''}
          ${isSummary
            ? `<button type="button" class="btn primary sm" data-book-action="summarize" ${state.preparing ? 'disabled' : ''}>${actionIcon('summarize', 'refresh')} ${actionLabel('summarize', '重试总评')}</button>${progNow.anyDone ? `<button type="button" class="btn secondary sm" data-book-action="summarize" ${state.preparing ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${actionLabel('summarize', '立即总评')}</button>` : ''}`
            : `<button type="button" class="btn secondary sm" data-book-action="analyze" ${state.preparing ? 'disabled' : ''}>${actionIcon('analyze', 'refresh')} ${actionLabel('analyze', '重试')}</button>${progNow.anyDone ? `<button type="button" class="btn ghost sm" data-book-action="summarize" ${state.preparing ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${actionLabel('summarize', '立即总评')}</button>` : ''}`}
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
      ${note ? `<div class="note-body">${esc(note)}</div><div class="note-meta">分析这本书时优先参考（优先级高于全局「我的口味」）；下次分析/重新分析/立即总评生效。</div>` : `<div class="note-empty">还没有补充说明。告诉 AI 分析这本书时要额外注意什么，例如“多关注对白里的潜台词”。</div>`}
    </section>`;
    const p = state.profile;
    const kwCard = p ? `<section class="card side-card">
      <div class="side-head"><h3 class="side-title">${icon('sparkles')} 口味关键词</h3><span class="tiny muted">来自这本书</span></div>
      <div class="kw-row">${deriveKeywords(p).map((k) => `<span class="tag accent">${esc(k)}</span>`).join('') || '<span class="muted small">暂无</span>'}</div>
      <div class="note-meta">${p.sample ? '示例数据，未调用模型' : (p.mode === 'chapter' || p.stats?.mode === 'chapter' ? `基于 ${p.stats?.basedOnChapters ?? '—'}/${p.stats?.totalChapters ?? '—'} 章逐章分析 · 引文保留 ${p.stats?.quotesKept ?? '—'}` : `基于 ${p.stats?.blocks ?? '—'} 个分块 · 引文保留 ${p.stats?.quotesKept ?? '—'}/${(p.stats?.quotesKept ?? 0) + (p.stats?.quotesDropped ?? 0)}`)}${Number(p.manualEditCount) ? ` · 手动编辑 ${p.manualEditCount} 次` : ''}</div>
    </section>` : '';
    return noteCard + kwCard + chaptersCardHtml();
  };

  const html = () => {
    if (state.loading) return `<div class="page report-page"><div class="loading-block"><span class="spinner"></span> 正在读取书籍与口味档案…</div></div>`;
    if (state.notFound) return `<div class="page report-page"><div class="card">${emptyState('info', '没有找到这本书', '它可能已经被删除，或者链接写错了。', `<a class="btn primary" href="#/library">${icon('arrow-left')} 回到参考书库</a>`)}</div></div>`;
    if (state.error) return `<div class="page report-page"><div class="card">${emptyState('info', '书籍加载失败', state.error, `<div class="row wrap justify-center"><button type="button" class="btn primary" data-book-action="retry">${icon('refresh')} 重试</button><a class="btn ghost" href="#/library">返回参考书库</a></div>`)}</div></div>`;
    const b = state.book;
    const p = state.profile;
    const running = isRunning();
    const done = Boolean(p);
    const prog = progress();
    const stale = Boolean(state.analysis?.profileStale);
    const degraded = isDegraded(p);
    const tags = (b.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join('');
    const tab = state.tab === 'auto' ? (p ? 'report' : 'chapters') : state.tab;
    const mainBtn = mainButtonInfo();
    const mode = effectiveMode();
    const canSummarize = prog.anyDone;
    const statusTag = running ? '<span class="tag accent">分析中</span>' : (p ? `<span class="tag ok">${icon('check')} 已分析</span>` : (prog.anyDone ? `<span class="tag warn">${icon('clock')} 已完成 ${prog.done}/${prog.need} 章</span>` : '<span class="tag warn">待分析</span>'));
    const staleBadge = p && stale ? '<span class="tag warn">总评过期</span>' : '';
    // v0.4.0 C：我的评分（1–5 星可点选，点已选中的星可清除？用「清除」按钮）与我的说明（写入补充说明系统块）
    const ur = Number.isInteger(b.userRating) ? b.userRating : null;
    const uNote = String(b.userNote || '').trim();
    const ratingHtml = `<div class="bh-rating" data-book-rating="${ur || 0}">
      <span class="tiny muted">我的评分</span>
      <span class="rating-stars" role="group" aria-label="我的评分（1–5 星）">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${ur && ur >= n ? 'on' : ''}" data-book-action="rate-book" data-star="${n}" aria-label="${n} 星" aria-pressed="${ur === n}" title="${n} 星">${ur && ur >= n ? '★' : '☆'}</button>`).join('')}</span>
      ${ur ? `<span class="tiny muted rating-num">${ur}/5</span><button type="button" class="link-btn tiny" data-book-action="rate-book" data-star="0">清除评分</button>` : '<span class="tiny muted">未评分</span>'}
      <button type="button" class="btn ghost sm" data-book-action="edit-user-note">${icon('edit')} ${uNote ? '编辑我的说明' : '添加我的说明'}</button>
      ${uNote ? `<span class="bh-note tiny muted" title="${esc(uNote)}">${icon('quote')} ${esc(clip(uNote, 70))}</span>` : ''}
      <span class="tiny muted">评分/说明会写入补充说明并让全局口味按评分加权</span>
    </div>`;
    // v0.2.1：上次运行摘要使用中文状态并带上失败原因，避免残留/英文状态造成误读（后端 lastRun 已如实记录 summarize）。
    const lr = state.analysis?.lastRun || null;
    const lrModeLabel = lr ? ({ chapter: '逐章分析', whole: '整本分析', summarize: '立即总评' }[lr.mode] || lr.mode || '分析') : '';
    const lrStatusLabel = lr ? ({ completed: '完成', partial: '部分完成', cancelled: '已取消', failed: '失败', interrupted: '已中断' }[lr.status] || lr.status || '') : '';
    const lrErrMsg = lr && lr.status === 'failed' ? (lr.error?.message || state.analysis?.lastError?.message || '') : '';
    const lastRunHtml = lr ? `<div class="bh-run tiny muted">本次用量：${esc(lrModeLabel)} · ${esc(lrStatusLabel)} · ${Number(lr.usage?.calls) || 0} 次调用 · ${usageSummaryText()}${lr.usage?.embeddingCalls ? ` · 向量 ${lr.usage.embeddingCalls} 次` : ''} · 用时 ${(Math.max(0, Number(lr.durationMs) || 0) / 1000).toFixed(1)} 秒${lrErrMsg ? ` · 原因：${esc(clip(lrErrMsg, 90))}` : ''} · 会话 ${state.analysisSession?.batchesCount || 0} 批 / rev ${state.analysisSession?.revision ?? 0}${state.analysisSession?.rollingSummary ? ` · ${esc(clip(state.analysisSession.rollingSummary, 60))}` : ''}</div>` : '';
    const infoDrawerHtml = state.drawerOpen ? `<div class="app-drawer-overlay book-drawer-overlay" data-book-action="close-info" aria-hidden="true"></div>
      <aside class="app-drawer book-drawer" id="bookInfoDrawer" role="dialog" aria-modal="false" aria-label="书籍信息">
        <div class="app-drawer-head"><h2 class="app-drawer-title">${icon('info')} 书籍信息</h2><button type="button" class="icon-btn app-drawer-close" data-book-action="close-info" aria-label="收起书籍信息" title="收起">${icon('x')}</button></div>
        <div class="app-drawer-body">
          <div class="book-info-top">
            ${coverHtml(b.title, b.author || '佚名', b.id)}
            <div class="bh-main">
              <div class="bh-tags">${b.sample ? '<span class="tag accent">示例数据</span>' : ''}${tags}</div>
              <div class="bh-meta"><span>${esc(b.author || '佚名')}</span><span class="sep">·</span><span>${fmtWords(b.charCount || 0)}</span><span class="sep">·</span><span>${b.chapterCount || 0} 章</span>${Number(b.imageCount) > 0 ? `<span class="sep">·</span><span>${Number(b.imageCount)} 张原书插图（仅预览/阅读显示，口味分析只用文字）</span>` : ''}${b.formatName ? `<span class="sep">·</span><span>${esc(b.formatName)}</span>` : ''}</div>
              <div class="bh-time">${icon('clock')} ${b.analysis?.lastAnalyzedAt ? `上次总评：${esc(fmtDateTime(b.analysis.lastAnalyzedAt))}（${esc(timeAgo(b.analysis.lastAnalyzedAt))}）` : '还没有总评 · 逐章分析全部完成后会自动总评，也可分析任意几章后点「立即总评」'}</div>
            </div>
          </div>
          ${ratingHtml}
          ${lastRunHtml}
          <div class="book-info-section">
            <div class="book-info-title">分析设置</div>
            <div class="row wrap gap-8">
              <label class="bh-mode"><span class="tiny muted">分析方式</span><select class="input sm" data-book-mode aria-label="分析方式" ${running ? 'disabled' : ''}><option value="chapter" ${mode === 'chapter' ? 'selected' : ''}>逐章分析（默认）</option><option value="whole" ${mode === 'whole' ? 'selected' : ''}>整本分析</option></select></label>
              <button type="button" class="btn ghost sm" data-book-action="toggle-analysis-options" aria-expanded="${state.analysisOptionsOpen}" ${running ? 'disabled' : ''}>${icon('sliders')} 分析选项${buildAnalysisOverride() ? ' · 已自定义' : ''}</button>
              <button type="button" class="btn secondary sm" data-book-action="edit-supplement" ${running ? 'disabled' : ''}>${icon('edit')} 补充说明</button>
              <button type="button" class="btn secondary sm" data-book-action="edit-profile" ${done && !running ? '' : 'disabled'} title="${done ? '手动编辑总体画像、各层要点、文风打分与视角口吻' : '生成档案后才能手动编辑'}">${icon('sliders')} 编辑档案</button>
              <button type="button" class="btn secondary sm" data-book-action="profile-versions" ${done && !running ? '' : 'disabled'} title="${done ? '查看/恢复口味档案历史版本' : '生成档案后才能查看历史版本'}">${icon('clock')} 历史版本</button>
            </div>
            ${analysisOverridePanelHtml()}
          </div>
          <div class="book-info-section">
            <div class="book-info-title">用量与费用估算</div>
            <div class="tiny muted" data-book-price-estimate>${preRunEstimateHtml()}</div>
            <div class="field-note">${state.analysis?.lastRun ? '「本次用量」在上方；费用仅为估算，以实际用量/账单为准。' : '还没有用量记录；开始分析后会显示本次用量与费用估算。'}</div>
          </div>
          <div class="field-note">分析方式、临时模型、分析选项等仅影响之后发起的分析；已生成的报告不变。</div>
        </div>
      </aside>` : '';
    return `<div class="page report-page${state.drawerOpen ? ' has-info-drawer' : ''}">
      <a class="back-link" href="#/library">${icon('arrow-left')} 返回参考书库</a>
      <section class="card book-head book-head-compact">
        <div class="bh-compact-main">
          <div class="bh-tags">${statusTag}${staleBadge} ${b.sample ? '<span class="tag accent">示例数据</span>' : ''}</div>
          <h1 class="bh-title">${esc(b.title || '未命名')}</h1>
        </div>
        <div class="bh-compact-actions">
          <div class="row wrap gap-8 bh-primary-row">
            <button type="button" class="btn primary lg" data-book-action="analyze" ${(mainBtn.disabled || state.preparing) ? 'disabled' : ''}>${actionIcon('analyze', 'sparkles')} ${esc(actionLabel('analyze', mainBtn.label))}</button>
            ${canSummarize ? `<button type="button" class="btn ${(!p || stale) ? 'primary' : 'secondary'} lg ${(!p || stale) ? 'is-stale' : ''}" data-book-action="summarize" ${prepDisabled(running) ? 'disabled' : ''}>${actionIcon('summarize', 'check')} ${state.preparing === 'summarize' ? '准备中…' : (stale ? '立即总评 · 有更新' : '立即总评')}</button>` : ''}
            <button type="button" class="btn secondary lg drawer-entry-btn book-info-toggle" data-book-action="toggle-info" aria-expanded="${state.drawerOpen}" aria-controls="bookInfoDrawer">${icon('info')} ${state.drawerOpen ? '收起书籍信息' : '书籍信息'}</button>
          </div>
          ${prepareCalloutHtml()}
        </div>
      </section>
      ${infoDrawerHtml}
      ${analysisPanelHtml()}
      ${(b.sample || degraded) && !running ? `<div class="callout ${degraded ? 'warn' : ''} u-mb12"><span>${icon(degraded ? 'info' : 'sparkles')}</span><div><b>${b.sample ? '这是示例数据' : '本次分析存在降级'}</b><div class="sub">${b.sample ? '由「载入示例数据」生成，未调用任何模型，仅用于浏览界面与体验流程；分析真实书籍后会由模型重新生成。' : `${degradedText(p)}${(p.warnings || []).length ? ' 详情：' + (p.warnings || []).slice(0, 2).map((w) => String(w).slice(0, 90)).join('；') : ''}`}</div></div></div>` : ''}
      <nav class="book-tabs" role="tablist" aria-label="单书页面">
        <button type="button" role="tab" class="book-tab ${tab === 'report' ? 'active' : ''}" aria-selected="${tab === 'report'}" data-book-action="tab" data-book-tab="report" data-tab="report">${icon('sparkles')} 口味报告${p ? `<span class="tab-count">${p.stats?.mode === 'chapter' || p.mode === 'chapter' ? `${p.stats?.basedOnChapters ?? 0}/${p.stats?.totalChapters ?? prog.total}` : (p.stats?.blocks ?? '')}` : ''}${p && stale ? '<span class="tab-dot" title="总评有更新"></span>' : ''}</button>
        <button type="button" role="tab" class="book-tab ${tab === 'chapters' ? 'active' : ''}" aria-selected="${tab === 'chapters'}" data-book-action="tab" data-book-tab="chapters" data-tab="chapters">${icon('list')} 章节分析<span class="tab-count">${prog.done}/${prog.need || prog.total}</span></button>
        <button type="button" role="tab" class="book-tab ${tab === 'keywords' ? 'active' : ''}" aria-selected="${tab === 'keywords'}" data-book-action="tab" data-book-tab="keywords" data-tab="keywords">${icon('search')} 关键词找情节<span class="tab-count">${state.keyword.result ? `${state.keyword.result.matchedChapters}` : '新'}</span></button>
      </nav>
      ${tab === 'chapters' ? `<div class="book-tab-panel" role="tabpanel" aria-label="章节分析">${chaptersTabHtml()}</div>`
        : tab === 'keywords' ? `<div class="book-tab-panel" role="tabpanel" aria-label="关键词找情节">${keywordsTabHtml()}</div>`
          : `<div class="book-tab-panel" role="tabpanel" aria-label="口味报告"><div class="report-grid"><div class="report-main">${reportTabHtml()}</div><aside class="report-side">${sideHtml()}</aside></div></div>`}
    </div>`;
  };

  const paint = () => {
    if (!ctx.isActive()) return;
    container.innerHTML = html();
    // CSP style-src 'self'：不写内联 style 属性，渲染后用 DOM style 属性设置宽度/透明度
    container.querySelectorAll('[data-book-progress]').forEach((bar) => {
      bar.style.width = `${Math.max(0, Math.min(100, Number(bar.dataset.bookProgress) || 0))}%`;
    });
    container.querySelectorAll('[data-bar-pct]').forEach((el) => {
      el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.barPct) || 0))}%`;
      if (el.dataset.barOp) el.style.opacity = el.dataset.barOp;
    });
  };
  const schedulePaint = () => { if (paintScheduled) return; paintScheduled = true; requestAnimationFrame(() => { paintScheduled = false; paint(); }); };

  // ------------------------------------------------------------------ 数据加载
  const detailKey = (index) => String(index);
  const loadChapterList = async ({ append = false, quiet = false } = {}) => {
    const cl = state.chapterList;
    if (cl.loading && append) return;
    cl.loading = true; cl.error = '';
    if (!quiet) schedulePaint();
    try {
      const qs = new URLSearchParams({ limit: String(cl.limit), offset: String(append ? cl.items.length : 0) });
      if (cl.filter && cl.filter !== 'all') qs.set('status', cl.filter);
      if (cl.q) qs.set('q', cl.q);
      const data = await api.get(`/books/${encodeURIComponent(id)}/chapter-analyses?${qs.toString()}`);
      if (!ctx.isActive()) return;
      cl.items = append ? [...cl.items, ...(data.items || [])] : (data.items || []);
      cl.total = Number(data.total) || cl.items.length; cl.allTotal = data.allTotal ?? cl.total;
      cl.counts = data.counts || cl.counts; cl.hasMore = Boolean(data.hasMore); cl.stale = Boolean(data.profileStale);
      if (!state.analysis && cl.counts) state.analysis = { ...(state.analysis || {}), chapterProgress: cl.counts, profileStale: cl.stale };
    } catch (err) { cl.error = errorText(err); }
    cl.loading = false;
    if (ctx.isActive()) paint();
  };

  const loadDetail = async (index, { force = false } = {}) => {
    const key = detailKey(index);
    if (state.detailBusy[key] || (!force && state.details[key] && !state.details[key].error)) return;
    state.detailBusy[key] = true;
    state.details[key] = { loading: true };
    schedulePaint();
    try {
      const data = await api.get(`/books/${encodeURIComponent(id)}/chapters/${index}/analysis`);
      if (ctx.isActive()) state.details[key] = { loading: false, data };
    } catch (err) {
      if (ctx.isActive()) state.details[key] = { loading: false, error: errorText(err) };
    }
    state.detailBusy[key] = false;
    if (ctx.isActive()) paint();
  };

  const reloadData = async (showLoading = true) => {
    if (showLoading) { state.loading = true; state.error = ''; state.notFound = false; paint(); }
    try {
      const detail = await api.get(`/books/${encodeURIComponent(id)}`);
      state.book = detail.book;
      const [profileData, chaptersData, analysisData, settingsData, pricingData, sessionData] = await Promise.all([
        detail.hasProfile ? api.get(`/books/${encodeURIComponent(id)}/profile`).catch((err) => { if (err?.status === 404) return null; throw err; }) : Promise.resolve(null),
        api.get(`/books/${encodeURIComponent(id)}/chapters?limit=500`).catch(() => ({ items: [] })),
        api.get(`/books/${encodeURIComponent(id)}/analysis`),
        api.get('/settings').catch(() => null),
        api.get('/pricing').catch(() => null),
        api.get(`/books/${encodeURIComponent(id)}/analysis-session`).catch(() => null),
      ]);
      state.profile = profileData?.profile || null;
      state.chapters = chaptersData?.items || [];
      state.analysis = analysisData || null;
      state.pricing = pricingData || null;
      state.analysisSession = sessionData?.session || null;
      if (settingsData?.settings) {
        state.modelSettings = settingsData.settings;
        if (!state.modeTouched) state.mode = settingsData.settings.analysis?.defaultMode === 'whole' ? 'whole' : 'chapter';
      }
      // 第一次加载或任务结束后强制刷新章节列表与已展开的详情
      const cl = state.chapterList;
      if (!cl.counts) { /* 继承 analysis 里的进度，稍后列表刷新 */ }
      await loadChapterList({ quiet: true });
      const open = [...state.expanded];
      for (const idx of open) { /* 详情懒刷新：仅刷新已缓存且没有缓存标记的 */ if (state.details[detailKey(idx)]?.data) await loadDetail(idx, { force: true }).catch(() => {}); }
    } catch (err) {
      if (err?.code === 'BOOK_NOT_FOUND' || err?.status === 404) state.notFound = true;
      else state.error = errorText(err);
    }
    state.loading = false;
    paint();
    const running = state.analysis?.running;
    if (running?.id && !(state.task && !isTerminalStatus(state.task.status) && state.task.id === running.id)) attachTask(running);
  };

  const refreshProgressQuietly = async () => {
    if (!ctx.isActive()) return;
    try {
      const [analysisData, listData] = await Promise.all([
        api.get(`/books/${encodeURIComponent(id)}/analysis`),
        api.get(`/books/${encodeURIComponent(id)}/chapter-analyses?limit=${state.chapterList.limit}&offset=0${state.chapterList.filter !== 'all' ? `&status=${state.chapterList.filter}` : ''}${state.chapterList.q ? `&q=${encodeURIComponent(state.chapterList.q)}` : ''}`),
      ]);
      if (!ctx.isActive()) return;
      state.analysis = analysisData;
      const cl = state.chapterList;
      cl.items = listData.items || []; cl.total = Number(listData.total) || cl.items.length; cl.counts = listData.counts || cl.counts; cl.hasMore = Boolean(listData.hasMore); cl.stale = Boolean(listData.profileStale);
    } catch { /* 忽略轮询错误；任务结束后会完整刷新 */ }
  };

  // ------------------------------------------------------------------ 关键词找情节：操作
  const kwAddFromInput = () => {
    const k = kw();
    const r = addKeywordParts(k.input, { weight: 1 });
    k.input = '';
    if (r.added > 0) {
      kwInvalidateResult();
      toast(`已添加 ${r.added} 个关键词${r.duplicate ? `（${r.duplicate} 个重复已忽略）` : ''}`, 'success');
    } else if (r.duplicate > 0) {
      toast('关键词已在列表中（同一个词会去重，权重取最大）', 'info');
    } else if (r.full > 0) {
      toast('最多添加 30 个关键词，请先移除一些', 'warn');
    } else if (r.invalid > 0) {
      toast('单个关键词不能超过 40 字', 'warn');
    } else {
      toast('请输入至少一个关键词', 'info');
    }
    paint();
  };

  const kwRunSuggest = async () => {
    const k = kw();
    if (k.aiBusy) return;
    const intent = k.intent.trim();
    if (!intent) { k.aiError = '请先填写想看的情节 / 场景 / 情绪（例如：当众对峙、空气都僵住的修罗场）。'; paint(); return; }
    k.aiBusy = true; k.aiError = ''; k.aiNotice = '';
    paint();
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/keywords/suggest`, { intent });
      if (!ctx.isActive()) return;
      k.aiCandidates = (data.keywords || []).map((x) => ({ term: x.term || '', weight: Math.max(1, Math.min(3, Number(x.weight) || 1)), reason: x.reason || '', checked: true }));
      k.aiNotice = (data.warnings || []).map((w) => w.message).join(' ');
      if (k.aiCandidates.length === 0) k.aiError = '模型没有返回可用候选词；可以直接手填关键词，或重试。';
    } catch (err) {
      if (ctx.isActive()) {
        let msg = errorText(err);
        if (isModelConfigError({ code: err?.code }) || err?.code === 'MODEL_AUTH_FAILED') msg += '（可到「设置 → 模型与思考」配置；也可以直接手动添加关键词——本地检索不依赖模型）';
        k.aiError = msg;
      }
    }
    k.aiBusy = false;
    if (ctx.isActive()) paint();
  };

  const kwAddAiCandidates = () => {
    const k = kw();
    const picked = k.aiCandidates.filter((c) => c.checked);
    if (picked.length === 0) { toast('请先勾选至少一个候选词', 'warn'); return; }
    let added = 0; let duplicate = 0; let invalid = 0; let full = 0;
    for (const c of picked) {
      const term = String(c.term || '').trim();
      if (!term || term.length > 40) { invalid++; continue; }
      if (k.terms.some((t) => kwNorm(t.term) === kwNorm(term))) { duplicate++; continue; }
      if (k.terms.length >= 30) { full++; continue; }
      k.terms.push({ term, weight: Math.max(1, Math.min(3, Number(c.weight) || 1)) });
      added++;
    }
    if (added > 0) {
      // 不覆盖用户已有关键词：只做合并追加；加入后清空候选并收起 AI 面板
      kwInvalidateResult();
      k.aiCandidates = []; k.aiOpen = false; k.aiNotice = ''; k.aiError = '';
      toast(`已加入 ${added} 个关键词${duplicate ? `（${duplicate} 个已存在，未覆盖）` : ''}${invalid ? `（${invalid} 个无效已跳过）` : ''}${full ? `（超过 30 个上限的 ${full} 个未加入）` : ''}`, 'success');
    } else {
      k.aiError = `${full ? '关键词已达 30 个上限；' : ''}${invalid ? '候选词为空或超过 40 字；' : ''}${duplicate ? '选中的候选词都已在关键词中（未重复添加，也没有覆盖你原来的权重）。' : ''}`.replace(/；$/, '');
      toast('候选词没有加入：请检查重复、空词或上限', 'info');
    }
    paint();
  };

  const kwRunSearch = async () => {
    const k = kw();
    if (k.searchBusy) return;
    if (k.input.trim()) {
      const r = addKeywordParts(k.input, { weight: 1 });
      k.input = '';
      if (r.invalid > 0 || r.full > 0) k.searchError = `${r.invalid ? `${r.invalid} 个关键词超过 40 字未添加；` : ''}${r.full ? '关键词已达 30 个上限；' : ''}`;
    }
    if (k.terms.length === 0) {
      k.searchError = '请先添加至少一个关键词（输入后按回车或点「添加」）。';
      paint(); toast('请先添加至少一个关键词', 'warn'); return;
    }
    const excludeTerms = kwSplitTerms(k.excludeInput);
    if (excludeTerms.length > 20) { k.searchError = '排除词最多 20 个，请精简后再检索。'; paint(); toast(k.searchError, 'warn'); return; }
    const invalidEx = excludeTerms.find((x) => x.length > 40);
    if (invalidEx) { k.searchError = '单个排除词不能超过 40 字。'; paint(); toast(k.searchError, 'warn'); return; }
    const totalTerms = k.terms.length;
    let minDistinct = Math.floor(Number(k.minDistinct) || 1);
    if (!Number.isFinite(minDistinct) || minDistinct < 1) minDistinct = 1;
    if (minDistinct > totalTerms) minDistinct = totalTerms;
    k.minDistinct = minDistinct;
    k.searchBusy = true; k.searchError = ''; k.notice = '';
    paint();
    try {
      const body = {
        keywords: k.terms.map((t) => ({ term: t.term, weight: t.weight })),
        excludeTerms, minDistinct, limit: Math.max(1, Math.min(1000, Number(k.limit) || 100)),
      };
      if (k.caseSensitive) body.caseSensitive = true;
      const data = await api.post(`/books/${encodeURIComponent(id)}/keywords/search`, body);
      if (!ctx.isActive()) return;
      k.result = data;
      k.visibleCount = Math.min(50, (data.results || []).length);
      k.selected = new Set(); k.batch = null; k.notice = '';
      k.searchBusy = false;
      paint();
      await refreshKeywordStatuses();
      if (ctx.isActive()) paint();
      toast(`检索完成：共 ${Number(data.matchedChapters) || 0} 章命中（本地确定性计算，未调用 AI）`, Number(data.matchedChapters) ? 'success' : 'info');
    } catch (err) {
      if (ctx.isActive()) { k.searchError = errorText(err); paint(); toast(k.searchError, 'error'); }
    } finally {
      k.searchBusy = false;
    }
  };

  const kwAnalyzeSelected = async () => {
    const k = kw();
    if (isRunning()) { toast('当前有分析任务进行中，请等待完成或先取消', 'info'); return; }
    if (!k.result) return;
    const selected = [...k.selected].sort((a, b) => a - b);
    if (selected.length === 0) { k.notice = '请先勾选要分析的章节（行首复选框，或点「全选结果」）。'; paint(); toast('请先勾选要分析的章节', 'warn'); return; }
    const targets = kwTargets();
    const skipped = selected.length - targets.length;
    if (targets.length === 0) {
      k.notice = k.skipAnalyzed
        ? '所选章节都已分析（或为空章），没有需要分析的章节。如果要重新分析，请取消勾选「跳过已分析章节」。'
        : '所选章节没有可分析的正文内容。';
      paint(); toast(k.notice, 'info'); return;
    }
    k.notice = ''; k.searchError = '';
    const override = buildAnalysisOverride();
    const payload = { indexes: targets, ...(override?.map ? { override: { map: override.map } } : {}) };
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/chapters/analyze`, payload);
      const taskId = data.taskId || data.task?.id;
      k.batch = { taskId, indexes: targets, status: 'running', analyzed: null, failed: null, incomplete: false, error: null, skipped };
      if (override?.map) state.analysisOverride.map = { channelId: null, model: null, thinking: 'auto' };
      state.startError = ''; state.lastOutcome = null;
      attachTask(data.task || { id: taskId, status: data.status || 'queued', progress: 1, stage: 'queued', message: '任务已创建' });
      toast(`已开始分析所选 ${targets.length} 章${skipped ? `（已跳过 ${skipped} 章已分析/空章）` : ''}；不会自动总评`, 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') { toast('这本书已经在分析中，正在接管进度…', 'info'); await reloadData(false); return; }
      k.notice = `批量分析未能开始：${errorText(err)}`;
      paint(); toast(k.notice, 'error');
    }
  };

  // ------------------------------------------------------------------ 任务
  const handleTaskDone = async (t) => {
    if (!ctx.isActive()) return;
    const kwState = kw();
    const doneTaskId = t.id || t.taskId || state.task?.id || null;
    const kwBatch = kwState.batch && doneTaskId && kwState.batch.taskId === doneTaskId ? kwState.batch : null;
    state.cancelling = false;
    state.lastOutcome = { status: t.status, error: t.error || null, mode: t.meta?.mode || state.task?.meta?.mode || null };
    const res = t.result || null;
    if (kwBatch) {
      kwBatch.status = t.status === 'completed' ? 'done' : (t.status === 'cancelled' ? 'cancelled' : 'failed');
      kwBatch.analyzed = res?.analyzed ?? null;
      kwBatch.failed = res?.failedThisRun ?? null;
      kwBatch.incomplete = Boolean(res?.incomplete);
      kwBatch.error = t.error || null;
      kwState.batch = kwBatch;
      kwState.notice = '';
    }
    if (t.status === 'completed') {
      if (kwBatch) {
        const okN = res?.analyzed ?? 0; const failN = res?.failedThisRun ?? 0;
        toast(`所选章节分析完成：成功 ${okN} 章${failN ? `，失败 ${failN} 章` : ''}；未自动总评，可点「立即总评」`, okN > 0 ? 'success' : 'info');
      } else if (res?.profile) toast(res.mode === 'chapter' ? `总评完成（基于 ${res.basedOnChapters ?? '—'} 章），口味报告已更新` : '分析完成，口味报告已更新', 'success');
      else if (res && res.mode === 'chapter') toast(res.incomplete ? `本次完成 ${res.analyzed ?? 0} 章；还有未完成章节，可继续分析或先「立即总评」` : `逐章分析完成`, res.incomplete ? 'info' : 'success');
      else toast('任务已完成', 'success');
    } else if (t.status === 'cancelled') toast((t.meta?.mode === 'summarize' ? '已取消总评（章节检查点会保留，可重新点「立即总评」）' : '已取消分析（已完成的章节检查点会保留）'), 'info');
    else if (t.status === 'failed') {
      const failMsg = errorText({ code: t.error?.code, message: t.error?.message });
      toast(t.meta?.mode === 'summarize' ? `总评失败（章节分析已保留，可重试总评）：${failMsg}` : failMsg, 'error');
    }
    state.task = { ...t, id: t.id || state.task?.id || t.taskId };
    state.details = {};
    await reloadData(false);
    state.task = { ...t, id: t.id || t.taskId || state.task?.id };
    if (kwState.result) await refreshKeywordStatuses();
    paint();
  };

  const attachTask = (task) => {
    const taskId = task.id || task.taskId;
    if (!taskId) return;
    closeSub();
    state.task = { ...task, id: taskId };
    state.startError = ''; state.startErrorAction = ''; state.lastOutcome = null; state.cancelling = false;
    paint();
    taskSub = subscribeTask(taskId, {
      onTask(t) {
        if (!ctx.isActive()) return;
        state.task = { ...state.task, ...t, id: taskId };
        if (state.task.status !== 'cancelled') state.cancelling = state.cancelling && !isTerminalStatus(t.status);
        schedulePaint();
        const now = Date.now();
        if (now - state.lastProgressRefresh > 1200) {
          state.lastProgressRefresh = now;
          refreshProgressQuietly().then(() => schedulePaint()).catch(() => {});
        }
      },
      onDone(t) { handleTaskDone({ ...t, id: taskId }); },
      onError(err) { if (!ctx.isActive()) return; state.task = null; toast(errorText(err), 'error'); schedulePaint(); },
    });
  };

  // ------------------------------------------------------------------ 操作
  // v0.3.2：POST 期间立即反馈（按钮禁用 + 准备中… + spinner + 状态提示；>2s 追加“大书首次读取需要一点时间”）。
  const beginPrepare = (kind) => {
    state.preparing = kind; state.prepareSlow = false;
    if (prepareTimer) clearTimeout(prepareTimer);
    prepareTimer = setTimeout(() => {
      if (state.preparing === kind) { state.prepareSlow = true; if (ctx.isActive()) paint(); }
    }, 2000);
    if (ctx.isActive()) paint();
  };
  const endPrepare = () => {
    if (prepareTimer) { clearTimeout(prepareTimer); prepareTimer = null; }
    state.preparing = null; state.prepareSlow = false;
  };
  ctx.onCleanup(() => { if (prepareTimer) { clearTimeout(prepareTimer); prepareTimer = null; } });

  const startAnalysis = async () => {
    if (isRunning() || state.preparing) return;
    const mode = effectiveMode();
    const prog = progress();
    state.startError = ''; state.startErrorAction = ''; state.lastOutcome = null;
    const payload = { mode };
    let reset = false;
    if (mode === 'chapter') {
      if (prog.allDone) {
        const ok = await confirmDialog({ title: '重新开始逐章分析？', text: `将清空已完成的 ${prog.done} 章分析检查点并从头逐章分析；已有口味报告在新总评完成前仍然保留，但会标记为「总评过期」。`, confirmText: '清空并重新开始', danger: true });
        if (!ok) return;
        reset = true; payload.reset = true;
      }
      // 继续/开始：只处理未完成章节（保留检查点）
    }
    const override = buildAnalysisOverride();
    if (override) payload.override = override;
    kw().batch = null;
    beginPrepare('analyze');
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/analyze`, payload);
      state.analysisOverride = { map: { channelId: null, model: null, thinking: 'auto' }, reduce: { channelId: null, model: null, thinking: 'auto' } };
      state.analysisOptionsOpen = false;
      if (reset) { state.details = {}; state.expanded = new Set(); }
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast(reset ? '已清空进度，开始逐章分析' : (mode === 'whole' ? '已开始整本分析，可在进度卡中查看阶段或取消' : (prog.anyDone ? `继续分析未完成章节（已完成 ${prog.done} 章将跳过）` : '已开始逐章分析，可在进度卡中查看阶段或取消')), 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') { toast('这本书已经在分析中，正在接管进度…', 'info'); await reloadData(false); return; }
      if (err?.code === 'ANALYSIS_NOTHING_TO_DO') { toast('所有章节都已分析完成；如需重做请用「重新开始」，或对单章重新分析', 'info'); await reloadData(false); return; }
      state.startErrorAction = 'analyze';
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint(); toast(errorText(err), 'error');
    } finally {
      endPrepare();
      if (ctx.isActive()) paint();
    }
  };

  const startSummarize = async () => {
    if (isRunning() || state.preparing) return;
    state.startError = ''; state.startErrorAction = ''; state.lastOutcome = null;
    const override = buildAnalysisOverride();
    kw().batch = null;
    beginPrepare('summarize');
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/summarize`, override?.reduce ? { override: { reduce: override.reduce } } : {});
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast('已开始立即总评：用已完成章节重新汇总口味报告', 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') { toast('这本书已经在分析中，正在接管进度…', 'info'); await reloadData(false); return; }
      state.startErrorAction = 'summarize';
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint(); toast(errorText(err), 'error');
    } finally {
      endPrepare();
      if (ctx.isActive()) paint();
    }
  };

  const analyzeOne = async (index) => {
    if (isRunning()) return;
    state.startError = ''; state.startErrorAction = ''; state.lastOutcome = null;
    const override = buildAnalysisOverride();
    const payload = override?.map ? { override: { map: override.map } } : {};
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/chapters/${index}/analyze`, payload);
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast(`已开始${state.chapterList.items.find((x) => x.index === index)?.status === 'done' ? '重新分析' : '分析'}第 ${index + 1} 章（不会自动总评）`, 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') { toast('这本书已经在分析中，正在接管进度…', 'info'); await reloadData(false); return; }
      toast(errorText(err), 'error');
    }
  };

  const cancelAnalysis = async () => {
    const taskId = state.task?.id;
    if (!taskId || state.cancelling) return;
    state.cancelling = true; paint();
    try { await api.cancelTask(taskId); toast('正在取消分析…已完成的章节检查点会保留', 'info'); }
    catch (err) { state.cancelling = false; paint(); toast(errorText(err), 'error'); }
  };

  const saveAnalysisOptions = async () => {
    if (state.optionsBusy) return;
    const enabled = Boolean(container.querySelector('[data-an-batch-enabled]')?.checked);
    const maxChapters = Number(container.querySelector('[data-an-batch-chapters]')?.value);
    const maxChars = Number(container.querySelector('[data-an-batch-chars]')?.value);
    const concurrency = Number(container.querySelector('[data-an-concurrency]')?.value);
    const slimContext = Boolean(container.querySelector('[data-an-slim-context]')?.checked);
    const lenientQuoteDegrade = Boolean(container.querySelector('[data-an-lenient-quote]')?.checked);
    if (!Number.isInteger(maxChapters) || maxChapters < 1 || maxChapters > 10) { toast('每批最多章数必须是 1~10 的整数', 'warn'); return; }
    if (!Number.isInteger(maxChars) || maxChars < 3000 || maxChars > 20000) { toast('每批最多字数必须是 3000~20000 的整数', 'warn'); return; }
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4) { toast('并发数必须是 1~4 的整数', 'warn'); return; }
    state.optionsBusy = true; paint();
    try {
      const data = await api.put('/settings', { analysis: { batch: { enabled, maxChapters, maxChars }, concurrency, slimContext, lenientQuoteDegrade } });
      state.modelSettings = data.settings;
      toast('分析选项已保存为默认（分批发送 / 精简上下文 / 引文降级 / 并发数）', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    state.optionsBusy = false; paint();
  };

  const quickToggle = async (field, label) => {
    const cur = field === 'styleFit' ? Boolean(anSettings().styleFit) : anSettings().styleMetrics !== false;
    try {
      const data = await api.put('/settings', { analysis: { [field]: !cur } });
      state.modelSettings = data.settings;
      toast(`${label}已${!cur ? '开启' : '关闭'}（保存为默认设置）`, 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    paint();
  };

  // ------------------------------------------------------------------ 弹窗：补充说明
  const openSupplementModal = () => {
    const current = state.book?.analysis?.supplement || '';
    openModal({
      className: 'modal-md', ariaLabel: '补充说明',
      html: `<div class="modal-head"><div><h2 class="modal-title">补充说明</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 告诉 AI 分析这本书时要额外注意什么。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body"><div class="field"><label class="f-label" for="noteInput">我的补充说明 <span class="opt">选填 · 最多 4000 字</span></label><textarea id="noteInput" class="input" rows="6" maxlength="4000" placeholder="例如：分析时请特别留意对白里的潜台词，不需要参考感情线。">${esc(current)}</textarea></div>
        <div class="modal-note">补充说明的优先级高于「我的口味」全局画像，也高于本书原文的通用解读；保存后，下次逐章分析/立即总评/重新分析时会优先参考它。</div></div>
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
            closeModal(); toast('补充说明已保存', 'success'); paint();
          } catch (err) { busy.v = false; btn.disabled = false; toast(errorText(err), 'error'); }
        });
        el.addEventListener('click', (ev) => { if (ev.target.closest('[data-modal-close]')) closeModal(); });
      },
    });
  };

  // ------------------------------------------------------------------ 弹窗：编辑档案（含 S2 文风打分 / S6 视角口吻）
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
      styleScores: (p.styleScores || []).map((x) => ({ ...x })),
      povStyles: (p.povStyles || []).map((x) => ({ ...x })),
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
    const scoresHtml = () => `<section class="pf-section"><div class="pf-head"><h3 class="pf-title">文风打分（S2 · 0–10 分 + 权重 + 依据）</h3><button type="button" class="btn ghost sm" data-pf-action="add" data-layer="styleScores" ${draft.styleScores.length >= 12 ? 'disabled' : ''}>${icon('plus')} 添加维度</button></div>
      ${draft.styleScores.length === 0 ? '<div class="note-empty">（暂无打分；重新总评后模型会按 10 个文风维度给出分值，也可手动添加）</div>' : draft.styleScores.map((it, i) => `<div class="pf-row pf-row-score" data-pf-row>
        <input class="input pf-label" data-pf="styleScores" data-idx="${i}" data-key="dimension" value="${esc(it.dimension || '')}" placeholder="维度（如：句法节奏）" maxlength="40" aria-label="文风维度 ${i + 1} 名称">
        <label class="pf-num"><span class="tiny muted">分数</span><input class="input pf-score" type="number" min="0" max="10" step="0.5" data-pf="styleScores" data-idx="${i}" data-key="score" value="${esc(it.score ?? 5)}" aria-label="文风维度 ${i + 1} 分数"></label>
        <label class="pf-num"><span class="tiny muted">权重</span><input class="input pf-score" type="number" min="0.2" max="3" step="0.1" data-pf="styleScores" data-idx="${i}" data-key="weight" value="${esc(it.weight ?? 1)}" aria-label="文风维度 ${i + 1} 权重"></label>
        <input class="input grow" data-pf="styleScores" data-idx="${i}" data-key="evidence" value="${esc(it.evidence || '')}" placeholder="打分依据（选填，≤160 字）" maxlength="${MAX_CHARS.scoreEvidence}" aria-label="文风维度 ${i + 1} 依据">
        <span class="tiny muted pf-quote-n">引文 ${(it.quotes || []).length} 条（保持不变）</span>
        <button type="button" class="icon-btn sm pf-del" data-pf-action="remove" data-layer="styleScores" data-idx="${i}" title="删除这个维度" aria-label="删除文风维度 ${i + 1}">${icon('trash')}</button>
      </div>`).join('')}</section>`;
    const povHtml = () => `<section class="pf-section"><div class="pf-head"><h3 class="pf-title">视角 / 角色口吻（S6）</h3><button type="button" class="btn ghost sm" data-pf-action="add" data-layer="povStyles" ${draft.povStyles.length >= 8 ? 'disabled' : ''}>${icon('plus')} 添加一项</button></div>
      ${draft.povStyles.length === 0 ? '<div class="note-empty">（暂无视角/角色口吻档案；重新总评后模型会识别多视角或角色口吻差异，也可手动添加）</div>' : draft.povStyles.map((it, i) => `<div class="pf-row pf-row-pov" data-pf-row>
        <input class="input pf-label" data-pf="povStyles" data-idx="${i}" data-key="name" value="${esc(it.name || '')}" placeholder="视角 / 角色名（如：林晚）" maxlength="40" aria-label="口吻 ${i + 1} 名称">
        <select class="input pf-strength" data-pf="povStyles" data-idx="${i}" data-key="type" aria-label="口吻 ${i + 1} 类型"><option value="character" ${it.type !== 'pov' ? 'selected' : ''}>角色口吻</option><option value="pov" ${it.type === 'pov' ? 'selected' : ''}>叙述视角</option></select>
        <textarea class="input pf-concl" rows="2" data-pf="povStyles" data-idx="${i}" data-key="description" placeholder="口吻特征说明（必填，≤400 字）" maxlength="${MAX_CHARS.povDesc}" aria-label="口吻 ${i + 1} 描述">${esc(it.description || '')}</textarea>
        <span class="tiny muted pf-quote-n">例句 ${(it.examples || []).length} 条（保持不变）</span>
        <button type="button" class="icon-btn sm pf-del" data-pf-action="remove" data-layer="povStyles" data-idx="${i}" title="删除这项" aria-label="删除口吻 ${i + 1}">${icon('trash')}</button>
      </div>`).join('')}</section>`;
    const editorHtml = () => `
      <div class="modal-head"><div><h2 class="modal-title">编辑口味档案</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 手动修改会立即保存并重建可读报告；引文证据（原文例句）与口吻例句保持不变，除非重新生成。</p></div><button type="button" class="icon-btn" data-pf-action="cancel" aria-label="关闭" ${saving ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="modal-body">
        <div class="import-error u-hidden" id="pfError" role="alert"></div>
        <div class="field"><label class="f-label" for="pfOverall">总体画像 <span class="opt">必填 · 最多 ${MAX_CHARS.overall} 字 · <span id="pfOverallCount">${draft.overall.length}</span>/${MAX_CHARS.overall}</span></label><textarea id="pfOverall" class="input" rows="3" data-pf="overall" maxlength="${MAX_CHARS.overall}">${esc(draft.overall)}</textarea></div>
        ${layerHtml('style')}${layerHtml('structure')}${layerHtml('content')}${layerHtml('avoids')}${layerHtml('plot_type_profiles')}${scoresHtml()}${povHtml()}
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
      for (let i = 0; i < draft.styleScores.length; i++) {
        const sc = draft.styleScores[i];
        if (!String(sc.dimension || '').trim()) return { field: `styleScores.${i}.dimension`, msg: `文风打分第 ${i + 1} 项的维度名不能为空。` };
        const sv = Number(sc.score); if (!Number.isFinite(sv) || sv < 0 || sv > 10) return { field: `styleScores.${i}.score`, msg: `文风打分「${sc.dimension}」的分数必须在 0~10 之间。` };
        const wv = sc.weight === '' || sc.weight === undefined || sc.weight === null ? 1 : Number(sc.weight); if (!Number.isFinite(wv) || wv < 0.2 || wv > 3) return { field: `styleScores.${i}.weight`, msg: `文风打分「${sc.dimension}」的权重必须在 0.2~3 之间。` };
      }
      for (let i = 0; i < draft.povStyles.length; i++) {
        const v = draft.povStyles[i];
        if (!String(v.name || '').trim()) return { field: `povStyles.${i}.name`, msg: `视角 / 角色口吻第 ${i + 1} 项的名称不能为空。` };
        if (!String(v.description || '').trim()) return { field: `povStyles.${i}.description`, msg: `视角 / 角色口吻「${v.name}」的特征说明不能为空。` };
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
        styleScores: draft.styleScores.map((x) => ({ dimension: x.dimension.trim(), score: Number(x.score), weight: x.weight === '' || x.weight === undefined || x.weight === null ? 1 : Number(x.weight), evidence: String(x.evidence || '').trim(), quotes: x.quotes || [] })),
        povStyles: draft.povStyles.map((x) => ({ name: x.name.trim(), type: x.type === 'pov' ? 'pov' : 'character', description: x.description.trim(), examples: x.examples || [] })),
        userSupplement: draft.userSupplement,
      };
      try {
        const data = await api.put(`/books/${encodeURIComponent(id)}/profile`, payload);
        state.profile = data.profile; saving = false; closeModal();
        await reloadData(false);
        toast('口味档案已保存（已手动修改）', 'success');
      } catch (err) { saving = false; modalEl.innerHTML = editorHtml(); showErr(errorText(err)); }
    };

    openModal({
      className: 'modal-wide modal-profile-edit', ariaLabel: '编辑口味档案',
      html: '<div class="modal-loading"><span class="spinner"></span> 打开编辑器…</div>',
      onMount(el) {
        modalEl = el; el.innerHTML = editorHtml();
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
            if (meta && draft[layer].length >= meta.max) { toast(`最多 ${meta.max} 条`, 'warn'); return; }
            if (layer === 'styleScores') draft.styleScores.push({ dimension: '', score: 5, weight: 1, evidence: '', quotes: [] });
            else if (layer === 'povStyles') draft.povStyles.push({ name: '', type: 'character', description: '', examples: [] });
            else if (layer === 'avoids') draft.avoids.push({ type: '', conclusion: '', strength: '弱', quotes: [] });
            else if (layer === 'plot_type_profiles') draft.plot_type_profiles.push({ type: '', how_it_is_written: '', quotes: [] });
            else if (layer === 'style') draft.style.push({ dimension: '', conclusion: '', frequency: 1, quotes: [] });
            else draft[layer].push({ aspect: '', conclusion: '', frequency: 1, quotes: [] });
            el.innerHTML = editorHtml();
            const inputs = el.querySelectorAll(`[data-pf="${layer}"][data-idx="${draft[layer].length - 1}"]`);
            inputs[0]?.focus();
            return;
          }
          if (action === 'remove') {
            const layer = btn.dataset.layer; const idx = Number(btn.dataset.idx);
            draft[layer].splice(idx, 1);
            el.innerHTML = editorHtml();
            return;
          }
          if (action === 'restore-original') {
            const ok = await confirmDialog({ title: '恢复为分析结果？', text: '将放弃所有手动修改并恢复为最近一次模型分析生成的档案（包含总体画像、各层要点、文风打分与视角口吻）。', confirmText: '恢复', danger: true });
            if (!ok) return;
            closeModal();
            toast('当前没有保留「原始分析快照」：重新总评/重新分析会生成全新档案；若只想撤销个别文字，请直接在编辑器里改回。', 'info', { timeoutMs: 5200 });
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
      state.previews[index] = { loading: true }; paint();
      try {
        const data = await api.get(`/books/${encodeURIComponent(id)}/chapters/${index}`);
        const ch = data?.chapter || {};
        const full = String(ch.content || '');
        state.previews[index] = { loading: false, content: full, charCount: ch.charCount || full.replace(/\s+/g, '').length };
      } catch (err) { state.previews[index] = { loading: false, error: errorText(err) }; }
    }
    if (ctx.isActive()) paint();
  };

  const toggleDetail = async (index) => {
    if (state.expanded.has(index)) { state.expanded.delete(index); paint(); return; }
    state.expanded.add(index);
    paint();
    await loadDetail(index);
  };

  // ------------------------------------------------------------------ v0.4.0：报告原地编辑/删除、反馈、评分/说明、版本历史、章节编辑/忽略
  const PROFILE_LAYERS = {
    style: { labelKey: 'dimension', title: '文风', unit: '条' },
    structure: { labelKey: 'aspect', title: '结构', unit: '条' },
    content: { labelKey: 'aspect', title: '内容', unit: '条' },
    avoids: { labelKey: 'type', title: '雷点', unit: '条' },
    plot_type_profiles: { labelKey: 'type', title: '偏好情节类型', unit: '条' },
    styleScores: { labelKey: 'dimension', title: '文风维度', unit: '项' },
    povStyles: { labelKey: 'name', title: '视角/角色口吻', unit: '项' },
  };

  const saveProfilePatch = async (patch, successMsg = '口味档案已保存（已手动修改）') => {
    if (state.profileSaving) return null;
    state.profileSaving = true;
    try {
      const data = await api.put(`/books/${encodeURIComponent(id)}/profile`, patch);
      if (data?.profile) state.profile = data.profile;
      await reloadData(false);
      toast(successMsg, 'success');
      return data;
    } catch (err) {
      toast(errorText(err), 'error');
      return null;
    } finally {
      state.profileSaving = false;
      if (ctx.isActive()) paint();
    }
  };

  const openProfileItemEditor = (layer, index) => {
    const p = state.profile;
    if (!p) { toast('还没有口味档案', 'warn'); return; }
    if (layer === 'overall') {
      openModal({
        className: 'modal-md', ariaLabel: '编辑总体画像',
        html: `<div class="modal-head"><div><h2 class="modal-title">编辑总体画像</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 原地修改会立即保存并标记「已手动修改」；覆盖前自动备份到历史版本。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
          <div class="modal-body"><div class="field"><label class="f-label" for="pfItemOverall">总体画像 <span class="opt">必填 · 最多 ${MAX_CHARS.overall} 字</span></label><textarea id="pfItemOverall" class="input" rows="4" maxlength="${MAX_CHARS.overall}">${esc(p.overall || '')}</textarea></div></div>
          <div class="modal-foot"><button type="button" class="btn ghost" data-modal-close>取消</button><button type="button" class="btn primary" data-item-save>${icon('check')} 保存</button></div>`,
        onMount(el) {
          const btn = el.querySelector('[data-item-save]');
          btn.addEventListener('click', async () => {
            if (btn.disabled) return;
            const value = String(el.querySelector('#pfItemOverall')?.value || '').trim();
            if (!value) { toast('总体画像不能为空', 'warn'); return; }
            if (value.length > MAX_CHARS.overall) { toast(`总体画像不能超过 ${MAX_CHARS.overall} 字`, 'warn'); return; }
            btn.disabled = true;
            const data = await saveProfilePatch({ overall: value });
            if (data) closeModal(); else btn.disabled = false;
          });
          el.addEventListener('click', (ev) => { if (ev.target.closest('[data-modal-close]')) closeModal(); });
        },
      });
      return;
    }
    const spec = PROFILE_LAYERS[layer];
    const items = Array.isArray(p[layer]) ? p[layer] : [];
    const item = items[index];
    if (!spec || !item) { toast('没有找到要编辑的条目', 'warn'); return; }
    const field = (fid, label, value, attrs = '') => `<div class="field"><label class="f-label" for="${fid}">${label}</label><input id="${fid}" class="input" value="${esc(value)}" ${attrs}></div>`;
    const area = (fid, label, value, attrs = '') => `<div class="field"><label class="f-label" for="${fid}">${label}</label><textarea id="${fid}" class="input" rows="3" ${attrs}>${esc(value)}</textarea></div>`;
    const quotesHint = '每行一条：引文文本 | 出处；可清空';
    let fields = '';
    let saveFn = null;
    if (layer === 'style' || layer === 'structure' || layer === 'content') {
      const lk = spec.labelKey;
      fields = field('pfItemLabel', `${spec.title}标签`, item[lk] || '', `maxlength="${MAX_CHARS.label}"`)
        + area('pfItemMain', `${spec.title}要点`, item.conclusion || '', `maxlength="${MAX_CHARS.conclusion}"`)
        + area('pfItemQuotes', `原文证据（${quotesHint}）`, quotesToLines(item.quotes), 'rows="4" placeholder="雾从港口漫上来的时候…… | 第 1 章"');
      saveFn = (el) => {
        const label = String(el.querySelector('#pfItemLabel').value || '').trim();
        const conclusion = String(el.querySelector('#pfItemMain').value || '').trim();
        if (!label || !conclusion) return { err: `${spec.title}标签与要点不能为空` };
        const quotes = parseQuoteLines(el.querySelector('#pfItemQuotes').value, item.quotes?.[0]?.source || '');
        const next = items.map((x, i) => (i === index ? { ...x, [lk]: label, conclusion, quotes } : x));
        return { patch: { [layer]: next } };
      };
    } else if (layer === 'avoids') {
      fields = field('pfItemLabel', '雷点类型（标签）', item.type || '', `maxlength="${MAX_CHARS.label}"`)
        + `<div class="field"><label class="f-label" for="pfItemStrength">强度</label><select id="pfItemStrength" class="input"><option value="强" ${item.strength === '强' ? 'selected' : ''}>强</option><option value="弱" ${item.strength !== '强' ? 'selected' : ''}>弱</option></select></div>`
        + area('pfItemMain', '雷点说明', item.conclusion || '', `maxlength="${MAX_CHARS.conclusion}"`)
        + field('pfItemEvidence', '依据（选填）', item.evidence || '', 'maxlength="300"')
        + area('pfItemQuotes', `原文证据（${quotesHint}）`, quotesToLines(item.quotes), 'rows="4"');
      saveFn = (el) => {
        const type = String(el.querySelector('#pfItemLabel').value || '').trim();
        const conclusion = String(el.querySelector('#pfItemMain').value || '').trim();
        if (!type || !conclusion) return { err: '雷点类型与说明不能为空' };
        const strength = el.querySelector('#pfItemStrength').value === '强' ? '强' : '弱';
        const evidence = String(el.querySelector('#pfItemEvidence').value || '').trim();
        const quotes = parseQuoteLines(el.querySelector('#pfItemQuotes').value, item.quotes?.[0]?.source || '');
        const next = items.map((x, i) => (i === index ? { ...x, type, conclusion, strength, ...(evidence ? { evidence } : {}), quotes } : x));
        if (!evidence) delete next[index].evidence;
        return { patch: { avoids: next } };
      };
    } else if (layer === 'plot_type_profiles') {
      fields = field('pfItemLabel', '情节类型名称', item.type || '', `maxlength="${MAX_CHARS.label}"`)
        + area('pfItemMain', '这类情节在本书里怎么写', item.how_it_is_written || '', `maxlength="${MAX_CHARS.how}"`)
        + area('pfItemQuotes', `原文证据（${quotesHint}）`, quotesToLines(item.quotes), 'rows="4"');
      saveFn = (el) => {
        const type = String(el.querySelector('#pfItemLabel').value || '').trim();
        const how = String(el.querySelector('#pfItemMain').value || '').trim();
        if (!type || !how) return { err: '情节类型名称与描写特征不能为空' };
        const quotes = parseQuoteLines(el.querySelector('#pfItemQuotes').value, item.quotes?.[0]?.source || '');
        const next = items.map((x, i) => (i === index ? { ...x, type, how_it_is_written: how, quotes } : x));
        return { patch: { plot_type_profiles: next } };
      };
    } else if (layer === 'styleScores') {
      fields = field('pfItemLabel', '维度名', item.dimension || '', 'maxlength="60"')
        + `<div class="field-row"><div class="field"><label class="f-label" for="pfItemScore">分数（0–10）</label><input id="pfItemScore" class="input" type="number" min="0" max="10" step="0.5" value="${esc(item.score ?? 5)}"></div><div class="field"><label class="f-label" for="pfItemWeight">权重（0.2–3）</label><input id="pfItemWeight" class="input" type="number" min="0.2" max="3" step="0.1" value="${esc(item.weight ?? 1)}"></div></div>`
        + field('pfItemEvidence', '打分依据（选填）', item.evidence || '', 'maxlength="160"')
        + area('pfItemQuotes', `原文证据（${quotesHint}）`, quotesToLines(item.quotes), 'rows="4"');
      saveFn = (el) => {
        const dimension = String(el.querySelector('#pfItemLabel').value || '').trim();
        const score = Number(el.querySelector('#pfItemScore').value);
        const weight = Number(el.querySelector('#pfItemWeight').value);
        if (!dimension) return { err: '维度名不能为空' };
        if (!Number.isFinite(score) || score < 0 || score > 10) return { err: '分数必须在 0–10 之间' };
        if (!Number.isFinite(weight) || weight < 0.2 || weight > 3) return { err: '权重必须在 0.2–3 之间' };
        if (items.some((x, i) => i !== index && x.dimension === dimension)) return { err: `维度重复：${dimension}` };
        const evidence = String(el.querySelector('#pfItemEvidence').value || '').trim();
        const quotes = parseQuoteLines(el.querySelector('#pfItemQuotes').value, item.quotes?.[0]?.source || '');
        const next = items.map((x, i) => (i === index ? { ...x, dimension, score, weight, evidence, quotes } : x));
        return { patch: { styleScores: next } };
      };
    } else if (layer === 'povStyles') {
      fields = field('pfItemLabel', '名称（视角 / 角色名）', item.name || '', 'maxlength="40"')
        + `<div class="field"><label class="f-label" for="pfItemType">类型</label><select id="pfItemType" class="input"><option value="character" ${item.type !== 'pov' ? 'selected' : ''}>角色口吻</option><option value="pov" ${item.type === 'pov' ? 'selected' : ''}>叙述视角</option></select></div>`
        + area('pfItemMain', '口吻特征说明', item.description || '', `maxlength="${MAX_CHARS.povDesc}"`)
        + area('pfItemQuotes', `例句（${quotesHint}）`, quotesToLines(item.examples), 'rows="4"');
      saveFn = (el) => {
        const name = String(el.querySelector('#pfItemLabel').value || '').trim();
        const description = String(el.querySelector('#pfItemMain').value || '').trim();
        if (!name || !description) return { err: '名称与口吻特征说明不能为空' };
        const type = el.querySelector('#pfItemType').value === 'pov' ? 'pov' : 'character';
        if (items.some((x, i) => i !== index && x.name === name && (x.type === 'pov' ? 'pov' : 'character') === type)) return { err: `名称重复：${name}` };
        const examples = parseQuoteLines(el.querySelector('#pfItemQuotes').value, item.examples?.[0]?.source || '');
        const next = items.map((x, i) => (i === index ? { ...x, name, type, description, examples } : x));
        return { patch: { povStyles: next } };
      };
    }
    if (!saveFn) return;
    openModal({
      className: 'modal-md', ariaLabel: `编辑${spec.title}`,
      html: `<div class="modal-head"><div><h2 class="modal-title">编辑${spec.title}</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 修改会立即保存并标记「已手动修改」；覆盖前自动备份到历史版本。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body"><div class="import-error u-hidden" data-item-error role="alert"></div>${fields}<div class="modal-note">引文为手动文本，不校验是否为原文；删掉某行即可删除该条引文。未改动的字段不会被单独提交。</div></div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-modal-close>取消</button><button type="button" class="btn primary" data-item-save>${icon('check')} 保存修改</button></div>`,
      onMount(el) {
        const btn = el.querySelector('[data-item-save]');
        const showErr = (msg) => {
          const e = el.querySelector('[data-item-error]');
          if (e) { e.classList.remove('u-hidden'); e.innerHTML = `${icon('info')}<div>${esc(msg)}</div>`; }
          toast(msg, 'warn');
        };
        btn.addEventListener('click', async () => {
          if (btn.disabled) return;
          const r = saveFn(el);
          if (r.err) { showErr(r.err); return; }
          btn.disabled = true;
          const data = await saveProfilePatch(r.patch);
          if (data) closeModal(); else btn.disabled = false;
        });
        el.addEventListener('click', (ev) => { if (ev.target.closest('[data-modal-close]')) closeModal(); });
      },
    });
  };

  const deleteProfileItem = async (layer, index) => {
    const p = state.profile;
    const spec = PROFILE_LAYERS[layer];
    const items = Array.isArray(p?.[layer]) ? p[layer] : [];
    const item = items[index];
    if (!spec || !item) { toast('没有找到要删除的条目', 'warn'); return; }
    const name = item[spec.labelKey] || item.type || `第 ${index + 1} 项`;
    const ok = await confirmDialog({ title: `删除这条${spec.title}？`, text: `将从口味报告中删除「${name}」。删除会立即保存；旧版本已自动备份到「历史版本」，可回滚。`, confirmText: '删除', danger: true });
    if (!ok) return;
    const next = items.filter((_, i) => i !== index);
    await saveProfilePatch({ [layer]: next }, `已删除${spec.title}「${name}」`);
  };

  const deleteAvoidByType = async (type) => {
    const items = Array.isArray(state.profile?.avoids) ? state.profile.avoids : [];
    if (!items.some((x) => x.type === type)) return;
    const ok = await confirmDialog({ title: `删除雷点「${type}」？`, text: '会从口味报告的雷点里删除这个标签对应的条目；删除会立即保存（旧版本可在「历史版本」回滚）。', confirmText: '删除', danger: true });
    if (!ok) return;
    await saveProfilePatch({ avoids: items.filter((x) => x.type !== type) }, `已删除雷点「${type}」`);
  };

  const setFeedback = async (target, label, verdict) => {
    const cur = Array.isArray(state.profile?.feedback) ? state.profile.feedback : [];
    const idx = cur.findIndex((f) => f && f.target === target && f.label === label);
    const next = cur.filter((f) => !(f && f.target === target && f.label === label));
    const toggledOff = idx >= 0 && cur[idx].verdict === verdict;
    if (!toggledOff) next.push({ target, label, verdict, at: new Date().toISOString() });
    const msg = toggledOff ? '已取消该反馈' : (verdict === 'up' ? '已记录：这条结论准确' : '已记录：这条结论不准确（下次分析/总评会作为校准提示）');
    await saveProfilePatch({ feedback: next }, msg);
  };

  const rateBook = async (star) => {
    if (state.ratingBusy) return;
    const next = Number.isInteger(star) && star >= 1 && star <= 5 ? star : null;
    state.ratingBusy = true;
    try {
      const data = await api.patch(`/books/${encodeURIComponent(id)}`, { userRating: next });
      if (data?.book) state.book = data.book;
      toast(next ? `已为这本书评分 ${next}/5 星` : '已清除评分', 'success');
      await reloadData(false);
    } catch (err) { toast(errorText(err), 'error'); }
    finally { state.ratingBusy = false; }
  };

  const openUserNoteModal = () => {
    const current = String(state.book?.userNote || '');
    openModal({
      className: 'modal-md', ariaLabel: '我的说明',
      html: `<div class="modal-head"><div><h2 class="modal-title">我的评分与说明</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 为什么喜欢 / 不喜欢这本书（最多 1000 字）。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body">
          <div class="field"><div class="f-label">我的评分</div><div class="rating-stars" role="group" aria-label="我的评分">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${(state.book?.userRating || 0) >= n ? 'on' : ''}" data-note-star="${n}" aria-label="${n} 星" aria-pressed="${state.book?.userRating === n}">${(state.book?.userRating || 0) >= n ? '★' : '☆'}</button>`).join('')}<button type="button" class="link-btn tiny" data-note-star="0">清除</button></div></div>
          <div class="field"><label class="f-label" for="userNoteInput">我的说明 <span class="opt">选填 · 最多 1000 字</span></label><textarea id="userNoteInput" class="input" rows="5" maxlength="1000" placeholder="例如：喜欢它的克制留白，但不太喜欢结局的仓促。">${esc(current)}</textarea></div>
          <div class="modal-note">保存后会写入这本书的「补充说明」（系统生成块，之后改评分/说明时只同步这一段，不覆盖你手写的其他补充文字），并让「我的口味」全局归纳按评分加权：4–5 星代表你喜欢的口味；1–2 星主要作为雷点/反例来源；未评分中性。</div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-modal-close>取消</button><button type="button" class="btn primary" data-note-save>${icon('check')} 保存</button></div>`,
      onMount(el) {
        let rating = Number.isInteger(state.book?.userRating) ? state.book.userRating : null;
        const paintStars = () => el.querySelectorAll('[data-note-star]').forEach((b) => {
          const n = Number(b.dataset.noteStar);
          if (n >= 1 && n <= 5) {
            const on = rating && rating >= n;
            b.textContent = on ? '★' : '☆';
            b.classList.toggle('on', Boolean(on));
            b.setAttribute('aria-pressed', String(rating === n));
          }
        });
        el.addEventListener('click', async (ev) => {
          const starBtn = ev.target.closest('[data-note-star]');
          if (starBtn) { const n = Number(starBtn.dataset.noteStar); rating = n >= 1 && n <= 5 ? n : null; paintStars(); return; }
          if (ev.target.closest('[data-modal-close]')) { closeModal(); return; }
          const saveBtn = ev.target.closest('[data-note-save]');
          if (!saveBtn || saveBtn.disabled) return;
          const note = String(el.querySelector('#userNoteInput')?.value || '');
          if (note.length > 1000) { toast('我的说明不能超过 1000 字', 'warn'); return; }
          saveBtn.disabled = true;
          try {
            const data = await api.patch(`/books/${encodeURIComponent(id)}`, { userRating: rating, userNote: note });
            if (data?.book) state.book = data.book;
            closeModal(); toast('我的评分与说明已保存', 'success'); await reloadData(false);
          } catch (err) { saveBtn.disabled = false; toast(errorText(err), 'error'); }
        });
      },
    });
  };

  const openVersionsModal = () => {
    let modalEl = null;
    let items = []; let loading = true; let error = ''; let preview = null; let previewLoading = false; let busy = ''; let confirmVid = '';
    const countRows = (prof) => {
      const c = (k) => (Array.isArray(prof?.[k]) ? prof[k].length : 0);
      const cur = state.profile || {};
      return [
        ['总体画像', prof?.overall ? 1 : 0, cur.overall ? 1 : 0, true],
        ['文风', c('style'), Array.isArray(cur.style) ? cur.style.length : 0],
        ['结构', c('structure'), Array.isArray(cur.structure) ? cur.structure.length : 0],
        ['内容', c('content'), Array.isArray(cur.content) ? cur.content.length : 0],
        ['雷点', c('avoids'), Array.isArray(cur.avoids) ? cur.avoids.length : 0],
        ['偏好情节类型', c('plot_type_profiles'), Array.isArray(cur.plot_type_profiles) ? cur.plot_type_profiles.length : 0],
        ['文风打分', c('styleScores'), Array.isArray(cur.styleScores) ? cur.styleScores.length : 0],
        ['视角/角色口吻', c('povStyles'), Array.isArray(cur.povStyles) ? cur.povStyles.length : 0],
      ];
    };
    const render = () => {
      if (!modalEl) return;
      let body = '';
      if (loading) body = `<div class="loading-block"><span class="spinner"></span> 正在读取历史版本…</div>`;
      else if (error) body = `<div class="import-error" role="alert">${icon('info')}<div><b>读取失败</b><div>${esc(error)}</div></div></div>`;
      else if (items.length === 0) body = `<div class="note-empty">还没有历史版本。手动编辑保存前、重新分析/总评覆盖前会自动备份旧档案（保留最近 10 版）。</div>`;
      else {
        const list = items.map((v) => `<div class="ver-row ${preview?.id === v.id ? 'active' : ''}" data-ver-id="${esc(v.id)}">
          <div class="grow"><div class="row wrap gap-6"><b>${esc(fmtDateTime(v.createdAt))}</b><span class="tag accent">${esc(v.reason || '自动备份')}</span>${v.manualEdited ? '<span class="tag">手动修改过</span>' : ''}${v.basedOn != null ? `<span class="tag">基于 ${esc(v.basedOn)} 章</span>` : ''}</div>
          <div class="tiny muted ver-overall">${esc(clip(v.summary?.overall || v.overall || '', 100))}</div></div>
          <button type="button" class="btn ghost sm" data-ver-action="preview" data-vid="${esc(v.id)}">${icon('eye')} 预览</button>
          <button type="button" class="btn secondary sm" data-ver-action="restore" data-vid="${esc(v.id)}" ${busy ? 'disabled' : ''}>${icon('refresh')} 恢复</button>
        </div>`).join('');
        let previewHtml = '';
        if (previewLoading) previewHtml = `<div class="loading-inline"><span class="spinner sm"></span> 正在读取版本…</div>`;
        else if (preview) {
          const v = preview; const pv = v.profile || {};
          const rows = countRows(pv).map(([name, a, b, isText]) => `<tr><td>${name}</td><td>${isText ? (a ? `有（${esc(clip(pv.overall || '', 40))}）` : '无') : `${a} 项`}</td><td>${isText ? (b ? '有' : '无') : `${b} 项`}</td><td>${isText ? '' : (a === b ? '相同' : (a > b ? '当前更多' : '当前更少'))}</td></tr>`).join('');
          previewHtml = `<div class="ver-preview" data-ver-preview>
            <div class="section-head"><h3 class="section-title">版本预览 · ${esc(fmtDateTime(v.createdAt))}</h3><span class="section-sub">${esc(v.reason || '')}${v.manualEdited ? ' · 手动修改过' : ''} · 基于 ${esc(v.basedOn ?? '—')} 章</span></div>
            <div class="ver-overall-box"><span class="tiny muted">总体画像</span><div>“${esc(pv.overall || '')}”</div>${pv.manualEditedAt ? `<div class="tiny muted">手动修改于 ${esc(fmtDateTime(pv.manualEditedAt))}</div>` : ''}</div>
            <table class="ver-table"><thead><tr><th>层</th><th>该版本</th><th>当前版本</th><th>差异</th></tr></thead><tbody>${rows}</tbody></table>
            <div class="modal-note">恢复会把当前档案也自动备份一份（原因「恢复前自动备份」），然后写回这个版本并重建报告。</div>
            <button type="button" class="btn primary sm" data-ver-action="restore" data-vid="${esc(v.id)}" ${busy ? 'disabled' : ''}>${icon('refresh')} 恢复这个版本</button>
          </div>`;
        }
        const confirmHtml = confirmVid ? `<div class="callout warn ver-confirm" data-ver-confirm><span>${icon('info')}</span><div class="grow"><b>确认恢复这个版本？</b><div class="sub">将写回该版本并重建报告；恢复前会自动备份当前版本，可再次回滚。</div></div><button type="button" class="btn ghost sm" data-ver-action="cancel-restore" ${busy ? 'disabled' : ''}>取消</button><button type="button" class="btn primary sm" data-ver-action="confirm-restore" data-vid="${esc(confirmVid)}" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner sm"></span> 恢复中…' : '确认恢复'}</button></div>` : '';
        body = `${confirmHtml}<div class="ver-list">${list}</div>${previewHtml}`;
      }
      modalEl.innerHTML = `<div class="modal-head"><div><h2 class="modal-title">${icon('clock')} 历史版本</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· 覆盖档案前自动快照（手动修改前 / 总评前 / 重新分析前 / 恢复前），保留最近 10 版。</p></div><button type="button" class="icon-btn" data-ver-action="close" aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body">${body}</div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-ver-action="close">关闭</button></div>`;
    };
    const load = async () => {
      loading = true; error = ''; render();
      try { const data = await api.get(`/books/${encodeURIComponent(id)}/profile/versions`); items = Array.isArray(data.items) ? data.items : []; }
      catch (err) { error = errorText(err); }
      loading = false; render();
    };
    const restore = async (vid) => {
      busy = vid; render();
      try {
        const data = await api.post(`/books/${encodeURIComponent(id)}/profile/versions/${encodeURIComponent(vid)}/restore`, {});
        if (data?.profile) state.profile = data.profile;
        toast('已恢复历史版本（恢复前已自动备份当前版本）', 'success');
        preview = null; busy = ''; confirmVid = '';
        await reloadData(false);
        await load();
      } catch (err) { busy = ''; confirmVid = ''; toast(errorText(err), 'error'); render(); }
    };
    openModal({
      className: 'modal-wide modal-versions', ariaLabel: '历史版本',
      html: '<div class="modal-loading"><span class="spinner"></span> 正在读取历史版本…</div>',
      onMount(el) {
        modalEl = el;
        el.addEventListener('click', async (ev) => {
          const btn = ev.target.closest('[data-ver-action]');
          if (!btn || btn.disabled) return;
          const act = btn.dataset.verAction;
          if (act === 'close') { closeModal(); return; }
          if (act === 'cancel-restore') { confirmVid = ''; render(); return; }
          if (act === 'confirm-restore') { if (confirmVid) await restore(btn.dataset.vid || confirmVid); return; }
          if (act === 'restore') { confirmVid = btn.dataset.vid || ''; preview = null; render(); return; }
          if (act === 'preview') {
            previewLoading = true; preview = null; render();
            try { const data = await api.get(`/books/${encodeURIComponent(id)}/profile/versions/${encodeURIComponent(btn.dataset.vid)}`); preview = data.version; }
            catch (err) { toast(errorText(err), 'error'); }
            previewLoading = false; render();
          }
        });
        load();
      },
      onClose() { modalEl = null; },
    });
  };

  const openChapterAnalysisEditor = async (index) => {
    const key = detailKey(index);
    await loadDetail(index);
    const rec = state.details[key]?.data?.record;
    if (!rec || rec.status !== 'done' || !rec.result) { toast('这一章还没有已完成的章节分析记录，无法编辑；请先分析这一章。', 'warn'); return; }
    const r = rec.result || {};
    const lines = (arr) => (Array.isArray(arr) ? arr.filter((x) => typeof x === 'string').join('\n') : '');
    const obsLines = (arr) => (Array.isArray(arr) ? arr.map((x) => `${x.aspect || ''} | ${x.observation || ''}`).join('\n') : '');
    const ceQuoteLines = (arr) => (Array.isArray(arr) ? arr.map((q) => `${q.tag || ''} | ${q.text || ''}`).join('\n') : '');
    const sceneTypes = ['开篇', '对话', '心理', '打斗', '环境', '氛围', '转折', '冲突', '章末钩子', '爽点', '其他'];
    openModal({
      className: 'modal-wide modal-chapter-edit', ariaLabel: '编辑本章分析',
      html: `<div class="modal-head"><div><h2 class="modal-title">编辑本章分析 · 第 ${index + 1} 章</h2><p class="modal-sub">《${esc(state.book?.title || '')}》· ${esc(rec.title || '')} · 可手动增删改所有字段；清空数组/删单条均可。</p></div><button type="button" class="icon-btn" data-ce-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body">
          <div class="import-error u-hidden" data-ce-error role="alert"></div>
          <div class="field"><label class="f-label" for="ceSummary">本章摘要（summary）</label><input id="ceSummary" class="input" maxlength="200" value="${esc(r.summary || '')}"></div>
          <div class="field"><label class="f-label" for="ceScene">场景类型（sceneType）</label><select id="ceScene" class="input">${sceneTypes.map((s) => `<option value="${s}" ${s === (r.sceneType || '其他') ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
          <div class="ce-grid">
            <div class="field"><label class="f-label" for="cePlotPoints">情节要点 / 事件（每行一条）</label><textarea id="cePlotPoints" class="input" rows="4">${esc(lines(r.plotPoints))}</textarea></div>
            <div class="field"><label class="f-label" for="ceCharacters">出场人物（每行一个）</label><textarea id="ceCharacters" class="input" rows="4">${esc(lines(r.characters))}</textarea></div>
            <div class="field"><label class="f-label" for="cePlotTypes">情节类型（每行一个）</label><textarea id="cePlotTypes" class="input" rows="3">${esc(lines(r.plotTypes))}</textarea></div>
            <div class="field"><label class="f-label" for="ceCautions">注意 / 雷点（每行一条）</label><textarea id="ceCautions" class="input" rows="3">${esc(lines(r.cautions))}</textarea></div>
            <div class="field"><label class="f-label" for="ceStyle">文笔观察（每行：方面 | 观察）</label><textarea id="ceStyle" class="input" rows="4">${esc(obsLines(r.style))}</textarea></div>
            <div class="field"><label class="f-label" for="ceStructure">结构 / 节奏观察（每行：方面 | 观察）</label><textarea id="ceStructure" class="input" rows="4">${esc(obsLines(r.structure))}</textarea></div>
          </div>
          <div class="field"><label class="f-label" for="ceQuotes">原文例句（每行：标签 | 引文文本；可清空）</label><textarea id="ceQuotes" class="input" rows="4">${esc(ceQuoteLines(r.quotes))}</textarea><div class="modal-note">引文为手动文本，保存时不校验是否与原文逐字一致（自动分析仍会校验）；标签可省略（默认「情节」）。</div></div>
          <div class="field"><label class="f-label" for="ceAnchor">风格锚点句（anchor，可留空）</label><input id="ceAnchor" class="input" maxlength="400" value="${esc(r.anchor?.text || '')}"></div>
          <div class="modal-note">保存后保留原分析时间 analyzedAt，记录标记 manualEdited=true / manualEditedAt；不会修改 index/status/model。若已有总评，档案会标为「总评过期」，重新总评后才会写入报告。</div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-ce-close>取消</button><button type="button" class="btn primary" data-ce-save>${icon('check')} 保存本章分析</button></div>`,
      onMount(el) {
        const get = (sel) => String(el.querySelector(sel)?.value || '');
        const split = (t) => String(t || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
        const parsePairs = (t) => split(t).map((line) => { const i = line.search(/[|｜]/); if (i < 0) return { aspect: '观察', observation: line }; return { aspect: line.slice(0, i).trim() || '观察', observation: line.slice(i + 1).trim() }; }).filter((x) => x.observation);
        const parseQ = (t) => split(t).map((line) => { const i = line.search(/[|｜]/); if (i < 0) return { tag: '情节', text: line }; return { tag: line.slice(0, i).trim() || '情节', text: line.slice(i + 1).trim() }; }).filter((x) => x.text);
        const showErr = (msg) => {
          const e = el.querySelector('[data-ce-error]');
          if (e) { e.classList.remove('u-hidden'); e.innerHTML = `${icon('info')}<div>${esc(msg)}</div>`; }
          toast(msg, 'warn');
        };
        el.addEventListener('click', async (ev) => {
          if (ev.target.closest('[data-ce-close]')) { closeModal(); return; }
          const btn = ev.target.closest('[data-ce-save]');
          if (!btn || btn.disabled) return;
          btn.disabled = true;
          const payload = {
            summary: get('#ceSummary'), sceneType: get('#ceScene'),
            plotPoints: split(get('#cePlotPoints')), characters: split(get('#ceCharacters')), plotTypes: split(get('#cePlotTypes')), cautions: split(get('#ceCautions')),
            style: parsePairs(get('#ceStyle')), structure: parsePairs(get('#ceStructure')),
            quotes: parseQ(get('#ceQuotes')), anchor: get('#ceAnchor').trim() || null,
          };
          try {
            const data = await api.put(`/books/${encodeURIComponent(id)}/chapters/${index}/analysis`, payload);
            if (state.details[key]?.data) state.details[key].data.record = data.record;
            closeModal();
            toast('已保存本章分析（已手动修改）；已有总评已标为过期', 'success');
            await reloadData(false);
          } catch (err) { btn.disabled = false; showErr(errorText(err)); }
        });
      },
    });
  };

  const toggleIgnored = async (index) => {
    if (state.ignoreBusy) return;
    const it = (state.chapterList.items || []).find((x) => x.index === index) || {};
    const cur = Boolean(it.ignored || it.status === 'ignored');
    state.ignoreBusy = true;
    try {
      await api.put(`/books/${encodeURIComponent(id)}/chapters/${index}/ignored`, { ignored: !cur });
      toast(!cur ? `已忽略第 ${index + 1} 章（不参与分析/总评/例句）` : `已恢复第 ${index + 1} 章`, 'success');
      await reloadData(false);
    } catch (err) { toast(errorText(err), 'error'); }
    finally { state.ignoreBusy = false; }
  };

  // ------------------------------------------------------------------ 事件
  const kwInvalidateResult = () => {
    const k = kw();
    k.result = null; k.selected = new Set(); k.visibleCount = 50; k.notice = ''; k.searchError = '';
  };
  const onClick = async (ev) => {
    const copyBtn = ev.target.closest('[data-copy]');
    if (copyBtn) { copyWithToast(copyBtn.dataset.copy, '例句已复制'); return; }
    const btn = ev.target.closest('[data-book-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.bookAction;
    if (action === 'kw-add') { kwAddFromInput(); return; }
    if (action === 'kw-remove-term') { const k = kw(); const idx = Number(btn.dataset.idx); if (Number.isInteger(idx) && idx >= 0 && idx < k.terms.length) { k.terms.splice(idx, 1); kwInvalidateResult(); paint(); } return; }
    if (action === 'kw-clear-terms') { const k = kw(); k.terms = []; k.input = ''; k.aiCandidates = []; k.aiError = ''; kwInvalidateResult(); paint(); toast('已清空关键词', 'info'); return; }
    if (action === 'kw-toggle-ai') { const k = kw(); k.aiOpen = !k.aiOpen; k.aiError = ''; paint(); return; }
    if (action === 'kw-suggest') { await kwRunSuggest(); return; }
    if (action === 'kw-ai-toggle-all') { const k = kw(); const all = k.aiCandidates.length > 0 && k.aiCandidates.every((c) => c.checked); for (const c of k.aiCandidates) c.checked = !all; paint(); return; }
    if (action === 'kw-ai-add') { kwAddAiCandidates(); return; }
    if (action === 'kw-toggle-adv') { state.keyword.advancedOpen = !state.keyword.advancedOpen; paint(); return; }
    if (action === 'kw-search') { await kwRunSearch(); return; }
    if (action === 'kw-select-all') { const k = kw(); if (!k.result) return; k.selected = new Set((k.result.results || []).filter((r) => !r.ignored && kwStatusOf(r.chapterIndex).status !== 'ignored').map((r) => r.chapterIndex)); k.notice = ''; paint(); return; }
    if (action === 'kw-clear-selection') { state.keyword.selected = new Set(); state.keyword.notice = ''; paint(); return; }
    if (action === 'kw-expand-results') { const k = kw(); const n = (k.result?.results || []).length; k.visibleCount = (Number(k.visibleCount) || 50) < n ? n : 50; paint(); return; }
    if (action === 'kw-analyze-selected') { await kwAnalyzeSelected(); return; }
    if (action === 'kw-analyze-one') { const idx = Number(btn.dataset.index); const k = kw(); k.batch = null; k.notice = ''; await analyzeOne(idx); return; }
    if (action === 'retry') await reloadData(true);
    else if (action === 'analyze') await startAnalysis();
    else if (action === 'summarize') await startSummarize();
    else if (action === 'cancel-analysis') await cancelAnalysis();
    else if (action === 'edit-supplement') openSupplementModal();
    else if (action === 'edit-profile') openProfileEditor();
    else if (action === 'profile-edit-item') await openProfileItemEditor(btn.dataset.layer, Number(btn.dataset.index));
    else if (action === 'profile-delete-item') await deleteProfileItem(btn.dataset.layer, Number(btn.dataset.index));
    else if (action === 'avoid-chip-delete') await deleteAvoidByType(btn.dataset.type || '');
    else if (action === 'feedback') await setFeedback(btn.dataset.target || '', btn.dataset.label || '', btn.dataset.verdict === 'down' ? 'down' : 'up');
    else if (action === 'profile-versions') openVersionsModal();
    else if (action === 'rate-book') await rateBook(Number(btn.dataset.star));
    else if (action === 'edit-user-note') openUserNoteModal();
    else if (action === 'edit-chapter-analysis') await openChapterAnalysisEditor(Number(btn.dataset.index));
    else if (action === 'toggle-ignored') await toggleIgnored(Number(btn.dataset.index));
    else if (action === 'toggle-original') { state.showOriginal = !state.showOriginal; paint(); }
    else if (action === 'toggle-info' || action === 'close-info') {
      const want = action === 'toggle-info' ? !state.drawerOpen : false;
      if (state.drawerOpen === want) return;
      state.drawerOpen = want;
      paint();
      requestAnimationFrame(() => {
        if (!ctx.isActive()) return;
        const target = want ? container.querySelector('#bookInfoDrawer .app-drawer-close') : container.querySelector('.book-info-toggle');
        try { target?.focus(); } catch { /* ignore */ }
      });
    }
    else if (action === 'toggle-analysis-options') { state.analysisOptionsOpen = !state.analysisOptionsOpen; paint(); }
    else if (action === 'reset-analysis-override') {
      const part = btn.dataset.part === 'reduce' ? 'reduce' : 'map';
      state.analysisOverride[part] = { channelId: null, model: null, thinking: 'auto' };
      paint();
    }
    else if (action === 'save-analysis-options') await saveAnalysisOptions();
    else if (action === 'quick-toggle-s1') await quickToggle('styleMetrics', 'S1 文笔硬指标');
    else if (action === 'quick-toggle-s5') await quickToggle('styleFit', 'S5 文风贴合度自评');
    else if (action === 'tab') { state.tab = ['report', 'chapters', 'keywords'].includes(btn.dataset.tab) ? btn.dataset.tab : 'report'; paint(); }
    else if (action === 'chapter-filter') { state.chapterList.filter = btn.dataset.filter || 'all'; state.details = {}; state.expanded = new Set(); paint(); await loadChapterList(); }
    else if (action === 'load-more-chapters') await loadChapterList({ append: true });
    else if (action === 'toggle-detail') await toggleDetail(Number(btn.dataset.index));
    else if (action === 'retry-detail') { const idx = Number(btn.dataset.index); state.details[detailKey(idx)] = null; paint(); await loadDetail(idx, { force: true }); }
    else if (action === 'analyze-one') await analyzeOne(Number(btn.dataset.index));
    else if (action === 'toggle-chapter') toggleChapter(Number(btn.dataset.index));
    else if (action === 'write-from-book') openWorkModal({ presetProfileIds: [id] });
  };
  const onBookInput = (ev) => {
    if (ev.target.closest('[data-chapter-search]')) {
      state.chapterList.q = ev.target.value || '';
      clearTimeout(searchTimer);
      searchTimer = setTimeout(async () => { if (!ctx.isActive()) return; state.expanded = new Set(); state.details = {}; await loadChapterList(); const inp = container.querySelector('[data-chapter-search]'); if (inp) { inp.focus(); const v = inp.value; inp.value = ''; inp.value = v; } }, 280);
      return;
    }
    if (ev.target.closest('[data-kw-input]')) { state.keyword.input = ev.target.value || ''; return; }
    if (ev.target.closest('[data-kw-intent]')) { state.keyword.intent = ev.target.value || ''; return; }
    if (ev.target.closest('[data-kw-exclude]')) { state.keyword.excludeInput = ev.target.value || ''; return; }
    if (ev.target.closest('[data-kw-min-distinct]')) { state.keyword.minDistinct = Math.max(1, Number(ev.target.value) || 1); return; }
    const candTerm = ev.target.closest('[data-kw-cand-term]');
    if (candTerm) {
      const i = Number(candTerm.dataset.kwCandTerm);
      const c = state.keyword.aiCandidates[i];
      if (c) c.term = candTerm.value || '';
      return;
    }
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
    const k = kw();
    const kwWeight = ev.target.closest('[data-kw-weight]');
    if (kwWeight) {
      const idx = Number(kwWeight.dataset.kwWeight); const w = Math.max(1, Math.min(3, Number(kwWeight.value) || 1));
      if (k.terms[idx]) { k.terms[idx].weight = w; kwInvalidateResult(); paint(); }
      return;
    }
    const candCheck = ev.target.closest('[data-kw-cand-check]');
    if (candCheck) { const c = k.aiCandidates[Number(candCheck.dataset.kwCandCheck)]; if (c) { c.checked = Boolean(candCheck.checked); paint(); } return; }
    const candWeight = ev.target.closest('[data-kw-cand-weight]');
    if (candWeight) { const c = k.aiCandidates[Number(candWeight.dataset.kwCandWeight)]; if (c) { c.weight = Math.max(1, Math.min(3, Number(candWeight.value) || 1)); paint(); } return; }
    const kwSel = ev.target.closest('[data-kw-select]');
    if (kwSel) {
      const idx = Number(kwSel.dataset.kwSelect);
      if (kwSel.checked) k.selected.add(idx); else k.selected.delete(idx);
      k.notice = ''; paint(); return;
    }
    const kwSkip = ev.target.closest('[data-kw-skip-analyzed]');
    if (kwSkip) { k.skipAnalyzed = Boolean(kwSkip.checked); if (k.skipAnalyzed) { for (const idx of [...k.selected]) { const st = kwStatusOf(idx).status; if (st === 'done' || st === 'skipped') k.selected.delete(idx); } } k.notice = ''; paint(); return; }
    const kwLimit = ev.target.closest('[data-kw-limit]');
    if (kwLimit) { k.limit = Math.max(1, Math.min(1000, Number(kwLimit.value) || 100)); kwInvalidateResult(); paint(); return; }
    const kwCase = ev.target.closest('[data-kw-case]');
    if (kwCase) { k.caseSensitive = Boolean(kwCase.checked); kwInvalidateResult(); paint(); return; }
    if (ev.target.closest('[data-book-mode]')) {
      state.mode = ev.target.value === 'whole' ? 'whole' : 'chapter'; state.modeTouched = true; paint(); return;
    }
    const sel = ev.target.closest('[data-an-model]');
    if (!sel) return;
    const part = sel.dataset.anModel === 'reduce' ? 'reduce' : 'map';
    const parsed = anParse(sel.value);
    state.analysisOverride[part].channelId = parsed.channelId;
    state.analysisOverride[part].model = parsed.model;
    paint();
  };
  const onBookKeydown = (ev) => {
    if (ev.key === 'Escape' && state.drawerOpen) {
      ev.preventDefault(); state.drawerOpen = false; paint();
      requestAnimationFrame(() => { if (ctx.isActive()) { try { container.querySelector('.book-info-toggle')?.focus(); } catch { /* ignore */ } } });
      return;
    }
    if (ev.key === 'Enter' && ev.target.closest('[data-chapter-search]')) { ev.preventDefault(); clearTimeout(searchTimer); state.chapterList.q = ev.target.value || ''; state.expanded = new Set(); state.details = {}; loadChapterList(); return; }
    if (ev.key === 'Enter' && ev.target.closest('[data-kw-input]')) { ev.preventDefault(); state.keyword.input = ev.target.value || ''; kwAddFromInput(); return; }
    if (ev.key === 'Enter' && ev.target.closest('[data-kw-intent]')) { ev.preventDefault(); state.keyword.intent = ev.target.value || ''; kwRunSuggest(); return; }
    if (ev.key === 'Escape' && (ev.target.closest('[data-kw-input]') || ev.target.closest('[data-kw-intent]'))) { ev.target.blur(); }
  };
  container.addEventListener('click', onClick);
  container.addEventListener('input', onBookInput);
  container.addEventListener('change', onBookChange);
  container.addEventListener('keydown', onBookKeydown);
  ctx.onCleanup(() => {
    clearTimeout(searchTimer);
    container.removeEventListener('click', onClick); container.removeEventListener('input', onBookInput);
    container.removeEventListener('change', onBookChange); container.removeEventListener('keydown', onBookKeydown);
    closeSub();
  });

  await reloadData(true);
}
