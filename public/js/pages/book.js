/**
 * 单书页（#/book/<id>）— v0.2.0 阶段 2
 * - 顶部三个 tab：「口味报告」「章节分析」「关键词找情节（下一阶段开放，保留挂载点 #keywordRankingMount）」；
 * - 头部操作区：主按钮（开始分析 / 继续分析 / 重新开始 按状态切换）+ 分析方式下拉（逐章分析（默认）/ 整本分析）
 *   + 分析选项小弹出（短章合并开关与阈值、并发数、本次分析模型覆盖 map/reduce、S1/S5 快捷开关）；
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
const STATUS_META = { done: ['已分析', 'ok'], failed: ['失败', 'danger'], pending: ['未分析', ''], analyzing: ['分析中', 'warning'], skipped: ['空章', ''] };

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
        <div class="ss-top"><b class="ss-dim">${esc(s.dimension)}</b><span class="ss-score">${sc}<span class="tiny muted"> /10</span></span>${w !== 1 ? `<span class="tag">权重 ×${w}</span>` : ''}</div>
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
    <div class="pov-list">${pov.map((v) => `<article class="pov-item">
      <div class="pov-head"><b>${esc(v.name)}</b><span class="tag ${v.type === 'pov' ? 'accent' : 'ok'}">${v.type === 'pov' ? '叙述视角' : '角色口吻'}</span></div>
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
    task: null, cancelling: false, startError: '', lastOutcome: null, showOriginal: false, openChapters: new Set(), previews: {},
    modelSettings: null, analysisOptionsOpen: false,
    analysisOverride: { map: { channelId: null, model: null, thinking: 'auto' }, reduce: { channelId: null, model: null, thinking: 'auto' } },
    // v0.2.0 阶段 2
    tab: 'auto', mode: null, modeTouched: false,
    chapterList: { items: [], total: 0, allTotal: 0, counts: null, filter: 'all', q: '', limit: 100, hasMore: false, loading: false, error: '' },
    expanded: new Set(), details: {}, detailBusy: {},
    optionsBusy: false, lastProgressRefresh: 0,
  };
  let taskSub = null;
  let paintScheduled = false;
  let searchTimer = null;

  // ------------------------------------------------------------------ 分析设置/覆盖
  const anSettings = () => state.modelSettings?.analysis || {};
  const effectiveMode = () => state.mode || (anSettings().defaultMode === 'whole' ? 'whole' : 'chapter');
  const progress = () => state.analysis?.chapterProgress || { done: 0, failed: 0, analyzing: 0, pending: 0, skipped: 0, total: 0, need: 0, percent: 0, allDone: false, anyDone: false };
  const isRunning = () => Boolean(state.task && !isTerminalStatus(state.task.status));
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
  const analysisOverridePanelHtml = () => {
    if (!state.analysisOptionsOpen) return '';
    const models = anCapModels('text');
    const an = anSettings();
    const sm = an.shortMerge || {};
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
      <div class="row between wrap gap-8"><b class="small">${icon('sliders')} 分析选项 <span class="tiny muted">短章合并/并发保存为默认设置；模型覆盖仅本次分析有效，开始后恢复默认</span></b>${buildAnalysisOverride() ? '<span class="tag accent">本次模型已自定义</span>' : '<span class="tag">本次模型默认</span>'}</div>
      <div class="an-opt-grid">
        <label class="an-opt-check"><input type="checkbox" data-an-merge-enabled ${sm.enabled !== false ? 'checked' : ''}> <span>短章合并</span><span class="tiny muted">相邻短章（≤阈值）合并为一批，一次调用后按章回填</span></label>
        <label class="an-opt-num"><span class="tiny muted">短章阈值（字）</span><input class="input sm" type="number" min="200" max="10000" step="100" data-an-threshold value="${Number(sm.threshold) || 1500}" aria-label="短章合并阈值"></label>
        <label class="an-opt-num"><span class="tiny muted">并发数</span><select class="input sm" data-an-concurrency aria-label="逐章分析并发数">${[1, 2, 3, 4].map((n) => `<option value="${n}" ${Number(an.concurrency) === n ? 'selected' : ''}>${n}${n === 3 ? '（默认）' : ''}</option>`).join('')}</select></label>
        <button type="button" class="btn secondary sm" data-book-action="save-analysis-options" ${state.optionsBusy ? 'disabled' : ''}>${state.optionsBusy ? '<span class="spinner sm"></span> 保存中…' : `${icon('check')} 保存为默认选项`}</button>
      </div>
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
    const dims = LAYERS.map((l) => dimCard(l, p[l.key] || [])).join('') + dimCard({ key: 'avoids', icon: 'shield', title: '雷点', desc: '明显回避的写法与题材（警示）' }, p.avoids || []);
    const quotes = collectQuotes(p);
    const persona = p.personaReport;
    const showWrapped = Boolean(persona?.applied) && !p.manualEdited;
    const displayedOverall = state.showOriginal && showWrapped ? (p.overallOriginal || p.overall) : p.overall;
    const personaNote = showWrapped ? `<div class="tone-note">${icon('sparkles')} 当前显示为「${esc(persona.personaName || '自定义人设')}」口吻包装后的文字，分析结构与结论未改动。<button type="button" class="link-btn" data-book-action="toggle-original">${state.showOriginal ? '查看口吻包装版' : '查看原文'}</button></div>` : '';
    const manualNote = p.manualEdited ? `<div class="tone-note manual">${icon('edit')} 已手动修改${p.manualEditedAt ? ` · ${esc(fmtDateTime(p.manualEditedAt))}` : ''}${Number(p.manualEditCount) > 1 ? `（共 ${p.manualEditCount} 次）` : ''}。重新分析会用新结果覆盖手动编辑。</div>` : '';
    const st = p.stats || {};
    const basedLine = st.mode === 'chapter' || p.mode === 'chapter'
      ? `逐章总评 · 基于 ${st.basedOnChapters ?? '—'} / ${st.totalChapters ?? '—'} 章${(st.basedOnChapters ?? 0) < (st.totalChapters ?? 0) ? '（仅已完成章节）' : ''}`
      : `整本分析 · ${st.blocks ?? '—'} 个分块`;
    return `
      ${personaNote}${manualNote}
      <section class="portrait-card">
        <div class="row between wrap"><span class="tag accent lg">${icon('sparkles')} 总体画像</span><span class="tiny muted">${p.model ? `模型 ${esc(clip(p.model, 30))}` : '来自口味分析'}${p.analyzedAt ? ` · 分析于 ${esc(timeAgo(p.analyzedAt))}` : ''}</span></div>
        <blockquote class="portrait-quote">“${esc(displayedOverall)}”</blockquote>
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
        : '默认「逐章分析」：逐章抽取并保存检查点，全部章节完成后自动总评；也可以只分析几章后点「立即总评」。', `<div class="row wrap justify-center gap-8"><button type="button" class="btn primary" data-book-action="analyze" ${running ? 'disabled' : ''}>${icon('sparkles')} ${running ? '分析中…' : '开始分析'}</button>${prog.anyDone ? `<button type="button" class="btn secondary" data-book-action="summarize" ${running ? 'disabled' : ''}>${icon('check')} 立即总评</button>` : ''}</div>`)}</div>
        <div class="row wrap center-row u-mt12"><span class="tag">${icon('pen')} 文风 / 文笔指纹</span><span class="tag">${icon('sliders')} 文风打分</span><span class="tag">${icon('list')} 结构</span><span class="tag">${icon('sparkles')} 内容</span><span class="tag danger">${icon('shield')} 雷点</span><span class="tag">${icon('users')} 视角口吻</span><span class="tag">${icon('quote')} 原文例句</span></div>`;
    }
    return `${stale ? `<div class="callout warn stale-callout u-mb12"><span>${icon('info')}</span><div class="grow"><b>总评有更新 / 已过期</b><div class="sub">章节分析记录在上次总评后有变化（当前总评基于 ${state.analysis?.basedOnChapters ?? p.stats?.basedOnChapters ?? '—'} 章）。点「立即总评」重新汇总，不必重做章节分析。</div></div><button type="button" class="btn primary sm" data-book-action="summarize" ${running ? 'disabled' : ''}>${icon('check')} 立即总评</button></div>` : ''}
      ${profileCardHtml(p)}`;
  };

  // ------------------------------------------------------------------ 章节分析 tab
  const chapterDetailHtml = (index) => {
    const d = state.details[index];
    if (!d || d.loading) return `<div class="ch-detail ch-detail-loading"><span class="spinner sm"></span> 正在读取第 ${index + 1} 章分析…</div>`;
    if (d.error) return `<div class="ch-detail"><div class="import-error" role="alert">${icon('info')}<div><b>读取失败</b><div>${esc(d.error)}</div></div></div><button type="button" class="btn ghost sm" data-book-action="retry-detail" data-index="${index}">${icon('refresh')} 重试</button></div>`;
    const data = d.data; const rec = data.record; const cl = data.cliches || { total: 0, hits: [] };
    if (!rec || rec.status !== 'done' || !rec.result) {
      const err = rec?.error;
      return `<div class="ch-detail">
        ${rec?.status === 'failed' ? `<div class="import-error" role="alert">${icon('info')}<div><b>该章分析失败</b><div>${esc(err?.message || '模型未返回有效结果')}${err?.code ? `（${esc(err.code)}）` : ''}</div></div></div>` : '<div class="note-empty">这一章还没有分析记录。</div>'}
        ${clicheHitsHtml(cl)}
      </div>`;
    }
    const r = rec.result || {};
    const list = (arr, cls = '') => (Array.isArray(arr) && arr.length ? `<ul class="ch-points ${cls}">${arr.map((x) => `<li>${esc(typeof x === 'string' ? x : (x.observation || x.point || JSON.stringify(x)))}</li>`).join('')}</ul>` : '<span class="tiny muted">（无）</span>');
    const tags = (arr) => (Array.isArray(arr) && arr.length ? arr.map((x) => `<span class="tag accent">${esc(x)}</span>`).join('') : '<span class="tiny muted">（无）</span>');
    const obs = (arr) => (Array.isArray(arr) && arr.length ? `<ul class="ch-obs">${arr.map((x) => `<li><b>${esc(x.aspect || x.dimension || '观察')}</b>：${esc(x.observation || '')}</li>`).join('')}</ul>` : '<span class="tiny muted">（无）</span>');
    return `<div class="ch-detail">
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
      <div class="ch-dmeta tiny muted">分析于 ${esc(fmtDateTime(rec.analyzedAt))}${rec.model ? ` · 模型 ${esc(clip(rec.model, 30))}` : ''}${rec.attempts ? ` · 尝试 ${rec.attempts} 次` : ''}${(rec.batchWith || []).length ? ` · 与第 ${rec.batchWith.map((x) => x + 1).join('、')} 章合并分析` : ''}</div>
    </div>`;
  };

  const chapterRowHtml = (it, running) => {
    const open = state.expanded.has(it.index);
    const meta = STATUS_META[it.status] || [it.status, ''];
    const staleDone = it.status === 'done' && it.degraded;
    const actionLabel = it.status === 'done' ? '重新分析' : it.status === 'failed' ? '重试' : '分析';
    return `<div class="ch-row ${open ? 'open' : ''} ${it.status === 'failed' ? 'failed' : ''}" data-chapter-index="${it.index}">
      <div class="ch-row-main">
        <span class="ch-no">${String(it.index + 1).padStart(2, '0')}</span>
        <span class="ch-title" title="${esc(it.title || '')}">${esc(it.title || `第 ${it.index + 1} 章`)}</span>
        <span class="ch-chars tiny muted">${fmtWords(it.charCount || 0)}</span>
        <span class="tag ${staleDone ? 'warn' : meta[1]}">${staleDone ? '已分析 · 降级' : meta[0]}</span>
        ${it.sceneType ? `<span class="tag ${SCENE_TAG_CLASS[it.sceneType] || ''}">${esc(it.sceneType)}</span>` : ''}
        ${it.clicheTotal ? `<span class="tag warn" title="按当前 AI 腔词表扫描">套路词 ${it.clicheTotal}</span>` : ''}
        <span class="ch-summary">${esc(clip(it.summary || (it.error?.message ? `失败：${it.error.message}` : '—'), 70))}</span>
        <span class="ch-actions">
          <button type="button" class="btn ${it.status === 'done' ? 'ghost' : 'secondary'} sm" data-book-action="analyze-one" data-index="${it.index}" ${running || it.status === 'skipped' ? 'disabled' : ''} title="${it.status === 'pending' ? '只分析这一章（不自动总评）' : '重新分析这一章（不自动总评）'}">${icon(it.status === 'done' ? 'refresh' : 'zap')} ${actionLabel}</button>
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
    const pct = prog.need > 0 ? Math.round((prog.done / prog.need) * 100) : 0;
    const filters = [['all', `全部 ${counts.total ?? prog.total}`], ['done', `已分析 ${counts.done ?? 0}`], ['pending', `未分析 ${(counts.pending ?? 0) + (counts.analyzing ?? 0)}`], ['failed', `失败 ${counts.failed ?? 0}`]];
    const listBody = cl.loading && cl.items.length === 0
      ? `<div class="loading-block"><span class="spinner"></span> 正在读取章节分析列表…</div>`
      : (cl.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>章节列表读取失败</b><div>${esc(cl.error)}</div></div></div>`
        : (cl.items.length === 0 ? `<div class="note-empty">${cl.q ? '没有匹配的章节。' : (cl.filter !== 'all' ? '该筛选下没有章节。' : '这本书没有章节。')}</div>`
          : `<div class="ch-list">${cl.items.map((it) => chapterRowHtml(it, running)).join('')}</div>
             ${cl.hasMore ? `<div class="ch-more"><button type="button" class="btn secondary sm" data-book-action="load-more-chapters" ${cl.loading ? 'disabled' : ''}>${cl.loading ? '<span class="spinner sm"></span> 加载中…' : `${icon('chevron-down')} 加载更多（已显示 ${cl.items.length} / ${cl.total}）`}</button></div>` : `<div class="ch-more tiny muted">已显示全部 ${cl.items.length} 章</div>`}`));
    return `<section class="card ch-summary-card" aria-label="逐章分析进度">
      <div class="row between wrap gap-10">
        <div class="grow">
          <div class="row gap-8 wrap"><b>逐章分析进度</b><span class="tag ${prog.allDone ? 'ok' : (prog.anyDone ? 'accent' : '')}">已完成 ${prog.done} / ${prog.need} 章</span>${prog.failed ? `<span class="tag danger">失败 ${prog.failed}</span>` : ''}${prog.skipped ? `<span class="tag">空章 ${prog.skipped}</span>` : ''}${prog.pending + prog.analyzing ? `<span class="tag">未完成 ${prog.pending + prog.analyzing}</span>` : ''}</div>
          <div class="progress u-mt8"><i data-book-progress="${pct}"></i></div>
          <div class="note-meta">${p ? (stale ? `总评已过期：当前报告基于 ${state.analysis?.basedOnChapters ?? p.stats?.basedOnChapters ?? '—'} 章，章节分析有更新，点「立即总评」重算。` : `总评已是最新（基于 ${p.stats?.basedOnChapters ?? '—'} / ${p.stats?.totalChapters ?? prog.total} 章）。`) : (prog.anyDone ? `尚未总评：已完成 ${prog.done} 章，可点「立即总评」生成口味报告。` : '尚未开始：逐章分析会把每章结果单独保存为检查点；取消或关闭后可从已完成处继续。')}${prog.allDone ? ' 全部章节已完成：可「重新开始」或对单章重新分析。' : ''}</div>
        </div>
        <div class="row wrap gap-6 ch-sum-actions">
          ${prog.anyDone ? `<button type="button" class="btn ${(!p || stale) ? 'primary' : 'secondary'} sm ${(!p || stale) ? 'is-stale' : ''}" data-book-action="summarize" ${running ? 'disabled' : ''}>${icon('check')} ${stale ? '立即总评 · 有更新' : '立即总评'}</button>` : ''}
          <button type="button" class="btn secondary sm" data-book-action="analyze" ${running ? 'disabled' : ''}>${icon(prog.anyDone && !prog.allDone ? 'play' : 'refresh')} ${prog.allDone ? '重新开始' : prog.anyDone ? '继续分析' : '开始分析'}</button>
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

  const keywordsTabHtml = () => `<section class="card keyword-placeholder" aria-label="关键词找情节">
      <div id="keywordRankingMount" data-keyword-mount></div>
      ${emptyState('search', '关键词找情节 · 下一阶段开放', '这一阶段先保留入口与挂载点：后续会在这里用关键词检索全书章节、按相关度列出最相关的章节，并可一键把选中的章节加入逐章分析队列。')}
      <div class="keyword-preview tiny muted">即将提供：关键词检索（标题命中加权、覆盖率与邻近度）、相关度 0–100 排序（相对最高章，并非概率）、命中片段、AI 关键词建议（任务 keywords.suggest 已预留）。</div>
    </section>`;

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
    const errSource = state.startError
      ? { code: state.startError.code, message: state.startError.message, title: '无法开始分析' }
      : (state.lastOutcome && state.lastOutcome.status === 'failed'
        ? { code: state.lastOutcome.error?.code, message: state.lastOutcome.error?.message, title: '分析失败' }
        : state.lastOutcome && state.lastOutcome.status === 'cancelled'
          ? { code: 'TASK_CANCELLED', message: '已取消本次分析：已完成的章节检查点会保留，可点「继续分析」从断点继续。', title: '分析已取消' }
          : (!state.analysis?.running && state.analysis?.lastError
            ? { code: state.analysis.lastError.code, message: state.analysis.lastError.message, title: '上次分析失败' }
            : null));
    if (!errSource) return '';
    if (errSource.code === 'TASK_CANCELLED') {
      const prog = progress();
      return `<section class="card outcome-card"><div class="row gap-10"><span class="stat-ic">${icon('info')}</span><div class="grow"><b>分析已取消</b><div class="muted small">${esc(errSource.message)}${prog.done ? ` 目前已完成 ${prog.done} 章。` : ''}</div></div><button type="button" class="btn secondary sm" data-book-action="analyze">${icon('play')} ${prog.anyDone ? '继续分析' : '重新分析'}</button></div></section>`;
    }
    const guide = isModelConfigError({ code: errSource.code }) || errSource.code === 'MODEL_AUTH_FAILED';
    return `<section class="card guidance-card" role="alert">
      <div class="row gap-10 top"><span class="stat-ic warn">${icon('info')}</span><div class="grow">
        <b>${esc(errSource.title)}</b>
        <div class="muted">${esc(errorText({ code: errSource.code, message: errSource.message }))}</div>
        ${guide ? `<div class="modal-note">请先在「设置 → 模型与思考」配置通道、Key 并按任务分配模型（默认自动），保存并测试连接成功后再回来分析。也可到「参考书库 → 载入示例数据」查看示例报告（不调用模型）。</div>` : ''}
        <div class="row wrap u-mt8">
          ${guide ? `<a class="btn primary sm" href="#/settings">${icon('sliders')} 去设置配置模型</a>` : ''}
          <button type="button" class="btn secondary sm" data-book-action="analyze">${icon('refresh')} 重试</button>
          ${progress().anyDone ? `<button type="button" class="btn ghost sm" data-book-action="summarize">${icon('check')} 立即总评</button>` : ''}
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
    return `<div class="page report-page">
      <a class="back-link" href="#/library">${icon('arrow-left')} 返回参考书库</a>
      <section class="card book-head">
        ${coverHtml(b.title, b.author || '佚名', b.id)}
        <div class="bh-main">
          <div class="bh-tags">${b.sample ? '<span class="tag accent">示例数据</span>' : ''}${tags}${statusTag}${staleBadge}</div>
          <h1 class="bh-title">${esc(b.title || '未命名')}</h1>
          <div class="bh-meta"><span>${esc(b.author || '佚名')}</span><span class="sep">·</span><span>${fmtWords(b.charCount || 0)}</span><span class="sep">·</span><span>${b.chapterCount || 0} 章</span>${Number(b.imageCount) > 0 ? `<span class="sep">·</span><span>${Number(b.imageCount)} 张原书插图（仅预览/阅读显示，口味分析只用文字）</span>` : ''}${b.formatName ? `<span class="sep">·</span><span>${esc(b.formatName)}</span>` : ''}</div>
          <div class="bh-time">${icon('clock')} ${b.analysis?.lastAnalyzedAt ? `上次总评：${esc(fmtDateTime(b.analysis.lastAnalyzedAt))}（${esc(timeAgo(b.analysis.lastAnalyzedAt))}）` : '还没有总评 · 逐章分析全部完成后会自动总评，也可分析任意几章后点「立即总评」'}</div>
          ${state.analysis?.lastRun ? `<div class="bh-run tiny muted">上次运行：${{ chapter: '逐章分析', whole: '整本分析', summarize: '立即总评' }[state.analysis.lastRun.mode] || state.analysis.lastRun.mode || '分析'} · ${esc(state.analysis.lastRun.status || '')} · ${Number(state.analysis.lastRun.usage?.calls) || 0} 次调用 · 输入 ${fmtNum(Number(state.analysis.lastRun.usage?.promptTokens) || 0)} / 输出 ${fmtNum(Number(state.analysis.lastRun.usage?.completionTokens) || 0)} tokens${state.analysis.lastRun.usage?.embeddingCalls ? ` · 向量 ${state.analysis.lastRun.usage.embeddingCalls} 次` : ''} · 用时 ${(Math.max(0, Number(state.analysis.lastRun.durationMs) || 0) / 1000).toFixed(1)} 秒</div>` : ''}
        </div>
        <div class="bh-actions">
          <div class="row wrap gap-6 bh-primary-row">
            <button type="button" class="btn primary lg" data-book-action="analyze" ${mainBtn.disabled ? 'disabled' : ''}>${icon('sparkles')} ${esc(mainBtn.label)}</button>
            ${canSummarize ? `<button type="button" class="btn ${(!p || stale) ? 'primary' : 'secondary'} lg ${(!p || stale) ? 'is-stale' : ''}" data-book-action="summarize" ${running ? 'disabled' : ''}>${icon('check')} ${stale ? '立即总评 · 有更新' : '立即总评'}</button>` : ''}
          </div>
          <div class="row wrap gap-6">
            <label class="bh-mode"><span class="tiny muted">分析方式</span><select class="input sm" data-book-mode aria-label="分析方式" ${running ? 'disabled' : ''}><option value="chapter" ${mode === 'chapter' ? 'selected' : ''}>逐章分析（默认）</option><option value="whole" ${mode === 'whole' ? 'selected' : ''}>整本分析</option></select></label>
            <button type="button" class="btn ghost sm" data-book-action="toggle-analysis-options" aria-expanded="${state.analysisOptionsOpen}" ${running ? 'disabled' : ''}>${icon('sliders')} 分析选项${buildAnalysisOverride() ? ' · 已自定义' : ''}</button>
            <button type="button" class="btn secondary sm" data-book-action="edit-supplement" ${running ? 'disabled' : ''}>${icon('edit')} 补充说明</button>
            <button type="button" class="btn secondary sm" data-book-action="edit-profile" ${done && !running ? '' : 'disabled'} title="${done ? '手动编辑总体画像、各层要点、文风打分与视角口吻' : '生成档案后才能手动编辑'}">${icon('sliders')} 编辑档案</button>
          </div>
          ${analysisOverridePanelHtml()}
        </div>
      </section>
      ${analysisPanelHtml()}
      ${(b.sample || degraded) && !running ? `<div class="callout ${degraded ? 'warn' : ''} u-mb12"><span>${icon(degraded ? 'info' : 'sparkles')}</span><div><b>${b.sample ? '这是示例数据' : '本次分析存在降级'}</b><div class="sub">${b.sample ? '由「载入示例数据」生成，未调用任何模型，仅用于浏览界面与体验流程；分析真实书籍后会由模型重新生成。' : `${degradedText(p)}${(p.warnings || []).length ? ' 详情：' + (p.warnings || []).slice(0, 2).map((w) => String(w).slice(0, 90)).join('；') : ''}`}</div></div></div>` : ''}
      <nav class="book-tabs" role="tablist" aria-label="单书页面">
        <button type="button" role="tab" class="book-tab ${tab === 'report' ? 'active' : ''}" aria-selected="${tab === 'report'}" data-book-action="tab" data-book-tab="report" data-tab="report">${icon('sparkles')} 口味报告${p ? `<span class="tab-count">${p.stats?.mode === 'chapter' || p.mode === 'chapter' ? `${p.stats?.basedOnChapters ?? 0}/${p.stats?.totalChapters ?? prog.total}` : (p.stats?.blocks ?? '')}` : ''}${p && stale ? '<span class="tab-dot" title="总评有更新"></span>' : ''}</button>
        <button type="button" role="tab" class="book-tab ${tab === 'chapters' ? 'active' : ''}" aria-selected="${tab === 'chapters'}" data-book-action="tab" data-book-tab="chapters" data-tab="chapters">${icon('list')} 章节分析<span class="tab-count">${prog.done}/${prog.need || prog.total}</span></button>
        <button type="button" role="tab" class="book-tab ${tab === 'keywords' ? 'active' : ''}" aria-selected="${tab === 'keywords'}" data-book-action="tab" data-book-tab="keywords" data-tab="keywords">${icon('search')} 关键词找情节<span class="tab-badge-soon">下一阶段</span></button>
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
      const [profileData, chaptersData, analysisData, settingsData] = await Promise.all([
        detail.hasProfile ? api.get(`/books/${encodeURIComponent(id)}/profile`).catch((err) => { if (err?.status === 404) return null; throw err; }) : Promise.resolve(null),
        api.get(`/books/${encodeURIComponent(id)}/chapters?limit=500`).catch(() => ({ items: [] })),
        api.get(`/books/${encodeURIComponent(id)}/analysis`),
        api.get('/settings').catch(() => null),
      ]);
      state.profile = profileData?.profile || null;
      state.chapters = chaptersData?.items || [];
      state.analysis = analysisData || null;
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

  // ------------------------------------------------------------------ 任务
  const handleTaskDone = async (t) => {
    if (!ctx.isActive()) return;
    state.cancelling = false;
    state.lastOutcome = { status: t.status, error: t.error || null };
    const res = t.result || null;
    if (t.status === 'completed') {
      if (res?.profile) toast(res.mode === 'chapter' ? `总评完成（基于 ${res.basedOnChapters ?? '—'} 章），口味报告已更新` : '分析完成，口味报告已更新', 'success');
      else if (res && res.mode === 'chapter') toast(res.incomplete ? `本次完成 ${res.analyzed ?? 0} 章；还有未完成章节，可继续分析或先「立即总评」` : `逐章分析完成`, res.incomplete ? 'info' : 'success');
      else toast('任务已完成', 'success');
    } else if (t.status === 'cancelled') toast('已取消分析（已完成的章节检查点会保留）', 'info');
    else if (t.status === 'failed') toast(errorText({ code: t.error?.code, message: t.error?.message }), 'error');
    state.task = { ...t, id: t.id || state.task?.id || t.taskId };
    state.details = {};
    await reloadData(false);
    state.task = { ...t, id: t.id || t.taskId || state.task?.id };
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
  const startAnalysis = async () => {
    if (isRunning()) return;
    const mode = effectiveMode();
    const prog = progress();
    state.startError = ''; state.lastOutcome = null;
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
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint(); toast(errorText(err), 'error');
    }
  };

  const startSummarize = async () => {
    if (isRunning()) return;
    state.startError = ''; state.lastOutcome = null;
    const override = buildAnalysisOverride();
    try {
      const data = await api.post(`/books/${encodeURIComponent(id)}/summarize`, override?.reduce ? { override: { reduce: override.reduce } } : {});
      attachTask(data.task || { id: data.taskId, status: data.status, progress: 1, stage: 'queued', message: '任务已创建' });
      toast('已开始立即总评：用已完成章节重新汇总口味报告', 'info');
    } catch (err) {
      if (err?.code === 'ANALYSIS_IN_PROGRESS') { toast('这本书已经在分析中，正在接管进度…', 'info'); await reloadData(false); return; }
      state.startError = { code: err?.code, message: err?.message || String(err) };
      paint(); toast(errorText(err), 'error');
    }
  };

  const analyzeOne = async (index) => {
    if (isRunning()) return;
    state.startError = ''; state.lastOutcome = null;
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
    const an = anSettings();
    const enabled = Boolean(container.querySelector('[data-an-merge-enabled]')?.checked);
    const threshold = Number(container.querySelector('[data-an-threshold]')?.value);
    const concurrency = Number(container.querySelector('[data-an-concurrency]')?.value);
    if (!Number.isInteger(threshold) || threshold < 200 || threshold > 10000) { toast('短章阈值必须是 200~10000 的整数', 'warn'); return; }
    const maxBatchChars = Math.max(threshold, Number(an.shortMerge?.maxBatchChars) || 6000);
    state.optionsBusy = true; paint();
    try {
      const data = await api.put('/settings', { analysis: { shortMerge: { enabled, threshold, maxBatchChars }, concurrency } });
      state.modelSettings = data.settings;
      toast('分析选项已保存为默认（短章合并 / 并发数）', 'success');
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

  // ------------------------------------------------------------------ 事件
  const onClick = async (ev) => {
    const copyBtn = ev.target.closest('[data-copy]');
    if (copyBtn) { copyWithToast(copyBtn.dataset.copy, '例句已复制'); return; }
    const btn = ev.target.closest('[data-book-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.bookAction;
    if (action === 'retry') await reloadData(true);
    else if (action === 'analyze') await startAnalysis();
    else if (action === 'summarize') await startSummarize();
    else if (action === 'cancel-analysis') await cancelAnalysis();
    else if (action === 'edit-supplement') openSupplementModal();
    else if (action === 'edit-profile') openProfileEditor();
    else if (action === 'toggle-original') { state.showOriginal = !state.showOriginal; paint(); }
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
    if (ev.key === 'Enter' && ev.target.closest('[data-chapter-search]')) { ev.preventDefault(); clearTimeout(searchTimer); state.chapterList.q = ev.target.value || ''; state.expanded = new Set(); state.details = {}; loadChapterList(); }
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
